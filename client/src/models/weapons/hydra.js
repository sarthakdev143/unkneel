// Hydra RPG (Graveyard-only launcher, 1.05 m): a fat launch tube over a
// compact receiver, a short straight magazine, a stubby handguard and a
// collapsible stock, irons up. Built like the rifles (parts.js) scaled up.

import {
  barrel, flashHider, handguard, RAIL_HEIGHT, receiver, pistolGrip, triggerGuard, trigger,
  stockCollapsible, extrudeWithWell, magazine, foldedSight, boltCarrier, chargingHandle, picatinny,
} from './parts.js';

const BORE = 0.075;
const TOP = 0.115;
const SPLIT = 0.055;
const Z_REAR = 0.06;
const Z_FRONT = -0.26;
const Z_GUARD = -0.52;
const Z_BARREL = -0.66;
const W_UPPER = 0.062;
const W_LOWER = 0.052;

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'hydra',
  kind: 'weapon',
  build(kit) {
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');
    const poly = kit.pen('polymer');
    const hu = W_UPPER / 2;
    const hl = W_LOWER / 2;

    receiver(kit, {
      finish: 'alloy',
      profile: [[Z_REAR, SPLIT, 0.003], [Z_REAR, TOP - 0.012, 0.005], [Z_REAR - 0.014, TOP, 0.005], [Z_FRONT, TOP, 0.002], [Z_FRONT, 0.045, 0.005], [-0.21, SPLIT, 0.003]],
      width: W_UPPER,
      bevel: 0.002,
      port: { z0: -0.15, z1: -0.22, y0: BORE - 0.01, y1: BORE + 0.014, r: 0.004 },
      slot: { z0: -0.12, z1: -0.24, y0: BORE + 0.015, y1: BORE + 0.026, r: 0.0045 },
    });
    kit.anchor('ejection', [hu, BORE + 0.002, -0.185]);

    const lower = [[Z_REAR, SPLIT + 0.001], [-0.2, SPLIT + 0.001], [-0.201, 0.018, 0.004], [-0.196, -0.006, 0.005], [-0.115, -0.005, 0.005], [-0.113, 0.016, 0.003], [-0.05, 0.02, 0.003], [0.006, 0.006, 0.005], [0.032, 0.016, 0.012], [Z_REAR, 0.03, 0.005]];
    const well = { mouth: [-0.16, -0.004], dir: [-Math.sin(0.05), Math.cos(0.05)], size: 0.075, depth: 0.045 };
    extrudeWithWell(poly, kit.round(lower), -hl, hl, { bevel: 0.002, ...well });
    triggerGuard(kit, { z0: -0.055, z1: -0.12, y: 0.02, drop: 0.034, width: 0.016 });
    trigger(kit, { at: [0, 0.022, -0.082], len: 0.026, finish: 'gunmetal' });
    pistolGrip(kit, { height: 0.108, depth: 0.05, width: 0.034, rake: 0.3 });

    barrel(kit, { y: BORE, profile: [[-0.22, 0.034], [-0.3, 0.034], [-0.304, 0.028], [-0.58, 0.027], [-0.583, 0.025], [Z_BARREL, 0.024]] });
    steel.lathe([[Z_FRONT + 0.004, 0.04], [Z_FRONT - 0.02, 0.04]], { at: [0, BORE, 0], seg: 14, flat: true, fine: true });
    const hider = flashHider(kit, { y: BORE, z: Z_BARREL + 0.004, len: 0.055, r: 0.032, style: 'birdcage' });
    kit.anchor('muzzle', [0, BORE, hider.muzzleZ]);

    const hg = handguard(kit, { z0: Z_FRONT, z1: Z_GUARD, y: BORE, w: 0.062, h: (TOP - BORE) * 2 + 0.03, finish: 'alloy', slots: { pitch: 0.045 } });
    const railTop = TOP + RAIL_HEIGHT;
    picatinny(kit, { z0: Z_REAR - 0.014, z1: Z_GUARD + 0.002, y: TOP - 0.0002, finish: 'alloy', gaps: [[0.012, 0.033], [-0.48, -0.5]] });
    kit.anchor('gripL', [0, hg.bottom - 0.004, -0.4]);
    kit.anchor('gripR', [0, 0, 0]);

    stockCollapsible(kit, { z0: Z_REAR, z1: 0.32, y: BORE + 0.002, drop: 0.115, tubeFinish: 'alloy' });

    foldedSight(kit, { z: 0.03, y: railTop, facing: -1, finish: 'alloy' });
    foldedSight(kit, { z: -0.5, y: railTop, facing: 1, finish: 'alloy' });
    kit.anchor('sight', [0, railTop + 0.004, 0.03 + 0.085]);

    const magTop = [-0.16, 0.04];
    const lean = 0.05;
    const mag = kit.part('mag', { at: [0, magTop[1], magTop[0]], grab: [0, -0.09, -0.18], drop: [0, -Math.cos(lean), -Math.sin(lean)] });
    const m = magazine(mag, { top: magTop, len: 0.13, depth: 0.075, width: 0.03, lean, curve: 0.12, straight: 0.4, ribs: [0.55, 0.72], round: { r: 0.01, len: 0.07, neck: 0.006, bullet: 0.03 } });
    const hold = m.along(0.72);
    mag.data.grab = [0, hold[1] - magTop[1], hold[0] - magTop[0]];

    const boltAt = [0, BORE, -0.18];
    const bolt = kit.part('bolt', { at: boltAt, grab: boltAt, travel: 0.08 });
    boltCarrier(bolt, { y: BORE, z0: -0.24, z1: -0.12, r: 0.016 });
    const knob = chargingHandle(bolt, { at: [0, BORE + 0.02, -0.225], side: -1, reach: hu + 0.022, style: 'hook' });
    bolt.data.grab = [knob[0] - boltAt[0], knob[1] - boltAt[1], knob[2] - boltAt[2]];
    void alloy;
  },
};
