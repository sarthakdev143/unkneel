// Primitive shape generators for the prop toolkit. Each writes vertices and
// triangles through an `emit` interface in its own local space (metres):
//   emit.v(x, y, z, nx, ny, nz, u, v) -> vertex index   (u, v in METRES of surface)
//   emit.tri(a, b, c) ; emit.quad(a, b, c, d)            (counter-clockwise from outside)
// The toolkit applies the transform, colour, texture scale and wind weight.

import { ShapeUtils, Vector2 } from 'three';

const TAN_U = [1, 2, 0];
const TAN_V = [2, 0, 1];

/**
 * Box centred on the origin with optional chamfered edges. With a bevel the
 * chamfer quads share the face vertices, so the edge shades as a soft round
 * (it catches a highlight) for 44 triangles instead of 12.
 * @param {any} emit
 * @param {number} hx @param {number} hy @param {number} hz half sizes
 * @param {{bevel?: number, faces?: string, grain?: 0|1|2}} [opts]
 *   faces: any of 'px nx py ny pz nz' (default all); grain: local axis texture u runs along (default the longest)
 */
export function boxShape(emit, hx, hy, hz, opts = {}) {
  const h = [hx, hy, hz];
  const b = Math.max(0, Math.min(opts.bevel || 0, Math.min(hx, hy, hz) * 0.49));
  const want = opts.faces || 'px nx py ny pz nz';
  const has = [want.includes('px'), want.includes('nx'), want.includes('py'), want.includes('ny'), want.includes('pz'), want.includes('nz')];
  const grain = opts.grain ?? (hx >= hy && hx >= hz ? 0 : hy >= hz ? 1 : 2);
  /** @type {number[]} vertex index of face f corner k, or -1 */
  const idx = new Array(24).fill(-1);
  const P = new Float32Array(72);
  const p = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    const ua = TAN_U[a];
    const va = TAN_V[a];
    for (let si = 0; si < 2; si++) {
      const f = a * 2 + si;
      if (!has[f]) continue;
      const s = si === 0 ? 1 : -1;
      const n = [0, 0, 0];
      n[a] = s;
      for (let k = 0; k < 4; k++) {
        const su = k === 0 || k === 3 ? -1 : 1;
        const sv = k < 2 ? -1 : 1;
        p[a] = s * h[a];
        p[ua] = su * (h[ua] - b);
        p[va] = sv * (h[va] - b);
        let u = p[ua];
        let v = p[va];
        if (grain === va) {
          u = p[va];
          v = p[ua];
        }
        const i = emit.v(p[0], p[1], p[2], n[0], n[1], n[2], u, v);
        idx[f * 4 + k] = i;
        P[(f * 4 + k) * 3] = p[0];
        P[(f * 4 + k) * 3 + 1] = p[1];
        P[(f * 4 + k) * 3 + 2] = p[2];
      }
      const o = f * 4;
      if (s > 0) emit.quad(idx[o], idx[o + 1], idx[o + 2], idx[o + 3]);
      else emit.quad(idx[o], idx[o + 3], idx[o + 2], idx[o + 1]);
    }
  }
  if (b <= 0) return;
  /** Slot (0..23) of the vertex of face (a, s) whose tangent signs are given per axis. */
  const slot = (a, s, signs) => {
    const su = signs[TAN_U[a]];
    const sv = signs[TAN_V[a]];
    const k = sv < 0 ? (su < 0 ? 0 : 1) : su > 0 ? 2 : 3;
    return (a * 2 + (s > 0 ? 0 : 1)) * 4 + k;
  };
  /** Emit a polygon with whichever winding faces `out`. */
  const facing = (slots, out) => {
    for (const sl of slots) if (idx[sl] < 0) return;
    const [A, B, C] = slots;
    const ex = P[B * 3] - P[A * 3];
    const ey = P[B * 3 + 1] - P[A * 3 + 1];
    const ez = P[B * 3 + 2] - P[A * 3 + 2];
    const fx = P[C * 3] - P[A * 3];
    const fy = P[C * 3 + 1] - P[A * 3 + 1];
    const fz = P[C * 3 + 2] - P[A * 3 + 2];
    const d = (ey * fz - ez * fy) * out[0] + (ez * fx - ex * fz) * out[1] + (ex * fy - ey * fx) * out[2];
    const v = slots.map((sl) => idx[sl]);
    if (v.length === 3) {
      if (d >= 0) emit.tri(v[0], v[1], v[2]);
      else emit.tri(v[0], v[2], v[1]);
    } else if (d >= 0) emit.quad(v[0], v[1], v[2], v[3]);
    else emit.quad(v[0], v[3], v[2], v[1]);
  };
  const signs = [0, 0, 0];
  // Twelve edge chamfers.
  for (let e = 0; e < 3; e++) {
    const pa = TAN_U[e];
    const qa = TAN_V[e];
    for (const s1 of [-1, 1]) {
      for (const s2 of [-1, 1]) {
        signs[pa] = s1;
        signs[qa] = s2;
        signs[e] = -1;
        const a1 = slot(pa, s1, signs);
        const b1 = slot(qa, s2, signs);
        signs[e] = 1;
        const a2 = slot(pa, s1, signs);
        const b2 = slot(qa, s2, signs);
        const out = [0, 0, 0];
        out[pa] = s1;
        out[qa] = s2;
        facing([a1, a2, b2, b1], out);
      }
    }
  }
  // Eight corner triangles.
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        signs[0] = sx;
        signs[1] = sy;
        signs[2] = sz;
        facing([slot(0, sx, signs), slot(1, sy, signs), slot(2, sz, signs)], [sx, sy, sz]);
      }
    }
  }
}

