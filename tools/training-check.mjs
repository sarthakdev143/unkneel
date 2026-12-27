// Training in and out, in a real browser, on its own server in this process (never port 3000: the live
// game). Each loop: Home -> TRAINING -> shoot a target -> Pause -> LEAVE TRAINING -> Home -> PLAY -> a match
// -> Pause -> LEAVE MATCH -> Home, with screenshots. Times the open (the press -> the range live: a frame
// drawn, the local player in the world, its targets standing) and the return (LEAVE -> Home interactive:
// `menu`, connected, PLAY enabled), cold (the first loop, a new browser profile) and warm (the next ones).
// After each loop, back on Home and settled: the JS heap after a forced GC (CDP), the renderer's
// geometries, textures and programs, the scene's objects, the DOM's nodes and the bus's listeners.
// Works on any build: an older one reloads the page into Training (`?offline=1...`) and back; the
// quality is the saved setting (low by default), since that reload drops the page's query.
//
//   npx vite build && node tools/training-check.mjs [--port 3185] [--dist dist] [--loops <maps + 10>] [--quality low]
//       [--shots <dir>] [--json out.json] [--no-training] [--no-match] [--headed] [--slow 3]
//
// --no-training leaves Training out of the loop (Home -> PLAY -> match -> Home): the memory a page grows
// by without it. --no-match leaves the match out (Home -> Training -> Home): every loop on the same
// world, so any growth is Training's own. With matches, --loops defaults to at least the selectable maps
// + 10, extended to at most twice the maps + 1 until a world repeats after the saturation loop (the
// shuffle bag deals without replacement, so every world has been visited by loop `maps` and the loops
// after that are repeat cycles); with fewer than maps + 1, no repeat cycle follows the last first visit
// and the levels-off gate always fails. Ten repeat cycles are the gate's window because the endpoint
// slope's noise sigma = sigma_sample*sqrt(2)/repeats (~0.14-0.19 MB/loop at 3 repeats against the 0.2
// budget -- run 51583082969 failed healthy at 0.269 MB/loop with geometries/textures/listeners/DOM flat;
// ~0.04-0.06 at 10). Exits 1 on any failed check. Waits while anyone plays on :3000.
import { flag as flagValue } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { holdMatchClocks } from './lib/endMatch.mjs';
import { evaluateLevelsOff } from './lib/levelsOff.mjs';
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { EV } from '../shared/events.js';
import { BUTTON } from '../shared/constants.js';
import { selectableMaps } from '../shared/maps/index.js';

