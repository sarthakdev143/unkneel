// Time to gameplay, the way a new player meets it: open the page, press PLAY the moment Home shows
// it, and wait for the round to go live. Each run has its own server in this process (a fresh
// Quick Play room, the first map of the rotation) and, for a cold load, its own browser profile
// (empty HTTP cache, empty IndexedDB). A warm load opens the page again in the profile the cold run
// left behind. Prints the load's timeline and the world build's own report (environment.stats).
//
//   npx vite build && node tools/load-timing.mjs [--port 3150] [--size 907x510] [--runs 3] [--warm]
//       [--slow 3] [--dist dist] [--profile] [--json out.json] [--quality auto|low|medium|high|ultra]
//
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the boot/state waits and the page's
// actionability defaults (software defaults to 3; a GPU is unchanged). The measured windows and the
// sleeps stay raw: they are the measurement.
//
// --profile records a CPU profile of the main thread from the page load to gameplay and prints the
// heaviest functions (self time) and files. Headless Chrome via tools/lib/chrome.mjs (the GPU, or
// SwiftShader on a GPU-less runner; AGENTS.md rule 8). Never port 3000 (the live game).
import { flag as flagValue } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { startServer } from '../server/index.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const argv = process.argv.slice(2);
const arg = (name, fallback) => flagValue(argv, name, fallback);
const flag = (name) => argv.includes(`--${name}`);
/** A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on a frame: the boot/state waits scale there only. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const SLOW = Number(arg('slow', SOFTWARE ? '3' : '1')) || 1;
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const PORT = Number(arg('port', 3150));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const [W, H] = String(arg('size', '907x510')).split('x').map(Number);
const RUNS = Number(arg('runs', 3));
const WARM = flag('warm');
const PROFILE = flag('profile');
const QUALITY = arg('quality', 'auto');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(arg('dist', resolve(root, 'dist')));
const JSON_OUT = arg('json', '');
/** The Quick Play map (the rotation's turn on a fresh server); Home's backdrop is always the first map. */
const MAP = arg('map', 'drydock');
const MAP_TURN = ['drydock', 'sandhaven', 'railyard'].indexOf(MAP);
if (MAP_TURN < 0) throw new Error(`--map: drydock, sandhaven or railyard (got ${MAP})`);
const EXTRA = arg('query', '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs in the page before anything else: the load's timeline, from the app's own events. */
const TIMELINE = () => {
  const T = (window.__lt = { marks: {}, labels: [], longTasks: 0, longMs: 0 });
  const mark = (name) => {
    if (T.marks[name] === undefined) T.marks[name] = Math.round(performance.now());
  };
  const watch = setInterval(() => {
    const events = window.__unkneel?.ctx?.events;
    if (!events) return;
    clearInterval(watch);
    mark('app');
    // Programs linked so far, at each step of the load (renderer.info.programs).
    const R = () => window.__unkneel?.ctx?.engine?.renderer;
    T.programs = {};
    const progs = (name) => {
      const list = R()?.info?.programs || [];
      T.programs[name] = { count: list.length, names: list.map((p) => p.name || p.cacheKey.slice(0, 40)) };
    };
    events.on('load:progress', (p) => {
      if (p?.label === 'Preparing' && !T.programs.preparing) progs('preparing');
    });
    events.on('world:loaded', () => progs('world'));
    events.on('match:ready', () => progs('ready'));
    events.on('app:state', (p) => p?.state === 'live' && progs('live'));
    events.on('app:state', (p) => mark(`state:${p?.state}`));
    events.on('match:incoming', () => mark('match:incoming'));
    events.on('match:ready', () => mark('match:ready'));
    events.on('world:loaded', (p) => mark(`world:${p?.mapDef?.id}`));
    let label = '';
    events.on('load:progress', (p) => {
      if (p?.label && p.label !== label) T.labels.push([Math.round(performance.now()), (label = p.label)]);
    });
  }, 5);
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        T.longTasks++;
        T.longMs += e.duration;
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    // no long-task timing in this browser
  }
};

