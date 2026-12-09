// Ending a running match from the server side, the way the tools have always done it - and the way
// the round layer (6.8) needs it done. In the modes played in rounds the phase clock is the round's,
// so the old way (the phase clock) would only end the round and the match would go on: the match's
// own clock is the one that ends it. In the other modes (Classic, Deathmatch, Stronghold) the two are
// the same number.
import { PHASE } from '../../shared/constants.js';

/**
 * End the match now: the match's own clock is put just ahead of the server's.
 * @param {any} match the room's match @param {number} ms how far ahead the clock is put
 * @returns {boolean} false when there was no match
 */
export function endMatchNow(match, ms = 300) {
  if (!match) return false;
  match.matchEndsAt = match.time + ms;
  // A mode that is not played in rounds ends on its phase clock.
  if (!match.mode?.rounds) match.phaseEndsAt = match.time + ms;
  return true;
}

/**
 * Hold a match open for as long as a tool measures inside it: the match's own clock and the round's
 * clock are pushed away, so neither the match nor the round ends on a clock while the tool watches.
 * @param {any} match the room's match @param {number} ms how far away the clocks are put
 * @returns {boolean} false when there was no match
 */
export function holdMatchClocks(match, ms = 300000) {
  if (!match) return false;
  if (match.matchEndsAt > 0) match.matchEndsAt = Math.max(match.matchEndsAt, match.time + ms);
  if (match.phase === PHASE.LIVE) match.phaseEndsAt = Math.max(match.phaseEndsAt, match.time + ms);
  return true;
}