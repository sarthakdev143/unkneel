// Fourteen-match client heap soak (CONTRACT 9.3 heap budgets; CRITIQUE 17.14/24.3 item 6, the client
// half of tests/server-lifecycle-soak.test.js): ONE page, ONE in-process server (never port 3000),
// fourteen matches end to end - Home -> private room -> match -> natural end -> summary (Debrief) ->
// Leave room -> Home - with the JS heap sampled settled at Home after every match. The verdict is
// tools/lib/levelsOff.mjs's, unmodified (heap slope <= HEAP_SLOPE_MB over the repeat cycles,
// geometries/textures on the latest same-world pair, listeners flat, DOM within twenty); the
// sampler is tools/training-check.mjs's sample() at the same point (settled at Home after a forced
// GC), so both gates read the same numbers the same way.
//
// The map is pinned (drydock, a private room created and started the way
// tools/match-flow-check.mjs's host does) because the verdict's window is mechanism, not taste:
// levelsOff judges repeat cycles after the saturation loop (the last first visit), and fourteen
// Quick Play draws over the seven-map shuffle bag end where a post-saturation same-world pair
// exists only by luck - the training gate extends to 2*maps+1 loops to guarantee one. On one
// pinned map that saturation is match 1, which counted the page's first-match warm-up as repeats:
// CI run 51607424866 (the leg's first run ever) rose 25.109 -> 27.747 MB in decaying steps
// (+0.908, +0.335, +0.338, +0.429, +0.165, +0.065, +0.077, +0.301, +0.020) while geometries,
// uploaded geometries/programs, objects, DOM and listeners stayed exactly flat and uploaded
// textures settled 98 -> 101 at match 2, then flat - first/second-build warm-up (first-draw
// uploads, V8 tier-up), not per-match retention (a bounded exponential fits at RMSE 0.083 MB, a
// linear leak at 0.272). So the first two matches are warm-up, dropped before the verdict
// (soakWindow in the lib): match 3's sample is the baseline, matches 3-14 are eleven repeat
// cycles - ten-plus repeats as in the training gate's widened window, so residual warm-up dilutes
// (0.293 MB a match unwindowed, 0.216 from match 2, 0.199 from match 3 at the recorded length) -
// and the pair is matches 13 -> 14. A linear per-match leak still slopes at its rate inside the
// window and fails. First-visit cache growth across the catalogue is the training leg's surface;
// this leg's surface is the natural-end teardown (summary/Debrief, leave, next match build) the
// training loop's Pause -> LEAVE MATCH never walks.
//
// Server heap is recorded per match (record-only, no budget yet — see the sample site).
//
//   npx vite build && node tools/client-soak-check.mjs [--port 3210] [--matches 14] [--map drydock]
//       [--shots <dir>] [--json out.json] [--chrome <path>] [--slow 3]
//
// --matches below 4 cannot pass (two warm-up matches leave no baseline-plus-repeat window:
// levelsOff fails closed); CI pins 14.
// Every wait is bounded and throws: a match that never goes live or never reaches its summary
// fails the run (exit 1), never passes it vacuously. Matches end from here, through the server
// object this script owns (tools/lib/endMatch.mjs), as match-flow does.
import { flag as flagValue } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { chromePath, glArgs, slowScale } from './lib/chrome.mjs';
import { endMatchNow } from './lib/endMatch.mjs';
import { evaluateLevelsOff, heapSlope, soakWindow, SERVER_HEAP_SLOPE_MB, SOAK_WARMUP_MATCHES } from './lib/levelsOff.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EV } from '../shared/events.js';
import { PHASE } from '../shared/constants.js';

