// Backless street bench (1.6 x 0.45 x 0.5 m): four weathered timber slats
// carriage-bolted to two cast-iron end frames (splayed feet, an arched
// opening, a boss on the outer face), tied together by a round stretcher.

import { BOARD, oneBoard } from './lib/timber.js';
import { WOOD } from './lib/palette.js';

export const meta = { shading: { ao: 0.7, radius: 0.15, ground: 0.32, groundHeight: 0.14, mottle: 0.06 } };

const L = 1.596;
const TOP = 0.448;
const SLAT = [0.108, 0.04];
const LEG_X = 0.6;
const LEG_T = 0.046;
/** Cast end frame seen along the bench: (across, height), counter-clockwise. */
const FRAME = [
  [-0.236, 0],
  [-0.168, 0],
  [-0.152, 0.1],
  [-0.108, 0.2],
  [-0.045, 0.262],
  [0.045, 0.262],
  [0.108, 0.2],
  [0.152, 0.1],
  [0.168, 0],
  [0.236, 0],
  [0.24, 0.035],
  [0.206, 0.17],
  [0.196, 0.29],
  [0.212, 0.352],
  [0.24, 0.374],
  [0.24, 0.407],
  [-0.24, 0.407],
  [-0.24, 0.374],
  [-0.212, 0.352],
  [-0.196, 0.29],
  [-0.206, 0.17],
  [-0.24, 0.035],
];
const IRON = 0x34403a;

export function build(kit) {
  const rng = kit.rng;
  const wood = kit.surface('wood_crate');
  const iron = kit.surface('painted_metal');
  const pitch = BOARD.wood_crate;

  // End frames and the stretcher between them.
  for (const s of [-1, 1]) {
    kit.extrude(iron, [s * LEG_X, 0, 0], FRAME, LEG_T, { axis: 'x', crease: 34, color: kit.vary(IRON, 0.06) });
    // Raised boss in the web, outer face only.
    kit.cylinder(iron, [s * (LEG_X + LEG_T / 2 - 0.001), 0.335, 0], 0.036, 0.008, { axis: 'x', rot: s < 0 ? [0, Math.PI, 0] : undefined, r2: 0.028, segs: 8, caps: 'top', color: kit.scale(IRON, 1.15) });
  }
  kit.tube(iron, [[-LEG_X, 0.322, 0], [LEG_X, 0.322, 0]], 0.013, { segs: 6, caps: false, color: kit.scale(IRON, 0.95) });

  // Slats: sun-greyed, each a single board, sitting a hair unevenly.
  const z0 = -(SLAT[0] * 4 + 0.02 * 3) / 2 + SLAT[0] / 2;
  for (let i = 0; i < 4; i++) {
    const z = z0 + i * (SLAT[0] + 0.02);
    const tone = kit.scale(kit.mix(WOOD.plank, 0x8c8474, rng.range(0.25, 0.7)), rng.range(0.86, 1.06));
    const short = rng.range(0, 0.008);
    kit.box(wood, [rng.range(-0.002, 0.002), TOP - SLAT[1] / 2 - rng.range(0, 0.0015), z], [L - short, SLAT[1], SLAT[0]], {
      bevel: 0.006,
      faces: 'py px nx pz nz ny',
      color: tone,
      grain: 'x',
      uvShift: oneBoard(rng, pitch),
    });
    // Carriage bolts over each frame.
    for (const s of [-1, 1]) kit.cylinder(iron, [s * LEG_X, TOP - 0.0015, z], 0.011, 0.0045, { r2: 0.008, segs: 5, caps: 'top', color: 0x4d4f4c, occlude: false });
  }
}
