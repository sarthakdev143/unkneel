// One bot. Every tick: sense, decide who (if anyone) to fight, run the fight
// or the errand in hand, and turn what that wants (a direction to walk, a
// place to look, a trigger to pull) into the four fields of an input cmd.
// The bot knows the match only through BotMatchApi and acts only through its
// buttons and view angles, exactly as a player does.

import { BUTTON, LEAN_BUTTONS, PHASE } from '../../shared/constants.js';
import { WEAPON_IDS, WEAPONS } from '../../shared/weapons.js';
import { recoilKick, shotSeed } from '../../shared/ballistics.js';
import { eyeHeight } from '../../shared/pose.js';
import { heldGunDef } from '../../shared/playerState.js';
import { getSkill, getRole } from './skill.js';
import { Senses } from './senses.js';
import { Aim } from './aim.js';
import { Gun } from './gun.js';
import { CoverSearch, seekCover } from './cover.js';
import { createMotion, moveButtons, isForwardOnly, canStep } from './motion.js';
import { ensureNav, pumpNav } from './nav/cache.js';
import { Route } from './nav/route.js';
import { getBoard } from './team.js';
import { ERRAND, ERRAND_NAMES, COVER, endErrand, startHunt, objectiveGoal } from './errands.js';
import { roam } from './roam.js';
import { fight, nextLeg } from './fight.js';
import { considerUtility, dodgeGrenades } from './grenade.js';

/** Walking a route without getting anywhere for this long: drop everything and scramble free. */
const WATCHDOG_S = 3;
const WATCHDOG_MOVE = 0.9;
/** A winded bot (CONTRACT 5.2 rule 13) walks until its stamina is back to this, not just to STAMINA_RESUME. */
const BOT_SPRINT_RESUME = 0.6;
/** A bot starts a tactical sprint with at least this much stamina. */
const BOT_TAC_STAMINA = 0.5;

const _kick = { pitch: 0, yaw: 0 };

