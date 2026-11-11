// Seven pallets stacked slightly askew (1.2 x 1.05 x 1.0 m). Only the top one
// has its whole deck; all seven keep just the faces that show from outside
// (the maps stand forty of these on one quay).

import { addPallet } from './lib/timber.js';

export const meta = { shapes: 2, shading: { ao: 0.72, radius: 0.18, ground: 0.25, groundHeight: 0.2 } };

export function build(kit, opts) {
  const rng = kit.rng;
  const wood = kit.surface('wood_planks');
  for (let i = 0; i < 7; i++) {
    const top = i === 6;
    // Each pallet sits a centimetre off and a fraction of a degree round from the one below.
    kit.push([rng.range(-0.011, 0.011), i * 0.15, rng.range(-0.011, 0.011)], [0, rng.range(-0.011, 0.011) + (rng.chance(0.3) ? Math.PI : 0), 0]);
    addPallet(kit, wood, {
      length: 1.17,
      width: 0.97,
      detail: top ? 'top' : 'stacked',
      missing: top && opts.shape === 1 ? 1 : -1,
      // Older, greyer pallets end up at the bottom.
      tone: 0.86 + 0.03 * i,
    });
    kit.pop();
  }
}
