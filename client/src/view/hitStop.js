// Hit-stop: when a knife strike lands (CONTRACT 9.8), the first-person view holds the drawn swing
// at its contact pose for a beat, the blade quivering in the target, then catches up with the
// swing so that it is back on the sim's own clock when the swing ends. The beat is the blow's
// weight: the slash shortest, the stab longest, every one 30-60 ms. The hold is a lag on the swing
// clock the rig draws: the sim and every timer it owns run on untouched, and nothing else (the
// world, the camera, the HUD) waits. Pure: no allocation, no clock of its own.

import { MELEE_KIND } from '../../../shared/constants.js';
import { clamp01 } from './mathx.js';

/** Milliseconds each attack holds when it lands: the slash, the quick melee, the stab. */
export const HIT_STOP_MS = Object.freeze({ [MELEE_KIND.SLASH]: 40, [MELEE_KIND.QUICK]: 50, [MELEE_KIND.STAB]: 60 });
/** Seconds of hold for an attack kind (anything unknown holds as the slash). */
export function hitStopFor(kind) {
  return (HIT_STOP_MS[kind] ?? HIT_STOP_MS[MELEE_KIND.SLASH]) / 1000;
}
/** A hold needs this much of the swing left after it to catch up without a lurch. */
const CATCH_UP_MIN = 0.06;
/** The quiver of the blade in the target: cycles a second. */
const BITE_HZ = 34;

export function createHitStop() {
  /** Swing time (seconds into the swing) at which the hold begins; -1: none this swing. */
  let start = -1;
  let hold = 0;
  let used = false;

  return {
    /**
     * A hit while the swing shows `t` seconds of `end` (its swingTime). The hold begins where the
     * blade makes contact (`at`, the attack's strikeDelay) if it has not got there yet (a frame
     * drawn a little before the strike tick carries on to it first), else where it is. Holds once
     * per swing (a second confirmation of the same strike adds nothing); a confirmation too late
     * to hold and still catch up by `end` is dropped.
     * @param {number} t @param {number} end @param {number} [seconds] the hold (hitStopFor) @param {number} [at] the contact
     * @returns {boolean} the hold was taken
     */
    trigger(t, end, seconds = hitStopFor(MELEE_KIND.SLASH), at = 0) {
      if (used || !(t >= 0)) return false;
      const from = Math.max(t, at);
      if (end - from < seconds + CATCH_UP_MIN) return false;
      start = from;
      hold = seconds;
      used = true;
      return true;
    },
    /** A new swing: its strike may hold again. */
    reset() {
      start = -1;
      used = false;
    },
    /**
     * Seconds the drawn swing is behind the sim's at swing time `t`: 0 until the contact, then it
     * grows 1:1 through the hold (the drawn swing stands still), then shrinks to 0 at `end`.
     */
    lag(t, end) {
      if (start < 0 || !(t > start)) return 0;
      const held = t - start;
      if (held <= hold) return held;
      return hold * clamp01((end - t) / (end - start - hold));
    },
    /**
     * The blade's quiver in the target at swing time `t` (the sim's): -1..1 through the hold,
     * dying away with it, 0 outside it.
     */
    bite(t) {
      if (start < 0 || !(t > start)) return 0;
      const held = t - start;
      if (held >= hold) return 0;
      return Math.sin(2 * Math.PI * BITE_HZ * held) * (1 - held / hold);
    },
  };
}
