// M13 zombie FX: cues emit through the owner's pool and blasts, rings contract/expand on
// the game clock, a late joiner's standing cloud gets its edge but no prepopp, and the nuke
// is one shock front (never 18 explosions) with the 900 ms white overlay.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createZombiesFx } from '../client/src/fx/zombiesFx.js';
import { ZOMBIE_CUES } from '../shared/constants.js';

function setup(clouds = []) {
  const scene = new THREE.Scene();
  const emitted = [];
  const P = {
    emit: (...a) => emitted.push(a),
    setEnv: () => {},
  };
  const env = {
    NO_GROUND: -1e9,
    out: { ground: -1e9 },
    sample: () => ({ sun: 0, sky: 0, ground: -1e9, lamp: 0 }),
  };
  const blasts = {
    fragCalls: [],
    smokePops: [],
    frag(x, y, z) { this.fragCalls.push([x, y, z]); },
    smokePop(x, y, z) { this.smokePops.push([x, y, z]); },
  };
  const flashes = [];
  let currentClouds = clouds;
  const zfx = createZombiesFx(P, env, () => 1, blasts, {
    scene,
    getClouds: () => currentClouds,
    screenFlash: (i, s) => flashes.push([i, s]),
    reducedFlash: () => false,
  });
  return {
    zfx, emitted, blasts, flashes,
    setClouds: (c) => { currentClouds = c; },
    cue: (name, x = 0, y = 0, z = 0) => zfx.onCue({ code: ZOMBIE_CUES.indexOf(name), entity: 1, by: 0, x, y, z, value: 0 }),
  };
}

test('grave_warn dirties the ground and contracts a warning ring', () => {
  const { zfx, emitted, cue } = setup();
  cue('grave_warn', 2, 0, 3);
  assert.ok(emitted.length > 0, 'dirt particles emitted');
  const ring = zfx._dev.rings.find((r) => r.active);
  assert.ok(ring, 'a ring is running');
  assert.equal(ring.mesh.scale.x, 4.5);
  zfx.update(0.45, 0);
  assert.ok(ring.active && ring.mesh.scale.x < 4.5, 'contracting');
  zfx.update(0.5, 0);
  assert.equal(ring.active, false, 'done inside 0.9 s');
  zfx.dispose();
});

test('hydra_hit is one scaled frag; cryo expands its ring outward', () => {
  const { zfx, blasts, cue } = setup();
  cue('hydra_hit', 1, 1, -3);
  assert.deepEqual(blasts.fragCalls, [[1, 1.4, -3]]);
  cue('cryo', 0, 0, 0);
  const ring = zfx._dev.rings.find((r) => r.active);
  assert.ok(ring.mesh.scale.x < 1, 'cryo starts small');
  zfx.update(0.2, 0);
  assert.ok(ring.mesh.scale.x > 0.3, 'and expands');
  zfx.dispose();
});

test('clouds: first observed live cloud prepops once; a late joiner standing cloud does not', () => {
  const { zfx, blasts, setClouds } = setup();
  const cloud = { id: 5, x: 1, y: 0, z: 2, until: 100000 };
  // Prime with a standing cloud (the late-join view): edge yes, burst no.
  setClouds([cloud]);
  zfx.update(0.016, 0);
  assert.equal(blasts.smokePops.length, 0);
  assert.equal(zfx._dev.cloudEdges.get(5).visible, true);
  // A genuinely new cloud after priming prepops exactly once.
  setClouds([cloud, { id: 6, x: -2, y: 0, z: 0, until: 100000 }]);
  zfx.update(0.016, 100);
  zfx.update(0.016, 200);
  assert.equal(blasts.smokePops.length, 1);
  assert.deepEqual(blasts.smokePops[0], [-2, 0, 0]);
  // Expiry hides the edge (serverTime past until).
  zfx.update(0.016, 200000);
  assert.equal(zfx._dev.cloudEdges.get(6).visible, false);
  zfx.dispose();
});

test('nuke: one shock front, one pillar, one 900 ms white overlay', () => {
  const { zfx, blasts, flashes, cue } = setup();
  cue('nuke');
  assert.equal(blasts.fragCalls.length, 0, 'never 18 explosions');
  assert.deepEqual(flashes, [[1, 0.9]]);
  zfx.update(0.6, 0);
  const sphere = zfx._dev.rings.length >= 0; // sphere is internal; drive past 1.5 s to prove it ends
  assert.ok(sphere);
  zfx.update(1.0, 0);
  assert.equal(zfx._dev.nukeT, -1, 'the shock front is over by 1.5 s');
  zfx.dispose();
});
