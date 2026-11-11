// Helpers shared by the town and nature props (furniture, stalls, plants,
// rubble): hand-built geometry with its own normals and UVs for kit.mesh, a
// tapered tube for trunks, branches and bent bar, and the slot convention for
// things a prop carries outside its collision boxes.

import { BufferGeometry, Float32BufferAttribute } from 'three';
import { hexToLinear, mixHex } from '../../util.js';

/**
 * Small loose things that stand ON a prop, above its collision box (a monitor
 * on a desk, a mug on a table): bodies and bullets stop at the box, so these
 * are dressing, not part of the solid. The toolkit keeps wind-swayed slots out
 * of the collision fit, so dressing goes into one shared vertex-coloured paint
 * finish with the sway feature and a weight of zero everywhere (it never
 * moves). One material for every prop that uses it.
 * @param {ReturnType<import('../toolkit.js').createPropKit>} kit
 */
export function dressingSlot(kit) {
  return kit.finish('paint', { sway: true });
}

/**
 * The same for timber that stands outside the collision (stall posts, the
 * crown of a dead tree): a wood surface with the sway feature. Give the parts
 * a weight of zero, or a small one where the real thing would move.
 * @param {ReturnType<import('../toolkit.js').createPropKit>} kit
 * @param {string} [surface]
 */
export function looseTimberSlot(kit, surface = 'wood_planks') {
  return kit.surface(surface, { sway: true });
}

/**
 * Collects raw triangles with their own normals and UVs and hands them to
 * kit.mesh as a BufferGeometry. UVs are in texture repeats: divide metres by
 * `slot.tile` (surfaces) or use 0..1 directly (foliage cards).
 */
export function rawMesh() {
  const pos = [];
  const nor = [];
  const uvs = [];
  const idx = [];
  const raw = {
    get count() {
      return pos.length / 3;
    },
    get triangles() {
      return idx.length / 3;
    },
    v(x, y, z, nx, ny, nz, u = 0, v = 0) {
      pos.push(x, y, z);
      nor.push(nx, ny, nz);
      uvs.push(u, v);
      return pos.length / 3 - 1;
    },
    tri(a, b, c) {
      idx.push(a, b, c);
    },
    quad(a, b, c, d) {
      idx.push(a, b, c, a, c, d);
    },
    /**
     * One flat-shaded polygon (convex, counter-clockwise from outside). `uv(p)` maps a point to
     * texture repeats; without it the polygon is mapped along its dominant plane at `scale` repeats per metre.
     * @param {number[][]} pts @param {{uv?: (p: number[]) => number[], scale?: number, shift?: number[]}} [o]
     */
    poly(pts, o = {}) {
      const a = pts[0];
      const b = pts[1];
      const c = pts[pts.length - 1];
      let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
      let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (pts.length > 3) {
        // Newell's method: a robust normal for a slightly non-planar polygon.
        nx = ny = nz = 0;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          const q = pts[(i + 1) % pts.length];
          nx += (p[1] - q[1]) * (p[2] + q[2]);
          ny += (p[2] - q[2]) * (p[0] + q[0]);
          nz += (p[0] - q[0]) * (p[1] + q[1]);
        }
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      const s = o.scale ?? 1;
      const sh = o.shift || [0, 0];
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);
      const az = Math.abs(nz);
      const first = raw.count;
      for (const p of pts) {
        let t;
        if (o.uv) t = o.uv(p);
        else if (ay >= ax && ay >= az) t = [p[0] * s + sh[0], p[2] * s + sh[1]];
        else if (ax >= az) t = [p[2] * s + sh[0], p[1] * s + sh[1]];
        else t = [p[0] * s + sh[0], p[1] * s + sh[1]];
        raw.v(p[0], p[1], p[2], nx, ny, nz, t[0], t[1]);
      }
      for (let i = 1; i < pts.length - 1; i++) idx.push(first, first + i, first + i + 1);
    },
    /** Give every vertex from `from` on one texture point (solid parts that share an alpha-card slot). */
    pinUv(u, v, from = 0) {
      for (let i = from; i < pos.length / 3; i++) {
        uvs[i * 2] = u;
        uvs[i * 2 + 1] = v;
      }
    },
    geometry() {
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
      g.setIndex(idx);
      return g;
    },
    /**
     * Add to a slot and free the scratch geometry. kit.mesh options apply (color, sway, occlude,
     * uvShift). `tint(p, i, n)` gives a vertex its own sRGB colour instead (p, n = its point and
     * normal as they were added here): the toolkit colours a whole shape at once, so soot that deepens up a drum or
     * bark that greys toward the twigs is written into the slot's vertex colours afterwards; the
     * automatic weathering still multiplies into it.
     */
    emit(kit, slot, o = {}) {
      if (idx.length === 0) return;
      // A snapshot of what was added so far: the slot's vertices are generated later (toolkit.js,
      // deferred geometry), and this mesh may be added to in the meantime.
      const g = raw.geometry();
      const { tint, ...rest } = o;
      let start = 0;
      kit.defer(() => {
        start = slot.mesh.count;
      });
      kit.mesh(slot, g, { uvShift: [0, 0], ...rest });
      g.dispose();
      if (!tint) return;
      const P = g.getAttribute('position').array;
      const N = g.getAttribute('normal').array;
      kit.defer(() => {
        if (!slot.mesh.color) return;
        const lin = [0, 0, 0];
        const p = [0, 0, 0];
        const n = [0, 0, 0];
        for (let i = 0; i < P.length / 3; i++) {
          for (let k = 0; k < 3; k++) {
            p[k] = P[i * 3 + k];
            n[k] = N[i * 3 + k];
          }
          hexToLinear(tint(p, i, n), lin);
          slot.mesh.setColor(start + i, lin[0], lin[1], lin[2]);
        }
      });
    },
  };
  return raw;
}

