// ctx.materials (CONTRACT 9.5): the cached library of procedural PBR materials
// for world surfaces and shared finishes.
//
//   getMaterial / getFinish  synchronous, one cached object per key for the
//                            life of the app; cold textures generate on the spot
//   warmup                   generates ahead, time-sliced, with progress, and
//                            honours a changed texture size by swapping textures
//                            in place on the existing materials
//
// Layout of this module: texkit/ (the texture toolkit), surfaces/<id>.js (one
// generator per surface, picked up by a lazy glob; README-FORMAT.js is the
// authoring guide), generic.js (fallback generator + catalogue defaults),
// bake.js (maps to texture bytes), library.js / finishes.js (stores),
// shader.js (material class and shader extensions), scheduler.js (time slicing).

import * as THREE from 'three';
import { EV } from '../../../shared/events.js';
import { SURFACE_IDS, DEFAULT_SURFACE_ID, getSurface, isSurfaceId, resolveTint } from '../../../shared/materials.js';
import { createFieldPool, createToolkit } from './texkit/index.js';
import { bakeRgba } from './bake.js';
import { createJob, createScheduler } from './scheduler.js';
import { createSurfaceStore, makeDataTexture, textureBytes } from './library.js';
import { createFinishStore, FINISH_IDS } from './finishes.js';
import { LibraryMaterial } from './shader.js';
import { camoSpec, CAMO_PATTERN_KINDS } from '../../../shared/progression.js';
import { camoBake, retainCamoBakes, releaseCamoBakes } from './camo.js';
import { createDetailStore, SURFACE_DETAIL } from './detail.js';

/** How long a warm-up waits for the detail textures before it lets the load go on without them. */
const DETAIL_TIMEOUT_MS = 8000;

const MACRO_SIZE = 256;
/** A generation job usually takes about this many scheduler steps; only used to shape progress. */
const EXPECTED_STEPS = 70;

/** Debris colour per impact class: what the surface colour is pulled toward, and how far. */
const DEBRIS = {
  stone: [0xd6d0c4, 0.4],
  plaster: [0xe6dfd2, 0.5],
  dirt: [0xa89878, 0.3],
  sand: [0xe0d0a8, 0.3],
  metal: [0xa4a7aa, 0.5],
  wood: [0xcdb088, 0.45],
  glass: [0xe2eeee, 0.65],
  rubber: [0x4a4a48, 0.35],
  soft: [0xb8b09c, 0.3],
};

/**
 * The browser's decoder of a photo surface's files (CONTRACT 9.5): fetched, decoded off the main
 * thread (createImageBitmap), read back as RGBA rows (row 0 the image's top). Null where there is
 * no such thing (Node): photo surfaces then fall back to their generated stand-in.
 * @returns {((url: string) => Promise<{width: number, height: number, data: Uint8ClampedArray}>) | null}
 */
function browserImageDecoder() {
  if (typeof fetch !== 'function' || typeof createImageBitmap !== 'function') return null;
  const canvasFor = (w, h) => {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  return async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const bitmap = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    // Its size is read first: a closed bitmap reports 0 x 0.
    const { width, height } = bitmap;
    const g = /** @type {any} */ (canvasFor(width, height)).getContext('2d', { willReadFrequently: true });
    g.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    return g.getImageData(0, 0, width, height);
  };
}