export class Bot {
  /**
   * @param {import('../../shared/types.js').BotMatchApi} api
   * @param {number} id
   * @param {'recruit'|'regular'|'veteran'} difficulty
   */
  constructor(api, id, difficulty) {
    this.api = api;
    this.id = id;
    this.difficulty = difficulty;
    this.skill = getSkill(difficulty);
    this.entry = ensureNav(api.world, api.mapDef);
    this.grid = this.entry.grid;
    this.board = getBoard(api, this.grid);
    /** @type {any} the side's board; known once the bot has a team */
    this.side = null;
    this.senses = new Senses(api, id, this.skill);
    this.aim = new Aim(this.skill, api.random);
    this.gun = new Gun(api, this.skill);
    this.route = new Route(this.entry);
    this.cover = new CoverSearch(api, this.grid);
    this.motion = createMotion();
    this.out = { buttons: 0, yaw: api.random() * Math.PI * 2 - Math.PI, pitch: 0, slot: 0 };
    this.aim.reset(this.out.yaw, 0);
    this.alive = false;

    // ---- this tick's wishes (reset every think) ----
    this.wishX = 0;
    this.wishZ = 0;
    this.sprint = false;
    this.crouch = false;
    this.jump = false;
    this.buttons = 0;
    /** True on a tick whose movement follows a planned route (what the harness calls "pathing"). */
    this.routeDriven = false;

    // ---- fighting ----
    this.targetId = 0;
    this.retargetAt = 0;
    this.fightId = 0;
    this.fightSince = 0;
    this.fightDist = 20;
    this.aimHead = false;
    this.chestClear = true;
    /** ZONE.* aimed at this tick of the fight: always one in sight (fight.js aimZone). */
    this.aimZone = 1;
    this.fightCrouch = false;
    this.fightStill = false;
    this.style = 0;
    this.styleAt = 0;
    this.strafeDir = 1;
    this.strafeUntil = 0;
    /** Leaning into this strafe leg (rolled per leg in fight.js nextLeg; sign follows strafeDir). */
    this.leanOn = false;
    this.strafeBlocked = false;
    /** When the strafe last turned back (fight.js nextLeg / wallTurn). */
    this.strafeTurnAt = -1e9;
    /** Fighting from where it stands: when the next side-step comes, its way, and when it ends. */
    this.stepAt = 0;
    this.stepDir = 1;
    this.stepUntil = 0;
    this.advanceAt = 0;
    this.lostAt = -1e9;
    this.peekNode = -1;
    this.coverRetryAt = 0;
    this.coverLow = false;
    this.coverWhy = COVER.NONE;
    this.coverMinUntil = 0;
    this.postRetryAt = 0;
    this.crossfireAt = 0;
    this.popUp = false;
    this.popAt = 0;
    this.exposed = 0;
    /** The enemy whose vanishing point is being watched from cover. */
    this.watchId = 0;
    this.threatX = 0;
    this.threatY = 0;
    this.threatZ = 0;

    // ---- grenades ----
    this.throwPhase = 0;
    this.throwLethal = true;
    this.throwYaw = 0;
    this.throwPitch = 0;
    this.throwCook = 0;
    this.throwAt = 0;
    this.throwHeld = 0;
    this.nadeAt = 0;
    this.fleeUntil = 0;
    this.fleeX = 0;
    this.fleeZ = 0;
    /** Frags this bot has looked at (grenade.js): their ids, and whether it noticed them (1) or not (2). */
    this.nadeIds = new Int32Array(8).fill(-1);
    this.nadeState = new Uint8Array(8);
    this.nadeHead = 0;

    // ---- errands ----
    this.objKey = '';
    this.errand = ERRAND.NONE;
    this.errandAt = 0;
    this.goalNode = -1;
    this.goalX = 0;
    this.goalY = 0;
    this.goalZ = 0;
    this.lanes = false;
    this.requestAt = 0;
    this.requestFails = 0;
    this.zones = new Int32Array(48);
    this.zoneCount = 0;
    this.vantage = -1;
    /** The vantage this bot means to hold (it survives the interruptions on the way there). */
    this.planVantage = -1;
    /** Where and when this life began (errands.js: no vantage beside it at once). */
    this.spawnX = 0;
    this.spawnZ = 0;
    this.spawnAt = -1e9;
    /** An upper-floor patrol goal it still means to reach, and how often it will take it up again. */
    this.planUp = -1;
    this.planUpTries = 0;
    this.respondingTo = 0;
    this.holding = false;
    this.holdUntil = 0;
    this.holdYaw = 0;
    this.holdCrouch = false;
    this.scanPhase = 0;
    this.scanUntil = 0;
    this.scanBase = 0;
    this.scanDir = 1;
    this.huntId = 0;
    this.huntUntil = 0;
    this.huntGaveUpAt = -1e9;
    this.alertHeeded = 0;
    this.lookUntil = 0;
    this.lookX = 0;
    this.lookY = 0;
    this.lookZ = 0;
    this.lookUrgent = false;
    this.glanceAt = 0;
    this.glanceUntil = 0;
    this.glanceYaw = 0;
    this.sprintMood = true;
    this.tacMood = false;
    this.catchBreath = false; // winded on this life's last run: walking until BOT_SPRINT_RESUME
    this.wanderYaw = this.out.yaw;
    this.wanderUntil = 0;

    // ---- watchdog ----
    this.wdWant = 0;
    this.wdTimer = 0;
    this.wdX = new Float32Array(8);
    this.wdZ = new Float32Array(8);
    this.wdHead = 0;
    this.scrambleUntil = 0;
    this.scrambleYaw = 0;

    /** Counters read by the dev harness. */
    this.stats = {
      pathFails: 0, unsticks: 0, coverRuns: 0, throws: 0, throwsSolved: 0, hunts: 0, lives: 0,
      // Cover searches begun and cover found, by reason (index COVER.*).
      coverSought: [0, 0, 0, 0, 0, 0], coverFound: [0, 0, 0, 0, 0, 0],
    };
    /** The last error think() or onEvent() recovered from, if any. */
    this.lastError = null;
  }

