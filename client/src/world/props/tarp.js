// Tarped cargo (2.0 x 1.1 x 1.4 m): a stack of crates, tall at one end and
// lower at the other, under one heavy tarpaulin. The sheet is pulled tight
// over the box edges, creased where the two lashing ropes cross it, and
// gathered into pleats at the ground between the points where the hem rope
// holds it down. One model for every colour (the tarpaulin takes the variant
// tint); ropes and eyelets keep their own.
//
// The whole sheet is ONE smooth height surface over the footprint, so the
// mesh, the ropes and the eyelets all sit on the same function.

import { rawMesh } from './lib/townMesh.js';

export const meta = {
  variantTint: { olive: 0x626a48, blue: 0x3f5f7a, tan: 0x94805a },
  shading: { ao: 0.5, radius: 0.2, ground: 0.34, groundHeight: 0.3, mottle: 0.07, bleach: 0.05 },
};

/** Half footprint (a hair inside the collision box) and the squareness of its corners. */
const A = 0.985;
const B = 0.685;
const POWER = 5;
/** Share of the radius over which the sheet falls from the load to the ground. */
const FALL = 0.17;
const TALL = 1.062;
const LOW = 0.77;
/** Lashing ropes cross the load in these planes (x). */
const ROPES = [-0.52, 0.47];
const ROPE_R = 0.01;
/** Grid lines of the mesh in the two footprint directions (-1..1): dense where the sheet falls. */
const EDGE = [0.83, 0.88, 0.93, 0.975, 1];
const CREASE = 0.066;
const LINES_A = [
  ...EDGE.map((v) => -v).reverse(),
  ...ROPES.flatMap((x, i) => [x / A - CREASE, x / A, x / A + CREASE, ...(i === 0 ? [-0.27, -0.03, 0.13, 0.29] : [0.69])]),
  ...EDGE,
];
const LINES_B = [...EDGE.map((v) => -v).reverse(), -0.6, -0.3, 0, 0.3, 0.6, ...EDGE];

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const metric = (xn, zn) => Math.pow(Math.pow(Math.abs(xn), POWER) + Math.pow(Math.abs(zn), POWER), 1 / POWER);

