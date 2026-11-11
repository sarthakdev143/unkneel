// P9 service pistol (9 mm, 0.2 m): a striker-fired, polymer-framed duty
// pistol. Flat-topped steel slide with front and rear serrations and an open
// ejection port over a bright barrel hood, three-dot sights, an accessory
// rail under the dust cover and a fifteen-round steel magazine.

import { barrel, picatinny, button, lever, pad, pistolGrip, triggerGuard, trigger, magazine, pistolSights, roundPoly } from './parts.js';

const BORE = 0.0235;
const Z_REAR = 0.027; // rear face of the slide
const Z_FRONT = -0.171; // front face of the slide
const Z_MUZZLE = -0.173;
const W = 0.0265; // slide width
const Y_TOP = BORE + 0.0125;
const Y_RAIL = BORE - 0.011; // slide / frame parting line
const PORT = [-0.031, -0.066]; // ejection port, rear and front
const RAKE = 0.3;

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'p9',
  kind: 'weapon',
  build(kit) {
    const poly = kit.pen('polymer');
    const steel = kit.pen('gunmetal');
    const hw = W / 2;
    const seg = kit.detail ? 2 : 1;

    // ── Slide: three lengths of one cross-section; the middle one is cut open
    //    on top and on the right, which is the ejection port.
    const slide = kit.part('slide', { at: [0, BORE, -0.07], grab: [0, BORE + 0.003, 0.011], travel: 0.045 });
    const sp = slide.pen('alloy');
    const c = 0.0034;
    const full = roundPoly([[-hw, Y_RAIL, 0.0006], [hw, Y_RAIL, 0.0006], [hw, Y_TOP - c, 0.0011], [hw - c, Y_TOP, 0.0011], [-hw + c, Y_TOP, 0.0011], [-hw, Y_TOP - c, 0.0011]], seg);
    const open = roundPoly([[-hw, Y_RAIL, 0.0006], [hw, Y_RAIL, 0.0006], [hw, BORE - 0.0035, 0.0008], [-0.0042, BORE - 0.0035], [-0.0042, Y_TOP, 0.0008], [-hw + c, Y_TOP, 0.0011], [-hw, Y_TOP - c, 0.0011]], seg);
    sp.extrudeZ(full, PORT[0], Z_REAR, { bevel: 0, bevel0: 0, bevel1: 0.0011 });
    sp.extrudeZ(open, PORT[1], PORT[0], { bevel: 0, cap0: false, cap1: false });
    sp.extrudeZ(full, Z_FRONT, PORT[1], { bevel: 0, bevel0: 0.0011, bevel1: 0 });
    if (kit.detail) {
      // Cocking serrations (raised lands between the cuts), rear and front, raked forward.
      for (let k = 0; k < 9; k++) sp.box(W + 0.0007, 0.0155, 0.0015, { at: [0, BORE + 0.0005, Z_REAR - 0.006 - k * 0.0031], rot: [-0.2, 0, 0], bevel: 0.0004, fine: true });
      for (let k = 0; k < 5; k++) sp.box(W + 0.0007, 0.0155, 0.0015, { at: [0, BORE + 0.0005, Z_FRONT + 0.012 + k * 0.0031], rot: [-0.2, 0, 0], bevel: 0.0004, fine: true });
      // Sighting rib along the top, striker plate and extractor.
      sp.box(0.0075, 0.0007, 0.118, { at: [0, Y_TOP + 0.0002, -0.076], bevel: 0.0003, fine: true });
      sp.box(W * 0.58, 0.0165, 0.0012, { at: [0, BORE + 0.0015, Z_REAR + 0.0003], bevel: 0.0005, fine: true });
      sp.box(0.0014, 0.0034, 0.024, { at: [hw + 0.0002, BORE + 0.0035, PORT[0] + 0.013], bevel: 0.0005, fine: true });
      button(sp, { axis: 'z', at: [0, BORE - 0.001, Z_REAR + 0.0009], r: 0.0024, h: 0.0005, seg: 12 });
    }
    const sights = pistolSights(slide, { y: Y_TOP, zFront: Z_FRONT + 0.011, zRear: Z_REAR - 0.009, width: 0.021 });
    kit.anchor('sight', [0, sights.axisY, sights.rearZ + 0.09]);

    // ── Barrel: bright chamber hood in the port, crowned muzzle, guide rod under it.
    const bright = kit.pen('steel_worn');
    barrel(kit, { y: BORE, profile: [[PORT[0] + 0.004, 0.0069], [Z_MUZZLE, 0.0069]], bore: 0.0045, finish: 'steel_worn', capBreech: true });
    bright.block(-0.0076, BORE - 0.003, PORT[1] - 0.0015, 0.0076, Y_TOP - 0.0007, PORT[0] + 0.0015, { bevel: 0.001 });
    // Recoil spring guide rod under the barrel: its tip shows at the muzzle, its length when the slide is back.
    bright.lathe([[-0.03, 0.0036], [Z_FRONT + 0.004, 0.0036], [Z_FRONT + 0.004, 0.0042], [Z_FRONT - 0.0008, 0.0042]], { at: [0, BORE - 0.0118, 0], seg: 10, cap0: false });
    kit.anchor('muzzle', [0, BORE, Z_MUZZLE]);
    kit.anchor('ejection', [hw, BORE + 0.006, (PORT[0] + PORT[1]) / 2]);

    // ── Frame: dust cover with a rail, trigger housing, beavertail.
    const fy = Y_RAIL - 0.0004;
    const frame = [[Z_REAR - 0.004, fy, 0.001], [Z_FRONT + 0.004, fy, 0.001], [Z_FRONT + 0.004, fy - 0.012, 0.003], [-0.1, fy - 0.0135, 0.002], [-0.094, fy - 0.019, 0.003], [-0.046, fy - 0.019, 0.002], [-0.03, fy - 0.03], [-0.006, -0.014], [0.0045, -0.001, 0.005], [0.0225, 0.0075, 0.0035], [Z_REAR - 0.0035, fy - 0.002, 0.0015]];
    poly.extrudeX(kit.round(frame), -hw + 0.0006, hw - 0.0006, { bevel: 0.0016 });
    picatinny(kit, { z0: -0.103, z1: Z_FRONT + 0.01, y: fy - 0.0128, roll: Math.PI, scale: 0.78, finish: 'polymer' });
    triggerGuard(kit, { z0: -0.045, z1: -0.097, y: fy - 0.0185, drop: 0.029, thick: 0.0038, width: 0.0125, r: 0.007 });
    trigger(kit, { at: [0, fy - 0.017, -0.066], len: 0.0215, sweep: 0.0052, width: 0.0064, finish: 'polymer' });
    pistolGrip(kit, { at: [0, 0], height: 0.094, depth: 0.05, width: 0.0295, rake: RAKE, up: 0.004, beavertail: 0.002, texture: 'both', backstrap: true, bevel: 0.0046, well: { size: 0.0325, depth: 0.088, offset: 0.0012 } });

    // Controls: slide stop and take-down lever on the left, magazine catch behind the guard.
    lever(kit, { at: [-hw + 0.0006, fy - 0.005, -0.03], side: -1, angle: Math.PI - 0.08, len: 0.02, w: 0.0044, r: 0.0034, finish: 'gunmetal' });
    pad(kit, { at: [-hw + 0.0006, fy - 0.0075, -0.086], side: -1, w: 0.011, h: 0.0042, ribs: 4, finish: 'gunmetal' });
    pad(kit, { at: [hw - 0.0006, fy - 0.0075, -0.086], side: 1, w: 0.011, h: 0.0042, ribs: 4, finish: 'gunmetal' });
    pad(kit, { at: [-hw + 0.0006, fy - 0.0215, -0.04], side: -1, w: 0.0075, h: 0.0075, ribs: 3, proud: 0.002, finish: 'gunmetal' });
    if (kit.detail) for (const z of [-0.012, -0.052]) button(steel, { at: [hw - 0.0006, fy - 0.0105, z], r: 0.0016, h: 0.0004, mirrorX: true });
    kit.anchor('gripR', [0, 0, 0]);
    kit.anchor('gripL', [0, fy - 0.034, -0.099]);

    // ── Magazine: steel body up the grip, polymer base pad.
    const magTop = [-0.0225, fy - 0.006];
    const magLen = 0.1;
    const mag = kit.part('mag', { at: [0, magTop[1], magTop[0]], grab: [0, 0, 0], drop: [0, -Math.cos(RAKE), Math.sin(RAKE)] });
    const m = magazine(mag, { top: magTop, len: magLen, depth: 0.031, width: 0.0212, lean: -RAKE, finish: 'steel', panel: false, floor: { h: 0.0105, over: 0.0088, overX: 0.0046, finish: 'polymer' }, round: { r: 0.0049, len: 0.0295, bullet: 0.011 } });
    const hold = m.along(0.97);
    mag.data.grab = [0, hold[1] - magTop[1], hold[0] - magTop[0]];
  },
};
