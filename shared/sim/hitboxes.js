// Player hit zones: ray tests against the three-zone body described by
// HITBOX in shared/constants.js (legs cylinder, torso cylinder, head sphere;
// vertical, not rotated by yaw; heights interpolated by crouchT, so a
// crouching or sliding player is a smaller, lower target).
//
// Signatures are the CONTRACT (docs/CONTRACT.md section 5.5). The server calls
// these with historical poses (lag compensation), the client with interpolated
// ones (tracer clipping), so they take plain numbers, never a PlayerState.
// Pure and allocation-free.

import { HITBOX, MOVE, ZONE } from '../constants.js';
import { hitboxLayout } from '../pose.js';

/** @typedef {import('../types.js').PlayerHit} PlayerHit */

/** A head entry at most this far behind the torso entry still counts as the head (favour the shooter). */
const HEAD_PRIORITY = 0.05;
/** Direction components below this are treated as zero. */
const PARALLEL = 1e-12;

const _layout = { legsTop: 0, torsoTop: 0, headY: 0 };
/**
 * rayVsPlayer's numeric arguments on their way into hitZones:
 * [ox, oy, oz, dx, dy, dz, maxDist, px, py, pz, crouchT]. Passed in a typed
 * array because a double handed to a function the JIT did not inline is boxed
 * on the heap, once per argument and call.
 */
const _in = new Float64Array(11);

/** @returns {PlayerHit} */
export function createPlayerHit() {
  return { t: 0, zone: 3, x: 0, y: 0, z: 0 };
}

/**
 * Nearest intersection of a ray with one player's hit zones.
 * When the ray passes through more than one zone the NEAREST entry point
 * wins, except that a head hit within 0.05 m behind a torso entry counts as
 * the head (favour the shooter).
 * @param {number} ox @param {number} oy @param {number} oz ray origin
 * @param {number} dx @param {number} dy @param {number} dz UNIT direction
 * @param {number} maxDist
 * @param {number} px @param {number} py @param {number} pz target FEET position
 * @param {number} crouchT target crouch fraction 0..1
 * @param {PlayerHit} out filled only when the function returns true
 * @returns {boolean}
 */
export function rayVsPlayer(ox, oy, oz, dx, dy, dz, maxDist, px, py, pz, crouchT, out) {
  _in[0] = ox;
  _in[1] = oy;
  _in[2] = oz;
  _in[3] = dx;
  _in[4] = dy;
  _in[5] = dz;
  _in[6] = maxDist;
  _in[7] = px;
  _in[8] = py;
  _in[9] = pz;
  _in[10] = crouchT;
  return hitZones(out);
}

/**
 * The body of rayVsPlayer; its numbers arrive in `_in`.
 * @param {PlayerHit} out
 * @returns {boolean}
 */
