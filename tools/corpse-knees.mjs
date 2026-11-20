#!/usr/bin/env node
// Corpse knees over a fixed set of seeded death falls: do they cross, snap, fold back, sink? The real
// client animator (createSoldier) of a checkout, every fall from a living start (standing, running,
// crouched, strafing) into each variant (back, front, side, crumple), both mirrors, 10 seeds (the
// animator tests' seeding): 320 falls, each run at 60 and at 30 fps. Measured on the pose as drawn
// (forward kinematics of the local rotations the bones get, so the death blend is included), in the
// soldier's own frame; at death (0), during the blend (B) and after it (A):
//
//   mid       a knee or ankle past the hips' mid-plane (the left one on the right side or the
//             reverse), metres, while the hips lie within 30 degrees of level (on its side a body
//             lets its upper leg down onto the lower one)
//   cross     the left knee or ankle right of the right one, hips frame (poseCheck's legCross),
//             metres, while the hips lie within 30 degrees of level
//   snap      the furthest a knee moves from one frame to the next, metres (and after DEATH_BLEND)
//   back      the knee's bend off the front of the hips, degrees (poseCheck's kneeTwist)
//   inward    how far a bent knee leans inward of straight ahead, degrees (the side, not the front)
//   floor     the lowest knee joint, metres above the ground
//   hip, ankle  the furthest a hip or an ankle joint moves in a frame (how fast the fall itself is)
//   at rest   the hips and the higher ankle and knee at 1.5 s
//
//   node tools/corpse-knees.mjs [--root=<checkout>] [--seeds=1-10] [--headshot] [--json=out.json]
//                               [--trace=variant:start:seed:mirror:fps]
//
// --root measures another checkout (another worktree) with this same script, for before and after.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const flags = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
    const i = a.indexOf('=');
    return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  }),
);
const root = resolve(flags.root || fileURLToPath(new URL('..', import.meta.url)));
const imp = (p) => import(pathToFileURL(resolve(root, p)).href);

const THREE = await imp('node_modules/three/build/three.module.js');
const { PFLAG, MOVE, TEAM } = await imp('shared/constants.js');
const { createSoldier } = await imp('client/src/models/character/soldier.js');
const { createKitMaterials } = await imp('client/src/models/character/kitMaterial.js');
const { createWeaponRack } = await imp('client/src/models/character/weaponRack.js');
const { DEATH_BLEND } = await imp('client/src/models/character/animator.js');
const { Pose } = await imp('client/src/models/character/pose.js');
const { B, BONE_COUNT } = await imp('client/src/models/character/rig.js');

const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
// The first soldier builds (and caches) its weapon and draws random numbers doing it: build it once
// now, so every fall, a traced one too, draws the same seeded numbers.
createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' }).dispose();
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const STARTS = [
  ['standing', 0, 0, 0],
  ['running', 0, 0, -MOVE.WALK_SPEED],
  ['crouched', PFLAG.CROUCHED, 0, 0],
  ['strafing', 0, 4, 0],
  ['sliding', PFLAG.SLIDING | PFLAG.CROUCHED, 0, -7],
];
const VARIANTS = ['back', 'front', 'side', 'crumple'];
/** Seeds `first-last` (1-10 are the tests' own). */
const [SEED0, SEED1] = String(flags.seeds || '1-10').split('-').map(Number);
/** Headshot falls (1.2 times faster, nothing braces): --hs=0, 1 or 0,1. */
const HS = String(flags.hs ?? (flags.headshot ? '1' : '0')).split(',').map(Number);

const drawn = new Pose();
const R = new THREE.Vector3();
const a = new THREE.Vector3();
const F = new THREE.Vector3();
const O = new THREE.Vector3();
const p = new THREE.Vector3();
const inv = new THREE.Quaternion();
const l = new THREE.Vector3();
const r = new THREE.Vector3();

/** Bend direction of one leg against the hips: [lean toward the outside (deg, - = inward), off the front (deg), offset (m)]. */
function bendOf(P, thigh, shin, foot, side) {
  const H = P.mp[thigh];
  const K = P.mp[shin];
  const A = P.mp[foot];
  a.subVectors(A, H);
  const d = a.length();
  if (d < 1e-6) return [0, 0, 0];
  a.multiplyScalar(1 / d);
  R.set(1, 0, 0).applyQuaternion(P.mq[B.PELVIS]);
  F.crossVectors(R, a);
  const fl = F.length();
  if (fl < 0.26) return [0, 0, 0];
  F.multiplyScalar(1 / fl);
  O.crossVectors(a, F).multiplyScalar(side);
  p.subVectors(K, H);
  p.addScaledVector(a, -p.dot(a));
  const m = p.length();
  const f = p.dot(F);
  const o = p.dot(O);
  return [(Math.atan2(o, f) * 180) / Math.PI, (Math.acos(Math.max(-1, Math.min(1, f / (m || 1)))) * 180) / Math.PI, m];
}

