// Box-vs-world movement for CollisionWorld.moveBox: axis-separated sweeps with
// sliding, automatic step-up, ground detection and the ground snap that keeps a
// walking player on stairs and ramps. Internal to shared/sim.
//
// Every sweep moves the box along ONE axis through the full swept volume, so
// nothing can be tunnelled at any speed, and it only ever moves the box in the
// requested direction, so a box that starts free of solids stays free of them
// and a box at rest converges to a fixed point (no jitter).
//
// Numbers pass into and between the methods of BoxMover through Float64Arrays
// (`args`, `sw`) instead of arguments and return values: a double crossing a
// call the JIT did not inline is boxed on the heap, a typed-array slot never is.

import { RAY } from '../constants.js';

/** @typedef {import('../types.js').MoveResult} MoveResult */
/** @typedef {import('./grid.js').SolidGrid} SolidGrid */

/** Distance kept from every surface. */
export const SKIN = 0.001;
/** A solid within this distance under the box is ground. */
export const GROUND_PROBE = 0.02;
/** Faces closer than this sideways do not count as overlapping (absorbs float noise on exact contact). */
const LATERAL_EPS = 1e-7;
/**
 * A solid whose near face lies further than this BEHIND the leading face of
 * the box never blocks the sweep (the box is beside it or already past it).
 * Within the tolerance it still blocks, so a box that is touching or slightly
 * inside a surface can back out of it but never sink deeper.
 */
const BEHIND_TOL = 0.1;
/** Extra margin when gathering candidate solids. */
const GATHER_PAD = 0.01;
/** Sweep results closer than this are the same contact. */
const CONTACT_EPS = 1e-9;

// Slots of BoxMover.sw.
/** In: signed distance the sweep wants to travel. */
const SW_WANT = 0;
/** Out: signed distance it may travel (same sign, never beyond). */
const SW_MOVED = 1;
/** Out: highest top among the solids at the contact that stopped it. */
const SW_TOP = 2;

export class BoxMover {
  /** @param {SolidGrid} grid */
  constructor(grid) {
    this.grid = grid;
    /** Candidate solids of the current move. */
    this.cand = new Int32Array(Math.max(8, grid.count));
    this.n = 0;
    /** Current box: [minX, minY, minZ, maxX, maxY, maxZ]. */
    this.bb = new Float64Array(6);
    /** Input of run(): [x, y, z, halfWidth, height, dx, dy, dz, stepUp]. */
    this.args = new Float64Array(9);
    /** Box handed to the grid when gathering candidates. */
    this.query = new Float64Array(6);
    /** _sweep input / output (SW_* slots). */
    this.sw = new Float64Array(3);
    // More about the last _sweep.
    this.blocked = false;
    this.hitSolid = -1;
  }

