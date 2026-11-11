// Market stall (2.4 x 2.4 x 1.6 m). A boarded plank counter along the -Z edge
// (the only part that collides: 0.9 m of cover), its top at 0.70 m carrying
// tilted trays of fruit, melons and two baskets up to the 0.9 m line. Four
// posts, eave rails, rafters and a ridge pole carry a striped canopy with
// dagged valances front and back that moves in the wind; strings of dried
// peppers and a painted board hang from the front eave.
// One model for every colour (the dyed stripes take the variant tint).

import { BOARD, boardPanel, oneBoard } from './lib/timber.js';
import { WOOD } from './lib/palette.js';
import { CLOTH_TINT, clothSlots, stripedCloth } from './lib/townCloth.js';
import { dressingSlot, looseTimberSlot, rawMesh } from './lib/townMesh.js';

export const meta = {
  variantTint: { red: CLOTH_TINT.red, blue: CLOTH_TINT.blue, canvas: CLOTH_TINT.canvas, olive: CLOTH_TINT.olive },
  shading: { ao: 0.7, radius: 0.24, ground: 0.3, groundHeight: 0.3, mottle: 0.06 },
};

const HX = 1.2;
/** Counter: front and back faces, top. */
const CZ0 = -0.795;
const CZ1 = -0.205;
const CTOP = 0.7;
const POST = 0.07;
const PX = 1.13;
const PZ = 0.73;
const EAVE = 2.14;
const RIDGE = 2.375;
const FRUIT = {
  orange: [0xc0732a, 0xb5682a, 0xc98434],
  tomato: [0x9c3024, 0x8a2a22, 0xa83c28],
};

