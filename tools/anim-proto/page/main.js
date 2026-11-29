// Side by side: today's procedural animator (left) vs mocap retargeted onto the same soldier (right).
// Both soldiers share one view (position, velocity, flags, weapon) and one camera; each half renders
// only its own soldier. The right soldier runs the same animator for its upper body (aim, arms, gun),
// then its pelvis, legs and lower spine are replaced by the mocap clip and spine3 is solved so the
// chest keeps the procedural model-space orientation (the aim stays exactly the animator's).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createSoldier } from '@game/models/character/soldier.js';
import { loadScanSoldier, prepareScanTextures } from '@game/models/character/scanSoldier.js';
import { createKitMaterials } from '@game/models/character/kitMaterial.js';
import { createWeaponRack } from '@game/models/character/weaponRack.js';
import { createWeaponModels } from '@game/models/weapons/index.js';
import { B, REST } from '@game/models/character/rig.js';
import { PFLAG } from '@shared/constants.js';

const W = 1280;
const H = 720;
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9aa6b2);
scene.fog = new THREE.Fog(0x9aa6b2, 25, 70);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
scene.add(new THREE.HemisphereLight(0xdfe8f0, 0x5a5048, 0.6));
const sun = new THREE.DirectionalLight(0xfff1dd, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -4;
sun.shadow.camera.right = 4;
sun.shadow.camera.top = 4;
sun.shadow.camera.bottom = -4;
sun.shadow.camera.near = 0.5;
sun.shadow.camera.far = 30;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);

