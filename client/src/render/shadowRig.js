// The one sun and its shadow map (CONTRACT 9.4): a fixed-size orthographic box
// that follows the camera in whole shadow texels, so the map never shimmers
// while the player moves or turns.

import * as THREE from 'three';

/** Side of the square light-space box, metres. */
export const SHADOW_EXTENT = 72;
/** The box leads the camera by this fraction of its half size along the view direction. */
const LEAD = 0.34;
/** World height range that may hold casters or receivers when the map gives no bounds. */
const DEFAULT_Y_MIN = -6;
const DEFAULT_Y_MAX = 42;
/** Head-room above the playable volume for roofs, cranes and poles. */
const BOUNDS_HEADROOM = 14;
const MIN_SIN_ELEVATION = 0.17;
/** The depth centre only moves in steps this coarse: depth values stay put between steps. */
const DEPTH_SNAP = 4;
/** World-space penumbra radius the PCF kernel aims for, metres. */
const PENUMBRA = 0.045;
const MAX_FILTER_TEXELS = 2.5;
/** The receiver is offset along its normal by this many texels (plus the filter radius). */
const NORMAL_BIAS_TEXELS = 1.25;
/** Never offset further than this: 0.1 m walls must still shadow what stands against them. */
const NORMAL_BIAS_MAX = 0.09;
/** Constant depth bias in metres per shadow texel. */
const DEPTH_BIAS_TEXELS = 0.6;

