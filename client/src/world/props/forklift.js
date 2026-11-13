// Counterbalance forklift (1.2 x 2.15 x 2.6 m), mast toward -Z: a two-stage
// mast with its lift ram, chains and tilt rams, the carriage with a load
// backrest and the forks lowered to the floor, drive and steer wheels, cowl
// with the steering column and levers, seat on the engine cover, cast
// counterweight carrying the gas bottle, and the overhead guard on four posts.
// One model per paint variant; the hazard paint is worn through at the edges.
//
// Collision (13.5): the body up to 1.25 m and the mast. Everything solid stays
// inside those two boxes (low-backed seat, bottle lying low on the weight); the
// fork blades and the tubular overhead guard are the open parts the catalogue
// leaves without collision and are declared non-solid. A player clip over both
// (up to 2.7 m, movement only) keeps players off the forklift.

import { PAINT, STENCIL } from './lib/palette.js';
import { dusty, recolor, marker } from './lib/machine.js';
import { wheel } from './lib/vehicle.js';

export const meta = { shading: { ao: 0.6, radius: 0.22, ground: 0.38, groundHeight: 0.4, mottle: 0.07, bleach: 0.04 } };

const BODY = { yellow: PAINT.yellow, orange: PAINT.orange };
const IRON = 0x2a2c2e;
const BLACK = 0x161718;
const GUARD_TOP = 2.1;

