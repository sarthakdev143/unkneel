// ctx.environment (CONTRACT 9.7): turns a MapDef into what the player sees.
//
//   buildMap     static world (one merged, light-baked mesh per surface), ramps,
//                opening trim and copings, every prop, static decals, cables,
//                light fixtures, water and the backdrop beyond the walls;
//                time-sliced, cancellable, with labelled progress
//   buildProp    one catalogue prop as a stand-alone object (the prop registry)
//   getSkyVisibility   baked sky visibility at a point, for the viewmodel, fx
//                and the engine's exposure
//
// Layout: staticWorld.js (mesher) + worldTrim.js + lightBake.js; propRegistry.js
// + propPlacer.js + props/ (toolkit and one file per prop); decals.js with its
// atlas; cables.js, fixtures.js, water.js, backdrop.js; materialAccess.js is
// the only place that talks to ctx.materials.

import * as THREE from 'three';
import { EV } from '../../../shared/events.js';
import { RENDER_ORDER } from '../../../shared/constants.js';
import { PROPS, PROP_IDS } from '../../../shared/props.js';
import { createWorld } from '../../../shared/sim/world.js';
import { createSlicer } from './util.js';
import { createMaterialAccess } from './materialAccess.js';
import { buildTrimSolids } from './worldTrim.js';
import { bakeSamples, createBaker, createSkyField } from './lightBake.js';
import { ASSET_WAIT_MS, indoorAmbient, loadMesher, meshWorld, worldSurfaces } from './worldAsset.js';

/** The world assets' chunk (assetCodec.js), asked for at init so a build never waits on it. */
let codecLoad = null;
const codec = () => (codecLoad ||= import('./assetCodec.js'));
/** The browser's loader of the world assets, in that chunk. */
const loadWorldAsset = (mapDef, rays, opts) => codec().then((c) => c.loadWorldAsset(mapDef, rays, opts));
import { createPropRegistry } from './propRegistry.js';
import { buildSingleProp, emitMarkings, placeProps } from './propPlacer.js';
import { createDecalLayer } from './decals.js';
import { dropDecalPainter, spawnDecalPainter } from './decalAtlas.js';
import { buildCables } from './cables.js';
import { buildFixtures } from './fixtures.js';
import { buildWater } from './water.js';
import { backdropSurfaces, buildBackdrop } from './backdrop.js';

/** Draw calls the contract gives to props, decals, water, cables, fixtures and backdrop together. */
const DRESSING_DRAW_BUDGET = 110;
/** CONTRACT 9.7: triangles of everything the environment draws for one map. */
const TRIANGLE_BUDGET = 450000;
/** Of those, kept for decals (2), cables (1), fixtures (2), water (1) and the backdrop (terrain, three surfaces, tree cards, plumes: 6). */
const RESERVED_DRAWS = 12;
const DEFAULT_BAKE_RAYS = 16;
/**
 * The longest a build waits for its textures at the end (step 5). Far over any real warm-up (the
 * texture worker hands over to the main thread after ANSWER_MS of silence): a stuck one must not
 * strand the loading screen, so the map goes in and the textures follow when they come.
 */
const WARM_WAIT_MS = 20000;
/** How often the build's waits (its textures, its final compile) look for a cancel, milliseconds (load-2 review). */
const CANCEL_POLL_MS = 50;

/**
 * @param {{loadWorldAsset?: ((mapDef: any, rays: number, opts?: {wanted: () => boolean}) => Promise<any>)|null, warmWaitMs?: number, importMesher?: () => Promise<any>, mesherRetryMs?: number, decalLayer?: typeof createDecalLayer}} [options]
 *   the loader of the build-time world assets (assetCodec.js; tests inject one, null turns the fast
 *   path off); the cap on the wait for the textures (WARM_WAIT_MS); the mesher chunk's import and
 *   retry delay (worldAsset.loadMesher; tests script failures); the decal layer's maker (tests wrap it)
 */
