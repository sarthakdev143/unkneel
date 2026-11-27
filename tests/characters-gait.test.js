// Third-person locomotion as other players see it (gait-1, 2026-11-26; CONTRACT 9.9): the real
// animator fed what a client draws from, 30 Hz snapshots interpolated 100 ms behind, with the sim's
// acceleration. Each test measures one defect a bot-match audit found: planted feet skidding on a
// start, stop or reversal; the spine wrung strafing left with a long gun; a leg popping when the gait
// starts or restarts; the hands popping on a rifle <-> pistol swap. gait-2 (2026-11-27): the legs
// scissoring on strafes and diagonals and the hips flipping at the bots' back-off heading, without the
// side-step becoming a hop (airborne share, footfalls) or popping. Pure three.js maths.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PFLAG, MOVE, TEAM, BUTTON, ZONE } from '../shared/constants.js';
import { WEAPONS, WEAPON_IDS } from '../shared/weapons.js';
import { moveSpeed } from '../shared/ballistics.js';
import { rayVsPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { createInterpolation } from '../client/src/game/interp.js';
import { createSoldier } from '../client/src/models/character/soldier.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { B, BONE_COUNT, FOOT } from '../client/src/models/character/rig.js';
import { Pose } from '../client/src/models/character/pose.js';
import { CATCH_UP_CADENCE_MAX } from '../client/src/models/character/locomotion.js';
import { STEP_ROUND_RATE, FOOT_GAP, KNEEL } from '../client/src/models/character/gait.js';
import { measure, createRecord, createPrev } from '../client/src/models/character/dev/poseCheck.js';
import { createMotion, moveButtons } from '../server/bots/motion.js';

const DT = 1 / 60;
const SNAP = 1 / 30;
const DELAY = 0.1;
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const RAD = 180 / Math.PI;
const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
const LEGS = [B.THIGH_L, B.SHIN_L, B.FOOT_L, B.THIGH_R, B.SHIN_R, B.FOOT_R];
const W = MOVE.WALK_SPEED;
const SIDE = W * MOVE.STRAFE_MULT;
const BACK = W * MOVE.BACK_MULT;

/** A weapon of each long-gun hold (the blade of holdPoses.js). */
const byHold = (hold) => Object.keys(WEAPONS).find((id) => WEAPONS[id].holdPose === hold);
const LONG_GUNS = ['rifle', 'smg', 'shotgun', 'sniper', 'lmg'].map(byHold);


/**
 * One soldier driven like a remote player: the sim state moves with the sim's acceleration, a
 * snapshot every 1/30 s, the view interpolated DELAY behind (velocity from the two snapshots).
 */
function remote(weaponId = 'kr7', { half = false, yaw = 0, turn = 0 } = {}) {
  const soldier = createSoldier(env, { team: TEAM.ALPHA, weaponId });
  // `yaw`: facing that way (radians); `turn`: turning at that rate (rad/s) the whole time.
  const st = { x: 0, z: 0, yaw, vx: 0, vz: 0, flags: BASE, weaponId };
  const snaps = [];
  let t = 0;
  let next = 0;
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId };
  const snap = () => snaps.push({ t, x: st.x, z: st.z, yaw: st.yaw, flags: st.flags, weaponId: st.weaponId });
  const interp = () => {
    const tv = t - DELAY;
    let i = snaps.length - 1;
    while (i > 0 && snaps[i].t > tv) i--;
    const a = snaps[i];
    const b = snaps[i + 1] || a;
    const span = b.t - a.t;
    const k = span > 0 ? Math.min(1, Math.max(0, (tv - a.t) / span)) : 0;
    view.x = a.x + (b.x - a.x) * k;
    view.z = a.z + (b.z - a.z) * k;
    let dy = b.yaw - a.yaw;
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    view.yaw = a.yaw + dy * k;
    view.vx = span > 0 ? (b.x - a.x) / span : 0;
    view.vz = span > 0 ? (b.z - a.z) / span : 0;
    view.flags = a.flags;
    view.weaponId = a.weaponId;
    if (snaps.length > 40) snaps.shift();
  };
  for (let i = 0; i < 8; i++) {
    snap();
    t += SNAP;
  }
  next = t;
  interp();
  soldier.animator.setPose(view);
  soldier.animator.reset();
  /** The sim's ground movement (movement.js) toward `speed` along (f forward, r right) of the aim. */
  const drive = (f, r, speed) => {
    let wx = 0;
    let wz = 0;
    if (f || r) {
      const n = f && r ? Math.SQRT1_2 : 1;
      const s = Math.sin(st.yaw);
      const c = Math.cos(st.yaw);
      wx = (-s * f + c * r) * n;
      wz = (-c * f - s * r) * n;
    }
    const ex = wx * speed - st.vx;
    const ez = wz * speed - st.vz;
    const d = Math.hypot(ex, ez);
    const reversing = st.vx * wx + st.vz * wz < 0;
    const most = ((f || r) && !reversing ? MOVE.ACCEL_GROUND : MOVE.DECEL_GROUND) * DT;
    if (d <= most) {
      st.vx += ex;
      st.vz += ez;
    } else {
      st.vx += (ex * most) / d;
      st.vz += (ez * most) / d;
    }
  };
  const motion = createMotion();
  /**
   * A bot's way of going `deg` degrees off its aim (+ to the right): the eight keys of server/bots/motion.js,
   * the heading error carried from tick to tick, at the speed the sim gives those keys.
   */
  const botDrive = (deg, base) => {
    const a = (deg * Math.PI) / 180;
    const s = Math.sin(st.yaw);
    const c = Math.cos(st.yaw);
    const b = moveButtons(motion, st.yaw, -s * Math.cos(a) + c * Math.sin(a), -c * Math.cos(a) - s * Math.sin(a));
    const f = (b & BUTTON.FORWARD ? 1 : 0) - (b & BUTTON.BACK ? 1 : 0);
    const r = (b & BUTTON.RIGHT ? 1 : 0) - (b & BUTTON.LEFT ? 1 : 0);
    drive(f, r, base * (f < 0 ? MOVE.BACK_MULT : f === 0 ? MOVE.STRAFE_MULT : 1));
  };
  let frame = 0;
  /** One frame; `half`: posed every other frame with the time of both, as a soldier 45 m away is. Returns whether it was posed. */
  const step = () => {
    st.x += st.vx * DT;
    st.z += st.vz * DT;
    st.yaw += turn * DT;
    t += DT;
    if (t >= next - 1e-9) {
      snap();
      next += SNAP;
    }
    interp();
    soldier.animator.setPose(view);
    frame++;
    if (half && frame % 2 === 1) return false;
    soldier.animator.update(half ? 2 * DT : DT);
    return true;
  };
  return { soldier, st, view, drive, botDrive, step };
}

const drawn = new Pose();
/** The pose as drawn: forward kinematics of the local rotations the bones get. */
function drawnPose(pose) {
  for (let i = 0; i < BONE_COUNT; i++) drawn.lq[i].copy(pose.lq[i]);
  drawn.pelvis.copy(pose.pelvis);
  drawn.fkRange(0, BONE_COUNT - 1);
  return drawn;
}
const _v = new THREE.Vector3();
/** A point of a foot (foot-bone frame) in the world, from the drawn pose and the view's root. */
function solePoint(P, bone, z, view, out) {
  _v.set(0, -FOOT.ankle, z).applyQuaternion(P.mq[bone]).add(P.mp[bone]);
  const c = Math.cos(view.yaw);
  const s = Math.sin(view.yaw);
  return out.set(_v.x * c + _v.z * s + view.x, _v.y, -_v.x * s + _v.z * c + view.z);
}
const heading = (q) => {
  _v.set(0, 0, -1).applyQuaternion(q);
  return Math.atan2(-_v.x, -_v.z);
};
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const angleStep = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * RAD;

/**
 * Phases [seconds, f, r, speed, flags]; `measure(frame, phase, i)` sees every frame of the phase
 * marked `mark` (from its start, `window` seconds).
 */
function play(R, phases, mark, window, each) {
  for (let p = 0; p < phases.length; p++) {
    const [seconds, f, r, speed, flags = 0] = phases[p];
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) {
      R.st.flags = BASE | flags;
      R.drive(f, r, speed);
      const posed = R.step();
      if (posed && p === mark && i * DT < window) each(i);
    }
  }
}

/**
 * The furthest a planted foot travels in the world during one stance (the least-moving point of the
 * sole, heel or ball, as a foot rolls over one of them), metres; and how far the hips drop.
 */
function skidOf(phases, mark = 1, opts = {}) {
  const R = remote('kr7', opts);
  const L = R.soldier.animator.loco;
  const last = [null, null];
  const run = [0, 0];
  let worst = 0;
  let hipHi = -Infinity;
  let hipLo = Infinity;
  const ball = new THREE.Vector3();
  const heel = new THREE.Vector3();
  play(R, phases, mark, 1.2, () => {
    const P = drawnPose(R.soldier.animator.pose);
    hipHi = Math.max(hipHi, P.pelvis.y);
    hipLo = Math.min(hipLo, P.pelvis.y);
    for (let k = 0; k < 2; k++) {
      const bone = k === 0 ? B.FOOT_L : B.FOOT_R;
      solePoint(P, bone, -FOOT.ball, R.view, ball);
      solePoint(P, bone, FOOT.heel, R.view, heel);
      const down = L.grounded && L.feet[k].stance === 1;
      if (down && last[k]) {
        const d = Math.min(Math.hypot(ball.x - last[k].b.x, ball.z - last[k].b.z), Math.hypot(heel.x - last[k].h.x, heel.z - last[k].h.z));
        // (A foot put down somewhere else in one frame is a new stance, not a skid.)
        if (d < 0.25) run[k] += d;
        worst = Math.max(worst, run[k]);
      } else run[k] = 0;
      last[k] = down ? { b: ball.clone(), h: heel.clone() } : null;
    }
  });
  R.soldier.dispose();
  return { skid: worst, squat: hipHi - hipLo };
}

const STARTS_STOPS = [
  ['idle -> forward', [[2, 0, 0, 0], [2, 1, 0, W]]],
  ['forward -> stop', [[2, 1, 0, W], [2, 0, 0, 0]]],
  ['forward -> back', [[2, 1, 0, W], [2, -1, 0, BACK]]],
  ['strafe left -> right', [[2, 0, -1, SIDE], [2, 0, 1, SIDE]]],
  ['strafe left -> stop', [[2, 0, -1, SIDE], [2, 0, 0, 0]]],
  // gait-2: the hips swing from the strafe's turn to the backpedal's square.
  ['strafe right -> back', [[2, 0, 1, SIDE], [2, -1, 0, BACK]]],
  ['sprint -> stop', [[2, 1, 0, MOVE.SPRINT_SPEED, PFLAG.SPRINTING], [2, 0, 0, 0]]],
];

/** Lead-in durations: each scenario is played from 24 points of the stride (a result at one phase is a lottery). */
const LEADS = Array.from({ length: 24 }, (_, k) => 1.5 + k * 0.025);
/** A scenario's phases with the first one lasting `lead`. */
const led = (phases, lead) => [[lead, ...phases[0].slice(1)], ...phases.slice(1)];

test('a planted foot holds its spot in the world through a start, a stop and a reversal, from any point of the stride (30 Hz snapshots)', () => {
  for (const [name, phases] of STARTS_STOPS) {
    let worst = 0;
    let at = 0;
    for (const lead of LEADS) {
      const { skid } = skidOf(led(phases, lead));
      if (skid > worst) {
        worst = skid;
        at = lead;
      }
    }
    assert.ok(worst < 0.01, `${name}: a planted foot skids ${(worst * 100).toFixed(1)} cm (lead-in ${at.toFixed(3)} s)`);
  }
});

