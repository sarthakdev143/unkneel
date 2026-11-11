// Office desk (1.5 x 0.76 x 0.75 m), the visitor's side toward -Z: a laminate
// top with a dark edge band on a steel panel leg and a three-drawer steel
// pedestal (one drawer left pulled out), a modesty panel between them. On it a
// dead tube monitor, its keyboard and a desk telephone.

import { dressingSlot } from './lib/townMesh.js';

export const meta = { shading: { ao: 0.62, radius: 0.2, ground: 0.24, groundHeight: 0.16, mottle: 0.05 } };

const TOP = 0.754;
const TOP_T = 0.032;
const UNDER = TOP - TOP_T;
const STEEL = 0x85887f;
const STEEL_DARK = 0x5d605b;
const CASE = 0xb3aa92;
const KEYS = 0x8d8672;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');
  const loose = dressingSlot(kit);
  const body = kit.vary(STEEL, 0.05);

  // ---- carcass ---------------------------------------------------------------
  // Panel leg on the left with a folded foot.
  kit.box(steel, [-0.722, UNDER / 2, 0], [0.026, UNDER, 0.66], { grain: 'z', bevel: 0.005, faces: 'px nx pz nz', color: body });
  kit.box(steel, [-0.718, 0.016, 0], [0.06, 0.032, 0.7], { grain: 'z', bevel: 0.006, faces: 'px nx pz nz py', color: STEEL_DARK });
  // Modesty panel.
  kit.box(steel, [-0.215, 0.5, -0.3], [0.99, 0.444, 0.018], { grain: 'z', faces: 'pz nz ny', color: kit.scale(body, 0.96) });
  // Pedestal on a recessed plinth.
  const px = 0.5;
  kit.box(steel, [px, 0.03, -0.005], [0.38, 0.06, 0.56], { grain: 'z', faces: 'px nx pz nz', color: 0x33352f });
  kit.box(steel, [px, 0.06 + (UNDER - 0.06) / 2, -0.005], [0.44, UNDER - 0.06, 0.61], { grain: 'z', bevel: 0.006, faces: 'px nx pz nz', color: body });
  // Drawer fronts on the sitter's side (+Z); the middle one stands open.
  const face = 0.3;
  const fronts = [
    [0.6, 0.118, 0],
    [0.466, 0.118, 0.04 + rng.range(0, 0.03)],
    [0.238, 0.31, 0],
  ];
  for (const [y, h, pull] of fronts) {
    if (pull > 0) {
      // The drawer box behind an open front, dark inside.
      kit.box(steel, [px, y, face + pull / 2 - 0.004], [0.39, h - 0.012, pull], { grain: 'z', faces: 'px nx py', color: kit.scale(body, 0.8) });
      kit.box(steel, [px, y + h / 2 - 0.0065, face + pull / 2 - 0.006], [0.366, 0.002, pull - 0.008], { grain: 'z', faces: 'py', color: 0x1b1c1a, occlude: false });
    }
    kit.box(steel, [px, y, face + pull + 0.007], [0.424, h, 0.014], { grain: 'z', bevel: 0.004, faces: 'pz px nx py ny', color: kit.vary(body, 0.04) });
    // Bar pull.
    kit.box(steel, [px, y + h / 2 - 0.04, face + pull + 0.02], [0.13, 0.014, 0.014], { grain: 'z', faces: 'pz px nx py ny', color: 0xa9aba6 });
  }
  kit.cylinder(steel, [px + 0.165, 0.625, face + 0.013], 0.009, 0.005, { axis: 'z', segs: 6, caps: 'top', color: 0xb0b2ac, occlude: false });

  // ---- top ---------------------------------------------------------------------
  kit.box(loose, [0, TOP - TOP_T / 2, 0], [1.496, TOP_T, 0.746], { faces: 'px nx pz nz ny', color: 0x35332f });
  kit.box(loose, [0, TOP - 0.001, 0], [1.488, 0.002, 0.738], { faces: 'py', color: 0x9a9483 });

  // Years of use: a spill that dried where the cup stood, grime along the back edge.
  kit.mark('oil_stain', { at: [rng.range(0.15, 0.3), TOP + 0.001, rng.range(0.05, 0.2)], normal: [0, 1, 0], up: [0, 0, -1], size: [0.3, 0.24], opacity: 0.3 });
  kit.mark('grime', { at: [0, TOP + 0.001, -0.3], normal: [0, 1, 0], up: [0, 0, 1], size: [1.4, 0.16], opacity: 0.4 });

  // ---- monitor: a 15 inch tube set, screen toward the sitter ------------------------
  kit.push([-0.2 + rng.range(-0.04, 0.04), TOP, -0.1], [0, rng.range(-0.3, 0.3), 0]);
  kit.cylinder(loose, [0, 0, 0], 0.105, 0.022, { r2: 0.09, segs: 8, caps: 'top', color: kit.scale(CASE, 0.92) });
  kit.cylinder(loose, [0, 0.022, 0], 0.05, 0.03, { segs: 6, caps: 'none', color: kit.scale(CASE, 0.8) });
  // Housing: deep at the back, seen from the side (-z, y).
  kit.extrude(loose, [0, 0.05, 0], [[-0.17, 0], [0.1, 0.022], [0.2, 0.075], [0.2, 0.24], [0.11, 0.305], [-0.11, 0.33], [-0.17, 0.33]], 0.375, { axis: 'x', crease: 40, color: CASE });
  // Bezel and the dead glass.
  for (const [x, y, w, h] of [[0, 0.3, 0.375, 0.03], [0, 0.025, 0.375, 0.05], [-0.17, 0.165, 0.035, 0.24], [0.17, 0.165, 0.035, 0.24]]) {
    kit.box(loose, [x, 0.05 + y, 0.174], [w, h, 0.012], { faces: 'pz px nx py ny', color: kit.scale(CASE, 1.04) });
  }
  kit.box(loose, [0, 0.05 + 0.165, 0.1725], [0.306, 0.242, 0.002], { faces: 'pz', color: 0x0d1012, occlude: false });
  kit.box(loose, [0.13, 0.05 + 0.024, 0.181], [0.018, 0.008, 0.003], { faces: 'pz', color: 0x4b4a42, occlude: false });
  kit.pop();

  // ---- keyboard ---------------------------------------------------------------------
  kit.push([-0.2 + rng.range(-0.06, 0.06), TOP, 0.22], [0, rng.range(-0.25, 0.25), 0]);
  kit.box(loose, [0, 0.012, 0], [0.45, 0.022, 0.16], { bevel: 0.005, rot: [0.07, 0, 0], faces: 'py px nx pz nz', color: CASE });
  for (let r = 0; r < 5; r++) {
    const z = -0.048 + r * 0.025;
    kit.box(loose, [r === 4 ? 0 : -0.035, 0.0265 - z * 0.07, z], [r === 4 ? 0.2 : 0.33, 0.007, 0.019], { rot: [0.07, 0, 0], faces: 'py pz', color: kit.scale(KEYS, r % 2 ? 1 : 0.94) });
  }
  kit.box(loose, [0.172, 0.0265, -0.012], [0.07, 0.007, 0.09], { rot: [0.07, 0, 0], faces: 'py pz nx', color: KEYS });
  kit.pop();
  // Its lead back to the set.
  kit.tube(loose, [[-0.1, TOP + 0.004, 0.15], [0.02, TOP + 0.004, 0.08], [0.04, TOP + 0.004, -0.06], [-0.06, TOP + 0.004, -0.2]], 0.0035, { segs: 3, caps: false, color: 0x2a2a28 });

  // ---- telephone ----------------------------------------------------------------------
  kit.push([0.5 + rng.range(-0.05, 0.05), TOP, -0.12 + rng.range(-0.05, 0.05)], [0, rng.range(-0.5, 0.5), 0]);
  kit.extrude(loose, [0, 0, 0], [[-0.11, 0], [0.11, 0], [0.11, 0.062], [-0.11, 0.03]], 0.17, { axis: 'x', color: 0x3b3a36 });
  // Handset across the cradle at the back, the keypad on the slope in front of it.
  kit.box(loose, [0, 0.08, -0.065], [0.2, 0.026, 0.045], { bevel: 0.008, color: 0x34332f });
  for (const s of [-1, 1]) kit.box(loose, [s * 0.078, 0.069, -0.065], [0.05, 0.03, 0.052], { faces: 'px nx pz nz', color: 0x2e2d2a });
  kit.box(loose, [0, 0.0412, 0.04], [0.1, 0.002, 0.07], { rot: [0.145, 0, 0], faces: 'py', color: 0x7b786c, occlude: false });
  kit.pop();
  // A sheaf of papers by the telephone.
  kit.box(loose, [0.42, TOP + 0.005, 0.2], [0.21, 0.01, 0.297], { rot: [0, rng.range(-0.3, 0.3), 0], faces: 'py px nx pz nz', color: 0xcfc9b6 });
}
