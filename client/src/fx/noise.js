// Tileable fractal value noise baked once into a small field and sampled
// bilinearly. The sprite and decal painters read it millions of times at
// init, so sampling is a table lookup, not an fbm evaluation.

import { mulberry32 } from '../../../shared/math.js';

const quintic = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/**
 * @param {number} seed
 * @param {number} [n] field resolution (power of two)
 * @returns {{sample: (u: number, v: number) => number, size: number}} sample() wraps in both axes and returns 0..1
 */
export function createNoiseField(seed, n = 256) {
  const rng = mulberry32(seed);
  const field = new Float32Array(n * n);
  const periods = [4, 8, 16, 32, 64];
  let amp = 0.5;
  for (const p of periods) {
    const lattice = new Float32Array(p * p);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rng();
    const scale = p / n;
    for (let y = 0; y < n; y++) {
      const fy = y * scale;
      const y0 = Math.floor(fy);
      const ty = quintic(fy - y0);
      const r0 = (y0 % p) * p;
      const r1 = ((y0 + 1) % p) * p;
      for (let x = 0; x < n; x++) {
        const fx = x * scale;
        const x0 = Math.floor(fx);
        const tx = quintic(fx - x0);
        const c0 = x0 % p;
        const c1 = (x0 + 1) % p;
        const a = lattice[r0 + c0] + (lattice[r0 + c1] - lattice[r0 + c0]) * tx;
        const b = lattice[r1 + c0] + (lattice[r1 + c1] - lattice[r1 + c0]) * tx;
        field[y * n + x] += (a + (b - a) * ty) * amp;
      }
    }
    amp *= 0.5;
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < field.length; i++) {
    if (field[i] < lo) lo = field[i];
    if (field[i] > hi) hi = field[i];
  }
  const inv = 1 / (hi - lo || 1);
  for (let i = 0; i < field.length; i++) field[i] = (field[i] - lo) * inv;
  const mask = n - 1;

  function sample(u, v) {
    const fx = (u - Math.floor(u)) * n;
    const fy = (v - Math.floor(v)) * n;
    const x0 = fx | 0;
    const y0 = fy | 0;
    const tx = fx - x0;
    const ty = fy - y0;
    const x1 = (x0 + 1) & mask;
    const y1 = (y0 + 1) & mask;
    const r0 = (y0 & mask) * n;
    const r1 = y1 * n;
    const xa = x0 & mask;
    const a = field[r0 + xa] + (field[r0 + x1] - field[r0 + xa]) * tx;
    const b = field[r1 + xa] + (field[r1 + x1] - field[r1 + xa]) * tx;
    return a + (b - a) * ty;
  }

  return { sample, size: n };
}

export const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);

export function smooth(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
