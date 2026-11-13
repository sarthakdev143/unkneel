// Adaptive pixel ratio (CONTRACT 9.4), driven by evidence rather than by the
// frame time alone.
//
// Fewer pixels only help a frame that is limited by pixels. A weak laptop GPU is
// as often limited by geometry, draw calls, the CPU or the browser's compositor,
// and there a lower ratio blurs the picture for nothing (measured on an HD 4000:
// 25 ms a frame at full and at half resolution alike). So every change is an
// experiment that is kept only if it works:
//
//   down  after 1.5 s above 20 ms, 10% (20% under 30 fps); kept only if the
//         frames get at least 6% faster within 2.5 s, otherwise undone and no
//         lower ratio is tried for 90 s;
//   up    below the cap, a 10% step every few seconds; taken back if the frames
//         get 8% slower and over budget, and the wait before the next one
//         doubles (6 s .. 120 s) until the load clearly drops;
//   free  after 5 s under 12 ms, 5% up without a trial.
//
// The result is the sharpest ratio that does not cost frames: full resolution
// on a machine limited elsewhere, a dip only while heavy effects fill the screen.
// (A GPU timer query was tried as the signal and dropped: on ANGLE / Direct3D 11
// it misses compositing, reads low exactly when the frame is GPU-bound, and
// polling it every frame stalled the HD 4000 down to a frame a second.)

export const PIXEL_RATIO_MIN = 0.5;
const OVER_MS = 20;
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

  const floor = () => Math.min(PIXEL_RATIO_MIN, cap);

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
            if (ema > trial.frameMs * DOWN_GAIN) {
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
