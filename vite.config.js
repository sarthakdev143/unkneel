import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { musicManifest } from './tools/music.mjs';
import { fillTokens } from './shared/siteTokens.js';
import { writePrecompressed } from './server/precompress.js';
import { brandSlots } from './tools/brandSlots.mjs';
import { GAME_NAME } from './shared/constants.js';
import { LICENSES, licencePage } from './client/src/ui/shell/licenses.js';
import { buildWorldAssets, assetFileName } from './tools/worldAssets.mjs';
import { WORLD_ASSET_FORMAT, WORLD_ASSET_META } from './client/src/world/worldAsset.js';
import { assetPreloadScript } from './client/src/world/assetPreload.js';
import { QUALITY } from './client/src/render/quality.js';

const SERVER_PORT = Number(process.env.PORT || 3000);

// Portal build (`npm run build:portal`, tools/portal-build.mjs sets UNKNEEL_PORTAL_BUILD=1): the
// bundle is uploaded to the portal's CDN and served from a path nobody here controls, so every
// asset URL must be relative, the site tokens are baked in (no game server fills them per
// request), and the game server is named by UNKNEEL_PORTAL_SERVER (a fixed https origin, e.g.
// the deployed workers.dev host — the meta endpoint.js reads). The normal build is untouched.
const PORTAL_BUILD = process.env.UNKNEEL_PORTAL_BUILD === '1';
const PORTAL_SERVER = process.env.UNKNEEL_PORTAL_SERVER || '';
const ASSET_PREFIX = PORTAL_BUILD ? './' : '/';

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
 * Portal build only: bake the site tokens into index.html and site.webmanifest (no game server
 * fills them per request on a portal CDN), relativise the origin-rooted social tags, and name
 * the game server when UNKNEEL_PORTAL_SERVER is set (endpoint.js reads that meta).
 */
function portalTokens() {
  let outDir = resolve(import.meta.dirname, 'dist');
  return {
    name: 'portal-tokens',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    buildStart() {
      if (!PORTAL_BUILD) return;
      if (!PORTAL_SERVER) this.warn('portal build without UNKNEEL_PORTAL_SERVER: the uploaded page will try its own host at /ws and fail to find the game');
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!PORTAL_BUILD) return html;
        let out = fillTokens(html, '');
        out = out
          .replaceAll('content="/og-image.jpg"', 'content="og-image.jpg"')
          .replaceAll('"image": "/og-image.jpg"', '"image": "og-image.jpg"')
          .replace('href="/"', 'href="./"')
          .replace('href="/favicon.svg"', 'href="./favicon.svg"')
          .replaceAll('"url": "/"', '"url": "./"');
        if (PORTAL_SERVER) out = out.replace('</head>', `  <meta name="unkneel-server" content="${PORTAL_SERVER}">\n  </head>`);
        return out;
      },
    },
    // Public-dir files are copied outside the bundle, so the manifest's tokens are filled on
    // disk after the write (the game server does the same per request in a normal deploy).
    closeBundle() {
      if (!PORTAL_BUILD) return;
      const file = resolve(outDir, 'site.webmanifest');
      if (existsSync(file)) writeFileSync(file, fillTokens(readFileSync(file, 'utf8'), ''));
    },
  };
}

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
 * modulepreload the large chunks boot imports (the entry's own import()s: app.js), and the large chunks
 * those import (three, with render). A chunk only a subsystem imports later (Training's offline
 * authority, game/offline.js) is left to load when it is wanted.
 */
function bootPreloads() {
  const MIN = 8000;
  return {
    name: 'boot-preloads',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return undefined;
        const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');
        const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
        const dynamic = new Set();
        for (const chunk of chunks) if (chunk.isEntry) for (const name of chunk.dynamicImports || []) dynamic.add(name);
        const want = (chunk) => chunk && !chunk.isEntry && (chunk.code?.length || 0) >= MIN;
        /** @type {import('vite').HtmlTagDescriptor[]} */
        const tags = [];
        const seen = new Set();
        // The world assets' codec (CONTRACT 9.7): small, but every match's world waits for it to decode, and
        // asked for at the environment's init it queued behind the asset downloads (firstmin-2 review: up to
        // 3.9 s late). Preloaded with the boot chunks.
        for (const chunk of chunks) {
          if (!/[\\/]client[\\/]src[\\/]world[\\/]assetCodec\.js$/.test(chunk.facadeModuleId || '')) continue;
          const href = `${ASSET_PREFIX}${chunk.fileName}`;
          if (seen.has(href) || html.includes(`href="${href}"`)) continue;
          seen.add(href);
          tags.push({ tag: 'link', injectTo: 'head', attrs: { rel: 'modulepreload', crossorigin: true, href } });
        }
        for (const name of dynamic) {
          const chunk = byName.get(name);
          if (!want(chunk)) continue;
          for (const file of [chunk.fileName, ...(chunk.imports || [])]) {
            const item = byName.get(file);
            if (!want(item)) continue;
            const href = `${ASSET_PREFIX}${file}`;
            if (seen.has(href) || html.includes(`href="${href}"`) || html.includes(`href='${href}'`)) continue;
            seen.add(href);
            tags.push({ tag: 'link', injectTo: 'head', attrs: { rel: 'modulepreload', crossorigin: true, href } });
          }
        }
        return tags;
      },
    },
  };
}

