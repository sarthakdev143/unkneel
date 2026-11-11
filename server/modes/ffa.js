// Free-For-All: everyone is hostile. teamScores[0] carries the leader's kill
// count (the wire's scoreAlpha), teamScores[1] stays 0.

import { TEAM, PHASE } from '../../shared/constants.js';

const _lead = { best: null, tie: false };
/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };

/** The player with the most kills, and whether somebody else has as many. */
function leader(match) {
  let best = null;
  let tie = false;
  for (const p of match.players.values()) {
    if (!best || p.score.kills > best.score.kills) {
      best = p;
      tie = false;
    } else if (p.score.kills === best.score.kills) {
      tie = true;
    }
  }
  _lead.best = best;
  _lead.tie = tie;
  return _lead;
}

export const ffa = {
  id: 'ffa',
  hasTeams: false,

  assignTeam() {
    return TEAM.NONE;
  },

  /** @param {{id:number}} a @param {{id:number}} b two PlayerStates */
  isEnemy(a, b) {
    return a.id !== b.id;
  },

  spawnList(mapDef) {
    return mapDef.spawns.ffa;
  },

  /** @param {import('../match.js').Match} match @param {any} killer @param {any} victim MatchPlayers */
  onKill(match, killer, victim) {
    if (killer && killer !== victim && killer.score.kills > match.teamScores[0]) match.teamScores[0] = killer.score.kills;
  },

  /** The leader may have left: the header score follows whoever leads now. */
  onRosterChange(match) {
    const { best } = leader(match);
    match.teamScores[0] = best ? best.score.kills : 0;
  },

  /** First to the kill limit, or the most kills when time runs out; a shared top score is a draw. */
  getWinner(match) {
    const { best, tie } = leader(match);
    const top = best ? best.score.kills : 0;
    const byScore = top >= match.settings.scoreLimit;
    const byTime = match.phase === PHASE.LIVE && match.phaseEndsAt > 0 && match.time >= match.phaseEndsAt;
    const done = byScore || byTime;
    const draw = done && (tie || top === 0);
    _winner.done = done;
    _winner.reason = byScore ? 'score' : 'time';
    _winner.draw = draw;
    _winner.winnerTeam = TEAM.NONE;
    _winner.winnerId = done && !draw && best ? best.id : 0;
    return _winner;
  },
};
