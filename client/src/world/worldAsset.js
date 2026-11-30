// The static world as a build-time asset (CONTRACT 9.7, "World assets"). The mesher and the light
// bake are deterministic functions of the MapDef, the surfaces' tile sizes and the ray count, so
// the build runs them once (tools/worldAssets.mjs, from the Vite build) and ships the result: per
// map one mesh file (every batch's vertex and index buffers and its bake-sample indices) and one
// light file per ray count of the presets (two floats per bake sample). buildMap fetches the pair
// for its map and preset at the start and, when both arrive in time and carry the keys it computes
// itself, skips the mesher and the bake; anything else (no manifest: the dev server, Node; a key
// that differs; a failed fetch; `?worldbake=0`) is the code path, which stays the reference.
//
// The files are this module's container, gzipped by the build (DecompressionStream undoes it): a
// CDN serves an unknown binary type uncompressed. Inside, lossless filters make the floats and
// indices compress: interleaved floats are split into planes and their bytes shuffled, integer
// streams are delta + zigzag coded. Decoding gives back the very bits the mesher wrote
// (tests/environment-worldasset.test.js builds both ways and compares).
//
// The keys, the container (encoding, decoding) and the decoding are assetCodec.js, a chunk of its own
// the environment asks for at init: boot carries only the mesher's glue and the downloads below,
// which start without that chunk (firstmin-2: a slow codec chunk once held the request 2.7 s).

import { meshRamps, meshRounds } from './worldTrim.js';

/** Bumped when the container or the filters change. */
export const WORLD_ASSET_FORMAT = 1;
/** The meta tag the build writes into index.html: the manifest of the world assets. */
export const WORLD_ASSET_META = 'unkneel-world';
/** How long buildMap waits for files still downloading when it reaches the mesher, before it meshes itself. */
export const ASSET_WAIT_MS = 1500;

// ---------------------------------------------------------------- mesher ---

/** A mesher chunk that could not be fetched is asked for once more after this long. */
export const MESHER_RETRY_MS = 400;

/**
 * The mesher chunk (staticWorld.js: with the build-time assets a browser never needs it), asked for
 * once more after a failure. Rejects with code WORLD_UNAVAILABLE when both fail: nothing can draw
 * the world then, and the app shows the load failure instead of a match without one (7.4).
 * @param {() => Promise<any>} [importMesher] @param {number} [retryMs]
 */
export function loadMesher(importMesher = () => import('./staticWorld.js'), retryMs = MESHER_RETRY_MS) {
  return importMesher()
    .catch(() => new Promise((resolve) => setTimeout(resolve, retryMs)).then(importMesher))
    .catch((err) => {
      throw Object.assign(new Error(`the mesher could not load: ${(err && err.message) || err}`), { code: 'WORLD_UNAVAILABLE' });
    });
}

/**
 * The static world's mesh: the mesher, then the ramps and rounds into its batches. buildMap's code
 * path and the build's tool (tools/worldAssets.mjs) both call this, so the asset is made by the
 * very code it stands in for.
 * @param {any} mapDef @param {any[]} trims buildTrimSolids(mapDef)
 * @param {(surfaceId: string) => number} tileSize
 * @param {ReturnType<import('./util.js').createSlicer>} slicer
 * @param {(fraction: number) => void} [onProgress]
 * @param {Promise<any>} [mesher] the mesher chunk, asked for already (loadMesher)
 */
export async function meshWorld(mapDef, trims, tileSize, slicer, onProgress, mesher) {
  slicer.suspend();
  const { meshStaticWorld, CELL } = await (mesher || loadMesher());
  slicer.resume();
  const mesh = await meshStaticWorld(mapDef, { extraSolids: trims, tileSize, slicer, onProgress });
  if (!mesh) return null;
  if (await slicer.pause()) return null;
  meshRamps(mapDef, mesh, tileSize, CELL + 0.25);
  meshRounds(mapDef, mesh, tileSize);
  return mesh;
}

/** The ambient a map's bake lifts closed ceilings toward (createBaker's indoorAmbient). */
export const indoorAmbient = (mapDef) => Number(mapDef.lighting && mapDef.lighting.interiorAmbient) || 0;

// ------------------------------------------------------------------ keys ---

/** Every surface the mesher can put in a batch: solids (with the trim solids), ramps and rounds. */
export function worldSurfaces(mapDef, trims) {
  const set = new Set();
  for (const s of mapDef.solids) set.add(s.surface);
  for (const s of trims || []) set.add(s.surface);
  for (const r of mapDef.ramps || []) set.add(r.surface);
  for (const r of mapDef.rounds || []) set.add(r.surface);
  return [...set].sort();
}


// ------------------------------------------------------------- downloads ---

/**
 * The manifest the build put in index.html: {format, maps: {[id]: {mesh: url, light: {[rays]: url}}}},
 * or null (the dev server, Node, a page without it).
 */
export function readManifest(doc = /** @type {any} */ (globalThis).document) {
  try {
    const el = doc?.querySelector?.(`meta[name="${WORLD_ASSET_META}"]`);
    const m = el ? JSON.parse(el.getAttribute('content') || 'null') : null;
    return m && m.format === WORLD_ASSET_FORMAT && m.maps ? m : null;
  } catch {
    return null;
  }
}

