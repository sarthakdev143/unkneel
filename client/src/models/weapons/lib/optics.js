// Parts library: iron sights and optics. Every optic sits on a rail: `z` is
// the centre of the optic along the barrel, `y` the TOP of the rail lugs.
// Optics return `{ axisY, rearZ, frontZ }`; put the `sight` anchor on
// `axisY`, 6-10 cm behind `rearZ` (CONTRACT 2.4) — `sightAnchor` does that.
//
// See-through rule: nothing may cross the bore of a sight you aim through.
// Tubes of the red dot and the 3x have no faces that the shooter's eye could
// see between the eyepiece and the target.

import { circlePts, rectPts } from './profile.js';
import { button, screw } from './receivers.js';

/** A single-sided glass face: a very shallow dome looking along +Z (`facing` 1) or -Z (-1). */
export function lensFace(pen, o) {
  const s = o.facing >= 0 ? 1 : -1;
  pen.lathe([[s * (o.bulge ?? 0.0006), 0], [0, o.r]], { at: o.at, seg: o.seg ?? 20, cap1: false, fine: o.fine });
}

/** Place the `sight` anchor on an optic's axis, `eye` metres behind its eyepiece. */
export function sightAnchor(kit, optic, eye = 0.08) {
  kit.anchor('sight', [0, optic.axisY, optic.rearZ + eye]);
}

/** A knurled adjustment knob / turret cap standing on a surface, facing `axis`. */
function knob(pen, o) {
  const s = Math.sign(o.h) || 1;
  const h = Math.abs(o.h);
  pen.lathe([[-s * 0.001, o.r], [s * (h - 0.001), o.r], [s * h, o.r - 0.001]], { axis: o.axis, at: o.at, seg: o.seg ?? 12, flat: true, cap0: false, phase: o.phase });
}

/**
 * Fixed front sight on a rail: a post between two protective ears.
 * @param {object} t
 * @param {{z: number, y: number, h?: number, finish?: string, style?: 'post'|'blade'}} o `h` = height of the post tip above the rail top
 * @returns {{tipY: number}}
 */
export function frontSight(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'alloy');
  const h = o.h ?? 0.034;
  const y = o.y;
  const z = o.z;
  if (o.style === 'blade') {
    pen.extrudeX(kit.round([[z + 0.012, y - 0.001], [z - 0.008, y - 0.001], [z - 0.006, y + h, 0.001], [z - 0.002, y + h, 0.001]]), -0.0016, 0.0016, { bevel: 0.0005 });
    return { tipY: y + h };
  }
  pen.box(0.026, 0.011, 0.02, { at: [0, y + 0.0035, z], bevel: 0.0015 });
  const ear = kit.round([[z + 0.009, y + 0.006], [z - 0.009, y + 0.006], [z - 0.006, y + h + 0.004, 0.004], [z + 0.006, y + h + 0.004, 0.004]]);
  pen.extrudeX(ear, 0.0068, 0.0092, { bevel: 0.0007, mirrorX: true });
  pen.cyl(0.0011, h - 0.004, { axis: 'y', at: [0, y + 0.004 + (h - 0.004) / 2, z], seg: 6, bevel: 0.0002 });
  if (kit.detail) {
    pen.cyl(0.004, 0.004, { axis: 'y', at: [0, y + 0.0105, z], seg: 10, fine: true });
    screw(t.hardware(), { at: [0.013, y + 0.0035, z], r: 0.0026, mirrorX: true });
  }
  return { tipY: y + h };
}

/**
 * Fixed rear sight on a rail: an aperture between two ears, or an open notch.
 * @param {object} t
 * @param {{z: number, y: number, h?: number, finish?: string, style?: 'aperture'|'notch'}} o `h` = height of the sight line above the rail top
 * @returns {{axisY: number, rearZ: number}}
 */
