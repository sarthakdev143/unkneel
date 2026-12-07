// Gun Game ladder. Not part of the shared sim: the server decides the rung and
// equips it, and the client only displays it and clamps its own slot request.
// No Math.random, no Date.now.

import { KNIFE_SLOT, RELOAD, EQUIP_PHASE, EQUIP_KIND } from './constants.js';
import { MELEE, WEAPONS } from './weapons.js';

/**
 * Rung 1 .. 12. Every gun the game has is a rung, the last one the knife; a kill with it wins.
 * The order is the ladder's: the sidearms (the machine pistol third), then the SMG, the rifles
 * (the marksman rifle among them), the two shotguns, the machine gun, the sniper, and the knife.
 */
export const GUN_GAME_LADDER = Object.freeze(['p9', 'judge', 'mantis', 'vesper', 'kr7', 'warden', 'meridian', 'hammer', 'cinder', 'bulwark', 'longbow', MELEE.id]);
export const GUN_GAME_LENGTH = GUN_GAME_LADDER.length;
/** Reserve on every gun rung, so a life never runs dry. */
export const GUN_GAME_RESERVE = 999;

const RUNG_OF = new Map(GUN_GAME_LADDER.map((id, i) => [id, i + 1]));

/** @param {number} rung 1-based @returns {number} rung clamped onto the ladder */
function clampRung(rung) {
  const n = rung | 0;
  if (n < 1) return 1;
  if (n > GUN_GAME_LENGTH) return GUN_GAME_LENGTH;
  return n;
}

/** @param {number} rung 1-based @returns {string} weapon id on that rung */
export function gunGameWeapon(rung) {
  return GUN_GAME_LADDER[clampRung(rung) - 1];
}

/**
 * @param {string} id weapon id
 * @returns {number} 1-based rung, or 0 when the id is not on the ladder
 */
export function rungOfWeapon(id) {
  return RUNG_OF.get(id) || 0;
}

/** @param {number} rung 1-based @returns {number} the only slot that rung allows */
export function gunGameSlot(rung) {
  return gunGameWeapon(rung) === MELEE.id ? KNIFE_SLOT : 0;
}

/**
 * HUD line for a rung, e.g. "4 / 9 · NEXT: WARDEN-H". The knife rung reads "NEXT: WIN".
 * @param {number} rung 1-based
 */
export function gunGameLine(rung) {
  const n = clampRung(rung);
  const nextId = GUN_GAME_LADDER[n];
  let label = 'WIN';
  if (nextId) {
    const def = nextId === MELEE.id ? MELEE : WEAPONS[nextId];
    label = (def ? def.name : nextId).toUpperCase();
  }
  return `${n} / ${GUN_GAME_LENGTH} · NEXT: ${label}`;
}

/**
 * Put `state` on `rung` immediately: both gun slots (or the knife), full magazines,
 * a deep reserve, no tacticals, no frags, and the new weapon drawing. Health, position and
 * spawn protection are left alone.
 * @param {import('./types.js').PlayerState} state
 * @param {number} rung 1-based
 */
export function equipGunGame(state, rung) {
  const id = gunGameWeapon(rung);
  state.reloadPhase = RELOAD.NONE;
  state.reloadTimer = 0;
  state.reloadEmpty = false;
  state.reloadInserted = false;
  state.adsProgress = 0;
  state.aiming = false;
  state.equipPhase = EQUIP_PHASE.NONE;
  state.equipKind = EQUIP_KIND.NONE;
  state.equipTimer = 0;
  state.cookTimer = 0;
  state.meleeTimer = 0;
  state.meleeBuffer = 0;
  state.cycleTimer = 0;
  state.bloom = 0;
  state.fireCooldown = 0;
  state.fireBuffer = 0;
  state.burstShots = 0;
  state.burstTimer = 0;
  state.nextSlot = -1;
  state.tacticalCount = 0;
  state.lethalCount = 0;
  if (id === MELEE.id) {
    state.slot = KNIFE_SLOT;
    state.switchTimer = MELEE.drawTime;
    return;
  }
  const def = WEAPONS[id];
  state.weapons[0] = id;
  state.weapons[1] = id;
  state.ammo[0] = def.magSize;
  state.ammo[1] = def.magSize;
  state.reserve[0] = GUN_GAME_RESERVE;
  state.reserve[1] = GUN_GAME_RESERVE;
  state.slot = 0;
  state.switchTimer = def.drawTime;
}
