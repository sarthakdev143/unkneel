// Lower body: pelvis motion and both legs.
//
// Feet are tracked as contact points in the soldier's own frame. A planted
// foot is moved against the root's own displacement and turn since the last
// frame, so it is fixed in the world: it cannot slide, whatever the speed or
// direction does (a start, a stop, a reversal). Only a jump of the root that
// its velocity cannot explain (a frame-time cap, a correction) carries the feet
// by the velocity instead, so they come along rather than stretch behind.
// While running, a gait phase that advances with DISTANCE decides when a foot
// lifts and lands (stride and duty factor follow the ground speed); the swing
// is a Hermite arc whose end velocities equal the ground speed, which gives the
// follow-through behind the body and the paw-back before the strike. Standing,
// feet stay where they are until they are too far from their mark (turning on
// the spot, the end of a run) and then step back one at a time.

import * as THREE from 'three';
import { MOVE } from '../../../../shared/constants.js';
import { B, FOOT } from './rig.js';
import {
  GAIT_ON,
  GAIT_OFF,
  STANCE_LEN,
  STANCE_LEN_CROUCH,
  LEG_REACH,
  HOME,
  KNEEL,
  SIDE_WINDOW,
  SIDE_MARGIN,
  SIDE_RAMP,
  SIDE_NEED_ON,
  SIDE_NEED_OFF,
  SIDE_BACK0,
  SIDE_BACK1,
  SIDE_SWITCH_HOLD,
  SIDE_SWITCH_TIME,
  SIDE_START_TIME,
  SIDE_SHAPE_NEED0,
  SIDE_SHAPE_NEED1,
  SIDE_SLOW_HOLD,
  SPREAD_RATE,
  BACK_RATE,
  FOOT_GAP,
  STEP_ROUND_RATE,
  makeFoot,
  strideFor,
} from './gait.js';
import { startGait, stopGait, touchDown, cycleFoot, idleFoot } from './footwork.js';
import { solveLimb, ikResult, ANG, quatYXZ, BLEND, slerpBy, lerpBy, lerp, smooth, decay, SPRING_STEP } from './pose.js';
import { leanAmount } from '../../../../shared/pose.js';

const TAU = Math.PI * 2;
/**
 * Peek & fire: the pelvis shifts this far toward a full lean (the feet stay planted); the spine does
 * the rest (upperBody). The bigger the hips' share, the less the spine bends for the same reach and the
 * less the drawn head drops: at 0.2 it drops about the sim's LEAN_DROP (4 cm), so the drawn head
 * stays on its hit zone. (A neck counter-roll cannot do this: a bent chain drops more than a straight
 * one for the same reach; measured, it made the drop worse.)
 */
export const LEAN_HIP_SHIFT = 0.2;
/** RISE: the forward lean of the hips on the knee when downed (S.down): the torso upright, the sidearm aimed. */
export const DOWN_LEAN = 0.04;
/**
 * RISE: the hips sit this much higher on the knee when downed: upright, the kneeling knee would
 * otherwise rest 3.5 cm lower than a crouch's, and a finish from it would dip it into the floor
 * through the death blend (the corpse-knee tests).
 */
export const DOWN_HIP_LIFT = 0.035;
/**
 * On a frame the animator capped at 0.1 s (a hitch), a planted foot stays where it is in the world
 * while the root moves at most this much further than its velocity takes it in the frame (metres).
 * Beyond it the feet are carried by the velocity, as if the root's jump had not happened, and step back
 * under the body.
 */
export const CARRY_SLACK = 0.1;
/**
 * On any other frame the root may run this much further ahead of its velocity (metres) with the feet
 * still fixed in the world: the interpolation catching up after a snapshot stall (game/interp.js bleeds
 * its starved guess's offset away over 80 ms, about 0.4 m in a 30 fps frame at a sprint). Beyond it
 * (a teleport the interpolation does not blend) the velocity carries them.
 */
export const CATCH_UP_SLACK = 0.3;
/**
 * The most a catch-up adds to the speed the running legs cover (m/s): a stall's catch-up reads about
 * 10-14 m/s, while one 0.3 m frame at 144 fps would read +43 m/s and spin the cycle.
 */
export const CATCH_UP_CADENCE_MAX = 15;
/**
 * Rate (1/s) at which a foot lets go of the height and pitch a start or stop of the gait would have
 * jumped (settleFeet): the swing startGait lifts a foot into, the step stopGait puts a swinging foot
 * down with, each from a pose of its own.
 */
export const SETTLE_RATE = 14;
/** The furthest the hips turn toward the travel (radians): a strafe takes all of it. */
export const HIP_YAW_MAX = 0.85;
/**
 * The share of the travel's angle the hips turn by: its angle to the aim up to the side, past the side its
 * angle to straight back (gait-2: one continuous map, no forward/backward switch).
 */
export const HIP_SHARE = 0.55;
/** Ball of the foot to the ankle, in the foot's frame (module constants: never boxed when passed on). */
const ANKLE_UP = FOOT.ankle;
const BALL_AHEAD = FOOT.ball;
/** The thigh joints' half-spacing (rig.js HIP_X), and how far below the pelvis' height they are. */
const HIP_X = 0.095;
const HIP_DOWN = 0.05;
/** How much more a planted leg may need (squared metres, about 3 mm of reach) before it lets go (overReach). */
const OVER_REACH = 0.005;
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _w2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
/** Foot attitudes of the slide: the trailing foot turned out, the leading foot toes-up. */
const Q_SLIDE_R = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1, -0.5, 0, 'YXZ'));
const Q_SLIDE_L = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, 0.12, 0, 'YXZ'));

