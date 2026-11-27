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
import { drawAhead, uploadAhead, uploadStandIn } from '../client/src/render/warmDraw.js';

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

test('the engine draws ahead only through drawAhead (no direct draw that skips the upload)', () => {
  const source = readFileSync(new URL('../client/src/render/index.js', import.meta.url), 'utf8');
  assert.equal(/renderBufferDirect/.test(source), false);
  assert.ok(/drawAhead\(/.test(source));
});

test('uploadAhead: objects\' buffers and textures go up behind the frame, nothing is drawn, the light scene is left as it was (home-smooth: the backdrop\'s warm frame uploaded the whole world at once)', () => {
  const r = recordingRenderer();
  const inited = [];
  r.initTexture = (t) => inited.push(t);
  const { lightScene, cam } = warmCase();
  const map = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const normal = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const detail = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const lit = new THREE.MeshStandardMaterial({ map, normalMap: normal });
  // A library material's own textures live in its uniforms (blDetailMap and the like).
  lit.blUniforms = { blDetailMap: { value: detail }, blDetail: { value: new THREE.Vector4() } };
  const walls = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), lit);
  walls.position.set(500, 0, 0);
  const crates = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map }), 4);
  crates.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(12), 3);
  const lightsBefore = lightScene.children.length;
  uploadAhead(r, [walls, crates], lightScene, cam);
  for (const o of [walls, crates]) for (const a of Object.values(o.geometry.attributes)) assert.ok(r.uploaded.has(a), 'every buffer up');
  assert.ok(r.uploaded.has(crates.instanceMatrix) && r.uploaded.has(crates.instanceColor), 'and the instance attributes');
  assert.deepEqual(r.listed, [], 'nothing drawn');
  assert.deepEqual(r.direct, [], 'no direct draw either');
  assert.deepEqual(new Set(inited), new Set([map, normal, detail]), 'every texture of their materials, each once');
  assert.equal(inited.length, 3);
  assert.equal(lightScene.children.length, lightsBefore, 'the stand-ins are taken out again');
});
