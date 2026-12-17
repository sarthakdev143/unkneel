// The first-person layer's studio light (client/src/render/viewProbe.js, CONTRACT 9.4 "First-person
// layer"): its levels follow the map's sky, and it turns with the camera.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { viewProbeLevels, lockToCamera, VIEW_PROBE, VIEW_KEY_DIR } from '../client/src/render/viewProbe.js';
import { createSky } from '../client/src/render/sky.js';
import { releasePmrem } from '../client/src/render/pmrem.js';
import { DEFAULT_LIGHTING } from '../shared/maps/builder.js';

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

test('view probe: levels are the lighting sky\'s mean radiance shaped by the studio, in the sky\'s own units', () => {
  const E = 8.834;
  const L = viewProbeLevels(E, [0.6, 0.74, 1], [1, 0.85, 0.7]);
  const mean = E / Math.PI;
  assert.ok(Math.abs(lum(L.zenith) - mean * VIEW_PROBE.zenith) < 1e-9, 'zenith = mean x zenith factor (luminance)');
  assert.ok(Math.abs(lum(L.horizon) - mean * VIEW_PROBE.horizon) < 1e-9);
  // Twice the sky, twice every level.
  const L2 = viewProbeLevels(2 * E, [0.6, 0.74, 1], [1, 0.85, 0.7]);
  for (const k of Object.keys(L)) L[k].forEach((v, i) => assert.ok(Math.abs(L2[k][i] - 2 * v) < 1e-9, `${k} scales with the sky`));
  // The shape that makes a weapon read: key > band > zenith > horizon > ground near > ground far.
  assert.ok(lum(L.key) > lum(L.band) && lum(L.band) > lum(L.zenith) && lum(L.zenith) > lum(L.horizon));
  assert.ok(lum(L.horizon) > lum(L.groundNear) && lum(L.groundNear) > lum(L.groundFar) && lum(L.groundFar) > 0);
});

test('view probe: the sky keeps its hue, the ground and the key lean to the sun\'s', () => {
  const L = viewProbeLevels(5, [0.6, 0.74, 1], [1, 0.6, 0.3]);
  assert.ok(L.zenith[2] > L.zenith[0], 'a blue sky stays blue');
  // but muted: a black gun is not painted blue at noon or orange at dusk.
  const sat = (c) => (Math.max(...c) - Math.min(...c)) / Math.max(...c);
  const skyHue = [0.6, 0.74, 1];
  assert.ok(sat(L.zenith) < 0.75 * sat(skyHue), `the studio sky is less saturated than the lighting sky (${sat(L.zenith).toFixed(2)})`);
  const dusk = viewProbeLevels(5, [1, 0.7, 0.5], [1, 0.45, 0.15]);
  assert.ok(sat(dusk.key) < 0.75 * sat([1, 0.45, 0.15]), 'and the key less than a dusk sun');
  assert.ok(L.key[0] / L.key[2] > L.zenith[0] / L.zenith[2], 'the key is warmer than the sky');
  assert.ok(L.groundNear[0] / L.groundNear[2] > L.zenith[0] / L.zenith[2], 'the ground under a low orange sun is warmer than the sky');
  assert.ok(L.groundNear[0] / L.groundNear[2] > L.key[0] / L.key[2], 'and warmer than the key (it is lit by the sun)');
});

test('view probe: nonsense in, a finite grey studio out', () => {
  for (const [E, sky, sun] of [[NaN, [NaN, 1, 1], undefined], [0, [0, 0, 0], [0, 0, 0]], [-3, null, null]]) {
    const L = viewProbeLevels(E, sky, sun);
    for (const k of Object.keys(L)) for (const v of L[k]) assert.ok(Number.isFinite(v) && v >= 0, `${k} finite`);
  }
});

test('view probe: locked to the camera, a camera-space direction samples the same studio texel whichever way the camera faces', () => {
  const euler = new THREE.Euler();
  const m = new THREE.Matrix4();
  const rot = new THREE.Matrix3();
  const q = new THREE.Quaternion();
  const key = new THREE.Vector3().fromArray(VIEW_KEY_DIR);
  for (const [yaw, pitch, roll] of [[0, 0, 0], [1.3, -0.4, 0.1], [-2.7, 0.9, -0.2], [3.1, 0.2, 0.6]]) {
    q.setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
    lockToCamera(q, euler);
    // three r187 (WebGLMaterials): envMapRotation = transpose(rotation of the Euler), applied to the world direction.
    rot.setFromMatrix4(m.makeRotationFromEuler(euler)).transpose();
    const world = key.clone().applyQuaternion(q);
    const sampled = world.applyMatrix3(rot);
    assert.ok(sampled.distanceTo(key) < 1e-6, `yaw ${yaw} pitch ${pitch}: the key stays where the studio put it`);
  }
});

