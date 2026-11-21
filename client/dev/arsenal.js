// Dev tool: /dev/arsenal.html bakes the Arsenal Board's pictures (CONTRACT 9.12; driven by
// tools/bake-arsenal.mjs, which writes them to client/public/art/arsenal/):
// - a side view of each weapon, as the loadout's stage lights it (previewStage.js addStudioLights and
//   the PMREM studio), in its stock finish, on a transparent ground. Each is drawn halfway (in scale)
//   between the size that fills its picture and its group's common scale (the six primaries, the two
//   sidearms): a short gun is still big enough to read on a card, and a long rifle is still drawn
//   longer than a submachine gun, so "the long one is the sniper" reads at a glance;
// - the same of the gear: the flashbang and the smoke grenade (the tacticals), the frag and the knife;
// - a swatch of each finish (camo): a small flat plate in the weapon finish shader with that camo, under
//   the same light, tilted so the key light runs across it (a metal finish shows its sheen).
// Rendered at SS x the output size with multisampling, then halved twice in a 2D canvas, and encoded
// as WebP by the browser (canvas.toBlob): nothing to install.

import * as THREE from 'three';
import { createEventBus } from '../../shared/events.js';
import { PRIMARY_IDS, SECONDARY_IDS } from '../../shared/weapons.js';
import { UNLOCKS, camoSpec } from '../../shared/progression.js';
import { createMaterials } from '../src/materials/index.js';
import { createWeaponModels } from '../src/models/weapons/index.js';
import { addStudioLights, studioEnvironment } from '../src/ui/shell/previewStage.js';

/** Output sizes (px): about twice a card's picture at 1366 x 768 (a sidearm's card is squarer). */
export const SIZES = Object.freeze({ weapon: [480, 176], sidearm: [288, 192], grenade: [144, 192], knife: [288, 112], finish: [112, 112] });
/** The gear: the two tacticals, and the frag and the knife everyone carries (each fills its own picture). */
const GEAR = Object.freeze(['flash', 'smoke', 'frag', 'knife']);
const SS = 4;
const MARGIN = 0.04;
/** The view: the profile, muzzle to the right, turned a little toward the camera and seen a little from above. */
const YAW = -Math.PI / 2 + 0.16;
const PITCH = 0.12;
const FINISH_TILT = -0.42;
const FINISH_PLATE = 0.15;
/**
 * The plate faces the key light more squarely than a gun's side does: a painted finish is drawn darker
 * so it keeps its palette's own colours; a metal one (a premium finish) brighter, for its sheen.
 */
const FINISH_EXPOSURE = { paint: 0.46, metal: 1.1 };
/** A card sits on a dark tile at 60% strength: the stock finish (dark polymer and parkerised steel) is drawn a little brighter than on the stage. */
const WEAPON_EXPOSURE = 1.35;
const FINISHES = UNLOCKS.filter((u) => u.kind === 'camo').map((u) => u.id);

const out = document.getElementById('out');
const shots = document.getElementById('shots');
const state = { ready: false, error: null, weapons: [...PRIMARY_IDS, ...SECONDARY_IDS], gear: GEAR, finishes: FINISHES, sizes: SIZES };
window.__arsenal = state;
const log = (line) => (out.textContent += `\n${line}`);

const QUALITY = { preset: 'ultra', params: { textureSize: 1024, anisotropy: 16 } };
const events = createEventBus();
const canvas = document.createElement('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(1);
const ctx = { events, engine: { getQuality: () => QUALITY, getMaxAnisotropy: () => renderer.capabilities.getMaxAnisotropy(), renderer }, debug: null, params: {} };

const scene = new THREE.Scene();
addStudioLights(scene, true);
const env = studioEnvironment(renderer, 256);
scene.environment = env.texture;
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 50);
const pivot = new THREE.Group();
scene.add(pivot);

/** The object posed for its picture: muzzle right, turned and tilted; its box in that pose. */
function pose(object, pitch = PITCH, yaw = YAW) {
  pivot.clear();
  const holder = new THREE.Group();
  holder.add(object);
  pivot.add(holder);
  pivot.position.set(0, 0, 0);
  pivot.rotation.set(pitch, yaw, 0, 'XYZ');
  pivot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  const centre = box.getCenter(new THREE.Vector3());
  // Centre the box on the origin, in world space (the holder sits under the turned pivot).
  pivot.position.set(-centre.x, -centre.y, -centre.z);
  pivot.updateMatrixWorld(true);
  box.setFromObject(object);
  return box.getSize(new THREE.Vector3());
}

