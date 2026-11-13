// Decimate a skinned, textured GLB and bake its textures onto a fresh UV atlas.
// node bake.mjs <in.glb> <out.glb> <targetTriangles> <colorRes> [normalRes] [ormRes]
//
// 1. weld the high mesh by position (the source UVs are shattered into thousands of islands)
// 2. simplify the welded mesh (positions + normals), keeping each kept vertex's skin weights
// 3. unwrap the low mesh with xatlas
// 4. for each atlas texel: the low surface point, a ray along its normal to the high mesh, the
//    high UV there; sample base colour and metal/roughness, and the high normal map (tangent space
//    of the high mesh) re-expressed in the tangent space of the low mesh
// 5. pad the charts, encode JPEGs, write a GLB with the low mesh, the source skin and the new maps
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import jpeg from 'jpeg-js';
import { Api } from 'xatlasjs/dist/node/api.mjs';
import createXAtlasModule from 'xatlasjs/dist/node/xatlas.js';

const [input, output, targetArg = '6000', colorArg = '1024', normalArg, ormArg] = process.argv.slice(2);
const TARGET = Number(targetArg);
const RES_C = Number(colorArg);
const RES_N = Number(normalArg || colorArg);
const RES_O = Number(ormArg || Math.max(256, RES_C / 2));
await MeshoptSimplifier.ready;

// ---------------------------------------------------------------- read ----
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(input);
const root = doc.getRoot();
const prim = root.listMeshes()[0].listPrimitives()[0];
const P = prim.getAttribute('POSITION').getArray();
const UV = prim.getAttribute('TEXCOORD_0').getArray();
const NRM = prim.getAttribute('NORMAL').getArray();
const J = prim.getAttribute('JOINTS_0').getArray();
const W = prim.getAttribute('WEIGHTS_0').getArray();
const I = prim.getIndices().getArray();
const mat = prim.getMaterial();
const decode = (tex) => {
  const img = jpeg.decode(Buffer.from(tex.getImage()), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 2048 });
  return { w: img.width, h: img.height, d: img.data };
};
const texColor = decode(mat.getBaseColorTexture());
const texNormal = decode(mat.getNormalTexture());
const texOrm = decode(mat.getMetallicRoughnessTexture());
const highCount = P.length / 3;
console.log('high', I.length / 3, 'triangles', highCount, 'vertices; textures', texColor.w, texNormal.w, texOrm.w);

// ---------------------------------------------------------------- weld ----
const keyOf = (i) => `${Math.round(P[i * 3] * 1000)},${Math.round(P[i * 3 + 1] * 1000)},${Math.round(P[i * 3 + 2] * 1000)}`;
const weldIndex = new Uint32Array(highCount);
const firstOf = [];
const map = new Map();
for (let i = 0; i < highCount; i++) {
  const k = keyOf(i);
  let w = map.get(k);
  if (w === undefined) {
    w = firstOf.length;
    map.set(k, w);
    firstOf.push(i);
  }
  weldIndex[i] = w;
}
const wc = firstOf.length;
const wp = new Float32Array(wc * 3);
const wn = new Float32Array(wc * 3);
for (let w = 0; w < wc; w++) for (let k = 0; k < 3; k++) wp[w * 3 + k] = P[firstOf[w] * 3 + k];
for (let i = 0; i < highCount; i++) for (let k = 0; k < 3; k++) wn[weldIndex[i] * 3 + k] += NRM[i * 3 + k];
for (let w = 0; w < wc; w++) {
  const l = Math.hypot(wn[w * 3], wn[w * 3 + 1], wn[w * 3 + 2]) || 1;
  for (let k = 0; k < 3; k++) wn[w * 3 + k] /= l;
}
const wiList = [];
for (let t = 0; t < I.length; t += 3) {
  const a = weldIndex[I[t]], b = weldIndex[I[t + 1]], c = weldIndex[I[t + 2]];
  if (a !== b && b !== c && a !== c) wiList.push(a, b, c);
}
const wi = new Uint32Array(wiList);
console.log('welded', wc, 'vertices,', wi.length / 3, 'triangles');

