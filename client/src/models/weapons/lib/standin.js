// Stand-in weapons: what the registry builds when a weapon has no model file
// of its own (or that file failed). Neutral, but assembled from the same
// parts library, correctly proportioned from the WeaponDef, and complete:
// every anchor and animatable part of CONTRACT 9.6 is there.

import { barrel, flashHider, muzzleBrake } from './barrels.js';
import { picatinny, handguard, RAIL_HEIGHT } from './rails.js';
import { receiver, pins, lever, pad } from './receivers.js';
import { pistolGrip, triggerGuard, trigger, stockFixed, stockCollapsible, stockSkeletal, stockChassis } from './furniture.js';
import { magazine, beltBox } from './magazines.js';
import { frontSight, rearSight, pistolSights, redDot, holoSight, scope3x, scope4x, scope8x, sightAnchor } from './optics.js';
import { boltCarrier, chargingHandle, boltHandle } from './action.js';

export { standinEquipment } from './standinEquipment.js';

const BORE = 0.058;

/** @param {import('./kit.js').Kit} kit */
export function standinWeapon(kit) {
  const def = kit.def;
  if (def.parts.includes('cylinder')) revolver(kit);
  else if (def.parts.includes('slide')) pistol(kit);
  else longGun(kit);
}

function longGun(kit) {
  const def = kit.def;
  const L = def.length;
  const cls = def.class;
  const pump = def.parts.includes('pump');
  const manual = def.action === 'bolt_manual';
  const heavy = cls === 'lmg' || cls === 'sniper' || cls === 'br';
  const metal = kit.pen('alloy');
  const zButt = Math.min(0.3, L * 0.34);
  const w = heavy ? 0.05 : 0.044;
  const zR = 0.055;
  const zF = -0.23;
  const top = BORE + 0.029;
  const bottom = BORE - 0.03;
  const railTop = top + RAIL_HEIGHT;

  // Barrel and muzzle device first: they fix where the muzzle is.
  const br = cls === 'sniper' ? 0.012 : cls === 'shotgun' ? 0.0118 : heavy ? 0.0105 : 0.0088;
  const device = cls === 'shotgun' ? 0 : cls === 'sniper' || cls === 'br' ? 0.05 : 0.042;
  const zBarrel = zButt - L + device;
  barrel(kit, { y: BORE, profile: [[zF + 0.01, br + 0.003], [zF - 0.05, br + 0.003], [zF - 0.06, br], [zBarrel, br * (pump ? 1 : 0.92)]], bore: pump ? 0.0088 : cls === 'sniper' ? 0.0042 : 0.0029 });
  let zMuz = zBarrel;
  if (cls === 'sniper' || cls === 'br') zMuz = muzzleBrake(kit, { y: BORE, z: zBarrel + 0.004, len: device + 0.004, bore: 0.0045 }).muzzleZ;
  else if (!pump) zMuz = flashHider(kit, { y: BORE, z: zBarrel + 0.004, len: device + 0.004, r: br + 0.0025, style: cls === 'smg' ? 'prong' : 'birdcage' }).muzzleZ;
  kit.anchor('muzzle', [0, BORE, zMuz]);

  // Receiver with a real port (and a charging slot on self-loaders).
  const port = { z0: -0.125, z1: -0.192, y0: BORE - 0.007, y1: BORE + 0.011 };
  const slot = !manual && !pump ? { z0: -0.1, z1: -0.21, y0: BORE + 0.01, y1: BORE + 0.018 } : undefined;
  receiver(kit, {
    profile: [[zR, bottom + 0.006, 0.004], [zR, top, 0.004], [zF, top, 0.002], [zF, bottom - (pump ? 0 : 0.016), 0.004], [-0.112, bottom - (pump ? 0 : 0.016), 0.004], [-0.106, bottom, 0.004]],
    width: w,
    port,
    slot,
  });
  pins(kit, [[-0.012, bottom + 0.012], [-0.19, bottom + 0.004], [0.03, BORE - 0.004]], { x: w / 2 });
  lever(kit, { at: [-w / 2, bottom + 0.016, 0.012], side: -1, angle: 0.3, len: 0.016 });
  pad(kit, { at: [w / 2, bottom + 0.008, -0.098], side: 1 });
  kit.anchor('ejection', [w / 2, (port.y0 + port.y1) / 2, (port.z0 + port.z1) / 2]);
  kit.anchor('gripR', [0, 0, 0]);

  // Fore-end.
  const reach = -zBarrel + zF;
  let foreZ = zF - reach * 0.5;
  let foreY = BORE - 0.03;
  if (pump) {
    const tubeY = BORE - 0.026;
    kit.pen('gunmetal').lathe([[zF + 0.01, 0.0115], [zBarrel + 0.03, 0.0115], [zBarrel + 0.026, 0.0095]], { at: [0, tubeY, 0], seg: 14 });
    metal.box(0.012, 0.03, 0.014, { at: [0, BORE - 0.013, zBarrel + 0.05], bevel: 0.002 });
    const zc = zF - reach * 0.42;
    const part = kit.part('pump', { at: [0, BORE, zc], grab: [0, tubeY - 0.022, zc], travel: 0.09 });
    const fore = part.pen('polymer');
    const len = Math.min(0.2, reach * 0.5);
    fore.extrudeZ(kit.round([[-0.024, tubeY + 0.012, 0.004], [0.024, tubeY + 0.012, 0.004], [0.022, tubeY - 0.02, 0.014], [-0.022, tubeY - 0.02, 0.014]], 3), zc - len / 2, zc + len / 2, { bevel: 0.003 });
    if (kit.detail) for (let k = 0; k < 9; k++) fore.box(0.05, 0.02, 0.006, { at: [0, tubeY - 0.004, zc + (k - 4) * (len / 10)], bevel: 0.002, fine: true });
    part.pen('steel_worn').box(0.004, 0.006, zc - len / 2 - zF + 0.06, { at: [0.016, BORE - 0.012, (zc + len / 2 + zF + 0.06) / 2], bevel: 0.001, mirrorX: true });
    foreZ = zc;
    foreY = tubeY - 0.022;
    kit.anchor('port', [0, bottom - 0.004, -0.14]);
    picatinny(kit, { z0: zR - 0.012, z1: zF + 0.03, y: top });
  } else {
    const len = Math.min(cls === 'smg' ? 0.2 : 0.34, reach * (cls === 'sniper' ? 0.62 : 0.78));
    const hg = handguard(kit, { z0: zF, z1: zF - len, y: BORE - 0.002, w: w - 0.002, h: 0.05 });
    picatinny(kit, { z0: zR - 0.012, z1: zF - len + 0.004, y: top });
    foreZ = zF - len * 0.55;
    foreY = hg.bottom - 0.004;
  }
  kit.anchor('gripL', [0, foreY, foreZ]);

  // Furniture.
  pistolGrip(kit, { height: heavy ? 0.1 : 0.095 });
  triggerGuard(kit, { z0: -0.046, z1: -0.108, y: bottom + 0.001 });
  trigger(kit, { at: [0, bottom + 0.004, -0.074] });
  const zS = zR - 0.004;
  if (cls === 'ar') stockCollapsible(kit, { z0: zS, z1: zButt, y: BORE + 0.004 });
  else if (cls === 'smg') stockSkeletal(kit, { z0: zS, z1: zButt, yTop: top - 0.004, yBot: BORE - 0.085, hinge: true });
  else if (cls === 'sniper') stockChassis(kit, { z0: zS, z1: zButt, y: top - 0.006 });
  else stockFixed(kit, { z0: zS, z1: zButt, y0: top - 0.002, h0: 0.05, y1: top + 0.002, h1: 0.125,  });

  // Feed.
  if (def.parts.includes('mag')) {
    const zMag = -0.148;
    if (def.reloadStyle === 'belt_box') {
      const mag = kit.part('mag', { at: [0, bottom - 0.016, zMag - 0.02], grab: [0, bottom - 0.1, zMag - 0.02], drop: [0, -1, 0] });
      beltBox(mag, { top: [zMag - 0.02, bottom - 0.016] });
    } else {
      const dims = cls === 'smg' ? { len: 0.2, depth: 0.034, width: 0.023, lean: 0.06, curve: 0 } : cls === 'sniper' ? { len: 0.085, depth: 0.086, width: 0.03, lean: 0, curve: 0 } : cls === 'br' ? { len: 0.15, depth: 0.072, width: 0.027, lean: 0.06, curve: 0.1 } : { len: 0.19, depth: 0.062, width: 0.024, lean: 0.1, curve: 0.3 };
      const topY = bottom - 0.016 + 0.045;
      const mag = kit.part('mag', { at: [0, topY, zMag], grab: [0, topY - dims.len * 0.72, zMag - dims.len * 0.12], drop: [0, -Math.cos(dims.lean), -Math.sin(dims.lean)] });
      magazine(mag, { top: [zMag, topY], ...dims, round: cls === 'smg' ? { r: 0.0048, len: 0.029, bullet: 0.01 } : { r: 0.0048, len: 0.056, neck: 0.0032, bullet: 0.016 } });
    }
  }

  // Action.
  if (def.parts.includes('bolt')) {
    if (manual) {
      const bolt = kit.part('bolt', { at: [0, BORE, -0.03], grab: [0.06, BORE - 0.03, 0.03], lift: 1.0, travel: 0.1 });
      boltCarrier(bolt, { y: BORE, z0: -0.2, z1: zR + 0.012, r: 0.0098 });
      const knobAt = boltHandle(bolt, { at: [0.008, BORE, 0.012] });
      bolt.data.grab = [knobAt[0], knobAt[1] - BORE, knobAt[2] + 0.03];
    } else {
      const bolt = kit.part('bolt', { at: [0, BORE, -0.158], grab: [0, BORE, -0.158], travel: 0.07 });
      boltCarrier(bolt, { y: BORE, z0: -0.21, z1: -0.1 });
      const knob = chargingHandle(bolt, { at: [0, BORE + 0.014, -0.2], side: -1, reach: w / 2 + 0.022 });
      bolt.data.grab = [knob[0], knob[1] - BORE, knob[2] + 0.158];
    }
  }

  // Sighting.
  const zOptic = -0.09;
  if (def.optic === 'reddot') sightAnchor(kit, redDot(kit, { z: zOptic, y: railTop }));
  else if (def.optic === 'holo') sightAnchor(kit, holoSight(kit, { z: zOptic, y: railTop }));
  else if (def.optic === 'scope3x') sightAnchor(kit, scope3x(kit, { z: zOptic, y: railTop }));
  else if (def.optic === 'scope4x') sightAnchor(kit, scope4x(kit, { z: zOptic, y: railTop }));
  else if (def.optic === 'scope8x') sightAnchor(kit, scope8x(kit, { z: zOptic - 0.02, y: railTop }));
  else if (def.optic === 'bead') {
    kit.pen('brass').cyl(0.0022, 0.004, { axis: 'y', at: [0, BORE + br + 0.002, zBarrel + 0.012], seg: 8, bevel: 0.0008 });
    kit.anchor('sight', [0, railTop + 0.004, zR + 0.06]);
  } else {
    frontSight(kit, { z: zF - 0.02, y: railTop });
    sightAnchor(kit, rearSight(kit, { z: zR - 0.03, y: railTop }));
  }
}

