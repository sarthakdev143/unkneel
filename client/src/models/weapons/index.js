// ctx.weaponModels (CONTRACT 9.6): procedural models of the 11 weapons, the
// grenades, the knife and the loose reload props, at two LODs.
//
// This file is only the registry. Each model lives in its own file
// `<id>.js` next to this one (authoring guide: the top of `parts.js`) and is
// discovered through a lazy glob, so adding a model never means editing this
// file. A model that is missing, fails to import or throws while building is
// replaced by a shaped stand-in (`lib/standin.js`); building never throws for
// a known id.
//
// Built models are cached as templates per (id, lod): `build*Model` returns a
// fresh node tree that shares the template's geometry and materials.

import * as THREE from 'three';
import { WEAPONS, WEAPON_IDS } from '../../../../shared/weapons.js';
import { camoSpec, CAMO_WARMUP } from '../../../../shared/progression.js';
import { Kit, instantiate, BUDGET } from './lib/kit.js';
import { createFinishes, WEAPON_FINISHES } from './lib/finishes.js';
import { standinWeapon, standinEquipment } from './lib/standin.js';
import { model as fragModel } from './frag.js';

const EQUIPMENT_MODELS = Object.freeze(['frag', 'flash', 'smoke', 'knife', 'shell_12g', 'speedloader_44']);
const WARMUP_TIMEOUT_MS = 8000;

/**
 * Importers of the model files, keyed by path: lazy, except frag.js, which is
 * static here (flash and smoke import its fuze, so it is in this chunk anyway).
 * Under Vite this is a glob (one chunk per model, no entry for a file that does
 * not exist). Under plain Node (the tests) `import.meta.glob` does not exist
 * and the known ids are tried one by one instead.
 * @returns {Record<string, () => Promise<any>>}
 */
function modelLoaders() {
  try {
    // frag.js is statically imported by flash.js and smoke.js (its fuze), so it is in this chunk
    // already: a dynamic import of it is ineffective. Load it statically instead.
    const loaders = import.meta.glob(['./*.js', '!./index.js', '!./preview.js', '!./parts.js', '!./frag.js']);
    loaders['./frag.js'] = async () => ({ model: fragModel });
    return loaders;
  } catch {
    const here = import.meta.url;
    const dir = here.slice(0, here.lastIndexOf('/') + 1);
    const loaders = {};
    for (const id of [...WEAPON_IDS, ...EQUIPMENT_MODELS]) {
      const url = `${dir}${id}.js`;
      loaders[`./${id}.js`] = () => import(/* @vite-ignore */ url);
    }
    return loaders;
  }
}

/** Absent files are the normal case for the per-id fallback: only real failures are worth reporting. */
function isMissingModule(err) {
  const code = err && err.code;
  return code === 'ERR_MODULE_NOT_FOUND' || code === 'ENOENT';
}

/**
 * @param {{loaders?: Record<string, () => Promise<any>>, localFinishes?: boolean, prewarm?: boolean}} [options] dev / test
 *   overrides: the model importers, forcing the local stand-in finishes, skipping the background warm-up
 */
