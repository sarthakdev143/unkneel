// gait-2 review 5: remote soldiers driven by the real sim (stepPlayer on a flat pad, buttons in), 30 Hz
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
import { SIDE_SWITCH_HOLD, SIDE_SWITCH_TIME } from '../client/src/models/character/gait.js';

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

/** Main's steady ways of going at 30 fps, walking and aiming (gaitlab steady --schedule=30): 68 rows. */
const STEADY_30 = {
  'kr7 walk fwdR': [0.899, 0, 0, 7.2, 50.2],
  'kr7 walk right': [0.9, 0, 0, 6.3, 44.2],
  'kr7 walk backR': [0.884, 0, 0, 6.1, 45.4],
  'kr7 walk backL': [0.884, 0, 0, 6.1, 45.4],
  'kr7 ads fwdR': [0.902, 0, 0, 6.3, 42.6],
  'kr7 ads right': [0.898, 0, 0, 5.3, 36.1],
  'kr7 ads backR': [0.887, 0, 0, 5.7, 50.9],
  'kr7 ads backL': [0.887, 0, 0, 5.7, 50.9],
  'warden walk fwdR': [0.899, 0, 0, 6.4, 46.8],
  'warden walk right': [0.9, 0, 0, 6.1, 45.2],
  'warden walk backR': [0.883, 0, 0, 6.2, 46.8],
  'warden walk backL': [0.883, 0, 0, 6.2, 46.8],
  'warden ads fwdR': [0.907, 0, 0, 5.6, 38.2],
  'warden ads right': [0.903, 0, 0, 4.8, 33.8],
  'warden ads backR': [0.893, 0, 0, 5.1, 42.1],
  'warden ads backL': [0.893, 0, 0, 5.1, 42.1],
  'vesper walk fwdR': [0.899, 0, 0, 7.4, 48],
  'vesper walk right': [0.899, 0, 0, 6.6, 45.4],
  'vesper walk backR': [0.881, 0, 0, 6.4, 48.4],
  'vesper walk backL': [0.881, 0, 0, 6.4, 48.4],
  'vesper ads fwdR': [0.899, 0, 0, 6.9, 46.3],
  'vesper ads right': [0.898, 0, 0, 6.1, 44.4],
  'vesper ads backR': [0.888, 0, 0, 6.2, 46.9],
  'vesper ads backL': [0.888, 0, 0, 6.2, 46.9],
  'hammer walk fwdR': [0.899, 0, 0, 7, 48.2],
  'hammer walk right': [0.897, 0, 0, 6.4, 45.9],
  'hammer walk backR': [0.884, 0, 0, 6.4, 47.8],
  'hammer walk backL': [0.884, 0, 0, 6.4, 47.8],
  'hammer ads fwdR': [0.903, 0, 0, 5.9, 37.9],
  'hammer ads right': [0.898, 0, 0, 5.5, 38.6],
  'hammer ads backR': [0.891, 0, 0, 5, 47.3],
  'hammer ads backL': [0.891, 0, 0, 5, 47.3],
  'longbow walk fwdR': [0.9, 0, 0, 6.6, 46.1],
  'longbow walk right': [0.901, 0, 0, 6, 44.8],
  'longbow walk backR': [0.884, 0, 0, 6.1, 47.1],
  'longbow walk backL': [0.884, 0, 0, 6.1, 47.1],
  'longbow ads fwdR': [0.916, 0, 0, 3.3, 27.3],
  'longbow ads right': [0.913, 0, 0, 3.4, 29.6],
  'longbow ads backR': [0.909, 0, 0, 4.2, 31.7],
  'longbow ads backL': [0.909, 0, 0, 4.2, 31.7],
  'bulwark walk fwdR': [0.901, 0, 0, 6.5, 43.4],
  'bulwark walk right': [0.898, 0, 0, 5.9, 38.1],
  'bulwark walk backR': [0.888, 0, 0, 6.1, 46.5],
  'bulwark walk backL': [0.888, 0, 0, 6.1, 46.5],
  'bulwark ads fwdR': [0.913, 0, 0, 4.3, 28.9],
  'bulwark ads right': [0.91, 0, 0, 3.7, 28.1],
  'bulwark ads backR': [0.905, 0, 0, 4.1, 35.3],
  'bulwark ads backL': [0.905, 0, 0, 4.1, 35.3],
  'p9 walk fwdR': [0.899, 0, 0, 7.4, 47.8],
  'p9 walk right': [0.899, 0, 0, 6.6, 46.2],
  'p9 walk backR': [0.882, 0, 0, 6.5, 49.3],
  'p9 walk backL': [0.882, 0, 0, 6.5, 49.3],
  'p9 ads fwdR': [0.899, 0, 0, 7.1, 45.9],
  'p9 ads right': [0.899, 0, 0, 6.4, 45.1],
  'p9 ads backR': [0.882, 0, 0, 6.5, 48.9],
  'p9 ads backL': [0.882, 0, 0, 6.5, 48.9],
  'judge walk fwdR': [0.899, 0, 0, 7.4, 48],
  'judge walk right': [0.899, 0, 0, 6.6, 45.4],
  'judge walk backR': [0.881, 0, 0, 6.4, 48.4],
  'judge walk backL': [0.881, 0, 0, 6.4, 48.4],
  'judge ads fwdR': [0.899, 0, 0, 6.9, 46.2],
  'judge ads right': [0.898, 0, 0, 6.1, 44.3],
  'judge ads backR': [0.883, 0, 0, 6.2, 46.8],
  'judge ads backL': [0.883, 0, 0, 6.2, 46.8],
  'knife walk fwdR': [0.899, 0, 0, 7.4, 47.8],
  'knife walk right': [0.899, 0, 0, 6.6, 46.2],
  'knife walk backR': [0.882, 0, 0, 6.5, 49.3],
  'knife walk backL': [0.882, 0, 0, 6.5, 49.3],
};
/** Main's at uneven 20-40 fps frame times (gaitlab steady --schedule=stutter), walking and aiming. */
const STEADY_STUTTER = {
  'kr7 walk fwd': [0.899, 0, 0, 7.1, 50.6],
  'kr7 walk fwdR': [0.899, 0, 0, 7.3, 52.9],
  'kr7 walk right': [0.9, 0, 0, 6.6, 49.2],
  'kr7 walk backR': [0.886, 0, 0, 6.3, 53.9],
  'kr7 walk back': [0.895, 0, 0, 6.5, 52.9],
  'kr7 walk backL': [0.883, 0, 0, 6.1, 59.6],
  'kr7 walk left': [0.9, 0, 0, 6.8, 49.4],
  'kr7 walk fwdL': [0.899, 0, 0, 6.3, 51.7],
  'kr7 ads fwd': [0.902, 0, 0, 6.4, 46.2],
  'kr7 ads fwdR': [0.902, 0, 0, 6.2, 48.2],
  'kr7 ads right': [0.904, 0, 0, 5, 45],
  'kr7 ads backR': [0.893, 0, 0, 6, 48.4],
  'kr7 ads back': [0.898, 0, 0, 4.8, 48.5],
  'kr7 ads backL': [0.89, 0, 0, 5.4, 56.5],
  'kr7 ads left': [0.898, 0, 0, 5.7, 47.4],
  'kr7 ads fwdL': [0.902, 0, 0, 5.8, 46.1],
  'warden walk fwd': [0.899, 0, 0, 6.5, 48.7],
  'warden walk fwdR': [0.899, 0, 0, 7.5, 52.3],
  'warden walk right': [0.899, 0, 0, 6, 53.1],
  'warden walk backR': [0.885, 0, 0, 6.3, 55.1],
  'warden walk back': [0.895, 0, 0, 6.7, 57.3],
  'warden walk backL': [0.887, 0, 0, 5.9, 55.4],
  'warden walk left': [0.898, 0, 0, 6.1, 49],
  'warden walk fwdL': [0.899, 0, 0, 7.1, 51.1],
  'warden ads fwd': [0.907, 0, 0, 5.4, 43.1],
  'warden ads fwdR': [0.907, 0, 0, 5.1, 42.2],
  'warden ads right': [0.901, 0, 0, 5, 42],
  'warden ads backR': [0.893, 0, 0, 5.4, 53.2],
  'warden ads back': [0.904, 0, 0, 4.7, 47.5],
  'warden ads backL': [0.894, 0, 0, 4.6, 45.9],
  'warden ads left': [0.902, 0, 0, 4.9, 42.3],
  'warden ads fwdL': [0.907, 0, 0, 5.5, 45.2],
  'vesper walk fwd': [0.899, 0, 0, 7.5, 53.9],
  'vesper walk fwdR': [0.899, 0, 0, 7.8, 57.6],
  'vesper walk right': [0.899, 0, 0, 7.1, 58.7],
  'vesper walk backR': [0.885, 0, 0, 6.5, 62.4],
  'vesper walk back': [0.893, 0, 0, 6.3, 56.7],
  'vesper walk backL': [0.89, 0, 0, 6.3, 59.1],
  'vesper walk left': [0.899, 0, 0, 7.4, 56.8],
  'vesper walk fwdL': [0.899, 0, 0, 7.1, 60.1],
  'vesper ads fwd': [0.899, 0, 0, 7.4, 50.7],
  'vesper ads fwdR': [0.899, 0, 0, 7, 57.1],
  'vesper ads right': [0.898, 0, 0, 6.6, 52.8],
  'vesper ads backR': [0.885, 0, 0, 6.4, 54.2],
  'vesper ads back': [0.895, 0, 0, 6.2, 56.7],
  'vesper ads backL': [0.883, 0, 0, 6, 54.5],
  'vesper ads left': [0.9, 0, 0, 6, 52.9],
  'vesper ads fwdL': [0.899, 0, 0, 6.1, 54.4],
  'hammer walk fwd': [0.899, 0, 0, 7.3, 56],
  'hammer walk fwdR': [0.899, 0, 0, 6.7, 52.3],
  'hammer walk right': [0.899, 0, 0, 5.6, 55.9],
  'hammer walk backR': [0.885, 0, 0, 5.7, 54.7],
  'hammer walk back': [0.895, 0, 0, 5.7, 57.4],
  'hammer walk backL': [0.886, 0, 0, 6, 59.1],
  'hammer walk left': [0.897, 0, 0, 6.3, 47.6],
  'hammer walk fwdL': [0.899, 0, 0, 7, 53.2],
  'hammer ads fwd': [0.903, 0, 0, 6.3, 45.5],
  'hammer ads fwdR': [0.903, 0, 0, 5.6, 43.7],
  'hammer ads right': [0.899, 0, 0, 5.4, 46.8],
  'hammer ads backR': [0.891, 0, 0, 5.6, 49.5],
  'hammer ads back': [0.901, 0, 0, 5.7, 48.9],
  'hammer ads backL': [0.89, 0, 0, 5.5, 55.7],
  'hammer ads left': [0.905, 0, 0, 5.6, 46.5],
  'hammer ads fwdL': [0.903, 0, 0, 6.1, 43.2],
  'longbow walk fwd': [0.9, 0, 0, 7, 47.7],
  'longbow walk fwdR': [0.9, 0, 0, 7.6, 50.8],
  'longbow walk right': [0.901, 0, 0, 5.9, 51.6],
  'longbow walk backR': [0.886, 0, 0, 5.8, 59],
  'longbow walk back': [0.898, 0, 0, 6.1, 53.7],
  'longbow walk backL': [0.887, 0, 0, 5.9, 53.2],
  'longbow walk left': [0.901, 0, 0, 5.9, 52.5],
  'longbow walk fwdL': [0.9, 0, 0, 6.2, 54.2],
  'longbow ads fwd': [0.918, 0, 0, 3.5, 32],
  'longbow ads fwdR': [0.915, 0, 0, 3.3, 30.3],
  'longbow ads right': [0.914, 0, 0, 3.3, 32],
  'longbow ads backR': [0.908, 0, 0, 4.3, 34.1],
  'longbow ads back': [0.917, 0, 0, 3.9, 38.3],
  'longbow ads backL': [0.91, 0, 0, 4.3, 40.3],
  'longbow ads left': [0.913, 0, 0, 3.5, 30.2],
  'longbow ads fwdL': [0.916, 0, 0, 3.4, 35.4],
  'bulwark walk fwd': [0.901, 0, 0, 6.7, 46],
  'bulwark walk fwdR': [0.901, 0, 0, 6.8, 46.3],
  'bulwark walk right': [0.9, 0, 0, 5.4, 50.7],
  'bulwark walk backR': [0.886, 0, 0, 6.2, 50.6],
  'bulwark walk back': [0.895, 0, 0, 5.8, 50.9],
  'bulwark walk backL': [0.889, 0, 0, 6.2, 50.6],
  'bulwark walk left': [0.899, 0, 0, 6.6, 50.6],
  'bulwark walk fwdL': [0.901, 0, 0, 6.2, 49.6],
  'bulwark ads fwd': [0.916, 0, 0, 3.9, 30.3],
  'bulwark ads fwdR': [0.913, 0, 0, 3.6, 36.1],
  'bulwark ads right': [0.911, 0, 0, 3.6, 32.4],
  'bulwark ads backR': [0.904, 0, 0, 5, 33.1],
  'bulwark ads back': [0.915, 0, 0, 4.5, 35.2],
  'bulwark ads backL': [0.905, 0, 0, 5, 35.6],
  'bulwark ads left': [0.911, 0, 0, 3.7, 38.2],
  'bulwark ads fwdL': [0.913, 0, 0, 4.1, 32.1],
  'p9 walk fwd': [0.899, 0, 0, 7.4, 52.2],
  'p9 walk fwdR': [0.899, 0, 0, 7.3, 61.8],
  'p9 walk right': [0.899, 0, 0, 6.6, 56.1],
  'p9 walk backR': [0.887, 0, 0, 6.8, 58.7],
  'p9 walk back': [0.893, 0, 0, 6.2, 60],
  'p9 walk backL': [0.887, 0, 0, 5.9, 55.6],
  'p9 walk left': [0.898, 0, 0, 6.2, 56.7],
  'p9 walk fwdL': [0.899, 0, 0, 6.8, 57.2],
  'p9 ads fwd': [0.899, 0, 0, 7.2, 61.3],
  'p9 ads fwdR': [0.899, 0, 0, 7.6, 52.3],
  'p9 ads right': [0.899, 0, 0, 5.8, 58.2],
  'p9 ads backR': [0.883, 0, 0, 6.1, 57.1],
  'p9 ads back': [0.893, 0, 0, 6.2, 54.7],
  'p9 ads backL': [0.884, 0, 0, 6.6, 55.3],
  'p9 ads left': [0.897, 0, 0, 6.7, 52.9],
  'p9 ads fwdL': [0.899, 0, 0, 7.7, 64.8],
  'judge walk fwd': [0.899, 0, 0, 8, 50],
  'judge walk fwdR': [0.899, 0, 0, 7.2, 53],
  'judge walk right': [0.898, 0, 0, 6.9, 55.4],
  'judge walk backR': [0.888, 0, 0, 6.3, 59],
  'judge walk back': [0.891, 0, 0, 6.4, 57.7],
  'judge walk backL': [0.886, 0, 0, 6.8, 61],
  'judge walk left': [0.897, 0, 0, 6, 55],
  'judge walk fwdL': [0.899, 0, 0, 7, 56.4],
  'judge ads fwd': [0.899, 0, 0, 7.7, 46.7],
  'judge ads fwdR': [0.899, 0, 0, 6.6, 62.6],
  'judge ads right': [0.9, 0, 0, 6.2, 51.8],
  'judge ads backR': [0.885, 0, 0, 5.9, 55.1],
  'judge ads back': [0.897, 0, 0, 6.3, 52.6],
  'judge ads backL': [0.884, 0, 0, 5.6, 53.8],
  'judge ads left': [0.9, 0, 0, 5.6, 51.1],
  'judge ads fwdL': [0.899, 0, 0, 6.9, 54.5],
  'knife walk fwd': [0.899, 0, 0, 7.9, 57.9],
  'knife walk fwdR': [0.899, 0, 0, 7.5, 56.8],
  'knife walk right': [0.899, 0, 0, 6.9, 61.8],
  'knife walk backR': [0.882, 0, 0, 6.5, 55.5],
  'knife walk back': [0.892, 0, 0, 6.2, 62],
  'knife walk backL': [0.883, 0, 0, 6.6, 59.7],
  'knife walk left': [0.899, 0, 0, 5.9, 55.4],
  'knife walk fwdL': [0.899, 0, 0, 8.1, 61.3],
};
/** Main's toggles (gaitlab toggle): worst over 24 lead-ins, at 60 fps and at uneven frame times. */
const TOGGLES = {
  'kr7 backR ADS|60': [0.879, 0, 0, 8.4, 33.1],
  'kr7 bot119 ADS|60': [0.878, 0, 0, 8.1, 32.4],
  'warden backR ADS|60': [0.881, 0, 0, 7.9, 38.2],
  'warden bot119 ADS|60': [0.878, 0, 0, 7.8, 37.4],
  'hammer bot119 ADS|60': [0.877, 0, 0, 8.4, 32],
  'bulwark right ADS|60': [0.897, 0, 0, 7.7, 30.1],
  'longbow right ADS|60': [0.883, 0, 0, 8.3, 29.8],
  'longbow backR ADS|60': [0.834, 0, 0, 8.3, 32.6],
  'longbow bot119 ADS|60': [0.842, 0, 0, 8.9, 35.5],
  'p9 backR ADS|60': [0.877, 0, 0, 7.9, 31.2],
  'kr7 right CROUCH|60': [0.518, 2.1, 0, 9.7, 35.8],
  'kr7 backR CROUCH|60': [0.518, 2.5, 0, 10.9, 39.9],
  'kr7 bot119 CROUCH|60': [0.517, 2.4, 0, 10.7, 37.5],
  'kr7 backR ADS|stutter': [0.884, 0, 0, 6.5, 62],
  'kr7 bot119 ADS|stutter': [0.882, 0, 0, 6.4, 61.2],
  'warden backR ADS|stutter': [0.884, 0, 0, 6.9, 61.3],
  'warden bot119 ADS|stutter': [0.885, 0, 0, 6.6, 57.8],
  'hammer bot119 ADS|stutter': [0.883, 0, 0, 7.1, 61.1],
  'bulwark right ADS|stutter': [0.897, 0, 0, 5.8, 53.8],
  'longbow right ADS|stutter': [0.885, 0, 0, 6.2, 53.2],
  'longbow backR ADS|stutter': [0.817, 0.1, 0.1, 6.4, 58.4],
  'longbow bot119 ADS|stutter': [0.854, 0, 0, 6.9, 60.2],
  'p9 backR ADS|stutter': [0.88, 0, 0, 6.9, 62.6],
  'kr7 right CROUCH|stutter': [0.518, 0.8, 0, 9.9, 73.6],
  'kr7 backR CROUCH|stutter': [0.518, 1.4, 0, 8.4, 70.4],
  'kr7 bot119 CROUCH|stutter': [0.518, 1.2, 0.1, 8.8, 77.8],
};
/** Main's crouch spammed while strafing or backing off (gaitlab crouchspam). */
const CROUCHSPAM = {
  'kr7 right crouch every 0.2s|60': [0.534, 6.4, 0, 7.9, 33.8],
  'kr7 right crouch every 0.2s|stutter': [0.531, 6.3, 0, 8.4, 67.2],
  'kr7 right crouch every 0.3s|60': [0.523, 5.8, 0, 10.4, 39.7],
  'kr7 right crouch every 0.3s|stutter': [0.525, 2.5, 0, 8.7, 68.9],
  'kr7 right crouch every 0.45s|60': [0.518, 1.4, 0, 9.3, 36.5],
  'kr7 right crouch every 0.45s|stutter': [0.518, 5.6, 0, 9.3, 72],
  'kr7 right crouch every 0.6s|60': [0.518, 3.6, 0, 9.8, 39],
  'kr7 right crouch every 0.6s|stutter': [0.518, 1.9, 0, 8.8, 65.5],
  'kr7 backR crouch every 0.2s|60': [0.534, 9.1, 0, 10.2, 36.6],
  'kr7 backR crouch every 0.2s|stutter': [0.53, 12.7, 0, 7.7, 76.9],
  'kr7 backR crouch every 0.3s|60': [0.521, 7.2, 0, 12.1, 44],
  'kr7 backR crouch every 0.3s|stutter': [0.521, 6.3, 0, 7.2, 61.4],
  'kr7 backR crouch every 0.45s|60': [0.518, 6.6, 0, 7.9, 35.5],
  'kr7 backR crouch every 0.45s|stutter': [0.518, 6.8, 0, 7.7, 64],
  'kr7 backR crouch every 0.6s|60': [0.518, 4.4, 0, 11, 40],
  'kr7 backR crouch every 0.6s|stutter': [0.518, 3.1, 0, 9.3, 53.9],
};
/** Main's held up below the flags' speed (gaitlab held). */
const HELD = {
  'held walk right 0.75 m/s': [0.927, 0, 0, 2.5, 10.7],
  'held walk right 1.00 m/s': [0.924, 0, 0, 3.2, 13.4],
  'held walk right 1.50 m/s': [0.916, 0, 0, 6, 25.6],
  'held walk right 2.25 m/s': [0.905, 0, 0, 5.4, 20],
  'held walk backR 0.75 m/s': [0.918, 0, 0, 3.8, 17.6],
  'held walk backR 1.00 m/s': [0.908, 0, 0, 6.3, 29.2],
  'held walk backR 1.50 m/s': [0.903, 0, 0, 4.7, 18.7],
  'held walk backR 2.25 m/s': [0.895, 0, 0, 7, 37.4],
  'held ads right 0.75 m/s': [0.927, 0, 0, 2.5, 10.7],
  'held ads right 1.00 m/s': [0.924, 0, 0, 3.2, 13.4],
  'held ads right 1.50 m/s': [0.916, 0, 0, 6, 25.6],
  'held ads right 2.25 m/s': [0.905, 0, 0, 5.4, 20],
  'held ads backR 0.75 m/s': [0.918, 0, 0, 3.8, 17.6],
  'held ads backR 1.00 m/s': [0.908, 0, 0, 6.3, 29.2],
  'held ads backR 1.50 m/s': [0.903, 0, 0, 4.7, 18.7],
  'held ads backR 2.25 m/s': [0.895, 0, 0, 7, 37.4],
};
/** Main's deaths after a toggle (gaitlab death): [falls of 32 with a knee past 15 cm a 30 fps frame (7.5 at 60), worst (m)]. */
const DEATHS = {
  'kr7 right ADS +0.1s|30': [0, 0.125],
  'kr7 right ADS +0.1s|60': [6, 0.086],
  'kr7 right ADS +0.2s|30': [0, 0.137],
  'kr7 right ADS +0.2s|60': [5, 0.082],
  'kr7 right ADS +0.3s|30': [0, 0.136],
  'kr7 right ADS +0.3s|60': [6, 0.08],
  'kr7 backR ADS +0.1s|30': [0, 0.13],
  'kr7 backR ADS +0.1s|60': [5, 0.086],
  'kr7 backR ADS +0.2s|30': [0, 0.123],
  'kr7 backR ADS +0.2s|60': [7, 0.09],
  'kr7 backR ADS +0.3s|30': [1, 0.224],
  'kr7 backR ADS +0.3s|60': [4, 0.113],
  'warden backR ADS +0.1s|30': [0, 0.144],
  'warden backR ADS +0.1s|60': [5, 0.086],
  'warden backR ADS +0.2s|30': [0, 0.131],
  'warden backR ADS +0.2s|60': [4, 0.083],
  'warden backR ADS +0.3s|30': [1, 0.171],
  'warden backR ADS +0.3s|60': [6, 0.112],
  'kr7 backR CROUCH +0.1s|30': [0, 0.13],
  'kr7 backR CROUCH +0.1s|60': [5, 0.086],
  'kr7 backR CROUCH +0.2s|30': [0, 0.123],
  'kr7 backR CROUCH +0.2s|60': [7, 0.09],
  'kr7 backR CROUCH +0.3s|30': [1, 0.225],
  'kr7 backR CROUCH +0.3s|60': [4, 0.117],
};

