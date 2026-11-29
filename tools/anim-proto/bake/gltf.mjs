// GLB animation source with the same interface the baker uses for BVH:
//   { joints:[{name,parent,index,end:null}], byName, frames, frameTime, fk(f, wq, wp), rest:{wq, wp} }
// One animation of the file is sampled at `fps` (linear / slerp; STEP and CUBICSPLINE read as linear keys).
import fs from 'node:fs';
import { THREE } from './bvh.mjs';

const TYPED = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array, 5121: Uint8Array };
const COMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function readGLB(path) {
  const buf = fs.readFileSync(path);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen + 8;
  const bin = buf.subarray(binStart);
  const acc = (i) => {
    const a = json.accessors[i];
    const bv = json.bufferViews[a.bufferView];
    const n = COMP[a.type];
    const T = TYPED[a.componentType];
    const off = (bv.byteOffset || 0) + (a.byteOffset || 0);
    const stride = bv.byteStride || n * T.BYTES_PER_ELEMENT;
    const out = new Float32Array(a.count * n);
    const dv = new DataView(bin.buffer, bin.byteOffset + off);
    for (let k = 0; k < a.count; k++)
      for (let c = 0; c < n; c++) {
        const o = k * stride + c * T.BYTES_PER_ELEMENT;
        out[k * n + c] = T === Float32Array ? dv.getFloat32(o, true) : T === Uint16Array ? dv.getUint16(o, true) : T === Uint32Array ? dv.getUint32(o, true) : dv.getUint8(o);
      }
    return { data: out, n };
  };
  return { json, acc };
}

export function gltfSource(path, animName, fps = 30) {
  const { json, acc } = readGLB(path);
  const nodes = json.nodes;
  const parent = new Array(nodes.length).fill(-1);
  nodes.forEach((nd, i) => (nd.children || []).forEach((c) => (parent[c] = i)));
  // topological order from the scene roots
  const order = [];
  const visit = (i) => {
    order.push(i);
    (nodes[i].children || []).forEach(visit);
  };
  (json.scenes[json.scene || 0].nodes || []).forEach(visit);
  const restT = nodes.map((nd) => new THREE.Vector3(...(nd.translation || [0, 0, 0])));
  const restR = nodes.map((nd) => new THREE.Quaternion(...(nd.rotation || [0, 0, 0, 1])));
  const restS = nodes.map((nd) => new THREE.Vector3(...(nd.scale || [1, 1, 1])));
  const anim = json.animations.find((a) => a.name === animName);
  if (!anim) throw new Error(`no animation ${animName}`);
  const tracks = anim.channels.map((ch) => {
    const s = anim.samplers[ch.sampler];
    const inp = acc(s.input).data;
    const out = acc(s.output);
    return { node: ch.target.node, path: ch.target.path, t: inp, v: out.data, n: out.n, cubic: s.interpolation === 'CUBICSPLINE' };
  });
  let dur = 0;
  for (const tr of tracks) dur = Math.max(dur, tr.t[tr.t.length - 1]);
  const frames = Math.max(1, Math.round(dur * fps) + 1);
  const joints = order.map((i, k) => ({ name: nodes[i].name || `node${i}`, node: i, index: k, parent: -1, end: null }));
  const kOf = new Map(order.map((i, k) => [i, k]));
  for (const j of joints) j.parent = parent[j.node] >= 0 ? kOf.get(parent[j.node]) : -1;
  const byName = Object.fromEntries(joints.map((j) => [j.name, j.index]));

  function sampleTrack(tr, time, out) {
    const t = tr.t;
    let i = 0;
    while (i < t.length - 1 && t[i + 1] < time) i++;
    const j = Math.min(i + 1, t.length - 1);
    const u = j === i ? 0 : Math.min(1, Math.max(0, (time - t[i]) / (t[j] - t[i])));
    const n = tr.n;
    // CUBICSPLINE stores in-tangent, value, out-tangent per key: take the value
    const at = (k, c) => (tr.cubic ? tr.v[(k * 3 + 1) * n + c] : tr.v[k * n + c]);
    if (tr.path === 'rotation') {
      const a = new THREE.Quaternion(at(i, 0), at(i, 1), at(i, 2), at(i, 3));
      const b = new THREE.Quaternion(at(j, 0), at(j, 1), at(j, 2), at(j, 3));
      out.copy(a.slerp(b, u));
    } else {
      out.set(at(i, 0) + (at(j, 0) - at(i, 0)) * u, at(i, 1) + (at(j, 1) - at(i, 1)) * u, at(i, 2) + (at(j, 2) - at(i, 2)) * u);
    }
  }

  function fkAt(time, wq, wp, useRest) {
    const lt = restT.map((v) => v.clone());
    const lr = restR.map((q) => q.clone());
    if (!useRest) for (const tr of tracks) {
      if (tr.path === 'rotation') sampleTrack(tr, time, lr[tr.node]);
      else if (tr.path === 'translation') sampleTrack(tr, time, lt[tr.node]);
    }
    const ws = [];
    for (const j of joints) {
      const i = j.node;
      const s = restS[i];
      if (j.parent < 0) {
        wq[j.index] = lr[i].clone();
        wp[j.index] = lt[i].clone();
        ws[j.index] = s.clone();
      } else {
        const p = j.parent;
        wq[j.index] = wq[p].clone().multiply(lr[i]);
        wp[j.index] = lt[i].clone().multiply(ws[p]).applyQuaternion(wq[p]).add(wp[p]);
        ws[j.index] = ws[p].clone().multiply(s);
      }
    }
  }
  const rest = { wq: [], wp: [] };
  fkAt(0, rest.wq, rest.wp, true);
  return {
    kind: 'gltf',
    joints,
    byName,
    frames,
    frameTime: 1 / fps,
    duration: dur,
    fk: (f, wq, wp) => fkAt(f / fps, wq, wp, false),
    rest,
  };
}
