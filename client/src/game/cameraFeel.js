// Everything the first-person camera does besides following the aim
// (CONTRACT 7.6): recoil punch, damage flinch, explosion shake, near-miss
// nudge, landing dip, head bob, strafe / slide roll and the sprint FOV kick.
// All of it is cosmetic: it offsets the camera, never the view angles a cmd
// carries, and every layer returns to rest by itself. Pure: no DOM, no ctx.
//
// The aim rule. Bullets leave along the cmd angles, the crosshair sits at the
// centre of the screen, so any pitch or yaw added here pulls the crosshair off
// the point the bullets go to, and the player cannot see by how much. The
// layers that act while a player is fighting therefore live in roll, in
// position and in the field of view, which leave the screen centre where it
// is; what they add in pitch and yaw is bounded (AIM_* below) to less than a
// player can tell from the crosshair. Only a blast at close quarters moves the
// view further, for a moment, and so does the kick of a knife that lands, and
// (well under a degree, mostly roll) the nudge of every knife swing: no shot
// can leave during a swing, and either has settled before the knife can strike
// again.

import { MELEE_KIND, MOVE } from '../../../shared/constants.js';
import { meleeParams } from '../../../shared/weapons.js';
import { isHardLanding } from '../../../shared/ballistics.js';
import { clamp, clamp01, lerp, damp, smoothstep, hash2, hashToUnit } from '../../../shared/math.js';
import { aimFeel } from '../../../shared/aimFeel.js';
import { RELOAD_NUDGE_MAX } from './reloadFeel.js';

/** The slash's timing: the head's turn follows its cut (KNIFE_ARC_CURVE). */
const SLASH_TIMING = meleeParams(MELEE_KIND.SLASH);

const TAU = Math.PI * 2;

// ------------------------------------------------------------- springs ---
/**
 * A critically damped spring toward 0, integrated exactly, so it behaves the
 * same at 30 and at 240 frames per second and never explodes on a long frame.
 * `punch(peak)` gives it the velocity that makes it swing out to `peak` (after
 * 1 / omega seconds) and settle without overshoot.
 * @param {number} omega rad/s; higher is snappier
 */
export function createSpring(omega) {
  const s = {
    x: 0,
    v: 0,
    /** rad/s; may be changed between punches (a faster weapon settles faster). */
    omega,
    punch(peak) {
      s.v += peak * s.omega * Math.E;
    },
    /**
     * A punch that fades out as the spring nears `limit`: repeated causes pile up to about the
     * limit instead of adding without bound.
     */
    punchToward(peak, limit) {
      const room = 1 - Math.min(1, Math.abs(s.x) / limit);
      s.v += peak * s.omega * Math.E * (peak * s.x > 0 ? room : 1);
    },
    update(dt) {
      if (s.x === 0 && s.v === 0) return 0;
      const w = s.omega;
      const e = Math.exp(-w * dt);
      const c = s.v + w * s.x;
      const x = (s.x + c * dt) * e;
      const v = (s.v - c * w * dt) * e;
      s.x = Math.abs(x) < 1e-7 && Math.abs(v) < 1e-5 ? 0 : x;
      s.v = s.x === 0 ? 0 : v;
      return s.x;
    },
    reset() {
      s.x = 0;
      s.v = 0;
    },
  };
  return s;
}

/** Smooth value noise in [-1, 1]: continuous in value and slope, different per seed. */
export function smoothNoise(seed, t) {
  const i = Math.floor(t);
  const f = t - i;
  const a = hashToUnit(hash2(seed, i)) * 2 - 1;
  const b = hashToUnit(hash2(seed, i + 1)) * 2 - 1;
  return a + (b - a) * f * f * (3 - 2 * f);
}

/**
 * smoothNoise on a lattice that repeats every `period` cells (rounded, at least 1):
 * loopNoise(seed, t + period, period) is loopNoise(seed, t, period), and within the first period
 * it is smoothNoise itself.
 */
export function loopNoise(seed, t, period) {
  const n = Math.max(1, Math.round(period));
  const i = Math.floor(t);
  const f = t - i;
  const a = hashToUnit(hash2(seed, ((i % n) + n) % n)) * 2 - 1;
  const b = hashToUnit(hash2(seed, (((i + 1) % n) + n) % n)) * 2 - 1;
  return a + (b - a) * f * f * (3 - 2 * f);
}

