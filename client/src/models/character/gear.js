// The soldier's kit in the bind pose: high-cut helmet with cover, rails,
// shroud and comms headset, ballistic goggles, chin strap, plate carrier with
// magazine pouches, radio and back panel, battle belt with holster and
// pouches, knee pads, cargo pockets and the team armbands.

import { B } from './rig.js';
import { SURF } from './meshKit.js';
import { SLOT } from './palette.js';

const TAU = Math.PI * 2;
const HX = 0.095;
const SX = 0.2;
const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Helmet shell: brim outline and height by direction (dx to the right, dz to the back). */
function helmetPoint(u, v, grow = 0) {
  const a = u * TAU;
  const dx = Math.cos(a);
  const dz = Math.sin(a);
  const e = 2 / 2.3;
  const sx = Math.sign(dx) * Math.abs(dx) ** e;
  const sz = Math.sign(dz) * Math.abs(dz) ** e;
  const rx = 0.12 + grow;
  const rz = (dz < 0 ? 0.136 : 0.142) + grow;
  // High cut: the brim sits above the brow, rises over the ears and drops to the nape.
  const back = Math.max(0, dz);
  const side = Math.abs(dx);
  const brim = 1.706 - 0.05 * back ** 1.6 + 0.014 * smooth(0.55, 1, side) * (1 - back * 0.6);
  const t = v * (Math.PI / 2);
  const rho = Math.cos(t) ** 0.7;
  const y = brim + (1.8 + grow - brim) * Math.sin(t);
  return [sx * rx * rho, y, 0.006 + sz * rz * rho];
}

/** @param {import('./meshKit.js').MeshKit} k */
export function buildHeadGear(k) {
  k.set({ bone: B.HEAD, slot: SLOT.GEAR, surf: [0.92, 1, 0, 0.8], shade: 1 });
  const nu = k.seg(16);
  // Shell with its fabric cover; a lip turns the brim inward so it has thickness.
  k.shell(nu, k.lod === 0 ? 6 : 4, (u, v) => helmetPoint(u, v), { pole: true, inside: [0, 1.7, 0] });
  k.set({ slot: SLOT.POLYMER, surf: SURF.rubber, shade: 0.8 });
  k.shell(
    nu,
    1,
    (u, v) => {
      const p = helmetPoint(u, 0);
      const s = 1 - v * 0.12;
      return [p[0] * s, p[1] + v * 0.004, 0.006 + (p[2] - 0.006) * s];
    },
    { inside: [0, 1.9, 0] },
  );

  // Goggles: a foam frame wrapped round the face with a dark lens set into it.
  const arc = (t, r, grow) => {
    const a = (t - 0.5) * 2.5; // about +-72 degrees
    return [Math.sin(a) * (0.083 + grow), 0, -Math.cos(a) * (r + grow) + 0.004];
  };
  const nf = k.lod === 0 ? 8 : 4;
  const framePath = [];
  const frameOut = [];
  for (let i = 0; i <= nf; i++) {
    const p = arc(i / nf, 0.088, 0);
    framePath.push([p[0], 1.628, p[2]]);
    const l = Math.hypot(p[0] / 0.083, (p[2] - 0.004) / 0.088);
    frameOut.push([p[0] / 0.083 / l, 0, (p[2] - 0.004) / 0.088 / l]);
  }
  k.set({ slot: SLOT.POLYMER, surf: SURF.rubber, shade: 1 });
  // strap() extrudes along the normal: lay the band on its side so "width" is the frame's height.
  k.loft(
    framePath.map((p, i) => ({
      c: p,
      u: [0, 1, 0],
      v: frameOut[i],
      pts: Float64Array.from([0, 0, 0.074, 0, 0.074, 0.018, 0.066, 0.024, 0.008, 0.024, 0, 0.018]),
    })),
    { capA: true, capB: true },
  );
  k.set({ slot: SLOT.LENS, surf: SURF.lens });
  k.shell(
    nf,
    2,
    (u, v) => {
      const p = arc(0.06 + u * 0.88, 0.088, 0.0255);
      const bulge = Math.sin(v * Math.PI) * 0.003;
      return [p[0] * (1 + bulge * 8), 1.64 + v * 0.05, p[2] - bulge];
    },
    { open: true, inside: [0, 1.66, 0] },
  );

  // Rails, shroud, rear battery pouch.
  k.set({ slot: SLOT.POLYMER, surf: SURF.polymer, shade: 1 });
  k.sides(() => {
    k.box([0.121, 1.73, 0.012], [0.012, 0.022, 0.1], { bevel: 0.004, lite: true });
    // Comms headset under the cut of the shell.
    k.set({ slot: SLOT.POLYMER, surf: SURF.rubber });
    k.box([0.097, 1.654, 0.014], [0.034, 0.082, 0.066], { bevel: 0.012, round: 0.02 });
    k.set({ slot: SLOT.POLYMER, surf: SURF.polymer });
  });
  k.box([0, 1.744, -0.124], [0.042, 0.036, 0.014], { bevel: 0.004, rot: [-0.42, 0, 0], lite: true });
  k.set({ slot: SLOT.GEAR_DARK, surf: SURF.nylon });
  if (k.lod === 0) k.box([0, 1.7, 0.14], [0.074, 0.04, 0.026], { bevel: 0.008, rot: [0.2, 0, 0] });

  if (k.lod === 0) {
    // Boom microphone from the left ear cup.
    k.set({ slot: SLOT.POLYMER, surf: SURF.rubber });
    k.strap(
      [
        [-0.1, 1.632, -0.012],
        [-0.096, 1.604, -0.06],
        [-0.062, 1.592, -0.096],
      ],
      0.007,
      0.007,
      { normal: [-1, 0, 0] },
    );
    k.box([-0.05, 1.59, -0.103], [0.026, 0.014, 0.014], { bevel: 0.004, rot: [0, 0.7, 0], lite: true });
    // Chin strap: rail to chin cup and back up the other side.
    k.set({ slot: SLOT.WEBBING, surf: SURF.webbing });
    const half = [
      [0.108, 1.704, 0.004],
      [0.09, 1.645, -0.032],
      [0.066, 1.588, -0.064],
      [0.032, 1.553, -0.086],
    ];
    const path = [...half, [0, 1.546, -0.094], ...half.map(([x, y, z]) => [-x, y, z]).reverse()];
    k.strap(path, 0.017, 0.004, { normal: (i) => [path[i][0], path[i][1] - 1.63, path[i][2] * 0.9] });
    // Goggle strap over the shell.
    const strap = [];
    for (let i = 0; i <= 10; i++) {
      const u = 0.25 + (i / 10 - 0.5) * 0.62;
      const p = helmetPoint(u, 0.16, 0.002);
      strap.push([p[0], p[1] + 0.006, p[2]]);
    }
    k.set({ slot: SLOT.POLYMER, surf: SURF.webbing });
    k.strap(strap, 0.026, 0.004, { normal: (i) => [strap[i][0], 0, strap[i][2]] });
  }
}

