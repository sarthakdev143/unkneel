// The New knife (CONTRACT 9.8 "The knife's motion", core/knifeStyle.js): an arm cutting through space,
// with no sudden push. The whole first-person rig and the camera's feel run headless on the real sim
// (view/dev/knifeTrace.js), drawn at 960 frames a second, for the three ways the owner uses the knife:
// one left click, left click held (the chain), and right click (the heavy stab); plus a kill, V with
// the knife in the hands, a second slash begun while the knife goes home, and a hit the server
// confirms late. The same numbers are taken of the Old knife (Training's K, main's knife before
// 2026-11-23), which fails every one of them.
//
// The thresholds, and why:
// - JERK_MAX, the point of the blade: 100 000 m/s³. A minimum-jerk stroke of D metres in T seconds
//   peaks at 60 D / T³ (Flash & Hogan 1985); the slash's wind-back (about 0.1 m in 0.05 s) is
//   48 000, its cut (about 0.45 m in 0.115 s) 18 000. The cap is twice the steeper of the two. A jump
//   of the velocity reads as a jerk that grows with the frame rate squared: the Old knife's are 9-24
//   million at 960 Hz (1-1.6 million at 240).
// - DV_MAX, the largest change of the point's velocity from one 960 Hz frame to the next: 1 m/s. A
//   smooth curve's is its acceleration times 1/960 s (the New knife's 0.5 at most: 480 m/s²) and goes
//   to 0 as the rate goes up; a jump keeps its size at any rate (the Old knife's: 9-25 m/s).
// - LENS_MAX, the fastest the point comes toward the eye: 1.5 m/s. The slash cuts across at up to
//   10 m/s; anything that comes at the lens is the wind-back of the arm and a recovery, both slow
//   (a 15 cm pull-back over 0.36 s peaks at 0.8 m/s on a minimum-jerk curve). The Old knife's
//   cock and its stab's snap back reach 4.8 and 8.6 m/s.
// - The camera: what a hit adds to it at most 0.05° (the Old knife kicks 1.2° up, 1.34° in all),
//   never any pitch, at most 15°/s and 1 000°/s² (no punch: the Old knife's kick and nudge jump the
//   camera's speed, 41-107°/s at once, 11 000-105 000°/s² at 240-960 Hz).
// - The slashes cut across: the point's path across the view at least five times its path along it
//   (the New chain's is 6:1, a single slash's 7:1; the Old knife's chop 2.8:1).
// - The drawn swing's clock (the hit-stop): its rate changes by at most 0.1 from one 960 Hz frame to
//   the next (the Old hold drops it from 1 to 0 and back to 1.17 in a frame).

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { simStatus } from '../shared/simStatus.js';
import { MELEE_KIND } from '../shared/constants.js';
import { meleeParams } from '../shared/weapons.js';
import { traceKnife, knifeMetrics, cameraOnHit } from '../client/src/view/dev/knifeTrace.js';
import { knifeStyle, KNIFE_NEW, KNIFE_OLD, newKnife, setNewKnife } from '../client/src/core/knifeStyle.js';
import { createViewmodel } from '../client/src/view/index.js';
import { readFileSync } from 'node:fs';
import { ARC_FOREHAND, ARC_BACKHAND, ARC_STAB, evalArc, arcTrackTime, ARC_TAIL, ARC_WAIT, styleTracks, STAB_FLIP, stabGripTurn, STAB_TAIL, ARC_HOME } from '../client/src/view/knifeArc.js';
import { CHAIN_WINDOW } from '../client/src/game/knifeChain.js';
import { knifeArcEnvelope, KNIFE_ARC_CURVE } from '../client/src/game/cameraFeel.js';
import { createSoftStop, softStopSeconds, SOFT_STOP } from '../client/src/view/hitStop.js';
import { KNIFE_TIP, knifePose, knifeElbow } from '../client/src/view/actions.js';
import { HIP_FOV, KNIFE_TUNE } from '../client/src/view/tuning.js';
import { createSample, ACT } from '../client/src/view/sample.js';
import { frame } from '../client/src/view/mathx.js';

const skip = simStatus().weapons ? false : 'weapon sim is a placeholder';
const JERK_MAX = 100000;
const DV_MAX = 1;
const LENS_MAX = 1.5;
const HZ = 960;
const SL = meleeParams(MELEE_KIND.SLASH);
const ST = meleeParams(MELEE_KIND.STAB);

/** Every way the knife is used: [name, driver script, seconds, a body in reach]. */
const CASES = [
  ['one slash, a hit', 'knife_slash', 1.0, true],
  ['left click held 3 s (the chain)', 'knife_hold3', 3.2, false],
  ['left click held, every slash a hit', 'knife_hold', 2.0, true],
  ['right click: the stab, a hit', 'knife_stab', 1.2, true],
  ['the stab and a slash at nothing', 'knife_miss', 2.0, false],
  ['a slash that kills', 'knife_slashkill', 1.0, true],
  ['V with the knife in the hands', 'knife_quick', 1.0, true],
  ['a second slash while the knife goes home', 'knife_late', 1.6, false],
  ['a hit the server confirms late', 'knife_predicted', 1.2, true],
  ['a slash begun while the knife goes home', 'knife_homeslash', 1.7, false],
  ['a stab begun while the knife goes home', 'knife_homestab', 2.0, false],
];
const traces = { [KNIFE_NEW]: new Map(), [KNIFE_OLD]: new Map() };
before(() => {
  if (skip) return;
  for (const style of [KNIFE_NEW, KNIFE_OLD]) {
    for (const [name, script, seconds, enemy] of CASES) traces[style].set(name, traceKnife({ script, seconds, enemy, hz: HZ, style }));
  }
});
const metrics = (style, name) => knifeMetrics(traces[style].get(name));

test('the trace leaves the knife on as it was: New, unless Training asked for Old', () => {
  assert.equal(knifeStyle(), KNIFE_NEW);
});