export function build(kit) {
  const rng = kit.rng;
  const wood = kit.surface('wood_crate');
  const frame = looseTimberSlot(kit, 'wood_crate');
  const goods = dressingSlot(kit);
  const cloth = clothSlots(kit);
  const pitch = BOARD.wood_crate;
  const plank = () => kit.scale(kit.mix(WOOD.plank, WOOD.pallet, rng()), rng.range(0.82, 1.02));
  const dark = () => kit.scale(WOOD.pineDark, rng.range(0.74, 0.92));
  const cz = (CZ0 + CZ1) / 2;
  const depth = CZ1 - CZ0;

  // ---- counter ----------------------------------------------------------------------
  // Top: five planks, ends uneven.
  const pw = (depth - 0.02) / 5;
  for (let i = 0; i < 5; i++) {
    const z = CZ0 + 0.01 + pw * (i + 0.5);
    kit.box(wood, [rng.range(-0.004, 0.004), CTOP - 0.019, z], [HX * 2 - 0.012 - rng.range(0, 0.012), 0.038, pw - 0.005], {
      bevel: 0.005,
      faces: i === 0 ? 'py px nx nz ny' : i === 4 ? 'py px nx pz ny' : 'py px nx',
      color: plank(),
      grain: 'x',
      uvShift: oneBoard(rng, pitch),
    });
  }
  // Boarded front, back and ends (upright boards from the texture), with rails over them.
  const bh = CTOP - 0.038;
  for (const [z, f] of [[CZ0 + 0.022, 'nz'], [CZ1 - 0.022, 'pz']]) {
    kit.box(wood, [0, bh / 2, z], [HX * 2 - 0.05, bh, 0.02], { faces: f, color: f === 'nz' ? plank() : dark(), grain: 'y', uvShift: boardPanel(rng, pitch, HX * 2 - 0.05) });
    const s = f === 'nz' ? -1 : 1;
    for (const y of [0.06, bh - 0.05]) kit.box(wood, [0, y, z + s * 0.017], [HX * 2 - 0.03, 0.085, 0.022], { bevel: 0.004, faces: `${f} py ny`, color: dark(), grain: 'x', uvShift: oneBoard(rng, pitch) });
  }
  for (const s of [-1, 1]) {
    kit.box(wood, [s * (HX - 0.03), bh / 2, cz], [0.02, bh, depth - 0.05], { faces: s > 0 ? 'px' : 'nx', color: plank(), grain: 'y', uvShift: boardPanel(rng, pitch, depth - 0.05) });
    for (const y of [0.06, bh - 0.05]) kit.box(wood, [s * (HX - 0.014), y, cz], [0.022, 0.085, depth - 0.02], { bevel: 0.004, faces: `${s > 0 ? 'px' : 'nx'} py ny pz nz`, color: dark(), grain: 'z', uvShift: oneBoard(rng, pitch) });
  }

  // ---- goods --------------------------------------------------------------------------
  /**
   * The top of one fruit showing above its neighbours: a five-sided dome with round shading.
   * @param {ReturnType<typeof rawMesh>} raw
   */
  const dome = (raw, x, y, z, r, turn) => {
    const top = raw.v(x, y + r, z, 0, 1, 0);
    const rings = [[0.82, 0.55], [1, -0.15]].map(([k, h]) => {
      const ring = [];
      for (let i = 0; i < 5; i++) {
        const a = turn + (i / 5) * Math.PI * 2;
        const l = Math.hypot(k, Math.max(h, 0) * 0.9) || 1;
        ring.push(raw.v(x + Math.cos(a) * r * k, y + r * h, z + Math.sin(a) * r * k, (Math.cos(a) * k) / l, (Math.max(h, 0) * 0.9) / l, (Math.sin(a) * k) / l));
      }
      return ring;
    });
    for (let i = 0; i < 5; i++) {
      const j = (i + 1) % 5;
      raw.tri(top, rings[0][j], rings[0][i]);
      raw.quad(rings[0][i], rings[0][j], rings[1][j], rings[1][i]);
    }
  };
  /** A display tray propped up at the back, packed with one kind of fruit. */
  const tray = (x, kind, r) => {
    const tilt = 0.15;
    kit.push([x, CTOP, cz + 0.02], [-tilt, rng.range(-0.05, 0.05), 0]);
    const w = 0.52;
    const d = 0.36;
    const h = 0.1;
    const tone = plank();
    kit.box(wood, [0, h / 2 + 0.03, -d / 2 + 0.007], [w, h, 0.014], { faces: 'nz pz py', color: tone, grain: 'x', uvShift: oneBoard(rng, pitch) });
    kit.box(wood, [0, h / 2 + 0.03, d / 2 - 0.007], [w, h, 0.014], { faces: 'nz pz py', color: tone, grain: 'x', uvShift: oneBoard(rng, pitch) });
    for (const s of [-1, 1]) kit.box(wood, [s * (w / 2 - 0.007), h / 2 + 0.03, 0], [0.014, h, d - 0.028], { faces: 'px nx py', color: kit.scale(tone, 0.94), grain: 'z', uvShift: oneBoard(rng, pitch) });
    const palette = FRUIT[kind];
    if (!palette) {
      // Loose goods (nuts, dried fruit): a heap raked level.
      kit.pillow(goods, [0, 0.085, 0], [w - 0.04, 0.12, d - 0.04], {
        segs: 8,
        rings: 3,
        power: 3.2,
        color: kit.vary(0x9a7b50, 0.06),
        deform(p) {
          if (p[1] < 0) p[1] = -0.02;
          else p[1] *= 0.75 + 0.3 * Math.sin(p[0] * 33 + x * 7) * Math.sin(p[2] * 29 + 1);
        },
      });
      // A scoop stuck in it.
      kit.box(goods, [0.1, 0.16, 0.02], [0.07, 0.05, 0.1], { bevel: 0.01, rot: [0.5, 0.6, 0.2], color: 0x9a9c98 });
      kit.pop();
      kit.box(wood, [x, CTOP + 0.025, cz + 0.17], [w - 0.06, 0.05, 0.04], { faces: 'pz nz px nx', color: dark(), grain: 'x', uvShift: oneBoard(rng, pitch) });
      return;
    }
    // The shadow between the fruit.
    kit.box(goods, [0, 0.075, 0], [w - 0.03, 0.002, d - 0.03], { faces: 'py', color: kit.scale(palette[1], 0.28), occlude: false });
    // One packed layer in offset rows, a few more riding on top.
    const groups = palette.map(() => rawMesh());
    const step = r * 2.04;
    const rows = Math.max(1, Math.floor((d - 0.04) / (step * 0.9)));
    for (let j = 0; j < rows; j++) {
      const cols = Math.floor((w - 0.04 - (j % 2 ? step / 2 : 0)) / step);
      for (let i = 0; i < cols; i++) {
        const fx = (i - (cols - 1) / 2) * step + rng.range(-0.005, 0.005);
        const fz = (j - (rows - 1) / 2) * step * 0.9 + rng.range(-0.005, 0.005);
        dome(rng.pick(groups), fx, 0.075 + r * rng.range(0.15, 0.4), fz, r * rng.range(0.92, 1.04), rng.range(0, 6));
      }
    }
    for (let k = 0; k < 2; k++) dome(rng.pick(groups), rng.range(-w / 2 + 0.1, w / 2 - 0.1), 0.075 + r * rng.range(1.25, 1.5), rng.range(-0.08, 0.08), r * rng.range(0.95, 1.05), rng.range(0, 6));
    groups.forEach((g, i) => g.emit(kit, goods, { color: kit.vary(palette[i], 0.05) }));
    kit.pop();
    // The batten that props the back of the tray.
    kit.box(wood, [x, CTOP + 0.025, cz + 0.17], [w - 0.06, 0.05, 0.04], { faces: 'pz nz px nx', color: dark(), grain: 'x', uvShift: oneBoard(rng, pitch) });
  };
  tray(-0.86, 'orange', 0.047);
  tray(-0.3, 'tomato', 0.045);
  tray(0.26, 'nuts', 0.04);
  // Melons at the end of the counter.
  for (const [x, z, r] of [[0.74, cz - 0.08, 0.098], [0.9, cz + 0.1, 0.09]]) {
    kit.pillow(goods, [x + rng.range(-0.02, 0.02), CTOP + r * 0.94, z], [r * 2.25, r * 1.92, r * 2], { segs: 8, rings: 4, rot: [rng.range(-0.3, 0.3), rng.range(0, 3), 0], color: kit.vary(rng.pick([0x43582f, 0x4d6234, 0x39502c]), 0.06) });
  }
  // A basket of ground spice on the corner.
  const bx = 1.0;
  const bz = cz - 0.14;
  kit.lathe(wood, [bx, CTOP, bz], [[0.085, 0], [0.105, 0.012], [0.135, 0.12], [0.142, 0.132], [0.13, 0.136], [0.122, 0.11]], { segs: 9, crease: 50, capBottom: false, capTop: false, color: 0x9c7c48 });
  kit.lathe(goods, [bx, CTOP + 0.09, bz], [[0.125, 0], [0.09, 0.04], [0.04, 0.062], [0, 0.068]], { segs: 9, crease: 60, capBottom: false, capTop: false, color: 0xa87a2a });

  // ---- frame: posts, rails, rafters, ridge (not part of the cover) -----------------------
  const still = { sway: 0 };
  const timber = () => kit.scale(kit.mix(WOOD.pineDark, WOOD.palletGrey, rng.range(0, 0.6)), rng.range(0.82, 1));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      kit.box(frame, [sx * PX, EAVE / 2, sz * PZ], [POST, EAVE, POST], { ...still, bevel: 0.007, faces: 'px nx pz nz', color: timber(), grain: 'y', uvShift: oneBoard(rng, pitch) });
      // Knee brace along the eave.
      kit.box(frame, [sx * (PX - 0.2), EAVE - 0.21, sz * PZ], [0.5, 0.045, 0.04], { ...still, rot: [0, 0, -sx * 0.785], faces: 'py ny pz nz', color: timber(), grain: 'x', uvShift: oneBoard(rng, pitch) });
    }
    // End rail, king post and the two rafters of this gable.
    kit.box(frame, [sx * PX, EAVE - 0.03, 0], [0.045, 0.06, PZ * 2 - POST], { ...still, faces: 'px nx py ny', color: timber(), grain: 'z', uvShift: oneBoard(rng, pitch) });
    kit.box(frame, [sx * PX, (EAVE + RIDGE) / 2 - 0.01, 0], [0.045, RIDGE - EAVE, 0.05], { ...still, faces: 'px nx pz nz', color: timber(), grain: 'y', uvShift: oneBoard(rng, pitch) });
  }
  const run = Math.hypot(PZ + 0.07, RIDGE - EAVE);
  const rake = Math.atan2(RIDGE - EAVE, PZ + 0.07);
  for (const x of [-PX, 0, PX]) {
    for (const sz of [-1, 1]) {
      kit.box(frame, [x, (EAVE + RIDGE) / 2 - 0.012, sz * (PZ + 0.07) / 2], [0.04, 0.045, run], { ...still, rot: [sz * rake, 0, 0], faces: 'px nx py ny', color: timber(), grain: 'z', uvShift: oneBoard(rng, pitch) });
    }
  }
  for (const sz of [-1, 1]) kit.box(frame, [0, EAVE - 0.025, sz * PZ], [PX * 2 + POST, 0.05, 0.06], { ...still, faces: 'pz nz py ny px nx', color: timber(), grain: 'x', uvShift: oneBoard(rng, pitch) });
  kit.box(frame, [0, RIDGE - 0.03, 0], [HX * 2 - 0.04, 0.05, 0.05], { ...still, faces: 'pz nz py ny px nx', color: timber(), grain: 'x', uvShift: oneBoard(rng, pitch) });

  // ---- canopy -----------------------------------------------------------------------------
  const eaveZ = 0.8;
  const eaveY = EAVE + 0.012;
  const ridgeY = RIDGE + 0.012;
  const half = Math.hypot(eaveZ, ridgeY - eaveY);
  const shift = [rng.range(0, 4), rng.range(0, 4)];
  const phase = rng.range(0, 6);
  stripedCloth(kit, cloth, {
    stripes: 8,
    nu: 1,
    nv: 6,
    width: HX * 2,
    length: half * 2,
    uvShift: shift,
    at(u, v) {
      // From the front eave over the ridge to the back eave, slack between the supports.
      const t = Math.abs(v - 0.5) * 2;
      const sag = Math.sin(Math.PI * t) * (0.022 + 0.014 * Math.sin(u * 13 + phase + (v > 0.5 ? 2 : 0)));
      return [HX - 2 * HX * u, ridgeY + (eaveY - ridgeY) * t - sag, (v - 0.5) * 2 * eaveZ];
    },
    sway: (u, v) => 0.4 * Math.sin(Math.PI * Math.abs(v - 0.5) * 2),
  });
  for (const s of [-1, 1]) {
    stripedCloth(kit, cloth, {
      stripes: 8,
      nu: 2,
      nv: 1,
      width: HX * 2,
      length: 0.17,
      uvShift: [shift[0], shift[1] + (s > 0 ? half * 2 : -0.17)],
      at(u, v) {
        const uu = s < 0 ? u : 1 - u;
        const dag = 1 - Math.abs(((uu * 8) % 1) - 0.5) * 2;
        return [-HX + 2 * HX * uu, eaveY - v * (0.1 + 0.07 * dag), s * (eaveZ + 0.004 + 0.008 * v)];
      },
      sway: (u, v) => 0.85 * v,
    });
  }

  // ---- hanging from the front eave ------------------------------------------------------------
  // Strings of dried peppers.
  for (const x of [-0.72, 0.92]) {
    const len = rng.range(0.28, 0.4);
    const top = EAVE - 0.06;
    const phase = rng.range(0, 6);
    // Knobbly: the peppers stand out of the string in tiers.
    const tiers = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      tiers.push([k === 0 ? 0 : (k % 2 ? 0.046 : 0.024) * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, t * 1.25))) * rng.range(0.85, 1.1), t * len]);
    }
    tiers.push([0.006, len + 0.012]);
    kit.lathe(goods, [x, top - len - 0.03, -PZ - 0.01], tiers, {
      segs: 5,
      crease: 80,
      capTop: false,
      capBottom: false,
      rot: [0, phase, 0],
      color: kit.vary(rng.pick([0x6e2219, 0x7a2a1c, 0x5e2420]), 0.06),
      sway: (px, py) => 0.35 * Math.min(1, Math.max(0, (top - py) / len)),
    });
    kit.box(goods, [x, top - 0.012, -PZ - 0.01], [0.006, 0.05, 0.006], { sway: 0, faces: 'px nx pz nz', color: 0x8a7a58, occlude: false });
  }
  // Painted board on two cords.
  const by = EAVE - 0.24;
  kit.box(frame, [0.18, by, -PZ - 0.012], [0.74, 0.2, 0.018], { ...still, bevel: 0.004, faces: 'nz pz py ny px nx', color: 0x3e4a3c, grain: 'x', uvShift: oneBoard(rng, pitch) });
  for (const x of [-0.12, 0.48]) kit.box(frame, [x, EAVE - 0.095, -PZ - 0.012], [0.006, 0.09, 0.006], { ...still, faces: 'px nx pz nz', color: 0x8a7a58, occlude: false });
  kit.label((inst) => ['FRUIT & SPICE', 'FRESH DAILY', 'DATES - FIGS - TEA', 'MELON 2 A KILO'][inst.seed % 4], { at: [0.18, by, -PZ - 0.0215], normal: [0, 0, -1], height: 0.085, maxWidth: 0.66, color: 0xd8cfb4, opacity: 0.85 });
}
