// The killcam's clip rules and clock (CONTRACT 7.5 "Killcam"), pure functions: which stretch of the
// recording a death replays, from whose eyes, and how the wall clock of the replay maps onto server
// time (slow motion into the moment, a freeze on it, a cut between two shots). No DOM, no ctx.

/** The killcam's timings, in seconds (client presentation only: never on the wire, not in BUILD_ID). */
export const KILLCAM = Object.freeze({
  /** The death camera first, unchanged: the "you died" beat, while the killer's gun is built. */
  LEAD: 0.55,
  /** The flash into the replay (its first frame held under it). */
  CUT: 0.12,
  /** Server time a gun or knife kill replays before the kill. */
  WINDOW: 2.3,
  /** The last stretch before the moment plays slowed, at this speed. */
  SLOW_SPAN: 0.35,
  SLOW: 0.45,
  /** The moment held, with the plate. */
  FREEZE: 0.25,
  /** RISE: a down further back than this before its kill gets a shot of its own (DROPPED, then FINISHED). */
  TWO_SHOT_GAP: 1.5,
  /** The DROPPED shot: this long before the down, this long after it. */
  DROP_PRE: 0.8,
  DROP_POST: 0.2,
  /** The FINISHED shot: this long before the kill. */
  FINISH_PRE: 1.1,
  /** A bleed-out replays its down: this long before it, this long after. */
  BLEED_PRE: 2.0,
  BLEED_POST: 0.4,
  /** A frag kill starts this long before the throw, never more than FRAG_MAX before the kill (no slow motion then). */
  FRAG_PRE_THROW: 0.4,
  FRAG_MAX: 2.73,
  /** A shot shorter than this (the killer just joined or respawned) is not worth playing. */
  MIN_SHOT: 0.6,
  /** The jump key skips only after this long, on a press made after the replay began. */
  SKIP_GUARD: 0.3,
  /** Server ms of rows recorded past a shot's end before it is frozen (the interpolation margin). */
  POST_ROLL_MS: 250,
});

/** Causes with no hand behind them: no killcam (a short card says what happened). */
const NO_HAND = new Set(['fall', 'world']);

/**
 * @typedef {Object} ReplayShot
 * @property {number} subject  whose eyes
 * @property {number} from     server ms the shot starts
 * @property {number} to       server ms it ends
 * @property {number} moment   server ms of the beat (the kill, the down)
 * @property {number} lag      ms everyone but the subject is drawn behind (the subject's rewind, kill.lag)
 * @property {boolean} slow    slow motion into the moment
 * @property {boolean} freeze  held on the moment at the end
 * @property {number} [hold]   how long (s) it is held, when not KILLCAM.FREEZE (Play of the Match: POTM_SHOW.HOLD)
 * @property {'killed'|'dropped'|'finished'|'bled'|'potm'} label
 */

/**
 * Which clip a local death replays (the rules of CONTRACT 7.5's table).
 * @param {object} d
 * @param {number} d.you        the local player
 * @param {number} d.killer     kill.killer (0: nobody; the victim's own id: its own hand)
 * @param {string} d.cause      a CAUSE_IDS id
 * @param {number} d.time       kill.time, server ms
 * @param {number} d.lag        kill.lag, ms
 * @param {number} d.fin        RISE: 0 not a downed player's death, 1 finished, 2 bled out
 * @param {{time:number, by:number, lag:number}|null} d.down the local player's down (the bookmark), or null
 * @param {(id:number, before:number) => number} d.throwBefore  server ms of `id`'s last throw before a time, -1 if none
 * @param {(id:number, t0:number, t1:number) => number} d.availableFrom  the first server ms from t0 at which `id` is
 *   in the recording alive (spawned, joined) through t1; -1 when not at all
 * @returns {{shots: ReplayShot[], reason: string}} no shots: `reason` says why
 */
export function chooseClip(d) {
  const shots = [];
  const K = KILLCAM;
  const T = d.time;
  if (!d.killer || NO_HAND.has(d.cause)) return { shots, reason: 'world' };
  if (d.killer === d.you) return { shots, reason: 'self' };
  const down = d.down && d.down.time <= T ? d.down : null;
  const dropper = down && down.by && down.by !== d.you ? down.by : 0;
  if (d.fin === 2) {
    // Bled out: the down itself, from the dropper's eyes.
    if (!down || !dropper) return { shots, reason: 'bleed-unseen' };
    push(shots, d, dropper, down.time - K.BLEED_PRE * 1000, down.time + K.BLEED_POST * 1000, down.time, down.lag, true, false, 'bled');
    return { shots, reason: shots.length ? 'bled' : 'missing' };
  }
  if (d.cause === 'frag') {
    const thrown = d.throwBefore(d.killer, T);
    const earliest = T - K.FRAG_MAX * 1000;
    const standard = T - K.WINDOW * 1000;
    const from = thrown >= 0 ? Math.max(earliest, Math.min(standard, thrown - K.FRAG_PRE_THROW * 1000)) : standard;
    push(shots, d, d.killer, from, T, T, d.lag, from >= standard, true, 'killed');
    return { shots, reason: shots.length ? 'frag' : 'missing' };
  }
  if (down && d.fin === 1 && T - down.time > K.TWO_SHOT_GAP * 1000 && dropper) {
    // RISE, UNKNEEL's own: DROPPED (the down, from the dropper's eyes), then FINISHED (the kill, the finisher's).
    push(shots, d, dropper, down.time - K.DROP_PRE * 1000, down.time + K.DROP_POST * 1000, down.time, down.lag, false, false, 'dropped');
    push(shots, d, d.killer, T - K.FINISH_PRE * 1000, T, T, d.lag, true, true, 'finished');
    // Without its down on record the finish still plays, on its own and longer.
    if (shots.length === 1 && shots[0].label === 'finished') {
      shots.length = 0;
      push(shots, d, d.killer, T - K.WINDOW * 1000, T, T, d.lag, true, true, 'finished');
    }
    return { shots, reason: shots.length ? 'two-shot' : 'missing' };
  }
  push(shots, d, d.killer, T - K.WINDOW * 1000, T, T, d.lag, true, true, d.fin === 1 ? 'finished' : 'killed');
  return { shots, reason: shots.length ? 'kill' : 'missing' };
}