// --------------------------------------------------------------- shake ---
/** Trauma lost per second. */
const TRAUMA_DECAY = 1.15;
const SHAKE_FREQ = 14;
/**
 * Offsets at full shake (trauma 1): radians and metres. The violence is in the roll and in the
 * position; pitch and yaw get a third of what the roll gets (the aim rule at the top).
 */
const SHAKE_PITCH = 0.012;
const SHAKE_YAW = 0.012;
const SHAKE_ROLL = 0.07;
const SHAKE_POS = 0.05;

/**
 * Trauma-model shake: events add trauma (0..1), it decays linearly, and the
 * shake is its square, so a small jolt is barely there and a close blast is
 * violent, with smooth noise instead of random jitter.
 */
export function createShake() {
  const shake = {
    trauma: 0,
    add(amount) {
      if (amount > 0) shake.trauma = Math.min(1, shake.trauma + amount);
    },
    /** Add, but never push the trauma above `cap` (repeated small causes must not pile up). */
    addCapped(amount, cap) {
      if (amount > 0 && shake.trauma < cap) shake.trauma = Math.min(cap, shake.trauma + amount);
    },
    update(dt) {
      shake.trauma = Math.max(0, shake.trauma - TRAUMA_DECAY * dt);
    },
    /** @param {number} time seconds @param {{pitch:number, yaw:number, roll:number, x:number, y:number}} out */
    sample(time, out) {
      const s = shake.trauma * shake.trauma;
      if (s <= 0) {
        out.pitch = out.yaw = out.roll = out.x = out.y = 0;
        return out;
      }
      const t = time * SHAKE_FREQ;
      out.pitch = SHAKE_PITCH * s * smoothNoise(101, t);
      out.yaw = SHAKE_YAW * s * smoothNoise(202, t);
      out.roll = SHAKE_ROLL * s * smoothNoise(303, t);
      out.x = SHAKE_POS * s * smoothNoise(404, t);
      out.y = SHAKE_POS * s * smoothNoise(505, t);
      return out;
    },
    reset() {
      shake.trauma = 0;
    },
  };
  return shake;
}

/** [reach in metres, trauma at the centre] per grenade kind. */
const BLAST = { frag: [26, 0.95], prop: [18, 0.85], flash: [12, 0.45], smoke: [6, 0.15] };

/**
 * Trauma an explosion adds for a camera `distance` metres away: quadratic
 * falloff to zero at the kind's reach (well beyond the damage radius).
 * @param {string} kind equipment id @param {number} distance metres
 */
export function explosionTrauma(kind, distance) {
  const b = BLAST[kind];
  if (!b || !(distance < b[0])) return 0;
  const k = 1 - Math.max(0, distance) / b[0];
  return b[1] * k * k;
}

/** Metres the camera dips per m/s of impact speed above 1.5, and at most. */
const LAND_DIP_PER_MPS = 0.016;
const LAND_DIP_MAX = 0.22;

/** Metres the camera dips on landing, proportional to the impact speed (a jump, 7.4 m/s: ~9.5 cm; capped). */
export function landingDip(speed) {
  return clamp((speed - 1.5) * LAND_DIP_PER_MPS, 0, LAND_DIP_MAX);
}

// ---------------------------------------------------------------- feel ---
const BOB_UP = 0.012;
const BOB_SIDE = 0.006;
const BOB_ROLL = 0.0035;
const BOB_SPRINT = 1.5;
const BOB_CROUCH = 0.7;
const BOB_ADS_FADE = 0.9;
/** Metres a walking footfall drops the head (x BOB_SPRINT sprinting, x BOB_CROUCH crouched), on a quick spring. */
const FOOTFALL_DIP = 0.0045;
const FOOTFALL_OMEGA = 26;
const STRAFE_ROLL = 0.014;
const SLIDE_ROLL = 0.07;
const SPRINT_FOV = 0.03;
const SLIDE_FOV = 0.075;
const SPRINT_FOV_FROM = 5.1;
const SPRINT_FOV_FULL = 6.3;
/**
 * The share of the punch left at full ADS, the FOV jolt per round and the firing vibration's
 * ceiling while aiming are the aim feel's (shared/aimFeel.js: Classic 0.5, 0.5 and 0.5; Steady 0.25,
 * none and none). Firing vibration: trauma per round per radian of the weapon's view punch, its
 * ceilings and decay. A rifle round (0.35 deg of punch) adds about 0.35 and the next one, 83 ms later, finds
 * 0.25 gone: automatic fire builds toward the cap within half a second and fades as fast.
 */
