// Stand-in equipment: grenades, the knife and the loose reload props, built
// when no `<id>.js` model file exists. Shapes and sizes are real; a dedicated
// model file replaces any of them simply by existing.

import { ballPts } from './action.js';
import { cartridge } from './magazines.js';
import { slingLoop } from './receivers.js';

/** Fuse, safety lever and pull ring on top of a grenade body whose top is at `y`. */
function fuse(kit, y, r, leverLen) {
  const metal = kit.pen('gunmetal');
  metal.lathe([[y - 0.002, r * 0.62], [y + 0.006, r * 0.62], [y + 0.008, r * 0.5], [y + 0.02, r * 0.5], [y + 0.022, r * 0.4]], { axis: 'y', seg: 12 });
  // The lever hugs the fuse, turns over its top and runs down the body.
  const steel = kit.pen('steel_worn');
  const x0 = r * 0.5 + 0.0012;
  steel.extrudeZ(kit.round([[-0.004, y + 0.0235], [x0 + 0.0026, y + 0.0235, 0.003], [r + 0.0045, y - 0.004, 0.006], [r + 0.0045, y - leverLen], [r + 0.003, y - leverLen], [r + 0.003, y - 0.006, 0.005], [x0 + 0.0012, y + 0.022, 0.002], [-0.004, y + 0.022]], 2), -0.0065, 0.0065, { bevel: 0.0006 });
  if (kit.detail) {
    steel.cyl(0.0011, r * 1.3, { axis: 'x', at: [0, y + 0.014, 0], seg: 6, fine: true });
    slingLoop(kit, { at: [-r * 0.62 - 0.011, y + 0.014, 0], w: 0.022, h: 0.022, wire: 0.0016, plane: 'z' });
  }
}

function frag(kit) {
  const R = 0.0295;
  Object.assign(kit.lodFinishes, { body: 'paint', bodyOpts: { tint: 0x3f4a2e } });
  const body = kit.pen('paint', { tint: 0x3f4a2e });
  const pts = ballPts(0, R, kit.detail ? 10 : 6).map((p) => [p[0] * 1.12 - 0.008, p[1]]);
  body.lathe(pts, { axis: 'y', seg: 18, smooth: 1.2 });
  if (kit.detail) body.lathe([[-0.0105, R * 0.985], [-0.0105, R + 0.0012], [-0.0055, R + 0.0012], [-0.0055, R * 0.985]], { axis: 'y', seg: 18, cap0: false, cap1: false, fine: true });
  fuse(kit, R * 1.12 - 0.012, 0.0125, 0.046);
}

function canister(kit, o) {
  const r = o.r;
  const h = o.h;
  if (o.finish === 'paint') Object.assign(kit.lodFinishes, { body: 'paint', bodyOpts: o.finishOpts });
  else kit.lodFinishes.metal = o.finish;
  const body = kit.pen(o.finish, o.finishOpts);
  const y0 = -h / 2 - 0.006;
  const y1 = y0 + h;
  const c = 0.002;
  body.lathe([[y0, r - c], [y0 + c, r], [y1 - c, r], [y1, r - c]], { axis: 'y', seg: 18 });
  if (o.hex) {
    const cap = kit.pen('gunmetal');
    cap.lathe([[y0 - 0.001, r * 1.06], [y0 + 0.012, r * 1.06]], { axis: 'y', seg: 8, flat: true });
    cap.lathe([[y1 - 0.012, r * 1.06], [y1 + 0.001, r * 1.06]], { axis: 'y', seg: 8, flat: true });
    if (kit.detail) {
      // Vent ports of the flash charge: two staggered rows of dark recessed plugs.
      const dark = kit.pen('rubber');
      for (let row = 0; row < 2; row++) {
        for (let k = 0; k < 6; k++) {
          const a = ((k + row * 0.5) / 6) * Math.PI * 2;
          dark.cyl(0.0042, 0.0016, { axis: 'x', rot: [0, a, 0], at: [Math.cos(a) * r, (row ? 0.016 : -0.016) + (y0 + y1) / 2, -Math.sin(a) * r], seg: 8, bevel: 0.0005, fine: true });
        }
      }
    }
  } else if (kit.detail) {
    // A painted identification band and a rolled seam.
    kit.pen('paint', { tint: o.band }).lathe([[y1 - 0.03, r + 0.0005], [y1 - 0.018, r + 0.0005]], { axis: 'y', seg: 18, cap0: false, cap1: false, fine: true });
    body.lathe([[y0 + 0.012, r], [y0 + 0.013, r + 0.001], [y0 + 0.015, r + 0.001], [y0 + 0.016, r]], { axis: 'y', seg: 18, cap0: false, cap1: false, fine: true });
  }
  fuse(kit, y1, 0.0125, Math.min(0.06, h * 0.6));
}

