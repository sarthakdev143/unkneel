import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { musicManifest } from './tools/music.mjs';
import { fillTokens } from './shared/siteTokens.js';
import { writePrecompressed } from './server/precompress.js';
import { brandSlots } from './tools/brandSlots.mjs';
import { GAME_NAME } from './shared/constants.js';
import { LICENSES, licencePage } from './client/src/ui/shell/licenses.js';
import { buildWorldAssets, assetFileName, worldAssetsEnabled } from './tools/worldAssets.mjs';
import { WORLD_ASSET_FORMAT, WORLD_ASSET_META } from './client/src/world/worldAsset.js';
import { assetPreloadScript } from './client/src/world/assetPreload.js';
import { QUALITY } from './client/src/render/quality.js';
import { bootPreloadHrefs } from './tools/bootPreloads.mjs';
import { validateMap } from './shared/maps/validate.js';

const SERVER_PORT = Number(process.env.PORT || 3000);

// index.html names its own origin and the game with placeholders that the game server fills in
// per request (fillTokens, shared/siteTokens.js) and the build keeps as they are. The dev server
// fills the same tokens itself, with the origin left empty (root-relative links); the manifest
// in client/public gets the same treatment, since Vite serves public files untouched.
const siteTokensInDev = {
  name: 'site-tokens-dev',
  apply: 'serve',
  transformIndexHtml: { order: 'pre', handler: (html) => fillTokens(html, '') },
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url !== '/site.webmanifest') return next();
      readFile(resolve(import.meta.dirname, 'client/public/site.webmanifest'), 'utf8').then(
        (text) => {
          res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(fillTokens(text, ''));
        },
        next,
      );
      return undefined;
    });
  },
};

/**
 * One chunk per folder boot always loads, so the many small dynamic imports
 * are not extra round trips. Dependencies stay out of the chunk
 * (includeDependenciesRecursively: false): pulling three and shared/ in made
 * one chunk import the other.
 * @param {string} part forward-slash path fragment
 * @param {...string} skips fragments that must not match (dev-only files, lazy parts)
 */
function inFolder(part, ...skips) {
  return (id) => {
    const n = id.replaceAll('\\', '/');
    return n.includes(part) && !skips.some((skip) => n.includes(skip));
  };
}

/**
 * The map files (shared/maps/<id>.js, CONTRACT 5.6): each a lazy chunk of its own, which the
 * registry's glob import()s when a match on that map loads. In the `shared` group they shipped in
 * the boot chunk (33 KB gzip for four maps, maps spike 2026-11-29). The map machinery beside them
 * (builder, registry, reach, plan) stays shared.
 */
const MAP_MACHINERY = new Set(['builder', 'index', 'plan', 'reach', 'shapes', 'validate']);
function isMapFile(id) {
  const m = /[\\/]shared[\\/]maps[\\/]([\w-]+)\.js$/.exec(id);
  return !!m && !MAP_MACHINERY.has(m[1]);
}

/**
 * Equipment models get a chunk of their own; the guns stay grouped. A constant group name
 * merges every captured module into one chunk (Rolldown `entriesAware: false` default), while
 * each name a dynamic `name()` returns is a separate group, so this function is pure in
 * moduleId (capture runs `test` for every candidate before any `name()` call). Only the six
 * equipment models (frag, flash, smoke, knife, shell_12g, speedloader_44) name their own chunk:
 * their load timing differs (grenade/knife viewmodels), whereas weaponModels init load()s every
 * gun at boot and bootPreloads legitimately preloads the group. CRITIQUE 17.11's static chain
 * (flash/smoke importing frag's fuze) stays fixed by the fuze leaf regardless of chunking.
 * Portal file cap (tests/build-size.test.js PORTAL_MAX_FILES=1500): the last measured temp
 * build was 1,492 files (DS299, 2026-12-24); this split makes 1 grouped chunk into the group
 * plus 6 equipment chunks (+6 files) = 1,498, headroom 2. Splitting the guns too would break it.
 */
