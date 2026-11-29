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

// ---------------------------------------------------------------- round 3: the seam test
// Mocap drives only the forward run and the two forward diagonals (the CMU 16_45 run, and the same run turned
// 45 deg each way). Everything else is today's animator. A controller decides per frame from the view
// (speed, direction, flags), as the game would: the clip comes in over 0.2 s when the move is a forward or
// forward-diagonal run at 3.22-4.84 m/s (the clip's x0.8-x1.2), and goes out the same way otherwise.
const C = clips;
const D = Math.SQRT1_2;
const MOCAP_CLIPS = { run: C.run, diagR: C.runDiagR, diagL: C.runDiagL };
const SPEED_MIN = 0.8 * C.run.speed;
const SPEED_MAX = 1.2 * C.run.speed;
const BLEND = 0.2;
// script(t) -> [right, forward] m/s in the soldier's frame; flags(t) -> {crouch, downed}
const SEGS = [
  { label: 'STOP > RUN 4.6 > STOP', dur: 3.0, script: (t) => (t < 0.4 || t > 2.2 ? [0, 0] : [0, 4.6]) },
  { label: 'RUN 3.0 m/s (below the clip range: today)', dur: 1.4, script: () => [0, 3.0] },
  { label: 'RUN 5.6 m/s (above the clip range: today)', dur: 1.4, script: () => [0, 5.6] },
  { label: 'RUN > STRAFE RIGHT > RUN', dur: 2.6, script: (t) => (t > 0.8 && t < 1.8 ? [4.2, 0] : [0, 4.6]) },
  { label: 'RUN > BACKPEDAL > RUN', dur: 2.6, script: (t) => (t > 0.8 && t < 1.8 ? [0, -3.9] : [0, 4.6]) },
  { label: 'A/D STUTTER AT SPEED (W held)', dur: 2.0, script: (t) => (Math.floor(t / 0.3) % 2 ? [4.4 * D, 4.4 * D] : [-4.4 * D, 4.4 * D]) },
  { label: 'CROUCH SPAM WHILE RUNNING', dur: 2.0, script: (t) => [0, Math.floor(t / 0.25) % 2 ? 2.4 : 4.6], flags: (t) => ({ crouch: Math.floor(t / 0.25) % 2 === 1 }) },
  { label: 'RUN > DOWNED MID-RUN > RISE > RUN', dur: 2.8, script: (t) => (t > 0.8 && t < 2.2 ? [0, 0] : [0, 4.6]), flags: (t) => ({ downed: t > 0.8 && t < 2.2 }) },
  { label: 'RUN > DEATH MID-RUN', dur: 2.4, script: (t) => (t < 0.8 ? [0, 4.6] : [0, 0]), die: 0.8 },
];
let acc = 0;
for (const s of SEGS) {
  s.t0 = acc;
  acc += s.dur;
}
const TOTAL = acc;
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId: 'kr7', lean: 0 };
let time = 0;
let segIndex = -1;
let dead = false;