export function rearSight(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'alloy');
  const h = o.h ?? 0.034;
  const y = o.y;
  const z = o.z;
  pen.box(0.028, 0.011, 0.024, { at: [0, y + 0.0035, z], bevel: 0.0015 });
  if (o.style === 'notch') {
    const notch = [[-0.011, y + 0.006], [0.011, y + 0.006], [0.011, y + h + 0.0005], [0.0022, y + h + 0.0005], [0.0022, y + h - 0.004], [-0.0022, y + h - 0.004], [-0.0022, y + h + 0.0005], [-0.011, y + h + 0.0005]];
    pen.extrudeZ(notch, z - 0.002, z + 0.003, { bevel: 0.0006 });
    return { axisY: y + h, rearZ: z + 0.003 };
  }
  const ear = kit.round([[z + 0.011, y + 0.006], [z - 0.011, y + 0.006], [z - 0.008, y + h + 0.007, 0.005], [z + 0.008, y + h + 0.007, 0.005]]);
  pen.extrudeX(ear, 0.0088, 0.0112, { bevel: 0.0007, mirrorX: true });
  // Aperture: a drilled disc carried on a cross drum.
  pen.cyl(0.0052, 0.0028, { at: [0, y + h, z], seg: 12, bore: 0.0016, bevel: 0.0005 });
  pen.box(0.0036, h - 0.012, 0.0028, { at: [0, y + 0.006 + (h - 0.012) / 2, z], bevel: 0.0005 });
  pen.cyl(0.0034, 0.0176, { axis: 'x', at: [0, y + h - 0.0105, z], seg: 8 });
  if (kit.detail) knob(t.hardware(), { axis: 'x', at: [0.0112, y + h - 0.0105, z], r: 0.0058, h: 0.005 });
  return { axisY: y + h, rearZ: z + 0.0014 };
}

/**
 * A folding back-up sight lying flat on the rail (stowed).
 * @param {object} t
 * @param {{z: number, y: number, facing?: number, finish?: string}} o `facing` -1 = the leaf lies toward the muzzle (front sight), 1 = toward the stock
 */
export function foldedSight(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'alloy');
  const f = o.facing ?? 1;
  const y = o.y;
  const z = o.z;
  pen.box(0.027, 0.0105, 0.022, { at: [0, y + 0.0032, z], bevel: 0.0014 });
  const leaf = kit.round([[z + f * 0.004, y + 0.0085], [z + f * 0.046, y + 0.0085, 0.003], [z + f * 0.046, y + 0.0145, 0.003], [z + f * 0.004, y + 0.016, 0.003]]);
  pen.extrudeX(leaf, -0.009, 0.009, { bevel: 0.001 });
  pen.cyl(0.0052, 0.024, { axis: 'x', at: [0, y + 0.0115, z + f * 0.002], seg: 10 });
  if (kit.detail) {
    // What the shooter looks down on: the stowed aperture, the leaf's side rails, the windage wheel.
    pen.cyl(0.0046, 0.0014, { axis: 'y', at: [0, y + 0.0152, z + f * 0.035], seg: 10, bore: 0.0019, bevel: 0.0004, fine: true });
    pen.box(0.0018, 0.0014, 0.03, { at: [0.0078, y + 0.0158, z + f * 0.026], rot: [f * 0.036, 0, 0], bevel: 0.0005, mirrorX: true, fine: true });
    knob(pen, { axis: 'x', at: [0.012, y + 0.0115, z + f * 0.002], r: 0.0048, h: 0.0036, seg: 10 });
    button(t.hardware(), { at: [-0.012, y + 0.0115, z + f * 0.002], r: 0.0028, h: -0.0008 });
    screw(t.hardware(), { at: [0.0135, y + 0.003, z - f * 0.004], r: 0.0024, mirrorX: true });
  }
}

/**
 * Pistol sights dovetailed into a slide: a front blade and a rear notch,
 * optionally with three dots. Draw through the `slide` part handle.
 * @param {object} t
 * @param {{y: number, zFront: number, zRear: number, width?: number, h?: number, finish?: string, dots?: boolean, dotFinish?: [string, object?]}} o `y` = top of the slide
 * @returns {{axisY: number, rearZ: number}}
 */
