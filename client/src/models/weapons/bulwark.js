// Bulwark light machine gun (7.62 mm, belt-fed, 1.10 m): a long riveted
// receiver under a hinged feed cover that carries the top rail and a
// holographic sight, a belt climbing the left side from a 75-round can hung
// under the receiver (the `mag` part: the belt leaves with it), a heavy
// fluted quick-change barrel with its carry handle laid over to the left, a
// gas cylinder under the barrel inside a vented polymer handguard, a bipod
// folded forward under the muzzle and a solid fixed stock with a hand hook.
// The cocking handle rides with the bolt on the left; brass leaves on the right.

import {
  extrudeX, ribbonPts, slotPts, rectPts, flashHider, picatinny, RAIL_HEIGHT, receiver, button, screw, lever, pad, portCover, deflector, slingLoop,
  pistolGrip, triggerGuard, trigger, frontSight, holoSight, sightAnchor, chargingHandle,
} from './parts.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const BORE = 0.05;
const GAS = BORE - 0.031; // axis of the gas cylinder
const BOT = 0.004; // underside of the receiver
const TRAY = 0.068; // top of the receiver body
const TT = TRAY + 0.0045; // top of the feed tray = underside of the cover
const COVER = 0.097; // flat top of the feed cover = rail base line
const W = 0.056;
const Z_REAR = 0.046;
const Z_FRONT = -0.34; // trunnion face
const Z_GUARD = -0.53; // front of the handguard
const Z_BLOCK = -0.612; // centre of the gas block
const Z_HIDER = -0.752; // rear face of the flash hider
const Z_BUTT = 0.297;
const Z_FEED = -0.292; // centre of the belt along the barrel
const FEED = { z0: -0.331, z1: -0.2535, h: 0.0165 }; // feed way through the cover
const PORT = { z0: -0.188, z1: -0.262, y0: BORE - 0.013, y1: BORE + 0.007, r: 0.003 }; // ejection, right
const SLOT = { z0: -0.04, z1: -0.162, y0: BORE - 0.007, y1: BORE + 0.001, r: 0.0035 }; // cocking slot, left
const BOX = { x0: -0.0645, x1: 0.0215, y0: -0.11, y1: BOT - 0.006, z0: -0.326, z1: -0.178 };
const CAN = { tint: 0x42473a, wear: 0.3, roughness: 0.66 }; // olive drab paint of the ammunition can
const R_CASE = 0.0059;
const R_FLUTE = 0.0165; // heavy section of the barrel, over the lands
const L_ROUND = 0.071;
const PITCH = 0.0143; // belt pitch
const FOLD = 70 * DEG; // carry handle: laid over to the left
const BELT = { x: -W / 2 - 0.0245, y0: BOX.y1 + 0.006, r: 0.0185, top: TT + R_CASE + 0.0004, end: -W / 2 + 0.0045 };

/**
 * The belt's centre line in the cross-section of the gun: up the left wall
 * from the box, over the lip of the feed tray and into the feed way.
 * @param {number} s metres along the belt from the mouth of the box
 * @returns {number[]} `[x, y, heading]`
 */
function beltAt(s) {
  const yc = BELT.top - BELT.r;
  const rise = yc - BELT.y0;
  if (s < rise) return [BELT.x, BELT.y0 + s, Math.PI / 2];
  const f = (s - rise) / BELT.r;
  if (f < Math.PI / 2) return [BELT.x + BELT.r - Math.cos(f) * BELT.r, yc + Math.sin(f) * BELT.r, Math.PI / 2 - f];
  return [BELT.x + BELT.r + (s - rise) - (Math.PI / 2) * BELT.r, BELT.top, 0];
}
const BELT_LENGTH = BELT.top - BELT.r - BELT.y0 + (Math.PI / 2) * BELT.r + BELT.end - BELT.x - BELT.r;

/** One 7.62 mm round lying along the barrel, bullet forward; its base is round enough to be looked at end on. */
function round762(pen, at, seg) {
  const h = L_ROUND / 2;
  pen.lathe([[h, R_CASE * 0.84], [h - 0.0014, R_CASE], [-h + 0.0325, R_CASE * 0.97], [-h + 0.0245, 0.0043], [-h + 0.02, 0.0043], [-h + 0.009, 0.0033], [-h, 0]], { at, seg, smooth: 1.2, fine: true });
}

