// Rebindable controls: the action list, the default keys, labels for key
// codes and the validation used by settings.js. Keys are KeyboardEvent.code
// values ('KeyW', 'Digit1', 'ShiftLeft'), mouse buttons are 'Mouse0'..'Mouse4'
// 'WheelUp' / 'WheelDown' are the two wheel directions. Every action holds up to two keys.
// Esc (pause) is fixed and never rebindable.

import { BUTTON } from '../../../shared/constants.js';

/**
 * @typedef {Object} ActionDef
 * @property {string} action
 * @property {string} label
 * @property {'move'|'combat'|'ui'} group
 * @property {number} [bit]   BUTTON bit while held
 * @property {string} [note]  shown under the label in the controls panel
 */

/** @type {ReadonlyArray<Readonly<ActionDef>>} display order of the Controls panel */
export const ACTIONS = Object.freeze(
  [
    { action: 'forward', label: 'Move forward', group: 'move', bit: BUTTON.FORWARD },
    { action: 'back', label: 'Move back', group: 'move', bit: BUTTON.BACK },
    { action: 'left', label: 'Strafe left', group: 'move', bit: BUTTON.LEFT },
    { action: 'right', label: 'Strafe right', group: 'move', bit: BUTTON.RIGHT },
    { action: 'sprint', label: 'Sprint', group: 'move', bit: BUTTON.SPRINT, note: 'press again while sprinting for a tactical sprint' },
    { action: 'crouch', label: 'Crouch / Slide', group: 'move', bit: BUTTON.CROUCH, note: 'press while sprinting to slide' },
    { action: 'jump', label: 'Jump', group: 'move', bit: BUTTON.JUMP },
    { action: 'fire', label: 'Fire', group: 'combat', bit: BUTTON.FIRE },
    { action: 'ads', label: 'Aim down sights', group: 'combat', bit: BUTTON.ADS },
    { action: 'reload', label: 'Reload', group: 'combat', bit: BUTTON.RELOAD },
    { action: 'weapon1', label: 'Primary weapon', group: 'combat' },
    { action: 'weapon2', label: 'Secondary weapon', group: 'combat' },
    { action: 'weapon3', label: 'Melee weapon', group: 'combat' },
    { action: 'nextWeapon', label: 'Next weapon', group: 'combat' },
    { action: 'prevWeapon', label: 'Previous weapon', group: 'combat' },
    { action: 'swap', label: 'Switch weapon', group: 'combat', note: 'back to the weapon you had before' },
    { action: 'lethal', label: 'Lethal', group: 'combat', bit: BUTTON.LETHAL, note: 'hold to cook' },
    { action: 'tactical', label: 'Tactical', group: 'combat', bit: BUTTON.TACTICAL },
    { action: 'melee', label: 'Melee', group: 'combat', bit: BUTTON.MELEE },
    { action: 'scoreboard', label: 'Scoreboard', group: 'ui' },
    { action: 'chat_all', label: 'Chat (all)', group: 'ui' },
    { action: 'chat_team', label: 'Chat (team)', group: 'ui' },
    { action: 'loadout', label: 'Loadout', group: 'ui', note: 'while dead or before the round' },
    { action: 'mute', label: 'Mute sound', group: 'ui' },
  ].map((a) => Object.freeze(a)),
);

export const ACTION_IDS = Object.freeze(ACTIONS.map((a) => a.action));
const BY_ID = new Map(ACTIONS.map((a) => [a.action, a]));
export const actionDef = (id) => BY_ID.get(id);

/**
 * Defaults follow the PC shooter convention. Ctrl is deliberately not a
 * default: Ctrl+W closes the browser tab in the middle of a slide.
 */