test('facing any way, and turning while it moves, a planted foot still holds its spot', () => {
  for (const opts of [{ yaw: 1.2 }, { yaw: -2.5 }, { yaw: 0.4, turn: 3 }, { yaw: 2, turn: -3 }]) {
    for (const [name, phases] of STARTS_STOPS) {
      let worst = 0;
      for (const lead of LEADS.filter((_, k) => k % 6 === 0)) worst = Math.max(worst, skidOf(led(phases, lead), 1, opts).skid);
      assert.ok(worst < 0.01, `${name}, yaw ${opts.yaw}${opts.turn ? `, turning ${opts.turn} rad/s` : ''}: a planted foot skids ${(worst * 100).toFixed(1)} cm`);
    }
  }
});

test('posed every other frame (45 m and further), a planted foot still holds its spot', () => {
  for (const [name, phases] of STARTS_STOPS) {
    let worst = 0;
    for (const lead of LEADS.filter((_, k) => k % 4 === 0)) worst = Math.max(worst, skidOf(led(phases, lead), 1, { half: true }).skid);
    assert.ok(worst < 0.01, `${name}: a planted foot skids ${(worst * 100).toFixed(1)} cm`);
  }
});

test('a jump of the root its velocity cannot explain (a hitch past the 0.1 s frame cap) carries the feet along: none is left behind the body', () => {
  // From 0.2 s (0.9 m at a walk) to 0.5 s, from six points of the stride: the animator takes 0.1 s of it.
  for (const hitch of [0.2, 0.25, 0.35, 0.5]) {
    for (let lead = 0; lead < 6; lead++) {
      const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
      const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: -W, flags: BASE, weaponId: 'kr7' };
      for (let i = 0; i < 120 + lead * 4; i++) {
        view.z += view.vz * DT;
        s.animator.setPose(view);
        s.animator.update(DT);
      }
      view.z += view.vz * hitch;
      s.animator.setPose(view);
      s.animator.update(hitch);
      const far = Math.max(...s.animator.loco.feet.map((f) => Math.hypot(f.pos.x, f.pos.z)));
      assert.ok(far < 0.8, `a foot is ${far.toFixed(2)} m from the root after a ${hitch} s hitch (lead-in ${lead * 4} frames)`);
      s.dispose();
    }
  }
});

/**
 * A remote soldier drawn at `fps` through the client's own interpolation (game/interp.js, 100 ms
 * behind): the sim at 60 Hz with its acceleration, a snapshot every 1/30 s except those stamped in
 * `stall` [from, to) s, held back as a Wi-Fi spike does. Starved, the interpolation coasts 100 ms on the
 * last velocity, then holds; back on data it bleeds its guess's offset away over 80 ms (7.5).
 */
function stalledRemote(fps, stall) {
  const soldier = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
  const interp = createInterpolation({ isEnemy: () => true, getPlayerInfo: () => null });
  const weapon = WEAPON_IDS.indexOf('kr7');
  // (Server time starts at 10 s: a render time of 0 or less means a clock not synced yet.)
  const T0 = 10;
  const st = { x: 0, z: 0, yaw: 0, vx: 0, vz: 0, flags: BASE };
  let simT = T0;
  let t = T0;
  let next = T0;
  let acc = 0;
  let view = null;
  const snap = () => {
    if (simT - T0 >= stall[0] && simT - T0 < stall[1]) return;
    interp.push({ time: simT * 1000, players: [{ id: 1, x: st.x, y: 0, z: st.z, yaw: st.yaw, pitch: 0, flags: st.flags, weapon, health: 100, lean: 0 }] }, 0);
  };
  const drive = (f, r, speed) => {
    const wx = r;
    const wz = -f;
    const ex = wx * speed - st.vx;
    const ez = wz * speed - st.vz;
    const d = Math.hypot(ex, ez);
    const reversing = st.vx * wx + st.vz * wz < 0;
    const most = ((f || r) && !reversing ? MOVE.ACCEL_GROUND : MOVE.DECEL_GROUND) * DT;
    if (d <= most) {
      st.vx += ex;
      st.vz += ez;
    } else {
      st.vx += (ex * most) / d;
      st.vz += (ez * most) / d;
    }
  };
  for (let i = 0; i < 8; i++) {
    snap();
    simT += SNAP;
  }
  next = simT;
  t = simT;
  const draw = (dt) => {
    const views = interp.update((t - DELAY) * 1000, dt);
    view = views[0];
    soldier.animator.setPose(view);
  };
  draw(0);
  soldier.animator.reset();
  const dt = 1 / fps;
  /** One rendered frame of `fps`, the sim stepping toward (f forward, r right) at `speed`. */
  const step = (f, r, speed, flags) => {
    acc += dt;
    while (acc >= DT - 1e-12) {
      acc -= DT;
      st.flags = BASE | flags;
      drive(f, r, speed);
      st.x += st.vx * DT;
      st.z += st.vz * DT;
      simT += DT;
      if (simT >= next - 1e-9) {
        snap();
        next += SNAP;
      }
    }
    t += dt;
    draw(dt);
    soldier.animator.update(dt);
  };
  return { soldier, step, view: () => view };
}

/**
 * Phases [seconds, f, r, speed, flags] drawn at `fps` around a snapshot stall: the furthest a planted
 * foot travels in the world in one stance from the second phase on (as skidOf), and how many times a
 * planted foot moved 25 cm or more in one frame (which that sum leaves out as a new stance).
 */
function stallSkid(fps, phases, stall) {
  const R = stalledRemote(fps, stall);
  const L = R.soldier.animator.loco;
  const last = [null, null];
  const run = [0, 0];
  let skid = 0;
  let jumps = 0;
  const ball = new THREE.Vector3();
  const heel = new THREE.Vector3();
  for (let p = 0; p < phases.length; p++) {
    const [seconds, f, r, speed, flags = 0] = phases[p];
    const n = Math.round(seconds * fps);
    for (let i = 0; i < n; i++) {
      R.step(f, r, speed, flags);
      if (p < 1) continue;
      const P = drawnPose(R.soldier.animator.pose);
      for (let k = 0; k < 2; k++) {
        const bone = k === 0 ? B.FOOT_L : B.FOOT_R;
        solePoint(P, bone, -FOOT.ball, R.view(), ball);
        solePoint(P, bone, FOOT.heel, R.view(), heel);
        const down = L.grounded && L.feet[k].stance === 1;
        if (down && last[k]) {
          const d = Math.min(Math.hypot(ball.x - last[k].b.x, ball.z - last[k].b.z), Math.hypot(heel.x - last[k].h.x, heel.z - last[k].h.z));
          if (d < 0.25) run[k] += d;
          else jumps++;
          skid = Math.max(skid, run[k]);
        } else run[k] = 0;
        last[k] = down ? { b: ball.clone(), h: heel.clone() } : null;
      }
    }
  }
  R.soldier.dispose();
  return { skid, jumps };
}

test('after a 350 ms snapshot stall a planted foot holds its spot while the body catches up, at 30, 40, 60 and 144 fps (running on, or stopping in the stall; walking and sprinting)', () => {
  // Before (gait-1): up to 34 cm (60 fps walking), 21 cm at 40 fps, and 39 frames where a planted foot
  // jumped 25 cm or more. Measured after: 1.2 cm at worst. With the catch-up slack but the legs reading
  // the velocity alone, a foot planted in the catch-up is left behind the hips and drags (16.7 cm); with
  // the cycle following the catch-up but the stride still the velocity's, 5.8 cm.
  const SPRINT = MOVE.SPRINT_SPEED;
  const CASES = [
    ['walking on', (d) => [[1.6 + d, 1, 0, W], [2.5, 1, 0, W]], [2.0, 2.35]],
    ['walking, stopping in the stall', (d) => [[1.6 + d, 1, 0, W], [0.3, 1, 0, W], [2.2, 0, 0, 0]], [1.9, 2.25]],
    ['sprinting on', (d) => [[1.6 + d, 1, 0, SPRINT, PFLAG.SPRINTING], [2.5, 1, 0, SPRINT, PFLAG.SPRINTING]], [2.0, 2.35]],
    ['sprinting, stopping in the stall', (d) => [[1.6 + d, 1, 0, SPRINT, PFLAG.SPRINTING], [0.3, 1, 0, SPRINT, PFLAG.SPRINTING], [2.2, 0, 0, 0]], [1.9, 2.25]],
  ];
  const rows = [];
  let worst = 0;
  let jumps = 0;
  for (const fps of [30, 40, 60, 144]) {
    for (const [name, phases, stall] of CASES) {
      let skid = 0;
      let at = 0;
      for (let k = 0; k < 8; k++) {
        const r = stallSkid(fps, phases(k * 0.075), stall);
        if (r.skid > skid) {
          skid = r.skid;
          at = k * 0.075;
        }
        jumps += r.jumps;
      }
      worst = Math.max(worst, skid);
      rows.push(`${fps} fps ${name}: ${(skid * 100).toFixed(1)} cm (lead-in +${at.toFixed(3)} s)`);
    }
  }
  assert.ok(worst <= 0.03 && jumps === 0, `a planted foot skids up to ${(worst * 100).toFixed(1)} cm, ${jumps} jumps of 25 cm or more: ${rows.join('; ')}`);
});

test('the gait follows the view: the velocity it reads settles within 60 ms of a stop', () => {
  const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: -W, flags: BASE, weaponId: 'kr7' };
  for (let i = 0; i < 90; i++) {
    view.z += view.vz * DT;
    s.animator.setPose(view);
    s.animator.update(DT);
  }
  view.vz = 0;
  for (let i = 0; i < 4; i++) {
    s.animator.setPose(view);
    s.animator.update(DT);
  }
  const speed = s.animator.state.speed;
  assert.ok(speed < 0.6, `${speed.toFixed(2)} m/s read 67 ms after the view stopped`);
  s.dispose();
});

/** The chest's yaw against the hips' (degrees), at its worst over `seconds` of a steady run after `settle`. */
function worstTwist(weaponId, f, r, speed, flags = 0, settle = 1, seconds = 2) {
  const R = remote(weaponId);
  let worst = 0;
  play(R, [[settle, f, r, speed, flags], [seconds, f, r, speed, flags]], 1, seconds, () => {
    const P = drawnPose(R.soldier.animator.pose);
    worst = Math.max(worst, Math.abs(wrap(heading(P.mq[B.SPINE3]) - heading(P.mq[B.PELVIS]))) * RAD);
  });
  R.soldier.dispose();
  return worst;
}

test('strafing left with a long gun, the spine twists no more than 60 degrees: the blade gives way to the hips (every long-gun hold, walking and aiming)', () => {
  for (const id of LONG_GUNS) {
    for (const [name, f, r, speed, flags] of [
      ['strafe left', 0, -1, SIDE, 0],
      ['strafe left aiming', 0, -1, SIDE * 0.8, PFLAG.ADS],
      ['forward left', 1, -1, W, 0],
      ['back right', -1, 1, BACK, 0],
      // gait-2: a back-diagonal turns the hips toward its own side, as a strafe that way does.
      ['back left', -1, -1, BACK, 0],
      ['back left aiming', -1, -1, BACK * 0.8, PFLAG.ADS],
      ['crouched strafe left', 0, -1, MOVE.CROUCH_SPEED * 0.92, PFLAG.CROUCHED],
    ]) {
      const twist = worstTwist(id, f, r, speed, flags);
      assert.ok(twist <= 60, `${id} (${WEAPONS[id].holdPose}) ${name}: the spine twists ${twist.toFixed(0)} degrees`);
    }
  }
});

