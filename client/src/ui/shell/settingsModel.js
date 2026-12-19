// Settings and Controls v3, "a gentle flow" (CONTRACT 9.12): what each page shows and in what
// order, with no DOM and no ctx (tests/uishell-settings-v3). Settings opens on seven categories, like
// the Pause; a category opens on all its rows at once, its essentials first (nothing waits behind a
// fold). Controls is one list: every key, grouped, Combat first (Reload is the third line), then
// hold or toggle. Settings' own Controls category shows the same list.

import { TOUCH_BUTTONS, TOUCH_SLOTS } from '../../core/bindings.js';
import { HUD_SIZES } from '../../../../shared/hudSize.js';
import { CROSSHAIR_STYLES, CROSSHAIR_COLORS } from '../../../../shared/crosshair.js';
import { AIM_FEELS, AIM_FEEL_LABELS } from '../../../../shared/aimFeel.js';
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
/** The crosshair styles in the order their tiles stand (all ten on one line, Auto first). */
export const STYLE_ORDER = Object.freeze(['auto', 'dot', 'plus', 'plusdot', 'circledot', 'chevron', 't', 'x', 'circle', 'brackets']);
/** Style names for screen readers and titles. */
export const STYLE_NAMES = Object.freeze({
  auto: 'Auto', dot: 'Dot', plus: 'Plus', plusdot: 'Plus and dot', t: 'T', x: 'X', circle: 'Circle', circledot: 'Circle and dot', chevron: 'Chevron', brackets: 'Brackets',
});
if (STYLE_ORDER.length !== CROSSHAIR_STYLES.length) throw new Error('settingsModel: a crosshair style has no tile');

/**
 * The sounds Sound check plays, heard exactly as in a match (flat, through their bus). `then`: what
 * a match plays with it, [sound id, seconds later] (none now: a kill is one sound, killsound
 * 2026-11-30; tests/audio-samples checks it).
 */
export const SOUND_CHECK = Object.freeze([
  { label: 'Hit', id: 'hit:marker' },
  { label: 'Headshot', id: 'hit:head' },
  { label: 'Kill', id: 'hit:kill' },
  { label: 'Medal', id: 'sting:medal_big' },
  { label: 'Match start', id: 'sting:match_start' },
  { label: 'Victory', id: 'sting:victory' },
  { label: 'Defeat', id: 'sting:defeat' },
]);

/** A slider's line, in u (1 px at 1366 x 768): wide enough that every 0.05 of sensitivity from 0.1 to 2 has its own pixel. */
export const SLIDER_U = 200;

/**
 * A slider row. `curve: 'log'` spaces the line by ratio (sensitivity: 0.1, 1 and 10 at the start, the
 * middle and the end), so the values most people use get most of it. `unit` says how a typed number
 * reads ('%': 50 is 0.5); `fine` is what a typed value rounds to (the step by default).
 */
const slider = (label, min, max, step, format, extra = {}) => ({ label, kind: 'slider', min, max, step, format, curve: 'linear', unit: '', fine: step, ...extra });
// A typed percentage rounds to the row's own step, the value that is kept (the crosshair's opacities
// are stored in 5 % steps: "33" shows and keeps 35 %).
const pct = (label, min, max, step, extra = {}) => slider(label, min, max, step, percent, { unit: '%', ...extra });
const choice = (label, options, extra = {}) => ({ label, kind: 'choice', options, ...extra });

/**
 * Every row of the Settings page, by setting key. `kind`: slider, choice (Off / On included), style
 * (tiles), color (swatches), code (copy and paste) or action (Sound check: plays, sets nothing).
 * `device`: shown only where that device is present; `parent`: shown only while that switch is on.
 */
