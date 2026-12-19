// The engine preview stage's studio rig (client/src/render/previewStage.js, CONTRACT 9.4):
// materials/shader.js defines BL_LITE while NUM_SPOT_LIGHTS < 4 (the low preset's match
// path), which drops triplanar normals, edge wear and cavity dirt. three derives
// NUM_SPOT_LIGHTS from the scene being drawn, so the preview rig carries at least four
// spot lights and its programs compile with the full finish features, menu-side only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPreviewStage } from '../client/src/render/previewStage.js';
import { applyShaderFeatures } from '../client/src/materials/shader.js';

/** A renderer stub just real enough for the stage's PMREM pass and one render. */
function fakeRenderer(scenes) {
  return {
    coordinateSystem: THREE.WebGLCoordinateSystem,
    xr: { enabled: false },
    capabilities: { maxTextureSize: 8192 },
    outputColorSpace: THREE.SRGBColorSpace,
    getClearColor: (c) => c.setHex(0),
    getClearAlpha: () => 1,
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget() {},
    setClearColor() {},
    clear() {},
    setViewport() {},
    setScissor() {},
    setScissorTest() {},
    render(scene) {
      scenes.push(scene);
    },
  };
}

const rect = (width, height) => ({
  isConnected: true,
  getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height }),
});

test('preview stage: the rig has at least four spot lights aimed at the stage centre (no BL_LITE in the preview)', () => {
  // The premise the rig answers, driven through the real seam: applyShaderFeatures lites a program
  // iff its scene has < 4 spot lights (three writes that count into the source as a literal).
  const shader = {
    uniforms: {},
    vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <map_fragment>\n#include <color_fragment>\n#include <metalnessmap_fragment>\n#include <aomap_fragment>\n#include <normal_fragment_maps>',
  };
  applyShaderFeatures(shader, { kind: 'surface' }, {});
  assert.match(shader.fragmentShader, /#if NUM_SPOT_LIGHTS < 4\s*\n\s*#define BL_LITE/, 'BL_LITE keys off the spot count');

  const scenes = [];
  const stage = createPreviewStage(fakeRenderer(scenes), { draw() {} });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 0.1), new THREE.MeshStandardMaterial());
  stage.set({ object: mesh, element: rect(100, 50) });
  stage.render(rect(800, 600), 800, 600, 1, 0);

  const scene = scenes.find((s) => {
    let found = false;
    s.traverse((o) => {
      if (o === mesh) found = true;
    });
    return found;
  });
  assert.ok(scene, 'the stage rendered its scene');

  const spots = [];
  scene.traverse((o) => {
    if (o.isSpotLight) spots.push(o);
  });
  assert.ok(spots.length >= 4, `preview rig carries ${spots.length} spot lights, needs >= 4 for NUM_SPOT_LIGHTS >= 4`);
  for (const spot of spots) {
    assert.deepEqual(
      [spot.target.position.x, spot.target.position.y, spot.target.position.z],
      [0, 0, 0],
      'every spot aims at the stage centre the object is centred on',
    );
    let inScene = false;
    scene.traverse((o) => {
      if (o === spot.target) inScene = true;
    });
    assert.ok(inScene, 'every spot target is in the scene (three reads the target matrixWorld)');
  }
  stage.dispose();
});
