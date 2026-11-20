// Spawn selection (SPEC 5, CONTRACT 6.1). Every candidate is scored against
// the living enemies (distance, line of sight as an eye sees it, sight
// blockers included, are they looking this way),
// against hazards (smoke clouds, frags about to go off, fresh blasts),
// against the spot the player just died at and against spawns that were used
// a moment ago. In TDM the team's own side is preferred and the neutral
// spawns are used only when that side is compromised; in FFA crowded areas
// are avoided so players spread out. Deterministic through match.random().

import { PHASE } from '../shared/constants.js';
import { EQUIPMENT } from '../shared/weapons.js';
import { headHeight } from '../shared/pose.js';
import { smokeRadiusNow } from '../shared/ballistics.js';
import { forwardFromYaw } from '../shared/math.js';

/** A spawn is not reused within this time. */
export const SPAWN_REUSE_MS = 3000;
/** No spawn this close to a living enemy. */
export const SPAWN_MIN_ENEMY_DIST = 8;
const SIGHT_RANGE = 90;
/** A watcher counts in full up to EXPOSED_NEAR metres and for a quarter beyond EXPOSED_FAR. */
const EXPOSED_NEAR = 12;
const EXPOSED_FAR = 50;
const DIST_CAP = 60;
const CROWD_RADIUS = 25;
const DEATH_AVOID_RADIUS = 16;
const DEATH_AVOID_MS = 12000;
const STACK_RADIUS = 1.6;
/** A spawn used this recently almost certainly still has its player on it. */
const STACK_MS = 600;
const HAZARD_MARGIN = 1.5;
/** A blast keeps its area off limits this long (flying debris, enemies watching it). */
export const BLAST_AVOID_MS = 2000;
const VARIETY_MS = 12000;
const SPAWN_EYE = 1.62;
const SPAWN_CHEST = 1.2;

// Candidate flags: any of them makes a spawn "not clean".
const HAZARD = 1;
const USED = 2;
const CLOSE = 4;
const SEEN = 8;

const MAX_OTHERS = 32;
const _ex = new Float64Array(MAX_OTHERS);
const _ey = new Float64Array(MAX_OTHERS);
const _ez = new Float64Array(MAX_OTHERS);
const _eEye = new Float64Array(MAX_OTHERS);
const _efx = new Float64Array(MAX_OTHERS);
const _efz = new Float64Array(MAX_OTHERS);
const _fx = new Float64Array(MAX_OTHERS);
const _fy = new Float64Array(MAX_OTHERS);
const _fz = new Float64Array(MAX_OTHERS);
const _fwd = { x: 0, y: 0, z: -1 };
let _enemies = 0;
let _friends = 0;
const _best = { spawn: null, score: -Infinity, flags: 0 };

/** Collect the living enemies and friends of `player` into the scratch arrays. */
function gather(match, player) {
  _enemies = 0;
  _friends = 0;
  const me = player.state;
  for (const other of match.players.values()) {
    if (other === player || !other.hasEntity || !other.state.alive) continue;
    const o = other.state;
    if (match.mode.isEnemy(me, o)) {
      if (_enemies >= MAX_OTHERS) continue;
      const i = _enemies++;
      _ex[i] = o.x;
      _ey[i] = o.y;
      _ez[i] = o.z;
      _eEye[i] = o.y + headHeight(o.crouchT);
      forwardFromYaw(_fwd, o.yaw);
      _efx[i] = _fwd.x;
      _efz[i] = _fwd.z;
    } else if (_friends < MAX_OTHERS) {
      const i = _friends++;
      _fx[i] = o.x;
      _fy[i] = o.y;
      _fz[i] = o.z;
    }
  }
}

/** Inside a smoke cloud, next to a frag that is about to go off, or where one just did. */
function inHazard(match, sp) {
  const time = match.time;
  const cy = sp.y + SPAWN_CHEST;
  const smokes = match.smokes;
  for (let i = 0; i < smokes.length; i++) {
    const s = smokes[i];
    const r = Math.max(smokeRadiusNow(s, time), s.radius * 0.5) + HAZARD_MARGIN;
    const dx = s.x - sp.x;
    const dy = s.y - cy;
    const dz = s.z - sp.z;
    if (dx * dx + dy * dy + dz * dz < r * r) return true;
  }
  const projectiles = match.projectiles;
  for (let i = 0; i < projectiles.length; i++) {
    const p = projectiles[i];
    // Only a frag is deadly; a flash or a smoke still in the air does not close a spawn.
    if (p.kind !== 'frag') continue;
    const r = EQUIPMENT.frag.radius + HAZARD_MARGIN;
    const dx = p.x - sp.x;
    const dy = p.y - cy;
    const dz = p.z - sp.z;
    if (dx * dx + dy * dy + dz * dz < r * r) return true;
  }
  const blasts = match.blasts;
  for (let i = 0; i < blasts.length; i++) {
    const b = blasts[i];
    if (b.until <= time) continue;
    const r = b.radius + HAZARD_MARGIN;
    const dx = b.x - sp.x;
    const dy = b.y - cy;
    const dz = b.z - sp.z;
    if (dx * dx + dy * dy + dz * dz < r * r) return true;
  }
  return false;
}