test('steady ways of going at 30 fps (every soldier past 45 m), walking and aiming, every gun and the knife: the pelvis, the head ray and the legs no worse than before gait-2', () => {
  const bad = [];
  for (const [name, was] of Object.entries(STEADY_30)) {
    const [weapon, stance, dir] = name.split(' ');
    worse(name, steady(weapon, stance, dir, '30'), was, bad);
  }
  assert.deepEqual(bad, []);
});

test('steady ways of going at uneven 20-40 fps frame times, walking and aiming, every gun and the knife: no worse than before gait-2', () => {
  // (Walking back off diagonally the trail foot landed with the step round's offset wherever its easing had
  // got to: the pelvis dropped 13 cm and the head ray scored the torso.)
  const bad = [];
  for (const [name, was] of Object.entries(STEADY_STUTTER)) {
    const [weapon, stance, dir] = name.split(' ');
    worse(name, steady(weapon, stance, dir, 'stutter'), was, bad);
  }
  assert.deepEqual(bad, []);
});

const TOGGLE_CASES = {
  'kr7 backR ADS': { weapon: 'kr7', dir: 'backR', toggle: BUTTON.ADS },
  'kr7 bot119 ADS': { weapon: 'kr7', heading: 119, toggle: BUTTON.ADS },
  'warden backR ADS': { weapon: 'warden', dir: 'backR', toggle: BUTTON.ADS },
  'warden bot119 ADS': { weapon: 'warden', heading: 119, toggle: BUTTON.ADS },
  'hammer bot119 ADS': { weapon: 'hammer', heading: 119, toggle: BUTTON.ADS },
  'bulwark right ADS': { weapon: 'bulwark', dir: 'right', toggle: BUTTON.ADS },
  'longbow right ADS': { weapon: 'longbow', dir: 'right', toggle: BUTTON.ADS },
  'longbow backR ADS': { weapon: 'longbow', dir: 'backR', toggle: BUTTON.ADS },
  'longbow bot119 ADS': { weapon: 'longbow', heading: 119, toggle: BUTTON.ADS },
  'p9 backR ADS': { weapon: 'p9', dir: 'backR', toggle: BUTTON.ADS },
  'kr7 right CROUCH': { weapon: 'kr7', dir: 'right', toggle: BUTTON.CROUCH },
  'kr7 backR CROUCH': { weapon: 'kr7', dir: 'backR', toggle: BUTTON.CROUCH },
  'kr7 bot119 CROUCH': { weapon: 'kr7', heading: 119, toggle: BUTTON.CROUCH },
};

