// Finger poses of the first-person hands. A pose is a flat array:
//   [0..3]  orientation of the thumb's base bone in the hand frame (authored
//           for the right hand; the rig mirrors it for the left)
//   [4, 5]  flexion of the thumb's two outer joints
//   [6..]   per finger (index, middle, ring, little): spread, then the flexion
//           of its three joints
// Angles are radians; flexion is positive toward the palm.

import * as THREE from 'three';
import { THUMB } from './handGeo.js';

export const POSE_SIZE = 22;
export const P = Object.freeze({ T_Q: 0, T_MCP: 4, T_IP: 5, FINGER: 6 });

const D = Math.PI / 180;
const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** Orientation of the thumb base from where the thumb points and where its nail faces (hand frame). */
function thumbQuat(dir, up) {
  _z.set(-dir[0], -dir[1], -dir[2]).normalize();
  _y.set(up[0], up[1], up[2]);
  _y.addScaledVector(_z, -_y.dot(_z)).normalize();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  _q.setFromRotationMatrix(_m);
  return [_q.x, _q.y, _q.z, _q.w];
}

/**
 * @param {{thumb?: {dir?: number[], up?: number[], mcp?: number, ip?: number},
 *   index?: number[], middle?: number[], ring?: number[], pinky?: number[]}} spec
 *   finger rows are `[spread, mcp, pip, dip]` in DEGREES
 * @returns {Float32Array}
 */
export function makePose(spec) {
  const out = new Float32Array(POSE_SIZE);
  const t = spec.thumb || {};
  const q = thumbQuat(t.dir || THUMB.dir, t.up || THUMB.up);
  out[0] = q[0];
  out[1] = q[1];
  out[2] = q[2];
  out[3] = q[3];
  out[P.T_MCP] = (t.mcp ?? 10) * D;
  out[P.T_IP] = (t.ip ?? 10) * D;
  const rows = [spec.index, spec.middle, spec.ring, spec.pinky];
  let prev = [0, 12, 16, 10];
  for (let f = 0; f < 4; f++) {
    const row = rows[f] || prev;
    prev = row;
    for (let k = 0; k < 4; k++) out[P.FINGER + f * 4 + k] = row[k] * D;
  }
  return out;
}

/** out = a blended toward b by t (thumb base by normalised lerp, the rest linearly). `out` may alias a. */
export function blendPose(out, a, b, t) {
  if (t <= 0) {
    if (out !== a) out.set(a);
    return out;
  }
  if (t >= 1) {
    out.set(b);
    return out;
  }
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = dot < 0 ? -1 : 1;
  let l = 0;
  for (let i = 0; i < 4; i++) {
    const v = a[i] + (b[i] * s - a[i]) * t;
    out[i] = v;
    l += v * v;
  }
  l = Math.sqrt(l) || 1;
  for (let i = 0; i < 4; i++) out[i] /= l;
  for (let i = 4; i < POSE_SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

/** The named poses; `tuning.js` says which grip uses which. */
export const POSES = Object.freeze({
  open: makePose({ thumb: { mcp: 8, ip: 8 }, index: [3, 8, 12, 8], middle: [0, 10, 14, 8], ring: [-2, 12, 16, 10], pinky: [-5, 14, 18, 10] }),
  relaxed: makePose({ thumb: { dir: [-0.5, -0.42, -0.76], mcp: 16, ip: 18 }, index: [2, 22, 30, 18], middle: [0, 28, 38, 22], ring: [-1, 32, 42, 24], pinky: [-3, 36, 44, 26] }),
  // Firing hand on a rifle pistol grip: three fingers wrapped, index on the trigger, thumb round the left side.
  gripRifle: makePose({
    thumb: { dir: [-0.2, -0.52, -0.83], up: [-1, 0.1, 0.1], mcp: 16, ip: 12 },
    index: [18, 34, 48, 22],
    middle: [0, 66, 92, 50],
    ring: [0, 70, 94, 52],
    pinky: [0, 74, 96, 54],
  }),
  // Firing hand on a handgun: the same wrap on a slimmer grip, thumb high along the frame.
  gripPistol: makePose({
    thumb: { dir: [-0.12, -0.6, -0.79], up: [-1, 0.1, 0.1], mcp: 10, ip: 8 },
    index: [2, 18, 50, 24],
    middle: [0, 70, 96, 54],
    ring: [0, 74, 98, 56],
    pinky: [0, 78, 100, 58],
  }),
  // Support hand under a handguard: fingers up the far side, thumb forward along the near side.
  guard: makePose({
    thumb: { dir: [-0.86, -0.4, -0.3], up: [0, 0.2, 1], mcp: 34, ip: 36 },
    index: [4, 46, 56, 30],
    middle: [1, 50, 60, 32],
    ring: [-1, 52, 62, 34],
    pinky: [-4, 54, 64, 36],
  }),
  // Support hand wrapped over the firing hand of a handgun.
  support: makePose({
    thumb: { dir: [-0.45, -0.2, -0.87], up: [-0.6, 0.75, 0.2], mcp: 8, ip: 6 },
    index: [2, 58, 78, 40],
    middle: [0, 62, 82, 42],
    ring: [0, 64, 84, 44],
    pinky: [0, 66, 86, 46],
  }),
  // A magazine held by its lower third: thumb on one flat, fingers on the other.
  mag: makePose({
    thumb: { dir: [-0.5, -0.72, -0.48], up: [-0.8, 0.3, 0.5], mcp: 12, ip: 10 },
    index: [3, 52, 62, 30],
    middle: [0, 56, 66, 32],
    ring: [0, 58, 68, 34],
    pinky: [-2, 60, 70, 36],
  }),
  // Two fingers hooked on a charging handle or bolt knob, the rest tucked.
  hook: makePose({
    thumb: { dir: [-0.5, -0.6, -0.62], up: [-0.8, 0.3, 0.5], mcp: 24, ip: 20 },
    index: [2, 38, 78, 46],
    middle: [0, 42, 82, 48],
    ring: [0, 74, 98, 56],
    pinky: [0, 78, 100, 58],
  }),
  // A small object pinched between thumb and the first two fingers (shell, speed loader).
  pinch: makePose({
    thumb: { dir: [-0.42, -0.74, -0.52], up: [-0.82, 0.3, 0.48], mcp: 18, ip: 14 },
    index: [2, 46, 44, 22],
    middle: [0, 50, 48, 24],
    ring: [0, 66, 80, 46],
    pinky: [0, 72, 88, 50],
  }),
  // Tight fist round a knife handle, thumb locked over the fingers.
  fist: makePose({
    thumb: { dir: [-0.3, -0.84, -0.45], up: [-0.8, 0.05, 0.6], mcp: 34, ip: 40 },
    index: [0, 76, 98, 58],
    middle: [0, 80, 100, 60],
    ring: [0, 82, 100, 60],
    pinky: [0, 84, 100, 60],
  }),
  // A grenade body in the hand: open wrap, thumb across.
  ball: makePose({
    thumb: { dir: [-0.42, -0.76, -0.5], up: [-0.82, 0.25, 0.5], mcp: 14, ip: 16 },
    index: [5, 40, 52, 30],
    middle: [1, 44, 56, 32],
    ring: [-2, 46, 58, 34],
    pinky: [-6, 48, 60, 36],
  }),
  // Flat hand: slapping a magazine home, pressing a cover shut.
  flat: makePose({ thumb: { dir: [-0.7, -0.2, -0.68], mcp: 6, ip: 6 }, index: [2, 6, 10, 6], middle: [0, 8, 12, 6], ring: [-1, 10, 14, 8], pinky: [-3, 12, 16, 8] }),
});
