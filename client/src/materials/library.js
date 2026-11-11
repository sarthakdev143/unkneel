// Surface store: which generator a surface id uses, its textures at the
// current quality, and the materials that show them. Textures belong to the
// surface (one set per id); materials are per (id, options) and are re-pointed
// in place when a surface is regenerated at another size, so a mesh never holds
// a stale material (CONTRACT 9.5).

import * as THREE from 'three';
import { SURFACE_IDS, DEFAULT_SURFACE_ID, isSurfaceId } from '../../../shared/materials.js';
import { createToolkit } from './texkit/index.js';
import { bakeMaps } from './bake.js';
import { createJob } from './scheduler.js';
import { genericSurface, SURFACE_DEFAULTS } from './generic.js';

/**
 * One lazy loader per file in surfaces/ (Vite). A file added later is picked
 * up without touching this module; a surface without a file uses the generic
 * generator. Outside Vite (Node tests, plain bundles) there is no glob and the
 * loaders are passed in, or everything is generic.
 * @type {Record<string, () => Promise<any>>}
 */
let globbedSurfaces = {};
try {
  globbedSurfaces = import.meta.glob(['./surfaces/*.js', '!./surfaces/README-FORMAT.js']);
} catch {
  globbedSurfaces = {};
}

const META_DEFAULTS = Object.freeze({ ormRes: 0.5, depth: 0.002, normalStrength: 1, metal: false, coatMetal: 0, ao: 1, aoRadius: 0.02 });

/** Largest power of two not above n (at least 32). */
const pow2 = (n) => Math.max(32, 2 ** Math.floor(Math.log2(Math.max(32, n))));

/**
 * A GPU-ready texture from raw bytes: repeat, trilinear, mip-mapped, anisotropic.
 * @param {Uint8Array | Uint8ClampedArray} bytes @param {number} size @param {2 | 4} channels
 */
export function makeDataTexture(bytes, size, channels, srgb, anisotropy, name, mips) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tex = new THREE.DataTexture(data, size, size, channels === 4 ? THREE.RGBAFormat : THREE.RGFormat, THREE.UnsignedByteType);
  tex.name = name;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  // Hand-made levels (the base included) replace the GPU's own mip generation.
  if (mips && mips.length) tex.mipmaps = [{ data, width: size, height: size }, ...mips];
  tex.generateMipmaps = !(mips && mips.length);
  tex.anisotropy = anisotropy;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** GPU bytes of a mip-mapped square texture. */
export const textureBytes = (size, channels) => Math.round(size * size * channels * (4 / 3));

/**
 * @param {object} env
 * @param {() => number} env.textureSize current QualityParams.textureSize
 * @param {() => number} env.anisotropy
 * @param {ReturnType<import('./texkit/index.js').createFieldPool>} env.pool
 * @param {(source: string, err: unknown) => void} env.report
 * @param {Record<string, () => Promise<any>>} [env.loaders] overrides the Vite glob (tests)
 */
