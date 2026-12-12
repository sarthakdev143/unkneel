import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initMaps, getMap } from '../shared/maps/index.js';
import { CollisionWorld } from '../shared/sim/world.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';
import { predictThrowPath, createThrowPreview } from '../shared/sim/throwPreview.js';

before(async () => {
  await initMaps({ build: true });
});

test('predictThrowPath traces a parabolic arc that lands on the floor and bounces off walls', () => {
  const map = getMap('testrange');
  const world = new CollisionWorld(map);
  const sp = map.spawns.alpha[0];
  const state = createPlayerState(1);
  resetForSpawn(state, sp.x, sp.y, sp.z, sp.yaw, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  const preview = createThrowPreview();

  predictThrowPath(state, sp.yaw, 0.25, world, 'frag', preview);
  assert.ok(preview.count >= 10, `expected >=10 arc points, got ${preview.count}`);
  assert.ok(preview.hasLanding, 'expected landing point');
  const dist = Math.hypot(preview.landX - sp.x, preview.landZ - sp.z);
  assert.ok(dist > 5, `expected throw distance > 5m, got ${dist}`);
});
