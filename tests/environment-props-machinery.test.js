// The vehicle, machinery and crane props of ctx.environment (CONTRACT 9.7, 13.5):
// each comes from its own file, fits its collision boxes, stays inside the
// catalogue size and inside its triangle and draw-call budgets. Runs under
// plain Node like tests/environment-props.test.js.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { PROPS } from '../shared/props.js';
import { createEnvironment } from '../client/src/world/index.js';

/** Triangles per instance (toolkit.js: vehicles 4 000, machines 1 200, gantry 7 000) and material slots. */
const BUDGET = {
  sedan: [3300, 5],
  pickup: [3500, 5],
  cargo_truck: [3100, 5],
  forklift: [1900, 4],
  generator: [1200, 3],
  ac_unit: [750, 3],
  dumpster: [900, 3],
  water_tank: [1200, 3],
  gantry_crane: [5000, 5],
  shelf_rack: [800, 3],
  pipe_run: [900, 3],
};
const PROP_DIR = new URL('../client/src/world/props/', import.meta.url);

async function make(errors = []) {
  const env = createEnvironment();
  env.init({ debug: { reportError: (source, err) => errors.push(`${source}: ${(err && err.message) || err}`), registerCommand() {} } });
  await env.dev.ready();
  return env;
}

test('vehicles and machinery come from their own files inside their budgets', async () => {
  const errors = [];
  const env = await make(errors);
  for (const [id, [maxTriangles, maxSlots]] of Object.entries(BUDGET)) {
    assert.ok(existsSync(new URL(`${id}.js`, PROP_DIR)), `props/${id}.js is missing`);
    assert.equal(env.dev.registry.source(id), 'file', `${id} fell back to the stand-in`);
    for (const variant of PROPS[id].variants) {
      const object = env.buildProp(id, { variant, seed: 4242 });
      let triangles = 0;
      object.traverse((o) => {
        if (o.isMesh) triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.getAttribute('position').count) / 3;
      });
      assert.ok(triangles > 300, `${id}:${variant} has only ${triangles} triangles`);
      assert.ok(triangles <= maxTriangles, `${id}:${variant}: ${triangles} triangles (budget ${maxTriangles})`);
      assert.ok(object.children.length <= maxSlots, `${id}:${variant}: ${object.children.length} draw calls (budget ${maxSlots})`);
    }
  }
  assert.deepEqual(errors, []);
  env.dispose();
});

test('vehicles and machinery fit their collision and never leave the catalogue size', async () => {
  const env = await make();
  for (const id of Object.keys(BUDGET)) {
    const def = PROPS[id];
    const object = env.buildProp(id, { variant: def.variants[0] });
    const report = env.dev.registry.fitReport().find((r) => r.id === id);
    assert.ok(report && report.ok, `${id}: ${report ? report.problems.join('; ') : 'no fit report'}`);
    // Everything drawn, the parts that do not collide included, stays inside PropDef.size (5 cm of slack).
    const half = [def.size[0] / 2 + 0.05, def.size[1] + 0.05, def.size[2] / 2 + 0.05];
    // pipe_run hangs off its wall toward -Z: its footprint is not centred on the origin.
    const zMin = id === 'pipe_run' ? -def.size[2] - 0.05 : -half[2];
    const zMax = id === 'pipe_run' ? 0.05 : half[2];
    object.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        assert.ok(Math.abs(x) <= half[0] && y >= -0.06 && y <= half[1] && z >= zMin && z <= zMax, `${id}: vertex (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}) outside the catalogue size`);
      }
    });
  }
  env.dispose();
});

test('a vehicle is built the same way twice, and differently per paint variant', async () => {
  const env = await make();
  const a = env.buildProp('pickup', { variant: 'tan', seed: 9 });
  const b = env.buildProp('pickup', { variant: 'tan', seed: 9 });
  const pa = a.children[0].geometry.getAttribute('position').array;
  const pb = b.children[0].geometry.getAttribute('position').array;
  assert.equal(pa.length, pb.length);
  for (let i = 0; i < pa.length; i += 53) assert.equal(pa[i], pb[i]);
  const mean = (object) => {
    const c = object.children[0].geometry.getAttribute('color').array;
    const sum = [0, 0, 0];
    for (let i = 0; i < c.length; i += 3) for (let k = 0; k < 3; k++) sum[k] += c[i + k];
    return sum.map((v) => v / (c.length / 3));
  };
  const red = mean(env.buildProp('sedan', { variant: 'red' }));
  const blue = mean(env.buildProp('sedan', { variant: 'blue' }));
  assert.ok(red[0] > red[2] && blue[2] > blue[0], 'sedan variants do not take their paint');
  env.dispose();
});
