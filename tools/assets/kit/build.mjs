// Build a map's kit pack from its pinned CC0 Poly Haven sources (README.md):
//
//   node build.mjs <kit> [--check]       --check rebuilds and compares with the lock, writing nothing
//
// Props (kits/<kit>.json `props`): the source model's chosen nodes (or an assembly of several), set
// in the prop's frame (CONTRACT 13.5), welded, simplified (meshoptimizer) to LOD0 and LOD1, creased
// normals, every prop of the LOD unwrapped onto ONE shared atlas (xatlas), and colour, normal and ORM
// baked from the full source onto it by a ray per texel. Written to client/src/world/kits/<kit>/:
// geo<lod>.gzbin (kits/codec.js) and color<lod>.jpg, normal<lod>.jpg, orm<lod>.jpg.
// Surfaces (`surfaces`): a Poly Haven texture set resampled to each size the presets use, its colour
// made tint-ready (divided by its own mean: the catalogue tint is that mean, so the default tint
// shows the photo as it is), written to client/src/materials/photo/<surface>-<size>-<map>.jpg.
// Every output's SHA-256 goes into the lock; the tests check the committed files against it.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import jpeg from 'jpeg-js';
import { Api } from 'xatlasjs/dist/node/api.mjs';
import createXAtlasModule from 'xatlasjs/dist/node/xatlas.js';
import { REPO, TOOL, cacheDir, readKit, readLock, writeLock } from './kitfile.mjs';
import { readModel, meshNodes } from './inspect.mjs';
import { encodeKitGeo } from '../../../client/src/world/kits/codec.js';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const DEG = Math.PI / 180;
const log = (...a) => console.log(...a);

// --------------------------------------------------------------- images ----
const imageCache = new Map();
function decodeJpeg(file) {
  let img = imageCache.get(file);
  if (!img) {
    const raw = jpeg.decode(readFileSync(file), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 4096 });
    img = { w: raw.width, h: raw.height, d: raw.data };
    imageCache.set(file, img);
  }
  return img;
}
/** Bilinear, wrapping; v = 0 is the image's first row (glTF). */
function sample(tex, u, v, out) {
  const x = (((u % 1) + 1) % 1) * tex.w - 0.5;
  const y = (((v % 1) + 1) % 1) * tex.h - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  out[0] = out[1] = out[2] = 0;
  const w = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
  const d = [[0, 0], [1, 0], [0, 1], [1, 1]];
  for (let k = 0; k < 4; k++) {
    const px = (x0 + d[k][0] + tex.w) % tex.w;
    const py = (y0 + d[k][1] + tex.h) % tex.h;
    const o = (py * tex.w + px) * 4;
    out[0] += tex.d[o] * w[k];
    out[1] += tex.d[o + 1] * w[k];
    out[2] += tex.d[o + 2] * w[k];
  }
  return out;
}
/**
 * Lossy WebP (sharp / libvips, pinned): a third of what jpeg-js wrote for the same look (maps
 * 2026-11-30: the Cordon colour atlas 1,442 KB as JPEG q86, about 650 KB as WebP q80). Rows as given:
 * row 0 is the image's first row.
 */
async function encodeImage(rgb, w, h, quality) {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h * 3; i++) raw[i] = Math.max(0, Math.min(255, Math.round(rgb[i])));
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).webp({ quality, effort: 6 }).toBuffer();
}

/**
 * The prop's vertices in first-use order after a vertex-cache pass (meshoptimizer): the container's
 * filters (kits/codec.js: deltas, the index's distance below the next new vertex) then compress well.
 */
function reorderLow(low) {
  const index = new Uint32Array(low.index);
  const [remap, unique] = MeshoptEncoder.reorderMesh(index, true, false);
  const pos = new Float32Array(unique * 3);
  const nrm = new Float32Array(unique * 3);
  const uv = new Float32Array(unique * 2);
  for (let v = 0; v < low.pos.length / 3; v++) {
    const r = remap[v];
    if (r === 0xffffffff) continue;
    pos.set(low.pos.subarray(v * 3, v * 3 + 3), r * 3);
    nrm.set(low.nrm.subarray(v * 3, v * 3 + 3), r * 3);
    uv.set(low.uv.subarray(v * 2, v * 2 + 2), r * 2);
  }
  return { pos, nrm, uv, index };
}

function encodeJpeg(rgb, w, h, quality) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.max(0, Math.min(255, Math.round(rgb[i * 3 + c])));
    rgba[i * 4 + 3] = 255;
  }
  return Buffer.from(jpeg.encode({ data: rgba, width: w, height: h }, quality).data);
}
/** Box-filter an RGB float image down by an integer factor; `renorm` re-normalises encoded normals. */
function shrink(src, res, factor, renorm = false) {
  const r = res / factor;
  const out = new Float32Array(r * r * 3);
  for (let y = 0; y < r; y++) {
    for (let x = 0; x < r; x++) {
      const acc = [0, 0, 0];
      for (let dy = 0; dy < factor; dy++) for (let dx = 0; dx < factor; dx++) {
        const o = ((y * factor + dy) * res + (x * factor + dx)) * 3;
        acc[0] += src[o];
        acc[1] += src[o + 1];
        acc[2] += src[o + 2];
      }
      const n = factor * factor;
      let v = [acc[0] / n, acc[1] / n, acc[2] / n];
      if (renorm) {
        const t = v.map((c) => c / 127.5 - 1);
        const l = Math.hypot(t[0], t[1], t[2]) || 1;
        v = t.map((c) => (c / l + 1) * 127.5);
      }
      out.set(v, (y * r + x) * 3);
    }
  }
  return out;
}

// ---------------------------------------------------------------- source ----
const modelCache = new Map();
async function model(id) {
  let m = modelCache.get(id);
  if (!m) {
    m = await readModel(id, '1k');
    modelCache.set(id, m);
  }
  return m;
}
function textureFile(source, image) {
  const dir = join(cacheDir(), 'polyhaven', source, '1k');
  const uri = image.getURI();
  return join(dir, uri);
}

