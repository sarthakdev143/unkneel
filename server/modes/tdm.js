// Team Deathmatch: ALPHA against BRAVO. The match is a series of rounds (6.8): inside a round
// the kills decide it, and the score a side holds in the match is the rounds it has won - the
// score limit counts them, not the kills.
//
// A round ends when one side is wiped out (the other side takes it at once) or when the round's
// clock runs out (the side with the more kills in the round takes it, a level score is a draw).

import { TEAM } from '../../shared/constants.js';

/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };
/** Reused by roundWinner (called every live tick): read it, never keep it. */
const _round = { team: TEAM.NONE, id: 0, draw: false };

/**
 * The players of each side that are in the fight, and the ones of them still standing. A player
 * with a body is in the fight, alive or dead; a player that has not loaded yet has no body and is
 * absent rather than dead. That is why the two counts are kept apart: a side that never showed up
 * is not a wiped side, so a match whose opponent is still loading does not lose its first round to
 * an absent player.
 * @param {import('../match.js').Match} match
 * @returns {{present: [number, number], standing: [number, number]}} ALPHA's and BRAVO's counts
 */
function sides(match) {
  const present = [0, 0];
  const standing = [0, 0];
  for (const p of match.players.values()) {
    if (!p.hasEntity) continue;
    const team = p.state.team;
    if (team !== TEAM.ALPHA && team !== TEAM.BRAVO) continue;
    present[team - 1] += 1;
    if (p.state.alive) standing[team - 1] += 1;
  }
  return { present, standing };
}

/**
 * The kills each side scored inside the round in play. A player who died in the round still counts
 * the kills it scored before it died: the round belongs to the side, not to the survivor.
 * @param {import('../match.js').Match} match
 * @returns {[number, number]} ALPHA's and BRAVO's round kills
 */
function roundKills(match) {
  let alpha = 0;
  let bravo = 0;
  for (const p of match.players.values()) {
    const kills = p.roundScore || 0;
    if (p.state.team === TEAM.ALPHA) alpha += kills;
    else if (p.state.team === TEAM.BRAVO) bravo += kills;
  }
  return [alpha, bravo];
}

/** The round result: a side takes it. */
function sideRound(team) {
  _round.team = team;
  _round.id = 0;
  _round.draw = false;
  return _round;
}

/** The round result: nobody took it. */
function drawRound() {
  _round.team = TEAM.NONE;
  _round.id = 0;
  _round.draw = true;
  return _round;
}

export const tdm = {
  id: 'tdm',
  hasTeams: true,
  /** The match is a series of rounds (6.8): the score limit counts the rounds won. */
  rounds: true,

  /**
   * The team a new player joins: the smaller team. Level teams are split by
   * who is behind in a running match, then by who has fewer humans, and
   * ALPHA takes what is still a tie. Players still on their summary are not
   * on the field and do not count (as in Room.teamSize).
   * @param {import('../room.js').Room} room @param {any} player the Room's record for the newcomer
   * @returns {number} TEAM.ALPHA or TEAM.BRAVO
   */
  assignTeam(room, player) {
    let a = 0;
    let b = 0;
    let humansA = 0;
    let humansB = 0;
    for (const p of room.players.values()) {
      if (p === player || p.onSummary) continue;
      if (p.team === TEAM.ALPHA) {
        a++;
        if (!p.isBot) humansA++;
      } else if (p.team === TEAM.BRAVO) {
        b++;
        if (!p.isBot) humansB++;
      }
    }
    if (a !== b) return b < a ? TEAM.BRAVO : TEAM.ALPHA;
    const scores = room.match && !room.match.ended ? room.match.teamScores : null;
    if (scores && scores[0] !== scores[1]) return scores[1] < scores[0] ? TEAM.BRAVO : TEAM.ALPHA;
    if (!player.isBot && humansA !== humansB) return humansB < humansA ? TEAM.BRAVO : TEAM.ALPHA;
    return TEAM.ALPHA;
  },

  /** @param {{id:number, team:number}} a @param {{id:number, team:number}} b two PlayerStates */
  isEnemy(a, b) {
    return a.id !== b.id && a.team !== b.team;
  },

  spawnList(mapDef, team) {
    return team === TEAM.BRAVO ? mapDef.spawns.bravo : mapDef.spawns.alpha;
  },

  /**
   * A kill is the round's score, so it goes on the killer's round score. The team's match score is
   * the rounds the side has won (the flow scores a round), never the kills.
   * @param {import('../match.js').Match} match @param {any} killer @param {any} victim MatchPlayers
   */
  onKill(match, killer, victim) {
    if (!killer || killer === victim || killer.state.team < 1) return;
    killer.roundScore = (killer.roundScore || 0) + 1;
  },

  /** Nothing to recompute: the rounds a side has won outlive the players who earned them. */
  onRosterChange() {},

  /**
   * The round in play (6.8). It ends early when one side is wiped out - it was in the fight and
   * every one of its players is dead - while the other side still has somebody standing, and that
   * side takes it at once. A side that never showed up (its players are still loading) is absent,
   * not wiped, so it cannot lose a round that was never fought.
   * Otherwise the round's clock decides it: the side with the more kills in the round takes it and
   * a level score is a draw. Null while the round is still being fought.
   * @param {import('../match.js').Match} match
   * @returns {{team:number, id:number, draw:boolean}|null}
   */
  roundWinner(match) {
    const { present, standing } = sides(match);
    if (present[1] > 0 && standing[1] === 0 && standing[0] > 0) return sideRound(TEAM.ALPHA);
    if (present[0] > 0 && standing[0] === 0 && standing[1] > 0) return sideRound(TEAM.BRAVO);
    // Nobody is standing on either side: both sides were in the fight and nobody survived, so the
    // round is drawn. If a side never showed up the round has not been fought yet: it goes on, and
    // the round's clock decides it.
    if (standing[0] === 0 && standing[1] === 0 && present[0] > 0 && present[1] > 0) return drawRound();
    // The round's clock ran out: the kills scored in it decide the round.
    if (match.phaseEndsAt > 0 && match.time >= match.phaseEndsAt) {
      const [killsA, killsB] = roundKills(match);
      if (killsA > killsB) return sideRound(TEAM.ALPHA);
      if (killsB > killsA) return sideRound(TEAM.BRAVO);
      return drawRound();
    }
    return null;
  },

  /**
   * The match's end: the rounds to win the match, or the match's own clock (the time limit runs
   * across the rounds). A level score is a draw.
   * @param {import('../match.js').Match} match
   */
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