/** Cross-section of the fluted barrel: `n` lands of radius `R` with round-bottomed flutes between them. */
function flutedPts(R, r, n) {
  const pts = [];
  const step = TAU / n;
  for (let k = 0; k < n; k++) {
    const a = k * step;
    for (const d of [-0.3, 0, 0.3]) pts.push([Math.cos(a + d * step) * R, BORE + Math.sin(a + d * step) * R]);
    for (const d of [0.43, 0.57]) pts.push([Math.cos(a + d * step) * r, BORE + Math.sin(a + d * step) * r]);
  }
  return pts;
}

/** Pan-head rivets on both walls. `list` = `[z, y]` per rivet. */
function rivets(pen, list, x, r = 0.0026) {
  for (const p of list) pen.lathe([[-0.0006, r], [0.0009, r * 0.6]], { axis: 'x', at: [x, p[1], p[0]], seg: 6, cap0: false, mirrorX: true, fine: true });
}

/** Receiver, trigger housing, grip and the hardware on the walls. */
function action(kit) {
  const alloy = kit.pen('alloy');
  const steel = kit.pen('gunmetal');
  const poly = kit.pen('polymer');
  const hw = W / 2;
  // Pressed panels: a long one under the action, a short one behind it.
  const low = [[-0.276, 0.0105, 0.003], [-0.064, 0.0105, 0.003], [-0.064, 0.0315, 0.003], [-0.276, 0.0315, 0.003]];
  const rear = [[-0.03, 0.017, 0.003], [0.024, 0.017, 0.003], [0.036, 0.029, 0.003], [0.036, 0.059, 0.003], [-0.03, 0.059, 0.003]];
  receiver(kit, {
    profile: [[Z_REAR, BOT + 0.014, 0.004], [Z_REAR, TRAY, 0.005], [Z_FRONT, TRAY, 0.002], [Z_FRONT, BOT + 0.005, 0.004], [Z_FRONT + 0.014, BOT, 0.004], [Z_REAR - 0.02, BOT, 0.008]],
    width: W,
    bevel: 0.0018,
    port: PORT,
    slot: SLOT,
    pocketsL: [low, rear],
    pocketsR: [low, rear],
  });
  kit.anchor('ejection', [hw, (PORT.y0 + PORT.y1) / 2, (PORT.z0 + PORT.z1) / 2]);
  kit.anchor('gripR', [0, 0, 0]);
  // Back plate between the receiver and the stock.
  alloy.extrudeZ(kit.round(rectPts(-hw + 0.003, BOT + 0.011, hw - 0.003, TRAY - 0.0015, 0.007), 2), Z_REAR - 0.001, Z_REAR + 0.0055, { bevel: 0.0014 });
  // Rear sight base behind the cover, sloping down to the stock.
  alloy.extrudeX(kit.round([[-0.0565, TRAY - 0.001], [-0.0565, 0.085, 0.002], [-0.03, 0.085, 0.003], [-0.012, 0.0765, 0.006], [0.034, 0.0725, 0.004], [0.038, TRAY - 0.001]]), -0.022, 0.022, { bevel: 0.002 });
  if (kit.detail) {
    // Trunnion doubler plates with their rivets, wall rivets, a fence along the cocking slot.
    alloy.extrudeX(kit.round(rectPts(Z_FRONT + 0.002, BOT + 0.005, -0.284, TRAY - 0.003, 0.003), 1), hw - 0.0005, hw + 0.0014, { bevel: 0, bevel1: 0.0009, cap0: false, mirrorX: true, fine: true });
    rivets(steel, [[-0.328, 0.059], [-0.328, 0.016], [-0.295, 0.059], [-0.295, 0.016]], hw + 0.0012, 0.003);
    rivets(steel, [[-0.046, 0.0635], [0.006, 0.0635], [-0.046, 0.0095], [-0.236, 0.0635]], hw);
    alloy.box(0.0016, 0.003, 0.134, { at: [-hw - 0.0003, SLOT.y1 + 0.0045, -0.1], bevel: 0.0007, fine: true });
    // Rear sight: ears, the leaf folded forward between them, windage drums.
    alloy.extrudeX(kit.round([[-0.055, 0.084], [-0.055, 0.0945, 0.003], [-0.041, 0.0945, 0.004], [-0.029, 0.084]], 2), 0.0152, 0.0188, { bevel: 0.0008, mirrorX: true, fine: true });
    alloy.box(0.021, 0.0032, 0.021, { at: [0, 0.0866, -0.0435], bevel: 0.001, fine: true });
    alloy.cyl(0.0044, 0.0018, { axis: 'y', at: [0, 0.0888, -0.038], seg: 10, bore: 0.0016, bevel: 0.0005, fine: true });
    alloy.lathe([[0.0215, 0.006], [0.0268, 0.006], [0.0276, 0.005]], { axis: 'x', at: [0, 0.078, -0.0445], seg: 10, flat: true, cap0: false, mirrorX: true, fine: true });
  }
  portCover(kit, { x: hw, y: PORT.y0 - 0.0015, z0: PORT.z0 - 0.002, z1: PORT.z1 + 0.002 });
  deflector(kit, { x: hw, y: (PORT.y0 + PORT.y1) / 2 + 0.002, z: PORT.z0 + 0.018, len: 0.015, out: 0.0065, h: 0.016 });
  // Barrel latch on the right of the trunnion, sling loop at the back plate.
  lever(kit, { at: [hw + 0.0012, 0.031, Z_FRONT + 0.029], side: 1, angle: 0.9, len: 0.021, w: 0.006, finish: 'gunmetal' });
  slingLoop(kit, { at: [-hw - 0.0015, 0.045, Z_REAR - 0.012], w: 0.024, h: 0.012, wire: 0.0028, plane: 'x', finish: 'gunmetal' });

  // Trigger housing, guard, trigger and grip.
  poly.extrudeX(kit.round([[0.03, BOT + 0.001], [-0.13, BOT + 0.001], [-0.1305, -0.0055, 0.003], [-0.04, -0.0055, 0.003], [0, -0.001, 0.004], [0.03, 0.001, 0.002]]), -0.0175, 0.0175, { bevel: 0.0018 });
  triggerGuard(kit, { z0: -0.042, z1: -0.12, y: -0.0055, drop: 0.037, width: 0.017, thick: 0.0046, r: 0.013 });
  trigger(kit, { at: [0, -0.002, -0.078], len: 0.026, finish: 'gunmetal' });
  pistolGrip(kit, { height: 0.106, depth: 0.047, width: 0.033, rake: 0.28, texture: 'both' });
  if (kit.detail) {
    // Cross-bolt safety, housing pins.
    button(steel, { at: [0.0175, -0.0005, -0.026], r: 0.0038, h: 0.002, seg: 10, mirrorX: true });
    rivets(steel, [[-0.118, 0.0005]], 0.0175, 0.0024);
  }
}

