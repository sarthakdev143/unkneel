// The first-person layer's studio light (client/src/render/viewProbe.js, CONTRACT 9.4 "First-person
// layer"): its levels follow the map's sky, and it turns with the camera.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { viewProbeLevels, lockToCamera, VIEW_PROBE, VIEW_KEY_DIR } from '../client/src/render/viewProbe.js';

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

// The wiring has no WebGL-free entry point (the engine and the sky need a renderer), so these pin the
// calls in the source: each fails if its line goes back to what main had.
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

test('view probe wiring: the sky builds, hands out, forgets and disposes the studio with its own environment', () => {
  const sky = source('../client/src/render/sky.js');
  assert.match(sky, /const viewProbe = createViewProbe\(renderer\);/);
  const apply = body(sky, '    apply(preset, fogColor, sunColor) {', '\n    },\n');
  assert.match(apply, /const viewTexture = viewProbe\.apply\(viewProbeLevels\(irradiance, last\.measured \? measuredRgb : \[0\.6, 0\.74, 1\], sun\)\);/);
  assert.match(apply, /return \{ texture: next\.texture, viewTexture, intensity, irradiance, measured: last\.measured \};/);
  assert.match(body(sky, '    forget() {', '\n    },\n'), /viewProbe\.forget\(\);/, 'a lost context drops it without deleting');
  assert.match(body(sky, '    dispose() {', '\n    },\n'), /viewProbe\.dispose\(\);/);
});
