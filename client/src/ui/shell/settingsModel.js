// Settings and Controls v3, "a gentle flow" (CONTRACT 9.12): what each page shows and in what
// order, with no DOM and no ctx (tests/uishell-settings-v3). Settings opens on six categories, like
// the Pause; a category opens on one or two essentials, and the rest wait behind "More options".
// Controls opens on the eight keys most people need, then one category of at most six rows at a
// time, plus hold or toggle.

import { HUD_SIZES } from '../../../../shared/hudSize.js';
import { CROSSHAIR_STYLES, CROSSHAIR_COLORS } from '../../../../shared/crosshair.js';
import { SETTING_NOTES } from './copy.js';
import { MENU_FLYOVER_MAPS } from './livingPlate.js';

/**
 * The map whose still and flyover the page stands on: in a match none (the match itself shows);
 * over the lobby the room's map; over the menu the map the menu is flying this visit (the index it
 * stored, livingPlate.menuFlyover).
 * @param {{state: string, roomMap?: string|null, stored?: string|null}} at
 * @returns {string|null}
 */
export function groundMap(at) {
  if (at.state === 'preround' || at.state === 'live') return null;
  if (at.state === 'lobby' && at.roomMap) return at.roomMap;
  const i = at.stored === null || at.stored === undefined || at.stored === '' ? 0 : Number(at.stored);
  return MENU_FLYOVER_MAPS[Number.isInteger(i) && i >= 0 ? i % MENU_FLYOVER_MAPS.length : 0];
}

const percent = (n) => `${Math.round(n * 100)}%`;
const px = (n) => `${Math.round(n)} px`;
const title = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const OFF_ON = Object.freeze([{ value: false, label: 'Off' }, { value: true, label: 'On' }]);
const opts = (list) => Object.freeze(list.map((v) => ({ value: v, label: title(v) })));

/** The colour presets, in the order the swatches stand. */
export const COLOR_PRESETS = Object.freeze(Object.keys(CROSSHAIR_COLORS));
/** The crosshair styles in the order their tiles stand: Auto and five figures, then four behind "+4". */
export const STYLE_ORDER = Object.freeze(['auto', 'dot', 'plus', 'plusdot', 'circledot', 'chevron', 't', 'x', 'circle', 'brackets']);
/** How many style tiles show before the "+4" door (Auto included). */
export const STYLES_SHOWN = 6;
/** Style names for screen readers and titles. */
export const STYLE_NAMES = Object.freeze({
  auto: 'Auto', dot: 'Dot', plus: 'Plus', plusdot: 'Plus and dot', t: 'T', x: 'X', circle: 'Circle', circledot: 'Circle and dot', chevron: 'Chevron', brackets: 'Brackets',
});
if (STYLE_ORDER.length !== CROSSHAIR_STYLES.length) throw new Error('settingsModel: a crosshair style has no tile');

/**
 * The sounds Sound check plays, heard exactly as in a match (flat, through their bus). `then`: what
 * a match plays with it, [sound id, seconds later]: the kill's tone follows its body by audio's
 * CONFIRM_DELAY (copied: the shell reaches audio only through ctx; tests/audio-samples checks it).
 */
export const SOUND_CHECK = Object.freeze([
  { label: 'Hit', id: 'hit:marker' },
  { label: 'Headshot', id: 'hit:head' },
  { label: 'Kill', id: 'hit:kill', then: Object.freeze([Object.freeze(['hit:confirm', 0.025])]) },
  { label: 'Medal', id: 'sting:medal_big' },
  { label: 'Match start', id: 'sting:match_start' },
  { label: 'Victory', id: 'sting:victory' },
  { label: 'Defeat', id: 'sting:defeat' },
]);

const slider = (label, min, max, step, format, extra = {}) => ({ label, kind: 'slider', min, max, step, format, ...extra });
const choice = (label, options, extra = {}) => ({ label, kind: 'choice', options, ...extra });

/**
 * Every row of the Settings page, by setting key. `kind`: slider, choice (Off / On included), style
 * (tiles), color (swatches), code (copy and paste) or action (Sound check: plays, sets nothing).
 * `device`: shown only where that device is present; `parent`: shown only while that switch is on.
 */
