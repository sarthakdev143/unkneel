// Pooled surface marks (bullet holes, scorch): one instanced draw call, a ring
// buffer that overwrites its oldest entry, and a fade computed in the vertex
// shader from each mark's birth time, so a live decal costs no CPU at all.
//
// Layering per CONTRACT 9.10: 10 mm off the surface, polygonOffset(-1, -1),
// no depth write, renderOrder FX_DECAL. Blending is 2 x multiplicative (see
// decalAtlas.js), so marks take the lighting and the shadows of the wall.

import * as THREE from 'three';
import { RENDER_ORDER, DECAL_OFFSET } from '../../../shared/constants.js';
import { rand } from './rng.js';

const STRIDE = 16;
const FADE_SECONDS = 5;
/** 8-bit value the painter stores for "no change" (0.5 truncated). */
const NEUTRAL = 127 / 255;

const VERTEX = /* glsl */ `
attribute vec4 iCentre;   // world centre (already lifted off the surface), atlas cell
attribute vec4 iTangent;  // half-width vector, birth time
attribute vec4 iBitan;    // half-height vector, life in seconds
attribute vec4 iOpts;     // strength
uniform float uTime;
varying vec2 vUv;
varying float vStrength;
varying float vDepth;
void main() {
  float age = uTime - iTangent.w;
  float life = iBitan.w;
  if (age < 0.0 || age >= life) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec2 corner = position.xy * 2.0;
  vec3 p = iCentre.xyz + iTangent.xyz * corner.x + iBitan.xyz * corner.y;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float cell = iCentre.w;
  vec2 origin = vec2(mod(cell, 4.0), floor(cell / 4.0)) * 0.25;
  vUv = origin + (position.xy + 0.5) * 0.25;
  vDepth = -mv.z;
  // Marks smaller than a pixel only shimmer: let them go with distance.
  float reach = length(iTangent.xyz) * 1100.0 + 25.0;
  vStrength = iOpts.x * (1.0 - smoothstep(life - ${FADE_SECONDS.toFixed(1)}, life, age)) * (1.0 - smoothstep(0.7, 1.0, vDepth / reach));
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform float uGamma;
uniform float fogDensity;
varying vec2 vUv;
varying float vStrength;
varying float vDepth;
void main() {
  vec3 f = texture2D(uMap, vUv).rgb - ${NEUTRAL.toFixed(6)};
  float fog = exp(-fogDensity * fogDensity * vDepth * vDepth);
  vec3 factor = max(0.5 + f * vStrength * fog, 0.0);
  gl_FragColor = vec4(0.5 * pow(2.0 * factor, vec3(uGamma)), 1.0);
}
`;

/**
 * @param {{data: Uint8Array, size: number}} atlas from createDecalAtlas
 * @param {number} capacity instances preallocated (the largest decalMax)
 * @param {number} [anisotropy]
 */
