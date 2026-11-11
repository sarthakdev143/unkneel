// The soldier's skeleton (CONTRACT 9.9, 2.4): bone table, bind-pose joint
// positions for a 1.80 m figure (origin at the centre of the feet, facing -Z,
// +X is the soldier's right) and the anchors. Every bone has an identity
// rotation in the bind pose, so a pose is simply one quaternion per bone.
//
// ELBOW_* and KNEE_* are helper bones: children of the upper limb at the joint,
// driven with half of the joint's rotation, so the ring of skin that sits on
// the joint bisects the bend (rigid skinning without a pinched elbow or knee).

/** Bone indices. Parents always come before their children. */
export const B = Object.freeze({
  PELVIS: 0,
  SPINE1: 1,
  SPINE2: 2,
  SPINE3: 3,
  NECK: 4,
  HEAD: 5,
  CLAV_L: 6,
  UPARM_L: 7,
  ELBOW_L: 8,
  LOARM_L: 9,
  HAND_L: 10,
  CLAV_R: 11,
  UPARM_R: 12,
  ELBOW_R: 13,
  LOARM_R: 14,
  HAND_R: 15,
  THIGH_L: 16,
  KNEE_L: 17,
  SHIN_L: 18,
  FOOT_L: 19,
  THIGH_R: 20,
  KNEE_R: 21,
  SHIN_R: 22,
  FOOT_R: 23,
});
export const BONE_COUNT = 24;

/** Limb segment lengths in metres. */
export const LEN = Object.freeze({ upperArm: 0.29, lowerArm: 0.255, thigh: 0.425, shin: 0.425 });

const SHOULDER_X = 0.2;
const HIP_X = 0.095;

/** [name, parent index, bind position in model space] */
const TABLE = [
  ['pelvis', -1, [0, 1.0, 0]],
  ['spine1', B.PELVIS, [0, 1.08, 0.012]],
  ['spine2', B.SPINE1, [0, 1.2, 0.018]],
  ['spine3', B.SPINE2, [0, 1.325, 0.014]],
  ['neck', B.SPINE3, [0, 1.495, 0.012]],
  ['head', B.NECK, [0, 1.585, 0]],
  ['clavicleL', B.SPINE3, [-0.03, 1.455, -0.02]],
  ['upperArmL', B.CLAV_L, [-SHOULDER_X, 1.445, 0.005]],
  ['elbowL', B.UPARM_L, [-SHOULDER_X, 1.445 - LEN.upperArm, 0.005]],
  ['lowerArmL', B.UPARM_L, [-SHOULDER_X, 1.445 - LEN.upperArm, 0.005]],
  ['handL', B.LOARM_L, [-SHOULDER_X, 1.445 - LEN.upperArm - LEN.lowerArm, 0.005]],
  ['clavicleR', B.SPINE3, [0.03, 1.455, -0.02]],
  ['upperArmR', B.CLAV_R, [SHOULDER_X, 1.445, 0.005]],
  ['elbowR', B.UPARM_R, [SHOULDER_X, 1.445 - LEN.upperArm, 0.005]],
  ['lowerArmR', B.UPARM_R, [SHOULDER_X, 1.445 - LEN.upperArm, 0.005]],
  ['handR', B.LOARM_R, [SHOULDER_X, 1.445 - LEN.upperArm - LEN.lowerArm, 0.005]],
  ['upperLegL', B.PELVIS, [-HIP_X, 0.95, 0]],
  ['kneeL', B.THIGH_L, [-HIP_X, 0.95 - LEN.thigh, 0]],
  ['lowerLegL', B.THIGH_L, [-HIP_X, 0.95 - LEN.thigh, 0]],
  ['footL', B.SHIN_L, [-HIP_X, 0.95 - LEN.thigh - LEN.shin, 0]],
  ['upperLegR', B.PELVIS, [HIP_X, 0.95, 0]],
  ['kneeR', B.THIGH_R, [HIP_X, 0.95 - LEN.thigh, 0]],
  ['lowerLegR', B.THIGH_R, [HIP_X, 0.95 - LEN.thigh, 0]],
  ['footR', B.SHIN_R, [HIP_X, 0.95 - LEN.thigh - LEN.shin, 0]],
];

export const BONE_NAMES = Object.freeze(TABLE.map((row) => row[0]));
export const BONE_PARENT = Object.freeze(TABLE.map((row) => row[1]));
/** Bind position of every joint in model space, 3 numbers per bone. */
export const BIND = new Float64Array(BONE_COUNT * 3);
/** Bind position of every joint relative to its parent, 3 numbers per bone. */
export const REST = new Float64Array(BONE_COUNT * 3);
for (let i = 0; i < BONE_COUNT; i++) {
  const p = TABLE[i][2];
  const parent = TABLE[i][1];
  for (let k = 0; k < 3; k++) {
    BIND[i * 3 + k] = p[k];
    REST[i * 3 + k] = parent < 0 ? p[k] : p[k] - TABLE[parent][2][k];
  }
}

/** Left <-> right partner of every bone (centre bones map to themselves). */
export const MIRROR = Object.freeze(
  BONE_NAMES.map((name, i) => {
    const other = name.endsWith('L') ? `${name.slice(0, -1)}R` : name.endsWith('R') ? `${name.slice(0, -1)}L` : name;
    const j = BONE_NAMES.indexOf(other);
    return j < 0 ? i : j;
  }),
);

/** Model-space bind position of a bone as a plain array. */
export function bindOf(bone) {
  return [BIND[bone * 3], BIND[bone * 3 + 1], BIND[bone * 3 + 2]];
}

/**
 * Foot geometry in the foot bone's frame (origin at the ankle, the boot
 * points along -Z, the sole is `ankle` below the origin).
 */
export const FOOT = Object.freeze({ ankle: 0.1, ball: 0.125, heel: 0.07, toe: 0.2, halfWidth: 0.05 });

/**
 * Anchors of CONTRACT 2.4 as [name, bone, local position, local euler XYZ].
 * In the bind pose a hand hangs with its fingers along -Y, the thumb toward
 * -Z and the palm toward the body; `handR` / `handL` sit in the web of the
 * thumb and turn that into "-Z = barrel, +Y = weapon up".
 */
export const ANCHORS = Object.freeze([
  ['handR', B.HAND_R, [-0.012, -0.072, -0.03], [-Math.PI / 2 - 0.2, 0, 0]],
  ['handL', B.HAND_L, [0.012, -0.072, -0.03], [-Math.PI / 2 - 0.2, 0, 0]],
  ['head', B.HEAD, [0, 0.085, -0.008], [0, 0, 0]],
  ['chest', B.SPINE3, [0, 0.035, -0.135], [0, 0, 0]],
]);

/** Heights that the rest of the game assumes (CONTRACT 2.1, 2.4). */
export const STATURE = Object.freeze({ top: 1.8, eye: 1.62 });
