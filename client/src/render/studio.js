// The shared studio stage of both preview stages (CONTRACT 9.4; Tier 5.2 merge): the engine's
// scissored blit (render/previewStage.js), the loadout panel's own canvas
// (ui/shell/previewStage.js) and the arsenal card bake (client/dev/arsenal.js) all light,
// frame and turn their object the same way, so the rig lives here once: four decay-0 spots
// (NUM_SPOT_LIGHTS >= 4 keeps the preview's programs at the full finish, never BL_LITE), the
// PMREM RoomEnvironment, the centre-of-box placement and the fit distance.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const ELEVATION = 0.16;
/** Weapons are authored facing -Z: a quarter turn shows the profile, barrel to the left. */
export const BASE_YAW = Math.PI / 2;
export const FIT_MARGIN = 1.08;

/**
 * The studio light: a warm key from the upper left, a cool rim from behind, a soft front fill
 * and a top light. Spots, not directionals, and four of them: materials/shader.js lites a
 * program while NUM_SPOT_LIGHTS < 4 (the low preset's match path), and three derives that
 * count from the scene drawn, so four spots here compile the preview's programs with the full
 * finish (triplanar normals, edge wear, cavity dirt) without touching the match path. Decay 0
 * and a wide penumbra keep the old directional rig's look. Without the studio environment
 * (`room` false) a sky/floor fill too, so the metal is not black (no PMREM pass).
 * @param {THREE.Scene} scene @param {boolean} room
 * @returns {THREE.SpotLight[]} the spots (for disposal)
 */
export function addStudioLights(scene, room) {
  const spots = [];
  for (const [color, intensity, x, y, z] of [
    [0xfff0dc, 4.4, -2.2, 3.2, 3.0],
    [0xc8dcff, 3.6, 2.6, 1.8, -3.2],
    [0xe8ecf2, 0.9, 1.5, -0.6, 2.8],
    [0xffffff, 0.8, 0.4, 3.4, -0.8],
  ]) {
    const spot = new THREE.SpotLight(color, intensity, 0, 0.7, 1, 0);
    spot.position.set(x, y, z);
    scene.add(spot, spot.target);
    spots.push(spot);
  }
  if (!room) scene.add(new THREE.HemisphereLight(0xdfe6ee, 0x2a2622, 2.2));
  return spots;
}

/**
 * The PMREM studio environment (RoomEnvironment) the workbench reflects. With a `size` the
 * render target is that size; without, three's own default (the engine preview's pass).
 * @param {THREE.WebGLRenderer} renderer @param {number} [size] @returns {THREE.WebGLRenderTarget}
 */
export function studioEnvironment(renderer, size) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const studio = new RoomEnvironment();
  const env = Number(size) > 0 ? pmrem.fromScene(studio, 0.03, 0.1, 100, { size: Number(size) }) : pmrem.fromScene(studio, 0.03);
  studio.dispose?.();
  pmrem.dispose();
  return env;
}

/**
 * Put `object` on the stage turning about its centre: added to `holder`, its bounds measured
 * into the caller's scratch box/centre/extent, and the holder shifted so the centre sits on
 * the pivot origin. Both stages' set() did exactly this.
 * @param {THREE.Group} holder @param {THREE.Object3D} object @param {THREE.Group} pivot
 * @param {THREE.Box3} box @param {THREE.Vector3} centre @param {THREE.Vector3} extent
 */
export function placeOnStage(holder, object, pivot, box, centre, extent) {
  holder.add(object);
  holder.position.set(0, 0, 0);
  pivot.rotation.set(0, 0, 0);
  pivot.updateMatrixWorld(true);
  box.setFromObject(object);
  if (box.isEmpty()) box.set(new THREE.Vector3(-0.1, -0.1, -0.1), new THREE.Vector3(0.1, 0.1, 0.1));
  box.getCenter(centre);
  box.getSize(extent);
  // Spin about the object's centre, not its authored origin.
  holder.position.copy(centre).multiplyScalar(-1);
}

/**
 * The camera distance that fits the placed object: tall enough for its height, wide enough
 * for its widest turn, at the stage's `fov` (degrees, vertical).
 * @param {THREE.Vector3} extent @param {number} aspect @param {number} fov
 * @returns {number}
 */
export function stageFitDistance(extent, aspect, fov) {
  const tanV = Math.tan((fov * Math.PI) / 360);
  const sweep = Math.hypot(extent.x, extent.z) / 2;
  return Math.max(extent.y / 2 / tanV, sweep / (tanV * aspect)) * FIT_MARGIN + sweep * 0.35;
}
