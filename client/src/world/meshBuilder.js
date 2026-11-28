// Growable indexed-mesh accumulator on typed arrays. Every merged mesh of the
// environment (static world, props, decals, cables, backdrop) is collected in
// one of these and turned into a BufferGeometry once.

import * as THREE from 'three';

/**
 * @typedef {object} MeshLayout
 * @property {boolean} [uv]     2 floats per vertex
 * @property {3|4|0} [color]    linear RGB (or RGBA) per vertex; 0 = none
 * @property {boolean} [sample] one int per vertex: index of its light-bake sample (static world)
 * @property {boolean} [sway]   one float per vertex: wind weight 0 pinned .. 1 free
 * @property {boolean} [bake]   two floats per vertex written directly (props: ambient, height), see CONTRACT 9.5
 */

function grow(array, needed) {
  if (needed <= array.length) return array;
  let size = array.length * 2;
  while (size < needed) size *= 2;
  const next = new /** @type {any} */ (array.constructor)(size);
  next.set(array);
  return next;
}

export class MeshBuilder {
  /**
   * @param {MeshLayout} [layout] @param {number} [capacity] vertices reserved up front
   * @param {number} [indexCapacity] indices reserved up front (three per vertex by default)
   */
  constructor(layout = {}, capacity = 256, indexCapacity = capacity * 3) {
    this.layout = { uv: !!layout.uv, color: layout.color ?? 3, sample: !!layout.sample, sway: !!layout.sway, bake: !!layout.bake };
    this.count = 0;
    this.indexCount = 0;
    this.position = new Float32Array(capacity * 3);
    this.normal = new Float32Array(capacity * 3);
    this.color = this.layout.color ? new Float32Array(capacity * this.layout.color) : null;
    this.uv = this.layout.uv ? new Float32Array(capacity * 2) : null;
    this.sample = this.layout.sample ? new Int32Array(capacity) : null;
    this.sway = this.layout.sway ? new Float32Array(capacity) : null;
    this.bake = this.layout.bake ? new Float32Array(capacity * 2) : null;
    this.index = new Uint32Array(Math.max(3, indexCapacity));
    /** Times an array was outgrown and reallocated (its old one left as garbage): 0 when sized up front. */
    this.grown = 0;
  }

  get triangles() {
    return this.indexCount / 3;
  }

  /**
   * Make room for `n` more vertices (and `indices` more indices) in one step, when the caller
   * knows what is coming: growing by doubling leaves every outgrown array behind as garbage.
   */
  reserve(n, indices = 0) {
    if (indices > 0 && this.indexCount + indices > this.index.length) {
      this.index = grow(this.index, this.indexCount + indices);
      this.grown++;
    }
    const need = this.count + n;
    if (need * 3 > this.position.length) this.grown++;
    this.position = grow(this.position, need * 3);
    this.normal = grow(this.normal, need * 3);
    if (this.color) this.color = grow(this.color, need * this.layout.color);
    if (this.uv) this.uv = grow(this.uv, need * 2);
    if (this.sample) this.sample = grow(this.sample, need);
    if (this.sway) this.sway = grow(this.sway, need);
    if (this.bake) this.bake = grow(this.bake, need * 2);
  }

  /**
   * Append one vertex; colour, uv, sample and sway are written by the setters below.
   * @returns {number} its index
   */
  vertex(x, y, z, nx, ny, nz) {
    const i = this.count;
    if ((i + 1) * 3 > this.position.length) this.reserve(1);
    const o = i * 3;
    this.position[o] = x;
    this.position[o + 1] = y;
    this.position[o + 2] = z;
    this.normal[o] = nx;
    this.normal[o + 1] = ny;
    this.normal[o + 2] = nz;
    this.count = i + 1;
    return i;
  }

  setColor(i, r, g, b, a = 1) {
    const n = this.layout.color;
    if (!n) return;
    const o = i * n;
    const c = /** @type {Float32Array} */ (this.color);
    c[o] = r;
    c[o + 1] = g;
    c[o + 2] = b;
    if (n === 4) c[o + 3] = a;
  }

  setUv(i, u, v) {
    if (!this.uv) return;
    this.uv[i * 2] = u;
    this.uv[i * 2 + 1] = v;
  }

  setSample(i, sample) {
    if (this.sample) this.sample[i] = sample;
  }

  setSway(i, weight) {
    if (this.sway) this.sway[i] = weight;
  }

  setBake(i, ambient, height) {
    if (!this.bake) return;
    this.bake[i * 2] = ambient;
    this.bake[i * 2 + 1] = height;
  }

  tri(a, b, c) {
    if (this.indexCount + 3 > this.index.length) this.index = grow(this.index, this.indexCount + 3);
    const o = this.indexCount;
    this.index[o] = a;
    this.index[o + 1] = b;
    this.index[o + 2] = c;
    this.indexCount = o + 3;
  }

  /** Two triangles a-b-c, a-c-d (corners counter-clockwise seen from outside). */
  quad(a, b, c, d) {
    if (this.indexCount + 6 > this.index.length) this.index = grow(this.index, this.indexCount + 6);
    const o = this.indexCount;
    const ix = this.index;
    ix[o] = a;
    ix[o + 1] = b;
    ix[o + 2] = c;
    ix[o + 3] = a;
    ix[o + 4] = c;
    ix[o + 5] = d;
    this.indexCount = o + 6;
  }

