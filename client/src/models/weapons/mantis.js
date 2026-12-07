// Mantis .45 machine pistol (0.26 m): a squat, wide-framed automatic pistol
// built to hold a long burst. A heavy polymer frame with a deep grip and a
// pronounced rake, a wide flat-topped alloy slide that cycles over a short
// thick barrel, a heavy compensator at the muzzle, tall iron sights and a fat
// steel magazine up the grip.

import { barrel, lever, pad, button, pistolGrip, triggerGuard, trigger, magazine, pistolSights, roundPoly } from './parts.js';

const BORE = 0.0275; // bore axis above the grip web
const W = 0.033; // slide width
const HW = W / 2;
const Y_TOP = BORE + 0.0135; // top of the slide
const Y_RAIL = BORE - 0.0135; // slide / frame parting line
const FY = Y_RAIL - 0.0004; // top of the frame
const Z_REAR = 0.03; // rear face of the slide
const Z_FRONT = -0.2; // front face of the slide
const Z_MUZZLE = -0.23; // front face of the compensator
const PORT = [-0.032, -0.074]; // ejection port: rear edge, front edge
const RAKE = 0.34; // grip rake
const GRIP_W = 0.0325;

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'mantis',
  kind: 'weapon',
  build(kit) {
    const poly = kit.pen('polymer');
    const steel = kit.pen('gunmetal');
    const bright = kit.pen('steel_worn');
    const seg = kit.detail ? 2 : 1;

    // ── Slide: a wide flat-topped block in three lengths. The middle one is
    //    cut open on the right, which is the ejection port; the hood inside it
    //    is the chamber.
    const slide = kit.part('slide', { at: [0, BORE, -0.07], grab: [0, BORE + 0.004, 0.016], travel: 0.048 });
    const sp = slide.pen('alloy');
    const c = 0.0038;
    const full = roundPoly([
      [-HW, Y_RAIL, 0.0006], [HW, Y_RAIL, 0.0006],
      [HW, Y_TOP - c, 0.0011], [HW - c, Y_TOP, 0.0011],
      [-HW + c, Y_TOP, 0.0011], [-HW, Y_TOP - c, 0.0011],
    ], seg);
    const ported = roundPoly([
      [-HW, Y_RAIL, 0.0006], [HW, Y_RAIL, 0.0006],
      [HW, BORE - 0.0062, 0.0008], [-0.0038, BORE - 0.0062, 0.0008],
      [-0.0038, BORE + 0.0072, 0.0008], [HW, BORE + 0.0072, 0.0008],
      [HW, Y_TOP - c, 0.0011], [HW - c, Y_TOP, 0.0011],
      [-HW + c, Y_TOP, 0.0011], [-HW, Y_TOP - c, 0.0011],
    ], seg);
    sp.extrudeZ(full, PORT[0], Z_REAR, { bevel: 0, bevel0: 0, bevel1: 0.0012 });
    sp.extrudeZ(ported, PORT[1], PORT[0], { bevel: 0, cap0: false, cap1: false });
    sp.extrudeZ(full, Z_FRONT, PORT[1], { bevel: 0, bevel0: 0.0012, bevel1: 0 });
    if (kit.detail) {
      // Cocking serrations: raised lands at the rear and the front, raked back.
      for (let k = 0; k < 7; k++) sp.box(W + 0.0006, 0.0165, 0.0015, { at: [0, BORE + 0.0008, Z_REAR - 0.0075 - k * 0.0033], rot: [-0.22, 0, 0], bevel: 0.0004, fine: true });
      for (let k = 0; k < 5; k++) sp.box(W + 0.0006, 0.0165, 0.0015, { at: [0, BORE + 0.0008, Z_FRONT + 0.0165 - k * 0.0033], rot: [-0.22, 0, 0], bevel: 0.0004, fine: true });
      // The extractor riding in the port, and the striker plate at the rear.
      sp.box(0.0018, 0.0044, 0.03, { at: [HW + 0.0002, BORE + 0.0012, PORT[0] + 0.017], bevel: 0.0005, fine: true });
      sp.box(W * 0.5, 0.017, 0.0012, { at: [0, BORE + 0.002, Z_REAR + 0.0002], bevel: 0.0005, fine: true });
    }
    const sights = pistolSights(slide, { y: Y_TOP, zFront: Z_FRONT + 0.014, zRear: Z_REAR - 0.011, width: 0.026 });
    kit.anchor('sight', [0, sights.axisY, sights.rearZ + 0.085]);

    // ── Barrel and compensator: a short thick barrel in a heavy nut, the
    //    shroud bored from the front so the bore reads as a hole.
    barrel(kit, { y: BORE, profile: [[0.01, 0.0082], [-0.206, 0.0082]], bore: 0.0058, finish: 'gunmetal', capBreech: true });
    barrel(kit, { y: BORE, profile: [[-0.1995, 0.0092], [-0.204, 0.0124], [Z_MUZZLE, 0.0124]], bore: 0.0072, finish: 'gunmetal', capBreech: true });
    if (kit.detail) {
      // Four cut ribs around the compensator.
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
        steel.box(0.0032, 0.0026, 0.017, { at: [0.0118 * Math.cos(a), BORE + 0.0118 * Math.sin(a), -0.217], rot: [0, 0, a], bevel: 0.0006, fine: true });
      }
    }
    // The bright chamber hood filling the ejection port.
    bright.block(-0.0105, BORE - 0.0058, PORT[1] + 0.0012, 0.0105, BORE + 0.0068, PORT[0] - 0.0012, { bevel: 0.0012 });
    kit.anchor('muzzle', [0, BORE, Z_MUZZLE]);
    kit.anchor('ejection', [HW, BORE + 0.0005, (PORT[0] + PORT[1]) / 2]);

    // ── Frame: a wide polymer chassis, a long dust cover and a shallow
    //    trigger housing the guard hangs from.
    const frame = [
      [0.0265, FY, 0.002], [-0.17, FY, 0.002], [-0.17, FY - 0.017, 0.005],
      [-0.1295, FY - 0.0225, 0.007], [-0.1205, FY - 0.012, 0.004], [-0.0455, FY - 0.012, 0.004],
      [-0.0415, FY - 0.026, 0.006], [-0.0105, FY - 0.03, 0.006], [0.0035, FY - 0.012, 0.008],
      [0.0245, 0.0085, 0.006], [0.0265, FY - 0.0035, 0.002],
    ];
    poly.extrudeX(kit.round(frame), -0.0158, 0.0158, { bevel: 0.0018 });
    pistolGrip(kit, {
      at: [0, 0], height: 0.1, depth: 0.056, width: GRIP_W, rake: RAKE, up: 0.005,
      beavertail: 0.003, texture: 'both', backstrap: true, bevel: 0.005,
      well: { size: 0.034, depth: 0.094, offset: 0.0015 },
    });
    triggerGuard(kit, { z0: -0.048, z1: -0.116, y: FY - 0.012, drop: 0.034, thick: 0.0042, width: 0.0145, r: 0.0088 });
    trigger(kit, { at: [0, FY - 0.006, -0.072], len: 0.019, sweep: 0.0055, width: 0.007, finish: 'gunmetal' });

    // Controls on the left flank, under the slide: slide lock, safety and the
    // magazine release over the guard; takedown pins through the dust cover.
    lever(kit, { at: [-0.0158, FY - 0.006, -0.008], side: -1, angle: Math.PI - 0.12, len: 0.019, w: 0.0046, r: 0.0036, finish: 'gunmetal' });
    lever(kit, { at: [-0.0158, FY - 0.006, -0.024], side: -1, angle: 0.12, len: 0.016, w: 0.0042, r: 0.0032, finish: 'gunmetal' });
    pad(kit, { at: [-0.0158, FY - 0.006, -0.043], side: -1, w: 0.0085, h: 0.0075, ribs: 3, proud: 0.002, finish: 'gunmetal' });
    if (kit.detail) {
      button(steel, { at: [-0.0158, FY - 0.009, -0.128], r: 0.0028, h: -0.0005 });
      button(steel, { at: [0.0158, FY - 0.009, -0.128], r: 0.0028, h: 0.0005 });
      button(steel, { at: [0.0158, FY - 0.0075, -0.034], r: 0.0018, h: 0.0004 });
      button(steel, { at: [0.0158, FY - 0.0075, -0.018], r: 0.0018, h: 0.0004 });
    }
    kit.anchor('gripR', [0, 0, 0]);
    kit.anchor('gripL', [0, FY - 0.034, -0.113]);

    // ── Magazine: a fat steel body up the grip, a floor pad and the next
    //    round at the feed lips.
    const magTop = [-0.026, FY - 0.007];
    const mag = kit.part('mag', { at: [0, magTop[1], magTop[0]], grab: [0, 0, 0], drop: [0, -Math.cos(RAKE), Math.sin(RAKE)] });
    const m = magazine(mag, {
      top: magTop, len: 0.106, depth: 0.032, width: 0.0245, lean: -RAKE, finish: 'steel',
      panel: { from: 0.3, to: 0.95, depth: 0.8, proud: 0.0008 },
      floor: { h: 0.0105, over: 0.005, overX: 0.004 },
      round: { r: 0.005, len: 0.026, bullet: 0.01 },
    });
    const hold = m.along(0.97);
    mag.data.grab = [0, hold[1] - magTop[1], hold[0] - magTop[0]];
  },
};
