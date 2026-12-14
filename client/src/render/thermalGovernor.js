// Thermal & frame-rate governor: the Low/mobile render-scale ladder and the
// presentation cap. Pure logic (no DOM/three.js): unit-tested under Node.
// The ladder is exactly 1.00 -> 0.85 -> 0.70 (no fourth rung): a step needs
// 20 hot samples (>1.05x budget) or 90 cool ones (<0.80x), and steps are at
// least 2 s apart. A neutral sample (a vsync-quantized 16.7 ms frame) only
// eases the hot count by one instead of resetting it: resetting stalled the
// ladder on a display whose frames straddle the budget. A cool sample still
// resets it. At the floor, frames under 25 FPS for 90 frames (3.6-4.5 s) cap
// presentation at 30 FPS, released after 10 s of frames back at ~30 FPS or a
// 15 s trial, whichever comes first (a display's refresh can make the capped
// gap 34-40 ms, so the trial guarantees the release). A user fpsCap is a
// ceiling this never raises.

export const FPS_CAPS = Object.freeze([30, 60, 0]);
export const MENU_FPS_CAP = 30;
export const SCALE_STEPS = Object.freeze([1.0, 0.85, 0.7]);
const HOT_FACTOR = 1.05;
const COOL_FACTOR = 0.80;
const HOT_FRAMES = 20;
const COOL_FRAMES = 90;
const STEP_COOLDOWN_MS = 2000;
// The cap is a safety net for a machine already below 30 FPS at the floor, never for one
// that holds 30+ with spikes: at 0.70 on an HD 4000 the work is ~17 ms and capping to 30
// FPS halved a playable ride. Counters ease rather than reset, so isolated spikes neither
// engage nor release it.
// Engage under 25 FPS, release at ~30 (the cap itself paces frames at 33 ms, so a release
// at exactly 30 FPS could never be met). The gap is the hysteresis.
const AUTO_CAP_OVER_MS = 1000 / 25;
const AUTO_CAP_RELEASE_MS = 1000 / 30 + 1;
const AUTO_CAP_ENGAGE_FRAMES = 90;
const AUTO_CAP_RELEASE_FRAMES = 300;
// A capped display presents on its own refresh grid (40 ms at 75 Hz, 34.7 at 144), which the
// under-30 test may never match; a trial releases it anyway and it re-engages if still slow.
const AUTO_CAP_TRIAL_MS = 15000;
const AUTO_CAP_FPS = 30;

/** @param {{fpsCap?: number}} [opts] */
export function createThermalGovernor(opts = {}) {
  let fpsCap = FPS_CAPS.includes(opts.fpsCap) ? opts.fpsCap : 0;
  let lastRenderMs = -Infinity;
  let scaleIndex = 0;
  let hotFrames = 0;
  let coolFrames = 0;
  let lastStepAt = -Infinity;
  let clockMs = 0;
  let overFrames = 0;
  let underFrames = 0;
  let autoCapped = false;
  let cappedAt = 0;

  const effectiveCap = () => {
    if (autoCapped) return fpsCap > 0 ? Math.min(fpsCap, AUTO_CAP_FPS) : AUTO_CAP_FPS;
    return fpsCap;
  };

  return {
    setFpsCap(cap) {
      fpsCap = FPS_CAPS.includes(cap) ? cap : 0;
    },
    getFpsCap: () => fpsCap,
    getEffectiveFpsCap: effectiveCap,
    /** @returns {boolean} the auto-30 presentation cap is engaged */
    get autoCapped() {
      return autoCapped;
    },
    getRenderScale: () => SCALE_STEPS[scaleIndex],
    shouldRender(nowMs, inMenu = false, hidden = false) {
      if (hidden) return false;
      const capNow = effectiveCap();
      const effective = inMenu ? (capNow > 0 ? Math.min(capNow, MENU_FPS_CAP) : MENU_FPS_CAP) : capNow;
      if (effective <= 0) {
        lastRenderMs = nowMs;
        return true;
      }
      const minInterval = 1000 / effective - 0.5;
      if (nowMs - lastRenderMs < minInterval) return false;
      lastRenderMs = nowMs;
      return true;
    },
    /**
     * One rendered frame's cost. Callers supply it once per rendered frame,
     * with cap waits, loading and tab-resume gaps excluded.
     * @param {number} frameMs @param {number} [nowMs] monotonic clock; accumulates frameMs when omitted.
     * @returns {number} current render scale
     */
    recordFrame(frameMs, nowMs) {
      const now = Number.isFinite(nowMs) ? nowMs : (clockMs += frameMs);
      clockMs = Math.max(clockMs, now);
      const target = fpsCap > 0 ? 1000 / fpsCap : 1000 / 60;
      if (frameMs > target * HOT_FACTOR) {
        hotFrames += 1;
        coolFrames = 0;
        if (hotFrames >= HOT_FRAMES && scaleIndex < SCALE_STEPS.length - 1 && now - lastStepAt >= STEP_COOLDOWN_MS) {
          scaleIndex += 1;
          hotFrames = 0;
          lastStepAt = now;
        }
      } else if (frameMs < target * COOL_FACTOR) {
        coolFrames += 1;
        hotFrames = 0;
        if (coolFrames >= COOL_FRAMES && scaleIndex > 0 && now - lastStepAt >= STEP_COOLDOWN_MS) {
          scaleIndex -= 1;
          coolFrames = 0;
          lastStepAt = now;
        }
      } else {
        // A neutral frame (16.7 ms at 60 Hz, or 25 ms for a 40 Hz display) neither
        // proves the machine is fine nor resets progress; a cool frame does reset.
        hotFrames = Math.max(0, hotFrames - 1);
        coolFrames = 0;
      }
      if (!autoCapped) {
        if (scaleIndex === SCALE_STEPS.length - 1 && frameMs > AUTO_CAP_OVER_MS) {
          overFrames = Math.min(AUTO_CAP_ENGAGE_FRAMES, overFrames + 1);
          if (overFrames >= AUTO_CAP_ENGAGE_FRAMES) {
            autoCapped = true;
            cappedAt = now;
            overFrames = 0;
            underFrames = 0;
          }
        } else overFrames = Math.max(0, overFrames - 1);
      } else if (now - cappedAt >= AUTO_CAP_TRIAL_MS) {
        autoCapped = false;
        overFrames = 0;
        underFrames = 0;
      } else if (frameMs < AUTO_CAP_RELEASE_MS) {
        underFrames = Math.min(AUTO_CAP_RELEASE_FRAMES, underFrames + 1);
        if (underFrames >= AUTO_CAP_RELEASE_FRAMES) {
          autoCapped = false;
          overFrames = 0;
          underFrames = 0;
        }
      } else underFrames = Math.max(0, underFrames - 2);
      return SCALE_STEPS[scaleIndex];
    },
    reset() {
      lastRenderMs = -Infinity;
      scaleIndex = 0;
      hotFrames = 0;
      coolFrames = 0;
      lastStepAt = -Infinity;
      clockMs = 0;
      overFrames = 0;
      underFrames = 0;
      autoCapped = false;
      cappedAt = 0;
    },
  };
}
