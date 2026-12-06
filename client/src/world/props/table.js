// Heavy work table (1.6 x 0.78 x 0.8 m): a top of six thick boards on square
// legs, aprons all round, an H stretcher near the floor. On it: a stack of
// forms, a manila folder, a chipped enamel mug and a pencil.

import { BOARD, oneBoard } from './lib/timber.js';
import { WOOD } from './lib/palette.js';
import { dressingSlot } from './lib/townMesh.js';

export const meta = { shading: { ao: 0.7, radius: 0.2, ground: 0.26, groundHeight: 0.2, mottle: 0.06 } };

const L = 1.596;
const TOP = 0.776;
const TOP_T = 0.044;
const BOARD_W = 0.125;
const LEG = 0.085;
const LEG_X = 0.715;
const LEG_Z = 0.3275;
const PAPER = [0xd9d3c2, 0xcfc8b4, 0xdcd8cc, 0xc9c2ac];

export function build(kit) {
  const rng = kit.rng;
  const wood = kit.surface('wood_crate');
  const pitch = BOARD.wood_crate;
  const oiled = () => kit.scale(kit.mix(WOOD.plank, WOOD.pineDark, rng.range(0.1, 0.8)), rng.range(0.84, 1.04));
  const frame = () => kit.scale(WOOD.pineDark, rng.range(0.8, 0.96));
  const under = TOP - TOP_T;

  // Top: six boards with hairline gaps, ends a little uneven.
  for (let i = 0; i < 6; i++) {
    const z = -2.5 * (BOARD_W + 0.006) + i * (BOARD_W + 0.006);
    const edge = i === 0 || i === 5;
    kit.box(wood, [rng.range(-0.003, 0.003), TOP - TOP_T / 2, z], [L - rng.range(0, 0.01), TOP_T, BOARD_W], {
      bevel: 0.005,
      faces: edge ? 'py px nx pz nz ny' : 'py px nx pz nz',
      color: oiled(),
      grain: 'x',
      uvShift: oneBoard(rng, pitch),
    });
  }
  kit.box(wood, [0, under - 0.001, 0], [1.5, 0.002, 0.72], { faces: 'ny', color: 0x3a2f24, occlude: false });

  // Legs.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      kit.box(wood, [sx * LEG_X, under / 2, sz * LEG_Z], [LEG, under, LEG], { bevel: 0.008, faces: 'px nx pz nz', color: frame(), grain: 'y', uvShift: oneBoard(rng, pitch) });
    }
  }
  // Aprons, set back from the faces of the legs.
  const out = LEG / 2 - 0.026;
  for (const s of [-1, 1]) {
    kit.box(wood, [0, under - 0.052, s * (LEG_Z + out)], [LEG_X * 2 - LEG, 0.104, 0.028], { faces: 'pz nz ny', color: frame(), grain: 'x', uvShift: oneBoard(rng, pitch) });
    kit.box(wood, [s * (LEG_X + out), under - 0.052, 0], [0.028, 0.104, LEG_Z * 2 - LEG], { faces: 'px nx ny', color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch) });
    // Foot rails of the H stretcher (a thin brace, 2026-12-07: not cover, so not part of the
    // collision - a round under the table passes it).
    kit.box(wood, [s * LEG_X, 0.15, 0], [0.036, 0.072, LEG_Z * 2 - LEG], { bevel: 0.004, faces: 'px nx py ny', color: frame(), grain: 'z', uvShift: oneBoard(rng, pitch), solid: false });
  }
  kit.box(wood, [0, 0.15, 0], [LEG_X * 2 - 0.036, 0.06, 0.04], { bevel: 0.004, faces: 'pz nz py ny', color: frame(), grain: 'x', uvShift: oneBoard(rng, pitch), solid: false });

  // ---- what was left on it ----------------------------------------------------
  const paint = dressingSlot(kit);
  const sheet = (x, z, yaw, lift, color, size = [0.21, 0.297]) => {
    kit.box(paint, [x, TOP + 0.0012 + lift, z], [size[0], 0.0012, size[1]], { rot: [0, yaw, 0], faces: 'py', color, occlude: false });
  };
  // A squared-up stack of forms with the top ones knocked askew.
  const px = rng.range(-0.42, -0.2);
  const pz = rng.range(-0.08, 0.1);
  const yaw = rng.range(-0.3, 0.3);
  kit.box(paint, [px, TOP + 0.007, pz], [0.212, 0.014, 0.299], { rot: [0, yaw, 0], faces: 'py px nx pz nz', color: 0xc4bda8 });
  sheet(px + 0.012, pz - 0.008, yaw + 0.11, 0.0142, PAPER[0]);
  sheet(px - 0.02, pz + 0.014, yaw - 0.2, 0.0156, PAPER[2]);
  kit.label('WORK ORDER', { at: [px - 0.02, TOP + 0.0182, pz + 0.014], normal: [0, 1, 0], up: [Math.sin(yaw - 0.2 + Math.PI), 0, Math.cos(yaw - 0.2 + Math.PI)], height: 0.017, maxWidth: 0.16, color: 0x2a2a2c, opacity: 0.7 });
  // Loose sheets and a folder.
  sheet(rng.range(0.02, 0.2), rng.range(-0.2, -0.05), rng.range(-0.9, 0.9), 0, PAPER[1]);
  sheet(rng.range(0.25, 0.5), rng.range(0.05, 0.2), rng.range(-0.6, 0.6), 0, PAPER[3]);
  const fx = rng.range(0.1, 0.3);
  kit.box(paint, [fx, TOP + 0.003, 0.12], [0.24, 0.005, 0.32], { rot: [0, rng.range(-0.25, 0.25) + Math.PI / 2, 0], faces: 'py px nx pz nz', color: 0xb1915a });
  // Enamel mug: white, the lip and handle worn dark.
  const mx = rng.range(-0.62, -0.5);
  const mz = rng.range(-0.26, 0.2);
  kit.lathe(paint, [mx, TOP, mz], [[0.035, 0], [0.04, 0.006], [0.0412, 0.089], [0.037, 0.089], [0.036, 0.062]], { segs: 8, crease: 50, capBottom: false, capTop: false, color: 0xd6d2c6 });
  kit.cylinder(paint, [mx, TOP + 0.062, mz], 0.0362, 0.001, { segs: 8, caps: 'top', color: 0x2a1d14, occlude: false });
  const ha = rng.range(0, Math.PI * 2);
  const hx = Math.cos(ha);
  const hz = Math.sin(ha);
  kit.tube(paint, [[0.038, 0.072], [0.062, 0.071], [0.068, 0.046], [0.058, 0.022], [0.038, 0.02]].map(([r, y]) => [mx + hx * r, TOP + y, mz + hz * r]), 0.0048, { segs: 4, caps: false, color: 0xc9c5b8 });
  // Pencil.
  const a = rng.range(0, Math.PI);
  kit.cylinder(paint, [rng.range(-0.1, 0.1), TOP + 0.0042, rng.range(0.2, 0.3)], 0.0042, 0.172, { axis: 'x', rot: [0, a, 0], segs: 5, color: 0xc49a2c });
}
