// Settings and Controls v3, "a gentle flow" (owner-approved 2026-11-20; CONTRACT 9.12): the pure
// model the two panels are built from (client/src/ui/shell/settingsModel.js), the backdrop they
// stand on, and their sheet. Keyboard and gamepad parity is checked in a real browser by
// tools/settings-nav-check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTING_KEYS } from '../client/src/core/settings.js';
import { ACTIONS, DEFAULT_BINDINGS, keyLabel } from '../client/src/core/bindings.js';
import { HUD_SIZES } from '../shared/hudSize.js';
import { CROSSHAIR_STYLES, CROSSHAIR_COLORS } from '../shared/crosshair.js';
import { SETTING_NOTES } from '../client/src/ui/shell/copy.js';
import { panelBackdrop } from '../client/src/ui/shell/model.js';
import { COVERING_PANELS, coversFlyover, MENU_FLYOVER_MAPS } from '../client/src/ui/shell/livingPlate.js';
import {
  SETTINGS_CATEGORIES, SETTING_ROWS, HOLD_ROWS, visibleRows, stepValue, cycleValue, rowNote, moreNote,
  STYLE_ORDER, STYLES_SHOWN, CONTROL_TABS, controlRows, conflictTabs, summaryRows, SUMMARY, capsOf, sliderFraction, formatValue, groundMap,
} from '../client/src/ui/shell/settingsModel.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const css = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '');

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
test('settings: six categories first, like the Pause, each opening on one or two essentials', () => {
  assert.deepEqual(SETTINGS_CATEGORIES.map((c) => c.label), ['Graphics', 'Sound', 'Mouse & Aim', 'Crosshair', 'HUD', 'Accessibility']);
  for (const c of SETTINGS_CATEGORIES) {
    assert.ok(c.essentials.length >= 1 && c.essentials.length <= 2, `${c.id}: ${c.essentials.length} essentials`);
    for (const key of [...c.essentials, ...c.more]) assert.ok(SETTING_ROWS[key], `${c.id}: ${key} has a row`);
  }
  const cat = (id) => SETTINGS_CATEGORIES.find((c) => c.id === id);
  assert.deepEqual(cat('graphics').essentials, ['quality']);
  assert.deepEqual(cat('crosshair').essentials, ['crosshairStyle', 'crosshairColor']);
  assert.deepEqual(cat('access').more, ['cameraShake'], 'Accessibility keeps Camera shake behind More options');
  // Camera shake: a 0-100% slider (off is none; the device's reduced-motion preference sets where it starts).
  assert.equal(SETTING_ROWS.cameraShake.label, 'Camera shake');
  assert.deepEqual([SETTING_ROWS.cameraShake.kind, SETTING_ROWS.cameraShake.min, SETTING_ROWS.cameraShake.max], ['slider', 0, 1]);
  assert.equal(SETTING_ROWS.cameraShake.format(0), 'Off');
  assert.equal(SETTING_ROWS.cameraShake.format(0.5), '50%');
});

test('settings: every preference has exactly one home; hold or toggle lives in Controls, the read-outs and Scope surround in HUD', () => {
  const homes = new Map();
  const add = (key, where) => homes.set(key, [...(homes.get(key) || []), where]);
  for (const c of SETTINGS_CATEGORIES) for (const key of [...c.essentials, ...c.more]) if (SETTING_ROWS[key].kind !== 'action') add(key, c.id);
  for (const r of HOLD_ROWS) add(r.key, 'controls');
  for (const key of SETTING_KEYS) {
    if (key === 'callsign' || key === 'loadout' || key === 'bindings') continue;
    assert.deepEqual((homes.get(key) || []).length, 1, `${key} is in ${JSON.stringify(homes.get(key) || [])}`);
  }
  const where = (key) => homes.get(key)[0];
  for (const key of ['adsToggle', 'crouchToggle', 'leanToggle', 'sprintToggle']) assert.equal(where(key), 'controls', key);
  for (const key of ['hudSize', 'showFps', 'showPing', 'scopeSurround']) assert.equal(where(key), 'hud', key);
  for (const key of ['sensitivity', 'adsSensitivity', 'invertY', 'touchSensitivity', 'gamepadSensitivity']) assert.equal(where(key), 'mouse', key);
  // HUD size is HUD's essential: Small, Medium, Large from shared/hudSize.js.
  assert.deepEqual(SETTINGS_CATEGORIES.find((c) => c.id === 'hud').essentials, ['hudSize']);
  assert.deepEqual(SETTING_ROWS.hudSize.options.map((o) => o.value), [...HUD_SIZES]);
  assert.deepEqual(SETTING_ROWS.hudSize.options.map((o) => o.label), ['Small', 'Medium', 'Large']);
});

