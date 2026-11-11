// Rooftop antenna mast (5 m, decorative). A triangular lattice of galvanised
// tube on a bolted base plate, stayed by three guy wires with turnbuckles; a
// small offset dish with its feed arm, a short beam aerial on the top pipe and
// a whip that bends in the wind; the feeder cable runs down one leg.
// Everything is one wind-swayed steel slot: the mast barely moves at the foot
// and leans a few centimetres at the head, the guys and cable going with it.

import { STEEL } from './lib/palette.js';

export const meta = { shading: { ao: 0.35, radius: 0.12, ground: 0.25, groundHeight: 0.25, mottle: 0.08, bleach: 0.03 } };

const TOP = 3.72;
/** Legs stand on a circle of this radius (face width 0.22 m). */
const LEG_R = 0.127;
const BAYS = 6;
const GUY_Y = 3.36;
const GUY_R = 0.95;

/** Wind weight by height: stiff lattice, lively whip. */
const lean = (x, y) => 0.2 * (y / 5) * (y / 5) + (y > 4.15 ? 0.75 * Math.pow((y - 4.15) / 0.85, 1.5) : 0);

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('metal_plate', { sway: true });
  const zinc = () => kit.vary(STEEL.galvanised, 0.07);
  const o = (extra) => ({ sway: lean, ...extra });
  const corner = (k, y, r = LEG_R) => {
    const a = (k / 3) * Math.PI * 2 + Math.PI / 6;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  };

  // ---- base ---------------------------------------------------------------------------
  kit.box(steel, [0, 0.008, 0], [0.3, 0.016, 0.3], o({ bevel: 0.004, faces: 'py px nx pz nz', color: kit.scale(STEEL.dark, 1.1) }));
  for (const [x, z] of [[-0.12, -0.12], [0.12, -0.12], [-0.12, 0.12], [0.12, 0.12]]) kit.box(steel, [x, 0.022, z], [0.024, 0.012, 0.024], o({ faces: 'py px nx pz nz', color: STEEL.rust, occlude: false }));

  // ---- lattice ---------------------------------------------------------------------------
  for (let k = 0; k < 3; k++) kit.tube(steel, [corner(k, 0.016), corner(k, TOP)], 0.0125, o({ segs: 4, caps: false, color: zinc() }));
  const bay = (TOP - 0.1) / BAYS;
  for (let b = 0; b <= BAYS; b++) {
    const y = 0.08 + b * bay;
    for (let k = 0; k < 3; k++) {
      kit.tube(steel, [corner(k, y), corner((k + 1) % 3, y)], 0.006, o({ segs: 3, caps: false, color: zinc(), occlude: false }));
      // One diagonal per face and bay, zigzagging up.
      if (b < BAYS) {
        const up = (b + k) % 2 === 0;
        kit.tube(steel, [corner(up ? k : (k + 1) % 3, y), corner(up ? (k + 1) % 3 : k, y + bay)], 0.005, o({ segs: 3, caps: false, color: kit.scale(zinc(), 0.92), occlude: false }));
      }
    }
  }
  // Head plate, top pipe and the whip.
  kit.cylinder(steel, [0, TOP, 0], 0.15, 0.012, o({ segs: 6, caps: 'top', color: STEEL.dark }));
  kit.tube(steel, [[0, TOP, 0], [0, 4.2, 0]], 0.021, o({ segs: 5, color: zinc() }));
  kit.tube(steel, [[0, 4.16, 0], [0, 4.2, 0], [0, 4.5, 0], [0, 4.76, 0], [0, 4.995, 0]], 0.0055, o({ segs: 3, color: 0x2c2e30 }));
  kit.cylinder(steel, [0, 4.14, 0], 0.017, 0.07, o({ segs: 5, color: 0x26282a }));

  // ---- beam aerial on the top pipe ---------------------------------------------------------
  const by = 4.0;
  const ba = rng.range(0, Math.PI * 2);
  const bx = Math.cos(ba);
  const bz = Math.sin(ba);
  kit.tube(steel, [[-bx * 0.24, by, -bz * 0.24], [bx * 0.42, by, bz * 0.42]], 0.009, o({ segs: 3, color: zinc() }));
  [[-0.18, 0.25], [0.06, 0.22], [0.32, 0.19]].forEach(([at, half]) => {
    kit.tube(steel, [[bx * at + bz * half, by, bz * at - bx * half], [bx * at - bz * half, by, bz * at + bx * half]], 0.004, o({ segs: 3, caps: false, color: 0xa9adb0, occlude: false }));
  });

  // ---- dish ----------------------------------------------------------------------------------
  const da = ba + rng.range(1.6, 2.6);
  const dy = 2.92;
  kit.push([0, dy, 0], [0, -da, 0]);
  // Standing out from a leg on a short arm, tipped up a little; local +X is the way it looks.
  kit.tube(steel, [[0.1, 0, 0], [0.2, 0, 0]], 0.012, o({ segs: 4, caps: false, color: STEEL.dark }));
  kit.lathe(steel, [0.2, 0, 0], [[0.025, 0], [0.12, 0.016], [0.2, 0.05], [0.25, 0.086], [0.256, 0.094], [0.249, 0.098], [0.2, 0.062], [0.12, 0.028], [0.025, 0.012]], o({ axis: 'x', rot: [0, 0, 0.3], segs: 7, crease: 50, capTop: false, capBottom: false, color: 0xb4b3aa }));
  // Feed on its arm at the focus.
  const fx = 0.2 + 0.2 * Math.cos(0.3);
  const fy = 0.2 * Math.sin(0.3);
  kit.tube(steel, [[0.2 + 0.24 * Math.sin(0.3), -0.24 * Math.cos(0.3), 0], [fx + 0.02, fy - 0.06, 0], [fx, fy, 0]], 0.005, o({ segs: 3, caps: false, color: STEEL.dark, occlude: false }));
  kit.cylinder(steel, [fx + 0.02, fy + 0.006, 0], 0.02, 0.05, o({ axis: 'x', rot: [0, 0, 0.3 + Math.PI], segs: 5, color: 0x3a3c3e }));
  kit.pop();

  // ---- guys -----------------------------------------------------------------------------------
  for (let k = 0; k < 3; k++) {
    const top = corner(k, GUY_Y);
    const foot = corner(k, 0.03, GUY_R);
    const at = (t) => [top[0] + (foot[0] - top[0]) * t, top[1] + (foot[1] - top[1]) * t - 0.03 * Math.sin(Math.PI * t), top[2] + (foot[2] - top[2]) * t];
    kit.tube(steel, [at(0), at(0.45), at(0.86)], 0.0032, o({ segs: 3, caps: false, color: 0x777b7e, occlude: false }));
    // Turnbuckle and the eye plate it is shackled to.
    kit.tube(steel, [at(0.86), at(0.94)], 0.0085, o({ segs: 3, color: kit.scale(STEEL.galvanised, 0.85), occlude: false }));
    kit.tube(steel, [at(0.94), foot], 0.004, o({ segs: 3, caps: false, color: 0x777b7e, occlude: false }));
    kit.box(steel, [foot[0], 0.012, foot[2]], [0.11, 0.024, 0.11], o({ rot: [0, -((k / 3) * Math.PI * 2 + Math.PI / 6), 0], faces: 'py px nx pz nz', color: kit.scale(STEEL.dark, 1.05) }));
  }

  // ---- feeder cable down one leg, a loop of slack at the bottom ---------------------------------
  const c = (y, out = 0.02) => corner(1, y, LEG_R + out);
  kit.tube(steel, [[0.1 * Math.cos(da), dy - 0.02, 0.1 * Math.sin(da)], c(dy - 0.12), c(1.2), c(0.3), c(0.06, 0.1), c(0.018, 0.3)], 0.006, o({ segs: 3, caps: false, color: 0x1c1d1e, occlude: false }));
}
