// Adaptive pixel ratio (CONTRACT 9.4), driven by evidence rather than by the
// frame time alone.
//
// Fewer pixels only help a frame that is limited by pixels. A weak laptop GPU is
// as often limited by geometry, draw calls, the CPU or the browser's compositor,
// and there a lower ratio blurs the picture for nothing (measured on an HD 4000:
// 25 ms a frame at full and at half resolution alike). So every change is an
// experiment that is kept only if it works:
//
//   down  after 1.5 s above 17 ms (the 60 fps target: on a 60 Hz display that is
//         about one dropped frame in twenty), 10% (20% under 30 fps), never below 60% of the cap; kept only
//         if the frames get at least 6% faster within 2.5 s, otherwise undone
//         and no lower ratio is tried for 90 s;
//   up    below the cap, a 10% step every few seconds; taken back if the frames
//         get 8% slower and over budget, and the wait before the next one
//         doubles (6 s .. 120 s) until the load clearly drops;
//   free  after 5 s under 12 ms, 5% up without a trial.
//
// The result is the sharpest ratio that does not cost frames: full resolution
// on a machine limited elsewhere, a dip only while heavy effects fill the screen.
// When neither helps (at the floor, or a step down that bought nothing) the
// governor is `stuck` and the engine's preset ladder (createPresetLadder) steps
// the preset down. (The frame interval stays the signal for all of this: GPU
// timer queries miss the browser's compositing. tools/bench-gpu.mjs reads them
// without ever waiting on a result, and so does the ladder's headroom check.)

/** The lowest pixel ratio the governor ever renders at, whatever the cap. */
export const PIXEL_RATIO_MIN = 0.5;
/** The lowest render scale, as a fraction of the preset's cap (CONTRACT 9.4). */
export const SCALE_FLOOR = 0.6;
/** Sustained frames slower than this (smoothed) are over budget: 60 fps with a margin. */
export const GOVERNOR_OVER_MS = 17;
/** A smoothed frame at or under this is on time at 60 Hz: a step that gets there helped, however small its gain. */
export const ON_TIME_MS = 17;
const OVER_MS = GOVERNOR_OVER_MS;
const OVER_SECONDS = 1.5;
const UNDER_MS = 12;
const UNDER_SECONDS = 5;
const STEP_DOWN = 0.9;
const STEP_DOWN_FAST = 0.8;
const STEP_UP = 1.05;
const STEP_UP_PROBE = 1.1;
/** A frame this long is a hitch (tab switch, shader compile, GC), not load: it is not counted. */
const HITCH_MS = 250;
const SMOOTHING_SECONDS = 0.5;
const TRIAL_SECONDS = 2.5;
/** A step down must make frames at least this much faster... */
const DOWN_GAIN = 0.94;
/** ...a step up is taken back when it makes them this much slower (and over budget). */
const UP_COST = 1.08;
const BLOCK_SECONDS = 90;
const PROBE_FIRST_SECONDS = 6;
const PROBE_MAX_SECONDS = 120;