function hitZones(out) {
  const ox = _in[0];
  const oy = _in[1];
  const oz = _in[2];
  const dx = _in[3];
  const dy = _in[4];
  const dz = _in[5];
  const maxDist = _in[6];
  hitboxLayout(_layout, _in[10]);
  const legsTop = _layout.legsTop;
  const torsoTop = _layout.torsoTop;
  // Everything below is in player space (feet at the origin).
  const rx = ox - _in[7];
  const ry = oy - _in[8];
  const rz = oz - _in[9];
  let best = -1;
  let zone = ZONE.NONE;

  // The two capped cylinders: legs (0 .. legsTop), then torso (legsTop .. torsoTop).
  // (One loop instead of a helper per shape: the doubles never cross a call.)
  const a = dx * dx + dz * dz;
  const b = rx * dx + rz * dz;
  const axis2 = rx * rx + rz * rz;
  const vertical = dy > PARALLEL || dy < -PARALLEL;
  for (let k = 0; k < 2; k++) {
    const radius = k === 0 ? HITBOX.LEGS_RADIUS : HITBOX.TORSO_RADIUS;
    const y0 = k === 0 ? 0 : legsTop;
    const y1 = k === 0 ? legsTop : torsoTop;
    let tIn = -Infinity;
    let tOut = Infinity;
    const c = axis2 - radius * radius;
    if (a > PARALLEL) {
      const disc = b * b - a * c;
      if (disc < 0) continue;
      const root = Math.sqrt(disc);
      tIn = (-b - root) / a;
      tOut = (-b + root) / a;
    } else if (c > 0) {
      continue;
    }
    if (vertical) {
      let t0 = (y0 - ry) / dy;
      let t1 = (y1 - ry) / dy;
      if (t0 > t1) {
        const s = t0;
        t0 = t1;
        t1 = s;
      }
      if (t0 > tIn) tIn = t0;
      if (t1 < tOut) tOut = t1;
    } else if (ry < y0 || ry > y1) {
      continue;
    }
    if (tIn > tOut || tOut < 0) continue;
    const t = tIn > 0 ? tIn : 0;
    if (t <= maxDist && (best < 0 || t < best)) {
      best = t;
      zone = k === 0 ? ZONE.LIMB : ZONE.TORSO;
    }
  }

  // The head sphere.
  const hy = ry - _layout.headY;
  const d2 = a + dy * dy;
  if (d2 > PARALLEL) {
    const hb = b + hy * dy;
    const hc = axis2 + hy * hy - HITBOX.HEAD_RADIUS * HITBOX.HEAD_RADIUS;
    const disc = hb * hb - d2 * hc;
    if (!(hc > 0 && hb > 0) && disc >= 0) {
      const entry = (-hb - Math.sqrt(disc)) / d2;
      const t = entry > 0 ? entry : 0;
      if (t <= maxDist && (best < 0 || t <= best || (zone === ZONE.TORSO && t <= best + HEAD_PRIORITY))) {
        best = t;
        zone = ZONE.HEAD;
      }
    }
  }

  if (best < 0) return false;
  out.t = best;
  out.zone = zone;
  out.x = ox + dx * best;
  out.y = oy + dy * best;
  out.z = oz + dz * best;
  return true;
}

/**
 * Cheap rejection test: can the ray come within `radius` of the player's
 * vertical axis segment (feet to the top of a standing hull) at all?
 * (Broad phase before rayVsPlayer; exact segment-to-segment distance, so it is
 * also usable as a near-miss test.)
 * @param {number} ox @param {number} oy @param {number} oz
 * @param {number} dx @param {number} dy @param {number} dz UNIT direction
 * @param {number} maxDist
 * @param {number} px @param {number} py @param {number} pz target feet position
 * @param {number} [radius] default 1.0
 * @returns {boolean} false means rayVsPlayer would certainly miss
 */
export function rayNearPlayer(ox, oy, oz, dx, dy, dz, maxDist, px, py, pz, radius = 1.0) {
  const height = MOVE.HULL_STAND;
  const rx = ox - px;
  const ry = oy - py;
  const rz = oz - pz;
  const far = maxDist > 0 ? maxDist : 0;
  // Closest points between the ray segment o + d * s (0 <= s <= far) and the
  // axis segment (0, u, 0) (0 <= u <= height), both in player space.
  const a = dx * dx + dy * dy + dz * dz;
  const c = dx * rx + dy * ry + dz * rz;
  const denom = a - dy * dy;
  let s = denom > 1e-9 ? (dy * ry - c) / denom : 0;
  if (!(s > 0)) s = 0;
  else if (s > far) s = far;
  let u = dy * s + ry;
  if (u < 0 || u > height) {
    u = u < 0 ? 0 : height;
    s = a > PARALLEL ? (dy * u - c) / a : 0;
    if (!(s > 0)) s = 0;
    else if (s > far) s = far;
  }
  const ex = rx + dx * s;
  const ey = ry + dy * s - u;
  const ez = rz + dz * s;
  return ex * ex + ey * ey + ez * ez <= radius * radius;
}
