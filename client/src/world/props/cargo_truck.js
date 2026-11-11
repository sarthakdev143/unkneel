// Two-axle box truck (2.5 x 3.2 x 7.6 m), cab toward -Z: a cab-over-engine
// cab lofted from sections (upright screen, rounded roof, wheel arches) with a
// slatted grille, steel bumper, steps, tall mirrors and a sun visor; behind it
// the ribbed cargo body in its aluminium frame, a slatted roll-up door with
// its latch, full side skirts cut out round the rear wheels, and a closed
// tail: valance with the lamp clusters, underrun bar and a spray curtain.
// One model per paint variant.
//
// The cargo body's collision box is `decals: true` from the road up (CONTRACT
// 9.7): the skirts, the tyres in their cut-outs and the tail close every face
// of it within 2 cm, so a bullet hole never hangs in the air under the body.

import { STENCIL } from './lib/palette.js';
import { dusty, onFace, recolor, marker } from './lib/machine.js';
import { archAt, archStations, createLoft, flatten, hoop, sample, wheel, wheelWell } from './lib/vehicle.js';

export const meta = { shading: { ao: 0.5, radius: 0.35, ground: 0.42, groundHeight: 0.8, mottle: 0.05, bleach: 0.03 } };

const PAINTS = { olive: 0x535a3c, white: 0xb6b3a8, blue: 0x2f4f6c };
const BODY = { olive: 0x5d6445, white: 0xb9b6ac, blue: 0xa9aaa4 };
/** Cab: z, half width, lower edge, belt, greenhouse height, crown */
const TABLE = [
  [-3.775, 1.0, 0.86, 1.6, 0, 0.01],
  [-3.73, 1.08, 0.8, 1.6, 0, 0.01],
  [-3.62, 1.115, 0.62, 1.6, 0, 0.01],
  [-3.45, 1.12, 0.58, 1.6, 1.02, 0.03],
  [-2.17, 1.12, 0.62, 1.6, 1.03, 0.03],
  [-1.96, 1.12, 0.64, 1.6, 1.0, 0.028],
];
const FRONT_AXLE = -2.8;
const REAR_AXLE = 2.0;
const ARCH = 0.6;
const ARCH_Y = 0.52;
const TYRE = { radius: 0.5, width: 0.27, rim: 0.29, segs: 14 };
const Z = { cowl: -3.775, header: -3.45, door: -2.52 };
/** Cargo body. */
const BX = 1.25;
const B0 = -1.9;
const B1 = 3.8;
const FLOOR = 1.12;
const TOP = 3.2;
const POST = 0.09;
const PANEL = 0.013;
/** Lower edge of the side skirts and of the spray curtain; the wheel cut-out in the skirt. */
const SKIRT_LOW = 0.2;
const CUT = { half: 0.55, top: 0.8, round: 0.16 };
/** Outer face of the rear tyres: just inside the skirt. */
const REAR_WHEEL_X = 1.105;
const HAULIERS = ['NORD FREIGHT', 'KESL HAULAGE', 'HALS CARGO', 'ORKA LINES'];

function cabStations() {
  const zs = new Set(TABLE.map((r) => r[0]));
  for (const z of archStations(FRONT_AXLE, ARCH)) zs.add(Math.round(z * 1000) / 1000);
  zs.add(Math.round((FRONT_AXLE + ARCH + 0.03) * 1000) / 1000);
  zs.add(Z.door);
  const list = [...zs].sort((a, b) => a - b);
  const stations = list.map((z) => {
    const [, w, low, belt, gh, crown] = sample(TABLE, z);
    const arch = archAt(z, FRONT_AXLE, ARCH_Y, ARCH);
    return { z, pts: hoop({ w, low: Math.max(low, arch), belt, gh, wr: 1.03, crown, inset: 0.03, tuck: arch ? 0 : 0.02, round: 0.03 }) };
  });
  flatten(stations, Z.cowl, Z.header);
  return stations;
}

