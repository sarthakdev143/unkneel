// gait-2 review 5 (toggles and the deaths after them; the steady, crouch-spam and held cases are in
// characters-gait-lab.test.js): remote soldiers driven by the real sim (stepPlayer on a flat pad, buttons in), 30 Hz
// snapshots through the client's own createInterpolation (40 ms link), the real animator, at 60 fps, 30 fps
// (soldiers past 45 m) and an uneven 20-40 fps: the review's lab (gaitlab.mjs), against the gait before
// gait-2 (main 97defa4, measured by the same lab: the pinned tables below).
//   - steady ways of going at 30 fps and uneven frame times (the trail foot landed with the step round's
//     offset wherever its easing had got to: the pelvis dropped up to 13 cm walking back off diagonally);
//   - ADS and crouch toggled while strafing, backing off diagonally and at the bots' 119-degree heading (the
//     side-step's switch popped the legs at 11-15 m/s and dropped the pelvis to 0.71 m);
//   - crouch spammed every 0.2-0.6 s; held up below the flags' speed; deaths just after a toggle.
// Per case: the lowest pelvis, the share of frames a level ray at the drawn head misses HEAD (or scores the
// TORSO), the fastest leg joint (m/s) and the most a leg bone turns in a frame (degrees): no worse than main's
// (joints within 9 m/s and 30 degrees where main stayed within them).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PFLAG, TEAM, ZONE, BUTTON, DT, SNAPSHOT_EVERY, KNIFE_SLOT } from '../shared/constants.js';
import { heldWeaponWireIndex } from '../shared/weapons.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { rayVsPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { createPlayerState, resetForSpawn, createInputCmd, createSimOut, resetSimOut, heldWeaponId, playerFlags } from '../shared/playerState.js';
import { createInterpolation } from '../client/src/game/interp.js';
import { createSoldier } from '../client/src/models/character/soldier.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { B, BONE_COUNT } from '../client/src/models/character/rig.js';
import { Pose } from '../client/src/models/character/pose.js';
import { createMotion, moveButtons } from '../server/bots/motion.js';

const RAD = 180 / Math.PI;
const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' }).dispose();
const LEGS = [B.THIGH_L, B.SHIN_L, B.FOOT_L, B.THIGH_R, B.SHIN_R, B.FOOT_R];
const mb = new MapBuilder({ id: 'r5_pad', name: 'Pad', blurb: 'Flat pad.' });
mb.bounds([-400, -0.5, -400], [400, 12, 400]);
mb.ground('concrete');
mb.seal();
const world = createWorld(mb.finish({ minTeamSpawns: 0, minFfaSpawns: 0 }));

function seeded(seed) {
  let n = seed >>> 0;
  return () => (n = (n * 1664525 + 1013904223) >>> 0) / 4294967296;
}
const DIRS = { fwd: [1, 0], fwdR: [1, 1], right: [0, 1], backR: [-1, 1], back: [-1, 0], backL: [-1, -1], left: [0, -1], fwdL: [1, -1] };
const keys = (f, r) => (f > 0 ? BUTTON.FORWARD : 0) | (f < 0 ? BUTTON.BACK : 0) | (r > 0 ? BUTTON.RIGHT : 0) | (r < 0 ? BUTTON.LEFT : 0);
const STANCES = { walk: 0, ads: BUTTON.ADS, crouch: BUTTON.CROUCH, crouchads: BUTTON.CROUCH | BUTTON.ADS };

/**
 * One remote soldier: the sim stepped at 60 Hz from buttons, a snapshot every SNAPSHOT_EVERY ticks arriving
 * 40 ms later, the client's interpolation and the animator at whatever frame times are given.
 */
function rig(weapon) {
  const knife = weapon === 'knife';
  const st = createPlayerState(1);
  st.team = TEAM.ALPHA;
  resetForSpawn(st, 0, 0, 0, 0, { primary: knife ? 'kr7' : weapon, secondary: weapon === 'p9' ? 'judge' : 'p9', tactical: 'flash' });
  st.spawnProt = 0;
  const cmd = createInputCmd();
  cmd.yaw = 0;
  cmd.slot = knife ? KNIFE_SLOT : 0;
  const out = createSimOut();
  const soldier = createSoldier(env, { team: TEAM.ALPHA, weaponId: knife ? 'knife' : weapon });
  const interp = createInterpolation({ isEnemy: () => true, getPlayerInfo: () => null });
  const hist = [];
  const queue = [];
  let simT = 10000;
  let now = simT;
  let tick = 0;
  let acc = 0;
  let view = null;
  let after = null;
  const pushSnap = () => {
    const snap = { time: simT, players: [{ id: 1, x: st.x, y: st.y, z: st.z, yaw: st.yaw, pitch: 0, flags: playerFlags(st, false), weapon: heldWeaponWireIndex(heldWeaponId(st)), health: 100, lean: st.lean }], events: [] };
    queue.push({ snap, arrive: simT + 40 });
  };
  const simTick = (buttons) => {
    cmd.buttons = buttons;
    cmd.seq++;
    resetSimOut(out);
    const px = st.x;
    const pz = st.z;
    stepPlayer(st, cmd, world, DT, out);
    if (after) after(st, px, pz);
    simT += DT * 1000;
    tick++;
    hist.push({ t: simT, x: st.x, y: st.y, z: st.z, c: st.crouchT, yaw: st.yaw });
    if (hist.length > 400) hist.shift();
    if (tick % SNAPSHOT_EVERY === 0) pushSnap();
  };
  for (let i = 0; i < 60; i++) simTick(0);
  now = simT;
  while (queue.length) interp.push(queue.shift().snap, now);
  view = interp.update(now - interp.updateDelay(0), 0).find((v) => v.id === 1);
  soldier.animator.setPose(view);
  soldier.animator.reset();
  const body = { x: 0, y: 0, z: 0, c: 0, yaw: 0 };
  const bodyAt = (t) => {
    let i = hist.length - 1;
    while (i > 0 && hist[i].t > t) i--;
    const a = hist[i];
    const b = hist[i + 1] || a;
    const k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    body.x = a.x + (b.x - a.x) * k;
    body.y = a.y + (b.y - a.y) * k;
    body.z = a.z + (b.z - a.z) * k;
    body.c = a.c + (b.c - a.c) * k;
    body.yaw = a.yaw;
    return body;
  };
  let renderTime = 0;
  const frame = (dt, buttons) => {
    acc += dt;
    while (acc >= DT - 1e-12) {
      acc -= DT;
      simTick(typeof buttons === 'function' ? buttons(st) : buttons);
    }
    now += dt * 1000;
    while (queue.length && queue[0].arrive <= now) {
      const q = queue.shift();
      interp.push(q.snap, q.arrive);
    }
    renderTime = now - interp.updateDelay(dt);
    view = interp.update(renderTime, dt).find((v) => v.id === 1) || view;
    soldier.animator.setPose(view);
    soldier.animator.update(dt);
  };
  return { st, soldier, frame, bodyAt, setAfter: (fn) => (after = fn), get renderTime() { return renderTime; }, get loco() { return soldier.animator.loco; } };
}

