// Bind the baked soldier LODs to BREACHLINE's 24-bone skeleton and write the runtime asset.
// node convert.mjs <lod0.glb> <lod1.glb> <outDir>
//
// The vertices stay in the source's bind pose (an A-pose, turned to face -Z like our rig). Each of
// our bones gets an inverse bind matrix that carries its part of the mesh from the source joint
// onto ours: boneInverse = T(-BIND) * S, S = T(BIND) * Stretch * Q * T(-sourceJoint), where Q turns
// the source bone's direction onto ours (arms down from the A-pose) and Stretch scales along the
// bone to our segment length. In our bind pose that is the re-posed mesh; animated, every bone
// moves its own part without blending a re-pose twice. Elbow and knee helper bones get no weights.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import * as THREE from 'three';
import { B, BONE_COUNT, BONE_NAMES, BIND, FOOT } from '../../../client/src/models/character/rig.js';

const [lod0Path, lod1Path, outDir] = process.argv.slice(2);
const MAGIC = 0x44534c42; // 'BLSD'
const VERSION = 1;

/** Source joint name -> our bone. */
const MAP = {
  Hips: B.PELVIS,
  Spine02: B.SPINE1,
  Spine01: B.SPINE2,
  Spine: B.SPINE3,
  neck: B.NECK,
  Head: B.HEAD,
  head_end: B.HEAD,
  headfront: B.HEAD,
  LeftShoulder: B.CLAV_L,
  LeftArm: B.UPARM_L,
  LeftForeArm: B.LOARM_L,
  LeftHand: B.HAND_L,
  RightShoulder: B.CLAV_R,
  RightArm: B.UPARM_R,
  RightForeArm: B.LOARM_R,
  RightHand: B.HAND_R,
  LeftUpLeg: B.THIGH_L,
  LeftLeg: B.SHIN_L,
  LeftFoot: B.FOOT_L,
  LeftToeBase: B.FOOT_L,
  RightUpLeg: B.THIGH_R,
  RightLeg: B.SHIN_R,
  RightFoot: B.FOOT_R,
  RightToeBase: B.FOOT_R,
};
/** Our bone -> [source joint it is measured from, source joint at its far end, our bone at its far end]. */
const SEGMENTS = {
  [B.CLAV_L]: ['LeftShoulder', 'LeftArm', B.UPARM_L],
  [B.UPARM_L]: ['LeftArm', 'LeftForeArm', B.LOARM_L],
  [B.LOARM_L]: ['LeftForeArm', 'LeftHand', B.HAND_L],
  [B.CLAV_R]: ['RightShoulder', 'RightArm', B.UPARM_R],
  [B.UPARM_R]: ['RightArm', 'RightForeArm', B.LOARM_R],
  [B.LOARM_R]: ['RightForeArm', 'RightHand', B.HAND_R],
  [B.THIGH_L]: ['LeftUpLeg', 'LeftLeg', B.SHIN_L],
  [B.SHIN_L]: ['LeftLeg', 'LeftFoot', B.FOOT_L],
  [B.THIGH_R]: ['RightUpLeg', 'RightLeg', B.SHIN_R],
  [B.SHIN_R]: ['RightLeg', 'RightFoot', B.FOOT_R],
};
/** Bones that turn with the segment above them (no segment of their own to measure). */
const FOLLOW = { [B.HAND_L]: B.LOARM_L, [B.HAND_R]: B.LOARM_R };
/** Feet keep the boot level and are lifted so the sole sits FOOT.ankle below our ankle (foot planting). */
const FEET = [B.FOOT_L, B.FOOT_R];
/** Our bone -> the source joint that is its pivot. */
const PIVOT = {};
for (const [name, bone] of Object.entries(MAP)) if (PIVOT[bone] === undefined || !/end|front|Toe/.test(name)) PIVOT[bone] = name;

const FLIP = new THREE.Matrix4().makeRotationY(Math.PI); // the source faces +Z, our rig -Z
const bindOf = (bone) => new THREE.Vector3(BIND[bone * 3], BIND[bone * 3 + 1], BIND[bone * 3 + 2]);

