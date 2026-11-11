// The procedural sprite atlas every particle is drawn from: one RGBA8 image,
// painted per pixel at init. No three.js here (the batch wraps it in a
// texture), so the painters can be checked under Node.
//
// Channels: R = shade (self-shadow detail of lit sprites), G = core (the hot
// centre of emissive sprites), B = unused, A = coverage.
// Layout at 1024 px: three rows of four 256 px cells (smoke, fire, muzzle
// shapes, the dense body of a smoke-grenade cloud), then two rows of eight
// 128 px cells (streaks, debris, glows).
// Every cell fades to zero coverage at its border, so mip levels never bleed
// one sprite into the next.

import { mulberry32 } from '../../../shared/math.js';
import { createNoiseField, smooth, clamp01 } from './noise.js';

export const CELL = Object.freeze({
  SMOKE0: 0, SMOKE1: 1, SMOKE2: 2, WISP0: 3,
  WISP1: 4, FIRE0: 5, FIRE1: 6, STAR0: 7,
  STAR1: 8, STAR2: 9, JET0: 10, DENSE: 11,
  GLOW: 12, SPARK: 13, TRACER: 14, CHIP0: 15, CHIP1: 16, CHIP2: 17, SPLINTER0: 18, SPLINTER1: 19,
  SHARD0: 20, SHARD1: 21, SPRAY0: 22, SPRAY1: 23, DOT: 24, SHIMMER: 25, TONGUE: 26, FLARE: 27,
});
export const CELL_COUNT = 28;
/** The DENSE cell is fully opaque inside this fraction of its radius (smoke.js builds its cover on it). */
export const DENSE_SOLID = 0.64;
const BIG_CELLS = 12;
const TAU = Math.PI * 2;

/** Pixel rectangle of a cell on a 1024 px atlas. */
function cellRect(index) {
  if (index < BIG_CELLS) return { x: (index % 4) * 256, y: Math.floor(index / 4) * 256, w: 256, h: 256 };
  const i = index - BIG_CELLS;
  return { x: (i % 8) * 128, y: 768 + Math.floor(i / 8) * 128, w: 128, h: 128 };
}

function wrapAngle(a) {
  let d = a % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return d;
}

/**
 * @param {number} [size] atlas edge in pixels (512 or 1024)
 * @param {boolean} [defer] do not paint yet: return the painting as `jobs` (one per cell) for the
 *   caller to run in slices, so a 1024 px atlas does not stall the boot for half a second
 * @returns {{data: Uint8Array, size: number, cells: Float32Array, jobs: Array<() => void>}}
 *   cells = [u0, v0, du, dv] per cell, half a texel inset (valid at once, painted or not)
 */
