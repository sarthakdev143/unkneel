// Combat knife (0.30 m; origin = the grip, blade toward -Z, edge down): a
// clip-point fighting blade ground from 4.6 mm stock, with a fuller, a
// sabre grind, an unsharpened swedge along the clip and a honed edge. The
// tang runs the full length and shows between the two bolted scales all the
// way round, ending in a striking pommel with a lanyard hole. Steel
// cross-guard, olive drab scales milled into a diamond grip.

import { Geo, UV_PER_M, extrudeX, extrudeZ, clipPoly, circlePts } from './parts.js';

const STOCK = 0.0046; // thickness of the blade stock and the tang
const Z_ROOT = -0.06; // front face of the guard: the blade starts here
const LENGTH = 0.176; // blade length from the guard to the point
const Y_SPINE = 0.015;
const Y_EDGE = -0.0155;
const Y_TIP = 0.003;
const SCALE = 0.0074; // thickness of one scale
const SCALES = 0x45493a;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const ramp = (v, a, b) => clamp((v - a) / (b - a), 0, 1);

/**
 * Cross-section of the blade `u` metres ahead of the guard, as the facets a
 * grinder leaves: each strip is `[x0, y0, x1, y1]`, listed once around the
 * blade. Spine, then down the right side (swedge, flat, the two walls of
 * the fuller, flat, primary bevel, honed edge), the edge, and up the left.
 */
function section(u) {
  const hw = (STOCK / 2) * (1 - 0.86 * ramp(u, 0.1, LENGTH)) * (1 - 0.9 * ramp(u, LENGTH - 0.004, LENGTH));
  const clip = ramp(u, 0.108, LENGTH);
  const yS = Y_SPINE - (Y_SPINE - Y_TIP) * (clip + 0.1 * Math.sin(Math.PI * clip));
  const belly = ramp(u, 0.1, LENGTH);
  const yE = Y_EDGE + (Y_TIP - Y_EDGE) * belly * belly;
  const ground = ramp(u, 0.017, 0.023); // 0 on the ricasso, 1 past the plunge line
  const swedge = ramp(u, 0.104, 0.116);
  const hS = Math.min(0.0005 + 0.0045 * swedge, (yS - yE) * 0.42);
  const ts = Math.min(hw - 0.0005 * (1 - swedge), hw * (1 - 0.82 * swedge));
  const yW = yS - hS;
  const yG = Math.min(yE + 0.0135 * ground, yW);
  const e = hw + (0.00005 - hw) * ground;
  const yH = yE + Math.min(0.0015, (yG - yE) * 0.5);
  const eh = yG - yE > 1e-6 ? e + (hw - e) * ((yH - yE) / (yG - yE)) + 0.0001 * ground : hw;
  const d = 0.0011 * ramp(u, 0.028, 0.036) * (1 - ramp(u, 0.09, 0.099));
  const yF1 = clamp(0.0108, yG, yW);
  const yF2 = clamp(0.0056, yG, yW);
  const yFm = (yF1 + yF2) / 2;
  const right = [
    [ts, yS, hw, yW],
    [hw, yW, hw, yF1],
    [hw, yF1, hw - d, yFm],
    [hw - d, yFm, hw, yF2],
    [hw, yF2, hw, yG],
    [hw, yG, eh, yH],
    [eh, yH, e, yE],
  ];
  const left = right.map((s) => [-s[2], s[3], -s[0], s[1]]).reverse();
  return { yMid: (yS + yE) / 2, strips: [[-ts, yS, ts, yS], ...right, [e, yE, -e, yE], ...left] };
}

/** Strips of `section` that are the honed edge (drawn in bright steel). */
const HONED = new Set([7, 8, 9]);

/**
 * Loft the blade through its sections. Every strip is one facet with its
 * own normals, smooth along the blade and crisp against its neighbours,
 * which is how a ground blade looks.
 * @param {number[]} us stations, metres ahead of the guard
 * @param {(strip: number) => boolean} pick which strips to draw
 * @returns {Geo}
 */
