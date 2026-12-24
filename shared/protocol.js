// Wire protocol: message types, encode / decode, compact packing of the hot
// messages (input, snapshot, ping, pong) and validation helpers.
//
// Transport: one WebSocket (reliable, ordered). JSON text frames, except the snapshot.
// - Cold messages are objects: {"t": "<type>", ...fields}.
// - Hot messages are arrays whose first element is a numeric HOT code.
// - The snapshot is a binary frame (first byte HOT.SNAPSHOT): a delta against the newest
//   frame the recipient acknowledged (the `ack` of its input), rebuilt by a per-socket
//   reader (createSnapshotReader) into exactly the Snapshot a full frame gives.
// `decode()` normalises all of them to an object with a string `t`. The hot types
// (input, ping, pong, snapshot) exist ONLY in their hot form: an object frame that
// names one of them is malformed, so every cmd always passes readCmd().

import {
  PROTOCOL_VERSION, TICK_MS, BUTTON_MASK, PITCH_LIMIT, MAX_CMDS_PER_MESSAGE, MAX_SEQ, NAME_MIN, NAME_MAX, CHAT_MAX,
  ROOM_CODE_LENGTH, ROOM_CODE_ALPHABET, MODE, MODE_IDS, SCORE_LIMITS, DEFAULT_SCORE_LIMIT, TIME_LIMITS,
  DEFAULT_TIME_LIMIT, DEFAULT_TIME_LIMIT_BY_MODE, DEMOLITION_ROUNDS, DEFAULT_DEMOLITION_ROUNDS,
  DEFAULT_BOT_COUNT, DEFAULT_BOT_DIFFICULTY, BOT_DIFFICULTIES, MAX_BOTS, KNIFE_SLOT, VOICE_KINDS, ZOMBIE_KINDS,
} from './constants.js';
import { wrapAngle, clamp } from './math.js';
import { PLAYER_STATE_FIELDS, createPlayerState, heldWeaponId } from './playerState.js';
import { WEAPON_IDS, EQUIPMENT_IDS, weaponIndex, equipmentIndex, heldWeaponWireIndex } from './weapons.js';
import { BUY_SLOTS } from './economy.js';
import { ByteWriter, ByteReader } from './wire.js';

/** @typedef {import('./types.js').PlayerState} PlayerState */
/** @typedef {import('./types.js').PublicPlayerState} PublicPlayerState */
/** @typedef {import('./types.js').ProjectileState} ProjectileState */
/** @typedef {import('./types.js').SmokeState} SmokeState */
/** @typedef {import('./types.js').ScoreRow} ScoreRow */
/** @typedef {import('./types.js').Snapshot} Snapshot */
/** @typedef {import('./types.js').GameEvent} GameEvent */
/** @typedef {import('./types.js').InputCmd} InputCmd */
/** @typedef {import('./types.js').RoomSettings} RoomSettings */

export { PROTOCOL_VERSION };

/** Client -> server message types. */
export const C2S = Object.freeze({
  HELLO: 'hello',
  CREATE_ROOM: 'createRoom',
  JOIN_ROOM: 'joinRoom',
  QUICK_PLAY: 'quickPlay',
  LEAVE_ROOM: 'leaveRoom',
  SET_TEAM: 'setTeam',
  SET_LOADOUT: 'setLoadout',
  BUY: 'buy',
  UPDATE_SETTINGS: 'updateSettings',
  START_MATCH: 'startMatch',
  KICK: 'kick',
  CHAT: 'chat',
  LOADED: 'loaded',
  INPUT: 'input',
  PING: 'ping',
  EQUIP: 'equip',
  SAVE_LOADOUT: 'saveLoadout',
  SET_READY: 'setReady',
  PLAY_AGAIN: 'playAgain',
  BACK_TO_ROOM: 'backToRoom',
  HOLD_RESPAWN: 'holdRespawn',
  // The contextual ping (4.5): a crosshair point for the sender's team. Not `ping`: that name is
  // the hot RTT message above, which exists only as an array frame.
  CONTEXT_PING: 'contextPing',
  VOICE: 'voice',
  VENDING_BUY: 'vendingBuy',
});
/**
 * The portals a `hello` may name (`hello.portal`, CONTRACT 4.2): a page on one says so, for the server's
 * funnel counters only. The server takes exactly these strings and treats anything else as none.
 */
export const HELLO_PORTALS = Object.freeze(['crazygames', 'poki']);
/** Server -> client message types. */
export const S2C = Object.freeze({
  WELCOME: 'welcome',
  ROOM_STATE: 'roomState',
  MATCH_START: 'matchStart',
  SNAPSHOT: 'snapshot',
  MATCH_END: 'matchEnd',
  CHAT: 'chat',
  PONG: 'pong',
  ERROR: 'error',
  KICKED: 'kicked',
  PROFILE: 'profile',
  PROGRESS: 'progress',
  CHALLENGE: 'challenge',
  IDLE_WARNING: 'idleWarning',
  SPAWN_SWAP: 'spawnSwap',
  ECONOMY: 'economy',
  // The bomb (Demolition, 6.10) has no cold types: its notices are snapshot events 24-31.
  // The contextual ping (4.5), relayed to the pinger's team only: {by, name, x, y, z, kind}.
  CONTEXT_PING: 'contextPing',
  VOICE: 'voice',
  VENDING_RESULT: 'vendingResult',
});
/** First element of the array-encoded hot messages. */
export const HOT = Object.freeze({ INPUT: 1, PING: 2, SNAPSHOT: 3, PONG: 4 });
/** Message types that are only valid as hot arrays. */
const HOT_TYPES = new Set([C2S.INPUT, C2S.PING, S2C.SNAPSHOT, S2C.PONG]);

// ----------------------------------------------------------- quantising ---
const qPos = (v) => Math.round(v * 100); // metres -> cm
const uPos = (v) => v / 100;
const qAng = (v) => Math.round(v * 1000); // rad -> mrad
const uAng = (v) => v / 1000;

// -------------------------------------------------------- cold messages ---
/**
 * Encode a cold (object) message.
 * @param {string} type one of C2S / S2C
 * @param {object} [fields]
 * @returns {string}
 */
export function encode(type, fields) {
  return JSON.stringify(fields ? { t: type, ...fields } : { t: type });
}

/** @type {TextDecoder|null} */
let _text = null;

/**
 * Decode any incoming frame. Never throws.
 * @param {string|ArrayBuffer|Uint8Array} raw a text frame, or a binary one (a Node Buffer holds either)
 * @param {ReturnType<typeof createSnapshotReader>} [reader] the socket's snapshot reader; without one
 *   only a full snapshot frame decodes (a delta needs the frames before it)
 * @returns {({t:string} & Record<string, any>)|null} null when the frame is malformed
 */
export function decode(raw, reader) {
  if (typeof raw !== 'string') {
    let bytes = null;
    if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
    else if (ArrayBuffer.isView(raw)) bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    if (bytes) {
      // JSON never starts with byte 3: a binary snapshot.
      if (bytes.length > 0 && bytes[0] === HOT.SNAPSHOT) {
        // (`frames.map(decode)` passes an index here: only a reader counts.)
        const snap = (reader && typeof reader.read === 'function' ? reader : createSnapshotReader()).read(bytes);
        return snap ? { t: S2C.SNAPSHOT, snap } : null;
      }
      raw = (_text ||= new TextDecoder()).decode(bytes);
    }
  }
  let data;
  try {
    data = JSON.parse(typeof raw === 'string' ? raw : String(raw));
  } catch {
    return null;
  }
  if (Array.isArray(data)) {
    switch (data[0]) {
      case HOT.INPUT:
        return decodeInput(data);
      case HOT.PING:
        return Number.isFinite(data[1]) ? { t: C2S.PING, clientTime: data[1] } : null;
      case HOT.PONG:
        return Number.isFinite(data[1]) && Number.isFinite(data[2]) ? { t: S2C.PONG, clientTime: data[1], serverTime: data[2] } : null;
      default:
        // HOT.SNAPSHOT travels as a binary frame only.
        return null;
    }
  }
  if (data && typeof data === 'object' && typeof data.t === 'string') return HOT_TYPES.has(data.t) ? null : data;
  return null;
}

// ------------------------------------------------------------ ping/pong ---
/** @param {number} clientTime performance.now() of the sender */
export function encodePing(clientTime) {
  return `[${HOT.PING},${Math.round(clientTime)}]`;
}
/** @param {number} clientTime echoed @param {number} serverTime server ms */
export function encodePong(clientTime, serverTime) {
  return `[${HOT.PONG},${clientTime},${Math.round(serverTime)}]`;
}

// ---------------------------------------------------------------- input ---
/**
 * @param {InputCmd[]} cmds oldest first
 * @param {number} [count] number of entries of `cmds` to send (default all)
 * @param {number} [ack] the newest snapshot frame this socket rebuilt (reader.ack()); 0 = none: the
 *   next snapshot comes whole
 * @returns {string} [HOT.INPUT, ack, cmd, ...]
 */
export function encodeInput(cmds, count = cmds.length, ack = 0) {
  let s = `[${HOT.INPUT},${ack}`;
  for (let i = 0; i < count; i++) {
    const c = cmds[i];
    s += `,[${c.seq},${c.buttons},${c.yaw},${c.pitch},${c.slot},${c.rt}]`;
  }
  return `${s}]`;
}

