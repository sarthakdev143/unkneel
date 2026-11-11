// Outdoor condenser unit (1.0 x 0.85 x 0.5 m): a sheet-steel cabinet on two
// feet, the propeller fan close behind a wire guard in a shallow pressed duct
// on the -Z face (decals: true: nothing on a face lies deeper than 2 cm), the finned coil wrapping the back and one side, a service cover with
// the insulated refrigerant lines and a conduit stub on the other side.

import { hinge, louvre, onFace, plate, recolor, dusty, bolts, marker } from './lib/machine.js';
import { STENCIL } from './lib/palette.js';

export const meta = { shading: { ao: 0.6, radius: 0.14, ground: 0.3, groundHeight: 0.2, mottle: 0.06, bleach: 0.04 } };

const W = 1.0;
const H = 0.85;
const D = 0.5;
const HX = W / 2;
const HZ = D / 2;
const FOOT = 0.045;
/** Cabinet panels sit this far inside the collision faces; the guard, covers and pipes stand proud of them. */
const SKIN = 0.016;
/** The fan panel is nearly flush, so its duct (this deep) still ends within 2 cm of the collision face. */
const FRONT_SKIN = 0.003;
const DUCT = 0.016;
const CASE = 0xb4b0a2;
const CASE_DARK = 0x9d998c;
const FAN_X = -0.14;
const FAN_Y = 0.445;
const FAN_R = 0.255;
const SEGS = 16;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');
  const dark = kit.surface('rubber');
  const fins = kit.surface('metal_corrugated');
  const start = marker(steel);
  const tone = () => kit.vary(CASE, 0.03);

  // Feet: two pressed rails with a mounting hole each end.
  for (const s of [-1, 1]) kit.box(steel, [s * 0.36, FOOT / 2, 0], [0.07, FOOT, D], { faces: 'px nx pz nz', color: 0x3c3e40, grain: 'z' });
  // Base pan.
  kit.box(steel, [0, FOOT + 0.012, 0], [W - 0.012, 0.024, D - 0.012], { faces: 'px nx pz nz', color: CASE_DARK });

  // ---- front (-Z): fan panel with a real opening, and the plain strip beside it --------
  onFace(kit, 'nz', HZ - FRONT_SKIN, () => {
    const x0 = -HX + 0.004;
    const x1 = 0.17;
    const y0 = FOOT;
    const y1 = H - 0.03;
    /** Point i of 16 round the panel's rectangular edge, starting at the middle of the right side, clockwise. */
    const edge = (i) => {
      const side = Math.floor(i / 4) % 4;
      const t = (i % 4) / 4 + 0.5;
      const f = t > 1 ? t - 1 : t;
      const wrap = t > 1 ? (side + 1) % 4 : side;
      // sides in clockwise order seen from outside: right (down), bottom (leftward), left (up), top (rightward)
      if (wrap === 0) return [x1, y1 + (y0 - y1) * f];
      if (wrap === 1) return [x1 + (x0 - x1) * f, y0];
      if (wrap === 2) return [x0, y0 + (y1 - y0) * f];
      return [x0 + (x1 - x0) * f, y1];
    };
    const panel = (u, v) => {
      const i = Math.round(u * SEGS) % SEGS;
      const a = -(i / SEGS) * Math.PI * 2;
      const e = edge(i);
      const c = [FAN_X + Math.cos(a) * FAN_R, FAN_Y + Math.sin(a) * FAN_R];
      return [c[0] + (e[0] - c[0]) * v, c[1] + (e[1] - c[1]) * v, 0];
    };
    const shift = [rng.range(0, 1), rng.range(0, 1)];
    // Planar texture mapping: the automatic one would wrap the sheet's grain round the opening.
    kit.sheet(steel, SEGS, 1, panel, { color: tone(), occlude: true, uv: (u, v) => [shift[0] + panel(u, v)[0] / steel.tile, shift[1] + panel(u, v)[1] / steel.tile] });
    // The duct behind the opening, the motor bracket and the fan.
    kit.lathe(steel, [FAN_X, FAN_Y, 0], [[FAN_R, 0], [FAN_R - 0.01, -DUCT]], { axis: 'z', segs: SEGS, capTop: false, capBottom: false, color: CASE_DARK });
    kit.lathe(dark, [FAN_X, FAN_Y, 0], [[FAN_R - 0.01, -DUCT], [0.01, -DUCT]], { axis: 'z', segs: SEGS, capTop: false, capBottom: false, color: 0x0a0a0a });
    const blade = 0x6f7478;
    const spin = rng.range(0, 1.2);
    for (let i = 0; i < 5; i++) {
      const a = spin + (i / 5) * Math.PI * 2;
      const p = (r, da, z) => [FAN_X + Math.cos(a + da) * r, FAN_Y + Math.sin(a + da) * r, z];
      kit.quad(steel, p(0.05, -0.5, -0.013), p(0.228, -0.34, -0.014), p(0.228, 0.28, -0.003), p(0.05, 0.42, -0.004), { color: blade, uv: [0.1, 0.1, 0.2, 0.2] });
    }
    kit.cylinder(steel, [FAN_X, FAN_Y, -DUCT], 0.055, DUCT + 0.002, { axis: 'z', segs: 8, caps: 'top', color: 0x3f4244 });
    // Wire guard: three rings on four spokes, and the rolled rim of the opening.
    for (const [r, n] of [[0.085, 12], [0.145, 14], [0.2, SEGS]]) {
      kit.lathe(steel, [FAN_X, FAN_Y, 0.008], [[r + 0.004, 0], [r - 0.004, 0]], { axis: 'z', segs: n, capTop: false, capBottom: false, color: CASE, occlude: false });
    }
    kit.lathe(steel, [FAN_X, FAN_Y, 0], [[FAN_R + 0.02, 0], [FAN_R + 0.008, 0.013], [FAN_R, 0]], { axis: 'z', segs: SEGS, crease: 40, capTop: false, capBottom: false, color: tone() });
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      kit.box(steel, [FAN_X + Math.cos(a) * 0.15, FAN_Y + Math.sin(a) * 0.15, 0.011], [0.22, 0.007, 0.003], { rot: [0, 0, a], faces: 'pz', color: CASE, occlude: false });
    }
    kit.cylinder(steel, [FAN_X, FAN_Y, 0.008], 0.042, 0.006, { axis: 'z', segs: 8, caps: 'top', color: CASE, occlude: false });

    // Right-hand strip: a separate panel with a low louvre and the rating plate.
    kit.box(steel, [(x1 + HX) / 2 - 0.002, (y0 + y1) / 2, -0.004], [HX - x1 - 0.004, y1 - y0, 0.008], { faces: 'pz', color: kit.vary(CASE, 0.03), grain: 'y' });
    kit.box(dark, [x1, (y0 + y1) / 2, 0.0005], [0.005, y1 - y0, 0.001], { faces: 'pz', color: 0x1a1a1a, occlude: false });
    louvre(kit, steel, 0.335, 0.2, 0.24, 0.18, { depth: 0.008, pitch: 0.026, frame: 0.01, color: CASE_DARK, backSlot: dark });
    kit.box(steel, [0.335, 0.63, 0.001], [0.15, 0.085, 0.002], { faces: 'pz', color: 0x8e9396, occlude: false });
  });

  // ---- top cover: overhangs the cabinet a little -----------------------------------------
  kit.box(steel, [0, H - 0.015, 0], [W, 0.03, D], { bevel: 0.007, faces: 'py px nx pz nz', color: tone(), grain: 'x' });
  for (const z of [-0.09, 0.09]) kit.box(steel, [0, H + 0.002, z], [W - 0.2, 0.004, 0.035], { faces: 'px nx pz nz', color: CASE, occlude: false });

  // ---- coil: back (+Z) and the +X side, behind corner posts and a guard rail -------------
  const finTint = 0x565a5c;
  const coil = (face, dist, w, flip) => {
    onFace(kit, face, dist, () => {
      const u0 = rng.range(0, 1);
      kit.quad(fins, [-w / 2, FOOT + 0.02, -0.01], [w / 2, FOOT + 0.02, -0.01], [w / 2, H - 0.03, -0.01], [-w / 2, H - 0.03, -0.01], { color: finTint, uv: [u0, 0.03, u0 + (flip ? -1 : 1) * w * 2.6, 0.33] });
      // Bottom rail, and two guard wires across the fins.
      kit.box(steel, [0, FOOT + 0.02, -0.004], [w, 0.04, 0.008], { faces: 'pz py', color: CASE_DARK });
      for (const y of [0.3, 0.56]) kit.box(steel, [0, y, -0.002], [w, 0.008, 0.008], { faces: 'pz py ny', color: CASE, occlude: false });
    });
  };
  coil('pz', HZ - SKIN + 0.01, W - 0.1, false);
  coil('px', HX - SKIN + 0.01, D - 0.1, true);
  // Corner posts.
  for (const [x, z, faces] of [[HX - 0.027, HZ - 0.027, 'px pz nx nz'], [-(HX - 0.027), HZ - 0.027, 'nx pz px'], [HX - 0.027, -(HZ - 0.027), 'px nz pz']]) {
    kit.box(steel, [x, (FOOT + H - 0.03) / 2, z], [0.05, H - 0.03 - FOOT, 0.05], { bevel: 0.006, faces, color: tone(), grain: 'y' });
  }

  // ---- service side (-X): cover, isolator, lines running back toward the wall ------------
  onFace(kit, 'nx', HX - SKIN, () => {
    kit.box(steel, [0, (FOOT + H - 0.03) / 2, -0.004], [D - 0.008, H - 0.03 - FOOT, 0.008], { faces: 'pz', color: tone(), grain: 'y' });
    plate(kit, steel, 0.06, 0.52, 0.26, 0.44, 0.008, { color: kit.vary(CASE, 0.04) });
    bolts(kit, steel, [[-0.05, 0.71], [0.17, 0.71], [-0.05, 0.33], [0.17, 0.33]], { z: 0.008, r: 0.007, color: 0x6e6e6a });
    // Isolator switch box feeding the unit through a conduit stub.
    kit.box(steel, [-0.13, 0.56, 0.008], [0.09, 0.13, 0.016], { faces: 'pz px nx py ny', color: 0x73777a });
    kit.box(dark, [-0.13, 0.57, 0.0165], [0.02, 0.045, 0.003], { faces: 'pz py px nx', color: 0xa8281e, occlude: false });
    kit.tube(dark, [[-0.13, 0.495, 0.009], [-0.13, 0.4, 0.009], [-0.17, 0.36, 0.009], [-HZ + 0.004, 0.36, 0.009]], 0.009, { segs: 4, caps: false, color: 0x55585a });
    // Two insulated refrigerant lines from the service valves.
    kit.tube(dark, [[0.03, 0.2, 0.004], [0.03, 0.15, 0.011], [-0.03, 0.115, 0.011], [-HZ + 0.004, 0.115, 0.011]], 0.011, { segs: 4, caps: false, color: 0x1b1b1b });
    kit.tube(dark, [[0.09, 0.2, 0.004], [0.09, 0.19, 0.008], [0.02, 0.165, 0.009], [-HZ + 0.004, 0.165, 0.008]], 0.008, { segs: 4, caps: false, color: 0x1b1b1b });
    plate(kit, steel, 0.06, 0.225, 0.12, 0.05, 0.01, { color: 0x6e6e6a });
    hinge(kit, steel, 0.06, 0.74, 0.1, { z: 0.008, horizontal: true, r: 0.004, color: 0x6e6e6a });
  });

  // Dust settles on the cover and blows into the lower panels.
  recolor(steel, start, dusty({ dust: 0x9a8f78, top: 0.34, low: 0.3, lowHeight: 0.3 }));

  // ---- markings ----------------------------------------------------------------------------
  const front = -(HZ - FRONT_SKIN + 0.001);
  kit.label((inst) => `CU-${24 + (inst.seed % 4) * 6}`, { at: [-0.335, 0.645, front - 0.002], normal: [0, 0, -1], height: 0.03, color: STENCIL.black, opacity: 0.8 });
  kit.label((inst) => `SER ${10000 + (inst.seed % 89999)}`, { at: [-0.335, 0.61, front - 0.002], normal: [0, 0, -1], height: 0.016, color: STENCIL.black, opacity: 0.7 });
  kit.mark('water_stain', { at: [0.14 + rng.range(-0.05, 0.05), 0.12, front], normal: [0, 0, -1], size: [0.4, 0.14], opacity: 0.5 });
  kit.mark('rust_streak', { at: [-0.3, 0.42, front], normal: [0, 0, -1], size: [0.07, 0.3], opacity: 0.5 });
  kit.mark('rust_streak', { at: [-(HX - SKIN + 0.009), 0.25, 0.06], normal: [-1, 0, 0], size: [0.06, 0.2], opacity: 0.5 });
  kit.mark('grime', { at: [0, 0.12, front], normal: [0, 0, -1], size: [W - 0.06, 0.16], opacity: 0.5 });
}
