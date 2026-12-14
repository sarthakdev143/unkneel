// The whole first-person rig, run headless on the real simulation with the
// owner's scripted player: the hands stay on the weapon through every shot,
// a held prop never leaves the fist, the weapon and a solo prop take turns
// in the frame, and the revolver's reload throws its empties.

import test from 'node:test';
import { HIT_STOP_MS } from '../client/src/view/knifeOld.js';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { simStatus } from '../shared/simStatus.js';
import { createWorld } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { WEAPON_IDS, WEAPONS, meleeParams } from '../shared/weapons.js';
import { KNIFE_SLOT, MELEE_KIND, DT, HIT_KIND, RELOAD } from '../shared/constants.js';
import { EV } from '../shared/events.js';
import { createViewmodel } from '../client/src/view/index.js';
import { createDriver, SCRIPTS } from '../client/src/view/dev/driver.js';
import { createWeaponRig } from '../client/src/view/weaponRig.js';
import { BULWARK_HINGE, BULWARK_OPEN } from '../client/src/view/tuning.js';
import { reloadPlan, reloadPost } from '../client/src/view/reloads.js';
import { createActionPose, createKit } from '../client/src/view/choreo.js';
import { cylinderTimes, LOADER_FALL } from '../client/src/view/reloadsHand.js';
import { frame, frameMul } from '../client/src/view/mathx.js';
import { CAMO_WARMUP } from '../shared/progression.js';
import { createMaterials } from '../client/src/materials/index.js';
import { createWeaponModels } from '../client/src/models/weapons/index.js';
import { setKnifeStyle, setOldKnife, setNewKnife, KNIFE_OLD, KNIFE_NEW } from '../client/src/core/knifeStyle.js';
import { createOldKnife } from '../client/src/view/knifeOld.js';
import * as NEW_KNIFE from '../client/src/view/knifeArc.js';

// The New knife's chunk in at once, as the viewmodel has it long before any match draws a knife.
setNewKnife(NEW_KNIFE);
/**
 * Run a test with the Old knife on (core/knifeStyle.js): Training's K still plays the knife as it was
 * before 2026-11-23, so these pin it; the New knife's motion has its own tests (viewmodel-knife-smooth).
 */
const asOld = (fn) => async (...args) => {
  setOldKnife(createOldKnife);
  setKnifeStyle(KNIFE_OLD);
  try {
    return await fn(...args);
  } finally {
    setKnifeStyle(KNIFE_NEW);
  }
};


const skip = simStatus().weapons ? false : 'weapon sim is a placeholder';

function pad() {
  const b = new MapBuilder({ id: 'vm_pad', name: 'Pad', blurb: 'Flat pad for the viewmodel tests.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  b.seal();
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 }));
}

/** A rig on a bare stage: no materials, stand-in weapons (or the real models given), one-mesh props. */
function stage(weapon, script, real = null) {
  const viewCamera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 10);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 1000);
  const weaponModels = real || {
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
      // The firing hand of a bolt action leaves for the bolt; its support hand never moves —
      // except in a reload, when it rightly leaves gripL for the magazine (a 1-round gun
      // reloads inside this window; gripR stays on the grip throughout).
      const reloading = driver.state.reloadPhase !== RELOAD.NONE;
      for (const [name, side] of manual ? [['gripL', 1]] : reloading ? [['gripR', 0]] : [['gripL', 1], ['gripR', 0]]) {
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

test('gun feel: under Heavy the five fire on HEAVY_STIFF\'s softer spring, the others on their own; Current passes none', { skip }, () => {
  const cases = [
    ['kr7', 'heavy', 0.75], ['vesper', 'heavy', 0.9], ['p9', 'heavy', 0.95], ['judge', 'heavy', 0.75], ['warden', 'heavy', 0.7],
    ['bulwark', 'heavy', undefined], ['longbow', 'heavy', undefined], ['hammer', 'heavy', undefined],
    ['kr7', 'current', undefined], ['p9', undefined, undefined], ['warden', 'Heavy', undefined],
  ];
  for (const [id, feel, want] of cases) {
    const { driver, vm } = stage(id, 'fire');
    driver.ctx.settings = { get: (key) => (key === 'gunFeel' ? feel : undefined) };
    const recoil = vm._dev.recoil;
    const real = recoil.fire;
    const stiff = [];
    recoil.fire = (...args) => {
      stiff.push(args[5]);
      return real.apply(recoil, args);
    };
    driver.stepTo(1.6, (dt, fr) => vm.update(dt, fr));
    assert.ok(stiff.length > 0, `${id}: the script fired`);
    assert.deepEqual([...new Set(stiff)], [want], `${id} in ${feel}`);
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

test('the draw-call count knows that a transparent double-sided material is drawn twice', { skip }, () => {
  const { driver, vm, rig } = stage('kr7', 'knife_idle');
  driver.stepTo(0.2, (dt, fr) => vm.update(dt, fr));
  const base = vm._dev.stats().calls;
  const geo = new THREE.PlaneGeometry(0.01, 0.01);
  const twice = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide }));
  rig.add(twice);
  assert.equal(vm._dev.stats().calls, base + 2, 'two passes');
  twice.material.forceSinglePass = true;
  assert.equal(vm._dev.stats().calls, base + 1, 'one when forced into a single pass');
  twice.removeFromParent();
  vm.dispose();
});

/** The knife's frames (camera space) of a script, tick by tick, with the time of its first strike. */
function knifeRun(script, seconds, during, alpha = 1) {
  const { driver, vm, rig } = stage('kr7', script);
  const frames = [];
  let strikeAt = -1;
  driver.ctx.events.on('local:melee', (p) => {
    if (p.stage === 'strike' && strikeAt < 0) strikeAt = driver.time;
  });
  driver.stepTo(seconds, (dt, fr) => {
    during?.(driver, strikeAt);
    // A frame drawn `alpha` of the way into the step (the sampler shows the timers back-dated by (1 - alpha) ticks).
    vm.update(dt, alpha === 1 ? fr : { ...fr, alpha });
    const knife = rig.children.find((c) => c.name === 'prop:knife');
    if (knife && knife.visible) frames.push({ time: driver.time, t: strikeAt >= 0 ? driver.time - strikeAt : -1, p: knife.position.clone(), q: knife.quaternion.clone(), tip: new THREE.Vector3(0, 0.003, -0.236).applyQuaternion(knife.quaternion).add(knife.position) });
  });
  vm.dispose();
  return frames;
}
/** Frames from the strike on, and how many of them stand still after the first. */
const afterStrike = (frames) => frames.filter((f) => f.t >= 0);
/** A held blade's grip stands still (it only shivers about the grip: hitStop.js bite). */
const STILL = 1e-7;
function stillFrom(frames) {
  let n = 0;
  for (let i = 1; i < frames.length && frames[i].p.distanceTo(frames[i - 1].p) < STILL; i++) n++;
  return n;
}
/** Frames (at 60 Hz) of a hold of `ms`: it starts at the contact, wherever that falls in a tick. */
const holdFrames = (ms) => [Math.floor(ms / (1000 * DT)), Math.ceil(ms / (1000 * DT))];
const within = (n, [lo, hi]) => n >= lo && n <= hi;

test('a predicted hit holds the blade on the strike frame, before any confirmation; the confirmation adds nothing', { skip }, asOld(() => {
  // knife_predicted: the strike's own prediction says hit; the driver sends no confirmation. Here
  // the server's answer arrives 100 ms later, as it would online.
  const confirm = { playerId: 1, local: true, hit: 2, x: 0, y: 1.5, z: -1, surface: '', victimId: 2, kill: false, kind: 2 };
  let confirmedAt = -1;
  const frames = afterStrike(knifeRun('knife_predicted', 1.2, (driver, strikeAt) => {
    if (strikeAt >= 0 && confirmedAt < 0 && driver.time - strikeAt >= 0.12) {
      confirmedAt = driver.time;
      driver.ctx.events.emit('combat:melee', confirm);
    }
  }));
  assert.ok(confirmedAt > 0, 'the confirmation was sent');
  const stab = holdFrames(HIT_STOP_MS[MELEE_KIND.STAB]);
  assert.ok(within(stillFrom(frames), stab), `the predicted hit holds the strike frame for ${HIT_STOP_MS[MELEE_KIND.STAB]} ms (${stillFrom(frames)} frames)`);
  // After the hold the blade never stands still again: the late confirmation did not hold it twice.
  let later = 0;
  for (let i = 6; i < frames.length; i++) if (frames[i].t < 0.3 && frames[i].p.distanceTo(frames[i - 1].p) < 1e-7) later++;
  assert.equal(later, 0, 'no second hold');
  // The same swing with no prediction and no confirmation follows straight through.
  const miss = afterStrike(knifeRun('knife_miss', 1.2));
  assert.equal(stillFrom(miss), 0);
}));

test('FIRE held on the knife: each repeated slash is a new swing, with its own hit-stop on its own strike frame and its own trail', { skip }, asOld(() => {
  // knife_hold: FIRE held through four slashes, each striking a body (guess and answer agree).
  const { driver, vm, rig } = stage('kr7', 'knife_hold');
  const SL = meleeParams(MELEE_KIND.SLASH);
  const starts = [];
  const strikes = [];
  driver.ctx.events.on('local:melee', (p) => (p.stage === 'start' ? starts : strikes).push(driver.time));
  const frames = [];
  let trailOn = false;
  let trails = 0;
  driver.stepTo(0.5 + 4 * SL.cooldown, (dt, fr) => {
    vm.update(dt, fr);
    const knife = rig.children.find((c) => c.name === 'prop:knife');
    frames.push({ time: driver.time, p: knife.position.clone() });
    const trail = rig.getObjectByName('viewmodel-knife-trail');
    const on = !!(trail && trail.visible);
    if (on && !trailOn) trails++;
    trailOn = on;
  });
  vm.dispose();
  assert.equal(starts.length, 4, `four slashes (${starts.map((t) => t.toFixed(2))})`);
  for (let k = 1; k < starts.length; k++) assert.ok(Math.abs(starts[k] - starts[k - 1] - SL.cooldown) < 1e-6, 'one cooldown apart');
  assert.equal(strikes.length, 4);
  // Each strike holds its own frame for the slash's hold (40 ms: 2 or 3 frames, the blade only
  // quivering), once: four holds in all.
  const holds = [];
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].p.distanceTo(frames[i - 1].p) >= STILL) continue;
    if (holds.length && holds.at(-1).end === i - 1) holds.at(-1).end = i;
    else holds.push({ from: frames[i - 1].time, end: i });
  }
  const swingHolds = holds.filter((h) => strikes.some((s) => Math.abs(h.from - s) < 1.5 * DT));
  assert.equal(swingHolds.length, 4, `one hold per strike (holds at ${holds.map((h) => h.from.toFixed(3))}, strikes at ${strikes.map((t) => t.toFixed(3))})`);
  for (const h of swingHolds) assert.ok(within(h.end - frames.findIndex((f) => f.time === h.from), holdFrames(HIT_STOP_MS[MELEE_KIND.SLASH])), `of ${HIT_STOP_MS[MELEE_KIND.SLASH]} ms`);
  assert.equal(trails, 4, 'a trail per slash');
}));

