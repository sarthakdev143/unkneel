// The realistic soldier (CONTRACT 9.9): a CC0 scan, decimated, re-baked and bound to our 24-bone
// skeleton by tools/assets/soldier, loaded from models/soldier/ (page-relative) at boot. While it is not loaded
// (Node, a failed request) createSoldier keeps building the procedural soldier.
//
// soldier.bin: 'BLSD', version, JSON length, the JSON header (offsets of every array), the arrays.

import * as THREE from 'three';
import { BONE_COUNT } from './rig.js';

const MAGIC = 0x44534c42;
/** The one soldier.bin layout this build reads (the format word and the header's version). */
const FORMAT = 1;
/** soldier.js switches between exactly two LODs. */
const LODS = 2;
/** Past this the boot goes on with the procedural soldier (the scan is in the critical path). */
const LOAD_TIMEOUT_MS = 12000;
const TYPES = { Float32Array, Uint8Array, Uint16Array, Uint32Array };

/** Throws, naming soldier.bin, unless `ok`. */
function need(ok, what) {
  if (!ok) throw new Error(`soldier.bin: ${what}`);
}

/**
 * @typedef {object} ScanLod
 * @property {number} vertices
 * @property {number} triangles
 * @property {Float32Array} position source bind pose, facing -Z
 * @property {Float32Array} normal
 * @property {Float32Array} uv
 * @property {Uint8Array} skinIndex four of our bone indices per vertex
 * @property {Float32Array} skinWeight
 * @property {Uint16Array|Uint32Array} index
 * @property {{color: string, normal: string, orm: string}} textures file names next to soldier.bin
 */

/**
 * @param {ArrayBuffer} buffer the bytes of soldier.bin
 * @returns {{version: number, bones: number, boneInverses: Float32Array, lods: ScanLod[], source: any}}
 */
export function parseScanAsset(buffer) {
  const view = new DataView(buffer);
  need(buffer.byteLength >= 12 && view.getUint32(0, true) === MAGIC, 'not a soldier asset');
  // Everything a soldier will touch is checked here, so a stale or damaged file (soldier.bin is
  // not content-hashed, so new code can meet an old cached copy) is refused at boot, where the
  // procedural soldier takes over, never thrown later from inside the per-frame update.
  need(view.getUint32(4, true) === FORMAT, `format ${view.getUint32(4, true)}, this build reads ${FORMAT}`);
  const length = view.getUint32(8, true);
  need(12 + length <= buffer.byteLength, 'header runs past the end');
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 12, length)));
  need(header.version === FORMAT, `header version ${header.version}`);
  need(header.bones === BONE_COUNT, `${header.bones} bones, the rig has ${BONE_COUNT}`);
  need(Array.isArray(header.lods) && header.lods.length === LODS, `${header.lods?.length} LODs, the soldier uses ${LODS}`);
  const base = 12 + length;
  const array = (ref, count) => {
    const Type = TYPES[ref?.type];
    need(!!Type, `unknown array type ${ref?.type}`);
    need(ref.length === count, `an array of ${ref.length} where ${count} belong`);
    return new Type(buffer, base + ref.offset, ref.length);
  };
  const boneInverses = array(header.boneInverses, BONE_COUNT * 16);
  const lods = header.lods.map((l, n) => {
    const v = l.vertices;
    need(Number.isInteger(v) && v > 0 && Number.isInteger(l.triangles) && l.triangles > 0, `LOD ${n} counts`);
    const lod = {
      vertices: v,
      triangles: l.triangles,
      position: array(l.position, v * 3),
      normal: array(l.normal, v * 3),
      uv: array(l.uv, v * 2),
      skinIndex: array(l.skinIndex, v * 4),
      skinWeight: array(l.skinWeight, v * 4),
      index: array(l.index, l.triangles * 3),
      textures: l.textures,
    };
    for (let i = 0; i < lod.index.length; i++) need(lod.index[i] < v, `LOD ${n}: a triangle past the last vertex`);
    for (let i = 0; i < lod.skinIndex.length; i++) need(lod.skinIndex[i] < BONE_COUNT, `LOD ${n}: a vertex on bone ${lod.skinIndex[i]}`);
    const t = l.textures;
    need(!!t && typeof t.color === 'string' && typeof t.normal === 'string' && typeof t.orm === 'string', `LOD ${n}: texture names`);
    return lod;
  });
  return { version: header.version, bones: header.bones, boneInverses, lods, source: header.source };
}

/** @type {null | {asset: ReturnType<typeof parseScanAsset>, geometries: THREE.BufferGeometry[], inverses: THREE.Matrix4[], textures: {color: THREE.Texture, normal: THREE.Texture, orm: THREE.Texture}[]}} */
let scan = null;