/** Hips-frame x of a joint (the soldier's right is +). */
function hipsX(P, i, out) {
  inv.copy(P.mq[B.PELVIS]).invert();
  return out.subVectors(P.mp[i], P.mp[B.PELVIS]).applyQuaternion(inv).x;
}

function seeded(seed) {
  let n = seed >>> 0;
  return () => (n = (n * 1664525 + 1013904223) >>> 0) / 4294967296;
}

/** One fall; `each(frame, t, P)` sees every drawn frame. Returns its worst values. */
function fall(variant, start, seed, mirror, fps, each, headshot = HS[0] === 1) {
  const [, sflags, vx, vz] = STARTS.find((s) => s[0] === start);
  const random = Math.random;
  // The seeding of the knee test in tests/characters-animator.test.js, extended to more seeds.
  Math.random = seeded(seed * 7919 + variant.length * 31 + (mirror ? 17 : 0));
  const out = {
    mid0: -1, midB: -1, midA: -1, cross0: 0, crossB: 0, crossA: 0, inward0: 0, inwardA: 0,
    back: 0, floor: Infinity, floorA: Infinity, snap: 0, snapAt: 0, snapLate: 0, hipStep: 0, ankleStep: 0,
    // How far the hips, chest or head climb back up above their lowest so far (m), and when.
    climb: 0, climbAt: 0, climbPart: '', climbB: 0, climbA: 0, partB: [0, 0, 0], partA: [0, 0, 0],
  };
  const lows = [Infinity, Infinity, Infinity];
  const lowsA = [Infinity, Infinity, Infinity];
  const measureAt = (P) => {
    // While the hips lie within 30 degrees of level (on its side a body lets its upper leg down onto
    // the lower one, across the plane).
    const level = Math.abs(R.set(1, 0, 0).applyQuaternion(P.mq[B.PELVIS]).y) <= 0.5;
    const mid = level ? Math.max(hipsX(P, B.SHIN_L, l), hipsX(P, B.FOOT_L, l), -hipsX(P, B.SHIN_R, r), -hipsX(P, B.FOOT_R, r)) : -1;
    let cross = 0;
    if (level) {
      for (const [li, ri] of [
        [B.SHIN_L, B.SHIN_R],
        [B.FOOT_L, B.FOOT_R],
      ]) cross = Math.max(cross, hipsX(P, li, l) - hipsX(P, ri, r));
    }
    let inward = 0;
    let back = 0;
    for (const [thigh, shin, foot, side] of [
      [B.THIGH_L, B.SHIN_L, B.FOOT_L, -1],
      [B.THIGH_R, B.SHIN_R, B.FOOT_R, 1],
    ]) {
      const [lean, off, m] = bendOf(P, thigh, shin, foot, side);
      if (m > 0.04) {
        inward = Math.max(inward, -lean);
        back = Math.max(back, off);
      }
    }
    return { mid, cross, inward, back };
  };
  try {
    const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: 'kr7' });
    const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx, vy: 0, vz, flags: BASE | sflags, weaponId: 'kr7' };
    const live = 1 / 60;
    for (let i = 0, n = Math.round((0.6 + seed * 0.05) / live); i < n; i++) {
      view.x += vx * live;
      view.z += vz * live;
      s.animator.setPose(view);
      s.animator.update(live);
    }
    {
      const P = s.animator.pose;
      for (let b = 0; b < BONE_COUNT; b++) drawn.lq[b].copy(P.lq[b]);
      drawn.pelvis.copy(P.pelvis);
      drawn.fkRange(0, BONE_COUNT - 1);
      const m = measureAt(drawn);
      out.mid0 = m.mid;
      out.cross0 = m.cross;
      out.inward0 = m.inward;
    }
    s.animator.die(0, 1, headshot, { variant, mirror });
    s.animator.setGround(0, 0);
    const dt = 1 / fps;
    const prev = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const followed = [B.SHIN_L, B.SHIN_R, B.THIGH_L, B.THIGH_R, B.FOOT_L, B.FOOT_R];
    for (let f = 0; f < Math.round(1.5 * fps); f++) {
      s.animator.update(dt);
      const P = s.animator.pose;
      for (let b = 0; b < BONE_COUNT; b++) drawn.lq[b].copy(P.lq[b]);
      drawn.pelvis.copy(P.pelvis);
      drawn.fkRange(0, BONE_COUNT - 1);
      const t = (f + 1) * dt;
      const after = t >= DEATH_BLEND - 1e-9;
      const m = measureAt(drawn);
      if (after) {
        out.midA = Math.max(out.midA, m.mid);
        out.crossA = Math.max(out.crossA, m.cross);
        out.inwardA = Math.max(out.inwardA, m.inward);
      } else {
        out.midB = Math.max(out.midB, m.mid);
        out.crossB = Math.max(out.crossB, m.cross);
      }
      out.back = Math.max(out.back, m.back);
      for (const [i, j] of [B.PELVIS, B.SPINE3, B.HEAD].entries()) {
        const y = drawn.mp[j].y;
        if (y < lows[i]) lows[i] = y;
        if (after) {
          if (y < lowsA[i]) lowsA[i] = y;
          out.climbA = Math.max(out.climbA, y - lowsA[i]);
          out.partA[i] = Math.max(out.partA[i], y - lowsA[i]);
        } else {
          out.climbB = Math.max(out.climbB, y - lows[i]);
          out.partB[i] = Math.max(out.partB[i], y - lows[i]);
        }
        if (y - lows[i] > out.climb) {
          out.climb = y - lows[i];
          out.climbAt = t;
          out.climbPart = ['hips', 'chest', 'head'][i];
        }
      }
      for (let k = 0; k < followed.length; k++) {
        const J = drawn.mp[followed[k]];
        if (k < 2) {
          out.floor = Math.min(out.floor, J.y);
          if (after) out.floorA = Math.min(out.floorA, J.y);
        }
        if (f > 0) {
          const d = J.distanceTo(prev[k]);
          if (k < 2) {
            if (d > out.snap) {
              out.snap = d;
              out.snapAt = t;
            }
            if (t > DEATH_BLEND + 0.02 && d > out.snapLate) out.snapLate = d;
          } else if (k < 4) out.hipStep = Math.max(out.hipStep, d);
          else out.ankleStep = Math.max(out.ankleStep, d);
        }
        prev[k].copy(J);
      }
      each?.(f, t, drawn, s);
    }
    // At rest: the hips and the higher ankle and knee (a leg left up in the air).
    out.restPelvis = drawn.mp[B.PELVIS].y;
    out.restAnkle = Math.max(drawn.mp[B.FOOT_L].y, drawn.mp[B.FOOT_R].y);
    out.restKnee = Math.max(drawn.mp[B.SHIN_L].y, drawn.mp[B.SHIN_R].y);
    s.dispose();
  } finally {
    Math.random = random;
  }
  return out;
}

