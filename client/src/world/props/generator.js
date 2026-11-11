// Skid-mounted diesel generator set (1.8 x 1.2 x 0.9 m) in a weatherproof
// canopy: channel skid with fork pockets, two louvred service doors per side,
// the radiator grille on the +X end, the control cubicle behind a small glazed
// door on the -X end, a roof with lifting eyes, a filler hatch and the exhaust
// stub with its rain flap.

import { STENCIL } from './lib/palette.js';
import { bolts, hinge, latch, louvre, onFace, plate } from './lib/machine.js';

export const meta = { shading: { ao: 0.62, radius: 0.2, ground: 0.32, groundHeight: 0.3, mottle: 0.06, bleach: 0.05 } };

const L = 1.8;
const D = 0.9;
const HX = L / 2;
const HZ = D / 2;
const SKID = 0.14;
/** decals: true: the roof sheet lies 2 cm under the collision top (1.2); its fittings stay within 3 cm above it. */
const ROOF = 1.18;
/** The doors, louvres and panels were laid out for a lower canopy: everything on the walls moves up by this. */
const LIFT = 0.055;
/** The canopy skin sits this far inside the collision faces; doors, louvres and hinges stand proud of it. */
const SKIN = 0.016;
const PAINT = 0x44535c;
const DOOR = 0x4b5b65;
const BASE = 0x2b2d2f;
const BLACK = 0x121314;
const FITTING = 0x35383a;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');
  const dark = kit.surface('rubber');
  const paint = () => kit.vary(PAINT, 0.04);

  // ---- skid ------------------------------------------------------------------
  for (const s of [-1, 1]) {
    kit.box(steel, [0, SKID / 2, s * (HZ - 0.045)], [L, SKID, 0.09], { bevel: 0.008, faces: `px nx py ${s > 0 ? 'pz' : 'nz'}`, color: BASE, grain: 'x' });
    // Fork pockets.
    onFace(kit, s > 0 ? 'pz' : 'nz', HZ + 0.0012, () => {
      for (const x of [-0.42, 0.42]) kit.quad(dark, [x - 0.11, 0.03, 0], [x + 0.11, 0.03, 0], [x + 0.11, 0.105, 0], [x - 0.11, 0.105, 0], { color: 0x0a0a0a });
    });
  }
  for (const x of [-(HX - 0.04), HX - 0.04]) kit.box(steel, [x, SKID / 2, 0], [0.08, SKID, D - 0.18], { faces: x > 0 ? 'px py' : 'nx py', color: BASE, grain: 'z' });

  // ---- canopy ----------------------------------------------------------------
  const bodyH = ROOF - SKID;
  kit.box(steel, [0, SKID + bodyH / 2, 0], [L - SKIN * 2, bodyH, D - SKIN * 2], { bevel: 0.022, faces: 'px nx py pz nz', color: paint(), grain: 'x' });
  // Plinth band and roof rim.
  kit.box(steel, [0, SKID + 0.03, 0], [L - 0.008, 0.06, D - 0.008], { faces: 'px nx pz nz py', color: BASE });
  kit.box(steel, [0, ROOF - 0.018, 0], [L - 0.004, 0.036, D - 0.004], { bevel: 0.008, faces: 'px nx pz nz py', color: kit.scale(PAINT, 0.84) });

  // Long sides: two doors each, louvres toward the ends, hinges on the outer edges.
  for (const face of ['pz', 'nz']) {
    onFace(kit, face, HZ - SKIN, () => {
      kit.push([0, LIFT, 0]);
      for (const s of [-1, 1]) {
        const cx = s * 0.43;
        plate(kit, steel, cx, 0.62, 0.8, 0.82, 0.008, { color: kit.vary(DOOR, 0.05), grain: 'y' });
        louvre(kit, steel, cx + s * 0.13, 0.77, 0.46, 0.4, { z: 0.008, depth: 0.008, color: kit.scale(DOOR, 0.95), frame: 0.014, pitch: 0.03, backSlot: dark });
        for (const y of [0.34, 0.9]) hinge(kit, steel, cx + s * 0.385, y, 0.09, { z: 0.008, side: -s, r: 0.004, color: FITTING });
        latch(kit, steel, cx - s * 0.33, 0.62, { z: 0.008, r: 0.016, color: FITTING });
      }
      // Fuel filler low on the frame.
      kit.cylinder(steel, [0.0, 0.2, 0.0], 0.03, 0.014, { axis: 'z', segs: 8, caps: 'top', color: 0x8a2f28 });
      kit.pop();
    });
  }

  // +X end: the radiator outlet.
  onFace(kit, 'px', HX - SKIN, () => {
    louvre(kit, steel, 0, 0.64 + LIFT, 0.74, 0.8, { depth: 0.015, color: 0x3d4347, frame: 0.024, pitch: 0.042, gap: 0.34, backSlot: dark });
  });

  // -X end: control cubicle behind a small glazed door, cable entry below.
  onFace(kit, 'nx', HX - SKIN, () => {
    kit.push([0, LIFT, 0]);
    plate(kit, steel, 0, 0.76, 0.6, 0.5, 0.01, { color: kit.vary(DOOR, 0.04) });
    // The window: instrument plate behind it.
    kit.quad(dark, [-0.22, 0.64, 0.0115], [0.22, 0.64, 0.0115], [0.22, 0.95, 0.0115], [-0.22, 0.95, 0.0115], { color: 0x17191b });
    for (const [x, y] of [[-0.13, 0.865], [0, 0.865], [0.13, 0.865]]) {
      kit.cylinder(steel, [x, y, 0.0115], 0.04, 0.004, { axis: 'z', segs: 8, caps: 'top', color: 0xbdbbb0, occlude: false });
      kit.box(dark, [x + 0.007, y + 0.007, 0.0162], [0.032, 0.005, 0.001], { rot: [0, 0, rng.range(0.3, 2.4)], faces: 'pz', color: BLACK, occlude: false });
    }
    // Breakers and the emergency stop on its yellow plate.
    for (let i = 0; i < 4; i++) kit.box(steel, [-0.15 + i * 0.045, 0.715, 0.0145], [0.022, 0.05, 0.006], { faces: 'pz py', color: i === 2 ? 0x8a8a84 : 0x2a2b2c, occlude: false });
    kit.box(steel, [0.13, 0.715, 0.013], [0.085, 0.085, 0.003], { faces: 'pz', color: STENCIL.yellow, occlude: false });
    kit.cylinder(steel, [0.13, 0.715, 0.0145], 0.024, 0.016, { axis: 'z', segs: 8, caps: 'top', color: 0xa8281e, occlude: false });
    // Window frame.
    for (const [x, y, w, h] of [[0, 0.965, 0.5, 0.03], [0, 0.625, 0.5, 0.03], [-0.235, 0.795, 0.03, 0.31], [0.235, 0.795, 0.03, 0.31]]) plate(kit, dark, x, y, w, h, 0.007, { z: 0.01, color: BLACK });
    for (const y of [0.92, 0.6]) hinge(kit, steel, -0.285, y, 0.07, { z: 0.01, side: 1, r: 0.004, color: FITTING });
    latch(kit, steel, 0.27, 0.76, { z: 0.01, r: 0.014, color: FITTING });
    // Cable entry: gland plate with three glands.
    plate(kit, steel, 0, 0.3, 0.42, 0.16, 0.008, { color: FITTING });
    for (const x of [-0.12, 0, 0.12]) kit.cylinder(dark, [x, 0.3, 0.008], 0.026, 0.008, { axis: 'z', segs: 6, caps: 'top', color: BLACK, occlude: false });
    bolts(kit, steel, [[-0.19, 0.24], [0.19, 0.24], [-0.19, 0.36], [0.19, 0.36]], { z: 0.008, r: 0.007 });
    kit.pop();
  });

  // ---- roof --------------------------------------------------------------------
  // Radiator filler hatch, a seam strip, lifting eyes and the exhaust.
  kit.box(steel, [0.58, ROOF + 0.011, -0.12], [0.3, 0.022, 0.3], { bevel: 0.006, faces: 'py px nx pz nz', color: kit.scale(PAINT, 0.9) });
  kit.box(steel, [-0.1, ROOF + 0.004, 0], [0.03, 0.008, D - 0.06], { faces: 'py px nx', color: kit.scale(PAINT, 0.86) });
  for (const [x, z] of [[-0.74, 0.34], [-0.74, -0.34], [0.74, 0.34], [0.74, -0.34]]) {
    kit.tube(steel, [[x - 0.035, ROOF, z], [x - 0.035, ROOF + 0.036, z], [x + 0.035, ROOF + 0.036, z], [x + 0.035, ROOF, z]], 0.008, { segs: 3, caps: false, color: BASE });
  }
  const ex = [0.36, 0.2];
  kit.cylinder(steel, [ex[0], ROOF, ex[1]], 0.062, 0.012, { segs: 8, caps: 'top', color: BASE });
  // A short stub: the silencer is inside the canopy, only the outlet and its flap stand on the roof.
  kit.cylinder(steel, [ex[0], ROOF + 0.012, ex[1]], 0.042, 0.022, { segs: 8, caps: 'none', color: 0x4b3a30 });
  kit.cylinder(dark, [ex[0], ROOF + 0.03, ex[1]], 0.036, 0.002, { segs: 8, caps: 'top', color: 0x050505, occlude: false });
  // Rain flap, tipped half open on its counterweight.
  kit.cylinder(steel, [ex[0] - 0.01, ROOF + 0.036, ex[1]], 0.045, 0.004, { segs: 8, rot: [0, 0, 0.2], color: 0x4b3a30 });

  // ---- markings ----------------------------------------------------------------
  const unit = (inst) => `GEN ${String.fromCharCode(65 + (inst.seed % 4))}${10 + ((inst.seed >>> 3) % 80)}`;
  for (const sz of [-1, 1]) {
    const z = sz * (HZ - SKIN + 0.0085);
    kit.label(unit, { at: [sz * 0.52, 0.42 + LIFT, z], normal: [0, 0, sz], height: 0.085, color: STENCIL.white, opacity: 0.85 });
    kit.label('60 KVA  400 V  50 HZ', { at: [sz * 0.5, 0.32 + LIFT, z], normal: [0, 0, sz], height: 0.036, color: STENCIL.white, opacity: 0.75 });
    kit.label('DIESEL ONLY', { at: [sz * -0.02, 0.265 + LIFT, sz * (HZ - SKIN + 0.001)], normal: [0, 0, sz], height: 0.03, maxWidth: 0.2, color: STENCIL.yellow, opacity: 0.85 });
    kit.mark('rust_streak', { at: [sz * -0.56 + rng.range(-0.1, 0.1), 0.4 + LIFT, z], normal: [0, 0, sz], size: [0.1, 0.3], opacity: 0.55 });
    kit.mark('grime', { at: [0, 0.25, sz * (HZ - 0.003)], normal: [0, 0, sz], size: [L - 0.1, 0.3], opacity: 0.6 });
  }
  kit.label('DANGER  LIVE TERMINALS', { at: [-(HX - SKIN + 0.0105), 1.04 + LIFT, 0], normal: [-1, 0, 0], height: 0.032, color: STENCIL.yellow, opacity: 0.9 });
  kit.mark('hazard_stripes', { at: [-(HX - SKIN + 0.0005), 0.43 + LIFT, 0], normal: [-1, 0, 0], size: [0.42, 0.04], opacity: 0.85 });
  kit.mark('water_stain', { at: [HX - SKIN + 0.001, 0.2 + LIFT, 0.1], normal: [1, 0, 0], size: [0.5, 0.14], opacity: 0.4 });
  // Soot round the exhaust.
  kit.mark('scorch', { at: [ex[0], ROOF + 0.0005, ex[1]], normal: [0, 1, 0], up: [1, 0, 0], size: [0.34, 0.34], opacity: 0.5 });
}
