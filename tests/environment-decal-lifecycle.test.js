// ctx.environment (CONTRACT 9.7): the decal layer's life in a build (home-smooth review). Its paint worker,
// spawned ahead while the props are placed, is let go however the build ends; an atlas that cannot be
// painted takes the decals with it, never the world. Under Node, the real layer wrapped (environment's
// decalLayer option: a test seam).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { createEnvironment } from '../client/src/world/index.js';
import { createDecalLayer } from '../client/src/world/decals.js';
import { createEventBus, EV } from '../shared/events.js';

const SKIP_WORLD = simStatus().world ? false : 'shared/sim/world.js is a placeholder';

/** The real layer, its worker's life logged, its build replaced by `build` when given. */
function wrapped(log, build) {
  return (opts) => {
    const real = createDecalLayer(opts);
    return {
      ...real,
      prewarm: () => log.push('prewarm'),
      release: () => log.push('release'),
      build: build || real.build,
    };
  };
}

async function envWith(decalLayer, errors = []) {
  const mapDef = await loadMap('testrange');
  const env = createEnvironment({ decalLayer });
  env.init({ world: createWorld(mapDef), mapDef, debug: { reportError: (source, err) => errors.push(`${source}: ${(err && err.message) || err}`), registerCommand() {} } });
  await env.dev.ready();
  return { env, mapDef };
}

test('a build that ends before its atlas (cancelled while the props are placed) lets the paint worker it spawned ahead go', { skip: SKIP_WORLD }, async () => {
  const log = [];
  const { env, mapDef } = await envWith(wrapped(log));
  const handle = await env.buildMap(mapDef, { isCancelled: () => log.includes('prewarm') });
  assert.equal(handle, null, 'cancelled');
  assert.deepEqual(log, ['prewarm', 'release'], 'spawned ahead, then let go');
  env.dispose();
});

test('a whole build lets an unused paint worker go too (released once, after its atlas)', { skip: SKIP_WORLD }, async () => {
  const log = [];
  const { env, mapDef } = await envWith(wrapped(log));
  const handle = await env.buildMap(mapDef);
  assert.ok(handle);
  assert.deepEqual(log, ['prewarm', 'release']);
  handle.dispose();
  env.dispose();
});

test('an atlas that cannot be painted (settle throws or comes back false) takes the decals with it; the world is still built', { skip: SKIP_WORLD }, async () => {
  for (const fail of ['throws', 'false']) {
    const log = [];
    const errors = [];
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    mesh.name = 'decals:test';
    const part = {
      objects: [mesh],
      geometries: [mesh.geometry],
      textures: [],
      materials: [mesh.material],
      stats: {},
      update: () => {},
      settle: async () => {
        if (fail === 'throws') throw new Error('no 2D context');
        return false;
      },
    };
    const { env, mapDef } = await envWith(wrapped(log, async () => part), errors);
    const handle = await env.buildMap(mapDef);
    assert.ok(handle, `${fail}: the world is built`);
    let found = false;
    handle.group.traverse((o) => (found ||= o === mesh));
    assert.equal(found, false, `${fail}: without the decals`);
    assert.equal(handle.stats.decals ?? null, null, `${fail}: none counted`);
    if (fail === 'throws') assert.ok(errors.some((e) => e.startsWith('environment: decals: no 2D context')), errors.join(' | '));
    handle.dispose();
    env.dispose();
  }
});

test('the atlas is painted in the worker on Home\'s builds only, while they are still Home\'s: off Home (boot, a match load), or once a match load took a Home build over before its atlas (PLAY early in the build), the page paints it, as it did', { skip: SKIP_WORLD }, async () => {
  // A worker starting on a busy laptop made a returning player's build 0.3-0.4 s longer; one starting under a
  // match load (PLAY as Home's build began) took 2.7-3 s to start and put the match 0.4 s behind main's.
  const mapDef = await loadMap('testrange');
  const engine = { scene: { add: () => {} }, precompile: () => Promise.resolve() };
  // The state as the build starts, then from its props on (before the atlas is packed).
  for (const [first, then, want] of [['menu', 'menu', true], ['boot', 'boot', false], ['loading', 'loading', false], ['menu', 'loading', false], ['boot', 'menu', false]]) {
    const label = `${first} then ${then}`;
    let state = first;
    const seen = [];
    const decalLayer = (opts) => {
      const real = createDecalLayer(opts);
      const ask = () => (typeof opts.worker === 'function' ? opts.worker() : opts.worker);
      // Asked as the atlas is packed (the layer's build, step 4).
      return { ...real, build: (...a) => (seen.push(ask()), real.build(...a)) };
    };
    const env = createEnvironment({ decalLayer });
    env.init({ world: createWorld(mapDef), mapDef, debug: { reportError() {}, registerCommand() {} }, engine, app: { getState: () => state } });
    await env.dev.ready();
    const handle = await env.buildMap(mapDef, { onProgress: (f, l) => l === 'Placing props' && (state = then) });
    assert.ok(handle, label);
    assert.deepEqual(seen, [want], `${label}: worker ${want}`);
    handle.dispose();
    env.dispose();
  }
});

test('PLAY pressed on Home before the atlas is packed (its match load not begun yet: the server answers later) has the page paint it; cancelled, the worker again; the next Home build forgets an old press', { skip: SKIP_WORLD }, async () => {
  const mapDef = await loadMap('testrange');
  const engine = { scene: { add: () => {} }, precompile: () => Promise.resolve() };
  const events = createEventBus();
  const seen = [];
  const decalLayer = (opts) => {
    const real = createDecalLayer(opts);
    return { ...real, build: (...a) => (seen.push(opts.worker()), real.build(...a)) };
  };
  const env = createEnvironment({ decalLayer });
  env.init({ world: createWorld(mapDef), mapDef, debug: { reportError() {}, registerCommand() {} }, engine, app: { getState: () => 'menu' }, events });
  await env.dev.ready();
  const build = async (onProps) => {
    const handle = await env.buildMap(mapDef, { onProgress: (f, l) => l === 'Placing props' && onProps() });
    assert.ok(handle);
    handle.dispose();
  };
  // PLAY during the props: the state is still menu, the match load has not begun.
  await build(() => events.emit(EV.UI_QUICK_PLAY, { name: 'X' }));
  // PLAY, then its CANCEL, before the atlas.
  await build(() => {
    events.emit(EV.UI_QUICK_PLAY, { name: 'X' });
    events.emit(EV.UI_CANCEL_QUICK_PLAY, {});
  });
  // PLAY before this build began (a match came and went): a new Home build starts afresh.
  events.emit(EV.UI_QUICK_PLAY, { name: 'X' });
  await build(() => {});
  assert.deepEqual(seen, [false, true, true]);
  env.dispose();
});
