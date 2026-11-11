// One bot's route: asks the planner for waypoints, walks them, and notices
// when the walking is not getting anywhere. A route never moves the bot; it
// says which way to go and what the leg needs (jump, crouch, no sprinting),
// and the brain turns that into buttons.

import { createJob, JOB } from './planner.js';
import { WP } from './smooth.js';
import { MOVE } from '../../../shared/constants.js';

export const ROUTE = Object.freeze({ IDLE: 0, PLANNING: 1, FOLLOWING: 2, ARRIVED: 3, FAILED: 4 });

/** A plain waypoint counts as reached inside this radius; a narrow one much closer. */
const REACH = 0.42;
const REACH_NARROW = 0.2;
/** No progress toward the waypoint for this long: wriggle, replan, give up. */
const STUCK_WRIGGLE = 0.45;
const STUCK_REPLAN = 1.0;
const STUCK_FAIL = 1.9;
const PROGRESS_STEP = 0.12;
/** Off the ground for longer than any fall on a map takes: hung up on something, which counts as not moving. */
const AIR_STUCK = 1.3;
/** A leg is steered by a point this far ahead on its line, so a body off the line comes back onto it early. */
const CARROT = 1.1;
const CARROT_NARROW = 0.55;
/** Further than this from the leg's line (pushed off it, fought its way elsewhere): plan again from here. */
const OFF_LINE = 1.6;
/** A jump is started within this many metres of the line through the take-off node and the landing. */
const JUMP_LINE = 0.13;
/** How much a place where a route got stuck weighs on later routes (metres of detour, see NavGrid.penalise). */
const PENALTY_REPLAN = 8;
const PENALTY_FAIL = 25;

export class Route {
  /** @param {import('./cache.js').NavEntry} entry */
  constructor(entry) {
    this.entry = entry;
    this.state = ROUTE.IDLE;
    /** The waypoints being walked, and the request in flight; swapped when a plan lands. */
    this.cur = createJob();
    this.next = createJob();
    this.index = 0;
    this.goalNode = -1;
    /** What the current leg asks for; refreshed by follow(). */
    this.dirX = 0;
    this.dirZ = 0;
    this.wantJump = false;
    this.wantCrouch = false;
    this.canSprint = false;
    /** Metres of route left, roughly. */
    this.remaining = 0;
    // stuck tracking
    this.bestDist = Infinity;
    this.stall = 0;
    this.wriggle = 0;
    this.wriggleSide = 1;
    this.replans = 0;
    this.jumpWait = 0;
    this.air = 0;
    /** Where the bot stood when it took the route in hand over: the start of its first leg. */
    this.startX = 0;
    this.startY = 0;
    this.startZ = 0;
    /** FAIL.* of the last plan the planner could not make (planner.js). */
    this.lastFail = 0;
    /** Set when a new plan has just been taken over; the brain clears it. */
    this.adopted = false;
    /** Counters for the dev harness. */
    this.stats = { requests: 0, failed: 0, stuckReplans: 0, stuckFails: 0, wriggles: 0 };
  }

  get planning() {
    return this.next.state === JOB.QUEUED || this.next.state === JOB.RUNNING;
  }

  get active() {
    return this.state === ROUTE.FOLLOWING || (this.state === ROUTE.PLANNING && this.cur.count > 0 && this.index < this.cur.count);
  }

