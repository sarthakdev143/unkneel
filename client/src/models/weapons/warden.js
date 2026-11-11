// Warden-H battle rifle (7.62 mm, 1.02 m): a tall monolithic alloy upper whose
// side walls run on past the receiver as the fore-end, cut with raked windows
// over a heavy barrel and a short-stroke piston, and whose top rail bridges
// the gas block. A polymer lower with a deep well for a straight twenty-round
// steel magazine, a side-folding stock with a cheek riser, a three-port
// muzzle brake and a 3x prism optic over low folded back-up sights. The
// charging handle rides with the bolt on the left.

import {
  barrel, gasBlock, gasTube, muzzleBrake, picatinny, RAIL_HEIGHT, pins, screw, button, lever, pad, deflector,
  pistolGrip, triggerGuard, trigger, extrudeWithWell, magazine, scope3x, sightAnchor, boltCarrier, chargingHandle,
  rectPts, circlePts, clipPoly,
} from './parts.js';

const BORE = 0.064;
const TOP = 0.094; // rail base line: the flat top of the upper, receiver to nose
const SPLIT = 0.04; // where the upper sits on the lower
const FLOOR = 0.031; // underside of the fore-end
const Z_REAR = 0.055;
const Z_TRUNNION = -0.25; // front of the solid receiver = rear of the hollow fore-end
const Z_SIDE = -0.458; // where the fore-end's side walls stop (top of the raked edge)
const Z_NOSE = -0.5; // front of the rail bridge over the gas block
const Z_BARREL = -0.662; // shoulder behind the muzzle brake
const Z_BUTT = 0.3;
const W_UPPER = 0.052;
const W_LOWER = 0.044;
const SKIN = 0.0032; // wall thickness of the upper
const COMB = 0.088; // top line of the stock

const UPPER = [
  [Z_REAR, SPLIT, 0.002], [Z_REAR, TOP - 0.012, 0.004], [Z_REAR - 0.014, TOP, 0.004], [Z_NOSE, TOP, 0.002],
  [Z_NOSE, TOP - 0.015, 0.003], [Z_SIDE, TOP - 0.015, 0.004], [Z_SIDE + 0.018, FLOOR, 0.005],
  [-0.211, FLOOR, 0.004], [-0.2045, SPLIT, 0.002],
];
const PORT = { z0: -0.124, z1: -0.204, y0: BORE - 0.008, y1: BORE + 0.012, r: 0.003 };
const SLOT = { z0: -0.11, z1: -0.216, y0: BORE + 0.0105, y1: BORE + 0.019, r: 0.0036 };

/**
 * The monolithic upper: two skins around a solid receiver block (hollow where
 * the bolt runs) and an open fore-end, so the port, the charging slot and the
 * fore-end windows all open onto real depth.
 * @param {import('./parts.js').Kit} kit
 */