const drawn = new Pose();
function drawnPose(pose) {
  for (let i = 0; i < BONE_COUNT; i++) drawn.lq[i].copy(pose.lq[i]);
  drawn.pelvis.copy(pose.pelvis);
  drawn.fkRange(0, BONE_COUNT - 1);
  return drawn;
}
const _head = new THREE.Vector3();
const _hit = createPlayerHit();
const angleStep = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * RAD;

/** A per-frame meter of the drawn pose: worst-of over the frames it is told to count. */
function meter(R) {
  const prevQ = LEGS.map(() => new THREE.Quaternion());
  const prevP = LEGS.map(() => new THREE.Vector3());
  let have = false;
  const o = { frames: 0, low: Infinity, notHead: 0, torso: 0, rot: 0, speed: 0, flips: 0, mid: 0 };
  let lastOn = null;
  const L = R.loco;
  return {
    o,
    tick(dt, count = true) {
      const P = drawnPose(R.soldier.animator.pose);
      if (count) {
        o.frames++;
        o.low = Math.min(o.low, P.pelvis.y);
        R.soldier.object.updateMatrixWorld(true);
        R.soldier.anchors.head.getWorldPosition(_head);
        const body = R.bodyAt(R.renderTime);
        if (rayVsPlayer(body.x - 5, _head.y, body.z, 1, 0, 0, 10, body.x, body.y, body.z, body.c, _hit, body.yaw, 0)) {
          if (_hit.zone !== ZONE.HEAD) o.notHead++;
          if (_hit.zone === ZONE.TORSO) o.torso++;
        } else o.notHead++;
        if (L.stepW > 0.1 && L.stepW < 0.9) o.mid++;
        if (lastOn !== null && L.sideOn !== lastOn) o.flips++;
        lastOn = L.sideOn;
        if (have) {
          LEGS.forEach((b, j) => {
            o.rot = Math.max(o.rot, angleStep(P.lq[b], prevQ[j]));
            o.speed = Math.max(o.speed, P.mp[b].distanceTo(prevP[j]) / dt);
          });
        }
      }
      LEGS.forEach((b, j) => {
        prevQ[j].copy(P.lq[b]);
        prevP[j].copy(P.mp[b]);
      });
      have = true;
      return P;
    },
  };
}
const pct = (n, of) => (100 * n) / Math.max(1, of);

/** A steady way of going (the lab's steady mode): 1.5 s to settle, then 6 s measured. */
function steady(weapon, stance, dir, schedule) {
  const [f, r] = DIRS[dir];
  const R = rig(weapon);
  const M = meter(R);
  const b = keys(f, r) | STANCES[stance];
  const srnd = seeded(weapon.length * 131 + stance.length * 17 + dir.length * 7 + f * 3 + r);
  const fdt = () => (schedule === 'stutter' ? 1 / 40 + srnd() * (1 / 20 - 1 / 40) : schedule === '30' ? 1 / 30 : 1 / 60);
  let t = 0;
  while (t < 7.5) {
    const dt = fdt();
    R.frame(dt, b);
    M.tick(dt, t >= 1.5);
    t += dt;
  }
  R.soldier.dispose();
  return M.o;
}

