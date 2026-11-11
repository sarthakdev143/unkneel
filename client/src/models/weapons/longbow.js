// Longbow .338 precision rifle (bolt action, 1.22 m): a flat-sided steel
// action bedded in an alloy chassis, a heavy fluted barrel free-floating in a
// vented octagonal fore-end, a three-chamber muzzle brake, a folding skeleton
// stock with an adjustable cheek piece, butt plate and monopod, a bipod
// folded forward under the barrel, a five-round box magazine, and a large 8x
// telescopic sight with target turrets and its lens caps flipped open.

import {
  extrudeZ, picatinny, handguard, RAIL_HEIGHT, screw, button, lever,
  pistolGrip, triggerGuard, trigger, extrudeWithWell, magazine, scope8x, sightAnchor, rectPts, circlePts,
} from './parts.js';

const TAU = Math.PI * 2;
const BORE = 0.066;
const TOP = BORE + 0.022; // flat top of the action and of the fore-end: the rail base line
const BED = BORE - 0.006; // where the chassis stops on the flanks of the action
const DECK = 0.05; // top of the chassis and of the stock behind the action (the bolt runs back over it)
const A = 0.021; // half width of the action
const Z_TANG = 0.022; // rear face of the action
const Z_RING = -0.262; // front face of the receiver ring
const Z_FORE = -0.6; // front of the fore-end
const Z_FLUTE = [-0.312, -0.795];
const Z_BRAKE = -0.84; // shoulder of the muzzle thread
const Z_MUZZLE = -0.91;
const Z_BUTT = 0.31;
const FORE = { y: BORE - 0.004, w: 0.048, h: 0.052 };
const PORT = { z0: -0.12, z1: -0.214, y0: BORE - 0.004, y1: BORE + 0.012 };
/** The chassis colour: a muted grey-green coat over the alloy (barrel, action and glass stay black). */
const COAT = { tint: 0x474c42, wear: 0.26, roughness: 0.62 };

/** Octagon outline `[x, y]` between `bot` and `top`, half width `a`, corners cut by `c` and eased by `r`. */
function octagon(a, bot, top, c, r = 0) {
  return [[a - c, top, r], [-(a - c), top, r], [-a, top - c, r], [-a, bot + c, r], [-(a - c), bot, r], [a - c, bot, r], [a, bot + c, r], [a, top - c, r]];
}

/** The action: an octagonal steel body whose middle length is open on the right, down to the bolt raceway. */
function action(kit) {
  const pen = kit.pen('alloy');
  const top = TOP;
  const bot = BORE - 0.019;
  const c = 0.0075;
  const full = kit.round(octagon(A, bot, top, c, 0.0014), 2);
  if (kit.lod > 0) {
    pen.extrudeZ(full, Z_RING, Z_TANG, {});
    return;
  }
  const rb = 0.0122;
  const y0 = PORT.y0 - BORE;
  const y1 = PORT.y1 - BORE;
  const a1 = Math.atan2(y1, Math.sqrt(rb * rb - y1 * y1));
  const a0 = Math.atan2(y0, Math.sqrt(rb * rb - y0 * y0)) + TAU;
  const r = 0.0014;
  const open = [[A, PORT.y0], [A, bot + c, r], [A - c, bot, r], [-(A - c), bot, r], [-A, bot + c, r], [-A, top - c, r], [-(A - c), top, r], [A - c, top, r], [A, top - c, r], [A, PORT.y1]];
  const raceway = [];
  for (let k = 0; k <= 12; k++) {
    const a = a1 + ((a0 - a1) * k) / 12;
    raceway.push([Math.cos(a) * rb, BORE + Math.sin(a) * rb]);
  }
  pen.extrudeZ(full, PORT.z0, Z_TANG, { bevel: 0, bevel1: 0.0016 });
  pen.extrudeZ(kit.round(open, 2).concat(raceway), PORT.z1, PORT.z0, { bevel: 0, cap0: false, cap1: false });
  pen.extrudeZ(full, Z_RING, PORT.z1, { bevel: 0, bevel0: 0.0016 });
  // Bolt release and a witness plate on the left flat, the safety on the right, guard screws.
  const steel = kit.hardware();
  lever(kit, { at: [-A, BORE + 0.004, -0.004], side: -1, angle: 0.25, len: 0.018, w: 0.0056, finish: 'gunmetal' });
  lever(kit, { at: [A, BORE + 0.003, 0.003], side: 1, angle: Math.PI - 0.5, len: 0.017, w: 0.0056, r: 0.0046, finish: 'gunmetal' });
  pen.box(0.0012, 0.011, 0.07, { at: [-A - 0.0002, BORE + 0.003, -0.105], bevel: 0.0005, fine: true });
  for (const z of [-0.238, -0.03]) button(steel, { at: [A, BORE + 0.0035, z], r: 0.003, h: 0.0007, mirrorX: true });
  pen.box(0.0014, 0.0035, 0.1, { at: [A + 0.0002, PORT.y1 + 0.0042, (PORT.z0 + PORT.z1) / 2], bevel: 0.0006, fine: true });
}

