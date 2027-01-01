#!/usr/bin/env node
// GPU benchmark: frame rate and GPU time per pass on the machine's real GPU (docs/PERF-GPU.md).
//
//   node tools/bench-gpu.mjs [--url=http://localhost:3000 | --boot=<port>] [--maps=drydock,sandhaven,railyard,testrange]
//        [--quality=low|medium|high|ultra|auto] [--exp=base,noshadow,...] [--repeat=3]
//        [--spots=3] [--headings=8] [--frames=60] [--settle=20] [--sweep=<deg> --seconds=6]
//        [--mode=views|match|menu] [--bots=7] [--samples=6] [--width=1366] [--height=768] [--uncapped]
//        [--builds=before=<url>,after=<url>] [--shots=.shots/bench] [--out=.shots/bench/result.json] [--trace] [--list] [--slow 3]
//
// Needs a running build of the game (npm run play, or `PORT=xxxx node server/index.js` after a
// build). Drives the system Chrome headless on the real GPU (ANGLE / Direct3D 11). By default the
// browser paces frames itself (headless Chrome on this machine: 40 Hz, so 39.8 fps means "the
// frame fit"; GPU time per pass is then exact, every frame's queries resolve). --uncapped turns
// vsync and the frame-rate limit off: read `mean` (frames over time = throughput) there; its
// medians and 1% low swing with the GPU command queue filling and draining.
//
// mode=views (default): an offline practice match (?offline=1) with 7 dummies (8 players). The
//   local player stands on fixed spots of the map (team spawns), and at each spot looks along
//   `headings` fixed directions at eye level (the first at the map's centre). Every heading gets
//   `settle` frames to settle and then exactly `frames` measured frames, so a cheap view does not
//   outweigh an expensive one. Same spots, same headings, every run. --sweep=<deg> instead turns
//   the view through <deg> degrees over --seconds per spot (a path; frames are then weighted by
//   speed, so use it to find heavy headings, not to compare).
// mode=match: a live match against bots (?autoplay=1&botplay=1&bots=7) with the local player
//   driven by the bot: `samples` windows of --seconds each. Not repeatable frame for frame.
// mode=menu: the home screen with the map's world loaded behind it, `samples` windows.
// --builds runs every experiment against each build in turn (before/after a change, interleaved).
//
// Reported per run: fps median (median over headings of each heading's median), the worst
// heading's median, the 1% low (1000 / the 99th percentile of all measured intervals), GPU ms per
// pass (EXT_disjoint_timer_query_webgl2 via `engine.gpu`: shadow, world, view = first-person
// layer, lens, post, other; it misses the browser's compositing, so rank fixes by the frame
// interval and use these for the split between passes), engine.render's CPU time (it includes
// any wait on the GPU command queue), draw calls, triangles and the pixel ratio. At
// --quality=low|medium|high the CONTRACT 9.4 draw budgets are asserted (lib/budgets.mjs;
// the same ceilings bound all three by the presets' construction) and a breach
// fails the run. With
// --quality=auto the run first waits for the governor to settle and records the ratio it chose.
// Experiments switch one thing off in the page (EXPERIMENTS): its cost is the difference against
// `base` on the same spots. Every run gets a fresh browser. Other jobs on this machine skew
// numbers: use --repeat >= 3 (each repeat runs the whole experiment list again, so `base` is
// interleaved with the others) and read the medians over repeats.

// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the frame-spanning page waits and
// the capture timeout (ci.yml's budgets row pins --slow 3; software also defaults to 3x without it; a GPU
// is unchanged). Frame-count budgets (--settle / --frames) stay frame counts; dwell sleeps stay raw.
import { parseFlags, flag } from './lib/argv.mjs';
import { presetBreaches } from './lib/budgets.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { chromePath } from './lib/chrome.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import os from 'node:os';

const flags = parseFlags();
/** A software WebGL runner spends seconds on a frame: the page waits and capture timeout scale there only. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const SHOT_TIMEOUT = SOFTWARE ? 60000 * SLOW : 30000; // evidence stills only: never let a starved frame eat the leg
const num = (v, d) => (v === undefined || v === true || !Number.isFinite(Number(v)) ? d : Number(v));
/** --boot[=<port>]: boot the real server in-process (a bare --boot is an ephemeral port; never 3000) instead of needing --url. */
const booted = flags.boot ? await bootToolServer({ port: flags.boot === true ? 0 : Number(flags.boot) }) : null;
const BASE = String(flags.url || (booted ? `http://127.0.0.1:${booted.port}` : 'http://localhost:3000')).replace(/\/$/, '');
/** --builds=before=http://localhost:3317,after=http://localhost:3318: the same runs against several builds, interleaved. */
const BUILDS = flags.builds
  ? String(flags.builds).split(',').map((kv) => {
      const i = kv.indexOf('=');
      return { label: kv.slice(0, i), url: kv.slice(i + 1).replace(/\/$/, '') };
    })
  : [{ label: '', url: BASE }];
