// Asset viewer (CONTRACT 11.3): /dev/viewer.html?asset=<kind>:<id> renders one
// asset on the pinned stage. Each kind is a lazy dynamic import, so one broken
// module can never break the previews of another.

import '@fontsource/barlow/200.css';
import '@fontsource/barlow/300.css';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '../../shared/ui/tokens.css';
import '../../shared/ui/layers.css';
import { createEventBus } from '../../shared/events.js';
import { MapBuilder } from '../../shared/maps/builder.js';
import { leanRoll } from '../../shared/pose.js';
import { loadMap, isMapId } from '../../shared/maps/index.js';
import { createWorld } from '../../shared/sim/world.js';
import { simStatus } from '../../shared/simStatus.js';
import { WEAPONS } from '../../shared/weapons.js';
import { parseParams } from '../src/core/params.js';
import { createSettings } from '../src/core/settings.js';
import { createDebug } from '../src/core/debug.js';
import { createStage } from './stage.js';
import { createMockGame, MOCK_SCRIPTS } from './mockGame.js';
import { createSheet } from './sheet.js';

/**
 * Lazy loaders for the preview / module files that exist. A glob, because a
 * literal import of a file that is not there yet would fail this whole module
 * in the dev server and take every other preview down with it.
 */
const files = import.meta.glob([
  '../src/models/weapons/preview.js',
  '../src/entities/preview.js',
  '../src/world/preview.js',
  '../src/materials/preview.js',
  '../src/fx/preview.js',
  '../src/view/preview.js',
  '../src/audio/preview.js',
  '../src/ui/shell/preview.js',
  '../src/ui/hud/preview.js',
  '../src/materials/index.js',
  '../src/models/weapons/index.js',
  '../src/ui/styles/base.css',
  '../src/ui/styles/components.css',
]);
const load = (path) => (files[path] ? files[path]() : Promise.reject(new Error(`${path.replace('../', 'client/')} is not present yet`)));

/** kind -> the owning module's preview.js. */
const KINDS = {
  weapon: '../src/models/weapons/preview.js',
  character: '../src/entities/preview.js',
  prop: '../src/world/preview.js',
  map: '../src/world/preview.js',
  material: '../src/materials/preview.js',
  fx: '../src/fx/preview.js',
  viewmodel: '../src/view/preview.js',
  audio: '../src/audio/preview.js',
  ui: '../src/ui/shell/preview.js',
  hud: '../src/ui/hud/preview.js',
};
/** Kinds whose previews run the mock player script and look through its eyes. */
const SCRIPTED = new Set(['viewmodel', 'character', 'hud']);
const FIRST_PERSON = new Set(['viewmodel', 'hud']);
/** The QualityParams table of CONTRACT 9.4, for the engine shim's getQuality(). */
const QUALITY = {
  low: { pixelRatioMax: 1.0, shadowMapSize: 1024, ao: false, bloom: false, aa: 'fxaa', grain: false, textureSize: 512, anisotropy: 2, particleScale: 0.4, decalMax: 64, staticLights: 2, dynamicLights: 1, aoBakeSamples: 8 },
  medium: { pixelRatioMax: 1.25, shadowMapSize: 2048, ao: false, bloom: true, aa: 'fxaa', grain: true, textureSize: 512, anisotropy: 4, particleScale: 0.7, decalMax: 128, staticLights: 4, dynamicLights: 2, aoBakeSamples: 12 },
  high: { pixelRatioMax: 1.5, shadowMapSize: 2048, ao: true, bloom: true, aa: 'smaa', grain: true, textureSize: 1024, anisotropy: 8, particleScale: 1.0, decalMax: 256, staticLights: 6, dynamicLights: 3, aoBakeSamples: 16 },
  ultra: { pixelRatioMax: 2.0, shadowMapSize: 4096, ao: true, bloom: true, aa: 'smaa', grain: true, textureSize: 1024, anisotropy: 16, particleScale: 1.3, decalMax: 512, staticLights: 6, dynamicLights: 3, aoBakeSamples: 24 },
};
const FONT_FACES = ['400 16px "Barlow"', '500 16px "Barlow"', '600 16px "Barlow"', '500 16px "Barlow Condensed"', '600 16px "Barlow Condensed"', '700 16px "Barlow Condensed"'];

const viewer = { ready: false, error: null, info: { triangles: 0, drawCalls: 0, envIntensity: 0 } };
window.__viewer = viewer;
const ui = document.getElementById('viewer-ui');

function note(text, isError) {
  const el = document.createElement('pre');
  el.className = 'dev-note';
  el.style.cssText =
    `position:absolute;left:16px;top:16px;margin:0;padding:8px 12px;max-width:80vw;white-space:pre-wrap;pointer-events:auto;` +
    `font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;background:rgba(6,8,10,0.7);color:${isError ? '#e5533c' : '#e6e8ea'};`;
  el.textContent = text;
  ui.append(el);
  return el;
}

function fail(err) {
  const message = err && err.message ? err.message : String(err);
  if (!viewer.error) {
    viewer.error = message;
    console.log(`VIEWER ERROR ${message}`);
    note(`VIEWER ERROR\n${message}`, true);
  }
  if (err && err.stack) console.error(err);
}