/** Draws the scene through an orthographic camera `viewW` x `viewH` metres wide into a w x h picture. */
async function shoot(w, h, viewW, viewH) {
  renderer.setSize(w * SS, h * SS, false);
  camera.left = -viewW / 2;
  camera.right = viewW / 2;
  camera.top = viewH / 2;
  camera.bottom = -viewH / 2;
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  await renderer.compileAsync(scene, camera);
  renderer.render(scene, camera);
  // Halve until the output size: each step a clean 2 x 2 average.
  let src = renderer.domElement;
  let cw = w * SS;
  let ch = h * SS;
  while (cw > w) {
    const step = document.createElement('canvas');
    step.width = cw / 2;
    step.height = ch / 2;
    const g = step.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, step.width, step.height);
    src = step;
    cw /= 2;
    ch /= 2;
  }
  return src;
}

/** WebP bytes of a canvas, as base64 (the tool writes them to disk), and a thumbnail on the page. */
async function encode(picture, quality, label) {
  const blob = await new Promise((resolve) => picture.toBlob(resolve, 'image/webp', quality));
  const img = document.createElement('img');
  img.src = URL.createObjectURL(blob);
  img.title = label;
  shots.append(img);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(bin), bytes: bytes.length };
}

let models = null;
let materials = null;
/** The metres per output pixel of each group: the largest of the group fills its picture. */
const fit = (size, w, h) => Math.max(size.x / (w * (1 - 2 * MARGIN)), size.y / (h * (1 - 2 * MARGIN)));
const groupScale = new Map();

function weaponGroup(id) {
  return PRIMARY_IDS.includes(id) ? PRIMARY_IDS : SECONDARY_IDS;
}

const sizeOf = (group) => (group === PRIMARY_IDS ? SIZES.weapon : SIZES.sidearm);

function scaleOf(group) {
  const key = group.join();
  if (groupScale.has(key)) return groupScale.get(key);
  const [w, h] = sizeOf(group);
  let mpp = 0;
  for (const id of group) {
    const size = pose(models.buildWeaponModel(id, { lod: 0 }));
    mpp = Math.max(mpp, fit(size, w, h));
  }
  pivot.clear();
  groupScale.set(key, mpp);
  return mpp;
}

/** @param {string} id a weapon id */
async function bakeWeapon(id, quality = 0.9) {
  const [w, h] = sizeOf(weaponGroup(id));
  const group = scaleOf(weaponGroup(id));
  const own = fit(pose(models.buildWeaponModel(id, { lod: 0 })), w, h);
  // The geometric mean of the two: never larger than its own fit, never smaller than the group's.
  const mpp = Math.sqrt(group * own);
  renderer.toneMappingExposure = WEAPON_EXPOSURE;
  const picture = await shoot(w, h, w * mpp, h * mpp);
  renderer.toneMappingExposure = 1;
  pivot.clear();
  return encode(picture, quality, id);
}

/** A grenade is seen a little more from above and turned a little more (its lever and pin read); the knife as a gun. @param {string} id */
async function bakeGear(id, quality = 0.9) {
  const knife = id === 'knife';
  const [w, h] = knife ? SIZES.knife : SIZES.grenade;
  const size = pose(models.buildEquipmentModel(id, { lod: 0 }), knife ? PITCH : 0.32, knife ? YAW : YAW + 0.5);
  const mpp = fit(size, w, h);
  renderer.toneMappingExposure = WEAPON_EXPOSURE;
  const picture = await shoot(w, h, w * mpp, h * mpp);
  renderer.toneMappingExposure = 1;
  pivot.clear();
  return encode(picture, quality, id);
}

/** @param {string} id a camo id ('stock': the plain gunmetal) */
async function bakeFinish(id, quality = 0.9) {
  const [w, h] = SIZES.finish;
  const material = id === 'stock' ? materials.getFinish('gunmetal') : materials.getFinish('polymer', { camo: id });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(FINISH_PLATE, FINISH_PLATE, 1, 1), material);
  pivot.clear();
  pivot.position.set(0, 0, 0);
  pivot.rotation.set(FINISH_TILT, 0.3, 0, 'XYZ');
  pivot.add(plate);
  pivot.updateMatrixWorld(true);
  // The plate fills the square: a little smaller than its tilted face.
  const view = FINISH_PLATE * 0.62;
  renderer.toneMappingExposure = camoSpec(id)?.pattern === 'metal' ? FINISH_EXPOSURE.metal : FINISH_EXPOSURE.paint;
  const picture = await shoot(w, h, view, view);
  renderer.toneMappingExposure = 1;
  pivot.clear();
  plate.geometry.dispose();
  return encode(picture, quality, id);
}

state.bake = async (kind, id, quality) => (kind === 'finish' ? bakeFinish(id, quality) : kind === 'gear' ? bakeGear(id, quality) : bakeWeapon(id, quality));

try {
  materials = createMaterials();
  await materials.init(ctx);
  ctx.materials = materials;
  models = createWeaponModels({ prewarm: false });
  await models.init(ctx);
  state.ready = true;
  log('ready');
} catch (err) {
  state.error = String((err && err.stack) || err);
  log(state.error);
}
