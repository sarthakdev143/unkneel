// Settings and Controls v3, "a gentle flow" (owner-approved 2026-11-20; CONTRACT 9.12): the pure
// model the two panels are built from (client/src/ui/shell/settingsModel.js), the backdrop they
// stand on, and their sheet. The 2026-11-21 friction pass: no fold (every row of a category on its
// first open), a sensitivity line on a log curve with a typed value, Controls as one grouped list.
// Keyboard and gamepad parity is checked in a real browser by tools/settings-nav-check.mjs.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEventBus } from '../shared/events.js';
import { installDom } from './support/v3dom.js';
import { SETTING_KEYS, createSettings } from '../client/src/core/settings.js';
import { ACTIONS, DEFAULT_BINDINGS, keyLabel } from '../client/src/core/bindings.js';
import { HUD_SIZES } from '../shared/hudSize.js';
import { CROSSHAIR_STYLES, CROSSHAIR_COLORS, cleanCrosshairValue } from '../shared/crosshair.js';
import { SETTING_NOTES } from '../client/src/ui/shell/copy.js';
import { PING_HIGH, PING_SHOW_MS } from '../client/src/ui/hud/netstat.js';
import { panelBackdrop } from '../client/src/ui/shell/model.js';
import { COVERING_PANELS, coversFlyover, MENU_FLYOVER_MAPS } from '../client/src/ui/shell/livingPlate.js';
import {
  SETTINGS_CATEGORIES, SETTING_ROWS, HOLD_ROWS, categoryTip, visibleRows, stepValue, cycleValue, rowNote, STYLE_ORDER, CONTROL_GROUPS, HOLD_GROUP,
  controlRows, conflictGroups, capsOf, sliderFraction, sliderValueAt, parseTyped, typedText, isDefault, formatValue, groundMap, SLIDER_U,
} from '../client/src/ui/shell/settingsModel.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const css = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '');
const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

/** What ctx.input.getBindings() returns, for a bindings object (input.js). */
function bindingRows(bindings = DEFAULT_BINDINGS, alsoOn = {}) {
  const rows = ACTIONS.map((def) => ({
    action: def.action,
    label: def.label,
    note: def.note || '',
    group: def.group,
    rebindable: true,
    codes: (bindings[def.action] || []).slice(),
    keys: (bindings[def.action] || []).map(keyLabel),
    alsoOn: alsoOn[def.action] || [],
  }));
  rows.splice(4, 0, { action: 'look', label: 'Look', note: '', group: 'move', rebindable: false, codes: [], keys: ['Mouse'], alsoOn: [] });
  rows.push({ action: 'pause', label: 'Pause', note: '', group: 'ui', rebindable: false, codes: ['Escape'], keys: ['Esc'], alsoOn: [] });
  return rows;
}

// ---------------------------------------------------------------- Settings ---
test('settings: seven categories, Controls among them; each opens on all its rows, the essentials first', () => {
  assert.deepEqual(SETTINGS_CATEGORIES.map((c) => c.label), ['Graphics', 'Sound', 'Mouse & Aim', 'Controls', 'Crosshair', 'HUD', 'Accessibility']);
  const cat = (id) => SETTINGS_CATEGORIES.find((c) => c.id === id);
  for (const c of SETTINGS_CATEGORIES) {
    assert.ok(!('more' in c), `${c.id}: nothing waits behind a fold`);
    for (const key of c.rows) assert.ok(SETTING_ROWS[key], `${c.id}: ${key} has a row`);
    assert.deepEqual(c.rows.slice(0, c.essentials.length), c.essentials, `${c.id}: its essentials are its first rows`);
  }
  // The essentials the owner named stand on their category's first view.
  assert.deepEqual(cat('graphics').essentials, ['quality', 'fpsCap']);
  assert.deepEqual(cat('sound').essentials, ['volMaster']);
  assert.deepEqual(cat('sound').rows.slice(0, 2), ['volMaster', 'muted']);
  assert.deepEqual(cat('mouse').essentials, ['sensitivity', 'adsSensitivity'], 'aim sensitivity is an essential, not a hidden row');
  assert.deepEqual(cat('hud').essentials, ['hudSize']);
  assert.deepEqual(cat('crosshair').essentials, ['crosshairStyle', 'crosshairColor']);
  // Controls is the key list (its rows come from the bindings).
  assert.equal(cat('controls').keys, true);
  assert.deepEqual(cat('controls').rows, []);
});

test('settings: short category tips name only available devices and fullscreen', () => {
  for (const { id } of SETTINGS_CATEGORIES) {
    const tip = categoryTip(id, { touch: true, gamepad: true }, null);
    assert.ok(tip && tip.length <= 64, id);
  }
  for (const touch of [false, true]) {
    for (const gamepad of [false, true]) {
      const tip = categoryTip('mouse', { touch, gamepad }, null);
      assert.match(tip, /Mouse sensitivity, aim sensitivity/);
      assert.equal(/touch/i.test(tip), touch);
      assert.equal(/gamepad/i.test(tip), gamepad);
    }
  }
  assert.match(categoryTip('graphics', {}, null), /fullscreen/i);
  assert.doesNotMatch(categoryTip('graphics', {}, 'fullscreen'), /fullscreen/i);
});