/** A toggle (the lab's toggle mode): a way of going for 1.5 s + lead, a button held 1.5 s, then 1.2 s more. */
function toggleRun({ weapon, dir, heading = null, toggle }, lead, schedule, seed) {
  const R = rig(weapon);
  const M = meter(R);
  const motion = createMotion();
  const rnd = seeded(seed);
  const move = (st) => {
    if (heading === null) return keys(...DIRS[dir]);
    const a = (heading * Math.PI) / 180;
    const s = Math.sin(st.yaw);
    const c = Math.cos(st.yaw);
    return moveButtons(motion, st.yaw, -s * Math.cos(a) + c * Math.sin(a), -c * Math.cos(a) - s * Math.sin(a));
  };
  const t1 = 1.5 + lead;
  const t2 = t1 + 1.5;
  let t = 0;
  while (t < t2 + 1.2) {
    const dt = schedule === 'stutter' ? 1 / 40 + rnd() * (1 / 20 - 1 / 40) : 1 / 60;
    const on = t >= t1 && t < t2;
    R.frame(dt, (st) => move(st) | (on ? toggle : 0));
    t += dt;
    M.tick(dt, t >= t1 - 0.1);
  }
  R.soldier.dispose();
  return M.o;
}
function toggle(c, schedule) {
  const w = { low: Infinity, rot: 0, speed: 0, notHead: 0, torso: 0 };
  for (let k = 0; k < 24; k++) {
    const o = toggleRun(c, k * 0.025, schedule, 1000 + k * 7 + c.name.length);
    w.low = Math.min(w.low, o.low);
    w.rot = Math.max(w.rot, o.rot);
    w.speed = Math.max(w.speed, o.speed);
    w.notHead += pct(o.notHead, o.frames) / 24;
    w.torso += pct(o.torso, o.frames) / 24;
  }
  return w;
}

/** The pinned measures against main's: [lowest pelvis, not-HEAD %, TORSO %, fastest joint m/s, most degrees a frame]. */
function worse(name, o, [low, notHead, torso, speed, rot], into) {
  const n = (x) => (x === undefined ? 0 : x);
  if (o.low < low - 0.002) into.push(`${name}: the pelvis down to ${o.low.toFixed(3)} m (main ${low})`);
  const nh = o.frames ? pct(o.notHead, o.frames) : o.notHead;
  const to = o.frames ? pct(o.torso, o.frames) : o.torso;
  if (nh > n(notHead) + 0.15) into.push(`${name}: the head ray misses HEAD in ${nh.toFixed(1)} % (main ${notHead})`);
  if (to > n(torso) + 0.15) into.push(`${name}: the head ray scores the torso in ${to.toFixed(1)} % (main ${torso})`);
  if (o.speed > Math.max(9, speed) + 0.05) into.push(`${name}: a leg joint at ${o.speed.toFixed(1)} m/s (main ${speed})`);
  if (o.rot > Math.max(30, rot) + 0.05) into.push(`${name}: a leg bone turns ${o.rot.toFixed(1)} degrees a frame (main ${rot})`);
}