/**
 * Round tube with a radius per path point (trunks, branches, bent bar).
 * Texture u runs ALONG the tube (the grain of a board texture follows the
 * limb), v round it. The cross-section is carried without twisting.
 * @param {ReturnType<typeof rawMesh>} raw
 * @param {number[][]} path [[x, y, z], ...]
 * @param {number[] | number} radii one per point, or one for all
 * @param {{segs?: number, tile?: number, capEnd?: boolean, capStart?: boolean, twist?: number, uShift?: number, vShift?: number, fixedUv?: number[], mirrorV?: number[], squash?: (i: number, ang: number) => number}} [o]
 *   tile: metres per texture repeat; squash: radius multiplier per ring and angle (knots, flutes, flats);
 *   fixedUv: one texture point for the whole tube (a solid part sharing an alpha-card slot);
 *   mirrorV: [v0, v1] the band of the texture (in repeats) that is wrapped out and back round the tube
 */
export function taperTube(raw, path, radii, o = {}) {
  const segs = Math.max(3, o.segs || 6);
  const n = path.length;
  if (n < 2) return;
  const tile = o.tile || 1;
  const rad = (i) => (typeof radii === 'number' ? radii : radii[i]);
  const tangent = (i) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(n - 1, i + 1)];
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return [d[0] / l, d[1] / l, d[2] / l];
  };
  let t = tangent(0);
  let nrm = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const rows = [];
  let along = o.uShift || 0;
  const vShift = o.vShift || 0;
  let rMax = 0;
  for (let i = 0; i < n; i++) rMax = Math.max(rMax, rad(i));
  for (let i = 0; i < n; i++) {
    if (i > 0) along += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]);
    t = tangent(i);
    const d = nrm[0] * t[0] + nrm[1] * t[1] + nrm[2] * t[2];
    nrm = [nrm[0] - t[0] * d, nrm[1] - t[1] * d, nrm[2] - t[2] * d];
    const l = Math.hypot(nrm[0], nrm[1], nrm[2]) || 1;
    nrm = [nrm[0] / l, nrm[1] / l, nrm[2] / l];
    const bin = [t[1] * nrm[2] - t[2] * nrm[1], t[2] * nrm[0] - t[0] * nrm[2], t[0] * nrm[1] - t[1] * nrm[0]];
    const row = [];
    for (let c = 0; c <= segs; c++) {
      const ang = (c / segs) * Math.PI * 2 + (o.twist || 0) * i;
      const cs = Math.cos(ang);
      const sn = Math.sin(ang);
      const nx = nrm[0] * cs + bin[0] * sn;
      const ny = nrm[1] * cs + bin[1] * sn;
      const nz = nrm[2] * cs + bin[2] * sn;
      const r = rad(i) * (o.squash ? o.squash(i, (c % segs) / segs) : 1);
      const tu = o.fixedUv ? o.fixedUv[0] : along / tile;
      let tv = o.fixedUv ? o.fixedUv[1] : ((c / segs) * Math.PI * 2 * rMax) / tile + vShift;
      // Out and back across one band of the texture: no seam where the tube closes.
      if (o.mirrorV) tv = o.mirrorV[0] + (o.mirrorV[1] - o.mirrorV[0]) * (1 - Math.abs((2 * c) / segs - 1));
      row.push(raw.v(path[i][0] + nx * r, path[i][1] + ny * r, path[i][2] + nz * r, nx, ny, nz, tu, tv));
    }
    rows.push(row);
  }
  for (let k = 0; k < rows.length - 1; k++) {
    for (let c = 0; c < segs; c++) raw.quad(rows[k][c], rows[k][c + 1], rows[k + 1][c + 1], rows[k + 1][c]);
  }
  const cap = (row, pt, dir, tg) => {
    const centre = raw.v(pt[0], pt[1], pt[2], tg[0] * dir, tg[1] * dir, tg[2] * dir, o.fixedUv ? o.fixedUv[0] : along / tile, o.fixedUv ? o.fixedUv[1] : vShift);
    for (let c = 0; c < segs; c++) {
      if (dir > 0) raw.tri(centre, row[c], row[c + 1]);
      else raw.tri(centre, row[c + 1], row[c]);
    }
  };
  if (o.capEnd) cap(rows[n - 1], path[n - 1], 1, tangent(n - 1));
  if (o.capStart) cap(rows[0], path[0], -1, tangent(0));
}

