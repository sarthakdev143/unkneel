#!/usr/bin/env node
// Headless screenshot + console capture tool. Chrome and WebGL follow tools/lib/chrome.mjs:
// the browser is $CHROME, else legacy $CHROME_BIN when it exists, else this platform's default
// (Windows: the system Chrome on its GPU; every other platform: the first Chromium found), and
// $UNKNEEL_GL=swiftshader draws in software
// through SwiftShader on a GPU-less runner (CI). The two variables are independent switches.
//
// Usage:
//   node tools/shot.mjs <url> <out.png> [--wait=ms] [--width=1280] [--height=720]
//                       [--eval="js expression run in page before the shot"]
//                       [--waitFor="js expression that must become truthy"] [--timeout=ms]
//                       [--shots=N --interval=ms]   (out.png -> out-0.png, out-1.png ...)
//                       [--keys="KeyW,Space"]       (hold keys during capture)
//                       [--click]                    (click page centre first; user-gesture for audio/pointer-lock)
//                       [--slow N|--slow=N]         (scales the default --wait/--timeout on software WebGL)
//
// Prints every console message / page error / failed request to stdout, then
// "SHOT <path>" per screenshot. Exit code 1 if the page threw an uncaught error.
import { parseFlags, flag } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const args = process.argv.slice(2);
// A space-form --slow consumes its value token, which is not a positional.
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--slow');
const flags = parseFlags(args);
const [url, outArg] = positional;
if (!url || !outArg) {
  console.error('usage: node tools/shot.mjs <url> <out.png> [--wait=ms] [--eval=js] [--waitFor=js] [--shots=N --interval=ms] [--slow N|--slow=N]');
  process.exit(2);
}
const out = resolve(outArg);
mkdirSync(dirname(out), { recursive: true });
const width = Number(flags.width || 1280);
const height = Number(flags.height || 720);
// Software WebGL (a GPU-less runner) spends seconds on a frame; a GPU keeps these figures.
// --slow N (space or = form) scales the default --wait/--timeout on software only; an explicit
// --wait=/--timeout= wins as written, raw (not scaled). A space form (--wait 1111, --timeout 1111)
// parses as the bare flag -> true -> Number(true) = 1 ms, and an empty = value falls back raw
// (--wait= -> 2500 ms, --timeout= -> 60000 ms); write --wait=<ms> / --timeout=<ms>.
// --interval is a capture cadence and stays raw.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(args, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const given = (name) => args.some((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const scaled = (ms) => (SOFTWARE ? ms * SLOW : ms);
const wait = given('wait') ? Number(flags.wait || 2500) : scaled(2500);
const timeout = given('timeout') ? Number(flags.timeout || 60000) : scaled(60000);
const shots = Number(flags.shots || 1);
const interval = Number(flags.interval || 1000);

// playwright-core bundles no browser, and Linux has no platform default in chromePath: the discovery
// list the tool used before the shared launch, in its old order (Playwright's cache, then the distro's).
function linuxChrome() {
  const root = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(root)) {
    const dirs = readdirSync(root)
      .map((d) => { const m = /^chromium-(\d+)$/.exec(d); return m && { d, n: Number(m[1]) }; })
      .filter(Boolean)
      .sort((a, b) => b.n - a.n)
      .map((x) => x.d);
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

const browser = await chromium.launch({
  executablePath: chromePath(
    process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)
      ? process.env.CHROME_BIN
      : process.platform === 'win32'
        ? undefined
        : linuxChrome(),
  ),
  headless: true,
  args: [
    ...glArgs(),
    '--no-sandbox',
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