const argv = process.argv.slice(2);
const arg = (name, fallback) => flagValue(argv, name, fallback);
const PORT = Number(arg('port', 3210));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAP = String(arg('map', 'drydock'));
const MATCHES = Number(arg('matches', 14));
const SHOTS = arg('shots', '');
const JSON_OUT = arg('json', '');
const VIEW = { width: 1024, height: 576 };
// Software WebGL (UNKNEEL_GL=swiftshader): waits on drawn state scale by --slow (ci.yml pins 3);
// the dwells are wall time the game needs (the summary settling, the GC), not waits on a frame: raw.
const { SOFTWARE, SLOW, waitMs, sleep } = slowScale(argv);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist') });
const rooms = server.rooms;
const browser = await chromium.launch({
  executablePath: arg('chrome', '') || chromePath(),
  headless: true,
  args: ['--headless=new', ...glArgs(), '--mute-audio', '--enable-precise-memory-info',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
});
const context = await browser.newContext({ viewport: VIEW });
const page = await context.newPage();
page.setDefaultTimeout(waitMs(30000));
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const cdp = await context.newCDPSession(page);
const summary = { map: MAP, matches: [] };
const shotErrors = [];
/** Evidence, never a verdict (training-check's shot, trimmed): a timed-out capture is recorded. */
const shot = async (name) => {
  if (!SHOTS) return;
  const err = await page.screenshot({ path: resolve(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 70, timeout: waitMs(60000) })
    .then(() => '', (e) => String((e && e.message) || e).slice(0, 120));
  if (!err) return;
  shotErrors.push(`${name}: ${err}`);
  console.log(`INFO screenshot ${name} failed: ${err}`);
};
/** page.evaluate that survives a document on its way (training-check's evalSafe, verbatim). */
async function evalSafe(fn, a) {
  for (let i = 0; ; i++) {
    try {
      return await page.evaluate(fn, a);
    } catch (err) {
      if (i > 200 || !/context|navigat|destroyed|Target/i.test(String(err?.message))) throw err;
      await sleep(25);
    }
  }
}
const state = () => evalSafe(() => window.__unkneel?.ctx?.app?.getState?.() || '');
const waitState = (list, timeout = waitMs(120000)) =>
  page.waitForFunction((l) => l.includes(window.__unkneel?.ctx?.app?.getState?.()), list, { timeout, polling: 100 });
const roomOf = () => evalSafe(() => window.__unkneel.ctx.game.getRoom()?.code || null);

/** Settled at Home after a forced GC: tools/training-check.mjs's sample(), same fields, same point. */
async function sample() {
  await sleep(3000);
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const heap = await cdp.send('Runtime.getHeapUsage').catch(() => ({ usedSize: 0 }));
  const page_ = await evalSafe((names) => {
    const ctx = window.__unkneel.ctx;
    const info = ctx.engine?.renderer?.info;
    let objects = 0;
    const geometries = new Set();
    const textures = new Set();
    const TEX_PROPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap', 'envMap'];
    ctx.engine?.scene?.traverse?.((o) => {
      objects++;
      if (o.geometry) geometries.add(o.geometry);
      for (const m of [].concat(o.material || [])) for (const p of TEX_PROPS) if (m?.[p]) textures.add(m[p]);
    });
    if (ctx.engine?.scene?.environment) textures.add(ctx.engine.scene.environment);
    let listeners = 0;
    for (const n of names) listeners += ctx.events.listenerCount(n);
    return {
      jsHeap: performance.memory?.usedJSHeapSize || 0,
      geometries: geometries.size,
      textures: textures.size,
      geoUploaded: info?.memory?.geometries || 0,
      texUploaded: info?.memory?.textures || 0,
      programs: info?.programs?.length || 0,
      objects,
      dom: document.getElementsByTagName('*').length,
      listeners,
      world: ctx.app.getLoadedMapId?.() || null,
      session: ctx.session ? ctx.session.kind : ctx.params.offline ? 'offline (params)' : 'online (params)',
      url: location.pathname + location.search,
      queued: (() => { try { return ctx.debug.exec('net.stats')?.queued ?? null; } catch { return null; } })(),
    };
  }, Object.values(EV));
  // ~1 KB, not rounded to 0.1 MB: the levels-off slope divides this by the repeat cycles (training-check).
  return { heapMB: Math.round((heap.usedSize / 1048576) * 1000) / 1000, ...page_ };
}

/** End the room's running match from the server side, once it is live (match-flow's endMatch). */
async function endMatch(code) {
  for (let i = 0; i < 300; i++) {
    const room = rooms.get(code);
    if (room?.match && room.match.phase === PHASE.LIVE) {
      endMatchNow(room.match);
      return;
    }
    await sleep(100);
  }
  throw new Error(`room ${code}: the match never went live`);
}

try {
  await page.goto(`http://127.0.0.1:${PORT}/?mute=1&quality=low${SOFTWARE ? `&slow=${SLOW}` : ''}`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(180000), polling: 100 });
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(60000), polling: 100 });

  for (let i = 1; i <= MATCHES; i++) {
    const t0 = Date.now();
    // Home -> a private room on the pinned map -> START (match-flow's host path, its own events).
    check(`match ${i}: at Home to start from`, (await state()) === 'menu');
    await evalSafe((settings) => window.__unkneel.ctx.events.emit('ui:createroom', { name: 'Soak', settings }), { mode: 'tdm', mapId: MAP, botCount: 5, isPublic: false });
    await waitState(['lobby']);
    const code = await roomOf();
    const room = code ? rooms.get(code) : null;
    check(`match ${i}: a private ${MAP} room (${code})`, !!room && room.settings.mapId === MAP && !room.settings.isPublic, code || 'no code');
    await evalSafe(() => window.__unkneel.ctx.events.emit('ui:startmatch', {}));
    await waitState(['preround', 'live']);
    // Natural end: the server ends the match on its clock; the client walks to its summary.
    await endMatch(code);
    await waitState(['postmatch'], waitMs(60000));
    await sleep(2500);
    const words = await evalSafe(() => [...document.querySelectorAll('.sh-post__menu button')].filter((b) => b.offsetParent !== null).map((b) => b.querySelector('.sh-fill__label, .sh-tile__label')?.textContent));
    check(`match ${i}: the summary (Debrief) offers BACK TO ROOM / SCOREBOARD / LEAVE ROOM`, JSON.stringify(words) === JSON.stringify(['Back to room', 'Scoreboard', 'Leave room']), (words || []).join(', '));
    if (i === 1) await shot('01-summary');
    // Summary -> Leave room -> Home: the teardown this soak exists to walk ten times.
    await page.click('.sh-post__leave', { timeout: waitMs(30000) });
    await waitState(['menu'], waitMs(60000));
    await sleep(500);
    check(`match ${i}: LEAVE ROOM lands on Home and the empty room is gone`, (await state()) === 'menu' && !rooms.get(code));
    const s = await sample();
    // Server-process heap (record-only for now): the server runs in this process, so this
    // series conflates driver heap — usable as a slope, never an absolute. Baseline first,
    // budget only from measurement (Tier 0.4 rule cuts both ways). RSS stays record-only:
    // V8 arena retention does not return to the OS; a plateau, not a slope, is its signal.
    global.gc?.();
    const mem = process.memoryUsage();
    s.serverHeapMB = Math.round((mem.heapUsed / 1048576) * 100) / 100;
    s.serverRssMB = Math.round((mem.rss / 1048576) * 100) / 100;
    summary.matches.push({ loop: i, sample: s });
    console.log(`match ${i}: ${Math.round((Date.now() - t0) / 1000)} s | heap ${s.heapMB} MB, ${s.geometries} geo (${s.geoUploaded} uploaded), ${s.textures} tex (${s.texUploaded} uploaded), ${s.programs} prog, ${s.objects} obj, ${s.dom} DOM, ${s.listeners} listeners, world ${s.world}`);
    check(`match ${i}: sampled on the pinned world`, s.world === MAP, `world ${s.world}`);
  }

  // The training gate's verdict over the per-match samples past the warm-up, shaped as its loops.
  const { saturation, lastLoop, repeatCycles, slope, pair, ok } = evaluateLevelsOff(soakWindow(summary.matches));
  if (saturation && lastLoop && pair) {
    const sat = saturation.sample;
    const last = lastLoop.sample;
    check(`levels off over ${MATCHES} matches on ${MAP} (first ${SOAK_WARMUP_MATCHES} warm-up, window matches ${saturation.loop} -> ${lastLoop.loop}): heap ${sat.heapMB} -> ${last.heapMB} MB (${slope.toFixed(3)} MB a match over ${repeatCycles} repeat(s)), geometries ${pair.prior.sample.geometries} -> ${pair.next.sample.geometries} (matches ${pair.prior.loop} -> ${pair.next.loop}), textures uploaded ${pair.prior.sample.texUploaded ?? pair.prior.sample.textures} -> ${pair.next.sample.texUploaded ?? pair.next.sample.textures}, listeners ${sat.listeners} -> ${last.listeners}, DOM ${sat.dom} -> ${last.dom}`,
      summary.matches.length === MATCHES && ok);
  } else {
    check(`levels off over ${MATCHES} matches on ${MAP}: no saturation/pair window`, false,
      `samples ${summary.matches.length}, saturation at loop ${saturation?.loop ?? '?'}; a window this leg cannot find is a fail, never a pass`);
  }
  // Server-process heap slope over the same warm-up window (record-only while the budget is
  // null: heapSlope ok is then null, "not judged"). Fail only when GC was really exposed
  // (--expose-gc in CI) and the gate judges against a set budget, or when GC was exposed
  // and the series is malformed (slope null) -- fail-closed on garbage we chose to collect.
  const gate = heapSlope(summary.matches);
  const gcExposed = typeof global.gc === 'function';
  summary.serverHeapGate = { ...gate, gcExposed };
  const gatePass = !(gcExposed && (gate.slope === null || (SERVER_HEAP_SLOPE_MB !== null && gate.ok !== true)));
  const gateSlope = gate.slope === null ? '?' : gate.slope.toFixed(3);
  const gateNote = SERVER_HEAP_SLOPE_MB === null ? 'record-only (budget unset)' : `budget ${SERVER_HEAP_SLOPE_MB} MB a match`;
  check(`server heap gate (${gateNote}): ${gate.baseline ?? '?'} -> ${gate.last ?? '?'} MB (${gateSlope} MB a match over ${gate.repeats} repeat(s), gcExposed=${gcExposed})`, gatePass);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  check('the run', false, err?.stack || String(err));
  await shot('zz-failure');
} finally {
  summary.errors = errors;
  summary.shotErrors = shotErrors;
  summary.passed = results.every(Boolean);
  if (shotErrors.length) console.log(`INFO ${shotErrors.length} screenshot(s) failed: ${shotErrors.slice(0, 3).join(' | ')}`);
  if (JSON_OUT) {
    try {
      mkdirSync(dirname(resolve(JSON_OUT)), { recursive: true });
      writeFileSync(resolve(JSON_OUT), JSON.stringify(summary, null, 2));
    } catch (e) {
      console.log(`INFO could not write ${JSON_OUT}: ${String((e && e.message) || e).slice(0, 120)}`);
    }
  }
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
}
console.log(results.every(Boolean) ? 'ALL PASS' : `${results.filter((r) => !r).length} FAILED`);
process.exit(results.every(Boolean) ? 0 : 1);
