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
import { MOVE, PFLAG } from '../../../../shared/constants.js';
import { B, FOOT } from './rig.js';
import { GAIT_ON, GAIT_OFF, STANCE_LEN, STANCE_LEN_CROUCH, LEG_REACH, HOME, KNEEL, PRONE, makeFoot, strideFor } from './gait.js';
import { startGait, stopGait, touchDown, cycleFoot, idleFoot } from './footwork.js';
import { solveLimb, ikResult, ANG, quatYXZ, BLEND, slerpBy, lerpBy, lerp, smooth, decay, SPRING_STEP } from './pose.js';
import { headHeight, leanAmount } from '../../../../shared/pose.js';

const TAU = Math.PI * 2;
/**
 * Peek & fire: the pelvis shifts this far toward a full lean (the feet stay planted); the spine does
 * the rest (upperBody). The bigger the hips' share, the less the spine bends for the same reach and the
 * less the drawn head drops: at 0.2 it drops about the sim's LEAN_DROP (4 cm), so the drawn head
 * stays on its hit zone. (A neck counter-roll cannot do this: a bent chain drops more than a straight
 * one for the same reach; measured, it made the drop worse.)
 */
export const LEAN_HIP_SHIFT = 0.2;
/**
 * hitbox-sync: while crouched or changing stance the drawn head is held within HEAD_TOL of the
 * server's head sphere centre (shared/pose.js headHeight(crouchT) less the lean's drop, over the feet): the
 * pelvis moves up, down, forward or back (the feet stay where they are, the upper body goes with it), by what
 * this frame's head would be over the tolerance, from where the head sat on the pelvis last frame (animator.js
 * headToHitbox). The offset relaxes at HEAD_LEAK /s, so a pose that is already on the sphere keeps its own shape,
 * and whenever it is on no knee joint goes under KNEE_MIN (the authored kneel's 6 cm; KNEE_MIN_STEP while the back
 * knee is still on its way down): the pelvis comes up instead.
 */