test('ADS or crouch toggled while strafing, backing off diagonally and at the bots\' 119-degree heading, from 24 points of the stride, at 60 fps and uneven frame times: no worse than before gait-2', () => {
  // (The side-step's switch blended on the 0/1 flags' speed and the step round cut in at stepW 0.98: joints at
  // 11-29 m/s, the pelvis down to 0.71 m and the head ray on the torso.)
  const bad = [];
  for (const [key, was] of Object.entries(TOGGLES)) {
    const [name, schedule] = key.split('|');
    worse(key, toggle({ name, ...TOGGLE_CASES[name] }, schedule), was, bad);
  }
  assert.deepEqual(bad, []);
});

test('crouch spammed every 0.2-0.6 s while strafing or backing off diagonally: no worse than before gait-2, and the side-step never switches for it', () => {
  const bad = [];
  for (const [key, was] of Object.entries(CROUCHSPAM)) {
    const [name, schedule] = key.split('|');
    const [, dir, , , period] = name.split(' ');
    const R = rig('kr7');
    const M = meter(R);
    const rnd = seeded(77 + parseFloat(period) * 100);
    let t = 0;
    while (t < 7.5) {
      const dt = schedule === 'stutter' ? 1 / 40 + rnd() * (1 / 20 - 1 / 40) : 1 / 60;
      const crouch = t > 1.5 && Math.floor((t - 1.5) / parseFloat(period)) % 2 === 0;
      R.frame(dt, keys(...DIRS[dir]) | (crouch ? BUTTON.CROUCH : 0));
      t += dt;
      M.tick(dt, t > 1.5);
    }
    R.soldier.dispose();
    worse(key, M.o, was, bad);
    if (M.o.flips) bad.push(`${key}: the side-step switched ${M.o.flips} times`);
  }
  assert.deepEqual(bad, []);
});

