// ctx.fx wired to a real event bus and a real collision world, with a fake
// engine that records what fx asks of it. Nothing here draws: the checks are
// the table of CONTRACT 9.10 (which event does what), the pools and their
// budgets, and that a missing or broken peer never throws out of fx.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { EV, createEventBus } from '../shared/events.js';
import { createWorld, createBulletTrace } from '../shared/sim/world.js';
import { createShotEvent } from '../shared/simEvents.js';
import { loadMap } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { WEAPONS, EQUIPMENT } from '../shared/weapons.js';
import { HIT_KIND, RENDER_ORDER } from '../shared/constants.js';
import { createFx } from '../client/src/fx/index.js';

const skip = simStatus().world ? false : 'shared/sim/world.js is a placeholder: no real impacts to test against';
const mapDef = await loadMap('testrange');

/** A ctx with the bus, the world and recording stand-ins for the engine and the debug registry. */
async function makeCtx(over = {}) {
  const calls = [];
  const commands = {};
  const errors = [];
  const record = (name) => (...args) => calls.push([name, ...args]);
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 800);
  camera.position.set(0, 1.7, 0);
  camera.updateMatrixWorld();
  const sun = new THREE.DirectionalLight(0xfff1dc, 4.2);
  sun.position.set(3.5, 8, 4.5);
  const engine = {
    scene: new THREE.Scene(),
    viewScene: new THREE.Scene(),
    camera,
    sun,
    uniforms: { time: { value: 0 }, windDir: { value: new THREE.Vector2(1, 0) }, windStrength: { value: 0.3 } },
    flashLight: record('flashLight'),
    screenFx: {
      pulseDamage: record('pulseDamage'), setDamage: record('setDamage'), setDesaturation: record('setDesaturation'),
      flash: record('flash'), shock: record('shock'), setBlur: record('setBlur'), reset: record('reset'),
    },
    getQuality: () => ({ preset: 'high', auto: false, pixelRatio: 1, params: { particleScale: 1, decalMax: 256, textureSize: 512 } }),
    getMaxAnisotropy: () => 8,
  };
  const view = { active: true, alive: true, firstPerson: true, x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0, fov: 60, speed: 0, adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: 'kr7', health: 100 };
  const ctx = {
    events: createEventBus(),
    debug: {
      frame: { now: 0, dt: 1 / 60, time: 0, frame: 0, serverTime: 0, renderTime: 0, alpha: 0 },
      reportError: (source, err) => errors.push([source, String(err && err.message)]),
      registerCommand: (name, fn) => {
        commands[name] = fn;
      },
    },
    engine,
    game: { getLocalView: () => view },
    world: createWorld(mapDef),
    mapDef,
    ...over,
  };
  const fx = createFx();
  await fx.init(ctx);
  const frame = ctx.debug.frame;
  const step = (seconds, dt = 1 / 60) => {
    for (let t = 0; t < seconds - 1e-9; t += dt) fx.update(dt, frame);
  };
  return { ctx, fx, calls, commands, errors, view, step, stats: () => commands['fx.stats'](), named: (name) => calls.filter((c) => c[0] === name) };
}

/** A shot from `from` toward `to`, traced through the world like game does it. */
function shotAt(world, weaponId, from, to, local) {
  const ev = createShotEvent();
  const def = WEAPONS[weaponId];
  const trace = createBulletTrace();
  let dx = to[0] - from[0];
  let dy = to[1] - from[1];
  let dz = to[2] - from[2];
  const l = Math.hypot(dx, dy, dz);
  dx /= l;
  dy /= l;
  dz /= l;
  world.traceBullet(from[0], from[1], from[2], dx, dy, dz, def.maxRange, def.penPower, trace);
  ev.local = local;
  ev.playerId = local ? 1 : 2;
  ev.weaponId = weaponId;
  ev.ox = from[0];
  ev.oy = from[1];
  ev.oz = from[2];
  ev.pelletCount = 1;
  const p = ev.pellets[0];
  p.dx = dx;
  p.dy = dy;
  p.dz = dz;
  p.ex = from[0] + dx * trace.endT;
  p.ey = from[1] + dy * trace.endT;
  p.ez = from[2] + dz * trace.endT;
  p.hit = trace.stopped ? HIT_KIND.WORLD : HIT_KIND.NONE;
  p.count = Math.min(trace.count, p.impacts.length);
  for (let i = 0; i < p.count; i++) Object.assign(p.impacts[i], trace.impacts[i]);
  return ev;
}

