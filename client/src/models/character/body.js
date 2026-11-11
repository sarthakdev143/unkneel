// The soldier's body in the bind pose: torso, legs, boots, arms, gloved hands,
// neck and head. Proportions follow a 1.75 m adult in 3 cm soles (hip joint
// 0.95 m, knee 0.525 m, shoulder 1.445 m, top of the skull 1.77 m). Limbs are
// stitched across their joints: the rings above belong to the upper bone, the
// ring on the joint to the half-angle helper bone, the rings below to the lower
// bone, so every vertex still follows exactly one bone.

import { B } from './rig.js';
import { SURF } from './meshKit.js';
import { SLOT } from './palette.js';

/** Fatigue cloth with a given fold strength (camouflaged). */
const cloth = (fold) => [1, 1, fold, 1];
const HX = 0.095; // hip / leg axis
const SX = 0.2; // shoulder / arm axis

/** @param {import('./meshKit.js').MeshKit} k */
export function buildTorso(k) {
  const P = { bone: B.PELVIS, slot: SLOT.FABRIC };
  k.set({ bone: B.SPINE3, slot: SLOT.SHIRT, surf: SURF.shirt, shade: 1 });
  k.tubeY(
    16,
    [
      [0.862, 0, 0.006, 0.06, 0.05, 0.062, { ...P, shade: 0.6, surf: cloth(0.6) }],
      [0.9, 0, 0.006, 0.15, 0.098, 0.114, { ...P, shade: 0.78, surf: cloth(0.9) }],
      [0.955, 0, 0.006, 0.176, 0.112, 0.132, { ...P, shade: 0.92, surf: cloth(0.6) }],
      [1.015, 0, 0.008, 0.172, 0.112, 0.124, { ...P, surf: cloth(0.3) }],
      [1.062, 0, 0.01, 0.16, 0.11, 0.11, { bone: B.SPINE1, shade: 0.86 }],
      [1.14, 0, 0.012, 0.155, 0.113, 0.104, { bone: B.SPINE1, shade: 0.9, fine: true }],
      [1.22, 0, 0.014, 0.163, 0.122, 0.106, { bone: B.SPINE2, shade: 0.9 }],
      [1.3, 0, 0.014, 0.174, 0.128, 0.112, { bone: B.SPINE2, shade: 0.92 }],
      [1.38, 0, 0.012, 0.18, 0.127, 0.116],
      [1.435, 0, 0.012, 0.17, 0.114, 0.112, { fine: true }],
      [1.478, 0, 0.014, 0.122, 0.09, 0.096],
      [1.502, 0, 0.014, 0.078, 0.07, 0.078, { shade: 0.85 }],
    ],
    { capA: true, softCaps: true },
  );
}