/** Add a shot, its start moved to where its subject is on record (a spawn, a join); dropped if too short. */
function push(shots, d, subject, from, to, moment, lag, slow, freeze, label) {
  const at = d.availableFrom(subject, from, moment);
  if (at < 0) return;
  const start = Math.max(from, at);
  if (moment - start < KILLCAM.MIN_SHOT * 1000) return;
  shots.push({ subject, from: start, to, moment, lag: Math.max(0, lag | 0), slow, freeze, label });
}

/**
 * @typedef {Object} ClockSegment
 * @property {number} shot  index into the clip's shots
 * @property {number} w0    wall seconds from the replay's start
 * @property {number} w1
 * @property {number} t0    server ms at w0
 * @property {number} rate  server ms per wall second (0: held)
 */

/**
 * The replay's wall clock as segments: each shot at 1x, slowed into its moment when `slow`, held on it
 * when `freeze`, and a cut (its first frame held) before every shot after the first.
 * @param {ReplayShot[]} shots @returns {{segments: ClockSegment[], duration: number}}
 */
export function buildTimeline(shots) {
  const K = KILLCAM;
  /** @type {ClockSegment[]} */
  const segments = [];
  let w = 0;
  const add = (shot, t0, t1, rate, hold = 0) => {
    const len = hold > 0 ? hold : (t1 - t0) / rate / 1000;
    if (!(len > 0)) return;
    segments.push({ shot, w0: w, w1: w + len, t0, rate: hold > 0 ? 0 : rate * 1000 });
    w += len;
  };
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    if (i > 0) add(i, s.from, s.from, 1, K.CUT);
    const slowFrom = s.slow ? Math.max(s.from, s.moment - K.SLOW_SPAN * 1000) : s.moment;
    add(i, s.from, slowFrom, 1);
    if (s.slow) add(i, slowFrom, s.moment, K.SLOW);
    if (s.freeze) add(i, s.moment, s.moment, 1, s.hold > 0 ? s.hold : K.FREEZE);
    else add(i, s.moment, s.to, 1);
  }
  return { segments, duration: w };
}

/**
 * Where the replay is at a wall time: the shot and its server time.
 * @param {{segments: ClockSegment[], duration: number}} timeline @param {number} wall seconds from its start
 * @param {{shot:number, time:number, held:boolean, done:boolean}} out @returns {typeof out}
 */
export function sampleTimeline(timeline, wall, out) {
  const segs = timeline.segments;
  out.done = wall >= timeline.duration || segs.length === 0;
  if (segs.length === 0) {
    out.shot = -1;
    out.time = 0;
    out.held = true;
    return out;
  }
  let seg = segs[segs.length - 1];
  for (let i = 0; i < segs.length; i++) {
    if (wall < segs[i].w1) {
      seg = segs[i];
      break;
    }
  }
  const into = Math.min(Math.max(0, wall - seg.w0), seg.w1 - seg.w0);
  out.shot = seg.shot;
  out.time = seg.t0 + into * seg.rate;
  out.held = seg.rate === 0;
  return out;
}

/**
 * The phases of a local death's killcam, by wall seconds since the kill was drained:
 * `lead` (the death camera), `cut` (the flash, the replay's first frame), `play`, `done` (back to the death
 * camera until the spawn). @param {number} since @param {number} duration the timeline's
 * @returns {'lead'|'cut'|'play'|'done'}
 */
export function killcamPhase(since, duration) {
  if (since < KILLCAM.LEAD) return 'lead';
  if (since < KILLCAM.LEAD + KILLCAM.CUT) return 'cut';
  if (since < KILLCAM.LEAD + KILLCAM.CUT + duration) return 'play';
  return 'done';
}

/**
 * The skip rule: the jump key, on a press made after the replay began (released at least once since),
 * and not in its first SKIP_GUARD seconds. Feed it the key every frame.
 */
export function createSkipGate() {
  // Taken as held when the replay begins: a key down since before it (mashing jump as you die) is no press.
  let wasDown = true;
  return {
    reset() {
      wasDown = true;
    },
    /** @param {boolean} down the jump key now @param {number} playing seconds the replay has played @returns {boolean} skip */
    update(down, playing) {
      const press = down && !wasDown;
      wasDown = down;
      return press && playing >= KILLCAM.SKIP_GUARD;
    },
  };
}
