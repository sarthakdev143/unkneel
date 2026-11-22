// Geometry of one first-person arm (the canonical RIGHT arm; the left one is
// its mirror image; material 0 = woven cloth, 1 = the glove's synthetic leather
// and its moulded parts): a gloved hand with a shaped palm, moulded knuckle guard,
// four three-jointed fingers and a thumb, a glove cuff with its closure tab,
// and a combat-shirt sleeve with a hemmed cuff and fabric folds.
//
// Hand frame (the `hand` bone): origin at the wrist joint, fingers toward -Z,
// palm facing -Y, back of the hand +Y, thumb on the -X side. The arm runs
// back along +Z. Real adult proportions in metres, plus glove thickness.

import { LoftBuilder, ringAxes } from './loft.js';
import { BONE, SLOT, ring, gauss, smoothstep01 } from './armSpec.js';
import { sleeve } from './sleeveGeo.js';

export { BONE, BONES_PER_ARM, FORE_LEN, UPPER_LEN, SLOT } from './armSpec.js';

/** The four fingers: knuckle (MCP) position, fan angle about +Y, phalanx lengths, radii at base / PIP / DIP / tip. */
export const FINGERS = Object.freeze([
  { name: 'index', bone: BONE.I1, m: [-0.0285, 0.0012, -0.093], splay: 0.07, L: [0.043, 0.0255, 0.0225], r: [0.0106, 0.0097, 0.0089, 0.0081], dark: [0, 1] },
  { name: 'middle', bone: BONE.M1, m: [-0.0085, 0.0026, -0.0965], splay: 0.012, L: [0.0465, 0.029, 0.0235], r: [0.0108, 0.0099, 0.0091, 0.0083], dark: [1, 1] },
  { name: 'ring', bone: BONE.R1, m: [0.0115, 0.0012, -0.092], splay: -0.05, L: [0.043, 0.027, 0.023], r: [0.0101, 0.0093, 0.0086, 0.0079], dark: [1, 1] },
  { name: 'pinky', bone: BONE.P1, m: [0.03, -0.0022, -0.083], splay: -0.12, L: [0.034, 0.0195, 0.0205], r: [0.0091, 0.0084, 0.0078, 0.0071], dark: [1, 0] },
]);

/** Thumb: CMC joint, bind direction of the whole (straight) thumb, the nail-side "up", segment lengths. */
export const THUMB = Object.freeze({
  at: [-0.0255, -0.005, -0.021],
  dir: [-0.6, -0.26, -0.755],
  up: [-0.5, 0.8, 0.33],
  L: [0.04, 0.031, 0.027],
});

/**
 * Points on the hand surface, in the hand frame of the RIGHT hand, that grips
 * are aligned by (the left hand mirrors x).
 */
export const CONTACT = Object.freeze({
  wrist: [0, 0, 0],
  /** Centre of the palm, on the skin. */
  palm: [0.002, -0.017, -0.056],
  /** The web between thumb and index finger. */
  web: [-0.033, -0.006, -0.062],
  /** Middle of the proximal phalanges of the four fingers, pad side. */
  fingers: [0.002, -0.012, -0.116],
  /** Pad of the thumb tip (with the thumb in its bind pose). */
  thumbPad: [-0.083, -0.04, -0.094],
  /** Between the pads of thumb and index: where a pinched object sits. */
  pinch: [-0.03, -0.034, -0.1],
});

const UP = [0, 1, 0];

function along(o, d, s) {
  return [o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s];
}
/**
 * Tone of a glove surface round a finger or the hand (theta: +Y is the back,
 * -Y the palm side): the palm-side material is darker and sits in the hand's
 * own shadow. A gradual change round the flank, so no seam of it can zig-zag
 * across the mesh.
 */