/** Cross-section `[x, y]` of a fluted round bar: `flutes` ball-cut grooves `depth` deep, lands over `land` of each sector. */
function flutedSection(r, flutes, depth, land) {
  const section = [];
  const sector = TAU / flutes;
  for (let k = 0; k < flutes; k++) {
    const a = k * sector;
    for (let j = 0; j < 3; j++) {
      const t = a + sector * land * (j / 2);
      section.push([Math.cos(t) * r, Math.sin(t) * r]);
    }
    for (let j = 1; j < 6; j++) {
      const t = a + sector * (land + (1 - land) * (j / 6));
      const rr = r - depth * Math.sin((Math.PI * j) / 6);
      section.push([Math.cos(t) * rr, Math.sin(t) * rr]);
    }
  }
  return section;
}

/** A heavy barrel: round shank, six flutes over a straight taper, a plain muzzle journal. */
function barrel(kit) {
  const steel = kit.pen('gunmetal');
  const at = [0, BORE, 0];
  const r0 = 0.0152;
  const r1 = 0.0122;
  const [zf0, zf1] = Z_FLUTE;
  if (kit.lod > 0) {
    steel.lathe([[Z_RING + 0.01, 0.0158], [zf0, r0], [zf1, r1], [Z_BRAKE, 0.012]], { at, seg: 14, cap0: false });
    return;
  }
  steel.lathe([[Z_RING + 0.012, 0.0162], [zf0 + 0.016, 0.0162], [zf0 + 0.012, r0], [zf0, r0]], { at, seg: 18, cap0: false });
  // (Both ends are buried in the lathes beside them, whose own end faces close the flutes.)
  const fluted = extrudeZ(flutedSection(r0, 6, 0.0024, 0.42), zf1, zf0, { bevel: 0, smooth: 0.5, cap0: false, cap1: false });
  fluted.warp((x, y, z, out) => {
    const s = 1 + (r1 / r0 - 1) * ((zf0 - z) / (zf0 - zf1));
    out[0] = x * s;
    out[1] = y * s;
    out[2] = z;
  });
  steel.add(fluted, { at });
  // Muzzle journal, the thread relief and a recessed crown inside the brake.
  steel.lathe([[zf1, r1], [Z_BRAKE + 0.002, 0.012], [Z_BRAKE, 0.0108], [Z_BRAKE - 0.013, 0.0108], [Z_BRAKE - 0.013, 0.0045], [Z_BRAKE + 0.02, 0.0045], [Z_BRAKE + 0.02, 0]], { at, seg: 16 });
}

/** Tank brake: a clamp collar and three expansion chambers between a top and a bottom strap. */
function brake(kit) {
  const steel = kit.pen('gunmetal');
  const hw = 0.0175;
  const hh = 0.0125;
  const strap = 0.0034;
  const z0 = Z_BRAKE - 0.012;
  if (kit.lod > 0) {
    steel.block(-hw, BORE - hh, Z_MUZZLE, hw, BORE + hh, z0, {});
    return;
  }
  steel.lathe([[Z_BRAKE + 0.004, 0.0152], [z0 - 0.001, 0.0152]], { at: [0, BORE, 0], seg: 12, flat: true });
  screw(steel, { axis: 'y', at: [0, BORE - 0.0146, Z_BRAKE - 0.004], r: 0.0026, h: -0.001 });
  const wall = 0.0046;
  const pitch = (z0 - Z_MUZZLE - wall) / 3;
  const plate = rectPts(-hw, BORE - hh + strap - 0.0006, hw, BORE + hh - strap + 0.0006);
  for (let k = 0; k < 4; k++) {
    const zr = z0 - k * pitch;
    steel.extrudeZ(plate, zr - wall, zr, { holes: [circlePts(0, BORE, 0.0054, 10)], bevel: 0.0008, bevelHoles: false });
  }
  const top = kit.round(rectPts(-hw, Z_MUZZLE, hw, z0, 0.0028), 2);
  const vents = [];
  for (let k = 0; k < 3; k++) for (const x of [-0.0075, 0.0075]) vents.push(circlePts(x, z0 - wall - (k + 0.5) * pitch + wall / 2, 0.0026, 6));
  steel.extrudeY(top, BORE + hh - strap, BORE + hh, { holes: vents, bevel: 0.001, bevelHoles: false });
  steel.extrudeY(top, BORE - hh, BORE - hh + strap, { bevel: 0.001 });
}

