// THE server clock (CONTRACT 2.3): nothing else on the server reads a clock
// for game purposes. Every stamp a client sees (`serverTime`, snapshot `time`,
// `until`, `phaseEndsAt`) lives on this one timeline.

const realNow = () => performance.now();
let source = realNow;

/** @returns {number} integer ms, monotonic from process start */
export function serverNow() {
  return Math.round(source());
}

/**
 * Tools only (tools/killcam-check.mjs): drive this clock from outside, so an in-process server and a
 * page stepped a frame at a time share one timeline (a lockstep capture). `null` puts the real clock back.
 * The source must never run backwards.
 * @param {(() => number)|null} fn
 */
export function setServerClock(fn) {
  source = typeof fn === 'function' ? fn : realNow;
}
