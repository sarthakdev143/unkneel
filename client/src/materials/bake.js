// Turns the float maps a generator returns into texture bytes:
//   albedo  RGBA8 sRGB  (as authored; alpha = tint mask)
//   normal  RG8         (tangent space x, y; three rebuilds z for RG textures)
//   orm     RG8 or RGBA8 (R = ambient occlusion, G = roughness, B = metalness)
// The normal map is derived from the height field with its physical depth, so
// its strength is the same at every resolution and tile size.

import { halve } from './texkit/ops.js';

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const LINEAR_TO_SRGB = new Uint8Array(4097);
for (let i = 0; i <= 4096; i++) {
  const c = i / 4096;
  LINEAR_TO_SRGB[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
}

/**
 * One mip level of a tint-masked albedo (RGBA8 sRGB, alpha = tint mask), from
 * the level above it. Colour is averaged in linear light like any mip; the
 * mask is averaged WEIGHTED BY LUMINANCE, because what must survive is how
 * much light the tinted texels and the untinted texels each contribute. A
 * plain average (what the GPU would do) lets bright paint leak into dark rust:
 * from a distance every rust spot turns pale.
 */
function albedoMipLevel(src, size) {
  const half = size >> 1;
  const dst = new Uint8Array(half * half * 4);
  for (let y = 0; y < half; y++) {
    for (let x = 0; x < half; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let tinted = 0;
      let total = 0;
      for (let k = 0; k < 4; k++) {
        const o = ((y * 2 + (k >> 1)) * size + x * 2 + (k & 1)) * 4;
        const lr = SRGB_TO_LINEAR[src[o]];
        const lg = SRGB_TO_LINEAR[src[o + 1]];
        const lb = SRGB_TO_LINEAR[src[o + 2]];
        const lum = lr + lg + lb + 1e-4;
        r += lr;
        g += lg;
        b += lb;
        tinted += lum * src[o + 3];
        total += lum;
      }
      const d = (y * half + x) * 4;
      dst[d] = LINEAR_TO_SRGB[(r * 1024 + 0.5) | 0];
      dst[d + 1] = LINEAR_TO_SRGB[(g * 1024 + 0.5) | 0];
      dst[d + 2] = LINEAR_TO_SRGB[(b * 1024 + 0.5) | 0];
      dst[d + 3] = tinted / total + 0.5;
    }
  }
  return dst;
}

/**
 * Sliced. The full mip chain below the base level of a tint-masked albedo.
 * @returns {Generator<void, Array<{data: Uint8Array, width: number, height: number}>>}
 */
export function* albedoMipChain(albedo, size) {
  const levels = [];
  let src = albedo;
  for (let s = size; s > 1; s >>= 1) {
    const data = albedoMipLevel(src, s);
    levels.push({ data, width: s >> 1, height: s >> 1 });
    src = data;
    if (s >= 256) yield;
  }
  return levels;
}

/**
 * Mean linear luminance of the tinted part of an albedo buffer (weighted by
 * the tint mask in alpha). The surface shader divides by it, so a surface
 * shows its tint colour on average however bright the texture was authored.
 * @param {Uint8ClampedArray} rgba
 * @returns {{mean: number, coverage: number}} coverage = share of the texture that takes the tint
 */
export function albedoStats(rgba) {
  let sum = 0;
  let weight = 0;
  let count = 0;
  // Every third texel is plenty for a mean and keeps this under a millisecond.
  for (let o = 0; o < rgba.length; o += 12) {
    const a = rgba[o + 3] / 255;
    sum += a * (0.2126 * SRGB_TO_LINEAR[rgba[o]] + 0.7152 * SRGB_TO_LINEAR[rgba[o + 1]] + 0.0722 * SRGB_TO_LINEAR[rgba[o + 2]]);
    weight += a;
    count++;
  }
  return { mean: weight > 0 ? sum / weight : 0.75, coverage: count ? weight / count : 0 };
}

function normalBand(out, h, S, k, y0, y1) {
  const mask = S - 1;
  for (let y = y0; y < y1; y++) {
    const row = y * S;
    const up = ((y + 1) & mask) * S;
    const down = ((y - 1) & mask) * S;
    // The first and last column wrap; the rest of the row needs no index masking.
    for (let x = 0, o = row * 2; x < S; x++, o += 2) {
      const dx = (x === 0 || x === mask ? h[row + ((x + 1) & mask)] - h[row + ((x - 1) & mask)] : h[row + x + 1] - h[row + x - 1]) * k;
      const dy = (h[up + x] - h[down + x]) * k;
      const inv = 127.5 / Math.sqrt(dx * dx + dy * dy + 1);
      out[o] = 128 - dx * inv;
      out[o + 1] = 128 - dy * inv;
    }
  }
}

const toByte = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);