function pistol(kit) {
  const def = kit.def;
  const L = def.length;
  const bore = 0.024;
  const zRear = 0.024;
  // The heel of the grip is the rearmost point of a pistol.
  const zMuz = 0.008 + Math.sin(0.3) * 0.092 + 0.006 - L;
  const w = 0.027;
  const slideTop = bore + 0.012;
  const railY = bore - 0.012;
  const frame = kit.pen('polymer');
  frame.extrudeX(kit.round([[zRear - 0.004, railY, 0.002], [zMuz + 0.012, railY, 0.002], [zMuz + 0.012, railY - 0.014, 0.004], [-0.055, railY - 0.016, 0.004], [-0.05, railY - 0.02], [0.01, railY - 0.02], [zRear, railY - 0.012, 0.004]]), -w / 2, w / 2, { bevel: 0.0015 });
  pistolGrip(kit, { at: [0.008, -0.004], height: 0.092, depth: 0.05, width: w + 0.002, rake: 0.3, up: 0.016, beavertail: 0.012 });
  triggerGuard(kit, { z0: -0.044, z1: -0.092, y: railY - 0.016, drop: 0.028, width: 0.012 });
  trigger(kit, { at: [0, railY - 0.016, -0.062], len: 0.02 });
  barrel(kit, { y: bore, profile: [[-0.03, 0.0068], [zMuz + 0.001, 0.0068]], bore: 0.0045, finish: 'steel_worn' });
  const slide = kit.part('slide', { at: [0, bore, (zRear + zMuz) / 2], grab: [0, bore + 0.002, zRear - 0.02], travel: 0.04 });
  const sp = slide.pen('alloy');
  const port = [[-0.03, bore + 0.001], [-0.062, bore + 0.001], [-0.062, slideTop - 0.0035], [-0.03, slideTop - 0.0035]];
  sp.extrudeX(kit.round([[zRear, railY + 0.001, 0.002], [zRear, slideTop, 0.004], [zMuz, slideTop, 0.003], [zMuz, railY + 0.001, 0.002]]), -w / 2, 0, { bevel0: 0.0022, bevel1: 0, bevel: 0 });
  sp.extrudeX(kit.round([[zRear, railY + 0.001, 0.002], [zRear, slideTop, 0.004], [zMuz, slideTop, 0.003], [zMuz, railY + 0.001, 0.002]]), 0, w / 2, { bevel0: 0, bevel1: 0.0022, bevel: 0, holes: kit.detail ? [port] : [] });
  if (kit.detail) for (let k = 0; k < 6; k++) sp.box(w + 0.0008, 0.016, 0.0014, { at: [0, bore + 0.002, zRear - 0.008 - k * 0.0034], bevel: 0.0004, fine: true });
  const sights = pistolSights(slide, { y: slideTop, zFront: zMuz + 0.012, zRear: zRear - 0.008 });
  kit.anchor('sight', [0, sights.axisY, sights.rearZ + 0.085]);
  const mag = kit.part('mag', { at: [-0.014, railY - 0.02, 0], grab: [0.012, -0.098, 0], drop: [0, -0.955, 0.296] });
  magazine(mag, { top: [-0.016, railY - 0.02], len: 0.112, depth: 0.03, width: 0.021, lean: -0.3, finish: 'gunmetal', panel: false, floor: { h: 0.009, over: 0.003, finish: 'polymer' }, round: { r: 0.0049, len: 0.029, bullet: 0.011 } });
  kit.anchor('muzzle', [0, bore, zMuz]);
  kit.anchor('ejection', [w / 2, bore + 0.008, -0.046]);
  kit.anchor('gripR', [0, 0, 0]);
  kit.anchor('gripL', [0, railY - 0.03, -0.085]);
}

