// Retarget BVH mocap onto UNKNEEL's 24-bone soldier rig (client/src/models/character/rig.js) and bake clips.
//
//   node bake.mjs <out.json>
//
// Method (world-space delta + per-bone rest alignment, so twist survives and T-pose vs arms-down binds match):
//   C      = clip heading fix (yaw) . G (source facing +Z -> our -Z)
//   A_b    = fromUnitVectors(G . restDir(src segment), bindDir(our segment))       (our bind rotations are identity)
//   T_b(t) = C . S_j(t) . G^-1 . A_b^-1        world rotation of our bone b at frame t (A_b from G . restDir)
//   L_b    = T_parent^-1 . T_b                 local; helpers elbow*/knee* = half of the lower limb's local
// Pelvis: placed so our hip-joint midpoint sits on the scaled source hip-joint midpoint (scale = leg-length ratio).
// Feet: a per-clip pitch trim so the mid-stance foot is flat; then the clip is lifted so the planted sole is on y=0.
// Loops: best seam (pose distance) cycle in a search window, in place (mean velocity removed, kept as `speed`),
// end-to-start error spread linearly over the cycle.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readBVH, fk as bvhFK, restPositions, THREE } from './bvh.mjs';
import { gltfSource } from './gltf.mjs';
// one FK for both source kinds
const fk = (src, f, wq, wp) => (src.kind === 'gltf' ? src.fk(f, wq, wp) : bvhFK(src, f, wq, wp));
import { BONE_NAMES, BONE_PARENT, BIND, B } from '../../../client/src/models/character/rig.js';

// Sources (fetch-sources.sh puts them here; not committed): cmu/*.bvh, ual1/... .glb
const SRC = process.env.ANIM_SRC || fileURLToPath(new URL('./src/', import.meta.url));
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();

