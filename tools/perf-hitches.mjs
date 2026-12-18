// Frame hitches in a real Chrome (headless, with the GPU): the worst frame after each player action,
// the long animation frames behind it (what ran: scripts, forced layout, style, paint) and, with
// --profile, the main thread's CPU profile of the window (self time by function).
//   node tools/perf-hitches.mjs http://localhost:3141 <scenario> [--headed] [--profile] [--map=drydock]
// Scenarios:
//   ultra-menu   Home, then the Ultra preset (from the auto preset this GPU starts on)
//   ultra-match  a bot match, then the Ultra preset
//   pause        a bot match, then Pause opened (Esc) three times
//   session      boot -> Home -> PLAY -> first shot, first kill, scoreboard, Loadout, Pause, death and
//                respawn, the end of the match (ended from the server side) and the Debrief; the local
//                player driven by ?botplay. Runs its own server in this process (--port=, default 3143).
//   boot         boot to Home with the menu's backdrop world built
// Needs a running build (PORT=31xx npm run play; never 3000, the live game) except for session. Its own
// browser profile: nothing of the player's.
//
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the boot/state waits and the page's
// actionability defaults (software defaults to 3; a GPU is unchanged). The measured windows and the
// pacing sleeps stay raw: they are the measurement.
import { bootToolServer } from './lib/bootServer.mjs';
import { flagEq, flag } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { endMatchNow } from './lib/endMatch.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const args = process.argv.slice(2);
const scenario = (() => {
  // --slow N takes a space-separated value (argv.mjs flag()): skip it, not the scenario.
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--slow' && args[i + 1] !== undefined && !args[i + 1].startsWith('--')) { i++; continue; }
    if (!args[i].startsWith('-') && !/^https?:/.test(args[i])) return args[i];
  }
  return 'ultra-menu';
})();
const port = Number(flagEq(args, 'port', '3143'));
if (port === 3000) throw new Error('never port 3000: the live game runs there');
/** The session's own server (it ends the match from the server side). */
let server = null;
if (scenario === 'session') {
  const { startServer } = await import('../server/index.js');
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  server = await bootToolServer({ port, distDir: resolve(root, 'dist') });
}
const base = server ? `http://127.0.0.1:${port}` : args.find((a) => /^https?:/.test(a)) || 'http://localhost:3141';
const headed = args.includes('--headed');
const profiling = args.includes('--profile');
const map = flagEq(args, 'map', 'drydock');
/** A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on a frame: the boot/state waits scale there only. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(args, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: chromePath(), headless: !headed, args: [...glArgs(), '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
// Playwright's 30 s actionability/read budget is a GPU figure; a software page answers late.
page.setDefaultTimeout(waitMs(30000));
page.setDefaultNavigationTimeout(waitMs(120000));
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => {
  const H = (window.__hitch = { frames: [], loaf: [], marks: [] });
  let last = 0;
  const tick = (t) => {
    if (last) H.frames.push(last, t - last);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  H.mark = (name) => H.marks.push([name, performance.now()]);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        H.loaf.push({
          start: e.startTime,
          dur: e.duration,
          render: e.renderStart ? e.startTime + e.duration - e.renderStart : 0,
          style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
          scripts: e.scripts.map((s) => ({ inv: s.invoker, src: `${(s.sourceURL || '').split('/').pop()}:${s.sourceFunctionName || ''}@${s.sourceCharPosition}`, dur: Math.round(s.duration), forced: Math.round(s.forcedStyleAndLayoutDuration) })),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    // no LoAF in this browser: frames only
  }
});

const cdp = await page.context().newCDPSession(page);
const state = () => page.evaluate(() => window.__unkneel?.ctx?.app?.getState?.());
const waitState = (list, timeout = 180000) => page.waitForFunction((l) => l.includes(window.__unkneel?.ctx?.app?.getState?.()), list, { timeout: waitMs(timeout), polling: 100 });
const mark = (name) => page.evaluate((n) => window.__hitch.mark(n), name);
const report = [];

/** CPU profile of fn's window: self ms per function, and the busiest contiguous stretch of it. */
async function profiled(label, fn) {
  if (!profiling) return fn();
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
  await cdp.send('Profiler.start');
  // Starting the profiler stalls the page (code logging, deopts): let that pass before the action.
  await sleep(1500);
  const out = await fn();
  const { profile } = await cdp.send('Profiler.stop');
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const name = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
  // The longest run of samples with no idle between them: the long task.
  let t = profile.startTime;
  const samples = profile.samples.map((id, i) => {
    t += profile.timeDeltas[i];
    return { id, t };
  });
  const idle = (s) => byId.get(s.id).callFrame.functionName === '(idle)';
  let best = [0, 0];
  let from = -1;
  for (let i = 0; i <= samples.length; i++) {
    if (i < samples.length && !idle(samples[i])) {
      if (from < 0) from = i;
    } else if (from >= 0) {
      if (samples[i - 1].t - samples[from].t > samples[best[1]]?.t - samples[best[0]]?.t || best[1] === 0) best = [from, i - 1];
      from = -1;
    }
  }
  const self = new Map();
  const parentOf = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parentOf.set(c, n.id);
  const incl = new Map();
  for (let i = best[0]; i <= best[1]; i++) {
    const dt = (samples[i + 1]?.t ?? samples[i].t) - samples[i].t;
    const n = byId.get(samples[i].id);
    self.set(name(n), (self.get(name(n)) || 0) + dt);
    const seen = new Set();
    for (let id = samples[i].id; id; id = parentOf.get(id)) {
      const k = name(byId.get(id));
      if (seen.has(k)) continue;
      seen.add(k);
      incl.set(k, (incl.get(k) || 0) + dt);
    }
  }
  const ms = (samples[best[1]]?.t - samples[best[0]]?.t) / 1000;
  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `    ${(v / 1000).toFixed(1).padStart(7)} ms  ${k}`);
  report.push(`  [${label}] busiest stretch ${ms.toFixed(0)} ms; self time:`, ...top(self, 22), `  inclusive:`, ...top(incl, 30));
  return out;
}