export class Locomotion {
  constructor() {
    this.feet = [makeFoot(0), makeFoot(1)];
    this.phase = 0;
    this.gait = false;
    this.back = false;
    this.gaitYaw = 0;
    this.hipYaw = 0;
    /** gait-2: cos and sin of hipYaw; the travel across the hips (+ to their right), along them (+ ahead), and its size across. */
    this.hipCos = 1;
    this.hipSin = 0;
    this.lat = 0;
    this.fwd = 1;
    this.sideShare = 0;
    /** 0..1: the feet's back style (a backward travel in the hips' frame); 0..1: how much of a swing is a side-step. */
    this.backW = 0;
    this.sideW = 0;
    /** The side-step's window (share of a swing) and how far its lanes are opened (metres). */
    this.window = SIDE_WINDOW;
    this.spread = 0;
    /** The spread the side-step would need this way at the stance's speed (or the speed now, held up; metres): what sideOn reads. */
    this.need = 0;
    /** This frame's time, for facing(); the pelvis across the soldier last frame (sway and lean). */
    this.fdt = 0;
    this.pelvisX = 0;
    /** The duty factor at the flags' speed (cruiseDuty). */
    this.dutyC = 0.5;
    /**
     * How long the speed now has needed more spread than SIDE_NEED_OFF and the stance's speed (s); whether the
     * side-step is wanted, and how long the need has stood past the band against that (s); `fresh`: decide at
     * once on the next frame (after reset()).
     */
    this.slowFor = 0;
    this.sideOn = true;
    this.holdFor = 0;
    this.fresh = true;
    /**
     * How long the gait has been off (s): standing still SIDE_SWITCH_HOLD, the side-step decides at once again;
     * and how long since it set off from that (SIDE_START_TIME).
     */
    this.stillFor = 0;
    this.startFor = 0;
    /**
     * 0..1, eased to sideOn: how much of the gait is gait-2's (the side-step, its hip map and lanes); 0 is the
     * gait before it, whose direction (gaitYawOld, with its forward/backward switch backOld), lanes (laneCos,
     * laneSin) and back style it switches back to. backAll: the back style the feet take.
     */
    this.stepW = 1;
    this.gaitYawOld = 0;
    this.hipYawOld = 0;
    this.backOld = false;
    this.backAll = 0;
    this.laneCos = 1;
    this.laneSin = 0;
    this.tx = 0;
    this.tz = -1;
    this.stride = 1;
    this.duty = 0.5;
    /** Footfalls since reset: the manager turns them into FOOTSTEP events. */
    this.plants = 0;
    this.lastPlant = 0;
    this.kneel = 0;
    this.grounded = true;
    this.bob = 0;
    this.lean = 0;
    this.roll = 0;
    this.twist = 0;
    this.sway = 0;
    this.height = 0.95;
    this.hipZ = 0.045;
    this.landDip = 0;
    this.landVel = 0;
    this.idleStepCool = 0;
    this.reachDrop = 0;
    this.dt = 0;
    /** Advance of the gait phase this frame. */
    this.dphase = 0;
    /** After reset(): the first frame takes its pose at once instead of easing into it. */
    this.snap = true;
    /** 0..1: the rear foot is behind the hips, so the body may come down onto that knee. */
    this.kneelDown = 0;
    /** (loco) reads loco.probeX / probeZ and writes loco.ground; set by the animator. */
    this.probe = null;
    this.probeX = 0;
    this.probeZ = 0;
    this.ground = 0;
    this.markYaw = 0;
    /** 0..1: how much the legs are in the running cycle (drives upper-body bob). */
    this.run = 0;
    /** The root (world x, z) at the last update, and whether there was one since reset(). */
    this.rootX = 0;
    this.rootZ = 0;
    this.hasRoot = false;
    /** This frame: planted feet follow the root's displacement (else its velocity), and that displacement in the new frame. */
    this.exact = false;
    this.carryX = 0;
    this.carryZ = 0;
    /** This frame: how much further the root moved than its velocity explains (metres; 0 unless exact). */
    this.excess = 0;
    /** This frame: the speed the legs cover (m/s): the smoothed velocity's, plus `excess` over the frame. */
    this.gaitSpeed = 0;
    /** The gait started or stopped this frame (footwork.js): settleFeet takes up what the feet would jump. */
    this.shifted = false;
  }

  /** @param {boolean} [kneeling] start down on one knee (a soldier that appears crouched and still) */
  reset(kneeling) {
    const marks = kneeling ? KNEEL : HOME;
    for (const f of this.feet) {
      f.planted = true;
      f.timed = false;
      f.pos.set(marks[f.index].x, 0, marks[f.index].z);
      f.yaw = marks[f.index].yaw;
      f.pitch = 0;
      f.gy = 0;
      f.groundY = NaN;
      f.ball.copy(f.pos);
      f.lift = 0;
      f.tilt = 0;
      f.free = 0;
      f.w = 0;
      f.k = 0;
      f.s0 = 0;
      f.short = false;
      f.role = 0;
      f.avoid = 0;
      f.avx = 0;
      f.avz = 0;
      f.holdY = 0;
      f.holdP = 0;
      f.lastY = NaN;
      // gait-2: the swing's window, the reach guard's targets and shifts, the release (a healed pose starts
      // over from these: a NaN in one stayed in the guard and broke the next frames' pose again).
      f.win = SIDE_WINDOW;
      f.gx = 0;
      f.gz = 0;
      f.gTx = 0;
      f.gTz = 0;
      f.needM = 0;
      f.released = false;
      f.relP = 0;
      f.landW = 1;
    }
    this.snap = true;
    this.pelvisX = 0;
    this.fdt = 0;
    this.dutyC = 0.5;
    this.phase = 0;
    this.gait = false;
    this.back = false;
    this.gaitYaw = 0;
    this.hipYaw = 0;
    this.hipCos = 1;
    this.hipSin = 0;
    this.lat = 0;
    this.fwd = 1;
    this.sideShare = 0;
    this.backW = 0;
    this.sideW = 0;
    this.window = SIDE_WINDOW;
    this.spread = 0;
    this.need = 0;
    this.slowFor = 0;
    this.sideOn = true;
    this.holdFor = 0;
    this.fresh = true;
    this.stillFor = 0;
    this.startFor = 0;
    this.stepW = 1;
    this.gaitYawOld = 0;
    this.hipYawOld = 0;
    this.backOld = false;
    this.backAll = 0;
    this.laneCos = 1;
    this.laneSin = 0;
    this.kneel = kneeling ? 1 : 0;
    this.kneelDown = this.kneel;
    this.grounded = true;
    this.height = kneeling ? 0.375 : 0.95;
    this.hipZ = kneeling ? 0.13 : 0.045;
    this.landDip = 0;
    this.landVel = 0;
    this.run = 0;
    this.lean = kneeling ? 0.2 : 0.12;
    this.reachDrop = 0;
    this.idleStepCool = 0;
    this.hasRoot = false;
  }

  /** A landing compresses the legs by `speed` (m/s of vertical speed at touchdown). */
  land(speed) {
    this.landVel -= Math.min(2.2, 0.35 + speed * 0.16);
  }

  /**
   * Height of the ground at the model-space spot (this.probeX, this.probeZ) relative to the
   * soldier's origin, into `this.ground` (0 without a world).
   */
  groundAt() {
    this.ground = 0;
    if (this.probe) this.probe(this);
  }

  /** Where foot `f` wants to stand when not in a stride. */
  mark(f, out) {
    const k = this.kneel;
    const h = HOME[f.index];
    const n = KNEEL[f.index];
    out.x = lerp(h.x, n.x, k);
    out.y = 0;
    out.z = lerp(h.z, n.z, k);
    this.markYaw = lerp(h.yaw, n.yaw, k);
  }

  /**
   * @param {number} dt
   * @param {any} S animator state (mvx, mvz, speed, dyaw, crouch, sprint, slide, sliding, air, airborne, vy, time)
   * @param {import('./pose.js').Pose} pose pelvis is written, legs are solved
   */
  update(dt, S, pose) {
    // Four short steps rather than one long function: each stays small enough for
    // the optimiser to inline its helpers, so no intermediate float is boxed.
    this.rootStep(dt, S);
    this.updateGait(dt, S);
    this.updateFeet(dt, S);
    this.updatePelvis(dt, S, pose);
    this.updateLegs(dt, pose);
    this.snap = false;
  }

  /**
   * How the root moved since the last update, for carry(): its displacement in the new frame, or
   * (the first frame after reset(), or a jump its velocity cannot explain) none, and the velocity
   * carries the feet. Remembered every frame, in the air too. `S.capped`: the animator cut this
   * frame's time to 0.1 s (a hitch), which holds the root to CARRY_SLACK; else CATCH_UP_SLACK.
   */
  rootStep(dt, S) {
    const wx = this.rootX - S.x;
    const wz = this.rootZ - S.z;
    this.rootX = S.x;
    this.rootZ = S.z;
    const had = this.hasRoot;
    this.hasRoot = true;
    const moved = Math.sqrt(wx * wx + wz * wz);
    const expected = Math.sqrt(S.vx * S.vx + S.vz * S.vz) * dt;
    this.exact = had && moved <= expected * 1.5 + (S.capped ? CARRY_SLACK : CATCH_UP_SLACK);
    // The legs cover the rest of the step too (updateGait).
    this.excess = this.exact && moved > expected ? moved - expected : 0;
    if (!this.exact) return;
    // The old root, seen from the new one: in the new frame (x right, z back).
    const c = Math.cos(S.yaw);
    const s = Math.sin(S.yaw);
    this.carryX = wx * c - wz * s;
    this.carryZ = wx * s + wz * c;
  }

