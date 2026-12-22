// ctx.fx (CONTRACT 9.10): every pooled effect of the game. Everything is
// preallocated in init(); spawning and updating allocate nothing.
//
// Draw calls (each only while it has something to show): world sprites (dust,
// smoke, fire, sparks, debris, blood, world muzzle flashes), smoke-grenade
// clouds and the depth of their solid parts, tracers, the first-person muzzle
// flash, brass casings, shotgun hulls, dust motes = 8 for particles; bullet
// holes and scorch marks = 1.

import * as THREE from 'three';
import { RENDER_ORDER, SOLID, RAY } from '../../../shared/constants.js';
import { getSurface, getSurfaceByIndex } from '../../../shared/materials.js';
import { WEAPONS, EQUIPMENT } from '../../../shared/weapons.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { createSpriteAtlas } from './atlas.js';
import { createDecalAtlas, DECAL } from './decalAtlas.js';
import { createAtlasTexture, createSpriteBatch } from './spriteBatch.js';
import { createParticles } from './particles.js';
import { KIND } from './kinds.js';
import { createEnv } from './env.js';
import { createPeers } from './peers.js';
import { createEmitters } from './emitters.js';
import { createBlasts } from './blasts.js';
import { createDecals } from './decals.js';
import { createTracers } from './tracers.js';
import { createShells } from './shells.js';
import { createSmoke, MAX_CLOUDS, CLOUD_SPRITES, SMOKE_GROUND_BAND } from './smoke.js';
import { createViewFlash, MUZZLE, MUZZLE_LIGHT_COLOR, MUZZLE_LIGHT_SECONDS, VIEW_FLASH_SPRITES } from './muzzle.js';
import { createAmbient } from './ambient.js';
import { createThrowArc } from './throwArc.js';
import { wireEvents } from './events.js';
import { registerFxCommands } from './commands.js';
import { randInt } from './rng.js';

/** Pool sizes at the largest preset (particleScale 1.3, decalMax 512). */
const PARTICLE_BUDGET = 2000;
const PARTICLE_CAPACITY = 2600;
const DECAL_CAPACITY = 512;
const TRACER_CAPACITY = 64;
const SHELL_BUDGET = 40;
const SHELL_CAPACITY = 52;
/** Bullet-hole and debris scale by WeaponDef.soundClass. */
const CALIBRE = { ar: 1, br: 1.18, smg: 0.8, shotgun: 0.62, sniper: 1.5, dmr: 1.32, lmg: 1.15, pistol: 0.8, revolver: 1.05 };
/**
 * Half size of the decal quad of a rifle round in concrete: one world size, the pit and its spall about
 * 10 cm across, a believable mark from any distance (firstrun-1: 17 cm, at arm's length a 150 px black
 * hole in a white starburst; sizing it by the camera's distance made one gun's holes differ).
 */
const HOLE_HALF = 0.05;
/** Relative size of the mark by impact class (plaster spalls a little wider than concrete: 12 cm). */
const HOLE_SCALE = { plaster: 1.2, glass: 1.9, metal: 0.85, wood: 1.15, dirt: 1.2, sand: 1.2 };
const HOLE_SECONDS = 45;
const SCORCH_SECONDS = 70;
/** Impact detail by distance from the camera (metres). */
const LOD_NEAR = 38;
const LOD_FAR = 95;
const LOD_NONE = 170;

/** Longest stretch of painting before the page gets a turn, in milliseconds. */
const SLICE_MS = 10;

/** Run the jobs of every list in order, yielding to the page whenever a slice is used up. */
async function runInSlices(...lists) {
  let since = performance.now();
  for (const jobs of lists) {
    for (let i = 0; i < jobs.length; i++) {
      jobs[i]();
      if (performance.now() - since < SLICE_MS) continue;
      await new Promise((resolve) => setTimeout(resolve, 0));
      since = performance.now();
    }
  }
}