  /**
   * Ask for a route from where the bot stands to a goal node. The route in
   * hand keeps being walked until the new one arrives.
   * @param {{x:number, y:number, z:number}} me
   * @param {number} goalNode
   * @param {{seed:number, noise?:number, traffic?:Float32Array|null, trafficWeight?:number, danger?:Float32Array|null, dangerWeight?:number}} opts
   * @returns {boolean} false when the request could not even be made (no grid yet, bot off the grid)
   */
  request(me, goalNode, opts) {
    const planner = this.entry.planner;
    if (!planner || goalNode < 0) return false;
    const start = this.entry.grid.nodeAt(me.x, me.y, me.z, 0.9, 3, true);
    if (start < 0) return false;
    const job = this.next;
    job.startNode = start;
    job.goalNode = goalNode;
    job.seed = opts.seed >>> 0 || 1;
    job.noise = opts.noise ?? 0.6;
    job.traffic = opts.traffic || null;
    job.trafficWeight = opts.trafficWeight || 0;
    job.danger = opts.danger || null;
    job.dangerWeight = opts.dangerWeight || 0;
    planner.request(job);
    if (goalNode !== this.goalNode) this.replans = 0;
    this.goalNode = goalNode;
    this.stats.requests++;
    if (this.state !== ROUTE.FOLLOWING) this.state = ROUTE.PLANNING;
    return true;
  }

  /** Drop everything: no route, no request. */
  clear() {
    if (this.planning) this.entry.planner?.cancel(this.next);
    this.next.state = JOB.IDLE;
    this.cur.count = 0;
    this.index = 0;
    this.state = ROUTE.IDLE;
    this.goalNode = -1;
    this.dirX = 0;
    this.dirZ = 0;
    this.wantJump = false;
    this.wantCrouch = false;
    this.canSprint = false;
    this.replans = 0;
    this._resetStall();
  }

  _resetStall() {
    this.bestDist = Infinity;
    this.stall = 0;
    this.wriggle = 0;
  }

  /** Take a finished plan over (or note its failure). */
  _adopt(me) {
    const job = this.next;
    if (job.state === JOB.DONE) {
      // A plan for the same goal landing while the old one is being walked (a
      // re-plan) does not wipe the record of how long the bot has been going nowhere.
      const fresh = this.state !== ROUTE.FOLLOWING || job.goalNode !== this.cur.goalNode;
      this.next = this.cur;
      this.cur = job;
      this.next.state = JOB.IDLE;
      this.index = 0;
      this.state = ROUTE.FOLLOWING;
      this.adopted = true;
      this.startX = me.x;
      this.startY = me.y;
      this.startZ = me.z;
      // The distance to beat starts over with the new waypoints (negative: take the next reading as it comes).
      this.bestDist = -1;
      if (fresh) this._resetStall();
      return;
    }
    if (job.state === JOB.FAILED) {
      job.state = JOB.IDLE;
      this.stats.failed++;
      this.lastFail = job.fail;
      this.cur.count = 0;
      this.state = ROUTE.FAILED;
    }
  }

