// Pose storage and the kinematics the animator runs every frame: forward
// kinematics in model space, an analytic two-bone solver for arms and legs and
// the write-back into the bones. Everything works on preallocated objects.

import * as THREE from 'three';
import { lerp } from '../../../../shared/math.js';
import { BONE_COUNT, BONE_PARENT, REST, LEN } from './rig.js';

const _a = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);

/** Result of the last solveLimb() call. */
export const ikResult = { miss: 0 };

export class Pose {
  constructor() {
    /** Local rotations (bind = identity). */
    this.lq = [];
    /** Model-space rotations and joint positions. */
    this.mq = [];
    this.mp = [];
    for (let i = 0; i < BONE_COUNT; i++) {
      this.lq.push(new THREE.Quaternion());
      this.mq.push(new THREE.Quaternion());
      this.mp.push(new THREE.Vector3(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]));
    }
    /** Pelvis position in model space (the only bone that translates). */
    this.pelvis = new THREE.Vector3(REST[0], REST[1], REST[2]);
  }

  /** Model-space transform of bone `i` from its local rotation (its parent must be current). */
  fk(i) {
    const parent = BONE_PARENT[i];
    if (parent < 0) {
      this.mq[i].copy(this.lq[i]);
      this.mp[i].copy(this.pelvis);
      return;
    }
    this.mq[i].multiplyQuaternions(this.mq[parent], this.lq[i]);
    this.mp[i].set(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]).applyQuaternion(this.mq[parent]).add(this.mp[parent]);
  }

  /** fk() for bones from..to inclusive (table order is parents first). */
  fkRange(from, to) {
    for (let i = from; i <= to; i++) this.fk(i);
  }

  /** Model-space joint position only (its rotation is about to be solved). */
  place(i) {
    const parent = BONE_PARENT[i];
    this.mp[i].set(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]).applyQuaternion(this.mq[parent]).add(this.mp[parent]);
  }

  /** Local rotation of bone `i` from its model-space rotation. */
  toLocal(i) {
    const parent = BONE_PARENT[i];
    if (parent < 0) this.lq[i].copy(this.mq[i]);
    else this.lq[i].copy(this.mq[parent]).conjugate().multiply(this.mq[i]);
  }

  copy(other) {
    for (let i = 0; i < BONE_COUNT; i++) {
      this.lq[i].copy(other.lq[i]);
      this.mq[i].copy(other.mq[i]);
      this.mp[i].copy(other.mp[i]);
    }
    this.pelvis.copy(other.pelvis);
    return this;
  }

  /** Write the local transforms into the bones' matrices. */
  apply(bones) {
    for (let i = 0; i < BONE_COUNT; i++) {
      const bone = bones[i];
      if (i === 0) _a.copy(this.pelvis);
      else _a.set(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]);
      bone.matrix.compose(_a, this.lq[i], ONE);
    }
  }
}

/**
 * Angles for quatYXZ() / quatZXY(): pitch (x), yaw (y), roll (z). The per-frame code writes
 * them here instead of passing them: a float handed to a function that the
 * optimiser does not inline is boxed on every call (CONTRACT 2.5).
 *
 * For the same reason the quaternion helpers below do not call `q.set(x, y, z, w)`: they do
 * what it does (write the four components, then notify), which passes no float to anything.
 * `_x.._w` and `_onChangeCallback` are how three.js r187 stores a Quaternion; the animator
 * test compares these helpers with three's own conversions, so an upgrade that changes that
 * shows up there.
 */
export const ANG = new Float64Array(3);

/** q = roll(z) * pitch(x) * yaw(y) (euler order 'ZXY') from the angles in ANG: limbs keyed as swing then twist. */
export function quatZXY(q) {
  const c1 = Math.cos(ANG[0] * 0.5);
  const s1 = Math.sin(ANG[0] * 0.5);
  const c2 = Math.cos(ANG[1] * 0.5);
  const s2 = Math.sin(ANG[1] * 0.5);
  const c3 = Math.cos(ANG[2] * 0.5);
  const s3 = Math.sin(ANG[2] * 0.5);
  q._x = s1 * c2 * c3 - c1 * s2 * s3;
  q._y = c1 * s2 * c3 + s1 * c2 * s3;
  q._z = c1 * c2 * s3 + s1 * s2 * c3;
  q._w = c1 * c2 * c3 - s1 * s2 * s3;
  q._onChangeCallback();
  return q;
}

/** q = yaw * pitch * roll (euler order 'YXZ') from the angles in ANG. */
export function quatYXZ(q) {
  const c1 = Math.cos(ANG[0] * 0.5);
  const s1 = Math.sin(ANG[0] * 0.5);
  const c2 = Math.cos(ANG[1] * 0.5);
  const s2 = Math.sin(ANG[1] * 0.5);
  const c3 = Math.cos(ANG[2] * 0.5);
  const s3 = Math.sin(ANG[2] * 0.5);
  q._x = s1 * c2 * c3 + c1 * s2 * s3;
  q._y = c1 * s2 * c3 - s1 * c2 * s3;
  q._z = c1 * c2 * s3 - s1 * s2 * c3;
  q._w = c1 * c2 * c3 + s1 * s2 * s3;
  q._onChangeCallback();
  return q;
}