export const SETTING_ROWS = Object.freeze({
  quality: choice('Quality', opts(['auto', 'low', 'medium', 'high', 'ultra'])),
  fpsCap: choice('Frame rate cap', Object.freeze([{ value: 0, label: 'Unlimited' }, { value: 60, label: '60 FPS' }, { value: 30, label: '30 FPS' }])),
  fov: slider('Field of view', 70, 110, 1, (n) => `${Math.round(n)}°`),
  volMaster: pct('Master volume', 0, 1, 0.01),
  volEffects: pct('Effects', 0, 1, 0.01),
  volAmbience: pct('Ambience', 0, 1, 0.01),
  volMusic: pct('Music', 0, 1, 0.01),
  volUi: pct('Interface', 0, 1, 0.01),
  muted: choice('Mute all sound', OFF_ON),
  voice: choice('Team voice', OFF_ON),
  voiceOpenMic: choice('Open microphone', OFF_ON, { parent: 'voice' }),
  fullscreen: choice('Fullscreen when a match starts (bind Fullscreen in Controls to toggle it)', OFF_ON, { platformProvides: 'fullscreen' }),
  soundCheck: { label: 'Sound check', kind: 'action' },
  sensitivity: slider('Mouse sensitivity', 0.1, 10, 0.05, (n) => n.toFixed(2), { curve: 'log', fine: 0.01 }),
  adsSensitivity: slider('Aim sensitivity', 0.2, 2, 0.05, (n) => `${n.toFixed(2)}x`, { fine: 0.01 }),
  invertY: choice('Invert vertical look', OFF_ON),
  aimFeel: choice('Aim feel', Object.freeze(AIM_FEELS.map((v) => Object.freeze({ value: v, label: AIM_FEEL_LABELS[v] })))),
  touchSensitivity: slider('Touch sensitivity', 0.2, 4, 0.1, (n) => `${n.toFixed(1)}x`, { device: 'touch' }),
  touchButtonOpacity: pct('Touch button opacity', 0.2, 1, 0.05, { device: 'touch' }),
  touchButtonSize: slider('Touch button size', 48, 88, 2, px, { device: 'touch' }),
  gamepadSensitivity: slider('Gamepad sensitivity', 0.2, 4, 0.1, (n) => `${n.toFixed(1)}x`, { device: 'gamepad' }),
  gamepadDeadzoneMove: slider('Move stick deadzone', 0, 0.4, 0.01, percent, { unit: '%', device: 'gamepad' }),
  gamepadDeadzoneLook: slider('Look stick deadzone', 0, 0.4, 0.01, percent, { unit: '%', device: 'gamepad' }),
  crosshairStyle: { label: 'Style', kind: 'style' },
  crosshairColor: { label: 'Colour', kind: 'color' },
  crosshairSize: slider('Size', 1, 20, 1, px),
  crosshairThickness: slider('Thickness', 1, 6, 1, px),
  crosshairGap: slider('Gap', 0, 20, 1, px),
  crosshairDynamic: choice('Dynamic gap', OFF_ON),
  crosshairOpacity: pct('Opacity', 0.1, 1, 0.05),
  crosshairOutline: choice('Outline', OFF_ON),
  crosshairOutlineOpacity: pct('Outline opacity', 0, 1, 0.05, { parent: 'crosshairOutline' }),
  crosshairDot: choice('Centre dot', OFF_ON),
  crosshairDotSize: slider('Dot size', 1, 8, 1, px, { parent: 'crosshairDot' }),
  crosshairHitColor: { label: 'Hit marker colour', kind: 'color' },
  crosshairCode: { label: 'Crosshair code', kind: 'code' },
  hudSize: choice('HUD size', opts(HUD_SIZES)),
  showFps: choice('Show FPS', OFF_ON),
  showPing: choice('Show ping', OFF_ON),
  killcam: choice('Killcam', OFF_ON),
  scopeSurround: pct('Scope surround', 0, 0.8, 0.05),
  enemyHighlight: choice('Enemy highlight', opts(['off', 'subtle', 'strong'])),
  enemyColor: choice('Highlight colour', opts(['red', 'yellow', 'magenta'])),
  reducedFlashes: choice('Reduced flashes', OFF_ON),
});

