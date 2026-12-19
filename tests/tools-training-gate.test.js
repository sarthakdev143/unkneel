// tools/lib/levelsOff.mjs: the training check's levels-off window. Fixtures are CI run 50498193426
// (job 155819376643) per-loop samples verbatim; the gate failed there on geometries read last-loop
// (drydock loop 10, 198) against its pre-saturation previous visit (loop 6, 186) across sandhaven's
// first visit at loop 7, while the post-saturation repeats sat flat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLevelsOff, saturationLoop } from '../tools/lib/levelsOff.mjs';

const at = (loop, world, heapMB, geometries, textures) => ({
  loop,
  sample: { world, heapMB, geometries, textures, texUploaded: textures, listeners: 295, dom: 1164 },
});

// Run 50498193426's samples, loops 1-10 (bag one foundry..sandhaven, then sandhaven/cordon/drydock).
const runLoops = () => [
  at(1, 'foundry', 25.4, 133, 130),
  at(2, 'cordon', 26.9, 106, 137),
  at(3, 'bluestone', 27.5, 83, 150),
  at(4, 'railyard', 29.0, 157, 146),
  at(5, 'beacon', 29.6, 139, 150),
  at(6, 'drydock', 29.0, 186, 150),
  at(7, 'sandhaven', 30.4, 198, 153),
  at(8, 'sandhaven', 30.7, 197, 153),
  at(9, 'cordon', 30.2, 107, 155),
  at(10, 'drydock', 30.8, 198, 153),
];

test('training gate: saturation is the last first visit (sandhaven, loop 7)', () => {
  assert.equal(saturationLoop(runLoops()).loop, 7);
});

test('training gate: run 50498193426 passes on the post-saturation pair, not drydock loop 6 -> 10', () => {
  const v = evaluateLevelsOff(runLoops());
  assert.equal(v.ok, true);
  // Heap slope post-saturation: (30.8 - 30.4) / 3 = 0.133 MB a loop < 0.2.
  assert.ok(Math.abs(v.slope - 0.4 / 3) < 1e-9, `slope ${v.slope}`);
  // Geometry pair is sandhaven loop 7 -> 8 (198 -> 197), never the pre-saturation drydock baseline.
  assert.equal(v.pair.prior.loop, 7);
  assert.equal(v.pair.next.loop, 8);
  assert.equal(v.pair.next.sample.world, 'sandhaven');
  assert.ok(v.pair.next.sample.geometries <= v.pair.prior.sample.geometries + 2);
});

test('training gate: a synthetic per-repeat geometry leak still fails', () => {
  const loops = runLoops();
  loops[7].sample.geometries = 210; // sandhaven repeat keeps +12: 198 -> 210 > 198 + 2.
  assert.equal(evaluateLevelsOff(loops).ok, false);
});

test('training gate: a synthetic unbounded heap slope still fails', () => {
  const loops = runLoops();
  loops[9].sample.heapMB = 32.5; // (32.5 - 30.4) / 3 = 0.7 MB a loop > 0.2.
  const v = evaluateLevelsOff(loops);
  assert.ok(v.slope > 0.2);
  assert.equal(v.ok, false);
});

test('training gate: no post-saturation same-world pair fails closed (tool runs more loops)', () => {
  const loops = runLoops();
  // Bag two's first three draws exclude the saturation world: every repeat's prior visit is the
  // pre-saturation one, so no clean geometry pair exists yet.
  loops[7] = at(8, 'railyard', 30.7, 157, 153);
  loops[8] = at(9, 'beacon', 30.2, 139, 155);
  loops[9] = at(10, 'bluestone', 30.8, 83, 153);
  const v = evaluateLevelsOff(loops);
  assert.equal(v.pair, null);
  assert.equal(v.ok, false);
});