// [our bone, source joint (rotation), source joint the segment points to (null: use `dir`), our segment direction]
const bindPos = (b) => V(BIND[b * 3], BIND[b * 3 + 1], BIND[b * 3 + 2]);
const seg = (a, b) => bindPos(b).sub(bindPos(a)).normalize();
const OURS = {
  [B.PELVIS]: seg(B.PELVIS, B.SPINE1),
  [B.SPINE1]: seg(B.SPINE1, B.SPINE2),
  [B.SPINE2]: seg(B.SPINE2, B.SPINE3),
  [B.SPINE3]: seg(B.SPINE3, B.NECK),
  [B.NECK]: seg(B.NECK, B.HEAD),
  [B.HEAD]: V(0, 1, 0),
  [B.CLAV_L]: seg(B.CLAV_L, B.UPARM_L),
  [B.UPARM_L]: seg(B.UPARM_L, B.LOARM_L),
  [B.LOARM_L]: seg(B.LOARM_L, B.HAND_L),
  [B.HAND_L]: V(0, -1, 0),
  [B.CLAV_R]: seg(B.CLAV_R, B.UPARM_R),
  [B.UPARM_R]: seg(B.UPARM_R, B.LOARM_R),
  [B.LOARM_R]: seg(B.LOARM_R, B.HAND_R),
  [B.HAND_R]: V(0, -1, 0),
  [B.THIGH_L]: seg(B.THIGH_L, B.SHIN_L),
  [B.SHIN_L]: seg(B.SHIN_L, B.FOOT_L),
  [B.FOOT_L]: V(0, 0, -1), // flat foot, toes forward (source dir is projected flat too)
  [B.THIGH_R]: seg(B.THIGH_R, B.SHIN_R),
  [B.SHIN_R]: seg(B.SHIN_R, B.FOOT_R),
  [B.FOOT_R]: V(0, 0, -1),
};
const MAPS = {
  style100: {
    [B.PELVIS]: ['Hips', 'Chest'],
    [B.SPINE1]: ['Chest', 'Chest2'],
    [B.SPINE2]: ['Chest2', 'Chest3'],
    [B.SPINE3]: ['Chest4', 'Neck'],
    [B.NECK]: ['Neck', 'Head'],
    [B.HEAD]: ['Head', '@end'],
    [B.CLAV_L]: ['LeftCollar', 'LeftShoulder'],
    [B.UPARM_L]: ['LeftShoulder', 'LeftElbow'],
    [B.LOARM_L]: ['LeftElbow', 'LeftWrist'],
    [B.HAND_L]: ['LeftWrist', '@end'],
    [B.CLAV_R]: ['RightCollar', 'RightShoulder'],
    [B.UPARM_R]: ['RightShoulder', 'RightElbow'],
    [B.LOARM_R]: ['RightElbow', 'RightWrist'],
    [B.HAND_R]: ['RightWrist', '@end'],
    [B.THIGH_L]: ['LeftHip', 'LeftKnee'],
    [B.SHIN_L]: ['LeftKnee', 'LeftAnkle'],
    [B.FOOT_L]: ['LeftAnkle', 'LeftToe', 'flat'],
    [B.THIGH_R]: ['RightHip', 'RightKnee'],
    [B.SHIN_R]: ['RightKnee', 'RightAnkle'],
    [B.FOOT_R]: ['RightAnkle', 'RightToe', 'flat'],
    hips: ['LeftHip', 'RightHip'],
    toes: ['LeftToe', 'RightToe'],
    skip: 0,
  },
  cmu: {
    [B.PELVIS]: ['Hips', 'Spine'],
    [B.SPINE1]: ['LowerBack', 'Spine'],
    [B.SPINE2]: ['Spine', 'Spine1'],
    [B.SPINE3]: ['Spine1', 'Neck1'],
    [B.NECK]: ['Neck1', 'Head'],
    [B.HEAD]: ['Head', '@end'],
    [B.CLAV_L]: ['LeftShoulder', 'LeftArm'],
    [B.UPARM_L]: ['LeftArm', 'LeftForeArm'],
    [B.LOARM_L]: ['LeftForeArm', 'LeftHand'],
    [B.HAND_L]: ['LeftHand', 'LeftHandIndex1'],
    [B.CLAV_R]: ['RightShoulder', 'RightArm'],
    [B.UPARM_R]: ['RightArm', 'RightForeArm'],
    [B.LOARM_R]: ['RightForeArm', 'RightHand'],
    [B.HAND_R]: ['RightHand', 'RightHandIndex1'],
    [B.THIGH_L]: ['LeftUpLeg', 'LeftLeg'],
    [B.SHIN_L]: ['LeftLeg', 'LeftFoot'],
    [B.FOOT_L]: ['LeftFoot', 'LeftToeBase', 'flat'],
    [B.THIGH_R]: ['RightUpLeg', 'RightLeg'],
    [B.SHIN_R]: ['RightLeg', 'RightFoot'],
    [B.FOOT_R]: ['RightFoot', 'RightToeBase', 'flat'],
    hips: ['LeftUpLeg', 'RightUpLeg'],
    toes: ['LeftToeBase', 'RightToeBase'],
    skip: 1, // cgspeed's added T-pose frame
  },
};
MAPS.ual = {
  [B.PELVIS]: ['DEF-hips', 'DEF-spine.001'],
  [B.SPINE1]: ['DEF-spine.001', 'DEF-spine.002'],
  [B.SPINE2]: ['DEF-spine.002', 'DEF-spine.003'],
  [B.SPINE3]: ['DEF-spine.003', 'DEF-neck'],
  [B.NECK]: ['DEF-neck', 'DEF-head'],
  [B.HEAD]: ['DEF-head', '@up'],
  [B.CLAV_L]: ['DEF-shoulder.L', 'DEF-upper_arm.L'],
  [B.UPARM_L]: ['DEF-upper_arm.L', 'DEF-forearm.L'],
  [B.LOARM_L]: ['DEF-forearm.L', 'DEF-hand.L'],
  [B.HAND_L]: ['DEF-hand.L', 'DEF-f_middle.01.L'],
  [B.CLAV_R]: ['DEF-shoulder.R', 'DEF-upper_arm.R'],
  [B.UPARM_R]: ['DEF-upper_arm.R', 'DEF-forearm.R'],
  [B.LOARM_R]: ['DEF-forearm.R', 'DEF-hand.R'],
  [B.HAND_R]: ['DEF-hand.R', 'DEF-f_middle.01.R'],
  [B.THIGH_L]: ['DEF-thigh.L', 'DEF-shin.L'],
  [B.SHIN_L]: ['DEF-shin.L', 'DEF-foot.L'],
  [B.FOOT_L]: ['DEF-foot.L', 'DEF-toe.L', 'flat'],
  [B.THIGH_R]: ['DEF-thigh.R', 'DEF-shin.R'],
  [B.SHIN_R]: ['DEF-shin.R', 'DEF-foot.R'],
  [B.FOOT_R]: ['DEF-foot.R', 'DEF-toe.R', 'flat'],
  hips: ['DEF-thigh.L', 'DEF-thigh.R'],
  skip: 0,
};
const MAPPED = Object.keys(OURS).map(Number);
const HELPERS = [
  [B.ELBOW_L, B.LOARM_L],
  [B.ELBOW_R, B.LOARM_R],
  [B.KNEE_L, B.SHIN_L],
  [B.KNEE_R, B.SHIN_R],
];
// Our hip joints relative to the pelvis joint (bind).
const OUR_HIP_MID = bindPos(B.THIGH_L).add(bindPos(B.THIGH_R)).multiplyScalar(0.5).sub(bindPos(B.PELVIS));
const OUR_LEG = 0.425 + 0.425;
const SOLE = 0.1; // ankle above the sole (rig.js FOOT.ankle)
const yawQ = (a) => Q().setFromAxisAngle(V(0, 1, 0), a);