/** Main's toggles (gaitlab toggle, and --extra for the judge, the knife, the bulwark and the vesper crouching): worst over 24 lead-ins, at 60 fps and at uneven frame times: 116 rows. */
const TOGGLES = {
  'kr7 right ADS|60': [0.895, 0, 0, 7.8, 27.2],
  'kr7 left ADS|60': [0.895, 0, 0, 7.8, 27.2],
  'kr7 backR ADS|60': [0.879, 0, 0, 8.4, 33.1],
  'kr7 fwdR ADS|60': [0.899, 0, 0, 9.7, 33.6],
  'kr7 bot119 ADS|60': [0.878, 0, 0, 8.1, 32.4],
  'kr7 bot-119 ADS|60': [0.878, 0, 0, 8.1, 32.4],
  'warden right ADS|60': [0.895, 0, 0, 8.4, 30.1],
  'warden left ADS|60': [0.895, 0, 0, 8.4, 30.1],
  'warden backR ADS|60': [0.881, 0, 0, 7.9, 38.2],
  'warden fwdR ADS|60': [0.899, 0, 0, 7.8, 26.9],
  'warden bot119 ADS|60': [0.878, 0, 0, 7.8, 37.4],
  'warden bot-119 ADS|60': [0.878, 0, 0, 7.8, 37.4],
  'hammer right ADS|60': [0.896, 0, 0, 7.5, 26.3],
  'hammer left ADS|60': [0.896, 0, 0, 7.5, 26.3],
  'hammer backR ADS|60': [0.878, 0, 0, 7.1, 29.4],
  'hammer fwdR ADS|60': [0.899, 0, 0, 9.4, 32.5],
  'hammer bot119 ADS|60': [0.877, 0, 0, 8.4, 32],
  'hammer bot-119 ADS|60': [0.877, 0, 0, 8.4, 32],
  'bulwark right ADS|60': [0.897, 0, 0, 7.7, 30.1],
  'bulwark left ADS|60': [0.897, 0, 0, 7.7, 30.1],
  'bulwark backR ADS|60': [0.883, 0, 0, 8.1, 35.2],
  'bulwark fwdR ADS|60': [0.901, 0, 0, 7.4, 26.2],
  'bulwark bot119 ADS|60': [0.874, 0, 0, 7.8, 37.4],
  'bulwark bot-119 ADS|60': [0.874, 0, 0, 7.8, 37.4],
  'longbow right ADS|60': [0.883, 0, 0, 8.3, 29.8],
  'longbow left ADS|60': [0.883, 0, 0, 8.3, 29.8],
  'longbow backR ADS|60': [0.834, 0, 0, 8.3, 32.6],
  'longbow fwdR ADS|60': [0.896, 0, 0, 8.7, 29.9],
  'longbow bot119 ADS|60': [0.842, 0, 0, 8.9, 35.5],
  'longbow bot-119 ADS|60': [0.842, 0, 0, 8.9, 35.5],
  'vesper right ADS|60': [0.895, 0, 0, 9.3, 32.8],
  'vesper left ADS|60': [0.895, 0, 0, 9.3, 32.8],
  'vesper backR ADS|60': [0.878, 0, 0, 7.6, 30.2],
  'vesper fwdR ADS|60': [0.899, 0, 0, 10, 34.5],
  'vesper bot119 ADS|60': [0.877, 0, 0, 8, 32.1],
  'vesper bot-119 ADS|60': [0.877, 0, 0, 8, 32.1],
  'p9 right ADS|60': [0.896, 0, 0, 9.4, 33.1],
  'p9 left ADS|60': [0.896, 0, 0, 9.4, 33.1],
  'p9 backR ADS|60': [0.877, 0, 0, 7.9, 31.2],
  'p9 fwdR ADS|60': [0.899, 0, 0, 9.8, 33.8],
  'p9 bot119 ADS|60': [0.877, 0, 0, 7.8, 30.7],
  'p9 bot-119 ADS|60': [0.877, 0, 0, 7.8, 30.7],
  'kr7 right CROUCH|60': [0.518, 2.1, 0, 9.7, 35.8],
  'kr7 backR CROUCH|60': [0.518, 2.5, 0, 10.9, 39.9],
  'kr7 fwdR CROUCH|60': [0.518, 1.9, 0.4, 9.7, 32.6],
  'kr7 bot119 CROUCH|60': [0.517, 2.4, 0, 10.7, 37.5],
  'kr7 right ADS|stutter': [0.897, 0, 0, 6.9, 59.5],
  'kr7 left ADS|stutter': [0.896, 0, 0, 7, 56.5],
  'kr7 backR ADS|stutter': [0.884, 0, 0, 6.5, 62],
  'kr7 fwdR ADS|stutter': [0.899, 0, 0, 7.3, 65.4],
  'kr7 bot119 ADS|stutter': [0.882, 0, 0, 6.4, 61.2],
  'kr7 bot-119 ADS|stutter': [0.883, 0, 0, 6.7, 61],
  'warden right ADS|stutter': [0.897, 0, 0, 6.7, 55.7],
  'warden left ADS|stutter': [0.898, 0, 0, 7.2, 57.6],
  'warden backR ADS|stutter': [0.884, 0, 0, 6.9, 61.3],
  'warden fwdR ADS|stutter': [0.899, 0, 0, 7.4, 57.1],
  'warden bot119 ADS|stutter': [0.885, 0, 0, 6.6, 57.8],
  'warden bot-119 ADS|stutter': [0.885, 0, 0, 7, 58.1],
  'hammer right ADS|stutter': [0.897, 0, 0, 7, 61.1],
  'hammer left ADS|stutter': [0.896, 0, 0, 6.5, 59.3],
  'hammer backR ADS|stutter': [0.883, 0, 0, 6.5, 59.5],
  'hammer fwdR ADS|stutter': [0.899, 0, 0, 7.5, 57.1],
  'hammer bot119 ADS|stutter': [0.883, 0, 0, 7.1, 61.1],
  'hammer bot-119 ADS|stutter': [0.884, 0, 0, 6.3, 57.5],
  'bulwark right ADS|stutter': [0.897, 0, 0, 5.8, 53.8],
  'bulwark left ADS|stutter': [0.899, 0, 0, 6.6, 52.5],
  'bulwark backR ADS|stutter': [0.883, 0, 0, 6.4, 55.2],
  'bulwark fwdR ADS|stutter': [0.901, 0, 0, 6.6, 58.9],
  'bulwark bot119 ADS|stutter': [0.884, 0, 0, 6, 58.5],
  'bulwark bot-119 ADS|stutter': [0.882, 0, 0, 6.1, 56.5],
  'longbow right ADS|stutter': [0.885, 0, 0, 6.2, 53.2],
  'longbow left ADS|stutter': [0.889, 0, 0, 6, 52],
  'longbow backR ADS|stutter': [0.817, 0.1, 0.1, 6.4, 58.4],
  'longbow fwdR ADS|stutter': [0.899, 0, 0, 6.8, 59.4],
  'longbow bot119 ADS|stutter': [0.854, 0, 0, 6.9, 60.2],
  'longbow bot-119 ADS|stutter': [0.837, 0, 0, 6.4, 57.4],
  'vesper right ADS|stutter': [0.898, 0, 0, 7.6, 58.4],
  'vesper left ADS|stutter': [0.897, 0, 0, 7.1, 58.8],
  'vesper backR ADS|stutter': [0.88, 0, 0, 6.5, 61.2],
  'vesper fwdR ADS|stutter': [0.899, 0, 0, 7.5, 57.9],
  'vesper bot119 ADS|stutter': [0.883, 0, 0, 6.7, 60.4],
  'vesper bot-119 ADS|stutter': [0.882, 0, 0, 6.9, 62.5],
  'p9 right ADS|stutter': [0.898, 0, 0, 7.3, 62.2],
  'p9 left ADS|stutter': [0.897, 0, 0, 7.4, 59.9],
  'p9 backR ADS|stutter': [0.88, 0, 0, 6.9, 62.6],
  'p9 fwdR ADS|stutter': [0.899, 0, 0, 8, 58.1],
  'p9 bot119 ADS|stutter': [0.88, 0, 0, 6.8, 61.4],
  'p9 bot-119 ADS|stutter': [0.879, 0, 0, 6.7, 62.5],
  'kr7 right CROUCH|stutter': [0.518, 0.8, 0, 9.9, 73.6],
  'kr7 backR CROUCH|stutter': [0.518, 1.4, 0, 8.4, 70.4],
  'kr7 fwdR CROUCH|stutter': [0.518, 0.4, 0, 9.9, 81],
  'kr7 bot119 CROUCH|stutter': [0.518, 1.2, 0.1, 8.8, 77.8],
  'judge right ADS|60': [0.895, 0, 0, 9.3, 32.9],
  'judge backR ADS|60': [0.877, 0, 0, 7.7, 30.6],
  'judge bot119 ADS|60': [0.877, 0, 0, 8, 32.1],
  'knife right CROUCH|60': [0.518, 2.4, 0.1, 9.9, 37.9],
  'knife backR CROUCH|60': [0.517, 2.6, 0, 10.9, 40.4],
  'knife bot119 CROUCH|60': [0.518, 2.7, 0, 11, 40.1],
  'bulwark right CROUCH|60': [0.518, 2.2, 0, 9.1, 40.9],
  'bulwark backR CROUCH|60': [0.518, 2.5, 0, 8.8, 38],
  'bulwark bot119 CROUCH|60': [0.518, 2.4, 0, 9.1, 36.6],
  'vesper right CROUCH|60': [0.518, 2.3, 0.1, 9.4, 35.6],
  'vesper backR CROUCH|60': [0.518, 2.7, 0, 10.8, 38.8],
  'vesper bot119 CROUCH|60': [0.517, 2.5, 0, 11.3, 41.3],
  'judge right ADS|stutter': [0.897, 0, 0, 7.1, 58.8],
  'judge backR ADS|stutter': [0.881, 0, 0, 6.8, 60.6],
  'judge bot119 ADS|stutter': [0.881, 0, 0, 6.8, 60.4],
  'knife right CROUCH|stutter': [0.518, 0.9, 0, 9, 77.9],
  'knife backR CROUCH|stutter': [0.518, 1.3, 0, 8.1, 84.4],
  'knife bot119 CROUCH|stutter': [0.517, 1.3, 0, 8.8, 82.4],
  'bulwark right CROUCH|stutter': [0.518, 0.8, 0, 8.8, 71.7],
  'bulwark backR CROUCH|stutter': [0.518, 1.1, 0, 7.8, 76.2],
  'bulwark bot119 CROUCH|stutter': [0.518, 1.2, 0, 8.3, 71.9],
  'vesper right CROUCH|stutter': [0.518, 1, 0, 8.3, 75.7],
  'vesper backR CROUCH|stutter': [0.518, 1.4, 0, 8.5, 73.2],
  'vesper bot119 CROUCH|stutter': [0.518, 1.3, 0.1, 9.6, 69.6],
};
const TOGGLE_CASES = {
  'kr7 right ADS': { weapon: 'kr7', dir: 'right', toggle: BUTTON.ADS },
  'kr7 left ADS': { weapon: 'kr7', dir: 'left', toggle: BUTTON.ADS },
  'kr7 backR ADS': { weapon: 'kr7', dir: 'backR', toggle: BUTTON.ADS },
  'kr7 fwdR ADS': { weapon: 'kr7', dir: 'fwdR', toggle: BUTTON.ADS },
  'kr7 bot119 ADS': { weapon: 'kr7', heading: 119, toggle: BUTTON.ADS },
  'kr7 bot-119 ADS': { weapon: 'kr7', heading: -119, toggle: BUTTON.ADS },
  'warden right ADS': { weapon: 'warden', dir: 'right', toggle: BUTTON.ADS },
  'warden left ADS': { weapon: 'warden', dir: 'left', toggle: BUTTON.ADS },
  'warden backR ADS': { weapon: 'warden', dir: 'backR', toggle: BUTTON.ADS },
  'warden fwdR ADS': { weapon: 'warden', dir: 'fwdR', toggle: BUTTON.ADS },
  'warden bot119 ADS': { weapon: 'warden', heading: 119, toggle: BUTTON.ADS },
  'warden bot-119 ADS': { weapon: 'warden', heading: -119, toggle: BUTTON.ADS },
  'hammer right ADS': { weapon: 'hammer', dir: 'right', toggle: BUTTON.ADS },
  'hammer left ADS': { weapon: 'hammer', dir: 'left', toggle: BUTTON.ADS },
  'hammer backR ADS': { weapon: 'hammer', dir: 'backR', toggle: BUTTON.ADS },
  'hammer fwdR ADS': { weapon: 'hammer', dir: 'fwdR', toggle: BUTTON.ADS },
  'hammer bot119 ADS': { weapon: 'hammer', heading: 119, toggle: BUTTON.ADS },
  'hammer bot-119 ADS': { weapon: 'hammer', heading: -119, toggle: BUTTON.ADS },
  'bulwark right ADS': { weapon: 'bulwark', dir: 'right', toggle: BUTTON.ADS },
  'bulwark left ADS': { weapon: 'bulwark', dir: 'left', toggle: BUTTON.ADS },
  'bulwark backR ADS': { weapon: 'bulwark', dir: 'backR', toggle: BUTTON.ADS },
  'bulwark fwdR ADS': { weapon: 'bulwark', dir: 'fwdR', toggle: BUTTON.ADS },
  'bulwark bot119 ADS': { weapon: 'bulwark', heading: 119, toggle: BUTTON.ADS },
  'bulwark bot-119 ADS': { weapon: 'bulwark', heading: -119, toggle: BUTTON.ADS },
  'longbow right ADS': { weapon: 'longbow', dir: 'right', toggle: BUTTON.ADS },
  'longbow left ADS': { weapon: 'longbow', dir: 'left', toggle: BUTTON.ADS },
  'longbow backR ADS': { weapon: 'longbow', dir: 'backR', toggle: BUTTON.ADS },
  'longbow fwdR ADS': { weapon: 'longbow', dir: 'fwdR', toggle: BUTTON.ADS },
  'longbow bot119 ADS': { weapon: 'longbow', heading: 119, toggle: BUTTON.ADS },
  'longbow bot-119 ADS': { weapon: 'longbow', heading: -119, toggle: BUTTON.ADS },
  'vesper right ADS': { weapon: 'vesper', dir: 'right', toggle: BUTTON.ADS },
  'vesper left ADS': { weapon: 'vesper', dir: 'left', toggle: BUTTON.ADS },
  'vesper backR ADS': { weapon: 'vesper', dir: 'backR', toggle: BUTTON.ADS },
  'vesper fwdR ADS': { weapon: 'vesper', dir: 'fwdR', toggle: BUTTON.ADS },
  'vesper bot119 ADS': { weapon: 'vesper', heading: 119, toggle: BUTTON.ADS },
  'vesper bot-119 ADS': { weapon: 'vesper', heading: -119, toggle: BUTTON.ADS },
  'p9 right ADS': { weapon: 'p9', dir: 'right', toggle: BUTTON.ADS },
  'p9 left ADS': { weapon: 'p9', dir: 'left', toggle: BUTTON.ADS },
  'p9 backR ADS': { weapon: 'p9', dir: 'backR', toggle: BUTTON.ADS },
  'p9 fwdR ADS': { weapon: 'p9', dir: 'fwdR', toggle: BUTTON.ADS },
  'p9 bot119 ADS': { weapon: 'p9', heading: 119, toggle: BUTTON.ADS },
  'p9 bot-119 ADS': { weapon: 'p9', heading: -119, toggle: BUTTON.ADS },
  'kr7 right CROUCH': { weapon: 'kr7', dir: 'right', toggle: BUTTON.CROUCH },
  'kr7 backR CROUCH': { weapon: 'kr7', dir: 'backR', toggle: BUTTON.CROUCH },
  'kr7 fwdR CROUCH': { weapon: 'kr7', dir: 'fwdR', toggle: BUTTON.CROUCH },
  'kr7 bot119 CROUCH': { weapon: 'kr7', heading: 119, toggle: BUTTON.CROUCH },
  'judge right ADS': { weapon: 'judge', dir: 'right', toggle: BUTTON.ADS },
  'judge backR ADS': { weapon: 'judge', dir: 'backR', toggle: BUTTON.ADS },
  'judge bot119 ADS': { weapon: 'judge', heading: 119, toggle: BUTTON.ADS },
  'knife right CROUCH': { weapon: 'knife', dir: 'right', toggle: BUTTON.CROUCH },
  'knife backR CROUCH': { weapon: 'knife', dir: 'backR', toggle: BUTTON.CROUCH },
  'knife bot119 CROUCH': { weapon: 'knife', heading: 119, toggle: BUTTON.CROUCH },
  'bulwark right CROUCH': { weapon: 'bulwark', dir: 'right', toggle: BUTTON.CROUCH },
  'bulwark backR CROUCH': { weapon: 'bulwark', dir: 'backR', toggle: BUTTON.CROUCH },
  'bulwark bot119 CROUCH': { weapon: 'bulwark', heading: 119, toggle: BUTTON.CROUCH },
  'vesper right CROUCH': { weapon: 'vesper', dir: 'right', toggle: BUTTON.CROUCH },
  'vesper backR CROUCH': { weapon: 'vesper', dir: 'backR', toggle: BUTTON.CROUCH },
  'vesper bot119 CROUCH': { weapon: 'vesper', heading: 119, toggle: BUTTON.CROUCH },
};
/** Main's deaths after a toggle (gaitlab death): [falls of 32 with a knee past 15 cm a 30 fps frame (7.5 at 60), worst (m)]: 132 rows. */
const DEATHS = {
  'kr7 right ADS +0.05s|30': [0, 0.128],
  'kr7 right ADS +0.05s|60': [4, 0.086],
  'kr7 right ADS +0.1s|30': [0, 0.125],
  'kr7 right ADS +0.1s|60': [6, 0.086],
  'kr7 right ADS +0.15s|30': [0, 0.125],
  'kr7 right ADS +0.15s|60': [4, 0.085],
  'kr7 right ADS +0.2s|30': [0, 0.137],
  'kr7 right ADS +0.2s|60': [5, 0.082],
  'kr7 right ADS +0.3s|30': [0, 0.136],
  'kr7 right ADS +0.3s|60': [6, 0.08],
  'kr7 right ADS +0.4s|30': [0, 0.149],
  'kr7 right ADS +0.4s|60': [7, 0.087],
  'kr7 backR ADS +0.05s|30': [0, 0.127],
  'kr7 backR ADS +0.05s|60': [7, 0.086],
  'kr7 backR ADS +0.1s|30': [0, 0.13],
  'kr7 backR ADS +0.1s|60': [5, 0.086],
  'kr7 backR ADS +0.15s|30': [0, 0.136],
  'kr7 backR ADS +0.15s|60': [5, 0.086],
  'kr7 backR ADS +0.2s|30': [0, 0.123],
  'kr7 backR ADS +0.2s|60': [7, 0.09],
  'kr7 backR ADS +0.3s|30': [1, 0.224],
  'kr7 backR ADS +0.3s|60': [4, 0.113],
  'kr7 backR ADS +0.4s|30': [1, 0.225],
  'kr7 backR ADS +0.4s|60': [5, 0.113],
  'kr7 left ADS +0.05s|30': [0, 0.124],
  'kr7 left ADS +0.05s|60': [5, 0.087],
  'kr7 left ADS +0.1s|30': [0, 0.129],
  'kr7 left ADS +0.1s|60': [5, 0.086],
  'kr7 left ADS +0.15s|30': [0, 0.13],
  'kr7 left ADS +0.15s|60': [7, 0.086],
  'kr7 left ADS +0.2s|30': [0, 0.133],
  'kr7 left ADS +0.2s|60': [6, 0.097],
  'kr7 left ADS +0.3s|30': [0, 0.123],
  'kr7 left ADS +0.3s|60': [6, 0.086],
  'kr7 left ADS +0.4s|30': [0, 0.149],
  'kr7 left ADS +0.4s|60': [6, 0.086],
  'warden right ADS +0.05s|30': [0, 0.139],
  'warden right ADS +0.05s|60': [4, 0.086],
  'warden right ADS +0.1s|30': [0, 0.14],
  'warden right ADS +0.1s|60': [6, 0.088],
  'warden right ADS +0.15s|30': [0, 0.13],
  'warden right ADS +0.15s|60': [5, 0.085],
  'warden right ADS +0.2s|30': [0, 0.147],
  'warden right ADS +0.2s|60': [5, 0.081],
  'warden right ADS +0.3s|30': [0, 0.125],
  'warden right ADS +0.3s|60': [7, 0.083],
  'warden right ADS +0.4s|30': [1, 0.162],
  'warden right ADS +0.4s|60': [5, 0.085],
  'warden backR ADS +0.05s|30': [1, 0.15],
  'warden backR ADS +0.05s|60': [7, 0.1],
  'warden backR ADS +0.1s|30': [0, 0.144],
  'warden backR ADS +0.1s|60': [5, 0.086],
  'warden backR ADS +0.15s|30': [0, 0.125],
  'warden backR ADS +0.15s|60': [6, 0.086],
  'warden backR ADS +0.2s|30': [0, 0.131],
  'warden backR ADS +0.2s|60': [4, 0.083],
  'warden backR ADS +0.3s|30': [1, 0.171],
  'warden backR ADS +0.3s|60': [6, 0.112],
  'warden backR ADS +0.4s|30': [1, 0.158],
  'warden backR ADS +0.4s|60': [6, 0.11],
  'warden left ADS +0.05s|30': [0, 0.133],
  'warden left ADS +0.05s|60': [5, 0.083],
  'warden left ADS +0.1s|30': [0, 0.136],
  'warden left ADS +0.1s|60': [5, 0.087],
  'warden left ADS +0.15s|30': [0, 0.136],
  'warden left ADS +0.15s|60': [6, 0.086],
  'warden left ADS +0.2s|30': [0, 0.144],
  'warden left ADS +0.2s|60': [5, 0.086],
  'warden left ADS +0.3s|30': [0, 0.127],
  'warden left ADS +0.3s|60': [6, 0.086],
  'warden left ADS +0.4s|30': [0, 0.143],
  'warden left ADS +0.4s|60': [7, 0.087],
  'bulwark right ADS +0.05s|30': [0, 0.132],
  'bulwark right ADS +0.05s|60': [5, 0.086],
  'bulwark right ADS +0.1s|30': [0, 0.132],
  'bulwark right ADS +0.1s|60': [4, 0.086],
  'bulwark right ADS +0.15s|30': [0, 0.131],
  'bulwark right ADS +0.15s|60': [5, 0.088],
  'bulwark right ADS +0.2s|30': [0, 0.132],
  'bulwark right ADS +0.2s|60': [6, 0.085],
  'bulwark right ADS +0.3s|30': [0, 0.131],
  'bulwark right ADS +0.3s|60': [4, 0.084],
  'bulwark right ADS +0.4s|30': [0, 0.137],
  'bulwark right ADS +0.4s|60': [7, 0.082],
  'bulwark backR ADS +0.05s|30': [1, 0.15],
  'bulwark backR ADS +0.05s|60': [7, 0.086],
  'bulwark backR ADS +0.1s|30': [1, 0.156],
  'bulwark backR ADS +0.1s|60': [7, 0.101],
  'bulwark backR ADS +0.15s|30': [0, 0.128],
  'bulwark backR ADS +0.15s|60': [6, 0.086],
  'bulwark backR ADS +0.2s|30': [0, 0.134],
  'bulwark backR ADS +0.2s|60': [5, 0.086],
  'bulwark backR ADS +0.3s|30': [0, 0.121],
  'bulwark backR ADS +0.3s|60': [7, 0.097],
  'bulwark backR ADS +0.4s|30': [1, 0.201],
  'bulwark backR ADS +0.4s|60': [3, 0.115],
  'bulwark left ADS +0.05s|30': [0, 0.125],
  'bulwark left ADS +0.05s|60': [4, 0.08],
  'bulwark left ADS +0.1s|30': [0, 0.127],
  'bulwark left ADS +0.1s|60': [5, 0.083],
  'bulwark left ADS +0.15s|30': [0, 0.125],
  'bulwark left ADS +0.15s|60': [5, 0.087],
  'bulwark left ADS +0.2s|30': [0, 0.127],
  'bulwark left ADS +0.2s|60': [4, 0.086],
  'bulwark left ADS +0.3s|30': [0, 0.128],
  'bulwark left ADS +0.3s|60': [6, 0.097],
  'bulwark left ADS +0.4s|30': [0, 0.123],
  'bulwark left ADS +0.4s|60': [5, 0.086],
  'kr7 right CROUCH +0.05s|30': [0, 0.128],
  'kr7 right CROUCH +0.05s|60': [4, 0.086],
  'kr7 right CROUCH +0.1s|30': [0, 0.125],
  'kr7 right CROUCH +0.1s|60': [6, 0.086],
  'kr7 right CROUCH +0.15s|30': [0, 0.125],
  'kr7 right CROUCH +0.15s|60': [4, 0.085],
  'kr7 right CROUCH +0.2s|30': [0, 0.137],
  'kr7 right CROUCH +0.2s|60': [5, 0.082],
  'kr7 right CROUCH +0.3s|30': [0, 0.141],
  'kr7 right CROUCH +0.3s|60': [7, 0.08],
  'kr7 right CROUCH +0.4s|30': [3, 0.188],
  'kr7 right CROUCH +0.4s|60': [7, 0.095],
  'kr7 backR CROUCH +0.05s|30': [0, 0.127],
  'kr7 backR CROUCH +0.05s|60': [7, 0.086],
  'kr7 backR CROUCH +0.1s|30': [0, 0.13],
  'kr7 backR CROUCH +0.1s|60': [5, 0.086],
  'kr7 backR CROUCH +0.15s|30': [0, 0.136],
  'kr7 backR CROUCH +0.15s|60': [5, 0.086],
  'kr7 backR CROUCH +0.2s|30': [0, 0.123],
  'kr7 backR CROUCH +0.2s|60': [7, 0.09],
  'kr7 backR CROUCH +0.3s|30': [1, 0.225],
  'kr7 backR CROUCH +0.3s|60': [4, 0.117],
  'kr7 backR CROUCH +0.4s|30': [1, 0.23],
  'kr7 backR CROUCH +0.4s|60': [9, 0.127],
};

