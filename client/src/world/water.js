// Water for maps that declare a water plane (MapDef.water). A physically lit
// surface: a standard material (so it takes the engine's sun, shadows, image-
// based sky reflection with Fresnel, and fog like everything else) whose
// normal is animated per pixel from a few travelling wave trains plus fine
// ripples. Fine detail is faded with distance and traded for roughness, which
// is what turns a low sun into a long glitter path instead of aliasing sparkle,
// and lets the far water settle into the horizon haze.

import * as THREE from 'three';
import { hashInts } from './util.js';

const RIPPLE_SIZE = 128;

/**
 * Tileable two-channel gradient noise for the fine ripples (RG = slope x, z).
 * A generator (it yields after every octave and every band of rows, so a
 * time-sliced map build can spread the painting); its return value is the texture.
 * @returns {Generator<void, THREE.DataTexture, void>}
 */
function* rippleTextureSteps() {
  const N = RIPPLE_SIZE;
  const height = new Float32Array(N * N);
  // A few octaves of lattice noise, wrapped.
  for (let octave = 0; octave < 4; octave++) {
    yield;
    const cells = 8 << octave;
    const amp = 1 / (1 << octave);
    const lattice = new Float32Array(cells * cells);
    for (let i = 0; i < lattice.length; i++) lattice[i] = hashInts(i, 977 + octave) / 4294967296;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const fx = (x / N) * cells;
        const fy = (y / N) * cells;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;
        const sx = tx * tx * (3 - 2 * tx);
        const sy = ty * ty * (3 - 2 * ty);
        const a = lattice[(y0 % cells) * cells + (x0 % cells)];
        const b = lattice[(y0 % cells) * cells + ((x0 + 1) % cells)];
        const c = lattice[((y0 + 1) % cells) * cells + (x0 % cells)];
        const d = lattice[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
        height[y * N + x] += (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy) * amp;
      }
    }
  }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    if ((y & 31) === 0) yield;
    for (let x = 0; x < N; x++) {
      const dx = height[y * N + ((x + 1) % N)] - height[y * N + ((x + N - 1) % N)];
      const dy = height[((y + 1) % N) * N + x] - height[((y + N - 1) % N) * N + x];
      const o = (y * N + x) * 4;
      data[o] = Math.max(0, Math.min(255, 128 + dx * 420));
      data[o + 1] = Math.max(0, Math.min(255, 128 + dy * 420));
      data[o + 2] = Math.max(0, Math.min(255, height[y * N + x] * 136));
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.name = 'environment:water-ripples';
  tex.needsUpdate = true;
  return tex;
}

