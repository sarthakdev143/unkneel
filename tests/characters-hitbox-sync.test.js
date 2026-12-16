// hitbox-sync (CONTRACT 9.9, 5.5): the drawn head of a remote soldier stays on the server's head hit sphere
// through every stance change, as a client really sees it: the sim at 60 Hz moves crouchT linearly over
// CROUCH_TIME (movement.js), a snapshot every SNAPSHOT_EVERY ticks carries the flags, the client draws
// INTERP_DELAY behind at its own frame rate with the flags of the older snapshot of the pair (interp.js), and
// the server's lag compensation rewinds the sphere to that same moment (history.js: crouchT per tick,
// interpolated). Before this the drawn head trailed the sphere by up to 25 cm for half a second after a crouch
// or a down, and 52 of 792 shots at the visible head scored a body hit or a miss. The correction must not put a
// knee through the floor, lift a foot off it, pop a bone or a hip harder than main, or touch a slide or a
// crouch-walk: those keep main's pose (their head off the sphere is a known mismatch, CONTRACT 9.9). A down
// from a run takes the wire's PFLAG.CROUCH_DOWN (sim `crouchDown`: crouch pressed with no move button held,
// at speed) so its drawn head takes the sphere's offset at once, held to the measured floor's bound (BOUND_DOWN).
// Pure three.js maths, plus one stepPlayer check of the discriminator's rule.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PFLAG, MOVE, TEAM, ZONE, SNAPSHOT_EVERY, DT as TICK, BUTTON } from '../shared/constants.js';
import { headHeight } from '../shared/pose.js';
import { rayVsPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { createSoldier } from '../client/src/models/character/soldier.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { B, FOOT, BONE_COUNT } from '../client/src/models/character/rig.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { stepPlayer, createSimOut, resetSimOut, createInputCmd } from '../shared/sim/playerSim.js';
import { createPlayerState, resetForSpawn, playerFlags } from '../shared/playerState.js';

const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const C = PFLAG.CROUCHED;
const DOWN = PFLAG.CROUCHED; // the kneel is gone (protocol 31): going down is crouching
const SLIDE = PFLAG.SLIDING | PFLAG.CROUCHED;
const DELAY = 0.1;
const FPS = [30, 60, 144];
const CW = MOVE.CROUCH_SPEED;
const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
/** The bound: the drawn head's centre (the `head` anchor) within this of the hit sphere's centre. */
const BOUND = 0.08;
/**
 * Down from a run (9.9): the wire's PFLAG.CROUCH_DOWN opens the crouch-walk gate at once, but the back
 * foot is left up to 48 cm behind by the run, its leg at full stretch, and the head offset can only sit
 * on the pelvis (never past the standing hips): the floor is what that leg's reach leaves, 10.1 to 11.4 cm
 * (2026-12-16: 10.1/11.1/10.8 from 2.4 m/s and 11.4/10.0/10.7 from 4.6 m/s at 30/60/144 fps; oracle with
 * the gate forced from the first crouched frame 8.7-11.1 and 6.2-11.4). 12 cm = that floor + margin.
 */
const BOUND_DOWN = 0.12;
/** No knee joint lower than this (main's lowest in a kneel is 2.2 cm). */
const KNEE_FLOOR = 0.02;
/** Heel and ball of a planted foot: no deeper than this. The kneel's curled-under back toes sink 5.1 cm on main: TOE_FLOOR. */
const SOLE_FLOOR = -0.015;
const TOE_FLOOR = -0.06;
/** A slide's pose eases out over ~50 ms once the drawn flag drops, 1 to 2 ticks and up to a frame after the sim's: not held to the bound. */
const SLIDE_EXIT = 0.1;
const SOLE = [new THREE.Vector3(0, -FOOT.ankle, FOOT.heel), new THREE.Vector3(0, -FOOT.ankle, -FOOT.ball)];
const TOE = new THREE.Vector3(0, -FOOT.ankle, -FOOT.toe);
const STANCE = PFLAG.CROUCHED | PFLAG.SLIDING;

/**
 * Scenarios: { name, phases: [[seconds, flags, speed m/s (-1: a slide's decaying speed), direction deg (0 ahead,
 * 90 right)]...], bound }. The velocity goes toward each phase's at ACCEL_GROUND, as the sim's does; speed 0 is
 * no move button held. bound null: a crouch-walk, held to main's pose instead (its lean keeps the head off the
 * sphere on main too). The knees and feet are held on every scenario.
 */
const SCENARIOS = [
  { name: 'crouch, stand, down, rise (still)', phases: [[1.0, 0, 0], [0.8, C, 0], [0.8, 0, 0], [1.0, DOWN, 0], [0.8, 0, 0]], bound: BOUND },
  { name: 'down from a 2.4 run', phases: [[1.0, 0, 2.4], [1.2, DOWN, 0], [0.8, 0, 0]], bound: BOUND_DOWN },
  { name: 'down from a 4.6 run', phases: [[1.0, 0, MOVE.WALK_SPEED], [1.2, DOWN, 0]], bound: BOUND_DOWN },
  { name: 'slide into a crouch', phases: [[0.8, PFLAG.SPRINTING, MOVE.SPRINT_SPEED], [MOVE.SLIDE_TIME, SLIDE, -1], [1.0, C, 0]], bound: BOUND },
];
for (const deg of [0, 45, 90, 135, 180, 225, 270, 315]) {
  for (const sp of [1.0, CW]) SCENARIOS.push({ name: `crouch-walk ${sp} at ${deg} deg, stop`, phases: [[0.4, 0, 0], [0.6, C, 0], [1.2, C, sp, deg], [1.0, C, 0]], bound: null });
}
/**
 * The seams where gait-2 and the mocap trials popped (round 3's rule): the worst per-frame bone turn at most
 * max(main's, 15 degrees) + 1, the worst hip jump at most main's + 0.5 cm, both from `from` s (the seam, not its
 * lead-in).
 */
const SEAMS = [
  { name: 'crouched A/D stutter', from: 0.9, phases: [[0.4, 0, 0], [0.5, C, 0], ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0.22, C, CW, i % 2 ? 270 : 90]), [0.8, C, 0]] },
  { name: 'crouch spam, still', from: 0.4, phases: [[0.4, 0, 0], ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => [0.14, i % 2 ? 0 : C, 0]), [0.8, C, 0]] },
  { name: 'crouch spam, moving', from: 0.6, phases: [[0.6, 0, MOVE.WALK_SPEED], ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0.18, i % 2 ? 0 : C, i % 2 ? MOVE.WALK_SPEED : CW]), [0.6, C, CW]] },
  { name: 'run into a crouch-walk', from: 1.0, phases: [[1.0, 0, MOVE.WALK_SPEED], [1.2, C, CW]] },
  { name: 'crouch-walk, stop', from: 2.0, phases: [[0.4, 0, 0], [0.4, C, 0], [1.2, C, CW], [1.4, C, 0]] },
  { name: 'crouch, stand, down, rise (still)', from: 1.0, phases: SCENARIOS[0].phases },
  { name: 'down from a 2.4 run', from: 1.0, phases: SCENARIOS[1].phases },
];
/** Main's worst per-frame bone turn (degrees) and hip jump (cm) at 60 fps in each seam from its `from`, measured on main (12a1f49). */
const MAIN_POPS = {
  'crouched A/D stutter': [24.1, 1.72],
  'crouch spam, still': [9.0, 6.16],
  'crouch spam, moving': [18.7, 6.79],
  'run into a crouch-walk': [15.3, 5.33],
  'crouch-walk, stop': [8.3, 1.74],
  'crouch, stand, down, rise (still)': [28.2, 8.5],
  'down from a 2.4 run': [28.2, 7.95],
};

