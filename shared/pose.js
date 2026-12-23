// Player body geometry helpers shared by the sim, the server (hit tests, bot
// aiming), the camera rig and the character renderer. Pure functions.

import { MOVE, HITBOX, ZONE, DOWNED_EYE, DOWNED_HULL } from './constants.js';
import { lerp, clamp01, detSinCos } from './math.js';

/** @typedef {import('./types.js').Vec3Like} Vec3Like */

/** [sin, cos] of a yaw for the lean helpers (detSinCos: the eye is a shot origin). */
const _leanSc = new Float64Array(2);
const LEAN_ROLL = (MOVE.LEAN_ROLL_DEG * Math.PI) / 180;

/**
 * The eased fraction of a lean (CONTRACT 5.2 rule 14): the stored lean is linear blend progress,
 * this is how far the body has gone. Quadratic ease-in-out of min(1, |lean|), with lean's sign.
 * 0, NaN and a missing value give 0.
 * @param {number} lean -1 left .. 1 right
 * @returns {number}
 */
export function leanAmount(lean) {
  if (!(lean < 0 || lean > 0)) return 0;
  const t = lean < 0 ? (-lean < 1 ? -lean : 1) : lean < 1 ? lean : 1;
  const a = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
  return lean < 0 ? -a : a;
}
/**
 * The eye offset of a lean: leanAmount(lean) × LEAN_DIST along the right vector of yaw,
 * (cos yaw, 0, −sin yaw), and LEAN_DROP × |leanAmount| down. Lean 0 writes exact zeros.
 * @param {Vec3Like} out @param {number} yaw @param {number} lean
 * @returns {Vec3Like} out
 */
export function leanOffset(out, yaw, lean) {
  if (lean === 0) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    return out;
  }
  const a = leanAmount(lean);
  detSinCos(yaw, _leanSc);
  out.x = _leanSc[1] * MOVE.LEAN_DIST * a;
  out.y = -MOVE.LEAN_DROP * (a < 0 ? -a : a);
  out.z = -_leanSc[0] * MOVE.LEAN_DIST * a;
  return out;
}
/**
 * The camera roll of a lean, in radians, in the rig's convention (positive raises the right side):
 * a right lean rolls negative, −LEAN_ROLL_DEG at full. It follows half the linear blend and half
 * leanAmount: the eased offset barely moves on the first ticks (2% after one), and the roll is what
 * the eye reads as a lean, so the head tilts from the first tick (6%) and the lean answers its key;
 * symmetric, so it is as quick out of a lean as into it. Visual only: no hit test reads it.
 * @param {number} lean
 */
export function leanRoll(lean) {
  const a = leanAmount(lean);
  if (a === 0) return 0;
  const t = lean < 0 ? (-lean < 1 ? -lean : 1) : lean < 1 ? lean : 1;
  return -LEAN_ROLL * (0.5 * (a < 0 ? -t : t) + 0.5 * a);
}

/** Eye height above the feet for a crouch fraction (0 standing .. 1 crouched); a downed player lies prone. */
export function eyeHeight(crouchT, downed = false) {
  return downed ? DOWNED_EYE : lerp(MOVE.EYE_STAND, MOVE.EYE_CROUCH, clamp01(crouchT));
}
/** Collision hull height for the boolean crouch state; a downed player is prone-height. */
export function hullHeight(crouched, downed = false) {
  return downed ? DOWNED_HULL : crouched ? MOVE.HULL_CROUCH : MOVE.HULL_STAND;
}
const _eyeLean = { x: 0, y: 0, z: 0 };
/**
 * Eye (camera / bullet origin) position of a player: the feet plus the eye height, plus the lean's
 * offset (leanOffset of state.yaw and state.lean; a state without them reads 0).
 * @param {Vec3Like} out
 * @param {{x:number, y:number, z:number, crouchT:number, yaw?:number, lean?:number, downed?:boolean}} state
 * @returns {Vec3Like} out
 */
export function getEyePos(out, state) {
  out.x = state.x;
  out.y = state.y + eyeHeight(state.crouchT, state.downed);
  out.z = state.z;
  const lean = state.lean || 0;
  if (lean !== 0) {
    leanOffset(_eyeLean, state.yaw || 0, lean);
    out.x += _eyeLean.x;
    out.y += _eyeLean.y;
    out.z += _eyeLean.z;
  }
  return out;
}
/**
 * Hit zone layout for a crouch fraction (heights above the feet).
 * @param {{legsTop:number, torsoTop:number, headY:number}} out
 * @param {number} crouchT
 */
