// The continuous motion layers of the rig: breathing, look-lag sway and tilt,
// the stride-locked walk and sprint bob, strafe lean, jump / landing inertia,
// crouch settle and the slide pose. Everything a timer of the predicted state
// can define is a pure function of it (crouchT, slide time, stride distance,
// sprint-out); the springs only add inertia on top of events and view deltas.

import * as THREE from 'three';
import { MOVE } from '../../../shared/constants.js';
import { leanAmount, leanRoll } from '../../../shared/pose.js';
import { spring, springStep, springReset, smooth, ramp, clamp, angleDelta } from './mathx.js';

/**
 * Peek & fire in the hands. The camera rolls leanRoll(lean) into a lean and the rig, drawn in camera
 * space, used to roll with it rigidly: a rotated picture rather than a body leaning out. The gun now
 * cants further the same way, by `cantHip` of the camera roll at the hip and `cantAds` aimed (about
 * the eye there, so the sight stays on it), and at the hip it tucks in toward the centre by `tuck`
 * and dips by `dip` (metres, × |leanAmount|, the same for either side).
 */
export const PEEK = Object.freeze({ cantHip: 0.4, cantAds: 0.15, tuck: 0.012, dip: 0.009 });
/**
 * The weight of the gun in a lean: it trails the head's roll (LEAN_LAG of each change of the roll drawn,
 * less aimed, at most LEAN_LAG_MAX radians) and comes after it on a spring that carries it a little past
 * (omega 12.6 rad/s, damping ratio 0.6), and the arms dip it by LEAN_DIP metres per radian it trails.
 */
const LEAN_LAG = 0.35;
const LEAN_LAG_MAX = 0.05;
const LEAN_K = 160;
const LEAN_C = 15;
const LEAN_DIP = 0.12;

const TAU = Math.PI * 2;
/** The look lag is cut to this share of what it was (the gun follows the head more tightly). */
const LOOK_LAG_SCALE = 0.65;
/** Radians the weapon may trail the view by, in yaw and pitch (0.65 x 0.085 / 0.07). */
const LAG_MAX_YAW = 0.055;
const LAG_MAX_PITCH = 0.045;

/**
 * Share of a view turn the weapon trails by: heavier weapons lag more, the sights far less.
 * @param {number} heavy weapon weight / 3.4 kg, clamped @param {number} ads 0..1 (smoothed)
 */
export function lookLag(heavy, ads) {
  return (0.42 + 0.12 * heavy) * (1 - 0.72 * ads) * LOOK_LAG_SCALE;
}