const VERT_PARS = /* glsl */ `
varying vec3 vWaterWorld;
`;
const FRAG_PARS = /* glsl */ `
uniform float waterTime;
uniform vec2 waterWind;
uniform sampler2D waterRipples;
varying vec3 vWaterWorld;
`;
const FRAG_NORMAL = /* glsl */ `
{
	vec2 wp = vWaterWorld.xz;
	float waterDist = length( vViewPosition );
	// Detail the pixel can no longer resolve is faded out (and paid back as roughness below).
	float waterNear = 1.0 / ( 1.0 + waterDist * 0.035 );
	float waterMid = 1.0 / ( 1.0 + waterDist * 0.009 );
	vec2 windDir = waterWind;
	vec2 crossDir = vec2( - windDir.y, windDir.x );
	vec2 slope = vec2( 0.0 );
	// Travelling wave trains: swell along the wind, chop across it.
	vec2 d1 = normalize( windDir + crossDir * 0.25 );
	vec2 d2 = normalize( windDir - crossDir * 0.6 );
	vec2 d3 = normalize( crossDir + windDir * 0.3 );
	vec2 d4 = normalize( windDir * 0.4 - crossDir );
	slope += d1 * ( 0.040 * cos( dot( wp, d1 ) * 0.55 + waterTime * 0.90 ) ) * waterMid;
	slope += d2 * ( 0.045 * cos( dot( wp, d2 ) * 1.25 + waterTime * 1.35 ) ) * waterMid;
	slope += d3 * ( 0.050 * cos( dot( wp, d3 ) * 2.60 + waterTime * 1.95 ) ) * waterNear;
	slope += d4 * ( 0.045 * cos( dot( wp, d4 ) * 4.70 + waterTime * 2.60 ) ) * waterNear;
	// Wind ripples: two scrolling copies of a noise field.
	vec2 r1 = texture2D( waterRipples, wp * 0.21 + windDir * waterTime * 0.045 ).rg - 0.5;
	vec2 r2 = texture2D( waterRipples, wp * 0.57 - crossDir * waterTime * 0.03 + windDir * waterTime * 0.07 ).rg - 0.5;
	slope += ( r1 * 0.30 + r2 * 0.22 ) * waterNear;
	vec3 waterNormal = normalize( vec3( - slope.x, 1.0, - slope.y ) );
	normal = normalize( ( viewMatrix * vec4( waterNormal, 0.0 ) ).xyz );
}
`;
const FRAG_ROUGH = /* glsl */ `
{
	float waterFar = 1.0 - 1.0 / ( 1.0 + length( vViewPosition ) * 0.012 );
	roughnessFactor = mix( roughnessFactor, 0.42, waterFar );
	// Slicks and cat's paws: large patches that are a little smoother or rougher.
	float patches = texture2D( waterRipples, vWaterWorld.xz * 0.013 + waterWind * waterTime * 0.004 ).b;
	roughnessFactor = clamp( roughnessFactor + ( patches - 0.5 ) * 0.16, 0.04, 1.0 );
	diffuseColor.rgb *= 0.82 + 0.36 * patches;
}
`;

/**
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @param {{uniforms: {time: {value: number}}, renderOrder: number, slicer?: ReturnType<import('./util.js').createSlicer>|null}} env
 * @returns {Promise<null | {objects: THREE.Object3D[], geometries: THREE.BufferGeometry[], materials: THREE.Material[], textures: THREE.Texture[]}>}
 *   null when the map has no water or the build was cancelled
 */
export async function buildWater(mapDef, env) {
  const w = mapDef.water;
  if (!w) return null;
  const sizeX = w.max[0] - w.min[0];
  const sizeZ = w.max[1] - w.min[1];
  if (!(sizeX > 0 && sizeZ > 0)) return null;
  const slicer = env.slicer || null;
  const steps = rippleTextureSteps();
  let step = steps.next();
  while (!step.done) {
    if (slicer && slicer.due() && (await slicer.pause())) return null;
    step = steps.next();
  }
  const ripples = step.value;
  if (slicer && (await slicer.pause())) {
    ripples.dispose();
    return null;
  }
  const geometry = new THREE.PlaneGeometry(sizeX, sizeZ, Math.min(24, Math.ceil(sizeX / 24)), Math.min(24, Math.ceil(sizeZ / 24)));
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((w.min[0] + w.max[0]) / 2, w.y, (w.min[1] + w.max[1]) / 2);
  const wind = mapDef.lighting?.windDir || [1, 0];
  const windLength = Math.hypot(wind[0], wind[1]) || 1;
  const uniforms = {
    waterTime: env.uniforms.time,
    waterWind: { value: new THREE.Vector2(wind[0] / windLength, wind[1] / windLength) },
    waterRipples: { value: ripples },
  };
  // Deep harbour water: almost no diffuse return, everything else is reflection.
  const material = new THREE.MeshStandardMaterial({ color: 0x0d2d33, roughness: 0.1, metalness: 0, envMapIntensity: 1.35 });
  material.name = 'environment:water';
  material.onBeforeCompile = (shader) => {
    const vs = shader.vertexShader;
    const fs = shader.fragmentShader;
    if (!vs.includes('#include <begin_vertex>') || !fs.includes('#include <normal_fragment_maps>') || !fs.includes('#include <roughnessmap_fragment>')) return;
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = vs
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvWaterWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = fs
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAG_NORMAL}`);
  };
  material.customProgramCacheKey = () => 'environment-water';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'water';
  mesh.renderOrder = env.renderOrder;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  return { objects: [mesh], geometries: [geometry], materials: [material], textures: [ripples] };
}