function upper(kit) {
  const alloy = kit.pen('alloy');
  const hw = W_UPPER / 2;
  const outline = kit.round(UPPER);
  // Fore-end: three raked windows at barrel height, a row of vents over the piston.
  const cuts = [];
  for (let k = 0; k < 3; k++) {
    const zc = -0.294 - k * 0.057;
    cuts.push(kit.round([[zc + 0.0265, BORE - 0.0105, 0.003], [zc - 0.0195, BORE - 0.0105, 0.003], [zc - 0.0265, BORE + 0.007, 0.003], [zc + 0.0195, BORE + 0.007, 0.003]], 2));
  }
  if (kit.lod > 0) {
    // The windows stay, cut straight through: they are what the rifle is recognised by.
    alloy.extrudeX(outline, -hw, hw, { holes: cuts });
    return;
  }
  const rect = (c) => kit.round(rectPts(Math.min(c.z0, c.z1), c.y0, Math.max(c.z0, c.z1), c.y1, c.r), 2);
  for (let k = 0; k < 6; k++) cuts.push(circlePts(-0.274 - k * 0.0285, BORE + 0.0195, 0.0036, 8));
  // Machined reliefs behind the action.
  const pocketL = rect({ z0: 0.034, z1: -0.094, y0: BORE - 0.004, y1: BORE + 0.015, r: 0.003 });
  const pocketR = rect({ z0: 0.034, z1: -0.086, y0: BORE - 0.004, y1: BORE + 0.015, r: 0.003 });
  const xi = hw - SKIN;
  const bevel = 0.0014;
  alloy.extrudeX(outline, -hw, -xi, { holes: [pocketL, rect(SLOT), ...cuts], bevel0: bevel, bevel1: 0, bevel: 0 });
  alloy.extrudeX(outline, xi, hw, { holes: [pocketR, rect(PORT), ...cuts], bevel0: 0, bevel1: bevel, bevel: 0 });
  // Between the skins: the receiver block with the bolt's cavity, the nose
  // bridge, and the roof and floor of the fore-end.
  const cavity = kit.round(rectPts(-0.226, BORE - 0.0125, -0.098, BORE + 0.0215, 0.002), 2);
  const inner = { bevel: 0, cap0: false, cap1: false };
  alloy.extrudeX(clipPoly(outline, Z_TRUNNION, 0, 1, 0), -xi, xi, { holes: [cavity], bevel: 0 });
  alloy.extrudeX(clipPoly(outline, Z_SIDE, 0, -1, 0), -xi, xi, inner);
  const span = clipPoly(clipPoly(outline, Z_TRUNNION, 0, -1, 0), Z_SIDE, 0, 1, 0);
  alloy.extrudeX(clipPoly(span, 0, TOP - 0.0035, 0, 1), -xi, xi, inner);
  alloy.extrudeX(clipPoly(span, 0, FLOOR + 0.0035, 0, -1), -xi, xi, inner);
  // A stiffening rib between the windows and the vents, trunnion bolts, port fence.
  const steel = kit.hardware();
  alloy.box(0.0016, 0.003, 0.196, { at: [hw + 0.0002, BORE + 0.0127, -0.352], bevel: 0.0007, mirrorX: true, fine: true });
  alloy.box(0.0016, 0.0035, 0.118, { at: [hw + 0.0002, SPLIT + 0.0045, -0.06], bevel: 0.0007, mirrorX: true, fine: true });
  for (const y of [BORE - 0.018, BORE + 0.0215]) screw(steel, { at: [hw, y, -0.238], r: 0.003, mirrorX: true });
  screw(steel, { at: [hw, FLOOR + 0.0075, -0.226], r: 0.0026, mirrorX: true });
  alloy.box(0.0016, 0.0035, 0.086, { at: [hw + 0.0002, PORT.y1 + 0.0035, -0.164], bevel: 0.0007, fine: true });
}

/** The folding stock: hinge block, a deep polymer spine over a slim braced frame, a cheek riser and a ribbed butt pad. */
function stock(kit) {
  const alloy = kit.pen('alloy');
  const poly = kit.pen('polymer');
  const steel = kit.hardware();
  const zr = Z_BUTT - 0.012;
  alloy.block(-0.021, SPLIT - 0.008, Z_REAR - 0.001, 0.021, TOP - 0.013, Z_REAR + 0.021, { bevel: 0.0028 });
  steel.cyl(0.0052, 0.052, { axis: 'y', at: [0.0186, 0.0565, Z_REAR + 0.0125], seg: 10, bevel: 0.001 });
  // Spine: the wrist behind the hinge stepping up into the comb.
  const spine = [
    [0.074, COMB - 0.008, 0.003], [0.116, COMB - 0.008, 0.005], [0.126, COMB, 0.005], [zr, COMB, 0.005],
    [zr, 0.045, 0.004], [0.152, 0.045, 0.008], [0.122, 0.035, 0.012], [0.074, 0.034, 0.004],
  ];
  poly.extrudeX(kit.round(spine), -0.018, 0.018, { bevel: 0.0045 });
  // Frame: a strut from the wrist down to the toe and the post that carries the butt, slimmer than the spine.
  const frame = [[0.086, 0.05], [zr - 0.001, 0.05], [zr - 0.001, -0.046, 0.007], [zr - 0.031, -0.046, 0.012], [0.106, 0.03, 0.01], [0.086, 0.036, 0.003]];
  const window = [[0.146, 0.0445], [zr - 0.019, 0.0445], [zr - 0.019, -0.021, 0.006], [zr - 0.036, -0.021, 0.006], [0.146, 0.0326, 0.004]];
  poly.extrudeX(kit.round(frame), -0.0125, 0.0125, { holes: [kit.round(window, 2)], bevel: 0.0026, holeBevel: 0.0018 });
  // Cheek riser: a saddle over the comb, held by two screws a side.
  poly.extrudeZ(kit.round([[-0.0206, 0.07, 0.002], [-0.0206, 0.0895, 0.006], [-0.012, 0.0985, 0.008], [0.012, 0.0985, 0.008], [0.0206, 0.0895, 0.006], [0.0206, 0.07, 0.002]], 2), 0.142, 0.262, { bevel: 0.0035 });
  // Butt: an alloy spacer and a ribbed pad.
  const y0 = -0.05;
  const y1 = COMB + 0.004;
  alloy.block(-0.0168, y0 + 0.005, zr - 0.003, 0.0168, y1 - 0.005, zr + 0.0012, { bevel: 0.0012 });
  const pad = kit.round([[zr, y1 - 0.001], [Z_BUTT - 0.0015, y1 - 0.006, 0.006], [Z_BUTT, (y0 + y1) / 2, 0.09], [Z_BUTT - 0.0015, y0 + 0.006, 0.007], [zr, y0 + 0.001]]);
  poly.extrudeX(pad, -0.018, 0.018, { bevel: 0.0034 });
  if (!kit.detail) return;
  for (let k = 0; k < 11; k++) poly.box(0.03, 0.0024, 0.0016, { at: [0, y0 + 0.012 + k * 0.0118, Z_BUTT - 0.0004], bevel: 0, fine: true });
  for (const z of [0.162, 0.242]) button(steel, { at: [0.0206, 0.0785, z], r: 0.0034, h: 0.001, mirrorX: true });
  // Hinge latch, sling sockets, grip flutes on the wrist.
  button(steel, { at: [-0.021, 0.058, Z_REAR + 0.011], r: 0.0046, h: -0.0016, seg: 10 });
  steel.cyl(0.0056, 0.002, { axis: 'x', at: [0.0186, 0.068, 0.1], seg: 6, bore: 0.0033, bevel: 0.0005, mirrorX: true, fine: true });
  for (let k = 0; k < 3; k++) poly.box(0.0376, 0.0026, 0.024, { at: [0, 0.0445 + k * 0.0075, 0.098], bevel: 0.0008, fine: true });
}

