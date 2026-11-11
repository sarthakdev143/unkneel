// Chest-high export crate (1.5 m cube) on three skids: sheathed panels in a
// frame of posts, rails and centre battens, two steel bands strapped over the
// lid, handling marks stencilled on the sides.

import { BOARD, boardPanel, oneBoard } from './lib/timber.js';
import { STEEL, STENCIL, WOOD } from './lib/palette.js';

const S = 1.5;
const H = S / 2;
const SKID = 0.1;
const POST = 0.09;
const RECESS = 0.02;

export const meta = { shading: { ao: 0.6, radius: 0.24 } };

export function build(kit) {
  const rng = kit.rng;
  const wood = kit.surface('wood_crate');
  const steel = kit.surface('metal_plate');
  const pitch = BOARD.wood_crate;
  const sheath = () => kit.vary(0xa08a66, 0.07);
  const frame = () => kit.vary(WOOD.crate, 0.08);
  const body = S - SKID;
  const mid = SKID + body / 2;

  // Skids.
  for (const z of [-0.56, 0, 0.56]) kit.box(wood, [0, SKID / 2, z], [S - 0.02, SKID, 0.1], { bevel: 0.01, color: kit.vary(WOOD.pineDark, 0.08), grain: 'x', uvShift: oneBoard(rng, pitch) });
  kit.box(wood, [0, SKID + 0.01, 0], [S - 0.06, 0.02, S - 0.06], { faces: 'ny', color: 0x4a3c2c });

  // Sheathing: boards run up the sides and along the lid.
  const span = S - RECESS * 2;
  for (const [axis, sign] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]]) {
    const at = axis === 'x' ? [sign * (H - RECESS - 0.006), mid, 0] : [0, mid, sign * (H - RECESS - 0.006)];
    const size = axis === 'x' ? [0.012, body, span] : [span, body, 0.012];
    kit.box(wood, at, size, { faces: `${sign > 0 ? 'p' : 'n'}${axis}`, color: sheath(), grain: 'y', uvShift: boardPanel(rng, pitch, span) });
  }
  kit.box(wood, [0, S - RECESS - 0.006, 0], [span, 0.012, span], { faces: 'py', color: sheath(), grain: 'x', uvShift: boardPanel(rng, pitch, span) });

  // Frame: posts, rails, a centre batten on every side.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) kit.box(wood, [sx * (H - POST / 2), mid, sz * (H - POST / 2)], [POST, body, POST], { bevel: 0.008, color: frame(), grain: 'y', uvShift: oneBoard(rng, pitch) });
  }
  const railLen = S - POST * 2;
  for (const s of [-1, 1]) {
    for (const y of [SKID + POST / 2, S - POST / 2]) {
      kit.box(wood, [0, y, s * (H - RECESS / 2)], [railLen, POST, RECESS], { faces: `${s > 0 ? 'pz' : 'nz'} py ny`, color: frame(), grain: 'x', uvShift: oneBoard(rng, pitch) });
      kit.box(wood, [s * (H - RECESS / 2), y, 0], [RECESS, POST, railLen], { faces: `${s > 0 ? 'px' : 'nx'} py ny`, color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch) });
    }
    const battenH = body - POST * 2;
    kit.box(wood, [0, mid, s * (H - RECESS / 2)], [POST, battenH, RECESS], { faces: `${s > 0 ? 'pz' : 'nz'} px nx`, color: frame(), grain: 'y', uvShift: oneBoard(rng, pitch) });
    kit.box(wood, [s * (H - RECESS / 2), mid, 0], [RECESS, battenH, POST], { faces: `${s > 0 ? 'px' : 'nx'} pz nz`, color: frame(), grain: 'y', uvShift: oneBoard(rng, pitch) });
    // Lid frame.
    kit.box(wood, [0, S - RECESS / 2, s * (H - POST / 2)], [railLen, RECESS, POST], { faces: 'py pz nz', color: frame(), grain: 'x', uvShift: oneBoard(rng, pitch) });
    kit.box(wood, [s * (H - POST / 2), S - RECESS / 2, 0], [POST, RECESS, railLen], { faces: 'py px nx', color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch) });
  }
  kit.box(wood, [0, S - RECESS / 2, 0], [POST, RECESS, railLen], { faces: 'py px nx', color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch) });

  // Steel banding: two straps down both X faces and over the lid, with crimped seals.
  const band = { color: STEEL.band, grain: 'y' };
  for (const z of [-0.38, 0.38]) {
    for (const s of [-1, 1]) kit.box(steel, [s * (H + 0.0005), mid, z], [0.003, body, 0.032], { ...band, faces: `${s > 0 ? 'px' : 'nx'} pz nz` });
    kit.box(steel, [0, S + 0.0005, z], [S, 0.003, 0.032], { ...band, grain: 'x', faces: 'py pz nz' });
    kit.box(steel, [H + 0.003, SKID + 0.62 + (z > 0 ? 0.2 : 0), z], [0.008, 0.05, 0.04], { color: STEEL.galvanised, bevel: 0.002 });
  }

  // Handling marks.
  const plane = H - RECESS + 0.001;
  for (const s of [-1, 1]) {
    kit.label('THIS SIDE UP', { at: [s * -0.33, 1.2, s * plane], normal: [0, 0, s], height: 0.075, color: STENCIL.black, opacity: 0.8 });
    kit.mark('arrow', { at: [s * 0.38, 1.16, s * plane], normal: [0, 0, s], up: [-s, 0, 0], size: [0.26, 0.15], color: STENCIL.black, opacity: 0.8 });
    kit.mark('arrow', { at: [s * 0.56, 1.16, s * plane], normal: [0, 0, s], up: [-s, 0, 0], size: [0.26, 0.15], color: STENCIL.black, opacity: 0.8 });
    kit.label((inst) => `GR WT ${380 + (inst.seed % 240)} KG`, { at: [s * -0.33, 0.52, s * plane], normal: [0, 0, s], height: 0.06, color: STENCIL.black, opacity: 0.7 });
    kit.label((inst) => `DEPOT ${1 + (inst.seed % 9)} / LOT ${2000 + ((inst.seed >>> 5) % 7000)}`, { at: [s * 0.36, 0.36, s * plane], normal: [0, 0, s], height: 0.05, color: STENCIL.black, opacity: 0.7 });
  }
}
