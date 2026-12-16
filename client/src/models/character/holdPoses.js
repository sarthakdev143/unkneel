// How each weapon class is held in third person (WeaponDef.holdPose). All
// offsets are in the aim frame (x right, y up, z back, rotated by the view
// pitch) unless stated otherwise. The knife (weapon 3) has a hold of its own:
// one-handed, posed in the chest frame (knifeFrame in upperBody.js).

import * as THREE from 'three';

/**
 * @typedef {object} HoldPose
 * @property {number} relief   metres the weapon is pushed forward of the first-person eye point when aiming
 * @property {number[]} eye    where the sight line passes relative to the right eye
 * @property {number[]} ready  shift of the weapon when not aiming down the sights
 * @property {number} readyRoll cant of the weapon when not aiming (radians, + = top to the left)
 * @property {number} blade    chest yaw when holding (negative = right shoulder back)
 * @property {number} cheek    head roll onto the stock while aiming
 * @property {'guard'|'wrap'|'free'} support how the left hand holds on ('free': it does not)
 * @property {number} kick     recoil twitch scale
 * @property {number[]} carry  sprint carry position in the chest frame
 * @property {number[]} carryRot sprint carry rotation (pitch, yaw, roll), chest frame
 * @property {boolean} oneHandSprint the left arm swings free while sprinting
 * @property {boolean} [knife] the knife's own hold: the fields below replace the sight line
 * @property {number[]} [grip]  knife: the grip in the knife frame (the chest frame plus a share of the view pitch)
 * @property {number[]} [forearm] knife: where the forearm points (the weapon frame's -Z), knife frame
 * @property {number[]} [thumb] knife: the thumb side of the fist (the weapon frame's +Y), knife frame
 * @property {number[]} [guard] knife: the left palm, chest frame
 * @property {number[]} [guardRot] knife: the left hand's rotation (pitch, yaw, roll), chest frame
 */

/**
 * How the knife sits in the fist (a hammer grip): its blade leaves the thumb side and leans this
 * far (radians) from the thumb's line toward the forearm's. In the weapon frame the hands work in
 * (-Z along the forearm, +Y out of the thumb) the blade points along (0, cos, -sin) of it and the
 * edge along (0, -sin, -cos): ahead of the blade. weaponRack.js turns the knife model by it.
 */
export const KNIFE_LEAN = 0.55;

/** @type {Record<string, HoldPose>} */
export const HOLD = Object.freeze({
  rifle: {
    relief: 0.17, eye: [0.045, -0.005, 0], ready: [0.015, -0.07, 0.035], readyRoll: 0.1, blade: -0.44, cheek: -0.11, support: 'guard', kick: 0.7,
    carry: [0.1, -0.1, -0.25], carryRot: [0.72, 0.62, -0.35], oneHandSprint: false,
  },
  smg: {
    relief: 0.15, eye: [0.045, -0.005, 0], ready: [0.015, -0.075, 0.04], readyRoll: 0.1, blade: -0.36, cheek: -0.09, support: 'guard', kick: 0.5,
    carry: [0.1, -0.1, -0.24], carryRot: [0.62, 0.6, -0.3], oneHandSprint: false,
  },
  shotgun: {
    relief: 0.1, eye: [0.045, -0.005, 0], ready: [0.02, -0.08, 0.03], readyRoll: 0.12, blade: -0.46, cheek: -0.11, support: 'guard', kick: 1.6,
    carry: [0.1, -0.1, -0.25], carryRot: [0.72, 0.62, -0.35], oneHandSprint: false,
  },
  sniper: {
    relief: 0.03, eye: [0.045, -0.005, 0], ready: [0.02, -0.085, 0.03], readyRoll: 0.12, blade: -0.5, cheek: -0.13, support: 'guard', kick: 1.9,
    carry: [0.1, -0.08, -0.26], carryRot: [0.8, 0.6, -0.35], oneHandSprint: false,
  },
  lmg: {
    // Fired from the hip unless aimed: the stock sits under the arm.
    relief: 0.14, eye: [0.045, -0.005, 0], ready: [0.1, -0.3, 0.06], readyRoll: 0.16, blade: -0.34, cheek: -0.11, support: 'guard', kick: 0.8,
    carry: [0.12, -0.16, -0.22], carryRot: [0.5, 0.55, -0.3], oneHandSprint: false,
  },
  launcher: {
    // A rocket tube carried on the shoulder: the support hand under the fore-tube, the firing
    // hand on the rear pistol grip, the tube riding higher than a rifle and rocking back on a shot.
    relief: 0.12, eye: [0.045, -0.005, 0], ready: [0.03, -0.1, 0.05], readyRoll: 0.14, blade: -0.5, cheek: -0.08, support: 'guard', kick: 2.6,
    carry: [0.12, -0.13, -0.22], carryRot: [0.55, 0.68, -0.38], oneHandSprint: false,
  },
  pistol: {
    relief: 0.4, eye: [-0.03, -0.004, 0], ready: [0.0, -0.11, 0.13], readyRoll: 0, blade: 0, cheek: 0, support: 'wrap', kick: 1.0,
    carry: [0.21, -0.26, -0.14], carryRot: [-0.35, 0.05, 0], oneHandSprint: true,
  },
  knife: {
    // The first-person ready hold seen from outside: the knife low at the right, out in front at
    // the waist, the blade standing up and forward toward the middle, the edge out; the left hand
    // waits at the belt. Running, the fist pumps at the hip with the blade up.
    relief: 0, eye: [0, 0, 0], ready: [0, 0, 0], readyRoll: 0, blade: -0.1, cheek: 0, support: 'free', kick: 0.3,
    carry: [0.21, -0.29, -0.12], carryRot: [-0.25, 0.1, 0], oneHandSprint: true,
    knife: true,
    grip: [0.16, -0.1, -0.36],
    forearm: [-0.3, -0.2, -0.93],
    thumb: [-0.15, 1, 0],
    guard: [-0.15, -0.27, -0.2],
    guardRot: [1.0, -0.3, 0.15],
  },
});

/** Hold pose of a weapon def (rifle when unknown). */
export function holdOf(def) {
  return HOLD[def?.holdPose] || HOLD.rifle;
}

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();

/**
 * The rotation of the knife's weapon frame that points the forearm along `forearm` with the thumb
 * side toward `thumb` (made perpendicular to it): the blade then follows from KNIFE_LEAN. For
 * tables built once (it allocates nothing, but is not meant for the frame loop).
 * @param {ArrayLike<number>} forearm @param {ArrayLike<number>} thumb any length, not parallel
 * @param {THREE.Quaternion} [out]
 */
export function knifeQuat(forearm, thumb, out = new THREE.Quaternion()) {
  _z.set(-forearm[0], -forearm[1], -forearm[2]).normalize();
  _y.set(thumb[0], thumb[1], thumb[2]);
  _y.addScaledVector(_z, -_y.dot(_z)).normalize();
  _x.crossVectors(_y, _z);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}
