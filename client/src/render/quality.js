// Quality presets (CONTRACT 9.4), the GPU heuristic behind `auto`, and the
// adaptive pixel-ratio governor. Pure logic: no three.js, no DOM, so it can be
// unit-tested under Node.

/** @typedef {import('../../../shared/types.js').QualityParams} QualityParams */

const preset = (p) => Object.freeze(p);

/** @type {Readonly<Record<'low'|'medium'|'high'|'ultra', Readonly<QualityParams>>>} */
export const QUALITY = Object.freeze({
  // low keeps two static + one dynamic light in the world: 3 spot lights or
  // fewer switch every world shader to its lite path (shaderPatches.js, materials/shader.js).
  low: preset({ pixelRatioMax: 1.0, shadowMapSize: 1024, ao: false, bloom: false, aa: 'fxaa', grain: false, textureSize: 512, anisotropy: 2, particleScale: 0.4, decalMax: 64, staticLights: 2, dynamicLights: 1, aoBakeSamples: 8 }),
  medium: preset({ pixelRatioMax: 1.25, shadowMapSize: 2048, ao: false, bloom: true, aa: 'fxaa', grain: true, textureSize: 512, anisotropy: 4, particleScale: 0.7, decalMax: 128, staticLights: 4, dynamicLights: 2, aoBakeSamples: 12 }),
  high: preset({ pixelRatioMax: 1.5, shadowMapSize: 2048, ao: true, bloom: true, aa: 'smaa', grain: true, textureSize: 1024, anisotropy: 8, particleScale: 1.0, decalMax: 256, staticLights: 6, dynamicLights: 3, aoBakeSamples: 16 }),
  ultra: preset({ pixelRatioMax: 2.0, shadowMapSize: 4096, ao: true, bloom: true, aa: 'smaa', grain: true, textureSize: 1024, anisotropy: 16, particleScale: 1.3, decalMax: 512, staticLights: 6, dynamicLights: 3, aoBakeSamples: 24 }),
});

export const QUALITY_PRESETS = Object.freeze(['low', 'medium', 'high', 'ultra']);

/**
 * Engine-private detail per preset: everything the post chain and the shadow
 * rig scale that QualityParams has no field for.
 */
export const DETAIL = Object.freeze({
  // bloomMips: levels of the bloom pyramid below half resolution. aoSlices x aoSteps: horizon
  // searches per pixel at half resolution. shadowEvery: render the sun shadow map every n-th frame.
  low: preset({ bloomMips: 0, aoSlices: 0, aoSteps: 0, shadowEvery: 3, shadowSoftness: 1.0 }),
  medium: preset({ bloomMips: 4, aoSlices: 0, aoSteps: 0, shadowEvery: 1, shadowSoftness: 1.3 }),
  high: preset({ bloomMips: 5, aoSlices: 2, aoSteps: 4, shadowEvery: 1, shadowSoftness: 1.3 }),
  ultra: preset({ bloomMips: 6, aoSlices: 3, aoSteps: 5, shadowEvery: 1, shadowSoftness: 1.0 }),
});

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/;
const DISCRETE = /geforce|nvidia|quadro|rtx|gtx|titan|radeon\s*(rx|pro|r9|r7 [23]|hd [5-9]\d{3})|radeon\(tm\)\s*(rx|pro)|\barc\b|firepro|tesla/;
const INTEGRATED = /intel|iris|uhd|hd graphics|radeon|vega|adreno|mali|powervr|apple|videocore|tegra/;
/**
 * Integrated GPUs strong enough for the medium preset: Intel Iris Xe, Apple
 * silicon and AMD's RDNA iGPUs. Every other integrated chip (Intel HD / UHD,
 * older Vega, mobile parts) is fill-rate bound long before 1080p with full
 * PBR lighting, and starts on low (measured: an HD 4000 spends ~65 ms on one
 * medium frame at 1034x557).
 */
const STRONG_INTEGRATED = /iris\(r\)? xe|iris xe|\bxe graphics|apple (m\d|gpu)|radeon(\(tm\))? (680|780|880|890)m|radeon\(tm\) graphics/;

/**
 * The preset `auto` starts from (CONTRACT 9.4): software renderers, unknown
 * GPUs and weak integrated ones -> low, strong integrated -> medium, discrete -> high.
 * @param {string} gpu the unmasked WebGL renderer string ('' when unavailable)
 * @returns {'low'|'medium'|'high'}
 */
export function classifyGpu(gpu) {
  const name = String(gpu || '').toLowerCase().trim();
  if (!name || SOFTWARE.test(name)) return 'low';
  if (DISCRETE.test(name)) return 'high';
  if (STRONG_INTEGRATED.test(name)) return 'medium';
  if (INTEGRATED.test(name)) return 'low';
  // A string that names nothing we know (a browser's sanitised placeholder) is "unknown".
  return 'low';
}

