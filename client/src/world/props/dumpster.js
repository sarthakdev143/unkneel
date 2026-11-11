// Steel waste skip (1.9 x 1.3 x 1.1 m): a welded bin on two fork tunnels,
// closed by twin steel lids that fall a finger's width from the hinge rail at
// the back (+Z) to the front so rain runs off. Pressed stiffening ribs, a boxed
// rim, corner posts and lifting lugs; the paint is the per-instance variant
// colour.
//
// decals: true (CONTRACT 9.7): the closed lids ARE the top of the collision
// box (their upper face lies 0 - 2 cm under it), the walls end right under
// them and nothing stands more than a rib above.

import { PAINT, STENCIL } from './lib/palette.js';
import { onFace } from './lib/machine.js';

export const meta = {
  variantTint: { green: PAINT.green, blue: PAINT.blue },
  shading: { ao: 0.62, radius: 0.22, ground: 0.36, groundHeight: 0.36, mottle: 0.08, bleach: 0.05 },
};

const W = 1.9;
const D = 1.1;
const HX = W / 2;
const HZ = D / 2;
const BASE = 0.1;
const FRONT = 1.258;
const BACK = 1.27;
/** The wall skin sits this far inside the collision faces; ribs, rim and posts are flush with them. */
const SKIN = 0.017;
const SLOPE = Math.atan2(BACK - FRONT, D);
const WHITE = 0xffffff;
const SHADE = 0xd4d4d4;
const DARKER = 0xb0b0b0;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('painted_metal', { tinted: true });
  // Lids and openings are the same steel: one material, one draw call.
  const lid = steel;
  const dark = steel;
  /** Height of the top edge at depth z. */
  const topAt = (z) => FRONT + ((z + HZ) / D) * (BACK - FRONT);

  // ---- fork tunnels -----------------------------------------------------------
  for (const s of [-1, 1]) {
    kit.box(steel, [s * 0.5, BASE / 2, 0], [0.34, BASE, D], { bevel: 0.006, faces: 'px nx pz nz', color: 0x6a6a6a, grain: 'z' });
    for (const face of ['pz', 'nz']) {
      onFace(kit, face, HZ + 0.0012, () => {
        const x = (face === 'pz' ? 1 : -1) * s * 0.5;
        kit.quad(dark, [x - 0.14, 0.018, 0], [x + 0.14, 0.018, 0], [x + 0.14, 0.082, 0], [x - 0.14, 0.082, 0], { color: 0x070707 });
      });
    }
  }

  // ---- walls --------------------------------------------------------------------
  const xi = HX - SKIN;
  const zi = HZ - SKIN;
  const tile = steel.tile;
  kit.box(steel, [0, (BASE + FRONT) / 2, -zi + 0.002], [xi * 2, FRONT - BASE, 0.004], { faces: 'nz', color: WHITE, grain: 'x' });
  kit.box(steel, [0, (BASE + BACK) / 2, zi - 0.002], [xi * 2, BACK - BASE, 0.004], { faces: 'pz', color: WHITE, grain: 'x' });
  for (const s of [-1, 1]) {
    // End wall: a trapezoid under the sloping rim.
    const u = rng.range(0, 1);
    const pts = s > 0
      ? [[xi, BASE, zi], [xi, BASE, -zi], [xi, topAt(-zi), -zi], [xi, topAt(zi), zi]]
      : [[-xi, BASE, -zi], [-xi, BASE, zi], [-xi, topAt(zi), zi], [-xi, topAt(-zi), -zi]];
    kit.quad(steel, ...pts, { color: WHITE, uv: [u, 0.1, u + (zi * 2) / tile, 0.1 + (BACK - BASE) / tile], occlude: true });
  }
  // Floor of the bin seen from below.
  kit.box(steel, [0, BASE + 0.003, 0], [xi * 2, 0.006, zi * 2], { faces: 'ny', color: 0x5a5a5a });

  // ---- ribs, posts, rim -----------------------------------------------------------
  // Pressed channels: three on each long wall, two on each end.
  for (const x of [-0.48, 0, 0.48]) {
    kit.box(steel, [x, (BASE + FRONT) / 2 - 0.02, -HZ + SKIN / 2], [0.09, FRONT - BASE - 0.1, SKIN], { bevel: 0.006, faces: 'nz px nx', color: SHADE, grain: 'y' });
    kit.box(steel, [x, (BASE + BACK) / 2 - 0.02, HZ - SKIN / 2], [0.09, BACK - BASE - 0.1, SKIN], { bevel: 0.006, faces: 'pz px nx', color: SHADE, grain: 'y' });
  }
  for (const s of [-1, 1]) {
    for (const z of [-0.2, 0.2]) {
      const h = topAt(z) - BASE - 0.1;
      kit.box(steel, [s * (HX - SKIN / 2), BASE + 0.03 + h / 2, z], [SKIN, h, 0.09], { bevel: 0.006, faces: `${s > 0 ? 'px' : 'nx'} pz nz`, color: SHADE, grain: 'y' });
    }
  }
  // Corner posts.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const h = (sz > 0 ? BACK : FRONT) - 0.04;
      kit.box(steel, [sx * (HX - 0.03), h / 2 + 0.02, sz * (HZ - 0.03)], [0.06, h - 0.04, 0.06], { bevel: 0.008, faces: `${sx > 0 ? 'px' : 'nx'} ${sz > 0 ? 'pz' : 'nz'}`, color: DARKER, grain: 'y' });
    }
  }
  // Skirt angle round the bottom of the bin.
  kit.box(steel, [0, BASE + 0.035, 0], [W - 0.004, 0.07, D - 0.004], { bevel: 0.006, faces: 'px nx pz nz py', color: DARKER });
  // Boxed rim: front, back, and the two sloping sides.
  kit.box(steel, [0, FRONT - 0.03, -(HZ - 0.03)], [W, 0.06, 0.06], { bevel: 0.008, faces: 'nz py ny px nx', color: SHADE, grain: 'x' });
  kit.box(steel, [0, BACK - 0.03, HZ - 0.03], [W, 0.06, 0.06], { bevel: 0.008, faces: 'pz py ny px nx', color: SHADE, grain: 'x' });
  const run = Math.hypot(D - 0.12, BACK - FRONT);
  for (const s of [-1, 1]) {
    kit.box(steel, [s * (HX - 0.03), (FRONT + BACK) / 2 - 0.03, 0], [0.06, 0.06, run], { rot: [-SLOPE, 0, 0], bevel: 0.008, faces: `${s > 0 ? 'px' : 'nx'} py ny`, color: SHADE, grain: 'z' });
    // Lifting lug below the rim.
    kit.box(steel, [s * (HX - 0.008), 0.82, 0.02], [0.016, 0.16, 0.22], { bevel: 0.005, faces: `${s > 0 ? 'px' : 'nx'} py ny pz nz`, color: 0x8c8c8c });
    kit.cylinder(dark, [s * (HX + 0.0005), 0.82, 0.02], 0.032, 0.001, { axis: 'x', segs: 8, caps: s > 0 ? 'top' : 'bottom', color: 0x060606, occlude: false });
  }

  // ---- lids -------------------------------------------------------------------------
  const lidLen = (D - 0.055) / Math.cos(SLOPE);
  const lidW = (W - 0.04) / 2;
  const LID = 0x8a8a8a;
  [-1, 1].forEach((s, k) => {
    // Hinge line along the back rail; the lid reaches forward from it. The two meet on the centre line.
    kit.push([s * (lidW / 2), BACK + 0.012, HZ - 0.04], [-SLOPE, 0, 0]);
    kit.box(lid, [0, 0.004, -lidLen / 2 + 0.03], [lidW, 0.026, lidLen], { bevel: 0.009, color: kit.scale(LID, k === 1 ? 0.9 : 1.04), grain: 'z' });
    // Moulded ribs, and the lifting bar that hangs over the front rim.
    for (const x of [-0.24, 0, 0.24]) kit.box(lid, [x, 0.021, -lidLen / 2 + 0.06], [0.07, 0.012, lidLen - 0.3], { bevel: 0.004, faces: 'py px nx pz nz', color: kit.vary(LID, 0.08) });
    kit.tube(lid, [[-0.16, 0.002, -lidLen + 0.05], [-0.16, 0.002, -lidLen - 0.004], [0.16, 0.002, -lidLen - 0.004], [0.16, 0.002, -lidLen + 0.05]], 0.01, { segs: 4, caps: false, color: 0x3a3a3a });
    kit.pop();
    // Hinge knuckles on the rail.
    for (const x of [-0.3, 0.3]) kit.box(steel, [s * (lidW / 2) + x, BACK + 0.008, HZ - 0.035], [0.09, 0.03, 0.05], { bevel: 0.004, faces: 'py pz nz px nx', color: 0x8c8c8c });
  });
  kit.cylinder(steel, [-HX + 0.03, BACK + 0.012, HZ - 0.022], 0.011, W - 0.06, { axis: 'x', segs: 5, caps: 'none', color: 0x707070 });

  // ---- markings: streaked grime --------------------------------------------------------
  const id = (inst) => `D-${100 + (inst.seed % 900)}`;
  const front = -(zi + 0.001);
  kit.label(id, { at: [0.24, 0.8, front], normal: [0, 0, -1], height: 0.1, color: STENCIL.white, opacity: 0.8 });
  kit.label('KEEP LIDS CLOSED', { at: [-0.24, 0.8, front], normal: [0, 0, -1], height: 0.045, maxWidth: 0.36, color: STENCIL.white, opacity: 0.75 });
  kit.label(id, { at: [-0.24, 0.9, zi + 0.001], normal: [0, 0, 1], height: 0.1, color: STENCIL.white, opacity: 0.75 });
  for (const sz of [-1, 1]) {
    const z = sz * (zi + 0.001);
    const top = sz > 0 ? BACK : FRONT;
    for (const x of [-0.72, -0.24, 0.24, 0.72]) {
      kit.mark(rng.chance(0.6) ? 'water_stain' : 'rust_streak', { at: [x + rng.range(-0.06, 0.06), top - 0.34, z], normal: [0, 0, sz], size: [rng.range(0.18, 0.32), rng.range(0.4, 0.56)], opacity: 0.6 });
    }
    kit.mark('grime', { at: [0, BASE + 0.26, z], normal: [0, 0, sz], size: [W - 0.2, 0.36], opacity: 0.65 });
  }
  for (const sx of [-1, 1]) {
    kit.mark('water_stain', { at: [sx * (xi + 0.001), 0.62, -0.02], normal: [sx, 0, 0], size: [0.3, 0.5], opacity: 0.55 });
    kit.mark('grime', { at: [sx * (xi + 0.001), BASE + 0.24, 0], normal: [sx, 0, 0], size: [D - 0.2, 0.32], opacity: 0.6 });
  }
}
