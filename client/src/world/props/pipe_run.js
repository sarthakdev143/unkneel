// Three service pipes on wall brackets (4.0 x 0.45 x 0.35 m, decorative). The
// origin is on the wall face at the bottom of the run; the pipes stand off
// toward -Z and turn into the wall at both ends. Top: a lagged main with strap
// bands; middle: a painted main with flanged joints and a gate valve; bottom:
// a small galvanised line with a union and a drain cock.

import { STENCIL } from './lib/palette.js';

export const meta = { onGround: false, shading: { ao: 0.55, radius: 0.12, mottle: 0.06, bleach: 0.03 } };

const HALF = 2.0;
/** [centre height, stand-off of the axis from the wall, radius, x of the two elbows]. */
const LAGGED = { y: 0.345, z: -0.15, r: 0.075, x0: -1.86, x1: 1.9 };
const MAIN = { y: 0.19, z: -0.14, r: 0.05, x0: -1.93, x1: 1.8 };
const SMALL = { y: 0.062, z: -0.085, r: 0.024, x0: -1.72, x1: 1.94 };
const BRACKETS = [-1.42, 0.02, 1.38];
const GREEN = 0x4c6152;
const LAG = 0xb2ad9f;
const GALV = 0x868b8e;
const IRON = 0x34373a;