export function createWeaponModels(options = {}) {
  /** @type {any} */
  let ctx = null;
  const finishes = createFinishes();
  /** @type {Map<string, import('./parts.js').ModelSpec>} */
  const specs = new Map();
  /** @type {Map<string, {object: any, triangles: number, drawCalls: number, geometries: any[], missing: string[], standin: boolean, ms: number}>} */
  const templates = new Map();
  /** @type {Promise<void>|null} */
  let loading = null;
  const warned = new Set();
  /** @type {ReturnType<typeof setTimeout>|0} */
  let warmTimer = 0;

  function report(err) {
    if (ctx?.debug?.reportError) ctx.debug.reportError('weaponModels', err);
    else console.error('weaponModels', err);
  }

  function note(key, text) {
    if (warned.has(key)) return;
    warned.add(key);
    console.warn(`weaponModels: ${text}`);
  }

  function register(spec, path) {
    if (!spec || typeof spec.id !== 'string' || typeof spec.build !== 'function') {
      note(`bad:${path}`, `${path} exports no valid model spec ({ id, kind, build })`);
      return;
    }
    specs.set(spec.id, spec);
  }

  /** @type {{plain: THREE.BufferGeometry, skinned: THREE.BufferGeometry}|null} the camo warm-up's tiny shapes */
  let warmShapes = null;

  /**
   * Every camo program, to precompile (CONTRACT 9.6): for each pattern kind (CAMO_WARMUP), a mesh in
   * that kind's camo finish, and with `skinned` also a one-bone SkinnedMesh in it (the first-person rig
   * draws a finish shared by several meshes as one skinned mesh, a program of its own). Built from
   * the finishes, not from a gun, so it holds whatever guns are or are not loaded. Hidden; the caller
   * compiles it in its scene and drops it (the finishes and the shapes stay owned here).
   * With `lens`, the scope glass too (plain and skinned): a killcam (7.5) can put a scoped gun in the hands of a
   * player who never held one, and its glass would otherwise link on the frame it is first drawn.
   * @param {{skinned?: boolean, lens?: boolean}} [opts]
   * @returns {THREE.Group}
   */
  function buildCamoWarmup(opts = {}) {
    if (!warmShapes) {
      const plain = new THREE.BoxGeometry(0.01, 0.01, 0.01);
      const skinned = new THREE.BoxGeometry(0.01, 0.01, 0.01);
      const n = skinned.attributes.position.count;
      skinned.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(n * 4), 4));
      skinned.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
      warmShapes = { plain, skinned };
    }
    const group = new THREE.Group();
    group.name = 'camo-warmup';
    group.visible = false;
    for (const camo of CAMO_WARMUP) {
      const material = finishes.get('polymer', { camo });
      const mesh = new THREE.Mesh(warmShapes.plain, material);
      mesh.name = `camo-warmup:${camo}`;
      group.add(mesh);
      if (!opts.skinned) continue;
      const bone = new THREE.Bone();
      const skin = new THREE.SkinnedMesh(warmShapes.skinned, material);
      skin.name = `camo-warmup:${camo}:skinned`;
      skin.add(bone);
      skin.bind(new THREE.Skeleton([bone]));
      group.add(skin);
    }
    if (opts.lens) {
      const glass = finishes.get('glass_lens');
      const mesh = new THREE.Mesh(warmShapes.plain, glass);
      mesh.name = 'camo-warmup:glass_lens';
      group.add(mesh);
      const bone = new THREE.Bone();
      const skin = new THREE.SkinnedMesh(warmShapes.skinned, glass);
      skin.name = 'camo-warmup:glass_lens:skinned';
      skin.add(bone);
      skin.bind(new THREE.Skeleton([bone]));
      group.add(skin);
    }
    return group;
  }

  function dropTemplates() {
    for (const t of templates.values()) for (const g of t.geometries) g.dispose();
    templates.clear();
  }

  /** Import every model file once; failures are reported and leave that id on its stand-in. */
  function load() {
    if (loading) return loading;
    const loaders = options.loaders || modelLoaders();
    loading = Promise.all(
      Object.entries(loaders).map(async ([path, loader]) => {
        try {
          const mod = await loader();
          if (mod.model) register(mod.model, path);
          if (Array.isArray(mod.models)) for (const spec of mod.models) register(spec, path);
          if (!mod.model && !Array.isArray(mod.models)) note(`empty:${path}`, `${path} exports neither \`model\` nor \`models\``);
        } catch (err) {
          if (!isMissingModule(err)) report(new Error(`model file ${path} failed to load: ${err && err.message}`));
        }
      }),
    ).then(() => {
      // Anything built before the files arrived was a stand-in.
      dropTemplates();
    });
    return loading;
  }

  /**
   * A camo: the stock template with its alloy and polymer finishes swapped for the camo's (getFinish
   * `camo`: the pattern, on the same shader program as stock): no geometry is built, so the first
   * sight of a (weapon, camo) pair at a spawn only instantiates. Cached per (id, lod, camo id), at
   * most one per camo of the list; the stock template owns the geometry.
   */
  function camoTemplate(id, kind, lod, camo) {
    const key = `${kind}:${id}@${lod}#${camo}`;
    let t = templates.get(key);
    if (t) return t;
    const stock = template(id, kind, lod);
    if (stock.standin || !stock.camo || stock.camo.size === 0) return stock;
    const t0 = globalThis.performance ? performance.now() : 0;
    const object = instantiate(stock.object);
    const swapped = new Map();
    object.traverse((o) => {
      if (!o.isMesh) return;
      const info = stock.camo.get(o.material);
      if (!info) return;
      let mat = swapped.get(o.material);
      if (!mat) {
        mat = finishes.get(info.finishId, { ...(info.opts || {}), camo });
        swapped.set(o.material, mat);
      }
      o.material = mat;
    });
    t = { ...stock, object, geometries: [], camo: null, ms: globalThis.performance ? performance.now() - t0 : 0 };
    templates.set(key, t);
    return t;
  }

  /**
   * Lod 1 merges every part into the body's two meshes, so a remote soldier's magazine could not
   * leave the gun. The reload split is a second build of the model with the magazine kept on its
   * node in one finish, grafted into the template hidden (`userData.reloadSplit`): the body
   * without the magazine, and the magazine. It is one draw call more than the whole model (whose
   * meshes get `userData.reloadWhole`), uses only the whole model's materials (a camo swaps them
   * alike), and a soldier shows it instead of the whole model while it reloads (characters).
   */
  function graftReloadSplit(id, def, spec, built) {
    const kit = new Kit({ id, kind: 'weapon', lod: 1, def, finishes, keepPart: 'mag' });
    spec.build(kit);
    const split = kit.assemble();
    const meshes = [];
    split.object.traverse((o) => {
      if (o.isMesh) meshes.push(o);
    });
    const group = built.object;
    const mag = group.userData.parts.mag;
    if (!mag || !meshes.some((o) => o.parent.name === 'mag')) {
      for (const g of split.geometries) g.dispose();
      return;
    }
    for (const o of group.children) if (o.isMesh) o.userData.reloadWhole = true;
    for (const o of meshes) {
      const onMag = o.parent.name === 'mag';
      if (onMag) {
        // The camo (and the finishes' detail) reads the object-space position: keep the loose
        // magazine's vertices in weapon space, where the whole model's merged magazine has them,
        // and offset the mesh instead, so nothing on it shifts when a soldier swaps the split in.
        const at = o.parent.position;
        o.geometry.translate(at.x, at.y, at.z);
        o.position.set(-at.x, -at.y, -at.z);
      }
      o.removeFromParent();
      o.visible = false;
      o.name = `${o.name}:split`;
      o.userData.reloadSplit = true;
      (onMag ? mag : group).add(o);
    }
    built.geometries.push(...split.geometries);
    for (const [material, info] of split.camo) if (!built.camo.has(material)) built.camo.set(material, info);
  }

  /** @param {string|null} [camo] a camo id that draws a pattern (camoSpec); null builds the model's own colours */
  function template(id, kind, lod, camo = null) {
    if (camo !== null) return camoTemplate(id, kind, lod, camo);
    const key = `${kind}:${id}@${lod}`;
    let t = templates.get(key);
    if (t) return t;
    const t0 = globalThis.performance ? performance.now() : 0;
    const def = kind === 'weapon' ? WEAPONS[id] : null;
    const spec = specs.get(id);
    let built = null;
    if (spec && (spec.kind || 'weapon') === kind) {
      try {
        const kit = new Kit({ id, kind, lod, def, finishes });
        spec.build(kit);
        built = kit.assemble();
        if (built.missing.length) note(`missing:${key}`, `model "${id}" lod ${lod} lacks ${built.missing.join(', ')} (filled with defaults)`);
      } catch (err) {
        report(new Error(`model "${id}" failed to build (stand-in used): ${err && err.message}`));
        built = null;
      }
    }
    if (built && kind === 'weapon' && lod === 1 && def.parts.includes('mag')) {
      try {
        graftReloadSplit(id, def, spec, built);
      } catch (err) {
        report(new Error(`model "${id}" lod 1 reload split failed (the merged model is kept): ${err && err.message}`));
      }
    }
    const standin = !built;
    if (!built) {
      const kit = new Kit({ id, kind, lod, def, finishes });
      if (kind === 'weapon') standinWeapon(kit);
      else standinEquipment(kit);
      built = kit.assemble();
    }
    const budget = BUDGET[lod];
    if (built.triangles > budget.triangles || built.drawCalls > budget.drawCalls) {
      note(`budget:${key}`, `model "${id}" lod ${lod} is over budget: ${built.triangles} triangles / ${built.drawCalls} draw calls (limit ${budget.triangles} / ${budget.drawCalls})`);
    }
    t = { ...built, standin, ms: globalThis.performance ? performance.now() - t0 : 0 };
    templates.set(key, t);
    return t;
  }

  /**
   * Build every template in the background, one per timer tick, cheapest
   * first: the code is JIT-warm before the big models come, and the first
   * spawn (two first-person weapons) or the first sight of an enemy weapon
   * only instantiates. Not an animation: it runs once and stops.
   */
  function warmUp() {
    clearTimeout(warmTimer);
    const queue = [];
    for (const lod of [1, 0]) for (const id of EQUIPMENT_MODELS) queue.push([id, 'equipment', lod]);
    const byWeight = [...WEAPON_IDS].sort((a, b) => WEAPONS[a].length - WEAPONS[b].length);
    for (const lod of [1, 0]) for (const id of byWeight) queue.push([id, 'weapon', lod]);
    const step = () => {
      warmTimer = 0;
      const job = queue.shift();
      if (!job) return;
      try {
        template(job[0], job[1], job[2]);
      } catch (err) {
        report(err);
      }
      warmTimer = setTimeout(step, 0);
    };
    warmTimer = setTimeout(step, 0);
  }

  /**
   * @param {import('../../../../shared/types.js').WeaponId} id
   * @param {{lod?: 0|1, camo?: string}} [opts] camo: an equipped camo id (stock, unknown or none = the model's own colours)
   * @returns {import('three').Group} a fresh instance; geometry and materials are shared
   */
  function buildWeaponModel(id, opts = {}) {
    if (!WEAPONS[id]) throw new Error(`unknown weapon "${id}"`);
    const camo = camoSpec(opts.camo)?.id ?? null;
    return instantiate(template(id, 'weapon', opts.lod === 1 ? 1 : 0, camo).object);
  }

  /**
   * @param {'frag'|'flash'|'smoke'|'knife'|'shell_12g'|'speedloader_44'} id
   * @param {{lod?: 0|1}} [opts]
   * @returns {import('three').Group}
   */
  function buildEquipmentModel(id, opts = {}) {
    return instantiate(template(String(id), 'equipment', opts.lod === 1 ? 1 : 0).object);
  }

  return {
    async init(context) {
      ctx = context;
      finishes.setContext(ctx, { forceLocal: !!options.localFinishes });
      await load();
      // Generate the finish textures now instead of on the first weapon the player sees (CONTRACT 9.5).
      const materials = options.localFinishes ? null : ctx?.materials;
      if (materials && typeof materials.warmup === 'function') {
        try {
          let timer = 0;
          const timeout = new Promise((resolve) => {
            timer = setTimeout(resolve, WARMUP_TIMEOUT_MS);
          });
          await Promise.race([materials.warmup(WEAPON_FINISHES.map((f) => `finish:${f}`)), timeout]);
          clearTimeout(timer);
        } catch (err) {
          report(err);
        }
      }
      if (options.prewarm !== false) warmUp();
    },
    buildWeaponModel,
    buildEquipmentModel,
    buildCamoWarmup,
    listModels: () => [...WEAPON_IDS, ...EQUIPMENT_MODELS],
    /**
     * Private (tests and the dev preview): build statistics of one model.
     * @returns {{triangles: number, drawCalls: number, standin: boolean, missing: string[], ms: number}}
     */
    statsFor(id, lod = 0) {
      const t = template(id, WEAPONS[id] ? 'weapon' : 'equipment', lod === 1 ? 1 : 0);
      return { triangles: t.triangles, drawCalls: t.drawCalls, standin: t.standin, missing: t.missing, ms: t.ms };
    },
    /** Private (tests): how many templates are cached (stock and camo; bounded by the model and camo lists). */
    cacheSize: () => templates.size,
    dispose() {
      warmShapes?.plain.dispose();
      warmShapes?.skinned.dispose();
      warmShapes = null;
      clearTimeout(warmTimer);
      warmTimer = 0;
      dropTemplates();
      finishes.dispose();
      specs.clear();
      loading = null;
    },
  };
}