// ------------------------------------------------------------ simplify ----
const scale = Math.max(...[0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < wp.length; i += 3) { lo = Math.min(lo, wp[i]); hi = Math.max(hi, wp[i]); } return hi - lo; }));
const [li, err] = MeshoptSimplifier.simplifyWithAttributes(wi, wp, 3, wn, 3, [0.5, 0.5, 0.5], null, TARGET * 3, 0.05, []);
console.log('simplified to', li.length / 3, 'triangles, error', err.toFixed(4), '(model size', scale.toFixed(1), ')');
// compact
const used = new Int32Array(wc).fill(-1);
const lowFrom = [];
const lowIdx = new Uint32Array(li.length);
for (let t = 0; t < li.length; t++) {
  let v = used[li[t]];
  if (v < 0) {
    v = lowFrom.length;
    used[li[t]] = v;
    lowFrom.push(li[t]);
  }
  lowIdx[t] = v;
}
const lc = lowFrom.length;
const lp = new Float32Array(lc * 3);
for (let v = 0; v < lc; v++) for (let k = 0; k < 3; k++) lp[v * 3 + k] = wp[lowFrom[v] * 3 + k];
// Smooth normals of the low mesh from its own faces (area weighted).
const ln = new Float32Array(lc * 3);
{
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let t = 0; t < lowIdx.length; t += 3) {
    a.fromArray(lp, lowIdx[t] * 3);
    b.fromArray(lp, lowIdx[t + 1] * 3);
    c.fromArray(lp, lowIdx[t + 2] * 3);
    n.subVectors(b, a).cross(c.sub(a));
    for (const v of [lowIdx[t], lowIdx[t + 1], lowIdx[t + 2]]) for (let k = 0; k < 3; k++) ln[v * 3 + k] += n.getComponent(k);
  }
  for (let v = 0; v < lc; v++) {
    const l = Math.hypot(ln[v * 3], ln[v * 3 + 1], ln[v * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) ln[v * 3 + k] /= l;
  }
}

// --------------------------------------------------------------- xatlas ----
const XA = Api(createXAtlasModule);
const wasm = fileURLToPath(new URL('./node_modules/xatlasjs/dist/node/xatlas.wasm', import.meta.url));
const xa = await new Promise((resolve) => {
  const inst = new XA(() => resolve(inst), () => wasm, null);
});
xa.createAtlas();
xa.addMesh(new Uint16Array(lowIdx), lp, ln, null, 'soldier', true, false, 1);
const atlas = xa.generateAtlas({ maxIterations: 2 }, { resolution: RES_C, padding: 4, bilinear: true, blockAlign: true });
const am = atlas.meshes[0];
console.log('atlas', atlas.width, 'x', atlas.height, 'count', atlas.atlasCount, 'vertices', am.vertexCount);
const vc = am.vertexCount;
const vp = am.vertex.vertices;
const vn = am.vertex.normals;
const vuv = new Float32Array(vc * 2);
// xatlasjs returns texel coordinates or already normalised ones depending on the build: detect.
let uvMax = 0;
for (let i = 0; i < vc * 2; i++) uvMax = Math.max(uvMax, am.vertex.coords1[i]);
const su = uvMax > 1.5 ? 1 / atlas.width : 1;
const sv = uvMax > 1.5 ? 1 / atlas.height : 1;
console.log('atlas uv max', uvMax.toFixed(3));
for (let v = 0; v < vc; v++) {
  vuv[v * 2] = am.vertex.coords1[v * 2] * su;
  vuv[v * 2 + 1] = am.vertex.coords1[v * 2 + 1] * sv;
}
const vi = new Uint32Array(am.index);
// Skin of each final vertex: the first high vertex of its welded position.
const vj = new Uint16Array(vc * 4);
const vw = new Float32Array(vc * 4);
for (let v = 0; v < vc; v++) {
  const high = firstOf[lowFrom[am.oldIndexes[v]]];
  for (let k = 0; k < 4; k++) {
    vj[v * 4 + k] = J[high * 4 + k];
    vw[v * 4 + k] = W[high * 4 + k];
  }
}
xa.destroyAtlas();

