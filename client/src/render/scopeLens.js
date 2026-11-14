// The scope lens pass (CONTRACT 9.4). On a scopeOverlay gun the world camera
// stays at the hip FOV; the zoomed picture is a second render of the world
// scene (never the first-person layer) into a square target the size of the
// lens, from the world camera's pose at the lens FOV, composited as a circle
// at the canvas centre onto the scene target before the post chain.
//
// Both masks and the composite are one full-screen triangle at window depth 0:
// - the hole keeps the hip world out of a fully raised lens (no fill spent on
//   what the lens covers);
// - the edge mask keeps the lens world out of the target's corners;
// - the composite leaves depth 0 under the lens, below VIEW_DEPTH_RANGE, so
//   the GTAO passes skip it and the hip scene's occlusion never prints over it.

import * as THREE from 'three';
import { SCOPE_LENS } from '../../../shared/scope.js';
import { createFullscreen, passMaterial } from './fullscreen.js';

const DEG = Math.PI / 180;

/** Lens radius in CSS pixels for a canvas `heightCss` tall: the HUD's own formula. */
export function lensRadius(heightCss) {
  return Math.round(heightCss * SCOPE_LENS);
}

/**
 * Vertical FOV (degrees) of the lens camera. Its square picture fills the lens, 2 x radius
 * across, not the canvas height: tan(phi / 2) = (2 radius / height) tan(scopeFov / 2) keeps
 * scopeFov's focal on screen, so the zoom inside the lens is exact.
 */
export function lensCameraFov(scopeFovDeg, radiusCss, heightCss) {
  return (2 * Math.atan(((2 * radiusCss) / heightCss) * Math.tan((scopeFovDeg * DEG) / 2))) / DEG;
}

/** Side of the square lens target in buffer pixels: the lens diameter, at least 16, at most the GPU limit. */
export function lensTargetSize(radiusCss, pixelRatio, maxSize) {
  return Math.min(maxSize, Math.max(16, Math.round(2 * radiusCss * pixelRatio)));
}

/**
 * The lens armed for the next render: `arm` (engine.setScopeLens) replaces whatever was armed,
 * `take` (engine.render) hands it over once. No lens for an amount that is not a positive number
 * or a FOV that is not finite. Allocates nothing: `take` returns the same object every time.
 */
export function createLensArm() {
  const lens = { amount: 0, fov: 0 };
  let armed = false;
  return {
    arm(amount, fovDeg) {
      armed = Number.isFinite(amount) && amount > 0 && Number.isFinite(fovDeg) && fovDeg > 0 && fovDeg < 180;
      if (!armed) return;
      lens.amount = Math.min(1, amount);
      lens.fov = fovDeg;
    },
    take() {
      if (!armed) return null;
      armed = false;
      return lens;
    },
  };
}