async function readLod(path) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(path);
  const root = doc.getRoot();
  const skin = root.listSkins()[0];
  const joints = skin.listJoints().map((j) => j.getName());
  const ibm = skin.getInverseBindMatrices().getArray();
  const jointPos = {};
  joints.forEach((name, i) => {
    const m = new THREE.Matrix4().fromArray(ibm, i * 16).invert().premultiply(FLIP);
    jointPos[name] = new THREE.Vector3().setFromMatrixPosition(m);
  });
  const prim = root.listMeshes()[0].listPrimitives()[0];
  const mat = prim.getMaterial();
  return {
    joints,
    jointPos,
    position: prim.getAttribute('POSITION').getArray(),
    normal: prim.getAttribute('NORMAL').getArray(),
    uv: prim.getAttribute('TEXCOORD_0').getArray(),
    sj: prim.getAttribute('JOINTS_0').getArray(),
    sw: prim.getAttribute('WEIGHTS_0').getArray(),
    index: prim.getIndices().getArray(),
    images: {
      color: mat.getBaseColorTexture().getImage(),
      normal: mat.getNormalTexture().getImage(),
      orm: mat.getMetallicRoughnessTexture().getImage(),
    },
  };
}

/** Per bone: S (source bind space -> our bind space) and the rotation part alone. */
function boneTransforms(jointPos) {
  const S = [];
  const Q = [];
  for (let b = 0; b < BONE_COUNT; b++) {
    S.push(null);
    Q.push(new THREE.Quaternion());
  }
  for (const [boneStr, [from, to, ourTo]] of Object.entries(SEGMENTS)) {
    const bone = Number(boneStr);
    const ds = jointPos[to].clone().sub(jointPos[from]);
    const dOur = bindOf(ourTo).sub(bindOf(bone));
    Q[bone].setFromUnitVectors(ds.clone().normalize(), dOur.clone().normalize());
  }
  for (const [boneStr, parent] of Object.entries(FOLLOW)) Q[Number(boneStr)].copy(Q[parent]);
  const stretch = new Array(BONE_COUNT).fill(1);
  for (const [boneStr, [from, to, ourTo]] of Object.entries(SEGMENTS)) {
    const bone = Number(boneStr);
    stretch[bone] = bindOf(ourTo).sub(bindOf(bone)).length() / jointPos[to].clone().sub(jointPos[from]).length();
  }
  for (let b = 0; b < BONE_COUNT; b++) {
    const name = PIVOT[b];
    if (!name) continue; // helper bones carry no skin
    const p = jointPos[name];
    const ours = bindOf(b);
    let dir = new THREE.Vector3(0, 1, 0);
    if (SEGMENTS[b]) dir = bindOf(SEGMENTS[b][2]).sub(ours).normalize();
    const k = stretch[b];
    // Scale by k along `dir`: I + (k - 1) dir dir^T.
    const sc = new THREE.Matrix4().set(
      1 + (k - 1) * dir.x * dir.x, (k - 1) * dir.x * dir.y, (k - 1) * dir.x * dir.z, 0,
      (k - 1) * dir.y * dir.x, 1 + (k - 1) * dir.y * dir.y, (k - 1) * dir.y * dir.z, 0,
      (k - 1) * dir.z * dir.x, (k - 1) * dir.z * dir.y, 1 + (k - 1) * dir.z * dir.z, 0,
      0, 0, 0, 1,
    );
    if (FEET.includes(b)) ours.y += p.y - FOOT.ankle; // the source ankle is higher above its sole than ours
    const m = new THREE.Matrix4().makeTranslation(ours.x, ours.y, ours.z)
      .multiply(sc)
      .multiply(new THREE.Matrix4().makeRotationFromQuaternion(Q[b]))
      .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
    S[b] = m;
  }
  return { S, Q, stretch };
}

/**
 * The scan's hands are open and splayed (no finger bones): bend the fingers toward the palm so a
 * hand on a rifle grips it. Progressive rotation about the knuckle line: nothing at the knuckles,
 * FINGER_CURL at the tips; the thumb, nearer the wrist, stays. Positions and normals, in place.
 */