test('settings: every preference has exactly one home; hold or toggle lives in Controls, the read-outs and Scope surround in HUD', () => {
  const homes = new Map();
  const add = (key, where) => homes.set(key, [...(homes.get(key) || []), where]);
  for (const c of SETTINGS_CATEGORIES) for (const key of c.rows) if (SETTING_ROWS[key].kind !== 'action') add(key, c.id);
  for (const r of HOLD_ROWS) add(r.key, 'controls');
  for (const key of SETTING_KEYS) {
    // gunFeel: one value (Heavy, polish 5), so no row.
    if (key === 'callsign' || key === 'loadout' || key === 'bindings' || key === 'gunFeel') continue;
    assert.deepEqual((homes.get(key) || []).length, 1, `${key} is in ${JSON.stringify(homes.get(key) || [])}`);
  }
  const where = (key) => homes.get(key)[0];
  for (const key of ['adsToggle', 'crouchToggle', 'leanToggle', 'sprintToggle']) assert.equal(where(key), 'controls', key);
  for (const key of ['hudSize', 'showFps', 'showPing', 'scopeSurround']) assert.equal(where(key), 'hud', key);
  for (const key of ['sensitivity', 'adsSensitivity', 'invertY', 'aimFeel', 'touchSensitivity', 'gamepadSensitivity', 'gamepadDeadzoneMove', 'gamepadDeadzoneLook']) assert.equal(where(key), 'mouse', key);
  assert.equal(homes.get('gunFeel'), undefined, 'no Gun feel row (polish 5: Heavy is the only feel)');
  assert.deepEqual(SETTING_ROWS.hudSize.options.map((o) => o.value), [...HUD_SIZES]);
  assert.deepEqual(SETTING_ROWS.hudSize.options.map((o) => o.label), ['Small', 'Medium', 'Large']);
});

