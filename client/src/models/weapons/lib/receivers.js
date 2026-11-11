// Parts library: receivers and the small hardware that makes a weapon read as
// a machine: pins, screws, levers, buttons, port covers, sling points.

import { rectPts } from './profile.js';

/**
 * A receiver: a side profile extruded across the weapon. With `port` (and /
 * or `slot`) it is built in three layers, so the ejection port on the right
 * and the charging-handle slot on the left open into a real cavity in which
 * the `bolt` part is visible and can travel.
 *
 * @param {object} t kit or part handle
 * @param {{
 *   profile: Array<number[]>,   // side outline, `[z, y]` or `[z, y, filletRadius]`
 *   width: number,
 *   x?: number,                 // centre plane offset (default 0)
 *   finish?: string, finishOpts?: object,
 *   bevel?: number,             // edge roll of the outer faces (default 1.2 mm)
 *   skin?: number,              // wall thickness around the cavity (default 2.8 mm)
 *   port?: {z0: number, z1: number, y0: number, y1: number, r?: number},   // ejection port, right side (+X)
 *   slot?: {z0: number, z1: number, y0: number, y1: number, r?: number},   // charging slot, left side (-X)
 *   windows?: Array<Array<number[]>>,   // outlines cut through the whole width (trigger guard opening, lightening cuts)
 *   pocketsL?: Array<Array<number[]>>,  // shallow machined pockets in the left wall (one skin deep), `[z, y, radius?]` outlines
 *   pocketsR?: Array<Array<number[]>>,  // the same in the right wall
 *   lodWindows?: boolean,       // keep `windows` at LOD 1 (default true: they shape the silhouette)
 * }} o
 */
export function receiver(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'alloy', o.finishOpts);
  const outline = kit.round(o.profile);
  const x = o.x || 0;
  const hw = o.width / 2;
  const bevel = o.bevel ?? 0.0012;
  const windows = o.windows || [];
  const pocketsL = (o.pocketsL || []).map((p) => kit.round(p, 2));
  const pocketsR = (o.pocketsR || []).map((p) => kit.round(p, 2));
  const pocketed = pocketsL.length + pocketsR.length > 0;
  if (kit.lod > 0 || (!o.port && !o.slot && !pocketed)) {
    pen.extrudeX(outline, x - hw, x + hw, { holes: kit.lod > 0 && o.lodWindows === false ? [] : windows, bevel });
    return;
  }
  const skin = o.skin ?? 0.0028;
  const rect = (c, grow) => kit.round(rectPts(Math.min(c.z0, c.z1) - grow, Math.min(c.y0, c.y1) - grow, Math.max(c.z0, c.z1) + grow, Math.max(c.y0, c.y1) + grow, (c.r ?? 0.0025) + grow), 2);
  const cuts = [o.port, o.slot].filter(Boolean);
  const coreHoles = [...windows];
  if (cuts.length) {
    coreHoles.push(rect({
      z0: Math.min(...cuts.map((c) => Math.min(c.z0, c.z1))),
      z1: Math.max(...cuts.map((c) => Math.max(c.z0, c.z1))),
      y0: Math.min(...cuts.map((c) => Math.min(c.y0, c.y1))),
      y1: Math.max(...cuts.map((c) => Math.max(c.y0, c.y1))),
      r: 0.002,
    }, 0.0015));
  }
  // Left skin, hollow core, right skin. The core's faces are the floors of the pockets.
  pen.extrudeX(outline, x - hw, x - hw + skin, { holes: [...windows, ...pocketsL, ...(o.slot ? [rect(o.slot, 0)] : [])], bevel0: bevel, bevel1: 0, bevel: 0 });
  pen.extrudeX(outline, x - hw + skin, x + hw - skin, { holes: coreHoles, bevel: 0, cap0: pocketsL.length > 0, cap1: pocketsR.length > 0 });
  pen.extrudeX(outline, x + hw - skin, x + hw, { holes: [...windows, ...pocketsR, ...(o.port ? [rect(o.port, 0)] : [])], bevel0: 0, bevel1: bevel, bevel: 0 });
}

