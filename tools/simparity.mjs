#!/usr/bin/env node
// Cross-engine determinism check: runs shared/simProbe.js in this Node process
// and in a headless browser (through the client's `core.simprobe` dev command)
// and compares the two hashes. Client prediction is only correct when they are
// equal: the server and the browser must compute the very same floats.
//
// Usage:
//   node tools/simparity.mjs --url=http://localhost:<port>/ [--map=testrange] [--ticks=3000]
// The URL is a running client (Vite dev server or the built bundle served by
// server/index.js). Exit code 0 = identical, 1 = different, 2 = could not run.
import { chromium } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { initMaps, loadMap, isMapAvailable } from '../shared/maps/index.js';
import { simProbe } from '../shared/simProbe.js';

function findChrome() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const root = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(root)) {
    const dirs = readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = join(root, d, sub);
        if (existsSync(p)) return p;
      }
    }
  }
  for (const p of ['/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome']) {
    if (existsSync(p)) return p;
  }
  throw new Error('No Chromium binary found; set CHROME_BIN');
}

const flags = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
    const i = a.indexOf('=');
    return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  }),
);
if (!flags.url || flags.url === true) {
  console.error('usage: node tools/simparity.mjs --url=http://localhost:<port>/ [--map=testrange] [--ticks=3000]');
  process.exit(2);
}
const mapId = typeof flags.map === 'string' ? flags.map : 'testrange';
const ticks = Number(flags.ticks) > 0 ? Number(flags.ticks) : 3000;

await initMaps();
if (!isMapAvailable(mapId)) {
  console.error(`simparity: map "${mapId}" is not available`);
  process.exit(2);
}
const local = simProbe(await loadMap(mapId), { ticks });

let remote = null;
let agent = '';
const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'],
});
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const url = new URL(String(flags.url));
  url.searchParams.set('mute', '1');
  url.searchParams.set('quality', 'low');
  await page.goto(url.href, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__unkneel && typeof window.__unkneel.commands === "function" && window.__unkneel.commands().includes("core.simprobe")', null, { timeout: 120000, polling: 250 });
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
