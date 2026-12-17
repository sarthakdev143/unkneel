// M13 flashlight: the reserved beam slot in the light pool — owned means flashes never take
// it and its intensity never decays; releasing restores a plain flash slot. Plus the threat
// flicker formula and the Low point-style placement.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLightPool, DYNAMIC_LIGHTS } from '../client/src/render/lightPool.js';
import { createFlashlight, flickerScale, beamUpdate } from '../client/src/render/flashlight.js';
import { createSettings } from '../client/src/core/settings.js';

function pool() {
  const scene = new THREE.Scene();
  const view = new THREE.Scene();
  const lights = createLightPool(scene, view);
  lights.setLimits(6, 3);
  return lights;
}

test('beam: owning the slot excludes it from flash allocation and decay', () => {
  const lights = pool();
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(0, 1.6, 0);
  lights.setBeam(true, 0, 1.6, 0, 0, 0, -1, false, 1);
  assert.equal(lights.dynamics[0].light.intensity, 3.2);
  const slot0 = lights.dynamics[0];
  assert.equal(slot0.light.intensity, 3.2);
  assert.equal(slot0.light.distance, 22);
  assert.equal(slot0.light.angle, Math.PI / 6.5);
  assert.equal(slot0.light.castShadow, false);
  // Several flashes: none may land on slot 0 while the beam owns it.
  for (let i = 0; i < 6; i++) lights.flash(1, 1, 1, 0xffaa00, 100, 10, 0.2);
  assert.equal(slot0.light.intensity, 3.2, 'beam intensity untouched by flashes');
  lights.update(0.5, 10, cam);
  assert.equal(slot0.light.intensity, 3.2, 'beam does not decay');
  // UV widens and cools it.
  lights.setBeam(true, 0, 1.6, 0, 0, 0, -1, true, 0.5);
  assert.equal(slot0.light.intensity, 2.6, '5.2 at half flicker scale');
  assert.equal(slot0.light.distance, 34);
  assert.ok(slot0.light.angle > Math.PI / 6.5);
  // Release restores a plain flash slot.
  lights.setBeam(false, 0, 0, 0, 0, 0, -1, false, 1);
  assert.equal(lights.dynamics[0].duration >= lights.dynamics[0].age, true);
  assert.equal(slot0.light.intensity, 0);
  assert.equal(slot0.light.angle, Math.PI);
  lights.flash(2, 1, 2, 0xffffff, 50, 8, 0.3);
  const lit = lights.dynamics.filter((d) => d.light.intensity > 0);
  assert.ok(lit.length >= 1, 'the released slot flashes again');
});

test('beam: on the one-slot Low preset a flash is sprite-only while the beam is owned', () => {
  const lights = pool();
  const cam = new THREE.PerspectiveCamera();
  lights.setLimits(2, 1);
  lights.setBeam(true, 0, 1.6, 0, 0, 0, -1, false, 1);
  const before = lights.dynamics[0].light.intensity;
  lights.flash(1, 1, 1, 0xffaa00, 100, 10, 0.2);
  assert.equal(lights.dynamics[0].light.intensity, before);
  lights.update(0.1, 1, cam);
  assert.equal(lights.dynamics[0].light.intensity, before);
  assert.ok(DYNAMIC_LIGHTS >= 1);
});

test('flicker: calm beyond 6 m, stuttering inside it, never below 0.25', () => {
  assert.equal(flickerScale(0, Infinity), 1);
  assert.equal(flickerScale(1.3, 6), 1, 'at exactly 6 m there is no threat');
  let sawDip = false;
  for (let t = 0; t < 3; t += 0.005) {
    const v = flickerScale(t, 2);
    assert.ok(v === 1 || v === 0.25, `flicker is binary, got ${v}`);
    if (v === 0.25) sawDip = true;
  }
  assert.ok(sawDip, 'close threat stutters at some phase');
});

test('reduced flashes: the setting steadies the beam flicker; default off; invalid falls back', () => {
  const settings = createSettings({});
  assert.equal(settings.get('reducedFlashes'), false, 'off unless the player turns it on');
  const calls = [];
  const lights = { setBeam: (...a) => calls.push(a) };
  const fl = createFlashlight(lights, null);
  const dyn = { pvpBeam: false, t: 0 };
  const ctx = {
    engine: { setBeam: (...a) => calls.push(a), getQuality: () => ({ preset: 'medium' }) },
    game: {
      getLocalState: () => ({ alive: true, x: 0, y: 0, z: 0, crouchT: 0, yaw: 0, pitch: 0, perks: 0 }),
      getZombiesState: () => ({ enemies: [{ x: 0, y: 0, z: -2 }] }),
    },
    settings,
  };
  // t = 0.05 s with a threat 2 m away is a flicker dip (scale 0.25).
  dyn.t = 0;
  beamUpdate(ctx, fl, dyn, true, 0.05);
  assert.equal(calls.at(-1)[8], 0.25, 'default: flickers with threat');
  settings.set('reducedFlashes', true);
  assert.equal(settings.get('reducedFlashes'), true);
  dyn.t = 0;
  beamUpdate(ctx, fl, dyn, true, 0.05);
  assert.equal(calls.at(-1)[8], 1, 'reduced flashes: steady at the same dip');
  settings.set('reducedFlashes', 'yes');
  assert.equal(settings.get('reducedFlashes'), false, 'anything but a boolean is the default');
  assert.equal(settings.defaults.reducedFlashes, false);
  fl.dispose();
});

test('controller: Low places the point spot ahead by the clear distance, High at the eye', () => {
  const calls = [];
  const lights = { setBeam: (...a) => calls.push(a) };
  const fl = createFlashlight(lights, null);
  fl.set({ enabled: true, x: 0, y: 1.6, z: 0, dx: 0, dy: 0, dz: -1, uv: false, t: 0, minDist: Infinity, clearDist: 2, low: true });
  const low = calls.at(-1);
  assert.equal(low[0], true);
  assert.equal(low[2], 1.6);
  assert.equal(low[3], -2, 'two metres ahead: the clear distance wins');
  assert.equal(low[9], true, 'point style on Low');
  fl.set({ enabled: true, x: 0, y: 1.6, z: 0, dx: 0, dy: 0, dz: -1, uv: true, t: 0, minDist: Infinity, clearDist: 2, low: false });
  const hi = calls.at(-1);
  assert.equal(hi[3], 0, 'High is planted at the eye');
  assert.equal(hi[7], true, 'UV perk reaches the pool');
  fl.release();
  assert.equal(calls.at(-1)[0], false);
  fl.dispose();
});
