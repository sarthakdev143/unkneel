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
/** The share of the sun a map's bake bounces off sunlit surfaces (createBaker's sunBounce). */
export const sunBounce = (mapDef) => Number(mapDef.lighting && mapDef.lighting.sunBounce) || 0;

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
 * Both of a map's files for `rays`, gunzipped: the requests go out in the calling task, or nothing
 * (resolves null, never rejects) when there are none to fetch or one fails.
 * @param {{id: string}} mapDef @param {number} rays
 * @param {{manifest?: any, fetchBytes?: (url: string) => Promise<Uint8Array>}} [deps]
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
  try {
    return Promise.all([fetchBytes(entry.mesh), fetchBytes(lightUrl)]).then(
      ([mesh, light]) => ({ mesh, light, fetchMs: Math.round(performance.now() - started) }),
      () => null,
    );
  } catch {
    return Promise.resolve(null);
  }
}
