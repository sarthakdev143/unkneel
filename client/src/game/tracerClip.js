// Cosmetic tracer clipping (CONTRACT 9.3): a predicted local shot is traced
// against the world only, so its tracers would fly through an enemy standing
// in the way. Each pellet is tested against the interpolated enemy views with
// the same hit zones the server uses and, on a hit before the pellet's own end,
// stops there with `hit = HIT_KIND.PLAYER`. Nothing else is implied: blood and
// hitmarkers wait for the server. `?offline=1` uses the same test as its local
// authority, which is why the per-pellet results are returned. Pure.

import { HIT_KIND, PFLAG, ZONE } from '../../../shared/constants.js';
import { rayVsPlayer, rayNearPlayer, createPlayerHit } from '../../../shared/sim/hitboxes.js';
import { postureOffset } from '../../../shared/sim/posture.js';
import { MAX_PELLETS } from '../../../shared/simEvents.js';

/** @typedef {import('../../../shared/types.js').ShotEvent} ShotEvent */
/** @typedef {import('../../../shared/types.js').RemotePlayerView} RemotePlayerView */

const _hit = createPlayerHit();
const _poseOff = { x: 0, y: 0, z: 0 };

/** @returns {Array<{id:number, zone:number, t:number, mul:number, x:number, y:number, z:number}>} one record per pellet */
export function createClipResults() {
  return Array.from({ length: MAX_PELLETS }, () => ({ id: 0, zone: ZONE.NONE, t: 0, mul: 1, x: 0, y: 0, z: 0 }));
}

/** Can this view stop a bullet of the local player? (the server's target rule, 6.4) */
function isTarget(v) {
  return v.alive && v.enemy && (v.flags & PFLAG.SPAWN_PROT) === 0;
}

/**
 * @param {ShotEvent} shot a LOCAL_FIRE payload straight from fillLocalShot; pellets are edited in place
 * @param {ReadonlyArray<RemotePlayerView>} views
 * @param {ReturnType<typeof createClipResults>} [results] filled per pellet: victim id (0 = none), zone,
 *   distance, and the damage multiplier the bullet still had there (world penetrations before the hit)
 * @returns {number} pellets that ended on a player
 */
export function clipShotOnPlayers(shot, views, results) {
  let clipped = 0;
  for (let i = 0; i < shot.pelletCount; i++) {
    const p = shot.pellets[i];
    const ex = p.ex - shot.ox;
    const ey = p.ey - shot.oy;
    const ez = p.ez - shot.oz;
    const endT = Math.sqrt(ex * ex + ey * ey + ez * ez);
    let best = endT;
    let victim = 0;
    let zone = ZONE.NONE;
    for (let k = 0; k < views.length; k++) {
      const v = views[k];
      if (!isTarget(v)) continue;
      if (!rayNearPlayer(shot.ox, shot.oy, shot.oz, p.dx, p.dy, p.dz, best, v.x, v.y, v.z)) continue;
      const crouchT = (v.flags & PFLAG.CROUCHED) !== 0 ? 1 : 0;
      // The leaned body as drawn (CONTRACT 5.5): the interpolated yaw and lean, the head where its posture has it.
      postureOffset(_poseOff, v.poseAhead || 0, v.poseRight || 0, v.poseUp || 0, v.yaw);
      if (rayVsPlayer(shot.ox, shot.oy, shot.oz, p.dx, p.dy, p.dz, best, v.x, v.y, v.z, crouchT, _hit, v.yaw, v.lean, _poseOff.x, _poseOff.y, _poseOff.z, (v.flags & PFLAG.DOWNED) !== 0) && _hit.t < best) {
        best = _hit.t;
        victim = v.id;
        zone = _hit.zone;
      }
    }
    let mul = 1;
    if (victim !== 0) {
      p.ex = shot.ox + p.dx * best;
      p.ey = shot.oy + p.dy * best;
      p.ez = shot.oz + p.dz * best;
      p.hit = HIT_KIND.PLAYER;
      // World impacts behind the player never happened.
      while (p.count > 0 && p.impacts[p.count - 1].t > best) p.count -= 1;
      if (p.count > 0) mul = p.impacts[p.count - 1].mul;
      clipped += 1;
    }
    if (results) {
      const r = results[i];
      r.id = victim;
      r.zone = zone;
      r.t = best;
      r.mul = mul;
      r.x = p.ex;
      r.y = p.ey;
      r.z = p.ez;
    }
  }
  return clipped;
}