  /** Stride, duty factor and the lower body's facing for the current velocity. */
  updateGait(dt, S) {
    // Whether the legs run, the kneel and the hips' turn read the velocity alone (a root nudged a
    // centimetre while standing must not start the gait).
    const speed = S.speed;
    // Running, the legs cover what the root travels: its velocity, plus what it moved beyond that this
    // frame (rootStep: the interpolation catching up after a stall, at most CATCH_UP_CADENCE_MAX), so the
    // stride, the stance and the cycle keep up with the body and a planted foot is never left behind it.
    const catchUp = this.gait && dt > 0 ? Math.min(this.excess / dt, CATCH_UP_CADENCE_MAX) : 0;
    this.gaitSpeed = speed + catchUp;
    // Leaving the ground is taken up at once (the feet ease out of their pose); coming back waits for the blend.
    const grounded = S.air < (S.airborne ? 0.15 : 0.5) && S.slide < (S.sliding ? 0.15 : 0.5);
    const stride = strideFor(this.gaitSpeed, S.crouch, S.sprint);
    this.stride = stride;
    this.duty = Math.min(0.65, lerp(STANCE_LEN, STANCE_LEN_CROUCH, S.crouch) / (2 * stride));
    // (The direction is the velocity's: the catch-up goes the way the body was already going.)
    if (S.speed > 0.08) {
      const tx = S.mvx / S.speed;
      const tz = S.mvz / S.speed;
      // A reversal the velocity crossed in one frame (it never read slow enough to stop the gait): the
      // cycle stops here and starts again the new way, rather than every swing target jumping across.
      if (this.gait && tx * this.tx + tz * this.tz < 0) stopGait(this);
      this.tx = tx;
      this.tz = tz;
    }
    // (dt passed through a field, the speed read off S: a call taking floats would box them every frame.)
    this.fdt = dt;
    this.facing(S);
    // RISE: downed (S.down) is the kneel whatever is left of the speed, and it comes down quicker.
    const kneelTarget = Math.max(S.crouch * (1 - smooth((speed - 0.25) / 0.5)), S.down) * (grounded ? 1 : 0);
    this.kneel = lerp(kneelTarget, this.kneel, decay(S.down > 0.5 ? 14 : 9, dt));
    this.run = lerp(this.gait ? 1 : 0, this.run, decay(10, dt));
    if (grounded && !this.grounded) touchDown(this);
    this.grounded = grounded;
    if (grounded) {
      if (!this.gait && speed > GAIT_ON) startGait(this);
      else if (this.gait && speed < GAIT_OFF) stopGait(this);
    } else if (this.gait) this.gait = false;
  }

  /**
   * gait-2: the hips' turn, and the travel in their frame. The gait's direction (gaitYaw, the first of two
   * filters) is the travel's angle to the aim up to the side and past it the angle to straight back, so it
   * is one continuous map of where the body goes: a back-diagonal turns the hips toward its own side as a
   * forward one does, a straight backpedal squares them, and nothing flips between the two (the old
   * forward/backward switch sat on the bots' strafe-and-back-off heading and swung the hips 90 degrees).
   * Then the side-step for that travel: its window in the swing and the lanes' spread (footwork.js cycleFoot).
   */
  facing(S) {
    const dt = this.fdt;
    const speed = S.speed;
    const moveW = smooth((speed - 0.3) / 0.9);
    // The gait before gait-2 (stepW 0): toward the travel, or away from it backing up.
    const ahead = -this.tz;
    if (!this.backOld && ahead < -0.42) this.backOld = true;
    else if (this.backOld && ahead > -0.26) this.backOld = false;
    const gx = this.backOld ? -this.tx : this.tx;
    const gz = this.backOld ? -this.tz : this.tz;
    this.gaitYawOld = lerp(Math.atan2(-gx, -gz) * moveW * (1 - S.slide), this.gaitYawOld, decay(12, dt));
    // (Math.abs: a straight backpedal's tx can be -0, and atan2(-0, -1) is -pi.)
    const a = Math.atan2(Math.abs(this.tx), -this.tz);
    const turn = a <= Math.PI / 2 ? a : Math.PI - a;
    const gaitTarget = (this.tx > 0 ? -turn : turn) * moveW * (1 - S.slide);
    this.gaitYaw = lerp(gaitTarget, this.gaitYaw, decay(12, dt));
    const w = this.stepW;
    const g = this.gaitYawOld + (this.gaitYaw - this.gaitYawOld) * w;
    this.hipYaw = lerp(Math.max(-HIP_YAW_MAX, Math.min(HIP_YAW_MAX, g * HIP_SHARE)), this.hipYaw, decay(10, dt));
    // (The gait before gait-2's own hips, as they would be drawn: the reach guard's reference.)
    this.hipYawOld = lerp(Math.max(-HIP_YAW_MAX, Math.min(HIP_YAW_MAX, this.gaitYawOld * HIP_SHARE)), this.hipYawOld, decay(10, dt));
    const c = Math.cos(this.hipYaw);
    const s = Math.sin(this.hipYaw);
    this.hipCos = c;
    this.hipSin = s;
    // The travel across the hips (+ to their right) and along them (+ ahead).
    const lat = this.tx * c - this.tz * s;
    const fwd = -this.tx * s - this.tz * c;
    this.lat = lat;
    this.fwd = fwd;
    const side = lat < 0 ? -lat : lat;
    this.sideShare = side;
    this.backW = lerp(smooth((-fwd - 0.3) / 0.5), this.backW, decay(BACK_RATE, dt));
    this.backAll = (this.backOld ? 1 : 0) + (this.backW - (this.backOld ? 1 : 0)) * w;
    // (Diagnostics read the back style as a flag: tools/pose-sanity.mjs.)
    this.back = this.backAll > 0.5;
    // The lanes: across the old gait's direction, turned to the hips' by stepW.
    const laneYaw = this.gaitYawOld + (this.hipYaw - this.gaitYawOld) * w;
    this.laneCos = Math.cos(laneYaw);
    this.laneSin = Math.sin(laneYaw);
    // The lead foot's sideways move has to be over before the trail foot lands, and the trail's cannot start
    // before the lead lifts: the flight between them, as a share of a swing (none with double support).
    const d = this.duty;
    const flight = d < 0.5 ? (0.5 - d) / (1 - d) : 0;
    // (Math.max/min, not a ternary: a ternary between a float and an imported constant boxes the float.)
    const win = Math.max(flight, SIDE_WINDOW);
    this.window = win;
    // What of the sideways stance travel that window cannot take, the lanes open by: the share of the lead's
    // move left at the trail's touchdown, or with double support the stride across the hips.
    const across = lerp(STANCE_LEN, STANCE_LEN_CROUCH, S.crouch) * side;
    const t = flight / win;
    const need = d < 0.5 ? across * (1 - t * t * (3 - 2 * t)) : (across * 0.5) / d;
    // Whether the side-step is on (SIDE_NEED_ON, SIDE_NEED_OFF): by the need of this way of going at full speed
    // (S.cruise, the sim's target speed for the flags, the gun and a lean, less going back or sideways) across
    // the hips it settles to, not the need now, which a start, a stop or a reversal passes through slow speeds
    // and square hips to reach. (Not across the blend's hips: the need must not depend on the switch.)
    const hipCruise = Math.max(-HIP_YAW_MAX, Math.min(HIP_YAW_MAX, (this.tx > 0 ? -turn : turn) * (1 - S.slide) * HIP_SHARE));
    const latCruise = this.tx * Math.cos(hipCruise) - this.tz * Math.sin(hipCruise);
    // (How far that way goes backward across those hips: only a backing-off side-step stands down.)
    const fwdCruise = -this.tx * Math.sin(hipCruise) - this.tz * Math.cos(hipCruise);
    const backing = smooth((-fwdCruise - SIDE_BACK0) / (SIDE_BACK1 - SIDE_BACK0));
    const acrossC = lerp(STANCE_LEN, STANCE_LEN_CROUCH, S.crouch) * (latCruise < 0 ? -latCruise : latCruise);
    this.cruiseDuty(S);
    const dc = this.dutyC;
    const fc = dc < 0.5 ? (0.5 - dc) / (1 - dc) : 0;
    const tc = fc > SIDE_WINDOW ? 1 : fc / SIDE_WINDOW;
    const needC = dc < 0.5 ? acrossC * (1 - tc * tc * (3 - 2 * tc)) : (acrossC * 0.5) / dc;
    // And by the need at the speed now, once it has needed more for SIDE_SLOW_HOLD (held up by a wall or a
    // body, or a slow gait the flags do not tell): a reversal or a start is through its slow speeds before that.
    const needR = d < 0.5 ? acrossC * (1 - t * t * (3 - 2 * t)) : (acrossC * 0.5) / d;
    this.slowFor = this.gait && needR > SIDE_NEED_OFF && needR > needC ? this.slowFor + dt : 0;
    const needE = this.slowFor > SIDE_SLOW_HOLD ? needR : needC;
    // The switch reads the need of a side-step that backs off (a strafe or a forward diagonal keeps it at any
    // need: measured at a full side-step, only the slow guns aimed backing off diagonally fail).
    this.need = needE * backing;
    this.stillFor = this.gait ? 0 : this.stillFor + dt;
    if (this.stillFor > SIDE_SWITCH_HOLD) this.fresh = true;
    if (this.fresh) {
      // Just reset, or standing still a while: on the first frame of a gait (this one, when the speed starts it
      // after this: updateGait), what this way of going wants, at once (the feet are standing, nothing is in a
      // swing). Standing, nothing is decided: the weight stays as the last way of going left it (a need read
      // off a soldier standing is no way of going).
      if (this.gait || speed > GAIT_ON) {
        this.fresh = false;
        this.startFor = 0;
        this.sideOn = this.need < (SIDE_NEED_ON + SIDE_NEED_OFF) * 0.5;
        this.stepW = this.sideOn ? 1 : 0;
        this.holdFor = 0;
      }
    } else {
      // Setting off, the stance taken with it (an ADS raised as the soldier moves off) is the way of going, not
      // an edge: for SIDE_START_TIME the band is followed without the hold (the ramp still eases it).
      this.startFor += dt;
      const hold = this.startFor < SIDE_START_TIME ? 0 : SIDE_SWITCH_HOLD;
      this.holdFor = (this.sideOn ? this.need > SIDE_NEED_OFF : this.need < SIDE_NEED_ON) ? this.holdFor + dt : 0;
      if (this.holdFor > hold) {
        this.sideOn = !this.sideOn;
        this.holdFor = 0;
      }
      const most = dt / SIDE_SWITCH_TIME;
      const to = this.sideOn ? 1 : 0;
      const by = to - this.stepW;
      this.stepW += by > most ? most : by < -most ? -most : by;
    }
    this.window = win + (1 - win) * smooth((needE - SIDE_SHAPE_NEED0) / (SIDE_SHAPE_NEED1 - SIDE_SHAPE_NEED0));
    this.sideW = smooth(side / SIDE_RAMP) * this.stepW;
    // (Opened no further than for SIDE_SHAPE_NEED0: past it the swing window widens instead, and a slow
    // side-step never throws its lanes wide.)
    const open = Math.min(need, SIDE_SHAPE_NEED0) - SIDE_MARGIN;
    const spread = open > 0 ? open * this.sideW : 0;
    this.spread = lerp(spread, this.spread, decay(SPREAD_RATE, dt));
  }