/** Plate outline (shooter's cut) around the origin, counter-clockwise. */
const PLATE = [-0.13, -0.14, -0.118, -0.152, 0.118, -0.152, 0.13, -0.14, 0.13, 0.07, 0.072, 0.15, -0.072, 0.15, -0.13, 0.07];
const scaled = (pts, s) => Float64Array.from(pts, (v) => v * s);

/** @param {import('./meshKit.js').MeshKit} k */
export function buildCarrier(k) {
  k.set({ bone: B.SPINE3, slot: SLOT.GEAR, surf: SURF.nylon, shade: 1 });
  const ring = (z, s, extra) => ({ c: [0, 1.3, z], u: [1, 0, 0], v: [0, 1, 0], pts: scaled(PLATE, s), ...extra });
  // Front plate bag, wrapped round the chest.
  let mark = k.loft([ring(-0.1, 1), ring(-0.148, 1), ring(-0.16, 0.93)], { capB: true, softCaps: true });
  k.warp(mark, (x, y, z) => [x, y, z + 1.15 * x * x + (y - 1.3) * 0.04]);
  // Back plate bag.
  mark = k.loft([ring(0.095, 1), ring(0.14, 1), ring(0.152, 0.93)], { capB: true, softCaps: true });
  k.warp(mark, (x, y, z) => [x, y + 0.01, z - 1.0 * x * x - (y - 1.3) * 0.02]);

  // Cummerbund.
  k.set({ bone: B.SPINE2, shade: 0.94 });
  k.tubeY(16, [
    [1.15, 0, 0.013, 0.162, 0.116, 0.104, { shade: 0.7 }],
    [1.156, 0, 0.013, 0.17, 0.124, 0.112],
    [1.268, 0, 0.014, 0.18, 0.131, 0.117],
    [1.274, 0, 0.014, 0.172, 0.124, 0.11, { shade: 0.7 }],
  ]);

  // Padded shoulder straps over the trapezius.
  k.set({ bone: B.SPINE3, shade: 0.96 });
  k.sides(() => {
    const path = [
      [0.092, 1.432, -0.128],
      [0.098, 1.474, -0.078],
      [0.102, 1.493, 0.008],
      [0.098, 1.476, 0.09],
      [0.092, 1.436, 0.13],
    ];
    k.strap(path, 0.062, 0.016, { normal: (i) => [0.02, path[i][1] - 1.4, path[i][2] - 0.008] });
  });

  // Triple magazine placard with the magazines showing.
  for (let i = -1; i <= 1; i++) {
    const x = i * 0.079;
    const z = -0.172 + 1.15 * x * x;
    const yaw = -i * 0.18;
    k.set({ slot: SLOT.GEAR, surf: SURF.nylon, shade: 0.9 });
    k.box([x, 1.222, z], [0.072, 0.128, 0.036], { bevel: 0.008, rot: [0, yaw, 0], top: { shade: 0.62 } });
    k.set({ slot: SLOT.POLYMER, surf: SURF.polymer, shade: 1 });
    k.box([x, 1.298, z + 0.001], [0.058, 0.05, 0.024], { bevel: 0.005, rot: [0.1, yaw, 0], lite: true });
  }
  // Admin panel on the upper chest.
  k.set({ slot: SLOT.GEAR_DARK, surf: SURF.nylon, shade: 1 });
  if (k.lod === 0) k.box([0, 1.388, -0.166], [0.15, 0.06, 0.014], { bevel: 0.004, rot: [0.06, 0, 0], lite: true });

  // Back panel with a rolled top.
  k.box([0, 1.29, 0.168], [0.19, 0.25, 0.042], { bevel: 0.016, rot: [-0.03, 0, 0] });
  k.set({ slot: SLOT.GEAR, shade: 0.9 });
  if (k.lod === 0) {
    k.box([0, 1.425, 0.156], [0.15, 0.036, 0.036], { bevel: 0.012 });
    // Rows of webbing across the panel.
    k.set({ slot: SLOT.WEBBING, surf: SURF.webbing, shade: 1.15 });
    for (const y of [1.215, 1.275, 1.335]) k.box([0, y, 0.191 - (y - 1.29) * 0.03], [0.168, 0.02, 0.006], { bevel: 0.002, lite: true });
  }

  // Radio on the left of the back, whip antenna, push-to-talk on the strap.
  k.set({ bone: B.SPINE2, slot: SLOT.POLYMER, surf: SURF.polymer, shade: 1 });
  k.box([-0.142, 1.235, 0.098], [0.058, 0.14, 0.036], { bevel: 0.008, rot: [0, -0.75, 0] });
  k.set({ bone: B.SPINE3 });
  k.box([-0.148, 1.43, 0.104], [0.009, 0.27, 0.009], { bevel: 0.002, rot: [-0.08, 0, 0.05], lite: true });
  if (k.lod === 0) k.box([-0.098, 1.44, -0.118], [0.03, 0.044, 0.022], { bevel: 0.005, rot: [0.5, 0, 0], lite: true });
}

