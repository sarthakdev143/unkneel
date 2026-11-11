// Parts library: what the hands and the shoulder touch — pistol grips,
// trigger guards, triggers and the four stock families.
// Side profiles are `[z, y]` (z negative = toward the muzzle).

import { rectPts, ribbonPts, clipPoly } from './profile.js';

/**
 * Extrude a side profile across the weapon, hollow where a magazine goes, so
 * the well is a real, dark opening once the magazine is out of it. Built as
 * two side walls and a core cut away along the well.
 * @param {import('./kit.js').Pen} pen
 * @param {Array<number[]>} outline rounded `[z, y]` outline
 * @param {number} x0 @param {number} x1
 * @param {{bevel: number, wall?: number, mouth: number[], dir: number[], size: number, depth: number}} o
 *   `mouth` = centre of the opening `[z, y]`, `dir` = direction into the body, `size` = fore-aft width of the well, `depth` = how far it goes in
 */
export function extrudeWithWell(pen, outline, x0, x1, o) {
  if (pen.kit.lod > 0) {
    pen.extrudeX(outline, x0, x1, { bevel: o.bevel });
    return;
  }
  const wall = Math.min(Math.max(o.wall ?? 0.0028, o.bevel + 0.0004), (x1 - x0) * 0.4);
  pen.extrudeX(outline, x0, x0 + wall, { bevel0: o.bevel, bevel1: 0, bevel: 0 });
  pen.extrudeX(outline, x1 - wall, x1, { bevel0: 0, bevel1: o.bevel, bevel: 0 });
  const len = Math.hypot(o.dir[0], o.dir[1]) || 1;
  const dz = o.dir[0] / len;
  const dy = o.dir[1] / len;
  const pz = -dy;
  const py = dz;
  const h = o.size / 2;
  const [mz, my] = o.mouth;
  const sideA = clipPoly(outline, mz + pz * h, my + py * h, pz, py);
  const sideB = clipPoly(outline, mz - pz * h, my - py * h, -pz, -py);
  let roof = clipPoly(clipPoly(outline, mz + pz * h, my + py * h, -pz, -py), mz - pz * h, my - py * h, pz, py);
  roof = clipPoly(roof, mz + dz * o.depth, my + dy * o.depth, dz, dy);
  for (const piece of [sideA, sideB, roof]) {
    if (piece.length >= 3) pen.extrudeX(piece, x0 + wall, x1 - wall, { bevel: 0, cap0: false, cap1: false, smooth: 0.2 });
  }
}

/**
 * Pistol grip. `at` is the web point `[z, y]`: the top of the backstrap,
 * which is the model origin on most weapons (CONTRACT 2.4). The grip hangs
 * down from there, raked back by `rake` radians, and continues `up` metres
 * into the receiver so the joint is hidden.
 * @param {object} t
 * @param {{at?: number[], height?: number, depth?: number, width?: number, rake?: number, up?: number, beavertail?: number,
 *   grooves?: number, texture?: 'ribs'|'panel'|'both'|'none', backstrap?: boolean, finish?: string, finishOpts?: object, bevel?: number, x?: number,
 *   well?: {size: number, depth?: number, offset?: number}}} [o]
 *   `grooves` = finger grooves down the front strap, `backstrap` = ribs across the back,
 *   `well` = hollow the grip for a magazine (`size` fore-aft, `offset` toward the backstrap)
 * @returns {{bottom: number[], rake: number}} the centre of the grip's base `[z, y]`
 */
