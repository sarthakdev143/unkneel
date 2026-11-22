// The sleeve of the first-person arm: a combat-shirt sleeve from the hemmed
// cuff over the glove up past the elbow, with its folds modelled into the
// cloth and their shadows baked into the vertex shade.

import { ringAxes } from './loft.js';
import { BONE, FORE_LEN, SLOT, ring, gauss } from './armSpec.js';

const UP = [0, 1, 0];

/** Half width / half thickness of the sleeve at z along the arm: bloused above the tight cuff, full at the elbow. */
function sleeveRadius(z) {
  const pts = [
    [0.0525, 0.0347, 0.0261],
    [0.062, 0.04, 0.0322],
    [0.082, 0.0452, 0.0392],
    [0.115, 0.0438, 0.0396],
    [0.17, 0.0462, 0.043],
    [0.23, 0.0478, 0.0458],
    [FORE_LEN, 0.049, 0.0472],
    [0.33, 0.0515, 0.05],
    [0.6, 0.056, 0.0545],
  ];
  if (z <= pts[0][0]) return [pts[0][1], pts[0][2]];
  for (let i = 1; i < pts.length; i++) {
    if (z <= pts[i][0]) {
      const a = pts[i - 1];
      const b = pts[i];
      const t = (z - a[0]) / (b[0] - a[0]);
      const s = t * t * (3 - 2 * t);
      return [a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
    }
  }
  const l = pts[pts.length - 1];
  return [l[1], l[2]];
}

/**
 * Fabric folds: -1 (valley) .. 1 (ridge). Pleats gather into the cuff, long
 * drapes spiral up the forearm, two heavy diagonal folds hang from the elbow
 * toward the wrist and soft rings bunch inside the elbow.
 */
function fold(th, z) {
  const pleats = Math.sin(6 * th + 0.9 * Math.sin(z * 60) + 0.5) * gauss(z - 0.078, 0.028) * 0.62;
  const drape = Math.sin(2 * th + z * 36 + 1.5 * Math.sin(z * 17 + 0.4)) * 0.5 + Math.sin(3 * th - z * 55 + 2.1 + 1.2 * Math.sin(th)) * 0.34;
  const hang = Math.sin(th - z * 31 + 0.9 + 0.7 * Math.sin(2 * th + 1)) * gauss(z - 0.19, 0.075) * 0.75;
  const inner = 0.5 + 0.5 * Math.sin(th - 1.2);
  const rings = Math.sin(z * 150 + 2.4 * Math.sin(th + z * 9) + 1.3 * Math.sin(2 * th + 0.7)) * gauss(z - FORE_LEN, 0.05) * (0.35 + 0.65 * inner) * 0.9;
  const crumple = Math.sin(5 * th - z * 88 + 2.5 * Math.sin(th * 2 + z * 30)) * 0.16;
  // Narrow creases where the forearm's cloth buckles: deep, sharp valleys between broad ridges.
  const crease = -(Math.abs(Math.sin(3 * th + z * 46 + 1.1 * Math.sin(2 * th - z * 21))) ** 6) * gauss(z - 0.16, 0.085) * 0.95;
  // Sharpen: cloth creases are tighter than they are round.
  return Math.tanh(1.8 * (pleats + (drape + hang) * (1 - 0.5 * gauss(z - 0.078, 0.03)) + rings + crumple + crease)) / 0.947;
}

/** @param {import('./loft.js').LoftBuilder} lb */
export function sleeve(lb) {
  const axes = ringAxes([0, 0, 1], UP);
  const elbowWeights = (z) => {
    const u = Math.max(0, Math.min(1, (z - (FORE_LEN - 0.045)) / 0.09));
    return [BONE.FORE, 1 - u, BONE.UPPER, u];
  };
  // Hemmed cuff: an inner lip, the folded edge and the stitched band.
  const hem = [
    [0.043, 0.0334, 0.0241, 0.45],
    [0.0332, 0.0349, 0.0258, 0.8],
    [0.0345, 0.036, 0.0268, 1],
    [0.0505, 0.036, 0.027, 1],
    [0.0525, 0.0347, 0.0261, 0.72],
  ].map(([z, rx, ry, shade]) => ring([0, 0, z], axes, rx, ry, 2.4, [BONE.FORE, 1], shade));
  lb.loft(hem, { segs: 24, mat: 0, slot: SLOT.HEM });
  const zs = [];
  for (let z = 0.0525; z < 0.14; z += 0.0065) zs.push(z);
  for (let z = 0.14; z < 0.205; z += 0.0095) zs.push(z);
  for (let z = 0.205; z < 0.33; z += 0.0075) zs.push(z);
  for (let z = 0.33; z <= 0.601; z += 0.045) zs.push(z);
  const rings = zs.map((z) => {
    const [rx, ry] = sleeveRadius(z);
    return ring([0, 0, z], axes, rx, ry, 2.2, elbowWeights(z), 1);
  });
  const amp = (z) => (z < 0.062 ? (z - 0.0525) / 0.0095 : 1) * (0.15 + 0.04 * gauss(z - 0.2, 0.09));
  lb.loft(rings, {
    segs: 24,
    mat: 0,
    slot: SLOT.SLEEVE,
    mod: (i, th, r) => 1 + amp(r.c[2]) * fold(th, r.c[2]),
    // Valleys sit in shadow; the underside of the arm is darker still.
    shade: (i, th, r) => (0.66 + 0.5 * fold(th, r.c[2])) * (0.9 + 0.1 * Math.sin(th)),
    slotAt: (i, th, r) => (r.c[2] > 0.4 && r.c[2] < 0.47 ? SLOT.ARMBAND : SLOT.SLEEVE),
  });
  // Cuff adjustment strap on the thumb-side back of the wrist.
  const strapAt = 2.25;
  const sAxes = ringAxes([0, 0, 1], [Math.cos(strapAt), Math.sin(strapAt), 0]);
  const strap = [0.036, 0.049].map((z) => {
    const c = [Math.cos(strapAt) * 0.0365, Math.sin(strapAt) * 0.0272, z];
    return ring(c, sAxes, 0.0085, 0.0016, 4, [BONE.FORE, 1], 0.9);
  });
  lb.loft(strap, { segs: 8, mat: 0, slot: SLOT.HEM, cap0: 'dome', cap1: 'dome', capLen0: 0.002, capLen1: 0.002 });
}
