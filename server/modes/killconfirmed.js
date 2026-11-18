// Kill Confirmed: ALPHA against BRAVO. A death drops a dog tag. An enemy
// confirms it and the killer's team scores; a teammate denies it and nobody
// scores. Team scores are confirms, not kills. Tags are server-owned.

import { TEAM, PHASE, SCORE, TAG_RADIUS, TAG_LIFE_MS, TAG_LIFT } from '../../shared/constants.js';
import { createRayHit } from '../../shared/sim/world.js';

/** Reused by getWinner (called every live tick): read it, never keep it. */
const _winner = { done: false, reason: 'time', draw: false, winnerTeam: TEAM.NONE, winnerId: 0 };

const RADIUS2 = TAG_RADIUS * TAG_RADIUS;
/** Body point a pickup is measured from: about the chest, so a player standing on the tag is inside it. */
const BODY = 0.9;
/** How far below a death the floor search looks. */
const DROP = 64;
const _ground = createRayHit();

/**
 * Where the tag rests. A body on the ground keeps it TAG_LIFT above the feet,
 * on the surface it stood on: the centre of a hull on a ledge edge can hang
 * over the gap, and a ray from there would drop the tag out of reach. A body
 * in the air takes the floor under it, or its own height when nothing is below.
 */
function tagHeight(match, s) {
  if (s.onGround) return s.y + TAG_LIFT;
  if (match.world && match.world.groundAt(s.x, s.y + 0.3, s.z, DROP + 0.3, _ground)) return _ground.y + TAG_LIFT;
  return s.y + TAG_LIFT;
}

function dropTag(match, killer, victim) {
  const s = victim.state;
  const enemy = killer && killer !== victim && killer.state.team >= 1 && killer.state.team !== s.team;
  const tag = {
    id: match.nextTagId++,
    x: s.x,
    y: tagHeight(match, s),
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
    const scoreTeam = tag.killerTeam >= 1 ? tag.killerTeam : team;
    match.teamScores[scoreTeam - 1] += 1;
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

export const killconfirmed = {
  id: 'killconfirmed',
  hasTeams: true,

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
      if (p === player || p.sittingOut) continue;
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

  /** Confirm limit, or the time limit: higher score wins, level scores are a draw. */
  getWinner(match) {
    const a = match.teamScores[0];
    const b = match.teamScores[1];
    const limit = match.settings.scoreLimit;
    const byScore = a >= limit || b >= limit;
    const byTime = match.phase === PHASE.LIVE && match.phaseEndsAt > 0 && match.time >= match.phaseEndsAt;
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