/** The chassis under the action, with the magazine well and the trigger guard. */
function chassis(kit, coat) {
  const hw = 0.023;
  const outline = [
    [0.052, DECK, 0.003], [Z_TANG + 0.006, DECK, 0.002], [Z_TANG, BED, 0.002], [Z_RING, BED, 0.002], [Z_RING, 0.034, 0.004],
    [-0.228, 0.02, 0.008], [-0.2225, -0.004, 0.004], [-0.1105, -0.004, 0.004], [-0.1085, 0.013, 0.002], [-0.047, 0.013, 0.002],
    [-0.04, 0.005, 0.004], [0.006, 0.003, 0.004], [0.032, 0.012, 0.01], [0.052, 0.02, 0.004],
  ];
  extrudeWithWell(coat, kit.round(outline), -hw, hw, { bevel: 0.002, wall: 0.0075, mouth: [-0.1655, -0.004], dir: [0, 1], size: 0.1025, depth: 0.05 });
  triggerGuard(kit, { z0: -0.046, z1: -0.1085, y: 0.013, drop: 0.031, width: 0.015, thick: 0.0038, finish: 'paint', finishOpts: COAT });
  if (!kit.detail) return;
  const steel = kit.hardware();
  // Bedding rib along the flanks and the flared mouth of the well.
  coat.box(0.0016, 0.004, 0.2, { at: [hw + 0.0002, BED - 0.007, -0.13], bevel: 0.0008, mirrorX: true, fine: true });
  coat.extrudeX(kit.round([[-0.225, 0.008, 0.002], [-0.2235, -0.0055, 0.003], [-0.1095, -0.0055, 0.003], [-0.108, 0.008, 0.002]]), hw - 0.001, hw + 0.0018, { bevel: 0, bevel1: 0.0014, cap0: false, mirrorX: true, fine: true });
  // Bolt-on side panels over the trigger housing, each on four screws.
  const panel = kit.round([[-0.102, 0.0175, 0.003], [0.04, 0.0225, 0.004], [0.04, 0.0462, 0.003], [0.017, 0.0462, 0.003], [0.011, 0.0495, 0.003], [-0.102, 0.0495, 0.003]], 2);
  coat.extrudeX(panel, hw - 0.0006, hw + 0.0011, { bevel: 0, bevel1: 0.0009, cap0: false, mirrorX: true, fine: true });
  for (const [z, y] of [[-0.094, 0.0235], [-0.094, 0.0435], [0.032, 0.028], [0.032, 0.0405]]) button(steel, { at: [hw + 0.0011, y, z], r: 0.0025, h: 0.0006, mirrorX: true });
  // Action screws underneath, the magazine catch ahead of the guard, a sling socket.
  for (const z of [-0.244, 0.02]) screw(steel, { axis: 'y', at: [0, z < -0.1 ? 0.0262 : 0.007, z], r: 0.0032, h: -0.0008 });
  button(steel, { at: [hw, 0.036, -0.243], r: 0.003, h: 0.0006, mirrorX: true });
  steel.box(0.011, 0.021, 0.003, { at: [0, 0.0005, -0.1065], rot: [0.16, 0, 0], bevel: 0.001, fine: true });
  steel.cyl(0.0056, 0.002, { axis: 'x', at: [-hw - 0.0006, 0.022, -0.236], seg: 6, bore: 0.0033, bevel: 0.0005, fine: true });
}

