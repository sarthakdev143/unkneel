// The container of the world assets (CONTRACT 9.7, worldAsset.js): encoding (the build's tool,
// tools/worldAssets.mjs) and decoding (the browser, when its map's files arrive). Its own chunk,
// loaded beside the files: the first load carries only the downloads (worldAsset.js).

import { MeshBuilder } from './meshBuilder.js';
import { nextTask } from './util.js';
import { WORLD_ASSET_FORMAT, fetchWorldAsset, worldSurfaces } from './worldAsset.js';
import { BAKE_VERSION } from './lightBake.js';

const MAGIC = 0x41574b55; // 'UKWA'

// ------------------------------------------------------------------ keys ---

/**
 * What the mesh depends on besides the code: the map's hash and the tile size of every surface it
 * uses (a surface file that failed to load falls back to the generic tile, and a different UV).
 * @param {{id: string, hash: number}} mapDef @param {string[]} surfaces @param {(id: string) => number} tileSize
 */
export function meshKey(mapDef, surfaces, tileSize) {
  return `m${WORLD_ASSET_FORMAT}:${mapDef.id}:${mapDef.hash >>> 0}:${surfaces.map((s) => `${s}=${tileSize(s)}`).join(',')}`;
}

/** The light additionally depends on the bake's version, the ray count, the map's indoor ambient and its sun bounce. */
export function lightKey(mesh, rays, indoor, bounce = 0) {
  return `${mesh}|l${BAKE_VERSION}:${rays}:${indoor}${bounce > 0 ? `:b${bounce}` : ''}`;
}


/**
 * Whether files that arrived are the ones this build would make: both keys equal its own.
 * @param {{mesh: {key: string}, light: {key: string, rays: number}}} arrived
 * @param {any} mapDef @param {any[]} trims @param {(id: string) => number} tileSize @param {number} rays @param {number} indoor
 */
export function assetMatches(arrived, mapDef, trims, tileSize, rays, indoor, bounce = 0) {
  const mesh = meshKey(mapDef, worldSurfaces(mapDef, trims), tileSize);
  return arrived.mesh.key === mesh && arrived.light.rays === rays && arrived.light.key === lightKey(mesh, rays, indoor, bounce);
}

// --------------------------------------------------------------- filters ---

/** Interleaved floats (stride `c`, `n` elements) -> planes, bytes shuffled: lossless, and it compresses. */
function packFloats(src, n, c) {
  const count = n * c;
  const planar = new Float32Array(count);
  for (let k = 0; k < c; k++) for (let i = 0, o = k * n; i < n; i++) planar[o + i] = src[i * c + k];
  const bytes = new Uint8Array(planar.buffer);
  const out = new Uint8Array(count * 4);
  for (let j = 0; j < count; j++) {
    const b = j * 4;
    out[j] = bytes[b];
    out[count + j] = bytes[b + 1];
    out[2 * count + j] = bytes[b + 2];
    out[3 * count + j] = bytes[b + 3];
  }
  return out;
}

function unpackFloats(bytes, n, c) {
  const count = n * c;
  const planar = new Uint8Array(count * 4);
  for (let j = 0; j < count; j++) {
    const b = j * 4;
    planar[b] = bytes[j];
    planar[b + 1] = bytes[count + j];
    planar[b + 2] = bytes[2 * count + j];
    planar[b + 3] = bytes[3 * count + j];
  }
  const p = new Float32Array(planar.buffer);
  const out = new Float32Array(count);
  for (let k = 0; k < c; k++) for (let i = 0, o = k * n; i < n; i++) out[i * c + k] = p[o + i];
  return out;
}

/** Integers -> delta + zigzag, bytes shuffled. */
function packInts(src, count) {
  const z = new Uint32Array(count);
  let prev = 0;
  for (let i = 0; i < count; i++) {
    const v = src[i] | 0;
    const d = (v - prev) | 0;
    prev = v;
    z[i] = (d << 1) ^ (d >> 31);
  }
  return packFloats(new Float32Array(z.buffer), count, 1);
}

/** @param {Uint8Array} bytes @param {number} count @param {Int32ArrayConstructor|Uint32ArrayConstructor} Type */
function unpackInts(bytes, count, Type) {
  const z = new Uint32Array(unpackFloats(bytes, count, 1).buffer);
  const out = new Type(count);
  let prev = 0;
  for (let i = 0; i < count; i++) {
    const u = z[i];
    prev = (prev + ((u >>> 1) ^ -(u & 1))) | 0;
    out[i] = prev;
  }
  return out;
}

