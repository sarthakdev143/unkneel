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
// The container (encoding, decoding) and the loader are assetCodec.js, a chunk of its own that the
// first build loads: boot carries only the keys below.

import { BAKE_VERSION } from './lightBake.js';
import { meshStaticWorld, CELL } from './staticWorld.js';
import { meshRamps, meshRounds } from './worldTrim.js';

/** Bumped when the container or the filters change. */
export const WORLD_ASSET_FORMAT = 1;
/** The meta tag the build writes into index.html: the manifest of the world assets. */
export const WORLD_ASSET_META = 'unkneel-world';
/** How long buildMap waits for files still downloading when it reaches the mesher, before it meshes itself. */
export const ASSET_WAIT_MS = 1500;

// ---------------------------------------------------------------- mesher ---

/**
 * The static world's mesh: the mesher, then the ramps and rounds into its batches. buildMap's code
 * path and the build's tool (tools/worldAssets.mjs) both call this, so the asset is made by the
 * very code it stands in for.
 * @param {any} mapDef @param {any[]} trims buildTrimSolids(mapDef)
 * @param {(surfaceId: string) => number} tileSize
 * @param {ReturnType<import('./util.js').createSlicer>} slicer
 * @param {(fraction: number) => void} [onProgress]
 */
export async function meshWorld(mapDef, trims, tileSize, slicer, onProgress) {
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

/**
 * What the mesh depends on besides the code: the map's hash and the tile size of every surface it
 * uses (a surface file that failed to load falls back to the generic tile, and a different UV).
 * @param {{id: string, hash: number}} mapDef @param {string[]} surfaces @param {(id: string) => number} tileSize
 */
export function meshKey(mapDef, surfaces, tileSize) {
  return `m${WORLD_ASSET_FORMAT}:${mapDef.id}:${mapDef.hash >>> 0}:${surfaces.map((s) => `${s}=${tileSize(s)}`).join(',')}`;
}

/** The light additionally depends on the bake's version, the ray count and the map's indoor ambient. */
export function lightKey(mesh, rays, indoor) {
  return `${mesh}|l${BAKE_VERSION}:${rays}:${indoor}`;
}

