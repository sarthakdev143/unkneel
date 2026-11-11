// THE server clock (CONTRACT 2.3): nothing else on the server reads a clock
// for game purposes. Every stamp a client sees (`serverTime`, snapshot `time`,
// `until`, `returnAt`, `phaseEndsAt`) lives on this one timeline.

/** @returns {number} integer ms, monotonic from process start */
export function serverNow() {
  return Math.round(performance.now());
}
