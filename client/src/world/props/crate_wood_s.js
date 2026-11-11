// Small nailed pine crate, 0.8 m cube: boarded panels set 2 cm inside a frame
// of corner posts and rails, a framed lid, stencilled lot number.

import { BOARD, boardPanel, oneBoard } from './lib/timber.js';
import { STENCIL, WOOD } from './lib/palette.js';

const S = 0.8;
const H = S / 2;
const POST = 0.07;
const RECESS = 0.02;

export function build(kit) {
  const rng = kit.rng;
  const wood = kit.surface('wood_crate');
  const pitch = BOARD.wood_crate;
  const pine = () => kit.vary(WOOD.pine, 0.07);
  const frame = () => kit.vary(WOOD.crate, 0.08);

  // Boarded panels.
  const span = S - RECESS * 2;
  for (const [axis, sign] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]]) {
    const at = axis === 'x' ? [sign * (H - RECESS - 0.006), H, 0] : [0, H, sign * (H - RECESS - 0.006)];
    const size = axis === 'x' ? [0.012, span, span] : [span, span, 0.012];
    kit.box(wood, at, size, { faces: `${sign > 0 ? 'p' : 'n'}${axis}`, color: pine(), grain: axis === 'x' ? 'z' : 'x', uvShift: boardPanel(rng, pitch, span) });
  }
  kit.box(wood, [0, S - RECESS - 0.006, 0], [span, 0.012, span], { faces: 'py', color: pine(), grain: 'x', uvShift: boardPanel(rng, pitch, span) });

  // Corner posts and the rails between them.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) kit.box(wood, [sx * (H - POST / 2), H, sz * (H - POST / 2)], [POST, S, POST], { bevel: 0.006, color: frame(), grain: 'y', uvShift: oneBoard(rng, pitch) });
  }
  const railLen = S - POST * 2;
  for (const y of [POST / 2, S - POST / 2]) {
    for (const s of [-1, 1]) {
      kit.box(wood, [0, y, s * (H - RECESS / 2)], [railLen, POST, RECESS], { faces: `${s > 0 ? 'pz' : 'nz'} py ny`, color: frame(), grain: 'x', uvShift: oneBoard(rng, pitch) });
      kit.box(wood, [s * (H - RECESS / 2), y, 0], [RECESS, POST, railLen], { faces: `${s > 0 ? 'px' : 'nx'} py ny`, color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch) });
    }
  }
  // Lid frame: two long boards over the posts, two short ones between.
  for (const s of [-1, 1]) {
    kit.box(wood, [0, S - RECESS / 2, s * (H - POST / 2)], [railLen, RECESS, POST], { faces: 'py pz nz', color: frame(), grain: 'x', uvShift: oneBoard(rng, pitch) });
    kit.box(wood, [s * (H - POST / 2), S - RECESS / 2, 0], [POST, RECESS, railLen], { faces: 'py px nx', color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch) });
  }

  // Lot number on two opposite sides, weight on a third.
  const plane = H - RECESS + 0.001;
  const lot = (inst) => `LOT ${1000 + (inst.seed % 8999)}`;
  kit.label(lot, { at: [0, 0.47, plane], normal: [0, 0, 1], height: 0.075, color: STENCIL.black, opacity: 0.8 });
  kit.label(lot, { at: [0, 0.47, -plane], normal: [0, 0, -1], height: 0.075, color: STENCIL.black, opacity: 0.8 });
  kit.label((inst) => `${18 + (inst.seed % 14)} KG`, { at: [plane, 0.3, 0.12], normal: [1, 0, 0], height: 0.05, color: STENCIL.black, opacity: 0.7 });
}
