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
import { B } from './rig.js';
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
const _saved = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _hip = new THREE.Vector3();
const cur = new Float64Array(N);
/**
 * A keyed knee this close to the thigh-foot line (metres) is not a bend hint: the perpendicular
 * is noise and its sign flips between frames. The body's knee-forward axis stands in on the
 * first frame (the rig faces -Z, so knees bend toward -Z).
 */
const POLE_DEGEN = 0.05;
const KNEE_FORWARD = new THREE.Vector3(0, 0.25, -1);
/**
 * How far to the front of the hips a knee's bend must lean at least: the cosine of 70 degrees off the
 * hips' own hinge (their left-right axis). A knee bends to the body's front whichever way the body
 * lies: down to the floor when it falls on its face, up when it lies on its back.
 */
const KNEE_AHEAD = 0.34;
const _right = new THREE.Vector3();
const _front = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _across = new THREE.Vector3();

/**
 * Turn the bend hint `_pole` of the leg from `_hip` to the foot target `_v` so that the knee bends
 * to the front of the hips (KNEE_AHEAD): a keyed knee behind the hip-foot line, or one the floor lift
 * swung up and over, used to bend the leg backwards. The hint keeps its sideways lean.
 */
function kneeAhead(pose) {
  _axis.subVectors(_v, _hip);
  const d = _axis.length();
  if (d < 1e-6) return;
  _axis.multiplyScalar(1 / d);
  // solveLimb bends a knee about a x pole: the hips' right for a knee that bends ahead, so ahead is right x a.
  _right.set(1, 0, 0).applyQuaternion(pose.mq[B.PELVIS]);
  _front.crossVectors(_right, _axis);
  const fl = _front.length();
  // (A leg along the hips' own axis has no front to bend to.)
  if (fl < 1e-4) return;
  _front.multiplyScalar(1 / fl);
  _across.copy(_pole).addScaledVector(_axis, -_axis.dot(_pole));
  const al = _across.length();
  if (al < 1e-8) {
    _pole.copy(_front);
    return;
  }
  _across.multiplyScalar(1 / al);
  const ahead = _across.dot(_front);
  if (ahead >= KNEE_AHEAD) return;
  _across.addScaledVector(_front, -ahead);
  const side = _across.length();
  if (side < 1e-6) _pole.copy(_front);
  else _pole.copy(_front).multiplyScalar(KNEE_AHEAD).addScaledVector(_across, Math.sqrt(1 - KNEE_AHEAD * KNEE_AHEAD) / side);
}

/** solveLimb for a leg of the fall, its hint first turned to the front of the hips (kneeAhead). */
function solveKnee(pose, thigh, knee, shin, foot) {
  kneeAhead(pose);
  solveLimb(pose, thigh, knee, shin, foot, _v, _pole, false);
}

/** Length of `_pole` perpendicular to the hip → foot-target line. */
function poleGap() {
  const ax = _v.x - _hip.x;
  const ay = _v.y - _hip.y;
  const az = _v.z - _hip.z;
  const d2 = ax * ax + ay * ay + az * az;
  let px = _pole.x;
  let py = _pole.y;
  let pz = _pole.z;
  if (d2 > 1e-10) {
    const k = (px * ax + py * ay + pz * az) / d2;
    px -= ax * k;
    py -= ay * k;
    pz -= az * k;
  }
  return Math.hypot(px, py, pz);
}

/** Sign of a knee's offset along model forward (0, 0, -1). Positive is the rig's knee-forward. */
function kneeSign(pose, thigh, shin, foot) {
  const H = pose.mp[thigh];
  const K = pose.mp[shin];
  const F = pose.mp[foot];
  const ax = F.x - H.x;
  const ay = F.y - H.y;
  const az = F.z - H.z;
  const d2 = ax * ax + ay * ay + az * az || 1;
  const t = ((K.x - H.x) * ax + (K.y - H.y) * ay + (K.z - H.z) * az) / d2;
  const s = -(K.z - H.z - az * t);
  return s < 0 ? -1 : 1;
}