/** @param {import('./meshKit.js').MeshKit} k */
export function buildBelt(k) {
  k.set({ bone: B.PELVIS, slot: SLOT.GEAR_DARK, surf: SURF.webbing, shade: 1 });
  k.tubeY(16, [
    [1.008, 0, 0.008, 0.172, 0.11, 0.124, { shade: 0.7 }],
    [1.014, 0, 0.008, 0.18, 0.118, 0.132],
    [1.06, 0, 0.009, 0.176, 0.117, 0.124],
    [1.066, 0, 0.009, 0.166, 0.11, 0.114, { shade: 0.7 }],
  ]);
  k.set({ slot: SLOT.POLYMER, surf: SURF.polymer });
  if (k.lod === 0) k.box([0, 1.037, -0.118], [0.05, 0.04, 0.012], { bevel: 0.004, lite: true });
  // Holster on the right hip with the pistol grip showing.
  k.box([0.186, 0.972, 0.004], [0.04, 0.16, 0.086], { bevel: 0.009, rot: [0.12, 0, -0.06], taper: 0.92 });
  k.box([0.186, 1.07, 0.03], [0.026, 0.066, 0.04], { bevel: 0.006, rot: [0.42, 0, -0.06] });
  // Pistol magazines front left, dump pouch behind them, medical pouch at the back.
  k.set({ slot: SLOT.GEAR, surf: SURF.nylon, shade: 0.92 });
  if (k.lod === 0) {
    k.box([-0.118, 1.03, -0.092], [0.034, 0.084, 0.03], { bevel: 0.006, rot: [0, -0.7, 0], top: { shade: 0.6 } });
    k.box([-0.156, 1.03, -0.056], [0.034, 0.084, 0.03], { bevel: 0.006, rot: [0, -1.1, 0], top: { shade: 0.6 } });
  }
  k.box([-0.168, 1.0, 0.07], [0.058, 0.1, 0.1], { bevel: 0.016, rot: [0, 0.35, 0] });
  k.box([0.05, 1.008, 0.14], [0.13, 0.09, 0.056], { bevel: 0.014, rot: [0, -0.12, 0] });
}

