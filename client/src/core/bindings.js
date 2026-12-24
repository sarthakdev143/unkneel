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
    { action: 'leanLeft', label: 'Lean left', group: 'move', bit: BUTTON.LEAN_LEFT, note: 'peek round a corner' },
    { action: 'leanRight', label: 'Lean right', group: 'move', bit: BUTTON.LEAN_RIGHT, note: 'peek round a corner' },
    { action: 'fire', label: 'Fire', group: 'combat', bit: BUTTON.FIRE },
    { action: 'ads', label: 'Aim down sights', group: 'combat', bit: BUTTON.ADS },
    { action: 'reload', label: 'Reload', group: 'combat', bit: BUTTON.RELOAD },
    { action: 'weapon1', label: 'Primary', group: 'combat' },
    { action: 'weapon2', label: 'Sidearm', group: 'combat' },
    { action: 'weapon3', label: 'Knife', group: 'combat' },
    { action: 'nextWeapon', label: 'Next weapon', group: 'combat' },
    { action: 'prevWeapon', label: 'Previous weapon', group: 'combat' },
    { action: 'zoomIn', label: 'Zoom in', group: 'combat', note: 'sniper scope only' },
    { action: 'zoomOut', label: 'Zoom out', group: 'combat', note: 'sniper scope only' },
    { action: 'swap', label: 'Switch weapon', group: 'combat', note: 'back to the weapon you had before' },
    { action: 'lethal', label: 'Frag', group: 'combat', bit: BUTTON.LETHAL, note: 'tap to ready/cook, hold to aim, release to throw' },
    { action: 'tactical', label: 'Tactical', group: 'combat', bit: BUTTON.TACTICAL },
    { action: 'melee', label: 'Quick knife', group: 'combat', bit: BUTTON.MELEE },
    // Client-side only (CONTRACT 9.1): no BUTTON bit, the server never sees it; input suppresses fire while it plays (9.8).
    { action: 'inspect', label: 'Inspect weapon', group: 'combat', note: 'show off the weapon in your hands' },
    { action: 'scoreboard', label: 'Scoreboard', group: 'ui' },
    { action: 'chat_all', label: 'Chat (all)', group: 'ui' },
    { action: 'chat_team', label: 'Chat (team)', group: 'ui' },
    { action: 'ping', label: 'Ping', group: 'ui', note: 'mark what the crosshair points at, for your team' },
    { action: 'interact', label: 'Interact (vending)', group: 'ui', note: 'open the vending machine in reach (Graveyard)' },
    { action: 'flashlight', label: 'Flashlight', group: 'ui', note: 'weapon light on/off (Graveyard: always on)' },
    { action: 'loadout', label: 'Loadout', group: 'ui', note: 'while dead, before the match starts, or just after you spawn' },
    { action: 'mute', label: 'Mute sound', group: 'ui' },
    { action: 'fullscreen', label: 'Fullscreen toggle', group: 'ui' },
    { action: 'spectateNext', label: 'Spectate next player', group: 'ui' },
    // Team voice push-to-talk (PROTOCOL 38): client-side only, no BUTTON bit; held = mic live (unless open-mic).
    { action: 'voice', label: 'Push to talk (team voice)', group: 'ui', note: 'hold while team voice is on' },
  ].map((a) => Object.freeze(a)),
);

export const ACTION_IDS = Object.freeze(ACTIONS.map((a) => a.action));
const BY_ID = new Map(ACTIONS.map((a) => [a.action, a]));
export const actionDef = (id) => BY_ID.get(id);

/**
 * The touch buttons: [action, the button's own name, its place in the touch layer]. `input/touchControls.js`
 * builds its buttons from this table and the Controls list reads its words for each row's touch column
 * (settingsModel.touchButton), so the two can never disagree. Fire has two buttons (one per hand).
 */
