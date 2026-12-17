// Server-side Potentially Visible Set (PVS) / anti-wallhack helper.
// Disclosure exceptions are separate from geometric sightings: only the latter feed linger.

import { RAY } from '../shared/constants.js';
import { createRayHit } from '../shared/sim/world.js';
import { getEyePos } from '../shared/pose.js';

// Audible footsteps for the disclosure exception (CONTRACT 4.5): the same gait radii as bot
// hearing (matchPlayers HEAR_WALK_STEP / HEAR_SPRINT_STEP); crouch steps queue no hearing.
export const PVS_HEARING_WALK_M = 8;
export const PVS_HEARING_SPRINT_M = 14;
export const PVS_LINGER_MS = 180;
const WALK_HEARING_SQ = PVS_HEARING_WALK_M * PVS_HEARING_WALK_M;
const SPRINT_HEARING_SQ = PVS_HEARING_SPRINT_M * PVS_HEARING_SPRINT_M;
// shared/sim/movement.js FOOTSTEP_MIN_SPEED: steps need more horizontal speed than this.
const AUDIBLE_MIN_SPEED = 1;
const AUDIBLE_MIN_SPEED_SQ = AUDIBLE_MIN_SPEED * AUDIBLE_MIN_SPEED;
const _eyeA = { x: 0, y: 0, z: 0 };
const _eyeB = { x: 0, y: 0, z: 0 };
const _hit = createRayHit();

/** True when the target's footsteps are audible at (dx, dy, dz): movement.js footstep gate and match.hear 3D distance. */
function audibleFootsteps(target, dx, dy, dz) {
  const s = target.state;
  if (!s.onGround || s.sliding || s.crouched) return false;
  if (s.vx * s.vx + s.vz * s.vz <= AUDIBLE_MIN_SPEED_SQ) return false;
  const r2 = s.sprinting ? SPRINT_HEARING_SQ : WALK_HEARING_SQ;
  return dx * dx + dy * dy + dz * dz <= r2;
}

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
  // No body, no eye: a spectator (its camera is the client's, CONTRACT 4.5) and a still-loading
  // player get every row. The spectator feed is gated at the seat (roomManager.join), not here:
  // the director rig can fly free, so no geometric cull is correct for it.
  if (!viewer.hasEntity || !match.world) return true;

  const dx = target.state.x - viewer.state.x;
  const dy = target.state.y - viewer.state.y;
  const dz = target.state.z - viewer.state.z;
  if (audibleFootsteps(target, dx, dy, dz)) return true;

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

/**
 * Graveyard relevance (playbook M10): a hard 22 m gate from the viewer's feet to the
 * actor's feet wins over every other rule (fog, sound, attacks, boss); inside it the
 * same geometric samples apply with their own linger cache. ≤6 m is audible and
 * always shown. @param {any} match @param {any} viewer MatchPlayer @param {any} a actor
 */
export function canSeeZombie(match, viewer, a) {
  if (!viewer || !a || !a.active || !a.alive || !viewer.hasEntity || !match.world) return false;
  const dx = a.x - viewer.state.x;
  const dy = a.y - viewer.state.y;
  const dz = a.z - viewer.state.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  const cache = viewer.pvsZombieSeen || (viewer.pvsZombieSeen = new Map());
  if (distSq > 484) {
    cache.delete(a.id);
    return false;
  }
  if (distSq <= 36) return true;
  getEyePos(_eyeA, viewer.state);
  const seen =
    clearRay(match.world, _eyeA.x, _eyeA.y, _eyeA.z, a.x, a.y + a.height * 0.62, a.z) ||
    clearRay(match.world, _eyeA.x, _eyeA.y, _eyeA.z, a.x, a.y + a.height * 0.92, a.z);
  const previous = cache.get(a.id);
  if (seen) {
    if (previous) previous.at = match.time;
    else cache.set(a.id, { at: match.time });
    return true;
  }
  return !!previous && match.time - previous.at < PVS_LINGER_MS;
}

/** Drop an actor from every viewer's zombie cache (despawn/retire). */
export function clearPvsZombie(match, actorId) {
  for (const viewer of match.players.values()) viewer.pvsZombieSeen?.delete(actorId);
}