/** `?worldbake=0` forces the code path (a dev switch, and the reference of the screenshot check). */
export function assetsDisabled(search = /** @type {any} */ (globalThis).location?.search) {
  try {
    return new URLSearchParams(search || '').get('worldbake') === '0';
  } catch {
    return false;
  }
}

async function fetchGunzipped(url) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
  const stream = res.body.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * The download worker's whole program (a blob: worker, so it needs no chunk of its own and no request
 * before the downloads): fetch each absolute URL, gunzip it, hand the bytes back without a copy.
 */
const WORKER_SOURCE = `self.onmessage = async (e) => {
  const urls = e.data && e.data.urls;
  try {
    const out = await Promise.all(urls.map(async (url) => {
      const res = await fetch(url);
      if (!res.ok || !res.body) throw new Error(url + ': HTTP ' + res.status);
      return new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    }));
    self.postMessage({ out }, out.map((b) => b.buffer));
  } catch (err) {
    self.postMessage({ error: String((err && err.message) || err) });
  }
};`;

/**
 * Both files fetched and gunzipped in a worker of their own (coldstart, 2026-11-30). On the page a body streamed
 * through DecompressionStream needs dozens of the main thread's turns, and the world build's slices (and the
 * boot's long tasks) take most of them: a cached 0.8 MB pair took 3-4 s on the HD 4000 laptop, past
 * ASSET_WAIT_MS, so the mesher and the bake ran instead (about 8 s more). Rejects when there is no worker or
 * it fails; the caller then fetches on the page as before.
 * @param {string[]} urls page-relative or absolute
 * @param {{Worker?: any, makeUrl?: (source: string) => string, base?: string}} [deps]
 * @returns {Promise<Uint8Array[]>}
 */
export function fetchInWorker(urls, deps = {}) {
  return new Promise((resolve, reject) => {
    const W = deps.Worker || /** @type {any} */ (globalThis).Worker;
    const makeUrl = deps.makeUrl || ((source) => URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
    if (typeof W !== 'function') {
      reject(new Error('no Worker'));
      return;
    }
    let worker;
    let url = '';
    try {
      const base = deps.base || /** @type {any} */ (globalThis).location?.href;
      const absolute = urls.map((u) => new URL(u, base).href);
      url = makeUrl(WORKER_SOURCE);
      worker = new W(url);
      worker.postMessage({ urls: absolute });
    } catch (err) {
      reject(err);
      return;
    }
    const done = (fn, value) => {
      worker.onmessage = null;
      worker.onerror = null;
      try {
        worker.terminate();
      } catch {
        // gone already
      }
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      fn(value);
    };
    worker.onmessage = (e) => {
      const m = e.data || {};
      if (Array.isArray(m.out) && m.out.length === urls.length) done(resolve, m.out);
      else done(reject, new Error(m.error || 'the download worker answered nothing'));
    };
    worker.onerror = (e) => {
      e?.preventDefault?.();
      done(reject, new Error(e?.message || 'the download worker failed'));
    };
  });
}

/**
 * Both of a map's files for `rays`, gunzipped: the requests go out at once (in a download worker, else in the
 * calling task), or nothing (resolves null, never rejects) when there are none to fetch or one fails.
 * @param {{id: string}} mapDef @param {number} rays
 * @param {{manifest?: any, fetchBytes?: (url: string) => Promise<Uint8Array>, inWorker?: (urls: string[]) => Promise<Uint8Array[]>}} [deps]
 *   fetchBytes: one file on this thread (tests; the fallback); inWorker: both in a worker (tests: a stand-in)
 * @returns {Promise<{mesh: Uint8Array, light: Uint8Array, fetchMs: number}|null>}
 */
export function fetchWorldAsset(mapDef, rays, deps = {}) {
  const started = performance.now();
  if (deps.manifest === undefined && assetsDisabled()) return Promise.resolve(null);
  const manifest = deps.manifest !== undefined ? deps.manifest : readManifest();
  const entry = manifest?.maps?.[mapDef.id];
  const lightUrl = entry?.light?.[rays];
  const fetchBytes = deps.fetchBytes || (typeof DecompressionStream !== 'undefined' && typeof fetch !== 'undefined' ? fetchGunzipped : null);
  if (!entry?.mesh || !lightUrl || !fetchBytes) return Promise.resolve(null);
  // In a worker when the page has one (a test's fetchBytes alone means this thread); on this thread if that fails.
  const inWorker = deps.inWorker || (deps.fetchBytes ? null : fetchInWorker);
  const onPage = () => Promise.all([fetchBytes(entry.mesh), fetchBytes(lightUrl)]);
  try {
    const both = inWorker ? inWorker([entry.mesh, lightUrl]).catch(onPage) : onPage();
    return both.then(
      ([mesh, light]) => ({ mesh, light, fetchMs: Math.round(performance.now() - started) }),
      () => null,
    );
  } catch {
    return Promise.resolve(null);
  }
}
