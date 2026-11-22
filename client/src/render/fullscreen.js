// One full-screen triangle and the helpers every post pass shares.

import * as THREE from 'three';
import { FULLSCREEN_VERTEX } from './postShaders.js';

/**
 * A pass material: no depth, no blending unless asked, never tone mapped by
 * three (the chain does its own output transform).
 * @param {string} fragmentShader
 * @param {Record<string, {value: any}>} uniforms
 * @param {{defines?: Record<string, any>, additive?: boolean, premultiplied?: boolean, name?: string}} [opts]
 */
export function passMaterial(fragmentShader, uniforms, opts = {}) {
  const material = new THREE.ShaderMaterial({
    name: opts.name || 'engine-pass',
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader,
    uniforms,
    defines: opts.defines || {},
    depthTest: false,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  });
  if (opts.additive || opts.premultiplied) {
    material.blending = THREE.CustomBlending;
    material.blendEquation = THREE.AddEquation;
    material.blendSrc = THREE.OneFactor;
    material.blendDst = opts.additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
    material.blendSrcAlpha = THREE.OneFactor;
    material.blendDstAlpha = opts.additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  }
  return material;
}

/** @param {THREE.WebGLRenderer} renderer */
export function createFullscreen(renderer) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geometry, null);
  mesh.frustumCulled = false;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /** One full-screen mesh per material, in a group that is never drawn: what three compiles. */
  function holder(materials) {
    const group = new THREE.Group();
    for (const material of materials) {
      const m = new THREE.Mesh(geometry, material);
      m.frustumCulled = false;
      group.add(m);
    }
    return group;
  }

  /** The program differs between the canvas and a render target: compile for the one drawn to. */
  function withTarget(target, fn) {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    try {
      return fn();
    } finally {
      renderer.setRenderTarget(previous);
    }
  }

  return {
    geometry,
    camera,
    /**
     * Draw one pass into `target` (null = the canvas). The viewport is the
     * target's (or whatever the caller set for the canvas).
     */
    draw(material, target) {
      mesh.material = material;
      renderer.setRenderTarget(target);
      renderer.render(mesh, camera);
    },
    /**
     * Compile pass materials for the output they will be drawn to (the
     * program differs between the canvas and a render target).
     * @param {THREE.Material[]} materials
     * @param {THREE.WebGLRenderTarget|null} target
     * @returns {Promise<void>}
     */
    compile(materials, target) {
      let pending;
      try {
        pending = withTarget(target, () => renderer.compileAsync(holder(materials), camera));
      } catch (err) {
        pending = Promise.reject(err);
      }
      return pending.then(() => {}, () => {});
    },
    /**
     * As compile, but only the synchronous part: the programs are made now and not waited for (a
     * unit of the engine's program queue, programQueue.js).
     * @param {THREE.Material[]} materials
     * @param {THREE.WebGLRenderTarget|null} target
     */
    compileNow(materials, target) {
      withTarget(target, () => renderer.compile(holder(materials), camera));
    },
    dispose() {
      geometry.dispose();
    },
  };
}