export function createLayers() {
  const swayYaw = spring();
  const swayPitch = spring();
  const lift = spring();
  const leanLag = spring();
  let lastRoll = 0;
  let leanPrimed = false;
  let lastYaw = 0;
  let lastPitch = 0;
  let primed = false;
  let move = 0;
  let sprintAmt = 0;
  let tacAmt = 0;
  let slideAmt = 0;
  let lean = 0;
  let push = 0;
  let bob = 0;
  let lastFrac = 0;
  let parity = 0;

  const out = {
    /** Additive translation of the weapon in camera space, metres. */
    pos: new THREE.Vector3(),
    /** Additive rotation: x pitch (up), y yaw (left), z roll (counter-clockwise), radians. */
    rot: new THREE.Vector3(),
    /** Stance weights 0..1. */
    sprint: 0,
    /** 0..1 weight of the tactical sprint pose (on top of the sprint). */
    tac: 0,
    crouch: 0,
    slide: 0,
    /** Rotational sway alone (yaw, pitch), for the scope overlay. */
    swayYaw: 0,
    swayPitch: 0,

    reset() {
      springReset(swayYaw);
      springReset(swayPitch);
      springReset(lift);
      springReset(leanLag);
      leanPrimed = false;
      primed = false;
      move = 0;
      sprintAmt = 0;
      tacAmt = 0;
      slideAmt = 0;
      lean = 0;
      push = 0;
    },

    /** Take-off: the weapon lags behind the body. */
    onJump() {
      lift.v -= 0.34;
    },

    /** Shouldering or lowering the weapon: a little overshoot in the arms. */
    onAds(on) {
      swayPitch.v += on ? -0.22 : 0.16;
    },

    /** Touch-down at `speed` m/s: a dip that the arms absorb. */
    onLand(speed) {
      lift.v -= clamp(speed, 2, 14) * 0.05;
    },

    /**
     * @param {number} dt
     * @param {ReturnType<typeof import('./sample.js').createSample>} S
     * @param {number} time animation clock, seconds
     * @param {number} weight weapon mass in kg (heavier = lazier sway)
     */
    update(dt, S, time, weight) {
      const ads = smooth(S.ads);
      const heavy = clamp(weight / 3.4, 0.5, 2.2);
      const pos = out.pos.set(0, 0, 0);
      const rot = out.rot.set(0, 0, 0);

      // ---- stance weights -------------------------------------------------
      // Into the sprint by feel; out of it exactly with the sim's sprint-out timer,
      // so the weapon is level on the tick it can fire again.
      if (S.sprinting) sprintAmt = Math.min(1, sprintAmt + dt / 0.24);
      else sprintAmt = Math.min(sprintAmt, S.sprintOut);
      out.sprint = smooth(sprintAmt);
      // Tactical sprint carries the weapon high on top of the sprint pose (a weight of it).
      tacAmt = S.tacSprint ? Math.min(1, tacAmt + dt / 0.2) : Math.max(0, tacAmt - dt / 0.18);
      out.tac = smooth(tacAmt);
      out.crouch = S.crouchT;
      const slideTarget = S.slideT >= 0 ? smooth(ramp(S.slideT, 0, 0.14)) : 0;
      slideAmt = S.slideT >= 0 ? slideTarget : Math.max(0, slideAmt - dt / 0.2);
      out.slide = S.slideT >= 0 ? slideAmt : smooth(slideAmt);

      // ---- breathing ------------------------------------------------------
      const calm = 1 - 0.8 * ads;
      const breathe = 0.55 + 0.45 * Math.min(1, heavy);
      pos.y += Math.sin(time * 1.3) * 0.0017 * calm;
      pos.x += Math.sin(time * 0.66 + 1.3) * 0.0011 * calm;
      const adsSway = 0.3 + 0.08 * heavy;
      const swayScale = (1 - ads) + ads * adsSway;
      const breathYaw = (Math.sin(time * 0.71) * 0.003 + Math.sin(time * 1.93 + 0.4) * 0.0009) * breathe * swayScale;
      const breathPitch = (Math.sin(time * 1.3 + 0.6) * 0.0036 + Math.sin(time * 2.31 + 1.7) * 0.0008) * breathe * swayScale;
      rot.z += Math.sin(time * 0.9 + 2) * 0.0032 * calm;

      // ---- look lag: the weapon trails the view, then catches up -----------
      if (!primed) {
        lastYaw = S.yaw;
        lastPitch = S.pitch;
        primed = true;
      }
      const dYaw = clamp(angleDelta(lastYaw, S.yaw), -0.35, 0.35);
      const dPitch = clamp(S.pitch - lastPitch, -0.35, 0.35);
      lastYaw = S.yaw;
      lastPitch = S.pitch;
      const lag = lookLag(heavy, ads);
      swayYaw.x = clamp(swayYaw.x - dYaw * lag, -LAG_MAX_YAW, LAG_MAX_YAW);
      swayPitch.x = clamp(swayPitch.x - dPitch * lag, -LAG_MAX_PITCH, LAG_MAX_PITCH);
      const k = 150 / heavy;
      const c = 18 / Math.sqrt(heavy);
      springStep(swayYaw, 0, k, c, dt);
      springStep(swayPitch, 0, k, c, dt);
      rot.z += -swayYaw.x * 0.75;
      pos.x += -swayYaw.x * 0.045 * calm;
      pos.y += -swayPitch.x * 0.04 * calm;

      // ---- stride-locked bob ----------------------------------------------
      const grounded = S.onGround && S.slideT < 0;
      const target = grounded ? clamp(S.speed / MOVE.WALK_SPEED, 0, 1.5) : 0;
      move += (target - move) * (1 - Math.exp(-dt * (target > move ? 9 : 7)));
      const stride = S.sprinting ? MOVE.STRIDE_SPRINT : S.crouchT > 0.5 ? MOVE.STRIDE_CROUCH : MOVE.STRIDE_WALK;
      const frac = stride > 0 ? (S.stepDist / stride) % 1 : 0;
      if (frac < lastFrac - 0.4) parity = 1 - parity;
      lastFrac = frac;
      // Free-running phase, pulled onto the sim's stride so the low point is the footfall.
      bob += (S.speed / stride) * Math.PI * dt;
      if (grounded && S.speed > 1) {
        let err = (parity + frac) * Math.PI - bob;
        err -= Math.round(err / TAU) * TAU;
        bob += err * Math.min(1, dt * 10);
      }
      if (bob > TAU * 8) bob -= TAU * 8;
      const sp = out.sprint;
      const walkAmp = move * (1 - sp) * (1 - 0.82 * ads) * (1 - 0.3 * S.crouchT);
      const runAmp = Math.min(1, move) * sp;
      const s1 = Math.sin(bob);
      const c2 = Math.cos(bob * 2);
      pos.x += s1 * (0.0052 * walkAmp + 0.02 * runAmp);
      pos.y += -c2 * (0.0038 * walkAmp + 0.013 * runAmp) - 0.002 * walkAmp;
      pos.z += c2 * 0.004 * runAmp;
      rot.z += s1 * (0.013 * walkAmp + 0.055 * runAmp);
      const bobYaw = s1 * (0.006 * walkAmp + 0.05 * runAmp);
      const bobPitch = c2 * (0.006 * walkAmp + 0.028 * runAmp);

      // ---- strafe lean and the push of acceleration -------------------------
      const leanTarget = clamp(S.strafe / MOVE.WALK_SPEED, -1.2, 1.2);
      lean += (leanTarget - lean) * (1 - Math.exp(-dt * 8));
      const pushTarget = clamp(S.forward / MOVE.WALK_SPEED, -1, 1.5);
      push += (pushTarget - push) * (1 - Math.exp(-dt * 7));
      const still = (1 - 0.75 * ads) * (1 - sp);
      rot.z += -lean * 0.04 * still;
      pos.x += -lean * 0.005 * still;
      pos.z += push * 0.006 * still;
      pos.y += -Math.abs(push) * 0.0025 * still;

      // ---- peek & fire: the gun leans out with the body (PEEK) ---------------------
      const peek = S.lean || 0;
      if (peek !== 0) {
        const a = leanAmount(peek);
        const mag = a < 0 ? -a : a;
        rot.z += leanRoll(peek) * (PEEK.cantHip + (PEEK.cantAds - PEEK.cantHip) * ads);
        // The gun sits right of the centre: either way it tucks in toward it (-x), never out.
        pos.x += -mag * PEEK.tuck * (1 - ads);
        pos.y += -mag * PEEK.dip * (1 - ads);
      }
      // The gun's weight: it trails the head into (and out of) a lean and comes after it, a little past.
      const roll = S.leanRoll || 0;
      if (!leanPrimed) {
        lastRoll = roll;
        leanPrimed = true;
      }
      const dRoll = clamp(roll - lastRoll, -0.1, 0.1);
      lastRoll = roll;
      leanLag.x = clamp(leanLag.x - dRoll * LEAN_LAG * (1 - 0.6 * ads), -LEAN_LAG_MAX, LEAN_LAG_MAX);
      springStep(leanLag, 0, LEAN_K, LEAN_C, dt);
      rot.z += leanLag.x;
      pos.y -= Math.abs(leanLag.x) * LEAN_DIP * (1 - ads);

      // ---- jump, fall and landing ------------------------------------------
      const air = S.onGround ? 0 : clamp(-S.vy * 0.0026, -0.022, 0.03);
      springStep(lift, air, 120, 13, dt);
      lift.x = clamp(lift.x, -0.075, 0.05);
      const liftScale = 1 - 0.6 * ads;
      pos.y += lift.x * liftScale;
      const liftPitch = lift.x * 1.3 * liftScale;

      // ---- crouch settle -----------------------------------------------------
      const cr = S.crouchT * (1 - ads);
      pos.x += -0.007 * cr;
      pos.y += 0.004 * cr - 0.015 * Math.sin(Math.PI * S.crouchT) * (1 - 0.7 * ads);
      pos.z += 0.012 * cr;
      rot.z += 0.07 * cr;

      out.swayYaw = swayYaw.x + breathYaw + bobYaw * (1 - ads * 0.5);
      out.swayPitch = swayPitch.x + breathPitch + bobPitch * (1 - ads * 0.5) + liftPitch;
      rot.y += out.swayYaw;
      rot.x += out.swayPitch;
      return out;
    },
  };
  return out;
}
