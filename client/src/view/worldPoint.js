// A point of the first-person layer -> the world-scene point that coincides on screen
// (CONTRACT 9.8): projected through the view camera to NDC and back through the world
// camera, at the depth of the first solid the camera cannot pass — a muzzle flash, tracer
// origin or casing never starts inside a wall the player is peeking past.

import * as THREE from 'three';
import { RAY } from '../../../shared/constants.js';

/** Furthest a handed-off point sits from the eye in open air (m). */
export const WORLD_DEPTH = 1.2;
/** It stops this far short of a solid, so the flash or tracer starts off the surface (m). */
export const WORLD_GAP = 0.05;
// shortcut: a solid nearer than this (the eye pressed into geometry) still hands off at this depth, past the world camera's near plane; upgrade if the camera ever lets the eye touch a wall
export const WORLD_MIN = 0.2;

const _p = new THREE.Vector3();
const _hit = { t: 0 };

/**
 * Depth along `dir` (unit, from `eye`) for a handed-off point: WORLD_DEPTH in open air,
 * pulled in to WORLD_GAP short of the first solid the camera cannot pass (RAY.OBJECT),
 * never under WORLD_MIN. No collision world (a preview with no match): WORLD_DEPTH.
 */
export function worldDepth(world, eye, dir) {
  if (!world?.raycast) return WORLD_DEPTH;
  if (!world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, WORLD_DEPTH + WORLD_GAP, RAY.OBJECT, _hit)) return WORLD_DEPTH;
  return Math.max(WORLD_MIN, Math.min(WORLD_DEPTH, _hit.t - WORLD_GAP));
}

/** Write the world-scene point that coincides on screen with `node` into `out`. */
export function toWorldPoint(world, node, viewCamera, camera, out) {
  _p.setFromMatrixPosition(node.matrixWorld);
  _p.project(viewCamera);
  _p.z = 0.5;
  _p.unproject(camera);
  _p.sub(camera.position).normalize();
  _p.multiplyScalar(worldDepth(world, camera.position, _p)).add(camera.position);
  out.x = _p.x;
  out.y = _p.y;
  out.z = _p.z;
  return out;
}
