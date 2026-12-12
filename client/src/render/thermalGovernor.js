// Thermal & frame-rate governor: keeps phones and weak laptops cool without breaking quality presets.
// Pure logic (no DOM/three.js): unit-tested under Node.

export const FPS_CAPS = Object.freeze([30, 60, 0]);
export const MENU_FPS_CAP = 30;
const SCALE_STEPS = Object.freeze([1.0, 0.85, 0.7, 0.55]);

/**
 * Create a lightweight frame-rate cap + dynamic resolution governor.
 * @param {{fpsCap?: number}} [opts]
 */
export function createThermalGovernor(opts = {}) {
  let fpsCap = FPS_CAPS.includes(opts.fpsCap) ? opts.fpsCap : 0;
  let lastRenderMs = -Infinity;
  let scaleIndex = 0;
  let hotFrames = 0;
  let coolFrames = 0;

  return {
    setFpsCap(cap) {
      fpsCap = FPS_CAPS.includes(cap) ? cap : 0;
    },
    getFpsCap: () => fpsCap,
    getRenderScale: () => SCALE_STEPS[scaleIndex],
    /**
     * Should this frame render right now? Throttles menus to 30 FPS and respects user fpsCap.
     * @param {number} nowMs
     * @param {boolean} inMenu
     * @param {boolean} hidden
     */
    shouldRender(nowMs, inMenu = false, hidden = false) {
      if (hidden) return false;
      const effectiveCap = inMenu ? (fpsCap > 0 ? Math.min(fpsCap, MENU_FPS_CAP) : MENU_FPS_CAP) : fpsCap;
      if (effectiveCap <= 0) {
        lastRenderMs = nowMs;
        return true;
      }
      const minInterval = 1000 / effectiveCap - 0.5;
      if (nowMs - lastRenderMs < minInterval) return false;
      lastRenderMs = nowMs;
      return true;
    },
    /**
     * Record a rendered frame's duration (ms) to gently step render scale down when running hot.
     * @param {number} frameMs
     * @returns {number} current render scale (0.55..1.0)
     */
    recordFrame(frameMs) {
      const target = fpsCap > 0 ? 1000 / fpsCap : 16.67;
      if (frameMs > target * 1.35) {
        hotFrames += 1;
        coolFrames = 0;
        if (hotFrames >= 20 && scaleIndex < SCALE_STEPS.length - 1) {
          scaleIndex += 1;
          hotFrames = 0;
        }
      } else if (frameMs < target * 0.85) {
        coolFrames += 1;
        hotFrames = 0;
        if (coolFrames >= 90 && scaleIndex > 0) {
          scaleIndex -= 1;
          coolFrames = 0;
        }
      } else {
        hotFrames = Math.max(0, hotFrames - 1);
        coolFrames = Math.max(0, coolFrames - 1);
      }
      return SCALE_STEPS[scaleIndex];
    },
    reset() {
      lastRenderMs = -Infinity;
      scaleIndex = 0;
      hotFrames = 0;
      coolFrames = 0;
    },
  };
}