test('the viewmodel brings the New knife\'s chunk in itself, at init, and says so if a knife is drawn before it is in', async () => {
  const src = readFileSync(new URL('../client/src/view/index.js', import.meta.url), 'utf8');
  assert.match(src, /import\('\.\/knifeArc\.js'\)/, 'a dynamic import');
  for (const f of ['view/index.js', 'view/actions.js', 'game/meleeFeel.js', 'game/cameraFeel.js', 'core/knifeStyle.js']) {
    assert.doesNotMatch(readFileSync(new URL(`../client/src/${f}`, import.meta.url), 'utf8'), /from '[^']*knifeArc\.js'/, `${f} never imports it statically`);
  }
  const had = newKnife();
  setNewKnife(null);
  try {
    const vm = createViewmodel();
    const reported = [];
    vm.init({ events: { on: () => () => {} }, debug: { reportError: (s, e) => reported.push(e) } });
    await vm._dev.knifeReady();
    assert.ok(newKnife() && typeof newKnife().arcHeld === 'function', 'in, and handed to core/knifeStyle.js');
    assert.deepEqual(reported, []);
    vm.dispose();
  } finally {
    setNewKnife(had);
  }
});

test('no sudden push: the point of the New blade never jumps in speed, its jerk stays under a minimum-jerk arm\'s, and the Old blade fails both', { skip }, () => {
  for (const [name] of CASES) {
    const m = metrics(KNIFE_NEW, name);
    assert.ok(m.tip.jmax <= JERK_MAX, `New, ${name}: jerk ${Math.round(m.tip.jmax)} m/s³ at ${m.tip.jAt.toFixed(3)} s`);
    assert.ok(m.tip.dv <= DV_MAX, `New, ${name}: the velocity jumps ${m.tip.dv.toFixed(2)} m/s in a frame`);
    assert.ok(m.grip.jmax <= JERK_MAX && m.grip.dv <= DV_MAX, `New, ${name}: the grip too`);
  }
  for (const name of ['one slash, a hit', 'left click held 3 s (the chain)', 'right click: the stab, a hit']) {
    const m = metrics(KNIFE_OLD, name);
    assert.ok(m.tip.jmax > 20 * JERK_MAX, `Old, ${name}: jerk ${Math.round(m.tip.jmax)}`);
    assert.ok(m.tip.dv > 5 * DV_MAX, `Old, ${name}: a jump of ${m.tip.dv.toFixed(2)} m/s`);
  }
});

test('no jab toward the lens: the New point never comes at the eye faster than 1.5 m/s; the Old cock and stab do', { skip }, () => {
  for (const [name] of CASES) {
    const m = metrics(KNIFE_NEW, name);
    assert.ok(m.tip.toward <= LENS_MAX, `New, ${name}: ${m.tip.toward.toFixed(2)} m/s toward the lens at ${m.tip.towardAt.toFixed(3)} s`);
    // ...nor does the arm as drawn, blends between motions included (the Old knife's comes to 33.5 cm).
    assert.ok(m.forearmMin >= 0.3, `New, ${name}: the forearm comes within ${(m.forearmMin * 100).toFixed(1)} cm of the eye`);
  }
  assert.ok(metrics(KNIFE_OLD, 'one slash, a hit').tip.toward > 3 * LENS_MAX, 'Old: the slash\'s cock comes at the lens');
  assert.ok(metrics(KNIFE_OLD, 'right click: the stab, a hit').tip.toward > 5 * LENS_MAX, 'Old: the stab snaps back at the lens');
});

test('the slashes cut across the view: the grip keeps to one depth within 3 cm, the point travels five times further across than along the view', { skip }, () => {
  for (const name of ['one slash, a hit', 'left click held 3 s (the chain)']) {
    const n = metrics(KNIFE_NEW, name);
    const o = metrics(KNIFE_OLD, name);
    // The grip's depth over the whole run (the hold included).
    const zs = traces[KNIFE_NEW].get(name).frames.filter((f) => f.grip).map((f) => f.grip[2]);
    assert.ok(Math.max(...zs) - Math.min(...zs) <= 0.03, `${name}: the grip ranges ${(Math.max(...zs) - Math.min(...zs)).toFixed(3)} m in depth`);
    assert.ok(n.tip.across >= 5 * n.tip.depth, `${name}: across ${n.tip.across.toFixed(2)} m, along ${n.tip.depth.toFixed(2)} m`);
    assert.ok(o.tip.across < 3 * o.tip.depth, `Old, ${name}: a chop (${(o.tip.across / o.tip.depth).toFixed(1)}:1)`);
  }
});

test('the camera: a hit adds nothing to it, nothing pitches, and its turn with the arc is a curve, never a punch; the Old kick and nudge are punches', { skip }, () => {
  const onHit = cameraOnHit(traces[KNIFE_NEW].get('left click held, every slash a hit'), traceKnife({ script: 'knife_holdair', seconds: 2.0, enemy: false, hz: HZ, style: KNIFE_NEW }));
  assert.ok(onHit.deg <= 0.05 && onHit.pitch === 0 && onHit.metres === 0, `New: a hit moves the camera ${onHit.deg.toFixed(3)}°`);
  for (const [name] of CASES) {
    const c = metrics(KNIFE_NEW, name).camera;
    assert.equal(c.maxPitchDeg, 0, `New, ${name}: no pitch`);
    assert.ok(c.maxDeg <= 0.5, `New, ${name}: ${c.maxDeg.toFixed(2)}° at most`);
    assert.ok(c.maxDegPerS <= 15 && c.maxDegPerS2 <= 1000, `New, ${name}: ${c.maxDegPerS.toFixed(1)}°/s, ${Math.round(c.maxDegPerS2)}°/s²`);
  }
  const oldHit = cameraOnHit(traces[KNIFE_OLD].get('left click held, every slash a hit'), traceKnife({ script: 'knife_holdair', seconds: 2.0, enemy: false, hz: HZ, style: KNIFE_OLD }));
  assert.ok(oldHit.pitch > 1, `Old: the kick pitches ${oldHit.pitch.toFixed(2)}°`);
  const o = metrics(KNIFE_OLD, 'one slash, a hit').camera;
  assert.ok(o.maxDegPerS > 15 && o.maxDegPerS2 > 1000, 'Old: the kick is a punch');
  // The arc's own curve: up from nothing after the swing begins, its most after the contact, gone before the next held swing.
  assert.equal(knifeArcEnvelope(0), 0);
  assert.equal(knifeArcEnvelope(KNIFE_ARC_CURVE[1]), 1);
  assert.ok(KNIFE_ARC_CURVE[1] > SL.strikeDelay && KNIFE_ARC_CURVE[2] <= SL.cooldown, 'the most after the contact, gone before the next slash');
});

