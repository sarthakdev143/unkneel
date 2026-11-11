// Vertical cylindrical water tank (1.7 x 2.3 x 1.7 m) on a short braced steel
// stand: rolled shell with three hoops, a shallow coned roof with the fill
// hatch and a gooseneck vent, an overflow down the side, a sight gauge, and the
// outlet pipe with its gate valve and tap under the tank.

import { STENCIL } from './lib/palette.js';
import { recolor, dusty, marker } from './lib/machine.js';

export const meta = { shading: { ao: 0.6, radius: 0.3, ground: 0.34, groundHeight: 0.4, mottle: 0.07, bleach: 0.05 } };

const R = 0.83;
const STAND = 0.46;
const SHELL_TOP = 2.07;
const SHELL = 0xa39d8c;
const FRAME = 0x5b4034;
const PIPE = 0x4c5154;
const SEGS = 16;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');
  const start = marker(steel);

  // ---- stand: four legs, a ring of beams, cross-bracing, foot plates -------------
  const leg = 0.6;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      kit.box(steel, [sx * leg, STAND / 2, sz * leg], [0.08, STAND, 0.08], { faces: 'px nx pz nz', color: FRAME, grain: 'y' });
      kit.box(steel, [sx * leg, 0.006, sz * leg], [0.18, 0.012, 0.18], { faces: 'py px nx pz nz', color: kit.scale(FRAME, 0.85) });
    }
  }
  for (const s of [-1, 1]) {
    kit.box(steel, [0, STAND - 0.05, s * leg], [leg * 2 + 0.08, 0.1, 0.07], { faces: 'pz nz ny px nx', color: FRAME, grain: 'x' });
    kit.box(steel, [s * leg, STAND - 0.05, 0], [0.07, 0.1, leg * 2 - 0.07], { faces: 'px nx ny', color: FRAME, grain: 'z' });
    // Flat-bar diagonals.
    const len = Math.hypot(leg * 2 - 0.08, STAND - 0.16);
    const ang = Math.atan2(STAND - 0.16, leg * 2 - 0.08);
    kit.box(steel, [0, STAND / 2 - 0.04, s * (leg + 0.03)], [len, 0.045, 0.008], { rot: [0, 0, s * ang], faces: 'pz nz py ny', color: kit.scale(FRAME, 0.9) });
    kit.box(steel, [s * (leg + 0.03), STAND / 2 - 0.04, 0], [0.008, 0.045, len], { rot: [-s * ang, 0, 0], faces: 'px nx py ny', color: kit.scale(FRAME, 0.9) });
  }
  // Deck the tank sits on.
  kit.cylinder(steel, [0, STAND - 0.012, 0], R - 0.03, 0.03, { segs: SEGS, caps: 'bottom', color: kit.scale(FRAME, 0.8) });

  // ---- shell ----------------------------------------------------------------------
  const hoop = R + 0.012;
  const profile = [
    [R - 0.02, STAND + 0.012],
    [R, STAND + 0.03],
    [R, 0.95],
    [hoop, 0.965],
    [R, 0.98],
    [R, 1.5],
    [hoop, 1.515],
    [R, 1.53],
    [R, SHELL_TOP - 0.04],
    [hoop + 0.004, SHELL_TOP - 0.02],
    [R - 0.005, SHELL_TOP],
    // The coned roof.
    [0.24, SHELL_TOP + 0.13],
  ];
  kit.lathe(steel, [0, 0, 0], profile, { segs: SEGS, crease: 22, color: SHELL, capBottom: false, capTop: false });

  // Fill hatch: a neck, a lid with a rolled edge, its hinge and a hasp.
  const top = SHELL_TOP + 0.125;
  kit.lathe(steel, [0, top, 0], [[0.25, 0], [0.25, 0.035], [0.275, 0.04], [0.275, 0.056], [0.04, 0.068]], { segs: 10, crease: 40, color: kit.scale(SHELL, 0.92), capBottom: false, capTop: true });
  kit.box(steel, [0, top + 0.05, 0.27], [0.12, 0.03, 0.05], { faces: 'py pz px nx', color: PIPE });
  kit.tube(steel, [[-0.07, top + 0.062, -0.08], [-0.07, top + 0.092, -0.08], [0.07, top + 0.092, -0.08], [0.07, top + 0.062, -0.08]], 0.007, { segs: 4, caps: false, color: PIPE });
  // Gooseneck vent on the roof.
  const vx = -0.48;
  const vy = SHELL_TOP + 0.07;
  kit.tube(steel, [[vx, vy - 0.02, 0.1], [vx, vy + 0.1, 0.1], [vx - 0.03, vy + 0.13, 0.1], [vx - 0.08, vy + 0.13, 0.1], [vx - 0.11, vy + 0.1, 0.1], [vx - 0.11, vy + 0.06, 0.1]], 0.022, { segs: 5, color: PIPE });

  // ---- pipework ---------------------------------------------------------------------
  // Overflow: out of the shell under the roof, down the side to a turned-out end.
  const ox = Math.cos(2.2) * (R + 0.022);
  const oz = Math.sin(2.2) * (R + 0.022);
  const inward = [Math.cos(2.2), Math.sin(2.2)];
  kit.tube(steel, [[ox - inward[0] * 0.04, 1.97, oz - inward[1] * 0.04], [ox, 1.97, oz], [ox, 1.93, oz], [ox, 0.34, oz], [ox, 0.3, oz], [ox + inward[0] * 0.0, 0.24, oz]], 0.02, { segs: 5, color: PIPE });
  for (const y of [1.2, 0.62]) kit.box(steel, [ox - inward[0] * 0.012, y, oz - inward[1] * 0.012], [0.06, 0.03, 0.06], { rot: [0, -2.2, 0], color: kit.scale(PIPE, 0.8), occlude: false });
  // Sight gauge: a clear tube between two cocks, with its backing board.
  const ga = -0.6;
  const gx = Math.cos(ga) * (R + 0.018);
  const gz = Math.sin(ga) * (R + 0.018);
  kit.tube(steel, [[gx, 0.72, gz], [gx, 1.86, gz]], 0.011, { segs: 5, color: 0xb9c2c4 });
  kit.box(steel, [Math.cos(ga) * (R + 0.006), 1.29, Math.sin(ga) * (R + 0.006)], [0.012, 1.2, 0.07], { rot: [0, -ga, 0], faces: 'px pz nz py ny', color: 0xc9c5b6, occlude: false });
  for (const y of [0.72, 1.86]) kit.box(steel, [gx, y, gz], [0.05, 0.035, 0.035], { rot: [0, -ga, 0], color: PIPE, occlude: false });
  // Outlet: down from the tank floor, along under the deck to a gate valve and a tap at the stand's edge.
  const py = 0.26;
  kit.tube(steel, [[0.12, STAND - 0.02, 0.2], [0.12, py + 0.04, 0.2], [0.16, py, 0.2], [0.74, py, 0.2], [0.78, py - 0.04, 0.2], [0.78, py - 0.12, 0.2]], 0.028, { segs: 6, color: PIPE });
  // Valve body, bonnet and handwheel.
  kit.box(steel, [0.46, py, 0.2], [0.11, 0.09, 0.09], { bevel: 0.01, color: 0x6a3a2e });
  for (const x of [0.39, 0.53]) kit.cylinder(steel, [x - 0.008, py, 0.2], 0.05, 0.016, { axis: 'x', segs: 6, color: kit.scale(PIPE, 0.85) });
  kit.cylinder(steel, [0.46, py + 0.04, 0.2], 0.014, 0.1, { segs: 5, caps: 'none', color: 0x8a8a84 });
  const wheel = [];
  for (let i = 0; i < 8; i++) wheel.push([0.46 + Math.cos((i / 8) * Math.PI * 2) * 0.062, py + 0.14, 0.2 + Math.sin((i / 8) * Math.PI * 2) * 0.062]);
  kit.tube(steel, wheel, 0.009, { segs: 4, closed: true, color: 0x8b3a2e });
  kit.box(steel, [0.46, py + 0.14, 0.2], [0.12, 0.008, 0.016], { faces: 'py px nx pz nz', color: 0x8b3a2e, occlude: false });
  kit.box(steel, [0.46, py + 0.14, 0.2], [0.016, 0.008, 0.12], { faces: 'py px nx pz nz', color: 0x8b3a2e, occlude: false });

  recolor(steel, start, dusty({ dust: 0x9a8f78, top: 0.3, low: 0.25, lowHeight: 0.4 }));

  // ---- markings --------------------------------------------------------------------
  const on = (a, y, r = R + 0.001) => ({ at: [Math.cos(a) * r, y, Math.sin(a) * r], normal: [Math.cos(a), 0, Math.sin(a)] });
  kit.label('NON-POTABLE WATER', { ...on(-Math.PI / 2, 1.76), height: 0.07, maxWidth: 0.9, color: STENCIL.black, opacity: 0.75 });
  kit.label((inst) => `T-${1 + (inst.seed % 9)}  ${5000} L`, { ...on(-Math.PI / 2, 1.64), height: 0.055, maxWidth: 0.6, color: STENCIL.black, opacity: 0.7 });
  kit.label((inst) => `T-${1 + (inst.seed % 9)}`, { ...on(Math.PI / 2, 1.74), height: 0.1, maxWidth: 0.5, color: STENCIL.black, opacity: 0.7 });
  for (let i = 0; i < 7; i++) {
    const a = rng.range(0, Math.PI * 2);
    const under = rng.pick([SHELL_TOP - 0.05, 1.5, 0.95]);
    const h = rng.range(0.34, 0.5);
    kit.mark(rng.chance(0.55) ? 'rust_streak' : 'water_stain', { ...on(a, under - h / 2 - 0.02), size: [rng.range(0.12, 0.3), h], opacity: 0.6 });
  }
  // The overflow has been running: a long stain under its mouth.
  kit.mark('water_stain', { ...on(2.2, 0.72), size: [0.3, 0.5], opacity: 0.65 });
}
