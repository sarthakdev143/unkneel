// The match report's counters (CONTRACT 6.3 step 3, ResultRow; PROTOCOL 16): per player, the time
// alive in the live phase and, per weapon (a CAUSE_IDS id: a gun, the knife, the frag), its kills,
// shots, hits, headshot kills and damage. Damage dealt and taken themselves are counted in
// combat.js applyDamage. Every counter moves on an event (a spawn, a death, a shot, a hit, a kill):
// nothing here runs every tick, and a weapon's tally is made once, the first time it is used.

import { PHASE } from '../shared/constants.js';

/**
 * @typedef {Object} WeaponTally
 * @property {number} kills
 * @property {number} shots
 * @property {number} hits
 * @property {number} headshots
 * @property {number} damage
 */

/**
 * `p`'s tally for weapon `id`, made the first time.
 * @param {any} p MatchPlayer @param {string} id a CAUSE_IDS id @returns {WeaponTally}
 */
export function weaponTally(p, id) {
  let w = p.weapons[id];
  if (!w) {
    w = { kills: 0, shots: 0, hits: 0, headshots: 0, damage: 0 };
    p.weapons[id] = w;
  }
  return w;
}

/** A life begins (a spawn): its live-phase time is counted from now, or from the round going live. */
export function startLife(match, p) {
  p.lifeFrom = match.time;
}

/** The live-phase ms of the life running now (0 outside the live phase or without a body). */
function currentLife(match, p) {
  if (!p.hasEntity || !p.state.alive || match.phase !== PHASE.LIVE) return 0;
  return Math.max(0, match.time - Math.max(p.lifeFrom, match.liveStartedAt));
}

/** A life ends (a death): its live-phase time is banked. Call before the state is killed. */
export function endLife(match, p) {
  p.aliveMs += currentLife(match, p);
}

/** Live-phase ms `p` was alive this match, the life running now included. */
export function aliveMsOf(match, p) {
  return p.aliveMs + currentLife(match, p);
}

/**
 * The weapons `p` used, as ResultRow.weapons: most kills first, then the most damage, the most
 * shots, then by id (a stable order on every client).
 * @param {any} p MatchPlayer @returns {import('../shared/types.js').WeaponStat[]}
 */
export function weaponRows(p) {
  const out = [];
  for (const id of Object.keys(p.weapons)) {
    const w = p.weapons[id];
    if (w.kills + w.shots + w.hits + w.damage <= 0) continue;
    out.push({ id, kills: w.kills, shots: w.shots, hits: w.hits, headshots: w.headshots, damage: w.damage });
  }
  out.sort((a, b) => b.kills - a.kills || b.damage - a.damage || b.shots - a.shots || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}