export const PIXEL_RATIO_MIN = 0.5;
const OVER_MS = 20;
const OVER_SECONDS = 1.5;
const UNDER_MS = 12;
const UNDER_SECONDS = 5;
const STEP_DOWN = 0.9;
const STEP_DOWN_FAST = 0.8;
const STEP_UP = 1.05;
/** A frame this long is a hitch (tab switch, shader compile, GC), not load: it is not counted. */
const HITCH_MS = 250;
const SMOOTHING_SECONDS = 0.5;
/** A display-locked frame time (60 Hz vsync is 16.7 ms and can never read "under 12 ms"). */
const STEADY_MAX_MS = 18;
const PROBE_FIRST_SECONDS = 10;
const PROBE_MAX_SECONDS = 120;
const PROBE_WATCH_SECONDS = 4;

/**
 * Adaptive pixel ratio (CONTRACT 9.4): down 10% after 2 s above 20 ms, up 5%
 * after 5 s under 12 ms, between PIXEL_RATIO_MIN and the cap.
 *
 * A vsync-locked 60 Hz display never reports under 12 ms however idle the GPU
 * is, so on top of the pinned rule a ratio below the cap is probed upward
 * after a stretch of frames that all met the display's budget; a probe that
 * immediately costs frames is taken back and the wait before the next one
 * doubles (10 s .. 120 s), which keeps a GPU that is at its limit from
 * stuttering every few seconds.
 */
export function createGovernor() {
  let cap = 1;
  let ratio = 1;
  let ema = 16.7;
  let above = 0;
  let below = 0;
  let steady = 0;
  let hold = 0;
  let probeWait = PROBE_FIRST_SECONDS;
  let probeWatch = 0;

  const floor = () => Math.min(PIXEL_RATIO_MIN, cap);

  return {
    /** @returns {number} the ratio to render at */
    get ratio() {
      return ratio;
    },
    get frameMs() {
      return ema;
    },
    /** At the lowest ratio it may use: only a cheaper preset can help now. */
    get atFloor() {
      return ratio <= floor() + 1e-9;
    },
    /** Start over at the cap (preset change, auto switched on). */
    reset(maxRatio) {
      cap = maxRatio;
      ratio = maxRatio;
      above = below = steady = probeWatch = 0;
      probeWait = PROBE_FIRST_SECONDS;
    },
    /** The cap moved (devicePixelRatio or preset): keep the earned scale where possible. */
    setCap(maxRatio) {
      cap = maxRatio;
      ratio = Math.max(floor(), Math.min(ratio, cap));
    },
    /** Ignore the next `seconds` (world load, quality switch: frame times there say nothing about steady load). */
    pause(seconds) {
      hold = Math.max(hold, seconds);
      above = below = steady = 0;
    },
    /**
     * @param {number} dt seconds since the previous rendered frame
     * @returns {boolean} true when the ratio changed
     */
    update(dt) {
      const ms = dt * 1000;
      if (!(ms > 0) || ms >= HITCH_MS) return false;
      if (hold > 0) {
        hold -= dt;
        return false;
      }
      ema += (ms - ema) * Math.min(1, dt / SMOOTHING_SECONDS);
      const before = ratio;
      if (probeWatch > 0) probeWatch -= dt;

      above = ema > OVER_MS ? above + dt : 0;
      below = ema < UNDER_MS ? below + dt : 0;
      steady = ema <= STEADY_MAX_MS && ratio < cap ? steady + dt : 0;

      if (above >= OVER_SECONDS) {
        // Far over budget (under 30 fps): take bigger steps, so a weak GPU
        // reaches a playable ratio in a few seconds instead of ten.
        ratio = Math.max(floor(), ratio * (ema > 33 ? STEP_DOWN_FAST : STEP_DOWN));
        if (probeWatch > 0) probeWait = Math.min(PROBE_MAX_SECONDS, probeWait * 2);
        above = below = steady = probeWatch = 0;
      } else if (below >= UNDER_SECONDS) {
        ratio = Math.min(cap, ratio * STEP_UP);
        below = steady = 0;
      } else if (steady >= probeWait) {
        ratio = Math.min(cap, ratio * STEP_UP);
        steady = 0;
        probeWatch = PROBE_WATCH_SECONDS;
      }
      return ratio !== before;
    },
  };
}

/**
 * The largest pixel ratio the display and the preset allow, further limited so
 * the drawing buffer never exceeds `maxPixels` (a 4K frame by default) or the
 * GPU's maximum render-buffer edge.
 */
export function pixelRatioCap(devicePixelRatio, pixelRatioMax, cssWidth, cssHeight, maxEdge = 8192, maxPixels = 3840 * 2160) {
  let cap = Math.min(devicePixelRatio > 0 ? devicePixelRatio : 1, pixelRatioMax);
  const w = Math.max(1, cssWidth);
  const h = Math.max(1, cssHeight);
  cap = Math.min(cap, maxEdge / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
  return Math.max(0.25, cap);
}

/**
 * How hard the final pass sharpens, from the render scale (drawing-buffer pixels per physical
 * screen pixel). At full resolution nothing; the further below it, the more the browser's
 * bilinear upscale softens edges and the more is restored: 0.8 at half resolution. (The final
 * pass clamps the result to each pixel's neighbourhood, so a strong setting cannot ring.)
 * @param {number} renderScale
 */
export function sharpenFor(renderScale) {
  const s = Number.isFinite(renderScale) ? renderScale : 1;
  if (s >= 0.95) return 0;
  return Math.min(0.85, (1 - s) * 1.6);
}