/**
 * A round head standing proud of a surface: pin ends, rivets, pivots.
 * `axis` is the direction it faces: 'x' (the right side; add `mirrorX` for
 * both sides), 'y' (up) or 'z'; a negative `h` faces the other way.
 * @param {import('./kit.js').Pen} pen
 * @param {{at: number[], r: number, h?: number, axis?: 'x'|'y'|'z', seg?: number, mirrorX?: boolean, dome?: number}} o
 */
export function button(pen, o) {
  const h = o.h ?? 0.0006;
  const r = o.r;
  const b = Math.min(o.dome ?? r * 0.25, Math.abs(h) * 0.9, r * 0.5);
  const s = Math.sign(h) || 1;
  // The base starts a little inside the surface it sits on.
  const outline = [[-s * 0.0008, r], [h - s * b, r], [h, r - b]];
  pen.lathe(outline, { axis: o.axis || 'x', at: o.at, seg: o.seg ?? 6, cap0: false, mirrorX: o.mirrorX, fine: true });
}

/**
 * Cross pins seen on both sides of a receiver.
 * @param {object} t
 * @param {Array<number[]>} list `[z, y]` or `[z, y, radius]` per pin
 * @param {{x: number, r?: number, finish?: string, h?: number}} o `x` = half width of the receiver at the pins
 */
export function pins(t, list, o) {
  if (!t.detail) return;
  const pen = o.finish ? t.pen(o.finish) : t.hardware();
  for (const p of list) button(pen, { at: [o.x, p[1], p[0]], r: p[2] ?? o.r ?? 0.0028, h: o.h ?? 0.0005, mirrorX: true });
}

/**
 * A socket-head screw: a rim with a recessed drive.
 * @param {import('./kit.js').Pen} pen
 * @param {{at: number[], r?: number, h?: number, axis?: 'x'|'y'|'z', mirrorX?: boolean}} o negative `h` faces the other way
 */
export function screw(pen, o) {
  const r = o.r ?? 0.0025;
  const h = o.h ?? 0.0008;
  const s = Math.sign(h) || 1;
  const outline = [[-s * 0.0008, r], [h, r], [h, r * 0.58], [h - s * 0.0009, r * 0.5], [h - s * 0.0009, 0]];
  pen.lathe(outline, { axis: o.axis || 'x', at: o.at, seg: 6, cap0: false, mirrorX: o.mirrorX, fine: true });
}

/**
 * A lever on a pivot: fire selector, slide stop, take-down lever, bolt catch.
 * Lies flat against the side `side` (+1 right, -1 left) at `at` = the pivot;
 * the arm points along `angle` (radians in the side view: 0 = forward,
 * PI/2 = up).
 * @param {object} t
 * @param {{at: number[], side?: number, angle?: number, len?: number, w?: number, r?: number, h?: number, finish?: string, tip?: boolean}} o
 */
export function lever(t, o) {
  if (!t.detail) return;
  const pen = o.finish ? t.pen(o.finish) : t.hardware();
  const side = o.side ?? -1;
  const len = o.len ?? 0.016;
  const w = o.w ?? 0.005;
  const h = o.h ?? 0.0022;
  const r = o.r ?? 0.0042;
  const a = o.angle ?? 0;
  const [x, y, z] = o.at;
  button(pen, { at: [x, y, z], r, h: side * (h + 0.0006) });
  const cz = -Math.cos(a);
  const cy = Math.sin(a);
  pen.box(h, w, len, { at: [x + side * h * 0.5, y + (cy * len) / 2, z + (cz * len) / 2], rot: [a, 0, 0], bevel: 0.0007, fine: true });
  if (o.tip !== false) pen.box(h * 2, w * 1.25, w * 0.9, { at: [x + side * h, y + cy * len * 0.94, z + cz * len * 0.94], rot: [a, 0, 0], bevel: 0.0007, fine: true });
}