export const DEFAULT_BINDINGS = Object.freeze({
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  sprint: ['ShiftLeft'],
  crouch: ['KeyC'],
  jump: ['Space'],
  fire: ['Mouse0'],
  ads: ['Mouse2'],
  reload: ['KeyR'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  weapon3: ['Digit3'],
  nextWeapon: ['WheelDown'],
  prevWeapon: ['WheelUp'],
  swap: ['KeyQ'],
  lethal: ['KeyG'],
  tactical: ['KeyF'],
  melee: ['KeyV'],
  scoreboard: ['Tab'],
  chat_all: ['Enter'],
  chat_team: ['KeyY'],
  loadout: ['KeyL'],
  mute: ['KeyM'],
});

/** The slot `step` places on from `current`, wrapping round `count` slots. */
export function cycleSlot(current, step, count) {
  return (((current + step) % count) + count) % count;
}

export const MAX_KEYS_PER_ACTION = 2;
/** Codes that can never be bound (the pause key, and keys the browser or OS keeps). */
const RESERVED = new Set(['Escape', 'F5', 'F11', 'F12', 'MetaLeft', 'MetaRight', 'ContextMenu', 'Wheel']); // 'Wheel': the old single wheel code, now WheelUp / WheelDown
const CODE_RE = /^(Key[A-Z]|Digit\d|Numpad[0-9A-Za-z]+|F\d{1,2}|Arrow(Up|Down|Left|Right)|Mouse[0-4]|Wheel(Up|Down)|[A-Za-z]+(Left|Right)?|Backquote|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash)$/;

/** @param {unknown} code */
export function isBindableCode(code) {
  return typeof code === 'string' && code.length > 0 && code.length <= 24 && CODE_RE.test(code) && !RESERVED.has(code);
}

/** A fresh, deep copy of the defaults. */
export function defaultBindings() {
  /** @type {Record<string, string[]>} */
  const out = {};
  for (const id of ACTION_IDS) out[id] = DEFAULT_BINDINGS[id].slice();
  return out;
}

/**
 * Validate a stored or edited bindings object: unknown actions are dropped,
 * missing ones get their defaults, keys are checked, duplicates within an
 * action removed, at most MAX_KEYS_PER_ACTION kept. An action may be left
 * empty on purpose (an empty list stays empty).
 * @param {unknown} value
 * @returns {Record<string, string[]>}
 */
export function cleanBindings(value) {
  // Intent: a stored 'Wheel' (the old single wheel code, RESERVED above) on any action is dropped on purpose,
  // and nextWeapon / prevWeapon, which no stored value knows, get their WheelDown / WheelUp defaults.
  // weapon3 likewise gets Digit3 by default; a stored custom binding that already uses Digit3 now shares it
  // with weapon3: a duplicate the Controls panel warns about, not a key we steal.
  const out = defaultBindings();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const id of ACTION_IDS) {
    const list = /** @type {any} */ (value)[id];
    if (!Array.isArray(list)) continue;
    const keys = [];
    for (const code of list) {
      if (isBindableCode(code) && !keys.includes(code)) keys.push(code);
      if (keys.length >= MAX_KEYS_PER_ACTION) break;
    }
    out[id] = keys;
  }
  return out;
}

/**
 * Which actions share a key. Maps each action to the other actions that hold
 * at least one of its keys (ACTIONS order); actions without a conflict are
 * left out.
 * @param {Record<string, string[]>} bindings
 * @returns {Record<string, string[]>}
 */
export function bindingConflicts(bindings) {
  /** @type {Record<string, string[]>} */
  const out = {};
  for (const a of ACTION_IDS) {
    const mine = (bindings && bindings[a]) || [];
    if (mine.length === 0) continue;
    const others = ACTION_IDS.filter((b) => b !== a && ((bindings && bindings[b]) || []).some((c) => mine.includes(c)));
    if (others.length > 0) out[a] = others;
  }
  return out;
}

const NAMED = {
  Space: 'Space',
  ShiftLeft: 'Shift',
  ShiftRight: 'R-Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'R-Ctrl',
  AltLeft: 'Alt',
  AltRight: 'R-Alt',
  Tab: 'Tab',
  Enter: 'Enter',
  NumpadEnter: 'Num Enter',
  Backspace: 'Backspace',
  CapsLock: 'Caps',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Mouse0: 'LMB',
  Mouse1: 'MMB',
  Mouse2: 'RMB',
  Mouse3: 'Mouse 4',
  Mouse4: 'Mouse 5',
  WheelUp: 'Wheel up',
  WheelDown: 'Wheel down',
  Insert: 'Ins',
  Delete: 'Del',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
};

/** Short label for a key code: 'KeyW' -> 'W', 'Digit1' -> '1', 'Mouse0' -> 'LMB'. */
export function keyLabel(code) {
  if (!code) return '';
  if (NAMED[code]) return NAMED[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}
