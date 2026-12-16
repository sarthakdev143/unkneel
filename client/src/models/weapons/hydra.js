// Hydra RPG (Graveyard-only launcher, 1.05 m): a fat alloy launch tube over a
// rear pistol grip and a stubby fore-grip, a flared muzzle ring with the
// rocket nose recessed in the bore, a tapered rear nozzle, and iron sights up
// on the tube. The origin is the firing hand on the rear grip.

import { frontSight, pistolGrip, rearSight, trigger, triggerGuard } from './parts.js';

const BORE = 0.095;
const R = 0.046;
const TOP = BORE + R;
const Z_MUZZLE = -0.72;
const Z_TUBE = -0.66;
const Z_TAIL = 0.33;

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'hydra',
  kind: 'weapon',
  build(kit) {
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');

    // The launch tube: one fat alloy tube from inside the muzzle ring to the nozzle.
    alloy.lathe(
      [[Z_TUBE, R - 0.0005], [-0.3, R], [-0.02, R + 0.0005], [0.12, R], [0.21, R - 0.002]],
      { at: [0, BORE, 0], seg: 22 },
    );
    for (const z of [-0.5, -0.13, 0.11]) {
      alloy.lathe(
        [[z - 0.011, R - 0.001], [z - 0.008, R + 0.004], [z + 0.008, R + 0.004], [z + 0.011, R - 0.001]],
        { at: [0, BORE, 0], seg: 22, cap0: false, cap1: false, fine: true },
      );
    }

    // Flared muzzle ring: outer face at Z_MUZZLE, a 34 mm bore running back into the tube.
    steel.lathe(
      [
        [Z_MUZZLE, 0.034], [Z_MUZZLE, 0.050], [-0.698, 0.053], [-0.662, 0.051], [-0.648, 0.047],
        [-0.648, 0.042], [Z_TUBE, 0.034], [-0.712, 0.034], [Z_MUZZLE, 0.034],
      ],
      { at: [0, BORE, 0], seg: 22, cap0: false, cap1: false },
    );
    // The rocket's nose, seated just inside the bore.
    steel.lathe(
      [[-0.702, 0], [-0.7, 0.012], [-0.685, 0.024], [-0.676, 0.029], [Z_TUBE, 0.03]],
      { at: [0, BORE, 0], seg: 16 },
    );

    // Tapered rear nozzle, flaring to the tail with a dark venturi cone inside.
    steel.lathe(
      [
        [0.19, 0.044], [0.24, 0.05], [0.3, 0.058], [Z_TAIL, 0.064],
        [0.328, 0.05], [0.295, 0.036], [0.25, 0.024],
      ],
      { at: [0, BORE, 0], seg: 22 },
    );

    // Iron sights on the top of the tube.
    const sightBase = TOP - 0.003;
    frontSight(kit, { z: -0.57, y: sightBase, h: 0.036, finish: 'gunmetal' });
    const rear = rearSight(kit, { z: 0.05, y: sightBase, h: 0.036, finish: 'gunmetal', style: 'notch' });
    kit.anchor('sight', [0, rear.axisY, rear.rearZ + 0.085]);

    // Rear pistol grip, trigger and guard, and the support fore-grip under the tube.
    pistolGrip(kit, { at: [0.012, 0.066], height: 0.12, depth: 0.052, width: 0.034, rake: 0.24, grooves: 2 });
    triggerGuard(kit, { z0: -0.02, z1: -0.095, y: 0.056, drop: 0.04, width: 0.016 });
    trigger(kit, { at: [0, 0.05, -0.05], len: 0.03, finish: 'gunmetal' });
    pistolGrip(kit, { at: [-0.31, 0.06], height: 0.088, depth: 0.042, width: 0.032, rake: 0.08, grooves: 2 });

    kit.anchor('muzzle', [0, BORE, Z_MUZZLE]);
    kit.anchor('ejection', [0.044, BORE, -0.15]);
    kit.anchor('gripL', [0, -0.005, -0.32]);
    kit.anchor('gripR', [0, 0, 0]);
  },
};