test('settings: one calm explanation line per row (about 64 characters), and quality still names the next map load', () => {
  for (const c of SETTINGS_CATEGORIES) {
    for (const key of c.rows) {
      const line = rowNote(key, () => undefined);
      assert.ok(typeof line === 'string' && line.length > 10, `${key}: "${line}"`);
      assert.ok(line.length <= 64, `${key}: ${line.length} characters is more than one line`);
    }
  }
  for (const r of HOLD_ROWS) for (const v of [true, false]) assert.ok(rowNote(r.key, () => v).length <= 64, r.key);
  assert.match(SETTING_NOTES.quality, /next map load/);
  assert.match(rowNote('crosshairColor', (k) => (k === 'crosshairColor' ? 'cyan' : undefined)), /^Cyan\. /);
  assert.match(rowNote('crosshairColor', (k) => (k === 'crosshairColor' ? '#123456' : undefined)), /^Custom #123456\. /);
  // Sprint's two modes use its neighbours' sentence shape: "Hold ..., or ...".
  for (const k of ['adsToggle', 'crouchToggle', 'leanToggle']) assert.match(SETTING_NOTES[k], /^Hold .+ or press once to /, k);
  assert.match(rowNote('sprintToggle', () => true), /^Hold .+ or press once to /);
  assert.match(rowNote('sprintToggle', () => false), /^Hold .+ or double-tap for tactical/);
});

test('settings: notes name the concrete behaviour (CRITIQUE 1.20: fullscreen, quality, ping, sound check, sprint)', () => {
  // Fullscreen has no key by default: bind Fullscreen in Controls to toggle it.
  assert.match(SETTING_NOTES.fullscreen, /^Fullscreen at match start\. No key: bind Fullscreen in Controls\.$/);
  assert.doesNotMatch(SETTING_NOTES.fullscreen, /Toggle key/);
  // Auto picks a preset from the GPU class; only texture/bake detail waits for the next map load.
  assert.match(SETTING_NOTES.quality, /Auto: iGPU low\/medium, discrete high\./);
  assert.match(SETTING_NOTES.quality, /Detail at next map load\./);
  assert.doesNotMatch(SETTING_NOTES.quality, /suits this machine/);
  // Show ping (off) shows over PING_HIGH for PING_SHOW_MS: the note quotes the HUD's own constants.
  assert.match(SETTING_NOTES.showPing, /^Round trip to the server\. Off, /);
  assert.ok(SETTING_NOTES.showPing.includes(`over ${PING_HIGH} ms`), SETTING_NOTES.showPing);
  assert.ok(SETTING_NOTES.showPing.includes(`for ${PING_SHOW_MS / 1000} s`), SETTING_NOTES.showPing);
  // Sound check plays hit feedback, the medal alert and the match stings (not weapons/ambience/music).
  assert.match(SETTING_NOTES.soundCheck, /hit markers/i);
  assert.match(SETTING_NOTES.soundCheck, /medals?/i);
  assert.match(SETTING_NOTES.soundCheck, /match stings/i);
  assert.doesNotMatch(SETTING_NOTES.soundCheck, /feedback sounds/);
  // Sprint drops the old "Tap:" / "Hold:" colon labels.
  assert.doesNotMatch(rowNote('sprintToggle', () => true), /:/);
  assert.doesNotMatch(rowNote('sprintToggle', () => false), /:/);
});

test('settings: a category shows all its rows; device rows only with the device; sub rows only while their switch is on', () => {
  const values = { crosshairOutline: true, crosshairDot: false };
  const get = (k) => values[k];
  const keys = (rows) => rows.map((r) => r.key);
  const none = { touch: false, gamepad: false };
  assert.deepEqual(keys(visibleRows('graphics', { devices: none, get })), ['quality', 'fpsCap', 'fov', 'fullscreen'], 'Field of view and fpsCap stand under Quality, no fold, and the fullscreen switch with them');
  assert.deepEqual(keys(visibleRows('mouse', { devices: none, get })), ['sensitivity', 'adsSensitivity', 'invertY', 'aimFeel']);
  assert.deepEqual(keys(visibleRows('mouse', { devices: { touch: true, gamepad: false }, get })), ['sensitivity', 'adsSensitivity', 'invertY', 'aimFeel', 'touchSensitivity', 'touchButtonOpacity', 'touchButtonSize']);
  assert.deepEqual(keys(visibleRows('mouse', { devices: { touch: false, gamepad: true }, get })), ['sensitivity', 'adsSensitivity', 'invertY', 'aimFeel', 'gamepadSensitivity', 'gamepadDeadzoneMove', 'gamepadDeadzoneLook']);
  const xh = visibleRows('crosshair', { devices: none, get });
  assert.deepEqual(keys(xh).slice(0, 2), ['crosshairStyle', 'crosshairColor']);
  assert.ok(keys(xh).includes('crosshairOutlineOpacity'), 'Outline is on: its opacity shows');
  assert.equal(xh.find((r) => r.key === 'crosshairOutlineOpacity').sub, true);
  assert.ok(!keys(xh).includes('crosshairDotSize'), 'the dot is off: no Dot size');
  values.crosshairDot = true;
  values.crosshairOutline = false;
  const xh2 = keys(visibleRows('crosshair', { devices: none, get }));
  assert.ok(xh2.includes('crosshairDotSize') && xh2.indexOf('crosshairDotSize') === xh2.indexOf('crosshairDot') + 1, 'Dot size stands under Centre dot');
  assert.ok(!xh2.includes('crosshairOutlineOpacity'));
  assert.deepEqual(visibleRows('controls', { devices: none, get }), [], 'Controls has the key list instead');
});

test('settings: Left / Right step a value and stop at the ends; Enter (pad A) cycles a choice round', () => {
  assert.equal(stepValue(SETTING_ROWS.fov, 103, 1), 104);
  assert.equal(stepValue(SETTING_ROWS.fov, 110, 1), 110);
  assert.equal(stepValue(SETTING_ROWS.volMaster, 0.8, -1), 0.79);
  assert.equal(stepValue(SETTING_ROWS.volMaster, 0, -1), 0);
  assert.equal(stepValue(SETTING_ROWS.sensitivity, 1, 1), 1.05, 'keys and the pad step sensitivity by 0.05, whatever the curve');
  assert.equal(stepValue(SETTING_ROWS.sensitivity, 1.3, -1), 1.25);
  assert.equal(stepValue(SETTING_ROWS.sensitivity, 1.37, 1), 1.4, 'a typed value steps back onto the grid');
  assert.equal(stepValue(SETTING_ROWS.adsSensitivity, 1, -1), 0.95);
  assert.equal(stepValue(SETTING_ROWS.quality, 'auto', 1), 'low');
  assert.equal(stepValue(SETTING_ROWS.quality, 'ultra', 1), 'ultra');
  assert.equal(stepValue(SETTING_ROWS.invertY, false, 1), true);
  assert.equal(stepValue(SETTING_ROWS.invertY, true, -1), false);
  assert.equal(cycleValue(SETTING_ROWS.quality, 'ultra'), 'auto');
  assert.equal(cycleValue(SETTING_ROWS.invertY, true), false);
  // Aim feel (Mouse & Aim): one choice row, Classic / Steady, walked by Left / Right and Enter like its neighbours.
  assert.deepEqual(SETTING_ROWS.aimFeel.options.map((o) => [o.value, o.label]), [['classic', 'Classic'], ['steady', 'Steady']]);
  assert.equal(SETTING_ROWS.aimFeel.kind, 'choice');
  assert.equal(stepValue(SETTING_ROWS.aimFeel, 'classic', 1), 'steady');
  assert.equal(stepValue(SETTING_ROWS.aimFeel, 'steady', 1), 'steady', 'an end stop');
  assert.equal(stepValue(SETTING_ROWS.aimFeel, 'steady', -1), 'classic');
  assert.equal(cycleValue(SETTING_ROWS.aimFeel, 'classic'), 'steady');
  assert.equal(cycleValue(SETTING_ROWS.aimFeel, 'steady'), 'classic');
  assert.equal(formatValue(SETTING_ROWS.aimFeel, 'steady'), 'Steady');
  // Gun feel: no row and no note (polish 5: Heavy is the only feel).
  assert.equal(SETTING_ROWS.gunFeel, undefined);
  assert.equal(SETTING_NOTES.gunFeel, undefined);
  assert.equal(cycleValue(SETTING_ROWS.hudSize, 'medium'), 'large');
  // Styles: every style once, all ten in one line.
  assert.deepEqual([...STYLE_ORDER].sort(), [...CROSSHAIR_STYLES].sort());
  assert.equal(STYLE_ORDER[0], 'auto');
  assert.equal(stepValue(SETTING_ROWS.crosshairStyle, 'chevron', 1), 't');
  assert.equal(stepValue(SETTING_ROWS.crosshairStyle, 'auto', -1), 'auto');
  // Colours: the six presets in order; a custom colour steps back onto them.
  const presets = Object.keys(CROSSHAIR_COLORS);
  assert.equal(stepValue(SETTING_ROWS.crosshairColor, 'white', 1), presets[1]);
  assert.equal(stepValue(SETTING_ROWS.crosshairColor, presets[5], 1), presets[5]);
  assert.equal(stepValue(SETTING_ROWS.crosshairColor, '#123456', -1), presets[5]);
  assert.equal(stepValue(SETTING_ROWS.crosshairColor, '#123456', 1), presets[0]);
  // Values as the page writes them.
  assert.equal(formatValue(SETTING_ROWS.fov, 103), '103°');
  assert.equal(formatValue(SETTING_ROWS.volMaster, 0.8), '80%');
  assert.equal(formatValue(SETTING_ROWS.sensitivity, 1), '1.00');
  assert.equal(formatValue(SETTING_ROWS.adsSensitivity, 1), '1.00x');
  assert.equal(formatValue(SETTING_ROWS.crosshairSize, 9), '9 px');
  assert.equal(sliderFraction(SETTING_ROWS.fov, 70), 0);
  assert.equal(sliderFraction(SETTING_ROWS.fov, 110), 1);
});

test('settings: the sensitivity line runs on a log curve: 1.00 in the middle, every 0.05 up to 2 its own pixel, 1.30 a sure drag', () => {
  const s = SETTING_ROWS.sensitivity;
  assert.equal(s.curve, 'log');
  assert.equal(s.min, 0.1, 'the range is the one core/settings.js validates');
  assert.equal(s.max, 10);
  assert.equal(sliderFraction(s, 0.1), 0);
  assert.ok(Math.abs(sliderFraction(s, 1) - 0.5) < 1e-9, 'the default sits in the middle');
  assert.equal(sliderFraction(s, 10), 1);
  assert.equal(sliderValueAt(s, 0.5), 1);
  assert.equal(sliderValueAt(s, 0), 0.1);
  assert.equal(sliderValueAt(s, 1), 10);
  // Every value a drag can land on is on the 0.05 grid and maps back to itself.
  for (let v = 0.1; v <= 3.0001; v += 0.05) {
    const n = Math.round(v * 100) / 100;
    assert.equal(sliderValueAt(s, sliderFraction(s, n)), n, `${n} round-trips`);
  }
  // On the line (SLIDER_U wide at 1366 x 768) every 0.05 from 0.1 to 2 has at least one whole pixel,
  // and 1.30 has more than one and a half: the drag that went 1.00 -> 2.75 in 26 px now goes to about 1.8.
  for (let v = 0.1; v < 2; v += 0.05) {
    const n = Math.round(v * 100) / 100;
    const gap = (sliderFraction(s, n + 0.05) - sliderFraction(s, n)) * SLIDER_U;
    assert.ok(gap >= 1, `${n} -> ${n + 0.05}: ${gap.toFixed(2)} px`);
  }
  const zone = (sliderFraction(s, 1.325) - sliderFraction(s, 1.275)) * SLIDER_U;
  assert.ok(zone >= 1.5, `1.30 spans ${zone.toFixed(2)} px`);
  const after26 = sliderValueAt(s, sliderFraction(s, 1) + 26 / SLIDER_U);
  assert.ok(after26 < 2, `26 px from 1.00 reaches ${after26}`);
  // A stored value is shown where it is, never rewritten: past an end the handle stands at that end.
  assert.equal(sliderFraction(s, 0.05), 0);
  // Aim sensitivity stays linear, and fine.
  assert.equal(SETTING_ROWS.adsSensitivity.curve, 'linear');
  assert.ok(((sliderFraction(SETTING_ROWS.adsSensitivity, 0.85) - sliderFraction(SETTING_ROWS.adsSensitivity, 0.8)) * SLIDER_U) >= 5);
});

test('settings: a slider takes a typed value: units, commas and the range, rounded to its fine step', () => {
  const s = SETTING_ROWS.sensitivity;
  assert.equal(parseTyped(s, '1.3'), 1.3);
  assert.equal(parseTyped(s, ' 1,30 '), 1.3);
  assert.equal(parseTyped(s, '1.234'), 1.23, 'a typed sensitivity keeps two decimals');
  assert.equal(parseTyped(s, '.5'), 0.5);
  assert.equal(parseTyped(s, '20'), 10, 'kept inside the range core/settings.js allows');
  assert.equal(parseTyped(s, '0'), 0.1);
  assert.equal(parseTyped(s, 'fast'), null);
  assert.equal(parseTyped(s, ''), null);
  assert.equal(parseTyped(s, '1.2.3'), null);
  assert.equal(parseTyped(SETTING_ROWS.volMaster, '50'), 0.5, 'a percent row reads its number as percent');
  assert.equal(parseTyped(SETTING_ROWS.volMaster, '35%'), 0.35);
  assert.equal(parseTyped(SETTING_ROWS.volMaster, '150'), 1);
  assert.equal(parseTyped(SETTING_ROWS.fov, '95°'), 95);
  assert.equal(parseTyped(SETTING_ROWS.fov, '95.4'), 95);
  assert.equal(parseTyped(SETTING_ROWS.adsSensitivity, '0.8x'), 0.8);
  assert.equal(parseTyped(SETTING_ROWS.crosshairSize, '9 px'), 9);
  // A typed percentage is what is kept: the crosshair's opacities are stored in 5 % steps.
  assert.equal(parseTyped(SETTING_ROWS.crosshairOpacity, '33'), 0.35);
  for (const key of ['crosshairOpacity', 'crosshairOutlineOpacity', 'crosshairSize', 'crosshairThickness', 'crosshairGap', 'crosshairDotSize']) {
    for (let n = 0; n <= 100; n += 1) {
      const typed = parseTyped(SETTING_ROWS[key], String(n));
      assert.equal(cleanCrosshairValue(key, typed), typed, `${key}: typed ${n} shows what is stored`);
    }
  }
  // What the field starts with: the number as the row shows it.
  assert.equal(typedText(s, 1.3), '1.30');
  assert.equal(typedText(SETTING_ROWS.volMaster, 0.8), '80');
  assert.equal(typedText(SETTING_ROWS.fov, 103), '103');
  assert.equal(typedText(SETTING_ROWS.adsSensitivity, 0.8), '0.80');
});

test('settings: each row knows its default, from core/settings.js', () => {
  const defaults = createSettings({}).defaults;
  for (const c of SETTINGS_CATEGORIES) for (const key of c.rows) if (SETTING_ROWS[key].kind !== 'action' && SETTING_ROWS[key].kind !== 'code') assert.ok(key in defaults, key);
  assert.equal(isDefault(1, defaults.sensitivity), true);
  assert.equal(isDefault(1.3, defaults.sensitivity), false);
  assert.equal(isDefault(0.8 + 1e-9, 0.8), true, 'a float a hair off is still the default');
  assert.equal(isDefault('auto', defaults.quality), true);
  assert.equal(isDefault('low', defaults.quality), false);
});

// ---------------------------------------------------------------- Controls ---
test('controls: one list in four groups, Combat first with Reload third; one action a row; every action in exactly one row', () => {
  assert.deepEqual(CONTROL_GROUPS.map((t) => t.label), ['Combat', 'Movement', 'Weapons', 'Interface']);
  assert.equal(HOLD_GROUP.label, 'Hold or toggle');
  const groups = controlRows(bindingRows());
  const seen = new Map();
  for (const g of CONTROL_GROUPS) {
    for (const row of groups[g.id]) {
      assert.ok(row.actions.length <= 1, `${row.id}: one action a row`);
      for (const a of row.actions) seen.set(a.action, [...(seen.get(a.action) || []), g.id]);
    }
  }
  for (const def of ACTIONS) assert.equal((seen.get(def.action) || []).length, 1, `${def.action}: ${JSON.stringify(seen.get(def.action))}`);
  const labels = (id) => groups[id].map((r) => r.label);
  assert.deepEqual(labels('combat'), ['Fire', 'Aim down sights', 'Reload', 'Quick knife', 'Frag', 'Tactical', 'Inspect weapon']);
  assert.equal(groups.combat.at(-1).id, 'inspect', 'inspect closes the Combat group');
  assert.deepEqual(capsOf(groups.combat.at(-1)).map((c) => c.key), ['I', 'Y'], 'inspect defaults to I, second slot Y (M3)');
  assert.equal(groups.combat[2].id, 'reload', 'Reload is the third line of the list');
  assert.deepEqual(labels('movement'), ['Move forward', 'Strafe left', 'Move back', 'Strafe right', 'Sprint', 'Crouch / Slide', 'Jump', 'Lean left', 'Lean right', 'Look']);
  assert.deepEqual(labels('weapons'), ['Primary', 'Sidearm', 'Knife', 'Switch weapon', 'Next weapon', 'Previous weapon', 'Zoom in', 'Zoom out']);
  assert.deepEqual(labels('interface'), ['Scoreboard', 'Chat (all)', 'Chat (team)', 'Ping', 'Push to talk (team voice)', 'Loadout', 'Mute sound', 'Fullscreen toggle', 'Spectate next player', 'Pause', 'Interact (vending)', 'Flashlight']);
  assert.equal(groups.movement.at(-1).fixed, 'Mouse');
  assert.equal(groups.interface.find((r) => r.id === 'pause').fixed, 'Esc');
  // Notes are sentences.
  assert.equal(groups.movement[4].note, 'Press again while sprinting for a tactical sprint.');
  assert.equal(groups.combat[4].note, 'Tap to ready/cook, hold to aim, release to throw.');
  assert.equal(groups.weapons[6].note, 'Sniper scope only.');
  // An action this page does not know is never lost: it joins Interface.
  const extra = controlRows([...bindingRows(), { action: 'mystery', label: 'Mystery', note: '', group: 'zzz', rebindable: true, codes: ['KeyK'], keys: ['K'], alsoOn: [] }]);
  assert.ok(extra.interface.some((r) => r.actions.some((a) => a.action === 'mystery')));
});

test('controls: a row always has its two key slots (an open one is "+"); a key that serves two actions is marked on every row that has it', () => {
  const b = { ...DEFAULT_BINDINGS, reload: ['KeyR', 'KeyX'], forward: ['KeyW', 'ArrowUp'] };
  const groups = controlRows(bindingRows(b, { reload: ['Switch weapon'], swap: ['Reload'] }));
  const reload = groups.combat.find((r) => r.id === 'reload');
  assert.deepEqual(capsOf(reload).map((c) => [c.action, c.slot, c.code, c.warn]), [['reload', 0, 'KeyR', false], ['reload', 1, 'KeyX', true]]);
  const swap = groups.weapons.find((r) => r.id === 'swap');
  assert.deepEqual(capsOf(swap).map((c) => [c.code, c.warn]), [['KeyX', true], ['', false]], 'the open second slot is always there');
  const jump = groups.movement.find((r) => r.id === 'jump');
  assert.deepEqual(capsOf(jump).map((c) => [c.slot, c.code]), [[0, 'Space'], [1, '']]);
  const bare = controlRows(bindingRows({ ...DEFAULT_BINDINGS, jump: [] }));
  assert.deepEqual(capsOf(bare.movement.find((r) => r.id === 'jump')).map((c) => [c.slot, c.code]), [[0, ''], [1, '']]);
  assert.deepEqual([...conflictGroups(groups)].sort(), ['combat', 'weapons']);
  assert.equal(conflictGroups(controlRows(bindingRows())).size, 0);
});

test('controls: hold or toggle, the last group of the list: aim, crouch, lean and sprint', () => {
  assert.deepEqual(HOLD_ROWS.map((r) => [r.key, r.label, r.options.map((o) => o.label).join('/')]), [
    ['adsToggle', 'Aim', 'Hold/Toggle'],
    ['crouchToggle', 'Crouch', 'Hold/Toggle'],
    ['leanToggle', 'Lean', 'Hold/Toggle'],
    ['sprintToggle', 'Sprint', 'Hold/Tap'],
  ]);
});

// ---------------------------------------------------------------- the page ---
test('backdrop: Settings and Controls stand on the scene, like the Pause: no scrim, no engine blur; outside a match on their own flyover', () => {
  for (const name of ['settings', 'controls', 'pause']) assert.deepEqual(panelBackdrop(name), { scrim: false, blur: false }, name);
  for (const name of ['loadout', 'join', 'profile', 'signin']) assert.deepEqual(panelBackdrop(name), { scrim: true, blur: true }, name);
  // Over the menu or the lobby the page flies the same map itself, so the screen's own loop pauses.
  assert.equal(coversFlyover('settings'), true);
  assert.equal(coversFlyover('controls'), true);
  assert.ok(COVERING_PANELS.includes('settings') && COVERING_PANELS.includes('controls'));
  assert.equal(groundMap({ state: 'menu', stored: '1' }), MENU_FLYOVER_MAPS[1 % MENU_FLYOVER_MAPS.length]);
  assert.equal(groundMap({ state: 'menu', stored: null }), MENU_FLYOVER_MAPS[0]);
  assert.equal(groundMap({ state: 'lobby', roomMap: 'sandhaven', stored: '1' }), 'sandhaven');
  assert.equal(groundMap({ state: 'live', roomMap: 'drydock' }), null, 'a match is its own ground');
});

test('sheet: hairlines and one brass tick; motion by opacity and transform only; no glass; phones and short screens have their own layout', () => {
  // Post-merge (Tier 5.5) gentle.css ends with the profile tail, whose own rules carry
  // `backdrop-filter: none` resets (profile.css:35,301-302 pre-merge) — the no-glass census
  // over the whole merged sheet would flag those resets, so scope it to the gentle rules.
  const sheet = css('client/src/ui/shell/gentle.css').slice(0, css('client/src/ui/shell/gentle.css').indexOf('.sh-modal.sh-prof'));
  assert.doesNotMatch(sheet, /backdrop-filter/);
  for (const m of sheet.matchAll(/transition(?:-property)?\s*:\s*([^;]+);/g)) {
    for (const part of m[1].split(',')) {
      const prop = part.trim().split(/\s+/)[0];
      assert.ok(['opacity', 'transform', 'none', 'visibility'].includes(prop), `transition on ${prop}`);
    }
  }
  assert.match(sheet, /@media \(max-width: 999px\)/, 'below 1000 px wide');
  assert.match(sheet, /@media \(max-height: 560px\)/, 'a phone on its side, and a portal frame (907 x 510, firstrun-1)');
  assert.match(sheet, /:root\[data-input='touch'\][^{]*\.sh-gentle__foot/, 'touch keeps a Back it can tap, without the key cap');
  // The HUD preview scales once: its own figure sizes follow --sh-k as the shell's do (.sh-root), and
  // the transform carries only the HUD size, so names and labels (already times --sh-k) are not scaled twice.
  assert.match(sheet, /\.sh-gentle__hud\s*\{[^}]*--bl-size-hud-l:\s*calc\(46px \* var\(--sh-k\)\)[^}]*--bl-size-hud-m:\s*calc\(28px \* var\(--sh-k\)\)/);
  for (const sel of ['.sh-gentle__hudtop', '.sh-gentle__hudgun']) {
    const body = sheet.match(new RegExp(`\\${sel}\\s*\\{([^}]*)\\}`))[1];
    assert.match(body, /transform:[^;]*var\(--g-hud\)/, sel);
    assert.doesNotMatch(body, /--sh-k/, `${sel} scales by the HUD size alone`);
  }
  // The old sheets' rules are gone with their markup.
  const panels = css('client/src/ui/shell/panels.css');
  assert.doesNotMatch(panels, /\.sh-settings__|\.sh-keys__|\.sh-keys\b/);
});

test('gentle foot: keyboard focus draws a ring, not a colour change alone (CRITIQUE 1.21)', () => {
  const sheet = css('client/src/ui/shell/gentle.css');
  // The shared row rule drops the browser outline; the foot has no tick of its own, so its
  // :focus-visible must put a ring back (like the licences link).
  const rules = [...sheet.matchAll(/([^{}]*\.sh-gentle__foot:focus-visible[^{}]*)\{([^{}]*)\}/g)].map((m) => m[2]);
  const rings = rules.flatMap((body) => [...body.matchAll(/(?:^|;)\s*outline\s*:\s*([^;]+);/g)].map((m) => m[1].trim()));
  assert.ok(rings.some((value) => !/^(none|0)\b/.test(value)), 'the foot keeps a visible focus ring');
});

test('touch: the quiet lines, the licences, the foot and the Controls key lines keep a 44 px floor; the desktop heights stay', () => {
  const sheet = css('client/src/ui/shell/gentle.css');
  // While touch drives the shell (core/input writes <html data-input>), each tappable line reaches the
  // shell's floor, whatever its dense desktop height.
  const touchRules = [...sheet.matchAll(/:root\[data-input='touch'\]([^{]*)\{([^}]*)\}/g)];
  for (const sel of ['.sh-gentle__item--quiet', '.sh-gentle__licences', '.sh-gentle__foot', '.sh-gentle__row--key .sh-gentle__line']) {
    const rule = touchRules.find(([, sels, body]) => sels.includes(sel) && /min-height:\s*calc\(44 \* var\(--u\)\)/.test(body));
    assert.ok(rule, `${sel}: a touch floor of 44 u`);
  }
  // The desktop heights are unchanged: a quiet line 36 u, a key line 40 u, and the foot and the
  // licences a word on its line (their own padding and line height, no floor of their own).
  const base = (sel) => sheet.match(new RegExp(`\\n\\${sel}\\s*\\{([^}]*)\\}`))[1];
  assert.match(base('.sh-gentle__item--quiet'), /height:\s*calc\(36 \* var\(--u\)\)/);
  assert.doesNotMatch(base('.sh-gentle__item--quiet'), /min-height/);
  assert.match(base('.sh-gentle__row--key .sh-gentle__line'), /min-height:\s*calc\(40 \* var\(--u\)\)/);
  assert.doesNotMatch(base('.sh-gentle__licences'), /min-height/);
  const foot = [...sheet.matchAll(/\n\.sh-gentle__foot\s*\{([^}]*)\}/g)].map((m) => m[1]).find((body) => /bottom:/.test(body));
  assert.doesNotMatch(foot, /min-height/);
});

