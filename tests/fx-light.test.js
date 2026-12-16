// The particle pool and the smoke clouds take the scene's light at the point
// they are born (fx/env.js: one probe per effect, never per particle or per
// frame) and carry it into the sprite batch's iLight: sun visibility, sky
// visibility, ground height, lamp light. These pin that a puff spawned in the
// dark or under a lamp is staged with that probe's values, so it is shaded like
// the wall it stands on, and that a cloud in a room with no sun on it is not
// sunlit. No renderer: the batch is the write surface only.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createParticles } from '../client/src/fx/particles.js';
import { createSmoke, CLOUD_SPRITES, MAX_CLOUDS } from '../client/src/fx/smoke.js';
import { STRIDE } from '../client/src/fx/spriteBatch.js';
import { KIND } from '../client/src/fx/kinds.js';

const EYE = { x: 0, y: 1.7, z: 0 };
const FWD = { x: 0, y: 0, z: 1 };
const CAPACITY = MAX_CLOUDS * CLOUD_SPRITES + 1;

/** The sprite batch's write surface: stage floats, depth keys, and what commit() got. */
function fakeBatch() {
  return { stage: new Float32Array(CAPACITY * STRIDE), key: new Float32Array(CAPACITY), committed: 0, commit(n) { this.committed = n; } };
}

/** iLight of staged sprite i: sun visibility, sky visibility, ground height, lamp light. */
function lightOf(batch, i) {
  const w = i * STRIDE;
  return { sun: batch.stage[w + 16], sky: batch.stage[w + 17], ground: batch.stage[w + 18], lamp: batch.stage[w + 19] };
}

function near(actual, expected, what) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${what}: ${actual} != ${expected}`);
}

/** One dust particle emitted under the probe's light, then integrated one frame. */
function dust(probe) {
  const batch = fakeBatch();
  const P = createParticles(batch, CAPACITY);
  P.setEnv(probe.sun, probe.sky, probe.ground, probe.lamp);
  P.emit(KIND.DUST, 0, 1, 0, 0, 0, 0, 0.3, 2, 2, 0.5, 0.5, 0.5, 0.6, 0);
  P.update(1 / 60, 0, EYE, FWD, 0, 0);
  assert.equal(batch.committed, 1, 'one live particle is staged');
  return batch;
}

/** One smoke cloud at the probe's light, 0.5 s into its life, burst in the air. */
function cloud(probe, los = () => true) {
  const batch = fakeBatch();
  const env = {
    sunDir: { x: 0.37, y: 0.84, z: 0.4 },
    groundBelow: () => -1e4,
    sample: () => ({ sun: probe.sun, sky: probe.sky, ground: -1e4, lamp: probe.lamp }),
  };
  const smoke = createSmoke({ world: { lineOfSight: () => los() } }, batch, env);
  smoke.add(1, 0, 0.5, 0, 2.5, 60_000, 0.5);
  smoke.update(1 / 60, 0, 0, EYE, FWD);
  assert.ok(batch.committed > 15, `a cloud stages its puffs: ${batch.committed}`);
  return batch;
}

test('a particle carries the light probe of the point it was emitted at', () => {
  const sunlit = lightOf(dust({ sun: 1, sky: 1, ground: 0, lamp: 0 }), 0);
  near(sunlit.sun, 1, 'sun in the open');
  near(sunlit.sky, 1, 'sky in the open');

  const shadowed = lightOf(dust({ sun: 0, sky: 1, ground: 0, lamp: 0 }), 0);
  near(shadowed.sun, 0, 'no sun in shade');

  // Indoors: no sun, a dark sky and a lamp, as fx/env.js measures it.
  const indoors = lightOf(dust({ sun: 0, sky: 0.35, ground: 0, lamp: 2.4 }), 0);
  near(indoors.sun, 0, 'no sun indoors');
  near(indoors.sky, 0.35, 'sky visibility indoors');
  near(indoors.lamp, 2.4, 'lamp light indoors');
  near(indoors.ground, 0, 'ground height');
});

test('a particle in the dark is not staged as a sunlit one', () => {
  const dark = lightOf(dust({ sun: 0, sky: 0.12, ground: 0, lamp: 0 }), 0);
  const bright = lightOf(dust({ sun: 1, sky: 1, ground: 0, lamp: 0 }), 0);
  assert.notEqual(dark.sun, bright.sun);
  assert.notEqual(dark.sky, bright.sky);
});

test('a smoke cloud is staged with the light probe of where it burst', () => {
  const open = lightOf(cloud({ sun: 1, sky: 1, lamp: 0 }), 0);
  near(open.sun, 1, 'puff sunlit in the open');
  near(open.sky, 1, 'sky in the open');
  near(open.lamp, 0, 'no lamp in the open');

  const indoors = lightOf(cloud({ sun: 0, sky: 0.35, lamp: 3 }, () => false), 0);
  near(indoors.sun, 0, 'puff not sunlit indoors');
  near(indoors.sky, 0.35, 'sky visibility indoors');
  near(indoors.lamp, 3, 'lamp light indoors');
});

test('every puff of a cloud under cover loses the sun', () => {
  const covered = cloud({ sun: 1, sky: 1, lamp: 0 }, () => false);
  for (let i = 0; i < covered.committed; i++) near(lightOf(covered, i).sun, 0, `puff ${i} in cover`);
  const open = cloud({ sun: 1, sky: 1, lamp: 0 }, () => true);
  for (let i = 0; i < open.committed; i++) near(lightOf(open, i).sun, 1, `puff ${i} in the open`);
});
