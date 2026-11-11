// Smoke grenade (139 mm tall, 60 mm across; fuze up, safety lever toward
// +X): a seamed sheet-steel canister in grey-green with two rolled beads, a
// pale band and lid that give the colour of the smoke, taped emission ports
// in the lid and one in the base. Centred on its origin.

import { button } from './parts.js';
import { fuze, LEVER_PAINT } from './frag.js';

const R = 0.03;
const Y0 = -0.069; // bottom seam
const Y1 = 0.046; // top seam
const BODY = 0x545c4c;
const BAND = 0xbfbdaa;

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'smoke',
  kind: 'equipment',
  build(kit) {
    Object.assign(kit.lodFinishes, { body: 'paint', bodyOpts: { tint: BODY } });
    const body = kit.pen('paint', { tint: BODY });
    const band = kit.pen('paint', { tint: BAND, wear: 0.36 });
    const steel = kit.pen('gunmetal');
    const yLid = Y1 - 0.0024; // the lid and the base sit inside their seams
    const yBase = Y0 + 0.0024;
    const yFuze = yLid + 0.002;

    // ── Can: double seams top and bottom, two rolled beads, a boss under the fuze.
    const lip = 0.001;
    const wall = [];
    if (kit.detail) {
      wall.push([yBase + 0.0012, 0], [yBase + 0.0012, 0.0072], [yBase, 0.0082], [yBase, R - 0.0022], [Y0, R - 0.0016], [Y0, R + lip - 0.0006], [Y0 + 0.0006, R + lip], [Y0 + 0.0028, R + lip], [Y0 + 0.0034, R]);
      for (const y of [-0.036, 0.004]) wall.push([y - 0.0017, R], [y - 0.0007, R + 0.001], [y + 0.0007, R + 0.001], [y + 0.0017, R]);
      wall.push([Y1 - 0.0034, R], [Y1 - 0.0028, R + lip], [Y1 - 0.0006, R + lip], [Y1, R + lip - 0.0006], [Y1, R - 0.0016], [yLid, R - 0.0022], [yLid, 0.0152], [yFuze, 0.0138], [yFuze, 0]);
    } else {
      wall.push([yBase, 0], [yBase, R - 0.002], [Y0, R], [Y1, R], [yLid, R - 0.002], [yLid, 0.015], [yFuze, 0.0138], [yFuze, 0]);
    }
    body.lathe(wall, { axis: 'y', seg: 28, cap0: false, cap1: false });

    // ── Markings: the band around the body and the lid inside its seam.
    const proud = kit.detail ? 0.0003 : 0.0009; // the far model keeps the band clear of the depth buffer's grain
    band.lathe([[0.0125, R], [0.0128, R + proud], [0.0332, R + proud], [0.0335, R]], { axis: 'y', seg: 28, cap0: false, cap1: false });
    band.lathe([[yLid + 0.0005, 0.0156], [yLid + 0.0002, R - 0.0028]], { axis: 'y', seg: 28, cap0: false, cap1: false, fine: true });
    if (kit.detail) {
      band.lathe([[0.0372, R], [0.0374, R + 0.0003], [0.0392, R + 0.0003], [0.0394, R]], { axis: 'y', seg: 28, cap0: false, cap1: false, fine: true });
      // Taped emission ports: four in the lid, clear of the lever and the ring, one in the base.
      for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + (k * Math.PI) / 2;
        button(steel, { axis: 'y', at: [Math.cos(a) * 0.0208, yLid + 0.0004, Math.sin(a) * 0.0208], r: 0.0046, h: 0.0006, seg: 12, dome: 0.0004 });
      }
      button(steel, { axis: 'y', at: [0, yBase + 0.0012, 0], r: 0.0056, h: -0.0007, seg: 12, dome: 0.0004 });
    }

    // ── Fuze; the lever clears the top seam and runs down the side of the can.
    const x = R + lip + 0.0016;
    const lever = [[0.0128, yFuze + 0.0056, 0.004], [0.0165, Y1 + 0.0022, 0.004], [x, Y1 + 0.0022, 0.0035], [x, -0.016, 0.03], [x + 0.0022, -0.028]];
    fuze(kit, { y: yFuze, lever, bead: [[x, Y1 - 0.007], [x, -0.018]], leverPen: kit.pen('paint', LEVER_PAINT), lean: 1.25 });
  },
};
