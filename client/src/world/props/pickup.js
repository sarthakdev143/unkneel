// Single-cab utility pickup (1.9 x 1.8 x 5.3 m), front toward -Z: an upright
// cab and a square nose lofted from sections, a steel load bed with wheel
// housings, ribbed floor and a drop tailgate, carrying a lashed tarp roll and
// two jerry cans; bar bumpers, tall mirrors, mud flaps, an aerial. One model
// per paint variant, with the dust of the road mixed into it.

import { STENCIL } from './lib/palette.js';
import { dusty, onFace, recolor, marker } from './lib/machine.js';
import { archAt, archStations, createLoft, hoop, sample, wheel, wheelWell } from './lib/vehicle.js';

export const meta = { shading: { ao: 0.5, radius: 0.25, ground: 0.42, groundHeight: 0.6, mottle: 0.05, bleach: 0.03 } };

const PAINTS = { white: 0xb9b6ab, tan: 0xa08a62, green: 0x4b5a43 };
/** z, half width, lower edge, belt, greenhouse height, crown, shoulder radius */
const TABLE = [
  [-2.61, 0.8, 0.5, 0.925, 0, 0.014, 0.04],
  [-2.56, 0.872, 0.48, 0.945, 0, 0.018, 0.04],
  [-2.42, 0.905, 0.44, 0.965, 0, 0.022, 0.04],
  [-2.18, 0.915, 0.4, 0.985, 0, 0.026, 0.04],
  [-1.26, 0.915, 0.38, 1.008, 0, 0.026, 0.04],
  [-1.15, 0.915, 0.38, 1.012, 0, 0.022, 0.04],
  [-0.62, 0.915, 0.38, 1.012, 0.735, 0.026, 0.04],
  [-0.1, 0.915, 0.38, 1.012, 0.745, 0.028, 0.04],
  [0.42, 0.915, 0.38, 1.012, 0.73, 0.024, 0.04],
  [0.5, 0.915, 0.38, 1.012, 0, 0.004, 0.03],
  [0.53, 0.915, 0.38, 1.018, 0, 0, 0.018],
  [2.2, 0.915, 0.42, 1.018, 0, 0, 0.018],
  [2.5, 0.91, 0.46, 1.018, 0, 0, 0.018],
  [2.61, 0.895, 0.48, 1.018, 0, 0, 0.018],
];
const AXLE = [-1.72, 1.5];
const ARCH = 0.45;
const ARCH_Y = 0.37;
const TYRE = { radius: 0.375, width: 0.24, rim: 0.2, segs: 14 };
const SINK = 0.012;
const Z = { cowl: -1.15, header: -0.62, door: 0.3, rear: 0.42, back: 0.5, bed: 0.53 };
const BED_FLOOR = 0.64;

function stationList() {
  const zs = new Set(TABLE.map((r) => r[0]));
  for (const zc of AXLE) {
    for (const z of archStations(zc, ARCH)) zs.add(Math.round(z * 1000) / 1000);
    zs.add(Math.round((zc - ARCH - 0.03) * 1000) / 1000);
    zs.add(Math.round((zc + ARCH + 0.03) * 1000) / 1000);
  }
  zs.add(Z.door);
  zs.delete(-0.1);
  return [...zs].sort((a, b) => a - b);
}

function section(z) {
  const [, w, low, belt, gh, crown, round] = sample(TABLE, z);
  let arch = 0;
  for (const zc of AXLE) arch = Math.max(arch, archAt(z, zc, ARCH_Y, ARCH));
  return hoop({ w: w - 0.008, bulge: 0.008, low: Math.max(low, arch), belt, gh, wr: 0.75, crown, inset: 0.055, tuck: arch ? 0 : 0.03, round });
}

