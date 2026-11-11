// Tiny allocation-free math helpers shared by server and client.
// Vectors are plain `{x, y, z}` objects so THREE.Vector3 instances can be
// passed anywhere a Vec3Like is expected.

/** @typedef {import('./types.js').Vec3Like} Vec3Like */

export const PI = Math.PI;
export const TAU = Math.PI * 2;
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
export const EPS = 1e-6;

// ------------------------------------------------------------- scalars ----
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
/** Inverse lerp, unclamped. Returns 0 when a === b. */
export function invLerp(a, b, v) {
  return a === b ? 0 : (v - a) / (b - a);
}
/** Map v from [a, b] to [c, d], clamped. */
export function remap(v, a, b, c, d) {
  return lerp(c, d, clamp01(invLerp(a, b, v)));
}
export function smoothstep(a, b, v) {
  const t = clamp01(invLerp(a, b, v));
  return t * t * (3 - 2 * t);
}
/**
 * Frame-rate independent exponential smoothing toward `target`.
 * `lambda` is the decay rate in 1/s (higher = snappier; ~63% of the gap closes in 1/lambda s).
 */
export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}
/** Move `current` toward `target` by at most `maxDelta` (never overshoots). */
export function approach(current, target, maxDelta) {
  if (current < target) return Math.min(current + maxDelta, target);
  return Math.max(current - maxDelta, target);
}
export function sign(v) {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}
/** Exact powers of ten for roundTo (no engine-dependent pow). */
const POW10 = Object.freeze([1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12]);
/** Round to `decimals` (0..12) decimal places (used to quantise cmd angles). */
export function roundTo(v, decimals) {
  const m = POW10[decimals];
  return Math.round(v * m) / m;
}

// ----------------------------------------- deterministic trigonometry ----
// Math.sin / cos / tan / atan / atan2 / hypot(a, b) / exp / log are NOT
// bit-identical between JavaScript engines: Node 24 and Chrome 151 disagree in
// the last bit for about one angle in twenty. The server and every client must
// compute the very same floats (prediction, pellet seeds, grenade launches),
// so everything on that path uses the functions below instead. They are built
// from + - * / and Math.floor only, which IEEE 754 rounds identically on every
// engine (JavaScript never fuses a multiply-add). Kernels and coefficients are
// the fdlibm ones (FreeBSD msun k_sin.c / k_cos.c): error below 1 ulp for
// |x| <= 1e5, graceful beyond. Math.sqrt is exact everywhere and stays as is.

const INV_PIO2 = 6.36619772367581382433e-1;
/** pi/2 split in two: the first 33 bits, so n * PIO2_HI is exact for |n| < 2^20, and the rest. */
const PIO2_HI = 1.57079632673412561417;
const PIO2_LO = 6.07710050650619224932e-11;
const S1 = -1.66666666666666324348e-1;
const S2 = 8.33333333332248946124e-3;
const S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6;
const S5 = -2.50507602534068634195e-8;
const S6 = 1.58969099521155010221e-10;
const C1 = 4.16666666666666019037e-2;
const C2 = -1.38888888888741095749e-3;
const C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7;
const C5 = 2.08757232129817482790e-9;
const C6 = -1.13596475577881948265e-11;

/** Scratch of the scalar wrappers below. */
const _sc = new Float64Array(2);

/**
 * sin(x) and cos(x) into `out[0]`, `out[1]`, bit-identical on every JavaScript
 * engine. THE primitive: hot paths call it with a module-level Float64Array
 * and read the two elements, which allocates nothing (a function that returns
 * a float boxes it unless the JIT inlines the call).
 * @param {number} x radians
 * @param {Float64Array|number[]} out receives [sin, cos]
 * @returns {Float64Array|number[]} out
 */