  /**
   * Move the box described by `this.args`. See CollisionWorld.moveBox for the
   * contract.
   * @param {MoveResult} out
   * @returns {MoveResult}
   */
  run(out) {
    const args = this.args;
    const x = args[0];
    const y = args[1];
    const z = args[2];
    const hw = args[3];
    const height = args[4];
    const dx = args[5];
    const dy = args[6];
    const dz = args[7];
    const stepUp = args[8];
    const bb = this.bb;
    const step = stepUp > 0 ? stepUp : 0;
    const adx = dx < 0 ? -dx : dx;
    const adz = dz < 0 ? -dz : dz;
    const below = (dy < 0 ? -dy : 0) + step + GROUND_PROBE + GATHER_PAD;
    const above = (dy > 0 ? dy : 0) + step + GATHER_PAD;
    // One grid query covers every position the box can reach in this call.
    const q = this.query;
    q[0] = x - hw - adx - GATHER_PAD;
    q[1] = y - below;
    q[2] = z - hw - adz - GATHER_PAD;
    q[3] = x + hw + adx + GATHER_PAD;
    q[4] = y + height + above;
    q[5] = z + hw + adz + GATHER_PAD;
    this.n = this.grid.queryBox(q, RAY.PLAYER, this.cand);
    const sw = this.sw;

    let px = x;
    let py = y;
    let pz = z;
    bb[0] = px - hw;
    bb[3] = px + hw;
    bb[1] = py;
    bb[4] = py + height;
    bb[2] = pz - hw;
    bb[5] = pz + hw;

    // Horizontal: X, then Z.
    sw[SW_WANT] = dx;
    this._sweep(0);
    const mx = sw[SW_MOVED];
    let hitX = this.blocked;
    const lowX = hitX && sw[SW_TOP] <= y + step + LATERAL_EPS;
    px += mx;
    bb[0] = px - hw;
    bb[3] = px + hw;
    sw[SW_WANT] = dz;
    this._sweep(2);
    const mz = sw[SW_MOVED];
    let hitZ = this.blocked;
    const lowZ = hitZ && sw[SW_TOP] <= y + step + LATERAL_EPS;
    pz += mz;
    bb[2] = pz - hw;
    bb[5] = pz + hw;

    // Step-up: when what stopped the box is low enough, redo the horizontal
    // move with the box lifted, then set it back down. Kept only if it got
    // further AND came to rest on something higher than where it stood (i.e.
    // it climbed onto the obstacle).
    let stepped = 0;
    if (step > 0 && (lowX || lowZ)) {
      bb[0] = x - hw;
      bb[3] = x + hw;
      bb[2] = z - hw;
      bb[5] = z + hw;
      sw[SW_WANT] = step;
      this._sweep(1);
      const lift = sw[SW_MOVED];
      let accepted = false;
      if (lift > 1e-6) {
        bb[1] = y + lift;
        bb[4] = y + lift + height;
        sw[SW_WANT] = dx;
        this._sweep(0);
        const sx = sw[SW_MOVED];
        const sHitX = this.blocked;
        const qx = x + sx;
        bb[0] = qx - hw;
        bb[3] = qx + hw;
        sw[SW_WANT] = dz;
        this._sweep(2);
        const sz = sw[SW_MOVED];
        const sHitZ = this.blocked;
        const qz = z + sz;
        bb[2] = qz - hw;
        bb[5] = qz + hw;
        if (abs(sx) + abs(sz) > abs(mx) + abs(mz) + CONTACT_EPS) {
          sw[SW_WANT] = -lift;
          this._sweep(1);
          const drop = sw[SW_MOVED];
          // Landing back on the level it left (a hop clean over something thin) is not a step.
          if (this.blocked && sw[SW_TOP] > y + LATERAL_EPS) {
            accepted = true;
            px = qx;
            pz = qz;
            py = y + lift + drop;
            hitX = sHitX;
            hitZ = sHitZ;
            stepped = py - y;
          }
        }
      }
      if (!accepted) {
        bb[0] = px - hw;
        bb[3] = px + hw;
        bb[2] = pz - hw;
        bb[5] = pz + hw;
      }
      bb[1] = py;
      bb[4] = py + height;
    }

    // Vertical.
    sw[SW_WANT] = dy;
    this._sweep(1);
    const hitY = this.blocked;
    py += sw[SW_MOVED];
    bb[1] = py;
    bb[4] = py + height;

    // Ground: only for a box that is not moving up.
    let ground = -1;
    if (dy <= 0) {
      ground = this._groundUnder();
      if (ground < 0 && step > 0) {
        // Ground snap: walking off a stair tread or down a ramp.
        sw[SW_WANT] = -step;
        this._sweep(1);
        if (this.blocked) {
          const under = this.hitSolid;
          const snap = sw[SW_MOVED];
          py += snap;
          bb[1] = py;
          bb[4] = py + height;
          stepped += snap;
          ground = this._groundUnder();
          if (ground < 0) ground = under;
        }
      }
    }

    out.x = px;
    out.y = py;
    out.z = pz;
    out.hitX = hitX;
    out.hitY = hitY;
    out.hitZ = hitZ;
    out.onGround = ground >= 0;
    out.groundSolid = ground;
    out.stepped = stepped;
    return out;
  }