test('the hit-stop eases: the swing\'s clock slows through the contact and speeds up again without a step; the Old one stops and snaps', { skip }, () => {
  for (const name of ['one slash, a hit', 'right click: the stab, a hit', 'a slash that kills', 'V with the knife in the hands', 'a hit the server confirms late']) {
    const c = metrics(KNIFE_NEW, name).clock;
    assert.ok(c.maxRateStep <= 0.1, `New, ${name}: the clock's rate steps ${c.maxRateStep.toFixed(3)} in a frame`);
    assert.ok(c.minRate > 0.05 && c.minRate < 0.2, `New, ${name}: it slows to ${c.minRate.toFixed(2)} (a bite, never a stop)`);
  }
  assert.ok(metrics(KNIFE_OLD, 'one slash, a hit').clock.maxRateStep > 0.9, 'Old: the hold stops the swing dead');
  // What it costs, against a freeze: 30-60 ms, and the slowing eases in and out.
  for (const kind of [MELEE_KIND.SLASH, MELEE_KIND.QUICK, MELEE_KIND.STAB]) {
    const s = softStopSeconds(kind);
    assert.ok(s >= 0.03 && s <= 0.06, `${kind}: ${s}`);
    assert.ok(SOFT_STOP[kind].ease >= 0.025 && SOFT_STOP[kind].out >= 0.04, 'slowed over 25 ms at least, sped up over 40 ms at least');
  }
  // Back on the sim's own clock by the swing's end, and never behind before the contact.
  const soft = createSoftStop();
  assert.ok(soft.trigger(SL.strikeDelay - 0.01, SL.swingTime, MELEE_KIND.SLASH, SL.strikeDelay));
  assert.equal(soft.lag(SL.strikeDelay, SL.swingTime), 0);
  assert.ok(soft.lag(SL.strikeDelay + 0.08, SL.swingTime) > 0.03);
  assert.equal(soft.lag(SL.swingTime, SL.swingTime), 0);
});

// ---------------------------------------------------------------- shape ---
const _tip = new THREE.Vector3();
const tipOf = (f) => _tip.fromArray(KNIFE_TIP).applyQuaternion(f.q).add(f.p).clone();
const ndc = (p) => {
  const k = 1 / Math.tan((HIP_FOV * Math.PI) / 360);
  return [(k / (16 / 9)) * (p.x / -p.z), k * (p.y / -p.z)];
};

test('a slash meets the target in the middle of the view on the sim\'s strike, the edge leading the way the hand goes', () => {
  const a = frame();
  const b = frame();
  for (const [track, dir] of [[ARC_FOREHAND, -1], [ARC_BACKHAND, 1]]) {
    evalArc(track, SL.strikeDelay, a);
    const [x, y] = ndc(tipOf(a));
    assert.ok(Math.abs(x) < 0.35 && Math.abs(y) < 0.3, `the point near the crosshair at the strike (${x.toFixed(2)}, ${y.toFixed(2)})`);
    evalArc(track, SL.strikeDelay + 0.002, b);
    const v = b.p.clone().sub(a.p);
    assert.ok(Math.sign(v.x) === dir, 'the forehand cuts to the left, the backhand to the right');
    const edge = new THREE.Vector3(0, -1, 0).applyQuaternion(a.q);
    assert.ok(edge.dot(v.normalize()) > 0.5, `the edge leads (${edge.dot(v).toFixed(2)})`);
  }
});

test('forehand and backhand mirror each other: the backhand starts where the forehand\'s tail ends and goes back along its arc', () => {
  const end = frame();
  const start = frame();
  evalArc(ARC_FOREHAND, SL.swingTime + ARC_TAIL, end);
  evalArc(ARC_BACKHAND, 0, start);
  assert.ok(end.p.distanceTo(start.p) < 1e-9 && Math.abs(end.q.dot(start.q)) > 1 - 1e-9, 'the chain hands over in place');
  // The forehand's knife waits in its finish for as long as a slash would be its backhand.
  assert.ok(Math.abs(SL.swingTime + ARC_TAIL + ARC_WAIT - CHAIN_WINDOW) < 1e-9, 'it waits out the chain window');
  // The same timing either way: the contact as far across the view from the start, the other way.
  const f0 = frame();
  const fc = frame();
  const b0 = frame();
  const bc = frame();
  evalArc(ARC_FOREHAND, 0.05, f0);
  evalArc(ARC_FOREHAND, SL.strikeDelay + 0.065, fc);
  evalArc(ARC_BACKHAND, 0.05, b0);
  evalArc(ARC_BACKHAND, SL.strikeDelay + 0.065, bc);
  const fw = fc.p.x - f0.p.x;
  const bw = bc.p.x - b0.p.x;
  assert.ok(fw < -0.25 && bw > 0.25 && Math.abs(Math.abs(fw) - Math.abs(bw)) < 0.05, `as wide either way (${fw.toFixed(3)}, ${bw.toFixed(3)})`);
});

