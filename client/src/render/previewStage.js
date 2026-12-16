// engine.setPreview (CONTRACT 9.4): one object on a neutral studio stage, drawn
// into the screen rectangle of a DOM element (a transparent hole in a shell
// panel). The object renders into its own 4x multisampled HDR target and is
// then tone-mapped into the scissored rectangle of the main canvas, so the
// loadout weapon has clean edges whatever the game's anti-aliasing is.

import * as THREE from 'three';
import { passMaterial } from './fullscreen.js';
import { PREVIEW_FRAGMENT } from './postShaders.js';
import { ELEVATION, BASE_YAW, addStudioLights, studioEnvironment, placeOnStage, stageFitDistance } from './studio.js';

const MAX_EDGE = 2048;

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {{draw(material: THREE.Material, target: THREE.WebGLRenderTarget|null): void}} fullscreen
 */
export function createPreviewStage(renderer, fullscreen) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.02, 60);
  const pivot = new THREE.Group();
  const holder = new THREE.Group();
  pivot.add(holder);
  scene.add(pivot);

  // Studio light (studio.js): four spots, so the preview's programs compile at the full finish.
  const spots = addStudioLights(scene, true);
  scene.environmentIntensity = 1.0;

  let target = null;
  let envTarget = null;
  const uniforms = { tPreview: { value: null }, uTime: { value: 0 } };
  const blit = passMaterial(PREVIEW_FRAGMENT, uniforms, { premultiplied: true, name: 'engine-preview-blit' });

  /** @type {{object: THREE.Object3D, element: Element, spin: number, distance: number|null, fov: number}|null} */
  let active = null;
  let angle = 0;
  const box = new THREE.Box3();
  const centre = new THREE.Vector3();
  const extent = new THREE.Vector3();
  const clearColor = new THREE.Color();

  function ensureEnvironment() {
    if (envTarget) return;
    envTarget = studioEnvironment(renderer);
    scene.environment = envTarget.texture;
  }

  function clearObject() {
    if (active && active.object.parent === holder) holder.remove(active.object);
    active = null;
  }

  return {
    /** @param {{object: THREE.Object3D, element: Element, spin?: number, distance?: number, fov?: number}|null} opts */
    set(opts) {
      clearObject();
      if (!opts || !opts.object || !opts.element) return;
      const object = opts.object;
      placeOnStage(holder, object, pivot, box, centre, extent);
      active = {
        object,
        element: opts.element,
        spin: Number.isFinite(opts.spin) ? opts.spin : 0.5,
        distance: Number.isFinite(opts.distance) && opts.distance > 0 ? opts.distance : null,
        fov: Number.isFinite(opts.fov) && opts.fov > 1 ? opts.fov : 30,
      };
      angle = 0;
    },

    get active() {
      return active !== null;
    },

    update(dt) {
      if (active) angle += active.spin * dt;
    },

    /**
     * @param {HTMLCanvasElement} canvas the main canvas
     * @param {number} cssWidth canvas size in CSS px (the renderer's logical size)
     * @param {number} cssHeight
     * @param {number} pixelRatio
     * @param {number} time
     */
    render(canvas, cssWidth, cssHeight, pixelRatio, time) {
      if (!active) return;
      const element = active.element;
      if (!element.isConnected) return;
      const rect = element.getBoundingClientRect();
      const frame = canvas.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4 || frame.width < 1 || frame.height < 1) return;
      // CSS px of the page -> logical px of the renderer (they differ only if the canvas is CSS-scaled).
      const sx = cssWidth / frame.width;
      const sy = cssHeight / frame.height;
      const x0 = Math.max(0, (rect.left - frame.left) * sx);
      const x1 = Math.min(cssWidth, (rect.right - frame.left) * sx);
      const y0 = Math.max(0, (frame.bottom - rect.bottom) * sy);
      const y1 = Math.min(cssHeight, (frame.bottom - rect.top) * sy);
      const w = x1 - x0;
      const h = y1 - y0;
      if (w < 4 || h < 4) return;

      ensureEnvironment();
      const pw = Math.min(MAX_EDGE, Math.max(8, Math.round(w * pixelRatio)));
      const ph = Math.min(MAX_EDGE, Math.max(8, Math.round(h * pixelRatio)));
      if (!target) {
        target = new THREE.WebGLRenderTarget(pw, ph, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true, stencilBuffer: false, generateMipmaps: false });
        target.texture.name = 'engine-preview';
      } else if (target.width !== pw || target.height !== ph) {
        target.setSize(pw, ph);
      }

      // Fit: tall enough for the object's height, wide enough for its widest turn.
      const aspect = w / h;
      camera.fov = active.fov;
      camera.aspect = aspect;
      const dist = active.distance ?? stageFitDistance(extent, aspect, active.fov);
      camera.position.set(0, Math.sin(ELEVATION) * dist, Math.cos(ELEVATION) * dist);
      camera.lookAt(0, 0, 0);
      camera.near = Math.max(0.01, dist * 0.05);
      camera.far = dist * 6 + 10;
      camera.updateProjectionMatrix();
      pivot.rotation.y = BASE_YAW + angle;

      renderer.getClearColor(clearColor);
      const clearAlpha = renderer.getClearAlpha();
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
      renderer.setClearColor(clearColor, clearAlpha);

      uniforms.tPreview.value = target.texture;
      uniforms.uTime.value = time;
      renderer.setRenderTarget(null);
      renderer.setViewport(x0, y0, w, h);
      renderer.setScissor(x0, y0, w, h);
      renderer.setScissorTest(true);
      fullscreen.draw(blit, null);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, cssWidth, cssHeight);
    },

    /** GPU-only content (the studio environment) is gone after a context loss. */
    onContextRestored() {
      envTarget = null;
      target = null;
      scene.environment = null;
    },

    dispose() {
      clearObject();
      target?.dispose();
      envTarget?.dispose();
      blit.dispose();
      for (const spot of spots) spot.dispose();
    },
  };
}
