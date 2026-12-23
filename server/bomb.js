// The bomb (CONTRACT 6.10): the server-owned object Demolition is played around. One attacker
// carries it, it is planted in the map's site, and the defenders defuse it. The plant and the
// defuse run on their own - no key and no button: the carrier's and the defuser's job is to stand
// still in the right place, and the HUD draws the progress the server tells it about.

import {
  TEAM, PHASE, TICK_MS, PLANT_MS, DEFUSE_MS, DEFUSE_KIT_MS, BOMB_TIMER_MS, BOMB_PICKUP_RADIUS, DEFUSE_RADIUS,
  BOMB_BLAST_RADIUS, BOMB_BLAST_DAMAGE, demolitionSite,
} from '../shared/constants.js';
import { applyDamage } from './combat.js';

/** The bomb's states (6.10). IDLE is the space between the rounds: there is no bomb yet. */
export const BOMB_STATE = Object.freeze({
  IDLE: 'idle',
  CARRIED: 'carried',
  DROPPED: 'dropped',
  PLANTED: 'planted',
  DEFUSED: 'defused',
  EXPLODED: 'exploded',
});

/**
 * The bomb's public state (6.10): server-authoritative every tick, on MatchInfo for a joiner and
 * in every snapshot frame in Demolition. Null outside Demolition. `defuseMaxMs`/`defuseKitMs` are
 * the defuser's effective time (DEFUSE_KIT_MS with the kit, else DEFUSE_MS).
 * @param {import('./match.js').Match} match
 * @returns {import('../shared/types.js').BombInfo|null}
 */
export function bombInfo(match) {
  if (!match || !match.bomb || (match.mode && match.mode.id !== 'bomb')) return null;
  const bomb = match.bomb;
  const defuser = bomb.defuseBy ? match.players?.get(bomb.defuseBy) : null;
  const defuseMaxMs = defuser && defuser.hasDefuseKit ? DEFUSE_KIT_MS : DEFUSE_MS;
  return {
    state: bomb.state,
    carrierId: bomb.carrierId,
    x: bomb.x, y: bomb.y, z: bomb.z,
    plantMs: Math.round(bomb.plantMs),
    plantMaxMs: PLANT_MS,
    defuseMs: Math.round(bomb.defuseMs),
    defuseMaxMs,
    defuseBy: bomb.defuseBy,
    defuseKitMs: defuseMaxMs,
    endsAt: Math.round(bomb.endsAt),
  };
}

/** The bomb of a match, before the first round opens. */
export function createBomb() {
  return {
    state: BOMB_STATE.IDLE,
    /** The attacker carrying it (0: none). */
    carrierId: 0,
    x: 0, y: 0, z: 0,
    /** The bomb's own clock, in server ms (0: not planted). */
    endsAt: 0,
    /** The round the bomb belongs to. */
    round: 0,
    /** The side that attacks in the round in play, and the side that defends it. */
    attackers: TEAM.ALPHA,
    defenders: TEAM.BRAVO,
    /** The plant's progress (ms) and the defuse's progress (ms). */
    plantMs: 0,
    defuseMs: 0,
    /** The defender whose defuse is under way (0: none). */
    defuseBy: 0,
    /** The attacker who planted it (0: none). */
    plantedBy: 0,
  };
}

/**
 * How far above or below a reference floor an objective action still counts as on the same
 * floor (a jump's height, never a storey): the pickup, the plant, the defuse and the site hold
 * are volumes with a floor, not columns through the map (6.10, 6.11).
 */
export const SAME_FLOOR_TOLERANCE = 2;

/** Site rect -> the tops of the solids under it, computed once per map (site objects are shared). */
const _floorTops = new WeakMap();

/**
 * The heights a floor tops out at under the site's rectangle: every solid overlapping it
 * contributes its top, so a site on a platform, a stair or a roof each has its own floors.
 * @param {any} mapDef @param {any} site
 * @returns {number[]}
 */