test('right click is an overhand stab: the knife rises up the right of the view and hangs, then the point comes down onto the target', () => {
  const f = frame();
  evalArc(ARC_STAB, 0, f);
  const hold = f.p.clone();
  evalArc(ARC_STAB, 0.19, f);
  assert.ok(f.p.y - hold.y > 0.2 && f.p.x > 0.15, 'the wind-up lifts the knife up the right of the view');
  const blade = new THREE.Vector3(0, 0, -1);
  evalArc(ARC_STAB, ST.strikeDelay, f);
  const down = blade.clone().applyQuaternion(f.q);
  assert.ok(down.y < -0.15 && down.z < -0.8, 'at the strike the point goes down and into the view');
  const [x, y] = ndc(tipOf(f));
  assert.ok(Math.hypot(x, y) < 0.15, `on the crosshair (${x.toFixed(2)}, ${y.toFixed(2)})`);
});

test('every New pose (each attack, its tail, the way home) keeps the knife in the frame and off the eye, the wrist nearly straight, the elbow on the right and the forearm away from the eye', () => {
  const knife = frame();
  const hand = frame();
  const pt = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const tuned = new THREE.Vector3().fromArray(KNIFE_TUNE.elbows[0]);
  const base = { ...createSample(), valid: true, knife: true, meleeKind: MELEE_KIND.SLASH, meleeT: -1, finT: -1 };
  const poses = [];
  for (const kind of [MELEE_KIND.QUICK, MELEE_KIND.SLASH, MELEE_KIND.STAB]) {
    for (const side of kind === MELEE_KIND.STAB ? [0] : [0, 1]) {
      for (let t = 0; t <= meleeParams(kind).swingTime; t += 0.004) poses.push([`kind ${kind} side ${side} at ${t.toFixed(3)} s`, { ...base, act: ACT.MELEE, meleeKind: kind, meleeT: t, side }]);
    }
  }
  for (const [kind, side] of [[MELEE_KIND.SLASH, 0], [MELEE_KIND.SLASH, 1], [MELEE_KIND.STAB, 0]]) {
    for (let r = 0; r <= 0.8; r += 0.01) poses.push([`the tail of kind ${kind} side ${side} at ${r.toFixed(2)} s`, { ...base, act: ACT.IDLE, arcRestT: r, arcRestKind: kind, arcRestSide: side }]);
  }
  for (const [what, S] of poses) {
    knifePose(S, knife, hand);
    const tip = tipOf(knife);
    for (const [name, p] of [['grip', knife.p], ['point', tip]]) {
      const [x, y] = ndc(p);
      assert.ok(Math.abs(x) <= 1 && Math.abs(y) <= 1, `${what}: the ${name} leaves the frame (${x.toFixed(2)}, ${y.toFixed(2)})`);
    }
    for (const local of [KNIFE_TIP, [0, 0, -0.06], [0, 0, 0.066], [0, -0.015, -0.15]]) {
      pt.fromArray(local).applyQuaternion(knife.q).add(knife.p);
      assert.ok(-pt.z > 0.12, `${what}: within 12 cm of the eye`);
    }
    // The same limits as the Old knife's (viewmodel-choreo): the forearm leaves the wrist nearly
    // straight, heads for the shoulder's side, and the elbow never crosses far over to the left.
    axis.set(0, 0, 1).applyQuaternion(hand.q);
    knifeElbow(hand, elbow);
    pt.copy(elbow).sub(hand.p).normalize();
    assert.ok(Math.acos(Math.max(-1, Math.min(1, axis.dot(pt)))) < 0.75, `${what}: the wrist bends past 43 degrees`);
    assert.ok(pt.dot(tuned.clone().sub(hand.p).normalize()) > 0, `${what}: the forearm heads for the shoulder side`);
    assert.ok(elbow.x > -0.08, `${what}: the elbow crosses to the left (${elbow.x.toFixed(3)})`);
    // The forearm (wrist to elbow) never swings at the eye: 30 cm at the nearest (the Old knife's: 33.5).
    const seg = elbow.clone().sub(hand.p);
    const u = Math.max(0, Math.min(1, -hand.p.dot(seg) / seg.lengthSq()));
    const near = hand.p.clone().addScaledVector(seg, u).length();
    assert.ok(near >= 0.3, `${what}: the forearm comes within ${(near * 100).toFixed(1)} cm of the eye`);
  }
});

test('every New attack stays in the frame and never comes within 12 cm of the eye', () => {
  const f = frame();
  for (const [track, kind] of [[ARC_FOREHAND, MELEE_KIND.SLASH], [ARC_BACKHAND, MELEE_KIND.SLASH], [ARC_STAB, MELEE_KIND.STAB]]) {
    for (let t = 0; t <= track.end; t += 0.005) {
      evalArc(track, t, f);
      const tip = tipOf(f);
      assert.ok(-tip.z > 0.12 && -f.p.z > 0.12, `kind ${kind} at ${t.toFixed(3)}: near the eye`);
      const [x, y] = ndc(tip);
      assert.ok(Math.abs(x) < 1 && Math.abs(y) < 1, `kind ${kind} at ${t.toFixed(3)} s: the point leaves the frame (${x.toFixed(2)}, ${y.toFixed(2)})`);
    }
  }
  // V with the knife in the hands is the slash on V's clock: contact on contact.
  assert.ok(Math.abs(arcTrackTime(MELEE_KIND.QUICK, meleeParams(MELEE_KIND.QUICK).strikeDelay) - SL.strikeDelay) < 1e-9);
});