export const TOUCH_BUTTONS = Object.freeze([
  ['fire', 'Fire (left hand)', 'fire-left'], ['fire', 'Fire', 'fire'],
  ['ads', 'Aim down sights', 'ads'], ['jump', 'Jump', 'jump'], ['crouch', 'Crouch', 'crouch'], ['reload', 'Reload', 'reload'],
  ['melee', 'Knife', 'melee'], ['tactical', 'Tactical', 'tactical'], ['lethal', 'Frag', 'lethal'],
  ['leanLeft', 'Lean left', 'lean-left'], ['leanRight', 'Lean right', 'lean-right'], ['scoreboard', 'Scoreboard', 'scoreboard'], ['pause', 'Pause', 'pause'],
  // Chat on touch (core/input press() already routes chat_all to INPUT_ACTION; the layer hides while chat is open).
  ['chat_all', 'Chat', 'chat'],
  // The contextual ping (same INPUT_ACTION routing): one slot left of chat in the top cluster.
  ['ping', 'Ping', 'ping'],
  // Loadout/Buy (same INPUT_ACTION routing): extends the top cluster one slot left of ping,
  // so touch reaches the buy board in the buy phase without the pause menu.
  ['loadout', 'Loadout', 'loadout'],
  // The Graveyard Interact button is built by the lazy zombies HUD widget (hud/zombies.js),
  // so neither it nor its glyph rides the first load.
].map((b) => Object.freeze(b)));

/**
 * The weapon-slot hit areas: one invisible target per weapon card (primary, secondary, knife),
 * laid over the card by touchControls' placeSlots(). Their actions are the keyboard's own
 * weapon1/2/3, so a tap reaches input.setTouchButton -> press() -> setSlot exactly as Digit1/2/3 do.
 */
export const TOUCH_SLOTS = Object.freeze([
  ['weapon1', 'Primary weapon'], ['weapon2', 'Secondary weapon'], ['weapon3', 'Knife'],
].map((b) => Object.freeze(b)));

/**
 * The pad's fixed button for each action (CONTRACT 7.8's gamepad table, input/math.js gamepadFrame):
 * shown beside a row's keys on the Controls list while a pad is present, and on the pre-round
 * controls card (hud/controlsCard.js), so the two can never disagree. An action no button drives
 * has none. (Moved here from shell/settingsModel.js, with TOUCH_BUTTONS: the one table both the
 * shell and the HUD read, reachable from the HUD without a hud -> shell edge.)
 */
const PAD_BUTTONS = Object.freeze({
  forward: 'Left stick', left: 'Left stick', back: 'Left stick', right: 'Left stick', look: 'Right stick',
  fire: 'RT', ads: 'LT', jump: 'A', crouch: 'B', reload: 'X', swap: 'Y', sprint: 'L3', melee: 'R3',
  leanLeft: 'LB', leanRight: 'RB', lethal: 'D-pad up', tactical: 'D-pad down', ping: 'D-pad right', pause: 'Start', scoreboard: 'Back', spectateNext: 'D-pad left',
  zoomIn: 'D-pad ◀ (scoped)', zoomOut: 'D-pad ▶ (scoped)', loadout: 'Back + Y', interact: 'Back + L3', chat_all: 'Back + D-pad up', chat_team: 'Back + D-pad down', voice: 'Back + D-pad left (hold)',
});

/**
 * The pad button of a Controls row ('' for none).
 * @param {{actions?: Array<{action: string}>, id?: string}} row
 * @returns {string}
 */
export const padButton = (row) => PAD_BUTTONS[row.actions?.[0]?.action || row.id] || '';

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
  leanLeft: ['KeyQ'],
  leanRight: ['KeyE'],
  fire: ['Mouse0'],
  ads: ['Mouse2'],
  reload: ['KeyR'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  weapon3: ['Digit3'],
  nextWeapon: ['WheelDown'],
  prevWeapon: ['WheelUp'],
  zoomIn: ['WheelUp'],
  zoomOut: ['WheelDown'],
  swap: ['KeyX'], // Q until peek & fire took Q / E (cleanBindings moves an old default)
  lethal: ['KeyG'],
  tactical: ['KeyF'],
  melee: ['KeyV'],
  inspect: ['KeyI', 'KeyY'],
  scoreboard: ['Tab'],
  chat_all: ['Enter'],
  chat_team: ['KeyU'],
  ping: ['Mouse1', 'KeyZ'],
  interact: ['KeyH'],
  flashlight: ['KeyJ'],
  loadout: ['KeyL'],
  // No key (polish 3): M is the map in many shooters, and it had muted the owner's game for days.
  // Settings > Sound keeps Mute; settings.js version 5 unbinds a stored default M.
  mute: [],
  // No key (2026-12-10): fullscreen used to hardcode F, which is tactical's default — one press threw a
  // flashbang and toggled the screen. The automatic ask on match start stays the primary path; a player
  // who wants a key binds Fullscreen in Controls. spectateNext keeps its old hardcoded N, now bindable.
  fullscreen: [],
  spectateNext: ['KeyN'],
  voice: ['KeyB'],
});