/** Folding stock: hinge, a braced alloy frame, cheek piece on two posts, butt plate on rods, a monopod. */
function stock(kit, coat, dark) {
  const poly = kit.pen(dark);
  const steel = kit.hardware();
  const zr = Z_BUTT - 0.034;
  coat.block(-0.021, 0.008, 0.05, 0.021, DECK, 0.075, { bevel: 0.0025 });
  steel.cyl(0.005, DECK - 0.002, { axis: 'y', at: [-0.0186, 0.029, 0.0625], seg: 10, bevel: 0.001 });
  const outer = [[0.073, DECK, 0.002], [zr, DECK, 0.004], [zr, -0.064, 0.006], [zr - 0.046, -0.064, 0.008], [0.112, 0.004, 0.012], [0.073, 0.008, 0.003]];
  const holes = kit.detail
    ? [
      kit.round([[0.108, 0.037, 0.004], [0.168, 0.037, 0.004], [0.168, -0.0103, 0.004], [0.108, 0.0243, 0.004]], 2),
      kit.round([[0.182, 0.037, 0.004], [zr - 0.017, 0.037, 0.005], [zr - 0.017, -0.047, 0.005], [zr - 0.044, -0.047, 0.006], [0.182, -0.0183, 0.004]], 2),
    ]
    : [[[0.108, 0.037], [zr - 0.017, 0.037], [zr - 0.017, -0.047], [zr - 0.044, -0.047], [0.108, 0.0243]]];
  coat.extrudeX(kit.round(outer), -0.015, 0.015, { holes, bevel: 0.0022, holeBevel: 0.0014 });
  // Cheek piece: a saddle with a dropped nose (the bolt comes back just short
  // of it), on two posts clamped by a hand wheel on the right.
  const cy0 = 0.066;
  const cy1 = 0.094;
  const cz = [0.172, 0.202, 0.272];
  const saddle = kit.round([[-0.02, cy0, 0.004], [0.02, cy0, 0.004], [0.0212, cy1 - 0.012, 0.006], [0.011, cy1, 0.008], [-0.011, cy1, 0.008], [-0.0212, cy1 - 0.012, 0.006]], 2);
  poly.extrudeZ(saddle, cz[1], cz[2], { bevel: 0, bevel1: 0.003, cap0: false });
  const nose = extrudeZ(saddle, cz[0], cz[1], { bevel0: kit.detail ? 0.003 : 0, bevel1: 0, cap1: false });
  nose.warp((x, y, z, out) => {
    const t = (cz[1] - z) / (cz[1] - cz[0]);
    out[0] = x * (1 - 0.1 * t);
    out[1] = y - Math.max(0, y - cy0 - 0.005) * 0.45 * t;
    out[2] = z;
  });
  poly.add(nose);
  for (const z of [0.2, 0.249]) steel.cyl(0.0042, cy0 - DECK + 0.012, { axis: 'y', at: [0, (cy0 + DECK) / 2 - 0.002, z], seg: 6, bevel: 0 });
  coat.block(-0.0175, DECK - 0.011, 0.188, 0.0175, DECK + 0.003, 0.261, { bevel: 0.002 });
  steel.lathe([[0.0165, 0.0085], [0.0265, 0.0085], [0.0275, 0.007]], { axis: 'x', at: [0, DECK - 0.004, 0.2245], seg: 12, flat: true, cap0: false });
  // Butt plate: two guide rods and a thumb wheel between the frame and the pad carrier.
  for (const y of [0.031, -0.045]) steel.cyl(0.0038, 0.03, { at: [0, y, zr + 0.011], seg: 6, bevel: 0 });
  coat.block(-0.0165, -0.071, zr + 0.0195, 0.0165, 0.063, zr + 0.0236, { bevel: 0.0014 });
  const py0 = -0.075;
  const py1 = 0.067;
  const zp = zr + 0.0228;
  poly.extrudeX(kit.round([[zp, py1 - 0.001], [Z_BUTT - 0.0015, py1 - 0.006, 0.006], [Z_BUTT, (py0 + py1) / 2, 0.09], [Z_BUTT - 0.0015, py0 + 0.006, 0.007], [zp, py0 + 0.001]]), -0.018, 0.018, { bevel: 0.0034 });
  // Monopod under the toe: a threaded leg, its hand wheel and a foot.
  const zm = zr - 0.022;
  steel.cyl(0.0058, 0.03, { axis: 'y', at: [0, -0.077, zm], seg: 8, bevel: 0 });
  poly.cyl(0.009, 0.006, { axis: 'y', at: [0, -0.094, zm], seg: 12, bevel: 0.0015 });
  if (!kit.detail) return;
  steel.cyl(0.0028, 0.03, { at: [0, -0.007, zr + 0.011], seg: 6, fine: true });
  steel.lathe([[zr + 0.006, 0.011], [zr + 0.013, 0.011]], { at: [0, -0.007, 0], seg: 14, flat: true, fine: true });
  steel.lathe([[-0.0745, 0.0115], [-0.068, 0.0115]], { axis: 'y', at: [0, 0, zm], seg: 14, flat: true, fine: true });
  for (let k = 0; k < 11; k++) poly.box(0.03, 0.0024, 0.0016, { at: [0, py0 + 0.012 + k * 0.0118, Z_BUTT - 0.0004], bevel: 0, fine: true });
  button(steel, { at: [0.021, 0.03, 0.0625], r: 0.0046, h: 0.0016, seg: 10 });
  for (const z of [0.2, 0.249]) button(steel, { at: [0.0175, DECK - 0.004, z], r: 0.0025, h: 0.0007 });
  steel.cyl(0.0056, 0.002, { axis: 'x', at: [-0.0156, 0.02, zr - 0.008], seg: 6, bore: 0.0033, bevel: 0.0005, fine: true });
}