/** Seconds since the stance flags last changed in the sim at view time, the flags before that and the sim's flags now. */
function lastChange(ticks, tv) {
  const fi = Math.min(ticks.length - 1, Math.floor(tv / TICK));
  let k = fi;
  while (k > 0 && (ticks[k - 1].flags & STANCE) === (ticks[fi].flags & STANCE)) k--;
  return { since: tv - k * TICK, before: k > 0 ? ticks[k - 1].flags : ticks[0].flags, sim: ticks[fi].flags };
}

/** The sim's ticks for a scenario: flags, crouchT, position and velocity (toward each phase's at ACCEL_GROUND). */
function simulate(phases, parity) {
  const ticks = [];
  let crouchT = 0;
  /** movement.js's crouchDown latch: set on a crouch flip from a run, cleared when crouchT reaches 0. */
  let crouchDown = false;
  let x = 0;
  let z = 0;
  let vx = 0;
  let vz = 0;
  phases.forEach(([secs, flags, speed, deg = 0], p) => {
    const n = Math.round(secs / TICK) + (p === 0 ? parity : 0);
    const a = (deg * Math.PI) / 180;
    for (let k = 0; k < n; k++) {
      const wasCrouched = (ticks.length > 0 ? ticks[ticks.length - 1].flags : BASE) & PFLAG.CROUCHED;
      const speedBefore = Math.sqrt(vx * vx + vz * vz); // the sim's stance section reads last tick's velocity
      if (speed < 0) {
        vx = 0;
        vz = -(MOVE.SLIDE_SPEED + (MOVE.SLIDE_END_SPEED - MOVE.SLIDE_SPEED) * (k / n));
      } else {
        const tx = Math.sin(a) * speed;
        const tz = -Math.cos(a) * speed;
        const dx = tx - vx;
        const dz = tz - vz;
        const d = Math.hypot(dx, dz);
        const step = MOVE.ACCEL_GROUND * TICK;
        if (d <= step) {
          vx = tx;
          vz = tz;
        } else {
          vx += (dx / d) * step;
          vz += (dz / d) * step;
        }
      }
      // movement.js: a crouch begun from a run — no move button held (speed 0 is the released stick),
      // at or over CROUCH_SPEED, not sliding or downed — latches crouchDown while crouchT > 0
      const crouched = (flags & PFLAG.CROUCHED) !== 0;
      if (crouched && !wasCrouched && speed === 0 && (flags & (PFLAG.SLIDING | PFLAG.DOWNED)) === 0 && speedBefore >= MOVE.CROUCH_SPEED) crouchDown = true;
      // movement.js blendCrouch, on the tick
      crouchT = crouched ? Math.min(1, crouchT + TICK / MOVE.CROUCH_TIME) : Math.max(0, crouchT - TICK / MOVE.CROUCH_TIME);
      if (crouchT === 0) crouchDown = false;
      x += vx * TICK;
      z += vz * TICK;
      ticks.push({ flags: BASE | flags | (crouchDown ? PFLAG.CROUCH_DOWN : 0), crouchT, x, z, vx, vz });
    }
  });
  return ticks;
}

