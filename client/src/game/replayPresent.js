// A replay event, to the bus as REPLAY_EVENT (fx, audio, characters, viewmodel and the HUD draw
// it): killcam.js's translator, lifted out verbatim. It owns nothing: the deps are the killcam's
// live records, passed by reference — the shot buffer a fire fills, the subject's sampled view,
// the other views, who the replay holds (`who.you`), the HUD record (a subject hit counts there)
// and the game/ctx it reads and emits on.

import { EV } from '../../../shared/events.js';
import { PFLAG } from '../../../shared/constants.js';
import { WEAPON_IDS, EQUIPMENT_IDS, CAUSE_IDS } from '../../../shared/weapons.js';
import { fillRemoteShot } from '../../../shared/simEvents.js';

/**
 * @param {{g: any, ctx: any, hud: any, subject: any, who: any, shotEv: any, views: any[]}} deps the killcam's live records
 */
export function createReplayPresenter({ g, ctx, hud, subject, who, shotEv, views }) {
  /** An event of the replay, to the bus as REPLAY_EVENT (fx, audio, characters, viewmodel and the HUD draw it). */
  function present(ev, shot) {
    const own = (id) => id === shot.subject;
    let out = null;
    switch (ev.type) {
      case 'fire': {
        if (!ctx.world) return;
        const v = own(ev.id) ? null : findView(ev.id);
        fillRemoteShot(shotEv, ev, ctx.world, own(ev.id) ? subject.adsProgress > 0.5 : !!v && (v.flags & PFLAG.ADS) !== 0, 0);
        out = { type: 'fire', playerId: ev.id, subject: own(ev.id), shot: shotEv, weaponId: shotEv.weaponId };
        break;
      }
      case 'hit':
        // An absorbed hit (spawn protection) dealt nothing: no hit tick and no flinch or flash.
        if (own(ev.attacker) && ev.victim !== ev.attacker && !ev.absorbed) hud.hits++;
        out = {
          type: 'hit', subject: own(ev.attacker), victimId: ev.victim, attackerId: ev.attacker, damage: ev.dmg, zone: ev.zone, x: ev.x, y: ev.y, z: ev.z,
          fatal: ev.fatal, cause: CAUSE_IDS[ev.cause] || 'world', victimHp: ev.hp, sx: ev.sx, sy: ev.sy, sz: ev.sz, victimSubject: own(ev.victim),
          absorbed: ev.absorbed === true,
        };
        break;
      case 'reload': {
        const v = own(ev.id) ? subject : findView(ev.id);
        out = { type: 'reload', subject: own(ev.id), playerId: ev.id, weaponId: WEAPON_IDS[ev.w] || '', empty: !!ev.empty, x: v ? v.x : 0, y: v ? v.y : 0, z: v ? v.z : 0 };
        break;
      }
      case 'melee':
        out = { type: 'melee', subject: own(ev.id), playerId: ev.id, hit: ev.hit, x: ev.x, y: ev.y, z: ev.z, surface: '', victimId: ev.victim, kill: ev.kill === true, kind: ev.kind };
        break;
      case 'throw':
        out = { type: 'throw', subject: own(ev.id), playerId: ev.id, kind: EQUIPMENT_IDS[ev.kind] || 'frag', projId: ev.projId, x: ev.x, y: ev.y, z: ev.z, vx: ev.vx, vy: ev.vy, vz: ev.vz, fuse: ev.fuse };
        break;
      case 'explode': {
        const d = Math.hypot(ev.x - subject.x, ev.y - subject.y, ev.z - subject.z);
        out = { type: 'explode', subject: own(ev.owner), kind: EQUIPMENT_IDS[ev.kind] || 'frag', x: ev.x, y: ev.y, z: ev.z, ownerId: ev.owner, projId: ev.projId, distance: d };
        break;
      }
      case 'bounce':
        out = { type: 'bounce', subject: false, kind: EQUIPMENT_IDS[ev.kind] || 'frag', projId: ev.projId, x: ev.x, y: ev.y, z: ev.z, speed: ev.speed, surface: '' };
        break;
      case 'kill':
        // A body the replay drew falls (characters' replay corpses); the held victim stays as it stood.
        if (ev.victim === shot.subject) return;
        out = { type: 'kill', subject: own(ev.killer), killerId: ev.killer, victimId: ev.victim, dx: ev.dx || 0, dz: ev.dz || 0, headshot: !!ev.headshot, held: ev.victim === who.you };
        break;
      default:
        return;
    }
    g.events.emit(EV.REPLAY_EVENT, out);
  }

  function findView(id) {
    for (let i = 0; i < views.length; i++) if (views[i].id === id) return views[i];
    return null;
  }

  return { present };
}