/**
 * Every triangle of a prop's parts in the prop's frame: positions, normals, UVs, and per triangle
 * the material it samples. @returns {{P: Float32Array, N: Float32Array, UV: Float32Array, I: Uint32Array, M: Uint16Array, mats: any[]}}
 */
async function gather(entry) {
  const parts = entry.parts || [{ source: entry.source, nodes: entry.nodes }];
  const P = [];
  const N = [];
  const UV = [];
  const I = [];
  const M = [];
  const mats = [];
  const matIndex = new Map();
  const m4 = new THREE.Matrix4();
  const n3 = new THREE.Matrix3();
  const v = new THREE.Vector3();
  for (const part of parts) {
    const doc = await model(part.source);
    const re = part.nodes ? new RegExp(part.nodes) : null;
    const place = new THREE.Matrix4().compose(
      new THREE.Vector3(...(part.at || [0, 0, 0])),
      new THREE.Quaternion().setFromEuler(new THREE.Euler((part.tilt || [0, 0])[0] * DEG, (part.yaw || 0) * DEG, (part.tilt || [0, 0])[1] * DEG, 'YXZ')),
      // `scale`: a number or [x, y, z] (a rock scan sized to a face; normals follow the normal matrix).
      new THREE.Vector3(...(Array.isArray(part.scale) ? part.scale : [part.scale ?? 1, part.scale ?? 1, part.scale ?? 1])),
    );
    let any = false;
    for (const { name, mesh, matrix } of meshNodes(doc)) {
      if (re && !re.test(name)) continue;
      any = true;
      m4.fromArray(matrix).premultiply(place);
      n3.getNormalMatrix(m4);
      for (const prim of mesh.listPrimitives()) {
        const mat = prim.getMaterial();
        // `grade` (the part's, else the prop's): the colour pulled toward its luminance and scaled, so a
        // brown scan matches the map's grey stone. Part of the key: one source graded two ways is two materials.
        const grade = part.grade || entry.grade || null;
        const key = `${part.source}/${mat.getName()}${grade ? JSON.stringify(grade) : ''}`;
        let mi = matIndex.get(key);
        if (mi === undefined) {
          mi = mats.length;
          matIndex.set(key, mi);
          const tex = (t) => (t ? decodeJpeg(textureFile(part.source, t)) : null);
          // `materials`: a source material re-dressed, e.g. glass the source blends (the bake is opaque):
          // its colour times `tint`, its ORM a flat [occlusion, roughness, metalness] (0-255).
          const over = (entry.materials || []).find((o) => new RegExp(o.match).test(mat.getName()));
          mats.push({ key, color: tex(mat.getBaseColorTexture()), normal: tex(mat.getNormalTexture()), orm: over?.orm ? null : tex(mat.getMetallicRoughnessTexture()), factor: mat.getBaseColorFactor(), tint: over?.tint || null, flatOrm: over?.orm || null, grade });
        }
        const pos = prim.getAttribute('POSITION').getArray();
        const nor = prim.getAttribute('NORMAL')?.getArray();
        const uv = prim.getAttribute('TEXCOORD_0')?.getArray();
        const base = P.length / 3;
        for (let i = 0; i < pos.length / 3; i++) {
          v.fromArray(pos, i * 3).applyMatrix4(m4);
          P.push(v.x, v.y, v.z);
          if (nor) v.fromArray(nor, i * 3).applyMatrix3(n3).normalize();
          else v.set(0, 1, 0);
          N.push(v.x, v.y, v.z);
          UV.push(uv ? uv[i * 2] : 0, uv ? uv[i * 2 + 1] : 0);
        }
        const idx = prim.getIndices()?.getArray();
        const count = idx ? idx.length : pos.length / 3;
        // A mirrored placement flips the winding.
        const flip = m4.determinant() < 0;
        for (let t = 0; t < count; t += 3) {
          const a = base + (idx ? idx[t] : t);
          const b = base + (idx ? idx[t + 1] : t + 1);
          const c = base + (idx ? idx[t + 2] : t + 2);
          if (flip) I.push(a, c, b);
          else I.push(a, b, c);
          M.push(mi);
        }
      }
    }
    if (!any) throw new Error(`${entry.id}: no node of ${part.source} matches ${part.nodes}`);
  }
  const out = { P: new Float32Array(P), N: new Float32Array(N), UV: new Float32Array(UV), I: new Uint32Array(I), M: new Uint16Array(M), mats };
  frame(entry, out.P, out.N);
  return out;
}

/**
 * The prop's frame (CONTRACT 13.5): turned by `yaw`, then the footprint centred on the origin and the
 * lowest point at y = 0 (`anchor: 'ground'`, the default); `wall`: centred in x, the back face at z = 0,
 * reaching toward -Z, its height kept as authored plus `lift`; `none`: as placed.
 */
function frame(entry, P, N) {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (entry.yaw || 0) * DEG);
  const v = new THREE.Vector3();
  for (let i = 0; i < P.length; i += 3) {
    v.fromArray(P, i).applyQuaternion(q).toArray(P, i);
    v.fromArray(N, i).applyQuaternion(q).toArray(N, i);
  }
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], P[i]);
    hi[i % 3] = Math.max(hi[i % 3], P[i]);
  }
  const anchor = entry.anchor || 'ground';
  let d = [0, 0, 0];
  if (anchor === 'ground') d = [-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2];
  else if (anchor === 'wall') d = [-(lo[0] + hi[0]) / 2, entry.lift ?? -lo[1], -hi[2]];
  for (let i = 0; i < P.length; i++) P[i] += d[i % 3];
}