test('held left click is one chain: the knife never goes back to the hold between a forehand and its backhand', { skip }, () => {
  const tr = traces[KNIFE_NEW].get('left click held 3 s (the chain)');
  const hold = frame();
  evalArc(ARC_FOREHAND, 0, hold);
  let starts = 0;
  for (let i = 1; i < tr.frames.length; i++) {
    const a = tr.frames[i - 1];
    const b = tr.frames[i];
    if (b.act === 5 && b.side === 1 && !(a.act === 5 && a.side === 1)) {
      starts++;
      const g = new THREE.Vector3(...b.grip);
      assert.ok(g.distanceTo(hold.p) > 0.2, `backhand ${starts} starts ${g.distanceTo(hold.p).toFixed(2)} m from the hold`);
    }
  }
  assert.equal(starts, 3, 'three seconds held: three forehands, three backhands');
  const swings = tr.events.filter((e) => e.type === 'start').map((e) => e.t);
  const gaps = swings.slice(1).map((t, i) => Math.round((t - swings[i]) * 1000));
  assert.deepEqual([...new Set(gaps)], [500], 'a steady rhythm: one every 0.5 s');
});

// ------------------------------------------------------------ the fallback ---
// The New knife is a chunk fetched after boot; a match load waits for it (app.js KNIFE_WAIT_MAX_MS),
// and a match it has not come in for draws the Old knife (its own chunk, fetched alongside), never a
// still hold, until the New one comes: then the New one takes over on a swing's first frame or with
// both knives in the hold, never half way through a swing, blended without a step.

test('a match whose New knife never comes draws the Old knife\'s swings, frame for frame, never a still hold', { skip }, () => {
  for (const [script, seconds, enemy] of [['knife_hold3', 1.6, false], ['knife_stab', 1.2, true], ['knife_slashkill', 1.0, true]]) {
    const old = traceKnife({ script, seconds, enemy, hz: 240, style: KNIFE_OLD });
    const none = traceKnife({ script, seconds, enemy, hz: 240, newAt: Infinity });
    let d = 0;
    none.frames.forEach((f, i) => {
      const o = old.frames[i];
      assert.equal(f.old, true, `${script}: the Old knife at ${f.t.toFixed(3)} s`);
      if (f.tip && o.tip) for (let a = 0; a < 3; a++) d = Math.max(d, Math.abs(f.tip[a] - o.tip[a]), Math.abs(f.grip[a] - o.grip[a]));
    });
    assert.ok(d < 1e-9, `${script}: the Old knife's own motion (${d})`);
    assert.ok(knifeMetrics(none).tip.vmax > 5, `${script}: it swings`);
  }
  assert.ok(newKnife(), 'the trace puts the New knife back');
});

test('the New knife coming late takes over on a swing\'s first frame or at the hold, never half way through a swing, without a step', { skip }, () => {
  for (const [script, seconds, newAt, enemy] of [['knife_hold3', 1.6, 0.15, false], ['knife_hold3', 1.6, 0.55, false], ['knife_slash', 2.0, 0.2, true], ['knife_stab', 1.4, 0.3, true], ['knife_idle', 0.6, 0.2, false]]) {
    const tr = traceKnife({ script, seconds, enemy, hz: HZ, newAt });
    let inside = 0;
    let swingOld = null;
    for (const f of tr.frames) {
      if (f.act === 5) {
        if (swingOld === null) swingOld = f.old;
        else if (f.old !== swingOld) inside++;
      } else swingOld = null;
    }
    assert.equal(inside, 0, `${script}, in at ${newAt} s: no swing changes knife half way`);
    const first = tr.frames.find((f) => f.t >= newAt && !f.old);
    assert.ok(first, `${script}, in at ${newAt} s: the New knife takes over`);
    assert.ok(first.act !== 5 || first.meleeT < 0.02, `${script}: at a swing's start or idle (${first.act}, ${first.meleeT.toFixed(3)})`);
    const m = knifeMetrics(tr, first.t - 0.05, seconds);
    assert.ok(m.tip.dv <= DV_MAX && m.tip.jmax <= JERK_MAX, `${script}, in at ${newAt} s: the hand-over steps (dv ${m.tip.dv.toFixed(2)}, jerk ${Math.round(m.tip.jmax)})`);
    assert.ok(tr.frames.at(-1).old === false, 'and stays New');
  }
});

// ------------------------------------------------------------ slash styles ---
// Training's three slash styles (game/knifeStyles.js; K cycles A Diagonal, B Reverse, C Flat and Old;
// every online match keeps New). Each slash is a weighted blow like the right click's stab: a cock
// (the wrist loads) and a hang, a fast drive through the contact on the strike, a short stop, a quick
// recovery. They are held to the New knife's bounds (above), traced after a lead-in so that the grip
// has settled (B turns the knife in the fist when it comes on: a flip in the fingers, bounded below).
// B's blade hangs down from the fist, so its point travels in depth more than a forward grip's: it is
// held to 3:1 across the view against along it (A and C to 5:1), and its point may dip just under the
// bottom of the frame (its grip may not).
const STYLES = ['A', 'B', 'C'];
const LEAD = 0.4;
const STYLE_CASES = [
  ['one slash, a hit', 'knife_slash', 1.0, true],
  ['left click held 3 s', 'knife_hold3', 3.2, false],
  ['left click held, every slash a hit', 'knife_hold', 2.0, true],
  ['a slash that kills', 'knife_slashkill', 1.0, true],
  ['V with the knife in the hands', 'knife_quick', 1.0, true],
  ['a second slash in the chain window', 'knife_late', 1.6, false],
];
const styleTraces = new Map();
const styleTrace = (style, script, seconds, enemy, extra = {}) => {
  const key = JSON.stringify([style, script, seconds, enemy, extra]);
  if (!styleTraces.has(key)) styleTraces.set(key, traceKnife({ script, seconds: seconds + LEAD, enemy, hz: HZ, style, lead: LEAD, ...extra }));
  return styleTraces.get(key);
};