const WEAPON_EQUIPMENT = new Set(['frag', 'flash', 'smoke', 'knife', 'shell_12g', 'speedloader_44']);
function weaponModelChunkName(id) {
  const n = id.replaceAll('\\', '/').split(/[?#]/)[0];
  const rest = /client\/src\/models\/weapons\/(.+)$/.exec(n)?.[1];
  if (!rest) return null;
  const m = /^([\w-]+)\.js$/.exec(rest);
  return m && WEAPON_EQUIPMENT.has(m[1]) ? m[1] : 'weapon-models';
}

/**
 * modulepreload the large chunks boot imports (the entry's own import()s: app.js), and the large chunks
 * those import (three, with render), plus the world assets' codec (CONTRACT 9.7). A chunk only a
 * subsystem imports later (Training's offline authority, game/offline.js) is left to load when it is
 * wanted. The policy itself is tools/bootPreloads.mjs, so it is testable without a build.
 */
function bootPreloads() {
  return {
    name: 'boot-preloads',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return undefined;
        const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');
        /** @type {import('vite').HtmlTagDescriptor[]} */
        return bootPreloadHrefs(chunks, html).map((href) => ({
          tag: 'link', injectTo: 'head', attrs: { rel: 'modulepreload', crossorigin: true, href },
        }));
      },
    },
  };
}

/**
 * The licences of what the game bundles (client/src/ui/shell/licenses.js): each text copied from
 * beside its source to licenses/<file>, and licenses/index.html linking them (Settings, About). The
 * dev server serves the same files. A build fails if any linked licence is missing from disk.
 */
export function licencePages(root = import.meta.dirname) {
  const pages = () => {
    /** @type {Map<string, {type: string, body: () => string}>} */
    const out = new Map([['index.html', { type: 'text/html; charset=utf-8', body: () => licencePage(GAME_NAME) }]]);
    // A text already in client/public/licenses/ is served and copied by Vite itself (any other, the
    // recorded sounds' list in client/public/audio/ among them, is copied here under its own name).
    for (const l of LICENSES) if (!l.source.startsWith('client/public/licenses/')) out.set(l.file, { type: 'text/plain; charset=utf-8', body: () => readFileSync(resolve(root, l.source), 'utf8') });
    return out;
  };
  return {
    name: 'licence-pages',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/licenses\/([\w.-]+)$/.exec((req.url || '').split('?')[0]);
        const page = m && pages().get(m[1]);
        if (!page) return next();
        res.setHeader('Content-Type', page.type);
        res.end(page.body());
        return undefined;
      });
    },
    generateBundle() {
      // Every linked licence must exist on disk, the public-dir ones Vite copies itself included.
      const missing = LICENSES.filter((l) => !existsSync(resolve(root, l.source)));
      if (missing.length) throw new Error(`licence-pages: missing licence file(s): ${missing.map((l) => `${l.source} (${l.file})`).join(', ')}`);
      for (const [file, page] of pages()) this.emitFile({ type: 'asset', fileName: `licenses/${file}`, source: page.body() });
    },
  };
}

/**
 * Every map this build embeds (the catalogue in shared/maps/index.js, whose files the registry's
 * glob ships as lazy chunks) must build and pass validateMap, or the build fails naming it.
 * initMaps({build: true}) only marks a broken map unavailable, so without this a map that fails
 * validation vanishes from the shipped game behind a green build (CRITIQUE 25.16). Exported for
 * tests/world-assets-ci.test.js, which drives it with fixture registries.
 * @param {{MAP_IDS: string[], initMaps: (opts?: {build?: boolean}) => Promise<unknown>, isMapAvailable: (id: string) => boolean, getMapError: (id: string) => string, getMap: (id: string) => import('./shared/types.js').MapDef}} mapsModule the shared/maps/index.js module
 */