export function build(kit, opts) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');
  const dark = kit.surface('rubber');
  const paint = BODY[opts.variant] ?? BODY.yellow;
  const start = marker(steel);
  const tone = (k = 1) => kit.vary(kit.scale(paint, k), 0.04);

  // ---- mast ---------------------------------------------------------------------------
  for (const s of [-1, 1]) {
    // Outer and inner channels.
    kit.box(steel, [s * 0.37, 1.1, -0.66], [0.07, 2.04, 0.13], { faces: 'px nx pz nz py', color: IRON, grain: 'y' });
    kit.box(steel, [s * 0.295, 1.06, -0.675], [0.055, 1.94, 0.1], { faces: `${s > 0 ? 'nx' : 'px'} nz py`, color: 0x3a3d40, grain: 'y' });
    // Lift chain over its sheave.
    kit.box(dark, [s * 0.13, 1.08, -0.7], [0.03, 1.74, 0.012], { faces: 'nz px nx', color: 0x0e0e0e });
    kit.cylinder(steel, [s * 0.13 - 0.02, 1.96, -0.69], 0.045, 0.04, { axis: 'x', segs: 6, color: 0x4a4d50 });
    // Tilt ram from the frame to the mast.
    kit.tube(steel, [[s * 0.44, 0.52, -0.2], [s * 0.42, 0.7, -0.6]], 0.03, { segs: 6, caps: false, color: IRON });
    kit.tube(steel, [[s * 0.44, 0.44, -0.02], [s * 0.44, 0.52, -0.2]], 0.018, { segs: 5, caps: false, color: 0xa9adb0 });
  }
  for (const y of [0.16, 1.05, 2.07]) kit.box(steel, [0, y, -0.625], [0.74, y > 2 ? 0.09 : 0.07, 0.05], { faces: 'pz nz py ny', color: IRON, grain: 'x' });
  // Lift ram: barrel and polished rod.
  kit.cylinder(steel, [0, 0.14, -0.63], 0.05, 1.0, { segs: 8, caps: 'top', color: IRON });
  kit.cylinder(steel, [0, 1.14, -0.63], 0.03, 0.86, { segs: 6, caps: 'none', color: 0x9da1a4 });

  // ---- carriage, backrest, forks -----------------------------------------------------------
  for (const y of [0.13, 0.5]) kit.box(steel, [0, y, -0.765], [0.92, 0.11, 0.045], { faces: 'nz py ny px nx', color: BLACK, grain: 'x' });
  for (const x of [-0.45, 0.45]) kit.box(steel, [x, 0.69, -0.765], [0.04, 1.02, 0.035], { faces: 'nz pz px nx py', color: BLACK, grain: 'y' });
  kit.box(steel, [0, 1.18, -0.765], [0.94, 0.04, 0.035], { faces: 'nz pz py ny', color: BLACK, grain: 'x' });
  for (const x of [-0.225, 0, 0.225]) kit.box(steel, [x, 0.86, -0.765], [0.022, 0.64, 0.022], { faces: 'nz px nx', color: BLACK, grain: 'y' });
  for (const s of [-1, 1]) {
    // Shank inside the collision, blade beyond it.
    kit.box(steel, [s * 0.22, 0.3, -0.795], [0.1, 0.52, 0.035], { bevel: 0.006, faces: 'nz px nx py', color: 0x3a3c3e, grain: 'y' });
    kit.extrude(steel, [s * 0.22, 0, 0], [[0.77, 0.03], [1.3, 0.03], [1.3, 0.043], [0.83, 0.075], [0.77, 0.075]], 0.1, { axis: 'x', crease: 20, color: 0x4a4c4e, solid: false });
  }

  // ---- frame, cowl, engine cover -----------------------------------------------------------------
  kit.box(steel, [0, 0.3, 0.18], [0.96, 0.26, 1.36], { bevel: 0.02, faces: 'px nx pz nz', color: tone(0.92), grain: 'z' });
  kit.box(dark, [0, 0.175, 0.2], [0.9, 0.01, 1.4], { faces: 'ny', color: 0x070707, occlude: false });
  // Floor plate and the cowl with its dash.
  kit.box(steel, [0, 0.44, -0.02], [0.9, 0.03, 0.4], { faces: 'py', color: 0x2c2d2e });
  kit.box(steel, [0, 0.73, -0.36], [0.98, 0.62, 0.22], { bevel: 0.03, faces: 'px nx pz nz py', color: tone(), grain: 'x' });
  kit.box(steel, [0, 1.0, -0.27], [0.5, 0.1, 0.08], { rot: [-0.5, 0, 0], faces: 'pz py px nx', color: BLACK });
  // Steering column, wheel and the hydraulic levers.
  kit.tube(steel, [[-0.2, 0.98, -0.3], [-0.2, 1.16, -0.16]], 0.022, { segs: 5, caps: false, color: BLACK });
  const rim = [];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    rim.push([-0.2 + Math.cos(a) * 0.16, 1.17 + Math.sin(a) * 0.16 * 0.62, -0.15 - Math.sin(a) * 0.16 * 0.78]);
  }
  kit.tube(dark, rim, 0.014, { segs: 3, closed: true, color: 0x101010 });
  kit.box(dark, [-0.2, 1.17, -0.15], [0.3, 0.012, 0.03], { rot: [-0.9, 0, 0], faces: 'py ny', color: 0x101010, occlude: false });
  for (const x of [0.18, 0.26, 0.34]) {
    kit.tube(steel, [[x, 1.02, -0.3], [x, 1.2, -0.24]], 0.007, { segs: 3, caps: false, color: 0x8a8d90 });
    kit.box(dark, [x, 1.215, -0.235], [0.03, 0.04, 0.03], { faces: 'py px nx pz nz', color: 0x0e0e0e, occlude: false });
  }
  // Fenders over the drive wheels.
  for (const s of [-1, 1]) kit.box(steel, [s * 0.5, 0.71, -0.19], [0.2, 0.04, 0.56], { faces: 'py ny px nx pz nz', color: tone(0.95), grain: 'z' });
  // Engine cover with side vents, and the seat on it.
  kit.box(steel, [0, 0.7, 0.5], [0.94, 0.56, 0.74], { bevel: 0.035, faces: 'px nx pz nz py', color: tone(), grain: 'z' });
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) kit.box(dark, [s * 0.471, 0.56 + k * 0.07, 0.52], [0.002, 0.03, 0.4], { faces: s > 0 ? 'px' : 'nx', color: 0x0a0a0a, occlude: false });
  }
  kit.box(dark, [0, 1.03, 0.42], [0.48, 0.1, 0.46], { bevel: 0.035, faces: 'px nx pz nz py', color: 0x1a1b1c });
  kit.box(dark, [0, 1.165, 0.665], [0.46, 0.22, 0.09], { rot: [0.16, 0, 0], bevel: 0.03, faces: 'px nx py pz nz', color: 0x1a1b1c });

  // ---- counterweight with the gas bottle ------------------------------------------------------------
  const hx = 0.57;
  const zf = 0.86;
  const zr = 1.29;
  const r = 0.16;
  // Plan outline in (x, -z), counter-clockwise: square toward the seat, rounded at the back.
  const cw = [[hx, -zf], [-hx, -zf]];
  for (let k = 0; k <= 3; k++) {
    const a = Math.PI - (k / 3) * (Math.PI / 2);
    cw.push([-(hx - r) + Math.cos(a) * r, -(zr - r + Math.sin(a) * r)]);
  }
  for (let k = 0; k <= 3; k++) {
    const a = Math.PI / 2 - (k / 3) * (Math.PI / 2);
    cw.push([hx - r + Math.cos(a) * r, -(zr - r + Math.sin(a) * r)]);
  }
  kit.extrude(steel, [0, 0.59, 0], cw, 0.74, { axis: 'y', crease: 40, color: tone(0.96) });
  kit.box(steel, [0, 0.97, 1.06], [0.9, 0.03, 0.36], { bevel: 0.012, faces: 'py px nx pz nz', color: tone(0.9) });
  // Tow pin recess and the tail lamp.
  kit.box(dark, [0, 0.42, zr + 0.001], [0.16, 0.12, 0.002], { faces: 'pz', color: 0x070707, occlude: false });
  kit.box(steel, [0.36, 0.86, zr - 0.006], [0.14, 0.06, 0.02], { faces: 'pz px nx py ny', color: 0x6a1814, occlude: false });
  // Bottle on its cradle, strapped down.
  const by = 1.125;
  kit.cylinder(steel, [-0.36, by, 1.06], 0.15, 0.72, { axis: 'x', segs: 9, bevel: 0.04, color: 0x9a9d9c });
  kit.cylinder(steel, [0.36, by, 1.06], 0.06, 0.06, { axis: 'x', segs: 6, color: 0x7a5a2c });
  for (const x of [-0.2, 0.2]) kit.cylinder(dark, [x - 0.02, by, 1.06], 0.154, 0.04, { axis: 'x', segs: 9, caps: 'none', color: 0x0e0e0e });

  // ---- overhead guard -----------------------------------------------------------------------------------
  // Open tubular frame: no collision (13.5 lists the body and the mast only).
  kit.nonSolid(() => {
    const post = { segs: 4, caps: false, color: BLACK };
    for (const s of [-1, 1]) {
      kit.tube(steel, [[s * 0.45, 0.98, -0.4], [s * 0.45, GUARD_TOP - 0.06, -0.34], [s * 0.45, GUARD_TOP, -0.26], [s * 0.45, GUARD_TOP, 0.9], [s * 0.45, GUARD_TOP - 0.08, 0.98], [s * 0.45, 0.98, 1.0]], 0.026, post);
      // Work lamp on the front post.
      kit.cylinder(steel, [s * 0.45, 1.72, -0.47], 0.05, 0.06, { axis: 'z', segs: 6, caps: 'top', color: BLACK });
      kit.cylinder(steel, [s * 0.45, 1.72, -0.471], 0.042, 0.002, { axis: 'z', segs: 6, caps: 'bottom', color: 0xc9c7b8, occlude: false });
    }
    for (const z of [-0.26, -0.02, 0.22, 0.46, 0.7, 0.9]) kit.box(steel, [0, GUARD_TOP, z], [0.9, 0.03, 0.045], { faces: 'py ny pz nz', color: BLACK, grain: 'x' });
    // Beacon.
    kit.cylinder(steel, [0.3, GUARD_TOP + 0.015, 0.84], 0.035, 0.03, { segs: 6, caps: 'top', color: 0xb5671e, occlude: false });
  });

  // Worn paint and yard dust.
  recolor(steel, start, dusty({ dust: 0x8f866f, top: 0.3, low: 0.4, lowHeight: 0.4 }));

  // ---- wheels: big drive wheels in front, small steer wheels behind ---------------------------------------
  const slots = { tyre: dark, rim: steel };
  for (const s of [-1, 1]) {
    wheel(kit, slots, [s * 0.49, 0.33, -0.19], s, { radius: 0.33, width: 0.2, rim: 0.2, segs: 10, dish: 0.03, hub: 0.07, rimColor: kit.scale(paint, 0.9) });
    wheel(kit, slots, [s * 0.47, 0.25, 0.98], s, { radius: 0.25, width: 0.17, rim: 0.14, segs: 8, dish: 0.025, hub: 0.05, rimColor: kit.scale(paint, 0.9) });
  }

  // ---- markings -----------------------------------------------------------------------------------------------
  kit.mark('hazard_stripes', { at: [0, 0.66, zr + 0.002], normal: [0, 0, 1], size: [0.74, 0.2], opacity: 0.8 });
  const unit = (inst) => `FL-${String(1 + (inst.seed % 24)).padStart(2, '0')}`;
  for (const s of [-1, 1]) {
    kit.label(unit, { at: [s * 0.472, 0.9, 0.5], normal: [s, 0, 0], height: 0.09, color: STENCIL.black, opacity: 0.8 });
    kit.label('2500 KG', { at: [s * 0.572, 0.78, 1.02], normal: [s, 0, 0], height: 0.06, color: STENCIL.black, opacity: 0.75 });
    kit.mark('rust_streak', { at: [s * 0.572, 0.52, 1.0 + rng.range(-0.06, 0.06)], normal: [s, 0, 0], size: [0.1, 0.3], opacity: 0.55 });
    kit.mark('grime', { at: [s * 0.482, 0.3, 0.2], normal: [s, 0, 0], size: [1.2, 0.24], opacity: 0.6 });
  }
  kit.mark('oil_stain', { at: [0, 0.455, -0.02], normal: [0, 1, 0], up: [0, 0, -1], size: [0.5, 0.3], opacity: 0.6 });
}
