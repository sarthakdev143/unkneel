// Single weathered wooden pallet lying flat (1.2 x 0.15 x 1.0 m).

import { addPallet } from './lib/timber.js';
import { STENCIL } from './lib/palette.js';

export const meta = { shapes: 2, shading: { ao: 0.7, radius: 0.16, ground: 0.22, groundHeight: 0.1 } };

export function build(kit, opts) {
  const wood = kit.surface('wood_planks');
  // One of the two shapes has lost a deck board.
  addPallet(kit, wood, { detail: 'full', missing: opts.shape === 1 ? 3 : -1 });
  // Branded block: a burnt-in depot mark on two corner blocks.
  kit.label('BL 4', { at: [0.527, 0.064, 0.4955], normal: [0, 0, 1], height: 0.035, color: STENCIL.black, opacity: 0.55 });
  kit.label('BL 4', { at: [-0.527, 0.064, -0.4955], normal: [0, 0, -1], height: 0.035, color: STENCIL.black, opacity: 0.55 });
}
