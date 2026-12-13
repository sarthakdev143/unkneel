// Server-side Potentially Visible Set (PVS) / anti-wallhack helper.
// Decides whether target's live position should be replicated to viewer.
// Keeps teammates, close-quarters footsteps/hearing, firing enemies, and WANTED targets visible.

import { RAY } from '../shared/constants.js';
import { createRayHit } from '../shared/sim/world.js';
import { getEyePos } from '../shared/pose.js';

export const PVS_HEARING_RADIUS_M = 18;
const HEARING_SQ = PVS_HEARING_RADIUS_M * PVS_HEARING_RADIUS_M;
const _eyeA = { x: 0, y: 0, z: 0 };
const _eyeB = { x: 0, y: 0, z: 0 };
const _hit = createRayHit();

/**
 * Returns true if `viewer` is allowed to receive `target`'s live coordinates.
 * @param {any} match
 * @param {any} viewer MatchPlayer
 * @param {any} target MatchPlayer
 * @returns {boolean}
 */
export function canSeePlayer(match, viewer, target) {
  if (!viewer || !target || !target.hasEntity) return false;
  if (viewer === target) return true;
  // Fail closed: a viewer with no entity is not in the world yet (still loading), so there is
  // nothing they may legitimately see — and seating an unloaded connection must not feed it
  // everyone's rows. (Dead players keep their entity and are unaffected.)
  if (!viewer.hasEntity) return false;
  if (match.mode?.hasTeams && viewer.state.team === target.state.team) return true;
  if (target.wanted) return true;
  if (match.time < target.firingUntil) return true;
  if (!match.world) return true;

  const dx = target.state.x - viewer.state.x;
  const dy = target.state.y - viewer.state.y;
  const dz = target.state.z - viewer.state.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq <= HEARING_SQ) return true;

  const dist = Math.sqrt(distSq);
  getEyePos(_eyeA, viewer.state);
  getEyePos(_eyeB, target.state);
  const rx = (_eyeB.x - _eyeA.x) / dist;
  const ry = (_eyeB.y - _eyeA.y) / dist;
  const rz = (_eyeB.z - _eyeA.z) / dist;
  const blocked = match.world.raycast(_eyeA.x, _eyeA.y, _eyeA.z, rx, ry, rz, dist - 0.15, RAY.BULLET, _hit);
  return !blocked;
}
