// An in-place re-equip (the spawn swap, a pre-round change; CONTRACT 9.8): the gun in the hands changes
// with no holster, the new one already being drawn. The picture plays the switch the rig already has
// instead of a pop: the old gun goes down over the first SWAP_SPLIT of what is left of the draw, the
// new one comes up over the rest, so it is up exactly when the simulation lets it fire. Only a change the player made is played so:
// a LOADOUT_CHANGED that applies at once arms it for ARM_MS (the server's re-equip lands a round trip
// later); any other in-place change of gun (one the server made) is left as it was. Pure: it only
// rewrites the frame's sample (act, switchU, the gun shown), so it runs under Node.

import { WEAPONS } from '../../../shared/weapons.js';
import { ACT } from './sample.js';

/** The share of the remaining draw the old gun takes to go down. */
export const SWAP_SPLIT = 0.35;
/**
 * How long a change that applies at once waits for its re-equip to land. The re-equip lands a round
 * trip after the arm, but a frame-locked client draws it at the next rendered frame — and a slow
 * frame (a weak laptop, a software renderer at a few frames per second) runs to seconds — so the
 * bound is generous: the arm is consumed by the first such change and cleared by reset(), and the
 * length only matters when no re-equip ever comes (CONTRACT 9.8).
 */
export const ARM_MS = 10000;

export function createSwapBlend() {
  /** The gun and the action the simulation had in the hands last frame ('' when none was drawn). */
  let lastId = '';
  let lastAct = -1;
  /** The gun going down, and the draw's progress when the change was seen. */
  let from = '';
  let u0 = 0;
  /** A change that applies at once was made: the next in-place change of gun before this (ms) is its re-equip. */
  let armedUntil = 0;

  return {
    /** Nothing drawn (dead, hidden, the knife out): a change from here is no swap, and no arm outlives it. */
    reset() {
      lastId = '';
      lastAct = -1;
      from = '';
      armedUntil = 0;
    },
    /** A loadout change that applies at once (LOADOUT_CHANGED {pending: false}) at `now` (ms). */
    arm(now) {
      armedUntil = now + ARM_MS;
    },
    /** The gun being put away while the new one waits, or '' (for tests and the dev viewer). */
    swappingFrom: () => from,
    /** @param {any} S this frame's sample (sample.js), the gun path only; rewritten in place @param {number} now ms */
    apply(S, now) {
      const id = S.weaponId;
      // A different gun drawing straight after another was in the hands, without a holster between,
      // while a change the player made is on its way.
      if (now < armedUntil && lastId && id !== lastId && S.act === ACT.DRAW && lastAct !== ACT.HOLSTER && S.switchU < 0.999 && WEAPONS[lastId]) {
        from = lastId;
        u0 = S.switchU;
        armedUntil = 0;
      }
      lastId = id;
      lastAct = S.act;
      if (!from) return;
      if (S.act !== ACT.DRAW || id === from) {
        from = '';
        return;
      }
      const v = Math.min(1, Math.max(0, (S.switchU - u0) / (1 - u0)));
      if (v < SWAP_SPLIT) {
        S.act = ACT.HOLSTER;
        S.switchU = v / SWAP_SPLIT;
        S.weaponId = from;
        S.def = WEAPONS[from];
      } else {
        S.switchU = (v - SWAP_SPLIT) / (1 - SWAP_SPLIT);
      }
    },
  };
}