function gloveTone(th) {
  return 1 - 0.44 * smoothstep01((-Math.sin(th) - 0.02) * 1.9);
}
function angDist(a, b) {
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

/**
 * Weight of the hand bone (vs the forearm) for something at height z over the
 * wrist: a smooth hand-over centred on the joint, so a cocked wrist bends as
 * an arc and its inside does not fold through itself.
 */
function wristWeights(z) {
  const h = 1 - smoothstep01((z + 0.024) / 0.05);
  return [BONE.HAND, h, BONE.FORE, 1 - h];
}

/** Half width, half thickness and centre of the hand's cross-section at z (wrist 0, knuckles -0.097). */
const PALM_ROWS = [
  [0.018, 0.029, 0.02, 0, 0],
  [0.004, 0.0295, 0.0196, 0, 0],
  [-0.012, 0.032, 0.019, -0.001, -0.001],
  [-0.032, 0.0385, 0.0186, -0.002, -0.002],
  [-0.054, 0.042, 0.0172, 0, -0.002],
  [-0.074, 0.0425, 0.0152, 0.001, -0.001],
  [-0.088, 0.0415, 0.0134, 0.001, 0],
  [-0.097, 0.039, 0.0112, 0.001, 0.001],
];
const PALM_POWER = 2.8;

/** The hand's cross-section at z, interpolated smoothly between the authored rows: [rx, ry, cx, cy]. */
function palmSection(z) {
  const rows = PALM_ROWS;
  if (z >= rows[0][0]) return rows[0].slice(1);
  for (let i = 1; i < rows.length; i++) {
    if (z >= rows[i][0]) {
      const a = rows[i - 1];
      const b = rows[i];
      const t = (a[0] - z) / (a[0] - b[0]);
      const s = t * t * (3 - 2 * t) * 0.5 + t * 0.5;
      return [a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s, a[3] + (b[3] - a[3]) * s, a[4] + (b[4] - a[4]) * s];
    }
  }
  return rows[rows.length - 1].slice(1);
}

/** Height of the back of the hand over the hand frame at (x, z): where a pad or rib sits. */
function backOfHand(x, z) {
  const [rx, ry, cx, cy] = palmSection(z);
  const u = Math.min(0.999, Math.abs((x - cx) / rx));
  return cy + ry * (1 - u ** PALM_POWER) ** (1 / PALM_POWER);
}

function palm(lb) {
  const axes = ringAxes([0, 0, -1], UP);
  const zs = [0.018, 0.009, 0, -0.01, -0.02, -0.031, -0.042, -0.053, -0.064, -0.074, -0.083, -0.091, -0.097];
  const rings = zs.map((z) => {
    const [rx, ry, cx, cy] = palmSection(z);
    return ring([cx, cy, z], axes, rx, ry, PALM_POWER, wristWeights(z), 1);
  });
  lb.loft(rings, {
    segs: 26,
    mat: 1,
    slot: SLOT.GLOVE,
    cap1: 'dome',
    capLen1: 0.006,
    // Thenar pad under the thumb and the softer pad along the little-finger edge; on the
    // back, the shallow valleys between the bones of the hand as they run to the knuckles.
    mod: (i, th, r) => {
      const z = r.c[2];
      const thenar = gauss(angDist(th, 5.6), 0.5) * gauss(z + 0.026, 0.026) * 0.2;
      const hypo = gauss(angDist(th, 3.75), 0.5) * gauss(z + 0.03, 0.035) * 0.1;
      const back = Math.sin(th) > 0.3 ? -0.022 * (0.5 - 0.5 * Math.cos(Math.cos(th) * 12.5)) * gauss(z + 0.07, 0.03) : 0;
      return 1 + thenar + hypo + back;
    },
    // The knuckle row runs back toward the little finger.
    warp: (i, th, r, p) => {
      const t = Math.max(0, Math.min(1, -r.c[2] / 0.097));
      const side = Math.max(0, p[0]) / 0.04;
      p[2] += t * t * 0.02 * side * side;
    },
    shade: (i, th) => gloveTone(th),
  });
}

/** Three moulded ribs fanning over the back of the hand from the knuckle guard toward the wrist. */
function backRibs(lb) {
  for (const x0 of [-0.021, -0.001, 0.019]) {
    const rings = [];
    const n = 5;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const z = -0.07 + t * 0.043;
      // Fan in toward the wrist; follow the knuckle row's sweep at the front.
      const x = x0 * (1 - 0.34 * t);
      const side = Math.max(0, x) / 0.04;
      const zz = z + (1 - t) * 0.012 * side * side;
      const y = backOfHand(x, zz) + 0.0009;
      const taper = 1 - 0.45 * t;
      rings.push(ring([x, y, zz], ringAxes([-0.34 * x0, 0, 0.043], UP), 0.0042 * taper, 0.0021 * taper, 3, [BONE.HAND, 1], 0.95));
    }
    lb.loft(rings, { segs: 8, mat: 1, slot: SLOT.RUBBER, cap0: 'dome', cap1: 'dome', capLen0: 0.003, capLen1: 0.004 });
  }
}

