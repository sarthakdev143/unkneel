// The Arsenal Board's pure logic (CONTRACT 9.12; the loadout page, panelLoadout.js): what the bars
// and the real numbers beside them, the finish swatches and the loadout tabs say to this player, the
// Details numbers, and the arrow walk over the board's rows. No DOM:
// tests/uishell-arsenal-model.test.js runs it under Node.

import { UNLOCKS, LOADOUT_SLOT_LEVELS } from '../../../../shared/progression.js';
import { LOADOUT_SLOT_DEFAULTS, sanitizeLoadout } from '../../../../shared/loadouts.js';
import { WEAPONS } from '../../../../shared/weapons.js';
import { computeDamage } from '../../../../shared/ballistics.js';
import { ZONE } from '../../../../shared/constants.js';
import { weaponSpecs, equipmentSpecs, slotStates, unlockState } from './model.js';

/** The four bars on the surface, each with its real number (Control and the rest wait behind DETAILS). */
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
  mantis: 'Rapid fire',
  flash: 'Blinds who sees it',
  smoke: 'Blocks sight lines',
});

/** The class as shooters say it, for the narrow cards of a phone ("Sniper rifle" is "Sniper"). */
export const SHORT_CLASS = Object.freeze({
  kr7: 'AR',
  warden: 'BR',
  vesper: 'SMG',
  hammer: 'Shotgun',
  cinder: 'Shotgun',
  longbow: 'Sniper',
  meridian: 'DMR',
  bulwark: 'LMG',
  p9: 'Pistol',
  judge: 'Revolver',
  mantis: 'Machine pistol',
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

const MINUS = '−';
/** "+25 m", "−675 RPM", '' for no difference. */
const signed = (n, unit) => (n > 0 ? `+${n}${unit}` : n < 0 ? `${MINUS}${-n}${unit}` : '');

/**
 * What one hit (one pellet) deals at close range, to the body and to the head, rounded as the server
 * rounds a shot (shared/ballistics.js computeDamage; it falls off past rangeNear, DETAILS' Falloff).
 * @param {import('../../../../shared/types.js').WeaponDef} def
 */
export function hitDamage(def) {
  return { body: Math.round(computeDamage(def, 0, ZONE.TORSO, 1)), head: Math.round(computeDamage(def, 0, ZONE.HEAD, 1)) };
}
const pct = (def) => Math.round(def.mobility * 100);

/**
 * The real number beside each bar, from the shared weapon data, and its difference against the gun in
 * the slot (in its own unit). Damage per pellet is no comparison with damage per bullet: a shotgun
 * against a rifle carries no damage difference (the bar's colours still say it).
 * @type {Record<string, {text: (def: any) => string, value: (def: any) => number, unit: string, comparable?: (a: any, b: any) => boolean}>}
 */
const NUMBERS = {
  // "Body 30 · Head 45"; the shotgun "17 × 8 pellets" (per pellet × pellets).
  damage: {
    text: (def) => {
      const { body, head } = hitDamage(def);
      return def.pellets > 1 ? `${body} × ${def.pellets} pellets` : `Body ${body} · Head ${head}`;
    },
    value: (def) => hitDamage(def).body,
    unit: '',
    comparable: (a, b) => a.pellets === b.pellets,
  },
  // How far before the damage falls off.
  range: { text: (def) => `${def.rangeNear} m`, value: (def) => def.rangeNear, unit: ' m' },
  fireRate: { text: (def) => `${def.rpm} RPM`, value: (def) => def.rpm, unit: ' RPM' },
  // Move speed, a share of the base speed (MOVE.WALK_SPEED x mobility).
  mobility: { text: (def) => `${pct(def)}%`, value: pct, unit: '%' },
};

/**
 * The four numbers, in the bars' order: `text` the value, `delta` the difference against `base`
 * (the gun in that slot) when it is another, `sign` 'gain' | 'loss' | ''.
 * @param {any} def a WeaponDef @param {any} [base]
 * @returns {Array<{key: string, text: string, delta: string, sign: ''|'gain'|'loss'}>}
 */
export function statNumbers(def, base) {
  return ARSENAL_STATS.map(([key]) => {
    const n = NUMBERS[key];
    const text = n.text(def);
    if (!base || base === def || (n.comparable && !n.comparable(def, base))) return { key, text, delta: '', sign: /** @type {''} */ ('') };
    const diff = n.value(def) - n.value(base);
    return { key, text, delta: signed(diff, n.unit), sign: diff > 0 ? 'gain' : diff < 0 ? 'loss' : '' };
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
 * What DETAILS shows in place of the bars: what the bars' numbers do not say (the rate of fire, the
 * damage per hit, where it falls off and the move speed are beside the bars). Falloff: the damage of a
 * hit far away and the distance it has fallen to it by; the recoil a word, not a 0..100.
 * @param {any} def a WeaponDef or EquipmentDef @returns {Array<[string, string]>}
 */
export function detailRows(def) {
  if (!def.ui) return equipmentSpecs(def);
  const specs = Object.fromEntries(weaponSpecs(def));
  const c = def.ui.control;
  return [
    ['Magazine', specs.Magazine],
    ['Falloff', `${def.dmgNear} → ${def.dmgFar} by ${def.rangeFar} m`],
    ['Aim time', specs['Aim time']],
    ['Reload', specs.Reload],
    ['Recoil', c >= 70 ? 'Low' : c >= 50 ? 'Moderate' : 'Heavy'],
  ];
}

export const RECOIL_CHART = Object.freeze({ width: 76, height: 64 });

/**
 * The nominal aim walk of one trigger pull, from the shared recoil record: each shot adds its
 * vertical climb (shared/ballistics.js recoilKick, minus its seeded jitter) and its patterned
 * horizontal bias, so the points are where the aim has walked after 1, 2, … shots.
 * Positive x is left (positive yaw), positive y is up (positive pitch), in radians.
 * @param {import('../../../../shared/types.js').WeaponDef|import('../../../../shared/types.js').EquipmentDef|null} def
 * @returns {Array<{x: number, y: number}>} a burst for automatic guns, one kick for single fire, empty for gear
 */
export function recoilTrace(def) {
  if (!def || !('recoil' in def)) return [];
  const r = def.recoil;
  const n = Math.min(def.fireMode === 'auto' ? 16 : 1, def.magSize);
  const out = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < n; i++) {
    y += r.vertical * r.climb[Math.min(i, r.climb.length - 1)];
    x += r.horizontal * r.pattern[i % r.pattern.length] * 1.4;
    out.push({ x, y });
  }
  return out;
}

/**
 * The trace as chart points for a w×h box: the origin first, then one point a shot, at one
 * uniform scale about the original aim (bottom centre). Screen x is mirrored (positive yaw
 * is left) and screen y inverted (climb is up).
 * @param {Parameters<typeof recoilTrace>[0]} def
 * @returns {Array<{x: number, y: number}>}
 */
export function recoilChartPoints(def) {
  const trace = recoilTrace(def);
  if (!trace.length) return [];
  const { width, height } = RECOIL_CHART;
  const raw = [{ x: 0, y: 0 }, ...trace];
  const maxDrift = Math.max(...trace.map((p) => Math.abs(p.x)));
  const rise = trace.at(-1).y;
  const scale = Math.min((width / 2 - 5) / maxDrift, (height - 10) / rise);
  if (!Number.isFinite(scale)) return [];
  return raw.map((p) => ({ x: width / 2 - p.x * scale, y: height - 5 - p.y * scale }));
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
