// How each weapon class is held in third person (WeaponDef.holdPose). All
// offsets are in the aim frame (x right, y up, z back, rotated by the view
// pitch) unless stated otherwise.

/**
 * @typedef {object} HoldPose
 * @property {number} relief   metres the weapon is pushed forward of the first-person eye point when aiming
 * @property {number[]} eye    where the sight line passes relative to the right eye
 * @property {number[]} ready  shift of the weapon when not aiming down the sights
 * @property {number} readyRoll cant of the weapon when not aiming (radians, + = top to the left)
 * @property {number} blade    chest yaw when holding (negative = right shoulder back)
 * @property {number} cheek    head roll onto the stock while aiming
 * @property {'guard'|'wrap'} support how the left hand holds on
 * @property {number} kick     recoil twitch scale
 * @property {number[]} carry  sprint carry position in the chest frame
 * @property {number[]} carryRot sprint carry rotation (pitch, yaw, roll), chest frame
 * @property {boolean} oneHandSprint the left arm swings free while sprinting
 */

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
  pistol: {
    relief: 0.4, eye: [-0.03, -0.004, 0], ready: [0.0, -0.11, 0.13], readyRoll: 0, blade: 0, cheek: 0, support: 'wrap', kick: 1.0,
    carry: [0.21, -0.26, -0.14], carryRot: [-0.35, 0.05, 0], oneHandSprint: true,
  },
});

/** Hold pose of a weapon def (rifle when unknown). */
export function holdOf(def) {
  return HOLD[def?.holdPose] || HOLD.rifle;
}
