// Deterministic hashing and random streams for the texture toolkit. Nothing
// here uses Math.random: a surface generated twice is identical texel for texel.

/** FNV-1a hash of a string. @param {string} str @returns {number} uint32 */
export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Integer lattice hash. @returns {number} uint32 */
export function hash2i(x, y, seed) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Integer lattice hash as a float in [0, 1). */
export function hash2(x, y, seed) {
  return hash2i(x, y, seed) / 4294967296;
}

/**
 * Seeded random stream (mulberry32).
 * @param {number} seed
 * @returns {(() => number) & {range: (a: number, b: number) => number, int: (n: number) => number, sign: () => number, pick: <T>(list: T[]) => T}}
 */
export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.int = (n) => Math.floor(next() * n);
  next.sign = () => (next() < 0.5 ? -1 : 1);
  next.pick = (list) => list[Math.floor(next() * list.length)];
  return next;
}