test('fx initialises and runs with no engine, no game and no world at all', async () => {
  const ctx = { events: createEventBus(), debug: { frame: {}, reportError: () => assert.fail('nothing to report'), registerCommand() {} }, engine: null, game: null, world: null, mapDef: null };
  const fx = createFx();
  // Before init has finished (the sheets are painted in slices) every call is a harmless no-op.
  const ready = fx.init(ctx);
  fx.spawnDust(0, 0, 0, 1);
  fx.update(1 / 60, { serverTime: 0 });
  fx.clear();
  await ready;
  fx.spawnMuzzleFlash(0, 1, 0, 0, 0, -1, 'kr7', true);
  fx.spawnMuzzleFlash(0, 1, 0, 0, 0, -1, 'hammer', false);
  fx.spawnTracer(0, 1, 0, 0, 1, -30, 'kr7');
  fx.spawnImpact({ t: 1, x: 0, y: 1, z: -3, nx: 0, ny: 0, nz: 1, solid: -1, surface: 0, exit: false, mul: 1 }, 'kr7');
  fx.spawnBlood(0, 1, 0, 0, 0, -1);
  for (const type of ['rifle', 'pistol', 'shotgun']) fx.spawnShell(0, 1, 0, 1, 0.2, 0, type);
  for (const kind of ['frag', 'flash', 'smoke']) fx.spawnExplosion(kind, 0, 0, 0);
  fx.spawnDust(0, 0, 0, 1);
  fx.spawnDust(0, 0, 0, 1, 'sand');
  fx.addSmoke(1, 0, 0, 0, 5, 0);
  for (let i = 0; i < 90; i++) fx.update(1 / 60, { serverTime: 0 });
  fx.removeSmoke(1);
  ctx.events.emit(EV.EXPLOSION, { kind: 'frag', x: 0, y: 0, z: 0, ownerId: 1, projId: 1, distance: 3 });
  ctx.events.emit(EV.LOCAL_DAMAGED, { attackerId: 2, damage: 30, health: 70, cause: 'kr7', zone: 1, sx: 0, sy: 0, sz: 0 });
  fx.update(1 / 60, { serverTime: 0 });
  fx.clear();
  fx.dispose();
});

test('every public member of CONTRACT 9.10 exists, and fx draws within its draw-call budget', async () => {
  const { ctx, fx } = await makeCtx();
  for (const name of ['spawnMuzzleFlash', 'spawnTracer', 'spawnImpact', 'spawnBlood', 'spawnShell', 'spawnExplosion', 'spawnDust', 'addSmoke', 'removeSmoke', 'clear', 'init', 'update', 'onMatchStart', 'onMatchEnd', 'dispose']) {
    assert.equal(typeof fx[name], 'function', name);
  }
  const world = ctx.engine.scene.children.filter((o) => o.name.startsWith('fx-'));
  const view = ctx.engine.viewScene.children.filter((o) => o.name.startsWith('fx-'));
  const decals = world.filter((o) => o.name === 'fx-decals');
  assert.equal(decals.length, 1, 'one draw call for every bullet hole and scorch mark (budget 2)');
  assert.ok(world.length - decals.length + view.length <= 8, `particle draw calls: ${world.length - decals.length + view.length} (budget 8)`);
  for (const object of [...world, ...view]) {
    assert.equal(object.castShadow, false, `${object.name} casts no shadow`);
    assert.equal(object.visible, false, `${object.name} is not drawn while it has nothing to show`);
  }
  assert.equal(decals[0].renderOrder, RENDER_ORDER.FX_DECAL);
  assert.equal(decals[0].material.depthWrite, false);
  assert.equal(decals[0].material.polygonOffset, true);
  assert.equal(ctx.engine.scene.getObjectByName('fx-smoke').renderOrder, RENDER_ORDER.SMOKE);
  assert.equal(ctx.engine.scene.getObjectByName('fx-particles').renderOrder, RENDER_ORDER.PARTICLES);
  assert.equal(view[0].renderOrder, RENDER_ORDER.VIEW_FLASH);
  fx.dispose();
});