function siteFloorTops(mapDef, site) {
  let tops = _floorTops.get(site);
  if (tops) return tops;
  tops = [];
  for (const s of mapDef.solids || []) {
    if (s.min[0] <= site.max[0] && s.max[0] >= site.min[0] && s.min[2] <= site.max[1] && s.max[2] >= site.min[1]) tops.push(s.max[1]);
  }
  _floorTops.set(site, tops);
  return tops;
}

/**
 * Is the point inside the map's site? The site is the map's objective area (6.10): the bomb is
 * planted in it and Stronghold is held in it. With a height `y` given, the point must also be on
 * the site's floor: within SAME_FLOOR_TOLERANCE of a floor top under the rectangle. A map with
 * no solids under its site falls back to the rectangle alone (a def with nothing to stand on
 * has no floors to be on the wrong one of). `rect` overrides the site rectangle: Stronghold's
 * active hardpoint (6.11), whose same-floor rule is this one's.
 * @param {any} mapDef @param {number} x @param {number} z @param {number} [y] @param {any} [rect]
 * @returns {boolean}
 */
export function inSite(mapDef, x, z, y, rect) {
  const site = rect || (mapDef && mapDef.sites && mapDef.sites[0]);
  if (!site) return false;
  if (!(x >= site.min[0] && x <= site.max[0] && z >= site.min[1] && z <= site.max[1])) return false;
  if (y === undefined) return true;
  const tops = siteFloorTops(mapDef, site);
  if (tops.length === 0) return true;
  return tops.some((t) => Math.abs(y - t) <= SAME_FLOOR_TOLERANCE);
}

/**
 * Plant/defuse stillness (6.10): the HUD tells the carrier and the defuser to stand still, and
 * the server now means it. 0.5 m/s sits well below crouch-walking (2.4 m/s, the slowest
 * intentional locomotion) and above standstill settle drift; airborne never counts.
 * @param {any} p the MatchPlayer
 * @returns {boolean}
 */
const STILL_SPEED = 0.5;
function isStill(p) {
  const s = p.state;
  return s.onGround && (s.vx * s.vx + s.vz * s.vz) < STILL_SPEED * STILL_SPEED;
}

/** Is the player at the bomb (within `radius` on the ground and on its floor)? */
function atBomb(p, bomb, radius) {
  const dx = p.state.x - bomb.x;
  const dz = p.state.z - bomb.z;
  return dx * dx + dz * dz <= radius * radius && Math.abs(p.state.y - bomb.y) <= SAME_FLOOR_TOLERANCE;
}

/**
 * The round's carrier (DS313): the round's attackers sorted by id, rotated by this side's
 * attack turn - `floor((round - 1) / 2) % attackers.length`, since the sides swap who attacks
 * every round (rounds 1-2 are each side's first attack, 3-4 their second). So a side's first
 * attack still opens with its lowest-id attacker, its next attack goes to the next attacker,
 * and so on, wrapping; a lone attacker always carries. Deterministic - no random state.
 * The bomb is never lost - if there is no attacker to carry it (a side that never loaded), the
 * bomb waits for the first one to appear.
 * @param {import('./match.js').Match} match
 */
export function assignCarrier(match) {
  const bomb = match.bomb;
  const attackers = [];
  for (const p of match.players.values()) {
    if (!p.hasEntity) continue;
    if (p.state.team !== bomb.attackers) continue;
    attackers.push(p);
  }
  attackers.sort((a, b) => a.id - b.id);
  const round = Math.max(1, match.round || bomb.round || 1);
  const carrier = attackers.length ? attackers[Math.floor((round - 1) / 2) % attackers.length] : null;
  bomb.plantMs = 0;
  bomb.defuseMs = 0;
  bomb.defuseBy = 0;
  bomb.endsAt = 0;
  if (!carrier) {
    bomb.state = BOMB_STATE.IDLE;
    bomb.carrierId = 0;
    return;
  }
  bomb.state = BOMB_STATE.CARRIED;
  bomb.carrierId = carrier.id;
  match.emit({ type: 'bombcarry', by: carrier.id });
}

