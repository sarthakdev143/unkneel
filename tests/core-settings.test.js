// ctx.settings: validation, persistence, change events, reset, URL overrides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettings, SETTINGS_KEY, LEGACY_SETTINGS_KEY, SETTING_KEYS, SETTINGS_VERSION, DEFAULT_FOV } from '../client/src/core/settings.js';
import { EV, createEventBus } from '../shared/events.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { SCOPE_SURROUND } from '../shared/scope.js';
import { HUD_SIZES, HUD_SIZE_DEFAULT, hudSizeScale } from '../shared/hudSize.js';
import { createFakeStorage } from './support/fakeStorage.js';

// Domain adapter over the shared fake storage (Tier 5.4 tail): seed is a settings record
// JSON-stored under SETTINGS_KEY; read() parses it back. Writes are counted (echo guard).
function memoryStorage(initial) {
  const storage = createFakeStorage(initial ? { [SETTINGS_KEY]: JSON.stringify(initial) } : {}, { countWrites: true });
  return { ...storage, read: () => JSON.parse(storage.map.get(SETTINGS_KEY) || 'null') };
}

function memoryTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    dispatch(type, event) { for (const fn of listeners.get(type) || []) fn(event); },
  };
}

function make(opts = {}) {
  const events = createEventBus();
  const changes = [];
  events.on(EV.SETTINGS_CHANGED, (p) => changes.push({ ...p }));
  const storage = opts.storage || memoryStorage(opts.stored);
  const settings = createSettings({ storage, events, params: opts.params || null, touch: opts.touch, target: opts.target });
  return { settings, events, changes, storage };
}

test('defaults cover every key of the Settings typedef', () => {
  const { settings } = make();
  assert.deepEqual(SETTING_KEYS, [
    'callsign', 'loadout', 'sensitivity', 'adsSensitivity', 'invertY', 'touchSensitivity', 'touchButtonOpacity', 'touchButtonSize', 'gamepadSensitivity', 'gamepadDeadzoneMove', 'gamepadDeadzoneLook', 'fov', 'volMaster', 'volEffects', 'volAmbience', 'volMusic', 'volUi',
    'muted', 'fullscreen', 'quality', 'fpsCap', 'adsToggle', 'crouchToggle', 'leanToggle', 'showFps', 'showPing', 'killcam', 'hudSize', 'sprintToggle', 'enemyHighlight', 'enemyColor', 'reducedFlashes',
    'crosshairStyle', 'crosshairColor', 'crosshairSize', 'crosshairThickness', 'crosshairGap', 'crosshairOutline',
    'crosshairOutlineOpacity', 'crosshairDot', 'crosshairDotSize', 'crosshairOpacity', 'crosshairDynamic', 'crosshairHitColor',
    'scopeSurround', 'aimFeel', 'gunFeel', 'voice', 'voiceOpenMic', 'bindings',
  ]);
  const all = settings.getAll();
  assert.equal(all.leanToggle, false, 'hold to lean by default');
  settings.set('leanToggle', true);
  assert.equal(settings.get('leanToggle'), true);
  settings.set('leanToggle', 'yes');
  assert.equal(settings.get('leanToggle'), false, 'anything but a boolean is the default');
  assert.equal(all.enemyColor, 'red', 'the outline is red unless a player picks a colour they can see better');
  settings.set('enemyColor', 'yellow');
  assert.equal(settings.get('enemyColor'), 'yellow');
  settings.set('enemyColor', 'green');
  assert.equal(settings.get('enemyColor'), 'red', 'an unknown colour falls back to the default, like every choice');
  assert.equal(all.callsign, '');
  assert.deepEqual(all.loadout, { ...DEFAULT_LOADOUT });
  assert.equal(all.sensitivity, 1);
  assert.equal(all.touchSensitivity, 1);
  assert.equal(all.touchButtonOpacity, 0.72);
  assert.equal(all.touchButtonSize, 64);
  assert.equal(all.gamepadSensitivity, 1);
  assert.equal(all.gamepadDeadzoneMove, 0.18, 'the move stick keeps its old deadzone');
  assert.equal(all.gamepadDeadzoneLook, 0.12, 'and so does the look stick');
  assert.equal(all.fov, 103);
  assert.equal(all.volMaster, 0.8);
  assert.equal(all.quality, 'auto');
  assert.equal(all.muted, false);
  assert.deepEqual(settings.defaults.loadout, { ...DEFAULT_LOADOUT });
});

