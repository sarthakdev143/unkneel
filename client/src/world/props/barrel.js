// 200 litre steel drum (0.6 x 0.9 x 0.6 m): rolled chimes top and bottom, two
// rolling hoops, a recessed head with a large and a small bung, a stencilled
// contents line. One model for every paint variant.

import { PAINT, STENCIL } from './lib/palette.js';

export const meta = {
  variantTint: { blue: PAINT.blue, red: PAINT.red, rust: 0x8a5334, olive: PAINT.olive },
  shading: { ao: 0.6, radius: 0.14, ground: 0.34, groundHeight: 0.22, mottle: 0.07 },
};

const R = 0.284;
const CHIME = 0.297;
const HOOP = 0.294;

export function build(kit) {
  const rng = kit.rng;
  const body = kit.surface('painted_metal', { tinted: true });
  // Shell profile from the ground up: chime, wall, two hoops, chime, then in and down to the head.
  // (The maps stand dozens of these: 14 sides, and no turn-under at the chime that rests on the ground.)
  const profile = [
    [CHIME, 0],
    [CHIME, 0.014],
    [R, 0.034],
    [R, 0.28],
    [HOOP, 0.295],
    [R, 0.31],
    [R, 0.59],
    [HOOP, 0.605],
    [R, 0.62],
    [R, 0.866],
    [CHIME, 0.888],
    [CHIME - 0.006, 0.9],
    [CHIME - 0.02, 0.9],
    [CHIME - 0.026, 0.876],
    [0.012, 0.874],
  ];
  kit.lathe(body, [0, 0, 0], profile, { segs: 14, crease: 42, color: 0xffffff, capBottom: false, capTop: true });
  // Bungs: a 2-inch and a 3/4-inch plug standing in the head.
  const a = rng.range(0, Math.PI * 2);
  kit.cylinder(body, [Math.cos(a) * 0.19, 0.874, Math.sin(a) * 0.19], 0.037, 0.016, { segs: 7, caps: 'top', color: 0xb9b9b4 });
  kit.cylinder(body, [Math.cos(a) * 0.19, 0.89, Math.sin(a) * 0.19], 0.018, 0.006, { segs: 5, caps: 'top', color: 0x8f8f8a });
  kit.cylinder(body, [-Math.cos(a) * 0.2, 0.874, -Math.sin(a) * 0.2], 0.02, 0.012, { segs: 5, caps: 'top', color: 0xb9b9b4 });

  // Contents line and batch between the hoops, on two sides.
  for (const side of [0, Math.PI]) {
    const ang = a + 1.2 + side;
    const n = [Math.cos(ang), 0, Math.sin(ang)];
    kit.label((inst) => `GRADE ${10 + (inst.seed % 4) * 10}W / ${200} L`, { at: [n[0] * (R + 0.001), 0.48, n[2] * (R + 0.001)], normal: n, height: 0.042, maxWidth: 0.2, color: STENCIL.white, opacity: 0.8 });
    kit.label((inst) => `B-${100 + (inst.seed % 900)}`, { at: [n[0] * (R + 0.001), 0.41, n[2] * (R + 0.001)], normal: n, height: 0.034, maxWidth: 0.16, color: STENCIL.white, opacity: 0.7 });
  }
  kit.mark('rust_streak', { at: [Math.cos(a - 0.9) * (R + 0.001), 0.74, Math.sin(a - 0.9) * (R + 0.001)], normal: [Math.cos(a - 0.9), 0, Math.sin(a - 0.9)], size: [0.07, 0.24], opacity: 0.6 });
}
