// CollisionWorld: every spatial query in the game (movement sweeps, bullets,
// line of sight, grenades, camera, AO bake, bot navigation).
//
// Signatures, argument order, return values and the result containers are the
// CONTRACT (docs/CONTRACT.md section 5.1). All collision is axis-aligned boxes
// (MapDef.solids) indexed in a uniform grid (grid.js); the hull sweep lives in
// boxMove.js. Deterministic and allocation-free after construction.
// MapDef.sightBlockers (foliage, cloth, sign panels) sit in a grid of their
// own: only sightLine / sightBlocked read them, never the simulation.

import { RAY, MAX_PENETRATIONS, SOLID } from '../constants.js';
import { penetrationCost, penetrationDamageMul } from '../ballistics.js';
import { getSurfaceByIndex } from '../materials.js';
import { SolidGrid, RAY_OX, RAY_OY, RAY_OZ, RAY_DX, RAY_DY, RAY_DZ, RAY_TMIN, RAY_TMAX, RAY_HIT, RAY_EXIT } from './grid.js';
import { BoxMover } from './boxMove.js';

/** @typedef {import('../types.js').MapDef} MapDef */
/** @typedef {import('../types.js').Solid} Solid */
/** @typedef {import('../types.js').MoveResult} MoveResult */
/** @typedef {import('../types.js').RayHit} RayHit */
/** @typedef {import('../types.js').BulletTrace} BulletTrace */
/** @typedef {import('../types.js').BulletImpact} BulletImpact */
/** @typedef {import('../types.js').SightBlocker} SightBlocker */

/** @type {ReadonlyArray<SightBlocker>} */
const NO_BLOCKERS = Object.freeze([]);

/** @returns {MoveResult} */
export function createMoveResult() {
  return { x: 0, y: 0, z: 0, hitX: false, hitY: false, hitZ: false, onGround: false, groundSolid: -1, stepped: 0 };
}
/** @returns {RayHit} */
export function createRayHit() {
  return { t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: -1, surface: 0 };
}
/** @returns {BulletTrace} with MAX_PENETRATIONS * 2 + 1 preallocated impacts */
export function createBulletTrace() {
  const impacts = [];
  for (let i = 0; i < MAX_PENETRATIONS * 2 + 1; i++) {
    impacts.push({ t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: -1, surface: 0, exit: false, mul: 1 });
  }
  return { count: 0, impacts, endT: 0, stopped: false };
}

/**
 * Damage multiplier of a traced bullet at distance `t` along its path: the
 * `mul` of the last impact with impact.t <= t, or 1 before the first impact.
 * @param {BulletTrace} trace @param {number} t
 * @returns {number}
 */
export function traceDamageMul(trace, t) {
  let mul = 1;
  for (let i = 0; i < trace.count; i++) {
    if (trace.impacts[i].t <= t) mul = trace.impacts[i].mul;
    else break;
  }
  return mul;
}

/**
 * Write an axis-aligned unit normal for the ray in `ray` (SolidGrid.ray).
 * `axis` < 0 (the ray started inside the solid) picks the dominant axis of
 * the direction. `sign` = -1 gives the normal opposing the ray (entry face),
 * +1 the one along it (exit face).
 * @param {{nx:number, ny:number, nz:number}} out
 * @param {number} axis @param {Float64Array} ray @param {number} sign
 */
function setNormal(out, axis, ray, sign) {
  const dx = ray[RAY_DX];
  const dy = ray[RAY_DY];
  const dz = ray[RAY_DZ];
  if (axis < 0) {
    const ax = dx < 0 ? -dx : dx;
    const ay = dy < 0 ? -dy : dy;
    const az = dz < 0 ? -dz : dz;
    axis = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
  }
  const d = axis === 0 ? dx : axis === 1 ? dy : dz;
  const n = d > 0 ? sign : -sign;
  out.nx = axis === 0 ? n : 0;
  out.ny = axis === 1 ? n : 0;
  out.nz = axis === 2 ? n : 0;
}

