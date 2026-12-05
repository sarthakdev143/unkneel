// Bevelled solids (Solid.bevel, client/src/world/staticWorld.js meshBevelled): rounded drawn edges over a
// box collision. Two cut blocks on a slab, side by side, and one standing alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MapBuilder } from '../shared/maps/builder.js';
import { meshStaticWorld } from '../client/src/world/staticWorld.js';
import { createSlicer } from '../client/src/world/util.js';

async function build(bevel) {
  const b = new MapBuilder({ id: 'bevel_test', name: 'Bevel Test', blurb: 'Cut blocks on a slab.' });
  b.bounds([-10, -0.5, -10], [10, 8, 10]);
  b.ground('concrete');
  b.seal();
  b.box([-2, 0, -1], [0, 1.5, 1], 'granite_block', { bevel });
  b.box([0, 0, -1], [2, 1.5, 1], 'granite_block', { bevel });
  b.box([4, 0, -1], [5, 1, 0], 'granite_block', { bevel });
  const mapDef = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
  const mesh = await meshStaticWorld(mapDef, { tileSize: () => 2, slicer: createSlicer(() => false) });
  return { mapDef, mesh, blocks: [...mesh.batches.values()].find((x) => x.surface === 'granite_block').mesh };
}

test('a bevelled block is drawn inside its box, every triangle facing out, its edges rounded and its foot on the slab', async () => {
  const { blocks, mesh } = await build(0.04);
  assert.ok(mesh.stats.bevelled === 3 && mesh.stats.bevelEdges > 0);
  const P = blocks.position;
  const N = blocks.normal;
  let oblique = 0;
  for (let v = 0; v < blocks.count; v++) {
    const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    const inside = (x >= -2 - 1e-6 && x <= 2 + 1e-6 && z >= -1 - 1e-6 && z <= 1 + 1e-6 && y >= -1e-6 && y <= 1.5 + 1e-6) || (x >= 4 - 1e-6 && x <= 5 + 1e-6 && z >= -1 - 1e-6 && z <= 1e-6 && y >= -1e-6 && y <= 1 + 1e-6);
    assert.ok(inside, `a vertex outside the boxes: ${x}, ${y}, ${z}`);
    const n = [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]];
    if (n.filter((c) => Math.abs(c) > 0.2).length > 1) oblique++;
  }
  assert.ok(oblique > 0, 'rounded edges have normals between the faces');
  const I = blocks.index;
  for (let t = 0; t < blocks.indexCount; t += 3) {
    const [a, b, c] = [I[t], I[t + 1], I[t + 2]];
    const e1 = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]);
    const e2 = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
    const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const nn = [0, 1, 2].map((k) => N[a * 3 + k] + N[b * 3 + k] + N[c * 3 + k]);
    if (Math.hypot(...g) < 1e-9) continue;
    assert.ok(g[0] * nn[0] + g[1] * nn[1] + g[2] * nn[2] > 0, 'a triangle wound against its normals');
    // Nothing lies on the slab facing down, and no face of the blocks is drawn on the slab (their feet are covered).
    const cy = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3;
    if (cy < 1e-6) assert.ok(nn[1] > 0, 'only the notch caps lie on the slab, facing up');
  }
});

test('the bevel changes nothing but the drawing: the same collision boxes, and a square block meshes as before', async () => {
  const square = await build(0);
  const round = await build(0.04);
  assert.deepEqual(round.mapDef.solids.map((s) => [s.min, s.max]), square.mapDef.solids.map((s) => [s.min, s.max]));
  assert.equal(square.mesh.stats.bevelled, 0);
  assert.ok(round.blocks.indexCount > square.blocks.indexCount, 'the rounded edges cost triangles');
});
