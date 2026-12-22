// Persisted user settings (ctx.settings, CONTRACT 9.1). Every value is
// validated on the way in, whether it comes from the UI, from another module
// or from an old / hand-edited localStorage entry.

import { EV } from '../../../shared/events.js';
import { sanitizeName } from '../../../shared/protocol.js';
import { sanitizeLoadout, loadoutsEqual, DEFAULT_LOADOUT } from '../../../shared/loadouts.js';
import { CROSSHAIR_FIELDS, cleanCrosshairValue } from '../../../shared/crosshair.js';
import { SCOPE_SURROUND } from '../../../shared/scope.js';
import { AIM_FEELS, AIM_FEEL_DEFAULT } from '../../../shared/aimFeel.js';
import { GUN_FEELS, GUN_FEEL_DEFAULT } from '../../../shared/gunFeel.js';
import { HUD_SIZES, HUD_SIZE_DEFAULT } from '../../../shared/hudSize.js';
import { cleanBindings, defaultBindings, migrateBindingDefaults } from './bindings.js';

/** @typedef {import('../../../shared/types.js').Settings} Settings */

export const SETTINGS_KEY = 'unkneel.settings.v1';
/** Where builds before the rename to UNKNEEL kept the settings: read once when the new key is empty. */
export const LEGACY_SETTINGS_KEY = 'breachline.settings.v1';
const SAVE_DELAY_MS = 250;
/**
 * Version of the stored record (`_v`). Version 2 moved the default FOV from 90 to 103: a stored
 * fov that is still exactly the old default was never chosen by the player, so it follows.
 * Version 3 moved the default scope surround from 0.55 to SCOPE_SURROUND.def (0.8) the same way.
 * Version 4 made Steady the default aim feel and sets it once on every older record: F8 (a dev aid,
 * gone with it) saved whichever feel was flipped last, so a stored Classic proves no choice.
 * Version 5 unbound mute by default (M is the map in many shooters): a stored mute list that is exactly
 * the old default ['KeyM'] was never chosen, so it becomes []; any other list is the player's own.
 * Version 6 made Heavy the only gun feel (polish 5: the owner's A/B found Current and Heavy the same):
 * every older record gets gunFeel 'heavy' whatever it held.
 * Version 7 hid the ping by default (firstmin-1: the HUD shows it by itself only while it is slow,
 * hud/netstat.js): a stored showPing true is exactly the old default, never a choice, so it goes off.
 * Version 8 moved the default Music volume from 0.7 to 0.35 (the reactive in-match music, 9.11, plays under the
 * gunfire by default): a stored volMusic that is still exactly the old default follows.
 * Version 10 moves the untouched old binding defaults once (bindings.migrateBindingDefaults):
 * team chat KeyY -> KeyU, inspect gains KeyY, ping KeyT -> Mouse1/KeyZ, only where the new
 * codes are free; a player's own lists, empty included, are kept.
 */
export const SETTINGS_VERSION = 10;
const OLD_DEFAULT_MUSIC = 0.7;
export const DEFAULT_FOV = 103;
const OLD_DEFAULT_FOV = 90;
const OLD_DEFAULT_SCOPE_SURROUND = 0.55;
/** `reset()` never touches these: they are identity, not preferences. */
const KEEP_ON_RESET = new Set(['callsign', 'loadout']);

const num = (min, max, def) => ({
  def,
  clean(v) {
    // Range inputs hand over strings; accept anything that is a finite number.
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  },
});
const bool = (def) => ({ def, clean: (v) => (typeof v === 'boolean' ? v : def) });
const oneOf = (list, def) => ({ def, clean: (v) => (list.includes(v) ? v : def) });

/** The crosshair entries come from shared/crosshair.js, which also owns the share code. */
const CROSSHAIR_SCHEMA = Object.fromEntries(
  CROSSHAIR_FIELDS.map((f) => [f.key, { def: f.def, clean: (v) => cleanCrosshairValue(f.key, v) }]),
);

