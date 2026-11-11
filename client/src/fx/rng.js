// Allocation-free random numbers for effects (xorshift32). One shared stream:
// effects are cosmetic, so nothing here has to match another machine.

let state = 0x9e3779b9;

/** Re-seed the stream (previews seed it so screenshots repeat). */
export function seedRandom(seed) {
  state = (seed >>> 0) || 0x9e3779b9;
}

/** @returns {number} float in [0, 1) */
export function rand() {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return (state >>> 0) / 4294967296;
}

/** @returns {number} float in [lo, hi) */
export function randRange(lo, hi) {
  return lo + (hi - lo) * rand();
}

/** @returns {number} float in [-1, 1) */
export function randSigned() {
  return rand() * 2 - 1;
}

/** @returns {number} integer in [0, n) */
export function randInt(n) {
  return (rand() * n) | 0;
}

/**
 * A count scaled by quality with stochastic rounding, so 0.4 x 3 particles is
 * sometimes one and sometimes two instead of always one.
 */
export function scaledCount(n, scale) {
  const v = n * scale;
  const whole = Math.floor(v);
  return whole + (rand() < v - whole ? 1 : 0);
}