if (flags.trace) {
  const [variant, start, seed, mirror, fps] = String(flags.trace).split(':');
  const f2 = (x) => (x * 100).toFixed(1).padStart(6);
  const prev = [null, null];
  const worst = fall(variant, start, Number(seed), mirror === "1" || mirror === "true", Number(fps || 60), (f, t, P, s) => {
    const row = [`${t.toFixed(3)}`];
    for (const [k, [thigh, shin, foot, side]] of [
      [B.THIGH_L, B.SHIN_L, B.FOOT_L, -1],
      [B.THIGH_R, B.SHIN_R, B.FOOT_R, 1],
    ].entries()) {
      const K = P.mp[shin];
      const d = prev[k] ? K.distanceTo(prev[k]) : 0;
      prev[k] = K.clone();
      const [lean, off, m] = bendOf(P, thigh, shin, foot, side);
      row.push(`${k ? 'R' : 'L'} x${f2(hipsX(P, shin, l))} y${f2(K.y)} step${f2(d)} lean${lean.toFixed(0).padStart(5)} off${off.toFixed(0).padStart(4)} m${f2(m)}`);
    }
    console.log(row.join(' | '));
  });
  console.log('worst', JSON.stringify(worst));
  process.exit(0);
}

const rows = [];
for (const fps of [60, 30]) {
  for (const variant of VARIANTS) {
    for (const [start] of STARTS) {
      for (let seed = SEED0; seed <= SEED1; seed++) {
        for (const mirror of [false, true]) for (const hs of HS) rows.push({ fps, variant, start, seed, mirror, hs, ...fall(variant, start, seed, mirror, fps, null, hs === 1) });
      }
    }
  }
}

