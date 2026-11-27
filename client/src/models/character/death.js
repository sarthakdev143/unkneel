// Death: procedural falls that end in a body lying on the ground.
//
// A fall is a short list of keyed body specs (pelvis path, spine, head and limb
// angles). The pose is rebuilt by forward kinematics every frame and then
// corrected against the ground: the feet stay planted while the body topples,
// no joint sinks below the floor, and at the end wrists and ankles settle onto
// it. Five variants (back, front, either side, crumple) are chosen from the
// direction of the killing shot, mirrored and perturbed per death, and blended
// in from whatever pose the soldier was in.

import * as THREE from 'three';
import { B, LEN } from './rig.js';
import { solveLimb, ANG, quatYXZ, quatZXY } from './pose.js';

const F = Object.freeze({
  px: 0, py: 1, pz: 2, pp: 3, pw: 4, pr: 5, sp: 6, sy: 7, sr: 8, hp: 9, hy: 10, hr: 11,
  aLx: 12, aLy: 13, aLz: 14, aLe: 15, aRx: 16, aRy: 17, aRz: 18, aRe: 19,
  lLx: 20, lLy: 21, lLz: 22, lLk: 23, lLf: 24, lRx: 25, lRy: 26, lRz: 27, lRk: 28, lRf: 29,
  plant: 30, settle: 31, t: 32, ease: 33,
});
const N = 34;
const MAX_KEYS = 6;
const HALF = Math.PI / 2;
const EASE = { lin: 0, in: 1, out: 2, smooth: 3 };

/** Build one key from a sparse object; arms / legs given as [x, y, z, bend(, foot)]. */
function key(t, ease, o) {
  const k = new Float64Array(N);
  k[F.t] = t;
  k[F.ease] = EASE[ease];
  for (const name of ['px', 'py', 'pz', 'pp', 'pw', 'pr', 'sp', 'sy', 'sr', 'hp', 'hy', 'hr', 'plant', 'settle']) if (o[name] !== undefined) k[F[name]] = o[name];
  const limb = (base, v, n) => {
    if (v) for (let i = 0; i < n; i++) k[base + i] = v[i] || 0;
  };
  limb(F.aLx, o.armL, 4);
  limb(F.aRx, o.armR, 4);
  limb(F.lLx, o.legL, 5);
  limb(F.lRx, o.legR, 5);
  return k;
}

/**
 * Variants. The body falls along a model axis: `back` toward +Z, `front`
 * toward -Z, `side` toward +X (mirrored for -X), `crumple` on the spot.
 */
