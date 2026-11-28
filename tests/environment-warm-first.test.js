// ctx.environment (CONTRACT 9.7): a map build never makes a texture inside one of its own slices. A
// finish's detail pack is made on the main thread (materials/finishes.js: 99-213 ms a pack under Node),
// and a finish asked for before its pack is in makes the pack there and then, inside the slice that
// asked: Drydock's 'props' slice was 224 ms of it under Node with the real materials (home-smooth). So the
// build warms its finishes apart from the surfaces (never behind the texture worker), warms what a
// prop model needs as soon as the model is made, and waits, yielding, for every pack before the
// first step that draws with one. Under Node with the real materials subsystem (no worker).

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { createEnvironment } from '../client/src/world/index.js';
import { createMaterials } from '../client/src/materials/index.js';
import { FINISHES } from '../client/src/materials/finishes.js';

const SKIP_WORLD = simStatus().world ? false : 'shared/sim/world.js is a placeholder';

test('a build asks for no finish before its pack is made: it waits for the packs before the props', { skip: SKIP_WORLD }, async () => {
  const mapDef = await loadMap('testrange');
  const errors = [];
  const debug = { reportError: (source, err) => errors.push(`${source}: ${(err && err.message) || err}`), registerCommand() {} };
  const ctx = { world: createWorld(mapDef), mapDef, debug, materials: createMaterials({ textureSize: 64 }) };
  await ctx.materials.init(ctx);
  const env = createEnvironment();
  env.init(ctx);
  await env.dev.ready();
  // A first build makes every prop model (the registry keeps them): the second build's models are
  // ready at once, so it reaches its props as soon as it can.
  (await env.buildMap(mapDef)).dispose();

  // The second build, on fresh materials whose finish warm-ups are held (a busy texture scheduler)
  // until a second after the build says it is placing props.
  const materials = createMaterials({ textureSize: 64 });
  await materials.init(ctx);
  ctx.materials = materials;
  let release = () => {};
  const held = new Promise((resolve) => (release = resolve));
  const warmup = materials.warmup;
  materials.warmup = (ids, onProgress, opts) => (ids.some((id) => id.startsWith('finish:')) ? held.then(() => warmup(ids, onProgress, opts)) : warmup(ids, onProgress, opts));
  const asked = [];
  const cold = [];
  const getFinish = materials.getFinish;
  materials.getFinish = (id, opts) => {
    const pack = FINISHES[id]?.pack;
    if (pack) {
      asked.push(pack);
      if (!materials.dev.stats().packs.some((p) => p.id === pack)) cold.push(`${id} (${pack})`);
    }
    return getFinish(id, opts);
  };
  let releasing = false;
  const handle = await env.buildMap(mapDef, {
    onProgress: (fraction, label) => {
      if (label === 'Placing props' && !releasing) {
        releasing = true;
        setTimeout(release, 1000);
      }
    },
  });
  assert.ok(handle, 'the build finished');
  // The test proves something: the build draws with packs, one of them (the props' fabric) only the props use.
  assert.ok(asked.includes('weave'), `no prop finish asked for: ${[...new Set(asked)].join(', ')}`);
  assert.deepEqual(cold, [], 'a finish was asked for before its pack was made (the pack was made inside a slice)');
  assert.deepEqual(errors, []);
  handle.dispose();
  env.dispose();
  materials.dispose();
});

test('the build\'s progress never steps back while prop models warm their materials during the asset wait', { skip: SKIP_WORLD }, async () => {
  const mapDef = await loadMap('testrange');
  const debug = { reportError() {}, registerCommand() {} };
  const ctx = { world: createWorld(mapDef), mapDef, debug, materials: createMaterials({ textureSize: 64 }) };
  await ctx.materials.init(ctx);
  // A world asset that is a while coming (and then missing): prop models fill the wait, each warming
  // what it is drawn with as it is made.
  const env = createEnvironment({ loadWorldAsset: () => new Promise((resolve) => setTimeout(() => resolve(null), 1500)) });
  env.init(ctx);
  await env.dev.ready();
  // Only the build start's warm-up drives the line (Generating materials, 0 to 0.28): a warm-up a prop
  // model sends later is told nothing, or it would say 0 again whenever it finished.
  const calls = [];
  const warmup = ctx.materials.warmup;
  ctx.materials.warmup = (ids, onProgress, opts) => {
    calls.push({ ids: ids.join(','), progress: typeof onProgress === 'function' });
    return warmup(ids, onProgress, opts);
  };
  const seen = [];
  const handle = await env.buildMap(mapDef, { onProgress: (fraction, label) => seen.push([fraction, label]) });
  assert.ok(handle);
  const stats = env.dev.stats();
  assert.ok(stats.phases.find(([name]) => name === 'prop models (asset wait)')[1] > 0, 'models were made during the asset wait');
  const told = calls.filter((c) => c.progress);
  assert.equal(told.length, 1, `warm-ups given the progress line: ${JSON.stringify(told)}`);
  assert.ok(calls.length > 3, 'prop models sent warm-ups of their own');
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i][0] >= seen[i - 1][0], `progress stepped back at ${i}: ${JSON.stringify(seen.slice(Math.max(0, i - 2), i + 1))}`);
  handle.dispose();
  env.dispose();
  ctx.materials.dispose();
});