test('aim: hold with a keyboard and mouse, toggle on a touch device; a stored choice is kept', () => {
  // One thumb holds the stick and one the fire button: hold-to-aim would ask a touch player for a
  // third finger, so the touch default is toggle (CONTRACT 7.7 / 10.10).
  const touch = make({ touch: true });
  assert.equal(touch.settings.get('adsToggle'), true);
  assert.equal(touch.settings.defaults.adsToggle, true, 'reset and the reset mark follow the device');
  assert.equal(make().settings.get('adsToggle'), false, 'keyboard and mouse keep hold to aim');
  assert.equal(make({ params: { touch: true } }).settings.get('adsToggle'), true, '?touch=1 (7.8)');
  assert.equal(make({ params: { touch: false } }).settings.get('adsToggle'), false, '?touch=0');
  assert.equal(make({ touch: true, stored: { adsToggle: false, _v: SETTINGS_VERSION } }).settings.get('adsToggle'), false, 'a stored false is a choice');
  touch.settings.set('adsToggle', false);
  assert.equal(touch.settings.get('adsToggle'), false);
  touch.settings.reset();
  assert.equal(touch.settings.get('adsToggle'), true, 'reset on touch: toggle again');
});

test('aim feel: Steady unless Classic is picked; anything else is Steady; a reset brings Steady back', () => {
  const { settings, changes } = make();
  assert.equal(settings.get('aimFeel'), 'steady', 'a fresh guest gets Steady');
  assert.equal(settings.defaults.aimFeel, 'steady');
  settings.set('aimFeel', 'classic');
  assert.equal(settings.get('aimFeel'), 'classic');
  assert.deepEqual(changes.at(-1), { key: 'aimFeel', value: 'classic', prev: 'steady' }, 'announced: the game and HUD apply it at once');
  settings.set('aimFeel', 'b');
  assert.equal(settings.get('aimFeel'), 'steady');
  settings.set('aimFeel', 'classic');
  settings.reset();
  assert.equal(settings.get('aimFeel'), 'steady');
  assert.equal(make({ stored: { aimFeel: 'classic', _v: SETTINGS_VERSION } }).settings.get('aimFeel'), 'classic', 'kept across visits');
  assert.equal(make({ stored: { aimFeel: 'loud', _v: SETTINGS_VERSION } }).settings.get('aimFeel'), 'steady');
});

test('migration (version 4): Steady once for every record written before it, whatever it held; a Classic picked after it stays', () => {
  assert.ok(SETTINGS_VERSION >= 4);
  // F8 saved whichever feel was flipped last: a stored Classic is no proof of a choice.
  for (const stored of [{ aimFeel: 'classic', _v: 3 }, { aimFeel: 'classic', _v: 2 }, { aimFeel: 'classic' }, { aimFeel: 'steady', _v: 3 }]) {
    assert.equal(make({ stored }).settings.get('aimFeel'), 'steady', JSON.stringify(stored));
  }
  // The migrated record is written back at once, so the move happens once.
  const storage = memoryStorage({ aimFeel: 'classic', sensitivity: 2.5, _v: 3 });
  const first = make({ storage });
  assert.equal(first.settings.get('aimFeel'), 'steady');
  assert.deepEqual([storage.read().aimFeel, storage.read()._v, storage.read().sensitivity], ['steady', SETTINGS_VERSION, 2.5], 'written with its new version, the rest kept');
  assert.equal(first.changes.length, 0, 'a load announces nothing');
  // From then on the player's choice holds: Classic picked, saved, and read back on the next visit.
  first.settings.set('aimFeel', 'classic');
  first.settings.flush();
  assert.deepEqual([storage.read().aimFeel, storage.read()._v], ['classic', SETTINGS_VERSION]);
  assert.equal(make({ storage }).settings.get('aimFeel'), 'classic', 'a Classic chosen after the migration persists');
  assert.equal(make({ storage }).settings.get('aimFeel'), 'classic', 'and keeps persisting');
  // Settings saved under the former name are migrated the same way.
  const map = new Map([[LEGACY_SETTINGS_KEY, JSON.stringify({ aimFeel: 'classic', _v: 3 })]]);
  const legacy = createSettings({ storage: { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, v) } });
  assert.equal(legacy.get('aimFeel'), 'steady');
  assert.equal(JSON.parse(map.get(SETTINGS_KEY)).aimFeel, 'steady');
  // A fresh guest has nothing stored: Steady, and nothing written until something is set.
  const fresh = memoryStorage();
  assert.equal(make({ storage: fresh }).settings.get('aimFeel'), 'steady');
  assert.equal(fresh.read(), null);
});

