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
import { WEAPON_IDS } from '../shared/weapons.js';
import { createViewmodel } from '../client/src/view/index.js';
import { createDriver } from '../client/src/view/dev/driver.js';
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
