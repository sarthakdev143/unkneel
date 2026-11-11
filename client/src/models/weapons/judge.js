// Judge .44 revolver (0.27 m): a large-frame double-action six-gun. Blued
// steel frame with a swing-out fluted cylinder, a six-inch barrel under a
// ventilated rib with a ramp front sight, a half lug that shrouds the ejector
// rod (open on the left, where the cylinder swings out), an exposed spurred
// hammer and chequered walnut stocks that leave the backstrap bare.
//
// The chamber circle (`RING`) is shared with speedloader_44.js: the rounds of
// the loader line up with the chambers at the `load` anchor.

import { Geo, UV_PER_M, barrel, button, screw, pad, triggerGuard, trigger, extrudeX, clipPoly, circlePts } from './parts.js';

const TAU = Math.PI * 2;
const BORE = 0.037; // bore axis above the grip web
const RING = 0.0138; // chamber circle radius
const AXIS = BORE - RING; // cylinder axis
const R = 0.0215; // cylinder radius
const ZC0 = -0.021; // rear face of the cylinder (case heads)
const ZC1 = -0.064; // front face of the cylinder
const GAP = 0.0008;
const Z_FRAME = ZC1 - GAP - 0.017; // front face of the frame
const Y_TOP = AXIS + R + 0.0078; // top of the top strap
const Y_SIGHT = Y_TOP + 0.006; // line of sight
const W = 0.017; // frame width
const Z_HEEL = 0.0445; // rearmost point: the heel of the stocks
const SWING = [-0.034, -0.02, 0]; // cylinder axis, closed -> swung out
const GRIP_W = 0.031;

/**
 * Side wall and rear face of a fluted cylinder around the Z axis, `z0` the
 * front and `z1` the rear. Each flute is the cut of a round cutter of radius
 * `cutter`, `depth` deep, at full depth up to `zFull` and then lifting out
 * along the arc of a wheel of radius `wheel`. Flute edges are rolled (a
 * narrow strip between the land's and the flute's normals), so they catch
 * the light and wear like a machined edge.
 * @param {{r: number, z0: number, z1: number, n: number, phase: number, cutter: number, depth: number, zFull: number, wheel: number, bevel: number}} o
 * @returns {{geo: Geo, outline: Array<number[]>}} `outline` = the cross-section at the front, `[x, y]`
 */