test('the blade still squares the shoulders standing and strafing right (only the hips turning left take it)', () => {
  // Strafing right the hips turn right and the blade turns the chest back toward the aim: unchanged.
  const R = remote('kr7');
  let chest = 0;
  play(R, [[2, 0, 0, 0], [0.5, 0, 0, 0]], 1, 0.5, () => {
    const P = drawnPose(R.soldier.animator.pose);
    chest = wrap(heading(P.mq[B.SPINE3]) - heading(P.mq[B.PELVIS])) * RAD;
  });
  R.soldier.dispose();
  // Standing, a rifle's blade (-0.44 rad) turns the right shoulder back: about -25 degrees against the hips.
  assert.ok(chest < -18, `standing with a rifle, the chest is at ${chest.toFixed(0)} degrees to the hips`);
});

/** The worst per-frame step of `bones` (local rotation, degrees) and the fastest of their joints (m/s, soldier frame) in a window. */
function popsOf(weaponId, phases, mark, window, bones) {
  const R = remote(weaponId);
  const prevQ = bones.map(() => new THREE.Quaternion());
  const prevP = bones.map(() => new THREE.Vector3());
  let have = false;
  let rot = 0;
  let speed = 0;
  let where = '';
  play(R, phases, mark, window, () => {
    const P = drawnPose(R.soldier.animator.pose);
    bones.forEach((b, j) => {
      if (have) {
        const a = angleStep(P.lq[b], prevQ[j]);
        const v = P.mp[b].distanceTo(prevP[j]) / DT;
        if (a > rot) {
          rot = a;
          where = `bone ${b}`;
        }
        speed = Math.max(speed, v);
      }
      prevQ[j].copy(P.lq[b]);
      prevP[j].copy(P.mp[b]);
    });
    have = true;
  });
  R.soldier.dispose();
  return { rot, speed, where };
}

test('a leg does not pop when the gait starts or restarts, from any point of the stride: the swing eases out of the foot it had (30 Hz snapshots)', () => {
  // [name, phases, worst leg-bone turn in a frame (degrees), fastest leg joint (m/s)]. Before the fix, from
  // these 24 points of the stride: 31 / 8.7, 42 / 9.1, 45 / 12.6 and 45 / 12.9.
  const CASES = [
    ['idle -> forward', [[2, 0, 0, 0], [1.2, 1, 0, W]], 30, 9],
    ['idle -> strafe left', [[2, 0, 0, 0], [1.2, 0, -1, SIDE]], 30, 9],
    ['strafe left -> right', [[2, 0, -1, SIDE], [1.2, 0, 1, SIDE]], 42, 11],
    ['strafe left -> right, aiming', [[2, 0, -1, SIDE * 0.8, PFLAG.ADS], [1.2, 0, 1, SIDE * 0.8, PFLAG.ADS]], 42, 11],
  ];
  for (const [name, phases, maxRot, maxSpeed] of CASES) {
    let rot = 0;
    let speed = 0;
    let at = '';
    for (const lead of LEADS) {
      const r = popsOf('kr7', led(phases, lead), 1, 1.2, LEGS);
      if (r.rot > rot) at = `${r.where}, lead-in ${lead.toFixed(3)} s`;
      rot = Math.max(rot, r.rot);
      speed = Math.max(speed, r.speed);
    }
    assert.ok(rot <= maxRot, `${name}: a leg bone turns ${rot.toFixed(0)} degrees in one frame (${at})`);
    assert.ok(speed <= maxSpeed, `${name}: a leg joint moves at ${speed.toFixed(1)} m/s`);
  }
});

test('a stop from any point of the stride: no leg joint faster than a stride moves one (a swing cut short comes down out of its own height and pitch)', () => {
  // Before the fix, from these 24 points: 7.3, 8.6, 9.0 and 9.8 m/s.
  for (const [name, phases] of [
    ['forward -> stop', [[2, 1, 0, W], [1.2, 0, 0, 0]]],
    ['strafe left -> stop', [[2, 0, -1, SIDE], [1.2, 0, 0, 0]]],
    ['sprint -> stop', [[2, 1, 0, MOVE.SPRINT_SPEED, PFLAG.SPRINTING], [1.2, 0, 0, 0]]],
    ['back -> stop', [[2, -1, 0, BACK], [1.2, 0, 0, 0]]],
  ]) {
    let speed = 0;
    for (const lead of LEADS) speed = Math.max(speed, popsOf('kr7', led(phases, lead), 1, 1.2, LEGS).speed);
    assert.ok(speed <= 9, `${name}: a leg joint moves at ${speed.toFixed(1)} m/s`);
  }
});

const ARMS = [B.CLAV_L, B.UPARM_L, B.LOARM_L, B.HAND_L, B.CLAV_R, B.UPARM_R, B.LOARM_R, B.HAND_R];
const PISTOL = byHold('pistol');

/**
 * The worst per-frame turn of an arm bone (degrees) over the 0.2 s from a weapon change at t = 1 s or
 * 1.25 s. `flagsAt(t)` and `weaponAt(t)` script the view; standing still.
 */
function swapPop(from, flagsAt, weaponAt, changeAt) {
  const R = remote(from);
  const prevQ = ARMS.map(() => new THREE.Quaternion());
  let rot = 0;
  let where = -1;
  for (let i = 0; i < 120; i++) {
    const t = i * DT;
    R.st.flags = BASE | flagsAt(t);
    R.st.weaponId = weaponAt(t);
    R.drive(0, 0, 0);
    R.step();
    const P = drawnPose(R.soldier.animator.pose);
    ARMS.forEach((b, j) => {
      // (The view lags the sim by DELAY: the change reaches the soldier then.)
      const since = t - DELAY - changeAt;
      if (since >= -DT && since < 0.2) {
        const a = angleStep(P.lq[b], prevQ[j]);
        if (a > rot) {
          rot = a;
          where = b;
        }
      }
      prevQ[j].copy(P.lq[b]);
    });
  }
  R.soldier.dispose();
  return { rot, where };
}

test('the gun and the hands ease from one hold to the other on a rifle <-> pistol swap: a switch, and the RISE drop and rise that change the weapon at once', () => {
  const rows = [];
  for (const [from, to] of [['kr7', PISTOL], [PISTOL, 'kr7'], ['longbow', PISTOL]]) {
    // A switch: SWITCHING for 0.5 s, the held weapon changing at the bottom of it (as the sim swaps).
    const r = swapPop(from, (t) => (t >= 1 && t < 1.5 ? PFLAG.SWITCHING : 0), (t) => (t >= 1.25 ? to : from), 1.25);
    rows.push([`${from} -> ${to} switch`, r]);
  }
  // RISE: the drop puts the sidearm up at once and draws it (SWITCHING, downPlayerState); the rise brings
  // the primary back the same way.
  const knees = PFLAG.DOWNED | PFLAG.CROUCHED;
  rows.push(['kr7 -> pistol, the RISE drop', swapPop('kr7', (t) => (t >= 1 ? knees : 0) | (t >= 1 && t < 1.35 ? PFLAG.SWITCHING : 0), (t) => (t >= 1 ? PISTOL : 'kr7'), 1)]);
  rows.push(['pistol -> kr7, the rise', swapPop(PISTOL, (t) => (t < 1 ? knees : 0) | (t >= 1 && t < 1.35 ? PFLAG.SWITCHING : 0), (t) => (t >= 1 ? 'kr7' : PISTOL), 1)]);
  const worst = Math.max(...rows.map(([, r]) => r.rot));
  // Before: 115-119 degrees (the left hand), 87 at the drop.
  assert.ok(worst <= 30, `an arm bone turns up to ${worst.toFixed(0)} degrees in a frame: ${rows.map(([n, r]) => `${n} ${r.rot.toFixed(0)} (bone ${r.where})`).join('; ')}`);
});

test('a soldier standing still (or crouched) whose root is nudged a centimetre or two in a frame does not start the gait: no foot lifts or moves', () => {
  // load-2 review: with the catch-up read into the gait's start, 1 cm at 144 fps (2 cm at 60) was a
  // speed over GAIT_ON for one frame: a foot lifted 2.9-3.3 cm and moved 1.3-2.7 cm (main: 0).
  for (const [fps, nudge] of [[144, 0.01], [60, 0.02]]) {
    for (const flags of [0, PFLAG.CROUCHED]) {
      const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
      const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE | flags, weaponId: 'kr7' };
      const dt = 1 / fps;
      for (let i = 0; i < fps; i++) {
        s.animator.setPose(view);
        s.animator.update(dt);
      }
      const L = s.animator.loco;
      const before = L.feet.map((f) => ({ x: f.pos.x + view.x, z: f.pos.z + view.z }));
      let lifted = 0;
      let moved = 0;
      let gait = false;
      view.x += nudge;
      for (let i = 0; i < fps / 2; i++) {
        s.animator.setPose(view);
        s.animator.update(dt);
        gait ||= L.gait;
        for (const [k, f] of L.feet.entries()) {
          lifted = Math.max(lifted, f.planted ? f.ball.y : 1);
          moved = Math.max(moved, Math.hypot(f.pos.x + view.x - before[k].x, f.pos.z + view.z - before[k].z));
        }
      }
      const what = `${fps} fps, ${nudge * 100} cm${flags ? ', crouched' : ''}`;
      assert.equal(gait, false, `${what}: the gait started`);
      assert.ok(lifted < 0.005, `${what}: a foot lifted ${(lifted * 100).toFixed(1)} cm`);
      assert.ok(moved < 0.005, `${what}: a foot moved ${(moved * 100).toFixed(1)} cm`);
      s.dispose();
    }
  }
});

test('the catch-up cadence is clamped: a 0.3 m jump of the root in one 144 fps frame adds at most CATCH_UP_CADENCE_MAX to the speed the legs cover', () => {
  // (Unclamped, 0.3 m in 6.9 ms read as +43 m/s.)
  const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: -W, flags: BASE, weaponId: 'kr7' };
  const dt = 1 / 144;
  for (let i = 0; i < 288; i++) {
    view.z += view.vz * dt;
    s.animator.setPose(view);
    s.animator.update(dt);
  }
  const L = s.animator.loco;
  assert.equal(L.gait, true);
  view.z += view.vz * dt - 0.3;
  s.animator.setPose(view);
  s.animator.update(dt);
  assert.equal(L.exact, true, 'within the catch-up slack: the feet stay fixed in the world');
  assert.ok(L.gaitSpeed <= s.animator.state.speed + CATCH_UP_CADENCE_MAX + 1e-9, `the legs cover ${L.gaitSpeed.toFixed(1)} m/s`);
  assert.ok(L.gaitSpeed > s.animator.state.speed + 1, 'the catch-up still counts');
  s.dispose();
});

// ---------------------------------------------------------------------------------------- gait-2

/** The legs' crossing this frame (poseCheck's legCross: the left ankle or knee right of the right one, hips' frame, metres). */
function legCrossOf(P) {
  const rec = createRecord();
  measure(P, rec, { prev: createPrev(), dt: DT, dead: false });
  return rec.legCross;
}

/** A steady gait in each key direction: [name, f, r]. */
const DIRECTIONS = [
  ['fwd', 1, 0], ['fwdR', 1, 1], ['right', 0, 1], ['backR', -1, 1],
  ['back', -1, 0], ['backL', -1, -1], ['left', 0, -1], ['fwdL', 1, -1],
];
/**
 * [name, weapon, flags, lean]: walking, aiming, crouched and sprinting with the rifle; aiming the slower guns
 * (the warden, the bulwark, the longbow), crouched and aiming, aiming leaning out, and the warden and the
 * longbow unaimed (backing off diagonally, on either side of the side-step standing down). At the sim's speeds
 * (shared/ballistics.js moveSpeed, BACK_MULT going back, STRAFE_MULT for a pure strafe, LEAN_SPEED_MULT
 * leaning). Sprinting only goes forward.
 */