/**
 * Surface of revolution about +Y. `profile` = [[radius, y], ...] from bottom to
 * top. Neighbouring profile segments are smoothed across when they meet at
 * less than `crease` degrees, otherwise the ring is split (a hard edge).
 * @param {any} emit
 * @param {number[][]} profile
 * @param {{segs?: number, crease?: number, capTop?: boolean, capBottom?: boolean, arc?: [number, number]}} [opts]
 */
export function latheShape(emit, profile, opts = {}) {
  const segs = Math.max(3, opts.segs || 12);
  const a0 = opts.arc ? opts.arc[0] : 0;
  const a1 = opts.arc ? opts.arc[1] : Math.PI * 2;
  const closed = !opts.arc;
  const cols = closed ? segs : segs + 1;
  const crease = Math.cos(((opts.crease ?? 35) * Math.PI) / 180);
  const n = profile.length;
  // Outward normal of each profile segment in (r, y).
  const segN = [];
  for (let i = 0; i < n - 1; i++) {
    const dr = profile[i + 1][0] - profile[i][0];
    const dy = profile[i + 1][1] - profile[i][1];
    const l = Math.sqrt(dr * dr + dy * dy) || 1;
    segN.push([dy / l, -dr / l]);
  }
  // Rings: a profile point gets one ring when its two segments blend, two when they crease.
  const rings = [];
  let path = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) path += Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]);
    const before = i > 0 ? segN[i - 1] : null;
    const after = i < n - 1 ? segN[i] : null;
    if (before && after && before[0] * after[0] + before[1] * after[1] >= crease) {
      const l = Math.hypot(before[0] + after[0], before[1] + after[1]) || 1;
      rings.push({ i, nr: (before[0] + after[0]) / l, ny: (before[1] + after[1]) / l, path, below: true, above: true });
    } else {
      if (before) rings.push({ i, nr: before[0], ny: before[1], path, below: true, above: false });
      if (after) rings.push({ i, nr: after[0], ny: after[1], path, below: false, above: true });
    }
  }
  const rMax = profile.reduce((m, pt) => Math.max(m, pt[0]), 0);
  const base = [];
  for (const ring of rings) {
    const [r, y] = profile[ring.i];
    const row = [];
    for (let c = 0; c < cols; c++) {
      const ang = a0 + ((a1 - a0) * c) / segs;
      const cs = Math.cos(ang);
      const sn = Math.sin(ang);
      row.push(emit.v(r * cs, y, r * sn, ring.nr * cs, ring.ny, ring.nr * sn, ang * rMax, ring.path));
    }
    if (closed) {
      // Duplicate the seam column so the texture wraps without a smear.
      row.push(emit.v(r, y, 0, ring.nr, ring.ny, 0, Math.PI * 2 * rMax, ring.path));
    }
    base.push(row);
  }
  for (let k = 0; k < rings.length - 1; k++) {
    if (!(rings[k].above && rings[k + 1].below) || rings[k].i === rings[k + 1].i) continue;
    const lo = base[k];
    const hi = base[k + 1];
    for (let c = 0; c < segs; c++) emit.quad(lo[c], hi[c], hi[c + 1], lo[c + 1]);
  }
  const cap = (pt, up) => {
    const [r, y] = pt;
    if (r <= 1e-5) return;
    const centre = emit.v(0, y, 0, 0, up, 0, 0, 0);
    const rim = [];
    for (let c = 0; c <= segs; c++) {
      const ang = a0 + ((a1 - a0) * c) / segs;
      rim.push(emit.v(r * Math.cos(ang), y, r * Math.sin(ang), 0, up, 0, r * Math.cos(ang), r * Math.sin(ang)));
    }
    for (let c = 0; c < segs; c++) {
      if (up > 0) emit.tri(centre, rim[c + 1], rim[c]);
      else emit.tri(centre, rim[c], rim[c + 1]);
    }
  };
  if (opts.capTop !== false) cap(profile[n - 1], 1);
  if (opts.capBottom !== false) cap(profile[0], -1);
}

