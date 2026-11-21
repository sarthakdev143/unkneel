// The Arsenal Board's pure logic (CONTRACT 9.12; the loadout page, panelLoadout.js): what the bars,
// the finish swatches and the loadout tabs say to this player, the Details numbers, and the arrow
// walk over the board's rows. No DOM: tests/uishell-arsenal-model.test.js runs it under Node.

import { UNLOCKS, LOADOUT_SLOT_LEVELS } from '../../../../shared/progression.js';
import { LOADOUT_SLOT_DEFAULTS, sanitizeLoadout } from '../../../../shared/loadouts.js';
import { WEAPONS } from '../../../../shared/weapons.js';
import { weaponSpecs, equipmentSpecs, slotStates, unlockState } from './model.js';

/** The four bars on the surface (Control and the raw numbers wait behind DETAILS). */
export const ARSENAL_STATS = Object.freeze([
  ['damage', 'Damage'],
  ['range', 'Range'],
  ['fireRate', 'Fire rate'],
  ['mobility', 'Mobility'],
]);

/** The finishes in the strip, in UNLOCKS order (Stock first). */
export const ARSENAL_FINISHES = Object.freeze(UNLOCKS.filter((u) => u.kind === 'camo').map((u) => u.id));

/** A card's one-line subtitle for what has no role: the sidearms and the tacticals. */
export const CARD_NOTES = Object.freeze({
  p9: 'Quick to draw',
  judge: 'Heavy hitter',
  flash: 'Blinds who sees it',
  smoke: 'Blocks sight lines',
});

/** The class as shooters say it, for the narrow cards of a phone ("Sniper rifle" is "Sniper"). */
export const SHORT_CLASS = Object.freeze({
  kr7: 'AR',
  warden: 'BR',
  vesper: 'SMG',
  hammer: 'Shotgun',
  longbow: 'Sniper',
  bulwark: 'LMG',
  p9: 'Pistol',
  judge: 'Revolver',
});

/** The engine-baked picture of a weapon (tools/bake-arsenal.mjs), a path under the public folder. @param {string} id */
export function arsenalArt(id) {
  return `art/arsenal/${id}.webp`;
}
/** The engine-baked swatch of a finish. @param {string} id */
export function finishArt(id) {
  return `art/arsenal/finish-${id}.webp`;
}

/**
 * The four bars of a weapon, against `base` (the one equipped in its slot) when it is another:
 * `fill` the part both share, `gain` (green) what it adds, `loss` (red) what it gives up. 0..1.
 * @param {{ui: Record<string, number>}} def @param {{ui: Record<string, number>}|null} [base]
 * @returns {Array<{key: string, label: string, fill: number, gain: number, loss: number}>}
 */
export function statBars(def, base) {
  return ARSENAL_STATS.map(([key, label]) => {
    const v = def.ui[key] / 100;
    const b = base && base !== def ? base.ui[key] / 100 : v;
    return { key, label, fill: Math.min(v, b), gain: Math.max(0, v - b), loss: Math.max(0, b - v) };
  });
}

/** Where a weapon fights, from its range bar. @param {{ui: {range: number}}} def */
export function rangeBand(def) {
  const r = def.ui.range;
  return r <= 45 ? 'Close range' : r <= 75 ? 'Mid range' : 'Long range';
}

const sentence = (caps) => caps.charAt(0) + caps.slice(1).toLowerCase();

/** "Sniper rifle · Long range" (a tactical: "Tactical"). @param {any} def a WeaponDef or EquipmentDef */
export function classLine(def) {
  if (!def.ui) return 'Tactical';
  return `${sentence(def.classLabel)} · ${rangeBand(def)}`;
}

/**
 * The raw numbers DETAILS shows in place of the bars. A weapon's damage is "Damage per hit" (the
 * bar is already called Damage); its recoil a word, not a 0..100.
 * @param {any} def a WeaponDef or EquipmentDef @returns {Array<[string, string]>}
 */
export function detailRows(def) {
  if (!def.ui) return equipmentSpecs(def);
  const rows = weaponSpecs(def).map(([label, value]) => [label === 'Damage' ? 'Damage per hit' : label, value]);
  const c = def.ui.control;
  rows.push(['Recoil', c >= 70 ? 'Low' : c >= 50 ? 'Moderate' : 'Heavy']);
  return rows;
}

/**
 * What a finish swatch shows and does for this player. The server lets a profile wear what its level
 * has unlocked (one finish for every weapon, `equipped.camo`), an account's or a guest's alike (it
 * keeps both rows and their XP). A guest with no row yet (`held`: it has earned nothing, I1) owns only
 * what it wears, so the rest is not wearable until its first match.
 * @param {{id: string, name: string, level: number}} unlock a camo
 * @param {any} profile @param {{google?: string}|null} config
 * @returns {{id: string, name: string, state: 'equipped'|'owned'|'held'|'locked', wearable: boolean, mark: ''|'check'|'lock'|'account', tag: string, note: string}}
 *   mark: the glyph on the swatch; tag: the word under it; note: what a press on it says
 */