test('settings and controls panels: gentle pages, no old dialog; Esc steps back in Settings and lets Controls close at the top', opts, async () => {
  const dom = installDom();
  try {
    const { createSettingsPanel } = await import('../client/src/ui/shell/panelSettings.js');
    const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
    const { ACTIONS, DEFAULT_BINDINGS } = await import('../client/src/core/bindings.js');
    const events = createEventBus();
    const values = {
      quality: 'auto', fov: 103, volMaster: 0.8, sensitivity: 1, adsSensitivity: 1, invertY: false, gamepadSensitivity: 1, touchSensitivity: 1,
      crosshairStyle: 'auto', crosshairColor: 'white', crosshairOutline: true, crosshairDot: false, hudSize: 'medium', adsToggle: false,
      crouchToggle: false, leanToggle: false, sprintToggle: true, loadout: { primary: 'kr7' },
    };
    const rows = ACTIONS.map((def) => ({
      action: def.action, label: def.label, note: def.note || '', group: def.group, rebindable: true,
      codes: (DEFAULT_BINDINGS[def.action] || []).slice(), keys: (DEFAULT_BINDINGS[def.action] || []).slice(), alsoOn: [],
    }));
    rows.splice(4, 0, { action: 'look', label: 'Look', note: '', group: 'move', rebindable: false, codes: [], keys: ['Mouse'], alsoOn: [] });
    rows.push({ action: 'pause', label: 'Pause', note: '', group: 'ui', rebindable: false, codes: ['Escape'], keys: ['Esc'], alsoOn: [] });
    const ctx = {
      events,
      settings: { get: (k) => values[k], defaults: createSettings({}).defaults },
      app: { getState: () => 'menu' },
      input: { isTouchEnabled: () => false, getDevice: () => 'kbm', getBindings: () => rows, setBinding() {}, isBindableCode: () => true, clearBinding() {}, resetBindings() {} },
      audio: { play() {} },
    };
    const shell = { closePanel() {}, toast() {} };
    const settings = createSettingsPanel(ctx, shell);
    settings.show();
    assert.ok(settings.el.querySelector('.sh-gentle'), 'Settings builds the gentle page');
    assert.equal(settings.el.querySelector('.sh-dialog'), null, 'not the old dialog');
    settings.openCategory('graphics');
    assert.equal(settings.onEscape(), true, 'Esc steps back from a category');
    assert.equal(settings.onEscape(), false, 'on the categories Esc lets the shell close the page');
    settings.hide();
    settings.dispose();
    const controls = createControlsPanel(ctx, shell);
    controls.show();
    assert.ok(controls.el.querySelector('.sh-gentle'), 'Controls builds the gentle page');
    assert.equal(controls.el.querySelector('.sh-dialog'), null, 'not the old dialog');
    assert.equal(controls.onEscape(), false, 'at the top Esc lets the shell close the page');
    controls.hide();
    controls.dispose();
  } finally {
    dom.restore();
  }
});

