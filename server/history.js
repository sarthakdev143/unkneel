// Pose history ring for lag compensation (CONTRACT 6.1 / 6.4): one frame per
// tick for the last HISTORY_MS (position, stance, facing), in typed arrays so
// recording a tick and sampling a pose never allocate.

import { HISTORY_MS, TICK_MS, MAX_PLAYERS } from '../shared/constants.js';
import { lerpAngle } from '../shared/math.js';

const FRAMES = Math.ceil(HISTORY_MS / TICK_MS) + 4;
const SLOTS = MAX_PLAYERS + 4;
// x, y, z, crouchT, yaw (the knife's back-stab reads the facing the attacker saw), lean (rewound
// shots see the leaned body, CONTRACT 6.4), and the posture's head offset in the body frame (ahead, right, up;
// hitbox-pose, shared/sim/posture.js): stepped on snapshot ticks, so the tick between two holds their mean once
// the second is known (patchPosture), as a client interpolates them.
const STRIDE = 9;

function createFrame() {
  return { time: -1, count: 0, ids: new Int32Array(SLOTS), v: new Float64Array(SLOTS * STRIDE), alive: new Uint8Array(SLOTS), down: new Uint8Array(SLOTS) };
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
  out.ahead = a.v[p + 6] + (b.v[q + 6] - a.v[p + 6]) * u;
  out.right = a.v[p + 7] + (b.v[q + 7] - a.v[p + 7]) * u;
  out.up = a.v[p + 8] + (b.v[q + 8] - a.v[p + 8]) * u;
  out.alive = a.alive[i] === 1 && b.alive[j] === 1;
  // Prone is a life state, not a blend: never interpolate across the drop/revive edge.
  out.downed = (u < 1 ? a.down[i] : b.down[j]) === 1;
  return true;
}

export class History {
  constructor() {
    this.frames = [];
    for (let i = 0; i < FRAMES; i++) this.frames.push(createFrame());
    this.head = -1;
    this.size = 0;
  }

  /** Drop the ring (Match.dispose): nothing samples a finished match. */
  clear() {
    this.frames.length = 0;
    this.head = -1;
    this.size = 0;
  }

  /**
   * @param {number} time server ms of this tick
   * @param {Map<number, {hasEntity:boolean, state:any}>} players
   */
  record(time, players) {
    // A clear() left no frames behind (Match.dispose): rebuild the ring, so recording never throws.
    if (this.frames.length === 0) for (let i = 0; i < FRAMES; i++) this.frames.push(createFrame());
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
      const pp = p.posture;
      f.v[k + 6] = pp ? pp.ahead : 0;
      f.v[k + 7] = pp ? pp.right : 0;
      f.v[k + 8] = pp ? pp.up : 0;
      f.alive[n] = s.alive ? 1 : 0;
      f.down[n] = s.downed ? 1 : 0;
      n++;
    }
    f.count = n;
  }

  /**
   * hitbox-pose: after a snapshot tick's record, the tick before it (between two snapshot ticks) takes the mean of
   * the postures on either side, which is what a client drawing that moment interpolates.
   */
  patchPosture() {
    if (this.size < 3) return;
    const cur = this.frames[this.head];
    const mid = this.frames[(this.head - 1 + FRAMES) % FRAMES];
    const old = this.frames[(this.head - 2 + FRAMES) % FRAMES];
    for (let i = 0; i < mid.count; i++) {
      const id = mid.ids[i];
      const a = slotOf(old, id);
      const b = slotOf(cur, id);
      if (a < 0 || b < 0) continue;
      const m = i * STRIDE;
      const pa = a * STRIDE;
      const pb = b * STRIDE;
      for (let c = 6; c < 9; c++) mid.v[m + c] = (old.v[pa + c] + cur.v[pb + c]) * 0.5;
    }
  }

  /**
   * Where was a player at `time`? Linear interpolation between recorded ticks,
   * clamped to the recorded range.
   * @param {number} playerId @param {number} time server ms
   * @param {{x:number, y:number, z:number, crouchT:number, yaw:number, lean:number, ahead:number, right:number, up:number, alive:boolean, downed:boolean}} out  yaw the short way round, lean and the posture linearly; downed is never interpolated across its edge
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
