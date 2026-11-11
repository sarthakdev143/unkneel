// A small modelling kit for the soldier: lofted tubes, bevelled boxes, swept
// straps and parametric shells, all written into ONE vertex stream in which
// every vertex belongs to exactly one bone (rigid skinning). Build time only;
// nothing here runs per frame.

import * as THREE from 'three';
import { MIRROR } from './rig.js';

const TAU = Math.PI * 2;

/**
 * Per-vertex surface parameters read by the soldier shader:
 * [roughness scale, weave strength, fold strength, camouflage amount].
 */
export const SURF = Object.freeze({
  cloth: [1.0, 1.0, 1.0, 1.0],
  shirt: [1.0, 1.0, 0.6, 0.0],
  nylon: [0.9, 1.0, 0.0, 0.35],
  webbing: [0.86, 0.8, 0.0, 0.0],
  glove: [0.8, 0.55, 0.3, 0.0],
  leather: [0.9, 0.4, 0.0, 0.0],
  rubber: [0.92, 0.12, 0.0, 0.0],
  polymer: [0.56, 0.08, 0.0, 0.0],
  lens: [0.1, 0.0, 0.0, 0.0],
  mask: [0.95, 0.9, 0.35, 0.0],
});

/** Superellipse ring: `n` points as [a, b] pairs, a = ra * cos, b = rb * sin; separate radii for the -b side and the -a side. */
export function ell(n, ra, rbPos, rbNeg = rbPos, sq = 2, raNeg = ra) {
  const out = new Float64Array(n * 2);
  const e = 2 / sq;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const ca = Math.sign(c) * Math.abs(c) ** e;
    const sa = Math.sign(s) * Math.abs(s) ** e;
    out[i * 2] = ca * (ca >= 0 ? ra : raNeg);
    out[i * 2 + 1] = sa * (sa >= 0 ? rbPos : rbNeg);
  }
  return out;
}

/** Rounded rectangle ring of size w x d with corner radius r, `k` segments per corner. */
export function rrect(w, d, r, k = 1) {
  const pts = [];
  const hw = w / 2 - r;
  const hd = d / 2 - r;
  const corners = [
    [hw, hd, 0],
    [-hw, hd, Math.PI / 2],
    [-hw, -hd, Math.PI],
    [hw, -hd, Math.PI * 1.5],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= k; i++) {
      const a = a0 + (i / k) * (Math.PI / 2);
      pts.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
  }
  return Float64Array.from(pts);
}

export class MeshKit {
  /** @param {0|1} lod */
  constructor(lod = 0) {
    this.lod = lod;
    this.pos = [];
    this.slot = [];
    this.shade = [];
    this.bone = [];
    this.surf = [];
    this.idx = [];
    /** Current style: applied to every vertex unless a ring overrides a field. */
    this.s = { bone: 0, slot: 0, shade: 1, surf: SURF.cloth };
    this.m = new THREE.Matrix4();
    this.stack = [];
    this.flip = false;
    this._v = new THREE.Vector3();
  }

  /** Radial segment count for this LOD (always even). */
  seg(n) {
    return this.lod === 0 ? n : Math.max(6, Math.round((n * 0.6) / 2) * 2);
  }

  set(style) {
    Object.assign(this.s, style);
    return this;
  }

