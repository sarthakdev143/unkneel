// Stage idles (animator.setIdle, CONTRACT 9.9): a soldier standing on the lobby / post-match
// stage. Four styles, each with breathing, a slow weight shift and occasional head turns, all
// deterministic from the seed; a style per weapon class when none is given. Pure three.js maths
// with the stand-in weapons (no DOM, no WebGL).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PFLAG, TEAM } from '../shared/constants.js';
import { WEAPONS, WEAPON_IDS } from '../shared/weapons.js';
import { createSoldier } from '../client/src/models/character/soldier.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { B, BONE_NAMES } from '../client/src/models/character/rig.js';
import { IDLE_STYLES, idleStyleFor, Idle } from '../client/src/models/character/idle.js';

const DT = 1 / 60;
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
const view = (weaponId) => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId });
const JOINTS = [B.PELVIS, B.SPINE3, B.HEAD, B.HAND_L, B.HAND_R, B.LOARM_L, B.LOARM_R, B.SHIN_L, B.SHIN_R, B.FOOT_L, B.FOOT_R];
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

/** A standing soldier on the stage: built, posed, idled; `each(frame)` sees every frame. */
function stand(weaponId, style, seed, seconds, each) {
  const s = createSoldier(env, { team: TEAM.ALPHA, weaponId });
  const v = view(weaponId);
  s.animator.setPose(v);
  s.animator.setIdle(style, seed);
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames; i++) {
    s.animator.setPose(v);
    s.animator.update(DT);
    s.object.updateMatrixWorld(true);
    each?.(i, s);
  }
  return s;
}

/** Distance from p to the segment a-b. */
function segDist(p, a, b) {
  _a.subVectors(b, a);
  _b.subVectors(p, a);
  const t = Math.max(0, Math.min(1, _b.dot(_a) / _a.lengthSq()));
  return _b.sub(_a.multiplyScalar(t)).length();
}
const point = (node, x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z).applyMatrix4(node.matrixWorld);

test('idle: off and fully let go, it costs nothing a frame (every soldier in a match runs it)', () => {
  const idle = new Idle();
  let glances = 0;
  const glance = idle.glance.bind(idle);
  idle.glance = (k) => {
    glances++;
    return glance(k);
  };
  const S = { time: 3, speed: 0, crouch: 0, aim: 0, slide: 0, air: 0 };
  for (let i = 0; i < 30; i++) idle.update(DT, S, false, false);
  assert.equal(idle.w, 0);
  assert.equal(glances, 0, 'off with no weight left: no work');
  idle.on = true;
  idle.update(DT, S, false, false);
  assert.ok(glances > 0, 'on: it runs');
  assert.ok(idle.w > 0);
  // Switched off, it eases out (still computed) until the weight is gone.
  idle.on = false;
  let frames = 0;
  while (idle.w > 0 && frames < 600) {
    idle.update(DT, S, false, false);
    frames++;
  }
  assert.equal(idle.w, 0);
  glances = 0;
  idle.update(DT, S, false, false);
  assert.equal(glances, 0);
});

test('idle: a style per weapon class, 0..3, and every style is a table of its own', () => {
  const want = { rifle: 0, sniper: 1, smg: 2, pistol: 2, shotgun: 3, lmg: 3 };
  for (const id of WEAPON_IDS) assert.equal(idleStyleFor(WEAPONS[id]), want[WEAPONS[id].holdPose], id);
  assert.equal(idleStyleFor(null), 2, 'the knife (or empty hands): weight on one leg');
  assert.equal(IDLE_STYLES.length, 4);
  const s = stand('kr7', null, 1, 0.1);
  assert.deepEqual(s.animator.getIdle(), { style: 0, seed: 1, auto: true });
  // A new gun on an automatic idle picks its own class's style.
  s.animator.setWeapon('bulwark');
  assert.deepEqual(s.animator.getIdle(), { style: 3, seed: 1, auto: true });
  s.animator.setIdle(1, 1);
  s.animator.setWeapon('p9');
  assert.deepEqual(s.animator.getIdle(), { style: 1, seed: 1, auto: false }, 'a chosen style stays');
  s.animator.setIdle(false);
  assert.equal(s.animator.getIdle(), null, 'false: off');
  s.dispose();
});