const STANCES = [
  ['walk', 'kr7', 0],
  ['ads', 'kr7', PFLAG.ADS],
  ['crouch', 'kr7', PFLAG.CROUCHED],
  ['sprint', 'kr7', PFLAG.SPRINTING],
  ['warden ads', 'warden', PFLAG.ADS],
  ['bulwark ads', 'bulwark', PFLAG.ADS],
  ['longbow ads', 'longbow', PFLAG.ADS],
  ['crouch ads', 'kr7', PFLAG.CROUCHED | PFLAG.ADS],
  ['bulwark crouch ads', 'bulwark', PFLAG.CROUCHED | PFLAG.ADS],
  ['longbow crouch ads', 'longbow', PFLAG.CROUCHED | PFLAG.ADS],
  ['ads leaning', 'kr7', PFLAG.ADS, 1],
  ['warden', 'warden', 0],
  ['longbow', 'longbow', 0],
];
const speedFor = (base, f) => base * (f < 0 ? MOVE.BACK_MULT : f === 0 ? MOVE.STRAFE_MULT : 1);
/** The sim's speed for a gun and the flags (and a lean), before the direction's share. */
const baseOf = (weapon, flags, lean = 0) =>
  moveSpeed(WEAPONS[weapon], (flags & PFLAG.SPRINTING) !== 0, (flags & PFLAG.CROUCHED) !== 0, flags & PFLAG.ADS ? 1 : 0) *
  (lean ? MOVE.LEAN_SPEED_MULT : 1);
/** [name, weapon, f, r, speed, flags, lean] */
const STEADY = [
  ...STANCES.flatMap(([stance, weapon, flags, lean = 0]) =>
    DIRECTIONS.filter(([, f]) => !(flags & PFLAG.SPRINTING) || f > 0).map(([dir, f, r]) => [
      `${stance} ${dir}`,
      weapon,
      f,
      r,
      speedFor(baseOf(weapon, flags, lean), f),
      flags,
      lean,
    ]),
  ),
  // Held up below the flags' speed (a wall, a body): the rifle unaimed at 2 m/s.
  ['held right', 'kr7', 0, 1, 2, 0, 0],
  ['held backR', 'kr7', -1, 1, 2, 0, 0],
];

/**
 * The gait before gait-2 (main 97defa4), measured by steadyGait below: [airborne %, footfalls per second,
 * lowest pelvis (m), worst leg-bone turn in a frame (degrees), fastest leg joint (m/s), worst leg crossing (m),
 * furthest ankle from the root across the ground (m), lowest drawn head (m), % of frames a level ray at the
 * drawn head misses its HEAD zone, % it scores the TORSO].
 */
const BEFORE = {
  'walk fwd': [50.8, 2.965, 0.899, 21.5, 6.8, 0, 0.573, 1.5595, 0, 0],
  'walk fwdR': [50.8, 2.965, 0.899, 27.8, 8.3, 0.144, 0.578, 1.5593, 0, 0],
  'walk right': [49.2, 2.892, 0.8948, 30, 8.5, 0.457, 0.561, 1.5631, 0, 0],
  'walk backR': [44.7, 2.824, 0.8787, 27, 7, 0.341, 0.565, 1.544, 0, 0],
  'walk back': [44.7, 2.824, 0.8907, 30, 7.5, 0.011, 0.554, 1.5568, 0, 0],
  'walk backL': [44.7, 2.824, 0.8787, 27, 7, 0.341, 0.565, 1.5448, 0, 0],
  'walk left': [49.2, 2.892, 0.8948, 30, 8.5, 0.457, 0.561, 1.5636, 0, 0],
  'walk fwdL': [50.8, 2.965, 0.899, 27.8, 8.3, 0.144, 0.578, 1.56, 0, 0],
  'ads fwd': [43.6, 2.769, 0.9022, 18, 5.3, 0, 0.535, 1.5633, 0, 0],
  'ads fwdR': [43.6, 2.769, 0.9022, 21.8, 6.2, 0.106, 0.534, 1.5643, 0, 0],
  'ads right': [39.4, 2.687, 0.8973, 25.6, 7.2, 0.415, 0.522, 1.5648, 0, 0],
  'ads backR': [38.1, 2.617, 0.8834, 27.2, 5.7, 0.294, 0.507, 1.5494, 0, 0],
  'ads back': [38.1, 2.617, 0.8953, 26.9, 6.7, 0, 0.504, 1.5618, 0, 0],
  'ads backL': [38.1, 2.617, 0.8834, 27.2, 5.7, 0.294, 0.507, 1.5505, 0, 0],
  'ads left': [39.4, 2.687, 0.8973, 25.6, 7.2, 0.415, 0.522, 1.5657, 0, 0],
  'ads fwdL': [43.6, 2.769, 0.9022, 21.8, 6.2, 0.106, 0.534, 1.5654, 0, 0],
  'crouch fwd': [19.4, 3.848, 0.518, 11.9, 5.2, 0, 0.358, 1.107, 100, 0],
  'crouch fwdR': [19.4, 3.848, 0.518, 12.5, 5.3, 0, 0.362, 1.1107, 100, 0],
  'crouch right': [15, 3.695, 0.518, 12.6, 4.9, 0.115, 0.354, 1.123, 100, 0],
  'crouch backR': [13.3, 3.55, 0.518, 14.2, 6, 0.049, 0.331, 1.1295, 100, 0],
  'crouch back': [13.3, 3.55, 0.518, 13.7, 5.8, 0, 0.324, 1.1322, 100, 0],
  'crouch backL': [13.3, 3.55, 0.518, 14.2, 6, 0.049, 0.331, 1.1286, 100, 0],
  'crouch left': [15, 3.695, 0.518, 12.6, 4.9, 0.115, 0.354, 1.1262, 100, 0],
  'crouch fwdL': [19.4, 3.848, 0.518, 12.5, 5.3, 0, 0.362, 1.1134, 100, 0],
  'sprint fwd': [62.2, 3.363, 0.887, 31.1, 9.1, 0, 0.672, 1.5348, 100, 0],
  'sprint fwdR': [62.2, 3.363, 0.887, 35.1, 9, 0.235, 0.681, 1.5344, 84.7, 0],
  'sprint fwdL': [62.2, 3.363, 0.887, 35.1, 9, 0.235, 0.681, 1.5344, 84.7, 0],
  'warden ads fwd': [35.3, 2.601, 0.9068, 18.2, 4.7, 0, 0.514, 1.5696, 0, 0],
  'warden ads fwdR': [35.3, 2.601, 0.9057, 20, 5.7, 0.09, 0.515, 1.5704, 0, 0],
  'warden ads right': [32.5, 2.521, 0.9015, 23.4, 6.5, 0.387, 0.498, 1.5689, 0, 0],
  'warden ads backR': [28.9, 2.435, 0.8893, 31.2, 5.4, 0.269, 0.501, 1.5558, 0, 0],
  'warden ads back': [28.9, 2.435, 0.9012, 22.1, 5.4, 0, 0.496, 1.5687, 0, 0],
  'warden ads backL': [28.9, 2.435, 0.8893, 31.2, 5.4, 0.269, 0.501, 1.5569, 0, 0],
  'warden ads left': [32.5, 2.521, 0.9015, 23.4, 6.5, 0.387, 0.498, 1.5698, 0, 0],
  'warden ads fwdL': [35.3, 2.601, 0.9057, 20, 5.7, 0.09, 0.515, 1.5721, 0, 0],
  'bulwark ads fwd': [22.2, 2.248, 0.9158, 13.1, 3.3, 0, 0.479, 1.582, 0, 0],
  'bulwark ads fwdR': [22.2, 2.248, 0.9122, 15.7, 3.9, 0.068, 0.48, 1.5786, 0, 0],
  'bulwark ads right': [18.6, 2.156, 0.9093, 20.8, 5.2, 0.347, 0.471, 1.5769, 0, 0],
  'bulwark ads backR': [14.7, 2.075, 0.8994, 30.8, 6.1, 0.217, 0.466, 1.5663, 0, 0],
  'bulwark ads back': [14.7, 2.075, 0.9122, 24.8, 5.2, 0, 0.465, 1.5804, 0, 0],
  'bulwark ads backL': [14.7, 2.075, 0.8994, 30.8, 6.1, 0.217, 0.466, 1.5671, 0, 0],
  'bulwark ads left': [18.6, 2.156, 0.9093, 20.8, 5.2, 0.347, 0.471, 1.5777, 0, 0],
  'bulwark ads fwdL': [22.2, 2.248, 0.9122, 15.7, 3.9, 0.068, 0.48, 1.5797, 0, 0],
  'longbow ads fwd': [16.4, 2.105, 0.9185, 12.8, 2.8, 0, 0.469, 1.585, 0, 0],
  'longbow ads fwdR': [16.4, 2.105, 0.9149, 17, 3.5, 0.063, 0.47, 1.5813, 0, 0],
  'longbow ads right': [12.5, 2.018, 0.9133, 22.3, 5.4, 0.331, 0.457, 1.5804, 0, 0],
  'longbow ads backR': [9.2, 1.935, 0.9035, 25, 5.3, 0.2, 0.44, 1.5699, 0, 0],
  'longbow ads back': [9.2, 1.935, 0.9159, 15.7, 4, 0, 0.437, 1.5837, 0, 0],
  'longbow ads backL': [9.2, 1.935, 0.9035, 25, 5.3, 0.2, 0.44, 1.571, 0, 0],
  'longbow ads left': [12.5, 2.018, 0.9133, 22.3, 5.4, 0.331, 0.457, 1.5815, 0, 0],
  'longbow ads fwdL': [16.4, 2.105, 0.9149, 17, 3.5, 0.063, 0.47, 1.5827, 0, 0],
  'crouch ads fwd': [10.3, 3.434, 0.518, 11, 4.8, 0, 0.346, 1.1138, 100, 0],
  'crouch ads fwdR': [10.3, 3.434, 0.518, 11.5, 4.7, 0, 0.341, 1.1146, 100, 0],
  'crouch ads right': [6.7, 3.285, 0.518, 11.4, 4.5, 0.099, 0.349, 1.1219, 100, 0],
  'crouch ads backR': [4.2, 3.139, 0.518, 12.7, 5.4, 0.023, 0.315, 1.127, 100, 0],
  'crouch ads back': [4.2, 3.139, 0.518, 12.2, 5.2, 0, 0.311, 1.128, 100, 0],
  'crouch ads backL': [4.2, 3.139, 0.518, 12.7, 5.4, 0.023, 0.315, 1.1249, 100, 0],
  'crouch ads left': [6.7, 3.285, 0.518, 11.4, 4.5, 0.099, 0.349, 1.1272, 100, 0],
  'crouch ads fwdL': [10.3, 3.434, 0.518, 11.5, 4.7, 0, 0.341, 1.1187, 100, 0],
  'bulwark crouch ads fwd': [0, 2.5, 0.518, 8.8, 3.8, 0, 0.327, 1.1197, 100, 0],
  'bulwark crouch ads fwdR': [0, 2.5, 0.518, 9.4, 3.8, 0, 0.33, 1.1196, 100, 0],
  'bulwark crouch ads right': [0, 2.373, 0.518, 9.1, 3.5, 0.078, 0.323, 1.1216, 100, 0],
  'bulwark crouch ads backR': [0, 2.241, 0.518, 9.7, 4.1, 0, 0.308, 1.1225, 100, 0],
  'bulwark crouch ads back': [0, 2.241, 0.518, 9.6, 4.2, 0, 0.29, 1.1228, 100, 0],
  'bulwark crouch ads backL': [0, 2.241, 0.518, 9.7, 4.1, 0, 0.308, 1.1219, 100, 0],
  'bulwark crouch ads left': [0, 2.373, 0.518, 9.1, 3.5, 0.078, 0.323, 1.1258, 100, 0],
  'bulwark crouch ads fwdL': [0, 2.5, 0.518, 9.4, 3.8, 0, 0.33, 1.1224, 100, 0],
  'longbow crouch ads fwd': [0, 2.287, 0.518, 8.4, 3.7, 0, 0.323, 1.1206, 100, 0],
  'longbow crouch ads fwdR': [0, 2.287, 0.518, 8.7, 3.6, 0, 0.328, 1.1192, 100, 0],
  'longbow crouch ads right': [0, 2.156, 0.518, 8.7, 3.3, 0.102, 0.346, 1.1205, 100, 0],
  'longbow crouch ads backR': [0, 2.043, 0.518, 9.3, 3.9, 0.009, 0.321, 1.1223, 100, 0],
  'longbow crouch ads back': [0, 2.043, 0.518, 9, 3.9, 0, 0.288, 1.1227, 100, 0],
  'longbow crouch ads backL': [0, 2.043, 0.518, 9.3, 3.9, 0.009, 0.321, 1.1215, 100, 0],
  'longbow crouch ads left': [0, 2.156, 0.518, 8.7, 3.3, 0.102, 0.346, 1.125, 100, 0],
  'longbow crouch ads fwdL': [0, 2.287, 0.518, 8.7, 3.6, 0, 0.328, 1.1228, 100, 0],
  'ads leaning fwd': [38.1, 2.617, 0.9005, 18.2, 5.5, 0, 0.494, 1.5205, 0, 0],
  'ads leaning fwdR': [38.1, 2.617, 0.8949, 26, 6.5, 0.071, 0.458, 1.5014, 0, 0],
  'ads leaning right': [32.8, 2.53, 0.8131, 27.1, 6.8, 0.375, 0.455, 1.428, 10.3, 10.3],
  'ads leaning backR': [27.8, 2.449, 0.8289, 24, 4.4, 0.258, 0.468, 1.4446, 10.6, 10.6],
  'ads leaning back': [27.8, 2.449, 0.8813, 38.9, 7, 0, 0.489, 1.5062, 0, 0],
  'ads leaning backL': [27.8, 2.449, 0.7682, 42.8, 11.5, 0.242, 0.511, 1.4025, 21.4, 21.4],
  'ads leaning left': [32.8, 2.53, 0.7951, 33, 9.8, 0.341, 0.506, 1.4313, 19.2, 19.2],
  'ads leaning fwdL': [38.1, 2.617, 0.8437, 31, 7, 0.057, 0.494, 1.4835, 6.1, 6.1],
  'held right': [18.3, 2.156, 0.9091, 20.6, 5.1, 0.346, 0.467, 1.5774, 0, 0],
  'held backR': [18.3, 2.156, 0.8975, 34.8, 6.8, 0.225, 0.473, 1.5648, 0, 0],
  'warden fwd': [50, 2.931, 0.8991, 21.2, 6.6, 0, 0.565, 1.5597, 0, 0],
  'warden fwdR': [50, 2.931, 0.8991, 26.9, 8, 0.135, 0.568, 1.5597, 0, 0],
  'warden right': [46.9, 2.857, 0.8972, 26.7, 7.7, 0.447, 0.557, 1.5655, 0, 0],
  'warden backR': [44.4, 2.791, 0.8843, 25.7, 6.3, 0.338, 0.548, 1.5499, 0, 0],
  'warden back': [44.4, 2.791, 0.8909, 29.6, 7.4, 0.005, 0.547, 1.5572, 0, 0],
  'warden backL': [44.4, 2.791, 0.8843, 25.7, 6.3, 0.338, 0.548, 1.5507, 0, 0],
  'warden left': [46.9, 2.857, 0.8972, 26.7, 7.7, 0.447, 0.557, 1.5661, 0, 0],
  'warden fwdL': [50, 2.931, 0.8991, 26.9, 8, 0.135, 0.568, 1.5602, 0, 0],
  'longbow fwd': [49.2, 2.892, 0.8996, 20.2, 6.3, 0, 0.559, 1.5603, 0, 0],
  'longbow fwdR': [49.2, 2.892, 0.8996, 26.1, 7.8, 0.126, 0.563, 1.56, 0, 0],
  'longbow right': [45.3, 2.824, 0.8964, 29, 8.1, 0.441, 0.548, 1.5648, 0, 0],
  'longbow backR': [41.9, 2.744, 0.8795, 29.6, 7.4, 0.33, 0.55, 1.5455, 0, 0],
  'longbow back': [41.9, 2.744, 0.8918, 29, 7.2, 0, 0.54, 1.5583, 0, 0],
  'longbow backL': [41.9, 2.744, 0.8795, 29.6, 7.4, 0.33, 0.55, 1.5464, 0, 0],
  'longbow left': [45.3, 2.824, 0.8964, 29, 8.1, 0.441, 0.548, 1.5654, 0, 0],
  'longbow fwdL': [49.2, 2.892, 0.8996, 26.1, 7.8, 0.126, 0.563, 1.5608, 0, 0],
};