function knife(kit) {
  // Origin = the grip; the blade points along -Z, edge down.
  kit.lodFinishes.metal = 'steel_worn';
  const steel = kit.pen('steel_worn');
  const blade = kit.round([[-0.058, 0.014], [-0.17, 0.014, 0.02], [-0.232, -0.002, 0.002], [-0.2, -0.013, 0.05], [-0.058, -0.015]], 4);
  steel.extrudeX(blade, -0.0022, 0.0022, { bevel: 0.0019 });
  if (kit.detail) steel.extrudeX([[-0.07, 0.006], [-0.165, 0.006], [-0.17, 0.0035], [-0.07, 0.0035]], -0.0024, 0.0024, { bevel: 0.0003, fine: true });
  kit.pen('gunmetal').box(0.012, 0.046, 0.007, { at: [0, -0.001, -0.0575], bevel: 0.002 });
  const grip = kit.pen('polymer');
  grip.extrudeX(kit.round([[-0.054, 0.013, 0.003], [0.05, 0.012, 0.006], [0.058, 0.002, 0.006], [0.052, -0.014, 0.006], [0.01, -0.012, 0.03], [-0.054, -0.014, 0.003]], 3), -0.0105, 0.0105, { bevel: 0.0042 });
  if (kit.detail) for (let k = 0; k < 6; k++) grip.box(0.0222, 0.019, 0.0028, { at: [0, -0.0005, -0.036 + k * 0.014], bevel: 0.0009, fine: true });
  kit.pen('gunmetal').cyl(0.0034, 0.024, { axis: 'x', at: [0, 0, 0.048], seg: 8, bore: 0.0019, fine: true });
}

function shell12(kit) {
  // 70 mm long, brass toward +Z, centred on the origin.
  Object.assign(kit.lodFinishes, { metal: 'brass', body: 'paint', bodyOpts: { tint: 0x5a1c18 } });
  kit.pen('brass').lathe([[0.035, 0.0098], [0.035, 0.0112], [0.0335, 0.0112], [0.033, 0.0103], [0.019, 0.0103]], { seg: 14, cap1: false });
  if (kit.detail) kit.pen('steel_worn').cyl(0.0032, 0.0006, { at: [0, 0, 0.0352], seg: 8, bevel: 0.0002, fine: true });
  kit.pen('paint', { tint: 0x5a1c18 }).lathe([[0.019, 0.0101], [-0.03, 0.0101], [-0.033, 0.0092], [-0.035, 0.0058], [-0.0335, 0]], { seg: 14, cap0: false, smooth: 1.2 });
}

function speedloader(kit) {
  // Six .44 rounds in a ring, bullets toward -Z, held by a knurled body at the rear.
  kit.lodFinishes.metal = 'brass';
  const brass = kit.pen('brass');
  const ring = 0.0135;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
    cartridge(brass, { at: [Math.cos(a) * ring, Math.sin(a) * ring, -0.006], r: 0.0058, len: 0.04, neck: 0.0054, bullet: 0.012, seg: kit.detail ? 10 : 6 });
  }
  const body = kit.pen('gunmetal');
  body.lathe([[0.008, 0.0205], [0.008, 0.021], [0.018, 0.021], [0.019, 0.02]], { seg: 18 });
  body.lathe([[0.018, 0.0075], [0.03, 0.0075]], { seg: 12, flat: true });
  if (kit.detail) body.lathe([[0.03, 0.009], [0.033, 0.009], [0.034, 0.008]], { seg: 12, fine: true });
}

/** @param {import('./kit.js').Kit} kit */
export function standinEquipment(kit) {
  switch (kit.id) {
    case 'frag':
      frag(kit);
      break;
    case 'flash':
      canister(kit, { r: 0.0225, h: 0.1, finish: 'steel_worn', hex: true });
      break;
    case 'smoke':
      canister(kit, { r: 0.029, h: 0.115, finish: 'paint', finishOpts: { tint: 0x4b5148 }, band: 0xb9b9a8 });
      break;
    case 'knife':
      knife(kit);
      break;
    case 'shell_12g':
      shell12(kit);
      break;
    case 'speedloader_44':
      speedloader(kit);
      break;
    default:
      // An id nobody knows: a small sealed canister, so the caller still gets something sane.
      canister(kit, { r: 0.024, h: 0.09, finish: 'gunmetal', band: 0x8a8f94 });
  }
}
