// The procedural texture toolkit handed to every surface generator as `tk`.
//
// Model: a generator works on square Float32 "fields" of side tk.size (a power
// of two), row 0 at the bottom (v = 0), everything wrapping at the edges so the
// result tiles by construction. Operators that touch every texel are SLICED:
// they are called with `yield*` and hand control back between row bands, which
// is what lets warmup() generate textures without ever blocking a frame for
// long. Sparse drawing and maths helpers are plain calls.
//
//   const h = tk.field();
//   yield* tk.fbm(h, { freq: 4, octaves: 5, seed: 1 });     // sliced: yield*
//   tk.disc(h, x, y, 3, -0.4);                              // plain
//
// Calling a sliced operator without `yield*` would silently do nothing, so the
// job runner throws a clear error when it sees one (see `assertStarted`).
// The authoring guide with a worked example is surfaces/README-FORMAT.js.

import { hashString, hash2, makeRng } from './rng.js';
import { gradientBand, makeLattice, whiteBand, worleyBand, worleyPoints } from './noise.js';
import { boxBlurH, boxBlurV, sampleField, warpBand, streakRows, levelsBand, fieldStats, tilesBand, smoothstep } from './ops.js';
import { BLEND, disc, ellipse, line, crack } from './draw.js';
import { canvasAvailable, createCanvas, drawWrapped, canvasToField, fieldToImageData } from './canvas.js';

/** Sine table for per-texel loops: Math.sin is five times slower than a lookup. */
const WAVE_SIZE = 4096;
const WAVE_SCALE = WAVE_SIZE / (Math.PI * 2);
const WAVE = new Float32Array(WAVE_SIZE);
for (let i = 0; i < WAVE_SIZE; i++) WAVE[i] = Math.sin((i + 0.5) / WAVE_SCALE);

/** Work per band is sized for about this many nanoseconds, so a band is ~2 ms on a desktop CPU. */
const BAND_BUDGET_NS = 2.2e6;

/**
 * Recycles the large scratch arrays of texture generation between surfaces.
 * @returns {{acquire: (n: number) => Float32Array, release: (f: Float32Array) => void, clear: () => void, bytes: () => number}}
 */
export function createFieldPool() {
  /** @type {Map<number, Float32Array[]>} */
  const free = new Map();
  let held = 0;
  return {
    acquire(n) {
      const list = free.get(n);
      if (list && list.length) {
        held -= n * 4;
        return list.pop();
      }
      return new Float32Array(n);
    },
    release(f) {
      let list = free.get(f.length);
      if (!list) free.set(f.length, (list = []));
      list.push(f);
      held += f.length * 4;
    },
    clear() {
      free.clear();
      held = 0;
    },
    bytes: () => held,
  };
}

/**
 * @param {{size: number, tile: number, seed: number | string, pool?: ReturnType<typeof createFieldPool>}} cfg
 *   size = texels per side, tile = metres covered by one repeat, seed = any number or string
 */
