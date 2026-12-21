// Classic: ALPHA against BRAVO, six a side (CONTRACT 6.4). The match is continuous (6.8): there
// are no rounds and no break, and the kills decide it - the score a side holds is the kills it
// has scored, and the score limit counts kills.

import { TEAM } from '../../shared/constants.js';
import { assignTeam } from './assignTeam.js';
import { teamWinner, teamIsEnemy } from './teamMode.js';

export const classic = {
  id: 'tdm',
  hasTeams: true,
  /** Teammate revive (6.4 Revive): a lethal body/blast hit drops instead of eliminating. */
  revive: true,

  assignTeam,

  isEnemy: teamIsEnemy,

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

  /** The shared team end rule (teamMode.js): the kill limit, or the match's clock. */
  getWinner: teamWinner,
};