const FIRE_TRAUMA_PER_RAD = 57;
const FIRE_TRAUMA_CAP = 1;
const FIRE_TRAUMA_DECAY = 3;
/** One round adds at most this much, so a heavy weapon builds toward the cap rather than starting at it. */
const FIRE_TRAUMA_ROUND_MAX = 0.5;
/**
 * At full firing vibration (linear in trauma, unlike the blast shake: a single round must still
 * register): radians of roll and metres of position, at a buzz faster than the blast shake.
 */
const FIRE_SHAKE_ROLL = 0.0055;
const FIRE_SHAKE_POS = 0.0035;
const FIRE_SHAKE_FREQ = 22;
const ADS_SHAKE = 0.7;
const NEAR_MISS_TRAUMA_CAP = 0.3;
const NEAR_MISS_RADIUS = 2.5;
/**
 * The recoil punch has all but settled (about a quarter of it is left) when the next round of
 * the same weapon leaves: spring rate = PUNCH_SETTLE / fireInterval, within these limits. At
 * a fixed rate a 720 rpm rifle held the camera a quarter of a degree above its own bullets.
 */
const PUNCH_SETTLE = 3.6;
const PUNCH_OMEGA_MIN = 30;
const PUNCH_OMEGA_MAX = 60;
/** Radians of pitch and of yaw that being hit may add to the camera, however many hits pile up. */
const AIM_FLINCH_PITCH = 0.0024;
const AIM_FLINCH_YAW = 0.0018;
/** Trauma that being hit may build up to (a blast can still go beyond it). */
const HIT_TRAUMA_CAP = 0.35;
/** Radians of pitch a landing may add. */
const AIM_LAND_PITCH = 0.005;
/** The jolt of a hit: metres the head is knocked sideways (away from the source) and down, and the most hits add up to. */
const FLINCH_SIDE = 0.016;
const FLINCH_DOWN = 0.007;
const FLINCH_JOLT_MAX = 0.04;
/**
 * The kick of a knife that lands (rad/s): it peaks 1 / KICK_OMEGA (about 38 ms) after the hit
 * and is all but gone by the end of the fastest swing (the slash's 0.38 s).
 */
const KICK_OMEGA = 26;
const DEG = Math.PI / 180;

/**
 * The New knife's camera (core/knifeStyle.js, meleeFeel.js): no kick and no nudge (both are punches,
 * a jump of the camera's speed), only a slight turn of the head that follows the blade's arc, as a
 * curve over the swing's own time: up from nothing as the cut begins, the most just after the
 * contact, back to nothing before the next held swing begins; every change on a smootherstep (no
 * jump in its speed or acceleration). Seconds into the swing: [rise from, peak, gone by]. The
 * slash's follows its own timing (2026-11-24: its strike at 0.2 s); the stab's and V's keep theirs.
 */
export const KNIFE_ARC_CURVE = Object.freeze([SLASH_TIMING.strikeDelay - 0.08, SLASH_TIMING.strikeDelay + 0.05, SLASH_TIMING.cooldown - 0.02]);
/** The stab's and V's (unchanged since 2026-11-23). */
export const KNIFE_ARC_CURVE_OTHER = Object.freeze([0.02, 0.15, 0.48]);
const smootherUnit = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (u * (u * 6 - 15) + 10));
/** The share of its peak the arc's turn has at `t` seconds into the swing (0..1). */
export function knifeArcEnvelope(t, curve = KNIFE_ARC_CURVE) {
  const [a, b, c] = curve;
  if (t <= a || t >= c) return 0;
  return t < b ? smootherUnit((t - a) / (b - a)) : 1 - smootherUnit((t - b) / (c - b));
}
/** Seconds a turn still showing when the next swing's begins takes to hand over to it. */
const ARC_HANDOVER = 0.12;

