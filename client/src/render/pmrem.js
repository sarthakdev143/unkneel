// One PMREMGenerator per renderer for the engine's environment captures (the lighting sky, sky.js, and the
// first-person studio, viewProbe.js): its GGX and integration programs are compiled once per context, not
// once per capture. A generator made and disposed per capture released them every time, so each setLighting
// (two captures) linked them again: the boot's two (the engine's default lighting, then the map's) blocked the
// main thread on those links (coldstart, 2026-11-30).

import * as THREE from 'three';

/** @type {WeakMap<object, THREE.PMREMGenerator>} */
const generators = new WeakMap();

/**
 * The renderer's shared generator, made on first use. Never dispose it after a capture.
 * @param {THREE.WebGLRenderer} renderer
 * @returns {THREE.PMREMGenerator}
 */
export function pmremFor(renderer) {
  let pmrem = generators.get(renderer);
  if (!pmrem) {
    pmrem = new THREE.PMREMGenerator(renderer);
    generators.set(renderer, pmrem);
  }
  return pmrem;
}

/**
 * Let the renderer's generator go: `dispose` frees its programs and targets (the sky's dispose); without it
 * (a lost context, where they no longer exist on the GPU) it is only dropped, and the next capture makes a new one.
 * @param {THREE.WebGLRenderer} renderer @param {boolean} [dispose]
 */
export function releasePmrem(renderer, dispose = false) {
  const pmrem = generators.get(renderer);
  generators.delete(renderer);
  if (dispose) pmrem?.dispose();
}
