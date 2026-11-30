// Close-range detail of the world's surfaces (CONTRACT 9.5). A generated surface carries
// QualityParams.textureSize over its tile: 128 px/m on medium, 256 on high, where a wall a metre away
// fills about 550 screen px/m, so it is magnified two to four times and reads as a blur. Each detail
// class adds a photographed micro surface from a CC0 set (ambientCG, detail/LICENSE-CC0.txt), tiled
// every DETAIL_TILE metres: R, G = relief (normal x, y), B = albedo tone (0.5 = none), faded out with
// distance in the shader (shader.js, BL_DETAIL), one texture fetch.
//
// The files are lazy: low loads none (its world shaders are the lite path, which leaves the layer out),
// medium and high the 256 px set, ultra the 512 px set, each class only once a map that uses it warms
// up (materials.warmup, awaited behind the loading screen), uploaded there. Until a file is in, the
// class's materials sample one neutral texel and look exactly as before.

import * as THREE from 'three';

/** Metres one repeat of a detail texture covers: pores and pitting of a few millimetres to a centimetre or two. */
export const DETAIL_TILE = 1;
/** Pixel size each preset loads (0 = none). */
export const DETAIL_SIZES = Object.freeze({ low: 0, medium: 256, high: 256, ultra: 512 });
/** Byte budgets of the shipped files: one file at each size, and all six together. */
export const DETAIL_MAX_BYTES = Object.freeze({ 256: 40 * 1024, 512: 120 * 1024, total: 380 * 1024 });

/**
 * The classes: the CC0 set each is made from, and how strongly the layer acts: gently, under the
 * surface's own cracks, seams and stains (owner review: stronger read as sandpaper and buried them).
 * normal  multiplies the relief, tone the albedo variation, rough the roughness variation (by tone).
 */
export const DETAIL_CLASSES = Object.freeze({
  stone: Object.freeze({ asset: 'Concrete040', page: 'https://ambientcg.com/a/Concrete040', licence: 'CC0 1.0 Universal', normal: 0.5, tone: 0.19, rough: 0.13 }),
  granular: Object.freeze({ asset: 'Asphalt031', page: 'https://ambientcg.com/a/Asphalt031', licence: 'CC0 1.0 Universal', normal: 0.52, tone: 0.19, rough: 0.11 }),
  metal: Object.freeze({ asset: 'PaintedMetal004', page: 'https://ambientcg.com/a/PaintedMetal004', licence: 'CC0 1.0 Universal', normal: 0.65, tone: 0.22, rough: 0.22 }),
});

/** Surface id -> detail class: the surfaces a player stands next to (walls, floors, containers). */
export const SURFACE_DETAIL = Object.freeze({
  concrete: 'stone',
  concrete_dark: 'stone',
  brick: 'stone',
  sandstone: 'stone',
  asphalt: 'granular',
  gravel: 'granular',
  metal_corrugated: 'metal',
  metal_plate: 'metal',
  painted_metal: 'metal',
  city_brick: 'stone',
  city_concrete: 'stone',
  city_pavement: 'stone',
  city_asphalt: 'granular',
  granite: 'stone',
  granite_block: 'stone',
  quarry_ground: 'granular',
  quarry_gravel: 'granular',
  steel_plate: 'metal',
  steel_corrugated: 'metal',
});

// One URL per file, spelled out so Vite emits each as a hashed asset (and nothing names them up front).
const URLS = {
  stone: { 256: new URL('./detail/stone-256.jpg', import.meta.url).href, 512: new URL('./detail/stone-512.jpg', import.meta.url).href },
  granular: { 256: new URL('./detail/granular-256.jpg', import.meta.url).href, 512: new URL('./detail/granular-512.jpg', import.meta.url).href },
  metal: { 256: new URL('./detail/metal-256.jpg', import.meta.url).href, 512: new URL('./detail/metal-512.jpg', import.meta.url).href },
};

/** Pixel size a preset loads (0: none). @param {string} preset */
export function detailSize(preset) {
  return DETAIL_SIZES[preset] ?? 0;
}

/** URL of a class's file at a size, or null. @param {string} cls @param {number} size */
export function detailUrl(cls, size) {
  return URLS[cls]?.[size] ?? null;
}

const defaultLoad = (url) => new THREE.TextureLoader().loadAsync(url);

/**
 * The textures and the shared uniforms of the classes.
 * @param {object} env
 * @param {() => number} env.anisotropy the preset's anisotropy, capped by the GPU
 * @param {() => any} env.renderer the renderer (null before init / in tests without one)
 * @param {(source: string, err: unknown) => void} env.report
 * @param {(url: string) => Promise<THREE.Texture>} [env.load] fetch + decode (tests pass a stand-in)
 * @param {() => boolean} [env.canLoad] false while nothing could draw them (no renderer): nothing is fetched
 */