// ------------------------------------------------------------- simplify ----
/** Weld by position (0.1 mm), simplify to `target` triangles. @returns {{pos: Float32Array, index: Uint32Array, error: number}} */
function simplify(src, target) {
  const { P, N, I } = src;
  const n = P.length / 3;
  const key = (i) => `${Math.round(P[i * 3] * 1e4)},${Math.round(P[i * 3 + 1] * 1e4)},${Math.round(P[i * 3 + 2] * 1e4)}`;
  const weld = new Uint32Array(n);
  const first = [];
  const map = new Map();
  for (let i = 0; i < n; i++) {
    const k = key(i);
    let w = map.get(k);
    if (w === undefined) {
      w = first.length;
      map.set(k, w);
      first.push(i);
    }
    weld[i] = w;
  }
  const wp = new Float32Array(first.length * 3);
  const wn = new Float32Array(first.length * 3);
  for (let w = 0; w < first.length; w++) for (let k = 0; k < 3; k++) wp[w * 3 + k] = P[first[w] * 3 + k];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) wn[weld[i] * 3 + k] += N[i * 3 + k];
  for (let w = 0; w < first.length; w++) {
    const l = Math.hypot(wn[w * 3], wn[w * 3 + 1], wn[w * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) wn[w * 3 + k] /= l;
  }
  const wi = [];
  for (let t = 0; t < I.length; t += 3) {
    const a = weld[I[t]];
    const b = weld[I[t + 1]];
    const c = weld[I[t + 2]];
    if (a !== b && b !== c && a !== c) wi.push(a, b, c);
  }
  let index = new Uint32Array(wi);
  let error = 0;
  if (index.length / 3 > target) {
    const [li, err] = MeshoptSimplifier.simplifyWithAttributes(index, wp, 3, wn, 3, [0.3, 0.3, 0.3], null, target * 3, 0.08, []);
    index = li;
    error = err;
    if (index.length / 3 > target * 1.1) {
      // Many small disconnected parts (chains, bolts) stop the edge collapser: the sloppy pass merges them.
      const sl = MeshoptSimplifier.simplifySloppy(index, wp, 3, null, target * 3, 0.02);
      index = sl[0];
      error = Math.max(error, sl[1]);
    }
  }
  // Compact.
  const used = new Int32Array(first.length).fill(-1);
  const keep = [];
  const out = new Uint32Array(index.length);
  for (let t = 0; t < index.length; t++) {
    let v = used[index[t]];
    if (v < 0) {
      v = keep.length;
      used[index[t]] = v;
      keep.push(index[t]);
    }
    out[t] = v;
  }
  const pos = new Float32Array(keep.length * 3);
  for (let v = 0; v < keep.length; v++) for (let k = 0; k < 3; k++) pos[v * 3 + k] = wp[keep[v] * 3 + k];
  return { pos, index: out, error };
}

/**
 * Hard edges where faces meet at more than `creaseDeg`: each corner takes the area-weighted normal
 * of the faces round its vertex within that angle of its own face, and corners with different
 * normals become different vertices. @returns {{pos: Float32Array, nrm: Float32Array, index: Uint32Array}}
 */
function crease(pos, index, creaseDeg = 50) {
  const tris = index.length / 3;
  const fn = new Float32Array(tris * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let t = 0; t < tris; t++) {
    a.fromArray(pos, index[t * 3] * 3);
    b.fromArray(pos, index[t * 3 + 1] * 3);
    c.fromArray(pos, index[t * 3 + 2] * 3);
    b.sub(a);
    c.sub(a);
    b.cross(c); // length = 2 x area: area weighting for free
    fn.set([b.x, b.y, b.z], t * 3);
  }
  const around = Array.from({ length: pos.length / 3 }, () => []);
  for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) around[index[t * 3 + k]].push(t);
  const cos = Math.cos(creaseDeg * DEG);
  const unit = (t) => {
    const l = Math.hypot(fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]) || 1;
    return [fn[t * 3] / l, fn[t * 3 + 1] / l, fn[t * 3 + 2] / l];
  };
  const outPos = [];
  const outNrm = [];
  const outIdx = new Uint32Array(index.length);
  const seen = new Map();
  for (let t = 0; t < tris; t++) {
    const ut = unit(t);
    for (let k = 0; k < 3; k++) {
      const v = index[t * 3 + k];
      const s = [0, 0, 0];
      for (const o of around[v]) {
        const uo = unit(o);
        if (uo[0] * ut[0] + uo[1] * ut[1] + uo[2] * ut[2] < cos) continue;
        s[0] += fn[o * 3];
        s[1] += fn[o * 3 + 1];
        s[2] += fn[o * 3 + 2];
      }
      const l = Math.hypot(s[0], s[1], s[2]) || 1;
      const nx = s[0] / l;
      const ny = s[1] / l;
      const nz = s[2] / l;
      const key = `${v}|${Math.round(nx * 100)}|${Math.round(ny * 100)}|${Math.round(nz * 100)}`;
      let id = seen.get(key);
      if (id === undefined) {
        id = outPos.length / 3;
        seen.set(key, id);
        outPos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
        outNrm.push(nx, ny, nz);
      }
      outIdx[t * 3 + k] = id;
    }
  }
  return { pos: new Float32Array(outPos), nrm: new Float32Array(outNrm), index: outIdx };
}

// ---------------------------------------------------------------- atlas ----
async function xatlas() {
  const XA = Api(createXAtlasModule);
  const wasm = fileURLToPath(new URL('./node_modules/xatlasjs/dist/node/xatlas.wasm', import.meta.url));
  return new Promise((resolve) => {
    const inst = new XA(() => resolve(inst), () => wasm, null);
  });
}