test('motion: every transition and animation on the page is 160-220 ms on the one ease-out curve; it leaves on it too', () => {
  // Full merged sheet (Tier 5.5): the appended tails' motion is judged here too, per-token —
  // the whole-sheet doesNotMatch(/--bl-dur-fast/) would flag a token *definition*, so assert
  // on motion declarations instead (shorthand AND longhands): no declaration may name the
  // fast duration or an ease-in curve. (The column tail's one dur-fast use was a tick
  // transition, retokened to dur-base when this census first covered the merged sheet.)
  const sheet = css('client/src/ui/shell/gentle.css');
  const motionDecls = [...sheet.matchAll(/(?:transition|animation|transition-duration|animation-duration|transition-timing-function|animation-timing-function)\s*:\s*([^;]+);/g)].map((m) => m[1]);
  for (const v of motionDecls) {
    assert.doesNotMatch(v, /--bl-dur-fast/, `no 120 ms motion: ${v.trim()}`);
    assert.doesNotMatch(v, /--bl-ease-in\b/, `no ease-in: ${v.trim()}`);
  }
  // The tokens these name: --bl-dur-base 180 ms, --bl-dur-slow 220 ms, --bl-ease an ease-out (CONTRACT 10.2).
  const contract = read('docs/CONTRACT.md');
  assert.match(contract, /--bl-dur-base: 180ms;/);
  assert.match(contract, /--bl-dur-slow: 220ms;/);
  assert.match(contract, /--bl-ease: cubic-bezier\(0\.2, 0\.7, 0\.2, 1\);/);
  const decls = [...sheet.matchAll(/(transition|animation)\s*:\s*([^;]+);/g)];
  assert.ok(decls.length >= 6);
  for (const [, prop, value] of decls) {
    if (value.trim() === 'none') continue;
    // Exempt, and only these: the "Press a key…" pulse (a waiting cue, not a transition) and the
    // ground's still hiding the moment its flyover covers it (0 s, after a delay).
    if (/sh-gentle-listen/.test(value) || /^visibility 0s linear/.test(value.trim())) continue;
    for (const part of value.split(',')) {
      assert.match(part, /var\(--bl-dur-(base|slow)\)/, `${prop}: ${part.trim()}`);
      assert.match(part, /var\(--bl-ease\)/, `${prop}: ${part.trim()}`);
    }
  }
  // The shell fades a leaving panel with --bl-ease-in; this page leaves on the same ease-out.
  assert.match(sheet, /\.sh-modal--gentle\.is-leaving \.sh-block\s*\{[^}]*transition-timing-function:\s*var\(--bl-ease\)/);
});