/**
 * A low folding back-up sight, stowed flat: it stands 9 mm over the lugs,
 * half the height of the library's, so the front one stays well below the
 * chevron in the 3x picture and the rear one tucks under the eyepiece.
 * @param {import('./parts.js').Kit} kit
 * @param {{z: number, y: number, facing: number, len: number, front?: boolean}} o `y` = top of the rail lugs, `facing` = the way the leaf lies (+1 toward the stock)
 */
function lowSight(kit, o) {
  const alloy = kit.pen('alloy');
  const { z, y } = o;
  const f = o.facing;
  alloy.box(0.026, 0.0085, 0.02, { at: [0, y + 0.0022, z], bevel: 0.0012 });
  const tip = z + f * (o.len + 0.005);
  alloy.extrudeX(kit.round([[z + f * 0.005, y + 0.0046], [tip, y + 0.0046, 0.002], [tip, y + 0.008, 0.002], [z + f * 0.005, y + 0.0088, 0.002]]), -0.0082, 0.0082, { bevel: 0.0008 });
  alloy.cyl(0.0041, 0.022, { axis: 'x', at: [0, y + 0.0054, z + f * 0.003], seg: 8 });
  if (!kit.detail) return;
  const steel = kit.hardware();
  // Stowed in the leaf: the post between its ears (front) or the aperture disc (rear).
  if (o.front) {
    alloy.box(0.0018, 0.0014, 0.011, { at: [0, y + 0.0086, tip - f * 0.011], bevel: 0.0004, fine: true });
    alloy.box(0.0016, 0.0016, 0.014, { at: [0.0066, y + 0.0086, tip - f * 0.011], bevel: 0.0005, mirrorX: true, fine: true });
  } else {
    alloy.cyl(0.004, 0.0013, { axis: 'y', at: [0, y + 0.0086, tip - f * 0.008], seg: 10, bore: 0.0017, bevel: 0.0003, fine: true });
  }
  button(steel, { at: [-0.013, y + 0.0018, z], r: 0.0036, h: -0.0026 });
  screw(steel, { at: [0.013, y + 0.0018, z], r: 0.0022, h: 0.0006 });
}

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'warden',
  kind: 'weapon',
  build(kit) {
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');
    const poly = kit.pen('polymer');
    const hu = W_UPPER / 2;
    const hl = W_LOWER / 2;

    upper(kit);
    deflector(kit, { x: hu, y: BORE + 0.002, z: PORT.z0 + 0.019, len: 0.016, out: 0.0065, finish: 'alloy' });
    kit.anchor('ejection', [hu, (PORT.y0 + PORT.y1) / 2, (PORT.z0 + PORT.z1) / 2]);

    // ── Lower: trigger housing and a deep magazine well, in polymer.
    const lean = 0.06;
    const magTop = [-0.155, 0.033];
    const mouthY = -0.0125;
    const lower = [
      [Z_REAR, SPLIT + 0.001], [-0.2035, SPLIT + 0.001], [-0.2045, 0.012, 0.003], [-0.2005, -0.014, 0.005], [-0.1135, -0.011, 0.005],
      [-0.111, 0.014, 0.003], [-0.047, 0.014, 0.002], [-0.04, 0.006, 0.004], [0.006, 0.004, 0.004], [0.032, 0.014, 0.01], [Z_REAR, 0.024, 0.004],
    ];
    const well = { mouth: [magTop[0] - (magTop[1] - mouthY) * Math.sin(lean), mouthY], dir: [Math.sin(lean), Math.cos(lean)], size: 0.077, depth: 0.05, wall: 0.006 };
    extrudeWithWell(poly, kit.round(lower), -hl, hl, { bevel: 0.0018, ...well });
    // Flared mouth of the well and the grip ribs on its front.
    poly.extrudeX(kit.round([[-0.2055, 0.002, 0.002], [-0.2015, -0.0155, 0.004], [-0.1125, -0.0125, 0.004], [-0.1105, 0.002, 0.002]]), hl - 0.001, hl + 0.002, { bevel: 0, bevel1: 0.0015, cap0: false, mirrorX: true, fine: true });
    if (kit.detail) for (let k = 0; k < 6; k++) poly.box(W_LOWER * 0.7, 0.0022, 0.002, { at: [0, 0.004 + k * 0.0056, -0.2046 + k * 0.0002], bevel: 0, fine: true });
    triggerGuard(kit, { z0: -0.046, z1: -0.111, y: 0.014, drop: 0.032, width: 0.015 });
    trigger(kit, { at: [0, 0.018, -0.075], len: 0.025, finish: 'gunmetal' });
    pistolGrip(kit, { height: 0.106, depth: 0.047, width: 0.033, rake: 0.27, texture: 'both' });

    // Controls: ambidextrous selector, magazine release, bolt catch, cross pins.
    pins(kit, [[0.036, 0.032, 0.0036], [-0.192, 0.031, 0.0036], [-0.068, 0.03, 0.0022], [-0.046, 0.034, 0.0022]], { x: hl, finish: 'gunmetal' });
    lever(kit, { at: [-hl, 0.03, -0.012], side: -1, angle: 0.1, len: 0.02, finish: 'gunmetal' });
    lever(kit, { at: [hl, 0.03, -0.012], side: 1, angle: 0.1, len: 0.02, finish: 'gunmetal' });
    pad(kit, { at: [hl, 0.027, -0.1], side: 1, w: 0.01, h: 0.009, finish: 'gunmetal' });
    pad(kit, { at: [-hl, 0.027, -0.1], side: -1, w: 0.01, h: 0.009, finish: 'gunmetal' });
    pad(kit, { at: [-hl, 0.033, -0.128], side: -1, w: 0.008, h: 0.014, ribs: 4, finish: 'gunmetal' });

    // ── Barrel, piston system and the gas regulator under the nose of the rail.
    barrel(kit, { y: BORE, profile: [[-0.212, 0.0135], [-0.262, 0.0135], [-0.268, 0.0112], [-0.44, 0.0106], [-0.492, 0.0106], [-0.496, 0.0102], [-0.64, 0.0097], [-0.644, 0.0086], [Z_BARREL, 0.0086]], bore: 0.0038, capBreech: true, seg: 18 });
    steel.lathe([[Z_TRUNNION - 0.002, 0.0188], [Z_TRUNNION - 0.016, 0.0188]], { at: [0, BORE, 0], seg: 12, flat: true, fine: true });
    gasBlock(kit, { y: BORE, z: -0.474, r: 0.0106, len: 0.032, tube: 0.0048 });
    gasTube(kit, { y: BORE + 0.0195, z0: -0.46, z1: Z_TRUNNION + 0.004, r: 0.0052, finish: 'gunmetal' });
    steel.lathe([[Z_NOSE + 0.002, 0.0064], [Z_NOSE - 0.011, 0.0064], [Z_NOSE - 0.0125, 0.005]], { at: [0, BORE + 0.0205, 0], seg: 10, flat: true, cap0: false, fine: true });
    steel.box(0.004, 0.0105, 0.004, { at: [0.0045, BORE + 0.0262, Z_NOSE - 0.0065], rot: [0, 0, -0.5], bevel: 0.0008, fine: true });
    const brake = muzzleBrake(kit, { y: BORE, z: Z_BARREL + 0.004, len: 0.057, w: 0.025, h: 0.0235, ports: 3, bore: 0.0045 });
    kit.anchor('muzzle', [0, BORE, brake.muzzleZ]);

    // ── Under the fore-end: a ribbed polymer hand guard, then a short accessory rail.
    poly.extrudeZ(kit.round([[-hu - 0.0012, 0.0445, 0.002], [-hu - 0.0012, FLOOR - 0.0025, 0.008], [hu + 0.0012, FLOOR - 0.0025, 0.008], [hu + 0.0012, 0.0445, 0.002]]), -0.345, -0.214, { bevel: 0.002 });
    if (kit.detail) for (let k = 0; k < 9; k++) poly.box(W_UPPER * 0.66, 0.002, 0.0055, { at: [0, FLOOR - 0.0028, -0.228 - k * 0.013], bevel: 0.0008, fine: true });
    picatinny(kit, { z0: -0.352, z1: -0.438, y: FLOOR + 0.0002, roll: Math.PI, finish: 'alloy' });
    kit.anchor('gripL', [0, FLOOR - 0.007, -0.285]);
    kit.anchor('gripR', [0, 0, 0]);

    // ── Top rail, the 3x optic and low back-up sights folded at both ends of it.
    const railTop = TOP + RAIL_HEIGHT;
    const zScope = -0.055;
    const zFront = Z_NOSE + 0.02;
    const zRear = Z_REAR - 0.031;
    picatinny(kit, { z0: Z_REAR - 0.016, z1: Z_NOSE + 0.002, y: TOP - 0.0002, finish: 'alloy', gaps: [[zScope - 0.039, zScope + 0.047], [zFront - 0.012, zFront + 0.012], [zRear - 0.012, zRear + 0.012]] });
    lowSight(kit, { z: zFront, y: railTop, facing: 1, len: 0.034, front: true });
    lowSight(kit, { z: zRear, y: railTop, facing: -1, len: 0.024 });
    const optic = scope3x(kit, { z: zScope, y: railTop, finish: 'alloy' });
    sightAnchor(kit, optic, 0.07);
    // At a distance the hollow tube needs something dark where the glass is.
    if (!kit.detail) for (const [z, r] of [[optic.frontZ + 0.004, 0.0188], [optic.rearZ - 0.004, 0.0172]]) alloy.cyl(r, 0.003, { at: [0, optic.axisY, z], seg: 16 });

    stock(kit);

    // ── Magazine: twenty rounds in a straight ribbed steel box.
    const mag = kit.part('mag', { at: [0, magTop[1], magTop[0]], grab: [0, 0, 0], drop: [0, -Math.cos(lean), -Math.sin(lean)] });
    const m = magazine(mag, { top: magTop, len: 0.142, depth: 0.0745, width: 0.0262, lean, curve: 0.05, straight: 0.45, finish: 'steel', panel: { from: 0.38, to: 0.9, depth: 0.6, proud: 0.0007 }, ribs: [0.93], floor: { h: 0.012, over: 0.003 }, round: { r: 0.006, len: 0.0712, neck: 0.0043, bullet: 0.021 } });
    const hold = m.along(0.74);
    mag.data.grab = [0, hold[1] - magTop[1], hold[0] - magTop[0]];

    // ── Bolt carrier with a paddle charging handle on the left.
    const boltAt = [0, BORE, -0.16];
    const bolt = kit.part('bolt', { at: boltAt, grab: boltAt, travel: 0.09 });
    boltCarrier(bolt, { y: BORE, z0: -0.214, z1: -0.1, r: 0.0105 });
    const knob = chargingHandle(bolt, { at: [0, BORE + 0.0148, -0.207], side: -1, reach: hu + 0.021, style: 'paddle', size: 0.0058 });
    bolt.data.grab = [knob[0] - boltAt[0], knob[1] - boltAt[1], knob[2] - boltAt[2]];
  },
};