const count = (list, fn) => list.filter(fn).length;
const max = (list, k) => list.reduce((m, x) => Math.max(m, x[k]), -Infinity);
const min = (list, k) => list.reduce((m, x) => Math.min(m, x[k]), Infinity);
const cm = (x) => (x * 100).toFixed(1).padStart(6);
const name = (x) => `${x.variant}${x.mirror ? ' M' : ''} ${x.start}${x.hs ? ' hs' : ''} s${x.seed} ${x.fps}fps`;
console.log(`root ${root}`);
console.log('mid: a knee or ankle past the hips mid-plane; cross: left knee/ankle right of the right one (poseCheck legCross); both while the hips lie within 30 deg of level. B = during the blend, A = after it. climb: hips, chest or head back up above their lowest so far');
for (const fps of [60, 30]) {
  const all = rows.filter((x) => x.fps === fps);
  console.log(`\n${fps} fps: ${all.length} falls`);
  console.log('group                  n  midA>0  crA>6 crB>cr0 snap>15 snap>25 back>70 inwA>2 floor<5 climb>3 clmB>3 clmA>3 | worst midA   crA  snap   hip floor climb clmB clmA');
  const groups = [['all', all]];
  for (const variant of VARIANTS) groups.push([variant, all.filter((x) => x.variant === variant)]);
  for (const start of STARTS.map((s) => s[0])) groups.push([`from ${start}`, all.filter((x) => x.start === start)]);
  if (HS.length > 1) groups.push(['headshots', all.filter((x) => x.hs === 1)]);
  groups.push(['crouched back', all.filter((x) => x.start === 'crouched' && x.variant === 'back')]);
  groups.push(['crouched side', all.filter((x) => x.start === 'crouched' && x.variant === 'side')]);
  groups.push(['strafing front', all.filter((x) => x.start === 'strafing' && x.variant === 'front')]);
  groups.push(['sliding front', all.filter((x) => x.start === 'sliding' && x.variant === 'front')]);
  for (const [label, list] of groups) {
    if (!list.length) continue;
    const c = (fn) => String(count(list, fn)).padStart(7);
    console.log(
      `${label.padEnd(18)} ${String(list.length).padStart(5)}${c((x) => x.midA > 0)}${c((x) => x.crossA > 0.06)}${c((x) => x.crossB > x.cross0 + 0.01)}${c((x) => x.snap > 0.15)}${c((x) => x.snap > 0.25)}${c((x) => x.back > 70.5)}${c((x) => x.inwardA > 2)}${c((x) => x.floor < 0.05)}${c((x) => x.climb > 0.03)}${c((x) => x.climbB > 0.03)}${c((x) => x.climbA > 0.03)} | ` +
        `${cm(max(list, 'midA'))}${cm(max(list, 'crossA'))}${cm(max(list, 'snap'))}${cm(max(list, 'hipStep'))}${cm(min(list, 'floor'))}${cm(max(list, 'climb'))}${cm(max(list, 'climbB'))}${cm(max(list, 'climbA'))}`,
    );
  }
}
console.log('\nclimb by part, worst (cm), during the blend / after it:');
for (const v of VARIANTS) {
  const list = rows.filter((x) => x.variant === v);
  const w = (k, i) => (Math.max(...list.map((x) => x[k][i])) * 100).toFixed(1);
  console.log(`${v.padEnd(9)} hips ${w('partB', 0)} / ${w('partA', 0)}   chest ${w('partB', 1)} / ${w('partA', 1)}   head ${w('partB', 2)} / ${w('partA', 2)}`);
}
const top = (key, dir) => rows.slice().sort((x, y) => dir * (y[key] - x[key])).slice(0, 4);
console.log('\nworst climbs:', top('climb', 1).map((x) => `${name(x)} ${x.climbPart} ${(x.climb * 100).toFixed(1)} cm @${x.climbAt.toFixed(2)}`).join(' | '));
console.log('worst snaps:', top('snap', 1).map((x) => `${name(x)} ${(x.snap * 100).toFixed(1)} cm @${x.snapAt.toFixed(2)}`).join(' | '));
console.log('lowest knees:', top('floor', -1).map((x) => `${name(x)} ${(x.floor * 100).toFixed(1)} cm`).join(' | '));
console.log('\nat rest (1.5 s, 60 fps): mean and highest, cm');
console.log('group                pelvis        higher ankle   higher knee');
for (const variant of VARIANTS) {
  const list = rows.filter((x) => x.fps === 60 && x.variant === variant);
  const mean = (k) => (list.reduce((acc, x) => acc + x[k], 0) / list.length) * 100;
  const hi = (k) => max(list, k) * 100;
  console.log(`${variant.padEnd(18)} ${mean('restPelvis').toFixed(1).padStart(6)} ${hi('restPelvis').toFixed(1).padStart(6)}  ${mean('restAnkle').toFixed(1).padStart(6)} ${hi('restAnkle').toFixed(1).padStart(6)}  ${mean('restKnee').toFixed(1).padStart(6)} ${hi('restKnee').toFixed(1).padStart(6)}`);
}
if (flags.json) writeFileSync(flags.json, JSON.stringify(rows, null, 1));
