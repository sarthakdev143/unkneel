// RISE in the mix (CONTRACT 6.4, 9.11): a knee meeting the ground at a drop, and the rise stinger
// (recorded from CC0 sources: client/public/audio/LICENSES.md) with the world opening up again. The
// heartbeat and the muffle on the knees are vitals' own (LocalView.downed). A chunk of its own:
// wiring.js loads it with the first Rise match.

import { EV } from '../../../shared/events.js';

/**
 * @param {{ on: (name: string, fn: (p: any) => void) => void, player: any, vitals: any,
 *   bodyFall: any, sting: any }} deps
 */
export function wireRise({ on, player, vitals, bodyFall, sting }) {
  on(EV.PLAYER_DOWNED, (ev) => {
    if (ev.local) {
      player.flat(bodyFall, 0.6, 1.15, 0.04);
      vitals.setMuffle(0.55, 0.6);
    } else {
      player.at(bodyFall, ev.x, ev.y + 0.3, ev.z, 0.7);
    }
  });
  on(EV.PLAYER_ROSE, (ev) => {
    if (!ev.local) return;
    vitals.setMuffle(0, 0.15);
    player.flat(sting);
  });
}
