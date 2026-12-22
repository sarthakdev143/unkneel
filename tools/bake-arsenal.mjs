// Bakes the Arsenal Board's pictures (CONTRACT 9.12) from the engine: the twelve weapons' side views,
// the gear (flashbang, smoke grenade, frag, knife) and the twelve finish swatches, as WebP with a transparent ground, into client/public/art/arsenal/.
// The page that draws them is client/dev/arsenal.html (the loadout stage's own light, stock finish,
// the weapon finish shader); this script serves it with Vite, opens it in headless Chrome with the
// GPU, and writes what it returns.
//
//   VITE_PORT=3172 node tools/bake-arsenal.mjs [--only kr7,sand] [--quality 0.9] [--review <png>]
//     [--chrome <chrome.exe>]
//
// Never port 3000 (the live game). A short job: about a minute on an HD 4000.
import { flag } from './lib/argv.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const argv = process.argv.slice(2);
const opt = (k, d) => flag(argv, k, d);
const port = Number(process.env.VITE_PORT || 3172);
if (port === 3000 || port === 5173) throw new Error('use a free port of your own (VITE_PORT), never 3000 or 5173');
const only = opt('only', '') ? new Set(opt('only', '').split(',')) : null;
const quality = Number(opt('quality', 0.9));
const outDir = path.join(root, 'client', 'public', 'art', 'arsenal');
const executablePath = opt('chrome', process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);

process.env.VITE_PORT = String(port);
const server = await createServer({ configFile: path.join(root, 'vite.config.js'), server: { port, strictPort: true, host: '127.0.0.1' }, logLevel: 'warn' });
await server.listen();
// GPU/fixed-budget by design: hardcoded --use-angle=d3d11/--enable-gpu launch, fixed 180 s ready wait, no --slow parse (no CI row).
const browser = await chromium.launch({ executablePath, args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(`page: ${m.text()}`);
  });
  await page.goto(`http://127.0.0.1:${port}/dev/arsenal.html`);
  await page.waitForFunction(() => window.__arsenal?.ready || window.__arsenal?.error, null, { timeout: 180000 });
  const info = await page.evaluate(() => ({ error: window.__arsenal.error, weapons: window.__arsenal.weapons, gear: window.__arsenal.gear, finishes: window.__arsenal.finishes }));
  if (info.error) throw new Error(info.error);
  fs.mkdirSync(outDir, { recursive: true });
  const jobs = [...info.weapons.map((id) => ['weapon', id, `${id}.webp`]), ...info.gear.map((id) => ['gear', id, `${id}.webp`]), ...info.finishes.map((id) => ['finish', id, `finish-${id}.webp`])];
  let total = 0;
  for (const [kind, id, file] of jobs) {
    if (only && !only.has(id)) continue;
    const res = await page.evaluate(([k, i, q]) => window.__arsenal.bake(k, i, q), [kind, id, quality]);
    fs.writeFileSync(path.join(outDir, file), Buffer.from(res.base64, 'base64'));
    total += res.bytes;
    console.log(`${file.padEnd(22)} ${String(res.bytes).padStart(7)} bytes`);
  }
  console.log(`total ${total} bytes`);
  const review = opt('review', '');
  if (review) await page.screenshot({ path: review, fullPage: true });
} finally {
  await browser.close();
  await server.close();
}