function geometryOf(lod) {
  const g = new THREE.BufferGeometry();
  g.setIndex(new THREE.BufferAttribute(lod.index, 1));
  g.setAttribute('position', new THREE.BufferAttribute(lod.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(lod.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(lod.uv, 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(lod.skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(lod.skinWeight, 4));
  // The same tangent frame the bake wrote the normal map in.
  g.computeTangents();
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-0.7, -0.05, -0.5), new THREE.Vector3(0.7, 1.9, 0.5));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.45);
  g.userData = { scan: true, triangles: lod.triangles, vertices: lod.vertices };
  return g;
}

/**
 * Register a parsed asset and its textures (one set per LOD): from now on every new soldier wears it.
 * @param {ReturnType<typeof parseScanAsset>} asset
 * @param {{color: THREE.Texture, normal: THREE.Texture, orm: THREE.Texture}[]} textures
 */
export function setScanSoldier(asset, textures) {
  clearScanSoldier();
  const inverses = [];
  for (let b = 0; b < asset.bones; b++) inverses.push(new THREE.Matrix4().fromArray(asset.boneInverses, b * 16));
  scan = { asset, geometries: asset.lods.map(geometryOf), inverses, textures };
}

/** Back to the procedural soldier for soldiers built from now on (tests, teardown). */
export function clearScanSoldier() {
  if (!scan) return;
  for (const g of scan.geometries) g.dispose();
  for (const set of scan.textures) for (const t of [set.color, set.normal, set.orm]) t?.dispose?.();
  scan = null;
}

/** The registered scan, or null. */
export function scanSoldier() {
  return scan;
}

/**
 * Give every texture of the registered scan (all LODs) `anisotropy` samples (the quality preset's,
 * held to the GPU's limit by the caller) and, with a renderer, upload them now: the first soldier
 * on screen must not upload its maps mid-frame, and a changed anisotropy only takes with a fresh
 * upload. An unchanged anisotropy asks for no new upload.
 * @param {number} anisotropy whole samples, at least 1
 * @param {{initTexture: (t: THREE.Texture) => void}|null} [renderer]
 * @returns {number} how many textures were set up (0 without a scan)
 */
export function prepareScanTextures(anisotropy, renderer) {
  if (!scan) return 0;
  const value = Math.max(1, Math.floor(anisotropy) || 1);
  let n = 0;
  for (const set of scan.textures) {
    for (const t of [set.color, set.normal, set.orm]) {
      if (!t) continue;
      if (t.anisotropy !== value) {
        t.anisotropy = value;
        t.needsUpdate = true;
      }
      renderer?.initTexture?.(t);
      n++;
    }
  }
  return n;
}

/**
 * Fetch soldier.bin and its textures; on any failure, or if it takes longer than `timeoutMs`
 * (the boot waits on this), the procedural soldier stays, for the whole session: a scan that
 * arrives late is dropped, never swapped in under soldiers already built.
 * @param {{base?: string, fetchImpl?: typeof fetch, loadTexture?: (url: string) => Promise<THREE.Texture>, timeoutMs?: number}} [opts]
 * @returns {Promise<boolean>} whether the scan is in use
 */
export async function loadScanSoldier(opts = {}) {
  const base = opts.base || 'models/soldier/'; // relative to the page, like the key art
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return false;
  const abort = typeof AbortController === 'function' ? new AbortController() : null;
  let settled = false;
  let timer = null;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => resolve('timeout'), opts.timeoutMs ?? LOAD_TIMEOUT_MS);
  });
  /** @type {THREE.Texture[]} */
  const loaded = [];
  const load = (async () => {
    // fetch()'s own mode (CORS, credentials "same-origin") is the index.html preload's (as=fetch,
    // crossorigin=anonymous), so the browser uses the preload; another mode would download it again.
    const res = await fetchImpl(`${base}soldier.bin`, abort ? { signal: abort.signal } : undefined);
    if (!res.ok) return false;
    const asset = parseScanAsset(await res.arrayBuffer());
    const loader = opts.loadTexture || ((url) => new THREE.TextureLoader().loadAsync(url));
    const textures = await Promise.all(
      asset.lods.map(async (l) => {
        const [color, normal, orm] = await Promise.all(
          [l.textures.color, l.textures.normal, l.textures.orm].map(async (f) => {
            const t = await loader(`${base}${f}`);
            loaded.push(t);
            return t;
          }),
        );
        // Anisotropy is the quality preset's: characters sets it (prepareScanTextures).
        for (const t of [color, normal, orm]) {
          t.flipY = false; // glTF texture convention: the bake writes v = 0 at the top
          t.needsUpdate = true;
        }
        color.colorSpace = THREE.SRGBColorSpace;
        return { color, normal, orm };
      }),
    );
    if (settled) return false;
    setScanSoldier(asset, textures);
    return true;
  })();
  // A load that is abandoned (timed out) or fails frees what it had fetched.
  const freeLoaded = () => {
    for (const t of loaded) t.dispose?.();
  };
  load.catch(() => {});
  try {
    const result = await Promise.race([load, timedOut]);
    settled = true;
    if (result === 'timeout') {
      abort?.abort();
      load.then((ok) => (ok ? null : freeLoaded()), freeLoaded);
      return false;
    }
    if (!result) freeLoaded();
    return result;
  } catch {
    settled = true;
    freeLoaded();
    clearScanSoldier();
    return false;
  } finally {
    clearTimeout(timer);
  }
}