function revolver(kit) {
  // Set before the first pen is taken: LOD 1 draws the wooden grip as wood.
  kit.lodFinishes.body = 'wood_stock';
  const def = kit.def;
  const L = def.length;
  const bore = 0.03;
  const zRear = 0.03;
  const zMuz = 0.012 + Math.sin(0.42) * 0.085 + 0.004 - L;
  const cylR = 0.0215;
  const axisY = bore - 0.0135;
  const zc0 = -0.012;
  const zc1 = -0.056;
  const metal = kit.pen('alloy');
  const w = 0.018;
  // Frame: top strap, recoil shield, crane arm, trigger housing.
  const win = kit.round([[zc0 + 0.002, axisY - cylR - 0.001, 0.002], [zc1 - 0.002, axisY - cylR - 0.001, 0.002], [zc1 - 0.002, axisY + cylR + 0.001, 0.002], [zc0 + 0.002, axisY + cylR + 0.001, 0.002]], 2);
  metal.extrudeX(kit.round([[zRear, bore - 0.008, 0.006], [zRear - 0.012, bore + 0.012, 0.004], [zc1 - 0.016, bore + 0.012, 0.002], [zc1 - 0.016, axisY - cylR - 0.008, 0.003], [-0.05, axisY - cylR - 0.012, 0.004], [-0.012, axisY - cylR - 0.016, 0.004], [0.014, -0.012, 0.006]]), -w / 2, w / 2, { holes: [win], bevel: 0.0018 });
  barrel(kit, { y: bore, profile: [[zc1 - 0.01, 0.0092], [zMuz, 0.0092]], bore: 0.0055 });
  metal.block(-0.0045, bore - 0.03, zc1 - 0.012, 0.0045, bore - 0.006, zMuz + 0.03, { bevel: 0.0025 });
  metal.block(-0.0035, bore + 0.008, zc1 - 0.012, 0.0035, bore + 0.0125, zMuz + 0.004, { bevel: 0.001 });
  const cyl = kit.part('cylinder', { at: [0, axisY, zc0], grab: [0.018, axisY, (zc0 + zc1) / 2], swing: [-0.036, -0.014, 0] });
  const cp = cyl.pen('alloy');
  cp.lathe([[zc0 - 0.002, cylR - 0.0015], [zc0 - 0.0035, cylR], [zc1 + 0.0015, cylR], [zc1, cylR - 0.0015]], { at: [0, axisY, 0], seg: 18 });
  if (kit.detail) {
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
      cp.box(0.006, 0.0025, 0.026, { at: [Math.cos(a) * cylR, axisY + Math.sin(a) * cylR, zc1 + 0.014], rot: [0, 0, a + Math.PI / 2], bevel: 0.001, fine: true });
    }
  }
  const ham = kit.part('hammer', { at: [0, bore - 0.004, zRear - 0.016], grab: [0, bore + 0.022, zRear - 0.002], cock: 0.6 });
  ham.pen('steel_worn').extrudeX(kit.round([[zRear - 0.02, bore - 0.006], [zRear - 0.016, bore + 0.016, 0.002], [zRear - 0.002, bore + 0.024, 0.002], [zRear + 0.002, bore + 0.018, 0.002], [zRear - 0.008, bore + 0.008, 0.003], [zRear - 0.008, bore - 0.006]]), -0.0035, 0.0035, { bevel: 0.0008 });
  pistolGrip(kit, { at: [0.012, -0.006], height: 0.085, depth: 0.04, width: 0.03, rake: 0.42, up: 0.014, beavertail: 0.004, finish: 'wood_stock', texture: 'panel' });
  triggerGuard(kit, { z0: -0.02, z1: -0.062, y: axisY - cylR - 0.012, drop: 0.027, width: 0.011, finish: 'alloy' });
  trigger(kit, { at: [0, axisY - cylR - 0.012, -0.036], len: 0.02 });
  frontSight(kit, { z: zMuz + 0.012, y: bore + 0.0125, h: 0.0075, style: 'blade' });
  kit.anchor('sight', [0, bore + 0.0195, zRear + 0.07]);
  kit.anchor('muzzle', [0, bore, zMuz]);
  kit.anchor('ejection', [w / 2 + 0.01, bore, (zc0 + zc1) / 2]);
  kit.anchor('gripR', [0, 0, 0]);
  kit.anchor('gripL', [0, axisY - cylR - 0.03, -0.06]);
  kit.anchor('load', [-0.036, axisY - 0.014, zc0 + 0.004]);
}
