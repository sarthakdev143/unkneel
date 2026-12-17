// Loadout presets and validation. A loadout is primary + secondary + tactical;
// the lethal slot is always the frag grenade and the knife is always carried.

import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS } from './weapons.js';

/** @typedef {import('./types.js').Loadout} Loadout */
/** @typedef {import('./types.js').LoadoutPreset} LoadoutPreset */

/** @type {ReadonlyArray<LoadoutPreset>} */
export const LOADOUT_PRESETS = Object.freeze(
  /** @type {LoadoutPreset[]} */ ([
    { id: 'assault', name: 'Assault', desc: 'Balanced rifleman for any lane.', loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' } },
    { id: 'cqb', name: 'CQB', desc: 'Fast and loud, built for interiors.', loadout: { primary: 'vesper', secondary: 'p9', tactical: 'flash' } },
    { id: 'breacher', name: 'Breacher', desc: 'Opens rooms and closes arguments.', loadout: { primary: 'hammer', secondary: 'judge', tactical: 'flash' } },
    { id: 'marksman', name: 'Marksman', desc: 'Holds long sight lines from cover.', loadout: { primary: 'warden', secondary: 'p9', tactical: 'smoke' } },
    { id: 'recon', name: 'Recon', desc: 'One round at a time, from far away.', loadout: { primary: 'longbow', secondary: 'judge', tactical: 'smoke' } },
    { id: 'precision', name: 'Precision', desc: 'Semi-automatic reach: a head shot at any distance.', loadout: { primary: 'meridian', secondary: 'p9', tactical: 'flash' } },
    { id: 'sweeper', name: 'Sweeper', desc: 'Twelve gauge that keeps firing: one shell a pull, the next right behind it.', loadout: { primary: 'cinder', secondary: 'judge', tactical: 'flash' } },
    { id: 'support', name: 'Support', desc: 'Sustained fire to pin a lane down.', loadout: { primary: 'bulwark', secondary: 'p9', tactical: 'smoke' } },
  ]).map((p) => Object.freeze({ ...p, loadout: Object.freeze(p.loadout) })),
);

/** @type {Readonly<Loadout>} */
export const DEFAULT_LOADOUT = LOADOUT_PRESETS[0].loadout;

/**
 * What each loadout slot holds before it is changed (the Arsenal Board, CONTRACT 9.12): slot 1
 * Assault, slot 2 CQB, slot 3 Recon, so each slot shows something different the moment it opens.
 * @type {ReadonlyArray<Readonly<Loadout>>}
 */
export const LOADOUT_SLOT_DEFAULTS = Object.freeze(['assault', 'cqb', 'recon'].map((id) => LOADOUT_PRESETS.find((p) => p.id === id).loadout));

/**
 * The role a primary is for: the name of the preset built on it ("Recon" for the Longbow). The
 * Arsenal Board's card subtitle and the name of a loadout slot. '' for anything else.
 * @param {any} id @returns {string}
 */
export function primaryRole(id) {
  if (typeof id !== 'string' || !PRIMARY_IDS.includes(/** @type {import('./types.js').WeaponId} */ (id))) return '';
  return LOADOUT_PRESETS.find((p) => p.loadout.primary === id)?.name || '';
}

/**
 * @param {any} l
 * @returns {{ok: boolean, errors: string[]}} errors name the offending field
 */
export function validateLoadout(l) {
  const errors = [];
  if (!l || typeof l !== 'object') return { ok: false, errors: ['loadout: not an object'] };
  if (!PRIMARY_IDS.includes(l.primary)) errors.push('primary: unknown or not a primary weapon');
  if (!SECONDARY_IDS.includes(l.secondary)) errors.push('secondary: unknown or not a secondary weapon');
  if (!TACTICAL_IDS.includes(l.tactical)) errors.push('tactical: must be flash or smoke');
  return { ok: errors.length === 0, errors };
}

/**
 * Always returns a valid, fresh Loadout: every invalid field falls back to the
 * default. Use on anything read from localStorage or received from a client.
 * @param {any} l @returns {Loadout}
 */
export function sanitizeLoadout(l) {
  const src = l && typeof l === 'object' ? l : {};
  return {
    primary: PRIMARY_IDS.includes(src.primary) ? src.primary : DEFAULT_LOADOUT.primary,
    secondary: SECONDARY_IDS.includes(src.secondary) ? src.secondary : DEFAULT_LOADOUT.secondary,
    tactical: TACTICAL_IDS.includes(src.tactical) ? src.tactical : DEFAULT_LOADOUT.tactical,
  };
}

/** @param {Loadout} a @param {Loadout} b */
export function loadoutsEqual(a, b) {
  return !!a && !!b && a.primary === b.primary && a.secondary === b.secondary && a.tactical === b.tactical;
}

/** @param {Loadout} l @returns {LoadoutPreset|null} the preset that exactly matches, if any */
export function matchPreset(l) {
  return LOADOUT_PRESETS.find((p) => loadoutsEqual(p.loadout, l)) || null;
}

/** @param {string} id @returns {LoadoutPreset|null} */
export function getPreset(id) {
  return LOADOUT_PRESETS.find((p) => p.id === id) || null;
}

/** Short label such as "KR-7 / P9" for lobby rows. @param {Loadout} l */
export function loadoutLabel(l) {
  const s = sanitizeLoadout(l);
  return `${WEAPONS[s.primary].name} / ${WEAPONS[s.secondary].name}`;
}

/**
 * Deterministic loadout for a bot (spread across presets by player id).
 * @param {number} playerId @returns {Loadout}
 */
export function botLoadout(playerId) {
  // The stride is one past the count, so it is coprime with it whatever the count is: the bots
  // spread over every preset instead of all drawing the same one.
  const n = LOADOUT_PRESETS.length;
  const p = LOADOUT_PRESETS[(playerId * (n + 1) + 3) % n];
  return { ...p.loadout };
}
