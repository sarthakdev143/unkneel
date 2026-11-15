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
  // lensScale: resolution of the scope lens picture, per buffer pixel it covers (scopeLens.js).
  // On an HD 4000 most of the lens's cost is its draw calls; the part that scales with these pixels
  // made medium at 0.75 measurably slower than at 0.6 (Task 6 report, fix round 1).
  // lensDepthFirst: the preset may draw the lens's occluders depth-only before its picture (scopeLens.js;
  // per GPU, lensDepthFirst() below). It halves the lens's fill at full resolution; at 0.6 the fill is
  // small and the extra draws are not worth it.
  low: preset({ bloomMips: 0, aoSlices: 0, aoSteps: 0, shadowEvery: 3, shadowSoftness: 1.0, lensScale: 0.6, lensDepthFirst: false }),
  medium: preset({ bloomMips: 4, aoSlices: 0, aoSteps: 0, shadowEvery: 1, shadowSoftness: 1.3, lensScale: 0.6, lensDepthFirst: false }),
  high: preset({ bloomMips: 5, aoSlices: 2, aoSteps: 4, shadowEvery: 1, shadowSoftness: 1.3, lensScale: 1, lensDepthFirst: true }),
  ultra: preset({ bloomMips: 6, aoSlices: 3, aoSteps: 5, shadowEvery: 1, shadowSoftness: 1.0, lensScale: 1, lensDepthFirst: true }),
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

/** Tile-based GPUs reject hidden opaque fragments in hardware: a depth-only pass there is pure cost. */
const TILE_BASED = /apple|adreno|mali|powervr/;

/**
 * Whether the preset can draw the scope lens's occluders depth-first on this GPU at all: a
 * full-resolution preset (DETAIL.lensDepthFirst) on a GPU that is not tile-based. What the engine
 * compiles ahead, so that a later fill-bound latch never compiles in a scoped frame.
 * @param {string} preset @param {string} gpuName the unmasked WebGL renderer string
 */
export function lensDepthFirstCandidate(preset, gpuName) {
  if (!DETAIL[preset]?.lensDepthFirst) return false;
  return !TILE_BASED.test(String(gpuName || '').toLowerCase());
}

/**
 * Whether the scope lens draws its occluders depth-first (CONTRACT 9.4): where its fill dominates.
 * That is a full-resolution preset on a GPU auto would not rate 'high' (integrated and unknown GPUs:
 * the measured class, fill-bound), or a discrete GPU once the governor has proven it fill-bound
 * (provesFillBound). Never on tile-based GPUs.
 * @param {string} preset @param {string} gpuName @param {boolean} [fillBound]
 */
export function lensDepthFirst(preset, gpuName, fillBound = false) {
  if (!lensDepthFirstCandidate(preset, gpuName)) return false;
  return classifyGpu(gpuName) !== 'high' || !!fillBound;
}

/**
 * Evidence that frames are limited by pixels: the auto governor holds the pixel ratio below its cap
 * with no change on trial (it keeps a step down only when fewer pixels made frames at least 6%
 * faster). The engine latches it until the next preset change.
 * @param {boolean} auto @param {number} ratio @param {number} cap @param {string|null} trial
 */
export function provesFillBound(auto, ratio, cap, trial) {
  return !!auto && ratio < cap - 1e-9 && !trial;
}

export { createGovernor, PIXEL_RATIO_MIN } from './governor.js';

/** Auto quality: a preset whose frames stay above this at the lowest pixel ratio for PRESET_STEP_SECONDS steps down. */
export const PRESET_STEP_MS = 24;
export const PRESET_STEP_SECONDS = 4;
/** The app states whose frames count toward that step: play, never a menu or a stage screen. */
const PRESET_STEP_STATES = new Set(['preround', 'live']);

/**
 * Auto quality's one-way preset step down (it never steps back up, so it is for the session).
 * Only gameplay frames count: the menu, the lobby and the end screen draw the stage (its depth of
 * field, six close soldiers) at a cost a match never pays, and a few seconds there must not lower
 * the preset for every match after. Time in another state also ends a run.
 */
export function createPresetStep() {
  let over = 0;
  return {
    /**
     * @param {number} dt seconds @param {string} state the app state @param {boolean} atFloor the
     * governor's pixel ratio is at its floor @param {number} frameMs its smoothed frame time
     * @returns {boolean} step the preset down now
     */
    update(dt, state, atFloor, frameMs) {
      over = PRESET_STEP_STATES.has(state) && atFloor && frameMs > PRESET_STEP_MS ? over + dt : 0;
      if (over < PRESET_STEP_SECONDS) return false;
      over = 0;
      return true;
    },
    reset() {
      over = 0;
    },
  };
}

/** What the shadow clock makes of a frame: no refresh due, refresh, or due but held back by a scope lens. */
export const SHADOW = Object.freeze({ IDLE: 0, REFRESH: 1, HELD: 2 });

/**
 * The sun shadow map's refresh schedule (engine.update): every `every` frames (DETAIL.shadowEvery),
 * and half as often while a scope lens is fully up (`lensAmount >= 1`), when the lens's second world
 * pass is drawn. The frame the lens drops below 1 is back on the preset's own schedule.
 */
export function createShadowClock() {
  let frame = 0;
  return {
    /** @param {number} every @param {number} lensAmount this frame's scope lens (0 without one) */
    tick(every, lensAmount) {
      frame += 1;
      const n = Math.max(1, Math.floor(every) || 1);
      if (frame % n !== 0) return SHADOW.IDLE;
      return lensAmount >= 1 && frame % (2 * n) !== 0 ? SHADOW.HELD : SHADOW.REFRESH;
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