const MAPS = String(flags.maps || 'drydock,sandhaven,railyard,testrange').split(',').filter(Boolean);
const QUALITY = String(flags.quality || 'low');
const EXPS = String(flags.exp || 'base').split(',').filter(Boolean);
const REPEAT = Math.max(1, num(flags.repeat, 3));
const SPOTS = Math.max(1, num(flags.spots, 3));
const HEADINGS = Math.max(1, num(flags.headings, 8));
const FRAMES = Math.max(10, num(flags.frames, 60));
const SETTLE = Math.max(0, num(flags.settle, 20));
const SWEEP = num(flags.sweep, 0);
const SECONDS = Math.max(1, num(flags.seconds, 6));
const SAMPLES = Math.max(1, num(flags.samples, 6));
const WIDTH = num(flags.width, 1366);
const HEIGHT = num(flags.height, 768);
const MODE = String(flags.mode || 'views');
const BOTS = num(flags.bots, 7);
const SHOTS = flags.shots ? resolve(String(flags.shots === true ? '.shots/bench' : flags.shots)) : null;
const OUT = flags.out ? resolve(String(flags.out)) : null;
const TRACE = !!flags.trace;
/**
 * --uncapped: vsync and the frame-rate limit off. Frames then queue ahead of the GPU, so short
 * windows swing between fast and blocked frames: read fpsMean (frames over time, the machine's
 * throughput), not the medians. Default: the browser's own 60 Hz, as players see it.
 */
const UNCAPPED = !!flags.uncapped;
const CHROME = chromePath(process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN) ? process.env.CHROME_BIN : undefined);

/**
 * Page-side switches, run once after the world is loaded (JS source with `c` = ctx, `e` = ctx.engine).
 * Each turns ONE thing off or down. One that changes shaders recompiles them through
 * engine.precompile and the run waits for that before it measures.
 */
const EXPERIMENTS = {
  base: '',
  // Render scale: the same frames at fewer pixels.
  scale90: `c.debug.exec('engine.scale', 0.9)`,
  scale85: `c.debug.exec('engine.scale', 0.85)`,
  scale80: `c.debug.exec('engine.scale', 0.8)`,
  scale75: `c.debug.exec('engine.scale', 0.75)`,
  scale60: `c.debug.exec('engine.scale', 0.6)`,
  scale50: `c.debug.exec('engine.scale', 0.5)`,
  // The sun's shadow: no shadow map drawn and none sampled.
  noshadow: `e.sun.castShadow = false; e.renderer.shadowMap.needsUpdate = true`,
  // Image-based light (the PMREM environment) off on every material.
  noenv: `e.scene.environment = null; e.viewScene.environment = null`,
  nofog: `e.scene.fog = null`,
  // Every spot light of the world's pool hidden (the sun and the IBL stay).
  nolights: `e.scene.traverse((o) => { if (o.isSpotLight) o.visible = false; })`,
  // Characters: every skinned mesh hidden.
  nosoldiers: `e.scene.traverse((o) => { if (o.isSkinnedMesh) o.visible = false; })`,
  // Everything transparent in the world (particles, smoke, decals, glass, foliage cards, water, name tags).
  notransparent: `e.scene.traverse((o) => { const m = o.material; if (m && !Array.isArray(m) && m.transparent) o.visible = false; })`,
  nowater: `e.scene.traverse((o) => { if (o.name === 'water') o.visible = false; })`,
  nobackdrop: `e.scene.traverse((o) => { if (o.name && o.name.startsWith('backdrop')) o.visible = false; })`,
  noplumes: `e.scene.traverse((o) => { if (o.name === 'backdrop:plumes') o.visible = false; })`,
  nocards: `e.scene.traverse((o) => { if (o.name === 'backdrop:cards') o.visible = false; })`,
  noterrain: `e.scene.traverse((o) => { if (o.name === 'backdrop:terrain') o.visible = false; })`,
  nosets: `e.scene.traverse((o) => { if (o.name && o.name.startsWith('backdrop:set')) o.visible = false; })`,
  // The opaque backdrop drawn after the world (early depth rejects what walls hide), as the sky dome is.
  backlate: `e.scene.traverse((o) => { if (o.isMesh && o.name && o.name.startsWith('backdrop:') && o.name !== 'backdrop:plumes') o.renderOrder = 1000; })`,
  // Opaque objects front to back by distance before material (less overdraw, more state changes).
  f2b: `e.renderer.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id)`,
  nosky: `e.scene.traverse((o) => { if (o.isMesh && o.name && /sky/i.test(o.name)) o.visible = false; })`,
  // The first-person layer (arms and weapon).
  noview: `e.viewScene.traverse((o) => { if (o.isMesh) o.visible = false; })`,
  // The DOM above the canvas (HUD, shell): its compositing cost.
  nohud: `for (const id of ['layer-hud', 'layer-shell', 'layer-overlay']) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }`,
  // The GPU timer itself (its cost to the frame rate): the same run with the timer off.
  notimer: `c.debug.exec('engine.gpu', 'off')`,
};

