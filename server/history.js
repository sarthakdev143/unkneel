// Pose history ring for lag compensation (CONTRACT 6.1 / 6.4): one frame per
// tick for the last HISTORY_MS (position, stance, facing), in typed arrays so
// recording a tick and sampling a pose never allocate.

import { HISTORY_MS, TICK_MS, MAX_PLAYERS } from '../shared/constants.js';
import { lerpAngle } from '../shared/math.js';

const FRAMES = Math.ceil(HISTORY_MS / TICK_MS) + 4;
const SLOTS = MAX_PLAYERS + 4;
// x, y, z, crouchT, yaw (the knife's back-stab reads the facing the attacker saw), lean (rewound
// shots see the leaned body, CONTRACT 6.4)
const STRIDE = 6;

function createFrame() {
  return { time: -1, count: 0, ids: new Int32Array(SLOTS), v: new Float64Array(SLOTS * STRIDE), alive: new Uint8Array(SLOTS) };
}

function slotOf(frame, id) {
  const ids = frame.ids;
  for (let i = 0; i < frame.count; i++) if (ids[i] === id) return i;
  return -1;
}

function write(a, i, b, j, t, out) {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  const p = i * STRIDE;
  const q = j * STRIDE;
  out.x = a.v[p] + (b.v[q] - a.v[p]) * u;
  out.y = a.v[p + 1] + (b.v[q + 1] - a.v[p + 1]) * u;
  out.z = a.v[p + 2] + (b.v[q + 2] - a.v[p + 2]) * u;
  out.crouchT = a.v[p + 3] + (b.v[q + 3] - a.v[p + 3]) * u;
  out.yaw = lerpAngle(a.v[p + 4], b.v[q + 4], u);
  out.lean = a.v[p + 5] + (b.v[q + 5] - a.v[p + 5]) * u;
  out.alive = a.alive[i] === 1 && b.alive[j] === 1;
  return true;
}

export class History {
  constructor() {
    this.frames = [];
    for (let i = 0; i < FRAMES; i++) this.frames.push(createFrame());
    this.head = -1;
    this.size = 0;
  }

  /**
   * @param {number} time server ms of this tick
   * @param {Map<number, {hasEntity:boolean, state:any}>} players
   */
  record(time, players) {
    this.head = (this.head + 1) % FRAMES;
    if (this.size < FRAMES) this.size++;
    const f = this.frames[this.head];
    f.time = time;
    let n = 0;
    for (const p of players.values()) {
      if (!p.hasEntity || n >= SLOTS) continue;
      const s = p.state;
      const k = n * STRIDE;
      f.ids[n] = s.id;
      f.v[k] = s.x;
      f.v[k + 1] = s.y;
      f.v[k + 2] = s.z;
      f.v[k + 3] = s.crouchT;
      f.v[k + 4] = s.yaw;
      f.v[k + 5] = s.lean || 0;
      f.alive[n] = s.alive ? 1 : 0;
      n++;
    }
    f.count = n;
  }

  /**
   * Where was a player at `time`? Linear interpolation between recorded ticks,
   * clamped to the recorded range.
   * @param {number} playerId @param {number} time server ms
   * @param {{x:number, y:number, z:number, crouchT:number, yaw:number, lean:number, alive:boolean}} out  yaw the short way round, lean linearly
   * @returns {boolean} false when the player is not in the history
   */
  sample(playerId, time, out) {
    if (this.size === 0) return false;
    // Walk back from the newest frame to the first one at or before `time`.
    let newer = null;
    for (let k = 0; k < this.size; k++) {
      const f = this.frames[(this.head - k + FRAMES) % FRAMES];
      if (f.time <= time || k === this.size - 1) {
        const i = slotOf(f, playerId);
        if (i < 0) {
          // Not recorded that far back (it spawned later): its oldest known pose.
          if (!newer) return false;
          const j = slotOf(newer, playerId);
          return j < 0 ? false : write(newer, j, newer, j, 0, out);
        }
        if (!newer || f.time >= time) return write(f, i, f, i, 0, out);
        const j = slotOf(newer, playerId);
        if (j < 0) return write(f, i, f, i, 0, out);
        const span = newer.time - f.time;
        return write(f, i, newer, j, span > 0 ? (time - f.time) / span : 0, out);
      }
      newer = f;
    }
    return false;
  }
}