test('FIRE held: a late answer for one slash neither holds nor finishes the next, which has not struck yet', { skip }, () => {
  // knife_holdair: FIRE held at nothing, every strike guessing a miss, the answers left to the test.
  // Every slash of the chain is a slash, so only "has this swing struck yet" tells slash N's answer
  // (a kill) from slash N + 1's.
  const kill = { playerId: 1, local: true, hit: HIT_KIND.PLAYER, x: 0, y: 1.5, z: -1, surface: '', victimId: 2, kill: true, kind: MELEE_KIND.SLASH };
  /** The knife's frames, with slash 1's kill answered when `when(starts, strikes)` first says so. */
  const run = (when) => {
    const { driver, vm, rig } = stage('kr7', 'knife_holdair');
    let starts = 0;
    let strikes = 0;
    let sent = false;
    driver.ctx.events.on('local:melee', (p) => (p.stage === 'start' ? starts++ : strikes++));
    const frames = [];
    driver.stepTo(1.4, (dt, fr) => {
      if (when && !sent && when(starts, strikes)) {
        sent = true;
        driver.ctx.events.emit('combat:melee', kill);
      }
      vm.update(dt, fr);
      const knife = rig.children.find((c) => c.name === 'prop:knife');
      frames.push({ p: knife.position.clone(), q: knife.quaternion.clone() });
    });
    vm.dispose();
    assert.ok(starts >= 3 && strikes >= 2, `a held chain (${starts} starts, ${strikes} strikes)`);
    return { frames, sent };
  };
  const same = (a, b) => a.length === b.length && a.every((f, i) => f.p.distanceTo(b[i].p) < 1e-9 && f.q.angleTo(b[i].q) < 1e-6);
  const plain = run(null);
  // Slash 1's answer arriving after slash 2 has started, before slash 2's strike: nothing at all.
  const late = run((starts, strikes) => starts === 2 && strikes === 1);
  assert.ok(late.sent);
  assert.ok(same(late.frames, plain.frames), 'no hold and no finisher on slash 2');
  // The same answer in time (slash 1 struck, slash 2 not started): it holds and finishes slash 1.
  const inTime = run((starts, strikes) => starts === 1 && strikes === 1);
  assert.ok(inTime.sent && !same(inTime.frames, plain.frames), 'in time it plays');
});

test('a confirmation for another swing, or too late for this one, neither holds the blade nor plays the finisher', { skip }, () => {
  const kill = (kind) => ({ playerId: 1, local: true, hit: 2, x: 0, y: 1.5, z: -1, surface: '', victimId: 2, kill: true, kind });
  const plain = afterStrike(knifeRun('knife_miss', 1.2));
  /** A kill confirmed `delay` seconds after the stab's strike (or of another `kind`). */
  const confirmedKill = (delay, kind) => {
    let sent = false;
    return afterStrike(knifeRun('knife_miss', 1.2, (driver, strikeAt) => {
      if (!sent && strikeAt >= 0 && driver.time - strikeAt >= delay) {
        sent = true;
        driver.ctx.events.emit('combat:melee', kill(kind));
      }
    }));
  };
  // (angleTo of two equal quaternions is acos of a dot product a hair under 1: allow 1e-6 rad.)
  const same = (a, b) => a.length === b.length && a.every((f, i) => f.p.distanceTo(b[i].p) < 1e-9 && f.q.angleTo(b[i].q) < 1e-6);
  // Of another kind (a stale answer for the previous swing): ignored.
  assert.ok(same(confirmedKill(0.05, 1), plain), 'a slash\'s answer does not touch a stab');
  // Long after the strike (the swing all but over): no hold and no finisher.
  assert.ok(same(confirmedKill(0.36, 2), plain), 'too late: nothing');
  // In time: it holds and twists.
  assert.ok(!same(confirmedKill(0.05, 2), plain), 'in time it plays');
});