function finger(lb, f) {
  const d = [-Math.sin(f.splay), 0, -Math.cos(f.splay)];
  const axes = ringAxes(d, UP);
  const [L1, L2, L3] = f.L;
  const [r0, r1, r2, r3] = f.r;
  const b1 = f.bone;
  const b2 = f.bone + 1;
  const b3 = f.bone + 2;
  const H = BONE.HAND;
  const tipStart = L1 + L2 + L3 - r3 * 0.95;
  // distance along the finger, radius, bone weights, shade
  const rows = [
    [-0.013, r0 * 1.0, [H, 0.65, b1, 0.35], 0.6],
    [-0.003, r0 * 1.07, [H, 0.35, b1, 0.65], 0.8],
    [0.008, r0, [b1, 1], 0.95],
    [L1 * 0.52, r0 * 0.965, [b1, 1], 1],
    [L1 - 0.0065, r1 * 1.0, [b1, 0.82, b2, 0.18], 1],
    [L1, r1 * 1.07, [b1, 0.5, b2, 0.5], 1],
    [L1 + 0.0065, r1 * 1.0, [b1, 0.18, b2, 0.82], 1],
    [L1 + L2 * 0.52, r1 * 0.955, [b2, 1], 1],
    [L1 + L2 - 0.0055, r2 * 1.0, [b2, 0.82, b3, 0.18], 1],
    [L1 + L2, r2 * 1.055, [b2, 0.5, b3, 0.5], 1],
    [L1 + L2 + 0.0055, r2 * 1.0, [b2, 0.18, b3, 0.82], 1],
    [L1 + L2 + L3 * 0.5, r2 * 0.975, [b3, 1], 1.04],
    [tipStart, r3, [b3, 1], 1.06],
  ];
  const rings = rows.map(([s, r, b, shade]) => ring(along(f.m, d, s), axes, r, r * 0.9, 2.25, b, shade));
  lb.loft(rings, {
    segs: 12,
    mat: 1,
    slot: SLOT.GLOVE,
    cap1: 'dome',
    capLen1: r3 * 0.95,
    // Soft pad under each phalanx, slimmer at the joints' flanks.
    mod: (i, th) => (Math.sin(th) < 0 ? 1 + 0.05 * Math.sin(th) * Math.sin(th) : 1),
    shade: (i, th) => {
      const c = Math.cos(th);
      // Occlusion on the flanks that face a neighbouring finger (theta 0 = thumb side).
      const flank = c > 0.5 ? f.dark[0] * (c - 0.5) * 2 : c < -0.5 ? f.dark[1] * (-c - 0.5) * 2 : 0;
      return (1 - 0.32 * flank) * gloveTone(th);
    },
  });
  // Moulded armour pad over the first phalanx, on the back of the finger.
  const padAxes = ringAxes(d, UP);
  const pad = [0.012, L1 - 0.011].map((s) => ring(along([f.m[0], f.m[1] + r0 * 0.9, f.m[2]], d, s), padAxes, r0 * 0.62, 0.0022, 3.4, [b1, 1], 0.9));
  lb.loft(pad, { segs: 8, mat: 1, slot: SLOT.RUBBER, cap0: 'dome', cap1: 'dome', capLen0: 0.0035, capLen1: 0.0035 });
}

function thumb(lb) {
  const d = normalize(THUMB.dir);
  const axes = ringAxes(d, THUMB.up);
  const [L1, L2, L3] = THUMB.L;
  const H = BONE.HAND;
  const { T1, T2, T3 } = BONE;
  const end = L1 + L2 + L3;
  // distance, half width, half thickness, weights, shade
  const rows = [
    [-0.012, 0.0182, 0.017, [H, 0.75, T1, 0.25], 0.7],
    [0.003, 0.0178, 0.0164, [H, 0.4, T1, 0.6], 0.9],
    [0.016, 0.0166, 0.0152, [T1, 1], 1],
    [0.028, 0.0152, 0.014, [T1, 1], 1],
    [L1 - 0.0065, 0.0142, 0.0131, [T1, 0.82, T2, 0.18], 1],
    [L1, 0.0146, 0.0134, [T1, 0.5, T2, 0.5], 1],
    [L1 + 0.0065, 0.0138, 0.0125, [T1, 0.18, T2, 0.82], 1],
    [L1 + L2 * 0.5, 0.0132, 0.0117, [T2, 1], 1],
    [L1 + L2 - 0.0055, 0.013, 0.0113, [T2, 0.82, T3, 0.18], 1],
    [L1 + L2, 0.0134, 0.0115, [T2, 0.5, T3, 0.5], 1],
    [L1 + L2 + 0.0055, 0.013, 0.0109, [T2, 0.18, T3, 0.82], 1],
    [L1 + L2 + L3 * 0.52, 0.0128, 0.0102, [T3, 1], 1.04],
    [end - 0.0098, 0.0118, 0.0092, [T3, 1], 1.06],
  ];
  const rings = rows.map(([s, rx, ry, b, shade]) => ring(along(THUMB.at, d, s), axes, rx, ry, 2.3, b, shade));
  lb.loft(rings, {
    segs: 16,
    mat: 1,
    slot: SLOT.GLOVE,
    cap1: 'dome',
    capLen1: 0.0098,
    // The root is sunk into the hand on its back, so the thumb leaves the side of the hand
    // at a clean angle instead of grazing the surface it grows out of.
    mod: (i, th) => (i < 3 ? 1 - [0.5, 0.34, 0.14][i] * smoothstep01(Math.sin(th) * 1.6 + 0.35) : 1),
    // The root of the thumb is only in shadow underneath: on the back it runs into the hand unbroken.
    shade: (i, th, r) => {
      const under = smoothstep01((-Math.sin(th) - 0.05) * 3);
      return gloveTone(th) * (r.shade < 1 ? 1 + (1 / r.shade - 1) * (1 - under) : 1);
    },
  });
  // Moulded pad over the thumb's first phalanx, nail side.
  const up = axes.v;
  const pad = [L1 + 0.007, L1 + L2 - 0.007].map((s) => {
    const c = along(THUMB.at, d, s);
    return ring([c[0] + up[0] * 0.0112, c[1] + up[1] * 0.0112, c[2] + up[2] * 0.0112], axes, 0.0078, 0.0022, 3.4, [T2, 1], 0.9);
  });
  lb.loft(pad, { segs: 8, mat: 1, slot: SLOT.RUBBER, cap0: 'dome', cap1: 'dome', capLen0: 0.0035, capLen1: 0.0035 });
}

