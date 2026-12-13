// Server-side Potentially Visible Set (PVS) / anti-wallhack helper.
// Disclosure exceptions are separate from geometric sightings: only the latter feed linger.

import { RAY } from '../shared/constants.js';
import { createRayHit } from '../shared/sim/world.js';
import { getEyePos } from '../shared/pose.js';

export const PVS_HEARING_RADIUS_M = 18;
export const PVS_LINGER_MS = 180;
const HEARING_SQ = PVS_HEARING_RADIUS_M * PVS_HEARING_RADIUS_M;
const _eyeA = { x: 0, y: 0, z: 0 };
const _eyeB = { x: 0, y: 0, z: 0 };
const _hit = createRayHit();

function clearRay(world, ax, ay, az, bx, by, bz) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist <= 0.05) return true;
  return !world.raycast(ax, ay, az, dx / dist, dy / dist, dz / dist, dist - 0.05, RAY.BULLET, _hit);
}

function geometricSight(match, viewer, target) {
  const a = _eyeA;
  const b = _eyeB;
  getEyePos(a, viewer.state);
  getEyePos(b, target.state);
  const dx = target.state.x - a.x;
  const dz = target.state.z - a.z;
  const horizontal = Math.sqrt(dx * dx + dz * dz);
  const rx = horizontal > 0 ? -dz / horizontal : 1;
  const rz = horizontal > 0 ? dx / horizontal : 0;
  if (clearRay(match.world, a.x, a.y, a.z, b.x, b.y, b.z)) return true;
  const sy = b.y - 0.20;
  const lx = b.x - rx * 0.30;
  const lz = b.z - rz * 0.30;
  const rxx = b.x + rx * 0.30;
  const rzz = b.z + rz * 0.30;
  if (clearRay(match.world, a.x, a.y, a.z, lx, sy, lz)) return true;
  if (clearRay(match.world, a.x, a.y, a.z, rxx, sy, rzz)) return true;
  if (clearRay(match.world, a.x, a.y, a.z, target.state.x, target.state.y + 0.10, target.state.z)) return true;
  // Edge allowance: a padded sample counts only when its bridge back to the body is clear too.
  for (let side = -1; side <= 1; side += 2) {
    const px = b.x + rx * 1.2 * side;
    const pz = b.z + rz * 1.2 * side;
    const sx = b.x + rx * 0.30 * side;
    const sz = b.z + rz * 0.30 * side;
    if (clearRay(match.world, a.x, a.y, a.z, px, sy, pz) && clearRay(match.world, px, sy, pz, sx, sy, sz)) return true;
  }
  return false;
}

/** Drop one target from every viewer's geometric history (spawn, leave, team change). */
export function clearPvsTarget(match, target) {
  if (!target) return;
  if (target.pvsSeen) target.pvsSeen.clear();
  for (const viewer of match.players.values()) viewer.pvsSeen?.delete(target.id);
}

/**
 * Returns true if `viewer` is allowed to receive `target`'s live coordinates.
 * @param {any} match @param {any} viewer MatchPlayer @param {any} target MatchPlayer
 */
export function canSeePlayer(match, viewer, target) {
  if (!viewer || !target || !target.hasEntity) return false;
  if (viewer === target) return true;
  if (match.mode?.hasTeams && viewer.state.team === target.state.team) return true;
  if (target.wanted) return true;
  if (match.time < target.firingUntil) return true;
  if (!viewer.hasEntity || !match.world) return true;

  const dx = target.state.x - viewer.state.x;
  const dy = target.state.y - viewer.state.y;
  const dz = target.state.z - viewer.state.z;
  if (dx * dx + dy * dy + dz * dz <= HEARING_SQ) return true;

  const seen = geometricSight(match, viewer, target);
  const cache = viewer.pvsSeen || (viewer.pvsSeen = new Map());
  const previous = cache.get(target.id);
  const generation = target.spawnedAt || 0;
  if (seen) {
    if (previous) {
      previous.at = match.time;
      previous.generation = generation;
      previous.team = target.state.team;
    } else cache.set(target.id, { at: match.time, generation, team: target.state.team });
    return true;
  }
  return !!previous && previous.generation === generation && previous.team === target.state.team && match.time - previous.at < PVS_LINGER_MS;
}
