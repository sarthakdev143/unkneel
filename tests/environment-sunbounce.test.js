// LightingPreset.sunBounce (CONTRACT 9.4): the light bake's bounce of the sun off sunlit surfaces
// into the shade. Off (0) the bake is the model it always was; on, a wall in shade across a lane from
// a sunlit one is lifted, and the light asset's key says so.

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { createBaker, createSkyField } from '../client/src/world/lightBake.js';
import { lightKey } from '../client/src/world/assetCodec.js';
import { sunBounce } from '../client/src/world/worldAsset.js';

const SKIP = simStatus().world ? false : 'shared/sim/world.js is a placeholder';

test('no bounce is the old bake, value for value; a bounce lifts the shade across from the sun', { skip: SKIP }, async () => {
  const def = await loadMap('cordon');
  const world = createWorld(def);
  // A sky field each: the field keeps what it probed (as float32), so a shared one would make the
  // order of the calls matter in the last bits.
  const plain = createBaker(world, createSkyField(world), 16, 0.2);
  const off = createBaker(world, createSkyField(world), 16, 0.2, 0, def.lighting.sunDir);
  const on = createBaker(world, createSkyField(world), 16, 0.2, 0.55, def.lighting.sunDir);
  // A north-facing wall in shade (the alley side of the north row) faces the factory's sunlit wall.
  const shade = [-30, 4.0, -23.01, 0, 0, -1];
  // Open ground in the middle of the street: almost nothing but sky over it.
  const open = [-24, 0.01, -3, 0, 1, 0];
  for (const p of [shade, open]) assert.equal(off.point(...p), plain.point(...p));
  const before = plain.point(...shade);
  const after = on.point(...shade);
  assert.ok(after > before + 0.05, `the shade wall: ${before.toFixed(3)} -> ${after.toFixed(3)}`);
  assert.ok(Math.abs(on.point(...open) - plain.point(...open)) < 0.08, 'open ground barely changes');
});

test('the light asset key names a bounce, and only a bounce', () => {
  assert.equal(lightKey('m', 12, 0.2), lightKey('m', 12, 0.2, 0));
  assert.notEqual(lightKey('m', 12, 0.2), lightKey('m', 12, 0.2, 0.5));
  assert.equal(sunBounce({ lighting: {} }), 0);
  assert.equal(sunBounce({ lighting: { sunBounce: 0.5 } }), 0.5);
});
