// The killcam's recorder (CONTRACT 7.5 "Killcam"): what the client already received, kept in typed
// arrays so a death can be replayed from the killer's eyes. One ring of snapshot frames (every public
// row plus the local player's own `self`, packed like a row), one of projectile rows, and one of the
// decoded events (fresh objects from decodeSnapshot, safe to keep by reference). Nothing is allocated
// per snapshot. A clip copies the frames it needs out of the ring (freeze), so a bleed-out's down,
// about nine seconds back, survives the frames that keep coming while the replay plays.
// Pure: no DOM, no ctx.

import { PFLAG } from '../../../shared/constants.js';
import { heldWeaponWireIndex } from '../../../shared/weapons.js';
import { heldWeaponId, playerFlags } from '../../../shared/playerState.js';

/** Values per row: id, flags, x, y, z, yaw, pitch, weapon (wire index), health, lean. */
export const ROW = 10;
/** Rows a frame holds: twelve players and a spare. */
export const MAX_ROWS = 13;
/** Projectile rows a frame holds, values per projectile row: id, kind, x, y, z, owner. */
export const MAX_PROJ = 8;
export const PROJ = 6;
/** Frames the ring keeps: 13.3 s at 30 Hz (a bleed-out's down is 9 s before its kill, plus its window and the lead-in). */
export const RING_FRAMES = 400;
/**
 * Events the ring keeps (by reference): the whole of the frames' 13.3 s at a full room's worst. Twelve
 * players firing 920 rpm SMGs with every shot a hit is ~370 events a second; eight rifles at 720 rpm, ~190.
 */
export const RING_EVENTS = 4096;
/** The event types a replay (and Play of the Match's scorer, potm.js) uses; MOST WANTED's `bounty` once it exists. */
const KEPT = new Set(['fire', 'hit', 'kill', 'reload', 'melee', 'throw', 'explode', 'bounce', 'spawn', 'down', 'finish', 'rise', 'bounty']);

/**
 * A run of frames in typed arrays: the recorder's ring, or a clip's frozen copy.
 * @param {number} capacity frames
 */
export function createTrack(capacity) {
  const times = new Float64Array(capacity);
  const counts = new Uint8Array(capacity);
  const rows = new Float32Array(capacity * MAX_ROWS * ROW);
  const pcounts = new Uint8Array(capacity);
  const projs = new Float32Array(capacity * MAX_PROJ * PROJ);
  /** Index of the oldest frame, and how many are held. */
  let head = 0;
  let size = 0;

  const slot = (i) => (head + i) % capacity;

  const track = {
    capacity,
    times,
    counts,
    rows,
    pcounts,
    projs,
    get size() {
      return size;
    },
    clear() {
      head = 0;
      size = 0;
    },
    /** Physical slot of the i-th frame (0 the oldest). */
    slot,
    /** A new frame at `time`: its physical slot (the oldest is overwritten when full). */
    begin(time) {
      let s;
      if (size < capacity) s = slot(size++);
      else {
        s = head;
        head = (head + 1) % capacity;
      }
      times[s] = time;
      counts[s] = 0;
      pcounts[s] = 0;
      return s;
    },
    /** Server ms of the i-th frame. */
    timeAt: (i) => times[slot(i)],
    oldest: () => (size > 0 ? times[head] : 0),
    newest: () => (size > 0 ? times[slot(size - 1)] : 0),
    /**
     * Index of the last frame at or before `t` (-1 when every frame is later).
     * @param {number} t server ms
     */
    indexAt(t) {
      let lo = 0;
      let hi = size - 1;
      if (size === 0 || times[slot(0)] > t) return -1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (times[slot(mid)] <= t) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    },
    /**
     * Offset into `rows` of `id`'s row in the i-th frame, -1 when it has none.
     * @param {number} i @param {number} id
     */
    rowOf(i, id) {
      const s = slot(i);
      const n = counts[s];
      const base = s * MAX_ROWS * ROW;
      for (let k = 0; k < n; k++) if (rows[base + k * ROW] === id) return base + k * ROW;
      return -1;
    },
    /**
     * Copy the frames from `t0` to `t1` (server ms, inclusive, plus one frame either side) of `src` into
     * this track, replacing what it held. @returns {number} frames copied
     */
    copyFrom(src, t0, t1) {
      head = 0;
      size = 0;
      if (src.size === 0) return 0;
      let a = src.indexAt(t0);
      if (a < 0) a = 0;
      let b = src.indexAt(t1);
      if (b < src.size - 1) b++;
      if (b - a + 1 > capacity) a = b - capacity + 1;
      for (let i = a; i <= b; i++) {
        const from = src.slot(i);
        const to = size++;
        times[to] = src.times[from];
        counts[to] = src.counts[from];
        pcounts[to] = src.pcounts[from];
        rows.set(src.rows.subarray(from * MAX_ROWS * ROW, from * MAX_ROWS * ROW + src.counts[from] * ROW), to * MAX_ROWS * ROW);
        projs.set(src.projs.subarray(from * MAX_PROJ * PROJ, from * MAX_PROJ * PROJ + src.pcounts[from] * PROJ), to * MAX_PROJ * PROJ);
      }
      return size;
    },
  };
  return track;
}

/**
 * Write one row of a track's frame `s`.
 * @returns {boolean} false when the frame is full
 */