export function detSinCos(x, out) {
  // Reduce: n = round(x / (pi/2)), x - n * pi/2 = y + t with |y| <= pi/4 and t the rounding tail.
  const n = Math.floor(x * INV_PIO2 + 0.5);
  const r = x - n * PIO2_HI;
  const w = n * PIO2_LO;
  const y = r - w;
  const t = r - y - w;
  const z = y * y;
  const zz = z * z;
  // sin(y + t)
  const v = z * y;
  const rs = S2 + z * (S3 + z * S4) + z * zz * (S5 + z * S6);
  const s = y - (z * (0.5 * t - v * rs) - t - v * S1);
  // cos(y + t)
  const rc = z * (C1 + z * (C2 + z * C3)) + zz * zz * (C4 + z * (C5 + z * C6));
  const hz = 0.5 * z;
  const u = 1 - hz;
  const c = u + (1 - u - hz + (z * rc - y * t));
  const q = n & 3;
  if (q === 0) {
    out[0] = s;
    out[1] = c;
  } else if (q === 1) {
    out[0] = c;
    out[1] = -s;
  } else if (q === 2) {
    out[0] = -s;
    out[1] = -c;
  } else {
    out[0] = -c;
    out[1] = s;
  }
  return out;
}
/**
 * sin(x), bit-identical on every JavaScript engine. Use the det* functions
 * (never Math.sin / cos / tan) wherever the result reaches the shared
 * simulation, a shot or a throw.
 * @param {number} x radians
 */
export function detSin(x) {
  return detSinCos(x, _sc)[0];
}
/** cos(x), bit-identical on every JavaScript engine (see detSin). @param {number} x radians */
export function detCos(x) {
  return detSinCos(x, _sc)[1];
}
/** tan(x) = sin / cos of the same reduction: bit-identical on every engine, within 2 ulp of the true value. */
export function detTan(x) {
  detSinCos(x, _sc);
  return _sc[0] / _sc[1];
}

// -------------------------------------------------------------- angles ----
/**
 * Wrap an angle to (-PI, PI]. An angle already in range is returned
 * bit-for-bit unchanged (the netcode relies on this to keep cmd angles exact).
 */
export function wrapAngle(a) {
  if (a > -PI && a <= PI) return a;
  a = (a + PI) % TAU;
  if (a <= 0) a += TAU;
  return a - PI;
}
/** Shortest signed difference `to - from`, in (-PI, PI]. */
export function angleDiff(from, to) {
  return wrapAngle(to - from);
}
export function lerpAngle(a, b, t) {
  return a + angleDiff(a, b) * t;
}
export function dampAngle(current, target, lambda, dt) {
  return current + angleDiff(current, target) * (1 - Math.exp(-lambda * dt));
}
export function deg(d) {
  return d * DEG2RAD;
}

/**
 * Unit forward vector for the game's yaw/pitch convention:
 * yaw 0 looks toward -Z, yaw increases turning left, pitch positive looks up.
 * @param {Vec3Like} out @param {number} yaw @param {number} pitch @returns {Vec3Like}
 */
export function dirFromAngles(out, yaw, pitch) {
  detSinCos(pitch, _sc);
  const sp = _sc[0];
  const cp = _sc[1];
  detSinCos(yaw, _sc);
  out.x = -_sc[0] * cp;
  out.y = sp;
  out.z = -_sc[1] * cp;
  return out;
}
/** Unit right vector (horizontal) for a yaw: (cos yaw, 0, -sin yaw). */
export function rightFromYaw(out, yaw) {
  detSinCos(yaw, _sc);
  out.x = _sc[1];
  out.y = 0;
  out.z = -_sc[0];
  return out;
}
/** Horizontal forward for a yaw: (-sin yaw, 0, -cos yaw). */
export function forwardFromYaw(out, yaw) {
  detSinCos(yaw, _sc);
  out.x = -_sc[0];
  out.y = 0;
  out.z = -_sc[1];
  return out;
}
/**
 * Yaw that looks along the horizontal direction (dx, dz). Uses Math.atan2, so
 * the last bit is engine-dependent: fine for bots (server only) and cameras,
 * and for cmd angles because those are rounded to ANGLE_DECIMALS before use.
 */