/** Feed tray, the hinged cover over it, the top rail and the sight. */
function feed(kit) {
  const alloy = kit.pen('alloy');
  const steel = kit.pen('gunmetal');
  const hw = W / 2;
  const cw = hw + 0.001;
  // Tray: a thin shelf proud of the receiver, running out to a belt ramp on the left.
  steel.extrudeZ(rectPts(-hw - 0.0014, TRAY - 0.0006, hw + 0.0014, TT), FEED.z1, -0.059, { bevel: 0.0006, cap0: false, fine: true });
  const ramp = [[hw + 0.0065, TRAY - 0.0006], [hw + 0.0065, TT, 0.001], [-hw - 0.009, TT, 0.0015], [-hw - 0.0165, TT - 0.005, 0.005], [-hw - 0.0165, TRAY - 0.008, 0.001], [-hw - 0.0145, TRAY - 0.008, 0.001], [-hw - 0.0125, TRAY - 0.0006, 0.003]];
  steel.extrudeZ(kit.round(ramp, 2), Z_FRONT + 0.003, FEED.z1, { bevel: 0.0008 });
  // Cover: one pressing bridging the feed way, hinged at the front, latched at the rear. It is a
  // model-only part (CONTRACT 9.6, not in WeaponDef.parts) turning on the hinge pin: the first-person
  // reload lifts it by `open` radians, rear edge up. It carries its rail and the sight, all in one
  // finish (plus the sight's glass) so the moving cover costs one draw call; LOD 1 merges it.
  const cover = kit.part('cover', { at: [0, TT + 0.0052, -0.3508], grab: [0, COVER + 0.002, -0.065], open: 1.05 });
  const lid = cover.pen('alloy');
  const side = [
    [-0.058, TT], [-0.058, COVER - 0.007, 0.003], [-0.072, COVER, 0.005], [-0.32, COVER, 0.006], [-0.343, COVER - 0.013, 0.006], [-0.35, TT + 0.011, 0.003], [-0.35, TT],
    [FEED.z0, TT], [FEED.z0, TT + FEED.h, 0.002], [FEED.z1, TT + FEED.h, 0.002], [FEED.z1, TT],
  ];
  lid.extrudeX(kit.round(side), -cw, cw, { bevel: 0.003 });
  // Feed pawl housing seen through the feed way, hinge pin (both stay on the receiver).
  steel.block(-0.0175, TT, FEED.z0 + 0.001, 0.0175, TT + FEED.h + 0.001, FEED.z1 - 0.001, { bevel: 0.001 });
  steel.cyl(0.0046, W + 0.007, { axis: 'x', at: [0, TT + 0.0052, -0.3508], seg: 10, bevel: 0.0008 });
  const zHolo = -0.108;
  picatinny(cover, { z0: -0.064, z1: -0.25, y: COVER - 0.0002, gaps: [[zHolo - 0.032, zHolo + 0.04]] });
  sightAnchor(kit, holoSight(cover, { z: zHolo, y: COVER - 0.0002 + RAIL_HEIGHT, oneFinish: true }), 0.085);
  // The rear latch pads, in the cover's own finish.
  pad(cover, { at: [cw, TT + 0.0095, -0.071], side: 1, w: 0.015, h: 0.009, ribs: 4, finish: 'alloy' });
  pad(cover, { at: [-cw, TT + 0.0095, -0.071], side: -1, w: 0.015, h: 0.009, ribs: 4, finish: 'alloy' });
  if (kit.detail) {
    // Pressed stiffeners along the skirts, the pawl hump over the feed way (on the cover), hinge lugs (on the receiver).
    lid.extrudeX(slotPts(-0.165, TT + 0.0088, 0.13, 0.0075, 1), cw - 0.0005, cw + 0.0013, { bevel: 0, bevel1: 0.0008, cap0: false, mirrorX: true, fine: true });
    lid.extrudeX(kit.round([[-0.258, COVER - 0.001], [-0.266, COVER + 0.0042, 0.003], [-0.316, COVER + 0.0042, 0.004], [-0.326, COVER - 0.001]], 2), -0.016, 0.016, { bevel: 0.0022, fine: true });
    alloy.box(0.006, 0.012, 0.012, { at: [hw - 0.004, TT + 0.0045, -0.3465], bevel: 0.0014, mirrorX: true, fine: true });
    lid.box(0.0044, 0.0024, 0.166, { at: [0.0205, COVER + 0.0004, -0.162], bevel: 0.001, mirrorX: true, fine: true });
    rivets(lid, [[-0.24, COVER - 0.0125]], cw, 0.0022);
  }
}

