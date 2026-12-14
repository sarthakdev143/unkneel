// Pure logic of the first-person rig: the reload timelines stay in step with
// the WeaponDef timings (CONTRACT 9.8), the state sampler reads the predicted
// timers the way the choreography expects, and the arm mesh stays in budget.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { WEAPON_LIST, WEAPONS, MELEE, meleeParams } from '../shared/weapons.js';
import { BUTTON, DT, RELOAD, KNIFE_SLOT, MELEE_KIND } from '../shared/constants.js';
import { simStatus } from '../shared/simStatus.js';
import { createWorld } from '../shared/sim/world.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createPlayerState, resetForSpawn, createInputCmd, createSimOut, resetSimOut, heldWeaponId } from '../shared/playerState.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { reloadPlan } from '../client/src/view/reloads.js';
import { reloadKind, MAG_FALL } from '../client/src/view/reloadPlans.js';
import { handPre, cylinderBeats, cylinderTimes, shellEndBeats, LOADER_FALL } from '../client/src/view/reloadsHand.js';
import { CASES_GONE } from '../client/src/view/spentCases.js';
import { evalTrack, evalScalar, spring, springStep, frame, EASE } from '../client/src/view/mathx.js';
import { createSample, sampleState, ACT } from '../client/src/view/sample.js';
import { createLayers, lookLag, PEEK } from '../client/src/view/layers.js';
import { leanRoll } from '../shared/pose.js';
import { buildArm, fingerBindFrames, BONES_PER_ARM } from '../client/src/view/handGeo.js';
import { POSES, POSE_SIZE, blendPose } from '../client/src/view/fingerPoses.js';
import { tuningFor, KNIFE_TUNE, HIP_FOV, FREE, LOCK_BACK } from '../client/src/view/tuning.js';
import { createActions, knifeTrailWindow, knifeFrame, knifePose, knifeElbow, quickKnifeFrame, KNIFE_TIP, KNIFE_TRAIL_INNER, KNIFE_CONTACT, INSPECT_TIME, inspectPose, inspectSpin } from '../client/src/view/actions.js';
import { createKnifeRest, KNIFE_FINISH_TIME, KNIFE_REST_HOLD, KNIFE_REST_END, createHitStop, HIT_STOP_MS, hitStopFor } from '../client/src/view/knifeOld.js';
import { createActionPose } from '../client/src/view/choreo.js';
import { createKnifeTrail, TRAIL_POINTS, TRAIL_FADE, TRAIL_PEAK, TRAIL_SOFT } from '../client/src/view/knifeTrail.js';
import { createKnifeChain } from '../client/src/game/knifeChain.js';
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
    if (def.action !== 'bolt_manual' && tuningFor(def.id).holdOpen !== false) {
      assert.ok(evalScalar(plan.bolt, def.reloadEmptyAmmoAt * 0.5) > 0.5, `${def.id}: locked open while the magazine is out`);
    }
    assert.equal(reloadPlan(def, false).bolt, null, `${def.id}: a tactical reload leaves the bolt alone`);
  }
});

test('every gun reloads its own way', () => {
  const want = { kr7: 'rifle', warden: 'marksman', vesper: 'smg', longbow: 'bolt', bulwark: 'box', p9: 'pistol' };
  for (const id in want) assert.equal(reloadKind(WEAPONS[id]), want[id], id);
  assert.equal(reloadKind({ id: 'x', reloadStyle: 'mag_smg' }), 'smg', 'an unknown gun falls back on its reload style');
  for (const def of MAG_WEAPONS) {
    for (const empty of [false, true]) assert.equal(reloadPlan(def, empty).kind, reloadKind(def), `${def.id}: the plan is built by its kind`);
  }
});

test('reload beats: sorted, inside (0, T), mag_out before A, mag_in exactly at A, an action beat only on empty', () => {
  for (const def of MAG_WEAPONS) {
    for (const empty of [false, true]) {
      const plan = reloadPlan(def, empty);
      const name = `${def.id} ${empty ? 'empty' : 'tactical'}`;
      const { A, T, beats } = plan;
      assert.ok(Array.isArray(beats) && beats.length >= 2, `${name}: has beats`);
      for (let i = 0; i < beats.length; i++) {
        if (i > 0) assert.ok(beats[i].t >= beats[i - 1].t, `${name}: ${beats[i].id} after ${beats[i - 1].id}`);
        assert.ok(beats[i].t > 0 && beats[i].t < T, `${name}: ${beats[i].id} at ${beats[i].t} inside (0, ${T})`);
      }
      const at = (id) => beats.find((b) => b.id === id);
      assert.ok(at('mag_out') && at('mag_out').t < A, `${name}: mag_out before A`);
      assert.ok(at('mag_in') && at('mag_in').t === A, `${name}: mag_in exactly at A`);
      const action = beats.some((b) => b.id === 'charge' || b.id === 'release' || b.id === 'bolt_close');
      assert.equal(action, empty, `${name}: an action beat ${empty ? 'on' : 'never on'} this reload`);
      assert.ok(plan.homeKick > 0 && Number.isFinite(plan.homeKick), `${name}: homeKick`);
      assert.ok(plan.strip[0] < plan.strip[1] && plan.strip[1] < A, `${name}: the strip accent lies before the insert`);
    }
  }
});

test('every hand target a plan names exists on that gun', () => {
  for (const def of MAG_WEAPONS) {
    const grips = tuningFor(def.id).grips;
    for (const empty of [false, true]) {
      const plan = reloadPlan(def, empty);
      for (const rows of [plan.hand, plan.right]) {
        for (const row of rows || []) assert.ok(row[2] in grips || row[2] in FREE, `${def.id} ${empty ? 'empty' : 'tactical'}: target "${row[2]}" exists`);
      }
    }
  }
});

/** Max of a scalar track over [0, T] in 1 ms steps. */
function trackMax(keys, T) {
  let m = -Infinity;
  for (let t = 0; t <= T + 1e-9; t += 0.001) m = Math.max(m, evalScalar(keys, t));
  return m;
}
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
const beatOf = (plan, id) => plan.beats.find((b) => b.id === id);
/** The rows of plan.hand after the first one that targets `name`. */
function rowsAfter(rows, name) {
  const i = rows.findIndex((r) => r[2] === name);
  return i < 0 ? [] : rows.slice(i + 1);
}
/** The strip accent follows the gun's own magazine: [mag_out - 0.01 A, mag_out + 0.17 A]. */
function assertStrip(plan, name) {
  const out = beatOf(plan, 'mag_out').t;
  near(plan.strip[0], out - 0.01 * plan.A, `${name}: strip starts with the magazine`);
  near(plan.strip[1], out + 0.17 * plan.A, `${name}: strip ends`);
}

test('kr7: a tug test after the seat; on empty the support hand slaps the bolt release and never pulls the handle', () => {
  const def = WEAPONS.kr7;
  const out = new Float32Array(4);
  for (const empty of [false, true]) {
    const plan = reloadPlan(def, empty);
    const { A, D, T } = plan;
    const name = `kr7 ${empty ? 'empty' : 'tactical'}`;
    assert.ok(plan.tugTest, `${name}: has a tug test`);
    near(plan.tugTest[0], A + 0.1 * D, `${name}: tug from`);
    near(plan.tugTest[1], A + 0.22 * D, `${name}: tug to`);
    for (const row of rowsAfter(plan.hand, 'mag')) assert.ok(row[0] >= A + 0.22 * D - 1e-9, `${name}: the hand stays on the magazine through the tug (${row[2]} at ${row[0]})`);
    for (let t = A; t <= T + 1e-9; t += 0.001) assert.equal(evalTrack(plan.mag, t, out, 3)[0], 0, `${name}: the magazine stays seated at ${t.toFixed(3)}`);
    near(beatOf(plan, 'mag_out').t, 0.25 * A, `${name}: mag_out`);
    assertStrip(plan, name);
    if (!empty) {
      assert.equal(plan.bolt, null, `${name}: the bolt is left alone`);
      continue;
    }
    assert.ok(plan.hand.some((r) => r[2] === 'release'), `${name}: the hand goes to the bolt release`);
    assert.ok(!plan.hand.some((r) => r[2] === 'bolt'), `${name}: never to the charging handle`);
    assert.equal(evalScalar(plan.bolt, A + 0.37 * D), LOCK_BACK, `${name}: held open until the slap`);
    assert.equal(evalScalar(plan.bolt, A + 0.42 * D), 0, `${name}: home after it`);
    assert.ok(trackMax(plan.bolt, T) <= LOCK_BACK, `${name}: the bolt is never drawn past its lock`);
    near(beatOf(plan, 'release').t, A + 0.41 * D, `${name}: the release beat`);
    assert.ok(plan.homeKick > 1, `${name}: the gun jolts at the slap`);
  }
  assert.equal(tuningFor('kr7').grips.release.node, 'gripR', 'the release is a grip on the lower');
});

