// The two outline solids of the weapon parts library (the third solid, the
// chamfered box, is in geo.js):
//
//   extrude  a 2D outline (with holes) pushed along an axis, rims chamfered
//   lathe    a 2D outline spun around an axis (barrels, tubes, knobs, lenses)
//
// Both use face-weighted normals (see geo.js): a short chamfer or fillet
// segment takes its shading from the long faces beside it.

import * as THREE from 'three';
import { Geo, UV_PER_M } from './geo.js';

const S = UV_PER_M;
const TAU = Math.PI * 2;

/** Signed area of a 2D ring (positive = counter-clockwise). */
function ringArea(pts) {
  let a = 0;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k];
    const q = pts[(k + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Copy a ring without repeated points, wound counter-clockwise (`ccw`) or clockwise. */
function cleanRing(pts, ccw) {
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-7 && Math.abs(last[1] - p[1]) < 1e-7) continue;
    out.push([p[0], p[1]]);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && Math.abs(last[0] - first[0]) < 1e-7 && Math.abs(last[1] - first[1]) < 1e-7) out.pop();
  if (ringArea(out) > 0 !== ccw) out.reverse();
  return out;
}

/**
 * Per-vertex data of one ring: edge normals, mitre vectors and the wall
 * normals (shared across an edge pair when the turn is gentler than `smoothCos`).
 */
function ringFrame(pts, smoothCos) {
  const N = pts.length;
  const en = new Array(N);
  const el = new Array(N);
  for (let k = 0; k < N; k++) {
    const p = pts[k];
    const q = pts[(k + 1) % N];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy) || 1e-9;
    el[k] = len;
    en[k] = [dy / len, -dx / len];
  }
  const mitre = new Array(N);
  const nIn = new Array(N);
  const nOut = new Array(N);
  const hard = new Array(N);
  for (let k = 0; k < N; k++) {
    const a = en[(k + N - 1) % N];
    const b = en[k];
    const cos = a[0] * b[0] + a[1] * b[1];
    const f = 1 / Math.max(0.25, 1 + cos);
    mitre[k] = [(a[0] + b[0]) * f, (a[1] + b[1]) * f];
    if (cos >= smoothCos) {
      // Face-weighted: the longer edge dominates, so a flat run next to a fillet stays flat.
      const wa = el[(k + N - 1) % N] ** 3;
      const wb = el[k] ** 3;
      let nx = a[0] * wa + b[0] * wb;
      let ny = a[1] * wa + b[1] * wb;
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
      nIn[k] = nOut[k] = [nx, ny];
      hard[k] = false;
    } else {
      nIn[k] = a;
      nOut[k] = b;
      hard[k] = true;
    }
  }
  return { N, en, el, mitre, nIn, nOut, hard };
}

/**
 * Push a 2D outline along +Z from `z0` to `z1`. The outline is a list of
 * `[x, y]` points in either winding; `opts.holes` are further outlines cut
 * through it. Both rims are chamfered by `bevel` (or `bevel0` / `bevel1` per
 * end); hole rims by at most `holeBevel` (default 0.8 mm; `bevelHoles: false`
 * leaves them sharp). A cap can be left off with `cap0: false` / `cap1: false` when that end
 * is buried in another part. Outline corners sharper than `smooth` radians
 * (default 40°) stay hard, gentler ones shade as one curved surface.
 * @param {Array<number[]>} outline
 * @param {number} z0 @param {number} z1
 * @param {{holes?: Array<Array<number[]>>, bevel?: number, bevel0?: number, bevel1?: number, bevelHoles?: boolean, holeBevel?: number, cap0?: boolean, cap1?: boolean, smooth?: number}} [opts]
 * @returns {Geo}
 */
