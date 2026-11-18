// Renders a living plate loop.
//
//   node tools/living-plates/render.mjs <scene> [--out <dir>] [--stills 0,75,150] [--mask] [--crf 21]
//
// --stills renders only those frames (PNG) for a quick look; --mask writes the flow/frozen/fire mask.
// Otherwise it renders every frame, checks that frame N equals frame 0 (the loop seam), and encodes
// <scene>.mp4 (H.264, faststart) plus <scene>-x3.mp4, three loops back to back for review.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { scenes, ART } from './scenes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const name = argv[0];
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i < 0 ? d : argv[i + 1]; };
const flag = (k) => argv.includes(`--${k}`);
const cfg = scenes[name];
if (!cfg) { console.error(`unknown scene ${name}; have ${Object.keys(scenes).join(', ')}`); process.exit(1); }
const out = path.resolve(opt('out', path.join(here, 'out')));
fs.mkdirSync(out, { recursive: true });

const plate = 'data:image/png;base64,' + fs.readFileSync(path.join(ART, cfg.plate)).toString('base64');
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: cfg.out[0], height: cfg.out[1] } });
page.on('pageerror', (e) => console.error('[page]', e.message));
await page.goto(pathToFileURL(path.join(here, 'render.html')).href);
const info = await page.evaluate(([c, u]) => window.LP.setup(c, u), [cfg, plate]);
console.log(`${name}: ${info.W}x${info.H} -> ${info.OW}x${info.OH}, mask`, info.stats);
const png = (d) => Buffer.from(d.slice(d.indexOf(',') + 1), 'base64');

if (flag('mask')) fs.writeFileSync(path.join(out, `${name}-mask.png`), png(await page.evaluate(() => window.LP.mask())));

const N = Math.round(cfg.seconds * cfg.fps);
const stills = opt('stills');
if (stills) {
  for (const s of stills.split(',').map(Number)) {
    fs.writeFileSync(path.join(out, `${name}-f${String(s).padStart(4, '0')}.png`), png(await page.evaluate((i) => window.LP.frame(i), s)));
  }
  await browser.close();
  console.log('stills written to', out);
  process.exit(0);
}

const dir = path.join(out, `${name}-frames`);
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  fs.writeFileSync(path.join(dir, `${String(i).padStart(4, '0')}.png`), png(await page.evaluate((k) => window.LP.frame(k), i)));
  if (i % 30 === 0) console.log(`frame ${i}/${N} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
// The seam: frame N must render exactly as frame 0.
const seam = png(await page.evaluate((k) => window.LP.frame(k), N));
const first = fs.readFileSync(path.join(dir, '0000.png'));
console.log(`seam: frame ${N} ${seam.equals(first) ? 'equals' : 'DIFFERS FROM'} frame 0`);
await browser.close();

const crf = opt('crf', '21');
const mp4 = path.join(out, `${name}.mp4`);
execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-framerate', String(cfg.fps), '-i', path.join(dir, '%04d.png'),
  '-c:v', 'libx264', '-preset', 'slow', '-crf', crf, '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-tune', 'film',
  '-g', String(cfg.fps * 2), '-movflags', '+faststart', '-an', mp4], { stdio: 'inherit' });
execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-stream_loop', '2', '-i', mp4, '-c', 'copy', path.join(out, `${name}-x3.mp4`)], { stdio: 'inherit' });
console.log(`${mp4}: ${(fs.statSync(mp4).size / 1e6).toFixed(2)} MB, ${N} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
