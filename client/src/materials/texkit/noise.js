// Periodic noise kernels. Every function fills the rows [y0, y1) of a square
// field of side S and wraps at the edges, so the result tiles by construction.
// They are plain functions with tight loops; the toolkit slices them in bands.

import { hash2i } from './rng.js';

const TWO_PI = Math.PI * 2;
/** Gradient noise peaks near 0.707; this brings one octave to about -1..1. */
const GRAD_SCALE = 1.4142;

/** @type {Map<string, {start: Int32Array, tx: Float32Array, ux: Float32Array}>} */
const columnCache = new Map();

/** Per-column fraction and fade weight, and the first column of every lattice cell, for `f` cells across S texels. */
function columnTable(S, f) {
  const key = `${S}:${f}`;
  let tab = columnCache.get(key);
  if (tab) return tab;
  if (columnCache.size > 48) columnCache.clear();
  const start = new Int32Array(f + 1);
  const tx = new Float32Array(S);
  const ux = new Float32Array(S);
  let cell = -1;
  for (let x = 0; x < S; x++) {
    const g = ((x + 0.5) * f) / S;
    const c = Math.floor(g);
    const t = g - c;
    while (cell < c) start[++cell] = x;
    tx[x] = t;
    ux[x] = t * t * t * (t * (t * 6 - 15) + 10);
  }
  while (cell < f) start[++cell] = S;
  tab = { start, tx, ux };
  columnCache.set(key, tab);
  return tab;
}

/**
 * Unit gradients of an fx × fy periodic lattice. Build it once per octave and
 * pass it to every gradientBand call of that octave.
 * @returns {Float32Array}
 */
export function makeLattice(fx, fy, seed) {
  const data = new Float32Array(fx * fy * 2);
  for (let j = 0, o = 0; j < fy; j++) {
    for (let i = 0; i < fx; i++, o += 2) {
      const a = (hash2i(i, j, seed) / 4294967296) * TWO_PI;
      data[o] = Math.cos(a) * GRAD_SCALE;
      data[o + 1] = Math.sin(a) * GRAD_SCALE;
    }
  }
  return data;
}

/**
 * One octave of periodic gradient noise, accumulated into dst:
 * `dst += amp * n` (mode 0), `dst += amp * |n|` (mode 1), `dst += amp * (1 - |n|)^2` (mode 2, ridges).
 * fx / fy are integer cell counts across the texture (different values stretch the noise);
 * g is makeLattice(fx, fy, seed).
 */
export function gradientBand(dst, S, fx, fy, g, amp, mode, y0, y1) {
  const { start, tx, ux } = columnTable(S, fx);
  for (let y = y0; y < y1; y++) {
    const gy = ((y + 0.5) * fy) / S;
    const jf = Math.floor(gy);
    const ty = gy - jf;
    const j0 = jf % fy;
    const j1 = j0 + 1 === fy ? 0 : j0 + 1;
    const v = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
    const r0 = j0 * fx * 2;
    const r1 = j1 * fx * 2;
    const row = y * S;
    for (let c = 0; c < fx; c++) {
      const c1 = c + 1 === fx ? 0 : c + 1;
      const a = r0 + c * 2;
      const b = r1 + c * 2;
      const d = r0 + c1 * 2;
      const e = r1 + c1 * 2;
      // Along x the noise is a blend of two straight lines: fold everything else into them.
      const la = (g[a] + v * (g[b] - g[a])) * amp;
      const lb = (g[a + 1] * ty + v * (g[b + 1] * (ty - 1) - g[a + 1] * ty)) * amp;
      const ra = (g[d] + v * (g[e] - g[d])) * amp;
      const rb = (g[d + 1] * ty + v * (g[e + 1] * (ty - 1) - g[d + 1] * ty)) * amp - ra;
      const da = ra - la;
      const db = rb - lb;
      const end = row + start[c + 1];
      let p = row + start[c];
      let x = start[c];
      if (mode === 0) {
        for (; p < end; p++, x++) {
          const t = tx[x];
          dst[p] += t * la + lb + ux[x] * (t * da + db);
        }
      } else if (mode === 1) {
        for (; p < end; p++, x++) {
          const t = tx[x];
          const n = t * la + lb + ux[x] * (t * da + db);
          dst[p] += n < 0 ? -n : n;
        }
      } else {
        const sign = amp < 0 ? -1 : 1;
        const peak = amp * sign;
        for (; p < end; p++, x++) {
          const t = tx[x];
          const n = (t * la + lb + ux[x] * (t * da + db)) * sign;
          const r = peak - (n < 0 ? -n : n);
          dst[p] += (r * r * sign) / (peak || 1);
        }
      }
    }
  }
}