/** key -> { def, clean(value) -> valid value }. The key order is the Settings typedef's. */
const SCHEMA = {
  callsign: { def: '', clean: (v) => sanitizeName(v) || '' },
  loadout: { def: { ...DEFAULT_LOADOUT }, clean: (v) => sanitizeLoadout(v) },
  sensitivity: num(0.1, 10, 1),
  adsSensitivity: num(0.2, 2, 1),
  invertY: bool(false),
  touchSensitivity: num(0.2, 4, 1),
  touchButtonOpacity: num(0.2, 1, 0.72),
  touchButtonSize: num(48, 88, 64),
  gamepadSensitivity: num(0.2, 4, 1),
  // Radial stick deadzones (input/math.js gamepadFrame): the defaults are the old hardcoded 0.18 / 0.12.
  gamepadDeadzoneMove: num(0, 0.4, 0.18),
  gamepadDeadzoneLook: num(0, 0.4, 0.12),
  fov: num(70, 110, DEFAULT_FOV),
  volMaster: num(0, 1, 0.8),
  volEffects: num(0, 1, 1),
  volAmbience: num(0, 1, 0.7),
  volMusic: num(0, 1, 0.35),
  volUi: num(0, 1, 0.8),
  muted: bool(false),
  // Fullscreen (2026-12-07): the game asks for the whole screen when a match starts, and the F key
  // toggles it. Off for the players who would rather have the browser's own window.
  fullscreen: bool(true),
  quality: oneOf(['auto', 'low', 'medium', 'high', 'ultra'], 'auto'),
  fpsCap: oneOf([0, 60, 30], 0),
  adsToggle: bool(false),
  crouchToggle: bool(false),
  leanToggle: bool(false), // peek & fire: hold to lean (default) or press to latch a side
  showFps: bool(true),
  // Off: the HUD shows the ping only while the connection is slow (firstmin-1); on: always.
  showPing: bool(true),
  // The killcam (7.5): a death replays from the killer's eyes until the respawn; off, the death camera alone.
  killcam: bool(true),
  // How large the HUD is drawn: Small, Medium (the default) or Large.
  hudSize: oneOf(HUD_SIZES, HUD_SIZE_DEFAULT),
  // Tap sprint once and keep sprinting while moving forward (the PC shooter default); false = hold.
  sprintToggle: bool(true),
  // An edge glow on enemy soldiers so they read against busy backgrounds.
  enemyHighlight: oneOf(['off', 'subtle', 'strong'], 'subtle'),
  enemyColor: oneOf(['red', 'yellow', 'magenta'], 'red'),
  // Steady weapon-light beam instead of its threat flicker (render/flashlight.js); OS reduced motion does the same.
  reducedFlashes: bool(false),
  ...CROSSHAIR_SCHEMA,
  scopeSurround: num(SCOPE_SURROUND.min, SCOPE_SURROUND.max, SCOPE_SURROUND.def),
  // How shots and the sniper scope are drawn (shared/aimFeel.js): the calmer Steady (the default), or Classic.
  aimFeel: oneOf(AIM_FEELS, AIM_FEEL_DEFAULT),
  // What the local player sees and hears of their own gun (shared/gunFeel.js): Heavy, the only feel (version 6).
  gunFeel: oneOf(GUN_FEELS, GUN_FEEL_DEFAULT),
  // Team voice (PROTOCOL 38): both off by default; `voice` is the only key that may open the
  // microphone (client/src/voice/voiceChat.js, loaded on first enable, never at boot).
  voice: bool(false),
  voiceOpenMic: bool(false),
  bindings: { def: defaultBindings(), clean: (v) => cleanBindings(v) },
};

export const SETTING_KEYS = Object.freeze(Object.keys(SCHEMA));

const same = (a, b) => {
  if (!a || typeof a !== 'object') return a === b;
  if (Object.prototype.hasOwnProperty.call(a, 'primary')) return loadoutsEqual(a, b);
  return JSON.stringify(a) === JSON.stringify(b);
};
/** Values are plain data: objects (loadout, bindings with their arrays) are copied deeply. */
const copy = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

