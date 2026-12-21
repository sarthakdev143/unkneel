// Map registry.
//
// HOW MAPS SLOT IN: every map lives in shared/maps/<id>.js and exports
//     export function build() { ...; return builder.finish(); }   // -> MapDef
// The catalogue below lists the ids the game knows about. Map files are loaded
// lazily inside try/catch, so a file that does not exist yet (or fails to
// build) simply leaves that map "unavailable" - nobody has to touch this index
// when drydock.js / sandhaven.js land.
// Two loaders, same result: under Vite a glob over the catalogue files (one
// lazy chunk per map that EXISTS, so a map that is not written yet costs no
// request and no 404 in the dev server); under Node and esbuild a variable
// dynamic import.

/** @typedef {import('../types.js').MapDef} MapDef */
/** @typedef {import('../types.js').MapMeta} MapMeta */

/** Static facts about every map the game can offer, in lobby order. */
const CATALOGUE = [
  { id: 'drydock', name: 'Drydock', blurb: 'Container port at golden hour. A long quay sight line, an open crossing between the stacks and a warehouse interior.', devOnly: false },
  { id: 'sandhaven', name: 'Sandhaven', blurb: 'Sun-bleached desert town. An open market square, narrow alleys, rooftops and a walled courtyard.', devOnly: false },
  { id: 'railyard', name: 'Railyard', blurb: 'Freight yard at dusk. Wagon sight lines, a two-floor switch tower and an engine house of pits and catwalks.', devOnly: false },
  { id: 'cordon', name: 'Cordon', blurb: 'Quarantined city block on a cold morning. A shuttered alley with a fire escape, a checkpoint street and a walled car park.', devOnly: false },
  { id: 'bluestone', name: 'Bluestone', blurb: 'Working granite quarry under a grey highland sky. A rim road, a pit of cut-block stacks round the crusher, and benches that shoot down into it.', devOnly: false },
  { id: 'foundry', name: 'Foundry', blurb: 'Night-shift steel foundry. A rail siding under a container gantry, a casting hall over a molten pour pit, and a cooling yard that flanks the lot.', devOnly: false },
  { id: 'beacon', name: 'Beacon Point', blurb: 'A decommissioned coastal lighthouse at blue hour. A cliff-top tower, the keeper\'s house, a boathouse on the slipway and the rocks below.', devOnly: false },
  { id: 'graveyard', name: 'Graveyard', blurb: 'Sealed cemetery at night. Waves scale to the party; solo is the hardest way through it.', devOnly: false },
  { id: 'testrange', name: 'Proving Ground', blurb: 'Compact training yard with a two-storey office, cover lanes and a vehicle ramp.', devOnly: true },
];

export const MAP_IDS = Object.freeze(CATALOGUE.map((m) => m.id));

/** @type {Map<string, {meta: any, build: (() => MapDef)|null, def: MapDef|null, error: string, loading: Promise<void>|null}>} */
const entries = new Map(CATALOGUE.map((m) => [m.id, { meta: m, build: null, def: null, error: '', loading: null }]));
let initPromise = null;

/**
 * Vite only: lazy loaders keyed by './<id>.js' for the map files that exist.
 * The list is literal because the bundler reads it at build time; it MUST name
 * every id of CATALOGUE (tests/shared-builder.test.js checks that). Outside
 * Vite `import.meta.glob` does not exist, the call throws, and importMap falls
 * back to the variable import.
 * @type {Record<string, () => Promise<any>>|null}
 */
let viteLoaders = null;
try {
  // @ts-ignore -- Vite's import.meta.glob (not in plain ESM types); the literal list is read at build time
  viteLoaders = import.meta.glob(['./drydock.js', './sandhaven.js', './railyard.js', './cordon.js', './bluestone.js', './foundry.js', './beacon.js', './graveyard.js', './testrange.js']);
} catch {
  viteLoaders = null;
}

async function importModule(id) {
  if (viteLoaders) {
    const load = viteLoaders[`./${id}.js`];
    if (!load) throw new Error(`shared/maps/${id}.js is not present`);
    return load();
  }
  return import(/* @vite-ignore */ `./${id}.js`);
}

/** Import one map module once; concurrent callers share the same attempt. */
function importMap(entry) {
  if (!entry.loading) {
    entry.loading = importModule(entry.meta.id).then(
      (mod) => {
        if (typeof mod.build !== 'function') throw new Error('module has no build() export');
        entry.build = mod.build;
      },
    ).catch((err) => {
      entry.build = null;
      entry.error = String((err && err.message) || err);
    });
  }
  return entry.loading;
}

