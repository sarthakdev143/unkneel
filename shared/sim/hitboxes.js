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
import { hitboxLayout, leanOffset } from '../pose.js';
import { detSinCos } from '../math.js';

/** @typedef {import('../types.js').PlayerHit} PlayerHit */

/** A head entry at most this far behind the torso entry still counts as the head (favour the shooter). */
const HEAD_PRIORITY = 0.05;
/** Direction components below this are treated as zero. */
const PARALLEL = 1e-12;

const _layout = { legsTop: 0, torsoTop: 0, headY: 0 };
/** The lean's eye offset of the body being tested (leanOffset). */
const _lean = { x: 0, y: 0, z: 0 };
/**
 * rayVsPlayer's numeric arguments on their way into hitZones:
 * [ox, oy, oz, dx, dy, dz, maxDist, px, py, pz, crouchT, yaw, lean, hx, hy, hz]. Passed in a typed
 * array because a double handed to a function the JIT did not inline is boxed
 * on the heap, once per argument and call.
 */
const _in = new Float64Array(17);
const _sc = new Float64Array(2);

/** @returns {PlayerHit} */
export function createPlayerHit() {
  return { t: 0, zone: 3, x: 0, y: 0, z: 0 };
}

/**
 * Nearest intersection of a ray with one player's hit zones.
 * When the ray passes through more than one zone the NEAREST entry point
 * wins, except that a head hit within 0.05 m behind a torso entry counts as
 * the head (favour the shooter).
 * A leaned body (lean ≠ 0, CONTRACT 5.5): with (hx, hy, hz) = leanOffset(yaw, lean) the head
 * sphere moves by all of it, the torso splits at its midpoint into a lower part on the axis and
 * an upper part on the axis moved by (hx/2, hz/2); the legs stay. Lean 0 is the old body.
 * @param {number} ox @param {number} oy @param {number} oz ray origin
 * @param {number} dx @param {number} dy @param {number} dz UNIT direction
 * @param {number} maxDist
 * @param {number} px @param {number} py @param {number} pz target FEET position
 * @param {number} crouchT target crouch fraction 0..1
 * @param {PlayerHit} out filled only when the function returns true
 * @param {number} [yaw] the target's facing (only read with a lean)
 * @param {number} [lean] the target's lean, -1 .. 1
 * @param {number} [hx] hitbox-pose: the head sphere's posture offset (shared/sim/posture.js postureOffset), world m
 * @param {number} [hy]
 * @param {number} [hz]
 * @returns {boolean}
 */
export function rayVsPlayer(ox, oy, oz, dx, dy, dz, maxDist, px, py, pz, crouchT, out, yaw = 0, lean = 0, hx = 0, hy = 0, hz = 0, downed = false) {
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
  _in[11] = yaw;
  _in[12] = lean || 0;
  _in[13] = hx || 0;
  _in[14] = hy || 0;
  _in[15] = hz || 0;
  _in[16] = downed ? 1 : 0;
  return hitZones(out);
}

/**
 * Entry t of a ray into a capsule (segment a..b, radius r) in player space, or -1.
 * Closest-approach between the ray (unit direction, s >= 0) and the segment, refined
 * once after clamping; entry is backed off along the ray by the remaining radius.
 */
