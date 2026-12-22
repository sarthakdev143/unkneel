// The build-time world assets (CONTRACT 9.7, client/src/world/worldAsset.js): every map's static
// mesh and its light bake for each preset's ray count, made in Node by the very modules buildMap
// runs (meshWorld, createBaker, bakeSamples) with the tile sizes the material library gives the
// browser (the surface files' own meta). vite.config.js emits them as hashed files under assets/
// and names them in index.html; nothing here runs in the browser.
//
// The work is ~30 s of CPU for all maps, so the results are kept in a cache directory, keyed by a
// hash of every source file the result can depend on (the import graph of the modules used, found
// by reading their import statements) and of three's version. A change to any of them makes new
// assets; a stale cache cannot be served.
//
//   node tools/worldAssets.mjs [--no-cache]     builds them and prints the sizes
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => pathToFileURL(join(ROOT, p)).href;

/** Entry modules of the asset's computation; their relative imports are followed. */
const ENTRIES = [
  'tools/worldAssets.mjs',
  'client/src/world/worldAsset.js',
  'client/src/world/assetCodec.js',
  'client/src/world/lightBake.js',
  'client/src/world/worldTrim.js',
  'client/src/world/util.js',
  'client/src/materials/library.js',
  'client/src/render/quality.js',
  'shared/maps/index.js',
  'shared/sim/world.js',
];

/** Every file in the relative-import closure of `entries`, plus the map and surface files (loaded by variable path). */
export function sourceFiles(root = ROOT) {
  const seen = new Set();
  const stack = ENTRIES.map((e) => join(root, e));
  for (const dir of ['shared/maps', 'client/src/materials/surfaces']) {
    for (const f of readdirSync(join(root, dir))) if (f.endsWith('.js')) stack.push(join(root, dir, f));
  }
  const IMPORT = /(?:import|export)\s*(?:[^'"();]*?\bfrom\s*)?['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(IMPORT)) stack.push(resolve(dirname(file), m[1] || m[2]));
  }
  return [...seen].sort();
}

/** three's version, from the package Node resolves from here (its exports hide package.json). */
function threeVersion() {
  let dir = dirname(createRequire(import.meta.url).resolve('three'));
  while (!existsSync(join(dir, 'package.json')) && dirname(dir) !== dir) dir = dirname(dir);
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
}

/** The cache key: the sources' bytes, three's version and the ray counts. */
export function sourceHash(rays, root = ROOT) {
  const h = createHash('sha256');
  for (const f of sourceFiles(root)) h.update(relative(root, f).replaceAll('\\', '/')).update('\0').update(readFileSync(f)).update('\0');
  // three as Node resolves it from here: a worktree's node_modules may be a junction, or further up.
  h.update(threeVersion());
  h.update(JSON.stringify(rays));
  return h.digest('hex').slice(0, 24);
}

/** The ray counts of the quality presets (QualityParams.aoBakeSamples), ascending. */
export async function presetRays() {
  const { QUALITY } = await import(rel('client/src/render/quality.js'));
  return [...new Set(Object.values(QUALITY).map((q) => q.aoBakeSamples))].sort((a, b) => a - b);
}

/** Tile sizes as the browser's material library has them (each surface file's meta over the defaults). */
export async function libraryTileSize() {
  const { createSurfaceStore } = await import(rel('client/src/materials/library.js'));
  const { createFieldPool } = await import(rel('client/src/materials/texkit/index.js'));
  const dir = join(ROOT, 'client/src/materials/surfaces');
  const loaders = {};
  for (const f of readdirSync(dir)) if (f.endsWith('.js') && f !== 'README-FORMAT.js') loaders[`./surfaces/${f}`] = () => import(pathToFileURL(join(dir, f)).href);
  const errors = [];
  const store = createSurfaceStore({ textureSize: () => 512, anisotropy: () => 1, pool: createFieldPool(), report: (source, err) => errors.push(`${source}: ${err}`), loaders });
  await store.loadDefs();
  if (errors.length) throw new Error(`surface files failed to load: ${errors.join('; ')}`);
  // materialAccess.tileSize: the library's tile, or 2 when it has none.
  return (id) => {
    const t = store.meta(id).tile;
    return t > 0 ? t : 2;
  };
}

/**
 * Whether a build bakes the world assets. UNKNEEL_WORLD_ASSETS=0 skips them (a dev build for
 * speed), but a CI build must never ship without them: the client would fall back to building
 * every world by code, silently, with no baked assets in the build.
 * @param {Record<string, string|undefined>} [env]
 * @returns {boolean}
 */
export function worldAssetsEnabled(env = process.env) {
  if (env.UNKNEEL_WORLD_ASSETS !== '0') return true;
  if (env.CI) throw new Error('world-assets: UNKNEEL_WORLD_ASSETS=0 is not allowed in CI (the build would ship no baked world assets); unset it');
  return false;
}

/**
 * Build (or take from the cache) the assets of every available map.
 * @param {{cacheDir?: string|null, log?: (line: string) => void, maps?: string[], rays?: number[]}} [opts] rays: the
 *   ray counts to bake (every preset's by default)
 * @returns {Promise<Array<{id: string, mesh: Buffer, light: Record<number, Buffer>, samples: number}>>} gzipped files
 */
