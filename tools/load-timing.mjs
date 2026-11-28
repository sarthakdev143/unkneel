// Time to gameplay, the way a new player meets it: open the page, press PLAY the moment Home shows
// it, and wait for the round to go live. Each run has its own server in this process (a fresh
// Quick Play room, the first map of the rotation) and, for a cold load, its own browser profile
// (empty HTTP cache, empty IndexedDB). A warm load opens the page again in the profile the cold run
// left behind. Prints the load's timeline and the world build's own report (environment.stats).
//
//   npx vite build && node tools/load-timing.mjs [--port 3150] [--size 907x510] [--runs 3] [--warm]
//       [--dist dist[,dist2]] [--tag name[,name2]] [--play-after ms] [--profile] [--json out.json]
//       [--quality auto|low|medium|high|ultra]
//
// --play-after <ms> presses PLAY that long after Home showed instead (and once it can be pressed): a
// press while Home's backdrop world is still half built. --dist a,b times several builds, interleaved
// run by run (a before and an after on the same machine state); each line then starts with its --tag.
//
// --profile records a CPU profile of the main thread from the page load to gameplay and prints the
// heaviest functions (self time) and files. Headless Chrome with the GPU (AGENTS.md rule 8). Never
// port 3000 (the live game).
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { startServer } from '../server/index.js';
import { waitForQuiet } from './portal-qa-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? argv[at + 1] : fallback;
};
const flag = (name) => argv.includes(`--${name}`);
const PORT = Number(arg('port', 3150));
if (PORT === 3000) throw new Error('never port 3000: the live game runs there');
const [W, H] = String(arg('size', '907x510')).split('x').map(Number);
const RUNS = Number(arg('runs', 3));
const WARM = flag('warm');
const PROFILE = flag('profile');
const QUALITY = arg('quality', 'auto');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DISTS = String(arg('dist', resolve(root, 'dist'))).split(',').map((d) => resolve(d));
const TAGS = String(arg('tag', DISTS.map((_, i) => (DISTS.length > 1 ? `build${i + 1}` : '')).join(','))).split(',');
if (TAGS.length !== DISTS.length) throw new Error('--tag: one name per --dist');
/** --play-after: PLAY pressed this long after Home showed (null: the moment it can be pressed). */
const PLAY_AFTER = arg('play-after', null) === null ? null : Number(arg('play-after'));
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
    const events = window.__bl?.ctx?.events;
    if (!events) return;
    clearInterval(watch);
    mark('app');
    // Programs linked so far, at each step of the load (renderer.info.programs).
    const R = () => window.__bl?.ctx?.engine?.renderer;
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

async function oneLoad(context, label, dist = DISTS[0]) {
  const server = await startServer({ port: PORT, distDir: dist, quiet: true, accounts: null, host: '127.0.0.1' });
  server.rooms._mapTurn = MAP_TURN;
  const page = await context.newPage();
  try {
    const cdp = PROFILE ? await context.newCDPSession(page) : null;
    if (cdp) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
      await cdp.send('Profiler.start');
    }
    const q = QUALITY === 'auto' ? '' : `&quality=${QUALITY}`;
    await page.goto(`http://127.0.0.1:${PORT}/?mute=1${q}${EXTRA ? `&${EXTRA}` : ''}`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__bl?.state?.() === 'menu' && window.__bl.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: 120000, polling: 20 });
    if (PLAY_AFTER !== null) {
      // Home showed at its menu state's mark: PLAY that long after it, once it can still be pressed.
      await page.waitForFunction((ms) => performance.now() >= (window.__lt.marks['state:menu'] ?? 0) + ms && window.__bl.state() === 'menu' && !document.querySelector('[data-id="play"]')?.disabled, PLAY_AFTER, { timeout: 120000, polling: 20 });
    }
    const clickAt = await page.evaluate(() => Math.round(performance.now()));
    // A DOM click: at 907x510 main's Home lays RISE over PLAY (the compact layout is another branch's).
    await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('[data-id="play"]')).click());
    await page.waitForFunction(() => window.__bl.state() === 'live', null, { timeout: 180000, polling: 20 });
    const stopNow = await page.evaluate(() => performance.now());
    const out = await page.evaluate(() => {
      const ctx = window.__bl.ctx;
      let env = null;
      let mats = null;
      try {
        env = window.__bl.exec('environment.stats');
      } catch {}
      try {
        mats = window.__bl.exec('materials.stats');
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
  for (const [b, dist] of DISTS.entries()) {
    // Nobody playing on :3000 (this laptop hosts the live game): a load beside a player is no timing.
    await waitForQuiet(3000);
    // A browser of its own per cold load: a fresh profile, so neither the HTTP cache nor Chrome's
    // shader cache (per browser) remembers the previous run. The warm load reuses both.
    const browser = await chromium.launch({
      executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: true,
      args: ['--use-angle=d3d11', '--enable-gpu', '--autoplay-policy=no-user-gesture-required'],
    });
    const tag = TAGS[b] ? `${TAGS[b]} ` : '';
    try {
      const context = await browser.newContext({ viewport: { width: W, height: H } });
      await context.addInitScript(TIMELINE);
      results.push({ tag: TAGS[b], ...(await oneLoad(context, `${tag}cold ${i + 1}`, dist)) });
      if (WARM) {
        await sleep(1500);
        results.push({ tag: TAGS[b], ...(await oneLoad(context, `${tag}warm ${i + 1}`, dist)) });
      }
    } finally {
      await browser.close();
    }
    await sleep(1500);
  }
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
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)];
for (const tag of TAGS) {
  const rs = results.filter((r) => r.tag === tag);
  const play = rs.map((r) => r.live - r.click);
  const when = PLAY_AFTER === null ? 'as soon as it could be pressed' : `${PLAY_AFTER} ms after Home`;
  console.log(`${tag ? `${tag}: ` : ''}live ${rs.map((r) => s(r.live).trim()).join(' / ')} s; Home ${rs.map((r) => s(r.home).trim()).join(' / ')} s; PLAY ${when}, PLAY->live ${play.map((v) => s(v).trim()).join(' / ')} s (median ${s(med(play)).trim()}, worst ${s(Math.max(...play)).trim()})`);
}
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(results, null, 2));
