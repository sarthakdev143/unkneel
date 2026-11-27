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
import { PFLAG, MOVE, TEAM, BUTTON } from '../shared/constants.js';
import { WEAPONS, WEAPON_IDS } from '../shared/weapons.js';
import { createInterpolation } from '../client/src/game/interp.js';
import { createSoldier } from '../client/src/models/character/soldier.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { B, BONE_COUNT, FOOT } from '../client/src/models/character/rig.js';
import { Pose } from '../client/src/models/character/pose.js';
import { CATCH_UP_CADENCE_MAX } from '../client/src/models/character/locomotion.js';
import { STEP_ROUND_RATE, FOOT_GAP } from '../client/src/models/character/gait.js';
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
/** [name, base speed, flags]: the sim's speeds (BACK_MULT going back, STRAFE_MULT for a pure strafe). Sprinting only goes forward. */
const STANCES = [
  ['walk', W, 0],
  ['ads', W * 0.8, PFLAG.ADS],
  ['crouch', MOVE.CROUCH_SPEED * 0.92, PFLAG.CROUCHED],
  ['sprint', MOVE.SPRINT_SPEED, PFLAG.SPRINTING],
];
const speedFor = (base, f) => base * (f < 0 ? MOVE.BACK_MULT : f === 0 ? MOVE.STRAFE_MULT : 1);
const STEADY = STANCES.flatMap(([stance, base, flags]) =>
  DIRECTIONS.filter(([, f]) => stance !== 'sprint' || f > 0).map(([dir, f, r]) => [`${stance} ${dir}`, f, r, speedFor(base, f), flags]),
);

/**
 * The gait before gait-2 (main 97defa4), measured by steadyGait below: [airborne %, footfalls per second,
 * lowest pelvis (m), worst leg-bone turn in a frame (degrees), fastest leg joint (m/s)].
 */
const BEFORE = {
  'walk fwd': [50.8, 2.965, 0.899, 21.5, 6.8], 'walk fwdR': [50.8, 2.965, 0.899, 27.8, 8.3],
  'walk right': [49.2, 2.892, 0.895, 30, 8.5], 'walk backR': [44.7, 2.824, 0.879, 27, 7],
  'walk back': [44.7, 2.824, 0.891, 30, 7.5], 'walk backL': [44.7, 2.824, 0.879, 27, 7],
  'walk left': [49.2, 2.892, 0.895, 30, 8.5], 'walk fwdL': [50.8, 2.965, 0.899, 27.8, 8.3],
  'ads fwd': [43.6, 2.769, 0.902, 18, 5.3], 'ads fwdR': [43.6, 2.769, 0.902, 21.8, 6.2],
  'ads right': [39.4, 2.687, 0.897, 25.6, 7.2], 'ads backR': [38.1, 2.617, 0.883, 27.2, 5.7],
  'ads back': [38.1, 2.617, 0.895, 26.9, 6.7], 'ads backL': [38.1, 2.617, 0.883, 27.2, 5.7],
  'ads left': [39.4, 2.687, 0.897, 25.6, 7.2], 'ads fwdL': [43.6, 2.769, 0.902, 21.8, 6.2],
  'crouch fwd': [15, 3.695, 0.518, 11.6, 5.1], 'crouch fwdR': [15, 3.695, 0.518, 12.2, 5.1],
  'crouch right': [13.1, 3.54, 0.518, 12.2, 4.8], 'crouch backR': [9.4, 3.393, 0.518, 13.7, 5.7],
  'crouch back': [9.4, 3.393, 0.518, 13.1, 5.6], 'crouch backL': [9.4, 3.393, 0.518, 13.7, 5.7],
  'crouch left': [13.1, 3.54, 0.518, 12.2, 4.8], 'crouch fwdL': [15, 3.695, 0.518, 12.2, 5.1],
  'sprint fwd': [62.2, 3.363, 0.887, 31.1, 9.1], 'sprint fwdR': [62.2, 3.363, 0.887, 35.1, 9],
  'sprint fwdL': [62.2, 3.363, 0.887, 35.1, 9],
};

