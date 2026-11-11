// Flashbang (126 mm tall, 41 mm across the flats; fuze up, safety lever
// toward +X): a hexagonal body of bare steel plate whose faces are drilled
// with vent ports over the dark charge tube, between two heavier hexagonal
// end caps that stop it rolling; a pale blue band marks it. Centred on its
// origin.

import { Geo, UV_PER_M, extrude, circlePts } from './parts.js';
import { fuze } from './frag.js';

const TAU = Math.PI * 2;
const TAN30 = Math.tan(Math.PI / 6);
const A = 0.0205; // apothem of the body
const CAP = 0.025; // apothem of the end caps
const PLATE = 0.0024; // wall thickness
const Y0 = -0.061; // bottom of the grenade
const Y1 = 0.0385; // top of the upper cap, where the fuze stands
const CAP_H = 0.0085;
const COLLAR_H = 0.003;
const PORT_R = 0.0056;
/** The dark satin coat of the caps: the shared 'alloy' body finish, spelled out so LOD 1 keeps it apart from the bare steel. */
const CAP_COAT = Object.freeze({ tint: 0x2f3236, wear: 0.26, roughness: 0.58 });
const BAND = Object.freeze({ tint: 0x7890a0, wear: 0.4 });

/** A regular hexagon with flats toward +X and -X, apothem `a`, as `[x, z, fillet]` corners. */
function hexPts(a, fillet) {
  const r = a / Math.cos(Math.PI / 6);
  const pts = [];
  for (let k = 0; k < 6; k++) {
    const t = Math.PI / 6 + (k * TAU) / 6;
    pts.push([Math.cos(t) * r, Math.sin(t) * r, fillet]);
  }
  return pts;
}

/** A disc of `n` sides in the XY plane, facing +Z: the painted-on port of the far model. */
function disc(r, n) {
  const g = new Geo();
  const c = g.v(0, 0, 0, 0, 0, 1, 0, 0);
  const rim = [];
  for (let k = 0; k < n; k++) {
    const t = (k / n) * TAU;
    rim.push(g.v(Math.cos(t) * r, Math.sin(t) * r, 0, 0, 0, 1, Math.cos(t) * r * UV_PER_M, Math.sin(t) * r * UV_PER_M));
  }
  for (let k = 0; k < n; k++) g.tri(c, rim[k], rim[(k + 1) % n], 0, 0, 1);
  return g;
}

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'flash',
  kind: 'equipment',
  build(kit) {
    Object.assign(kit.lodFinishes, { metal: 'steel_worn', body: 'paint', bodyOpts: CAP_COAT });
    const steel = kit.pen('steel_worn');
    const coat = kit.pen('paint', CAP_COAT);
    const dark = kit.pen('gunmetal');
    const yb0 = Y0 + CAP_H + COLLAR_H; // the open length of the body, between the collars
    const yb1 = Y1 - CAP_H - COLLAR_H;
    const mid = (yb0 + yb1) / 2;
    const side = A * TAN30; // half width of a face

    // ── Body: six plates, three ports on every other face and two on the
    //    faces between, staggered. Each plate is mitred into its neighbours.
    for (let k = 0; k < 6; k++) {
      const ports = k % 2 === 0 ? [-0.022, 0, 0.022] : [-0.011, 0.011];
      const turn = Math.PI / 2 - (k * TAU) / 6;
      if (kit.detail) {
        const plate = extrude([[-side, yb0 - 0.002], [side, yb0 - 0.002], [side, yb1 + 0.002], [-side, yb1 + 0.002]], A - PLATE, A, {
          holes: ports.map((dy) => circlePts(0, mid + dy, PORT_R, 14)),
          bevel: 0,
          bevel1: 0.0007,
          cap0: false,
        });
        plate.warp((x, y, z, out) => {
          out[0] = (x * z) / A;
          out[1] = y;
          out[2] = z;
        });
        steel.add(plate, { rot: [0, turn, 0] });
      } else {
        for (const dy of ports) coat.add(disc(PORT_R, 6), { at: [Math.sin(turn) * (A + 0.0009), mid + dy, Math.cos(turn) * (A + 0.0009)], rot: [0, turn, 0] });
      }
    }
    if (kit.detail) {
      // The charge tube seen through the ports.
      dark.lathe([[yb0 - 0.002, A - PLATE - 0.0022], [yb1 + 0.002, A - PLATE - 0.0022]], { axis: 'y', seg: 14, cap0: false, cap1: false });
    } else {
      steel.lathe([[yb0 - 0.002, A / Math.cos(Math.PI / 6)], [yb1 + 0.002, A / Math.cos(Math.PI / 6)]], { axis: 'y', seg: 6 / 0.45, flat: true, phase: TAU / 12, cap0: false, cap1: false }); // six flats after the LOD halving
    }

    // ── End caps: a hexagonal flange on a round collar. The lower one is
    //    bored for the blast, the upper one carries the fuze.
    const hex = kit.round(hexPts(CAP, 0.0022), 2);
    const rCollar = A / Math.cos(Math.PI / 6) + 0.0007;
    coat.extrudeY(hex, Y0, Y0 + CAP_H, { holes: kit.detail ? [circlePts(0, 0, 0.0078, 16)] : [], bevel: 0.0013, holeBevel: 0.001 });
    coat.extrudeY(hex, Y1 - CAP_H, Y1, { bevel: 0.0013 });
    coat.lathe([[Y0 + CAP_H - 0.001, rCollar], [yb0 - 0.0008, rCollar], [yb0, rCollar - 0.0008]], { axis: 'y', seg: 24, cap0: false, cap1: false });
    coat.lathe([[yb1, rCollar - 0.0008], [yb1 + 0.0008, rCollar], [Y1 - CAP_H + 0.001, rCollar]], { axis: 'y', seg: 24, cap0: false, cap1: false });
    if (kit.detail) {
      // Floor of the blast bore and the boss under the fuze.
      dark.lathe([[Y0 + 0.0048, 0.0084], [Y0 + 0.0041, 0]], { axis: 'y', seg: 14, cap0: false, cap1: false, fine: true });
      coat.lathe([[Y1 - 0.0005, 0.0146], [Y1 + 0.0009, 0.0146], [Y1 + 0.0014, 0.0138]], { axis: 'y', seg: 20, cap0: false, fine: true });
      // Pale blue marking band around the upper collar, as the other grenades carry theirs.
      kit.pen('paint', BAND).lathe([[yb1 + 0.0004, rCollar], [yb1 + 0.0007, rCollar + 0.0003], [yb1 + 0.0025, rCollar + 0.0003], [yb1 + 0.0028, rCollar]], { axis: 'y', seg: 24, cap0: false, cap1: false, fine: true });
      // Spanner holes of the upper cap, either side of the lever.
      for (const z of [-0.0185, 0.0185]) dark.lathe([[Y1 - 0.0006, 0.0021], [Y1 + 0.00025, 0.0021], [Y1 + 0.00025, 0.0015], [Y1 - 0.0004, 0.0013]], { axis: 'y', at: [0, 0, z], seg: 10, cap0: false, fine: true });
    }

    // ── Fuze; the lever drops over the rim of the cap and hangs clear of the body.
    const x = CAP + 0.0016;
    const lever = [[0.0128, Y1 + 0.006, 0.004], [0.016, Y1 + 0.0022, 0.004], [x, Y1 + 0.0022, 0.0035], [x, -0.012, 0.03], [x + 0.0022, -0.024]];
    fuze(kit, { y: Y1 + 0.001, lever, bead: [[x, Y1 - 0.007], [x, -0.014]], lean: 1.3 });
  },
};
