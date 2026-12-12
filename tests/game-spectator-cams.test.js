import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpectatorCams, SPECTATOR_MODES } from '../client/src/game/spectatorCams.js';
import { CollisionWorld } from '../shared/sim/world.js';

test('spectator multi-cam rig cycles through first, orbit (collision-safe), free, and objective cams', () => {
  const cams = createSpectatorCams();
  const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  const target = { x: 2, y: 1.6, z: 3, feetY: 0, yaw: 0, pitch: 0.1 };
  const objective = { x: 10, y: 0, z: -8 };
  const world = new CollisionWorld({
    id: 'spec-test',
    bounds: { min: [-30, -2, -30], max: [30, 20, 30] },
    solids: [
      { min: [-30, -1, -30], max: [30, 0, 30], surface: 'concrete', kind: 'floor' },
      { min: [-10, 0, 0], max: [10, 6, 1], surface: 'concrete', kind: 'wall' },
    ],
  });

  assert.equal(cams.getMode(), 'first');
  cams.applyPose(pose, { target, objective, world });
  assert.equal(pose.x, 2);
  assert.equal(pose.y, 1.6);

  assert.equal(cams.cycleMode(), 'orbit');
  cams.applyPose(pose, { target, objective, world });
  assert.ok(pose.z < 3 && pose.z > 1, `orbit cam should pull in front of wall at z=1, got z=${pose.z}`);

  assert.equal(cams.cycleMode(), 'free');
  cams.seedFree(0, 5, 0, 0, 0);
  cams.stepFree(1, 1, 0, 0.5, 0, 0);
  cams.applyPose(pose, { target, objective, world });
  assert.ok(pose.z < -10 && pose.y > 10);

  assert.equal(cams.cycleMode(), 'objective');
  cams.applyPose(pose, { target, objective, world });
  assert.ok(pose.y > 9 && pose.pitch < -0.5);

  assert.equal(cams.cycleMode(), SPECTATOR_MODES[0]);
});
