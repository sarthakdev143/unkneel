// Fittings shared by the machinery and vehicle props: a face frame to author
// panel details in 2D, louvres, raised plates, bolts, hinges, latches and
// per-vertex recolouring (dust on top faces, road dirt low down).
//
// Face frame: inside onFace() the local axes are +X = right, +Y = up and
// +Z = out of the face, with z = 0 on the face plane, for any of the four
// upright faces of a prop.

import { hexToLinear } from '../../util.js';

const YAW = { pz: 0, px: Math.PI / 2, nz: Math.PI, nx: -Math.PI / 2 };
const _a = [0, 0, 0];
const _b = [0, 0, 0];

/**
 * Run `fn` in the frame of an upright face.
 * @param {any} kit
 * @param {'px'|'nx'|'pz'|'nz'} face which way the face looks
 * @param {number} dist distance of the face plane from the prop's axis
 * @param {() => void} fn
 * @param {number[]} [at] origin of the frame before the face offset (default the prop origin)
 */
export function onFace(kit, face, dist, fn, at = [0, 0, 0]) {
  const yaw = YAW[face];
  kit.push([at[0] + Math.sin(yaw) * dist, at[1], at[2] + Math.cos(yaw) * dist], [0, yaw, 0]);
  fn();
  kit.pop();
}

/**
 * Raised plate lying on the face plane (front and edges only).
 * @param {any} kit @param {any} slot
 * @param {number} x @param {number} y centre @param {number} w @param {number} h @param {number} t thickness
 * @param {object} [o] box options; o.z lifts the plate off the face
 */
export function plate(kit, slot, x, y, w, h, t, o = {}) {
  kit.box(slot, [x, y, (o.z || 0) + t / 2], [w, h, t], { faces: 'pz px nx py ny', ...o });
}

/**
 * Pressed louvre block standing proud of the face: a frame and blades that
 * lap like shingles (top edge on the face, lower lip standing out), with the
 * dark of the opening showing under every lip.
 * @param {any} kit @param {any} slot
 * @param {number} x @param {number} y centre @param {number} w @param {number} h
 * @param {{depth?: number, pitch?: number, color?: number, back?: number, backSlot?: any, frame?: number, z?: number, gap?: number}} [o]
 *   backSlot: slot of the dark opening (default `slot`); gap: share of the pitch left open
 */
export function louvre(kit, slot, x, y, w, h, o = {}) {
  const depth = o.depth ?? 0.014;
  const z0 = o.z || 0;
  const frame = o.frame ?? 0.016;
  const color = o.color ?? 0x8a8a8a;
  const count = Math.max(2, Math.round((h - frame * 2) / (o.pitch ?? 0.034)));
  const pitch = (h - frame * 2) / count;
  const gap = pitch * (o.gap ?? 0.3);
  const zb = z0 + 0.0015;
  // The dark behind the blades.
  kit.quad(o.backSlot || slot, [x - w / 2, y - h / 2, zb], [x + w / 2, y - h / 2, zb], [x + w / 2, y + h / 2, zb], [x - w / 2, y + h / 2, zb], { color: o.back ?? 0x0b0b0c });
  // Frame: four bars, their front and outer edge only.
  const bar = { color, occlude: false };
  kit.box(slot, [x, y + h / 2 - frame / 2, z0 + depth / 2], [w, frame, depth], { ...bar, faces: 'pz py ny' });
  kit.box(slot, [x, y - h / 2 + frame / 2, z0 + depth / 2], [w, frame, depth], { ...bar, faces: 'pz ny py' });
  for (const s of [-1, 1]) kit.box(slot, [x + s * (w / 2 - frame / 2), y, z0 + depth / 2], [frame, h - frame * 2, depth], { ...bar, faces: 'pz px nx' });
  // Blades.
  const x0 = x - w / 2 + frame;
  const x1 = x + w / 2 - frame;
  const tile = slot.tile || 2;
  const blade = kit.scale(color, 0.96);
  const u0 = kit.rng.range(0, 1);
  for (let i = 0; i < count; i++) {
    const yb = y - h / 2 + frame + pitch * i;
    const yt = yb + pitch - gap;
    const v0 = kit.rng.range(0, 1);
    kit.quad(slot, [x0, yb, z0 + depth], [x1, yb, z0 + depth], [x1, yt, zb + 0.001], [x0, yt, zb + 0.001], { color: blade, uv: [u0, v0, u0 + (x1 - x0) / tile, v0 + pitch / tile] });
  }
}

/** Hex bolt head standing on the face plane. */
export function bolt(kit, slot, x, y, o = {}) {
  const r = o.r ?? 0.011;
  kit.cylinder(slot, [x, y, o.z || 0], r, o.h ?? r * 0.7, { axis: 'z', segs: o.segs ?? 5, caps: 'top', color: o.color ?? 0x8f8f8f, occlude: false });
}