/** Columns x, y, z of a rotation for quatFromBasis(), passed through a scratch like ANG. */
export const BASIS = new Float64Array(9);

/** q = the rotation whose columns are in BASIS (orthonormal). */
export function quatFromBasis(q) {
  const m11 = BASIS[0];
  const m21 = BASIS[1];
  const m31 = BASIS[2];
  const m12 = BASIS[3];
  const m22 = BASIS[4];
  const m32 = BASIS[5];
  const m13 = BASIS[6];
  const m23 = BASIS[7];
  const m33 = BASIS[8];
  const trace = m11 + m22 + m33;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    q._x = (m32 - m23) * s;
    q._y = (m13 - m31) * s;
    q._z = (m21 - m12) * s;
    q._w = 0.25 / s;
    q._onChangeCallback();
    return q;
  }
  if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    q._x = 0.25 * s;
    q._y = (m12 + m21) / s;
    q._z = (m13 + m31) / s;
    q._w = (m32 - m23) / s;
    q._onChangeCallback();
    return q;
  }
  if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    q._x = (m12 + m21) / s;
    q._y = 0.25 * s;
    q._z = (m23 + m32) / s;
    q._w = (m13 - m31) / s;
    q._onChangeCallback();
    return q;
  }
  const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
  q._x = (m13 + m31) / s;
  q._y = (m23 + m32) / s;
  q._z = 0.25 * s;
  q._w = (m21 - m12) / s;
  q._onChangeCallback();
  return q;
}

/** The last stretch of an arm's reach (m) that solveLimb eases into instead of clamping at. */
export const ARM_SOFT = 0.02;

/**
 * Two-bone IK in model space. The upper joint position `pose.mp[upper]` must
 * be current. Writes the model-space rotations of `upper`, `helper` (half the
 * bend) and `lower`, and the positions of `helper`, `lower` and `end`.
 * Plain scalar maths throughout: nothing here can box a float.
 * @param {Pose} pose
 * @param {number} upper @param {number} helper @param {number} lower @param {number} end bone indices
 * @param {THREE.Vector3} target where the end joint should be
 * @param {THREE.Vector3} pole direction the middle joint points (need not be perpendicular)
 * @param {boolean} arm true: an arm (bends like an elbow, pole = behind the limb at rest); false: a leg (bends like a knee).
 *   The segment lengths follow from it; they are not parameters because a float argument would be boxed.
 * How far the target was out of reach is left in `ikResult.miss` (0 when reached): returning the
 * float would box it on every call (CONTRACT 2.5).
 */
export function solveLimb(pose, upper, helper, lower, end, target, pole, arm) {
  const l1 = arm ? LEN.upperArm : LEN.thigh;
  const l2 = arm ? LEN.lowerArm : LEN.shin;
  const A = pose.mp[upper];
  const ox = A.x;
  const oy = A.y;
  const oz = A.z;
  // Unit reach direction a and its length d.
  let ax = target.x - ox;
  let ay = target.y - oy;
  let az = target.z - oz;
  let d = Math.sqrt(ax * ax + ay * ay + az * az);
  if (d < 1e-5) {
    ax = 0;
    ay = -1;
    az = 0;
    d = 1e-5;
  } else {
    ax /= d;
    ay /= d;
    az /= d;
  }
  // Never fully straight and never folded flat: the hinge stays defined.
  const max = (l1 + l2) * 0.998;
  // (A knee folds to about 155 degrees: a foot that comes closer to the hip than that is held off.)
  const min = arm ? Math.abs(l1 - l2) + 0.02 : 0.16;
  let dc = d > max ? max : d < min ? min : d;
  // An arm eases into its lockout instead of hitting it: the last ARM_SOFT of reach is approached
  // asymptotically, so a hand target that comes back inside reach bends the elbow out over a few
  // frames, not 5 cm in one (near full stretch the elbow's offset changes fastest with the reach).
  if (arm && d > max - ARM_SOFT) dc = max - ARM_SOFT * Math.exp(-(d - max + ARM_SOFT) / ARM_SOFT);
  // Pole made perpendicular to the reach.
  let k = pole.x * ax + pole.y * ay + pole.z * az;
  let px = pole.x - ax * k;
  let py = pole.y - ay * k;
  let pz = pole.z - az * k;
  let pl = px * px + py * py + pz * pz;
  if (pl < 1e-8) {
    const sz = arm ? 1 : -1;
    px = -ax * az * sz;
    py = -ay * az * sz;
    pz = sz - az * az * sz;
    pl = px * px + py * py + pz * pz;
    if (pl < 1e-8) {
      px = 1 - ax * ax;
      py = -ay * ax;
      pz = -az * ax;
      pl = px * px + py * py + pz * pz;
    }
  }
  pl = 1 / Math.sqrt(pl);
  px *= pl;
  py *= pl;
  pz *= pl;
  const d1 = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc);
  const hh = Math.sqrt(Math.max(0, l1 * l1 - d1 * d1));
  // Middle joint, end joint.
  const kx = ox + ax * d1 + px * hh;
  const ky = oy + ay * d1 + py * hh;
  const kz = oz + az * d1 + pz * hh;
  const ex = ox + ax * dc;
  const ey = oy + ay * dc;
  const ez = oz + az * dc;
  // Hinge axis: a x p for a knee, p x a for an elbow.
  const sign = arm ? -1 : 1;
  const hx = (ay * pz - az * py) * sign;
  const hy = (az * px - ax * pz) * sign;
  const hz = (ax * py - ay * px) * sign;
  // Upper segment: x = hinge, y = toward the upper joint, z = x cross y.
  let yx = (ox - kx) / l1;
  let yy = (oy - ky) / l1;
  let yz = (oz - kz) / l1;
  BASIS[0] = hx;
  BASIS[1] = hy;
  BASIS[2] = hz;
  BASIS[3] = yx;
  BASIS[4] = yy;
  BASIS[5] = yz;
  BASIS[6] = hy * yz - hz * yy;
  BASIS[7] = hz * yx - hx * yz;
  BASIS[8] = hx * yy - hy * yx;
  quatFromBasis(pose.mq[upper]);
  let v = pose.mp[lower];
  v.x = kx;
  v.y = ky;
  v.z = kz;
  v = pose.mp[helper];
  v.x = kx;
  v.y = ky;
  v.z = kz;
  v = pose.mp[end];
  v.x = ex;
  v.y = ey;
  v.z = ez;
  // Lower segment.
  yx = (kx - ex) / l2;
  yy = (ky - ey) / l2;
  yz = (kz - ez) / l2;
  BASIS[3] = yx;
  BASIS[4] = yy;
  BASIS[5] = yz;
  BASIS[6] = hy * yz - hz * yy;
  BASIS[7] = hz * yx - hx * yz;
  BASIS[8] = hx * yy - hy * yx;
  quatFromBasis(pose.mq[lower]);
  pose.mq[helper].copy(pose.mq[upper]);
  BLEND[0] = 0.5;
  slerpBy(pose.mq[helper], pose.mq[lower]);
  ikResult.miss = d - dc;
}

