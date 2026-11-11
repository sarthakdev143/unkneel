#!/usr/bin/env node
// Headless screenshot + console capture tool (software WebGL via SwiftShader).
//
// Usage:
//   node tools/shot.mjs <url> <out.png> [--wait=ms] [--width=1280] [--height=720]
//                       [--eval="js expression run in page before the shot"]
//                       [--waitFor="js expression that must become truthy"] [--timeout=ms]
//                       [--shots=N --interval=ms]   (out.png -> out-0.png, out-1.png ...)
//                       [--keys="KeyW,Space"]       (hold keys during capture)
//                       [--click]                    (click page centre first; user-gesture for audio/pointer-lock)
//
// Prints every console message / page error / failed request to stdout, then
// "SHOT <path>" per screenshot. Exit code 1 if the page threw an uncaught error.
//
// NOTE: this machine has NO GPU. Rendering is software — expect 1-5 fps at 720p.
// Never judge performance from here; only judge correctness and looks.
import { chromium } from 'playwright-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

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

const args = process.argv.slice(2);
const positional = args.filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(
  args.filter((a) => a.startsWith('--')).map((a) => {
    const i = a.indexOf('=');
    return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  }),
);
const [url, outArg] = positional;
if (!url || !outArg) {
  console.error('usage: node tools/shot.mjs <url> <out.png> [--wait=ms] [--eval=js] [--waitFor=js] [--shots=N --interval=ms]');
  process.exit(2);
}
const out = resolve(outArg);
mkdirSync(dirname(out), { recursive: true });
const width = Number(flags.width || 1280);
const height = Number(flags.height || 720);
const wait = Number(flags.wait || 2500);
const timeout = Number(flags.timeout || 60000);
const shots = Number(flags.shots || 1);
const interval = Number(flags.interval || 1000);

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ],
});
let pageError = false;
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('console', (m) => {
    const t = m.type();
    if (t === 'debug') return;
    console.log(`[console.${t}] ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    pageError = true;
    console.log(`[pageerror] ${e.stack || e.message}`);
  });
  page.on('requestfailed', (r) => console.log(`[requestfailed] ${r.url()} ${r.failure()?.errorText || ''}`));
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(`[http ${r.status()}] ${r.url()}`);
  });
  await page.goto(url, { waitUntil: 'load', timeout });
  if (flags.click) await page.mouse.click(width / 2, height / 2);
  if (flags.waitFor) await page.waitForFunction(String(flags.waitFor), null, { timeout, polling: 250 });
  if (flags.eval) {
    const r = await page.evaluate(String(flags.eval));
    if (r !== undefined) console.log(`[eval] ${typeof r === 'string' ? r : JSON.stringify(r)}`);
  }
  const keys = flags.keys ? String(flags.keys).split(',').filter(Boolean) : [];
  for (const k of keys) await page.keyboard.down(k);
  await page.waitForTimeout(wait);
  for (let i = 0; i < shots; i++) {
    const p = shots === 1 ? out : out.replace(/\.png$/, `-${i}.png`);
    await page.screenshot({ path: p, timeout });
    console.log(`SHOT ${p}`);
    if (i < shots - 1) await page.waitForTimeout(interval);
  }
  for (const k of keys) await page.keyboard.up(k);
} finally {
  await browser.close();
}
process.exit(pageError ? 1 : 0);
