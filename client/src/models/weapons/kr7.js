// KR-7 assault rifle (5.56 mm, 0.86 m): an alloy upper with a full-length top
// rail and a free-float slotted handguard over a short-stroke gas system, a
// polymer lower, a side charging handle that rides with the bolt on the left,
// a collapsible stock and a tube red-dot ahead of folded back-up sights.

import {
  barrel, gasBlock, gasTube, flashHider, picatinny, handguard, RAIL_HEIGHT, receiver, pins, screw, lever, pad, portCover, deflector,
  pistolGrip, triggerGuard, trigger, stockCollapsible, extrudeWithWell, magazine, foldedSight, redDot, sightAnchor, boltCarrier, chargingHandle,
} from './parts.js';

const BORE = 0.06;
const TOP = 0.086; // rail base line: top of the upper and of the handguard
const SPLIT = 0.042; // where the upper sits on the lower
const Z_REAR = 0.05;
const Z_FRONT = -0.235; // front of the upper = rear of the handguard
const Z_GUARD = -0.5;
const Z_BARREL = -0.533;
const W_UPPER = 0.046;
const W_LOWER = 0.04;

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'kr7',
  kind: 'weapon',
  build(kit) {
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');
    const poly = kit.pen('polymer');
    const hu = W_UPPER / 2;
    const hl = W_LOWER / 2;

    // ── Upper receiver: ejection port on the right, charging slot on the left.
    const port = { z0: -0.136, z1: -0.2, y0: BORE - 0.008, y1: BORE + 0.011, r: 0.003 };
    const slot = { z0: -0.108, z1: -0.218, y0: BORE + 0.0125, y1: BORE + 0.0205, r: 0.0035 };
    receiver(kit, {
      finish: 'alloy',
      profile: [[Z_REAR, SPLIT, 0.002], [Z_REAR, TOP - 0.01, 0.004], [Z_REAR - 0.012, TOP, 0.004], [Z_FRONT, TOP, 0.0015], [Z_FRONT, 0.034, 0.004], [-0.196, 0.034, 0.004], [-0.19, SPLIT, 0.002]],
      width: W_UPPER,
      bevel: 0.0016,
      port,
      slot,
      // Machined relief pockets behind the action, one per side.
      pocketsL: [[[-0.094, BORE - 0.012, 0.002], [0.026, BORE - 0.012, 0.002], [0.026, BORE + 0.006, 0.002], [-0.082, BORE + 0.006, 0.002]]],
      pocketsR: [[[-0.03, BORE - 0.013, 0.002], [0.026, BORE - 0.013, 0.002], [0.026, BORE + 0.012, 0.002], [-0.03, BORE + 0.012, 0.002]]],
    });
    if (kit.detail) {
      // Stiffening rib along the left wall, a fence under the slot, trunnion screws.
      alloy.box(0.0016, 0.0035, 0.118, { at: [-hu - 0.0003, BORE + 0.0085, -0.163], bevel: 0.0007, fine: true });
      alloy.box(0.0016, 0.004, 0.09, { at: [-hu - 0.0003, SPLIT + 0.004, -0.14], bevel: 0.0008, fine: true });
      alloy.box(0.0016, 0.012, 0.03, { at: [hu + 0.0003, BORE + 0.002, -0.07], bevel: 0.0008, fine: true });
      screw(steel, { at: [hu, 0.046, -0.216], r: 0.0027, mirrorX: true });
    }
    portCover(kit, { x: hu, y: port.y0 - 0.0015, z0: port.z0 + 0.002, z1: port.z1 - 0.002, finish: 'alloy' });
    deflector(kit, { x: hu, y: BORE + 0.003, z: port.z0 + 0.019, finish: 'alloy' });
    kit.anchor('ejection', [hu, (port.y0 + port.y1) / 2, (port.z0 + port.z1) / 2]);

    // ── Lower receiver with the magazine well and the trigger guard, in polymer.
    const lower = [[Z_REAR, SPLIT + 0.001], [-0.19, SPLIT + 0.001], [-0.191, 0.014, 0.003], [-0.186, -0.005, 0.004], [-0.108, -0.003, 0.004], [-0.106, 0.016, 0.003], [-0.047, 0.016, 0.002], [-0.04, 0.007, 0.004], [0.006, 0.004, 0.004], [0.03, 0.014, 0.01], [Z_REAR, 0.024, 0.004]];
    const well = { mouth: [-0.147, -0.004], dir: [-Math.sin(0.07), Math.cos(0.07)], size: 0.063, depth: 0.04 };
    extrudeWithWell(poly, kit.round(lower), -hl, hl, { bevel: 0.0018, ...well });
    // Flared mouth and front grip ribs of the magazine well.
    poly.extrudeX(kit.round([[-0.19, 0.008, 0.002], [-0.187, -0.0055, 0.003], [-0.107, -0.0035, 0.003], [-0.1055, 0.008, 0.002]]), hl - 0.001, hl + 0.0018, { bevel: 0, bevel1: 0.0014, cap0: false, mirrorX: true, fine: true });
    if (kit.detail) for (let k = 0; k < 5; k++) poly.box(W_LOWER * 0.72, 0.0022, 0.002, { at: [0, 0.014 + k * 0.0052, -0.1912], bevel: 0, fine: true });
    triggerGuard(kit, { z0: -0.046, z1: -0.108, y: 0.016, drop: 0.031, width: 0.014 });
    trigger(kit, { at: [0, 0.019, -0.073], len: 0.024, finish: 'gunmetal' });
    pistolGrip(kit, { height: 0.102, depth: 0.045, width: 0.031, rake: 0.3 });

    // Controls and cross pins.
    pins(kit, [[0.034, 0.033, 0.0034], [-0.181, 0.033, 0.0034], [-0.066, 0.031, 0.0022], [-0.046, 0.036, 0.0022]], { x: hl, finish: 'gunmetal' });
    lever(kit, { at: [-hl, 0.031, -0.014], side: -1, angle: 0.12, len: 0.019, finish: 'gunmetal' });
    lever(kit, { at: [hl, 0.031, -0.014], side: 1, angle: 0.12, len: 0.013, w: 0.004, finish: 'gunmetal' });
    pad(kit, { at: [hl, 0.03, -0.097], side: 1, w: 0.009, h: 0.008, finish: 'gunmetal' });
    pad(kit, { at: [-hl, 0.034, -0.099], side: -1, w: 0.007, h: 0.016, ribs: 4, finish: 'gunmetal' });
    if (kit.detail) {
      // Quick-detach sling sockets: end plate left, handguard left.
      for (const at of [[-hl, 0.03, 0.043], [-hu + 0.0005, BORE - 0.002, -0.262]]) steel.cyl(0.0056, 0.002, { axis: 'x', at: [at[0] - 0.0007, at[1], at[2]], seg: 6, bore: 0.0033, bevel: 0.0005, fine: true });
    }

    // ── Barrel, gas system, muzzle.
    barrel(kit, { y: BORE, profile: [[-0.2, 0.0125], [-0.262, 0.0125], [-0.266, 0.0098], [-0.41, 0.0098], [-0.413, 0.0092], [-0.52, 0.0088], [Z_BARREL, 0.0086]] });
    steel.lathe([[Z_FRONT + 0.004, 0.0185], [Z_FRONT - 0.018, 0.0185]], { at: [0, BORE, 0], seg: 12, flat: true, fine: true });
    gasBlock(kit, { y: BORE, z: -0.428, r: 0.0094, len: 0.03, tube: 0.0036 });
    gasTube(kit, { y: BORE + 0.0178, z0: -0.414, z1: Z_FRONT - 0.002, r: 0.0046, finish: 'gunmetal' });
    const hider = flashHider(kit, { y: BORE, z: Z_BARREL + 0.004, len: 0.046, r: 0.0112, style: 'birdcage' });
    kit.anchor('muzzle', [0, BORE, hider.muzzleZ]);

    // ── Handguard and the monolithic top rail.
    const hg = handguard(kit, { z0: Z_FRONT, z1: Z_GUARD, y: BORE, w: 0.045, h: (TOP - BORE) * 2, finish: 'alloy', slots: { pitch: 0.04 } });
    const railTop = TOP + RAIL_HEIGHT;
    const zDot = -0.103;
    picatinny(kit, { z0: Z_REAR - 0.014, z1: Z_GUARD + 0.002, y: TOP - 0.0002, finish: 'alloy', gaps: [[zDot - 0.022, zDot + 0.022], [0.012, 0.033], [-0.462, -0.484]] });
    if (kit.detail) {
      // Clamp screws where the handguard grips the barrel nut, and an index tab.
      for (const z of [Z_FRONT - 0.008, Z_FRONT - 0.022]) screw(steel, { axis: 'y', at: [0, hg.bottom, z], r: 0.0028, h: -0.0008 });
      alloy.box(0.012, 0.004, 0.012, { at: [0, hg.bottom + 0.0012, Z_FRONT - 0.015], bevel: 0.001, fine: true });
    }
    kit.anchor('gripL', [0, hg.bottom - 0.004, -0.37]);
    kit.anchor('gripR', [0, 0, 0]);

    // ── Stock.
    stockCollapsible(kit, { z0: Z_REAR, z1: 0.285, y: BORE + 0.002, drop: 0.106, tubeFinish: 'alloy' });

    // ── Sights: tube red dot, folded irons front and rear.
    foldedSight(kit, { z: 0.022, y: railTop, facing: -1, finish: 'alloy' });
    foldedSight(kit, { z: -0.473, y: railTop, facing: 1, finish: 'alloy' });
    sightAnchor(kit, redDot(kit, { z: zDot, y: railTop, finish: 'alloy' }), 0.085);

    // ── Magazine: 30 rounds, curved polymer body.
    const magTop = [-0.147, 0.031];
    const lean = 0.07;
    const mag = kit.part('mag', { at: [0, magTop[1], magTop[0]], grab: [0, -0.1, -0.172], drop: [0, -Math.cos(lean), -Math.sin(lean)] });
    const m = magazine(mag, { top: magTop, len: 0.158, depth: 0.0615, width: 0.0228, lean, curve: 0.27, straight: 0.32, ribs: [0.5, 0.64, 0.78], round: { r: 0.0048, len: 0.0565, neck: 0.0032, bullet: 0.017 } });
    const hold = m.along(0.72);
    mag.data.grab = [0, hold[1] - magTop[1], hold[0] - magTop[0]];

    // ── Bolt carrier with the charging handle on the left.
    const boltAt = [0, BORE, -0.165];
    const bolt = kit.part('bolt', { at: boltAt, grab: boltAt, travel: 0.075 });
    boltCarrier(bolt, { y: BORE, z0: -0.218, z1: -0.108, r: 0.0098 });
    const knob = chargingHandle(bolt, { at: [0, BORE + 0.0165, -0.208], side: -1, reach: hu + 0.02, style: 'hook' });
    bolt.data.grab = [knob[0] - boltAt[0], knob[1] - boltAt[1], knob[2] - boltAt[2]];
  },
};