test('ADS or crouch toggled while strafing, going diagonally, backing off diagonally and at the bots\' 119-degree headings, every gun and the knife, from 24 points of the stride, at 60 fps and uneven frame times: no worse than before gait-2', () => {
  // (The side-step's switch blended on the 0/1 flags' speed and the step round cut in at stepW 0.98: joints at
  // 11-29 m/s, the pelvis down to 0.71 m and the head ray on the torso.)
  const bad = [];
  for (const [key, was] of Object.entries(TOGGLES)) {
    const [name, schedule] = key.split('|');
    worse(key, toggle({ name, ...TOGGLE_CASES[name] }, schedule), was, bad);
  }
  assert.deepEqual(bad, []);
});

test('killed 0.05-0.4 s after an ADS or crouch toggle mid-strafe or backing off: in all no more falls with a knee past the snap limit than before gait-2, and no worse a knee in any', () => {
  // (32 falls a case, 8 seeds x 4 ways; a fall's knees move with where the feet were, and the side-step puts
  // them elsewhere: case by case the count goes either way by a fall or two.)
  const random = Math.random;
  const bad = [];
  const total = { 30: [0, 0], 60: [0, 0] };
  const worseRows = [];
  try {
    for (const [key, [over, snap]] of Object.entries(DEATHS)) {
      const [name, fpsS] = key.split('|');
      const fps = Number(fpsS);
      const [weapon, dir, tog, afterS] = name.split(' ');
      const after = parseFloat(afterS.slice(1));
      const toggleB = tog === 'ADS' ? BUTTON.ADS : BUTTON.CROUCH;
      let worst = 0;
      let n = 0;
      for (let seed = 1; seed <= 8; seed++) {
        for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          Math.random = seeded(seed * 7919 + dx * 31 + dz * 17);
          const R = rig(weapon);
          const t1 = 1.5 + seed * 0.037;
          const dt = 1 / fps;
          let t = 0;
          while (t < t1 + after) {
            R.frame(dt, keys(...DIRS[dir]) | (t >= t1 ? toggleB : 0));
            t += dt;
          }
          R.soldier.animator.die(dx, dz, false);
          R.soldier.animator.setGround(0, 0);
          const prev = [new THREE.Vector3(), new THREE.Vector3()];
          let w = 0;
          for (let f = 0; f < Math.round(1.5 * fps); f++) {
            R.soldier.animator.update(dt);
            const P = drawnPose(R.soldier.animator.pose);
            [B.SHIN_L, B.SHIN_R].forEach((bn, k) => {
              if (f > 0) w = Math.max(w, P.mp[bn].distanceTo(prev[k]));
              prev[k].copy(P.mp[bn]);
            });
          }
          worst = Math.max(worst, w);
          if (w > 0.15 * (30 / fps)) n++;
          R.soldier.dispose();
        }
      }
      total[fps][0] += over;
      total[fps][1] += n;
      if (n > over) worseRows.push(`${key} ${over}->${n}`);
      // (A millimetre: the worst fall's knee is measured from a seeded pose.)
      if (worst > Math.max(snap, 0.15 * (30 / fps)) + 0.001) bad.push(`${key}: a knee ${(worst * 100).toFixed(1)} cm in a frame (main ${(snap * 100).toFixed(1)})`);
    }
  } finally {
    Math.random = random;
  }
  for (const fps of [30, 60]) if (total[fps][1] > total[fps][0]) bad.push(`at ${fps} fps ${total[fps][1]} falls past the snap limit (main ${total[fps][0]}; more in ${worseRows.filter((x) => x.includes('|' + fps + ' ')).join(', ')})`);
  assert.deepEqual(bad, []);
});