const CLIPS = {
  back: [
    key(0, 'lin', { py: 0.96, pz: 0.04, pp: 0.14, sp: 0.22, hp: 0.3, armL: [0.5, 0, 0.5, 0.7], armR: [0.4, 0, 0.6, 0.6], legL: [0.12, 0, 0.05, 0.25], legR: [0.05, 0, 0.08, 0.2], plant: 1 }),
    key(0.36, 'in', { py: 0.7, pz: 0.38, pp: 0.72, sp: -0.12, hp: -0.25, armL: [1.3, 0, 0.7, 0.5], armR: [1.1, 0, 0.9, 0.4], legL: [0.8, 0, 0.1, 0.5], legR: [0.7, 0, 0.12, 0.4], plant: 1 }),
    key(0.6, 'lin', { py: 0.17, pz: 0.84, pp: 1.5, sp: -0.25, hp: -0.1, armL: [0.9, -0.8, 1.1, 0.5], armR: [0.7, -0.8, 1.2, 0.6], legL: [0.55, 0, 0.16, 0.3], legR: [0.4, 0, 0.2, 0.2], plant: 0.3 }),
    key(0.74, 'out', { py: 0.2, pz: 0.87, pp: 1.5, sp: -0.16, hp: 0.15, armL: [0.2, -1.2, 1.15, 0.6], armR: [0.0, -1.2, 1.3, 0.8], legL: [0.2, 0, 0.2, 0.2], legR: [0.1, 0, 0.22, 0.1], settle: 0.4 }),
    key(1.05, 'smooth', { py: 0.165, pz: 0.88, pp: HALF, sp: -0.2, hp: 0.32, hy: 0.55, hr: 0.1, armL: [-0.1, -1.35, 1.2, 0.9], armR: [-0.15, -1.3, 0.8, 0.35], legL: [-0.02, 0.15, 0.2, 0.1, -0.5], legR: [0.5, -0.2, 0.34, 1.05, -0.2], settle: 1 }),
  ],
  front: [
    key(0, 'lin', { py: 0.95, pz: -0.03, pp: -0.16, sp: -0.25, hp: -0.3, armL: [0.3, 0, 0.3, 0.9], armR: [0.2, 0, 0.35, 0.8], legL: [0.2, 0, 0.05, 0.4], legR: [0.1, 0, 0.06, 0.3], plant: 1 }),
    key(0.34, 'in', { py: 0.6, pz: -0.3, pp: -0.55, sp: -0.3, hp: 0.25, armL: [0.9, 0, 0.5, 1.1], armR: [0.7, 0, 0.5, 1.0], legL: [0.75, 0, 0.08, 1.35], legR: [0.5, 0, 0.1, 1.2], plant: 1 }),
    key(0.56, 'lin', { py: 0.26, pz: -0.62, pp: -1.25, sp: 0.1, hp: 0.5, armL: [1.5, 0.4, 0.7, 1.2], armR: [1.3, 0.4, 0.8, 1.0], legL: [0.25, 0, 0.12, 0.7], legR: [0.15, 0, 0.14, 0.6], plant: 0.5 }),
    key(0.7, 'out', { py: 0.19, pz: -0.8, pp: -1.5, sp: 0.2, hp: 0.35, hy: 0.6, armL: [2.0, 1.2, 0.9, 1.3], armR: [0.9, 1.2, 0.8, 0.7], legL: [0.05, 0, 0.16, 0.5, -0.6], legR: [0.02, 0, 0.18, 0.3, -0.6], settle: 0.4 }),
    key(1.0, 'smooth', { py: 0.165, pz: -0.84, pp: -HALF, sp: 0.16, hp: 0.12, hy: 1.05, armL: [2.2, 1.45, 1.0, 1.45], armR: [0.5, 1.4, 0.6, 0.4], legL: [0.0, 0.3, 0.16, 0.06, -1.0], legR: [-0.02, -0.5, 0.34, 0.1, -1.0], settle: 1 }),
  ],
  side: [
    key(0, 'lin', { py: 0.96, px: 0.03, pr: -0.14, pw: -0.1, sr: -0.2, hr: -0.25, armL: [0.3, 0, 0.9, 0.5], armR: [0.2, 0, 0.5, 0.6], legL: [0.1, 0, 0.15, 0.2], legR: [0.05, 0, 0.0, 0.3], plant: 1 }),
    key(0.36, 'in', { py: 0.68, px: 0.34, pr: -0.7, pw: -0.35, sr: 0.2, hr: 0.3, armL: [0.5, 0, 1.4, 0.4], armR: [0.6, 0, 1.0, 0.7], legL: [0.3, 0, 0.5, 0.5], legR: [0.2, 0, -0.1, 0.5], plant: 1 }),
    key(0.6, 'lin', { py: 0.22, px: 0.78, pr: -1.45, pw: -0.5, sr: 0.3, sp: -0.15, hr: 0.2, armL: [0.8, 0, 0.9, 0.7], armR: [1.2, 0, 0.6, 0.9], legL: [0.5, 0, 0.3, 0.7], legR: [0.2, 0, -0.1, 0.5], plant: 0.3 }),
    key(0.75, 'out', { py: 0.24, px: 0.82, pr: -1.5, pw: -0.55, sr: 0.12, sp: -0.25, hr: -0.2, armL: [0.9, 0, 0.3, 0.9], armR: [1.4, 0, 0.3, 1.1], legL: [0.75, 0, 0.1, 0.9], legR: [0.25, 0, -0.05, 0.5], settle: 0.4 }),
    key(1.05, 'smooth', { py: 0.2, px: 0.84, pr: -HALF, pw: -0.6, sr: 0.1, sp: -0.3, hp: -0.1, hr: -0.42, armL: [1.0, 0.3, 0.1, 1.0], armR: [1.6, 0, 0.2, 1.3], legL: [0.95, 0, 0.0, 1.15, -0.3], legR: [0.2, 0, -0.05, 0.55, -0.5], settle: 1 }),
  ],
  crumple: [
    key(0, 'lin', { py: 0.95, sp: -0.1, hp: -0.2, armL: [0.2, 0, 0.25, 0.6], armR: [0.15, 0, 0.3, 0.5], legL: [0.2, 0, 0.05, 0.4], legR: [0.15, 0, 0.06, 0.35], plant: 1 }),
    key(0.32, 'in', { py: 0.52, pz: 0.06, pp: -0.2, sp: -0.45, hp: -0.4, armL: [0.2, 0, 0.3, 0.5], armR: [0.1, 0, 0.35, 0.4], legL: [1.1, 0, 0.12, 2.0], legR: [0.9, 0, 0.14, 1.9, -0.6], plant: 1 }),
    key(0.55, 'lin', { py: 0.36, px: 0.2, pz: 0.1, pp: -0.3, pr: -0.6, sp: -0.6, hp: -0.3, hr: -0.3, armL: [0.5, 0, 0.3, 0.8], armR: [0.4, 0, 0.6, 0.7], legL: [1.3, 0, 0.0, 2.1], legR: [1.1, 0, 0.2, 2.0, -0.6], plant: 0.6 }),
    key(0.78, 'out', { py: 0.22, px: 0.46, pz: 0.12, pp: -0.2, pr: -1.4, pw: -0.2, sp: -0.6, hp: -0.2, hr: -0.3, armL: [0.9, 0, 0.2, 1.0], armR: [1.0, 0, 0.2, 1.1], legL: [1.25, 0, 0.0, 1.9], legR: [1.0, 0, 0.0, 1.8, -0.4], settle: 0.4 }),
    key(1.1, 'smooth', { py: 0.2, px: 0.5, pz: 0.12, pp: -0.1, pr: -HALF, pw: -0.3, sp: -0.55, hp: -0.25, hr: -0.4, armL: [1.0, 0.2, 0.1, 1.1], armR: [1.3, 0, 0.15, 1.5], legL: [1.3, 0, 0.0, 1.7, -0.3], legR: [0.85, 0, -0.05, 1.55, -0.4], settle: 1 }),
  ],
};