export function pistolGrip(t, o = {}) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'polymer', o.finishOpts);
  const H = o.height ?? 0.095;
  const D = o.depth ?? 0.044;
  const W = o.width ?? 0.03;
  const rake = o.rake ?? 0.3;
  const up = o.up ?? 0.012;
  const tail = o.beavertail ?? 0.007;
  const x = o.x || 0;
  const [z0, y0] = o.at || [0, 0];
  const dz = Math.sin(rake);
  const dy = -Math.cos(rake);
  const pz = Math.cos(rake);
  const py = Math.sin(rake);
  const back = (s, off = 0) => [z0 + dz * s + pz * off, y0 + dy * s + py * off];
  const front = (s, off = 0) => [z0 + dz * s - pz * (D + off), y0 + dy * s - py * (D + off)];
  const pts = [[z0 + tail, y0 + up], [z0 + tail, y0 + 0.001, 0.003], [z0 + 0.0005, y0 - 0.007, 0.007]];
  pts.push([...back(H * 0.5, 0.0035), 0.03], [...back(H, 0.001), 0.007], [...front(H, -0.001), 0.006]);
  const grooves = kit.detail ? o.grooves ?? 0 : 0;
  if (grooves > 0) {
    // Finger grooves: shallow scallops down the front strap.
    const span = H * 0.78;
    for (let k = grooves; k >= 1; k--) {
      const s0 = H * 0.1 + (span * k) / grooves;
      pts.push([...front(s0 - (span / grooves) * 0.5, -0.0028), 0.012]);
      if (k > 1) pts.push([...front(s0 - span / grooves, 0), 0.004]);
    }
  } else {
    pts.push([...front(H * 0.5, 0.0012), 0.03]);
  }
  pts.push([...front(0.004, 0), 0.004], [front(0)[0] - 0.003, y0 + up]);
  const bevel = o.bevel ?? W * 0.16;
  const c = [z0 + dz * H - (pz * D) / 2, y0 + dy * H - (py * D) / 2];
  if (o.well) extrudeWithWell(pen, kit.round(pts), x - W / 2, x + W / 2, { bevel, mouth: [c[0] + pz * (o.well.offset || 0), c[1] + py * (o.well.offset || 0)], dir: [-dz, -dy], size: o.well.size, depth: o.well.depth ?? H * 0.92 });
  else pen.extrudeX(kit.round(pts), x - W / 2, x + W / 2, { bevel });
  const texture = o.texture || 'both';
  if (kit.detail && o.backstrap) {
    // Grip ribs across the backstrap, where the palm bears.
    const n = Math.round((H * 0.56) / 0.0062);
    for (let k = 0; k < n; k++) {
      const c = back(H * 0.3 + (H * 0.56 * (k + 0.5)) / n, 0.0024);
      pen.box(W * 0.46, 0.0026, 0.0024, { at: [x, c[1], c[0]], rot: [-rake, 0, 0], bevel: 0.0007, fine: true });
    }
  }
  if (kit.detail && texture !== 'none') {
    const mid = (s, f) => [z0 + dz * s - pz * D * f, y0 + dy * s - py * D * f];
    if (texture === 'panel' || texture === 'both') {
      // A raised scale on each side; the polymer finish gives it its grain.
      const panel = kit.round([[...mid(H * 0.2, 0.24), 0.004], [...mid(H * 0.2, 0.76), 0.004], [...mid(H * 0.9, 0.78), 0.005], [...mid(H * 0.9, 0.22), 0.005]], 2);
      // (A hollow grip gets one scale per side, so nothing crosses the magazine well.)
      if (o.well) pen.extrudeX(panel, x + W / 2 - 0.0008, x + W / 2 + 0.0006, { bevel: 0, bevel1: 0.0005, cap0: false, mirrorX: true, fine: true });
      else pen.extrudeX(panel, x - W / 2 - 0.0006, x + W / 2 + 0.0006, { bevel: 0.0005, fine: true });
    }
    if (texture === 'ribs' || texture === 'both') {
      const n = Math.max(3, Math.round((H * 0.62) / 0.0085));
      for (let k = 0; k < n; k++) {
        const s = H * 0.25 + (H * 0.6 * (k + 0.5)) / n;
        const c = mid(s, 0.5);
        if (o.well) pen.box(0.0024, 0.0017, D * 0.42, { at: [x + W / 2, c[1], c[0]], rot: [-rake, 0, 0], bevel: 0.0005, mirrorX: true, fine: true });
        else pen.box(W + 0.0024, 0.0017, D * 0.42, { at: [x, c[1], c[0]], rot: [-rake, 0, 0], bevel: 0.0005, fine: true });
      }
    }
  }
  return { bottom: c, rake };
}