test('a kill answered on the strike tick plays the finisher whatever part of the tick the frame shows', { skip }, asOld(() => {
  // Offline (and here) the server's answer comes on the very tick of the strike; a frame drawn
  // early in the next step shows the swing a little before its strike. The answer must wait for
  // the drawn swing to get there, not be dropped.
  for (const alpha of [1, 0.5, 0.1]) {
    for (const [kill, hit] of [['knife_slashkill', 'knife_slash'], ['knife_kill', 'knife_stab']]) {
      const a = afterStrike(knifeRun(kill, 1.2, null, alpha));
      const b = afterStrike(knifeRun(hit, 1.2, null, alpha));
      let turn = 0;
      for (let i = 0; i < Math.min(a.length, b.length); i++) turn = Math.max(turn, a[i].q.angleTo(b[i].q));
      assert.ok(turn > 0.6, `${kill} at alpha ${alpha}: the finisher turns the knife ${((turn * 180) / Math.PI).toFixed(0)} deg from a plain hit`);
    }
  }
}));

test('the knife eases out of the sprint pose instead of snapping, also into a slash', { skip }, () => {
  const step = (frames, from, to) => {
    let most = 0;
    for (let i = 1; i < frames.length; i++) if (frames[i].time >= from && frames[i].time <= to) most = Math.max(most, frames[i].tip.distanceTo(frames[i - 1].tip));
    return most;
  };
  // Sprinting until 1.2 s, then letting go (knife_sprintstop) or letting go into a slash (knife_sprintslash).
  const stop = knifeRun('knife_sprintstop', 1.8);
  const running = step(stop, 0.9, 1.19);
  const release = step(stop, 1.19, 1.5);
  // The whole way out of the sprint pose is about 8 cm of the point: in one frame that is a snap;
  // eased over 0.12 s no frame takes more than about a quarter of it.
  assert.ok(release < 0.025, `the release moves the point at most ${(release * 100).toFixed(2)} cm a frame (running: ${(running * 100).toFixed(2)})`);
  const slash = step(knifeRun('knife_slash', 0.7), 0, 0.7);
  const fromSprint = step(knifeRun('knife_sprintslash', 1.8), 1.19, 1.7);
  assert.ok(fromSprint < slash + 0.012, `a slash out of a sprint moves at most ${(fromSprint * 100).toFixed(2)} cm a frame (a slash from the hold: ${(slash * 100).toFixed(2)})`);
});

test('a confirmed knife hit holds the blade 60 ms on a stab (quivering in the target), a kill twists it out, a miss just follows through', { skip }, asOld(() => {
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
  const still = stillFrom;
  const hit = run('knife_stab');
  const miss = run('knife_miss');
  const kill = run('knife_kill');
  // At 60 Hz, the stab's 60 ms is three or four frames of a blade that only quivers; a miss never stops.
  assert.ok(within(still(hit), holdFrames(HIT_STOP_MS[MELEE_KIND.STAB])), `a hit holds the blade for ${still(hit)} frames`);
  // It quivers: the held frames are not one frozen picture.
  let quiver = 0;
  for (let i = 1; i <= still(hit); i++) quiver = Math.max(quiver, hit[i].q.angleTo(hit[i - 1].q));
  assert.ok(quiver > 0.005, `the blade quivers in the target (${((quiver * 180) / Math.PI).toFixed(2)} deg)`);
  assert.equal(still(miss), 0, 'a miss follows through');
  // The kill: the same stab, then the blade turns in the hand and comes back out.
  let twist = 0;
  for (let i = 0; i < Math.min(hit.length, kill.length); i++) twist = Math.max(twist, hit[i].q.angleTo(kill[i].q));
  assert.ok(twist > 0.6, `the finisher turns the blade ${((twist * 180) / Math.PI).toFixed(0)} deg`);
  const lastHit = hit[hit.length - 1];
  const lastKill = kill[kill.length - 1];
  assert.ok(lastHit.p.distanceTo(lastKill.p) < 1e-4 && lastHit.q.angleTo(lastKill.q) < 1e-3, 'and both end in the same idle hold');
}));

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

test('reload_fire: the trigger after the insert ends a magazine reload early; on the shotgun it closes the action', { skip }, () => {
  {
    const def = WEAPONS.kr7;
    const driver = createDriver({ world: pad() }, { weapon: 'kr7', script: 'reload_fire' });
    const stages = [];
    driver.ctx.events.on(EV.LOCAL_RELOAD, (p) => stages.push({ stage: p.stage, t: driver.time }));
    driver.stepTo(def.reloadAmmoAt + 0.3, () => {});
    assert.equal(driver.state.reloadPhase, RELOAD.NONE, 'kr7: the reload is over');
    const insert = stages.findIndex((s) => s.stage === 'insert');
    const end = stages.findIndex((s) => s.stage === 'end');
    assert.ok(insert >= 0, `kr7: an insert arrived (${stages.map((s) => s.stage).join(', ')})`);
    assert.ok(end > insert, 'kr7: then the end');
    assert.ok(stages[end].t < def.reloadTime + 0.05, `kr7: the end came at ${stages[end].t.toFixed(3)} s, before the full ${def.reloadTime} s`);
    assert.ok(stages[end].t < def.reloadTime - 0.2, `kr7: cut short by the trigger (${stages[end].t.toFixed(3)} s)`);
    assert.ok(driver.state.ammo[driver.state.slot] >= def.magSize - 1, `kr7: a full magazine, less the shot (${driver.state.ammo[driver.state.slot]})`);
  }
  {
    const def = WEAPONS.hammer;
    const driver = createDriver({ world: pad() }, { weapon: 'hammer', script: 'reload_fire' });
    const stages = [];
    driver.ctx.events.on(EV.LOCAL_RELOAD, (p) => stages.push(p.stage));
    driver.stepTo(def.reloadStartTime + 2 * def.shellTime, () => {});
    assert.ok(stages.includes('cancel'), `hammer: the trigger cancelled the loop (${stages.join(', ')})`);
    assert.ok(driver.state.reloadPhase === RELOAD.SHELL_END || driver.state.reloadPhase === RELOAD.NONE, `hammer: closing the action (phase ${driver.state.reloadPhase})`);
  }
});

/** How long a scripted reload of `def` runs: the shell gun loads 4 shells on `reload` and 6 plus the rack on `reload_empty`. */
function reloadSeconds(def, empty) {
  if (def.reloadType !== 'shell') return empty ? def.reloadEmptyTime : def.reloadTime;
  const shells = empty ? def.magSize : def.magSize - Math.max(1, Math.floor(def.magSize / 3));
  return def.reloadStartTime + shells * def.shellTime + (empty ? def.reloadEndEmptyTime : def.reloadEndTime);
}

