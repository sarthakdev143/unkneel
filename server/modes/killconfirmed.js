// Kill Confirmed: ALPHA against BRAVO. A death drops a dog tag. An enemy
// confirms it and the killer's team scores; a teammate denies it and nobody
// scores. Tags are server-owned.
//
// The match is a series of rounds (6.8). The round's score is the confirms taken inside it (a kill
// does not score, a deny is not a confirm), and the score a side holds in the match is the rounds
// it has won - the score limit counts them.
//
// A round ends when one side is wiped out (the other side takes it at once) or when the round's
// clock runs out (the side with the more confirms in the round takes it, a level score is a draw).

import { TEAM, PHASE, SCORE, TAG_RADIUS, TAG_LIFE_MS, TAG_LIFT } from '../../shared/constants.js';
import { deathDropHeight } from '../deathDrop.js';

/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };
/** Reused by roundWinner (called every live tick): read it, never keep it. */
const _round = { team: TEAM.NONE, id: 0, draw: false };

const RADIUS2 = TAG_RADIUS * TAG_RADIUS;
/** Body point a pickup is measured from: about the chest, so a player standing on the tag is inside it. */
const BODY = 0.9;

function dropTag(match, killer, victim) {
  const s = victim.state;
  const enemy = killer && killer !== victim && killer.state.team >= 1 && killer.state.team !== s.team;
  const tag = {
    id: match.nextTagId++,
    x: s.x,
    y: deathDropHeight(match, s, TAG_LIFT),
    z: s.z,
    team: s.team,
    victim: victim.id,
    killerTeam: enemy ? killer.state.team : 0,
    born: match.time,
  };
  match.tags.push(tag);
  match.emit({ type: 'tag', id: tag.id, x: tag.x, y: tag.y, z: tag.z, team: tag.team });
}

function takeTag(match, tag, player) {
  const team = player.state.team;
  const confirm = team !== tag.team;
  if (confirm) {
    // The confirm is the round's score, so it goes on the taker's round score. Only the enemy of
    // the dead may take the tag, so the taker stands on the killer's side (or the dead was a world
    // kill, which had no side): the round still goes to the side the kill was made for.
    player.roundScore = (player.roundScore || 0) + 1;
    player.confirms += 1;
    player.score.score += SCORE.CONFIRM;
  } else {
    player.denies += 1;
    player.score.score += SCORE.DENY;
  }
  match.scoresDirty = true;
  match.emit({ type: 'tagtake', id: tag.id, by: player.id, confirm });
}

/** Lowest player id in range takes the tag. One tag, one take. */
function collectTags(match) {
  const tags = match.tags;
  const order = match.order;
  for (let ti = tags.length - 1; ti >= 0; ti--) {
    const tag = tags[ti];
    for (let pi = 0; pi < order.length; pi++) {
      const p = order[pi];
      const s = p.state;
      if (!p.hasEntity || !s.alive || p.id === tag.victim) continue;
      const dx = s.x - tag.x;
      const dy = s.y + BODY - tag.y;
      const dz = s.z - tag.z;
      if (dx * dx + dy * dy + dz * dz > RADIUS2) continue;
      takeTag(match, tag, p);
      tags.splice(ti, 1);
      break;
    }
  }
}

function dropGone(match) {
  const tags = match.tags;
  for (let i = tags.length - 1; i >= 0; i--) {
    if (match.players.has(tags[i].victim)) continue;
    const id = tags[i].id;
    tags.splice(i, 1);
    match.emit({ type: 'tagend', id });
  }
}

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
 * The confirms each side took inside the round in play. A player who died in the round still counts
 * the confirms it took before it died: the round belongs to the side, not to the survivor.
 * @param {import('../match.js').Match} match
 * @returns {[number, number]} ALPHA's and BRAVO's round confirms
 */
function roundConfirms(match) {
  let alpha = 0;
  let bravo = 0;
  for (const p of match.players.values()) {
    const confirms = p.roundScore || 0;
    if (p.state.team === TEAM.ALPHA) alpha += confirms;
    else if (p.state.team === TEAM.BRAVO) bravo += confirms;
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

export const killconfirmed = {
  id: 'killconfirmed',
  hasTeams: true,
  /** The match is a series of rounds (6.8): the score limit counts the rounds won. */
  rounds: true,

  /**
   * The team a new player joins: the smaller team. Level teams are split by
   * who is behind in a running match, then by who has fewer humans, and
   * ALPHA takes what is still a tie.
   * @param {import('../room.js').Room} room @param {any} player
   * @returns {number}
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

  /** @param {{id:number, team:number}} a @param {{id:number, team:number}} b */
  isEnemy(a, b) {
    return a.id !== b.id && a.team !== b.team;
  },

  spawnList(mapDef, team) {
    return team === TEAM.BRAVO ? mapDef.spawns.bravo : mapDef.spawns.alpha;
  },

  /** Kills do not score. The confirm does. */
  onKill() {},

  /** Every death drops a tag, including a fall, a world kill, or a suicide. */
  onDeath(match, killer, victim) {
    if (!match.tags) return;
    dropTag(match, killer, victim);
  },

  /** Tags of a player who left go with them. */
  onRosterChange(match) {
    if (match.tags) dropGone(match);
  },

  /** After movement: pickups, then expiry. Not during the post-match countdown. */
  step(match) {
    if (!match.tags || match.phase !== PHASE.LIVE) return;
    collectTags(match);
    const expiry = match.time - TAG_LIFE_MS;
    const tags = match.tags;
    for (let i = tags.length - 1; i >= 0; i--) {
      if (tags[i].born > expiry) continue;
      const id = tags[i].id;
      tags.splice(i, 1);
      match.emit({ type: 'tagend', id });
    }
  },

  /**
   * The round in play (6.8). It ends early when one side is wiped out - it was in the fight and
   * every one of its players is dead - while the other side still has somebody standing, and that
   * side takes it at once. A side that never showed up (its players are still loading) is absent,
   * not wiped, so it cannot lose a round that was never fought.
   * Otherwise the round's clock decides it: the side with the more confirms in the round takes it
   * and a level score is a draw. Null while the round is still being fought.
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
    // The round's clock ran out: the confirms taken in it decide the round.
    if (match.phaseEndsAt > 0 && match.time >= match.phaseEndsAt) {
      const [confirmsA, confirmsB] = roundConfirms(match);
      if (confirmsA > confirmsB) return sideRound(TEAM.ALPHA);
      if (confirmsB > confirmsA) return sideRound(TEAM.BRAVO);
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
