// Timber utility pole (0.3 x 8.5 x 0.3 m at the pole): a tapered, creosoted
// round pole with a ground-line sleeve, a rain cap and a number plate, step
// irons up the working length, a timber crossarm on round-bar braces carrying four pin insulators,
// dead-end bands with spool insulators where the lines land, and a pole-
// mounted transformer on the far side with its bushings, cooling fins and the
// drop lead from the crossarm.
//
// Cable attachment points (maps hang cables here, in prop space):
//   [0, 8.15, 0]  the upper dead-end band: a spool insulator on each of the four sides
//   [0, 7.9, 0]   the lower band: service drops, a spool fore and aft
//
// Only the pole collides. The crossarm is declared non-solid; the hardware and
// the transformer share the slot of the loose leads, which sway in the wind
// (weight zero everywhere else) and so stay out of the collision fit as well.

import * as THREE from 'three';
import { STEEL, STENCIL } from './lib/palette.js';

export const meta = { shading: { ao: 0.5, radius: 0.2, ground: 0.4, groundHeight: 0.5, mottle: 0.1, bleach: 0.03 } };

const TOP = 8.46;
const R0 = 0.146;
const R1 = 0.104;
const radius = (y) => R0 + ((R1 - R0) * y) / TOP;
const PORCELAIN = 0x6e4331;
const CAN = 0x69716f;

/**
 * A length of round timber with the grain running up it: the plank texture is
 * wrapped so its boards run along the pole (four of them round it, their edges
 * reading as drying checks) and drawn out three and a half times along the
 * grain, which leaves only a few of its butt joints on the whole pole. UVs are
 * in texture repeats.
 */