/**
 * Trigger guard: a bow hanging under the receiver from `z0` (rear) to `z1`
 * (front). `y` is the underside of the receiver; the open top of the bow
 * ends inside it.
 * @param {object} t
 * @param {{z0: number, z1: number, y: number, drop?: number, thick?: number, width?: number, r?: number, finish?: string, finishOpts?: object, x?: number}} o
 */
export function triggerGuard(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'polymer', o.finishOpts);
  const zr = Math.max(o.z0, o.z1);
  const zf = Math.min(o.z0, o.z1);
  const drop = o.drop ?? 0.031;
  const th = o.thick ?? 0.0035;
  const w = o.width ?? 0.013;
  const r = o.r ?? 0.009;
  const x = o.x || 0;
  const yb = o.y - drop;
  const outer = kit.round([[zf, o.y + 0.004], [zf, yb, r], [zr, yb, r * 0.7], [zr, o.y + 0.004]]);
  const inner = kit.round([[zf + th, o.y + 0.002], [zf + th, yb + th, Math.max(0.001, r - th)], [zr - th, yb + th, Math.max(0.001, r * 0.7 - th)], [zr - th, o.y + 0.002]]);
  pen.extrudeX(outer, x - w / 2, x + w / 2, { holes: [inner], bevel: Math.min(0.001, th * 0.28) });
}

/**
 * The trigger: declares the `trigger` part (origin on its pivot pin) and
 * draws the blade.
 * @param {object} t the kit
 * @param {{at: number[], len?: number, width?: number, sweep?: number, pull?: number, finish?: string, flat?: boolean}} o `at` = pivot `[x, y, z]`
 * @returns {import('./kit.js').NodeHandle}
 */
export function trigger(t, o) {
  const kit = t.kit || t;
  const [x, y, z] = o.at;
  const len = o.len ?? 0.023;
  const w = o.width ?? 0.0058;
  const sweep = o.flat ? 0.001 : o.sweep ?? 0.0048;
  const part = kit.part('trigger', { at: [x, y, z], grab: [x, y - len * 0.62, z - sweep - 0.001], pull: o.pull ?? 0.3 });
  const line = [[z + 0.001, y + 0.002], [z - sweep * 0.55, y - len * 0.3], [z - sweep, y - len * 0.6], [z - sweep * 0.6, y - len * 0.85], [z + sweep * 0.3, y - len]];
  const thick = [0.0052, 0.0046, 0.004, 0.0036, 0.003];
  part.pen(o.finish || kit.hardwareFinish).extrudeX(ribbonPts(line, thick), x - w / 2, x + w / 2, { bevel: 0.0009, smooth: 1.2 });
  return part;
}

/** Ribbed butt pad closing a stock at `z` (its rear face). Polymer unless `finish` says otherwise ('rubber' costs a draw call). */
function buttPad(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'polymer');
  const outline = kit.round([[o.z - o.thick, o.y1 - 0.001], [o.z, o.y1 - 0.005, 0.005], [o.z + 0.001, (o.y0 + o.y1) / 2, 0.08], [o.z, o.y0 + 0.005, 0.006], [o.z - o.thick, o.y0 + 0.001]]);
  pen.extrudeX(outline, -o.width / 2, o.width / 2, { bevel: Math.min(0.003, o.width * 0.12) });
  if (kit.detail) {
    const n = Math.max(3, Math.round((o.y1 - o.y0) / 0.012));
    for (let k = 0; k < n; k++) {
      const y = o.y0 + ((k + 0.5) / n) * (o.y1 - o.y0);
      pen.box(o.width * 0.8, 0.0022, 0.0016, { at: [0, y, o.z + 0.0004], bevel: 0, fine: true });
    }
  }
}