function blade(us, pick) {
  const g = new Geo();
  const S = UV_PER_M;
  const rings = us.map((u) => ({ z: Z_ROOT - u, ...section(u) }));
  const count = rings[0].strips.length;
  for (let s = 0; s < count; s++) {
    if (!pick(s)) continue;
    const P = rings.map((r) => [[r.strips[s][0], r.strips[s][1], r.z], [r.strips[s][2], r.strips[s][3], r.z]]);
    const N = rings.map(() => [[0, 0, 0], [0, 0, 0]]);
    for (let k = 0; k < P.length - 1; k++) {
      const a = P[k][0];
      const b = P[k][1];
      const c = P[k + 1][1];
      const d = P[k + 1][0];
      const n = [(c[1] - a[1]) * (d[2] - b[2]) - (c[2] - a[2]) * (d[1] - b[1]), (c[2] - a[2]) * (d[0] - b[0]) - (c[0] - a[0]) * (d[2] - b[2]), (c[0] - a[0]) * (d[1] - b[1]) - (c[1] - a[1]) * (d[0] - b[0])];
      // Outward = away from the centre plane; for the spine and the edge, which lie on it, away from the middle.
      const ox = (a[0] + b[0] + c[0] + d[0]) / 4;
      const oy = (a[1] + b[1] + c[1] + d[1]) / 4 - (rings[k].yMid + rings[k + 1].yMid) / 2;
      const sign = (Math.abs(ox) > 1e-7 ? n[0] * ox : n[1] * oy) < 0 ? -1 : 1;
      for (const acc of [N[k][0], N[k][1], N[k + 1][0], N[k + 1][1]]) for (let i = 0; i < 3; i++) acc[i] += n[i] * sign;
    }
    const ids = P.map((pair, k) => pair.map((p, j) => {
      const n = N[k][j];
      let len = Math.hypot(n[0], n[1], n[2]);
      if (len < 1e-12) {
        // A facet that has closed up here (the ricasso, the point): face away from the blade's middle.
        n[0] = p[0];
        n[1] = p[1] - rings[k].yMid;
        n[2] = 0;
        len = Math.hypot(n[0], n[1]);
        if (len < 1e-12) {
          n[1] = 1;
          len = 1;
        }
      }
      return g.v(p[0], p[1], p[2], n[0] / len, n[1] / len, n[2] / len, p[2] * S, (Math.abs(n[0]) > Math.abs(n[1]) ? p[1] : p[0]) * S);
    }));
    for (let k = 0; k < P.length - 1; k++) {
      const n = N[k][0];
      g.quad(ids[k][0], ids[k][1], ids[k + 1][1], ids[k + 1][0], n[0], n[1], n[2]);
    }
  }
  return g;
}

