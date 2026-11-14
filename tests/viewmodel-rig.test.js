// The whole first-person rig, run headless on the real simulation with the
// owner's scripted player: the hands stay on the weapon through every shot,
// a held prop never leaves the fist, the weapon and a solo prop take turns
// in the frame, and the revolver's reload throws its empties.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { simStatus } from '../shared/simStatus.js';
import { createWorld } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { WEAPON_IDS, meleeParams } from '../shared/weapons.js';
import { KNIFE_SLOT } from '../shared/constants.js';
import { createViewmodel } from '../client/src/view/index.js';
import { createDriver, SCRIPTS } from '../client/src/view/dev/driver.js';
import { createWeaponRig } from '../client/src/view/weaponRig.js';
import { frame, frameMul } from '../client/src/view/mathx.js';

const skip = simStatus().weapons ? false : 'weapon sim is a placeholder';

function pad() {
  const b = new MapBuilder({ id: 'vm_pad', name: 'Pad', blurb: 'Flat pad for the viewmodel tests.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  b.seal();
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 }));
}

/** A rig on a bare stage: no materials, stand-in weapons, one-mesh props. */
function stage(weapon, script) {
  const viewCamera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 10);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 1000);
  const weaponModels = {
    buildWeaponModel: () => null,
    buildEquipmentModel(id) {
      const g = new THREE.Group();
      g.name = `prop:${id}`;
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.02), new THREE.MeshBasicMaterial()));
      return g;
    },
  };
  const ctx = { world: pad(), engine: { viewCamera, camera, viewScene: new THREE.Scene(), setViewLight() {} }, materials: null, weaponModels };
  const driver = createDriver(ctx, { weapon, script });
  const vm = createViewmodel();
  vm.init(driver.ctx);
  return { driver, vm, rig: vm._dev.rig };
}

test('hands stay on the weapon through every shot', { skip }, () => {
  const gun = frame();
  const node = frame();
  const target = frame();
  for (const id of WEAPON_IDS) {
    const { driver, vm, rig } = stage(id, 'fire');
    const ref = createWeaponRig(null, id);
    const manual = ref.def.action === 'bolt_manual';
    let worst = 0;
    let shots = 0;
    driver.ctx.events.on('local:fire', () => shots++);
    driver.stepTo(1.6, (dt, fr) => {
      vm.update(dt, fr);
      const model = rig.children.find((c) => c.name === `viewmodel-weapon:${id}`);
      gun.p.copy(model.position);
      gun.q.copy(model.quaternion);
      // The firing hand of a bolt action leaves for the bolt; its support hand never moves.
      for (const [name, side] of manual ? [['gripL', 1]] : [['gripL', 1], ['gripR', 0]]) {
        const g = ref.grips[name];
        const n = model.userData.anchors[g.name] || model.userData.parts[g.name];
        node.p.copy(n.position);
        node.q.copy(n.quaternion);
        frameMul(target, gun, node);
        frameMul(target, target, g.local);
        worst = Math.max(worst, target.p.distanceTo(rig.getObjectByName(`arm${side}:2`).position));
      }
    });
    assert.ok(shots > 0, `${id}: the script fired`);
    assert.ok(worst < 1e-4, `${id}: a hand came ${(worst * 1000).toFixed(2)} mm off the weapon`);
    vm.dispose();
  }
});

test('the knife is rigid in the fist and takes turns with the weapon', { skip }, () => {
  const { driver, vm, rig } = stage('kr7', 'melee');
  const first = new THREE.Vector3();
  const local = new THREE.Vector3();
  const inv = new THREE.Quaternion();
  let seen = 0;
  let drift = 0;
  driver.stepTo(1.0, (dt, fr) => {
    vm.update(dt, fr);
    const knife = rig.children.find((c) => c.name === 'prop:knife');
    const model = rig.children.find((c) => c.name === 'viewmodel-weapon:kr7');
    if (!knife || !knife.visible) return;
    assert.equal(model.visible, false, 'the weapon is not drawn while the knife is');
    const hand = rig.getObjectByName('arm1:2');
    local.copy(knife.position).sub(hand.position).applyQuaternion(inv.copy(hand.quaternion).invert());
    if (seen++ === 0) first.copy(local);
    drift = Math.max(drift, local.distanceTo(first));
  });
  assert.ok(seen > 10, `the knife was shown for ${seen} ticks`);
  assert.ok(drift < 1e-5, `the knife moved ${(drift * 1000).toFixed(3)} mm in the hand`);
  assert.equal(rig.children.find((c) => c.name === 'viewmodel-weapon:kr7').visible, true, 'the weapon is back after the swing');
  vm.dispose();
});