export async function assertShippedMapsValid(mapsModule) {
  await mapsModule.initMaps({ build: true });
  const broken = [];
  for (const id of mapsModule.MAP_IDS) {
    if (!mapsModule.isMapAvailable(id)) {
      broken.push(`${id}: ${mapsModule.getMapError(id) || 'not available'}`);
      continue;
    }
    try {
      const problems = validateMap(mapsModule.getMap(id));
      if (problems.length) broken.push(`${id}: invalid (${problems.join('; ')})`);
    } catch (err) {
      broken.push(`${id}: ${String((err && err.message) || err)}`);
    }
  }
  if (broken.length) throw new Error(`world-assets: shipped maps unavailable or invalid: ${broken.join('; ')}`);
}

/**
 * The world assets (tools/worldAssets.mjs, CONTRACT 9.7): each map's static mesh and light bake,
 * made at build time by the code buildMap runs, emitted as content-hashed files under assets/ and
 * named in index.html by a meta tag the world module reads. The dev server has no tag: there the
 * world is always built by code. UNKNEEL_WORLD_ASSETS=0 leaves them out of a build (a local
 * one: CI refuses it, worldAssetsEnabled).
 */
function worldAssets() {
  /** @type {{files: Array<{fileName: string, source: Uint8Array}>, manifest: any, defaultMap: string} | null} */
  let made = null;
  return {
    name: 'world-assets',
    apply: 'build',
    async buildStart() {
      made = null;
      // The shipped maps are validated before the assets switch below, so even a build without
      // baked assets (UNKNEEL_WORLD_ASSETS=0, a local build) fails rather than embedding a map
      // that vanishes at runtime. The maps module itself, from an absolute URL, so the config's
      // bundler cannot inline a copy whose map imports would not resolve (a build once preloaded
      // testrange: that copy found no map available).
      const mapsModule = await import(pathToFileURL(resolve(import.meta.dirname, 'shared/maps/index.js')).href);
      await assertShippedMapsValid(mapsModule);
      if (!worldAssetsEnabled()) return;
      const assets = await buildWorldAssets({ log: (line) => this.info(line) });
      const files = [];
      const maps = {};
      for (const a of assets) {
        const mesh = assetFileName(a.id, 'mesh', a.mesh);
        files.push({ fileName: mesh, source: a.mesh });
        const light = {};
        for (const [rays, bytes] of Object.entries(a.light)) {
          const name = assetFileName(a.id, `light${rays}`, bytes);
          files.push({ fileName: name, source: bytes });
          light[rays] = `/${name}`;
        }
        maps[a.id] = { mesh: `/${mesh}`, light };
      }
      // The default map as the client's boot finds it (initMaps, then the first selectable map).
      made = { files, manifest: { format: WORLD_ASSET_FORMAT, maps }, defaultMap: mapsModule.defaultMapId() };
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!made) return html;
        const content = JSON.stringify(made.manifest).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
        // And, after it, the first world's files asked for as the page starts (coldstart: world/assetPreload.js).
        const rays = Object.fromEntries(Object.entries(QUALITY).map(([name, q]) => [name, q.aoBakeSamples]));
        return html.replace('</head>', `  <meta name="${WORLD_ASSET_META}" content="${content}">
  <script>${assetPreloadScript(WORLD_ASSET_META, made.defaultMap, rays)}</script>
  </head>`);
      },
    },
    generateBundle() {
      for (const f of made?.files || []) this.emitFile({ type: 'asset', fileName: f.fileName, source: f.source });
    },
  };
}

function precompressDist() {
  // The directory Vite actually wrote. `vite build --outDir` (the size test's temp build) must
  // compress that directory; a hard-coded dist/ would compress a different tree, or a stale one.
  let outDir = resolve(import.meta.dirname, 'dist');
  return {
    name: 'precompress-dist',
    apply: 'build',
    configResolved(config) {
      // outDir stays relative to the Vite root (`client/`). Resolve it here; a bare
      // `../dist` would be read from the process cwd and miss the build.
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      // The size test measures the JS and CSS Vite emitted. Brotli-11 of the whole tree does not
      // change those bytes, and it blows the CPU budgets of the other tests when it runs beside them.
      // UNKNEEL_SKIP_PRECOMPRESS=1 (or the pre-rename BREACHLINE_SKIP_PRECOMPRESS=1) skips it.
      if ((process.env.UNKNEEL_SKIP_PRECOMPRESS ?? process.env.BREACHLINE_SKIP_PRECOMPRESS) === '1') return;
      const n = await writePrecompressed(outDir);
      console.log(`[precompress] ${n} files`);
    },
  };
}