// --------------------------------------------------------------- tangents ----
const tangentsOf = (pos, nor, uv, idx, count) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeTangents();
  return g.getAttribute('tangent').array;
};
const vt = tangentsOf(vp, vn, vuv, vi, vc);
// High mesh tangents (for reading its normal map) and a BVH for the rays.
const highGeo = new THREE.BufferGeometry();
highGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
highGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(NRM), 3));
highGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(UV), 2));
highGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(I), 1));
highGeo.computeTangents();
const HT = highGeo.getAttribute('tangent').array;
const bvh = new MeshBVH(highGeo);
// MeshBVH reorders the index buffer in place: faces it reports index this one, not I.
const BI = highGeo.index.array;

// ----------------------------------------------------------------- bake ----
const sample = (tex, u, v, out) => {
  const x = ((u % 1) + 1) % 1 * tex.w - 0.5;
  const y = ((v % 1) + 1) % 1 * tex.h - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  for (let c = 0; c < 4; c++) out[c] = 0;
  for (const [dx, dy, wgt] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
    const px = Math.min(tex.w - 1, Math.max(0, x0 + dx));
    const py = Math.min(tex.h - 1, Math.max(0, y0 + dy));
    const o = (py * tex.w + px) * 4;
    for (let c = 0; c < 4; c++) out[c] += tex.d[o + c] * wgt;
  }
  return out;
};
const maxRay = scale * 0.03;
const ray = new THREE.Ray();
const pt = new THREE.Vector3(), nm = new THREE.Vector3(), tg = new THREE.Vector3(), bt = new THREE.Vector3();
const closest = { point: new THREE.Vector3(), faceIndex: -1, distance: 0 };
const bary = new THREE.Vector3();
const triA = new THREE.Vector3(), triB = new THREE.Vector3(), triC = new THREE.Vector3();
const hitUV = (face, point) => {
  const ia = BI[face * 3], ib = BI[face * 3 + 1], ic = BI[face * 3 + 2];
  triA.fromArray(P, ia * 3); triB.fromArray(P, ib * 3); triC.fromArray(P, ic * 3);
  THREE.Triangle.getBarycoord(point, triA, triB, triC, bary);
  return { ia, ib, ic, b: bary.clone() };
};

