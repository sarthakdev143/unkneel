// Bodywork for the vehicle props: a lofted skin (hoop sections across X at
// stations along Z) whose cells can be handed to different slots, so paint,
// glass and bumper plastic share one smooth-shaded surface with real openings
// between them; shut lines drawn on its grid lines; wheel arches cut by raising
// the lower edge; end caps; wheels and wheel wells.
//
// Grid: i runs round the hoop from the bottom of the right (+X) side over the
// roof to the bottom of the left side (0 .. NU), j runs along the stations from
// the front (-Z) to the back (0 .. NV). Cell (c, r) lies between nodes c, c+1
// and stations r, r+1. Faces look outward.

import * as THREE from 'three';

/**
 * @typedef {object} Loft
 * @property {number} NU @property {number} NV @property {number} M  nodes per half hoop minus one
 * @property {(i: number, j: number, lift?: number) => number[]} at   node position (fractional i, j allowed)
 * @property {(i: number, j: number) => number[]} normal
 */

/**
 * @param {Array<{z: number, pts: number[][]}>} stations  pts = half hoop [[x, y], ...] from the bottom of the +X side to the centre line
 * @returns {Loft & Record<string, Function>}
 */
export function createLoft(stations) {
  const M = stations[0].pts.length - 1;
  const NU = M * 2;
  const NV = stations.length - 1;
  const P = [];
  for (const st of stations) {
    const row = [];
    for (let i = 0; i <= NU; i++) {
      const p = i <= M ? st.pts[i] : st.pts[NU - i];
      row.push([i <= M ? p[0] : -p[0], p[1], st.z + (p[2] || 0)]);
    }
    P.push(row);
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const N = [];
  for (let j = 0; j <= NV; j++) {
    const row = [];
    for (let i = 0; i <= NU; i++) {
      // Tangents from the neighbours; where points coincide, reach one further.
      let tu = sub(P[j][Math.min(NU, i + 1)], P[j][Math.max(0, i - 1)]);
      if (Math.hypot(tu[0], tu[1], tu[2]) < 1e-5) tu = sub(P[j][Math.min(NU, i + 2)], P[j][Math.max(0, i - 2)]);
      let tv = sub(P[Math.min(NV, j + 1)][i], P[Math.max(0, j - 1)][i]);
      if (Math.hypot(tv[0], tv[1], tv[2]) < 1e-5) tv = [0, 0, 1];
      let n = [tu[1] * tv[2] - tu[2] * tv[1], tu[2] * tv[0] - tu[0] * tv[2], tu[0] * tv[1] - tu[1] * tv[0]];
      const l = Math.hypot(n[0], n[1], n[2]);
      n = l > 1e-9 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 1, 0];
      row.push(n);
    }
    N.push(row);
  }
  const bilerp = (G, i, j) => {
    const i0 = Math.max(0, Math.min(NU - 1, Math.floor(i)));
    const j0 = Math.max(0, Math.min(NV - 1, Math.floor(j)));
    const a = i - i0;
    const b = j - j0;
    const out = [0, 0, 0];
    for (let k = 0; k < 3; k++) out[k] = (G[j0][i0][k] * (1 - a) + G[j0][i0 + 1][k] * a) * (1 - b) + (G[j0 + 1][i0][k] * (1 - a) + G[j0 + 1][i0 + 1][k] * a) * b;
    return out;
  };
  const normal = (i, j) => {
    const n = bilerp(N, i, j);
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const at = (i, j, lift = 0) => {
    const p = bilerp(P, i, j);
    if (lift) {
      const n = normal(i, j);
      p[0] += n[0] * lift;
      p[1] += n[1] * lift;
      p[2] += n[2] * lift;
    }
    return p;
  };

  const loft = {
    M,
    NU,
    NV,
    at,
    normal,
    /** Mirror of column / node index c on the other side. */
    mirror: (i) => NU - i,
    /** Station index whose z is nearest to `z`. */
    row(z) {
      let best = 0;
      for (let j = 1; j <= NV; j++) if (Math.abs(stations[j].z - z) < Math.abs(stations[best].z - z)) best = j;
      return best;
    },

    /**
     * Emit the cells for which pick(c, r) is true into `slot`.
     * @param {any} kit @param {any} slot
     * @param {(c: number, r: number) => boolean} pick
     * @param {{color?: number, lift?: number, occlude?: boolean}} [o]
     */
    skin(kit, slot, pick, o = {}) {
      const lift = o.lift || 0;
      const pos = [];
      const nor = [];
      const uv = [];
      const idx = [];
      const seen = new Map();
      const tile = slot.tile || 1;
      const vert = (i, j) => {
        const key = j * (NU + 1) + i;
        let v = seen.get(key);
        if (v === undefined) {
          v = pos.length / 3;
          const p = P[j][i];
          const n = N[j][i];
          pos.push(p[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + n[2] * lift);
          nor.push(n[0], n[1], n[2]);
          // Planar mapping: panes that face sideways are laid out along the car, the others across it;
          // v follows the height either way, so what runs down a pane runs down it.
          if (Math.abs(n[0]) > 0.6) uv.push(p[2] / tile, p[1] / tile);
          else uv.push((p[0] + (n[2] > 0 ? 0.37 : 0)) / tile, (p[1] * 1.35) / tile);
          seen.set(key, v);
        }
        return v;
      };
      for (let r = 0; r < NV; r++) {
        for (let c = 0; c < NU; c++) {
          if (!pick(c, r)) continue;
          const a = vert(c, r);
          const b = vert(c + 1, r);
          const d = vert(c + 1, r + 1);
          const e = vert(c, r + 1);
          // Split along the shorter diagonal.
          const d1 = Math.hypot(...sub(P[r][c], P[r + 1][c + 1]));
          const d2 = Math.hypot(...sub(P[r][c + 1], P[r + 1][c]));
          if (d1 <= d2) idx.push(a, b, d, a, d, e);
          else idx.push(a, b, e, b, d, e);
        }
      }
      if (idx.length === 0) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      kit.mesh(slot, geo, { color: o.color, occlude: o.occlude ?? false });
    },

    /**
     * A ribbon lying on a grid line, a hair proud of the skin: shut lines, seals, trim strips.
     * @param {any} kit @param {any} slot
     * @param {'i'|'j'} along  'i': follows station `index` round the hoop from node a to b;
     *                         'j': follows hoop node `index` along the stations a to b
     * @param {{width?: number, lift?: number, color?: number, shift?: number, keep?: (k: number) => boolean}} [o]
     *   shift moves the ribbon sideways (metres); keep: which nodes between the ends the ribbon passes through
     *   (default all; leave out the ones the line runs straight across)
     */
    seam(kit, slot, along, index, a, b, o = {}) {
      const half = (o.width ?? 0.008) / 2;
      const lift = o.lift ?? 0.003;
      const shift = o.shift || 0;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      let prev = null;
      for (let k = lo; k <= hi; k++) {
        if (o.keep && k !== lo && k !== hi && !o.keep(k)) continue;
        const i = along === 'i' ? k : index;
        const j = along === 'i' ? index : k;
        const p = at(i, j, lift);
        // Sideways = across the line, in the surface.
        const q0 = along === 'i' ? at(i, Math.max(0, j - 0.5)) : at(Math.max(0, i - 0.5), j);
        const q1 = along === 'i' ? at(i, Math.min(NV, j + 0.5)) : at(Math.min(NU, i + 0.5), j);
        let s = sub(q1, q0);
        const l = Math.hypot(s[0], s[1], s[2]) || 1;
        s = [s[0] / l, s[1] / l, s[2] / l];
        const left = [p[0] + s[0] * (shift - half), p[1] + s[1] * (shift - half), p[2] + s[2] * (shift - half)];
        const right = [p[0] + s[0] * (shift + half), p[1] + s[1] * (shift + half), p[2] + s[2] * (shift + half)];
        if (prev) {
          // Winding: along 'i' the hoop direction x station direction = outward.
          if (along === 'i') kit.quad(slot, prev[0], left, right, prev[1], { color: o.color });
          else kit.quad(slot, prev[0], prev[1], right, left, { color: o.color });
        }
        prev = [left, right];
      }
    },

    /**
     * Close an end of the loft with a flat face down to `bottom`.
     * @param {any} kit @param {any} slot @param {number} j station (0 or NV) @param {number} bottom
     */
    cap(kit, slot, j, bottom, o = {}) {
      const front = j === 0;
      for (let i = 0; i < NU; i++) {
        const a = P[j][i];
        const b = P[j][i + 1];
        if (Math.abs(a[0] - b[0]) < 1e-4) continue;
        const a0 = [a[0], Math.min(a[1], bottom), a[2]];
        const b0 = [b[0], Math.min(b[1], bottom), b[2]];
        // i runs from +X to -X over the top.
        if (front) kit.quad(slot, a0, b0, b, a, { color: o.color, occlude: false });
        else kit.quad(slot, b0, a0, a, b, { color: o.color, occlude: false });
      }
    },
  };
  return loft;
}

/**
 * Half-hoop control points of a car-like section, bottom to centre line (10 points):
 * 0 lower edge, 1-3 body side, 4 belt shoulder, 5 window base, 6 top of the side glass,
 * 7 roof edge, 8 roof, 9 centre line. With gh = 0 points 5-9 lie on a crowned deck.
 * @param {object} s
 * @param {number} s.w half width  @param {number} s.low lower edge  @param {number} s.belt shoulder height
 * @param {number} [s.gh] greenhouse height above the belt  @param {number} [s.wr] half width of the roof
 * @param {number} [s.inset] belt shelf (window base inside the body side)  @param {number} [s.crown]
 * @param {number} [s.tuck] how far the lower edge turns under  @param {number} [s.bulge] extra width low on the side
 * @param {number} [s.round] shoulder radius
 */
export function hoop(s) {
  const gh = s.gh || 0;
  const inset = s.inset ?? 0.05;
  const crown = s.crown ?? 0.03;
  const round = s.round ?? 0.03;
  const wb = s.w - inset;
  const wr = s.wr ?? wb - 0.18;
  const t = Math.min(1, gh / 0.1);
  const mix = (a, b) => a + (b - a) * t;
  const h = s.belt - s.low;
  return [
    [s.w - (s.tuck ?? 0.03), s.low],
    [s.w + (s.bulge || 0), s.low + Math.min(0.1, h * 0.25)],
    [s.w + (s.bulge || 0) * 0.5, s.low + h * 0.55],
    [s.w - round * 0.25, s.belt - round],
    [wb + inset * 0.3, s.belt - round * 0.12],
    [wb, s.belt + mix(0.004, 0.012)],
    [mix(wb - 0.07, wr + 0.035), s.belt + mix(0.012, gh - 0.045)],
    [mix(wb - 0.16, wr - 0.03), s.belt + mix(0.018, gh - 0.008)],
    [mix(wb * 0.45, wr * 0.5), s.belt + mix(crown * 0.8, gh + crown * 0.75)],
    [0, s.belt + mix(crown, gh + crown)],
  ];
}

/**
 * Make the upper hoop points of the stations strictly between zA and zB lie on straight lines
 * between those two stations: a flat pane (screen, rear window) whatever stations cross it.
 * @param {Array<{z: number, pts: number[][]}>} stations @param {number} zA @param {number} zB
 * @param {number} [from] first hoop point to straighten (default 5: everything above the belt)
 */
export function flatten(stations, zA, zB, from = 5) {
  const a = stations.find((st) => Math.abs(st.z - zA) < 1e-6);
  const b = stations.find((st) => Math.abs(st.z - zB) < 1e-6);
  if (!a || !b) return;
  for (const st of stations) {
    if (st.z <= zA || st.z >= zB) continue;
    const t = (st.z - zA) / (zB - zA);
    for (let k = from; k < st.pts.length; k++) st.pts[k] = [a.pts[k][0] + (b.pts[k][0] - a.pts[k][0]) * t, a.pts[k][1] + (b.pts[k][1] - a.pts[k][1]) * t];
  }
}

/** Piecewise-linear table lookup: rows [[z, a, b, ...]], returns the interpolated row at z. */
export function sample(table, z) {
  if (z <= table[0][0]) return table[0];
  for (let k = 1; k < table.length; k++) {
    if (z <= table[k][0]) {
      const a = table[k - 1];
      const b = table[k];
      const t = (z - a[0]) / (b[0] - a[0] || 1);
      return a.map((v, n) => v + (b[n] - v) * t);
    }
  }
  return table[table.length - 1];
}

/** Station positions that trace a wheel arch: seven across the opening. */
export function archStations(zc, radius) {
  const out = [];
  for (let k = 0; k <= 6; k++) out.push(zc - Math.cos((k / 6) * Math.PI) * radius);
  return out;
}

/** Height of the arch opening at z (0 outside it). */
export function archAt(z, zc, yc, radius) {
  const d = z - zc;
  return Math.abs(d) >= radius ? 0 : yc + Math.sqrt(radius * radius - d * d);
}

/**
 * Wheel-well liner: the dark half barrel behind an arch, closed at the back.
 *
 * It is not part of the collision (2026-12-07): a liner is a thin shell inside the arch, and a
 * round goes through it and through the tyre, as it does in the picture. The arch therefore stays
 * open air, and the wheel's own box is the tyre alone.
 * @param {any} kit @param {any} slot @param {number} side +1 / -1
 * @param {number[]} c arch centre [xFace, y, z]  @param {number} radius  @param {number} depth
 */
export function wheelWell(kit, slot, side, c, radius, depth, color = 0x0b0b0b) {
  const n = 7;
  const fn = (u, v) => {
    const a = Math.PI * (side > 0 ? 1 - u : u);
    return [c[0] - side * depth * v, c[1] + Math.sin(a) * radius, c[2] + Math.cos(a) * radius];
  };
  kit.sheet(slot, n, 1, fn, { color, occlude: false, solid: false });
  // Back wall.
  const x = c[0] - side * depth;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI;
    const a1 = ((k + 1) / n) * Math.PI;
    const p0 = [x, c[1] + Math.sin(a0) * radius, c[2] + Math.cos(a0) * radius];
    const p1 = [x, c[1] + Math.sin(a1) * radius, c[2] + Math.cos(a1) * radius];
    const p2 = [x, c[1] - 0.12, c[2] + Math.cos(a1) * radius];
    const p3 = [x, c[1] - 0.12, c[2] + Math.cos(a0) * radius];
    if (side > 0) kit.quad(slot, p1, p0, p3, p2, { color, solid: false });
    else kit.quad(slot, p0, p1, p2, p3, { color, solid: false });
  }
}

/**
 * A road wheel with its outer face toward `side`. The inner face is a plain disc.
 *
 * The wheel is NOT part of the collision (2026-12-07): rubber and alloy do not stop a round, and
 * the arch it sits in stays open air (nothing invisible blocks a bullet there).
 * @param {any} kit
 * @param {{tyre: any, rim: any}} slots
 * @param {number[]} at wheel centre  @param {number} side +1 / -1
 * @param {object} o
 * @param {number} o.radius @param {number} o.width @param {number} o.rim rim radius
 * @param {number} [o.segs] @param {number} [o.dish] how far the wheel centre sits inside the tyre face (negative = hub stands out)
 * @param {number} [o.rimColor] @param {number} [o.hubColor] @param {number} [o.hub] hub radius @param {number} [o.holes] vent slots in the disc
 * @param {number} [o.flat] 0..1: how far the tyre has gone down (bulge at the contact patch)
 */
export function wheel(kit, slots, at, side, o) {
  const R = o.radius;
  const hw = o.width / 2;
  const rr = o.rim;
  const segs = o.segs ?? 14;
  const dish = o.dish ?? 0.035;
  const hub = o.hub ?? rr * 0.34;
  const rimColor = o.rimColor ?? 0x8a8d90;
  kit.push(at, side > 0 ? null : [0, Math.PI, 0]);
  kit.nonSolid(() => {
    // Tyre: inner disc, tread with rounded shoulders, outer sidewall down to the rim.
    kit.lathe(slots.tyre, [0, 0, 0], [[R - 0.035, -hw], [R, -hw + 0.03], [R, hw - 0.035], [R - 0.022, hw - 0.004], [rr + 0.008, hw + 0.004]], { axis: 'x', segs, crease: 50, capTop: false, capBottom: true, color: o.tyreColor ?? 0x1b1b1c });
    // Wheel: rim well, the disc and the hub face.
    const face = hw - 0.012 - dish;
    kit.lathe(slots.rim, [0, 0, 0], [[rr + 0.008, hw + 0.004], [rr - 0.02, hw - 0.012 - dish * 0.55], [hub + 0.03, face], [hub, face + 0.02]], { axis: 'x', segs, crease: 38, capTop: true, capBottom: false, color: rimColor });
    if (o.holes) {
      // Vent slots: dark patches on the disc.
      const r0 = hub + 0.045;
      const r1 = rr - 0.035;
      const slope = (dish * 0.45) / Math.max(0.01, rr - 0.05 - hub);
      const x0 = face + 0.002 + slope * (r0 - hub - 0.03);
      const x1 = face + 0.002 + slope * (r1 - hub - 0.03);
      for (let k = 0; k < o.holes; k++) {
        const a = (k / o.holes) * Math.PI * 2 + 0.3;
        const da = (Math.PI / o.holes) * 0.42;
        const p = (r, ang, x) => [x, Math.sin(ang) * r, Math.cos(ang) * r];
        kit.quad(slots.tyre, p(r0, a - da, x0), p(r0, a + da, x0), p(r1, a + da * 0.8, x1), p(r1, a - da * 0.8, x1), { color: 0x070707 });
      }
    }
    if (o.flat) {
      // The carcass spreads where it meets the ground.
      const drop = R - 0.01;
      kit.pillow(slots.tyre, [0, -drop + 0.035, 0], [o.width + 0.05 * o.flat, 0.09, R * (0.9 + 0.5 * o.flat)], { segs: 6, rings: 2, power: 2.6, color: o.tyreColor ?? 0x1b1b1c });
    }
  });
  kit.pop();
}
