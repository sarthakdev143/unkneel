// Parts library: ammunition feed — box magazines (straight or curved), drums,
// belt boxes, and the cartridges that show at a feed lip.
// Draw a magazine through the `mag` part handle so it moves with the part.

import { ribbonPts } from './profile.js';

/**
 * One cartridge lying along the barrel axis, bullet toward -Z, centred on `at`.
 * @param {import('./kit.js').Pen} pen normally a 'brass' pen
 * @param {{at: number[], r: number, len: number, neck?: number, bullet?: number, seg?: number, rot?: number[], fine?: boolean}} o
 *   `r` case radius, `len` overall length, `neck` neck radius (bottleneck rifle rounds), `bullet` exposed bullet length
 */
export function cartridge(pen, o) {
  const L = o.len;
  const r = o.r;
  const bullet = o.bullet ?? L * 0.28;
  const neck = o.neck ?? r * 0.92;
  const zc = L / 2 - (L - bullet);
  const pts = [[L / 2, r * 0.86], [L / 2 - 0.0012, r], [zc + (r - neck) * 1.6 + 0.004, r], [zc + 0.004, neck], [zc, neck], [zc - bullet * 0.45, neck * 0.82], [zc - bullet * 0.85, neck * 0.42], [-L / 2, 0]];
  pen.lathe(pts, { at: o.at, rot: o.rot, seg: o.seg ?? 8, fine: o.fine, smooth: 1.2 });
}

/**
 * Box magazine. The centre line starts at `top` (`[z, y]`, the centre of the
 * top of the magazine inside the well = the origin of the `mag` part), leans
 * forward by `lean` radians and bends a further `curve` radians over its
 * length after a straight top section.
 * @param {object} t the `mag` part handle
 * @param {{top: number[], len: number, depth: number, width: number, lean?: number, curve?: number, straight?: number,
 *   finish?: string, finishOpts?: object, bevel?: number,
 *   floor?: {h?: number, over?: number, overX?: number, finish?: string}|false,   // base plate: height, overhang fore-aft / sideways
 *   panel?: {from?: number, to?: number, depth?: number, proud?: number}|false,
 *   ribs?: number[],
 *   round?: {r: number, len: number, neck?: number, bullet?: number}|false}} o
 *   `ribs` = fractions of the length that carry a raised band; `round` = the cartridge visible at the feed lips
 * @returns {{along: (f: number) => number[]}} `along(f)` = `[z, y, angle]` of the centre line at fraction `f` (0 top .. 1 base)
 */
export function magazine(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'polymer', o.finishOpts);
  const lean = o.lean ?? 0;
  const curve = o.curve ?? 0;
  const straight = o.straight ?? 0.3;
  const angleAt = (f) => {
    const u = Math.max(0, Math.min(1, (f - straight) / Math.max(1e-6, 1 - straight)));
    return lean + curve * u;
  };
  const sample = (n) => {
    const line = [[o.top[0], o.top[1]]];
    let z = o.top[0];
    let y = o.top[1];
    for (let k = 1; k <= n; k++) {
      const a = angleAt((k - 0.5) / n);
      z -= Math.sin(a) * (o.len / n);
      y -= Math.cos(a) * (o.len / n);
      line.push([z, y]);
    }
    return line;
  };
  const fine = sample(24);
  const along = (f) => {
    const s = Math.max(0, Math.min(1, f)) * 24;
    const k = Math.min(23, Math.floor(s));
    const u = s - k;
    return [fine[k][0] + (fine[k + 1][0] - fine[k][0]) * u, fine[k][1] + (fine[k + 1][1] - fine[k][1]) * u, angleAt(f)];
  };
  const n = kit.lod > 0 ? (curve ? 3 : 1) : curve ? 8 : 2;
  const w = o.width;
  pen.extrudeX(ribbonPts(sample(n), o.depth), -w / 2, w / 2, { bevel: o.bevel ?? 0.0014 });
  if (kit.detail && o.panel !== false) {
    const p = { from: 0.42, to: 0.93, depth: 0.74, proud: 0.0007, ...(o.panel || {}) };
    const line = [];
    for (let k = 0; k <= 5; k++) line.push(along(p.from + ((p.to - p.from) * k) / 5).slice(0, 2));
    pen.extrudeX(ribbonPts(line, o.depth * p.depth), -w / 2 - p.proud, w / 2 + p.proud, { bevel: 0.0005, fine: true });
  }
  if (kit.detail && o.ribs) {
    for (const f of o.ribs) {
      const c = along(f);
      pen.box(w + 0.0016, 0.003, o.depth + 0.0016, { at: [0, c[1], c[0]], rot: [c[2], 0, 0], bevel: 0.0007, fine: true });
    }
  }
  if (o.floor !== false) {
    const f = { h: 0.008, over: 0.0016, ...(o.floor || {}) };
    const overX = f.overX ?? f.over;
    const c = along(1);
    const a = c[2];
    const fpen = f.finish ? t.pen(f.finish) : pen;
    fpen.box(w + overX * 2, f.h, o.depth + f.over * 2, { at: [0, c[1] - Math.cos(a) * (f.h / 2 - 0.0015), c[0] - Math.sin(a) * (f.h / 2 - 0.0015)], rot: [a, 0, 0], bevel: Math.min(0.002, f.h * 0.25) });
  }
  if (kit.detail && o.round) {
    // Feed lips and the next round, seen when the magazine is out of the gun.
    const r = o.round;
    pen.box(0.0022, 0.005, o.depth * 0.62, { at: [w / 2 - 0.0011, o.top[1] + 0.001, o.top[0] + o.depth * 0.12], bevel: 0.0006, mirrorX: true, fine: true });
    cartridge(t.pen('brass'), { at: [0, o.top[1] + r.r * 0.35, o.top[0] - (r.len - o.depth) / 2 - 0.002], r: r.r, len: r.len, neck: r.neck, bullet: r.bullet, fine: true });
  }
  return { along };
}