export function build(kit, opts) {
  const rng = kit.rng;
  const paint = kit.finish('paint', { wear: 0.45, roughness: 0.42 });
  const ribbed = kit.surface('metal_corrugated');
  const dark = kit.finish('rubber');
  const metal = kit.finish('steel_worn');
  const glass = kit.glass();
  const base = PAINTS[opts.variant] ?? PAINTS.white;
  const bodyTint = BODY[opts.variant] ?? BODY.white;
  const ALU = 0x8d9092;
  const TRIM = 0x232425;
  const STEEL = 0x4c5053;

  // ---- cab ---------------------------------------------------------------------------
  const stations = cabStations();
  const loft = createLoft(stations);
  const J = Object.fromEntries(Object.entries(Z).map(([k, z]) => [k, loft.row(z)]));
  const NU = loft.NU;
  const NV = loft.NV;
  const side = (c) => c === 5 || c === NU - 6;
  const top = (c) => c >= 7 && c <= NU - 8;
  const isGlass = (c, r) => (side(c) && r >= J.cowl && r < J.door) || (top(c) && r >= J.cowl && r < J.header);
  const start = marker(paint);
  loft.skin(kit, paint, (c, r) => !isGlass(c, r), { color: base });
  loft.cap(kit, paint, 0, 0.86, { color: base });
  loft.cap(kit, paint, NV, 0.64, { color: kit.scale(base, 0.8) });
  loft.skin(kit, dark, isGlass, { color: 0x0c0e10, lift: -0.016 });
  loft.skin(kit, glass, isGlass, { color: 0x4d585c });
  const line = { width: 0.01, lift: 0.003, color: 0x0d0d0d };
  const key = (j) => stations[j].z === Z.header || stations[j].z === Z.door;
  for (const m of [(i) => i, (i) => NU - i]) {
    const span = (a, b) => [Math.min(m(a), m(b)), Math.max(m(a), m(b))];
    loft.seam(kit, dark, 'i', J.header, ...span(1, 5), { ...line, shift: 0.05 }); // door, leading edge
    loft.seam(kit, dark, 'i', J.door, ...span(1, 6.6), line); // door, trailing edge
    loft.seam(kit, dark, 'j', m(5), J.cowl, J.door, { width: 0.022, lift: 0.004, color: 0x101010, keep: key });
    loft.seam(kit, dark, 'j', m(6), J.cowl, J.door, { width: 0.02, lift: 0.004, color: 0x101010, keep: key });
    loft.seam(kit, dark, 'j', m(0.1), J.header + 1, loft.row(FRONT_AXLE + ARCH), { width: 0.05, lift: 0.01, color: TRIM });
    kit.box(metal, loft.at(m(3.6), J.door - 0.6, 0.008), [0.02, 0.04, 0.15], { faces: 'px nx py ny', color: STEEL, occlude: false });
    // Grab handle behind the door.
    const g0 = loft.at(m(4.4), J.door + 0.6, 0);
    kit.tube(metal, [[g0[0], 1.75, g0[2]], [g0[0] * 1.03, 1.78, g0[2]], [g0[0] * 1.03, 2.3, g0[2]], [g0[0], 2.33, g0[2]]], 0.012, { segs: 4, caps: false, color: STEEL });
  }
  loft.seam(kit, dark, 'i', J.header, 7, NU - 7, { width: 0.026, lift: 0.005, color: 0x101010 });
  loft.seam(kit, dark, 'i', J.cowl, 6, NU - 6, { width: 0.03, lift: 0.005, color: 0x101010, shift: 0.02 });
  for (const [a, b] of [[8.0, 9.6], [10.2, 11.6]]) kit.tube(dark, [loft.at(a, J.cowl + 0.02, 0.012), loft.at(a, J.cowl + 0.1, 0.016), loft.at(b, J.cowl + 0.62, 0.014)], 0.009, { segs: 3, color: 0x0c0c0c });
  // Sun visor over the screen and three marker lamps on the roof.
  kit.box(dark, [0, 2.585, -3.56], [2.0, 0.025, 0.26], { rot: [0.3, 0, 0], bevel: 0.008, color: TRIM });
  for (const x of [-0.5, 0, 0.5]) kit.box(paint, [x, 2.672, -3.3], [0.09, 0.035, 0.05], { bevel: 0.01, faces: 'py px nx pz nz', color: 0xb5671e, occlude: false });

  // Front panel: slatted grille under a name strip; lamps and number plate in the bumper.
  onFace(kit, 'nz', 3.775, () => {
    kit.box(dark, [0, 1.16, 0.004], [1.5, 0.5, 0.008], { faces: 'pz', color: 0x161718 });
    for (let k = 0; k < 6; k++) kit.box(dark, [0, 0.96 + k * 0.08, 0.014], [1.44, 0.032, 0.012], { faces: 'pz py', color: 0x38393b, occlude: false });
    kit.box(paint, [0, 1.5, 0.008], [1.8, 0.11, 0.016], { bevel: 0.006, faces: 'pz py ny px nx', color: kit.scale(base, 0.9) });
    kit.box(metal, [0, 0.64, -0.045], [2.26, 0.4, 0.14], { bevel: 0.03, faces: 'pz py ny px nx', color: STEEL });
    for (const s of [-1, 1]) {
      kit.box(metal, [s * 0.82, 0.68, 0.027], [0.36, 0.15, 0.004], { faces: 'pz', color: 0xa4a6a2, occlude: false });
      kit.quad(glass, [s * 0.82 - 0.18, 0.605, 0.031], [s * 0.82 + 0.18, 0.605, 0.031], [s * 0.82 + 0.18, 0.755, 0.031], [s * 0.82 - 0.18, 0.755, 0.031], { color: 0xaab8ba, uv: [0.1, 0.1, 0.25, 0.18] });
      kit.box(paint, [s * 1.06, 0.68, 0.027], [0.1, 0.15, 0.004], { faces: 'pz', color: 0xb5671e, occlude: false });
      // Steps to the cab, ahead of the wheel.
      for (const y of [0.52, 0.82]) kit.box(metal, [s * 1.05, y, -0.26], [0.16, 0.035, 0.3], { faces: 'py ny px nx pz nz', color: 0x2c2d2e });
    }
    kit.box(metal, [0, 0.56, 0.0275], [0.46, 0.11, 0.004], { faces: 'pz', color: 0xb9b6a8, occlude: false });
  });
  // Mirrors on their arms.
  for (const s of [-1, 1]) {
    kit.tube(dark, [[s * 1.1, 1.72, -3.5], [s * 1.19, 1.74, -3.6], [s * 1.19, 2.42, -3.6], [s * 1.08, 2.5, -3.47]], 0.012, { segs: 4, caps: false, color: TRIM });
    kit.box(dark, [s * 1.19, 2.08, -3.6], [0.04, 0.4, 0.2], { bevel: 0.014, color: TRIM });
  }

  // ---- chassis ---------------------------------------------------------------------------
  for (const s of [-1, 1]) kit.box(metal, [s * 0.43, 0.86, 0.9], [0.09, 0.24, 5.6], { faces: 'px nx ny', color: 0x242526, grain: 'z' });
  kit.box(dark, [0, 0.98, 0.9], [2.3, 0.02, 5.6], { faces: 'ny', color: 0x090909, occlude: false });
  kit.box(dark, [0, 0.72, -2.82], [2.0, 0.02, 1.7], { faces: 'ny', color: 0x090909, occlude: false });

  // ---- cargo body -----------------------------------------------------------------------------
  const tile = ribbed.tile;
  const len = B1 - B0;
  const wall = (place, length, y0, y1, flip, color) => {
    const u0 = rng.range(0, 1);
    const half = rng.chance(0.5) ? 0 : 0.5;
    const fn = (u, v) => place(u * length, y0 + (y1 - y0) * v);
    kit.sheet(ribbed, Math.max(2, Math.round(length / 1.5)), 2, flip ? (u, v) => fn(1 - u, v) : fn, { color, occlude: true, uv: (u, v) => [u0 + (u * length) / tile, half + 0.015 + v * 0.47] });
  };
  const y0 = FLOOR + 0.12;
  const y1 = TOP - 0.1;
  wall((s, y) => [-(BX - PANEL), y, B0 + POST + s], len - POST * 2, y0, y1, false, bodyTint);
  wall((s, y) => [BX - PANEL, y, B0 + POST + s], len - POST * 2, y0, y1, true, bodyTint);
  // Front wall (plain sheet) and roof.
  kit.box(paint, [0, (FLOOR + TOP) / 2, B0 + PANEL / 2], [BX * 2 - POST, TOP - FLOOR - 0.1, PANEL], { faces: 'nz', color: kit.scale(bodyTint, 0.9) });
  kit.box(paint, [0, TOP - 0.01, (B0 + B1) / 2], [BX * 2 - 0.08, 0.012, len - 0.08], { faces: 'py', color: 0x9b9d99 });
  // Frame: corner posts, top and bottom rails.
  for (const sx of [-1, 1]) {
    for (const z of [B0 + POST / 2, B1 - POST / 2]) kit.box(paint, [sx * (BX - POST / 2), (FLOOR + TOP) / 2, z], [POST, TOP - FLOOR, POST], { bevel: 0.012, faces: `${sx > 0 ? 'px' : 'nx'} ${z > 0 ? 'pz' : 'nz'} py`, color: ALU, grain: 'y' });
    kit.box(paint, [sx * (BX - 0.03), TOP - 0.05, (B0 + B1) / 2], [0.06, 0.1, len - POST * 2], { faces: `${sx > 0 ? 'px' : 'nx'} py ny`, color: ALU, grain: 'z' });
    kit.box(paint, [sx * (BX - 0.03), FLOOR + 0.06, (B0 + B1) / 2], [0.06, 0.12, len - POST * 2], { faces: `${sx > 0 ? 'px' : 'nx'} py ny`, color: ALU, grain: 'z' });
    // Skirt from the body floor to a hand above the road, with a round-shouldered cut-out for the
    // rear wheels. Outline in (-z, y), counter-clockwise; the same polygon serves both sides.
    const aR = -(REAR_AXLE + CUT.half);
    const aF = -(REAR_AXLE - CUT.half);
    const cut = [[aR, SKIRT_LOW]];
    for (let k = 0; k <= 3; k++) {
      const t = (k / 3) * (Math.PI / 2);
      cut.push([aR + CUT.round - Math.cos(t) * CUT.round, CUT.top - CUT.round + Math.sin(t) * CUT.round]);
    }
    for (let k = 0; k <= 3; k++) {
      const t = (k / 3) * (Math.PI / 2);
      cut.push([aF - CUT.round + Math.sin(t) * CUT.round, CUT.top - CUT.round + Math.cos(t) * CUT.round]);
    }
    cut.push([aF, SKIRT_LOW]);
    const outline = [[-(B1 - 0.02), SKIRT_LOW], ...cut, [-(B0 + 0.03), SKIRT_LOW], [-(B0 + 0.03), FLOOR], [-(B1 - 0.02), FLOOR]];
    kit.extrude(paint, [sx * (BX - 0.008), 0, 0], outline, 0.012, { axis: 'x', caps: sx > 0 ? 'front' : 'back', color: kit.scale(base, 0.92) });
    // The dark of the wheel housing behind the cut-out.
    const hx = sx * (BX - 0.3);
    const h0 = [hx, SKIRT_LOW, REAR_AXLE - CUT.half - 0.05];
    const h1 = [hx, SKIRT_LOW, REAR_AXLE + CUT.half + 0.05];
    const h2 = [hx, CUT.top + 0.05, REAR_AXLE + CUT.half + 0.05];
    const h3 = [hx, CUT.top + 0.05, REAR_AXLE - CUT.half - 0.05];
    if (sx > 0) kit.quad(dark, h1, h0, h3, h2, { color: 0x070707 });
    else kit.quad(dark, h0, h1, h2, h3, { color: 0x070707 });
    kit.box(paint, [sx * (BX - 0.004), 0.83, -0.55], [0.008, 0.42, 0.9], { faces: sx > 0 ? 'px' : 'nx', color: kit.scale(base, 0.82), occlude: false });
    kit.box(metal, [sx * (BX + 0.002), 0.83, -0.15], [0.006, 0.07, 0.03], { faces: sx > 0 ? 'px' : 'nx', color: STEEL, occlude: false });
    for (const z of [-1.5, 0.6, 3.5]) kit.box(paint, [sx * (BX + 0.001), 1.0, z], [0.006, 0.05, 0.11], { faces: sx > 0 ? 'px' : 'nx', color: 0xb5671e, occlude: false });
  }
  kit.box(paint, [0, TOP - 0.05, B0 + 0.03], [BX * 2 - POST * 2, 0.1, 0.06], { faces: 'nz py ny', color: ALU, grain: 'x' });

  // Rear: roll-up door of horizontal slats in its frame, latch, pull strap; sill, underrun bar, lamps.
  onFace(kit, 'pz', B1, () => {
    const dw = BX * 2 - POST * 2;
    const dy0 = FLOOR + 0.1;
    const dy1 = TOP - 0.2;
    const u0 = rng.range(0, 1);
    // The slats are the sheet's ribs turned on their side.
    kit.sheet(ribbed, 2, 4, (u, v) => [-dw / 2 + dw * u, dy0 + (dy1 - dy0) * v, -PANEL - 0.004], { color: kit.scale(bodyTint, 0.95), occlude: true, uv: (u, v) => [u0 + (v * (dy1 - dy0) * 2.2) / tile, 0.05 + u * 0.42] });
    kit.box(paint, [0, TOP - 0.1, -0.03], [dw, 0.2, 0.06], { faces: 'pz ny', color: ALU, grain: 'x' });
    kit.box(paint, [0, FLOOR + 0.05, -0.03], [dw, 0.1, 0.06], { faces: 'pz py', color: ALU, grain: 'x' });
    // Latch and handle at the foot of the door, pull strap hanging from it.
    kit.box(metal, [0, dy0 + 0.09, -0.004], [0.3, 0.07, 0.014], { faces: 'pz py ny px nx', color: STEEL });
    kit.tube(metal, [[-0.09, dy0 + 0.09, 0.0], [-0.09, dy0 + 0.09, 0.01], [0.09, dy0 + 0.09, 0.01], [0.09, dy0 + 0.09, 0.0]], 0.008, { segs: 4, caps: false, color: 0x2c2d2e });
    kit.box(dark, [0.4, dy0 + 0.2, -0.008], [0.035, 0.36, 0.004], { faces: 'pz', color: 0x8a6a2a, occlude: false });
    // Tail below the sill: a valance carrying the lamp clusters and the number plate, the underrun
    // bar, and a rubber spray curtain in four lengths down to a hand above the road.
    kit.box(paint, [0, (0.69 + FLOOR) / 2, -0.016], [BX * 2 - 0.02, FLOOR - 0.69, 0.008], { faces: 'pz', color: kit.scale(base, 0.8) });
    kit.box(metal, [0, 0.62, -0.06], [2.44, 0.14, 0.1], { bevel: 0.012, faces: 'pz py ny px nx', color: 0x2a2b2c });
    for (let k = 0; k < 4; k++) {
      const drop = rng.range(0, 0.03);
      kit.box(dark, [-0.915 + k * 0.61, (SKIRT_LOW - 0.04 + drop + 0.56) / 2, -0.016], [0.606, 0.56 - (SKIRT_LOW - 0.04 + drop), 0.008], { faces: 'pz px nx', color: kit.vary(0x131313, 0.25) });
    }
    for (const s of [-1, 1]) {
      kit.box(paint, [s * 0.98, 0.9, -0.012], [0.36, 0.14, 0.024], { bevel: 0.006, faces: 'pz px nx py ny', color: 0x6a1814 });
      kit.box(paint, [s * 0.86, 0.9, 0.0012], [0.09, 0.1, 0.002], { faces: 'pz', color: 0xa85f1c, occlude: false });
    }
    kit.box(metal, [0, 0.9, -0.01], [0.46, 0.11, 0.004], { faces: 'pz', color: 0xb9b6a8, occlude: false });
  });

  recolor(paint, start, dusty({ dust: 0x9c917c, top: 0.45, low: 0.6, lowHeight: 0.9 }));

  // ---- wheels: singles in front, duals behind ------------------------------------------------------
  const slots = { tyre: dark, rim: metal };
  for (const s of [-1, 1]) {
    wheelWell(kit, dark, s, [s * 1.115, ARCH_Y, FRONT_AXLE], ARCH - 0.006, 0.42);
    wheel(kit, slots, [s * 0.97, TYRE.radius, FRONT_AXLE], s, { ...TYRE, dish: -0.02, hub: 0.13, holes: 8, rimColor: 0x9a9c98 });
    wheel(kit, slots, [s * REAR_WHEEL_X, TYRE.radius, REAR_AXLE], s, { ...TYRE, dish: 0.07, hub: 0.12, holes: 8, rimColor: 0x9a9c98 });
    kit.cylinder(dark, [s * 0.78 - 0.135, TYRE.radius, REAR_AXLE], TYRE.radius, 0.27, { axis: 'x', segs: 12, color: 0x1b1b1c });
  }
  kit.cylinder(metal, [-0.9, TYRE.radius, REAR_AXLE], 0.09, 1.8, { axis: 'x', segs: 6, caps: 'none', color: 0x242526 });

  // ---- markings ------------------------------------------------------------------------------------------
  const ink = (inst) => (inst.variant === 'olive' ? STENCIL.white : 0x2a3540);
  const haulier = (inst) => (inst.variant === 'olive' ? `TRANSPORT ${10 + (inst.seed % 80)}` : HAULIERS[inst.seed % HAULIERS.length]);
  const plate = (inst) => `${String.fromCharCode(66 + (inst.seed % 20))}${String.fromCharCode(67 + ((inst.seed >>> 4) % 20))} ${1000 + ((inst.seed >>> 7) % 8999)}`;
  for (const s of [-1, 1]) {
    const x = s * (BX - PANEL + 0.001);
    kit.label(haulier, { at: [x, 2.45, 0.6], normal: [s, 0, 0], height: 0.42, maxWidth: 4.2, color: ink, opacity: 0.72 });
    kit.label((inst) => `GVW ${12 + (inst.seed % 3) * 2} T`, { at: [x, 1.45, s * -1.1], normal: [s, 0, 0], height: 0.08, color: ink, opacity: 0.7 });
    for (let k = 0; k < 3; k++) kit.mark('rust_streak', { at: [x, TOP - 0.45, B0 + 0.6 + rng.range(0, len - 1.2)], normal: [s, 0, 0], size: [rng.range(0.1, 0.2), rng.range(0.5, 0.8)], opacity: 0.6 });
    kit.mark('water_stain', { at: [x, 2.2, rng.range(-0.5, 2.5)], normal: [s, 0, 0], size: [0.9, 1.5], opacity: 0.4 });
    kit.mark('grime', { at: [s * (BX + 0.001), 0.82, 0.2], normal: [s, 0, 0], size: [3.6, 0.5], opacity: 0.55 });
  }
  kit.label('ORKA', { at: [0, 1.5, -3.792], normal: [0, 0, -1], height: 0.075, color: STENCIL.white, opacity: 0.85 });
  kit.label(plate, { at: [0, 0.56, -3.8035], normal: [0, 0, -1], height: 0.07, maxWidth: 0.42, color: STENCIL.black, opacity: 0.9 });
  kit.label(plate, { at: [0, 0.9, B1 - 0.0075], normal: [0, 0, 1], height: 0.07, maxWidth: 0.42, color: STENCIL.black, opacity: 0.9 });
  kit.mark('hazard_stripes', { at: [0, 0.62, B1 - 0.009], normal: [0, 0, 1], size: [2.3, 0.1], opacity: 0.8 });
  kit.mark('grime', { at: [0, FLOOR + 0.45, B1 - PANEL - 0.003], normal: [0, 0, 1], size: [2.2, 0.6], opacity: 0.5 });
}