export function createDecals(atlas, capacity, anisotropy = 1) {
  const data = new Float32Array(capacity * STRIDE);
  const texture = new THREE.DataTexture(atlas.data, atlas.size, atlas.size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const buffer = new THREE.InstancedInterleavedBuffer(data, STRIDE, 1);
  buffer.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iCentre', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('iTangent', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  geometry.setAttribute('iBitan', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
  geometry.setAttribute('iOpts', new THREE.InterleavedBufferAttribute(buffer, 4, 12));
  geometry.instanceCount = 0;

  const uniforms = {
    uMap: { value: texture },
    uTime: { value: 0 },
    uGamma: { value: 1 },
    fogColor: { value: new THREE.Color(0xffffff) },
    fogDensity: { value: 0 },
    fogNear: { value: 1 },
    fogFar: { value: 1000 },
  };
  const material = new THREE.ShaderMaterial({
    name: 'fx-decals',
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: true,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.SrcColorFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'fx-decals';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = RENDER_ORDER.FX_DECAL;
  mesh.visible = false;
  // Drawn straight to an sRGB canvas (the viewer) the factor acts on encoded
  // values; this keeps a mark about as dark there as in the HDR pipeline.
  mesh.onBeforeRender = (renderer) => {
    uniforms.uGamma.value = renderer.getRenderTarget() ? 1 : 1 / 2.2;
  };

  let limit = capacity;
  let next = 0;
  let used = 0;
  let clock = 0;
  /** Time the youngest live mark dies: after it the mesh is hidden again. */
  let lastDeath = 0;

  return {
    mesh,
    get count() {
      return used;
    },

    /** Ring size from QualityParams.decalMax. */
    setLimit(n) {
      const v = Math.max(8, Math.min(capacity, n | 0));
      if (v === limit) return;
      limit = v;
      if (next >= limit) next = 0;
      if (used > limit) used = limit;
      geometry.instanceCount = used;
    },

    /**
     * Put a mark on a surface.
     * @param {number} x point on the surface @param {number} nx unit normal of the surface
     * @param {number} halfW half-extent along the tangent @param {number} halfH along the bitangent
     * @param {number} cell atlas cell @param {number} strength 0..1 @param {number} life seconds
     * @param {number} turn 0: any way round; 1: the cell's y axis as close to world up as the surface allows;
     *   2: the cell's y axis level (the grain of boards)
     */
    add(x, y, z, nx, ny, nz, halfW, halfH, cell, strength, life, turn) {
      // Tangent frame: t = up x n (or +X on floors and ceilings), b = n x t.
      let tx = 1;
      let ty = 0;
      let tz = 0;
      if (ny < 0.95 && ny > -0.95) {
        const l = 1 / Math.hypot(nx, nz);
        tx = nz * l;
        tz = -nx * l;
      }
      let bx = ny * tz - nz * ty;
      let by = nz * tx - nx * tz;
      let bz = nx * ty - ny * tx;
      if (turn === 2) {
        // Swap the axes: the bitangent runs level, either way round.
        const flip = rand() < 0.5 ? -1 : 1;
        const sx = tx * flip;
        const sy = ty * flip;
        const sz = tz * flip;
        tx = bx;
        ty = by;
        tz = bz;
        bx = sx;
        by = sy;
        bz = sz;
      } else if (turn !== 1) {
        const a = rand() * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const rx = tx * c + bx * s;
        const ry = ty * c + by * s;
        const rz = tz * c + bz * s;
        bx = bx * c - tx * s;
        by = by * c - ty * s;
        bz = bz * c - tz * s;
        tx = rx;
        ty = ry;
        tz = rz;
      } else if (rand() < 0.5) {
        tx = -tx;
        ty = -ty;
        tz = -tz;
      }
      const i = next;
      next = (next + 1) % limit;
      if (used < limit) used++;
      const o = i * STRIDE;
      data[o] = x + nx * DECAL_OFFSET.FX;
      data[o + 1] = y + ny * DECAL_OFFSET.FX;
      data[o + 2] = z + nz * DECAL_OFFSET.FX;
      data[o + 3] = cell;
      data[o + 4] = tx * halfW;
      data[o + 5] = ty * halfW;
      data[o + 6] = tz * halfW;
      data[o + 7] = clock;
      data[o + 8] = bx * halfH;
      data[o + 9] = by * halfH;
      data[o + 10] = bz * halfH;
      data[o + 11] = life;
      data[o + 12] = strength;
      data[o + 13] = 0;
      data[o + 14] = 0;
      data[o + 15] = 0;
      buffer.addUpdateRange(o, STRIDE);
      buffer.needsUpdate = true;
      geometry.instanceCount = used;
      if (clock + life > lastDeath) lastDeath = clock + life;
      mesh.visible = true;
    },

    update(dt) {
      clock += dt;
      uniforms.uTime.value = clock;
      if (mesh.visible && clock > lastDeath) mesh.visible = false;
    },

    clear() {
      // Every record expires at once; the slots are simply reused.
      for (let i = 0; i < used; i++) data[i * STRIDE + 11] = 0;
      if (used > 0) {
        buffer.clearUpdateRanges();
        buffer.addUpdateRange(0, used * STRIDE);
        buffer.needsUpdate = true;
      }
      next = 0;
      used = 0;
      lastDeath = 0;
      geometry.instanceCount = 0;
      mesh.visible = false;
    },

    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
