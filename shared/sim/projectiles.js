// Thrown-grenade physics: THE one implementation of grenade flight.
// The server (authority, server/combat.js stepProjectiles), the client (its own
// predicted grenade, ?offline=1) and the dev viewer's mockGame all call
// stepProjectile, so a grenade bounces identically everywhere.
//
// Signatures and semantics are the CONTRACT (docs/CONTRACT.md section 5.8).
// This body is a complete reference implementation; the `sim` owner owns the
// file and may refine it, but must keep the semantics and stay deterministic
// (no Math.random, no clocks, no allocation in stepProjectile).

import {
  RAY, PROJECTILE_RADIUS, PROJECTILE_BOUNCE_FRICTION, PROJECTILE_BOUNCE_MIN_SPEED, PROJECTILE_REST_SPEED, KILL_PLANE_MARGIN,
} from '../constants.js';
import { EQUIPMENT, equipmentIndex } from '../weapons.js';
import { getSurfaceByIndex } from '../materials.js';
import { createRayHit } from './world.js';

/** @typedef {import('../types.js').SimProjectile} SimProjectile */
/** @typedef {import('../types.js').ProjectileStepOut} ProjectileStepOut */
/** @typedef {import('../types.js').ThrowAction} ThrowAction */
/** @typedef {import('./world.js').CollisionWorld} CollisionWorld */

/** Seconds during which a projectile reports at most one bounce. */
const BOUNCE_REPORT_INTERVAL = 0.1;

const _hit = createRayHit();

// Contact skin: keeps the centre just outside the radius-expanded solid so the
// next sweep does not start on its face. Collision here is sphere-ish: the
// centre is swept against solids expanded by PROJECTILE_RADIUS (exact on faces,
// slightly conservative at corners), never an infinitely thin centre ray.
const CONTACT_SKIN = 1e-6;
const MAX_SWEEPS_PER_TICK = 8;

/**
 * Sweep a sphere of PROJECTILE_RADIUS from the origin along the unit direction.
 * Finds the nearest solid the sphere would touch within maxDist, writing its
 * centre travel distance t, the contact normal and the surface contact point.
 * @param {CollisionWorld} world
 * @param {number} ox @param {number} oy @param {number} oz
 * @param {number} dx @param {number} dy @param {number} dz
 * @param {number} maxDist
 * @param {import('./world.js').RayHit} out
 * @returns {boolean}
 */
