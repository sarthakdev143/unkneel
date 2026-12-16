#!/usr/bin/env node
// Private dev tool of the environment owner: many screenshots from ONE viewer
// page load (software WebGL makes every reload expensive). Uses the hook the
// environment preview installs as window.__envPreview.
//
//   node client/src/world/dev/shots.mjs --port=4161 --map=testrange --out=.shots/environment/map \
//        --poses="yard:-19,6.5,13,-55,-18;office:13,1.6,-8,90,0"          (x,y,z,yawDeg,pitchDeg)
//   node client/src/world/dev/shots.mjs --port=4161 --props=barrel:red,crate_wood_m --out=.shots/environment/prop
//        [--angles=35,215] [--ruler=1] [--bg=studio|sky|dark] [--quality=high] [--width=1280 --height=720]
//   node client/src/world/dev/shots.mjs --port=4161 --app=1 --map=drydock --out=.shots/environment/app --poses="..."
//        the real app (engine lighting, fog, post) in offline mode with a free camera instead of the viewer
import { chromium } from 'playwright-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

function findChrome() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const root = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(root)) {
    for (const d of readdirSync(root).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) if (existsSync(join(root, d, sub))) return join(root, d, sub);
    }
  }
  for (const p of ['/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome']) if (existsSync(p)) return p;
  throw new Error('No Chromium binary found; set CHROME_BIN');
}

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const i = a.indexOf('=');
  return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const port = Number(flags.port || 4161);
const out = resolve(String(flags.out || '.shots/environment/shot'));
mkdirSync(join(out, '..'), { recursive: true });
const width = Number(flags.width || 1280);
const height = Number(flags.height || 720);
const extra = `${flags.ruler ? '&ruler=1' : ''}${flags.bg ? `&bg=${flags.bg}` : ''}${flags.quality ? `&quality=${flags.quality}` : ''}${flags.time ? `&time=${flags.time}` : ''}`;
const props = flags.props ? String(flags.props).split(',').filter(Boolean) : null;
const asset = props ? `prop:${props[0]}` : `map:${flags.map || 'testrange'}`;
const poseList = String(flags.poses || 'overview:0,30,40,0,-40').split(';').filter(Boolean);
const app = !!flags.app;
const url = app
  ? `http://localhost:${port}/?offline=1&map=${flags.map || 'testrange'}&mute=1&nohud=1&cam=${poseList[0].split(':')[1]}${flags.quality ? `&quality=${flags.quality}` : ''}${flags.time ? `&time=${flags.time}` : ''}`
  : `http://localhost:${port}/dev/viewer.html?asset=${asset}${extra}`;

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  // --gpu: the machine's GPU through ANGLE on D3D11 (Windows, AGENTS.md rule 8) instead of SwiftShader.
  args: ['--no-sandbox', '--use-gl=angle', ...(flags.gpu ? ['--use-angle=d3d11', '--enable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--ignore-gpu-blocklist', '--enable-webgl', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('console', (m) => {
    const text = m.text();
    if (m.type() !== 'debug' && !/ws:\/\/|WebSocket/.test(text)) console.log(`[console.${m.type()}] ${text}`);
  });
  page.on('pageerror', (e) => {
    failed = true;
    console.log(`[pageerror] ${e.stack || e.message}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(`[http ${r.status()}] ${r.url()}`);
  });
  // Other owners save files all the time and Vite would reload this page under us mid-series:
  // serve an inert HMR client instead (styles still apply, nothing ever reloads).
  await page.route('**/@vite/client', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `export const createHotContext = () => ({ accept() {}, acceptExports() {}, dispose() {}, prune() {}, on() {}, off() {}, send() {}, invalidate() {}, data: {} });
      export function updateStyle(id, css) { let s = document.querySelector('style[data-vite-dev-id="' + id + '"]'); if (!s) { s = document.createElement('style'); s.setAttribute('data-vite-dev-id', id); document.head.appendChild(s); } s.textContent = css; }
      export function removeStyle(id) { document.querySelector('style[data-vite-dev-id="' + id + '"]')?.remove(); }
      export const injectQuery = (u) => u; export class ErrorOverlay {}`,
  }));
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  if (app) await page.waitForFunction('window.__unkneel && window.__unkneel.ready', null, { timeout: 600000, polling: 250 });
  else {
    await page.waitForFunction('window.__viewer && (window.__viewer.ready || window.__viewer.error)', null, { timeout: 600000, polling: 250 });
    if (await page.evaluate('window.__viewer.error')) failed = true;
  }
  const frames = (n) => page.evaluate((count) => new Promise((done) => {
    let left = count;
    const step = () => (--left <= 0 ? done(true) : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
  if (app) {
    console.log(`STATS ${JSON.stringify(await page.evaluate("window.__unkneel.exec('environment.stats')"))}`);
    await page.evaluate(() => {
      for (const id of ['layer-shell', 'layer-hud', 'layer-overlay', 'layer-dev']) {
        const el = document.getElementById(id);
        if (el) el.style.visibility = 'hidden';
      }
    });
    for (const pose of poseList) {
      const [name, coords] = pose.split(':');
      const [x, y, z, yaw, pitch] = coords.split(',').map(Number);
      await page.evaluate((p) => window.__unkneel.ctx.game.setFreeCamera({ x: p[0], y: p[1], z: p[2], yaw: (p[3] * Math.PI) / 180, pitch: (p[4] * Math.PI) / 180 }), [x, y, z, yaw, pitch]);
      await frames(4);
      const info = await page.evaluate(() => ({ stats: window.__unkneel.ctx.engine.getStats(), errors: window.__unkneel.errors.length, sky: window.__unkneel.ctx.environment.getSkyVisibility(window.__unkneel.ctx.engine.camera.position.x, window.__unkneel.ctx.engine.camera.position.y, window.__unkneel.ctx.engine.camera.position.z) }));
      const file = `${out}-${name}.png`;
      await page.screenshot({ path: file });
      console.log(`SHOT ${file} ${JSON.stringify(info)}`);
    }
    const errors = await page.evaluate(() => window.__unkneel.errors.map((e) => `${e.source || ''}: ${e.message || e}`).slice(0, 8));
    console.log(`ERRORS ${JSON.stringify(errors)}`);
  } else if (props) {
    const angles = String(flags.angles || '35').split(',').map(Number);
    for (const id of props) {
      const info = await page.evaluate((pid) => window.__envPreview.show(pid), id);
      console.log(`PROP ${id} ${JSON.stringify(info)}`);
      for (const angle of angles) {
        await page.evaluate((a) => window.__envPreview.orbit(a), angle);
        await frames(3);
        const file = `${out}-${id.replace(/:/g, '_')}${angles.length > 1 ? `-${angle}` : ''}.png`;
        await page.screenshot({ path: file });
        console.log(`SHOT ${file}`);
      }
    }
  } else {
    const poses = poseList;
    console.log(`STATS ${JSON.stringify(await page.evaluate('window.__envPreview.stats()'))}`);
    for (const pose of poses) {
      const [name, coords] = pose.split(':');
      const [x, y, z, yaw, pitch] = coords.split(',').map(Number);
      await page.evaluate((p) => window.__envPreview.pose(p[0], p[1], p[2], p[3], p[4]), [x, y, z, yaw, pitch]);
      await frames(3);
      const info = await page.evaluate('window.__envPreview.frame()');
      const file = `${out}-${name}.png`;
      await page.screenshot({ path: file });
      console.log(`SHOT ${file} ${JSON.stringify(info)}`);
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