/** The worst frame (rAF delta) and the long animation frames in [mark, mark + ms]. */
async function window_(name, ms, from) {
  const r = await page.evaluate(
    async ([n, span, start]) => {
      // A frame still being drawn is recorded by the next one.
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const H = window.__hitch;
      const at = start ?? [...H.marks].reverse().find((m) => m[0] === n)?.[1] ?? 0;
      let worst = 0;
      let over = 0;
      const top = [];
      for (let i = 0; i < H.frames.length; i += 2) {
        const end = H.frames[i] + H.frames[i + 1];
        if (end < at || H.frames[i] > at + span) continue;
        worst = Math.max(worst, H.frames[i + 1]);
        if (H.frames[i + 1] > 50) over++;
        if (H.frames[i + 1] > 34) top.push(`${Math.round(H.frames[i + 1])}@+${Math.round(H.frames[i] - at)}`);
      }
      const loafs = H.loaf.filter((l) => l.start + l.dur >= at && l.start <= at + span && l.dur > 50);
      return { worst, over, loafs, top: top.sort((a, b) => parseInt(b) - parseInt(a)).slice(0, 10) };
    },
    [name, ms, from ?? null],
  );
  report.push(`${name}: worst frame ${r.worst.toFixed(0)} ms, ${r.over} frames over 50 ms; over 34 ms (ms@+t): ${r.top.join(' ')}`);
  for (const l of r.loafs.sort((a, b) => b.dur - a.dur).slice(0, 4)) {
    const scripts = l.scripts.sort((a, b) => b.dur - a.dur).slice(0, 4).map((s) => `${s.inv} ${s.src} ${s.dur}ms${s.forced ? ` (forced layout ${s.forced})` : ''}`);
    report.push(`  LoAF ${l.dur.toFixed(0)} ms (render ${l.render.toFixed(0)}, style+layout ${l.style.toFixed(0)}): ${scripts.join(' | ')}`);
  }
  return r;
}

async function act(name, fn, span = 3000) {
  await profiled(name, async () => {
    await mark(name);
    await fn();
    await sleep(span);
  });
  return window_(name, span + 200);
}

/** Pick Ultra as the Settings page does, then wait until it is in force (the engine prepares it first). */
async function pickUltra() {
  const t0 = Date.now();
  await page.evaluate(() => window.__unkneel.ctx.settings.set('quality', 'ultra'));
  await page.waitForFunction(() => window.__unkneel.ctx.engine.getQuality().preset === 'ultra', null, { timeout: waitMs(300000), polling: 250 });
  await mark('ultra in force');
  report.push(`  Ultra in force ${((Date.now() - t0) / 1000).toFixed(1)} s after the pick`);
}

const quietCheck = async () => {
  const q = await page.evaluate(() => {
    const e = window.__unkneel.ctx.engine;
    const gl = e.renderer.getContext();
    return { ...e.getQuality(), parallel: !!gl.getExtension('KHR_parallel_shader_compile'), programs: e.renderer.info.programs?.length, map: window.__unkneel.ctx.app.getLoadedMapId?.() };
  });
  report.push(`preset ${q.preset} (auto ${q.auto}), pixel ratio ${q.pixelRatio}, programs ${q.programs}, KHR_parallel_shader_compile ${q.parallel}, map ${q.map}`);
};

async function home() {
  await page.goto(`${base}/?mute=1`);
  await waitState(['menu']);
  await mark('home');
  // The menu's backdrop world builds in the background: measure what comes after it.
  await page.waitForFunction(() => window.__unkneel.ctx.app.getLoadedMapId?.() != null, null, { timeout: waitMs(180000), polling: 250 });
  await sleep(4000);
  await window_('home', 60000);
}