/**
 * Where the side-step stands down (locomotion.js stepW: the spread its window would need, backing off across the
 * hips, passes SIDE_NEED_OFF): the slow ways of backing off diagonally (aimed with the slower guns, crouched,
 * crouched and aiming, aiming leaning out, held up), whose uncrossed side-step crossed the legs further than the
 * gait before gait-2: there the gait is that one, the legs crossing as they did. Everywhere else it is on (a
 * strafe or a forward diagonal at any need). (Steady, the side-step's ways of going need at most 0.21 m, these
 * at least 0.30.)
 */
const STANDS_DOWN = new Set([
  'crouch backR', 'crouch backL', 'warden ads backR', 'warden ads backL',
  'bulwark ads backR', 'bulwark ads backL', 'longbow ads backR', 'longbow ads backL',
  'crouch ads backR', 'crouch ads backL', 'bulwark crouch ads backR', 'bulwark crouch ads backL',
  'longbow crouch ads backR', 'longbow crouch ads backL', 'ads leaning backR', 'ads leaning backL',
  'held backR',
]);
/**
 * Where the side-step's legs still cross by more than 6 cm, at most this (m): backing off diagonally aiming the
 * kr7 (29 cm before gait-2), walking with the warden and the longbow (34, 33), strafing aiming the longbow
 * (33): the window cannot hold the whole move at their need and the lanes open no further than for
 * SIDE_SHAPE_NEED0.
 */
const SIDE_CROSS = { 'ads backR': 0.235, 'ads backL': 0.235, 'warden backR': 0.075, 'warden backL': 0.075, 'longbow backR': 0.085, 'longbow backL': 0.085, 'longbow ads right': 0.065, 'longbow ads left': 0.065 };

const _head = new THREE.Vector3();
const _hit = createPlayerHit();
/**
 * 6 s of a steady gait after 1.5 s to settle: the worst leg crossing, the share of frames with neither foot
 * in stance, footfalls per second (over the intervals between them) and the shortest and longest interval,
 * the lowest pelvis, the worst leg-bone turn and leg-joint speed in a frame, the furthest ankle from the root,
 * the lowest drawn head, and the share of frames a level ray at the drawn head (from the side, at the sim's
 * body) misses the HEAD zone or scores the TORSO.
 */
function steadyGait(weapon, f, r, speed, flags, lean = 0) {
  const R = remote(weapon);
  R.view.lean = lean;
  const L = R.soldier.animator.loco;
  const prevQ = LEGS.map(() => new THREE.Quaternion());
  const prevP = LEGS.map(() => new THREE.Vector3());
  const o = { cross: 0, air: 0, frames: 0, low: Infinity, rot: 0, speed: 0, steps: 0, shortest: Infinity, longest: 0, reach: 0, head: Infinity, notHead: 0, torso: 0, stepW: 0 };
  let plants = 0;
  let first = -1;
  let last = -1;
  let intervals = 0;
  for (let i = 0; i < 450; i++) {
    R.st.flags = BASE | flags;
    R.drive(f, r, speed);
    R.step();
    if (i < 90) {
      plants = L.plants;
      continue;
    }
    const P = drawnPose(R.soldier.animator.pose);
    o.frames++;
    o.cross = Math.max(o.cross, legCrossOf(P));
    if (L.feet[0].stance !== 1 && L.feet[1].stance !== 1) o.air++;
    o.low = Math.min(o.low, P.pelvis.y);
    for (const b of [B.FOOT_L, B.FOOT_R]) o.reach = Math.max(o.reach, Math.hypot(P.mp[b].x, P.mp[b].z));
    R.soldier.object.updateMatrixWorld(true);
    R.soldier.anchors.head.getWorldPosition(_head);
    o.head = Math.min(o.head, _head.y);
    const v = R.view;
    if (rayVsPlayer(v.x - 5, _head.y, _head.z, 1, 0, 0, 10, v.x, 0, v.z, flags & PFLAG.CROUCHED ? 1 : 0, _hit, v.yaw, lean)) {
      if (_hit.zone !== ZONE.HEAD) o.notHead++;
      if (_hit.zone === ZONE.TORSO) o.torso++;
    } else o.notHead++;
    o.stepW += L.stepW ?? 1;
    LEGS.forEach((b, j) => {
      if (i > 90) {
        o.rot = Math.max(o.rot, angleStep(P.lq[b], prevQ[j]));
        o.speed = Math.max(o.speed, P.mp[b].distanceTo(prevP[j]) / DT);
      }
      prevQ[j].copy(P.lq[b]);
      prevP[j].copy(P.mp[b]);
    });
    if (L.plants !== plants) {
      const t = i * DT;
      if (first < 0) first = t;
      else {
        o.shortest = Math.min(o.shortest, t - last);
        o.longest = Math.max(o.longest, t - last);
        intervals++;
      }
      last = t;
      plants = L.plants;
    }
  }
  R.soldier.dispose();
  o.air = (100 * o.air) / o.frames;
  o.steps = intervals / (last - first);
  o.notHead = (100 * o.notHead) / o.frames;
  o.torso = (100 * o.torso) / o.frames;
  o.stepW /= o.frames;
  return o;
}

/** steadyGait of every STEADY case, measured once for the tests below. */
let steadyTable = null;
const steadyAll = () => (steadyTable ??= STEADY.map(([name, weapon, f, r, speed, flags, lean]) => [name, steadyGait(weapon, f, r, speed, flags, lean)]));

test("the legs never cross: in every key direction, walking, aiming, crouched and sprinting, ankles and knees stay apart in the hips' frame (30 Hz snapshots); where the side-step stands down, no more than before gait-2", () => {
  // Before gait-2: 46 cm strafing, 41 aiming, 34 back-diagonally, 24 sprinting diagonally, 12 crouched.
  const bad = [];
  for (const [name, o] of steadyAll()) {
    const was = BEFORE[name][5];
    const down = STANDS_DOWN.has(name);
    if (down !== o.stepW < 0.5) bad.push(`${name}: the side-step ${down ? 'on' : 'stood down'} (weight ${o.stepW.toFixed(2)})`);
    // (Stood down, the gait is the one before gait-2: its legs cross as they did, to 2 mm.)
    if (down ? Math.abs(o.cross - was) > 0.002 : o.cross > (SIDE_CROSS[name] ?? 0.06)) bad.push(`${name} ${(o.cross * 100).toFixed(0)} cm (was ${(was * 100).toFixed(0)})`);
  }
  assert.deepEqual(bad, [], `the legs cross: ${bad.join(', ')}`);
});