/** The fixed stock: a solid moulding with a hand hook under it, a cheek rest, a framed butt pad and a folded shoulder rest. */
function stock(kit) {
  const alloy = kit.pen('alloy');
  const poly = kit.pen('polymer');
  const steel = kit.pen('gunmetal');
  const zs = Z_REAR + 0.002;
  const zPad = Z_BUTT - 0.016;
  const comb = 0.0705;
  const toe = -0.052;
  const ws = 0.043;
  const body = [[zs, TRAY - 0.003], [zPad, comb, 0.003], [zPad, toe, 0.004], [zPad - 0.034, toe, 0.014], [0.2, -0.012, 0.03], [0.108, 0.003, 0.04], [zs, 0.013]];
  const slot = kit.round([[0.236, 0.006, 0.004], [0.264, 0.006, 0.004], [0.264, -0.03, 0.004], [0.252, -0.03, 0.004]], 2);
  poly.extrudeX(kit.round(body, 4), -ws / 2, ws / 2, { holes: [slot], bevel: ws * 0.17, holeBevel: 0.0016 });
  poly.extrudeX(kit.round([[zPad + 0.002, comb + 0.001], [Z_BUTT, comb - 0.006, 0.005], [Z_BUTT + 0.001, (comb + toe) / 2, 0.08], [Z_BUTT, toe + 0.006, 0.006], [zPad + 0.002, toe - 0.001]]), -ws * 0.49, ws * 0.49, { bevel: 0.0035 });
  alloy.extrudeX(rectPts(zPad - 0.0005, toe - 0.0008, zPad + 0.0028, comb + 0.0008), -ws * 0.5, ws * 0.5, { bevel: 0.0008 });
  // Cheek rest.
  poly.extrudeZ(kit.round([[-0.0185, comb - 0.005, 0.003], [0.0185, comb - 0.005, 0.003], [0.0145, comb + 0.011, 0.007], [-0.0145, comb + 0.011, 0.007]], 2), 0.092, 0.212, { bevel: 0.004 });
  if (!kit.detail) return;
  for (let k = 0; k < 9; k++) poly.box(ws * 0.8, 0.0034, 0.0024, { at: [0, toe + 0.012 + k * ((comb - toe - 0.024) / 8), Z_BUTT + 0.0006], bevel: 0, fine: true });
  // Side panels, their screws, and the shoulder rest folded down on the comb.
  poly.extrudeX(kit.round([[0.07, 0.056, 0.004], [0.226, 0.056, 0.004], [0.226, -0.004, 0.006], [0.2, -0.004, 0.01], [0.112, 0.012, 0.012], [0.07, 0.022, 0.004]], 2), -ws / 2 - 0.0009, ws / 2 + 0.0009, { bevel: 0.0008, fine: true });
  screw(steel, { at: [ws / 2 + 0.0009, 0.04, 0.088], r: 0.003, mirrorX: true });
  alloy.box(0.03, 0.0026, 0.05, { at: [0, comb + 0.0021, zPad - 0.03], bevel: 0.001, fine: true });
  steel.cyl(0.0032, 0.036, { axis: 'x', at: [0, comb + 0.0028, zPad - 0.003], seg: 8, bevel: 0.0006, fine: true });
}