  /** Which feet are down, and where every foot is this frame. */
  updateFeet(dt, S) {
    this.dt = dt;
    if (!this.grounded) {
      this.feet[0].lastY = NaN;
      this.feet[1].lastY = NaN;
      this.shifted = false;
      return;
    }
    const fl = this.feet[0];
    const fr = this.feet[1];
    this.carry(fl, dt, S);
    this.carry(fr, dt, S);
    if (this.gait) {
      this.dphase = (this.gaitSpeed * dt) / (2 * this.stride);
      this.phase = (this.phase + this.dphase) % 1;
      fl.u = this.phase;
      fr.u = (this.phase + 0.5) % 1;
      cycleFoot(this, fl, S);
      cycleFoot(this, fr, S);
    } else {
      this.idleStepCool -= dt;
      idleFoot(this, fl, fr, dt, S);
      idleFoot(this, fr, fl, dt, S);
    }
    this.keepApart(fl, fr, S);
    this.settleFeet(fl, dt);
    this.settleFeet(fr, dt);
    this.shifted = false;
  }

  /**
   * gait-2's reach guard: a swinging foot lands where its stance never needs more leg than the gait before
   * gait-2 needs for the same way of going. Its planned stance (where it lands, with its step-round offset,
   * and where the stride carries it to by its lift-off: the stance length back along the travel), each end
   * as the ankle (above and behind the ball by the foot's yaw and its pitch at the strike and the toe-off),
   * must need no more leg than main's (its lanes and feet on its own direction, its hips' turn) from this
   * foot's own hip (updateLegs drops the pelvis the moment a planted ankle is beyond LEG_REACH of its hip).
   * Shifted as little as it takes (onto the lens both ends allow): footwork.js cycleFoot aims the swing at the
   * shifted landing (gx, gz), its sideways move included. It holds at any frame time, where the step round's
   * offset at the touchdown frame is wherever its easing has got to (30 fps landed 15 cm out and dropped the
   * pelvis 11 cm).
   * @param {ReturnType<import('./gait.js').makeFoot>} f
   */
  /**
   * The duty factor at the flags' speed for this way of going (into dutyC; facing reads it).
   * (strideFor written out: facing and this are too long for every helper to be inlined, and a call that is
   * not inlined boxes its float arguments and its result, heap numbers every frame.)
   * @param {object} S
   */
  cruiseDuty(S) {
    const v = (S.cruise > 0 ? S.cruise : S.speed) * (this.tz > 0.3 ? MOVE.BACK_MULT : this.tx * this.tx > 0.8 ? MOVE.STRAFE_MULT : 1);
    const walk = Math.min(0.45 + 0.239 * v, MOVE.STRIDE_WALK);
    const run = Math.min(0.45 + 0.232 * v, MOVE.STRIDE_SPRINT);
    const low = Math.min(0.3 + 0.135 * v, MOVE.STRIDE_CROUCH / 2);
    const up = walk + (run - walk) * S.sprint;
    const stride = up + (low - up) * S.crouch;
    this.dutyC = Math.min(0.65, (STANCE_LEN + (STANCE_LEN_CROUCH - STANCE_LEN) * S.crouch) / (2 * stride));
  }