test('every slash style: no sudden push (jerk, velocity jumps), no jab at the lens, the forearm off the eye, no camera pitch', { skip }, () => {
  for (const style of STYLES) {
    const runs = STYLE_CASES.map(([name, script, seconds, enemy]) => [name, styleTrace(style, script, seconds, enemy)]);
    // A slash begun at any moment of a forehand's rest: its tail, its wait, its way home.
    for (const at of [0.62, 0.7, 0.78, 0.84, 0.9, 0.96, 1.02]) runs.push([`a slash begun ${at} s after a forehand`, styleTrace(style, 'knife_homeslash', 1.75, false, { pressAt: at })]);
    for (const [name, tr] of runs) {
      const m = knifeMetrics(tr, LEAD - 0.05);
      assert.ok(m.tip.jmax <= JERK_MAX, `${style}, ${name}: jerk ${Math.round(m.tip.jmax)} at ${m.tip.jAt.toFixed(3)}`);
      assert.ok(m.tip.dv <= DV_MAX && m.grip.dv <= DV_MAX, `${style}, ${name}: the velocity jumps ${m.tip.dv.toFixed(2)} m/s`);
      assert.ok(m.tip.toward <= LENS_MAX, `${style}, ${name}: ${m.tip.toward.toFixed(2)} m/s at the lens at ${m.tip.towardAt.toFixed(3)}`);
      assert.ok(m.forearmMin >= 0.3, `${style}, ${name}: the forearm ${(m.forearmMin * 100).toFixed(1)} cm from the eye`);
      assert.equal(m.camera.maxPitchDeg, 0, `${style}, ${name}: no pitch`);
      assert.ok(m.camera.maxDegPerS <= 15, `${style}, ${name}: the camera turns ${m.camera.maxDegPerS.toFixed(1)} deg/s`);
    }
  }
});

test('every slash style cuts across the view: the grip within 3 cm of one depth, the point across five times its path along (B, its blade hanging: three)', { skip }, () => {
  for (const style of STYLES) {
    for (const [name, script, seconds, enemy] of STYLE_CASES.slice(0, 2)) {
      const tr = styleTrace(style, script, seconds, enemy);
      const m = knifeMetrics(tr, LEAD - 0.05);
      const zs = tr.frames.filter((f) => f.grip && f.t >= LEAD - 0.05).map((f) => f.grip[2]);
      assert.ok(Math.max(...zs) - Math.min(...zs) <= 0.03, `${style}, ${name}: the grip ranges ${(Math.max(...zs) - Math.min(...zs)).toFixed(3)} m in depth`);
      assert.ok(m.tip.across >= (style === 'B' ? 3 : 5) * m.tip.depth, `${style}, ${name}: across ${m.tip.across.toFixed(2)}, along ${m.tip.depth.toFixed(2)}`);
    }
  }
});

/** A swing's weight from its point's speed: the cock, the hang (under a fifth of the peak) before the drive, the drive's rise, its stop. */
function weightOf(tr, t0, t1) {
  const F = tr.frames.filter((f) => f.t >= t0 && f.t <= t1 && f.tip);
  const sp = F.map((f, i) => (i ? Math.hypot(...[0, 1, 2].map((a) => f.tip[a] - F[i - 1].tip[a])) * HZ : 0));
  const peak = Math.max(...sp);
  const ip = sp.indexOf(peak);
  let j = ip;
  while (j > 0 && sp[j] > 0.2 * peak) j--;
  let k = j;
  while (k > 0 && sp[k] <= 0.2 * peak) k--;
  let s = ip;
  while (s < sp.length - 1 && sp[s] > 0.2 * peak) s++;
  // The cock: the fastest the point moves before its hang (from the swing's start).
  const cock = Math.max(0, ...sp.slice(0, k + 1));
  return { peak, cock, hang: (j - k) / HZ, rise: (ip - j) / HZ, stop: (s - ip) / HZ, peakAt: F[ip].t - t0 };
}

test('every slash style is a weighted blow, as the stab is: a hang after the cock, a fast drive peaking on the strike, a short stop (the New slash: no hang, a long stop)', { skip }, () => {
  for (const style of STYLES) {
    const tr = styleTrace(style, 'knife_holdair', 0.7, false);
    const start = tr.events.find((e) => e.type === 'start').t;
    const w = weightOf(tr, start, start + 0.5);
    assert.ok(w.hang >= 0.015, `${style}: a hang of ${(w.hang * 1000).toFixed(0)} ms before the drive`);
    assert.ok(w.rise <= 0.035 && w.stop <= 0.06, `${style}: the drive rises in ${(w.rise * 1000).toFixed(0)} ms, stops in ${(w.stop * 1000).toFixed(0)} ms`);
    assert.ok(Math.abs(w.peakAt - SL.strikeDelay) < 0.012, `${style}: fastest on the strike (${w.peakAt.toFixed(3)} s)`);
    assert.ok(w.peak >= 7, `${style}: ${w.peak.toFixed(1)} m/s`);
  }
  const nw = traceKnife({ script: 'knife_holdair', seconds: 0.7, hz: HZ, style: KNIFE_NEW });
  const s0 = nw.events.find((e) => e.type === 'start').t;
  const n = weightOf(nw, s0, s0 + 0.5);
  assert.ok(n.hang < 0.01 && n.stop > 0.06, `New: no hang (${(n.hang * 1000).toFixed(0)} ms), a long stop (${(n.stop * 1000).toFixed(0)} ms)`);
});