/** Unwrap every prop of one LOD onto one atlas `res` square. Mutates each low: pos, nrm, uv, index. */
async function unwrap(lows, res, padding, fixedTpu = 0) {
  const xa = await xatlas();
  xa.createAtlas();
  // `texel` (manifest, default 1) weights a prop's share of the atlas: xatlas sees it scaled, the mesh stays as is.
  for (const low of lows) xa.addMesh(new Uint16Array(low.index), low.pos, low.nrm, null, low.id, true, false, low.texel || 1);
  // One page that grows to whatever the charts need (resolution 0), at a uniform density searched so
  // that the page is at most res x res: every prop of the kit at the same texels per metre.
  const pack = (tpu) => {
    const a = xa.generateAtlas({ maxIterations: 2 }, { resolution: 0, padding, bilinear: true, blockAlign: true, texelsPerUnit: tpu });
    log(`  atlas try: ${tpu.toFixed(1)} texels/m -> ${a.width} x ${a.height}, ${a.atlasCount} page(s)`);
    return a;
  };
  const fits = (a) => a.atlasCount === 1 && a.width <= res && a.height <= res;
  // A density pinned in the manifest (`lods[i].texelsPerMetre`, what an earlier search found) skips the search.
  let tpu = fixedTpu;
  if (!tpu) {
    const first = pack(0);
    tpu = (first.texelsPerUnit * res) / Math.max(first.width, first.height);
  }
  let atlas = pack(tpu);
  for (let i = 0; i < 20 && !fits(atlas); i++) atlas = pack((tpu *= 0.97));
  if (!fits(atlas)) throw new Error(`the kit does not fit one ${res} atlas`);
  for (let i = 0; i < (fixedTpu ? 0 : 4); i++) {
    const bigger = pack(tpu * 1.015);
    if (!fits(bigger)) break;
    tpu *= 1.015;
    atlas = bigger;
  }
  if (!fixedTpu) atlas = pack(tpu);
  atlas.meshes.forEach((am, k) => {
    const low = lows[k];
    let uvMax = 0;
    for (let i = 0; i < am.vertexCount * 2; i++) uvMax = Math.max(uvMax, am.vertex.coords1[i]);
    // Texel coordinates over the res x res page (the atlas may be a little smaller than the page).
    const su = uvMax > 1.5 ? 1 / res : atlas.width / res;
    const sv = uvMax > 1.5 ? 1 / res : atlas.height / res;
    const uv = new Float32Array(am.vertexCount * 2);
    for (let v = 0; v < am.vertexCount; v++) {
      uv[v * 2] = am.vertex.coords1[v * 2] * su;
      uv[v * 2 + 1] = am.vertex.coords1[v * 2 + 1] * sv;
    }
    low.pos = am.vertex.vertices;
    low.nrm = am.vertex.normals;
    low.uv = uv;
    low.index = new Uint32Array(am.index);
  });
  const texelsPerMetre = atlas.texelsPerUnit;
  xa.destroyAtlas();
  return { width: atlas.width, height: atlas.height, texelsPerMetre };
}

// ----------------------------------------------------------------- bake ----
/**
 * Rays from every texel of every low triangle to its source mesh: colour (sRGB), ORM (glTF: R
 * occlusion, G roughness, B metalness) and the source normal map re-expressed in the low mesh's
 * tangent frame (T along +u, B along +v: three's derivative frame for a texture with flipY false).
 */
