// solveLimb's weak-pole guard (pose.js): a pole along the reach has no direction across it,
// and the solver picks a plane of its own instead of dividing by a zero length (NaN joints).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Pose, solveLimb, ikResult } from '../client/src/models/character/pose.js';
import { B, LEN } from '../client/src/models/character/rig.js';

/** Distance of `p` from the line through `a` along the unit `dir`. */
function offLine(p, a, dir) {
  const d = new THREE.Vector3().subVectors(p, a);
  d.addScaledVector(dir, -d.dot(dir));
  return d.length();
}

function leg(reach, pole) {
  const pose = new Pose();
  const upper = new THREE.Vector3(0, 1, 0);
  pose.mp[B.THIGH_L].copy(upper);
  const dir = reach.clone().normalize();
  const target = upper.clone().addScaledVector(dir, (LEN.thigh + LEN.shin) * 0.6);
  solveLimb(pose, B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L, target, pole, false);
  const knee = pose.mp[B.KNEE_L];
  const foot = pose.mp[B.FOOT_L];
  for (const v of [knee, foot]) {
    assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z), `a joint is NaN: ${v.toArray()}`);
  }
  assert.ok(foot.distanceTo(target) < 1e-6, 'the reachable target is reached');
  assert.equal(ikResult.miss, 0);
  assert.ok(offLine(knee, upper, dir) > 0.02, `the knee bends off the reach line (${offLine(knee, upper, dir)})`);
}

test('solveLimb: a pole along the reach still bends the knee on a defined plane', () => {
  leg(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0));
});

test('solveLimb: a pole along a horizontal reach (the second fallback) is defined too', () => {
  leg(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1));
});
