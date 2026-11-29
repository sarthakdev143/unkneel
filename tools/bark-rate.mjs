// How often the barks speak (CONTRACT 9.11, the medal family's barks): a Rise match of 4 bots and the local
// player (driven by ?botplay=1) in a real headed Chrome with its sound on, on its own in-process server.
// After the medal family's files are in, it counts for --seconds (180) what the page's barks did
// (ctx.audio.medalStats(): played by line and by whose, and how many were hushed under the announcer,
// too soon after the same player's last, or out of earshot), and what could have barked (reload starts,
// frags, downs, rises, kills), and prints them per minute. The target: alive, never spammy.
//   npx vite build && node tools/bark-rate.mjs --port=3165 [--seconds=180] [--map=drydock] [--dist=dist] [--out=<file.json>]
// Never port 3000 (the live game) or 3100 (the owner's preview).
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const arg = (name, def) => (args.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${def}`).slice(name.length + 3);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(arg('port', 3165));
if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const seconds = Number(arg('seconds', 180));
const map = arg('map', 'drydock');
const distDir = resolve(arg('dist', join(root, 'dist')));
const outFile = arg('out', '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { startServer } = await import('../server/index.js');
const { chromium } = require('playwright-core');
const server = await startServer({ port, distDir, quiet: true, accounts: null, host: '127.0.0.1' });
const browser = await chromium.launch({
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: false,
  args: ['--use-angle=d3d11', '--enable-gpu', '--window-size=1300,790', '--autoplay-policy=no-user-gesture-required'],
});
const pageErrors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.addInitScript(() => {
    try {
      localStorage.setItem('unkneel.tips', 'skip');
      localStorage.setItem('unkneel.riseHintSeen', '1');
    } catch {}
  });
  await page.goto(`http://127.0.0.1:${port}/?autoplay=1&botplay=1&map=${map}&mode=rise&bots=4&quality=low`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'live', null, { timeout: 180000, polling: 250 });
  await page.mouse.click(640, 360).catch(() => {});
  // the medal family's code and files arrive after the match starts
  await page.waitForFunction(async () => !!(await window.__bl.ctx.audio?.medalStats?.()), null, { timeout: 60000, polling: 500 });
  await sleep(3000);
  await page.evaluate(() => {
    const L = (window.__br = { kills: 0, reloads: 0, frags: 0, downs: 0, rises: 0 });
    const on = (name, fn) => window.__bl.ctx.events.on(name, fn);
    on('combat:kill', () => L.kills++);
    on('local:reload', (p) => p.stage === 'start' && L.reloads++);
    on('remote:reload', () => L.reloads++);
    on('combat:throw', (p) => p.kind === 'frag' && L.frags++);
    on('combat:downed', () => L.downs++);
    on('combat:rose', () => L.rises++);
  });
  const before = await page.evaluate(() => window.__bl.ctx.audio.medalStats());
  const t0 = Date.now();
  let state = 'live';
  while (Date.now() - t0 < seconds * 1000 && state === 'live') {
    await sleep(2000);
    state = await page.evaluate(() => window.__bl.ctx.app.getState());
  }
  const minutes = (Date.now() - t0) / 60000;
  const after = await page.evaluate(() => window.__bl.ctx.audio.medalStats());
  const events = await page.evaluate(() => window.__br);
  const players = await page.evaluate(() => (window.__bl.ctx.game.getRemotePlayers?.() || []).length + 1);
  const diff = (a, b) => Object.fromEntries(Object.keys({ ...a, ...b }).map((k) => [k, (b[k] || 0) - (a[k] || 0)]));
  const barks = diff(before.barks, after.barks);
  const played = Object.values(barks).reduce((n, v) => n + v, 0);
  const per = (v) => +(v / minutes).toFixed(2);
  const report = {
    map, players, minutes: +minutes.toFixed(2), endedEarly: state !== 'live',
    barksPerMinute: per(played),
    byLinePerMinute: Object.fromEntries(Object.entries(barks).map(([k, v]) => [k, per(v)])),
    byWhosePerMinute: Object.fromEntries(Object.entries(diff(before.by, after.by)).map(([k, v]) => [k, per(v)])),
    notPlayedPerMinute: { hushed: per(after.hushed - before.hushed), tooSoon: per(after.gap - before.gap), outOfEarshot: per(after.unheard - before.unheard) },
    couldBarkPerMinute: Object.fromEntries(Object.entries(events).map(([k, v]) => [k, per(v)])),
    pageErrors,
  };
  console.log(JSON.stringify(report, null, 2));
  if (outFile) writeFileSync(outFile, JSON.stringify(report, null, 2));
  await context.close();
} finally {
  await browser.close().catch(() => {});
  await server.close();
}