export function createSurfaceStore(env) {
  /** @type {Map<string, {meta: any, generate: Function, source: string}>} */
  const defs = new Map();
  /** @type {Map<string, any>} */
  const records = new Map();
  let defsVersion = 0;

  const defOf = (id) => {
    let def = defs.get(id);
    if (!def) {
      const g = genericSurface(id);
      def = { ...g, meta: { ...META_DEFAULTS, ...g.meta } };
      defs.set(id, def);
    }
    return def;
  };

  /** Import every surfaces/<id>.js; a file that fails leaves its surface on the generic generator. */
  async function loadDefs() {
    const loaders = env.loaders || globbedSurfaces;
    const jobs = [];
    for (const path of Object.keys(loaders)) {
      const id = path.slice(path.lastIndexOf('/') + 1).replace(/\.js$/, '');
      if (!isSurfaceId(id)) continue;
      jobs.push(
        Promise.resolve()
          .then(() => loaders[path]())
          .then((mod) => {
            if (!mod || typeof mod.generate !== 'function') throw new Error(`surfaces/${id}.js must export function* generate(tk, p)`);
            const base = SURFACE_DEFAULTS[id];
            defs.set(id, {
              meta: { ...META_DEFAULTS, tile: base.tile, res: base.res, ...(mod.meta || {}) },
              generate: mod.generate,
              source: 'file',
            });
            defsVersion++;
          })
          .catch((err) => env.report(`materials: surfaces/${id}.js`, err)),
      );
    }
    await Promise.all(jobs);
  }

  const canonical = (id) => (isSurfaceId(id) ? id : DEFAULT_SURFACE_ID);

  function record(idIn) {
    const id = canonical(idIn);
    let rec = records.get(id);
    if (!rec) {
      rec = {
        id,
        def: null,
        size: 0,
        /** @type {{map: THREE.Texture, normal: THREE.Texture, orm: THREE.Texture} | null} */
        textures: null,
        uniforms: { blGain: { value: 1 / 0.75 }, blCoatMetal: { value: 0 }, blTileInv: { value: 0.25 } },
        /** @type {THREE.MeshStandardMaterial[]} */
        materials: [],
        job: null,
        genMs: 0,
        longestStep: 0,
        bytes: 0,
        failed: false,
      };
      records.set(id, rec);
    }
    return rec;
  }

  const wantedSize = (meta) => pow2(env.textureSize() * (meta.res ?? 1));

  /** True when the record has no textures or they no longer match the quality / generator. */
  function isStale(rec) {
    const def = rec.failed ? rec.def : defOf(rec.id);
    return !rec.textures || rec.def !== def || rec.size !== wantedSize(def.meta);
  }

  function startJob(rec) {
    const def = rec.failed ? rec.def : defOf(rec.id);
    const size = wantedSize(def.meta);
    const kit = createToolkit({ size, tile: def.meta.tile, seed: rec.id, pool: env.pool });
    const params = { id: rec.id, size, tile: def.meta.tile, texel: def.meta.tile / size, meta: def.meta };
    function* run() {
      try {
        const maps = yield* def.generate(kit.tk, params);
        kit.assertStarted();
        return yield* bakeMaps(kit.tk, maps, def.meta);
      } finally {
        kit.release();
      }
    }
    const job = createJob(`surface:${rec.id}`, run(), kit.assertStarted);
    job.def = def;
    rec.job = job;
    return job;
  }

  function point(mat, rec) {
    const t = rec.textures;
    const metal = !!rec.def.meta.metal;
    const hadMetal = !!mat.metalnessMap;
    mat.map = t.map;
    mat.normalMap = t.normal;
    mat.roughnessMap = t.orm;
    mat.aoMap = t.orm;
    mat.metalnessMap = metal ? t.orm : null;
    mat.metalness = metal ? 1 : 0;
    // The set of maps is part of the shader program; only then does it need a rebuild.
    if (hadMetal !== metal || !mat.userData.blPointed) mat.needsUpdate = true;
    mat.userData.blPointed = true;
  }

  /** Install the result of a finished job; on a generator error fall back to the generic one. */
  function complete(rec, job) {
    if (rec.job !== job) return true;
    rec.job = null;
    if (job.error) {
      env.report(`materials: generating ${rec.id}`, job.error);
      if (job.def.source === 'generic') {
        // Even the generic generator failed: neutral 1 × 1 maps keep the surface drawable.
        const prev = rec.textures;
        rec.textures = {
          map: makeDataTexture(new Uint8Array([224, 224, 224, 255]), 1, 4, true, 1, `${rec.id}:flat`),
          normal: makeDataTexture(new Uint8Array([128, 128]), 1, 2, false, 1, `${rec.id}:flat-normal`),
          orm: makeDataTexture(new Uint8Array([255, 217]), 1, 2, false, 1, `${rec.id}:flat-orm`),
        };
        rec.def = { ...job.def, meta: { ...job.def.meta, metal: false } };
        rec.size = wantedSize(rec.def.meta);
        rec.bytes = 16;
        rec.failed = true;
        for (const mat of rec.materials) point(mat, rec);
        if (prev) for (const tex of Object.values(prev)) tex.dispose();
        return true;
      }
      // Keep the tile size the failed file declared: geometry UVs already depend on it.
      const g = genericSurface(rec.id);
      rec.def = { ...g, meta: { ...META_DEFAULTS, ...g.meta, tile: job.def.meta.tile, res: job.def.meta.res } };
      rec.failed = true;
      return false;
    }
    const baked = job.result;
    const aniso = env.anisotropy();
    const old = rec.textures;
    rec.textures = {
      map: makeDataTexture(baked.albedo, baked.size, 4, true, aniso, `${rec.id}:albedo`, baked.albedoMips),
      normal: makeDataTexture(baked.normal, baked.size, 2, false, aniso, `${rec.id}:normal`),
      orm: makeDataTexture(baked.orm, baked.ormSize, baked.ormChannels, false, aniso, `${rec.id}:orm`),
    };
    rec.def = job.def;
    rec.size = baked.size;
    rec.genMs = job.ms;
    rec.longestStep = job.longest;
    rec.mean = baked.mean;
    rec.bytes = textureBytes(baked.size, 4) + textureBytes(baked.size, 2) + textureBytes(baked.ormSize, baked.ormChannels);
    rec.uniforms.blGain.value = baked.gain * (rec.def.meta.gain ?? 1);
    rec.uniforms.blCoatMetal.value = rec.def.meta.coatMetal || 0;
    rec.uniforms.blTileInv.value = 1 / rec.def.meta.tile;
    for (const mat of rec.materials) point(mat, rec);
    if (old) for (const tex of Object.values(old)) tex.dispose();
    return true;
  }

  /** Generate now, blocking, unless the surface already has textures (a cold getMaterial call). */
  function ensure(idIn) {
    const rec = record(idIn);
    if (rec.textures) return rec;
    for (let attempt = 0; attempt < 2 && !rec.textures; attempt++) {
      const job = rec.job || startJob(rec);
      job.finish();
      complete(rec, job);
    }
    return rec;
  }

  return {
    loadDefs,
    record,
    ensure,
    isStale,
    startJob,
    complete,
    point,
    meta: (id) => defOf(canonical(id)).meta,
    source: (id) => defOf(canonical(id)).source,
    records,
    listIds: () => [...SURFACE_IDS],
    version: () => defsVersion,
    dispose() {
      for (const rec of records.values()) {
        if (rec.textures) for (const tex of Object.values(rec.textures)) tex.dispose();
        for (const mat of rec.materials) mat.dispose();
      }
      records.clear();
      defs.clear();
    },
  };
}