export const SETTING_ROWS = Object.freeze({
  quality: choice('Quality', opts(['auto', 'low', 'medium', 'high', 'ultra'])),
  fov: slider('Field of view', 70, 110, 1, (n) => `${Math.round(n)}°`),
  volMaster: slider('Master volume', 0, 1, 0.01, percent),
  volEffects: slider('Effects', 0, 1, 0.01, percent),
  volAmbience: slider('Ambience', 0, 1, 0.01, percent),
  volMusic: slider('Music', 0, 1, 0.01, percent),
  volUi: slider('Interface', 0, 1, 0.01, percent),
  muted: choice('Mute all sound', OFF_ON),
  soundCheck: { label: 'Sound check', kind: 'action' },
  sensitivity: slider('Mouse sensitivity', 0.1, 10, 0.05, (n) => n.toFixed(2)),
  adsSensitivity: slider('Aim sensitivity', 0.2, 2, 0.05, (n) => `${n.toFixed(2)}x`),
  invertY: choice('Invert vertical look', OFF_ON),
  touchSensitivity: slider('Touch sensitivity', 0.2, 4, 0.1, (n) => `${n.toFixed(1)}x`, { device: 'touch' }),
  touchButtonOpacity: slider('Touch button opacity', 0.2, 1, 0.05, percent, { device: 'touch' }),
  touchButtonSize: slider('Touch button size', 48, 88, 2, px, { device: 'touch' }),
  gamepadSensitivity: slider('Gamepad sensitivity', 0.2, 4, 0.1, (n) => `${n.toFixed(1)}x`, { device: 'gamepad' }),
  crosshairStyle: { label: 'Style', kind: 'style' },
  crosshairColor: { label: 'Colour', kind: 'color' },
  crosshairSize: slider('Size', 1, 20, 1, px),
  crosshairThickness: slider('Thickness', 1, 6, 1, px),
  crosshairGap: slider('Gap', 0, 20, 1, px),
  crosshairDynamic: choice('Dynamic gap', OFF_ON),
  crosshairOpacity: slider('Opacity', 0.1, 1, 0.05, percent),
  crosshairOutline: choice('Outline', OFF_ON),
  crosshairOutlineOpacity: slider('Outline opacity', 0, 1, 0.05, percent, { parent: 'crosshairOutline' }),
  crosshairDot: choice('Centre dot', OFF_ON),
  crosshairDotSize: slider('Dot size', 1, 8, 1, px, { parent: 'crosshairDot' }),
  crosshairHitColor: { label: 'Hit marker colour', kind: 'color' },
  crosshairCode: { label: 'Crosshair code', kind: 'code' },
  hudSize: choice('HUD size', opts(HUD_SIZES)),
  showFps: choice('Frame rate counter', OFF_ON),
  showPing: choice('Latency read-out', OFF_ON),
  scopeSurround: slider('Scope surround', 0, 0.8, 0.05, percent),
  enemyHighlight: choice('Enemy highlight', opts(['off', 'subtle', 'strong'])),
  enemyColor: choice('Highlight colour', opts(['red', 'yellow', 'magenta'])),
});

/** The six categories: id, name, the essentials it opens on, and what waits behind More options. */
export const SETTINGS_CATEGORIES = Object.freeze([
  { id: 'graphics', label: 'Graphics', essentials: ['quality'], more: ['fov'] },
  { id: 'sound', label: 'Sound', essentials: ['volMaster'], more: ['volEffects', 'volAmbience', 'volMusic', 'volUi', 'muted', 'soundCheck'] },
  { id: 'mouse', label: 'Mouse & Aim', essentials: ['sensitivity'], more: ['adsSensitivity', 'invertY', 'touchSensitivity', 'touchButtonOpacity', 'touchButtonSize', 'gamepadSensitivity'] },
  {
    id: 'crosshair',
    label: 'Crosshair',
    essentials: ['crosshairStyle', 'crosshairColor'],
    more: ['crosshairSize', 'crosshairThickness', 'crosshairGap', 'crosshairDynamic', 'crosshairOpacity', 'crosshairOutline', 'crosshairOutlineOpacity', 'crosshairDot', 'crosshairDotSize', 'crosshairHitColor', 'crosshairCode'],
  },
  { id: 'hud', label: 'HUD', essentials: ['hudSize'], more: ['showFps', 'showPing', 'scopeSurround'] },
  { id: 'access', label: 'Accessibility', essentials: ['enemyHighlight', 'enemyColor'], more: [] },
].map((c) => Object.freeze(c)));

