// Bullet-hole and scorch textures: a 4 x 4 sheet painted per pixel at init.
// Decals are drawn with 2 x multiplicative blending, so a texel is a FACTOR on
// the surface underneath: 0.5 leaves it alone, less darkens (pits, soot,
// shadowed lips), more lightens (fresh spall, bare metal, torn wood fibre).
// Whatever light or shadow falls on the wall therefore also falls on the hole.
// Every cell returns to 0.5 at its border.

import { mulberry32 } from '../../../shared/math.js';
import { createNoiseField, smooth, clamp01 } from './noise.js';

export const DECAL_CELLS = 16;
/** First cell and number of variants per impact class. */
export const DECAL = Object.freeze({
  stone: [0, 2], plaster: [2, 2], metal: [4, 2], wood: [6, 2], glass: [8, 2], dirt: [10, 1], sand: [10, 1],
  soft: [11, 1], rubber: [11, 1], scorch: [12, 2], pock: [14, 2],
});
const TAU = Math.PI * 2;

function wrapAngle(a) {
  let d = a % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return d;
}

/**
 * @param {number} [size] sheet edge in pixels (512 or 1024)
 * @param {boolean} [defer] return the painting as `jobs` (one per cell) instead of doing it now
 * @returns {{data: Uint8Array, size: number, jobs: Array<() => void>}}
 */
