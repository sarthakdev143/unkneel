// .44 speedloader (60 mm long, bullets toward -Z, centred on its origin): six
// jacketed rounds held by their rims in a fluted polymer body with a knurled
// release knob. The rounds stand on the chamber circle of the Judge's cylinder
// (judge.js, `RING`), one at twelve o'clock, so they drop straight into the
// chambers at its `load` anchor.

import { circlePts } from './parts.js';

const TAU = Math.PI * 2;
const RING = 0.0138; // chamber circle of the Judge
const R_CASE = 0.0058;
const Z_HEAD = 0.0105; // case heads, inside the body
const Z_MOUTH = Z_HEAD - 0.0326; // case mouths
const Z_NOSE = Z_HEAD - 0.0409;
const Z_BODY0 = 0.0003; // front face of the body
const Z_BODY1 = 0.0143;
/** Gilding-metal bullet jackets: redder and duller than the cases. */
const COPPER = Object.freeze({ tint: 0x9c6142, roughness: 0.42, wear: 0.08 });

/** @type {import('./parts.js').ModelSpec} */
export const model = {
  id: 'speedloader_44',
  kind: 'equipment',
  build(kit) {
    kit.lodFinishes.metal = 'brass';
    const brass = kit.pen('brass');
    const jacket = kit.pen('brass', COPPER);
    const body = kit.pen('polymer');
    const knob = kit.detail ? kit.pen('steel_worn') : body;

    // ── Rounds: brass cases crimped on flat-nosed jacketed bullets.
    const seats = [];
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 2 + (k * TAU) / 6;
      const at = [Math.cos(a) * RING, Math.sin(a) * RING, 0];
      seats.push(circlePts(at[0], at[1], R_CASE + 0.0003, 12));
      brass.lathe([[Z_MOUTH, R_CASE - 0.0005], [Z_MOUTH + 0.0007, R_CASE], [Z_BODY0 + 0.002, R_CASE]], { at, seg: 14, cap0: false, cap1: false });
      const bullet = kit.detail
        ? [[Z_MOUTH + 0.0003, R_CASE - 0.0004], [Z_MOUTH - 0.0012, R_CASE - 0.0004], [Z_MOUTH - 0.003, R_CASE - 0.001], [Z_MOUTH - 0.0058, 0.0037], [Z_NOSE + 0.0005, 0.003], [Z_NOSE, 0.0025]]
        : [[Z_MOUTH, R_CASE - 0.0004], [Z_MOUTH - 0.003, R_CASE - 0.001], [Z_NOSE, 0.0028]];
      jacket.lathe(bullet, { at, seg: 14, cap0: false, smooth: 1.1 });
    }

    // ── Body: a front plate bored for the six rounds on a fluted drum.
    const outline = [];
    const n = kit.detail ? 48 : 18;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU;
      const flute = Math.max(0, Math.cos(6 * (a - Math.PI / 2 - TAU / 12))) ** 3;
      const r = 0.0207 - 0.0019 * flute;
      outline.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    if (kit.detail) {
      body.extrudeZ(outline, Z_BODY0, Z_BODY0 + 0.003, { holes: seats, bevel: 0, bevel0: 0.0008, holeBevel: 0.0004, cap1: false, smooth: 1.2 });
      body.extrudeZ(outline, Z_BODY0 + 0.003, Z_BODY1, { bevel: 0, bevel1: 0.001, cap0: false, smooth: 1.2 });
    } else {
      body.extrudeZ(outline, Z_BODY0, Z_BODY1, {});
    }

    // ── Release knob on its stem: straight knurling, a dished end.
    body.lathe([[Z_BODY1 - 0.0005, 0.0098], [Z_BODY1 + 0.0012, 0.0098], [Z_BODY1 + 0.002, 0.009], [Z_BODY1 + 0.002, 0.0062], [Z_BODY1 + 0.0036, 0.0062]], { seg: 18, cap0: false, cap1: false, fine: true });
    const z0 = Z_BODY1 + 0.0032;
    const z1 = Z_BODY1 + 0.0156;
    const teeth = [];
    const count = kit.detail ? 20 : 8;
    for (let k = 0; k < count * 2; k++) {
      const a = (k / (count * 2)) * TAU;
      const r = !kit.detail || k % 2 === 0 ? 0.0088 : 0.0081;
      teeth.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    knob.extrudeZ(teeth, z0, z1, { bevel: 0.0009 });
    if (kit.detail) knob.lathe([[z1 - 0.0002, 0.0058], [z1 + 0.0005, 0.0052], [z1 + 0.0005, 0.0026], [z1 - 0.0002, 0.0022]], { seg: 14, cap0: false, fine: true });
  },
};