/**
 * The slot a cmd asks for: 0 (primary), 1 (sidearm) or KNIFE_SLOT (2);
 * anything else is 0, never an index past the inventory. The one rule for
 * every cmd the server steps: wire cmds (readCmd), bot fields, prediction.
 * @param {any} v @returns {0|1|2}
 */
export function cmdSlot(v) {
  return v === 1 || v === KNIFE_SLOT ? v : 0;
}

/**
 * Validate and clamp one wire cmd into `out`.
 * @param {any} arr [seq, buttons, yaw, pitch, slot, rt]
 * @param {InputCmd} out
 * @returns {boolean} false when the cmd is malformed
 */
export function readCmd(arr, out) {
  if (!Array.isArray(arr) || arr.length < 6) return false;
  for (let i = 0; i < 6; i++) if (!Number.isFinite(arr[i])) return false;
  if (arr[0] < 1 || arr[0] > MAX_SEQ || !Number.isInteger(arr[0])) return false;
  out.seq = arr[0];
  out.buttons = arr[1] & BUTTON_MASK;
  out.yaw = wrapAngle(arr[2]);
  out.pitch = clamp(arr[3], -PITCH_LIMIT, PITCH_LIMIT);
  out.slot = cmdSlot(arr[4]);
  out.rt = Math.round(arr[5]);
  return true;
}

function decodeInput(data) {
  const n = data.length - 2;
  const ack = data[1];
  // Zero cmds is an ack-only message: it queues nothing but refreshes the sender's snapshot baseline.
  if (n < 0 || n > MAX_CMDS_PER_MESSAGE || !Number.isSafeInteger(ack) || ack < 0) return null;
  const cmds = [];
  for (let i = 2; i < data.length; i++) {
    /** @type {InputCmd} */
    const cmd = { seq: 0, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 };
    if (!readCmd(data[i], cmd)) return null;
    cmds.push(cmd);
  }
  return { t: C2S.INPUT, cmds, ack };
}

// --------------------------------------------------------- player state ---
/**
 * Full-precision packing of a PlayerState in PLAYER_STATE_FIELDS order.
 * Exact: unpackPlayerState(packPlayerState(s)) equals s field for field,
 * which client reconciliation depends on.
 * @param {PlayerState} s @returns {any[]}
 */
export function packPlayerState(s) {
  const out = [];
  for (let i = 0; i < PLAYER_STATE_FIELDS.length; i++) {
    const f = PLAYER_STATE_FIELDS[i];
    const v = s[f[0]];
    switch (f[1]) {
      case 'b':
        out.push(v ? 1 : 0);
        break;
      case 'n2':
        out.push(v[0], v[1]);
        break;
      case 'w2':
        out.push(weaponIndex(v[0]), weaponIndex(v[1]));
        break;
      case 'e':
        out.push(equipmentIndex(v));
        break;
      default:
        out.push(v);
    }
  }
  return out;
}

/**
 * @param {any[]} arr @param {PlayerState} [out] reused when given
 * @returns {PlayerState}
 */
export function unpackPlayerState(arr, out = createPlayerState()) {
  let k = 0;
  for (let i = 0; i < PLAYER_STATE_FIELDS.length; i++) {
    const f = PLAYER_STATE_FIELDS[i];
    const name = f[0];
    switch (f[1]) {
      case 'b':
        out[name] = arr[k++] === 1;
        break;
      case 'n2':
        out[name][0] = arr[k++];
        out[name][1] = arr[k++];
        break;
      case 'w2':
        out[name][0] = WEAPON_IDS[arr[k++]] || WEAPON_IDS[0];
        out[name][1] = WEAPON_IDS[arr[k++]] || WEAPON_IDS[0];
        break;
      case 'e':
        out[name] = EQUIPMENT_IDS[arr[k++]] || EQUIPMENT_IDS[1];
        break;
      default:
        out[name] = arr[k++];
    }
  }
  return out;
}
/** Number of array elements packPlayerState produces. */
export const PLAYER_STATE_WIRE_LENGTH = PLAYER_STATE_FIELDS.reduce((n, f) => n + (f[1] === 'n2' || f[1] === 'w2' ? 2 : 1), 0);

// --------------------------------------------------------- public state ---
/** The lean on the wire: hundredths (CONTRACT 4.5). */
const qLean = (lean) => Math.round((lean || 0) * 100);
/** @param {PublicPlayerState} p @returns {number[]} [id, flags, x, y, z, yaw, pitch, weapon, health, lean×100] */
export function packPublicPlayer(p) {
  return [p.id, p.flags, qPos(p.x), qPos(p.y), qPos(p.z), qAng(p.yaw), qAng(p.pitch), p.weapon, Math.ceil(p.health), qLean(p.lean)];
}
/**
 * Pack the public view of a full state without an intermediate object.
 * `weapon` is what is in the hands: a gun's index, or KNIFE_WIRE_INDEX.
 * @param {PlayerState} s @param {number} flags playerFlags(s, firing)
 */
export function packPublicFromState(s, flags) {
  return [s.id, flags, qPos(s.x), qPos(s.y), qPos(s.z), qAng(s.yaw), qAng(s.pitch), heldWeaponWireIndex(heldWeaponId(s)), Math.ceil(s.health), qLean(s.lean)];
}
/** @param {number[]} a @param {PublicPlayerState} [out] @returns {PublicPlayerState} */
export function unpackPublicPlayer(a, out = /** @type {any} */ ({})) {
  out.id = a[0];
  out.flags = a[1];
  out.x = uPos(a[2]);
  out.y = uPos(a[3]);
  out.z = uPos(a[4]);
  out.yaw = uAng(a[5]);
  out.pitch = uAng(a[6]);
  out.weapon = a[7];
  out.health = a[8];
  out.lean = Number.isFinite(a[9]) ? a[9] / 100 : 0;
  return out;
}

/** @param {ProjectileState} p */
export function packProjectile(p) {
  return [p.id, p.kind, qPos(p.x), qPos(p.y), qPos(p.z), p.owner];
}
/** @returns {ProjectileState} */
export function unpackProjectile(a) {
  return { id: a[0], kind: a[1], x: uPos(a[2]), y: uPos(a[3]), z: uPos(a[4]), owner: a[5] };
}
/** @param {SmokeState} s */
export function packSmoke(s) {
  return [s.id, qPos(s.x), qPos(s.y), qPos(s.z), Math.round(s.radius * 10), Math.round(s.until)];
}
/** @returns {SmokeState} */
export function unpackSmoke(a) {
  return { id: a[0], x: uPos(a[1]), y: uPos(a[2]), z: uPos(a[3]), radius: a[4] / 10, until: a[5] };
}
/** The bomb's states on the wire (6.10), in code order. */
export const BOMB_WIRE_STATES = Object.freeze(['idle', 'carried', 'dropped', 'planted', 'defused', 'exploded']);
/** @param {import('./types.js').BombInfo} b @returns {number[]} [stateCode, carrierId, x, y, z, plantMs, plantMaxMs, defuseMs, defuseMaxMs, defuseBy, defuseKitMs, endsAt] (positions in cm) */
export function packBombInfo(b) {
  return [BOMB_WIRE_STATES.indexOf(b.state) < 0 ? 0 : BOMB_WIRE_STATES.indexOf(b.state), b.carrierId | 0, qPos(b.x), qPos(b.y), qPos(b.z),
    Math.round(b.plantMs), Math.round(b.plantMaxMs), Math.round(b.defuseMs), Math.round(b.defuseMaxMs), b.defuseBy | 0, Math.round(b.defuseKitMs), Math.round(b.endsAt)];
}
/** @param {number[]} a @returns {import('./types.js').BombInfo} */
export function unpackBombInfo(a) {
  return {
    state: BOMB_WIRE_STATES[a[0]] || 'idle', carrierId: a[1] | 0, x: uPos(a[2]), y: uPos(a[3]), z: uPos(a[4]),
    plantMs: a[5], plantMaxMs: a[6], defuseMs: a[7], defuseMaxMs: a[8], defuseBy: a[9] | 0, defuseKitMs: a[10], endsAt: a[11],
  };
}
export const BOMB_ROW = 12;

/** @param {ScoreRow} r */
export function packScoreRow(r) {
  return [r.id, r.kills, r.deaths, r.assists, r.score, Math.round(r.ping), r.streak];
}
/** @returns {ScoreRow} */
export function unpackScoreRow(a) {
  return { id: a[0], kills: a[1], deaths: a[2], assists: a[3], score: a[4], ping: a[5], streak: a[6] };
}