test('warden: the magazine is lined up before it goes in; on empty the firing hand charges while the support hand holds the fore-end and the optic stays near the eye', () => {
  const def = WEAPONS.warden;
  const a = new Float32Array(4);
  const b = new Float32Array(4);
  for (const empty of [false, true]) {
    const plan = reloadPlan(def, empty);
    const { A, D } = plan;
    const name = `warden ${empty ? 'empty' : 'tactical'}`;
    evalTrack(plan.mag, 0.8 * A, a, 3);
    evalTrack(plan.mag, 0.9 * A, b, 3);
    for (let i = 0; i < 3; i++) assert.equal(a[i], b[i], `${name}: the fresh magazine is held still under the well (value ${i})`);
    assert.ok(a[0] > 0, `${name}: and it is out of the well while lined up`);
    near(beatOf(plan, 'mag_out').t, 0.3 * A, `${name}: mag_out`);
    assertStrip(plan, name);
    if (!empty) {
      assert.equal(plan.right, null, `${name}: the firing hand stays on the grip`);
      continue;
    }
    assert.ok(plan.right && plan.right.some((r) => r[2] === 'boltR' && r[0] >= A), `${name}: the firing hand goes to the handle after the insert`);
    assert.ok(!plan.hand.some((r) => r[2] === 'bolt'), `${name}: the support hand never charges`);
    const last = plan.hand[plan.hand.length - 1];
    assert.equal(last[2], 'gripL', `${name}: the support hand ends on the fore-end`);
    assert.ok(last[1] <= A + 0.3 * D + 1e-9, `${name}: and is there by A + 0.3 D`);
    assert.ok(evalScalar(plan.gunW, A + 0.5 * D) <= 0.25, `${name}: the gun is nearly back in the hold for the charge`);
    assert.equal(evalScalar(plan.bolt, A + 0.53 * D), 1, `${name}: the handle is fully back`);
    assert.equal(evalScalar(plan.bolt, A + 0.57 * D), 0, `${name}: and let go`);
    near(beatOf(plan, 'charge').t, A + 0.56 * D, `${name}: the charge beat`);
    assert.equal(plan.boltW, null, `${name}: no cant`);
  }
  assert.equal(tuningFor('warden').grips.boltR.side, 0, 'boltR is a firing-hand grip');
});

test('vesper: the HK slap', () => {
  const def = WEAPONS.vesper;
  const plan = reloadPlan(def, true);
  const { A, D } = plan;
  assert.equal(evalScalar(plan.bolt, 0.5 * A), 0, 'the bolt closed on the last round: forward while the magazine is out');
  assert.equal(evalScalar(plan.bolt, A + 0.35 * D), 1, 'raked back and notched');
  assert.equal(evalScalar(plan.bolt, A + 0.44 * D), 0, 'slapped home');
  const after = plan.hand.filter((r) => r[0] >= A).map((r) => r[2]);
  const rake = after.indexOf('bolt');
  assert.ok(rake >= 0 && after.indexOf('slap') > rake, `the hand hooks the handle, then slaps it (${after.join(', ')})`);
  near(beatOf(plan, 'charge').t, A + 0.43 * D, 'the charge beat is the slap');
  assert.ok(plan.homeKick > 1, 'the gun jolts at the slap');
  for (const empty of [false, true]) {
    const p = reloadPlan(def, empty);
    near(beatOf(p, 'mag_out').t, 0.2 * p.A, `vesper ${empty ? 'empty' : 'tactical'}: a quick strip`);
    assertStrip(p, `vesper ${empty ? 'empty' : 'tactical'}`);
  }
  assert.ok(!reloadPlan(WEAPONS.kr7, true).hand.some((r) => r[2] === 'slap'), 'the kr7 never slaps a handle');
});

test('inspect: 1.6 s keyframed gun pose, home at both ends, tilts through the middle', () => {
  assert.equal(INSPECT_TIME, 1.6, 'the inspect choreography lasts 1.6 s');
  const out = new Float32Array(6);
  inspectPose(0, out);
  assert.deepEqual([...out], [0, 0, 0, 0, 0, 0], 'starts exactly in the idle hold');
  inspectPose(INSPECT_TIME, out);
  assert.deepEqual([...out], [0, 0, 0, 0, 0, 0], 'ends exactly in the idle hold');
  inspectPose(99, out);
  assert.deepEqual([...out], [0, 0, 0, 0, 0, 0], 'past the end it stays home (clamped)');
  inspectPose(0.65, out);
  assert.ok(Math.abs(out[5]) > 15, `mid-inspect the gun rolls to show its side (${out[5]} deg)`);
  assert.ok(Math.abs(out[4]) > 15, `mid-inspect the gun yaws (${out[4]} deg)`);
  inspectPose(1.05, out);
  assert.ok(out[4] > 10, 'the second half turns the other way, other side to the eye');
  // Through the action layer: pre() writes the pose into the gun offsets, key() tells the
  // cross-fade this is its own action, and atRest() is false so a cancel fades out of it.
  const actions = createActions();
  const ap = createActionPose();
  const S = { act: ACT.IDLE, def: WEAPONS.kr7, inspectT: 0.65, knife: false };
  actions.pre(S, { tune: { handgun: false } }, ap);
  inspectPose(0.65, out);
  assert.deepEqual([...ap.gun], [...out], 'pre() plays the inspect track');
  const idle = { ...S, inspectT: -1 };
  assert.notEqual(actions.key(S), actions.key(idle), 'inspect has its own cross-fade key');
  assert.equal(actions.atRest(S), false, 'inspecting is not at rest: cancelling fades, never snaps');
  assert.equal(actions.atRest(idle), true, 'idle is at rest again');
});

test('inspect: the knife\'s flourish is one blade roll that ends where the hold began', () => {
  assert.equal(inspectSpin(0), 0, 'no turn at the start');
  assert.ok(inspectSpin(0.4) > 1 && inspectSpin(0.4) < Math.PI * 2, 'turning at 0.4 s');
  assert.equal(inspectSpin(0.8), Math.PI * 2, 'one full roll by 0.8 s');
  assert.equal(inspectSpin(INSPECT_TIME), Math.PI * 2, 'and it stays rolled (the same orientation as the hold)');
  // Through the knife pose: mid-inspect the knife frame has turned, at the end it is the hold again.
  const S = createSample();
  S.knife = true;
  S.weaponId = 'knife';
  S.act = ACT.IDLE;
  const held = frame();
  const hand = frame();
  const a = frame();
  const b = frame();
  S.inspectT = -1;
  knifePose(S, a, hand);
  S.inspectT = 0.4;
  knifePose(S, b, hand);
  assert.ok(Math.abs(a.q.x * b.q.x + a.q.y * b.q.y + a.q.z * b.q.z + a.q.w * b.q.w) < 0.999, 'mid-inspect the blade orientation differs');
  S.inspectT = INSPECT_TIME;
  knifePose(S, b, hand);
  assert.ok(Math.abs(a.q.x * b.q.x + a.q.y * b.q.y + a.q.z * b.q.z + a.q.w * b.q.w) > 0.9999, 'at the end the blade is back in the hold orientation');
  assert.ok(a.p.distanceTo(b.p) < 1e-6, 'and at the hold position');
});

test("the vesper's bolt closes on the last round; the kr7's locks open", () => {
  const actions = createActions();
  for (const [id, want] of [['vesper', 0], ['kr7', LOCK_BACK]]) {
    const ap = createActionPose();
    actions.autoParts({ def: WEAPONS[id], ammo: 0, reloadPhase: RELOAD.NONE, cycleT: -1 }, { shotAge: 9, dryAge: 9 }, ap);
    assert.equal(ap.parts.bolt, want, `${id}: bolt at ${ap.parts.bolt}`);
  }
});

test('longbow: the empty reload opens the bolt before the magazine comes out and closes it after; the tactical never touches it', () => {
  const def = WEAPONS.longbow;
  const plan = reloadPlan(def, true);
  const { A, D } = plan;
  assert.equal(evalScalar(plan.lift, 0.3 * A), 1, 'handle up before the magazine comes out');
  assert.equal(evalScalar(plan.bolt, 0.3 * A), 1, 'bolt back before the magazine comes out');
  assert.equal(evalScalar(plan.lift, A), 1, 'still up at the insert');
  assert.equal(evalScalar(plan.bolt, A), 1, 'still back at the insert');
  assert.equal(evalScalar(plan.lift, A + 0.35 * D), 0, 'handle down after');
  assert.equal(evalScalar(plan.bolt, A + 0.35 * D), 0, 'bolt home after');
  const ids = ['bolt_open', 'mag_out', 'mag_in', 'bolt_close'];
  const t = ids.map((id) => beatOf(plan, id).t);
  for (let i = 1; i < t.length; i++) assert.ok(t[i] > t[i - 1], `${ids[i - 1]} before ${ids[i]}`);
  near(beatOf(plan, 'bolt_open').t, 0.26 * A, 'bolt_open');
  near(beatOf(plan, 'mag_out').t, 0.44 * A, 'mag_out');
  near(plan.boltDone, A + 0.3 * D, 'the bolt is closed and locked at A + 0.3 D');
  near(beatOf(plan, 'bolt_close').t, plan.boltDone, 'bolt_close');
  assert.equal(evalScalar(plan.boltW, A), 1, 'canted over for the bolt through the insert');
  assertStrip(plan, 'longbow empty');
  const tac = reloadPlan(def, false);
  assert.equal(tac.bolt, null, 'tactical: no bolt');
  assert.equal(tac.lift, null, 'tactical: no handle');
  assert.equal(tac.right, null, 'tactical: the firing hand stays on the grip');
  assertStrip(tac, 'longbow tactical');
});

