// The local player's view angles (CONTRACT 9.3): raw, unsmoothed mouse look
// with the sensitivity mapping, and weapon recoil that kicks the aim on every
// predicted shot and afterwards returns it toward where the player was aiming,
// never past what the player already pulled back. Pure: no DOM, no ctx.
//
// Recoil model. Each shot adds a kick. A third of it lands at once and the
// rest follows within a few frames (a kick of several degrees in one frame
// reads as a glitch, not as a rifle). Every bit of kick that has reached the
// view is also booked as "debt": the amount the view would have to move back
// to undo the burst. Mouse motion against the kick pays the debt off (that is
// the player compensating), mouse motion with the kick does not. Once the
// weapon has stopped firing the remaining debt is returned at the weapon's
// recovery rate, easing out, so a controlled burst ends exactly where it
// started and an uncontrolled one drifts back to it.

import { PITCH_LIMIT } from '../../../shared/constants.js';
import { clamp, clamp01, lerp, wrapAngle, smoothstep } from '../../../shared/math.js';
import { zoomSensitivityScale } from '../../../shared/ballistics.js';

/** Radians per mouse count at sensitivity 1 (CONTRACT: `yaw -= dx * 0.0022 * sensitivity * k`). */
export const RAD_PER_COUNT = 0.0022;
/** Share of a kick applied on the frame of the shot. */
const KICK_INSTANT = 0.35;
/** Time constant with which the rest of a kick reaches the view. */
const KICK_RISE = 0.022;
/** Recovery never starts sooner than this after a shot (and never between the rounds of automatic fire). */
const RECOVERY_DELAY_MAX = 0.12;
const RECOVERY_DELAY_MARGIN = 0.05;
/** Seconds over which recovery speeds up from rest. */
const RECOVERY_RAMP = 0.08;
/** The last part of a recovery eases out: speed is at most `debt * RECOVERY_SETTLE` per second. */
const RECOVERY_SETTLE = 14;
const DONE = 1e-5;

/**
 * Radians of view rotation per mouse count.
 * `k = lerp(1, zoomSensitivityScale(hipFov, currentFov) * adsSensitivity, adsProgress)`: while aiming
 * the angular speed shrinks with the focal length, so the picture under the crosshair moves across
 * the screen at the same speed at every zoom level, scaled by the player's ADS multiplier.
 * @param {number} sensitivity setting, 1 = 0.0022 rad per count
 * @param {number} adsSensitivity setting, multiplier while aiming
 * @param {number} hipFovDeg vertical FOV at the hip
 * @param {number} currentFovDeg vertical FOV right now (adsFov)
 * @param {number} adsProgress 0..1
 */
export function lookScale(sensitivity, adsSensitivity, hipFovDeg, currentFovDeg, adsProgress) {
  const k = lerp(1, zoomSensitivityScale(hipFovDeg, currentFovDeg) * adsSensitivity, clamp01(adsProgress));
  return RAD_PER_COUNT * sensitivity * k;
}

/**
 * A consumed look weighted for applying: the mouse `sensitivity` setting scales the mouse-sourced
 * part of the deltas only. Touch and gamepad deltas carry their own settings (input) and pass at
 * 1, so one device's setting never multiplies another's (CONTRACT 7.8/9.3; CRITIQUE 10.1). The
 * shared ADS factor (lookScale's, at sensitivity 1) still applies to every part. A look with no
 * mouse tag (a stub input) is all mouse, as on main.
 * @param {{dx:number, dy:number, mouseDx?:number, mouseDy?:number}} look @param {number} sensitivity
 * @returns {[number, number]} the weighted deltas, in mouse counts
 */
export function weightedLook(look, sensitivity) {
  const mdx = look.mouseDx === undefined ? look.dx : look.mouseDx;
  const mdy = look.mouseDy === undefined ? look.dy : look.mouseDy;
  return [look.dx - mdx + mdx * sensitivity, look.dy - mdy + mdy * sensitivity];
}

/** Seconds after a shot before the view starts to return, for a weapon's fire interval. */
export function recoveryDelay(fireInterval) {
  return Math.min(fireInterval + RECOVERY_DELAY_MARGIN, RECOVERY_DELAY_MAX);
}

