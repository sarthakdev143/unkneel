// The pass probe and engine stats (CONTRACT 9.4 getStats): splits one frame's
// renderer.info into shadow pass / world / scope lens, so the dev overlay and
// benchmarks can price each pass. The probe draws nothing (empty draw range);
// as the first object of the world's opaque list its onBeforeRender runs right
// after the shadow pass, which is the only place the two passes can be told
// apart in renderer.info. The stats object is mutated in place for the
// engine's life (getStats hands out the same reference).

import * as THREE from 'three';

/**
 * @param {{getRenderer: () => THREE.WebGLRenderer|null, markWorld: () => void}} deps
 *   getRenderer reads the renderer's current value (made in init, nulled in dispose);
 *   markWorld is the GPU timer's 'world' mark (its chunk loads on first ask).
 */
export function createPassProbe({ getRenderer, markWorld }) {
  const stats = { drawCalls: 0, triangles: 0, shadowCalls: 0, shadowTriangles: 0, textures: 0, geometries: 0, programs: 0, pixelRatio: 1, lensCalls: 0, lensTriangles: 0 };
  let probed = false;
  let probeCalls = 0;
  let probeTriangles = 0;

  const probe = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, fog: false }));
  probe.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  probe.geometry.setDrawRange(0, -1);
  probe.name = 'engine-pass-probe';
  probe.frustumCulled = false;
  probe.renderOrder = -1e9;
  probe.onBeforeRender = () => {
    const renderer = getRenderer();
    if (probed || !renderer) return;
    probed = true;
    // The shadow pass is over: the rest of renderer.render(scene) is the world's colour pass.
    markWorld();
    probeCalls = renderer.info.render.calls;
    probeTriangles = renderer.info.render.triangles;
  };

  return {
    probe,
    stats,
    /** A new drawn frame: the next onBeforeRender tells the passes apart again. */
    begin() {
      probed = false;
    },
    /** A frame that drew no world (behind an opaque screen): the stats say 0 draws. */
    clearCounts() {
      stats.drawCalls = stats.triangles = stats.shadowCalls = stats.shadowTriangles = stats.lensCalls = stats.lensTriangles = 0;
    },
    /**
     * Split this frame's totals (calls/triangles as counted up to the first-person layer,
     * before the lens) into shadow and world counts; the lens counts start at 0 for setLens.
     * @param {{calls: number, triangles: number, maskCalls: number, maskTriangles: number, shadowPass: boolean, shadowHeld: boolean}} frame
     */
    account({ calls, triangles, maskCalls, maskTriangles, shadowPass, shadowHeld }) {
      // The probe saw everything before the world's colour pass: the hole, then the shadow pass.
      if (!probed) {
        probeCalls = maskCalls;
        probeTriangles = maskTriangles;
      }
      if (shadowPass) {
        stats.shadowCalls = probeCalls - maskCalls;
        stats.shadowTriangles = probeTriangles - maskTriangles;
      } else if (shadowHeld) {
        // Held back by the scope lens: no shadow pass was drawn this frame, and the stats say so.
        stats.shadowCalls = 0;
        stats.shadowTriangles = 0;
      }
      stats.drawCalls = calls - probeCalls;
      stats.triangles = triangles - probeTriangles;
      stats.lensCalls = 0;
      stats.lensTriangles = 0;
    },
    /** The lens pass's own counts (0 without a lens). */
    setLens(drawn) {
      stats.lensCalls = drawn.calls;
      stats.lensTriangles = drawn.triangles;
    },
    /** The pixel ratio applyPixelRatio last set. */
    setPixelRatio(ratio) {
      stats.pixelRatio = ratio;
    },
    /** The frame-end totals: memory, linked programs and the ratio in force. */
    finish(info, pixelRatio) {
      stats.textures = info.memory.textures;
      stats.geometries = info.memory.geometries;
      stats.programs = info.programs ? info.programs.length : 0;
      stats.pixelRatio = pixelRatio;
    },
    dispose() {
      probe.geometry.dispose();
      probe.material.dispose();
    },
  };
}
