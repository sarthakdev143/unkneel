// stepPlayer = movement + weapons + timers for ONE player and ONE InputCmd.
// Runs identically on the server (authority) and the client (prediction).
//
// The signature and the step order are the CONTRACT (docs/CONTRACT.md
// section 5.4). The PlayerState / InputCmd / SimOut containers live in
// shared/playerState.js and are re-exported here so callers of the sim need
// one import.

import { stepMovement } from './movement.js';
import { stepWeapons } from './weaponSim.js';

export {
  PLAYER_STATE_FIELDS,
  createPlayerState,
  copyPlayerState,
  clonePlayerState,
  playerStatesEqual,
  resetForSpawn,
  killPlayerState,
  activeWeapon,
  activeWeaponId,
  heldWeaponId,
  heldGunDef,
  heldMobility,
  slotWeaponId,
  playerFlags,
  createInputCmd,
  copyInputCmd,
  createSimOut,
  resetSimOut,
} from '../playerState.js';
// Eye (camera / bullet origin) helpers, for callers that already import the sim.
export { getEyePos, eyeHeight } from '../pose.js';

/** @typedef {import('../types.js').PlayerState} PlayerState */
/** @typedef {import('../types.js').InputCmd} InputCmd */
/** @typedef {import('../types.js').SimOut} SimOut */
/** @typedef {import('./world.js').CollisionWorld} CollisionWorld */

/**
 * Apply one InputCmd to one player.
 *
 * Order (fixed):
 *   0. dead players: copy yaw / pitch, record prevButtons + lastSeq, return.
 *   1. state.yaw / pitch = cmd.yaw / pitch
 *   2. stepMovement
 *   3. stepWeapons
 *   4. spawnProt counts down; it drops to 0 at once on out.fired,
 *      out.meleeStart or out.thrown
 *   5. state.prevButtons = cmd.buttons; state.lastSeq = cmd.seq
 *
 * Health regeneration and damage are NOT part of this function: the server
 * writes state.health; the client never predicts it.
 * The caller must resetSimOut(out) first. Never allocates.
 * @param {PlayerState} state mutated in place
 * @param {InputCmd} cmd
 * @param {CollisionWorld} world
 * @param {number} dt seconds (always DT)
 * @param {SimOut} out
 */
export function stepPlayer(state, cmd, world, dt, out) {
  state.yaw = cmd.yaw;
  state.pitch = cmd.pitch;
  if (state.alive) {
    stepMovement(state, cmd, world, dt, out);
    stepWeapons(state, cmd, dt, out);
    if (state.spawnProt > 0) {
      // Attacking gives the protection up at once.
      const left = out.fired || out.meleeStart || out.thrown ? 0 : state.spawnProt - dt;
      state.spawnProt = left > 1e-9 ? left : 0;
    }
  }
  state.prevButtons = cmd.buttons;
  state.lastSeq = cmd.seq;
}
