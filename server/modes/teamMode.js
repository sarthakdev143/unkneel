// The team modes' shared end rule (CRITIQUE 3.23): Classic, Demolition and Stronghold differ in
// how score is earned (kills, rounds, the hold), never in how a score-or-clock end is decided.
// One implementation here, so a winner bug is fixed once, not three times (assignTeam.js is the
// same pattern for team assignment).

import { TEAM } from '../../shared/constants.js';

/** Reused by teamWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };

/** @param {{id:number, team:number}} a @param {{id:number, team:number}} b two PlayerStates */
export function teamIsEnemy(a, b) {
  return a.id !== b.id && a.team !== b.team;
}

/**
 * The score limit, or the match's own clock: the side ahead takes it, a level score is a draw.
 * @param {import('../match.js').Match} match
 */
export function teamWinner(match) {
  const a = match.teamScores[0];
  const b = match.teamScores[1];
  const limit = match.settings.scoreLimit;
  const byScore = a >= limit || b >= limit;
  const byTime = match.matchEndsAt > 0 && match.time >= match.matchEndsAt;
  const done = byScore || byTime;
  const draw = done && a === b;
  _winner.done = done;
  _winner.reason = byScore ? 'score' : 'time';
  _winner.draw = draw;
  _winner.winnerTeam = !done || draw ? TEAM.NONE : a > b ? TEAM.ALPHA : TEAM.BRAVO;
  _winner.winnerId = 0;
  return _winner;
}