/**
 * A renderer as far as createSky/apply touch it (the same shape as tests/render-sky-baked.test.js), plus
 * what the studio capture draws: the studio scene's material, render target and render count, so the
 * studio's own capture can be read back without WebGL.
 */
function fakeRenderer({ floatReadback = true } = {}) {
  let target = null;
  const targets = new Set();
  const studio = { renders: 0, material: null, target: null };
  const renderer = {
    studio,
    targets,
    coordinateSystem: THREE.WebGLCoordinateSystem,
    reversedDepthBuffer: false,
    isWebGLRenderer: false,
    xr: { enabled: true },
    autoClear: false,
    autoClearColor: false,
    autoClearDepth: false,
    autoClearStencil: false,
    extensions: { has: (name) => floatReadback && name === 'EXT_color_buffer_float' },
    getRenderTarget: () => target,
    setRenderTarget(t) {
      target = t;
      if (t) targets.add(t);
    },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (c) => c,
    clear() {},
    render(scene) {
      scene.traverse((o) => {
        if (!o.isMesh || !o.material?.uniforms?.uZenith) return;
        studio.renders++;
        studio.material = o.material;
        studio.target = target;
      });
    },
    readRenderTargetPixels(t, x, y, w, h, buf) {
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = 0.4;
        buf[i + 1] = 0.5;
        buf[i + 2] = 0.6;
      }
    },
  };
  return renderer;
}

const BAKED = { irradiance: 4, median: 0.1, rgb: [1, 2, 3] };
const fog = () => new THREE.Color(0.5, 0.55, 0.6);
const bakedPreset = () => ({ ...DEFAULT_LIGHTING, skyMeasured: BAKED });
const watchDispose = (thing) => {
  const state = { count: 0 };
  thing.addEventListener('dispose', () => state.count++);
  return state;
};
/** The capture target a texture was returned from (the PMREM target apply() hands out). */
const targetOf = (renderer, texture) => [...renderer.targets].filter((t) => t.texture === texture);
/** The studio levels the sky's numbers say it should be (viewProbeLevels of the measured sky and the sun). */
const studioLevels = (sky, sunRgb) => viewProbeLevels(sky.last.irradiance, [...sky.irradianceRgb], sunRgb);
const studioGot = (material) => ({
  zenith: material.uniforms.uZenith.value.toArray(),
  horizon: material.uniforms.uHorizon.value.toArray(),
  band: material.uniforms.uBand.value.toArray(),
  groundNear: material.uniforms.uGroundNear.value.toArray(),
  groundFar: material.uniforms.uGroundFar.value.toArray(),
  key: material.uniforms.uKey.value.toArray(),
});
const assertLevels = (material, want, label) => {
  const got = studioGot(material);
  for (const k of Object.keys(want)) {
    assert.equal(got[k].length, want[k].length, `${label}: ${k} channels`);
    got[k].forEach((v, i) => assert.ok(Math.abs(v - want[k][i]) < 1e-6, `${label}: ${k}[${i}] = sky x studio (${v} vs ${want[k][i]})`));
  }
};

test('view probe wiring: sky.apply captures a studio of its own, levelled from the sky and tinted by the sun, and hands it out as viewTexture', () => {
  const r = fakeRenderer();
  const sky = createSky(r);
  const sun = new THREE.Color(1, 0.5, 0.2);
  const env = sky.apply(bakedPreset(), fog(), sun);

  assert.ok(r.studio.renders >= 6, 'the studio sphere was drawn into its capture');
  assert.ok(r.studio.target, 'into a capture target of its own');
  assert.ok(env.viewTexture?.isTexture, 'apply hands out a studio texture');
  assert.notEqual(env.viewTexture, env.texture, 'the studio is not the world sky');
  assert.equal(env.viewTexture.mapping, env.texture.mapping, 'a PMREM capture like the sky');
  assert.equal(targetOf(r, env.viewTexture).length, 1, 'viewTexture is a capture the renderer made');
  assertLevels(r.studio.material, studioLevels(sky, [sun.r, sun.g, sun.b]), 'warm sun');

  // A different sun tints the studio, and each apply captures it again.
  const sun2 = new THREE.Color(0.3, 0.5, 1);
  const env2 = sky.apply(bakedPreset(), fog(), sun2);
  assert.notEqual(env2.viewTexture, env.viewTexture, 'each apply captures a fresh studio');
  assertLevels(r.studio.material, studioLevels(sky, [sun2.r, sun2.g, sun2.b]), 'cool sun');
  releasePmrem(r, true);
});