export function pistolSights(t, o) {
  const kit = t.kit || t;
  const pen = t.pen(o.finish || 'alloy');
  const h = o.h ?? 0.0048;
  const y = o.y;
  const w = o.width ?? 0.02;
  const zf = o.zFront;
  const zr = o.zRear;
  pen.extrudeX(kit.round([[zf - 0.0042, y - 0.0006], [zf - 0.003, y + h, 0.0006], [zf + 0.0032, y + h, 0.0006], [zf + 0.0036, y - 0.0006]]), -0.00175, 0.00175, { bevel: 0.0004 });
  const notch = [[-w / 2, y - 0.0006], [w / 2, y - 0.0006], [w / 2 - 0.0012, y + h], [0.00195, y + h], [0.00195, y + h - 0.0028], [-0.00195, y + h - 0.0028], [-0.00195, y + h], [-w / 2 + 0.0012, y + h]];
  pen.extrudeZ(notch, zr - 0.0045, zr + 0.0035, { bevel: 0.0005 });
  pen.box(w * 0.86, h * 0.5, 0.006, { at: [0, y + h * 0.2, zr - 0.007], bevel: 0.0008, fine: true });
  if (kit.detail && o.dots !== false) {
    const dot = t.pen(...(o.dotFinish || ['sight_dot']));
    button(dot, { axis: 'z', at: [0, y + h - 0.0019, zf + 0.0034], r: 0.0011, h: 0.00025, seg: 8 });
    button(dot, { axis: 'z', at: [0.0056, y + h - 0.0019, zr + 0.0034], r: 0.0011, h: 0.00025, seg: 8, mirrorX: true });
  }
  return { axisY: y + h - 0.0004, rearZ: zr + 0.0035 };
}

/** Rail clamp shared by the optics: a base with a clamp bar and cross bolts on the left. */
function railMount(t, o) {
  const pen = t.pen(o.finish);
  pen.box(o.w ?? 0.03, 0.009, o.len, { at: [0, o.y + 0.0015, o.z], bevel: 0.0014 });
  pen.box(0.006, 0.011, o.len * 0.82, { at: [-(o.w ?? 0.03) / 2 - 0.002, o.y - 0.002, o.z], bevel: 0.0012, fine: true });
  if (t.detail) {
    // oneFinish: the clamp bolts in the mount's own finish, so a mount on a moving part costs no extra draw call.
    const steel = o.oneFinish ? pen : t.hardware();
    const n = o.bolts ?? 2;
    for (let k = 0; k < n; k++) {
      const dz = n === 1 ? 0 : ((k / (n - 1)) * 2 - 1) * o.len * 0.28;
      knob(steel, { axis: 'x', at: [-(o.w ?? 0.03) / 2 - 0.005, o.y - 0.002, o.z + dz], r: 0.0048, h: -0.0045, seg: 6 });
      button(steel, { at: [(o.w ?? 0.03) / 2, o.y - 0.001, o.z + dz], r: 0.003, h: 0.0012 });
    }
  }
}

/**
 * Compact tube red-dot sight on a riser mount, with the collimated `reticle`.
 * @param {object} t the kit
 * @param {{z: number, y: number, len?: number, lensR?: number, riser?: number, finish?: string, color?: number}} o
 * @returns {{axisY: number, rearZ: number, frontZ: number}}
 */