const SWAP = [
  [F.aLx, F.aRx, 4],
  [F.lLx, F.lRx, 5],
];
const NEGATE = [F.px, F.pw, F.pr, F.sy, F.sr, F.hy, F.hr];

const _v = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _hip = new THREE.Vector3();
const cur = new Float64Array(N);

// ---- the knees of a fall (CONTRACT 9.9) ----
// A knee bends to the front of the hips or out to the leg's own side, never inward and never back,
// whichever way the body lies. Its bend is an angle about the hip-ankle line: 0 = straight to the
// hips' front (their right x that line: down to the floor on a body that lies on its face, up on one
// that lies on its back), KNEE_OUT = as far to the leg's outside as it goes. The keyed knee says where
// in that range, and the angle turns there no faster than moves the knee at KNEE_SPEED. Nothing in
// the solve switches from one frame to the next: every correction grows from nothing with what it
// corrects. While the hips lie within 30 degrees of level an ankle stays on its own side of their
// mid-plane, so a leg never crosses over the other (rolled onto its side, the upper leg comes down
// onto the lower one). A knee that would go into the floor turns toward the bend that lifts it
// highest; the body is held up on it, never pushed up (KNEE_DROP), and from what is left the thigh
// swings up out of the floor.
/** Most a knee's bend leans to the leg's outside of the hips' front (radians): 70 degrees. */
const KNEE_OUT = (70 * Math.PI) / 180;
/** Fastest a knee moves (metres a second) as its bend angle turns: a deep fold turns slower. */
const KNEE_SPEED = 2.4;
/** Lowest a knee joint goes: its own half-thickness and a little over the floor (metres). */
const KNEE_FLOOR = 0.06;
/** The floor under an ankle target (metres: the ankle's height on a foot lying flat). */
const ANKLE_FLOOR = 0.075;
/** Fastest the body comes back down to its keys once its knees no longer hold it up (metres a second). */
const KNEE_DROP = 1.2;
/** The last stretch of a leg's reach (metres) that is eased into instead of clamped at. */
const LEG_SOFT = 0.03;
/** How near the hips' mid-plane an ankle comes (metres). */
const MID_GAP = 0.02;
/** A foot this high at death (metres) is fully planted, and from this high on not at all: it was in the air. */
const PLANT_LOW = 0.12;
const PLANT_HIGH = 0.25;
const _right = new THREE.Vector3();
const _front = new THREE.Vector3();
const _out = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _across = new THREE.Vector3();
/** Results of legFrame(): how well the hips define the leg's front (0..1) and the reach to the target. */
const LEG = new Float64Array(2);

/**
 * The frame of the leg from `_hip` to the target `_v`: `_axis` along it, `_front` the hips' front
 * across it (the hips' right `_right` x `_axis`), `_out` to the leg's outside (`side` -1 left, 1 right).
 * LEG[0]: 0 for a leg along the hips' own axis (it has no front) to 1 for one 18 degrees or more off it.
 */
function legFrame(side) {
  _axis.subVectors(_v, _hip);
  const d = _axis.length();
  if (d < 1e-6) _axis.set(0, -1, 0);
  else _axis.multiplyScalar(1 / d);
  LEG[1] = d;
  _front.crossVectors(_right, _axis);
  const fl = _front.length();
  LEG[0] = fl < 0.1 ? 0 : fl > 0.3 ? 1 : cubicOf((fl - 0.1) / 0.2);
  if (fl > 1e-9) _front.multiplyScalar(1 / fl);
  _out.crossVectors(_axis, _front).multiplyScalar(side);
}