/**
 * The seven categories: id, name, every row in order and the essentials, which open the category
 * (they are its first rows, so they stand on its first view). Controls holds the keys (`keys`): its
 * rows are the Controls list.
 */
export const SETTINGS_CATEGORIES = Object.freeze([
  { id: 'graphics', label: 'Graphics', essentials: ['quality', 'fpsCap'], rows: ['quality', 'fpsCap', 'fov', 'fullscreen'] },
  { id: 'sound', label: 'Sound', essentials: ['volMaster'], rows: ['volMaster', 'muted', 'volEffects', 'volAmbience', 'volMusic', 'volUi', 'voice', 'voiceOpenMic', 'soundCheck'] },
  { id: 'mouse', label: 'Mouse & Aim', essentials: ['sensitivity', 'adsSensitivity'], rows: ['sensitivity', 'adsSensitivity', 'invertY', 'aimFeel', 'touchSensitivity', 'touchButtonOpacity', 'touchButtonSize', 'gamepadSensitivity', 'gamepadDeadzoneMove', 'gamepadDeadzoneLook'] },
  { id: 'controls', label: 'Controls', keys: true, essentials: [], rows: [] },
  {
    id: 'crosshair',
    label: 'Crosshair',
    essentials: ['crosshairStyle', 'crosshairColor'],
    rows: ['crosshairStyle', 'crosshairColor', 'crosshairSize', 'crosshairThickness', 'crosshairGap', 'crosshairDynamic', 'crosshairOpacity', 'crosshairOutline', 'crosshairOutlineOpacity', 'crosshairDot', 'crosshairDotSize', 'crosshairHitColor', 'crosshairCode'],
  },
  { id: 'hud', label: 'HUD', essentials: ['hudSize'], rows: ['hudSize', 'showFps', 'showPing', 'killcam', 'scopeSurround'] },
  { id: 'access', label: 'Accessibility', essentials: ['enemyHighlight', 'enemyColor'], rows: ['enemyHighlight', 'enemyColor', 'reducedFlashes'] },
].map((c) => Object.freeze(c)));

/** A few useful settings to look for, on the category menu. */
export function categoryTip(id, devices, platformProvides) {
  switch (id) {
    case 'graphics': return platformProvides === 'fullscreen' ? 'Quality and field of view.' : 'Quality, field of view and fullscreen on match start.';
    case 'sound': return 'Volume, mute, team voice and sound check.';
    case 'mouse': {
      const aim = 'Mouse sensitivity, aim sensitivity';
      if (devices.touch && devices.gamepad) return aim + ', touch and gamepad controls.';
      if (devices.touch) return aim + ' and touch controls.';
      if (devices.gamepad) return aim + ' and gamepad sensitivity.';
      return aim + ' and aim feel.';
    }
    case 'controls': return 'Rebind keys and choose which actions to hold or toggle.';
    case 'crosshair': return 'Preview styles, adjust colours or import a crosshair code.';
    case 'hud': return 'HUD size, FPS, ping, killcam and scope surround.';
    case 'access': return 'Enemy highlight and reduced flashes.';
  }
}