/** Run a script on the stand-in rig to `until`, checking every frame's arms; then the magazine must be home and drawn. */
function sweep(id, script, until) {
  const { driver, vm, rig } = stage(id, script);
  const ref = createWeaponRig(null, id);
  driver.stepTo(until, (dt, fr) => {
    vm.update(dt, fr);
    for (const bone of ['arm0:2', 'arm1:2']) {
      const p = rig.getObjectByName(bone).position;
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), `${id} ${script}: ${bone} finite at ${driver.time.toFixed(3)} s`);
    }
  });
  const model = rig.children.find((c) => c.name === `viewmodel-weapon:${id}`);
  const mag = model.userData.parts.mag;
  if (mag) {
    assert.ok(mag.position.distanceTo(ref.rest.mag.p) < 1e-6, `${id} ${script}: the magazine is seated at the end (${mag.position.distanceTo(ref.rest.mag.p)} m off)`);
    assert.ok(mag.quaternion.angleTo(ref.rest.mag.q) < 1e-6, `${id} ${script}: the magazine sits square`);
    assert.equal(mag.visible, true, `${id} ${script}: the magazine is drawn at the end`);
  }
  assert.ok(vm._dev.stats().calls <= 12, `${id} ${script}: in the draw budget`);
  vm.dispose();
}

test('every reload, tactical and empty, poses finite hands on the stand-in rig and ends with the magazine seated', { skip }, () => {
  for (const id of WEAPON_IDS) {
    for (const script of ['reload', 'reload_empty']) sweep(id, script, reloadSeconds(WEAPONS[id], script === 'reload_empty') + 0.3);
  }
  sweep('kr7', 'reload_fire', WEAPONS.kr7.reloadAmmoAt + 0.4);
});

/** The real weapon models, for the checks the stand-ins cannot make (draw calls, merged meshes). */
async function realModels() {
  const mod = await import('../client/src/models/weapons/index.js');
  const real = mod.createWeaponModels({ prewarm: false });
  await real.init({ materials: null, debug: { reportError() {} } });
  return real;
}

test('every real gun stays inside the 12-call viewmodel budget: at rest, firing, aimed, aimed firing and through both reloads', { skip }, async () => {
  // The other budget checks run on stand-ins. The props of the hand-loaded reloads (the speed
  // loader is 4 calls, a shell 3) put the judge at 15 and the hammer at 14 before the rig drew
  // each material once (createWeaponRig: mergeByMaterial).
  const real = await realModels();
  const report = [];
  for (const id of WEAPON_IDS) {
    const def = WEAPONS[id];
    const most = {};
    for (const script of ['idle', 'fire', 'ads', 'adsfire', 'reload', 'reload_empty']) {
      const { driver, vm } = stage(id, script, real);
      most[script] = 0;
      driver.stepTo(script.startsWith('reload') ? reloadSeconds(def, script === 'reload_empty') + 0.3 : 2, (dt, fr) => {
        vm.update(dt, fr);
        most[script] = Math.max(most[script], vm._dev.stats().calls);
      });
      vm.dispose();
    }
    report.push(`${id} ${JSON.stringify(most)}`);
    for (const script in most) assert.ok(most[script] <= 12, `${id} ${script}: ${most[script]} draw calls\n${report.join('\n')}`);
    assert.ok(most.idle > 4, `${id}: the real model is drawn (${most.idle} calls at rest)`);
  }
});

test('merged meshes: one skeleton per rig, and their own copy of each material, so none is drawn both skinned and plain; the copy follows its finish', { skip }, async () => {
  // One skeleton: one bone texture upload a frame per rig. A material drawn by a skinned and a plain
  // mesh in one frame (the p9's polymer: the merged body and the magazine) makes three re-derive
  // the program at each switch.
  const real = await realModels();
  for (const id of WEAPON_IDS) {
    const w = createWeaponRig({ weaponModels: real }, id);
    const skinned = new Set();
    const plain = new Set();
    const skeletons = new Set();
    w.model.traverse((o) => {
      if (!o.isMesh) return;
      (o.isSkinnedMesh ? skinned : plain).add(o.material);
      if (o.isSkinnedMesh) skeletons.add(o.skeleton);
    });
    assert.ok(skeletons.size <= 1, `${id}: ${skeletons.size} skeletons`);
    for (const m of skinned) assert.ok(!plain.has(m), `${id}: ${m.name} is drawn skinned and plain`);
    w.dispose();
  }
  // The library points fresh textures into its finishes as they are generated: the copy follows.
  const w = createWeaponRig({ weaponModels: real }, 'judge');
  const { mesh, pieces } = w.merged[0];
  const src = pieces[0].source.material;
  assert.notEqual(mesh.material, src, 'the merged mesh draws with a copy');
  const saved = { map: src.map, roughness: src.roughness };
  const tex = new THREE.Texture();
  try {
    src.map = tex;
    src.roughness = 0.123;
    w.syncMaterials();
    assert.equal(mesh.material.map, tex, 'the copy takes the new map');
    assert.equal(mesh.material.roughness, 0.123, 'and the new roughness');
  } finally {
    src.map = saved.map;
    src.roughness = saved.roughness;
    w.syncMaterials();
    w.dispose();
  }
});

test('one draw call per material: every piece of a merged mesh still moves with its own node, vertex for vertex, and the revolver still shows its empty chambers', { skip }, async () => {
  const real = await realModels();
  const p = new THREE.Vector3();
  const want = new THREE.Vector3();
  for (const [id, script, until] of [['judge', 'reload', 2.4], ['hammer', 'reload_empty', 4.6], ['bulwark', 'reload_empty', 5.5], ['longbow', 'reload_empty', 3.8]]) {
    const { driver, vm, rig } = stage(id, script, real);
    const w = createWeaponRig({ weaponModels: real }, id);
    assert.ok(w.merged.length > 0, `${id}: something shares a material`);
    w.dispose();
    let checked = 0;
    let worst = 0;
    let mouths = 0;
    let frame = 0;
    driver.stepTo(until, (dt, fr) => {
      vm.update(dt, fr);
      if (rig.getObjectByName('viewmodel-chamber-mouths')?.visible) mouths++;
      if (frame++ % 10) return;
      const model = rig.children.find((c) => c.name === `viewmodel-weapon:${id}`);
      if (!model.visible) return;
      rig.updateMatrixWorld(true);
      model.traverse((o) => {
        if (!o.isSkinnedMesh) return;
        o.skeleton.update();
        for (const piece of o.userData.pieces) {
          const src = piece.source.geometry.attributes.position;
          for (let i = 0; i < src.count; i += 7) {
            o.getVertexPosition(piece.first + i, p).applyMatrix4(o.matrixWorld);
            want.fromBufferAttribute(src, i).applyMatrix4(piece.node.matrixWorld);
            worst = Math.max(worst, p.distanceTo(want));
            checked++;
          }
        }
      });
    });
    vm.dispose();
    assert.ok(checked > 200, `${id}: ${checked} vertices checked`);
    assert.ok(worst < 1e-5, `${id}: a merged vertex is ${(worst * 1000).toFixed(4)} mm off where its own node puts it`);
    if (id === 'judge') assert.ok(mouths > 10, `the empty chambers show (${mouths} frames)`);
  }
});

