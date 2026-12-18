// app.loadWorld serialisation (CONTRACT 7.4): latest wins, the loaded map is
// reused, a superseded build resolves false and never announces itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorldLoader } from '../client/src/core/worldLoader.js';
import { EV, createEventBus } from '../shared/events.js';

const map = (id) => ({ id, lighting: { id }, lights: [] });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A ctx with an environment whose builds finish only when the test says so. */
function harness() {
  const events = createEventBus();
  const log = [];
  const builds = [];
  events.on(EV.WORLD_LOADED, (p) => log.push(`loaded:${p.mapDef.id}`));
  events.on(EV.WORLD_UNLOADED, () => log.push('unloaded'));
  const environment = {
    current: null,
    buildMap(mapDef, opts) {
      return new Promise((resolve) => {
        builds.push({
          id: mapDef.id,
          opts,
          /** Finish the build the way a real environment does: null when cancelled. */
          finish() {
            if (opts.isCancelled()) return resolve(null);
            const handle = { mapDef, dispose: () => log.push(`disposed:${mapDef.id}`) };
            environment.current = handle;
            return resolve(handle);
          },
        });
      });
    },
  };
  const ctx = {
    events,
    environment,
    engine: { setLighting: (l) => log.push(`lighting:${l.id}`), setStaticLights() {} },
    debug: { errors: [], reportError: (source, err) => ctx.debug.errors.push(`${source}: ${err.message}`) },
    world: null,
    mapDef: null,
  };
  const loader = createWorldLoader(ctx, { createWorld: (mapDef) => ({ world: mapDef.id }) });
  return { ctx, loader, log, builds };
}

test('a load builds the world, sets ctx and announces it', async () => {
  const { ctx, loader, log, builds } = harness();
  const progress = [];
  ctx.events.on(EV.LOAD_PROGRESS, (p) => progress.push([p.progress, p.label]));
  const p = loader.loadWorld(map('a'));
  await tick();
  assert.equal(loader.getLoadedMapId(), null, 'nothing is loaded during a build');
  assert.deepEqual(ctx.world, { world: 'a' });
  builds[0].opts.onProgress(0.5, 'Building geometry');
  builds[0].finish();
  assert.equal(await p, true);
  assert.equal(loader.getLoadedMapId(), 'a');
  assert.equal(ctx.mapDef.id, 'a');
  assert.deepEqual(log, ['lighting:a', 'loaded:a']);
  assert.deepEqual(progress.find((x) => x[0] === 0.5), [0.5, 'Building geometry']);
  assert.equal(progress[progress.length - 1][0], 1);
});

test('the in-flight map returns the same promise; the loaded map resolves at once', async () => {
  const { loader, builds } = harness();
  const p1 = loader.loadWorld(map('a'));
  const p2 = loader.loadWorld(map('a'));
  assert.equal(p1, p2);
  await tick();
  builds[0].finish();
  assert.equal(await p1, true);
  assert.equal(await loader.loadWorld(map('a')), true);
  assert.equal(builds.length, 1, 'the backdrop is reused, not rebuilt');
});

test('a newer load cancels the running one: it resolves false and is never announced', async () => {
  const { loader, log, builds } = harness();
  const first = loader.loadWorld(map('a'));
  await tick();
  const second = loader.loadWorld(map('b'));
  assert.equal(builds[0].opts.isCancelled(), true);
  builds[0].finish();
  assert.equal(await first, false);
  await tick();
  assert.equal(builds[1].id, 'b');
  builds[1].finish();
  assert.equal(await second, true);
  assert.equal(loader.getLoadedMapId(), 'b');
  assert.deepEqual(log.filter((l) => l.startsWith('loaded') || l === 'unloaded'), ['loaded:b'], 'no WORLD_LOADED for a, no unload of a world that never loaded');
});

