// Flag pole (0.16 x 7.0 x 0.16 m at the pole): a slim tapered steel pole in
// chipped white paint on a bolted shoe with a flash collar, a stay band with
// two eyes near the top, a truck and a ball finial, a halyard down to its
// cleat, and a plain, sun-faded pennant (no emblem) flying toward +X. The
// pennant and the halyard sway with the wind (the materials' sway option):
// pinned at the hoist, free at the fly.
//
// Cable attachment point (maps hang a stay or a line here): [0, 6.6, 0], the stay band.

import { STEEL } from './lib/palette.js';

export const meta = { shading: { ao: 0.45, radius: 0.12, ground: 0.4, groundHeight: 0.4, mottle: 0.08 } };

const WHITE = 0xbdbbb0;
const CLOTH = 0x7c3626;
/** Pole radius at height y above the collar. */
const radius = (y) => 0.052 - (0.021 * Math.max(0, y - 0.12)) / 6.74;

export function build(kit) {
  const rng = kit.rng;
  const pole = kit.surface('painted_metal');
  const cloth = kit.surface('fabric', { sway: true, shadow: false, doubleSided: true });
  const paint = kit.vary(WHITE, 0.04);

  // Shoe: plate, four bolts, flash collar.
  kit.box(pole, [0, 0.007, 0], [0.16, 0.014, 0.16], { bevel: 0.003, faces: 'px nx py pz nz', color: kit.scale(paint, 0.78) });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) kit.cylinder(pole, [sx * 0.058, 0.014, sz * 0.058], 0.009, 0.012, { segs: 6, color: STEEL.rust, caps: 'top' });
  }
  // The pole in one turning: collar, three lifts of taper, truck, spindle, ball.
  const BALL = 6.958;
  const ball = [];
  for (const deg of [-60, -20, 20, 55, 90]) ball.push([Math.max(0.0005, Math.cos((deg * Math.PI) / 180) * 0.042), BALL + Math.sin((deg * Math.PI) / 180) * 0.042]);
  const profile = [[0.07, 0.014], [0.064, 0.09], [0.052, 0.12], [radius(2.4), 2.4], [radius(4.7), 4.7], [radius(6.86), 6.86], [0.043, 6.865], [0.043, 6.9], [0.014, 6.905], [0.014, BALL - 0.038], ...ball];
  kit.lathe(pole, [0, 0, 0], profile, { segs: 8, crease: 42, color: paint, capBottom: false, capTop: false });
  // Joint sleeve between the two tubes, stay band with its eyes.
  kit.cylinder(pole, [0, 3.5, 0], radius(3.5) + 0.004, 0.09, { segs: 8, color: kit.scale(paint, 0.9), caps: 'none' });
  kit.cylinder(pole, [0, 6.58, 0], radius(6.6) + 0.006, 0.04, { segs: 8, color: STEEL.band, caps: 'none' });
  for (const s of [-1, 1]) kit.box(pole, [0, 6.6, s * (radius(6.6) + 0.018)], [0.01, 0.03, 0.03], { color: STEEL.band });
  // Cleat on the -Z side at hand height.
  const cz = -(radius(1.25) + 0.012);
  kit.box(pole, [0, 1.25, cz], [0.016, 0.03, 0.026], { color: STEEL.dark });
  kit.box(pole, [0, 1.25, cz - 0.014], [0.014, 0.12, 0.012], { bevel: 0.004, color: STEEL.dark });

  // Halyard: both parts from the truck down to the cleat, bowed out by the wind.
  const hang = (side) => {
    const pts = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const bow = Math.sin(t * Math.PI);
      pts.push([side * 0.012 + bow * 0.05, 6.87 - t * 5.6, cz - 0.014 + (1 - t) * (-0.045 - cz + 0.014) - bow * 0.03]);
    }
    kit.tube(cloth, pts, 0.0042, { segs: 3, caps: false, color: 0xb1ab98, sway: (x, y) => 0.35 * Math.sin(Math.max(0, Math.min(1, (6.87 - y) / 5.6)) * Math.PI) });
  };
  hang(-1);
  hang(1);

  // Pennant: 1.5 m on the fly, 0.6 m on the hoist, tapering; it droops and ripples as it would in a light air.
  const HOIST = 6.5;
  const x0 = radius(HOIST) + 0.016;
  const phase = rng.range(0, 6);
  const shape = (u, v) => {
    const half = 0.3 - 0.235 * u;
    const droop = 0.4 * Math.pow(u, 1.7);
    const ripple = u * (0.11 * Math.sin(u * 7.2 + v * 1.6 + phase) + 0.04 * Math.sin(u * 15 + v * 0.8 + phase * 2));
    return [x0 + 1.5 * u * (1 - 0.07 * u), HOIST - droop + (0.5 - v) * 2 * half - 0.05 * u * v, ripple];
  };
  const tone = kit.vary(CLOTH, 0.05);
  // Canvas heading with the halyard sewn in, then the fly.
  kit.sheet(cloth, 1, 3, (u, v) => shape(u * 0.035, v), { color: 0xb4ad9a, sway: (u) => 0.05 * u });
  kit.sheet(cloth, 12, 3, (u, v) => shape(0.035 + u * 0.965, v), { color: tone, sway: (u) => 0.05 + 1.9 * Math.pow(u, 1.35) });
}