/** Sign of the solved knee's offset along model forward (0, 0, -1). `_v` is still the foot target. */
function bendSide(pose, thigh, shin) {
  const H = pose.mp[thigh];
  const K = pose.mp[shin];
  const ax = _v.x - H.x;
  const ay = _v.y - H.y;
  const az = _v.z - H.z;
  const d2 = ax * ax + ay * ay + az * az || 1;
  const t = ((K.x - H.x) * ax + (K.y - H.y) * ay + (K.z - H.z) * az) / d2;
  return -(K.z - H.z - az * t);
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
    /** Last accepted leg pole, so a degenerate keyed knee cannot flip the bend side. */
    this.poleL = new THREE.Vector3();
    this.poleR = new THREE.Vector3();
    this.poleKnownL = false;
    this.poleKnownR = false;
    /** Bend side at the moment of death (+1 = model forward). Held through the blend. */
    this.sideL = 1;
    this.sideR = 1;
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
   */
  start(variant, mirror, rnd, pose, headshot) {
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
    this.poleL.set(0, 0, 0);
    this.poleR.set(0, 0, 0);
    this.poleKnownL = false;
    this.poleKnownR = false;
    // The side the knees already had. The blend must not swing a bent knee to the other side.
    this.sideL = kneeSign(pose, B.THIGH_L, B.SHIN_L, B.FOOT_L);
    this.sideR = kneeSign(pose, B.THIGH_R, B.SHIN_R, B.FOOT_R);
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
    this.limbLocal(pose, F.lLx, -1, B.THIGH_L, B.KNEE_L, B.SHIN_L, -1);
    this.limbLocal(pose, F.lRx, 1, B.THIGH_R, B.KNEE_R, B.SHIN_R, -1);
    // Limp hands: slightly curled toward the forearm.
    ANG[0] = 0.25;
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[B.HAND_L]);
    ANG[0] = 0.25;
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[B.HAND_R]);
    ANG[0] = cur[F.lLf];
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[B.FOOT_L]);
    ANG[0] = cur[F.lRf];
    ANG[1] = 0;
    ANG[2] = 0;
    quatYXZ(pose.lq[B.FOOT_R]);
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
    this.groundLeg(pose, B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L, this.plantL, plant, settle);
    this.groundLeg(pose, B.THIGH_R, B.KNEE_R, B.SHIN_R, B.FOOT_R, this.plantR, plant, settle);
    this.groundArm(pose, B.UPARM_L, B.ELBOW_L, B.LOARM_L, B.HAND_L, settle);
    this.groundArm(pose, B.UPARM_R, B.ELBOW_R, B.LOARM_R, B.HAND_R, settle);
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

  groundLeg(pose, thigh, knee, shin, foot, planted, plant, settle) {
    const ankle = pose.mp[foot];
    _v.copy(ankle);
    if (plant > 0) _v.lerp(planted, plant);
    const floor = 0.075;
    if (_v.y < floor) _v.y = floor;
    if (settle > 0 && _v.y < 0.3) _v.y += (floor - _v.y) * settle;
    // Bend toward where the keyed knee is, but never through the floor. When that knee sits on
    // the thigh-foot line the hint's sign is noise: keep this leg's last pole (knee-forward on
    // the first frame) so the bend side cannot flip for a frame.
    _hip.copy(pose.mp[thigh]);
    _pole.copy(pose.mp[shin]);
    if (_pole.y < 0.09) _pole.y = 0.09;
    _pole.sub(_hip);
    const left = thigh === B.THIGH_L;
    const memory = left ? this.poleL : this.poleR;
    const known = left ? this.poleKnownL : this.poleKnownR;
    const weak = poleGap() < POLE_DEGEN;
    if (weak) {
      if (known) _pole.copy(memory);
      else _pole.copy(KNEE_FORWARD);
    }
    _q.copy(pose.lq[foot]);
    solveKnee(pose, thigh, knee, shin, foot);
    // Remember the pole that aimed this solve. The floor lift below is a one-frame correction;
    // storing the lifted pole makes the next weak frame lift it again and the knee climbs.
    if (left) this.poleKnownL = true;
    else this.poleKnownR = true;
    memory.copy(_pole);
    if (pose.mp[shin].y < 0.08) {
      _saved.copy(_pole);
      const before = bendSide(pose, thigh, shin);
      _pole.y = Math.abs(_pole.y) + _pole.length() + 0.2;
      solveKnee(pose, thigh, knee, shin, foot);
      // The lift swings the pole up. On a weak hint that swing is the flip: put the pole back.
      if (weak && bendSide(pose, thigh, shin) * before < 0) {
        _pole.copy(_saved);
        solveKnee(pose, thigh, knee, shin, foot);
      }
    }
    // The blend slerps the living knee into this one for 0.24 s. A bent knee on the other side
    // swings across as the weight passes halfway, which reads as a one-frame flip.
    const want = left ? this.sideL : this.sideR;
    if (this.t <= 0.3 && bendSide(pose, thigh, shin) * want < 0) {
      _pole.set(0, 0.25, want > 0 ? -1 : 1);
      solveKnee(pose, thigh, knee, shin, foot);
      if (pose.mp[shin].y < 0.08) {
        _saved.copy(_pole);
        _pole.y = Math.abs(_pole.y) + _pole.length() + 0.2;
        solveKnee(pose, thigh, knee, shin, foot);
        if (bendSide(pose, thigh, shin) * want < 0) {
          _pole.copy(_saved);
          solveKnee(pose, thigh, knee, shin, foot);
        }
      }
      // Direction only. A kept lift's inflated y would be lifted again next frame.
      memory.copy(_pole);
      const ml = memory.length();
      if (ml > 1e-8) memory.multiplyScalar(1 / ml);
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