function buildEntry(entry) {
  if (entry.def) return entry.def;
  if (!entry.build) throw new Error(`Map "${entry.meta.id}" is not available${entry.error ? `: ${entry.error}` : ''}`);
  try {
    const def = entry.build();
    if (!def || def.id !== entry.meta.id) throw new Error(`build() returned a map with id "${def && def.id}"`);
    entry.def = def;
    return def;
  } catch (err) {
    entry.build = null;
    entry.error = String((err && err.message) || err);
    throw err;
  }
}

function toMeta(entry) {
  return { id: entry.meta.id, name: entry.meta.name, blurb: entry.meta.blurb, devOnly: entry.meta.devOnly, available: !!entry.build };
}

/**
 * Import every catalogued map module (missing files are tolerated). Idempotent.
 * @param {{build?: boolean}} [opts] build: true also builds + validates each map now,
 *   so `available` means "really playable" (the server does this at boot).
 * @returns {Promise<MapMeta[]>} all maps including dev-only ones
 */
export async function initMaps(opts = {}) {
  if (!initPromise) initPromise = Promise.all([...entries.values()].map(importMap));
  await initPromise;
  if (opts.build) {
    for (const entry of entries.values()) {
      if (!entry.build) continue;
      try {
        buildEntry(entry);
      } catch {
        // buildEntry already recorded the error and marked the map unavailable.
      }
    }
  }
  return listMaps({ includeDev: true });
}

/**
 * @param {{includeDev?: boolean}} [opts]
 * @returns {MapMeta[]} catalogue order; `available` is only meaningful after initMaps()
 */
export function listMaps(opts = {}) {
  const out = [];
  for (const entry of entries.values()) {
    if (entry.meta.devOnly && !opts.includeDev) continue;
    out.push(toMeta(entry));
  }
  return out;
}

/**
 * Maps a host may pick: the available non-dev maps, or - only when there are
 * none yet - the available dev maps, so the game is playable from day one.
 * @returns {MapMeta[]}
 */
export function selectableMaps(mode = 'tdm') {
  const all = listMaps({ includeDev: true }).filter((m) => m.available);
  if (mode === 'zombies') return all.filter((m) => m.id === 'graveyard');
  const real = all.filter((m) => !m.devOnly && m.id !== 'graveyard');
  return real.length > 0 ? real : all.filter((m) => m.id !== 'graveyard');
}

/**
 * Every map id a room may run: all maps that imported (and, after
 * initMaps({build: true}), built) without error, dev maps INCLUDED. The server
 * validates RoomSettings.mapId against this list, so `?autoplay=1&map=testrange`
 * keeps working after the real maps land; only the lobby picker is limited to
 * selectableMaps().
 * @returns {string[]}
 */
export function availableMapIds() {
  return listMaps({ includeDev: true }).filter((m) => m.available).map((m) => m.id);
}

/** @returns {string} id of the first selectable map ('testrange' if nothing is available) */
export function defaultMapId() {
  const list = selectableMaps();
  return list.length > 0 ? list[0].id : 'testrange';
}

/** @param {string} id */
export function isMapId(id) {
  return entries.has(id);
}
/** @param {string} id @returns {boolean} valid after initMaps() */
export function isMapAvailable(id) {
  const e = entries.get(id);
  return !!e && !!e.build;
}
/** @param {string} id @returns {MapMeta|null} */
export function getMapMeta(id) {
  const e = entries.get(id);
  return e ? toMeta(e) : null;
}
/** @param {string} id @returns {string} why a map is unavailable ('' if it is fine / untried) */
export function getMapError(id) {
  const e = entries.get(id);
  return e ? e.error : 'unknown map id';
}

/**
 * Import (if needed), build (once) and return a map.
 * @param {string} id
 * @returns {Promise<MapDef>} rejects for unknown, missing or invalid maps
 */
export async function loadMap(id) {
  const entry = entries.get(id);
  if (!entry) throw new Error(`Unknown map id "${id}"`);
  await importMap(entry);
  return buildEntry(entry);
}

/**
 * Synchronous access to a map that was already imported by initMaps() or loadMap().
 * @param {string} id @returns {MapDef} throws if unknown or unavailable
 */
export function getMap(id) {
  const entry = entries.get(id);
  if (!entry) throw new Error(`Unknown map id "${id}"`);
  return buildEntry(entry);
}

/**
 * Register an in-memory map (tests and dev tools only).
 * @param {{id: string, name: string, blurb?: string, devOnly?: boolean}} meta
 * @param {() => MapDef} build
 */
export function registerMap(meta, build) {
  entries.set(meta.id, {
    meta: { id: meta.id, name: meta.name, blurb: meta.blurb || '', devOnly: meta.devOnly !== false },
    build,
    def: null,
    error: '',
    loading: Promise.resolve(),
  });
}
