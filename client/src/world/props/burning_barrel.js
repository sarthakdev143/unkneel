// Fire barrel (0.6 x 0.9 x 0.6 m): a 200 litre drum with the head cut out,
// burnt down to bare, scaling steel: rust at the foot, blue-black scorch
// above, soot at the lip. Draught holes are punched round the lower third and
// a few more higher up, each showing the glow inside. In the mouth lies a bed
// of embers between charred lumps and the ends of half-burnt boards (the fx
// module adds flame, sparks and heat haze above the rim).

import { ramp, rawMesh, ringSurface } from './lib/townMesh.js';

export const meta = { shapes: 2, shading: { ao: 0.6, radius: 0.14, ground: 0.4, groundHeight: 0.2, mottle: 0.12, bleach: 0 } };

const R = 0.284;
const SEGS = 14;
/** Shell from the ground up, over the lip and down the inside to the fire: (radius, height). */
const SHELL = [
  [0.291, 0],
  [0.297, 0.012],
  [R, 0.036],
  [R, 0.16],
  [R, 0.282],
  [0.294, 0.297],
  [R, 0.312],
  [R, 0.46],
  [R, 0.59],
  [0.294, 0.605],
  [R, 0.62],
  [R, 0.76],
  [R, 0.868],
  [0.296, 0.886],
  [0.297, 0.897],
  [0.288, 0.9],
  [0.276, 0.894],
  [0.272, 0.86],
  [0.27, 0.62],
];
/** Tones of the shell from the foot to the lip: rust, heat-browned steel, blue-black scale, soot. */
const TONES = [0x86573a, 0x6b4733, 0x4b392e, 0x2f2825, 0x1b1918, 0x121110];
const EMBER = 0xff4a14;

export function build(kit) {
  const rng = kit.rng;
  const steel = kit.surface('metal_rust');
  const glow = kit.emissive(EMBER, 2.6);
  const tile = steel.tile;

  // Dents: a few shallow hollows knocked into the wall.
  const dents = [];
  for (let i = 0; i < 4; i++) dents.push([rng.range(0, Math.PI * 2), rng.range(0.14, 0.78), rng.range(0.012, 0.03), rng.range(0.1, 0.2)]);
  const lean = rng.range(0, Math.PI * 2);
  const radius = (r, y, a) => {
    let k = 1;
    for (const [da, dy, depth, size] of dents) {
      let d = Math.abs(a - da);
      if (d > Math.PI) d = Math.PI * 2 - d;
      const q = ((d * R) / size) ** 2 + ((y - dy) / size) ** 2;
      if (q < 1) k -= (depth / R) * (1 - q) * (1 - q);
    }
    // The lip is no longer round.
    if (y > 0.8) k *= 1 + 0.022 * Math.cos((a - lean) * 2) * ((y - 0.8) / 0.1);
    return r * k;
  };
  const turn = rng.range(0, 1);
  // The scorch climbs unevenly: tongues of soot reach down between the cleaner patches.
  const n1 = rng.range(0, 6);
  const n2 = rng.range(0, 6);
  const shell = rawMesh();
  ringSurface(shell, SHELL.length, SEGS, (i, c) => {
    const [r, y] = SHELL[i];
    const a = ((c + turn) / SEGS) * Math.PI * 2;
    const rr = radius(r, y, a);
    return [Math.cos(a) * rr, y, Math.sin(a) * rr];
  }, { tile });
  shell.emit(kit, steel, {
    tint(p) {
      const a = Math.atan2(p[2], p[0]);
      const inside = Math.hypot(p[0], p[2]) < 0.279;
      const t = inside ? 1 : (p[1] - 0.08) / 0.6 + 0.17 * Math.sin(a * 3 + n1) + 0.1 * Math.sin(a * 5 + p[1] * 9 + n2);
      return ramp(TONES, t);
    },
  });

  // ---- draught holes: soot-ringed, the fire showing through ---------------------------------
  const hole = (a, y, size) => {
    const n = [Math.cos(a), 0, Math.sin(a)];
    const t = [-n[2], 0, n[0]];
    const r = radius(R, y, a);
    const ring = (rad, out) => {
      const pts = [];
      for (let i = 0; i < 8; i++) {
        const b = (i / 8) * Math.PI * 2 + 0.4;
        pts.push([n[0] * (r + out) + t[0] * Math.cos(b) * rad, y + Math.sin(b) * rad * 1.15, n[2] * (r + out) + t[2] * Math.cos(b) * rad]);
      }
      // Counter-clockwise seen from outside.
      return pts.reverse();
    };
    const dark = rawMesh();
    dark.poly(ring(size * 1.5, 0.0012));
    dark.emit(kit, steel, { color: 0x0b0a09, occlude: false });
    const lit = rawMesh();
    lit.poly(ring(size, 0.0024));
    lit.emit(kit, glow);
    if (rng.chance(0.6)) kit.mark('scorch', { at: [n[0] * (r + 0.001), y + size * 2.6, n[2] * (r + 0.001)], normal: n, size: [size * 3.2, size * 5], opacity: 0.75 });
  };
  const a0 = rng.range(0, 1);
  for (let i = 0; i < 7; i++) hole(((i + a0) / 7) * Math.PI * 2, 0.2 + (i % 2) * 0.035, 0.021);
  for (let i = 0; i < 4; i++) hole(rng.range(0, Math.PI * 2), rng.range(0.4, 0.55), rng.range(0.012, 0.018));

  // ---- the fire bed ------------------------------------------------------------------------------
  const bed = 0.6;
  kit.cylinder(glow, [0, bed, 0], 0.268, 0.004, { segs: SEGS, caps: 'top' });
  // Charred lumps packed over the glow; what shows between them are the embers.
  const lumps = kit.shape === 0 ? 14 : 12;
  for (let i = 0; i < lumps; i++) {
    const a = i * 2.39996 + rng.range(-0.3, 0.3);
    const r = Math.sqrt((i + 0.6) / lumps) * 0.235;
    const s = rng.range(0.075, 0.115);
    kit.pillow(steel, [Math.cos(a) * r, bed + s * 0.2, Math.sin(a) * r], [s * rng.range(1, 1.45), s * rng.range(0.55, 0.8), s], {
      segs: 5,
      rings: 2,
      power: 2.6,
      rot: [rng.range(-0.5, 0.5), rng.range(0, 3), rng.range(-0.5, 0.5)],
      color: kit.vary(rng.pick([0x161412, 0x1e1a17, 0x0f0e0d, 0x2a2420, 0x3a3029]), 0.1),
      occlude: false,
    });
  }
  // Half-burnt boards lying across the bed, one end propped on the lumps.
  const boards = kit.shape === 0 ? 3 : 2;
  for (let i = 0; i < boards; i++) {
    const a = lean + i * 2.1 + rng.range(-0.3, 0.3);
    const len = rng.range(0.3, 0.4);
    const tilt = rng.range(0.25, 0.5);
    kit.box(steel, [Math.cos(a) * 0.05, bed + 0.07 + (len / 2) * Math.sin(tilt) * 0.6, Math.sin(a) * 0.05], [len, 0.024, 0.085], {
      rot: [rng.range(-0.25, 0.25), -a, tilt],
      color: kit.vary(0x1c1815, 0.12),
    });
  }

  // Burnt ground round the foot.
  kit.mark('scorch', { at: [0, 0.004, 0], normal: [0, 1, 0], up: [0, 0, -1], size: [1.35, 1.35], opacity: 0.6 });
}