/**
 * Run one scenario at `fps`, the stance changes `parity` ticks later against the snapshot ticks. Calls
 * each(frame) with the soldier, the drawn head, the lowest knee joint, heel/ball and toe, the pelvis, the
 * sphere's centre and the server's crouchT at the drawn moment. `direct`: a view without snapshot timing (the
 * preview, the local body) whose "sphere" ramps from the frame its flag flips.
 */
function run(phases, fps, parity, each, direct = false) {
  const ticks = simulate(phases, parity);
  const soldier = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId: 'kr7', lean: 0, flagsAge: 0, flagsNext: BASE };
  const head = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const pelvis = new THREE.Vector3();
  const dt = 1 / fps;
  let ownT = 0;
  const end = (ticks.length - 1) * TICK + DELAY;
  for (let tr = DELAY + dt; tr <= end; tr += dt) {
    const tv = tr - DELAY;
    // flags from the older snapshot of the pair (interp.js: pa.flags, flagsAge, flagsNext); positions, velocity
    // and the server's crouchT interpolate between ticks
    const fi = Math.min(ticks.length - 2, Math.floor(tv / TICK));
    const si = fi - (fi % SNAPSHOT_EVERY);
    const u = Math.min(1, tv / TICK - fi);
    const a = ticks[fi];
    const b = ticks[fi + 1];
    if (direct) {
      view.flags = a.flags;
      view.flagsAge = undefined;
      view.flagsNext = undefined;
      const to = a.flags & PFLAG.CROUCHED ? 1 : 0;
      ownT = to > ownT ? Math.min(to, ownT + dt / MOVE.CROUCH_TIME) : Math.max(to, ownT - dt / MOVE.CROUCH_TIME);
    } else {
      view.flags = ticks[si].flags;
      view.flagsAge = tv - si * TICK;
      view.flagsNext = ticks[Math.min(ticks.length - 1, si + SNAPSHOT_EVERY)].flags;
    }
    view.weaponId = 'kr7';
    view.x = a.x + (b.x - a.x) * u;
    view.z = a.z + (b.z - a.z) * u;
    view.vx = a.vx + (b.vx - a.vx) * u;
    view.vz = a.vz + (b.vz - a.vz) * u;
    const serverCrouchT = direct ? ownT : a.crouchT + (b.crouchT - a.crouchT) * u;
    soldier.animator.setPose(view);
    soldier.animator.update(dt);
    soldier.object.updateMatrixWorld(true);
    soldier.anchors.head.getWorldPosition(head);
    let kneeY = 9;
    for (const bone of [B.SHIN_L, B.SHIN_R]) kneeY = Math.min(kneeY, soldier.bones[bone].getWorldPosition(tmp).y);
    let soleY = 9;
    let toeY = 9;
    for (const bone of [B.FOOT_L, B.FOOT_R]) {
      const m = soldier.bones[bone].matrixWorld;
      for (const p of SOLE) soleY = Math.min(soleY, tmp.copy(p).applyMatrix4(m).y);
      toeY = Math.min(toeY, tmp.copy(TOE).applyMatrix4(m).y);
    }
    soldier.bones[B.PELVIS].getWorldPosition(pelvis);
    const centre = new THREE.Vector3(view.x, view.y + headHeight(serverCrouchT), view.z);
    each({ soldier, tv, head, view, serverCrouchT, centre, flags: view.flags, kneeY, soleY, toeY, pelvisY: pelvis.y, ...lastChange(ticks, tv) });
  }
}