/** The slot `step` places on from `current`, wrapping round `count` slots. */
export function cycleSlot(current, step, count) {
  return (((current + step) % count) + count) % count;
}

export const MAX_KEYS_PER_ACTION = 2;
/** Codes that can never be bound (the pause key, and keys the browser or OS keeps). */
const RESERVED = new Set(['Escape', 'F5', 'F11', 'F12', 'MetaLeft', 'MetaRight', 'ContextMenu', 'Wheel']); // 'Wheel': the old single wheel code, now WheelUp / WheelDown
const CODE_RE = /^(Key[A-Z]|Digit\d|Numpad[0-9A-Za-z]+|F\d{1,2}|Arrow(Up|Down|Left|Right)|Mouse[0-4]|Wheel(Up|Down)|[A-Za-z]+(Left|Right)?|Backquote|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash)$/;

/** @param {unknown} code @param {string} [action] */
export function isBindableCode(code, action) {
  // Wheel pulses have no release event to close the microphone.
  if (action === 'voice' && (code === 'WheelUp' || code === 'WheelDown')) return false;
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
 * The directions a stored 'Wheel' (the old single wheel code) becomes on any action but swap, in the
 * order they fill the slots the action's keyboard keys leave: WheelDown first (the CS convention
 * for a wheel jump).
 */
const WHEEL_FILL = Object.freeze(['WheelDown', 'WheelUp']);
/**
 * Actions a profile saved before they existed does not know, with the one default key each would
 * take: they get it only when no other action already holds it (cleanBindings), not counting the
 * actions that may share it quietly (sharesQuietly).
 */
const NEW_DEFAULTS = Object.freeze([
  ['weapon3', 'Digit3'],
  ['nextWeapon', 'WheelDown'],
  ['prevWeapon', 'WheelUp'],
  ['zoomIn', 'WheelUp'],
  ['zoomOut', 'WheelDown'],
  ['leanLeft', 'KeyQ'],
  ['leanRight', 'KeyE'],
  ['spectateNext', 'KeyN'],
  ['inspect', 'KeyI'],
  ['voice', 'KeyB'],
  ['ping', 'KeyT'],
  ['interact', 'KeyH'],
  ['flashlight', 'KeyJ'],
]);

/**
 * The one-time move off the old exact defaults (settings v10): team chat
 * KeyY -> KeyU (freeing Y for inspect's second key) and ping KeyT ->
 * Mouse1/KeyZ, each only when the stored list is exactly the old default
 * and the new code is held by no other action. Any other list, including
 * an intentional empty one, is the player's own and stays.
 * @param {Record<string, string[]>} bindings
 * @returns {Record<string, string[]>} a fresh copy with any moves applied
 */
export function migrateBindingDefaults(bindings) {
  const out = {};
  for (const id of ACTION_IDS) out[id] = Array.isArray(bindings?.[id]) ? bindings[id].slice() : (DEFAULT_BINDINGS[id] || []).slice();
  const heldByOther = (code, except) => ACTION_IDS.some((id) => id !== except && out[id].includes(code));
  const exact = (id, list) => Array.isArray(bindings?.[id]) && bindings[id].length === list.length && list.every((c, i) => bindings[id][i] === c);
  if (exact('chat_team', ['KeyY']) && !heldByOther('KeyU', 'chat_team')) out.chat_team = ['KeyU'];
  if (exact('inspect', ['KeyI']) && !heldByOther('KeyY', 'inspect')) out.inspect = ['KeyI', 'KeyY'];
  if (exact('ping', ['KeyT']) && !heldByOther('Mouse1', 'ping') && !heldByOther('KeyZ', 'ping')) out.ping = ['Mouse1', 'KeyZ'];
  return out;
}
/**
 * Pairs that may hold the same key without a duplicate warning or blocking a default: a zoom takes
 * the press while scoped and weapon cycling gets it otherwise (input.js pressCode).
 */