function mixHex(a, b, t) {
  const ch = (shift) => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/**
 * @param {{loaders?: Record<string, () => Promise<any>>, textureSize?: number, anisotropy?: number, loadImage?: (url: string) => Promise<THREE.Texture>, detailTimeoutMs?: number, worker?: false | (() => Worker), workerAnswerMs?: number}} [options]
 *   dev / test overrides: surface module loaders instead of the Vite glob, the
 *   quality values used when no engine is present, the detail textures' loader, how long a
 *   warm-up waits for them (DETAIL_TIMEOUT_MS), and the texture worker (false: none; a function
 *   makes one; by default genWorker.js where module workers exist; workerAnswerMs: genClient's ANSWER_MS)
 */
export function createMaterials(options = {}) {
  retainCamoBakes();
  /** @type {any} */
  let ctx = null;
  /** @type {Map<string, THREE.Material>} */
  const cache = new Map();
  const pool = createFieldPool();
  const scheduler = createScheduler();
  /** @type {Array<() => void>} */
  const subscriptions = [];
  /** @type {THREE.DataTexture | null} */
  let macroTexture = null;
  const reported = new Set();
  /** Photo surfaces' files (9.5); options.decodeImage replaces it (tests), null turns them off. */
  const decodeImage = options.decodeImage !== undefined ? options.decodeImage : browserImageDecoder();

  const report = (source, err) => {
    if (ctx?.debug?.reportError) ctx.debug.reportError(source, err);
    else console.error(source, err);
  };

  const quality = () => {
    try {
      return ctx?.engine?.getQuality?.()?.params || null;
    } catch {
      return null;
    }
  };
  const textureSize = () => quality()?.textureSize ?? options.textureSize ?? 1024;
  const anisotropy = () => {
    const want = quality()?.anisotropy ?? options.anisotropy ?? 8;
    let max = 16;
    try {
      max = ctx?.engine?.getMaxAnisotropy?.() ?? 16;
    } catch {
      max = 16;
    }
    return Math.max(1, Math.min(want, max || 1));
  };

  // Wind uniforms for `sway`: the engine's own objects once init has run.
  const swayUniforms = { blTime: { value: 0 }, blWindDir: { value: new THREE.Vector2(1, 0) }, blWindStrength: { value: 0.3 } };
  const macroUniform = { value: null };

  const surfaces = createSurfaceStore({ textureSize, anisotropy, pool, report, loaders: options.loaders });
  /** True while the active preset is `low`: camo finishes sample a bake instead of the procedural shader. */
  let camoLow = false;
  const finishes = createFinishStore({ textureSize, anisotropy, pool, report, swayUniforms, camoLite: () => camoLow });
  /** Warm-ups generate in genWorker.js when one runs (genClient.js): the main thread is free meanwhile. */
  // genClient.js is a chunk of its own, loaded by the first warm-up (it is not boot's to carry).
  /** @type {any} */
  let gen = null;
  /** @type {Promise<any>|null} */
  let genLoad = null;
  const loadGen = () => {
    if (options.worker === false) return Promise.resolve(null);
    if (!genLoad) {
      genLoad = import('./genClient.js').then(
        (m) => (gen = m.createGenClient({ create: typeof options.worker === 'function' ? options.worker : undefined, report, answerMs: options.workerAnswerMs, workers: options.textureWorkers })),
        () => null,
      );
    }
    return genLoad;
  };
  /** Close-range detail of walls, floors and containers (detail.js): lazy, per preset. */
  // Fetched only where something can draw them: a renderer (the game, the viewer) or a test's own loader.
  const detail = createDetailStore({ anisotropy, report, renderer: () => ctx?.engine?.renderer ?? null, load: options.loadImage, canLoad: () => !!(options.loadImage || ctx?.engine?.renderer) });

  /** Four independent low-frequency noises (RGBA), sampled in world space by `world` materials. */
  function macro() {
    if (macroTexture) return macroTexture;
    const kit = createToolkit({ size: MACRO_SIZE, tile: 1, seed: 'macro', pool });
    function* run() {
      const tk = kit.tk;
      const layers = [
        { freq: 3, octaves: 5, gain: 0.55 },
        { freq: 5, octaves: 5, gain: 0.5 },
        { freq: 2, octaves: 3, gain: 0.5 },
        { freq: 6, octaves: 4, gain: 0.6 },
      ];
      const fields = [];
      for (let i = 0; i < layers.length; i++) {
        const f = tk.field();
        yield* tk.fbm(f, { ...layers[i], seed: i + 1, amp: 1.25, bias: 0.5 });
        fields.push(f);
      }
      return yield* bakeRgba(tk, fields);
    }
    const job = createJob('macro', run(), kit.assertStarted).finish();
    kit.release();
    const bytes = job.error ? new Uint8Array(MACRO_SIZE * MACRO_SIZE * 4).fill(128) : job.result;
    if (job.error) report('materials: macro noise', job.error);
    macroTexture = makeDataTexture(bytes, MACRO_SIZE, 4, false, 1, 'macro');
    macroUniform.value = macroTexture;
    return macroTexture;
  }

  function getMaterial(surfaceId, opts = {}) {
    const id = isSurfaceId(surfaceId) ? surfaceId : DEFAULT_SURFACE_ID;
    if (id !== surfaceId && !reported.has(surfaceId)) {
      reported.add(surfaceId);
      report('materials', new Error(`unknown surface "${surfaceId}", using ${DEFAULT_SURFACE_ID}`));
    }
    const key = `s:${id}:${opts.vertexColors ? 1 : 0}:${opts.world ? 1 : 0}:${opts.tint ?? ''}:${opts.side ?? ''}:${opts.sway ? 1 : 0}`;
    let mat = cache.get(key);
    if (mat) return mat;
    const rec = surfaces.ensure(id);
    if (scheduler.idle()) pool.clear();
    const meta = rec.def.meta;
    const uniforms = { ...rec.uniforms };
    if (opts.world) {
      macro();
      uniforms.blMacro = macroUniform;
    }
    if (opts.sway) Object.assign(uniforms, swayUniforms);
    // Every surface carries the detail layer (a plain one at zero strength): three sorts opaque draws by
    // material, so a second program per surface shape would interleave and switch programs all frame.
    const detailClass = SURFACE_DETAIL[id];
    Object.assign(uniforms, detailClass ? detail.uniforms(detailClass, meta.tile) : detail.plainUniforms());
    mat = new LibraryMaterial(
      {
        color: opts.vertexColors ? 0xffffff : new THREE.Color().setHex(resolveTint(id, opts.tint)),
        vertexColors: !!opts.vertexColors,
        side: opts.side ?? THREE.FrontSide,
        roughness: 1,
        metalness: meta.metal ? 1 : 0,
        ...(meta.material || {}),
      },
      { kind: 'surface', world: !!opts.world, sway: !!opts.sway, coatMetal: (meta.coatMetal || 0) > 0, detail: true },
      uniforms,
    );
    mat.name = `surface:${id}`;
    rec.materials.push(mat);
    surfaces.point(mat, rec);
    cache.set(key, mat);
    return mat;
  }

  function getFinish(finishId, opts = {}) {
    // A camo is keyed by the camo it resolves to; stock and unknown ids are the plain finish itself, so
    // the cache stays bounded and a stock gun shares its materials (and programs) with everything else.
    const camo = (typeof opts.camo === 'string' && camoSpec(opts.camo)?.id) || '';
    const key = `f:${finishId}:${opts.tint ?? ''}:${opts.wear ?? ''}:${opts.roughness ?? ''}:${opts.intensity ?? ''}:${opts.sway ? 1 : 0}:${camo}`;
    let mat = cache.get(key);
    if (mat) return mat;
    if (!FINISH_IDS.includes(finishId) && !reported.has(`finish:${finishId}`)) {
      reported.add(`finish:${finishId}`);
      report('materials', new Error(`unknown finish "${finishId}", using paint`));
    }
    mat = finishes.create(finishId, opts);
    if (mat.blUniforms?.blCamoMap) uploadTexture(mat.blUniforms.blCamoMap.value);
    if (scheduler.idle()) pool.clear();
    cache.set(key, mat);
    return mat;
  }

  /** Upload fresh textures now, one per step, so the first frame that shows them does not hitch. */
  function uploadJob(textures) {
    const renderer = ctx?.engine?.renderer;
    if (!renderer || typeof renderer.initTexture !== 'function') return null;
    function* run() {
      for (const tex of textures) {
        try {
          renderer.initTexture(tex);
        } catch {
          return; // the renderer will upload on first use instead
        }
        yield;
      }
    }
    return createJob('upload', run());
  }

  /** Generate one stale record through the scheduler; a failing surface file falls back to the generic generator. */
  async function generate(store, rec, onFraction) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!store.isStale(rec)) return;
      const job = rec.job && !rec.job.remote ? rec.job : store.startJob(rec);
      await scheduler.run(job, () => onFraction(Math.min(0.92, job.steps / EXPECTED_STEPS)));
      if (store.complete(rec, job) !== false) break;
    }
    if (rec.textures) {
      const upload = uploadJob(Object.values(rec.textures));
      if (upload) await scheduler.run(upload);
    }
  }

  /**
   * @param {string[]} ids @param {(fraction: number) => void} [onProgress]
   * @param {{isCancelled?: () => boolean}} [opts] isCancelled: the build that asked is gone (load-2): what is
   *   left is not made here (a dropped worker request included); the next warm-up makes it
   */
  async function warmup(ids, onProgress, opts = {}) {
    const cancelled = () => !!opts.isCancelled?.();
    /** @type {Map<object, object>} record -> its store */
    const work = new Map();
    for (const raw of Array.isArray(ids) ? ids : []) {
      if (typeof raw !== 'string') continue;
      if (raw.startsWith('finish:')) {
        const pack = finishes.packOf(raw.slice(7));
        if (pack) work.set(finishes.packRecord(pack), finishes);
      } else {
        work.set(surfaces.record(raw), surfaces);
      }
    }
    // The detail textures of these surfaces at the preset's size (none on low), fetched while they
    // generate, and counted as one more piece of the work.
    const surfaceIds = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && !id.startsWith('finish:'));
    const detailLoad = detail.ensure(surfaceIds, readPreset());
    const detailPending = detail.pending();
    const total = work.size + (detailPending ? 1 : 0);
    let done = 0;
    const tell = (fraction) => {
      try {
        onProgress?.(fraction);
      } catch (err) {
        report('materials: warmup onProgress', err);
      }
    };
    tell(0);
    // Every stale surface goes to the worker at once (it works through them in order); finish packs
    // (small, and with no stand-ins: a getFinish while the worker had one would make it twice), what
    // the worker cannot do, and everything when there is no worker are generated here, time-sliced.
    const remote = new Map();
    // No await once the client is loaded: what a caller asks for right after this call is already sent.
    if ((gen || (await loadGen()))?.available()) {
      for (const [rec, store] of work) {
        if (store !== surfaces) continue;
        const sent = gen.send(store, rec);
        if (sent) remote.set(rec, sent);
      }
    }
    for (const [rec, store] of work) {
      if (cancelled()) break;
      try {
        const sent = remote.get(rec);
        if (store === surfaces && surfaces.isPhoto(rec) && surfaces.isStale(rec)) {
          // A photo surface (9.5): its files, fetched and decoded here; the generated fallback where they fail.
          try {
            if (!decodeImage) throw new Error('no image decoder here');
            await surfaces.loadPhoto(rec, decodeImage);
            const upload = uploadJob(Object.values(rec.textures));
            if (upload) await scheduler.run(upload);
          } catch (err) {
            rec.photoFailed = true;
            if (decodeImage) report(`materials: photo surface ${rec.id}`, err);
            if (!cancelled()) await generate(store, rec, (f) => tell((done + f) / total));
          }
        } else if (sent && (await sent)) {
          if (rec.textures) {
            const upload = uploadJob(Object.values(rec.textures));
            if (upload) await scheduler.run(upload);
          }
        } else if (!cancelled()) await generate(store, rec, (f) => tell((done + f) / total));
      } catch (err) {
        report('materials: warmup', err);
      }
      done++;
      tell(done / total);
    }
    if (detailPending) {
      // A fetch that hangs must not hold the load: after the timeout the match goes on without detail,
      // and a file that arrives later still goes in (one small upload).
      let timer = 0;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve('timeout'), options.detailTimeoutMs ?? DETAIL_TIMEOUT_MS);
      });
      const result = await Promise.race([detailLoad.then(() => 'loaded'), timeout]);
      clearTimeout(timer);
      if (result === 'timeout') report('materials: detail textures', new Error('timed out; the map loads without them'));
      done++;
    }
    tell(1);
    // The scratch fields are only worth keeping while more generation is queued.
    if (scheduler.idle()) pool.clear();
  }

  function uploadTexture(tex) {
    const renderer = ctx?.engine?.renderer;
    if (!renderer || typeof renderer.initTexture !== 'function' || !tex) return;
    try {
      renderer.initTexture(tex);
    } catch {
      // The first draw uploads it instead.
    }
  }

  /** Point a camo material at its kind's bake. Shared, so a second call leaves the uniform in place. */
  function attachCamoBake(mat) {
    if (!mat?.blFeatures?.camo || mat.blUniforms?.blCamoMap) return;
    const pattern = CAMO_PATTERN_KINDS[mat.blFeatures.camo - 1];
    if (!pattern) return;
    const tex = camoBake(pattern);
    mat.blUniforms.blCamoMap = { value: tex };
    uploadTexture(tex);
  }

  /**
   * Swap every cached camo material between the procedural shader and the bake.
   * The material object stays (CONTRACT 9.5); three recompiles because the program key changed.
   */
  function applyCamoPreset(preset) {
    const low = preset === 'low';
    if (low === camoLow) return;
    camoLow = low;
    for (const mat of cache.values()) {
      const features = mat.blFeatures;
      if (!features?.camo || !features.triplanar) continue;
      if (low) attachCamoBake(mat);
      features.camoLite = low;
      mat.needsUpdate = true;
    }
  }

  /**
   * The engine compiles a preset's programs before it goes in (CONTRACT 9.4: addPresetHook): around
   * each of those compiles the camo materials take the shader that preset gives them (the bake on
   * low, the procedural pattern above it), then go back. Only the program key changes: three reads
   * the features when it builds a program, so nothing is marked for update and the frame in between
   * draws exactly what it drew before.
   */
  /** @type {any[] | null} */
  let staged = null;
  const presetHook = {
    enter(preset) {
      const low = preset === 'low';
      if (low === camoLow) return;
      staged = [];
      for (const mat of cache.values()) {
        const features = mat.blFeatures;
        if (!features?.camo || !features.triplanar) continue;
        if (low) attachCamoBake(mat);
        features.camoLite = low;
        staged.push(mat);
      }
    },
    exit() {
      if (!staged) return;
      for (const mat of staged) mat.blFeatures.camoLite = camoLow;
      staged = null;
    },
  };

  function readPreset() {
    try {
      return ctx?.engine?.getQuality?.()?.preset || 'high';
    } catch {
      return 'high';
    }
  }

  function onQuality(payload) {
    applyAnisotropy();
    detail.onPreset(typeof payload?.preset === 'string' ? payload.preset : readPreset());
    applyCamoPreset(typeof payload?.preset === 'string' ? payload.preset : readPreset());
  }

  /**
   * A texture's anisotropy reaches the GPU only with its pixels: three uploads the texture again. All
   * of them in the next frame cost 120-350 ms on an Intel HD 4000, so they go one per scheduler step
   * (time-sliced, CONTRACT 9.5), each uploaded on the spot so no frame draws a stale one half-done.
   * The textures and the value are read when the job runs: a later change queued behind it wins.
   */
  function applyAnisotropy() {
    const renderer = ctx?.engine?.renderer;
    const stale = (value) => {
      const out = [];
      const touch = (tex) => {
        if (tex && tex.image && tex.image.width > 1 && tex.anisotropy !== value) out.push(tex);
      };
      for (const rec of surfaces.records.values()) if (rec.textures) Object.values(rec.textures).forEach(touch);
      for (const rec of finishes.packs.values()) if (rec.textures) Object.values(rec.textures).forEach(touch);
      // The close-range detail too, except on low, whose programs never read it.
      if (readPreset() !== 'low') detail.textures().forEach(touch);
      return out;
    };
    function* run() {
      const value = anisotropy();
      for (const tex of stale(value)) {
        tex.anisotropy = value;
        tex.needsUpdate = true;
        if (renderer && typeof renderer.initTexture === 'function') {
          try {
            renderer.initTexture(tex);
          } catch {
            // the first draw uploads it instead
          }
          yield;
        }
      }
    }
    scheduler.run(createJob('anisotropy', run())).catch((err) => report('materials: anisotropy', err));
  }

  function stats() {
    const rows = [];
    let bytes = macroTexture ? textureBytes(MACRO_SIZE, 4) : 0;
    for (const rec of surfaces.records.values()) {
      if (!rec.textures) continue;
      bytes += rec.bytes;
      rows.push({ id: rec.id, size: rec.size, source: rec.def.source, ms: Math.round(rec.genMs), longestStep: Math.round(rec.longestStep * 10) / 10, mb: Math.round(rec.bytes / 104857.6) / 10 });
    }
    const packs = [];
    for (const rec of finishes.packs.values()) {
      if (!rec.textures) continue;
      bytes += rec.bytes;
      packs.push({ id: rec.name, size: rec.size, ms: Math.round(rec.genMs), mb: Math.round(rec.bytes / 104857.6) / 10 });
    }
    return { textureSize: textureSize(), anisotropy: anisotropy(), materials: cache.size, textureMB: Math.round(bytes / 104857.6) / 10, surfaces: rows, packs, detail: detail.stats() };
  }

  return {
    async init(context) {
      ctx = context;
      const wind = ctx?.engine?.uniforms;
      if (wind?.time && wind?.windDir && wind?.windStrength) {
        swayUniforms.blTime = wind.time;
        swayUniforms.blWindDir = wind.windDir;
        swayUniforms.blWindStrength = wind.windStrength;
      }
      // Every surface module is tiny; loading them all here keeps getMaterial() synchronous.
      await surfaces.loadDefs();
      camoLow = readPreset() === 'low';
      if (ctx?.events?.on) subscriptions.push(ctx.events.on(EV.QUALITY_CHANGED, onQuality));
      const offHook = ctx?.engine?.addPresetHook?.(presetHook);
      if (offHook) subscriptions.push(offHook);
      ctx?.debug?.registerCommand?.('materials.stats', stats);
    },
    getMaterial,
    getFinish,
    getTileSize: (surfaceId) => surfaces.meta(surfaceId).tile,
    getImpactColor(surfaceId, tint) {
      const surface = getSurface(surfaceId);
      const meta = surfaces.meta(surfaceId);
      if (tint === undefined && typeof meta.impact === 'number') return meta.impact;
      const [dust, amount] = DEBRIS[surface.impact] || DEBRIS.stone;
      return mixHex(resolveTint(surface.id, tint), dust, amount);
    },
    warmup,
    /** A world build was cancelled: the texture workers drop what they hold and have not started (genClient.drop). */
    dropQueued() {
      gen?.drop?.();
    },
    listSurfaces: () => [...SURFACE_IDS],
    listFinishes: () => [...FINISH_IDS],
    /** Private to this module's preview and tests (CONTRACT I7): peers never call it. */
    dev: {
      stats,
      surface: (id) => surfaces.ensure(id),
      pack: (name) => finishes.ensure(name),
      source: (id) => surfaces.source(id),
      meta: (id) => surfaces.meta(id),
      macro,
      detailIdle: () => detail.idle(),
    },
    dispose() {
      for (const off of subscriptions.splice(0)) off?.();
      scheduler.dispose();
      gen?.dispose();
      for (const mat of cache.values()) mat.dispose();
      cache.clear();
      surfaces.dispose();
      finishes.dispose();
      if (macroTexture) macroTexture.dispose();
      macroTexture = null;
      releaseCamoBakes();
      detail.dispose();
      camoLow = false;
      macroUniform.value = null;
      pool.clear();
    },
  };
}