export function createEnvironment(options = {}) {
  const worldAssets = options.loadWorldAsset === undefined ? loadWorldAsset : options.loadWorldAsset;
  /** The mesher chunk, asked for once per environment (again after a failure). */
  let mesherLoad = null;
  const mesher = () => {
    if (!mesherLoad) {
      const load = loadMesher(options.importMesher, options.mesherRetryMs);
      mesherLoad = load;
      load.catch(() => {
        if (mesherLoad === load) mesherLoad = null;
      });
    }
    return mesherLoad;
  };
  /** @type {any} */
  let ctx = null;
  let buildToken = 0;
  /** @type {{world: any, field: ReturnType<typeof createSkyField>}|null} */
  let sky = null;
  /** @type {Array<() => void>} */
  const subscriptions = [];
  /**
   * PLAY pressed on Home (a Quick Play asked for, not cancelled): its match load takes Home's build over
   * when the server answers (`loading`), up to seconds later. Cleared as a build starts on Home.
   */
  let quickPlayAsked = false;
  /** Geometries and textures of objects handed out by buildProp(). */
  const loose = [];
  /** Used when no engine provides the shared wind uniforms. */
  const localUniforms = { time: { value: 0 }, windDir: { value: new THREE.Vector2(1, 0) }, windStrength: { value: 0.3 } };
  const uniforms = () => {
    const u = ctx?.engine?.uniforms;
    return u && u.time && u.windDir && u.windStrength ? u : localUniforms;
  };
  const report = (source, err) => {
    if (ctx?.debug?.reportError) ctx.debug.reportError(source, err);
    else console.error(source, err);
  };
  const access = createMaterialAccess(() => ctx);
  const registry = createPropRegistry({ report, tileSize: access.tileSize, uniforms });
  /** @type {Promise<void>} resolves when every prop builder file has been tried */
  let propsReady = Promise.resolve();
  let lastBuild = null;

  const quality = () => {
    try {
      return ctx?.engine?.getQuality?.()?.params || null;
    } catch {
      return null;
    }
  };

  function skyFor(world) {
    if (!world) return null;
    if (!sky || sky.world !== world) sky = { world, field: createSkyField(world) };
    return sky.field;
  }

  /**
   * @param {import('../../../shared/types.js').MapDef} mapDef
   * @param {{onProgress?: (fraction: number, label: string) => void, isCancelled?: () => boolean}} [opts]
   * @returns {Promise<any>} MapHandle, or null when cancelled
   */
  async function buildMap(mapDef, opts = {}) {
    const started = performance.now();
    const token = ++buildToken;
    const onProgress = (fraction, label) => {
      try {
        opts.onProgress?.(fraction, label);
      } catch (err) {
        report('environment: onProgress', err);
      }
    };
    const slicer = createSlicer(() => token !== buildToken || !!opts.isCancelled?.());
    /** This build is gone: cancelled by its caller, or superseded by a newer build. */
    const gone = () => token !== buildToken || !!opts.isCancelled?.();
    /**
     * Wait for `promise`, at most `capMs`, and no longer than this build lives (a cancelled build never
     * keeps the next one waiting behind it: CrazyGames' early world superseded by another map).
     * @returns {Promise<'done'|'timeout'|'cancelled'>}
     */
    const waitFor = (promise, capMs) =>
      new Promise((resolve) => {
        let poll = 0;
        let cap = 0;
        const end = (r) => {
          clearInterval(poll);
          clearTimeout(cap);
          resolve(r);
        };
        poll = setInterval(() => gone() && end('cancelled'), CANCEL_POLL_MS);
        cap = setTimeout(() => end('timeout'), capMs);
        promise.then(() => end('done'), () => end('done'));
      });
    /** Wall-clock milliseconds per step of the build, in order (the build report's profile). */
    const phases = [];
    let phaseAt = started;
    const phase = (name) => {
      const t = performance.now();
      phases.push([name, Math.round(t - phaseAt)]);
      phaseAt = t;
    };
    env.current?.dispose();
    env.current = null;

    const group = new THREE.Group();
    group.name = `map:${mapDef.id}`;
    /** Everything this build created and must free: on cancel, on failure and in MapHandle.dispose(). */
    const owned = { geometries: [], textures: [], materials: [], updates: [] };
    let disposed = false;
    const disposeAll = () => {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const g of owned.geometries) g.dispose();
      for (const t of owned.textures) t.dispose();
      for (const m of owned.materials) m.dispose();
      owned.updates.length = 0;
      group.clear();
    };
    const add = (object) => {
      if (object) group.add(object);
    };
    /** Compile what the group holds so far, not waited for: the final precompile finds it done. */
    const precompileEarly = () => {
      try {
        ctx?.engine?.precompile?.(group)?.catch?.(() => undefined);
      } catch (err) {
        report('environment: precompile', err);
      }
    };
    const adopt = (part) => {
      if (!part) return;
      for (const o of part.objects || []) add(o);
      owned.geometries.push(...(part.geometries || []));
      owned.textures.push(...(part.textures || []));
      owned.materials.push(...(part.materials || []));
      if (part.update) owned.updates.push(part.update);
    };
    /**
     * A build started on Home (the app's state was `menu` as it began) has its decal atlas painted in a
     * worker (step 4) while it is still Home's (`menu` when the atlas is packed, and no PLAY pressed). One
     * started anywhere else (boot, a match load), or a Home build PLAY was pressed during before its atlas
     * (its match load takes the build over), has the page paint it, as before: no frame there to protect,
     * and a worker painting under a match load made it 0.4 s later than main's (PLAY early in the build,
     * home-salvage); on a busy laptop a worker's start made a returning player's build 0.3-0.4 s longer
     * (home-smooth review).
     */
    const home = ctx?.app?.getState?.() === 'menu';
    if (home) quickPlayAsked = false;
    const homeStill = () => home && !quickPlayAsked && ctx?.app?.getState?.() === 'menu';
    /** The decal layer (step 3 on): a paint worker it spawned ahead is let go if the build ends without it. */
    let decals = null;

    try {
      // The build-time mesh and light of this map (worldAsset.js), fetched while the materials and the
      // prop models are made; checked against this build's own keys when the mesher is due.
      // Wanted until this build decides without it (late) or is superseded: the loader then decodes nothing.
      let assetWanted = true;
      const wanted = () => assetWanted && token === buildToken && !opts.isCancelled?.();
      const assetRays = quality()?.aoBakeSamples ?? DEFAULT_BAKE_RAYS;
      /** @type {Promise<any>|null} */
      const assetLoad =
        worldAssets
          ? Promise.resolve()
              .then(() => worldAssets(mapDef, assetRays, { wanted }))
              .catch(() => null)
          : null;
      // The code path will need the mesher: ask for its chunk now, not when the mesher is due. One
      // request (with its one retry) per build: a failure here is this build's answer.
      let buildMesher = null;
      const getMesher = () => (buildMesher ||= mesher());
      const needMesher = () => getMesher().catch(() => undefined);
      // ---- 0. materials (first: the worker starts on them before anything else) --
      onProgress(0, 'Generating materials');
      // The decal atlas's paint worker starts (and loads its face) while the world is made: Home's builds only.
      if (home) spawnDecalPainter();
      slicer.stage = 'trim';
      const trims = buildTrimSolids(mapDef);
      if (!assetLoad) needMesher();
      else {
        // Missing, or not this build's (its keys): the mesher is certain, so it starts loading now.
        assetLoad.then(async (a) => {
          if (!a) return needMesher();
          const c = await codec().catch(() => null);
          if (!c || !c.assetMatches(a, mapDef, trims, (id) => access.tileSize(id), assetRays, indoorAmbient(mapDef))) needMesher();
          return undefined;
        });
      }
      // The world's own surfaces (and the backdrop's, and the finishes every map's props use) are
      // known now: their textures are made from here on (in the texture worker where there is one),
      // while this build goes on. Materials made before they are in carry stand-ins of the same kinds
      // (materials/library.js), so the programs compiled early below are the ones drawn with; the
      // world goes into the scene only once every texture is in (step 5).
      const warm = new Set(worldSurfaces(mapDef, trims));
      warm.add('finish:rubber').add('finish:paint').add('finish:steel_worn');
      for (const id of backdropSurfaces(mapDef)) warm.add(id);
      /** @type {Promise<unknown>[]} */
      const warming = [];
      /**
       * The finishes' warm-ups. A finish's detail pack is made on the main thread, and one asked for
       * before its pack is in makes the pack inside the slice that asked (99-213 ms a pack under Node,
       * a 224 ms 'props' slice for Drydock: home-smooth). So finishes are warmed apart from the
       * surfaces (never queued behind the texture worker's), and waited for before the props.
       * @type {Promise<unknown>[]}
       */
      const finishWarming = [];
      let warmStage = true;
      const warmOne = (ids, progress) =>
        Promise.resolve()
          // Gone, the warm-up makes nothing more here (its worker requests are dropped: finally).
          .then(() => ctx?.materials?.warmup?.(ids, progress, { isCancelled: gone }))
          .catch((err) => report('environment: materials.warmup', err));
      const warmup = (ids, from, span) => {
        const finishes = ids.filter((id) => id.startsWith('finish:'));
        const others = ids.filter((id) => !id.startsWith('finish:'));
        if (finishes.length > 0) {
          const p = warmOne(finishes, null);
          finishWarming.push(p);
          warming.push(p);
        }
        if (others.length > 0) {
          // Its progress is shown while the build has nothing newer to say (a prop model's warm-up,
          // span 0, says nothing: the line never steps back to its start).
          warming.push(warmOne(others, span > 0 ? (f) => warmStage && onProgress(from + span * f, 'Generating materials') : null));
        }
      };
      warmup([...warm], 0, 0.28);
      if (await slicer.pause()) return null;
      phase('materials (started)');
      // The app's collision world when it is this map's; otherwise (previews, tests) a private one for the bake.
      slicer.stage = 'collision world';
      const world = ctx?.world && ctx.world.mapDef === mapDef ? ctx.world : createWorld(mapDef);
      if (await slicer.pause()) return null;
      phase('collision');
      // The prop builder files (loading since init) are wanted from here on.
      slicer.stage = 'materials';
      slicer.suspend();
      await propsReady;
      slicer.resume();
      if (await slicer.pause()) return null;
      phase('prop files');

      // Prop models (sliced), so placing them builds none in one go; the surfaces and finishes they
      // use join the warm-up. While the world asset downloads they fill the wait; the rest are made
      // after the world meshes, whose programs then compile behind them.
      const used = new Map();
      for (const inst of mapDef.props) {
        const def = PROPS[inst.type];
        if (!def) continue;
        const meta = registry.meta(inst.type);
        const shapes = Math.max(1, meta.shapes | 0);
        const key = `${inst.type}|${meta.variantTint ? def.variants[0] : inst.variant}|${shapes > 1 ? (inst.seed >>> 0) % shapes : 0}`;
        if (!used.has(key)) used.set(key, { id: inst.type, variant: meta.variantTint ? def.variants[0] : inst.variant, shape: shapes > 1 ? (inst.seed >>> 0) % shapes : 0 });
      }
      const models = [...used.values()];
      const propWarm = new Set();
      let nextModel = 0;
      /** Build models until `stop()` or none is left. @returns {Promise<boolean>} false when cancelled */
      const buildModels = async (stop) => {
        while (nextModel < models.length && !stop()) {
          const u = models[nextModel++];
          slicer.stage = `prop models: ${u.id}`;
          const model = await registry.modelSliced(u.id, u.variant, u.shape, slicer);
          if (slicer.cancelled) return false;
          const fresh = [];
          for (const part of model?.parts || []) {
            const id = access.warmId(part.desc);
            if (id && !warm.has(id) && !propWarm.has(id)) {
              propWarm.add(id);
              fresh.push(id);
            }
          }
          // What this model is drawn with is warmed now, not after the last model: its pack is made
          // (and its surfaces sent to the texture worker) while the rest of the build goes on.
          if (fresh.length > 0) warmup(fresh, 0, 0);
          if (slicer.due() && (await slicer.pause())) return false;
        }
        return true;
      };
      if (assetLoad) {
        let settled = false;
        assetLoad.then(() => (settled = true));
        if (!(await buildModels(() => settled))) return null;
        phase('prop models (asset wait)');
      }

      // ---- 1. static world -----------------------------------------------------
      warmStage = false;
      onProgress(0.28, 'Building geometry');
      slicer.stage = 'mesher';
      const tileSize = (id) => access.tileSize(id);
      // The ray count of the preset in force: the light asset must have been baked with it.
      const rays = quality()?.aoBakeSamples ?? DEFAULT_BAKE_RAYS;
      const indoor = indoorAmbient(mapDef);
      /** What became of the world asset (the build report): used, or why the code path ran. */
      let assetUse = 'none';
      let asset = null;
      if (assetLoad) {
        slicer.suspend();
        ({ asset, use: assetUse } = await codec()
          .then((c) => c.settleAsset(assetLoad, ASSET_WAIT_MS, [mapDef, trims, tileSize, rays, indoor], () => (assetWanted = false)))
          .catch(() => ({ asset: null, use: 'unavailable' })));
        slicer.resume();
        if (await slicer.pause()) return null;
      }
      const mesh = asset ? asset.mesh : await meshWorld(mapDef, trims, tileSize, slicer, (f) => onProgress(0.28 + 0.14 * f, 'Building geometry'), getMesher());
      if (!mesh) return null;
      if (await slicer.pause()) return null;
      phase('mesher');

      // ---- 2. baked light ------------------------------------------------------
      onProgress(0.42, 'Baking light');
      slicer.stage = 'bake';
      // The baker is wanted with a baked world too: props, decals and fixtures are lit through it.
      const baker = world ? createBaker(world, /** @type {any} */ (skyFor(world)), rays, indoor) : null;
      let bake = null;
      const bakeStart = performance.now();
      if (baker && asset) bake = { values: asset.light.values, cached: false, rays: 0 };
      else if (baker) {
        bake = await bakeSamples({ baker, samples: mesh.samples, mapHash: mapDef.hash, slicer, onProgress: (f) => onProgress(0.42 + 0.3 * f, 'Baking light') });
        if (!bake) return null;
      }
      const bakeMs = performance.now() - bakeStart;
      phase('bake');
      // Without a collision world everything is lit as open ground.
      const values = bake ? bake.values : new Float32Array(mesh.samples.count * 2).fill(1);
      let worldTriangles = 0;
      // The library builds a surface's world material on first request: one slice each, so that
      // cost is the library's own and not added to a mesh build.
      if (await slicer.pause()) return null;
      slicer.stage = 'world materials';
      const worldMaterials = new Map();
      for (const batch of mesh.batches.values()) {
        if (worldMaterials.has(batch.surface)) continue;
        if (await slicer.pause()) return null;
        slicer.stage = `world materials: ${batch.surface}`;
        worldMaterials.set(batch.surface, access.surface(batch.surface, {}));
      }
      if (await slicer.pause()) return null;
      slicer.stage = 'world meshes';
      for (const [key, batch] of mesh.batches) {
        const geometry = batch.mesh.build({ bake: values });
        if (!geometry) continue;
        owned.geometries.push(geometry);
        const m = new THREE.Mesh(geometry, worldMaterials.get(batch.surface));
        m.name = `world:${key}`;
        m.castShadow = batch.surface !== 'glass';
        m.receiveShadow = true;
        m.matrixAutoUpdate = false;
        worldTriangles += batch.mesh.triangles;
        group.add(m);
        if (slicer.due() && (await slicer.pause())) return null;
      }
      const worldMeshes = group.children.length;
      // Their programs compile now, behind everything below (the GPU process links in parallel).
      precompileEarly();
      phase('world meshes');

      // ---- 3. props ------------------------------------------------------------
      onProgress(0.74, 'Placing props');
      slicer.stage = 'prop models';
      if (!(await buildModels(() => false))) return null;
      phase('prop models');
      // Every finish's pack in before the first step that draws with one (props, then cables and
      // fixtures): made a slice at a time by the materials scheduler while the build yields here, never
      // inside a slice of the build. Warmed since the build's start or since its model was made, they are
      // usually in already. Capped like the textures' wait (step 5): a stuck one makes its pack late.
      slicer.stage = 'materials';
      slicer.suspend();
      const packsIn = await waitFor(Promise.all(finishWarming), options.warmWaitMs ?? WARM_WAIT_MS);
      slicer.resume();
      if (packsIn === 'cancelled' || (await slicer.pause())) return null;
      phase('finish packs (waited)');
      slicer.stage = 'props';
      const q = quality();
      decals = (options.decalLayer || createDecalLayer)({ textureSize: q?.textureSize ?? 1024, anisotropy: Math.min(q?.anisotropy ?? 8, ctx?.engine?.getMaxAnisotropy?.() ?? 8), baker, world, report, worker: homeStill });
      // Its atlas's paint worker starts (and loads its face) while the props are placed.
      decals.prewarm();
      const placed = await placeProps({
        mapDef,
        registry,
        access,
        decals,
        baker,
        slicer,
        drawBudget: DRESSING_DRAW_BUDGET - RESERVED_DRAWS,
        report,
        onProgress: (f) => onProgress(0.78 + 0.06 * f, 'Placing props'),
      });
      if (!placed) return null;
      adopt(placed);
      precompileEarly();
      phase('props');

      // ---- 4. dressing -----------------------------------------------------------
      onProgress(0.85, 'Dressing the set');
      if (await slicer.pause()) return null;
      slicer.stage = 'decals';
      for (const step of decals.addMapDecalsSteps(mapDef.decals)) {
        void step;
        if (slicer.due() && (await slicer.pause())) return null;
      }
      // Counted before the atlas exists, so the budget below is also checked where nothing can be painted.
      const decalTriangles = decals.countTriangles();
      let decalPart = await decals.build(slicer, gone);
      if (slicer.cancelled) {
        decalPart?.dispose?.();
        return null;
      }
      adopt(decalPart);
      phase('decals');
      onProgress(0.9, 'Dressing the set');
      if (await slicer.pause()) return null;
      slicer.stage = 'cables';
      const cables = await buildCables(mapDef, access, slicer);
      if (slicer.cancelled) {
        cables?.geometries.forEach((g) => g.dispose());
        return null;
      }
      adopt(cables);
      if (await slicer.pause()) return null;
      slicer.stage = 'fixtures';
      adopt(await buildFixtures(mapDef, access, world, baker, slicer));
      if (await slicer.pause()) return null;
      phase('cables + fixtures');
      slicer.stage = 'water';
      const water = await buildWater(mapDef, { uniforms: uniforms(), renderOrder: RENDER_ORDER.WATER, slicer });
      if (slicer.cancelled) return null;
      adopt(water);
      if (await slicer.pause()) return null;
      phase('water');
      slicer.stage = 'backdrop';
      const backdrop = await buildBackdrop(mapDef, { uniforms: uniforms(), slicer, access });
      if (slicer.cancelled) {
        backdrop?.geometries?.forEach((g) => g.dispose());
        backdrop?.materials?.forEach((m) => m.dispose());
        backdrop?.textures?.forEach((t) => t.dispose());
        return null;
      }
      adopt(backdrop);
      phase('backdrop');
      onProgress(0.96, 'Dressing the set');

      // The decal atlas's pixels, painted off the thread since step 4 (or painted here where it could not).
      if (decalPart?.settle) {
        slicer.stage = 'decals: atlas';
        let painted = false;
        try {
          painted = await decalPart.settle(slicer);
        } catch (err) {
          report('environment: decals', err);
        }
        if (gone()) return null;
        if (!painted) {
          // An atlas that could not be painted takes the decals with it, never the world (as before).
          for (const o of decalPart.objects || []) group.remove(o);
          const at = owned.updates.indexOf(decalPart.update);
          if (at >= 0) owned.updates.splice(at, 1);
          decalPart = null;
        }
        phase('decal atlas (waited)');
      }

      // ---- 5. textures in --------------------------------------------------------
      slicer.stage = 'materials';
      slicer.suspend();
      const warmCap = options.warmWaitMs ?? WARM_WAIT_MS;
      const warmed = await waitFor(Promise.all(warming), warmCap);
      if (warmed === 'timeout') report('environment: materials.warmup', new Error(`cut at ${warmCap} ms`));
      slicer.resume();
      if (warmed === 'cancelled') return null;
      access.sync();
      if (await slicer.pause()) return null;
      phase('materials (waited)');

      // ---- in the scene ----------------------------------------------------------
      let triangles = 0;
      let meshes = 0;
      group.traverse((o) => {
        if (!(/** @type {any} */ (o).isMesh)) return;
        meshes++;
        const g = /** @type {any} */ (o).geometry;
        const count = g.index ? g.index.count : g.getAttribute('position').count;
        triangles += (count / 3) * (/** @type {any} */ (o).isInstancedMesh ? /** @type {any} */ (o).count : 1);
      });
      if (slicer.cancelled || token !== buildToken) return null;
      // The budget counts the decals even where they could not be painted (no DOM), so the number
      // a test sees in Node is the number a browser draws.
      const budgetTriangles = Math.round(triangles) + (decalPart ? 0 : decalTriangles);
      if (budgetTriangles > TRIANGLE_BUDGET) {
        report('environment', new Error(`map "${mapDef.id}" draws ${budgetTriangles} triangles, over the budget of ${TRIANGLE_BUDGET} (world ${worldTriangles}, props ${placed.stats.triangles})`));
      }
      slicer.stage = 'scene';
      slicer.suspend();
      ctx?.engine?.scene?.add(group);
      try {
        // Compile off the critical path; never worth failing or stalling a load for.
        const compiling = ctx?.engine?.precompile?.(group);
        if (compiling) await waitFor(compiling.catch(() => undefined), 4000);
      } catch (err) {
        report('environment: precompile', err);
      }
      if (token !== buildToken || opts.isCancelled?.()) return null;
      phase('precompile');

      const handle = {
        mapDef,
        group,
        stats: { meshes, triangles: Math.round(triangles), instances: placed.stats.instances, buildMs: Math.round(performance.now() - started) },
        dispose() {
          disposeAll();
          if (env.current === handle) env.current = null;
        },
        /** Private (preview, tests): per-frame hooks of the animated parts. */
        updates: owned.updates,
      };
      lastBuild = {
        map: mapDef.id,
        ...handle.stats,
        worldMeshes,
        worldTriangles,
        dressingMeshes: meshes - worldMeshes,
        samples: mesh.samples.count,
        bakeMs: Math.round(bakeMs),
        bakeCached: !!bake?.cached,
        bakeRays: bake?.rays ?? 0,
        budgetTriangles,
        longestSliceMs: Math.round(slicer.longest * 10) / 10,
        longestSliceIn: slicer.longestStage,
        /** Slices that ran past the 12 ms of CONTRACT 9.7, with the stage they were in. */
        overruns: slicer.overruns.slice(),
        phases,
        /** The build-time world asset: 'used', or why the code path ran ('none', 'unavailable', 'late', 'stale'). */
        asset: assetUse,
        assetFetchMs: asset ? asset.fetchMs : null,
        assetDecodeMs: asset ? asset.decodeMs : null,
        busyMs: Object.fromEntries(Object.entries(slicer.busy).map(([k, v]) => [k, Math.round(v)])),
        mesher: mesh.stats,
        props: placed.stats,
        decals: decalPart?.stats ?? null,
      };
      env.current = handle;
      onProgress(1, 'Dressing the set');
      return handle;
    } finally {
      decals?.release();
      // Cancelled, superseded or failed: nothing of this build may stay.
      if (!env.current || env.current.group !== group) {
        disposeAll();
        // Cancelled by its caller (no newer build has started): the texture workers drop what they still
        // hold for it, so the next build's textures are not queued behind them.
        if (token === buildToken && opts.isCancelled?.()) ctx?.materials?.dropQueued?.();
      }
    }
  }

  /**
   * The prop visual registry: one prop in its local frame (origin = centre of
   * the footprint on the ground). An unknown id renders nothing and reports.
   * @param {string} propId
   * @param {{variant?: string, text?: string, seed?: number}} [opts]
   * @returns {THREE.Object3D}
   */
  function buildProp(propId, opts = {}) {
    if (!PROPS[propId]) {
      report('environment', new Error(`unknown prop "${propId}"`));
      const empty = new THREE.Group();
      empty.name = `prop:${propId}`;
      return empty;
    }
    const built = buildSingleProp(registry, access, propId, opts);
    loose.push(...built.geometries);
    // Lettering and stains: a small atlas of this prop's own.
    if (built.model && (built.model.labels.length > 0 || built.model.marks.length > 0)) {
      const q = quality();
      const layer = createDecalLayer({ textureSize: Math.min(q?.textureSize ?? 1024, 1024), anisotropy: q?.anisotropy ?? 8, baker: null, report });
      emitMarkings(built.model, built.inst, new THREE.Matrix4(), layer);
      const part = layer.buildNow();
      if (part) {
        for (const o of part.objects) built.group.add(o);
        loose.push(...part.geometries, ...part.textures, ...part.materials);
      }
    }
    return built.group;
  }

  const env = {
    /** @type {any} MapHandle | null */
    current: null,
    init(context) {
      ctx = context;
      if (worldAssets === loadWorldAsset) codec().catch(() => undefined);
      // Builder files load in the background; buildMap waits for them, buildProp uses what is there.
      propsReady = registry.preload();
      if (ctx?.events?.on) {
        try {
          subscriptions.push(ctx.events.on(EV.QUALITY_CHANGED, () => access.sync()));
          subscriptions.push(ctx.events.on(EV.UI_QUICK_PLAY, () => (quickPlayAsked = true)));
          subscriptions.push(ctx.events.on(EV.UI_CANCEL_QUICK_PLAY, () => (quickPlayAsked = false)));
        } catch (err) {
          report('environment: subscribe', err);
        }
      }
      ctx?.debug?.registerCommand?.('environment.stats', () => lastBuild);
      ctx?.debug?.registerCommand?.('environment.fit', () => registry.fitReport().filter((f) => !f.ok));
      ctx?.debug?.registerCommand?.('environment.props', () => PROP_IDS.map((id) => `${id}:${registry.source(id)}`));
    },
    buildMap,
    buildProp,
    listProps: () => [...PROP_IDS],
    /** 0 (deep interior) .. 1 (open sky). */
    getSkyVisibility(x, y, z) {
      try {
        const field = skyFor(ctx?.world);
        if (!field) return 1;
        const v = field.smooth(x, y, z);
        return v < 0 ? 0 : v > 1 ? 1 : v;
      } catch {
        return 1;
      }
    },
    update(dt, frame) {
      if (uniforms() === localUniforms) localUniforms.time.value = frame?.time ?? localUniforms.time.value + dt;
      const updates = env.current?.updates;
      if (updates) for (let i = 0; i < updates.length; i++) updates[i](dt, frame);
    },
    dispose() {
      buildToken++;
      env.current?.dispose();
      for (const off of subscriptions.splice(0)) off?.();
      for (const item of loose.splice(0)) item.dispose();
      registry.dispose();
      access.dispose();
      dropDecalPainter();
      sky = null;
    },
    /** Private to this module's preview and tests (CONTRACT I7): peers never call it. */
    dev: {
      ready: () => propsReady,
      registry,
      stats: () => lastBuild,
    },
  };
  return env;
}
