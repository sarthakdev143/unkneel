// stepPlayer = movement + weapons + timers for ONE player and ONE InputCmd.
// Runs identically on the server (authority) and the client (prediction).
//
// The signature and the step order are the CONTRACT (docs/CONTRACT.md
// section 5.4). The PlayerState / InputCmd / SimOut containers live in
// shared/playerState.js and are re-exported here so callers of the sim need
// one import.

import { BUTTON } from '../constants.js';
import { createInputCmd } from '../playerState.js';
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

/** What a downed player's buttons keep (teammate revive, rule 2a): crawl, the trigger, the sights and the reload. */
export const DOWNED_BUTTONS = BUTTON.FORWARD | BUTTON.BACK | BUTTON.LEFT | BUTTON.RIGHT | BUTTON.FIRE | BUTTON.ADS | BUTTON.RELOAD;
/** The cmd a downed player's step runs on (never allocated per step). */
const _downCmd = createInputCmd();

/**
 * Apply one InputCmd to one player.
 *
 * Order (fixed):
 *   0. dead players: copy yaw / pitch, record prevButtons + lastSeq, return.
 *   1. state.yaw / pitch = cmd.yaw / pitch
 *   2a. downed (teammate revive): movement and weapons step on a copy of the cmd that keeps only
 *      DOWNED_BUTTONS, holds CROUCH (the kneel) and asks for slot 1 (the sidearm), so a
 *      downed player turns, aims, fires and reloads, and nothing else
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
    let c = cmd;
    if (state.downed) {
      c = _downCmd;
      c.seq = cmd.seq;
      c.buttons = (cmd.buttons & DOWNED_BUTTONS) | BUTTON.CROUCH;
      c.yaw = cmd.yaw;
      c.pitch = cmd.pitch;
      c.slot = 1;
      c.rt = cmd.rt;
    }
    stepMovement(state, c, world, dt, out);
    stepWeapons(state, c, dt, out);
    if (state.spawnProt > 0) {
      // Attacking gives the protection up at once.
      const left = out.fired || out.meleeStart || out.thrown ? 0 : state.spawnProt - dt;
      state.spawnProt = left > 1e-9 ? left : 0;
    }
  }
  state.prevButtons = cmd.buttons;
  state.lastSeq = cmd.seq;
}