/**
 * A closed band of quads: `rings` rows of `segs` points, joined round the
 * band (drums, trunks, lumpy vessels: anything a lathe cannot dent or bend).
 * Normals come from the neighbouring points, wrapping round the band, so
 * there is no seam. Texture u runs round the band unless `grainAlong` (then u
 * runs from ring to ring, for bark and boards).
 * @param {ReturnType<typeof rawMesh>} raw
 * @param {number} rings @param {number} segs
 * @param {(i: number, c: number) => number[]} point  i = ring 0..rings-1, c = 0..segs-1
 * @param {{tile?: number, girth?: number, grainAlong?: boolean, flip?: boolean, mirror?: boolean, uShift?: number, vShift?: number}} [o]
 *   girth: circumference used for the texture (default measured on ring 0); flip: face inward;
 *   mirror: wrap the texture out and back round the band, so it closes without a seam
 */
export function ringSurface(raw, rings, segs, point, o = {}) {
  const tile = o.tile || 1;
  const P = [];
  for (let i = 0; i < rings; i++) {
    const row = [];
    for (let c = 0; c < segs; c++) row.push(point(i, c));
    P.push(row);
  }
  let girth = o.girth || 0;
  if (!girth) for (let c = 0; c < segs; c++) girth += Math.hypot(P[0][(c + 1) % segs][0] - P[0][c][0], P[0][(c + 1) % segs][1] - P[0][c][1], P[0][(c + 1) % segs][2] - P[0][c][2]);
  const sign = o.flip ? -1 : 1;
  const idx = [];
  let path = 0;
  for (let i = 0; i < rings; i++) {
    if (i > 0) path += Math.hypot(P[i][0][0] - P[i - 1][0][0], P[i][0][1] - P[i - 1][0][1], P[i][0][2] - P[i - 1][0][2]);
    const row = [];
    // segs + 1 columns: the seam column is doubled for the texture.
    for (let c = 0; c <= segs; c++) {
      const cc = c % segs;
      const p = P[i][cc];
      const a = P[i][(cc + 1) % segs];
      const b = P[i][(cc + segs - 1) % segs];
      const up = P[Math.min(rings - 1, i + 1)][cc];
      const dn = P[Math.max(0, i - 1)][cc];
      // (along the profile) x (round the band): outward for rings that climb counter-clockwise seen from above.
      const nx = (up[1] - dn[1]) * (a[2] - b[2]) - (up[2] - dn[2]) * (a[1] - b[1]);
      const ny = (up[2] - dn[2]) * (a[0] - b[0]) - (up[0] - dn[0]) * (a[2] - b[2]);
      const nz = (up[0] - dn[0]) * (a[1] - b[1]) - (up[1] - dn[1]) * (a[0] - b[0]);
      const l = (Math.hypot(nx, ny, nz) || 1) * sign;
      // Round the band: straight on, or out and back across half the girth (no seam where it closes).
      const round = (o.mirror ? (1 - Math.abs((2 * c) / segs - 1)) * 0.5 * girth : (c / segs) * girth) / tile + (o.uShift || 0);
      const along = path / tile + (o.vShift || 0);
      row.push(raw.v(p[0], p[1], p[2], nx / l, ny / l, nz / l, o.grainAlong ? along : round, o.grainAlong ? round : along));
    }
    idx.push(row);
  }
  for (let i = 0; i < rings - 1; i++) {
    for (let c = 0; c < segs; c++) {
      if (o.flip) raw.quad(idx[i][c], idx[i][c + 1], idx[i + 1][c + 1], idx[i + 1][c]);
      else raw.quad(idx[i][c], idx[i + 1][c], idx[i + 1][c + 1], idx[i][c + 1]);
    }
  }
}

