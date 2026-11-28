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
/**
 * gait-2, the side-step (footwork.js cycleFoot): along the hips' sideways axis the lead foot (on the side
 * the body goes) makes its move within the first SIDE_WINDOW of its swing, the trail foot within the last,
 * or within the flight between the lead's lift-off and the trail's touchdown when that is longer.
 */
export const SIDE_WINDOW = 0.42;
/**
 * Where that window cannot hold the move (a short flight: crouched, a slow start, double support) the
 * lanes open by what is left of it beyond this (metres; the lanes' own gap takes the rest).
 */
export const SIDE_MARGIN = 0.06;
/** The sideways share of the travel (hips' frame) from which a swing is all side-step; it eases in below. */
export const SIDE_RAMP = 0.3;
/**
 * The side-step stands down where the spread its window would need (the lanes' opening, before SIDE_MARGIN),
 * times how much the way backs off across the stance's hips (SIDE_BACK0 to SIDE_BACK1 of the travel backward:
 * a strafe or a forward diagonal keeps the side-step at any need), passes SIDE_NEED_OFF, and comes back below
 * SIDE_NEED_ON: the slow ways of backing off diagonally (aiming a slower gun, crouched, crouched and aiming,
 * leaning and aiming, held up), where an uncrossed side-step crossed the legs further than the gait before
 * gait-2, whose gait it then is (lanes, foot yaw and back switch: the legs cross as they did). Only once the
 * need has stood past the band for SIDE_SWITCH_HOLD (an ADS, a reload's drop of it or a crouch shorter than
 * that changes nothing), and then over SIDE_SWITCH_TIME, linearly: lanes, hips, feet, the step round and
 * deathHold all read that one weight (stepW). The reach guard (Locomotion.guardReach) holds at every weight.
 * (The band from the drydock replay at 60 fps: bots backing off with a slower gun aimed hover at 0.3; with
 * SIDE_NEED_OFF 0.3 they switched 1.3-1.5 times a bot-minute moving, at 0.31 0.83, and 1.16 at uneven 20-40 fps
 * frame times; a third of those a set-off's decision put right within SIDE_START_TIME. Steady, the side-step's
 * ways of going need at most 0.21, the stood-down ones at least 0.30: aiming leaning out backing off needs 0.304
 * and warden aimed 0.311, inside the band, so going into them from a walk the side-step stays on.)
 */
export const SIDE_NEED_ON = 0.26;
export const SIDE_NEED_OFF = 0.31;
/** The backward share of the travel across the stance's hips from which the switch reads the need (eased to SIDE_BACK1). */
export const SIDE_BACK0 = 0.15;
export const SIDE_BACK1 = 0.3;
export const SIDE_SWITCH_HOLD = 1.5;
export const SIDE_SWITCH_TIME = 0.4;
/** For this long after setting off from standing (or a reset), the side-step follows the band without the hold. */
export const SIDE_START_TIME = 0.6;
/**
 * From SIDE_SHAPE_NEED0 to SIDE_SHAPE_NEED1 of need the side-step's swing window widens to the whole swing: a
 * side-step that has not yet stood down (SIDE_SWITCH_HOLD) moves its feet across over the whole swing, not in
 * a snap of its first part (crouched backing off diagonally the thigh turned 38 degrees a 30 fps frame).
 */
export const SIDE_SHAPE_NEED0 = 0.17;
export const SIDE_SHAPE_NEED1 = 0.35;
/** How long a speed below the stance's must last before the side-step reads it (s): longer than a reversal's. */
export const SIDE_SLOW_HOLD = 0.25;
/** Rate (1/s) at which the lanes open and close for it, the side-step weighs in, and the feet take the back style. */
export const SPREAD_RATE = 8;
export const BACK_RATE = 8;
/** A swinging foot's ankle never comes nearer the other's than this, across the hips (Locomotion.keepApart). */
export const FOOT_GAP = 0.04;
/**
 * The fastest a swinging foot takes up its step round the other foot (m/s): slower than a stride moves a foot,
 * so the step round never makes a leg joint the fastest-moving thing in a frame (at 8 m/s it was: 12 m/s).
 */
export const STEP_ROUND_RATE = 2;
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
    /**
     * gait-2: the side-step shape of this swing, taken at its lift-off (footwork.js cycleFoot): > 0 the lead
     * foot (its sideways move early in the swing), < 0 the trail foot (late), by how much (0 = none).
     */
    role: 0,
    /** gait-2: the side-step window this swing lifted off with (Locomotion.window), to the end. */
    win: 0.42,
    /**
     * gait-2: how far this swinging foot steps round the other one (Locomotion.keepApart), along the hips'
     * sideways axis (metres), and that offset in model space (it lands with it).
     */
    avoid: 0,
    avx: 0,
    avz: 0,
    /**
     * gait-2 reach guard (Locomotion.guardReach): this swing's target (model space) with the foot's yaw and its
     * pitch at the strike and at the toe-off, the same for the gait before gait-2 (m*), the shift the guard
     * asks for its landing (gTx, gTz) and the one the swing has taken (gx, gz; it lands with it).
     */
    tgtX: 0,
    tgtZ: 0,
    yawT: 0,
    strikeT: 0,
    offT: 0,
    mtX: 0,
    mtZ: 0,
    myaw: 0,
    mstrike: 0,
    moff: 0,
    gx: 0,
    gz: 0,
    gTx: 0,
    gTz: 0,
    /**
     * gait-2: the gait before gait-2's most leg for this foot's stance (squared, Locomotion.mainNeed); this
     * planted foot let go before its lift-off (Locomotion.overReach), and its stance pitch for that check.
     */
    needM: 0,
    released: false,
    relP: 0,
    /** gait-2: the side-step weight (Locomotion.stepW) this foot landed with. */
    landW: 1,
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