/**
 * 6 s of a steady gait after 1.5 s to settle: the worst leg crossing, the share of frames with neither foot
 * in stance, footfalls per second (over the intervals between them) and the shortest and longest interval,
 * the lowest pelvis, and the worst leg-bone turn and leg-joint speed in a frame.
 */
function steadyGait(f, r, speed, flags) {
  const R = remote('kr7');
  const L = R.soldier.animator.loco;
  const prevQ = LEGS.map(() => new THREE.Quaternion());
  const prevP = LEGS.map(() => new THREE.Vector3());
  const o = { cross: 0, air: 0, frames: 0, low: Infinity, rot: 0, speed: 0, steps: 0, shortest: Infinity, longest: 0 };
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
  return o;
}

/** steadyGait of every STEADY case, measured once for the tests below. */
let steadyTable = null;
const steadyAll = () => (steadyTable ??= STEADY.map(([name, f, r, speed, flags]) => [name, steadyGait(f, r, speed, flags)]));

test("the legs never cross: in every key direction, walking, aiming, crouched and sprinting, ankles and knees stay apart in the hips' frame (30 Hz snapshots)", () => {
  // Before gait-2: 46 cm strafing, 41 aiming, 34 back-diagonally, 24 sprinting diagonally, 11 crouched.
  const bad = steadyAll().filter(([, o]) => o.cross > 0.06).map(([name, o]) => `${name} ${(o.cross * 100).toFixed(0)} cm`);
  assert.deepEqual(bad, [], `the legs cross by more than 6 cm: ${bad.join(', ')}`);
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

test('no new pops in a steady gait: no leg bone turns past 30 degrees or moves past 9 m/s in a frame where the gait before gait-2 stayed within them, nor past its own worst', () => {
  const bad = [];
  for (const [name, o] of steadyAll()) {
    const [, , , rot, speed] = BEFORE[name];
    if (o.rot > Math.max(30, rot) + 0.05) bad.push(`${name}: ${o.rot.toFixed(1)} degrees (was ${rot})`);
    if (o.speed > Math.max(9, speed) + 0.05) bad.push(`${name}: ${o.speed.toFixed(1)} m/s (was ${speed})`);
  }
  assert.deepEqual(bad, []);
});

/**
 * Transitions, each from 24 points of the stride: [name, phases, worst leg-bone turn (degrees) and fastest
 * leg joint (m/s) before gait-2, remote() options]. Phases [seconds, heading (degrees off the aim, + right),
 * base speed, flags, bot]: a bot presses the eight keys with its heading error carried (server/bots/motion.js),
 * a player the key of that heading. Turning (strafing round a target) and posed every other frame (45 m
 * and further) too.
 */
const TRANSITIONS = [
  ['strafe L -> R', [[1.5, -90, W], [1.2, 90, W]], 40.5, 10],
  ['strafe R -> L aiming', [[1.5, 90, W * 0.8, PFLAG.ADS], [1.2, -90, W * 0.8, PFLAG.ADS]], 33, 8.9],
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
];
const KEY_OF = { 0: [1, 0], 45: [1, 1], 90: [0, 1], 135: [-1, 1], 180: [-1, 0], '-45': [1, -1], '-90': [0, -1], '-135': [-1, -1] };

/** One transition from lead-in `lead` (s): over its second phase, the worst crossing, leg pop and the hips' turn rate (degrees a second). */
function transition(phases, lead, opts) {
  const R = remote('kr7', opts);
  const L = R.soldier.animator.loco;
  const prevQ = LEGS.map(() => new THREE.Quaternion());
  const prevP = LEGS.map(() => new THREE.Vector3());
  const o = { cross: 0, rot: 0, speed: 0, hipRate: 0 };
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
    const w = { cross: 0, rot: 0, speed: 0, hipRate: 0 };
    for (let k = 0; k < 24; k++) {
      const o = transition(phases, k * 0.025, opts);
      for (const key of Object.keys(w)) w[key] = Math.max(w[key], o[key]);
    }
    return [name, w, rot, speed];
  }));

