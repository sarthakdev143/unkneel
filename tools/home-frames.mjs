// Home's frames from the splash handover: every frame (rAF delta) from the moment the boot splash hands
// over to Home (index.html's __bootLand: the splash starts landing its mark on Home's) to --secs after,
// with the long animation frames behind each slow one (what ran, its forced layout, its render time).
// Each run is a cold load (a new browser profile: no HTTP cache, no IndexedDB, no GPU program cache)
// then a warm one (a reload in that profile), at ?quality=low and 1280x720 by default, in headless
// Chrome on the GPU (AGENTS.md rule 8), with the main thread slowed --throttle times (CDP
// Emulation.setCPUThrottlingRate; 1, the default, is this machine as it is). Also: when the backdrop
// world's build ended and when the flyover came in (its layer `is-on`), after Home.
//
// --profile samples the main thread's CPU (CDP Profiler) and names the busiest functions inside each
// frame over 50 ms: an attribution run (the profiler slows the page), not one to count.
// --trace <file> records one cold load's timeline (CDP tracing, devtools.timeline: open it in DevTools'
// Performance panel) and prints each main-thread task over 50 ms with what it ran.
//
// Its own server on --port (never 3000: the live game) with accounts on a temporary data folder
// (tools/portal-qa-server.mjs). Waits while anyone plays on :3000 before every load. A load counts only
// when it measured Home as players get it: nobody on :3000 at its end, the world asset used (not the
// mesher and bake run because its files came late), the fx sheets painted in their worker, and the
// backdrop's build ended inside the window; the others are printed as INVALID with the reason, with
// the machine's idle share over the load (other programs starve a load the heavy lock cannot see).
// --dist a,b --tag x,y loads several builds, interleaved run by run.
//
//   npx vite build && node tools/home-frames.mjs [--dist dist[,dist2]] [--tag name[,name2]] [--port 3182]
//       [--runs 6] [--secs 10] [--fly-wait 20] [--throttle 1] [--query "?quality=low"] [--json out.json]
//       [--cold-only] [--profile] [--trace out.json [--trace-kind warm]] [--shots dir] [--size 1280x720]
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, createWriteStream } from 'node:fs';
import { tmpdir, cpus } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { startQaServer, waitForQuiet, playersOn } from './portal-qa-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] !== undefined ? argv[at + 1] : fallback;
};
const flag = (name) => argv.includes(`--${name}`);
const PORT = Number(arg('port', 3182));
if (PORT === 3000 || PORT === 3100) throw new Error('never port 3000 (the live game) or 3100');
// --dist a,b --tag x,y: several builds, interleaved run by run (a before and an after on the same machine state).
const DISTS = String(arg('dist', join(ROOT, 'dist'))).split(',').map((d) => resolve(d));
const TAGS = String(arg('tag', DISTS.length > 1 ? DISTS.map((_, i) => `build${i + 1}`).join(',') : 'run')).split(',');
if (TAGS.length !== DISTS.length) throw new Error('--tag: one name per --dist');
const BUILDS = DISTS.map((d, i) => [d, TAGS[i]]);
/** How long after Home a load waits for the flyover, seconds (it may come after the frame window). */
const FLY_WAIT_S = Number(arg('fly-wait', 20));
/**
 * Before each load the machine must have been this idle (percent, over 4 s): other programs (a video
 * encode, a browser) starve a load the heavy lock cannot see. Waits up to --idle-wait minutes (2) for it,
 * then stops (exit 3) with what it has: wait for a quiet machine before taking the heavy turn.
 */