/**
 * Prism: a polygon in the XY plane (counter-clockwise) extruded along Z,
 * centred on z = 0. Side normals are smoothed across corners flatter than
 * `crease` degrees.
 * @param {any} emit
 * @param {number[][]} outline [[x, y], ...]
 * @param {number} depth
 * @param {{crease?: number, caps?: boolean | 'front' | 'back'}} [opts]
 */
export function extrudeShape(emit, outline, depth, opts = {}) {
  const n = outline.length;
  const hz = depth / 2;
  const crease = Math.cos(((opts.crease ?? 30) * Math.PI) / 180);
  const edgeN = [];
  for (let i = 0; i < n; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    edgeN.push([dy / l, -dx / l]);
  }
  let path = 0;
  for (let i = 0; i < n; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const prev = edgeN[(i + n - 1) % n];
    const next = edgeN[(i + 1) % n];
    const cur = edgeN[i];
    const blend = (other) => {
      if (cur[0] * other[0] + cur[1] * other[1] < crease) return cur;
      const l = Math.hypot(cur[0] + other[0], cur[1] + other[1]) || 1;
      return [(cur[0] + other[0]) / l, (cur[1] + other[1]) / l];
    };
    const na = blend(prev);
    const nb = blend(next);
    const v0 = emit.v(a[0], a[1], hz, na[0], na[1], 0, path, hz);
    const v1 = emit.v(a[0], a[1], -hz, na[0], na[1], 0, path, -hz);
    const v2 = emit.v(b[0], b[1], -hz, nb[0], nb[1], 0, path + len, -hz);
    const v3 = emit.v(b[0], b[1], hz, nb[0], nb[1], 0, path + len, hz);
    emit.quad(v0, v1, v2, v3);
    path += len;
  }
  if (opts.caps === false) return;
  const tris = ShapeUtils.triangulateShape(outline.map((pt) => new Vector2(pt[0], pt[1])), []);
  // The triangulator does not promise a winding: order every triangle counter-clockwise seen from +Z.
  for (const t of tris) {
    const [a, b, c] = [outline[t[0]], outline[t[1]], outline[t[2]]];
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) {
      const swap = t[1];
      t[1] = t[2];
      t[2] = swap;
    }
  }
  if (opts.caps !== 'back') {
    const front = outline.map((pt) => emit.v(pt[0], pt[1], hz, 0, 0, 1, pt[0], pt[1]));
    for (const t of tris) emit.tri(front[t[0]], front[t[1]], front[t[2]]);
  }
  if (opts.caps !== 'front') {
    const back = outline.map((pt) => emit.v(pt[0], pt[1], -hz, 0, 0, -1, pt[0], pt[1]));
    for (const t of tris) emit.tri(back[t[0]], back[t[2]], back[t[1]]);
  }
}

/**
 * Round tube along a polyline (pipes, rods, handles, hoops). The cross-section
 * is carried along the path without twisting.
 * @param {any} emit
 * @param {number[][]} path [[x, y, z], ...]
 * @param {number} radius
 * @param {{segs?: number, closed?: boolean, caps?: boolean}} [opts]
 */
