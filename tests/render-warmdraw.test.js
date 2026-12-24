// The warm draw (client/src/render/warmDraw.js) on a recording renderer that keeps three's rules for
// vertex buffers: a draw three projects (render) uploads the object's buffers (objects.update), a
// direct draw (renderBufferDirect) never does, and the vertex-array state a direct draw builds leaves
// out, for good, every buffer not uploaded yet (WebGLBindingStates). A soldier drawn ahead with its
// level of detail's geometry never drawn before drew nothing for the rest of the session, and so did
// every soldier sharing that geometry: a held gun floating where the body should be (2026-11-22).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createWarmDraw, drawAhead, uploadStandIn } from '../client/src/render/warmDraw.js';

/** three's rules for buffers, recorded: what is on the GPU, and what each direct draw found missing. */
function recordingRenderer() {
  const uploaded = new Set();
  const direct = [];
  const listed = [];
  const frustum = new THREE.Frustum();
  const m = new THREE.Matrix4();
  const renderer = {
    uploaded,
    direct,
    listed,
    render(scene, cam) {
      scene.updateMatrixWorld();
      cam.updateMatrixWorld();
      frustum.setFromProjectionMatrix(m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      // projectObject: visible, in the camera's layers, in the frustum unless never culled -> objects.update
      const project = (o) => {
        if (!o.visible) return;
        if (o.layers.test(cam.layers) && (o.isMesh || o.isLine || o.isPoints || o.isSprite) && (!o.frustumCulled || frustum.intersectsObject(o))) {
          for (const a of Object.values(o.geometry.attributes)) uploaded.add(a);
          if (o.isInstancedMesh) {
            uploaded.add(o.instanceMatrix);
            if (o.instanceColor) uploaded.add(o.instanceColor);
          }
          if (o.material.visible) listed.push(o);
        }
        for (const c of o.children) project(c);
      };
      project(scene);
      scene.onAfterRender(renderer, scene, cam, null);
    },
    renderBufferDirect(cam, scene, geometry, material, object) {
      const missing = Object.entries(geometry.attributes).filter(([, a]) => !uploaded.has(a)).map(([name]) => name);
      if (object.isInstancedMesh) {
        if (!uploaded.has(object.instanceMatrix)) missing.push('instanceMatrix');
        if (object.instanceColor && !uploaded.has(object.instanceColor)) missing.push('instanceColor');
      }
      direct.push({ object, material, missing });
    },
  };
  return renderer;
}

/** A skinned body's geometry (the attributes a soldier's level of detail has), never drawn. */
function bodyGeometry() {
  const g = new THREE.BoxGeometry(0.5, 1.8, 0.3);
  g.translate(0, 0.9, 0);
  const n = g.attributes.position.count;
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).fill(0.25), 4));
  return g;
}

/** The match warm-up's case: a soldier hidden in the world, a light scene, the camera looking elsewhere. */
function warmCase() {
  const world = new THREE.Scene();
  const soldier = new THREE.Group();
  soldier.visible = false;
  soldier.position.set(30, 0, -40);
  const body = new THREE.Mesh(bodyGeometry(), new THREE.MeshStandardMaterial());
  soldier.add(body);
  world.add(soldier);
  world.updateMatrixWorld();
  const light = new THREE.DirectionalLight();
  const lightScene = new THREE.Scene();
  lightScene.add(light);
  const cam = new THREE.PerspectiveCamera(70, 1, 0.1, 50);
  cam.position.set(0, 1.6, 200);
  cam.lookAt(0, 1.6, 400);
  return { world, soldier, body, light, lightScene, cam };
}

test('a warm draw puts a never-drawn geometry\'s buffers on the GPU before it draws it directly (bodiless soldiers)', () => {
  const { soldier, body, light, lightScene, cam } = warmCase();
  const r = recordingRenderer();
  drawAhead(r, body, body.material, lightScene, cam);
  assert.equal(r.direct.length, 1, 'drawn once, directly');
  assert.equal(r.direct[0].object, body);
  assert.equal(r.direct[0].material, body.material);
  assert.deepEqual(r.direct[0].missing, [], 'every vertex buffer up before the direct draw: position, normal, uv, skinIndex, skinWeight');
  // The stand-in drew nothing (no program, no pixels) and is gone; the body never left its soldier.
  assert.deepEqual(r.listed, [], 'nothing in the draw list');
  assert.deepEqual(lightScene.children, [light], 'the light scene as it was');
  assert.equal(body.parent, soldier);
  lightScene.onAfterRender(r, lightScene, cam, null);
  assert.equal(r.direct.length, 1, 'the light scene draws nothing more afterwards');
});

test('a warm draw of the shadow pass (a depth twin on the caster) uploads the caster\'s buffers too', () => {
  const { body, lightScene, cam } = warmCase();
  const r = recordingRenderer();
  const twin = new THREE.MeshDepthMaterial();
  drawAhead(r, body, twin, lightScene, cam);
  assert.equal(r.direct[0].material, twin);
  assert.deepEqual(r.direct[0].missing, []);
});

