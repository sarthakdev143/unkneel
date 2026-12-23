// Ammo drops (CONTRACT 6.4a): a kill by another player leaves a box where the
// body fell, and the first living player in reach takes reserve for the gun in
// its hands (one magazine, a Graveyard zombie's tiered box aside). Server-owned
// and independent of the mode's own step: the list exists for every mode whose
// kills drop one, and every mode's tick runs it.

import { AMMO_DROP_CAP, AMMO_DROP_LIFE_MS, AMMO_DROP_LIFT, AMMO_DROP_RADIUS, KNIFE_SLOT, PHASE } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { deathDropHeight } from './deathDrop.js';

const RADIUS2 = AMMO_DROP_RADIUS * AMMO_DROP_RADIUS;
/** Body point a pickup is measured from: about the chest, so a player standing on the box is inside it. */
const BODY = 0.9;
/** A box may lift a gun's reserve to this many times its spawn reserve: a player on a full reserve still gets the magazine. */
const RESERVE_CEILING = 2;
/** Modes whose kills leave a box: every mode of 6.4 but Demolition, whose bomb lies where the
 * carrier fell instead, plus Graveyard, whose zombie deaths roll one (6.12). */
const MODES = new Set(['tdm', 'ffa', 'sitehold', 'zombies']);

/** The empty list a match of this mode owns, or null when its kills drop nothing. */
export function ammoDropsFor(modeId) {
  return MODES.has(modeId) ? [] : null;
}

/**
 * The box a death leaves. `match.ammoDrops` must exist (the caller checks the
 * mode). The victim's own position is kept: the state was killed, not moved.
 * `drop` is a Graveyard tier (`{mags, full}` from ZOMBIE_AMMO_DROP_TABLE); a
 * player kill drops the plain one-magazine box. The tier stays server-side:
 * the wire (`ammo`, `ammoDropsInfo`) carries only id/x/y/z.
 * @param {import('./match.js').Match} match @param {any} victim MatchPlayer or zombie actor
 * @param {{mags?:number, full?:boolean}} [drop]
 */
export function dropAmmo(match, victim, drop) {
  const s = victim.state || victim;
  const list = match.ammoDrops;
  if (list.length >= AMMO_DROP_CAP) {
    const old = list.shift();
    match.emit({ type: 'ammoend', id: old.id });
  }
  const box = { id: match.nextAmmoDropId++, x: s.x, y: deathDropHeight(match, s, AMMO_DROP_LIFT), z: s.z, born: match.time, mags: drop?.mags ?? 1, full: !!drop?.full };
  list.push(box);
  match.emit({ type: 'ammo', id: box.id, x: box.x, y: box.y, z: box.z });
}

/**
 * Top the player's held gun up from `box`: one magazine of reserve (a Graveyard
 * tier its `mags`, or the whole way up when `full`), up to twice the gun's spawn
 * reserve. The knife in the hands tops up the primary. Nothing happens only at
 * the ceiling.
 * @returns {boolean} whether the box was used
 */
function takeBox(match, box, player) {
  const s = player.state;
  const slot = s.slot === KNIFE_SLOT ? 0 : s.slot;
  const def = WEAPONS[s.weapons[slot]];
  if (!def) return false;
  const room = def.reserve * RESERVE_CEILING - s.reserve[slot];
  const rounds = Math.min(box.full ? room : def.magSize * (box.mags || 1), room);
  if (rounds <= 0) return false;
  s.reserve[slot] += rounds;
  match.emit({ type: 'ammotake', id: box.id, by: player.id, slot, rounds });
  return true;
}

/** Lowest player id in range that can use the box takes it. One box, one take. */
function collectDrops(match) {
  const list = match.ammoDrops;
  const order = match.order;
  for (let bi = list.length - 1; bi >= 0; bi--) {
    const box = list[bi];
    for (let pi = 0; pi < order.length; pi++) {
      const p = order[pi];
      const s = p.state;
      if (!p.hasEntity || !s.alive) continue;
      const dx = s.x - box.x;
      const dy = s.y + BODY - box.y;
      const dz = s.z - box.z;
      if (dx * dx + dy * dy + dz * dz > RADIUS2) continue;
      if (!takeBox(match, box, p)) continue;
      list.splice(bi, 1);
      break;
    }
  }
}

/**
 * After movement, before the respawn step: pickups, then expiry. Only while LIVE,
 * the post-match countdown leaves the ground as it lies.
 * @param {import('./match.js').Match} match
 */
export function stepAmmoDrops(match) {
  const list = match.ammoDrops;
  if (!list || list.length === 0 || match.phase !== PHASE.LIVE) return;
  collectDrops(match);
  const expiry = match.time - AMMO_DROP_LIFE_MS;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].born > expiry) continue;
    const id = list[i].id;
    list.splice(i, 1);
    match.emit({ type: 'ammoend', id });
  }
}

/** The live boxes as `matchStart` carries them. Read once, never kept. */
export function ammoDropsInfo(match) {
  const list = match.ammoDrops;
  if (!list) return [];
  return list.map((b) => ({ id: b.id, x: b.x, y: b.y, z: b.z }));
}
