// RISE in the mix (CONTRACT 6.4, 9.11): a knee meeting the ground at a drop, and the rise stinger
// (recorded from CC0 sources: client/public/audio/LICENSES.md) with the world opening up again. The
// heartbeat and the muffle on the knees are vitals' own (LocalView.downed). A chunk of its own:
// wiring.js loads it with the first Rise match.
// The drop confirm (polish 3): a drop the local player made standing is RISE's main payoff, so it is
// heard as the kill's tone (`hit:confirm`) a fourth lower and quieter, after the hit's own sound. A
// drop made from the knees belongs to the rise (its stinger).

import { EV } from '../../../shared/events.js';

/** The drop confirm: the kill's tone at this gain and rate (a fourth lower), this soon after the hit (wiring.js CONFIRM_DELAY). */
export const DROP_CONFIRM_GAIN = 0.7;
export const DROP_CONFIRM_RATE = Math.pow(2, -5 / 12);
const DROP_CONFIRM_DELAY = 0.025;

/**
 * @param {{ on: (name: string, fn: (p: any) => void) => void, player: any, vitals: any,
 *   bodyFall: any, sting: any, confirm: any }} deps
 */
export function wireRise({ on, player, vitals, bodyFall, sting, confirm }) {
  on(EV.PLAYER_DOWNED, (ev) => {
    if (ev.local) {
      player.flat(bodyFall, 0.6, 1.15, 0.04);
      vitals.setMuffle(0.55, 0.6);
    } else {
      player.at(bodyFall, ev.x, ev.y + 0.3, ev.z, 0.7);
      if (ev.byRelation === 'self' && !ev.fromKnees) player.flat(confirm, DROP_CONFIRM_GAIN, DROP_CONFIRM_RATE, DROP_CONFIRM_DELAY);
    }
  });
  on(EV.PLAYER_ROSE, (ev) => {
    if (!ev.local) return;
    vitals.setMuffle(0, 0.15);
    player.flat(sting);
  });
}
