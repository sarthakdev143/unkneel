import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { musicManifest } from './tools/music.mjs';
import { fillTokens } from './shared/siteTokens.js';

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

// Client lives in ./client, shared simulation code in ./shared (imported by
// both the browser bundle and the Node server), production bundle in ./dist.
export default defineConfig({
  root: 'client',
  publicDir: 'public',
  // drop-in music: client/public/music/<slot>.<ext> -> music/manifest.json
  plugins: [musicManifest(), siteTokensInDev],
  // One dependency cache per dev-server port: several dev servers run side by
  // side on this machine, and a shared cache is rewritten under a running
  // server whenever another one discovers a new three/addons import.
  cacheDir: resolve(import.meta.dirname, `node_modules/.vite-${process.env.VITE_PORT || 'dev'}`),
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, 'client/index.html') },
    },
  },
  server: {
    host: true,
    port: Number(process.env.VITE_PORT || 5173),
    strictPort: false,
    fs: { allow: [resolve(import.meta.dirname)] },
    proxy: {
      '/ws': { target: `ws://localhost:${SERVER_PORT}`, ws: true },
      '/api': { target: `http://localhost:${SERVER_PORT}` },
      // Referral links (/r/CODE) set their cookie on the game server.
      '/r/': { target: `http://localhost:${SERVER_PORT}` },
    },
  },
});