function sweepSphere(world, ox, oy, oz, dx, dy, dz, maxDist, out) {
  const solids = world.solids;
  const R = PROJECTILE_RADIUS;
  let bestT = maxDist;
  let best = -1;
  let found = false;
  let bnx = 0;
  let bny = 0;
  let bnz = 0;
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if ((s.flags & RAY.OBJECT) !== 0) continue;
    const minX = s.min[0] - R, maxX = s.max[0] + R;
    const minY = s.min[1] - R, maxY = s.max[1] + R;
    const minZ = s.min[2] - R, maxZ = s.max[2] + R;
    const inside = ox > minX && ox < maxX && oy > minY && oy < maxY && oz > minZ && oz < maxZ;
    let tEnter = 0;
    let tExit = maxDist;
    let axis = -1;
    let sign = 0;
    let miss = false;
    if (dx > -1e-12 && dx < 1e-12) {
      if (ox < minX || ox > maxX) miss = true;
    } else {
      const inv = 1 / dx;
      let a = (minX - ox) * inv;
      let b = (maxX - ox) * inv;
      let sg = -1;
      if (a > b) { const q = a; a = b; b = q; sg = 1; }
      if (a > tEnter || (a === tEnter && axis < 0 && a === 0)) { tEnter = a; axis = 0; sign = sg; }
      if (b < tExit) tExit = b;
      if (tEnter > tExit) miss = true;
    }
    if (!miss) {
      if (dy > -1e-12 && dy < 1e-12) {
        if (oy < minY || oy > maxY) miss = true;
      } else {
        const inv = 1 / dy;
        let a = (minY - oy) * inv;
        let b = (maxY - oy) * inv;
        let sg = -1;
        if (a > b) { const q = a; a = b; b = q; sg = 1; }
        if (a > tEnter || (a === tEnter && axis < 0 && a === 0)) { tEnter = a; axis = 1; sign = sg; }
        if (b < tExit) tExit = b;
        if (tEnter > tExit) miss = true;
      }
    }
    if (!miss) {
      if (dz > -1e-12 && dz < 1e-12) {
        if (oz < minZ || oz > maxZ) miss = true;
      } else {
        const inv = 1 / dz;
        let a = (minZ - oz) * inv;
        let b = (maxZ - oz) * inv;
        let sg = -1;
        if (a > b) { const q = a; a = b; b = q; sg = 1; }
        if (a > tEnter || (a === tEnter && axis < 0 && a === 0)) { tEnter = a; axis = 2; sign = sg; }
        if (b < tExit) tExit = b;
        if (tEnter > tExit) miss = true;
      }
    }
    if (miss) continue;
    if (axis < 0) {
      if (!inside) continue;
      tEnter = 0;
      const ax = dx < 0 ? -dx : dx;
      const ay = dy < 0 ? -dy : dy;
      const az = dz < 0 ? -dz : dz;
      if (ax >= ay && ax >= az) { axis = 0; sign = dx > 0 ? -1 : 1; }
      else if (ay >= az) { axis = 1; sign = dy > 0 ? -1 : 1; }
      else { axis = 2; sign = dz > 0 ? -1 : 1; }
    }
    if (tEnter > maxDist || (found && tEnter >= bestT)) continue;
    found = true;
    bestT = tEnter;
    best = i;
    bnx = axis === 0 ? sign : 0;
    bny = axis === 1 ? sign : 0;
    bnz = axis === 2 ? sign : 0;
  }
  if (best < 0) return false;
  const cx = ox + dx * bestT;
  const cy = oy + dy * bestT;
  const cz = oz + dz * bestT;
  out.t = bestT;
  out.nx = bnx;
  out.ny = bny;
  out.nz = bnz;
  out.x = cx - bnx * R;
  out.y = cy - bny * R;
  out.z = cz - bnz * R;
  out.solid = best;
  out.surface = solids[best].surfaceIndex;
  return true;
}

/** @returns {SimProjectile} an inactive projectile (pool entry) */
export function createProjectile() {
  return { id: 0, kind: 'frag', kindIndex: 0, owner: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, fuse: 0, resting: false, bounceCooldown: 0, alive: false };
}

/** @returns {ProjectileStepOut} */
export function createProjectileOut() {
  return { bounced: false, speed: 0, surface: -1, x: 0, y: 0, z: 0, exploded: false, lost: false };
}

/**
 * Start a projectile from a ThrowAction (SimOut.throwAction, or the fields of
 * a `throw` event).
 * @param {SimProjectile} p reused pool entry
 * @param {number} id unique per match (the server allocates it; a client prediction uses a negative id)
 * @param {number} ownerId thrower
 * @param {ThrowAction} action
 * @returns {SimProjectile} p
 */
export function launchProjectile(p, id, ownerId, action) {
  p.id = id;
  p.kind = action.kind;
  p.kindIndex = equipmentIndex(action.kind);
  p.owner = ownerId;
  p.x = action.ox;
  p.y = action.oy;
  p.z = action.oz;
  p.vx = action.vx;
  p.vy = action.vy;
  p.vz = action.vz;
  p.fuse = action.fuse;
  p.resting = false;
  p.bounceCooldown = 0;
  p.alive = true;
  return p;
}

/**
 * Advance one projectile by one tick. Order inside the tick:
 *   1. fuse already <= 0 (cooked to the end): explode where it is, no movement.
 *   2. resting: horizontal speed decays by rollFriction; it leaves the rest
 *      state when no ground lies within PROJECTILE_RADIUS + 0.05 m below.
 *      flying: vy -= gravity * dt.
 *   3. move along the velocity; a sphere of PROJECTILE_RADIUS swept against
 *      the solids RAY.OBJECT keeps (each expanded by the radius: exact on
 *      faces, slightly conservative at corners) finds the first surface. On a
 *      hit the projectile stops at contact and its velocity is reflected: the
 *      normal part is reversed and scaled by eq.restitution * surface.bounce,
 *      the tangential part by PROJECTILE_BOUNCE_FRICTION. The reflected
 *      velocity is stepped for the remaining time of the tick (at most 8
 *      sweeps per tick), so a tick can bounce more than once. `out.bounced`
 *      (with the pre-impact speed, the surface index and the surface contact
 *      point) is set when the speed into the surface exceeds
 *      PROJECTILE_BOUNCE_MIN_SPEED, at most once per BOUNCE_REPORT_INTERVAL.
 *      Landing on a face with normal.y > 0.7 with less than
 *      PROJECTILE_REST_SPEED of vertical speed left puts it to rest.
 *   4. fuse -= dt; at <= 0: out.exploded, alive = false. The explosion centre is
 *      the projectile's own x, y, z (out.x / y / z is only the bounce contact point).
 *   5. below bounds.min.y - KILL_PLANE_MARGIN: out.lost, alive = false (no explosion).
 * @param {SimProjectile} p
 * @param {CollisionWorld} world
 * @param {number} dt seconds (always DT)
 * @param {ProjectileStepOut} out
 * @returns {ProjectileStepOut} out
 */
