// Scope settings and rules shared by the Settings tab, the game, the scope lens and the HUD.
// Pure: no DOM, no three.js.

import { smoothstep } from './math.js';

/**
 * Darkness of the veil around a scope lens (0 = none, 0.8 = nearly black). The default is the
 * darkest: around the lens the world is drawn unzoomed, and a lighter veil shows two pictures at
 * two magnifications side by side (no shooter does that; theirs is black or the scope's housing).
 */
export const SCOPE_SURROUND = Object.freeze({ min: 0, max: 0.8, def: 0.8 });
/** Radius of a scope lens as a fraction of the canvas height. */
export const SCOPE_LENS = 0.455;
/**
 * ADS progress past which the scope is up: the picture fades in from here and zoom presses are
 * taken. It rises over the last 30% of the aim, so the lens is up before the rifle's dark eyepiece
 * swells to fill the screen on its way to the eye.
 */
export const SCOPE_IN_FROM = 0.7;

/**
 * How far the scope picture is up (0..1): scopeOverlay guns only, over the last part of the aim.
 * @param {import('./types.js').WeaponDef|null|undefined} def @param {number} adsProgress
 */
export function scopeOverlayAmount(def, adsProgress) {
  return def && def.scopeOverlay ? smoothstep(SCOPE_IN_FROM, 1, adsProgress) : 0;
}

/**
 * True while a gun with zoom steps is far enough into its aim to take a zoom press.
 * @param {import('./types.js').WeaponDef|null|undefined} def @param {number} adsProgress
 */
export function scopeZoomActive(def, adsProgress) {
  return !!def && def.zoomSteps.length > 0 && adsProgress > SCOPE_IN_FROM;
}