/** Is a point inside the map's sealed volume? A bomb outside it can never be reached. */
function onMap(mapDef, x, y, z) {
  const b = mapDef && mapDef.bounds;
  if (!b) return true;
  return x >= b.min[0] && x <= b.max[0] && y >= b.min[1] && y <= b.max[1] && z >= b.min[2] && z <= b.max[2];
}

/** A reachable spot for a bomb dropped off the map: the attackers' own spawns, then the FFA ones. */
function recoverSpot(match) {
  const mapDef = match.mapDef;
  const own = match.mode?.spawnList?.(mapDef, match.bomb.attackers) || [];
  const list = [...own, ...(mapDef.spawns?.ffa || [])];
  return list.find((s) => onMap(mapDef, s.x, s.y, s.z)) || list[0] || { x: 0, y: 0, z: 0 };
}

/**
 * The carrier fell: the bomb lies where they fell, for the next attacker to walk over.
 * A fall through the kill plane would drop it below the map, where nobody can reach it
 * (6.10: the bomb is never lost): that drop is moved to a valid attacker spawn instead.
 * @param {import('./match.js').Match} match @param {any} victim the MatchPlayer that died
 */
export function dropBomb(match, victim) {
  const bomb = match.bomb;
  if (bomb.state !== BOMB_STATE.CARRIED || bomb.carrierId !== victim.id) return;
  bomb.state = BOMB_STATE.DROPPED;
  bomb.carrierId = 0;
  bomb.plantMs = 0;
  let { x, y, z } = victim.state;
  if (!onMap(match.mapDef, x, y, z)) ({ x, y, z } = recoverSpot(match));
  bomb.x = x;
  bomb.y = y;
  bomb.z = z;
  match.emit({ type: 'bombdrop', x: bomb.x, y: bomb.y, z: bomb.z });
}

/**
 * The bomb's step: the pickup, the plant, the defuse and the bomb's own clock. It runs in the
 * match's tick, after the players have stepped.
 * @param {import('./match.js').Match} match
 */
export function stepBomb(match) {
  const bomb = match.bomb;
  // Demolition only: in every other mode the bomb object stays idle (a carrier must never be
  // assigned, a plant never run, in Classic/Deathmatch/Stronghold).
  if (match.mode.id !== 'bomb') return;
  if (match.phase !== PHASE.LIVE) return;
  // A round that opened with nobody to carry (no attacker had a body yet) is not a bomb lost:
  // the first attacker standing in the world is given it, here, on the next tick.
  if (bomb.state === BOMB_STATE.IDLE) {
    assignCarrier(match);
    return;
  }
  if (bomb.state === BOMB_STATE.DROPPED) {
    pickup(match);
    return;
  }
  if (bomb.state === BOMB_STATE.CARRIED) {
    plant(match);
    return;
  }
  if (bomb.state !== BOMB_STATE.PLANTED) return;
  if (match.time >= bomb.endsAt) {
    explode(match);
    return;
  }
  defuse(match);
}

/** The first attacker to walk over the bomb takes it. */
function pickup(match) {
  const bomb = match.bomb;
  let taker = null;
  for (const p of match.players.values()) {
    if (!p.hasEntity || !p.state.alive || p.state.downed) continue;
    if (p.state.team !== bomb.attackers) continue;
    if (!atBomb(p, bomb, BOMB_PICKUP_RADIUS)) continue;
    if (!taker || p.id < taker.id) taker = p;
  }
  if (!taker) return;
  bomb.state = BOMB_STATE.CARRIED;
  bomb.carrierId = taker.id;
  bomb.plantMs = 0;
  match.emit({ type: 'bombpickup', by: taker.id });
}

