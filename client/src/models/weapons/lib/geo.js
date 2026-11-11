// Geometry core of the weapon parts library: an indexed triangle soup writer
// (`Geo`), the chamfered `box`, and the placement matrix. The two outline
// solids, `extrude` and `lathe`, live in solids.js.
//
// Bevels use face-weighted normals: a chamfer strip owns no vertices, it
// re-uses the vertices of the two faces it joins, so it shades as a smooth
// round-over while the faces themselves stay perfectly flat. That is what
// lets a one-segment bevel catch the light like a machined edge.
//
// Every solid writes UVs at one fixed texel density (UV_PER_M repeats per
// metre), so a tiling finish texture has the same grain on every part.

import * as THREE from 'three';

/** Texture repeats per metre written into every UV (one repeat = 25 cm). */
export const UV_PER_M = 4;
const S = UV_PER_M;
const m3 = new THREE.Matrix3();
const v3 = new THREE.Vector3();

/** An indexed mesh under construction: positions, normals, uvs, triangles. */
export class Geo {
  constructor() {
    /** @type {number[]} */ this.p = [];
    /** @type {number[]} */ this.n = [];
    /** @type {number[]} */ this.t = [];
    /** @type {number[]} */ this.i = [];
  }

  get vertexCount() {
    return this.p.length / 3;
  }

  get triangleCount() {
    return this.i.length / 3;
  }

  /** Add a vertex. @returns {number} its index */
  v(x, y, z, nx, ny, nz, u, w) {
    const k = this.p.length / 3;
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.t.push(u, w);
    return k;
  }