  /**
   * Append another builder's (or a raw geometry's) vertices transformed by a
   * matrix. Colours are multiplied by `tint` (linear RGB triple) when given.
   * @param {{count: number, indexCount: number, position: Float32Array, normal: Float32Array, color: Float32Array|null, uv: Float32Array|null, sway: Float32Array|null, index: Uint32Array|Uint16Array, layout: {color: number}}} src
   * @param {THREE.Matrix4|null} matrix
   * @param {number[]|null} [tint]
   * @param {number[]|null} [bake] [ambient, height] written to every appended vertex (layout.bake)
   */
  append(src, matrix, tint = null, bake = null) {
    const base = this.count;
    const n = src.count;
    this.reserve(n);
    const e = matrix ? matrix.elements : null;
    const sp = src.position;
    const sn = src.normal;
    const dp = this.position;
    const dn = this.normal;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const d = (base + i) * 3;
      const x = sp[o];
      const y = sp[o + 1];
      const z = sp[o + 2];
      const nx = sn[o];
      const ny = sn[o + 1];
      const nz = sn[o + 2];
      if (e) {
        dp[d] = e[0] * x + e[4] * y + e[8] * z + e[12];
        dp[d + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        dp[d + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        // Props are placed with rotation and uniform scale only, so the normal needs no inverse transpose.
        let tx = e[0] * nx + e[4] * ny + e[8] * nz;
        let ty = e[1] * nx + e[5] * ny + e[9] * nz;
        let tz = e[2] * nx + e[6] * ny + e[10] * nz;
        const len = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
        tx /= len;
        ty /= len;
        tz /= len;
        dn[d] = tx;
        dn[d + 1] = ty;
        dn[d + 2] = tz;
      } else {
        dp[d] = x;
        dp[d + 1] = y;
        dp[d + 2] = z;
        dn[d] = nx;
        dn[d + 1] = ny;
        dn[d + 2] = nz;
      }
    }
    const cn = this.layout.color;
    if (cn && this.color) {
      const sc = src.color;
      const scn = src.layout.color;
      for (let i = 0; i < n; i++) {
        const d = (base + i) * cn;
        let r = 1;
        let g = 1;
        let b = 1;
        let a = 1;
        if (sc && scn) {
          r = sc[i * scn];
          g = sc[i * scn + 1];
          b = sc[i * scn + 2];
          if (scn === 4) a = sc[i * scn + 3];
        }
        if (tint) {
          r *= tint[0];
          g *= tint[1];
          b *= tint[2];
        }
        this.color[d] = r;
        this.color[d + 1] = g;
        this.color[d + 2] = b;
        if (cn === 4) this.color[d + 3] = a;
      }
    }
    if (this.uv) {
      if (src.uv) this.uv.set(src.uv.subarray(0, n * 2), base * 2);
      else this.uv.fill(0, base * 2, (base + n) * 2);
    }
    if (this.sway) {
      if (src.sway) this.sway.set(src.sway.subarray(0, n), base);
      else this.sway.fill(0, base, base + n);
    }
    if (this.bake) {
      const bx = bake ? bake[0] : 1;
      const by = bake ? bake[1] : 4;
      for (let i = base; i < base + n; i++) {
        this.bake[i * 2] = bx;
        this.bake[i * 2 + 1] = by;
      }
    }
    this.count = base + n;
    const need = this.indexCount + src.indexCount;
    if (need > this.index.length) this.grown++;
    this.index = grow(this.index, need);
    const si = src.index;
    const di = this.index;
    for (let i = 0, o = this.indexCount; i < src.indexCount; i++, o++) di[o] = si[i] + base;
    this.indexCount = need;
    return this;
  }

  /** Axis-aligned bounds of the vertices written so far. @returns {{min: number[], max: number[]}} */
  bounds() {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const p = this.position;
    for (let i = 0; i < this.count; i++) {
      for (let k = 0; k < 3; k++) {
        const v = p[i * 3 + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    }
    return { min, max };
  }

  /**
   * @param {{bake?: Float32Array}} [extra] `bake`: sample values (2 floats per SAMPLE) resolved through the per-vertex sample index
   * @returns {THREE.BufferGeometry|null} null when no triangle was added
   */
  build(extra = {}) {
    if (this.indexCount === 0) return null;
    const n = this.count;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.position.slice(0, n * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.normal.slice(0, n * 3), 3));
    if (this.color) geo.setAttribute('color', new THREE.BufferAttribute(this.color.slice(0, n * this.layout.color), this.layout.color));
    if (this.uv) geo.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2));
    if (this.sway) geo.setAttribute('sway', new THREE.BufferAttribute(this.sway.slice(0, n), 1));
    if (this.bake) geo.setAttribute('bake', new THREE.BufferAttribute(this.bake.slice(0, n * 2), 2));
    if (this.sample && extra.bake) {
      const bake = new Float32Array(n * 2);
      const values = extra.bake;
      for (let i = 0; i < n; i++) {
        const s = this.sample[i];
        bake[i * 2] = values[s * 2];
        bake[i * 2 + 1] = values[s * 2 + 1];
      }
      geo.setAttribute('bake', new THREE.BufferAttribute(bake, 2));
    }
    const index = n > 65535 ? this.index.slice(0, this.indexCount) : new Uint16Array(this.index.subarray(0, this.indexCount));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}