test('held up below the flags\' speed (a wall, a body: the body moved at 0.75-2.25 m/s, walking or aiming): no worse than before gait-2', () => {
  const bad = [];
  for (const [name, was] of Object.entries(HELD)) {
    const [, stance, dir, vs] = name.split(' ');
    const v = parseFloat(vs);
    const R = rig('kr7');
    const M = meter(R);
    const rnd = seeded(Math.round(v * 100) + dir.length);
    const [f, r] = DIRS[dir];
    const n = f && r ? Math.SQRT1_2 : 1;
    R.setAfter((st, px, pz) => {
      const s = Math.sin(st.yaw);
      const c = Math.cos(st.yaw);
      const wx = (-s * f + c * r) * n;
      const wz = (-c * f - s * r) * n;
      const sp = v * (0.95 + 0.1 * rnd());
      st.x = px + wx * sp * DT;
      st.z = pz + wz * sp * DT;
      st.vx = wx * sp;
      st.vz = wz * sp;
    });
    let t = 0;
    while (t < 7.5) {
      R.frame(1 / 60, keys(f, r) | STANCES[stance]);
      t += 1 / 60;
      M.tick(1 / 60, t > 1.5);
    }
    R.soldier.dispose();
    worse(name, M.o, was, bad);
  }
  assert.deepEqual(bad, []);
});

