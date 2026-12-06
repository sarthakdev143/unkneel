// The scope of a rifle you can see through (CONTRACT 9.6): the viewmodel preview at full ADS, the real rig
// and the mock player, seen through the shooter's own eyes. It photographs every scoped gun and measures
// the luma at the centre of the picture: a scope that is black in the middle is a scope you cannot aim
// through (the Meridian's 4x was: its eyepiece glass was opaque, so the aim was a black disc).
//
//   node tools/scope-check.mjs [--out .shots/scope] [--guns meridian,warden,longbow]
//                              [--must-see meridian] [--port 3139] [--headed]
//
// The dev viewer is served by vite in this process (the production build carries no dev pages), so this
// needs no built client. CI: the screenshot and the numbers are the artifact; the check fails when a gun
// in --must-see has a black centre.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromePath, glArgs } from './lib/chrome.mjs';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(arg('port', 3139));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const OUT = resolve(ROOT, arg('out', '.shots/scope'));
const GUNS = arg('guns', 'meridian,warden,longbow').split(',').map((s) => s.trim()).filter(Boolean);
/** The guns whose scope must not be black in the middle (the others are reported only). */
const MUST_SEE = arg('must-see', 'meridian').split(',').map((s) => s.trim()).filter(Boolean);
const HEADED = process.argv.includes('--headed');
/** The centre of the picture: the scope's bore is on the camera's axis at full ADS. */
const BOX = 48;
const VIEW = { width: 1280, height: 720 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

// The project's own vite config (root: client), so the dev pages are served where they live (/dev/...).
const vite = await createServer({ configFile: resolve(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, host: '127.0.0.1' }, logLevel: 'warn' });
await vite.listen();
const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: !HEADED,
  args: [
    ...(HEADED ? [] : ['--headless=new']), ...glArgs(), '--mute-audio', `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});

/** The mean luma of the centre of a picture (0..1), measured on the shot itself. */
async function centreLuma(page, shot) {
  return page.evaluate(async ({ data, box }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const x = Math.round((img.width - box) / 2);
    const y = Math.round((img.height - box) / 2);
    const d = g.getImageData(x, y, box, box).data;
    let sum = 0;
    let max = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      sum += l;
      if (l > max) max = l;
    }
    return { luma: sum / (d.length / 4), max };
  }, { data: shot.toString('base64'), box: BOX });
}

const report = { port: PORT, view: VIEW, guns: {} };
let failed = false;
try {
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  for (const gun of GUNS) {
    const url = `http://127.0.0.1:${PORT}/dev/viewer.html?asset=viewmodel:${gun}&vm=ads&at=1`;
    await page.goto(url, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => window.__viewer && (window.__viewer.ready || window.__viewer.error), null, { timeout: 120000, polling: 200 });
    const err = await page.evaluate(() => window.__viewer.error);
    if (err) {
      console.log(`${gun}: VIEWER ERROR ${err}`);
      failed = true;
      continue;
    }
    // A few frames for the rig to settle at the held ADS pose.
    await page.evaluate(() => new Promise((r) => {
      let n = 12;
      const step = () => (--n <= 0 ? r() : requestAnimationFrame(step));
      step();
    }));
    const shot = await page.screenshot({ path: join(OUT, `${gun}-ads.png`) });
    const { luma, max } = await centreLuma(page, shot);
    const want = MUST_SEE.includes(gun);
    const black = luma < 0.02 && max < 0.08;
    report.guns[gun] = { luma: +luma.toFixed(4), max: +max.toFixed(4), black, mustSee: want };
    console.log(`${gun.padEnd(10)} centre luma ${luma.toFixed(4)} (max ${max.toFixed(4)})${black ? '  BLACK: the scope is not see-through' : ''}${want && black ? '  FAIL' : ''}`);
    if (want && black) failed = true;
  }
  await context.close();
} finally {
  await browser.close();
  await vite.close();
}
writeFileSync(join(OUT, 'scope.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(failed ? 'FAIL: a scope is black in the middle' : 'PASS: every scope shows the world');
process.exit(failed ? 1 : 0);