  /**
   * The gait before gait-2's most leg for this foot's stance (squared, into f.needM): its landing and its
   * lift-off ankle from its hip (guardReach).
   * @param {ReturnType<import('./gait.js').makeFoot>} f
   */
  mainNeed(f) {
    const S = this.duty * 2 * this.stride;
    const H = this.height - HIP_DOWN;
    const hm = this.hipYawOld;
    const hmx = Math.cos(hm) * f.side * HIP_X + this.pelvisX;
    const hmz = -Math.sin(hm) * f.side * HIP_X + this.hipZ;
    const sym = Math.sin(f.myaw);
    const cym = Math.cos(f.myaw);
    let sp = Math.sin(f.mstrike);
    let cp = Math.cos(f.mstrike);
    let back = ANKLE_UP * sp + BALL_AHEAD * cp;
    let up = H - ((sp > 0 ? sp * (FOOT.ball + FOOT.heel) : -sp * (FOOT.toe - FOOT.ball)) + ANKLE_UP * cp - BALL_AHEAD * sp);
    let ax = f.mtX + back * sym - hmx;
    let az = f.mtZ + back * cym - hmz;
    let need = ax * ax + az * az + up * up;
    sp = Math.sin(-f.moff);
    cp = Math.cos(-f.moff);
    back = ANKLE_UP * sp + BALL_AHEAD * cp;
    up = H - (-sp * (FOOT.toe - FOOT.ball) + ANKLE_UP * cp - BALL_AHEAD * sp);
    ax = f.mtX - this.tx * S + back * sym - hmx;
    az = f.mtZ - this.tz * S + back * cym - hmz;
    const needB = ax * ax + az * az + up * up;
    f.needM = needB > need ? needB : need;
  }

  /**
   * The per-frame half of the reach guard: a planted foot whose leg needs more than f.needM now (its ankle
   * from its hip, at its stance pitch f.relP) is released (f.released: cycleFoot swings it from here). A
   * stance stretched after its landing (an ADS slowing the soldier), or the hips turning under it in a ramp of
   * stepW, is something no rule at the landing can see.
   * @param {ReturnType<import('./gait.js').makeFoot>} f
   */
  overReach(f) {
    // (The most it has needed since this foot came down: a stop or a slower stance shortening the old gait's
    // stride under a planted foot is no stretch of this one's.)
    const was = f.needM;
    this.mainNeed(f);
    if (was > f.needM) f.needM = was;
    const H = this.height - HIP_DOWN;
    const hy = this.hipYaw;
    const hx = Math.cos(hy) * f.side * HIP_X + this.pelvisX;
    const hz = -Math.sin(hy) * f.side * HIP_X + this.hipZ;
    const sp = Math.sin(f.relP);
    const cp = Math.cos(f.relP);
    const back = ANKLE_UP * sp + BALL_AHEAD * cp;
    const up = H - ((sp > 0 ? sp * (FOOT.ball + FOOT.heel) : -sp * (FOOT.toe - FOOT.ball)) + ANKLE_UP * cp - BALL_AHEAD * sp);
    const ax = f.pos.x + back * Math.sin(f.yaw) - hx;
    const az = f.pos.z + back * Math.cos(f.yaw) - hz;
    if (ax * ax + az * az + up * up > f.needM + OVER_REACH) f.released = true;
  }