export function createShadowRig() {
  const sun = new THREE.DirectionalLight(0xfff1dc, 4.2);
  sun.name = 'engine-sun';
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.autoUpdate = true;

  const dir = new THREE.Vector3(0.35, 0.8, 0.45).normalize();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const focus = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const centre = new THREE.Vector3();
  let mapSize = 2048;
  let softness = 1.3;
  /** A shadow map of another size, allocated ahead of a preset change (prepare), swapped in by setQuality. */
  let prepared = null;
  const drop = (target) => {
    target?.depthTexture?.dispose();
    target?.dispose();
  };
  let yMin = DEFAULT_Y_MIN;
  let yMax = DEFAULT_Y_MAX;
  let back = 100;
  let depth = 200;

  /** Light-space basis exactly as DirectionalLightShadow builds it (lookAt with +Y up). */
  function updateBasis() {
    right.set(0, 1, 0).cross(dir);
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
    right.normalize();
    up.crossVectors(dir, right).normalize();
  }

  function updateFrustum() {
    const half = SHADOW_EXTENT / 2;
    const sinE = Math.max(MIN_SIN_ELEVATION, dir.y);
    const cosE = Math.sqrt(Math.max(0, 1 - sinE * sinE));
    // Along the light, the box must hold every point of the height range that
    // projects into its square: casters toward the sun, receivers away from
    // it. follow() keeps the box centre at mid height, give or take one depth step.
    const reach = ((yMax - yMin) / 2 + half * cosE) / sinE + DEPTH_SNAP;
    back = Math.min(420, reach + 2);
    depth = Math.min(840, back + reach + 2);
    const cam = sun.shadow.camera;
    // Mirrored on purpose (left > right). three draws the BACK faces of
    // single-sided casters into a shadow map, which leaks light wherever the
    // inside of a thin wall meets a floor or another wall: every room corner on
    // the sun side. A mirrored projection reverses the winding, so the faces
    // that face the sun are the occluders, as in any engine built around
    // normal-offset bias; double-sided casters are unaffected.
    cam.left = half;
    cam.right = -half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 0.5;
    cam.far = depth;
    cam.updateProjectionMatrix();

    const texel = SHADOW_EXTENT / mapSize;
    // three's PCF is 5 rotated taps: beyond about 2.5 texels they stop overlapping and the penumbra turns to grain.
    const radius = Math.min(MAX_FILTER_TEXELS, Math.max(1, (PENUMBRA * softness) / texel));
    sun.shadow.radius = radius;
    sun.shadow.normalBias = Math.min(NORMAL_BIAS_MAX, texel * (NORMAL_BIAS_TEXELS + 0.35 * radius));
    sun.shadow.bias = -(texel * DEPTH_BIAS_TEXELS) / (cam.far - cam.near);
    sun.shadow.needsUpdate = true;
  }

  updateBasis();
  updateFrustum();

  return {
    sun,
    /** Unit vector toward the sun. */
    direction: dir,

    setSun(sunDir, colorHex, intensity) {
      dir.set(sunDir[0], sunDir[1], sunDir[2]);
      if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
      dir.normalize();
      // A sun exactly overhead has no stable "up" for the light camera.
      if (Math.abs(dir.y) > 0.9995) dir.set(0.02, dir.y, 0.02).normalize();
      sun.color.setHex(colorHex);
      sun.intensity = intensity;
      updateBasis();
      updateFrustum();
    },

    /** @param {{min: number[], max: number[]}|null|undefined} bounds the map's playable volume */
    setBounds(bounds) {
      const lo = bounds?.min?.[1];
      const hi = bounds?.max?.[1];
      const nextMin = Number.isFinite(lo) ? lo - 4 : DEFAULT_Y_MIN;
      const nextMax = Number.isFinite(hi) ? Math.max(hi + BOUNDS_HEADROOM, nextMin + 20) : DEFAULT_Y_MAX;
      if (nextMin === yMin && nextMax === yMax) return;
      yMin = nextMin;
      yMax = nextMax;
      updateFrustum();
    },

    /** @param {number} size shadow map edge in texels @param {number} soft penumbra scale of the preset */
    setQuality(size, soft) {
      softness = soft;
      if (size !== mapSize) {
        mapSize = size;
        sun.shadow.mapSize.set(size, size);
        if (sun.shadow.map) {
          drop(sun.shadow.map);
          sun.shadow.map = null;
        }
        // A map made for this size ahead of the change goes straight in: nothing to allocate now.
        if (prepared && prepared.width === size) {
          sun.shadow.map = prepared;
          prepared = null;
        }
      }
      updateFrustum();
    },

    /**
     * Make and allocate the shadow map for `size` ahead of a preset change (render/index.js), so
     * the frame that switches swaps it in instead of allocating (a 4096 map is 64 MB of depth and
     * colour on an Intel HD 4000). The target is the one three's WebGLShadowMap makes for a
     * directional light under PCF: a colour target and a depth texture compared on lookup.
     * @param {number} size @param {THREE.WebGLRenderer} renderer
     */
    prepare(size, renderer) {
      if (size === mapSize || !renderer) return null;
      if (prepared?.width === size) return prepared;
      drop(prepared);
      const target = new THREE.WebGLRenderTarget(size, size);
      target.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
      target.depthTexture.name = `${sun.name}.shadowMap`;
      target.depthTexture.format = THREE.DepthFormat;
      target.depthTexture.compareFunction = renderer.state?.buffers?.depth?.getReversed?.() ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
      target.depthTexture.minFilter = THREE.LinearFilter;
      target.depthTexture.magFilter = THREE.LinearFilter;
      renderer.initRenderTarget(target);
      prepared = target;
      return target;
    },

    /**
     * Re-centre the box on the camera, snapped to whole texels in light space.
     * Call only on frames whose shadow map is rendered: the matrices the
     * shader uses are the ones of the last shadow pass.
     */
    follow(camera) {
      const half = SHADOW_EXTENT / 2;
      forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      forward.y = 0;
      const flat = forward.length();
      if (flat > 1e-4) forward.multiplyScalar((half * LEAD) / flat);
      else forward.set(0, 0, 0);
      focus.copy(camera.position).add(forward);

      const texel = SHADOW_EXTENT / mapSize;
      const lx = Math.round(focus.dot(right) / texel) * texel;
      const ly = Math.round(focus.dot(up) / texel) * texel;
      // Depth centre: where the light ray through (lx, ly) crosses the middle
      // of the caster height range, so near / far never have to follow the camera.
      const sinE = Math.max(MIN_SIN_ELEVATION, dir.y);
      const lz = Math.round(((yMin + yMax) / 2 - ly * up.y) / sinE / DEPTH_SNAP) * DEPTH_SNAP;
      centre.set(0, 0, 0).addScaledVector(right, lx).addScaledVector(up, ly).addScaledVector(dir, lz);
      sun.target.position.copy(centre);
      sun.position.copy(centre).addScaledVector(dir, back);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
    },

    /** Numbers for the harness / debug command. */
    info() {
      return { extent: SHADOW_EXTENT, mapSize, texel: SHADOW_EXTENT / mapSize, radius: sun.shadow.radius, normalBias: sun.shadow.normalBias, bias: sun.shadow.bias, depth, back };
    },

    /** Free a map made ahead for a size not in force (a preparation dropped, or another preset went in). */
    discardPrepared() {
      drop(prepared);
      prepared = null;
    },

    dispose() {
      drop(prepared);
      prepared = null;
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      sun.dispose();
    },
  };
}