// --------------------------------------------------------------- events ---
// Wire form of one event: [code, age, ...fields]. `age` = snapshot tick minus
// the tick the event happened on (0 .. SNAPSHOT_EVERY - 1), so a receiver can
// place every event on the server timeline instead of at snapshot arrival.
// Field kinds: i integer, b boolean, p position (cm), r angle (mrad),
// d decimetres (x10), u unit float (x100), a raw integer array,
// E fire end list: flat [x, y, z, kind] per pellet with positions in cm.
/** @typedef {[string, number, Array<[string, string]>]} EventDef */
/** @type {EventDef[]} */
const EVENT_DEFS = [
  ['fire', 1, [['id', 'i'], ['w', 'i'], ['seq', 'i'], ['ox', 'p'], ['oy', 'p'], ['oz', 'p'], ['ends', 'E']]],
  ['hit', 2, [['victim', 'i'], ['attacker', 'i'], ['dmg', 'i'], ['zone', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['hp', 'i'], ['fatal', 'b'], ['cause', 'i'], ['sx', 'p'], ['sy', 'p'], ['sz', 'p'], ['absorbed', 'b'], ['nominal', 'i']]],
  ['kill', 3, [['killer', 'i'], ['victim', 'i'], ['cause', 'i'], ['headshot', 'b'], ['assists', 'a'], ['dist', 'd'], ['medals', 'i'], ['streak', 'i'], ['score', 'i'], ['killerHp', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['dx', 'u'], ['dz', 'u'], ['lag', 'i']]],
  ['spawn', 4, [['id', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['yaw', 'r'], ['w0', 'i'], ['w1', 'i'], ['tac', 'i']]],
  ['throw', 5, [['id', 'i'], ['kind', 'i'], ['projId', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['vx', 'u'], ['vy', 'u'], ['vz', 'u'], ['fuse', 'u']]],
  ['explode', 6, [['kind', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['owner', 'i'], ['projId', 'i']]],
  ['melee', 7, [['id', 'i'], ['hit', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['surface', 'i'], ['victim', 'i'], ['kill', 'b'], ['kind', 'i']]],
  // `shells`: a shell gun's reload seats this many shells (0 for a magazine gun): the remote
  // client schedules one insert cue per shell from the def's own timing (PROTOCOL 44).
  ['reload', 8, [['id', 'i'], ['w', 'i'], ['empty', 'b'], ['shells', 'i']]],
  ['announce', 9, [['code', 'i'], ['team', 'i'], ['id', 'i']]],
  ['streak', 10, [['id', 'i'], ['count', 'i'], ['team', 'i'], ['sweepUntil', 'i']]],
  ['bounce', 11, [['projId', 'i'], ['kind', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['speed', 'd'], ['surface', 'i']]],
  ['rung', 12, [['id', 'i'], ['rung', 'i'], ['up', 'b']]],
  ['ammo', 19, [['id', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p']]],
  ['ammotake', 20, [['id', 'i'], ['by', 'i'], ['slot', 'i'], ['rounds', 'i']]],
  ['ammoend', 21, [['id', 'i']]],
  ['bounty', 22, [['id', 'i'], ['prev', 'i'], ['by', 'i'], ['score', 'i']]],
  ['propblown', 23, [['prop', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['by', 'i']]],
  // The bomb (Demolition, 6.10): discrete events, never the hot frame's state.
  ['bombcarry', 24, [['by', 'i']]],
  ['bombdrop', 25, [['x', 'p'], ['y', 'p'], ['z', 'p']]],
  ['bombpickup', 26, [['by', 'i']]],
  ['bombplant', 27, [['by', 'i']]],
  ['bombplanted', 28, [['by', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['endsAt', 'i']]],
  ['bombdefuse', 29, [['by', 'i']]],
  ['bombdefused', 30, [['by', 'i']]],
  ['bombexplode', 31, [['x', 'p'], ['y', 'p'], ['z', 'p']]],
  // Stronghold's rotating hill (6.11): the 10 s warning and the switch itself (PROTOCOL 33).
  ['sitechange', 32, [['site', 'i'], ['next', 'i'], ['warn', 'b'], ['rotatesAt', 'i']]],
  // Teammate revive (6.4, PROTOCOL 34): dropped to the knees, and stood back up by a teammate.
  ['down', 33, [['id', 'i'], ['by', 'i'], ['bleedEndsAt', 'i']]],
  ['revived', 34, [['id', 'i'], ['by', 'i']]],
];
const EVENT_BY_TYPE = new Map(EVENT_DEFS.map((d) => [d[0], d]));
const EVENT_BY_CODE = new Map(EVENT_DEFS.map((d) => [d[1], d]));
/**
 * Wire layout of every event: [type, code, [[field, kind], ...]] (see the kind
 * legend above). Exposed for documentation and tests; do not mutate.
 */
export const EVENT_WIRE = EVENT_DEFS;
/** Every event type string, in wire-code order. */
export const EVENT_TYPES = Object.freeze(EVENT_DEFS.map((d) => d[0]));
/** Event type -> numeric wire code. */
export const EVENT_CODES = Object.freeze(Object.fromEntries(EVENT_DEFS.map((d) => [d[0], d[1]])));

/** Number of leading wire elements before an event's own fields: [code, age]. */
export const EVENT_HEADER_LENGTH = 2;

/**
 * @param {GameEvent} ev `ev.tick` = the server tick it happened on (stamped by Match.emit)
 * @param {number} [snapTick] tick of the snapshot that carries it (default: ev.tick, i.e. age 0)
 * @returns {any[]} [code, age, ...fields]
 */
export function packEvent(ev, snapTick) {
  const def = EVENT_BY_TYPE.get(ev.type);
  if (!def) throw new Error(`packEvent: unknown event type ${ev.type}`);
  const fields = def[2];
  const age = Number.isFinite(snapTick) && Number.isFinite(ev.tick) ? Math.max(0, Math.min(255, Math.round(snapTick - ev.tick))) : 0;
  const out = /** @type {any[]} */ ([def[1], age]);
  for (let i = 0; i < fields.length; i++) {
    const v = ev[fields[i][0]];
    switch (fields[i][1]) {
      case 'p':
        out.push(qPos(v));
        break;
      case 'b':
        out.push(v ? 1 : 0);
        break;
      case 'r':
        out.push(qAng(v));
        break;
      case 'd':
        out.push(Math.round(v * 10));
        break;
      case 'u':
        out.push(Math.round(v * 100));
        break;
      case 'a':
        out.push(v || []);
        break;
      case 'E': {
        const e = new Array(v.length);
        for (let k = 0; k < v.length; k += 4) {
          e[k] = qPos(v[k]);
          e[k + 1] = qPos(v[k + 1]);
          e[k + 2] = qPos(v[k + 2]);
          e[k + 3] = v[k + 3];
        }
        out.push(e);
        break;
      }
      default:
        out.push(Math.round(v));
    }
  }
  return out;
}

/**
 * @param {any[]} arr [code, age, ...fields]
 * @param {number} [snapTick] tick of the snapshot it arrived in
 * @param {number} [snapTime] server ms of that snapshot
 * @returns {GameEvent} with `tick` and `time` (server ms, rounded) filled in; throws on an unknown code
 */
export function unpackEvent(arr, snapTick = 0, snapTime = 0) {
  const def = EVENT_BY_CODE.get(arr[0]);
  if (!def) throw new Error(`unpackEvent: unknown event code ${arr[0]}`);
  const fields = def[2];
  const age = arr[1] > 0 ? arr[1] : 0;
  /** @type {any} */
  const ev = { type: def[0], tick: snapTick - age, time: Math.round(snapTime - age * TICK_MS) };
  for (let i = 0; i < fields.length; i++) {
    const v = arr[i + EVENT_HEADER_LENGTH];
    const name = fields[i][0];
    switch (fields[i][1]) {
      case 'p':
        ev[name] = uPos(v);
        break;
      case 'b':
        ev[name] = v === 1;
        break;
      case 'r':
        ev[name] = uAng(v);
        break;
      case 'd':
        ev[name] = v / 10;
        break;
      case 'u':
        ev[name] = v / 100;
        break;
      case 'a':
        ev[name] = Array.isArray(v) ? v : [];
        break;
      case 'E': {
        const e = new Array(v.length);
        for (let k = 0; k < v.length; k += 4) {
          e[k] = uPos(v[k]);
          e[k + 1] = uPos(v[k + 1]);
          e[k + 2] = uPos(v[k + 2]);
          e[k + 3] = v[k + 3];
        }
        ev[name] = e;
        break;
      }
      default:
        ev[name] = v;
    }
  }
  return ev;
}

// ------------------------------------------------------------- snapshot ---
// The Snapshot a frame stands for, in array form (protocol 16 sent this as JSON; decodeSnapshot
// still builds every Snapshot from it, so the binary frame decodes to exactly the same objects):
// [HOT.SNAPSHOT, tick, time, ack, phase, timeLeft, scoreA, scoreB, round,
//  self|0, players[], projectiles[], smokes[], events[], scores|0, bomb|0, revives|0, control|0, zombies|0]
//
// On the wire (CONTRACT 4.5) a snapshot is ONE BINARY FRAME per recipient:
//   u8 HOT.SNAPSHOT, uv seq, uv back (seq - baseline seq; 0 = a full frame),
//   u8 flags (1 self, 2 scores fresh, 4 header as differences from the baseline's),
//   num tick, time, ack, phase, timeLeft, scoreA, scoreB, round,
//   [self], table players, table projectiles, table smokes, table scores, events.
// `seq` counts the frames sent on the socket (from 1). The baseline is the newest frame the
// recipient acknowledged (`ack` of its input) that the server still holds; the self and the
// tables are sent as what changed since it, the events whole (they are never repeated).

/** Frames the server keeps per recipient as possible baselines (about a second at 30 Hz). */
export const SNAPSHOT_HISTORY = 32;
/** Frames a reader keeps: more than the server ever names, so an acknowledged baseline is still here. */
export const SNAPSHOT_KEEP = 64;
/** Numbers per row of each table (packPublicPlayer, packProjectile, packSmoke, packScoreRow). */
export const PUBLIC_ROW = 10;
export const PROJECTILE_ROW = 6;
export const SMOKE_ROW = 6;
export const SCORE_ROW = 7;
const SNAP_SELF = 1;
const SNAP_FRESH = 2;
const SNAP_BOMB = 8;
const SNAP_REVIVES = 16;
const SNAP_CONTROL = 32;
const SNAP_ZOMBIES = 64;
const SNAP_KNOWN_MASK = SNAP_SELF | SNAP_FRESH | 4 | SNAP_BOMB | SNAP_REVIVES | SNAP_CONTROL | SNAP_ZOMBIES;
export const REVIVE_ROW = 6;
/** The header numbers are differences from the baseline's (all of them integers on both sides). */
const SNAP_HEAD_DELTA = 4;
/** The header numbers of a frame, in wire order. */
const HEAD = ['tick', 'time', 'ack', 'phase', 'timeLeft', 'scoreA', 'scoreB', 'round'];
/** Rows a table may announce (garbage must not allocate without bound). */
const MAX_TABLE_ROWS = 4096;
const MAX_EVENTS = 4096;
const WIRE_INT = 2 ** 48;
/** @type {number[]} */
const NO_ROWS = /** @type {number[]} */ (/** @type {unknown} */ (Object.freeze([])));

/**
 * One frame as both ends keep it, the baseline of later ones. Tables are flat arrays of rows
 * (`*_ROW` numbers each, the id first); the server leaves the recipient out of `players` with
 * `skip` (its own id; -1 = none) so every recipient can share one table.
 * @typedef {{wave:number[], viewId:number, survivors:number[], enemies:number[], clouds:number[], rockets:number[], cues:number[]}} ZombieBlock
 * @typedef {object} SnapshotFrame
 * @property {number} seq
 * @property {number} tick @property {number} time @property {number} ack @property {number} phase
 * @property {number} timeLeft @property {number} scoreA @property {number} scoreB
 * @property {number} round the round in play (6.8); 0 in a mode that is not played in rounds
 * @property {boolean} fresh the scores travel this frame (CONTRACT 4.5: changed, or once a second)
 * @property {number[]|null} self packPlayerState output
 * @property {number[]} players @property {number} skip
 * @property {number[]} projectiles @property {number[]} smokes @property {number[]} scores
 * @property {number[]|null} [bomb] packBombInfo output in Demolition (6.10), else absent/null: sent whole every frame, never delta'd
 * @property {number[]|null} revives flat rows of REVIVE_ROW (6.4, PROTOCOL 39): complete, never delta'd
 * @property {number|null} control Stronghold hill control (6.11, PROTOCOL 39): 0 empty, 1 ALPHA, 2 BRAVO, 3 contested
 * @property {ZombieBlock|null} zombies Graveyard per-recipient block (PROTOCOL 40): complete, never delta'd
 */

// Scratch for writeTable (the server is single-threaded). Made on first use, like every writer
// here: the client only reads snapshots, and its bundle leaves the writing side out.
/** @type {Int32Array} */
let _curAt;
/** @type {Int32Array} */
let _baseAt;
/** @type {Int32Array} */
let _matchAt;
/** @type {Int32Array} */
let _masks;
function scratch(n) {
  if (_curAt && n <= _curAt.length) return;
  const size = Math.max(n, 64, _curAt ? _curAt.length * 2 : 0);
  _curAt = new Int32Array(size);
  _baseAt = new Int32Array(size);
  _matchAt = new Int32Array(size);
  _masks = new Int32Array(size);
}
const wireInt = (v) => Number.isInteger(v) && v <= WIRE_INT && v >= -WIRE_INT;
/** A frame that cannot be what writeSnapshot wrote (the reader turns it into null). */
function malformed() {
  throw new RangeError('malformed snapshot frame');
}

/**
 * A table against its baseline. Header `h`: 0 = the baseline's rows unchanged; 1 = raw (a value
 * that is not an integer: the row count, then every value as num); otherwise h - 2 = rows × 2 + same,
 * where same = 1 when the ids are the baseline's in the baseline's order (else the ids follow, sv).
 * Then per row a mask: bit k - 1 = column k changed (its difference follows as sv), or the top bit
 * alone = a row the baseline lacks (every column follows as sv).
 */
function writeTable(w, width, cur, curSkip, base, baseSkip) {
  const curRows = cur.length / width;
  const baseRows = base.length / width;
  scratch(Math.max(curRows, baseRows));
  let n = 0;
  for (let i = 0; i < curRows; i++) if (cur[i * width] !== curSkip) _curAt[n++] = i * width;
  let m = 0;
  for (let i = 0; i < baseRows; i++) if (base[i * width] !== baseSkip) _baseAt[m++] = i * width;
  let ints = true;
  for (let i = 0; i < n && ints; i++) for (let k = 0; k < width; k++) if (!wireInt(cur[_curAt[i] + k])) ints = false;
  for (let i = 0; i < m && ints; i++) for (let k = 0; k < width; k++) if (!wireInt(base[_baseAt[i] + k])) ints = false;
  if (!ints) {
    w.uv(1);
    w.uv(n);
    for (let i = 0; i < n; i++) for (let k = 0; k < width; k++) w.num(cur[_curAt[i] + k]);
    return;
  }
  let same = n === m;
  for (let i = 0; i < n && same; i++) if (cur[_curAt[i]] !== base[_baseAt[i]]) same = false;
  let changed = !same;
  const added = 1 << (width - 1);
  for (let i = 0; i < n; i++) {
    const o = _curAt[i];
    let b = -1;
    if (same) {
      b = _baseAt[i];
    } else {
      const id = cur[o];
      for (let j = 0; j < m; j++) {
        if (base[_baseAt[j]] === id) {
          b = _baseAt[j];
          break;
        }
      }
    }
    let mask = 0;
    if (b < 0) mask = added;
    else for (let k = 1; k < width; k++) if (cur[o + k] !== base[b + k]) mask |= 1 << (k - 1);
    _matchAt[i] = b;
    _masks[i] = mask;
    if (mask !== 0) changed = true;
  }
  if (!changed) {
    w.uv(0);
    return;
  }
  w.uv(2 + n * 2 + (same ? 1 : 0));
  if (!same) for (let i = 0; i < n; i++) w.sv(cur[_curAt[i]]);
  for (let i = 0; i < n; i++) {
    const o = _curAt[i];
    const mask = _masks[i];
    w.uv(mask);
    if (mask === added) {
      for (let k = 1; k < width; k++) w.sv(cur[o + k]);
    } else if (mask !== 0) {
      const b = _matchAt[i];
      for (let k = 1; k < width; k++) if (mask & (1 << (k - 1))) w.sv(cur[o + k] - base[b + k]);
    }
  }
}

/** @returns {number[]} the rows writeTable described (`base` itself when unchanged) */
function readTable(r, width, base) {
  const h = r.uv();
  if (h === 0) return base;
  if (h === 1) {
    const n = r.uv();
    if (n > MAX_TABLE_ROWS) malformed(); // table too long
    const out = new Array(n * width);
    for (let i = 0; i < out.length; i++) out[i] = r.num();
    return out;
  }
  const same = (h - 2) % 2;
  const n = (h - 2 - same) / 2;
  if (n > MAX_TABLE_ROWS) malformed(); // table too long
  const baseRows = base.length / width;
  if (same && n !== baseRows) malformed(); // table rows differ from the baseline
  const out = new Array(n * width);
  for (let i = 0; i < n; i++) out[i * width] = same ? base[i * width] : r.sv();
  const added = 1 << (width - 1);
  for (let i = 0; i < n; i++) {
    const o = i * width;
    const mask = r.uv();
    if (mask === added) {
      for (let k = 1; k < width; k++) out[o + k] = r.sv();
      continue;
    }
    let b = -1;
    if (same) {
      b = o;
    } else {
      for (let j = 0; j < baseRows; j++) {
        if (base[j * width] === out[o]) {
          b = j * width;
          break;
        }
      }
      if (b < 0) malformed(); // a changed row the baseline lacks
    }
    for (let k = 1; k < width; k++) out[o + k] = mask & (1 << (k - 1)) ? base[b + k] + r.sv() : base[b + k];
  }
  return out;
}

/** Self against the baseline's: the changed fields (count, then index gap + num each), or all of them. */
function writeSelf(w, cur, base) {
  if (!base) {
    for (let i = 0; i < cur.length; i++) w.num(cur[i]);
    return;
  }
  let count = 0;
  for (let i = 0; i < cur.length; i++) if (cur[i] !== base[i]) count++;
  w.uv(count);
  let prev = -1;
  for (let i = 0; i < cur.length; i++) {
    if (cur[i] === base[i]) continue;
    w.uv(i - prev - 1);
    prev = i;
    w.num(cur[i]);
  }
}

function readSelf(r, base) {
  if (!base) {
    const out = new Array(PLAYER_STATE_WIRE_LENGTH);
    for (let i = 0; i < out.length; i++) out[i] = r.num();
    return out;
  }
  const out = base.slice();
  const count = r.uv();
  let at = -1;
  for (let c = 0; c < count; c++) {
    at += r.uv() + 1;
    if (at >= out.length) malformed(); // self field out of range
    out[at] = r.num();
  }
  return out;
}

/** @type {ByteWriter|null} */
let _events = null;
/**
 * The events of one snapshot, encoded once for every recipient: uv count, then per event uv code,
 * uv age and its fields exactly as packEvent quantised them (b as a byte, a / E as uv length + num
 * each, everything else num).
 * @param {GameEvent[]} events @param {number} snapTick
 * @returns {Uint8Array} a view that the next call writes over: hand it to writeSnapshot before then
 */
export function encodeEvents(events, snapTick) {
  const w = (_events ||= new ByteWriter(512));
  w.reset();
  w.uv(events.length);
  for (let e = 0; e < events.length; e++) {
    const arr = packEvent(events[e], snapTick);
    const fields = EVENT_BY_CODE.get(arr[0])[2];
    w.uv(arr[0]);
    w.uv(arr[1]);
    for (let i = 0; i < fields.length; i++) {
      const v = arr[i + EVENT_HEADER_LENGTH];
      const kind = fields[i][1];
      if (kind === 'b') {
        w.u8(v);
      } else if (kind === 'a' || kind === 'E') {
        w.uv(v.length);
        for (let k = 0; k < v.length; k++) w.num(v[k]);
      } else {
        w.num(v);
      }
    }
  }
  return w.buf.subarray(0, w.len);
}

/** @returns {any[][]} the events in their packEvent form */
function readEvents(r) {
  const n = r.uv();
  if (n > MAX_EVENTS) malformed(); // too many events
  const out = [];
  for (let e = 0; e < n; e++) {
    const code = r.uv();
    const def = EVENT_BY_CODE.get(code);
    if (!def) malformed(); // unknown event code
    const fields = def[2];
    const arr = [code, r.uv()];
    for (let i = 0; i < fields.length; i++) {
      const kind = fields[i][1];
      if (kind === 'b') {
        arr.push(r.u8());
      } else if (kind === 'a' || kind === 'E') {
        const len = r.uv();
        if (len > MAX_TABLE_ROWS) malformed(); // list too long
        const list = new Array(len);
        for (let k = 0; k < len; k++) list[k] = r.num();
        arr.push(list);
      } else {
        arr.push(r.num());
      }
    }
    out.push(arr);
  }
  return out;
}

/**
 * Write one snapshot frame: `cur` as a delta against `base` (null = a full frame).
 * @param {ByteWriter} w @param {SnapshotFrame} cur @param {SnapshotFrame|null} base
 * @param {Uint8Array} events encodeEvents output for this snapshot
 */
export function writeSnapshot(w, cur, base, events) {
  w.u8(HOT.SNAPSHOT);
  w.uv(cur.seq);
  w.uv(base ? cur.seq - base.seq : 0);
  let headDelta = !!base;
  for (let i = 0; i < HEAD.length && headDelta; i++) headDelta = wireInt(cur[HEAD[i]]) && wireInt(base[HEAD[i]]);
  w.u8((cur.self ? SNAP_SELF : 0) | (cur.fresh ? SNAP_FRESH : 0) | (headDelta ? SNAP_HEAD_DELTA : 0) | (cur.bomb ? SNAP_BOMB : 0) | (cur.revives && cur.revives.length ? SNAP_REVIVES : 0) | (cur.control !== null && cur.control !== undefined ? SNAP_CONTROL : 0) | (cur.zombies ? SNAP_ZOMBIES : 0));
  for (let i = 0; i < HEAD.length; i++) w.num(headDelta ? cur[HEAD[i]] - base[HEAD[i]] : cur[HEAD[i]]);
  if (cur.self) writeSelf(w, cur.self, base ? base.self : null);
  writeTable(w, PUBLIC_ROW, cur.players, cur.skip, base ? base.players : NO_ROWS, base ? base.skip : -1);
  writeTable(w, PROJECTILE_ROW, cur.projectiles, -1, base ? base.projectiles : NO_ROWS, -1);
  writeTable(w, SMOKE_ROW, cur.smokes, -1, base ? base.smokes : NO_ROWS, -1);
  writeTable(w, SCORE_ROW, cur.scores, -1, base ? base.scores : NO_ROWS, -1);
  // The bomb (Demolition, 6.10): twelve numbers whole, every frame (flag 8). Never delta'd against
  // a baseline: progress must be the truth this tick, and twelve varints are cheap.
  if (cur.bomb) for (let i = 0; i < cur.bomb.length; i++) w.num(cur.bomb[i]);
  // Revive channels (PROTOCOL 39): complete, never delta'd — the recipient's own team's
  // downed players only, six unsigned varints a row (id, downBy, bleedEndsAt, reviveBy, reviveMs, blocked).
  if (cur.revives && cur.revives.length) {
    w.uv(cur.revives.length / REVIVE_ROW);
    for (let i = 0; i < cur.revives.length; i++) w.uv(cur.revives[i]);
  }
  // Stronghold control (PROTOCOL 39): one byte — 0 empty, 1 ALPHA, 2 BRAVO, 3 contested.
  if (cur.control !== null && cur.control !== undefined) w.u8(cur.control);
  // Graveyard (PROTOCOL 40): the complete per-recipient block (flag 64), never delta'd.
  // cur.zombies is flat: {wave:[6 uv], viewId, survivors:[6/row], enemies:[id,kind,x,y,z,yaw,hp,flags,actionUntil],
  // clouds:[id,x,y,z,until], rockets:[id,owner,x,y,z], cues:[id,tick,code,entity,by,x,y,z,value]} with
  // positions qPos-packed and yaw qAng-packed already (see encodeSnapshot / server/snapshot.js).
  if (cur.zombies) {
    const z = cur.zombies;
    for (let i = 0; i < 6; i++) w.uv(z.wave[i]);
    w.uv(z.viewId || 0);
    w.uv(z.survivors.length / 6);
    for (let i = 0; i < z.survivors.length; i++) w.uv(z.survivors[i]);
    w.uv(z.enemies.length / 9);
    for (let i = 0; i < z.enemies.length; i += 9) {
      w.uv(z.enemies[i]); w.uv(z.enemies[i + 1]);
      w.num(z.enemies[i + 2]); w.num(z.enemies[i + 3]); w.num(z.enemies[i + 4]); w.num(z.enemies[i + 5]);
      w.uv(z.enemies[i + 6]); w.uv(z.enemies[i + 7]); w.uv(z.enemies[i + 8]);
    }
    w.uv(z.clouds.length / 5);
    for (let i = 0; i < z.clouds.length; i += 5) {
      w.uv(z.clouds[i]); w.num(z.clouds[i + 1]); w.num(z.clouds[i + 2]); w.num(z.clouds[i + 3]); w.uv(z.clouds[i + 4]);
    }
    w.uv(z.rockets.length / 5);
    for (let i = 0; i < z.rockets.length; i += 5) {
      w.uv(z.rockets[i]); w.uv(z.rockets[i + 1]); w.num(z.rockets[i + 2]); w.num(z.rockets[i + 3]); w.num(z.rockets[i + 4]);
    }
    w.uv(z.cues.length / 9);
    for (let i = 0; i < z.cues.length; i += 9) {
      w.uv(z.cues[i]); w.uv(z.cues[i + 1]); w.uv(z.cues[i + 2]); w.uv(z.cues[i + 3]); w.uv(z.cues[i + 4]);
      w.num(z.cues[i + 5]); w.num(z.cues[i + 6]); w.num(z.cues[i + 7]); w.uv(z.cues[i + 8]);
    }
  }
  w.bytes(events);
}

function rowsOf(flat, width) {
  const out = new Array(flat.length / width);
  for (let i = 0; i < out.length; i++) out[i] = flat.slice(i * width, i * width + width);
  return out;
}

/**
 * The receiving end of one socket's snapshots: keeps the last SNAPSHOT_KEEP frames it rebuilt and
 * turns each new one into a Snapshot. Make one per socket; reset() it when the socket is replaced.
 */
export function createSnapshotReader() {
  /** @type {(SnapshotFrame|null)[]} */
  const ring = new Array(SNAPSHOT_KEEP).fill(null);
  let newest = 0;
  /** Bytes per section of the last frame read (the load test reports them). */
  const last = { bytes: 0, full: false, header: 0, self: 0, players: 0, projectiles: 0, smokes: 0, scores: 0, bomb: 0, revives: 0, control: 0, zombies: 0, events: 0 };

  function readFrame(bytes) {
    const r = new ByteReader(bytes);
    if (r.u8() !== HOT.SNAPSHOT) return null;
    const seq = r.uv();
    const back = r.uv();
    if (seq < 1) return null;
    /** @type {any} */
    let base = null;
    if (back > 0) {
      const at = seq - back;
      base = at > 0 ? ring[at % SNAPSHOT_KEEP] : null;
      if (!base || base.seq !== at) {
        // Never rebuilt here, or long gone: ask for a whole frame.
        newest = 0;
        return null;
      }
    }
    const flags = r.u8();
    if (flags & ~SNAP_KNOWN_MASK) malformed(); // unknown section: never guess at its size
    if (flags & SNAP_HEAD_DELTA && !base) malformed(); // header differences without a baseline
    const head = flags & SNAP_HEAD_DELTA ? (k) => base[k] + r.num() : () => r.num();
    const tick = head('tick');
    const time = head('time');
    const ack = head('ack');
    const phase = head('phase');
    const timeLeft = head('timeLeft');
    const scoreA = head('scoreA');
    const scoreB = head('scoreB');
    const round = head('round');
    let at = r.pos;
    const header = at;
    const self = flags & SNAP_SELF ? readSelf(r, base ? base.self : null) : null;
    const selfBytes = r.pos - at;
    at = r.pos;
    const players = readTable(r, PUBLIC_ROW, base ? base.players : NO_ROWS);
    const playerBytes = r.pos - at;
    at = r.pos;
    const projectiles = readTable(r, PROJECTILE_ROW, base ? base.projectiles : NO_ROWS);
    const projectileBytes = r.pos - at;
    at = r.pos;
    const smokes = readTable(r, SMOKE_ROW, base ? base.smokes : NO_ROWS);
    const smokeBytes = r.pos - at;
    at = r.pos;
    const scores = readTable(r, SCORE_ROW, base ? base.scores : NO_ROWS);
    const scoreBytes = r.pos - at;
    at = r.pos;
    const bomb = flags & SNAP_BOMB ? Array.from({ length: BOMB_ROW }, () => r.num()) : null;
    const bombBytes = r.pos - at;
    at = r.pos;
    let revives = null;
    if (flags & SNAP_REVIVES) {
      const count = r.uv();
      if (count > 12) malformed();
      revives = new Array(count * REVIVE_ROW);
      for (let i = 0; i < count; i++) {
        const id = r.uv();
        if (!(id >= 1)) malformed();
        for (let k = 0; k < i; k++) if (revives[k * REVIVE_ROW] === id) malformed();
        revives[i * REVIVE_ROW] = id;
        for (let k = 1; k < REVIVE_ROW; k++) revives[i * REVIVE_ROW + k] = r.uv();
        if (revives[i * REVIVE_ROW + 5] > 1) malformed();
      }
    }
    const revivesBytes = r.pos - at;
    at = r.pos;
    const control = flags & SNAP_CONTROL ? r.u8() : null;
    if (control !== null && control > 3) malformed();
    const controlBytes = r.pos - at;
    at = r.pos;
    let zombies = null;
    if (flags & SNAP_ZOMBIES) {
      const wave = [r.uv(), r.uv(), r.uv(), r.uv(), r.uv(), r.uv()];
      const viewId = r.uv();
      const readRows = (cols, cap, fill) => {
        const count = r.uv();
        if (count > cap) malformed();
        const out = new Array(count * cols);
        for (let i = 0; i < count; i++) fill(out, i * cols);
        return out;
      };
      const survivors = readRows(6, 4, (o, k) => { for (let c = 0; c < 6; c++) o[k + c] = r.uv(); });
      const enemies = readRows(9, 18, (o, k) => {
        o[k] = r.uv(); o[k + 1] = r.uv();
        if (!(o[k] >= 1) || o[k + 1] > 5) malformed();
        o[k + 2] = r.num(); o[k + 3] = r.num(); o[k + 4] = r.num(); o[k + 5] = r.num();
        o[k + 6] = r.uv(); o[k + 7] = r.uv(); o[k + 8] = r.uv();
        if (o[k + 7] > 127) malformed();
      });
      const clouds = readRows(5, 18, (o, k) => { o[k] = r.uv(); if (!(o[k] >= 1)) malformed(); o[k + 1] = r.num(); o[k + 2] = r.num(); o[k + 3] = r.num(); o[k + 4] = r.uv(); });
      const rockets = readRows(5, 8, (o, k) => { o[k] = r.uv(); if (!(o[k] >= 1)) malformed(); o[k + 1] = r.uv(); o[k + 2] = r.num(); o[k + 3] = r.num(); o[k + 4] = r.num(); });
      const cues = readRows(9, 64, (o, k) => {
        o[k] = r.uv(); o[k + 1] = r.uv(); o[k + 2] = r.uv(); o[k + 3] = r.uv(); o[k + 4] = r.uv();
        o[k + 5] = r.num(); o[k + 6] = r.num(); o[k + 7] = r.num(); o[k + 8] = r.uv();
      });
      zombies = { wave, viewId, survivors, enemies, clouds, rockets, cues };
    }
    const zombiesBytes = r.pos - at;
    at = r.pos;
    const events = readEvents(r);
    if (!r.done) malformed(); // bytes after the snapshot
    const snap = decodeSnapshot([HOT.SNAPSHOT, tick, time, ack, phase, timeLeft, scoreA, scoreB, round, self || 0, rowsOf(players, PUBLIC_ROW),
      rowsOf(projectiles, PROJECTILE_ROW), rowsOf(smokes, SMOKE_ROW), events, flags & SNAP_FRESH ? rowsOf(scores, SCORE_ROW) : 0, bomb || 0, revives || 0, control, zombies]);
    // A frame that arrives after a newer one of its slot is not kept: the newer one may be acknowledged.
    const slot = seq % SNAPSHOT_KEEP;
    if (!ring[slot] || ring[slot].seq < seq) {
      ring[slot] = { seq, tick, time, ack, phase, timeLeft, scoreA, scoreB, round, fresh: (flags & SNAP_FRESH) !== 0, self, players, skip: -1, projectiles, smokes, scores, bomb, revives, control, zombies };
    }
    if (seq > newest) newest = seq;
    last.bytes = bytes.length;
    last.full = !base;
    last.header = header;
    last.self = selfBytes;
    last.players = playerBytes;
    last.projectiles = projectileBytes;
    last.smokes = smokeBytes;
    last.scores = scoreBytes;
    last.bomb = bombBytes;
    last.revives = revivesBytes;
    last.control = controlBytes;
    last.zombies = zombiesBytes;
    last.events = r.pos - at;
    return snap;
  }

  return {
    /**
     * @param {Uint8Array} bytes one binary frame
     * @returns {Snapshot|null} null when malformed, or when its baseline is not here (ack() is then 0)
     */
    read(bytes) {
      try {
        return readFrame(bytes);
      } catch {
        return null;
      }
    },
    /** What the next input acknowledges: the newest frame rebuilt, 0 for none (the next comes whole). */
    ack: () => newest,
    reset() {
      ring.fill(null);
      newest = 0;
    },
    last,
  };
}

/** Decoded ZombiesState -> the flat wire shape writeSnapshot writes (positions cm, yaw mrad). */
export function packZombies(z) {
  const w = z.waveInfo || {};
  return {
    wave: [w.wave || 0, Math.max(0, Math.round(w.intermissionMs || 0)), w.remaining || 0, Math.max(0, Math.round(w.nukeAt || 0)), Math.max(0, Math.ceil(w.bossHp || 0)), Math.max(0, Math.ceil(w.bossMaxHp || 0))],
    viewId: z.viewId || 0,
    survivors: (z.survivors || []).flatMap((r) => [r.id, r.perks || 0, r.scrap || 0, r.kills || 0, r.headshots || 0, r.revives || 0]),
    enemies: (z.enemies || []).flatMap((e) => [e.id, ZOMBIE_KINDS.indexOf(e.zombieKind), qPos(e.x), qPos(e.y), qPos(e.z), qAng(e.yaw), Math.max(0, Math.ceil(e.hp || 0)), e.flags || 0, Math.max(0, Math.round(e.actionUntil || 0))]),
    clouds: (z.clouds || []).flatMap((c) => [c.id, qPos(c.x), qPos(c.y), qPos(c.z), Math.max(0, Math.round(c.until || 0))]),
    rockets: (z.rockets || []).flatMap((r) => [r.id, r.owner || 0, qPos(r.x), qPos(r.y), qPos(r.z)]),
    cues: (z.cues || []).flatMap((c) => [c.id, c.tick || 0, c.code || 0, c.entity || 0, c.by || 0, qPos(c.x || 0), qPos(c.y || 0), qPos(c.z || 0), c.value || 0]),
  };
}

/** Flat wire shape -> decoded ZombiesState. */
function unpackZombies(z) {
  return {
    waveInfo: { wave: z.wave[0], intermissionMs: z.wave[1], remaining: z.wave[2], nukeAt: z.wave[3], bossHp: z.wave[4], bossMaxHp: z.wave[5] },
    viewId: z.viewId || 0,
    survivors: rowsOf(z.survivors, 6).map((r) => ({ id: r[0], perks: r[1], scrap: r[2], kills: r[3], headshots: r[4], revives: r[5] })),
    enemies: rowsOf(z.enemies, 9).map((r) => ({ id: r[0], zombieKind: ZOMBIE_KINDS[r[1]] || ZOMBIE_KINDS[0], x: uPos(r[2]), y: uPos(r[3]), z: uPos(r[4]), yaw: uAng(r[5]), hp: r[6], flags: r[7], actionUntil: r[8] })),
    clouds: rowsOf(z.clouds, 5).map((r) => ({ id: r[0], x: uPos(r[1]), y: uPos(r[2]), z: uPos(r[3]), until: r[4] })),
    rockets: rowsOf(z.rockets, 5).map((r) => ({ id: r[0], owner: r[1], x: uPos(r[2]), y: uPos(r[3]), z: uPos(r[4]) })),
    cues: rowsOf(z.cues, 9).map((r) => ({ id: r[0], tick: r[1], code: r[2], entity: r[3], by: r[4], x: uPos(r[5]), y: uPos(r[6]), z: uPos(r[7]), value: r[8] })),
  };
}

/** @type {ByteWriter|null} */
let _full = null;
/**
 * A full binary frame of a Snapshot (tests, the dev harness's mini server).
 * @param {Snapshot} s @param {number} [seq] the frame's number on its socket
 * @returns {Uint8Array}
 */
export function encodeSnapshot(s, seq = 1) {
  const cur = {
    seq, tick: s.tick, time: Math.round(s.time), ack: s.ack, phase: s.phase, timeLeft: Math.round(s.timeLeft), scoreA: s.teamScores[0], scoreB: s.teamScores[1], round: s.round || 0,
    fresh: !!s.scores, self: s.self ? packPlayerState(s.self) : null, players: s.players.flatMap(packPublicPlayer), skip: -1,
    projectiles: s.projectiles.flatMap(packProjectile), smokes: s.smokes.flatMap(packSmoke), scores: s.scores ? s.scores.flatMap(packScoreRow) : NO_ROWS,
    bomb: s.bomb ? packBombInfo(s.bomb) : null,
    revives: s.revives && s.revives.length ? s.revives.flatMap((r) => [r.id, r.by || 0, Math.round(r.bleedEndsAt || 0), r.reviveBy || 0, Math.floor(r.reviveMs || 0), r.blocked ? 1 : 0]) : null,
    control: s.control ? (s.control.contested ? 3 : s.control.holder || 0) : null,
    zombies: s.zombies ? packZombies(s.zombies) : null,
  };
  const w = (_full ||= new ByteWriter(1024));
  w.reset();
  writeSnapshot(w, cur, null, encodeEvents(s.events, s.tick));
  return w.toBytes();
}

/**
 * @param {any[]} a the parsed snapshot array
 * @returns {Snapshot} fresh objects (safe to keep in the interpolation buffer)
 */
export function decodeSnapshot(a) {
  return {
    tick: a[1],
    time: a[2],
    ack: a[3],
    phase: a[4],
    timeLeft: a[5],
    teamScores: [a[6], a[7]],
    round: a[8],
    self: a[9] ? unpackPlayerState(a[9]) : null,
    players: a[10].map((p) => unpackPublicPlayer(p)),
    projectiles: a[11].map(unpackProjectile),
    smokes: a[12].map(unpackSmoke),
    events: a[13].map((e) => unpackEvent(e, a[1], a[2])),
    scores: a[14] ? a[14].map(unpackScoreRow) : null,
    bomb: a[15] ? unpackBombInfo(a[15]) : null,
    revives: a[16] ? rowsOf(a[16], REVIVE_ROW).map((r) => ({ id: r[0], by: r[1], bleedEndsAt: r[2], reviveBy: r[3], reviveMs: r[4], blocked: r[5] === 1 })) : [],
    control: a[17] === null || a[17] === undefined ? null : { holder: a[17] === 3 ? 0 : a[17], contested: a[17] === 3 },
    zombies: a[18] ? unpackZombies(a[18]) : null,
  };
}

// ----------------------------------------------------------- validation ---
/**
 * Clean a callsign. Letters, digits, space and _ - . [ ] only.
 * @param {any} raw @returns {string|null} null when too short after cleaning
 */
export function sanitizeName(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/[^\p{L}\p{N} _\-.[\]]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
  return s.length >= NAME_MIN ? s : null;
}
/** @param {any} raw @returns {string|null} null when empty */
export function sanitizeChat(raw) {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
  return s.length > 0 ? s : null;
}
/** @param {any} raw @returns {string|null} upper-cased valid room code or null */
export function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toUpperCase();
  if (s.length !== ROOM_CODE_LENGTH) return null;
  for (let i = 0; i < s.length; i++) if (!ROOM_CODE_ALPHABET.includes(s[i])) return null;
  return s;
}
/**
 * A uniform integer in [0, n) from the host's CSPRNG, rejection-sampled so no alphabet index is
 * favoured: `crypto.randomInt` where a host offers it, else `crypto.getRandomValues` (present in
 * browsers and Node alike). Room codes are guessable-by-design (short), so they must at least be
 * drawn unpredictably. Throws where no CSPRNG exists rather than falling back to a weak one.
 * @param {number} n @returns {number}
 */
function cryptoInt(n) {
  const c = /** @type {any} */ (globalThis.crypto);
  if (c && typeof c.randomInt === 'function') return c.randomInt(n);
  if (c && typeof c.getRandomValues === 'function') {
    const limit = 0x100000000 - (0x100000000 % n);
    const buf = new Uint32Array(1);
    let v;
    do {
      c.getRandomValues(buf);
      v = buf[0];
    } while (v >= limit);
    return v % n;
  }
  throw new Error('generateRoomCode: no crypto.getRandomValues available');
}

/**
 * A room code. With no `rng` the indexes come from the CSPRNG above; an injected `rng` (the
 * deterministic tests, a seeded manager) is used as given instead.
 * @param {() => number} [rng] @returns {string}
 */
export function generateRoomCode(rng) {
  let s = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    s += ROOM_CODE_ALPHABET[rng ? Math.floor(rng() * ROOM_CODE_ALPHABET.length) : cryptoInt(ROOM_CODE_ALPHABET.length)];
  }
  return s;
}
/** @param {string} origin e.g. location.origin @param {string} code @param {string|null} [portal] */
export function inviteUrl(origin, code, portal = null) {
  return `${origin}/?${portal ? `portal=${encodeURIComponent(portal)}&` : ''}room=${code}`;
}

/**
 * A squad code (6.1): friends share one so Quick Play seats them together through matches. It is a
 * room code in every way that matters (the same length and alphabet, drawn by the same crypto path),
 * normalised the same way, or null when it is not one.
 * @param {any} raw @returns {string|null}
 */
export function normalizeSquadCode(raw) {
  return normalizeRoomCode(raw);
}
/** @param {() => number} [rng] @returns {string} a fresh squad code (generateRoomCode's path) */
export function generateSquadCode(rng) {
  return generateRoomCode(rng);
}
/** The link that puts a friend in this squad: `?squad=`, read at boot like `?room=` (6.1). @param {string} origin @param {string} code */
export function squadUrl(origin, code) {
  return `${origin}/?squad=${code}`;
}

/** A host-pasted external voice link is at most this long (CONTRACT 4.2). */
export const VOICE_LINK_MAX = 512;

/** @param {string} mapId @returns {RoomSettings} */
export function defaultRoomSettings(mapId) {
  return {
    mapId,
    mode: 'tdm',
    scoreLimit: DEFAULT_SCORE_LIMIT.tdm,
    timeLimit: DEFAULT_TIME_LIMIT,
    rounds: DEFAULT_DEMOLITION_ROUNDS,
    botCount: DEFAULT_BOT_COUNT,
    botDifficulty: DEFAULT_BOT_DIFFICULTY,
    isPublic: false,
    voiceLink: '',
  };
}

/**
 * Apply a partial settings patch to `base`. Unknown keys are ignored. Changing
 * the mode without also giving a scoreLimit resets it to the new mode's default.
 * @param {RoomSettings} base
 * @param {any} patch
 * @param {readonly string[]} [allowedMapIds] when given, mapId must be one of them. The server
 *   passes availableMapIds() (every map that built, dev maps included); the lobby picker
 *   offers only selectableMaps().
 * @returns {{ok: true, settings: RoomSettings} | {ok: false, error: string}}
 */
export function applyRoomSettings(base, patch, allowedMapIds) {
  if (!patch || typeof patch !== 'object') return { ok: false, error: 'settings: not an object' };
  const s = { ...base };
  if ('mapId' in patch) {
    if (typeof patch.mapId !== 'string' || (allowedMapIds && !allowedMapIds.includes(patch.mapId))) return { ok: false, error: 'mapId: unknown map' };
    s.mapId = patch.mapId;
  }
  if ('mode' in patch) {
    if (!MODE_IDS.includes(patch.mode)) return { ok: false, error: 'mode: must be tdm, ffa, bomb, sitehold or zombies' };
    s.mode = patch.mode;
  }
  // Graveyard has exactly one map: entering the mode without a mapId selects it (when built).
  if (s.mode === MODE.ZOMBIES && !('mapId' in patch)) {
    if (allowedMapIds && !allowedMapIds.includes('graveyard')) return { ok: false, error: 'mapId: graveyard unavailable' };
    s.mapId = 'graveyard';
  }
  // Botless by construction: entering the mode without a botCount drops the inherited default
  // (an explicit botCount in the patch still fails the pair validation below).
  if (s.mode === MODE.ZOMBIES && !('botCount' in patch)) s.botCount = 0;
  // Leaving Graveyard without a mapId must not strand the room on the graveyard map (the pair
  // validation below rejects it): fall back to the first competitive map the server offers.
  if (base.mode === MODE.ZOMBIES && s.mode !== MODE.ZOMBIES && !('mapId' in patch)) {
    const fallback = allowedMapIds
      ? ['drydock', 'sandhaven', 'railyard', 'testrange'].find((id) => allowedMapIds.includes(id)) ?? allowedMapIds.find((id) => id !== 'graveyard')
      : undefined;
    if (fallback) s.mapId = fallback;
  }
  // The rounds of a Demolition match (6.10): 5 or 11. They are the room's setting, and they decide
  // the score limit, so they are read before it.
  if ('rounds' in patch) {
    if (!DEMOLITION_ROUNDS.includes(patch.rounds)) return { ok: false, error: 'rounds: must be 5 or 11' };
    s.rounds = patch.rounds;
  } else if (s.mode !== base.mode) {
    s.rounds = DEFAULT_DEMOLITION_ROUNDS;
  }
  if (s.mode === MODE.DEMOLITION) {
    // The rounds decide the score limit: the rounds a side must win to take the match.
    if ('scoreLimit' in patch) return { ok: false, error: 'scoreLimit: not allowed for this mode' };
    s.scoreLimit = Math.ceil(s.rounds / 2);
  } else {
    s.rounds = DEFAULT_DEMOLITION_ROUNDS;
    if ('scoreLimit' in patch) {
      if (!SCORE_LIMITS[s.mode].includes(patch.scoreLimit)) return { ok: false, error: 'scoreLimit: not allowed for this mode' };
      s.scoreLimit = patch.scoreLimit;
    } else if (s.mode !== base.mode || !SCORE_LIMITS[s.mode].includes(s.scoreLimit)) {
      s.scoreLimit = DEFAULT_SCORE_LIMIT[s.mode];
    }
  }
  if ('timeLimit' in patch) {
    if (!TIME_LIMITS.includes(patch.timeLimit)) return { ok: false, error: 'timeLimit: not allowed' };
    s.timeLimit = patch.timeLimit;
  } else if (s.mode !== base.mode) {
    // Every mode has its own clock: Demolition's match is longer than the others'.
    s.timeLimit = DEFAULT_TIME_LIMIT_BY_MODE[s.mode];
  }
  if ('botCount' in patch) {
    if (!Number.isInteger(patch.botCount) || patch.botCount < 0 || patch.botCount > MAX_BOTS) return { ok: false, error: 'botCount: must be 0..11' };
    s.botCount = patch.botCount;
  }
  if ('botDifficulty' in patch) {
    if (!BOT_DIFFICULTIES.includes(patch.botDifficulty)) return { ok: false, error: 'botDifficulty: unknown' };
    s.botDifficulty = patch.botDifficulty;
  }
  if ('isPublic' in patch) {
    if (typeof patch.isPublic !== 'boolean') return { ok: false, error: 'isPublic: must be boolean' };
    s.isPublic = patch.isPublic;
  }
  if ('voiceLink' in patch) {
    // The host-pasted external voice link (CONTRACT 4.2): '' clears it; anything else must be one
    // https URL with no whitespace or control characters. The strip for public rooms is below,
    // after the effective pair is validated — an invalid link is refused even then.
    const v = patch.voiceLink;
    if (typeof v !== 'string' || v.length > VOICE_LINK_MAX || /[\s\u0000-\u001f\u007f]/.test(v)) return { ok: false, error: 'voiceLink: must be an https link' };
    if (v !== '') {
      let u;
      try { u = new URL(v); } catch { return { ok: false, error: 'voiceLink: must be an https link' }; }
      if (u.protocol !== 'https:' || !u.hostname) return { ok: false, error: 'voiceLink: must be an https link' };
    }
    s.voiceLink = v;
  }
  // Settings shaped before the field existed (fixtures, an older base) normalize to no link.
  if (typeof s.voiceLink !== 'string') s.voiceLink = '';
  // The effective pair is validated whole (Graveyard: private, botless, open-ended, one map).
  if (s.mode === MODE.ZOMBIES) {
    if (s.mapId !== 'graveyard') return { ok: false, error: 'mapId: Graveyard plays on the graveyard map' };
    if (s.isPublic) return { ok: false, error: 'isPublic: Graveyard is a private room mode' };
    if (s.botCount > 0) return { ok: false, error: 'botCount: Graveyard has no bots' };
    s.scoreLimit = 0;
    s.timeLimit = 0;
  } else if (s.mapId === 'graveyard') {
    return { ok: false, error: 'mapId: graveyard is Graveyard only' };
  }
  // A public room never carries a voice link: cleared the moment it becomes public, and a
  // patch that sets one while public is ignored (validated above, never stored or broadcast).
  if (s.isPublic) s.voiceLink = '';
  return { ok: true, settings: s };
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const CLIENT_CHECKS = {
  // `build` is optional here on purpose: a stale client without it must reach the VERSION reply, not BAD_MESSAGE.
  [C2S.HELLO]: (m) => (!Number.isInteger(m.v) ? 'v: integer required' : m.build !== undefined && typeof m.build !== 'string' ? 'build: string expected' : m.guest !== undefined && typeof m.guest !== 'string' ? 'guest: string expected' : null),
  [C2S.CREATE_ROOM]: (m) => (typeof m.name !== 'string' ? 'name: string required' : m.settings !== undefined && !isObj(m.settings) ? 'settings: object expected' : null),
  [C2S.JOIN_ROOM]: (m) => (typeof m.name !== 'string' ? 'name: string required' : typeof m.code !== 'string' ? 'code: string required' : m.spectator !== undefined && typeof m.spectator !== 'boolean' ? 'spectator: boolean required' : null),
  [C2S.QUICK_PLAY]: (m) => (typeof m.name !== 'string' ? 'name: string required' : m.squad !== undefined && !normalizeSquadCode(m.squad) ? 'squad: code expected' : null),
  [C2S.LEAVE_ROOM]: () => null,
  [C2S.SET_TEAM]: (m) => (m.team === 0 || m.team === 1 || m.team === 2 ? null : 'team: must be 0, 1 or 2'),
  [C2S.SET_LOADOUT]: (m) => (isObj(m.loadout) ? null : 'loadout: object required'),
  [C2S.BUY]: (m) => (typeof m.slot !== 'string' ? 'slot: string required' : !BUY_SLOTS.includes(m.slot) ? 'slot: unknown slot' : typeof m.id !== 'string' ? 'id: string required' : null),
  [C2S.UPDATE_SETTINGS]: (m) => (isObj(m.settings) ? null : 'settings: object required'),
  [C2S.START_MATCH]: () => null,
  [C2S.KICK]: (m) => (Number.isInteger(m.id) ? null : 'id: integer required'),
  [C2S.CHAT]: (m) => (typeof m.text !== 'string' ? 'text: string required' : m.team !== undefined && typeof m.team !== 'boolean' ? 'team: boolean expected' : null),
  [C2S.LOADED]: () => null,
  [C2S.INPUT]: (m) => (Array.isArray(m.cmds) && m.cmds.length <= MAX_CMDS_PER_MESSAGE ? null : `cmds: 0..${MAX_CMDS_PER_MESSAGE} expected`),
  [C2S.PING]: (m) => (Number.isFinite(m.clientTime) ? null : 'clientTime: missing'),
  [C2S.EQUIP]: (m) => (typeof m.kind !== 'string' ? 'kind: string required' : typeof m.id !== 'string' ? 'id: string required' : null),
  [C2S.SAVE_LOADOUT]: (m) => (!Number.isInteger(m.slot) ? 'slot: integer required' : !isObj(m.loadout) ? 'loadout: object required' : null),
  [C2S.SET_READY]: (m) => (typeof m.ready === 'boolean' ? null : 'ready: boolean required'),
  [C2S.PLAY_AGAIN]: (m) => (typeof m.name !== 'string' ? 'name: string required' : m.loadout !== undefined && !isObj(m.loadout) ? 'loadout: object expected' : m.squad !== undefined && !normalizeSquadCode(m.squad) ? 'squad: code expected' : null),
  [C2S.BACK_TO_ROOM]: () => null,
  [C2S.HOLD_RESPAWN]: (m) => (typeof m.on === 'boolean' ? null : 'on: boolean required'),
  [C2S.CONTEXT_PING]: (m) => (Number.isFinite(m.x) && Number.isFinite(m.y) && Number.isFinite(m.z) ? null : 'x, y, z: finite numbers required'),
  [C2S.VENDING_BUY]: (m) => {
    const keys = Object.keys(m);
    if (keys.length !== 5 || !keys.includes('t') || !keys.includes('matchId') || !keys.includes('requestId') || !keys.includes('machineId') || !keys.includes('itemId')) return 'vendingBuy: exact fields required';
    if (!Number.isSafeInteger(m.matchId) || m.matchId < 1) return 'matchId: positive integer required';
    if (!Number.isInteger(m.requestId) || m.requestId < 1 || m.requestId > 2147483647) return 'requestId: integer out of range';
    if (typeof m.machineId !== 'string' || !m.machineId || m.machineId.length > 24) return 'machineId: string required';
    if (typeof m.itemId !== 'string' || !m.itemId || m.itemId.length > 24) return 'itemId: string required';
    return null;
  },
  // Team voice signalling (4.2): `data` is the RTCSessionDescription / RTCIceCandidate JSON the
  // peer produced; the server shape-checks it here and bounds its size in server/validate.js.
  [C2S.VOICE]: (m) => (!VOICE_KINDS.includes(m.kind) ? 'kind: offer, answer, ice or leave' : !Number.isInteger(m.to) ? 'to: playerId required' : m.kind === 'leave' ? (m.data === undefined || m.data === null || isObj(m.data) ? null : 'data: object expected') : !isObj(m.data) ? 'data: object required' : (m.kind === 'ice' ? (m.data.candidate === undefined || m.data.candidate === null || typeof m.data.candidate === 'string' ? null : 'data.candidate: string expected') : (!isObj(m.data) || m.data.type !== m.kind || typeof m.data.sdp !== 'string' || m.data.sdp.length === 0 ? `data: a ${m.kind} description expected` : null))),
};

/**
 * Shape-check a decoded client message (the server calls this on everything).
 * @param {any} msg result of decode()
 * @returns {string|null} null when valid, otherwise a short reason
 */
export function validateClientMessage(msg) {
  if (!msg || typeof msg.t !== 'string') return 'malformed message';
  const check = Object.prototype.hasOwnProperty.call(CLIENT_CHECKS, msg.t) ? CLIENT_CHECKS[msg.t] : null;
  if (!check) return `unknown message type ${msg.t}`;
  return check(msg);
}