test("the bulwark's cover opens rear edge up and goes home on reset", async () => {
  const mod = await import('../client/src/models/weapons/index.js');
  const weaponModels = mod.createWeaponModels();
  await weaponModels.init({ materials: null, debug: { reportError() {} } });
  const w = createWeaponRig({ weaponModels }, 'bulwark');
  const cover = w.parts.cover;
  assert.ok(cover, 'the real bulwark has a cover');
  const lip = () => new THREE.Vector3().fromArray(cover.userData.grab).applyQuaternion(cover.quaternion).add(cover.position);
  const shut = lip();
  const p0 = cover.position.clone();
  const q0 = cover.quaternion.clone();
  const parts = { bolt: 0, boltLift: 0, pump: 0, swing: 0, spin: 0, hammer: 0, trigger: 0, cover: 1 };
  w.applyParts(parts);
  const up = lip();
  assert.ok(up.y - shut.y > 0.15, `the rear lip rises ${((up.y - shut.y) * 100).toFixed(1)} cm`);
  assert.ok(cover.position.distanceTo(p0) < 1e-9, 'it turns on its hinge');
  w.applyParts({ ...parts, cover: 0 });
  assert.ok(cover.quaternion.angleTo(q0) < 1e-6, 'a closed cover is written home, reset or not');
  w.applyParts(parts);
  w.resetParts();
  assert.ok(cover.position.distanceTo(p0) < 1e-6 && cover.quaternion.angleTo(q0) < 1e-6, 'home on reset');
  assert.ok(lip().distanceTo(shut) < 1e-6, 'the lip is back where it was');
  // The hand's cover grips turn about the model's hinge, as far as the model opens (tuning.js keeps a copy).
  assert.equal(cover.userData.open, BULWARK_OPEN, 'tuning opens the hand as far as the model opens the cover');
  w.model.updateMatrixWorld(true);
  const grip = w.anchors.gripR || w.parts.gripR;
  const hinge = cover.getWorldPosition(new THREE.Vector3()).applyMatrix4(grip.matrixWorld.clone().invert());
  assert.ok(hinge.distanceTo(new THREE.Vector3(...BULWARK_HINGE)) < 1e-4, `the hinge in gripR space ${hinge.toArray().map((x) => x.toFixed(4))} vs tuning ${BULWARK_HINGE}`);
  // A stand-in has no cover: applyParts leaves it alone.
  createWeaponRig(null, 'bulwark').applyParts(parts);
});

test('the shell is in the fingers until its insert tick, and a cut-short reload ends with the hand on the pump', { skip }, () => {
  {
    const { driver, vm, rig } = stage('hammer', 'reload');
    const seen = [];
    let inserted = false;
    driver.ctx.events.on(EV.LOCAL_RELOAD, (p) => {
      if (p.stage === 'insert') inserted = true;
    });
    let inserts = 0;
    driver.stepTo(3.2, (dt, fr) => {
      vm.update(dt, fr);
      const shell = rig.children.find((c) => c.name === 'prop:shell_12g');
      seen.push(!!(shell && shell.visible));
      if (inserted) {
        inserted = false;
        inserts++;
        const i = seen.length - 1;
        assert.equal(seen[i], false, `insert ${inserts}: the shell is in the tube, not the fingers, on its tick`);
        assert.equal(seen[i - 6], true, `insert ${inserts}: it was in the fingers 0.1 s before`);
      }
    });
    assert.equal(inserts, 4, 'four shells went in');
    vm.dispose();
  }
  {
    const { driver, vm, rig } = stage('hammer', 'reload_fire');
    const ref = createWeaponRig(null, 'hammer');
    const gun = frame();
    const node = frame();
    const target = frame();
    let cancelAt = -1;
    driver.ctx.events.on(EV.LOCAL_RELOAD, (p) => {
      if (p.stage === 'cancel') cancelAt = driver.time;
    });
    driver.stepTo(2.2, (dt, fr) => {
      vm.update(dt, fr);
      if (cancelAt < 0 || Math.abs(driver.time - (cancelAt + 0.2)) > DT / 2) return;
      const model = rig.children.find((c) => c.name === 'viewmodel-weapon:hammer');
      gun.p.copy(model.position);
      gun.q.copy(model.quaternion);
      const g = ref.grips.gripL;
      const n = model.userData.anchors[g.name] || model.userData.parts[g.name];
      node.p.copy(n.position);
      node.q.copy(n.quaternion);
      frameMul(target, gun, node);
      frameMul(target, target, g.local);
      const off = target.p.distanceTo(rig.getObjectByName('arm1:2').position);
      assert.ok(off < 0.005, `0.2 s after the cut the support hand is on the pump (${(off * 1000).toFixed(1)} mm off)`);
      cancelAt = Infinity;
    });
    assert.equal(cancelAt, Infinity, 'the trigger cut the loop and the check ran');
    vm.dispose();
  }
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

test('the P9 drops its magazine: the gun\'s own mag part falls clear and is hidden, the fresh one shows only after; nothing is built for it, reload after reload', { skip }, async () => {
  const real = await realModels();
  for (const script of ['reload', 'reload_empty']) {
    const { driver, vm, rig } = stage('p9', script, real);
    const model = () => rig.children.find((c) => c.name === 'viewmodel-weapon:p9');
    const meshes = () => {
      let n = 0;
      rig.traverse((o) => (n += o.isMesh ? 1 : 0));
      return n;
    };
    const p = new THREE.Vector3();
    let start = -1;
    let built = -1;
    let mag = null;
    const fall = [];
    let rounds = null;
    let shownAgain = -1;
    driver.stepTo(WEAPONS.p9.reloadEmptyTime + 0.4, (dt, fr) => {
      vm.update(dt, fr);
      const st = driver.state;
      if (start < 0 && st.reloadPhase === RELOAD.MAG) start = driver.time;
      if (start < 0) return;
      const m = model();
      if (!mag) {
        mag = m.userData.parts.mag;
        built = meshes();
      }
      assert.equal(m.userData.parts.mag, mag, 'the same magazine part');
      const plan = reloadPlan(WEAPONS.p9, st.reloadEmpty);
      const t = st.reloadTimer;
      if (t > plan.fall + 0.01 && t < plan.fallEnd - 0.01) {
        assert.ok(mag.visible, `${script}: falling, drawn (${t.toFixed(3)} s)`);
        mag.getWorldPosition(p);
        fall.push(p.y);
        const brass = mag.children.filter((c) => c.isMesh && c.name.includes('brass'));
        if (brass.length) rounds = brass.some((c) => c.visible);
      }
      if (t > plan.fallEnd + 0.01 && t < plan.magHidden[1] - 0.01) assert.equal(mag.visible, false, `${script}: hidden once it has fallen (${t.toFixed(3)} s)`);
      if (shownAgain < 0 && t >= plan.magHidden[1] && mag.visible) shownAgain = t;
      assert.equal(meshes(), built, `${script}: no mesh made for the drop`);
    });
    assert.ok(fall.length > 6, `${script}: ${fall.length} frames of fall`);
    for (let i = 1; i < fall.length; i++) assert.ok(fall[i] < fall[i - 1], `${script}: it only goes down`);
    assert.ok(fall[0] - fall[fall.length - 1] > 0.2, `${script}: it fell ${(fall[0] - fall[fall.length - 1]).toFixed(2)} m`);
    assert.equal(rounds, script === 'reload', `${script}: the dropped magazine ${script === 'reload' ? 'still has' : 'has no'} rounds`);
    assert.ok(shownAgain > 0, `${script}: the fresh one comes`);
    vm.dispose();
  }
  // Ten reloads in a row: the rig holds as many meshes as after the first.
  const { driver, vm, rig } = stage('p9', 'reload_empty', real);
  const count = () => {
    let n = 0;
    rig.traverse((o) => (n += o.isMesh ? 1 : 0));
    return n;
  };
  driver.stepTo(2.2, (dt, fr) => vm.update(dt, fr));
  const after = count();
  for (let i = 0; i < 9; i++) {
    driver.restart();
    driver.stepTo(2.2, (dt, fr) => vm.update(dt, fr));
  }
  assert.equal(count(), after, 'nothing piles up');
  vm.dispose();
  assert.equal(rig.parent, null, 'dispose takes the rig away');
});

test("the P9's dropped magazine keeps where it was let go only from one frame to the next: a new drop (a late first frame) starts afresh", { skip }, () => {
  const w = createWeaponRig(null, 'p9');
  const kit = createKit();
  const ap = createActionPose();
  const gun = frame();
  const plan = reloadPlan(WEAPONS.p9, false);
  const S = { def: WEAPONS.p9, reloadEmpty: false, reloadT: 0, pitch: 0, frame: 0, ammo: 12 };
  const mag = w.parts.mag;
  /** The magazine's place in camera space after one frame at (t, frame number), the gun at x. */
  const at = (t, n, x) => {
    S.reloadT = t;
    S.frame = n;
    gun.p.set(x, -0.1, -0.3);
    gun.q.identity();
    kit.begin(w, gun);
    reloadPost(S, w, gun, ap, kit);
    return mag.position.clone().add(gun.p);
  };
  // One drop, frame after frame: the gun moves away, the falling magazine does not go with it.
  const a = at(plan.fall + 0.01, 1, 0);
  const b = at(plan.fall + 0.02, 2, 0.5);
  assert.ok(Math.abs(b.x - a.x) < 0.01, `the falling magazine stays where it was let go (${(b.x - a.x).toFixed(3)} m)`);
  // A new reload whose first frame comes late, deep in its drop: it starts from this gun, not the old one.
  const c = at(plan.fall + 0.12, 9, 2);
  assert.ok(Math.abs(c.x - 2) < 0.1, `a new drop starts at the gun (${c.x.toFixed(3)} m, the gun at 2 m)`);
  w.dispose();
});

test('the Judge lets its empty speed loader go: the same prop falls free from the hand and is hidden, before the end', { skip }, () => {
  const { driver, vm, rig } = stage('judge', 'reload');
  const def = WEAPONS.judge;
  const times = cylinderTimes(def);
  const loaders = () => rig.children.filter((c) => c.name === 'prop:speedloader_44');
  const hand = new THREE.Vector3();
  let start = -1;
  let first = null;
  const away = [];
  const ys = [];
  driver.stepTo(3, (dt, fr) => {
    vm.update(dt, fr);
    const st = driver.state;
    if (start < 0 && st.reloadPhase === RELOAD.MAG) start = driver.time;
    if (start < 0 || st.reloadPhase !== RELOAD.MAG) return;
    const t = st.reloadTimer;
    const [loader, ...more] = loaders();
    assert.equal(more.length, 0, 'one loader prop');
    if (!loader) return;
    if (!first) first = loader;
    assert.equal(loader, first, 'always the same prop');
    if (t > times.loaderDrop + 0.03 && t < times.loaderDrop + LOADER_FALL - 0.01) {
      assert.ok(loader.visible, `falling, drawn (${t.toFixed(3)} s)`);
      rig.getObjectByName('arm1:2').getWorldPosition(hand);
      away.push(loader.position.distanceTo(hand));
      ys.push(loader.position.y);
    }
    if (t > times.loaderDrop + LOADER_FALL + 0.01) assert.equal(loader.visible, false, `gone after its fall (${t.toFixed(3)} s)`);
    if (t > times.eject && t < times.loaderShown - 0.01) assert.equal(loader.visible, false, `not shown while the empties fly (${t.toFixed(3)} s)`);
  });
  assert.ok(ys.length > 6, `${ys.length} frames of fall`);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] < ys[i - 1], 'it only goes down');
  assert.ok(away[away.length - 1] > away[0] + 0.05, 'it leaves the hand');
  vm.dispose();
});

