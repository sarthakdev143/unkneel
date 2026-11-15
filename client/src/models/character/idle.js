// Stage idles (CONTRACT 9.9 animator.setIdle): how a soldier stands on the lobby / post-match
// stage instead of the in-match ready stance. Four styles; each adds breathing, a slow weight
// shift and occasional small head turns, all a function of the seed and the animator's own
// clock, so six soldiers built together never move in step and a seed always moves the same.
//
// The style tables are in the frames the layers already use: foot marks like gait.js HOME
// (ball of the foot, model space, x right, z back), the gun's grip and rotation in the chest
// frame (upperBody.js: x right, y up, z back; rotation pitch, yaw, roll in 'YXZ', the barrel
// along -Z), the hanging left wrist in the chest frame.

import { decay } from './pose.js';

/**
 * @typedef {object} IdleStyle
 * @property {string} name
 * @property {Array<{x:number, z:number, yaw:number}>} marks  left, right foot
 * @property {number} hipX     constant pelvis shift (m, + = toward the right foot)
 * @property {number} hipRoll  constant pelvis roll (rad, + = the left hip down)
 * @property {number} hipDrop  pelvis lowered (m): a softer knee
 * @property {number[]} grip   the gun's grip (where the right hand holds), chest frame
 * @property {number[]} rot    the gun's rotation (pitch, yaw, roll), chest frame
 * @property {'gun'|'hang'} support  the left hand on the gun, or hanging at the side
 * @property {number} blade    share of the hold's chest blade kept (0 = square to the front)
 */

/** @type {ReadonlyArray<Readonly<IdleStyle>>} */
export const IDLE_STYLES = Object.freeze([
  // 0: low ready. Muzzle down about 35 degrees and across to the left: the rig's arms (0.545 m to
  // the wrist) keep the support hand on a long fore-end only with the gun close and angled across.
  Object.freeze({
    name: 'low ready',
    marks: [{ x: -0.13, z: -0.11, yaw: 0.14 }, { x: 0.14, z: 0.03, yaw: -0.22 }],
    hipX: 0, hipRoll: 0, hipDrop: 0.005,
    grip: [0.09, -0.13, -0.17], rot: [-0.61, 0.8, 0.1],
    support: 'gun', blade: 0.25,
  }),
  // 1: port arms. Across the chest, muzzle up by the left shoulder.
  Object.freeze({
    name: 'port arms',
    marks: [{ x: -0.13, z: -0.06, yaw: 0.12 }, { x: 0.13, z: -0.01, yaw: -0.14 }],
    hipX: 0, hipRoll: 0, hipDrop: 0,
    grip: [0.07, -0.21, -0.22], rot: [0.85, 1.2, 0.05],
    support: 'gun', blade: 0,
  }),
  // 2: weight on the right leg, the gun low in the right hand at the side, the left arm hanging.
  Object.freeze({
    name: 'at ease',
    marks: [{ x: -0.16, z: -0.11, yaw: 0.32 }, { x: 0.1, z: 0.0, yaw: -0.12 }],
    hipX: 0.04, hipRoll: 0.07, hipDrop: 0.012,
    grip: [0.235, -0.37, -0.07], rot: [-1.2, 0.08, -0.12],
    support: 'hang', blade: 0,
  }),
  // 3: resting a heavy gun (shotgun, LMG): muzzle further down (about 55 degrees), a wider stance,
  // the knees softer. (A pump's hand cannot slide back along it: this is as low as it reaches.)
  Object.freeze({
    name: 'resting',
    marks: [{ x: -0.19, z: -0.09, yaw: 0.18 }, { x: 0.19, z: 0.02, yaw: -0.24 }],
    hipX: 0, hipRoll: 0, hipDrop: 0.02,
    grip: [0.05, -0.07, -0.17], rot: [-0.95, 0.9, 0.12],
    support: 'gun', blade: 0.15,
  }),
]);

/** The hanging left wrist (chest frame) and the hand's rotation there (pitch, yaw, roll, chest frame). */
export const HANG_WRIST = Object.freeze([-0.215, -0.39, 0.0]);
export const HANG_ROT = Object.freeze([0.12, 0.05, -0.06]);

