// 40 ft ISO shipping container (12.19 x 2.59 x 2.44 m), doors on the +X end.

import { buildContainer, CONTAINER_TINTS } from './lib/container.js';

export const meta = { variantTint: CONTAINER_TINTS, shading: { ao: 0.6, radius: 0.3, ground: 0.34, groundHeight: 0.5, mottle: 0.06, bleach: 0.05 } };

export function build(kit) {
  buildContainer(kit, { length: 12.19, code: '45G1' });
}