export function tubeShape(emit, path, radius, opts = {}) {
  const segs = Math.max(3, opts.segs || 6);
  const closed = !!opts.closed;
  const n = path.length;
  if (n < 2) return;
  const tangent = (i) => {
    const a = path[closed ? (i + n - 1) % n : Math.max(0, i - 1)];
    const b = path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return [d[0] / l, d[1] / l, d[2] / l];
  };
  // Initial normal: any vector perpendicular to the first tangent.
  let t = tangent(0);
  let nrm = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const rows = [];
  let along = 0;
  const count = closed ? n + 1 : n;
  for (let k = 0; k < count; k++) {
    const i = k % n;
    if (k > 0) {
      const prev = path[(k - 1) % n];
      along += Math.hypot(path[i][0] - prev[0], path[i][1] - prev[1], path[i][2] - prev[2]);
    }
    t = tangent(i);
    // Re-orthogonalise the carried normal against the new tangent.
    const d = nrm[0] * t[0] + nrm[1] * t[1] + nrm[2] * t[2];
    nrm = [nrm[0] - t[0] * d, nrm[1] - t[1] * d, nrm[2] - t[2] * d];
    const l = Math.hypot(nrm[0], nrm[1], nrm[2]) || 1;
    nrm = [nrm[0] / l, nrm[1] / l, nrm[2] / l];
    const bin = [t[1] * nrm[2] - t[2] * nrm[1], t[2] * nrm[0] - t[0] * nrm[2], t[0] * nrm[1] - t[1] * nrm[0]];
    const row = [];
    for (let c = 0; c <= segs; c++) {
      const ang = (c / segs) * Math.PI * 2;
      const cs = Math.cos(ang);
      const sn = Math.sin(ang);
      const nx = nrm[0] * cs + bin[0] * sn;
      const ny = nrm[1] * cs + bin[1] * sn;
      const nz = nrm[2] * cs + bin[2] * sn;
      row.push(emit.v(path[i][0] + nx * radius, path[i][1] + ny * radius, path[i][2] + nz * radius, nx, ny, nz, ang * radius, along));
    }
    rows.push(row);
  }
  for (let k = 0; k < rows.length - 1; k++) {
    for (let c = 0; c < segs; c++) emit.quad(rows[k][c], rows[k][c + 1], rows[k + 1][c + 1], rows[k + 1][c]);
  }
  if (closed || opts.caps === false) return;
  for (const [row, pt, dir] of [[rows[0], path[0], -1], [rows[rows.length - 1], path[n - 1], 1]]) {
    const tg = tangent(dir < 0 ? 0 : n - 1);
    const centre = emit.v(pt[0], pt[1], pt[2], tg[0] * dir, tg[1] * dir, tg[2] * dir, 0, 0);
    for (let c = 0; c < segs; c++) {
      if (dir > 0) emit.tri(centre, row[c], row[c + 1]);
      else emit.tri(centre, row[c + 1], row[c]);
    }
  }
}

/**
 * Pillow / sack: a superellipsoid centred on the origin. power 2 = ellipsoid;
 * 3 - 4 = a stuffed bag with flattened faces and soft corners.
 * @param {any} emit
 * @param {number} hx @param {number} hy @param {number} hz half sizes
 * @param {{segs?: number, rings?: number, power?: number, deform?: (p: number[]) => void}} [opts]
 */