export function redDot(t, o) {
  const kit = t.kit || t;
  const finish = o.finish || 'alloy';
  const pen = t.pen(finish);
  const R = o.lensR ?? 0.0115;
  const len = o.len ?? 0.056;
  const riser = o.riser ?? 0.014;
  const half = R + 0.0042;
  const axisY = o.y + riser + half + 0.001;
  const zr = o.z + len / 2;
  const zf = o.z - len / 2;
  railMount(t, { finish, y: o.y + 0.003, z: o.z, len: len * 0.8 });
  // Skeleton riser between the clamp and the body.
  const rz = len * 0.3;
  const ry0 = o.y + 0.007;
  const ry1 = axisY - half + 0.001;
  const riserHoles = kit.detail && ry1 - ry0 > 0.009 ? [kit.round(rectPts(o.z - rz + 0.005, ry0 + 0.003, o.z + rz - 0.005, ry1 - 0.003, 0.002), 2)] : [];
  pen.extrudeX(kit.round(rectPts(o.z - rz, ry0, o.z + rz, ry1, 0.0015), 2), -0.011, 0.011, { holes: riserHoles, bevel: 0.001 });
  // Body: a rounded housing with the sight tube bored straight through it.
  const body = kit.round([[-half, -half, 0.003], [half, -half, 0.003], [half, half, half * 0.72], [-half, half, half * 0.72]], 4);
  const boreHole = circlePts(0, 0, R, kit.seg(28));
  pen.extrudeZ(body, zf + 0.005, zr - 0.005, { at: [0, axisY, 0], holes: [boreHole], bevel: 0.0012, bevelHoles: false });
  for (const [za, zb] of [[zr - 0.0055, zr], [zf, zf + 0.0055]]) {
    pen.cyl(R + 0.0034, Math.abs(zb - za), { at: [0, axisY, (za + zb) / 2], seg: 28, bore: R, bevel: 0.0008 });
  }
  // Matt black lining, so the shooter looks down a dark tube, not a mirror.
  t.pen('polymer').lathe([[zr - 0.0004, R - 0.00025], [zf + 0.0004, R - 0.00025]], { at: [0, axisY, 0], seg: 28, inside: true, cap0: false, cap1: false, fine: true });
  if (kit.detail) {
    const steel = t.hardware();
    knob(pen, { axis: 'y', at: [0, axisY + half - 0.0005, o.z - 0.004], r: 0.0062, h: 0.0052 });
    knob(pen, { axis: 'x', at: [half - 0.0005, axisY + 0.001, o.z - 0.004], r: 0.0062, h: 0.0052 });
    // Battery / brightness dial on the left, with a coin slot.
    knob(pen, { axis: 'x', at: [-half + 0.0005, axisY - 0.001, o.z + 0.003], r: 0.0088, h: -0.0068, seg: 16 });
    steel.box(0.0008, 0.0016, 0.011, { at: [-half - 0.0066, axisY - 0.001, o.z + 0.003], bevel: 0.0002, fine: true });
    screw(steel, { axis: 'y', at: [0, axisY + half + 0.0046, o.z - 0.004], r: 0.0026, h: 0.0006 });
    screw(steel, { at: [half + 0.0046, axisY + 0.001, o.z - 0.004], r: 0.0026, h: 0.0006 });
  }
  const glass = t.lens();
  lensFace(glass, { at: [0, axisY, zf + 0.0075], r: R, facing: -1, bulge: 0.0012 });
  lensFace(glass, { at: [0, axisY, zf + 0.0079], r: R, facing: 1, bulge: 0.0005 });
  lensFace(glass, { at: [0, axisY, zr - 0.0075], r: R, facing: 1 });
  kit.reticle({ at: [0, axisY, zf + 0.0095], kind: 'dot', r: R * 0.97, color: o.color });
  return { axisY, rearZ: zr, frontZ: zf };
}

/**
 * Holographic sight: a low base carrying a hooded rectangular window, with
 * the ring-and-dot `reticle`.
 * @param {object} t the kit
 * `oneFinish` draws the brightness pads, the screws, the knob and the mount bolts in the main
 * finish too: one draw call (plus the glass) for a sight that rides a moving part.
 * @param {{z: number, y: number, finish?: string, color?: number, oneFinish?: boolean}} o
 * @returns {{axisY: number, rearZ: number, frontZ: number}}
 */
