// Wire protocol: message types, encode / decode, compact packing of the hot
// messages (input, snapshot, ping, pong) and validation helpers.
//
// Transport: JSON text frames over one WebSocket (reliable, ordered).
// - Cold messages are objects: {"t": "<type>", ...fields}.
// - Hot messages are arrays whose first element is a numeric HOT code.
// `decode()` normalises both to an object with a string `t`. The hot types
// (input, ping, pong, snapshot) exist ONLY in array form: an object frame that
// names one of them is malformed, so every cmd always passes readCmd().

import {
  PROTOCOL_VERSION, TICK_MS, BUTTON_MASK, PITCH_LIMIT, MAX_CMDS_PER_MESSAGE, MAX_SEQ, NAME_MIN, NAME_MAX, CHAT_MAX,
  ROOM_CODE_LENGTH, ROOM_CODE_ALPHABET, MODE_IDS, SCORE_LIMITS, DEFAULT_SCORE_LIMIT, TIME_LIMITS,
  DEFAULT_TIME_LIMIT, DEFAULT_BOT_COUNT, DEFAULT_BOT_DIFFICULTY, BOT_DIFFICULTIES, MAX_BOTS, KNIFE_SLOT,
} from './constants.js';
import { wrapAngle, clamp } from './math.js';
import { PLAYER_STATE_FIELDS, createPlayerState, heldWeaponId } from './playerState.js';
import { WEAPON_IDS, EQUIPMENT_IDS, weaponIndex, equipmentIndex, heldWeaponWireIndex } from './weapons.js';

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
});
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

/**
 * Decode any incoming frame. Never throws.
 * @param {string|ArrayBufferLike|Uint8Array} raw
 * @returns {({t:string} & Record<string, any>)|null} null when the frame is malformed
 */