export class CollisionWorld {
  /**
   * @param {MapDef} mapDef the world keeps a reference to mapDef.solids (never mutates it)
   */
  constructor(mapDef) {
    /** @type {MapDef} */
    this.mapDef = mapDef;
    /** @type {Solid[]} index = the `solid` field of every query result */
    this.solids = mapDef.solids;
    /** @type {{min: number[], max: number[]}} */
    this.bounds = mapDef.bounds;
    this._grid = new SolidGrid(this.solids);
    this._mover = new BoxMover(this._grid);
    /** @type {Map<number, number[]>} prop index -> the solids that prop put in the world */
    this._propSolids = new Map();
    for (let i = 0; i < this.solids.length; i++) {
      const s = this.solids[i];
      if (s.kind !== 'prop') continue;
      const list = this._propSolids.get(s.prop);
      if (list) list.push(i);
      else this._propSolids.set(s.prop, [i]);
    }
    /** Scratch box for overlap queries. */
    this._box = new Float64Array(6);
    /** traceBullet's penetration power on its way into _trace. */
    this._power = new Float64Array(1);
    /** @type {ReadonlyArray<SightBlocker>} what stops the eye and nothing else (sightLine, sightBlocked) */
    this.sightBlockers = mapDef.sightBlockers || NO_BLOCKERS;
    /** Their grid (a SolidGrid reads only min / max; flags and surface read as 0); null when there are none. */
    this._sight = this.sightBlockers.length > 0 ? new SolidGrid(/** @type {any} */ (this.sightBlockers)) : null;
  }

  /**
   * The prop at `propIndex` is burnt out: its solid no longer stops a bullet (it still stops a
   * player, and the eye). The flag lives in the grid, so every query sees it at once, and it lives in
   * THIS world only: a match that burns a car does not burn it in another match on the same map.
   * @param {number} propIndex the map's prop index (MapDef.props)
   * @returns {number} how many solids it opened
   */
  hollowProp(propIndex) {
    const list = this._propSolids.get(propIndex);
    if (!list) return 0;
    const flags = this._grid.flags;
    for (let i = 0; i < list.length; i++) flags[list[i]] |= SOLID.HOLLOW;
    return list.length;
  }

  /**
   * Sweep an upright box (the player hull) and slide along whatever it hits.
   * The box has a square footprint of half-width `halfWidth`, height `height`,
   * and its bottom centre starts at (x, y, z). Solids with SOLID.PLAYER_PASS
   * are ignored. Axis by axis: X, Z, then Y; a blocked axis does not shorten
   * the others (wall sliding). When `stepUp` > 0 and a horizontal move is
   * blocked by an obstacle whose top is at most `stepUp` above the feet (and
   * there is room), the box is lifted onto it (out.stepped > 0). When
   * `stepUp` > 0, the vertical displacement is not upward and no solid lies
   * within 0.02 m under the box after the move, the box is swept DOWN by up to
   * `stepUp`; if it meets a solid it is lowered onto it (out.onGround = true,
   * out.stepped < 0), otherwise it is left where it was (airborne). This
   * ground snap is what keeps a player grounded while walking down stairs and
   * ramps. A skin of 0.001 m is kept from surfaces; no displacement tunnels.
   * @param {number} x @param {number} y @param {number} z start (bottom centre)
   * @param {number} halfWidth
   * @param {number} height
   * @param {number} dx @param {number} dy @param {number} dz desired displacement
   * @param {number} stepUp max automatic step height up AND snap distance down (0 = none; pass MOVE.STEP_UP
   *   only when the player was on the ground before the move and did not jump this tick)
   * @param {MoveResult} out
   * @returns {MoveResult} out: final position, per-axis block flags, ground info, signed metres snapped
   */
  moveBox(x, y, z, halfWidth, height, dx, dy, dz, stepUp, out) {
    const mover = this._mover;
    const args = mover.args;
    args[0] = x;
    args[1] = y;
    args[2] = z;
    args[3] = halfWidth;
    args[4] = height;
    args[5] = dx;
    args[6] = dy;
    args[7] = dz;
    args[8] = stepUp;
    return mover.run(out);
  }

  /**
   * Does the box overlap any solid? (Touching faces do not count.)
   * @param {number} minX @param {number} minY @param {number} minZ
   * @param {number} maxX @param {number} maxY @param {number} maxZ
   * @param {number} [mask] RAY.* : solids with (flags & mask) != 0 are ignored. Default RAY.PLAYER.
   * @returns {boolean}
   */
  overlapBox(minX, minY, minZ, maxX, maxY, maxZ, mask = RAY.PLAYER) {
    const q = this._box;
    q[0] = minX;
    q[1] = minY;
    q[2] = minZ;
    q[3] = maxX;
    q[4] = maxY;
    q[5] = maxZ;
    return this._grid.overlapsAny(q, mask);
  }

