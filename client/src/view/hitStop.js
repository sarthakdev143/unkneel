// Hit-stop: when a knife strike is confirmed to have landed (CONTRACT 9.8),
// the first-person view holds the frame it is showing for HIT_STOP_MS, then
// catches up with the swing so that it is back on the sim's own clock when the
// swing ends. The hold is a lag on the swing clock the rig draws: the sim and
// every timer it owns run on untouched. Pure: no allocation, no clock of its own.

import { clamp01 } from './mathx.js';

export const HIT_STOP_MS = 55;
const HOLD = HIT_STOP_MS / 1000;
/** A hold needs this much of the swing left after it to catch up without a lurch. */
const CATCH_UP_MIN = 0.06;

export function createHitStop() {
  /** Swing time (seconds into the swing) at which the hold began; -1: none this swing. */
  let start = -1;
  let used = false;

  return {
    /**
     * A confirmed hit while the swing shows `t` seconds of `end` (its swingTime). Holds once per
     * swing (a second confirmation of the same strike adds nothing); a confirmation too late to
     * hold and still catch up by `end` is dropped.
     * @returns {boolean} the hold began
     */
    trigger(t, end) {
      if (used || !(t >= 0) || end - t < HOLD + CATCH_UP_MIN) return false;
      start = t;
      used = true;
      return true;
    },
    /** A new swing: its strike may hold again. */
    reset() {
      start = -1;
      used = false;
    },
    /**
     * Seconds the drawn swing is behind the sim's at swing time `t`: grows 1:1 through the hold
     * (the drawn swing stands still), then shrinks to 0 at `end`.
     */
    lag(t, end) {
      if (start < 0 || !(t > start)) return 0;
      const held = t - start;
      if (held <= HOLD) return held;
      return HOLD * clamp01((end - t) / (end - start - HOLD));
    },
  };
}