/** The CPU profile's main-thread time in each window [name, fromMs, toMs] of page time. */
async function profileReport(cdp, windows, stopNow) {
  const { profile } = await cdp.send('Profiler.stop');
  const offset = stopNow * 1000 - profile.endTime;
  const out = {};
  for (const [name, fromMs, toMs] of windows) out[name] = profileWindow(profile, fromMs * 1000 - offset, toMs * 1000 - offset, toMs - fromMs);
  return out;
}

function profileWindow(profile, from, to, spanMs) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map();
  const files = new Map();
  let t = profile.startTime;
  let total = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    t += profile.timeDeltas[i];
    if (t < from || t > to) continue;
    const n = byId.get(profile.samples[i]);
    const fn = n.callFrame.functionName;
    if (fn === '(idle)') continue;
    const dt = (profile.timeDeltas[i + 1] ?? 0) / 1000;
    total += dt;
    const file = n.callFrame.url.split('/').pop() || fn;
    const k = `${fn || '(anon)'} ${file}:${n.callFrame.lineNumber + 1}`;
    self.set(k, (self.get(k) || 0) + dt);
    files.set(file, (files.get(file) || 0) + dt);
  }
  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `  ${v.toFixed(0).padStart(6)} ms  ${k}`);
  return { spanMs: Math.round(spanMs), busyMs: Math.round(total), fns: top(self, 25), files: top(files, 12) };
}

async function oneLoad(context, label) {
  const server = await bootToolServer({ port: PORT, distDir: DIST });
  server.rooms._mapTurn = MAP_TURN;
  const page = await context.newPage();
  // Playwright's 30 s actionability/read budget is a GPU figure; a software page answers late.
  page.setDefaultTimeout(waitMs(30000));
  page.setDefaultNavigationTimeout(waitMs(120000));
  try {
    const cdp = PROFILE ? await context.newCDPSession(page) : null;
    if (cdp) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
      await cdp.send('Profiler.start');
    }
    const q = QUALITY === 'auto' ? '' : `&quality=${QUALITY}`;
    await page.goto(`http://127.0.0.1:${PORT}/?mute=1${q}${EXTRA ? `&${EXTRA}` : ''}`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__unkneel?.state?.() === 'menu' && window.__unkneel.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: waitMs(120000), polling: 20 });
    const clickAt = await page.evaluate(() => Math.round(performance.now()));
    // A DOM click: at 907x510 main's Home puts the mode tag in PLAY's corner (the compact layout is another branch's).
    await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('[data-id="play"]')).click());
    await page.waitForFunction(() => window.__unkneel.state() === 'live', null, { timeout: waitMs(180000), polling: 20 });
    const stopNow = await page.evaluate(() => performance.now());
    const out = await page.evaluate(() => {
      const ctx = window.__unkneel.ctx;
      let env = null;
      let mats = null;
      try {
        env = window.__unkneel.exec('environment.stats');
      } catch {}
      try {
        mats = window.__unkneel.exec('materials.stats');
      } catch {}
      return { T: window.__lt, env, mats, preset: ctx.engine?.getQuality?.()?.preset, gpu: ctx.engine?.getGpuName?.() || '' };
    });
    const m = out.T.marks;
    const mapId = Object.keys(m).find((k) => k.startsWith('world:'))?.slice(6);
    const r = {
      label,
      size: `${W}x${H}`,
      preset: out.preset,
      map: mapId,
      home: m['state:menu'],
      click: clickAt,
      incoming: m['match:incoming'],
      worldLoaded: m[`world:${mapId}`],
      ready: m['match:ready'],
      preround: m['state:preround'],
      live: m['state:live'],
      build: out.env ? { buildMs: out.env.buildMs, phases: out.env.phases, busyMs: out.env.busyMs, bakeMs: out.env.bakeMs, bakeCached: out.env.bakeCached, samples: out.env.samples, asset: out.env.asset ?? null, assetFetchMs: out.env.assetFetchMs ?? null } : null,
      labels: out.T.labels,
      programs: out.T.programs,
      longTasks: out.T.longTasks,
      longMs: Math.round(out.T.longMs),
      materials: out.mats ? out.mats.surfaces.map((s) => `${s.id}:${s.ms}`).join(' ') : '',
      packs: out.mats ? out.mats.packs.map((s) => `${s.id}:${s.ms}`).join(' ') : '',
    };
    if (cdp) {
      const pre = r.build?.phases?.find(([k]) => k === 'precompile')?.[1] ?? 0;
      const buildFrom = r.labels.find(([, l]) => l === 'Preparing')?.[0] ?? r.click;
      r.profile = await profileReport(
        cdp,
        [
          ['boot', 0, r.home],
          ['build', buildFrom, r.worldLoaded - pre],
          ['precompile', r.worldLoaded - pre, r.worldLoaded],
          ['deploy', r.worldLoaded, r.ready],
          ['preround', r.ready, r.live],
        ],
        stopNow,
      );
    }
    return r;
  } finally {
    await page.close().catch(() => {});
    await server.close();
  }
}