// Ground: concrete with a 1 m grid (and 25 cm ticks) so a sliding foot is visible.
{
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = '#7b7d7e';
  g.fillRect(0, 0, 1024, 1024);
  const img = g.getImageData(0, 0, 1024, 1024);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 14;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  // 4 m tile: 1 m lines every 256 px, 25 cm ticks every 64 px
  g.strokeStyle = 'rgba(40,40,40,0.35)';
  g.lineWidth = 2;
  for (let k = 0; k <= 1024; k += 64) {
    g.beginPath();
    g.moveTo(k, 0);
    g.lineTo(k, 1024);
    g.moveTo(0, k);
    g.lineTo(1024, k);
    g.stroke();
  }
  g.strokeStyle = 'rgba(20,20,20,0.75)';
  g.lineWidth = 5;
  for (let k = 0; k <= 1024; k += 256) {
    g.beginPath();
    g.moveTo(k, 0);
    g.lineTo(k, 1024);
    g.moveTo(0, k);
    g.lineTo(1024, k);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(100, 100);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.colorSpace = THREE.SRGBColorSpace;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
}

const camera = new THREE.PerspectiveCamera(38, 640 / 720, 0.1, 200);

const status = (s) => {
  document.getElementById('seg').textContent = s;
};

async function boot() {
  status('loading');
  const ok = await loadScanSoldier({ base: '/models/soldier/' });
  if (!ok) throw new Error('scan soldier did not load');
  prepareScanTextures(8, renderer);
  const ctx = {};
  try {
    const wm = createWeaponModels({ localFinishes: true, prewarm: false });
    await wm.init(ctx);
    ctx.weaponModels = wm;
  } catch (e) {
    console.warn('weapon models unavailable, stand-ins', e);
  }
  const env = { ctx, materials: createKitMaterials(ctx), weapons: createWeaponRack(ctx) };
  await env.materials.warmup?.();
  const clips = await (await fetch('./clips.json')).json();
  return { env, clips };
}

const { env, clips } = await boot();
const left = createSoldier(env, { team: 0, lod: 0, weaponId: 'kr7' });
const right = createSoldier(env, { team: 0, lod: 0, weaponId: 'kr7' });
scene.add(left.object, right.object);

// ---------------------------------------------------------------- timeline
const C = clips;
const D = Math.SQRT1_2;
// speed = the game's speed for that move; a loop plays at rate = speed / clip speed (kept within +-20 %)
const SEGS = [
  { label: 'RUN  4.6 m/s', clip: 'run', speed: 4.6, dir: [0, -1], dur: 2.4 },
  { label: 'STRAFE LEFT  4.2 m/s', clip: 'strafeL', speed: 4.2, dir: [-1, 0], dur: 2.2 },
  { label: 'STRAFE RIGHT  4.2 m/s', clip: 'strafeR', speed: 4.2, dir: [1, 0], dur: 2.2 },
  { label: 'ALT STRAFE RIGHT: shuffle 3.55 m/s', clip: 'shuffleR', speed: 3.55, dir: [1, 0], dur: 1.8 },
  { label: 'DIAGONAL FWD-RIGHT  4.4 m/s', clip: 'diagR', speed: 4.4, dir: [D, -D], dur: 2.0 },
  { label: 'DIAGONAL FWD-LEFT  4.4 m/s (warped run)', clip: 'runDiagL', speed: 4.4, dir: [-D, -D], dur: 2.0 },
  { label: 'BACKPEDAL  3.9 m/s (run reversed)', clip: 'run', speed: 3.9, dir: [0, 1], dur: 2.2, reverse: true },
  { label: 'RISE: DOWNED TO ONE KNEE', once: 'qKneel', start: 0, warp: [[0.62, 2.4]], dur: 1.6, downed: true },
  { label: 'RISE: STAND BACK UP', once: 'qRise', start: 0.2, warp: [[0.95, 2.0]], dur: 1.2 },
  { label: 'DEATH', once: 'qDeath', start: 0, warp: [], dur: 2.6, die: true },
];
const SOURCE = {
  run: 'CMU 16_45 run',
  strafeL: 'CMU 78_24 run, hips turned',
  strafeR: 'CMU 78_24 (mirrored), hips turned',
  shuffleR: 'CMU 78_29 lateral shuffle',
  diagR: 'CMU 78_24 (mirrored)',
  runDiagL: 'CMU 16_45 run turned 45 deg',
  qKneel: 'Quaternius UAL1 Fixing_Kneeling (CC0)',
  qRise: 'Quaternius UAL1 Fixing_Kneeling end (CC0)',
  qDeath: 'Quaternius UAL1 Death01 (CC0)',
};
let acc = 0;
for (const s of SEGS) {
  s.t0 = acc;
  acc += s.dur;
  if (s.clip) s.rate = s.speed / C[s.clip].speed;
  else {
    s.speed = 0;
    s.rate = s.warp.length ? s.warp[0][1] : 1;
  }
}
const TOTAL = acc;
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId: 'kr7', lean: 0 };
let time = 0;
let segIndex = -1;
let dead = false;
let deathAt = 0;

// ---------------------------------------------------------------- mocap layers
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
function makePose() {
  return { q: Array.from({ length: 24 }, () => new THREE.Quaternion()), p: new THREE.Vector3() };
}
function sample(clip, t, out) {
  const n = clip.frames;
  let f = t * clip.fps;
  if (clip.loop) f = ((f % n) + n) % n;
  else f = Math.min(Math.max(f, 0), n - 1);
  const a = Math.floor(f);
  const b = clip.loop ? (a + 1) % n : Math.min(a + 1, n - 1);
  const u = f - a;
  for (let i = 0; i < 24; i++) {
    const ia = (a * 24 + i) * 4;
    const ib = (b * 24 + i) * 4;
    out.q[i].set(clip.q[ia], clip.q[ia + 1], clip.q[ia + 2], clip.q[ia + 3]);
    _q.set(clip.q[ib], clip.q[ib + 1], clip.q[ib + 2], clip.q[ib + 3]);
    out.q[i].slerp(_q, u);
  }
  out.p.set(clip.p[a * 3], clip.p[a * 3 + 1], clip.p[a * 3 + 2]).lerp(_v.set(clip.p[b * 3], clip.p[b * 3 + 1], clip.p[b * 3 + 2]), u);
  return out;
}
const _v = new THREE.Vector3();
let layer = null; // {clip, t, once, rate, origin}
let prevLayer = null;
let fade = 1;
const poseA = makePose();
const poseB = makePose();
const mocap = makePose();