/** Heavy quick-change barrel, gas system, front sight, flash hider. */
function barrelGroup(kit) {
  const steel = kit.pen('gunmetal');
  const at = [0, BORE, 0];
  // Locking collar at the trunnion, chamber swell, fluted mid section, plain front.
  steel.lathe([[Z_FRONT + 0.002, 0.0218], [Z_FRONT - 0.024, 0.0218], [Z_FRONT - 0.026, 0.02]], { at, seg: 12, flat: true, cap0: false });
  steel.lathe([[Z_FRONT - 0.02, 0.018], [-0.388, 0.018], [-0.392, R_FLUTE]], { at, seg: 16, cap0: false, cap1: false });
  if (kit.detail) steel.extrudeZ(flutedPts(R_FLUTE, R_FLUTE - 0.0034, 8), Z_BLOCK + 0.018, -0.392, { bevel: 0, cap0: false, cap1: false, smooth: 0.6 });
  else steel.lathe([[-0.392, R_FLUTE], [Z_BLOCK + 0.018, R_FLUTE]], { at, seg: 16, cap0: false, cap1: false });
  steel.lathe([[Z_BLOCK - 0.018, 0.0138], [-0.72, 0.013], [Z_HIDER + 0.006, 0.0126], [Z_HIDER + 0.004, 0.0108], [Z_HIDER - 0.004, 0.0108]], { at, seg: 16, cap0: false, cap1: false });
  const hider = flashHider(kit, { y: BORE, z: Z_HIDER, len: 0.051, r: 0.0146, bore: 0.0048, style: 'birdcage' });
  kit.anchor('muzzle', [0, BORE, hider.muzzleZ]);
  // Gas block: one forging round the barrel and the cylinder, regulator in front.
  const block = [
    [-0.012, GAS - 0.0125, 0.006], [0.012, GAS - 0.0125, 0.006], [0.0128, GAS + 0.011, 0.003], [0.0195, BORE - 0.007, 0.005], [0.0195, BORE + 0.012, 0.009],
    [0.0095, BORE + 0.0205, 0.006], [-0.0095, BORE + 0.0205, 0.006], [-0.0195, BORE + 0.012, 0.009], [-0.0195, BORE - 0.007, 0.005], [-0.0128, GAS + 0.011, 0.003],
  ];
  steel.extrudeZ(kit.round(block, 1), Z_BLOCK - 0.02, Z_BLOCK + 0.02, { bevel: 0.0016 });
  steel.lathe([[Z_FRONT + 0.004, 0.0088], [Z_BLOCK + 0.018, 0.0088]], { at: [0, GAS, 0], seg: 12, cap0: false, cap1: false });
  steel.lathe([[Z_BLOCK - 0.018, 0.0104], [Z_BLOCK - 0.034, 0.0104], [Z_BLOCK - 0.036, 0.009]], { at: [0, GAS, 0], seg: 10, flat: true, cap0: false });
  steel.lathe([[Z_BLOCK - 0.034, 0.0062], [Z_BLOCK - 0.045, 0.0062], [Z_BLOCK - 0.0465, 0.0048]], { at: [0, GAS, 0], seg: 8, cap0: false, fine: true });
  if (kit.detail) {
    frontSight(kit, { z: Z_BLOCK, y: BORE + 0.0205, h: 0.022 });
    rivets(steel, [[Z_BLOCK + 0.009, BORE + 0.002]], 0.0195, 0.0032);
  } else {
    steel.block(-0.011, BORE + 0.019, Z_BLOCK - 0.009, 0.011, BORE + 0.046, Z_BLOCK + 0.009);
  }
}