test('gun feel: Heavy is the only feel (polish 5: the owner heard no difference); anything stored or set reads Heavy; a reset keeps it', () => {
  const { settings } = make();
  assert.equal(settings.get('gunFeel'), 'heavy', 'a fresh guest gets Heavy');
  assert.equal(settings.defaults.gunFeel, 'heavy');
  for (const v of ['current', 'Heavy', 'loud', '', null, 1, true]) {
    settings.set('gunFeel', v);
    assert.equal(settings.get('gunFeel'), 'heavy', String(v));
  }
  settings.reset();
  assert.equal(settings.get('gunFeel'), 'heavy', 'a reset keeps Heavy');
  assert.equal(make({ stored: { gunFeel: 'current', _v: SETTINGS_VERSION } }).settings.get('gunFeel'), 'heavy');
  assert.equal(make({ stored: { gunFeel: 'thump', _v: SETTINGS_VERSION } }).settings.get('gunFeel'), 'heavy');
});

test('migration (version 6, polish 5): every older record gets gunFeel heavy whatever it held, and is written back once with the rest kept', () => {
  assert.ok(SETTINGS_VERSION >= 6);
  for (const held of ['current', 'heavy', undefined, 'junk']) {
    const stored = { aimFeel: 'classic', sensitivity: 2.5, fov: 95, _v: 5 };
    if (held !== undefined) stored.gunFeel = held;
    const storage = memoryStorage(stored);
    const { settings } = make({ storage });
    assert.equal(settings.get('gunFeel'), 'heavy', String(held));
    assert.deepEqual([settings.get('aimFeel'), settings.get('sensitivity'), settings.get('fov')], ['classic', 2.5, 95], 'the rest is kept');
    assert.deepEqual([storage.read().gunFeel, storage.read()._v], ['heavy', SETTINGS_VERSION], `${held}: written back at once, migrated`);
  }
  // An up-to-date record is not rewritten on load.
  const storage = memoryStorage({ gunFeel: 'heavy', aimFeel: 'classic', _v: SETTINGS_VERSION });
  const before = JSON.stringify(storage.read());
  make({ storage });
  assert.equal(JSON.stringify(storage.read()), before);
  // An old record still takes the earlier migrations too.
  const old = make({ stored: { aimFeel: 'classic', gunFeel: 'current', _v: 3 } }).settings;
  assert.deepEqual([old.get('aimFeel'), old.get('gunFeel')], ['steady', 'heavy']);
});

test('FPS and ping are visible on a fresh HUD; saved opt-outs survive a reload', () => {
  const { settings } = make();
  const saved = make({ stored: { showPing: false, showFps: false, _v: SETTINGS_VERSION } });
  for (const key of ['showPing', 'showFps']) {
    assert.equal(settings.get(key), true, key);
    assert.equal(settings.defaults[key], true, key);
    assert.equal(saved.settings.get(key), false, key);
  }
});

test('migration (version 7): only pre-v7 records with the original ping default migrate to off', () => {
  assert.ok(SETTINGS_VERSION >= 7);
  for (const v of [6, 3, undefined]) {
    const storage = memoryStorage({ showPing: true, showFps: true, sensitivity: 2.5, _v: v });
    const { settings: s } = make({ storage });
    assert.equal(s.get('showPing'), false, `a v${v} record's on was the default, never a choice`);
    assert.deepEqual([s.get('showFps'), s.get('sensitivity')], [true, 2.5], 'the rest is kept');
    assert.deepEqual([storage.read().showPing, storage.read()._v], [false, SETTINGS_VERSION], 'written back at once');
  }
  assert.equal(make({ stored: { showPing: true, _v: 7 } }).settings.get('showPing'), true, 'turned on since: kept');
  assert.equal(make({ stored: { showPing: false, _v: 6 } }).settings.get('showPing'), false);
});

