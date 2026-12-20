// Stills of one map from fixed eye poses, from the built game (an offline practice match, no HUD, the
// clock pinned): what a map's owner checkpoint shows (standing and kneeling eyes per lane, overviews)
// and what a dressing change is judged on. Runs on the laptop's GPU or on a runner in software WebGL
// (CHROME, UNKNEEL_GL=swiftshader: tools/lib/chrome.mjs).
//
//   npx vite build && node tools/map-views.mjs --map bluestone --poses tools/map-views/bluestone.json --out <dir>
//       [--quality high] [--size 1600x900] [--port 3163] [--settle 4500] [--slow N]
//
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the waits that span a frame (the load, the
// boot, the settle before each still) and the capture timeout; a GPU, and an explicit --slow, are unchanged.
// Software defaults to 3 (no ci.yml row runs this tool). No dwell here is a wall-clock timer.
//
// The poses file: { "<name>": [x, y, z, lookX, lookY, lookZ], ... } (world metres, y the eye). Never port 3000.
import { flag } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromePath, glArgs } from './lib/chrome.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const argv = process.argv.slice(2);
const arg = (name, fallback) => flag(argv, name, fallback);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAP = arg('map', '');
const POSES = JSON.parse(readFileSync(resolve(arg('poses', '')), 'utf8'));
const OUT = resolve(arg('out', join(root, '.shots', 'views')));
const [W, H] = String(arg('size', '1600x900')).split('x').map(Number);
const QUALITY = arg('quality', 'high');
const PORT = Number(arg('port', 3163));
const SETTLE = Number(arg('settle', 4500));
if (!MAP) throw new Error('--map <id>');
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
// Software WebGL (a GPU-less runner) spends seconds on a frame; a GPU keeps these figures as written.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const SLOW = Number(arg('slow', SOFTWARE ? 3 : 1)) || 1;
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
/** A composited still in software can take minutes; every PNG here is evidence a person reads, never a check. */
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
const shotErrors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(OUT, { recursive: true });
const { startServer } = await import('../server/index.js');
const server = await bootToolServer({ port: PORT, distDir: join(root, 'dist') });
const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: glArgs() });
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${PORT}/?offline=1&map=${MAP}&dummies=0&mute=1&nohud=1&time=12&quality=${QUALITY}${SOFTWARE && SLOW > 1 ? `&slow=${SLOW}` : ''}`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => ['preround', 'live'].includes(window.__unkneel?.state?.()), null, { timeout: waitMs(300000), polling: 100 });
  // The world's first frames, and the eye adaptation (render/look.js) settling: a drawn state, so it scales.
  await sleep(waitMs(2500));
  const stats = await page.evaluate(() => {
    try {
      return window.__unkneel.exec('environment.stats');
    } catch {
      return null;
    }
  });
  for (const [name, [x, y, z, lx, ly, lz]] of Object.entries(POSES)) {
    const dx = lx - x;
    const dy = ly - y;
    const dz = lz - z;
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    await page.evaluate(([px, py, pz, yw, p]) => window.__unkneel.ctx.game.setFreeCamera({ x: px, y: py, z: pz, yaw: yw, pitch: p }), [x, y, z, yaw, pitch]);
    await sleep(waitMs(SETTLE));
    const file = `${MAP}-${name}.png`;
    try {
      await page.screenshot({ path: join(OUT, file), timeout: SHOT_MS });
    } catch (e) {
      // Recorded, not fatal here: the rest of the poses still get their stills (the run exits 1).
      const why = String(e?.message || e).split('\n')[0];
      shotErrors.push(`${file}: ${why}`);
      console.log(`INFO screenshot ${file}: ${why}`);
    }
  }
  const s = stats || {};
  const shotNote = shotErrors.length ? `; ${shotErrors.length} capture(s) failed: ${shotErrors.join(' | ')}` : '';
  console.log(`${MAP}: ${Object.keys(POSES).length} views in ${OUT}; world ${s.worldTriangles} triangles, props ${JSON.stringify(s.props)}, asset ${s.asset}; page errors: ${errors.length ? errors.join(' | ') : 'none'}${shotNote}`);
  failed = errors.length > 0 || shotErrors.length > 0;
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