  /** What the bot is doing, for the dev harness. */
  get activity() {
    if (this.fightId) return 'fight';
    if (this.holding) return this.errand === ERRAND.COVER ? 'in cover' : 'holding';
    return ERRAND_NAMES[this.errand];
  }

  _view(id) {
    const players = this.senses.players;
    for (let i = 0; i < players.length; i++) if (players[i].id === id) return players[i];
    return null;
  }

  _spawned(me, now) {
    this.alive = true;
    this.stats.lives++;
    this.spawnX = me.x;
    this.spawnZ = me.z;
    this.spawnAt = now;
    this.side = this.board.side(this.api.mode, me.team, this.id);
    this.senses.reset();
    this.planVantage = -1;
    this.planUp = -1;
    this.aim.reset(me.yaw, 0);
    this.gun.reset();
    endErrand(this);
    this.cover.active = false;
    this.targetId = 0;
    this.fightId = 0;
    this.throwPhase = 0;
    this.fleeUntil = 0;
    this.scanUntil = 0;
    this.lookUntil = 0;
    this.huntId = 0;
    this.lostAt = -1e9;
    this.peekNode = -1;
    this.wdWant = 0;
    this.scrambleUntil = 0;
    this.motion.err = 0;
    this.watchId = 0;
    this.coverWhy = COVER.NONE;
    this.coverRetryAt = 0;
    this.postRetryAt = 0;
    this.exposed = 0;
    this.huntGaveUpAt = -1e9;
    this.glanceAt = now + 1500 + this.api.random() * 3000;
    this.sprintMood = this.api.random() < this.skill.sprint;
    // Whether this life's runs use the tactical sprint (the sim rations it by its stamina).
    this.tacMood = this.api.random() < (this.skill.tacSprint ?? 0);
    this.catchBreath = false;
    this.wanderYaw = me.yaw;
    this.wanderUntil = 0;
  }

  /** Start the decisions over after an internal error; the body carries on. */
  recover() {
    this.out.buttons = 0;
    this.targetId = 0;
    this.fightId = 0;
    this.throwPhase = 0;
    this.cover.active = false;
    this.holding = false;
    try {
      endErrand(this);
    } catch {
      this.errand = ERRAND.NONE;
    }
  }

  _died() {
    this.alive = false;
    endErrand(this);
    this.cover.active = false;
    this.targetId = 0;
    this.fightId = 0;
    this.throwPhase = 0;
  }

  /**
   * @param {number} dt
   * @returns {{buttons:number, yaw:number, pitch:number, slot:number}} the same object every call
   */
  think(dt) {
    const api = this.api;
    const out = this.out;
    out.buttons = 0;
    const now = api.time();
    const tick = api.tick();
    const entry = this.entry;
    pumpNav(entry, tick);
    const me = api.self(this.id);
    if (!me || !me.alive) {
      if (this.alive) this._died();
      return out;
    }
    if (!this.alive) this._spawned(me, now);
    const aim = this.aim;
    if (api.phase() !== PHASE.LIVE) {
      // Frozen for the countdown: look about, nothing else.
      aim.look(me.yaw + Math.sin(now * 0.0011 + this.id) * 0.012, 0, dt, 0.5);
      out.yaw = aim.yaw;
      out.pitch = aim.pitch;
      return out;
    }

    this.wishX = 0;
    this.wishZ = 0;
    this.sprint = false;
    this.crouch = false;
    this.jump = false;
    this.buttons = 0;
    this.routeDriven = false;

    const blind = api.flashedUntil(this.id) > now;
    this.senses.update(me, now, tick, aim.yaw, aim.pitch, blind, this.targetId);
    if (this.side) this.side.tick(now);

    if (now >= this.retargetAt || (this.targetId !== 0 && !this.senses.noticed[this.targetId])) {
      this.retargetAt = now + 160;
      this.targetId = blind ? 0 : this.senses.pickTarget(me, this.targetId, now);
    }
    const target = this.targetId ? this._view(this.targetId) : null;

    if (now < this.scrambleUntil) {
      this._scramble(me, now, dt);
    } else if (dodgeGrenades(this, me, now)) {
      // A frag at the feet outranks everything.
      this.wishX = this.fleeX;
      this.wishZ = this.fleeZ;
      this.sprint = true;
      aim.look(Math.atan2(-this.fleeX, -this.fleeZ), 0, dt, 1.6);
    } else if (blind) {
      this._blind(me, now, dt);
    } else if (target && target.alive) {
      fight(this, me, target, now, dt);
    } else {
      if (this.fightId) this._fightOver(me, now);
      if (!considerUtility(this, me, now, dt)) roam(this, me, now, dt);
    }
    this._applyWishes(me, now, dt);
    return out;
  }