function capsuleEntry(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, r) {
  const ex = bx - ax;
  const ey = by - ay;
  const ez = bz - az;
  const rx = ax - ox;
  const ry = ay - oy;
  const rz = az - oz;
  const de = dx * ex + dy * ey + dz * ez;
  const e2 = ex * ex + ey * ey + ez * ez;
  const dr = dx * rx + dy * ry + dz * rz;
  const er = ex * rx + ey * ry + ez * rz;
  const denom = e2 - de * de;
  let u = denom > 1e-12 ? (er - de * dr) / denom : 0;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  let s = dr + de * u;
  if (s < 0) {
    s = 0;
    u = e2 > 1e-12 ? (er + (dx * rx + dy * ry + dz * rz) * 0) / e2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    s = dr + de * u;
    if (s < 0) s = 0;
  }
  const px = ox + dx * s - (ax + ex * u);
  const py = oy + dy * s - (ay + ey * u);
  const pz = oz + dz * s - (az + ez * u);
  const d2 = px * px + py * py + pz * pz;
  if (d2 > r * r) return -1;
  const back = Math.sqrt(r * r - d2);
  return s - back > 0 ? s - back : 0;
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
  /** @type {number} */
  let zone = ZONE.NONE;

  // Prone (downed): the body lies along the ground behind the eyes — torso capsule from the
  // collision centre back 0.45 m, legs a further 0.45 m, head sphere at the prone eye height.
  // A lean moves it like a standing body (CONTRACT 5.5): the head by the whole eye offset, the
  // torso capsule by half of it sideways; the legs stay (CRITIQUE 9.1 residual).
  if (_in[16] === 1) {
    detSinCos(_in[11], _sc);
    const fx = -_sc[0];
    const fz = -_sc[1];
    let lx = 0;
    let ly = 0;
    let lz = 0;
    if (_in[12] !== 0) {
      leanOffset(_lean, _in[11], _in[12]);
      lx = _lean.x;
      ly = _lean.y;
      lz = _lean.z;
    }
    const torso = capsuleEntry(rx, ry, rz, dx, dy, dz, lx / 2, 0.22, lz / 2, -fx * 0.45 + lx / 2, 0.20, -fz * 0.45 + lz / 2, HITBOX.TORSO_RADIUS);
    if (torso >= 0 && torso <= maxDist) {
      best = torso;
      zone = ZONE.TORSO;
    }
    const legs = capsuleEntry(rx, ry, rz, dx, dy, dz, -fx * 0.45, 0.16, -fz * 0.45, -fx * 0.9, 0.13, -fz * 0.9, HITBOX.LEGS_RADIUS);
    if (legs >= 0 && legs <= maxDist && (best < 0 || legs < best)) {
      best = legs;
      zone = ZONE.LIMB;
    }
    const hb2 = (rx - lx) * dx + (ry - 0.55 - ly) * dy + (rz - lz) * dz;
    const hc2 = (rx - lx) * (rx - lx) + (ry - 0.55 - ly) * (ry - 0.55 - ly) + (rz - lz) * (rz - lz) - HITBOX.HEAD_RADIUS * HITBOX.HEAD_RADIUS;
    const dd = dx * dx + dy * dy + dz * dz;
    if (dd > PARALLEL) {
      const disc = hb2 * hb2 - dd * hc2;
      if (!(hc2 > 0 && hb2 > 0) && disc >= 0) {
        const entry = (-hb2 - Math.sqrt(disc)) / dd;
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

  // A lean (CONTRACT 5.5): the head moves by the whole eye offset, the upper torso by half of it.
  const leaned = _in[12] !== 0;
  let lx = 0;
  let ly = 0;
  let lz = 0;
  if (leaned) {
    leanOffset(_lean, _in[11], _in[12]);
    lx = _lean.x;
    ly = _lean.y;
    lz = _lean.z;
  }
  const mid = leaned ? (legsTop + torsoTop) * 0.5 : torsoTop;

  // The capped cylinders: legs (0 .. legsTop), then torso (legsTop .. torsoTop); leaned, the torso
  // is two: legsTop .. mid on the axis and mid .. torsoTop on the axis moved by half the offset.
  // (One loop instead of a helper per shape: the doubles never cross a call.)
  const a = dx * dx + dz * dz;
  const b0 = rx * dx + rz * dz;
  const axis0 = rx * rx + rz * rz;
  const vertical = dy > PARALLEL || dy < -PARALLEL;
  const parts = leaned ? 3 : 2;
  for (let k = 0; k < parts; k++) {
    const radius = k === 0 ? HITBOX.LEGS_RADIUS : HITBOX.TORSO_RADIUS;
    const y0 = k === 0 ? 0 : k === 1 ? legsTop : mid;
    const y1 = k === 0 ? legsTop : k === 1 ? mid : torsoTop;
    let b = b0;
    let axis2 = axis0;
    if (k === 2) {
      const qx = rx - lx * 0.5;
      const qz = rz - lz * 0.5;
      b = qx * dx + qz * dz;
      axis2 = qx * qx + qz * qz;
    }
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

  // The head sphere (leaned: its centre moved by the whole offset; hitbox-pose: and by the posture's).
  let hb0 = b0;
  let haxis = axis0;
  const posed = _in[13] !== 0 || _in[14] !== 0 || _in[15] !== 0;
  if (leaned || posed) {
    const qx = rx - lx - _in[13];
    const qz = rz - lz - _in[15];
    hb0 = qx * dx + qz * dz;
    haxis = qx * qx + qz * qz;
  }
  const hy = ry - (_layout.headY + ly + _in[14]);
  const d2 = a + dy * dy;
  if (d2 > PARALLEL) {
    const hb = hb0 + hy * dy;
    const hc = haxis + hy * hy - HITBOX.HEAD_RADIUS * HITBOX.HEAD_RADIUS;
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