/** Hold or toggle, on the Controls list (they change how keys behave, not where the view turns). */
export const HOLD_ROWS = Object.freeze([
  { key: 'adsToggle', label: 'Aim', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Toggle' }] },
  { key: 'crouchToggle', label: 'Crouch', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Toggle' }] },
  { key: 'leanToggle', label: 'Lean', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Toggle' }] },
  { key: 'sprintToggle', label: 'Sprint', options: [{ value: false, label: 'Hold' }, { value: true, label: 'Tap' }] },
].map((r) => Object.freeze({ ...r, kind: 'choice' })));
/**
 * The rows a category shows, in order: all of them, minus the rows of a device that is not present,
 * the sub-rows whose switch is off, and the rows the platform provides itself (a portal that gives
 * fullscreen does not let the game ask for it, so that switch is not there to turn).
 * @param {string} catId
 * @param {{devices: {touch: boolean, gamepad: boolean}, get: (key: string) => any, platformProvides?: string|null}} state
 * @returns {Array<{key: string, sub: boolean}>}
 */
export function visibleRows(catId, state) {
  const cat = SETTINGS_CATEGORIES.find((c) => c.id === catId);
  if (!cat) return [];
  const out = [];
  for (const key of cat.rows) {
    const row = SETTING_ROWS[key];
    if (row.device && !state.devices?.[row.device]) continue;
    if (row.parent && !state.get(row.parent)) continue;
    if (row.platformProvides && state.platformProvides === row.platformProvides) continue;
    out.push({ key, sub: !!row.parent });
  }
  return out;
}

/** The one explanation line of the selected row (under the rows). Colour names its colour; Sprint its mode. */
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
const clamp = (row, n) => Math.min(row.max, Math.max(row.min, n));
/** `n` on the slider's step grid (counted from its minimum). */
const onGrid = (row, n) => round6(Math.round((n - row.min) / row.step) * row.step + row.min);

/** The list a choice-like row moves through. */
function listOf(row) {
  if (row.kind === 'style') return STYLE_ORDER.map((v) => ({ value: v }));
  if (row.kind === 'color') return COLOR_PRESETS.map((v) => ({ value: v }));
  return row.options || [];
}

/**
 * Left / Right: one step, stopping at the ends. A slider moves by its step (linear, whatever its
 * curve); a choice, the style tiles and the colour presets move to the next one. A custom colour
 * steps back onto the presets.
 * @param {object} row a SETTING_ROWS / HOLD_ROWS entry
 * @param {any} value the current value
 * @param {1|-1} dir
 */
export function stepValue(row, value, dir) {
  if (row.kind === 'slider') {
    const n = Number(value);
    const base = Number.isFinite(n) ? n : row.min;
    return clamp(row, onGrid(row, base + dir * row.step));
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

/** Where a slider's handle stands, 0..1 (on its curve). A value past an end stands at that end. */
export function sliderFraction(row, value) {
  const n = Number(value);
  if (!Number.isFinite(n) || row.max === row.min) return 0;
  const f = row.curve === 'log' ? Math.log(Math.max(n, row.min) / row.min) / Math.log(row.max / row.min) : (n - row.min) / (row.max - row.min);
  return Math.min(1, Math.max(0, f));
}

/** The value at a point of the line (0..1), on the slider's step grid: what a drag sets. */
export function sliderValueAt(row, fraction) {
  const f = Math.min(1, Math.max(0, Number(fraction) || 0));
  const raw = row.curve === 'log' ? row.min * (row.max / row.min) ** f : row.min + f * (row.max - row.min);
  return clamp(row, onGrid(row, raw));
}

/**
 * A typed value (the slider's number, clicked): "1.3", "1,3", "50%", "103°" or "0.8x". Returns the
 * value in the setting's own terms (a percent row's 50 is 0.5), kept inside the row's range and
 * rounded to its `fine` step; null when it is not a number.
 * @param {object} row a slider row
 * @param {string} text
 * @returns {number|null}
 */
export function parseTyped(row, text) {
  const s = String(text ?? '').trim().replace(',', '.').replace(/[^0-9.+-]/g, '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  let n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (row.unit === '%') n /= 100;
  const fine = row.fine || row.step;
  return round6(clamp(row, Math.round(n / fine) * fine));
}

/** The number a typed field starts with: the value as the row shows it, without its unit. */
export function typedText(row, value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  if (row.unit === '%') return String(Math.round(n * 100));
  return row.format(n).replace(/[^0-9.-]/g, '');
}

/** True when `value` is the default (numbers within a millionth). */
export function isDefault(value, def) {
  if (typeof value === 'number' && typeof def === 'number') return Math.abs(value - def) < 1e-6;
  return value === def;
}

/** A value as the row shows it. */
export function formatValue(row, value) {
  if (row.kind === 'slider') return row.format(Number.isFinite(Number(value)) ? Number(value) : row.min);
  const o = (row.options || []).find((x) => x.value === value);
  return o ? o.label : '';
}

// ------------------------------------------------------------------ Controls ---

/** The groups of the Controls list, in order: Combat first, so Reload is on the first view. */
export const CONTROL_GROUPS = Object.freeze([
  { id: 'combat', label: 'Combat' },
  { id: 'movement', label: 'Movement' },
  { id: 'weapons', label: 'Weapons' },
  { id: 'interface', label: 'Interface' },
]);
/** The last group of the list: hold or toggle (settings, not keys). */
export const HOLD_GROUP = Object.freeze({ id: 'hold', label: 'Hold or toggle' });

/**
 * The rows of each group: one action a row, each with its two key slots. `fixed`: Look and Pause,
 * which no key changes, at the end of their groups. A row's label and note default to the action's
 * own (bindings.js).
 */
const CONTROL_LAYOUT = Object.freeze({
  combat: [{ actions: ['fire'] }, { actions: ['ads'] }, { actions: ['reload'] }, { actions: ['melee'] }, { actions: ['lethal'] }, { actions: ['tactical'] }, { actions: ['inspect'] }],
  movement: [
    { actions: ['forward'] },
    { actions: ['left'] },
    { actions: ['back'] },
    { actions: ['right'] },
    { actions: ['sprint'] },
    { actions: ['crouch'] },
    { actions: ['jump'] },
    { actions: ['leanLeft'] },
    { actions: ['leanRight'] },
    { id: 'look', label: 'Look', fixed: 'look', note: 'The mouse turns the view. It cannot be rebound.' },
  ],
  weapons: [
    { actions: ['weapon1'] },
    { actions: ['weapon2'] },
    { actions: ['weapon3'] },
    { actions: ['swap'] },
    { actions: ['nextWeapon'] },
    { actions: ['prevWeapon'] },
    { actions: ['zoomIn'], note: 'Sniper scope only.' },
    { actions: ['zoomOut'], note: 'Sniper scope only.' },
  ],
  interface: [
    { actions: ['scoreboard'] },
    { actions: ['chat_all'] },
    { actions: ['chat_team'] },
    { actions: ['ping'] },
    { actions: ['voice'] },
    { actions: ['loadout'] },
    { actions: ['mute'] },
    { actions: ['fullscreen'] },
    { actions: ['spectateNext'] },
    { id: 'pause', label: 'Pause', fixed: 'pause', note: 'Esc always pauses. It cannot be rebound.' },
  ],
});

const sentence = (note) => {
  const s = String(note || '').trim();
  if (!s) return '';
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;
};

/**
 * The Controls rows of each group, from ctx.input.getBindings(). An action this layout does not name
 * (a new one) gets a row of its own in Interface, so none is ever lost.
 * @template {{action: string, label: string, note?: string, rebindable?: boolean, codes: string[], keys: string[], alsoOn?: string[]}} B
 * @param {B[]} bindings
 * @returns {Record<string, Array<{id: string, label: string, note: string, fixed: string, actions: B[]}>>}
 */
export function controlRows(bindings) {
  const by = new Map((bindings || []).map((b) => [b.action, b]));
  const used = new Set();
  /** @type {Record<string, any[]>} */
  const out = {};
  for (const group of CONTROL_GROUPS) {
    out[group.id] = [];
    for (const def of CONTROL_LAYOUT[group.id]) {
      if (def.fixed) {
        const b = by.get(def.fixed);
        used.add(def.fixed);
        out[group.id].push({ id: def.id, label: def.label || b?.label || def.id, note: def.note, fixed: b?.keys?.[0] || (def.fixed === 'pause' ? 'Esc' : 'Mouse'), actions: [] });
        continue;
      }
      const actions = def.actions.map((a) => by.get(a)).filter(Boolean);
      for (const a of def.actions) used.add(a);
      if (actions.length === 0) continue;
      out[group.id].push({ id: def.actions[0], label: def.label || actions[0].label, note: def.note || sentence(actions[0].note), fixed: '', actions, all: bindings });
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
function warns(a, code, all) {
  if (!a.alsoOn || a.alsoOn.length === 0 || !code) return false;
  return all.some((b) => b !== a && a.alsoOn.includes(b.label) && (b.codes || []).includes(code));
}

/**
 * The key caps of a row: its two slots, always, so nothing moves when one is added (the second, open,
 * reads "+"; it shows on the row under the pointer or the focus).
 * @param {{actions: Array<{action: string, label: string, codes: string[], keys: string[], alsoOn?: string[]}>}} row
 * @param {{all?: Array<any>}} [opts] all: every binding row, for the duplicate marks
 * @returns {Array<{action: string, label: string, slot: number, code: string, key: string, warn: boolean}>}
 */
export function capsOf(row, opts = {}) {
  const all = opts.all || row.all || row.actions;
  const caps = [];
  for (const a of row.actions) {
    for (let slot = 0; slot < 2; slot += 1) {
      const code = a.codes[slot] || '';
      caps.push({ action: a.action, label: a.label, slot, code, key: code ? capLabel(code, a.keys[slot]) : '', warn: warns(a, code, all) });
    }
  }
  return caps;
}

/** A key's cap text: the input layer's label, the wheel caps short. */
function capLabel(code, label) {
  if (code === 'WheelUp') return 'Wheel ▲';
  if (code === 'WheelDown') return 'Wheel ▼';
  return label || code;
}

/**
 * The pad's fixed button for each action (CONTRACT 7.8's gamepad table, input/math.js gamepadFrame):
 * shown beside a row's keys while a pad is present. An action no button drives has none.
 */
const PAD_BUTTONS = Object.freeze({
  forward: 'Left stick', left: 'Left stick', back: 'Left stick', right: 'Left stick', look: 'Right stick',
  fire: 'RT', ads: 'LT', jump: 'A', crouch: 'B', reload: 'X', swap: 'Y', sprint: 'L3', melee: 'R3',
  leanLeft: 'LB', leanRight: 'RB', lethal: 'D-pad up', tactical: 'D-pad down', ping: 'D-pad right', pause: 'Start', scoreboard: 'Back', spectateNext: 'D-pad left',
  zoomIn: 'D-pad ◀ (scoped)', zoomOut: 'D-pad ▶ (scoped)', loadout: 'Back + Y', interact: 'Button 16',
});

/** The pad button of a Controls row ('' for none). */
export const padButton = (row) => PAD_BUTTONS[row.actions?.[0]?.action || row.id] || '';

/**
 * The touch button(s) of each action, from the one table touchControls builds its buttons from
 * (core/bindings.js TOUCH_BUTTONS / TOUCH_SLOTS): Fire's two buttons join ("Fire (left hand) / Fire").
 * Movement and look have no button (drag zones, not bindings), so they read ''.
 */
const touchLabels = new Map();
for (const [action, label] of [...TOUCH_BUTTONS, ...TOUCH_SLOTS]) touchLabels.set(action, [...(touchLabels.get(action) || []), label]);
const TOUCH_LABELS = Object.freeze(Object.fromEntries([...touchLabels].map(([a, ls]) => [a, ls.join(' / ')])));

/** The touch button of a Controls row ('' for none). */
export const touchButton = (row) => TOUCH_LABELS[row.actions?.[0]?.action || row.id] || '';

/** The groups holding a key that triggers two actions: each carries a dot. */
export function conflictGroups(groups) {
  const out = new Set();
  for (const group of CONTROL_GROUPS) {
    for (const row of groups[group.id] || []) if (row.actions.some((a) => a.alsoOn && a.alsoOn.length > 0)) out.add(group.id);
  }
  return out;
}
