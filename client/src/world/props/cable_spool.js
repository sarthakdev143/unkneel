// Large wooden cable drum (1.0 x 1.5 x 1.5 m) standing on its rims, axle along
// X: two boarded flanges tied together by through-bolts, steel arbor plates
// round the spindle hole, half wound with heavy black cable. The outer layer
// stops part way across, as it was left when the pull ended, and the cut end
// hangs taped over the side. Timber chocks keep it from rolling.

import { STEEL, STENCIL, WOOD } from './lib/palette.js';

export const meta = { shading: { ao: 0.7, radius: 0.22, ground: 0.3, groundHeight: 0.3, mottle: 0.09, bleach: 0.06 } };

const RF = 0.75;
const T = 0.05;
const HX = 0.5;
/** Cable: 90 mm over the sheath, ten turns between the flanges. */
const CABLE = 0.09;
const TURNS = 10;
/** Radius to the valleys of the last full layer. */
const PACK = 0.47;

export function build(kit) {
  const rng = kit.rng;
  const wood = kit.surface('wood_planks');
  const steel = kit.surface('metal_plate');
  const sheath = kit.finish('rubber', { roughness: 0.62 });

  for (const s of [-1, 1]) {
    // Flange: boards right across the disc; the outer arris is worn round.
    const board = kit.vary(s > 0 ? WOOD.pallet : WOOD.palletGrey, 0.06);
    const profile = s > 0 ? [[RF, 0], [RF, T - 0.01], [RF - 0.01, T]] : [[RF - 0.01, 0], [RF, 0.01], [RF, T]];
    kit.lathe(wood, [s > 0 ? HX - T : -HX, RF, 0], profile, { axis: 'x', segs: 20, crease: 30, color: board, rot: [rng.range(0, Math.PI), 0, 0] });
    // Arbor plate and spindle hole.
    const face = s * HX;
    kit.cylinder(steel, [s > 0 ? face : face - 0.006, RF, 0], 0.115, 0.006, { axis: 'x', segs: 8, color: STEEL.dark, caps: s > 0 ? 'top' : 'bottom' });
    kit.cylinder(steel, [s > 0 ? face + 0.006 : face - 0.007, RF, 0], 0.046, 0.001, { axis: 'x', segs: 6, color: 0x141414, caps: s > 0 ? 'top' : 'bottom', occlude: false });
    // Through-bolts: four nuts in a ring.
    const turn = rng.range(0, 1);
    for (let i = 0; i < 4; i++) {
      const a = turn + (i * Math.PI) / 2;
      const y = RF + Math.cos(a) * 0.42;
      const z = Math.sin(a) * 0.42;
      kit.cylinder(steel, [s > 0 ? face : face - 0.016, y, z], 0.021, 0.016, { axis: 'x', segs: 5, color: kit.vary(0x6a4a36, 0.1), caps: s > 0 ? 'top' : 'bottom' });
    }
    // Chocks under the rim, fore and aft.
    for (const f of [-1, 1]) {
      const outline = f > 0 ? [[-0.4, 0.1], [-0.4, 0], [-0.14, 0]] : [[0.14, 0], [0.4, 0], [0.4, 0.1]];
      kit.extrude(wood, [s * (HX - 0.06), 0, 0], outline, 0.11, { axis: 'x', color: kit.vary(WOOD.pineDark, 0.1) });
    }
  }

  // What shows of the barrel between the turns: shadow.
  kit.lathe(sheath, [-HX + T, RF, 0], [[PACK + 0.004, 0], [PACK + 0.004, HX * 2 - T * 2]], { axis: 'x', segs: 12, color: 0x101010, capTop: false, capBottom: false, occlude: false });
  // The winding: one ring per turn, so every turn keeps its own tone and the valleys stay crisp.
  const turnRing = (x0, radius) => {
    kit.lathe(sheath, [x0, RF, 0], [[radius, 0], [radius + CABLE * 0.46, CABLE / 2], [radius, CABLE]], { axis: 'x', segs: 12, crease: 85, color: kit.vary(0x26262a, 0.12), capTop: false, capBottom: false });
  };
  // Under the unfinished layer above only the last turn of this one still shows.
  for (let i = 3; i < TURNS; i++) turnRing(-HX + T + i * CABLE, PACK);
  // The unfinished layer: four turns lying on the one below, from the -X flange.
  const upper = PACK + CABLE * 0.78;
  for (let i = 0; i < 4; i++) turnRing(-HX + T + (i + 0.02) * CABLE, upper);
  // The cut end leaves the last turn over the top, drops down the face of the winding and ends in a red cap.
  const x = -HX + T + 4.5 * CABLE;
  const rr = upper - CABLE * 0.28;
  const tail = [];
  for (const [deg, dx, dr] of [[138, -0.09, -0.03], [116, -0.085, -0.022], [94, -0.04, -0.012], [70, 0.01, -0.006], [44, 0.035, -0.012], [20, 0.045, -0.012], [2, 0.045, -0.008]]) {
    const a = (deg * Math.PI) / 180;
    tail.push([x + dx, RF + Math.sin(a) * (rr + dr + CABLE / 2), Math.cos(a) * (rr + dr + CABLE / 2)]);
  }
  kit.tube(sheath, tail, CABLE / 2, { segs: 5, color: 0x26262a });
  const end = tail[tail.length - 1];
  kit.cylinder(sheath, [end[0], end[1] - 0.05, end[2]], CABLE / 2 + 0.004, 0.06, { segs: 5, color: 0x8a2f28 });

  // Drum number, contents and the way to roll it, on both flanges.
  for (const s of [-1, 1]) {
    const face = s * (HX + 0.0015);
    kit.label((inst) => `DRUM ${1000 + (inst.seed % 8999)}`, { at: [face, RF + 0.27, 0], normal: [s, 0, 0], height: 0.1, color: STENCIL.black, opacity: 0.7 });
    kit.label((inst) => `3 X 95  ${300 + 20 * ((inst.seed >>> 4) % 20)} M`, { at: [face, RF - 0.25, 0], normal: [s, 0, 0], height: 0.07, color: STENCIL.black, opacity: 0.65 });
    kit.mark('arrow', { at: [face, RF - 0.52, 0], normal: [s, 0, 0], size: [0.34, 0.16], color: STENCIL.black, opacity: 0.6 });
    kit.mark('grime', { at: [face, 0.2, 0], normal: [s, 0, 0], size: [0.5, 0.2], opacity: 0.5 });
  }
}