  /** Add a triangle, wound so that its face normal agrees with (ex, ey, ez). Degenerate triangles are dropped. */
  tri(a, b, c, ex, ey, ez) {
    const p = this.p;
    const ax = p[a * 3];
    const ay = p[a * 3 + 1];
    const az = p[a * 3 + 2];
    const ux = p[b * 3] - ax;
    const uy = p[b * 3 + 1] - ay;
    const uz = p[b * 3 + 2] - az;
    const vx = p[c * 3] - ax;
    const vy = p[c * 3 + 1] - ay;
    const vz = p[c * 3 + 2] - az;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-20) return;
    if (cx * ex + cy * ey + cz * ez < 0) this.i.push(a, c, b);
    else this.i.push(a, b, c);
  }

  /** Add a quad given in ring order. */
  quad(a, b, c, d, ex, ey, ez) {
    this.tri(a, b, c, ex, ey, ez);
    this.tri(a, c, d, ex, ey, ez);
  }

  /** Append another Geo (optionally transformed by a Matrix4) to this one. */
  append(other, matrix) {
    const base = this.p.length / 3;
    const src = matrix ? other.clone().transform(matrix) : other;
    for (let k = 0; k < src.p.length; k++) this.p.push(src.p[k]);
    for (let k = 0; k < src.n.length; k++) this.n.push(src.n[k]);
    for (let k = 0; k < src.t.length; k++) this.t.push(src.t[k]);
    for (let k = 0; k < src.i.length; k++) this.i.push(src.i[k] + base);
    return this;
  }

  /** Append a copy of another Geo moved by (dx, dy, dz): the cheap way to repeat a part. */
  appendShifted(other, dx, dy, dz) {
    const base = this.p.length / 3;
    const p = other.p;
    for (let k = 0; k < p.length; k += 3) this.p.push(p[k] + dx, p[k + 1] + dy, p[k + 2] + dz);
    for (let k = 0; k < other.n.length; k++) this.n.push(other.n[k]);
    for (let k = 0; k < other.t.length; k++) this.t.push(other.t[k]);
    for (let k = 0; k < other.i.length; k++) this.i.push(other.i[k] + base);
    return this;
  }

  clone() {
    const g = new Geo();
    g.p = this.p.slice();
    g.n = this.n.slice();
    g.t = this.t.slice();
    g.i = this.i.slice();
    return g;
  }

  /** Transform in place. A mirroring matrix flips the winding so faces stay outward. */
  transform(matrix) {
    const e = matrix.elements;
    const p = this.p;
    const n = this.n;
    m3.getNormalMatrix(matrix);
    for (let k = 0; k < p.length; k += 3) {
      const x = p[k];
      const y = p[k + 1];
      const z = p[k + 2];
      p[k] = e[0] * x + e[4] * y + e[8] * z + e[12];
      p[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      p[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      v3.set(n[k], n[k + 1], n[k + 2]).applyMatrix3(m3).normalize();
      n[k] = v3.x;
      n[k + 1] = v3.y;
      n[k + 2] = v3.z;
    }
    if (matrix.determinant() < 0) {
      const i = this.i;
      for (let k = 0; k < i.length; k += 3) {
        const tmp = i[k + 1];
        i[k + 1] = i[k + 2];
        i[k + 2] = tmp;
      }
    }
    return this;
  }

  translate(x, y, z) {
    const p = this.p;
    for (let k = 0; k < p.length; k += 3) {
      p[k] += x;
      p[k + 1] += y;
      p[k + 2] += z;
    }
    return this;
  }

  /** Move every vertex through `fn(x, y, z, out)` (small shape tweaks: tapers, bends). Normals are kept. */
  warp(fn) {
    const p = this.p;
    const out = [0, 0, 0];
    for (let k = 0; k < p.length; k += 3) {
      fn(p[k], p[k + 1], p[k + 2], out);
      p[k] = out[0];
      p[k + 1] = out[1];
      p[k + 2] = out[2];
    }
    return this;
  }

  /** @returns {THREE.BufferGeometry} with position, normal, uv and an index */
  toBufferGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.t), 2));
    const Index = this.p.length / 3 > 65535 ? Uint32Array : Uint16Array;
    g.setIndex(new THREE.BufferAttribute(new Index(this.i), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * A block centred on the origin, `w` along X, `h` along Y, `d` along Z, with
 * all twelve edges chamfered by `bevel` metres (0 = a plain box, 12 triangles;
 * otherwise 44 triangles on 24 vertices).
 * @param {number} w @param {number} h @param {number} d
 * @param {{bevel?: number}} [opts]
 * @returns {Geo}
 */
export function box(w, h, d, opts = {}) {
  const g = new Geo();
  const hs = [w / 2, h / 2, d / 2];
  const b = Math.max(0, Math.min(opts.bevel ?? 0, 0.45 * Math.min(w, h, d)));
  const id = new Array(24);
  const key = (a, sa, su, sv) => a * 8 + (sa > 0 ? 4 : 0) + (su > 0 ? 2 : 0) + (sv > 0 ? 1 : 0);
  const pos = [0, 0, 0];
  const nrm = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    const u = (a + 1) % 3;
    const v = (a + 2) % 3;
    for (let sa = -1; sa <= 1; sa += 2) {
      for (let su = -1; su <= 1; su += 2) {
        for (let sv = -1; sv <= 1; sv += 2) {
          pos[a] = sa * hs[a];
          pos[u] = su * (hs[u] - b);
          pos[v] = sv * (hs[v] - b);
          nrm[a] = sa;
          nrm[u] = 0;
          nrm[v] = 0;
          const tu = a === 0 ? pos[2] : pos[0];
          const tv = a === 1 ? pos[2] : pos[1];
          id[key(a, sa, su, sv)] = g.v(pos[0], pos[1], pos[2], nrm[0], nrm[1], nrm[2], tu * S, tv * S);
        }
      }
      nrm[a] = sa;
      nrm[u] = 0;
      nrm[v] = 0;
      g.quad(id[key(a, sa, -1, -1)], id[key(a, sa, 1, -1)], id[key(a, sa, 1, 1)], id[key(a, sa, -1, 1)], nrm[0], nrm[1], nrm[2]);
    }
  }
  if (b <= 0) return g;
  // Edge strips: between face `a` and face `u`, running along the third axis.
  for (let a = 0; a < 3; a++) {
    const u = (a + 1) % 3;
    const v = (a + 2) % 3;
    for (let sa = -1; sa <= 1; sa += 2) {
      for (let su = -1; su <= 1; su += 2) {
        nrm[a] = sa;
        nrm[u] = su;
        nrm[v] = 0;
        g.quad(id[key(a, sa, su, -1)], id[key(a, sa, su, 1)], id[key(u, su, 1, sa)], id[key(u, su, -1, sa)], nrm[0], nrm[1], nrm[2]);
      }
    }
  }
  for (let sx = -1; sx <= 1; sx += 2) {
    for (let sy = -1; sy <= 1; sy += 2) {
      for (let sz = -1; sz <= 1; sz += 2) {
        g.tri(id[key(0, sx, sy, sz)], id[key(1, sy, sz, sx)], id[key(2, sz, sx, sy)], sx, sy, sz);
      }
    }
  }
  return g;
}

const euler = new THREE.Euler();
const quat = new THREE.Quaternion();
const scl = new THREE.Vector3();
const posv = new THREE.Vector3();

/**
 * Matrix for a placement `{ at: [x, y, z], rot: [rx, ry, rz], scale: s | [sx, sy, sz] }`
 * (rotation in radians, applied X then Y then Z, before the move).
 * @param {{at?: number[], rot?: number[], scale?: number|number[]}} place
 * @param {THREE.Matrix4} out
 */
export function placement(place, out) {
  const at = place.at || [0, 0, 0];
  const rot = place.rot || [0, 0, 0];
  const s = place.scale ?? 1;
  euler.set(rot[0], rot[1], rot[2], 'ZYX');
  quat.setFromEuler(euler);
  if (typeof s === 'number') scl.set(s, s, s);
  else scl.set(s[0], s[1], s[2]);
  return out.compose(posv.set(at[0], at[1], at[2]), quat, scl);
}