export function decode(raw) {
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
      case HOT.SNAPSHOT:
        try {
          return { t: S2C.SNAPSHOT, snap: decodeSnapshot(data) };
        } catch {
          return null;
        }
      default:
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
 * @returns {string}
 */
export function encodeInput(cmds, count = cmds.length) {
  let s = `[${HOT.INPUT}`;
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
  const n = data.length - 1;
  if (n < 1 || n > MAX_CMDS_PER_MESSAGE) return null;
  const cmds = [];
  for (let i = 1; i <= n; i++) {
    const cmd = { seq: 0, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 };
    if (!readCmd(data[i], cmd)) return null;
    cmds.push(cmd);
  }
  return { t: C2S.INPUT, cmds };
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
const EVENT_DEFS = [
  ['fire', 1, [['id', 'i'], ['w', 'i'], ['seq', 'i'], ['ox', 'p'], ['oy', 'p'], ['oz', 'p'], ['ends', 'E']]],
  ['hit', 2, [['victim', 'i'], ['attacker', 'i'], ['dmg', 'i'], ['zone', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['hp', 'i'], ['fatal', 'b'], ['cause', 'i'], ['sx', 'p'], ['sy', 'p'], ['sz', 'p']]],
  ['kill', 3, [['killer', 'i'], ['victim', 'i'], ['cause', 'i'], ['headshot', 'b'], ['assists', 'a'], ['dist', 'd'], ['medals', 'i'], ['streak', 'i'], ['score', 'i'], ['killerHp', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['dx', 'u'], ['dz', 'u']]],
  ['spawn', 4, [['id', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['yaw', 'r'], ['w0', 'i'], ['w1', 'i'], ['tac', 'i']]],
  ['throw', 5, [['id', 'i'], ['kind', 'i'], ['projId', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['vx', 'u'], ['vy', 'u'], ['vz', 'u'], ['fuse', 'u']]],
  ['explode', 6, [['kind', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['owner', 'i'], ['projId', 'i']]],
  ['melee', 7, [['id', 'i'], ['hit', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['surface', 'i'], ['victim', 'i'], ['kill', 'b'], ['kind', 'i']]],
  ['reload', 8, [['id', 'i'], ['w', 'i'], ['empty', 'b']]],
  ['announce', 9, [['code', 'i'], ['team', 'i'], ['id', 'i']]],
  ['streak', 10, [['id', 'i'], ['count', 'i'], ['team', 'i'], ['sweepUntil', 'i']]],
  ['bounce', 11, [['projId', 'i'], ['kind', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['speed', 'd'], ['surface', 'i']]],
  ['rung', 12, [['id', 'i'], ['rung', 'i'], ['up', 'b']]],
  ['tag', 13, [['id', 'i'], ['x', 'p'], ['y', 'p'], ['z', 'p'], ['team', 'i']]],
  ['tagtake', 14, [['id', 'i'], ['by', 'i'], ['confirm', 'b']]],
  ['tagend', 15, [['id', 'i']]],
  ['down', 16, [['id', 'i'], ['by', 'i'], ['cause', 'i'], ['ms', 'i']]],
  ['finish', 17, [['id', 'i'], ['by', 'i'], ['bleed', 'b']]],
  ['rise', 18, [['id', 'i'], ['by', 'i'], ['hp', 'i']]],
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
  const out = [def[1], age];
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
// [HOT.SNAPSHOT, tick, time, ack, phase, timeLeft, scoreA, scoreB,
//  self|0, players[], projectiles[], smokes[], events[], scores|0]
// Events are packed with packEvent(ev, tick) so each carries its age.

/**
 * Encode a snapshot from parts that are ALREADY packed (lets the server pack
 * shared lists once and reuse them for every recipient).
 * @param {number} tick @param {number} time @param {number} ack @param {number} phase
 * @param {number} timeLeft @param {number} scoreA @param {number} scoreB
 * @param {any[]|null} self packPlayerState output or null
 * @param {any[][]} players packPublicPlayer outputs (recipient excluded)
 * @param {any[][]} projectiles @param {any[][]} smokes @param {any[][]} events
 * @param {any[][]|null} scores
 * @returns {string}
 */
export function encodeSnapshotPacked(tick, time, ack, phase, timeLeft, scoreA, scoreB, self, players, projectiles, smokes, events, scores) {
  return JSON.stringify([HOT.SNAPSHOT, tick, Math.round(time), ack, phase, Math.round(timeLeft), scoreA, scoreB, self || 0, players, projectiles, smokes, events, scores || 0]);
}

/** @param {Snapshot} s @returns {string} */
export function encodeSnapshot(s) {
  return encodeSnapshotPacked(
    s.tick, s.time, s.ack, s.phase, s.timeLeft, s.teamScores[0], s.teamScores[1],
    s.self ? packPlayerState(s.self) : null,
    s.players.map(packPublicPlayer),
    s.projectiles.map(packProjectile),
    s.smokes.map(packSmoke),
    s.events.map((e) => packEvent(e, s.tick)),
    s.scores ? s.scores.map(packScoreRow) : null,
  );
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
    self: a[8] ? unpackPlayerState(a[8]) : null,
    players: a[9].map((p) => unpackPublicPlayer(p)),
    projectiles: a[10].map(unpackProjectile),
    smokes: a[11].map(unpackSmoke),
    events: a[12].map((e) => unpackEvent(e, a[1], a[2])),
    scores: a[13] ? a[13].map(unpackScoreRow) : null,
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
/** @param {() => number} [rng] @returns {string} */
export function generateRoomCode(rng = Math.random) {
  let s = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) s += ROOM_CODE_ALPHABET[Math.floor(rng() * ROOM_CODE_ALPHABET.length)];
  return s;
}
/** @param {string} origin e.g. location.origin @param {string} code @param {string|null} [portal] */
export function inviteUrl(origin, code, portal = null) {
  return `${origin}/?${portal ? `portal=${encodeURIComponent(portal)}&` : ''}room=${code}`;
}

/** @param {string} mapId @returns {RoomSettings} */
export function defaultRoomSettings(mapId) {
  return {
    mapId,
    mode: 'tdm',
    scoreLimit: DEFAULT_SCORE_LIMIT.tdm,
    timeLimit: DEFAULT_TIME_LIMIT,
    botCount: DEFAULT_BOT_COUNT,
    botDifficulty: DEFAULT_BOT_DIFFICULTY,
    isPublic: false,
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
    if (!MODE_IDS.includes(patch.mode)) return { ok: false, error: 'mode: must be tdm, ffa, gungame, killconfirmed or rise' };
    s.mode = patch.mode;
  }
  if ('scoreLimit' in patch) {
    if (!SCORE_LIMITS[s.mode].includes(patch.scoreLimit)) return { ok: false, error: 'scoreLimit: not allowed for this mode' };
    s.scoreLimit = patch.scoreLimit;
  } else if (s.mode !== base.mode || !SCORE_LIMITS[s.mode].includes(s.scoreLimit)) {
    s.scoreLimit = DEFAULT_SCORE_LIMIT[s.mode];
  }
  if ('timeLimit' in patch) {
    if (!TIME_LIMITS.includes(patch.timeLimit)) return { ok: false, error: 'timeLimit: not allowed' };
    s.timeLimit = patch.timeLimit;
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
  return { ok: true, settings: s };
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const CLIENT_CHECKS = {
  // `build` is optional here on purpose: a stale client without it must reach the VERSION reply, not BAD_MESSAGE.
  [C2S.HELLO]: (m) => (!Number.isInteger(m.v) ? 'v: integer required' : m.build !== undefined && typeof m.build !== 'string' ? 'build: string expected' : m.guest !== undefined && typeof m.guest !== 'string' ? 'guest: string expected' : null),
  [C2S.CREATE_ROOM]: (m) => (typeof m.name !== 'string' ? 'name: string required' : m.settings !== undefined && !isObj(m.settings) ? 'settings: object expected' : null),
  [C2S.JOIN_ROOM]: (m) => (typeof m.name !== 'string' ? 'name: string required' : typeof m.code !== 'string' ? 'code: string required' : null),
  [C2S.QUICK_PLAY]: (m) => (typeof m.name !== 'string' ? 'name: string required' : null),
  [C2S.LEAVE_ROOM]: () => null,
  [C2S.SET_TEAM]: (m) => (m.team === 0 || m.team === 1 || m.team === 2 ? null : 'team: must be 0, 1 or 2'),
  [C2S.SET_LOADOUT]: (m) => (isObj(m.loadout) ? null : 'loadout: object required'),
  [C2S.UPDATE_SETTINGS]: (m) => (isObj(m.settings) ? null : 'settings: object required'),
  [C2S.START_MATCH]: () => null,
  [C2S.KICK]: (m) => (Number.isInteger(m.id) ? null : 'id: integer required'),
  [C2S.CHAT]: (m) => (typeof m.text !== 'string' ? 'text: string required' : m.team !== undefined && typeof m.team !== 'boolean' ? 'team: boolean expected' : null),
  [C2S.LOADED]: () => null,
  [C2S.INPUT]: (m) => (Array.isArray(m.cmds) && m.cmds.length >= 1 && m.cmds.length <= MAX_CMDS_PER_MESSAGE ? null : 'cmds: 1..8 expected'),
  [C2S.PING]: (m) => (Number.isFinite(m.clientTime) ? null : 'clientTime: missing'),
  [C2S.EQUIP]: (m) => (typeof m.kind !== 'string' ? 'kind: string required' : typeof m.id !== 'string' ? 'id: string required' : null),
  [C2S.SAVE_LOADOUT]: (m) => (!Number.isInteger(m.slot) ? 'slot: integer required' : !isObj(m.loadout) ? 'loadout: object required' : null),
  [C2S.SET_READY]: (m) => (typeof m.ready === 'boolean' ? null : 'ready: boolean required'),
  [C2S.PLAY_AGAIN]: (m) => (typeof m.name !== 'string' ? 'name: string required' : m.loadout !== undefined && !isObj(m.loadout) ? 'loadout: object expected' : null),
  [C2S.BACK_TO_ROOM]: () => null,
  [C2S.HOLD_RESPAWN]: (m) => (typeof m.on === 'boolean' ? null : 'on: boolean required'),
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