export function holoSight(t, o) {
  const kit = t.kit || t;
  const finish = o.finish || 'alloy';
  const pen = t.pen(finish);
  const y = o.y;
  const zr = o.z + 0.044;
  const zf = o.z - 0.044;
  const baseTop = y + 0.021;
  const ww = 0.031;
  const wh = 0.023;
  const axisY = baseTop + 0.004 + wh / 2;
  railMount(t, { finish, y: y + 0.003, z: o.z + 0.004, len: 0.07, w: 0.034, bolts: 1, oneFinish: o.oneFinish });
  // Base: electronics housing, stepped down toward the front where the battery sits crosswise.
  const side = kit.round([[zr, y + 0.006, 0.002], [zr, baseTop, 0.003], [zf + 0.03, baseTop, 0.002], [zf + 0.024, baseTop - 0.004, 0.002], [zf, baseTop - 0.004, 0.004], [zf, y + 0.006, 0.002]]);
  pen.extrudeX(side, -0.018, 0.018, { bevel: 0.0016 });
  pen.cyl(0.0082, 0.041, { axis: 'x', at: [0, baseTop - 0.0075, zf + 0.011], seg: 14, bevel: 0.001 });
  // Window frame and the roll hood that protects it.
  const frame = kit.round(rectPts(-ww / 2 - 0.003, baseTop - 0.001, ww / 2 + 0.003, baseTop + 0.004 + wh + 0.003, 0.004), 3);
  const win = kit.round(rectPts(-ww / 2, baseTop + 0.004, ww / 2, baseTop + 0.004 + wh, 0.0028), 3);
  const wz1 = zr - 0.012;
  const wz0 = wz1 - 0.024;
  pen.extrudeZ(frame, wz0, wz1, { holes: [win], bevel: 0.001, bevelHoles: false });
  // Roll hood: a raked cheek plate each side with a lightening window, joined by a top strap.
  const hi = ww / 2 + 0.0042;
  const ht = baseTop + wh + 0.0048;
  const hz0 = wz0 - 0.014;
  const hz1 = wz1 + 0.007;
  const cheek = kit.round([[hz1, baseTop - 0.006], [hz1, ht + 0.0022, 0.004], [hz0 + 0.012, ht + 0.0022, 0.005], [hz0, baseTop + 0.004, 0.003], [hz0, baseTop - 0.006]]);
  const cheekHole = kit.round([[hz1 - 0.006, baseTop + 0.005, 0.0025], [hz1 - 0.006, ht - 0.004, 0.0025], [hz0 + 0.014, ht - 0.004, 0.0025], [hz0 + 0.007, baseTop + 0.005, 0.0025]], 2);
  pen.extrudeX(cheek, hi, hi + 0.0022, { holes: kit.detail ? [cheekHole] : [], bevel: 0.0007, mirrorX: true });
  pen.block(-hi - 0.0022, ht, hz0 + 0.012, hi + 0.0022, ht + 0.0022, hz1, { bevel: 0.0008 });
  if (kit.detail) {
    const steel = o.oneFinish ? pen : t.hardware();
    const pads = o.oneFinish ? pen : t.pen('polymer');
    // Brightness pads at the rear, battery cap slot, hood screws.
    for (const dx of [-0.007, 0.007]) pads.box(0.009, 0.006, 0.002, { at: [dx, y + 0.014, zr + 0.0004], bevel: 0.0008, fine: true });
    knob(pen, { axis: 'x', at: [0.0205, baseTop - 0.0075, zf + 0.011], r: 0.0075, h: 0.003, seg: 14 });
    steel.box(0.0008, 0.0014, 0.009, { at: [0.0237, baseTop - 0.0075, zf + 0.011], bevel: 0.0002, fine: true });
    screw(steel, { at: [hi + 0.0022, baseTop - 0.002, hz0 + 0.006], r: 0.0022, h: 0.0006, mirrorX: true });
    screw(steel, { at: [hi + 0.0022, baseTop - 0.002, hz1 - 0.005], r: 0.0022, h: 0.0006, mirrorX: true });
  }
  const glass = t.lens();
  const zl = wz0 + 0.006;
  glass.box(ww, wh, 0.0008, { at: [0, axisY, zl], bevel: 0 });
  glass.box(ww, wh, 0.0008, { at: [0, axisY, wz1 - 0.004], bevel: 0 });
  kit.reticle({ at: [0, axisY, zl + 0.0012], kind: 'holo', w: ww * 0.98, h: wh * 0.98, color: o.color });
  return { axisY, rearZ: wz1 + 0.006, frontZ: zf };
}

