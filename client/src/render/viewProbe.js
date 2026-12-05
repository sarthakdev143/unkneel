// The first-person layer's own image-based light (CONTRACT 9.4 "First-person layer"). The world's
// lighting sky is right for walls, but a weapon a hand's width from the eye reflects almost nothing
// in it: a dim, nearly even dome with no ground, so a dark receiver shades as one flat silhouette and
// a bevel never catches a line of light. Shooters light the gun in the hands with a rig of its own;
// this is ours, captured into a PMREM like the sky (same size, so the same programs) once per
// setLighting:
//
//   - a sky of the map's own hue (the lighting sky's measured irradiance), brighter at the zenith;
//   - a bright band just above the horizon, which every rounded edge sweeps through: the line of
//     light along a bevel, and the Fresnel rim on a silhouette;
//   - a ground that falls from the horizon's level to a dark floor: undersides read as undersides;
//   - one soft key above the left shoulder, toward which the gun's top faces turn.
//
// The studio is authored in CAMERA space (-Z ahead, +Y up) and turned with the camera every frame
// (lockToCamera: scene.environmentRotation), so the weapon wears the same light whichever way the
// player faces; the sun itself still lights it from the world's direction (the view sun).
// Its sky is levelled to the lighting sky's mean radiance (an even sky of it gives the measured
// irradiance); the band near the horizon and the small key add more to reflections than to light, so the
// arms are lit about as bright as the wall beside them, only with more shape.

import * as THREE from 'three';
import { pmremFor } from './pmrem.js';

/** The studio's shape: multiples of the sky's mean radiance (see viewProbeLevels). */
export const VIEW_PROBE = Object.freeze({
  /** Straight up, and at the horizon (the band above it is added on top). */
  zenith: 1.05,
  horizon: 0.8,
  /** The band just above the horizon. */
  band: 2,
  /** The ground just below the horizon, and straight down. */
  groundNear: 0.5,
  groundFar: 0.15,
  /** The soft key above the left shoulder. */
  key: 3.6,
  /** Share of the sun's own colour in the band, the key and the ground (the rest is the sky's hue): a
   *  touch, so a dusk map warms the gun without turning a black receiver brown. */
  warmth: 0.15,
  /** Saturation kept of the sky's and the sun's hues: a black gun stays black under a blue noon or an orange dusk. */
  saturation: 0.3,
});

/** Camera-space direction of the key (above, ahead and to the left of the eye). */
export const VIEW_KEY_DIR = Object.freeze(new THREE.Vector3(-0.42, 0.74, -0.52).normalize().toArray());

const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const finite = (v, d) => (Number.isFinite(v) ? v : d);

/**
 * Radiance of each part of the studio for one lighting sky, in the lighting sky's own (raw) units,
 * so scene.environmentIntensity scales both alike. Pure.
 * @param {number} irradiance luminance-weighted irradiance of the lighting sky on an upward surface (raw)
 * @param {ArrayLike<number>} irradianceRgb its linear RGB irradiance (the hue; any scale)
 * @param {ArrayLike<number>} sunRgb the sun's linear colour (any scale)
 * @returns {{zenith: number[], horizon: number[], band: number[], groundNear: number[], groundFar: number[], key: number[]}}
 */
export function viewProbeLevels(irradiance, irradianceRgb, sunRgb) {
  // A uniform sky of radiance L gives an upward surface pi * L.
  const mean = Math.max(1e-4, finite(irradiance, 0)) / Math.PI;
  const hue = (rgb) => {
    const c = [finite(rgb?.[0], 1), finite(rgb?.[1], 1), finite(rgb?.[2], 1)].map((v) => Math.max(0, v));
    const l = luminance(c);
    return l > 1e-6 ? c.map((v) => v / l) : [1, 1, 1];
  };
  const P = VIEW_PROBE;
  // Toward grey at the same luminance (a hue has luminance 1, so grey is 1, 1, 1).
  const muted = (c) => c.map((v) => 1 + (v - 1) * P.saturation);
  const sky = muted(hue(irradianceRgb));
  const sun = muted(hue(sunRgb));
  const warm = sky.map((v, i) => v * (1 - P.warmth) + sun[i] * P.warmth);
  const scale = (c, k) => c.map((v) => v * mean * k);
  // The ground is the sky's light thrown back by a sunlit floor: a little warmer than the sky.
  const ground = sky.map((v, i) => v * (1 - 2 * P.warmth) + sun[i] * 2 * P.warmth);
  return {
    zenith: scale(sky, P.zenith),
    horizon: scale(sky, P.horizon),
    band: scale(warm, P.band),
    groundNear: scale(ground, P.groundNear),
    groundFar: scale(ground, P.groundFar),
    key: scale(warm, P.key),
  };
}

