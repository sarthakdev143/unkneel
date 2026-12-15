// What a mode's score counts, and the words the interface says it in (CONTRACT 6.4). The four modes
// are the shared ones (shared/constants.js): this file never lists a mode of its own, it reads the
// shared tables and asks which one is in play.
//
//   Classic (tdm)       a side's kills
//   Deathmatch (ffa)    the leader's kills
//   Demolition (bomb)   the rounds a side won (6.8, 6.10)
//   Stronghold (sitehold) the points a side held the site for (6.11)

import { MODE, isRoundMode } from '../../../shared/constants.js';

/**
 * The unit a mode's score counts.
 * @param {string} mode
 * @returns {'kills'|'rounds'|'points'}
 */
export function scoreUnit(mode) {
  // The modes played in rounds (6.8) score the rounds won.
  if (isRoundMode(mode)) return 'rounds';
  // Stronghold (6.11) scores a point a second of holding the site.
  if (mode === MODE.STRONGHOLD) return 'points';
  return 'kills';
}

/**
 * The line that names the goal: "First to 50 kills", "First to 3 rounds", "First to 100 points".
 * @param {string} mode @param {number} limit the mode's score limit
 * @returns {string}
 */
export function goalLine(mode, limit) {
  if (mode === MODE.ZOMBIES) return 'Survive the horde';
  return `First to ${limit} ${scoreUnit(mode)}`;
}