test('a warm draw of an instanced mesh uploads its instance matrices and colours with its geometry', () => {
  const { lightScene, cam } = warmCase();
  const crates = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 3);
  crates.setColorAt(0, new THREE.Color(1, 0, 0));
  const r = recordingRenderer();
  drawAhead(r, crates, crates.material, lightScene, cam);
  assert.deepEqual(r.direct[0].missing, [], 'geometry, instanceMatrix and instanceColor all up');
  assert.deepEqual(r.listed, []);
});

test('the upload stand-in is projected wherever the camera looks, whatever its layers, and never drawn', () => {
  const { body, lightScene, cam } = warmCase();
  cam.layers.set(1);
  const r = recordingRenderer();
  drawAhead(r, body, body.material, lightScene, cam);
  assert.deepEqual(r.direct[0].missing, [], 'a camera on another layer still uploads it');
  const standIn = uploadStandIn(body);
  assert.equal(standIn.geometry, body.geometry, 'the object\'s own geometry (its buffers are shared)');
  assert.equal(standIn.material.visible, false, 'never in a draw list: no program, no pixels');
  assert.equal(standIn.frustumCulled, false);
  assert.equal(standIn.castShadow, false);
});

test('createWarmDraw (the engine\'s warm draw): guards, tiny-target memo, target/shadow restore, dispose', () => {
  const { body, lightScene, cam } = warmCase();
  const r = recordingRenderer();
  let current = null;
  r.shadowMap = { needsUpdate: true };
  r.setRenderTarget = (t) => { current = t; };
  r.getRenderTarget = () => current;
  const sceneTarget = new THREE.WebGLRenderTarget(64, 64, { type: THREE.HalfFloatType, colorSpace: THREE.SRGBColorSpace });
  let lost = false;
  let live = r;
  const warmer = createWarmDraw({ getRenderer: () => live, getSceneTarget: () => sceneTarget, isContextLost: () => lost });

  // The guards draw nothing: no renderer, a lost context, no geometry, no material.
  live = null;
  warmer.draw(body, body.material, lightScene, cam, 'scene');
  live = r;
  lost = true;
  warmer.draw(body, body.material, lightScene, cam, 'scene');
  lost = false;
  warmer.draw({}, body.material, lightScene, cam, 'scene');
  warmer.draw(body, null, lightScene, cam, 'scene');
  assert.equal(r.direct.length, 0, 'nothing drawn behind a guard');

  // A warm draw goes through drawAhead (buffers up, drawn directly once), into the tiny scene
  // target, and leaves the previous target and the shadow flag as they were.
  current = sceneTarget;
  warmer.draw(body, body.material, lightScene, cam, 'scene');
  assert.equal(r.direct.length, 1, 'drawn once, directly');
  assert.deepEqual(r.direct[0].missing, [], 'every vertex buffer up before the direct draw');
  assert.equal(current, sceneTarget, 'the previous render target restored');
  assert.equal(r.shadowMap.needsUpdate, true, 'the shadow-due flag restored');

  // The tiny targets are made once, in the scene target's format, and freed by dispose.
  const scene = warmer.target('scene');
  assert.equal(scene, warmer.target('scene'), 'the scene target is memoised');
  assert.notEqual(scene, warmer.target('shadow'), 'the shadow target is its own');
  assert.deepEqual([scene.texture.type, scene.texture.colorSpace, scene.depthBuffer], [THREE.HalfFloatType, THREE.SRGBColorSpace, true], 'the scene format, with depth');
  assert.equal(warmer.target('shadow').depthTexture.format, THREE.DepthFormat, 'the shadow target carries a depth texture');
  let freed = 0;
  scene.addEventListener('dispose', () => (freed += 1));
  warmer.target('shadow').addEventListener('dispose', () => (freed += 1));
  warmer.dispose();
  assert.equal(freed, 2, 'dispose frees both tiny targets');
  assert.notEqual(warmer.target('scene'), scene, 'a target asked for after dispose is made again');
  warmer.dispose();
});

// Kept as a source pin: createWarmDraw's behaviour is covered above, but that the engine's warm
// draws go through it (and never draw directly, skipping the upload) is only visible in its source.
test('the engine draws ahead only through createWarmDraw/drawAhead (no direct draw that skips the upload)', () => {
  const source = readFileSync(new URL('../client/src/render/index.js', import.meta.url), 'utf8');
  assert.equal(/renderBufferDirect/.test(source), false);
  assert.ok(/warmer\.draw\(/.test(source), 'the engine warms through warmer.draw');
  assert.ok(/warmer\.target\(/.test(source), 'and takes its tiny target from warmer.target');
  const warm = readFileSync(new URL('../client/src/render/warmDraw.js', import.meta.url), 'utf8');
  assert.ok(/drawAhead\(renderer, o, material, lightScene, cam\)/.test(warm), 'createWarmDraw delegates to drawAhead');
});