/** Retarget frames [from, to) of a BVH (source fps) -> {lq: Quaternion[24][], pelvis: Vector3[], fps} at the source rate. */
function retarget(bvh, kind, from, to, opts = {}) {
  const M = MAPS[kind];
  const id = (name) => {
    const j = bvh.byName[name];
    if (j === undefined) throw new Error(`no joint ${name}`);
    return j;
  };
  const rest = bvh.rest ? bvh.rest.wp : restPositions(bvh);
  // source rest world rotations (identity for BVH: its zero-channel pose)
  const restQi = bvh.rest ? bvh.rest.wq.map((q) => q.clone().invert()) : null;
  const s = OUR_LEG / (rest[id(M[B.THIGH_L][0])].distanceTo(rest[id(M[B.SHIN_L][0])]) + rest[id(M[B.SHIN_L][0])].distanceTo(rest[id(M[B.FOOT_L][0])]));
  const G = yawQ(Math.PI);
  // Heading: mean facing over the range (from the hip joints), or a given yaw.
  const wq = [];
  const wp = [];
  let hx = 0;
  let hz = 0;
  const headAt = opts.headingFrame !== undefined ? [opts.headingFrame, opts.headingFrame + 1] : [from, to];
  for (let f = headAt[0]; f < headAt[1]; f++) {
    fk(bvh, f, wq, wp);
    const r = wp[id(M.hips[1])].clone().sub(wp[id(M.hips[0])]).applyQuaternion(G);
    const fwd = V(0, 1, 0).cross(V(r.x, 0, r.z).normalize());
    hx += fwd.x;
    hz += fwd.z;
  }
  // Rotate the mean facing onto -Z.
  const yaw = Math.atan2(hx, hz); // angle of facing from +Z
  const C = yawQ(Math.PI - yaw + (opts.extraYaw || 0)).multiply(G);
  const Gi = G.clone().invert(); // the rest pose maps to our bind through G alone; C = H.G adds the clip's heading
  // Rest alignment per bone.
  const A = {};
  for (const b of MAPPED) {
    const [j, k, mode] = M[b];
    let d;
    if (k === '@up') d = V(0, 1, 0);
    else if (k === '@end') {
      const jj = bvh.joints[id(j)];
      d = jj.end ? V(...jj.end) : V(0, 1, 0);
    } else d = rest[id(k)].clone().sub(rest[id(j)]);
    d.applyQuaternion(G);
    if (mode === 'flat') d.y = 0;
    d.normalize();
    A[b] = Q().setFromUnitVectors(d, OURS[b]).invert(); // A_b^-1
  }
  const out = { lq: [], pelvis: [], fps: 1 / bvh.frameTime, scale: s, C, src: [] };
  const T = new Array(24);
  for (let f = from; f < to; f++) {
    fk(bvh, f, wq, wp);
    for (const b of MAPPED) {
      const j = id(M[b][0]);
      T[b] = C.clone().multiply(wq[j]);
      if (restQi) T[b].multiply(restQi[j]);
      T[b].multiply(Gi).multiply(A[b]);
    }
    const lq = new Array(24);
    for (let b = 0; b < 24; b++) {
      if (T[b] === undefined) continue;
      const p = BONE_PARENT[b];
      // Parent world: our helpers are never parents, so the parent is a mapped bone.
      lq[b] = p < 0 ? T[b].clone() : T[p].clone().invert().multiply(T[b]);
    }
    for (const [h, lower] of HELPERS) lq[h] = Q().slerp(lq[lower], 0.5);
    const hipMid = wp[id(M.hips[0])].clone().add(wp[id(M.hips[1])]).multiplyScalar(0.5).applyQuaternion(C).multiplyScalar(s);
    const pelvis = hipMid.sub(OUR_HIP_MID.clone().applyQuaternion(T[B.PELVIS]));
    out.lq.push(lq);
    out.pelvis.push(pelvis);
    if (opts.validate) {
      const pick = (name) => wp[id(name)].clone().applyQuaternion(C).multiplyScalar(s);
      out.src.push({ kneeL: pick(M[B.SHIN_L][0]), ankleL: pick(M[B.FOOT_L][0]), kneeR: pick(M[B.SHIN_R][0]), ankleR: pick(M[B.FOOT_R][0]), elbowL: pick(M[B.LOARM_L][0]), wristL: pick(M[B.HAND_L][0]), elbowR: pick(M[B.LOARM_R][0]), wristR: pick(M[B.HAND_R][0]), head: pick(M[B.HEAD][0]) });
    }
  }
  return out;
}