function bake(lows, highs, res) {
  const color = new Float32Array(res * res * 3);
  const orm = new Float32Array(res * res * 3);
  const normal = new Float32Array(res * res * 3);
  const filled = new Uint8Array(res * res);
  const tmp = [0, 0, 0];
  const ray = new THREE.Ray();
  const pt = new THREE.Vector3();
  const nm = new THREE.Vector3();
  const tg = new THREE.Vector3();
  const bt = new THREE.Vector3();
  const hn = new THREE.Vector3();
  const ht = new THREE.Vector3();
  const hb = new THREE.Vector3();
  const tsn = new THREE.Vector3();
  const obj = new THREE.Vector3();
  const bary = new THREE.Vector3();
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  const closest = { point: new THREE.Vector3(), faceIndex: -1, distance: 0 };
  lows.forEach((low, k) => {
    const high = highs[k];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(high.P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(high.N, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(high.UV, 2));
    g.setIndex(new THREE.BufferAttribute(high.I, 1));
    g.computeTangents();
    const HT = g.getAttribute('tangent').array;
    const bvh = new MeshBVH(g, { indirect: true });
    let extent = 0;
    for (let i = 0; i < 3; i++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let j = i; j < low.pos.length; j += 3) {
        lo = Math.min(lo, low.pos[j]);
        hi = Math.max(hi, low.pos[j]);
      }
      extent = Math.max(extent, hi - lo);
    }
    const maxRay = Math.max(0.01, extent * 0.03);
    // Low tangents (per vertex, along +u).
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(low.pos, 3));
    lg.setAttribute('normal', new THREE.BufferAttribute(low.nrm, 3));
    lg.setAttribute('uv', new THREE.BufferAttribute(low.uv, 2));
    lg.setIndex(new THREE.BufferAttribute(low.index, 1));
    lg.computeTangents();
    const LT = lg.getAttribute('tangent').array;
    const { pos: vp, nrm: vn, uv: vuv, index: vi } = low;
    for (let t = 0; t < vi.length; t += 3) {
      const ia = vi[t];
      const ib = vi[t + 1];
      const ic = vi[t + 2];
      const ax = vuv[ia * 2] * res;
      const ay = vuv[ia * 2 + 1] * res;
      const bx = vuv[ib * 2] * res;
      const by = vuv[ib * 2 + 1] * res;
      const cx = vuv[ic * 2] * res;
      const cy = vuv[ic * 2 + 1] * res;
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-12) continue;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 1));
      const x1 = Math.min(res - 1, Math.ceil(Math.max(ax, bx, cx) + 1));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy) - 1));
      const y1 = Math.min(res - 1, Math.ceil(Math.max(ay, by, cy) + 1));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5;
          const py = y + 0.5;
          let wa = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / area;
          let wb = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / area;
          let wc = 1 - wa - wb;
          const inside = wa >= 0 && wb >= 0 && wc >= 0;
          // Texels just outside an edge (the conservative rim) are shaded from the clamped point.
          if (!inside && (wa < -0.6 || wb < -0.6 || wc < -0.6)) continue;
          const ti = y * res + x;
          if (filled[ti] === 2 || (filled[ti] === 1 && !inside)) continue;
          if (!inside) {
            wa = Math.max(0, wa);
            wb = Math.max(0, wb);
            wc = Math.max(0, wc);
            const s = wa + wb + wc || 1;
            wa /= s;
            wb /= s;
            wc /= s;
          }
          pt.set(0, 0, 0);
          nm.set(0, 0, 0);
          tg.set(0, 0, 0);
          for (const [vIdx, w] of [[ia, wa], [ib, wb], [ic, wc]]) {
            pt.x += vp[vIdx * 3] * w;
            pt.y += vp[vIdx * 3 + 1] * w;
            pt.z += vp[vIdx * 3 + 2] * w;
            nm.x += vn[vIdx * 3] * w;
            nm.y += vn[vIdx * 3 + 1] * w;
            nm.z += vn[vIdx * 3 + 2] * w;
            tg.x += LT[vIdx * 4] * w;
            tg.y += LT[vIdx * 4 + 1] * w;
            tg.z += LT[vIdx * 4 + 2] * w;
          }
          nm.normalize();
          tg.addScaledVector(nm, -nm.dot(tg)).normalize();
          bt.crossVectors(nm, tg).multiplyScalar(LT[ia * 4 + 3] < 0 ? -1 : 1);
          let face = -1;
          let hitPoint = null;
          ray.origin.copy(pt).addScaledVector(nm, maxRay);
          ray.direction.copy(nm).negate();
          const h1 = bvh.raycastFirst(ray, THREE.DoubleSide);
          if (h1 && h1.distance <= maxRay * 2) {
            face = h1.faceIndex;
            hitPoint = h1.point;
          } else {
            bvh.closestPointToPoint(pt, closest);
            face = closest.faceIndex;
            hitPoint = closest.point;
          }
          const ja = high.I[face * 3];
          const jb = high.I[face * 3 + 1];
          const jc = high.I[face * 3 + 2];
          A.fromArray(high.P, ja * 3);
          B.fromArray(high.P, jb * 3);
          C.fromArray(high.P, jc * 3);
          THREE.Triangle.getBarycoord(hitPoint, A, B, C, bary);
          const u = high.UV[ja * 2] * bary.x + high.UV[jb * 2] * bary.y + high.UV[jc * 2] * bary.z;
          const v = high.UV[ja * 2 + 1] * bary.x + high.UV[jb * 2 + 1] * bary.y + high.UV[jc * 2 + 1] * bary.z;
          const mat = high.mats[high.M[face]];
          const o = ti * 3;
          if (mat.color) sample(mat.color, u, v, tmp);
          else tmp[0] = tmp[1] = tmp[2] = 200;
          const f = mat.factor || [1, 1, 1, 1];
          const k = mat.tint || [1, 1, 1];
          color[o] = tmp[0] * f[0] * k[0];
          color[o + 1] = tmp[1] * f[1] * k[1];
          color[o + 2] = tmp[2] * f[2] * k[2];
          if (mat.grade) {
            // saturation 0..1 (0: grey), gain [r, g, b] (default 1): in the image's own (sRGB) values.
            const g = mat.grade;
            const l = 0.2126 * color[o] + 0.7152 * color[o + 1] + 0.0722 * color[o + 2];
            const sat = g.saturation ?? 1;
            const gain = g.gain || [1, 1, 1];
            for (let c = 0; c < 3; c++) color[o + c] = Math.min(255, (l + (color[o + c] - l) * sat) * gain[c]);
          }
          if (mat.flatOrm) {
            orm[o] = mat.flatOrm[0];
            orm[o + 1] = mat.flatOrm[1];
            orm[o + 2] = mat.flatOrm[2];
          } else if (mat.orm) {
            sample(mat.orm, u, v, tmp);
            orm[o] = tmp[0];
            orm[o + 1] = tmp[1];
            orm[o + 2] = tmp[2];
          } else {
            orm[o] = 255;
            orm[o + 1] = 230;
            orm[o + 2] = 0;
          }
          hn.set(0, 0, 0);
          ht.set(0, 0, 0);
          for (const [j, w] of [[ja, bary.x], [jb, bary.y], [jc, bary.z]]) {
            hn.x += high.N[j * 3] * w;
            hn.y += high.N[j * 3 + 1] * w;
            hn.z += high.N[j * 3 + 2] * w;
            ht.x += HT[j * 4] * w;
            ht.y += HT[j * 4 + 1] * w;
            ht.z += HT[j * 4 + 2] * w;
          }
          hn.normalize();
          ht.addScaledVector(hn, -hn.dot(ht)).normalize();
          hb.crossVectors(hn, ht).multiplyScalar(HT[ja * 4 + 3] < 0 ? -1 : 1);
          if (mat.normal) {
            sample(mat.normal, u, v, tmp);
            // Poly Haven's glTF normal maps put green toward the image's top, which is -v in glTF's UVs
            // (three's GLTFLoader flips normalScale.y for the same reason); hb runs along +v.
            tsn.set(tmp[0] / 127.5 - 1, -(tmp[1] / 127.5 - 1), tmp[2] / 127.5 - 1).normalize();
          } else tsn.set(0, 0, 1);
          obj.set(0, 0, 0).addScaledVector(ht, tsn.x).addScaledVector(hb, tsn.y).addScaledVector(hn, tsn.z).normalize();
          const nx = obj.dot(tg);
          const ny = obj.dot(bt);
          const nz = obj.dot(nm);
          const l = Math.hypot(nx, ny, nz) || 1;
          normal[o] = (nx / l * 0.5 + 0.5) * 255;
          normal[o + 1] = (ny / l * 0.5 + 0.5) * 255;
          normal[o + 2] = (nz / l * 0.5 + 0.5) * 255;
          filled[ti] = inside ? 2 : 1;
        }
      }
    }
  });
  dilate([color, orm, normal], filled, res);
  return { color, orm, normal };
}

/** Grow every chart outward until the atlas is full, so mip levels never average in the void. */
function dilate(images, filled, res) {
  let front = [];
  for (let i = 0; i < res * res; i++) if (filled[i]) front.push(i);
  const done = Uint8Array.from(filled, (f) => (f ? 1 : 0));
  while (front.length) {
    const next = [];
    for (const i of front) {
      const x = i % res;
      const y = (i - x) / res;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= res || yy >= res) continue;
        const j = yy * res + xx;
        if (done[j]) continue;
        done[j] = 1;
        for (const img of images) for (let c = 0; c < 3; c++) img[j * 3 + c] = img[i * 3 + c];
        next.push(j);
      }
    }
    front = next;
  }
}

// --------------------------------------------------------- photo decals ----
/**
 * A photo decal (CONTRACT 9.7, Photo decals): each source, an ambientCG decal set, as its colour with
 * its opacity for alpha, cropped (`crop`: [x0, y0, x1, y1] fractions), turned (`rotate`: 90) and
 * fitted into `size`, lossy WebP with alpha. @returns {Promise<Record<string, Buffer>>} by file name
 */