test('camo rebuild frees the merged meshes: each merged geometry and the rig skeleton of the old gun are disposed, once', { skip }, async () => {
  // The merged geometry and the skeleton are the rig's own; a camo change rebuilds the rig, so a
  // leak there would grow with every camo the player tries.
  const real = await realModels();
  const { driver, vm, rig } = stage('judge', 'idle', real);
  let camo = 'stock';
  driver.ctx.game.getLocalId = () => 1;
  driver.ctx.game.getPlayer = () => ({ id: 1, camo });
  driver.stepTo(0.3, (dt, fr) => vm.update(dt, fr));
  const old = rig.children.find((c) => c.name === 'viewmodel-weapon:judge');
  const skinned = [];
  old.traverse((o) => o.isSkinnedMesh && skinned.push(o));
  assert.ok(skinned.length >= 2, `the judge draws ${skinned.length} merged meshes`);
  const freed = new Map(skinned.map((o) => [o.geometry, 0]));
  for (const g of freed.keys()) g.addEventListener('dispose', () => freed.set(g, freed.get(g) + 1));
  const skeleton = skinned[0].skeleton;
  let skeletonFreed = 0;
  const free = skeleton.dispose.bind(skeleton);
  skeleton.dispose = () => {
    skeletonFreed++;
    free();
  };
  camo = 'crimson';
  driver.stepTo(0.6, (dt, fr) => vm.update(dt, fr));
  assert.notEqual(rig.children.find((c) => c.name === 'viewmodel-weapon:judge'), old, 'the gun was rebuilt');
  assert.deepEqual([...freed.values()], skinned.map(() => 1), 'every merged geometry disposed once');
  assert.equal(skeletonFreed, 1, 'the rig skeleton disposed once');
  vm.dispose();
});

test('camo: a new local camo rebuilds the held gun at its next draw, never mid-reload, and the gun stays drawn', { skip }, () => {
  const { driver, vm, rig } = stage('kr7', 'reload');
  const built = [];
  const models = driver.ctx.weaponModels;
  driver.ctx.weaponModels = { ...models, buildWeaponModel: (id, o) => (built.push(o && o.camo), null) };
  let camo = 'stock';
  driver.ctx.game.getLocalId = () => 1;
  driver.ctx.game.getPlayer = () => ({ id: 1, camo });
  const held = () => rig.children.filter((c) => c.name === 'viewmodel-weapon:kr7');
  // Until the reload starts.
  driver.stepTo(0.3, (dt, fr) => vm.update(dt, fr));
  assert.deepEqual(built, ['stock']);
  const first = held()[0];
  assert.ok(first && first.visible, 'the gun is drawn');
  // A camo equipped mid-reload waits for the reload to end.
  let rebuiltDuringReload = false;
  camo = 'crimson';
  driver.stepTo(5, (dt, fr) => {
    vm.update(dt, fr);
    if (driver.state.reloadPhase > 0 && built.length > 1) rebuiltDuringReload = true;
  });
  assert.equal(rebuiltDuringReload, false, 'never in the middle of a reload');
  assert.equal(driver.state.reloadPhase, 0, 'the script reloaded and finished');
  assert.deepEqual(built, ['stock', 'crimson'], 'rebuilt once, in the new camo');
  const now = held();
  assert.equal(now.length, 1, 'the old gun left the rig');
  assert.notEqual(now[0], first);
  assert.equal(now[0].visible, true, 'the new gun is drawn');
});

