// Street light (0.24 x 6.5 x 0.24 m at the column; the arm reaches 1.7 m
// toward -Z): an octagonal tapered steel column on a bolted base plate with a
// service door and an asset plate, a clamped sleeve at the top carrying a
// swept outreach arm with a tie rod under it, and a cobra-head lantern with
// its lens, slip-fitter and photocell.
//
// Cable attachment points (maps hang cables here, in prop space):
//   [0, 6.4, 0]      the groove of the pin insulator on the column top
//   [0, 6.3, -0.12]  the spool insulator on the bracket above the arm root
//
// Only the column collides. Everything that overhangs it is in a second slot
// with the wind option and a sway weight of zero: the toolkit keeps such slots
// out of the collision fit, which is what an overhang 6 m up needs.

import { STEEL, STENCIL } from './lib/palette.js';

export const meta = { shading: { ao: 0.5, radius: 0.16, ground: 0.42, groundHeight: 0.5, mottle: 0.08 } };

const PAINT = 0x4e5a52;
const PORCELAIN = 0x6a4030;
/** Top of the column tube; the sleeve and the insulator pin stand on it. */
const COLUMN = 6.26;
/** Flat-to-flat half width of an octagon of corner radius r. */
const flat = (r) => r * Math.cos(Math.PI / 8);