// ---------------------------------------------------------------- mocap layers
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
function makePose() {
  return { q: Array.from({ length: 24 }, () => new THREE.Quaternion()), p: new THREE.Vector3() };
}
function sample(clip, t, out) {
  const n = clip.frames;
  let f = t * clip.fps;
  f = ((f % n) + n) % n;
  const a = Math.floor(f);
  const b = (a + 1) % n;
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
const MATCH = [B.THIGH_L, B.SHIN_L, B.FOOT_L, B.THIGH_R, B.SHIN_R, B.FOOT_R];
/** The clip time whose legs best match `pose` (so a blend never crosses a planted foot with a swinging one). */
function matchTime(clip, pose) {
  let best = Infinity;
  let t = 0;
  for (let f = 0; f < clip.frames; f++) {
    let d = 0;
    for (const b of MATCH) {
      const i = (f * 24 + b) * 4;
      _q.set(clip.q[i], clip.q[i + 1], clip.q[i + 2], clip.q[i + 3]);
      d += _q.angleTo(pose.q[b]);
    }
    if (d < best) {
      best = d;
      t = f / clip.fps;
    }
  }
  return t;
}
let mocapW = 0;
let layer = null; // { id, clip, t }
let prevLayer = null;
let clipFade = 1;
const poseA = makePose();
const poseB = makePose();
const mocap = makePose();
const procPose = makePose();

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
// Pelvis and legs: today's pose blended toward the clip by the controller's weight. From spine1 up the body keeps
// the animator's model-space orientation, so the head and the gun stay where the animator puts them.
const LOWER = [B.PELVIS, B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L, B.THIGH_R, B.KNEE_R, B.SHIN_R, B.FOOT_R];
const proc = makePose();
const lastOut = makePose();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const mp3 = new THREE.Quaternion();
const m2 = new THREE.Quaternion();
function readProcedural(soldier, out) {
  for (let i = 0; i < 24; i++) {
    soldier.bones[i].matrix.decompose(_p, out.q[i], _s);
    if (i === 0) out.p.copy(_p);
  }
}
function composeRight(soldier, m, w) {
  const bones = soldier.bones;
  for (let i = 0; i < 24; i++) proc.q[i].copy(procPose.q[i]);
  proc.p.copy(procPose.p);
  if (w <= 0) {
    // exactly today's pose; the foot lock lets go
    for (const F of footState) {
      F.on = false;
      F.w = 0;
      F.has = false;
    }
    pelvisDrop = 0;
  } else {
    mp3.copy(proc.q[0]).multiply(proc.q[1]); // spine1's model-space rotation in the animator's pose
    for (const b of LOWER) proc.q[b].slerp(m.q[b], w);
    proc.p.lerp(m.p, w);
    m2.copy(proc.q[0]).invert();
    proc.q[1].copy(m2).multiply(mp3);
    footLock(proc, soldier.object.position, lastDt, true);
  }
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
    meter.lastPop = mx;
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
// ---------------------------------------------------------------- per-frame gates
// Head: distance from the drawn head to the head hit sphere's centre (HITBOX r 0.16 at headY 1.64 standing,
// 1.04 crouched, crouchT following the sim's 0.16 s ramp), every step, both sides.
const frames = [];
const _h1 = new THREE.Vector3();
const _h2 = new THREE.Vector3();
let crouchT = 0;
function headDist(soldier, out) {
  soldier.anchors.head.getWorldPosition(out);
  const headY = 1.64 + (1.04 - 1.64) * crouchT;
  const root = soldier.object.position;
  return Math.hypot(out.x - root.x, out.y - (root.y + headY), out.z - root.z);
}

// ---------------------------------------------------------------- step
const camSide = new THREE.PerspectiveCamera(38, 640 / 360, 0.1, 200);
const camHead = new THREE.PerspectiveCamera(38, 640 / 360, 0.1, 200);
const sideOff = new THREE.Vector3(4.6, 1.3, -2.1);
const sideAt = new THREE.Vector3(0, 0.9, 0);
const headOff = new THREE.Vector3(0, 1.55, -15);
const headAt = new THREE.Vector3(0, 0.95, 0);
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
  const ts = time - seg.t0;
  if (i !== segIndex) {
    segIndex = i;
    document.getElementById('seg').textContent = seg.label;
  }
  if (seg.die !== undefined && !dead && ts >= seg.die) {
    dead = true;
    left.animator.die(0, 1, false);
    right.animator.die(0, 1, false);
  }
  const fl = seg.flags ? seg.flags(ts) : {};
  const [vr, vf] = dead ? [0, 0] : seg.script(ts);
  // view velocity toward the scripted one (world: x right, -z forward), at the sim's ground acceleration
  const tx = vr;
  const tz = -vf;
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
  if (fl.crouch) view.flags |= PFLAG.CROUCHED;
  if (fl.downed) view.flags |= PFLAG.DOWNED | PFLAG.CROUCHED; // playerSim forces BUTTON.CROUCH while downed
  view.weaponId = fl.downed ? 'p9' : 'kr7';
  if (dead) view.flags = PFLAG.ON_GROUND;
  const speed = Math.hypot(view.vx, view.vz);
  const angle = (Math.atan2(view.vx, -view.vz) * 180) / Math.PI; // 0 forward, + right

  for (const s of [left, right]) {
    s.animator.setPose(view);
    s.animator.update(dt);
  }
  readProcedural(right, procPose);

  // controller
  const eligible = !dead && !fl.downed && !fl.crouch && speed >= SPEED_MIN && speed <= SPEED_MAX && Math.abs(angle) <= 67.5;
  const wasW = mocapW;
  mocapW = Math.min(1, Math.max(0, mocapW + (eligible ? dt : -dt) / BLEND));
  if (eligible) {
    const want = angle > 22.5 ? 'diagR' : angle < -22.5 ? 'diagL' : 'run';
    if (!layer || layer.id !== want) {
      const ref = wasW > 0 ? lastOut : procPose;
      prevLayer = layer && wasW > 0 ? layer : null;
      clipFade = prevLayer ? 0 : 1;
      layer = { id: want, clip: MOCAP_CLIPS[want], t: matchTime(MOCAP_CLIPS[want], ref) };
    }
  } else if (mocapW <= 0) {
    layer = null;
    prevLayer = null;
  }
  const rate = Math.min(1.2, Math.max(0.8, speed / C.run.speed));
  for (const L of [layer, prevLayer]) if (L) L.t += dt * rate * (C.run.speed / L.clip.speed);
  clipFade = Math.min(1, clipFade + dt / 0.15);
  if (layer) {
    sample(layer.clip, layer.t, poseA);
    if (prevLayer && clipFade < 1) {
      sample(prevLayer.clip, prevLayer.t, poseB);
      for (let k = 0; k < 24; k++) mocap.q[k].copy(poseB.q[k]).slerp(poseA.q[k], clipFade);
      mocap.p.copy(poseB.p).lerp(poseA.p, clipFade);
    } else {
      for (let k = 0; k < 24; k++) mocap.q[k].copy(poseA.q[k]);
      mocap.p.copy(poseA.p);
    }
  }
  composeRight(right, mocap, layer ? mocapW : 0);

  measure(left, meters.left, seg.label, false);
  measure(right, meters.right, seg.label, false);
  crouchT += Math.max(-dt / 0.16, Math.min(dt / 0.16, (fl.crouch || fl.downed ? 1 : 0) - crouchT));
  const hL = headDist(left, _h1);
  const hR = headDist(right, _h2);
  const tl = meters.left.trace;
  const tr = meters.right.trace;
  frames.push({
    t: +time.toFixed(4),
    seg: i,
    w: +mocapW.toFixed(3),
    clip: layer ? layer.id : '',
    dead,
    speed: +speed.toFixed(2),
    headL: +hL.toFixed(4),
    headR: +hR.toFixed(4),
    headDelta: +_h1.distanceTo(_h2).toFixed(4),
    popL: +(meters.left.lastPop || 0).toFixed(2),
    popR: +(meters.right.lastPop || 0).toFixed(2),
    feetL: tl.slice(-4),
    feetR: tr.slice(-4),
  });
  const what = layer && layer.id === 'run' ? 'CMU 16_45 run' : layer ? `CMU 16_45 run turned 45 deg ${layer.id === 'diagR' ? 'right' : 'left'}` : '';
  document.getElementById('segR').textContent = layer && mocapW > 0 ? `mocap weight ${mocapW.toFixed(2)}  ${what}  x${rate.toFixed(2)}` : 'today animator (mocap weight 0)';
  document.getElementById('segL').textContent = `today animator  ${speed.toFixed(1)} m/s`;

  const root = left.object.position;
  if (firstCam) {
    follow.copy(root);
    firstCam = false;
  } else follow.lerp(root, 1 - Math.exp(-30 * dt));
  camSide.position.copy(follow).add(sideOff);
  camSide.lookAt(_v.copy(follow).add(sideAt));
  camHead.position.copy(follow).add(headOff);
  camHead.lookAt(_v.copy(follow).add(headAt));
  sun.position.copy(follow).add(new THREE.Vector3(4, 9, 3));
  sun.target.position.copy(follow);
}

function render() {
  renderer.setScissorTest(true);
  for (const [s, other, x, y, cam] of [
    [left, right, 0, 360, camSide],
    [right, left, 640, 360, camSide],
    [left, right, 0, 0, camHead],
    [right, left, 640, 0, camHead],
  ]) {
    s.object.visible = true;
    other.object.visible = false;
    renderer.setViewport(x, y, 640, 360);
    renderer.setScissor(x, y, 640, 360);
    renderer.render(scene, cam);
  }
  left.object.visible = right.object.visible = true;
}

window.stepFrame = (dt = 1 / 30, sub = 2) => {
  for (let k = 0; k < sub; k++) substep(dt / sub);
  render();
  return { time, seg: SEGS[segIndex]?.label };
};
window.metrics = () => ({ mode: 'round3' });
window.trace = () => ({ left: meters.left.trace, right: meters.right.trace, popsLeft: meters.left.popBone, popsRight: meters.right.popBone });
window.aim = () => ({ frames });
// Frame grab without page.screenshot: the GL canvas plus the labels drawn on a 2D canvas.
const grabCanvas = document.createElement('canvas');
grabCanvas.width = W;
grabCanvas.height = H;
window.grab = () => {
  const g = grabCanvas.getContext('2d');
  g.drawImage(canvas, 0, 0);
  g.fillStyle = '#000';
  g.fillRect(639, 0, 2, H);
  g.fillRect(0, 359, W, 2);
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
  text('TODAY (live animator) - side', 12, 22, 14, 600);
  text('MOCAP run + forward diagonals, else today - side', 652, 22, 14, 600);
  text('TODAY - head-on, 15 m', 12, 382, 14, 600);
  text('MOCAP - head-on, 15 m', 652, 382, 14, 600);
  text(document.getElementById('segL').textContent, 12, 346, 12, 500);
  text(document.getElementById('segR').textContent, 652, 346, 12, 500);
  text(document.getElementById('seg').textContent, 640, 710, 18, 600, 'center');
  return grabCanvas.toDataURL('image/png');
};
window.TOTAL = TOTAL;
window.SEGS = SEGS.map((s) => ({ label: s.label, t0: s.t0, dur: s.dur }));
// a first frame
window.stepFrame(0.0001, 1);
window.ready = true;
document.title = 'anim spike ready';