export function build(kit) {
  const rng = kit.rng;
  const sheet = kit.surface('fabric', { tinted: true });
  const cord = kit.surface('fabric');
  const tile = sheet.tile;
  const p1 = rng.range(0, 6);
  const p2 = rng.range(0, 6);

  /** 0 where a rope holds the hem in, 1 in the middle of a pleat. */
  const pleat = (xn, zn) => {
    const th = Math.atan2(zn, xn);
    let k = Math.pow(0.5 + 0.5 * Math.sin(th * 9 + p1 + 1.3 * Math.sin(th * 3 + p2)), 1.4);
    // The lashings come down the long sides and hold the hem in there.
    const longSide = smooth(0.5, 0.9, Math.abs(zn) / (Math.abs(xn) + 0.2));
    for (const rx of ROPES) k *= 1 - longSide * Math.exp(-(((xn * A - rx) / 0.11) ** 2));
    return k;
  };
  /** Height of the load under the sheet. */
  const load = (x, z) => {
    let h = TALL + (LOW - TALL) * smooth(0.02, 0.4, x);
    // The lid of the tall crate stands a board proud, the low stack is two boxes of unequal height.
    h += 0.014 * smooth(-0.5, -0.42, x) * (1 - smooth(-0.1, -0.02, x));
    h -= 0.03 * smooth(0.02, 0.12, z) * smooth(0.35, 0.45, x);
    h += 0.012 * Math.sin(x * 7.1 + p1) * Math.sin(z * 6.3 + p2);
    // Creases under the lashings.
    for (const rx of ROPES) h -= 0.024 * Math.exp(-(((x - rx) / 0.05) ** 2));
    return h;
  };
  /** Point of the sheet for normalised footprint coordinates (metric <= 1). */
  const surface = (xn, zn) => {
    const t = Math.min(1, metric(xn, zn));
    const k = pleat(xn, zn);
    const skirt = smooth(1 - FALL, 1, t);
    const pull = 1 - 0.11 * (1 - k) * skirt;
    const x = xn * A * pull;
    const z = zn * B * pull;
    const s = Math.min(1, (1 - t) / FALL);
    const fall = 1 - Math.pow(1 - s, 2.3);
    return [x, load(x, z) * fall + 0.012 * k * (1 - s) * (1 - s), z];
  };
  /** Square grid coordinates -> normalised footprint coordinates: square rings become superellipse rings. */
  const warp = (a, b) => {
    const m = metric(a, b);
    const ring = Math.max(Math.abs(a), Math.abs(b));
    // Only toward the edge: over the load the grid stays square, so its lines are straight under the ropes.
    const g = m > 1e-6 ? 1 + (ring / m - 1) * smooth(0.6, 0.95, ring) : 1;
    return [a * g, b * g];
  };

  // ---- the sheet ------------------------------------------------------------------------
  const raw = rawMesh();
  const e = 0.004;
  const shoulder = 1 - FALL;
  const rows = LINES_B.map((b) => LINES_A.map((a) => {
    const [xn, zn] = warp(a, b);
    const p = surface(xn, zn);
    // Normal from the surface itself (central differences in the footprint plane).
    const px = surface(xn + e, zn);
    const mx = surface(xn - e, zn);
    const pz = surface(xn, zn + e);
    const mz = surface(xn, zn - e);
    const ux = [px[0] - mx[0], px[1] - mx[1], px[2] - mx[2]];
    const uz = [pz[0] - mz[0], pz[1] - mz[1], pz[2] - mz[2]];
    let n = [uz[1] * ux[2] - uz[2] * ux[1], uz[2] * ux[0] - uz[0] * ux[2], uz[0] * ux[1] - uz[1] * ux[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    n = l > 1e-9 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 1, 0];
    // Texture: flat over the load, unfolded outward down the sides.
    const t = metric(xn, zn);
    let u = p[0];
    let v = p[2];
    if (t > shoulder) {
      const top = surface((xn * shoulder) / t, (zn * shoulder) / t);
      const r = Math.hypot(top[0], top[2]) || 1;
      const arc = Math.hypot(p[0] - top[0], p[1] - top[1], p[2] - top[2]);
      u = top[0] * (1 + arc / r);
      v = top[2] * (1 + arc / r);
    }
    return raw.v(p[0], p[1], p[2], n[0], n[1], n[2], u / tile, v / tile);
  }));
  for (let j = 0; j < LINES_B.length - 1; j++) {
    for (let i = 0; i < LINES_A.length - 1; i++) raw.quad(rows[j][i], rows[j + 1][i], rows[j + 1][i + 1], rows[j][i + 1]);
  }
  raw.emit(kit, sheet, { color: 0xffffff, occlude: false, uvShift: [rng.range(0, 3), rng.range(0, 3)] });

  // ---- lashings ----------------------------------------------------------------------------
  const hemp = () => kit.vary(0x8a7a58, 0.08);
  const lift = (p, by) => [p[0], p[1] + by, p[2]];
  for (const rx of ROPES) {
    const xn = rx / A;
    // Over the load, then straight down each side to the hem.
    const zs = Math.pow(Math.max(0, Math.pow(shoulder, POWER) - Math.pow(Math.abs(xn), POWER)), 1 / POWER);
    const path = [];
    const side = (sgn) => [1, 0.965, 0.92, 0.87].map((t) => {
      const p = surface((xn * t) / shoulder, (sgn * zs * t) / shoulder);
      return [p[0], p[1] + ROPE_R * 0.4, p[2] + sgn * ROPE_R * 0.9];
    });
    path.push(...side(-1));
    for (const zn of [-zs, -0.6, -0.3, 0, 0.3, 0.6, zs]) path.push(lift(surface(xn, zn), ROPE_R * 0.95));
    path.push(...side(1).reverse());
    kit.tube(cord, path, ROPE_R, { segs: 3, caps: false, color: hemp() });
  }
  // Hem rope through the eyelets, a hand above the ground.
  /** The point of the sheet at height y on the way down toward the edge of the footprint in grid direction (a, b). */
  const atHeight = (a, b, y) => {
    const [xn, zn] = warp(a, b);
    const top = load(xn * A * 0.92, zn * B * 0.92);
    const t = 1 - FALL * (1 - Math.pow(1 - Math.min(0.99, y / top), 1 / 2.3));
    return surface(xn * t, zn * t);
  };
  const hem = [];
  const N = 24;
  for (let i = 0; i < N; i++) {
    // Walk the square ring so the corners get their share of points.
    const s = (i / N) * 8;
    const side = Math.floor(s / 2) % 4;
    const f = (s % 2) - 1;
    const [a, b] = side === 0 ? [f, -1] : side === 1 ? [1, f] : side === 2 ? [-f, 1] : [-1, -f];
    const p = atHeight(a, b, 0.075 + 0.012 * Math.sin(i * 2.4 + p1));
    const out = Math.hypot(p[0], p[2]) || 1;
    hem.push([p[0] + (p[0] / out) * 0.008, p[1], p[2] + (p[2] / out) * 0.008]);
    // A brass eyelet where the rope passes through, every other point.
    if (i % 2 === 0) {
      const q = atHeight(a, b, 0.135);
      const o2 = Math.hypot(q[0], q[2]) || 1;
      kit.box(cord, [q[0] + (q[0] / o2) * 0.007, q[1], q[2] + (q[2] / o2) * 0.007], [0.036, 0.036, 0.006], { rot: [0, Math.atan2(q[0], q[2]), 0], faces: 'pz', color: 0x8f7a44, occlude: false });
    }
  }
  kit.tube(cord, hem, 0.008, { segs: 3, closed: true, color: hemp() });
}
