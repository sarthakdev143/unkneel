// Demolition: the bomb match (CONTRACT 6.4, 6.10). ALPHA against BRAVO, five a side. The
// attackers carry the bomb to the map's site and plant it; the defenders keep the site and
// defuse it. The match is a series of rounds (6.8): five or eleven of them, and the sides swap
// who attacks from one round to the next, so neither side attacks twice in a row.

// A round ends when the bomb decides it - it detonates, it is defused, or the defenders are wiped
// out - or when a side is wiped out with no plant (the other side takes it), or when the round's
// clock runs out with no plant, and the defenders take it.

import { TEAM } from '../../shared/constants.js';
import { assignCarrier, dropBomb, BOMB_STATE } from '../bomb.js';

/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };
/** Reused by roundWinner (called every live tick): read it, never keep it. */
const _round = { team: TEAM.NONE, id: 0, draw: false };

/** The players of each side that are in the fight, and the ones of them still standing. */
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

export const demolition = {
  id: 'bomb',
  hasTeams: true,
  /** Teammate revive (6.4 Revive): a downed carrier keeps the bomb; the plant pauses (6.10). */
  revive: true,
  /** The match is a series of rounds (6.8). */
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
   * A kill is the round's score, so it goes on the killer's round score. The match's score is the
   * rounds a side has won (the flow scores a round), never the kills.
   * @param {import('../match.js').Match} match @param {any} killer @param {any} victim MatchPlayers
   */
  onKill(match, killer, victim) {
    if (!killer || killer === victim || killer.state.team < 1) return;
    killer.roundScore = (killer.roundScore || 0) + 1;
  },

  /** Nothing to recompute: the rounds a side has won outlive the players who earned them. */
  onRosterChange() {},

  /**
   * The carrier fell: the bomb lies where they fell, for the next attacker to take (6.10).
   * @param {import('../match.js').Match} match @param {any} killer @param {any} victim MatchPlayers
   */
  onDeath(match, killer, victim) {
    dropBomb(match, victim);
  },

  /**
   * The round that opens (6.10): the sides swap who attacks, and the bomb finds its carrier.
   * @param {import('../match.js').Match} match
   */
  onRoundOpen(match) {
    const bomb = match.bomb;
    bomb.round = match.round;
    bomb.attackers = match.round % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO;
    bomb.defenders = bomb.attackers === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA;
    assignCarrier(match);
  },

  /**
   * The round in play (6.8, 6.10). The bomb decides it: the detonation is the attackers', the
   * defuse is the defenders', and a round whose clock ran out with no plant is the defenders'.
   * A planted bomb owns the round: its own clock decides, not the round's.
   * @param {import('../match.js').Match} match
   * @returns {{team:number, id:number, draw:boolean}|null}
   */
  roundWinner(match) {
    const bomb = match.bomb;
    if (bomb.state === BOMB_STATE.DEFUSED) return sideRound(bomb.defenders);
    if (bomb.state === BOMB_STATE.EXPLODED) return sideRound(bomb.attackers);
    const { present, standing } = sides(match);
    const ai = bomb.attackers - 1;
    const di = bomb.defenders - 1;
    // Every defender is dead and an attacker is standing: the site is theirs.
    if (present[di] > 0 && standing[di] === 0 && standing[ai] > 0) return sideRound(bomb.attackers);
    // Nobody standing on either side: both sides were in the fight and nobody survived.
    if (standing[0] === 0 && standing[1] === 0 && present[0] > 0 && present[1] > 0) return drawRound();
    // The bomb is planted: its own clock decides the round, even with every attacker down.
    if (bomb.state === BOMB_STATE.PLANTED) return null;
    // Every attacker is dead and a defender is standing, with no bomb planted: the site is held.
    if (present[ai] > 0 && standing[ai] === 0 && standing[di] > 0) return sideRound(bomb.defenders);
    // The round's clock ran out with no plant: the defenders held the site.
    if (match.phaseEndsAt > 0 && match.time >= match.phaseEndsAt) return sideRound(bomb.defenders);
    return null;
  },

  /**
   * The match's end: the rounds to win the match, or the match's own clock. A level score is a
   * draw.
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
