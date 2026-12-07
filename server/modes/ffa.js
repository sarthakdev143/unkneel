// Free-For-All: everyone is hostile. The match is a series of rounds (6.8): inside a round the
// kills decide it, and the score of the mode is the rounds won - teamScores[0] carries the leader's
// rounds won (the wire's scoreAlpha), teamScores[1] stays 0.
//
// A round ends when one operator is left standing (that one takes it at once) or when the round's
// clock runs out (the operator with the most kills in the round takes it, a level score is a draw).

import { TEAM } from '../../shared/constants.js';

const _lead = { best: null, tie: false };
/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };
/** Reused by roundWinner (called every live tick): read it, never keep it. */
const _round = { team: TEAM.NONE, id: 0, draw: false };

/**
 * The player with the most rounds won, and whether somebody else has as many. This is the match's
 * score: the kills of a round are on the board as kills and never enter the score.
 * @param {import('../match.js').Match} match
 */
function leader(match) {
  let best = null;
  let tie = false;
  for (const p of match.players.values()) {
    const r = p.roundsWon || 0;
    if (!best || r > (best.roundsWon || 0)) {
      best = p;
      tie = false;
    } else if (r === (best.roundsWon || 0)) {
      tie = true;
    }
  }
  _lead.best = best;
  _lead.tie = tie;
  return _lead;
}

/**
 * The player with the most kills inside the round in play, and whether somebody else has as many.
 * @param {import('../match.js').Match} match
 */
function roundLeader(match) {
  let best = null;
  let tie = false;
  for (const p of match.players.values()) {
    const kills = p.roundScore || 0;
    if (!best || kills > (best.roundScore || 0)) {
      best = p;
      tie = false;
    } else if (kills === (best.roundScore || 0)) {
      tie = true;
    }
  }
  return { best, tie, top: best ? best.roundScore || 0 : 0 };
}

/**
 * The operators in the fight, the ones of them still standing, and the ones that are not in the
 * fight yet. An operator with a body is in the fight, alive or dead; an operator that has not
 * loaded yet has no body and is absent rather than dead, and it is not out of the round yet. That
 * is why the counts are kept apart: an absent operator cannot be the last one standing, so a match
 * whose opponent is still loading does not lose its first round to an absent player.
 * @param {import('../match.js').Match} match
 * @returns {{present:number, standing:number, absent:number, last:any}}
 */
function operators(match) {
  let present = 0;
  let standing = 0;
  let absent = 0;
  let last = null;
  for (const p of match.players.values()) {
    if (!p.hasEntity) {
      absent += 1;
      continue;
    }
    present += 1;
    if (p.state.alive) {
      standing += 1;
      last = p;
    }
  }
  return { present, standing, absent, last };
}

export const ffa = {
  id: 'ffa',
  hasTeams: false,
  /** The match is a series of rounds (6.8): the score limit counts the rounds won. */
  rounds: true,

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

  /**
   * A kill is the round's score, so it goes on the killer's round score. The mode's own score is
   * the rounds won, which the flow scores when a round is over.
   * @param {import('../match.js').Match} match @param {any} killer @param {any} victim MatchPlayers
   */
  onKill(match, killer, victim) {
    if (!killer || killer === victim) return;
    killer.roundScore = (killer.roundScore || 0) + 1;
  },

  /** The leader may have left: the header score follows whoever leads now. */
  onRosterChange(match) {
    const { best } = leader(match);
    match.teamScores[0] = best ? best.roundsWon || 0 : 0;
  },

  /**
   * The score of the mode: the rounds won (like LAST STANDING's scoreOf). The kills of a round are
   * on the board as kills and never enter the score.
   * @param {any} player a MatchPlayer
   */
  scoreOf(player) {
    return player.roundsWon || 0;
  },

  /**
   * The number the match's score limit counts for this player: the rounds won, as the score.
   * @param {any} player a MatchPlayer
   */
  progressOf(player) {
    return player.roundsWon || 0;
  },

  /**
   * The round in play (6.8). It ends early when one operator is left standing and every other
   * operator is out of the round (dead), and that one takes it at once. An operator that has not
   * loaded yet is not out of the round, so the round waits for it, and a round with nobody to
   * reduce (a single operator on its own) is fought to its clock.
   * Otherwise the round's clock decides it: the operator with the most kills in the round takes it
   * and a level score is a draw. Null while the round is still being fought.
   * @param {import('../match.js').Match} match
   * @returns {{team:number, id:number, draw:boolean}|null}
   */
  roundWinner(match) {
    const { present, standing, absent, last } = operators(match);
    if (standing === 1 && present > 1 && absent === 0) {
      _round.team = TEAM.NONE;
      _round.id = last.id;
      _round.draw = false;
      return _round;
    }
    // The round's clock ran out: the kills scored in it decide the round.
    if (match.phaseEndsAt > 0 && match.time >= match.phaseEndsAt) {
      const { best, tie, top } = roundLeader(match);
      _round.team = TEAM.NONE;
      _round.id = best && !tie && top > 0 ? best.id : 0;
      _round.draw = !best || tie || top === 0;
      return _round;
    }
    return null;
  },

  /**
   * The match's end: the rounds to win the match, or the match's own clock (the time limit runs
   * across the rounds). A level score, or a match nobody won a round in, is a draw.
   * @param {import('../match.js').Match} match
   */
  getWinner(match) {
    const { best, tie } = leader(match);
    const top = best ? best.roundsWon || 0 : 0;
    const byScore = top >= match.settings.scoreLimit;
    const byTime = match.matchEndsAt > 0 && match.time >= match.matchEndsAt;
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
