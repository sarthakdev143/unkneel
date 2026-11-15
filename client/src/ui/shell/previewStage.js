// The loadout panel's own stage, used where ctx.engine.setPreview cannot be:
// over a match (the HUD lies between the main canvas and the panel), when the
// engine failed to start, and in the asset viewer, whose stage has no
// preview. One object turning slowly on a small studio stage in its own
// canvas; lighting and framing follow the engine's preview so the two are
// interchangeable. Loaded lazily: three.js stays out of the shell's own chunk.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const ELEVATION = 0.16;
/** Weapons are authored facing -Z: a quarter turn shows the profile, muzzle to the left. */
const BASE_YAW = Math.PI / 2;
const FIT_MARGIN = 1.08;

/** @param {HTMLElement} host the viewport element; the canvas fills it */
export function createPreviewStage(host) {
  const canvas = document.createElement('canvas');
  canvas.className = 'sh-loadout__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.02, 60);
  const pivot = new THREE.Group();
  const holder = new THREE.Group();
  pivot.add(holder);
  scene.add(pivot);
  // Three-point studio light: warm key from the upper left, cool rim from behind, soft front fill.
  const key = new THREE.DirectionalLight(0xfff0dc, 4.4);
  key.position.set(-2.2, 3.2, 3.0);
  const rim = new THREE.DirectionalLight(0xc8dcff, 3.6);
  rim.position.set(2.6, 1.8, -3.2);
  const fill = new THREE.DirectionalLight(0xe8ecf2, 0.9);
  fill.position.set(1.5, -0.6, 2.8);
  scene.add(key, rim, fill);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.03);
  room.dispose?.();
  pmrem.dispose();
  scene.environment = env.texture;

  const box = new THREE.Box3();
  const centre = new THREE.Vector3();
  const extent = new THREE.Vector3();
  let object = null;
  /** The object whose programs are ready: until then the canvas keeps its last frame. */
  let ready = null;
  let angle = 0;
  let width = 0;
  let height = 0;

  function resize() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (w === width && h === height) return;
    width = w;
    height = h;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(Math.max(1, w), Math.max(1, h), false);
  }

  host.prepend(canvas);

  return {
    /** @param {THREE.Object3D|null} next */
    set(next) {
      if (object) holder.remove(object);
      object = next || null;
      if (!object) {
        // Leave nothing of the last weapon on the canvas.
        renderer.clear();
        return;
      }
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
        if (object === shown) ready = shown;
      };
      try {
        renderer.compileAsync(holder, camera, scene).then(done, done);
      } catch {
        done();
      }
    },
    /** @param {number} dt seconds @param {number} spin rad/s */
    render(dt, spin) {
      if (!object || ready !== object || !canvas.isConnected) return;
      resize();
      if (width < 4 || height < 4) return;
      angle += spin * dt;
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
      canvas.remove();
      env.dispose();
      renderer.dispose();
      // Hand the WebGL context back now instead of waiting for garbage collection.
      renderer.forceContextLoss();
    },
  };
}
