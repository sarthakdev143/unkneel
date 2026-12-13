// Classic: ALPHA against BRAVO, six a side (CONTRACT 6.4). The match is continuous (6.8): there
// are no rounds and no break, and the kills decide it - the score a side holds is the kills it
// has scored, and the score limit counts kills.

import { TEAM } from '../../shared/constants.js';
import { assignTeam } from './assignTeam.js';

/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };

export const classic = {
  id: 'tdm',
  hasTeams: true,
  /** Teammate revive (6.4 Revive): a lethal body/blast hit drops instead of eliminating. */
  revive: true,

  assignTeam,

  /** @param {{id:number, team:number}} a @param {{id:number, team:number}} b two PlayerStates */
  isEnemy(a, b) {
    return a.id !== b.id && a.team !== b.team;
  },

  spawnList(mapDef, team) {
    return team === TEAM.BRAVO ? mapDef.spawns.bravo : mapDef.spawns.alpha;
  },

  /**
   * A kill is the score: the side's kills are the score the side holds.
   * @param {import('../match.js').Match} match @param {any} killer @param {any} victim MatchPlayers
   */
  onKill(match, killer, victim) {
    if (!killer || killer === victim || killer.state.team < 1) return;
    match.teamScores[killer.state.team - 1] += 1;
    match.scoresDirty = true;
  },

  /** Nothing to recompute: the kills a side scored outlive the players who scored them. */
  onRosterChange() {},

  /** The kill limit, or the match's own clock: the side ahead takes it, a level score is a draw. */
  getWinner(match) {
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
  },
};