const MATCH = [B.THIGH_L, B.SHIN_L, B.FOOT_L, B.THIGH_R, B.SHIN_R, B.FOOT_R];
function startLayer(seg) {
  prevLayer = layer;
  fade = prevLayer ? 0 : 1;
  const id = seg.clip || seg.once;
  const clip = C[id];
  // A loop starts at the frame whose legs best match the pose shown now (phase matching), so the
  // crossfade never mixes a planted foot with a swinging one.
  let t0 = seg.once ? seg.start || 0 : 0;
  if (!seg.once && prevLayer) {
    let best = Infinity;
    for (let f = 0; f < clip.frames; f++) {
      let d = 0;
      for (const b of MATCH) {
        const i = (f * 24 + b) * 4;
        _q.set(clip.q[i], clip.q[i + 1], clip.q[i + 2], clip.q[i + 3]);
        d += _q.angleTo(mocap.q[b]);
      }
      if (d < best) {
        best = d;
        t0 = f / clip.fps;
      }
    }
  }
  layer = { id, clip, t: t0, once: !!seg.once, rate: seg.rate, warp: seg.warp || [], reverse: !!seg.reverse, origin: new THREE.Vector3(mocap.p.x, 0, mocap.p.z) };
  if (!seg.once) layer.origin.set(0, 0, 0);
}
function advanceLayer(L, dt, speed) {
  if (!L) return;
  if (L.once) {
    // piecewise time warp: [[until clip time, rate], ...], then 1
    let r = 1;
    for (const [until, rate] of L.warp) if (L.t < until) {
      r = rate;
      break;
    }
    L.t += dt * r;
  } else L.t += ((L.reverse ? -1 : 1) * (dt * speed)) / L.clip.speed;
}
function sampleLayer(L, out) {
  sample(L.clip, L.t, out);
  out.p.x += L.origin.x;
  out.p.z += L.origin.z;
  return out;
}