// Client lives in ./client, shared simulation code in ./shared (imported by
// both the browser bundle and the Node server), production bundle in ./dist.
export default defineConfig({
  root: 'client',
  publicDir: 'public',
  // drop-in music: client/public/music/<slot>.<ext> -> music/manifest.json
  plugins: [musicManifest(), brandSlots(), licencePages(), siteTokensInDev, bootPreloads(), worldAssets(), precompressDist()],
  // One dependency cache per dev-server port: several dev servers run side by
  // side on this machine, and a shared cache is rewritten under a running
  // server whenever another one discovers a new three/addons import.
  cacheDir: resolve(import.meta.dirname, `node_modules/.vite-${process.env.VITE_PORT || 'dev'}`),
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022',
    // Measured 2026-12-21: the largest chunk is three (657,759 B raw; world next at 317,694 B). Just
    // above it so real growth warns: the old 2500 let three triple before Vite flagged anything.
    chunkSizeWarningLimit: 700,
    // Kit packs and photo surfaces (CONTRACT 9.5, 9.7) are always files, never data: URIs: a tiny ORM
    // map inlined would land in the boot materials chunk and the texture worker.
    assetsInlineLimit: (file) => (/[\\/]client[\\/]src[\\/](world[\\/]kits|materials[\\/]photo)[\\/]/.test(file) ? false : undefined),
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, 'client/index.html') },
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]/, priority: 30, includeDependenciesRecursively: false },
            { name: 'shared', test: (id) => /[\\/]shared[\\/]/.test(id) && !isMapFile(id), priority: 20, includeDependenciesRecursively: false },
            { name: 'materials', test: inFolder('/client/src/materials/', '/client/src/materials/dev/', '/client/src/materials/genClient.js'), priority: 10, includeDependenciesRecursively: false },
            { name: weaponModelChunkName, test: inFolder('/client/src/models/weapons/'), priority: 10, includeDependenciesRecursively: false },
            // The world assets' container is loaded with the files, and the mesher (with its sample table) only
            // when the build-time assets cannot be used (CONTRACT 9.7): neither is in the boot chunk.
            // Kit packs (kits/pack.js, its codec, one file list per kit): lazy chunks a build with kit props asks for.
            { name: 'world', test: inFolder('/client/src/world/', '/client/src/world/dev/', '/client/src/world/assetCodec.js', '/client/src/world/staticWorld.js', '/client/src/world/sampleTable.js', '/client/src/world/kits/'), priority: 10, includeDependenciesRecursively: false },
          ],
        },
      },
    },
  },
  server: {
    // Loopback only: tools/dev.mjs and every harness open the dev server at localhost, and a
    // LAN-bound Vite would serve the repo root (fs.allow below) to the whole network.
    host: '127.0.0.1',
    port: Number(process.env.VITE_PORT || 5173),
    // A taken port is an error, never a quiet move to the next one: the proxies below still name
    // the game server on its configured port, so a moved dev server would talk to the wrong backend.
    strictPort: true,
    // fs.allow stays repo-wide (shared/ and the config's own imports live outside client/), so
    // deny must name the server's secrets itself: Vite's defaults (kept, first six) do not cover
    // data/ (the account DB, session-secret). A user deny list replaces Vite's, hence both sets.
    fs: {
      allow: [resolve(import.meta.dirname)],
      deny: [
        '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
        '**/data/**', '**/session-secret', '**/*.db', '**/*.db-*', '**/backups/**', '**/db-backups/**',
      ],
    },
    proxy: {
      '/ws': { target: `ws://localhost:${SERVER_PORT}`, ws: true },
      '/api': { target: `http://localhost:${SERVER_PORT}` },
      // Referral links (/r/CODE) set their cookie on the game server.
      '/r/': { target: `http://localhost:${SERVER_PORT}` },
    },
  },
});