test('settings: one calm explanation line per row (about 64 characters), and quality still names the next map load', () => {
  for (const c of SETTINGS_CATEGORIES) {
    for (const key of [...c.essentials, ...c.more]) {
      const line = rowNote(key, () => undefined);
      assert.ok(typeof line === 'string' && line.length > 10, `${key}: "${line}"`);
      assert.ok(line.length <= 64, `${key}: ${line.length} characters is more than one line`);
    }
  }
  for (const r of HOLD_ROWS) for (const v of [true, false]) assert.ok(rowNote(r.key, () => v).length <= 64, r.key);
  assert.match(SETTING_NOTES.quality, /next map load/);
  // The colour line names the colour in use.
  assert.match(rowNote('crosshairColor', (k) => (k === 'crosshairColor' ? 'cyan' : undefined)), /^Cyan\. /);
  assert.match(rowNote('crosshairColor', (k) => (k === 'crosshairColor' ? '#123456' : undefined)), /^Custom #123456\. /);
  // Sprint explains the mode it is in.
  assert.match(rowNote('sprintToggle', () => true), /^Tap/);
  assert.match(rowNote('sprintToggle', () => false), /^Hold/);
});

test('settings: More options hides the rest until asked for; device rows only with the device; sub rows only while their switch is on', () => {
  const values = { crosshairOutline: true, crosshairDot: false };
  const get = (k) => values[k];
  const keys = (rows) => rows.map((r) => r.key);
  const none = { touch: false, gamepad: false };
  assert.deepEqual(keys(visibleRows('mouse', { more: false, devices: none, get })), ['sensitivity']);
  assert.deepEqual(keys(visibleRows('mouse', { more: true, devices: none, get })), ['sensitivity', 'adsSensitivity', 'invertY']);
  assert.deepEqual(keys(visibleRows('mouse', { more: true, devices: { touch: true, gamepad: false }, get })), ['sensitivity', 'adsSensitivity', 'invertY', 'touchSensitivity', 'touchButtonOpacity', 'touchButtonSize']);
  assert.deepEqual(keys(visibleRows('mouse', { more: true, devices: { touch: false, gamepad: true }, get })), ['sensitivity', 'adsSensitivity', 'invertY', 'gamepadSensitivity']);
  const xh = visibleRows('crosshair', { more: true, devices: none, get });
  assert.ok(keys(xh).includes('crosshairOutlineOpacity'), 'Outline is on: its opacity shows');
  assert.equal(xh.find((r) => r.key === 'crosshairOutlineOpacity').sub, true);
  assert.ok(!keys(xh).includes('crosshairDotSize'), 'the dot is off: no Dot size');
  values.crosshairDot = true;
  values.crosshairOutline = false;
  const xh2 = keys(visibleRows('crosshair', { more: true, devices: none, get }));
  assert.ok(xh2.includes('crosshairDotSize') && xh2.indexOf('crosshairDotSize') === xh2.indexOf('crosshairDot') + 1, 'Dot size stands under Centre dot');
  assert.ok(!xh2.includes('crosshairOutlineOpacity'));
  assert.deepEqual(keys(visibleRows('crosshair', { more: false, devices: none, get })), ['crosshairStyle', 'crosshairColor']);
  // The quiet note on the More line of Mouse & Aim says where the device rows are.
  assert.match(moreNote('mouse', none), /touch|gamepad/i);
  assert.equal(moreNote('mouse', { touch: true, gamepad: true }), '');
  assert.equal(moreNote('sound', none), '');
  for (const d of [none, { touch: true, gamepad: false }, { touch: false, gamepad: true }]) assert.ok(moreNote('mouse', d).length <= 64);
});

test('settings: Left / Right step a value and stop at the ends; Enter (pad A) cycles a choice round', () => {
  assert.equal(stepValue(SETTING_ROWS.fov, 103, 1), 104);
  assert.equal(stepValue(SETTING_ROWS.fov, 110, 1), 110);
  assert.equal(stepValue(SETTING_ROWS.volMaster, 0.8, -1), 0.79);
  assert.equal(stepValue(SETTING_ROWS.volMaster, 0, -1), 0);
  assert.equal(stepValue(SETTING_ROWS.sensitivity, 1, 1), 1.05);
  assert.equal(stepValue(SETTING_ROWS.quality, 'auto', 1), 'low');
  assert.equal(stepValue(SETTING_ROWS.quality, 'ultra', 1), 'ultra');
  assert.equal(stepValue(SETTING_ROWS.invertY, false, 1), true);
  assert.equal(stepValue(SETTING_ROWS.invertY, true, -1), false);
  assert.equal(cycleValue(SETTING_ROWS.quality, 'ultra'), 'auto');
  assert.equal(cycleValue(SETTING_ROWS.invertY, true), false);
  assert.equal(cycleValue(SETTING_ROWS.hudSize, 'medium'), 'large');
  // Styles: the five shown first after Auto, then the four behind +4; every style once.
  assert.deepEqual([...STYLE_ORDER].sort(), [...CROSSHAIR_STYLES].sort());
  assert.deepEqual(STYLE_ORDER.slice(0, STYLES_SHOWN), ['auto', 'dot', 'plus', 'plusdot', 'circledot', 'chevron']);
  assert.equal(stepValue(SETTING_ROWS.crosshairStyle, 'chevron', 1), STYLE_ORDER[STYLES_SHOWN]);
  assert.equal(stepValue(SETTING_ROWS.crosshairStyle, 'auto', -1), 'auto');
  // Colours: the six presets in order; a custom colour steps back onto them.
  const presets = Object.keys(CROSSHAIR_COLORS);
  assert.equal(stepValue(SETTING_ROWS.crosshairColor, 'white', 1), presets[1]);
  assert.equal(stepValue(SETTING_ROWS.crosshairColor, presets[5], 1), presets[5]);
  assert.equal(stepValue(SETTING_ROWS.crosshairColor, '#123456', -1), presets[5]);
  assert.equal(stepValue(SETTING_ROWS.crosshairColor, '#123456', 1), presets[0]);
  // Values as the mockup writes them.
  assert.equal(formatValue(SETTING_ROWS.fov, 103), '103°');
  assert.equal(formatValue(SETTING_ROWS.volMaster, 0.8), '80%');
  assert.equal(formatValue(SETTING_ROWS.sensitivity, 1), '1.00');
  assert.equal(formatValue(SETTING_ROWS.adsSensitivity, 1), '1.00x');
  assert.equal(formatValue(SETTING_ROWS.crosshairSize, 9), '9 px');
  assert.equal(sliderFraction(SETTING_ROWS.fov, 70), 0);
  assert.equal(sliderFraction(SETTING_ROWS.fov, 110), 1);
});

// ---------------------------------------------------------------- Controls ---
test('controls: four categories of at most six rows; every action in exactly one row; Lean with Movement', () => {
  assert.deepEqual(CONTROL_TABS.map((t) => t.label), ['Movement', 'Combat', 'Weapons', 'Interface']);
  const tabs = controlRows(bindingRows());
  const seen = new Map();
  for (const t of CONTROL_TABS) {
    assert.ok(tabs[t.id].length <= 6, `${t.id}: ${tabs[t.id].length} rows`);
    for (const row of tabs[t.id]) for (const a of row.actions) seen.set(a.action, [...(seen.get(a.action) || []), t.id]);
  }
  for (const def of ACTIONS) assert.equal((seen.get(def.action) || []).length, 1, `${def.action}: ${JSON.stringify(seen.get(def.action))}`);
  const labels = (id) => tabs[id].map((r) => r.label);
  assert.deepEqual(labels('movement'), ['Move', 'Look', 'Sprint', 'Crouch / Slide', 'Jump', 'Lean']);
  assert.deepEqual(labels('combat'), ['Fire', 'Aim down sights', 'Reload', 'Melee', 'Lethal', 'Tactical']);
  assert.deepEqual(labels('weapons'), ['Primary weapon', 'Secondary weapon', 'Melee weapon', 'Switch weapon', 'Next / previous weapon', 'Zoom in / out']);
  assert.deepEqual(labels('interface'), ['Scoreboard', 'Chat (all)', 'Chat (team)', 'Loadout', 'Mute sound', 'Pause']);
  const move = tabs.movement[0];
  assert.deepEqual(move.actions.map((a) => a.action), ['forward', 'left', 'back', 'right'], 'W A S D in that order');
  assert.equal(tabs.movement[1].fixed, 'Mouse');
  assert.equal(tabs.interface[5].fixed, 'Esc');
  // Notes are sentences.
  assert.equal(tabs.movement[2].note, 'Press again while sprinting for a tactical sprint.');
  assert.equal(tabs.combat[4].note, 'Hold to cook.');
  // An action this page does not know is never lost: it joins Interface.
  const extra = controlRows([...bindingRows(), { action: 'mystery', label: 'Mystery', note: '', group: 'zzz', rebindable: true, codes: ['KeyK'], keys: ['K'], alsoOn: [] }]);
  assert.ok(extra.interface.some((r) => r.actions.some((a) => a.action === 'mystery')));
});

test('controls: each key is its own cap; a second key shows; a key that serves two actions is marked on every row that has it', () => {
  const b = { ...DEFAULT_BINDINGS, reload: ['KeyR', 'KeyX'], forward: ['KeyW', 'ArrowUp'] };
  const tabs = controlRows(bindingRows(b, { reload: ['Switch weapon'], swap: ['Reload'] }));
  const reload = tabs.combat.find((r) => r.id === 'reload');
  assert.deepEqual(capsOf(reload).map((c) => [c.action, c.slot, c.code, c.warn]), [['reload', 0, 'KeyR', false], ['reload', 1, 'KeyX', true]]);
  const swap = tabs.weapons.find((r) => r.id === 'swap');
  assert.deepEqual(capsOf(swap).map((c) => [c.code, c.warn]), [['KeyX', true]]);
  // A pair row: the first keys on the first line, the second keys on the second line under them.
  const move = tabs.movement[0];
  const caps = capsOf(move);
  assert.deepEqual(caps.filter((c) => c.line === 0).map((c) => c.code), ['KeyW', 'KeyA', 'KeyS', 'KeyD']);
  assert.deepEqual(caps.filter((c) => c.line === 1).map((c) => [c.action, c.code]), [['forward', 'ArrowUp']]);
  // With room for more: the open slots are offered (the selected row only).
  const open = capsOf(move, { open: true });
  assert.deepEqual(open.filter((c) => c.line === 1).map((c) => [c.action, c.code || '+']), [['forward', 'ArrowUp'], ['left', '+'], ['back', '+'], ['right', '+']]);
  const sprintOpen = capsOf(tabs.movement[2], { open: true });
  assert.deepEqual(sprintOpen.map((c) => [c.slot, c.line, c.code || '+']), [[0, 0, 'ShiftLeft'], [1, 0, '+']], 'a one-action row keeps its second slot inline');
  // An action with no key at all still has a slot to bind.
  const bare = controlRows(bindingRows({ ...DEFAULT_BINDINGS, jump: [] }));
  assert.deepEqual(capsOf(bare.movement.find((r) => r.id === 'jump')).map((c) => [c.slot, c.code]), [[0, '']]);
  // The categories holding a duplicate carry a dot.
  assert.deepEqual([...conflictTabs(tabs)].sort(), ['combat', 'weapons']);
  assert.equal(conflictTabs(controlRows(bindingRows())).size, 0);
});

test('controls: the summary shows the eight keys most people need, from the bindings, with the pad beside them only when one is present', () => {
  assert.deepEqual(SUMMARY.map((s) => s.label), ['Move', 'Jump', 'Crouch', 'Sprint', 'Aim', 'Fire', 'Reload', 'Lean']);
  const rows = summaryRows(bindingRows());
  assert.equal(rows.isDefault, true);
  assert.deepEqual(rows.rows[0].keys, ['W', 'A', 'S', 'D']);
  assert.deepEqual(rows.rows.map((r) => r.pad), ['Left stick', 'A', 'B', 'L3', 'LT', 'RT', 'X', 'LB  RB']);
  const changed = summaryRows(bindingRows({ ...DEFAULT_BINDINGS, reload: ['KeyT'] }));
  assert.equal(changed.isDefault, false);
  assert.deepEqual(changed.rows[6].keys, ['T']);
  // The default codes the summary compares with are the game's own.
  for (const s of SUMMARY) for (const a of s.actions) assert.ok(DEFAULT_BINDINGS[a], a);
});

test('controls: hold or toggle, moved here from Settings: aim, crouch, lean and sprint', () => {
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
  const sheet = css('client/src/ui/shell/gentle.css');
  assert.doesNotMatch(sheet, /backdrop-filter/);
  for (const m of sheet.matchAll(/transition(?:-property)?\s*:\s*([^;]+);/g)) {
    for (const part of m[1].split(',')) {
      const prop = part.trim().split(/\s+/)[0];
      assert.ok(['opacity', 'transform', 'none', 'visibility'].includes(prop), `transition on ${prop}`);
    }
  }
  assert.match(sheet, /@media \(max-width: 999px\)/, 'below 1000 px wide');
  assert.match(sheet, /@media \(max-height: 500px\)/, 'a phone on its side');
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
  for (const f of ['panelSettings.js', 'panelControls.js']) {
    const src = read(`client/src/ui/shell/${f}`);
    assert.doesNotMatch(src, /\bdialog\(/, `${f} builds the gentle page, not the old dialog`);
    assert.match(src, /onEscape\(\)/, `${f}: Esc and pad B step back one level`);
  }
});