  /**
   * The target is gone from view (or dead). If it is still out there: go after
   * it, or get behind something and watch the spot it vanished at. Which one
   * is a matter of weapon (a shotgun pushes, a rifle waits), of health, and of
   * what is left in the magazine.
   */
  _fightOver(me, now) {
    const lost = this.fightId;
    this.fightId = 0;
    this.style = 0;
    if (this.errand === ERRAND.COVER) return;
    // An urgent objective (21c) outranks the hunt/cover fallout below: the carrier
    // plants, the nearest defender defuses, the nearest attacker fetches the bomb.
    // (A threat actually in sight still interrupts through think()'s fight branch.)
    const goal = objectiveGoal(this, me);
    if (goal && (goal.key === 'carrier' || goal.key === 'defuse' || goal.key === 'pickup')) {
      this.cover.active = false;
      endErrand(this);
      return;
    }
    this.cover.active = false;
    endErrand(this);
    const p = this._view(lost);
    const senses = this.senses;
    // The gun in the hands; null with the knife out (no magazine, so nothing spent).
    const def = heldGunDef(me);
    // Whatever became of the enemy: hurt, or with a spent magazine, the next thing is to get
    // out of sight and put that right (health comes back by itself, given a few quiet seconds).
    const hurt = me.health < 72 && now - senses.hurtAt < 6000;
    const spent = def !== null && me.ammo[me.slot] < def.magSize * 0.35 && me.reserve[me.slot] > 0;
    const lx = senses.lastX[lost];
    const ly = senses.lastY[lost] + eyeHeight(0);
    const lz = senses.lastZ[lost];
    if ((hurt || spent) && this.api.random() < this.skill.coverUse && seekCover(this, me, lx, ly, lz, hurt ? COVER.HURT : COVER.RELOAD)) return;
    if (!p || !p.alive || senses.seenAt[lost] <= 0 || now - this.huntGaveUpAt < 1500) return;
    let push = getRole(WEAPONS[me.weapons[0]].id).push * (0.45 + 0.55 * (me.health / 100));
    if (def !== null && me.ammo[me.slot] < def.magSize * 0.3) push *= 0.5;
    // The unseasoned run after everything.
    push += (1 - this.skill.coverUse) * 0.45;
    if (this.api.random() >= push) {
      this.watchId = lost;
      if (seekCover(this, me, lx, ly, lz, COVER.WATCH)) return;
    }
    if (startHunt(this, me, lost, now)) this.stats.hunts++;
  }

  /** Flashed: no target, no aim; keep moving so as not to be shot standing. */
  _blind(me, now, dt) {
    this.buttons |= this.gun.idle(me, now, dt, true);
    if (now >= this.strafeUntil) nextLeg(this, now, this.api.random);
    const sx = Math.cos(this.aim.yaw) * this.strafeDir;
    const sz = -Math.sin(this.aim.yaw) * this.strafeDir;
    if (canStep(this, me, sx, sz, 0.9)) {
      this.wishX = sx;
      this.wishZ = sz;
    }
    this.crouch = (this.id & 1) === 0;
    // The view wanders: there is nothing to steer it by.
    this.aim.look(this.aim.yaw + Math.sin(now * 0.004 + this.id) * 0.02, this.aim.pitch * 0.98, dt, 0.5);
  }

