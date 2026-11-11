// Row of six steel lockers (1.8 x 1.9 x 0.5 m), doors toward -Z. A welded
// carcass on a recessed plinth; each door has louvre vents top and bottom, a
// number plate and a lift latch with a padlock hasp. One door hangs ajar, one
// was replaced from another batch, two are still padlocked.
//
// decals: true, so the door faces lie 14 mm inside the collision face, the dark
// carcass front that shows in the gaps between the doors 19 mm, and the latches
// and the open door stay within 2 cm of it.

import { STENCIL } from './lib/palette.js';

export const meta = { shading: { ao: 0.6, radius: 0.16, ground: 0.3, groundHeight: 0.3, mottle: 0.06 } };

const W = 1.8;
const HT = 1.9;
const D = 0.5;
const N = 6;
const PITCH = W / N;
/** Carcass front (seen in the gaps between doors) and the door faces, as z. */
const FRONT = -D / 2 + 0.019;
const DOOR_FACE = -D / 2 + 0.014;
/** How far the ajar door stands open, radians. */
const OPEN = 0.095;
const DOOR_W = PITCH - 0.012;
const DOOR_Y0 = 0.105;
const DOOR_Y1 = HT - 0.045;
const PAINT = 0x5b6c76;
const PAINT_OLD = 0x7f8a84;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal');
  const body = kit.vary(PAINT, 0.04);
  const ajar = rng.int(1, 4);
  const odd = (ajar + rng.int(2, 4)) % N;

  // ---- carcass -----------------------------------------------------------------
  kit.box(steel, [0, HT / 2 + 0.04, 0.0095], [W, HT - 0.08, D - 0.019], { grain: 'z', bevel: 0.006, faces: 'px nx py pz', color: body });
  // What shows between and behind the doors: the dark inside.
  kit.box(steel, [0, HT / 2 + 0.04, FRONT + 0.001], [W - 0.01, HT - 0.09, 0.002], { grain: 'z', faces: 'nz', color: 0x15181a, occlude: false });
  // Plinth, set back.
  kit.box(steel, [0, 0.04, 0.012], [W - 0.03, 0.08, D - 0.05], { grain: 'z', faces: 'px nx pz nz', color: 0x2b2e30 });
  // Front frame: head rail and sill (the gaps between the doors show the dark carcass front).
  kit.box(steel, [0, HT - 0.02, FRONT - 0.003], [W, 0.04, 0.032], { grain: 'z', bevel: 0.004, faces: 'nz py ny px nx', color: kit.scale(body, 0.92) });
  kit.box(steel, [0, 0.092, FRONT - 0.003], [W, 0.024, 0.032], { grain: 'z', faces: 'nz py ny px nx', color: kit.scale(body, 0.92) });

  // ---- doors ----------------------------------------------------------------------
  const number = (i) => (inst) => `${1 + (inst.seed % 4)}${String(i + 1 + 10 * ((inst.seed >>> 3) % 9)).padStart(2, '0')}`;
  for (let i = 0; i < N; i++) {
    const x = -W / 2 + PITCH * (i + 0.5);
    const paint = i === odd ? kit.vary(PAINT_OLD, 0.03) : kit.vary(PAINT, 0.05);
    const h = DOOR_Y1 - DOOR_Y0;
    const open = i === ajar;
    // Door space: origin on the hinge edge (+X side), x runs back along the door, z = 0 its mid-plane.
    kit.push([x + DOOR_W / 2, DOOR_Y0, DOOR_FACE + 0.007], open ? [0, -OPEN, 0] : null);
    const cx = -DOOR_W / 2;
    kit.box(steel, [cx, h / 2, 0], [DOOR_W, h, 0.014], { grain: 'z', bevel: 0.004, faces: open ? 'nz px nx py ny pz' : 'nz px nx py ny', color: paint });
    // Louvres: three pressed slats at the head, three at the foot, a dark slot under each.
    for (const y0 of [h - 0.2, 0.09]) {
      for (let k = 0; k < 3; k++) {
        kit.box(steel, [cx, y0 + k * 0.034, -0.0075], [DOOR_W * 0.62, 0.02, 0.008], { grain: 'z', rot: [0.6, 0, 0], faces: 'nz py', color: kit.scale(paint, 1.06), occlude: false });
        kit.box(steel, [cx, y0 + k * 0.034 - 0.011, -0.0074], [DOOR_W * 0.62, 0.008, 0.001], { grain: 'z', faces: 'nz', color: 0x14161a, occlude: false });
      }
    }
    // Number plate.
    kit.box(steel, [cx, h - 0.28, -0.008], [0.07, 0.034, 0.003], { grain: 'z', faces: 'nz', color: 0xb9b8ae, occlude: false });
    kit.label(number(N - 1 - i), { at: [cx, h - 0.28, -0.0105], normal: [0, 0, -1], height: 0.024, maxWidth: 0.06, color: STENCIL.black, opacity: 0.85 });
    // Lift latch in a pressed recess, with the hasp below it.
    const lx = -DOOR_W + 0.05;
    const ly = h * 0.52;
    kit.box(steel, [lx, ly, -0.0085], [0.034, 0.12, 0.003], { grain: 'z', faces: 'nz', color: kit.scale(paint, 0.72), occlude: false });
    kit.box(steel, [lx, ly + 0.012, -0.0115], [0.018, 0.07, 0.007], { grain: 'z', faces: 'nz px nx py ny', color: 0x7c7f80 });
    kit.box(steel, [lx, ly - 0.045, -0.0115], [0.022, 0.016, 0.007], { grain: 'z', faces: 'nz py ny', color: 0x6f7273 });
    if (!open && (i + ajar) % 3 === 0) {
      // Padlock through the hasp.
      kit.tube(steel, [[lx - 0.008, ly - 0.062, -0.014], [lx - 0.008, ly - 0.046, -0.014], [lx + 0.008, ly - 0.046, -0.014], [lx + 0.008, ly - 0.062, -0.014]], 0.0028, { segs: 3, caps: false, color: 0xa7a9a6 });
      kit.box(steel, [lx, ly - 0.077, -0.0135], [0.03, 0.03, 0.013], { grain: 'z', faces: 'nz px nx py ny', color: 0x8b7440 });
    }
    // Hinge knuckles.
    for (const y of [0.16, h - 0.16]) kit.cylinder(steel, [-0.004, y - 0.03, -0.006], 0.006, 0.06, { segs: 4, caps: 'none', color: kit.scale(paint, 0.8), occlude: false });
    kit.pop();
    // Weeping rust under a vent now and then.
    if (!open && rng.chance(0.4)) kit.mark('rust_streak', { at: [x + rng.range(-0.06, 0.06), DOOR_Y0 + 0.5 + rng.range(0, 0.9), DOOR_FACE - 0.001], normal: [0, 0, -1], size: [0.05, rng.range(0.22, 0.4)], opacity: 0.55 });
  }
  kit.mark('grime', { at: [0, 0.22, DOOR_FACE - 0.001], normal: [0, 0, -1], size: [W - 0.06, 0.26], opacity: 0.6 });
}