/**
 * Fixed stock: one solid moulding from the receiver (`z0`) to the butt (`z1`).
 * @param {object} t
 * @param {{z0: number, z1: number, y0: number, h0: number, y1: number, h1: number, width?: number, belly?: number, pad?: number,
 *   finish?: string, finishOpts?: object, padFinish?: string, holes?: Array<Array<number[]>>, bevel?: number}} o
 *   `y0` / `h0` = top and height at the front, `y1` / `h1` = top of the comb and height at the butt, `belly` = how far the underside sags
 */
export function stockFixed(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'polymer', o.finishOpts);
  const w = o.width ?? 0.038;
  const pad = o.pad ?? 0.012;
  const zr = o.z1 - pad;
  const pts = [[o.z0, o.y0], [o.z0 + (zr - o.z0) * 0.35, o.y0 + (o.y1 - o.y0) * 0.6, 0.05], [zr, o.y1, 0.004], [zr, o.y1 - o.h1, 0.004]];
  pts.push([o.z0 + (zr - o.z0) * 0.45, o.y0 - o.h0 - (o.belly ?? 0.004), 0.06], [o.z0, o.y0 - o.h0]);
  pen.extrudeX(kit.round(pts, 4), -w / 2, w / 2, { holes: o.holes, bevel: o.bevel ?? w * 0.18 });
  if (pad > 0) buttPad(t, { z: o.z1, thick: pad, y0: o.y1 - o.h1, y1: o.y1, width: w * 0.98, finish: o.padFinish || o.finish });
}

/**
 * Collapsible stock: a receiver extension tube with a sliding polymer body.
 * @param {object} t
 * @param {{z0: number, z1: number, y: number, tubeR?: number, width?: number, drop?: number, body?: number, pad?: number, finish?: string, finishOpts?: object, padFinish?: string, tubeFinish?: string}} o
 *   `z0` = rear face of the receiver, `z1` = butt, `y` = tube axis, `drop` = toe depth below the axis, `body` = length of the sliding part
 */
export function stockCollapsible(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'polymer', o.finishOpts);
  const metal = t.pen(o.tubeFinish || 'alloy');
  const r = o.tubeR ?? 0.0148;
  const w = o.width ?? 0.042;
  const drop = o.drop ?? 0.1;
  const pad = o.pad ?? 0.01;
  const zr = o.z1 - pad;
  const body = Math.min(o.body ?? 0.17, (o.z1 - o.z0) * 0.8);
  const zs = zr - body;
  const y = o.y;
  metal.lathe([[o.z0, r], [zr - 0.02, r], [zr - 0.018, r - 0.002]], { at: [0, y, 0], seg: 14, cap0: false });
  // Castle nut and end plate where the tube meets the receiver.
  metal.lathe([[o.z0 + 0.003, r + 0.0045], [o.z0 + 0.012, r + 0.0045]], { at: [0, y, 0], seg: 12, flat: true, fine: true });
  metal.box(0.032, r * 2 + 0.014, 0.003, { at: [0, y - 0.003, o.z0 + 0.0015], bevel: 0.0008, fine: true });
  const top = y + r + 0.008;
  const under = y - r - 0.007;
  // Body: a cheek line stepping up behind the latch housing, a deep toe, and a
  // strut that leaves a triangular window (which doubles as the sling slot).
  const pts = [
    [zs, top - 0.004, 0.003], [zs + body * 0.2, top - 0.004, 0.004], [zs + body * 0.27, top + 0.0015, 0.005], [zr, top + 0.0015, 0.005],
    [zr, y - drop, 0.009], [zr - 0.034, y - drop, 0.012], [zs + body * 0.36, under - 0.011, 0.016], [zs + 0.012, under - 0.011, 0.004], [zs, under - 0.002, 0.004],
  ];
  const holes = [];
  if (body > 0.11) holes.push(kit.round([[zr - 0.016, under - 0.004, 0.004], [zr - 0.016, y - drop + 0.017, 0.005], [zr - 0.04, y - drop + 0.015, 0.006], [zs + body * 0.47, under - 0.004, 0.004]], 2));
  pen.extrudeX(kit.round(pts), -w / 2, w / 2, { holes, bevel: w * 0.12, holeBevel: 0.0016 });
  if (kit.detail) {
    // Raised cheek flats, the adjustment latch, its cross pin and a sling socket on each side.
    pen.extrudeX(kit.round([[zs + body * 0.32, top - 0.003, 0.003], [zr - 0.012, top - 0.003, 0.003], [zr - 0.012, y - 0.004, 0.003], [zs + body * 0.32, y + 0.002, 0.003]], 2), -w / 2 - 0.0009, w / 2 + 0.0009, { bevel: 0.0008, fine: true });
    pen.extrudeX(kit.round([[zs + 0.004, under - 0.008, 0.002], [zs + 0.046, under - 0.008, 0.003], [zs + 0.04, under - 0.0175, 0.003], [zs + 0.008, under - 0.0175, 0.003]], 2), -0.008, 0.008, { bevel: 0.0016, fine: true });
    metal.cyl(0.0022, w * 0.82, { axis: 'x', at: [0, under - 0.006, zs + 0.014], seg: 6, fine: true });
    metal.cyl(0.0056, 0.0018, { axis: 'x', at: [w / 2 + 0.0002, y - 0.012, zs + body * 0.2], seg: 12, bore: 0.0034, bevel: 0.0005, mirrorX: true, fine: true });
  }
  buttPad(t, { z: o.z1, thick: pad, y0: y - drop, y1: top + 0.001, width: w * 0.94, finish: o.padFinish || o.finish });
}