/** Our FK: model-space rotations and joint positions of a pose. */
function ourFK(lq, pelvis) {
  const mq = [];
  const mp = [];
  for (let b = 0; b < 24; b++) {
    const p = BONE_PARENT[b];
    if (p < 0) {
      mq[b] = lq[b].clone();
      mp[b] = pelvis.clone();
    } else {
      mq[b] = mq[p].clone().multiply(lq[b]);
      mp[b] = bindPos(b).sub(bindPos(p)).applyQuaternion(mq[p]).add(mp[p]);
    }
  }
  return { mq, mp };
}
const solePoints = (mq, mp, foot) => [V(0, -SOLE, 0.07), V(0, -SOLE, -0.125), V(0, -SOLE, -0.2)].map((v) => v.applyQuaternion(mq[foot]).add(mp[foot]));

/** Foot pitch trim (flat at mid-stance) and ground lift for a retargeted clip, in place. */
function groundClip(clip, { trimFeet = true, groundFrames = null, trimFrames = null } = {}) {
  const n = clip.lq.length;
  if (trimFeet) {
    for (const foot of [B.FOOT_L, B.FOOT_R]) {
      // Mid-stance: the frames where the ankle moves least (bottom 15%).
      const speed = [];
      let prev = null;
      for (let i = 0; i < n; i++) {
        const { mq, mp } = ourFK(clip.lq[i], clip.pelvis[i]);
        const a = mp[foot];
        speed.push({ i, v: prev ? a.distanceTo(prev) : 1, pitch: 0, mq });
        prev = a.clone();
      }
      const sorted = trimFrames ? speed.slice(Math.max(1, trimFrames[0]), trimFrames[1]) : speed.slice(1).sort((x, y) => x.v - y.v).slice(0, Math.max(3, Math.floor(n * 0.15)));
      let pitch = 0;
      for (const s of sorted) {
        const toe = V(0, 0, -1).applyQuaternion(s.mq[foot]);
        pitch += Math.atan2(toe.y, Math.hypot(toe.x, toe.z));
      }
      pitch /= sorted.length;
      clip.footTrim = clip.footTrim || {};
      clip.footTrim[foot] = pitch;
      // Rotate the foot about its own X by +pitch (toe down if it was up) in local space.
      const trim = Q().setFromAxisAngle(V(1, 0, 0), -pitch);
      // Positive toe.y means toes up; rotation about +X by -pitch... verify sign below.
      for (let i = 0; i < n; i++) clip.lq[i][foot].multiply(trim);
      // Check the sign: recompute one mid-stance frame; flip if worse.
      const s0 = sorted[0];
      const { mq } = ourFK(clip.lq[s0.i], clip.pelvis[s0.i]);
      const toe = V(0, 0, -1).applyQuaternion(mq[foot]);
      const after = Math.atan2(toe.y, Math.hypot(toe.x, toe.z));
      if (Math.abs(after) > Math.abs(pitch) * 0.5 + 0.02) {
        const fix = Q().setFromAxisAngle(V(1, 0, 0), 2 * pitch);
        for (let i = 0; i < n; i++) clip.lq[i][foot].multiply(fix);
      }
    }
  }
  // Ground: the 3rd percentile of the lowest sole point over the frames (or the given frames) goes to y = 0.
  const lows = [];
  const range = groundFrames || [0, n];
  for (let i = range[0]; i < range[1]; i++) {
    const { mq, mp } = ourFK(clip.lq[i], clip.pelvis[i]);
    let low = Infinity;
    for (const foot of [B.FOOT_L, B.FOOT_R]) for (const p of solePoints(mq, mp, foot)) low = Math.min(low, p.y);
    lows.push(low);
  }
  lows.sort((a, b) => a - b);
  const g = lows[Math.floor(lows.length * 0.03)];
  for (const p of clip.pelvis) p.y -= g;
  clip.groundShift = g;
}

