// Stronghold: the site hold (CONTRACT 6.4, 6.11). Two sides fight over one place - the map's
// site - and the side that holds it scores a point a second. There are no rounds (6.8) and no
// credits (6.9): the match is one long live phase.

// Both sides spawn at random but fair points of the whole map: the mode's spawn list is every
// spawn the map has, and the spawn picker scores each of them against the living enemies, the
// hazards and the last death, so nobody spawns in front of a gun.

import { TEAM, PHASE, TICK_MS, HOLD_POINT_MS } from '../../shared/constants.js';
import { inSite } from '../bomb.js';

/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };

/**
 * Every spawn of the map, without the duplicates: the FFA spawns are copies of the team spawns.
 * @param {any} mapDef
 * @returns {any[]}
 */
function allSpawns(mapDef) {
  const out = [];
  const seen = new Set();
  const groups = [mapDef.spawns.alpha, mapDef.spawns.bravo, mapDef.spawns.ffa];
  for (const list of groups) {
    for (const sp of list) {
      const key = Math.round(sp.x * 2) + ':' + Math.round(sp.z * 2);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(sp);
    }
  }
  return out;
}

export const stronghold = {
  id: 'sitehold',
  hasTeams: true,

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

  /** Every spawn of the map: both sides spawn anywhere on it, fairly. */
  spawnList(mapDef) {
    return allSpawns(mapDef);
  },

  /** A kill is a kill: the points are the hold's, not the kills'. */
  onKill() {},

  /**
   * The hold (6.11): a side with a living player inside the site and no enemy inside it holds the
   * site, and scores a point a second while it does. The hold that ends gives its unfinished
   * second back: a point is for a whole second of holding.
   * @param {import('../match.js').Match} match
   */
  step(match) {
    if (match.phase !== PHASE.LIVE) return;
    const site = match.mapDef.sites && match.mapDef.sites[0];
    if (!site) return;
    let alpha = 0;
    let bravo = 0;
    for (const p of match.players.values()) {
      if (!p.hasEntity || !p.state.alive) continue;
      // Inside the site means on its floor (6.11): a player a storey above its rectangle holds nothing.
      if (!inSite(match.mapDef, p.state.x, p.state.z, p.state.y)) continue;
      if (p.state.team === TEAM.ALPHA) alpha += 1;
      else if (p.state.team === TEAM.BRAVO) bravo += 1;
    }
    const holder = alpha > 0 && bravo === 0 ? TEAM.ALPHA : bravo > 0 && alpha === 0 ? TEAM.BRAVO : TEAM.NONE;
    for (let t = 0; t < 2; t++) if (t + 1 !== holder) match.holdMs[t] = 0;
    if (!holder) return;
    const i = holder - 1;
    match.holdMs[i] += TICK_MS;
    if (match.holdMs[i] < HOLD_POINT_MS) return;
    match.holdMs[i] -= HOLD_POINT_MS;
    match.teamScores[i] += 1;
    match.scoresDirty = true;
  },

  /** The point limit, or the match's own clock: the side ahead takes it, a level score is a draw. */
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
