// The New knife's hit-stop (CONTRACT 9.8): no freeze and no snap. When a strike lands, the drawn
// swing's clock slows from full speed to a crawl (1 - dip) over `ease` seconds, crawls for `hold`,
// and speeds up again over `out`, every change on a smootherstep (the clock's rate is continuous and
// so is its change); then it runs a little fast, on a smootherstep too, until it is back on the sim's
// own clock at the swing's end. The blade bites and drags through the target instead of stopping
// dead and jumping on, and nothing quivers. The lag is on the clock the rig draws only: the sim and
// every timer it owns run on untouched, and nothing else waits. Pure: no allocation, no clock of its
// own. (The Old knife's hold and quiver are knifeOld.js's.)

import { MELEE_KIND } from '../../../shared/constants.js';
/** The New knife's hit-stop per attack: how far the clock dips (0..1) and the seconds it takes to slow, crawl and speed up again. */
export const SOFT_STOP = Object.freeze({
  [MELEE_KIND.SLASH]: Object.freeze({ dip: 0.88, ease: 0.03, hold: 0.008, out: 0.05 }),
  [MELEE_KIND.QUICK]: Object.freeze({ dip: 0.88, ease: 0.03, hold: 0.012, out: 0.055 }),
  [MELEE_KIND.STAB]: Object.freeze({ dip: 0.9, ease: 0.032, hold: 0.016, out: 0.06 }),
});
/** Seconds the drawn swing falls behind through a soft stop: what an instant freeze of that length would cost. */
export function softStopSeconds(kind) {
  const c = SOFT_STOP[kind] ?? SOFT_STOP[MELEE_KIND.SLASH];
  return c.dip * (c.ease / 2 + c.hold + c.out / 2);
}
/** The integral of smootherstep over 0..u (u in 0..1). */
const smootherArea = (u) => u * u * u * u * (u * (u - 3) + 2.5);
const smootherOf = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (u * (u * 6 - 15) + 10));
/** The catch-up must have at least this much of the swing left after the slowing. */
const SOFT_CATCH_UP_MIN = 0.08;

export function createSoftStop() {
  let start = -1;
  let used = false;
  let c = SOFT_STOP[MELEE_KIND.SLASH];
  let span = 0;
  let behind = 0;
  /** Seconds behind at `x` seconds into the slowing (0..span). */
  function dipLag(x) {
    if (x <= c.ease) return c.dip * c.ease * smootherArea(x / c.ease);
    if (x <= c.ease + c.hold) return c.dip * (c.ease / 2 + (x - c.ease));
    const u = Math.min(1, (x - c.ease - c.hold) / c.out);
    return c.dip * (c.ease / 2 + c.hold + c.out * (u - smootherArea(u)));
  }
  return {
    /**
     * A hit while the swing shows `t` seconds of `end` (its swingTime): the slowing begins at the
     * contact `at` if the drawn swing has not reached it, else where it is. Once per swing; a hit
     * too late to slow and still catch up by `end` is dropped.
     * @returns {boolean} the slowing was taken
     */
    trigger(t, end, kind, at = 0) {
      if (used || !(t >= 0)) return false;
      const cfg = SOFT_STOP[kind] ?? SOFT_STOP[MELEE_KIND.SLASH];
      const from = Math.max(t, at);
      const w = cfg.ease + cfg.hold + cfg.out;
      if (end - from < w + SOFT_CATCH_UP_MIN) return false;
      c = cfg;
      span = w;
      behind = softStopSeconds(kind);
      start = from;
      used = true;
      return true;
    },
    reset() {
      start = -1;
      used = false;
    },
    /** Seconds the drawn swing is behind the sim's at swing time `t`: a smooth rise through the slowing, a smooth fall to 0 at `end`. */
    lag(t, end) {
      if (start < 0 || !(t > start)) return 0;
      const x = t - start;
      if (x <= span) return dipLag(x);
      return behind * (1 - smootherOf((x - span) / Math.max(1e-6, end - start - span)));
    },
  };
}