const results = [];
for (let i = 0; i < RUNS; i++) {
  // A browser of its own per cold load: a fresh profile, so neither the HTTP cache nor Chrome's
  // shader cache (per browser) remembers the previous run. The warm load reuses both.
  const browser = await chromium.launch({
    executablePath: chromePath(),
    headless: true,
    args: [...glArgs(), '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    const context = await browser.newContext({ viewport: { width: W, height: H } });
    await context.addInitScript(TIMELINE);
    results.push(await oneLoad(context, `cold ${i + 1}`));
    if (WARM) {
      await sleep(1500);
      results.push(await oneLoad(context, `warm ${i + 1}`));
    }
  } finally {
    await browser.close();
  }
  await sleep(1500);
}

const s = (ms) => (ms === undefined ? '   -  ' : (ms / 1000).toFixed(1).padStart(5));
for (const r of results) {
  console.log(
    `${r.label.padEnd(7)} ${r.size} ${r.preset} ${r.map}: home ${s(r.home)}  click ${s(r.click)}  world ${s(r.worldLoaded)}  ready ${s(r.ready)}  live ${s(r.live)} s` +
      `  | build ${r.build ? (r.build.buildMs / 1000).toFixed(2) : "-"} s${r.build?.asset ? ` (asset ${r.build.asset}${r.build.assetFetchMs != null ? ` ${r.build.assetFetchMs} ms` : ""})` : ""}, pre-round ${s(r.live - r.preround)} s, long tasks ${r.longTasks} (${r.longMs} ms)`,
  );
  if (r.build) {
    console.log(`        phases: ${r.build.phases.map(([k, v]) => `${k} ${v}`).join(' | ')}`);
    console.log(`        busy:   ${Object.entries(r.build.busyMs).map(([k, v]) => `${k} ${v}`).join(' | ')}`);
  }
  if (r.programs) {
    const p = r.programs;
    const added = (a, b) => (p[b] && p[a] ? p[b].names.filter((n, i) => i >= p[a].count) : []);
    console.log(`        programs: preparing ${p.preparing?.count} world ${p.world?.count} ready ${p.ready?.count} live ${p.live?.count}; in the build: ${added('preparing', 'world').join(', ')}`);
  }
  console.log(`        labels: ${r.labels.map(([t, l]) => `${l}@${s(t).trim()}`).join(' ')}`);
  if (r.materials) console.log(`        surfaces: ${r.materials}\n        packs: ${r.packs}`);
  if (r.profile) {
    for (const [name, w] of Object.entries(r.profile)) {
      console.log(`        [${name}] ${w.spanMs} ms, main thread busy ${w.busyMs} ms; by file:`);
      console.log(w.files.join('\n'));
      console.log('        by function (self):');
      console.log(w.fns.join('\n'));
    }
  }
}
const live = results.map((r) => r.live);
console.log(`live: ${live.map((v) => s(v).trim()).join(' / ')} s`);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(results, null, 2));