export async function buildDecal(d) {
  const files = {};
  const [w, h] = d.size;
  for (let i = 0; i < d.sources.length; i++) {
    const dir = join(cacheDir(), 'ambientcg', d.sources[i], d.res || '1K-JPG');
    const pick = (suffix) => {
      const f = readdirSync(dir).find((n) => n.endsWith(suffix));
      if (!f) throw new Error(`${d.sources[i]}: no ${suffix} in the cache`);
      return join(dir, f);
    };
    const prep = async (file, channels) => {
      let img = sharp(file);
      const meta = await img.metadata();
      if (d.crop) {
        const [x0, y0, x1, y1] = d.crop;
        img = img.extract({ left: Math.round(x0 * meta.width), top: Math.round(y0 * meta.height), width: Math.round((x1 - x0) * meta.width), height: Math.round((y1 - y0) * meta.height) });
      }
      if (d.rotate) img = sharp(await img.rotate(d.rotate).toBuffer());
      img = img.resize(w, h, { fit: 'fill', kernel: 'lanczos3' });
      return channels === 1 ? img.toColourspace('b-w').extractChannel(0).raw().toBuffer() : img.removeAlpha().toColourspace('srgb').raw().toBuffer();
    };
    const rgb = await prep(pick('_Color.jpg'), 3);
    const a = await prep(pick('_Opacity.jpg'), 1);
    const rgba = Buffer.alloc(w * h * 4);
    for (let p = 0; p < w * h; p++) {
      rgba[p * 4] = rgb[p * 3];
      rgba[p * 4 + 1] = rgb[p * 3 + 1];
      rgba[p * 4 + 2] = rgb[p * 3 + 2];
      rgba[p * 4 + 3] = a[p];
    }
    files[`decal-${d.id}-${i}.webp`] = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).webp({ quality: d.quality ?? 82, alphaQuality: 90, effort: 6 }).toBuffer();
  }
  return files;
}

// ------------------------------------------------------------- surfaces ----
const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** A map of a texture set in the cache: Poly Haven's `<id>_<map>_<res>.jpg`, ambientCG's `<id>_<res>_<Map>.jpg`. */
function texFile(s, map) {
  const acg = s.from === 'ambientcg';
  const dir = join(cacheDir(), acg ? 'ambientcg' : 'polyhaven', s.source, s.res || (acg ? '2K-JPG' : '2k'));
  const name = acg ? { diff: 'Color', nor_gl: 'NormalGL', rough: 'Roughness', ao: 'AmbientOcclusion' }[map] : map;
  const f = readdirSync(dir).find((n) => (acg ? n.endsWith(`_${name}.jpg`) : n.includes(`_${map}_`)));
  if (!f && !(acg && map === 'ao')) throw new Error(`${s.source}: no ${map} map in the cache`);
  return f ? join(dir, f) : null;
}

/** ORM of a texture set as RGBA bytes: Poly Haven's arm map, or ambientCG's occlusion (when it has one) and roughness. */
function armOf(s) {
  if (s.from !== 'ambientcg') return decodeJpeg(texFile(s, 'arm'));
  const rough = decodeJpeg(texFile(s, 'rough'));
  const aoFile = texFile(s, 'ao');
  const ao = aoFile ? decodeJpeg(aoFile) : null;
  const d = new Uint8Array(rough.d.length);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = ao ? ao.d[i] : 255;
    d[i + 1] = rough.d[i];
    d[i + 2] = 0;
    d[i + 3] = 255;
  }
  return { w: rough.w, h: rough.h, d };
}
/** Resample a decoded image (RGBA bytes) to `size` (box filter over the covered source texels). */
function resample(img, size) {
  const out = new Float32Array(size * size * 3);
  const fx = img.w / size;
  const fy = img.h / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0];
      let n = 0;
      for (let sy = Math.floor(y * fy); sy < Math.floor((y + 1) * fy); sy++) {
        for (let sx = Math.floor(x * fx); sx < Math.floor((x + 1) * fx); sx++) {
          const o = (sy * img.w + sx) * 4;
          acc[0] += img.d[o];
          acc[1] += img.d[o + 1];
          acc[2] += img.d[o + 2];
          n++;
        }
      }
      out.set([acc[0] / n, acc[1] / n, acc[2] / n], (y * size + x) * 3);
    }
  }
  return out;
}

/**
 * One photo surface at each size: tint-ready colour (each channel over its mean in linear light,
 * scaled to 0.5: the shader's gain of 2 times the catalogue tint, the photo's own mean, gives the
 * photo back), the normal map as it is (OpenGL: green toward the image's top), ORM as R occlusion,
 * G roughness, B 0. Upright as the photo (row 0 = its top). @returns {{mean: string, files: Record<string, Buffer>}}
 */
export async function buildSurface(s) {
  const diff = decodeJpeg(texFile(s, 'diff'));
  const nor = decodeJpeg(texFile(s, 'nor_gl'));
  const arm = armOf(s);
  const files = {};
  let mean = null;
  for (const size of s.sizes || [512, 1024]) {
    const c = resample(diff, size);
    const m = [0, 0, 0];
    for (let i = 0; i < c.length; i++) m[i % 3] += srgbToLinear(c[i] / 255);
    for (let k = 0; k < 3; k++) m[k] /= c.length / 3;
    if (!mean) mean = m;
    for (let i = 0; i < c.length; i++) c[i] = linearToSrgb(Math.min(1, (srgbToLinear(c[i] / 255) / m[i % 3]) * 0.5)) * 255;
    // Relief and roughness at half and a quarter of the colour's size: most of the bytes, little of the look.
    const n = resample(nor, size / 2);
    const a = resample(arm, size / 4);
    for (let i = 0; i < a.length; i += 3) a[i + 2] = 0;
    files[`${s.id}-${size}-albedo.webp`] = await encodeImage(c, size, size, s.quality?.[0] ?? 78);
    files[`${s.id}-${size}-normal.webp`] = await encodeImage(n, size / 2, size / 2, s.quality?.[1] ?? 82);
    files[`${s.id}-${size}-orm.webp`] = await encodeImage(a, size / 4, size / 4, s.quality?.[2] ?? 80);
  }
  const hex = mean.map((k) => Math.round(linearToSrgb(k) * 255).toString(16).padStart(2, '0')).join('');
  return { mean: `#${hex}`, files };
}

