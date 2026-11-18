// ctx.environment (CONTRACT 9.7): the map pipeline under plain Node. No DOM, so
// decals and tree cards are skipped by the module itself; geometry, the light
// bake, props, cables, fixtures, water and the backdrop terrain are real.

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createEnvironment } from '../client/src/world/index.js';
import { meshStaticWorld } from '../client/src/world/staticWorld.js';
import { createSlicer } from '../client/src/world/util.js';
import { BACKDROP_RENDER_ORDER } from '../client/src/world/backdrop.js';

const world = simStatus().world;
const SKIP_WORLD = world ? false : 'shared/sim/world.js is a placeholder';

async function make(ctx = {}) {
  const errors = [];
  const env = createEnvironment();
  env.init({ debug: { reportError: (source, err) => errors.push(`${source}: ${(err && err.stack) || err}`), registerCommand() {} }, ...ctx });
  await env.dev.ready();
  return { env, errors };
}

test('a cancelled buildMap resolves null and leaves nothing behind', async () => {
  const mapDef = await loadMap('testrange');
  const { env } = await make();
  const first = await env.buildMap(mapDef, { isCancelled: () => true });
  assert.equal(first, null);
  assert.equal(env.current, null);
  // Cancelled half way: after the first progress report of the bake.
  let cancel = false;
  const second = await env.buildMap(mapDef, {
    onProgress: (fraction, label) => {
      if (label === 'Baking light') cancel = true;
    },
    isCancelled: () => cancel,
  });
  assert.equal(second, null);
  assert.equal(env.current, null);
  env.dispose();
});

test('a newer buildMap supersedes one in flight', async () => {
  const mapDef = await loadMap('testrange');
  const { env } = await make();
  const a = env.buildMap(mapDef);
  const b = env.buildMap(mapDef);
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(ra, null);
  assert.ok(rb && rb.mapDef === mapDef);
  assert.equal(env.current, rb);
  env.dispose();
  assert.equal(env.current, null);
});

test('buildMap reports labelled progress and a complete handle', { skip: SKIP_WORLD }, async () => {
  const mapDef = await loadMap('testrange');
  const { env, errors } = await make({ world: createWorld(mapDef), mapDef });
  const labels = [];
  let last = -1;
  const handle = await env.buildMap(mapDef, {
    onProgress: (fraction, label) => {
      assert.ok(fraction >= last - 1e-9 && fraction <= 1, `progress went from ${last} to ${fraction}`);
      last = fraction;
      if (labels[labels.length - 1] !== label) labels.push(label);
    },
  });
  assert.deepEqual(labels, ['Generating materials', 'Building geometry', 'Baking light', 'Placing props', 'Dressing the set']);
  assert.equal(last, 1);
  assert.deepEqual(errors, []);
  assert.ok(handle && handle.mapDef === mapDef && handle.group && typeof handle.dispose === 'function');
  for (const key of ['meshes', 'triangles', 'instances', 'buildMs']) assert.ok(Number.isFinite(handle.stats[key]), `stats.${key}`);
  assert.equal(handle.stats.instances, mapDef.props.length);
  assert.ok(handle.stats.triangles > 5000 && handle.stats.triangles < 450000);

  // Static world: one mesh per surface, with exactly the attributes of CONTRACT 9.5.
  const worldMeshes = handle.group.children.filter((o) => o.name.startsWith('world:'));
  assert.ok(worldMeshes.length >= 5 && worldMeshes.length <= 60);
  let darkest = 1;
  let brightest = 0;
  for (const mesh of worldMeshes) {
    const g = mesh.geometry;
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['bake', 2]]) {
      assert.equal(g.getAttribute(name)?.itemSize, size, `${mesh.name}: attribute ${name}`);
    }
    const bake = g.getAttribute('bake').array;
    for (let i = 0; i < bake.length; i += 2) {
      assert.ok(bake[i] >= 0 && bake[i] <= 1.0001, `${mesh.name}: bake.x ${bake[i]}`);
      assert.ok(bake[i + 1] >= 0 && bake[i + 1] <= 4.0001, `${mesh.name}: bake.y ${bake[i + 1]}`);
      if (bake[i] < darkest) darkest = bake[i];
      if (bake[i] > brightest) brightest = bake[i];
    }
    assert.equal(mesh.castShadow, true);
    assert.equal(mesh.receiveShadow, true);
  }
  assert.ok(darkest < 0.2, `nothing in the world is dark (min bake ${darkest})`);
  assert.ok(brightest > 0.95, `nothing in the world sees the sky (max bake ${brightest})`);

  // three keys a program on instancing: a material shared by instanced props and plain meshes
  // would switch program at every change between them, every frame (getParameters churn). Each
  // material serves one kind of mesh.
  const instancedMats = new Set();
  const plainMats = new Set();
  handle.group.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) (o.isInstancedMesh ? instancedMats : plainMats).add(m);
  });
  assert.ok(instancedMats.size > 0, 'the range has instanced props');
  for (const m of instancedMats) assert.ok(!plainMats.has(m), `${m.name}: drawn by instanced and plain meshes both`);

  // The opaque backdrop draws after everything else that is opaque (and before the sky dome at
  // 1e6), so the depth test rejects what the walls hide before it is shaded; its transparent
  // smoke keeps the default order of the transparent list.
  const backdrop = handle.group.children.filter((o) => o.name.startsWith('backdrop:'));
  assert.ok(backdrop.some((o) => o.name === 'backdrop:terrain'), 'the terrain is built');
  assert.ok(BACKDROP_RENDER_ORDER > 0 && BACKDROP_RENDER_ORDER < 1e6);
  for (const mesh of backdrop) {
    if (mesh.material.transparent) assert.equal(mesh.renderOrder, 0, `${mesh.name}: transparent`);
    else assert.equal(mesh.renderOrder, BACKDROP_RENDER_ORDER, `${mesh.name}: drawn late`);
  }

  // Sky visibility: open yard against the ground floor of the office.
  assert.ok(env.getSkyVisibility(-3, 1.6, 6) > 0.8);
  assert.ok(env.getSkyVisibility(14.5, 1.5, -9) < 0.25);

  // A second build of the same map reuses the baked light.
  const again = await env.buildMap(mapDef);
  assert.ok(again && env.dev.stats().bakeCached === true);
  assert.equal(handle.group.children.length, 0, 'the previous map was not disposed');
  again.dispose();
  assert.equal(env.current, null);
  env.dispose();
});

