// Turning "I want to go that way" into movement keys. A player can only push
// eight directions relative to where it looks, so a bot that walks one way
// while aiming another cannot press its exact heading. The error is carried
// from tick to tick and worked off (error diffusion), which averages out to
// the wanted heading the way a human feathers two keys.

import { BUTTON, RAY } from '../../shared/constants.js';
import { createRayHit } from '../../shared/sim/world.js';

const _hit = createRayHit();

const OCTANT = Math.PI / 4;
/** Buttons of the eight headings, index = octant + 4 (octant 0 = forward, positive = to the right). */
const KEYS = Object.freeze([
  BUTTON.BACK,
  BUTTON.BACK | BUTTON.LEFT,
  BUTTON.LEFT,
  BUTTON.FORWARD | BUTTON.LEFT,
  BUTTON.FORWARD,
  BUTTON.FORWARD | BUTTON.RIGHT,
  BUTTON.RIGHT,
  BUTTON.BACK | BUTTON.RIGHT,
  BUTTON.BACK,
]);

export function createMotion() {
  return { err: 0 };
}

/**
 * Movement buttons that take a player looking along `yaw` in the world
 * direction (dirX, dirZ).
 * @param {{err: number}} motion carried heading error
 * @param {number} yaw the yaw this tick's cmd will carry
 * @param {number} dirX @param {number} dirZ wanted direction (need not be unit; zero = stand still)
 * @returns {number} BUTTON bits (FORWARD / BACK / LEFT / RIGHT only)
 */
export function moveButtons(motion, yaw, dirX, dirZ) {
  if (dirX === 0 && dirZ === 0) {
    motion.err = 0;
    return 0;
  }
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  // forward = (-sin, -cos), right = (cos, -sin)
  const f = -dirX * s - dirZ * c;
  const r = dirX * c - dirZ * s;
  const want = Math.atan2(r, f) + motion.err;
  let octant = Math.round(want / OCTANT);
  if (octant > 4) octant -= 8;
  else if (octant < -4) octant += 8;
  let err = want - octant * OCTANT;
  if (err > Math.PI) err -= 2 * Math.PI;
  else if (err < -Math.PI) err += 2 * Math.PI;
  // Never let the debt grow past one octant: a blocked bot must not wind up a spin.
  motion.err = err > OCTANT ? OCTANT : err < -OCTANT ? -OCTANT : err;
  return KEYS[octant + 4];
}

/** True when the buttons are a pure forward push (the only heading a sprint accepts). */
export function isForwardOnly(buttons) {
  return (buttons & (BUTTON.FORWARD | BUTTON.BACK | BUTTON.LEFT | BUTTON.RIGHT)) === BUTTON.FORWARD;
}

/**
 * Could the bot walk `reach` metres in a direction? Uses the grid when it is
 * ready (so a ledge counts as a wall), a ray otherwise.
 * @param {any} bot the Bot (brain.js)
 * @param {{x:number, y:number, z:number}} me
 * @param {number} dx @param {number} dz unit direction
 * @param {number} reach metres
 */
export function canStep(bot, me, dx, dz, reach) {
  const grid = bot.grid;
  if (grid.ready) {
    const from = grid.nodeAt(me.x, me.y, me.z, 0.6, 2);
    if (from < 0) return true;
    const to = grid.nodeAt(me.x + dx * reach, me.y, me.z + dz * reach, 0.5, 1);
    return to >= 0 && grid.lineWalk(from, to, 0, 16);
  }
  return !bot.api.world.raycast(me.x, me.y + 0.5, me.z, dx, 0, dz, reach + 0.4, RAY.PLAYER, _hit);
}