/** A row or grid of bolts. `points` = [[x, y], ...]. */
export function bolts(kit, slot, points, o = {}) {
  for (const p of points) bolt(kit, slot, p[0], p[1], o);
}

/**
 * Hinge barrel on the face (axis vertical unless o.horizontal), with its leaf.
 */
export function hinge(kit, slot, x, y, len, o = {}) {
  const r = o.r ?? 0.008;
  const color = o.color ?? 0x7d7d7d;
  const z = (o.z || 0) + r;
  if (o.horizontal) {
    kit.cylinder(slot, [x - len / 2, y, z], r, len, { axis: 'x', segs: 5, caps: 'none', color, occlude: false });
    kit.box(slot, [x, y - r * 2.2, (o.z || 0) + 0.002], [len * 0.9, r * 3, 0.004], { faces: 'pz', color, occlude: false });
  } else {
    kit.cylinder(slot, [x, y - len / 2, z], r, len, { segs: 5, caps: 'none', color, occlude: false });
    kit.box(slot, [x + (o.side || 1) * r * 2.2, y, (o.z || 0) + 0.002], [r * 3, len * 0.9, 0.004], { faces: 'pz', color, occlude: false });
  }
}

/**
 * Flush budget-lock / quarter-turn latch: a small dark disc with a slot.
 */
export function latch(kit, slot, x, y, o = {}) {
  const r = o.r ?? 0.018;
  kit.cylinder(slot, [x, y, o.z || 0], r, 0.006, { axis: 'z', segs: 6, caps: 'top', color: o.color ?? 0x2c2d2e, occlude: false });
  kit.box(slot, [x, y, (o.z || 0) + 0.008], [r * 1.3, r * 0.34, 0.004], { faces: 'pz', color: 0x8a8a8a, occlude: false });
}

/**
 * A place in a slot's vertex list: "everything generated after this". Shapes are generated after
 * build() has returned (toolkit.js, deferred geometry), so the vertex count is not known while a
 * builder runs; the marker fills it in when the shapes before it exist.
 * @param {any} slot
 * @returns {{at: number}}
 */
export function marker(slot) {
  const m = { at: slot.mesh.count };
  if (slot.defer) slot.defer(() => {
    m.at = slot.mesh.count;
  });
  return m;
}

/**
 * Recolour the vertices a builder added to `slot` since `start` (a marker() taken before the
 * shapes were made). `fn(x, y, z, nx, ny, nz, rgb)` edits the linear rgb triple in place. Runs
 * in order with the shapes, once they have been generated.
 * @param {any} slot @param {{at: number}|number} start
 */
export function recolor(slot, start, fn) {
  const go = () => recolorNow(slot, typeof start === 'number' ? start : start.at, fn);
  if (slot.defer) slot.defer(go);
  else go();
}

function recolorNow(slot, start, fn) {
  const mesh = slot.mesh;
  const P = mesh.position;
  const N = mesh.normal;
  const C = mesh.color;
  const n = mesh.layout.color;
  if (!C) return;
  for (let i = start; i < mesh.count; i++) {
    _a[0] = C[i * n];
    _a[1] = C[i * n + 1];
    _a[2] = C[i * n + 2];
    fn(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N[i * 3], N[i * 3 + 1], N[i * 3 + 2], _a);
    C[i * n] = _a[0];
    C[i * n + 1] = _a[1];
    C[i * n + 2] = _a[2];
  }
}

/**
 * A recolor() callback that settles dust on upward faces and road dirt low down.
 * @param {{dust?: number, top?: number, low?: number, lowHeight?: number, seed?: number}} [o]
 *   dust: sRGB colour of the dust; top: how much of it lies on a level face (0..1);
 *   low: how much clings at ground level, fading out at lowHeight
 */
export function dusty(o = {}) {
  hexToLinear(o.dust ?? 0xb3a58a, _b);
  const [dr, dg, db] = _b;
  const top = o.top ?? 0.3;
  const low = o.low ?? 0.35;
  const lowHeight = o.lowHeight ?? 0.5;
  return (x, y, z, nx, ny, nz, rgb) => {
    let k = 0;
    if (ny > 0.25) k = top * Math.min(1, (ny - 0.25) / 0.6);
    if (y < lowHeight) {
      const g = 1 - y / lowHeight;
      k = Math.max(k, low * g * g);
    }
    // Break the gradient up a little so it is not a clean ramp.
    k *= 0.8 + 0.4 * Math.abs(Math.sin(x * 5.3 + z * 3.1 + y * 2.3));
    if (k <= 0) return;
    if (k > 1) k = 1;
    rgb[0] += (dr - rgb[0]) * k;
    rgb[1] += (dg - rgb[1]) * k;
    rgb[2] += (db - rgb[2]) * k;
  };
}