export function finishView(unlock, profile, config) {
  let state = unlockState(unlock.id, profile);
  // Before the server answers, Stock is what everybody wears.
  if (!profile && unlock.level <= 1) state = 'equipped';
  const base = { id: unlock.id, name: unlock.name, state };
  if (state === 'equipped') return { ...base, wearable: true, mark: 'check', tag: '', note: '' };
  if (state === 'owned') return { ...base, wearable: true, mark: '', tag: '', note: '' };
  // A guest with no row yet (I1) owns only what it wears: the rest waits for its first match.
  if (state === 'held') return { ...base, wearable: false, mark: 'lock', tag: '', note: 'Play a match to wear it' };
  return { ...base, wearable: false, mark: 'lock', tag: String(unlock.level), note: `Unlocks at level ${unlock.level}` };
}

/** The strip's one quiet line: for a guest, where Google sign-in is set up, what signing in adds; else ''. */
export function finishCaption(profile, config) {
  if (profile && profile.kind === 'account') return '';
  return config && typeof config.google === 'string' && config.google !== '' ? 'Sign in to keep your progress on any device' : '';
}

/**
 * A loadout tab: its state, the kit it holds (the one in use for the selected tab; a saved one, else
 * the slot's default; a shut tab shows its default's picture, something to level toward), its name,
 * the word under it and what a press on a shut one says. A tab is named by its number and its
 * primary ("1 · Longbow .338"), never by a role: equipping the Longbow on tab 1 once renamed it RECON
 * beside the shut RECON of tab 3. A shut tab names no gun ("Locked", "Level 15"), so it never repeats
 * the name of an open one; two open tabs with one primary still differ by their numbers.
 * @param {number} i @param {{profile: any, config: any, inUse: any, selected: number}} s
 * @returns {{state: 'open'|'locked', loadout: import('../../../../shared/types.js').Loadout, primary: string, name: string, label: string, tag: string, note: string}}
 */
export function tabView(i, { profile, config, inUse, selected }) {
  const state = slotStates(profile, config)[i].state;
  const saved = profile && Array.isArray(profile.loadouts) && profile.loadouts[i] ? sanitizeLoadout(profile.loadouts[i]) : null;
  const loadout = state !== 'open' ? { ...LOADOUT_SLOT_DEFAULTS[i] } : i === selected ? sanitizeLoadout(inUse) : saved || { ...LOADOUT_SLOT_DEFAULTS[i] };
  const name = state === 'open' ? WEAPONS[loadout.primary]?.name || '' : 'Locked';
  const out = { state, loadout, primary: loadout.primary, name, label: `${i + 1} · ${name}`, tag: '', note: '' };
  if (state === 'locked') return { ...out, tag: `Level ${LOADOUT_SLOT_LEVELS[i]}`, note: `Unlocks at level ${LOADOUT_SLOT_LEVELS[i]}` };
  return out;
}

/**
 * A stand-in box for a control with no layout (a test's DOM): its row, and its column spread
 * proportionally across a 1000-wide row, so rows of unequal length still line up.
 * @param {number} row @param {number} col @param {number} cols
 */
export function logicalRect(row, col, cols) {
  const w = 1000 / cols;
  return { x: col * w + w * 0.05, y: row * 100, w: w * 0.9, h: 80 };
}

const TIE = 0.5;

/**
 * The arrow walk over the board: Left / Right stay in the row (the controls that share its height)
 * and stop at its ends; Up / Down go to the nearest row above or below, to the control nearest in x.
 * Ties go to the earlier control.
 * @param {Array<{x: number, y: number, w: number, h: number}|null>} rects
 * @param {number} from @param {'up'|'down'|'left'|'right'} dir
 * @returns {number} the index to go to, or -1
 */
export function spatialNext(rects, from, dir) {
  const f = rects[from];
  if (!f) return -1;
  const fx = f.x + f.w / 2;
  const fy = f.y + f.h / 2;
  const across = dir === 'left' || dir === 'right';
  /** @type {Array<{i: number, gap: number, off: number}>} */
  const found = [];
  rects.forEach((r, i) => {
    if (i === from || !r || (r.w <= 0 && r.h <= 0)) return;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const overlap = Math.min(f.y + f.h, r.y + r.h) - Math.max(f.y, r.y);
    const sameRow = overlap > Math.min(f.h, r.h) * 0.5;
    if (across) {
      if (!sameRow) return;
      const gap = dir === 'right' ? cx - fx : fx - cx;
      if (gap > TIE) found.push({ i, gap, off: Math.abs(cy - fy) });
      return;
    }
    if (sameRow) return;
    const gap = dir === 'down' ? r.y - (f.y + f.h) : f.y - (r.y + r.h);
    const centreGap = dir === 'down' ? cy - fy : fy - cy;
    if (centreGap > TIE) found.push({ i, gap, off: Math.abs(cx - fx) });
  });
  if (found.length === 0) return -1;
  if (across) return found.reduce((a, b) => (b.gap < a.gap - TIE ? b : a)).i;
  // The nearest row first (its controls may not share one top edge), then the nearest in x.
  const nearest = Math.min(...found.map((c) => c.gap));
  const slack = Math.max(8, Math.min(f.h, 80) * 0.5);
  return found.filter((c) => c.gap <= nearest + slack).reduce((a, b) => (b.off < a.off - TIE ? b : a)).i;
}