// NDC z = -1 is window depth 0 (the engine's depth range is 0..1 outside the first-person layer).
const LENS_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4( position.xy, -1.0, 1.0 );
}
`;

// uSide -1 keeps the inside of the disc (the hole), +1 the outside (the edge mask).
const MASK_FRAGMENT = /* glsl */ `
uniform vec2 uCentre;
uniform float uRadius;
uniform float uSide;
void main() {
  if ( ( length( gl_FragCoord.xy - uCentre ) - uRadius ) * uSide < 0.0 ) discard;
  gl_FragColor = vec4( 0.0 );
}
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D tLens;
uniform vec2 uCentre;
uniform float uRadius;
uniform float uAmount;
void main() {
  vec2 p = gl_FragCoord.xy - uCentre;
  float cover = clamp( uRadius - length( p ) + 0.5, 0.0, 1.0 );
  if ( cover <= 0.0 ) discard;
  vec4 c = texture2D( tLens, p / ( 2.0 * uRadius ) + 0.5 );
  float a = cover * uAmount;
  gl_FragColor = vec4( c.rgb * a, a );
}
`;

/** A full-screen pass at window depth 0 that always passes and writes depth (GL writes none while the test is off). */
function lensMaterial(fragmentShader, uniforms, opts) {
  const material = passMaterial(fragmentShader, uniforms, opts);
  material.vertexShader = LENS_VERTEX;
  material.depthTest = true;
  material.depthFunc = THREE.AlwaysDepth;
  material.depthWrite = true;
  return material;
}

function maskMaterial(side, name) {
  const material = lensMaterial(MASK_FRAGMENT, { uCentre: { value: new THREE.Vector2() }, uRadius: { value: 0 }, uSide: { value: side } }, { name });
  material.colorWrite = false;
  return material;
}

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {THREE.WebGLRenderTarget} sceneTarget the post chain's scene target: the lens takes its format
 */
export function createScopeLens(renderer, sceneTarget) {
  const fullscreen = createFullscreen(renderer);
  // The scene target's type and colour space (the 8-bit sRGB fallback included), so the world's
  // programs serve this pass as they are and the composite needs no conversion.
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: sceneTarget.texture.type,
    colorSpace: sceneTarget.texture.colorSpace,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  target.texture.name = 'engine-scope-lens';
  const camera = new THREE.PerspectiveCamera(10, 1, 0.05, 800);
  camera.name = 'engine-scope-lens';
  const hole = maskMaterial(-1, 'engine-lens-hole');
  const edge = maskMaterial(1, 'engine-lens-edge');
  const compositeUniforms = { tLens: { value: target.texture }, uCentre: { value: new THREE.Vector2() }, uRadius: { value: 0 }, uAmount: { value: 0 } };
  const composite = lensMaterial(COMPOSITE_FRAGMENT, compositeUniforms, { premultiplied: true, name: 'engine-lens-composite' });
  const drawn = { calls: 0, triangles: 0 };

  return {
    /**
     * Draw the world into the lens target from `worldCamera`'s pose at the lens FOV.
     * @param {THREE.Scene} scene the world (never the first-person layer)
     * @param {THREE.PerspectiveCamera} worldCamera
     * @param {{amount: number, fov: number, radius: number}} lens radius in CSS pixels
     * @param {{heightCss: number, pixelRatio: number, bufferWidth: number, bufferHeight: number}} view
     * @returns {{calls: number, triangles: number}} what the world pass alone cost (reused object)
     */
    render(scene, worldCamera, lens, view) {
      const size = lensTargetSize(lens.radius, view.pixelRatio, renderer.capabilities.maxTextureSize || 8192);
      if (size !== target.width) target.setSize(size, size);
      camera.position.copy(worldCamera.position);
      camera.quaternion.copy(worldCamera.quaternion);
      camera.near = worldCamera.near;
      camera.far = worldCamera.far;
      camera.layers.mask = worldCamera.layers.mask;
      camera.fov = lensCameraFov(lens.fov, lens.radius, view.heightCss);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();

      renderer.setRenderTarget(target);
      renderer.clear(true, true, false);
      // Only the disc is ever sampled; a texel of margin covers the composite's filtered edge.
      edge.uniforms.uCentre.value.set(size / 2, size / 2);
      edge.uniforms.uRadius.value = size / 2 + 1;
      fullscreen.draw(edge, target);

      const info = renderer.info.render;
      const calls = info.calls;
      const triangles = info.triangles;
      renderer.render(scene, camera);
      drawn.calls = info.calls - calls;
      drawn.triangles = info.triangles - triangles;
      return drawn;
    },

    /** Lay the lens over `dest` as a circle at its centre, faded by `lens.amount`. */
    composite(dest, lens, view) {
      compositeUniforms.uCentre.value.set(view.bufferWidth / 2, view.bufferHeight / 2);
      compositeUniforms.uRadius.value = lens.radius * view.pixelRatio;
      compositeUniforms.uAmount.value = lens.amount;
      fullscreen.draw(composite, dest);
    },

    /** Close the inside of the lens (less a pixel for its soft edge) at depth 0 in `dest`, before the world is drawn. */
    hole(dest, lens, view) {
      hole.uniforms.uCentre.value.set(view.bufferWidth / 2, view.bufferHeight / 2);
      hole.uniforms.uRadius.value = lens.radius * view.pixelRatio - 1;
      fullscreen.draw(hole, dest);
    },

    /** Compile the composite and both masks for the scene target, so the first scope-in compiles nothing. */
    precompile() {
      return fullscreen.compile([composite, hole, edge], sceneTarget);
    },

    dispose() {
      target.dispose();
      for (const material of [composite, hole, edge]) material.dispose();
      fullscreen.dispose();
    },
  };
}