export function createAim() {
  let yaw = 0;
  let pitch = 0;
  /** Kick not yet applied to the view. */
  let pendPitch = 0;
  let pendYaw = 0;
  /** Kick applied and not yet compensated or recovered. */
  let debtPitch = 0;
  let debtYaw = 0;
  let sinceShot = 10;
  let recoverTime = 0;

  function applyKick(dp, dy) {
    const before = pitch;
    pitch = clamp(pitch + dp, -PITCH_LIMIT, PITCH_LIMIT);
    debtPitch = Math.max(0, debtPitch + (pitch - before));
    yaw = wrapAngle(yaw + dy);
    debtYaw += dy;
  }

  return {
    getYaw: () => yaw,
    getPitch: () => pitch,
    /** Outstanding recoil the view would still return, radians (pitch, yaw). */
    getDebtPitch: () => debtPitch,
    getDebtYaw: () => debtYaw,
    isSettled: () => pendPitch === 0 && pendYaw === 0 && debtPitch === 0 && debtYaw === 0,

    /** Hard set (spawn, teleport): no recoil carries over. */
    setAngles(y, p) {
      yaw = wrapAngle(y);
      pitch = clamp(p, -PITCH_LIMIT, PITCH_LIMIT);
      pendPitch = pendYaw = debtPitch = debtYaw = 0;
      sinceShot = 10;
      recoverTime = 0;
    },

    /**
     * Raw mouse motion: applied 1:1 on the frame it arrives, no smoothing, no acceleration.
     * @param {number} dx @param {number} dy mouse counts (dy > 0 = moved down)
     * @param {number} scale radians per count (lookScale)
     * @param {boolean} invertY
     */
    look(dx, dy, scale, invertY) {
      if (dx === 0 && dy === 0) return;
      const dYaw = -dx * scale;
      const before = pitch;
      pitch = clamp(pitch - dy * scale * (invertY ? -1 : 1), -PITCH_LIMIT, PITCH_LIMIT);
      const dPitch = pitch - before;
      yaw = wrapAngle(yaw + dYaw);
      // Motion against the outstanding kick is the player's own compensation.
      if (dPitch < 0 && debtPitch > 0) debtPitch = Math.max(0, debtPitch + dPitch);
      if (debtYaw > 0 && dYaw < 0) debtYaw = Math.max(0, debtYaw + dYaw);
      else if (debtYaw < 0 && dYaw > 0) debtYaw = Math.min(0, debtYaw + dYaw);
    },

    /**
     * A predicted shot: `recoilKick` output (pitch up positive, yaw left positive).
     * @param {number} kickPitch @param {number} kickYaw radians
     */
    kick(kickPitch, kickYaw) {
      applyKick(kickPitch * KICK_INSTANT, kickYaw * KICK_INSTANT);
      pendPitch += kickPitch * (1 - KICK_INSTANT);
      pendYaw += kickYaw * (1 - KICK_INSTANT);
      sinceShot = 0;
      recoverTime = 0;
    },

    /**
     * Once per rendered frame: let pending kick reach the view, then recover.
     * @param {number} dt seconds
     * @param {number} recoveryRate rad/s (WeaponDef.recoil.recovery)
     * @param {number} delay seconds without a shot before recovery starts (recoveryDelay)
     */
    update(dt, recoveryRate, delay) {
      if (dt <= 0) return;
      sinceShot += dt;
      if (pendPitch !== 0 || pendYaw !== 0) {
        let f = 1 - Math.exp(-dt / KICK_RISE);
        if (Math.abs(pendPitch) + Math.abs(pendYaw) < DONE) f = 1;
        const dp = pendPitch * f;
        const dy = pendYaw * f;
        pendPitch -= dp;
        pendYaw -= dy;
        applyKick(dp, dy);
      }
      if (sinceShot <= delay || (debtPitch === 0 && debtYaw === 0)) {
        if (sinceShot <= delay) recoverTime = 0;
        return;
      }
      recoverTime += dt;
      const mag = Math.sqrt(debtPitch * debtPitch + debtYaw * debtYaw);
      const speed = Math.min(recoveryRate, mag * RECOVERY_SETTLE) * smoothstep(0, RECOVERY_RAMP, recoverTime);
      let step = speed * dt;
      if (mag < DONE || step >= mag) step = mag;
      const k = mag > 0 ? step / mag : 1;
      const dp = debtPitch * k;
      const dy = debtYaw * k;
      pitch = clamp(pitch - dp, -PITCH_LIMIT, PITCH_LIMIT);
      yaw = wrapAngle(yaw - dy);
      debtPitch = mag < DONE ? 0 : debtPitch - dp;
      debtYaw = mag < DONE ? 0 : debtYaw - dy;
    },
  };
}