export const HEAD_TOL = 0.02;
export const HEAD_LEAK = 3;
export const KNEE_MIN = 0.06;
export const KNEE_MIN_STEP = 0.03;
export const WALK_EASE = 2;
export const SLIDE_SETTLE = 0.4;
/** Pelvis offset range at full stance weight (m): down / up, and back (+z) / forward. */
const HEAD_FIX_Y = [-0.25, 0.3];
const HEAD_FIX_Z = [-0.15, 0.32];
/** hitbox-pose: and sideways (either way), for a posed view. */
const HEAD_FIX_X = 0.12;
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
/** Ball of the foot to the ankle, in the foot's frame (module constants: never boxed when passed on). */
const ANKLE_UP = FOOT.ankle;
const BALL_AHEAD = FOOT.ball;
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
    this.tx = 0;
    this.tz = -1;
    this.stride = 1;
    this.duty = 0.5;
    /** Footfalls since reset: the manager turns them into FOOTSTEP events. */
    this.plants = 0;
    this.lastPlant = 0;
    this.kneel = 0;
    /** This frame's downed weight (S.down, set in updateGait): prone marks/poles/pelvis follow it. */
    this.down = 0;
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
    /** hitbox-sync: the pelvis offset that holds the head on the hit sphere (m, model space). */
    this.headFixY = 0;
    this.headFixZ = 0;
    this.headFixX = 0;
    /** Head anchor relative to the pelvis last frame (model space); NaN until measured. */
    this.headRelY = NaN;
    this.headRelZ = NaN;
    this.headRelX = NaN;
    this.headW = 0;
    /** 0..1: how much of the drawn pose is the crouch-walk's (its lean): the correction gives way to it. */
    this.walkW = 0;
    /** The share of the offset let in: 1 − walkW, eased at WALK_EASE /s. */
    this.walkG = 1;
    /** Seconds since the SLIDING flag. */
    this.sinceSlide = 9;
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
      f.holdY = 0;
      f.holdP = 0;
      f.lastY = NaN;
    }
    this.snap = true;
    this.phase = 0;
    this.gait = false;
    this.back = false;
    this.gaitYaw = 0;
    this.hipYaw = 0;
    this.kneel = kneeling ? 1 : 0;
    this.kneelDown = this.kneel;
    this.grounded = true;
    this.height = kneeling ? 0.375 : 0.95;
    this.hipZ = kneeling ? 0.13 : 0.045;
    this.landDip = 0;
    this.landVel = 0;
    this.run = 0;
    this.lean = kneeling ? 0.2 : 0.12;
    this.headFixY = 0;
    this.headFixZ = 0;
    this.headFixX = 0;
    this.headRelY = NaN;
    this.headRelZ = NaN;
    this.headRelX = NaN;
    this.headW = kneeling ? 1 : 0;
    this.walkW = 0;
    this.walkG = 1;
    this.sinceSlide = 9;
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
    const p = PRONE[f.index];
    const d = this.down || 0;
    // Downed (d): the marks blend on to prone — feet trailed behind the pelvis along the
    // ground, where the hitbox's legs capsule lies (Tier 5.8 follow-up: legs, not a kneel).
    out.x = lerp(lerp(h.x, n.x, k), p.x, d);
    out.y = 0;
    out.z = lerp(lerp(h.z, n.z, k), p.z, d);
    this.markYaw = lerp(lerp(h.yaw, n.yaw, k), p.yaw, d);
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
    // Toward the travel direction, or away from it when backing up.
    const ahead = -this.tz;
    if (!this.back && ahead < -0.42) this.back = true;
    else if (this.back && ahead > -0.26) this.back = false;
    const moveW = smooth((speed - 0.3) / 0.9);
    const gx = this.back ? -this.tx : this.tx;
    const gz = this.back ? -this.tz : this.tz;
    const gaitTarget = Math.atan2(-gx, -gz) * moveW * (1 - S.slide);
    this.gaitYaw = lerp(gaitTarget, this.gaitYaw, decay(12, dt));
    this.hipYaw = lerp(Math.max(-HIP_YAW_MAX, Math.min(HIP_YAW_MAX, this.gaitYaw * 0.55)), this.hipYaw, decay(10, dt));
    // The kneel: a crouch that has stopped comes down onto the knee, whatever is left of the speed.
    // A downed player (S.down, teammate revive) kneels at any speed — and trails both legs prone
    // (mark/PRONE, the pelvis back at hipZ 0.46) — and comes down quicker.
    const kneelTarget = Math.max(S.crouch * (1 - smooth((speed - 0.25) / 0.5)), S.down || 0) * (grounded ? 1 : 0);
    this.kneel = lerp(kneelTarget, this.kneel, decay(S.down > 0.5 ? 14 : 9, dt));
    this.down = S.down || 0;
    this.run = lerp(this.gait ? 1 : 0, this.run, decay(10, dt));
    if (grounded && !this.grounded) touchDown(this);
    this.grounded = grounded;
    if (grounded && (S.down || 0) <= 0.5) {
      if (!this.gait && speed > GAIT_ON) startGait(this);
      else if (this.gait && speed < GAIT_OFF) stopGait(this);
    } else if (this.gait) this.gait = false;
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
    this.settleFeet(fl, dt);
    this.settleFeet(fr, dt);
    this.shifted = false;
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
    const crouchH = lerp(0.53, 0.375, this.kneelDown);
    let h = lerp(standH, crouchH, S.crouch);
    h = lerp(h, 1.0, S.air * 0.6);
    h = lerp(h, 0.27, S.slide);
    // Prone (downed): the pelvis drops toward the ground behind the raised sidearm.
    if (S.down) h = lerp(h, 0.17, Math.min(1, S.down));
    this.height = h + bob + Math.max(-0.22, this.landDip) * (1 - S.slide);
    const idleSway = Math.sin(S.time * 0.55) * 0.012 * (1 - this.run) * (1 - S.crouch);
    // Weight moves over the stance foot.
    this.sway = Math.sin(cyc + duty * Math.PI) * -0.018 * this.run * (1 - sprintAmt * 0.4) + idleSway;
    const fwdSpeed = -S.mvz;
    const leanTarget =
      0.12 * (1 - this.run) * (1 - S.crouch) +
      (runAmt * 0.14 + sprintAmt * 0.17) * (fwdSpeed < 0 ? -1 : 1) * Math.min(1, Math.abs(fwdSpeed) / 3) +
      S.crouch * lerp(0.42, 0.2, this.kneelDown) +
      (S.down || 0) * 1.05;
    this.lean = lerp(leanTarget, this.lean, decay(9, dt));
    this.twist = Math.sin(cyc - 0.4 * Math.PI) * (0.07 + 0.07 * runAmt) * this.run;
    // The hip of the swinging leg drops a little.
    this.roll = -Math.sin(cyc + duty * Math.PI) * 0.035 * this.run;
    const hipZ = lerp(lerp(0.045, 0.02 - 0.04 * runAmt, this.run), lerp(0.0, 0.13, this.kneelDown), S.crouch);
    this.hipZ = lerp(lerp(hipZ, 0.06, S.slide), this.hipZ, decay(12, dt));
    // Prone: the pelvis sits back along the torso capsule (centre to -0.45 m), legs trailing.
    this.hipZ = lerp(this.hipZ, 0.46, S.down || 0);
    const sideLean = (S.mvx / Math.max(S.speed, 1)) * 0.05 * this.run;
    // A lean carries the hips a little toward it; the planted feet do not follow (their targets are their own).
    pose.pelvis.x = this.sway + leanAmount(S.lean || 0) * LEAN_HIP_SHIFT;
    // hitbox-sync: the stance weight (crouched, or still on the way up or down) gates the correction.
    let w = S.crouch;
    // from the first frame of a crouch (the hit zones start moving on that tick)
    // (or the animator has started the ramp toward the next snapshot's crouch: S.crouchTo; not into a slide)
    if (((S.flags & PFLAG.CROUCHED) !== 0 || S.crouchTo === 1) && ((S.flags | S.flagsNext) & PFLAG.SLIDING) === 0) w = 1;
    if (this.kneel > w) w = this.kneel;
    if (this.kneelDown > w) w = this.kneelDown;
    // it comes in at once and lets go slowly, so the lean and hips that ease out after a stand-up stay held
    this.headW = w >= this.headW ? w : w + (this.headW - w) * decay(3, dt);
    // A slide has its own pose (sat back on the hip, far under the crouched head sphere), and so has the crouch-walk
    // (its lean carries the head 17 to 30 cm ahead of the sphere, as on main: a known mismatch, CONTRACT 9.9): no
    // correction. The walk's weight comes in with the gait and goes out only as its lean does, with the kneel coming
    // back (S.crouch × (1 − kneelDown), up to 0.9 s after a stop); the offset is let in or out with it no faster than
    // WALK_EASE /s, so the hips never lurch on a start, a stop or a reversal. A slide is never a walk.
    const notWalk = ((S.flags | S.flagsNext) & PFLAG.SLIDING) !== 0;
    // (nor is the gait a slide's last speed starts: a walk only SLIDE_SETTLE s after the slide)
    this.sinceSlide = (S.flags & PFLAG.SLIDING) !== 0 ? 0 : this.sinceSlide + dt;
    // Crouch down (9.9 hitbox-sync): the sim's CROUCH_DOWN says the crouch began from a run (pressed
    // with no move button held, at speed), so there is no crouch-walk to defer to: the gate opens
    // and the walk's weight goes at once, as for a downed body. Latched while the sim's crouchT > 0.
    const down = ((S.flags | S.flagsNext) & PFLAG.CROUCH_DOWN) !== 0;
    const gaitW = notWalk || down || this.sinceSlide < SLIDE_SETTLE ? 0 : this.run;
    const lean = notWalk || down ? 0 : S.crouch * (1 - this.kneelDown);
    const held = this.walkW < lean ? this.walkW : lean;
    this.walkW = gaitW > held ? gaitW : held;
    // a posed view holds the head on its sphere through a crouch-walk (its lean is in the target), coming in as the
    // body crouches out of a run (and only while it is heading into a crouch), eased like the rest
    const gate = S.posed ? 1 - this.walkW * (1 - (S.crouchTo === 1 ? S.crouch * S.crouch : 0)) : 1 - this.walkW;
    const ease = WALK_EASE * dt;
    // (a view with the posture offset holds the head on its sphere through the walk too: the lean is in the target)
    // A downed body falls prone at once: no ease (the crouch-walk gate is what held the head
    // off its sphere for ~0.1 s on a down-from-a-run; S.down is the discriminator it lacked).
    this.walkG = notWalk || down || (S.down || 0) > 0.5 ? 1 : gate > this.walkG + ease ? this.walkG + ease : gate < this.walkG - ease ? this.walkG - ease : gate;
    w = this.headW * (1 - S.slideIn);
    // This frame's head before any offset: last frame's head on the pelvis, on this frame's pelvis (with last frame's
    // reach drop). The offset relaxes, then takes whatever of that is past the tolerance, held inside the stance
    // weight's share of its range so it fades out with the stance and never winds up.
    const leak = decay(HEAD_LEAK, dt);
    let fy = this.headFixY * leak;
    let fz = this.headFixZ * leak;
    let fx = this.headFixX * leak;
    if (this.headRelY === this.headRelY) {
      const a = leanAmount(S.lean);
      // hitbox-pose: a remote view carries the head's posture offset (shared/sim/posture.js): the sphere is there
      const ey = this.height - this.reachDrop + this.headRelY + fy - (headHeight(S.crouch, (S.down || 0) > 0.5) - MOVE.LEAN_DROP * (a < 0 ? -a : a) + S.poseUp);
      const ez = this.hipZ + this.headRelZ + fz + S.poseAhead;
      fy -= ey > HEAD_TOL ? ey - HEAD_TOL : ey < -HEAD_TOL ? ey + HEAD_TOL : 0;
      fz -= ez > HEAD_TOL ? ez - HEAD_TOL : ez < -HEAD_TOL ? ez + HEAD_TOL : 0;
      if (S.posed) {
        const ex = pose.pelvis.x + this.headRelX + fx - (S.poseRight + a * MOVE.LEAN_DIST);
        fx -= ex > HEAD_TOL ? ex - HEAD_TOL : ex < -HEAD_TOL ? ex + HEAD_TOL : 0;
      } else fx = 0;
    }
    const loY = HEAD_FIX_Y[0] * w;
    // never up past the standing hips (a leg near full stretch turns fast for a centimetre of hip)
    const hiY = HEAD_FIX_Y[1] * w * S.crouch;
    const loZ = HEAD_FIX_Z[0] * w;
    const hiZ = HEAD_FIX_Z[1] * w;
    const hiX = HEAD_FIX_X * w;
    this.headFixY = (fy < loY ? loY : fy > hiY ? hiY : fy) * this.walkG;
    this.headFixZ = (fz < loZ ? loZ : fz > hiZ ? hiZ : fz) * this.walkG;
    this.headFixX = (fx < -hiX ? -hiX : fx > hiX ? hiX : fx) * this.walkG;
    // Prone: the pelvis is placed directly (back along the capsule, on the ground) and the
    // head correction — shaped for a pelvis at the origin — would lift it off the ground.
    if ((S.down || 0) > 0.5) {
      this.headFixY = 0;
      this.headFixZ = 0;
      this.headFixX = 0;
    }
    pose.pelvis.x += this.headFixX;
    pose.pelvis.y = this.height + this.headFixY;
    pose.pelvis.z = this.hipZ + this.headFixZ;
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
    // hitbox-sync: whenever the head correction is on, no knee goes under the floor: the pelvis comes up instead,
    // just enough (secant steps: with a planted foot a knee rises faster or slower than the hips). The floor is
    // KNEE_MIN_STEP while the back knee is still on its way down and KNEE_MIN once the kneel has planted it.
    const on = this.headFixY > 1e-4 || this.headFixY < -1e-4 || this.headFixZ > 1e-4 || this.headFixZ < -1e-4 || this.headFixX > 1e-4 || this.headFixX < -1e-4;
    // Prone knees rest on the ground: the floor drops away with the downed weight.
    const floor = lerp(KNEE_MIN_STEP + (KNEE_MIN - KNEE_MIN_STEP) * this.kneelDown, 0.01, this.down || 0);
    let raised = 0;
    let lastLow = 0;
    let lastRaised = 0;
    for (let pass = 0; on && pass < 4; pass++) {
      const kl = pose.mp[B.SHIN_L].y;
      const kr = pose.mp[B.SHIN_R].y;
      const low = kl < kr ? kl : kr;
      if (low >= floor && (raised === 0 || low <= floor + 0.003)) break;
      let step = floor - low;
      if (raised > 0) {
        const slope = (low - lastLow) / (raised - lastRaised);
        if (slope > 0.25) step = (floor - low) / slope;
      }
      if (raised + step < 0) step = -raised;
      if (pass === 3 && step < 0) break;
      lastLow = low;
      lastRaised = raised;
      raised += step;
      pose.pelvis.y += step;
      this.headFixY += step;
      pose.fk(B.PELVIS);
      this.solveLeg(this.feet[0], pose, B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L);
      this.solveLeg(this.feet[1], pose, B.THIGH_R, B.KNEE_R, B.SHIN_R, B.FOOT_R);
    }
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
      // Kneeling: the rear foot is up on its toes (not prone: the trailed foot lies flat).
      pitch = lerp(pitch, -1.25, this.kneelDown * (1 - (this.down || 0)));
      by += 0.02 * this.kneelDown * (1 - (this.down || 0));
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
    if ((this.down || 0) > 0.01) {
      // Prone: both knees bow down toward the ground along the trailed legs.
      BLEND[0] = this.down;
      lerpBy(f.pole, _w2.set(f.side * 1, -0.12, 0.15));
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
