// Surface store: which generator a surface id uses, its textures at the
// current quality, and the materials that show them. Textures belong to the
// surface (one set per id); materials are per (id, options) and are re-pointed
// in place when a surface is regenerated at another size, so a mesh never holds
// a stale material (CONTRACT 9.5).

import * as THREE from 'three';
import { SURFACE_IDS, DEFAULT_SURFACE_ID, isSurfaceId } from '../../../shared/materials.js';
import { genericSurface } from './generic.js';
import { META_DEFAULTS, surfaceDefFromModule, surfaceJob } from './generate.js';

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
            defs.set(id, surfaceDefFromModule(id, mod));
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
        /** Its textures are 1 × 1 stand-ins while the worker makes the real ones (standIn). */
        standIn: false,
      };
      records.set(id, rec);
    }
    return rec;
  }

  const wantedSize = (meta) => pow2(env.textureSize() * (meta.res ?? 1));

  /**
   * A photo surface's maps (meta.photo: {[size]: [colour, normal, orm] urls}, CONTRACT 9.5): the set
   * for the largest size not above the one the preset wants (else the smallest there is).
   */
  function photoSizeFor(meta) {
    const sizes = Object.keys(meta.photo).map(Number).sort((a, b) => a - b);
    // The preset's texture size, not meta.res (that sizes only the generated fallback).
    const want = pow2(env.textureSize());
    return sizes.filter((n) => n <= want).pop() || sizes[0];
  }
  /** A surface drawn from photographs that have not failed to load. */
  const isPhoto = (rec) => !rec.photoFailed && !!defOf(rec.id).meta.photo;

  /** True when the record has no textures or they no longer match the quality / generator. */
  function isStale(rec) {
    const def = rec.failed ? rec.def : defOf(rec.id);
    if (isPhoto(rec)) return !rec.textures || rec.photoSize !== photoSizeFor(def.meta);
    return !rec.textures || rec.def !== def || rec.size !== wantedSize(def.meta);
  }

  /**
   * Load a photo surface's maps for the preset (warmup, on the main thread: they are files, not
   * generated) and swap them into its materials in place. `decode(url)` gives RGBA pixels, row 0 the
   * image's top; the library's rows start at v = 0, the bottom, so they are flipped. The colour keeps
   * its four channels (alpha 255: tinted everywhere); normal and ORM keep two (x, y; occlusion,
   * roughness), as generated surfaces have them, so both kinds share their programs.
   * @param {any} rec @param {(url: string) => Promise<{width: number, height: number, data: Uint8ClampedArray}>} decode
   */
  async function loadPhoto(rec, decode) {
    const def = defOf(rec.id);
    const size = photoSizeFor(def.meta);
    const images = await Promise.all(def.meta.photo[size].map((url) => decode(url)));
    const rows = (img, channels) => {
      const { width: w, height: h, data } = img;
      if (w !== h) throw new Error(`${rec.id}: a photo map must be square (${w} x ${h})`);
      const out = new Uint8Array(w * h * channels);
      for (let y = 0; y < h; y++) {
        const from = (h - 1 - y) * w * 4;
        for (let x = 0; x < w; x++) for (let c = 0; c < channels; c++) out[(y * w + x) * channels + c] = data[from + x * 4 + c];
      }
      return out;
    };
    const [a, n, o] = images;
    const aniso = env.anisotropy();
    const old = rec.textures;
    rec.textures = {
      map: makeDataTexture(rows(a, 4), a.width, 4, true, aniso, `${rec.id}:photo`),
      normal: makeDataTexture(rows(n, 2), n.width, 2, false, aniso, `${rec.id}:photo-normal`),
      orm: makeDataTexture(rows(o, 2), o.width, 2, false, aniso, `${rec.id}:photo-orm`),
    };
    rec.def = def;
    rec.size = wantedSize(def.meta);
    rec.photoSize = size;
    rec.standIn = false;
    if (rec.job && !rec.job.remote) rec.job = null;
    rec.bytes = textureBytes(a.width, 4) + textureBytes(n.width, 2) + textureBytes(o.width, 2);
    // The colour averages 0.5 in linear light per channel (tools/assets/kit): twice the tint is the photo.
    rec.uniforms.blGain.value = 2;
    rec.uniforms.blCoatMetal.value = 0;
    rec.uniforms.blTileInv.value = 1 / def.meta.tile;
    for (const mat of rec.materials) point(mat, rec);
    if (old) for (const tex of Object.values(old)) tex.dispose();
    return rec.textures;
  }

  function startJob(rec) {
    const def = rec.failed ? rec.def : defOf(rec.id);
    const job = /** @type {any} */ (surfaceJob(def, rec.id, wantedSize(def.meta), env.pool));
    job.def = def;
    rec.job = job;
    return job;
  }

  /**
   * What genWorker.js needs to make this record's textures (and the definition they are for), or
   * null when there is nothing to make or it must be made here (a record that already failed).
   */
  function workerRequest(rec) {
    if (rec.failed || isPhoto(rec) || !isStale(rec)) return null;
    const def = defOf(rec.id);
    return { req: { kind: 'surface', id: rec.id, size: wantedSize(def.meta), source: def.source === 'file' ? 'file' : 'generic' }, def };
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
        rec.standIn = false;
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
    rec.standIn = false;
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

  /**
   * 1 × 1 textures of the kinds the real ones will be, while genWorker.js makes those: a material
   * made meanwhile (a map build that goes on while its textures are made) has its final maps, so
   * the program it compiles is the one it draws with. Never drawn: buildMap waits for the warm-up
   * before its world goes into the scene, and complete() swaps the real ones in place.
   */
  function standIn(rec) {
    const def = rec.job?.def || defOf(rec.id);
    rec.def = def;
    rec.size = 0;
    rec.bytes = 0;
    rec.standIn = true;
    rec.textures = {
      map: makeDataTexture(new Uint8Array([128, 128, 128, 255]), 1, 4, true, 1, `${rec.id}:stand-in`),
      normal: makeDataTexture(new Uint8Array([128, 128]), 1, 2, false, 1, `${rec.id}:stand-in-normal`),
      orm: makeDataTexture(new Uint8Array([255, 217]), 1, 2, false, 1, `${rec.id}:stand-in-orm`),
    };
  }

  /**
   * Generate now, blocking, unless the surface already has textures (a cold getMaterial call).
   * While the worker has them in hand, stand-ins instead (standIn).
   */
  function ensure(idIn) {
    const rec = record(idIn);
    if (rec.textures && !rec.standIn) return rec;
    if (rec.job?.remote) {
      if (!rec.textures) standIn(rec);
      return rec;
    }
    for (let attempt = 0; attempt < 2 && (!rec.textures || rec.standIn); attempt++) {
      // A job the worker has (remote) cannot be finished here: this one is made now, and wins.
      const job = rec.job && !rec.job.remote ? rec.job : startJob(rec);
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
    isPhoto,
    loadPhoto,
    startJob,
    workerRequest,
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