/**
 * Compact 3x prism scope with the chevron `reticle`. The tube has no inner
 * faces, so the shooter looks straight through the eyepiece.
 * @param {object} t the kit
 * @param {{z: number, y: number, len?: number, finish?: string, color?: number, height?: number}} o
 * @returns {{axisY: number, rearZ: number, frontZ: number}}
 */
export function scope3x(t, o) {
  const kit = t.kit || t;
  const finish = o.finish || 'alloy';
  const pen = t.pen(finish);
  const len = o.len ?? 0.15;
  const zr = o.z + len / 2;
  const zf = o.z - len / 2;
  const axisY = o.y + (o.height ?? 0.04);
  const at = [0, axisY, 0];
  const eye = 0.0158;
  railMount(t, { finish, y: o.y + 0.003, z: o.z + 0.004, len: len * 0.52, w: 0.032 });
  const postTop = axisY - 0.0168;
  pen.box(0.024, postTop - o.y - 0.007, len * 0.44, { at: [0, (postTop + o.y + 0.007) / 2, o.z + 0.004], bevel: 0.002 });
  // Outer shell only: eyepiece, prism housing, objective bell.
  pen.lathe(
    [[zr, eye], [zr, 0.0192], [zr - 0.03, 0.0192], [zr - 0.036, 0.0172], [zf + 0.058, 0.0172], [zf + 0.046, 0.0212], [zf + 0.002, 0.0212], [zf, 0.0196], [zf, 0.0172]],
    { at, seg: 22, cap0: false, cap1: false },
  );
  // Prism housing: a squared hump on top of the tube, clear of the bore.
  pen.box(0.03, 0.012, len * 0.3, { at: [0, axisY + 0.0222, o.z + 0.006], bevel: 0.003 });
  if (kit.detail) {
    const steel = t.hardware();
    knob(pen, { axis: 'y', at: [0, axisY + 0.0277, o.z + 0.006], r: 0.0082, h: 0.007, seg: 14 });
    knob(pen, { axis: 'x', at: [0.0168, axisY + 0.004, o.z + 0.006], r: 0.0082, h: 0.007, seg: 14 });
    t.pen('polymer').cyl(0.0206, 0.012, { at: [0, axisY, zr + 0.004], seg: 22, bore: eye, bevel: 0.0016, fine: true });
    screw(steel, { axis: 'y', at: [0, axisY + 0.0347, o.z + 0.006], r: 0.003, h: 0.0006 });
    // The objective's glass, like the eyepiece's, in the see-through sight glass: it is 23 cm from the
    // eye, but it still fills the bore, so an opaque finish there is a dark disc in the middle of the aim.
    lensFace(t.lens(), { at: [0, axisY, zf + 0.008], r: 0.0172, facing: -1, bulge: 0.002 });
  }
  lensFace(t.lens(), { at: [0, axisY, zr - 0.004], r: eye, facing: 1, bulge: 0.001 });
  kit.reticle({ at: [0, axisY, zr - 0.0055], kind: 'chevron', r: eye * 0.99, color: o.color });
  return { axisY, rearZ: zr + (kit.detail ? 0.01 : 0), frontZ: zf };
}

