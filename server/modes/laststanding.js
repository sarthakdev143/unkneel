// Last Standing (CONTRACT 6.4): a free-for-all played in rounds.
//
// Every operator is on their own. A round opens with everyone alive and respawned; an operator who
// dies inside it is out of that round (no respawn until the next one). When only one operator is
// still standing the round is over and that one takes it: a round won. A round that ends with
// nobody standing is drawn and nobody scores it.
//
// The next round opens in the pre-round (the match's own beat between the rounds): everyone is back
// in the world, full. The match's clock is the whole match's - it runs through the rounds, not
// through each of them.
//
// The flow owns the rounds (6.8): it opens them, arms the round's clock, scores the round and runs
// the break. The mode decides who took the round (`roundWinner`) and keeps the mode's own rules:
// an operator who dies inside a round is out of it.
//
// The score of the mode is the rounds won (`scoreOf`): the kills of a round are on the board as
// kills and never enter the score. The first operator to the round limit (3 by default) wins the
// match; at the time limit the operator with the most rounds won takes it, and a level score (or a
// match nobody won a round in) is a draw.

import { TEAM, PHASE } from '../../shared/constants.js';

/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };
/** Reused by roundWinner (called every live tick): read it, never keep it. */
const _round = { team: TEAM.NONE, id: 0, draw: false };

/**
 * The operators in the fight, the ones of them still standing, and the ones that are not in the
 * fight yet. An operator with a body is in the fight, alive or dead; an operator that has not
 * loaded yet has no body and is absent rather than dead, and it is not out of the round yet. That
 * is why the counts are kept apart: an absent operator is neither standing nor eliminated, so a
 * match whose opponent is still loading does not lose its first round to an absent player.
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

/** The most rounds won in the match, and whether somebody else has as many. */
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
  return { best, tie, top: best ? best.roundsWon || 0 : 0 };
}

export const laststanding = {
  id: 'laststanding',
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

  /** A kill does not score: the round does. */
  onKill() {},

  /**
   * A death inside a round is an elimination: the dead wait for the next round, they do not come
   * back in this one (matchPlayers.stepRegenAndRespawn skips an eliminated player).
   * @param {import('../match.js').Match} match @param {any} killer @param {any} victim MatchPlayers
   */
  onDeath(match, killer, victim) {
    if (match.phase !== PHASE.LIVE) return;
    victim.eliminated = true;
  },

  /** The leader may have left: the header score follows whoever leads now. */
  onRosterChange(match) {
    match.teamScores[0] = leader(match).top;
  },

  /**
   * The score of this mode: the rounds won. It is what the board shows in the Score column and what
   * the result carries (the kills of a round are the K column, never the score).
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
   * The round in play (6.8). It ends the moment one operator is left standing and every other
   * operator is out of the round (dead), and that one takes it. An operator that has not loaded yet
   * is not out of the round, so the round waits for it, and a round with nobody to reduce (a single
   * operator on its own) is fought to its clock. A round that left nobody standing is drawn, and a
   * kill does not score a round in this mode, so a round that reaches its clock is level and is
   * drawn too. Null while the round is still being fought.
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
    // Nobody is standing: every operator of the round is out of it and nobody survived, so the
    // round is drawn. An operator that has not loaded yet is not out of the round: the round has
    // not been fought yet, and its clock decides it.
    if (standing === 0 && present > 0 && absent === 0) {
      _round.team = TEAM.NONE;
      _round.id = 0;
      _round.draw = true;
      return _round;
    }
    // The round's clock ran out: every operator's round score is level (a kill does not score a
    // round here), so the round is drawn and nobody takes it.
    if (match.phaseEndsAt > 0 && match.time >= match.phaseEndsAt) {
      _round.team = TEAM.NONE;
      _round.id = 0;
      _round.draw = true;
      return _round;
    }
    return null;
  },

  /**
   * The match's end: the rounds to win the match, or the match's own clock (the time limit runs
   * across the rounds). The operator with the most rounds won takes it; a level score, or a match
   * nobody won a round in, is a draw.
   * @param {import('../match.js').Match} match
   */
  getWinner(match) {
    const { best, tie, top } = leader(match);
    const limit = match.settings.scoreLimit;
    const byScore = top >= limit;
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
