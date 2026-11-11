// Vesper-9 submachine gun (9 mm, 0.62 m): a square alloy upper over a polymer
// lower whose magazine well sits ahead of the trigger guard, a short slotted
// handguard, a three-prong muzzle, a folding skeleton stock and a
// holographic sight. Blowback: a square bolt with a knob on the left.

import {
  barrel, flashHider, picatinny, handguard, RAIL_HEIGHT, receiver, pins, screw, lever, pad, deflector, slingLoop,
  pistolGrip, triggerGuard, trigger, stockSkeletal, extrudeWithWell, magazine, holoSight, sightAnchor, boltCarrier, chargingHandle,
} from './parts.js';

const BORE = 0.052;
const TOP = 0.076;
const SPLIT = 0.036;
const Z_REAR = 0.045;
const Z_FRONT = -0.19;
const Z_GUARD = -0.3;
const Z_BARREL = -0.326;
const W_UPPER = 0.04;
const W_LOWER = 0.034;

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'vesper',
  kind: 'weapon',
  build(kit) {
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');
    const poly = kit.pen('polymer');
    const hu = W_UPPER / 2;
    const hl = W_LOWER / 2;

    // ── Upper: a plain extrusion, ejection port right, cocking slot left.
    const port = { z0: -0.098, z1: -0.152, y0: BORE - 0.007, y1: BORE + 0.01, r: 0.003 };
    const slot = { z0: -0.058, z1: -0.168, y0: BORE + 0.008, y1: BORE + 0.0155, r: 0.0032 };
    receiver(kit, {
      profile: [[Z_REAR, SPLIT, 0.002], [Z_REAR, TOP - 0.008, 0.003], [Z_REAR - 0.01, TOP, 0.003], [Z_FRONT, TOP, 0.0015], [Z_FRONT, SPLIT - 0.006, 0.003], [-0.15, SPLIT - 0.006, 0.003], [-0.144, SPLIT, 0.002]],
      width: W_UPPER,
      bevel: 0.002,
      port,
      slot,
      pocketsL: [[[-0.04, BORE - 0.01, 0.002], [0.024, BORE - 0.01, 0.002], [0.024, BORE + 0.012, 0.002], [-0.04, BORE + 0.012, 0.002]]],
      pocketsR: [[[-0.078, BORE - 0.01, 0.002], [0.024, BORE - 0.01, 0.002], [0.024, BORE + 0.012, 0.002], [-0.066, BORE + 0.012, 0.002]]],
    });
    deflector(kit, { x: hu, y: BORE + 0.002, z: port.z0 + 0.016, len: 0.014, out: 0.005 });
    if (kit.detail) {
      alloy.box(0.0016, 0.003, 0.118, { at: [-hu - 0.0003, BORE + 0.0045, -0.113], bevel: 0.0007, fine: true });
      for (const z of [-0.178, 0.03]) screw(steel, { at: [hu, SPLIT + 0.006, z], r: 0.0026, mirrorX: true });
      // End cap latch at the rear of the upper.
      alloy.box(W_UPPER * 0.5, 0.012, 0.0022, { at: [0, BORE + 0.004, Z_REAR + 0.0006], bevel: 0.0008, fine: true });
    }
    kit.anchor('ejection', [hu, (port.y0 + port.y1) / 2, (port.z0 + port.z1) / 2]);

    // ── Lower: grip frame and a long magazine well that doubles as a hand stop.
    const lower = [[Z_REAR, SPLIT + 0.001], [-0.144, SPLIT + 0.001], [-0.149, 0.016, 0.003], [-0.146, -0.026, 0.005], [-0.1, -0.024, 0.005], [-0.098, 0.012, 0.003], [-0.047, 0.012, 0.002], [-0.04, 0.005, 0.004], [0.006, 0.003, 0.004], [0.028, 0.012, 0.01], [Z_REAR, 0.02, 0.004]];
    const well = { mouth: [-0.123, -0.025], dir: [-Math.sin(0.085), Math.cos(0.085)], size: 0.0355, depth: 0.06 };
    extrudeWithWell(poly, kit.round(lower), -hl, hl, { bevel: 0.0018, ...well });
    poly.extrudeX(kit.round([[-0.1495, -0.012, 0.002], [-0.147, -0.0275, 0.004], [-0.099, -0.0255, 0.004], [-0.0975, -0.012, 0.002]]), hl - 0.001, hl + 0.0018, { bevel: 0, bevel1: 0.0014, cap0: false, mirrorX: true, fine: true });
    if (kit.detail) for (let k = 0; k < 6; k++) poly.box(W_LOWER * 0.7, 0.0022, 0.002, { at: [0, -0.008 + k * 0.0052, -0.1484], bevel: 0.0007, fine: true });
    triggerGuard(kit, { z0: -0.046, z1: -0.1, y: 0.012, drop: 0.03, width: 0.013 });
    trigger(kit, { at: [0, 0.015, -0.07], len: 0.023, finish: 'gunmetal' });
    pistolGrip(kit, { height: 0.096, depth: 0.044, width: 0.03, rake: 0.25, texture: 'both' });
    pins(kit, [[0.03, 0.028, 0.0032], [-0.136, 0.028, 0.0032], [-0.064, 0.027, 0.0022]], { x: hl, finish: 'gunmetal' });
    lever(kit, { at: [-hl, 0.027, -0.012], side: -1, angle: 0.1, len: 0.018, finish: 'gunmetal' });
    lever(kit, { at: [hl, 0.027, -0.012], side: 1, angle: 0.1, len: 0.018, finish: 'gunmetal' });
    // Paddle magazine release behind the well, bolt release on the left.
    pad(kit, { at: [hl, 0.004, -0.094], side: 1, w: 0.007, h: 0.012, ribs: 3, finish: 'gunmetal' });
    pad(kit, { at: [-hl, 0.004, -0.094], side: -1, w: 0.007, h: 0.012, ribs: 3, finish: 'gunmetal' });
    pad(kit, { at: [-hl, 0.028, -0.09], side: -1, w: 0.012, h: 0.006, ribs: 4, finish: 'gunmetal' });

    // ── Barrel and muzzle.
    barrel(kit, { y: BORE, profile: [[-0.17, 0.011], [-0.2, 0.011], [-0.203, 0.0085], [-0.31, 0.0085], [-0.312, 0.0078], [Z_BARREL, 0.0078]], bore: 0.0045 });
    if (kit.detail) {
      // Three mounting lugs for a suppressor, just behind the muzzle device.
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + Math.PI / 2;
        steel.box(0.0046, 0.003, 0.007, { at: [Math.cos(a) * 0.0086, BORE + Math.sin(a) * 0.0086, -0.313], rot: [0, 0, a + Math.PI / 2], bevel: 0.0007, fine: true });
      }
    }
    const hider = flashHider(kit, { y: BORE, z: Z_BARREL + 0.004, len: 0.036, r: 0.0108, bore: 0.0052, style: 'prong', tines: 3 });
    kit.anchor('muzzle', [0, BORE, hider.muzzleZ]);

    // ── Handguard, hand stop and the top rail.
    const hg = handguard(kit, { z0: Z_FRONT, z1: Z_GUARD, y: BORE - 0.001, w: 0.04, h: (TOP - BORE + 0.001) * 2, slots: { pitch: 0.036, len: 0.028, margin: 0.01 }, vents: { pitch: 0.036, margin: 0.016 } });
    poly.extrudeX(kit.round([[-0.262, hg.bottom + 0.002], [-0.296, hg.bottom + 0.002], [-0.297, hg.bottom - 0.02, 0.005], [-0.285, hg.bottom - 0.022, 0.006], [-0.272, hg.bottom - 0.006, 0.012]]), -0.009, 0.009, { bevel: 0.003 });
    const railTop = TOP + RAIL_HEIGHT;
    const zHolo = -0.062;
    picatinny(kit, { z0: Z_REAR - 0.012, z1: Z_GUARD + 0.002, y: TOP - 0.0002, gaps: [[zHolo - 0.032, zHolo + 0.04]] });
    kit.anchor('gripL', [0, hg.bottom - 0.004, -0.238]);
    kit.anchor('gripR', [0, 0, 0]);

    // ── Folding skeleton stock and a sling loop on the hinge block.
    stockSkeletal(kit, { z0: Z_REAR, z1: 0.262, yTop: TOP - 0.006, yBot: -0.03, depth0: 0.03, width: 0.019, bar: 0.0105, hinge: true });
    slingLoop(kit, { at: [-hu - 0.0015, SPLIT + 0.004, Z_REAR - 0.012], w: 0.022, h: 0.012, wire: 0.0026, plane: 'x', finish: 'gunmetal' });

    // ── Holographic sight.
    sightAnchor(kit, holoSight(kit, { z: zHolo, y: railTop }), 0.085);

    // ── Magazine: 32 rounds, a straight double-stack stick.
    const magTop = [-0.123, 0.03];
    const lean = 0.085;
    const mag = kit.part('mag', { at: [0, magTop[1], magTop[0]], grab: [0, 0, 0], drop: [0, -Math.cos(lean), -Math.sin(lean)] });
    const m = magazine(mag, { top: magTop, len: 0.192, depth: 0.034, width: 0.0218, lean, curve: 0.05, straight: 0.5, finish: 'steel', panel: { from: 0.34, to: 0.9, depth: 0.5, proud: 0.0006 }, floor: { h: 0.009, over: 0.002 }, round: { r: 0.0049, len: 0.0295, bullet: 0.011 } });
    const hold = m.along(0.74);
    mag.data.grab = [0, hold[1] - magTop[1], hold[0] - magTop[0]];

    // ── Bolt: a square blowback block with a knurled knob on the left.
    const boltAt = [0, BORE, -0.125];
    const bolt = kit.part('bolt', { at: boltAt, grab: boltAt, travel: 0.062 });
    boltCarrier(bolt, { y: BORE + 0.001, z0: -0.168, z1: -0.062, r: 0.0105, flat: true });
    const knob = chargingHandle(bolt, { at: [0, BORE + 0.0118, -0.158], side: -1, reach: hu + 0.022, style: 'knob' });
    bolt.data.grab = [knob[0] - boltAt[0], knob[1] - boltAt[1], knob[2] - boltAt[2]];
  },
};