  /**
   * Nearest intersection of a ray with the solids. A ray that starts inside a
   * solid reports that solid at t = 0 with the normal opposing the ray.
   * @param {number} ox @param {number} oy @param {number} oz origin
   * @param {number} dx @param {number} dy @param {number} dz UNIT direction
   * @param {number} maxDist
   * @param {number} mask RAY.BULLET | RAY.PLAYER | RAY.ALL
   * @param {RayHit} out filled only when the function returns true
   * @returns {boolean} true if something was hit within maxDist
   */
  raycast(ox, oy, oz, dx, dy, dz, maxDist, mask, out) {
    const g = this._grid;
    const ray = g.ray;
    ray[RAY_OX] = ox;
    ray[RAY_OY] = oy;
    ray[RAY_OZ] = oz;
    ray[RAY_DX] = dx;
    ray[RAY_DY] = dy;
    ray[RAY_DZ] = dz;
    ray[RAY_TMIN] = 0;
    ray[RAY_TMAX] = maxDist;
    const i = g.castRay(mask, -1, -1, -1, false);
    if (i < 0) return false;
    const t = ray[RAY_HIT];
    out.t = t;
    out.x = ox + dx * t;
    out.y = oy + dy * t;
    out.z = oz + dz * t;
    setNormal(out, g.hitAxis, ray, -1);
    out.solid = i;
    out.surface = g.surface[i];
    return true;
  }

  /**
   * Trace one bullet through the world with penetration (mask RAY.BULLET).
   * Walks the ray; at each solid (in order of entry distance, each solid on
   * its own even when solids overlap) it computes
   *   cost = penetrationCost(surface, pathLengthInside, solid.pen)
   * and, if cost <= remaining power and fewer than MAX_PENETRATIONS solids
   * were pierced, records an entry impact and an exit impact and continues
   * with power -= cost; otherwise records the entry impact and stops there.
   * Each impact's `mul` = penetrationDamageMul(powerLeftAfterIt, penPower);
   * impacts are ordered by distance and `mul` never rises along the path.
   * @param {number} ox @param {number} oy @param {number} oz
   * @param {number} dx @param {number} dy @param {number} dz UNIT direction
   * @param {number} maxDist
   * @param {number} penPower WeaponDef.penPower (0 = never penetrates)
   * @param {BulletTrace} out
   * @returns {BulletTrace} out
   */
  traceBullet(ox, oy, oz, dx, dy, dz, maxDist, penPower, out) {
    const ray = this._grid.ray;
    ray[RAY_OX] = ox;
    ray[RAY_OY] = oy;
    ray[RAY_OZ] = oz;
    ray[RAY_DX] = dx;
    ray[RAY_DY] = dy;
    ray[RAY_DZ] = dz;
    ray[RAY_TMIN] = 0;
    ray[RAY_TMAX] = maxDist;
    this._power[0] = penPower;
    return this._trace(out);
  }

  /**
   * The body of traceBullet: the ray is in the grid's `ray` array, the
   * penetration power in `_power` (see grid.js for why they travel that way).
   * @param {BulletTrace} out
   * @returns {BulletTrace} out
   */
  _trace(out) {
    const g = this._grid;
    const ray = g.ray;
    const maxDist = ray[RAY_TMAX];
    const penPower = this._power[0];
    const impacts = out.impacts;
    let count = 0;
    let pierced = 0;
    let power = penPower > 0 ? penPower : 0;
    let ex0 = -1;
    let ex1 = -1;
    let ex2 = -1;
    out.endT = maxDist;
    out.stopped = false;
    for (;;) {
      const i = g.castRay(RAY.SHOT, ex0, ex1, ex2, false);
      if (i < 0) break;
      const tIn = ray[RAY_HIT];
      const tOut = ray[RAY_EXIT];
      const surface = g.surface[i];
      let cost = Infinity;
      if (penPower > 0 && pierced < MAX_PENETRATIONS) {
        cost = penetrationCost(getSurfaceByIndex(surface), tOut - tIn, this.solids[i].pen);
      }
      const entry = impacts[count];
      writeImpact(entry, ray, RAY_HIT, i, surface, false, g.hitAxis);
      if (!(cost <= power)) {
        // The bullet ends here. Exit holes already recorded beyond this point
        // (solids overlapping this one) never happen: drop them.
        entry.mul = 0;
        count = settleImpact(impacts, count) + 1;
        out.stopped = true;
        out.endT = tIn;
        break;
      }
      power -= cost;
      const mul = penetrationDamageMul(power, penPower);
      entry.mul = mul;
      settleImpact(impacts, count++);
      // An exit beyond maxDist is never reached: the bullet has vanished by then.
      if (tOut <= maxDist) {
        const exit = impacts[count];
        writeImpact(exit, ray, RAY_EXIT, i, surface, true, g.hitExitAxis);
        exit.mul = mul;
        settleImpact(impacts, count++);
      }
      if (pierced === 0) ex0 = i;
      else if (pierced === 1) ex1 = i;
      else ex2 = i;
      pierced++;
      // Whatever is entered next is entered at or after this solid.
      ray[RAY_TMIN] = tIn;
    }
    for (let k = 1; k < count; k++) {
      if (impacts[k].mul > impacts[k - 1].mul) impacts[k].mul = impacts[k - 1].mul;
    }
    out.count = count;
    return out;
  }

