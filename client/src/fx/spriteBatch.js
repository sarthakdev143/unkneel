// One instanced draw call of atlas sprites. Writers fill `stage` (STRIDE floats
// per sprite) and `key` (view depth), then commit(count): the batch orders the
// sprites back to front with a counting sort on inverse depth and uploads only
// the live range. Nothing here allocates after construction.

import * as THREE from 'three';
import { CELL_COUNT } from './atlas.js';
import { SPRITE_VERTEX, SPRITE_FRAGMENT } from './spriteShader.js';

/** Floats per sprite: iPosSize, iColor, iParams, iAxis, iLight. */
export const STRIDE = 20;
const BUCKETS = 1024;
/** Sky irradiance colour (luminance 1): the desaturated clear sky of CONTRACT 9.4. */
const SKY_TINT = [0.823, 1.015, 1.372];
/** Sky fill and ground bounce relative to direct sun (9.4: 19% sky; the engine adds about 7% bounce). */
const SKY_TO_SUN = 0.19;
const BOUNCE_TO_SUN = 0.07;
const BOUNCE_TINT = [1.0, 0.92, 0.8];

/** @param {{data: Uint8Array, size: number}} atlas */
export function createAtlasTexture(atlas, anisotropy = 1) {
  const texture = new THREE.DataTexture(atlas.data, atlas.size, atlas.size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * @param {{capacity: number, texture: THREE.Texture, cells: Float32Array, renderOrder: number, sorted?: boolean,
 *   nearFade?: [number, number], minPx?: number, groundBand?: number, solidDepth?: boolean, name?: string}} opts
 *   groundBand: the soft contact with the ground, as a fraction of the sprite size (default 0.4)
 *   solidDepth: add a depth-only draw of the sprites' fully solid parts right before the colour
 *   one. Thick smoke then exists in the depth buffer: the layers behind a solid one are rejected
 *   before they are shaded, screen-space ambient occlusion no longer draws the creases of whatever
 *   stands behind the cloud, and depth-tested name tags stay hidden.
 *   minPx: least width on screen of a streak's quad, in pixels; the lit core of a streak cell is
 *   about a third of the quad, so 7 keeps a tracer two pixels wide at any range
 */
export function createSpriteBatch(opts) {
  const capacity = opts.capacity;
  const sorted = opts.sorted !== false;
  const gpu = new Float32Array(capacity * STRIDE);
  const stage = sorted ? new Float32Array(capacity * STRIDE) : gpu;
  const key = new Float32Array(capacity);
  const bucketOf = new Uint16Array(capacity);
  const starts = new Uint32Array(BUCKETS);

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const buffer = new THREE.InstancedInterleavedBuffer(gpu, STRIDE, 1);
  buffer.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iPosSize', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('iColor', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  geometry.setAttribute('iParams', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
  geometry.setAttribute('iAxis', new THREE.InterleavedBufferAttribute(buffer, 4, 12));
  geometry.setAttribute('iLight', new THREE.InterleavedBufferAttribute(buffer, 4, 16));
  geometry.instanceCount = 0;

  const near = opts.nearFade || [0.12, 0.5];
  const uniforms = {
    uAtlas: { value: opts.texture },
    uAtlasSize: { value: opts.texture.image ? opts.texture.image.width : 1024 },
    uCells: { value: opts.cells },
    uViewport: { value: new THREE.Vector2(1280, 720) },
    uMinPx: { value: opts.minPx ?? 0 },
    uNearFade: { value: new THREE.Vector2(near[0], near[1]) },
    uGroundBand: { value: opts.groundBand ?? 0.4 },
    uSunDir: { value: new THREE.Vector3(0, 0, 1) },
    uSunColor: { value: new THREE.Vector3(1.3, 1.25, 1.15) },
    uAmbient: { value: new THREE.Vector3(0.2, 0.25, 0.33) },
    uLamp: { value: new THREE.Vector3(1.0, 0.8, 0.58) },
    uGain: { value: 1 },
    fogColor: { value: new THREE.Color(0xb9c2c8) },
    fogDensity: { value: 0 },
    fogNear: { value: 1 },
    fogFar: { value: 1000 },
  };
  if (uniforms.uCells.value.length !== CELL_COUNT * 4) throw new Error('sprite batch: cell table does not match the atlas');
  const material = new THREE.ShaderMaterial({
    name: opts.name || 'fx-sprites',
    uniforms,
    vertexShader: SPRITE_VERTEX,
    fragmentShader: SPRITE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: true,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name || 'fx-sprites';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = opts.renderOrder;
  mesh.visible = false;
  const target = new THREE.Vector2();
  mesh.onBeforeRender = (renderer) => {
    const rt = renderer.getRenderTarget();
    if (rt) uniforms.uViewport.value.set(rt.width, rt.height);
    else uniforms.uViewport.value.copy(renderer.getDrawingBufferSize(target));
  };

  let depthMesh = null;
  let depthMaterial = null;
  if (opts.solidDepth) {
    depthMaterial = new THREE.ShaderMaterial({
      name: `${material.name}-depth`,
      // The same uniform holders: one update serves both passes.
      uniforms: { ...uniforms },
      defines: { DEPTH_ONLY: 1 },
      vertexShader: SPRITE_VERTEX,
      fragmentShader: SPRITE_FRAGMENT,
      // In the transparent queue, so it is ordered by renderOrder right ahead of the colour pass.
      transparent: true,
      blending: THREE.NoBlending,
      colorWrite: false,
      depthWrite: true,
      depthTest: true,
      fog: true,
      side: THREE.DoubleSide,
    });
    depthMesh = new THREE.Mesh(geometry, depthMaterial);
    depthMesh.name = `${mesh.name}-depth`;
    depthMesh.frustumCulled = false;
    depthMesh.castShadow = false;
    depthMesh.receiveShadow = false;
    depthMesh.renderOrder = opts.renderOrder - 0.5;
    depthMesh.visible = false;
  }

  function upload(n) {
    geometry.instanceCount = n;
    mesh.visible = n > 0;
    if (depthMesh) depthMesh.visible = n > 0;
    if (n === 0) return;
    buffer.clearUpdateRanges();
    buffer.addUpdateRange(0, n * STRIDE);
    buffer.needsUpdate = true;
  }

  return {
    mesh,
    /** The depth-only twin of `mesh` (null unless opts.solidDepth): add it to the same scene. */
    depthMesh,
    material,
    capacity,
    /** Write sprites here: STRIDE floats each, any order. */
    stage,
    /** View depth (metres along the camera forward) of each staged sprite; only read when sorted. */
    key,

    /** Order the first n staged sprites back to front and hand them to the GPU. */
    commit(n) {
      if (!sorted || n < 2) {
        if (sorted && n === 1) for (let k = 0; k < STRIDE; k++) gpu[k] = stage[k];
        upload(n);
        return;
      }
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < n; i++) {
        const inv = 1 / (key[i] > 0.02 ? key[i] : 0.02);
        key[i] = inv;
        if (inv < lo) lo = inv;
        if (inv > hi) hi = inv;
      }
      const scale = (BUCKETS - 1) / (hi - lo || 1);
      starts.fill(0);
      for (let i = 0; i < n; i++) {
        const b = ((key[i] - lo) * scale) | 0;
        bucketOf[i] = b;
        starts[b]++;
      }
      let acc = 0;
      for (let b = 0; b < BUCKETS; b++) {
        const c = starts[b];
        starts[b] = acc;
        acc += c;
      }
      for (let i = 0; i < n; i++) {
        let dst = starts[bucketOf[i]]++ * STRIDE;
        let src = i * STRIDE;
        const end = src + STRIDE;
        while (src < end) gpu[dst++] = stage[src++];
      }
      upload(n);
    },

    /**
     * Light of the scene this batch is drawn in.
     * @param {THREE.Vector3} sunDirView unit vector toward the sun in view space
     * @param {THREE.Color} sunColor linear sun colour
     * @param {number} sunIntensity DirectionalLight intensity
     * @param {number} ambientIntensity LightingPreset.ambientIntensity
     */
    setLight(sunDirView, sunColor, sunIntensity, ambientIntensity) {
      const sun = sunIntensity / Math.PI;
      uniforms.uSunDir.value.copy(sunDirView);
      uniforms.uSunColor.value.set(sunColor.r * sun, sunColor.g * sun, sunColor.b * sun);
      const sky = sun * SKY_TO_SUN * ambientIntensity;
      const bounce = sun * BOUNCE_TO_SUN;
      uniforms.uAmbient.value.set(
        SKY_TINT[0] * sky + BOUNCE_TINT[0] * bounce * sunColor.r,
        SKY_TINT[1] * sky + BOUNCE_TINT[1] * bounce * sunColor.g,
        SKY_TINT[2] * sky + BOUNCE_TINT[2] * bounce * sunColor.b,
      );
    },

    dispose() {
      mesh.removeFromParent();
      depthMesh?.removeFromParent();
      geometry.dispose();
      material.dispose();
      depthMaterial?.dispose();
    },
  };
}