/**
 * Collision boxes that hug a prop (shared/props.js is written from them): the LOD0 surface sampled
 * densely, cut into horizontal bands at `cuts` (metres; the top is added), one box per band round
 * what lies in it, widened by 5 mm. A Jersey barrier is three: the flared foot, the waist, the cap.
 */
function bandBoxes(low, cuts) {
  let top = 0;
  for (let i = 1; i < low.pos.length; i += 3) top = Math.max(top, low.pos[i]);
  const edges = [0, ...cuts.filter((c) => c > 0 && c < top), top];
  const boxes = edges.slice(1).map(() => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
  const P = low.pos;
  const I = low.index;
  const N = I.length > 60000 ? 4 : 8;
  for (let t = 0; t < I.length; t += 3) {
    for (let a = 0; a <= N; a++) {
      for (let b = 0; a + b <= N; b++) {
        const wa = a / N;
        const wb = b / N;
        const wc = 1 - wa - wb;
        const p = [0, 1, 2].map((k) => P[I[t] * 3 + k] * wa + P[I[t + 1] * 3 + k] * wb + P[I[t + 2] * 3 + k] * wc);
        let band = edges.findIndex((e, i) => i > 0 && p[1] <= e + 1e-6) - 1;
        if (band < 0) band = boxes.length - 1;
        const bx = boxes[band];
        for (let k = 0; k < 3; k++) {
          bx[k] = Math.min(bx[k], p[k]);
          bx[k + 3] = Math.max(bx[k + 3], p[k]);
        }
      }
    }
  }
  const r = (v) => Math.round(v * 1000) / 1000;
  return boxes
    .map((b, i) => [r(b[0] - 0.005), r(edges[i]), r(b[2] - 0.005), r(b[3] + 0.005), r(edges[i + 1]), r(b[5] + 0.005)])
    .filter((b) => Number.isFinite(b[0]));
}

/**
 * The kit's licence file (shipped as licenses/polyhaven-<kit>-CC0.txt, client/src/ui/shell/licenses.js):
 * every Poly Haven source, who made it and what it became, the licence as quoted from
 * polyhaven.com/license, and the CC0 legal code.
 */
function licenceText(name, kit, lock) {
  const uses = new Map();
  for (const p of kit.props) for (const part of p.parts || [{ source: p.source }]) uses.set(part.source, [...new Set([...(uses.get(part.source) || []), p.id])]);
  for (const sf of kit.surfaces || []) uses.set(sf.source, [...(uses.get(sf.source) || []), `surface ${sf.id}`]);
  for (const d of kit.decals || []) for (const id of d.sources) uses.set(id, [...(uses.get(id) || []), `decal ${d.id}`]);
  const rows = [...uses].sort(([a], [b]) => a.localeCompare(b)).map(([id, used]) => {
    const c = lock.credits?.[id] || { name: id, authors: [], url: `https://polyhaven.com/a/${id}` };
    return [`  ${c.name} (${id}), by ${c.authors.join(', ') || 'Poly Haven'}`, `    ${c.url}`, `    -> ${used.join(', ')}`].join('\n');
  });
  const legal = readFileSync(join(REPO, 'client/src/materials/detail/LICENSE-CC0.txt'), 'utf8');
  const code = legal.slice(legal.indexOf('Creative Commons Legal Code'));
  // A kit with ambientCG texture sets (Bluestone's grey rock) says so and quotes that licence too.
  const acg = (kit.surfaces || []).some((sf) => sf.from === 'ambientcg') || (kit.decals || []).length > 0;
  const acgText = acg
    ? `
ambientCG (https://ambientcg.com) texture sets, checked at the source on 2026-11-30,
https://docs.ambientcg.com/license/: "All ambientCG assets are provided under the Creative Commons
CC0 1.0 Universal License." "You can copy, modify, distribute and perform the assets, even for
commercial purposes, all without asking permission."
`
    : '';
  return `UNKNEEL: the ${name} kit (client/src/world/kits/${name}/, client/src/materials/photo/)

Every model and texture below is from Poly Haven (https://polyhaven.com)${acg ? ' or ambientCG (https://ambientcg.com)' : ''}, released under CC0. The
props were decimated and their maps re-baked onto one atlas by tools/assets/kit; the texture sets
were resampled and their colour divided by its mean (kits/${name}.json says how).

Licence checked at the source on 2026-11-30, https://polyhaven.com/license:
  "Our assets are all licensed as CC0, which is effectively Public Domain even in jurisdictions that
  do not support the Public Domain." "You can use our assets for any purpose, including commercial
  work." "You do not need to give credit or attribution when using them (although it is appreciated)."
${acgText}
Sources (name, ${acg ? 'source' : 'Poly Haven'} id, authors, page, what the game made of it):
${rows.join('\n')}

The licence (https://creativecommons.org/publicdomain/zero/1.0/legalcode.txt):

${code}`;
}

/** The props' frames and collision bands only (no bake): what shared/props.js is written from. */
export async function propBoxes(name) {
  const kit = readKit(name);
  const out = {};
  for (const entry of kit.props) {
    const h = await gather(entry);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < h.P.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], h.P[i]);
      hi[i % 3] = Math.max(hi[i % 3], h.P[i]);
    }
    out[entry.id] = { size: hi.map((v, k) => +(v - lo[k]).toFixed(3)), min: lo.map((v) => +v.toFixed(3)), max: hi.map((v) => +v.toFixed(3)), boxes: bandBoxes({ pos: h.P, index: h.I }, entry.bands || []) };
  }
  return out;
}

