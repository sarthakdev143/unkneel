// Aim feel (CONTRACT 7.6): how a shot and a sniper scope are DRAWN, one choice per player
// (setting `aimFeel`, Settings > Mouse & Aim; F8 flips it in a match, a dev aid, 11.2).
//   classic  the default: everything exactly as it was.
//   steady   calmer while aiming: the Longbow lens at 3.3x / 7x (default 3.3x), no black blink
//            on scope-in or scope-out (the lens comes up earlier and quicker instead), no zoom
//            jolt and no firing vibration per round, half the camera punch, about 40% less
//            bounce of the gun model.
// Display only. Nothing here reaches the view angles a cmd carries, the sim, the server or the
// wire: no server or sim file imports this, and the bullets of the two feels are identical
// (tests/netplay-aimfeel). The zoom step does set how far the mouse turns the view while scoped
// (lookScale follows the lens, as with every zoom step). Every steady value is scaled by the ADS
// progress, so at the hip both feels are the same. Pure: no DOM, no three.js.

import { SCOPE_IN_FROM, scopeOverlayAmount } from './scope.js';
import { smoothstep } from './math.js';

/** The feels, in the order the Settings row shows them. */
export const AIM_FEELS = Object.freeze(['classic', 'steady']);
export const AIM_FEEL_DEFAULT = 'classic';
/** What the Settings row and the F8 toast call each feel. */
export const AIM_FEEL_LABELS = Object.freeze({ classic: 'Classic', steady: 'Steady' });

/**
 * @typedef {Object} AimFeel
 * @property {'classic'|'steady'} id
 * @property {number} punchAds   camera punch at full ADS, a share of the hip punch (cameraFeel ADS_PUNCH)
 * @property {number} joltHip    FOV jolt per round at the hip, a share of the punch
 * @property {number} joltAds    the same at full ADS
 * @property {number} fireCapAds firing vibration ceiling at full ADS (the hip's is 1)
 * @property {number} fireAds    firing vibration drawn at full ADS (1 = all of it)
 * @property {{back: number, hop: number, rise: number, side: number, roll: number}} gunAds
 *   viewmodel recoil at full ADS, a share of the hip impulse per spring (view/recoil.js)
 * @property {number} scopeFrom  ADS progress the lens starts at (getScopeOverlay rises from here to 1)
 * @property {number} scopeGain  lens, scope HUD and mouse blend = min(1, overlay x scopeGain)
 * @property {number} blink      peak of the full-screen black blink of the scope HUD (0 = none)
 * @property {Readonly<Record<string, {steps: ReadonlyArray<number>, def: number}>>|null} lens
 *   lens zoom steps and the default step by weapon id; a gun not named uses its own
 *   (WeaponDef.zoomSteps, adsZoom)
 */

/** @type {Readonly<AimFeel>} */
const CLASSIC = Object.freeze({
  id: 'classic',
  punchAds: 0.5,
  joltHip: 0.5,
  joltAds: 0.5,
  fireCapAds: 0.5,
  fireAds: 1,
  gunAds: Object.freeze({ back: 0.72, hop: 0.4, rise: 0.36, side: 0.36, roll: 0.55 }),
  scopeFrom: SCOPE_IN_FROM,
  scopeGain: 1,
  blink: 0.9,
  lens: null,
});

/** @type {Readonly<AimFeel>} */
const STEADY = Object.freeze({
  id: 'steady',
  punchAds: 0.25,
  joltHip: 0.5,
  joltAds: 0,
  fireCapAds: 0,
  fireAds: 0,
  gunAds: Object.freeze({ back: 0.72, hop: 0.4, rise: 0.2, side: 0.2, roll: 0.3 }),
  // The lens rises over the last half of the aim and is opaque by its middle, before the rifle
  // hides (getScopeOverlay > 0.5): nothing to cover, so no blink.
  scopeFrom: 0.5,
  scopeGain: 2,
  blink: 0,
  // Valorant's Operator (2.5x and 5x by plain division of its FOV) in this game's focal zoom.
  lens: Object.freeze({ longbow: Object.freeze({ steps: Object.freeze([3.3, 7]), def: 3.3 }) }),
});

const FEELS = Object.freeze({ classic: CLASSIC, steady: STEADY });

/** The feel for a setting value: anything but 'steady' (undefined included) is classic. @returns {Readonly<AimFeel>} */
export function aimFeel(id) {
  return id === 'steady' ? STEADY : CLASSIC;
}

/** The other feel (F8). @param {any} id @returns {'classic'|'steady'} */
export function otherAimFeel(id) {
  return aimFeel(id).id === 'steady' ? 'classic' : 'steady';
}

/** @param {any} id */
export const aimFeelLabel = (id) => AIM_FEEL_LABELS[aimFeel(id).id];

/**
 * How far the scope picture is up (0..1) under a feel: scopeOverlay guns only. Classic is
 * scopeOverlayAmount itself.
 * @param {import('./types.js').WeaponDef|null|undefined} def @param {number} adsProgress @param {Readonly<AimFeel>} feel
 */
export function scopeOverlayFor(def, adsProgress, feel) {
  if (feel === CLASSIC || !feel) return scopeOverlayAmount(def, adsProgress);
  return def && def.scopeOverlay ? smoothstep(feel.scopeFrom, 1, adsProgress) : 0;
}

/**
 * How strongly the lens, the scope HUD and the mouse's lens speed are in at an overlay amount:
 * classic is the overlay itself.
 * @param {number} overlay @param {Readonly<AimFeel>} feel
 */
export function scopeAlpha(overlay, feel) {
  if (feel === CLASSIC || !feel || !(overlay > 0)) return overlay;
  const a = overlay * feel.scopeGain;
  return a < 1 ? a : 1;
}

/** The scope HUD's black blink at an overlay amount: peaks at 0.5, where the rifle hides. */
export function scopeBlink(overlay, feel) {
  const peak = (feel || CLASSIC).blink;
  return peak > 0 && overlay > 0 && overlay < 1 ? peak * (1 - Math.abs(2 * overlay - 1)) : 0;
}

/** True while a gun with zoom steps is far enough into its aim to take a zoom press. */
export function scopeZoomActiveFor(def, adsProgress, feel) {
  return !!def && def.zoomSteps.length > 0 && adsProgress > (feel || CLASSIC).scopeFrom;
}

/**
 * The gun's lens steps under a feel, as a WeaponDef-shaped `{zoomSteps, adsZoom}` that
 * nextZoomStep takes: the gun itself unless the feel names it.
 * @param {import('./types.js').WeaponDef} def @param {Readonly<AimFeel>} feel
 */
export function lensStepsFor(def, feel) {
  const own = feel && feel.lens ? feel.lens[def.id] : null;
  return own ? { id: def.id, zoomSteps: own.steps, adsZoom: own.def } : def;
}

/** Both feels by id (tests, the CONTRACT tables). */
export const AIM_FEEL_PROFILES = FEELS;