// ---------------------------------------------------------------- foot lock (two-bone IK)
// A foot that is down (lowest sole point < 6 cm, ball moving < 1.5 m/s) is pinned where it touched down and
// held on the ground (the lowest sole point at y = 0); the correction fades out over 0.15 s after lift-off.
// The foot keeps the clip's orientation; the knee stays in the clip's knee plane. A kneeling leg is left alone.
const RELEASE = +(globalThis.process?.env?.RELEASE || 0.1); // a pinned foot lets go once the clip has slid this far from it
const LEGS = [
  [B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L],
  [B.THIGH_R, B.KNEE_R, B.SHIN_R, B.FOOT_R],
];
const footState = [0, 1].map(() => ({ on: false, lx: 0, lz: 0, cx: 0, cy: 0, cz: 0, w: 0, prev: new THREE.Vector3(), has: false }));
const restV = (b) => new THREE.Vector3(REST[b * 3], REST[b * 3 + 1], REST[b * 3 + 2]);
const LEN1 = 0.425;
const LEN2 = 0.425;
const ik = { locks: 0 };
let pelvisDrop = 0;
function footLock(pose, root, dt, enabled) {
  // pass 1: where each locked foot wants its ankle
  const plans = LEGS.map(([th, kn, sh, ft], k) => {
    const F = footState[k];
    const Mp = pose.q[0];
    const Mth = Mp.clone().multiply(pose.q[th]);
    const H = restV(th).applyQuaternion(Mp).add(pose.p);
    const Msh = Mth.clone().multiply(pose.q[sh]);
    const K = restV(sh).applyQuaternion(Mth).add(H);
    const Mft = Msh.clone().multiply(pose.q[ft]);
    const A = restV(ft).applyQuaternion(Msh).add(K);
    let low = 9;
    for (const sp of SOLE) low = Math.min(low, sp.clone().applyQuaternion(Mft).add(A).y + root.y);
    const ball = SOLE[1].clone().applyQuaternion(Mft).add(A).add(root);
    const speed = F.has && dt > 0 ? Math.hypot(ball.x - F.prev.x, ball.z - F.prev.z) / dt : 0;
    F.prev.copy(ball);
    F.has = true;
    const kneeling = K.y + root.y < 0.12;
    if (!enabled || kneeling) {
      F.on = false;
      F.w = Math.max(0, F.w - dt / 0.15);
    } else {
      if (!F.on && low < 0.06 && speed < 1.5) {
        F.on = true;
        F.lx = ball.x;
        F.lz = ball.z;
        ik.locks++;
      } else if (F.on && (low > 0.09 || speed > 2.5 || Math.hypot(F.lx - ball.x, F.lz - ball.z) > RELEASE)) F.on = false;
      if (F.on) {
        F.cx = F.lx - ball.x;
        F.cz = F.lz - ball.z;
        F.cy = low <= 0 ? -low : -low * Math.min(1, Math.max(0, (0.05 - low) / 0.03)); // pull down only a foot that is nearly down
        F.w = 1;
      } else F.w = Math.max(0, F.w - dt / 0.15);
    }
    // a swinging foot that would pass through the floor is lifted onto it
    const lift = !F.on && enabled && !kneeling && low < 0 ? -low : 0;
    const T = A.clone().add(new THREE.Vector3(F.cx * F.w, F.cy * F.w + lift, F.cz * F.w));
    return { th, kn, sh, ft, F, Mth, Msh, Mft, H, K, A, T, lift };
  });
  // the pelvis comes down (filtered) when a pinned foot is out of reach, so the leg is never locked straight
  let need = 0;
  for (const pl of plans) if (pl.F.w > 0) need = Math.max(need, pl.T.distanceTo(pl.H) - (LEN1 + LEN2) * 0.985);
  const k = 1 - Math.exp(-(need > pelvisDrop ? 30 : 8) * dt);
  pelvisDrop += (Math.min(need, 0.08) - pelvisDrop) * k;
  if (pelvisDrop > 1e-4) {
    pose.p.y -= pelvisDrop;
    for (const pl of plans) {
      pl.H.y -= pelvisDrop;
      pl.K.y -= pelvisDrop;
      pl.A.y -= pelvisDrop;
      if (pl.F.w <= 0 && pl.lift <= 0) pl.T.y -= pelvisDrop; // a free foot just rides down with the body
    }
  }
  // pass 2: two-bone solve
  for (const pl of plans) {
    const { th, kn, sh, ft, F, Mth, Msh, Mft, H, K, A, T, lift } = pl;
    if (F.w <= 0 && lift <= 0) continue;
    const Mp = pose.q[0];
    const HT = T.clone().sub(H);
    const d = Math.min(Math.max(HT.length(), 0.05), (LEN1 + LEN2) * 0.9995);
    const dir = HT.normalize();
    const a = (LEN1 * LEN1 - LEN2 * LEN2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, LEN1 * LEN1 - a * a));
    const KH = K.clone().sub(H);
    const pole = KH.clone().sub(dir.clone().multiplyScalar(KH.dot(dir)));
    if (pole.lengthSq() < 1e-8) pole.set(0, 0, -1).applyQuaternion(Mth);
    pole.normalize();
    const K2 = H.clone().add(dir.clone().multiplyScalar(a)).add(pole.multiplyScalar(h));
    const T2 = H.clone().add(dir.clone().multiplyScalar(d));
    const R1 = new THREE.Quaternion().setFromUnitVectors(KH.normalize(), K2.clone().sub(H).normalize());
    const Mth2 = R1.clone().multiply(Mth);
    const shinAfter = A.clone().sub(K).applyQuaternion(R1).normalize();
    const R2 = new THREE.Quaternion().setFromUnitVectors(shinAfter, T2.clone().sub(K2).normalize());
    const Msh2 = R2.multiply(R1).multiply(Msh);
    pose.q[th].copy(Mp).invert().multiply(Mth2);
    pose.q[sh].copy(Mth2).invert().multiply(Msh2);
    pose.q[ft].copy(Msh2).invert().multiply(Mft);
    pose.q[kn].identity().slerp(pose.q[sh], 0.5);
  }
}