test('idle: the same seed draws the same soldier frame for frame; two seeds never move in step', () => {
  const track = (seed) => {
    const out = [];
    stand('kr7', 0, seed, 12, (i, s) => out.push(JOINTS.map((j) => s.animator.pose.mp[j].toArray())));
    return out;
  };
  const a = track(3);
  const b = track(3);
  assert.deepEqual(a, b, 'deterministic from the seed');
  const c = track(4);
  let most = 0;
  let sameFrames = 0;
  for (let i = 0; i < a.length; i++) {
    let frame = 0;
    for (let j = 0; j < JOINTS.length; j++) frame = Math.max(frame, Math.hypot(a[i][j][0] - c[i][j][0], a[i][j][1] - c[i][j][1], a[i][j][2] - c[i][j][2]));
    most = Math.max(most, frame);
    if (frame < 0.002) sameFrames += 1;
  }
  assert.ok(most > 0.02, `seeds 3 and 4 differ by ${(most * 100).toFixed(1)} cm at most`);
  assert.ok(sameFrames < a.length * 0.05, `in step on ${sameFrames} of ${a.length} frames`);
});

test('idle: every gun in every style: elbows under 6 cm a frame, hands and gun clear of the body, muzzle off the ground, feet planted, and it breathes, shifts and looks about', () => {
  const guns = WEAPON_IDS;
  for (const id of guns) {
    for (const style of [0, 1, 2, 3]) {
      const name = `${id} style ${style}`;
      const prev = new Map();
      let elbow = 0;
      let elbowAt = '';
      let feet0 = null;
      let footSlip = 0;
      let clearance = Infinity;
      let clearAt = '';
      let muzzleY = Infinity;
      const range = { pelvisX: [Infinity, -Infinity], chestPitch: [Infinity, -Infinity], headYaw: [Infinity, -Infinity] };
      const grow = (r, v) => {
        r[0] = Math.min(r[0], v);
        r[1] = Math.max(r[1], v);
      };
      const s = stand(id, style, 7, 20, (i, s) => {
        const P = s.animator.pose;
        for (const j of [B.LOARM_L, B.LOARM_R, B.HAND_L, B.HAND_R, B.HEAD]) {
          const p = P.mp[j];
          assert.ok(Number.isFinite(p.x + p.y + p.z), `${name}: ${BONE_NAMES[j]} finite`);
          if (i > 0 && (j === B.LOARM_L || j === B.LOARM_R)) {
            const d = p.distanceTo(prev.get(j));
            if (d > elbow) {
              elbow = d;
              elbowAt = `${BONE_NAMES[j]} frame ${i}`;
            }
          }
          prev.set(j, p.clone());
        }
        // The feet stay where they were put.
        const feet = [point(s.bones[B.FOOT_L]), point(s.bones[B.FOOT_R])];
        if (i === 1) feet0 = feet;
        else if (i > 1) footSlip = Math.max(footSlip, feet[0].distanceTo(feet0[0]), feet[1].distanceTo(feet0[1]));
        // The torso as a capsule round the spine (pelvis to neck), 11 cm across the waist and chest.
        const hip = P.mp[B.PELVIS].clone();
        const neck = P.mp[B.NECK].clone();
        const parts = [
          ['left palm', point(s.bones[B.HAND_L], 0.014, -0.072, 0.004)],
          ['right palm', point(s.bones[B.HAND_R], -0.014, -0.072, 0.004)],
          ['muzzle', point(s.animator.getMuzzle())],
        ];
        // A long gun's stock: 25 cm behind the grip along the barrel.
        if (WEAPONS[id].holdPose !== 'pistol') parts.push(['stock', point(s.animator.getWeaponObject(), 0, 0, 0.25)]);
        for (const [what, p] of parts) {
          const d = segDist(p, hip, neck);
          if (d < clearance) {
            clearance = d;
            clearAt = `${what} frame ${i}`;
          }
        }
        muzzleY = Math.min(muzzleY, point(s.animator.getMuzzle()).y);
        grow(range.pelvisX, P.mp[B.PELVIS].x);
        // Breathing: the chest rocks (its forward axis pitches) with each breath.
        const chest = new THREE.Vector3(0, 0, -1).applyQuaternion(P.mq[B.SPINE3]);
        grow(range.chestPitch, Math.asin(chest.y));
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(P.mq[B.HEAD]);
        grow(range.headYaw, Math.atan2(-fwd.x, -fwd.z));
      });
      assert.ok(elbow < 0.06, `${name}: an elbow moves ${(elbow * 100).toFixed(1)} cm in one frame (${elbowAt})`);
      assert.ok(footSlip < 0.002, `${name}: a foot slips ${(footSlip * 100).toFixed(2)} cm`);
      assert.ok(clearance > 0.12, `${name}: ${clearAt} is ${(clearance * 100).toFixed(1)} cm from the spine`);
      assert.ok(muzzleY > 0.12, `${name}: the muzzle comes down to ${muzzleY.toFixed(2)} m`);
      const shift = range.pelvisX[1] - range.pelvisX[0];
      const breath = range.chestPitch[1] - range.chestPitch[0];
      const look = range.headYaw[1] - range.headYaw[0];
      assert.ok(shift > 0.008 && shift < 0.08, `${name}: the weight shifts ${(shift * 100).toFixed(1)} cm`);
      assert.ok(breath > 0.012 && breath < 0.08, `${name}: the chest rocks through ${breath.toFixed(3)} rad`);
      assert.ok(look > 0.1 && look < 0.8, `${name}: the head turns through ${look.toFixed(2)} rad in 20 s`);
      s.dispose();
    }
  }
});