const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.dot(b))));
const LOOP_BONES = [B.SPINE1, B.SPINE2, B.THIGH_L, B.SHIN_L, B.FOOT_L, B.THIGH_R, B.SHIN_R, B.FOOT_R, B.UPARM_L, B.UPARM_R];

/** Pick the best loop cycle, make it seamless and in place. */
function cutLoop(clip, minS, maxS) {
  const fps = clip.fps;
  const n = clip.lq.length;
  let best = null;
  const minL = Math.round(minS * fps);
  const maxL = Math.round(maxS * fps);
  for (let i = 0; i + minL < n; i += 1) {
    for (let L = minL; L <= maxL && i + L < n; L++) {
      let d = 0;
      for (const b of LOOP_BONES) d += angle(clip.lq[i][b], clip.lq[i + L][b]);
      // pelvis tilt (not yaw): compare the up axis
      const ua = V(0, 1, 0).applyQuaternion(clip.lq[i][B.PELVIS]);
      const ub = V(0, 1, 0).applyQuaternion(clip.lq[i + L][B.PELVIS]);
      d += ua.angleTo(ub) * 2;
      d += Math.abs(clip.pelvis[i].y - clip.pelvis[i + L].y) * 10;
      // heading change over the cycle
      const fa = V(0, 0, -1).applyQuaternion(clip.lq[i][B.PELVIS]);
      const fb = V(0, 0, -1).applyQuaternion(clip.lq[i + L][B.PELVIS]);
      d += Math.abs(Math.atan2(fa.x, -fa.z) - Math.atan2(fb.x, -fb.z)) * 2;
      if (!best || d < best.d) best = { i, L, d };
    }
  }
  const { i, L } = best;
  // Remove the heading change across the cycle: rotate frames progressively about Y (root and pelvis rotation).
  const fa = V(0, 0, -1).applyQuaternion(clip.lq[i][B.PELVIS]);
  const fb = V(0, 0, -1).applyQuaternion(clip.lq[i + L][B.PELVIS]);
  const turn = Math.atan2(-fb.x, -fb.z) - Math.atan2(-fa.x, -fa.z);
  const lq = [];
  const pelvis = [];
  const p0 = clip.pelvis[i].clone();
  p0.y = 0; // keep the height, only the start's ground position is removed
  for (let k = 0; k <= L; k++) {
    const u = k / L;
    const r = yawQ(-turn * u);
    const q = clip.lq[i + k].map((x) => x && x.clone());
    q[B.PELVIS] = r.clone().multiply(q[B.PELVIS]);
    const p = clip.pelvis[i + k].clone().sub(p0);
    // the displacement is rotated about the start (approx. straightening)
    p.applyAxisAngle(V(0, 1, 0), -turn * u);
    lq.push(q);
    pelvis.push(p);
  }
  // Heading: the mean travel direction onto -Z for forward clips is done by the caller's yaw; here keep facing.
  const disp = pelvis[L].clone();
  const vel = disp.clone().divideScalar(L / fps);
  vel.y = 0;
  for (let k = 0; k <= L; k++) pelvis[k].sub(vel.clone().multiplyScalar(k / fps));
  if (vel.length() < 0.15) {
    // An in-place source (no root motion): the speed is how fast the planted feet go back.
    const acc = V(0, 0, 0);
    let n = 0;
    for (const foot of [B.FOOT_L, B.FOOT_R]) {
      const pts = [];
      for (let k = 0; k <= L; k++) {
        const { mq, mp } = ourFK(lq[k], pelvis[k]);
        pts.push(solePoints(mq, mp, foot)[1]);
      }
      const order = pts.map((q, k) => [q.y, k]).filter(([, k]) => k > 0).sort((a, b) => a[0] - b[0]).slice(0, Math.max(3, Math.floor(L * 0.2)));
      for (const [, k] of order) {
        acc.add(pts[k].clone().sub(pts[k - 1]).multiplyScalar(fps));
        n++;
      }
    }
    acc.divideScalar(n);
    acc.y = 0;
    vel.copy(acc).negate();
  }
  // seam: spread the end-start error
  const dP = pelvis[L].clone().sub(pelvis[0]);
  for (let k = 0; k <= L; k++) {
    const u = k / L;
    pelvis[k].sub(dP.clone().multiplyScalar(u));
    for (let b = 0; b < 24; b++) {
      if (!lq[k][b]) continue;
      const delta = lq[L][b].clone().multiply(lq[0][b].clone().invert()); // L(end) L(0)^-1
      const corr = Q().slerp(delta.invert(), u);
      lq[k][b] = corr.multiply(lq[k][b]);
    }
  }
  // centre the in-place pelvis horizontally
  const c = V(0, 0, 0);
  for (let k = 0; k < L; k++) c.add(pelvis[k]);
  c.divideScalar(L);
  c.y = 0;
  for (const p of pelvis) p.sub(c);
  lq.pop();
  pelvis.pop();
  return { lq, pelvis, fps, velocity: vel, speed: vel.length(), seamError: best.d, start: i, length: L, turnDeg: (turn * 180) / Math.PI };
}

