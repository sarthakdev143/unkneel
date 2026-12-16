// The killcam's sounds (CONTRACT 9.11, 7.5 "Killcam"; Play of the Match's too, no sound of its own: silence and the
// replay's recorded game audio), a chunk wiring.js loads with the first online match:
// the death's muffle opens while its replay plays and closes again after it; the subject's own shots close
// and dry from its ear (its gun's sound, its bolt or pump), its hits ticking as it heard them (the killing
// one the kill's own sound at its first step: never the player's kill streak, which is theirs alone); everyone else's shots, reloads, throws and blasts where they are drawn (the
// listener is the replay's camera). What it plays with comes from wiring.js.

import { EV } from '../../../shared/events.js';
import { ZONE } from '../../../shared/constants.js';

/** The death's muffle it closes back to once its replay ends; the subject's hit ticks, a little under the player's own. */
export const KILLCAM_MUFFLE = 0.6;
export const KILLCAM_MARKER_GAIN = 0.8;

/** @param {any} d wiring.js's: on, player, vitals, handling, sounds, impacts, remoteShot, remoteReload, blast, headKillDelay (no import of it: its chunk stays whole), heavy() (the gun feel, read where the audio reads it) */
export function wireKillcam({ on, player, vitals, handling, sounds, impacts, remoteShot, remoteReload, blast, headKillDelay, heavy }) {
  on(EV.REPLAY_STATE, (p) => {
    if (p.phase === 'lead') return;
    // Play of the Match (7.5) ends into the Debrief: the world is opened, never left under the death's muffle.
    if (!p.active && p.kind === 'potm') vitals.setMuffle(0, 0.3);
    else vitals.setMuffle(p.active ? 0 : KILLCAM_MUFFLE, p.active ? 0.12 : 0.6);
  });
  on(EV.REPLAY_EVENT, (ev) => {
    switch (ev.type) {
      case 'fire': {
        if (!ev.subject) {
          remoteShot(ev.shot);
          return;
        }
        const h = handling[ev.weaponId];
        if (!h) return;
        player.shotLocal(ev.weaponId, 0, heavy());
        impacts(ev.shot);
        if (h.cycle) player.flat(h.cycle, 1, 1, h.def.cycleDelay);
        return;
      }
      case 'hit':
        if (!ev.subject || ev.victimSubject || ev.absorbed) return;
        if (ev.fatal) {
          // As the local player's kill sounds (a headshot's ring first), never through its streak's state.
          if (ev.zone === ZONE.HEAD) player.flat(sounds.head, KILLCAM_MARKER_GAIN);
          player.flat(sounds.kill, KILLCAM_MARKER_GAIN, 1, ev.zone === ZONE.HEAD ? headKillDelay : 0);
        } else player.flat(ev.zone === ZONE.HEAD ? sounds.head : sounds.marker, KILLCAM_MARKER_GAIN);
        return;
      case 'reload':
        remoteReload(ev);
        return;
      case 'explode':
        blast(ev);
        return;
      case 'throw':
        player.at(sounds.throw, ev.x, ev.y, ev.z);
        return;
      default:
    }
  });
}
