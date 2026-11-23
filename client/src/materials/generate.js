// Texture generation as plain jobs, with no three.js: one surface's maps (its generator, then
// bake.js) or one finish pack's. The library runs these jobs on the main thread (time-sliced, or
// to completion for a cold getMaterial); genWorker.js runs the very same jobs off it. The bytes a
// job makes depend only on the definition, the size and the seed, so both places make the same.

import { createToolkit } from './texkit/index.js';
import { bakeMaps, bakeNormal, bakeRgba } from './bake.js';
import { createJob } from './scheduler.js';
import { SURFACE_DEFAULTS } from './generic.js';
import { FINISH_PACKS } from './finishPacks.js';

export const META_DEFAULTS = Object.freeze({ ormRes: 0.5, depth: 0.002, normalStrength: 1, metal: false, coatMetal: 0, ao: 1, aoRadius: 0.02 });

/**
 * A surface definition from its module (surfaces/<id>.js), as the library's store keeps it.
 * @param {string} id @param {any} mod
 */
export function surfaceDefFromModule(id, mod) {
  if (!mod || typeof mod.generate !== 'function') throw new Error(`surfaces/${id}.js must export function* generate(tk, p)`);
  const base = SURFACE_DEFAULTS[id];
  return { meta: { ...META_DEFAULTS, tile: base.tile, res: base.res, ...(mod.meta || {}) }, generate: mod.generate, source: 'file' };
}

/**
 * The job that generates and bakes one surface's maps at `size` texels.
 * @param {{meta: any, generate: Function}} def @param {string} id @param {number} size
 * @param {ReturnType<import('./texkit/index.js').createFieldPool>} pool
 */
export function surfaceJob(def, id, size, pool) {
  const kit = createToolkit({ size, tile: def.meta.tile, seed: id, pool });
  const params = { id, size, tile: def.meta.tile, texel: def.meta.tile / size, meta: def.meta };
  function* run() {
    try {
      const maps = yield* def.generate(kit.tk, params);
      kit.assertStarted();
      return yield* bakeMaps(kit.tk, maps, def.meta);
    } finally {
      kit.release();
    }
  }
  return createJob(`surface:${id}`, run(), kit.assertStarted);
}

/**
 * The job that generates one finish pack at `size` texels.
 * @param {string} name @param {number} size @param {ReturnType<import('./texkit/index.js').createFieldPool>} pool
 */
export function packJob(name, size, pool) {
  const pack = FINISH_PACKS[name];
  const kit = createToolkit({ size, tile: pack.tile, seed: `finish:${name}`, pool });
  function* run() {
    try {
      const maps = yield* pack.generate(kit.tk);
      kit.assertStarted();
      if (maps.albedo) return { size, albedo: maps.albedo };
      const normal = yield* bakeNormal(kit.tk, maps.height, pack.depth, pack.strength);
      const mask = yield* bakeRgba(kit.tk, [maps.tone, maps.rough, maps.wear, 1]);
      return { size, normal, mask };
    } finally {
      kit.release();
    }
  }
  return createJob(`finish-pack:${name}`, run(), kit.assertStarted);
}

/** The typed arrays of a job's result, for a transfer list (each buffer once). */
export function resultBuffers(result) {
  const out = new Set();
  const visit = (v) => {
    if (!v) return;
    if (ArrayBuffer.isView(v)) out.add(v.buffer);
    else if (Array.isArray(v)) v.forEach(visit);
    else if (typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(result);
  return [...out];
}