/** Mirror a clip left <-> right (reflection x -> -x). */
function mirror(clip) {
  const NAME_MIRROR = BONE_NAMES.map((n, i) => {
    const o = n.endsWith('L') ? n.slice(0, -1) + 'R' : n.endsWith('R') ? n.slice(0, -1) + 'L' : n;
    return BONE_NAMES.indexOf(o) < 0 ? i : BONE_NAMES.indexOf(o);
  });
  const lq = clip.lq.map((q) => {
    const m = new Array(24);
    for (let b = 0; b < 24; b++) {
      const s = q[NAME_MIRROR[b]];
      m[b] = new THREE.Quaternion(s.x, -s.y, -s.z, s.w);
    }
    return m;
  });
  const pelvis = clip.pelvis.map((p) => V(-p.x, p.y, p.z));
  const velocity = clip.velocity ? V(-clip.velocity.x, clip.velocity.y, clip.velocity.z) : undefined;
  return { ...clip, lq, pelvis, velocity };
}

/** Resample to `fps` (slerp), pack as plain arrays. */
function pack(clip, fps, loop) {
  const n = clip.lq.length;
  const dur = loop ? n / clip.fps : (n - 1) / clip.fps;
  const m = Math.max(2, Math.round(dur * fps) + (loop ? 0 : 1));
  const q = [];
  const p = [];
  for (let k = 0; k < m; k++) {
    const t = (k / fps) * clip.fps;
    let a = Math.floor(t);
    let b = a + 1;
    const u = t - a;
    if (loop) {
      a %= n;
      b %= n;
    } else {
      a = Math.min(a, n - 1);
      b = Math.min(b, n - 1);
    }
    for (let bone = 0; bone < 24; bone++) {
      const x = clip.lq[a][bone].clone().slerp(clip.lq[b][bone], u);
      q.push(+x.x.toFixed(5), +x.y.toFixed(5), +x.z.toFixed(5), +x.w.toFixed(5));
    }
    const x = clip.pelvis[a].clone().lerp(clip.pelvis[b], u);
    p.push(+x.x.toFixed(4), +x.y.toFixed(4), +x.z.toFixed(4));
  }
  return { fps, frames: m, loop, duration: m / fps, q, p };
}

