// Small shared helpers of the environment module: cooperative time slicing,
// deterministic random numbers and colour conversion. No three.js, no DOM.

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** @type {MessageChannel|null} */
let channel = null;
/** @type {Array<() => void>} */
const waiting = [];

/**
 * Resolve in a fresh task. A MessageChannel is not clamped to 4 ms the way a
 * nested setTimeout(0) is, so a sliced build loses almost nothing to yielding
 * while the browser still paints the loading screen between slices.
 * @returns {Promise<void>}
 */
export function nextTask() {
  if (typeof window === 'undefined' || typeof MessageChannel === 'undefined') return new Promise((resolve) => setTimeout(resolve, 0));
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => {
      const fn = waiting.shift();
      if (fn) fn();
    };
  }
  return new Promise((resolve) => {
    waiting.push(resolve);
    /** @type {MessageChannel} */ (channel).port2.postMessage(0);
  });
}

/** CONTRACT 9.7: a build never runs longer than this without yielding, milliseconds. */
export const SLICE_LIMIT_MS = 12;

/**
 * Budgeted yielding for long builds (CONTRACT 9.7: never more than 12 ms
 * without yielding). Usage inside a loop:
 *   if (slice.due() && (await slice.pause())) return null;   // cancelled
 * The budget is well under the limit: `due()` is only asked between steps, so
 * a slice ends one step after the budget is spent, and a step may be a cold
 * builder or a canvas paint of a few milliseconds.
 * @param {() => boolean} isCancelled polled after every yield
 * @param {number} [budgetMs]
 */
export function createSlicer(isCancelled, budgetMs = 4) {
  let started = now();
  let longest = 0;
  let longestStage = '';
  /** @type {Array<{stage: string, ms: number}>} slices that ran past the limit (kept for the build report) */
  const overruns = [];
  /** Main-thread milliseconds spent inside slices, per stage (the build report's profile). */
  const busy = Object.create(null);
  const close = () => {
    const ran = now() - started;
    const key = slicer.stage.split(':')[0];
    busy[key] = (busy[key] || 0) + ran;
    if (ran > longest) {
      longest = ran;
      longestStage = slicer.stage;
    }
    if (ran > SLICE_LIMIT_MS && overruns.length < 24) overruns.push({ stage: slicer.stage, ms: Math.round(ran * 10) / 10 });
  };
  const slicer = {
    cancelled: false,
    /** What the build is doing, for the report of where the longest slice happened. */
    stage: '',
    /** Longest stretch without a yield so far, in ms (for the build report). */
    get longest() {
      return longest;
    },
    get longestStage() {
      return longestStage;
    },
    overruns,
    busy,
    due: () => now() - started > budgetMs,
    /** Milliseconds this slice has run. */
    elapsed: () => now() - started,
    /**
     * Call after awaiting something that yielded by itself (a peer, a font): the slice that ended
     * at that await is accounted for and a new one starts.
     */
    resume() {
      started = now();
    },
    /** Call right BEFORE awaiting something that yields by itself, so the time up to it is counted. */
    suspend() {
      close();
    },
    /** Yield now. @returns {Promise<boolean>} true when the build was cancelled */
    async pause() {
      close();
      await nextTask();
      started = now();
      if (!slicer.cancelled && isCancelled()) slicer.cancelled = true;
      return slicer.cancelled;
    },
    /**
     * Yield unless this slice has only just begun: for the start of a step that cannot be
     * interrupted (a prop builder, a canvas), so it gets a whole slice to itself.
     * @returns {Promise<boolean>} true when the build was cancelled
     */
    async fresh() {
      if (now() - started < 0.5) return slicer.cancelled;
      return slicer.pause();
    },
  };
  return slicer;
}

/** FNV-1a of a string, uint32. */
export function hashString(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mix two uint32 into one (for per-instance / per-part seeds). */
export function hashInts(a, b) {
  let h = (a ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (b >>> 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Deterministic generator (mulberry32) with the helpers prop authors need.
 * @param {number} seed uint32
 */
export function createRng(seed) {
  let s = (seed >>> 0) || 0x6d2b79f5;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = /** @type {(() => number) & {range: (a: number, b: number) => number, int: (a: number, b: number) => number, pick: <T>(list: T[]) => T, chance: (p: number) => boolean, sign: () => number, fork: (salt?: number) => any}} */ (next);
  /** Uniform in [a, b). */
  rng.range = (a, b) => a + (b - a) * next();
  /** Integer in [a, b]. */
  rng.int = (a, b) => a + Math.floor(next() * (b - a + 1));
  rng.pick = (list) => list[Math.floor(next() * list.length) % list.length];
  rng.chance = (p) => next() < p;
  rng.sign = () => (next() < 0.5 ? -1 : 1);
  /** An independent generator derived from this one. */
  rng.fork = (salt = 0) => createRng(hashInts(Math.floor(next() * 4294967296), salt));
  return rng;
}

/** sRGB channel 0..1 -> linear. */
export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * sRGB 0xRRGGBB -> linear RGB written to out[offset..offset+2].
 * @param {number} hex @param {number[]|Float32Array} out @param {number} [offset]
 */
export function hexToLinear(hex, out, offset = 0) {
  out[offset] = srgbToLinear(((hex >> 16) & 255) / 255);
  out[offset + 1] = srgbToLinear(((hex >> 8) & 255) / 255);
  out[offset + 2] = srgbToLinear((hex & 255) / 255);
  return out;
}

/** Blend two sRGB hex colours (in sRGB space; fine for palette work). */
export function mixHex(a, b, t) {
  const ch = (shift) => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Scale the brightness of an sRGB hex colour. */
export function scaleHex(hex, k) {
  const ch = (shift) => Math.max(0, Math.min(255, Math.round(((hex >> shift) & 255) * k)));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Cheap 2D value noise in 0..1 (bilinear over a hashed lattice), deterministic. */
export function valueNoise(x, y, seed = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const h = (i, j) => hashInts(hashInts(i | 0, j | 0), seed) / 4294967296;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = h(xi, yi);
  const b = h(xi + 1, yi);
  const c = h(xi, yi + 1);
  const d = h(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Fractal value noise, 0..1. */
export function fbm(x, y, octaves = 4, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x, y, seed + i * 131) * amp;
    norm += amp;
    x *= 2.03;
    y *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}