// bounty (9.11): the reactive in-match music plays under the gunfire; Music is 35 % by default. A stored 0.7 is the old
// default, never a choice: it follows; anything else is the player's own.
test('migration (version 8): Music is 35 % by default; a stored 70 % that is only the old default follows; a choice is kept', () => {
  assert.ok(SETTINGS_VERSION >= 8);
  const { settings } = make();
  assert.equal(settings.get('volMusic'), 0.35);
  assert.equal(settings.defaults.volMusic, 0.35);
  for (const v of [7, 3, undefined]) {
    const storage = memoryStorage({ volMusic: 0.7, volMaster: 0.5, _v: v });
    const { settings: s } = make({ storage });
    assert.equal(s.get('volMusic'), 0.35, `a v${v} record's 0.7 was the default`);
    assert.equal(s.get('volMaster'), 0.5, 'the rest is kept');
    assert.deepEqual([storage.read().volMusic, storage.read()._v], [0.35, SETTINGS_VERSION], 'written back at once');
  }
  assert.equal(make({ stored: { volMusic: 0.7, _v: 8 } }).settings.get('volMusic'), 0.7, 'set to 70 % since: kept');
  assert.equal(make({ stored: { volMusic: 0.5, _v: 7 } }).settings.get('volMusic'), 0.5, 'a choice before: kept');
});

// The owner's pass (2026-12-07): the game asks for the whole screen when a match starts, and F
// toggles it. A record that never knew the switch is on (it was never a choice before).
test('migration (version 9): the fullscreen switch is on by default; a stored off is kept', () => {
  assert.equal(SETTINGS_VERSION, 10);
  const { settings } = make();
  assert.equal(settings.get('fullscreen'), true, 'a fresh guest: the game asks for the whole screen');
  assert.equal(settings.defaults.fullscreen, true);
  for (const v of [8, 3, undefined]) {
    const storage = memoryStorage({ volMaster: 0.5, _v: v });
    const { settings: s } = make({ storage });
    assert.equal(s.get('fullscreen'), true, `a v${v} record never chose it`);
    assert.equal(s.get('volMaster'), 0.5, 'the rest is kept');
    assert.equal(storage.read()._v, SETTINGS_VERSION, 'written back at once');
  }
  assert.equal(make({ stored: { fullscreen: false, _v: 9 } }).settings.get('fullscreen'), false, 'turned off since: kept');
});

test('migration (version 5, polish 3): the mute key that was only ever the default M is unbound; a player\'s own mute key is kept', () => {
  assert.ok(SETTINGS_VERSION >= 5);
  const { settings } = make();
  assert.deepEqual(settings.get('bindings').mute, [], 'a fresh guest: mute has no key (M is the map in many shooters)');
  assert.deepEqual(settings.defaults.bindings.mute, []);
  const bound = (mute, v) => make({ stored: { bindings: { ...settings.defaults.bindings, mute }, _v: v } }).settings.get('bindings').mute;
  assert.deepEqual(bound(['KeyM'], 4), [], 'exactly the old default: unbound');
  assert.deepEqual(bound(['KeyM'], undefined), [], 'a record from before versions too');
  assert.deepEqual(bound(['KeyM', 'KeyN'], 4), ['KeyM', 'KeyN'], 'a list the player made is theirs');
  assert.deepEqual(bound(['KeyN'], 4), ['KeyN']);
  assert.deepEqual(bound([], 4), []);
  assert.deepEqual(bound(['KeyM'], 5), ['KeyM'], 'M bound after the move is the player\'s choice');
  // The other bindings ride along untouched, and the record is written back once with its new version.
  const storage = memoryStorage({ bindings: { ...settings.defaults.bindings, mute: ['KeyM'], reload: ['KeyT'] }, sensitivity: 2, _v: 4 });
  const first = make({ storage }).settings;
  assert.deepEqual([first.get('bindings').mute, first.get('bindings').reload, first.get('sensitivity')], [[], ['KeyT'], 2]);
  assert.deepEqual([storage.read().bindings.mute, storage.read()._v], [[], SETTINGS_VERSION]);
  first.set('bindings', { ...first.get('bindings'), mute: ['KeyM'] });
  first.flush();
  assert.deepEqual(make({ storage }).settings.get('bindings').mute, ['KeyM'], 'and an M bound after it stays');
});