/** Carry handle on the barrel: a collar, a forged arm and a ribbed grip, turned about the bore to lie on the left. */
function carryHandle(kit) {
  const steel = kit.pen('gunmetal');
  const rad = 0.047;
  const grip = [-Math.sin(FOLD) * rad, BORE + Math.cos(FOLD) * rad, 0];
  steel.cyl(R_FLUTE + 0.0036, 0.028, { at: [0, BORE, -0.411], seg: 16, bevel: 0.0012 });
  const arm = kit.round([[-0.398, 0.015], [-0.424, 0.015], [-0.4255, 0.033, 0.006], [-0.441, 0.04, 0.004], [-0.441, 0.054, 0.003], [-0.416, 0.054, 0.008], [-0.398, 0.04, 0.008]], 2);
  steel.add(extrudeX(arm, -0.005, 0.005, { bevel: kit.detail ? 0.0016 : 0 }), { rot: [0, 0, FOLD], at: [0, BORE, 0] });
  steel.lathe([[-0.43, 0.0044], [-0.523, 0.0044], [-0.525, 0.0034]], { at: grip, seg: 8, cap0: false });
  const sleeve = [[-0.4445, 0.0076], [-0.4465, 0.0098], [-0.478, 0.0098], [-0.4795, 0.0088], [-0.4825, 0.0088], [-0.484, 0.0098], [-0.5155, 0.0098], [-0.5175, 0.0076]];
  kit.pen('polymer').lathe(kit.detail ? sleeve : [[-0.4445, 0.0098], [-0.5175, 0.0098]], { at: grip, seg: 10 });
}

/** Handguard: a polymer trough round the gas cylinder, open to the barrel, under slotted cheek plates. */
function foreEnd(kit) {
  const poly = kit.pen('polymer');
  const hg = 0.027;
  const wall = 0.004;
  const y0 = GAS - 0.023;
  const yt = BORE - 0.004;
  const zr = Z_FRONT - 0.002;
  kit.anchor('gripL', [0, y0 - 0.004, -0.43]);
  if (!kit.detail) {
    poly.extrudeZ(kit.round([[-hg, yt], [-hg, 0.011, 0.014], [-0.017, y0, 0.012], [0.017, y0, 0.012], [hg, 0.011, 0.014], [hg, yt]]), Z_GUARD, zr);
    return;
  }
  const ys = 0.021; // where the trough ends and the cheek plates begin
  const trough = [
    [-hg, ys], [-hg, 0.011, 0.014], [-0.017, y0, 0.012], [0.017, y0, 0.012], [hg, 0.011, 0.014], [hg, ys],
    [hg - wall, ys], [hg - wall, 0.013, 0.011], [0.0145, y0 + wall, 0.009], [-0.0145, y0 + wall, 0.009], [-hg + wall, 0.013, 0.011], [-hg + wall, ys],
  ];
  poly.extrudeZ(kit.round(trough, 2), Z_GUARD, zr, { bevel: 0.0014 });
  // Cheek plates: the vents look between the barrel and the gas cylinder.
  const yv = (BORE - R_FLUTE + GAS + 0.0088) / 2;
  const vents = [];
  for (let k = 0; k < 6; k++) {
    const z = -0.3685 - k * 0.0268;
    vents.push([[z + 0.0086, yv], [z + 0.006, yv + 0.0026], [z - 0.006, yv + 0.0026], [z - 0.0086, yv], [z - 0.006, yv - 0.0026], [z + 0.006, yv - 0.0026]]);
  }
  const plate = kit.round([[zr, ys], [Z_GUARD, ys], [Z_GUARD, yt - 0.006, 0.006], [Z_GUARD + 0.012, yt, 0.004], [zr, yt]], 2);
  poly.extrudeX(plate, hg - wall, hg + 0.0009, { holes: vents, bevel: 0, bevel1: 0.0009, bevelHoles: false, mirrorX: true });
  // Hand ribs under the belly.
  for (let k = 0; k < 6; k++) poly.box(0.03, 0.0024, 0.0056, { at: [0, y0 - 0.0002, -0.372 - k * 0.0235], bevel: 0, fine: true });
}