export function createGovernor() {
  let cap = 1;
  let ratio = 1;
  let ema = 16.7;
  let above = 0;
  let below = 0;
  let hold = 0;
  let probeWait = PROBE_FIRST_SECONDS;
  let probeIn = PROBE_FIRST_SECONDS;
  /** Frame time after the last up-probe that cost frames: a clearly lighter load resets the back-off. */
  let failMs = 0;
  /** @type {{dir: 'down'|'up', from: number, frameMs: number, left: number}|null} */
  let trial = null;
  /** No step below this ratio until `blockLeft` runs out (a step that did not help). */
  let blockRatio = 0;
  let blockLeft = 0;

  const floor = () => Math.min(cap, Math.max(PIXEL_RATIO_MIN, cap * SCALE_FLOOR));

  function startOver() {
    above = below = 0;
    trial = null;
    probeWait = PROBE_FIRST_SECONDS;
    probeIn = PROBE_FIRST_SECONDS;
    failMs = 0;
  }

  return {
    /** @returns {number} the ratio to render at */
    get ratio() {
      return ratio;
    },
    get frameMs() {
      return ema;
    },
    /** The change being tried, if any (diagnostics). */
    get trial() {
      return trial ? trial.dir : null;
    },
    /** At the lowest ratio it may use: only a cheaper preset can help now. */
    get atFloor() {
      return ratio <= floor() + 1e-9;
    },
    /**
     * Over budget with nothing left to try: at the floor, or a step down from here just failed to
     * buy frames (the limit is elsewhere). Only a cheaper preset can help.
     */
    get stuck() {
      if (trial || !(ema > OVER_MS)) return false;
      return ratio <= floor() + 1e-9 || (blockLeft > 0 && ratio <= blockRatio + 1e-9);
    },
    /** Start over at the cap (preset change, auto switched on). */
    reset(maxRatio) {
      cap = maxRatio;
      ratio = maxRatio;
      blockRatio = blockLeft = 0;
      startOver();
    },
    /** The cap moved (devicePixelRatio or preset): keep the earned scale where possible. */
    setCap(maxRatio) {
      cap = maxRatio;
      ratio = Math.max(floor(), Math.min(ratio, cap));
    },
    /** Ignore the next `seconds` (world load, quality switch: frame times there say nothing about steady load). */
    pause(seconds) {
      hold = Math.max(hold, seconds);
      above = below = 0;
      trial = null;
    },
    /**
     * @param {number} dt seconds since the previous rendered frame
     * @returns {boolean} true when the ratio changed
     */
    update(dt) {
      const ms = dt * 1000;
      if (!(ms > 0) || ms >= HITCH_MS) return false;
      if (hold > 0) {
        hold -= dt;
        return false;
      }
      ema += (ms - ema) * Math.min(1, dt / SMOOTHING_SECONDS);
      const before = ratio;
      if (blockLeft > 0) {
        blockLeft -= dt;
        if (blockLeft <= 0) blockRatio = 0;
      }

      if (trial) {
        // Its frames are the evidence; nothing else moves until it is judged.
        trial.left -= dt;
        if (trial.left <= 0) {
          if (trial.dir === 'down') {
            if (ema > trial.frameMs * DOWN_GAIN && ema > ON_TIME_MS) {
              // Fewer pixels did not buy frames: the limit is elsewhere.
              ratio = trial.from;
              blockRatio = trial.from;
              blockLeft = BLOCK_SECONDS;
            }
          } else if (ema > trial.frameMs * UP_COST && ema > OVER_MS) {
            // The extra pixels cost frames: back down, and wait longer before the next try.
            ratio = trial.from;
            failMs = ema;
            probeWait = Math.min(PROBE_MAX_SECONDS, probeWait * 2);
          } else {
            probeWait = PROBE_FIRST_SECONDS;
          }
          trial = null;
          above = below = 0;
          probeIn = probeWait;
        }
        return ratio !== before;
      }

      above = ema > OVER_MS ? above + dt : 0;
      below = ema < UNDER_MS ? below + dt : 0;
      // A clearly lighter load (the fight is over): the next probe need not wait out the back-off.
      if (failMs > 0 && ema < failMs * 0.8) {
        failMs = 0;
        probeWait = PROBE_FIRST_SECONDS;
        probeIn = Math.min(probeIn, PROBE_FIRST_SECONDS);
      }

      if (above >= OVER_SECONDS && ratio > Math.max(floor(), blockRatio) + 1e-9) {
        // Far over budget (under 30 fps): bigger steps, so a weak GPU reaches a
        // playable ratio in a few seconds instead of ten.
        const from = ratio;
        ratio = Math.max(floor(), blockRatio, ratio * (ema > 33 ? STEP_DOWN_FAST : STEP_DOWN));
        trial = { dir: 'down', from, frameMs: ema, left: TRIAL_SECONDS };
        above = below = 0;
      } else if (below >= UNDER_SECONDS && ratio < cap) {
        ratio = Math.min(cap, ratio * STEP_UP);
        below = 0;
      } else if (ratio < cap) {
        probeIn -= dt;
        if (probeIn <= 0) {
          const from = ratio;
          ratio = Math.min(cap, ratio * STEP_UP_PROBE);
          trial = { dir: 'up', from, frameMs: ema, left: TRIAL_SECONDS };
        }
      }
      return ratio !== before;
    },
  };
}