/**
 * Compact 4x telescopic sight on a rail: a short tube with an objective bell, a turret and
 * the fine mil-dot `reticle` (this gun has no HUD scope overlay, so the sight carries its own
 * cross). The tube has no inner faces, so the shooter looks straight through it.
 * @param {object} t the kit
 * @param {{z: number, y: number, len?: number, finish?: string, color?: number, height?: number, objective?: number, tube?: number}} o
 * @returns {{axisY: number, rearZ: number, frontZ: number}}
 */
export function scope4x(t, o) {
  const kit = t.kit || t;
  const finish = o.finish || 'alloy';
  const pen = t.pen(finish);
  const len = o.len ?? 0.2;
  const R = o.tube ?? 0.0128;
  const obj = o.objective ?? 0.0225;
  const zr = o.z + len / 2;
  const zf = o.z - len / 2;
  const axisY = o.y + (o.height ?? 0.032);
  const at = [0, axisY, 0];
  const eye = 0.0148;
  const saddle = o.z + len * 0.06;
  // The tube: an eyepiece, a straight body and an objective bell.
  pen.lathe(
    [[zr, eye], [zr, R + 0.004], [zr - 0.012, R + 0.004], [zr - 0.016, R], [zf + 0.058, R], [zf + 0.046, obj], [zf + 0.004, obj], [zf, obj - 0.002], [zf, obj - 0.004]],
    { at, seg: 22, cap0: false, cap1: false },
  );
  // The elevation turret on top and the windage on the side.
  knob(pen, { axis: 'y', at: [0, axisY + 0.013, saddle], r: 0.0092, h: 0.012, seg: 14 });
  knob(pen, { axis: 'x', at: [0.0152, axisY, saddle], r: 0.0082, h: 0.011, seg: 14 });
  const steel = t.hardware();
  if (kit.detail) {
    // The magnification ring under the tube and the turret's index cap. The ring is a collar
    // around the tube, bored through: a lathe caps its ends with a disc, and a disc across the
    // bore seals the scope (the owner, 2026-12-29: the aim was a flat plate in the middle).
    pen.cyl(R + 0.0052, 0.011, { at: [0, axisY, zr - 0.0245], seg: 18, bore: R - 0.0005, flat: true, fine: true });
    steel.cyl(0.0062, 0.0018, { axis: 'y', at: [0, axisY + 0.0195, saddle], seg: 10, fine: true });
  }
  // The glass the shooter looks through, at both ends, in the see-through sight glass: the eyepiece's
  // back is 8 cm from the eye and its objective is 29 cm off, so an opaque finish at either end is a
  // black disc in the middle of the aim (the owner's report, 2026-12-29). Thin coated glass: the world
  // shows through it, and the sight's own mil-dot cross is what the eye reads.
  lensFace(t.lens(), { at: [0, axisY, zr - 0.004], r: eye - 0.0012, facing: 1, bulge: 0.0012 });
  lensFace(t.lens(), { at: [0, axisY, zf + 0.006], r: obj - 0.003, facing: -1, bulge: 0.0022, seg: 20 });
  // One ring clamps the tube to the rail.
  const ringOut = kit.round([[-R - 0.004, o.y + 0.002], [R + 0.004, o.y + 0.002], [R + 0.004, axisY + R * 0.4, 0.005], [R * 0.6, axisY + R + 0.004, 0.005], [-R * 0.6, axisY + R + 0.004, 0.005], [-R - 0.004, axisY + R * 0.4, 0.005]], 2);
  const ringHole = circlePts(0, axisY, R * 0.985, kit.seg(16));
  pen.extrudeZ(ringOut, saddle - 0.007, saddle + 0.007, { holes: [ringHole], bevel: 0.001, bevelHoles: false });
  pen.box(0.028, 0.007, 0.018, { at: [0, o.y + 0.004, saddle], bevel: 0.0012 });
  // The sight's own cross: this gun has no HUD scope overlay.
  kit.reticle({ at: [0, axisY, zr - 0.0055], kind: 'mil', r: eye * 0.99, color: o.color });
  return { axisY, rearZ: zr, frontZ: zf };
}