test('bulwark: cover up before the box comes off, slammed after the new one is on and the belt is laid; empty adds the handle', () => {
  const def = WEAPONS.bulwark;
  for (const empty of [false, true]) {
    const plan = reloadPlan(def, empty);
    const { A, D } = plan;
    const name = `bulwark ${empty ? 'empty' : 'tactical'}`;
    assert.ok(plan.cover, `${name}: has a cover track`);
    assert.equal(evalScalar(plan.cover, 0), 0, `${name}: shut at the start`);
    assert.equal(evalScalar(plan.cover, 0.2 * A), 1, `${name}: open by 0.2 A`);
    assert.equal(evalScalar(plan.cover, A), 1, `${name}: still open at the insert`);
    assert.equal(evalScalar(plan.cover, A + 0.38 * D), 0, `${name}: slammed by A + 0.38 D`);
    const ids = ['cover_open', 'mag_out', 'mag_in', 'belt_lay', 'cover_close', ...(empty ? ['charge'] : [])];
    const t = ids.map((id) => {
      const b = beatOf(plan, id);
      assert.ok(b, `${name}: ${id} beat`);
      return b.t;
    });
    for (let i = 1; i < t.length; i++) assert.ok(t[i] > t[i - 1], `${name}: ${ids[i - 1]} before ${ids[i]}`);
    near(beatOf(plan, 'mag_out').t, 0.36 * A, `${name}: the box comes off`);
    near(beatOf(plan, 'cover_close').t, A + 0.38 * D, `${name}: the slam`);
    near(plan.slap, A + 0.38 * D, `${name}: the gun jolts at the slam`);
    assertStrip(plan, name);
    if (!empty) assert.equal(plan.bolt, null, `${name}: the bolt is left alone`);
    else near(beatOf(plan, 'charge').t, A + 0.66 * D, `${name}: the charge`);
  }
  assert.equal(createActionPose().parts.cover, 0, 'the action pose has a shut cover');
});

test('p9: the thumb lets the magazine go and it falls free; a fresh one comes up from the belt, is indexed and driven home on A; on empty the support hand racks the slide over the top', () => {
  const def = WEAPONS.p9;
  for (const empty of [false, true]) {
    const plan = reloadPlan(def, empty);
    const { A, D } = plan;
    const name = `p9 ${empty ? 'empty' : 'tactical'}`;
    // The drop: the firing thumb presses the release and the magazine falls out of the well by itself.
    assert.ok(plan.fall > 0 && plan.fall < 0.2 * A, `${name}: the magazine drops early (${plan.fall})`);
    assert.equal(evalScalar(plan.thumb, plan.fall), 1, `${name}: the thumb is on the release as it drops`);
    near(beatOf(plan, 'mag_out').t, plan.fall, `${name}: mag_out on the drop`);
    assertStrip(plan, name);
    near(plan.fallEnd, plan.fall + MAG_FALL, `${name}: it falls for MAG_FALL`);
    // One magazine on screen at a time (the draw budget): the fresh one shows once the old has fallen away.
    near(plan.magHidden[0], plan.fallEnd, `${name}: hidden when it has fallen`);
    assert.ok(plan.magHidden[1] > plan.magHidden[0] && plan.magHidden[1] < 0.6 * A, `${name}: the fresh one in the hand at the belt`);
    // The support hand: off the gun at once, to the belt, onto the fresh magazine before it shows, under its base for the seat.
    const rows = plan.hand;
    assert.ok(rows[0][0] < plan.fall + 0.02, `${name}: the support hand leaves as the magazine drops`);
    const take = rows.find((r) => r[2] === 'mag');
    assert.ok(take && take[1] <= plan.magHidden[1] + 1e-9, `${name}: the hand holds the fresh magazine before it shows`);
    const base = rows.find((r) => r[2] === 'magBase');
    assert.ok(base && base[1] <= A - 0.02, `${name}: the palm is under the base before the seat`);
    // Lined up under the well, tipped forward, indexed, then driven home fastest at the seat.
    const out = new Float32Array(4);
    assert.ok(evalTrack(plan.mag, 0.75 * A, out, 3)[0] > 0.04, `${name}: below the well before the insert`);
    assert.ok(evalTrack(plan.mag, A - 0.02, out, 3)[0] < 0.02, `${name}: nearly in just before A`);
    assert.equal(plan.mag[plan.mag.length - 1][4], EASE.IN, `${name}: accelerating into the seat`);
    assert.ok(plan.seatKick >= 1.5, `${name}: the seat is a hard thump`);
    assert.ok(plan.antic && plan.antic[1] <= 0.15 * A, `${name}: a small anticipation before the gun comes up`);
    if (!empty) {
      assert.equal(plan.bolt, null, `${name}: the slide is left alone`);
      assert.ok(!rows.some((r) => r[2] === 'rack'), `${name}: no rack`);
      continue;
    }
    // Empty: over the top, a short pull off the stop, let go: the slide slams home.
    const rack = rows.find((r) => r[2] === 'rack');
    assert.ok(rack && rack[0] > A && rack[1] < plan.boltDone, `${name}: the hand is on the slide before it goes home`);
    const pulled = plan.bolt.find((k) => k[1] === 1);
    assert.ok(pulled && pulled[0] >= rack[1], `${name}: pulled fully back once the hand holds it`);
    assert.equal(evalScalar(plan.bolt, rack[1] - 0.01), LOCK_BACK, `${name}: locked back until then`);
    assert.equal(evalScalar(plan.bolt, plan.boltDone), 0, `${name}: home`);
    assert.equal(plan.bolt[plan.bolt.length - 1][2], EASE.SNAP, `${name}: it slams home`);
    const off = rows.find((r) => r[2] === 'rackOff');
    assert.ok(off && off[0] >= pulled[0] && off[0] <= plan.boltDone, `${name}: the hand lets go and flies back off the slide`);
    near(beatOf(plan, 'release').t, plan.boltDone, `${name}: the release beat`);
    assert.ok(plan.boltDone > A + 0.25 * D && plan.boltDone < A + 0.6 * D, `${name}: the slide goes home in the middle of D`);
    assert.equal(evalScalar(plan.thumb, A + 0.4 * D), 0, `${name}: the thumb stays off the slide stop`);
  }
  assert.equal(tuningFor('p9').grips.rack.node, 'slide', 'rack is on the slide');
  assert.equal(tuningFor('p9').grips.magBase.node, 'mag', 'magBase is on the magazine');
});

test('judge: the cylinder out, the thumb on the rod with the muzzle up, the chambers turned to the loader, in on A, a twist, the loader let go, a flick shut; the same on empty', () => {
  const def = WEAPONS.judge;
  const beats = cylinderBeats(def);
  const ids = beats.map((b) => b.id);
  assert.deepEqual(ids, ['cyl_open', 'cyl_eject', 'cyl_load', 'cyl_close'], 'the beats in order');
  for (let i = 1; i < beats.length; i++) assert.ok(beats[i].t > beats[i - 1].t, `${ids[i - 1]} before ${ids[i]}`);
  const at = (id) => beats.find((b) => b.id === id).t;
  assert.ok(at('cyl_close') < def.reloadTime, 'closed before the end');
  assert.equal(at('cyl_load'), def.reloadAmmoAt, 'the loader seats on the insert tick');
  assert.equal(def.reloadEmptyAmmoAt, def.reloadAmmoAt, 'the empty reload has the same timing, so the same beats');
  assert.deepEqual(cylinderBeats(def, true), beats, 'and the same moments');
  const times = cylinderTimes(def);
  near(times.eject, at('cyl_eject'), 'the empties leave on the eject beat');
  // One draw call of cases, four of loader: never both (CONTRACT 9.8, 12 calls).
  assert.ok(times.eject + CASES_GONE < times.loaderShown, `the empties are gone (${(times.eject + CASES_GONE).toFixed(2)} s) before the loader shows (${times.loaderShown.toFixed(2)} s)`);
  assert.ok(times.loaderDrop > def.reloadAmmoAt && times.loaderDrop < at('cyl_close'), 'the loader is let go after the insert, before the close');
  assert.ok(times.loaderDrop + LOADER_FALL < def.reloadTime, 'and has fallen away before the end');
  const pose = (t, empty) => {
    const ap = createActionPose();
    handPre({ def, reloadPhase: RELOAD.MAG, reloadT: t, reloadEmpty: empty, pitch: 0 }, { tune: tuningFor('judge') }, ap);
    return ap;
  };
  for (const empty of [false, true]) {
    const A = def.reloadAmmoAt;
    // Anticipation: the muzzle dips before it comes over.
    assert.ok(pose(0.08, empty).gun[3] < -1, 'a small dip first');
    assert.equal(pose(at('cyl_open'), empty).parts.swing, 1, 'the cylinder is out on its beat');
    assert.ok(pose(at('cyl_eject'), empty).gun[3] > 30, 'muzzle up for the ejector: the empties fall clear');
    assert.equal(pose(at('cyl_eject') - 0.01, empty).chambered, true, 'loaded until the stroke');
    assert.equal(pose(at('cyl_eject') + 0.01, empty).chambered, false, 'empty after it');
    const spin = pose(A, empty).parts.spin / (Math.PI / 3);
    assert.ok(Math.abs(spin - Math.round(spin)) < 1e-9 && Math.round(spin) > 0, `the stroke spins it a whole number of chambers (${spin}), so they line up with the loader`);
    assert.equal(pose(A, empty).chambered, true, 'loaded on the insert tick');
    assert.equal(pose(A, empty).parts.swing, 1, 'the cylinder is out at the insert');
    assert.equal(pose(at('cyl_close') + 0.02, empty).parts.swing, 0, 'and shut after the close');
    let lo = Infinity;
    let hi = -Infinity;
    for (let t = at('cyl_close') - 0.1; t <= at('cyl_close') + 0.12; t += 0.005) {
      const roll = pose(t, empty).gun[5];
      lo = Math.min(lo, roll);
      hi = Math.max(hi, roll);
    }
    assert.ok(hi - lo >= 25, `a flick of the wrist shuts it (${(hi - lo).toFixed(1)} deg)`);
    const end = pose(def.reloadTime, empty).gun;
    assert.ok(Math.max(...Array.from(end, Math.abs)) < 1e-6, 'back in the hold at the end');
  }
});