/**
 * A sheet worker that has not said it started by then is given up on (a blocked script, a CSP): fx paints
 * the sheets itself. One that has started is a slow machine's, and is waited for up to SHEET_PAINT_MS: a
 * second painting on the main thread would only cost that machine more.
 */
export const SHEET_WORKER_MS = 4000;
export const SHEET_PAINT_MS = 20000;

/**
 * The sprite atlas and the bullet-hole sheet painted in a worker (fx/sheetWorker.js: about a second of
 * the boot's main thread on an Intel HD 4000 laptop, load-2). Rejects without a worker, on its error, when
 * it has not started after `waitMs` (SHEET_WORKER_MS: the boot waits on it) or not finished SHEET_PAINT_MS
 * after it started; the caller then paints them itself.
 * @param {number} size @returns {Promise<{atlas: {data: Uint8Array, size: number, cells: Float32Array}, decal: {data: Uint8Array, size: number}}>}
 */
function paintInWorker(size, waitMs = SHEET_WORKER_MS) {
  return new Promise((resolve, reject) => {
    if (typeof Worker === 'undefined') {
      reject(new Error('no Worker'));
      return;
    }
    /** @type {Worker} */
    let worker;
    try {
      worker = new Worker(new URL('./sheetWorker.js', import.meta.url), { type: 'module' });
    } catch (err) {
      reject(err);
      return;
    }
    let timer = 0;
    const finish = (fn, value) => {
      clearTimeout(timer);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      fn(value);
    };
    timer = setTimeout(() => finish(reject, new Error('the sheet worker did not start')), waitMs);
    worker.onmessage = (e) => {
      if (e.data && e.data.started) {
        clearTimeout(timer);
        timer = setTimeout(() => finish(reject, new Error('the sheet worker did not finish')), SHEET_PAINT_MS);
        return;
      }
      finish(resolve, e.data);
    };
    worker.onerror = (e) => finish(reject, new Error(e?.message || 'the sheet worker failed'));
    worker.postMessage({ size });
  });
}

/** The sheets' edge for the engine's preset: 512 px up to a 512 px texture size, else 1024. */
function sheetSize(engine) {
  const quality = engine?.getQuality?.()?.params || null;
  return quality && quality.textureSize <= 512 ? 512 : 1024;
}

