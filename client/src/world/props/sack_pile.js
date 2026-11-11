// Heaped burlap grain sacks (1.4 x 0.7 x 1.0 m), three layers: four on the
// ground, two laid across them, one thrown on top and one slumped against the
// heap. Every sack is a stuffed pillow that sags over what carries it and
// presses into its neighbours, so the joints read as creases. Two heaps
// (mirror images) so a row of them does not repeat.

import { STENCIL } from './lib/palette.js';

export const meta = { shapes: 2, shading: { ao: 0.85, radius: 0.16, ground: 0.34, groundHeight: 0.2, mottle: 0.1, bleach: 0.08 } };

const JUTE = [0xa89468, 0x9d8a5e, 0xb09c72, 0x97865c, 0xa39066, 0x8f8058];

export function build(kit, opts) {
  const rng = kit.rng;
  const cloth = kit.surface('sandbag');
  const flip = opts.shape === 1 ? -1 : 1;
  // Whatever shows in the corner of a joint is more sack, in shadow.
  kit.box(cloth, [0, 0.19, 0], [1.0, 0.36, 0.6], { faces: 'px nx pz nz py', color: 0x5d4f39, occlude: false });

  /**
   * One sack: `len` along its own X before the yaw, lying on y0.
   * sag: how far the ends droop (metres); lean: roll about its length.
   */
  const sack = (x, y0, z, len, w, h, yaw, o = {}) => {
    const sag = o.sag ?? 0.012;
    kit.pillow(cloth, [flip * x, y0 + h / 2, z], [len, h, w], {
      segs: 8,
      rings: 4,
      power: o.power ?? 4.2,
      rot: [o.lean ?? rng.range(-0.02, 0.02), flip * yaw + rng.range(-0.03, 0.03), flip * (o.tip ?? rng.range(-0.02, 0.02))],
      color: kit.vary(rng.pick(JUTE), 0.07),
      deform(p) {
        const along = p[0] / (len / 2);
        const across = p[2] / (w / 2);
        // Sewn corners: pull the four corners out into ears, so the sack is a rectangle, not a cushion.
        const ear = 1 + 0.2 * Math.abs(along * across);
        p[0] *= ear;
        p[2] *= ear;
        // Grain settles: flat underneath, a belly in the middle, the sewn ends pinched and drooping.
        if (p[1] < 0) p[1] *= 0.8;
        p[2] *= 1 + 0.05 * (1 - along * along);
        p[1] *= 1 - 0.12 * along * along;
        p[1] -= sag * along * along;
      },
    });
  };

  // Ground layer: two by two, along the heap.
  sack(-0.35, 0, -0.25, 0.73, 0.52, 0.285, 0.02);
  sack(0.35, 0, -0.25, 0.72, 0.52, 0.275, -0.03);
  sack(-0.35, 0, 0.25, 0.72, 0.52, 0.275, 0.03);
  sack(0.35, 0, 0.25, 0.73, 0.52, 0.285, -0.02);
  // Second layer: two laid across, leaving a ledge of the ground layer at one end.
  sack(-0.4, 0.225, -0.01, 0.9, 0.52, 0.28, Math.PI / 2 + 0.04, { sag: 0.03 });
  sack(0.1, 0.225, 0.02, 0.88, 0.5, 0.27, Math.PI / 2 - 0.06, { sag: 0.03 });
  // Top: one sack thrown down along the heap.
  sack(-0.15, 0.44, 0.01, 0.78, 0.5, 0.25, 0.12, { sag: 0.035, power: 3.4 });
  // And one that slid off, propped against the second layer.
  sack(0.5, 0.19, 0.04, 0.76, 0.36, 0.25, Math.PI / 2 + 0.1, { tip: -0.55, sag: 0.02, power: 3.4 });

  // The miller's mark on the top sack.
  kit.label((inst) => `MILL ${3 + (inst.seed % 6)}  50 KG`, { at: [flip * -0.15, 0.693, 0.01], normal: [0, 1, 0], up: [-0.12 * flip, 0, -1], height: 0.07, maxWidth: 0.4, color: STENCIL.black, opacity: 0.55 });
}
