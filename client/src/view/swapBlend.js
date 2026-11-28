// An in-place re-equip (the spawn swap, a pre-round change; CONTRACT 9.8): the gun in the hands changes
// with no holster, the new one already being drawn. The picture plays the switch the rig already has
// instead of a pop: the old gun goes down over the first SWAP_SPLIT of what is left of the draw, the
// new one comes up over the rest, so it is up exactly when the simulation lets it fire. Pure: it only
// rewrites the frame's sample (act, switchU, the gun shown), so it runs under Node.

import { WEAPONS } from '../../../shared/weapons.js';
import { ACT } from './sample.js';

/** The share of the remaining draw the old gun takes to go down. */
export const SWAP_SPLIT = 0.35;

export function createSwapBlend() {
  /** The gun and the action the simulation had in the hands last frame ('' when none was drawn). */
  let lastId = '';
  let lastAct = -1;
  /** The gun going down, and the draw's progress when the change was seen. */
  let from = '';
  let u0 = 0;

  return {
    /** Nothing drawn (dead, hidden, the knife out): a change from here is no swap. */
    reset() {
      lastId = '';
      lastAct = -1;
      from = '';
    },
    /** The gun being put away while the new one waits, or '' (for tests and the dev viewer). */
    swappingFrom: () => from,
    /** @param {any} S this frame's sample (sample.js), the gun path only; rewritten in place */
    apply(S) {
      const id = S.weaponId;
      // A different gun drawing straight after another was in the hands, without a holster between.
      if (lastId && id !== lastId && S.act === ACT.DRAW && lastAct !== ACT.HOLSTER && S.switchU < 0.999 && WEAPONS[lastId]) {
        from = lastId;
        u0 = S.switchU;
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
