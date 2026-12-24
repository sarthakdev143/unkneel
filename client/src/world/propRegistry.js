// The prop visual registry: finds the builder of every catalogue prop, runs it
// through the toolkit and keeps the resulting models.
//
// Builders live one per file in props/<propId>.js and are picked up by a lazy
// glob (a file added later needs no change here; a file that is missing or
// fails to load costs nothing and falls back to the stand-in). Under Node and
// esbuild, where import.meta.glob does not exist, the same files are reached
// with a variable import.

import { PROPS, PROP_IDS } from '../../../shared/props.js';
import { createPropKit } from './props/toolkit.js';
import { buildStandin } from './props/lib/standin.js';
import { measureFit } from './propFit.js';
import * as mooringBollard from './props/mooring_bollard.js';
import * as fenceChainlink from './props/fence_chainlink.js';
import * as hesco from './props/hesco.js';

/** Yielded by a model's build steps when the next step cannot be interrupted and wants a slice of its own. */
const FRESH = 'fresh';

/** Props another builder imports statically (they are in this chunk already), so their module is the loader. */
const STATIC_BUILDERS = {
  './props/mooring_bollard.js': mooringBollard,
  './props/fence_chainlink.js': fenceChainlink,
  './props/hesco.js': hesco,
};

/** @type {Record<string, () => Promise<any>>|null} */
let viteLoaders = null;
try {
  viteLoaders = import.meta.glob([
    './props/*.js',
    '!./props/toolkit.js',
    '!./props/mooring_bollard.js',
    '!./props/fence_chainlink.js',
    '!./props/hesco.js',
  ]);
} catch {
  viteLoaders = null;
}

async function importBuilder(id) {
  const path = `./props/${id}.js`;
  if (STATIC_BUILDERS[path]) return STATIC_BUILDERS[path];
  if (viteLoaders) {
    const load = viteLoaders[path];
    return load ? load() : null;
  }
  try {
    return await import(/* @vite-ignore */ path);
  } catch (err) {
    // A file that is simply not there is the normal case for a prop without a builder.
    if (err && (err.code === 'ERR_MODULE_NOT_FOUND' || /Cannot find module|Failed to (fetch|resolve)/.test(String(err.message)))) return null;
    throw err;
  }
}

/**
 * @param {object} env
 * @param {(source: string, err: unknown) => void} env.report
 * @param {(surfaceId: string) => number} env.tileSize
 * @param {() => {time: {value: number}, windDir: {value: any}, windStrength: {value: number}}} env.uniforms
 */