function cubicOf(t) {
  return t * t * (3 - 2 * t);
}

/**
 * The bend angle (radians, 0..KNEE_OUT) a knee at `knee` asks for in the current legFrame(): its
 * direction about the leg, folded into the range without a jump anywhere. A knee ahead or outward
 * keeps its angle; one further out than KNEE_OUT, or out and behind, goes to KNEE_OUT; one inward goes
 * to straight ahead; one behind and inward goes from straight ahead (90 degrees in) to KNEE_OUT (180).
 * LEG[1] becomes the knee's distance from the leg's line.
 */
function bendOf(knee) {
  _across.subVectors(knee, _hip);
  _across.addScaledVector(_axis, -_axis.dot(_across));
  LEG[1] = _across.length();
  const a = Math.atan2(_across.dot(_out), _across.dot(_front));
  if (a >= 0) return a < KNEE_OUT ? a : KNEE_OUT;
  if (a >= -HALF) return 0;
  return (KNEE_OUT * (-HALF - a)) / HALF;
}

/** Height over the leg's line of a knee bent at angle `b` (per metre of its offset). */
function riseAt(b) {
  return _front.y * Math.cos(b) + _out.y * Math.sin(b);
}

/**
 * `_pole` = the direction a knee bent at angle `bend` goes in the frame of legFrame(), turned toward
 * `memory` (where the knee last bent) as far as the hips cannot tell the leg's front (`frame` < 1).
 */
function aim(bend, memory, frame) {
  _pole.copy(_front).multiplyScalar(Math.cos(bend)).addScaledVector(_out, Math.sin(bend));
  if (frame < 1) _pole.multiplyScalar(frame).addScaledVector(memory, 1 - frame);
  const pl = _pole.length();
  if (pl > 1e-6) _pole.multiplyScalar(1 / pl);
  else _pole.copy(memory);
}

/** The bend angle in 0..KNEE_OUT that lifts the knee highest (the frame of legFrame()). */
function highestBend() {
  // (The rise is a sinusoid in the angle: its top, else the higher end of the range.)
  const top = Math.atan2(_out.y, _front.y);
  if (top > 0 && top < KNEE_OUT) return top;
  return riseAt(KNEE_OUT) > riseAt(0) ? KNEE_OUT : 0;
}

/**
 * The bend nearest `bend` on the way to highestBend() whose rise (riseAt) reaches `need`; all the way
 * there if none does. `frame` < 1 (a leg the hips give no clear front) turns it only that much.
 */
function liftedBend(bend, need, frame) {
  if (riseAt(bend) >= need) return bend;
  const best = highestBend();
  if (riseAt(best) <= need) return bend + (best - bend) * frame;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    if (riseAt(bend + (best - bend) * mid) >= need) hi = mid;
    else lo = mid;
  }
  return bend + (best - bend) * hi * frame;
}

function ease(kind, t) {
  if (kind === 1) return t * t;
  if (kind === 2) return 1 - (1 - t) * (1 - t);
  if (kind === 3) return t * t * (3 - 2 * t);
  return t;
}

export class Death {
  constructor() {
    this.active = false;
    this.t = 0;
    this.speed = 1;
    this.count = 0;
    this.keys = new Float64Array(MAX_KEYS * N);
    /** Model axis the body falls along and its sign ('z' +1 = backward, 'x' +1 = to its right, '' = on the spot). */
    this.axis = 'z';
    this.sign = 1;
    this.variant = 'back';
    /** Extra root yaw (radians) that lines the fall up with the shot, applied over the first moments. */
    this.yawOffset = 0;
    this.startPelvisY = 1;
    this.plantL = new THREE.Vector3();
    this.plantR = new THREE.Vector3();
    /** How firmly each foot is planted (1 on the ground at death, 0 for one in the air: it is not held). */
    this.holdL = 1;
    this.holdR = 1;
    /** How far the body is held up on its knees (metres over its keyed height): see update(). */
    this.kneeLift = 0;
    /** The body's height the frame before: a knee holds it up there, it never pushes it higher. */
    this.bodyY = 1;
    /** Each knee's bend angle (radians, 0 = the hips' front .. KNEE_OUT = out to its side): it turns, never jumps. */
    this.bendL = 0;
    this.bendR = 0;
    /** The direction each knee was last bent toward (model space): it stands in while the hips cannot tell a front. */
    this.poleL = new THREE.Vector3(0, 0, -1);
    this.poleR = new THREE.Vector3(0, 0, -1);
    this.done = false;
  }