async function botMatch() {
  await page.goto(`${base}/?mute=1&autoplay=1&botplay=1&map=${map}&bots=5`);
  await waitState(['preround', 'live']);
  await sleep(10000);
}

try {
if (scenario === 'boot') {
  await profiled('boot to Home, backdrop built', async () => {
    await page.goto(`${base}/?mute=1`);
    await waitState(['menu']);
    await mark('home');
    await page.waitForFunction(() => window.__unkneel.ctx.app.getLoadedMapId?.() != null, null, { timeout: waitMs(180000), polling: 250 });
    await sleep(4000);
  });
  await window_('home', 60000);
  await quietCheck();
} else if (scenario === 'ultra-menu') {
  await home();
  await quietCheck();
  await act('ultra preset (menu)', () => pickUltra(), 3000);
  await window_('ultra in force', 3000);
  await quietCheck();
} else if (scenario === 'ultra-match') {
  await botMatch();
  await quietCheck();
  await act('ultra preset (match)', () => pickUltra(), 3000);
  await window_('ultra in force', 3000);
  await quietCheck();
} else if (scenario === 'pause') {
  await botMatch();
  await quietCheck();
  for (let i = 1; i <= 3; i++) {
    await act(`pause open #${i}`, () => page.keyboard.press('Escape'), 1500);
    await page.keyboard.press('Escape');
    await sleep(1500);
  }
} else if (scenario === 'session') {
  await session();
}
} finally {
  const errs = await page.evaluate(() => window.__unkneel?.errors?.map?.((e) => `${e.source}: ${e.message}`) || []).catch(() => []);
  console.log(report.join('\n'));
  if (errs.length || errors.length) console.log(`errors: ${[...errs, ...errors].slice(0, 8).join(' | ')}`);
  await browser.close();
  if (server) await server.close?.();
}

/** A normal session, start to Debrief. */
async function session() {
  await page.goto(`${base}/?mute=1&botplay=1`);
  await waitState(['menu']);
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: waitMs(60000) });
  await page.waitForFunction(() => window.__unkneel.ctx.app.getLoadedMapId?.() != null, null, { timeout: waitMs(180000), polling: 250 });
  await sleep(3000);
  await window_('boot to Home (backdrop built)', 1e9, 0);
  await page.evaluate(() => {
    const H = window.__hitch;
    H.seen = { fire: 0, death: 0, kill: 0, died: 0, spawn: 0 };
    const bl = window.__unkneel;
    const on = (ev, key, pred = () => true) =>
      bl.ctx.events.on(ev, (p) => {
        if (!pred(p)) return;
        H.seen[key]++;
        if (H.seen[key] === 1) H.mark(`first ${key}`);
      });
    on('local:fire', 'fire');
    // Anyone's first death: the first corpse, killfeed row and death sound of the session.
    on('player:died', 'death');
    on('player:died', 'kill', (p) => !p.local && p.killerId === bl.ctx.game.getLocalId());
    on('local:died', 'died');
    on('local:spawned', 'spawn', () => H.seen.died > 0);
  });
  const seen = () => page.evaluate(() => window.__hitch.seen);
  await act('home to match', async () => {
    await page.click('[data-id="play"]');
    await waitState(['preround', 'live']);
  }, 5000);
  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  await waitState(['live'], 120000);
  for (let i = 0; i < 180 && (await seen()).kill === 0; i++) await sleep(1000);
  report.push(`events so far: ${JSON.stringify(await seen())}`);
  await window_('first fire', 1500);
  await window_('first death', 2000);
  if ((await seen()).kill > 0) await window_('first kill', 2000);
  const action = (name, down) => page.evaluate(([a, d]) => window.__unkneel.ctx.events.emit('input:action', { action: a, down: d }), [name, down]);
  await act('scoreboard', async () => {
    await action('scoreboard', true);
    await sleep(1500);
    await action('scoreboard', false);
  }, 800);
  await act('loadout board', () => page.evaluate(() => window.__unkneel.exec('shell.panel', 'loadout')), 2000);
  await page.evaluate(() => window.__unkneel.exec('shell.panel', null));
  await sleep(1500);
  await act('pause', () => page.keyboard.press('Escape'), 1500);
  await page.evaluate(() => window.__unkneel.exec('shell.panel', null));
  for (let i = 0; i < 180 && (await seen()).died === 0; i++) await sleep(1000);
  await window_('first died', 3000);
  for (let i = 0; i < 30 && (await seen()).spawn === 0; i++) await sleep(1000);
  await window_('first spawn', 2000);
  report.push(`events: ${JSON.stringify(await seen())}`);
  const room = server.rooms.get(code);
  if (room?.match) endMatchNow(room.match);
  await mark('match end');
  await waitState(['postmatch'], 120000);
  await mark('debrief');
  await sleep(6000);
  await window_('match end', 8000);
  await window_('debrief', 6000);
}