test('idle: the support hand is on the gun in styles 0, 1 and 3, and hangs at the side in style 2; the styles are four different stances', () => {
  const rightHands = [];
  for (const style of [0, 1, 2, 3]) {
    const s = stand('kr7', style, 2, 2);
    const P = s.animator.pose;
    const palm = point(s.bones[B.HAND_L], 0.014, -0.072, 0.004);
    let grip = null;
    s.anchors.handR.traverse((o) => {
      if (!grip && o.name === 'gripL') grip = o;
    });
    assert.ok(grip, 'the stand-in has a gripL');
    const onGun = palm.distanceTo(point(grip));
    if (style === 2) {
      assert.ok(onGun > 0.25, `style 2: the left hand is ${onGun.toFixed(2)} m from the fore-end`);
      assert.ok(P.mp[B.HAND_L].y < P.mp[B.PELVIS].y + 0.05 && P.mp[B.HAND_L].x < -0.15, 'it hangs at the left side');
    } else {
      assert.ok(onGun < 0.06, `style ${style}: the left hand is ${onGun.toFixed(3)} m from the fore-end`);
    }
    rightHands.push(point(s.animator.getMuzzle()));
    s.dispose();
  }
  for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) assert.ok(rightHands[a].distanceTo(rightHands[b]) > 0.08, `styles ${a} and ${b} point the gun differently (muzzles ${rightHands[a].distanceTo(rightHands[b]).toFixed(2)} m apart)`);
});

test('idle: off eases back to the plain standing pose; moving or crouching lets go of it', () => {
  const plain = stand('kr7', false, 0, 2);
  const s = stand('kr7', 0, 0, 2);
  const at = (x) => x.animator.pose.mp[B.HAND_R].clone();
  assert.ok(at(s).distanceTo(at(plain)) > 0.08, 'the idle holds the gun elsewhere');
  s.animator.setIdle(false);
  let step = 0;
  let last = at(s);
  for (let i = 0; i < 90; i++) {
    s.animator.setPose(view('kr7'));
    s.animator.update(DT);
    step = Math.max(step, at(s).distanceTo(last));
    last = at(s);
  }
  assert.ok(step < 0.06, `no snap: ${(step * 100).toFixed(1)} cm a frame`);
  assert.equal(s.animator.getIdle(), null);
  // (The plain pose breathes too: compare where the gun is, not to the millimetre.)
  assert.ok(at(s).distanceTo(at(plain)) < 0.03, `back to the plain pose: ${at(s).distanceTo(at(plain)).toFixed(3)} m off`);
  s.animator.setIdle(0, 0);
  for (let i = 0; i < 90; i++) {
    s.animator.setPose({ ...view('kr7'), flags: BASE | PFLAG.CROUCHED });
    s.animator.update(DT);
  }
  const crouched = stand('kr7', false, 0, 0);
  for (let i = 0; i < 90; i++) {
    crouched.animator.setPose({ ...view('kr7'), flags: BASE | PFLAG.CROUCHED });
    crouched.animator.update(DT);
  }
  assert.ok(at(s).distanceTo(at(crouched)) < 0.05, 'crouched, the idle lets go of the gun');
  for (const x of [plain, s, crouched]) x.dispose();
});