test('camo programs: at its init the view compiles the camo warm-up (weaponModels.buildCamoWarmup, plain and skinned) hidden in the first-person scene, once, and drops it; building guns warms nothing more', { skip }, async () => {
  const viewCamera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 10);
  const viewScene = new THREE.Scene();
  viewScene.add(viewCamera);
  const compiled = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const asked = [];
  const ctx = {
    world: pad(),
    engine: {
      viewCamera,
      camera: new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 1000),
      viewScene,
      setViewLight() {},
      precompile(o) {
        let inView = false;
        for (let n = o; n; n = n.parent) if (n === viewScene) inView = true;
        compiled.push({ name: o.name, inView, visible: o.visible });
        return o.name === 'camo-warmup' ? gate : Promise.resolve();
      },
    },
    materials: null,
    weaponModels: {
      buildWeaponModel: () => null,
      buildEquipmentModel: () => new THREE.Group(),
      buildCamoWarmup(opts) {
        asked.push(opts);
        const g = new THREE.Group();
        g.name = 'camo-warmup';
        g.visible = false;
        return g;
      },
    },
  };
  const driver = createDriver(ctx, { weapon: 'kr7', script: 'idle' });
  const vm = createViewmodel();
  vm.init(driver.ctx);
  const rig = vm._dev.rig;
  await new Promise((resolve) => setTimeout(resolve, 0));
  const warm = compiled.filter((c) => c.name === 'camo-warmup');
  assert.equal(warm.length, 1, 'compiled at init, before any gun');
  assert.deepEqual(asked, [{ skinned: true, lens: true }], 'plain and skinned meshes (a rig draws shared finishes skinned), and the scope glass (a killcam can put a Longbow in the hands of a player who never held one)');
  assert.ok(warm[0].inView, 'in the first-person scene');
  assert.equal(warm[0].visible, false, 'never drawn');
  release();
  await gate;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(rig.getObjectByName('camo-warmup'), undefined, 'dropped once compiled');
  driver.stepTo(1, (dt, fr) => vm.update(dt, fr));
  assert.equal(compiled.filter((c) => c.name === 'camo-warmup').length, 1, 'never again: a gun built warms nothing');
  vm.dispose();
});

test('camo programs (I1): the warm-up holds every (pattern kind program, plain or skinned) a real first-person rig draws a camo with, for every weapon and every camo kind', { skip }, async () => {
  const materials = createMaterials({ textureSize: 64, loaders: {} });
  await materials.init({ debug: { reportError() {}, registerCommand() {} } });
  const models = createWeaponModels({ prewarm: false });
  await models.init({ materials, debug: { reportError: (s, e) => assert.fail(`${s}: ${e && e.message}`) } });
  const ctx = { weaponModels: models, materials };
  const pairs = (root) => {
    const out = new Set();
    root.traverse((o) => {
      if (o.isMesh && o.material?.blFeatures?.camo) out.add(`${o.material.customProgramCacheKey()}|${o.isSkinnedMesh ? 'skinned' : 'plain'}`);
    });
    return out;
  };
  const needed = new Set();
  for (const id of WEAPON_IDS) {
    for (const camo of CAMO_WARMUP) {
      const rig = createWeaponRig(ctx, id, camo);
      for (const p of pairs(rig.model)) needed.add(p);
    }
  }
  assert.ok([...needed].some((p) => p.endsWith('|skinned')), 'some rigs draw a camo skinned (the merge by material)');
  const warm = models.buildCamoWarmup({ skinned: true });
  const have = pairs(warm);
  for (const p of needed) assert.ok(have.has(p), `the warm-up misses ${p}`);
  assert.equal(warm.visible, false);
  const lens = [];
  models.buildCamoWarmup({ skinned: true, lens: true }).traverse((o) => {
    if (o.isMesh && /glass_lens/.test(o.material?.name || o.name)) lens.push(o.isSkinnedMesh ? 'skinned' : 'plain');
  });
  assert.deepEqual(lens.sort(), ['plain', 'skinned'], 'with `lens`: the scope glass, plain and skinned');
  const plainOnly = pairs(models.buildCamoWarmup());
  assert.ok([...plainOnly].every((p) => p.endsWith('|plain')) && plainOnly.size === CAMO_WARMUP.length, 'the world warm-up: one plain mesh per kind');
  models.dispose();
  materials.dispose();
});

test('a match load builds the loadout\'s guns hidden in the rig for the warm-up, and the spawn finds them built', { skip }, () => {
  const { driver, vm, rig } = stage('kr7', 'idle');
  driver.ctx.settings = { get: (key) => (key === 'loadout' ? { primary: 'vesper', secondary: 'p9', tactical: 'smoke' } : undefined) };
  driver.ctx.engine.precompile = () => Promise.resolve();
  const guns = () => rig.children.filter((c) => c.name.startsWith('viewmodel-weapon:'));
  vm.onMatchStart();
  const built = guns();
  assert.deepEqual(built.map((c) => c.name).sort(), ['viewmodel-weapon:p9', 'viewmodel-weapon:vesper']);
  assert.ok(built.every((c) => !c.visible), 'built hidden, behind the loading screen');
  driver.ctx.events.emit(EV.LOCAL_SPAWNED, { loadout: { primary: 'vesper', secondary: 'p9', tactical: 'smoke' } });
  for (const c of built) assert.ok(guns().includes(c), 'the spawn reuses them');
  vm.dispose();
});

test('the smear never draws the knife going to the wound: a kill\'s finisher adds no sweep', { skip }, asOld(() => {
  /** Per frame: the knife's turn, whether the smear is drawn, and its newest point. */
  const run = (script) => {
    const { driver, vm, rig } = stage('kr7', script);
    const frames = [];
    driver.stepTo(0.9, (dt, fr) => {
      vm.update(dt, fr);
      const knife = rig.children.find((c) => c.name === 'prop:knife');
      const trail = rig.getObjectByName('viewmodel-knife-trail');
      const pos = trail.geometry.attributes.position.array;
      frames.push({ q: knife.quaternion.clone(), on: trail.visible, head: new THREE.Vector3(pos[0], pos[1], pos[2]) });
    });
    vm.dispose();
    return frames;
  };
  const hit = run('knife_slash');
  const kill = run('knife_slashkill');
  // The finisher takes the knife over where the two runs part.
  const from = kill.findIndex((f, i) => f.q.angleTo(hit[i].q) > 1e-3);
  assert.ok(from > 0, 'the kill plays its finisher');
  assert.ok(kill.slice(0, from).some((f) => f.on), 'the cut was smeared before it');
  // From there on the smear only fades: its newest point stays where the cut left it.
  let moved = 0;
  for (let i = from + 1; i < kill.length; i++) if (kill[i].on && kill[i - 1].on && kill[i].head.distanceTo(kill[i - 1].head) > 1e-6) moved++;
  assert.equal(moved, 0, `the smear followed the finisher for ${moved} frames`);
}));

/** A stage whose game can hand the viewmodel a killcam subject, and the subject's P9 (CONTRACT 7.5). */
function killcamStage() {
  const st = stage('kr7', 'idle');
  const { driver } = st;
  let release;
  const linked = new Promise((r) => (release = r));
  driver.ctx.engine.precompile = () => linked;
  const box = { subject: null };
  driver.ctx.game.getViewSubject = () => box.subject;
  driver.ctx.game.getPlayer = () => null;
  driver.ctx.game.getLocalId = () => 1;
  const view = { ...driver.view, weaponId: 'p9', active: true, alive: true, firstPerson: true, adsProgress: 0, lean: 0 };
  const state = { ...driver.state, weapons: ['p9', 'p9'], slot: 0, reloadPhase: 0, reloadTimer: 0, switchTimer: 0, nextSlot: -1, meleeTimer: 0, equipPhase: 0, cycleTimer: 0, team: 2 };
  const replay = (phase, active) => driver.ctx.events.emit(EV.REPLAY_STATE, { active, phase, kind: 'killcam', subjectId: 5, victimId: 1, label: 'killed', shot: 0, shots: 1, reason: '', weapons: phase === 'lead' ? [WEAPONS.p9.index] : [], camo: 'stock', team: 2 });
  const sized = () => st.rig.children.filter((c) => c.name.startsWith('viewmodel-weapon:')).every((c) => Math.abs(c.scale.x - 1) < 1e-9);
  const armsShown = () => st.rig.getObjectByName('viewmodel-arms')?.visible !== false;
  return { ...st, release, box, view, state, replay, sized, armsShown, settle: () => new Promise((r) => setTimeout(r, 0)) };
}