test('screen effects follow the events and the local health', async () => {
  const { ctx, fx, calls, view, step, named } = await makeCtx();
  ctx.events.emit(EV.LOCAL_DAMAGED, { attackerId: 2, damage: 25, health: 75, cause: 'kr7', zone: 1, sx: 0, sy: 0, sz: 0 });
  assert.deepEqual(named('pulseDamage').at(-1), ['pulseDamage', 0.5, undefined]);
  ctx.events.emit(EV.LOCAL_DAMAGED, { attackerId: 2, damage: 90, health: 10, cause: 'kr7', zone: 1, sx: 0, sy: 0, sz: 0 });
  assert.equal(named('pulseDamage').at(-1)[1], 1, 'clamped to 1');
  ctx.events.emit(EV.FLASHED, { intensity: 0.8, duration: 2.5 });
  assert.deepEqual(named('flash').at(-1), ['flash', 0.8, 2.5]);
  ctx.events.emit(EV.EXPLOSION, { kind: 'frag', x: 0, y: 0.05, z: -6, ownerId: 2, projId: 4, distance: 7 });
  assert.deepEqual(named('shock').at(-1), ['shock', 0.5, 0.5]);
  ctx.events.emit(EV.EXPLOSION, { kind: 'frag', x: 0, y: 0.05, z: -30, ownerId: 2, projId: 5, distance: 30 });
  assert.equal(named('shock').at(-1)[1], 0, 'no shock beyond 14 m');
  const shocks = named('shock').length;
  ctx.events.emit(EV.EXPLOSION, { kind: 'flash', x: 0, y: 0.05, z: -6, ownerId: 2, projId: 6, distance: 6 });
  ctx.events.emit(EV.EXPLOSION, { kind: 'smoke', x: 0, y: 0.05, z: -6, ownerId: 2, projId: 7, distance: 6 });
  assert.equal(named('shock').length, shocks, 'only a frag shakes the screen');

  // Healthy: no desaturation, no vignette.
  step(0.05);
  assert.equal(named('setDesaturation').at(-1)[1], 0);
  assert.equal(named('setDamage').at(-1)[1], 0);
  // Below 40 hp both rise with the missing health.
  view.health = 20;
  step(0.05);
  const at20 = named('setDesaturation').at(-1)[1];
  assert.ok(at20 > 0 && at20 < 1);
  assert.ok(named('setDamage').at(-1)[1] > 0);
  view.health = 5;
  step(0.05);
  assert.ok(named('setDesaturation').at(-1)[1] > at20);
  // Dead: nothing.
  view.alive = false;
  step(0.05);
  assert.equal(named('setDesaturation').at(-1)[1], 0);
  assert.equal(named('setDamage').at(-1)[1], 0);

  for (const name of [EV.LOCAL_DIED, EV.LOCAL_SPAWNED, EV.WORLD_UNLOADED]) {
    const before = named('reset').length;
    ctx.events.emit(name, {});
    assert.equal(named('reset').length, before + 1, name);
  }
  assert.ok(calls.length > 0);
  fx.dispose();
});