  guardReach(f) {
    if (this.stepW === 0) {
      f.gTx = 0;
      f.gTz = 0;
      return;
    }
    // The stance's travel (a stance the speed then stretches is held by the lift-off end's limit below).
    const S = this.duty * 2 * this.stride;
    const tx = this.tx;
    const tz = this.tz;
    // The hips' height the legs reach down from (the thigh joints, on the pelvis' height before its drops).
    const H = this.height - HIP_DOWN;
    // The gait before gait-2: its hip, and the most leg its stance needs (landing, lift-off).
    const hm = this.hipYawOld;
    const hmx = Math.cos(hm) * f.side * HIP_X + this.pelvisX;
    const hmz = -Math.sin(hm) * f.side * HIP_X + this.hipZ;
    const sym = Math.sin(f.myaw);
    const cym = Math.cos(f.myaw);
    let p = f.mstrike;
    let sp = Math.sin(p);
    let cp = Math.cos(p);
    let back = ANKLE_UP * sp + BALL_AHEAD * cp;
    let up = H - ((sp > 0 ? sp * (FOOT.ball + FOOT.heel) : -sp * (FOOT.toe - FOOT.ball)) + ANKLE_UP * cp - BALL_AHEAD * sp);
    let ax = f.mtX + back * sym - hmx;
    let az = f.mtZ + back * cym - hmz;
    let need = ax * ax + az * az + up * up;
    p = -f.moff;
    sp = Math.sin(p);
    cp = Math.cos(p);
    back = ANKLE_UP * sp + BALL_AHEAD * cp;
    up = H - ((sp > 0 ? sp * (FOOT.ball + FOOT.heel) : -sp * (FOOT.toe - FOOT.ball)) + ANKLE_UP * cp - BALL_AHEAD * sp);
    ax = f.mtX - tx * S + back * sym - hmx;
    az = f.mtZ - tz * S + back * cym - hmz;
    const needB = ax * ax + az * az + up * up;
    if (needB > need) need = needB;
    // (How far behind its hip, along the travel, main's foot lifts off.)
    const behindM = ax * tx + az * tz;
    // This foot: its hip, its planned stance's two ends (ankles), and how far across the ground each may be.
    const hy = this.hipYaw;
    const hx = Math.cos(hy) * f.side * HIP_X + this.pelvisX;
    const hz = -Math.sin(hy) * f.side * HIP_X + this.hipZ;
    const sy = Math.sin(f.yawT);
    const cy = Math.cos(f.yawT);
    p = f.strikeT;
    sp = Math.sin(p);
    cp = Math.cos(p);
    const backA = ANKLE_UP * sp + BALL_AHEAD * cp;
    const upA = H - ((sp > 0 ? sp * (FOOT.ball + FOOT.heel) : -sp * (FOOT.toe - FOOT.ball)) + ANKLE_UP * cp - BALL_AHEAD * sp);
    p = -f.offT;
    sp = Math.sin(p);
    cp = Math.cos(p);
    const backB = ANKLE_UP * sp + BALL_AHEAD * cp;
    const upB = H - ((sp > 0 ? sp * (FOOT.ball + FOOT.heel) : -sp * (FOOT.toe - FOOT.ball)) + ANKLE_UP * cp - BALL_AHEAD * sp);
    const ra2 = need - upA * upA;
    const rb2 = need - upB * upB;
    const RA = ra2 > 1e-6 ? Math.sqrt(ra2) : 1e-3;
    const RB = rb2 > 1e-6 ? Math.sqrt(rb2) : 1e-3;
    const px = f.tgtX + f.avx;
    const pz = f.tgtZ + f.avz;
    // The hip at the lift-off: the hips' turn for the weight the ramp will have got to by then (stepW moves at
    // 1 / SIDE_SWITCH_TIME toward sideOn, and the other way once a pending flip comes, SIDE_SWITCH_HOLD after the
    // need passed the band; a stance lasts duty of a cycle).
    const cycle = this.gaitSpeed > 0.1 ? (2 * this.stride) / this.gaitSpeed : 1;
    let left = this.duty * cycle;
    let wEnd = this.stepW;
    let rising = this.sideOn;
    if (this.holdFor > 0) {
      const toFlip = Math.max(SIDE_SWITCH_HOLD - this.holdFor, 0);
      const before = toFlip < left ? toFlip : left;
      wEnd += ((rising ? 1 : -1) * before) / SIDE_SWITCH_TIME;
      left -= before;
      if (left > 0) rising = !rising;
    }
    wEnd += ((rising ? 1 : -1) * left) / SIDE_SWITCH_TIME;
    wEnd = wEnd > 1 ? 1 : wEnd < 0 ? 0 : wEnd;
    const gEnd = this.gaitYawOld + (this.gaitYaw - this.gaitYawOld) * wEnd;
    const hyEnd = Math.max(-HIP_YAW_MAX, Math.min(HIP_YAW_MAX, gEnd * HIP_SHARE));
    const dhx = Math.cos(hyEnd) * f.side * HIP_X - (hx - 0);
    const dhz = -Math.sin(hyEnd) * f.side * HIP_X + this.hipZ - hz;
    // Landing ankle A and lift-off ankle B, from the hip now; the segment's centre c and half-vector v: A = c + v,
    // B = c - v, so c must be within RA of c1 = -v and within RB of c2 = v + (the lift-off hip - the hip now).
    const Ax = px + backA * sy - hx;
    const Az = pz + backA * cy - hz;
    const Bx = px - tx * S + backB * sy - hx;
    const Bz = pz - tz * S + backB * cy - hz;
    const cx = (Ax + Bx) * 0.5;
    const cz = (Az + Bz) * 0.5;
    const vx = (Ax - Bx) * 0.5;
    const vz = (Az - Bz) * 0.5;
    // (The lift-off end against whichever hip, now or at the lift-off, it is further from: the hips turn
    // through the stance.)
    const bNow = (cx - vx) * (cx - vx) + (cz - vz) * (cz - vz);
    const bEnd = (cx - vx - dhx) * (cx - vx - dhx) + (cz - vz - dhz) * (cz - vz - dhz);
    const c1x = -vx;
    const c1z = -vz;
    const c2x = bEnd > bNow ? vx + dhx : vx;
    const c2z = bEnd > bNow ? vz + dhz : vz;
    let nx = cx;
    let nz = cz;
    const dA = (cx - c1x) * (cx - c1x) + (cz - c1z) * (cz - c1z);
    const dB = (cx - c2x) * (cx - c2x) + (cz - c2z) * (cz - c2z);
    if (dA > RA * RA + 1e-9 || dB > RB * RB + 1e-9) {
      // The nearest centre both ends allow: onto one circle if that keeps the other end in, else where the
      // circles meet (the nearer point), else (no centre keeps both) the point between them over each alike.
      let found = false;
      if (dA > RA * RA) {
        const l = Math.sqrt(dA);
        const qx = c1x + ((cx - c1x) * RA) / l;
        const qz = c1z + ((cz - c1z) * RA) / l;
        if ((qx - c2x) * (qx - c2x) + (qz - c2z) * (qz - c2z) <= RB * RB + 1e-9) {
          nx = qx;
          nz = qz;
          found = true;
        }
      }
      if (!found && dB > RB * RB) {
        const l = Math.sqrt(dB);
        const qx = c2x + ((cx - c2x) * RB) / l;
        const qz = c2z + ((cz - c2z) * RB) / l;
        if ((qx - c1x) * (qx - c1x) + (qz - c1z) * (qz - c1z) <= RA * RA + 1e-9) {
          nx = qx;
          nz = qz;
          found = true;
        }
      }
      if (!found) {
        const ex = c2x - c1x;
        const ez = c2z - c1z;
        const d = Math.sqrt(ex * ex + ez * ez);
        if (d > 1e-9) {
          const ux = ex / d;
          const uz = ez / d;
          if (d <= RA + RB && d >= (RA > RB ? RA - RB : RB - RA)) {
            const along = (RA * RA - RB * RB + d * d) / (2 * d);
            const h2 = RA * RA - along * along;
            const h = h2 > 0 ? Math.sqrt(h2) : 0;
            const bx = c1x + ux * along;
            const bz = c1z + uz * along;
            const d1 = (cx - bx + uz * h) * (cx - bx + uz * h) + (cz - bz - ux * h) * (cz - bz - ux * h);
            const d2 = (cx - bx - uz * h) * (cx - bx - uz * h) + (cz - bz + ux * h) * (cz - bz + ux * h);
            nx = d1 <= d2 ? bx - uz * h : bx + uz * h;
            nz = d1 <= d2 ? bz + ux * h : bz - ux * h;
          } else {
            const t = (d + RA - RB) * 0.5;
            nx = c1x + ux * t;
            nz = c1z + uz * t;
          }
        } else {
          nx = c1x;
          nz = c1z;
        }
      }
    }
    // And the lift-off end no further behind its hip along the travel than main's: a stance the speed then
    // stretches (an ADS slowing the soldier while the foot is down) stretches it no worse than main's.
    const behind = (nx - c2x) * tx + (nz - c2z) * tz - behindM;
    if (behind < 0) {
      nx -= tx * behind;
      nz -= tz * behind;
      const ex = nx - c1x;
      const ez = nz - c1z;
      const el = Math.sqrt(ex * ex + ez * ez);
      if (el > RA) {
        nx = c1x + (ex * RA) / el;
        nz = c1z + (ez * RA) / el;
      }
    }
    f.gTx = nx - cx;
    f.gTz = nz - cz;
  }

  /**
   * gait-2: a swinging foot steps round the other one, never across it: across the hips as they will be
   * drawn this frame (their turn and the stride's twist, updatePelvis), its ankle (above and behind the ball
   * by the foot's yaw and pitch, as footTarget puts it) is kept FOOT_GAP from the other's. The step round
   * eases in at STEP_ROUND_RATE at most, keeps its share between two swinging feet from frame to frame and
   * is landed with (avx, avz), so no foot jumps when one lifts or lands; a planted foot is never moved.
   */
  keepApart(fl, fr, S) {
    // Two planted feet are not moved, nor a downed soldier's (they step to their kneeling marks as they are).
    if ((fl.planted && fr.planted) || S.down > 0) {
      fl.avoid = fl.avx = fl.avz = 0;
      fr.avoid = fr.avx = fr.avz = 0;
      return;
    }
    const runAmt = smooth(S.speed / MOVE.WALK_SPEED) * this.run;
    const yaw = this.hipYaw + Math.sin(this.phase * TAU - 0.4 * Math.PI) * (0.07 + 0.07 * runAmt) * this.run;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const pl = fl.pitch + fl.holdP;
    const pr = fr.pitch + fr.holdP;
    const al = fl.pos.x * rx + fl.pos.z * rz + (ANKLE_UP * Math.sin(pl) + BALL_AHEAD * Math.cos(pl)) * Math.sin(fl.yaw - yaw);
    const ar = fr.pos.x * rx + fr.pos.z * rz + (ANKLE_UP * Math.sin(pr) + BALL_AHEAD * Math.cos(pr)) * Math.sin(fr.yaw - yaw);
    // As much as the step is the side-step (sideW: its sideways share and stepW; straight ahead or back, and the
    // gait before gait-2, none: the feet are left to cross as they did), standing still as much as stepW.
    const short = FOOT_GAP - (ar - al);
    const c = (short > 0 ? short : 0) * (this.gait ? this.sideW : this.stepW);
    let aL = 0;
    let aR = 0;
    if (!fl.planted && !fr.planted) {
      const was = fr.avoid - fl.avoid;
      const toL = was > 1e-6 ? -fl.avoid / was : 0.5;
      aL = -c * toL;
      aR = c * (1 - toL);
    } else if (!fl.planted) aL = -c;
    else if (!fr.planted) aR = c;
    // Each swinging foot eased toward its share at STEP_ROUND_RATE at most, along the hips' sideways axis.
    // (Written out for both feet: a call taking these floats would box them every frame.)
    const most = STEP_ROUND_RATE * this.dt;
    if (fl.planted) fl.avoid = fl.avx = fl.avz = 0;
    else {
      const d = aL - fl.avoid;
      fl.avoid += d > most ? most : d < -most ? -most : d;
      fl.avx = rx * fl.avoid;
      fl.avz = rz * fl.avoid;
      fl.pos.x += fl.avx;
      fl.pos.z += fl.avz;
      fl.ball.x = fl.pos.x;
      fl.ball.z = fl.pos.z;
    }
    if (fr.planted) fr.avoid = fr.avx = fr.avz = 0;
    else {
      const d = aR - fr.avoid;
      fr.avoid += d > most ? most : d < -most ? -most : d;
      fr.avx = rx * fr.avoid;
      fr.avz = rz * fr.avoid;
      fr.pos.x += fr.avx;
      fr.pos.z += fr.avz;
      fr.ball.x = fr.pos.x;
      fr.ball.z = fr.pos.z;
    }
  }

