// Deploy wrapper (npm run deploy): wrangler deploy --var CLIENT_BUILD:<entry>, where
// <entry> is the hashed entry script the served ../dist/index.html loads, read with the
// same helper the Node host uses (server/clientBuild.js). Without it GameRoom sends no
// welcome.client. Fails rather than deploying without one; extra args pass through.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readClientBuild } from '../server/clientBuild.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/** wrangler argv for a deploy of distDir, e.g. ['deploy', '--var', 'CLIENT_BUILD:main-XyZ.js'] */
export function deployArgs(distDir, extra = []) {
  const clientBuild = readClientBuild(distDir);
  if (!clientBuild) throw new Error(`no built entry in ${join(distDir, 'index.html')} — run npm run build at the repo root first`);
  return ['deploy', '--var', `CLIENT_BUILD:${clientBuild}`, ...extra];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const wranglerJs = join(HERE, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  if (!existsSync(wranglerJs)) {
    console.error('wrangler is not installed in fps-server — run npm install there first');
    process.exit(1);
  }
  let args;
  try {
    args = deployArgs(join(HERE, '..', 'dist'), process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const r = spawnSync(process.execPath, [wranglerJs, ...args], { cwd: HERE, stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