const CYCLE = Object.freeze(['nextWeapon', 'prevWeapon']);
const ZOOM = Object.freeze(['zoomIn', 'zoomOut']);
const sharesQuietly = (a, b) => (ZOOM.includes(a) && CYCLE.includes(b)) || (ZOOM.includes(b) && CYCLE.includes(a));
/** swap's default before peek & fire took Q, and the key it moves to (cleanBindings). */
const OLD_SWAP = 'KeyQ';
const NEW_SWAP = 'KeyX';

/** True for an action's stored list that holds the old 'Wheel' as the player's own choice (not swap's). */
const customWheel = (id, list) => id !== 'swap' && id !== 'voice' && Array.isArray(list) && list.includes('Wheel');

/** One stored key list, cleaned: see cleanBindings. */
function cleanList(id, list) {
  // The keys first, in their stored order ('Wheel' is RESERVED, so it is skipped here) ...
  const keys = [];
  for (const code of list) if (isBindableCode(code, id) && !keys.includes(code)) keys.push(code);
  keys.length = Math.min(keys.length, MAX_KEYS_PER_ACTION);
  // ... then a custom Wheel takes the slots left: it never costs the player a keyboard key, so
  // ['Space', 'Wheel'] becomes ['Space', 'WheelDown'] and ['Wheel'] becomes ['WheelDown', 'WheelUp'].
  if (customWheel(id, list)) {
    for (const dir of WHEEL_FILL) if (keys.length < MAX_KEYS_PER_ACTION && !keys.includes(dir)) keys.push(dir);
  }
  return keys;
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
  // Intent, for profiles saved before the knife (CONTRACT 9.1, "Stored bindings"):
  // - A stored 'Wheel' (the old single wheel code, RESERVED above) on swap, where the old defaults put
  //   it, is dropped. On any other action it was the player's own choice: that action keeps its
  //   keyboard keys first, then the wheel fills the slots left, WheelDown then WheelUp (cleanList).
  // - weapon3, nextWeapon and prevWeapon, which such a profile has no entry for, get their default key
  //   only if no other action already holds it; otherwise they are left unbound. One press must never
  //   start a switch on top of what the player had put on that key (the switch would swallow it).
  // - A profile with a custom Wheel anywhere gives nextWeapon / prevWeapon no wheel default at all,
  //   even for a direction left free: that player uses the wheel for something else.
  // - zoomIn / zoomOut (CONTRACT 9.1) follow the same two rules, but nextWeapon and prevWeapon holding
  //   the wheel does not block them: a zoom takes the press while scoped and the cycling gets it otherwise.
  // A list the profile does have is always the player's own, shared keys and empty lists included.
  // Cleaning a cleaned object changes nothing: every action then has a list, and no 'Wheel' is left.
  // And for profiles saved before peek & fire (neither a leanLeft nor a leanRight list):
  // - swap that is exactly the old default ['KeyQ'] (also ['KeyQ', 'Wheel'], whose Wheel goes above)
  //   moves to KeyX, unless another action holds KeyX; a customised swap is kept.
  // - leanLeft / leanRight then take KeyQ / KeyE through NEW_DEFAULTS: only a key nobody holds.
  const out = defaultBindings();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  const stored = /** @type {any} */ (value);
  for (const id of ACTION_IDS) {
    if (Array.isArray(stored[id])) out[id] = cleanList(id, stored[id]);
  }
  const beforeLean = !Array.isArray(stored.leanLeft) && !Array.isArray(stored.leanRight);
  if (beforeLean && out.swap.length === 1 && out.swap[0] === OLD_SWAP && !ACTION_IDS.some((id) => id !== 'swap' && out[id].includes(NEW_SWAP))) {
    out.swap = [NEW_SWAP];
  }
  const wheelTaken = ACTION_IDS.some((id) => customWheel(id, stored[id]));
  for (const [id, code] of NEW_DEFAULTS) {
    if (Array.isArray(stored[id])) continue;
    const isWheel = WHEEL_FILL.includes(code);
    if ((isWheel && wheelTaken) || ACTION_IDS.some((other) => other !== id && !sharesQuietly(id, other) && out[other].includes(code))) out[id] = [];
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
    const others = ACTION_IDS.filter((b) => b !== a && !sharesQuietly(a, b) && ((bindings && bindings[b]) || []).some((c) => mine.includes(c)));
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