test('view probe wiring: a sky it could not measure levels the studio from the grey fallback, not from nothing', () => {
  const r = fakeRenderer({ floatReadback: false });
  const sky = createSky(r);
  const sun = new THREE.Color(1, 0.6, 0.3);
  const env = sky.apply({ ...DEFAULT_LIGHTING, skyMeasured: undefined }, fog(), sun);

  assert.equal(sky.last.measured, false);
  assert.ok(env.viewTexture?.isTexture);
  // The last measured rgb may be stale from another sky: the unmeasured fallback uses the grey hue.
  assertLevels(r.studio.material, viewProbeLevels(sky.last.irradiance, [0.6, 0.74, 1], [sun.r, sun.g, sun.b]), 'fallback studio');
  releasePmrem(r, true);
});

test('view probe wiring: the sky\'s stand-in hands out a studio texture too (coldstart)', () => {
  const r = fakeRenderer();
  const sky = createSky(r);
  const stand = sky.standIn(DEFAULT_LIGHTING);
  assert.ok(stand.viewTexture?.isTexture, 'the stand-in has a studio for the first-person layer');
  assert.equal(stand.viewTexture, stand.texture, 'the stand-in serves the studio and the world until ensureCapture');
  assert.equal(stand.viewTexture.isRenderTargetTexture, true, 'a render target texture like the captured studio');
  releasePmrem(r, true);
});

test('view probe wiring: sky.forget drops the studio without deleting it, and the next apply captures a fresh one', () => {
  const r = fakeRenderer();
  const sky = createSky(r);
  const env = sky.apply(bakedPreset(), fog());
  const material = watchDispose(r.studio.material);
  const target = watchDispose(targetOf(r, env.viewTexture)[0]);

  sky.forget();
  assert.equal(material.count, 0, 'a lost context drops the studio program without disposing it');
  assert.equal(target.count, 0, 'and its target without deleting it');

  const env2 = sky.apply(bakedPreset(), fog());
  assert.notEqual(env2.viewTexture, env.viewTexture, 'a fresh studio capture after the loss');
  assert.equal(material.count, 0, 'the pre-loss studio is still not disposed');
  assert.equal(target.count, 0);
  releasePmrem(r, true);
});

test('view probe wiring: sky.dispose frees the studio\'s program and capture target', () => {
  const r = fakeRenderer();
  const sky = createSky(r);
  const env = sky.apply(bakedPreset(), fog());
  const material = watchDispose(r.studio.material);
  const target = watchDispose(targetOf(r, env.viewTexture)[0]);

  sky.dispose();
  assert.equal(material.count, 1, 'the studio material is disposed with the sky');
  assert.equal(target.count, 1, 'and the studio target');
});

// The engine-level wiring has no WebGL-free entry point: createEngine() builds its own WebGLRenderer in
// init() and its post chain, shadow rig and preset compiles all need a real GL context, so these two
// stay source pins on the engine's own calls. Each fails if its line goes back to what main had. Seam
// needed for a behavioural version: a renderer injected into engine.init (or an extracted, exported
// `applyEnvironment(scene, viewScene, env)` for the first and an update seam for the second; the order
// of two independent assignments is only observable through source order or a call-order spy anyway).
const source = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const body = (text, start, end) => {
  const i = text.indexOf(start);
  assert.ok(i >= 0, `found ${start}`);
  const j = text.indexOf(end, i + start.length);
  return text.slice(i, j < 0 ? undefined : j);
};

test('view probe wiring: setLighting gives the first-person scene the studio texture, and the sun colour to tint it', () => {
  const engine = source('../client/src/render/index.js');
  const setLighting = body(engine, 'function setLighting(', '\n  }\n');
  // (Or the stand-in, at engine init only: coldstart, tests/render-sky-standin.)
  assert.match(setLighting, /const env = later \? sky\.standIn\(p\) : sky\.apply\(p, fogColor, sun\.color\);/);
  assert.match(setLighting, /viewScene\.environment = env\.viewTexture \|\| env\.texture;/, 'the view scene takes the studio, not the world sky');
  assert.doesNotMatch(setLighting, /viewScene\.environment = env\.texture;/);
});

test('view probe wiring: every engine update turns the studio with the camera, after the view camera took its pose', () => {
  const engine = source('../client/src/render/index.js');
  const update = body(engine, '    update(dt, frame) {', '\n    render(dt, frame) {');
  const copy = update.indexOf('viewCamera.quaternion.copy(camera.quaternion);');
  const lock = update.indexOf('lockToCamera(camera.quaternion, viewScene.environmentRotation);');
  assert.ok(copy >= 0 && lock > copy, 'lockToCamera runs in update, after the view camera copies the pose');
});