test("through strafe reversals, a strafe into a backpedal and back, and the bots' back-off heading, from any point of the stride, the legs never cross (30 Hz snapshots)", () => {
  // Before gait-2: 18-91 cm (74 posed every other frame).
  const bad = transitionsAll().filter(([, w]) => w.cross > 0.06).map(([name, w]) => `${name} ${(w.cross * 100).toFixed(0)} cm`);
  assert.deepEqual(bad, [], `the legs cross by more than 6 cm: ${bad.join(', ')}`);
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

test("the hips do not flip at the bots' strafe-and-back-off heading: going from a strafe into it, or holding it, they turn smoothly", () => {
  // Before gait-2 the forward/backward switch sat on that heading (about 119 degrees, dithered between two
  // keys): the hips swung 90 degrees at up to 315 degrees a second (390 in the audit's bot replay).
  const rows = transitionsAll();
  const rate = (prefix) => rows.find(([name]) => name.startsWith(prefix))[1].hipRate;
  assert.ok(rate('bot 90 -> 119') <= 100, `strafe into the back-off heading: the hips turn at ${rate('bot 90 -> 119').toFixed(0)} degrees a second`);
  assert.ok(rate('bot 119 held') <= 15, `holding it: ${rate('bot 119 held').toFixed(0)} degrees a second`);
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
    // How far a foot's contact point moves in the soldier's frame in one frame: its step or swing, the body's
    // travel under a planted one (7 cm), and the step round (STEP_ROUND_RATE: 13 cm at most).
    L.feet.forEach((f, k) => {
      step = Math.max(step, f.pos.distanceTo(last[k]));
      last[k].copy(f.pos);
    });
    if (i > 45) cross = Math.max(cross, legCrossOf(drawnPose(s.animator.pose)));
  }
  s.dispose();
  // Not eased in, the step round took the whole 29 cm at once.
  assert.ok(step <= STEP_ROUND_RATE * DT + 0.07, `a foot moved ${(step * 100).toFixed(1)} cm in one frame`);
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
 * tools/corpse-knees.mjs's strafing start, seeded as it seeds them: a soldier strafing at 4 m/s for
 * 0.6 + seed * 0.05 s, killed into `variant`, the fall drawn at `fps` for 1.5 s. The worst bend of a knee
 * off the hips' front (degrees) and the furthest a knee moves in one frame (metres).
 */
function strafeFall(seed, variant, mirror, fps) {
  const random = Math.random;
  let n = (seed * 7919 + variant.length * 31 + (mirror ? 17 : 0)) >>> 0;
  Math.random = () => (n = (n * 1664525 + 1013904223) >>> 0) / 4294967296;
  try {
    const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
    const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 4, vy: 0, vz: 0, flags: BASE, weaponId: 'kr7' };
    for (let i = 0, k = Math.round((0.6 + seed * 0.05) * 60); i < k; i++) {
      view.x += 4 * DT;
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

test('killed in the flight of a side-step, a soldier falls as it did before gait-2: a foot in the air is not held there (corpse-knees strafing starts, seeds 1-40)', () => {
  // A foot is held where it was at death only as much as it was in stance (animator.js deathHold): held in
  // mid-air (15 cm up, between the side-step's two flights) the knee dropped when the fall let go of it.
  // Before gait-2: no knee bent past 70.5 degrees off the hips' front at 60 fps, 2 falls with a knee moving
  // more than 15 cm in a 30 fps frame (worst 18.9). With the side-step and the old height rule: 3 and 10
  // (19.8); a swinging foot not held: 0 and 3 (19.8); and a foot rolling off its toes held less: 0 and 0 (14.3).
  let bentBack = 0;
  let jumps = 0;
  let worst = 0;
  for (let seed = 1; seed <= 40; seed++) {
    for (const variant of ['back', 'front', 'side', 'crumple']) {
      for (const mirror of [false, true]) {
        if (strafeFall(seed, variant, mirror, 60).back > 70.5) bentBack++;
        const step = strafeFall(seed, variant, mirror, 30).step;
        if (step > 0.15) jumps++;
        worst = Math.max(worst, step);
      }
    }
  }
  assert.equal(bentBack, 0, `${bentBack} falls bend a knee more than 70.5 degrees off the hips' front at 60 fps`);
  assert.ok(jumps <= 2 && worst <= 0.189 + 1e-3, `${jumps} falls move a knee more than 15 cm in a 30 fps frame (worst ${(worst * 100).toFixed(1)} cm)`);
});