  /**
   * Going nowhere (the watchdog below), or nowhere to plan from (standing on
   * something the grid has no way off): scramble away in a fresh direction.
   */
  unstick(now) {
    this.stats.unsticks++;
    this.wdWant = 0;
    this.scrambleYaw = this.aim.yaw + Math.PI * (0.5 + this.api.random());
    this.scrambleUntil = now + 700;
  }

  /** Stuck for seconds: shove off in a fresh direction, hopping, then start over. */
  _scramble(me, now, dt) {
    const fx = -Math.sin(this.scrambleYaw);
    const fz = -Math.cos(this.scrambleYaw);
    this.wishX = fx;
    this.wishZ = fz;
    this.jump = Math.floor(now / 300) % 2 === 0 && me.onGround;
    this.aim.look(this.scrambleYaw, 0, dt, 1.2);
    this.buttons |= this.gun.idle(me, now, dt, true);
  }

  /** Wishes -> buttons, plus the watchdog over route walking. */
  _applyWishes(me, now, dt) {
    const out = this.out;
    const yaw = this.aim.yaw;
    let b = this.buttons;
    // Stamina (CONTRACT 5.2 rule 13): once winded, the bot catches its breath before it runs again.
    if (me.winded) this.catchBreath = true;
    else if (me.stamina >= BOT_SPRINT_RESUME) this.catchBreath = false;
    const move = moveButtons(this.motion, yaw, this.wishX, this.wishZ);
    b |= move;
    if (this.crouch) {
      // Never CROUCH and SPRINT together: that is a slide, and a slide does not steer.
      b |= BUTTON.CROUCH;
    } else if (this.sprint && !this.catchBreath && isForwardOnly(move) && (b & (BUTTON.FIRE | BUTTON.ADS)) === 0) {
      b |= BUTTON.SPRINT;
      // A run with nobody in sight: the tactical sprint, if this life has the mood for it. The sim
      // starts one on a press only (CONTRACT 5.2 rule 2): the bit goes up once the run is a sprint
      // with BOT_TAC_STAMINA in the pool, stays up while it lasts, and drops when it ends.
      if (this.tacMood && this.targetId === 0 && (me.tacSprinting || (me.sprinting && me.stamina >= BOT_TAC_STAMINA))) b |= BUTTON.TAC_SPRINT;
    }
    // Slide the approach home (skill.slide): closing on a known or hunted enemy, a crouch
    // press at sprint speed starts the sim's slide (sprintReady needs the SPRINT bit and a
    // bare hip on the pulse tick); the fight then continues crouched out of it. Rate-rolled
    // per tick so the slide comes at a believable moment in the approach, not always at 16 m.
    const slideDist = this.targetId ? this.fightDist
      : this.huntId && this.senses.seenAt[this.huntId] > 0
        ? Math.hypot(this.senses.lastX[this.huntId] - me.x, this.senses.lastZ[this.huntId] - me.z)
        : this.senses.alertId && now - this.senses.alertAt < 3000
          ? Math.hypot(this.senses.alertX - me.x, this.senses.alertZ - me.z)
          : Infinity;
    if ((b & BUTTON.FORWARD) !== 0 && (b & (BUTTON.FIRE | BUTTON.ADS | LEAN_BUTTONS)) === 0
      && me.onGround && !me.sliding && me.slideCooldown <= 0 && !this.crouch
      && slideDist > 4 && slideDist < 16 && this.api.random() < this.skill.slide * dt * 2) {
      b |= BUTTON.CROUCH | BUTTON.SPRINT;
      this.crouch = true;
    }
    // Lean into the strafe while fighting (skill.lean, rolled per leg in fight.js).
    if (this.targetId && this.leanOn) b |= this.strafeDir > 0 ? BUTTON.LEAN_RIGHT : BUTTON.LEAN_LEFT;
    else if (!this.targetId) this.leanOn = false;
    if (this.jump && (me.prevButtons & BUTTON.JUMP) === 0) b |= BUTTON.JUMP;
    out.buttons = b;
    out.yaw = yaw;
    out.pitch = this.aim.pitch;
    out.slot = this.gun.slot;

    // Watchdog: route walking that covers no ground.
    if (this.routeDriven && me.onGround) this.wdWant += dt;
    else if (!this.routeDriven) this.wdWant = 0;
    this.wdTimer += dt;
    if (this.wdTimer >= 0.5) {
      this.wdTimer = 0;
      this.wdHead = (this.wdHead + 1) & 7;
      this.wdX[this.wdHead] = me.x;
      this.wdZ[this.wdHead] = me.z;
      if (this.wdWant >= WATCHDOG_S) {
        const old = (this.wdHead - 6 + 8) & 7;
        const dx = me.x - this.wdX[old];
        const dz = me.z - this.wdZ[old];
        if (dx * dx + dz * dz < WATCHDOG_MOVE * WATCHDOG_MOVE) {
          const grid = this.grid;
          if (grid.ready) {
            const node = grid.nodeAt(me.x, me.y, me.z, 0.9, 3);
            if (node >= 0) grid.penalise(grid.cluster[node], 8);
          }
          endErrand(this);
          this.unstick(now);
        }
      }
    }
  }

