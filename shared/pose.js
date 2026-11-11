// Player body geometry helpers shared by the sim, the server (hit tests, bot
// aiming), the camera rig and the character renderer. Pure functions.

import { MOVE, HITBOX, ZONE } from './constants.js';
import { lerp, clamp01 } from './math.js';

/** @typedef {import('./types.js').Vec3Like} Vec3Like */

/** Eye height above the feet for a crouch fraction (0 standing .. 1 crouched). */
export function eyeHeight(crouchT) {
  return lerp(MOVE.EYE_STAND, MOVE.EYE_CROUCH, clamp01(crouchT));
}
/** Collision hull height for the boolean crouch state. */
export function hullHeight(crouched) {
  return crouched ? MOVE.HULL_CROUCH : MOVE.HULL_STAND;
}
/**
 * Eye (camera / bullet origin) position of a player.
 * @param {Vec3Like} out
 * @param {{x:number, y:number, z:number, crouchT:number}} state
 * @returns {Vec3Like} out
 */
export function getEyePos(out, state) {
  out.x = state.x;
  out.y = state.y + eyeHeight(state.crouchT);
  out.z = state.z;
  return out;
}
/**
 * Hit zone layout for a crouch fraction (heights above the feet).
 * @param {{legsTop:number, torsoTop:number, headY:number}} out
 * @param {number} crouchT
 */
export function hitboxLayout(out, crouchT) {
  const t = clamp01(crouchT);
  out.legsTop = lerp(HITBOX.STAND.legsTop, HITBOX.CROUCH.legsTop, t);
  out.torsoTop = lerp(HITBOX.STAND.torsoTop, HITBOX.CROUCH.torsoTop, t);
  out.headY = lerp(HITBOX.STAND.headY, HITBOX.CROUCH.headY, t);
  return out;
}
/** Height above the feet of the centre of the chest (default aim point for bots, explosion tests). */
export function chestHeight(crouchT) {
  const t = clamp01(crouchT);
  const legs = lerp(HITBOX.STAND.legsTop, HITBOX.CROUCH.legsTop, t);
  const torso = lerp(HITBOX.STAND.torsoTop, HITBOX.CROUCH.torsoTop, t);
  return legs + (torso - legs) * 0.62;
}
/** Height above the feet of the head centre. */
export function headHeight(crouchT) {
  return lerp(HITBOX.STAND.headY, HITBOX.CROUCH.headY, clamp01(crouchT));
}
/**
 * World position of the centre of a hit zone (bot aim points, explosion exposure rays).
 * @param {Vec3Like} out
 * @param {number} x @param {number} y @param {number} z feet position
 * @param {number} crouchT
 * @param {number} zone ZONE.HEAD | ZONE.TORSO | ZONE.LIMB
 */
export function zoneCenter(out, x, y, z, crouchT, zone) {
  const t = clamp01(crouchT);
  const legs = lerp(HITBOX.STAND.legsTop, HITBOX.CROUCH.legsTop, t);
  out.x = x;
  out.z = z;
  if (zone === ZONE.HEAD) out.y = y + lerp(HITBOX.STAND.headY, HITBOX.CROUCH.headY, t);
  else if (zone === ZONE.LIMB) out.y = y + legs * 0.5;
  else out.y = y + chestHeight(t);
  return out;
}