const STYLE_OF_HOLD = Object.freeze({ rifle: 0, sniper: 1, smg: 2, pistol: 2, shotgun: 3, lmg: 3 });

/**
 * The style a weapon's class reads best in: rifles at low ready, the sniper at port arms, SMGs
 * and pistols low in one hand, shotguns and LMGs resting. The knife and empty hands: 2.
 * @param {any} def WeaponDef or null
 */
export function idleStyleFor(def) {
  const style = def ? STYLE_OF_HOLD[def.holdPose] : undefined;
  return style === undefined ? 2 : style;
}

/** Deterministic 0..1 from (seed, k): an integer hash (no Math.random anywhere in an idle). */
function rand(seed, k) {
  let h = (Math.imul((seed | 0) ^ 0x5bd1e995, 0x9e3779b1) + Math.imul(k + 1, 0x85ebca77)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const TAU = Math.PI * 2;
const smootherstep = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));

/** The idle of one animator: the chosen style and seed, and what it adds this frame. */
export class Idle {
  constructor() {
    this.on = false;
    this.auto = true;
    this.style = 0;
    this.seed = 0;
    /** @type {Readonly<IdleStyle>} */
    this.def = IDLE_STYLES[0];
    /** 0..1: how much of the idle is in the pose (eased; it lets go while moving, crouched or busy). */
    this.w = 0;
    // Per-seed constants (setSeed).
    this.t0 = 0;
    this.breathRate = 1.5;
    this.shiftRate = 0.7;
    this.shiftAmp = 0.015;
    this.lookEvery = 3.5;
    this.lookAmp = 0.28;
    // This frame's output.
    this.breath = 0;
    this.hipX = 0;
    this.hipRoll = 0;
    this.hipDrop = 0;
    this.headYaw = 0;
    this.headPitch = 0;
    this.setSeed(0);
  }

  setSeed(seed) {
    this.seed = seed;
    this.t0 = rand(seed, 0) * 600;
    // A breath every 3.6 to 4.8 s, the weight from foot to foot every 7 to 11 s.
    this.breathRate = TAU / (3.6 + rand(seed, 1) * 1.2);
    this.shiftRate = TAU / (7 + rand(seed, 2) * 4);
    this.shiftAmp = 0.011 + rand(seed, 3) * 0.008;
    this.lookEvery = 2.8 + rand(seed, 4) * 1.8;
    this.lookAmp = 0.22 + rand(seed, 5) * 0.1;
  }

  /** Where the head looks in glance `k` (yaw, rad): ahead about a third of the time. */
  glance(k) {
    const r = rand(this.seed, 100 + k);
    return r < 0.34 ? 0 : (r - 0.67) * 3 * this.lookAmp;
  }

  /**
   * @param {number} dt
   * @param {any} S the animator's smoothed inputs (time, speed, crouch, aim, slide, air)
   * @param {boolean} busy an action owns the hands
   * @param {boolean} snap the animator's fresh frame: the weight jumps to its target
   */
  update(dt, S, busy, snap) {
    // Off and fully let go: nothing reads the outputs (every reader scales them by w), and every
    // soldier in a match runs this a frame.
    if (!this.on && this.w === 0) return;
    const want = this.on && S.speed < 0.3 && S.crouch < 0.5 && S.aim < 0.5 && S.slide < 0.5 && S.air < 0.5 && !busy ? 1 : 0;
    this.w = snap ? want : want + (this.w - want) * decay(6, dt);
    if (this.w < 1e-4) this.w = 0;
    const t = S.time + this.t0;
    const def = this.def;
    this.breath = Math.sin(t * this.breathRate);
    const shift = Math.sin(t * this.shiftRate);
    this.hipX = def.hipX + shift * this.shiftAmp;
    this.hipRoll = def.hipRoll + shift * 0.012;
    this.hipDrop = def.hipDrop;
    // Glances: every lookEvery seconds the head turns to a new spot over a second and holds it.
    const g = t / this.lookEvery;
    const k = Math.floor(g);
    const e = smootherstep(((g - k) * this.lookEvery) / 1.0);
    const from = this.glance(k - 1);
    const to = this.glance(k);
    this.headYaw = from + (to - from) * e;
    this.headPitch = -0.03 - Math.abs(this.headYaw) * 0.08 + this.breath * 0.006;
  }
}