/** The web of skin and glove between the thumb and the index knuckle. */
function web(lb) {
  const d = normalize(THUMB.dir);
  const p0 = [-0.031, -0.0065, -0.071];
  const p1 = along(THUMB.at, d, THUMB.L[0] * 0.96);
  const dir = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const axes = ringAxes(dir, [-0.32, 0.92, 0.2]);
  const valley = normalize([-0.72, -0.12, -0.68]);
  const rows = [
    [0, 0.0135, 0.007, [BONE.HAND, 1], 1, 0],
    [0.34, 0.0128, 0.0068, [BONE.HAND, 0.68, BONE.T1, 0.32], 1, 0.0035],
    [0.68, 0.012, 0.0068, [BONE.HAND, 0.34, BONE.T1, 0.66], 1, 0.003],
    [1, 0.0115, 0.007, [BONE.T1, 1], 1, 0],
  ];
  const rings = rows.map(([t, rx, ry, b, shade, push]) => {
    const c = along(along(p0, dir, t), valley, push);
    return ring(c, axes, rx, ry, 2.4, b, shade);
  });
  lb.loft(rings, {
    segs: 12,
    mat: 1,
    slot: SLOT.GLOVE,
    cap0: 'dome',
    cap1: 'dome',
    capLen0: 0.004,
    capLen1: 0.004,
    shade: (i, th) => gloveTone(th),
  });
}

/** The moulded bar across the knuckles, with a boss over each one. */
function knuckleGuard(lb) {
  const axes = ringAxes([1, 0, 0], UP);
  const rings = [];
  const x0 = -0.0395;
  const x1 = 0.038;
  const n = 15;
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    let boss = 0;
    for (const f of FINGERS) boss = Math.max(boss, gauss(x - f.m[0], 0.0062));
    const side = Math.max(0, x) / 0.04;
    const z = -0.0855 + 0.02 * side * side + (x < 0 ? x * 0.06 : 0);
    const y = 0.0118 + 0.0022 * Math.sqrt(Math.max(0, 1 - (x / 0.047) ** 2));
    rings.push(ring([x, y, z], axes, 0.0105 + boss * 0.0012, 0.0042 + boss * 0.0028, 3, [BONE.HAND, 1], 0.92 + boss * 0.1));
  }
  lb.loft(rings, { segs: 10, mat: 1, slot: SLOT.RUBBER, cap0: 'dome', cap1: 'dome', capLen0: 0.004, capLen1: 0.004 });
}