/**
 * Drum magazine: a ribbed drum under a short feed tower.
 * @param {object} t the `mag` part handle
 * @param {{top: number[], r?: number, width?: number, tower?: number, towerDepth?: number, finish?: string, finishOpts?: object}} o `top` = `[z, y]` top of the feed tower
 */
export function drumMag(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'gunmetal', o.finishOpts);
  const r = o.r ?? 0.055;
  const w = o.width ?? 0.06;
  const tower = o.tower ?? 0.05;
  const td = o.towerDepth ?? 0.04;
  const [z, y] = o.top;
  const cy = y - tower - r * 0.8;
  pen.block(-w * 0.28, cy, z - td / 2, w * 0.28, y, z + td / 2, { bevel: 0.0015 });
  const h = w / 2;
  pen.lathe([[-h, r * 0.5], [-h, r - 0.004], [-h + 0.004, r], [h - 0.004, r], [h, r - 0.004], [h, r * 0.5], [h - 0.003, r * 0.42], [h - 0.003, 0]], { axis: 'x', at: [0, cy, z], seg: 24 });
  pen.lathe([[-h, r * 0.5], [-h + 0.003, r * 0.42], [-h + 0.003, 0]], { axis: 'x', at: [0, cy, z], seg: 24, cap0: false });
  if (kit.detail) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      pen.box(w + 0.002, 0.004, r * 0.42, { at: [0, cy + Math.sin(a) * r * 0.74, z + Math.cos(a) * r * 0.74], rot: [-a, 0, 0], bevel: 0.001, fine: true });
    }
  }
}

/**
 * Belt box of a machine gun: a ribbed container hanging under the feed tray.
 * @param {object} t the `mag` part handle
 * @param {{top: number[], x?: number, w?: number, h?: number, d?: number, finish?: string, finishOpts?: object, lid?: string}} o `top` = `[z, y]` centre of the box's top face
 */
export function beltBox(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'polymer', o.finishOpts);
  const w = o.w ?? 0.09;
  const h = o.h ?? 0.11;
  const d = o.d ?? 0.125;
  const x = o.x || 0;
  const [z, y] = o.top;
  pen.box(w, h, d, { at: [x, y - h / 2, z], bevel: 0.005 });
  const lid = t.pen(o.lid || 'gunmetal');
  lid.box(w + 0.004, 0.008, d + 0.004, { at: [x, y - 0.002, z], bevel: 0.002 });
  if (kit.detail) {
    for (let k = 0; k < 3; k++) pen.box(w + 0.0024, h * 0.16, d * 0.84, { at: [x, y - h * (0.3 + k * 0.24), z], bevel: 0.002, fine: true });
    lid.box(0.016, 0.02, 0.006, { at: [x, y - 0.012, z - d / 2 - 0.002], bevel: 0.0015, fine: true });
  }
}

/**
 * A run of linked cartridges between two points (belt from a box to a feed tray).
 * @param {object} t
 * @param {{from: number[], to: number[], count?: number, r?: number, len?: number, neck?: number}} o points are `[x, y, z]`
 */
export function beltLinks(t, o) {
  if (!t.detail) return;
  const brass = t.pen('brass');
  const steel = t.hardware();
  const n = o.count ?? 6;
  const r = o.r ?? 0.006;
  const len = o.len ?? 0.07;
  for (let k = 0; k < n; k++) {
    const f = n === 1 ? 0.5 : k / (n - 1);
    const at = [o.from[0] + (o.to[0] - o.from[0]) * f, o.from[1] + (o.to[1] - o.from[1]) * f, o.from[2] + (o.to[2] - o.from[2]) * f];
    cartridge(brass, { at, r, len, neck: o.neck ?? r * 0.72, seg: 6, fine: true });
    steel.box(r * 2.5, r * 1.3, len * 0.26, { at: [at[0], at[1], at[2] + len * 0.12], bevel: 0.001, fine: true });
  }
}
