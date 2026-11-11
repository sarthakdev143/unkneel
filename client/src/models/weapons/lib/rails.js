// Parts library: accessory rails and handguards.

import * as THREE from 'three';
import { placement } from './geo.js';
import { extrude } from './solids.js';
import { slotPts, circlePts } from './profile.js';

const M = new THREE.Matrix4();
const ex = new THREE.Vector3();
const ey = new THREE.Vector3();
const ez = new THREE.Vector3();

/** Height of a rail above its base line: add this to `y` to get the top of the lugs. */
export const RAIL_HEIGHT = 0.0094;
const RAIL_PITCH = 0.010;
const LUG = 0.0048;
const RAIL_BASE = [[-0.0078, 0], [-0.0078, 0.004], [-0.0106, 0.0064], [0.0106, 0.0064], [0.0078, 0.004], [0.0078, 0]];
const RAIL_LUG = [[-0.0106, 0.0062], [-0.0106, 0.0074], [-0.0086, 0.0094], [0.0086, 0.0094], [0.0106, 0.0074], [0.0106, 0.0062]];
const RAIL_SOLID = [[-0.0078, 0], [-0.0078, 0.004], [-0.0106, 0.0066], [-0.0106, 0.0074], [-0.0086, 0.0094], [0.0086, 0.0094], [0.0106, 0.0074], [0.0106, 0.0066], [0.0078, 0.004], [0.0078, 0]];

/**
 * A slotted accessory rail (21 mm dovetail, 10 mm pitch) from `z0` to `z1`,
 * its base line at height `y`. `roll` turns it around the barrel axis
 * direction (0 = on top, PI = underneath, ±PI/2 = on a side) about the point
 * `(x, y)`. `gaps` is a list of `[zA, zB]` spans left without lugs (under an
 * optic mount). LOD 1 draws one plain bar.
 * @param {object} t
 * @param {{z0: number, z1: number, y: number, x?: number, roll?: number, finish?: string, finishOpts?: object, gaps?: Array<number[]>, scale?: number}} o
 */
export function picatinny(t, o) {
  const pen = t.pen(o.finish || 'alloy', o.finishOpts);
  const zA = Math.min(o.z0, o.z1);
  const zB = Math.max(o.z0, o.z1);
  const place = { at: [o.x || 0, o.y, 0], rot: [0, 0, o.roll || 0], scale: o.scale ? [o.scale, o.scale, 1] : undefined };
  if (t.lod > 0) {
    pen.extrudeZ(RAIL_SOLID, zA, zB, place);
    return;
  }
  pen.extrudeZ(RAIL_BASE, zA, zB, { ...place, bevel: 0.0004 });
  const n = Math.max(1, Math.floor((zB - zA + (RAIL_PITCH - LUG)) / RAIL_PITCH));
  const start = (zA + zB) / 2 - ((n - 1) * RAIL_PITCH) / 2;
  // One lug is built and placed; the rest are shifted copies of it.
  const lug = extrude(RAIL_LUG, -LUG / 2, LUG / 2, { bevel: 0.0004 });
  // The underside of a lug is buried in the rail body: drop its faces.
  const kept = [];
  for (let k = 0; k < lug.i.length; k += 3) {
    if (lug.p[lug.i[k] * 3 + 1] < 0.0067 && lug.p[lug.i[k + 1] * 3 + 1] < 0.0067 && lug.p[lug.i[k + 2] * 3 + 1] < 0.0067) continue;
    kept.push(lug.i[k], lug.i[k + 1], lug.i[k + 2]);
  }
  lug.i = kept;
  lug.transform(placement(place, M));
  for (let k = 0; k < n; k++) {
    const zc = start + k * RAIL_PITCH;
    if (o.gaps && o.gaps.some((g) => zc > Math.min(g[0], g[1]) && zc < Math.max(g[0], g[1]))) continue;
    pen.bucket.appendShifted(lug, 0, 0, zc);
  }
}

/**
 * A flat plate with holes, lying on a face of a handguard or shroud. The
 * plate runs from `z0` to `z1` along the barrel, is `width` wide, `wall`
 * thick, and its outer face is centred on `(cx, cy)` facing the direction
 * `angle` (radians in the XY plane: 0 = +X / right, PI/2 = up). `holes` are
 * outlines in plate space `[z, across]`.
 * @param {import('./kit.js').Pen} pen
 * @param {{z0: number, z1: number, width: number, wall: number, cx: number, cy: number, angle: number, holes?: Array<Array<number[]>>, bevel?: number}} o
 */
export function facePlate(pen, o) {
  if (pen.skip(o)) return;
  const lod = pen.kit.lod > 0;
  const outline = [[o.z0, -o.width / 2], [o.z1, -o.width / 2], [o.z1, o.width / 2], [o.z0, o.width / 2]];
  const geo = extrude(outline, -o.wall, 0, { holes: lod ? undefined : o.holes, bevel0: 0, bevel1: lod ? 0 : o.bevel ?? 0.0005, cap0: !lod && !!o.holes && o.holes.length > 0 });
  const c = Math.cos(o.angle);
  const s = Math.sin(o.angle);
  // Plate space: X = along the barrel, Z = out of the face, Y = across.
  ex.set(0, 0, 1);
  ez.set(c, s, 0);
  ey.crossVectors(ez, ex);
  M.makeBasis(ex, ey, ez).setPosition(o.cx, o.cy, 0);
  pen.add(geo.transform(M));
}

