// Dusty four-door saloon (1.8 x 1.45 x 4.5 m), front toward -Z, standing on
// flat tyres: a three-box body lofted from sections (crowned bonnet and boot,
// tumblehome, wheel arches), flush glazing over a dark cabin with one cracked
// pane, grey plastic bumpers, lamps, mirrors, wipers, door handles, shut lines
// and number plates. One model per paint variant: the dust is mixed into it.

import { STENCIL } from './lib/palette.js';
import { dusty, onFace, recolor, marker } from './lib/machine.js';
import { archAt, archStations, createLoft, flatten, hoop, sample, wheel, wheelWell } from './lib/vehicle.js';

export const meta = { shading: { ao: 0.5, radius: 0.25, ground: 0.4, groundHeight: 0.5, mottle: 0.05, bleach: 0.03 } };

const PAINTS = { white: 0xbdbab0, grey: 0x6b7176, blue: 0x2d4b68, red: 0x7e2c26 };
/** z, half width, lower edge, belt, greenhouse height, crown */
const TABLE = [
  [-2.22, 0.7, 0.27, 0.69, 0, 0.018],
  [-2.17, 0.79, 0.25, 0.712, 0, 0.022],
  [-2.03, 0.836, 0.23, 0.738, 0, 0.028],
  [-1.74, 0.85, 0.2, 0.785, 0, 0.034],
  [-1.0, 0.85, 0.19, 0.868, 0, 0.034],
  [-0.6, 0.85, 0.19, 0.905, 0, 0.03],
  [0.06, 0.85, 0.19, 0.905, 0.49, 0.028],
  [0.45, 0.85, 0.19, 0.905, 0.512, 0.03],
  [0.92, 0.85, 0.19, 0.905, 0.48, 0.026],
  [1.27, 0.85, 0.19, 0.905, 0, 0.022],
  [1.7, 0.85, 0.2, 0.9, 0, 0.022],
  [2.03, 0.836, 0.25, 0.888, 0, 0.02],
  [2.17, 0.79, 0.275, 0.878, 0, 0.018],
  [2.22, 0.7, 0.29, 0.868, 0, 0.016],
];
const AXLE = [-1.37, 1.33];
const ARCH = 0.365;
const ARCH_Y = 0.275;
const TYRE = { radius: 0.31, width: 0.2, rim: 0.185, segs: 14 };
const SINK = 0.03;
const Z = { cowl: -0.6, header: 0.06, b0: 0.3, b1: 0.38, c: 0.82, rear: 0.92, deck: 1.27 };

function stationList() {
  const zs = new Set(TABLE.map((r) => r[0]));
  for (const zc of AXLE) {
    for (const z of archStations(zc, ARCH)) zs.add(Math.round(z * 1000) / 1000);
    zs.add(Math.round((zc - ARCH - 0.03) * 1000) / 1000);
    zs.add(Math.round((zc + ARCH + 0.03) * 1000) / 1000);
  }
  for (const z of [Z.b0, Z.b1, Z.c]) zs.add(z);
  zs.delete(0.45);
  return [...zs].sort((a, b) => a - b);
}

function section(z) {
  const [, w, low, belt, gh, crown] = sample(TABLE, z);
  let arch = 0;
  for (const zc of AXLE) arch = Math.max(arch, archAt(z, zc, ARCH_Y, ARCH));
  return hoop({ w: w - 0.012, bulge: 0.012, low: Math.max(low, arch), belt, gh, wr: 0.6, crown, inset: 0.055, tuck: arch ? 0 : 0.035, round: 0.035 });
}