test('a side-step is not a hop: in every direction the airborne share stays within 5 points and the footfalls within 10 % of the gait before gait-2, evenly spaced, and the hips no lower', () => {
  // (A first prototype removed the crossing by shortening the stance: airborne 48 -> 69 %, footfalls 2.8 -> 3.8 a second.)
  const bad = [];
  for (const [name, o] of steadyAll()) {
    const [air, steps, low] = BEFORE[name];
    if (Math.abs(o.air - air) > 5) bad.push(`${name}: airborne ${o.air.toFixed(1)} % (was ${air})`);
    if (Math.abs(o.steps - steps) > steps * 0.1) bad.push(`${name}: ${o.steps.toFixed(2)} footfalls a second (was ${steps})`);
    // (Footfalls come at most a frame apart: 60 fps against a cycle that is not a whole number of frames.)
    if (o.longest - o.shortest > DT + 1e-6) bad.push(`${name}: footfalls ${o.shortest.toFixed(3)}-${o.longest.toFixed(3)} s apart`);
    if (o.low < low - 0.01) bad.push(`${name}: the pelvis goes down to ${o.low.toFixed(3)} m (was ${low})`);
  }
  assert.deepEqual(bad, []);
});

test('a slow sideways gait keeps the body up (aiming the slowest guns, crouched and aiming, leaning, held up): the pelvis and the drawn head never lower than before gait-2, the ankles within 10 cm of its reach, and a level ray at the drawn head scores HEAD as it did (never the torso)', () => {
  // An uncrossed side-step without a flight needs the lead foot to land two footfalls' travel across: aiming
  // the longbow backing off diagonally the ankles reached 78 cm (44 before), the pelvis dropped 14 cm and the
  // head 14, under its hitbox (a level ray at it scored the torso in 28 % of frames).
  // (Crouched, a level ray at the drawn head misses the crouched hitbox's head before gait-2 too: the head
  // is drawn further forward than the hitbox's. Walking back off diagonally the side-step's ankles reach
  // 11-14 cm further than before, the pelvis 1-2 cm higher: bounded at 15.)
  const bad = [];
  for (const [name, o] of steadyAll()) {
    const [, , low, , , , reach, head, notHead, torso] = BEFORE[name];
    if (o.low < low - 0.002) bad.push(`${name}: the pelvis down to ${o.low.toFixed(3)} m (was ${low})`);
    if (o.head < head - 0.005) bad.push(`${name}: the head down to ${o.head.toFixed(3)} m (was ${head})`);
    const more = /^(walk|warden|longbow) back[RL]$/.test(name) ? 0.15 : 0.1;
    if (o.reach > reach + more) bad.push(`${name}: an ankle ${(o.reach * 100).toFixed(0)} cm out (was ${(reach * 100).toFixed(0)})`);
    if (o.notHead > notHead + 0.5) bad.push(`${name}: the head ray misses HEAD in ${o.notHead.toFixed(0)} % of frames (was ${notHead})`);
    if (o.torso > torso + 0.5) bad.push(`${name}: the head ray scores the torso in ${o.torso.toFixed(0)} % of frames (was ${torso})`);
  }
  assert.deepEqual(bad, []);
});

test('no new pops in a steady gait: no leg bone turns past 30 degrees or moves past 9 m/s in a frame where the gait before gait-2 stayed within them, nor past its own worst', () => {
  const bad = [];
  for (const [name, o] of steadyAll()) {
    const [, , , rot, speed] = BEFORE[name];
    if (o.rot > Math.max(30, rot) + 0.05) bad.push(`${name}: ${o.rot.toFixed(1)} degrees (was ${rot})`);
    if (o.speed > Math.max(9, speed) + 0.05) bad.push(`${name}: ${o.speed.toFixed(1)} m/s (was ${speed})`);
  }
  assert.deepEqual(bad, []);
});

const ADS = PFLAG.ADS;
const LONGBOW_ADS = baseOf('longbow', ADS);
const BULWARK_ADS = baseOf('bulwark', ADS);
/**
 * Transitions, each from 24 points of the stride: [name, phases, worst leg-bone turn (degrees) and fastest
 * leg joint (m/s) before gait-2, remote() options, the gun and a lean]. Phases [seconds, heading (degrees off the aim,
 * + right), base speed, flags, bot]: a bot presses the eight keys with its heading error carried
 * (server/bots/motion.js), a player the key of that heading. Turning (strafing round a target) and posed every
 * other frame (45 m and further) too.
 */
const TRANSITIONS = [
  ['strafe L -> R', [[1.5, -90, W], [1.2, 90, W]], 40.5, 10],
  ['strafe R -> L aiming', [[1.5, 90, W * 0.8, ADS], [1.2, -90, W * 0.8, ADS]], 33, 8.9],
  ['idle -> strafe L', [[1.5, 0, 0], [1.2, -90, W]], 27.9, 7.9],
  ['strafe L -> stop', [[1.5, -90, W], [1.2, 0, 0]], 28.3, 6.8],
  ['forward -> strafe R', [[1.5, 0, W], [1.2, 90, W]], 34.3, 8.7],
  ['strafe R -> back', [[1.5, 90, W], [1.2, 180, W]], 35.5, 9.6],
  ['back -> strafe R', [[1.5, 180, W], [1.2, 90, W]], 38.6, 8.7],
  ['bot 90 -> 119 (strafing, then backing off)', [[1.5, 90, W, 0, true], [1.2, 119, W, 0, true]], 49.5, 12.7],
  ['bot 119 -> -119 (a strafe reversal backing off)', [[1.5, 119, W, 0, true], [1.2, -119, W, 0, true]], 34.9, 9.1],
  ['bot 119 held', [[1.5, 119, W, 0, true], [1.2, 119, W, 0, true]], 26.5, 6.4],
  ['bot 61 -> -61 (a strafe reversal closing in)', [[1.5, 61, W, 0, true], [1.2, -61, W, 0, true]], 30.7, 8.4],
  ['forward left -> back right', [[1.5, -45, W], [1.2, 135, W]], 39.4, 11.4],
  ['crouched strafe L -> R', [[1.5, -90, MOVE.CROUCH_SPEED, PFLAG.CROUCHED], [1.2, 90, MOVE.CROUCH_SPEED, PFLAG.CROUCHED]], 28.3, 13.4],
  ['sprint forward left -> right', [[1.5, -45, MOVE.SPRINT_SPEED, PFLAG.SPRINTING], [1.2, 45, MOVE.SPRINT_SPEED, PFLAG.SPRINTING]], 41.5, 11.3],
  ['strafe L, turning 3 rad/s', [[1.5, -90, W], [1.2, -90, W]], 24.9, 6.7, { turn: 3 }],
  ['strafe R, turning 3 rad/s', [[1.5, 90, W], [1.2, 90, W]], 24.2, 7.2, { turn: 3 }],
  ['forward left, turning -3 rad/s', [[1.5, -45, W], [1.2, -45, W]], 27.1, 7.9, { turn: -3 }],
  ['back right, turning -3 rad/s', [[1.5, 135, W], [1.2, 135, W]], 27.7, 6.1, { turn: -3 }],
  // (Posed every other frame with two frames' time: its turns and speeds per drawn frame are twice as big.)
  ['strafe L -> R, posed every other frame', [[1.5, -90, W], [1.2, 90, W]], 54.2, 17.3, { half: true }],
  // Where the side-step stands down, or between it and its standing down.
  ['bot 90 -> 119 aiming', [[1.5, 90, W * 0.8, ADS, true], [1.2, 119, W * 0.8, ADS, true]], 43.7, 11.2],
  ['bot 119 held aiming', [[1.5, 119, W * 0.8, ADS, true], [1.2, 119, W * 0.8, ADS, true]], 26.9, 6],
  ['strafe R -> back R aiming', [[1.5, 90, W * 0.8, ADS], [1.2, 135, W * 0.8, ADS]], 38.3, 9.5],
  ['strafe L -> R aiming the longbow', [[1.5, -90, LONGBOW_ADS, ADS], [1.2, 90, LONGBOW_ADS, ADS]], 27.5, 6.4, { weapon: 'longbow' }],
  ['idle -> strafe R aiming, leaning', [[1.5, 0, 0, ADS], [1.2, 90, baseOf('kr7', ADS, 1), ADS]], 25.9, 6.3, { lean: 1 }],
  ['idle -> strafe R aiming the bulwark', [[1.5, 0, 0, ADS], [1.2, 90, BULWARK_ADS, ADS]], 22.4, 4.9, { weapon: 'bulwark' }],
];
/**
 * The gait before gait-2 through each transition: [worst leg crossing (m), lowest pelvis (m), the hips'
 * fastest turn (degrees a second), % of frames a level ray at the drawn head scores the torso].
 */
const TRANSITION_BEFORE = {
  'strafe L -> R': [0.691, 0.8007, 389, 0.3],
  'strafe R -> L aiming': [0.625, 0.7815, 389, 0.5],
  'idle -> strafe L': [0.633, 0.895, 199, 0],
  'strafe L -> stop': [0.473, 0.7421, 195, 1.4],
  'forward -> strafe R': [0.914, 0.8862, 176, 0],
  'strafe R -> back': [0.849, 0.7413, 264, 0.4],
  'back -> strafe R': [0.867, 0.8487, 226, 0],
  'bot 90 -> 119 (strafing, then backing off)': [0.909, 0.8725, 315, 0],
  'bot 119 -> -119 (a strafe reversal backing off)': [0.904, 0.7366, 200, 0.9],
  'bot 119 held': [0.357, 0.8818, 3, 0],
  'bot 61 -> -61 (a strafe reversal closing in)': [0.824, 0.8298, 194, 0.1],
  'forward left -> back right': [0.353, 0.7447, 64, 1.5],
  'crouched strafe L -> R': [0.371, 0.518, 387, 0],
  'sprint forward left -> right': [0.827, 0.887, 157, 0],
  'strafe L, turning 3 rad/s': [0.45, 0.8993, 0, 0],
  'strafe R, turning 3 rad/s': [0.517, 0.898, 0, 0],
  'forward left, turning -3 rad/s': [0.185, 0.899, 0, 0],
  'back right, turning -3 rad/s': [0.393, 0.877, 0, 0],
  'strafe L -> R, posed every other frame': [0.741, 0.7703, 778, 0.3],
  'bot 90 -> 119 aiming': [0.742, 0.8779, 327, 0],
  'bot 119 held aiming': [0.319, 0.8841, 4, 0],
  'strafe R -> back R aiming': [0.821, 0.8588, 303, 0],
  'strafe L -> R aiming the longbow': [0.575, 0.911, 387, 0],
  'idle -> strafe R aiming the bulwark': [0.386, 0.9097, 199, 0],
  'idle -> strafe R aiming, leaning': [0.425, 0.8425, 199, 4.9],
};
/**
 * The most the legs cross through each transition (m), every one under the gait before gait-2's (TRANSITION_BEFORE):
 * the step round eases in at STEP_ROUND_RATE 2 m/s (at 8 it made a leg joint the fastest thing in the frame, 12
 * m/s), so a turn or a reversal crosses for the few frames it takes to step round; where none is listed, 6 cm.
 */
const T_CROSS = {
  'strafe L -> R': 0.15,
  'strafe R -> L aiming': 0.21,
  'idle -> strafe L': 0.115,
  'forward -> strafe R': 0.465,
  'strafe R -> back': 0.14,
  'back -> strafe R': 0.475,
  'bot 90 -> 119 (strafing, then backing off)': 0.16,
  'bot 119 -> -119 (a strafe reversal backing off)': 0.45,
  'bot 61 -> -61 (a strafe reversal closing in)': 0.34,
  'forward left -> back right': 0.342,
  'crouched strafe L -> R': 0.31,
  'sprint forward left -> right': 0.36,
  'strafe L -> R, posed every other frame': 0.17,
  'bot 90 -> 119 aiming': 0.315,
  'bot 119 held aiming': 0.27,
  'strafe R -> back R aiming': 0.285,
  'strafe L -> R aiming the longbow': 0.48,
  'idle -> strafe R aiming the bulwark': 0.17,
};
/**
 * The transitions through which the pelvis dips lower than before gait-2, at most this low (m): a strafe
 * start or turn reaches the side-step's lanes through slow speeds (1-4 cm), and aiming from a strafe into a
 * back-diagonal the side-step stands down part way through (6 cm; 11 before it eased back to the old gait).
 */
