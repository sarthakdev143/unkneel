#!/usr/bin/env node
// Dev only: evaluate a snippet inside the audio harness page and print the result.
//   node client/src/audio/dev/probe.mjs "<async function body using `mods`>"
// `mods` = { offline, bankMod, graphMod, analysis } (the page's own module instances).
import { chromium } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function findChrome() {
  const root = join(homedir(), '.cache', 'ms-playwright');
  const dirs = existsSync(root) ? readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  for (const d of dirs) for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) if (existsSync(join(root, d, sub))) return join(root, d, sub);
  for (const p of ['/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome']) if (existsSync(p)) return p;
  throw new Error('No Chromium binary found');
}
const base = `http://localhost:${process.env.VITE_PORT || 4211}`;
const browser = await chromium.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.stack || e.message}`));
  await page.goto(`${base}/src/audio/dev/harness.html`, { waitUntil: 'load' });
  await page.waitForFunction('window.__audio && window.__audio.ready');
  const body = process.argv[2];
  const result = await page.evaluate(async (src) => {
    const mods = {
      offline: await import('/src/audio/offline.js'),
      bankMod: await import('/src/audio/bank.js'),
      graphMod: await import('/src/audio/graph.js'),
      analysis: await import('/src/audio/synth/analysis.js'),
    };
    const fn = new Function('mods', `return (async () => { ${src} })();`);
    return fn(mods);
  }, body);
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 1));
} finally {
  await browser.close();
}
