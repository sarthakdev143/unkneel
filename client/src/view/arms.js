// The first-person arms: ONE skinned mesh holding both arms (two materials:
// the woven fabric of the sleeve and the knit glove cuff, and the synthetic
// leather of the glove with its moulded guards), posed every frame from two hand frames and two
// finger poses. A hand frame is the pose of the `hand` bone in rig (camera)
// space; the forearm swings from the wrist toward an elbow target and the
// upper sleeve continues to the shoulder, so the arms always leave the screen
// through its lower corners.

import * as THREE from 'three';
import { TEAM_KIT } from '../../../shared/constants.js';
import { buildArm, fingerBindFrames, BONE, BONES_PER_ARM, FORE_LEN, UPPER_LEN, FINGERS, SLOT } from './handGeo.js';
import { POSE_SIZE, P } from './fingerPoses.js';

export const RIGHT = 0;
export const LEFT = 1;

const MAX_WRIST_BEND = 1.15;
/** How much finer than the shared finishes' own texel density the arms' cloth is woven. */
const WEAVE = 1.4;

const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _c = new THREE.Color();
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** Linear colour of each slot for a team kit. */
function slotColours(team) {
  const kit = TEAM_KIT[team] || TEAM_KIT[0];
  const lin = (hex, mul = 1) => {
    _c.setHex(hex);
    return [_c.r * mul, _c.g * mul, _c.b * mul];
  };
  const out = [];
  // A shade under the catalogue colour: the sleeves fill the bottom of the view in full sun.
  out[SLOT.SLEEVE] = lin(kit.fabric, 0.78);
  out[SLOT.HEM] = lin(kit.fabric, 0.6);
  out[SLOT.ARMBAND] = lin(kit.armband);
  // The glove's leather a step lighter than the kit colour, its moulded guards near black: the
  // knuckles and pads read as parts of their own, not as one dark mitten.
  out[SLOT.GLOVE] = lin(kit.glove, 1.85);
  out[SLOT.RUBBER] = lin(0x1f2021);
  out[SLOT.CUFF] = lin(kit.glove, 1.1);
  out[SLOT.STRAP] = lin(kit.gear, 0.3);
  return out;
}

function makeMaterials(ctx) {
  const fallback = (roughness) => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, metalness: 0, vertexColors: true });
  const finish = (id, opts, roughness) => {
    try {
      const base = ctx?.materials?.getFinish?.(id, opts);
      if (base && typeof base.clone === 'function') {
        // A private copy: the colour comes from the mesh, per vertex.
        const mat = base.clone();
        mat.vertexColors = true;
        mat.name = `viewmodel:${id}`;
        return mat;
      }
    } catch (err) {
      ctx?.debug?.reportError?.('viewmodel', err);
    }
    const mat = fallback(roughness);
    mat.name = `viewmodel:${id}:plain`;
    return mat;
  };
  // The sleeve and the glove's knit cuff share the woven finish; the glove itself, its knuckle
  // guard, pads and tabs are synthetic leather (grain, a satin sheen on the moulded parts).
  // Little edge wear: the finishes find edges from the curvature across each pixel, which on
  // an organic mesh is constant per triangle and would mottle the cloth triangle by triangle.
  return [finish('fabric', { tint: 0xffffff, wear: 0.1 }, 0.94), finish('leather', { tint: 0xffffff, wear: 0.15, roughness: 0.62 }, 0.7)];
}

/**
 * @param {any} ctx
 * @returns {{
 *   object: THREE.Group, hands: Array<{p: THREE.Vector3, q: THREE.Quaternion}>, fingers: Float32Array[],
 *   elbows: THREE.Vector3[], shoulders: THREE.Vector3[], solve: () => void, setTeam: (team: number) => void,
 *   triangles: number, dispose: () => void,
 * }}
 */