  /** Total length of the fall in seconds. */
  get duration() {
    return this.count ? this.keys[(this.count - 1) * N + F.t] / this.speed : 0;
  }

  /**
   * @param {'back'|'front'|'side'|'crumple'} variant
   * @param {boolean} mirror fall to the left instead of the right (side, crumple) or swap the limbs (back, front)
   * @param {() => number} rnd 0..1
   * @param {import('./pose.js').Pose} pose pose at the moment of death (model space current)
   * @param {boolean} headshot
   * @param {number} [stanceL] @param {number} [stanceR] 0..1: how much each foot was on the ground in the stride
   *   (animator.js deathHold: 0 swinging, 1 planted, between as it rolls off its toes): a swinging foot is never held where it hung (gait-2: the side-step's
   *   trail foot hovers 15 cm up, low enough for the height rule to hold it, and the knee then dropped when
   *   the fall let go of it). Without them, the height alone decides.
   */
  start(variant, mirror, rnd, pose, headshot, stanceL = 1, stanceR = 1) {
    const clip = CLIPS[variant] || CLIPS.back;
    this.variant = variant;
    this.count = clip.length;
    for (let k = 0; k < clip.length; k++) {
      const o = k * N;
      this.keys.set(clip[k], o);
      if (mirror) {
        for (const [a, b, n] of SWAP) {
          for (let i = 0; i < n; i++) {
            const tmp = this.keys[o + a + i];
            this.keys[o + a + i] = this.keys[o + b + i];
            this.keys[o + b + i] = tmp;
          }
        }
        for (const f of NEGATE) this.keys[o + f] = -this.keys[o + f];
      }
      // No two bodies come to rest alike: perturb the limbs, more toward the end.
      const amt = 0.06 + 0.16 * (k / (clip.length - 1));
      for (let f = F.aLx; f <= F.lRf; f++) {
        const bend = f === F.aLe || f === F.aRe || f === F.lLk || f === F.lRk;
        const v = this.keys[o + f] + (rnd() - 0.5) * 2 * amt * (bend ? 0.8 : 1);
        this.keys[o + f] = bend ? Math.max(0.03, v) : v;
      }
      this.keys[o + F.hy] += (rnd() - 0.5) * 0.5 * (k / (clip.length - 1));
    }
    if (headshot) {
      // The lights go out at once: the head snaps and nothing braces.
      this.keys[F.hp] = variant === 'front' ? -0.55 : 0.55;
      for (const f of [F.aLx, F.aRx, F.aLz, F.aRz]) this.keys[f] *= 0.3;
    }
    this.axis = variant === 'crumple' ? '' : variant === 'side' ? 'x' : 'z';
    this.sign = variant === 'front' ? -1 : mirror && variant === 'side' ? -1 : 1;
    this.speed = (headshot ? 1.2 : 1) * (0.92 + rnd() * 0.2);
    this.t = 0;
    this.active = true;
    this.done = false;
    this.startPelvisY = pose.pelvis.y;
    this.plantL.copy(pose.mp[B.FOOT_L]);
    this.plantR.copy(pose.mp[B.FOOT_R]);
    // A foot in the air (a running stride) is not planted: held there, the body falls back over it
    // and the leg folds and swings through.
    this.holdL = (1 - cubicOf(Math.min(1, Math.max(0, (this.plantL.y - PLANT_LOW) / (PLANT_HIGH - PLANT_LOW))))) * stanceL;
    this.holdR = (1 - cubicOf(Math.min(1, Math.max(0, (this.plantR.y - PLANT_LOW) / (PLANT_HIGH - PLANT_LOW))))) * stanceR;
    // The first frame turns the knees straight to their keys (the blend from the living pose carries
    // that change); the body stands no higher than it did, and 4 cm (the keys' own cap, update()).
    this.kneeLift = 0;
    this.bodyY = pose.pelvis.y + 0.04;
    this.bendL = 0;
    this.bendR = 0;
    this.poleL.set(0, 0, -1);
    this.poleR.set(0, 0, -1);
  }

  /** Interpolated spec at the current time, into the module scratch `cur`. */
  sample() {
    const keys = this.keys;
    const t = this.t * this.speed;
    let k = 0;
    while (k < this.count - 2 && t > keys[(k + 1) * N + F.t]) k++;
    const a = k * N;
    const b = (k + 1) * N;
    const span = keys[b + F.t] - keys[a + F.t];
    const u = ease(keys[b + F.ease], Math.max(0, Math.min(1, (t - keys[a + F.t]) / span)));
    for (let i = 0; i < F.t; i++) cur[i] = keys[a + i] + (keys[b + i] - keys[a + i]) * u;
    return t >= keys[(this.count - 1) * N + F.t];
  }