const LADDER_DOWN_SECONDS = 3;
/** Over budget this long within the probation after a climb takes the climb back. */
const LADDER_REVERT_SECONDS = 2;
/** Headroom must hold this long before a preset climbs back... */
const LADDER_UP_SECONDS = 20;
/** ...and never sooner than this after a step down (doubling after a climb that failed, up to the max). */
const LADDER_UP_WAIT_FIRST = 60;
const LADDER_UP_WAIT_MAX = 600;
/** A step down this soon after a climb means the climb failed. */
const LADDER_PROBATION = 30;
/**
 * A step down is an experiment, like the governor's: judged this long after it (the governor's
 * grace period, then frames of the new preset) and kept only if frames got at least 6% faster.
 * One that bought nothing is undone (a display or a frame cap slower than 60 Hz, a CPU-bound
 * machine) and no step down is tried again for five minutes.
 */
const LADDER_TRIAL_SECONDS = 6;
const LADDER_DOWN_GAIN = 0.94;
const LADDER_BLOCK_SECONDS = 300;
const LADDER_BLOCK_MAX_SECONDS = 3600;
const EPS = 1e-6;

/**
 * Auto quality's preset steps (CONTRACT 9.4), with hysteresis. Down one preset after 3 s over
 * budget while the pixel-ratio governor is stuck, kept only if it makes frames faster (else
 * undone, and no step down for five minutes, doubling after each further undone try up to an
 * hour); up one only after 20 s of proven headroom (the
 * engine's evidence: full scale, GPU and CPU time well under budget) and never within a minute
 * of a step down; a climb that is over budget within 30 s is taken back after 2 s and doubles that
 * minute (up to ten). The engine says whether a step exists in either direction (never above the
 * preset auto started from). Pure logic.
 */
export function createPresetLadder() {
  let downFor = 0;
  let upFor = 0;
  let sinceDown = Infinity;
  let sinceUp = Infinity;
  let upWait = LADDER_UP_WAIT_FIRST;
  /** The step down on trial: frame time before it and seconds left. */
  let trial = null;
  let blockLeft = 0;
  /** The next block after an undone trial (doubles each time, up to an hour). */
  let blockFor = LADDER_BLOCK_SECONDS;
  return {
    reset() {
      downFor = upFor = 0;
      sinceDown = sinceUp = Infinity;
      upWait = LADDER_UP_WAIT_FIRST;
      trial = null;
      blockLeft = 0;
      blockFor = LADDER_BLOCK_SECONDS;
    },
    /** A step down being judged (diagnostics). */
    get trial() {
      return !!trial;
    },
    /**
     * @param {number} dt seconds
     * @param {{over: boolean, stuck: boolean, roomy: boolean, canDown: boolean, canUp: boolean, frameMs: number}} s
     *   frameMs: the governor's smoothed frame time
     * @returns {-1|0|1} the preset step to take now
     */
    update(dt, s) {
      sinceDown += dt;
      sinceUp += dt;
      if (blockLeft > 0) blockLeft -= dt;
      if (trial) {
        trial.left -= dt;
        if (trial.left > EPS) return 0;
        const before = trial.frameMs;
        trial = null;
        downFor = upFor = 0;
        if (!(s.frameMs <= before * LADDER_DOWN_GAIN || s.frameMs <= ON_TIME_MS)) {
          // Fewer lights and effects bought nothing: the limit is not the GPU's work. Put it back.
          blockLeft = blockFor;
          // A display or frame cap does not change: each failed try waits twice as long for the next.
          blockFor = Math.min(LADDER_BLOCK_MAX_SECONDS, blockFor * 2);
          return 1;
        }
        return 0;
      }
      // Right after a climb, frames over budget are the climb's fault: no need to wait for the scale.
      const probation = sinceUp < LADDER_PROBATION;
      const canDown = s.canDown && (probation || blockLeft <= 0);
      downFor = s.over && (s.stuck || probation) && canDown ? downFor + dt : 0;
      upFor = s.roomy && s.canUp ? upFor + dt : 0;
      if (downFor >= (probation && !s.stuck ? LADDER_REVERT_SECONDS : LADDER_DOWN_SECONDS) - EPS) {
        downFor = upFor = 0;
        if (probation) {
          // Taking back a failed climb is no experiment: the higher preset was just measured.
          upWait = Math.min(LADDER_UP_WAIT_MAX, upWait * 2);
        } else {
          trial = { frameMs: s.frameMs, left: LADDER_TRIAL_SECONDS };
        }
        sinceDown = 0;
        sinceUp = Infinity;
        return -1;
      }
      if (upFor >= LADDER_UP_SECONDS - EPS && sinceDown >= upWait - EPS) {
        upFor = 0;
        sinceUp = 0;
        return 1;
      }
      return 0;
    },
  };
}