/** One pass over the atlas at resolution `res`, calling `shade(texelIndex, hit, lowFrame)`. */
function bake(res, channels, shade) {
  const out = new Float32Array(res * res * channels);
  const filled = new Uint8Array(res * res);
  const a2 = new THREE.Vector2(), b2 = new THREE.Vector2(), c2 = new THREE.Vector2(), p2 = new THREE.Vector2();
  const w3 = new THREE.Vector3();
  for (let t = 0; t < vi.length; t += 3) {
    const ia = vi[t], ib = vi[t + 1], ic = vi[t + 2];
    a2.set(vuv[ia * 2] * res, vuv[ia * 2 + 1] * res);
    b2.set(vuv[ib * 2] * res, vuv[ib * 2 + 1] * res);
    c2.set(vuv[ic * 2] * res, vuv[ic * 2 + 1] * res);
    const x0 = Math.max(0, Math.floor(Math.min(a2.x, b2.x, c2.x))), x1 = Math.min(res - 1, Math.ceil(Math.max(a2.x, b2.x, c2.x)));
    const y0 = Math.max(0, Math.floor(Math.min(a2.y, b2.y, c2.y))), y1 = Math.min(res - 1, Math.ceil(Math.max(a2.y, b2.y, c2.y)));
    const area = (b2.x - a2.x) * (c2.y - a2.y) - (c2.x - a2.x) * (b2.y - a2.y);
    if (Math.abs(area) < 1e-12) continue;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        p2.set(x + 0.5, y + 0.5);
        const wa = ((b2.x - p2.x) * (c2.y - p2.y) - (c2.x - p2.x) * (b2.y - p2.y)) / area;
        const wb = ((c2.x - p2.x) * (a2.y - p2.y) - (a2.x - p2.x) * (c2.y - p2.y)) / area;
        const wcc = 1 - wa - wb;
        if (wa < -0.02 || wb < -0.02 || wcc < -0.02) continue;
        w3.set(wa, wb, wcc);
        const ti = y * res + x;
        if (filled[ti] === 2) continue; // an inside texel already shaded
        const inside = wa >= 0 && wb >= 0 && wcc >= 0;
        if (filled[ti] === 1 && !inside) continue;
        pt.set(0, 0, 0); nm.set(0, 0, 0); tg.set(0, 0, 0);
        for (const [vIdx, wgt] of [[ia, wa], [ib, wb], [ic, wcc]]) {
          pt.x += vp[vIdx * 3] * wgt; pt.y += vp[vIdx * 3 + 1] * wgt; pt.z += vp[vIdx * 3 + 2] * wgt;
          nm.x += vn[vIdx * 3] * wgt; nm.y += vn[vIdx * 3 + 1] * wgt; nm.z += vn[vIdx * 3 + 2] * wgt;
          tg.x += vt[vIdx * 4] * wgt; tg.y += vt[vIdx * 4 + 1] * wgt; tg.z += vt[vIdx * 4 + 2] * wgt;
        }
        nm.normalize();
        const sign = vt[ia * 4 + 3] < 0 ? -1 : 1;
        tg.sub(nm.clone().multiplyScalar(nm.dot(tg))).normalize();
        bt.crossVectors(nm, tg).multiplyScalar(sign);
        // Ray from just outside the low surface inward, then outward; else the closest point.
        let hit = null;
        ray.origin.copy(pt).addScaledVector(nm, maxRay);
        ray.direction.copy(nm).negate();
        const h1 = bvh.raycastFirst(ray, THREE.DoubleSide);
        if (h1 && h1.distance <= maxRay * 2) hit = h1;
        if (!hit) {
          bvh.closestPointToPoint(pt, closest);
          hit = { point: closest.point.clone(), faceIndex: closest.faceIndex };
        }
        shade(ti, hitUV(hit.faceIndex, hit.point), { n: nm, t: tg, b: bt }, out);
        filled[ti] = inside ? 2 : 1;
      }
    }
  }
  // Pad: grow the charts outward a few texels so mip levels and bilinear reads never see the void.
  for (let pass = 0; pass < 8; pass++) {
    const next = filled.slice();
    for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
      const ti = y * res + x;
      if (filled[ti]) continue;
      let n = 0;
      const acc = new Float32Array(channels);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= res || yy >= res) continue;
        const tj = yy * res + xx;
        if (!filled[tj]) continue;
        for (let c = 0; c < channels; c++) acc[c] += out[tj * channels + c];
        n++;
      }
      if (n) {
        for (let c = 0; c < channels; c++) out[ti * channels + c] = acc[c] / n;
        next[ti] = 1;
      }
    }
    filled.set(next);
  }
  return out;
}