// ---------------------------------------------------------------- composition
// Pelvis and legs from the clip. From spine1 up the body keeps the animator's model-space orientation, so the
// head and the gun stay where the animator puts them (only carried by the clip's pelvis position).
const LOWER = [B.PELVIS, B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L, B.THIGH_R, B.KNEE_R, B.SHIN_R, B.FOOT_R];
const proc = makePose();
const lastOut = makePose();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const mp3 = new THREE.Quaternion();
const m2 = new THREE.Quaternion();
function applyLayered(soldier, m, full) {
  const bones = soldier.bones;
  for (let i = 0; i < 24; i++) {
    bones[i].matrix.decompose(_p, proc.q[i], _s);
    if (i === 0) proc.p.copy(_p);
  }
  if (full >= 1) {
    for (let i = 0; i < 24; i++) bones[i].matrix.compose(i === 0 ? m.p : _p.set(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]), m.q[i], ONE);
    lastOut.p.copy(m.p);
    for (let i = 0; i < 24; i++) lastOut.q[i].copy(m.q[i]);
    return;
  }
  if (full > 0) {
    // into the full-body clip from the last layered pose (no arm snap)
    for (let i = 0; i < 24; i++) {
      _q2.copy(lastOut.q[i]).slerp(m.q[i], full);
      bones[i].matrix.compose(i === 0 ? _v.copy(lastOut.p).lerp(m.p, full) : _p.set(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]), _q2, ONE);
    }
    return;
  }
  // chest (spine3) model-space rotation of the procedural pose
  mp3.copy(proc.q[0]).multiply(proc.q[1]); // spine1's model-space rotation in the animator's pose
  for (const b of LOWER) proc.q[b].copy(m.q[b]);
  m2.copy(proc.q[0]).invert();
  proc.q[1].copy(m2).multiply(mp3);
  proc.p.copy(m.p);
  footLock(proc, soldier.object.position, lastDt, true);
  for (let i = 0; i < 24; i++) bones[i].matrix.compose(i === 0 ? proc.p : _p.set(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]), proc.q[i], ONE);
  lastOut.p.copy(proc.p);
  for (let i = 0; i < 24; i++) lastOut.q[i].copy(proc.q[i]);
}

// ---------------------------------------------------------------- metrics
const SOLE = [new THREE.Vector3(0, -0.1, 0.07), new THREE.Vector3(0, -0.1, -0.125), new THREE.Vector3(0, -0.1, -0.2)];
function makeMeter() {
  return { feet: [0, 1].map(() => ({ planted: false, slide: 0, last: new THREE.Vector3() })), prevQ: null, seg: {}, trace: [], popBone: [] };
}
const meters = { left: makeMeter(), right: makeMeter() };
const _m = new THREE.Matrix4();
const _w = new THREE.Vector3();
const _fwd = new THREE.Vector3();
function segStats(meter, name) {
  return (meter.seg[name] ||= { slideMax: 0, slideSum: 0, episodes: 0, soleMin: 9, popMax: 0, pops: [], muzzleMax: 0, muzzleSum: 0, muzzleN: 0 });
}
function measure(soldier, meter, name, aliveAim) {
  soldier.object.updateMatrixWorld(true);
  const st = segStats(meter, name);
  [B.FOOT_L, B.FOOT_R].forEach((foot, k) => {
    const mw = soldier.bones[foot].matrixWorld;
    let low = 9;
    for (const s of SOLE) low = Math.min(low, _w.copy(s).applyMatrix4(mw).y);
    st.soleMin = Math.min(st.soleMin, low);
    const ball = _w.copy(SOLE[1]).applyMatrix4(mw);
    const f = meter.feet[k];
    const step = Math.hypot(ball.x - f.last.x, ball.z - f.last.z);
    // contact: on the ground and not swinging (a swing moves the foot at 3+ m/s)
    const planted = low < 0.03 && step / lastDt < 1.2;
    if (planted && f.planted) f.slide += step;
    meter.trace.push(+low.toFixed(3), +(step / lastDt).toFixed(2));
    if (!planted && f.planted) {
      st.slideMax = Math.max(st.slideMax, f.slide);
      st.slideSum += f.slide;
      st.episodes++;
      f.slide = 0;
    }
    f.planted = planted;
    f.last.copy(ball);
  });
  // pops: per-step change of each bone's world rotation
  const qs = soldier.bones.map((b) => new THREE.Quaternion().setFromRotationMatrix(_m.extractRotation(b.matrixWorld)));
  if (meter.prevQ) {
    let mx = 0;
    let who = -1;
    for (let i = 0; i < 24; i++) {
      const a = (qs[i].angleTo(meter.prevQ[i]) * 180) / Math.PI;
      if (a > mx) {
        mx = a;
        who = i;
      }
    }
    if (mx > 20) meter.popBone.push([+time.toFixed(3), who, +mx.toFixed(1)]);
    st.popMax = Math.max(st.popMax, mx);
    st.pops.push(mx);
  }
  meter.prevQ = qs;
  if (aliveAim) {
    const gun = soldier.anchors.handR.children[0];
    if (gun) {
      gun.updateMatrixWorld(true);
      _fwd.set(0, 0, -1).transformDirection(gun.matrixWorld);
      const err = (Math.acos(Math.min(1, Math.max(-1, _fwd.z * -1))) * 180) / Math.PI; // vs view (yaw 0, pitch 0) = -Z
      st.muzzleMax = Math.max(st.muzzleMax, err);
      st.muzzleSum += err;
      st.muzzleN++;
    }
  }
}

