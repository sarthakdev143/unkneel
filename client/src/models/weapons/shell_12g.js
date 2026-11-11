// 12 gauge shell (70 mm, brass toward +Z, centred on its origin): the loose
// round the shotgun reload pushes into the loading port. A brick-red hull
// closed by a six-point star crimp, a high brass head with a cannelure, the
// rim and a nickel primer.

import { Geo, UV_PER_M } from './parts.js';

const TAU = Math.PI * 2;
const HALF = 0.035;
const R = 0.0101; // hull
const R_RIM = 0.01125;
const Z_BRASS = 0.019; // mouth of the brass head
const HULL = 0x66251f;

/**
 * The folded front of the hull: six petals meeting at the centre, each
 * creased down its middle, inside a rim of radius `r` at z = 0 (facing -Z).
 */
function starCrimp(r, depth) {
  const g = new Geo();
  const S = UV_PER_M;
  const tri = (a, b, c) => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    const sign = n[2] > 0 ? -1 : 1;
    n = n.map((v) => (v * sign) / len);
    const ids = [a, b, c].map((p) => g.v(p[0], p[1], p[2], n[0], n[1], n[2], p[0] * S, p[1] * S));
    g.tri(ids[0], ids[1], ids[2], n[0], n[1], n[2]);
  };
  const centre = [0, 0, depth * 0.7];
  for (let k = 0; k < 6; k++) {
    const a0 = (k / 6) * TAU;
    const a1 = ((k + 0.5) / 6) * TAU;
    const a2 = ((k + 1) / 6) * TAU;
    const ridge0 = [Math.cos(a0) * r, Math.sin(a0) * r, 0];
    const ridge1 = [Math.cos(a2) * r, Math.sin(a2) * r, 0];
    const rim = [Math.cos(a1) * r, Math.sin(a1) * r, 0];
    const valley = [Math.cos(a1) * r * 0.56, Math.sin(a1) * r * 0.56, depth];
    tri(ridge0, rim, valley);
    tri(rim, ridge1, valley);
    tri(centre, ridge0, valley);
    tri(centre, valley, ridge1);
  }
  return g;
}

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'shell_12g',
  kind: 'equipment',
  build(kit) {
    Object.assign(kit.lodFinishes, { metal: 'brass', body: 'plastic', bodyOpts: { tint: HULL } });
    const brass = kit.pen('brass');
    const hull = kit.pen('plastic', { tint: HULL });
    const zf = -HALF;
    const rb = R + 0.00028; // the brass is crimped over the hull

    // ── Hull: a skived step where the crimp starts, the rolled shoulder, the star.
    if (kit.detail) {
      hull.lathe([[Z_BRASS + 0.001, R], [zf + 0.0092, R], [zf + 0.0088, R - 0.00025], [zf + 0.0032, R - 0.00025], [zf + 0.0012, R - 0.0009], [zf + 0.0002, R - 0.0022], [zf + 0.0004, R - 0.003]], { seg: 28, cap0: false, cap1: false, smooth: 1.1 });
      hull.add(starCrimp(R - 0.0026, 0.0011), { at: [0, 0, zf + 0.0003] });
    } else {
      hull.lathe([[Z_BRASS, R], [zf + 0.003, R], [zf, R - 0.0025]], { seg: 22, cap0: false });
    }

    // ── Head: cannelure, rim with its bevel, the recessed face around the primer pocket.
    if (kit.detail) {
      brass.lathe([
        [Z_BRASS, R], [Z_BRASS, rb], [Z_BRASS + 0.0052, rb], [Z_BRASS + 0.0056, rb - 0.0003], [Z_BRASS + 0.0064, rb - 0.0003], [Z_BRASS + 0.0068, rb],
        [HALF - 0.0019, rb], [HALF - 0.0017, R_RIM], [HALF - 0.0004, R_RIM], [HALF, R_RIM - 0.0005], [HALF, 0.0072], [HALF - 0.0004, 0.0068], [HALF - 0.0004, 0.0034], [HALF - 0.0009, 0.0032],
      ], { seg: 28, cap0: false, cap1: false });
      const primer = kit.pen('steel_worn');
      primer.lathe([[HALF - 0.001, 0.0034], [HALF - 0.0003, 0.0031], [HALF - 0.00015, 0.0027]], { seg: 14, cap0: false, fine: true });
    } else {
      brass.lathe([[Z_BRASS, rb], [HALF - 0.0018, rb], [HALF - 0.0018, R_RIM], [HALF, R_RIM]], { seg: 22, cap0: false });
    }
  },
};