/**
 * The licences of what the game bundles (client/src/ui/shell/licenses.js): each text copied from
 * beside its source to licenses/<file>, and licenses/index.html linking them (Settings, About). The
 * dev server serves the same files.
 */
function licencePages() {
  const pages = () => {
    /** @type {Map<string, {type: string, body: () => string}>} */
    const out = new Map([['index.html', { type: 'text/html; charset=utf-8', body: () => licencePage(GAME_NAME) }]]);
    // A text already in client/public/licenses/ is served and copied by Vite itself (any other, the
    // recorded sounds' list in client/public/audio/ among them, is copied here under its own name).
    for (const l of LICENSES) if (!l.source.startsWith('client/public/licenses/')) out.set(l.file, { type: 'text/plain; charset=utf-8', body: () => readFileSync(resolve(import.meta.dirname, l.source), 'utf8') });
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
      for (const [file, page] of pages()) this.emitFile({ type: 'asset', fileName: `licenses/${file}`, source: page.body() });
    },
  };
}

/**
 * The world assets (tools/worldAssets.mjs, CONTRACT 9.7): each map's static mesh and light bake,
 * made at build time by the code buildMap runs, emitted as content-hashed files under assets/ and
 * named in index.html by a meta tag the world module reads. The dev server has no tag: there the
 * world is always built by code. UNKNEEL_WORLD_ASSETS=0 leaves them out of a build.
 */
function worldAssets() {
  /** @type {{files: Array<{fileName: string, source: Uint8Array}>, manifest: any, defaultMap: string} | null} */
  let made = null;
  return {
    name: 'world-assets',
    apply: 'build',
    async buildStart() {
      made = null;
      if (process.env.UNKNEEL_WORLD_ASSETS === '0') return;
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
          light[rays] = `${ASSET_PREFIX}${name}`;
        }
        maps[a.id] = { mesh: `${ASSET_PREFIX}${mesh}`, light };
      }
      // The default map as the client's boot finds it (initMaps, then the first selectable map), from the maps module
      // itself: an absolute URL, so the config's bundler cannot inline a copy whose map imports would not resolve (a
      // build once preloaded testrange: that copy found no map available).
      const mapsModule = await import(pathToFileURL(resolve(import.meta.dirname, 'shared/maps/index.js')).href);
      await mapsModule.initMaps();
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
      if (process.env.BREACHLINE_SKIP_PRECOMPRESS === '1') return;
      const n = await writePrecompressed(outDir);
      console.log(`[precompress] ${n} files`);
    },
  };
}

// Client lives in ./client, shared simulation code in ./shared (imported by
// both the browser bundle and the Node server), production bundle in ./dist.
export default defineConfig({
  // Portal uploads are served from a path we do not control: relative asset URLs throughout.
  base: PORTAL_BUILD ? './' : undefined,
  root: 'client',
  publicDir: 'public',
  // drop-in music: client/public/music/<slot>.<ext> -> music/manifest.json
  plugins: [musicManifest(), brandSlots(), licencePages(), siteTokensInDev, portalTokens(), bootPreloads(), worldAssets(), precompressDist()],
  // One dependency cache per dev-server port: several dev servers run side by
  // side on this machine, and a shared cache is rewritten under a running
  // server whenever another one discovers a new three/addons import.
  cacheDir: resolve(import.meta.dirname, `node_modules/.vite-${process.env.VITE_PORT || 'dev'}`),
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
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
            { name: 'weapon-models', test: inFolder('/client/src/models/weapons/'), priority: 10, includeDependenciesRecursively: false },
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
    strictPort: false,
    // fs.allow stays repo-wide (shared/ and the config's own imports live outside client/), so
    // deny must name the server's secrets itself: Vite's defaults (kept, first six) do not cover
    // data/ (the account DB, session-secret). A user deny list replaces Vite's, hence both sets.
    fs: {
      allow: [resolve(import.meta.dirname)],
      deny: [
        '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
        '**/data/**', '**/session-secret', '**/*.db', '**/*.db-*',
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
