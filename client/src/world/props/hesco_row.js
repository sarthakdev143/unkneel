// Three joined HESCO cells (3.3 x 1.4 x 1.1 m): one run of weld mesh down each
// side, partitions between the cells, every cell lined, filled and crowned on
// its own. Built by the gabion builder of hesco.js.

import { buildGabion, prepare as prepareGabion } from './hesco.js';

export const meta = { shading: { ao: 0.6, radius: 0.2, ground: 0.34, groundHeight: 0.4, mottle: 0.1, bleach: 0.05 } };
export const prepare = prepareGabion;

export function build(kit) {
  buildGabion(kit, 3);
}