test('every slash style keeps the knife in the frame and off the eye, the wrist nearly straight and the elbow on the right', () => {
  const knife = frame();
  const hand = frame();
  const elbow = new THREE.Vector3();
  const pt = new THREE.Vector3();
  const tuned = new THREE.Vector3().fromArray(KNIFE_TUNE.elbows[0]);
  for (const style of STYLES) {
    const turn = styleTracks(style).turn;
    const base = { ...createSample(), valid: true, knife: true, meleeKind: MELEE_KIND.SLASH, meleeT: -1, finT: -1, slashStyle: style, gripTurn: turn };
    const poses = [];
    for (const kind of [MELEE_KIND.QUICK, MELEE_KIND.SLASH]) for (const side of [0, 1]) for (let t = 0; t <= meleeParams(kind).swingTime; t += 0.005) poses.push([`kind ${kind} side ${side} at ${t.toFixed(3)}`, { ...base, act: ACT.MELEE, meleeKind: kind, meleeT: t, side }]);
    for (const side of [0, 1]) for (let r = 0; r <= 0.8; r += 0.01) poses.push([`the rest of side ${side} at ${r.toFixed(2)}`, { ...base, act: ACT.IDLE, arcRestT: r, arcRestKind: MELEE_KIND.SLASH, arcRestSide: side }]);
    poses.push(['the hold', { ...base, act: ACT.IDLE }]);
    if (turn) {
      // The reverse grip's right click: the knife coming round into the stab, and back after it.
      const turn0 = turn < -Math.PI ? turn + 2 * Math.PI : turn;
      for (let t = 0; t <= STAB_FLIP; t += 0.005) {
        const S = { ...base, act: ACT.MELEE, meleeKind: MELEE_KIND.STAB, meleeT: t, side: 0 };
        S.gripTurn = stabGripTurn(S, true, false, turn0);
        poses.push([`the stab coming round at ${t.toFixed(3)}`, S]);
      }
      for (let r = STAB_TAIL; r <= STAB_TAIL + ARC_HOME; r += 0.01) {
        const S = { ...base, act: ACT.IDLE, meleeKind: MELEE_KIND.STAB, arcRestT: r, arcRestKind: MELEE_KIND.STAB, arcRestSide: 0 };
        S.gripTurn = stabGripTurn(S, false, true, 0);
        poses.push([`the way back from the stab at ${r.toFixed(2)}`, S]);
      }
    }
    for (const [what, S] of poses) {
      knifePose(S, knife, hand);
      const tip = tipOf(knife);
      const [gx, gy] = ndc(knife.p);
      const [x, y] = ndc(tip);
      assert.ok(Math.abs(gx) <= 1 && Math.abs(gy) <= 1, `${style}, ${what}: the grip leaves the frame`);
      assert.ok(Math.abs(x) <= 1 && y <= 1 && y >= (style === 'B' ? -1.1 : -1), `${style}, ${what}: the point leaves the frame (${x.toFixed(2)}, ${y.toFixed(2)})`);
      for (const local of [KNIFE_TIP, [0, 0, -0.06], [0, 0, 0.066]]) {
        pt.fromArray(local).applyQuaternion(knife.q).add(knife.p);
        assert.ok(-pt.z > 0.12, `${style}, ${what}: within 12 cm of the eye`);
      }
      knifeElbow(hand, elbow);
      const dir = elbow.clone().sub(hand.p).normalize();
      assert.ok(Math.acos(Math.max(-1, Math.min(1, new THREE.Vector3(0, 0, 1).applyQuaternion(hand.q).dot(dir)))) < 0.76, `${style}, ${what}: the wrist bends past 43 degrees`);
      assert.ok(dir.dot(tuned.clone().sub(hand.p).normalize()) > 0 && elbow.x > -0.08, `${style}, ${what}: the forearm crosses (${elbow.x.toFixed(3)})`);
    }
  }
});

test('the right click in B is the overhand stab of the knife, held to the same bounds: the knife comes round from the reverse grip by the hang (its point swinging forward, away from the eye), then every frame is the New one', { skip }, () => {
  const nw = styleTrace(KNIFE_NEW, 'knife_stab', 1.4, true);
  const b = styleTrace('B', 'knife_stab', 1.4, true);
  let d = 0;
  let n = 0;
  b.frames.forEach((f, i) => {
    const o = nw.frames[i];
    if (!f.tip || !o.tip || f.act !== 5 || f.meleeT < STAB_FLIP || f.meleeT > ST.swingTime) return;
    n++;
    for (let a = 0; a < 3; a++) d = Math.max(d, Math.abs(f.tip[a] - o.tip[a]), Math.abs(f.grip[a] - o.grip[a]));
    assert.equal(f.turn, 0, 'in the forward grip from the hang');
  });
  assert.ok(n > 400 && d < 1e-9, `from the hang on, the stab of the knife (${d}, ${n} frames)`);
  const m = knifeMetrics(b, LEAD - 0.05);
  assert.ok(m.tip.jmax <= JERK_MAX, `jerk ${Math.round(m.tip.jmax)}`);
  assert.ok(m.tip.dv <= DV_MAX && m.grip.dv <= DV_MAX, `the velocity jumps ${m.tip.dv.toFixed(2)} m/s`);
  assert.ok(m.tip.toward <= LENS_MAX, `${m.tip.toward.toFixed(2)} m/s at the lens at ${m.tip.towardAt.toFixed(3)}`);
  assert.ok(m.forearmMin >= 0.3, 'the forearm off the eye');
  assert.ok(Math.abs(styleTracks('B').turn) > 2.4, 'B turns the knife round in the fist (a reverse grip)');
  assert.equal(styleTracks('A').turn, 0);
  assert.equal(styleTracks('C').turn, 0);
});