test("hammer: the rack plays only on an empty reload's close, also when cut short; its slam is the pump beat", () => {
  const def = WEAPONS.hammer;
  const pump = (t, empty) => {
    const ap = createActionPose();
    handPre({ def, reloadPhase: RELOAD.SHELL_END, reloadT: t, reloadEmpty: empty }, { tune: tuningFor('hammer') }, ap);
    return ap.parts.pump;
  };
  const [slam] = shellEndBeats(def, true);
  assert.ok(slam && slam.id === 'pump', 'an empty close has a pump beat');
  let most = 0;
  for (let t = 0; t < slam.t; t += 0.005) most = Math.max(most, pump(t, true));
  assert.ok(most >= 0.99, `the fore-end is all the way back before the slam (${most.toFixed(3)})`);
  assert.equal(pump(slam.t + 0.02, true), 0, 'home just after the slam');
  assert.equal(pump(def.reloadEndEmptyTime, true), 0, 'home at the end');
  for (let t = 0; t <= def.reloadEndTime + 1e-9; t += 0.005) assert.equal(pump(t, false), 0, `a tactical close never racks (${t.toFixed(3)} s)`);
  assert.deepEqual(shellEndBeats(def, false), [], 'no pump beat on a tactical close');
});

test("cinder: the semi-automatic's action cycles on an empty close; it has no fore-end to work", () => {
  const def = WEAPONS.cinder;
  const parts = (t, empty) => {
    const ap = createActionPose();
    handPre({ def, reloadPhase: RELOAD.SHELL_END, reloadT: t, reloadEmpty: empty }, { tune: tuningFor('cinder') }, ap);
    return ap.parts;
  };
  const [slam] = shellEndBeats(def, true);
  let most = 0;
  for (let t = 0; t < slam.t; t += 0.005) most = Math.max(most, parts(t, true).bolt);
  assert.ok(most >= 0.99, `the bolt carrier is all the way back before the slam (${most.toFixed(3)})`);
  assert.equal(parts(slam.t + 0.02, true).bolt, 0, 'home just after the slam');
  assert.equal(parts(def.reloadEndEmptyTime, true).bolt, 0, 'home at the end');
  for (let t = 0; t <= def.reloadEndEmptyTime; t += 0.005) {
    assert.equal(parts(t, true).pump, 0, `a semi-automatic has no fore-end to work (${t.toFixed(3)} s)`);
  }
  for (let t = 0; t <= def.reloadEndTime + 1e-9; t += 0.005) assert.equal(parts(t, false).bolt, 0, `a tactical close never cycles the action (${t.toFixed(3)} s)`);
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

/** A player on the pad with the gun up, and a stepper that presses `buttons` and asks for `slot`. */
function knifeRun() {
  const world = pad();
  const st = createPlayerState(1);
  const cmd = createInputCmd();
  const out = createSimOut();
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
  /** Bring the knife up and let the draw finish. */
  const knifeOut = () => {
    for (let i = 0; i < Math.ceil((WEAPONS.kr7.holsterTime + MELEE.drawTime) / DT) + 4; i++) step(0, KNIFE_SLOT);
    assert.equal(st.slot, KNIFE_SLOT, 'the knife is out');
    assert.equal(st.switchTimer, 0, 'and ready');
  };
  return { st, out, step, knifeOut };
}

test('the knife has a sample of its own through draw, idle, every attack, a throw, a sprint and the holster', { skip: simStatus().weapons ? false : 'weapon sim is a placeholder' }, () => {
  const { st, step } = knifeRun();
  const S = createSample();
  const actions = createActions();
  const ap = createActionPose();
  const knife = frame();
  const seen = new Set();
  /** Sample as the game does (the view names what is in the hands) and as a stale frame that still names the gun. */
  const sample = () => {
    for (const alpha of [0, 0.5, 1]) {
      sampleState(S, st, view(st), alpha);
      if (st.slot === KNIFE_SLOT) {
        assert.ok(S.valid && S.knife && S.weaponId === 'knife' && S.def === null, 'the knife is what is in the hands');
        // The knife's own choreography poses every state the knife can be in.
        actions.knife(S, ap, null);
        knifeFrame(S, knife);
        for (const v of [ap.hands[0].p, ap.hands[1].p, knife.p]) assert.ok(Number.isFinite(v.x + v.y + v.z), 'finite');
        assert.ok(Number.isFinite(knife.q.x + knife.q.y + knife.q.z + knife.q.w), 'finite');
      } else assert.ok(S.valid && !S.knife && S.weaponId === 'kr7' && Number.isFinite(S.ammo), 'the gun until it is put away');
      sampleState(S, st, { ...view(st), weaponId: 'kr7' }, alpha);
      assert.ok(S.valid && Number.isFinite(S.ammo) && Number.isFinite(S.reserve) && Number.isFinite(S.switchU), 'a stale frame stays finite');
      if (st.slot === KNIFE_SLOT) assert.equal(S.act, ACT.IDLE, 'a stale frame holds the gun at rest');
    }
    sampleState(S, st, view(st), 1);
    if (st.slot === KNIFE_SLOT) {
      if (st.switchTimer > 0) {
        seen.add(st.nextSlot >= 0 ? 'holster' : 'draw');
        assert.equal(S.act, st.nextSlot >= 0 ? ACT.HOLSTER : ACT.DRAW);
      } else if (S.act === ACT.MELEE) seen.add(['quick', 'slash', 'stab'][S.meleeKind]);
      else if (S.act === ACT.EQUIP) seen.add('throw');
      else if (S.sprinting) seen.add('sprint');
      else seen.add('idle');
    }
  };
  // The gun goes down and the knife comes up.
  for (let i = 0; i < Math.ceil((WEAPONS.kr7.holsterTime + MELEE.drawTime) / DT) + 10; i++) {
    step(0, KNIFE_SLOT);
    sample();
  }
  assert.equal(st.slot, KNIFE_SLOT, 'the knife is out');
  // A slash, a stab and the quick melee, each through its whole cooldown.
  for (const [button, kind] of [[BUTTON.FIRE, MELEE_KIND.SLASH], [BUTTON.ADS, MELEE_KIND.STAB], [BUTTON.MELEE, MELEE_KIND.QUICK]]) {
    step(button, KNIFE_SLOT);
    sample();
    assert.equal(S.meleeKind, kind);
    for (let i = 0; i < Math.ceil(meleeParams(kind).cooldown / DT) + 2; i++) {
      step(0, KNIFE_SLOT);
      sample();
    }
  }
  // A frag thrown with the knife out, then a sprint. Hold aims, release cooks, press throws:
  // the throw clears the hands before the sprint, so the sprint sample is its own.
  for (let i = 0; i < 40; i++) {
    step(BUTTON.LETHAL, KNIFE_SLOT);
    sample();
  }
  for (let i = 0; i < 30; i++) {
    step(0, KNIFE_SLOT);
    sample();
  }
  step(BUTTON.LETHAL, KNIFE_SLOT);
  sample();
  for (let i = 0; i < 60; i++) {
    step(0, KNIFE_SLOT);
    sample();
  }
  for (let i = 0; i < 40; i++) {
    step(BUTTON.FORWARD | BUTTON.SPRINT, KNIFE_SLOT);
    sample();
  }
  // And back to the gun: the knife goes down first.
  for (let i = 0; i < Math.ceil((MELEE.holsterTime + WEAPONS.kr7.drawTime) / DT) + 2; i++) {
    step(0, 0);
    sample();
  }
  assert.equal(st.slot, 0);
  assert.deepEqual([...seen].sort(), ['draw', 'holster', 'idle', 'quick', 'slash', 'sprint', 'stab', 'throw']);
});

test('the swing clock is each attack\'s own: a slash, a stab and the quick melee end at their swingTime', { skip: simStatus().weapons ? false : 'weapon sim is a placeholder' }, () => {
  for (const [button, kind] of [[BUTTON.FIRE, MELEE_KIND.SLASH], [BUTTON.ADS, MELEE_KIND.STAB], [BUTTON.MELEE, MELEE_KIND.QUICK]]) {
    const { st, step, knifeOut } = knifeRun();
    const S = createSample();
    knifeOut();
    step(button, KNIFE_SLOT);
    const p = meleeParams(kind);
    let ticks = 0;
    for (;;) {
      sampleState(S, st, view(st), 1);
      if (S.act !== ACT.MELEE) break;
      assert.ok(Math.abs(S.meleeT - ticks * DT) < 1e-6, `${kind}: the clock counts the swing (${S.meleeT} at tick ${ticks})`);
      step(0, KNIFE_SLOT);
      ticks++;
    }
    assert.ok(Math.abs(ticks * DT - p.swingTime) <= DT + 1e-9, `${kind}: the swing lasts swingTime (${ticks} ticks)`);
  }
});

test('FIRE held on the knife: every repeated slash is a swing of its own on the view clock, from the hold, the hold between', { skip: simStatus().weapons ? false : 'weapon sim is a placeholder' }, asOld(() => {
  const p = meleeParams(MELEE_KIND.SLASH);
  const hold = Math.round(2 / DT);
  const gap = Math.ceil(p.cooldown / DT - 1e-6);
  /**
   * Run `hold + gap` ticks with the knife out, FIRE as `fireAt(i)` says, sampled twice a tick as
   * frames are drawn, the view's own state kept as index.js keeps it: each swing's side from the
   * chain (game.getKnifeSide), the forehand's finish from createKnifeRest. `worst` is the largest
   * move of the grip between two frames inside a swing or a rest, `seam` across a hand-over.
   */
  const run = (fireAt) => {
    const { st, out, step, knifeOut } = knifeRun();
    const S = createSample();
    const chain = createKnifeChain();
    const rest = createKnifeRest();
    knifeOut();
    const r = { starts: 0, swings: 0, worst: 0, seam: 0, sides: [] };
    let wasSwinging = false;
    let last = null;
    let lastKey = '';
    for (let i = 0; i < hold + gap; i++) {
      step(fireAt(i) ? BUTTON.FIRE : 0, KNIFE_SLOT);
      if (out.meleeStart) {
        S.side = chain.start(st.meleeKind, true, st.lastSeq);
        r.sides.push(S.side);
      }
      for (const alpha of [0.25, 1]) {
        sampleState(S, st, view(st), alpha);
        rest.update(S, (i + alpha) * DT);
        const f = knifeFrame(S, frame());
        const key = `${S.act}/${S.side}/${S.restT >= 0}`;
        if (last) {
          const d = f.p.distanceTo(last);
          if (key === lastKey) r.worst = Math.max(r.worst, d);
          else r.seam = Math.max(r.seam, d);
        }
        last = f.p.clone();
        lastKey = key;
      }
      if (out.meleeStart) {
        r.starts++;
        assert.ok(S.act === ACT.MELEE && S.meleeKind === MELEE_KIND.SLASH && S.meleeT < 1e-9, `start ${r.starts}: a slash from its first frame (${S.meleeT})`);
      }
      const swinging = S.act === ACT.MELEE;
      if (swinging && !wasSwinging) r.swings++;
      wasSwinging = swinging;
    }
    return r;
  };
  const held = run((i) => i < hold);
  const n = 1 + Math.floor((hold - 1) / gap);
  assert.equal(held.starts, n, `${n} slashes in 2 s of holding`);
  assert.equal(held.swings, n, 'each one a swing of its own: the view is idle between two');
  assert.deepEqual(held.sides, Array.from({ length: n }, (_, k) => k % 2), 'forehand, backhand, forehand, ...');
  // No jump where one slash hands over to the next (into the finish, out of it into the backhand,
  // home): the grip moves no more across a hand-over than inside a swing.
  assert.ok(held.seam <= held.worst + 1e-9, `largest move across a hand-over ${held.seam.toFixed(4)} m, inside a swing ${held.worst.toFixed(4)} m`);
  const one = run((i) => i === 0);
  assert.equal(one.starts, 1);
  assert.deepEqual(one.sides, [0], 'a lone slash is a forehand');
  assert.ok(one.seam <= one.worst + 1e-9, 'and it goes home by itself without a jump');
}));

/** The tip of the blade (camera space) of the base choreography: the attack `kind` on `side`, `t` seconds into the swing. */
function tipAt(kind, t, out = new THREE.Vector3(), side = 0) {
  const S = { ...createSample(), valid: true, knife: true, act: ACT.MELEE, meleeKind: kind, meleeT: t, finT: -1, side };
  const f = knifeFrame(S, frame());
  return out.fromArray(KNIFE_TIP).applyQuaternion(f.q).add(f.p);
}

test('slash and stab tracks reach their contact pose at the sim strike time', { skip: simStatus().weapons ? false : 'weapon sim is a placeholder' }, asOld(() => {
  const tip = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (const [button, kind, side] of [[BUTTON.FIRE, MELEE_KIND.SLASH, 0], [BUTTON.FIRE, MELEE_KIND.SLASH, 1], [BUTTON.ADS, MELEE_KIND.STAB, 0], [BUTTON.MELEE, MELEE_KIND.QUICK, 0], [BUTTON.MELEE, MELEE_KIND.QUICK, 1]]) {
    const p = meleeParams(kind);
    const name = `${['quick', 'slash', 'stab'][kind]}${side ? ' backhand' : ''}`;
    // Run the real sim to its strike tick (the timer crosses cooldown - strikeDelay) and sample
    // it the way the rig does: that swing time is what the track has to make contact at.
    const { st, out, step, knifeOut } = knifeRun();
    const S = createSample();
    knifeOut();
    step(button, KNIFE_SLOT);
    let guard = 0;
    while (!out.meleeStrike && guard++ < 200) step(0, KNIFE_SLOT);
    assert.ok(out.meleeStrike, `${name}: the sim strikes`);
    sampleState(S, st, view(st), 1);
    assert.equal(S.act, ACT.MELEE);
    const strikeT = S.meleeT;
    // Contact as the track itself draws it: the blade is fastest there (a sharp hit, not a stop on the way)...
    let fastest = 0;
    let fastestAt = -1;
    const h = 0.001;
    for (let t = h; t < p.swingTime - h; t += h) {
      const speed = tipAt(kind, t + h, a, side).distanceTo(tipAt(kind, t - h, b, side)) / (2 * h);
      if (speed > fastest) {
        fastest = speed;
        fastestAt = t;
      }
    }
    assert.ok(Math.abs(fastestAt - strikeT) <= DT, `${name}: the blade is fastest at ${fastestAt.toFixed(3)} s, the sim strikes at ${strikeT.toFixed(3)} s`);
    tipAt(kind, strikeT, tip, side);
    if (kind === MELEE_KIND.STAB) {
      // ...and the thrust has the point on the aim line, all but at its full reach.
      let reach = 0;
      for (let t = 0; t < p.swingTime; t += h) reach = Math.max(reach, -tipAt(kind, t, a).z);
      assert.ok(Math.hypot(tip.x, tip.y) < 0.12 * -tip.z, `stab: the point is on the aim line (${tip.x.toFixed(3)}, ${tip.y.toFixed(3)}, ${tip.z.toFixed(3)})`);
      assert.ok(-tip.z > reach - 0.03, `stab: at the strike the point is within 3 cm of its full reach (${(-tip.z).toFixed(3)} of ${reach.toFixed(3)})`);
    } else {
      // ...and the diagonal's point crosses the middle of the view there: the forehand right to
      // left and down, the backhand left to right and up.
      const dir = side ? -1 : 1;
      let crossAt = -1;
      for (let t = h; t < p.swingTime; t += h) {
        if (dir * tipAt(kind, t - h, b, side).x > 0 && dir * tipAt(kind, t, a, side).x <= 0) {
          crossAt = t;
          break;
        }
      }
      assert.ok(Math.abs(crossAt - strikeT) <= DT, `${name}: the point crosses the middle at ${crossAt.toFixed(3)} s, the sim strikes at ${strikeT.toFixed(3)} s`);
      tipAt(kind, crossAt + 0.008, a, side);
      tipAt(kind, crossAt - 0.008, b, side);
      assert.ok(dir * (b.x - a.x) > 0.01, `${name}: ${side ? 'left to right' : 'right to left'}`);
      assert.ok(side ? a.y > b.y : a.y < b.y, `${name}: and ${side ? 'up' : 'down'}`);
    }
  }
}));

/** A knife sample at rest after a forehand: `restT` seconds since it ended. */
const restAt = (restT) => knifeFrame({ ...createSample(), valid: true, knife: true, act: ACT.IDLE, finT: -1, restT }, frame());

test('every knife attack stays in the frame from its start to its end, and the forehand\'s finish too', asOld(() => {
  const tip = new THREE.Vector3();
  const on = (v) => {
    const q = screenOf(v);
    return Math.abs(q.x) <= 1 && Math.abs(q.y) <= 1;
  };
  const check = (f, what) => {
    assert.ok(on(f.p), `${what}: the grip is on screen (${JSON.stringify(screenOf(f.p))})`);
    tip.fromArray(KNIFE_TIP).applyQuaternion(f.q).add(f.p);
    assert.ok(on(tip), `${what}: the point is on screen (${JSON.stringify(screenOf(tip))})`);
  };
  for (const [kind, side] of [[MELEE_KIND.SLASH, 0], [MELEE_KIND.SLASH, 1], [MELEE_KIND.QUICK, 0], [MELEE_KIND.QUICK, 1], [MELEE_KIND.STAB, 0]]) {
    const p = meleeParams(kind);
    for (let t = 0; t <= p.swingTime + 1e-9; t += 0.005) {
      check(knifeFrame({ ...createSample(), valid: true, knife: true, act: ACT.MELEE, meleeKind: kind, meleeT: t, finT: -1, side }, frame()), `kind ${kind} side ${side} at ${t.toFixed(3)} s`);
    }
  }
  for (let r = 0; r <= KNIFE_REST_END; r += 0.005) check(restAt(r), `the finish at ${r.toFixed(3)} s`);
}));

test('a chain hands over without a seam: the forehand ends where the backhand starts, and the finish goes home by itself', asOld(() => {
  const SL = meleeParams(MELEE_KIND.SLASH);
  const QK = meleeParams(MELEE_KIND.QUICK);
  const same = (a, b, what) => {
    assert.ok(a.p.distanceTo(b.p) < 1e-6, `${what}: ${(a.p.distanceTo(b.p) * 1000).toFixed(3)} mm apart`);
    assert.ok(a.q.angleTo(b.q) < 1e-4, `${what}: turned alike (${a.q.angleTo(b.q)} rad)`);
  };
  const hold = knifeFrame({ ...createSample(), valid: true, knife: true, act: ACT.IDLE, finT: -1 }, frame());
  const at = (kind, t, side) => knifeFrame({ ...createSample(), valid: true, knife: true, act: ACT.MELEE, meleeKind: kind, meleeT: t, finT: -1, side }, frame());
  same(at(MELEE_KIND.SLASH, SL.swingTime, 0), restAt(0), 'the forehand ends in its finish');
  same(at(MELEE_KIND.QUICK, QK.swingTime, 0), restAt(0), 'so does V with the knife on that side');
  same(at(MELEE_KIND.SLASH, 0, 1), restAt(0), 'the backhand starts from it');
  same(restAt(KNIFE_REST_HOLD * 0.99), restAt(0), 'it waits there');
  same(at(MELEE_KIND.SLASH, SL.swingTime, 1), hold, 'the backhand ends in the hold');
  same(at(MELEE_KIND.SLASH, 0, 0), hold, 'the forehand starts from it');
  same(restAt(KNIFE_REST_END), hold, 'the finish is home by KNIFE_REST_END');
  // The chain's gap (the slash's cooldown less its swing) is inside the wait: a chained backhand
  // always starts from the finish as it was left.
  assert.ok(SL.cooldown - SL.swingTime <= KNIFE_REST_HOLD + 1e-9, 'a held chain never waits past the finish');
  assert.ok(KNIFE_REST_END - KNIFE_REST_HOLD >= 0.2, 'and the way home is no snap');
  // The rest clock: only after a forehand, only while idle, gone after KNIFE_REST_END.
  const rest = createKnifeRest();
  const S = { ...createSample(), valid: true, knife: true, act: ACT.MELEE, meleeKind: MELEE_KIND.SLASH, side: 0 };
  rest.update(S, 1);
  assert.equal(S.restT, -1, 'not during the swing');
  S.act = ACT.IDLE;
  rest.update(S, 1.2);
  assert.equal(S.restT, 0, 'from the frame it is over');
  rest.update(S, 1.3);
  assert.ok(Math.abs(S.restT - 0.1) < 1e-9);
  rest.update(S, 1.2 + KNIFE_REST_END + 0.01);
  assert.equal(S.restT, -1, 'home');
  for (const [kind, side, why] of [[MELEE_KIND.SLASH, 1, 'a backhand ends in the hold'], [MELEE_KIND.STAB, 0, 'so does a stab']]) {
    const r = createKnifeRest();
    const T = { ...createSample(), valid: true, knife: true, act: ACT.MELEE, meleeKind: kind, side };
    r.update(T, 1);
    T.act = ACT.IDLE;
    r.update(T, 1.1);
    assert.equal(T.restT, -1, why);
  }
  const d = createKnifeRest();
  const D = { ...createSample(), valid: true, knife: true, act: ACT.MELEE, meleeKind: MELEE_KIND.SLASH, side: 0 };
  d.update(D, 1);
  D.act = ACT.IDLE;
  d.update(D, 1.05);
  D.act = ACT.HOLSTER;
  d.update(D, 1.1);
  D.act = ACT.IDLE;
  d.update(D, 1.15);
  assert.equal(D.restT, -1, 'anything else the hands do ends it');
}));

/** Screen position of a camera-space point at the hip FOV (x, y in -1..1 across the view). */
function screenOf(v) {
  const tanV = Math.tan((HIP_FOV / 2) * (Math.PI / 180));
  return { x: v.x / (-v.z * tanV * (16 / 9)), y: v.y / (-v.z * tanV) };
}
const knifeAt = (kind, t, finT = -1) => knifeFrame({ ...createSample(), valid: true, knife: true, act: ACT.MELEE, meleeKind: kind, meleeT: t, finT }, frame());

test('the stab is a thrust to the crosshair: wound up low at the right, the arm out to the middle, the blade into the view, pulled back sharp', asOld(() => {
  const ST = meleeParams(MELEE_KIND.STAB);
  const hold = knifeFrame({ ...createSample(), valid: true, knife: true, act: ACT.IDLE, finT: -1 }, frame());
  const hit = knifeAt(MELEE_KIND.STAB, ST.strikeDelay);
  const holdOnScreen = screenOf(hold.p);
  const hitOnScreen = screenOf(hit.p);
  assert.ok(Math.hypot(holdOnScreen.x, holdOnScreen.y) > 0.9, 'the hold is low at the right');
  assert.ok(Math.hypot(hitOnScreen.x, hitOnScreen.y) < 0.45, `the fist reaches toward the middle (${hitOnScreen.x.toFixed(2)}, ${hitOnScreen.y.toFixed(2)})`);
  assert.ok(-hit.p.z > -hold.p.z + 0.08, `the arm extends (${(-hit.p.z).toFixed(3)} m out, the hold ${(-hold.p.z).toFixed(3)})`);
  // Into the view: the blade points nearly along the line from the eye to the fist (foreshortened).
  const blade = new THREE.Vector3(0, 0, -1).applyQuaternion(hit.q);
  const ray = hit.p.clone().normalize();
  assert.ok(blade.angleTo(ray) < (30 * Math.PI) / 180, `the blade points into the view (${((blade.angleTo(ray) * 180) / Math.PI).toFixed(0)} deg off the line of sight)`);
  // Anticipation: before the thrust the knife is drawn back toward the body.
  let back = 0;
  for (let t = 0; t < ST.strikeDelay; t += 0.005) back = Math.max(back, -hold.p.z - -knifeAt(MELEE_KIND.STAB, t).p.z);
  assert.ok(back > 0.06, `wound up ${(back * 100).toFixed(1)} cm back first`);
  // A sharp pull-back: within 0.12 s of the strike the point is back 10 cm.
  const tip = (f) => new THREE.Vector3().fromArray(KNIFE_TIP).applyQuaternion(f.q).add(f.p);
  const out = tip(hit);
  const later = tip(knifeAt(MELEE_KIND.STAB, ST.strikeDelay + 0.12));
  assert.ok(later.z - out.z > 0.1, `pulled back ${((later.z - out.z) * 100).toFixed(1)} cm in 0.12 s`);
}));

test('the finisher is a clear beat near the bottom middle of the view: a big twist of the blade, then out', asOld(() => {
  assert.ok(KNIFE_FINISH_TIME <= 0.42, 'short');
  const tip = new THREE.Vector3();
  for (const kind of [MELEE_KIND.SLASH, MELEE_KIND.STAB, MELEE_KIND.QUICK]) {
    const name = ['quick', 'slash', 'stab'][kind];
    const at = meleeParams(kind).strikeDelay;
    let prev = knifeAt(kind, at, 0);
    let turn = 0;
    let twist = 0;
    let inView = 0;
    for (let f = 0.01; f <= KNIFE_FINISH_TIME; f += 0.01) {
      // The base swing carries on underneath (the hold is over by the beat).
      const k = knifeAt(kind, Math.min(at + f, meleeParams(kind).swingTime), f);
      // The turn about the blade itself, frame to frame (a change of where it points is not a twist).
      const dq = prev.q.clone().invert().multiply(k.q);
      if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
      turn += 2 * Math.atan2(dq.z, dq.w);
      twist = Math.max(twist, Math.abs(turn));
      prev = k;
      const g = screenOf(k.p);
      const p = screenOf(tip.fromArray(KNIFE_TIP).applyQuaternion(k.q).add(k.p));
      if (Math.abs(g.x) < 0.4 && g.y > -0.85 && g.y < -0.05 && Math.abs(p.x) < 0.9 && Math.abs(p.y) < 0.9) inView += 0.01;
    }
    assert.ok(twist > (60 * Math.PI) / 180, `${name}: the blade turns ${((twist * 180) / Math.PI).toFixed(0)} deg in the wound`);
    assert.ok(inView >= 0.15, `${name}: it plays at the bottom middle of the view for ${inView.toFixed(2)} s`);
  }
}));

test('the quick melee from a gun crosses the middle of the view at its strike', { skip: simStatus().weapons ? false : 'weapon sim is a placeholder' }, () => {
  const { st, out, step } = knifeRun();
  const S = createSample();
  step(0, 0);
  step(BUTTON.MELEE, 0);
  assert.ok(out.meleeStart, 'V swings');
  let guard = 0;
  while (!out.meleeStrike && guard++ < 200) step(0, 0);
  assert.ok(out.meleeStrike, 'and strikes');
  sampleState(S, st, view(st), 1);
  assert.equal(S.act, ACT.MELEE);
  const strikeT = S.meleeT;
  const tip = new THREE.Vector3();
  const x = (t) => {
    const f = quickKnifeFrame(t, frame());
    return tip.fromArray(KNIFE_TIP).applyQuaternion(f.q).add(f.p).x;
  };
  let crossAt = -1;
  for (let t = 0.001; t < MELEE.swingTime; t += 0.001) {
    if (x(t - 0.001) < 0 && x(t) >= 0) {
      crossAt = t;
      break;
    }
  }
  assert.ok(Math.abs(crossAt - strikeT) <= DT, `the left hand's blade crosses the middle at ${crossAt.toFixed(3)} s, the sim strikes at ${strikeT.toFixed(3)} s`);
});

test('the knife draw flips the blade a full turn about its long axis and ends in the idle pose', () => {
  const S = { ...createSample(), valid: true, knife: true, act: ACT.DRAW, switchU: 0, meleeKind: MELEE_KIND.SLASH, meleeT: -1, finT: -1 };
  const prev = frame();
  const cur = frame();
  const dq = new THREE.Quaternion();
  let turn = 0;
  let back = 0;
  const N = 600;
  knifeFrame(S, prev);
  for (let i = 1; i <= N; i++) {
    S.switchU = i / N;
    knifeFrame(S, cur);
    // Rotation since the last sample, in the knife's own frame; its twist about the blade (local Z).
    dq.copy(prev.q).invert().multiply(cur.q);
    if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
    const twist = 2 * Math.atan2(dq.z, dq.w);
    turn += twist;
    back = Math.min(back, Math.sign(turn) * twist);
    prev.p.copy(cur.p);
    prev.q.copy(cur.q);
  }
  const deg = (Math.abs(turn) * 180) / Math.PI;
  assert.ok(deg > 340 && deg < 385, `one full turn about the blade (${deg.toFixed(1)} deg)`);
  assert.ok(back > -0.002, 'in one direction');
  const idle = knifeFrame({ ...S, act: ACT.IDLE, switchU: 0 }, frame());
  assert.ok(cur.p.distanceTo(idle.p) < 1e-6, `ends where the idle hold is (${(cur.p.distanceTo(idle.p) * 1000).toFixed(3)} mm)`);
  assert.ok(cur.q.angleTo(idle.q) < 1e-4, `and turned like it (${cur.q.angleTo(idle.q)} rad)`);
  // The draw starts under the frame: the knife comes up into view.
  S.switchU = 0;
  const start = knifeFrame(S, frame());
  assert.ok(start.p.y / -start.p.z < -0.6, 'the draw starts below the view');
});

test('the knife never comes near the eye and the wrist never bends past what the arm allows', asOld(() => {
  const knife = frame();
  const hand = frame();
  const pt = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const tuned = new THREE.Vector3().fromArray(KNIFE_TUNE.elbows[0]);
  const down = new THREE.Vector3();
  // Every pose the knife can show: draw, idle, holster, each attack, and a kill's finisher from
  // any moment after the strike (a kill is only ever confirmed after it).
  const poses = [];
  const base = { ...createSample(), valid: true, knife: true, meleeKind: MELEE_KIND.SLASH, meleeT: -1, finT: -1 };
  for (let i = 0; i <= 100; i++) {
    poses.push({ ...base, act: ACT.DRAW, switchU: i / 100 });
    poses.push({ ...base, act: ACT.HOLSTER, switchU: i / 100 });
  }
  poses.push({ ...base, act: ACT.IDLE });
  for (let f = 0; f <= KNIFE_FINISH_TIME; f += 0.02) poses.push({ ...base, act: ACT.IDLE, finT: f });
  for (let r = 0; r <= KNIFE_REST_END; r += 0.01) poses.push({ ...base, act: ACT.IDLE, restT: r });
  for (const kind of [MELEE_KIND.QUICK, MELEE_KIND.SLASH, MELEE_KIND.STAB]) {
    const p = meleeParams(kind);
    for (const side of kind === MELEE_KIND.STAB ? [0] : [0, 1]) {
      for (let t = 0; t <= p.swingTime; t += 0.004) {
        poses.push({ ...base, act: ACT.MELEE, meleeKind: kind, meleeT: t, side });
        if (t < KNIFE_CONTACT[kind]) continue;
        // a hit-stop's quiver at its extremes, at the contact and after
        if (t < KNIFE_CONTACT[kind] + 0.07) for (const bite of [-1, 1]) poses.push({ ...base, act: ACT.MELEE, meleeKind: kind, meleeT: t, side, bite });
        for (let f = 0; f <= KNIFE_FINISH_TIME; f += 0.02) poses.push({ ...base, act: ACT.MELEE, meleeKind: kind, meleeT: t, finT: f, side });
      }
    }
  }
  let nearest = Infinity;
  let worstBend = 0;
  for (const S of poses) {
    knifePose(S, knife, hand);
    for (const local of [KNIFE_TIP, [0, 0, -0.06], [0, 0, 0.066], [0, -0.015, -0.15]]) {
      pt.fromArray(local).applyQuaternion(knife.q).add(knife.p);
      nearest = Math.min(nearest, -pt.z);
    }
    // The forearm leaves the wrist toward the elbow the rig gives the arm solver (which would
    // clamp anything past MAX_WRIST_BEND, 66 deg): the wrist stays nearly straight...
    axis.set(0, 0, 1).applyQuaternion(hand.q);
    knifeElbow(hand, elbow);
    pt.copy(elbow).sub(hand.p).normalize();
    worstBend = Math.max(worstBend, Math.acos(Math.max(-1, Math.min(1, axis.dot(pt)))));
    // ...and the arm still goes back toward the body: the forearm heads for the shoulder's side,
    // and the elbow never crosses far over to the left, even at the end of a cut across the body.
    down.copy(tuned).sub(hand.p).normalize();
    assert.ok(pt.dot(down) > 0, 'the forearm heads for the shoulder side');
    assert.ok(elbow.x > -0.08, `the elbow stays on the right (${elbow.x.toFixed(3)})`);
  }
  assert.ok(nearest > 0.12, `no point of the knife comes within 12 cm of the eye (nearest ${(nearest * 100).toFixed(1)} cm)`);
  assert.ok(worstBend < 0.75, `the wrist bends at most ${((worstBend * 180) / Math.PI).toFixed(1)} deg`);
}));

test('hit-stop holds the drawn swing at its contact once per hit, 30-60 ms by the weight of the blow', () => {
  // The slash the shortest, the stab the longest, every one within 30-60 ms.
  const ms = [MELEE_KIND.SLASH, MELEE_KIND.QUICK, MELEE_KIND.STAB].map((k) => HIT_STOP_MS[k]);
  for (const m of ms) assert.ok(m >= 30 && m <= 60, `${m} ms`);
  assert.ok(ms[0] < ms[1] && ms[1] < ms[2], `slash ${ms[0]} < quick ${ms[1]} < stab ${ms[2]} ms`);
  assert.equal(hitStopFor(MELEE_KIND.STAB), HIT_STOP_MS[MELEE_KIND.STAB] / 1000);
  const end = MELEE.slash.swingTime;
  const HOLD = HIT_STOP_MS[MELEE_KIND.SLASH];
  const hs = createHitStop();
  const shown = (t) => t - hs.lag(t, end);
  assert.equal(hs.lag(0.05, end), 0, 'no hit, no hold');
  // The guess arrives on a frame drawn a little before the strike (0.093 s): the blade carries on
  // to its contact (0.1 s) and is held there, never short of it.
  assert.equal(hs.trigger(0.093, end, hitStopFor(MELEE_KIND.SLASH), 0.1), true);
  assert.ok(Math.abs(shown(0.097) - 0.097) < 1e-12, 'not held before the contact');
  let held = 0;
  for (let m = 100; m <= 300; m++) if (Math.abs(shown(m / 1000) - 0.1) < 1e-12) held++;
  assert.ok(held >= HOLD && held <= HOLD + 1, `held at the contact for ${held} ms`);
  assert.ok(shown((100 + HOLD + 2) / 1000) > 0.1, 'and moving again after');
  // The blade quivers in the target through the hold and is still after it.
  let quiver = 0;
  for (let m = 100; m <= 100 + HOLD; m++) quiver = Math.max(quiver, Math.abs(hs.bite(m / 1000)));
  assert.ok(quiver > 0.5, `it quivers (${quiver.toFixed(2)})`);
  assert.equal(hs.bite((100 + HOLD + 1) / 1000), 0, 'still after the hold');
  assert.equal(hs.bite(0.099), 0, 'and before it');
  // Once per hit: a second confirmation of the same strike adds nothing.
  const before = shown(0.2);
  assert.equal(hs.trigger(0.12, end), false);
  assert.equal(shown(0.2), before);
  // It never runs backwards and is back on the sim's clock when the swing ends.
  let last = -1;
  for (let ms = 0; ms <= 380; ms++) {
    const s = shown(ms / 1000);
    assert.ok(s >= last - 1e-12, `monotonic at ${ms} ms`);
    last = s;
  }
  assert.ok(Math.abs(shown(end) - end) < 1e-9, 'rejoins the sim by swingTime');
  // A confirmation too late in the swing to hold and catch up is dropped.
  const late = createHitStop();
  assert.equal(late.trigger(end - 0.05, end), false);
  assert.equal(late.lag(end - 0.02, end), 0);
  // The next swing can hold again; a confirmation after the contact holds where the swing is.
  hs.reset();
  assert.equal(hs.lag(0.2, end), 0);
  assert.equal(hs.trigger(0.11, end, hitStopFor(MELEE_KIND.SLASH), 0.1), true);
  assert.ok(Math.abs(hs.lag(0.12, end) - 0.01) < 1e-12, 'held from 0.11 s');
  // Only the drawn swing is held: the stab's 60 ms hold at its own contact.
  const st = createHitStop();
  const S = meleeParams(MELEE_KIND.STAB);
  assert.equal(st.trigger(S.strikeDelay, S.swingTime, hitStopFor(MELEE_KIND.STAB), S.strikeDelay), true);
  assert.ok(Math.abs(st.lag(S.strikeDelay + 0.06, S.swingTime) - 0.06) < 1e-12);
});

test('the trail is a thin, faint, tapered crescent on the edge\'s path, soft on every side, gone in 60 ms', asOld(() => {
  // Thin: the outer few centimetres of the blade, not the blade.
  const blade = -KNIFE_TIP[2] - 0.06; // the guard is at -0.06
  const swept = KNIFE_TRAIL_INNER[2] - KNIFE_TIP[2];
  assert.ok(swept / blade >= 0.3 && swept / blade <= 0.5, `it sweeps ${((swept / blade) * 100).toFixed(0)}% of the blade`);
  // Short: the fastest frames round the contact, then gone over about 60 ms.
  assert.ok(TRAIL_FADE >= 0.05 && TRAIL_FADE <= 0.07, `gone after ${TRAIL_FADE} s`);
  for (const kind of [MELEE_KIND.SLASH, MELEE_KIND.STAB, MELEE_KIND.QUICK]) {
    const [from, to] = [knifeTrailWindow(kind, 0), knifeTrailWindow(kind, 1)];
    const strike = meleeParams(kind).strikeDelay;
    assert.ok(from < strike && to > strike && to - from <= 0.06 + 1e-9, `kind ${kind}: ${from.toFixed(3)}..${to.toFixed(3)} s round the strike at ${strike}`);
  }
  // Faint and neutral.
  assert.ok(TRAIL_PEAK >= 0.25 && TRAIL_PEAK <= 0.35, `it adds at most ${TRAIL_PEAK}`);
  assert.ok(TRAIL_SOFT > 0 && TRAIL_SOFT < 0.5, 'a soft outer edge, narrower than the inner fade');
  const parent = new THREE.Group();
  const trail = createKnifeTrail(parent);
  const tip = new THREE.Vector3();
  const inner = new THREE.Vector3();
  for (let i = 0; i < 6; i++) {
    tip.set(0.2 - i * 0.08, 0, -0.5);
    inner.set(0.2 - i * 0.08, -0.07, -0.45);
    trail.push(tip, i * 0.01, inner);
  }
  trail.update(0.05);
  const col = trail.mesh.geometry.attributes.color.array;
  const pos = trail.mesh.geometry.attributes.position.array;
  const n = trail.mesh.geometry.drawRange.count / 12 + 1;
  // Brightest on the edge's path at the head, neutral (no blue cast), at most TRAIL_PEAK.
  assert.ok(col[0] > 0.2 && col[0] <= TRAIL_PEAK + 1e-6, `the head is lit ${col[0].toFixed(3)}`);
  assert.ok(Math.max(col[0], col[1], col[2]) / Math.min(col[0], col[1], col[2]) < 1.06, `neutral: ${[col[0], col[1], col[2]].map((c) => c.toFixed(3))}`);
  // Soft on every side: the outer and inner edges are dark all along, and it fades backward.
  for (let r = 0; r < n; r++) {
    for (let c = 3; c < 9; c++) assert.equal(col[r * 9 + c], 0, `ring ${r}: its edges are dark`);
    if (r > 0) assert.ok(col[r * 9] <= col[(r - 1) * 9] + 1e-6, `ring ${r}: dimmer than the one before`);
  }
  // Tapered: it narrows to nothing at its tail.
  const widthAt = (r) => Math.hypot(pos[r * 9 + 6] - pos[r * 9], pos[r * 9 + 7] - pos[r * 9 + 1], pos[r * 9 + 8] - pos[r * 9 + 2]);
  assert.ok(widthAt(n - 1) < 0.25 * widthAt(0), `the tail ${widthAt(n - 1).toFixed(3)} m wide, the head ${widthAt(0).toFixed(3)} m`);
  // The same basic vertex-colour additive material as before: no new shader program.
  const m = trail.mesh.material;
  assert.ok(m.isMeshBasicMaterial && m.vertexColors && m.blending === THREE.AdditiveBlending && !m.map, 'basic, vertex colours, additive, no texture');
  trail.dispose();
}));

test('the trail keeps at most 12 points and allocates nothing after creation', () => {
  const parent = new THREE.Group();
  const trail = createKnifeTrail(parent);
  assert.equal(TRAIL_POINTS, 12);
  const mesh = trail.mesh;
  assert.equal(mesh.parent, parent);
  assert.equal(mesh.visible, false, 'nothing to draw before the first swing');
  // One draw call: three draws a transparent double-sided material in two passes (back, then
  // front, recompiling the program state for each) unless it is forced into one.
  const m = mesh.material;
  assert.ok(!(m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass), 'drawn in a single pass');
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  const arrays = [pos.array, col.array, geo.index.array];
  const tip = new THREE.Vector3();
  const inner = new THREE.Vector3();
  // A swing at 144 frames per second, one sample a frame: stored points are at least 10 ms apart,
  // so 12 of them cover the whole 120 ms fade at any rate (the rig adds samples between frames).
  let t = 0;
  for (let i = 0; i < 300; i++) {
    t = i / 144;
    tip.set(Math.sin(t * 9) * 0.2, Math.cos(t * 9) * 0.1, -0.5);
    inner.copy(tip).multiplyScalar(0.9);
    trail.push(tip, t, inner);
    trail.update(t);
    assert.ok(trail.count <= TRAIL_POINTS, `${trail.count} points`);
    assert.ok(geo.drawRange.count <= geo.index.count);
  }
  assert.equal(mesh.visible, true, 'drawn while the blade moves');
  assert.ok(trail.count >= 5, `the trail is long enough to read (${trail.count} points)`);
  assert.ok(trail.span <= TRAIL_FADE + 1e-9 && trail.span > TRAIL_FADE * 0.75, `it covers ${trail.span.toFixed(3)} s`);
  // The head of the ribbon is the live point of the blade, the tail fades to nothing.
  assert.ok(Math.hypot(pos.array[0] - tip.x, pos.array[1] - tip.y, pos.array[2] - tip.z) < 1e-6, 'the head is on the blade');
  // Nothing was reallocated: the same buffers, attributes and arrays.
  assert.equal(geo.attributes.position, pos);
  assert.equal(geo.attributes.color, col);
  assert.deepEqual([pos.array, col.array, geo.index.array], arrays);
  // Once the blade stops, the trail fades out within 120 ms and stops drawing.
  trail.update(t + TRAIL_FADE + 0.001);
  assert.equal(trail.count, 0);
  assert.equal(mesh.visible, false, 'no draw call at rest');
  trail.dispose();
  assert.equal(mesh.parent, null);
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

test('peek & fire: the weapon cants further into a lean than the head, tucks in at the hip, and keeps the sight on the eye when aimed', () => {
  const st = createPlayerState(1);
  resetForSpawn(st, 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  st.switchTimer = 0;
  const run = (lean, ads) => {
    const S = createSample();
    sampleState(S, st, { ...view(st), lean, adsProgress: ads }, 1);
    assert.equal(S.lean, lean, 'the sample carries the view\'s lean');
    const layers = createLayers();
    for (let i = 0; i < 30; i++) layers.update(1 / 60, S, 0, 3.4);
    return { rz: layers.rot.z, x: layers.pos.x, y: layers.pos.y };
  };
  for (const ads of [0, 1]) {
    const flat = run(0, ads);
    const right = run(1, ads);
    const left = run(-1, ads);
    const cant = right.rz - flat.rz;
    // A right lean rolls the camera clockwise (leanRoll < 0); the gun goes further the same way.
    const want = leanRoll(1) * (ads ? PEEK.cantAds : PEEK.cantHip);
    assert.ok(Math.abs(cant - want) < 1e-9, `ads ${ads}: cant ${cant} = ${want}`);
    assert.ok(Math.abs(left.rz - flat.rz + cant) < 1e-9, 'a left lean the other way');
    if (ads) {
      assert.ok(Math.abs(right.x - flat.x) < 1e-12 && Math.abs(right.y - flat.y) < 1e-12, 'aimed: no shift, the sight stays on the eye');
    } else {
      // The gun sits right of the centre: either lean tucks it in toward the centre (-x).
      assert.ok(right.x - flat.x < -0.003, `at the hip a right lean tucks the gun in toward the centre: ${right.x - flat.x}`);
      assert.ok(Math.abs(left.x - right.x) < 1e-12, `and a left lean the same way, never outward: ${left.x - flat.x}`);
      assert.ok(right.y - flat.y < -0.004 && left.y - flat.y < -0.004, 'and dips it either way');
    }
  }
  assert.ok(PEEK.cantHip > PEEK.cantAds && PEEK.cantAds > 0);
});

test('look lag: the weapon trails the view 35% less, within tighter limits', () => {
  const near = (a, b) => Math.abs(a - b) < 1e-12;
  assert.ok(near(lookLag(1, 0), 0.54 * 0.65), `hip: ${lookLag(1, 0)}`);
  assert.ok(near(lookLag(1, 1), 0.54 * 0.28 * 0.65), `sights: ${lookLag(1, 1)}`);
  const st = createPlayerState(1);
  resetForSpawn(st, 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  st.switchTimer = 0;
  const S = createSample();
  sampleState(S, st, { ...view(st), yaw: 0 }, 1);
  const layers = createLayers();
  for (let i = 0; i < 10; i++) layers.update(1 / 60, S, i / 60, 3.4);
  // A flick of 0.35 rad in one frame (the most one frame counts): the weapon trails it to the limit.
  sampleState(S, st, { ...view(st), yaw: 0.35 }, 1);
  layers.update(1 / 60, S, 10 / 60, 3.4);
  assert.ok(Math.abs(layers.swayYaw) > 0.04 && Math.abs(layers.swayYaw) < 0.059, `sway after a flick: ${layers.swayYaw}`);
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

test('the Old knife (its own chunk, importing nothing of the rig) uses the rig\'s own codes', async () => {
  const { OLD_CODES } = await import('../client/src/view/knifeOld.js');
  const { EASE } = await import('../client/src/view/mathx.js');
  assert.deepEqual({ ...OLD_CODES.EASE }, { ...EASE });
  for (const k of Object.keys(OLD_CODES.ACT)) assert.equal(OLD_CODES.ACT[k], ACT[k], k);
  const src = readFileSync(new URL('../client/src/view/knifeOld.js', import.meta.url), 'utf8');
  for (const m of src.matchAll(/from '([^']+)'/g)) assert.ok(m[1] === 'three' || m[1].startsWith('../../../shared/'), `knifeOld.js imports ${m[1]}`);
});
