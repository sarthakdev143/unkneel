// The slow-motion beat (CONTRACT 7.5 "The outcome moment"): the world bends time for the card,
// then runs on. Pure: no DOM, no ctx, no bus, no clock of its own.
//
// The shape of the moment: the time comes down over IN seconds, holds at RATE while the outcome's
// word stands over the battlefield, and comes back over OUT seconds. `timeScaleAt` is the factor
// the presentation layer multiplies its frame time by (the camera's drift, the world's animation,
// the effects' flight); `slowAmountAt` is how far the time is bent (0 at rest, 1 at the bottom),
// which is what the audio's muffle and the card's scrim follow.
//
// It is the client's own clock: the server's simulation never slows (the match is over when this
// runs), and the shared sim is untouched by it.

/** The beat's shape (seconds and the rate the world runs at while it is bent). */
export const SLOWMO = Object.freeze({
  /** The rate the world runs at while the time is bent: a third of real time. */
  RATE: 0.32,
  /** Seconds the time takes to come down. */
  IN: 0.3,
  /** Seconds it stays down. */
  HOLD: 1.35,
  /** Seconds it takes to come back. */
  OUT: 0.65,
});

/** The whole beat, in seconds. */
export const SLOWMO_LENGTH = SLOWMO.IN + SLOWMO.HOLD + SLOWMO.OUT;

/** A smooth 0..1 (the bend eases; it does not snap). */
function smooth(u) {
  const x = u < 0 ? 0 : u > 1 ? 1 : u;
  return x * x * (3 - 2 * x);
}

/**
 * The factor the world's clock runs at, `t` seconds into the beat.
 * @param {number} t seconds since the beat began
 * @returns {number} 1 at rest, SLOWMO.RATE at the bottom of the bend
 */
export function timeScaleAt(t) {
  if (!Number.isFinite(t) || t <= 0) return 1;
  if (t < SLOWMO.IN) return 1 - (1 - SLOWMO.RATE) * smooth(t / SLOWMO.IN);
  if (t < SLOWMO.IN + SLOWMO.HOLD) return SLOWMO.RATE;
  if (t < SLOWMO_LENGTH) {
    const u = (t - SLOWMO.IN - SLOWMO.HOLD) / SLOWMO.OUT;
    return SLOWMO.RATE + (1 - SLOWMO.RATE) * smooth(u);
  }
  return 1;
}

/**
 * How far the time is bent, 0..1: 0 at rest, 1 at the bottom of the bend.
 * @param {number} t seconds since the beat began
 * @returns {number}
 */
export function slowAmountAt(t) {
  const scale = timeScaleAt(t);
  if (scale >= 1) return 0;
  return Math.min(1, Math.max(0, (1 - scale) / (1 - SLOWMO.RATE)));
}
