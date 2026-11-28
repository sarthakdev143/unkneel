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

test('the atlas is painted in the worker on Home\'s builds only: off Home (boot, a match load) the page paints it, as it did (a worker starting on a busy laptop made a returning player\'s build 0.3-0.4 s longer)', { skip: SKIP_WORLD }, async () => {
  const mapDef = await loadMap('testrange');
  const engine = { scene: { add: () => {} }, prepareWorld: () => Promise.resolve(true), precompile: () => Promise.resolve() };
  for (const [state, want] of [['menu', true], ['boot', false], ['loading', false]]) {
    const seen = [];
    const decalLayer = (opts) => {
      seen.push(opts.worker);
      return createDecalLayer(opts);
    };
    const env = createEnvironment({ decalLayer });
    env.init({ world: createWorld(mapDef), mapDef, debug: { reportError() {}, registerCommand() {} }, engine, app: { getState: () => state } });
    await env.dev.ready();
    const handle = await env.buildMap(mapDef);
    assert.ok(handle, state);
    assert.deepEqual(seen, [want], `${state}: worker ${want}`);
    handle.dispose();
    env.dispose();
  }
});