function timber(y0, y1, segs, tile) {
  const pos = [];
  const nor = [];
  const uv = [];
  const index = [];
  const slope = (R0 - R1) / TOP;
  const rings = Math.max(1, Math.round((y1 - y0) / 1.2));
  for (let j = 0; j <= rings; j++) {
    const y = y0 + ((y1 - y0) * j) / rings;
    const r = radius(y);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
      const l = Math.hypot(1, slope);
      nor.push(Math.cos(a) / l, slope / l, Math.sin(a) / l);
      uv.push(y / (tile * 3.5), (i / segs) * 0.2);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * (segs + 1) + i;
      const b = a + segs + 1;
      index.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

export function build(kit) {
  const wood = kit.surface('wood_planks');
  const hw = kit.surface('painted_metal', { sway: true });
  const galv = () => kit.vary(STEEL.galvanised, 0.07);

  // ---- pole (collides) ---------------------------------------------------------
  // One length of timber (one primitive, so it shades the hardware bolted to it and not itself).
  const g = timber(0, TOP, 10, wood.tile);
  kit.mesh(wood, g, { color: kit.vary(0x5e4c39, 0.04), uvShift: [kit.rng.range(0, 6), kit.rng.range(0, 6)] });
  g.dispose();
  // Number plate nailed on at eye height.
  const pz = radius(1.85) - 0.002;
  kit.box(wood, [0, 1.85, -pz - 0.003], [0.11, 0.07, 0.006], { faces: 'nz px nx py ny', color: 0xb9b6a8 });
  kit.label((inst) => `P ${100 + (inst.seed % 899)}`, { at: [0, 1.85, -pz - 0.0065], normal: [0, 0, -1], height: 0.048, maxWidth: 0.1, color: STENCIL.black, opacity: 0.9, font: 'plain' });

  // Ground-line wrap: a bitumen-coated sleeve round the butt, where a pole rots first. It is a
  // few millimetres proud of the timber, in the hardware slot.
  kit.lathe(hw, [0, 0, 0], [[R0 + 0.005, 0], [radius(0.56) + 0.004, 0.56], [radius(0.56), 0.565]], { segs: 10, crease: 40, color: 0x1d1b19, capBottom: false, capTop: false });

  // ---- top hardware (no collision) --------------------------------------------
  // Rain cap.
  kit.lathe(hw, [0, 0, 0], [[R1 + 0.012, TOP - 0.03], [R1 + 0.012, TOP], [0.0005, TOP + 0.04]], { segs: 10, crease: 40, color: galv(), capBottom: false, capTop: false });
  // Step irons, alternating sides.
  for (let i = 0; i < 5; i++) {
    const y = 3.5 + i * 0.7;
    const s = i % 2 ? 1 : -1;
    kit.box(hw, [s * (radius(y) + 0.06), y, 0.02 * s], [0.17, 0.018, 0.018], { faces: `py pz nz ${s > 0 ? 'px' : 'nx'}`, color: STEEL.dark });
  }

  // Crossarm on the -Z face, through-bolted, on two round-bar braces.
  const AY = 7.5;
  const az = -(radius(AY) + 0.04);
  kit.box(wood, [0, AY, az], [2.0, 0.115, 0.095], { color: kit.vary(0x6a5640, 0.06), grain: 'x', solid: false });
  kit.cylinder(hw, [0, AY, az - 0.06], 0.014, 0.012, { axis: 'z', segs: 6, color: STEEL.rust });
  for (const s of [-1, 1]) kit.tube(hw, [[s * 0.64, AY - 0.05, az - 0.03], [s * 0.05, 6.95, -(radius(6.95) + 0.008)]], 0.011, { segs: 4, caps: false, color: STEEL.band });
  // Pin insulators: a glazed bell with two petticoats on its pin.
  const pins = [-0.88, -0.32, 0.32, 0.88];
  for (const x of pins) {
    kit.lathe(hw, [x, AY + 0.0575, az], [[0.012, 0], [0.012, 0.036], [0.05, 0.05], [0.05, 0.08], [0.03, 0.1], [0.04, 0.124], [0.0005, 0.15]], { segs: 5, crease: 50, color: kit.vary(PORCELAIN, 0.06), capBottom: false, capTop: false });
  }

  // Dead-end bands with spool insulators: where the map's lines and service drops land.
  const spool = (x, y, z) => {
    kit.lathe(hw, [x, y - 0.03, z], [[0.03, 0], [0.018, 0.03], [0.03, 0.06]], { segs: 4, crease: 50, color: kit.vary(PORCELAIN, 0.06), rot: [0, Math.PI / 4, 0] });
  };
  for (const [y, sides] of [[8.15, [[1, 0], [-1, 0], [0, 1], [0, -1]]], [7.9, [[0, 1], [0, -1]]]]) {
    const r = radius(y);
    kit.cylinder(hw, [0, y - 0.025, 0], r + 0.006, 0.05, { segs: 10, color: STEEL.band, caps: 'none' });
    for (const [sx, sz] of sides) {
      kit.box(hw, [sx * (r + 0.03), y, sz * (r + 0.03)], [sx ? 0.06 : 0.02, 0.012, sz ? 0.06 : 0.02], { faces: `py ${sx ? 'pz nz' : 'px nx'}`, color: STEEL.galvanised });
      spool(sx * (r + 0.062), y, sz * (r + 0.062));
    }
  }

  // ---- transformer on the +Z side -----------------------------------------------
  const TY = 6.18;
  const tz = radius(6.5) + 0.27;
  kit.lathe(hw, [0, TY, tz], [[0.19, 0], [0.232, 0.03], [0.232, 0.63], [0.0005, 0.675]], { segs: 10, crease: 35, color: kit.vary(CAN, 0.05), capTop: false });
  // Hanger brackets to the pole, a lifting-lug band, cooling fins round the outside.
  for (const y of [TY + 0.14, TY + 0.52]) kit.box(hw, [0, y, tz - 0.25], [0.09, 0.06, 0.1], { color: STEEL.dark });
  kit.cylinder(hw, [0, TY + 0.55, tz], 0.238, 0.03, { segs: 10, color: kit.scale(CAN, 0.85), caps: 'none' });
  for (let i = -1.5; i <= 1.5; i++) {
    const a = Math.PI / 2 + i * 0.4;
    kit.box(hw, [Math.cos(a) * 0.262, TY + 0.3, tz + Math.sin(a) * 0.262], [0.065, 0.4, 0.012], { rot: [0, -a, 0], faces: 'px py pz nz', color: kit.scale(CAN, 0.9) });
  }
  // High-voltage bushings on the lid, a rating plate on the side.
  const bushings = [-0.095, 0.095];
  for (const x of bushings) kit.lathe(hw, [x, TY + 0.655, tz - 0.02], [[0.024, 0], [0.042, 0.03], [0.026, 0.055], [0.04, 0.085], [0.0005, 0.134]], { segs: 5, crease: 50, color: kit.vary(PORCELAIN, 0.05), capBottom: false, capTop: false });
  kit.box(hw, [0.234, TY + 0.36, tz], [0.004, 0.09, 0.15], { faces: 'px py ny pz nz', color: 0xbdbab0 });
  kit.label((inst) => `T ${100 + ((inst.seed >>> 4) % 899)}`, { at: [0.2365, TY + 0.36, tz], normal: [1, 0, 0], height: 0.05, maxWidth: 0.14, color: STENCIL.black, opacity: 0.9, font: 'plain' });
  kit.mark('rust_streak', { at: [-0.2335, TY + 0.3, tz + 0.02], normal: [-1, 0, 0], size: [0.1, 0.42], opacity: 0.55 });

  // Leads: crossarm to bushings, and jumpers from the inner pins up to the dead-end band.
  // They hang slack, so the wind moves their bellies a little.
  const lead = (a, b, sag, bow) => {
    const pts = [];
    for (let i = 0; i <= 3; i++) {
      const t = i / 3;
      const k = Math.sin(t * Math.PI);
      pts.push([a[0] + (b[0] - a[0]) * t + bow[0] * k, a[1] + (b[1] - a[1]) * t - sag * k, a[2] + (b[2] - a[2]) * t + bow[1] * k]);
    }
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const reach = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2;
    kit.tube(hw, pts, 0.0065, { segs: 3, caps: false, color: 0x1e1e1e, sway: (x, y, z) => 0.3 * Math.max(0, 1 - Math.hypot(x - mid[0], y - mid[1], z - mid[2]) / reach) });
  };
  lead([pins[3], AY + 0.165, az], [bushings[1], TY + 0.785, tz - 0.02], 0.1, [0.16, 0.1]);
  lead([pins[0], AY + 0.165, az], [bushings[0], TY + 0.785, tz - 0.02], 0.1, [-0.16, 0.1]);
  for (const s of [-1, 1]) lead([pins[s > 0 ? 2 : 1], AY + 0.165, az], [s * (radius(8.15) + 0.062), 8.15, 0], 0.05, [s * 0.1, -0.05]);
}
