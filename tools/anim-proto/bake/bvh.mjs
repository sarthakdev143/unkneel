// Minimal BVH reader + forward kinematics (world quaternions / positions per frame).
// three.js comes from the codebase's node_modules (read-only use).
import fs from 'node:fs';
export * as THREE from 'three';
import * as T from 'three';

export function readBVH(path) {
  const text = fs.readFileSync(path, 'utf8');
  const tok = text.split(/\s+/).filter(Boolean);
  let i = 0;
  const joints = [];
  const stack = [];
  let chCount = 0;
  while (tok[i] !== 'MOTION') {
    const t = tok[i++];
    if (t === 'ROOT' || t === 'JOINT') {
      const j = { name: tok[i++], parent: stack.length ? stack[stack.length - 1] : -1, offset: [0, 0, 0], channels: [], ch0: 0, end: null, index: joints.length };
      joints.push(j);
      stack.push(j.index);
    } else if (t === 'End') {
      i++; // Site
      // { OFFSET x y z }
      i++; // {
      i++; // OFFSET
      joints[stack[stack.length - 1]].end = [+tok[i++], +tok[i++], +tok[i++]];
      i++; // }
    } else if (t === 'OFFSET') {
      const j = joints[stack[stack.length - 1]];
      j.offset = [+tok[i++], +tok[i++], +tok[i++]];
    } else if (t === 'CHANNELS') {
      const j = joints[stack[stack.length - 1]];
      const n = +tok[i++];
      j.ch0 = chCount;
      for (let k = 0; k < n; k++) j.channels.push(tok[i++]);
      chCount += n;
    } else if (t === '}') {
      stack.pop();
    }
  }
  i++; // MOTION
  i++; // Frames:
  const frames = +tok[i++];
  i += 2; // Frame Time:
  const frameTime = +tok[i++];
  const data = new Float32Array(frames * chCount);
  for (let k = 0; k < frames * chCount; k++) data[k] = +tok[i++];
  return { joints, frames, frameTime, data, chCount, byName: Object.fromEntries(joints.map((j) => [j.name, j.index])) };
}

const AX = { X: new T.Vector3(1, 0, 0), Y: new T.Vector3(0, 1, 0), Z: new T.Vector3(0, 0, 1) };
const _q = new T.Quaternion();

/** Local rotation + translation of every joint at frame f, then world. */
export function fk(bvh, f, wq, wp) {
  const { joints, data, chCount } = bvh;
  const base = f * chCount;
  for (const j of joints) {
    const lq = new T.Quaternion();
    const lp = new T.Vector3(...j.offset);
    j.channels.forEach((c, k) => {
      const v = data[base + j.ch0 + k];
      if (c.endsWith('position')) {
        if (c[0] === 'X') lp.x += v;
        else if (c[0] === 'Y') lp.y += v;
        else lp.z += v;
      } else {
        _q.setFromAxisAngle(AX[c[0]], (v * Math.PI) / 180);
        lq.multiply(_q);
      }
    });
    if (j.parent < 0) {
      wq[j.index] = lq;
      wp[j.index] = lp;
    } else {
      wq[j.index] = wq[j.parent].clone().multiply(lq);
      wp[j.index] = lp.applyQuaternion(wq[j.parent]).add(wp[j.parent]);
    }
  }
}

/** Rest (zero-channel) world positions. */
export function restPositions(bvh) {
  const wp = [];
  for (const j of bvh.joints) {
    const p = new T.Vector3(...j.offset);
    wp[j.index] = j.parent < 0 ? p : p.add(wp[j.parent]);
  }
  return wp;
}

/** All frames: arrays of world quats / positions. */
export function fkAll(bvh, from = 0, to = bvh.frames, step = 1) {
  const out = [];
  for (let f = from; f < to; f += step) {
    const wq = [];
    const wp = [];
    fk(bvh, f, wq, wp);
    out.push({ wq, wp });
  }
  return out;
}