  /** @param {import('../../shared/types.js').GameEvent} ev */
  onEvent(ev) {
    const type = ev.type;
    if (type === 'fire') {
      const now = this.api.time();
      if (ev.id === this.id) {
        if (!this.alive) return;
        const me = this.api.self(this.id);
        const def = WEAPONS[WEAPON_IDS[ev.w]];
        if (!me || !def) return;
        // The view kicks like a player's; skill pulls part of it straight back.
        recoilKick(_kick, def, Math.max(0, me.burstShots - 1), shotSeed(this.id, ev.seq), me.adsProgress, me.crouched);
        const felt = 1 - this.skill.recoilComp;
        this.aim.kick(_kick.yaw * felt, _kick.pitch * felt);
        this.gun.onShot(now, this.fightDist);
      } else {
        // A shot shows on everyone's minimap; the board keeps the weapon's loudness with it,
        // so a bot only hunts pings it could actually hear (team.js bestLead).
        this.board.ping(ev.id, ev.ox, ev.oy - 1.6, ev.oz, now, WEAPONS[WEAPON_IDS[ev.w]]?.loudness ?? 0);
      }
    } else if (type === 'hit') {
      if (ev.victim === this.id && this.alive) {
        const me = this.api.self(this.id);
        this.senses.hurt(ev.attacker, ev.sx, ev.sy, ev.sz, this.api.time(), me ? me.x : ev.sx, me ? me.z : ev.sz);
        if (ev.attacker !== 0) this.aim.flinch();
      }
    } else if (type === 'down' || type === 'revived') {
      const id = ev.id;
      const downed = this.senses.allyDowned;
      if (id !== this.id && id > 0 && id < downed.length && !this.api.isEnemy(this.id, id)) {
        downed[id] = type === 'down' ? 1 : 0;
      }
    } else if (type === 'kill') {
      const victim = ev.victim;
      if (victim === this.targetId) this.targetId = 0;
      if (victim === this.huntId) this.huntId = 0;
      if (victim === this.watchId) this.watchId = 0;
      const self = victim === this.id;
      const enemy = !self && this.api.isEnemy(this.id, victim);
      if (!self && !enemy) {
        // A dead team-mate is forgotten: no reviving or electing it.
        const seenAt = this.senses.allySeenAt;
        if (victim > 0 && victim < seenAt.length) {
          seenAt[victim] = 0;
          this.senses.allyDowned[victim] = 0;
        }
      }
      if (this.side && (self || !enemy)) {
        this.side.death(this.grid.zoneAt(ev.x, ev.y, ev.z), ev.tick * 256 + victim);
      }
    }
  }

  dispose() {
    endErrand(this);
    this.cover.active = false;
    this.alive = false;
  }
}