test('on Home the build has the engine prepare each part\'s programs as it is made (prepareWorld, the program queue) and never waits for them; nothing goes through compileAsync', { skip: SKIP_WORLD }, async () => {
  const mapDef = await loadMap('testrange');
  const prepared = [];
  const compiled = [];
  const engine = {
    scene: { add: () => {} },
    // Never done: the build must not wait on it (the world gate holds Home's warm frames instead).
    prepareWorld: (root) => {
      let meshes = 0;
      root.traverse((o) => (meshes += o.isMesh ? 1 : 0));
      prepared.push(meshes);
      return new Promise(() => {});
    },
    precompile: (root) => {
      compiled.push(root);
      return new Promise(() => {});
    },
  };
  const env = createEnvironment();
  env.init({ world: createWorld(mapDef), mapDef, debug: { reportError() {}, registerCommand() {} }, engine, app: { getState: () => 'menu' } });
  await env.dev.ready();
  const t0 = performance.now();
  const handle = await env.buildMap(mapDef);
  assert.ok(handle, 'built, though no preparation ever finished');
  assert.ok(prepared.length >= 3, `prepared in parts as they were made (${prepared.join(', ')})`);
  assert.ok(prepared[0] > 0 && prepared[0] < prepared[prepared.length - 1], 'the world meshes first, the whole group last');
  assert.equal(prepared[prepared.length - 1], handle.stats.meshes, 'the last call holds everything the world draws');
  assert.deepEqual(compiled, [], 'no compileAsync batch (its programs would skip their first use and warm draw)');
  assert.ok(env.dev.stats().phases.find(([n]) => n === 'precompile')[1] < 1000, `not waited for (${Math.round(performance.now() - t0)} ms build)`);
  handle.dispose();
  env.dispose();
});

test('a build started off Home (boot, a match load) compiles each part as builds always did and waits for the last (capped), even once Home is up; one started on Home keeps Home\'s way after PLAY (home-smooth)', { skip: SKIP_WORLD }, async () => {
  // prepareWorld's one link at a time off Home, or Home's plan made again over parts compiled at boot,
  // left a match load's warm-up 15-20 programs to link after the world.
  const mapDef = await loadMap('testrange');
  // The state at the build's start, then the state from its first part on.
  for (const [first, then] of [['boot', 'boot'], ['loading', 'loading'], ['boot', 'menu'], ['menu', 'loading'], ['menu', 'menu']]) {
    const label = `${first} then ${then}`;
    const prepared = [];
    const compiled = [];
    let state = first;
    const engine = {
      scene: { add: () => {} },
      prepareWorld: (root) => {
        prepared.push(root);
        return new Promise((resolve) => setTimeout(resolve, 300));
      },
      precompile: (root) => {
        let meshes = 0;
        root.traverse((o) => (meshes += o.isMesh ? 1 : 0));
        compiled.push(meshes);
        // Each is done 300 ms later: a build off Home waits for the last.
        return new Promise((resolve) => setTimeout(resolve, 300));
      },
    };
    const env = createEnvironment();
    env.init({ world: createWorld(mapDef), mapDef, debug: { reportError() {}, registerCommand() {} }, engine, app: { getState: () => state } });
    await env.dev.ready();
    const building = env.buildMap(mapDef);
    state = then;
    const handle = await building;
    assert.ok(handle, label);
    const waited = env.dev.stats().phases.find(([n]) => n === 'precompile')[1];
    if (first === 'menu') {
      assert.deepEqual(compiled, [], `${label}: Home's way throughout`);
      assert.ok(prepared.length >= 3, label);
      // On Home never waited for; a match load that took the build over waits for its last, as any.
      if (then === 'menu') assert.ok(waited < 250, `${label}: never waited for (${waited} ms)`);
      else assert.ok(waited >= 250, `${label}: the last waited for, as main's (${waited} ms)`);
    } else {
      assert.deepEqual(prepared, [], `${label}: nothing prepared Home's way`);
      assert.ok(compiled.length >= 3, `${label}: compiled in parts (${compiled.join(', ')})`);
      assert.equal(compiled[compiled.length - 1], handle.stats.meshes, `${label}: the last holds everything`);
      assert.ok(waited >= 250, `${label}: the last precompile waited for (${waited} ms)`);
    }
    handle.dispose();
    env.dispose();
  }
});

test('merged props are built in arrays sized once for everything they hold: no array outgrown and left as garbage (the props slice\'s collections, home-smooth)', { skip: SKIP_WORLD }, async () => {
  const mapDef = await loadMap('testrange');
  const env = createEnvironment();
  env.init({ world: createWorld(mapDef), mapDef, debug: { reportError() {}, registerCommand() {} } });
  await env.dev.ready();
  const handle = await env.buildMap(mapDef);
  const props = env.dev.stats().props;
  assert.ok(props.mergedMeshes > 0, 'the map has merged props: the test proves something');
  assert.equal(props.mergedGrown, 0, `${props.mergedGrown} array reallocations while merging props`);
  handle.dispose();
  env.dispose();
});