export function build(kit, opts) {
  const rng = kit.rng;
  const paint = kit.finish('paint', { wear: 0.4, roughness: 0.34 });
  const dark = kit.finish('rubber');
  const metal = kit.finish('steel_worn');
  const glass = kit.glass();
  const base = PAINTS[opts.variant] ?? PAINTS.grey;
  const TRIM = 0x2b2c2e;

  // ---- body ------------------------------------------------------------------------
  const zs = stationList();
  const stations = zs.map((z) => ({ z, pts: section(z) }));
  // Keep the rear window flat whatever arch stations cross it.
  flatten(stations, Z.rear, Z.deck);
  const loft = createLoft(stations);
  const J = Object.fromEntries(Object.entries(Z).map(([k, z]) => [k, loft.row(z)]));
  const jFront = loft.row(AXLE[0] - ARCH - 0.03);
  const jRear = loft.row(AXLE[1] + ARCH + 0.03);
  const NU = loft.NU;
  // Rows the upper body actually bends at (the arch stations only shape the lower edge).
  const keyZ = new Set([...TABLE.map((r) => r[0]), Z.b0, Z.b1, Z.c]);
  const key = (j) => keyZ.has(zs[j]);
  const side = (c) => c === 5 || c === NU - 6;
  const top = (c) => c >= 7 && c <= NU - 8;
  const isGlass = (c, r) =>
    (side(c) && ((r >= J.cowl && r < J.b0) || (r >= J.b1 && r < J.c))) || (top(c) && ((r >= J.cowl && r < J.header) || (r >= J.rear && r < J.deck)));
  const isBumper = (c, r) => (c <= 1 || c >= NU - 2) && (r < jFront || r >= jRear);
  const start = marker(paint);
  loft.skin(kit, paint, (c, r) => !isGlass(c, r) && !isBumper(c, r), { color: base });
  loft.cap(kit, paint, 0, 0.27, { color: base });
  loft.cap(kit, paint, loft.NV, 0.29, { color: base });
  // Dust on the level panels, road dirt along the sills.
  recolor(paint, start, dusty({ dust: 0x9c917c, top: 0.5, low: 0.55, lowHeight: 0.55 }));
  loft.skin(kit, dark, isBumper, { color: 0x3a3b3c });
  loft.skin(kit, dark, isGlass, { color: 0x0c0e10, lift: -0.014 });
  loft.skin(kit, glass, isGlass, { color: 0x4d585c });
  // Floor pan.
  kit.box(dark, [0, 0.2, 0], [1.6, 0.02, 4.2], { faces: 'ny', color: 0x0a0a0a, occlude: false });

  // ---- shut lines, seals ---------------------------------------------------------------
  const line = { width: 0.007, lift: 0.0025, color: 0x0d0d0d };
  for (const m of [(i) => i, (i) => NU - i]) {
    loft.seam(kit, dark, 'j', m(5), 1, J.cowl, { ...line, keep: key }); // bonnet edge
    loft.seam(kit, dark, 'j', m(5), J.deck, loft.NV - 1, { ...line, keep: key }); // boot lid edge
    loft.seam(kit, dark, 'i', J.cowl, Math.min(m(1), m(5)), Math.max(m(1), m(5)), { ...line, shift: -0.035 }); // front door, leading edge
    loft.seam(kit, dark, 'i', J.b0, Math.min(m(0), m(5)), Math.max(m(0), m(5)), { ...line, shift: 0.04 }); // between the doors
    loft.seam(kit, dark, 'i', loft.row(AXLE[1] - ARCH * 0.5), Math.min(m(0), m(5)), Math.max(m(0), m(5)), line); // rear door, trailing edge
    loft.seam(kit, dark, 'j', m(0.55), J.cowl, loft.row(AXLE[1] - ARCH - 0.03), line); // door bottoms
    // Window seals.
    loft.seam(kit, dark, 'j', m(5), J.cowl, J.c, { width: 0.016, lift: 0.004, color: 0x101010, keep: key });
    loft.seam(kit, dark, 'j', m(6), J.cowl, J.c, { width: 0.014, lift: 0.004, color: 0x101010, keep: key });
    // Rubbing strip along the flank, and the lips of the wheel arches.
    loft.seam(kit, dark, 'j', m(2), jFront + 8, jRear - 8, { width: 0.034, lift: 0.006, color: TRIM });
    loft.seam(kit, dark, 'j', m(0.12), jFront + 1, jFront + 7, { width: 0.03, lift: 0.006, color: TRIM });
    loft.seam(kit, dark, 'j', m(0.12), jRear - 7, jRear - 1, { width: 0.03, lift: 0.006, color: TRIM });
    // Door handles.
    for (const j of [J.b0 - 0.25, J.c - 0.2]) {
      const p = loft.at(m(3.25), j, 0.006);
      kit.box(metal, p, [0.018, 0.03, 0.12], { faces: 'px nx py ny', color: 0x4a4d50, occlude: false });
    }
  }
  loft.seam(kit, dark, 'i', J.cowl, 5, NU - 5, { ...line, width: 0.012, shift: -0.012 }); // cowl
  loft.seam(kit, dark, 'i', J.deck, 5, NU - 5, { ...line, shift: 0.014 }); // boot lid, leading edge
  loft.seam(kit, dark, 'i', J.header, 7, NU - 7, { width: 0.02, lift: 0.004, color: 0x101010 });
  loft.seam(kit, dark, 'i', J.rear, 7, NU - 7, { width: 0.02, lift: 0.004, color: 0x101010 });
  // Wipers parked on the screen.
  for (const [a, b] of [[8.2, 9.9], [10.4, 11.8]]) {
    const p0 = loft.at(a, J.cowl + 0.04, 0.014);
    const p1 = loft.at(b, J.cowl + 0.3, 0.012);
    kit.tube(dark, [loft.at(a, J.cowl - 0.02, 0.01), p0, p1], 0.006, { segs: 3, color: 0x0c0c0c, solid: false });
  }

  // ---- nose ----------------------------------------------------------------------------
  onFace(kit, 'nz', 2.22, () => {
    // Bumper bar with the number plate, grille between the lamps.
    kit.box(dark, [0, 0.385, 0.002], [1.44, 0.2, 0.056], { bevel: 0.02, faces: 'pz py ny px nx', color: 0x3a3b3c });
    kit.box(metal, [0, 0.385, 0.031], [0.44, 0.105, 0.004], { faces: 'pz', color: 0xb9b6a8, occlude: false });
    kit.quad(dark, [-0.3, 0.535, 0.002], [0.3, 0.535, 0.002], [0.3, 0.64, 0.002], [-0.3, 0.64, 0.002], { color: 0x070707 });
    for (const y of [0.56, 0.588, 0.616]) kit.box(dark, [0, y, 0.006], [0.6, 0.011, 0.008], { faces: 'pz py', color: 0x2c2d2e, occlude: false });
    for (const s of [-1, 1]) {
      // Headlamp: reflector behind dusty glass; amber indicator outboard.
      kit.box(metal, [s * 0.47, 0.588, 0.003], [0.3, 0.1, 0.006], { faces: 'pz', color: 0xa4a6a2, occlude: false });
      kit.quad(glass, [s * 0.47 - 0.15, 0.538, 0.012], [s * 0.47 + 0.15, 0.538, 0.012], [s * 0.47 + 0.15, 0.638, 0.012], [s * 0.47 - 0.15, 0.638, 0.012], { color: 0xaab8ba, uv: [0.1, 0.1, 0.25, 0.15] });
      kit.box(paint, [s * 0.655, 0.588, 0.004], [0.06, 0.1, 0.012], { faces: 'pz', color: 0xb5671e, occlude: false });
      kit.box(dark, [s * 0.485, 0.588, 0.008], [0.41, 0.118, 0.012], { faces: 'px nx py ny', color: 0x1a1a1a, occlude: false });
    }
  });
  // ---- tail ------------------------------------------------------------------------------
  onFace(kit, 'pz', 2.22, () => {
    kit.box(dark, [0, 0.4, 0.002], [1.44, 0.2, 0.056], { bevel: 0.02, faces: 'pz py ny px nx', color: 0x3a3b3c });
    kit.box(metal, [0, 0.61, 0.003], [0.44, 0.105, 0.004], { faces: 'pz', color: 0xb9b6a8, occlude: false });
    for (const s of [-1, 1]) {
      kit.box(paint, [s * 0.5, 0.745, 0.004], [0.3, 0.13, 0.012], { faces: 'pz px nx py ny', color: 0x6a1814, occlude: false });
      kit.box(paint, [s * 0.4, 0.72, 0.011], [0.08, 0.06, 0.002], { faces: 'pz', color: 0xbdb8a8, occlude: false });
      kit.box(paint, [s * 0.6, 0.72, 0.011], [0.08, 0.06, 0.002], { faces: 'pz', color: 0xa85f1c, occlude: false });
    }
    // Tail pipe.
    kit.cylinder(metal, [-0.42, 0.24, -0.1], 0.026, 0.13, { axis: 'z', segs: 6, caps: 'none', color: 0x4a3c34 });
  });

  // ---- mirrors ---------------------------------------------------------------------------
  // Small fittings outside the two collision boxes: not part of the solid.
  for (const s of [-1, 1]) {
    kit.box(paint, [s * 0.885, 0.985, -0.45], [0.075, 0.1, 0.15], { bevel: 0.022, color: TRIM, solid: false });
    kit.box(dark, [s * 0.83, 0.955, -0.45], [0.06, 0.03, 0.06], { faces: 'py ny pz nz', color: TRIM, occlude: false, solid: false });
  }

  // ---- wheels ------------------------------------------------------------------------------
  const slots = { tyre: dark, rim: metal };
  for (const zc of AXLE) {
    for (const s of [-1, 1]) {
      wheelWell(kit, dark, s, [s * 0.846, ARCH_Y, zc], ARCH - 0.004, 0.34);
      wheel(kit, slots, [s * 0.725, TYRE.radius - SINK, zc], s, { ...TYRE, dish: 0.03, holes: 8, flat: 1, rimColor: 0x8a8c8e });
    }
  }

  // ---- markings ----------------------------------------------------------------------------
  const plate = (inst) => `${String.fromCharCode(66 + (inst.seed % 20))}${String.fromCharCode(67 + ((inst.seed >>> 4) % 20))} ${1000 + ((inst.seed >>> 7) % 8999)}`;
  kit.label(plate, { at: [0, 0.385, -2.2535], normal: [0, 0, -1], height: 0.07, maxWidth: 0.4, color: STENCIL.black, opacity: 0.9 });
  kit.label(plate, { at: [0, 0.61, 2.2275], normal: [0, 0, 1], height: 0.07, maxWidth: 0.4, color: STENCIL.black, opacity: 0.9 });
  // One pane is cracked: the off-side rear door.
  const cp = loft.at(5.5, (J.b1 + J.c) / 2, 0.002);
  kit.mark('crack', { at: cp, normal: loft.normal(5.5, (J.b1 + J.c) / 2), size: [0.5, 0.36], color: 0xd8dcdc, opacity: 0.85 });
  for (const s of [-1, 1]) {
    kit.mark('grime', { at: [s * 0.853, 0.36, -0.1], normal: [s, 0, 0], size: [1.7, 0.3], opacity: 0.5 });
    kit.mark('rust_streak', { at: [s * 0.852, 0.5, AXLE[1] - 0.48 + rng.range(-0.05, 0.05)], normal: [s, 0, 0], size: [0.08, 0.22], opacity: 0.5 });
  }
}