// ---------------------------------------------------------------- main ----
export async function buildKit(name, { check = false } = {}) {
  const kit = readKit(name);
  const lock = readLock(name);
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;
  const outputs = {};
  const report = {};
  const lodCfg = kit.lods || [
    { res: 2048, normal: 1024, orm: 512, padding: 6, quality: [80, 82, 80] },
    { res: 1024, normal: 512, orm: 256, padding: 3, quality: [78, 80, 78] },
  ];
  const highs = [];
  for (const entry of kit.props) {
    const t0 = performance.now();
    highs.push(await gather(entry));
    log(`${entry.id}: source ${highs.at(-1).I.length / 3} triangles, ${highs.at(-1).mats.length} materials (${Math.round(performance.now() - t0)} ms)`);
  }
  const kitDir = join(REPO, 'client/src/world/kits', name);
  for (let lod = 0; lod < lodCfg.length; lod++) {
    const cfg = lodCfg[lod];
    const lows = kit.props.map((entry, k) => {
      const target = entry.tris[lod];
      const s = simplify(highs[k], target);
      const c = crease(s.pos, s.index, entry.crease ?? 50);
      return { id: entry.id, ...c, error: s.error, texel: entry.texel || 1 };
    });
    const t0 = performance.now();
    const atlas = await unwrap(lows, cfg.res, cfg.padding, cfg.texelsPerMetre || 0);
    log(`LOD${lod}: atlas ${atlas.width} x ${atlas.height}, ${atlas.texelsPerMetre.toFixed(1)} texels/m (${Math.round(performance.now() - t0)} ms)`);
    const t1 = performance.now();
    const img = bake(lows, highs, cfg.res);
    log(`LOD${lod}: baked in ${Math.round(performance.now() - t1)} ms`);
    const geo = encodeKitGeo({ kit: name, lod, atlas: { width: cfg.res, height: cfg.res, texelsPerMetre: Math.round(atlas.texelsPerMetre * 10) / 10 }, props: lows.map((l) => {
      const r = reorderLow(l);
      return { id: l.id, position: r.pos, normal: r.nrm, uv: r.uv, index: r.index };
    }) });
    outputs[`client/src/world/kits/${name}/${name}-geo${lod}.gzbin`] = gzipSync(geo, { level: 9, mtime: 0 });
    outputs[`client/src/world/kits/${name}/${name}-color${lod}.webp`] = await encodeImage(img.color, cfg.res, cfg.res, cfg.quality[0]);
    const nf = cfg.res / cfg.normal;
    outputs[`client/src/world/kits/${name}/${name}-normal${lod}.webp`] = await encodeImage(nf > 1 ? shrink(img.normal, cfg.res, nf, true) : img.normal, cfg.normal, cfg.normal, cfg.quality[1]);
    const of = cfg.res / cfg.orm;
    outputs[`client/src/world/kits/${name}/${name}-orm${lod}.webp`] = await encodeImage(of > 1 ? shrink(img.orm, cfg.res, of) : img.orm, cfg.orm, cfg.orm, cfg.quality[2]);
    for (const l of lows) {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < l.pos.length; i++) {
        lo[i % 3] = Math.min(lo[i % 3], l.pos[i]);
        hi[i % 3] = Math.max(hi[i % 3], l.pos[i]);
      }
      const r = (report[l.id] ||= { min: lo.map((x) => +x.toFixed(3)), max: hi.map((x) => +x.toFixed(3)), triangles: [] });
      r.triangles[lod] = l.index.length / 3;
      if (lod === 0) {
        // From the full source: every LOD's vertices are source vertices, so every LOD lies inside.
        const k = kit.props.findIndex((e) => e.id === l.id);
        r.boxes = bandBoxes({ pos: highs[k].P, index: highs[k].I }, kit.props[k].bands || []);
      }
      if (lod === 0) log(`  ${l.id.padEnd(22)} ${String(l.index.length / 3).padStart(5)} tris  size ${hi.map((h, k) => (h - lo[k]).toFixed(2)).join(' x ')}  min [${r.min}] max [${r.max}]  err ${l.error.toFixed(4)}`);
    }
  }
  for (const s of kit.surfaces || []) {
    const { mean, files } = await buildSurface(s);
    log(`surface ${s.id} (${s.source}): mean ${mean}`);
    report[`surface:${s.id}`] = { mean };
    for (const [file, bytes] of Object.entries(files)) outputs[`client/src/materials/photo/${file}`] = bytes;
  }
  for (const d of kit.decals || []) {
    const files = await buildDecal(d);
    log(`decal ${d.id}: ${d.sources.join(', ')}`);
    for (const [file, bytes] of Object.entries(files)) outputs[`client/src/world/kits/${name}/${file}`] = bytes;
  }
  outputs[`client/src/world/kits/${name}/LICENSE-CC0.txt`] = Buffer.from(licenceText(name, kit, lock));
  const hashes = Object.fromEntries(Object.entries(outputs).map(([p, b]) => [p, sha256(b)]).sort(([a], [b]) => a.localeCompare(b)));
  let total = 0;
  for (const [p, b] of Object.entries(outputs)) {
    total += b.length;
    log(`${p}: ${(b.length / 1024).toFixed(0)} KB`);
  }
  log(`${Object.keys(outputs).length} files, ${(total / 1024).toFixed(0)} KB`);
  if (check) {
    const bad = Object.entries(hashes).filter(([p, h]) => lock.outputs[p] !== h).map(([p]) => p);
    const gone = Object.keys(lock.outputs).filter((p) => !hashes[p]);
    if (bad.length || gone.length) throw new Error(`not reproduced: ${[...bad, ...gone].join(', ')}`);
    log('check: every output is byte for byte the locked one');
    return;
  }
  mkdirSync(kitDir, { recursive: true });
  for (const [p, b] of Object.entries(outputs)) {
    mkdirSync(dirname(join(REPO, p)), { recursive: true });
    writeFileSync(join(REPO, p), b);
  }
  lock.outputs = hashes;
  lock.props = report;
  writeLock(name, lock);
}

if (process.argv[1] && process.argv[1].replaceAll('\\', '/').endsWith('build.mjs')) {
  const name = process.argv[2];
  if (!name) throw new Error('usage: node build.mjs <kit> [--check | --boxes]');
  if (process.argv.includes('--boxes')) {
    for (const [id, r] of Object.entries(await propBoxes(name))) console.log(id.padEnd(20), JSON.stringify(r));
  } else await buildKit(name, { check: process.argv.includes('--check') });
}