test('a frag leaves fire, a light pulse and a scorch mark; a flashbang a light pulse; blood needs a bullet', { skip }, async () => {
  const { ctx, fx, stats, named } = await makeCtx();
  ctx.events.emit(EV.EXPLOSION, { kind: 'frag', x: 2, y: 0.05, z: -4, ownerId: 2, projId: 4, distance: 5 });
  assert.equal(named('flashLight').length, 1);
  assert.ok(stats().particles > 60, 'fireball, dust ring, debris, sparks, smoke');
  assert.equal(stats().decals, 1, 'scorch');
  ctx.events.emit(EV.EXPLOSION, { kind: 'flash', x: 2, y: 0.05, z: -4, ownerId: 2, projId: 5, distance: 5 });
  assert.equal(named('flashLight').length, 2);
  assert.equal(stats().decals, 1, 'a flashbang burns nothing');
  fx.clear();
  assert.equal(stats().particles, 0);
  assert.equal(stats().decals, 0);

  const hit = { victimId: 3, attackerId: 2, damage: 30, zone: 1, x: 4, y: 1.2, z: -4, fatal: false, cause: 'kr7', victimHp: 70, sx: 0, sy: 1.6, sz: 0, victimLocal: false, attackerLocal: false };
  ctx.events.emit(EV.HIT, { ...hit, cause: 'fall' });
  ctx.events.emit(EV.HIT, { ...hit, cause: 'world' });
  assert.equal(stats().particles, 0, 'no blood for a fall or the world');
  ctx.events.emit(EV.HIT, { ...hit, victimLocal: true });
  assert.equal(stats().particles, 0, 'none inside the first-person camera');
  ctx.events.emit(EV.HIT, hit);
  assert.ok(stats().particles > 5);
  fx.dispose();
});

test('shots leave tracers on the weapon\'s cadence, impacts, holes and casings', { skip }, async () => {
  const { ctx, fx, stats, named, step } = await makeCtx();
  // The ground a few metres ahead: always a world impact.
  const local = shotAt(ctx.world, 'kr7', [0, 1.7, 0], [0.5, 0, -6], true);
  assert.ok(local.pellets[0].count >= 1, 'the shot hits the ground');
  const every = WEAPONS.kr7.tracerEvery;
  for (let i = 1; i <= every * 2; i++) {
    ctx.events.emit(EV.LOCAL_FIRE, local);
    assert.equal(stats().tracers, Math.floor(i / every), `tracers after ${i} shots`);
    assert.equal(named('flashLight').length, i, 'one light pulse per shot');
  }
  assert.ok(stats().decals >= 1, 'bullet holes');
  assert.equal(stats().shells, every * 2, 'a casing per shot of a self-loader');
  fx.clear();

  // A pump gun throws its hull when it is cycled, not when it fires.
  const pump = shotAt(ctx.world, 'hammer', [0, 1.7, 0], [0.5, 0, -6], true);
  ctx.events.emit(EV.LOCAL_FIRE, pump);
  assert.equal(stats().shells, 0);
  ctx.events.emit(EV.LOCAL_CYCLE, { weaponId: 'hammer', action: 'pump' });
  // ...and the hull leaves once the viewmodel has opened the port, not on the event itself.
  assert.equal(stats().shells, 0);
  step(WEAPONS.hammer.cycleTime * 0.15 + 0.05);
  assert.equal(stats().shells, 1);
  fx.clear();

  // Another player's pump gun: the hull follows after the weapon's cycle delay.
  const remote = shotAt(ctx.world, 'hammer', [3, 1.6, -2], [3.5, 0, -8], false);
  ctx.events.emit(EV.REMOTE_FIRE, remote);
  assert.equal(stats().shells, 0);
  step(WEAPONS.hammer.cycleDelay + 0.05);
  assert.equal(stats().shells, 1);
  // The revolver keeps its brass.
  ctx.events.emit(EV.REMOTE_FIRE, shotAt(ctx.world, 'judge', [3, 1.6, -2], [3.5, 0, -8], false));
  step(0.3);
  assert.equal(stats().shells, 1);
  fx.dispose();
});

