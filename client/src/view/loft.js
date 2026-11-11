// Loft builder for the first-person arms: every piece of the sleeve and glove
// is a tube of rings (superellipse cross-sections along a path) with rounded
// end caps. Each ring carries up to two bone weights, each vertex a shade
// (baked ambient occlusion) and a colour slot, so one skinned mesh in two
// materials can hold both arms.

/** @typedef {{c: number[], u: number[], v: number[], rx: number, ry: number, n?: number, b: number[], shade?: number}} Ring */

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * Ring axes for a tube running along `dir`: `v` is `up` made perpendicular to
 * the path, `u = v x dir`, so `u x v` points along the path (the winding the
 * builder expects).
 * @returns {{u: number[], v: number[], w: number[]}}
 */
export function ringAxes(dir, up) {
  const w = norm(dir);
  const d = up[0] * w[0] + up[1] * w[1] + up[2] * w[2];
  const v = norm([up[0] - w[0] * d, up[1] - w[1] * d, up[2] - w[2] * d]);
  const u = cross(v, w);
  return { u, v, w };
}

/** Signed power: the superellipse coordinate. */
function spow(x, e) {
  return x < 0 ? -((-x) ** e) : x ** e;
}

export class LoftBuilder {
  constructor() {
    /** @type {number[]} */ this.pos = [];
    /** @type {number[]} */ this.shade = [];
    /** @type {number[]} */ this.slot = [];
    /** @type {number[]} four bone indices per vertex */ this.bone = [];
    /** @type {number[]} four weights per vertex */ this.weight = [];
    /** @type {number[][]} triangle indices per material */ this.tris = [[], []];
  }

  get vertexCount() {
    return this.pos.length / 3;
  }

  vertex(p, bones, shade, slot) {
    const i = this.pos.length / 3;
    this.pos.push(p[0], p[1], p[2]);
    this.shade.push(shade);
    this.slot.push(slot);
    this.bone.push(bones[0], bones[2] ?? bones[0], 0, 0);
    this.weight.push(bones[1], bones[3] ?? 0, 0, 0);
    return i;
  }