export function yawFromDir(dx, dz) {
  return Math.atan2(-dx, -dz);
}
/** Pitch that looks along the (not necessarily unit) direction (engine-dependent last bit, like yawFromDir). */
export function pitchFromDir(dx, dy, dz) {
  return Math.atan2(dy, Math.sqrt(dx * dx + dz * dz));
}

// ---------------------------------------------------------------- vec3 ----
/** @returns {{x:number,y:number,z:number}} */
export function v3(x = 0, y = 0, z = 0) {
  return { x, y, z };
}
export function v3set(out, x, y, z) {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}
export function v3copy(out, a) {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  return out;
}
export function v3add(out, a, b) {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
  return out;
}
export function v3sub(out, a, b) {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}
export function v3scale(out, a, s) {
  out.x = a.x * s;
  out.y = a.y * s;
  out.z = a.z * s;
  return out;
}
/** out = a + b * s */
export function v3addScaled(out, a, b, s) {
  out.x = a.x + b.x * s;
  out.y = a.y + b.y * s;
  out.z = a.z + b.z * s;
  return out;
}
export function v3dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
export function v3cross(out, a, b) {
  const x = a.y * b.z - a.z * b.y;
  const y = a.z * b.x - a.x * b.z;
  const z = a.x * b.y - a.y * b.x;
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}
export function v3lenSq(a) {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}
export function v3len(a) {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}
export function v3distSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}
export function v3dist(a, b) {
  return Math.sqrt(v3distSq(a, b));
}
/** Normalise in place into `out`; a zero vector becomes (0, 0, 0). */
export function v3normalize(out, a) {
  const l = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  if (l < 1e-12) return v3set(out, 0, 0, 0);
  const s = 1 / l;
  out.x = a.x * s;
  out.y = a.y * s;
  out.z = a.z * s;
  return out;
}
export function v3lerp(out, a, b, t) {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  return out;
}
/** Distance between two points given as scalars. */
export function dist3(ax, ay, az, bx, by, bz) {
  const dx = ax - bx;
  const dy = ay - by;
  const dz = az - bz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
/**
 * Distance from point P to segment AB, and the closest point parameter.
 * @returns {number} distance; `outT[0]` (if given) receives t in [0,1]
 */
export function distPointSegment(px, py, pz, ax, ay, az, bx, by, bz, outT) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 0 ? ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / l2 : 0;
  t = clamp01(t);
  if (outT) outT[0] = t;
  return dist3(px, py, pz, ax + abx * t, ay + aby * t, az + abz * t);
}

// ------------------------------------------------------ seeded random -----
/**
 * mulberry32 PRNG. Deterministic across engines (pure 32-bit integer math).
 * @param {number} seed any integer
 * @returns {() => number} function returning floats in [0, 1)
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Avalanche integer hash (murmur3 finaliser). @returns {number} uint32 */
export function hash32(n) {
  let h = n >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
/** Order-sensitive hash of two integers. @returns {number} uint32 */
export function hash2(a, b) {
  return hash32((hash32(a) + Math.imul(b >>> 0, 0x9e3779b1) + 0x7f4a7c15) >>> 0);
}
/** Order-sensitive hash of three integers. @returns {number} uint32 */
export function hash3(a, b, c) {
  return hash2(hash2(a, b), c);
}
/** uint32 -> float in [0, 1). */
export function hashToUnit(h) {
  return (h >>> 0) / 4294967296;
}
/** Deterministic string hash (FNV-1a). @returns {number} uint32 */
export function hashString(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
/** @param {() => number} rng */
export function randRange(rng, lo, hi) {
  return lo + (hi - lo) * rng();
}
/** @param {() => number} rng @returns {number} integer in [lo, hi] inclusive */
export function randInt(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}
/** @template T @param {() => number} rng @param {T[]} list @returns {T} */
export function randPick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}
