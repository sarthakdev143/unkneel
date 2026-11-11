// Small numeric helpers of the first-person rig: easing curves, damped
// springs, keyframe tracks and the pose containers the layers pass around.
// Nothing here allocates after module load.

import * as THREE from 'three';

export const DEG = Math.PI / 180;

export function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
export function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
/** 0..1 position of `t` inside [t0, t1], clamped. */
export function ramp(t, t0, t1) {
  if (t1 <= t0) return t >= t1 ? 1 : 0;
  return clamp01((t - t0) / (t1 - t0));
}
export function smooth(x) {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}
export function smoother(x) {
  const t = clamp01(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function easeIn(x) {
  const t = clamp01(x);
  return t * t;
}
export function easeOutCubic(x) {
  const t = 1 - clamp01(x);
  return 1 - t * t * t;
}
/** Decelerating arrival that overshoots by about `s` tenths and settles. */
export function easeOutBack(x, s = 1.4) {
  const t = clamp01(x) - 1;
  return 1 + t * t * ((s + 1) * t + s);
}
/** A single bump that peaks at `peak` (0..1 of the span) and returns to 0. */
export function bump(x, peak = 0.5) {
  const t = clamp01(x);
  if (t <= 0 || t >= 1) return 0;
  const u = t < peak ? t / peak : 1 - (t - peak) / (1 - peak);
  return u * u * (3 - 2 * u);
}

export const EASE = Object.freeze({ IO: 0, LIN: 1, IN: 2, OUT: 3, BACK: 4, SOFT: 5, SNAP: 6 });

/** Apply one of the EASE curves to a 0..1 parameter. */
export function applyEase(code, x) {
  switch (code) {
    case EASE.LIN:
      return clamp01(x);
    case EASE.IN:
      return easeIn(x);
    case EASE.OUT:
      return easeOutCubic(x);
    case EASE.BACK:
      return easeOutBack(x);
    case EASE.SOFT:
      return smoother(x);
    case EASE.SNAP: {
      // Accelerating, then a hard stop: a part hitting home.
      const t = clamp01(x);
      return t * t * t;
    }
    default:
      return smooth(x);
  }
}

/**
 * Evaluate a keyframe track. `keys` is a flat list of rows
 * `[time, v0, v1, ..., ease]` sorted by time; the ease of a row describes how
 * that key is ARRIVED at. Writes `width` values into `out`.
 * @param {ReadonlyArray<ReadonlyArray<number>>} keys
 * @param {number} t
 * @param {Float32Array | number[]} out
 * @param {number} width number of values per key
 */
export function evalTrack(keys, t, out, width) {
  const n = keys.length;
  if (n === 0) {
    for (let i = 0; i < width; i++) out[i] = 0;
    return out;
  }
  if (t <= keys[0][0]) {
    for (let i = 0; i < width; i++) out[i] = keys[0][i + 1];
    return out;
  }
  const last = keys[n - 1];
  if (t >= last[0]) {
    for (let i = 0; i < width; i++) out[i] = last[i + 1];
    return out;
  }
  let k = 1;
  while (k < n - 1 && keys[k][0] <= t) k++;
  const a = keys[k - 1];
  const b = keys[k];
  const u = applyEase(b[width + 1] || 0, (t - a[0]) / (b[0] - a[0]));
  for (let i = 0; i < width; i++) out[i] = a[i + 1] + (b[i + 1] - a[i + 1]) * u;
  return out;
}

const _scalar = [0];
/** Scalar keyframe track: rows `[time, value, ease]`. */
export function evalScalar(keys, t) {
  return evalTrack(keys, t, _scalar, 1)[0];
}

// ---------------------------------------------------------------- springs ---

/** @returns {{x: number, v: number}} */
export function spring() {
  return { x: 0, v: 0 };
}

/**
 * Damped spring toward `target` (stiffness k in 1/s², damping c in 1/s),
 * sub-stepped so a slow frame cannot blow it up.
 */
export function springStep(s, target, k, c, dt) {
  if (dt <= 0) return s.x;
  const n = Math.min(16, Math.max(1, Math.ceil(dt * 240)));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    s.v += (-k * (s.x - target) - c * s.v) * h;
    s.x += s.v * h;
  }
  if (!Number.isFinite(s.x) || !Number.isFinite(s.v)) {
    s.x = target;
    s.v = 0;
  }
  return s.x;
}

export function springReset(s, x = 0) {
  s.x = x;
  s.v = 0;
}

// ------------------------------------------------------------------ poses ---

/** @typedef {{p: THREE.Vector3, q: THREE.Quaternion}} Frame */

/** @returns {Frame} */
export function frame() {
  return { p: new THREE.Vector3(), q: new THREE.Quaternion() };
}
export function frameCopy(dst, src) {
  dst.p.copy(src.p);
  dst.q.copy(src.q);
  return dst;
}
/** dst = lerp / slerp from a to b. dst may alias a. */
export function frameBlend(dst, a, b, t) {
  if (t <= 0) return dst === a ? dst : frameCopy(dst, a);
  if (t >= 1) return frameCopy(dst, b);
  dst.p.lerpVectors(a.p, b.p, t);
  dst.q.slerpQuaternions(a.q, b.q, t);
  return dst;
}
const _fp = new THREE.Vector3();
/** dst = parent * local (both frames). dst may alias either argument. */
export function frameMul(dst, parent, local) {
  _fp.copy(local.p).applyQuaternion(parent.q).add(parent.p);
  dst.q.multiplyQuaternions(parent.q, local.q);
  dst.p.copy(_fp);
  return dst;
}
const _qi = new THREE.Quaternion();
/** dst = inverse(parent) * world. dst may alias `world`. */
export function frameToLocal(dst, parent, world) {
  _qi.copy(parent.q).invert();
  _fp.copy(world.p).sub(parent.p).applyQuaternion(_qi);
  dst.q.multiplyQuaternions(_qi, world.q);
  dst.p.copy(_fp);
  return dst;
}

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
/**
 * Orientation of a hand bone from where its fingers point and where its palm
 * faces (hand frame: fingers -Z, palm -Y). The palm direction is made
 * perpendicular to the finger direction.
 */
export function quatFromFingersPalm(out, fx, fy, fz, px, py, pz) {
  _z.set(-fx, -fy, -fz).normalize();
  _y.set(-px, -py, -pz);
  _y.addScaledVector(_z, -_y.dot(_z)).normalize();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  return out.setFromRotationMatrix(_m);
}

const _e = new THREE.Euler();
/** Quaternion from XYZ angles in radians, applied in YXZ order (yaw, then pitch, then roll). */
export function quatFromYXZ(out, rx, ry, rz) {
  _e.set(rx, ry, rz, 'YXZ');
  return out.setFromEuler(_e);
}

/** Shortest signed difference between two angles. */
export function angleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