/** @param {import('./meshKit.js').MeshKit} k */
export function buildLegs(k) {
  k.sides(() => {
    k.set({ bone: B.THIGH_R, slot: SLOT.FABRIC, surf: cloth(0.5), shade: 1 });
    const S = { bone: B.SHIN_R };
    k.tubeY(
      12,
      [
        [0.968, HX, 0, 0.09, 0.097, 0.104, { shade: 0.8, surf: cloth(0.9) }],
        [0.9, HX + 0.004, 0, 0.102, 0.107, 0.112, { surf: cloth(0.9) }],
        [0.8, HX + 0.004, 0, 0.098, 0.102, 0.106, { fine: true }],
        [0.7, HX + 0.002, 0, 0.089, 0.093, 0.095, { surf: cloth(0.45) }],
        [0.62, HX, 0, 0.08, 0.084, 0.083, { surf: cloth(0.7) }],
        [0.572, HX, -0.002, 0.073, 0.078, 0.074, { surf: cloth(1) }],
        [0.525, HX, -0.004, 0.071, 0.077, 0.07, { bone: B.KNEE_R, surf: cloth(1), shade: 0.94 }],
        [0.478, HX, -0.002, 0.067, 0.071, 0.07, { ...S, surf: cloth(1) }],
        [0.4, HX, 0.004, 0.064, 0.061, 0.076, { ...S, surf: cloth(0.6) }],
        [0.31, HX, 0.004, 0.058, 0.057, 0.066, { ...S, surf: cloth(0.7), fine: true }],
        [0.252, HX, 0.002, 0.061, 0.062, 0.066, { ...S, surf: cloth(1), fine: true }],
        [0.214, HX, 0.002, 0.07, 0.072, 0.074, { ...S, surf: cloth(1) }],
        [0.19, HX, 0.002, 0.065, 0.067, 0.069, { ...S, shade: 0.8, surf: cloth(1), fine: true }],
        [0.178, HX, 0.002, 0.046, 0.048, 0.05, { ...S, shade: 0.5 }],
      ],
      { capA: 0.03, softCaps: true },
    );

    // Boot: the shaft follows the shin above the ankle and the foot below it.
    const F = { bone: B.FOOT_R };
    k.set({ bone: B.SHIN_R, slot: SLOT.BOOT, surf: SURF.leather, shade: 1 });
    k.tubeY(10, [
      [0.226, HX, 0.002, 0.043, 0.045, 0.049, { shade: 0.55 }],
      [0.16, HX, 0, 0.045, 0.048, 0.052, { shade: 0.9 }],
      [0.108, HX, -0.002, 0.046, 0.056, 0.055, F],
    ]);
    k.set({ bone: B.FOOT_R });
    k.tubeZ(
      10,
      [
        [0.08, HX, 0.05, 0.022, 0.03, 0.02, { shade: 0.8 }],
        [0.06, HX, 0.055, 0.04, 0.055, 0.027, { shade: 0.9, fine: true }],
        [0.02, HX, 0.058, 0.046, 0.062, 0.03],
        [-0.04, HX, 0.055, 0.048, 0.06, 0.027, { fine: true }],
        [-0.09, HX, 0.05, 0.05, 0.04, 0.022, { shade: 1.05 }],
        [-0.14, HX, 0.046, 0.052, 0.03, 0.018, { shade: 1.05 }],
        [-0.186, HX, 0.044, 0.046, 0.025, 0.016, { fine: true }],
        [-0.21, HX, 0.042, 0.03, 0.018, 0.012, { shade: 0.9 }],
      ],
      { capA: true, capB: true, softCaps: true },
    );
    // Lugged rubber sole with a heel block and a little toe spring.
    k.set({ slot: SLOT.RUBBER, surf: SURF.rubber });
    k.tubeZ(
      8,
      [
        [0.088, HX, 0.02, 0.036, 0.014, 0.02, { sq: 4 }],
        [0.03, HX, 0.019, 0.05, 0.013, 0.019, { sq: 4, fine: true }],
        [-0.02, HX, 0.02, 0.048, 0.012, 0.014, { sq: 4 }],
        [-0.1, HX, 0.018, 0.055, 0.013, 0.018, { sq: 4 }],
        [-0.172, HX, 0.019, 0.054, 0.012, 0.016, { sq: 4, fine: true }],
        [-0.218, HX, 0.022, 0.034, 0.01, 0.012, { sq: 4 }],
      ],
      { capA: true, capB: true },
    );
  });
}

/** Centre line of the finger band as [across the palm (- = toward what is held), height]: firing hand and support hand. */
const FIST = [
  [0.008, 0.82],
  [0.006, 0.782],
  [-0.008, 0.762],
  [-0.026, 0.768],
  [-0.033, 0.79],
  [-0.028, 0.812],
];
const CLAMP = [
  [0.008, 0.822],
  [0.008, 0.802],
  [0.0, 0.789],
  [-0.018, 0.785],
  [-0.038, 0.787],
  [-0.053, 0.793],
];

