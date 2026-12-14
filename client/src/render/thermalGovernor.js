// Thermal & frame-rate governor: the Low/mobile render-scale ladder and the
// presentation cap. Pure logic (no DOM/three.js): unit-tested under Node.
// The ladder is exactly 1.00 -> 0.85 -> 0.70 (no fourth rung): a step needs
// 20 consecutive hot samples (>1.05x budget) or 90 cool ones (<0.80x), a
// neutral sample resets both counts, and steps are at least 2 s apart. At
// the floor, still over a 60 Hz budget for 3 s, presentation caps at 30 FPS
// automatically until work stays under 13 ms for 10 s. A user fpsCap is a
// ceiling this never raises.

export const FPS_CAPS = Object.freeze([30, 60, 0]);
export const MENU_FPS_CAP = 30;
export const SCALE_STEPS = Object.freeze([1.0, 0.85, 0.7]);
const HOT_FACTOR = 1.05;
const COOL_FACTOR = 0.80;
const HOT_FRAMES = 20;
const COOL_FRAMES = 90;
const STEP_COOLDOWN_MS = 2000;
const AUTO_CAP_AFTER_MS = 3000;
const AUTO_CAP_RELEASE_MS = 10000;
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
  let overSince = -1;
  let underSince = -1;
  let autoCapped = false;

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
        hotFrames = 0;
        coolFrames = 0;
      }
      if (!autoCapped) {
        if (scaleIndex === SCALE_STEPS.length - 1 && frameMs > 1000 / 60) {
          if (overSince < 0) overSince = now;
          if (now - overSince >= AUTO_CAP_AFTER_MS) {
            autoCapped = true;
            overSince = -1;
            underSince = -1;
          }
        } else overSince = -1;
      } else if (frameMs < 13) {
        if (underSince < 0) underSince = now;
        if (now - underSince >= AUTO_CAP_RELEASE_MS) {
          autoCapped = false;
          underSince = -1;
          overSince = -1;
        }
      } else underSince = -1;
      return SCALE_STEPS[scaleIndex];
    },
    reset() {
      lastRenderMs = -Infinity;
      scaleIndex = 0;
      hotFrames = 0;
      coolFrames = 0;
      lastStepAt = -Infinity;
      clockMs = 0;
      overSince = -1;
      underSince = -1;
      autoCapped = false;
    },
  };
}