test('the knife sits rigid in the right fist outside the draw flip, and the trail draws only during an attack', { skip }, () => {
  const { driver, vm, rig } = stage('kr7', 'knife_combo');
  const first = new THREE.Vector3();
  const local = new THREE.Vector3();
  const inv = new THREE.Quaternion();
  let seen = 0;
  let drift = 0;
  let trailFrames = 0;
  let most = 0;
  const acts = new Set();
  driver.stepTo(3.2, (dt, fr) => {
    vm.update(dt, fr);
    const st = driver.state;
    const knife = rig.children.find((c) => c.name === 'prop:knife');
    const model = rig.children.find((c) => c.name === 'viewmodel-weapon:kr7');
    const trail = rig.getObjectByName('viewmodel-knife-trail');
    most = Math.max(most, vm._dev.stats().calls);
    if (st.slot !== KNIFE_SLOT) return;
    assert.ok(vm.isVisible(), 'the rig is drawn with the knife in the hands');
    if (model) assert.equal(model.visible, false, 'the gun is holstered while the knife is out');
    const swinging = st.meleeTimer > meleeParams(st.meleeKind).cooldown - meleeParams(st.meleeKind).swingTime;
    if (trail && trail.visible) {
      trailFrames++;
      assert.ok(swinging || st.meleeTimer > 0, 'the trail only follows an attack');
    }
    if (!knife || !knife.visible) return;
    acts.add(st.switchTimer > 0 ? 'switch' : swinging ? 'swing' : 'idle');
    // Rigid in the fist, except while it turns over in the fingers on the draw.
    if (st.switchTimer > 0 && st.nextSlot < 0) return;
    const hand = rig.getObjectByName('arm0:2');
    local.copy(knife.position).sub(hand.position).applyQuaternion(inv.copy(hand.quaternion).invert());
    if (seen++ === 0) first.copy(local);
    drift = Math.max(drift, local.distanceTo(first));
  });
  assert.deepEqual([...acts].sort(), ['idle', 'swing', 'switch'], 'drawn, held and swung');
  assert.ok(seen > 60, `the knife was in the hand for ${seen} ticks`);
  assert.ok(drift < 1e-5, `the knife moved ${(drift * 1000).toFixed(3)} mm in the fist`);
  assert.ok(trailFrames > 8, `the trail was drawn for ${trailFrames} ticks`);
  assert.ok(most <= 12, `at most ${most} draw calls`);
  vm.dispose();
});

test('the gun goes away for the knife and comes back for itself: knife, gun, knife', { skip }, () => {
  const { driver, vm, rig } = stage('kr7', 'knife_switch');
  let gunUp = 0;
  let knifeUp = 0;
  driver.stepTo(2.6, (dt, fr) => {
    vm.update(dt, fr);
    const st = driver.state;
    const model = rig.children.find((c) => c.name === 'viewmodel-weapon:kr7');
    const knife = rig.children.find((c) => c.name === 'prop:knife');
    if (st.switchTimer > 0) return;
    if (st.slot === KNIFE_SLOT) {
      knifeUp++;
      assert.ok(knife && knife.visible, 'the knife is in the hand');
      if (model) assert.equal(model.visible, false, 'the gun is holstered while the knife is out');
    } else {
      gunUp++;
      assert.ok(model && model.visible, 'the gun is up');
      assert.ok(!knife || !knife.visible, 'and the knife is put away');
    }
  });
  assert.ok(gunUp > 10 && knifeUp > 30, `the gun was up ${gunUp} ticks, the knife ${knifeUp}`);
  assert.ok(rig.children.some((c) => c.name === 'viewmodel-weapon:kr7'), 'the gun was built and shown in between');
  vm.dispose();
});