export function build(kit, opts) {
  const rng = kit.rng;
  const paint = kit.finish('paint', { wear: 0.45, roughness: 0.4 });
  const dark = kit.finish('rubber');
  const metal = kit.finish('steel_worn');
  const cloth = kit.finish('fabric');
  const glass = kit.glass();
  const base = PAINTS[opts.variant] ?? PAINTS.white;
  const TRIM = 0x242526;
  const STEEL = 0x55595c;

  // ---- body ------------------------------------------------------------------------
  const zs = stationList();
  const loft = createLoft(zs.map((z) => ({ z, pts: section(z) })));
  const J = Object.fromEntries(Object.entries(Z).map(([k, z]) => [k, loft.row(z)]));
  const jFront = loft.row(AXLE[0] - ARCH - 0.03);
  const jFrontEnd = loft.row(AXLE[0] + ARCH + 0.03);
  const jRear = loft.row(AXLE[1] - ARCH - 0.03);
  const jRearEnd = loft.row(AXLE[1] + ARCH + 0.03);
  const NU = loft.NU;
  const NV = loft.NV;
  const keyZ = new Set([...TABLE.map((r) => r[0]), Z.door]);
  const key = (j) => keyZ.has(zs[j]);
  const side = (c) => c === 5 || c === NU - 6;
  const top = (c) => c >= 7 && c <= NU - 8;
  const isGlass = (c, r) => (side(c) && r >= J.cowl && r < J.door) || (top(c) && ((r >= J.cowl && r < J.header) || (r >= J.rear && r < J.back)));
  const isOpen = (c, r) => r >= J.back && c >= 5 && c <= NU - 6;
  const start = marker(paint);
  loft.skin(kit, paint, (c, r) => !isGlass(c, r) && !isOpen(c, r), { color: base });
  loft.cap(kit, paint, 0, 0.5, { color: base });
  loft.cap(kit, paint, NV, 0.48, { color: base });

  // ---- load bed ----------------------------------------------------------------------
  const bx = 0.845;
  const bz0 = Z.bed + 0.012;
  const bz1 = 2.585;
  const bedLen = bz1 - bz0;
  const bedMid = (bz0 + bz1) / 2;
  const wallH = 1.018 - BED_FLOOR;
  const inner = kit.scale(base, 0.82);
  kit.box(paint, [0, BED_FLOOR - 0.01, bedMid], [bx * 2, 0.02, bedLen], { faces: 'py', color: inner, grain: 'z' });
  for (const x of [-0.56, -0.28, 0, 0.28, 0.56]) kit.box(paint, [x, BED_FLOOR + 0.006, bedMid], [0.09, 0.012, bedLen - 0.04], { faces: 'py px nx', color: inner });
  for (const s of [-1, 1]) {
    kit.box(paint, [s * (bx + 0.005), BED_FLOOR + wallH / 2, bedMid], [0.01, wallH, bedLen], { faces: s > 0 ? 'nx' : 'px', color: inner, grain: 'z' });
    // Wheel housing.
    kit.box(paint, [s * (bx - 0.11), BED_FLOOR + 0.11, AXLE[1]], [0.22, 0.22, 0.84], { bevel: 0.03, faces: `${s > 0 ? 'nx' : 'px'} py pz nz`, color: inner });
  }
  kit.box(paint, [0, BED_FLOOR + wallH / 2, bz0 - 0.005], [bx * 2, wallH, 0.01], { faces: 'pz', color: inner });
  kit.box(paint, [0, BED_FLOOR + wallH / 2, bz1 + 0.005], [bx * 2, wallH, 0.01], { faces: 'nz', color: inner });
  kit.box(paint, [0, 1.012, bz1 + 0.012], [bx * 2, 0.012, 0.03], { faces: 'py', color: base });
  // Under the bed and the cab.
  kit.box(dark, [0, 0.4, 0], [1.66, 0.02, 4.9], { faces: 'ny', color: 0x0a0a0a, occlude: false });

  // Cargo: a tarp rolled and lashed against the bulkhead, two jerry cans beside the housing.
  // It is not part of the collision (2026-12-07): cargo lying in the bed is not cover, and the bed
  // is open, so a round that goes into the bed stops at the bed's floor, not at a tarp roll.
  kit.nonSolid(() => {
    const roll = [0.06, BED_FLOOR + 0.145, bz0 + 0.19];
    // The roll bulges between its lashings and is slack at the ends.
    const lump = [[0.06, 0], [0.13, 0.03], [0.15, 0.2], [0.118, 0.3], [0.158, 0.48], [0.15, 0.7], [0.156, 0.9], [0.12, 1.06], [0.148, 1.18], [0.125, 1.33], [0.05, 1.36]];
    kit.lathe(cloth, [roll[0] - 0.68, roll[1], roll[2]], lump, { axis: 'x', segs: 9, crease: 70, color: 0x77704f });
    for (const x of [0.3, 1.06]) kit.cylinder(dark, [roll[0] - 0.68 + x - 0.012, roll[1], roll[2]], 0.123, 0.024, { axis: 'x', segs: 9, caps: 'none', color: 0x9a8a62 });
    // Its loose edge, and a fold of it slumped on the floor.
    kit.sheet(cloth, 4, 2, (u, v) => [roll[0] - 0.5 + u * 1.05, roll[1] + 0.1 - v * 0.2 + Math.sin(u * 9) * 0.012, roll[2] + 0.1 + v * 0.14 + Math.sin(u * 5 + 1) * 0.02], { color: 0x6d6648, doubleSided: true });
    const can = (x, z, yaw, color) => {
      // Ten-litre cans: their handles stay below the bed rail (the top of the body's collision box).
      kit.push([x, BED_FLOOR, z], [0, yaw, 0], 0.86);
      kit.box(paint, [0, 0.21, 0], [0.34, 0.42, 0.16], { bevel: 0.025, color });
      kit.box(paint, [0, 0.21, 0], [0.2, 0.2, 0.166], { faces: 'pz nz', color: kit.scale(color, 0.85), occlude: false });
      kit.cylinder(paint, [-0.11, 0.42, 0], 0.03, 0.035, { segs: 6, color: kit.scale(color, 0.8) });
      kit.tube(paint, [[-0.03, 0.42, 0], [-0.03, 0.455, 0], [0.13, 0.455, 0], [0.13, 0.42, 0]], 0.011, { segs: 4, caps: false, color });
      kit.pop();
    };
    can(-0.56, bz1 - 0.2, 0.12, 0x4f5a3c);
    can(-0.2, bz1 - 0.17, -0.2, 0x6e2a22);
  });

  recolor(paint, start, dusty({ dust: 0x9c917c, top: 0.5, low: 0.6, lowHeight: 0.75 }));
  loft.skin(kit, dark, isGlass, { color: 0x0c0e10, lift: -0.014 });
  loft.skin(kit, glass, isGlass, { color: 0x4d585c });

  // ---- shut lines, seals, trim ------------------------------------------------------------
  const line = { width: 0.008, lift: 0.0025, color: 0x0d0d0d };
  for (const m of [(i) => i, (i) => NU - i]) {
    const span = (a, b) => [Math.min(m(a), m(b)), Math.max(m(a), m(b))];
    loft.seam(kit, dark, 'j', m(5), 1, J.cowl, { ...line, keep: key }); // bonnet edge
    loft.seam(kit, dark, 'i', J.cowl, ...span(0, 5), { ...line, shift: 0.05 }); // door, leading edge
    loft.seam(kit, dark, 'i', J.door, ...span(0, 6.6), { ...line, shift: 0.02 }); // door, trailing edge
    loft.seam(kit, dark, 'j', m(0.4), J.cowl, J.door, line); // door bottom
    loft.seam(kit, dark, 'i', J.bed, ...span(0, 4.6), { ...line, width: 0.022, shift: -0.014 }); // gap between cab and bed
    loft.seam(kit, dark, 'i', NV - 1, ...span(0, 4.4), { ...line, shift: -0.02 }); // tailgate edge
    loft.seam(kit, dark, 'j', m(5), J.cowl, J.door, { width: 0.018, lift: 0.004, color: 0x101010, keep: key });
    loft.seam(kit, dark, 'j', m(6), J.cowl, J.door, { width: 0.016, lift: 0.004, color: 0x101010, keep: key });
    loft.seam(kit, dark, 'j', m(0.12), jFront + 1, jFrontEnd - 1, { width: 0.04, lift: 0.008, color: TRIM });
    loft.seam(kit, dark, 'j', m(0.12), jRear + 1, jRearEnd - 1, { width: 0.04, lift: 0.008, color: TRIM });
    // Door handle.
    kit.box(metal, loft.at(m(3.3), J.door - 0.45, 0.006), [0.018, 0.035, 0.13], { faces: 'px nx py ny', color: STEEL, occlude: false });
  }
  loft.seam(kit, dark, 'i', J.cowl, 5, NU - 5, { ...line, width: 0.014, shift: -0.014 });
  loft.seam(kit, dark, 'i', J.header, 7, NU - 7, { width: 0.022, lift: 0.004, color: 0x101010 });
  for (const [a, b] of [[8.2, 9.9], [10.4, 11.8]]) kit.tube(dark, [loft.at(a, J.cowl - 0.02, 0.01), loft.at(a, J.cowl + 0.05, 0.014), loft.at(b, J.cowl + 0.42, 0.012)], 0.007, { segs: 3, color: 0x0c0c0c });

  // ---- nose ----------------------------------------------------------------------------------
  onFace(kit, 'nz', 2.61, () => {
    // Grille panel with round lamps in square bezels, indicators below, a bar bumper on brackets.
    kit.box(dark, [0, 0.79, 0.004], [1.5, 0.24, 0.008], { faces: 'pz', color: 0x1b1c1d });
    for (const y of [0.71, 0.75, 0.79, 0.83, 0.87]) kit.box(dark, [0, y, 0.012], [0.86, 0.016, 0.01], { faces: 'pz py', color: 0x3a3c3e, occlude: false });
    for (const s of [-1, 1]) {
      kit.box(metal, [s * 0.59, 0.79, 0.008], [0.26, 0.2, 0.012], { faces: 'pz px nx py ny', color: 0x6d7174, occlude: false });
      kit.cylinder(metal, [s * 0.59, 0.79, 0.014], 0.085, 0.012, { axis: 'z', segs: 10, caps: 'top', color: 0xa9aba6, occlude: false });
      kit.cylinder(glass, [s * 0.59, 0.79, 0.027], 0.08, 0.002, { axis: 'z', segs: 10, caps: 'top', color: 0xaab8ba, occlude: false });
      kit.box(paint, [s * 0.61, 0.63, 0.006], [0.17, 0.055, 0.012], { faces: 'pz', color: 0xb5671e, occlude: false });
      kit.box(metal, [s * 0.42, 0.52, 0.02], [0.07, 0.08, 0.04], { faces: 'px nx py', color: 0x2c2d2e });
    }
    kit.box(metal, [0, 0.5, 0.022], [1.84, 0.15, 0.036], { bevel: 0.012, faces: 'pz py ny px nx', color: STEEL, solid: false });
    kit.box(metal, [0, 0.5, 0.0405], [0.44, 0.105, 0.003], { faces: 'pz', color: 0xb9b6a8, occlude: false });
  });
  // ---- tail ------------------------------------------------------------------------------------
  onFace(kit, 'pz', 2.61, () => {
    kit.box(paint, [0, 0.8, 0.003], [1.36, 0.26, 0.006], { bevel: 0.003, faces: 'pz px nx py ny', color: kit.scale(base, 0.93) });
    kit.box(metal, [0, 0.965, 0.006], [0.2, 0.04, 0.014], { faces: 'pz py ny px nx', color: 0x2c2d2e, occlude: false });
    for (const s of [-1, 1]) {
      kit.box(paint, [s * 0.83, 0.74, 0.004], [0.1, 0.3, 0.012], { faces: 'pz px nx py ny', color: 0x6a1814, occlude: false });
      kit.box(paint, [s * 0.83, 0.63, 0.011], [0.08, 0.06, 0.002], { faces: 'pz', color: 0xa85f1c, occlude: false });
      kit.box(metal, [s * 0.45, 0.47, 0.01], [0.07, 0.1, 0.03], { faces: 'px nx py', color: 0x2c2d2e, solid: false });
    }
    // The bumper bar, the plate and the exhaust are trim at the tail (2026-12-07): not part of the
    // collision, so nothing invisible stands at the truck's tail.
    kit.box(metal, [0, 0.45, 0.022], [1.8, 0.11, 0.036], { bevel: 0.01, faces: 'pz py ny px nx', color: STEEL, solid: false });
    kit.box(metal, [0.42, 0.45, 0.0405], [0.44, 0.105, 0.003], { faces: 'pz', color: 0xb9b6a8, occlude: false, solid: false });
    kit.cylinder(metal, [-0.5, 0.36, -0.14], 0.03, 0.16, { axis: 'z', segs: 6, caps: 'none', color: 0x4a3c34, solid: false });
  });

  // ---- mirrors, aerial, mud flaps ---------------------------------------------------------------
  for (const s of [-1, 1]) {
    // Mirrors and the aerial stand outside the two collision boxes: small fittings, not part of the solid.
    kit.tube(dark, [[s * 0.88, 1.06, -1.0], [s * 0.93, 1.12, -1.03], [s * 0.93, 1.3, -1.03]], 0.008, { segs: 3, color: TRIM, solid: false });
    kit.box(dark, [s * 0.935, 1.22, -1.03], [0.035, 0.2, 0.13], { bevel: 0.012, color: TRIM, solid: false });
    kit.box(dark, [s * 0.8, 0.3, AXLE[1] + ARCH + 0.07], [0.25, 0.3, 0.014], { faces: 'pz nz px nx', color: 0x121212, solid: false });
  }
  kit.cylinder(metal, [0.82, 0.99, -1.35], 0.004, 0.82, { segs: 3, caps: 'none', color: 0x2c2d2e, solid: false });

  // ---- wheels -------------------------------------------------------------------------------------
  const slots = { tyre: dark, rim: metal };
  for (const zc of AXLE) {
    for (const s of [-1, 1]) {
      wheelWell(kit, dark, s, [s * 0.91, ARCH_Y, zc], ARCH - 0.004, 0.36);
      wheel(kit, slots, [s * 0.775, TYRE.radius - SINK, zc], s, { ...TYRE, dish: 0.055, hub: 0.075, holes: 6, rimColor: 0xa9a79c });
    }
  }

  // ---- markings ---------------------------------------------------------------------------------------
  const plate = (inst) => `${String.fromCharCode(66 + (inst.seed % 20))}${String.fromCharCode(67 + ((inst.seed >>> 4) % 20))} ${1000 + ((inst.seed >>> 7) % 8999)}`;
  kit.label(plate, { at: [0, 0.5, -2.653], normal: [0, 0, -1], height: 0.07, maxWidth: 0.4, color: STENCIL.black, opacity: 0.9 });
  kit.label(plate, { at: [0.42, 0.45, 2.653], normal: [0, 0, 1], height: 0.07, maxWidth: 0.4, color: STENCIL.black, opacity: 0.9 });
  for (const s of [-1, 1]) {
    kit.label((inst) => `UNIT ${10 + (inst.seed % 80)}`, { at: [s * 0.917, 0.74, -0.42], normal: [s, 0, 0], height: 0.07, color: (inst) => (inst.variant === 'white' ? STENCIL.black : STENCIL.white), opacity: 0.7 });
    kit.mark('grime', { at: [s * 0.918, 0.56, 0.9], normal: [s, 0, 0], size: [2.6, 0.36], opacity: 0.55 });
    kit.mark('rust_streak', { at: [s * 0.918, 0.72, 2.2 + rng.range(-0.1, 0.1)], normal: [s, 0, 0], size: [0.1, 0.3], opacity: 0.55 });
  }
  kit.mark('rust_streak', { at: [0.3, 0.74, 2.618], normal: [0, 0, 1], size: [0.1, 0.24], opacity: 0.5 });
}
