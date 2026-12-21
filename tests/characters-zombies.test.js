// M13 zombie rigs and scene: six kinds on the shared skeleton, triangle budgets, poses ride
// the snapshot flags, the pool interpolates adjacent samples and returns slots on absence,
// the Phantom's screen-door coverage follows the server's reveal flag.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ZOMBIE_KINDS, zombieGeometry, zombieMaterial, createZombieRig, poseZombie, resetPose } from '../client/src/models/character/zombie.js';
import { createZombieScene } from '../client/src/entities/zombies.js';
import { B } from '../client/src/models/character/rig.js';
import { ZOMBIE_CAP, ZOMBIE_CUES } from '../shared/constants.js';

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

test('pose: the shins carry the knee bend and fold on the fall, not the leaf knee helper (CRITIQUE 9.2)', () => {
  const mat = zombieMaterial('shambler', null);
  const rig = createZombieRig('shambler', 0, mat);
  // Mid-cycle with the left thigh forward (s = 1): the left shin bends (negative X folds the heel
  // toward the body) more than the support leg's shamble bend.
  poseZombie(rig, Math.PI / 2, 1, 'walk');
  const shinL = boneX(rig, B.SHIN_L);
  const shinR = boneX(rig, B.SHIN_R);
  assert.ok(shinL < -0.1, `the swinging leg's shin bends (${shinL.toFixed(2)})`);
  assert.ok(shinR < 0 && shinR > shinL, `the support leg keeps a slight bend above it (${shinR.toFixed(2)})`);
  assert.ok(Math.abs(boneX(rig, B.KNEE_L)) < 1e-9, 'the leaf knee helper is no longer the (unused) bend');
  // The fall folds both shins hard: the legs tuck under the dropping body instead of piercing the floor.
  poseZombie(rig, 0, 0, 'fall', 1);
  assert.ok(boneX(rig, B.SHIN_L) < -0.9, `the fall folds the left shin (${boneX(rig, B.SHIN_L).toFixed(2)})`);
  assert.ok(boneX(rig, B.SHIN_R) < -1.2, `the fall folds the right shin (${boneX(rig, B.SHIN_R).toFixed(2)})`);
});

test('Tier 2.5b: every zombie kind wears a blob contact shadow sized to its body', () => {
  const worldR = (kind) => {
    const rig = createZombieRig(kind, 0, zombieMaterial(kind, null));
    const blob = rig.object.getObjectByName('blob-shadow');
    assert.ok(blob, `${kind}: blob present`);
    assert.equal(blob.castShadow, false, `${kind}: blob casts nothing`);
    return blob.scale.x * rig.object.scale.x;
  };
  for (const kind of ZOMBIE_KINDS) {
    const r = worldR(kind);
    assert.ok(r >= 0.45 && r <= 1.0, `${kind}: world radius ${r.toFixed(2)}`);
  }
  assert.ok(worldR('undertaker') > worldR('shambler') + 0.15, 'the boss blob is wider than a shambler\'s');
  assert.ok(worldR('bloater') > worldR('shambler'), 'the bloater blob is wider than a shambler\'s');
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

test('scene: the interp span is the measured snapshot interval, not twice the render dt (CRITIQUE 9.2)', () => {
  const state = { current: null };
  const { ctx } = fakeCtx(state);
  const zs = createZombieScene(ctx);
  zs.onMatchStart();
  state.current = { enemies: [row(1, 'shambler', 0, -6)], cues: [] };
  zs.update(0.05); // first snapshot at renderClock 0.05: no previous gap to measure yet
  state.current = { enemies: [row(1, 'shambler', 1, -6)], cues: [] }; // a fresh snapshot object
  zs.update(0.05); // 0.05 s of render time later: the gap is measured as 0.05
  const s = slotOf(zs._slots(), 1);
  // Twice the 0.05 render dt would be 0.1; the snapshot gap is 0.05. The span must be the gap.
  assert.ok(Math.abs(s.span - 0.05) < 1e-6, `span is the 0.05 s snapshot gap, not 2x the render dt: ${s.span}`);
  zs.dispose();
});

test('scene: repeated entrants reuse their slot without accumulating rigs or bone textures', () => {
  const state = { current: null };
  const { ctx } = fakeCtx(state);
  const zs = createZombieScene(ctx);
  const update = (enemies) => {
    state.current = { enemies, cues: [] };
    zs.update(1 / 60);
  };

  update([row(1, 'shambler', 0, -6)]);
  const original = zs.object.children[0];
  const skeleton = zs._slots()[0].rig.mesh.skeleton;
  const boneTexture = skeleton.computeBoneTexture().boneTexture;
  let texturesDisposed = 0;
  boneTexture.addEventListener('dispose', () => { texturesDisposed++; });
  update([]);
  update([row(2, 'shambler', 0, -15)]);
  assert.deepEqual(zs.object.children.map((o) => o.uuid), [original.uuid], 'same kind reuses the existing rig');
  assert.equal(texturesDisposed, 0, 'the reused skeleton keeps its texture');

  const others = Array.from({ length: ZOMBIE_CAP - 1 }, (_, i) => row(10 + i, 'shambler', 0, -16));
  update([row(2, 'shambler', 0, -15), ...others]);
  update([row(3, 'phantom', 0, -6), ...others]);
  assert.equal(zs.object.children.length, ZOMBIE_CAP, 'a full pool replaces the vacant rig instead of growing');
  assert.equal(texturesDisposed, 1, 'replaced rig releases its bone texture');
  const phantomRig = zs._slots()[0].rig;
  const phantom = phantomRig.mesh.skeleton.computeBoneTexture();
  const material = phantomRig.mesh.material;
  let materialsDisposed = 0;
  material.addEventListener('dispose', () => { materialsDisposed++; });
  update([row(4, 'shambler', 0, -6), ...others]);
  assert.equal(phantom.boneTexture, null, 'the outgoing Phantom releases its skeleton');
  assert.equal(materialsDisposed, 0, 'the scene retains the warmed Phantom material');
  update([row(5, 'phantom', 0, -6), ...others]);
  assert.equal(zs._slots()[0].rig.mesh.material, material, 'a later Phantom reuses the warmed material');
  zs.dispose();
  assert.equal(materialsDisposed, 1, 'scene disposal releases the retained material');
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
  assert.equal(revealed.rig.mesh.material.userData.coverage, 0.95);
  assert.equal(hidden.rig.mesh.material.userData.coverage, 0.12);
  assert.notEqual(revealed.rig.mesh.material, hidden.rig.mesh.material, 'Phantoms select a material without overriding another actor');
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
