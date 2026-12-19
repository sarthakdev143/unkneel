// The boot's sky capture is put off (coldstart, CONTRACT 9.4): engine init sets a stand-in environment of the
// captured one's own shape and asks for the capture's programs without waiting for a link; the world's own
// setLighting (or ensureCapture, before the world is first drawn) captures. The boot's capture had the main thread
// wait about 1.2 s on those links on the HD 4000 laptop, before any other subsystem could start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createSky } from '../client/src/render/sky.js';
import { releasePmrem } from '../client/src/render/pmrem.js';
import { DEFAULT_LIGHTING } from '../shared/maps/builder.js';

const source = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const body = (text, start, end) => {
  const a = text.indexOf(start);
  assert.ok(a >= 0, `missing: ${start}`);
  const b = text.indexOf(end, a + start.length);
  return text.slice(a, b < 0 ? undefined : b);
};

/** A renderer as far as the sky's stand-in and warm-up touch it: the target it sets, and what it compiles. */
function fakeRenderer() {
  let target = null;
  const compiled = [];
  return {
    compiled,
    targets: [],
    getRenderTarget: () => target,
    setRenderTarget(t) {
      target = t;
      this.targets.push(t);
    },
    compileAsync(object, camera) {
      compiled.push({ object, camera, target });
      return Promise.resolve();
    },
    render() {
      throw new Error('the warm-up draws nothing');
    },
  };
}

test('three r187: PMREMGenerator.fromScene allocates its target with _setSize(size) then _allocateTarget(), the stand-in\'s own steps', () => {
  // Driven, not read: the real fromScene runs against a recording renderer and its own allocation
  // calls are the record (the stand-in in render/pmrem.js mirrors exactly these steps).
  const renderer = {
    coordinateSystem: THREE.WebGLCoordinateSystem,
    xr: { enabled: false },
    capabilities: { isWebGL2: true },
    outputColorSpace: THREE.SRGBColorSpace,
    getClearColor: (c) => c.setHex(0),
    getClearAlpha: () => 1,
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget() {},
    setClearColor() {},
    setClearAlpha() {},
    setViewport() {},
    setScissor() {},
    setScissorTest() {},
    clear() {},
    render() {},
  };
  const pmrem = new THREE.PMREMGenerator(/** @type {any} */ (renderer));
  const calls = [];
  const setSize = pmrem._setSize.bind(pmrem);
  pmrem._setSize = (size) => { calls.push(['_setSize', size]); return setSize(size); };
  const allocate = pmrem._allocateTarget.bind(pmrem);
  pmrem._allocateTarget = () => { calls.push(['_allocateTarget']); return allocate(); };
  const target = pmrem.fromScene(new THREE.Scene(), 0.04);
  assert.deepEqual(calls, [['_setSize', 256], ['_allocateTarget']], 'the default size the engine captures at, allocated next — the stand-in\'s steps');
  assert.ok(pmrem._ggxMaterial && pmrem._integrationMaterial, '_applyPMREM builds its two materials on first use');
  assert.equal(target.texture.isPMREMTexture, true);
  pmrem.dispose();
});

test('the stand-in has the captured environment\'s shape (a PMREM cube target: same size, mip levels, mapping), made once', () => {
  const renderer = fakeRenderer();
  const sky = createSky(/** @type {any} */ (renderer));
  try {
    const env = sky.standIn(DEFAULT_LIGHTING);
    const real = new THREE.PMREMGenerator(/** @type {any} */ (renderer));
    real._setSize(256);
    const shape = real._allocateTarget().texture;
    assert.equal(env.texture.isPMREMTexture, true);
    assert.equal(env.texture.mapping, shape.mapping);
    assert.deepEqual(env.texture.mipmaps, shape.mipmaps, 'the same mip levels: envMapMaxLod and envMapSize are program parameters');
    assert.equal(env.texture.type, shape.type);
    assert.equal(env.viewTexture, env.texture);
    assert.equal(sky.standIn(DEFAULT_LIGHTING).texture, env.texture, 'made once');
    assert.ok(env.intensity > 0 && Number.isFinite(env.intensity));
  } finally {
    releasePmrem(renderer);
  }
});

test('warmCapture asks for the lighting sky\'s, the studio\'s and the PMREM\'s two programs under a render target, draws nothing, and puts the caller\'s target back; once', async () => {
  const renderer = fakeRenderer();
  const before = { tag: 'scene target' };
  renderer.setRenderTarget(before);
  renderer.targets.length = 0;
  const sky = createSky(/** @type {any} */ (renderer));
  try {
    await sky.warmCapture();
    assert.equal(renderer.compiled.length, 4, renderer.compiled.map((c) => c.object.type).join(' '));
    for (const c of renderer.compiled) assert.ok(c.target && c.target !== before, 'compiled for a render target (linear, no tone mapping), as a capture draws');
    const materials = renderer.compiled.flatMap((c) => (c.object.isScene ? c.object.children.map((o) => o.material) : [c.object.material]));
    assert.ok(materials.every((m) => m && m.isShaderMaterial), 'every program of a capture');
    assert.equal(renderer.getRenderTarget(), before, 'the caller\'s target back');
    await sky.warmCapture();
    assert.equal(renderer.compiled.length, 4, 'once');
  } finally {
    releasePmrem(renderer);
  }
});

// Kept as a pin: createEngine() builds its own WebGLRenderer and post chain in init(), so there is
// no headless path into setLighting/ensureCapture (a renderer-injection seam would be needed).
test('engine wiring: every setLighting puts the capture off (the stand-in at first), and ensureCapture makes it before the world is first drawn (a frame that draws it, the match warm-up, warm frames)', () => {
  const engine = source('../client/src/render/index.js');
  const init = body(engine, '    init(context) {', '\n    setLighting,\n');
  assert.match(init, /setLighting\(DEFAULT_LIGHTING\);/);
  // Every setLighting puts the capture off (a world's load: its build no longer waits on the capture, nor on its
  // links at a warm boot); only ensureCapture, before the world is first drawn, captures.
  const setLighting = body(engine, 'function setLighting(preset, later = true) {', '\n  }\n');
  assert.match(setLighting, /const env = later \? sky\.standIn\(p\) : sky\.apply\(p, fogColor, sun\.color\);/);
  assert.match(setLighting, /capturePending = later;/);
  assert.match(setLighting, /if \(later\) sky\.warmCapture\(\);/);
  const ensure = body(engine, 'function ensureCapture() {', '\n  }\n');
  assert.match(ensure, /if \(capturePending && renderer && sky && !contextLost\) setLighting\(lighting, false\);/);
  assert.doesNotMatch(engine.replace(ensure, ''), /setLighting\([^)]*, false\)/, 'no other caller captures at once');
  const render = body(engine, '    render(dt, frame) {', 'renderer.render(scene, camera);');
  assert.ok(render.indexOf('if (drawWorld) ensureCapture();') >= 0 && render.indexOf('if (drawWorld) ensureCapture();') < render.indexOf('renderer.setRenderTarget(post.sceneTarget);'), 'before the frame draws the world');
  assert.match(body(engine, '    prepareScenes(onProgress) {', 'presets.pause();'), /ensureCapture\(\);/);
  assert.match(body(engine, '    warmFrames(n) {', '\n    },'), /ensureCapture\(\);/);
});