function putRow(track, s, id, flags, x, y, z, yaw, pitch, weapon, health, lean) {
  const n = track.counts[s];
  if (n >= MAX_ROWS) return false;
  const o = (s * MAX_ROWS + n) * ROW;
  const r = track.rows;
  r[o] = id;
  r[o + 1] = flags;
  r[o + 2] = x;
  r[o + 3] = y;
  r[o + 4] = z;
  r[o + 5] = yaw;
  r[o + 6] = pitch;
  r[o + 7] = weapon;
  r[o + 8] = health;
  r[o + 9] = lean;
  track.counts[s] = n + 1;
  return true;
}

/**
 * The recorder: fed every snapshot of the match (session.onSnapshot), it keeps the last RING_FRAMES of
 * them and the events they carried, and the local player's own down (RISE) while it lasts: the down
 * bookmark a two-shot or a bleed-out replays from. A `rise` or a spawn of the local player clears it.
 */
export function createRecorder({ frames = RING_FRAMES, events = RING_EVENTS } = {}) {
  const ring = createTrack(frames);
  const evTimes = new Float64Array(events);
  /** @type {any[]} */
  const evRefs = new Array(events).fill(null);
  let evHead = 0;
  let evSize = 0;
  /** The local player's id, kept by the owner. */
  let you = 0;
  /** The local player's current down: { time, by, cause, lag } (server ms), or null. */
  let down = null;
  /** Per snapshot: the newest `finish` of the local player in it (its `kill` follows in the same list). */
  const stats = { frames: 0, events: 0, dropped: 0 };

  function keepEvent(ev) {
    let s;
    if (evSize < events) s = (evHead + evSize++) % events;
    else {
      s = evHead;
      evHead = (evHead + 1) % events;
    }
    evTimes[s] = ev.time;
    evRefs[s] = ev;
    stats.events++;
  }

  /**
   * One snapshot, as decoded (its `self` the local player's full state; its own row is not in `players`).
   * @param {import('../../../shared/types.js').Snapshot} snap
   */
  function record(snap) {
    // A time that does not increase is a new timeline (another match on the same socket).
    if (ring.size > 0 && snap.time <= ring.newest()) clear();
    const s = ring.begin(snap.time);
    const players = snap.players;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.id === you) continue;
      if (!putRow(ring, s, p.id, p.flags, p.x, p.y, p.z, p.yaw, p.pitch, p.weapon, p.health, p.lean || 0)) stats.dropped++;
    }
    const self = snap.self;
    if (self && you) {
      putRow(ring, s, you, playerFlags(self, false), self.x, self.y, self.z, self.yaw, self.pitch, heldWeaponWireIndex(heldWeaponId(self)), Math.ceil(self.health), self.lean || 0);
    }
    const proj = snap.projectiles;
    const pn = Math.min(proj.length, MAX_PROJ);
    const pb = s * MAX_PROJ * PROJ;
    for (let i = 0; i < pn; i++) {
      const p = proj[i];
      const o = pb + i * PROJ;
      ring.projs[o] = p.id;
      ring.projs[o + 1] = p.kind;
      ring.projs[o + 2] = p.x;
      ring.projs[o + 3] = p.y;
      ring.projs[o + 4] = p.z;
      ring.projs[o + 5] = p.owner;
    }
    ring.pcounts[s] = pn;
    stats.frames++;
    const list = snap.events;
    for (let i = 0; i < list.length; i++) {
      const ev = list[i];
      if (!KEPT.has(ev.type)) continue;
      keepEvent(ev);
      if (ev.type === 'down' && ev.id === you) down = { time: ev.time, by: ev.by, cause: ev.cause, lag: ev.lag | 0 };
      else if ((ev.type === 'rise' && ev.id === you) || (ev.type === 'spawn' && ev.id === you)) down = null;
    }
  }

  function clear() {
    ring.clear();
    evHead = 0;
    evSize = 0;
    evRefs.fill(null);
    down = null;
  }

  /**
   * The kept events from `t0` to `t1` (server ms, inclusive) in time order, into `out`.
   * @param {number} t0 @param {number} t1 @param {any[]} out @returns {any[]} out
   */
  function eventsBetween(t0, t1, out) {
    out.length = 0;
    for (let i = 0; i < evSize; i++) {
      const s = (evHead + i) % events;
      const t = evTimes[s];
      if (t >= t0 && t <= t1) out.push(evRefs[s]);
    }
    return out;
  }

  /**
   * The newest kept event that matches, at or before `t` and after `since` (server ms), else null.
   * @param {(ev: any) => boolean} match @param {number} t @param {number} [since]
   */
  function lastEvent(match, t, since = -Infinity) {
    for (let i = evSize - 1; i >= 0; i--) {
      const s = (evHead + i) % events;
      const at = evTimes[s];
      if (at > t) continue;
      if (at <= since) return null;
      if (match(evRefs[s])) return evRefs[s];
    }
    return null;
  }

  /** Is `id` in the ring at any frame from `t0` to `t1`, alive? */
  function aliveBetween(id, t0, t1) {
    let i = Math.max(0, ring.indexAt(t0));
    for (; i < ring.size; i++) {
      if (ring.timeAt(i) > t1) break;
      const o = ring.rowOf(i, id);
      if (o >= 0 && (ring.rows[o + 1] & PFLAG.ALIVE) !== 0) return true;
    }
    return false;
  }

  return {
    ring,
    stats,
    record,
    clear,
    eventsBetween,
    lastEvent,
    aliveBetween,
    setLocalId(id) {
      if (id !== you) clear();
      you = id;
    },
    getLocalId: () => you,
    /** The local player's current down (RISE), or null. */
    getDown: () => down,
    eventCount: () => evSize,
  };
}
