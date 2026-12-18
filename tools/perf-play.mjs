// PLAY from Home, optionally while a picked preset is still being prepared: the load time (the click to
// MATCH_READY), the worst frames at match start, and when the picked preset goes in. Its own server in
// this process (a fresh public room every run); headless Chrome with the GPU.
//   node tools/perf-play.mjs [--port=3146] [--pick=ultra|none] [--dist=<dir>] [--profile]
// Never port 3000 (the live game).
//
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the boot/state waits and the page's
// actionability defaults (software defaults to 3; a GPU is unchanged). The measured windows and the
// pacing sleeps stay raw: they are the measurement.
import { flagEq, flag } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const args = process.argv.slice(2);
const opt = (name, fallback) => flagEq(args, name, fallback);
const port = Number(opt('port', 3146));
if (port === 3000) throw new Error('never port 3000: the live game runs there');
const pick = opt('pick', 'ultra');
const dist = opt('dist', '');
const profiling = args.includes('--profile');
/** A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on a frame: the boot/state waits scale there only. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(args, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await bootToolServer({ port, distDir: dist ? resolve(dist) : resolve(root, 'dist') });
const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: [...glArgs()] });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  // Playwright's 30 s actionability/read budget is a GPU figure; a software page answers late.
  page.setDefaultTimeout(waitMs(30000));
  page.setDefaultNavigationTimeout(waitMs(120000));
  await page.addInitScript(() => {
    const H = (window.__x = { frames: [], loaf: [], marks: {} });
    let last = 0;
    const tick = (t) => {
      if (last) H.frames.push([last, t - last]);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) H.loaf.push({ t: e.startTime, d: e.duration, s: e.scripts.map((x) => `${x.invoker}:${x.sourceFunctionName}:${Math.round(x.duration)}`).join(' ; ') });
    }).observe({ type: 'long-animation-frame' });
  });
  await page.goto(`http://127.0.0.1:${port}/?mute=1`);
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu' && window.__unkneel.ctx.app.getLoadedMapId?.() != null, null, { timeout: waitMs(180000), polling: 250 });
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: waitMs(60000) });
  await sleep(4000);
  await page.evaluate(() => {
    const H = window.__x;
    window.__unkneel.ctx.events.on('app:state', (p) => {
      if ((p.state === 'preround' || p.state === 'live') && !H.marks.ready) {
        H.marks.ready = performance.now();
        // The programs made from here on were linked in the match's own frames.
        const R = window.__unkneel.ctx.engine.renderer;
        H.atReady = new Set(R.info.programs);
        setTimeout(() => {
          H.madeInMatch = R.info.programs.filter((p) => !H.atReady.has(p)).map((p) => `${p.name || '?'}:${p.cacheKey.split(',').slice(0, 3).join('/')}`);
        }, 3000);
      }
    });
    window.__unkneel.ctx.events.on('quality:changed', (p) => {
      if (H.marks.click && !H.marks.commit) H.marks.commit = performance.now();
      H.marks.commitPreset = p.preset;
    });
  });
  if (pick !== 'none') {
    await page.evaluate((p) => window.__unkneel.ctx.settings.set('quality', p), pick);
    await sleep(3000);
  }
  const pendingAtPlay = await page.evaluate(() => window.__unkneel.ctx.engine.getQuality().pending);
  const cdp = profiling ? await page.context().newCDPSession(page) : null;
  if (cdp) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
    await cdp.send('Profiler.start');
    await sleep(1000);
  }
  await page.evaluate(() => (window.__x.marks.click = performance.now()));
  await page.click('[data-id="play"]');
  await page.waitForFunction(() => window.__x.marks.ready, null, { timeout: waitMs(120000), polling: 50 });
  await sleep(3000);
  let profileLines = [];
  if (cdp) {
    const stopNow = await page.evaluate(() => performance.now());
    const { profile } = await cdp.send('Profiler.stop');
    const ready = await page.evaluate(() => window.__x.marks.ready);
    const offset = stopNow * 1000 - profile.endTime;
    const from = ready * 1000 - offset;
    const to = from + 2000 * 1000;
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    const parent = new Map();
    for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
    const name = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
    const incl = new Map();
    let t = profile.startTime;
    for (let i = 0; i < profile.samples.length; i++) {
      t += profile.timeDeltas[i];
      if (t < from || t > to) continue;
      const n = byId.get(profile.samples[i]);
      if (n.callFrame.functionName === '(idle)') continue;
      const dt = (profile.timeDeltas[i + 1] ?? 0) / 1000;
      const seen = new Set();
      for (let id = n.id; id; id = parent.get(id)) {
        const k = name(byId.get(id));
        if (seen.has(k)) continue;
        seen.add(k);
        incl.set(k, (incl.get(k) || 0) + dt);
      }
    }
    profileLines = [...incl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => `  ${v.toFixed(1).padStart(7)} ms  ${k}`);
  }
  if (pick !== 'none') await page.waitForFunction((p) => window.__unkneel.ctx.engine.getQuality().preset === p, pick, { timeout: waitMs(300000), polling: 250 }).catch(() => {});
  await sleep(3000);
  const r = await page.evaluate(() => {
    const H = window.__x;
    const m = H.marks;
    const inWindow = (a, b) => H.frames.filter(([t, d]) => t + d >= a && t <= b).map(([, d]) => d);
    const top = (xs) => xs.slice().sort((x, y) => y - x).slice(0, 5).map(Math.round).join(' ');
    const loafs = H.loaf.filter((l) => l.t + l.d >= m.ready && l.t <= m.ready + 5000 && l.d > 100).map((l) => `${Math.round(l.d)}@+${Math.round(l.t - m.ready)} [${l.s}]`);
    return {
      loadMs: Math.round(m.ready - m.click),
      matchStartWorst: top(inWindow(m.ready, m.ready + 5000)),
      matchStartLong: loafs.slice(0, 4).join(' | '),
      committed: m.commit ? m.commitPreset : null,
      commitAfterReadyS: m.commit ? +((m.commit - m.ready) / 1000).toFixed(1) : null,
      commitWorst: m.commit ? top(inWindow(m.commit - 100, m.commit + 3000)) : '',
      madeInMatch: (H.madeInMatch || []).slice(0, 30).join(' '),
    };
  });
  console.log(JSON.stringify({ pick, pendingAtPlay, ...r }));
  if (profileLines.length) console.log(`first 2 s of the match, inclusive:\n${profileLines.join('\n')}`);
} finally {
  await browser.close();
  await server.close();
}