/**
 * Score every spawn of `list` and keep the best in `_best` when it beats what
 * is already there.
 * @param {boolean} opening the round has not started: nobody can shoot yet, so sight lines do not disqualify
 * @param {number} bias added to every score of this list (team-side preference)
 */
function evaluate(match, player, list, opening, bias) {
  const time = match.time;
  const world = match.world;
  const diedRecently = player.lastDeathAt > 0 && time - player.lastDeathAt < DEATH_AVOID_MS;
  for (let k = 0; k < list.length; k++) {
    const sp = list[k];
    let flags = 0;
    let score = bias;
    if (inHazard(match, sp)) {
      flags |= HAZARD;
      score -= 4000;
    }
    const usedAt = match.spawnUsedAt.get(sp);
    if (usedAt !== undefined) {
      const age = time - usedAt;
      if (age < SPAWN_REUSE_MS) {
        // Somebody may still be standing on it: worst right after the spawn.
        flags |= USED;
        score -= age < STACK_MS ? 3500 : 1800;
      } else if (age < VARIETY_MS) {
        score -= 12 * (1 - age / VARIETY_MS);
      }
    }
    if (player.lastSpawn === sp) score -= 10;

    let nearest = DIST_CAP * 4;
    let crowd = 0;
    let exposure = 0;
    const eyeY = sp.y + SPAWN_EYE;
    const chestY = sp.y + SPAWN_CHEST;
    for (let i = 0; i < _enemies; i++) {
      const dx = sp.x - _ex[i];
      const dy = sp.y - _ey[i];
      const dz = sp.z - _ez[i];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < nearest) nearest = d;
      if (d < CROWD_RADIUS) crowd += CROWD_RADIUS - d;
      if (opening || d > SIGHT_RANGE) continue;
      // Seen as an eye sees: a bush, a sign panel or an awning hides a spawn though bullets pass it.
      if (world.sightLine(_ex[i], _eEye[i], _ez[i], sp.x, eyeY, sp.z) || world.sightLine(_ex[i], _eEye[i], _ez[i], sp.x, chestY, sp.z)) {
        // How dangerous this watcher is: one already looking this way from close by counts
        // in full, one far off with its back turned for little.
        const h = Math.sqrt(dx * dx + dz * dz);
        const facing = h > 1e-3 ? (dx * _efx[i] + dz * _efz[i]) / h : 1;
        const range = d <= EXPOSED_NEAR ? 1 : d >= EXPOSED_FAR ? 0.25 : 1 - (0.75 * (d - EXPOSED_NEAR)) / (EXPOSED_FAR - EXPOSED_NEAR);
        exposure += (facing > 0.35 ? 1 : 0.45) * range;
      }
    }
    score += Math.min(nearest, DIST_CAP) * 2;
    score -= crowd * 0.6;
    if (!opening && nearest < SPAWN_MIN_ENEMY_DIST) {
      flags |= CLOSE;
      score -= nearest < SPAWN_MIN_ENEMY_DIST / 2 ? 2600 : 2000;
    }
    if (exposure > 0) {
      // Any watcher disqualifies a spawn while an unwatched one exists; among watched ones the least exposed wins.
      flags |= SEEN;
      score -= 600 + 250 * Math.min(exposure, 3);
    }

    // Friends: never on top of one, a little better with one nearby.
    let company = 0;
    for (let i = 0; i < _friends; i++) {
      const dx = sp.x - _fx[i];
      const dy = sp.y - _fy[i];
      const dz = sp.z - _fz[i];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < STACK_RADIUS * STACK_RADIUS) {
        flags |= USED;
        score -= 3500;
      } else if (d2 < 22 * 22) {
        company = 6;
      }
    }
    score += company;

    if (diedRecently) {
      const dx = sp.x - player.lastDeathX;
      const dy = sp.y - player.lastDeathY;
      const dz = sp.z - player.lastDeathZ;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < DEATH_AVOID_RADIUS) score -= (DEATH_AVOID_RADIUS - d) * 9;
    }
    score += match.random() * 6;

    if (score > _best.score) {
      _best.score = score;
      _best.spawn = sp;
      _best.flags = flags;
    }
  }
}

/**
 * @param {import('./match.js').Match} match
 * @param {any} player MatchPlayer (state.team already set)
 * @returns {import('../shared/types.js').Spawn} one of the map's own Spawn objects
 */
export function pickSpawn(match, player) {
  const mapDef = match.mapDef;
  const mode = match.mode;
  const opening = match.phase !== PHASE.LIVE;
  gather(match, player);
  const own = mode.spawnList(mapDef, player.state.team);
  _best.spawn = null;
  _best.score = -Infinity;
  _best.flags = 0;
  evaluate(match, player, own, opening, mode.hasTeams ? 40 : 0);
  // The team side is being watched or camped: the neutral spawns may be safer.
  if (mode.hasTeams && !opening && (_best.flags !== 0 || !_best.spawn) && mapDef.spawns.ffa !== own) {
    evaluate(match, player, mapDef.spawns.ffa, opening, 0);
  }
  const spawn = _best.spawn || own[0] || mapDef.spawns.ffa[0];
  _best.spawn = null;
  match.spawnUsedAt.set(spawn, match.time);
  player.lastSpawn = spawn;
  return spawn;
}