// ---------------------------------------------------------------- clips
const UAL1 = 'ual1/Animation Library[Standard]/Godot/AnimationLibrary_Godot_Standard.glb';
const D = Math.SQRT1_2;
const CLIPS = [
  // id, file, kind, source frames [from, to), loop search (s), travel = the direction the cycle is turned to travel in
  { id: 'run', file: 'cmu/16_45.bvh', kind: 'cmu', range: [1, 136], loop: [0.5, 0.85], travel: [0, -1] },
  // orientation-warped run: the same cycle turned 45 deg toward the travel (the chest stays on the aim)
  { id: 'runDiagR', file: 'cmu/16_45.bvh', kind: 'cmu', range: [1, 136], loop: [0.5, 0.85], travel: [D, -D], mirrorAs: 'runDiagL' },
  // CMU 78_24 basketball "DefensiveStraightNoStop": a 4 m/s run that travels 32 deg left of the hips
  { id: 'strafeL', file: 'cmu/78_24.bvh', kind: 'cmu', range: [140, 240], loop: [0.45, 0.85], travel: [-1, 0], mirrorAs: 'strafeR' },
  { id: 'diagL', file: 'cmu/78_24.bvh', kind: 'cmu', range: [140, 240], loop: [0.45, 0.85], travel: [-D, -D], mirrorAs: 'diagR' },
  // CMU 78_29 "DefensiveMoveSideToSide": a lateral shuffle, ~3 m/s, hips square to the aim
  { id: 'shuffleR', file: 'cmu/78_29.bvh', kind: 'cmu', range: [55, 160], loop: [0.4, 0.9], travel: [1, 0], mirrorAs: 'shuffleL' },
  // Quaternius UAL1 (CC0): kneel down / stand up from Fixing_Kneeling, Death01
  { id: 'qKneel', file: UAL1, anim: 'Fixing_Kneeling', kind: 'ual', range: [0, 45], once: true, standS: 0.1, kneeLift: true },
  { id: 'qRise', file: UAL1, anim: 'Fixing_Kneeling', kind: 'ual', range: [120, 157], once: true, standAt: 'end', kneeLift: true, opts: { headingFrame: 0 } },
  { id: 'qDeath', file: UAL1, anim: 'Death01', kind: 'ual', range: [0, 73], once: true },
];