test('crosshair and scope settings: defaults and cleaning', () => {
  const { settings } = make();
  const want = {
    crosshairStyle: 'auto', crosshairColor: 'white', crosshairSize: 9, crosshairThickness: 2, crosshairGap: 3,
    crosshairOutline: true, crosshairOutlineOpacity: 0.7, crosshairDot: false, crosshairDotSize: 2,
    crosshairOpacity: 1, crosshairDynamic: true, crosshairHitColor: 'white', scopeSurround: 0.8,
  };
  for (const [key, def] of Object.entries(want)) assert.equal(settings.get(key), def, key);
  settings.set('crosshairColor', '#FF0000');
  assert.equal(settings.get('crosshairColor'), '#ff0000');
  settings.set('crosshairColor', 'mauve');
  assert.equal(settings.get('crosshairColor'), 'white');
  settings.set('crosshairSize', 50);
  assert.equal(settings.get('crosshairSize'), 20);
  settings.set('scopeSurround', 0.95);
  assert.equal(settings.get('scopeSurround'), 0.8);
  settings.set('scopeSurround', -1);
  assert.equal(settings.get('scopeSurround'), 0);
  settings.set('crosshairStyle', 'x');
  assert.equal(settings.get('crosshairStyle'), 'x');
  settings.reset();
  assert.equal(settings.get('crosshairStyle'), 'auto');
});

test('set clamps and validates, and emits only real changes', () => {
  const { settings, changes } = make();
  settings.set('fov', 500);
  assert.equal(settings.get('fov'), 110);
  settings.set('sensitivity', -1);
  assert.equal(settings.get('sensitivity'), 0.1);
  settings.set('sensitivity', '2.5');
  assert.equal(settings.get('sensitivity'), 2.5);
  settings.set('quality', 'potato');
  assert.equal(settings.get('quality'), 'auto');
  settings.set('callsign', '  <Rook>  ');
  assert.equal(settings.get('callsign'), 'Rook');
  settings.set('callsign', '!');
  assert.equal(settings.get('callsign'), '');
  settings.set('loadout', { primary: 'p9', secondary: 'judge', tactical: 'smoke' });
  assert.deepEqual(settings.get('loadout'), { primary: DEFAULT_LOADOUT.primary, secondary: 'judge', tactical: 'smoke' });
  settings.set('fov', 110);
  assert.deepEqual(changes.map((c) => c.key), ['fov', 'sensitivity', 'sensitivity', 'callsign', 'callsign', 'loadout']);
  assert.deepEqual(changes[0], { key: 'fov', value: 110, prev: 103 });
});

test('migration: a scope surround still on the old default of 0.55 moves to the new, darker default; a chosen one stays', () => {
  assert.equal(SCOPE_SURROUND.def, 0.8, 'the darkest the slider offers: the unzoomed world around the lens recedes');
  assert.equal(make({}).settings.get('scopeSurround'), SCOPE_SURROUND.def);
  assert.equal(make({ stored: { scopeSurround: 0.55, _v: 2 } }).settings.get('scopeSurround'), SCOPE_SURROUND.def, 'a version 2 record on the old default');
  assert.equal(make({ stored: { scopeSurround: 0.55 } }).settings.get('scopeSurround'), SCOPE_SURROUND.def, 'a version 1 record on the old default');
  assert.equal(make({ stored: { scopeSurround: 0.3, _v: 2 } }).settings.get('scopeSurround'), 0.3, 'a value the player picked');
  assert.equal(make({ stored: { scopeSurround: 0.55, _v: SETTINGS_VERSION } }).settings.get('scopeSurround'), 0.55, 'a new record where 0.55 was chosen on purpose');
  assert.ok(SETTINGS_VERSION >= 3);
});

test('migration: a stored FOV still on the old default of 90 moves to the new default, a chosen one stays', () => {
  assert.equal(make({ stored: { fov: 90, invertY: true } }).settings.get('fov'), DEFAULT_FOV, 'an old record with the old default');
  assert.equal(make({ stored: { fov: 95 } }).settings.get('fov'), 95, 'a value the player picked');
  assert.equal(make({ stored: { fov: 90, _v: SETTINGS_VERSION } }).settings.get('fov'), 90, 'a new record where 90 was chosen on purpose');
  const { settings, storage } = make({ stored: { fov: 90 } });
  settings.set('invertY', true);
  settings.flush();
  assert.equal(storage.read()._v, SETTINGS_VERSION, 'records are written with their version');
  assert.equal(storage.read().fov, DEFAULT_FOV);
  assert.equal(DEFAULT_FOV, 103);
});

test('getters hand out copies', () => {
  const { settings } = make();
  settings.get('loadout').primary = 'longbow';
  settings.getAll().loadout.primary = 'longbow';
  assert.equal(settings.get('loadout').primary, DEFAULT_LOADOUT.primary);
});