test('of several queued loads only the newest runs', async () => {
  const { loader, builds } = harness();
  const a = loader.loadWorld(map('a'));
  await tick();
  const b = loader.loadWorld(map('b'));
  const c = loader.loadWorld(map('c'));
  builds[0].finish();
  assert.equal(await a, false);
  assert.equal(await b, false);
  await tick();
  assert.deepEqual(builds.map((x) => x.id), ['a', 'c'], 'b was never built');
  builds[1].finish();
  assert.equal(await c, true);
  assert.equal(loader.getLoadedMapId(), 'c');
});

test('replacing a loaded world unloads and disposes it first', async () => {
  const { loader, log, builds } = harness();
  const a = loader.loadWorld(map('a'));
  await tick();
  builds[0].finish();
  await a;
  log.length = 0;
  const b = loader.loadWorld(map('b'));
  await tick();
  assert.deepEqual(log.slice(0, 2), ['unloaded', 'disposed:a']);
  assert.equal(loader.getLoadedMapId(), null);
  builds[1].finish();
  assert.equal(await b, true);
  assert.equal(log[log.length - 1], 'loaded:b');
});

test('a cancel that arrives after the build finished still leaves nothing behind', async () => {
  const { ctx, loader, log, builds } = harness();
  const a = loader.loadWorld(map('a'));
  await tick();
  // The environment misses the cancel and returns a complete map.
  const handle = { mapDef: ctx.mapDef, dispose: () => log.push('disposed:a') };
  ctx.environment.current = handle;
  const b = loader.loadWorld(map('b'));
  builds[0].opts.isCancelled = () => false;
  builds[0].finish();
  assert.equal(await a, false);
  assert.ok(log.includes('disposed:a'));
  await tick();
  builds[1].finish();
  assert.equal(await b, true);
});

test('a missing or failing environment does not block the load', async () => {
  const { ctx, loader } = harness();
  ctx.environment = null;
  assert.equal(await loader.loadWorld(map('a')), true);
  ctx.environment = { current: null, buildMap: () => Promise.reject(new Error('boom')) };
  assert.equal(await loader.loadWorld(map('b')), true, 'play goes on without visuals');
  assert.ok(ctx.debug.errors.some((e) => e.includes('boom')));
  assert.equal(loader.getLoadedMapId(), 'b');
});

test('a match load keeps the end of the loading line for its warm-up: the build fills only its share', async () => {
  const { ctx, loader, builds } = harness();
  const progress = [];
  ctx.events.on(EV.LOAD_PROGRESS, (p) => progress.push(p.progress));
  const p = loader.loadWorld(map('a'), undefined, { share: 0.85 });
  await tick();
  builds[0].opts.onProgress(0.5, 'Building geometry');
  builds[0].finish();
  assert.equal(await p, true);
  assert.ok(progress.includes(0.425), 'half the build is half its share');
  assert.equal(progress.at(-1), 0.85, 'a built world reads 85 %, not 100');
});

test('a world that cannot be built at all (code WORLD_UNAVAILABLE) is no load: never announced, LOAD_FAILED for the app', async () => {
  const { ctx, loader, log } = harness();
  const errors = [];
  const payloads = [];
  ctx.events.on(EV.NET_ERROR, (p) => { errors.push(p.code); payloads.push(p); });
  ctx.environment = {
    current: null,
    buildMap: () => Promise.reject(Object.assign(new Error('the mesher could not load'), { code: 'WORLD_UNAVAILABLE' })),
  };
  assert.equal(await loader.loadWorld(map('c')), false, 'no world-less match');
  assert.deepEqual(errors, ['LOAD_FAILED']);
  assert.equal(payloads[0].detail, 'world-unavailable', 'the detail names the failed world build');
  assert.equal(loader.getLoadedMapId(), null);
  assert.ok(!log.some((l) => l.startsWith('loaded:')));
  // A later load of the same map tries again.
  ctx.environment = { current: null, buildMap: async (mapDef) => (ctx.environment.current = { mapDef, dispose() {} }) };
  assert.equal(await loader.loadWorld(map('c')), true);
});