export async function buildWorldAssets(opts = {}) {
  const log = opts.log || (() => {});
  const rays = opts.rays || (await presetRays());
  const hash = sourceHash(rays);
  const cacheDir = opts.cacheDir === undefined ? join(ROOT, 'node_modules/.cache/unkneel-world', hash) : opts.cacheDir ? join(opts.cacheDir, hash) : null;
  const { initMaps, loadMap, availableMapIds, isMapAvailable, getMapError, MAP_IDS } = await import(rel('shared/maps/index.js'));
  await initMaps({ build: true });
  // initMaps only marks a broken map unavailable; a build that ships assets must fail instead, or
  // vite build stays green while that map ships none. A full build ships every catalogue map
  // (availableMapIds includes dev-only testrange and graveyard), so guard exactly those ids; an
  // explicit list guards exactly the ids it asked for.
  const wanted = opts.maps ?? MAP_IDS;
  const broken = wanted.filter((id) => !isMapAvailable(id)).map((id) => `${id}: ${getMapError(id) || 'not available'}`);
  if (broken.length) throw new Error(`world assets: maps failed to build: ${broken.join('; ')}`);
  const ids = opts.maps || availableMapIds();
  const indexFile = cacheDir && join(cacheDir, 'index.json');
  if (indexFile && existsSync(indexFile)) {
    const index = JSON.parse(readFileSync(indexFile, 'utf8'));
    if (ids.every((id) => index[id])) {
      log(`world assets: from the cache (${hash})`);
      return ids.map((id) => ({
        id,
        samples: index[id].samples,
        mesh: readFileSync(join(cacheDir, `${id}.mesh.gz`)),
        light: Object.fromEntries(rays.map((r) => [r, readFileSync(join(cacheDir, `${id}.light-${r}.gz`))])),
      }));
    }
  }
  const { createWorld } = await import(rel('shared/sim/world.js'));
  const { buildTrimSolids } = await import(rel('client/src/world/worldTrim.js'));
  const { createBaker, createSkyField, bakeSamples } = await import(rel('client/src/world/lightBake.js'));
  const { createSlicer } = await import(rel('client/src/world/util.js'));
  const W = await import(rel('client/src/world/worldAsset.js'));
  const C = await import(rel('client/src/world/assetCodec.js'));
  const tileSize = await libraryTileSize();
  const gz = (bytes) => gzipSync(bytes, { level: 9 });
  const out = [];
  for (const id of ids) {
    const t0 = performance.now();
    const mapDef = await loadMap(id);
    const world = createWorld(mapDef);
    const trims = buildTrimSolids(mapDef);
    // No time slicing in Node: one slice for the whole build (the yields still happen, and cost nothing).
    const slicer = createSlicer(() => false, 1e12);
    const mesh = await W.meshWorld(mapDef, trims, tileSize, slicer);
    const key = C.meshKey(mapDef, W.worldSurfaces(mapDef, trims), tileSize);
    const entry = { id, samples: mesh.samples.count, mesh: gz(C.encodeWorldMesh(mesh, key)), light: {} };
    const indoor = W.indoorAmbient(mapDef);
    for (const r of rays) {
      // A sky field of its own per bake, as a browser session has one per collision world.
      const baker = createBaker(world, createSkyField(world), r, indoor);
      const bake = await bakeSamples({ baker, samples: mesh.samples, mapHash: mapDef.hash, slicer });
      entry.light[r] = gz(C.encodeWorldLight(bake.values, mesh.samples.count, r, C.lightKey(key, r, indoor)));
    }
    log(`world assets: ${id} in ${Math.round(performance.now() - t0)} ms (mesh ${entry.mesh.length} B, light ${rays.map((r) => entry.light[r].length).join('/')} B)`);
    out.push(entry);
  }
  if (cacheDir) {
    mkdirSync(cacheDir, { recursive: true });
    const index = {};
    for (const e of out) {
      writeFileSync(join(cacheDir, `${e.id}.mesh.gz`), e.mesh);
      for (const r of rays) writeFileSync(join(cacheDir, `${e.id}.light-${r}.gz`), e.light[r]);
      index[e.id] = { samples: e.samples };
    }
    writeFileSync(indexFile, JSON.stringify(index));
  }
  return out;
}

/**
 * Content-hashed file names under assets/, the way Vite names its own. `.gzbin`: gzip already, so
 * neither precompress nor the static server's on-the-fly compression touches them.
 */
export function assetFileName(id, kind, bytes) {
  return `assets/world-${id}-${kind}-${createHash('sha256').update(bytes).digest('hex').slice(0, 10)}.gzbin`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const assets = await buildWorldAssets({ cacheDir: process.argv.includes('--no-cache') ? null : undefined, log: console.log });
  for (const a of assets) console.log(`${a.id}: mesh ${(a.mesh.length / 1024).toFixed(0)} KB, light ${Object.entries(a.light).map(([r, b]) => `${r}: ${(b.length / 1024).toFixed(0)} KB`).join(', ')}`);
}