  /**
   * Is the straight segment a -> b free of solids?
   * @param {number} ax @param {number} ay @param {number} az
   * @param {number} bx @param {number} by @param {number} bz
   * @param {number} [mask] default RAY.BULLET (vision)
   * @returns {boolean} true when nothing blocks
   */
  lineOfSight(ax, ay, az, bx, by, bz, mask = RAY.BULLET) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // A zero-length (or NaN) segment has no open interior to block.
    if (!(len > 1e-9)) return true;
    const inv = 1 / len;
    const ray = this._grid.ray;
    ray[RAY_OX] = ax;
    ray[RAY_OY] = ay;
    ray[RAY_OZ] = az;
    ray[RAY_DX] = dx * inv;
    ray[RAY_DY] = dy * inv;
    ray[RAY_DZ] = dz * inv;
    ray[RAY_TMIN] = 0;
    ray[RAY_TMAX] = len;
    return this._grid.castRay(mask, -1, -1, -1, true) < 0;
  }

  /**
   * The nearest solid on the open segment a -> b (the same rule as lineOfSight:
   * a hit at exactly b does not count; a segment starting inside a solid hits it
   * at t = 0), with the length of that solid the segment crosses inside it.
   * @param {number} ax @param {number} ay @param {number} az
   * @param {number} bx @param {number} by @param {number} bz
   * @param {{solid:number, surface:number, t:number, x:number, y:number, z:number, thickness:number}} out
   *   filled only when the function returns true
   * @param {number} [mask] default RAY.BULLET (vision)
   * @returns {boolean} true when a solid blocks the segment
   */
  firstSolid(ax, ay, az, bx, by, bz, out, mask = RAY.BULLET) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // A zero-length (or NaN) segment has no open interior to block.
    if (!(len > 1e-9)) return false;
    const inv = 1 / len;
    const g = this._grid;
    const ray = g.ray;
    ray[RAY_OX] = ax;
    ray[RAY_OY] = ay;
    ray[RAY_OZ] = az;
    ray[RAY_DX] = dx * inv;
    ray[RAY_DY] = dy * inv;
    ray[RAY_DZ] = dz * inv;
    ray[RAY_TMIN] = 0;
    ray[RAY_TMAX] = len;
    const i = g.castRay(mask, -1, -1, -1, false);
    if (i < 0) return false;
    const t = ray[RAY_HIT];
    // The nearest hit is at the far end: the segment is open there, so it is clear.
    if (t >= len) return false;
    out.t = t;
    out.x = ax + dx * inv * t;
    out.y = ay + dy * inv * t;
    out.z = az + dz * inv * t;
    out.solid = i;
    out.surface = g.surface[i];
    out.thickness = (ray[RAY_EXIT] < len ? ray[RAY_EXIT] : len) - t;
    return true;
  }

  /**
   * Does the open segment a -> b cross a sight blocker (MapDef.sightBlockers: foliage, cloth,
   * a sign panel)? The same open-segment rule as lineOfSight: ending on a blocker's face is
   * not crossing it; starting or ending inside one is.
   * @param {number} ax @param {number} ay @param {number} az
   * @param {number} bx @param {number} by @param {number} bz
   * @returns {boolean} true when a blocker is in the way
   */
  sightBlocked(ax, ay, az, bx, by, bz) {
    const g = this._sight;
    if (g === null) return false;
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!(len > 1e-9)) return false;
    const inv = 1 / len;
    const ray = g.ray;
    ray[RAY_OX] = ax;
    ray[RAY_OY] = ay;
    ray[RAY_OZ] = az;
    ray[RAY_DX] = dx * inv;
    ray[RAY_DY] = dy * inv;
    ray[RAY_DZ] = dz * inv;
    ray[RAY_TMIN] = 0;
    ray[RAY_TMAX] = len;
    return g.castRay(0, -1, -1, -1, true) >= 0;
  }

  /**
   * What an eye at a can see of b: lineOfSight with RAY.BULLET, and no sight blocker
   * in the way. Bots and spawns see with this; bullets, grenades and bodies never read it.
   * @param {number} ax @param {number} ay @param {number} az
   * @param {number} bx @param {number} by @param {number} bz
   * @returns {boolean} true when the eye sees b
   */
  sightLine(ax, ay, az, bx, by, bz) {
    return this.lineOfSight(ax, ay, az, bx, by, bz, RAY.BULLET) && !this.sightBlocked(ax, ay, az, bx, by, bz);
  }

  /**
   * Find the surface under a point: casts straight down from (x, y, z) up to
   * `maxDrop` metres. The default mask RAY.PLAYER finds what a player stands
   * on (player clips included); RAY.OBJECT what smoke, bodies and debris rest on.
   * @param {number} x @param {number} y @param {number} z
   * @param {number} maxDrop
   * @param {RayHit} out out.y is the ground height, out.surface its surface index
   * @param {number} [mask] RAY.PLAYER (default) or RAY.OBJECT
   * @returns {boolean} false when there is no ground within maxDrop
   */
  groundAt(x, y, z, maxDrop, out, mask = RAY.PLAYER) {
    return this.raycast(x, y, z, 0, -1, 0, maxDrop, mask, out);
  }

  /**
   * Is there a roof over this point? Casts straight up (mask RAY.BULLET).
   * Used for audio reverb selection and viewmodel lighting.
   * @param {number} x @param {number} y @param {number} z
   * @param {number} [maxDist] default 30
   * @returns {boolean}
   */
  isCovered(x, y, z, maxDist = 30) {
    const ray = this._grid.ray;
    ray[RAY_OX] = x;
    ray[RAY_OY] = y;
    ray[RAY_OZ] = z;
    ray[RAY_DX] = 0;
    ray[RAY_DY] = 1;
    ray[RAY_DZ] = 0;
    ray[RAY_TMIN] = 0;
    ray[RAY_TMAX] = maxDist;
    return this._grid.castRay(RAY.BULLET, -1, -1, -1, true) >= 0;
  }
}