const argv = process.argv.slice(2);
const arg = (name, fallback) => flagValue(argv, name, fallback);
const flag = (name) => argv.includes(`--${name}`);
const PORT = Number(arg('port', 3185));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, arg('dist', 'dist'));
const QUALITY = arg('quality', 'low');
const SHOTS = arg('shots', '');
const JSON_OUT = arg('json', '');
const TRAINING = !flag('no-training');
const MATCH = !flag('no-match');
/** --snap <dir> --snap-at 4,12: heap snapshots after those loops (dev: what a loop keeps). */
const SNAP = arg('snap', '');
const SNAP_AT = String(arg('snap-at', '')).split(',').filter(Boolean).map(Number);
const HEADED = flag('headed');
const VIEW = { width: 1280, height: 720 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on one frame: the waits on the page's
// drawn state and the captures scale there (--slow N, software 3; a GPU is unchanged). The sleeps below are
// dwells (wall time the game needs: a shot landing, a shell settling, the GC), not waits on a drawn frame: raw.
// ci.yml's training row pins --slow 3 (the software-GL runner's slow factor).
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const SLOW = Number(arg('slow', SOFTWARE ? 3 : 1)) || 1;
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
// A capture waits on a composited frame, which software WebGL can spend minutes on (240 s, as sibling tools).
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

/** Anyone on the live game (:3000)? Then the laptop's CPU is theirs: wait. */
function liveBusy() {
  try {
    const out = execSync('netstat -an -p TCP', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').some((l) => /:3000\s+\S+\s+ESTABLISHED/.test(l));
  } catch {
    return false;
  }
}
for (let waited = 0; liveBusy(); waited++) {
  if (waited % 6 === 0) console.log('someone is playing on :3000: waiting...');
  await sleep(10000);
}

const server = await bootToolServer({ port: PORT, distDir: DIST });
// Default loops: at least ten more than the selectable maps, so ten repeat cycles follow the loop
// by which Quick Play's bag (dealt without replacement) has visited every world: the levels-off gate's
// clean interval. Ten repeats are the window because the endpoint slope's noise sigma =
// sigma_sample*sqrt(2)/repeats (~0.14-0.19 MB/loop at 3 repeats against the 0.2 budget -- run
// 51583082969 failed healthy at 0.269 MB/loop with geometries/textures/listeners/DOM flat; ~0.04-0.06
// at 10). The run then extends until a world repeats inside that window (the geometry pair,
// lib/levelsOff.mjs), at most two bags plus one loop: bag two deals every world once more and bag
// three's first draw repeats one of them, so the pair is guaranteed by then. An explicit --loops runs
// exactly that many. Read after boot, when every map has built.
const MAPS = selectableMaps().length;
const MIN_LOOPS = Math.max(2, MAPS + 10);
const LOOPS = Number(arg('loops', Math.max(MIN_LOOPS, 2 * MAPS + 1)));
const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: !HEADED,
  args: [
    ...(HEADED ? [] : ['--headless=new']), ...glArgs(), '--mute-audio', '--enable-precise-memory-info',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});
const context = await browser.newContext({ viewport: VIEW });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const cdp = await context.newCDPSession(page);
const summary = { dist: DIST, quality: QUALITY, training: TRAINING, loops: [] };

// Every document: the saved quality (an older build's reload into Training drops the query), the 40 Hz
// toast already seen, and the stopwatch: the first moment the range is live and the first moment Home is
// interactive, polled every 10 ms (re-armed from here before each press).
await page.addInitScript(
  ([quality]) => {
    try {
      if (!localStorage.getItem('unkneel.settings.v1')) localStorage.setItem('unkneel.settings.v1', JSON.stringify({ quality, muted: true, _v: 6 }));
      localStorage.setItem('bl.refreshHintShown', String(Date.now()));
    } catch {
      /* no storage */
    }
    const tc = (window.__tc = { live: 0, home: 0, flyover: 0 });
    setInterval(() => {
      const bl = window.__unkneel;
      try {
        const st = bl?.ctx?.app?.getState?.();
        const g = bl?.ctx?.game;
        if (!tc.live && bl?.ready && st === 'live' && g?.getLocalView?.()?.active && (g.getRemotePlayers?.().length || 0) >= 5) tc.live = Date.now();
        const play = document.querySelector('[data-id="play"]');
        if (!tc.home && st === 'menu' && play && !play.disabled && bl.ctx.net?.getStatus?.() === 'open') tc.home = Date.now();
        if (!tc.flyover && st === 'menu' && document.querySelector('.sh-menu .sh-flyover.is-on')) tc.flyover = Date.now();
      } catch {
        /* a document on its way */
      }
    }, 10);
  },
  [QUALITY],
);

const shotErrors = [];
/** Evidence, never a verdict: a capture that times out (a software frame can take minutes) is recorded, not thrown. */
const shot = async (name) => {
  if (!SHOTS) return;
  const err = await page.screenshot({ path: resolve(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 70, timeout: SHOT_MS })
    .then(() => '', (e) => String((e && e.message) || e).slice(0, 120));
  if (!err) return;
  shotErrors.push(`${name}: ${err}`);
  console.log(`INFO screenshot ${name} failed: ${err}`);
};
/** page.evaluate that survives a document on its way (an older build reloads into and out of Training). */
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
async function until(fn, a, timeout = waitMs(120000), what = 'condition') {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await evalSafe(fn, a).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}
const state = () => evalSafe(() => window.__unkneel?.ctx?.app?.getState?.() || '');
const homeReady = () => until(() => window.__tc?.home || 0, null, waitMs(180000), 'Home interactive');

/** Press a control in one turn and re-arm the stopwatch: returns the press's wall time. */
const press = (selector, arm) =>
  evalSafe(([s, k]) => {
    if (k) window.__tc[k] = 0;
    if (k === 'home') window.__tc.flyover = 0;
    const t = Date.now();
    document.querySelector(s).click();
    return t;
  }, [selector, arm]);

async function openPause() {
  await evalSafe(() => window.__unkneel.ctx.shell.openPanel('pause'));
  await until(() => !!document.querySelector('.sh-pause__item--leave') && document.querySelector('.sh-pause__item--leave').offsetParent !== null, null, waitMs(10000), 'the pause');
}
/** LEAVE then the confirm's LEAVE; returns the wall time of the second press (the leave itself). */
async function leaveFromPause() {
  await evalSafe(() => document.querySelector('.sh-pause__item--leave').click());
  await until(() => !!document.querySelector('[data-id="leave-yes"]') && !document.querySelector('[data-id="leave-yes"]').closest('[hidden]'), null, waitMs(5000), 'the confirm');
  return press('[data-id="leave-yes"]', 'home');
}

/** Stand at ALPHA spawn 0 facing its way (the first knife target 1.6 m ahead, facing back) and fire. */
async function shootTarget(loopN = 0) {
  const placed = await evalSafe((fire) => {
    const bl = window.__unkneel;
    const sp = bl.ctx.mapDef.spawns.alpha[0];
    const s = bl.ctx.game.getLocalState();
    // Aimed at the first knife target's chest where it stands (else straight ahead along the spawn).
    const d = bl.ctx.game.getRemotePlayers().find((v) => v.name === 'Knife 1' && v.alive);
    // Where it should stand (knifeLab.js KNIFE_PIT[0]: 1.6 m straight ahead of ALPHA spawn 0): a misplaced
    // target is a failure of its own, never hidden by the aim.
    const off = d ? Math.hypot(d.x - (sp.x - Math.sin(sp.yaw) * 1.6), d.z - (sp.z - Math.cos(sp.yaw) * 1.6)) : -1;
    const dx = d ? d.x - sp.x : -Math.sin(sp.yaw) * 1.6;
    const dz = d ? d.z - sp.z : -Math.cos(sp.yaw) * 1.6;
    const dist = Math.hypot(dx, dz) || 1.6;
    bl.ctx.game.teleport(sp.x, s.y, sp.z, Math.atan2(-dx, -dz), Math.atan2((d ? d.y : s.y) + 1.2 - (s.y + 1.62), dist));
    // Hold FIRE until the sim counts the hit, then release in the listener: no wall-clock
    // window for a starved frame to miss (touch-training-check's touchStart/touchEnd shape).
    // The old setTimeout(700) pulse could land relative to frame boundaries and never be
    // sampled by the input override at all. The timeout path is cleared by the cleanup below.
    window.__fire = fire;
    bl.ctx.input.setOverride(() => ({ buttons: window.__fire, dx: 0, dy: 0, slot: 0 }));
    window.__hits = 0;
    window.__hitOff = bl.ctx.events.on('combat:hitdealt', () => { window.__hits++; if (window.__hits > 0) window.__fire = 0; });
    return Math.round(off * 100) / 100;
  }, BUTTON.FIRE);
  // Evidence (loop 1 only): the still taken while FIRE is held, before the first hit lands —
  // the one frame that shows held-fire instead of the post-hit tally state. Evidence only.
  if (loopN === 1) await shot(`${String(loopN).padStart(2, '0')}-range-holding`);
  await until(() => (window.__hits || 0) > 0 && Number(document.querySelector('.hud-practice__hits')?.textContent || 0) > 0, null, waitMs(15000), 'the shot and tally').catch(() => {});
  const out = await evalSafe(() => {
    window.__fire = 0;
    window.__unkneel.ctx.input.setOverride(null);
    window.__hitOff?.();
    const num = (c) => Number(document.querySelector(c)?.textContent || 0);
    const out = { hits: window.__hits, shots: num('.hud-practice__shots'), tallyHits: num('.hud-practice__hits'), tally: !document.querySelector('.hud-practice')?.classList.contains('is-hidden') };
    if (out.hits === 0) {
      // What the range looked like (a miss to explain).
      const g = window.__unkneel.ctx.game;
      const v = g.getLocalView();
      const r = (n) => Math.round(n * 100) / 100;
      out.why = {
        map: window.__unkneel.ctx.mapDef?.id, cam: g.getCameraMode(), state: window.__unkneel.ctx.app.getState(),
        me: { x: r(v.x), y: r(v.y), z: r(v.z), yaw: r(v.yaw), pitch: r(v.pitch), alive: v.alive, weapon: v.weaponId },
        targets: g.getRemotePlayers().filter((d) => /Knife/.test(d.name)).map((d) => ({ n: d.name, x: r(d.x), y: r(d.y), z: r(d.z), alive: d.alive, hp: d.health })),
      };
    }
    return out;
  });
  out.placed = placed;
  return out;
}

async function snapshot(name) {
  const parts = [];
  const onChunk = (e) => parts.push(e.chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', onChunk);
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  cdp.off('HeapProfiler.addHeapSnapshotChunk', onChunk);
  writeFileSync(resolve(SNAP, `${name}.heapsnapshot`), parts.join(''));
}

/** Back on Home, settled: memory and what the page holds. */
async function sample() {
  await sleep(3000);
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const heap = await cdp.send('Runtime.getHeapUsage').catch(() => ({ usedSize: 0 }));
  const page_ = await evalSafe((names) => {
    const ctx = window.__unkneel.ctx;
    const info = ctx.engine?.renderer?.info;
    let objects = 0;
    // renderer.info counts GPU-uploaded resources: a geometry/texture uploads only on its first
    // draw, so the count is whatever the last frames' frustums happened to sweep (CI50492877370:
    // bluestone read 72 geometries on its first visit, 81 on its repeat, with the scene graph
    // identical at 84 objects both times). The gate judges what the loaded world owns: the
    // distinct geometries and material textures in the scene graph, which a rebuild reproduces
    // exactly. The uploaded counts stay in the log as evidence.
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
  // Kept to ~1 KB, not rounded to 0.1 MB: the levels-off slope divides this by the repeat
  // cycles, and 0.1 MB rounding put a healthy run exactly on the 0.2 MB/loop budget (CI 51428361588).
  return { heapMB: Math.round((heap.usedSize / 1048576) * 1000) / 1000, ...page_ };
}

try {
  // botplay drives the local player in the PLAY segments, so each bag map is not merely
  // entered but played live at low (the cell credit the low-preset matrix pins here).
  await page.goto(`http://127.0.0.1:${PORT}/?botplay=1`, { timeout: waitMs(120000) });
  await homeReady();
  await sleep(1500);
  await shot('00-home');
  const first = await sample();
  summary.start = first;
  console.log(`start: heap ${first.heapMB} MB, ${first.geometries} geometries (${first.geoUploaded} uploaded), ${first.textures} textures (${first.texUploaded} uploaded), ${first.programs} programs, ${first.objects} objects, ${first.dom} DOM, ${first.listeners} listeners, world ${first.world}`);
  for (let loop = 1; loop <= LOOPS; loop++) {
    // Past the minimum, stop as soon as the clean window holds a same-world geometry pair.
    if (!flag('loops') && loop > MIN_LOOPS && evaluateLevelsOff(summary.loops).pair) break;
    const L = { loop };
    const tag = (s) => `${String(loop).padStart(2, '0')}-${s}`;
    if (TRAINING) {
      // ------------------------------------------------------------ Training ---
      const t0 = await press('[data-id="training"]', 'live');
      const t1 = await until(() => window.__tc?.live || 0, null, waitMs(120000), 'the range live');
      L.openMs = t1 - t0;
      await shot(tag('range'));
      const url = await evalSafe(() => location.pathname + location.search);
      L.url = url;
      const shotRes = await shootTarget(loop);
      L.shoot = shotRes;
      check(`loop ${loop}: Training opens (${L.openMs} ms) and Knife 1 stands where it should and takes the shots`, shotRes.hits > 0 && shotRes.tally && shotRes.tallyHits > 0 && shotRes.placed >= 0 && shotRes.placed < 0.3, JSON.stringify(shotRes));
      await shot(tag('range-shot'));
      const practice = await evalSafe(() => ({
        tags: window.__unkneel.ctx.game.getRemotePlayers().length,
        header: document.querySelector('.hud-header, .hud-score')?.innerText?.replace(/\s+/g, ' ').slice(0, 80) || '',
      }));
      L.practice = practice;
      await openPause();
      const words = await evalSafe(() => ({
        kicker: document.querySelector('.sh-pause__kicker')?.textContent,
        sub: document.querySelector('.sh-pause__sub')?.textContent,
        leave: document.querySelector('.sh-pause__item--leave')?.textContent,
      }));
      check(`loop ${loop}: the pause in the range's words`, words.kicker === 'Practice range' && /Nothing here is scored/.test(words.sub || '') && words.leave === 'Leave training', JSON.stringify(words));
      await shot(tag('range-pause'));
      const r0 = await leaveFromPause();
      const r1 = await homeReady();
      L.returnMs = r1 - r0;
      const fly = await until(() => window.__tc?.flyover || 0, null, waitMs(15000), 'the flyover').catch(() => 0);
      L.flyoverMs = fly ? fly - r0 : null;
      const back = await evalSafe(() => ({ url: location.pathname + location.search, state: window.__unkneel.ctx.app.getState() }));
      check(`loop ${loop}: LEAVE TRAINING is Home again (${L.returnMs} ms; flyover at ${L.flyoverMs} ms)`, back.state === 'menu', JSON.stringify(back));
      await sleep(400);
      await shot(tag('home-back'));
    }
    // --------------------------------------------------------------- match ---
    if (!MATCH) {
      L.sample = await sample();
      if (SNAP && SNAP_AT.includes(loop)) await snapshot(`loop-${loop}`);
      const s = L.sample;
      console.log(`loop ${loop}: open ${L.openMs} ms, return ${L.returnMs} ms (flyover ${L.flyoverMs}) | heap ${s.heapMB} MB, ${s.geometries} geo (${s.geoUploaded} uploaded), ${s.textures} tex (${s.texUploaded} uploaded), ${s.programs} prog, ${s.objects} obj, ${s.dom} DOM, ${s.listeners} listeners, world ${s.world}, ${s.session}, ${s.url}, net queue ${s.queued}`);
      summary.loops.push(L);
      continue;
    }
    const m0 = await press('[data-id="play"]', 'live');
    await until(() => window.__unkneel?.ready && ['preround', 'live'].includes(window.__unkneel.ctx.app.getState()), null, waitMs(120000), 'the match');
    // Played, not merely entered: the bot-driven local must tick (position or tick count
    // advances) while LIVE, on every bag map this loop visits. The baseline is sampled only
    // once LIVE (a preround tick is meaningless and a postmatch -1 would fake-advance).
    // The baseline MUST ride as the evaluate arg: a page-side closure over Node's tick0
    // throws ReferenceError in the page every poll (run 52101237008: tick0 914 sampled,
    // the closure wait burned 60 s, match ended to menu/-1 underneath whatever it did).
    // Room/session/tally are latched in the same read that first sees advancement, so the
    // verdict cannot be re-read after a fast match end has already taken the room away.
    await until(() => window.__unkneel.ctx.app.getState() === 'live', null, waitMs(120000), 'the match live');
    const tick0 = await evalSafe(() => ({ tick: window.__unkneel.ctx.game.getMatch()?.tick ?? -1, x: window.__unkneel.ctx.game.getLocalView()?.x ?? NaN }));
    const advanced = await until(
      (t0) => {
        if (window.__unkneel.ctx.app.getState() !== 'live') return null;
        const g = window.__unkneel.ctx.game;
        const tick = g.getMatch()?.tick ?? -1;
        const x = g.getLocalView()?.x ?? NaN;
        if (!(tick > t0.tick || Math.abs(x - t0.x) > 0.01)) return null;
        return {
          tick,
          room: g.getRoom()?.code || '',
          session: window.__unkneel.ctx.session?.kind || 'n/a',
          tally: !document.querySelector('.hud-practice')?.classList.contains('is-hidden'),
        };
      },
      tick0,
      waitMs(60000),
      'the played match ticking',
    ).catch(() => null);
    L.playedTick = !!advanced && advanced.tick > tick0.tick;
    L.playMs = Date.now() - m0;
    await sleep(2500);
    const inMatch = advanced
      ? { room: advanced.room, session: advanced.session, tally: advanced.tally }
      : await evalSafe(() => ({ room: window.__unkneel.ctx.game.getRoom()?.code || '', session: window.__unkneel.ctx.session?.kind || 'n/a', tally: !document.querySelector('.hud-practice')?.classList.contains('is-hidden') }));
    check(`loop ${loop}: PLAY is an online match (${inMatch.room}), no practice tally, played live (tick advanced)`, inMatch.room && inMatch.room !== 'LOCAL' && !inMatch.tally && L.playedTick, JSON.stringify({ ...inMatch, tick0: tick0.tick, tick1: advanced?.tick ?? null }));
    // The Pause is a client panel only: it stops neither the server's idle clock (findIdle runs for
    // the whole LIVE phase in server/matchFlow.js; polish-1-check sees the warning and the removal
    // over the Pause) nor the match clock, and at --slow 3 this capture may wait SHOT_MS (720 s),
    // past the 120 s kick. Hold the human's idle clock and the match clocks from the tool's own
    // server for the capture only, as bodies/bounty do: a page-side pulse would wait on the same
    // starved frame the shot is waiting for. Clearing it leaves a fresh 120 s for openPause/leave.
    const heldMatch = server.rooms.get(inMatch.room)?.match || null;
    const holdIdle = () => {
      if (!heldMatch) return;
      for (const p of heldMatch.players.values()) if (!p.room?.isBot) p.lastInputChangeAt = heldMatch.time;
      holdMatchClocks(heldMatch);
    };
    holdIdle();
    const idleKeep = heldMatch ? setInterval(holdIdle, 500) : null;
    try {
      await shot(tag('match'));
    } finally {
      if (idleKeep) clearInterval(idleKeep);
    }
    await openPause();
    const mwords = await evalSafe(() => document.querySelector('.sh-pause__item--leave')?.textContent);
    check(`loop ${loop}: the match's pause says LEAVE MATCH`, mwords === 'Leave match', mwords);
    await leaveFromPause();
    await homeReady();
    L.sample = await sample();
    const s = L.sample;
    console.log(`loop ${loop}: open ${L.openMs ?? '-'} ms, return ${L.returnMs ?? '-'} ms (flyover ${L.flyoverMs ?? '-'}), PLAY ${L.playMs} ms | heap ${s.heapMB} MB, ${s.geometries} geo (${s.geoUploaded} uploaded), ${s.textures} tex (${s.texUploaded} uploaded), ${s.programs} prog, ${s.objects} obj, ${s.dom} DOM, ${s.listeners} listeners, world ${s.world}, ${s.session}, ${s.url}`);
    await shot(tag('home-end'));
    summary.loops.push(L);
  }
  // Does it level off? Only over repeat cycles: the loops after the last first visit to a world (the
  // saturation loop). First visits legitimately grow the shared caches (renderer textures and
  // programs, kit packs, V8 code), and the old same-world pair spanned them: CI401 read loop 2 -> 8
  // (five first visits between) as heap 26.4 -> 29.9 MB and textures 132 -> 153, while the
  // post-saturation loops sat flat (textures 153-156, heap +0.1 MB on the one repeat). A real
  // per-loop leak still grows inside that clean interval. Geometries are judged on the latest
  // same-world pair inside it (lib/levelsOff.mjs), not the last loop against its previous visit
  // whenever that was: renderer.info counts every uploaded geometry in the page, and a baseline
  // before saturation spans first visits that legitimately upload encounter caches (soldier
  // lod:team geometries, weapon templates) — run 50498193426 read drydock loop 6 (pre-saturation,
  // under-uploaded: 186 geometries for 198 objects) against loop 10 (+12 across sandhaven's first
  // visit) while the post-saturation repeats sat flat (sandhaven 198 -> 197). The heap may still
  // creep by V8's compiled code (functions optimised as they run): a per-loop slope at or under
  // HEAP_SLOPE_MB passes; uploaded textures within two on the same-world pair (CI 51560633929: the
  // cross-world sat->last span read beacon 153 against bluestone 156 while the beacon pair sat flat),
  // listeners flat, the DOM within twenty.
  const { saturation, lastLoop, repeatCycles, slope, pair, ok: levelsOffOk } = evaluateLevelsOff(summary.loops);
  if (saturation && lastLoop && repeatCycles > 0) {
    const sat = saturation.sample;
    const last = lastLoop.sample;
    const geo = pair
      ? `geometries ${pair.prior.sample.geometries} -> ${pair.next.sample.geometries} (loops ${pair.prior.loop} -> ${pair.next.loop}, same world ${pair.next.sample.world}, post-saturation)`
      : 'geometries no post-saturation same-world pair';
    // Textures are judged on the GPU-uploaded count over the same-world pair (levelsOff.mjs): print
    // that pair, not the per-world census or the cross-world sat->last span, so the line shows the
    // numbers the verdict actually used.
    const tex = pair
      ? `textures uploaded ${pair.prior.sample.texUploaded ?? pair.prior.sample.textures} -> ${pair.next.sample.texUploaded ?? pair.next.sample.textures} (loops ${pair.prior.loop} -> ${pair.next.loop}, same world ${pair.next.sample.world}, post-saturation)`
      : `textures uploaded ${sat.texUploaded ?? sat.textures} -> ${last.texUploaded ?? last.textures}`;
    check(`levels off from loop ${saturation.loop} (every world visited) to loop ${lastLoop.loop} over ${repeatCycles} repeat loop(s): heap ${sat.heapMB} -> ${last.heapMB} MB (${slope.toFixed(3)} MB a loop), ${geo}, ${tex}, listeners ${sat.listeners} -> ${last.listeners}, DOM ${sat.dom} -> ${last.dom}`,
      levelsOffOk);
  } else {
    check(`levels off: no repeat cycle after every world was visited among ${summary.loops.length} loop${summary.loops.length === 1 ? '' : 's'}`, false, `worlds: ${summary.loops.map((l) => l.sample.world ?? '?').join(', ')}; last first visit at loop ${saturation?.loop ?? '?'}`);
  }
  if (TRAINING && summary.loops.length) {
    const mean = (k) => {
      const v = summary.loops.slice(1).map((l) => l[k]).filter((x) => Number.isFinite(x));
      return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
    };
    summary.timing = { openCold: summary.loops[0].openMs, openWarm: mean('openMs'), returnCold: summary.loops[0].returnMs, returnWarm: mean('returnMs'), flyoverCold: summary.loops[0].flyoverMs, flyoverWarm: mean('flyoverMs') };
    const t = summary.timing;
    console.log(`timing: open cold ${t.openCold} ms, warm ${t.openWarm} ms; return cold ${t.returnCold} ms, warm ${t.returnWarm} ms; flyover after leave cold ${t.flyoverCold} ms, warm ${t.flyoverWarm} ms`);
  }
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
      mkdirSync(dirname(JSON_OUT), { recursive: true });
      writeFileSync(JSON_OUT, JSON.stringify(summary, null, 2));
    } catch (e) {
      console.log(`INFO could not write ${JSON_OUT}: ${String((e && e.message) || e).slice(0, 120)}`);
    }
  }
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
}
console.log(results.every(Boolean) ? 'ALL PASS' : `${results.filter((r) => !r).length} FAILED`);
process.exit(results.every(Boolean) ? 0 : 1);