/** @param {import('./meshKit.js').MeshKit} k */
export function buildLimbGear(k) {
  k.sides(() => {
    // Knee pad: hard cap on the half-angle bone, straps above and below the joint.
    k.set({ bone: B.KNEE_R, slot: SLOT.PAD, surf: SURF.polymer, shade: 1 });
    k.shell(
      k.seg(10),
      k.lod === 0 ? 3 : 2,
      (u, v) => {
        const a = u * TAU;
        const rho = 1 - v;
        const dome = 1 - rho * rho;
        // The rim hugs the front of the knee: back at the sides, forward on the centre line.
        const xn = Math.cos(a) * rho;
        // (Its edge is sunk into the trouser leg, so no gap opens when the knee bends.)
        const wrap = -0.02 - 0.042 * Math.sqrt(Math.max(0, 1 - 0.85 * xn * xn));
        return [HX + xn * 0.061, 0.528 + Math.sin(a) * 0.074 * rho, wrap - dome * 0.042, 0.82 + 0.22 * dome];
      },
      { pole: true, inside: [HX, 0.528, 0] },
    );
    if (k.lod === 0) {
      k.set({ slot: SLOT.WEBBING, surf: SURF.webbing });
      k.tubeY(12, [
        [0.578, HX, -0.002, 0.077, 0.082, 0.078, { bone: B.THIGH_R }],
        [0.554, HX, -0.003, 0.076, 0.081, 0.076, { bone: B.THIGH_R }],
      ]);
      k.tubeY(12, [
        [0.5, HX, -0.003, 0.073, 0.078, 0.074, { bone: B.SHIN_R }],
        [0.476, HX, -0.002, 0.071, 0.075, 0.074, { bone: B.SHIN_R }],
      ]);
    }
    // Elbow pad: strapped to the forearm and reaching just past the joint, so it stays flush
    // with the sleeve and becomes the point of the elbow when the arm bends.
    if (k.lod === 0) {
      k.set({ bone: B.LOARM_R, slot: SLOT.PAD, surf: SURF.polymer, shade: 1 });
      k.shell(
        8,
        2,
        (u, v) => {
          const a = u * TAU;
          const rho = 1 - v;
          const xn = Math.cos(a) * rho;
          const yn = Math.sin(a) * rho;
          const wrap = 0.01 + 0.036 * Math.sqrt(Math.max(0, 1 - 0.85 * xn * xn));
          // Deepest over the joint, shallower down the forearm.
          const dome = (1 - rho * rho) * (0.026 + 0.006 * yn);
          return [SX + xn * 0.045, 1.126 + yn * (yn > 0 ? 0.05 : 0.056), 0.005 + wrap + dome, 0.85 + 0.2 * (1 - rho * rho)];
        },
        { pole: true, inside: [SX, 1.126, 0] },
      );
    }
    // Cargo pocket with its flap on the outside of the thigh.
    k.set({ bone: B.THIGH_R, slot: SLOT.FABRIC, surf: [1, 1, 0.35, 1], shade: 0.96 });
    k.box([HX + 0.094, 0.775, 0.006], [0.024, 0.15, 0.118], { bevel: 0.009, rot: [0, 0, 0.03] });
    if (k.lod === 0) k.box([HX + 0.1, 0.836, 0.006], [0.018, 0.042, 0.124], { bevel: 0.006, rot: [0, 0, 0.03], lite: true });

    // Team armband and, above it, the sleeve pocket.
    k.set({ bone: B.UPARM_R, slot: SLOT.ARMBAND, surf: [0.85, 1, 0, 0], shade: 1 });
    k.tubeY(10, [
      [1.288, SX + 0.001, 0.005, 0.054, 0.056, 0.057, { shade: 0.7 }],
      [1.292, SX + 0.001, 0.005, 0.06, 0.062, 0.063],
      [1.332, SX + 0.002, 0.005, 0.062, 0.064, 0.065],
      [1.336, SX + 0.002, 0.005, 0.056, 0.058, 0.059, { shade: 0.7 }],
    ]);
    if (k.lod === 0) {
      k.set({ slot: SLOT.FABRIC, surf: [1, 1, 0.2, 1], shade: 0.95 });
      k.box([SX + 0.064, 1.4, 0.005], [0.012, 0.085, 0.074], { bevel: 0.004, rot: [0, 0, -0.02], lite: true });
    }
  });
}
