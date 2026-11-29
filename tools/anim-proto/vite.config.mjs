// Dev server for the animation prototype page (tools/anim-proto/page): imports the game's own soldier,
// animator and weapon modules read-only; the scan soldier comes from client/public/models/soldier.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
export default {
  root: path.join(HERE, 'page'),
  publicDir: path.join(REPO, 'client/public'),
  cacheDir: path.join(REPO, 'node_modules/.vite-anim-proto'),
  clearScreen: false,
  resolve: {
    alias: [
      { find: /^@game\//, replacement: `${path.join(REPO, 'client/src')}/` },
      { find: /^@shared\//, replacement: `${path.join(REPO, 'shared')}/` },
    ],
  },
  server: { port: 5199, strictPort: true, host: '127.0.0.1', fs: { strict: false, allow: [REPO] }, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
};