/**
 * The scene.environmentRotation that shows the camera-space studio around a camera: three samples
 * the environment along transpose(R(euler)) * direction (WebGLMaterials, r187), so the camera's own
 * rotation turns a world direction back into the camera's frame.
 * @param {THREE.Quaternion} quaternion the camera's world orientation
 * @param {THREE.Euler} out
 */
export function lockToCamera(quaternion, out) {
  return out.setFromQuaternion(quaternion);
}

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const FRAG = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uBand;
uniform vec3 uGroundNear;
uniform vec3 uGroundFar;
uniform vec3 uKey;
uniform vec3 uKeyDir;
varying vec3 vDir;
void main() {
  vec3 d = normalize( vDir );
  float up = d.y;
  vec3 sky = mix( uHorizon, uZenith, smoothstep( 0.0, 0.9, up ) );
  sky += uBand * ( smoothstep( -0.015, 0.03, up ) * ( 1.0 - smoothstep( 0.05, 0.3, up ) ) );
  vec3 ground = mix( uGroundNear, uGroundFar, smoothstep( -0.02, -0.6, up ) );
  vec3 c = mix( ground, sky, smoothstep( -0.025, 0.0, up ) );
  c += uKey * smoothstep( 0.84, 0.95, dot( d, uKeyDir ) );
  gl_FragColor = vec4( c, 1.0 );
}`;

/**
 * The capture: a sphere drawn with the studio shader, rendered into a PMREM on demand.
 * @param {THREE.WebGLRenderer} renderer
 */
export function createViewProbe(renderer) {
  const uniforms = {
    uZenith: { value: new THREE.Vector3() },
    uHorizon: { value: new THREE.Vector3() },
    uBand: { value: new THREE.Vector3() },
    uGroundNear: { value: new THREE.Vector3() },
    uGroundFar: { value: new THREE.Vector3() },
    uKey: { value: new THREE.Vector3() },
    uKeyDir: { value: new THREE.Vector3().fromArray(VIEW_KEY_DIR) },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), material);
  sphere.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(sphere);
  /** @type {THREE.WebGLRenderTarget | null} */
  let target = null;

  return {
    /**
     * Capture the studio for one lighting sky.
     * @param {ReturnType<typeof viewProbeLevels>} levels
     * @returns {THREE.Texture}
     */
    apply(levels) {
      for (const key of ['zenith', 'horizon', 'band', 'groundNear', 'groundFar', 'key']) {
        const name = `u${key[0].toUpperCase()}${key.slice(1)}`;
        uniforms[name].value.fromArray(levels[key]);
      }
      // Same size as the sky's capture: the same generator and programs (pmrem.js).
      const next = pmremFor(renderer).fromScene(scene, 0, 1, 20);
      target?.dispose();
      target = next;
      return next.texture;
    },
    /**
     * Compile the studio's program for a capture (the caller has set a render target), without waiting for its
     * link (coldstart: sky.warmCapture). @returns {Promise<void>}
     */
    compile() {
      return renderer.compileAsync(scene, new THREE.PerspectiveCamera(90, 1, 1, 20));
    },
    /** After a context loss the capture no longer exists on the GPU: drop it without deleting. */
    forget() {
      target = null;
    },
    dispose() {
      target?.dispose();
      target = null;
      sphere.geometry.dispose();
      material.dispose();
    },
  };
}
