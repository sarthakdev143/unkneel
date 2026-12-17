// Deterministic grenade / tactical throw trajectory predictor: uses the exact shared/sim
// projectile step so the preview arc matches the real throw bounce-for-bounce. Zero allocations.

import { DT, MOVE, PROJECTILE_RADIUS } from '../constants.js';
import { EQUIPMENT, LETHAL_ID } from '../weapons.js';
import { getEyePos, hullHeight } from '../pose.js';
import { throwOrigin, throwVelocity } from '../ballistics.js';
import { createProjectile, createProjectileOut, launchProjectile, stepProjectile } from './projectiles.js';

export const THROW_PREVIEW_MAX_POINTS = 96;
const THROW_INSET = PROJECTILE_RADIUS + 0.01;
const SAMPLE_EVERY = 2;

const _eye = { x: 0, y: 0, z: 0 };
const _vec = { x: 0, y: 0, z: 0 };
const _action = /** @type {import('../types.js').ThrowAction} */ ({ kind: 'frag', ox: 0, oy: 0, oz: 0, vx: 0, vy: 0, vz: 0, fuse: 2.5 });
const _proj = createProjectile();
const _pOut = createProjectileOut();

export function createThrowPreview() {
  return {
    points: new Float32Array(THROW_PREVIEW_MAX_POINTS * 3),
    count: 0,
    bounces: 0,
    hasLanding: false,
    landX: 0,
    landY: 0,
    landZ: 0,
  };
}

/**
 * Predict the throw trajectory into `out` without allocating.
 * @param {import('../types.js').PlayerState} state
 * @param {number} yaw
 * @param {number} pitch
 * @param {import('./world.js').CollisionWorld} world
 * @param {string} eqId
 * @param {ReturnType<createThrowPreview>} out
 */
export function predictThrowPath(state, yaw, pitch, world, eqId, out) {
  out.count = 0;
  out.bounces = 0;
  out.hasLanding = false;
  const eq = EQUIPMENT[eqId] || EQUIPMENT[LETHAL_ID];
  if (!eq || !world) return out;

  getEyePos(_eye, state);
  throwOrigin(_vec, _eye.x, _eye.y, _eye.z, yaw);
  const reach = MOVE.HULL_HALF - THROW_INSET;
  const top = state.y + hullHeight(state.crouched) - THROW_INSET;
  _action.kind = eq.id;
  _action.ox = _vec.x < state.x - reach ? state.x - reach : _vec.x > state.x + reach ? state.x + reach : _vec.x;
  _action.oy = _vec.y > top ? top : _vec.y;
  _action.oz = _vec.z < state.z - reach ? state.z - reach : _vec.z > state.z + reach ? state.z + reach : _vec.z;
  throwVelocity(_vec, yaw, pitch, eq, state.vx, state.vz);
  _action.vx = _vec.x;
  _action.vy = _vec.y;
  _action.vz = _vec.z;
  const left = eq.id === LETHAL_ID ? eq.fuse - state.cookTimer : eq.fuse;
  _action.fuse = left > 0.1 ? left : 0.1;

  launchProjectile(_proj, -1, state.id, _action);
  out.points[0] = _proj.x;
  out.points[1] = _proj.y;
  out.points[2] = _proj.z;
  out.count = 1;

  const maxTicks = THROW_PREVIEW_MAX_POINTS * SAMPLE_EVERY;
  for (let i = 1; i <= maxTicks && _proj.alive; i++) {
    stepProjectile(_proj, world, DT, _pOut);
    if (_pOut.bounced) out.bounces += 1;
    if (i % SAMPLE_EVERY === 0 && out.count < THROW_PREVIEW_MAX_POINTS) {
      const k = out.count * 3;
      out.points[k] = _proj.x;
      out.points[k + 1] = _proj.y;
      out.points[k + 2] = _proj.z;
      out.count += 1;
    }
    if (_proj.resting || _pOut.exploded || _pOut.lost) {
      out.hasLanding = !_pOut.lost;
      out.landX = _proj.x;
      out.landY = _proj.y;
      out.landZ = _proj.z;
      break;
    }
  }
  if (!out.hasLanding && out.count > 0) {
    const k = (out.count - 1) * 3;
    out.hasLanding = true;
    out.landX = out.points[k];
    out.landY = out.points[k + 1];
    out.landZ = out.points[k + 2];
  }
  return out;
}