const T_LOW_AFTER = {
  'strafe L -> R': 0.7898,
  'idle -> strafe L': 0.885,
  'forward -> strafe R': 0.8586,
  'strafe R -> back': 0.7372,
  'back -> strafe R': 0.8124,
  'bot 90 -> 119 (strafing, then backing off)': 0.8524,
  'bot 90 -> 119 aiming': 0.8598,
  'strafe R -> back R aiming': 0.7958,
};
const KEY_OF = { 0: [1, 0], 45: [1, 1], 90: [0, 1], 135: [-1, 1], 180: [-1, 0], '-45': [1, -1], '-90': [0, -1], '-135': [-1, -1] };

/** One transition from lead-in `lead` (s): over its second phase, the worst crossing, leg pop, lowest pelvis and the hips' turn rate (degrees a second). */
function transition(phases, lead, opts) {
  const R = remote(opts?.weapon ?? 'kr7', opts);
  R.view.lean = opts?.lean ?? 0;
  const L = R.soldier.animator.loco;
  const prevQ = LEGS.map(() => new THREE.Quaternion());
  const prevP = LEGS.map(() => new THREE.Vector3());
  const o = { cross: 0, rot: 0, speed: 0, hipRate: 0, low: Infinity, frames: 0, notHead: 0, torso: 0 };
  let have = false;
  let hip = NaN;
  phases.forEach(([seconds, heading, base, flags = 0, bot = false], p) => {
    const n = Math.round((p === 0 ? seconds + lead : seconds) / DT);
    for (let i = 0; i < n; i++) {
      R.st.flags = BASE | flags;
      if (bot) R.botDrive(heading, base);
      else {
        const [f, r] = base ? KEY_OF[heading] : [0, 0];
        R.drive(f, r, speedFor(base, f));
      }
      R.step();
      if (p === 0) continue;
      const P = drawnPose(R.soldier.animator.pose);
      o.cross = Math.max(o.cross, legCrossOf(P));
      o.low = Math.min(o.low, P.pelvis.y);
      // A level ray through the drawn head, from the side, at the sim's body (steadyGait).
      R.soldier.object.updateMatrixWorld(true);
      R.soldier.anchors.head.getWorldPosition(_head);
      const v = R.view;
      o.frames++;
      if (rayVsPlayer(v.x - 5, _head.y, _head.z, 1, 0, 0, 10, v.x, 0, v.z, flags & PFLAG.CROUCHED ? 1 : 0, _hit, v.yaw, v.lean)) {
        if (_hit.zone !== ZONE.HEAD) o.notHead++;
        if (_hit.zone === ZONE.TORSO) o.torso++;
      } else o.notHead++;
      if (hip === hip) o.hipRate = Math.max(o.hipRate, (Math.abs(L.hipYaw - hip) * RAD) / DT);
      hip = L.hipYaw;
      LEGS.forEach((b, j) => {
        if (have) {
          o.rot = Math.max(o.rot, angleStep(P.lq[b], prevQ[j]));
          o.speed = Math.max(o.speed, P.mp[b].distanceTo(prevP[j]) / DT);
        }
        prevQ[j].copy(P.lq[b]);
        prevP[j].copy(P.mp[b]);
      });
      have = true;
    }
  });
  R.soldier.dispose();
  return o;
}

let transitionTable = null;
/** Every transition's worst over its 24 lead-ins. */
const transitionsAll = () =>
  (transitionTable ??= TRANSITIONS.map(([name, phases, rot, speed, opts]) => {
    const w = { cross: 0, rot: 0, speed: 0, hipRate: 0, low: Infinity, notHead: 0, torso: 0 };
    let frames = 0;
    for (let k = 0; k < 24; k++) {
      const o = transition(phases, k * 0.025, opts);
      for (const key of ['cross', 'rot', 'speed', 'hipRate']) w[key] = Math.max(w[key], o[key]);
      w.low = Math.min(w.low, o.low);
      w.notHead += o.notHead;
      w.torso += o.torso;
      frames += o.frames;
    }
    // (Shares of all 24 lead-ins' frames, %.)
    w.notHead = (100 * w.notHead) / frames;
    w.torso = (100 * w.torso) / frames;
    return [name, w, rot, speed];
  }));

test("through strafe reversals, a strafe into a backpedal and back, and the bots' back-off heading, from any point of the stride, the legs cross less than before gait-2 and no more than T_CROSS (30 Hz snapshots)", () => {
  // Before gait-2: 18-91 cm (74 posed every other frame); now 0-48 (16).
  const bad = [];
  for (const [name, w] of transitionsAll()) {
    const was = TRANSITION_BEFORE[name][0];
    if (w.cross > (T_CROSS[name] ?? 0.06)) bad.push(`${name} ${(w.cross * 100).toFixed(0)} cm (was ${(was * 100).toFixed(0)})`);
  }
  assert.deepEqual(bad, [], `the legs cross: ${bad.join(', ')}`);
});

test('through those transitions the pelvis goes no lower than before gait-2, or than measured where a start, a turn or the side-step standing down dips it (T_LOW_AFTER)', () => {
  const bad = [];
  for (const [name, w] of transitionsAll()) {
    const was = TRANSITION_BEFORE[name][1];
    const floor = Math.min(was, T_LOW_AFTER[name] ?? was);
    if (w.low < floor - 0.003) bad.push(`${name}: the pelvis down to ${w.low.toFixed(3)} m (was ${was})`);
  }
  assert.deepEqual(bad, []);
});

test('through those transitions a level ray at the drawn head scores the torso within 2 points of how often it did before gait-2', () => {
  // (Measured: a strafe stop 3.0 % against 1.4, a strafe reversal 0.8 against 0.3, aiming from a strafe into a
  // back-diagonal as the side-step stands down 0.2 against 0; the rest as before or less.)
  const bad = [];
  for (const [name, w] of transitionsAll()) {
    const was = TRANSITION_BEFORE[name][3];
    if (w.torso > was + 2) bad.push(`${name}: the torso in ${w.torso.toFixed(1)} % of frames (was ${was})`);
  }
  assert.deepEqual(bad, []);
});

test('no new pops through those transitions: no leg bone more than 10 % past 30 degrees and 9 m/s a frame, or past the gait before gait-2 in the same transition where it went further', () => {
  // (Transitions start and stop swings part way: the gait before gait-2 reached 41.5 degrees and 13.4 m/s in
  // them. Measured after: most calmer, the rest within 0.8 m/s and 1.2 degrees of it.)
  const bad = [];
  for (const [name, w, rot, speed] of transitionsAll()) {
    if (w.rot > Math.max(30, rot) * 1.1) bad.push(`${name}: ${w.rot.toFixed(1)} degrees (was ${rot})`);
    if (w.speed > Math.max(9, speed) * 1.1) bad.push(`${name}: ${w.speed.toFixed(1)} m/s (was ${speed})`);
  }
  assert.deepEqual(bad, []);
});

test("the hips do not flip at the bots' strafe-and-back-off heading: going from a strafe into it, or holding it, they turn smoothly (aiming, where the side-step stands down backing off, no faster than before gait-2)", () => {
  // Before gait-2 the forward/backward switch sat on that heading (about 119 degrees, dithered between two
  // keys): the hips swung 90 degrees at up to 315 degrees a second (390 in the audit's bot replay).
  const rows = transitionsAll();
  const rate = (prefix) => rows.find(([name]) => name.startsWith(prefix))[1].hipRate;
  assert.ok(rate('bot 90 -> 119 (') <= 100, `strafe into the back-off heading: the hips turn at ${rate('bot 90 -> 119 (').toFixed(0)} degrees a second`);
  assert.ok(rate('bot 119 held') <= 15, `holding it: ${rate('bot 119 held').toFixed(0)} degrees a second`);
  for (const name of ['bot 90 -> 119 aiming', 'bot 119 held aiming']) {
    const was = TRANSITION_BEFORE[name][2];
    assert.ok(rate(name) <= was * 1.05, `${name}: the hips turn at ${rate(name).toFixed(0)} degrees a second (was ${was})`);
  }
});

test('a straight backpedal keeps the hips square even with a sideways direction of -0 (atan2(-0, -1) is -pi: a 49 degree hip turn)', () => {
  const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
  const L = s.animator.loco;
  const S = { slide: 0, crouch: 0, sprint: 0, cruise: W, speed: BACK };
  L.fdt = DT;
  for (let i = 0; i < 60; i++) {
    L.tx = -0;
    L.tz = 1;
    L.facing(S);
  }
  s.dispose();
  assert.ok(Math.abs(L.hipYaw) < 0.01, `the hips turn ${((L.hipYaw * 180) / Math.PI).toFixed(0)} degrees`);
});

test('a foot that lifts off on the wrong side of the other steps round it gradually, then comes down where it stepped: no yank, no crossing left', () => {
  // Two planted feet can be left crossed (a landing, a respawn): the first to lift must not jump to the other side.
  const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId: 'kr7' };
  for (let i = 0; i < 60; i++) {
    s.animator.setPose(view);
    s.animator.update(DT);
  }
  const L = s.animator.loco;
  // The left foot planted 25 cm right of the right one.
  L.feet[0].pos.x = L.feet[1].pos.x + 0.25;
  L.feet[0].pos.z = L.feet[1].pos.z;
  const last = L.feet.map((f) => f.pos.clone());
  let step = 0;
  let cross = 0;
  for (let i = 0; i < 90; i++) {
    // A strafe to the left: the left foot, off its mark, steps first.
    view.vx = -SIDE * Math.min(1, i / 8);
    view.x += view.vx * DT;
    s.animator.setPose(view);
    s.animator.update(DT);
    // How far a foot's contact point moves in the soldier's frame in one frame: its swing (up to 15 cm a 60 fps
    // frame setting off at a walk), and the step round (STEP_ROUND_RATE: 3 cm at most).
    L.feet.forEach((f, k) => {
      step = Math.max(step, f.pos.distanceTo(last[k]));
      last[k].copy(f.pos);
    });
    if (i > 45) cross = Math.max(cross, legCrossOf(drawnPose(s.animator.pose)));
  }
  s.dispose();
  // Not eased in, the step round took the whole 29 cm at once.
  assert.ok(step <= STEP_ROUND_RATE * DT + 0.15, `a foot moved ${(step * 100).toFixed(1)} cm in one frame`);
  assert.ok(cross <= FOOT_GAP + 0.02, `the legs still cross by ${(cross * 100).toFixed(0)} cm three quarters of a second later`);
});

// ---------------------------------------------------------------------- gait-2: a death mid-side-step

/** How far a knee bends off the front of the hips (degrees; tools/corpse-knees.mjs `back`), 0 for a leg too straight to say. */
function kneeOffFront(P, thigh, shin, foot, side) {
  const a = new THREE.Vector3().subVectors(P.mp[foot], P.mp[thigh]);
  const d = a.length();
  if (d < 1e-6) return 0;
  a.multiplyScalar(1 / d);
  const R = new THREE.Vector3(1, 0, 0).applyQuaternion(P.mq[B.PELVIS]);
  const F = new THREE.Vector3().crossVectors(R, a);
  const fl = F.length();
  if (fl < 0.26) return 0;
  F.multiplyScalar(1 / fl);
  const p = new THREE.Vector3().subVectors(P.mp[shin], P.mp[thigh]);
  p.addScaledVector(a, -p.dot(a));
  const m = p.length();
  if (m <= 0.04) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, p.dot(F) / m))) * 180) / Math.PI;
}

