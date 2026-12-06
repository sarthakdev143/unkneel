// Meridian .300 marksman rifle (.300 Magnum, 1.10 m): a square alloy receiver on a
// polymer lower, a heavy free-floated barrel under a slim alloy fore-end, a ten-round
// box magazine, a skeleton chassis stock with a cheek riser, and a compact telescopic
// sight. Semi-automatic: the bolt rides on the carrier and cycles after every shot.

import {
  barrel, muzzleBrake, picatinny, RAIL_HEIGHT, receiver, pins, screw, lever, pad, deflector, slingLoop,
  pistolGrip, triggerGuard, trigger, stockChassis, extrudeWithWell, magazine, scope4x, sightAnchor, boltCarrier, chargingHandle,
} from './parts.js';

const BORE = 0.068;
const TOP = 0.096; // rail base line: the flat top of the receiver
const SPLIT = 0.042; // where the receiver sits on the lower
const Z_REAR = 0.062;
const Z_FRONT = -0.214;
const Z_BARREL = -0.716;
const Z_BUTT = 0.344;
const W_UPPER = 0.05;
const W_LOWER = 0.042;
const HU = W_UPPER / 2;
const HL = W_LOWER / 2;

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'meridian',
  kind: 'weapon',
  build(kit) {
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');
    const poly = kit.pen('polymer');

    // ── Receiver: a square alloy box, ejection port right, charging slot left.
    const port = { z0: -0.096, z1: -0.168, y0: BORE - 0.008, y1: BORE + 0.011, r: 0.003 };
    const slot = { z0: -0.05, z1: -0.174, y0: BORE + 0.009, y1: BORE + 0.0165, r: 0.0032 };
    receiver(kit, {
      profile: [
        [Z_REAR, SPLIT, 0.002], [Z_REAR, TOP - 0.008, 0.003], [Z_REAR - 0.012, TOP, 0.003],
        [Z_FRONT, TOP, 0.0015], [Z_FRONT, SPLIT - 0.006, 0.003], [-0.178, SPLIT - 0.006, 0.003],
        [-0.171, SPLIT, 0.002],
      ],
      width: W_UPPER,
      bevel: 0.002,
      port,
      slot,
      pocketsL: [[[-0.036, BORE - 0.011, 0.002], [0.028, BORE - 0.011, 0.002], [0.028, BORE + 0.011, 0.002], [-0.036, BORE + 0.011, 0.002]]],
      pocketsR: [[[-0.07, BORE - 0.011, 0.002], [0.028, BORE - 0.011, 0.002], [0.028, BORE + 0.011, 0.002], [-0.058, BORE + 0.011, 0.002]]],
    });
    deflector(kit, { x: HU, y: BORE + 0.002, z: port.z0 + 0.014, len: 0.014, out: 0.005 });
    kit.anchor('ejection', [HU, (port.y0 + port.y1) / 2, (port.z0 + port.z1) / 2]);
    if (kit.detail) {
      for (const z of [-0.19, 0.034]) screw(steel, { at: [HU, SPLIT + 0.007, z], r: 0.0026, mirrorX: true });
      alloy.box(W_UPPER * 0.46, 0.012, 0.0022, { at: [0, BORE + 0.004, Z_REAR + 0.0006], bevel: 0.0008, fine: true });
      alloy.box(0.0016, 0.003, 0.13, { at: [-HU - 0.0003, BORE + 0.0045, -0.116], bevel: 0.0007, fine: true });
    }

    // ── Lower: the grip frame and a straight magazine well ahead of the trigger.
    const lower = [
      [Z_REAR, SPLIT + 0.001], [-0.171, SPLIT + 0.001], [-0.177, 0.014, 0.003], [-0.173, -0.03, 0.005],
      [-0.118, -0.028, 0.005], [-0.114, 0.01, 0.003], [-0.05, 0.01, 0.002], [-0.043, 0.004, 0.004],
      [0.008, 0.002, 0.004], [0.03, 0.012, 0.01], [Z_REAR, 0.02, 0.004],
    ];
    const well = { mouth: [-0.146, -0.028], dir: [0, 1], size: 0.036, depth: 0.062 };
    extrudeWithWell(poly, kit.round(lower), -HL, HL, { bevel: 0.0018, ...well });
    if (kit.detail) for (let k = 0; k < 5; k++) poly.box(W_LOWER * 0.66, 0.0022, 0.002, { at: [0, -0.008 + k * 0.005, -0.1762], bevel: 0.0007, fine: true });
    triggerGuard(kit, { z0: -0.048, z1: -0.104, y: 0.012, drop: 0.03, width: 0.013 });
    trigger(kit, { at: [0, 0.015, -0.072], len: 0.023, finish: 'gunmetal' });
    pistolGrip(kit, { height: 0.098, depth: 0.046, width: 0.03, rake: 0.24, texture: 'both' });
    pins(kit, [[0.03, 0.028, 0.0032], [-0.162, 0.028, 0.0032], [-0.07, 0.027, 0.0022]], { x: HL, finish: 'gunmetal' });
    lever(kit, { at: [-HL, 0.027, -0.012], side: -1, angle: 0.1, len: 0.018, finish: 'gunmetal' });
    lever(kit, { at: [HL, 0.027, -0.012], side: 1, angle: 0.1, len: 0.018, finish: 'gunmetal' });
    // Paddle magazine release behind the well, bolt release on the left.
    pad(kit, { at: [HL, 0.002, -0.1], side: 1, w: 0.007, h: 0.012, ribs: 3, finish: 'gunmetal' });
    pad(kit, { at: [-HL, 0.002, -0.1], side: -1, w: 0.007, h: 0.012, ribs: 3, finish: 'gunmetal' });
    pad(kit, { at: [-HL, 0.028, -0.096], side: -1, w: 0.012, h: 0.006, ribs: 4, finish: 'gunmetal' });

    // ── Barrel: heavy, free-floated under the fore-end, with a muzzle brake.
    barrel(kit, {
      y: BORE,
      profile: [[-0.2, 0.0145], [-0.232, 0.0145], [-0.236, 0.0118], [-0.7, 0.0118], [-0.702, 0.0112], [Z_BARREL, 0.0112]],
      bore: 0.0052,
    });
    if (kit.detail) {
      // Four flutes cut down the heavy barrel, drawn darker so they read as grooves.
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
        steel.box(0.0038, 0.0022, 0.44, { at: [Math.cos(a) * 0.0112, BORE + Math.sin(a) * 0.0112, -0.47], rot: [0, 0, a + Math.PI / 2], bevel: 0.0005, fine: true });
      }
    }
    const brake = muzzleBrake(kit, { y: BORE, z: Z_BARREL, len: 0.042, w: 0.027, h: 0.025, ports: 2, bore: 0.0052 });
    kit.anchor('muzzle', [0, BORE, brake.muzzleZ]);

    // ── Fore-end: a slim alloy chassis around the barrel, lightened by four cuts.
    const fore = kit.round([
      [-0.202, BORE + 0.021, 0.005], [-0.652, BORE + 0.019, 0.007], [-0.662, BORE + 0.006, 0.009],
      [-0.658, BORE - 0.015, 0.009], [-0.202, BORE - 0.017, 0.005],
    ]);
    const cuts = [];
    for (let k = 0; k < 4; k++) {
      const zc = -0.268 - k * 0.092;
      cuts.push(kit.round([[zc + 0.03, BORE - 0.009, 0.005], [zc - 0.03, BORE - 0.009, 0.005], [zc - 0.025, BORE + 0.013, 0.006], [zc + 0.025, BORE + 0.013, 0.006]], 2));
    }
    alloy.extrudeX(fore, -0.0175, 0.0175, { holes: kit.detail ? cuts : [], bevel: 0.0024 });
    if (kit.detail) {
      // The chassis joins the receiver with a machined collar.
      alloy.block(-0.019, BORE - 0.017, -0.216, 0.019, BORE + 0.021, -0.198, { bevel: 0.0018 });
      for (const z of [-0.246, -0.6]) screw(steel, { at: [0.0175, BORE + 0.012, z], r: 0.0026, mirrorX: true });
    }
    kit.anchor('gripL', [0, BORE - 0.008, -0.42]);
    kit.anchor('gripR', [0, 0, 0]);

    // ── Rail and the compact telescopic sight.
    const railTop = TOP + RAIL_HEIGHT;
    const zScope = -0.108;
    picatinny(kit, { z0: Z_REAR - 0.012, z1: -0.196, y: TOP - 0.0002, gaps: [[zScope - 0.05, zScope + 0.05]] });
    sightAnchor(kit, scope4x(kit, { z: zScope, y: railTop, len: 0.208, tube: 0.0128, objective: 0.0225, height: 0.032 }), 0.082);

    // ── Chassis stock: an alloy spine with a cheek rest, and a bag hook beneath.
    stockChassis(kit, { z0: Z_REAR - 0.004, z1: Z_BUTT, y: TOP - 0.014, width: 0.03, depth: 0.038, cheek: 0.016 });
    slingLoop(kit, { at: [-HL - 0.0015, SPLIT + 0.004, Z_REAR - 0.016], w: 0.024, h: 0.012, wire: 0.0026, plane: 'x', finish: 'gunmetal' });

    // ── Magazine: ten rounds, a short straight box.
    const magTop = [-0.146, 0.026];
    const mag = kit.part('mag', { at: [0, magTop[1], magTop[0]], grab: [0, 0, 0], drop: [0, -1, 0] });
    const m = magazine(mag, {
      top: magTop, len: 0.112, depth: 0.036, width: 0.0235, lean: 0, curve: 0, straight: 1, finish: 'steel',
      panel: { from: 0.28, to: 0.92, depth: 0.55, proud: 0.0006 }, floor: { h: 0.008, over: 0.002 },
      round: { r: 0.0053, len: 0.032, bullet: 0.0118 },
    });
    const hold = m.along(0.7);
    mag.data.grab = [0, hold[1] - magTop[1], hold[0] - magTop[0]];

    // ── Bolt: a self-loading carrier that cycles, its charging handle on the left.
    const boltAt = [0, BORE, -0.13];
    const bolt = kit.part('bolt', { at: boltAt, grab: boltAt, travel: 0.055 });
    boltCarrier(bolt, { y: BORE + 0.001, z0: -0.198, z1: -0.056, r: 0.0105 });
    const knob = chargingHandle(bolt, { at: [0, BORE + 0.0122, -0.172], side: -1, reach: HU + 0.021, style: 'paddle' });
    bolt.data.grab = [knob[0] - boltAt[0], knob[1] - boltAt[1], knob[2] - boltAt[2]];
  },
};