const tmp4 = new Float32Array(4);
const color = bake(RES_C, 3, (ti, h, f, out) => {
  const u = UV[h.ia * 2] * h.b.x + UV[h.ib * 2] * h.b.y + UV[h.ic * 2] * h.b.z;
  const v = UV[h.ia * 2 + 1] * h.b.x + UV[h.ib * 2 + 1] * h.b.y + UV[h.ic * 2 + 1] * h.b.z;
  sample(texColor, u, v, tmp4);
  out[ti * 3] = tmp4[0]; out[ti * 3 + 1] = tmp4[1]; out[ti * 3 + 2] = tmp4[2];
});
const orm = bake(RES_O, 3, (ti, h, f, out) => {
  const u = UV[h.ia * 2] * h.b.x + UV[h.ib * 2] * h.b.y + UV[h.ic * 2] * h.b.z;
  const v = UV[h.ia * 2 + 1] * h.b.x + UV[h.ib * 2 + 1] * h.b.y + UV[h.ic * 2 + 1] * h.b.z;
  sample(texOrm, u, v, tmp4);
  out[ti * 3] = 255; out[ti * 3 + 1] = tmp4[1]; out[ti * 3 + 2] = tmp4[2]; // glTF: G roughness, B metal
});
const hn = new THREE.Vector3(), ht = new THREE.Vector3(), hb = new THREE.Vector3(), tsn = new THREE.Vector3(), obj = new THREE.Vector3();
const normal = bake(RES_N, 3, (ti, h, f, out) => {
  const u = UV[h.ia * 2] * h.b.x + UV[h.ib * 2] * h.b.y + UV[h.ic * 2] * h.b.z;
  const v = UV[h.ia * 2 + 1] * h.b.x + UV[h.ib * 2 + 1] * h.b.y + UV[h.ic * 2 + 1] * h.b.z;
  hn.set(0, 0, 0); ht.set(0, 0, 0);
  for (const [vIdx, wgt] of [[h.ia, h.b.x], [h.ib, h.b.y], [h.ic, h.b.z]]) {
    hn.x += NRM[vIdx * 3] * wgt; hn.y += NRM[vIdx * 3 + 1] * wgt; hn.z += NRM[vIdx * 3 + 2] * wgt;
    ht.x += HT[vIdx * 4] * wgt; ht.y += HT[vIdx * 4 + 1] * wgt; ht.z += HT[vIdx * 4 + 2] * wgt;
  }
  hn.normalize();
  ht.sub(hn.clone().multiplyScalar(hn.dot(ht))).normalize();
  hb.crossVectors(hn, ht).multiplyScalar(HT[h.ia * 4 + 3] < 0 ? -1 : 1);
  sample(texNormal, u, v, tmp4);
  tsn.set(tmp4[0] / 127.5 - 1, tmp4[1] / 127.5 - 1, tmp4[2] / 127.5 - 1).normalize();
  // high tangent space -> object space -> low tangent space
  obj.set(0, 0, 0).addScaledVector(ht, tsn.x).addScaledVector(hb, tsn.y).addScaledVector(hn, tsn.z).normalize();
  const x = obj.dot(f.t), y = obj.dot(f.b), z = obj.dot(f.n);
  const l = Math.hypot(x, y, z) || 1;
  out[ti * 3] = (x / l * 0.5 + 0.5) * 255; out[ti * 3 + 1] = (y / l * 0.5 + 0.5) * 255; out[ti * 3 + 2] = (z / l * 0.5 + 0.5) * 255;
});
const encode = (data, res, quality) => {
  const rgba = Buffer.alloc(res * res * 4);
  for (let i = 0; i < res * res; i++) {
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.max(0, Math.min(255, Math.round(data[i * 3 + c])));
    rgba[i * 4 + 3] = 255;
  }
  return jpeg.encode({ data: rgba, width: res, height: res }, quality).data;
};

// ---------------------------------------------------------------- write ----
const buffer = root.listBuffers()[0];
const acc = (arr, type) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buffer);
prim.setAttribute('POSITION', acc(vp, 'VEC3'));
prim.setAttribute('NORMAL', acc(vn, 'VEC3'));
prim.setAttribute('TEXCOORD_0', acc(vuv, 'VEC2'));
prim.setAttribute('JOINTS_0', acc(vj, 'VEC4'));
prim.setAttribute('WEIGHTS_0', acc(vw, 'VEC4'));
prim.setIndices(acc(vi, 'SCALAR'));
const tex = (bytes, name) => doc.createTexture(name).setImage(new Uint8Array(bytes)).setMimeType('image/jpeg');
mat.setBaseColorTexture(tex(encode(color, RES_C, 90), 'color'));
mat.setNormalTexture(tex(encode(normal, RES_N, 92), 'normal'));
mat.setMetallicRoughnessTexture(tex(encode(orm, RES_O, 90), 'orm'));
mat.setDoubleSided(false);
const { prune } = await import('@gltf-transform/functions');
await doc.transform(prune({ keepSolidTextures: true }));
await io.write(output, doc);
console.log('wrote', output, vi.length / 3, 'triangles', vc, 'vertices');