/**
 * Long 8x telescopic sight in two rings. No reticle mesh: the HUD scope
 * overlay draws it (CONTRACT 9.6).
 * @param {object} t the kit
 * @param {{z: number, y: number, len?: number, finish?: string, height?: number, objective?: number, tube?: number}} o
 * @returns {{axisY: number, rearZ: number, frontZ: number}}
 */
export function scope8x(t, o) {
  const kit = t.kit || t;
  const finish = o.finish || 'alloy';
  const pen = t.pen(finish);
  const len = o.len ?? 0.34;
  const R = o.tube ?? 0.015;
  const obj = o.objective ?? 0.028;
  const zr = o.z + len / 2;
  const zf = o.z - len / 2;
  const axisY = o.y + (o.height ?? 0.036);
  const at = [0, axisY, 0];
  const saddle = o.z + len * 0.04;
  pen.lathe(
    [[zr, 0.0185], [zr, 0.0215], [zr - 0.012, 0.0215], [zr - 0.014, 0.0205], [zr - 0.05, 0.0205], [zr - 0.062, R], [zf + 0.105, R], [zf + 0.07, obj], [zf + 0.003, obj], [zf, obj - 0.002], [zf, obj - 0.004]],
    { at, seg: 24, cap0: false, cap1: false },
  );
  pen.box(0.036, 0.034, 0.04, { at: [0, axisY, saddle], bevel: 0.006 });
  const steel = t.hardware();
  knob(pen, { axis: 'y', at: [0, axisY + 0.016, saddle], r: 0.0115, h: 0.016, seg: 16 });
  knob(pen, { axis: 'x', at: [0.017, axisY, saddle], r: 0.0115, h: 0.014, seg: 16 });
  knob(pen, { axis: 'x', at: [-0.017, axisY, saddle], r: 0.0125, h: -0.012, seg: 16 });
  if (kit.detail) {
    // Magnification ring and turret index caps. The ring is bored through, like the 4x's: a cap
    // across the bore seals the tube (the owner, 2026-12-29).
    pen.cyl(0.0225, 0.014, { at: [0, axisY, zr - 0.043], seg: 20, bore: 0.02, flat: true, fine: true });
    steel.cyl(0.0085, 0.002, { axis: 'y', at: [0, axisY + 0.033, saddle], seg: 12, fine: true });
  }
  lensFace(t.pen('glass_lens'), { at: [0, axisY, zr - 0.004], r: 0.0186, facing: 1, bulge: 0.0015 });
  lensFace(t.pen('glass_lens'), { at: [0, axisY, zf + 0.006], r: obj - 0.003, facing: -1, bulge: 0.003, seg: 24 });
  // Two rings clamp the tube to the rail.
  const ringOut = kit.round([[-R - 0.0045, o.y + 0.002], [R + 0.0045, o.y + 0.002], [R + 0.0045, axisY + R * 0.4, 0.006], [R * 0.6, axisY + R + 0.0045, 0.006], [-R * 0.6, axisY + R + 0.0045, 0.006], [-R - 0.0045, axisY + R * 0.4, 0.006]], 2);
  const ringHole = circlePts(0, axisY, R * 0.985, kit.seg(16));
  for (const zc of [saddle + len * 0.2, saddle - len * 0.17]) {
    pen.extrudeZ(ringOut, zc - 0.008, zc + 0.008, { holes: [ringHole], bevel: 0.001, bevelHoles: false });
    pen.box(0.03, 0.008, 0.02, { at: [0, o.y + 0.004, zc], bevel: 0.0014 });
    if (kit.detail) {
      knob(steel, { axis: 'x', at: [-0.017, o.y + 0.003, zc], r: 0.0048, h: -0.0045, seg: 6 });
      for (const dx of [-0.0085, 0.0085]) screw(steel, { axis: 'y', at: [dx, axisY + R + 0.0045, zc], r: 0.0022, h: 0.0006 });
    }
  }
  return { axisY, rearZ: zr, frontZ: zf };
}
