// Short traffic bollard (0.25 x 0.9 x 0.25 m): a 194 mm steel tube on a bolted
// base flange, filled to the brim with concrete, painted safety yellow with a
// white retro-reflective band. The paint is scuffed where bumpers found it
// and rust creeps up from the flange weld.

import { STEEL } from './lib/palette.js';

export const meta = { shading: { ao: 0.5, radius: 0.12, ground: 0.42, groundHeight: 0.26, mottle: 0.09 } };

const R = 0.097;
const TOP = 0.9;
const YELLOW = 0xa2802c;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');
  const concrete = kit.surface('concrete');
  const paint = () => kit.vary(YELLOW, 0.04);

  // Base flange with four anchor bolts.
  kit.cylinder(steel, [0, 0, 0], 0.124, 0.014, { segs: 10, bevel: 0.003, color: kit.scale(YELLOW, 0.72), caps: 'top' });
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    kit.cylinder(steel, [Math.cos(a) * 0.111, 0.014, Math.sin(a) * 0.111], 0.009, 0.009, { segs: 6, color: STEEL.rust, rot: [0, rng.range(0, 1), 0] });
  }

  // Tube: weld fillet, lower wall, band, upper wall, rolled rim. Each length is its own ring of
  // vertices, so the dirt stays low and the band keeps a crisp edge.
  const b0 = 0.63;
  const b1 = 0.76;
  kit.lathe(steel, [0, 0, 0], [[R + 0.011, 0.014], [R + 0.002, 0.024], [R, 0.034]], { segs: 10, crease: 60, color: 0x6b4a2c, capTop: false, capBottom: false });
  kit.lathe(steel, [0, 0, 0], [[R, 0.034], [R, 0.2], [R, b0]], { segs: 10, color: paint(), capTop: false, capBottom: false });
  kit.lathe(steel, [0, 0, 0], [[R + 0.0015, b0], [R + 0.0015, b1]], { segs: 10, color: 0xd6d2c4, capTop: false, capBottom: false });
  kit.lathe(steel, [0, 0, 0], [[R, b1], [R, TOP - 0.008], [R - 0.004, TOP], [R - 0.011, TOP], [R - 0.011, TOP - 0.01]], { segs: 10, crease: 40, color: paint(), capTop: false, capBottom: false });
  // The fill, trowelled to a low dome.
  kit.lathe(concrete, [0, 0, 0], [[R - 0.011, TOP - 0.009], [0.06, TOP + 0.001], [0.028, TOP + 0.006], [0.0005, TOP + 0.007]], { segs: 10, crease: 80, color: 0x9d9b93, capTop: false, capBottom: false });

  // Bumper scuffs and the rust that runs from them.
  const a = rng.range(0, Math.PI * 2);
  for (const [da, y, h] of [[0, 0.5, 0.26], [2.3, 0.34, 0.2]]) {
    const n = [Math.cos(a + da), 0, Math.sin(a + da)];
    kit.mark('rust_streak', { at: [n[0] * (R + 0.001), y, n[2] * (R + 0.001)], normal: n, size: [0.05, h], opacity: 0.55 });
  }
}