/**
 * @param {object} opts
 * @param {{getItem(k: string): string|null, setItem(k: string, v: string): void}|null} [opts.storage]
 * @param {import('../../../shared/events.js').EventBus} [opts.events]
 * @param {{quality?: string|null, mute?: boolean, touch?: boolean|null}} [opts.params] URL overrides (never persisted)
 * @param {(source: string, err: any) => void} [opts.reportError]
 * @param {boolean} [opts.touch] the device is a touch screen (the tests' way in; else detected below)
 * @param {{addEventListener?(type: string, fn: (e: any) => void): void, removeEventListener?(type: string, fn: (e: any) => void): void}|null} [opts.target] where the `storage` event is heard (default: window)
 */
export function createSettings({ storage = null, events = null, params = null, reportError = () => {}, touch, target = typeof window !== 'undefined' ? window : null } = {}) {
  /** @type {Record<string, any>} */
  const defaults = {};
  for (const key of SETTING_KEYS) defaults[key] = copy(SCHEMA[key].def);
  // Aim is toggle on a touch device (CONTRACT 7.7): one thumb holds the stick and one the fire
  // button, so hold-to-aim would ask for a third finger. The same rule input.js uses to show the
  // touch layer, ?touch=1 / ?touch=0 over it. A stored value is always the player's own, so a
  // record written before this default keeps its hold.
  const touchDevice = touch ?? (params?.touch === true || (params?.touch !== false && !!globalThis.matchMedia?.('(pointer: coarse)').matches));
  if (touchDevice) defaults.adsToggle = true;
  Object.freeze(defaults);

  /** @type {Record<string, any>} what is persisted */
  const values = {};
  /** Keys this tab wrote since load: a storage event never overwrites them (CONTRACT 9.1). */
  const dirty = new Set();
  let stored = null;
  let migrated = false;
  try {
    let raw = storage ? storage.getItem(SETTINGS_KEY) : null;
    if (!raw && storage) {
      raw = storage.getItem(LEGACY_SETTINGS_KEY);
      migrated = !!raw;
    }
    stored = raw ? JSON.parse(raw) : null;
  } catch (err) {
    reportError('settings', err);
  }
  for (const key of SETTING_KEYS) {
    const has = stored && typeof stored === 'object' && Object.prototype.hasOwnProperty.call(stored, key);
    values[key] = has ? SCHEMA[key].clean(stored[key]) : copy(defaults[key]);
  }
  // migrations of records written by older builds
  const storedVersion = stored && typeof stored === 'object' && Number.isInteger(stored._v) ? stored._v : 1;
  // A record from a newer build (a downgraded tab, a stale cached build): keep the keys this build
  // does not know and its higher version. Its migrations already ran there, so writing our version
  // back would make them run twice on the next visit, and dropping its keys loses them for good.
  const forward = {};
  let forwardVersion = 0;
  const keepForward = (record) => {
    if (!record || typeof record !== 'object' || !Number.isInteger(record._v) || record._v <= SETTINGS_VERSION) return;
    forwardVersion = record._v;
    for (const [k, v] of Object.entries(record)) if (k !== '_v' && !Object.prototype.hasOwnProperty.call(SCHEMA, k)) forward[k] = v;
  };
  keepForward(stored);
  if (storedVersion < 2 && values.fov === OLD_DEFAULT_FOV) values.fov = DEFAULT_FOV;
  if (storedVersion < 3 && values.scopeSurround === OLD_DEFAULT_SCOPE_SURROUND) values.scopeSurround = SCOPE_SURROUND.def;
  if (storedVersion < 4) values.aimFeel = AIM_FEEL_DEFAULT;
  if (storedVersion < 5 && values.bindings.mute.join() === 'KeyM') values.bindings.mute = [];
  if (storedVersion < 6) values.gunFeel = GUN_FEEL_DEFAULT;
  if (storedVersion < 7 && stored?.showPing === true) values.showPing = false;
  if (storedVersion < 8 && values.volMusic === OLD_DEFAULT_MUSIC) values.volMusic = SCHEMA.volMusic.def;
  if (storedVersion < 10) values.bindings = migrateBindingDefaults(values.bindings);
  // An older record is written back at once with its version, so each migration runs once.
  const upgraded = !!stored && typeof stored === 'object' && storedVersion < SETTINGS_VERSION;

  /** Session-only values from the URL; an explicit set() of the same key ends the override. */
  const overrides = {};
  if (params && params.quality) overrides.quality = SCHEMA.quality.clean(params.quality);
  if (params && params.mute) overrides.muted = true;

  let saveTimer = null;
  function flush() {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
    if (!storage) return;
    try {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ ...forward, ...values, _v: Math.max(SETTINGS_VERSION, forwardVersion) }));
    } catch (err) {
      // Private mode / quota: settings then simply last for the session.
      reportError('settings', err);
    }
  }
  // Settings found under the former name move to the new key at once (the old entry is left as it is);
  // a record of an older version is rewritten at once, migrated.
  if (migrated || upgraded) flush();
  function scheduleSave() {
    if (saveTimer !== null) return;
    saveTimer = setTimeout(flush, SAVE_DELAY_MS);
    saveTimer.unref?.();
  }

  const effective = (key) => (Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : values[key]);

  function get(key) {
    return copy(effective(key));
  }

  function getAll() {
    /** @type {any} */
    const out = {};
    for (const key of SETTING_KEYS) out[key] = copy(effective(key));
    return out;
  }

  function write(key, value, dropOverride) {
    const prev = copy(effective(key));
    values[key] = value;
    dirty.add(key);
    if (dropOverride) delete overrides[key];
    scheduleSave();
    const now = effective(key);
    if (!same(prev, now)) events?.emit(EV.SETTINGS_CHANGED, { key, value: copy(now), prev });
  }

  /** Validates / clamps, persists (debounced) and emits SETTINGS_CHANGED when the value changed. */
  function set(key, value) {
    if (!Object.prototype.hasOwnProperty.call(SCHEMA, key)) {
      reportError('settings', new Error(`unknown setting "${key}"`));
      return;
    }
    write(key, SCHEMA[key].clean(value), true);
  }

  /** Every key back to its default except callsign and loadout. URL overrides stay in force. */
  function reset() {
    for (const key of SETTING_KEYS) {
      if (KEEP_ON_RESET.has(key)) continue;
      write(key, copy(defaults[key]), false);
    }
  }

  // Another tab wrote the record: adopt every key this tab has not dirtied since load, per-key
  // last-writer-wins for untouched keys. Adopting never writes back, so tabs cannot echo each other.
  function onStorage(e) {
    if (!e || e.key !== SETTINGS_KEY || typeof e.newValue !== 'string') return;
    let record;
    try {
      record = JSON.parse(e.newValue);
    } catch (err) {
      reportError('settings', err);
      return;
    }
    if (!record || typeof record !== 'object') return;
    keepForward(record);
    for (const key of SETTING_KEYS) {
      if (dirty.has(key) || !Object.prototype.hasOwnProperty.call(record, key)) continue;
      const prev = copy(effective(key));
      values[key] = SCHEMA[key].clean(record[key]);
      const now = effective(key);
      if (!same(prev, now)) events?.emit(EV.SETTINGS_CHANGED, { key, value: copy(now), prev });
    }
  }
  const listening = !!(storage && target && typeof target.addEventListener === 'function');
  if (listening) target.addEventListener('storage', onStorage);

  const offs = [];
  if (events) {
    offs.push(events.on(EV.UI_SET_SETTING, (p) => p && set(p.key, p.value)));
    offs.push(events.on(EV.UI_RESET_SETTINGS, () => reset()));
  }

  return {
    /**
     * A session-only value, as a URL override is (never saved; an explicit set() of the key ends it).
     * Taken before boot, so it is announced to nobody (a portal's starting preset, 9.14).
     */
    override(key, value) {
      if (Object.prototype.hasOwnProperty.call(SCHEMA, key)) overrides[key] = SCHEMA[key].clean(value);
    },
    defaults: /** @type {Settings} */ (defaults),
    get,
    getAll,
    set,
    reset,
    flush,
    dispose() {
      flush();
      if (listening && typeof target.removeEventListener === 'function') target.removeEventListener('storage', onStorage);
      for (const off of offs) off();
    },
  };
}