/** @param {{sheetWorkerMs?: number}} [opts] sheetWorkerMs: how long the boot waits for the sheet worker (tests) */
export function createFx(opts = {}) {
  /** @type {any} */
  let ctx = null;
  let ready = false;
  let scale = 1;
  let clock = 0;
  let texture = null;
  /** Where the sheets were painted ('worker' or 'main', fx.stats). */
  let sheets = '';
  let sprites = null;
  let smokeBatch = null;
  let tracerBatch = null;
  let flashBatch = null;
  /** @type {ReturnType<typeof createParticles>} */
  let P = null;
  let env = null;
  /** @type {ReturnType<typeof createPeers>} */
  let peers = null;
  let emit = null;
  let blasts = null;
  let zombiesFx = null;
  let decals = null;
  let tracers = null;
  let shells = null;
  let smoke = null;
  let viewFlash = null;
  let ambient = null;
  let throwArc = null;
  let events = null;
  let lastMs = 0;
  /** dispose() ran (possibly while init was still painting). */
  let disposed = false;
  /** The setup init began (the sheets, then every pool and program): settles when fx is ready, or failed. */
  let setting = null;

  const eye = new THREE.Vector3();
  const fwd = new THREE.Vector3(0, 0, -1);
  const sunWorld = new THREE.Vector3(0.37, 0.84, 0.4);
  const sunView = new THREE.Vector3();
  const toView = new THREE.Quaternion();
  const sunColor = new THREE.Color(0xfff1dc);
  const hit = createRayHit();
  const getScale = () => scale;

  function applyQuality(params) {
    if (!params || !ready) return;
    scale = Math.max(0.2, Math.min(1.3, Number(params.particleScale) || 1));
    P.setLimit(Math.round(PARTICLE_BUDGET * scale));
    decals.setLimit(params.decalMax || 256);
    shells.setLimit(Math.round(SHELL_BUDGET * scale));
    smoke.setQuality(scale);
  }

  /** How much of a decal of half size `half` fits on the face of `solid` that was hit: the usable half size. */
  function fitOnFace(solid, x, y, z, nx, ny, nz, half) {
    let room = half;
    if (Math.abs(nx) < 0.5) room = Math.min(room, x - solid.min[0], solid.max[0] - x);
    if (Math.abs(ny) < 0.5) room = Math.min(room, y - solid.min[1], solid.max[1] - y);
    if (Math.abs(nz) < 0.5) room = Math.min(room, z - solid.min[2], solid.max[2] - z);
    return room;
  }

  function cameraDistance(x, y, z) {
    return Math.hypot(x - eye.x, y - eye.y, z - eye.z);
  }

  /** init's work: the sheets, then every pool, its place in the scenes and its programs. */
  async function setup() {
    const engine = ctx.engine;
    const quality = engine?.getQuality?.()?.params || null;
    const size = sheetSize(engine);
    const anisotropy = Math.min(4, engine?.getMaxAnisotropy?.() || 1);
    // The two sheets are painted per pixel: in a worker, else here in slices, so the boot never stalls on them.
    let atlas;
    let decalAtlas;
    try {
      const painted = await paintInWorker(size, opts.sheetWorkerMs ?? SHEET_WORKER_MS);
      atlas = painted.atlas;
      decalAtlas = painted.decal;
      sheets = 'worker';
    } catch {
      atlas = createSpriteAtlas(size, true);
      decalAtlas = createDecalAtlas(size, true);
      await runInSlices(atlas.jobs, decalAtlas.jobs);
      sheets = 'main';
    }
    if (disposed) return;
    // Streaks are long and a few pixels wide: without anisotropic filtering their mip level washes them out.
    texture = createAtlasTexture(atlas, Math.min(8, engine?.getMaxAnisotropy?.() || 1));
    sprites = createSpriteBatch({ capacity: PARTICLE_CAPACITY, texture, cells: atlas.cells, renderOrder: RENDER_ORDER.PARTICLES, minPx: 2.5, name: 'fx-particles' });
    smokeBatch = createSpriteBatch({ capacity: MAX_CLOUDS * CLOUD_SPRITES + 1, texture, cells: atlas.cells, renderOrder: RENDER_ORDER.SMOKE, nearFade: [0.3, 1.5], groundBand: SMOKE_GROUND_BAND, solidDepth: true, name: 'fx-smoke' });
    tracerBatch = createSpriteBatch({ capacity: TRACER_CAPACITY, texture, cells: atlas.cells, renderOrder: RENDER_ORDER.PARTICLES, sorted: false, minPx: 7, name: 'fx-tracers' });
    flashBatch = createSpriteBatch({ capacity: VIEW_FLASH_SPRITES, texture, cells: atlas.cells, renderOrder: RENDER_ORDER.VIEW_FLASH, sorted: false, name: 'fx-view-flash' });
    P = createParticles(sprites, PARTICLE_CAPACITY);
    P.registerKinds(KIND);
    peers = createPeers(ctx);
    env = createEnv(ctx, peers);
    emit = createEmitters(P, env, getScale);
    blasts = createBlasts(P, env, getScale);
    // Lazy chunk (M15 first-load budget): the Graveyard cue presentation is not boot code.
    const { wireZombieFx } = await import('./zombiesFx.js');
    // A dispose while the chunk was in flight: never wire it or attach the rest.
    if (disposed) return;
    zombiesFx = wireZombieFx(ctx, peers, P, env, getScale, blasts);
    decals = createDecals(decalAtlas, DECAL_CAPACITY, anisotropy);
    tracers = createTracers(tracerBatch, TRACER_CAPACITY);
    shells = createShells(ctx, SHELL_CAPACITY);
    smoke = createSmoke(ctx, smokeBatch, env);
    viewFlash = createViewFlash(peers, flashBatch);
    ambient = createAmbient(ctx, peers, P, env, getScale);
    throwArc = createThrowArc();
    ready = true;
    applyQuality(quality || { particleScale: 1, decalMax: 256 });

    if (engine?.scene) {
      engine.scene.add(decals.mesh, sprites.mesh, tracerBatch.mesh, smokeBatch.mesh, smokeBatch.depthMesh, ambient.object, throwArc.object, ...shells.meshes);
      engine.viewScene?.add(flashBatch.mesh);
      // Compile every program now, not on the first shot of the match.
      const objects = [decals.mesh, sprites.mesh, tracerBatch.mesh, smokeBatch.mesh, smokeBatch.depthMesh, ambient.object, throwArc.object, flashBatch.mesh, ...shells.meshes];
      for (const object of objects) {
        const was = object.visible;
        object.visible = true;
        try {
          const pending = engine.precompile?.(object);
          if (pending && typeof pending.catch === 'function') pending.catch((err) => ctx.debug?.reportError?.('fx.precompile', err));
        } catch (err) {
          ctx.debug?.reportError?.('fx.precompile', err);
        }
        object.visible = was;
      }
    }
    events = wireEvents(ctx, fx, { peers, applyQuality, ambient, eye });
    if (ctx.mapDef) ambient.setMap(ctx.mapDef);
    registerFxCommands(ctx, fx, () => ({ particles: P.count, decals: decals.count, tracers: tracers.count, shells: shells.count, smokes: smoke.count, fires: ambient.fireCount, scale, sheets }));
  }

  const fx = {
    /**
     * Starts the setup and returns at once (coldstart, CONTRACT 9.10): the sheets are painted (a worker, else this
     * thread in slices), then every pool exists and its programs are asked for; until then every call is a no-op.
     * The boot waited 2-4 s here for the painting on the HD 4000 laptop (the sheet worker beside the world build and
     * the texture workers); the match load waits for it instead (whenReady), before its warm-up.
     */
    init(context) {
      ctx = context;
      disposed = false;
      ready = false;
      setting = setup().catch((err) => ctx?.debug?.reportError?.('fx.init', err));
    },

    /**
     * Resolves true once fx is set up, or false after `maxMs` (or when its setup failed): the match load's wait
     * (app.js, before the warm-up: fx's batches are in the scene when it is planned).
     * @param {number} [maxMs]
     * @returns {Promise<boolean>}
     */
    whenReady(maxMs = Infinity) {
      if (ready || !setting) return Promise.resolve(ready);
      const done = setting.then(() => ready);
      if (!(maxMs < Infinity)) return done;
      return Promise.race([done, new Promise((resolve) => setTimeout(() => resolve(ready), maxMs))]);
    },

    onMatchStart() {
      fx.clear();
    },

    onMatchEnd() {
      fx.clear();
      peers?.screen.reset();
    },

    update(dt, frame) {
      if (!ready) return;
      const t0 = performance.now();
      const engine = ctx.engine;
      const camera = engine?.camera;
      clock += dt;
      if (camera) {
        // From the pose the camera rig wrote this frame (its world matrix is only rebuilt at render time).
        eye.copy(camera.position);
        fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
        toView.copy(camera.quaternion).invert();
        const sun = engine.sun;
        if (sun) {
          sunWorld.copy(sun.position).sub(sun.target.position);
          if (sunWorld.lengthSq() > 1e-8) sunWorld.normalize();
          else sunWorld.set(0, 1, 0);
          sunColor.copy(sun.color);
          env.setSun(sunWorld);
          sunView.copy(sunWorld).applyQuaternion(toView);
          const intensity = sun.intensity;
          const ambientIntensity = ctx.mapDef?.lighting?.ambientIntensity ?? 1;
          sprites.setLight(sunView, sunColor, intensity, ambientIntensity);
          smokeBatch.setLight(sunView, sunColor, intensity, ambientIntensity);
        }
      }
      const wind = engine?.uniforms;
      const strength = wind ? wind.windStrength.value * 1.6 : 0;
      const windX = wind ? wind.windDir.value.x * strength : 0;
      const windZ = wind ? wind.windDir.value.y * strength : 0;

      events?.update(dt, frame);
      zombiesFx?.update(dt, frame ? frame.serverTime : 0);
      ambient.update(dt, clock, eye, windX, windZ, sunColor, engine?.sun ? engine.sun.intensity : 4.2);
      throwArc?.update(ctx.game?.getLocalState?.(), ctx.world);
      P.update(dt, clock, eye, fwd, windX, windZ);
      tracers.update(dt);
      viewFlash.update(dt);
      shells.update(dt);
      smoke.update(dt, clock, frame ? frame.serverTime : 0, eye, fwd);
      decals.update(dt);
      lastMs = performance.now() - t0;
    },

    /**
     * The complete muzzle effect of one shot: flash sprites, light pulse and smoke wisp.
     * @param {number} x world muzzle point (first person: the FOV-corrected one of viewmodel.getMuzzleWorld)
     * @param {boolean} firstPerson the flash itself goes to engine.viewScene, posed from viewmodel.getMuzzleView
     */
    spawnMuzzleFlash(x, y, z, dx, dy, dz, weaponId, firstPerson) {
      if (!ready) return;
      const def = WEAPONS[weaponId];
      const look = MUZZLE[def ? def.soundClass : 'ar'] || MUZZLE.ar;
      const e = env.sample(x, y, z, 4);
      P.setEnv(e.sun, e.sky, P.NO_GROUND, e.lamp);
      if (firstPerson) {
        const view = peers.localView();
        if (peers.viewmodelVisible()) viewFlash.trigger(look, view ? view.adsProgress || 0 : 0);
      } else if (cameraDistance(x, y, z) < LOD_NONE) {
        emit.muzzleFlash(x, y, z, dx, dy, dz, look.k, look.ports);
      }
      emit.muzzleWisp(x, y, z, dx, dy, dz, look.k);
      peers.flashLight(x + dx * 0.15, y + dy * 0.15, z + dz * 0.15, MUZZLE_LIGHT_COLOR, look.light, look.range, MUZZLE_LIGHT_SECONDS);
    },

    /** Scope glint: one hot star sprite at an aiming enemy's scope as it bears on the player. */
    glint(x, y, z) {
      if (!ready) return;
      const e = env.sample(x, y + 0.2, z, 4);
      P.setEnv(e.sun, e.sky, P.NO_GROUND, e.lamp);
      P.emit(KIND.GLOW, x, y, z, 0, 0, 0, 0.55, 0.3, 0.16, 1, 0.95, 0.8, 0.5, 1);
      P.emit(KIND.STAR, x, y, z, 0, 0, 0, 0.3, 0.4, 0.16, 1, 0.97, 0.85, 1, 1);
    },

    /** A small metal spark burst (defuse work on the spike): 3–5 sparks, quality-scaled. */
    sparks(x, y, z) {
      if (!ready) return;
      const dist = cameraDistance(x, y, z);
      if (dist > LOD_NONE) return;
      const e = env.sample(x, y + 0.3, z, 8);
      P.setEnv(e.sun, e.sky, e.ground, e.lamp);
      emit.impact(x, y, z, 0, 1, 0, 'metal', 0.6, dist < LOD_NEAR ? 0 : 1, false);
    },

    spawnTracer(ax, ay, az, bx, by, bz, weaponId) {
      if (!ready) return;
      const def = WEAPONS[weaponId];
      tracers.spawn(ax, ay, az, bx, by, bz, def && (def.soundClass === 'sniper' || def.soundClass === 'dmr') ? 1.6 : 1.4);
    },

    /**
     * Debris by impact class, plus the hole when the solid takes decals.
     * @param {import('../../../shared/types.js').BulletImpact} impact
     */
    spawnImpact(impact, weaponId) {
      if (!ready || !impact) return;
      const { x, y, z, nx, ny, nz } = impact;
      const dist = cameraDistance(x, y, z);
      if (dist > LOD_NONE) return;
      const lod = dist < LOD_NEAR ? 0 : dist < LOD_FAR ? 1 : 2;
      const surface = getSurfaceByIndex(impact.surface);
      const def = WEAPONS[weaponId];
      const k = CALIBRE[def ? def.soundClass : 'ar'] || 1;
      const e = env.sample(x + nx * 0.08, y + ny * 0.08, z + nz * 0.08, 8);
      env.dustColorOfImpact(impact.surface, impact.solid);
      P.setEnv(e.sun, e.sky, e.ground, e.lamp);
      emit.impact(x, y, z, nx, ny, nz, surface.impact, k, lod, !!impact.exit);

      const solid = ctx.mapDef?.solids?.[impact.solid];
      if (!solid || (solid.flags & SOLID.NO_DECAL) !== 0 || lod === 2) return;
      const cls = surface.impact;
      const cells = DECAL[cls] || DECAL.stone;
      const half = HOLE_HALF * k * (HOLE_SCALE[cls] || 1) * (impact.exit ? 1.25 : 1);
      // Timber tears along its grain: boards are laid level, so the tear runs level too.
      let halfW = cls === 'wood' ? half * 0.8 : half;
      let halfH = cls === 'wood' ? half * 1.6 : half;
      let turn = cls === 'wood' ? 2 : 0;
      // A turned square needs its diagonal; near an edge the mark shrinks and stays square to the face.
      const need = turn ? halfH : half * 1.42;
      const room = fitOnFace(solid, x, y, z, nx, ny, nz, need);
      if (room < 0.012) return;
      if (room < need) {
        const shrink = Math.min(1, room / Math.max(halfW, halfH));
        halfW *= shrink;
        halfH *= shrink;
        if (!turn) turn = 1;
      }
      decals.add(x, y, z, nx, ny, nz, halfW, halfH, cells[0] + (cells[1] > 1 ? randInt(cells[1]) : 0), 1, HOLE_SECONDS, turn);
    },

    /** Blood mist at a hit, thrown along (dx, dy, dz). */
    spawnBlood(x, y, z, dx, dy, dz) {
      if (!ready || cameraDistance(x, y, z) > LOD_FAR) return;
      const l = Math.hypot(dx, dy, dz);
      const e = env.sample(x, y, z, 3);
      P.setEnv(e.sun, e.sky, e.ground, e.lamp);
      if (l > 1e-5) emit.blood(x, y, z, dx / l, dy / l, dz / l, 1);
      else emit.blood(x, y, z, 0, 1, 0, 1);
    },

    /** @param {'rifle'|'pistol'|'shotgun'} shellType */
    spawnShell(x, y, z, dx, dy, dz, shellType) {
      if (!ready) return;
      const l = Math.hypot(dx, dy, dz) || 1;
      shells.spawn(x, y, z, dx / l, dy / l, dz / l, shellType);
    },

    /** @param {'frag'|'flash'|'smoke'|'prop'} kind */
    spawnExplosion(kind, x, y, z) {
      if (!ready) return;
      const world = ctx.world;
      const e = env.sample(x, y + 0.4, z, 3);
      let onGround = false;
      if (world && world.groundAt(x, y + 0.3, z, 2.2, hit, RAY.OBJECT)) {
        onGround = true;
        env.dustColorOfImpact(hit.surface, hit.solid);
      } else {
        env.dustColor('dirt');
      }
      P.setEnv(e.sun, e.sky, e.ground, e.lamp);
      /** The scorch of a blast on the floor under it: only where the floor really continues. */
      const scorch = (start) => {
        const solid = onGround ? ctx.mapDef?.solids?.[hit.solid] : null;
        if (!solid || (solid.flags & SOLID.NO_DECAL) !== 0) return;
        let half = start;
        while (half > 0.5) {
          const c = half * 0.72;
          if (flatAt(x + c, hit.y, z + c) && flatAt(x - c, hit.y, z + c) && flatAt(x + c, hit.y, z - c) && flatAt(x - c, hit.y, z - c)) break;
          half *= 0.7;
        }
        if (half > 0.5) decals.add(x, hit.y, z, 0, 1, 0, half, half, DECAL.scorch[0] + randInt(DECAL.scorch[1]), 0.95, SCORCH_SECONDS, 0);
      };
      if (kind === 'frag') {
        blasts.frag(x, y, z);
        peers.flashLight(x, y + 0.7, z, 0xffb060, 260, 22, 0.32);
        scorch(1.9);
      } else if (kind === 'prop') {
        // A prop that went up: the same blast, heavier, and it leaves a bigger scorch.
        blasts.prop(x, y, z);
        peers.flashLight(x, y + 0.9, z, 0xffa040, 360, 26, 0.42);
        scorch(2.4);
      } else if (kind === 'flash') {
        blasts.flash(x, y + 0.05, z);
        peers.flashLight(x, y + 0.3, z, 0xffffff, 520, 26, 0.16);
      } else {
        blasts.smokePop(x, y, z);
      }
    },

    /**
     * Dust scuffed off the ground.
     * @param {number} strength about 0.3 (a step) .. 2 (a hard landing)
     * @param {string} [surfaceId] default: whatever the ground under the point is
     */
    spawnDust(x, y, z, strength, surfaceId) {
      if (!ready) return;
      const e = env.sample(x, y + 0.15, z, 2);
      if (surfaceId) env.dustColor(getSurface(surfaceId).id);
      else if (ctx.world && ctx.world.groundAt(x, y + 0.3, z, 2, hit, RAY.OBJECT)) env.dustColorOfImpact(hit.surface, hit.solid);
      else env.dustColor('dirt');
      P.setEnv(e.sun, e.sky, e.ground, e.lamp);
      emit.dust(x, y, z, Math.max(0.05, Number(strength) || 0.3));
    },

    /** @param {number} radius full radius, metres @param {number} until server ms @param {number} [age] seconds already elapsed */
    addSmoke(id, x, y, z, radius, until, age = 0) {
      if (ready) smoke.add(id, x, y, z, radius || EQUIPMENT.smoke.radius, until, age);
    },

    removeSmoke(id) {
      if (ready) smoke.remove(id);
    },

    clear() {
      if (!ready) return;
      P.clear();
      tracers.clear();
      shells.clear();
      smoke.clear();
      decals.clear();
      viewFlash.clear();
      ambient.clear();
      throwArc?.clear();
      events?.clear();
    },

    dispose() {
      disposed = true;
      if (!ready) return;
      ready = false;
      events?.dispose();
      zombiesFx?.dispose();
      zombiesFx = null;
      for (const part of [sprites, smokeBatch, tracerBatch, flashBatch, decals, shells, ambient, throwArc]) part?.dispose();
      texture.dispose();
    },

    /** Private to this module's preview, commands and tests (CONTRACT I7): peers never call it. */
    dev: {
      emitters: () => emit,
      env: () => env,
      particles: () => P,
      ambient: () => ambient,
      lastUpdateMs: () => lastMs,
      nearMiss: (x, y, z) => events?.nearMissAt(x, y, z),
    },
  };

  /** Is there floor at (x, z) level with `y`? */
  function flatAt(x, y, z) {
    return ctx.world.groundAt(x, y + 0.3, z, 0.6, hit2) && Math.abs(hit2.y - y) < 0.04;
  }
  const hit2 = createRayHit();
  return fx;
}