/**
 * @typedef {Object} FeelInput what the rig knows about the local player this frame
 * @property {number} speed horizontal speed m/s
 * @property {number} strafe speed toward the view's right, m/s (negative = left)
 * @property {boolean} onGround
 * @property {boolean} sprinting
 * @property {boolean} sliding
 * @property {number} crouchT 0..1
 * @property {number} ads 0..1
 */

export function createCameraFeel() {
  const punchPitch = createSpring(30);
  const punchRoll = createSpring(24);
  const punchFov = createSpring(22);
  const flinchPitch = createSpring(16);
  const flinchYaw = createSpring(16);
  const flinchRoll = createSpring(14);
  const flinchSide = createSpring(15);
  const flinchDown = createSpring(15);
  const nudgeRoll = createSpring(12);
  const dip = createSpring(13);
  const dipPitch = createSpring(11);
  const kickPitch = createSpring(KICK_OMEGA);
  const kickYaw = createSpring(KICK_OMEGA);
  const kickRoll = createSpring(KICK_OMEGA);
  /** The reload's roll, on a spring of its own so its bound (RELOAD_NUDGE_MAX) holds at run time. */
  const reloadRoll = createSpring(KICK_OMEGA);
  const footfall = createSpring(FOOTFALL_OMEGA);
  const springs = [punchPitch, punchRoll, punchFov, flinchPitch, flinchYaw, flinchRoll, flinchSide, flinchDown, nudgeRoll, dip, dipPitch, kickPitch, kickYaw, kickRoll, reloadRoll, footfall];
  const shake = createShake();
  const shakeOut = { pitch: 0, yaw: 0, roll: 0, x: 0, y: 0 };
  let bobPhase = 0;
  let bobAmp = 0;
  let strafeRoll = 0;
  let slideRoll = 0;
  let fovKick = 0;
  /** The New knife's arc (knifeArcEnvelope): seconds into it (-1: none), its peak roll and yaw (rad), and what a cut-short one still showed. */
  let arcT = -1;
  /** The curve of the arc under way (KNIFE_ARC_CURVE for a slash, else KNIFE_ARC_CURVE_OTHER). */
  let arcCurve = KNIFE_ARC_CURVE_OTHER;
  let arcRoll = 0;
  let arcYaw = 0;
  let arcFromRoll = 0;
  let arcFromYaw = 0;
  /** Firing vibration (onShot), separate from the blast shake so it never touches pitch or yaw. */
  let fireTrauma = 0;
  /** How a shot is drawn while aiming (setAimFeel; the rig sets the player's every frame). */
  let feel = aimFeel();
  /**
   * The offsets of this frame. `right` / `up` are metres along the view's
   * right and the world's up; `pitch` (up), `yaw` (left), `roll` (right side
   * rises) are radians added to the view angles; `fovMul` scales the FOV.
   */
  const out = { right: 0, up: 0, pitch: 0, yaw: 0, roll: 0, fovMul: 1 };

  function reset() {
    for (let i = 0; i < springs.length; i++) springs[i].reset();
    shake.reset();
    bobAmp = 0;
    strafeRoll = 0;
    slideRoll = 0;
    fovKick = 0;
    fireTrauma = 0;
    arcT = -1;
    arcFromRoll = arcFromYaw = 0;
    out.right = out.up = out.pitch = out.yaw = out.roll = 0;
    out.fovMul = 1;
  }

  return {
    out,
    shake,
    reset,
    /** The aim feel shots are drawn with from now on (shared/aimFeel.js). @param {any} next */
    setAimFeel(next) {
      feel = next || aimFeel();
    },
    /**
     * A predicted shot: the visual punch of the weapon (never moves the aim).
     * @param {number} punch radians (WeaponDef.recoil.punch) @param {number} ads 0..1 @param {number} seed ShotAction.seed
     * @param {number} [fireInterval] seconds between rounds of this weapon (WeaponDef.fireInterval)
     */
    onShot(punch, ads, seed, fireInterval = 0) {
      const a = clamp01(ads);
      const k = punch * lerp(1, feel.punchAds, a);
      punchPitch.omega = fireInterval > 0 ? clamp(PUNCH_SETTLE / fireInterval, PUNCH_OMEGA_MIN, PUNCH_OMEGA_MAX) : PUNCH_OMEGA_MIN;
      punchPitch.punch(k);
      punchRoll.punch((hashToUnit(hash2(seed, 0x71)) < 0.5 ? -1 : 1) * k * 0.45);
      punchFov.punch(k * lerp(feel.joltHip, feel.joltAds, a));
      // The gun's vibration through the body: a little trauma per round in its own layer, which
      // moves only roll and position (the aim rule), building under automatic fire to a cap,
      // softer on the sights (none at all in Steady).
      const cap = lerp(FIRE_TRAUMA_CAP, feel.fireCapAds, a);
      if (fireTrauma < cap) fireTrauma = Math.min(cap, fireTrauma + clamp(punch * FIRE_TRAUMA_PER_RAD, 0, FIRE_TRAUMA_ROUND_MAX));
    },
    /** @param {number} speed downward speed at touchdown, m/s */
    onLand(speed) {
      const d = landingDip(speed);
      if (d <= 0) return;
      dip.punch(-d);
      dipPitch.punch(-Math.min(d * 0.04, AIM_LAND_PITCH));
      if (isHardLanding(speed)) shake.add(0.12 + 0.02 * Math.max(0, speed - MOVE.HARD_LANDING_SPEED));
    },
    /**
     * The local player was hit: the head rolls and is knocked away from the source, the view
     * trembles. What that adds in pitch and yaw stays within AIM_FLINCH_*, so the crosshair
     * keeps telling the truth in the duel this happens in.
     * @param {number} damage @param {number} side -1..1, +1 = the source is to the right of the view
     * @param {number} front -1..1, +1 = the source is straight ahead
     */
    onDamage(damage, side, front) {
      const k = clamp(damage / 40, 0.3, 1.2);
      flinchRoll.punch(0.032 * k * side);
      flinchSide.punchToward(-FLINCH_SIDE * k * side, FLINCH_JOLT_MAX);
      flinchDown.punchToward(-FLINCH_DOWN * k, FLINCH_JOLT_MAX);
      flinchPitch.punchToward(0.0022 * k * (front >= -0.2 ? 1 : -0.7), AIM_FLINCH_PITCH);
      flinchYaw.punchToward(0.0015 * k * side, AIM_FLINCH_YAW);
      shake.addCapped(0.1 * k, HIT_TRAUMA_CAP);
    },
    /**
     * A knife strike of the local player landed: a short, sharp kick of the view that swings out
     * to `pitchDeg` (up) and `yawDeg` (left; the way the blade travelled) and settles by itself.
     * Beyond the aim rule's bounds, which is why only a knife that lands may do it (see the top);
     * every swing's own small nudge is `swing`.
     * @param {number} pitchDeg @param {number} yawDeg
     */
    kick(pitchDeg, yawDeg) {
      kickPitch.punch(pitchDeg * DEG);
      kickYaw.punch(yawDeg * DEG);
    },
    /**
     * Every knife swing of the local player at its strike, hit or miss: a small nudge the way the
     * blade goes, on the kick's springs. Mostly `rollDeg` (left positive), which leaves the
     * crosshair where it is; `yawDeg` (left) and `pitchDeg` (up) stay well under a degree and have
     * settled long before the knife can strike again (meleeFeel.js knifeSwingNudge).
     * @param {number} rollDeg @param {number} yawDeg @param {number} pitchDeg
     */
    /**
     * The New knife's swing of the local player began: the head turns slightly with the blade's arc
     * (`rollDeg`, `yawDeg`: left positive, at the arc's most) over the swing's own time and back
     * (knifeArcEnvelope). No pitch, never a punch. A turn still showing hands over smoothly.
     * @param {number} rollDeg @param {number} yawDeg
     */
    arc(rollDeg, yawDeg, slash = false) {
      const e = arcT >= 0 ? knifeArcEnvelope(arcT, arcCurve) : 0;
      const from = arcT >= 0 ? 1 - smootherUnit(arcT / ARC_HANDOVER) : 0;
      arcFromRoll = arcRoll * e + arcFromRoll * from;
      arcFromYaw = arcYaw * e + arcFromYaw * from;
      arcT = 0;
      arcCurve = slash ? KNIFE_ARC_CURVE : KNIFE_ARC_CURVE_OTHER;
      arcRoll = rollDeg * DEG;
      arcYaw = yawDeg * DEG;
    },
    swing(rollDeg, yawDeg, pitchDeg) {
      kickRoll.punch(rollDeg * DEG);
      kickYaw.punch(yawDeg * DEG);
      kickPitch.punch(pitchDeg * DEG);
    },
    /**
     * A beat of the local player's reload (reloadFeel.js): a small roll of the head (`rollDeg`,
     * left positive) on a roll spring of its own, held to RELOAD_NUDGE_MAX however beats stack,
     * and a dip of `down` metres on the landing's. Never
     * pitch or yaw: a reload can end in a shot (the trigger after the insert), and roll and
     * position leave the crosshair where it is.
     * @param {number} rollDeg @param {number} down
     */
    reload(rollDeg, down) {
      reloadRoll.punch(rollDeg * DEG);
      dip.punch(-down);
    },
    /** @param {string} kind equipment id @param {number} distance metres from the camera */
    onExplosion(kind, distance) {
      shake.add(explosionTrauma(kind, distance));
    },
    /** A bullet cracked past: @param {number} distance metres @param {number} side -1..1, +1 = it passed on the right */
    onNearMiss(distance, side) {
      const k = clamp01(1 - distance / NEAR_MISS_RADIUS);
      shake.addCapped(0.08 + 0.1 * k, NEAR_MISS_TRAUMA_CAP);
      nudgeRoll.punch(0.008 * (0.4 + k) * side);
    },
    /**
     * A local footstep: pull the bob onto the footfall so picture and sound agree, and land the
     * foot: a quick dip of the head, deeper sprinting, shallower crouched.
     * @param {'walk'|'sprint'|'crouch'} [kind] the EV.FOOTSTEP gait
     */
    onFootstep(kind = 'walk') {
      bobPhase += (Math.round(bobPhase) - bobPhase) * 0.6;
      footfall.punch(-FOOTFALL_DIP * (kind === 'sprint' ? BOB_SPRINT : kind === 'crouch' ? BOB_CROUCH : 1));
    },
    /**
     * @param {number} dt seconds @param {number} time animation time, seconds
     * @param {FeelInput} s
     */
    update(dt, time, s) {
      const ads = clamp01(s.ads);
      for (let i = 0; i < springs.length; i++) springs[i].update(dt);
      shake.update(dt);
      shake.sample(time, shakeOut);
      const shakeScale = lerp(1, ADS_SHAKE, ads);
      // Sampled before it decays, so a round is felt on the frame it leaves; Steady draws none of
      // it on the sights (what hip fire left behind fades as the aim comes up).
      const fire = feel.fireAds === 1 ? fireTrauma : fireTrauma * lerp(1, feel.fireAds, ads);
      const ft = time * FIRE_SHAKE_FREQ;
      const fireRoll = fire > 0 ? FIRE_SHAKE_ROLL * fire * smoothNoise(606, ft) : 0;
      const fireX = fire > 0 ? FIRE_SHAKE_POS * fire * smoothNoise(707, ft) : 0;
      const fireY = fire > 0 ? FIRE_SHAKE_POS * fire * smoothNoise(808, ft) : 0;
      fireTrauma = Math.max(0, fireTrauma - FIRE_TRAUMA_DECAY * dt);

      // Head bob: one cycle per step, lowest at the footfall, swaying toward the stepping foot.
      const moving = s.onGround && !s.sliding && s.speed > 0.6;
      const crouched = s.crouchT > 0.5;
      const stride = s.sprinting ? MOVE.STRIDE_SPRINT : crouched ? MOVE.STRIDE_CROUCH : MOVE.STRIDE_WALK;
      const gait = (s.sprinting ? BOB_SPRINT : 1) * (crouched ? BOB_CROUCH : 1);
      bobAmp = damp(bobAmp, moving ? clamp01(s.speed / MOVE.WALK_SPEED) * gait : 0, 9, dt);
      if (moving) bobPhase += (s.speed * dt) / stride;
      if (bobPhase > 1024) bobPhase -= 1024;
      const bob = bobAmp * (1 - BOB_ADS_FADE * ads);
      const sway = Math.sin(Math.PI * bobPhase);
      const bobUp = -Math.cos(TAU * bobPhase) * BOB_UP * bob;

      // Lean into a strafe and into a slide; the field of view opens with speed.
      const lean = s.onGround ? -clamp(s.strafe / MOVE.WALK_SPEED, -1, 1) * STRAFE_ROLL * (1 - ads) : 0;
      strafeRoll = damp(strafeRoll, lean, 8, dt);
      slideRoll = damp(slideRoll, s.sliding ? SLIDE_ROLL : 0, s.sliding ? 12 : 8, dt);
      const fast = s.sliding ? SLIDE_FOV : SPRINT_FOV * smoothstep(SPRINT_FOV_FROM, SPRINT_FOV_FULL, s.speed);
      const kick = fast * (1 - ads);
      fovKick = damp(fovKick, kick, kick > fovKick ? 6 : 9, dt);
      let knifeRoll = 0;
      let knifeYaw = 0;
      if (arcT >= 0) {
        arcT += dt;
        const e = knifeArcEnvelope(arcT, arcCurve);
        const from = 1 - smootherUnit(arcT / ARC_HANDOVER);
        knifeRoll = arcRoll * e + arcFromRoll * from;
        knifeYaw = arcYaw * e + arcFromYaw * from;
        if (arcT >= arcCurve[2] && arcT >= ARC_HANDOVER) arcT = -1;
      }

      out.right = sway * BOB_SIDE * bob + clamp(flinchSide.x, -FLINCH_JOLT_MAX, FLINCH_JOLT_MAX) + shakeOut.x * shakeScale + fireX;
      out.up = bobUp + footfall.x * (1 - BOB_ADS_FADE * ads) + dip.x + Math.max(flinchDown.x, -FLINCH_JOLT_MAX) + shakeOut.y * shakeScale + fireY;
      out.pitch = punchPitch.x + clamp(flinchPitch.x, -AIM_FLINCH_PITCH, AIM_FLINCH_PITCH) + dipPitch.x + kickPitch.x + shakeOut.pitch * shakeScale;
      out.yaw = clamp(flinchYaw.x, -AIM_FLINCH_YAW, AIM_FLINCH_YAW) + kickYaw.x + knifeYaw + shakeOut.yaw * shakeScale;
      out.roll = punchRoll.x + flinchRoll.x + nudgeRoll.x + kickRoll.x + knifeRoll + clamp(reloadRoll.x, -RELOAD_NUDGE_MAX * DEG, RELOAD_NUDGE_MAX * DEG) + strafeRoll + slideRoll - sway * BOB_ROLL * bob + shakeOut.roll * shakeScale + fireRoll;
      out.fovMul = 1 + fovKick + punchFov.x;
      return out;
    },
  };
}