const FINGER_CURL = (95 * Math.PI) / 180;
const KNUCKLES = 0.48; // of the hand's length, from the wrist
function curlFingers(lod, position, normal) {
  for (const side of ['Left', 'Right']) {
    const hand = lod.joints.indexOf(`${side}Hand`);
    const wrist = lod.jointPos[`${side}Hand`];
    const axis = wrist.clone().sub(lod.jointPos[`${side}ForeArm`]).normalize();
    const verts = [];
    for (let i = 0; i < position.length / 3; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (lod.sj[i * 4 + k] === hand) w += lod.sw[i * 4 + k];
      if (w > 0.5) verts.push(i);
    }
    const p = new THREE.Vector3();
    const centre = new THREE.Vector3();
    for (const i of verts) centre.add(p.fromArray(position, i * 3));
    centre.divideScalar(verts.length);
    // Palm normal: the hand's thinnest direction (smallest eigenvector of the covariance).
    const m = new Array(9).fill(0);
    for (const i of verts) {
      const d = p.fromArray(position, i * 3).sub(centre);
      const e = [d.x, d.y, d.z];
      for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) m[r * 3 + q] += e[r] * e[q];
    }
    const inv = new THREE.Matrix3().set(...m.map((x, i) => x + (i % 4 === 0 ? 1e-9 : 0))).invert();
    const palm = new THREE.Vector3(0.3, 1, 0.2).normalize();
    for (let it = 0; it < 60; it++) palm.applyMatrix3(inv).normalize();
    palm.sub(axis.clone().multiplyScalar(palm.dot(axis))).normalize();
    if (palm.x * Math.sign(wrist.x) > 0) palm.negate(); // the palm faces the body
    let reach = 0;
    for (const i of verts) reach = Math.max(reach, p.fromArray(position, i * 3).sub(wrist).dot(axis));
    const k0 = reach * KNUCKLES;
    const pivot = wrist.clone().addScaledVector(axis, k0);
    const hinge = new THREE.Vector3().crossVectors(axis, palm).normalize();
    const q = new THREE.Quaternion();
    for (const i of verts) {
      p.fromArray(position, i * 3);
      const t = p.clone().sub(wrist).dot(axis);
      if (t <= k0) continue;
      q.setFromAxisAngle(hinge, Math.min(1, (t - k0) / (reach - k0)) * FINGER_CURL);
      p.sub(pivot).applyQuaternion(q).add(pivot).toArray(position, i * 3);
      p.fromArray(normal, i * 3).applyQuaternion(q).toArray(normal, i * 3);
    }
  }
}

function convertLod(lod, S) {
  const count = lod.position.length / 3;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromArray(lod.position, i * 3).applyMatrix4(FLIP).toArray(position, i * 3);
    v.fromArray(lod.normal, i * 3).applyMatrix4(FLIP).toArray(normal, i * 3);
  }
  curlFingers(lod, position, normal);
  // Skin: source joints -> our bones, merged, the four strongest, normalised.
  const skinIndex = new Uint8Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const acc = new Map();
    for (let k = 0; k < 4; k++) {
      const w = lod.sw[i * 4 + k];
      if (!(w > 0)) continue;
      const bone = MAP[lod.joints[lod.sj[i * 4 + k]]];
      if (bone === undefined) throw new Error(`unmapped joint ${lod.joints[lod.sj[i * 4 + k]]}`);
      acc.set(bone, (acc.get(bone) || 0) + w);
    }
    const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((s, [, w]) => s + w, 0) || 1;
    top.forEach(([bone, w], k) => {
      skinIndex[i * 4 + k] = bone;
      skinWeight[i * 4 + k] = w / sum;
    });
  }
  const triangles = lod.index.length / 3;
  const index = count < 65536 ? new Uint16Array(lod.index) : new Uint32Array(lod.index);
  return { count, triangles, position, normal, uv: new Float32Array(lod.uv), skinIndex, skinWeight, index };
}

/** Bind-pose position of vertex i through the per-bone S matrices (what our skeleton shows at rest). */
function restPosition(out, l, S, i) {
  const p = new THREE.Vector3().fromArray(l.position, i * 3);
  out.set(0, 0, 0);
  for (let k = 0; k < 4; k++) {
    const w = l.skinWeight[i * 4 + k];
    if (w > 0) out.addScaledVector(p.clone().applyMatrix4(S[l.skinIndex[i * 4 + k]]), w);
  }
  return out;
}

const lod0 = await readLod(lod0Path);
const lod1 = await readLod(lod1Path);
const { S, Q, stretch } = boneTransforms(lod0.jointPos);
const l0 = convertLod(lod0, S);
const l1 = convertLod(lod1, S);