test('a style put on by K takes over on the first frame of a swing, never half way through a swing or its tail, without a step', { skip }, () => {
  for (const [from, to, at] of [['A', 'C', 0.75], ['C', 'B', 0.75], ['B', 'A', 1.05], ['A', KNIFE_OLD, 0.75], [KNIFE_OLD, 'A', 0.75]]) {
    const tr = traceKnife({ script: 'knife_hold3', seconds: 1.8 + LEAD, hz: HZ, style: from, lead: LEAD, styleAt: [[at + LEAD, to]] });
    const label = (f) => (f.old ? KNIFE_OLD : f.style);
    let changes = 0;
    for (let i = 1; i < tr.frames.length; i++) {
      const a = tr.frames[i - 1];
      const f = tr.frames[i];
      if (f.t < LEAD || label(a) === label(f)) continue;
      changes++;
      const swingStart = f.act === 5 && a.act !== 5 && f.meleeT < 0.02;
      assert.ok(swingStart, `${from} -> ${to}: changed at ${f.t.toFixed(3)} s (act ${f.act}, swing ${f.meleeT.toFixed(3)})`);
    }
    assert.equal(changes, 1, `${from} -> ${to}: one change`);
    assert.equal(label(tr.frames.at(-1)), to);
    if (from !== KNIFE_OLD && to !== KNIFE_OLD) {
      const m = knifeMetrics(tr, LEAD - 0.05);
      // A flip in the fingers is no blow: the jerk is held only where no style turns its grip.
      assert.ok(m.tip.dv <= DV_MAX && (from === 'B' || to === 'B' || m.tip.jmax <= JERK_MAX), `${from} -> ${to}: dv ${m.tip.dv.toFixed(2)}, jerk ${Math.round(m.tip.jmax)}`);
    }
  }
});

test('A and C keep the knife\'s right click: their stab is the New one frame for frame, its way home too', { skip }, () => {
  const nw = styleTrace(KNIFE_NEW, 'knife_stab', 1.4, true);
  for (const style of ['A', 'C']) {
    const tr = styleTrace(style, 'knife_stab', 1.4, true);
    let d = 0;
    tr.frames.forEach((f, i) => {
      const o = nw.frames[i];
      if (f.t >= LEAD - 0.05 && f.tip && o.tip) for (let a = 0; a < 3; a++) d = Math.max(d, Math.abs(f.tip[a] - o.tip[a]), Math.abs(f.grip[a] - o.grip[a]));
    });
    assert.ok(d < 1e-9, `${style}: the stab of the knife (${d})`);
  }
});

test('every slash style: a stab begun while the knife goes home after a forehand keeps the bounds', { skip }, () => {
  for (const style of STYLES) {
    for (const at of [0.62, 0.78, 0.9, 1.02]) {
      const tr = styleTrace(style, 'knife_homestab', 2.0, false, { pressAt: at });
      const m = knifeMetrics(tr, LEAD - 0.05);
      const name = `${style}, a stab begun ${at} s after a forehand`;
      assert.ok(m.tip.jmax <= JERK_MAX, `${name}: jerk ${Math.round(m.tip.jmax)} at ${m.tip.jAt.toFixed(3)}`);
      assert.ok(m.tip.dv <= DV_MAX && m.grip.dv <= DV_MAX, `${name}: the velocity jumps ${m.tip.dv.toFixed(2)} m/s`);
      assert.ok(m.forearmMin >= 0.3, `${name}: the forearm ${(m.forearmMin * 100).toFixed(1)} cm from the eye`);
      assert.ok(m.tip.toward <= LENS_MAX, `${name}: ${m.tip.toward.toFixed(2)} m/s at the lens at ${m.tip.towardAt.toFixed(3)}`);
    }
  }
});

test('every slash style meets the target with the edge leading the way the blade goes, the forehand to the left and the backhand to the right', () => {
  const a = frame();
  const b = frame();
  const hand = frame();
  const mid = (k) => tipOf(k).add(k.p).multiplyScalar(0.5);
  for (const style of STYLES) {
    const base = { ...createSample(), valid: true, knife: true, act: ACT.MELEE, meleeKind: MELEE_KIND.SLASH, finT: -1, slashStyle: style, gripTurn: styleTracks(style).turn };
    for (const [side, dir] of [[0, -1], [1, 1]]) {
      knifePose({ ...base, side, meleeT: SL.strikeDelay }, a, hand);
      knifePose({ ...base, side, meleeT: SL.strikeDelay + 0.002 }, b, hand);
      const v = mid(b).sub(mid(a));
      assert.equal(Math.sign(v.x), dir, `${style}, side ${side}: the way it cuts`);
      // The edge is the knife's own -Y (the real knife: knifePose turns it in the fist).
      const edge = new THREE.Vector3(0, -1, 0).applyQuaternion(a.q);
      assert.ok(edge.dot(v.normalize()) > 0.5, `${style}, side ${side}: the edge leads (${edge.dot(v).toFixed(2)})`);
      const [x] = ndc(tipOf(a));
      assert.ok(Math.abs(x) < 0.35, `${style}, side ${side}: the point near the middle at the strike (${x.toFixed(2)})`);
    }
  }
});

test('every slash style: each swing of a held chain has its own cock and hang before its drive (no constant-speed loop)', { skip }, () => {
  for (const style of STYLES) {
    const tr = styleTrace(style, 'knife_hold3', 3.2, false);
    const starts = tr.events.filter((e) => e.type === 'start' && e.t >= LEAD).map((e) => e.t);
    assert.ok(starts.length >= 5, `${style}: a chain of ${starts.length}`);
    for (const [i, t0] of starts.slice(0, 4).entries()) {
      const w = weightOf(tr, t0, t0 + 0.45);
      assert.ok(w.cock >= 1, `${style}, swing ${i + 1}: the cock moves the point at ${w.cock.toFixed(2)} m/s at most`);
      assert.ok(w.hang >= 0.015, `${style}, swing ${i + 1}: a hang of ${(w.hang * 1000).toFixed(0)} ms`);
      assert.ok(w.rise <= 0.035 && w.stop <= 0.06, `${style}, swing ${i + 1}: rises in ${(w.rise * 1000).toFixed(0)} ms, stops in ${(w.stop * 1000).toFixed(0)} ms`);
      assert.ok(Math.abs(w.peakAt - SL.strikeDelay) < 0.012, `${style}, swing ${i + 1}: fastest on the strike (${w.peakAt.toFixed(3)} s)`);
    }
  }
});