export function hitboxLayout(out, crouchT, downed = false) {
  if (downed) {
    out.legsTop = 0.20;
    out.torsoTop = 0.42;
    out.headY = DOWNED_EYE;
    return out;
  }
  const t = clamp01(crouchT);
  out.legsTop = lerp(HITBOX.STAND.legsTop, HITBOX.CROUCH.legsTop, t);
  out.torsoTop = lerp(HITBOX.STAND.torsoTop, HITBOX.CROUCH.torsoTop, t);
  out.headY = lerp(HITBOX.STAND.headY, HITBOX.CROUCH.headY, t);
  return out;
}
/** Height above the feet of the centre of the chest (default aim point for bots, explosion tests). */
export function chestHeight(crouchT, downed = false) {
  if (downed) return 0.31;
  const t = clamp01(crouchT);
  const legs = lerp(HITBOX.STAND.legsTop, HITBOX.CROUCH.legsTop, t);
  const torso = lerp(HITBOX.STAND.torsoTop, HITBOX.CROUCH.torsoTop, t);
  return legs + (torso - legs) * 0.62;
}
/** Height above the feet of the head centre. */
export function headHeight(crouchT, downed = false) {
  return downed ? DOWNED_EYE : lerp(HITBOX.STAND.headY, HITBOX.CROUCH.headY, clamp01(crouchT));
}
const _zoneLean = { x: 0, y: 0, z: 0 };
/**
 * World position of the centre of a hit zone (bot aim points, explosion exposure rays). A leaned
 * body (CONTRACT 5.5): the head centre moves by the whole eye offset leanOffset(yaw, lean), the
 * chest point (above the torso midpoint, in the upper torso) by half of it sideways, the limbs not.
 * @param {Vec3Like} out
 * @param {number} x @param {number} y @param {number} z feet position
 * @param {number} crouchT
 * @param {number} zone ZONE.HEAD | ZONE.TORSO | ZONE.LIMB
 * @param {number} [yaw] the body's facing (only read with a lean)
 * @param {number} [lean] -1 .. 1
 * @param {number} [hx] hitbox-pose: the head's posture offset (shared/sim/posture.js postureOffset), world m
 * @param {number} [hy]
 * @param {number} [hz]
 */
export function zoneCenter(out, x, y, z, crouchT, zone, yaw = 0, lean = 0, hx = 0, hy = 0, hz = 0, downed = false) {
  const t = clamp01(crouchT);
  if (downed) {
    out.x = x;
    out.z = z;
    out.y = y + (zone === ZONE.HEAD ? DOWNED_EYE : zone === ZONE.LIMB ? 0.10 : chestHeight(t, true));
    if (zone === ZONE.HEAD) {
      out.x += hx || 0;
      out.y += hy || 0;
      out.z += hz || 0;
    }
    // A prone lean carries the head by the whole eye offset and the chest by half of it
    // sideways, as a standing body (5.5); the limbs stay (CRITIQUE 9.1 residual).
    if (lean !== 0 && zone !== ZONE.LIMB) {
      leanOffset(_zoneLean, yaw, lean);
      if (zone === ZONE.HEAD) {
        out.x += _zoneLean.x;
        out.y += _zoneLean.y;
        out.z += _zoneLean.z;
      } else {
        out.x += _zoneLean.x / 2;
        out.z += _zoneLean.z / 2;
      }
    }
    return out;
  }
  const legs = lerp(HITBOX.STAND.legsTop, HITBOX.CROUCH.legsTop, t);
  out.x = x;
  out.z = z;
  if (zone === ZONE.HEAD) out.y = y + lerp(HITBOX.STAND.headY, HITBOX.CROUCH.headY, t);
  else if (zone === ZONE.LIMB) out.y = y + legs * 0.5;
  else out.y = y + chestHeight(t);
  if (zone === ZONE.HEAD) {
    out.x += hx || 0;
    out.y += hy || 0;
    out.z += hz || 0;
  }
  if (lean !== 0 && zone !== ZONE.LIMB) {
    leanOffset(_zoneLean, yaw, lean);
    if (zone === ZONE.HEAD) {
      out.x += _zoneLean.x;
      out.y += _zoneLean.y;
      out.z += _zoneLean.z;
    } else {
      out.x += _zoneLean.x / 2;
      out.z += _zoneLean.z / 2;
    }
  }
  return out;
}