  /**
   * The drawn foot never jumps when the gait starts or stops under it: on that frame it keeps the
   * height and pitch it was drawn with, as an offset over the new state's, and lets go of it at
   * SETTLE_RATE. (Applied in footTarget, so the feet's own state never carries it.)
   */
  settleFeet(f, dt) {
    if (this.shifted && f.lastY === f.lastY) {
      f.holdY = f.lastY - f.ball.y;
      f.holdP = f.lastP - f.pitch;
    } else if (f.holdY !== 0 || f.holdP !== 0) {
      const keep = Math.exp(-SETTLE_RATE * dt);
      f.holdY = Math.abs(f.holdY) < 1e-4 ? 0 : f.holdY * keep;
      f.holdP = Math.abs(f.holdP) < 1e-3 ? 0 : f.holdP * keep;
    }
    f.lastY = f.ball.y + f.holdY;
    f.lastP = f.pitch + f.holdP;
  }

  /** A planted foot is fixed in the world: undo the root's translation, turn and climb. */
  carry(f, dt, S) {
    if (!f.planted) return;
    const c = Math.cos(S.dyaw);
    const s = Math.sin(S.dyaw);
    if (this.exact) {
      // Turned into the new frame, then moved by where the old root is from the new one.
      const x = f.pos.x;
      const z = f.pos.z;
      f.pos.x = x * c - z * s + this.carryX;
      f.pos.z = x * s + z * c + this.carryZ;
    } else {
      const x = f.pos.x - S.mvx * dt;
      const z = f.pos.z - S.mvz * dt;
      f.pos.x = x * c - z * s;
      f.pos.z = x * s + z * c;
    }
    f.yaw -= S.dyaw;
    // It also stays on the step it landed on while the body climbs or descends.
    if (f.groundY !== f.groundY) {
      this.probeX = f.pos.x;
      this.probeZ = f.pos.z;
      this.groundAt();
      f.groundY = S.y + this.ground;
    }
    const gy = f.groundY - S.y;
    f.gy = gy > 0.45 ? 0.45 : gy < -0.45 ? -0.45 : gy;
  }