/** Frames the head is held on the sphere: not in a slide (drawn or in the sim) or its first SLIDE_EXIT, and not up and on the move past 0.4 s after standing (the run's own lean). */
function held(f, phases) {
  const standing = (f.flags & PFLAG.CROUCHED) === 0;
  if (((f.flags | f.sim) & PFLAG.SLIDING) !== 0) return false;
  if ((f.before & PFLAG.SLIDING) !== 0 && f.since < SLIDE_EXIT) return false;
  const moving = f.view.vx * f.view.vx + f.view.vz * f.view.vz > 0.01;
  return !(standing && moving && (f.since > 0.4 || f.tv < phases[0][0]));
}

for (const { name, phases, bound } of SCENARIOS) {
  for (const fps of FPS) {
    const what = bound ? `head within ${bound * 100} cm of the sphere, ` : '';
    test(`hitbox-sync: ${name} at ${fps} fps: ${what}no knee under ${KNEE_FLOOR * 100} cm, the feet on the floor`, () => {
      let worst = { d: 0, tv: 0, parity: 0 };
      let knee = { y: 9, tv: 0 };
      let sole = 9;
      let toe = 9;
      for (const parity of [0, 1]) {
        run(phases, fps, parity, (f) => {
          if (bound && held(f, phases)) {
            const d = f.head.distanceTo(f.centre);
            if (d > worst.d) worst = { d, tv: f.tv, parity };
          }
          if (f.kneeY < knee.y) knee = { y: f.kneeY, tv: f.tv };
          if ((f.flags & PFLAG.SLIDING) === 0) {
            sole = Math.min(sole, f.soleY);
            toe = Math.min(toe, f.toeY);
          }
        });
      }
      const wrong = [];
      if (bound && worst.d > bound) wrong.push(`head ${(worst.d * 100).toFixed(1)} cm from the sphere at ${worst.tv.toFixed(3)} s (parity ${worst.parity})`);
      if (knee.y < KNEE_FLOOR) wrong.push(`a knee joint ${(knee.y * 100).toFixed(1)} cm above the floor at ${knee.tv.toFixed(3)} s`);
      if (sole < SOLE_FLOOR) wrong.push(`a heel or ball ${(-sole * 100).toFixed(1)} cm under the floor`);
      if (toe < TOE_FLOOR) wrong.push(`a toe ${(-toe * 100).toFixed(1)} cm under the floor`);
      assert.deepEqual(wrong, []);
    });
  }
}