function flutedDrum(o) {
  const { r, z0, z1, n, phase, cutter, depth, zFull, wheel, bevel } = o;
  const g = new Geo();
  const sector = TAU / n;
  const roll = 0.0006 / r;
  const runout = Math.sqrt(wheel * wheel - (wheel - depth) ** 2);
  const zs = [z0, zFull];
  for (const f of [0.3, 0.55, 0.75, 0.9, 1]) zs.push(zFull + runout * f);
  zs.push(z1 - bevel);
  const ringAt = (z) => {
    const s = Math.max(0, z - zFull);
    const d = s >= runout ? 0 : depth - (wheel - Math.sqrt(wheel * wheel - s * s));
    const rc = r - d + cutter;
    const slope = d > 0 && s > 0 ? s / Math.sqrt(wheel * wheel - s * s) : 0;
    const fe = d > 1e-6 ? Math.acos(Math.min(1, (r * r + rc * rc - cutter * cutter) / (2 * r * rc))) : 0;
    const land = fe + roll;
    const fi = Math.max(0, fe - roll * 0.5);
    // Twelve columns per sector: land, rolled edge, flute, rolled edge, land.
    const offs = [[-sector / 2, 0], [-(sector / 2 + land) / 2, 0], [-land, 0], [-fi, 1], [-fi * 0.62, 1], [-fi * 0.3, 1], [0, 1], [fi * 0.3, 1], [fi * 0.62, 1], [fi, 1], [land, 0], [(sector / 2 + land) / 2, 0]];
    const pts = [];
    for (let k = 0; k <= n; k++) {
      const tc = phase + k * sector;
      for (const [a, flute] of offs) {
        const t = tc + a;
        const c = Math.cos(t);
        const sn = Math.sin(t);
        if (!flute || d <= 1e-6) {
          pts.push([r * c, r * sn, c, sn, 0, t]);
        } else {
          const rho = rc * Math.cos(a) - Math.sqrt(Math.max(0, cutter * cutter - (rc * Math.sin(a)) ** 2));
          const ux = (rho * c - rc * Math.cos(tc)) / cutter;
          const uy = (rho * sn - rc * Math.sin(tc)) / cutter;
          const nz = (ux * Math.cos(tc) + uy * Math.sin(tc)) * slope;
          const len = Math.hypot(1, nz);
          pts.push([rho * c, rho * sn, -ux / len, -uy / len, nz / len, t]);
        }
        if (k === n) break; // the seam column only
      }
    }
    return pts;
  };
  const cols = n * 12;
  const rows = [];
  for (const z of zs) {
    rows.push(ringAt(z).map((p) => g.v(p[0], p[1], z, p[2], p[3], p[4], p[5] * r * UV_PER_M, z * UV_PER_M)));
  }
  // Rolled rear rim and the rear face.
  const last = ringAt(z1);
  rows.push(last.map((p) => g.v(p[2] * (r - bevel), p[3] * (r - bevel), z1, 0, 0, 1, p[0] * UV_PER_M, p[1] * UV_PER_M)));
  const centre = g.v(0, 0, z1, 0, 0, 1, 0, 0);
  for (let j = 0; j < rows.length - 1; j++) {
    for (let c = 0; c < cols; c++) {
      const t = (last[c][5] + last[c + 1][5]) / 2;
      g.quad(rows[j][c], rows[j][c + 1], rows[j + 1][c + 1], rows[j + 1][c], Math.cos(t), Math.sin(t), 0.2);
    }
  }
  const rim = rows[rows.length - 1];
  for (let c = 0; c < cols; c++) g.tri(centre, rim[c], rim[c + 1], 0, 0, 1);
  return { geo: g, outline: ringAt(z0).slice(0, cols).map((p) => [p[0], p[1]]) };
}

/** Width factor of the stocks at height `y`: slim under the frame, a palm swell, a flared butt. */
function swell(y) {
  const t = Math.max(0, Math.min(1, (0.008 - y) / 0.053));
  return 0.8 + 0.2 * t * t * (3 - 2 * t) + 0.06 * Math.max(0, Math.min(1, (-0.045 - y) / 0.055));
}

/** A convex polygon with every edge moved inward by `d`. */
function insetConvex(poly, d) {
  const N = poly.length;
  let area = 0;
  for (let k = 0; k < N; k++) area += poly[k][0] * poly[(k + 1) % N][1] - poly[(k + 1) % N][0] * poly[k][1];
  const side = area > 0 ? 1 : -1;
  const lines = poly.map((p, k) => {
    const q = poly[(k + 1) % N];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = [(-(q[1] - p[1]) / len) * side, ((q[0] - p[0]) / len) * side];
    return { p: [p[0] + n[0] * d, p[1] + n[1] * d], u: [(q[0] - p[0]) / len, (q[1] - p[1]) / len] };
  });
  return lines.map((b, k) => {
    const a = lines[(k + N - 1) % N];
    const den = a.u[0] * b.u[1] - a.u[1] * b.u[0];
    const t = ((b.p[0] - a.p[0]) * b.u[1] - (b.p[1] - a.p[1]) * b.u[0]) / den;
    return [a.p[0] + a.u[0] * t, a.p[1] + a.u[1] * t];
  });
}

/**
 * The walnut target stocks: one rounded slab over the grip frame, relieved
 * behind the trigger guard and flared at the butt, with a bordered panel of
 * hand chequering on each side.
 * @param {import('./parts.js').Kit} kit
 * @param {import('./parts.js').Pen} pen
 */