test('GPU-cheap drawing: no inset box-shadow, conic gradient or polygon clip in the page (each is a 50-70 ms shader compile the first time on the HD 4000)', () => {
  const sheet = css('client/src/ui/shell/gentle.css');
  assert.doesNotMatch(sheet, /box-shadow:[^;]*\binset\b/, 'an inset box-shadow (lines are borders or 1 px backgrounds)');
  assert.doesNotMatch(sheet, /conic-gradient/, 'a conic gradient');
  assert.doesNotMatch(sheet, /clip-path:\s*polygon/, 'a polygon clip (the notch is drawn with background lines)');
  // The notch is still there: its diagonal and the four hairlines as backgrounds of the tiles and keys.
  const notch = sheet.match(/\.sh-gentle__tile::before,\s*\.sh-gentle__key::before\s*\{([^}]*)\}/)[1];
  assert.match(notch, /to bottom right/);
  assert.equal((notch.match(/linear-gradient\(var\(--g-line\), var\(--g-line\)\)/g) || []).length, 4);
});

test('a row out of the window\'s view is neither laid out nor drawn until it scrolls in', () => {
  const sheet = css('client/src/ui/shell/gentle.css');
  const row = sheet.match(/\n\.sh-gentle__row\s*\{([^}]*)\}/)[1];
  assert.match(row, /content-visibility:\s*auto/);
  assert.match(row, /contain-intrinsic-size:\s*auto calc\(46 \* var\(--u\)\)/);
});