/**
 * A ribbed push button or paddle on a side face (magazine release, bolt release).
 * @param {object} t
 * @param {{at: number[], side?: number, w?: number, h?: number, proud?: number, ribs?: number, finish?: string}} o `w` along the barrel, `h` up
 */
export function pad(t, o) {
  if (!t.detail) return;
  const pen = o.finish ? t.pen(o.finish) : t.hardware();
  const side = o.side ?? 1;
  const w = o.w ?? 0.009;
  const h = o.h ?? 0.007;
  const proud = o.proud ?? 0.0016;
  const [x, y, z] = o.at;
  pen.box(proud + 0.001, h, w, { at: [x + side * (proud - 0.001) * 0.5, y, z], bevel: 0.0007, fine: true });
  const ribs = o.ribs ?? 3;
  for (let k = 0; k < ribs; k++) {
    const dz = ((k + 0.5) / ribs - 0.5) * w * 0.8;
    pen.box(0.0006, h * 0.8, w * 0.1, { at: [x + side * (proud + 0.0002), y, z + dz], bevel: 0, fine: true });
  }
}

/**
 * Spring-loaded ejection port cover hanging open under the port (right side).
 * @param {object} t
 * @param {{x: number, y: number, z0: number, z1: number, h?: number, finish?: string}} o `y` = the hinge line (bottom edge of the port)
 */
export function portCover(t, o) {
  if (!t.detail) return;
  const pen = t.pen(o.finish || 'alloy');
  const zc = (o.z0 + o.z1) / 2;
  const len = Math.abs(o.z1 - o.z0);
  const h = o.h ?? 0.016;
  pen.cyl(0.0016, len + 0.006, { at: [o.x + 0.0012, o.y, zc], seg: 6, fine: true });
  pen.box(0.0014, h, len, { at: [o.x + 0.0035, o.y - h * 0.48, zc], rot: [0, 0, 0.22], bevel: 0.0005, fine: true });
  pen.box(0.0012, h * 0.5, len * 0.62, { at: [o.x + 0.0046, o.y - h * 0.5, zc], rot: [0, 0, 0.22], bevel: 0.0004, fine: true });
}

/**
 * Case deflector: the wedge behind an ejection port that kicks brass forward.
 * @param {object} t
 * @param {{x: number, y: number, z: number, len?: number, h?: number, out?: number, finish?: string}} o `z` = rear end, `x` = receiver side face
 */
export function deflector(t, o) {
  if (!t.detail) return;
  const len = o.len ?? 0.016;
  const out = o.out ?? 0.006;
  const h = o.h ?? 0.014;
  t.pen(o.finish || 'alloy').extrudeY([[o.x - 0.001, o.z], [o.x - 0.001, o.z - len], [o.x + out, o.z - len * 0.78], [o.x + out * 0.55, o.z]], o.y - h / 2, o.y + h / 2, { bevel: 0.0008, fine: true });
}

/**
 * Sling loop: a flat steel ring standing off a surface.
 * @param {object} t
 * @param {{at: number[], w?: number, h?: number, wire?: number, plane?: 'x'|'y'|'z', finish?: string}} o `plane` = the axis the ring's hole looks along
 */
export function slingLoop(t, o) {
  const kit = t.kit || t;
  const pen = o.finish ? t.pen(o.finish) : t.hardware();
  const w = o.w ?? 0.026;
  const h = o.h ?? 0.012;
  const wire = o.wire ?? 0.003;
  const outer = kit.round(rectPts(-w / 2, -h / 2, w / 2, h / 2, h * 0.42), 2);
  const inner = kit.round(rectPts(-w / 2 + wire, -h / 2 + wire, w / 2 - wire, h / 2 - wire, h * 0.42 - wire), 2);
  const opts = { holes: kit.lod > 0 ? [] : [inner], bevel: wire * 0.3, at: o.at };
  const plane = o.plane || 'x';
  if (plane === 'x') pen.extrudeX(outer, -wire / 2, wire / 2, opts);
  else if (plane === 'y') pen.extrudeY(outer, -wire / 2, wire / 2, opts);
  else pen.extrudeZ(outer, -wire / 2, wire / 2, opts);
}
