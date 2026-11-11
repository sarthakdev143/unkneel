// Parts library: barrels, gas system and muzzle devices.
// Every function takes a target `t` (the kit or a part handle) and an options
// object in weapon space: -Z is forward, `y` is the height of the bore axis.

import { box } from './geo.js';

const TAU = Math.PI * 2;

/**
 * A barrel turned from a `[z, r]` profile (breech first, muzzle last), with a
 * crowned muzzle and a visible bore at LOD 0.
 * @param {object} t kit or part handle
 * @param {{y: number, x?: number, profile: Array<number[]>, bore?: number, finish?: string, finishOpts?: object, seg?: number, capBreech?: boolean}} o
 * @returns {{muzzleZ: number}}
 */
export function barrel(t, o) {
  const pen = t.pen(o.finish || 'gunmetal', o.finishOpts);
  const pts = o.profile.map((p) => [p[0], p[1]]);
  const last = pts[pts.length - 1];
  const zm = last[0];
  const dir = Math.sign(pts[0][0] - zm) || 1;
  if (t.lod === 0) {
    const rm = last[1];
    const bore = Math.min(o.bore ?? 0.0028, rm * 0.7);
    const c = Math.min(0.0009, (rm - bore) * 0.4);
    pts.pop();
    // Crown chamfer, crown face, then a blind bore so nobody sees through the barrel.
    pts.push([zm + dir * c, rm], [zm, rm - c], [zm, bore], [zm + dir * Math.max(0.03, bore * 8), bore], [zm + dir * Math.max(0.03, bore * 8), 0]);
  }
  pen.lathe(pts, { at: [o.x || 0, o.y, 0], seg: o.seg ?? 16, cap0: o.capBreech === true });
  return { muzzleZ: zm };
}

/**
 * Gas block: a collar clamped on the barrel with a squared top that feeds
 * the gas tube.
 * @param {object} t
 * @param {{y: number, z: number, len?: number, r: number, finish?: string, tube?: number}} o `z` = centre, `r` = barrel radius there, `tube` = gas tube radius
 */
export function gasBlock(t, o) {
  const pen = t.pen(o.finish || 'gunmetal');
  const len = o.len ?? 0.028;
  const rr = o.r + 0.0045;
  pen.cyl(rr, len, { at: [0, o.y, o.z], seg: 14, bevel: 0.001 });
  const tube = o.tube ?? 0.0042;
  pen.box(0.015, tube * 2 + 0.006, len * 0.86, { at: [0, o.y + rr + tube - 0.001, o.z], bevel: 0.0012 });
  if (t.detail) {
    const steel = t.hardware();
    // Two clamp screws under the block.
    for (const dz of [-len * 0.25, len * 0.25]) {
      steel.cyl(0.0022, 0.003, { axis: 'y', at: [0, o.y - rr - 0.0005, o.z + dz], seg: 6, fine: true });
    }
  }
}

/** Gas tube / piston housing running back from the gas block above the barrel. */
export function gasTube(t, o) {
  (o.finish ? t.pen(o.finish) : t.hardware()).lathe([[o.z0, o.r ?? 0.0042], [o.z1, o.r ?? 0.0042]], { at: [0, o.y, 0], seg: 8 });
}

/**
 * Flash hider screwed on the muzzle. `z` is its rear face; it extends `len`
 * forward. `style`: 'birdcage' (tines closed by a front ring), 'prong' (open
 * tines) or 'plain' (a simple thread protector).
 * @param {object} t
 * @param {{y: number, z: number, len?: number, r?: number, bore?: number, style?: 'birdcage'|'prong'|'plain', tines?: number, finish?: string}} o
 * @returns {{muzzleZ: number}}
 */
