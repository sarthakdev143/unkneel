// Enterable 20 ft container: plank floor, dark ribbed lining, both doors swung
// fully open and pinned flat against the sides at the +X end.

import { buildContainer, CONTAINER_TINTS } from './lib/container.js';

export const meta = { variantTint: CONTAINER_TINTS, shading: { ao: 0.6, radius: 0.3, ground: 0.34, groundHeight: 0.5, mottle: 0.06, bleach: 0.05 } };

export function build(kit) {
  buildContainer(kit, { length: 6.06, open: true, code: '22G1' });
}
