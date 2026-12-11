// Stronghold: the rotating hardpoint (CONTRACT 6.4, 6.11). One hill at a time - a minute on
// each of the map's hardpoints - and the side that holds the ACTIVE hill scores a point a
// second. Ten seconds out the next hill is announced (the old one still scores until the
// switch). There are no rounds (6.8) and no credits (6.9): the match is one long live phase.

// Both sides spawn at random but fair points of the whole map: the mode's spawn list is every
// spawn the map has, and the spawn picker scores each of them against the living enemies, the
// hazards and the last death, so nobody spawns in front of a gun.

import { TEAM, PHASE, TICK_MS, HOLD_POINT_MS, HARDPOINT_MS, HARDPOINT_WARN_MS } from '../../shared/constants.js';
import { mulberry32 } from '../../shared/math.js';
import { inSite } from '../bomb.js';

/**
 * The hills a map rotates through: its declared hardpoints, or - on a pad that declares none -
 * its one site (the old single-hold behaviour, kept so such a map still plays).
 * @param {any} mapDef @returns {any[]}
 */
export function hardpointsOf(mapDef) {
  if (mapDef && Array.isArray(mapDef.hardpoints) && mapDef.hardpoints.length > 0) return mapDef.hardpoints;
  return (mapDef && mapDef.sites) || [];
}

/**
 * The rotation state (match.siteRot), made once: the visit order is the map's hills shuffled by
 * the match seed (mulberry32, so the same seed replays the same match), and the clock starts
 * with the live phase. Read it, never keep it.
 * @param {import('../match.js').Match} match
 */
function rotationOf(match) {
  let rot = match.siteRot;
  if (!rot) {
    const hills = hardpointsOf(match.mapDef);
    const order = hills.map((_, i) => i);
    const rnd = mulberry32((match.seed >>> 0) || 1);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = order[i];
      order[i] = order[j];
      order[j] = t;
    }
    rot = match.siteRot = { order, pos: 0, rotatesAt: 0, warned: false, started: false };
  }
  return rot;
}

/**
 * The hill scoring now, or null outside Stronghold / on a map with no hill at all.
 * @param {import('../match.js').Match} match @returns {any|null}
 */
export function activeHardpoint(match) {
  if (!match || !match.mode || match.mode.id !== 'sitehold') return null;
  const hills = hardpointsOf(match.mapDef);
  if (hills.length === 0) return null;
  const rot = rotationOf(match);
  return hills[rot.order[rot.pos]];
}

/**
 * MatchInfo.site for this match (6.11): the active hill, its next and when it rotates, for a
 * joiner. Null outside Stronghold.
 * @param {import('../match.js').Match} match @returns {import('../../shared/types.js').SiteInfo|null}
 */
export function siteInfo(match) {
  if (!match || !match.mode || match.mode.id !== 'sitehold') return null;
  const hills = hardpointsOf(match.mapDef);
  if (hills.length === 0) return null;
  const rot = rotationOf(match);
  const active = rot.order[rot.pos];
  const next = rot.order[(rot.pos + 1) % rot.order.length];
  const a = hills[active];
  const n = hills[next];
  return {
    id: a.id, name: a.name, min: [a.min[0], a.min[1]], max: [a.max[0], a.max[1]], index: active,
    nextId: n.id, nextName: n.name, nextMin: [n.min[0], n.min[1]], nextMax: [n.max[0], n.max[1]], nextIndex: next,
    rotatesAt: Math.round(rot.rotatesAt),
    inRelocation: rot.started ? (rot.warned || match.time >= rot.rotatesAt - HARDPOINT_WARN_MS) : false,
  };
}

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
  /** Teammate revive (6.4 Revive): a lethal body/blast hit drops instead of eliminating. */
  revive: true,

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
   * The hold (6.11): the rotation first (the 10 s warning, then the switch, which gives any
   * unfinished hold-second back), then the hold itself - a side with a standing (living, not
   * downed) player inside the ACTIVE hill and no standing enemy inside it scores a point a
   * second while it does.
   * @param {import('../match.js').Match} match
   */
  step(match) {
    if (match.phase !== PHASE.LIVE) return;
    const hills = hardpointsOf(match.mapDef);
    if (hills.length === 0) return;
    const rot = rotationOf(match);
    const activeIdx = () => rot.order[rot.pos];
    const nextIdx = () => rot.order[(rot.pos + 1) % rot.order.length];
    // Pre-round clients received a site with no clock. Start it for everyone on the first live tick.
    if (!rot.started) {
      rot.started = true;
      rot.rotatesAt = match.time + HARDPOINT_MS;
      match.emit({ type: 'sitechange', site: activeIdx(), next: nextIdx(), warn: false, rotatesAt: Math.round(rot.rotatesAt) });
    }
    if (!rot.warned && match.time >= rot.rotatesAt - HARDPOINT_WARN_MS) {
      rot.warned = true;
      match.emit({ type: 'sitechange', site: activeIdx(), next: nextIdx(), warn: true, rotatesAt: Math.round(rot.rotatesAt) });
    }
    while (match.time >= rot.rotatesAt) {
      rot.pos = (rot.pos + 1) % rot.order.length;
      rot.rotatesAt += HARDPOINT_MS;
      rot.warned = false;
      match.holdMs[0] = 0;
      match.holdMs[1] = 0;
      match.emit({ type: 'sitechange', site: activeIdx(), next: nextIdx(), warn: false, rotatesAt: Math.round(rot.rotatesAt) });
      if (match.time >= rot.rotatesAt - HARDPOINT_WARN_MS && match.time < rot.rotatesAt) {
        rot.warned = true;
        match.emit({ type: 'sitechange', site: activeIdx(), next: nextIdx(), warn: true, rotatesAt: Math.round(rot.rotatesAt) });
      }
    }
    const site = hills[activeIdx()];
    let alpha = 0;
    let bravo = 0;
    for (const p of match.players.values()) {
      // Presence means standing (6.11): a downed player on their knees neither holds nor contests
      // the hill - they still count as alive for the match, just not as fighting presence here.
      if (!p.hasEntity || !p.state.alive || p.state.downed) continue;
      // Inside the hill means on its floor (6.11): a player a storey above its rectangle holds nothing.
      if (!inSite(match.mapDef, p.state.x, p.state.z, p.state.y, site)) continue;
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