const MIN_IDLE = Number(arg('min-idle', 45));
const IDLE_WAIT_MIN = Number(arg('idle-wait', 2));
const RUNS = Number(arg('runs', 6));
const SECS = Number(arg('secs', 10));
const THROTTLE = Number(arg('throttle', 1));
const QUERY = arg('query', '?quality=low');
const [W, H] = String(arg('size', '1280x720')).split('x').map(Number);
const COLD_ONLY = flag('cold-only');
const PROFILE = flag('profile');
const TRACE = arg('trace', '');
/** --trace-kind cold|warm: which load of the first run the trace records (cold). */
const TRACE_KIND = arg('trace-kind', 'cold');
/** --trace-all: trace every load of that kind; its file (<trace>-<tag>-<run>.json) is kept only when a frame went over 120 ms. */
const TRACE_ALL = flag('trace-all');
const SHOTS = arg('shots', '');
const JSON_OUT = arg('json', '');
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs in the page before anything else: frames, long animation frames and the app's marks. */
const PROBE = () => {
  const P = (window.__hf = { frames: [], loaf: [], marks: [], landAt: 0, menuAt: 0, mountedAt: 0 });
  let last = 0;
  const loop = (t) => {
    if (last) P.frames.push([last, t - last]);
    last = t;
    // Home shown: the first frame after the splash began to hand over.
    if (P.landAt && !P.menuAt && t >= P.landAt) {
      P.menuAt = t;
      P.marks.push([t, 'menu']);
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.duration < 50) continue;
        P.loaf.push({
          t: e.startTime,
          d: e.duration,
          block: e.blockingDuration || 0,
          render: e.renderStart ? e.startTime + e.duration - e.renderStart : 0,
          style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
          scripts: (e.scripts || [])
            .filter((s) => s.duration >= 5)
            .map((s) => `${s.invoker}|${(s.sourceURL || '').split('/').pop()}:${s.sourceCharPosition}|${s.sourceFunctionName}|${Math.round(s.duration)}${s.forcedStyleAndLayoutDuration > 3 ? ' L' + Math.round(s.forcedStyleAndLayoutDuration) : ''}`),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    // no LoAF in this browser: frames only
  }
  const mark = (name) => P.marks.push([performance.now(), name]);
  const once = (name) => !P.marks.some((m) => m[1] === name) && mark(name);
  // Program logs read (three does at a program's first use): when, how long the call waited, which program.
  window.__hfLogs = [];
  try {
    const proto = WebGL2RenderingContext.prototype;
    const read = proto.getProgramInfoLog;
    proto.getProgramInfoLog = function (program) {
      const t = performance.now();
      const out = read.call(this, program);
      const ms = performance.now() - t;
      if (ms > 5) window.__hfLogs.push([t, ms, program]);
      return out;
    };
  } catch {
    // no WebGL2 here
  }
  setInterval(() => {
    try {
      const app = window.__bl?.ctx?.app;
      // The programs the renderer has when the world is announced (WORLD_LOADED): any made after it were
      // compiled in a frame (the backdrop's warm frames should make none).
      const events = window.__bl?.ctx?.events;
      if (events && !P.watching) {
        P.watching = true;
        const names = () => (window.__bl.ctx.engine?.renderer?.info?.programs || []).map((p) => p.name || p.cacheKey.slice(0, 30));
        events.on('world:loaded', () => {
          P.programsAtWorld = names();
          mark('world:loaded');
        });
        P.programsNow = names;
      }
      const s = app?.getState?.();
      if (s && s !== P.state) mark(`state:${(P.state = s)}`);
      const w = !!app?.isBuildingWorld?.();
      if (w !== !!P.building) {
        P.building = w;
        mark(w ? 'build:start' : 'build:end');
      }
    } catch {
      // the app is not up yet
    }
  }, 10);
  const seen = new WeakSet();
  const mo = new MutationObserver(() => {
    if (!P.mountedAt && document.querySelector('.sh-home')) {
      P.mountedAt = performance.now();
      mark('home:mounted');
    }
    const sp = document.getElementById('boot-splash');
    if (!P.landAt && P.mountedAt && (!sp || sp.classList.contains('is-landing') || sp.classList.contains('is-leaving'))) {
      P.landAt = performance.now();
      mark('splash:land');
    }
    if (!sp && P.landAt) once('splash:gone');
    const fly = document.querySelector('.sh-menu .sh-flyover');
    const v = fly?.querySelector('video');
    if (v && !seen.has(v)) {
      seen.add(v);
      mark('video:created');
      for (const ev of ['canplaythrough', 'playing']) v.addEventListener(ev, () => mark(`video:${ev}`), { once: true });
    }
    if (fly?.classList.contains('is-on')) once('fly:is-on');
  });
  // Web fonts as they finish loading (a face that arrives late restyles every text it sets).
  try {
    document.fonts.addEventListener('loadingdone', (e) => mark(`fonts:${e.fontfaces.map((f) => `${f.family.replace(/"/g, '')} ${f.weight}`).join('+')}`));
  } catch {
    // no FontFaceSet events
  }
  const start = () => mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start);
};

/** One load's numbers: frames in [handover, handover + secs]. */
function summarise(P, secs) {
  const from = P.landAt;
  const to = from + secs * 1000;
  // A frame counts when any of it falls in the window (the one in flight at the handover included).
  const fr = P.frames.filter(([t, d]) => t + d > from && t < to);
  const d = fr.map((f) => f[1]);
  const sorted = [...d].sort((a, b) => a - b);
  const q = (x) => +(sorted[Math.min(sorted.length - 1, Math.floor(x * sorted.length))] ?? 0).toFixed(1);
  const at = (name) => {
    const m = P.marks.find((x) => x[1] === name && x[0] >= from - 2000);
    return m ? Math.round(m[0] - P.menuAt) : null;
  };
  return {
    landAt: Math.round(from),
    menuAt: Math.round(P.menuAt),
    frames: d.length,
    p50: q(0.5),
    p95: q(0.95),
    max: +(sorted[sorted.length - 1] ?? 0).toFixed(1),
    over50: d.filter((x) => x > 50).length,
    over100: d.filter((x) => x > 100).length,
    over120: d.filter((x) => x > 120).length,
    over250: d.filter((x) => x > 250).length,
    buildEnd: at('build:end'),
    flyOn: at('fly:is-on'),
    // From the navigation: the menu state (Home in, under the splash until the hand-over) and the hand-over.
    stateMenuAbs: Math.round(P.marks.find((m) => m[1] === 'state:menu')?.[0] ?? NaN),
    long: fr.filter((f) => f[1] > 50).map(([t, dd]) => [Math.round(t - from), Math.round(dd)]),
    marks: P.marks.filter((m) => m[0] >= from - 3000).map(([t, n]) => `${n}@${Math.round(t - from)}`),
    loaf: P.loaf.filter((l) => l.t + l.d >= from && l.t < to).map((l) => ({ ...l, t: Math.round(l.t - from), d: Math.round(l.d), block: Math.round(l.block), render: Math.round(l.render), style: Math.round(l.style) })),
  };
}

/** The CPU profile's self time per function inside each [start, end] window of page time (ms). */
function attribute(profile, windows, pageNowMs, profNowUs) {
  const offsetUs = profNowUs - pageNowMs * 1000;
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const name = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
  const out = windows.map(() => new Map());
  let t = profile.startTime;
  for (let i = 0; i < profile.samples.length; i++) {
    t += profile.timeDeltas[i];
    const n = byId.get(profile.samples[i]);
    if (n.callFrame.functionName === '(idle)') continue;
    const dt = (profile.timeDeltas[i + 1] ?? 0) / 1000;
    const ms = (t - offsetUs) / 1000;
    windows.forEach(([a, b], k) => {
      if (ms >= a && ms <= b) out[k].set(name(n), (out[k].get(name(n)) || 0) + dt);
    });
  }
  return out.map((m) => [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => `${v.toFixed(0)}ms ${k}`));
}

/** Main-thread tasks over 50 ms in a trace, with what ran in each (its top-level children). */
function traceTasks(events, fromUs, toUs) {
  const mains = new Set(events.filter((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain').map((e) => `${e.pid}:${e.tid}`));
  const tasks = events.filter((e) => e.ph === 'X' && e.name === 'ThreadControllerImpl::RunTask' && mains.has(`${e.pid}:${e.tid}`) && e.dur > 50000 && e.ts >= fromUs && e.ts <= toUs);
  const kids = events.filter((e) => e.ph === 'X' && mains.has(`${e.pid}:${e.tid}`) && e.dur > 3000 && e.name !== 'RunTask' && e.name !== 'ThreadControllerImpl::RunTask');
  return tasks.map((task) => {
    const inside = kids.filter((k) => k.pid === task.pid && k.tid === task.tid && k.ts >= task.ts && k.ts + k.dur <= task.ts + task.dur + 1);
    const label = (k) => {
      const d = k.args?.data || {};
      const what = d.functionName || d.url?.split('/').pop() || d.type || d.frame || '';
      return `${k.name}${what ? `(${what})` : ''} ${Math.round(k.dur / 1000)}`;
    };
    return { at: task.ts, ms: Math.round(task.dur / 1000), what: inside.sort((a, b) => b.dur - a.dur).slice(0, 10).map(label) };
  });
}

/**
 * What each long frame [from, to] (trace microseconds) held, thread by thread: the renderer's main
 * thread, the GPU process's main thread and the compositor, each with its busy ms (top-level tasks)
 * and its heaviest events. A long frame whose main thread was idle (a LoAF with no script) shows
 * here what kept the frame from being drawn.
 */
function traceFrames(events, windows) {
  // A name, or a prefix ending in * (CompositorTileWorker1, 2, ...).
  const named = (n) => new Set(events.filter((e) => e.name === 'thread_name' && (n.endsWith('*') ? String(e.args?.name).startsWith(n.slice(0, -1)) : e.args?.name === n)).map((e) => `${e.pid}:${e.tid}`));
  const threads = { main: named('CrRendererMain'), gpu: named('CrGpuMain'), compositor: named('Compositor'), raster: named('CompositorTileWorker*'), viz: named('VizCompositorThread') };
  // A task is traced as RunTask and again as ThreadControllerImpl::RunTask inside it: count one.
  const top = (e) => e.name === 'ThreadControllerImpl::RunTask' || e.name === 'ThreadPool_RunTask';
const wrap = (e) => e.name === 'RunTask' || top(e);
  return windows.map(([a, b]) => {
    const out = {};
    for (const [k, set] of Object.entries(threads)) {
      const evs = events.filter((e) => e.ph === 'X' && set.has(`${e.pid}:${e.tid}`) && e.ts < b && e.ts + (e.dur || 0) > a);
      const clip = (e) => Math.min(b, e.ts + e.dur) - Math.max(a, e.ts);
      const busy = evs.filter(top).reduce((t, e) => t + clip(e), 0);
      const by = new Map();
      for (const e of evs) {
        if (wrap(e) || (e.dur || 0) < 2000) continue;
        const d = e.args?.data || {};
        const what = d.functionName || d.url?.split('/').pop() || '';
        const key = `${e.name}${what ? `(${what})` : ''}`;
        // Wall time in the window, and thread (CPU) time: a wall far over its thread time waited.
        const was = by.get(key) || [0, 0];
        by.set(key, [was[0] + clip(e), was[1] + (e.tdur ?? e.dur ?? 0)]);
      }
      out[k] = `${Math.round(busy / 1000)} ms busy: ${[...by.entries()].sort((x, y) => y[1][0] - x[1][0]).slice(0, 8).map(([n, [us, tus]]) => `${n} ${Math.round(us / 1000)}/${Math.round(tus / 1000)}cpu`).join(', ')}`;
    }
    return out;
  });
}

function busyNow() {
  try {
    return process.platform === 'win32' ? playersOn(execFileSync('netstat', ['-ano'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }).toString(), 3000) : [];
  } catch {
    return ['netstat failed'];
  }
}

/** The machine's idle share since `from` (os.cpus() times): a load that other programs starved shows here. */
const cpuTimes = () => cpus().reduce((t, c) => ({ idle: t.idle + c.times.idle, all: t.all + Object.values(c.times).reduce((x, y) => x + y, 0) }), { idle: 0, all: 0 });
const idleSince = (from) => {
  const to = cpuTimes();
  return to.all > from.all ? Math.round((100 * (to.idle - from.idle)) / (to.all - from.all)) : null;
};

/** Waits until the machine was MIN_IDLE % idle over 4 s (at most IDLE_WAIT_MIN minutes); the idle share it saw. */
async function waitForIdle() {
  const end = Date.now() + IDLE_WAIT_MIN * 60000;
  let told = false;
  for (;;) {
    const from = cpuTimes();
    await sleep(4000);
    const idle = idleSince(from);
    if (idle >= MIN_IDLE) return idle;
    if (Date.now() > end) return null;
    if (!told) console.log(`  the machine is ${idle}% idle (other programs): waiting for ${MIN_IDLE}%`);
    told = true;
  }
}

/** Why a load says nothing about Home's frames (empty: it counts). */
function invalid(s) {
  const why = [];
  if (s.busy.length) why.push(':3000 had players');
  if (s.idleBefore !== null && s.idleBefore < MIN_IDLE) why.push(`machine only ${s.idleBefore}% idle before the load`);
  if (s.world?.asset !== 'used') why.push(`world asset ${s.world?.asset ?? '?'}`);
  if (s.sheets !== 'worker') why.push(`fx sheets ${s.sheets ?? '?'}`);
  if (s.buildEnd === null) why.push('the build did not end in the window');
  // The sound bank's worker gave up on (its 5 s watchdog) and the catalogue synthesised on the main thread: a starved machine.
  if (s.audio && s.audio.unlocked && s.audio.worker === false) why.push('the audio bank fell back to the main thread');
  return why;
}

const results = [];
let stopped = false;
for (let run = 0; run < RUNS && !stopped; run++) {
  // Interleaved: each run loads every build in turn, so they share the machine's state.
  for (const [dist, tag] of BUILDS) {
    if (stopped) break;
    await waitForQuiet(3000);
    const qa = await startQaServer({ port: PORT, accounts: true, distDir: dist });
    const profileDir = mkdtempSync(join(tmpdir(), 'unkneel-hf-'));
    const context = await chromium.launchPersistentContext(profileDir, {
      executablePath: CHROME,
      headless: true,
      viewport: { width: W, height: H },
      args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'],
    });
    try {
      await context.addInitScript(PROBE);
      const page = context.pages()[0] || (await context.newPage());
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const cdp = await context.newCDPSession(page);
      if (THROTTLE > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
      for (const kind of COLD_ONLY ? ['cold'] : ['cold', 'warm']) {
        await waitForQuiet(3000);
        const idleBefore = await waitForIdle();
        if (idleBefore === null) {
          console.log(`the machine never reached ${MIN_IDLE}% idle in ${IDLE_WAIT_MIN} min: stopping here`);
          stopped = true;
          break;
        }
        const tracing = TRACE && (run === 0 || TRACE_ALL) && kind === TRACE_KIND;
        let traceChunks = null;
        if (tracing) {
          traceChunks = [];
          cdp.on('Tracing.dataCollected', (p) => traceChunks.push(...p.value));
          await cdp.send('Tracing.start', { categories: 'cc,devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame,toplevel,v8.execute,blink.user_timing,gpu,media,disabled-by-default-v8.cpu_profiler', transferMode: 'ReportEvents' });
        }
        if (PROFILE) {
          await cdp.send('Profiler.enable');
          await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
          await cdp.send('Profiler.start');
        }
        const cpu0 = cpuTimes();
        const url = `http://127.0.0.1:${PORT}/${QUERY}`;
        if (kind === 'cold') await page.goto(url);
        else await page.reload();
        await page.waitForFunction(() => window.__hf && window.__hf.menuAt > 0, null, { timeout: 180000, polling: 50 });
        if (SHOTS) {
          mkdirSync(SHOTS, { recursive: true });
          for (const ms of [300, 2000, 5000, 9500]) {
            const wait = await page.evaluate((m) => window.__hf.landAt + m - performance.now(), ms);
            if (wait > 0) await sleep(wait);
            await page.screenshot({ path: join(SHOTS, `${tag}-${run + 1}-${kind}-${ms}ms.png`) });
          }
        }
        const left = await page.evaluate((s) => window.__hf.landAt + s * 1000 - performance.now(), SECS);
        await sleep(Math.max(0, left + 300));
        const idle = idleSince(cpu0);
        const P = await page.evaluate(() => window.__hf);
        const s = summarise(P, SECS);
        s.idle = idle;
        s.idleBefore = idleBefore;
        s.world = await page.evaluate(() => {
          try {
            const b = window.__bl.exec('environment.stats');
            return b && { map: b.map, buildMs: b.buildMs, longestSliceMs: b.longestSliceMs, longestSliceIn: b.longestSliceIn, phases: b.phases, busyMs: b.busyMs, asset: b.asset, overruns: b.overruns, decalPaint: b.decals?.paint ?? null };
          } catch (e) {
            return String(e);
          }
        });
        s.programs = await page.evaluate(() => {
          const at = window.__hf.programsAtWorld;
          if (!at) return null;
          const now = window.__hf.programsNow();
          const before = new Map();
          for (const n of at) before.set(n, (before.get(n) || 0) + 1);
          const added = [];
          for (const n of now) {
            if (before.get(n)) before.set(n, before.get(n) - 1);
            else added.push(n);
          }
          return { atWorld: at.length, now: now.length, added };
        });
        // Each program log read over 5 ms: ms after the handover, its wait, and the three program it was.
        s.slowLogs = await page.evaluate((from) => {
          const progs = window.__bl?.ctx?.engine?.renderer?.info?.programs || [];
          return window.__hfLogs.map(([t, ms, gl]) => `${Math.round(t - from)}+${Math.round(ms)} ${progs.find((p) => p.program === gl)?.name || '?'}`);
        }, s.landAt);
        s.audio = await page.evaluate(() => {
          try {
            const a = window.__bl.exec('audio.stats');
            return a ? { unlocked: a.unlocked, worker: a.bank?.worker ?? null, startedMs: a.bank?.startedMs ?? null, ready: a.bank?.ready, total: a.bank?.total } : null;
          } catch {
            return null;
          }
        });
        s.sheets = await page.evaluate(() => {
          try {
            return window.__bl.exec('fx.stats')?.sheets ?? null;
          } catch {
            return null;
          }
        });
        // The world asset's files, the fonts and the style sheets: when each was asked for and in, ms after the handover.
        s.files = await page.evaluate((from) => performance.getEntriesByType('resource').filter((e) => /\.(gzbin|woff2|css)$/.test(e.name.split('?')[0])).map((e) => `${e.name.split('/').pop().replace(/-[0-9a-f]{10}\.gzbin$/, '')} ${Math.round(e.startTime - from)}..${Math.round(e.responseEnd - from)} (${e.transferSize} B)`), s.landAt);
        if (PROFILE) {
          const pageNow = await page.evaluate(() => performance.now());
          const { profile } = await cdp.send('Profiler.stop');
          // The profile's clock at its end is the page's clock now, near enough (a few ms of round trip).
          const windows = s.long.map(([t, d]) => [s.landAt + t - 5, s.landAt + t + d + 5]);
          s.profile = attribute(profile, windows, pageNow, profile.endTime);
        }
        if (tracing) {
          const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
          await cdp.send('Tracing.end');
          await done;
          if (!TRACE_ALL || s.long.some(([, d]) => d > 120)) {
            const file = createWriteStream(TRACE_ALL ? TRACE.replace(/\.json$/, `-${tag}-${run + 1}.json`) : TRACE);
            file.write('{"traceEvents":[\n');
            traceChunks.forEach((e, i) => file.write(`${i ? ',\n' : ''}${JSON.stringify(e)}`));
            file.write('\n]}\n');
            await new Promise((r) => file.end(r));
          }
          // The page's clock in trace microseconds: the navigation's start is the page's 0.
          const nav = traceChunks.find((e) => e.name === 'navigationStart' && e.args?.data?.isLoadingMainFrame) || traceChunks.find((e) => e.name === 'navigationStart');
          const base = nav ? nav.ts : 0;
          s.trace = traceTasks(traceChunks, base + (s.landAt - 2000) * 1000, base + (s.landAt + SECS * 1000) * 1000).map((x) => ({ ...x, at: Math.round((x.at - base) / 1000 - s.landAt) }));
          s.traceFrames = traceFrames(traceChunks, s.long.map(([t, d]) => [base + (s.landAt + t) * 1000, base + (s.landAt + t + d) * 1000]));
        }
        // The flyover may come after the window: wait for it up to FLY_WAIT_S after Home.
        if (s.flyOn === null) {
          await page.waitForFunction((w) => window.__hf.marks.some((m) => m[1] === 'fly:is-on') || performance.now() > window.__hf.menuAt + w * 1000, FLY_WAIT_S, { timeout: FLY_WAIT_S * 1000 + 5000, polling: 100 }).catch(() => {});
          const fly = await page.evaluate(() => window.__hf.marks.find((m) => m[1] === 'fly:is-on'));
          s.flyOn = fly ? Math.round(fly[0] - s.menuAt) : null;
        }
        if (s.buildEnd === null) {
          const end = await page.evaluate(() => window.__hf.marks.find((m) => m[1] === 'build:end' && m[0] > window.__hf.landAt));
          s.buildEndLate = end ? Math.round(end[0] - s.menuAt) : null;
        }
        s.busy = busyNow();
        s.errors = errors.splice(0);
        s.invalid = invalid(s);
        results.push({ tag, run: run + 1, kind, throttle: THROTTLE, ...s });
        console.log(
          `${tag} ${run + 1} ${kind} (x${THROTTLE}, machine idle ${s.idleBefore}% before, ${s.idle}% during): Home ${s.menuAt} ms; ${SECS} s from the handover: ${s.frames} frames, p50 ${s.p50}, p95 ${s.p95}, max ${s.max}, >50 ${s.over50}, >100 ${s.over100}, >120 ${s.over120}, >250 ${s.over250}; build end ${s.buildEnd ?? `(${s.buildEndLate})`} ms, flyover ${s.flyOn} ms after Home${s.invalid.length ? `  INVALID: ${s.invalid.join(', ')}` : ''}`,
        );
        console.log(`  long frames (ms after the handover+length): ${s.long.map(([t, d]) => `${t}+${d}`).join(', ')}`);
        console.log(`  marks: ${s.marks.join(', ')}`);
        console.log(`  world asset files: ${s.files.join('; ')}; fx sheets ${s.sheets}; audio ${JSON.stringify(s.audio)}`);
        if (s.slowLogs?.length) console.log(`  slow program log reads (first uses): ${s.slowLogs.join(', ')}`);
        if (s.programs) console.log(`  programs: ${s.programs.atWorld} at WORLD_LOADED, ${s.programs.now} now; made after it: ${s.programs.added.length} ${s.programs.added.slice(0, 12).join(', ')}`);
        if (s.world && typeof s.world === 'object') {
          console.log(`  world ${s.world.map} (asset ${s.world.asset}): build ${s.world.buildMs} ms, longest slice ${s.world.longestSliceMs} (${s.world.longestSliceIn}); ${s.world.phases?.map(([n, ms]) => `${n} ${ms}`).join(' | ')}`);
          console.log(`  overruns: ${(s.world.overruns || []).map((o) => `${o.stage} ${o.ms}`).join(', ')}; decal atlas painted ${JSON.stringify(s.world.decalPaint)}`);
        }
        for (const l of s.loaf) console.log(`  loaf ${l.t}+${l.d} block ${l.block} render ${l.render} style ${l.style}: ${l.scripts.join(' ; ')}`);
        if (s.profile) s.long.forEach(([t, d], k) => console.log(`  profile ${t}+${d}: ${s.profile[k].join(' ; ')}`));
        if (s.trace) for (const x of s.trace) console.log(`  task ${x.at}+${x.ms}: ${x.what.join(' ; ')}`);
        if (s.traceFrames) s.long.forEach(([t, d], k) => d > 100 && console.log(`  frame ${t}+${d}: main ${s.traceFrames[k].main} | gpu ${s.traceFrames[k].gpu} | compositor ${s.traceFrames[k].compositor} | raster ${s.traceFrames[k].raster} | viz ${s.traceFrames[k].viz}`));
        if (s.errors.length) console.log(`  page errors: ${s.errors.slice(0, 4).join(' | ')}`);
      }
    } finally {
      await context.close().catch(() => {});
      await qa.close();
      try {
        rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Chrome may still hold a file: the temp folder keeps it
      }
    }
  }
}

// The summary: per build and kind, over the valid loads: the worst frame, the counts, Home and the flyover.
const med = (a) => {
  const s = a.filter((x) => x !== null && x !== undefined).sort((x, y) => x - y);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};
for (const [, tag] of BUILDS) {
  for (const kind of COLD_ONLY ? ['cold'] : ['cold', 'warm']) {
    const all = results.filter((r) => r.tag === tag && r.kind === kind);
    const rs = all.filter((r) => r.invalid.length === 0);
    if (!all.length) continue;
    const col = (k) => rs.map((r) => r[k]);
    const abs = (k) => rs.map((r) => (r[k] === null ? null : r.menuAt + r[k]));
    const sum = (k) => col(k).reduce((a, b) => a + (b ?? 0), 0);
    console.log(
      `${tag} ${kind} x${THROTTLE}: ${rs.length} valid of ${all.length}; max frame ${rs.length ? Math.max(...col('max')) : '-'} (median ${med(col('max'))}); >50 total ${sum('over50')} (${col('over50').join('/')}); >100 ${sum('over100')}; >120 ${sum('over120')} (${col('over120').join('/')}); >250 ${sum('over250')}; from the navigation: menu state ${col('stateMenuAbs').join('/')} (median ${med(col('stateMenuAbs'))}), Home shown ${col('menuAt').join('/')} (median ${med(col('menuAt'))}), build end ${abs('buildEnd').join('/')} (median ${med(abs('buildEnd'))}), flyover ${abs('flyOn').join('/')} (median ${med(abs('flyOn'))}) ms; flyover ${col('flyOn').join('/')} ms after Home shown`,
    );
  }
}
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(results, null, 1));
process.exit(stopped ? 3 : 0);