/** Bipod on an adapter under the front of the fore-end, both legs folded forward under the barrel. */
function bipod(kit, coat, bottom, dark) {
  const alloy = kit.pen('alloy');
  const steel = kit.pen('gunmetal');
  const poly = kit.pen(dark);
  const zb = Z_FORE + 0.04; // centre of the adapter
  coat.box(0.03, 0.0075, 0.062, { at: [0, bottom - 0.003, zb], bevel: 0.0018 });
  const yc = bottom - 0.0068;
  alloy.box(0.036, 0.011, 0.044, { at: [0, yc - 0.0042, zb - 0.002], bevel: 0.002 });
  alloy.box(0.064, 0.0115, 0.017, { at: [0, yc - 0.0125, zb - 0.017], bevel: 0.0022 });
  steel.lathe([[-0.018, 0.0072], [-0.026, 0.0072], [-0.027, 0.0058]], { axis: 'x', at: [0, yc - 0.0042, zb + 0.008], seg: 10, flat: true, cap0: false, fine: true });
  for (const s of [-1, 1]) {
    const at = [s * 0.0275, yc - 0.0135, zb - 0.0215];
    const rot = [0.034, -s * 0.022, 0];
    if (!kit.detail) {
      alloy.lathe([[0.004, 0.0074], [-0.135, 0.0074], [-0.2, 0.0054], [-0.223, 0.0094]], { at, rot, seg: 10 });
      continue;
    }
    steel.cyl(0.006, 0.0125, { axis: 'x', at, seg: 6, bevel: 0 });
    alloy.lathe([[0.004, 0.0074], [-0.118, 0.0074], [-0.12, 0.0086], [-0.133, 0.0086], [-0.135, 0.0072]], { at, rot, seg: 8 });
    steel.lathe([[-0.133, 0.0054], [-0.199, 0.0054]], { at, rot, seg: 8, cap0: false, cap1: false });
    poly.lathe([[-0.196, 0.0072], [-0.2, 0.0094], [-0.218, 0.0094], [-0.223, 0.0066]], { at, rot, seg: 8 });
    for (let k = 0; k < 3; k++) steel.lathe([[-0.148 - k * 0.015, 0.0062], [-0.1515 - k * 0.015, 0.0062]], { at, rot, seg: 6, fine: true });
  }
}

