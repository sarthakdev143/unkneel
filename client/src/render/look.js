// Exposure and grade: what the final pass needs from a LightingPreset, plus
// the eye adaptation that opens the exposure up indoors.

import * as THREE from 'three';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Photographic calibration of the final exposure. LightingPreset.exposure 1.0
 * with the sun at 4.2 puts an 18% grey card that faces the sun at sRGB 165
 * under plain ACES: a stop too hot for a scene whose brightest surfaces are
 * sunlit concrete and plaster. This factor lands that card on mid-grey (about
 * sRGB 135) and a white wall in full sun near 215, bright but not clipped.
 */
export const EXPOSURE_CALIBRATION = 0.66;
/**
 * The eye opens up indoors: exposure rises by up to this factor as the sky
 * visibility at the camera falls to 0, so a roofed room is dark but readable
 * and the street outside its door burns out a little, as it would on film.
 */
const ADAPT_MAX = 1.6;
const ADAPT_OPEN_SECONDS = 1.1;
const ADAPT_CLOSE_SECONDS = 0.45;

const DEFAULT_GRADE = Object.freeze({ temperature: 0, tint: 0, contrast: 1.05, saturation: 1, splitTone: 0.25, vignette: 0.3 });
/**
 * The house split tone (graphics audit next tier): the pair a preset's `splitShadow` /
 * `splitLight` replace outright, and what a bare `splitTone` scalar scales. Cool shade over
 * warm light, in display-space offsets; the final pass bands them by the pixel's luma.
 */
export const SPLIT_SHADOW = Object.freeze([-0.03, 0.004, 0.034]);
export const SPLIT_LIGHT = Object.freeze([0.034, 0.008, -0.036]);

/**
 * Sun glare (firstmin-2: no preset below medium had any light round the sun): a soft halo the final pass
 * adds round the sun's place on screen, in scene light, on bright pixels only (the sky by the sun, a lit wall;
 * a dark wall in front of it stays dark). Its strength in display terms; it fades out over GLARE_EDGE of the
 * frame past the edge, and is off with the sun behind the camera. Under a roof it goes (the baked sky
 * visibility at the camera, GLARE_SKY: the sun is behind the roof, and the eye has opened up there, so a gate
 * on brightness alone would light the wall you face). No texture tap: arithmetic on every preset.
 */
export const SUN_GLARE = 0.5;
const GLARE_EDGE = 0.3;
/** Sky visibility at the camera below which there is no glare, and above which it is whole. */
const GLARE_SKY = Object.freeze([0.25, 0.7]);
const _toSun = new THREE.Vector3();

/**
 * The sun on screen for the final pass: out = (u, v, strength, aspect), u and v the frame's own 0..1
 * (v up), strength SUN_GLARE in the frame, fading past it, 0 behind the camera.
 * @param {THREE.Vector4} out @param {THREE.PerspectiveCamera} camera @param {THREE.Vector3} dir toward the sun
 */
export function placeSun(out, camera, dir, strength = SUN_GLARE) {
  const v = _toSun.copy(dir).transformDirection(camera.matrixWorldInverse);
  out.w = camera.aspect || 1;
  if (v.z > -1e-4) {
    out.set(0.5, 0.5, 0, out.w);
    return out;
  }
  // A point 1 m along it, projected: inside the near and far planes whatever they are.
  v.applyMatrix4(camera.projectionMatrix);
  const u = 0.5 + 0.5 * v.x;
  const t = 0.5 + 0.5 * v.y;
  const past = Math.max(Math.abs(u - 0.5) - 0.5, Math.abs(t - 0.5) - 0.5, 0);
  const k = Math.min(1, past / GLARE_EDGE);
  out.set(u, t, strength * (1 - k * k * (3 - 2 * k)), out.w);
  return out;
}