test('a load held until a promise (CrazyGames\' early world, until its match load asks for its world) is announced only then; cancelled while held, it leaves nothing behind', async () => {
  const { loader, log, builds } = harness();
  let open;
  const held = new Promise((resolve) => (open = resolve));
  const p = loader.loadWorld(map('a'), undefined, { announceAfter: held });
  await tick();
  builds[0].finish();
  await tick();
  assert.equal(loader.getLoadedMapId(), null, 'built, but not announced while held');
  assert.deepEqual(log.filter((l) => l.startsWith('loaded')), []);
  // The same map asked for meanwhile (the match's load) is the same build.
  assert.equal(loader.loadWorld(map('a')), p);
  open();
  assert.equal(await p, true);
  assert.deepEqual(log.filter((l) => l.startsWith('loaded')), ['loaded:a']);

  // Held, then superseded by another map: the held build is disposed and never announced.
  const second = harness();
  let open2;
  const held2 = new Promise((resolve) => (open2 = resolve));
  const pb = second.loader.loadWorld(map('b'), undefined, { announceAfter: held2 });
  await tick();
  second.builds[0].finish();
  await tick();
  const pc = second.loader.loadWorld(map('c'));
  open2();
  assert.equal(await pb, false);
  await tick();
  second.builds[1].finish();
  assert.equal(await pc, true);
  assert.deepEqual(second.log.filter((l) => /^(loaded|disposed)/.test(l)), ['disposed:b', 'loaded:c']);
});

test('a held load superseded or cancelled before its promise (load-3: another map named during the boot) stops waiting at once: the next map builds now, not when the match load asks', async () => {
  /** The promise's value, or 'stuck' if it does not settle soon. */
  const within = (p) => Promise.race([p, new Promise((resolve) => setTimeout(() => resolve('stuck'), 200))]);
  for (const builtFirst of [true, false]) {
    const { loader, log, builds } = harness();
    const never = new Promise(() => {});
    const pa = loader.loadWorld(map('a'), undefined, { announceAfter: never });
    await tick();
    if (builtFirst) {
      builds[0].finish();
      await tick();
    }
    const pb = loader.loadWorld(map('b'), undefined, { announceAfter: never });
    if (!builtFirst) builds[0].finish();
    assert.equal(await within(pa), false, `${builtFirst ? 'held' : 'building'}: superseded, never announced`);
    await tick();
    assert.deepEqual(builds.map((b) => b.id), ['a', 'b'], 'b builds although nothing released a');
    assert.equal(log.includes('loaded:a'), false);
    // b is held in its turn: a cancel (the app going) ends its wait too, and leaves nothing behind.
    builds[1].finish();
    await tick();
    loader.cancel();
    assert.equal(await within(pb), false);
    assert.deepEqual(log.filter((l) => /^(loaded|disposed)/.test(l)), [...(builtFirst ? ['disposed:a'] : []), 'disposed:b']);
  }
});

test('isBuilding (polish 5): true while a world builds, false once a finished build is only held unannounced; isLoading covers both', async () => {
  const { loader, builds } = harness();
  assert.equal(loader.isBuilding(), false);
  let release;
  const held = new Promise((r) => (release = r));
  const p = loader.loadWorld(map('a'), undefined, { announceAfter: held });
  await tick();
  assert.equal(loader.isBuilding(), true, 'building');
  assert.equal(loader.isLoading(), true);
  builds[0].finish();
  await tick();
  await tick();
  assert.equal(loader.isBuilding(), false, 'built, held for its match: nothing is being built (Home need not wait for it)');
  assert.equal(loader.isLoading(), true, 'still in flight for the app: held, unannounced');
  release();
  assert.equal(await p, true);
  assert.equal(loader.isBuilding(), false);
  assert.equal(loader.isLoading(), false);
});