export function extrude(outline, z0, z1, opts = {}) {
  const g = new Geo();
  if (z1 < z0) [z0, z1] = [z1, z0];
  const depth = z1 - z0;
  const smoothCos = Math.cos(opts.smooth ?? 0.7);
  const limit = depth * 0.45;
  const b0 = Math.max(0, Math.min(opts.bevel0 ?? opts.bevel ?? 0, limit));
  const b1 = Math.max(0, Math.min(opts.bevel1 ?? opts.bevel ?? 0, limit));
  const holeBevel = opts.bevelHoles === false ? 0 : opts.holeBevel ?? 0.0008;
  const rings = [cleanRing(outline, true)];
  for (const hole of opts.holes || []) rings.push(cleanRing(hole, false));
  const frames = rings.map((r) => ringFrame(r, smoothCos));
  const ends = [
    { z: z0, b: b0, nz: -1, cap: opts.cap0 !== false, ids: [] },
    { z: z1, b: b1, nz: 1, cap: opts.cap1 !== false, ids: [] },
  ];

  for (let r = 0; r < rings.length; r++) {
    const pts = rings[r];
    const f = frames[r];
    const N = f.N;
    // Holes get their own, small rim bevel: a big roll on the outline must not eat a slot.
    const rb = r === 0 ? [b0, b1] : [Math.min(b0, holeBevel), Math.min(b1, holeBevel)];
    // Wall vertices at both levels: [level][k] = { in, out }. Vertex 0 is always split so the UV seam is clean.
    const wall = [[], []];
    let run = 0;
    const dist = new Array(N + 1);
    for (let k = 0; k < N; k++) {
      dist[k] = run;
      run += f.el[k];
    }
    dist[N] = run;
    for (let level = 0; level < 2; level++) {
      const e = ends[level];
      const z = level === 0 ? e.z + rb[0] : e.z - rb[1];
      for (let k = 0; k < N; k++) {
        const p = pts[k];
        const uIn = (k === 0 ? dist[N] : dist[k]) * S;
        const uOut = dist[k] * S;
        const vIn = g.v(p[0], p[1], z, f.nIn[k][0], f.nIn[k][1], 0, uIn, z * S);
        const vOut = f.hard[k] || k === 0 ? g.v(p[0], p[1], z, f.nOut[k][0], f.nOut[k][1], 0, uOut, z * S) : vIn;
        wall[level].push({ in: vIn, out: vOut });
      }
    }
    for (let k = 0; k < N; k++) {
      const k1 = (k + 1) % N;
      const n = f.en[k];
      g.quad(wall[0][k].out, wall[0][k1].in, wall[1][k1].in, wall[1][k].out, n[0], n[1], 0);
    }
    // Caps rims (inset by the bevel) and the bevel strips that join them to the walls.
    for (let level = 0; level < 2; level++) {
      const e = ends[level];
      const b = rb[level];
      const rim = [];
      if (e.cap || b > 0) {
        for (let k = 0; k < N; k++) {
          const x = pts[k][0] - f.mitre[k][0] * b;
          const y = pts[k][1] - f.mitre[k][1] * b;
          rim.push(g.v(x, y, e.z, 0, 0, e.nz, x * S, y * S));
        }
      }
      e.ids.push(rim);
      if (b > 0) {
        for (let k = 0; k < N; k++) {
          const k1 = (k + 1) % N;
          const n = f.en[k];
          g.quad(wall[level][k].out, wall[level][k1].in, rim[k1], rim[k], n[0], n[1], e.nz);
        }
      }
    }
  }

  for (const e of ends) {
    if (!e.cap) continue;
    const contour = e.ids[0].map((id) => new THREE.Vector2(g.p[id * 3], g.p[id * 3 + 1]));
    const holes = e.ids.slice(1).map((rim) => rim.map((id) => new THREE.Vector2(g.p[id * 3], g.p[id * 3 + 1])));
    const flat = e.ids.flat();
    const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
    for (const face of faces) g.tri(flat[face[0]], flat[face[1]], flat[face[2]], 0, 0, e.nz);
  }
  return g;
}

/**
 * Spin an outline around the +Z axis. `outline` is a list of `[z, r]` points
 * in either direction; it is closed to the axis at both ends unless
 * `cap0: false` / `cap1: false` (the first / last point as written), so a
 * plain `[[z0, r], [z1, r]]` is a capped cylinder and a path that returns
 * along a smaller radius is a bore. Corners gentler than `smooth` radians
 * (default 50°) blend, so a short 45° step reads as a rolled edge.
 * `flat: true` facets the surface around the axis (hex nuts, octagon
 * barrels); `phase` turns the first corner away from +X. `inside: true`
 * turns the surface inside out (the lining of a tube you look through).
 * @param {Array<number[]>} outline
 * @param {{seg?: number, cap0?: boolean, cap1?: boolean, smooth?: number, flat?: boolean, phase?: number, inside?: boolean}} [opts]
 * @returns {Geo}
 */