if (flags.list) {
  console.log(Object.keys(EXPERIMENTS).join('\n'));
  process.exit(0);
}
for (const name of EXPS) if (!(name in EXPERIMENTS) && !name.startsWith('js:') && !name.startsWith('tune:')) throw new Error(`unknown experiment "${name}" (--list)`);

const median = (a) => {
  if (a.length === 0) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (a, p) => {
  if (a.length === 0) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

function urlFor(map, base) {
  const q = new URLSearchParams({ map, mute: '1' });
  if (QUALITY !== 'auto') q.set('quality', QUALITY);
  if (MODE === 'match') {
    q.set('autoplay', '1');
    q.set('botplay', '1');
    q.set('bots', String(BOTS));
  } else if (MODE === 'menu') {
    // The home screen, with the map's world loaded behind it.
  } else {
    q.set('offline', '1');
    q.set('dummies', '7');
  }
  return `${base}/?${q}`;
}

async function launch() {
  if (CHROME && !existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME} (set CHROME_BIN or CHROME)`);
  // launchOnly at this call: the flag multiset is the original's (--headless=new, glArgs(), the literal second
  // --ignore-gpu-blocklist glArgs also emits, UNCAPPED pair, mute, the three backgrounding flags) - bootPage
  // emits glArgs() itself, so mute/backgrounding options stay off and the duplicate rides extraArgs verbatim.
  const { browser } = await bootPage({
    executablePath: CHROME,
    headless: true,
    launchOnly: true,
    extraArgs: ['--ignore-gpu-blocklist', ...(UNCAPPED ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
      '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  return browser;
}

/** The fixed spots of a map: team spawns, alternating sides, each facing the map's centre first. */
async function spotsFor(page) {
  return page.evaluate((count) => {
    const def = window.__unkneel.ctx.mapDef;
    const b = def.bounds;
    const cx = (b.min[0] + b.max[0]) / 2;
    const cz = (b.min[2] + b.max[2]) / 2;
    const a = def.spawns.alpha;
    const z = def.spawns.bravo;
    const picks = [a[0], z[0], a[Math.floor(a.length / 2)], z[Math.floor(z.length / 2)], a[a.length - 1], z[z.length - 1]].filter(Boolean);
    return picks.slice(0, count).map((s) => ({ x: s.x, y: s.y, z: s.z, yaw: (Math.atan2(-(cx - s.x), -(cz - s.z)) * 180) / Math.PI }));
  }, SPOTS);
}

/**
 * Measure in the page. `pose` = {x, y, z, yaw} holds the view still (null: leave the player be,
 * match mode); `sweep` degrees turns it over `seconds` instead of counting `frames`.
 */
async function measure(page, opts) {
  return page.evaluate(async (o) => {
    const bl = window.__unkneel;
    const ctx = bl.ctx;
    const engine = ctx.engine;
    const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
    if (o.pose) bl.teleport(o.pose.x, o.pose.y, o.pose.z, o.pose.yaw, 0);
    for (let i = 0; i < o.settle; i++) await nextFrame();
    // The timer is a chunk of its own: its first ask loads it, and the window starts after.
    await engine.loadGpuTimer?.();
    ctx.debug.exec('engine.gpu', 'reset');
    ctx.debug.exec('app.profile', 'on');
    // Programs before and after: a shader compiled inside the window is a hitch the precompile missed.
    const programs0 = engine.getStats().programs;
    const longest = { ms: 0, at: -1 };
    const intervals = [];
    const calls = [];
    const tris = [];
    let shadowCalls = 0;
    let shadowTriangles = 0;
    let viewCalls = 0;
    // engine.render's own CPU time per frame (it includes any wait on the GPU's command queue).
    const renderMs = [];
    // Actual render timestamps: the RAF intervals above also count callbacks the
    // thermal governor skipped (app.shouldRender), which never reach the GPU.
    const renderStamps = [];
    const render = engine.render;
    engine.render = function timedRender(...args) {
      const t0 = performance.now();
      renderStamps.push(t0);
      try {
        return render.apply(this, args);
      } finally {
        renderMs.push(performance.now() - t0);
      }
    };
    try {
      await new Promise((done) => {
        const start = performance.now();
        let last = -1;
        function step(now) {
          if (last >= 0) intervals.push(now - last);
          last = now;
          const t = (now - start) / 1000;
          if (o.pose && o.sweep) bl.teleport(o.pose.x, o.pose.y, o.pose.z, o.pose.yaw + (o.sweep * t) / o.seconds, 0);
          const s = engine.getStats();
          calls.push(s.drawCalls);
          tris.push(s.triangles);
          shadowCalls = Math.max(shadowCalls, s.shadowCalls);
          shadowTriangles = Math.max(shadowTriangles, s.shadowTriangles);
          // Rig-exact viewmodel calls (CONTRACT 9.8 ≤12): getStats() has no view split, so
          // read the rig's own counter (the one viewmodel-rig.test.js asserts); absent in a
          // menu-only frame it reads 0 and the run max still comes from match frames.
          viewCalls = Math.max(viewCalls, ctx.viewmodel?._dev?.stats?.().calls ?? 0);
          const more = o.sweep || !o.pose ? t < o.seconds : intervals.length < o.frames;
          if (more) requestAnimationFrame(step);
          else done();
        }
        requestAnimationFrame(step);
      });
    } finally {
      engine.render = render;
    }
    const cpu = ctx.debug.exec('app.profile');
    for (let i = 0; i < intervals.length; i++) if (intervals[i] > longest.ms) { longest.ms = intervals[i]; longest.at = i; }
    const gpu = ctx.debug.exec('engine.gpu', o.trace ? 'trace' : undefined);
    const info = ctx.debug.exec('engine.info');
    const sorted = [...intervals].sort((a, b) => a - b);
    const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    const avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
    const rs = [...renderMs].sort((a, b) => a - b);
    return {
      yaw: o.pose ? o.pose.yaw : null,
      frames: intervals.length,
      msMedian: q(0.5),
      msP99: q(0.99),
      fps: 1000 / q(0.5),
      fpsMean: (1000 * intervals.length) / Math.max(1, intervals.reduce((a, b) => a + b, 0)),
      intervals: intervals.map((v) => Math.round(v * 100) / 100),
      renderIntervals: renderStamps.slice(1).map((v, i) => Math.round((v - renderStamps[i]) * 100) / 100),
      // A timer that is on but timed no frame: nothing was drawn (the world hidden behind a screen).
      gpu: gpu && gpu.enabled ? { frames: gpu.frames, total: gpu.frames > 0 ? gpu.total.mean : 0, ...Object.fromEntries(Object.entries(gpu.passes).map(([k, v]) => [k, gpu.frames > 0 ? v.mean : 0])) } : null,
      gpuTrace: gpu?.trace ?? null,
      renderMs: rs.length ? rs[rs.length >> 1] : 0,
      renderTrace: o.trace ? renderMs.map((v) => Math.round(v * 10) / 10) : null,
      drawCalls: Math.round(avg(calls)),
      triangles: Math.round(avg(tris)),
      shadowCalls,
      shadowTriangles,
      viewCalls,
      cpuSteps: cpu ? cpu.ms : null,
      pixelRatio: info.pixelRatio,
      preset: info.preset,
      programsAdded: engine.getStats().programs - programs0,
      longestMs: Math.round(longest.ms),
    };
  }, opts);
}

/** Auto quality: wait (at most `max` s) until the governor has held one ratio for `hold` s with nothing on trial. */
async function settleAuto(page, hold = 6, max = 75) {
  const holdMs = waitMs(hold * 1000);
  const maxMs = waitMs(max * 1000);
  const t0 = Date.now();
  let ratio = null;
  let since = Date.now();
  while (Date.now() - t0 < maxMs) {
    const s = await page.evaluate(() => {
      const i = window.__unkneel.ctx.debug.exec('engine.info');
      return { ratio: i.pixelRatio, trial: i.trial, preset: i.preset };
    });
    const key = `${s.preset}:${s.ratio}`;
    if (key !== ratio || s.trial) {
      ratio = key;
      since = Date.now();
    } else if (Date.now() - since >= holdMs) {
      return { settled: true, seconds: (Date.now() - t0) / 1000, ...s };
    }
    // Poll cadence (wall-clock): raw, not a frame-spanning budget.
    await page.waitForTimeout(500);
  }
  return { settled: false, seconds: maxMs / 1000 };
}

async function runPage(browser, map, exp, base) {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  // Playwright's 30 s action timeout is a GPU figure: a software page answers late.
  page.setDefaultTimeout(waitMs(30000));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(urlFor(map, base), { waitUntil: 'load', timeout: waitMs(120000) });
  // Play has the pointer locked: the click-to-resume veil of an unlocked page is not part of a frame.
  await page.addStyleTag({ content: '.hud-resume { display: none !important; }' });
  if (MODE === 'menu') {
    // The home screen with its backdrop world built (ready only turns true in a match).
    await page.waitForFunction(() => window.__unkneel?.state?.() === 'menu' && window.__unkneel.ctx?.app?.getLoadedMapId?.(), null, { timeout: waitMs(300000), polling: 500 });
  } else {
    await page.waitForFunction(() => window.__unkneel?.ready && window.__unkneel.ctx?.mapDef, null, { timeout: waitMs(300000), polling: 500 });
  }
  // Settle: textures upload, the light pool ranks, the bots spread out. Dwell after ready (wall-clock): raw.
  await page.waitForTimeout(MODE === 'match' ? 8000 : 4000);
  await page.evaluate(async () => {
    await window.__unkneel.ctx.engine.loadGpuTimer?.();
    window.__unkneel.ctx.debug.exec('engine.gpu', 'on');
  });
  let code = EXPERIMENTS[exp];
  if (exp.startsWith('js:')) code = exp.slice(3);
  // tune:<key>=<value>[;<key>=<value>] -> the engine.tune dev command (engine-private switches).
  if (exp.startsWith('tune:')) code = exp.slice(5).split(';').map((kv) => `c.debug.exec('engine.tune', ${JSON.stringify(kv.split('=')[0])}, ${JSON.stringify(kv.split('=')[1])})`).join(';');
  if (code) {
    await page.evaluate(async (src) => {
      const c = window.__unkneel.ctx;
      const e = c.engine;
      // eslint-disable-next-line no-new-func
      new Function('c', 'e', src)(c, e);
      // Whatever the switch made recompile, compile it now (not in a measured frame).
      await Promise.all([e.precompile(e.scene), e.precompile(e.viewScene)]);
    }, code);
    // Dwell after the precompile before measuring (wall-clock): raw, not a frame-spanning budget.
    await page.waitForTimeout(2000);
  }
  const auto = QUALITY === 'auto' ? await settleAuto(page) : null;
  const samples = [];
  if (MODE === 'match' || MODE === 'menu') {
    for (let i = 0; i < SAMPLES; i++) samples.push({ spot: i, ...(await measure(page, { pose: null, settle: 0, frames: 0, sweep: 0, seconds: SECONDS, trace: TRACE })) });
  } else {
    const spots = await spotsFor(page);
    for (let i = 0; i < spots.length; i++) {
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await page.evaluate((s) => window.__unkneel.teleport(s.x, s.y, s.z, s.yaw, 0), spots[i]);
        // Dwell for the teleport to draw before the still (wall-clock): raw, not a frame-spanning budget.
        await page.waitForTimeout(800);
        // Evidence stills ride along with measurement; a starved frame must never kill the leg.
        await page.screenshot({ path: join(SHOTS, `${map}-${QUALITY}-${exp.replace(/[^\w.-]+/g, '_')}-${i}.png`), timeout: SHOT_TIMEOUT }).catch((e) => console.log(`INFO bench shot ${map} spot ${i}: ${String(e?.message || e).split('\n')[0]}`));
      }
      if (SWEEP) {
        samples.push({ spot: i, ...(await measure(page, { pose: spots[i], settle: SETTLE, frames: 0, sweep: SWEEP, seconds: SECONDS, trace: TRACE })) });
        continue;
      }
      for (let h = 0; h < HEADINGS; h++) {
        const pose = { ...spots[i], yaw: spots[i].yaw + (360 * h) / HEADINGS };
        samples.push({ spot: i, heading: h, ...(await measure(page, { pose, settle: SETTLE, frames: FRAMES, sweep: 0, seconds: 0, trace: TRACE })) });
      }
    }
  }
  await page.close();
  return { samples, errors, auto };
}

/** One map and experiment in a browser of its own: a GPU process that dies takes only this run with it. */
async function runMap(map, exp, base) {
  const browser = await launch();
  try {
    return await runPage(browser, map, exp, base);
  } finally {
    await browser.close().catch(() => {});
  }
}

const PASSES = ['total', 'shadow', 'world', 'view', 'lens', 'post', 'other'];

function summarise(samples) {
  const pick = (f) => median(samples.map(f).filter((v) => Number.isFinite(v)));
  const pooled = samples.flatMap((s) => s.intervals);
  const rendered = samples.flatMap((s) => s.renderIntervals || []);
  const gpu = samples.every((s) => s.gpu) ? Object.fromEntries(PASSES.map((k) => [k, r2(pick((s) => s.gpu[k]))])) : null;
  return {
    fpsMedian: r1(pick((s) => s.fps)),
    fpsMean: r1((1000 * pooled.length) / Math.max(1, pooled.reduce((a, b) => a + b, 0))),
    fpsWorst: r1(Math.min(...samples.map((s) => s.fps))),
    fpsLow1: r1(1000 / quantile(pooled, 0.99)),
    // The release floor is measured on frames that actually rendered.
    renderFpsLow1: rendered.length ? r1(1000 / quantile(rendered, 0.99)) : null,
    renders: rendered.length + (samples.length ? 1 : 0),
    gpu,
    renderMs: r2(pick((s) => s.renderMs)),
    drawCalls: Math.round(pick((s) => s.drawCalls)),
    drawCallsMax: Math.max(...samples.map((s) => s.drawCalls)),
    triangles: Math.round(pick((s) => s.triangles)),
    shadowCalls: Math.max(...samples.map((s) => s.shadowCalls)),
    shadowTriangles: Math.max(...samples.map((s) => s.shadowTriangles || 0)),
    viewCalls: Math.max(...samples.map((s) => s.viewCalls || 0)),
    pixelRatio: r2(pick((s) => s.pixelRatio)),
    preset: samples[0]?.preset,
    programsAdded: samples.reduce((n, s) => n + (s.programsAdded || 0), 0),
    longestMs: Math.max(...samples.map((s) => s.longestMs || 0)),
  };
}

function line(label, s) {
  const g = s.gpu;
  return (
    `${label}  mean ${String(s.fpsMean).padStart(5)} fps ${String(s.fpsMedian).padStart(5)} worst ${String(s.fpsWorst).padStart(5)} 1% ${String(s.fpsLow1).padStart(5)} render1% ${String(s.renderFpsLow1 ?? '-').padStart(5)}  ` +
    (g ? `gpu ${String(g.total).padStart(5)} [sh ${g.shadow} w ${g.world} v ${g.view} l ${g.lens} p ${g.post}]  ` : '') +
    `render ${s.renderMs} ms  ${s.drawCalls}/${s.drawCallsMax} calls  sh ${s.shadowCalls}  ${Math.round(s.triangles / 1000)}k tris  pr ${s.pixelRatio} ${s.preset}` +
    (s.longestMs ? `  longest ${s.longestMs} ms` : '') +
    (s.programsAdded ? `  +${s.programsAdded} programs` : '') +
    (s.viewCalls ? `  view ${s.viewCalls}` : '')
  );
}

const results = { when: new Date().toISOString(), uncapped: UNCAPPED, builds: BUILDS, quality: QUALITY, mode: MODE, size: [WIDTH, HEIGHT], cpus: os.cpus().length, spots: SPOTS, headings: HEADINGS, frames: FRAMES, runs: [] };
let failedRuns = 0;
const variants = BUILDS.flatMap((build) => EXPS.map((name) => ({ build, name, label: BUILDS.length > 1 ? `${build.label}/${name}` : name })));
for (let rep = 0; rep < REPEAT; rep++) {
  for (const map of MAPS) {
    for (const { build, name, label: exp } of variants) {
      const t0 = Date.now();
      let out;
      try {
        out = await runMap(map, name, build.url);
      } catch (err) {
        console.log(`${map.padEnd(10)} ${exp.padEnd(14)} rep ${rep}  FAILED: ${String(err.message || err).split('\n')[0]}`);
        failedRuns++;
        continue;
      }
      if (out.errors.length) failedRuns++;
      const sum = summarise(out.samples);
      if (!TRACE) for (const s of out.samples) delete s.intervals;
      results.runs.push({ rep, map, exp, summary: sum, auto: out.auto, samples: out.samples, errors: out.errors });
      if (OUT) {
        mkdirSync(dirname(OUT), { recursive: true });
        // After every run: a crash later on keeps what was measured.
        writeFileSync(OUT, `${JSON.stringify(results)}\n`);
      }
      console.log(
        line(`${map.padEnd(10)} ${exp.padEnd(14)} rep ${rep}`, sum) +
          (out.auto ? `  auto ${out.auto.settled ? `settled in ${out.auto.seconds} s` : 'NOT settled'}` : '') +
          `  (${((Date.now() - t0) / 1000).toFixed(0)} s)` +
          (out.errors.length ? `  ERRORS: ${out.errors.slice(0, 2).join(' | ')}` : ''),
      );
    }
  }
}

// Medians over the repeats, per map and experiment.
const groups = {};
for (const run of results.runs) (groups[`${run.map}|${run.exp}`] ||= []).push(run.summary);
results.table = Object.fromEntries(
  Object.entries(groups).map(([key, list]) => {
    const pick = (f) => r2(median(list.map(f).filter((v) => Number.isFinite(v))));
    const gpu = list.every((s) => s.gpu) ? Object.fromEntries(PASSES.map((k) => [k, pick((s) => s.gpu[k])])) : null;
    return [
      key,
      {
        runs: list.length,
        fpsMedian: pick((s) => s.fpsMedian),
        fpsMean: pick((s) => s.fpsMean),
        fpsWorst: pick((s) => s.fpsWorst),
        fpsLow1: pick((s) => s.fpsLow1),
        gpu,
        renderMs: pick((s) => s.renderMs),
        drawCalls: pick((s) => s.drawCalls),
        drawCallsMax: pick((s) => s.drawCallsMax),
        // A ceiling, not a median: carry the worst run's rig count (summarise already maxes
        // per run; the gate must see the same field or every map reads 'unmeasured').
        viewCalls: Math.max(...list.map((s) => s.viewCalls || 0)),
        shadowCalls: pick((s) => s.shadowCalls),
        shadowTriangles: pick((s) => s.shadowTriangles),
        triangles: pick((s) => s.triangles),
        pixelRatio: pick((s) => s.pixelRatio),
        preset: list[0].preset,
      },
    ];
  }),
);
console.log(`\nmedian over repeats (${QUALITY}, ${WIDTH}x${HEIGHT})`);
for (const [key, s] of Object.entries(results.table)) console.log(line(`${key.padEnd(28)} x${s.runs}`, s));
// CONTRACT 9.4 budgets hold each budgeted preset to its numbers (Tier 6.2; low/medium
// added DS349, bounded by the high ceilings by construction — lib/budgets.mjs): a breach
// fails the run. `ultra` authors above high and `auto` settles anywhere, so neither asserts.
let budgetFailed = 0;
// The gate (presetBreaches, lib/budgets.mjs) trusts the measured preset, not the requested
// string: a page-side fallback to another preset would otherwise pass vacuously.
{
  const breaches = presetBreaches(results.table, QUALITY);
  if (breaches.length) {
    budgetFailed = 1;
    console.log(`\nDRAW BUDGET BREACHES (CONTRACT 9.4, preset ${QUALITY}):`);
    for (const b of breaches) console.log(`  ${b}`);
  }
}
if (OUT) {
  writeFileSync(OUT, `${JSON.stringify(results, null, 1)}\n`);
  console.log(`\nwrote ${OUT}`);
}
if (failedRuns) console.log(`\n${failedRuns} run(s) FAILED`);
await booted?.close?.();
process.exit(failedRuns || budgetFailed ? 1 : 0);