test('values persist and stored garbage is cleaned on load', () => {
  const first = make();
  first.settings.set('fov', 100);
  first.settings.set('invertY', true);
  first.settings.flush();
  assert.equal(first.storage.read().fov, 100);
  const second = make({ storage: first.storage });
  assert.equal(second.settings.get('fov'), 100);
  assert.equal(second.settings.get('invertY'), true);

  const dirty = make({ stored: { fov: 'wide', volMaster: 7, loadout: { primary: 'nuke' }, callsign: 'x', unknown: 1, muted: 'yes' } });
  assert.equal(dirty.settings.get('fov'), 103);
  assert.equal(dirty.settings.get('volMaster'), 1);
  assert.equal(dirty.settings.get('loadout').primary, DEFAULT_LOADOUT.primary);
  assert.equal(dirty.settings.get('callsign'), '');
  assert.equal(dirty.settings.get('muted'), false);
  const broken = createSettings({ storage: { getItem: () => '{not json', setItem() {} } });
  assert.equal(broken.get('fov'), 103);
});

test('HUD size: Medium by default, three named sizes, anything else is Medium, kept in the settings record', () => {
  const first = make();
  assert.equal(first.settings.get('hudSize'), 'medium', 'the comfortable size out of the box');
  assert.deepEqual(HUD_SIZES, ['small', 'medium', 'large']);
  first.settings.set('hudSize', 'large');
  assert.equal(first.settings.get('hudSize'), 'large');
  assert.deepEqual(first.changes.at(-1), { key: 'hudSize', value: 'large', prev: 'medium' });
  first.settings.flush();
  assert.equal(first.storage.read().hudSize, 'large', 'persisted with the other settings');
  const second = make({ storage: first.storage });
  assert.equal(second.settings.get('hudSize'), 'large', 'read back on the next visit');
  second.settings.set('hudSize', 'huge');
  assert.equal(second.settings.get('hudSize'), 'medium', 'an unknown size is the default');
  second.settings.set('hudSize', 1.2);
  assert.equal(second.settings.get('hudSize'), 'medium');
  second.settings.set('hudSize', 'small');
  second.settings.reset();
  assert.equal(second.settings.get('hudSize'), 'medium', 'reset brings Medium back');
  assert.equal(make({ stored: { hudSize: 'tiny' } }).settings.get('hudSize'), 'medium', 'stored garbage is cleaned on load');
});

test('HUD size scales: Medium is 1, Small and Large one step either side, inside 80-130%', () => {
  assert.equal(hudSizeScale('medium'), 1);
  assert.ok(hudSizeScale('small') >= 0.8 && hudSizeScale('small') < 0.95, `small ${hudSizeScale('small')}`);
  assert.ok(hudSizeScale('large') > 1.1 && hudSizeScale('large') <= 1.3, `large ${hudSizeScale('large')}`);
  for (const bad of [undefined, null, '', 'huge', 2]) assert.equal(hudSizeScale(bad), 1, `${bad} is Medium`);
  assert.equal(HUD_SIZE_DEFAULT, 'medium');
});

test('touch and gamepad preferences validate and persist in the existing settings record', () => {
  const first = make();
  first.settings.set('touchSensitivity', 8);
  first.settings.set('touchButtonOpacity', 0);
  first.settings.set('touchButtonSize', 40);
  assert.equal(first.settings.get('touchButtonSize'), 48, 'the touch buttons can shrink to 48');
  first.settings.set('touchButtonSize', 80);
  assert.equal(first.settings.get('touchButtonSize'), 80, 'the touch buttons can grow past 64');
  first.settings.set('touchButtonSize', 90);
  first.settings.set('gamepadSensitivity', 0.5);
  first.settings.flush();
  assert.deepEqual(
    ['touchSensitivity', 'touchButtonOpacity', 'touchButtonSize', 'gamepadSensitivity'].map((key) => first.storage.read()[key]),
    [4, 0.2, 88, 0.5],
  );
  const second = make({ storage: first.storage });
  assert.deepEqual(
    ['touchSensitivity', 'touchButtonOpacity', 'touchButtonSize', 'gamepadSensitivity'].map((key) => second.settings.get(key)),
    [4, 0.2, 88, 0.5],
  );
});

