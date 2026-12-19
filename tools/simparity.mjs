#!/usr/bin/env node
// Cross-engine determinism check: runs shared/simProbe.js in this Node process
// and in a headless browser (through the client's `core.simprobe` dev command)
// and compares the two hashes. Client prediction is only correct when they are
// equal: the server and the browser must compute the very same floats.
//
// Usage:
//   node tools/simparity.mjs --url=http://localhost:<port>/ [--map=testrange] [--ticks=3000] [--slow 3]
// The URL is a running client (Vite dev server or the built bundle served by
// server/index.js). Exit code 0 = identical, 1 = different, 2 = could not run.
import { flag, parseFlags } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { initMaps, loadMap, isMapAvailable } from '../shared/maps/index.js';
import { simProbe } from '../shared/simProbe.js';

// playwright-core bundles no browser, and Linux has no platform default in chromePath: the discovery
// list the tool used before the shared launch, in its old order (Playwright's cache, then the distro's).
function findLinuxChrome() {
  const root = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(root)) {
    // Numeric, descending: a plain string sort puts chromium-999 above chromium-1000.
    const dirs = readdirSync(root)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = join(root, d, sub);
        if (existsSync(p)) return p;
      }
    }
  }
  for (const p of ['/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium']) {
    if (existsSync(p)) return p;
  }
}

const flags = parseFlags();
if (!flags.url || flags.url === true) {
  console.error('usage: node tools/simparity.mjs --url=http://localhost:<port>/ [--map=testrange] [--ticks=3000] [--slow 3]');
  process.exit(2);
}
const mapId = typeof flags.map === 'string' ? flags.map : 'testrange';
const ticks = Number(flags.ticks) > 0 ? Number(flags.ticks) : 3000;
// A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on a frame, so the page's boot
// waits scale; ci.yml's simparity row passes --slow 3, and software defaults to 3 when it passes
// none (a GPU is unchanged). The probe compute is plain JS, not frame-bound, so it is left alone.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);

await initMaps();
if (!isMapAvailable(mapId)) {
  console.error(`simparity: map "${mapId}" is not available`);
  process.exit(2);
}
const local = simProbe(await loadMap(mapId), { ticks });

let remote = null;
let agent = '';
const executablePath = chromePath(
  process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)
    ? process.env.CHROME_BIN
    : process.platform === 'win32'
      ? undefined
      : findLinuxChrome(),
);
if (!executablePath) {
  console.error('simparity: no Chrome found; set CHROME (or CHROME_BIN)');
  process.exit(2);
}
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox', ...glArgs(), '--mute-audio'],
});
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const url = new URL(String(flags.url));
  url.searchParams.set('mute', '1');
  url.searchParams.set('quality', 'low');
  await page.goto(url.href, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction('window.__unkneel && typeof window.__unkneel.commands === "function" && window.__unkneel.commands().includes("core.simprobe")', null, { timeout: waitMs(120000), polling: 250 });
  remote = await page.evaluate(([id, n]) => window.__unkneel.exec('core.simprobe', id, n), [mapId, ticks]);
  agent = await page.evaluate('navigator.userAgent');
} catch (err) {
  console.error(`simparity: the browser run failed: ${err.message}`);
  await browser.close();
  process.exit(2);
}
await browser.close();

console.log(`node    ${process.version} (V8 ${process.versions.v8})  ${JSON.stringify(local)}`);
console.log(`browser ${agent}  ${JSON.stringify(remote)}`);
if (remote && remote.hash === local.hash && remote.shots === local.shots && remote.throws === local.throws) {
  console.log(`simparity: OK, identical over ${ticks} ticks on ${mapId}`);
  process.exit(0);
}
console.log('simparity: MISMATCH. The browser and the server simulate differently; look for engine-dependent Math calls in shared/.');
process.exit(1);
