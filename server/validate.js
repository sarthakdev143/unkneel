// Strict server-side checks of a decoded client message, on top of the shape
// check in shared/protocol.js: every field is tested for type, range and
// length before any room code sees it. Unknown extra keys are ignored.

import { validateClientMessage, C2S, HELLO_PORTALS, VOICE_LINK_MAX } from '../shared/protocol.js';
import { NAME_MAX, CHAT_MAX, ROOM_CODE_LENGTH, QUICK_PLAY_MODES, VOICE_DATA_MAX_BYTES, VENDING_CATALOG, VENDING_MACHINES } from '../shared/constants.js';
import { LOADOUT_SLOT_LEVELS } from '../shared/progression.js';

/** Raw callsigns may carry characters sanitizeName strips; anything longer is not a callsign. */
const RAW_NAME_MAX = NAME_MAX * 4;
/** Raw chat is collapsed and cut to CHAT_MAX by sanitizeChat; refuse walls of text outright. */
const RAW_CHAT_MAX = CHAT_MAX * 4;
/** A pasted invite link is not a code, but it deserves "no such room", not "malformed". */
const RAW_CODE_MAX = Math.max(64, ROOM_CODE_LENGTH);
const ID_MAX = 64;
/** A guest token is `g.<32 hex>.<43 base64url>`; anything longer is not one. */
const GUEST_TOKEN_MAX = 200;
const EQUIP_KINDS = new Set(['camo', 'card', 'title']);
/** Loadout slots an account can ever have. */
const LOADOUT_SLOTS_MAX = LOADOUT_SLOT_LEVELS.length;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v, max) => typeof v === 'string' && v.length <= max;
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function checkName(m) {
  return isStr(m.name, RAW_NAME_MAX) ? null : 'name: too long';
}

function checkLoadout(l) {
  if (l === undefined) return null;
  if (!isObj(l)) return 'loadout: object expected';
  for (const key of ['primary', 'secondary', 'tactical']) {
    if (has(l, key) && !isStr(l[key], ID_MAX)) return `loadout.${key}: id expected`;
  }
  return null;
}

function checkSettings(s) {
  if (s === undefined) return null;
  if (!isObj(s)) return 'settings: object expected';
  if (has(s, 'mapId') && !isStr(s.mapId, ID_MAX)) return 'settings.mapId: id expected';
  if (has(s, 'mode') && !isStr(s.mode, ID_MAX)) return 'settings.mode: id expected';
  if (has(s, 'botDifficulty') && !isStr(s.botDifficulty, ID_MAX)) return 'settings.botDifficulty: id expected';
  // Ranges are the business of applyRoomSettings (BAD_SETTINGS names the field); only the type is checked here.
  for (const key of ['scoreLimit', 'timeLimit', 'botCount']) {
    if (has(s, key) && !Number.isFinite(s[key])) return `settings.${key}: number expected`;
  }
  if (has(s, 'isPublic') && typeof s.isPublic !== 'boolean') return 'settings.isPublic: boolean expected';
  if (has(s, 'voiceLink') && !isStr(s.voiceLink, VOICE_LINK_MAX)) return 'settings.voiceLink: link expected';
  return null;
}

const CHECKS = {
  [C2S.HELLO]: (m) => (!isInt(m.v, 0, 1e6) ? 'v: out of range' : m.build !== undefined && !isStr(m.build, ID_MAX) ? 'build: too long' : m.guest !== undefined && !isStr(m.guest, GUEST_TOKEN_MAX) ? 'guest: too long' : null),
  [C2S.CREATE_ROOM]: (m) => checkName(m) || checkLoadout(m.loadout) || checkSettings(m.settings),
  [C2S.JOIN_ROOM]: (m) => checkName(m) || (isStr(m.code, RAW_CODE_MAX) ? null : 'code: too long') || checkLoadout(m.loadout),
  [C2S.QUICK_PLAY]: (m) => checkName(m) || checkLoadout(m.loadout) || (m.mode === undefined || QUICK_PLAY_MODES.includes(m.mode) ? null : 'mode: tdm, ffa, bomb or sitehold'),
  [C2S.SET_LOADOUT]: (m) => checkLoadout(m.loadout),
  [C2S.UPDATE_SETTINGS]: (m) => checkSettings(m.settings),
  [C2S.KICK]: (m) => (isInt(m.id, 1, 255) ? null : 'id: 1..255 expected'),
  [C2S.CHAT]: (m) => (isStr(m.text, RAW_CHAT_MAX) ? null : 'text: too long'),
  [C2S.EQUIP]: (m) => (!EQUIP_KINDS.has(m.kind) ? 'kind: camo, card or title' : isStr(m.id, ID_MAX) ? null : 'id: too long'),
  [C2S.SAVE_LOADOUT]: (m) => (!isInt(m.slot, 0, LOADOUT_SLOTS_MAX - 1) ? 'slot: 0..2 expected' : !isObj(m.loadout) ? 'loadout: object required' : checkLoadout(m.loadout)),
  [C2S.SET_READY]: (m) => (typeof m.ready === 'boolean' ? null : 'ready: boolean expected'),
  [C2S.BUY]: (m) => (isStr(m.id, ID_MAX) ? null : 'id: too long'),
  [C2S.PLAY_AGAIN]: (m) => checkName(m) || checkLoadout(m.loadout),
  // The shape check already requires finite numbers; this bounds their size before the clamp.
  [C2S.CONTEXT_PING]: (m) => (Math.abs(m.x) <= 10000 && Math.abs(m.y) <= 10000 && Math.abs(m.z) <= 10000 ? null : 'x, y, z: out of range'),
  [C2S.VENDING_BUY]: (m) => (VENDING_MACHINES.some((x) => x.id === m.machineId) && VENDING_CATALOG.some((x) => x.id === m.itemId) ? null : 'vendingBuy: unknown machine or item'),
  // Team voice (PROTOCOL 38): the target id's range, and the data payload bounded whole (the
  // 8 KB frame cap already bounds it on the wire; this keeps the rule where message sizes live).
  [C2S.VOICE]: (m) => (!isInt(m.to, 1, 255) ? 'to: 1..255 expected' : m.data === undefined || m.data === null ? null : JSON.stringify(m.data).length <= VOICE_DATA_MAX_BYTES ? null : 'data: too large'),
};

/**
 * The portal a `hello` names (4.2 `hello.portal`): exactly one of HELLO_PORTALS, else '' (none). Never a
 * reason to refuse a hello: it only feeds the funnel counters, and a counter never costs a match.
 * @param {unknown} value `msg.portal` as received
 * @returns {string}
 */
export function helloPortal(value) {
  return typeof value === 'string' && HELLO_PORTALS.includes(value) ? value : '';
}

/**
 * @param {any} msg result of decode()
 * @returns {string|null} null when the message may be handled, else a short reason
 */
export function validateMessage(msg) {
  const shape = validateClientMessage(msg);
  if (shape) return shape;
  const check = has(CHECKS, msg.t) ? CHECKS[msg.t] : null;
  return check ? check(msg) : null;
}