  /** Pelvis height, sway, lean and twist for the stride. */
  updatePelvis(dt, S, pose) {
    const duty = this.duty;
    const runAmt = smooth(S.speed / MOVE.WALK_SPEED) * this.run;
    const sprintAmt = S.sprint * this.run;
    const cyc = this.phase * TAU;
    // Lowest in the middle of each stance, twice per cycle.
    const bob = -Math.cos(cyc * 2 - duty * TAU) * lerp(0.02 + 0.016 * runAmt, 0.012, S.crouch) * this.run;
    // The body drops on a landing and springs back (in steps of at most SPRING_STEP: pose.js).
    const steps = dt > SPRING_STEP ? Math.ceil(dt / SPRING_STEP) : 1;
    const step = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.landVel += (-this.landDip * 160 - this.landVel * 17) * step;
      this.landDip += this.landVel * step;
    }
    // A non-finite landing (a NaN fall speed) would never decay: the spring goes back to rest.
    const sum = this.landDip + this.landVel;
    if (sum - sum !== 0) this.landDip = this.landVel = 0;
    const standH = lerp(0.95, 0.935 - 0.012 * sprintAmt, runAmt);
    // The body only comes down onto the knee once the rear foot has stepped back behind the hips.
    const rear = this.feet[1];
    const behind = smooth((rear.pos.z - 0.06) / 0.16);
    this.kneelDown = lerp(this.kneel * behind, this.kneelDown, decay(behind > this.kneelDown ? 9 : 16, dt));
    const crouchH = lerp(0.53, 0.375 + DOWN_HIP_LIFT * S.down, this.kneelDown);
    let h = lerp(standH, crouchH, S.crouch);
    h = lerp(h, 1.0, S.air * 0.6);
    h = lerp(h, 0.27, S.slide);
    this.height = h + bob + Math.max(-0.22, this.landDip) * (1 - S.slide);
    const idleSway = Math.sin(S.time * 0.55) * 0.012 * (1 - this.run) * (1 - S.crouch);
    // Weight moves over the stance foot.
    this.sway = Math.sin(cyc + duty * Math.PI) * -0.018 * this.run * (1 - sprintAmt * 0.4) + idleSway;
    const fwdSpeed = -S.mvz;
    const leanTarget =
      0.12 * (1 - this.run) * (1 - S.crouch) +
      (runAmt * 0.14 + sprintAmt * 0.17) * (fwdSpeed < 0 ? -1 : 1) * Math.min(1, Math.abs(fwdSpeed) / 3) +
      S.crouch * lerp(0.42, lerp(0.2, DOWN_LEAN, S.down), this.kneelDown);
    this.lean = lerp(leanTarget, this.lean, decay(9, dt));
    this.twist = Math.sin(cyc - 0.4 * Math.PI) * (0.07 + 0.07 * runAmt) * this.run;
    // The hip of the swinging leg drops a little.
    this.roll = -Math.sin(cyc + duty * Math.PI) * 0.035 * this.run;
    const hipZ = lerp(lerp(0.045, 0.02 - 0.04 * runAmt, this.run), lerp(0.0, 0.13, this.kneelDown), S.crouch);
    this.hipZ = lerp(lerp(hipZ, 0.06, S.slide), this.hipZ, decay(12, dt));
    const sideLean = (S.mvx / Math.max(S.speed, 1)) * 0.05 * this.run;
    // A lean carries the hips a little toward it; the planted feet do not follow (their targets are their own).
    pose.pelvis.x = this.sway + leanAmount(S.lean || 0) * LEAN_HIP_SHIFT;
    // (Where the pelvis is across the soldier: the reach guard's hips, next frame.)
    this.pelvisX = pose.pelvis.x;
    pose.pelvis.y = this.height;
    pose.pelvis.z = this.hipZ;
    // Sliding: sat back on the right hip.
    ANG[0] = -this.lean * (1 - S.slide) + 0.55 * S.slide + S.air * 0.06;
    ANG[1] = this.hipYaw + this.twist;
    ANG[2] = this.roll - sideLean - 0.22 * S.slide;
    quatYXZ(pose.lq[B.PELVIS]);
    pose.fk(B.PELVIS);
    this.footTarget(this.feet[0], S);
    this.footTarget(this.feet[1], S);
  }

  /**
   * Lower the hips until every planted foot is within the leg's length (long
   * sideways and backward strides), then solve both legs: the foot stays on its
   * spot instead of being dragged off it.
   */
  updateLegs(dt, pose) {
    let drop = 0;
    if (this.grounded) {
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        if (f.stance < 0.5) continue;
        const thigh = i === 0 ? B.THIGH_L : B.THIGH_R;
        pose.place(thigh);
        const hip = pose.mp[thigh];
        const dx = f.ankle.x - hip.x;
        const dz = f.ankle.z - hip.z;
        const dy = hip.y - f.ankle.y;
        const flat = dx * dx + dz * dz;
        if (flat + dy * dy > LEG_REACH * LEG_REACH) {
          const need = dy - (flat < LEG_REACH * LEG_REACH ? Math.sqrt(LEG_REACH * LEG_REACH - flat) : 0);
          if (need > drop) drop = need;
        }
      }
      if (drop > 0.2) drop = 0.2;
    }
    this.reachDrop = drop > this.reachDrop ? drop : lerp(drop, this.reachDrop, decay(10, dt));
    if (this.reachDrop > 1e-4) {
      pose.pelvis.y -= this.reachDrop;
      pose.fk(B.PELVIS);
    }
    this.solveLeg(this.feet[0], pose, B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L);
    this.solveLeg(this.feet[1], pose, B.THIGH_R, B.KNEE_R, B.SHIN_R, B.FOOT_R);
  }

  /**
   * Ankle position, foot attitude and knee direction of one foot for this frame (model space).
   * On the ground they follow the contact point. In the air and in a slide the foot leaves the
   * ground pose it had and eases toward the pose of that state; back on the ground the pose
   * it arrived with fades into the landing step. Either way it starts from where it was drawn.
   */
  footTarget(f, S) {
    const right = f.side > 0;
    if (!this.grounded) {
      let w = 0;
      if (S.slide >= S.air) {
        // Slide: left leg out in front, right leg folded with the knee up.
        if (right) {
          _v.set(0.16, 0.1, -0.24);
          _w.set(0.55, 0.9, -0.5);
        } else {
          _v.set(-0.07, 0.14, -0.76);
          _w.set(-0.1, 1, -0.3);
        }
        _q.copy(right ? Q_SLIDE_R : Q_SLIDE_L);
        w = S.slide;
      } else {
        // Airborne: the lead knee drives up while rising, both legs reach down when falling.
        const rise = Math.max(0, Math.min(1, S.vy / 4));
        const fall = Math.max(0, Math.min(1, -S.vy / 6));
        const lead = right ? 0 : 1;
        _v.x = f.side * 0.115 + this.sway;
        _v.y = this.height - 0.05 - lerp(0.74, lerp(0.7, 0.5, lead), rise) + 0.04 * fall;
        _v.z = this.hipZ + lerp(right ? 0.1 : -0.12, right ? 0.24 : -0.26, rise) - 0.05 * fall;
        ANG[0] = -0.45 + 0.25 * fall;
        ANG[1] = this.hipYaw - f.side * 0.08;
        ANG[2] = 0;
        quatYXZ(_q);
        _w.x = f.side * 0.12;
        _w.y = 0.1;
        _w.z = -1;
        w = S.air;
      }
      // The same share of the way as the hips take this frame (they are blended by the same
      // weight), so the leg never folds up under a body that drops faster than its feet.
      BLEND[0] = this.snap || w >= 0.999 ? 1 : w > f.w ? (w - f.w) / (1 - f.w) : 0;
      if (w < f.w) {
        // Coming out of it (getting up from a slide, the last of a fall): the feet gather under
        // the hips at the same rate, ready for the step that takes the weight.
        _v.x = f.side * 0.1 + this.sway;
        _v.y = ANKLE_UP;
        _v.z = this.hipZ + (right ? 0.1 : -0.16);
        ANG[0] = 0;
        ANG[1] = this.hipYaw;
        ANG[2] = 0;
        quatYXZ(_q);
        _w.x = f.side * 0.14;
        _w.y = 0.12;
        _w.z = -1;
        BLEND[0] = (f.w - w) / f.w;
      }
      f.w = w;
      lerpBy(f.ankle, _v);
      slerpBy(f.quat, _q);
      lerpBy(f.pole, _w);
      f.free = 1;
      return;
    }
    f.w = S.slide > S.air ? S.slide : S.air;
    // Ground result: ankle from the contact point and the foot's attitude (with what a start or stop of the gait holds).
    let pitch = f.pitch + f.holdP;
    const yaw = f.yaw;
    let by = f.ball.y + f.holdY + f.gy;
    if (right) {
      // Kneeling: the rear foot is up on its toes.
      pitch = lerp(pitch, -1.25, this.kneelDown);
      by += 0.02 * this.kneelDown;
    }
    f.footPitch = pitch;
    ANG[0] = pitch;
    ANG[1] = yaw;
    ANG[2] = 0;
    const free = f.free;
    if (free > 0) {
      // Just landed: keep what was drawn last frame and let go of it over a few frames.
      _v.copy(f.ankle);
      _q.copy(f.quat);
      _w.copy(f.pole);
    }
    quatYXZ(f.quat);
    f.ankle.set(0, ANKLE_UP, BALL_AHEAD).applyQuaternion(f.quat);
    f.ankle.x += f.ball.x;
    f.ankle.y += by;
    f.ankle.z += f.ball.z;
    // Knee direction: where the foot and the hips point, opened outward a little.
    const ky = (yaw + this.hipYaw) * 0.5;
    f.pole.x = -Math.sin(ky) + f.side * 0.14 * Math.cos(ky);
    f.pole.y = 0.12;
    f.pole.z = -Math.cos(ky) - f.side * 0.14 * Math.sin(ky);
    if (this.kneelDown > 0.01) {
      BLEND[0] = this.kneelDown;
      if (right) lerpBy(f.pole, _w2.set(0.12, -0.62, -1));
      else lerpBy(f.pole, _w2.set(-0.16, 0.7, -1));
    }
    if (free > 0) {
      const left = free * Math.exp(-20 * this.dt);
      f.free = left < 0.02 ? 0 : left;
      BLEND[0] = f.free;
      lerpBy(f.ankle, _v);
      slerpBy(f.quat, _q);
      lerpBy(f.pole, _w);
    }
  }

  solveLeg(f, pose, thigh, knee, shin, foot) {
    pose.place(thigh);
    solveLimb(pose, thigh, knee, shin, foot, f.ankle, f.pole, false);
    const miss = ikResult.miss;
    pose.mq[foot].copy(f.quat);
    if (miss > 0.002 && this.grounded && f.stance > 0.5 && f.footPitch > -1) {
      // Still at full stretch (the hips are as low as they go): let the heel peel off instead of the toe dragging.
      ANG[0] = f.footPitch - Math.min(0.5, miss * 5);
      ANG[1] = f.yaw;
      ANG[2] = 0;
      quatYXZ(pose.mq[foot]);
    }
    pose.toLocal(thigh);
    pose.toLocal(knee);
    pose.toLocal(shin);
    pose.toLocal(foot);
    if (!this.grounded) {
      // In the air the ground pose stays as it was at take-off (it only fades out); the landing
      // step starts under the foot as it hangs then (touchDown).
      f.planted = false;
      f.groundY = NaN;
    }
  }
}