/** The knitted glove cuff over the wrist and its hook-and-loop closure tab. */
function gloveCuff(lb) {
  const axes = ringAxes([0, 0, 1], UP);
  // The front edge is a rolled lip that stands clear of the hand all the way round and
  // tucks in under itself: it meets the hand at a steep angle, never grazing along it.
  const lip = [
    [-0.0125, -0.0014, 0.8],
    [-0.0108, 0.0013, 0.9],
    [-0.0072, 0.0022, 1.03],
    [-0.002, 0.0021, 1],
  ].map(([z, proud, shade]) => {
    const [rx, ry, cx, cy] = palmSection(z);
    return ring([cx, cy, z], axes, rx + proud, ry + proud * 1.15, PALM_POWER, wristWeights(z), shade);
  });
  // z, half width, half thickness, shade, strap: the webbing wrist strap stands a millimetre proud of the knit.
  const rows = [
    [0.007, 0.0318, 0.0222, 1, 0],
    [0.0125, 0.0318, 0.0223, 0.8, 0],
    [0.0135, 0.0329, 0.0234, 1, 1],
    [0.0245, 0.033, 0.0236, 1, 1],
    [0.0255, 0.0319, 0.0226, 0.8, 0],
    [0.039, 0.0322, 0.0229, 1, 0],
    [0.041, 0.033, 0.0237, 1.05, 0],
    [0.05, 0.033, 0.0237, 1.05, 0],
    [0.0525, 0.0295, 0.0205, 0.6, 0],
  ];
  const strapFrom = lip.length + 2;
  const rings = lip.concat(rows.map(([z, rx, ry, shade]) => ring([0, 0, z], axes, rx, ry, 2.5, wristWeights(z), shade)));
  lb.loft(rings, {
    segs: 22,
    mat: 0,
    slot: SLOT.CUFF,
    // Elastic rib knit: every other wale stands out, on the cuff but not on the strap or the lip.
    mod: (i, th) => (i >= lip.length && i !== strapFrom && i !== strapFrom + 1 ? 1 + 0.012 * Math.cos(11 * th) : 1),
    shade: (i, th) => (i === strapFrom || i === strapFrom + 1 ? 1 : 0.93 + 0.09 * Math.cos(11 * th)),
    slotAt: (i) => (i === strapFrom || i === strapFrom + 1 ? SLOT.STRAP : SLOT.CUFF),
  });
  // Closure tab across the back of the wrist.
  const tabAxes = ringAxes([1, 0, 0], UP);
  const tab = [];
  for (let i = 0; i <= 5; i++) {
    const x = -0.011 + i * 0.006;
    const y = 0.0224 * Math.sqrt(Math.max(0, 1 - (x / 0.0318) ** 2)) + 0.0012;
    tab.push(ring([x, y, 0.019], tabAxes, 0.0105, 0.002, 4, wristWeights(0.019), 0.95));
  }
  lb.loft(tab, { segs: 8, mat: 1, slot: SLOT.RUBBER, cap0: 'dome', cap1: 'dome', capLen0: 0.0025, capLen1: 0.0025 });
}

function normalize(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * Build the canonical right arm.
 * @returns {LoftBuilder}
 */
export function buildArm() {
  const lb = new LoftBuilder();
  sleeve(lb);
  gloveCuff(lb);
  palm(lb);
  knuckleGuard(lb);
  backRibs(lb);
  for (const f of FINGERS) finger(lb, f);
  thumb(lb);
  web(lb);
  return lb;
}

/**
 * Bind transforms of the hand's finger bones, right hand: position relative
 * to the parent bone and the 3x3 basis (columns x, y, z) of the bone.
 * @returns {Array<{bone: number, parent: number, pos: number[], x: number[], y: number[], z: number[]}>}
 */
export function fingerBindFrames() {
  const out = [];
  const identity = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  for (const f of FINGERS) {
    const c = Math.cos(f.splay);
    const s = Math.sin(f.splay);
    // Rotation about +Y by the fan angle: -Z turns toward -X.
    out.push({ bone: f.bone, parent: BONE.HAND, pos: f.m, x: [c, 0, -s], y: [0, 1, 0], z: [s, 0, c] });
    out.push({ bone: f.bone + 1, parent: f.bone, pos: [0, 0, -f.L[0]], ...identity });
    out.push({ bone: f.bone + 2, parent: f.bone + 1, pos: [0, 0, -f.L[1]], ...identity });
  }
  const d = normalize(THUMB.dir);
  const axes = ringAxes(d, THUMB.up);
  // Bone -Z along the thumb, +Y toward the nail, +X the flexion axis.
  const z = [-d[0], -d[1], -d[2]];
  const y = axes.v;
  const x = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
  out.push({ bone: BONE.T1, parent: BONE.HAND, pos: THUMB.at, x, y, z });
  out.push({ bone: BONE.T2, parent: BONE.T1, pos: [0, 0, -THUMB.L[0]], ...identity });
  out.push({ bone: BONE.T3, parent: BONE.T2, pos: [0, 0, -THUMB.L[1]], ...identity });
  return out;
}