/** Thickness factor of the scales along the grip: a palm swell behind the middle. */
function swell(z) {
  const t = clamp((z + 0.002) / 0.05, -1, 1);
  return 1 + 0.2 * Math.cos((t * Math.PI) / 2) ** 2;
}

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'knife',
  kind: 'equipment',
  build(kit) {
    Object.assign(kit.lodFinishes, { metal: 'steel_worn', body: 'polymer', bodyOpts: { tint: SCALES } });
    const steel = kit.pen('steel_worn');
    const dark = kit.pen('gunmetal');
    const grip = kit.pen('polymer', { tint: SCALES });
    const ht = STOCK / 2;
    const zF = -0.0562; // front of the scales, against the guard

    // ── Blade.
    const us = kit.detail
      ? [-0.003, 0.017, 0.023, 0.028, 0.036, 0.062, 0.09, 0.099, 0.104, 0.11, 0.116, 0.126, 0.138, 0.15, 0.16, 0.168, 0.173, LENGTH]
      : [-0.003, 0.017, 0.023, 0.1, 0.116, 0.14, 0.162, LENGTH];
    steel.add(blade(us, (s) => !HONED.has(s)));
    kit.pen('steel_bright').add(blade(us, (s) => HONED.has(s)));
    if (kit.detail) {
      // Thumb ramp: jimping filed across the spine behind the plunge.
      for (let k = 0; k < 6; k++) steel.box(STOCK - 0.0008, 0.0007, 0.0011, { at: [0, Y_SPINE + 0.0001, Z_ROOT - 0.0035 - k * 0.0022], bevel: 0.0003, fine: true });
    }

    // ── Tang: the same plate, as high as the scales, with the pommel behind them.
    const back = [[zF, 0.0128], [-0.03, 0.0136, 0.03], [0.012, 0.015, 0.05], [0.04, 0.0132, 0.03]];
    const belly = [[0.036, -0.0128, 0.02], [0.008, -0.015, 0.05], [-0.022, -0.0122, 0.03], [-0.043, -0.0138, 0.012], [zF, -0.0152]];
    const tang = kit.round([...back, [0.0515, 0.0146, 0.004], [0.062, 0.0088, 0.003], [0.0662, 0.0012, 0.0012], [0.0605, -0.0085, 0.004], [0.0535, -0.0172, 0.003], [0.047, -0.0166, 0.004], ...belly]);
    steel.extrudeX(tang, -ht, ht, { holes: kit.detail ? [circlePts(0.0588, 0.0036, 0.0027, 12)] : [], bevel: 0.0007, holeBevel: 0.0006 });

    // ── Cross-guard: a steel bar, the lower quillon longer, both swept forward.
    const guard = kit.round([[-0.0078, -0.012, 0.004], [-0.0046, -0.027, 0.0042], [0.0046, -0.027, 0.0042], [0.0078, -0.012, 0.004], [0.0078, 0.01, 0.004], [0.0044, 0.0228, 0.004], [-0.0044, 0.0228, 0.004], [-0.0078, 0.01, 0.004]]);
    const bar = extrudeZ(guard, Z_ROOT - 0.0003, zF + 0.0004, { bevel: kit.detail ? 0.0014 : 0 });
    bar.warp((x, y, z, out) => {
      const t = Math.max(0, Math.abs(y) - 0.011) / 0.016;
      out[0] = x;
      out[1] = y;
      out[2] = z - 0.0042 * t * t;
    });
    dark.add(bar);

    // ── Scales: two slabs with rolled edges, a palm swell and a diamond grip
    //    milled into their faces, held by three bolts.
    const outline = kit.round([...back, [0.0505, 0.0142, 0.004], [0.0535, 0.006, 0.006], [0.0525, -0.01, 0.006], [0.047, -0.0166, 0.004], ...belly]);
    const slab = extrudeX(outline, ht, ht + SCALE, { bevel: 0, bevel1: kit.detail ? 0.0032 : 0, cap0: false });
    if (kit.detail) {
      const panel = [[-0.048, -0.0086], [0.006, -0.0096], [0.043, -0.0088], [0.0445, 0], [0.043, 0.0094], [0.01, 0.011], [-0.048, 0.009]];
      const pitch = 0.0046;
      const half = 0.00062;
      for (const lean of [0.62, -0.62]) {
        const dz = Math.cos(lean);
        const dy = Math.sin(lean);
        for (let k = -16; k <= 16; k++) {
          const oz = -0.002 - dy * k * pitch;
          const oy = 0.0005 + dz * k * pitch;
          let strip = [[oz - dz * 0.06 + dy * half, oy - dy * 0.06 - dz * half], [oz + dz * 0.06 + dy * half, oy + dy * 0.06 - dz * half], [oz + dz * 0.06 - dy * half, oy + dy * 0.06 + dz * half], [oz - dz * 0.06 - dy * half, oy - dy * 0.06 + dz * half]];
          for (let i = 0; i < panel.length && strip.length >= 3; i++) {
            const a = panel[i];
            const b = panel[(i + 1) % panel.length];
            strip = clipPoly(strip, a[0], a[1], a[1] - b[1], b[0] - a[0]);
          }
          if (strip.length >= 3) slab.append(extrudeX(strip, ht + SCALE - 0.0003, ht + SCALE + 0.00045, { bevel: 0, bevel1: 0.0003, cap0: false }));
        }
      }
    }
    slab.warp((x, y, z, out) => {
      out[0] = ht + (x - ht) * swell(z);
      out[1] = y;
      out[2] = z;
    });
    grip.add(slab, { mirrorX: true });
    if (kit.detail) {
      // Scale bolts: a round head with a socket, set into a counterbore ring.
      for (const z of [-0.037, 0.003, 0.038]) {
        const x = ht + SCALE * swell(z) - 0.0002;
        dark.lathe([[0, 0.0041], [0.0007, 0.0041], [0.001, 0.0037], [0.001, 0.0019], [0.0002, 0.0016], [0.0002, 0]], { axis: 'x', at: [x, 0.0006, z], seg: 10, cap0: false, mirrorX: true, fine: true });
      }
    }
  },
};