  /**
   * Build the pose for this moment of the fall.
   * @param {number} dt
   * @param {import('./pose.js').Pose} pose written completely (model space and local)
   */
  update(dt, pose) {
    this.t += dt;
    this.done = this.sample();
    // A crouched or sliding soldier does not stand up to die.
    const top = this.startPelvisY + 0.04;
    pose.pelvis.set(cur[F.px], Math.min(cur[F.py], top), cur[F.pz]);
    ANG[0] = cur[F.pp];
    ANG[1] = cur[F.pw];
    ANG[2] = cur[F.pr];
    quatYXZ(pose.lq[B.PELVIS]);
    ANG[0] = cur[F.sp] / 3;
    ANG[1] = cur[F.sy] / 3;
    ANG[2] = cur[F.sr] / 3;
    quatYXZ(pose.lq[B.SPINE1]);
    pose.lq[B.SPINE2].copy(pose.lq[B.SPINE1]);
    pose.lq[B.SPINE3].copy(pose.lq[B.SPINE1]);
    ANG[0] = cur[F.hp] * 0.4;
    ANG[1] = cur[F.hy] * 0.4;
    ANG[2] = cur[F.hr] * 0.4;
    quatYXZ(pose.lq[B.NECK]);
    ANG[0] = cur[F.hp] * 0.6;
    ANG[1] = cur[F.hy] * 0.6;
    ANG[2] = cur[F.hr] * 0.6;
    quatYXZ(pose.lq[B.HEAD]);
    pose.lq[B.CLAV_L].identity();
    pose.lq[B.CLAV_R].identity();
    this.limbLocal(pose, F.aLx, -1, B.UPARM_L, B.ELBOW_L, B.LOARM_L, 1);
    this.limbLocal(pose, F.aRx, 1, B.UPARM_R, B.ELBOW_R, B.LOARM_R, 1);
    this.keyLegs(pose);
    // Limp hands: slightly curled toward the forearm.
    ANG[0] = 0.25;
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[B.HAND_L]);
    ANG[0] = 0.25;
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[B.HAND_R]);
    pose.fkRange(0, B.FOOT_R);

    // Keep the trunk out of the floor: lift the whole body by the worst offender.
    const lift = Math.max(
      0,
      0.07 - pose.mp[B.HEAD].y,
      0.1 - pose.mp[B.SPINE3].y,
      0.1 - pose.mp[B.PELVIS].y,
      0.075 - pose.mp[B.UPARM_L].y,
      0.075 - pose.mp[B.UPARM_R].y,
      0.09 - pose.mp[B.THIGH_L].y,
      0.09 - pose.mp[B.THIGH_R].y,
    );
    if (lift > 0) {
      pose.pelvis.y += lift;
      pose.fkRange(0, B.FOOT_R);
    }
    const plant = cur[F.plant];
    const settle = cur[F.settle];
    this.groundLeg(pose, dt, B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L, this.plantL, plant * this.holdL, settle);
    this.groundLeg(pose, dt, B.THIGH_R, B.KNEE_R, B.SHIN_R, B.FOOT_R, this.plantR, plant * this.holdR, settle);
    // A solved knee can still come down lower than its key (a held foot folds the leg tighter): the
    // body is held up on it, by as much as the knee is under, but never pushed up: no higher than it
    // was the frame before (nor than it stood at death), and let back down to its keys no faster than
    // KNEE_DROP. The legs are then keyed and solved again from there (their bends have already turned),
    // and a knee still under the floor swings up out of it (groundLeg).
    const keyedY = pose.pelvis.y;
    const short = KNEE_FLOOR - Math.min(pose.mp[B.SHIN_L].y, pose.mp[B.SHIN_R].y);
    if (this.kneeLift - this.kneeLift !== 0) this.kneeLift = 0;
    let hold = Math.max(short, this.kneeLift - KNEE_DROP * dt);
    // (A non-finite height the frame before caps nothing for a frame: it is written again below.)
    const cap = Math.min(this.bodyY, top) - keyedY;
    if (hold > cap) hold = cap;
    if (hold < 0) hold = 0;
    this.kneeLift = hold;
    if (hold > 0 || short > 0) {
      pose.pelvis.y = keyedY + hold;
      this.keyLegs(pose);
      pose.fkRange(0, B.FOOT_R);
      this.groundLeg(pose, 0, B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L, this.plantL, plant * this.holdL, settle, true);
      this.groundLeg(pose, 0, B.THIGH_R, B.KNEE_R, B.SHIN_R, B.FOOT_R, this.plantR, plant * this.holdR, settle, true);
    }
    this.bodyY = pose.pelvis.y;
    this.groundArm(pose, B.UPARM_L, B.ELBOW_L, B.LOARM_L, B.HAND_L, settle);
    this.groundArm(pose, B.UPARM_R, B.ELBOW_R, B.LOARM_R, B.HAND_R, settle);
  }

  /** The legs and feet as keyed (local rotations). */
  keyLegs(pose) {
    this.limbLocal(pose, F.lLx, -1, B.THIGH_L, B.KNEE_L, B.SHIN_L, -1);
    this.limbLocal(pose, F.lRx, 1, B.THIGH_R, B.KNEE_R, B.SHIN_R, -1);
    ANG[0] = cur[F.lLf];
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[B.FOOT_L]);
    ANG[0] = cur[F.lRf];
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[B.FOOT_R]);
  }

  /** Keyed limb: swing of the upper segment (euler ZXY, mirrored by `side`) and the bend of the joint. */
  limbLocal(pose, base, side, upper, helper, lower, bendSign) {
    ANG[0] = cur[base];
    ANG[1] = cur[base + 1] * side;
    ANG[2] = cur[base + 2] * side;
    quatZXY(pose.lq[upper]);
    const bend = cur[base + 3] * bendSign;
    ANG[0] = bend * 0.5;
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[helper]);
    ANG[0] = bend;
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[lower]);
  }

  /**
   * A leg of the fall: the ankle goes to the keyed ankle (held where it stood while `plant`, eased
   * onto the floor by `settle`), on its own side of the hips' mid-plane; the knee bends at this leg's
   * bend angle (see KNEE_OUT), turned toward the keyed knee, and stays off the floor. `final`: the
   * body's height is settled (update()), a knee still under the floor swings up out of it.
   */
  groundLeg(pose, dt, thigh, knee, shin, foot, planted, plant, settle, final = false) {
    const left = thigh === B.THIGH_L;
    const side = left ? -1 : 1;
    _v.copy(pose.mp[foot]);
    if (plant > 0) _v.lerp(planted, plant);
    if (_v.y < ANKLE_FLOOR) _v.y = ANKLE_FLOOR;
    // Settling pulls a low ankle onto the floor: fully from 0.3 m down, fading out by 0.4 m.
    if (settle > 0 && _v.y < 0.4) _v.y += (ANKLE_FLOOR - _v.y) * settle * Math.min(1, (0.4 - _v.y) / 0.1);
    // Never across the hips' mid-plane: a leg does not cross over the other one. The ankle is pushed
    // back level with the floor, along the level part of the hips' axis, all the way while the hips lie
    // within 30 degrees of level. Rolled further onto its side the body lets its upper foot come down
    // onto the floor or the other leg, across the plane, instead of holding it up in the air.
    _right.set(1, 0, 0).applyQuaternion(pose.mq[B.PELVIS]);
    const P = pose.mp[B.PELVIS];
    const over = MID_GAP - side * ((_v.x - P.x) * _right.x + (_v.y - P.y) * _right.y + (_v.z - P.z) * _right.z);
    if (over > 0) {
      const level = 1 - _right.y * _right.y;
      const push = (side * over) / (level > 0.75 ? level : 0.75);
      _v.x += _right.x * push;
      _v.z += _right.z * push;
    }
    _hip.copy(pose.mp[thigh]);
    // A target that comes back within reach of a straight leg bends the knee out fast (near full
    // stretch the knee's offset changes fastest with the reach): the last LEG_SOFT of the reach is
    // eased into, as an arm's is (ARM_SOFT, pose.js), so the knee comes out over a few frames.
    _axis.subVectors(_v, _hip);
    const far = _axis.length();
    const most = (LEN.thigh + LEN.shin) * 0.998;
    if (far > most - LEG_SOFT) _v.copy(_hip).addScaledVector(_axis, (most - LEG_SOFT * Math.exp(-(far - most + LEG_SOFT) / LEG_SOFT)) / far);
    legFrame(side);
    const frame = LEG[0];
    // (solveLimb's reach: never folded tighter than 0.16 m, never quite straight.)
    const reach = Math.min(Math.max(LEG[1], 0.16), (LEN.thigh + LEN.shin) * 0.998);
    // The bend turns toward where the keyed knee asks (a keyed knee near the leg's line asks nothing),
    // and where that would put the knee into the floor, toward the bend that lifts it highest, just as
    // far as keeps it out (as a leg lying on its side folds flat along the floor).
    let bend = left ? this.bendL : this.bendR;
    // (A non-finite bend, from a non-finite pose at death, starts over straight ahead.)
    if (bend - bend !== 0) bend = 0;
    const keyed = bendOf(pose.mp[shin]);
    let target = bend + (keyed - bend) * frame * cubicOf(Math.min(1, LEG[1] / 0.06));
    const half = reach * 0.5;
    const offset = Math.sqrt(Math.max(0, LEN.thigh * LEN.thigh - half * half));
    if (frame > 0 && offset > 1e-4) target = liftedBend(target, (KNEE_FLOOR + 0.01 - _hip.y - _axis.y * half) / offset, frame);
    // (On the first frame it starts at its target: the blend from the living pose carries that change.)
    const turn = this.t > dt + 1e-9 ? (KNEE_SPEED * dt) / (offset > 0.1 ? offset : 0.1) : Infinity;
    bend += target - bend > turn ? turn : target - bend < -turn ? -turn : target - bend;
    if (left) this.bendL = bend;
    else this.bendR = bend;
    const memory = left ? this.poleL : this.poleR;
    if (memory.x + memory.y + memory.z - (memory.x + memory.y + memory.z) !== 0) memory.set(0, 0, -1);
    aim(bend, memory, frame);
    _q.copy(pose.lq[foot]);
    solveLimb(pose, thigh, knee, shin, foot, _v, _pole, false);
    memory.copy(_pole);
    // Still in the floor (no bend in its range lifts it out): the thigh swings up about the hip, on its
    // own heading (steadied by the way the knee bends), until the knee is on the floor, and the shin
    // still points at the ankle target. It grows from nothing with how deep the knee would go (and
    // tilts the bend by a degree or so).
    const K = pose.mp[shin];
    if (final && K.y < KNEE_FLOOR) {
      let hx = K.x - _hip.x + 0.1 * _pole.x;
      let hz = K.z - _hip.z + 0.1 * _pole.z;
      const hl = Math.sqrt(hx * hx + hz * hz);
      if (hl > 1e-6) {
        hx /= hl;
        hz /= hl;
        const c = KNEE_FLOOR - _hip.y;
        const rh = Math.sqrt(Math.max(0, LEN.thigh * LEN.thigh - c * c));
        _pole.set(hx * rh, c, hz * rh);
        _across.copy(_hip).add(_pole);
        _v.sub(_across);
        const vl = _v.length();
        if (vl > 1e-6) _v.multiplyScalar(LEN.shin / vl).add(_across);
        else _v.copy(_across).y -= LEN.shin;
        solveLimb(pose, thigh, knee, shin, foot, _v, _pole, false);
      }
    }
    pose.mq[foot].copy(pose.mq[shin]).multiply(_q);
    // Toes and heel stay above the floor too.
    _v.set(0, -0.1, -0.2).applyQuaternion(pose.mq[foot]);
    if (pose.mp[foot].y + _v.y < 0.0) {
      const up = Math.min(0.9, -(pose.mp[foot].y + _v.y) / 0.2);
      ANG[0] = up;
      ANG[1] = 0;
      ANG[2] = 0;
      quatYXZ(_q);
      pose.mq[foot].multiply(_q);
    }
    pose.toLocal(thigh);
    pose.toLocal(knee);
    pose.toLocal(shin);
    pose.toLocal(foot);
  }

  groundArm(pose, upper, elbow, lower, hand, settle) {
    _v.copy(pose.mp[hand]);
    const floor = 0.045;
    if (_v.y < floor) _v.y = floor;
    if (settle > 0 && _v.y < 0.32) _v.y += (floor - _v.y) * settle;
    _pole.copy(pose.mp[lower]);
    if (_pole.y < 0.06) _pole.y = 0.06;
    _pole.sub(pose.mp[upper]);
    _q.copy(pose.lq[hand]);
    solveLimb(pose, upper, elbow, lower, hand, _v, _pole, true);
    if (pose.mp[lower].y < 0.055) {
      // The elbow came out under the floor: swing it up round the shoulder-wrist line.
      _pole.y = Math.abs(_pole.y) + _pole.length() + 0.2;
      solveLimb(pose, upper, elbow, lower, hand, _v, _pole, true);
    }
    pose.mq[hand].copy(pose.mq[lower]).multiply(_q);
    pose.toLocal(upper);
    pose.toLocal(elbow);
    pose.toLocal(lower);
    pose.toLocal(hand);
  }
}

/** Variants a fall can use, for previews and tests. */
export const DEATH_VARIANTS = Object.freeze(['back', 'front', 'side', 'crumple']);
