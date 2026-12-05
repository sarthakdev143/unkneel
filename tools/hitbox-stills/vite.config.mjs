// Dev server for the hitbox-sync stills page (tools/hitbox-stills/page): the game's own soldier and animator,
// the scan soldier from client/public/models/soldier.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
export default {
  root: path.join(HERE, 'page'),
  publicDir: path.join(REPO, 'client/public'),
  cacheDir: path.join(REPO, 'node_modules/.vite-hitbox-stills'),
  clearScreen: false,
  server: { port: 5198, strictPort: true, host: '127.0.0.1', fs: { strict: false, allow: [REPO] }, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
};