/** Flip-up lens caps on the scope `s`, both standing open. */
function lensCaps(kit, s, objective, dark) {
  const pen = kit.pen(dark);
  const cap = (z, r, dir, tilt, seg, lip) => {
    const R = r + 0.0024;
    pen.cyl(R, 0.014, { at: [0, s.axisY, z - dir * 0.0052], seg, bore: r * 0.94, bevel: 0, fine: true });
    // (At a distance the collar is not drawn: the lid then stands on the bell itself, on a plain hinge block.)
    const hy = s.axisY + (kit.detail ? R + 0.0012 : r - 0.005);
    const hz = z + dir * 0.0022;
    if (!kit.detail) pen.box(0.018, 0.012, 0.008, { at: [0, hy + 0.002, hz] });
    pen.cyl(0.0027, 0.018, { axis: 'x', at: [0, hy, hz], seg: 6, bevel: 0, fine: true });
    const a = dir * tilt;
    const c = [0, hy + Math.cos(a) * (R + 0.0006), hz + Math.sin(a) * (R + 0.0006)];
    pen.cyl(R, 0.003, { at: c, rot: [a, 0, 0], seg, bevel: 0.0009 });
    // The inside of the lid: the lip that seats in the bell, and a thumb tab on its free edge.
    if (lip) pen.cyl(R - 0.0032, 0.0022, { at: [0, c[1] - dir * Math.sin(a) * 0.0022, c[2] + dir * Math.cos(a) * 0.0022], rot: [a, 0, 0], seg, bore: R - 0.0058, bevel: 0, fine: true });
    pen.box(0.011, 0.006, 0.003, { at: [0, c[1] + Math.cos(a) * (R + 0.0015), c[2] + Math.sin(a) * (R + 0.0015)], rot: [a, 0, 0], bevel: 0.001, fine: true });
  };
  // The eyepiece cap is the nearest round thing to the shooter's eye: it gets the most segments.
  cap(s.frontZ, objective, -1, 0.5, 18, false);
  cap(s.rearZ, 0.0215, 1, 0.24, kit.detail ? 22 : 18, true);
}

/**
 * The bolt: a fluted body behind the locking head, a dark shroud with the
 * cocking piece, and a swept handle with a grooved knob.
 * @returns {number[]} the centre of the knob (the grab point), weapon space
 */