  /**
   * Advance along the route and work out this tick's steering.
   * @param {import('../../../shared/types.js').PlayerState} me
   * @param {number} dt
   * @returns {number} ROUTE.* state after this tick
   */
  follow(me, dt) {
    if (this.next.state === JOB.DONE || this.next.state === JOB.FAILED) this._adopt(me);
    this.dirX = 0;
    this.dirZ = 0;
    this.wantJump = false;
    this.wantCrouch = false;
    this.canSprint = false;
    const job = this.cur;
    if (this.state !== ROUTE.FOLLOWING && !(this.state === ROUTE.PLANNING && job.count > 0)) return this.state;
    if (this.jumpWait > 0) this.jumpWait -= dt;

    // Tick off every waypoint already reached.
    let i = this.index;
    let dx = 0;
    let dz = 0;
    let dist = 0;
    for (;;) {
      if (i >= job.count) {
        this.index = i;
        if (this.state === ROUTE.PLANNING) return this.state;
        if (job.partial && this.goalNode >= 0) {
          // The list stopped short of a far goal: plan the rest from here.
          this.state = ROUTE.PLANNING;
          return this.state;
        }
        this.state = ROUTE.ARRIVED;
        return this.state;
      }
      dx = job.wx[i] - me.x;
      dz = job.wz[i] - me.z;
      dist = Math.sqrt(dx * dx + dz * dz);
      const dy = job.wy[i] - me.y;
      const flag = job.wFlag[i];
      const reach = flag & (WP.NARROW | WP.JUMP) ? REACH_NARROW : i === job.count - 1 ? 0.3 : REACH;
      // On the ground: a waypoint passed in mid-air (a jump that will fall short) is not reached.
      if (dist < reach && dy < 0.5 && dy > -0.6 && me.onGround) {
        i++;
        this._resetStall();
        continue;
      }
      // Walked past it (a wide corner): the next leg is already under way.
      if (i > 0 && i < job.count - 1 && (flag & (WP.NARROW | WP.JUMP | WP.DROP)) === 0 && dist < 0.9 && dy < 0.5 && dy > -0.6 && me.onGround) {
        const px = job.wx[i] - job.wx[i - 1];
        const pz = job.wz[i] - job.wz[i - 1];
        if (dx * px + dz * pz < 0) {
          i++;
          this._resetStall();
          continue;
        }
      }
      break;
    }
    this.index = i;
    const flag = job.wFlag[i];
    const rise = job.wy[i] - me.y;
    const special = (flag & (WP.JUMP | WP.DROP)) !== 0;
    // The leg being walked: from the previous waypoint (or where the route was taken over) to this one.
    const fromX = i > 0 ? job.wx[i - 1] : this.startX;
    const fromY = i > 0 ? job.wy[i - 1] : this.startY;
    const fromZ = i > 0 ? job.wz[i - 1] : this.startZ;
    const lx = job.wx[i] - fromX;
    const lz = job.wz[i] - fromZ;
    const len2 = lx * lx + lz * lz;
    let aimX = dx;
    let aimZ = dz;
    let off = 0;
    if (!special && len2 > 0.09) {
      // Steer at a point a little ahead on the leg's line rather than at its far end.
      const len = Math.sqrt(len2);
      let t = ((me.x - fromX) * lx + (me.z - fromZ) * lz) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = fromX + lx * t - me.x;
      const pz = fromZ + lz * t - me.z;
      off = Math.sqrt(px * px + pz * pz);
      const ahead = Math.min(1, t + ((flag & WP.NARROW) !== 0 ? CARROT_NARROW : CARROT) / len);
      aimX = fromX + lx * ahead - me.x;
      aimZ = fromZ + lz * ahead - me.z;
    }
    // Off the route (fell off a ledge, was pushed away, ended a fight somewhere else): plan again from here.
    const lowY = (fromY < job.wy[i] ? fromY : job.wy[i]) - 1.3;
    const highY = (fromY > job.wy[i] ? fromY : job.wy[i]) + 1.3;
    if (me.onGround && !special && !this.planning && this.goalNode >= 0 && (me.y < lowY || me.y > highY || off > OFF_LINE)) {
      if (!this.request(me, this.goalNode, { seed: (job.seed * 17 + 3) >>> 0 })) {
        this.cur.count = 0;
        this.state = ROUTE.FAILED;
        return this.state;
      }
    }
    if ((flag & WP.JUMP) !== 0) {
      // A climb is taken square on: from the node below, straight at the face. Running at
      // it from the side clips the corner or sails past the one cell the landing is.
      const grid = this.entry.grid;
      const tx = i > 0 ? fromX : grid.nodeX(job.startNode);
      const tz = i > 0 ? fromZ : grid.nodeZ(job.startNode);
      let ax = job.wx[i] - tx;
      let az = job.wz[i] - tz;
      const alen = Math.sqrt(ax * ax + az * az) || 1;
      ax /= alen;
      az /= alen;
      aimX = ax;
      aimZ = az;
      if (me.onGround && rise > MOVE.STEP_UP - 0.03) {
        const rx = me.x - tx;
        const rz = me.z - tz;
        const along = rx * ax + rz * az;
        const lateral = rz * ax - rx * az;
        const drift = me.vz * ax - me.vx * az;
        if (lateral > JUMP_LINE || lateral < -JUMP_LINE || along < -0.3 || drift > 1.2 || drift < -1.2) {
          // Not lined up yet: onto the take-off point first.
          if (rx * rx + rz * rz > 0.0016) {
            aimX = -rx;
            aimZ = -rz;
          }
        } else if (this.jumpWait <= 0) {
          this.wantJump = true;
          this.jumpWait = 0.55;
        }
      }
    }
    const aimLen = Math.sqrt(aimX * aimX + aimZ * aimZ);
    if (aimLen > 1e-4) {
      this.dirX = aimX / aimLen;
      this.dirZ = aimZ / aimLen;
    }
    this.wantCrouch = (flag & WP.CROUCH) !== 0;
    const nextFlag = i + 1 < job.count ? job.wFlag[i + 1] : 0;
    this.canSprint = (flag & (WP.NARROW | WP.JUMP | WP.CROUCH)) === 0 && (nextFlag & (WP.CROUCH | WP.JUMP)) === 0 && (dist > 2.2 || i < job.count - 1);
    this.remaining = dist;
    for (let k = i + 1; k < job.count && k < i + 12; k++) {
      this.remaining += Math.abs(job.wx[k] - job.wx[k - 1]) + Math.abs(job.wz[k] - job.wz[k - 1]);
    }

    // ---- is this getting anywhere? ----
    if (me.onGround) this.air = 0;
    else {
      this.air += dt;
      if (this.air < AIR_STUCK) return this.state;
    }
    if (this.bestDist < 0) {
      this.bestDist = dist;
    } else if (dist < this.bestDist - PROGRESS_STEP) {
      this.bestDist = dist;
      this.stall = 0;
    } else {
      this.stall += dt;
    }
    if (this.wriggle > 0) {
      // Side-step around whatever caught the hull, with a hop in case it is a lip.
      this.wriggle -= dt;
      const sx = -this.dirZ * this.wriggleSide;
      const sz = this.dirX * this.wriggleSide;
      this.dirX = this.dirX * 0.35 + sx;
      this.dirZ = this.dirZ * 0.35 + sz;
      const len = Math.sqrt(this.dirX * this.dirX + this.dirZ * this.dirZ) || 1;
      this.dirX /= len;
      this.dirZ /= len;
      this.canSprint = false;
    } else if (this.stall > STUCK_FAIL) {
      this.entry.grid.penalise(this.entry.grid.cluster[job.wNode[i]], PENALTY_FAIL);
      this.stats.stuckFails++;
      this.cur.count = 0;
      this.state = ROUTE.FAILED;
    } else if (this.stall > STUCK_REPLAN && this.replans === 0 && !this.planning) {
      // Something the grid does not know about is in the way: remember it and route around.
      this.entry.grid.penalise(this.entry.grid.cluster[job.wNode[i]], PENALTY_REPLAN);
      this.replans = 1;
      this.stats.stuckReplans++;
      const goal = this.goalNode;
      if (goal >= 0) {
        this.request(me, goal, { seed: (job.seed * 31 + 7) >>> 0, noise: 0.9 });
        this.state = ROUTE.FOLLOWING;
      }
    } else if (this.stall > STUCK_WRIGGLE && this.wriggle <= 0 && this.stall % 0.5 < dt && (flag & WP.JUMP) === 0) {
      this.wriggle = 0.3;
      this.wriggleSide = -this.wriggleSide;
      // A hop gets over a lip; under a low ceiling it only bangs the head.
      this.wantJump = this.jumpWait <= 0 && !this.wantCrouch;
      this.jumpWait = 0.4;
      this.stats.wriggles++;
    }
    return this.state;
  }

  /** The point `ahead` metres along the route from the current waypoint (for looking where one walks). */
  lookAhead(out, ahead) {
    const job = this.cur;
    let i = this.index;
    if (i >= job.count) return false;
    let left = ahead;
    while (i + 1 < job.count) {
      const dx = job.wx[i + 1] - job.wx[i];
      const dz = job.wz[i + 1] - job.wz[i];
      const seg = Math.sqrt(dx * dx + dz * dz);
      if (seg >= left) break;
      left -= seg;
      i++;
    }
    out.x = job.wx[i];
    out.y = job.wy[i];
    out.z = job.wz[i];
    return true;
  }
}