/**
 * Gentle hand-held drift for the menu cinematic.
 * @param {number} time seconds @param {{x:number, y:number, z:number, pitch:number, yaw:number, roll:number}} out metres / radians
 */
export function cinematicSway(time, out) {
  const t = time * 0.17;
  out.x = smoothNoise(11, t) * 0.07;
  out.y = smoothNoise(12, t * 1.3) * 0.05;
  out.z = smoothNoise(13, t * 0.9) * 0.07;
  out.pitch = smoothNoise(14, t * 1.1) * 0.006;
  out.yaw = smoothNoise(15, t * 0.8) * 0.008;
  out.roll = smoothNoise(16, t * 0.7) * 0.006;
  return out;
}

/**
 * The same drift as a function of the phase of a lap `lapSeconds` long, for renders of the flight
 * that must loop (tools/flyover): each channel keeps its pace, rounded to a whole number of noise
 * cells per lap, so phase 1 is phase 0 exactly and the lap's last frame leads into its first.
 * @param {number} phase position in the lap (wraps at 1) @param {number} lapSeconds
 * @param {{x:number, y:number, z:number, pitch:number, yaw:number, roll:number}} out metres / radians
 */
export function cinematicSwayLoop(phase, lapSeconds, out) {
  const p = phase - Math.floor(phase);
  const cells = lapSeconds * 0.17;
  const channel = (seed, rate, amount) => {
    const n = Math.max(1, Math.round(cells * rate));
    return loopNoise(seed, p * n, n) * amount;
  };
  out.x = channel(11, 1, 0.07);
  out.y = channel(12, 1.3, 0.05);
  out.z = channel(13, 0.9, 0.07);
  out.pitch = channel(14, 1.1, 0.006);
  out.yaw = channel(15, 0.8, 0.008);
  out.roll = channel(16, 0.7, 0.006);
  return out;
}
