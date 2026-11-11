// Waist-high slatted shipping crate (1.1 x 1.0 x 1.1 m, exactly jumpable):
// spaced slats over a dark load, corner posts, rails and a diagonal brace on
// every side, a slatted lid with two cleats.
//
// decals: true, so every face stays within 2 cm of the collision box: the
// frame is flush with it, the slats sit 12 mm behind the frame and the dark
// load that shows in the gaps between them 8 mm behind the slats.

import { BOARD, oneBoard } from './lib/timber.js';
import { STENCIL, WOOD } from './lib/palette.js';

const W = 1.1;
const HT = 1.0;
const H = W / 2;
const POST = 0.08;
const RECESS = 0.012;
/** The load's faces: the deepest thing a bullet hole can land on. */
const BACK = 0.02;
const SLAT = 0.125;

export const meta = { shading: { ao: 0.65, radius: 0.2 } };

export function build(kit) {
  const rng = kit.rng;
  const wood = kit.surface('wood_crate');
  const pitch = BOARD.wood_crate;
  const pine = () => kit.vary(WOOD.pine, 0.1);
  const frame = () => kit.vary(WOOD.pineDark, 0.08);

  // The load: nothing but shadow behind the slats.
  kit.box(wood, [0, (HT - BACK) / 2, 0], [W - BACK * 2, HT - BACK, W - BACK * 2], { faces: 'px nx pz nz py', color: 0x2a2219 });

  // Side slats: six per side with a finger-wide gap.
  const inner = W - POST * 2 + 0.02;
  const gap = (HT - 0.14 - SLAT * 6) / 5;
  for (let i = 0; i < 6; i++) {
    const y = 0.07 + SLAT / 2 + i * (SLAT + gap);
    for (const s of [-1, 1]) {
      kit.box(wood, [0, y, s * (H - RECESS - 0.009)], [inner, SLAT, 0.018], { faces: `${s > 0 ? 'pz' : 'nz'} py ny`, color: pine(), grain: 'x', uvShift: oneBoard(rng, pitch) });
      kit.box(wood, [s * (H - RECESS - 0.009), y, 0], [0.018, SLAT, inner], { faces: `${s > 0 ? 'px' : 'nx'} py ny`, color: pine(), grain: 'z', uvShift: oneBoard(rng, pitch) });
    }
  }
  // Lid slats (along X) and two cleats across them.
  const lidGap = (W - 0.04 - SLAT * 7) / 6;
  for (let i = 0; i < 7; i++) {
    const z = -H + 0.02 + SLAT / 2 + i * (SLAT + lidGap);
    kit.box(wood, [0, HT - 0.019, z], [W - 0.03, 0.018, SLAT], { faces: 'py px nx pz nz', color: pine(), grain: 'x', uvShift: oneBoard(rng, pitch) });
  }
  for (const s of [-1, 1]) kit.box(wood, [s * 0.32, HT - 0.005, 0], [0.09, 0.01, W - 0.02], { faces: 'py px nx pz nz', color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch) });

  // Corner posts.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) kit.box(wood, [sx * (H - POST / 2), HT / 2 - 0.006, sz * (H - POST / 2)], [POST, HT - 0.012, POST], { bevel: 0.007, faces: 'px nx pz nz py', color: frame(), grain: 'y', uvShift: oneBoard(rng, pitch) });
  }
  // Rails and a diagonal brace per side; the brace sits a hair behind the rails so nothing is coplanar.
  const railLen = W - POST * 2;
  const braceLen = Math.hypot(railLen, HT - 0.3) - 0.02;
  const braceAngle = Math.atan2(HT - 0.3, railLen);
  for (const s of [-1, 1]) {
    for (const y of [0.035, HT - 0.07]) {
      kit.box(wood, [0, y, s * (H - RECESS / 2)], [railLen, 0.07, RECESS], { faces: `${s > 0 ? 'pz' : 'nz'} py ny`, color: frame(), grain: 'x', uvShift: oneBoard(rng, pitch) });
      kit.box(wood, [s * (H - RECESS / 2), y, 0], [RECESS, 0.07, railLen], { faces: `${s > 0 ? 'px' : 'nx'} py ny`, color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch) });
    }
    kit.box(wood, [0, HT / 2 - 0.018, s * (H - RECESS / 2 - 0.002)], [braceLen, 0.075, RECESS - 0.004], { rot: [0, 0, s * braceAngle], faces: `${s > 0 ? 'pz' : 'nz'} py ny`, color: frame(), grain: 'x', uvShift: oneBoard(rng, pitch) });
    kit.box(wood, [s * (H - RECESS / 2 - 0.002), HT / 2 - 0.018, 0], [RECESS - 0.004, 0.075, braceLen], { rot: [-s * braceAngle, 0, 0], faces: `${s > 0 ? 'px' : 'nx'} py ny`, color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch) });
  }

  // Consignment stencil on a slat, both long sides.
  const code = (inst) => `BAY ${String.fromCharCode(65 + (inst.seed % 6))}-${10 + ((inst.seed >>> 4) % 80)}`;
  // On the top slat, clear of the brace (which runs from the low left to the high right of each face).
  const y = 0.07 + SLAT / 2 + 5 * (SLAT + gap);
  kit.label(code, { at: [-0.2, y, H - RECESS + 0.001], normal: [0, 0, 1], height: 0.07, color: STENCIL.black, opacity: 0.75 });
  kit.label(code, { at: [-0.2, y, -(H - RECESS + 0.001)], normal: [0, 0, -1], height: 0.07, color: STENCIL.black, opacity: 0.75 });
}
