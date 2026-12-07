// Cinder-12 semi-automatic shotgun (12 gauge, 0.98 m): a round-topped alloy
// receiver with a wide ejection port on the right and a loading gate underneath
// (the shells go up into the magazine tube from below, as on a tube gun), a
// parkerised barrel over a six-round magazine tube, a fixed ribbed polymer
// fore-end (a semi-automatic's action is worked by the gun, not by the hand),
// a ghost-ring sight behind a short top rail, a polymer stock and a pistol
// grip, and the bolt carrier that runs back and forward inside the receiver
// after every shot (the `bolt` part).

import {
  receiver, stockFixed, picatinny, pistolGrip, triggerGuard, trigger, boltCarrier, chargingHandle, slingLoop, button, pad,
} from './parts.js';

const BORE = 0.052; // the bore axis
const TUBE = 0.023; // the magazine tube's axis, under the barrel
const R_TUBE = 0.0128;
const TOP = BORE + 0.0185; // the flat top of the receiver
const BOT = 0.008; // the underside of the receiver
const W = 0.042; // the receiver's width
const Z_FRONT = -0.2;
const Z_REAR = 0.04;
const Z_MUZZLE = -0.68;
const Z_BUTT = 0.3;
const PORT = { z0: -0.168, z1: -0.062, y0: BORE - 0.0115, y1: BORE + 0.0105 }; // the ejection port, right side
const GATE = { z0: -0.19, z1: -0.112, hw: 0.0115 }; // the loading gate, underneath
const FORE = { z0: -0.47, z1: -0.28 }; // the fore-end, fixed
const SIGHT_Y = TOP - 0.0002 + 0.0105; // the line of sight through the ghost ring

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'cinder',
  kind: 'weapon',
  build(kit) {
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');
    const poly = kit.pen('polymer');
    const hw = W / 2;

    // ── Receiver: one round-topped body with the port cut open on the right,
    //    so the bolt carrier is seen moving inside it.
    receiver(kit, {
      profile: [
        [Z_FRONT, BOT], [Z_REAR, BOT], [Z_REAR, TOP - 0.006, 0.003], [Z_REAR - 0.012, TOP, 0.005],
        [Z_FRONT + 0.02, TOP, 0.007], [Z_FRONT, TOP - 0.012, 0.004],
      ],
      width: W,
      port: PORT,
      skin: 0.0026,
    });
    kit.anchor('ejection', [hw, (PORT.y0 + PORT.y1) / 2, (PORT.z0 + PORT.z1) / 2]);
    kit.anchor('port', [0, BOT, (GATE.z0 + GATE.z1) / 2 + 0.012], [0.2, 0, 0]);
    kit.anchor('gripR', [0, 0, 0]);

    // ── The loading gate under the receiver, and the lifter that closes it.
    if (kit.detail) {
      const g = GATE;
      steel.extrudeY(kit.round([[-g.hw + 0.0006, g.z1 - 0.0015, 0.002], [g.hw - 0.0006, g.z1 - 0.0015, 0.002], [g.hw - 0.0006, g.z0 + 0.004, 0.001], [0.0042, g.z0 + 0.004, 0.001], [0.0042, g.z0 + 0.03, 0.004], [-0.0042, g.z0 + 0.03, 0.004], [-0.0042, g.z0 + 0.004, 0.001], [-g.hw + 0.0006, g.z0 + 0.004, 0.001]], 2), BOT + 0.0014, BOT + 0.0028, { bevel: 0.0005, fine: true });
    }

    // ── Trigger plate, guard, trigger and grip.
    poly.extrudeX(kit.round([[0.032, BOT + 0.001], [-0.111, BOT + 0.001], [-0.1115, -0.002, 0.003], [-0.036, -0.002, 0.003], [0.004, 0.003, 0.004], [0.032, 0.006, 0.003]]), -0.0155, 0.0155, { bevel: 0.0016 });
    triggerGuard(kit, { z0: -0.04, z1: -0.108, y: -0.002, drop: 0.033, width: 0.016, thick: 0.0046, r: 0.012 });
    trigger(kit, { at: [0, 0.002, -0.071], len: 0.023, finish: 'gunmetal' });
    pistolGrip(kit, { height: 0.1, depth: 0.046, width: 0.032, rake: 0.3, texture: 'both', backstrap: true });
    // The safety, behind the trigger on the right.
    if (kit.detail) button(steel, { at: [0.0155, 0.003, -0.03], r: 0.0034, h: 0.0016, seg: 10, mirrorX: true });
    pad(kit, { at: [-0.0155, 0.002, -0.104], side: -1, w: 0.011, h: 0.006, ribs: 4, finish: 'gunmetal' });

    // ── Barrel and magazine tube, tied together by the fore-end.
    steel.lathe([[-0.15, 0.0148], [-0.196, 0.0148], [-0.206, 0.0136], [-0.5, 0.0124], [-0.672, 0.0118], [-0.68, 0.0124]], { at: [0, BORE, 0], seg: kit.seg(18), cap0: true });
    steel.lathe([[-0.204, R_TUBE], [-0.655, R_TUBE]], { at: [0, TUBE, 0], seg: kit.seg(14), cap0: false });
    // The tube's end cap, a little ahead of the barrel's crown.
    steel.lathe([[-0.655, R_TUBE + 0.0022], [-0.668, R_TUBE + 0.0022]], { at: [0, TUBE, 0], seg: kit.seg(14) });
    kit.anchor('muzzle', [0, BORE, Z_MUZZLE]);

    // ── The fore-end: a fixed ribbed sleeve round the magazine tube.
    const fore = kit.round([
      [-0.019, TUBE - 0.024, 0.01], [0.019, TUBE - 0.024, 0.01], [0.021, TUBE, 0.012],
      [0.019, TUBE + 0.015, 0.01], [-0.019, TUBE + 0.015, 0.01], [-0.021, TUBE, 0.012],
    ], 3);
    poly.extrudeZ(fore, FORE.z0, FORE.z1, { bevel: 0.002 });
    if (kit.detail) {
      const rib = kit.round([
        [-0.0198, TUBE - 0.0248, 0.01], [0.0198, TUBE - 0.0248, 0.01], [0.0208, TUBE, 0.012],
        [0.0198, TUBE + 0.0158, 0.01], [-0.0198, TUBE + 0.0158, 0.01], [-0.0208, TUBE, 0.012],
      ], 3);
      const n = 6;
      const pitch = (FORE.z1 - FORE.z0 - 0.03) / n;
      for (let k = 0; k < n; k++) {
        const z = FORE.z0 + 0.015 + (k + 0.5) * pitch;
        poly.extrudeZ(rib, z - 0.0055, z + 0.0055, { bevel: 0.0014, fine: true });
      }
    }
    kit.anchor('gripL', [0, TUBE - 0.022, (FORE.z0 + FORE.z1) / 2]);

    // ── Top rail and sights: a ghost ring between ears, a blade with a bead.
    picatinny(kit, { z0: -0.03, z1: Z_FRONT + 0.008, y: TOP - 0.0002 });
    const zr = 0.006;
    alloy.box(0.0245, 0.0068, 0.036, { at: [0, TOP + 0.003, zr - 0.002], bevel: 0.0016 });
    alloy.extrudeX(kit.round([[zr + 0.011, TOP + 0.004], [zr - 0.016, TOP + 0.004], [zr - 0.009, SIGHT_Y + 0.0046, 0.004], [zr + 0.006, SIGHT_Y + 0.0046, 0.004]]), 0.0102, 0.0123, { bevel: 0.0007, mirrorX: true });
    alloy.cyl(0.0066, 0.003, { at: [0, SIGHT_Y, zr], seg: kit.seg(18), bore: 0.0047, bevel: 0.0006 });
    alloy.box(0.0046, SIGHT_Y - 0.0062 - (TOP + 0.006), 0.003, { at: [0, (SIGHT_Y - 0.0062 + TOP + 0.006) / 2, zr], bevel: 0.0005 });
    const zf = -0.606;
    const yf = BORE + 0.011;
    steel.lathe([[zf + 0.014, 0.0131], [zf - 0.014, 0.0131]], { at: [0, BORE, 0], seg: kit.seg(16) });
    alloy.box(0.021, 0.008, 0.03, { at: [0, yf + 0.003, zf], bevel: 0.0016 });
    alloy.extrudeX(kit.round([[zf + 0.014, yf + 0.005], [zf - 0.014, yf + 0.005], [zf - 0.0135, yf + 0.011, 0.002], [zf - 0.0065, SIGHT_Y, 0.0008], [zf + 0.0005, SIGHT_Y, 0.0008], [zf + 0.009, yf + 0.011, 0.004]]), -0.0016, 0.0016, { bevel: 0.0005 });
    alloy.extrudeX(kit.round([[zf + 0.011, yf + 0.005], [zf - 0.012, yf + 0.005], [zf - 0.008, SIGHT_Y + 0.0035, 0.004], [zf + 0.004, SIGHT_Y + 0.0035, 0.004]]), 0.0083, 0.0105, { bevel: 0.0007, mirrorX: true });
    if (kit.detail) button(kit.pen('sight_dot'), { axis: 'z', at: [0, SIGHT_Y - 0.0021, zf + 0.0023], r: 0.0012, h: 0.0003, seg: 8 });
    kit.anchor('sight', [0, SIGHT_Y, zr + 0.095]);

    // ── Stock: one polymer moulding from the receiver to a ribbed butt pad.
    stockFixed(kit, {
      z0: Z_REAR - 0.002, z1: Z_BUTT, y0: TOP - 0.008, h0: 0.058, y1: TOP - 0.016, h1: 0.074,
      width: 0.039, belly: 0.005, pad: 0.014,
    });
    slingLoop(kit, { at: [-0.0205, TOP - 0.004, Z_REAR + 0.002], w: 0.022, h: 0.011, wire: 0.0026, plane: 'x', finish: 'gunmetal' });

    // ── The bolt carrier: the steel that runs back and forward after every shot.
    const boltAt = [0, BORE, -0.14];
    const bolt = kit.part('bolt', { at: boltAt, grab: boltAt, travel: 0.058 });
    boltCarrier(bolt, { y: BORE, z0: -0.196, z1: -0.084, r: 0.0102 });
    const knob = chargingHandle(bolt, { at: [0, BORE + 0.0105, -0.186], side: -1, reach: 0.019, style: 'knob', size: 0.0056 });
    bolt.data.grab = [knob[0] - boltAt[0], knob[1] - boltAt[1], knob[2] - boltAt[2]];
  },
};
