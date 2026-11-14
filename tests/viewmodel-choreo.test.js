// Pure logic of the first-person rig: the reload timelines stay in step with
// the WeaponDef timings (CONTRACT 9.8), the state sampler reads the predicted
// timers the way the choreography expects, and the arm mesh stays in budget.

import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPON_LIST, WEAPONS, MELEE } from '../shared/weapons.js';
import { BUTTON, DT, RELOAD, KNIFE_SLOT, MELEE_KIND } from '../shared/constants.js';
import { simStatus } from '../shared/simStatus.js';
import { createWorld } from '../shared/sim/world.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createPlayerState, resetForSpawn, createInputCmd, createSimOut, resetSimOut, heldWeaponId } from '../shared/playerState.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { reloadPlan } from '../client/src/view/reloads.js';
import { evalTrack, evalScalar, spring, springStep } from '../client/src/view/mathx.js';
import { createSample, sampleState, ACT } from '../client/src/view/sample.js';
import { createLayers } from '../client/src/view/layers.js';
import { buildArm, fingerBindFrames, BONES_PER_ARM } from '../client/src/view/handGeo.js';
import { POSES, POSE_SIZE, blendPose } from '../client/src/view/fingerPoses.js';
import { tuningFor } from '../client/src/view/tuning.js';

const MAG_WEAPONS = WEAPON_LIST.filter((w) => w.reloadType === 'mag' && w.reloadStyle !== 'cylinder');

function pad() {
  const b = new MapBuilder({ id: 'vm_pad', name: 'Pad', blurb: 'Flat pad for the viewmodel tests.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  b.seal();
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 }));
}

function view(state) {
  return {
    active: true, alive: true, firstPerson: true, x: 0, y: 1.62, z: 0, yaw: state.yaw, pitch: state.pitch, fov: 60, speed: 0,
    adsProgress: state.adsProgress, crouchT: state.crouchT, onGround: state.onGround, sprinting: state.sprinting, sliding: state.sliding,
    weaponId: heldWeaponId(state), health: 100,
  };
}

test('magazine reloads: the magazine is out before reloadAmmoAt and seated exactly at it', () => {
  const out = new Float32Array(4);
  for (const def of MAG_WEAPONS) {
    for (const empty of [false, true]) {
      const plan = reloadPlan(def, empty);
      const A = empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt;
      const T = empty ? def.reloadEmptyTime : def.reloadTime;
      assert.equal(plan.A, A, `${def.id} ammo time`);
      assert.equal(plan.T, T, `${def.id} total time`);
      assert.equal(evalTrack(plan.mag, 0, out, 3)[0], 0, `${def.id}: seated at the start`);
      assert.ok(evalTrack(plan.mag, A * 0.7, out, 3)[0] > 0.05, `${def.id}: out of the well before the insert`);
      assert.ok(evalTrack(plan.mag, A - 0.04, out, 3)[0] > 0, `${def.id}: still going in just before the insert`);
      evalTrack(plan.mag, A, out, 3);
      assert.equal(out[0], 0, `${def.id}: seated at reloadAmmoAt`);
      assert.equal(out[2], 0, `${def.id}: in the gun, not at the pouch`);
      assert.ok(plan.magHidden[1] < A, `${def.id}: visible again before the insert`);
      for (const key of plan.hand) assert.ok(key[1] <= T + 1e-9, `${def.id}: support hand done by the end (${key[2]})`);
      assert.equal(plan.hand[plan.hand.length - 1][2], 'gripL', `${def.id}: support hand ends on the fore-end`);
      assert.equal(evalScalar(plan.gunW, T), 0, `${def.id}: gun back in the hold at the end`);
      assert.ok(plan.gunW[plan.gunW.length - 1][0] <= T, `${def.id}: gun pose done by the end`);
    }
  }
});