// ------------------------------------------------------------- container ---

const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

/** [magic][header length][header JSON, padded to 4][sections]. */
function writeContainer(header, sections) {
  const json = utf8.encode(JSON.stringify({ ...header, sections: sections.map((s) => s.length) }));
  const pad = (4 - (json.length % 4)) % 4;
  let total = 8 + json.length + pad;
  for (const s of sections) total += s.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, json.length, true);
  out.set(json, 8);
  let at = 8 + json.length + pad;
  for (const s of sections) {
    out.set(s, at);
    at += s.length;
  }
  return out;
}

/** @param {Uint8Array} bytes @returns {{header: any, sections: Uint8Array[]}} */
function readContainer(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 8 || dv.getUint32(0, true) !== MAGIC) throw new Error('not a world asset');
  const length = dv.getUint32(4, true);
  const header = JSON.parse(utf8Decoder.decode(bytes.subarray(8, 8 + length)));
  if (header.format !== WORLD_ASSET_FORMAT) throw new Error(`world asset format ${header.format}, this build reads ${WORLD_ASSET_FORMAT}`);
  let at = 8 + length + ((4 - (length % 4)) % 4);
  const sections = [];
  for (const n of header.sections) {
    if (at + n > bytes.byteLength) throw new Error('world asset is truncated');
    sections.push(bytes.subarray(at, at + n));
    at += n;
  }
  return { header, sections };
}

// ----------------------------------------------------------------- mesh ---

/**
 * The mesher's result (after ramps and rounds), as the bytes of a mesh file (before gzip).
 * @param {{batches: Map<string, {surface: string, mesh: MeshBuilder}>, samples: {count: number}, stats: object}} mesh
 * @param {string} key meshKey()
 */
export function encodeWorldMesh(mesh, key) {
  const batches = [];
  const sections = [];
  for (const [batchKey, batch] of mesh.batches) {
    const m = batch.mesh;
    if (!m.uv || !m.color || !m.sample || m.layout.color !== 3) throw new Error(`batch ${batchKey} is not a static-world batch`);
    const n = m.count;
    batches.push({ key: batchKey, surface: batch.surface, count: n, indexCount: m.indexCount });
    sections.push(packFloats(m.position, n, 3), packFloats(m.normal, n, 3), packFloats(m.color, n, 3), packFloats(m.uv, n, 2), packInts(m.sample, n), packInts(m.index, m.indexCount));
  }
  return writeContainer({ format: WORLD_ASSET_FORMAT, kind: 'mesh', key, samples: mesh.samples.count, stats: mesh.stats, batches }, sections);
}

/**
 * @param {Uint8Array} bytes a mesh file (gunzipped)
 * @returns {{key: string, batches: Map<string, {surface: string, mesh: MeshBuilder}>, samples: {count: number}, stats: any}}
 */