/** Main's settled crouch-walk head (cm, body frame: ahead, right, above headHeight(1)) at 1.0 and 2.4 m/s per direction (12a1f49). */
const MAIN_WALK = {
  '0 1': [27.3, 1.4, 9.6], '0 2.4': [29.8, 1.2, 8.1],
  '45 1': [25.0, 11.3, 9.6], '45 2.4': [25.9, 13.2, 8.4],
  '90 1': [19.4, 18.6, 9.7], '90 2.4': [17.4, 19.9, 9.7],
  '135 1': [26.0, -5.7, 9.9], '135 2.4': [24.1, -6.0, 10.6],
  '180 1': [26.7, 1.2, 9.9], '180 2.4': [24.0, 1.4, 11.0],
  '225 1': [25.8, 7.7, 9.8], '225 2.4': [23.8, 8.0, 10.5],
  '270 1': [19.8, -17.2, 10.1], '270 2.4': [17.8, -18.6, 10.0],
  '315 1': [25.3, -9.2, 9.8], '315 2.4': [26.2, -11.3, 8.8],
};

test('hitbox-sync: a steady crouch-walk is drawn as on main (head within 1 cm of main\'s, 8 directions, 1.0 and 2.4 m/s)', () => {
  const head = new THREE.Vector3();
  const off = [];
  for (const [key, want] of Object.entries(MAIN_WALK)) {
    const [deg, sp] = key.split(' ').map(Number);
    const soldier = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
    const a = (deg * Math.PI) / 180;
    const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: Math.sin(a) * sp, vy: 0, vz: -Math.cos(a) * sp, flags: BASE | C, weaponId: 'kr7', lean: 0 };
    const sum = [0, 0, 0];
    let n = 0;
    for (let k = 0; k < 150; k++) {
      view.x += view.vx / 60;
      view.z += view.vz / 60;
      soldier.animator.setPose(view);
      soldier.animator.update(1 / 60);
      if (k < 90) continue;
      soldier.object.updateMatrixWorld(true);
      soldier.anchors.head.getWorldPosition(head);
      sum[0] += -(head.z - view.z);
      sum[1] += head.x - view.x;
      sum[2] += head.y - view.y - headHeight(1);
      n++;
    }
    const got = sum.map((s) => (s / n) * 100);
    const d = Math.hypot(got[0] - want[0], got[1] - want[1], got[2] - want[2]);
    if (d > 1) off.push(`${key}: ${got.map((g) => g.toFixed(1)).join('/')} (main ${want.join('/')})`);
  }
  assert.deepEqual(off, []);
});

/** The worst per-frame bone turn (degrees, any bone's rotation in the body) and hip jump (cm, the pelvis in the body) of a run at 60 fps. */
function pops(phases, from) {
  const prevQ = [];
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const prevP = new THREE.Vector3();
  let turn = 0;
  let jump = 0;
  let first = true;
  run(phases, 60, 0, (f) => {
    if (f.tv < from) return;
    const bones = f.soldier.bones;
    // the body faces yaw 0 throughout: world rotations are the body's
    p.setFromMatrixPosition(bones[B.PELVIS].matrixWorld);
    p.x -= f.view.x;
    p.z -= f.view.z;
    for (let i = 0; i < BONE_COUNT; i++) {
      q.setFromRotationMatrix(bones[i].matrixWorld);
      if (!first) {
        const dq = Math.abs(prevQ[i].dot(q));
        const deg = (2 * Math.acos(Math.min(1, dq)) * 180) / Math.PI;
        if (deg > turn) turn = deg;
      }
      (prevQ[i] ??= new THREE.Quaternion()).copy(q);
    }
    if (!first) {
      const j = p.distanceTo(prevP) * 100;
      if (j > jump) jump = j;
    }
    prevP.copy(p);
    first = false;
  });
  return [turn, jump];
}

test('hitbox-sync: no seam pops harder than on main (per-frame bone turn max(main, 15) + 1 degree, hip jump +0.5 cm)', () => {
  const worse = [];
  for (const { name, phases, from } of SEAMS) {
    const [turn, jump] = pops(phases, from);
    if (process.env.HITBOX_POPS) console.log(`POPS ${JSON.stringify(name)}: [${turn.toFixed(1)}, ${jump.toFixed(2)}],`);
    const [mainTurn, mainJump] = MAIN_POPS[name];
    if (turn > Math.max(mainTurn, 15) + 1 || jump > mainJump + 0.5) worse.push(`${name}: ${turn.toFixed(1)} deg, ${jump.toFixed(2)} cm (main ${mainTurn}, ${mainJump})`);
  }
  assert.deepEqual(worse, []);
});