/** Bipod folded forward under the barrel: a yoke on the gas cylinder, telescoping legs, skid feet, a keeper band. */
function bipod(kit) {
  const alloy = kit.pen('alloy');
  const steel = kit.pen('gunmetal');
  const zp = -0.556;
  const xl = 0.0205;
  const zl = -0.692; // where the inner leg leaves the outer one
  const zf = -0.754; // end of the leg
  const yoke = [[-0.0152, GAS + 0.007, 0.003], [-0.0152, GAS - 0.008, 0.003], [-0.009, GAS - 0.0135, 0.004], [0.009, GAS - 0.0135, 0.004], [0.0152, GAS - 0.008, 0.003], [0.0152, GAS + 0.007, 0.003], [0.009, GAS + 0.0125, 0.004], [-0.009, GAS + 0.0125, 0.004]];
  alloy.extrudeZ(kit.round(yoke, 1), zp - 0.012, zp + 0.012, { bevel: 0.0014 });
  alloy.block(xl - 0.0052, GAS - 0.009, zp + 0.01, xl + 0.0052, GAS + 0.0062, zl, { bevel: 0.002, mirrorX: true });
  alloy.block(xl - 0.0034, GAS - 0.0065, zl + 0.004, xl + 0.0034, GAS + 0.004, zf, { bevel: 0.0012, mirrorX: true });
  if (!kit.detail) {
    alloy.block(xl - 0.006, GAS - 0.019, zf - 0.012, xl + 0.006, GAS + 0.011, zf - 0.005, { mirrorX: true });
    return;
  }
  alloy.block(xl - 0.0062, GAS - 0.0102, zl - 0.006, xl + 0.0062, GAS + 0.0074, zl + 0.006, { bevel: 0.0016, mirrorX: true, fine: true });
  const foot = [[2, 0.0095, 0.002], [-6.5, 0.0115, 0.003], [-12.5, 0.003, 0.004], [-12.5, -0.014, 0.003], [-6.5, -0.0195, 0.003], [0, -0.0175, 0.002], [-5.8, -0.011, 0.003], [-5.8, -0.0005, 0.003], [2, 0.005, 0.002]];
  alloy.extrudeX(kit.round(foot.map((p) => [zf + p[0] * 0.001, GAS + p[1], p[2]]), 1), xl - 0.007, xl + 0.007, { bevel: 0.0012, mirrorX: true, fine: true });
  // Keeper: a band on the barrel with a bar the legs spring under.
  steel.cyl(0.0146, 0.012, { at: [0, BORE, -0.722], seg: 14, bevel: 0.001, fine: true });
  steel.block(-0.004, GAS + 0.006, -0.727, 0.004, BORE - 0.012, -0.717, { bevel: 0.001, fine: true });
  alloy.block(-xl - 0.005, GAS + 0.0062, -0.7275, xl + 0.005, GAS + 0.0098, -0.7165, { bevel: 0.0012, fine: true });
  // Pivot bolts, a pressed rib down each leg.
  button(steel, { at: [xl + 0.0052, GAS - 0.001, zp + 0.002], r: 0.0044, h: 0.0018, seg: 8, mirrorX: true });
  alloy.box(0.0012, 0.0046, 0.094, { at: [xl + 0.0053, GAS - 0.0014, -0.628], bevel: 0.0006, mirrorX: true, fine: true });
}