export function createSpriteAtlas(size = 1024, defer = false) {
  const data = new Uint8Array(size * size * 4);
  const cells = new Float32Array(CELL_COUNT * 4);
  /** @type {Array<() => void>} */
  const jobs = [];
  const A = createNoiseField(0x51a7e, 256);
  const B = createNoiseField(0x0b17d, 256);
  const rng = mulberry32(0xfade5);
  const k = size / 1024;
  const out = [1, 0, 0, 0];

  function paint(index, fn) {
    const rect = cellRect(index);
    const x0 = Math.round(rect.x * k);
    const y0 = Math.round(rect.y * k);
    const w = Math.round(rect.w * k);
    const h = Math.round(rect.h * k);
    cells[index * 4] = (x0 + 0.5) / size;
    cells[index * 4 + 1] = (y0 + 0.5) / size;
    cells[index * 4 + 2] = (w - 1) / size;
    cells[index * 4 + 3] = (h - 1) / size;
    const job = () => {
      for (let py = 0; py < h; py++) {
        const y = ((py + 0.5) / h) * 2 - 1;
        for (let px = 0; px < w; px++) {
          const x = ((px + 0.5) / w) * 2 - 1;
          out[0] = 1;
          out[1] = 0;
          out[2] = 0;
          out[3] = 0;
          fn(x, y, out);
          const edge = 1 - smooth(0.9, 0.99, Math.max(Math.abs(x), Math.abs(y)));
          const o = ((y0 + py) * size + x0 + px) * 4;
          data[o] = clamp01(out[0]) * 255;
          data[o + 1] = clamp01(out[1]) * 255;
          data[o + 2] = clamp01(out[2]) * 255;
          data[o + 3] = clamp01(out[3] * edge) * 255;
        }
      }
    };
    if (defer) jobs.push(job);
    else job();
  }

  /** Billowing puff: a warped disc with cauliflower lobes and creases in the shade channel. */
  const smoke = (ox, oy, lobes) => (x, y, o) => {
    const r = Math.hypot(x, y);
    const u = x * 0.5 + 0.5 + ox;
    const v = y * 0.5 + 0.5 + oy;
    const wx = x + (A.sample(u * 0.55, v * 0.55) - 0.5) * lobes;
    const wy = y + (A.sample(u * 0.55 + 0.41, v * 0.55 + 0.73) - 0.5) * lobes;
    const billow = A.sample(u * 1.1 + 0.2, v * 1.1 + 0.6);
    const fine = B.sample(u * 2.3, v * 2.3);
    let d = 1 - smooth(0.26, 0.9, Math.hypot(wx, wy) + (billow - 0.5) * 0.5 + (fine - 0.5) * 0.14);
    d *= 1 - smooth(0.78, 0.97, r);
    // Soft mottling only: any line in the shade reads as a crack once puffs overlap.
    o[0] = 0.5 + 0.34 * billow + 0.16 * B.sample(u * 1.5 + 0.3, v * 1.5);
    o[1] = d * d * (0.5 + 0.5 * fine);
    o[3] = d;
  };

  /** Thin, torn dust: softer falloff with holes in it. */
  const wisp = (ox, oy) => (x, y, o) => {
    const r = Math.hypot(x, y);
    const u = x * 0.5 + 0.5 + ox;
    const v = y * 0.5 + 0.5 + oy;
    const wx = x + (A.sample(u * 0.7, v * 0.7) - 0.5) * 0.9;
    const wy = y + (A.sample(u * 0.7 + 0.3, v * 0.7 + 0.55) - 0.5) * 0.9;
    const patch = B.sample(u * 0.9 + 0.1, v * 0.9 + 0.4);
    const fine = A.sample(u * 2.6, v * 2.6);
    let d = Math.pow(1 - smooth(0, 0.92, Math.hypot(wx, wy)), 1.35);
    d *= smooth(0.18, 0.62, patch) * (0.7 + 0.3 * fine) * (1 - smooth(0.74, 0.97, r));
    o[0] = 0.55 + 0.45 * fine;
    o[1] = d * d;
    o[3] = d;
  };

  /**
   * Body of a smoke-grenade cloud: solid out to DENSE_SOLID of the radius (the
   * cloud's cover is built on that), then a lumpy rim. The shade channel carries
   * the billows, so the solid part still reads as smoke.
   */
  const dense = (ox, oy) => (x, y, o) => {
    const r = Math.hypot(x, y);
    const u = x * 0.5 + 0.5 + ox;
    const v = y * 0.5 + 0.5 + oy;
    const lump = A.sample(u * 0.9 + 0.37, v * 0.9 + 0.11);
    const billow = A.sample(u * 1.1 + 0.2, v * 1.1 + 0.6);
    const fine = B.sample(u * 2.3, v * 2.3);
    const rim = 0.83 + (lump - 0.5) * 0.14 + (fine - 0.5) * 0.04;
    const d = (1 - smooth(rim - 0.1, rim + 0.09, r)) * (1 - smooth(0.9, 0.985, r));
    o[0] = 0.52 + 0.3 * billow + 0.18 * smooth(0.25, 0.75, B.sample(u * 1.7 + 0.3, v * 1.7));
    o[1] = d * d;
    o[3] = d;
  };

  /** Rolling flame: high-contrast ridges with a hot core. */
  const fire = (ox, oy) => (x, y, o) => {
    const r = Math.hypot(x, y);
    const u = x * 0.5 + 0.5 + ox;
    const v = y * 0.5 + 0.5 + oy;
    const wx = x + (A.sample(u * 0.6, v * 0.6) - 0.5) * 0.8;
    const wy = y + (A.sample(u * 0.6 + 0.47, v * 0.6 + 0.13) - 0.5) * 0.8;
    const billow = A.sample(u * 1.3 + 0.5, v * 1.3 + 0.2);
    const ridge = 1 - Math.abs(2 * B.sample(u * 1.9, v * 1.9 + 0.3) - 1);
    let d = 1 - smooth(0.2, 0.86, Math.hypot(wx, wy) + (billow - 0.5) * 0.6);
    d *= 1 - smooth(0.76, 0.97, r);
    o[0] = 0.45 + 0.55 * billow;
    o[1] = smooth(0.3, 0.95, d * (0.55 + 0.7 * billow)) * (0.6 + 0.4 * ridge);
    o[3] = d * (0.5 + 0.5 * smooth(0.15, 0.75, ridge));
  };

  /** Muzzle flash seen down the barrel: a ragged ball of gas with a few long tongues. */
  const star = (seed) => {
    const count = 4 + Math.floor(rng() * 3);
    const spikes = [];
    for (let i = 0; i < count; i++) {
      spikes.push({ ang: ((i + rng() * 0.7) / count) * TAU, len: 0.5 + rng() * 0.48, w: 0.1 + rng() * 0.16 });
    }
    return (x, y, o) => {
      const r = Math.hypot(x, y);
      const th = Math.atan2(y, x);
      let reach = 0.27;
      for (const s of spikes) {
        const d = wrapAngle(th - s.ang);
        reach = Math.max(reach, 0.27 + (s.len - 0.27) * Math.exp(-(d * d) / (s.w * s.w)));
      }
      reach *= 0.74 + 0.5 * A.sample((th / TAU) * 3 + seed, r * 0.7 + seed * 1.7);
      o[3] = 1 - smooth(reach * 0.3, reach, r);
      o[1] = 1 - smooth(0, reach * 0.6, r);
    };
  };

  /** Muzzle flash seen from the side: base at y = -1, tongue toward +1 (brake ports are extra, smaller jets). */
  const jet = (seed) => (x, y, o) => {
    const t = (y + 1) / 2;
    let w = 0.36 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.5)), 0.85) * (1 - 0.4 * t);
    w *= 0.72 + 0.56 * B.sample(x * 0.9 + seed, t * 1.6 + seed * 0.5);
    const wob = (A.sample(seed, t * 0.8 + seed) - 0.5) * 0.3 * t;
    const ax = Math.abs(x - wob);
    o[3] = (1 - smooth(w * 0.3, w, ax)) * smooth(0, 0.05, t) * (1 - smooth(0.8, 1, t));
    o[1] = (1 - smooth(0, w * 0.5, ax)) * (1 - smooth(0.25, 0.85, t));
  };

  /** A lick of flame: wide at the base (y = -1), torn into a point at the top, hottest low down. */
  const tongue = (seed) => (x, y, o) => {
    const t = (y + 1) / 2;
    const sway = (A.sample(seed, t * 0.9 + seed) - 0.5) * 0.5 * t;
    const tear = B.sample(x * 1.3 + seed, t * 2.2 + seed);
    const w = (0.5 * Math.pow(1 - t, 0.75) + 0.05) * (0.62 + 0.76 * tear) * smooth(0, 0.12, t);
    const ax = Math.abs(x - sway);
    o[3] = (1 - smooth(w * 0.25, w, ax)) * (1 - smooth(0.82, 0.98, t));
    o[1] = (1 - smooth(0, w * 0.75, ax)) * (1 - smooth(0.1, 0.8, t)) * (0.7 + 0.3 * tear);
    o[0] = 0.5 + 0.5 * tear;
  };

  /** Angular rock chip: a random convex polygon with flat facets. */
  const chip = (seed) => {
    const n = 5 + Math.floor(rng() * 3);
    const planes = [];
    for (let i = 0; i < n; i++) {
      const ang = ((i + (rng() - 0.5) * 0.7) / n) * TAU;
      planes.push({ c: Math.cos(ang), s: Math.sin(ang), h: 0.34 + rng() * 0.3, f: 0.5 + rng() * 0.5 });
    }
    return (x, y, o) => {
      let d = -1;
      let facet = 1;
      for (const p of planes) {
        const e = x * p.c + y * p.s - p.h;
        if (e > d) {
          d = e;
          facet = p.f;
        }
      }
      o[3] = 1 - smooth(-0.05, 0.05, d);
      o[0] = facet * (0.8 + 0.2 * B.sample(x * 0.8 + seed, y * 0.8));
    };
  };

  /** Wood sliver along y with a torn edge and grain. */
  const splinter = (seed) => (x, y, o) => {
    const ay = Math.abs(y);
    const bend = (A.sample(y * 0.25 + seed, 0.5) - 0.5) * 0.22;
    const w = 0.17 * Math.pow(Math.max(0, 1 - Math.pow(ay, 1.4)), 0.8) + (B.sample(y * 1.9 + seed, seed) - 0.5) * 0.09;
    o[3] = (1 - smooth(w - 0.035, w + 0.035, Math.abs(x - bend))) * (1 - smooth(0.86, 0.95, ay));
    o[0] = 0.55 + 0.45 * B.sample(x * 2.5 + seed, y * 0.2);
  };

  /** Glass fragment: a translucent triangle with bright edges. */
  const shard = () => {
    const base = rng() * TAU;
    const planes = [];
    for (let i = 0; i < 3; i++) {
      const ang = base + (i + (rng() - 0.5) * 0.5) * (TAU / 3);
      planes.push({ c: Math.cos(ang), s: Math.sin(ang), h: 0.2 + rng() * 0.28 });
    }
    return (x, y, o) => {
      let d = -1;
      for (const p of planes) d = Math.max(d, x * p.c + y * p.s - p.h);
      const inside = 1 - smooth(-0.03, 0.03, d);
      const rim = smooth(-0.16, -0.02, d);
      o[3] = inside * (0.45 + 0.55 * rim);
      o[1] = inside * rim;
      o[0] = 0.75 + 0.25 * rim;
    };
  };

  /** Atomised spray: a soft core of mist that breaks up into fine specks toward the rim. */
  const spray = (seed, specks) => {
    const dots = [];
    for (let i = 0; i < specks; i++) {
      const rad = 0.12 + Math.pow(rng(), 0.7) * 0.72;
      const ang = rng() * TAU;
      dots.push({ x: Math.cos(ang) * rad, y: Math.sin(ang) * rad, r: 0.012 + rng() * rng() * 0.05 });
    }
    return (x, y, o) => {
      const r = Math.hypot(x, y);
      const u = x * 0.5 + 0.5 + seed;
      const v = y * 0.5 + 0.5 + seed * 1.7;
      const patch = A.sample(u * 1.3, v * 1.3);
      const fine = B.sample(u * 3.1, v * 3.1);
      let d = Math.pow(1 - smooth(0, 0.8, r + (patch - 0.5) * 0.5), 1.5) * (0.35 + 0.65 * smooth(0.25, 0.7, fine));
      for (const s of dots) {
        const dx = x - s.x;
        const dy = y - s.y;
        const q = (dx * dx + dy * dy) / (s.r * s.r);
        if (q < 4) d = Math.max(d, Math.exp(-q * 1.6) * 0.95);
      }
      o[3] = d * (1 - smooth(0.82, 0.97, r));
      o[0] = 0.55 + 0.45 * fine;
    };
  };

  paint(CELL.SMOKE0, smoke(0.13, 0.71, 0.7));
  paint(CELL.SMOKE1, smoke(0.57, 0.29, 0.8));
  paint(CELL.SMOKE2, smoke(0.83, 0.92, 0.6));
  paint(CELL.WISP0, wisp(0.21, 0.37));
  paint(CELL.WISP1, wisp(0.68, 0.84));
  paint(CELL.FIRE0, fire(0.33, 0.12));
  paint(CELL.FIRE1, fire(0.77, 0.58));
  paint(CELL.STAR0, star(0.11));
  paint(CELL.STAR1, star(0.47));
  paint(CELL.STAR2, star(0.83));
  paint(CELL.JET0, jet(0.23));
  paint(CELL.DENSE, dense(0.44, 0.19));

  const E5 = Math.exp(-5);
  paint(CELL.GLOW, (x, y, o) => {
    const r2 = x * x + y * y;
    o[3] = Math.max(0, (Math.exp(-5 * r2) - E5) / (1 - E5));
    o[1] = Math.exp(-22 * r2);
  });
  // A spark is drawn stretched along its flight: white-hot at the head (y = +1), a cooling tail behind.
  paint(CELL.SPARK, (x, y, o) => {
    const t = (y + 1) / 2;
    const along = Math.pow(t, 1.3) * (1 - smooth(0.9, 0.995, t));
    o[3] = Math.exp(-(x * x) / 0.085) * along;
    o[1] = Math.exp(-(x * x) / 0.016) * t * t * t;
  });
  paint(CELL.TRACER, (x, y, o) => {
    const t = (y + 1) / 2;
    o[3] = Math.exp(-(x * x) / 0.1) * Math.pow(t, 1.6) * (1 - smooth(0.88, 0.99, t));
    o[1] = Math.exp(-(x * x) / 0.014) * t * t * t;
  });
  paint(CELL.CHIP0, chip(0.1));
  paint(CELL.CHIP1, chip(0.4));
  paint(CELL.CHIP2, chip(0.7));
  paint(CELL.SPLINTER0, splinter(0.2));
  paint(CELL.SPLINTER1, splinter(0.65));
  paint(CELL.SHARD0, shard());
  paint(CELL.SHARD1, shard());
  paint(CELL.SPRAY0, spray(0.3, 46));
  paint(CELL.SPRAY1, spray(0.8, 30));
  paint(CELL.DOT, (x, y, o) => {
    const r = Math.hypot(x, y);
    o[3] = 1 - smooth(0.5, 0.82, r);
    o[1] = 1 - smooth(0, 0.55, r);
    o[0] = 0.7 + 0.3 * (1 - r);
  });
  paint(CELL.SHIMMER, (x, y, o) => {
    const r = Math.hypot(x, y);
    const band = 0.5 + 0.5 * Math.sin(y * 13 + (A.sample(x * 0.4 + 0.3, y * 0.4) - 0.5) * 10);
    o[3] = (1 - smooth(0.25, 0.92, r)) * band * band;
    o[0] = 1;
  });
  paint(CELL.TONGUE, tongue(0.37));
  paint(CELL.FLARE, (x, y, o) => {
    const r2 = x * x + y * y;
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    const h = Math.exp(-(y * y) / 0.0016) * Math.pow(1 - ax, 1.6);
    const v = Math.exp(-(x * x) / 0.0016) * Math.pow(1 - ay, 1.6) * 0.7;
    const d1 = Math.exp(-((x - y) * (x - y)) / 0.003) * Math.pow(Math.max(0, 1 - Math.sqrt(r2) * 1.5), 2) * 0.4;
    const d2 = Math.exp(-((x + y) * (x + y)) / 0.003) * Math.pow(Math.max(0, 1 - Math.sqrt(r2) * 1.5), 2) * 0.4;
    o[3] = Math.max(h, v, d1, d2, Math.exp(-28 * r2));
    o[1] = Math.exp(-70 * r2);
  });

  return { data, size, cells, jobs };
}