/** Main's hips (cm back of the feet axis, body frame) at their furthest back in the 0.6 s after a 2.4 m/s crouch-walk stops (12a1f49). */
const MAIN_STOP_HIPS = 0;

test("hitbox-sync: a crouch-walk that stops keeps main's hips while its lean eases out (no more than 1 cm further back)", () => {
  const phases = SEAMS[4].phases;
  const p = new THREE.Vector3();
  let back = -9;
  run(phases, 60, 0, (f) => {
    if (f.tv < 2.0 || f.tv > 2.6) return;
    p.setFromMatrixPosition(f.soldier.bones[B.PELVIS].matrixWorld);
    back = Math.max(back, (p.z - f.view.z) * 100);
  });
  if (process.env.HITBOX_POPS) console.log(`STOP HIPS ${back.toFixed(2)}`);
  assert.ok(back <= MAIN_STOP_HIPS + 1, `the hips go ${back.toFixed(1)} cm back (main ${MAIN_STOP_HIPS})`);
});

test('hitbox-sync: a view without snapshot timing (the preview, the local body) ramps from its own flip, no lead: head within 8 cm of that ramp', () => {
  for (const fps of FPS) {
    let worst = { d: 0, tv: 0 };
    run(
      SCENARIOS[0].phases,
      fps,
      0,
      (f) => {
        if (!held(f, SCENARIOS[0].phases)) return;
        const d = f.head.distanceTo(f.centre);
        if (d > worst.d) worst = { d, tv: f.tv };
      },
      true,
    );
    assert.ok(worst.d <= BOUND, `head ${(worst.d * 100).toFixed(1)} cm from the sphere at ${worst.tv.toFixed(3)} s at ${fps} fps`);
  }
});

test('hitbox-sync: a slide keeps its own pose (no correction lifts it off the floor)', () => {
  for (const fps of FPS) {
    let top = 0;
    run(SCENARIOS[3].phases, fps, 0, (f) => {
      // the settled part of the slide (after its first 0.25 s)
      if ((f.flags & PFLAG.SLIDING) !== 0 && f.since > 0.25) top = Math.max(top, f.pelvisY);
    });
    // the slide's own pose has the pelvis at 27.3 cm (as on main)
    assert.ok(top < 0.29, `the pelvis rises to ${(top * 100).toFixed(1)} cm in a slide at ${fps} fps`);
  }
});

test('hitbox-sync: a shot at the visible head scores HEAD on every held frame of every stance change, at 30, 60 and 144 fps', () => {
  const hit = createPlayerHit();
  const misses = [];
  let shots = 0;
  let exit = 0;
  for (const { name, phases, bound } of SCENARIOS) {
    if (!bound) continue; // a crouch-walk keeps main's pose (a known mismatch, its lean)
    for (const fps of FPS) {
      for (const parity of [0, 1]) {
        run(phases, fps, parity, (f) => {
          const inExit = (f.flags & PFLAG.SLIDING) === 0 && (f.before & PFLAG.SLIDING) !== 0 && f.since < SLIDE_EXIT;
          if (!held(f, phases) && !inExit) return;
          const { head, view, serverCrouchT } = f;
          // shooters 12 m away in front, to the side and diagonally, at eye height, aiming at the drawn head's centre
          for (const [sx, sz] of [[0, -12], [12, 0], [-8.5, -8.5]]) {
            const ox = view.x + sx;
            const oy = MOVE.EYE_STAND;
            const oz = view.z + sz;
            let dx = head.x - ox;
            let dy = head.y - oy;
            let dz = head.z - oz;
            const len = Math.hypot(dx, dy, dz);
            dx /= len;
            dy /= len;
            dz /= len;
            const scored = rayVsPlayer(ox, oy, oz, dx, dy, dz, 100, view.x, view.y, view.z, serverCrouchT, hit) && hit.zone === ZONE.HEAD;
            if (inExit) exit += scored ? 0 : 1;
            else {
              shots++;
              if (!scored) misses.push(`${name} ${fps}fps ${f.tv.toFixed(3)}s`);
            }
          }
        });
      }
    }
  }
  assert.equal(misses.length, 0, `${misses.length}/${shots} shots at the drawn head did not score HEAD: ${misses.slice(0, 8).join(', ')}`);
  // the slide's own ease-out (its first SLIDE_EXIT): 12 miss here, 28 on main
  assert.ok(exit <= 24, `${exit} shots missed in the frames a slide eases out`);
});