/** The `mag` part: the ammunition can on its hanger and the belt that climbs from it into the feed way. */
function ammoBox(kit) {
  const steel = kit.pen('gunmetal');
  const zc = (BOX.z0 + BOX.z1) / 2;
  const xc = (BOX.x0 + BOX.x1) / 2;
  const top = BOX.y1;
  // Hanger under the receiver: the can's tongue slides into it.
  steel.block(-0.028, top + 0.0035, BOX.z0 + 0.006, 0.02, BOT + 0.0006, BOX.z1 - 0.008, { bevel: 0.001 });
  steel.block(-0.028, top - 0.0005, BOX.z1 - 0.014, 0.02, top + 0.0045, BOX.z1 - 0.008, { bevel: 0.001, fine: true });

  const mag = kit.part('mag', { at: [xc, top, zc], grab: [xc, top - (top - BOX.y0) * 0.7, zc], drop: [0, -1, 0] });
  const can = mag.pen('paint', CAN);
  const section = (grow, r, seg) => kit.round(rectPts(BOX.x0 - grow, BOX.y0 - grow, BOX.x1 + grow, top + (grow > 0 ? -0.015 : 0), r), seg);
  can.extrudeZ(section(0, 0.008, 3), BOX.z0, BOX.z1, { bevel: 0.004 });
  // Lid, the chute the belt leaves by, the tongue for the hanger.
  can.extrudeZ(kit.round(rectPts(BOX.x0 - 0.0016, top - 0.013, BOX.x1 + 0.0016, top + 0.0012, 0.004), 2), BOX.z0 - 0.0016, BOX.z1 + 0.0016, { bevel: 0.0014 });
  const mouth = { x0: BELT.x - 0.0105, x1: BELT.x + 0.0105, z0: Z_FEED - 0.04, z1: Z_FEED + 0.04 };
  can.extrudeY(kit.round(rectPts(mouth.x0, mouth.z0, mouth.x1, mouth.z1, 0.004), 2), top - 0.002, top + 0.0085, {
    holes: kit.detail ? [kit.round(rectPts(mouth.x0 + 0.0028, mouth.z0 + 0.0028, mouth.x1 - 0.0028, mouth.z1 - 0.0028, 0.002), 1)] : [],
    bevel: 0.001,
  });
  can.block(-0.0255, top + 0.0008, BOX.z0 + 0.012, 0.0175, top + 0.0036, BOX.z1 - 0.016, { bevel: 0.0008, fine: true });
  if (kit.detail) {
    // Two pressed hoops round the body, a panel in each end, the lid latch.
    for (const z of [zc - 0.04, zc + 0.04]) can.extrudeZ(section(0.0016, 0.0092, 2), z - 0.007, z + 0.007, { bevel: 0.0012, fine: true });
    for (const z of [BOX.z0, BOX.z1]) can.extrudeZ(kit.round(rectPts(BOX.x0 + 0.013, BOX.y0 + 0.013, BOX.x1 - 0.013, top - 0.032, 0.006), 2), z - 0.0012, z + 0.0012, { bevel: 0.001, fine: true });
    can.box(0.022, 0.017, 0.0044, { at: [xc, top - 0.016, BOX.z1 + 0.0036], bevel: 0.0014, fine: true });
    can.box(0.026, 0.005, 0.0064, { at: [xc, top - 0.0265, BOX.z1 + 0.0042], bevel: 0.0012, fine: true });
  }

  // Belt: the last round shown lies in the feed way, the first is still in the chute.
  const n = Math.floor((BELT_LENGTH - 0.004) / PITCH) + 1;
  const first = BELT_LENGTH - (n - 1) * PITCH;
  if (!kit.detail) {
    const line = [];
    for (let k = 0; k <= 6; k++) line.push(beltAt((BELT_LENGTH * k) / 6).slice(0, 2));
    mag.pen('brass').extrudeZ(ribbonPts(line, R_CASE * 1.8), Z_FEED - 0.03, Z_FEED + 0.022);
    return;
  }
  const brass = mag.pen('brass');
  const link = can;
  for (let k = 0; k < n; k++) {
    const [x, y] = beltAt(first + k * PITCH);
    round762(brass, [x, y, Z_FEED], k > 2 ? 10 : 8);
    // Link: a loop round the case, and the tab that hooks the next round.
    link.lathe([[0.004, R_CASE - 0.0005], [0.004, R_CASE + 0.0009], [0.021, R_CASE + 0.0009], [0.021, R_CASE - 0.0005]], { at: [x, y, Z_FEED], seg: 6, cap0: false, cap1: false, fine: true });
    if (k === n - 1) continue;
    const [x1, y1, a] = beltAt(first + (k + 0.5) * PITCH);
    link.box(PITCH, 0.0034, 0.011, { at: [x1, y1, Z_FEED - 0.0075], rot: [0, 0, a], bevel: 0, fine: true });
  }
}

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'bulwark',
  kind: 'weapon',
  build(kit) {
    action(kit);
    feed(kit);
    stock(kit);
    barrelGroup(kit);
    carryHandle(kit);
    foreEnd(kit);
    bipod(kit);
    ammoBox(kit);

    // Bolt carrier seen through the port, with the cocking handle on the left.
    const boltAt = [0, BORE, -0.2];
    const bolt = kit.part('bolt', { at: boltAt, grab: boltAt, travel: 0.085 });
    const carrier = bolt.pen('steel_worn');
    const yc = (PORT.y0 + PORT.y1) / 2;
    carrier.block(-0.0215, yc - 0.0102, -0.268, 0.0215, yc + 0.0102, -0.214, { bevel: 0.0012 });
    carrier.block(-0.0215, yc - 0.0102, -0.2125, 0.0215, yc + 0.0102, -0.09, { bevel: 0.0012 });
    if (kit.detail) carrier.box(0.0024, 0.0048, 0.016, { at: [0.0218, yc + 0.003, -0.252], bevel: 0.0006, fine: true });
    const knob = chargingHandle(bolt, { at: [0, (SLOT.y0 + SLOT.y1) / 2, SLOT.z1 + 0.011], side: -1, reach: W / 2 + 0.021, style: 'knob', size: 0.0072 });
    bolt.data.grab = [knob[0] - boltAt[0], knob[1] - boltAt[1], knob[2] - boltAt[2]];
  },
};