function boltParts(kit, bolt) {
  const bright = bolt.pen('steel_worn');
  const dark = bolt.pen('gunmetal');
  const at = [0, BORE, 0];
  const r = 0.0105;
  const zHead = PORT.z1 + 0.0005;
  const zShroud = Z_TANG + 0.017;
  if (kit.detail) {
    bright.lathe([[zHead, 0.0088], [zHead + 0.003, r], [zHead + 0.013, r]], { at, seg: 14 });
    bright.add(extrudeZ(flutedSection(r, 5, 0.0013, 0.5), zHead + 0.013, Z_TANG - 0.012, { bevel: 0, smooth: 0.5, cap0: false, cap1: false }), { at });
    bright.lathe([[Z_TANG - 0.012, r], [zShroud + 0.002, r]], { at, seg: 14, cap1: false });
  } else {
    bright.lathe([[zHead, r], [zShroud + 0.002, r]], { at, seg: 12 });
  }
  dark.lathe(kit.detail ? [[zShroud, 0.0116], [zShroud + 0.0015, 0.0131], [zShroud + 0.02, 0.0131], [zShroud + 0.028, 0.0114], [zShroud + 0.03, 0.0114], [zShroud + 0.03, 0.0046], [zShroud + 0.034, 0.0042]] : [[zShroud, 0.0131], [zShroud + 0.02, 0.0131], [zShroud + 0.03, 0.0114]], { at, seg: 16 });
  // Handle: root lug behind the bridge, an arm swept down and back, a grooved knob.
  const root = [r, BORE, Z_TANG + 0.0085];
  const droop = 0.6;
  const sweep = 0.3;
  const rot = [0, -sweep, -droop];
  dark.cyl(0.0064, 0.013, { axis: 'x', at: [root[0] + 0.004, root[1], root[2]], seg: 10 });
  dark.lathe([[0.004, 0.0052], [0.046, 0.0039]], { axis: 'x', at: root, rot, seg: 8, cap0: false, cap1: false });
  dark.lathe(
    kit.detail ? [[0.044, 0.0052], [0.047, 0.0088], [0.054, 0.0102], [0.0605, 0.0102], [0.0625, 0.0091], [0.0645, 0.0102], [0.076, 0.0098], [0.079, 0.0074]] : [[0.046, 0.0088], [0.054, 0.0102], [0.078, 0.0096]],
    { axis: 'x', at: root, rot, seg: 12 },
  );
  const len = 0.062;
  return [root[0] + Math.cos(droop) * Math.cos(sweep) * len, root[1] - Math.sin(droop) * Math.cos(sweep) * len, root[2] + Math.sin(sweep) * len];
}

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'longbow',
  kind: 'weapon',
  build(kit) {
    // LOD 1 draws with two finishes: the coat for the chassis, black alloy for the rest.
    kit.lodFinishes.body = 'paint';
    kit.lodFinishes.bodyOpts = COAT;
    const coat = kit.pen('paint', COAT);
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');
    const dark = kit.detail ? 'polymer' : 'alloy';

    action(kit);
    kit.anchor('ejection', [A, (PORT.y0 + PORT.y1) / 2, (PORT.z0 + PORT.z1) / 2]);
    chassis(kit, coat);
    trigger(kit, { at: [0, 0.017, -0.075], len: 0.024, flat: true, width: 0.0064, finish: 'gunmetal' });
    pistolGrip(kit, { height: 0.102, depth: 0.046, width: 0.032, rake: 0.2, texture: 'panel', finish: dark });

    // ── Barrel and brake.
    barrel(kit);
    brake(kit);
    kit.anchor('muzzle', [0, BORE, Z_MUZZLE]);

    // ── Fore-end: a lock ring on the receiver ring, then a vented octagonal tube.
    const ringBot = FORE.y - FORE.h / 2 - 0.0025;
    coat.extrudeZ(kit.round(octagon(FORE.w / 2 + 0.002, ringBot, TOP, 0.015, 0.0012), 2), Z_RING - 0.015, Z_RING + 0.003, { bevel: 0.0014 });
    if (kit.detail) for (const z of [Z_RING - 0.002, Z_RING - 0.0105]) button(steel, { at: [FORE.w / 2 + 0.002, BORE - 0.012, z], r: 0.0028, h: 0.0007, mirrorX: true });
    const hg = handguard(kit, {
      z0: Z_RING - 0.014, z1: Z_FORE, ...FORE, finish: 'paint', finishOpts: COAT,
      slots: { pitch: 0.05, len: 0.034, wid: 0.0085, margin: 0.018 }, vents: { round: true, wid: 0.009, pitch: 0.05, margin: 0.018 },
    });
    kit.anchor('gripL', [0, hg.bottom - 0.004, -0.39]);
    kit.anchor('gripR', [0, 0, 0]);
    bipod(kit, coat, hg.bottom, dark);

    // ── Top rail (slotted over the action and at the nose) and the telescopic sight.
    const railTop = TOP + RAIL_HEIGHT;
    picatinny(kit, { z0: Z_TANG - 0.002, z1: Z_FORE + 0.004, y: TOP - 0.0002, finish: 'alloy', gaps: [[-0.262, Z_FORE + 0.092]] });
    const objective = 0.03;
    const scope = scope8x(kit, { z: -0.115, y: railTop, len: 0.36, height: 0.038, objective, tube: 0.017, finish: 'alloy' });
    lensCaps(kit, scope, objective, dark);
    // A flat rear element over the eyepiece: it is what the shooter looks at from the hip.
    if (kit.detail) kit.pen('glass_lens').cyl(0.0187, 0.0008, { at: [0, scope.axisY, scope.rearZ - 0.0021], seg: 20, bevel: 0, fine: true });
    if (kit.detail) alloy.box(0.0052, 0.009, 0.0075, { at: [0.0085, scope.axisY + 0.0245, scope.rearZ - 0.043], rot: [0, 0, -0.34], bevel: 0.0014, fine: true });
    sightAnchor(kit, scope, 0.09);

    stock(kit, coat, dark);

    // ── Magazine: five rounds in a steel box.
    const magTop = [-0.1655, 0.042];
    const mag = kit.part('mag', { at: [0, magTop[1], magTop[0]], grab: [0, 0, 0], drop: [0, -1, 0] });
    const m = magazine(mag, { top: magTop, len: 0.086, depth: 0.1005, width: 0.027, finish: 'steel', panel: { from: 0.56, to: 0.9, depth: 0.74, proud: 0.0007 }, floor: { h: 0.011, over: 0.0022 }, round: { r: 0.0074, len: 0.0935, neck: 0.0048, bullet: 0.03 } });
    const hold = m.along(0.8);
    mag.data.grab = [0, hold[1] - magTop[1], hold[0] - magTop[0]];

    // ── Bolt: lift 60 degrees, then draw back just short of the cheek piece.
    const boltAt = [0, BORE, 0];
    const bolt = kit.part('bolt', { at: boltAt, grab: boltAt, lift: 1.05, travel: 0.1 });
    const knob = boltParts(kit, bolt);
    bolt.data.grab = [knob[0] - boltAt[0], knob[1] - boltAt[1], knob[2] - boltAt[2]];
  },
};