/** Per-texel hash noise: `dst = (add ? dst : 0) + amp * uniform[0, 1)`. */
export function whiteBand(dst, S, seed, amp, add, y0, y1) {
  const k = amp / 4294967296;
  for (let y = y0; y < y1; y++) {
    const row = y * S;
    const hy = Math.imul(y, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
    for (let x = 0; x < S; x++) {
      let h = Math.imul(x, 0x27d4eb2d) ^ hy;
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
      h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
      const n = ((h ^ (h >>> 15)) >>> 0) * k;
      dst[row + x] = add ? dst[row + x] + n : n;
    }
  }
}

/**
 * Feature points of a periodic jittered grid for worleyBand: one point per
 * cell, kept inside the middle half of its cell (so the nearest point of any
 * texel is always among four cells, which makes the kernel twice as fast).
 * @returns {{ox: Float32Array, oy: Float32Array, rnd: Float32Array}}
 */
export function worleyPoints(cx, cy, seed, jitter) {
  const n = cx * cy;
  const ox = new Float32Array(n);
  const oy = new Float32Array(n);
  const rnd = new Float32Array(n);
  const j = Math.max(0, Math.min(1, jitter)) * 0.5;
  for (let cyi = 0, o = 0; cyi < cy; cyi++) {
    for (let cxi = 0; cxi < cx; cxi++, o++) {
      ox[o] = 0.5 + (hash2i(cxi, cyi, seed) / 4294967296 - 0.5) * j;
      oy[o] = 0.5 + (hash2i(cxi, cyi, seed + 7919) / 4294967296 - 0.5) * j;
      rnd[o] = hash2i(cxi, cyi, seed + 104729) / 4294967296;
    }
  }
  return { ox, oy, rnd };
}

/** First column of every half cell: start[h] is the first x with (x + 0.5) * cells / S >= h / 2. */
function halfCellStarts(S, cells) {
  const start = new Int32Array(cells * 2 + 1);
  let h = -1;
  for (let x = 0; x < S; x++) {
    const g = Math.floor(((x + 0.5) * cells * 2) / S);
    while (h < g) start[++h] = x;
  }
  while (h < cells * 2) start[++h] = S;
  return start;
}

/**
 * Cellular noise. Writes, where the output field is given:
 * f1 = distance to the nearest point in cell units (0 at the point, about 0.7 at a corner),
 * edge = distance to the second nearest minus f1 (0 on the border between two cells),
 * id = a random 0..1 value that is constant over each cell.
 */
export function worleyBand(f1, edge, id, S, cx, cy, pts, y0, y1) {
  const { ox, oy, rnd } = pts;
  const start = pts.start || (pts.start = halfCellStarts(S, cx));
  const kx = cx / S;
  const simple = !edge && !id;
  for (let y = y0; y < y1; y++) {
    const gy = ((y + 0.5) * cy) / S;
    const j = Math.floor(gy);
    const jn = gy - j < 0.5 ? j - 1 : j + 1;
    const jw = (j % cy) * cx;
    const jnw = (((jn % cy) + cy) % cy) * cx;
    const row = y * S;
    for (let h = 0; h < cx * 2; h++) {
      const i = h >> 1;
      const near = h & 1 ? i + 1 : i - 1;
      const nw = near < 0 ? near + cx : near >= cx ? near - cx : near;
      const a = jw + i;
      const b = jw + nw;
      const c = jnw + i;
      const d = jnw + nw;
      // Point positions in cell units, unwrapped, so plain differences are distances.
      const ax = ox[a] + i;
      const bx = ox[b] + near;
      const cxp = ox[c] + i;
      const dxp = ox[d] + near;
      let t = oy[a] + j - gy;
      const ay2 = t * t;
      t = oy[b] + j - gy;
      const by2 = t * t;
      t = oy[c] + jn - gy;
      const cy2 = t * t;
      t = oy[d] + jn - gy;
      const dy2 = t * t;
      const end = start[h + 1];
      for (let x = start[h]; x < end; x++) {
        const gx = (x + 0.5) * kx;
        let u = ax - gx;
        const q0 = u * u + ay2;
        u = bx - gx;
        const q1 = u * u + by2;
        u = cxp - gx;
        const q2 = u * u + cy2;
        u = dxp - gx;
        const q3 = u * u + dy2;
        const lo01 = q0 < q1 ? q0 : q1;
        const lo23 = q2 < q3 ? q2 : q3;
        const best = lo01 < lo23 ? lo01 : lo23;
        const p = row + x;
        if (simple) {
          f1[p] = Math.sqrt(best);
          continue;
        }
        const hi01 = q0 < q1 ? q1 : q0;
        const hi23 = q2 < q3 ? q3 : q2;
        const mid = lo01 < lo23 ? lo23 : lo01;
        const hi = hi01 < hi23 ? hi01 : hi23;
        const second = mid < hi ? mid : hi;
        const dist = Math.sqrt(best);
        if (f1) f1[p] = dist;
        if (edge) edge[p] = Math.sqrt(second) - dist;
        if (id) id[p] = rnd[best === q0 ? a : best === q1 ? b : best === q2 ? c : d];
      }
    }
  }
}