export function createPropRegistry(env) {
  /** @type {Map<string, {build: Function, meta: object, prepare: Function|null, source: 'file'|'standin'}>} */
  const builders = new Map();
  /** @type {Map<string, Promise<void>>} */
  const loading = new Map();
  /** @type {Map<string, import('./props/toolkit.js').PropModel>} */
  const models = new Map();
  /** @type {Map<string, object>} */
  const fits = new Map();
  const failed = new Set();

  function load(id) {
    let p = loading.get(id);
    if (!p) {
      p = importBuilder(id)
        .then((mod) => {
          if (mod && typeof mod.build === 'function') {
            builders.set(id, { build: mod.build, meta: mod.meta || {}, prepare: typeof mod.prepare === 'function' ? mod.prepare : null, source: 'file' });
            // A stand-in built before the file arrived (buildProp during boot) must not outlive it.
            for (const key of [...models.keys()]) if (key.startsWith(`${id}|`)) models.delete(key);
            fits.delete(id);
          } else if (mod) env.report('environment', new Error(`props/${id}.js exports no build(kit, opts)`));
        })
        .catch((err) => env.report(`environment: props/${id}.js`, err));
      loading.set(id, p);
    }
    return p;
  }

  const STANDIN = { build: buildStandin, meta: {}, prepare: null, source: 'standin' };

  /** The kit packs in use, per kit id (kits/pack.js, CONTRACT 9.7): a kit prop is its pack's mesh. */
  /** @type {Map<string, import('./kits/pack.js').KitPack>} */
  const kitPacks = new Map();

  /** A kit prop's builder: its pack's geometry on the pack's atlas material, the atlas UVs as they are. */
  function kitEntry(id) {
    const pack = kitPacks.get(PROPS[id].kit);
    const geometry = pack?.geometries.get(id);
    if (!geometry) return null;
    return {
      build: (kit) => {
        // Kit glass (windows, shopfronts, glazed doors) casts no shadow, as file-prop glass
        // does not: one atlas mesh per prop cannot separate pane from frame, and the wall
        // around the opening casts anyway. Kit rock skins cast none either: a non-colliding
        // nature kit prop is a scanned face seated proud of a rock face that casts behind it
        // (bluestone's 156 skins were 178,800 of its LOD0 shadow triangles; CONTRACT 9.4).
        const def = PROPS[id];
        const noShadow = def.surface === 'glass' || (def.category === 'nature' && !def.collide);
        kit.mesh(kit.custom(pack.material, `kit:${pack.kit}:${pack.lod}`, noShadow ? { shadow: false } : {}), geometry, { uvShift: [0, 0] });
      },
      meta: {},
      prepare: null,
      source: 'kit',
    };
  }

  function entry(id) {
    if (PROPS[id]?.kit) return kitEntry(id) || STANDIN;
    return builders.get(id) || STANDIN;
  }

  /**
   * Build one model in steps: the builder file's own one-off work (`prepare`: painting a
   * texture), then build() (which only records the shapes, but is one uninterruptible call and
   * so asks for a slice of its own by yielding FRESH), then one shape and a few dozen shaded
   * vertices per step. The return value is the finished model.
   */
  function* construct(id, variant, shape, text, seed, withBuilder) {
    const def = PROPS[id];
    if (withBuilder.prepare) yield* withBuilder.prepare();
    yield FRESH;
    const kit = createPropKit({ def, variant, text, seed, shape, meta: withBuilder.meta, uniforms: env.uniforms(), tileSize: env.tileSize });
    withBuilder.build(kit, { def, variant, text, seed, shape });
    yield FRESH;
    return yield* kit.finalizeSteps();
  }

  /** The same, falling back to the stand-in (and reporting once) when the builder throws. */
  function* constructSafe(id, variant, shape, text, seed) {
    try {
      return yield* construct(id, variant, shape, text, seed, entry(id));
    } catch (err) {
      if (!failed.has(id)) {
        failed.add(id);
        env.report(`environment: prop builder "${id}"`, err);
      }
      return yield* construct(id, variant, shape, text, seed, STANDIN);
    }
  }

  /** Start (or find) a model. @returns {{key: string, model?: any, steps?: Generator<any, any, void>}|null} */
  function begin(id, variant, shape, extra) {
    const def = PROPS[id];
    if (!def) return null;
    const text = extra.text || '';
    const key = `${id}|${variant}|${shape}|${text}`;
    const model = models.get(key);
    if (model) return { key, model };
    return { key, steps: constructSafe(id, variant, shape, text, extra.seed ?? 7) };
  }

  function keep(id, key, model) {
    models.set(key, model);
    // The fit of the first model of a prop is measured when somebody asks (it costs a few ms of rays).
    if (!fits.has(id)) fits.set(id, { id, source: failed.has(id) ? 'standin' : entry(id).source, model, report: null });
    return model;
  }

  function fitOf(f) {
    if (!f.report) f.report = { id: f.id, source: f.source, ...measureFit(PROPS[f.id], f.model) };
    return f.report;
  }

  return {
    /** Load the builder files of these prop ids (all of them by default). Never rejects. */
    preload(ids = PROP_IDS) {
      return Promise.all(ids.filter((id) => PROPS[id]).map(load)).then(() => undefined);
    },
    /**
     * Draw the props of these kits from these packs (kits/pack.js). Models made from another pack of
     * the same kit (another LOD) are dropped, so the next model() makes them again.
     * @param {Array<import('./kits/pack.js').KitPack>} packs
     */
    useKits(packs) {
      for (const pack of packs) {
        if (kitPacks.get(pack.kit) === pack) continue;
        kitPacks.set(pack.kit, pack);
        for (const key of [...models.keys()]) if (PROPS[key.slice(0, key.indexOf('|'))]?.kit === pack.kit) models.delete(key);
        for (const id of [...fits.keys()]) if (PROPS[id]?.kit === pack.kit) fits.delete(id);
      }
    },
    /** 'file' | 'kit' | 'standin' for a known id (after preload), null for an unknown one. */
    source: (id) => (PROPS[id] ? entry(id).source : null),
    meta: (id) => entry(id).meta,
    hasBuilder: (id) => !!PROPS[id],

    /**
     * The model of one prop variation, built once and kept.
     * @param {string} id @param {string} variant @param {number} shape
     * @param {{text?: string, seed?: number}} [extra] only matters to builders that read opts.text / opts.seed
     * @returns {import('./props/toolkit.js').PropModel|null} null for an unknown id
     */
    model(id, variant, shape = 0, extra = {}) {
      const job = begin(id, variant, shape, extra);
      if (!job) return null;
      if (job.model) return job.model;
      let r = job.steps.next();
      while (!r.done) r = job.steps.next();
      return keep(id, job.key, r.value);
    },
    /**
     * The same, spread over time slices.
     * @param {ReturnType<import('./util.js').createSlicer>} slicer
     * @returns {Promise<import('./props/toolkit.js').PropModel|null>} null for an unknown id or when cancelled
     */
    async modelSliced(id, variant, shape, slicer) {
      const job = begin(id, variant, shape, {});
      if (!job) return null;
      if (job.model) return job.model;
      let r = job.steps.next();
      while (!r.done) {
        if (r.value === FRESH) {
          if (await slicer.fresh()) return null;
        } else if (slicer.due() && (await slicer.pause())) return null;
        r = job.steps.next();
      }
      // Another caller may have finished the same model meanwhile: keep one.
      return models.get(job.key) || keep(id, job.key, r.value);
    },
    /** Fit reports (propFit.js) of every prop built so far (dev command `environment.fit`). */
    fitReport: () => [...fits.values()].map(fitOf),
    dispose() {
      models.clear();
      fits.clear();
    },
  };
}