test('hitbox-sync: CROUCH_DOWN is a crouch begun from a run (no move button held, at speed), latched while crouchT > 0', () => {
  const b = new MapBuilder({ id: 'crouchdown', name: 'Crouch Down' });
  b.bounds([-50, -0.5, -50], [50, 30, 50]);
  b.ground('concrete');
  const world = createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
  const out = createSimOut();
  const cmd = createInputCmd();
  const fresh = () => {
    const s = resetForSpawn(createPlayerState(7), 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
    s.spawnProt = 0;
    s.switchTimer = 0;
    s.prevButtons = 0;
    return s;
  };
  const step = (s, buttons, n = 1) => {
    for (let i = 0; i < n; i++) {
      cmd.seq++;
      cmd.buttons = buttons;
      resetSimOut(out);
      stepPlayer(s, cmd, world, TICK, out);
    }
  };
  const bit = (s) => (playerFlags(s, false) & PFLAG.CROUCH_DOWN) !== 0;
  const speed = (s) => Math.hypot(s.vx, s.vz);

  // Down from a run: release everything, press crouch. The flip at exactly CROUCH_SPEED is still a run.
  for (const run of [MOVE.CROUCH_SPEED, MOVE.WALK_SPEED]) {
    const s = fresh();
    step(s, BUTTON.FORWARD, 40);
    s.vx = 0;
    s.vz = -run; // a run at the exact speed (the velocity the flip tick reads)
    step(s, BUTTON.CROUCH);
    assert.equal(s.crouched, true);
    assert.equal(s.crouchDown, true, `a crouch from a ${run} m/s run is a down`);
    assert.ok(bit(s) && (s.crouchT > 0));
    // latched while crouchT > 0 (crouch let go: the blend runs out, then the bit clears)
    let latched = 0;
    while (s.crouchT > 0) {
      assert.equal(bit(s), true, 'latched while crouchT > 0');
      latched++;
      step(s, 0);
    }
    assert.ok(latched > 0 && latched <= Math.ceil(MOVE.CROUCH_TIME / TICK) + 1);
    assert.equal(s.crouchDown, false, 'cleared at crouchT 0');
    assert.equal(bit(s), false);
  }
  // Just under CROUCH_SPEED: a nearly stopped player crouching is no down.
  {
    const s = fresh();
    step(s, BUTTON.FORWARD, 40);
    s.vx = 0;
    s.vz = -(MOVE.CROUCH_SPEED * 0.99);
    step(s, BUTTON.CROUCH);
    assert.equal(s.crouched, true);
    assert.equal(s.crouchDown, false);
  }

  // A crouch-walk onset: crouch pressed while a move button is held. Never a down.
  {
    const s = fresh();
    step(s, BUTTON.FORWARD, 40);
    for (let i = 0; i < 30; i++) {
      step(s, BUTTON.FORWARD | BUTTON.CROUCH);
      assert.equal(bit(s), false, 'crouch-walk onset is not a down');
    }
  }

  // A stop, then a crouch: no speed. Not a down.
  {
    const s = fresh();
    step(s, BUTTON.FORWARD, 40);
    step(s, 0, 12);
    assert.ok(speed(s) < 0.5);
    step(s, BUTTON.CROUCH);
    assert.equal(s.crouchDown, false);
  }

  // A slide: crouch pressed while sprinting. Not a down.
  {
    const s = fresh();
    step(s, BUTTON.FORWARD | BUTTON.SPRINT, 40);
    step(s, BUTTON.FORWARD | BUTTON.SPRINT | BUTTON.CROUCH);
    assert.equal(s.sliding, true);
    assert.equal(s.crouchDown, false);
  }
});