export function decodeWorldMesh(bytes) {
  const steps = decodeWorldMeshSteps(bytes);
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

/**
 * The same, yielding after every batch: the browser decodes a map's mesh (tens of milliseconds
 * on a weak laptop) a batch per task, so no frame of the loading screen waits on it.
 * @param {Uint8Array} bytes
 */
export async function decodeWorldMeshSliced(bytes, wanted) {
  const steps = decodeWorldMeshSteps(bytes);
  let r = steps.next();
  while (!r.done) {
    await nextTask();
    // Dropped meanwhile (the build went on without it): stop.
    if (wanted && !wanted()) return null;
    r = steps.next();
  }
  return r.value;
}

/** @param {Uint8Array} bytes @returns {Generator<void, ReturnType<typeof decodeWorldMesh>, void>} */
function* decodeWorldMeshSteps(bytes) {
  const { header, sections } = readContainer(bytes);
  if (header.kind !== 'mesh') throw new Error(`expected a mesh file, got ${header.kind}`);
  const batches = new Map();
  let s = 0;
  for (const b of header.batches) {
    yield;
    const n = b.count;
    const m = new MeshBuilder({ uv: true, color: 3, sample: true }, 1);
    m.position = unpackFloats(sections[s++], n, 3);
    m.normal = unpackFloats(sections[s++], n, 3);
    m.color = unpackFloats(sections[s++], n, 3);
    m.uv = unpackFloats(sections[s++], n, 2);
    m.sample = /** @type {Int32Array} */ (unpackInts(sections[s++], n, Int32Array));
    m.index = /** @type {Uint32Array} */ (unpackInts(sections[s++], b.indexCount, Uint32Array));
    m.count = n;
    m.indexCount = b.indexCount;
    batches.set(b.key, { surface: b.surface, mesh: m });
  }
  return { key: header.key, batches, samples: { count: header.samples }, stats: header.stats };
}

// ---------------------------------------------------------------- light ---

/** @param {Float32Array} values two per sample @param {number} count samples @param {number} rays @param {string} key lightKey() */
export function encodeWorldLight(values, count, rays, key) {
  return writeContainer({ format: WORLD_ASSET_FORMAT, kind: 'light', key, rays, count }, [packFloats(values, count, 2)]);
}

/** @param {Uint8Array} bytes @returns {{key: string, rays: number, count: number, values: Float32Array}} */
export function decodeWorldLight(bytes) {
  const { header, sections } = readContainer(bytes);
  if (header.kind !== 'light') throw new Error(`expected a light file, got ${header.kind}`);
  return { key: header.key, rays: header.rays, count: header.count, values: unpackFloats(sections[0], header.count, 2) };
}

// --------------------------------------------------------------- loading ---

/**
 * Decode a map's files (worldAsset.fetchWorldAsset's): the mesh a batch per task, then the light.
 * Resolves null whenever the code path must run instead (it never rejects).
 * @param {{mesh: Uint8Array, light: Uint8Array, fetchMs: number}|null} files
 * @param {{wanted?: () => boolean}} [deps] wanted: false once the build has gone on without these files
 *   (late): nothing is decoded then
 * @returns {Promise<{mesh: ReturnType<typeof decodeWorldMesh>, light: ReturnType<typeof decodeWorldLight>, fetchMs: number, decodeMs: number}|null>}
 */
export async function decodeWorldAsset(files, deps = {}) {
  if (!files) return null;
  const started = performance.now();
  try {
    if (deps.wanted && !deps.wanted()) return null;
    const mesh = await decodeWorldMeshSliced(files.mesh, deps.wanted);
    if (!mesh) return null;
    const light = decodeWorldLight(files.light);
    if (light.count !== mesh.samples.count) return null;
    return { mesh, light, fetchMs: files.fetchMs, decodeMs: Math.round(performance.now() - started) };
  } catch {
    return null;
  }
}

/**
 * Fetch and decode in one (Node, tests): the browser's buildMap starts the downloads itself and asks
 * for this chunk beside them (world/index.js worldAssetLoader).
 * @param {{id: string}} mapDef @param {number} rays
 * @param {{manifest?: any, fetchBytes?: (url: string) => Promise<Uint8Array>, wanted?: () => boolean}} [deps]
 */
export async function loadWorldAsset(mapDef, rays, deps = {}) {
  return decodeWorldAsset(await fetchWorldAsset(mapDef, rays, deps), deps);
}

/**
 * buildMap's decision when its mesher is due (CONTRACT 9.7): wait at most `waitMs` more for the
 * files; late ones are dropped (`drop`: the loader then decodes nothing), missing ones and ones
 * whose keys differ from this build's leave the code path on.
 * @param {Promise<any>} load the loader's promise (null when nothing came)
 * @param {number} waitMs
 * @param {[any, any[], (id: string) => number, number, number, number]} build mapDef, trims, tileSize, rays, indoor, bounce
 * @param {() => void} drop
 * @returns {Promise<{asset: any, use: 'used'|'late'|'unavailable'|'stale'}>}
 */
export async function settleAsset(load, waitMs, build, drop) {
  let timer = 0;
  const arrived = await Promise.race([load, new Promise((resolve) => (timer = setTimeout(() => resolve('late'), waitMs)))]);
  clearTimeout(timer);
  if (arrived === 'late') {
    drop();
    return { asset: null, use: 'late' };
  }
  if (!arrived) return { asset: null, use: 'unavailable' };
  return assetMatches(arrived, ...build) ? { asset: arrived, use: 'used' } : { asset: null, use: 'stale' };
}