export function build(kit) {
  const rng = kit.rng;
  const post = kit.surface('painted_metal');
  const lens = kit.emissive(0xffe8c2, 1.15);
  const paint = kit.vary(PAINT, 0.05);

  // ---- column (collides) ------------------------------------------------------
  kit.box(post, [0, 0.011, 0], [0.24, 0.022, 0.24], { faces: 'px nx py pz nz', color: kit.scale(paint, 0.8) });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) kit.box(post, [sx * 0.09, 0.033, sz * 0.09], [0.024, 0.022, 0.024], { faces: 'py px nx pz nz', color: 0x6a4a36, rot: [0, rng.range(0, 1.5), 0] });
  }
  // Octagonal: root flare, door section, swage, long taper. Turned so a flat faces each axis.
  kit.lathe(post, [0, 0, 0], [[0.112, 0.022], [0.096, 0.07], [0.088, 0.13], [0.088, 1.25], [0.07, 1.37], [0.059, 3.8], [0.047, COLUMN]], { segs: 8, crease: 30, color: paint, rot: [0, Math.PI / 8, 0], capBottom: false });
  // Service door on the pavement side, its frame proud of the flat, a triangular-key lock.
  const door = flat(0.088);
  kit.box(post, [0, 0.72, door + 0.003], [0.058, 0.4, 0.006], { faces: 'pz px nx py ny', color: kit.scale(paint, 0.9) });
  kit.box(post, [0, 0.86, door + 0.0065], [0.012, 0.012, 0.003], { faces: 'pz', color: STEEL.dark, occlude: false });
  kit.box(post, [0, 0.6, door + 0.0065], [0.04, 0.028, 0.001], { faces: 'pz', color: 0xc9a531, occlude: false });
  kit.label('400 V', { at: [0, 0.6, door + 0.0075], normal: [0, 0, 1], height: 0.018, maxWidth: 0.036, color: STENCIL.black, opacity: 0.9, font: 'plain' });
  // Asset plate strapped to the road side.
  const plateZ = -(flat(0.066) + 0.004);
  kit.box(post, [0, 2.05, plateZ], [0.058, 0.085, 0.004], { faces: 'nz px nx py ny', color: 0xc8c4b6 });
  kit.label((inst) => `${10 + (inst.seed % 89)}`, { at: [0, 2.05, plateZ - 0.0025], normal: [0, 0, -1], height: 0.05, maxWidth: 0.05, color: STENCIL.black, opacity: 0.9, font: 'plain' });

  // ---- outreach (no collision) ------------------------------------------------
  // The arm, the lantern and the cable hardware overhang the column's collision box 6 m up.
  kit.nonSolid(() => {
    // Sleeve clamped over the column top, with its cap.
    kit.lathe(post, [0, 0, 0], [[0.06, 5.98], [0.06, COLUMN + 0.02], [0.05, COLUMN + 0.04], [0.0005, COLUMN + 0.046]], { segs: 8, crease: 30, color: kit.scale(paint, 0.92), capBottom: false, capTop: false });
    kit.cylinder(post, [0, 6.02, 0], 0.066, 0.03, { segs: 8, color: STEEL.band, caps: 'none' });
    // Arm: springs from the sleeve, sweeps up and out to the lantern.
    const arm = [[0, 6.06, -0.035]];
    for (let i = 1; i <= 6; i++) {
      // A quarter ellipse up and out, then a nearly level run to the fitter.
      const a = (i / 6) * (Math.PI / 2);
      arm.push([0, 6.06 + 0.31 * Math.sin(a), -0.035 - 0.92 * (1 - Math.cos(a))]);
    }
    arm.push([0, 6.385, -1.24]);
    kit.tube(post, arm, 0.03, { segs: 5, color: paint });
    // Tie rod under the arm on its own band.
    kit.cylinder(post, [0, 5.7, 0], 0.062, 0.04, { segs: 8, color: STEEL.band, caps: 'none' });
    kit.tube(post, [[0, 5.72, -0.055], [0, 6.3, -0.62]], 0.011, { segs: 4, caps: false, color: kit.scale(paint, 0.9) });
    // Lantern: slip-fitter, cast housing narrowing to the fitter, photocell on top.
    kit.cylinder(post, [0, 6.385, -1.3], 0.042, 0.12, { axis: 'z', segs: 6, color: STEEL.dark, caps: 'none' });
    const HL = 0.62;
    kit.pillow(post, [0, 6.415, -1.47], [0.27, 0.13, HL], {
      segs: 8,
      rings: 4,
      power: 2.5,
      color: kit.scale(paint, 1.06),
      deform(p) {
        const t = p[2] / (HL / 2);
        // Flat underneath, where the lens tray sits; slimmer toward the column.
        if (p[1] < 0) p[1] *= 0.42;
        p[0] *= 1 - 0.3 * Math.max(0, t);
        p[1] *= 1 - 0.22 * Math.max(0, t);
      },
    });
    kit.cylinder(post, [0, 6.47, -1.36], 0.021, 0.036, { segs: 5, color: 0x2b2f33, caps: 'top' });
    // Lens tray: a shallow glowing bowl under the front two thirds.
    kit.pillow(lens, [0, 6.39, -1.53], [0.19, 0.07, 0.38], { segs: 8, rings: 3, power: 2.4, deform: (p) => {
      if (p[1] > 0) p[1] *= 0.1;
    } });

    // Cable attachments: pin insulator on the column top, spool on a bracket over the arm root.
    kit.cylinder(post, [0, COLUMN + 0.04, 0], 0.009, 0.06, { segs: 5, color: STEEL.galvanised, caps: 'none' });
    kit.lathe(post, [0, COLUMN + 0.085, 0], [[0.014, 0], [0.035, 0.012], [0.022, 0.045], [0.03, 0.07], [0.0005, 0.097]], { segs: 5, crease: 50, color: PORCELAIN, capBottom: false, capTop: false });
    kit.box(post, [0, 6.3, -0.085], [0.022, 0.012, 0.09], { color: STEEL.galvanised });
    kit.lathe(post, [0, 6.27, -0.122], [[0.027, 0], [0.017, 0.03], [0.027, 0.06]], { segs: 5, crease: 50, color: PORCELAIN });
  });

  // Rust creeping up from the base plate.
  for (const s of [-1, 1]) kit.mark('rust_streak', { at: [s * (flat(0.09) + 0.001), 0.3, 0], normal: [s, 0, 0], size: [0.05, 0.34], opacity: 0.55 });
}