/** The flat 40 x 40 m concrete pad previews stand on when no map is asked for. */
function buildPad() {
  const b = new MapBuilder({ id: 'viewer_pad', name: 'Viewer Pad', blurb: 'Flat concrete pad for asset previews.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  b.seal();
  return b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
}

async function loadOptional(source, load, factory, ctx) {
  try {
    const mod = await load();
    const instance = mod[factory]();
    await instance.init(ctx);
    return instance;
  } catch (err) {
    console.log(`VIEWER NOTE ${source} unavailable: ${err && err.message}`);
    return null;
  }
}

function showIndex(kind, ids, query) {
  const box = note(`${kind}: ${ids.length} id${ids.length === 1 ? '' : 's'}\n`, false);
  for (const id of ids) {
    const link = document.createElement('a');
    const q = new URLSearchParams(query);
    q.delete('list');
    q.set('asset', `${kind}:${id}`);
    link.href = `?${q.toString().replace(/%3A/g, ':')}`;
    link.textContent = `${kind}:${id}`;
    link.style.cssText = 'display:block;color:#e8a33d';
    box.append(link);
  }
}

async function main() {
  const query = new URLSearchParams(location.search);
  const params = parseParams(location.search);
  const asset = query.get('asset') || '';
  const colon = asset.indexOf(':');
  const kind = colon < 0 ? asset : asset.slice(0, colon);
  const id = colon < 0 ? '' : asset.slice(colon + 1);

  // Fonts and the shared sheets first, exactly like main.js, so text can be rasterised.
  const styles = Promise.all([
    load('../src/ui/styles/base.css').catch(() => console.log('VIEWER NOTE base.css unavailable')),
    load('../src/ui/styles/components.css').catch(() => console.log('VIEWER NOTE components.css unavailable')),
  ]);
  const fonts = document.fonts?.load ? Promise.all(FONT_FACES.map((f) => document.fonts.load(f).catch(() => []))) : Promise.resolve();
  await Promise.race([Promise.all([styles, fonts]), new Promise((resolve) => setTimeout(resolve, 3000))]);

  if (!kind) {
    note(`BREACHLINE asset viewer\n\n?asset=<kind>:<id>   kinds: ${Object.keys(KINDS).join(', ')}\n&list=1 lists the ids of a kind\n&cam=x,y,z,yawDeg,pitchDeg  &bg=studio|sky|dark  &spin=1  &ruler=1  &time=<s>\n&anim=${MOCK_SCRIPTS.join('|')}  &weapon=<id>  &map=<id>  &camo=<id>\n&lights=game  the game's dark spot-light pools: finishes take the game's lite / full shader path for &quality=`, false);
    viewer.ready = true;
    return;
  }
  if (!KINDS[kind]) throw new Error(`unknown kind "${kind}" (one of ${Object.keys(KINDS).join(', ')})`);

  const canvas = document.getElementById('gl');
  const quality = params.quality || 'high';
  const stage = createStage(canvas, { bg: query.get('bg') || 'studio', ruler: query.get('ruler') === '1', quality, qualityParams: QUALITY[quality], measure: query.get('measure') === '1', gameLights: query.get('lights') === 'game' });
  viewer.info.envIntensity = stage.envIntensity;
  const resize = () => stage.resize(canvas.clientWidth, canvas.clientHeight);
  resize();
  window.addEventListener('resize', resize);

  // A best-effort ctx: real events, settings and debug, the stage as the engine.
  const events = createEventBus({ onError: (err, name) => fail(new Error(`handler for ${name}: ${err && err.message}`)) });
  const debug = createDebug({ events, params, win: null });
  const overlay = document.getElementById('viewer-overlay');
  const ctx = {
    app: { getState: () => 'live', getPrevState: () => 'loading', isInMatch: () => true, getLoadedMapId: () => ctx.mapDef?.id || null, loadWorld: () => Promise.resolve(false), version: 'viewer' },
    events,
    settings: createSettings({ storage: null, events, params }),
    input: {
      update() {}, getMode: () => 'game', getButtons: () => 0, consumeLook: (out) => Object.assign(out, { dx: 0, dy: 0 }), getDesiredSlot: () => 0, setDesiredSlot() {}, resetSlots() {},
      isPointerLocked: () => false, requestPointerLock() {}, exitPointerLock() {}, isDown: () => false, getBindings: () => [], setOverride() {},
    },
    debug,
    params,
    dom: { app: document.getElementById('app'), canvas, hud: overlay, shell: overlay, overlay, dev: ui },
    net: null,
    game: null,
    engine: stage.engine,
    materials: null,
    weaponModels: null,
    environment: null,
    characters: null,
    viewmodel: null,
    fx: null,
    audio: null,
    hud: null,
    shell: null,
    world: null,
    mapDef: null,
  };

  const mapId = kind === 'map' ? id.split(':')[0] : query.get('map');
  const realMap = !!mapId && isMapId(mapId);
  ctx.mapDef = realMap ? await loadMap(mapId) : buildPad();
  // A real map brings its own ground; the stage disc would only fight with it.
  if (realMap) stage.ground.visible = false;
  ctx.world = createWorld(ctx.mapDef);
  ctx.materials = await loadOptional('materials', () => load('../src/materials/index.js'), 'createMaterials', ctx);
  ctx.weaponModels = await loadOptional('weaponModels', () => load('../src/models/weapons/index.js'), 'createWeaponModels', ctx);

  // The mock script: anim= wins, else the part of the id after its first ':'.
  const sub = id.indexOf(':');
  const head = sub < 0 ? id : id.slice(0, sub);
  const scripted = SCRIPTED.has(kind);
  const anim = query.get('anim') || (scripted && sub >= 0 ? id.slice(sub + 1) : '') || 'idle';
  const weapon = query.get('weapon') || (scripted && WEAPONS[head] ? head : null);
  ctx.game = createMockGame(ctx, { weapon, script: scripted ? anim : null });
  // For harnesses (dev only): the renderer (info.programs) and the ctx (the mock player's camo).
  viewer.dev = { renderer: stage.renderer, scene: stage.scene, camera: stage.camera, ctx };
  if (scripted && !simStatus().weapons) console.log('VIEWER NOTE sim placeholder');

  const mod = await load(KINDS[kind]);
  const provider = mod.previews && mod.previews[kind];
  if (!provider) throw new Error(`${kind} preview module exports no previews.${kind}`);
  if (query.get('list') === '1') {
    showIndex(kind, provider.list ? provider.list() : [], query);
    viewer.ready = true;
    return;
  }

  // Contact sheets: a preview calls shoot(i) while it poses tile i; the tile is copied right after this frame's render.
  const sheets = [];
  const sheet = (times, label, stats) => {
    const s = createSheet(stage.renderer.domElement, overlay, times, label, stats || (() => ({ calls: stage.stats.drawCalls })));
    sheets.push(s);
    return s.api;
  };
  const stageApi = { THREE: stage.THREE, renderer: stage.renderer, scene: stage.scene, camera: stage.camera, overlay, params: query, ctx, setCamera: stage.setCamera, sheet };
  const preview = (await provider.build(id, stageApi)) || {};
  const firstPerson = FIRST_PERSON.has(kind) && !params.cam;
  if (preview.object) {
    preview.object.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    stage.scene.add(preview.object);
  }
  if (preview.camera) stage.setCamera(preview.camera.pos, preview.camera.target);
  if (preview.object) stage.frameObject(preview.object, !!preview.camera);
  if (params.cam) {
    const c = params.cam;
    const dx = -Math.sin(c.yaw) * Math.cos(c.pitch);
    const dy = Math.sin(c.pitch);
    const dz = -Math.cos(c.yaw) * Math.cos(c.pitch);
    const reach = Math.max(1, Math.hypot(c.x - stage.controls.target.x, c.y - stage.controls.target.y, c.z - stage.controls.target.z));
    stage.setCamera([c.x, c.y, c.z], [c.x + dx * reach, c.y + dy * reach, c.z + dz * reach]);
  }
  if (firstPerson) stage.controls.enabled = false;

  const spin = query.get('spin') === '1';
  let frames = 0;
  function frame(nowMs) {
    if (viewer.error) return;
    requestAnimationFrame(frame);
    try {
      const f = debug.beginFrame(nowMs, 'live');
      ctx.game.update(f.dt, f);
      if (firstPerson) {
        const v = ctx.game.getLocalView();
        stage.camera.position.set(v.x, v.y, v.z);
        // As the game's rig: order YXZ, the lean's roll about the view (CONTRACT 7.6).
        stage.camera.rotation.order = 'YXZ';
        stage.camera.rotation.set(v.pitch, v.yaw, leanRoll(v.lean || 0));
        stage.camera.fov = v.fov;
        stage.camera.updateProjectionMatrix();
      }
      if (spin && preview.object) preview.object.rotation.y += f.dt * 0.5;
      stage.camera.updateMatrixWorld();
      preview.update?.(f.dt, f.time);
      stage.update(f.dt, f.time);
      stage.render();
      // Same task as the render, before the buffer is presented: the canvas still holds this frame.
      for (const s of sheets) s.flush();
      debug.endFrame();
      frames++;
      // The first frame can still be compiling shaders; the second shows the asset. A contact
      // sheet is ready once its last tile is in.
      if (frames >= 2 && !viewer.ready && sheets.every((s) => s.complete)) {
        viewer.info.triangles = stage.stats.triangles;
        viewer.info.drawCalls = stage.stats.drawCalls;
        viewer.ready = true;
        console.log(`VIEWER READY ${kind}:${id} tris=${viewer.info.triangles} calls=${viewer.info.drawCalls}`);
      }
    } catch (err) {
      fail(err);
    }
  }
  requestAnimationFrame(frame);
  window.addEventListener('pagehide', () => preview.dispose?.());
}

window.addEventListener('error', (e) => fail(e.error || new Error(e.message)));
window.addEventListener('unhandledrejection', (e) => fail(e.reason));
main().catch(fail);