/** @param {import('./meshKit.js').MeshKit} k */
export function buildArms(k) {
  k.sides((side) => {
    k.set({ bone: B.UPARM_R, slot: SLOT.FABRIC, surf: cloth(0.5), shade: 1 });
    const L = { bone: B.LOARM_R };
    k.tubeY(
      12,
      [
        // The deltoid is a dome centred on the shoulder joint: it keeps its outline however the arm turns.
        [1.503, SX + 0.001, 0.005, 0.024, 0.025, 0.025, { shade: 0.95, surf: cloth(0.1) }],
        [1.492, SX + 0.002, 0.005, 0.044, 0.046, 0.046, { shade: 0.97, surf: cloth(0.1), fine: true }],
        [1.472, SX + 0.003, 0.005, 0.058, 0.06, 0.061, { surf: cloth(0.15) }],
        [1.445, SX + 0.004, 0.005, 0.064, 0.066, 0.067, { surf: cloth(0.25) }],
        [1.4, SX + 0.004, 0.005, 0.063, 0.065, 0.065, { surf: cloth(0.4), fine: true }],
        [1.33, SX + 0.002, 0.005, 0.058, 0.06, 0.061, { surf: cloth(0.35) }],
        [1.25, SX, 0.005, 0.054, 0.056, 0.057, { surf: cloth(0.7), fine: true }],
        [1.196, SX, 0.005, 0.052, 0.054, 0.055, { surf: cloth(1) }],
        [1.155, SX, 0.006, 0.052, 0.053, 0.055, { bone: B.ELBOW_R, surf: cloth(1), shade: 0.94 }],
        [1.114, SX, 0.005, 0.051, 0.052, 0.052, { ...L, surf: cloth(1) }],
        [1.05, SX, 0.004, 0.05, 0.051, 0.049, { ...L, surf: cloth(0.55) }],
        [0.98, SX, 0.004, 0.042, 0.045, 0.043, { ...L, surf: cloth(0.7), fine: true }],
        [0.93, SX, 0.004, 0.034, 0.04, 0.038, { ...L, surf: cloth(0.9) }],
        [0.918, SX, 0.004, 0.026, 0.032, 0.03, { ...L, shade: 0.55 }],
      ],
      { capA: 0.006, softCaps: true },
    );

    // Glove, modelled as a loose grip: cuff, back of the hand, curled fingers, thumb.
    k.set({ bone: B.HAND_R, slot: SLOT.GLOVE, surf: SURF.glove, shade: 1 });
    k.tubeY(8, [
      [0.948, SX, 0.005, 0.038, 0.044, 0.042, { shade: 0.9 }],
      [0.905, SX, 0.005, 0.031, 0.04, 0.038],
      [0.888, SX, 0.004, 0.022, 0.036, 0.034],
    ]);
    k.box([SX + 0.003, 0.852, 0.003], [0.032, 0.092, 0.09], { bevel: 0.01, round: 0.014 });
    // Fingers: one band from the knuckles round to the fingertips. The firing hand is a
    // fist closed on a pistol grip; the support hand is an open clamp, wide enough for a
    // fore-end to sit in it, with the thumb opposing the fingers.
    const firing = side > 0;
    const curl = firing ? FIST : CLAMP;
    const cx = firing ? -0.012 : -0.03;
    const cy = firing ? 0.792 : 0.826;
    const out = curl.map(([x, y]) => {
      const l = Math.hypot(x - cx, y - cy);
      return [(x - cx) / l, (y - cy) / l, 0];
    });
    k.strap(
      curl.map(([x, y], i) => [SX + x - out[i][0] * 0.0105, y - out[i][1] * 0.0105, 0.006]),
      0.08,
      0.021,
      { normal: (i) => out[i], widths: firing ? undefined : [0.08, 0.08, 0.08, 0.078, 0.074, 0.064] },
    );
    if (firing) k.box([SX - 0.014, 0.846, -0.049], [0.024, 0.066, 0.025], { bevel: 0.007, rot: [-0.45, 0, 0.1] });
    else k.box([SX - 0.034, 0.868, -0.036], [0.058, 0.023, 0.025], { bevel: 0.007, rot: [0.0, 0.3, -0.16] });
    if (k.lod === 0) {
      k.set({ slot: SLOT.POLYMER, surf: SURF.polymer });
      k.box([SX + 0.021, 0.818, 0.004], [0.008, 0.024, 0.072], { bevel: 0.003, lite: true });
    }
  });
}

/** @param {import('./meshKit.js').MeshKit} k */
export function buildHead(k) {
  // Neck gaiter rising out of the collar into the balaclava.
  k.set({ bone: B.NECK, slot: SLOT.MASK, surf: SURF.mask, shade: 0.9 });
  k.tubeY(10, [
    [1.48, 0, 0.014, 0.078, 0.07, 0.08, { bone: B.SPINE3, slot: SLOT.SHIRT, surf: SURF.shirt, shade: 0.85 }],
    [1.522, 0, 0.012, 0.07, 0.066, 0.075, { bone: B.SPINE3, slot: SLOT.SHIRT, surf: SURF.shirt, crease: true }],
    [1.53, 0, 0.012, 0.061, 0.058, 0.067, { shade: 0.7 }],
    [1.575, 0, 0.008, 0.06, 0.062, 0.068, { bone: B.HEAD }],
    [1.61, 0, 0.008, 0.062, 0.064, 0.072, { bone: B.HEAD }],
  ]);
  k.set({ bone: B.HEAD, shade: 1 });
  k.tubeY(
    12,
    [
      [1.541, 0, -0.032, 0.028, 0.034, 0.028, { shade: 0.7 }],
      [1.558, 0, -0.02, 0.054, 0.07, 0.054, { shade: 0.85 }],
      [1.6, 0, -0.008, 0.07, 0.091, 0.075, { fine: true }],
      [1.64, 0, -0.004, 0.076, 0.097, 0.088],
      [1.68, 0, 0, 0.078, 0.096, 0.095],
      [1.725, 0, 0.002, 0.074, 0.09, 0.094, { fine: true }],
      [1.755, 0, 0.004, 0.058, 0.07, 0.076],
      [1.771, 0, 0.004, 0.03, 0.035, 0.04],
    ],
    { capA: true, capB: 0.004, softCaps: true },
  );
  // The nose and brow under the balaclava give the face a profile.
  k.box([0, 1.628, -0.1], [0.03, 0.05, 0.03], { bevel: 0.009, rot: [0.3, 0, 0], taper: 0.6 });
}