export function createLook() {
  /** Read by post.render every frame. */
  const values = { exposure: EXPOSURE_CALIBRATION, balance: new THREE.Vector3(1, 1, 1), contrast: 1.05, saturation: 1, splitTone: 0.25, splitShadow: new THREE.Vector3(...SPLIT_SHADOW).multiplyScalar(0.25), splitLight: new THREE.Vector3(...SPLIT_LIGHT).multiplyScalar(0.25), glare: SUN_GLARE, vignette: 0.3, sun: new THREE.Vector4(0.5, 0.5, 0, 1), sunTint: new THREE.Vector3(1, 1, 1) };
  let base = EXPOSURE_CALIBRATION;
  let adaptation = 1;
  /** The glare's share from the sky the camera sees (1 until update says otherwise). */
  let open = 1;

  return {
    values,
    get adaptation() {
      return adaptation;
    },

    /** @param {import('../../../shared/types.js').LightingPreset} preset */
    setPreset(preset) {
      base = Math.max(0.01, Number(preset.exposure) || 1) * EXPOSURE_CALIBRATION;
      const g = { ...DEFAULT_GRADE, ...(preset.grade || {}) };
      const temperature = clamp(Number(g.temperature) || 0, -1, 1);
      const tint = clamp(Number(g.tint) || 0, -1, 1);
      // White balance as linear gains (warm = more red, less blue; tint + = magenta),
      // normalised so it never changes brightness.
      const b = values.balance.set(1 + 0.1 * temperature + 0.03 * tint, 1 - 0.07 * tint, 1 - 0.1 * temperature + 0.03 * tint);
      b.multiplyScalar(1 / (0.2126 * b.x + 0.7152 * b.y + 0.0722 * b.z));
      values.contrast = clamp(Number(g.contrast) || 1, 0.8, 1.35);
      values.saturation = clamp(Number.isFinite(Number(g.saturation)) ? Number(g.saturation) : 1, 0, 1.6);
      values.splitTone = clamp(Number(g.splitTone) || 0, 0, 1);
      // The split-tone pair: a preset's own vectors win; otherwise the house pair at its strength.
      const pair = (v, house) => (Array.isArray(v) && v.length >= 3 ? [clamp(Number(v[0]) || 0, -0.09, 0.09), clamp(Number(v[1]) || 0, -0.09, 0.09), clamp(Number(v[2]) || 0, -0.09, 0.09)] : house.map((c) => c * values.splitTone));
      values.splitShadow.set(...pair(g.splitShadow, SPLIT_SHADOW));
      values.splitLight.set(...pair(g.splitLight, SPLIT_LIGHT));
      // Per-map sun glare (grade.sunGlare); absent: the house strength.
      values.glare = clamp(Number.isFinite(Number(g.sunGlare)) ? Number(g.sunGlare) : SUN_GLARE, 0, 0.85);
      values.vignette = clamp(Number(g.vignette) || 0, 0, 1);
      values.exposure = base * adaptation;
      // The glare takes the sun's colour, its brightest channel at 1.
      const sun = new THREE.Color(Number.isFinite(preset.sunColor) ? preset.sunColor : 0xffffff);
      const top = Math.max(sun.r, sun.g, sun.b, 1e-6);
      values.sunTint.set(sun.r / top, sun.g / top, sun.b / top);
    },

    /** The sun's place on screen this frame (placeSun), for the final pass. @param {THREE.PerspectiveCamera} camera @param {THREE.Vector3} dir */
    placeSun(camera, dir) {
      placeSun(values.sun, camera, dir, values.glare);
      values.sun.z *= open;
    },

    /**
     * @param {number} dt seconds
     * @param {number} visibility baked sky visibility at the camera, 0 (deep interior) .. 1 (open sky)
     */
    update(dt, visibility) {
      const closed = 1 - clamp(visibility, 0, 1);
      const sky = clamp((clamp(visibility, 0, 1) - GLARE_SKY[0]) / (GLARE_SKY[1] - GLARE_SKY[0]), 0, 1);
      open = sky * sky * (3 - 2 * sky);
      const target = 1 + (ADAPT_MAX - 1) * closed * closed * (3 - 2 * closed);
      // Eyes take longer to open up in the dark than to stop down in the light.
      const seconds = target > adaptation ? ADAPT_OPEN_SECONDS : ADAPT_CLOSE_SECONDS;
      adaptation += (target - adaptation) * (1 - Math.exp(-dt / seconds));
      values.exposure = base * adaptation;
    },
  };
}
