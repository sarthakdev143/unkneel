// ?botplay=1: a simple wander-and-shoot script that drives the local player
// through ctx.input.setOverride, so automated runs produce movement, shots
// and events without a human at the keyboard.

import { BUTTON, RAY } from '../../../shared/constants.js';
import { heldGunDef } from '../../../shared/playerState.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { mulberry32 } from '../../../shared/math.js';

/** Mouse counts per radian at sensitivity 1 (CONTRACT 9.3). */
const COUNTS_PER_RAD = 1 / 0.0022;

/**
 * @param {any} ctx
 * @returns {(frame: import('../../../shared/types.js').FrameInfo) => {buttons:number, dx:number, dy:number, slot:number}}
 */
export function createBotplay(ctx) {
  const out = { buttons: 0, dx: 0, dy: 0, slot: 0 };
  const hit = createRayHit();
  const rng = mulberry32(0x5eed1234);
  let turn = 0;
  let turnLeft = 0;
  let nextDecision = 0;
  let burstUntil = 0;
  let restUntil = 0;
  let jumpAt = 6;

  return function botplay(frame) {
    out.buttons = 0;
    out.dx = 0;
    out.dy = 0;
    const game = ctx.game;
    const view = game?.getLocalView?.();
    if (!view || !view.active || !view.alive) return out;
    const t = frame.time;
    const sens = Math.max(0.1, ctx.settings.get('sensitivity'));
    out.buttons |= BUTTON.FORWARD;

    // Steer away from walls, otherwise drift on a slowly changing heading.
    const fx = -Math.sin(view.yaw);
    const fz = -Math.cos(view.yaw);
    const blocked = !!ctx.world?.raycast(view.x, view.y - 0.6, view.z, fx, 0, fz, 2.2, RAY.PLAYER, hit);
    if (blocked && turnLeft <= 0) {
      turn = rng() < 0.5 ? -1 : 1;
      turnLeft = 0.6 + rng() * 0.6;
    } else if (t >= nextDecision && turnLeft <= 0) {
      nextDecision = t + 1.5 + rng() * 2.5;
      turn = rng() < 0.4 ? 0 : rng() < 0.5 ? -0.5 : 0.5;
      turnLeft = turn === 0 ? 0 : 0.3 + rng() * 0.5;
    }
    if (turnLeft > 0) {
      turnLeft -= frame.dt;
      // yaw -= dx * 0.0022 * sensitivity, so a positive dx turns right.
      out.dx = (turn * 2.4 * frame.dt * COUNTS_PER_RAD) / sens;
    }
    // Keep the view level.
    out.dy = (view.pitch * 3 * frame.dt * COUNTS_PER_RAD) / sens;

    // Short bursts with rests; hold the trigger whenever an enemy is in the sights.
    const target = game.getCrosshairTarget?.();
    if (target && target.enemy) {
      out.buttons |= BUTTON.FIRE;
    } else if (t < burstUntil) {
      out.buttons |= BUTTON.FIRE;
    } else if (t >= restUntil) {
      burstUntil = t + 0.25 + rng() * 0.35;
      restUntil = burstUntil + 1.2 + rng() * 2;
    }
    const state = game.getLocalState?.();
    // A gun with an empty magazine reloads (the knife has none: heldGunDef is null).
    if (state && heldGunDef(state) && state.ammo[state.slot] === 0) out.buttons |= BUTTON.RELOAD;
    if (t >= jumpAt) {
      jumpAt = t + 5 + rng() * 6;
      out.buttons |= BUTTON.JUMP;
    }
    return out;
  };
}