/**
 * A soldier killed into `variant` (seeded as tools/corpse-knees.mjs seeds its falls) after `frames` frames of
 * `drive(i, view)` at 60 fps, the fall drawn at `fps` for 1.5 s: the worst bend of a knee off the hips' front
 * (degrees) and the furthest a knee moves in one frame (metres).
 */
function fallAfter(seed, variant, mirror, fps, frames, drive, flags = 0) {
  const random = Math.random;
  let n = (seed * 7919 + variant.length * 31 + (mirror ? 17 : 0)) >>> 0;
  Math.random = () => (n = (n * 1664525 + 1013904223) >>> 0) / 4294967296;
  try {
    const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
    const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE | flags, weaponId: 'kr7' };
    for (let i = 0; i < frames; i++) {
      drive(i, view);
      view.x += view.vx * DT;
      view.z += view.vz * DT;
      s.animator.setPose(view);
      s.animator.update(DT);
    }
    s.animator.die(0, 1, false, { variant, mirror });
    s.animator.setGround(0, 0);
    const prev = [new THREE.Vector3(), new THREE.Vector3()];
    let back = 0;
    let step = 0;
    for (let f = 0; f < Math.round(1.5 * fps); f++) {
      s.animator.update(1 / fps);
      const P = drawnPose(s.animator.pose);
      back = Math.max(back, kneeOffFront(P, B.THIGH_L, B.SHIN_L, B.FOOT_L, -1), kneeOffFront(P, B.THIGH_R, B.SHIN_R, B.FOOT_R, 1));
      [B.SHIN_L, B.SHIN_R].forEach((j, k) => {
        if (f > 0) step = Math.max(step, P.mp[j].distanceTo(prev[k]));
        prev[k].copy(P.mp[j]);
      });
    }
    s.dispose();
    return { back, step };
  } finally {
    Math.random = random;
  }
}

/** tools/corpse-knees.mjs's strafing start: strafing at (vx, vz) for 0.6 + seed * 0.05 s, then killed. */
const strafeFall = (seed, variant, mirror, fps, vx = 4, vz = 0, flags = 0) =>
  fallAfter(seed, variant, mirror, fps, Math.round((0.6 + seed * 0.05) * 60), (i, view) => ((view.vx = vx), (view.vz = vz)), flags);

/** Over `seeds`, the four falls and their mirrors: knees bent past 70.5 degrees at 60 fps, knees past 15 cm a 30 fps frame and the worst. */
function strafeFalls(seeds, vx, vz, flags) {
  const o = { bentBack: 0, jumps: 0, worst: 0 };
  for (const seed of seeds) {
    for (const variant of ['back', 'front', 'side', 'crumple']) {
      for (const mirror of [false, true]) {
        if (strafeFall(seed, variant, mirror, 60, vx, vz, flags).back > 70.5) o.bentBack++;
        const step = strafeFall(seed, variant, mirror, 30, vx, vz, flags).step;
        if (step > 0.15) o.jumps++;
        o.worst = Math.max(o.worst, step);
      }
    }
  }
  return o;
}

test('killed in the flight of a side-step, a soldier falls as it did before gait-2: a foot in the air is not held there (corpse-knees strafing starts, seeds 1-40)', () => {
  // A foot is held where it was at death only as much as it was in stance (animator.js deathHold): held in
  // mid-air (15 cm up, between the side-step's two flights) the knee dropped when the fall let go of it.
  // Before gait-2: no knee bent past 70.5 degrees off the hips' front at 60 fps, 2 falls with a knee moving
  // more than 15 cm in a 30 fps frame (worst 18.9). With the side-step and the old height rule: 3 and 10
  // (19.8); a swinging foot not held: 0 and 3 (19.8); a foot rolling off its toes held less: 0 and 0 (14.3).
  const o = strafeFalls(Array.from({ length: 40 }, (_, i) => i + 1), 4, 0, 0);
  assert.equal(o.bentBack, 0, `${o.bentBack} falls bend a knee more than 70.5 degrees off the hips' front at 60 fps`);
  assert.ok(o.jumps === 0 && o.worst <= 0.143 + 1e-3, `${o.jumps} falls move a knee more than 15 cm in a 30 fps frame (worst ${(o.worst * 100).toFixed(1)} cm)`);
});

test('killed strafing any way (sideways and diagonally, walking, aiming and crouched), no knee bends back or jumps more than it did before gait-2 (corpse-knees strafing starts, seeds 1-10)', () => {
  // A planted foot the side-step's lanes left out ahead or behind (on the turned hips) is held less
  // (animator.js DEATH_REACH): held there, a fall pulled the knee straight and let it snap.
  // Before gait-2, seeds 1-40: 21 knees bent back past 70.5 degrees, 466 knees past 15 cm a 30 fps frame
  // (23.2 cm; walking 38, aiming 37, crouched 391).
  // [name, f, r, base speed, flags, and before gait-2 (main 97defa4, seeds 1-10): knees bent back, knees past 15 cm,
  // worst (m)]. Now: none bent back where the side-step is on, past 15 cm 0 walking and aiming (before 0-2),
  // crouched 15, 18, 2 and 0 strafing and going forward (32, 38, 6, 4); crouched backing off it stands down: as before.
  const STRAFES = [
    ['walk right', 0, 1, W, 0, 0, 0, 0.132],
    ['walk left', 0, -1, W, 0, 0, 0, 0.129],
    ['walk fwdR', 1, 1, W, 0, 1, 1, 0.15],
    ['walk fwdL', 1, -1, W, 0, 0, 0, 0.149],
    ['walk backR', -1, 1, W, 0, 0, 2, 0.196],
    ['walk backL', -1, -1, W, 0, 0, 2, 0.213],
    ['ads right', 0, 1, W * 0.8, ADS, 0, 0, 0.142],
    ['ads left', 0, -1, W * 0.8, ADS, 0, 0, 0.136],
    ['ads fwdR', 1, 1, W * 0.8, ADS, 0, 0, 0.149],
    ['ads fwdL', 1, -1, W * 0.8, ADS, 1, 2, 0.164],
    ['ads backR', -1, 1, W * 0.8, ADS, 0, 1, 0.162],
    ['ads backL', -1, -1, W * 0.8, ADS, 1, 1, 0.164],
    ['crouch right', 0, 1, MOVE.CROUCH_SPEED, PFLAG.CROUCHED, 0, 32, 0.21],
    ['crouch left', 0, -1, MOVE.CROUCH_SPEED, PFLAG.CROUCHED, 0, 38, 0.212],
    ['crouch fwdR', 1, 1, MOVE.CROUCH_SPEED, PFLAG.CROUCHED, 1, 6, 0.205],
    ['crouch fwdL', 1, -1, MOVE.CROUCH_SPEED, PFLAG.CROUCHED, 0, 4, 0.174],
    ['crouch backR', -1, 1, MOVE.CROUCH_SPEED, PFLAG.CROUCHED, 1, 7, 0.192],
    ['crouch backL', -1, -1, MOVE.CROUCH_SPEED, PFLAG.CROUCHED, 2, 8, 0.19],
  ];

  const seeds = Array.from({ length: 10 }, (_, i) => i + 1);
  const bad = [];
  for (const [name, f, r, base, flags, bent, jumps, worst] of STRAFES) {
    const n = f && r ? Math.SQRT1_2 : 1;
    const v = speedFor(base, f);
    const o = strafeFalls(seeds, r * n * v, -f * n * v, flags);
    // (Where the side-step stands down, backing off crouched, the fall is the one before gait-2: deathHold at stepW 0.)
    const down = STANDS_DOWN.has(name);
    if (down && (o.bentBack !== bent || o.jumps !== jumps || Math.abs(o.worst - worst) > 0.001)) bad.push(`${name}: ${o.bentBack} bent back, ${o.jumps} past 15 cm, worst ${(o.worst * 100).toFixed(1)}, not as before (${bent}, ${jumps}, ${(worst * 100).toFixed(1)})`);
    if (o.bentBack > bent) bad.push(`${name}: ${o.bentBack} knees bent back (before ${bent})`);
    if (o.jumps > jumps || o.worst > worst + 1e-3) bad.push(`${name}: ${o.jumps} knees past 15 cm, worst ${(o.worst * 100).toFixed(1)} (before ${jumps}, ${(worst * 100).toFixed(1)})`);
  }
  assert.deepEqual(bad, []);
});

test('killed in a strafe stop (0.03-0.33 s into it), the fall holds no foot out where the side-step left it: no knee past 15 cm a 30 fps frame', () => {
  // A strafe stopping at the sim's deceleration, killed every other frame from 2 to 20 into the stop.
  // Before gait-2: 1 of 32 falls in each from 6 to 18 frames in (16.4 cm). The side-step, its trail foot
  // planted 7 cm further back and held there: 4 of 32 from 6 to 16 (19.2 cm).
  let jumps = 0;
  let worst = 0;
  const stop = (i, view) => {
    const t = (i - 60) / 60;
    view.vx = t < 0 ? SIDE : Math.max(0, SIDE - MOVE.DECEL_GROUND * t);
  };
  for (let frames = 62; frames <= 80; frames += 2) {
    for (let seed = 1; seed <= 4; seed++) {
      for (const variant of ['back', 'front', 'side', 'crumple']) {
        for (const mirror of [false, true]) {
          const step = fallAfter(seed, variant, mirror, 30, frames, stop).step;
          if (step > 0.15) jumps++;
          worst = Math.max(worst, step);
        }
      }
    }
  }
  assert.ok(jumps === 0 && worst <= 0.13, `${jumps} falls move a knee more than 15 cm in a 30 fps frame (worst ${(worst * 100).toFixed(1)} cm)`);
});

test('killed standing or crouched still, the fall holds the feet as before gait-2: no knee bends back (corpse-knees standing and crouched starts, seeds 1-40)', () => {
  // (deathHold lets a far foot go only with the hips turned to a gait: a crouch's wide stance, held as before.)
  let bentBack = 0;
  for (const flags of [0, PFLAG.CROUCHED]) {
    for (let seed = 1; seed <= 40; seed++) {
      for (const variant of ['back', 'front', 'side', 'crumple']) {
        for (const mirror of [false, true]) {
          const frames = Math.round((0.6 + seed * 0.05) * 60);
          if (fallAfter(seed, variant, mirror, 60, frames, (i, view) => ((view.vx = 0), (view.vz = 0)), flags).back > 70.5) bentBack++;
        }
      }
    }
  }
  assert.equal(bentBack, 0, `${bentBack} falls bend a knee more than 70.5 degrees off the hips' front at 60 fps`);
});

test('downed off a back-diagonal, the feet kneel on their marks: a planted foot the stride left 10 cm off steps onto it', () => {
  // (The side-step's lanes, on the turned hips, can leave a planted foot 10 cm off its kneeling mark: under
  // the 13 cm a standing foot steps from, it knelt there.)
  let worst = 0;
  for (let stopAt = 60; stopAt <= 75; stopAt += 3) {
    const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
    const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId: 'kr7' };
    for (let i = 0; i < 200; i++) {
      const moving = i < stopAt;
      view.flags = BASE | (moving ? 0 : PFLAG.DOWNED | PFLAG.CROUCHED);
      view.vx = moving ? BACK * Math.SQRT1_2 : 0;
      view.vz = moving ? BACK * Math.SQRT1_2 : 0;
      view.x += view.vx * DT;
      view.z += view.vz * DT;
      s.animator.setPose(view);
      s.animator.update(DT);
    }
    s.animator.loco.feet.forEach((f, k) => (worst = Math.max(worst, Math.hypot(f.pos.x - KNEEL[k].x, f.pos.z - KNEEL[k].z))));
    s.dispose();
  }
  assert.ok(worst <= 0.05, `a kneeling foot ${(worst * 100).toFixed(1)} cm off its mark`);
});
