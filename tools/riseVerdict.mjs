// tools/rise-check.mjs's verdict on a rise (polish 3), kept apart so a test can pin it. Being alive
// and on the feet after the phase proves nothing: a player who bled out and respawned is that too
// (the check once said `rose: true` for one). A rise is the server's `rise` of the local player in
// that phase, or, should its log have missed it, the rise's own health (RISE.RISE_HEALTH) after the
// phase on the same life: no death and no spawn of the player in the phase.

import { RISE } from '../shared/constants.js';

/**
 * @param {Array<{type: string, id?: number, victim?: number, phase?: string}>} server the run's server
 *   events (down, rise, finish, kill, spawn), each stamped with the phase it came in
 * @param {number} id the local player
 * @param {string} phase
 * @param {{alive: boolean, downed: boolean, health: number}} state the player's server state after the phase
 */
export function roseInPhase(server, id, phase, state) {
  const mine = (e) => e.phase === phase && (e.id === id || e.victim === id);
  const events = server.filter(mine);
  if (events.some((e) => e.type === 'rise' && e.id === id)) return true;
  if (events.some((e) => (e.type === 'kill' && e.victim === id) || (e.type === 'spawn' && e.id === id))) return false;
  return !!state && state.alive && !state.downed && Math.abs(state.health - RISE.RISE_HEALTH) < 1;
}