// Aim fidelity: right (mocap) vs left (today, same view so the same procedural upper body) and the drawn head
// against the head hit sphere (HITBOX: r 0.16 at headY 1.64 standing / 1.04 crouched, on the feet axis).
const aimStats = {};
const _h1 = new THREE.Vector3();
const _h2 = new THREE.Vector3();
const _g1 = new THREE.Vector3();
const _g2 = new THREE.Vector3();
let crouchT = 0;
function compareAim(name, crouched, tInSeg) {
  crouchT += Math.max(-lastDt / 0.16, Math.min(lastDt / 0.16, (crouched ? 1 : 0) - crouchT));
  const st = (aimStats[name] ||= { headDeltaMax: 0, gunDeltaMax: 0, headSphereMaxL: 0, headSphereMaxR: 0, n: 0, dL: [], dR: [], settledL: 0, settledR: 0 });
  left.anchors.head.getWorldPosition(_h1);
  right.anchors.head.getWorldPosition(_h2);
  const gl = left.anchors.handR.children[0];
  const gr = right.anchors.handR.children[0];
  if (gl && gr) {
    gl.getWorldPosition(_g1);
    gr.getWorldPosition(_g2);
    st.gunDeltaMax = Math.max(st.gunDeltaMax, _g1.distanceTo(_g2));
  }
  st.headDeltaMax = Math.max(st.headDeltaMax, _h1.distanceTo(_h2));
  const headY = 1.64 + (1.04 - 1.64) * crouchT;
  const root = left.object.position;
  const dL = Math.hypot(_h1.x - root.x, _h1.y - (root.y + headY), _h1.z - root.z);
  const dR = Math.hypot(_h2.x - root.x, _h2.y - (root.y + headY), _h2.z - root.z);
  st.headSphereMaxL = Math.max(st.headSphereMaxL, dL);
  st.headSphereMaxR = Math.max(st.headSphereMaxR, dR);
  st.dL.push(dL);
  st.dR.push(dR);
  if (tInSeg > 0.5) {
    st.settledL = Math.max(st.settledL, dL);
    st.settledR = Math.max(st.settledR, dR);
  }
  st.n++;
}

