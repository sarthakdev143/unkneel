// M13 zombie rigs and scene: six kinds on the shared skeleton, triangle budgets, poses ride
// the snapshot flags, the pool interpolates adjacent samples and returns slots on absence,
// the Phantom's screen-door coverage follows the server's reveal flag.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ZOMBIE_KINDS, zombieGeometry, zombieMaterial, createZombieRig, poseZombie, resetPose } from '../client/src/models/character/zombie.js';
import { createZombieScene } from '../client/src/entities/zombies.js';
import { B } from '../client/src/models/character/rig.js';
import { ZOMBIE_CUES } from '../shared/constants.js';

function tris(geo) {
  return Math.floor((geo.index ? geo.index.count : geo.getAttribute('position').count) / 3);
}
function boneX(rig, bone) {
  const e = new THREE.Euler().setFromQuaternion(rig.bones[bone].quaternion, 'XYZ');
  return e.x;
}

test('geometry: every kind fits the LOD triangle budgets and carries skin + UV', () => {
  for (const kind of ZOMBIE_KINDS) {
    const near = zombieGeometry(kind, 0);
    const far = zombieGeometry(kind, 1);
    assert.ok(tris(near) <= (kind === 'undertaker' ? 9000 : 6000), `${kind} near ${tris(near)}`);
    assert.ok(tris(far) <= 1400, `${kind} far ${tris(far)}`);
    assert.ok(tris(near) > tris(far), `${kind}: near is richer than far`);
    for (const geo of [near, far]) {
      assert.ok(geo.getAttribute('skinIndex'), `${kind} skinned`);
      assert.ok(geo.getAttribute('skinWeight'), `${kind} weights`);
      assert.ok(geo.getAttribute('uv'), `${kind} has UVs`);
      assert.ok(geo.getAttribute('position').count > 0);
    }
  }
});

test('pose: windup raises both arms, slam warn higher, fall drops the pelvis, reset restores bind', () => {
  const mat = zombieMaterial('shambler', null);
  const rig = createZombieRig('shambler', 0, mat);
  poseZombie(rig, 0, 1, 'walk');
  const walkX = boneX(rig, B.UPARM_L);
  poseZombie(rig, 0, 1, 'windup');
  const windX = boneX(rig, B.UPARM_L);
  poseZombie(rig, 0, 1, 'slamwarn');
  const slamX = boneX(rig, B.UPARM_L);
  assert.ok(windX > walkX + 0.5, `windup ${windX.toFixed(2)} > walk ${walkX.toFixed(2)}`);
  assert.ok(slamX > windX, `slam ${slamX.toFixed(2)} > windup ${windX.toFixed(2)}`);
  const pelvisY = rig.bones[B.PELVIS].position.y;
  poseZombie(rig, 0, 0, 'fall', 1);
  assert.ok(rig.bones[B.PELVIS].position.y < pelvisY - 0.5, 'the fall drops the pelvis');
  resetPose(rig);
  assert.ok(Math.abs(boneX(rig, B.UPARM_L)) < 1e-9);
  assert.equal(rig.bones[B.PELVIS].position.y, pelvisY);
});

function fakeCtx(state) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.6, 0);
  return {
    ctx: {
      engine: {
        scene,
        camera,
        getQuality: () => ({ preset: 'medium' }),
        pulseSunCalls: 0,
        pulseSun() { this.pulseSunCalls++; },
      },
      game: { getZombiesState: () => state.current },
    },
    state,
    scene,
  };
}

function row(id, kind, x, z, flags = 1, hp = 50) {
  return { id, zombieKind: kind, x, y: 0, z, yaw: 0, hp, flags, actionUntil: 0 };
}

test('scene: rows appear interpolated, absence returns the slot, boss arrival pulses once', () => {
  const state = { current: null };
  const { ctx } = fakeCtx(state);
  const zs = createZombieScene(ctx);
  zs.onMatchStart();
  state.current = { enemies: [row(7, 'shambler', 0, -6), row(9, 'undertaker', 3, -8, 1, 3200)], cues: [], clouds: [] };
  zs.update(1 / 60);
  const slots = zs._slots();
  const taken = slots.filter((s) => s.seen);
  assert.equal(taken.length, 2);
  assert.ok(taken.every((s) => s.rig && s.rig.object.visible));
  assert.equal(ctx.engine.pulseSunCalls, 1, 'the boss entrance thunders once');
  zs.update(1 / 60);
  assert.equal(ctx.engine.pulseSunCalls, 1, 'and not again while he stands there');
  // The shambler is confirmed absent: shambler slot freed, undertaker stays.
  state.current = { enemies: [row(9, 'undertaker', 3, -8, 1, 3200)], cues: [], clouds: [] };
  zs.update(1 / 60);
  assert.equal(slots.filter((s) => s.seen).length, 1);
  assert.equal(slotOf(slots, 7).seen, false);
  // No Graveyard state at all: everything hides.
  state.current = null;
  zs.update(1 / 60);
  assert.equal(zs.object.visible, false);
  zs.dispose();
});

function slotOf(slots, id) {
  return slots.find((s) => s.id === id && s.seen) || slots.find((s) => s.id === id);
}

test('scene: a windup-flagged row poses the attack, a revealed Phantom gets full coverage', () => {
  const state = { current: null };
  const { ctx } = fakeCtx(state);
  const zs = createZombieScene(ctx);
  state.current = {
    enemies: [
      row(3, 'shambler', 0, -4, 1 | 2),
      row(4, 'phantom', 2, -5, 1 | 64),
      row(5, 'phantom', -2, -5, 1),
    ],
    cues: [],
    clouds: [],
  };
  zs.update(1 / 60);
  zs.update(1 / 60);
  const slots = zs._slots();
  const shambler = slots.find((s) => s.seen && s.id === 3);
  assert.ok(boneX(shambler.rig, B.UPARM_L) > 1.5, 'windup arms are up');
  const revealed = slots.find((s) => s.seen && s.id === 4);
  const hidden = slots.find((s) => s.seen && s.id === 5);
  assert.equal(revealed.material.userData.coverage, 0.95);
  assert.equal(hidden.material.userData.coverage, 0.12);
  assert.notEqual(revealed.material, hidden.material, 'no shared material mutation between Phantoms');
  // A zkill cue collapses the actor briefly.
  const zk = ZOMBIE_CUES.indexOf('zkill');
  state.current = {
    enemies: [row(3, 'shambler', 0, -4, 1)],
    cues: [{ id: 1, tick: 0, code: zk, entity: 3, by: 0, x: 0, y: 0, z: -4, value: 0 }],
    clouds: [],
  };
  zs.update(1 / 60);
  assert.ok(shambler.falling > 0, 'zkill starts the collapse');
  zs.dispose();
});