/**
 * Sliced. RG8 tangent-space normal map of a height field (0..1 spanning
 * `depth` metres): slope = d(height in metres) / d(texel in metres), times `strength`.
 * A null height gives a flat map.
 * @returns {Generator<void, Uint8Array>}
 */
export function* bakeNormal(tk, height, depth, strength) {
  const S = tk.size;
  const normal = new Uint8Array(S * S * 2);
  if (!height) {
    normal.fill(128);
    return normal;
  }
  const k = (strength * depth) / (2 * tk.texel);
  yield* tk.bands((y0, y1) => normalBand(normal, height, S, k, y0, y1), 7);
  return normal;
}

/**
 * Sliced. Pack up to four 0..1 fields (or constants) into RGBA8.
 * @param {Array<Float32Array | number>} channels exactly four entries
 * @returns {Generator<void, Uint8Array>}
 */
export function* bakeRgba(tk, channels) {
  const S = tk.size;
  const out = new Uint8Array(S * S * 4);
  yield* tk.bands((y0, y1) => {
    for (let c = 0; c < 4; c++) {
      const f = channels[c];
      const constant = typeof f === 'number' ? toByte(f) : -1;
      for (let p = y0 * S, o = p * 4 + c, end = y1 * S; p < end; p++, o += 4) out[o] = constant >= 0 ? constant : toByte(f[p]);
    }
  }, 8);
  return out;
}

/**
 * @typedef {object} BakedMaps
 * @property {number} size
 * @property {Uint8ClampedArray} albedo RGBA8, sRGB
 * @property {Uint8Array} normal RG8
 * @property {Uint8Array} orm RG8 (AO, roughness) or RGBA8 (AO, roughness, metalness, 255)
 * @property {number} ormSize
 * @property {2 | 4} ormChannels
 * @property {Array<{data: Uint8Array, width: number, height: number}> | null} albedoMips levels below the base, when the tint mask needs its own filtering
 * @property {number} gain 1 / mean linear luminance of the tinted albedo
 * @property {number} mean
 */

/**
 * Sliced (call with yield*). Field arguments may be a Float32Array or a constant.
 * @param {ReturnType<import('./texkit/index.js').createToolkit>['tk']} tk
 * @param {{albedo: Uint8ClampedArray, height?: Float32Array, roughness?: Float32Array | number, metalness?: Float32Array | number, ao?: Float32Array}} maps
 * @param {{depth?: number, normalStrength?: number, ormRes?: number, metal?: boolean, ao?: number, aoRadius?: number}} meta
 * @returns {Generator<void, BakedMaps>}
 */