function stocks(kit, pen) {
  const outline = kit.round([
    [-0.0275, -0.0125, 0.003], [-0.016, -0.004, 0.008], [-0.004, 0.006, 0.006], [0.0072, 0.0082, 0.0015], [0.0058, -0.001, 0.01], [0.0082, -0.012, 0.02],
    [0.0157, -0.03, 0.03], [0.0262, -0.055, 0.03], [0.0372, -0.078, 0.02], [Z_HEEL, -0.0885, 0.007], [-0.0085, -0.1005, 0.007], [-0.012, -0.075, 0.03], [-0.0165, -0.052, 0.03], [-0.0185, -0.034, 0.02], [-0.0262, -0.019, 0.008],
  ], 4);
  const hw = GRIP_W / 2;
  const palm = (x, y, z, out) => {
    out[0] = x * swell(y);
    out[1] = y;
    out[2] = z;
  };
  pen.add(extrudeX(outline, -hw, hw, { bevel: kit.detail ? 0.0055 : 0 }).warp(palm));
  if (!kit.detail) return;
  // Chequering of the right face (the left is its mirror image): a raised
  // border, then two families of ridges cut to the panel inside it.
  const face = new Geo();
  const raise = (pts, h, bevel, holes) => face.append(extrudeX(pts, hw - 0.0004, hw + h, { holes, bevel: 0, bevel1: bevel, cap0: false }));
  const panel = [[-0.012, -0.031], [0.0085, -0.027], [0.03, -0.0745], [0.026, -0.085], [-0.001, -0.09], [-0.0055, -0.072]];
  raise(panel, 0.0005, 0.0003, [insetConvex(panel, 0.001)]);
  const field = insetConvex(panel, 0.0008);
  const cz = 0.0075;
  const cy = -0.056;
  const pitch = 0.0027;
  const half = 0.00062;
  for (const lean of [0.48 + 0.52, 0.48 - 0.52]) {
    const dz = Math.sin(lean);
    const dy = -Math.cos(lean);
    for (let k = -14; k <= 14; k++) {
      const oz = cz - dy * (k + 0.5) * pitch;
      const oy = cy + dz * (k + 0.5) * pitch;
      let strip = [[oz - dz * 0.05 + dy * half, oy - dy * 0.05 - dz * half], [oz + dz * 0.05 + dy * half, oy + dy * 0.05 - dz * half], [oz + dz * 0.05 - dy * half, oy + dy * 0.05 + dz * half], [oz - dz * 0.05 - dy * half, oy - dy * 0.05 + dz * half]];
      for (let e = 0; e < field.length && strip.length >= 3; e++) {
        const a = field[e];
        const b = field[(e + 1) % field.length];
        strip = clipPoly(strip, a[0], a[1], b[1] - a[1], a[0] - b[0]);
      }
      if (strip.length >= 3) raise(strip, 0.0006, 0.00045);
    }
  }
  pen.add(face.warp(palm), { mirrorX: true });
}

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'judge',
  kind: 'weapon',
  build(kit) {
    kit.lodFinishes.body = 'wood_stock';
    const alloy = kit.pen('alloy');
    const steel = kit.pen('gunmetal');
    const wood = kit.pen('wood_stock');
    const hw = W / 2;
    const zMuzzle = Z_HEEL - (kit.def ? kit.def.length : 0.27);

    // ── Frame: two cheeks and a core. The core stops short of the hammer, so
    //    the hammer swings in a real slot between the cheeks.
    const grip = [
      [0.0066, -0.0005, 0.01], [0.009, -0.012, 0.02], [0.0165, -0.03, 0.03], [0.027, -0.055, 0.03], [0.038, -0.078, 0.02], [0.042, -0.086, 0.004], [0.005, -0.096, 0.004],
      [-0.002, -0.072, 0.03], [-0.011, -0.045, 0.03], [-0.019, -0.024, 0.01], [-0.025, -0.013, 0.004], [-0.028, -0.0105, 0.002], [-0.066, -0.0095, 0.002], [-0.074, -0.0075, 0.004], [Z_FRAME, -0.0068, 0.003],
    ];
    const cheek = kit.round([[Z_FRAME, Y_TOP, 0.0012], [-0.0125, Y_TOP, 0.0015], [-0.0125, 0.047, 0.002], [-0.002, 0.0345, 0.006], [0.003, 0.02, 0.006], [0.0088, 0.0105, 0.004], ...grip]);
    const core = kit.round([[Z_FRAME, Y_TOP, 0.0012], [-0.0125, Y_TOP], [-0.0125, 0.002], ...grip]);
    const window = kit.round([[ZC1 - GAP, AXIS - R - 0.0012, 0.0015], [ZC0 + GAP, AXIS - R - 0.0012, 0.0015], [ZC0 + GAP, AXIS + R + 0.0012, 0.003], [ZC1 - GAP, AXIS + R + 0.0012, 0.003]], 2);
    if (kit.detail) {
      const skin = 0.005;
      alloy.extrudeX(cheek, -hw, -hw + skin, { holes: [window], bevel: 0, bevel0: 0.0012, bevel1: 0 });
      alloy.extrudeX(core, -hw + skin, hw - skin, { holes: [window], bevel: 0, cap0: false, cap1: false });
      alloy.extrudeX(cheek, hw - skin, hw, { holes: [window], bevel: 0, bevel0: 0, bevel1: 0.0012 });
    } else {
      alloy.extrudeX(cheek, -hw, hw, { holes: [window] });
    }
    // Recoil shield: the round boss behind the cylinder, as wide as the cylinder.
    const zShield = ZC0 + GAP - 0.0002;
    alloy.lathe([[zShield, R - 0.0016], [zShield + 0.001, R - 0.0006], [ZC0 + 0.004, R - 0.0006], [ZC0 + 0.007, R - 0.005], [ZC0 + 0.0095, R - 0.011], [ZC0 + 0.0105, hw * 0.9]], { at: [0, AXIS, 0], seg: 28, smooth: 1.2 });
    if (kit.detail) {
      // Firing pin bushing, yoke seam (left), side plate (right) and its screws.
      button(steel, { axis: 'z', at: [0, BORE, zShield], r: 0.003, h: -0.0004, seg: 10 });
      alloy.extrudeX(kit.round([[Z_FRAME + 0.0012, AXIS + 0.007, 0.002], [ZC1 - GAP - 0.0012, AXIS + 0.007, 0.002], [ZC1 - GAP - 0.0012, -0.0058, 0.002], [Z_FRAME + 0.0012, -0.0052, 0.002]], 2), -hw - 0.0003, -hw + 0.0005, { bevel: 0, bevel0: 0.0003, cap1: false, fine: true });
      const plate = kit.round([[-0.073, -0.0012, 0.002], [-0.0115, -0.0012, 0.001], [-0.0095, 0.004, 0.002], [-0.0085, 0.017, 0.002], [0.0015, 0.016, 0.002], [0.0045, 0.006, 0.003], [0.003, -0.004, 0.003], [-0.006, -0.0085, 0.003], [-0.066, -0.008, 0.002], [-0.073, -0.006, 0.002]], 2);
      alloy.extrudeX(plate, hw - 0.0005, hw + 0.0003, { bevel: 0, bevel1: 0.0003, cap0: false, fine: true });
      for (const [z, y] of [[-0.068, -0.0045], [-0.03, -0.0055], [-0.004, 0.0125]]) screw(steel, { at: [hw + 0.0002, y, z], r: 0.002 });
      button(steel, { at: [-hw, -0.004, -0.0705], r: 0.0024, h: -0.0006, seg: 10 });
    }
    // Cylinder latch on the left, behind the shield.
    pad(kit, { at: [-hw, 0.0275, -0.0048], side: -1, w: 0.0085, h: 0.0066, proud: 0.0024, ribs: 4, finish: 'gunmetal' });

    // ── Barrel, ventilated rib with the ramp front sight, ejector rod shroud.
    barrel(kit, { y: BORE, profile: [[Z_FRAME + 0.003, 0.0098], [Z_FRAME - 0.05, 0.0096], [zMuzzle, 0.0092]], bore: 0.0054, seg: 20 });
    const yRib = Y_TOP - 0.0004;
    const yBase = yRib + 0.0016;
    const rib = kit.round([[Z_FRAME + 0.0005, BORE + 0.0072], [Z_FRAME + 0.0005, yRib], [zMuzzle + 0.041, yRib], [zMuzzle + 0.036, yBase, 0.003], [zMuzzle + 0.0045, yBase, 0.001], [zMuzzle + 0.003, BORE + 0.0072]], 2);
    const vents = [];
    if (kit.detail) {
      const za = Z_FRAME - 0.007;
      const zb = zMuzzle + 0.046;
      const n = 5;
      const pitch = (za - zb) / n;
      for (let k = 0; k < n; k++) vents.push(kit.round([[za - k * pitch - 0.0025, BORE + 0.0106, 0.001], [za - (k + 1) * pitch + 0.0025, BORE + 0.0106, 0.001], [za - (k + 1) * pitch + 0.0025, yRib - 0.0022, 0.001], [za - k * pitch - 0.0025, yRib - 0.0022, 0.001]], 2));
    }
    alloy.extrudeX(rib, -0.0036, 0.0036, { holes: vents, bevel: 0.0007, holeBevel: 0.0005 });
    const zBlade = zMuzzle + 0.0065;
    const zRamp = zMuzzle + 0.033;
    alloy.extrudeX(kit.round([[zRamp, yBase - 0.0005], [zMuzzle + 0.011, Y_SIGHT, 0.0006], [zBlade + 0.0008, Y_SIGHT, 0.0006], [zBlade, yBase - 0.0005]], 2), -0.0016, 0.0016, { bevel: 0.0004 });
    if (kit.detail) {
      // Ivory insert let into the ramp, facing the shooter.
      const slope = Math.atan2(Y_SIGHT - yBase, zRamp - (zMuzzle + 0.011));
      kit.pen('sight_dot').box(0.0021, 0.0005, 0.0062, { at: [0, yBase + (Y_SIGHT - yBase) * 0.73 + 0.00005, zRamp - 0.022 * 0.73], rot: [slope, 0, 0], bevel: 0.00015, fine: true });
    }
    const zLug = Z_FRAME - 0.064;
    const yLug = AXIS - 0.0074;
    const zRod = Z_FRAME - 0.05; // tip of the ejector rod
    const lug = kit.round([[Z_FRAME + 0.0006, BORE - 0.005], [zLug, BORE - 0.005, 0.002], [zLug + 0.0075, yLug, 0.005], [Z_FRAME + 0.0006, yLug]]);
    if (kit.detail) {
      const slot = kit.round([[zRod - 0.004, AXIS - 0.0046, 0.003], [Z_FRAME - 0.0012, AXIS - 0.0046, 0.001], [Z_FRAME - 0.0012, AXIS + 0.0046, 0.001], [zRod - 0.004, AXIS + 0.0046, 0.003]], 2);
      alloy.extrudeX(lug, -0.0068, 0.0012, { holes: [slot], bevel: 0, bevel0: 0.0025, bevel1: 0, cap1: false });
      alloy.extrudeX(lug, 0.0012, 0.0068, { bevel: 0, bevel0: 0, bevel1: 0.0025 });
    } else {
      alloy.extrudeX(lug, -0.0068, 0.0068, {});
    }
    kit.anchor('muzzle', [0, BORE, zMuzzle]);

    // ── Rear sight: a leaf let into the top strap carrying the notch blade.
    const zNotch = -0.0145;
    const bw = 0.0155;
    alloy.box(0.0086, 0.0014, 0.038, { at: [0, Y_TOP + 0.0005, -0.036], bevel: 0.0005, fine: true });
    alloy.extrudeZ([[-bw / 2, Y_TOP - 0.0004], [bw / 2, Y_TOP - 0.0004], [bw / 2, Y_SIGHT - 0.0009], [bw / 2 - 0.0009, Y_SIGHT], [0.0017, Y_SIGHT], [0.0017, Y_SIGHT - 0.0026], [-0.0017, Y_SIGHT - 0.0026], [-0.0017, Y_SIGHT], [-bw / 2 + 0.0009, Y_SIGHT], [-bw / 2, Y_SIGHT - 0.0009]], zNotch - 0.0026, zNotch, { bevel: 0.0004 });
    alloy.box(0.0118, 0.0036, 0.0078, { at: [0, Y_TOP + 0.0016, zNotch - 0.0062], bevel: 0.0009 });
    if (kit.detail) {
      screw(steel, { axis: 'y', at: [0, Y_TOP + 0.0033, zNotch - 0.0064], r: 0.002 });
      screw(steel, { axis: 'y', at: [0, Y_TOP + 0.0011, -0.051], r: 0.0018 });
      button(steel, { at: [0.0059, Y_TOP + 0.0018, zNotch - 0.0062], r: 0.0017, h: 0.0007, mirrorX: true });
    }
    kit.anchor('sight', [0, Y_SIGHT - 0.0004, zNotch + 0.085]);

    // ── Cylinder: six chambers, fluted between them; it turns about its axis
    //    and swings out to the left with the ejector rod.
    const zMid = (ZC0 + ZC1) / 2;
    const cyl = kit.part('cylinder', { at: [0, AXIS, ZC1], grab: [-0.0094, AXIS - 0.0162, zMid], swing: SWING });
    const cp = cyl.pen('gunmetal');
    const bright = cyl.pen('steel_worn');
    const zBody = ZC0 - 0.0015; // rear face of the cylinder body; the case rims stand on it
    if (kit.detail) {
      const slab = 0.002;
      const drum = flutedDrum({ r: R, z0: ZC1 + slab, z1: zBody, n: 6, phase: TAU / 3, cutter: 0.0075, depth: 0.0028, zFull: ZC1 + 0.022, wheel: 0.012, bevel: 0.0008 });
      cp.add(drum.geo, { at: [0, AXIS, 0] });
      const mouths = [];
      const brass = cyl.pen('brass');
      for (let k = 0; k < 6; k++) {
        const a = Math.PI / 2 + (k * TAU) / 6;
        const cx = Math.cos(a) * RING;
        const cy = Math.sin(a) * RING;
        mouths.push(circlePts(cx, cy, 0.0059, 14));
        // Lead semi-wadcutter seated just short of the chamber mouth.
        cp.lathe([[ZC1 + slab - 0.0002, 0.0059], [ZC1 + 0.0036, 0.0059], [ZC1 + 0.0036, 0.0052], [ZC1 + 0.0027, 0.0044], [ZC1 + 0.0025, 0.003]], { at: [cx, AXIS + cy, 0], seg: 14, cap0: false, inside: true, fine: true });
        // Case head: rim, primer pocket, primer.
        brass.lathe([[zBody - 0.0002, 0.0066], [zBody + 0.001, 0.0066], [zBody + 0.0013, 0.0063], [zBody + 0.0013, 0.0031], [zBody + 0.001, 0.0029], [zBody + 0.001, 0.0027], [zBody + 0.0013, 0.0025]], { at: [cx, AXIS + cy, 0], seg: 12, cap0: false, fine: true });
      }
      cp.extrudeZ(drum.outline, ZC1, ZC1 + slab, { holes: mouths, bevel: 0, bevel0: 0.0007, bevel1: 0, cap1: false, at: [0, AXIS, 0] });
      // Ejector star and ratchet at the centre of the rear face.
      bright.lathe([[zBody - 0.0002, 0.0078], [zBody + 0.0009, 0.0078], [zBody + 0.0012, 0.0072]], { at: [0, AXIS, 0], seg: 6, flat: true, phase: TAU / 12, cap0: false, fine: true });
      bright.lathe([[zBody + 0.001, 0.0034], [zBody + 0.0019, 0.0034], [zBody + 0.0021, 0.0028]], { at: [0, AXIS, 0], seg: 10, cap0: false, fine: true });
    } else {
      cp.lathe([[ZC1, R], [zBody, R]], { at: [0, AXIS, 0], seg: 26 });
    }
    // Ejector rod: collar at the cylinder face, the rod, its knurled tip.
    bright.lathe([[ZC1 + 0.0005, 0.0062], [ZC1 - 0.0005, 0.0062], [ZC1 - 0.001, 0.0056], [ZC1 - 0.001, 0.0027], [zRod + 0.011, 0.0027]], { at: [0, AXIS, 0], seg: 10, cap0: false, cap1: false });
    bright.lathe([[zRod + 0.011, 0.0031], [zRod + 0.0105, 0.0038], [zRod + 0.001, 0.0038], [zRod, 0.003]], { at: [0, AXIS, 0], seg: 12, flat: true });
    kit.anchor('ejection', [R, AXIS, zMid]);
    kit.anchor('load', [SWING[0], AXIS + SWING[1], ZC0]);

    // ── Hammer: pivots low in its slot, chequered spur above the frame.
    const pivot = [0, 0.0125, -0.0045];
    const ham = kit.part('hammer', { at: pivot, grab: [0, 0.052, 0.0065], cock: 0.72 });
    const hp = ham.pen('steel_worn');
    hp.extrudeX(kit.round([
      [-0.0118, 0.0462], [-0.0085, 0.0512, 0.003], [0.001, 0.053, 0.002], [0.0105, 0.0508, 0.0012], [0.0118, 0.0482, 0.0012], [0.004, 0.0462, 0.003],
      [0.002, 0.038, 0.01], [0.0042, 0.024, 0.01], [0.003, 0.011, 0.004], [-0.005, 0.005, 0.004], [-0.0118, 0.01, 0.003],
    ]), -0.0031, 0.0031, { bevel: 0.0008 });
    if (kit.detail) {
      hp.box(0.0098, 0.002, 0.009, { at: [0, 0.0519, 0.006], rot: [0.227, 0, 0], bevel: 0.0007, fine: true });
      for (let k = 0; k < 5; k++) hp.box(0.0086, 0.0006, 0.0008, { at: [0, 0.0537 - k * 0.00039, 0.0026 + k * 0.0017], rot: [0.227, 0, 0], bevel: 0, fine: true });
    }

    // ── Trigger and guard.
    triggerGuard(kit, { z0: -0.027, z1: -0.0685, y: -0.0098, drop: 0.03, thick: 0.0036, width: 0.0115, r: 0.012, finish: 'alloy' });
    trigger(kit, { at: [0, -0.0055, -0.0405], len: 0.0255, sweep: 0.0062, width: 0.0078, finish: 'steel_worn' });

    // ── Stocks, medallion and the stock screw.
    stocks(kit, wood);
    if (kit.detail) {
      const xm = (GRIP_W / 2) * swell(-0.0125);
      button(steel, { at: [xm - 0.0001, -0.0125, -0.0095], r: 0.0042, h: 0.0007, seg: 12, dome: 0.0005, mirrorX: true });
      const xs = (GRIP_W / 2) * swell(-0.056) + 0.0003;
      screw(steel, { at: [-xs, -0.056, 0.0075], r: 0.0032, h: -0.0008 });
      button(steel, { at: [xs, -0.056, 0.0075], r: 0.0034, h: 0.0007, seg: 10 });
    }
    kit.anchor('gripR', [0, 0, 0]);
    kit.anchor('gripL', [0, -0.026, -0.0705]);
  },
};