export function pillowShape(emit, hx, hy, hz, opts = {}) {
  const segs = Math.max(4, opts.segs || 10);
  const rings = Math.max(2, opts.rings || 5);
  const e = 2 / (opts.power || 2);
  const spow = (v) => Math.sign(v) * Math.pow(Math.abs(v), e);
  const point = (lat, lon) => [hx * spow(Math.cos(lat)) * spow(Math.cos(lon)), hy * spow(Math.sin(lat)), hz * spow(Math.cos(lat)) * spow(Math.sin(lon))];
  const grid = [];
  const pts = [];
  for (let r = 0; r <= rings; r++) {
    const lat = -Math.PI / 2 + (Math.PI * r) / rings;
    const row = [];
    for (let s = 0; s <= segs; s++) {
      const lon = (Math.PI * 2 * s) / segs;
      const p = point(lat, lon);
      if (opts.deform) opts.deform(p);
      row.push(p);
    }
    pts.push(row);
  }
  // Normals from neighbouring points (the analytic normal of a superellipsoid is unstable at the flats).
  for (let r = 0; r <= rings; r++) {
    const row = [];
    for (let s = 0; s <= segs; s++) {
      const p = pts[r][s];
      const a = pts[r][(s + 1) % segs];
      const b = pts[r][(s + segs - 1) % segs];
      const c = pts[Math.min(rings, r + 1)][s];
      const d = pts[Math.max(0, r - 1)][s];
      let nx = (c[1] - d[1]) * (a[2] - b[2]) - (c[2] - d[2]) * (a[1] - b[1]);
      let ny = (c[2] - d[2]) * (a[0] - b[0]) - (c[0] - d[0]) * (a[2] - b[2]);
      let nz = (c[0] - d[0]) * (a[1] - b[1]) - (c[1] - d[1]) * (a[0] - b[0]);
      let l = Math.hypot(nx, ny, nz);
      if (l < 1e-9) {
        nx = 0;
        ny = r === 0 ? -1 : 1;
        nz = 0;
        l = 1;
      }
      row.push(emit.v(p[0], p[1], p[2], nx / l, ny / l, nz / l, (s / segs) * Math.PI * (hx + hz), (r / rings) * Math.PI * hy));
    }
    grid.push(row);
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) emit.quad(grid[r][s], grid[r + 1][s], grid[r + 1][s + 1], grid[r][s + 1]);
  }
}

/**
 * Parametric sheet (cloth, tarps, sloped panels, lumpy ground): fn(u, v) with
 * u, v in 0..1 returns [x, y, z]. Normals come from the neighbouring points.
 * @param {any} emit
 * @param {number} nu @param {number} nv quads along u and v
 * @param {(u: number, v: number) => number[]} fn
 * @param {{flip?: boolean}} [opts]
 * @returns {number[][]} vertex indices [v][u], so the caller can set per-vertex extras
 */
export function gridShape(emit, nu, nv, fn, opts = {}) {
  const pts = [];
  for (let j = 0; j <= nv; j++) {
    const row = [];
    for (let i = 0; i <= nu; i++) row.push(fn(i / nu, j / nv));
    pts.push(row);
  }
  const idx = [];
  let vAlong = 0;
  for (let j = 0; j <= nv; j++) {
    const row = [];
    if (j > 0) vAlong += Math.hypot(pts[j][0][0] - pts[j - 1][0][0], pts[j][0][1] - pts[j - 1][0][1], pts[j][0][2] - pts[j - 1][0][2]);
    let uAlong = 0;
    for (let i = 0; i <= nu; i++) {
      if (i > 0) uAlong += Math.hypot(pts[j][i][0] - pts[j][i - 1][0], pts[j][i][1] - pts[j][i - 1][1], pts[j][i][2] - pts[j][i - 1][2]);
      const a = pts[j][Math.min(nu, i + 1)];
      const b = pts[j][Math.max(0, i - 1)];
      const c = pts[Math.min(nv, j + 1)][i];
      const d = pts[Math.max(0, j - 1)][i];
      let nx = (a[1] - b[1]) * (c[2] - d[2]) - (a[2] - b[2]) * (c[1] - d[1]);
      let ny = (a[2] - b[2]) * (c[0] - d[0]) - (a[0] - b[0]) * (c[2] - d[2]);
      let nz = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
      const l = Math.hypot(nx, ny, nz) || 1;
      const s = opts.flip ? -1 : 1;
      row.push(emit.v(pts[j][i][0], pts[j][i][1], pts[j][i][2], (s * nx) / l, (s * ny) / l, (s * nz) / l, uAlong, vAlong));
    }
    idx.push(row);
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      if (opts.flip) emit.quad(idx[j][i], idx[j + 1][i], idx[j + 1][i + 1], idx[j][i + 1]);
      else emit.quad(idx[j][i], idx[j][i + 1], idx[j + 1][i + 1], idx[j + 1][i]);
    }
  }
  return idx;
}