// ---------------------------------------------------------------- step
const camPos = new THREE.Vector3(4.1, 1.25, -1.9);
const camTarget = new THREE.Vector3(0, 0.82, 0);
const follow = new THREE.Vector3();
let firstCam = true;
const ACCEL = 40;
let lastDt = 1 / 60;
function substep(dt) {
  time += dt;
  lastDt = dt;
  let i = SEGS.findIndex((s) => time >= s.t0 && time < s.t0 + s.dur);
  if (i < 0) i = SEGS.length - 1;
  const seg = SEGS[i];
  if (i !== segIndex) {
    segIndex = i;
    startLayer(seg);
    document.getElementById('seg').textContent = seg.label;
    document.getElementById('segL').textContent = seg.clip ? `procedural, same velocity` : seg.downed ? 'procedural DOWNED (PFLAG.DOWNED)' : seg.die ? 'procedural death (animator.die)' : 'procedural';
    document.getElementById('segR').textContent = `${SOURCE[seg.clip || seg.once]}  ${seg.clip ? `x${seg.rate.toFixed(2)}${seg.reverse ? ' reversed' : ''}` : seg.warp.length ? `x${seg.warp[0][1]} warp` : 'x1'}`;
    if (seg.die && !dead) {
      dead = true;
      deathAt = time;
      left.animator.die(0, 1, false);
      right.animator.die(0, 1, false);
    }
  }
  // view: velocity toward the segment's
  const tx = seg.clip ? seg.dir[0] * seg.speed : 0;
  const tz = seg.clip ? seg.dir[1] * seg.speed : 0;
  const dx = tx - view.vx;
  const dz = tz - view.vz;
  const d = Math.hypot(dx, dz);
  const stepV = ACCEL * dt;
  if (d <= stepV) {
    view.vx = tx;
    view.vz = tz;
  } else {
    view.vx += (dx / d) * stepV;
    view.vz += (dz / d) * stepV;
  }
  view.x += view.vx * dt;
  view.z += view.vz * dt;
  view.flags = BASE;
  if (seg.crouch) view.flags |= PFLAG.CROUCHED;
  if (seg.downed) view.flags |= PFLAG.DOWNED | PFLAG.CROUCHED; // playerSim forces BUTTON.CROUCH while downed
  view.weaponId = seg.downed ? 'p9' : 'kr7';
  if (dead) view.flags = PFLAG.ON_GROUND;
  const speed = Math.hypot(view.vx, view.vz);

  for (const s of [left, right]) {
    s.animator.setPose(view);
    s.animator.update(dt);
  }
  // mocap
  advanceLayer(layer, dt, speed);
  advanceLayer(prevLayer, dt, speed);
  fade = Math.min(1, fade + dt / 0.25);
  sampleLayer(layer, poseA);
  if (prevLayer && fade < 1) {
    sampleLayer(prevLayer, poseB);
    for (let k = 0; k < 24; k++) mocap.q[k].copy(poseB.q[k]).slerp(poseA.q[k], fade);
    mocap.p.copy(poseB.p).lerp(poseA.p, fade);
  } else {
    for (let k = 0; k < 24; k++) mocap.q[k].copy(poseA.q[k]);
    mocap.p.copy(poseA.p);
  }
  applyLayered(right, mocap, dead ? Math.min(1, (time - deathAt) / 0.2) : 0);

  const name = seg.label;
  measure(left, meters.left, name, !dead);
  measure(right, meters.right, name, !dead);
  if (!dead) compareAim(name, !!(seg.downed || seg.crouch), time - seg.t0);

  // camera: follow the root (shared), critically damped
  const root = left.object.position;
  if (firstCam) {
    follow.copy(root);
    firstCam = false;
  } else {
    // follow the root exactly along the travel, damped only on stops/starts
    follow.lerp(root, 1 - Math.exp(-30 * dt));
  }
  camera.position.copy(follow).add(camPos);
  camera.lookAt(_v.copy(follow).add(camTarget));
  sun.position.copy(follow).add(new THREE.Vector3(4, 9, 3));
  sun.target.position.copy(follow);
}

function render() {
  renderer.setScissorTest(true);
  for (const [s, x, other] of [
    [left, 0, right],
    [right, 640, left],
  ]) {
    s.object.visible = true;
    other.object.visible = false;
    renderer.setViewport(x, 0, 640, 720);
    renderer.setScissor(x, 0, 640, 720);
    renderer.render(scene, camera);
  }
  left.object.visible = right.object.visible = true;
}