  /**
   * How far can the current box travel along one axis? Reads the signed
   * distance wanted from sw[SW_WANT]; writes the signed distance allowed to
   * sw[SW_MOVED] and sets `blocked`, `hitSolid` and sw[SW_TOP].
   * @param {number} axis 0 x, 1 y, 2 z
   */
  _sweep(axis) {
    const sw = this.sw;
    const delta = sw[SW_WANT];
    this.blocked = false;
    this.hitSolid = -1;
    sw[SW_MOVED] = 0;
    sw[SW_TOP] = -Infinity;
    if (!(delta > 0 || delta < 0)) return;
    const bb = this.bb;
    const box = this.grid.box;
    const cand = this.cand;
    const b = axis === 0 ? 1 : 0;
    const c = axis === 2 ? 1 : 2;
    const forward = delta > 0;
    const want = forward ? delta : -delta;
    const lead = forward ? bb[axis + 3] : bb[axis];
    const bLo = bb[b];
    const bHi = bb[b + 3];
    const cLo = bb[c];
    const cHi = bb[c + 3];
    let room = want;
    let hit = -1;
    let top = -Infinity;
    for (let k = 0, n = this.n; k < n; k++) {
      const i = cand[k];
      const o = i * 6;
      if (bHi <= box[o + b] + LATERAL_EPS || bLo >= box[o + b + 3] - LATERAL_EPS) continue;
      if (cHi <= box[o + c] + LATERAL_EPS || cLo >= box[o + c + 3] - LATERAL_EPS) continue;
      const gap = forward ? box[o + axis] - lead : lead - box[o + axis + 3];
      if (gap < -BEHIND_TOL) continue;
      let r = gap - SKIN;
      if (r < 0) r = 0;
      if (r < room - CONTACT_EPS) {
        room = r;
        hit = i;
        top = box[o + 4];
      } else if (r <= room + CONTACT_EPS) {
        if (r < room) room = r;
        if (hit < 0) hit = i;
        if (box[o + 4] > top) top = box[o + 4];
      }
    }
    if (room < want) {
      this.blocked = true;
      this.hitSolid = hit;
      sw[SW_TOP] = top;
    }
    sw[SW_MOVED] = forward ? room : -room;
  }

  /**
   * The solid the current box stands on: the highest top within GROUND_PROBE
   * under the feet. Between tops at the same height the one under the centre
   * of the box wins (footstep surface), then the lowest index.
   * @returns {number} solid index or -1
   */
  _groundUnder() {
    const bb = this.bb;
    const box = this.grid.box;
    const cand = this.cand;
    const feet = bb[1];
    const cx = (bb[0] + bb[3]) * 0.5;
    const cz = (bb[2] + bb[5]) * 0.5;
    let best = -1;
    let bestTop = -Infinity;
    let bestCentred = false;
    for (let k = 0, n = this.n; k < n; k++) {
      const i = cand[k];
      const o = i * 6;
      if (bb[3] <= box[o] + LATERAL_EPS || bb[0] >= box[o + 3] - LATERAL_EPS) continue;
      if (bb[5] <= box[o + 2] + LATERAL_EPS || bb[2] >= box[o + 5] - LATERAL_EPS) continue;
      const top = box[o + 4];
      const gap = feet - top;
      if (gap > GROUND_PROBE || gap < -BEHIND_TOL) continue;
      const centred = cx >= box[o] && cx <= box[o + 3] && cz >= box[o + 2] && cz <= box[o + 5];
      if (top > bestTop + 1e-6) {
        best = i;
        bestTop = top;
        bestCentred = centred;
      } else if (top > bestTop - 1e-6 && centred && !bestCentred) {
        best = i;
        bestCentred = true;
      }
    }
    return best;
  }
}

function abs(v) {
  return v < 0 ? -v : v;
}