test('gamepad stick deadzones validate, clamp to 0..0.4 and persist', () => {
  const { settings, storage } = make();
  assert.equal(settings.get('gamepadDeadzoneMove'), 0.18);
  assert.equal(settings.get('gamepadDeadzoneLook'), 0.12);
  settings.set('gamepadDeadzoneMove', 0.3);
  settings.set('gamepadDeadzoneLook', 0.25);
  assert.equal(settings.get('gamepadDeadzoneMove'), 0.3);
  assert.equal(settings.get('gamepadDeadzoneLook'), 0.25);
  settings.set('gamepadDeadzoneMove', 1);
  assert.equal(settings.get('gamepadDeadzoneMove'), 0.4, '0.4 is the widest');
  settings.set('gamepadDeadzoneLook', -1);
  assert.equal(settings.get('gamepadDeadzoneLook'), 0, '0 is no deadzone');
  settings.set('gamepadDeadzoneLook', 'nope');
  assert.equal(settings.get('gamepadDeadzoneLook'), 0.12, 'anything else is the default');
  settings.set('gamepadDeadzoneMove', 0.05);
  settings.flush();
  const second = make({ storage });
  assert.deepEqual([second.settings.get('gamepadDeadzoneMove'), second.settings.get('gamepadDeadzoneLook')], [0.05, 0.12]);
});

test('reset restores everything except callsign and loadout, one event per changed key', () => {
  const { settings, changes } = make();
  settings.set('callsign', 'Rook');
  settings.set('loadout', { primary: 'hammer', secondary: 'judge', tactical: 'smoke' });
  settings.set('fov', 100);
  settings.set('muted', true);
  changes.length = 0;
  settings.reset();
  assert.equal(settings.get('callsign'), 'Rook');
  assert.equal(settings.get('loadout').primary, 'hammer');
  assert.equal(settings.get('fov'), 103);
  assert.equal(settings.get('muted'), false);
  assert.deepEqual(changes.map((c) => c.key).sort(), ['fov', 'muted']);
});

test('UI events write settings', () => {
  const { settings, events } = make();
  events.emit(EV.UI_SET_SETTING, { key: 'volMaster', value: 0.25 });
  assert.equal(settings.get('volMaster'), 0.25);
  events.emit(EV.UI_RESET_SETTINGS, {});
  assert.equal(settings.get('volMaster'), 0.8);
});

// CRITIQUE 24.6 residual: the spec's version paragraph drifted (it said 9, and the v8/v10 steps and
// the forward-record rule were nowhere in it). Pin the paragraph to the constant and the two steps so
// the next bump cannot drift the same way again.
test('CONTRACT states the settings version and every migration step the code runs', () => {
  const contract = readFileSync(new URL('../docs/CONTRACT.md', import.meta.url), 'utf8');
  assert.match(contract, new RegExp(`SETTINGS_VERSION\` ${SETTINGS_VERSION}:`), 'the version the spec names is the version the code carries');
  for (const step of ['older than 8', '`volMusic`', '0.7', 'older than 10', '`migrateBindingDefaults`', '`core/bindings.js`', '`chat_team`', '`inspect`', '`ping`'])
    assert.ok(contract.includes(step), `the spec names the step: ${step}`);
});

test('URL overrides apply for the session and are never persisted', () => {
  const { settings, storage } = make({ stored: { quality: 'high', muted: false }, params: { quality: 'low', mute: true } });
  assert.equal(settings.get('quality'), 'low');
  assert.equal(settings.get('muted'), true);
  settings.set('fov', 95);
  settings.flush();
  assert.equal(storage.read().quality, 'high');
  assert.equal(storage.read().muted, false);
  // An explicit choice by the player ends the override and is saved.
  settings.set('quality', 'ultra');
  settings.flush();
  assert.equal(settings.get('quality'), 'ultra');
  assert.equal(storage.read().quality, 'ultra');
});

test('rename: the settings saved under the former name are read once and moved to the new key', () => {
  assert.equal(SETTINGS_KEY, 'unkneel.settings.v1');
  assert.equal(LEGACY_SETTINGS_KEY, 'breachline.settings.v1');
  const map = new Map([[LEGACY_SETTINGS_KEY, JSON.stringify({ callsign: 'Vik', sensitivity: 2.5, _v: SETTINGS_VERSION })]]);
  const storage = { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, v) };
  const settings = createSettings({ storage });
  assert.equal(settings.get('callsign'), 'Vik');
  assert.equal(settings.get('sensitivity'), 2.5);
  assert.equal(JSON.parse(map.get(SETTINGS_KEY)).callsign, 'Vik', 'written under the new key at once');
  // The new key wins from then on, even when the old one is still there.
  map.set(SETTINGS_KEY, JSON.stringify({ ...JSON.parse(map.get(SETTINGS_KEY)), callsign: 'Rook' }));
  assert.equal(createSettings({ storage }).get('callsign'), 'Rook');
});