export function createDetailStore(env) {
  const load = env.load || defaultLoad;
  const neutral = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
  neutral.name = 'detail:neutral';
  neutral.needsUpdate = true;
  /** @type {Map<string, {map: {value: THREE.Texture}, size: number, texture: THREE.Texture|null, pending: Promise<void>|null, want: number, failed: Set<number>}>} */
  const classes = new Map();
  for (const cls of Object.keys(DETAIL_CLASSES)) classes.set(cls, { map: { value: neutral }, size: 0, texture: null, pending: null, want: 0, failed: new Set() });
  /** Promises of loads in flight (for idle()). */
  const inflight = new Set();
  /** Classes a warm-up has listed (whatever the preset then): what a later preset change loads. */
  const used = new Set();

  function prepare(tex, cls, size) {
    tex.name = `detail:${cls}:${size}`;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = env.anisotropy();
    tex.needsUpdate = true;
    const renderer = env.renderer();
    if (renderer && typeof renderer.initTexture === 'function') {
      try {
        renderer.initTexture(tex);
      } catch {
        // the first frame that draws it uploads it instead
      }
    }
  }

  /** Bring one class to `size` (0: leave it as it is). */
  function ensureClass(cls, size) {
    const rec = classes.get(cls);
    if (!rec || size <= 0 || (env.canLoad && !env.canLoad())) return Promise.resolve();
    rec.want = size;
    if (rec.size === size) return Promise.resolve();
    if (rec.pending) return rec.pending.then(() => ensureClass(cls, rec.want));
    if (rec.failed.has(size)) return Promise.resolve();
    const url = detailUrl(cls, size);
    if (!url) return Promise.resolve();
    const job = (async () => {
      try {
        const tex = await load(url);
        prepare(tex, cls, size);
        const old = rec.texture;
        rec.texture = tex;
        rec.size = size;
        rec.map.value = tex;
        old?.dispose();
      } catch (err) {
        rec.failed.add(size);
        env.report(`materials: detail texture ${cls} ${size}`, err);
      } finally {
        rec.pending = null;
      }
    })();
    rec.pending = job;
    inflight.add(job);
    job.finally(() => inflight.delete(job));
    return job.then(() => (rec.want !== size ? ensureClass(cls, rec.want) : undefined));
  }

  return {
    /**
     * The uniforms a surface material of class `cls` with a `tile` metre repeat adds: the class's
     * texture (one object per class, so a load re-points every material) and its own strengths.
     */
    uniforms(cls, tile) {
      const def = DETAIL_CLASSES[cls];
      const rec = classes.get(cls);
      return {
        blDetailMap: rec.map,
        blSurfDetail: { value: new THREE.Vector4(tile / DETAIL_TILE, def.normal, def.tone, def.rough) },
      };
    },
    /**
     * Load what `surfaceIds` use at the preset's size; the classes are remembered either way, so a
     * match that starts on low and moves up fetches them then. @param {Iterable<string>} surfaceIds @param {string} preset
     */
    ensure(surfaceIds, preset) {
      const size = detailSize(preset);
      const wanted = new Set();
      for (const id of surfaceIds) if (SURFACE_DETAIL[id]) wanted.add(SURFACE_DETAIL[id]);
      for (const cls of wanted) used.add(cls);
      if (size <= 0) return Promise.resolve();
      return Promise.all([...wanted].map((cls) => ensureClass(cls, size))).then(() => undefined);
    },
    /**
     * A preset change: the classes in use move to its size in the background (low keeps what it has).
     * Their anisotropy is not touched here: the library's sliced anisotropy job re-filters them with
     * every other texture, one per scheduler step (textures()).
     */
    onPreset(preset) {
      const size = detailSize(preset);
      if (size <= 0) return;
      for (const [cls, rec] of classes) if (used.has(cls) || rec.texture || rec.pending) ensureClass(cls, size);
    },
    /** The uniforms of a surface without a class: the neutral texel at zero strength (same program as a detailed one). */
    plainUniforms() {
      return { blDetailMap: { value: neutral }, blSurfDetail: { value: new THREE.Vector4(1, 0, 0, 0) } };
    },
    /** The loaded textures (for the library's anisotropy job). */
    textures() {
      const out = [];
      for (const rec of classes.values()) if (rec.texture) out.push(rec.texture);
      return out;
    },
    /** True while a fetch is in flight. */
    pending() {
      return inflight.size > 0;
    },
    /** Resolves when no load is in flight (tests, tools). */
    async idle() {
      while (inflight.size) await Promise.all([...inflight]);
    },
    stats() {
      const out = {};
      for (const [cls, rec] of classes) out[cls] = rec.size;
      return out;
    },
    dispose() {
      used.clear();
      for (const rec of classes.values()) {
        rec.texture?.dispose();
        rec.texture = null;
        rec.size = 0;
        rec.map.value = neutral;
      }
      neutral.dispose();
    },
  };
}
