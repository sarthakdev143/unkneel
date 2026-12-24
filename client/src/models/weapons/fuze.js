// The fuze shared by the frag, flash and smoke models (frag.js, flash.js,
// smoke.js): the wrench hexagon, the fuze body, the striker housing with its
// hinge ears, the safety lever running down the grenade, and the pull pin
// with its split ring.
//
// A leaf, not a model: `index.js` excludes it from the model glob (like
// parts.js), and the three grenade models import only this leaf statically,
// so no model chunk pulls in another model — frag.js stays the lazy chunk
// its glob entry intends.

import { ribbonPts } from './parts.js';

const TAU = Math.PI * 2;
/** Finish of a painted safety lever: darker than any body, worn on its edges. */
export const LEVER_PAINT = Object.freeze({ tint: 0x363b30, wear: 0.32 });

/** Outline of a wire of radius `w` bent into a ring of radius `R`; lathe it with both caps off. */
function wirePts(R, w, n) {
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const a = (k / n) * TAU;
    pts.push([Math.sin(a) * w, R + Math.cos(a) * w]);
  }
  return pts;
}

/**
 * The fuze of a hand grenade, standing on the neck of the body at height
 * `y` on the Y axis: bushing hexagon, fuze body, striker housing, the safety
 * lever (hinged on the -X side, running over the housing and down the +X
 * side of the grenade) and the pull pin with its ring on the -X side.
 * @param {import('./parts.js').Kit} kit
 * @param {{
 *   y: number,                  // top of the neck the fuze screws into
 *   lever: Array<number[]>,     // centre line of the lever from the shoulder of the body to its tip: `[x, y, filletRadius?]`
 *   leverPen?: import('./parts.js').Pen,   // finish of the lever (default: bright steel)
 *   leverWidth?: number,        // default 13 mm
 *   bead?: Array<number[]>,     // centre line of the stiffening bead pressed into the lever (same space as `lever`)
 *   lean?: number,              // how far the ring hangs away from the fuze, radians from straight down
 * }} o
 */
export function fuze(kit, o) {
  const y = o.y;
  const steel = kit.pen('gunmetal');
  const bright = kit.pen('steel_worn');
  const lever = o.leverPen || bright;
  // Wrench hexagon (a flat toward the lever), fuze body with its crimp groove, striker housing.
  steel.lathe([[y - 0.0012, 0.0118], [y + 0.0034, 0.0118], [y + 0.0044, 0.0106]], { axis: 'y', seg: 6, flat: true, phase: TAU / 12 });
  const tube = kit.detail
    ? [[y + 0.004, 0.0088], [y + 0.0076, 0.0088], [y + 0.0081, 0.0081], [y + 0.0089, 0.0081], [y + 0.0094, 0.0088], [y + 0.0128, 0.0088], [y + 0.0136, 0.008]]
    : [[y + 0.004, 0.0088], [y + 0.0136, 0.0088]];
  steel.lathe(tube, { axis: 'y', seg: 14 });
  const yHead = y + 0.0164;
  const yTop = yHead + 0.0031;
  steel.box(0.0156, 0.0062, 0.0122, { at: [0.0004, yHead, 0], bevel: 0.0011 });
  // Lever: a tongue hooked over the hinge pin between the ears, then the
  // spoon itself, bent over the housing and down the grenade.
  const t = 0.0012;
  const yL = yTop + t / 2 + 0.0001;
  const hw = (o.leverWidth ?? 0.013) / 2;
  const spoon = [[0.0008, yL], [0.0106, yL, 0.0026], ...o.lever];
  lever.extrudeZ(ribbonPts(kit.round([[-0.0087, yL - 0.0034], [-0.0087, yL, 0.0016], [0.0035, yL]], 2), t), -0.0033, 0.0033, { bevel: 0.0004, fine: true });
  lever.extrudeZ(ribbonPts(kit.detail ? kit.round(spoon, 2) : spoon, t), -hw, hw, { bevel: 0.0004 });
  if (kit.detail) {
    if (o.bead) lever.extrudeZ(ribbonPts(kit.round(o.bead, 2), t + 0.0007), -0.0019, 0.0019, { bevel: 0.00035, fine: true });
    for (const s of [-1, 1]) steel.box(0.0044, 0.0076, 0.0024, { at: [-0.0064, yHead + 0.0026, s * 0.0049], bevel: 0.0008, fine: true });
    bright.cyl(0.001, 0.0128, { at: [-0.0067, yL - 0.0017, 0], seg: 6, bevel: 0.0003, fine: true });
  }
  // Pull pin through the housing; its eye carries the split ring, which
  // hangs against the shoulder of the grenade.
  const yPin = yHead - 0.0008;
  const xEye = -0.0108;
  bright.cyl(0.0009, 0.0196, { axis: 'x', at: [0.0002, yPin, 0], seg: 6, bevel: 0.0003 });
  bright.lathe(wirePts(0.0016, 0.0007, 5), { axis: 'y', at: [xEye, yPin, 0], seg: 8, cap0: false, cap1: false, smooth: 1.4, fine: true });
  const lean = o.lean ?? 0.45;
  const Rr = 0.0122;
  const cx = xEye - 0.0004 - Math.sin(lean) * Rr;
  const cy = yPin - Math.cos(lean) * Rr;
  bright.lathe(wirePts(Rr, 0.00085, kit.detail ? 5 : 4), { at: [cx, cy, 0.0008], seg: 18, cap0: false, cap1: false, smooth: 1.4 });
  bright.lathe(wirePts(Rr, 0.00085, 5), { at: [cx, cy, -0.0008], seg: 18, phase: 0.14, cap0: false, cap1: false, smooth: 1.4, fine: true });
}
