// The stage's depth of field as the engine holds it (CONTRACT 9.4 setFocus): the target the
// caller set, and the focus actually drawn, which fades in and out over FOCUS_FADE_S so turning
// it on or off never pops. The post chain draws the depth of field only while this reports one.

/** Seconds the depth of field takes to fade fully in (or out), whatever its strength. */
export const FOCUS_FADE_S = 0.5;
/** Time constant (seconds) of the distance, range and strength when they change while it is on. */
const GLIDE_S = 0.3;
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * A focus the post chain can use, or null: a positive distance and range (metres) and a strength
 * that is a finite number; the strength is held to 0..1, and 0 is no focus.
 * @param {any} focus { distance, range, strength }
 * @returns {{distance: number, range: number, strength: number}|null}
 */
export function normalizeFocus(focus) {
  if (!focus || typeof focus !== 'object') return null;
  const { distance, range, strength } = focus;
  if (!positive(distance) || !positive(range) || typeof strength !== 'number' || !Number.isFinite(strength)) return null;
  const s = strength < 0 ? 0 : strength > 1 ? 1 : strength;
  return s > 0 ? { distance, range, strength: s } : null;
}

export function createFocusEase() {
  /** @type {{distance: number, range: number, strength: number}|null} */
  let target = null;
  /** 0..1: how far the depth of field has faded in. */
  let presence = 0;
  /** The focus being glided toward the target (kept as it was while fading out). */
  const level = { distance: 0, range: 0, strength: 0 };
  const out = { distance: 0, range: 0, strength: 0 };
  const glide = (from, to, k) => (Math.abs(to - from) < 1e-4 ? to : from + (to - from) * k);
  return {
    /** @param {any} focus { distance, range, strength } or null */
    set(focus) {
      target = normalizeFocus(focus);
    },
    /**
     * Advance by `dt` seconds.
     * @returns {{distance: number, range: number, strength: number}|null} the focus to draw (an object owned here), or null: off
     */
    update(dt) {
      const t = dt > 0 ? dt : 0;
      if (target) {
        if (presence <= 0) {
          // Coming from off: nothing to glide from.
          level.distance = target.distance;
          level.range = target.range;
          level.strength = target.strength;
        } else {
          const k = 1 - Math.exp(-t / GLIDE_S);
          level.distance = glide(level.distance, target.distance, k);
          level.range = glide(level.range, target.range, k);
          level.strength = glide(level.strength, target.strength, k);
        }
      }
      const step = t / FOCUS_FADE_S;
      presence = target ? Math.min(1, presence + step) : Math.max(0, presence - step);
      if (presence <= 0) return null;
      out.distance = level.distance;
      out.range = level.range;
      out.strength = level.strength * presence;
      return out;
    },
  };
}
