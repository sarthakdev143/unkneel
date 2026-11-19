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
//         about one dropped frame in twenty): 5% when only just over (18 ms or
//         less), 10% above that, 20% under 30 fps; never below 60% of the cap.
//         Kept if within 2.5 s the frames are on time, 6% faster, or rid of
//         a quarter of their excess over a 60 Hz frame; otherwise undone and no lower
//         ratio is tried for 90 s (doubling with every undone step, up to half
//         an hour: a display slower than 60 Hz never gets faster).
//   up    below the cap, a 10% probe every few seconds (none while over budget,
//         unless a step down just bought nothing there, or at the floor, where no
//         step down can test that and a probe has to), kept only if the frames
//         stay clearly within budget (16.9 ms, under the 17 ms that steps down:
//         the band between them is the hysteresis), or cost nothing (over budget
//         before and after alike: the limit is elsewhere). A kept probe is a
//         success once it has held 15 s; one undone, or followed by a step down
//         before then, failed: the wait before the next doubles (6 s .. 120 s)
//         and its ratio becomes a ceiling.
//   ceiling  the lowest ratio measured over budget. No probe reaches it while it
//         holds: a probe halves the distance instead, and none is tried for a
//         gain under 3% (except the last step to full scale: a preset climb
//         needs it). It first holds 12 s, and twice as long each time a failure
//         repeats near it (the load has not moved), up to an hour; 5 minutes at
//         least where a steady load is only just over budget (no heavy frame for
//         a minute: a load at the knee stays at the knee, while the tail of a
//         fight must not hold the scale down after it ends; on a vsync display
//         nothing else shows either). A load clearly lighter for 4 s clears any
//         ceiling (a swinging fight dips only for a moment).
//   free  after 5 s under 12 ms, 5% up without a trial.
//
// The result is the sharpest ratio that does not cost frames, held still: full
// resolution on a machine limited elsewhere, a dip only while heavy effects fill
// the screen, a few changes where the full-scale cost sits at the budget.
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
/** A probe is kept only at or under this: clearly within the budget, so no step down follows it. */
export const PROBE_KEEP_MS = 16.9;
const OVER_MS = GOVERNOR_OVER_MS;
/** Over budget by no more than this (smoothed): only just over, a frame dropped now and then. */
const MARGINAL_MS = 18;
/** A 60 Hz frame: what is left of a frame time above it is the excess a step down removes. */
const FRAME_60_MS = 16.7;
const OVER_SECONDS = 1.5;
const UNDER_MS = 12;
const UNDER_SECONDS = 5;
const STEP_DOWN_FINE = 0.95;
const STEP_DOWN = 0.9;
const STEP_DOWN_FAST = 0.8;
const STEP_UP = 1.05;
const STEP_UP_PROBE = 1.1;
/** A probe for less than this gain is not worth its two resizes. */
const PROBE_MIN_GAIN = 1.03;
/** A frame this long is a hitch (tab switch, shader compile, GC), not load: it is not counted. */
const HITCH_MS = 250;
const SMOOTHING_SECONDS = 0.5;
const TRIAL_SECONDS = 2.5;
/** A step down must make frames at least this much faster... */
const DOWN_GAIN = 0.94;
/** ...or take away this share of their excess over a 60 Hz frame (on vsync a step's gain shows compressed). */
const DOWN_EXCESS_SHARE = 0.25;
/** A probe over budget is kept when it costs less than this: the pixels are free. */
const UP_FREE = 1.02;
/** Frames this much slower than where a block proved pixels free: the load changed, the block no longer holds. */
const BLOCK_LIFT = 1.1;
/** A step down this soon after a kept probe means the probe failed after all. */
const SETTLE_SECONDS = 15;
/** A load must stay clearly lighter this long to clear a ceiling (a swinging fight dips for a moment). */
const LIGHTER_SECONDS = 4;
const BLOCK_SECONDS = 90;
/** The block after each further undone step down doubles up to this (a display slower than 60 Hz stays slower). */
const BLOCK_MAX_SECONDS = 1800;
const PROBE_FIRST_SECONDS = 6;
const PROBE_MAX_SECONDS = 120;
/** How long a ceiling found only just over budget holds. */
const CEILING_MARGINAL_SECONDS = 300;
/** Any other ceiling first holds this long (two first probe waits)... */
const CEILING_FIRST_SECONDS = 12;
/** ...and every hold doubles, up to this, while failures repeat near the last one (from 10% below it upward). */
const CEILING_MAX_SECONDS = 3600;
/** A knee counts as steady (the long hold) only after this long with no heavy frame (over 18 ms): not a fight's tail. */
const KNEE_STEADY_SECONDS = 60;
const EPS_RATIO = 1e-9;

