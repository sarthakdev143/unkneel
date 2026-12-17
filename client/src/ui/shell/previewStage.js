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
import { createFrameGate } from './model.js';
import { attachDrag } from './previewDrag.js';
import { ELEVATION, BASE_YAW, addStudioLights, studioEnvironment, placeOnStage, stageFitDistance } from '../../render/studio.js';

// The arsenal card bake (client/dev/arsenal.js) takes the studio helpers from here.
export { addStudioLights, studioEnvironment } from '../../render/studio.js';

/**
 * The base yaw the stage turns an object to: its own `userData.previewYaw` (the soldier's
 * three-quarter turn) when finite, else the studio's quarter turn for a weapon.
 * @param {any} object
 * @returns {number}
 */
export function previewBaseYaw(object) {
  const yaw = object?.userData?.previewYaw;
  return Number.isFinite(yaw) ? yaw : BASE_YAW;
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
  let baseYaw = BASE_YAW;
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
  let dragging = false;
  const drag = attachDrag(host, {
    add(rad) {
      angle += rad;
      gate.invalidate();
    },
    onActive(on) {
      dragging = on;
      host.classList.toggle('is-dragging', on);
    },
    enabled: () => !lost && !!object,
  });

  return {
    /** @param {THREE.Object3D|null} next */
    set(next) {
      if (object) holder.remove(object);
      object = next || null;
      baseYaw = previewBaseYaw(object);
      if (!object) {
        // Leave nothing of the last weapon on the canvas.
        if (!lost) renderer.clear();
        return;
      }
      if (lost) return;
      ensureEnvironment();
      placeOnStage(holder, object, pivot, box, centre, extent);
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
      if (!dragging) angle += spin * dt;
      if (!sized || !observer) {
        resize();
        sized = true;
      }
      if (width < 4 || height < 4) return;
      if (!gate.tick(dt, spin > 0 && !dragging)) return;
      const aspect = width / height;
      const dist = stageFitDistance(extent, aspect, camera.fov);
      camera.aspect = aspect;
      camera.position.set(0, Math.sin(ELEVATION) * dist, Math.cos(ELEVATION) * dist);
      camera.lookAt(0, 0, 0);
      camera.near = Math.max(0.01, dist * 0.05);
      camera.far = dist * 6 + 10;
      camera.updateProjectionMatrix();
      pivot.rotation.y = baseYaw + angle;
      renderer.render(scene, camera);
    },
    dispose() {
      drag.detach();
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