/**
 * Skeletal stock: an open frame, optionally on a folding hinge, with a butt plate.
 * @param {object} t
 * @param {{z0: number, z1: number, yTop: number, yBot: number, depth0?: number, width?: number, bar?: number, pad?: number, hinge?: boolean,
 *   finish?: string, finishOpts?: object, padFinish?: string, cheek?: boolean}} o
 *   `yTop` = top line, `yBot` = toe height at the butt, `depth0` = frame height at the front
 */
export function stockSkeletal(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'alloy', o.finishOpts);
  const w = o.width ?? 0.02;
  const bar = o.bar ?? 0.011;
  const pad = o.pad ?? 0.012;
  const zr = o.z1 - pad;
  const d0 = o.depth0 ?? 0.03;
  const zf = o.z0 + (o.hinge ? 0.014 : 0);
  const outer = [[zf, o.yTop, 0.003], [zr, o.yTop + 0.002, 0.004], [zr, o.yBot, 0.006], [zr - 0.028, o.yBot, 0.01], [zf + 0.01, o.yTop - d0, 0.006], [zf, o.yTop - d0 + 0.004, 0.003]];
  const slope = (o.yTop - d0 - o.yBot) / (zr - 0.028 - zf - 0.01);
  const zi0 = zf + bar * 2.2;
  const zi1 = zr - bar * 1.25;
  const inner = [[zi0, o.yTop - bar, 0.004], [zi1, o.yTop - bar + 0.002, 0.005], [zi1, o.yBot + bar * 1.2, 0.006], [zi1 - 0.012, o.yBot + bar * 1.2, 0.006], [zi0, o.yTop - d0 + bar * 0.9 - slope * bar, 0.004]];
  pen.extrudeX(kit.round(outer), -w / 2, w / 2, { holes: [kit.round(inner, 2)], bevel: Math.min(0.0018, w * 0.1), holeBevel: 0.0014 });
  if (o.cheek && kit.detail) t.pen('polymer').box(w + 0.014, 0.014, (zr - zf) * 0.5, { at: [0, o.yTop + 0.003, (zf + zr) / 2 + 0.01], bevel: 0.004, fine: true });
  if (o.hinge) {
    pen.box(Math.max(w + 0.01, 0.03), d0 + 0.006, 0.016, { at: [0, o.yTop - d0 / 2, o.z0 + 0.007], bevel: 0.002 });
    if (kit.detail) t.hardware().cyl(0.0042, d0 + 0.012, { axis: 'y', at: [Math.max(w + 0.01, 0.03) / 2 - 0.002, o.yTop - d0 / 2, o.z0 + 0.012], seg: 8, fine: true });
  }
  buttPad(t, { z: o.z1, thick: pad, y0: o.yBot - 0.004, y1: o.yTop + 0.006, width: Math.max(w * 1.5, 0.03), finish: o.padFinish });
}