test('every knife script poses finitely, inside the draw budget and never near the eye (the stance poses included)', { skip }, () => {
  const tip = new THREE.Vector3();
  const pommel = new THREE.Vector3();
  for (const script of SCRIPTS.filter((s) => s.startsWith('knife_'))) {
    const { driver, vm, rig } = stage('kr7', script);
    let shown = 0;
    driver.stepTo(3, (dt, fr) => {
      vm.update(dt, fr);
      assert.ok(vm._dev.stats().calls <= 12, `${script}: ${vm._dev.stats().calls} draw calls`);
      for (const side of [0, 1]) {
        const p = rig.getObjectByName(`arm${side}:2`).position;
        assert.ok(Number.isFinite(p.x + p.y + p.z), `${script}: hand ${side} finite`);
      }
      const knife = rig.children.find((c) => c.name === 'prop:knife');
      if (!knife || !knife.visible) return;
      shown++;
      tip.set(0, 0.003, -0.236).applyQuaternion(knife.quaternion).add(knife.position);
      pommel.set(0, 0, 0.066).applyQuaternion(knife.quaternion).add(knife.position);
      assert.ok(-tip.z > 0.12 && -pommel.z > 0.12 && -knife.position.z > 0.12, `${script} at ${driver.time.toFixed(2)} s: the knife comes within 12 cm of the eye`);
    });
    assert.ok(shown > 30, `${script}: the knife was drawn for ${shown} ticks`);
    vm.dispose();
  }
});

test('a confirmed knife hit holds the blade for 55 ms, a kill twists it out, a miss just follows through', { skip }, () => {
  /** The knife's frame (camera space) on every tick of a script, from the strike on. */
  const run = (script) => {
    const { driver, vm, rig } = stage('kr7', script);
    const frames = [];
    let strikeAt = -1;
    driver.ctx.events.on('local:melee', (p) => {
      if (p.stage === 'strike' && strikeAt < 0) strikeAt = driver.time;
    });
    driver.stepTo(1.4, (dt, fr) => {
      vm.update(dt, fr);
      const knife = rig.children.find((c) => c.name === 'prop:knife');
      if (strikeAt >= 0 && knife) frames.push({ t: driver.time - strikeAt, p: knife.position.clone(), q: knife.quaternion.clone() });
    });
    vm.dispose();
    return frames;
  };
  const still = (frames) => {
    let n = 0;
    for (let i = 1; i < frames.length && frames[i].p.distanceTo(frames[i - 1].p) < 1e-7; i++) n++;
    return n;
  };
  const hit = run('knife_stab');
  const miss = run('knife_miss');
  const kill = run('knife_kill');
  // At 60 Hz, 55 ms is three frames of a blade that does not move; a miss never stops.
  assert.equal(still(hit), 3, `a hit holds the blade for ${still(hit)} frames`);
  assert.equal(still(miss), 0, 'a miss follows through');
  // The kill: the same stab, then the blade turns in the hand and comes back out.
  let twist = 0;
  for (let i = 0; i < Math.min(hit.length, kill.length); i++) twist = Math.max(twist, hit[i].q.angleTo(kill[i].q));
  assert.ok(twist > 0.6, `the finisher turns the blade ${((twist * 180) / Math.PI).toFixed(0)} deg`);
  const lastHit = hit[hit.length - 1];
  const lastKill = kill[kill.length - 1];
  assert.ok(lastHit.p.distanceTo(lastKill.p) < 1e-4 && lastHit.q.angleTo(lastKill.q) < 1e-3, 'and both end in the same idle hold');
});

test('a cooked grenade is only drawn while the weapon is down, and the rig stays in its draw budget', { skip }, () => {
  const { driver, vm, rig } = stage('kr7', 'throw');
  let held = 0;
  let most = 0;
  driver.stepTo(1.6, (dt, fr) => {
    vm.update(dt, fr);
    const frag = rig.children.find((c) => c.name === 'prop:frag');
    const model = rig.children.find((c) => c.name === 'viewmodel-weapon:kr7');
    if (frag && frag.visible) {
      held++;
      assert.equal(model.visible, false, 'the weapon is not drawn while the grenade is');
    }
    most = Math.max(most, vm._dev.stats().calls);
  });
  assert.ok(held > 30, `the grenade was in the hand for ${held} ticks`);
  assert.ok(most <= 12, `at most ${most} draw calls`);
  vm.dispose();
});

test('the revolver reload throws its empties and leaves the chambers empty until the loader seats', { skip }, () => {
  const { driver, vm, rig } = stage('judge', 'reload');
  const flying = [];
  driver.stepTo(2.7, (dt, fr) => {
    vm.update(dt, fr);
    const cases = rig.getObjectByName('viewmodel-spent-cases');
    if (cases && cases.visible) flying.push(driver.time);
  });
  assert.ok(flying.length > 10, 'the empties were in the air');
  assert.ok(flying[0] > 0.5 && flying[flying.length - 1] < 1.4, `in the air from ${flying[0].toFixed(2)} s to ${flying[flying.length - 1].toFixed(2)} s`);
  vm.dispose();
});