/**
 * A prism ring with FLAT sides (an octagonal basin, a faceted plinth): the
 * profile [[apothem, y], ...] is swept round `sides` faces, every face and
 * every profile step keeping its own normal, so mouldings read as cut stone.
 * Profile order: up the outside, over the top, down the inside.
 * @param {ReturnType<typeof rawMesh>} raw
 * @param {number[][]} profile @param {number} sides
 * @param {{turn?: number, tile?: number, only?: (side: number) => boolean, centre?: number[]}} [o]
 *   turn: angle of the first face normal (default 0: a face looks along +X)
 */
export function facetRing(raw, profile, sides, o = {}) {
  const tile = o.tile || 1;
  const half = Math.PI / sides;
  const cx = o.centre ? o.centre[0] : 0;
  const cz = o.centre ? o.centre[1] : 0;
  for (let k = 0; k < sides; k++) {
    if (o.only && !o.only(k)) continue;
    const mid = (o.turn || 0) + k * 2 * half;
    const a0 = mid - half;
    const a1 = mid + half;
    let path = 0;
    for (let i = 0; i < profile.length - 1; i++) {
      const [r0, y0] = profile[i];
      const [r1, y1] = profile[i + 1];
      const R0 = r0 / Math.cos(half);
      const R1 = r1 / Math.cos(half);
      const len = Math.hypot(r1 - r0, y1 - y0);
      const w0 = r0 * Math.tan(half);
      const w1 = r1 * Math.tan(half);
      const pts = [
        [cx + R0 * Math.cos(a0), y0, cz + R0 * Math.sin(a0)],
        [cx + R1 * Math.cos(a0), y1, cz + R1 * Math.sin(a0)],
        [cx + R1 * Math.cos(a1), y1, cz + R1 * Math.sin(a1)],
        [cx + R0 * Math.cos(a1), y0, cz + R0 * Math.sin(a1)],
      ];
      const uv = [[-w0, path], [-w1, path + len], [w1, path + len], [w0, path]];
      let n = 0;
      raw.poly(pts, { uv: () => [(uv[n][0] + k * 1.37) / tile, uv[n++][1] / tile] });
      path += len;
    }
  }
}

/**
 * Colour on a ramp of sRGB tones for t = 0..1 (clamped), blended between neighbours.
 * @param {number[]} tones @param {number} t
 */
export function ramp(tones, t) {
  const x = Math.max(0, Math.min(1, t)) * (tones.length - 1);
  const i = Math.min(tones.length - 2, Math.floor(x));
  return mixHex(tones[i], tones[i + 1], x - i);
}