/** A pipe along X that turns into the wall (z = 0) at both ends. */
function wallPipe(kit, slot, p, color, segs) {
  const b = Math.min(0.08, -p.z * 0.6);
  const k = b * 0.29;
  const path = [[p.x0, p.y, 0], [p.x0, p.y, p.z + b]];
  if (p.r > 0.03) path.push([p.x0 + k, p.y, p.z + k]);
  path.push([p.x0 + b, p.y, p.z], [p.x1 - b, p.y, p.z]);
  if (p.r > 0.03) path.push([p.x1 - k, p.y, p.z + k]);
  path.push([p.x1, p.y, p.z + b], [p.x1, p.y, 0]);
  kit.tube(slot, path, p.r, { segs, caps: false, color });
}

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');

  // ---- brackets: a wall channel with three cantilever arms and pipe clamps ---------
  for (const x of BRACKETS) {
    kit.box(steel, [x, 0.215, -0.012], [0.07, 0.43, 0.024], { faces: 'nz px nx py ny', color: IRON, grain: 'y' });
    for (const p of [LAGGED, MAIN, SMALL]) {
      const reach = -p.z + p.r * 0.6;
      const under = p.y - p.r - 0.012;
      kit.box(steel, [x, under, -reach / 2 - 0.01], [0.045, 0.024, reach], { faces: 'px nx ny nz', color: IRON, grain: 'z' });
      // Clamp strap over the pipe.
      kit.lathe(steel, [x - 0.016, p.y, p.z], [[p.r + 0.006, 0], [p.r + 0.006, 0.032]], { axis: 'x', segs: 5, arc: [-Math.PI, 0], capTop: false, capBottom: false, color: 0x6f7477, occlude: false });
    }
    // Anchor bolt.
    kit.cylinder(steel, [x, 0.405, -0.024], 0.012, 0.008, { axis: 'z', rot: [Math.PI, 0, 0], segs: 5, caps: 'top', color: 0x7e8285, occlude: false });
  }

  // ---- top: lagged main, cladding joints every metre or so ------------------------------
  wallPipe(kit, steel, LAGGED, LAG, 8);
  for (const x of [-0.92, 0.72, 1.62]) kit.cylinder(steel, [x - 0.012, LAGGED.y, LAGGED.z], LAGGED.r + 0.004, 0.024, { axis: 'x', segs: 8, caps: 'none', color: 0x8d8f8c });

  // ---- middle: painted main with flanged joints and a gate valve -------------------------
  wallPipe(kit, steel, MAIN, GREEN, 8);
  const flange = (x, r, color) => kit.cylinder(steel, [x - 0.02, MAIN.y, MAIN.z], r, 0.04, { axis: 'x', segs: 8, color });
  flange(-0.78, MAIN.r + 0.036, kit.scale(GREEN, 0.9));
  flange(1.02, MAIN.r + 0.036, kit.scale(GREEN, 0.9));
  // Valve between its own flanges: body, bonnet, stem and handwheel facing the room.
  const vx = 0.42;
  flange(vx - 0.1, MAIN.r + 0.034, IRON);
  flange(vx + 0.1, MAIN.r + 0.034, IRON);
  kit.box(steel, [vx, MAIN.y, MAIN.z], [0.16, 0.13, 0.13], { bevel: 0.016, faces: 'py ny nz px nx', color: 0x3d4a52 });
  kit.cylinder(steel, [vx, MAIN.y, MAIN.z - 0.06], 0.036, 0.07, { axis: 'z', rot: [Math.PI, 0, 0], segs: 6, caps: 'top', color: 0x3d4a52 });
  kit.cylinder(steel, [vx, MAIN.y, MAIN.z - 0.13], 0.01, 0.055, { axis: 'z', rot: [Math.PI, 0, 0], segs: 4, caps: 'none', color: 0x8e9295 });
  const wz = MAIN.z - 0.178;
  const rim = [];
  for (let i = 0; i < 8; i++) rim.push([vx + Math.cos((i / 8) * Math.PI * 2) * 0.085, MAIN.y + Math.sin((i / 8) * Math.PI * 2) * 0.085, wz]);
  kit.tube(steel, rim, 0.01, { segs: 3, closed: true, color: 0x8b3a2e });
  for (const a of [0, Math.PI / 2]) kit.box(steel, [vx, MAIN.y, wz], [0.165, 0.014, 0.008], { rot: [0, 0, a], faces: 'nz', color: 0x8b3a2e, occlude: false });
  kit.cylinder(steel, [vx, MAIN.y, wz + 0.006], 0.02, 0.016, { axis: 'z', rot: [Math.PI, 0, 0], segs: 5, caps: 'top', color: 0x6e2c22, occlude: false });

  // ---- bottom: small galvanised line with a union and a drain cock ------------------------
  wallPipe(kit, steel, SMALL, GALV, 5);
  for (const x of [-0.5, 1.2]) kit.cylinder(steel, [x - 0.03, SMALL.y, SMALL.z], SMALL.r + 0.012, 0.06, { axis: 'x', segs: 6, color: 0x73787b });
  kit.cylinder(steel, [-1.0, SMALL.y - 0.07, SMALL.z], 0.011, 0.05, { segs: 4, caps: 'bottom', color: 0x8a6a34 });
  kit.box(steel, [-1.0, SMALL.y - 0.04, SMALL.z - 0.024], [0.012, 0.012, 0.05], { color: 0x8b3a2e, occlude: false });

  // ---- markings ---------------------------------------------------------------------------
  const face = (p) => p.z - p.r - 0.001;
  kit.label('CHW RETURN', { at: [-0.68, LAGGED.y, face(LAGGED)], normal: [0, 0, -1], height: 0.05, color: STENCIL.black, opacity: 0.7 });
  kit.mark('arrow', { at: [1.22, LAGGED.y, face(LAGGED)], normal: [0, 0, -1], size: [0.2, 0.07], color: STENCIL.black, opacity: 0.7 });
  kit.label((inst) => `FIRE MAIN  ${4 + (inst.seed % 3) * 2} BAR`, { at: [-1.3, MAIN.y, face(MAIN)], normal: [0, 0, -1], height: 0.04, color: STENCIL.white, opacity: 0.75 });
  kit.mark('arrow', { at: [1.4, MAIN.y, face(MAIN)], normal: [0, 0, -1], size: [0.16, 0.055], color: STENCIL.white, opacity: 0.7 });
  // Weeping joints.
  kit.mark('rust_streak', { at: [-0.78 + rng.range(-0.02, 0.02), MAIN.y - 0.03, face(MAIN) + 0.0], normal: [0, 0, -1], size: [0.06, 0.1], opacity: 0.6 });
  kit.mark('water_stain', { at: [0.72, LAGGED.y - 0.02, face(LAGGED)], normal: [0, 0, -1], size: [0.16, 0.12], opacity: 0.5 });
}