/** Blend factor for slerpBy() and lerpBy(), passed through a scratch like ANG. */
export const BLEND = new Float64Array(1);

/** q = slerp(q, b, BLEND[0]). */
export function slerpBy(q, b) {
  const t = BLEND[0];
  let x = b.x;
  let y = b.y;
  let z = b.z;
  let w = b.w;
  let cos = q.x * x + q.y * y + q.z * z + q.w * w;
  if (cos < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
    cos = -cos;
  }
  let s0 = 1 - t;
  let s1 = t;
  if (cos < 0.9995) {
    const theta = Math.acos(cos);
    const sin = Math.sin(theta);
    s0 = Math.sin(s0 * theta) / sin;
    s1 = Math.sin(t * theta) / sin;
  }
  x = q.x * s0 + x * s1;
  y = q.y * s0 + y * s1;
  z = q.z * s0 + z * s1;
  w = q.w * s0 + w * s1;
  const n = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  q._x = x * n;
  q._y = y * n;
  q._z = z * n;
  q._w = w * n;
  q._onChangeCallback();
  return q;
}

/** v = lerp(v, b, BLEND[0]). */
export function lerpBy(v, b) {
  const t = BLEND[0];
  v.x += (b.x - v.x) * t;
  v.y += (b.y - v.y) * t;
  v.z += (b.z - v.z) * t;
  return v;
}

// Scalar helpers. Each is at most 27 bytes of bytecode, the size V8 always inlines whatever the
// caller's inlining budget: called like this they never box a float (see ANG above).
/** a -> b by t. */
export { lerp };
/** Clamp to 0..1. */
export const sat = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
/** Smoothstep polynomial on an already clamped t. */
export const cubic = (t) => t * t * (3 - 2 * t);
/** Smoothstep of t over 0..1. */
export const smooth = (t) => cubic(sat(t));
/** 0..1 as t goes from a to b (linear, clamped). */
export const ramp = (t, a, b) => sat((t - a) / (b - a));
/** What is left of a difference after dt seconds of exponential approach at `rate` per second: lerp(target, current, decay(rate, dt)). */
export const decay = (rate, dt) => Math.exp(-rate * dt);
/**
 * Longest step (seconds) a spring of the animation (the recoil and flinch of gestures.js, the
 * landing of locomotion.js) is integrated in; a longer frame is cut into equal steps. One step of
 * semi-implicit Euler per frame diverges once a frame is long enough: the recoil (stiffness 900,
 * damping 36) past 37.7 ms, the flinch (420, 20) past 61 ms, the landing (160, 17) past 84 ms. A
 * soldier beyond 45 m is posed every other frame (remotePlayers.js), so at 40 fps its frames are
 * 50 ms: the kick grew 2.4 times a frame, folded and spun the spine (it takes kick * 0.012 of
 * pitch) and overflowed into NaN arms and an invisible gun.
 */
export const SPRING_STEP = 1 / 50;

