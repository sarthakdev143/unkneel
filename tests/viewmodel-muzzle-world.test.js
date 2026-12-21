// The hand-off of a first-person point to the world scene (CONTRACT 9.8): the point keeps the
// screen position of the muzzle / port, and its depth is the first solid the camera cannot pass,
// so a muzzle flash, tracer or casing never starts inside a wall the player is peeking past
// (CRITIQUE 8.7).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { toWorldPoint, worldDepth, WORLD_DEPTH, WORLD_GAP, WORLD_MIN } from '../client/src/view/worldPoint.js';
import { createViewmodel } from '../client/src/view/index.js';
import { createDriver } from '../client/src/view/dev/driver.js';

/** A sealed pad, and a wall slab whose near face is `wallFace` metres ahead (-Z) of the origin. */
function pad(wallFace) {
  const b = new MapBuilder({ id: 'vm_muzzle', name: 'Muzzle pad', blurb: 'Flat pad for the muzzle hand-off.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  if (wallFace !== undefined) b.box([-3, 0, -wallFace - 0.3], [3, 3, -wallFace], 'concrete');
  b.seal();
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 }));
}

/** Both cameras at the origin looking down -Z; the node half a metre up the view, a little right. */
function stage() {
  const viewCamera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 10);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 1000);
  viewCamera.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const node = new THREE.Object3D();
  node.position.set(0.08, 0.05, -0.5);
  viewCamera.add(node);
  viewCamera.updateMatrixWorld(true);
  return { viewCamera, camera, node };
}

/** Screen position (NDC x, y) of the node through the view camera and of the point through the world camera. */
function ndc(node, viewCamera, point, camera) {
  const a = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld).project(viewCamera);
  const b = new THREE.Vector3(point.x, point.y, point.z).project(camera);
  return Math.hypot(a.x - b.x, a.y - b.y);
}

test('open air: the point sits WORLD_DEPTH ahead on the muzzle\'s own screen ray', () => {
  const { viewCamera, camera, node } = stage();
  const out = new THREE.Vector3();
  assert.equal(toWorldPoint(pad(), node, viewCamera, camera, out), out);
  assert.ok(Math.abs(out.distanceTo(camera.position) - WORLD_DEPTH) < 1e-9, 'WORLD_DEPTH in open air');
  assert.ok(ndc(node, viewCamera, out, camera) < 1e-9, 'the world point projects where the muzzle does');
});

test('a wall inside the depth pulls the point in front of it, on the same screen ray', () => {
  const { viewCamera, camera, node } = stage();
  const out = new THREE.Vector3();
  toWorldPoint(pad(0.6), node, viewCamera, camera, out);
  const depth = out.distanceTo(camera.position);
  assert.ok(depth < WORLD_DEPTH && depth > 0.5, `depth ${depth.toFixed(3)} is pulled in to the wall`);
  assert.ok(out.z > -0.6, `the point is in front of the wall face, not inside it (z ${out.z.toFixed(3)})`);
  assert.ok(ndc(node, viewCamera, out, camera) < 1e-9, 'the screen position is unchanged by the pull-in');
});

test('a solid nearer than WORLD_MIN still leaves the point in front of the lens', () => {
  const { viewCamera, camera, node } = stage();
  const out = new THREE.Vector3();
  toWorldPoint(pad(0.1), node, viewCamera, camera, out);
  const depth = out.distanceTo(camera.position);
  assert.ok(Math.abs(depth - WORLD_MIN) < 1e-6, `depth ${depth.toFixed(3)} is the floor`);
  assert.ok(depth > camera.near, 'never behind the world camera\'s near plane');
});

test('no collision world (a preview with no match): WORLD_DEPTH, as the fallback has always been', () => {
  const { viewCamera, camera, node } = stage();
  const out = new THREE.Vector3();
  toWorldPoint(null, node, viewCamera, camera, out);
  assert.ok(Math.abs(out.distanceTo(camera.position) - WORLD_DEPTH) < 1e-9);
});

test('worldDepth asks the collision world for the nearest solid on the ray', () => {
  const world = pad(0.6);
  const dir = new THREE.Vector3(0, 0, -1);
  assert.ok(Math.abs(worldDepth(world, { x: 0, y: 1, z: 0 }, dir) - (0.6 - WORLD_GAP)) < 1e-6);
  assert.equal(worldDepth(world, { x: 0, y: 1, z: 0 }, new THREE.Vector3(0, 0, 1)), WORLD_DEPTH, 'away from the wall: open air');
  assert.equal(worldDepth(undefined, { x: 0, y: 1, z: 0 }, dir), WORLD_DEPTH, 'no world: open air');
});

test('the rig hands its muzzle to the world ahead of a wall the eye is close to', () => {
  const viewCamera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 10);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 1000);
  viewCamera.position.set(0, 1.62, 0);
  camera.position.set(0, 1.62, 0);
  camera.updateMatrixWorld(true);
  const ctx = {
    world: pad(0.6),
    engine: { viewCamera, camera, viewScene: new THREE.Scene(), setViewLight() {} },
    materials: null,
    weaponModels: { buildWeaponModel: () => null, buildEquipmentModel: () => null },
  };
  const driver = createDriver(ctx, { weapon: 'kr7', script: 'idle' });
  const vm = createViewmodel();
  vm.init(driver.ctx);
  driver.stepTo(0.3, (dt, fr) => vm.update(dt, fr));
  viewCamera.updateMatrixWorld(true);
  const out = new THREE.Vector3();
  assert.ok(vm.getMuzzleWorld(out), 'the muzzle is handed to the world scene');
  const depth = out.distanceTo(camera.position);
  assert.ok(depth < WORLD_DEPTH, `depth ${depth.toFixed(3)} is pulled in from the wall at 0.6 m`);
  assert.ok(out.z > -0.6, 'the muzzle point is not inside the wall');
  vm.dispose();
});
