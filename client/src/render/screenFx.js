// Game-driven screen effects (CONTRACT 9.4 `screenFx`): pure state and
// envelopes, no GPU. `update(dt)` advances them and fills `out`, which the
// final post pass reads as uniforms.

const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const PULSE_SECONDS = 0.6;
const SUPPRESS_SECONDS = 0.9;
/** Persistent levels follow their target with this time constant, so a jump in health never pops. */
const LEVEL_SECONDS = 0.12;
const BLUR_SECONDS = 0.16;

export function createScreenFx() {
  let damageTarget = 0;
  let damageLevel = 0;
  let pulsePeak = 0;
  let pulseAge = PULSE_SECONDS;
  let desatTarget = 0;
  let desatLevel = 0;
  let flashIntensity = 0;
  let flashDuration = 1;
  let flashAge = 1;
  let shockStrength = 0;
  let shockDuration = 1;
  let shockAge = 1;
  let blurTarget = 0;
  let blurLevel = 0;
  let suppressPeak = 0;
  let suppressAge = SUPPRESS_SECONDS;
  let capture = false;

  /** What the final pass consumes. `capture` asks for the afterimage frame to be stored this frame. */
  const out = { damage: 0, desaturation: 0, flash: 0, afterimage: 0, shock: 0, blur: 0, suppression: 0, capture: false };

  const pulseNow = () => {
    if (pulseAge >= PULSE_SECONDS) return 0;
    const k = 1 - pulseAge / PULSE_SECONDS;
    return pulsePeak * k * k;
  };
  const suppressNow = () => {
    if (suppressAge >= SUPPRESS_SECONDS) return 0;
    const k = 1 - suppressAge / SUPPRESS_SECONDS;
    return suppressPeak * k * k * (3 - 2 * k);
  };
  /** White-out: held at full strength first (longer for stronger flashes), then eased away by `duration`. */
  const flashWhite = () => {
    if (flashAge >= flashDuration) return 0;
    const t = flashAge / flashDuration;
    return flashIntensity * (1 - smoothstep(0.18 + 0.24 * flashIntensity, 1, t));
  };
  /** Burned-in frame: appears under the white and outlasts most of it, gone by `duration`. */
  const flashAfter = () => {
    if (flashAge >= flashDuration) return 0;
    const t = flashAge / flashDuration;
    return clamp01(flashIntensity * 1.15) * smoothstep(0, 0.08, t) * (1 - smoothstep(0.6, 1, t)) * 0.92;
  };
  const shockNow = () => {
    if (shockAge >= shockDuration) return 0;
    const k = 1 - shockAge / shockDuration;
    return shockStrength * k * Math.sqrt(k);
  };

  const api = {
    /** 0..1 red vignette pulse, decays in ~0.6 s. Hits in quick succession build on each other. */
    pulseDamage(amount) {
      const a = clamp01(Number(amount) || 0);
      if (a <= 0) return;
      pulsePeak = clamp01(Math.max(a, pulseNow() + a * 0.5));
      pulseAge = 0;
    },
    /** 0..1 persistent vignette (low health). */
    setDamage(level) {
      damageTarget = clamp01(Number(level) || 0);
    },
    /** 0..1 */
    setDesaturation(level) {
      desatTarget = clamp01(Number(level) || 0);
    },
    /** White-out at `intensity`, fading out over `duration` seconds, with a burned-in afterimage. */
    flash(intensity, duration) {
      const i = clamp01(Number(intensity) || 0);
      if (i <= 0) return;
      // A weaker flash never cuts a stronger one short.
      if (i < flashWhite()) return;
      flashIntensity = i;
      flashDuration = Math.max(0.05, Number(duration) || 0);
      flashAge = 0;
      capture = true;
    },
    /** 0..1 radial blur + chromatic split pulse. */
    shock(strength, duration) {
      const s = clamp01(Number(strength) || 0);
      if (s <= 0 || s < shockNow()) return;
      shockStrength = s;
      shockDuration = Math.max(0.05, Number(duration) || 0);
      shockAge = 0;
    },
    /** 0..1 soft blur + dim (pause / end screen backdrop). */
    setBlur(level) {
      blurTarget = clamp01(Number(level) || 0);
    },
    /** 0..1 tunnel-vision pulse for incoming fire, decays in ~0.9 s (engine extra, not in CONTRACT 9.4). */
    suppress(amount) {
      const a = clamp01(Number(amount) || 0);
      if (a <= 0) return;
      suppressPeak = clamp01(suppressNow() + a * 0.6);
      suppressAge = 0;
    },
    /**
     * Clear every gameplay effect at once (death, respawn, world unload). The
     * backdrop blur is not a gameplay effect: it belongs to whoever opened a
     * panel and stays until they call setBlur(0).
     */
    reset() {
      damageTarget = damageLevel = 0;
      desatTarget = desatLevel = 0;
      pulsePeak = 0;
      pulseAge = PULSE_SECONDS;
      flashIntensity = 0;
      flashAge = flashDuration;
      shockStrength = 0;
      shockAge = shockDuration;
      suppressPeak = 0;
      suppressAge = SUPPRESS_SECONDS;
      capture = false;
    },
  };

  return {
    api,
    out,
    update(dt) {
      const follow = 1 - Math.exp(-dt / LEVEL_SECONDS);
      damageLevel += (damageTarget - damageLevel) * follow;
      desatLevel += (desatTarget - desatLevel) * follow;
      blurLevel += (blurTarget - blurLevel) * (1 - Math.exp(-dt / BLUR_SECONDS));
      if (Math.abs(blurTarget - blurLevel) < 0.004) blurLevel = blurTarget;
      if (pulseAge < PULSE_SECONDS) pulseAge += dt;
      if (suppressAge < SUPPRESS_SECONDS) suppressAge += dt;
      if (shockAge < shockDuration) shockAge += dt;
      // The frame a flash starts in is drawn (and captured) before its clock runs.
      if (flashAge < flashDuration && !capture) flashAge += dt;

      const pulse = pulseNow();
      out.damage = 1 - (1 - damageLevel * 0.72) * (1 - pulse);
      out.desaturation = desatLevel;
      out.flash = flashWhite();
      out.afterimage = capture ? 0 : flashAfter();
      out.shock = shockNow();
      out.blur = blurLevel;
      out.suppression = suppressNow();
      out.capture = capture;
      capture = false;
    },
    /** Jump the smoothed levels to their targets (the harness pins states for screenshots). */
    settle() {
      damageLevel = damageTarget;
      desatLevel = desatTarget;
      blurLevel = blurTarget;
    },
  };
}