export function createDecalAtlas(size = 1024, defer = false) {
  const data = new Uint8Array(size * size * 4);
  /** @type {Array<() => void>} */
  const jobs = [];
  const A = createNoiseField(0xdeca1, 256);
  const B = createNoiseField(0x5ca4, 256);
  const rng = mulberry32(0xb0117);
  const cell = size / 4;
  const o = [0.5, 0.5, 0.5];

  const grey = (v) => {
    o[0] = v;
    o[1] = v;
    o[2] = v;
  };
  /** Blend the factor toward a colour. */
  const toward = (r, g, b, a) => {
    o[0] += (r - o[0]) * a;
    o[1] += (g - o[1]) * a;
    o[2] += (b - o[2]) * a;
  };
  const scale = (k) => {
    o[0] *= k;
    o[1] *= k;
    o[2] *= k;
  };

  function paint(index, fn) {
    const x0 = (index % 4) * cell;
    const y0 = Math.floor(index / 4) * cell;
    const job = () => {
      for (let py = 0; py < cell; py++) {
        const y = ((py + 0.5) / cell) * 2 - 1;
        for (let px = 0; px < cell; px++) {
          const x = ((px + 0.5) / cell) * 2 - 1;
          grey(0.5);
          fn(x, y, Math.hypot(x, y), Math.atan2(y, x));
          const keep = 1 - smooth(0.82, 0.98, Math.max(Math.abs(x), Math.abs(y)));
          const at = ((y0 + py) * size + x0 + px) * 4;
          data[at] = clamp01(0.5 + (o[0] - 0.5) * keep) * 255;
          data[at + 1] = clamp01(0.5 + (o[1] - 0.5) * keep) * 255;
          data[at + 2] = clamp01(0.5 + (o[2] - 0.5) * keep) * 255;
          data[at + 3] = 255;
        }
      }
    };
    if (defer) jobs.push(job);
    else job();
  }

  /** Thin wandering cracks radiating from the centre. */
  function makeCracks(count, from, lenLo, lenHi) {
    const list = [];
    for (let i = 0; i < count; i++) list.push({ ang: ((i + rng() * 0.8) / count) * TAU, len: lenLo + rng() * (lenHi - lenLo), seed: rng() });
    return (r, th, width) => {
      let m = 0;
      for (const c of list) {
        if (r < from || r > c.len) continue;
        const wander = (A.sample(r * 0.5 + c.seed, c.seed * 7) - 0.5) * 0.5;
        const d = Math.abs(wrapAngle(th - c.ang - wander)) * r;
        const taper = 1 - smooth(c.len * 0.5, c.len, r);
        m = Math.max(m, (1 - smooth(width * 0.4, width, d)) * taper);
      }
      return m;
    };
  }

  /** Crater in masonry: pale fresh spall with a shadowed upper lip, a dark pit, hairline cracks. */
  const crater = (seed, radius, spall, depth, crackCount) => {
    const cracks = makeCracks(crackCount, radius * 0.7, radius + 0.1, 0.92);
    return (x, y, r, th) => {
      const n1 = A.sample((th / TAU) * 2 + seed, 0.3 + seed);
      const n2 = B.sample(x * 0.8 + seed, y * 0.8 + seed);
      const edge = radius * (0.74 + 0.5 * n1) + (n2 - 0.5) * 0.12;
      grey(0.5 + 0.035 * (1 - smooth(edge, 0.9, r)));
      const inside = 1 - smooth(edge - 0.07, edge + 0.015, r);
      toward(spall, spall * 0.985, spall * 0.95, inside * (0.85 + 0.3 * (n2 - 0.5)));
      // Light comes from above: the top lip shades the crater, the bottom lip catches it.
      const lip = smooth(edge - 0.24, edge - 0.03, r) * inside;
      const up = y / (r + 1e-3);
      scale(1 - lip * 0.3 * clamp01(up * 0.8 + 0.35) + lip * 0.1 * clamp01(-up));
      toward(0.3, 0.29, 0.28, cracks(r, th, 0.016) * 0.75);
      const hole = 1 - smooth(depth * 0.55, depth, r + (n2 - 0.5) * 0.06);
      toward(0.06, 0.055, 0.05, hole);
    };
  };

  /** Hole punched in sheet steel: bare bright rim, a dished dent, flaked paint and soot. */
  const dent = (seed) => {
    const scratches = makeCracks(6, 0.16, 0.3, 0.6);
    return (x, y, r, th) => {
      const n = B.sample(x * 1.1 + seed, y * 1.1 + seed);
      const up = y / (r + 1e-3);
      const dish = 1 - smooth(0.16, 0.6, r);
      grey(0.5 - 0.11 * dish * up - 0.07 * (1 - smooth(0.2, 0.8, r)));
      const flake = 0.24 + 0.13 * A.sample((th / TAU) * 3 + seed, seed);
      toward(0.36, 0.35, 0.34, (1 - smooth(flake - 0.04, flake, r)) * 0.8);
      toward(0.8, 0.82, 0.86, scratches(r, th, 0.012) * 0.5);
      toward(0.9, 0.92, 0.96, (1 - smooth(0.13, 0.2 + (n - 0.5) * 0.05, r)) * 0.95);
      toward(0.04, 0.04, 0.045, 1 - smooth(0.07, 0.11, r + (n - 0.5) * 0.03));
    };
  };

  /**
   * Hole in timber: a dark bore with a bruised rim inside a tear of pale fibre, and splits that run
   * with the grain (y). The cell is drawn twice as tall as wide, so the bore is squat here and
   * round on the wall.
   */
  const tear = (seed) => (x, y) => {
    const fibre = B.sample(x * 3.4 + seed, y * 0.11 + seed);
    const fine = B.sample(x * 7 + seed * 3, y * 0.2);
    const jag = (A.sample(x * 2.2 + seed, 0.5) - 0.5) * 0.5;
    const e = (x * x) / 0.085 + ((y + jag * 0.3) * (y + jag * 0.3)) / 0.5;
    const inside = 1 - smooth(0.4, 1, e + (fibre - 0.5) * 0.9);
    toward(0.78, 0.7, 0.55, inside * (0.75 + 0.25 * fine));
    scale(1 - inside * 0.45 * smooth(0.5, 0.72, fine));
    const wander = (A.sample(seed, y * 0.4 + seed) - 0.5) * 0.09;
    const split = (1 - smooth(0.008, 0.024, Math.abs(x - wander))) * (1 - smooth(0.2, 0.82, Math.abs(y)));
    toward(0.16, 0.13, 0.1, split * 0.75);
    const hole = Math.hypot(x / 0.13, y / 0.065) + (fibre - 0.5) * 0.25;
    toward(0.3, 0.26, 0.22, (1 - smooth(1, 2, hole)) * 0.65);
    toward(0.05, 0.04, 0.03, 1 - smooth(0.8, 1.1, hole));
  };

  /** Bullet through glass: a small hole, a frosted halo, long radial cracks and broken rings between them. */
  const fracture = (seed) => {
    const cracks = makeCracks(10, 0.08, 0.5, 0.95);
    return (x, y, r, th) => {
      const n = A.sample(x * 0.9 + seed, y * 0.9 + seed);
      const line = cracks(r, th, 0.011);
      toward(0.86, 0.9, 0.9, line * 0.9);
      for (let k = 0; k < 3; k++) {
        const rr = 0.24 + k * 0.2 + (A.sample((th / TAU) * 4 + seed + k, k * 0.37) - 0.5) * 0.1;
        const arc = (1 - smooth(0.004, 0.012, Math.abs(r - rr))) * smooth(0.45, 0.6, B.sample((th / TAU) * 5 + k * 0.3, seed));
        toward(0.82, 0.86, 0.86, arc * 0.7);
      }
      toward(0.76, 0.8, 0.8, (1 - smooth(0.1, 0.24, r)) * (0.5 + 0.5 * n));
      toward(0.22, 0.24, 0.25, 1 - smooth(0.05, 0.08, r));
    };
  };

  paint(0, crater(0.11, 0.5, 0.66, 0.16, 4));
  paint(1, crater(0.57, 0.44, 0.64, 0.18, 3));
  paint(2, crater(0.31, 0.62, 0.76, 0.14, 6));
  paint(3, crater(0.83, 0.56, 0.74, 0.15, 5));
  paint(4, dent(0.2));
  paint(5, dent(0.7));
  paint(6, tear(0.15));
  paint(7, tear(0.62));
  paint(8, fracture(0.25));
  paint(9, fracture(0.75));
  // Loose ground: a soft dark divot with a paler rim of thrown earth.
  paint(10, (x, y, r, th) => {
    const n = B.sample(x * 1.2 + 0.4, y * 1.2 + 0.1);
    const rim = 0.42 + 0.14 * A.sample((th / TAU) * 3, 0.6);
    grey(0.5 + 0.07 * (1 - smooth(rim, rim + 0.3, r)) * smooth(rim - 0.12, rim, r));
    toward(0.3, 0.29, 0.27, (1 - smooth(rim * 0.35, rim, r)) * (0.7 + 0.5 * (n - 0.5)));
  });
  // Cloth, sandbag, rubber: a small dark hole with a frayed edge.
  paint(11, (x, y, r, th) => {
    const fray = 0.2 + 0.12 * B.sample((th / TAU) * 6, 0.2);
    toward(0.36, 0.35, 0.33, (1 - smooth(fray * 0.6, fray, r)) * 0.8);
    toward(0.08, 0.08, 0.08, 1 - smooth(0.07, 0.12, r));
  });
  // Blast scorch: soot thrown out in streaks, ash at the seat of the charge.
  const scorch = (seed) => (x, y, r, th) => {
    const ray = A.sample((th / TAU) * 5 + seed, seed) * 0.34 + (B.sample((th / TAU) * 17 + seed, r * 0.25) - 0.5) * 0.24;
    const reach = 0.58 + ray;
    const soot = Math.pow(1 - smooth(0, reach, r), 0.85);
    const speck = B.sample(x * 2.4 + seed, y * 2.4);
    toward(0.085, 0.07, 0.06, soot * (0.82 + 0.3 * (speck - 0.5)));
    toward(0.34, 0.33, 0.32, (1 - smooth(0.05, 0.2, r)) * smooth(0.5, 0.75, speck) * 0.5);
  };
  paint(12, scorch(0.2));
  paint(13, scorch(0.66));
  // Fragment pock: a shallow chip with no bore.
  const pock = (seed) => (x, y, r, th) => {
    const edge = 0.3 + 0.2 * A.sample((th / TAU) * 2 + seed, seed);
    const inside = 1 - smooth(edge - 0.08, edge, r);
    const up = y / (r + 1e-3);
    toward(0.66, 0.65, 0.63, inside * 0.9);
    scale(1 - inside * 0.25 * clamp01(up * 0.8 + 0.3) * smooth(edge - 0.2, edge, r));
    toward(0.2, 0.2, 0.19, 1 - smooth(0.04, 0.1, r));
  };
  paint(14, pock(0.3));
  paint(15, pock(0.8));

  return { data, size, jobs };
}