test('killed 0.1-0.3 s after an ADS or crouch toggle mid-strafe: no more knees past the snap limit than before gait-2', () => {
  const random = Math.random;
  const bad = [];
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
      if (n > over || worst > Math.max(snap, 0.15 * (30 / fps)) + 1e-4) bad.push(`${key}: ${n} of 32 falls past the snap limit, worst ${(worst * 100).toFixed(1)} cm (main ${over}, ${(snap * 100).toFixed(1)})`);
    }
  } finally {
    Math.random = random;
  }
  assert.deepEqual(bad, []);
});

test('the side-step weight is a ramp, not a switch: it moves at most a frame\'s time over SIDE_SWITCH_TIME a frame at any frame rate, and an ADS shorter than SIDE_SWITCH_HOLD never moves it', () => {
  for (const schedule of ['60', 'stutter']) {
    for (const [hold, flips] of [[SIDE_SWITCH_HOLD * 0.8, 0], [SIDE_SWITCH_HOLD + SIDE_SWITCH_TIME + 0.6, 1]]) {
      const R = rig('longbow');
      const L = R.loco;
      const rnd = seeded(5);
      let t = 0;
      let last = L.stepW;
      let most = 0;
      let lastOn = null;
      let n = 0;
      while (t < 6) {
        const dt = schedule === 'stutter' ? 1 / 40 + rnd() * (1 / 20 - 1 / 40) : 1 / 60;
        R.frame(dt, keys(...DIRS.backR) | (t > 2 && t < 2 + hold ? BUTTON.ADS : 0));
        t += dt;
        if (t > 1.5) {
          most = Math.max(most, Math.abs(L.stepW - last) / dt);
          if (lastOn !== null && L.sideOn !== lastOn) n++;
          lastOn = L.sideOn;
        }
        last = L.stepW;
      }
      R.soldier.dispose();
      assert.ok(most <= 1 / SIDE_SWITCH_TIME + 1e-6, `${schedule}: the weight moved ${most.toFixed(2)} a second`);
      // (Aiming the longbow backing off diagonally stands the side-step down; the ADS released, it comes back.)
      assert.ok(flips ? n >= 1 : n === 0, `${schedule}, an ADS of ${hold.toFixed(1)} s: ${n} switches`);
    }
  }
});

