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
// The score of the mode is the rounds won (`scoreOf`): the kills of a round are on the board as
// kills and never enter the score. The first operator to the round limit (3 by default) wins the
// match; at the time limit the operator with the most rounds won takes it, and a level score (or a
// match nobody won a round in) is a draw.

import { TEAM, PHASE } from '../../shared/constants.js';
import { spawnPlayer } from '../matchPlayers.js';
import { restartRound } from '../matchFlow.js';

/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };

/** How many operators are standing in the match right now. */
function standing(match) {
  let n = 0;
  for (const p of match.players.values()) if (p.hasEntity && p.state.alive) n += 1;
  return n;
}

/** The one operator still standing, or null when there is not exactly one. */
function lastStanding(match) {
  let who = null;
  for (const p of match.players.values()) {
    if (!p.hasEntity || !p.state.alive) continue;
    if (who) return null;
    who = p;
  }
  return who;
}

/** The most rounds won in the match, and whether somebody else has as many. */
function leader(match) {
  let best = null;
  let tie = false;
  for (const p of match.players.values()) {
    const r = p.roundsWon || 0;
    if (!best || r > best.roundsWon) {
      best = p;
      tie = false;
    } else if (r === best.roundsWon) {
      tie = true;
    }
  }
  return { best, tie, top: best ? best.roundsWon : 0 };
}

export const laststanding = {
  id: 'laststanding',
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
   * The round opens. The match's clock is armed once and runs through the rounds, and everyone is
   * back in the world: the round's roster is what is standing when it opens.
   * @param {import('../match.js').Match} match
   */
  onLive(match) {
    const rounds = match.rounds;
    if (!rounds) return;
    if (!rounds.deadline) {
      rounds.deadline = match.time + match.settings.timeLimit * 60000;
      match.liveStartedAt = match.time;
    }
    match.phaseEndsAt = rounds.deadline;
    for (const p of match.players.values()) {
      if (!p.hasEntity) continue;
      p.eliminated = false;
      if (!p.state.alive) spawnPlayer(match, p);
    }
    rounds.started = standing(match);
  },

  /**
   * The round's step: the round ends the moment only one operator is still standing (a round that
   * began with one operator never ends: there is nobody to reduce it), and the next round opens.
   * @param {import('../match.js').Match} match
   */
  step(match) {
    const rounds = match.rounds;
    if (!rounds) return;
    // The match's clock ran out: the phase machine ends the match on the next tick (it reads the
    // winner before the mode steps). Between the rounds the pre-round clock is let run out too, so
    // the match does not wait for another round to begin.
    if (rounds.deadline > 0 && match.time >= rounds.deadline) {
      if (match.phase === PHASE.PREROUND) match.phaseEndsAt = 0;
      return;
    }
    if (match.phase !== PHASE.LIVE || rounds.over) return;
    const alive = standing(match);
    if (alive > 1) return;
    if (alive === 1 && rounds.started < 2) return;
    // The round is over: the one still standing takes it, or nobody does (a round nobody survived).
    rounds.over = true;
    const winner = alive === 1 ? lastStanding(match) : null;
    if (winner) {
      winner.roundsWon += 1;
      match.scoresDirty = true;
    }
    match.teamScores[0] = leader(match).top;
    // The match is over when the limit is reached: the phase machine sees it on the next tick (it
    // reads the winner before the mode steps), so no round opens that would never be played.
    if (leader(match).top >= match.settings.scoreLimit) return;
    // The match's clock ran out with the round: the match ends on the next tick, not with a new one.
    if (rounds.deadline > 0 && match.time >= rounds.deadline) return;
    // The next round: the pre-round, everyone back in the world, the clock re-armed.
    rounds.over = false;
    rounds.started = 0;
    restartRound(match);
  },

  /**
   * The round limit, or the time limit: the operator with the most rounds won takes it; a level
   * score, or a match nobody won a round in, is a draw.
   * @param {import('../match.js').Match} match
   */
  getWinner(match) {
    const rounds = match.rounds;
    const { best, tie, top } = leader(match);
    const limit = match.settings.scoreLimit;
    const byScore = top >= limit;
    const byTime = !!rounds && rounds.deadline > 0 && match.time >= rounds.deadline;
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