export function* bakeMaps(tk, maps, meta) {
  const S = tk.size;
  const N = S * S;
  if (!(maps && maps.albedo instanceof Uint8ClampedArray) || maps.albedo.length !== N * 4) {
    throw new Error('surface generator must return { albedo } made with tk.rgba()');
  }
  for (const key of ['height', 'roughness', 'metalness', 'ao']) {
    const f = maps[key];
    if (f !== undefined && typeof f !== 'number' && !(f instanceof Float32Array && f.length === N)) {
      throw new Error(`surface generator returned a bad "${key}" (expected a tk.field() or a number)`);
    }
  }

  const height = maps.height instanceof Float32Array ? maps.height : null;
  const normal = yield* bakeNormal(tk, height, meta.depth ?? 0.002, meta.normalStrength ?? 1);

  // Occlusion / roughness / metalness, at half size unless the surface asks for more.
  const half = (meta.ormRes ?? 0.5) < 1 && S >= 128;
  const R = half ? S >> 1 : S;
  const RN = R * R;
  const shrink = (f) => {
    if (!(f instanceof Float32Array) || !half) return f;
    const out = tk.scratch(RN);
    halve(out, f, S);
    return out;
  };
  const rough = shrink(maps.roughness ?? 0.8);
  const metal = meta.metal ? shrink(maps.metalness ?? 0) : null;
  let ao = shrink(maps.ao);
  yield;

  const aoStrength = meta.ao ?? 1;
  if (!ao && height && aoStrength > 0) {
    // Cavity occlusion: how far a texel sits below its blurred surroundings.
    const texel = tk.tile / R;
    const radiusM = meta.aoRadius ?? 0.02;
    const r = Math.max(1, Math.min(24, Math.round(radiusM / texel)));
    const low = shrink(height);
    const tmp = tk.scratch(RN);
    ao = tk.scratch(RN);
    blurRows(tmp, low, R, r);
    yield;
    cavityRows(ao, tmp, low, R, r, ((meta.depth ?? 0.002) / (r * texel * 0.6)) * aoStrength);
    yield;
  }

  const channels = metal !== null ? 4 : 2;
  const orm = new Uint8Array(RN * channels);
  packOrm(orm, channels, ao || null, rough, metal, RN);
  yield;

  const stats = albedoStats(maps.albedo);
  // A surface with untinted texels needs mask-aware mips; a fully tinted one is left to the GPU.
  const albedoMips = stats.coverage < 0.999 ? yield* albedoMipChain(maps.albedo, S) : null;
  return {
    size: S,
    albedo: maps.albedo,
    albedoMips,
    normal,
    orm,
    ormSize: R,
    ormChannels: channels,
    mean: stats.mean,
    gain: 1 / Math.max(stats.mean, 0.2),
  };
}

function packOrm(orm, channels, ao, rough, metal, n) {
  const roughConst = typeof rough === 'number' ? toByte(rough) : -1;
  const metalConst = typeof metal === 'number' ? toByte(metal) : -1;
  for (let p = 0, o = 0; p < n; p++, o += channels) {
    orm[o] = ao ? toByte(ao[p]) : 255;
    orm[o + 1] = roughConst >= 0 ? roughConst : toByte(rough[p]);
    if (channels === 4) {
      orm[o + 2] = metalConst >= 0 ? metalConst : toByte(metal[p]);
      orm[o + 3] = 255;
    }
  }
}

/** Horizontal wrapped box blur of a field of side R (not necessarily the toolkit size). */
function blurRows(dst, src, R, r) {
  const mask = R - 1;
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < R; y++) {
    const row = y * R;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + (k & mask)];
    for (let x = 0; x < R; x++) {
      dst[row + x] = sum * inv;
      sum += src[row + ((x + r + 1) & mask)] - src[row + ((x - r) & mask)];
    }
  }
}

/** Vertical box blur of `tmp`, compared with the unblurred height `h`: out = 1 - how deep the texel sits. */
function cavityRows(out, tmp, h, R, r, scale) {
  const mask = R - 1;
  const inv = 1 / (2 * r + 1);
  const sums = new Float32Array(R);
  for (let k = -r; k <= r; k++) {
    const row = (k & mask) * R;
    for (let x = 0; x < R; x++) sums[x] += tmp[row + x];
  }
  for (let y = 0; y < R; y++) {
    const row = y * R;
    const add = ((y + r + 1) & mask) * R;
    const sub = ((y - r) & mask) * R;
    for (let x = 0; x < R; x++) {
      const s = sums[x];
      const cavity = (s * inv - h[row + x]) * scale;
      out[row + x] = cavity <= 0 ? 1 : cavity >= 0.85 ? 0.15 : 1 - cavity;
      sums[x] = s + tmp[add + x] - tmp[sub + x];
    }
  }
}