  /**
   * @param {Ring[]} rings in path order (`u x v` of every ring points toward the next one)
   * @param {object} o
   * @param {number} o.segs vertices per ring
   * @param {number} o.mat material index (0 fabric, 1 moulded rubber)
   * @param {number} o.slot colour slot of the piece
   * @param {'dome'|'flat'|null} [o.cap0] cap before the first ring
   * @param {'dome'|'flat'|null} [o.cap1] cap after the last ring
   * @param {number} [o.capLen0] dome length (default: the smaller radius)
   * @param {number} [o.capLen1]
   * @param {(i: number, theta: number, ring: Ring) => number} [o.mod] radial multiplier per vertex
   * @param {(i: number, theta: number, ring: Ring) => number} [o.shade] shade multiplier per vertex
   * @param {(i: number, theta: number, ring: Ring) => number} [o.slotAt] colour slot per vertex
   * @param {(i: number, theta: number, ring: Ring, p: number[]) => void} [o.warp] free-form edit of a vertex position
   */
  loft(rings, o) {
    const segs = o.segs;
    const tris = this.tris[o.mat];
    const bases = [];
    const put = (ring, i, scale, centre) => {
      const base = this.vertexCount;
      const e = 2 / (ring.n || 2);
      for (let k = 0; k < segs; k++) {
        const th = (k / segs) * Math.PI * 2;
        let x = spow(Math.cos(th), e) * ring.rx * scale;
        let y = spow(Math.sin(th), e) * ring.ry * scale;
        if (o.mod) {
          const m = o.mod(i, th, ring);
          x *= m;
          y *= m;
        }
        const p = [centre[0] + ring.u[0] * x + ring.v[0] * y, centre[1] + ring.u[1] * x + ring.v[1] * y, centre[2] + ring.u[2] * x + ring.v[2] * y];
        if (o.warp) o.warp(i, th, ring, p);
        const shade = (ring.shade ?? 1) * (o.shade ? o.shade(i, th, ring) : 1);
        this.vertex(p, ring.b, shade, o.slotAt ? o.slotAt(i, th, ring) : o.slot);
      }
      return base;
    };
    const dome = (ring, i, sign, len) => {
      // Two shrinking rings and a pole, along +/- the path direction.
      const w = cross(ring.u, ring.v);
      const out = [];
      for (const phi of [0.55, 1.1]) {
        const s = Math.sin(phi) * len * sign;
        out.push(put(ring, i, Math.cos(phi), [ring.c[0] + w[0] * s, ring.c[1] + w[1] * s, ring.c[2] + w[2] * s]));
      }
      const pole = this.vertex([ring.c[0] + w[0] * len * sign, ring.c[1] + w[1] * len * sign, ring.c[2] + w[2] * len * sign], ring.b, ring.shade ?? 1, o.slot);
      return { rings: out, pole };
    };
    const band = (a, b) => {
      for (let k = 0; k < segs; k++) {
        const k1 = (k + 1) % segs;
        tris.push(a + k, a + k1, b + k1, a + k, b + k1, b + k);
      }
    };
    const first = rings[0];
    const last = rings[rings.length - 1];
    let start = null;
    if (o.cap0 === 'dome') start = dome(first, 0, -1, o.capLen0 ?? Math.min(first.rx, first.ry));
    for (let i = 0; i < rings.length; i++) bases.push(put(rings[i], i, 1, rings[i].c));
    for (let i = 0; i + 1 < rings.length; i++) band(bases[i], bases[i + 1]);
    if (start) {
      band(start.rings[0], bases[0]);
      band(start.rings[1], start.rings[0]);
      for (let k = 0; k < segs; k++) tris.push(start.rings[1] + ((k + 1) % segs), start.rings[1] + k, start.pole);
    } else if (o.cap0 === 'flat') {
      const pole = this.vertex(first.c, first.b, first.shade ?? 1, o.slot);
      for (let k = 0; k < segs; k++) tris.push(bases[0] + ((k + 1) % segs), bases[0] + k, pole);
    }
    const end = bases[bases.length - 1];
    if (o.cap1 === 'dome') {
      const d = dome(last, rings.length - 1, 1, o.capLen1 ?? Math.min(last.rx, last.ry));
      band(end, d.rings[0]);
      band(d.rings[0], d.rings[1]);
      for (let k = 0; k < segs; k++) tris.push(d.rings[1] + k, d.rings[1] + ((k + 1) % segs), d.pole);
    } else if (o.cap1 === 'flat') {
      const pole = this.vertex(last.c, last.b, last.shade ?? 1, o.slot);
      for (let k = 0; k < segs; k++) tris.push(end + k, end + ((k + 1) % segs), pole);
    }
  }

  /** Area-weighted smooth normals over everything built so far. @returns {Float32Array} */
  normals() {
    const n = new Float32Array(this.pos.length);
    const p = this.pos;
    for (const tris of this.tris) {
      for (let t = 0; t < tris.length; t += 3) {
        const a = tris[t] * 3;
        const b = tris[t + 1] * 3;
        const c = tris[t + 2] * 3;
        const e1x = p[b] - p[a];
        const e1y = p[b + 1] - p[a + 1];
        const e1z = p[b + 2] - p[a + 2];
        const e2x = p[c] - p[a];
        const e2y = p[c + 1] - p[a + 1];
        const e2z = p[c + 2] - p[a + 2];
        const nx = e1y * e2z - e1z * e2y;
        const ny = e1z * e2x - e1x * e2z;
        const nz = e1x * e2y - e1y * e2x;
        for (const i of [a, b, c]) {
          n[i] += nx;
          n[i + 1] += ny;
          n[i + 2] += nz;
        }
      }
    }
    for (let i = 0; i < n.length; i += 3) {
      const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
      n[i] /= l;
      n[i + 1] /= l;
      n[i + 2] /= l;
    }
    return n;
  }
}
