// Pure logic of the first-person rig: the reload timelines stay in step with
// the WeaponDef timings (CONTRACT 9.8), the state sampler reads the predicted
// timers the way the choreography expects, and the arm mesh stays in budget.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WEAPON_LIST, WEAPONS, MELEE, meleeParams } from '../shared/weapons.js';
import { BUTTON, DT, RELOAD, KNIFE_SLOT, MELEE_KIND } from '../shared/constants.js';
import { simStatus } from '../shared/simStatus.js';
import { createWorld } from '../shared/sim/world.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createPlayerState, resetForSpawn, createInputCmd, createSimOut, resetSimOut, heldWeaponId } from '../shared/playerState.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { reloadPlan } from '../client/src/view/reloads.js';
import { evalTrack, evalScalar, spring, springStep, frame } from '../client/src/view/mathx.js';
import { createSample, sampleState, ACT } from '../client/src/view/sample.js';
import { createLayers } from '../client/src/view/layers.js';
import { buildArm, fingerBindFrames, BONES_PER_ARM } from '../client/src/view/handGeo.js';
import { POSES, POSE_SIZE, blendPose } from '../client/src/view/fingerPoses.js';
import { tuningFor, KNIFE_TUNE } from '../client/src/view/tuning.js';
import { createActions, knifeFrame, knifePose, knifeElbow, KNIFE_TIP, KNIFE_CONTACT, KNIFE_FINISH_TIME } from '../client/src/view/actions.js';
import { createActionPose } from '../client/src/view/choreo.js';
import { createHitStop, HIT_STOP_MS } from '../client/src/view/hitStop.js';
import { createKnifeTrail, TRAIL_POINTS, TRAIL_FADE } from '../client/src/view/knifeTrail.js';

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
  // A frag thrown with the knife out, then a sprint.
  for (let i = 0; i < 40; i++) {
    step(BUTTON.LETHAL, KNIFE_SLOT);
    sample();
  }
  for (let i = 0; i < 90; i++) {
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

/** The tip of the blade (camera space) of the base choreography: the attack `kind`, `t` seconds into the swing. */
function tipAt(kind, t, out = new THREE.Vector3()) {
  const S = { ...createSample(), valid: true, knife: true, act: ACT.MELEE, meleeKind: kind, meleeT: t, finT: -1 };
  const f = knifeFrame(S, frame());
  return out.fromArray(KNIFE_TIP).applyQuaternion(f.q).add(f.p);
}

test('slash and stab tracks reach their contact pose at the sim strike time', { skip: simStatus().weapons ? false : 'weapon sim is a placeholder' }, () => {
  const tip = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (const [button, kind] of [[BUTTON.FIRE, MELEE_KIND.SLASH], [BUTTON.ADS, MELEE_KIND.STAB], [BUTTON.MELEE, MELEE_KIND.QUICK]]) {
    const p = meleeParams(kind);
    const name = ['quick', 'slash', 'stab'][kind];
    // The track's contact key is the sim's strike: the timer reads cooldown - strikeDelay there.
    const strikeAt = p.cooldown - (p.cooldown - p.strikeDelay);
    assert.ok(Math.abs(KNIFE_CONTACT[kind] - strikeAt) < 1e-12, `${name}: the contact key is the strike`);
    // Run the real sim to its strike tick and sample it the way the rig does.
    const { st, out, step, knifeOut } = knifeRun();
    const S = createSample();
    knifeOut();
    step(button, KNIFE_SLOT);
    let guard = 0;
    while (!out.meleeStrike && guard++ < 200) step(0, KNIFE_SLOT);
    assert.ok(out.meleeStrike, `${name}: the sim strikes`);
    sampleState(S, st, view(st), 1);
    assert.equal(S.act, ACT.MELEE);
    assert.ok(S.meleeT >= KNIFE_CONTACT[kind] - 1e-9 && S.meleeT < KNIFE_CONTACT[kind] + DT, `${name}: the strike tick shows the contact (${S.meleeT})`);
    // The blade is fastest at contact: a sharp hit, not a stop on the way.
    let fastest = 0;
    let fastestAt = -1;
    const h = 0.001;
    for (let t = h; t < p.swingTime - h; t += h) {
      const speed = tipAt(kind, t + h, a).distanceTo(tipAt(kind, t - h, b)) / (2 * h);
      if (speed > fastest) {
        fastest = speed;
        fastestAt = t;
      }
    }
    assert.ok(Math.abs(fastestAt - KNIFE_CONTACT[kind]) <= DT, `${name}: the blade is fastest at ${fastestAt.toFixed(3)} s, contact is ${KNIFE_CONTACT[kind]}`);
    tipAt(kind, KNIFE_CONTACT[kind], tip);
    if (kind === MELEE_KIND.STAB) {
      // The thrust: the point is on the aim line, all but at its full reach.
      let reach = 0;
      for (let t = 0; t < p.swingTime; t += h) reach = Math.max(reach, -tipAt(kind, t, a).z);
      assert.ok(Math.hypot(tip.x, tip.y) < 0.12 * -tip.z, `stab: the point is on the aim line (${tip.x.toFixed(3)}, ${tip.y.toFixed(3)}, ${tip.z.toFixed(3)})`);
      assert.ok(-tip.z > reach - 0.03, `stab: at contact the point is within 3 cm of its full reach (${(-tip.z).toFixed(3)} of ${reach.toFixed(3)})`);
    } else {
      // The diagonal: right to left, down, the point crossing the middle of the view at contact.
      assert.ok(Math.abs(tip.x) < 0.02, `${name}: the point crosses the middle at contact (x ${tip.x.toFixed(3)})`);
      tipAt(kind, KNIFE_CONTACT[kind] + 0.008, a);
      tipAt(kind, KNIFE_CONTACT[kind] - 0.008, b);
      assert.ok(a.x < b.x - 0.01, `${name}: right to left`);
      assert.ok(a.y < b.y, `${name}: and down`);
    }
  }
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

test('the knife never comes near the eye and the wrist never bends past what the arm allows', () => {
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
  for (const kind of [MELEE_KIND.QUICK, MELEE_KIND.SLASH, MELEE_KIND.STAB]) {
    const p = meleeParams(kind);
    for (let t = 0; t <= p.swingTime; t += 0.004) {
      poses.push({ ...base, act: ACT.MELEE, meleeKind: kind, meleeT: t });
      if (t < KNIFE_CONTACT[kind]) continue;
      for (let f = 0; f <= KNIFE_FINISH_TIME; f += 0.02) poses.push({ ...base, act: ACT.MELEE, meleeKind: kind, meleeT: t, finT: f });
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
});

test('hit-stop holds the view clock 55 ms once per hit', () => {
  assert.equal(HIT_STOP_MS, 55);
  const end = MELEE.slash.swingTime;
  const hs = createHitStop();
  const shown = (t) => t - hs.lag(t, end);
  assert.equal(hs.lag(0.05, end), 0, 'no hit, no hold');
  assert.equal(hs.trigger(0.1, end), true);
  // Held: the swing shows its contact for 55 ms of the sim's clock (1 ms steps).
  let held = 0;
  for (let ms = 100; ms <= 300; ms++) if (Math.abs(shown(ms / 1000) - 0.1) < 1e-12) held++;
  assert.ok(held >= 55 && held <= 56, `held for ${held} ms`);
  assert.ok(shown(0.157) > 0.1, 'and moving again after');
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
  // The next swing can hold again.
  hs.reset();
  assert.equal(hs.lag(0.2, end), 0);
  assert.equal(hs.trigger(0.11, end), true);
});

test('the trail keeps at most 12 points and allocates nothing after creation', () => {
  const parent = new THREE.Group();
  const trail = createKnifeTrail(parent);
  assert.equal(TRAIL_POINTS, 12);
  const mesh = trail.mesh;
  assert.equal(mesh.parent, parent);
  assert.equal(mesh.visible, false, 'nothing to draw before the first swing');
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
  assert.ok(trail.count >= 8, `the trail is long enough to read (${trail.count} points)`);
  assert.ok(trail.span <= TRAIL_FADE + 1e-9 && trail.span > 0.09, `it covers ${trail.span.toFixed(3)} s`);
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