export function flashHider(t, o) {
  const pen = t.pen(o.finish || 'gunmetal');
  const len = o.len ?? 0.044;
  const r = o.r ?? 0.011;
  const bore = o.bore ?? 0.0042;
  const z = o.z;
  const zf = z - len;
  const style = o.style || 'birdcage';
  if (t.lod > 0 || style === 'plain') {
    pen.lathe([[z, r * 0.9], [z - len * 0.3, r], [zf, r]], { at: [0, o.y, 0], seg: 12 });
    return { muzzleZ: zf };
  }
  const baseLen = len * 0.36;
  // Base collar with wrench flats' shoulder, drilled through.
  pen.lathe(
    [[z, bore], [z, r * 0.82], [z - 0.002, r * 0.82], [z - 0.003, r], [z - baseLen + 0.001, r], [z - baseLen, r - 0.001], [z - baseLen, bore], [z, bore]],
    { at: [0, o.y, 0], seg: 12, cap0: false, cap1: false },
  );
  const n = o.tines ?? (style === 'prong' ? 4 : 6);
  const tineLen = style === 'prong' ? len - baseLen : len - baseLen - 0.005;
  const thick = r - bore;
  const width = ((TAU * (r - thick / 2)) / n) * (style === 'prong' ? 0.5 : 0.56);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + (style === 'prong' ? TAU / 8 : TAU / 4 + TAU / n / 2);
    const geo = box(thick, width, tineLen + 0.002, { bevel: 0.0006 });
    geo.translate(bore + thick / 2, 0, 0);
    pen.add(geo, { rot: [0, 0, a], at: [0, o.y, z - baseLen - tineLen / 2 + 0.001] });
  }
  if (style !== 'prong') {
    pen.cyl(r, 0.006, { at: [0, o.y, zf + 0.003], seg: 12, bore, bevel: 0.0009 });
  }
  return { muzzleZ: zf };
}

/**
 * Muzzle brake: a block with ports cut through its sides. `z` = rear face.
 * @param {object} t
 * @param {{y: number, z: number, len?: number, w?: number, h?: number, ports?: number, bore?: number, finish?: string}} o
 * @returns {{muzzleZ: number}}
 */
export function muzzleBrake(t, o) {
  const pen = t.pen(o.finish || 'gunmetal');
  const len = o.len ?? 0.05;
  const w = o.w ?? 0.024;
  const h = o.h ?? 0.022;
  const z = o.z;
  const zf = z - len;
  const kit = t.kit || t;
  const neck = 0.008;
  pen.cyl(Math.min(w, h) * 0.42, neck, { at: [0, o.y, z - neck / 2], seg: 12 });
  const outline = kit.round([[z - neck, o.y - h / 2, 0.002], [zf, o.y - h / 2, 0.003], [zf, o.y + h / 2, 0.003], [z - neck, o.y + h / 2, 0.002]]);
  const holes = [];
  if (t.detail) {
    const n = o.ports ?? 3;
    const span = len - neck - 0.008;
    const pitch = span / n;
    for (let k = 0; k < n; k++) {
      const zc = z - neck - 0.004 - pitch * (k + 0.5);
      holes.push(kit.round([[zc - pitch * 0.3, o.y - h * 0.3, 0.0015], [zc + pitch * 0.3, o.y - h * 0.3, 0.0015], [zc + pitch * 0.3, o.y + h * 0.3, 0.0015], [zc - pitch * 0.3, o.y + h * 0.3, 0.0015]], 2));
    }
  }
  pen.extrudeX(outline, -w / 2, w / 2, { holes, bevel: 0.0012 });
  if (t.detail) pen.cyl((o.bore ?? 0.0045) + 0.0025, 0.002, { at: [0, o.y, zf - 0.0006], seg: 12, bore: o.bore ?? 0.0045, bevel: 0.0005, fine: true });
  return { muzzleZ: zf - (t.detail ? 0.0016 : 0) };
}

/**
 * Sound suppressor: a long can with a knurled mounting collar. `z` = rear face.
 * @param {object} t
 * @param {{y: number, z: number, len?: number, r?: number, bore?: number, finish?: string}} o
 * @returns {{muzzleZ: number}}
 */
export function suppressor(t, o) {
  const pen = t.pen(o.finish || 'anodized');
  const len = o.len ?? 0.16;
  const r = o.r ?? 0.019;
  const bore = o.bore ?? 0.0045;
  const z = o.z;
  const zf = z - len;
  const c = 0.0025;
  const pts = [[z, r * 0.7], [z - 0.004, r * 0.78], [z - 0.022, r * 0.78], [z - 0.024, r], [zf + c, r], [zf, r - c]];
  if (t.detail) pts.push([zf, bore], [zf + 0.02, bore], [zf + 0.02, 0]);
  pen.lathe(pts, { at: [0, o.y, 0], seg: 20 });
  if (t.detail) {
    // Knurled collar: a faceted ring that catches light like cut knurling.
    pen.lathe([[z - 0.005, r * 0.78], [z - 0.005, r * 0.86], [z - 0.02, r * 0.86], [z - 0.02, r * 0.78]], { at: [0, o.y, 0], seg: 18, flat: true, cap0: false, cap1: false, fine: true });
  }
  return { muzzleZ: zf };
}
