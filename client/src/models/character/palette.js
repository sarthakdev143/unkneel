// Colour slots of the soldier mesh and how each team kit fills them. The four
// kit colours come from TEAM_KIT (CONTRACT 2.2); every other slot is a shade of
// one of them or a neutral piece of hardware (rubber, polymer, lens).

import * as THREE from 'three';
import { TEAM_KIT } from '../../../../shared/constants.js';

export const SLOT = Object.freeze({
  FABRIC: 0, // fatigues
  SHIRT: 1, // combat shirt torso and collar
  GEAR: 2, // carrier, pouches, helmet cover, belt
  GEAR_DARK: 3, // flaps, straps sewn on the gear
  GLOVE: 4,
  BOOT: 5,
  ARMBAND: 6,
  POLYMER: 7, // rails, magazines, radio, buckles, holster
  RUBBER: 8, // soles, pads
  LENS: 9,
  MASK: 10, // balaclava and neck gaiter
  WEBBING: 11, // slings, chin strap, pad straps
  PAD: 12, // knee pad shells
  COUNT: 13,
});

const c = new THREE.Color();
const d = new THREE.Color();

/** Linear RGB of a slot: `mul` scales the kit colour, `mix` pulls it toward a neutral. */
function shade(hex, mul, mixHex, mixT) {
  c.setHex(hex);
  if (mixHex !== undefined) c.lerp(d.setHex(mixHex), mixT);
  // A kit that is already dark (BRAVO navy) is darkened less, so its shapes still read in shade.
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const keep = mul < 1 ? Math.min(1, Math.max(0, (0.12 - lum) / 0.1)) : 0;
  c.multiplyScalar(mul + (1 - mul) * keep);
  return [c.r, c.g, c.b];
}

/**
 * @param {0|1|2} team
 * @returns {number[][]} linear RGB per slot
 */
export function kitPalette(team) {
  const kit = TEAM_KIT[team] || TEAM_KIT[0];
  const out = new Array(SLOT.COUNT);
  out[SLOT.FABRIC] = shade(kit.fabric, 0.84);
  out[SLOT.SHIRT] = shade(kit.fabric, 0.72, kit.gear, 0.25);
  out[SLOT.GEAR] = shade(kit.gear, 0.74);
  out[SLOT.GEAR_DARK] = shade(kit.gear, 0.58);
  out[SLOT.GLOVE] = shade(kit.glove, 0.95);
  out[SLOT.BOOT] = shade(kit.glove, 1.0, kit.gear, 0.3);
  out[SLOT.ARMBAND] = shade(kit.armband, 1.0);
  out[SLOT.POLYMER] = shade(0x1d1e20, 1.0);
  out[SLOT.RUBBER] = shade(0x111111, 1.0);
  out[SLOT.LENS] = shade(0x090c0f, 1.0);
  out[SLOT.MASK] = shade(kit.fabric, 0.62, kit.glove, 0.4);
  out[SLOT.WEBBING] = shade(kit.gear, 0.5, 0x202020, 0.3);
  out[SLOT.PAD] = shade(kit.gear, 0.5, kit.glove, 0.5);
  return out;
}

/**
 * The colour attribute of one team kit.
 * @param {Uint8Array|number[]} slots per vertex
 * @param {Float32Array|number[]} shades per vertex multiplier (baked occlusion and tone)
 * @param {0|1|2} team
 */
export function kitColors(slots, shades, team) {
  const pal = kitPalette(team);
  const out = new Float32Array(slots.length * 3);
  for (let i = 0; i < slots.length; i++) {
    const p = pal[slots[i]] || pal[0];
    const s = shades[i];
    out[i * 3] = p[0] * s;
    out[i * 3 + 1] = p[1] * s;
    out[i * 3 + 2] = p[2] * s;
  }
  return out;
}