  /** Run `fn` with a local frame at `pos`, rotated by euler XYZ `rot`. */
  at(pos, rot, fn) {
    this.stack.push(this.m.clone());
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(pos[0], pos[1], pos[2]),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rot?.[0] || 0, rot?.[1] || 0, rot?.[2] || 0, 'XYZ')),
      new THREE.Vector3(1, 1, 1),
    );
    this.m.multiply(local);
    fn();
    this.m.copy(this.stack.pop());
  }

  /** Run `fn` once per side: authored for the right (+X) side, mirrored to the left with the partner bones. */
  sides(fn) {
    fn(1);
    const saved = { ...this.s };
    this.flip = true;
    fn(-1);
    this.flip = false;
    this.s = saved;
  }

  vert(x, y, z, o) {
    const v = this._v.set(x, y, z).applyMatrix4(this.m);
    const s = this.s;
    let bone = o && o.bone !== undefined ? o.bone : s.bone;
    if (this.flip) {
      v.x = -v.x;
      bone = MIRROR[bone];
    }
    this.pos.push(v.x, v.y, v.z);
    this.bone.push(bone);
    this.slot.push(o && o.slot !== undefined ? o.slot : s.slot);
    this.shade.push((o && o.shade !== undefined ? o.shade : 1) * s.shade);
    const surf = o && o.surf ? o.surf : s.surf;
    this.surf.push(surf[0], surf[1], surf[2], surf[3]);
    return this.pos.length / 3 - 1;
  }

  mark() {
    return { v: this.pos.length / 3, i: this.idx.length };
  }

  /** Move the vertices added since `mark` with fn(x, y, z) -> [x, y, z] (model space). */
  warp(mark, fn) {
    for (let i = mark.v * 3; i < this.pos.length; i += 3) {
      const p = fn(this.pos[i], this.pos[i + 1], this.pos[i + 2]);
      this.pos[i] = p[0];
      this.pos[i + 1] = p[1];
      this.pos[i + 2] = p[2];
    }
  }

  /** Make the triangles added since `mark` face away from `inside` (default: their centroid). */
  orient(mark, inside) {
    const p = this.pos;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    if (inside) {
      const v = this._v.set(inside[0], inside[1], inside[2]).applyMatrix4(this.m);
      cx = this.flip ? -v.x : v.x;
      cy = v.y;
      cz = v.z;
    } else {
      const n = p.length / 3 - mark.v;
      for (let i = mark.v * 3; i < p.length; i += 3) {
        cx += p[i];
        cy += p[i + 1];
        cz += p[i + 2];
      }
      cx /= n;
      cy /= n;
      cz /= n;
    }
    let vol = 0;
    for (let i = mark.i; i < this.idx.length; i += 3) {
      const a = this.idx[i] * 3;
      const b = this.idx[i + 1] * 3;
      const c = this.idx[i + 2] * 3;
      const ax = p[a] - cx;
      const ay = p[a + 1] - cy;
      const az = p[a + 2] - cz;
      const bx = p[b] - cx;
      const by = p[b + 1] - cy;
      const bz = p[b + 2] - cz;
      const dx = p[c] - cx;
      const dy = p[c + 1] - cy;
      const dz = p[c + 2] - cz;
      vol += ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx);
    }
    if (vol < 0) {
      for (let i = mark.i; i < this.idx.length; i += 3) {
        const t = this.idx[i + 1];
        this.idx[i + 1] = this.idx[i + 2];
        this.idx[i + 2] = t;
      }
    }
  }

  /**
   * Skin a stack of rings. Ring: { c: [x,y,z], u: [x,y,z], v: [x,y,z], pts: [a,b]*n }
   * plus optional style overrides (bone, slot, shade, surf), `crease` (hard
   * edge after this ring) and `fine` (dropped at lod 1).
   * @param {Array<any>} rings
   * @param {{capA?: boolean|number, capB?: boolean|number, softCaps?: boolean, inside?: number[]}} [opts] cap = true or a bulge in metres
   */
  loft(rings, opts = {}) {
    const mark = this.mark();
    const rows = [];
    const used = rings.filter((r) => !(r.fine && this.lod > 0));
    const addRow = (r) => {
      const n = r.pts.length / 2;
      const row = new Array(n);
      for (let i = 0; i < n; i++) {
        const a = r.pts[i * 2];
        const b = r.pts[i * 2 + 1];
        row[i] = this.vert(r.c[0] + r.u[0] * a + r.v[0] * b, r.c[1] + r.u[1] * a + r.v[1] * b, r.c[2] + r.u[2] * a + r.v[2] * b, r);
      }
      return row;
    };
    for (const r of used) {
      rows.push({ row: addRow(r), link: true });
      if (r.crease) rows.push({ row: addRow(r), link: false });
    }
    for (let j = 0; j + 1 < rows.length; j++) {
      if (!rows[j + 1].link) continue;
      const a = rows[j].row;
      const b = rows[j + 1].row;
      const n = a.length;
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n;
        this.idx.push(a[i], a[k], b[k], a[i], b[k], b[i]);
      }
    }
    const cap = (ring, spec, sign) => {
      if (spec === undefined || spec === false) return;
      const bulge = typeof spec === 'number' ? spec : 0;
      const row = opts.softCaps ? rows[sign < 0 ? 0 : rows.length - 1].row : addRow(ring);
      const ax = ring.u[1] * ring.v[2] - ring.u[2] * ring.v[1];
      const ay = ring.u[2] * ring.v[0] - ring.u[0] * ring.v[2];
      const az = ring.u[0] * ring.v[1] - ring.u[1] * ring.v[0];
      const centre = this.vert(ring.c[0] + ax * bulge * sign, ring.c[1] + ay * bulge * sign, ring.c[2] + az * bulge * sign, ring);
      const n = row.length;
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n;
        if (sign < 0) this.idx.push(centre, row[k], row[i]);
        else this.idx.push(centre, row[i], row[k]);
      }
    };
    cap(used[0], opts.capA, -1);
    cap(used[used.length - 1], opts.capB, 1);
    this.orient(mark, opts.inside);
    return mark;
  }

  /**
   * Vertical tube. Rings: [y, cx, cz, rx, rzFront, rzBack?, extra?]; front is -Z.
   * `extra` may carry style overrides, `sq` (squareness), `crease`, `fine`.
   */
  tubeY(n, rings, opts) {
    const N = this.seg(n);
    return this.loft(
      rings.map(([y, cx, cz, rx, rzF, rzB, extra]) => ({ c: [cx, y, cz], u: [1, 0, 0], v: [0, 0, 1], pts: ell(N, rx, rzB ?? rzF, rzF, extra?.sq ?? 2), ...extra })),
      opts,
    );
  }

  /** Horizontal tube along Z. Rings: [z, cx, cy, rx, ryTop, ryBottom?, extra?]. */
  tubeZ(n, rings, opts) {
    const N = this.seg(n);
    return this.loft(
      rings.map(([z, cx, cy, rx, ryT, ryB, extra]) => ({ c: [cx, cy, z], u: [1, 0, 0], v: [0, 1, 0], pts: ell(N, rx, ryT, ryB ?? ryT, extra?.sq ?? 2), ...extra })),
      opts,
    );
  }

  /**
   * Bevelled box centred on `c`, size [w, h, d], optional euler `rot`.
   * @param {{bevel?: number, round?: number, taper?: number, rot?: number[], k?: number, top?: object, bottom?: object, lite?: boolean}} [o]
   *   taper scales the top face; top / bottom are style overrides for the end rings; lite = two rings (small parts)
   */
  box(c, size, o = {}) {
    const [w, h, d] = size;
    const bev = o.bevel ?? Math.min(w, h, d) * 0.16;
    const r = o.round ?? bev;
    const k = this.lod === 0 ? (o.k ?? 1) : 1;
    const taper = o.taper ?? 1;
    let mark;
    this.at(c, o.rot, () => {
      const ring = (y, grow, scale, extra) => ({
        c: [0, y, 0],
        u: [1, 0, 0],
        v: [0, 0, 1],
        pts: rrect(Math.max(1e-4, (w + grow * 2) * scale), Math.max(1e-4, (d + grow * 2) * scale), Math.max(1e-4, r + Math.min(0, grow)), k),
        ...extra,
      });
      const rings =
        this.lod === 0 && !o.lite
          ? [ring(-h / 2, -bev, 1, o.bottom), ring(-h / 2 + bev, 0, 1, o.bottom), ring(h / 2 - bev, 0, taper, o.top), ring(h / 2, -bev, taper, o.top)]
          : [ring(-h / 2, -bev * 0.5, 1, o.bottom), ring(h / 2, -bev * 0.5, taper, o.top)];
      mark = this.loft(rings, { capA: true, capB: true, softCaps: true });
    });
    return mark;
  }

  /**
   * Sweep a flat band (width x thickness) along a polyline.
   * @param {number[][]} path points [x, y, z]
   * @param {number} width across `side`
   * @param {number} thick along the surface normal
   * @param {{normal?: number[]|((i: number) => number[]), closed?: boolean, caps?: boolean, widths?: number[]}} [o] normal = outward direction (per point or constant)
   */
  strap(path, width, thick, o = {}) {
    const n = path.length;
    const rings = [];
    const t = new THREE.Vector3();
    const nn = new THREE.Vector3();
    const side = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const a = path[o.closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
      const b = path[o.closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
      t.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      const given = typeof o.normal === 'function' ? o.normal(i) : o.normal || [0, 0, -1];
      nn.set(given[0], given[1], given[2]);
      nn.addScaledVector(t, -nn.dot(t)).normalize();
      side.crossVectors(t, nn).normalize();
      const w = (o.widths ? o.widths[i] : width) / 2;
      rings.push({ c: path[i], u: [side.x, side.y, side.z], v: [nn.x, nn.y, nn.z], pts: Float64Array.from([w, 0, w, thick, -w, thick, -w, 0]) });
    }
    if (o.closed) rings.push(rings[0]);
    return this.loft(rings, o.closed || o.caps === false ? {} : { capA: true, capB: true, softCaps: true });
  }

  /**
   * Parametric surface fn(u, v) -> [x, y, z, shade?], u closed around, v from 0 to 1.
   * @param {{pole?: boolean, open?: boolean, inside?: number[]}} [o] pole: the v = 1 row collapses to a point; open: u is not closed
   */
  shell(nu, nv, fn, o = {}) {
    const mark = this.mark();
    const rows = [];
    const cols = o.open ? nu + 1 : nu;
    for (let j = 0; j <= nv; j++) {
      const v = j / nv;
      if (o.pole && j === nv) {
        const p = fn(0, 1);
        rows.push([this.vert(p[0], p[1], p[2], p[3] !== undefined ? { shade: p[3] } : undefined)]);
        break;
      }
      const row = [];
      for (let i = 0; i < cols; i++) {
        const p = fn(i / nu, v);
        row.push(this.vert(p[0], p[1], p[2], p[3] !== undefined ? { shade: p[3] } : undefined));
      }
      rows.push(row);
    }
    for (let j = 0; j + 1 < rows.length; j++) {
      const a = rows[j];
      const b = rows[j + 1];
      const span = o.open ? nu : cols;
      for (let i = 0; i < span; i++) {
        const k = o.open ? i + 1 : (i + 1) % cols;
        if (b.length === 1) this.idx.push(a[i], a[k], b[0]);
        else this.idx.push(a[i], a[k], b[k], a[i], b[k], b[i]);
      }
    }
    this.orient(mark, o.inside);
    return mark;
  }

  /** Area-weighted smooth normals over shared vertices (hard edges are duplicated vertices). */
  normals() {
    const p = this.pos;
    const out = new Float32Array(p.length);
    for (let i = 0; i < this.idx.length; i += 3) {
      const a = this.idx[i] * 3;
      const b = this.idx[i + 1] * 3;
      const c = this.idx[i + 2] * 3;
      const ux = p[b] - p[a];
      const uy = p[b + 1] - p[a + 1];
      const uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a];
      const vy = p[c + 1] - p[a + 1];
      const vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      for (const k of [a, b, c]) {
        out[k] += nx;
        out[k + 1] += ny;
        out[k + 2] += nz;
      }
    }
    for (let i = 0; i < out.length; i += 3) {
      const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
      out[i] /= l;
      out[i + 1] /= l;
      out[i + 2] /= l;
    }
    return out;
  }
}