export function createGovernor() {
  let cap = 1;
  let ratio = 1;
  let ema = 16.7;
  let above = 0;
  /** The smoothed frame time when the current spell over budget began (a falling one is no steady load). */
  let aboveFromMs = 0;
  let below = 0;
  let hold = 0;
  /** Seconds the ratio is held while frames are still measured (a preset step on trial: compared at one scale). */
  let held = 0;
  let probeWait = PROBE_FIRST_SECONDS;
  let probeIn = PROBE_FIRST_SECONDS;
  /**
   * After a ceiling was set (a failed probe, or a step down): the frame time once the ratio has held
   * still for a trial's length (the reference), and the seconds left until it is read. A load clearly
   * lighter than that, at an unchanged ratio, resets the back-off and the ceiling (a step of the
   * governor's own is no lighter load).
   */
  let fail = null;
  let lastRatio = 1;
  /** @type {{dir: 'down'|'up', from: number, to: number, frameMs: number, left: number, steadyMs: number}|null} */
  let trial = null;
  /** A kept probe, still settling: a step down before it is over makes it a failure. */
  let settle = null;
  /** No step below this ratio until `blockLeft` runs out (a step that did not help). */
  let blockRatio = 0;
  let blockLeft = 0;
  /** The frame time where the block was proven (a step down from there bought nothing). */
  let blockMs = 0;
  /** The block the next undone step down sets: doubles with each, back to 90 s once a step down helps. */
  let blockFor = BLOCK_SECONDS;
  /** No probe reaches this ratio until `ceilingLeft` runs out (0: none). */
  let ceiling = 0;
  let ceilingLeft = 0;
  /** The last ratio found over budget, and how long its ceiling held (the next near it holds twice that). */
  let knee = 0;
  let kneeHold = 0;
  /** Seconds since a heavy frame (smoothed, over 18 ms): a fight, not a load at the knee. */
  let sinceHeavy = Infinity;

  const floor = () => Math.min(cap, Math.max(PIXEL_RATIO_MIN, cap * SCALE_FLOOR));
  /** A block holds while it runs and the frames are no clearly heavier load than the one it was proven on. */
  const blocked = () => blockLeft > 0 && !(ema > blockMs * BLOCK_LIFT);

  function startOver() {
    above = below = 0;
    trial = null;
    settle = null;
    held = 0;
    probeWait = PROBE_FIRST_SECONDS;
    probeIn = PROBE_FIRST_SECONDS;
    fail = null;
    ceiling = ceilingLeft = 0;
    knee = 0;
    kneeHold = 0;
    sinceHeavy = Infinity;
  }

  /**
   * `r` measured over budget: no probe reaches it for a while. Near the last one (the same knee, or
   * above it) the hold doubles: the load has not moved. A steady load only just over budget (no
   * heavy frame for a minute) holds at least 5 minutes; anything else starts at 12 s, so the tail of
   * a fight does not hold the scale down after it ends (on a vsync display nothing else shows that).
   */
  function setCeiling(r, frameMs) {
    const near = knee > 0 && r >= knee * 0.9 - EPS_RATIO;
    kneeHold = near ? Math.min(CEILING_MAX_SECONDS, kneeHold * 2) : CEILING_FIRST_SECONDS;
    if (frameMs <= MARGINAL_MS && sinceHeavy >= KNEE_STEADY_SECONDS) kneeHold = Math.max(kneeHold, CEILING_MARGINAL_SECONDS);
    knee = r;
    if (ceilingLeft > 0 && ceiling > 0 && ceiling < r - EPS_RATIO) return;
    ceiling = r;
    ceilingLeft = Math.max(ceilingLeft, kneeHold);
    // Whatever set it (a failed probe or a step down), a clearly lighter load clears it.
    fail = { armIn: TRIAL_SECONDS, ms: 0, lighter: 0 };
  }

  /** A probe that cost frames (undone, or followed by a step down while settling). */
  function probeFailed(r, frameMs) {
    fail = { armIn: TRIAL_SECONDS, ms: 0, lighter: 0 };
    probeWait = Math.min(PROBE_MAX_SECONDS, probeWait * 2);
    setCeiling(r, frameMs);
  }

  /** Where the next probe goes: 10% up, or halfway to a ceiling that holds; 0 when not worth it. */
  function probeTarget() {
    let to = Math.min(cap, ratio * STEP_UP_PROBE);
    if (ceilingLeft > 0 && to > ceiling * 0.97) to = Math.min(to, Math.sqrt(ratio * ceiling));
    // The last step to full scale is always worth trying, however small (a preset climb needs full scale).
    if (to >= cap - EPS_RATIO) return to;
    return to >= ratio * PROBE_MIN_GAIN - EPS_RATIO ? to : 0;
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
    /** The ratio no probe reaches for now (0: none; diagnostics). */
    get ceiling() {
      return ceilingLeft > 0 ? ceiling : 0;
    },
    /** At the lowest ratio it may use: only a cheaper preset can help now. */
    get atFloor() {
      return ratio <= floor() + EPS_RATIO;
    },
    /**
     * Over budget with nothing left to try: at the floor, or a step down from here just failed to
     * buy frames (the limit is elsewhere). Only a cheaper preset can help.
     */
    get stuck() {
      if (trial || !(ema > OVER_MS)) return false;
      return ratio <= floor() + EPS_RATIO || (blocked() && ratio <= blockRatio + EPS_RATIO);
    },
    /** Start over at the cap (preset change, auto switched on). */
    reset(maxRatio) {
      cap = maxRatio;
      ratio = maxRatio;
      blockRatio = blockLeft = 0;
      blockFor = BLOCK_SECONDS;
      startOver();
    },
    /**
     * A preset step: start at startRatio (the scale the last preset had, or the exact ratio an undo
     * returns to) under the new cap. What it learned of the display (the doubling block) is kept.
     */
    restart(maxRatio, startRatio) {
      cap = maxRatio;
      ratio = Math.max(floor(), Math.min(cap, startRatio));
      blockRatio = blockLeft = 0;
      startOver();
    },
    /** Hold the ratio for `seconds` of counted frames, still measuring them (after any pause). */
    hold(seconds) {
      held = Math.max(held, seconds);
      above = below = 0;
      trial = null;
      settle = null;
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
      sinceHeavy = ema > MARGINAL_MS ? 0 : sinceHeavy + dt;
      const before = ratio;
      if (blockLeft > 0) {
        blockLeft -= dt;
        if (blockLeft <= 0) blockRatio = 0;
      }
      if (ceilingLeft > 0) ceilingLeft -= dt;
      if (settle) {
        settle.left -= dt;
        if (settle.left <= 0) {
          // The probe held: only now is it a success, and the back-off starts over.
          settle = null;
          probeWait = PROBE_FIRST_SECONDS;
        }
      }
      if (held > 0) {
        held -= dt;
        return false;
      }

      if (trial) {
        // Its frames are the evidence; nothing else moves until it is judged.
        trial.left -= dt;
        if (trial.left <= 0) {
          const t = trial;
          trial = null;
          above = below = 0;
          if (t.dir === 'down') {
            const excess = t.frameMs - FRAME_60_MS;
            const helped = ema <= ON_TIME_MS || ema <= t.frameMs * DOWN_GAIN || (excess > 0 && ema <= t.frameMs - DOWN_EXCESS_SHARE * excess);
            if (!helped) {
              // Fewer pixels did not buy frames: the limit is elsewhere.
              ratio = t.from;
              blockRatio = t.from;
              blockLeft = blockFor;
              blockMs = ema;
              blockFor = Math.min(BLOCK_MAX_SECONDS, blockFor * 2);
            } else {
              // Fewer pixels helped: pixels matter again.
              blockFor = BLOCK_SECONDS;
            }
            if (helped && t.frameMs <= MARGINAL_MS && t.steadyMs <= t.frameMs + 0.25) {
              // A steady load only just over budget at `from`: it stays over there; do not probe back to it soon.
              setCeiling(t.from, t.frameMs);
            }
          } else if (ema <= PROBE_KEEP_MS) {
            // Clearly within budget at the higher ratio: kept, and watched for a while.
            settle = { ratio: t.to, left: SETTLE_SECONDS };
          } else if (t.frameMs > OVER_MS && ema <= t.frameMs * UP_FREE) {
            // Over budget before and after alike (probed only where a step down just bought nothing): the pixels are free.
            blockRatio = Math.max(blockRatio, t.to);
            blockLeft = Math.max(blockLeft, BLOCK_SECONDS);
            // Watched like any kept probe: a step down soon after means the load moved, and it failed.
            settle = { ratio: t.to, left: SETTLE_SECONDS };
          } else {
            // The extra pixels cost frames: back down, and wait longer before the next try.
            ratio = t.from;
            probeFailed(t.to, ema);
            // Those frames were the probe's: back at the old ratio, its own frame time stands (else
            // their slow tail reads as over budget here and steps down for nothing).
            ema = t.frameMs;
          }
          probeIn = probeWait;
        }
        return ratio !== before;
      }

      if (ema > OVER_MS) {
        if (above === 0) aboveFromMs = ema;
        above += dt;
      } else {
        above = 0;
      }
      below = ema < UNDER_MS ? below + dt : 0;
      // A clearly lighter load (the fight is over): the next probe need not wait out the back-off.
      if (fail) {
        if (ratio !== lastRatio) {
          fail.armIn = TRIAL_SECONDS;
          fail.ms = 0;
          fail.lighter = 0;
        } else if (fail.armIn > 0) {
          fail.armIn -= dt;
          if (fail.armIn <= 0) fail.ms = ema;
        }
      }
      lastRatio = ratio;
      if (fail && fail.ms > 0) fail.lighter = ema < fail.ms * 0.8 ? fail.lighter + dt : 0;
      if (fail && fail.lighter >= LIGHTER_SECONDS) {
        fail = null;
        probeWait = PROBE_FIRST_SECONDS;
        probeIn = Math.min(probeIn, PROBE_FIRST_SECONDS);
        ceiling = ceilingLeft = 0;
        knee = 0;
        kneeHold = 0;
      }

      const stop = blocked() ? blockRatio : 0;
      if (above >= OVER_SECONDS && ratio > Math.max(floor(), stop) + EPS_RATIO) {
        if (settle) {
          // The probe this ratio came from did not hold after all.
          probeFailed(settle.ratio, ema);
          settle = null;
        }
        // Only just over: a small step. Far over budget (under 30 fps): bigger steps, so a weak GPU
        // reaches a playable ratio in a few seconds instead of ten.
        const from = ratio;
        const step = ema > 33 ? STEP_DOWN_FAST : ema > MARGINAL_MS ? STEP_DOWN : STEP_DOWN_FINE;
        ratio = Math.max(floor(), stop, ratio * step);
        trial = { dir: 'down', from, to: ratio, frameMs: ema, left: TRIAL_SECONDS, steadyMs: aboveFromMs };
        above = below = 0;
      } else if (below >= UNDER_SECONDS && ratio < cap) {
        ratio = Math.min(cap, ratio * STEP_UP);
        below = 0;
      } else if (ratio < cap && (ema <= OVER_MS || blocked() || ratio <= floor() + EPS_RATIO)) {
        // (Over budget, more pixels can only cost more: no probe, unless a step down just proved them free,
        // or at the floor, where no step down can test that and a probe up has to.)
        probeIn -= dt;
        if (probeIn <= 0) {
          const to = probeTarget();
          if (to > 0) {
            const from = ratio;
            ratio = to;
            trial = { dir: 'up', from, to, frameMs: ema, left: TRIAL_SECONDS, steadyMs: ema };
          } else {
            probeIn = probeWait;
          }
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
/** A step down waiting for a safe point is dropped after this long with the frames on time. */
const LADDER_STALE_SECONDS = 10;
/**
 * A step down is an experiment, like the governor's: judged this long after it (the governor's
 * grace period, then frames of the new preset) and kept only if frames got at least 6% faster.
 * One that bought nothing is undone (a display or a frame cap slower than 60 Hz, a CPU-bound
 * machine) and no step down is tried again for five minutes.
 */
export const LADDER_TRIAL_SECONDS = 6;
const LADDER_DOWN_GAIN = 0.94;
const LADDER_BLOCK_SECONDS = 300;
const LADDER_BLOCK_MAX_SECONDS = 3600;
const EPS = 1e-6;

/**
 * Auto quality's preset steps (CONTRACT 9.4), with hysteresis. Down one preset after 3 s over
 * budget while the pixel-ratio governor is stuck, kept only if it makes frames faster (else
 * undone, and no step down for five minutes, doubling after each further undone try up to an
 * hour); up one only after 20 s of proven headroom (the engine's evidence: full scale, GPU and CPU
 * time well under budget) and never within a minute of a step down; a climb that is over budget
 * within 30 s is taken back after 2 s and doubles that minute (up to ten). The engine says whether
 * a step exists in either direction (never above the preset auto started from).
 *
 * A preset step compiles shaders, so it is taken only at a safe point (`s.safe`: the world hidden,
 * loading, before the round, the local player dead, between matches), never in live play. A step
 * decided in play waits for one; a step down still waiting is dropped once the frames have held
 * for 10 s, a climb once they are over budget for 2 s (the undo of a step and the revert of a climb
 * always wait). Trials and probation run from the moment the step is taken. Pure logic.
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
  /** @type {'down'|'undo'|'up'|'revert'|null} */
  let lastStep = null;
  /** A step decided in play, waiting for a safe point. @type {'down'|'undo'|'up'|'revert'|null} */
  let want = null;
  /** Counted seconds the evidence for a waiting step has been gone. */
  let staleFor = 0;

  /** Take the waiting step now (a safe point): its bookkeeping starts here. */
  function take(frameMs) {
    const kind = want;
    want = null;
    lastStep = kind;
    downFor = upFor = 0;
    if (kind === 'down' || kind === 'revert') {
      if (kind === 'down') trial = { frameMs, left: LADDER_TRIAL_SECONDS };
      // Taking back a failed climb is no experiment: the higher preset was just measured.
      else upWait = Math.min(LADDER_UP_WAIT_MAX, upWait * 2);
      sinceDown = 0;
      sinceUp = Infinity;
      return -1;
    }
    if (kind === 'up') sinceUp = 0;
    return 1;
  }

  return {
    reset() {
      lastStep = null;
      want = null;
      staleFor = 0;
      downFor = upFor = 0;
      sinceDown = sinceUp = Infinity;
      upWait = LADDER_UP_WAIT_FIRST;
      trial = null;
      blockLeft = 0;
      blockFor = LADDER_BLOCK_SECONDS;
    },
    /** The kind of the last step returned: a step down, its undo, a climb, or a climb taken back. */
    get lastStep() {
      return lastStep;
    },
    /** A step down being judged (diagnostics). */
    get trial() {
      return !!trial;
    },
    /** A step decided in play and waiting for a safe point, if any (diagnostics). */
    get waiting() {
      return want;
    },
    /**
     * @param {number} dt seconds
     * @param {{over: boolean, stuck: boolean, roomy: boolean, canDown: boolean, canUp: boolean, frameMs: number, safe?: boolean, counted?: boolean}} s
     *   frameMs: the governor's smoothed frame time; safe (default true): a preset step may be taken
     *   now; counted (default true): this frame says something about steady load (evidence, trials)
     * @returns {-1|0|1} the preset step to take now
     */
    update(dt, s) {
      if (s.counted !== false) {
        sinceDown += dt;
        sinceUp += dt;
        if (blockLeft > 0) blockLeft -= dt;
        if (trial) {
          trial.left -= dt;
          if (trial.left <= EPS) {
            const before = trial.frameMs;
            trial = null;
            downFor = upFor = 0;
            if (!(s.frameMs <= before * LADDER_DOWN_GAIN || s.frameMs <= ON_TIME_MS)) {
              // Fewer lights and effects bought nothing: the limit is not the GPU's work. Put it back.
              blockLeft = blockFor;
              // A display or frame cap does not change: each failed try waits twice as long for the next.
              blockFor = Math.min(LADDER_BLOCK_MAX_SECONDS, blockFor * 2);
              want = 'undo';
            }
          }
        } else if (want) {
          // Waiting for a safe point: drop a step whose evidence is gone (an undo or a revert stands).
          if (want === 'down') staleFor = s.over ? 0 : staleFor + dt;
          else if (want === 'up') staleFor = s.over ? staleFor + dt : 0;
          if ((want === 'down' && staleFor >= LADDER_STALE_SECONDS - EPS) || (want === 'up' && staleFor >= LADDER_REVERT_SECONDS - EPS)) {
            want = null;
            downFor = upFor = 0;
          }
        } else {
          // Right after a climb, frames over budget are the climb's fault: no need to wait for the scale.
          const probation = sinceUp < LADDER_PROBATION;
          const canDown = s.canDown && (probation || blockLeft <= 0);
          downFor = s.over && (s.stuck || probation) && canDown ? downFor + dt : 0;
          upFor = s.roomy && s.canUp ? upFor + dt : 0;
          if (downFor >= (probation && !s.stuck ? LADDER_REVERT_SECONDS : LADDER_DOWN_SECONDS) - EPS) {
            want = probation ? 'revert' : 'down';
            staleFor = 0;
          } else if (upFor >= LADDER_UP_SECONDS - EPS && sinceDown >= upWait - EPS) {
            want = 'up';
            staleFor = 0;
          }
        }
      }
      return want && s.safe !== false ? take(s.frameMs) : 0;
    },
  };
}
