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
 * ADS progress past which the scope is up: the picture opens from here and zoom presses are taken.
 * The first-person rifle has its eyepiece on the eye line by then (client/src/view/tuning.js adsLateral: the sight
 * comes to the centre first, then to the eye), so the picture opens inside it as it nears the eye.
 */
export const SCOPE_IN_FROM = 0.6;
/**
 * Overlay amount (scopeOverlayAmount) at which the 3D rifle gives way to the lens picture: the picture
 * is whole and the black housing around it closed, so the rifle can go without a pop (no full-screen blink).
 */
export const SCOPE_SWAP = 0.3;
/**
 * Radius of the lens picture as it first opens, as a share of its full radius: an eyepiece seen from a
 * few centimetres behind its eye relief shows a small bright pupil in the black of the tube.
 */
export const SCOPE_PUPIL = 0.3;
/** How far the world pushes in (a zoom factor) while a scope gun rises, before the lens takes over. */
export const SCOPE_RAISE_ZOOM = 1.5;
/** Overlay amount by which the world is back at the hip FOV, under the closed housing. */
const SCOPE_RAISE_BACK = 0.8;
/** Overlay amount from which the housing lets the surround (the scopeSurround veil) show again. */
const SCOPE_HOUSING_OPEN = 0.88;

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

/**
 * How much of the lens picture is drawn (0..1) for an overlay amount: it fades in at the pupil and is whole
 * by SCOPE_SWAP. The engine's lens alpha and the HUD's reticle and surround follow it.
 * @param {number} overlay scopeOverlayAmount
 */
export function scopeLensAlpha(overlay) {
  return smoothstep(0, SCOPE_SWAP, overlay);
}

/**
 * Opacity of the scope's HUD furniture (reticle, surround veil, housing ring, eye-box vignette), which stands
 * over the whole lens circle: it comes in only once the housing is nearly shut round the pupil, so the parts of
 * it beyond the pupil lie on black, never over the rifle; whole from SCOPE_SWAP.
 * @param {number} overlay scopeOverlayAmount
 */
export function scopeReticleAlpha(overlay) {
  return smoothstep(0.66 * SCOPE_SWAP, SCOPE_SWAP, overlay);
}

/**
 * Radius of the lens picture as a share of its full radius (SCOPE_LENS): SCOPE_PUPIL until the swap, then
 * it opens out to 1, fast at first and settling (an ease-out), as the eye comes to the eyepiece.
 * @param {number} overlay scopeOverlayAmount
 */
export function scopeAperture(overlay) {
  if (!(overlay > SCOPE_SWAP)) return SCOPE_PUPIL;
  const u = overlay >= 1 ? 1 : (overlay - SCOPE_SWAP) / (1 - SCOPE_SWAP);
  const e = 1 - (1 - u) * (1 - u);
  return SCOPE_PUPIL + (1 - SCOPE_PUPIL) * e;
}

/**
 * Opacity of the black housing outside the lens picture's aperture: it closes as the picture fades in
 * (fully closed from SCOPE_SWAP, where the rifle goes), holds while the aperture opens, and opens again over
 * the last stretch, leaving the surround veil (scopeSurround) at full scope.
 * @param {number} overlay scopeOverlayAmount
 */
export function scopeHousing(overlay) {
  return smoothstep(0, SCOPE_SWAP, overlay) * (1 - smoothstep(SCOPE_HOUSING_OPEN, 1, overlay));
}

/**
 * The world's zoom factor while a scopeOverlay gun is raised: it pushes in with the rifle (up to
 * SCOPE_RAISE_ZOOM, as in Call of Duty's sniper raise), and is back at 1 (the hip FOV) by the time the housing
 * opens on the surround, so the world around the lens is un-zoomed at full scope. 1 on any other gun (its
 * world zooms with adsFov) and without one.
 * @param {import('./types.js').WeaponDef|null|undefined} def @param {number} adsProgress
 */
export function scopeWorldZoom(def, adsProgress) {
  if (!def || !def.scopeOverlay) return 1;
  const back = smoothstep(SCOPE_SWAP, SCOPE_RAISE_BACK, scopeOverlayAmount(def, adsProgress));
  return 1 + (SCOPE_RAISE_ZOOM - 1) * smoothstep(0, 1, adsProgress) * (1 - back);
}