/** The plant: it runs while the carrier stands in the site, pauses while they are out, and resumes (6.10). */
function plant(match) {
  const bomb = match.bomb;
  const carrier = match.players.get(bomb.carrierId);
  if (!carrier || !carrier.hasEntity || !carrier.state.alive) return;
  // A downed carrier keeps the bomb (6.4 Revive) but cannot plant from their knees (6.10).
  if (carrier.state.downed) return;
  // Only the round's assigned site takes the plant (6.10, Tier 2.1): rounds 1-2 plant at
  // sites[0], rounds 3-4 at sites[1], so neither side camps one site all match.
  if (!inSite(match.mapDef, carrier.state.x, carrier.state.z, carrier.state.y, demolitionSite(match.mapDef, match.round))) return;
  if (!isStill(carrier)) return;
  if (bomb.plantMs === 0) match.emit({ type: 'bombplant', by: carrier.id });
  bomb.plantMs += TICK_MS;
  if (bomb.plantMs < PLANT_MS) return;
  bomb.state = BOMB_STATE.PLANTED;
  bomb.plantedBy = carrier.id;
  bomb.plantMs = 0;
  bomb.x = carrier.state.x;
  bomb.y = carrier.state.y;
  bomb.z = carrier.state.z;
  bomb.endsAt = match.time + BOMB_TIMER_MS;
  match.emit({ type: 'bombplanted', by: carrier.id, x: bomb.x, y: bomb.y, z: bomb.z, endsAt: bomb.endsAt });
}

/**
 * The defuse: the progress belongs to its owner (6.10). It pauses while the owner is away from
 * the bomb and no other defender can take it over; it is lost when the owner dies (or leaves).
 * A fresh owner is the lowest-id defender at the bomb. The kit (6.9) shortens the owner's time.
 */
function defuse(match) {
  const bomb = match.bomb;
  let owner = bomb.defuseBy ? match.players.get(bomb.defuseBy) || null : null;
  if (owner && (!owner.hasEntity || !owner.state.alive || owner.state.team !== bomb.defenders)) {
    owner = null;
    bomb.defuseBy = 0;
    bomb.defuseMs = 0;
  }
  // A downed owner cannot defuse from their knees: the defuse pauses, as it does out of reach.
  if (owner && owner.state.downed) return;
  // A moving or airborne owner pauses the defuse the same way (stillness, 6.10).
  if (owner && !isStill(owner)) return;
  if (!owner) {
    let candidate = null;
    for (const p of match.players.values()) {
      if (!p.hasEntity || !p.state.alive || p.state.downed) continue;
      if (p.state.team !== bomb.defenders) continue;
      if (!isStill(p)) continue;
      if (!atBomb(p, bomb, DEFUSE_RADIUS)) continue;
      if (!candidate || p.id < candidate.id) candidate = p;
    }
    if (!candidate) {
      bomb.defuseMs = 0;
      bomb.defuseBy = 0;
      return;
    }
    owner = candidate;
    bomb.defuseBy = owner.id;
    bomb.defuseMs = 0;
    match.emit({ type: 'bombdefuse', by: owner.id });
  } else if (!atBomb(owner, bomb, DEFUSE_RADIUS)) {
    return;
  }
  bomb.defuseMs += TICK_MS;
  const need = owner.hasDefuseKit ? DEFUSE_KIT_MS : DEFUSE_MS;
  if (bomb.defuseMs < need) return;
  bomb.state = BOMB_STATE.DEFUSED;
  match.emit({ type: 'bombdefused', by: owner.id });
}

/** The detonation: everyone inside it takes the blast, and the attackers take the round. */
function explode(match) {
  const bomb = match.bomb;
  bomb.state = BOMB_STATE.EXPLODED;
  match.emit({ type: 'bombexplode', x: bomb.x, y: bomb.y, z: bomb.z });
  for (const p of match.players.values()) {
    if (!p.hasEntity || !p.state.alive) continue;
    const dx = p.state.x - bomb.x;
    const dy = p.state.y - bomb.y;
    const dz = p.state.z - bomb.z;
    if (dx * dx + dy * dy + dz * dz > BOMB_BLAST_RADIUS * BOMB_BLAST_RADIUS) continue;
    // The blast is stopped by walls (the zombie blast's rule): no line of sight, no damage.
    if (!match.world.lineOfSight(bomb.x, bomb.y + 1, bomb.z, p.state.x, p.state.y + 1, p.state.z)) continue;
    applyDamage(match, p, 0, BOMB_BLAST_DAMAGE, 'bomb', 0, bomb.x, bomb.y + 1, bomb.z, bomb.x, bomb.y + 1, bomb.z);
  }
}
