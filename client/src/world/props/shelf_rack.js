// Warehouse pallet racking bay (2.7 x 3.0 x 1.0 m): two blue upright frames
// with their bracing and foot plates, orange box beams at two levels, and
// three levels of pallets (floor, first and second beam) loaded with strapped
// cartons and shrink-wrapped stacks. Lean on purpose: the maps use dozens.

import { PAINT, STENCIL, WOOD } from './lib/palette.js';

export const meta = { shapes: 2, shading: { ao: 0.6, radius: 0.3, ground: 0.3, groundHeight: 0.3, mottle: 0.05, bleach: 0.03 } };

const W = 2.7;
const D = 1.0;
const H = 3.0;
const POST = [0.09, 0.07];
const PX = W / 2 - POST[0] / 2;
const PZ = D / 2 - POST[1] / 2;
const LEVELS = [1.08, 2.08];
const BEAM = 0.11;
const BLUE = PAINT.blue;
const ORANGE = 0xb9642a;
const CARTON = [0xa9875a, 0x9c7c52, 0xb39263, 0x8f7550];
const WRAP = [0x8d979b, 0x828c91, 0x989d99];

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');
  const wood = kit.surface('wood_planks');
  // Cartons and film on a plain matt surface: racks stand indoors, and surfaces take the baked light.
  const goods = kit.surface('plaster');

  // ---- upright frames -----------------------------------------------------------
  for (const sx of [-1, 1]) {
    const x = sx * PX;
    for (const sz of [-1, 1]) {
      kit.box(steel, [x, H / 2, sz * PZ], [POST[0], H, POST[1]], { faces: `px nx ${sz > 0 ? 'pz' : 'nz'} ${sz > 0 ? 'nz' : 'pz'}`, color: kit.vary(BLUE, 0.05), grain: 'y' });
      kit.box(steel, [x, 0.005, sz * (PZ - 0.01)], [0.13, 0.01, 0.11], { faces: `py ${sx > 0 ? 'nx' : 'px'} ${sz > 0 ? 'pz' : 'nz'}`, color: kit.scale(BLUE, 0.8) });
    }
    // Bracing between the front and back post: horizontals and one zig-zag of diagonals.
    const span = D - POST[1] * 2;
    const ys = [0.16, 0.92, 1.68, 2.44, 2.92];
    for (const y of [ys[0], ys[4]]) kit.box(steel, [x, y, 0], [0.03, 0.045, span], { faces: 'px nx py ny', color: kit.scale(BLUE, 0.9) });
    for (let i = 0; i < 4; i++) {
      const dy = ys[i + 1] - ys[i];
      const len = Math.hypot(span, dy);
      const a = Math.atan2(dy, span) * (i % 2 ? -1 : 1);
      kit.box(steel, [x, (ys[i] + ys[i + 1]) / 2, 0], [0.028, 0.04, len], { rot: [-a, 0, 0], faces: 'px nx', color: kit.scale(BLUE, 0.9) });
    }
  }

  // ---- beams with their connector plates -------------------------------------------
  const clear = W - POST[0] * 2;
  for (const y of LEVELS) {
    for (const sz of [-1, 1]) {
      const z = sz * (D / 2 - 0.028);
      kit.box(steel, [0, y - BEAM / 2, z], [clear, BEAM, 0.05], { faces: `${sz > 0 ? 'pz' : 'nz'} py ny`, color: kit.vary(ORANGE, 0.05), grain: 'x' });
      for (const sx of [-1, 1]) kit.box(steel, [sx * (clear / 2 - 0.004), y - BEAM / 2 - 0.02, sz * (D / 2 - 0.002)], [0.008, BEAM + 0.09, 0.004], { faces: `${sz > 0 ? 'pz' : 'nz'}`, color: kit.scale(ORANGE, 0.85), occlude: false });
    }
  }

  // ---- loads -------------------------------------------------------------------------
  /** A pallet reduced to what shows between rack and load: the deck and three rows of blocks. */
  const pallet = (cx, y0, tone) => {
    const c = kit.scale(kit.mix(WOOD.pallet, WOOD.palletGrey, rng()), tone);
    kit.box(wood, [cx, y0 + 0.133, 0], [1.16, 0.024, 0.96], { faces: 'px nx pz nz py', color: c, grain: 'x' });
    for (const dx of [-0.52, 0, 0.52]) kit.box(wood, [cx + dx, y0 + 0.06, 0], [0.12, 0.12, 0.96], { faces: dx === 0 ? 'pz nz' : `pz nz ${dx > 0 ? 'px' : 'nx'}`, color: kit.scale(c, 0.9), grain: 'z' });
    return y0 + 0.145;
  };
  /** A hairline of shadow or tape on a face of a block: `axis` is the face normal's axis. */
  const line = (at, size, color) => kit.box(goods, at, size, { faces: size[2] < 0.002 ? (at[2] > 0 ? 'pz' : 'nz') : at[0] > size[3] ? 'px' : 'nx', color, occlude: false });
  /** Cartons: courses of boxes stacked in columns, taped; the top course is often incomplete. */
  const cartons = (cx, y0, room) => {
    const full = room > 0.62 ? 2 : 1;
    const n = rng.pick([2, 3]);
    const h = Math.min(0.31, (room - 0.03) / (full + 1));
    const depth = 0.9 + rng.range(-0.03, 0.02);
    const w = 1.1;
    const tone = kit.vary(rng.pick(CARTON), 0.06);
    const top = y0 + h * full;
    kit.box(goods, [cx, y0 + (h * full) / 2, 0], [w, h * full, depth], { faces: 'px nx pz nz py', color: tone });
    const SEAM = 0x33291c;
    const TAPE = 0xc2b48e;
    for (const sz of [-1, 1]) {
      const z = sz * (depth / 2 + 0.0008);
      // Joints between the courses and between the columns, tape down every box.
      for (let c = 1; c < full; c++) line([cx, y0 + h * c, z], [w - 0.02, 0.006, 0.001, 0], SEAM);
      for (let i = 1; i < n; i++) line([cx - w / 2 + (w / n) * i, y0 + (h * full) / 2, z], [0.006, h * full - 0.016, 0.001, 0], SEAM);
    }
    for (const sx of [-1, 1]) for (let c = 1; c < full; c++) line([cx + sx * (w / 2 + 0.0008), y0 + h * c, 0], [0.001, 0.006, depth - 0.02, cx], SEAM);
    // Top course: some of the boxes, set down a little askew.
    const keep = rng.int(n - 1, n);
    const from = rng.chance(0.5) ? 0 : n - keep;
    const bw = (w / n) * keep;
    const bx = cx - w / 2 + (w / n) * from + bw / 2 + rng.range(-0.008, 0.008);
    kit.box(goods, [bx, top + h / 2, rng.range(-0.015, 0.015)], [bw - 0.01, h - 0.004, depth - 0.02], { faces: 'px nx pz nz py', color: kit.vary(tone, 0.07) });
    for (const sz of [-1, 1]) {
      for (let i = 0; i < keep; i++) line([bx - bw / 2 + (bw / keep) * (i + 0.5), top + h - 0.05, sz * (depth / 2 - 0.009)], [0.05, 0.085, 0.001, 0], TAPE);
      for (let i = 1; i < keep; i++) line([bx - bw / 2 + (bw / keep) * i, top + h / 2, sz * (depth / 2 - 0.009)], [0.006, h - 0.02, 0.001, 0], SEAM);
    }
    return top + h;
  };
  /** A shrink-wrapped stack: one soft-edged block under film, its overlaps and the banding. */
  const wrapped = (cx, y0, room) => {
    const h = Math.min(room - 0.04, rng.range(0.52, 0.8));
    const c = kit.vary(rng.pick(WRAP), 0.05);
    kit.box(goods, [cx, y0 + h / 2, 0], [1.12, h, 0.92], { bevel: 0.03, faces: 'px nx pz nz py', color: c });
    for (const sz of [-1, 1]) {
      for (const f of [0.34, 0.68]) line([cx, y0 + h * f + rng.range(-0.03, 0.03), sz * 0.4608], [1.06, 0.035, 0.001, 0], kit.scale(c, 0.86));
      for (const dx of [-0.3, 0.3]) line([cx + dx, y0 + h / 2, sz * 0.4612], [0.028, h - 0.05, 0.001, 0], 0x25272a);
    }
    for (const dx of [-0.3, 0.3]) kit.box(goods, [cx + dx, y0 + h + 0.0008, 0], [0.028, 0.001, 0.87], { faces: 'py', color: 0x25272a, occlude: false });
    return y0 + h;
  };

  const floors = [0, ...LEVELS];
  floors.forEach((y0, level) => {
    const room = (level < 2 ? LEVELS[level] - BEAM : H) - y0 - 0.16;
    for (const sx of [-1, 1]) {
      // An odd bay stands empty now and then; the floor always carries its load.
      if (level > 0 && rng.chance(0.12)) continue;
      const cx = sx * 0.63 + rng.range(-0.015, 0.015);
      const deck = pallet(cx, y0, level === 0 ? 0.86 : 1);
      if (rng.chance(0.42)) wrapped(cx, deck, room);
      else cartons(cx, deck, room);
    }
  });

  // ---- markings -----------------------------------------------------------------------
  const bay = (inst) => `${String.fromCharCode(65 + (inst.seed % 6))}${1 + ((inst.seed >>> 3) % 8)}-0${1 + ((inst.seed >>> 6) % 6)}`;
  for (const sz of [-1, 1]) {
    kit.label(bay, { at: [sz * -0.9, LEVELS[0] - BEAM / 2, sz * (D / 2 - 0.002)], normal: [0, 0, sz], height: 0.065, color: STENCIL.black, opacity: 0.8 });
    kit.label('MAX 1000 KG PER LEVEL', { at: [sz * 0.55, LEVELS[1] - BEAM / 2, sz * (D / 2 - 0.002)], normal: [0, 0, sz], height: 0.04, color: STENCIL.black, opacity: 0.7 });
  }
}