export function createToolkit(cfg) {
  const S = cfg.size;
  if (S < 8 || (S & (S - 1)) !== 0) throw new Error(`texkit: size must be a power of two, got ${S}`);
  const N = S * S;
  const seed = typeof cfg.seed === 'string' ? hashString(cfg.seed) : cfg.seed >>> 0;
  const pool = cfg.pool || createFieldPool();
  /** @type {Float32Array[]} */
  const owned = [];
  /** @type {Set<{name: string}>} sliced operators created but not yet iterated */
  const pending = new Set();
  const colScratch = new Float32Array(S);

  const field = (fill = 0) => {
    const f = pool.acquire(N);
    f.fill(fill);
    owned.push(f);
    return f;
  };

  /** Rows per band for an operator costing about `weight` nanoseconds per texel. */
  const bandRows = (weight) => Math.max(8, Math.min(S, Math.round(BAND_BUDGET_NS / (S * Math.max(weight, 0.5)))));

  /** Run fn(y0, y1) over the whole field in bands, yielding between them. */
  function* runBands(fn, weight) {
    const rows = bandRows(weight);
    for (let y = 0; y < S; y += rows) {
      fn(y, Math.min(S, y + rows));
      yield;
    }
  }

  /** Wrap a generator function so a call that is never iterated can be detected. */
  const sliced = (name, genFn) => (...args) => {
    const token = { name };
    pending.add(token);
    const it = genFn(...args);
    return {
      [Symbol.iterator]() {
        pending.delete(token);
        return it;
      },
    };
  };

  const octaveList = (o) => {
    const freq = o.freq ?? 4;
    const freqY = o.freqY ?? freq;
    const lac = Math.max(2, Math.round(o.lacunarity ?? 2));
    const gain = o.gain ?? 0.5;
    const list = [];
    let fx = freq;
    let fy = freqY;
    let a = 1;
    let total = 0;
    for (let i = 0; i < (o.octaves ?? 4); i++) {
      // Cells under four texels resolve nothing useful (use tk.white for per-texel grain).
      if (fx > S / 4 || fy > S / 4) break;
      list.push({ fx, fy, a, g: makeLattice(fx, fy, seed + (o.seed ?? 0) * 7919 + i * 131) });
      total += a;
      fx *= lac;
      fy *= lac;
      a *= gain;
    }
    for (const oct of list) oct.a /= total || 1;
    return list;
  };

  const tk = {
    /** Texels per side of this run. */
    size: S,
    /** Metres covered by one repeat, and by one texel. */
    tile: cfg.tile,
    texel: cfg.tile / S,
    seed,
    BLEND,

    // ---- memory -------------------------------------------------------
    /** A pooled scratch field filled with `fill`. Freed automatically when the job ends. */
    field,
    /** A pooled scratch array of any length, NOT cleared (for reduced-size work). */
    scratch: (length) => {
      const f = pool.acquire(length);
      owned.push(f);
      return f;
    },
    /** The RGBA8 buffer for the albedo (row 0 at the bottom). It becomes the texture: not pooled. */
    rgba: () => new Uint8ClampedArray(N * 4),

    // ---- helpers (plain calls) ----------------------------------------
    /** Metres to texels. */
    px: (metres) => (metres * S) / cfg.tile,
    /** A random stream that depends on the surface seed and `salt`. */
    rng: (salt = 0) => makeRng(seed ^ Math.imul(salt + 1, 0x9e3779b1)),
    /** Lattice hash 0..1. */
    hash: (x, y, salt = 0) => hash2(x, y, seed + salt),
    clamp: (x, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x),
    lerp: (a, b, t) => a + (b - a) * t,
    smoothstep,
    /** Fast sine of an angle in radians (table lookup, accurate to about 0.001): for per-texel loops. */
    wave: (radians) => WAVE[(radians * WAVE_SCALE) & (WAVE_SIZE - 1)],
    /** 0xRRGGBB to [r, g, b] in 0..255 (sRGB, what the albedo buffer stores). */
    rgb: (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255],
    sample: (f, x, y) => sampleField(f, S, x, y),
    stats: fieldStats,
    disc: (f, x, y, r, value, mode, soft) => disc(f, S, x, y, r, value, mode, soft),
    ellipse: (f, x, y, rx, ry, angle, value, mode, soft) => ellipse(f, S, x, y, rx, ry, angle, value, mode, soft),
    line: (f, ax, ay, bx, by, width, value, mode) => line(f, S, ax, ay, bx, by, width, value, mode),
    crack: (f, rng, opts) => crack(f, S, rng, opts),
    /** Canvas 2D bridge (browser only; check `available`). */
    canvas: {
      get available() {
        return canvasAvailable();
      },
      create: () => createCanvas(S),
      wrapped: (ctx, draw) => drawWrapped(ctx, S, draw),
      toField: canvasToField,
      toImageData: (f) => fieldToImageData(f, S),
    },

    // ---- sliced operators (call with yield*) --------------------------
    /**
     * Run your own per-texel loop in bands: `yield* tk.bands((y0, y1) => { ... })`.
     * `weight` is a rough cost in nanoseconds per texel (default 6) that sizes the bands.
     */
    bands: sliced('bands', function* (fn, weight = 6) {
      yield* runBands(fn, weight);
    }),

    /**
     * Fractal gradient noise. dst = (add ? dst : bias) + amp * fbm, where fbm is
     * about -1..1 (mode 'signed'), 0..1 ('billow': |n|) or 0..1 ('ridged').
     * freq / freqY = whole cells across the tile for the first octave (different
     * values stretch the noise: grain, streaks). Octaves finer than four texels per cell are dropped.
     * @param {Float32Array} dst
     * @param {{freq?: number, freqY?: number, octaves?: number, gain?: number, lacunarity?: number, seed?: number, amp?: number, bias?: number, add?: boolean, mode?: 'signed' | 'billow' | 'ridged'}} [o]
     */
    fbm: sliced('fbm', function* (dst, o = {}) {
      const list = octaveList(o);
      const amp = o.amp ?? 1;
      const mode = o.mode === 'billow' ? 1 : o.mode === 'ridged' ? 2 : 0;
      if (!o.add) dst.fill(o.bias ?? 0);
      yield* runBands((y0, y1) => {
        for (const oct of list) gradientBand(dst, S, oct.fx, oct.fy, oct.g, amp * oct.a, mode, y0, y1);
      }, 2.4 * list.length);
      return dst;
    }),

    /** Uniform per-texel noise: dst = (add ? dst : 0) + amp * [0, 1). */
    white: sliced('white', function* (dst, o = {}) {
      const s = seed + (o.seed ?? 0) * 7919;
      yield* runBands((y0, y1) => whiteBand(dst, S, s, o.amp ?? 1, !!o.add, y0, y1), 3);
      return dst;
    }),

    /**
     * Cellular noise on a jittered `cells` × `cellsY` grid. Give any of the output
     * fields: f1 (distance to the nearest point, cell units), edge (0 on cell borders,
     * growing inward), id (a random 0..1 constant per cell).
     * @param {{f1?: Float32Array, edge?: Float32Array, id?: Float32Array}} out
     * @param {{cells: number, cellsY?: number, jitter?: number, seed?: number}} o
     */
    worley: sliced('worley', function* (out, o) {
      const cx = o.cells;
      const cy = o.cellsY ?? cx;
      const pts = worleyPoints(cx, cy, seed + (o.seed ?? 0) * 7919, o.jitter ?? 1);
      yield* runBands((y0, y1) => worleyBand(out.f1 || null, out.edge || null, out.id || null, S, cx, cy, pts, y0, y1), out.edge || out.id ? 12 : 6);
      return out;
    }),

    /**
     * Box blur of `radius` texels, `iterations` times (2 is close to a gaussian).
     * dst may be the same field as src.
     */
    blur: sliced('blur', function* (dst, src, radius, iterations = 2) {
      const r = Math.max(1, Math.min(S / 2 - 1, Math.round(radius)));
      const tmp = field();
      let from = src;
      for (let i = 0; i < iterations; i++) {
        const a = from;
        yield* runBands((y0, y1) => boxBlurH(tmp, a, S, r, y0, y1), 2.5);
        yield* runBands((y0, y1) => boxBlurV(dst, tmp, S, r, colScratch, y0, y1), 2.5);
        from = dst;
      }
      return dst;
    }),

    /** dst = src - blur(src, radius): the fine detail of a field (edges positive, cavities negative). */
    highpass: sliced('highpass', function* (dst, src, radius) {
      const low = field();
      yield* tk.blur(low, src, radius, 2);
      yield* runBands((y0, y1) => {
        for (let p = y0 * S, end = y1 * S; p < end; p++) dst[p] = src[p] - low[p];
      }, 1.5);
      return dst;
    }),

    /** dst(x, y) = src(x + wx * amount, y + wy * amount); wx, wy are fields around 0 (either may be null). */
    warp: sliced('warp', function* (dst, src, wx, wy, amount) {
      if (dst === src) throw new Error('texkit: warp needs a separate destination field');
      yield* runBands((y0, y1) => warpBand(dst, src, S, wx, wy, amount, y0, y1), 9);
      return dst;
    }),

    /**
     * Smear a mask toward -y ("down" on a wall): rust streaks, drips, water stains.
     * `length` = how far a full-strength mark runs, in texels (to 5% of its value);
     * `variation` 0..1 makes neighbouring columns run to different lengths.
     */
    streak: sliced('streak', function* (dst, src, o = {}) {
      const length = o.length ?? S / 8;
      const variation = o.variation ?? 0.6;
      const decay = new Float32Array(S);
      for (let x = 0; x < S; x++) {
        const k = 1 - variation * hash2(x, 17, seed + (o.seed ?? 0));
        decay[x] = Math.pow(0.05, 1 / Math.max(2, length * k));
      }
      if (dst !== src) dst.set(src);
      const rows = bandRows(5);
      // One full sweep from the top, then again over the rows a streak can still reach across the wrap.
      const carry = Math.min(S, Math.ceil(length * 2));
      for (const last of [0, S - carry]) {
        for (let y = S - 1; y >= last; y -= rows) {
          streakRows(dst, S, decay, y, Math.max(last - 1, y - rows));
          yield;
        }
      }
      return dst;
    }),

    /** In place: clamp((f - inLo) / (inHi - inLo)) ^ gamma, mapped to outLo..outHi. */
    levels: sliced('levels', function* (f, inLo, inHi, outLo = 0, outHi = 1, gamma = 1) {
      yield* runBands((y0, y1) => levelsBand(f, S, inLo, inHi, outLo, outHi, gamma, y0, y1), gamma === 1 ? 2 : 12);
      return f;
    }),

    /**
     * Brick / plank / tile layout: `cols` × `rows` cells, odd rows shifted by
     * `stagger` cells (use an even `rows` with a stagger), or a per-row `shift`
     * array. Give any of: cell (integer cell index row * cols + col), u, v
     * (0..1 inside the cell), edge (texels to the nearest cell border).
     * @param {{cell?: Float32Array, u?: Float32Array, v?: Float32Array, edge?: Float32Array}} out
     * @param {{cols: number, rows: number, stagger?: number, shift?: Float32Array}} o
     */
    tiles: sliced('tiles', function* (out, o) {
      yield* runBands((y0, y1) => tilesBand(out, S, o.cols, o.rows, o.stagger ?? 0, o.shift || null, y0, y1), 4);
      return out;
    }),
  };

  return {
    tk,
    /** Throws when a sliced operator was called without `yield*`. */
    assertStarted() {
      if (pending.size === 0) return;
      const name = pending.values().next().value.name;
      pending.clear();
      throw new Error(`texkit: tk.${name}(...) was called without "yield*" (sliced operators do nothing until iterated)`);
    },
    /** Return every scratch field of this run to the pool. */
    release() {
      for (const f of owned) pool.release(f);
      owned.length = 0;
    },
  };
}