export function stepProjectile(p, world, dt, out) {
  out.bounced = false;
  out.speed = 0;
  out.surface = -1;
  out.exploded = false;
  out.lost = false;
  out.x = p.x;
  out.y = p.y;
  out.z = p.z;
  if (!p.alive) return out;
  if (p.fuse <= 0) {
    p.alive = false;
    out.exploded = true;
    return out;
  }
  const eq = EQUIPMENT[p.kind];
  if (p.bounceCooldown > 0) p.bounceCooldown = Math.max(0, p.bounceCooldown - dt);

  if (p.resting) {
    const keep = Math.max(0, 1 - eq.rollFriction * dt);
    p.vx *= keep;
    p.vz *= keep;
    p.vy = 0;
    if (!world.raycast(p.x, p.y, p.z, 0, -1, 0, PROJECTILE_RADIUS + 0.05, RAY.OBJECT, _hit)) p.resting = false;
  }
  if (!p.resting) p.vy -= eq.gravity * dt;

  let rem = dt;
  for (let sweep = 0; sweep < MAX_SWEEPS_PER_TICK && rem > 1e-9; sweep++) {
    const dx = p.vx * rem;
    const dy = p.vy * rem;
    const dz = p.vz * rem;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len <= 1e-7) break;
    const ix = dx / len;
    const iy = dy / len;
    const iz = dz / len;
    if (!sweepSphere(world, p.x, p.y, p.z, ix, iy, iz, len, _hit)) {
      p.x += dx;
      p.y += dy;
      p.z += dz;
      break;
    }
    const travel = _hit.t;
    rem = Math.max(0, rem - travel / (len / rem));
    p.x += ix * travel + _hit.nx * CONTACT_SKIN;
    p.y += iy * travel + _hit.ny * CONTACT_SKIN;
    p.z += iz * travel + _hit.nz * CONTACT_SKIN;
    const vn = p.vx * _hit.nx + p.vy * _hit.ny + p.vz * _hit.nz;
    if (vn < 0) {
      const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
      const surface = getSurfaceByIndex(_hit.surface);
      const e = eq.restitution * (surface ? surface.bounce : 0.4);
      const tx = p.vx - vn * _hit.nx;
      const ty = p.vy - vn * _hit.ny;
      const tz = p.vz - vn * _hit.nz;
      p.vx = tx * PROJECTILE_BOUNCE_FRICTION - vn * e * _hit.nx;
      p.vy = ty * PROJECTILE_BOUNCE_FRICTION - vn * e * _hit.ny;
      p.vz = tz * PROJECTILE_BOUNCE_FRICTION - vn * e * _hit.nz;
      if (-vn > PROJECTILE_BOUNCE_MIN_SPEED && p.bounceCooldown <= 0) {
        out.bounced = true;
        out.speed = speed;
        out.surface = _hit.surface;
        out.x = _hit.x;
        out.y = _hit.y;
        out.z = _hit.z;
        p.bounceCooldown = BOUNCE_REPORT_INTERVAL;
      }
      if (_hit.ny > 0.7 && Math.abs(p.vy) < PROJECTILE_REST_SPEED) {
        p.resting = true;
        p.vy = 0;
      }
    }
  }

  p.fuse -= dt;
  if (p.fuse <= 0) {
    p.alive = false;
    out.exploded = true;
    return out;
  }
  if (p.y < world.bounds.min[1] - KILL_PLANE_MARGIN) {
    p.alive = false;
    out.lost = true;
  }
  return out;
}