export function lathe(outline, opts = {}) {
  const g = new Geo();
  const seg = Math.max(3, Math.round(opts.seg ?? 16));
  const smoothCos = Math.cos(opts.smooth ?? 0.87);
  const phase = opts.phase ?? 0;
  const pts = [];
  for (const p of outline) {
    const last = pts[pts.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-7 && Math.abs(last[1] - p[1]) < 1e-7) continue;
    pts.push([p[0], Math.max(0, p[1])]);
  }
  if (opts.cap0 !== false && pts[0][1] > 1e-6) pts.unshift([pts[0][0], 0]);
  if (opts.cap1 !== false && pts[pts.length - 1][1] > 1e-6) pts.push([pts[pts.length - 1][0], 0]);
  // The material lies on the axis side: its outline, closed along the axis, must run clockwise in (z, r).
  const closed = pts.concat([[pts[pts.length - 1][0], 0], [pts[0][0], 0]]);
  if (ringArea(closed) > 0 !== !!opts.inside) pts.reverse();
  const M = pts.length;
  let rRef = 0;
  for (const p of pts) rRef = Math.max(rRef, p[1]);
  // Segment normals in (z, r): [nz, nr].
  const sn = [];
  const sl = [];
  for (let k = 0; k < M - 1; k++) {
    const dz = pts[k + 1][0] - pts[k][0];
    const dr = pts[k + 1][1] - pts[k][1];
    const len = Math.hypot(dz, dr) || 1e-9;
    sn.push([-dr / len, dz / len]);
    sl.push(len);
  }
  // One or two rings per outline point: { z, r, nz, nr, v } and which ring each segment uses.
  const ringOut = new Array(M);
  const ringIn = new Array(M);
  const rings = [];
  let path = 0;
  for (let k = 0; k < M; k++) {
    if (k > 0) path += sl[k - 1];
    const a = k > 0 ? sn[k - 1] : null;
    const b = k < M - 1 ? sn[k] : null;
    const make = (n) => rings.push({ z: pts[k][0], r: pts[k][1], nz: n[0], nr: n[1], v: path * S }) - 1;
    if (a && b && a[0] * b[0] + a[1] * b[1] >= smoothCos) {
      const wa = sl[k - 1] ** 3;
      const wb = sl[k] ** 3;
      const nz = a[0] * wa + b[0] * wb;
      const nr = a[1] * wa + b[1] * wb;
      const len = Math.hypot(nz, nr) || 1;
      ringIn[k] = ringOut[k] = make([nz / len, nr / len]);
    } else {
      if (a) ringIn[k] = make(a);
      if (b) ringOut[k] = make(b);
    }
  }
  const circ = TAU * rRef * S;
  const cols = opts.flat ? seg * 2 : seg + 1;
  const base = [];
  for (const ring of rings) {
    base.push(g.vertexCount);
    for (let j = 0; j < cols; j++) {
      // Faceted: two columns per facet, both carrying the facet's own normal.
      const facet = opts.flat ? j >> 1 : j;
      const corner = opts.flat ? facet + (j & 1) : j;
      const a = phase + (corner / seg) * TAU;
      const na = opts.flat ? phase + ((facet + 0.5) / seg) * TAU : a;
      const c = Math.cos(a);
      const s = Math.sin(a);
      g.v(ring.r * c, ring.r * s, ring.z, ring.nr * Math.cos(na), ring.nr * Math.sin(na), ring.nz, (corner / seg) * circ, ring.v);
    }
  }
  for (let k = 0; k < M - 1; k++) {
    const A = base[ringOut[k]];
    const B = base[ringIn[k + 1]];
    const n = sn[k];
    for (let j = 0; j < seg; j++) {
      const j0 = opts.flat ? j * 2 : j;
      const mid = phase + ((j + 0.5) / seg) * TAU;
      g.quad(A + j0, A + j0 + 1, B + j0 + 1, B + j0, n[1] * Math.cos(mid), n[1] * Math.sin(mid), n[0]);
    }
  }
  return g;
}

const AXIS_X = new THREE.Matrix4().set(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1);
const AXIS_Y = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
const SPIN_X = new THREE.Matrix4().set(0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1);
const SPIN_Y = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);

/** Extrude a side profile of `[z, y]` points across the weapon, from `x0` to `x1`. */
export function extrudeX(profileZY, x0, x1, opts) {
  return extrude(profileZY, x0, x1, opts).transform(AXIS_X);
}

/** Extrude a plan profile of `[x, z]` points vertically, from `y0` to `y1`. */
export function extrudeY(profileXZ, y0, y1, opts) {
  return extrude(profileXZ, y0, y1, opts).transform(AXIS_Y);
}

/** Extrude a cross-section of `[x, y]` points along the barrel axis, from `z0` to `z1`. */
export function extrudeZ(profileXY, z0, z1, opts) {
  return extrude(profileXY, z0, z1, opts);
}

/** `lathe` around the X, Y or Z axis through the origin; the outline's first coordinate runs along that axis. */
export function latheAxis(outline, axis, opts) {
  const geo = lathe(outline, opts);
  if (axis === 'x') geo.transform(SPIN_X);
  else if (axis === 'y') geo.transform(SPIN_Y);
  return geo;
}