// Self-check: our skeleton posed as the source (each bone at its source joint, turned by Q^-1,
// stretch undone) reproduces the source vertices.
{
  let worst = 0;
  const r = new THREE.Vector3();
  const posed = S.map((m, b) => {
    if (!m) return null;
    const ours = bindOf(b);
    // pose matrix P_b = S_b^-1 * T(ours): P_b * T(-ours) * S_b = I
    return m.clone().invert().multiply(new THREE.Matrix4().makeTranslation(ours.x, ours.y, ours.z));
  });
  for (let i = 0; i < l0.count; i++) {
    const p = new THREE.Vector3().fromArray(l0.position, i * 3);
    r.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = l0.skinWeight[i * 4 + k];
      if (!(w > 0)) continue;
      const b = l0.skinIndex[i * 4 + k];
      const ours = bindOf(b);
      const inv = new THREE.Matrix4().makeTranslation(-ours.x, -ours.y, -ours.z).multiply(S[b]);
      r.addScaledVector(p.clone().applyMatrix4(inv).applyMatrix4(posed[b]), w);
    }
    worst = Math.max(worst, r.distanceTo(p));
  }
  console.log('self-check: our skeleton in the source pose reproduces the mesh within', (worst * 1000).toFixed(3), 'mm');
  if (worst > 1e-4) throw new Error('self-check failed');
}
{
  const r = new THREE.Vector3();
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < l0.count; i++) {
    restPosition(r, l0, S, i);
    lo = Math.min(lo, r.y);
    hi = Math.max(hi, r.y);
  }
  console.log('rest pose height', lo.toFixed(3), '..', hi.toFixed(3), 'm; stretch', stretch.map((k, b) => (k !== 1 ? `${BONE_NAMES[b]} ${k.toFixed(3)}` : '')).filter(Boolean).join(', '));
}

// --------------------------------------------------------------- write ----
const boneInverses = new Float32Array(BONE_COUNT * 16);
for (let b = 0; b < BONE_COUNT; b++) {
  const ours = bindOf(b);
  const inv = S[b] ? new THREE.Matrix4().makeTranslation(-ours.x, -ours.y, -ours.z).multiply(S[b]) : new THREE.Matrix4().makeTranslation(-ours.x, -ours.y, -ours.z);
  inv.toArray(boneInverses, b * 16);
}
const blobs = [];
let offset = 0;
const add = (arr) => {
  const pad = (4 - (offset % 4)) % 4;
  if (pad) {
    blobs.push(Buffer.alloc(pad));
    offset += pad;
  }
  const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
  const ref = { offset, length: arr.length, type: arr.constructor.name };
  blobs.push(buf);
  offset += buf.length;
  return ref;
};
const header = {
  version: VERSION,
  bones: BONE_COUNT,
  boneInverses: add(boneInverses),
  lods: [l0, l1].map((l, i) => ({
    vertices: l.count,
    triangles: l.triangles,
    position: add(l.position),
    normal: add(l.normal),
    uv: add(l.uv),
    skinIndex: add(l.skinIndex),
    skinWeight: add(l.skinWeight),
    index: add(l.index),
    textures: { color: `lod${i}-color.jpg`, normal: `lod${i}-normal.jpg`, orm: `lod${i}-orm.jpg` },
  })),
  source: {
    name: 'Soldier (rigged)',
    url: 'https://grab3d.com/models/characters/soldier/',
    license: 'CC0-1.0',
    origin: 'AI-assisted (Meshy image-to-3D, cleaned up in Blender by Grab3D); decimated, re-baked and re-rigged by tools/assets/soldier',
    sha256: 'b1f32017868a6f951c21c45b84646696431e6b4c813d563af37944123f673a59',
    downloaded: '2026-11-13',
  },
};
const json = Buffer.from(JSON.stringify(header));
const jsonPad = Buffer.alloc((4 - (json.length % 4)) % 4, 0x20);
const head = Buffer.alloc(12);
head.writeUInt32LE(MAGIC, 0);
head.writeUInt32LE(VERSION, 4);
head.writeUInt32LE(json.length + jsonPad.length, 8);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'soldier.bin'), Buffer.concat([head, json, jsonPad, ...blobs]));
for (const [i, lod] of [lod0, lod1].entries()) {
  for (const [k, img] of Object.entries(lod.images)) writeFileSync(join(outDir, `lod${i}-${k}.jpg`), Buffer.from(img));
}
writeFileSync(join(outDir, 'LICENSE.txt'), readFileSync(new URL('./SOURCE-LICENSE.txt', import.meta.url)));
console.log('wrote', outDir, 'lod0', l0.triangles, 'triangles', l0.count, 'vertices; lod1', l1.triangles, 'triangles', l1.count, 'vertices');