/** Evenly pitched slot outlines for `facePlate`: `len` x `wid` stadiums between `z0` and `z1`. */
export function slotRow(z0, z1, o = {}) {
  const len = o.len ?? 0.032;
  const wid = o.wid ?? 0.007;
  const pitch = o.pitch ?? 0.04;
  const margin = o.margin ?? 0.012;
  const zA = Math.min(z0, z1) + margin;
  const zB = Math.max(z0, z1) - margin;
  const n = Math.max(0, Math.floor((zB - zA - len) / pitch) + 1);
  const start = (zA + zB) / 2 - ((n - 1) * pitch) / 2;
  const out = [];
  for (let k = 0; k < n; k++) {
    const zc = start + k * pitch;
    out.push(o.round ? circlePts(zc, o.across || 0, wid / 2, 6) : slotPts(zc, o.across || 0, len, wid, o.seg ?? 1));
  }
  return out;
}

/**
 * Free-float handguard: an octagonal tube built from eight plates, with
 * M-LOK style slots on the sides and the underside (and on the lower
 * diagonals with `lowerSlots`) and small vents on the upper diagonals, so
 * the barrel shows through. The top face is left plain for a rail (draw it
 * with `picatinny`).
 * @param {object} t
 * @param {{z0: number, z1: number, y: number, w?: number, h?: number, cut?: number, wall?: number, finish?: string, finishOpts?: object, slots?: object, vents?: object|false, lowerSlots?: boolean, lip?: number}} o
 *   `z0` rear, `z1` front, `y` = centre height (normally the bore axis), `w` x `h` outer size, `cut` = size of the corner chamfers
 * @returns {{top: number, bottom: number, half: number}} heights of the top and bottom faces and the half width
 */
export function handguard(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'alloy', o.finishOpts);
  const w = o.w ?? 0.044;
  const h = o.h ?? 0.048;
  const cut = o.cut ?? Math.min(w, h) * 0.29;
  const wall = o.wall ?? 0.0022;
  const a = w / 2;
  const b = h / 2;
  const zA = Math.min(o.z0, o.z1);
  const zB = Math.max(o.z0, o.z1);
  const oct = [[a - cut, b], [-(a - cut), b], [-a, b - cut], [-a, -(b - cut)], [-(a - cut), -b], [a - cut, -b], [a, -(b - cut)], [a, b - cut]];
  const result = { top: o.y + b, bottom: o.y - b, half: a };
  if (kit.lod > 0) {
    pen.extrudeZ(oct, zA, zB, { at: [0, o.y, 0] });
    return result;
  }
  const diag = cut * Math.SQRT2;
  const slots = slotRow(zA, zB, o.slots);
  const vents = o.vents === false ? [] : slotRow(zA, zB, { len: 0.018, wid: 0.0052, pitch: 0.04, margin: 0.02, ...(o.vents || {}) });
  const lower = o.lowerSlots ? slots : null;
  const q = Math.PI / 4;
  const faces = [
    { angle: Math.PI / 2, cx: 0, cy: b, width: w - 2 * cut, holes: null },
    { angle: -Math.PI / 2, cx: 0, cy: -b, width: w - 2 * cut, holes: slots },
    { angle: 0, cx: a, cy: 0, width: h - 2 * cut, holes: slots },
    { angle: Math.PI, cx: -a, cy: 0, width: h - 2 * cut, holes: slots },
    { angle: q, cx: a - cut / 2, cy: b - cut / 2, width: diag, holes: vents },
    { angle: Math.PI - q, cx: -(a - cut / 2), cy: b - cut / 2, width: diag, holes: vents },
    { angle: -q, cx: a - cut / 2, cy: -(b - cut / 2), width: diag, holes: lower },
    { angle: -Math.PI + q, cx: -(a - cut / 2), cy: -(b - cut / 2), width: diag, holes: lower },
  ];
  for (const f of faces) {
    facePlate(pen, { z0: zA, z1: zB, width: f.width, wall, cx: f.cx, cy: o.y + f.cy, angle: f.angle, holes: f.holes && f.holes.length ? f.holes : undefined });
  }
  // A lip at the muzzle end closes the tube and shows its wall thickness.
  const lip = o.lip ?? 0.004;
  const k = (a - wall * 1.6) / a;
  const inner = oct.map((p) => [p[0] * k, p[1] * ((b - wall * 1.6) / b)]);
  pen.extrudeZ(oct, zA - lip, zA + 0.0005, { at: [0, o.y, 0], holes: [inner], bevel: 0.0008 });
  return result;
}