test('forward-version: a record from a newer build keeps its unknown keys and its version when this build writes', () => {
  const storage = memoryStorage({ _v: SETTINGS_VERSION + 1, sensitivity: 2.5, fov: 95, futureSetting: { mode: 'x' }, futureFlag: true });
  const { settings } = make({ storage });
  assert.deepEqual([settings.get('sensitivity'), settings.get('fov')], [2.5, 95], 'the keys this build knows are read');
  settings.set('volMaster', 0.5);
  settings.flush();
  const record = storage.read();
  assert.deepEqual([record.futureSetting, record.futureFlag], [{ mode: 'x' }, true], 'the newer build\'s keys are not dropped');
  assert.equal(record._v, SETTINGS_VERSION + 1, 'its version is kept, so the newer build runs no migration twice');
  assert.deepEqual([record.sensitivity, record.fov, record.volMaster], [2.5, 95, 0.5], 'this build\'s keys are written as usual');
  // A record of this version or older is written with this build's version.
  const own = memoryStorage({ _v: SETTINGS_VERSION, sensitivity: 2 });
  const mine = make({ storage: own });
  mine.settings.set('fov', 100);
  mine.settings.flush();
  assert.equal(own.read()._v, SETTINGS_VERSION);
  // Another tab's newer record merges the same way.
  const target = memoryTarget();
  const shared = memoryStorage();
  const old = make({ storage: shared, target });
  const newer = make({ storage: shared });
  newer.settings.set('sensitivity', 3);
  newer.settings.flush();
  const written = JSON.parse(shared.getItem(SETTINGS_KEY));
  shared.setItem(SETTINGS_KEY, JSON.stringify({ ...written, _v: SETTINGS_VERSION + 1, futureSetting: 'kept' }));
  target.dispatch('storage', { key: SETTINGS_KEY, newValue: shared.getItem(SETTINGS_KEY) });
  old.settings.set('fov', 100);
  old.settings.flush();
  assert.deepEqual([shared.read().futureSetting, shared.read()._v, shared.read().fov], ['kept', SETTINGS_VERSION + 1, 100]);
});

test('cross-tab: a storage event adopts the other tab\'s keys this tab has not changed, keeps this tab\'s own, and writes nothing back', () => {
  const storage = memoryStorage();
  const target = memoryTarget();
  const a = make({ storage });
  const b = make({ storage, target });
  // Both tabs start from the same store. B changes muted and saves; A then changes fov and saves
  // the whole record, silently reverting muted in storage (the clobber this fixes).
  b.settings.set('muted', true);
  b.settings.flush();
  a.settings.set('fov', 95);
  a.settings.flush();
  assert.equal(storage.read().muted, false, 'A\'s whole-record write clobbered muted in storage');
  assert.ok(storage.writes() >= 2, 'the counter counted both flushes (non-vacuous baseline for the echo guard below)');
  const writesBefore = storage.writes();
  target.dispatch('storage', { key: SETTINGS_KEY, newValue: storage.getItem(SETTINGS_KEY) });
  assert.equal(b.settings.get('fov'), 95, 'B adopts the key it never touched');
  assert.equal(b.settings.get('muted'), true, 'B keeps the key it changed');
  assert.deepEqual(b.changes.map((c) => c.key), ['muted', 'fov'], 'only the adopted key is announced');
  assert.deepEqual(b.changes.at(-1), { key: 'fov', value: 95, prev: 103 });
  assert.equal(storage.writes(), writesBefore, 'adopting does not write back (no echo loop)');
  // The next write from B carries both changes, so the other tab's value is no longer lost.
  b.settings.flush();
  assert.deepEqual([storage.read().fov, storage.read().muted], [95, true]);
  // Other keys / malformed records / disposal are ignored safely.
  target.dispatch('storage', { key: 'other.key', newValue: '{bad' });
  target.dispatch('storage', { key: SETTINGS_KEY, newValue: '{bad' });
  assert.equal(b.settings.get('fov'), 95);
  b.settings.dispose();
  a.settings.set('sensitivity', 2);
  a.settings.flush();
  target.dispatch('storage', { key: SETTINGS_KEY, newValue: storage.getItem(SETTINGS_KEY) });
  assert.equal(b.settings.get('sensitivity'), 1, 'a disposed settings object no longer listens');
});