test('the killcam beat warm draw never strands the hands: a cut in the middle of it draws arms and a full-size gun', { skip }, async () => {
  const k = killcamStage();
  k.driver.stepTo(0.2, (dt, fr) => k.vm.update(dt, fr));
  k.replay('lead', false);
  // Not drawn before its program has linked (a draw would link it on that frame).
  k.vm.update(DT, k.driver.frame);
  await k.settle();
  k.vm.update(DT, k.driver.frame);
  assert.ok(k.sized(), 'no warm draw before the link');
  k.release();
  await k.settle();
  k.vm.update(DT, k.driver.frame);
  assert.ok(!k.sized(), 'linked: the warm draw runs');
  // The cut, one frame into the warm draw.
  k.box.subject = { id: 5, view: k.view, state: k.state, team: 2, camo: 'stock' };
  k.replay('play', true);
  k.vm.update(DT, k.driver.frame);
  const gun = k.rig.children.find((c) => c.name === 'viewmodel-weapon:p9' && c.visible);
  assert.ok(gun, 'the P9 of the killer drawn');
  assert.ok(k.sized(), 'every gun at its size');
  assert.ok(k.armsShown(), 'the arms drawn');
  k.vm.dispose();
});

test("a two-shot's guns are warmed each in its holder's camo: neither cut builds a gun (the dropper in Crimson, the finisher stock)", { skip }, async () => {
  const k = killcamStage();
  const made = [];
  k.driver.ctx.engine.precompile = (model) => {
    made.push(model.name);
    return Promise.resolve();
  };
  k.driver.stepTo(0.2, (dt, fr) => k.vm.update(dt, fr));
  const emit = (phase, active, shot, label) =>
    k.driver.ctx.events.emit(EV.REPLAY_STATE, { active, phase, kind: 'killcam', subjectId: 5, victimId: 1, label, shot, shots: 2, reason: '', weapons: [WEAPONS.vesper.index, WEAPONS.warden.index], camos: ['crimson', 'stock'], team: 2 });
  emit('lead', false, 0, 'dropped');
  await k.settle();
  for (let i = 0; i < 4; i++) k.vm.update(DT, k.driver.frame);
  const warmed = made.length;
  assert.ok(warmed >= 2, `the beat built both guns: ${made.join(', ')}`);
  // DROPPED: the dropper's Vesper in Crimson.
  k.box.subject = { id: 7, view: { ...k.view, weaponId: 'vesper' }, state: { ...k.state, weapons: ['vesper', 'p9'] }, team: 2, camo: 'crimson' };
  emit('play', true, 0, 'dropped');
  k.vm.update(DT, k.driver.frame);
  assert.ok(k.rig.children.find((c) => c.name === 'viewmodel-weapon:vesper' && c.visible), 'the Vesper drawn');
  assert.deepEqual(made.slice(warmed), [], 'nothing built on the cut into the dropper');
  // FINISHED: the finisher's stock Warden.
  k.box.subject = { id: 5, view: { ...k.view, weaponId: 'warden' }, state: { ...k.state, weapons: ['warden', 'p9'] }, team: 2, camo: 'stock' };
  emit('play', true, 1, 'finished');
  k.vm.update(DT, k.driver.frame);
  assert.ok(k.rig.children.find((c) => c.name === 'viewmodel-weapon:warden' && c.visible), 'the Warden drawn');
  assert.deepEqual(made.slice(warmed), [], 'nothing built on the cut into the finisher');
  k.vm.dispose();
});

test('the killcam beat warm draw never runs on the living: a link that comes after the killcam warms nothing', { skip }, async () => {
  const k = killcamStage();
  k.driver.stepTo(0.2, (dt, fr) => k.vm.update(dt, fr));
  k.replay('lead', false);
  k.box.subject = { id: 5, view: k.view, state: k.state, team: 2, camo: 'stock' };
  k.replay('play', true);
  k.vm.update(DT, k.driver.frame);
  k.box.subject = null;
  k.replay('end', false);
  k.vm.update(DT, k.driver.frame);
  // Linked only now, back in the player's own hands.
  k.release();
  await k.settle();
  for (let i = 0; i < 3; i++) {
    k.vm.update(DT, k.driver.frame);
    assert.ok(k.sized(), `frame ${i}: every gun at its size`);
    assert.ok(k.armsShown(), `frame ${i}: the arms drawn`);
  }
  k.vm.dispose();
});

test('inspect on the rig: the gun turns through the flourish, ends at 1.6 s, cancels on demand and never starts mid-reload', { skip }, () => {
  const { driver, vm, rig } = stage('kr7', 'idle');
  const gun = () => rig.children.find((c) => c.name === 'viewmodel-weapon:kr7');
  let home = null;
  let mid = null;
  let started = false;
  driver.stepTo(2.6, (dt, fr) => {
    vm.update(dt, fr);
    if (!started && fr.time > 0.4) {
      started = true;
      home = gun().quaternion.clone();
      driver.ctx.events.emit(EV.INPUT_ACTION, { action: 'inspect', down: true });
      assert.equal(vm.isInspecting(), true, 'inspect starts from the idle hold');
    }
    if (started && fr.time > 1.05 && !mid) mid = gun().quaternion.clone();
  });
  assert.ok(mid, 'a mid-inspect frame was drawn');
  assert.ok(home.angleTo(mid) > 0.3, `the gun has turned (${THREE.MathUtils.radToDeg(home.angleTo(mid)).toFixed(1)} deg)`);
  assert.equal(vm._dev.sample.inspectT, -1, 'after 1.6 s the inspect is over');
  assert.equal(vm.isInspecting(), false);
  assert.ok(gun().quaternion.angleTo(home) < 0.05, 'and the gun is home again');
  // A cancel (input's fire press) ends it at once, on the next frame.
  driver.ctx.events.emit(EV.INPUT_ACTION, { action: 'inspect', down: true });
  assert.equal(vm.isInspecting(), true);
  vm.cancelInspect();
  assert.equal(vm.isInspecting(), false, 'cancelInspect ends it (input calls this on a fire/ADS press)');
  vm.dispose();

  // Blocked while reloading: the reload action is running, so inspect never starts.
  const r = stage('kr7', 'reload');
  let sent = false;
  r.driver.stepTo(1.2, (dt, fr) => {
    r.vm.update(dt, fr);
    if (!sent && fr.time > 0.5) {
      sent = true;
      assert.equal(r.vm._dev.sample.act, 3, 'the reload is running (ACT.RELOAD)');
      r.driver.ctx.events.emit(EV.INPUT_ACTION, { action: 'inspect', down: true });
      assert.equal(r.vm.isInspecting(), false, 'inspect is blocked while reloading');
    }
  });
  assert.ok(sent, 'the blocked attempt was made');
  r.vm.dispose();
});
