// ctx.environment (CONTRACT 9.7): the budgets of a whole map build, under plain
// Node. Every registered map is built for real (geometry, light bake, props,
// cables, fixtures, water, backdrop structures); decals cannot be painted
// without a DOM, but their triangles are counted, so the number checked here is
// the number a browser draws (tree cards aside: two triangles each).

import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { MAP_IDS, loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { createEnvironment } from '../client/src/world/index.js';
import { SLICE_LIMIT_MS, createSlicer } from '../client/src/world/util.js';

const SKIP_WORLD = simStatus().world ? false : 'shared/sim/world.js is a placeholder';
const TRIANGLE_BUDGET = 450000;
const WORLD_DRAWS = 60;
const DRESSING_DRAWS = 110;
/** What a browser adds to the dressing that Node cannot build: the two decal meshes and the tree cards. */
const DOM_ONLY_DRAWS = 3;

async function make(ctx = {}) {
  const errors = [];
  const env = createEnvironment();
  env.init({ debug: { reportError: (source, err) => errors.push(`${source}: ${(err && err.message) || err}`), registerCommand() {} }, ...ctx });
  await env.dev.ready();
  return { env, errors };
}

test('every map stays inside the triangle and draw-call budgets', { skip: SKIP_WORLD }, async () => {
  const { env, errors } = await make();
  for (const id of MAP_IDS) {
    const mapDef = await loadMap(id);
    const handle = await env.buildMap(mapDef);
    assert.ok(handle, `${id}: no handle`);
    const stats = env.dev.stats();
    assert.ok(stats.budgetTriangles >= stats.triangles, `${id}: the budget count leaves something out`);
    assert.ok(stats.budgetTriangles <= TRIANGLE_BUDGET, `${id}: ${stats.budgetTriangles} triangles (budget ${TRIANGLE_BUDGET}; world ${stats.worldTriangles}, props ${stats.props.triangles})`);
    assert.ok(stats.worldMeshes <= WORLD_DRAWS, `${id}: ${stats.worldMeshes} static-world draw calls (budget ${WORLD_DRAWS})`);
    assert.ok(stats.dressingMeshes + DOM_ONLY_DRAWS <= DRESSING_DRAWS, `${id}: ${stats.dressingMeshes} + ${DOM_ONLY_DRAWS} dressing draw calls (budget ${DRESSING_DRAWS})`);
    assert.equal(stats.props.standins, 0, `${id}: ${stats.props.standins} props fell back to the stand-in`);
    handle.dispose();
  }
  // buildMap itself reports a map that is over the triangle budget.
  assert.deepEqual(errors, []);
  env.dispose();
});

test('buildMap reports a map that draws more than the triangle budget', { skip: SKIP_WORLD }, async () => {
  const { env, errors } = await make();
  const mapDef = await loadMap('testrange');
  // The same map with its props repeated until it cannot fit.
  const crowd = [];
  for (let i = 0; crowd.length < 1400; i++) crowd.push({ ...mapDef.props[i % mapDef.props.length], seed: 1000 + i });
  const heavy = { ...mapDef, props: crowd };
  const handle = await env.buildMap(heavy, {});
  assert.ok(handle);
  assert.ok(env.dev.stats().budgetTriangles > TRIANGLE_BUDGET, 'the crowded map is not over budget: the test proves nothing');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /over the budget of 450000/);
  handle.dispose();
  env.dispose();
});

test('the slicer accounts for every slice and gives uninterruptible steps one of their own', async () => {
  let cancel = false;
  const slicer = createSlicer(() => cancel, 4);
  assert.equal(slicer.due(), false);
  const spin = (ms) => {
    const end = performance.now() + ms;
    while (performance.now() < end);
  };
  spin(6);
  assert.equal(slicer.due(), true);
  assert.equal(await slicer.pause(), false);
  assert.ok(slicer.longest >= 6 && slicer.longest < 60);
  // fresh(): no yield right after one, a yield once the slice has been used.
  const before = slicer.longest;
  assert.equal(await slicer.fresh(), false);
  spin(1.5);
  assert.equal(await slicer.fresh(), false);
  assert.equal(slicer.longest, before);
  // suspend() counts the time up to an await that yields by itself.
  slicer.stage = 'outside';
  spin(SLICE_LIMIT_MS + 3);
  slicer.suspend();
  slicer.resume();
  assert.ok(slicer.longest > SLICE_LIMIT_MS);
  assert.equal(slicer.longestStage, 'outside');
  assert.deepEqual(slicer.overruns.map((o) => o.stage), ['outside']);
  cancel = true;
  assert.equal(await slicer.pause(), true);
  assert.equal(slicer.cancelled, true);
});

test('a map build never runs longer than 12 ms without yielding', { skip: SKIP_WORLD }, async (t) => {
  // Wall-clock: meaningless while the machine is oversubscribed (other test files run beside this one).
  const busy = () => os.loadavg()[0] > os.cpus().length * 0.75;
  if (busy()) return t.skip(`machine load ${os.loadavg()[0].toFixed(1)} on ${os.cpus().length} cores`);
  const mapDef = await loadMap('testrange');
  const world = createWorld(mapDef);
  let best = null;
  let starved = 0;
  // The first build of a process runs on cold code; a preempted or collected slice is not the
  // build's doing either: the best of a few builds is what the build itself costs.
  for (let attempt = 0; attempt < 5 && !(best && best.longestSliceMs <= SLICE_LIMIT_MS); attempt++) {
    const { env } = await make({ world, mapDef });
    const cpu = process.cpuUsage();
    const wall = performance.now();
    const handle = await env.buildMap(mapDef);
    const used = process.cpuUsage(cpu);
    const elapsed = performance.now() - wall;
    assert.ok(handle);
    const stats = env.dev.stats();
    // A build that got clearly less CPU than wall time was waiting for a core, not working.
    if ((used.user + used.system) / 1000 < elapsed * 0.7) starved++;
    if (!best || stats.longestSliceMs < best.longestSliceMs) best = stats;
    handle.dispose();
    env.dispose();
  }
  if (best.longestSliceMs > SLICE_LIMIT_MS && (starved > 0 || busy())) return t.skip(`the process was starved of CPU during ${starved} builds (longest slice ${best.longestSliceMs} ms)`);
  assert.ok(best.longestSliceMs <= SLICE_LIMIT_MS, `longest slice ${best.longestSliceMs} ms in "${best.longestSliceIn}" (overruns ${JSON.stringify(best.overruns)})`);
  return undefined;
});