/**
 * Fill an impact record from the ray in `ray` at the distance stored in one of
 * its slots (RAY_HIT for an entry, RAY_EXIT for an exit). `mul` is set by the
 * caller.
 * @param {BulletImpact} im @param {Float64Array} ray @param {number} slot
 * @param {number} solid @param {number} surface @param {boolean} exit @param {number} axis
 */
function writeImpact(im, ray, slot, solid, surface, exit, axis) {
  const t = ray[slot];
  im.t = t;
  im.x = ray[RAY_OX] + ray[RAY_DX] * t;
  im.y = ray[RAY_OY] + ray[RAY_DY] * t;
  im.z = ray[RAY_OZ] + ray[RAY_DZ] * t;
  setNormal(im, axis, ray, exit ? 1 : -1);
  im.solid = solid;
  im.surface = surface;
  im.exit = exit;
}

/**
 * Move the freshly written impacts[k] back to its place by distance (records
 * already there keep their order on ties). Swaps the preallocated records
 * instead of allocating.
 * @param {BulletImpact[]} impacts @param {number} k
 * @returns {number} the index the record ended at
 */
function settleImpact(impacts, k) {
  const im = impacts[k];
  while (k > 0 && impacts[k - 1].t > im.t) {
    impacts[k] = impacts[k - 1];
    impacts[k - 1] = im;
    k--;
  }
  return k;
}

/** @param {MapDef} mapDef @returns {CollisionWorld} */
export function createWorld(mapDef) {
  return new CollisionWorld(mapDef);
}