test('faces hidden by neighbouring solids are culled and no quad exceeds 2 m', async () => {
  const b = new MapBuilder({ id: 'env_test', name: 'Env Test', blurb: 'Two touching blocks on a slab.' });
  b.bounds([-10, -0.5, -10], [10, 8, 10]);
  b.ground('concrete');
  b.seal();
  b.box([-2, 0, -2], [0, 2, 2], 'brick');
  b.box([0, 0, -2], [2, 2, 2], 'brick');
  const mapDef = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
  const slicer = createSlicer(() => false);
  const mesh = await meshStaticWorld(mapDef, { tileSize: () => 4, slicer });
  const brick = [...mesh.batches.values()].find((x) => x.surface === 'brick').mesh;
  const P = brick.position;
  let onSeam = 0;
  let longest = 0;
  for (let t = 0; t < brick.indexCount; t += 3) {
    const [i, j, k] = [brick.index[t], brick.index[t + 1], brick.index[t + 2]];
    // The two faces at x = 0 touch each other and must be gone; so must the undersides on the slab.
    if ([i, j, k].every((v) => Math.abs(P[v * 3]) < 1e-6)) onSeam++;
    assert.ok(![i, j, k].every((v) => Math.abs(P[v * 3 + 1]) < 1e-6), 'a face lying on the ground slab was kept');
    for (const [a, c] of [[i, j], [j, k], [k, i]]) {
      const d = Math.hypot(P[a * 3] - P[c * 3], P[a * 3 + 1] - P[c * 3 + 1], P[a * 3 + 2] - P[c * 3 + 2]);
      // Quad edges are at most 2 m; a diagonal at most 2 * sqrt(2).
      if (d > longest) longest = d;
    }
  }
  assert.equal(onSeam, 0, 'the faces between the two blocks were kept');
  assert.ok(longest <= 2 * Math.SQRT2 + 1e-6, `an edge of ${longest.toFixed(2)} m`);
  // The ground under the blocks is cut out (nothing is drawn where nobody can look).
  const ground = [...mesh.batches.values()].find((x) => x.surface === 'concrete').mesh;
  const G = ground.position;
  for (let t = 0; t < ground.indexCount; t += 3) {
    const cx = (G[ground.index[t] * 3] + G[ground.index[t + 1] * 3] + G[ground.index[t + 2] * 3]) / 3;
    const cy = (G[ground.index[t] * 3 + 1] + G[ground.index[t + 1] * 3 + 1] + G[ground.index[t + 2] * 3 + 1]) / 3;
    const cz = (G[ground.index[t] * 3 + 2] + G[ground.index[t + 1] * 3 + 2] + G[ground.index[t + 2] * 3 + 2]) / 3;
    assert.ok(!(Math.abs(cy) < 1e-6 && Math.abs(cx) < 1.9 && Math.abs(cz) < 1.9), 'ground drawn under a block');
  }
});