/**
 * Chassis stock of a precision rifle: an alloy spine carrying an adjustable
 * cheek rest and an adjustable butt plate, with a bag hook underneath.
 * @param {object} t
 * @param {{z0: number, z1: number, y: number, width?: number, depth?: number, cheek?: number, finish?: string, finishOpts?: object, padFinish?: string}} o `y` = top of the spine, `cheek` = cheek rest height above it
 */
export function stockChassis(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'alloy', o.finishOpts);
  const poly = t.pen('polymer');
  const steel = t.hardware();
  const w = o.width ?? 0.03;
  const depth = o.depth ?? 0.04;
  const zr = o.z1 - 0.03;
  const y = o.y;
  const spine = [[o.z0, y, 0.002], [zr, y, 0.004], [zr, y - depth * 2.4, 0.006], [zr - 0.03, y - depth * 2.4, 0.008], [zr - 0.07, y - depth, 0.02], [o.z0, y - depth, 0.002]];
  const cuts = [];
  const span = zr - 0.09 - o.z0;
  const n = Math.max(1, Math.floor(span / 0.05));
  for (let k = 0; k < n; k++) {
    const zc = o.z0 + 0.03 + ((k + 0.5) / n) * (span - 0.02);
    cuts.push(kit.round(rectPts(zc - span / n / 2 + 0.008, y - depth + 0.009, zc + span / n / 2 - 0.008, y - 0.009, 0.004), 2));
  }
  cuts.push(kit.round([[zr - 0.012, y - depth * 1.05, 0.004], [zr - 0.012, y - depth * 2.4 + 0.012, 0.004], [zr - 0.03, y - depth * 2.4 + 0.012, 0.004], [zr - 0.058, y - depth * 1.05, 0.004]], 2));
  pen.extrudeX(kit.round(spine), -w / 2, w / 2, { holes: kit.detail ? cuts : [], bevel: 0.002 });
  // Cheek rest on two posts.
  const cheek = o.cheek ?? 0.022;
  const cz = o.z0 + (zr - o.z0) * 0.5;
  const clen = Math.min(0.13, (zr - o.z0) * 0.6);
  poly.extrudeZ(kit.round([[-w * 0.62, y + cheek - 0.014, 0.004], [w * 0.62, y + cheek - 0.014, 0.004], [w * 0.5, y + cheek, 0.008], [-w * 0.5, y + cheek, 0.008]]), cz - clen / 2, cz + clen / 2, { bevel: 0.003 });
  for (const dz of [-clen * 0.3, clen * 0.3]) steel.cyl(0.004, cheek, { axis: 'y', at: [0, y + cheek / 2 - 0.006, cz + dz], seg: 8, fine: true });
  // Butt plate on two rods with a locking wheel.
  for (const dy of [-depth * 0.35, -depth * 1.7]) steel.cyl(0.0038, 0.036, { at: [0, y + dy, zr + 0.014], seg: 8 });
  if (kit.detail) steel.lathe([[zr + 0.004, 0.011], [zr + 0.011, 0.011]], { at: [0, y - depth * 1.02, 0], seg: 14, flat: true, fine: true });
  buttPad(t, { z: o.z1, thick: 0.014, y0: y - depth * 2.6, y1: y + 0.012, width: Math.max(w * 1.25, 0.036), finish: o.padFinish });
}
