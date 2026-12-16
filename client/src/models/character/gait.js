// Gait constants and the per-foot record of the lower-body animation
// (locomotion.js): idle and kneeling marks, stance lengths and how the stride
// follows the ground speed.

import * as THREE from 'three';
import { MOVE } from '../../../../shared/constants.js';
import { LEN } from './rig.js';

/** Speed (m/s) at which the running cycle takes over from standing steps, and where it lets go again. */
export const GAIT_ON = 0.75;
export const GAIT_OFF = 0.45;
/** Contact travel under the body per step: standing and crouched. */
export const STANCE_LEN = 0.76;
export const STANCE_LEN_CROUCH = 0.5;
/** Hip to ankle with the knee all but straight. */
export const LEG_REACH = (LEN.thigh + LEN.shin) * 0.996;
/** Idle marks (ball of the foot, model space) and foot yaw: bladed stance, left foot leading. */
export const HOME = Object.freeze([
  Object.freeze({ x: -0.135, z: -0.21, yaw: 0.12 }),
  Object.freeze({ x: 0.145, z: 0.03, yaw: -0.44 }),
]);
/** Kneeling marks: left foot planted ahead, right foot back on its toes. */
export const KNEEL = Object.freeze([
  Object.freeze({ x: -0.135, z: -0.35, yaw: 0.06 }),
  Object.freeze({ x: 0.13, z: 0.26, yaw: -0.1 }),
]);
/** Prone (downed) marks: both feet trailed behind the pelvis along the ground, toes splayed
 *  (the hitbox's legs capsule runs from the origin back 0.9 m; the pelvis sits ~0.38 back). */
export const PRONE = Object.freeze([
  Object.freeze({ x: -0.16, z: 1.02, yaw: 0.3 }),
  Object.freeze({ x: 0.16, z: 0.95, yaw: -0.3 }),
]);

/** @param {0|1} index 0 = left, 1 = right */
export function makeFoot(index) {
  const side = index === 0 ? -1 : 1;
  return {
    index,
    side,
    planted: true,
    timed: false,
    /** Contact point (ball of the foot) on the ground plane, model space. */
    pos: new THREE.Vector3(HOME[index].x, 0, HOME[index].z),
    yaw: HOME[index].yaw,
    from: new THREE.Vector3(),
    fromYaw: 0,
    s0: 0,
    /** This swing was started part way by startGait (not lifted out of a stance): its toes point down less. */
    short: false,
    /** Progress of the current swing, 0..1. */
    k: 0,
    t: 0,
    dur: 0.25,
    /** Own phase in the running cycle (0 = touchdown). */
    u: 0,
    // Evaluated every frame:
    ball: new THREE.Vector3(),
    pitch: 0,
    ankle: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    pole: new THREE.Vector3(0, 0, -1),
    footPitch: 0,
    stance: 1,
    /** What is left of the height and pitch of a foot that was put down in mid-swing. */
    lift: 0,
    tilt: 0,
    /** 1 in the air or in a slide; after the landing it fades out and with it the pose the foot arrived in. */
    free: 0,
    /** Weight of the airborne / sliding pose on the previous frame. */
    w: 0,
    /** Ground under the foot relative to the soldier's origin (stairs, ramps, kerbs). */
    gy: 0,
    gyFrom: 0,
    gyTo: 0,
    /** World height of the ground the foot is planted on (NaN = not probed yet). */
    groundY: NaN,
    /**
     * What a start or stop of the gait would have jumped the ball's height and the pitch by (the drawn
     * foot keeps them and lets go of them: Locomotion.settleFeet), and the drawn ones of the last frame
     * (NaN: none on the ground yet).
     */
    holdY: 0,
    holdP: 0,
    lastY: NaN,
    lastP: NaN,
  };
}

/**
 * Stride (metres between footfalls) for a ground speed. It reaches the
 * footstep strides of the simulation (MOVE.STRIDE_*) at the full speeds and
 * shortens at low speed like a real gait. Crouched, the legs take two short
 * steps per audible footstep. `crouch` and `sprint` are weights 0..1, so the
 * stride never jumps when a stance changes in mid-step.
 */
export function strideFor(speed, crouch, sprint) {
  const walk = Math.min(0.45 + 0.239 * speed, MOVE.STRIDE_WALK);
  const run = Math.min(0.45 + 0.232 * speed, MOVE.STRIDE_SPRINT);
  const low = Math.min(0.3 + 0.135 * speed, MOVE.STRIDE_CROUCH / 2);
  const up = walk + (run - walk) * sprint;
  return up + (low - up) * crouch;
}