test('smoke clouds follow SMOKE_START / SMOKE_END and the server clock', async () => {
  const { ctx, fx, stats, step } = await makeCtx();
  const def = EQUIPMENT.smoke;
  ctx.debug.frame.serverTime = 50000;
  ctx.events.emit(EV.SMOKE_START, { id: 9, x: 0, y: 0.05, z: -8, radius: def.radius, until: 50000 + def.duration * 1000, age: 0 });
  step(0.1);
  assert.equal(stats().smokes, 1);
  assert.equal(ctx.engine.scene.getObjectByName('fx-smoke').visible, true);
  ctx.events.emit(EV.SMOKE_END, { id: 9 });
  step(0.05);
  assert.equal(stats().smokes, 0);
  // A cloud whose time is up by the server clock goes by itself.
  ctx.events.emit(EV.SMOKE_START, { id: 10, x: 0, y: 0.05, z: -8, radius: def.radius, until: 50000 + 1000, age: def.duration - 1 });
  step(0.05);
  assert.equal(stats().smokes, 1);
  ctx.debug.frame.serverTime = 50000 + 1200;
  step(0.05);
  assert.equal(stats().smokes, 0);
  fx.dispose();
});

test('pools stay inside their budgets and scale with the quality preset', async () => {
  const { ctx, fx, stats } = await makeCtx();
  for (let i = 0; i < 1200; i++) fx.spawnDust((i % 40) - 20, 0, -5 - (i % 7), 2, 'dirt');
  assert.ok(stats().particles <= 2000, `particles at high: ${stats().particles}`);
  assert.ok(stats().particles >= 1900, 'the budget is used when the scene asks for it');
  for (let i = 0; i < 200; i++) fx.spawnShell(0, 1.2, -3, 1, 0.2, 0, 'rifle');
  assert.ok(stats().shells <= 40);
  for (let i = 0; i < 400; i++) fx.spawnImpact({ t: 1, x: (i % 20) - 10, y: 0, z: -4 - (i % 9), nx: 0, ny: 1, nz: 0, solid: 0, surface: 0, exit: false, mul: 1 }, 'kr7');
  assert.ok(stats().decals <= 256, `decals at high: ${stats().decals}`);
  ctx.events.emit(EV.QUALITY_CHANGED, { preset: 'low', auto: false, params: { particleScale: 0.4, decalMax: 64, textureSize: 512 } });
  assert.equal(stats().scale, 0.4);
  assert.ok(stats().decals <= 64);
  fx.clear();
  for (let i = 0; i < 1200; i++) fx.spawnDust((i % 40) - 20, 0, -5 - (i % 7), 2, 'dirt');
  assert.ok(stats().particles <= 800, `particles at low: ${stats().particles}`);
  fx.dispose();
});

test('a peer that throws costs one detail and one report, never the effect', { skip }, async () => {
  const boom = () => {
    throw new Error('half-built peer');
  };
  const { ctx, fx, stats, errors, step } = await makeCtx({
    viewmodel: { isVisible: boom, getMuzzleView: boom, getMuzzleWorld: boom, getEjectionWorld: boom },
    characters: { getMuzzleWorld: boom },
    materials: { getImpactColor: boom },
    environment: { getSkyVisibility: boom },
  });
  ctx.engine.flashLight = boom;
  ctx.engine.screenFx.shock = boom;
  const local = shotAt(ctx.world, 'kr7', [0, 1.7, 0], [0.5, 0, -6], true);
  const remote = shotAt(ctx.world, 'kr7', [3, 1.6, -2], [3.5, 0, -8], false);
  for (let i = 0; i < 6; i++) {
    ctx.events.emit(EV.LOCAL_FIRE, local);
    ctx.events.emit(EV.REMOTE_FIRE, remote);
  }
  ctx.events.emit(EV.EXPLOSION, { kind: 'frag', x: 2, y: 0.05, z: -4, ownerId: 2, projId: 4, distance: 5 });
  step(0.2);
  assert.ok(stats().particles > 0 && stats().decals > 0 && stats().shells > 0, 'the effects still happen');
  const sources = errors.map((e) => e[0]);
  assert.equal(new Set(sources).size, sources.length, `each broken call is reported once: ${sources.join(', ')}`);
  assert.ok(sources.every((s) => s.startsWith('fx.')), sources.join(', '));
  fx.dispose();
});