window.stepFrame = (dt = 1 / 30, sub = 2) => {
  for (let k = 0; k < sub; k++) substep(dt / sub);
  render();
  return { time, seg: SEGS[segIndex]?.label };
};
window.metrics = () => {
  const out = {};
  for (const side of ['left', 'right']) {
    out[side] = {};
    for (const [k, st] of Object.entries(meters[side].seg)) {
      const pops = st.pops.slice().sort((a, b) => a - b);
      out[side][k] = {
        slideMaxCm: +(st.slideMax * 100).toFixed(1),
        slideMeanCm: st.episodes ? +((st.slideSum / st.episodes) * 100).toFixed(1) : 0,
        plants: st.episodes,
        soleMinCm: +(st.soleMin * 100).toFixed(1),
        popMaxDeg: +st.popMax.toFixed(1),
        popP99Deg: pops.length ? +pops[Math.floor(pops.length * 0.99)].toFixed(1) : 0,
        muzzleMeanDeg: st.muzzleN ? +(st.muzzleSum / st.muzzleN).toFixed(2) : null,
        muzzleMaxDeg: st.muzzleN ? +st.muzzleMax.toFixed(2) : null,
      };
    }
  }
  return out;
};
window.trace = () => ({ left: meters.left.trace, right: meters.right.trace, popsLeft: meters.left.popBone, popsRight: meters.right.popBone });
const p95 = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length * 0.95)] : 0; };
window.aim = () => Object.fromEntries(Object.entries(aimStats).map(([k, v]) => [k, { headDeltaCm: +(v.headDeltaMax * 100).toFixed(1), gunDeltaCm: +(v.gunDeltaMax * 100).toFixed(1), headToSphereTodayCm: { max: +(v.headSphereMaxL * 100).toFixed(1), p95: +(p95(v.dL) * 100).toFixed(1), settledMax: +(v.settledL * 100).toFixed(1) }, headToSphereMocapCm: { max: +(v.headSphereMaxR * 100).toFixed(1), p95: +(p95(v.dR) * 100).toFixed(1), settledMax: +(v.settledR * 100).toFixed(1) } }]));
window.ikLocks = () => ik.locks;
// Frame grab without page.screenshot: the GL canvas plus the labels drawn on a 2D canvas.
const grabCanvas = document.createElement('canvas');
grabCanvas.width = W;
grabCanvas.height = H;
window.grab = () => {
  const g = grabCanvas.getContext('2d');
  g.drawImage(canvas, 0, 0);
  g.fillStyle = '#000';
  g.fillRect(639, 0, 2, H);
  const text = (t, x, y, size, weight, align = 'left') => {
    g.font = `${weight} ${size}px "Segoe UI", Arial, sans-serif`;
    g.textAlign = align;
    g.lineJoin = 'round';
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(0,0,0,0.85)';
    g.strokeText(t, x, y);
    g.fillStyle = '#fff';
    g.fillText(t, x, y);
  };
  text('TODAY: procedural animator (live code)', 14, 28, 15, 600);
  text('same scan soldier, same velocity and flags', 14, 46, 12, 500);
  text('MOCAP retargeted (prototype)', 654, 28, 15, 600);
  text('pelvis + legs from clip, foot-lock IK; upper body + aim procedural', 654, 46, 12, 500);
  text(document.getElementById('segL').textContent, 14, 676, 12, 500);
  text(document.getElementById('segR').textContent, 654, 676, 12, 500);
  text(document.getElementById('seg').textContent, 640, 708, 20, 600, 'center');
  return grabCanvas.toDataURL('image/png');
};
window.TOTAL = TOTAL;
window.SEGS = SEGS.map((s) => ({ label: s.label, t0: s.t0, dur: s.dur, speed: s.speed, rate: s.rate }));
// a first frame
window.stepFrame(0.0001, 1);
window.ready = true;
document.title = 'anim spike ready';