const outPath = process.argv[2] || fileURLToPath(new URL('../page/clips.json', import.meta.url));
const only = process.argv[3] ? process.argv[3].split(',') : null;
const fpsOut = 60;
const result = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
for (const c of CLIPS) {
  if (only && !only.includes(c.id)) continue;
  const bvh = c.file.endsWith('.glb') ? gltfSource(SRC + c.file, c.anim, 30) : readBVH(SRC + c.file);
  const range = c.range || c.autoRange;
  const from = Math.max(MAPS[c.kind].skip, range[0]);
  const to = Math.min(bvh.frames, range[1]);
  let clip = retarget(bvh, c.kind, from, to, { ...(c.opts || {}), validate: true });
  {
    // Validation: our FK joints vs the scaled source joints (same frame), cm. A mirrored or mis-mapped bone shows up here.
    const keys = { kneeL: B.SHIN_L, ankleL: B.FOOT_L, kneeR: B.SHIN_R, ankleR: B.FOOT_R, elbowL: B.LOARM_L, wristL: B.HAND_L, elbowR: B.LOARM_R, wristR: B.HAND_R, head: B.HEAD };
    const err = Object.fromEntries(Object.keys(keys).map((k) => [k, 0]));
    const right = { kneeL: 0 };
    for (let f = 0; f < clip.lq.length; f++) {
      const { mp } = ourFK(clip.lq[f], clip.pelvis[f]);
      for (const [k, b] of Object.entries(keys)) err[k] += mp[b].distanceTo(clip.src[f][k]);
      if (f === 0 && process.env.DBG) console.log('   f0', ['kneeL','ankleL','head','wristR'].map((k)=>k+' ours '+mp[keys[k]].toArray().map((v)=>v.toFixed(2)).join(',')+' src '+clip.src[0][k].toArray().map((v)=>v.toFixed(2)).join(',')).join(' | '));
    }
    // sanity of handedness: our left knee should be on -X of the pelvis (our left) at rest-like frames
    const { mp } = ourFK(clip.lq[0], clip.pelvis[0]);
    const lx = mp[B.THIGH_L].clone().sub(mp[B.PELVIS]).applyQuaternion(clip.lq[0][B.PELVIS].clone().invert()).x;
    console.log('  validate ' + c.id + ': mean joint error cm ' + Object.entries(err).map(([k, v]) => k + ' ' + ((v / clip.lq.length) * 100).toFixed(1)).join(', ') + '; left hip local x ' + lx.toFixed(3));
  }
  if (c.once) {
    // start at the origin, facing -Z (heading from the first frames)
    clip = retarget(bvh, c.kind, from, to, { headingFrame: from, ...(c.opts || {}) });
    const nF = clip.lq.length;
    const stand = Math.round((c.standS || 0.3) * clip.fps);
    const fr = c.standAt === 'end' ? [nF - stand, nF] : [0, stand];
    groundClip(clip, { trimFrames: fr, groundFrames: fr });
    if (c.kneeLift) {
      // a kneecap is ~6.5 cm in front of/below the knee joint's centre: never let the joint sink below that
      for (let f = 0; f < nF; f++) {
        const { mp } = ourFK(clip.lq[f], clip.pelvis[f]);
        const k = Math.min(mp[B.SHIN_L].y, mp[B.SHIN_R].y);
        if (k < 0.035) clip.pelvis[f].y += 0.035 - k;
      }
    }
    if (c.lieFix) {
      // The fall lands on a crash mat above the standing floor: ease the lying body down onto y = 0.
      const end = nF - 1;
      const { mq, mp } = ourFK(clip.lq[end], clip.pelvis[end]);
      let sole = Infinity;
      for (const foot of [B.FOOT_L, B.FOOT_R]) for (const q of solePoints(mq, mp, foot)) sole = Math.min(sole, q.y);
      let body = Infinity;
      for (const b of [B.PELVIS, B.SPINE2, B.SPINE3, B.HEAD, B.SHIN_L, B.SHIN_R]) body = Math.min(body, mp[b].y);
      const lie = Math.min(sole, body - 0.11);
      const y0 = clip.pelvis[0].y;
      const y1 = clip.pelvis[end].y;
      for (const q of clip.pelvis) q.y -= lie * Math.min(1, Math.max(0, (y0 - q.y) / (y0 - y1)));
      clip.lieShift = lie;
    }
    const p0 = clip.pelvis[0].clone();
    for (const p of clip.pelvis) {
      p.x -= p0.x;
      p.z -= p0.z;
    }
    if (c.mirrorAs) result[c.mirrorAs] = { ...pack(mirror(clip), fpsOut, false), source: c.file + ' (mirrored)' };
    result[c.id] = { ...pack(clip, fpsOut, false), source: c.file, from, to, scale: clip.scale, groundShift: clip.groundShift, footTrim: clip.footTrim, lieShift: clip.lieShift };
  } else {
    groundClip(clip);
    const loop = cutLoop(clip, c.loop[0], c.loop[1]);
    if (c.travel) {
      // rotate the whole cycle so its travel points along c.travel ([x, z])
      const want = Math.atan2(c.travel[0], c.travel[1]);
      const have = Math.atan2(loop.velocity.x, loop.velocity.z);
      const r = yawQ(want - have);
      for (let k = 0; k < loop.lq.length; k++) {
        loop.lq[k][B.PELVIS] = r.clone().multiply(loop.lq[k][B.PELVIS]);
        loop.pelvis[k].applyQuaternion(r);
      }
      loop.velocity.applyQuaternion(r);
      loop.travelFix = ((want - have) * 180) / Math.PI;
    }
    result[c.id] = { ...pack(loop, fpsOut, true), source: c.file, from: from + loop.start, length: loop.length, speed: loop.speed, velocity: [loop.velocity.x, loop.velocity.z], seamError: loop.seamError, turnDeg: loop.turnDeg, travelFixDeg: loop.travelFix, scale: clip.scale, footTrim: clip.footTrim };
    if (c.mirrorAs) {
      const m = mirror(loop);
      result[c.mirrorAs] = { ...pack(m, fpsOut, true), source: c.file + ' (mirrored)', speed: m.speed, velocity: [m.velocity.x, m.velocity.z] };
    }
  }
  const r = result[c.id];
  console.log(`fix ${r.travelFixDeg?.toFixed(0) ?? '-'} ${c.id.padEnd(8)} ${c.file.padEnd(26)} frames ${r.frames} dur ${r.duration.toFixed(2)}s speed ${r.speed?.toFixed(2) ?? '-'} vel ${r.velocity ? r.velocity.map((v) => v.toFixed(2)).join(',') : '-'} seam ${r.seamError?.toFixed(2) ?? '-'} turn ${r.turnDeg?.toFixed(1) ?? '-'} scale ${r.scale.toFixed(4)} ground ${r.groundShift?.toFixed(3) ?? '-'} trim ${r.footTrim ? Object.values(r.footTrim).map((v) => ((v * 180) / Math.PI).toFixed(1)).join('/') : '-'}`);
}
fs.mkdirSync(outPath.replace(/[\\/][^\\/]+$/, ''), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(result));
console.log('wrote', outPath, (fs.statSync(outPath).size / 1024).toFixed(0), 'KB');