test('empty reloads work the bolt between reloadEmptyAmmoAt and reloadEmptyTime', () => {
  for (const def of MAG_WEAPONS) {
    const plan = reloadPlan(def, true);
    assert.ok(plan.bolt, `${def.id}: has a bolt track`);
    assert.ok(plan.boltDone > def.reloadEmptyAmmoAt && plan.boltDone < def.reloadEmptyTime, `${def.id}: bolt home at ${plan.boltDone}`);
    assert.equal(evalScalar(plan.bolt, def.reloadEmptyTime), 0, `${def.id}: bolt closed at the end`);
    if (def.action !== 'bolt_manual') {
      assert.ok(evalScalar(plan.bolt, def.reloadEmptyAmmoAt * 0.5) > 0.5, `${def.id}: locked open while the magazine is out`);
    }
    assert.equal(reloadPlan(def, false).bolt, null, `${def.id}: a tactical reload leaves the bolt alone`);
  }
});

test('the state sampler follows the real sim through a reload, a cycle and a knife swing', { skip: simStatus().weapons ? false : 'weapon sim is a placeholder' }, () => {
  const world = pad();
  const st = createPlayerState(1);
  const cmd = createInputCmd();
  const out = createSimOut();
  const S = createSample();
  const step = (buttons) => {
    cmd.seq += 1;
    cmd.buttons = buttons;
    resetSimOut(out);
    stepPlayer(st, cmd, world, DT, out);
  };
  // Shotgun: one shot starts a pump cycle whose clock runs from the shot.
  resetForSpawn(st, 0, 0, 0, 0, { primary: 'hammer', secondary: 'p9', tactical: 'flash' });
  st.switchTimer = 0;
  st.spawnProt = 0;
  step(0);
  step(BUTTON.FIRE);
  assert.ok(out.fired, 'fired');
  sampleState(S, st, view(st), 1);
  assert.equal(S.act, ACT.CYCLE);
  assert.ok(Math.abs(S.cycleT) < 1e-9, 'cycle clock starts at the shot');
  for (let i = 0; i < 6; i++) step(0);
  sampleState(S, st, view(st), 1);
  assert.ok(Math.abs(S.cycleT - 6 * DT) < 1e-6, 'cycle clock counts up');
  // Half way between two ticks the clock is half a tick behind the latest state.
  sampleState(S, st, view(st), 0.5);
  assert.ok(Math.abs(S.cycleT - 5.5 * DT) < 1e-6, 'interpolated with alpha');
  // Reload: shell phases are reported with the time into each phase.
  while (st.cycleTimer > 0) step(0);
  step(BUTTON.RELOAD);
  sampleState(S, st, view(st), 1);
  assert.equal(S.act, ACT.RELOAD);
  assert.equal(S.reloadPhase, RELOAD.SHELL_START);
  // A knife swing takes over from the reload and reports its own clock.
  step(0);
  step(BUTTON.MELEE);
  sampleState(S, st, view(st), 1);
  assert.equal(S.act, ACT.MELEE);
  assert.ok(S.meleeT >= 0 && S.meleeT < 2 * DT, `melee clock ${S.meleeT}`);
  for (let i = 0; i < Math.ceil(MELEE.swingTime / DT) + 1; i++) step(0);
  sampleState(S, st, view(st), 1);
  assert.notEqual(S.act, ACT.MELEE, 'swing over before the cooldown ends');
  // A spawn starts in the draw.
  resetForSpawn(st, 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  sampleState(S, st, view(st), 1);
  assert.equal(S.act, ACT.DRAW);
  assert.equal(S.switchU, 0);
});

test('sampling the knife slot through draw, idle and both attacks never throws', { skip: simStatus().weapons ? false : 'weapon sim is a placeholder' }, () => {
  // Until the knife has its own first-person animation (and a sample of its own), the rig draws
  // nothing while it is in the hands: the sample is not valid, so no gun is drawn either.
  const world = pad();
  const st = createPlayerState(1);
  const cmd = createInputCmd();
  const out = createSimOut();
  const S = createSample();
  resetForSpawn(st, 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  st.switchTimer = 0;
  st.spawnProt = 0;
  const step = (buttons, slot) => {
    cmd.seq += 1;
    cmd.buttons = buttons;
    cmd.slot = slot;
    resetSimOut(out);
    stepPlayer(st, cmd, world, DT, out);
  };
  const seen = new Set();
  /** Sample as the game does (the view names what is in the hands) and as a stale frame that still names the gun. */
  const sample = () => {
    for (const alpha of [0, 0.5, 1]) {
      sampleState(S, st, view(st), alpha);
      if (st.slot === KNIFE_SLOT) assert.equal(S.valid, false, 'nothing of a gun is drawn with the knife in the hands');
      else assert.ok(S.valid && S.weaponId === 'kr7' && Number.isFinite(S.ammo), 'the gun until it is put away');
      sampleState(S, st, { ...view(st), weaponId: 'kr7' }, alpha);
      assert.ok(S.valid && Number.isFinite(S.ammo) && Number.isFinite(S.reserve) && Number.isFinite(S.switchU), 'a stale frame stays finite');
      if (st.slot === KNIFE_SLOT) assert.equal(S.act, ACT.IDLE, 'a stale frame holds the gun at rest');
    }
    if (st.slot === KNIFE_SLOT) {
      if (st.switchTimer > 0) seen.add(st.nextSlot >= 0 ? 'holster' : 'draw');
      else if (st.meleeTimer > 0) seen.add(st.meleeKind === MELEE_KIND.STAB ? 'stab' : 'slash');
      else seen.add('idle');
    }
  };
  // The gun goes down and the knife comes up.
  for (let i = 0; i < Math.ceil((WEAPONS.kr7.holsterTime + MELEE.drawTime) / DT) + 10; i++) {
    step(0, KNIFE_SLOT);
    sample();
  }
  assert.equal(st.slot, KNIFE_SLOT, 'the knife is out');
  // A slash, then a stab, each through its whole cooldown.
  for (const [button, attack] of [[BUTTON.FIRE, MELEE.slash], [BUTTON.ADS, MELEE.stab]]) {
    step(button, KNIFE_SLOT);
    sample();
    for (let i = 0; i < Math.ceil(attack.cooldown / DT) + 2; i++) {
      step(0, KNIFE_SLOT);
      sample();
    }
  }
  // And back to the gun: the knife goes down first.
  for (let i = 0; i < Math.ceil((MELEE.holsterTime + WEAPONS.kr7.drawTime) / DT) + 2; i++) {
    step(0, 0);
    sample();
  }
  assert.equal(st.slot, 0);
  assert.deepEqual([...seen].sort(), ['draw', 'holster', 'idle', 'slash', 'stab']);
});

test('the sampler lowers the weapon into the sprint pose for the whole of a mantle', () => {
  const st = createPlayerState(1);
  resetForSpawn(st, 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  st.switchTimer = 0;
  const S = createSample();
  sampleState(S, st, view(st), 1);
  assert.equal(S.sprinting, false);
  assert.equal(S.sprintOut, 0);
  // Climbing: hands on the ledge, weapon down, exactly like a sprint (the sim blocks fire and ADS).
  st.mantleTotal = 0.4;
  st.mantleTimer = 0.25;
  sampleState(S, st, view(st), 1);
  assert.equal(S.sprinting, true, 'sprint pose while climbing');
  assert.equal(S.sprintOut, 1);
});

test('tactical sprint: the sampler reports it and the layers raise the weapon into its pose and back', () => {
  const st = createPlayerState(1);
  resetForSpawn(st, 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  st.switchTimer = 0;
  st.sprinting = true;
  st.tacSprinting = true;
  const S = createSample();
  sampleState(S, st, { ...view(st), sprinting: true }, 1);
  assert.equal(S.tacSprint, true);
  const layers = createLayers();
  for (let i = 0; i < 30; i++) layers.update(1 / 60, S, i / 60, 3.4);
  assert.ok(layers.tac > 0.99, `raised after half a second: ${layers.tac}`);
  st.tacSprinting = false;
  sampleState(S, st, { ...view(st), sprinting: true }, 1);
  assert.equal(S.tacSprint, false);
  for (let i = 0; i < 20; i++) layers.update(1 / 60, S, 1 + i / 60, 3.4);
  assert.ok(layers.tac < 0.01, `lowered back to a plain sprint: ${layers.tac}`);
});

test('arm mesh: budget, weights and bones', () => {
  const lb = buildArm();
  const tris = (lb.tris[0].length + lb.tris[1].length) / 3;
  assert.ok(tris * 2 <= 14600, `both arms ${tris * 2} triangles`);
  // The heaviest weapon CONTRACT 9.6 allows, plus the largest prop that is drawn together with a weapon of that size (a shell).
  assert.ok(tris * 2 + 14000 + 1200 <= 30000, 'arms, the heaviest weapon and a shell stay inside the 30k budget');
  for (let i = 0; i < lb.vertexCount; i++) {
    const w = lb.weight[i * 4] + lb.weight[i * 4 + 1];
    assert.ok(Math.abs(w - 1) < 1e-6, `vertex ${i} weights sum to ${w}`);
    assert.ok(lb.bone[i * 4] < BONES_PER_ARM && lb.bone[i * 4 + 1] < BONES_PER_ARM);
    assert.ok(Number.isFinite(lb.pos[i * 3]) && Number.isFinite(lb.pos[i * 3 + 1]) && Number.isFinite(lb.pos[i * 3 + 2]));
  }
  const normals = lb.normals();
  for (let i = 0; i < normals.length; i++) assert.ok(Number.isFinite(normals[i]));
  // Three bones per finger and thumb, each with a right-handed orthonormal bind basis.
  const frames = fingerBindFrames();
  assert.equal(frames.length, 15);
  for (const f of frames) {
    const cx = f.y[1] * f.z[2] - f.y[2] * f.z[1];
    const cy = f.y[2] * f.z[0] - f.y[0] * f.z[2];
    const cz = f.y[0] * f.z[1] - f.y[1] * f.z[0];
    assert.ok(Math.hypot(cx - f.x[0], cy - f.x[1], cz - f.x[2]) < 1e-6, `bone ${f.bone} basis`);
  }
});

test('every weapon has a fitted hold and the poses blend cleanly', () => {
  for (const def of WEAPON_LIST) {
    const t = tuningFor(def.id);
    assert.ok(t.grips.gripR && t.grips.gripL, `${def.id}: both hands have a grip`);
    for (const name in t.grips) {
      const g = t.grips[name];
      assert.ok(POSES[g.pose], `${def.id}.${name}: pose ${g.pose}`);
      const onGun = def.anchors.includes(g.node) || def.parts.includes(g.node);
      assert.ok(onGun, `${def.id}.${name}: holds "${g.node}", which the weapon has`);
    }
    assert.ok(t.adsFov > 10 && t.adsFov <= 55, `${def.id}: ads fov`);
    if (def.reloadType === 'mag' && def.reloadStyle !== 'cylinder') assert.ok(t.grips.mag, `${def.id}: a grip on the magazine`);
    if (def.action === 'bolt_manual' || def.reloadStyle === 'mag_rifle' || def.reloadStyle === 'mag_smg' || def.reloadStyle === 'belt_box') assert.ok(t.grips.bolt, `${def.id}: a grip on the bolt`);
  }
  assert.ok(WEAPONS.judge && tuningFor('judge').grips.cyl, 'revolver: cradle grip');
  const mixed = blendPose(new Float32Array(POSE_SIZE), POSES.open, POSES.fist, 0.5);
  const len = Math.hypot(mixed[0], mixed[1], mixed[2], mixed[3]);
  assert.ok(Math.abs(len - 1) < 1e-5, 'thumb orientation stays a unit quaternion');
});

test('springs settle and never blow up on a slow frame', () => {
  const s = spring();
  s.v = 5;
  for (let i = 0; i < 40; i++) springStep(s, 0, 300, 26, 0.1);
  assert.ok(Math.abs(s.x) < 1e-3 && Math.abs(s.v) < 1e-2);
});
