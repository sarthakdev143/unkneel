// The loadout panel's own stage. The panel paints an opaque key-art plate
// everywhere (and over a match the HUD lies between the main canvas and the
// panel), so a window onto the main canvas would show nothing: the weapon
// turns slowly in this transparent canvas instead, floating on the plate.
// Lighting and framing follow the engine's preview. Loaded lazily: three.js
// stays out of the shell's own chunk. stageHost.js decides when one exists.
//
// It is a second WebGL canvas, drawn while a match may still be rendering
// behind the panel, on hardware as weak as an Intel HD 4000, so it is cheap
// by construction (model.stageQuality): the pixel ratio and multisampling of
// the quality in use, at most STAGE_FPS frames a second and none while
// nothing moves or changes (model.createFrameGate), its size from a
// ResizeObserver (no layout read per frame), and the PMREM studio environment
// built once, when the first weapon arrives, only where no match runs (else a
// fixed fill light). A lost context is reported (onLost) and never drawn into.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createFrameGate } from './model.js';

const ELEVATION = 0.16;
/** Weapons are authored facing -Z: a quarter turn shows the profile, muzzle to the left. */
const BASE_YAW = Math.PI / 2;
const FIT_MARGIN = 1.08;

/**
 * The workbench's studio light (the stage's, and the arsenal card bake's: client/dev/arsenal.js):
 * a warm key from the upper left, a cool rim from behind, a soft front fill; without the studio
 * environment (`room` false) a sky / floor fill too, so the metal is not black (no PMREM pass).
 * @param {THREE.Scene} scene @param {boolean} room
 */
export function addStudioLights(scene, room) {
  // Spots, not directionals, and four of them: materials/shader.js lites a program while
  // NUM_SPOT_LIGHTS < 4 (the low preset's match path), so four spots here compile this
  // stage's programs with the full finish. Decay 0 keeps the directional rig's look.
  for (const [color, intensity, x, y, z] of [
    [0xfff0dc, 4.4, -2.2, 3.2, 3.0],
    [0xc8dcff, 3.6, 2.6, 1.8, -3.2],
    [0xe8ecf2, 0.9, 1.5, -0.6, 2.8],
    [0xffffff, 0.8, 0.4, 3.4, -0.8],
  ]) {
    const spot = new THREE.SpotLight(color, intensity, 0, 0.7, 1, 0);
    spot.position.set(x, y, z);
    scene.add(spot, spot.target);
  }
  if (!room) scene.add(new THREE.HemisphereLight(0xdfe6ee, 0x2a2622, 2.2));
}

/**
 * The PMREM studio environment (RoomEnvironment) the workbench reflects.
 * @param {THREE.WebGLRenderer} renderer @param {number} [size] @returns {THREE.WebGLRenderTarget}
 */
export function studioEnvironment(renderer, size) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const studio = new RoomEnvironment();
  const env = pmrem.fromScene(studio, 0.03, 0.1, 100, { size: Number(size) > 0 ? Number(size) : 128 });
  studio.dispose?.();
  pmrem.dispose();
  return env;
}

/**
 * @param {HTMLElement} host the viewport element; the canvas fills it
 * @param {{pixelRatio?: number, antialias?: boolean, env?: 'room'|'fill', envSize?: number, onLost?: () => void}} [opts]
 *   from model.stageQuality (the defaults are its cheapest)
 */
export function createPreviewStage(host, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'sh-loadout__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  let lost = false;
  const onLost = (e) => {
    // Keep the canvas restorable, never draw into it again; the host drops this stage.
    e.preventDefault();
    lost = true;
    opts.onLost?.();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !!opts.antialias, alpha: true, powerPreference: 'low-power' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Number(opts.pixelRatio) > 0 ? Number(opts.pixelRatio) : 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.02, 60);
  const pivot = new THREE.Group();
  const holder = new THREE.Group();
  pivot.add(holder);
  scene.add(pivot);
  const room = opts.env === 'room';
  addStudioLights(scene, room);
  /** The PMREM studio, built once, when the first weapon arrives (its programs compile with it). */
  let env = null;
  function ensureEnvironment() {
    if (!room || env) return;
    env = studioEnvironment(renderer, opts.envSize);
    scene.environment = env.texture;
  }

  const gate = createFrameGate();
  const box = new THREE.Box3();
  const centre = new THREE.Vector3();
  const extent = new THREE.Vector3();
  let object = null;
  /** The object whose programs are ready: until then the canvas keeps its last frame. */
  let ready = null;
  let angle = 0;
  let width = 0;
  let height = 0;
  /** The host's size is read again only when it changed (ResizeObserver), not every frame. */
  let sized = false;
  const observer =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          sized = false;
          gate.invalidate();
        })
      : null;
  observer?.observe(host);

  function resize() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (w === width && h === height) return;
    width = w;
    height = h;
    renderer.setSize(Math.max(1, w), Math.max(1, h), false);
    gate.invalidate();
  }

  host.prepend(canvas);

  return {
    /** @param {THREE.Object3D|null} next */
    set(next) {
      if (object) holder.remove(object);
      object = next || null;
      if (!object) {
        // Leave nothing of the last weapon on the canvas.
        if (!lost) renderer.clear();
        return;
      }
      if (lost) return;
      ensureEnvironment();
      holder.position.set(0, 0, 0);
      holder.add(object);
      pivot.rotation.set(0, 0, 0);
      pivot.updateMatrixWorld(true);
      box.setFromObject(object);
      if (box.isEmpty()) box.set(new THREE.Vector3(-0.1, -0.1, -0.1), new THREE.Vector3(0.1, 0.1, 0.1));
      box.getCenter(centre);
      box.getSize(extent);
      // Turn about the object's centre, not its authored origin.
      holder.position.copy(centre).multiplyScalar(-1);
      angle = 0;
      // Compile its programs off the frame (a camo's, a weapon not shown yet): this canvas shares the
      // game's thread, and over a match a synchronous link would stall the game. Until they are
      // ready the canvas keeps its last frame.
      const shown = object;
      ready = null;
      const done = () => {
        if (object !== shown) return;
        ready = shown;
        gate.invalidate();
      };
      try {
        renderer.compileAsync(holder, camera, scene).then(done, done);
      } catch {
        done();
      }
    },
    /** @param {number} dt seconds @param {number} spin rad/s */
    render(dt, spin) {
      if (lost || !object || ready !== object || !canvas.isConnected) return;
      angle += spin * dt;
      if (!sized || !observer) {
        resize();
        sized = true;
      }
      if (width < 4 || height < 4) return;
      if (!gate.tick(dt, spin > 0)) return;
      const aspect = width / height;
      const tanV = Math.tan((camera.fov * Math.PI) / 360);
      const sweep = Math.hypot(extent.x, extent.z) / 2;
      const dist = Math.max(extent.y / 2 / tanV, sweep / (tanV * aspect)) * FIT_MARGIN + sweep * 0.35;
      camera.aspect = aspect;
      camera.position.set(0, Math.sin(ELEVATION) * dist, Math.cos(ELEVATION) * dist);
      camera.lookAt(0, 0, 0);
      camera.near = Math.max(0.01, dist * 0.05);
      camera.far = dist * 6 + 10;
      camera.updateProjectionMatrix();
      pivot.rotation.y = BASE_YAW + angle;
      renderer.render(scene, camera);
    },
    dispose() {
      if (object) holder.remove(object);
      object = null;
      observer?.disconnect();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.remove();
      env?.dispose();
      renderer.dispose();
      // Hand the WebGL context back now instead of waiting for garbage collection.
      if (!lost) renderer.forceContextLoss();
    },
  };
}
