// The bomb (CONTRACT 6.10): the server-owned object Demolition is played around. One attacker
// carries it, it is planted in the map's site, and the defenders defuse it. The plant and the
// defuse run on their own - no key and no button: the carrier's and the defuser's job is to stand
// still in the right place, and the HUD draws the progress the server tells it about.

import {
  TEAM, PHASE, TICK_MS, PLANT_MS, DEFUSE_MS, BOMB_TIMER_MS, BOMB_PICKUP_RADIUS, DEFUSE_RADIUS,
  BOMB_BLAST_RADIUS, BOMB_BLAST_DAMAGE,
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
 * Is the point inside the map's site? The site is the map's objective area (6.10): the bomb is
 * planted in it and Stronghold is held in it.
 * @param {any} mapDef @param {number} x @param {number} z
 * @returns {boolean}
 */
export function inSite(mapDef, x, z) {
  const site = mapDef && mapDef.sites && mapDef.sites[0];
  if (!site) return false;
  return x >= site.min[0] && x <= site.max[0] && z >= site.min[1] && z <= site.max[1];
}

/**
 * The round's carrier: the attacker with the lowest id. The bomb is never lost - if there is no
 * attacker to carry it (a side that never loaded), the bomb waits for the first one to appear.
 * @param {import('./match.js').Match} match
 */
export function assignCarrier(match) {
  const bomb = match.bomb;
  let carrier = null;
  for (const p of match.players.values()) {
    if (!p.hasEntity) continue;
    if (p.state.team !== bomb.attackers) continue;
    if (!carrier || p.id < carrier.id) carrier = p;
  }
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

/**
 * The carrier fell: the bomb lies where they fell, for the next attacker to walk over.
 * @param {import('./match.js').Match} match @param {any} victim the MatchPlayer that died
 */
export function dropBomb(match, victim) {
  const bomb = match.bomb;
  if (bomb.state !== BOMB_STATE.CARRIED || bomb.carrierId !== victim.id) return;
  bomb.state = BOMB_STATE.DROPPED;
  bomb.carrierId = 0;
  bomb.plantMs = 0;
  bomb.x = victim.state.x;
  bomb.y = victim.state.y;
  bomb.z = victim.state.z;
  match.emit({ type: 'bombdrop', x: bomb.x, y: bomb.y, z: bomb.z });
}

/**
 * The bomb's step: the pickup, the plant, the defuse and the bomb's own clock. It runs in the
 * match's tick, after the players have stepped.
 * @param {import('./match.js').Match} match
 */
export function stepBomb(match) {
  const bomb = match.bomb;
  if (match.phase !== PHASE.LIVE) return;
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
    if (!p.hasEntity || !p.state.alive) continue;
    if (p.state.team !== bomb.attackers) continue;
    const dx = p.state.x - bomb.x;
    const dz = p.state.z - bomb.z;
    if (dx * dx + dz * dz > BOMB_PICKUP_RADIUS * BOMB_PICKUP_RADIUS) continue;
    if (!taker || p.id < taker.id) taker = p;
  }
  if (!taker) return;
  bomb.state = BOMB_STATE.CARRIED;
  bomb.carrierId = taker.id;
  bomb.plantMs = 0;
  match.emit({ type: 'bombpickup', by: taker.id });
}

/** The plant: it runs while the carrier stands in the site, and it stops when they leave it. */
function plant(match) {
  const bomb = match.bomb;
  const carrier = match.players.get(bomb.carrierId);
  if (!carrier || !carrier.hasEntity || !carrier.state.alive) return;
  if (!inSite(match.mapDef, carrier.state.x, carrier.state.z)) {
    bomb.plantMs = 0;
    return;
  }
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

/** The defuse: it runs while a defender stands at the planted bomb, and it is lost when they die. */
function defuse(match) {
  const bomb = match.bomb;
  let defuser = null;
  for (const p of match.players.values()) {
    if (!p.hasEntity || !p.state.alive) continue;
    if (p.state.team !== bomb.defenders) continue;
    const dx = p.state.x - bomb.x;
    const dz = p.state.z - bomb.z;
    if (dx * dx + dz * dz > DEFUSE_RADIUS * DEFUSE_RADIUS) continue;
    if (!defuser || p.id < defuser.id) defuser = p;
  }
  if (!defuser) {
    bomb.defuseMs = 0;
    bomb.defuseBy = 0;
    return;
  }
  if (bomb.defuseBy !== defuser.id) {
    bomb.defuseBy = defuser.id;
    bomb.defuseMs = 0;
    match.emit({ type: 'bombdefuse', by: defuser.id });
  }
  bomb.defuseMs += TICK_MS;
  if (bomb.defuseMs < DEFUSE_MS) return;
  bomb.state = BOMB_STATE.DEFUSED;
  match.emit({ type: 'bombdefused', by: defuser.id });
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
    applyDamage(match, p, 0, BOMB_BLAST_DAMAGE, 'bomb', 0, bomb.x, bomb.y + 1, bomb.z, bomb.x, bomb.y + 1, bomb.z);
  }
}