/** Hold or toggle, on the Controls page (they change how keys behave, not where the view turns). */
export const HOLD_ROWS = Object.freeze([
  { key: 'adsToggle', label: 'Aim', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Toggle' }] },
  { key: 'crouchToggle', label: 'Crouch', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Toggle' }] },
  { key: 'leanToggle', label: 'Lean', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Toggle' }] },
  { key: 'sprintToggle', label: 'Sprint', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Tap' }] },
].map((r) => Object.freeze({ ...r, kind: 'choice' })));
const HOLD_BY_KEY = Object.freeze(Object.fromEntries(HOLD_ROWS.map((r) => [r.key, r])));

/** A row definition by key (Settings rows and the hold rows). */
export const rowDef = (key) => SETTING_ROWS[key] || HOLD_BY_KEY[key] || null;

/**
 * The rows a category shows now, in order: its essentials, then (More options open) the rest,
 * minus the rows of a device that is not present and the sub-rows whose switch is off.
 * @param {string} catId
 * @param {{more: boolean, devices: {touch: boolean, gamepad: boolean}, get: (key: string) => any}} state
 * @returns {Array<{key: string, sub: boolean}>}
 */
export function visibleRows(catId, state) {
  const cat = SETTINGS_CATEGORIES.find((c) => c.id === catId);
  if (!cat) return [];
  const keys = state.more ? [...cat.essentials, ...cat.more] : cat.essentials;
  const out = [];
  for (const key of keys) {
    const row = SETTING_ROWS[key];
    if (row.device && !state.devices?.[row.device]) continue;
    if (row.parent && !state.get(row.parent)) continue;
    out.push({ key, sub: !!row.parent });
  }
  return out;
}

/** The note on the More options line of a category, '' for none: Mouse & Aim says where the device rows are. */
export function moreNote(catId, devices) {
  if (catId !== 'mouse') return '';
  const touch = !!devices?.touch;
  const gamepad = !!devices?.gamepad;
  if (!touch && !gamepad) return 'Touch and gamepad rows appear once you use one.';
  if (!touch) return 'Touch rows appear on a touch screen.';
  if (!gamepad) return 'Gamepad rows appear once a gamepad is connected.';
  return '';
}

/** The one explanation line under a selected row. Colour names its colour; Sprint its mode. */
export function rowNote(key, get) {
  if (key === 'crosshairColor' || key === 'crosshairHitColor') {
    const v = get(key);
    const name = typeof v === 'string' && COLOR_PRESETS.includes(v) ? title(v) : typeof v === 'string' && v.startsWith('#') ? `Custom ${v}` : '';
    return name ? `${name}. ${SETTING_NOTES[key]}` : SETTING_NOTES[key];
  }
  if (key === 'sprintToggle') return get(key) === false ? SPRINT_HOLD : SETTING_NOTES.sprintToggle;
  return SETTING_NOTES[key] || '';
}
const SPRINT_HOLD = 'Hold: sprint while the key is down. Double-tap for tactical.';

const round6 = (n) => Math.round(n * 1e6) / 1e6;

/** The list a choice-like row moves through. */
function listOf(row) {
  if (row.kind === 'style') return STYLE_ORDER.map((v) => ({ value: v }));
  if (row.kind === 'color') return COLOR_PRESETS.map((v) => ({ value: v }));
  return row.options || [];
}

/**
 * Left / Right: one step, stopping at the ends. A slider moves by its step; a choice, the style
 * tiles and the colour presets move to the next one. A custom colour steps back onto the presets.
 * @param {object} row a SETTING_ROWS / HOLD_ROWS entry
 * @param {any} value the current value
 * @param {1|-1} dir
 */
export function stepValue(row, value, dir) {
  if (row.kind === 'slider') {
    const n = Number(value);
    const base = Number.isFinite(n) ? n : row.min;
    const next = round6(Math.round((base + dir * row.step - row.min) / row.step) * row.step + row.min);
    return Math.min(row.max, Math.max(row.min, next));
  }
  const list = listOf(row);
  if (list.length === 0) return value;
  const at = list.findIndex((o) => o.value === value);
  if (at < 0) return list[dir > 0 ? 0 : list.length - 1].value;
  return list[Math.min(list.length - 1, Math.max(0, at + dir))].value;
}

/** Enter (pad A) on a choice: the next option, round from the last to the first. */
export function cycleValue(row, value) {
  const list = listOf(row);
  if (list.length === 0) return value;
  const at = list.findIndex((o) => o.value === value);
  return list[(at + 1) % list.length].value;
}

/** Where a slider's handle stands, 0..1. */
export function sliderFraction(row, value) {
  const n = Number(value);
  if (!Number.isFinite(n) || row.max === row.min) return 0;
  return Math.min(1, Math.max(0, (n - row.min) / (row.max - row.min)));
}

/** A value as the row shows it. */
export function formatValue(row, value) {
  if (row.kind === 'slider') return row.format(Number.isFinite(Number(value)) ? Number(value) : row.min);
  const o = (row.options || []).find((x) => x.value === value);
  return o ? o.label : '';
}

// ------------------------------------------------------------------ Controls ---

export const CONTROL_TABS = Object.freeze([
  { id: 'movement', label: 'Movement' },
  { id: 'combat', label: 'Combat' },
  { id: 'weapons', label: 'Weapons' },
  { id: 'interface', label: 'Interface' },
]);

/**
 * The rows of each category. A row pairs two or four actions where they are one idea (Move, Lean,
 * the wheel pairs); each action keeps its own key slots. `fixed`: Look and Pause, which no key
 * changes. A row's label and note default to the action's own (bindings.js).
 */
const CONTROL_LAYOUT = Object.freeze({
  movement: [
    { id: 'move', label: 'Move', actions: ['forward', 'left', 'back', 'right'], note: 'Move forward, strafe left, move back, strafe right.' },
    { id: 'look', label: 'Look', fixed: 'look', note: 'The mouse turns the view. It cannot be rebound.' },
    { id: 'sprint', actions: ['sprint'] },
    { id: 'crouch', actions: ['crouch'] },
    { id: 'jump', actions: ['jump'] },
    { id: 'lean', label: 'Lean', actions: ['leanLeft', 'leanRight'], note: 'Left and right: peek round a corner.' },
  ],
  combat: [{ id: 'fire', actions: ['fire'] }, { id: 'ads', actions: ['ads'] }, { id: 'reload', actions: ['reload'] }, { id: 'melee', actions: ['melee'] }, { id: 'lethal', actions: ['lethal'] }, { id: 'tactical', actions: ['tactical'] }],
  weapons: [
    { id: 'weapon1', actions: ['weapon1'] },
    { id: 'weapon2', actions: ['weapon2'] },
    { id: 'weapon3', actions: ['weapon3'] },
    { id: 'swap', actions: ['swap'] },
    { id: 'cycle', label: 'Next / previous weapon', actions: ['nextWeapon', 'prevWeapon'] },
    { id: 'zoom', label: 'Zoom in / out', actions: ['zoomIn', 'zoomOut'], note: 'Sniper scope only.' },
  ],
  interface: [
    { id: 'scoreboard', actions: ['scoreboard'] },
    { id: 'chat_all', actions: ['chat_all'] },
    { id: 'chat_team', actions: ['chat_team'] },
    { id: 'loadout', actions: ['loadout'] },
    { id: 'mute', actions: ['mute'] },
    { id: 'pause', label: 'Pause', fixed: 'pause', note: 'Esc always pauses. It cannot be rebound.' },
  ],
});

const sentence = (note) => {
  const s = String(note || '').trim();
  if (!s) return '';
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;
};

/**
 * The Controls rows of each category, from ctx.input.getBindings(). An action this layout does not
 * name (a new one) gets a row of its own in Interface, so none is ever lost.
 * @template {{action: string, label: string, note?: string, rebindable?: boolean, codes: string[], keys: string[], alsoOn?: string[]}} B
 * @param {B[]} bindings
 * @returns {Record<string, Array<{id: string, label: string, note: string, fixed: string, actions: B[]}>>}
 */
export function controlRows(bindings) {
  const by = new Map((bindings || []).map((b) => [b.action, b]));
  const used = new Set();
  /** @type {Record<string, any[]>} */
  const out = {};
  for (const tab of CONTROL_TABS) {
    out[tab.id] = [];
    for (const def of CONTROL_LAYOUT[tab.id]) {
      if (def.fixed) {
        const b = by.get(def.fixed);
        used.add(def.fixed);
        out[tab.id].push({ id: def.id, label: def.label || b?.label || def.id, note: def.note, fixed: b?.keys?.[0] || (def.fixed === 'pause' ? 'Esc' : 'Mouse'), actions: [] });
        continue;
      }
      const actions = def.actions.map((a) => by.get(a)).filter(Boolean);
      for (const a of def.actions) used.add(a);
      if (actions.length === 0) continue;
      out[tab.id].push({ id: def.id, label: def.label || actions[0].label, note: def.note || sentence(actions[0].note), fixed: '', actions, all: bindings });
    }
  }
  for (const b of bindings || []) {
    if (used.has(b.action)) continue;
    used.add(b.action);
    if (b.rebindable === false) out.interface.push({ id: b.action, label: b.label, note: '', fixed: b.keys?.[0] || '', actions: [] });
    else out.interface.push({ id: b.action, label: b.label, note: sentence(b.note), fixed: '', actions: [b], all: bindings });
  }
  return out;
}

/** Whether `code` on `a` also triggers another action (a duplicate the input layer warns about). */
function warns(row, a, code, all) {
  if (!a.alsoOn || a.alsoOn.length === 0 || !code) return false;
  return all.some((b) => b !== a && a.alsoOn.includes(b.label) && (b.codes || []).includes(code));
}

/**
 * The key caps of a row. A one-action row keeps both slots on one line (R, then its second key or
 * "+"); a row of several actions puts each action's first key on the first line and its second key
 * under it. Open slots ("+", `code` '') show only on the selected row (`open`), except an action
 * with no key at all, which always offers its first slot.
 * @param {{actions: Array<{action: string, label: string, codes: string[], keys: string[], alsoOn?: string[]}>}} row
 * @param {{open?: boolean, all?: Array<any>}} [opts] all: every binding row, for the duplicate marks
 * @returns {Array<{action: string, label: string, slot: number, line: number, col: number, code: string, key: string, warn: boolean}>}
 */
export function capsOf(row, opts = {}) {
  const all = opts.all || row.all || row.actions;
  const caps = [];
  const pair = row.actions.length > 1;
  row.actions.forEach((a, col) => {
    for (let slot = 0; slot < 2; slot += 1) {
      const code = a.codes[slot] || '';
      const isOpen = !code && (opts.open || (slot === 0 && a.codes.length === 0)) && (slot === 0 || a.codes.length >= 1);
      if (!code && !isOpen) continue;
      caps.push({ action: a.action, label: a.label, slot, line: pair ? slot : 0, col: pair ? col : slot, code, key: code ? capLabel(code, a.keys[slot]) : '', warn: warns(row, a, code, all) });
    }
  });
  return caps.sort((x, y) => x.line - y.line || x.col - y.col);
}

/** A key's cap text: the input layer's label, the wheel caps short. */
export function capLabel(code, label) {
  if (code === 'WheelUp') return 'Wheel ▲';
  if (code === 'WheelDown') return 'Wheel ▼';
  return label || code;
}

/** The categories holding a key that triggers two actions: each carries a dot. */
export function conflictTabs(tabs) {
  const out = new Set();
  for (const tab of CONTROL_TABS) {
    for (const row of tabs[tab.id] || []) if (row.actions.some((a) => a.alsoOn && a.alsoOn.length > 0)) out.add(tab.id);
  }
  return out;
}

/** The eight keys most people need, with the fixed gamepad layout (input/math.js gamepadFrame) beside them. */
export const SUMMARY = Object.freeze([
  { label: 'Move', actions: ['forward', 'left', 'back', 'right'], pad: 'Left stick', defaults: ['KeyW', 'KeyA', 'KeyS', 'KeyD'] },
  { label: 'Jump', actions: ['jump'], pad: 'A', defaults: ['Space'] },
  { label: 'Crouch', actions: ['crouch'], pad: 'B', defaults: ['KeyC'] },
  { label: 'Sprint', actions: ['sprint'], pad: 'L3', defaults: ['ShiftLeft'] },
  { label: 'Aim', actions: ['ads'], pad: 'LT', defaults: ['Mouse2'] },
  { label: 'Fire', actions: ['fire'], pad: 'RT', defaults: ['Mouse0'] },
  { label: 'Reload', actions: ['reload'], pad: 'X', defaults: ['KeyR'] },
  { label: 'Lean', actions: ['leanLeft', 'leanRight'], pad: 'LB  RB', defaults: ['KeyQ', 'KeyE'] },
].map((s) => Object.freeze(s)));

/**
 * The summary as it stands: each row's first keys (an unbound action shows a dash) and whether they
 * are all still the defaults (the heading then says so).
 * @param {Array<{action: string, codes: string[], keys: string[]}>} bindings
 */
export function summaryRows(bindings) {
  const by = new Map((bindings || []).map((b) => [b.action, b]));
  let isDefault = true;
  const rows = SUMMARY.map((s) => {
    const keys = s.actions.map((a, i) => {
      const b = by.get(a);
      const code = b?.codes?.[0] || '';
      if (code !== s.defaults[i]) isDefault = false;
      return code ? capLabel(code, b.keys[0]) : '—';
    });
    return { label: s.label, keys, pad: s.pad };
  });
  return { rows, isDefault };
}
