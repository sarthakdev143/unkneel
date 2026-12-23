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
import { createEnvironment } from '../client/src/world/index.js';
import { SLICE_LIMIT_MS, createSlicer } from '../client/src/world/util.js';

const TRIANGLE_BUDGET = 450000;
const WORLD_DRAWS = 60;
const DRESSING_DRAWS = 110;
/** What a browser adds to the dressing that Node cannot build: the two decal meshes and the tree cards. */
const DOM_ONLY_DRAWS = 3;
// Per-map solid ceilings, pinned at the measured count (2026-12-24, DS321):
// solids drive collision/nav cost, and a count is a deterministic function of
// the map build, so any growth re-measures and re-pins here deliberately.
// All sit under the CONTRACT 5.6 target of ≤1900 solids per map.
const SOLID_CEILINGS = {
  drydock: 1210,
  sandhaven: 1858,
  railyard: 1782,
  cordon: 1377,
  bluestone: 1269,
  foundry: 513,
  beacon: 494,
  graveyard: 286,
  testrange: 202,
};

async function make(ctx = {}) {
  const errors = [];
  const env = createEnvironment();
  env.init({ debug: { reportError: (source, err) => errors.push(`${source}: ${(err && err.message) || err}`), registerCommand() {} }, ...ctx });
  await env.dev.ready();
  return { env, errors };
}

test('every map stays inside the triangle, draw-call and solid budgets', async () => {
  assert.deepEqual(Object.keys(SOLID_CEILINGS).sort(), [...MAP_IDS].sort(), `SOLID_CEILINGS must pin exactly the maps in MAP_IDS (${MAP_IDS.join(', ')}); measure any new map and pin its ceiling here`);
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
    assert.ok(mapDef.solids.length <= SOLID_CEILINGS[id], `${id}: ${mapDef.solids.length} solids (ceiling ${SOLID_CEILINGS[id]})`);
    assert.equal(stats.props.standins, 0, `${id}: ${stats.props.standins} props fell back to the stand-in`);
    handle.dispose();
  }
  // buildMap itself reports a map that is over the triangle budget.
  assert.deepEqual(errors, []);
  env.dispose();
});

test('buildMap reports a map that draws more than the triangle budget', async () => {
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
  // suspend() counts the time up to an await that yields by itself, on a fresh slicer: under load
  // a preempted earlier slice can outlast this one, and that record's stage is truthfully ''.
  const sus = createSlicer(() => cancel, 4);
  sus.stage = 'outside';
  spin(SLICE_LIMIT_MS + 3);
  sus.suspend();
  sus.resume();
  assert.ok(sus.longest > SLICE_LIMIT_MS);
  assert.equal(sus.longestStage, 'outside');
  assert.deepEqual(sus.overruns.map((o) => o.stage), ['outside']);
  cancel = true;
  assert.equal(await slicer.pause(), true);
  assert.equal(slicer.cancelled, true);
});

/**
 * Why the machine looks oversubscribed, or null when it looks healthy. os.loadavg() is [0,0,0] on
 * Windows, so the guard also measures this process's own CPU over a half-second busy spin: a
 * descheduled process spends wall-clock time without CPU. Best of two spins separates an idle box
 * (0.88-1.03 on Windows, Node 24) from an oversubscribed one (0.31 with eight spinners on four
 * cores, 0.75-0.88 with other work running). A 100 ms spin was too short: Windows CPU accounting
 * ticks at ~15.6 ms and read 0.28-0.78 on an idle box.
 */
function oversubscribed() {
  const load = os.loadavg()[0];
  if (load > os.cpus().length * 0.75) return `machine load ${load.toFixed(1)} on ${os.cpus().length} cores`;
  let ratio = 0;
  for (let i = 0; i < 2; i++) {
    const cpu = process.cpuUsage();
    const t0 = performance.now();
    while (performance.now() - t0 < 500);
    const wall = performance.now() - t0;
    const used = process.cpuUsage(cpu);
    ratio = Math.max(ratio, (used.user + used.system) / 1000 / wall);
  }
  return ratio < 0.9 ? `a 500 ms busy spin got ${(ratio * 100).toFixed(0)}% CPU` : null;
}

test('a map build never runs longer than 12 ms without yielding', async (t) => {
  // Wall-clock: meaningless while the machine is oversubscribed (other test files run beside this one).
  const busy = oversubscribed();
  if (busy) return t.skip(`machine is oversubscribed: ${busy}`);
  const mapDef = await loadMap('testrange');
  const world = createWorld(mapDef);
  // Judge the median of three builds: the first build runs on cold code and one preempted or
  // collected slice is not the build's doing, but a sustained overrun shows in the median. Best-of-5
  // hid sustained overload: it kept the single fastest of five builds.
  const builds = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const { env } = await make({ world, mapDef });
    const handle = await env.buildMap(mapDef);
    assert.ok(handle);
    builds.push(env.dev.stats());
    handle.dispose();
    env.dispose();
  }
  builds.sort((a, b) => a.longestSliceMs - b.longestSliceMs);
  const median = builds[1];
  // A build yields through setTimeout(0), so its wall time includes sleep that is not CPU starvation
  // (a healthy build reads ~0.5 on CPU/wall): if the median is over the limit, probe the machine
  // again to tell starvation from a real overrun.
  if (median.longestSliceMs > SLICE_LIMIT_MS) {
    const starved = oversubscribed();
    if (starved) return t.skip(`the machine became oversubscribed during the builds: ${starved} (median longest slice ${median.longestSliceMs} ms)`);
  }
  assert.ok(median.longestSliceMs <= SLICE_LIMIT_MS, `median longest slice ${median.longestSliceMs} ms in "${median.longestSliceIn}" (builds ${builds.map((b) => b.longestSliceMs).join('/')} ms, overruns ${JSON.stringify(median.overruns)})`);
  return undefined;
});