export function createArms(ctx) {
  const lb = buildArm();
  const count = lb.vertexCount;
  const normals = lb.normals();
  const position = new Float32Array(count * 2 * 3);
  const normal = new Float32Array(count * 2 * 3);
  const color = new Float32Array(count * 2 * 3);
  const skinIndex = new Uint16Array(count * 2 * 4);
  const skinWeight = new Float32Array(count * 2 * 4);
  for (let side = 0; side < 2; side++) {
    const sx = side === RIGHT ? 1 : -1;
    for (let i = 0; i < count; i++) {
      const o = (side * count + i) * 3;
      position[o] = lb.pos[i * 3] * sx;
      position[o + 1] = lb.pos[i * 3 + 1];
      position[o + 2] = lb.pos[i * 3 + 2];
      normal[o] = normals[i * 3] * sx;
      normal[o + 1] = normals[i * 3 + 1];
      normal[o + 2] = normals[i * 3 + 2];
      const w = (side * count + i) * 4;
      for (let k = 0; k < 4; k++) {
        skinIndex[w + k] = lb.bone[i * 4 + k] + side * BONES_PER_ARM;
        skinWeight[w + k] = lb.weight[i * 4 + k];
      }
    }
  }
  // One index buffer, grouped by material; the mirrored arm reverses its winding.
  const index = [];
  const groups = [];
  for (let m = 0; m < 2; m++) {
    const start = index.length;
    const tris = lb.tris[m];
    for (let t = 0; t < tris.length; t += 3) index.push(tris[t], tris[t + 1], tris[t + 2]);
    for (let t = 0; t < tris.length; t += 3) index.push(tris[t] + count, tris[t + 2] + count, tris[t + 1] + count);
    groups.push([start, index.length - start, m]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geometry.setIndex(index);
  for (const g of groups) geometry.addGroup(g[0], g[1], g[2]);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);

  // ---- skeleton: both arms, flat arm segments, fingers under each hand ----
  const object = new THREE.Group();
  object.name = 'viewmodel-arms';
  /** @type {THREE.Bone[]} */
  const bones = [];
  /** @type {THREE.Quaternion[]} bind orientation per bone */
  const bind = [];
  const binds = fingerBindFrames();
  const m4 = new THREE.Matrix4();
  for (let side = 0; side < 2; side++) {
    const sx = side === RIGHT ? 1 : -1;
    const base = side * BONES_PER_ARM;
    for (let i = 0; i < BONES_PER_ARM; i++) {
      const bone = new THREE.Bone();
      bone.name = `arm${side}:${i}`;
      bones[base + i] = bone;
      bind[base + i] = new THREE.Quaternion();
    }
    bones[base + BONE.UPPER].position.set(0, 0, FORE_LEN);
    object.add(bones[base + BONE.UPPER], bones[base + BONE.FORE], bones[base + BONE.HAND]);
    for (const f of binds) {
      const bone = bones[base + f.bone];
      bone.position.set(f.pos[0] * sx, f.pos[1], f.pos[2]);
      // Mirror the basis for the left hand: reflect each axis in x, and flip x to stay right-handed.
      m4.makeBasis(_v.set(f.x[0], f.x[1] * sx, f.x[2] * sx), _dir.set(f.y[0] * sx, f.y[1], f.y[2]), _axis.set(f.z[0] * sx, f.z[1], f.z[2]));
      bone.quaternion.setFromRotationMatrix(m4);
      bind[base + f.bone].copy(bone.quaternion);
      bones[base + f.parent].add(bone);
    }
  }
  object.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const materials = makeMaterials(ctx);
  const mesh = new THREE.SkinnedMesh(geometry, materials);
  mesh.name = 'viewmodel-arms-mesh';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  // The finishes project their detail maps in object space at real-world density, scaled by
  // the node's own scale. An attached skinned mesh is drawn through its bones, so its own
  // scale cancels out of the geometry and only reaches that projection: the cloth is woven
  // WEAVE times finer than the catalogue canvas, as a shirt and a glove are, without
  // touching a shared material.
  mesh.scale.setScalar(WEAVE);
  object.add(mesh);
  mesh.bind(skeleton, new THREE.Matrix4());

  const hands = [
    { p: new THREE.Vector3(0.12, -0.2, -0.3), q: new THREE.Quaternion() },
    { p: new THREE.Vector3(-0.12, -0.2, -0.3), q: new THREE.Quaternion() },
  ];
  const fingers = [new Float32Array(POSE_SIZE), new Float32Array(POSE_SIZE)];
  const elbows = [new THREE.Vector3(0.3, -0.42, 0.3), new THREE.Vector3(-0.34, -0.46, 0.06)];
  const shoulders = [new THREE.Vector3(0.24, -0.34, 0.5), new THREE.Vector3(-0.3, -0.42, 0.42)];

  let team = -1;
  function setTeam(t) {
    if (t === team) return;
    team = t;
    const cols = slotColours(t);
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < count; i++) {
        const col = cols[lb.slot[i]];
        const s = lb.shade[i];
        const o = (side * count + i) * 3;
        color[o] = col[0] * s;
        color[o + 1] = col[1] * s;
        color[o + 2] = col[2] * s;
      }
    }
    geometry.attributes.color.needsUpdate = true;
  }
  setTeam(0);

  function poseFingers(side) {
    const base = side * BONES_PER_ARM;
    const pose = fingers[side];
    const sx = side === RIGHT ? 1 : -1;
    // Thumb base: an orientation in the hand frame (authored for the right hand, mirrored for the left).
    const t1 = bones[base + BONE.T1].quaternion.set(pose[P.T_Q], pose[P.T_Q + 1] * sx, pose[P.T_Q + 2] * sx, pose[P.T_Q + 3]);
    if (t1.lengthSq() < 1e-6) t1.copy(bind[base + BONE.T1]);
    else t1.normalize();
    bones[base + BONE.T2].quaternion.setFromAxisAngle(AXIS_X, -pose[P.T_MCP]);
    bones[base + BONE.T3].quaternion.setFromAxisAngle(AXIS_X, -pose[P.T_IP]);
    for (let f = 0; f < FINGERS.length; f++) {
      const b = base + FINGERS[f].bone;
      const o = P.FINGER + f * 4;
      const q = bones[b].quaternion.copy(bind[b]);
      q.multiply(_q.setFromAxisAngle(AXIS_Y, pose[o] * sx));
      q.multiply(_q.setFromAxisAngle(AXIS_X, -pose[o + 1]));
      bones[b + 1].quaternion.setFromAxisAngle(AXIS_X, -pose[o + 2]);
      bones[b + 2].quaternion.setFromAxisAngle(AXIS_X, -pose[o + 3]);
    }
  }

  function solveArm(side) {
    const base = side * BONES_PER_ARM;
    const hand = bones[base + BONE.HAND];
    const fore = bones[base + BONE.FORE];
    const upper = bones[base + BONE.UPPER];
    const target = hands[side];
    hand.position.copy(target.p);
    hand.quaternion.copy(target.q);
    // Forearm: from the wrist toward the elbow target, never bent past what a wrist allows.
    _axis.copy(AXIS_Z).applyQuaternion(target.q);
    _dir.copy(elbows[side]).sub(target.p);
    if (_dir.lengthSq() < 1e-8) _dir.copy(_axis);
    _dir.normalize();
    const bend = Math.acos(Math.max(-1, Math.min(1, _dir.dot(_axis))));
    if (bend > MAX_WRIST_BEND) {
      _q.setFromUnitVectors(_axis, _dir);
      _q2.identity().slerp(_q, MAX_WRIST_BEND / bend);
      _dir.copy(_axis).applyQuaternion(_q2);
    }
    _q.setFromUnitVectors(_axis, _dir);
    fore.position.copy(target.p);
    fore.quaternion.multiplyQuaternions(_q, target.q);
    // Upper sleeve: from the elbow to the shoulder target, stretched to reach it.
    _v.copy(target.p).addScaledVector(_dir, FORE_LEN);
    upper.position.copy(_v);
    _axis.copy(shoulders[side]).sub(_v);
    const len = _axis.length();
    if (len > 1e-4) _axis.multiplyScalar(1 / len);
    else _axis.copy(_dir);
    _q.setFromUnitVectors(_dir, _axis);
    upper.quaternion.multiplyQuaternions(_q, fore.quaternion);
    upper.scale.set(1, 1, Math.max(0.5, Math.min(2.5, len / UPPER_LEN)));
    poseFingers(side);
  }

  return {
    object,
    hands,
    fingers,
    elbows,
    shoulders,
    /** Bring both arms onto their hand frames and finger poses. */
    solve() {
      solveArm(RIGHT);
      solveArm(LEFT);
    },
    setTeam,
    triangles: index.length / 3,
    dispose() {
      object.removeFromParent();
      geometry.dispose();
      skeleton.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
