#!/usr/bin/env node
// Graveyard co-op end to end in TWO real browsers through the player's own paths (release gate: a co-op change is
// played by two independent clients, not one bot run). The server is the real one in this process, on its own port,
// with no accounts (nothing under data/ is opened) and ENABLE_GRAVEYARD=1. Nothing about the zombies is staged.
//
//   Host (A): Home -> mode tag -> Graveyard plate -> PLAY (Quick Play zombies: private, botless, one map).
//   Guest (B): Home, already open; Private room -> the host's five-character code -> Join (mid-match join).
// Graveyard's Quick Play room is private, so the code join is the only way a second player gets in. The wave-1
// intermission (12 s) is held open on the server only while B loads the cemetery in software WebGL, so both
// clients observe "WAVE 01 INCOMING" together and the wave goes live only with both of them in the match.
// Nothing about the zombies' spawns or paths is staged: the survivors simply stand still and the director's own
// spawns must find them.
//
// Asserted (server room truth and both pages' state/DOM):
//   1. both clients are in the same room's match, mode zombies on mapId graveyard (client state + room settings);
//   2. wave 1 spawns enemies (horde.activeCount > 0 within 30 s) and a zombie closes to melee range of a stationary
//      survivor, who takes damage / goes down (server health state and the client's own state) - a timeout is an
//      honest FAIL that names the closest actor, the human healths and what the director had left to spawn;
//   3. the wave counter on both HUDs advances from "WAVE 01 INCOMING · nS" to "WAVE 01 · n REMAINING";
//   4. both HUDs show the zombies plate, a numeric scrap count and a numeric health readout;
//   5. each client renders the other (the remote player's live soldier is in its roster) and neither page throws.
// Screenshots go to --shots: the picker (01), both live HUDs (02/03), both pages at the first living zombie in a
// readable 5-12 m band ahead of each page's standing survivor with line of sight (06/07; a page with none
// before melee falls back to the melee beat), and the tails 04 and 05a/05b after the damage loop (they show
// its outcome - the downed screen or the Debrief - not the wave moment; the 05 Debrief stills wait, bounded,
// for the outcome plate art to load and fade in), plus one on every failure point. Exits 1 on any failed check.
// No local runs on the dev laptop: this is a CI leg (.github/workflows/ci.yml, check graveyard, software WebGL
// on a GitHub runner).
//
//   npx vite build && node tools/graveyard-check.mjs [--port 3189] [--dist dist] [--shots ci-out/graveyard]
//        [--quality low] [--view 1280x720] [--timeout 360] [--slow 3] [--headed] [--chrome <path>]
// --slow N (software WebGL only): scales the wall budgets - the wait for the other player's soldier, the
// held INCOMING window, the wave turning live, wave 1's spawns, the director's walk to melee, a page's own
// notice of damage, the nav planner's cold build and the evidence captures - and the run watchdog with them
// (ci.yml: --slow 3). No capture feeds a check (a picture is evidence, never a verdict): one that times out
// is recorded and the run goes on.
// A software page answers a state read seconds late and the shared sim runs at a fraction of real time
// under its frame backlog, so a wall budget that holds on a GPU run is not evidence there.
import { mkdirSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootToolServer } from './lib/bootServer.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { chromePath } from './lib/chrome.mjs';
import { flag } from './lib/argv.mjs';
import { HEALTH_MAX, PHASE } from '../shared/constants.js';
import { EV } from '../shared/events.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(flag(process.argv, 'port', 3189));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const DIST = resolve(ROOT, flag(process.argv, 'dist', 'dist'));
const SHOTS = resolve(flag(process.argv, 'shots', '.shots/graveyard'));
const QUALITY = flag(process.argv, 'quality', 'low');
const [VW, VH] = String(flag(process.argv, 'view', '1280x720')).split('x').map(Number);
const VIEW = { width: VW || 1280, height: VH || 720 };
/** A slow machine (software WebGL on a runner): the wall budgets, times this. */
// The same test glArgs() makes, not a reading of the chosen renderer: only SwiftShader is slow.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
// A capture waits on a composited frame, which software WebGL (two pages drawing at once on the runner)
// can spend minutes on: 720 s at ci.yml's --slow 3, GPU unchanged. Every shot here is evidence, so a
// failed one is recorded, never thrown at the checks.
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
// The sim is authoritative on its own clock, but a software page's frame backlog starves the shared sim
// it also runs (prediction) and the state reads come back seconds late: the wall budgets scale there.
const TIMEOUT_MS = Math.max(60, Number(flag(process.argv, 'timeout', 360))) * 1000;
// Software scaled-wait maxima at --slow 3 sum to ~2265 s (A live 150, B load/live 120, press 120x2, picker 10, room 30,
// HUD 20, wave live 15, sees 30, planner 30, spawns 30, melee walk 70, damage settle 10; READ_MS and the
// unscaled selector 60/90 not counted). That is the checks' floor only: the goto 120×2, the per-page
// actionability default 30 and every capture (SHOT_MS 240) scale on top. Eight captures sit on the path:
// 01 picker, 02/03 live HUDs, 06/07 at the first readable-band zombie in view (melee fallback), then 04/05a/05b
// after the damage loop, plus the bounded Debrief plate-art waits before 05. A run whose captures all hang to SHOT_MS
// is the degraded case (a capture is evidence, never a verdict): the watchdog fires at 30 min regardless and
// exits 1 after at most its two failure captures (2 × 720 s), still under the 90 min job timeout, and its
// FAIL names the run; the healthy path is minutes, not half an hour. 3× the 360 s default (1080 s) would fire
// the watchdog before the late stages and mask the real failure, so software gets at least 30 min (still well
// under the 90 min job timeout). GPU keeps the plain timeout (360 s).
const TOTAL_MS = SOFTWARE ? Math.max(waitMs(TIMEOUT_MS), 1800000) : TIMEOUT_MS;
const HEADED = process.argv.includes('--headed');
const executablePath = flag(process.argv, 'chrome', chromePath());
const A_LIVE_MS = waitMs(150000);
const B_LIVE_MS = waitMs(120000);
const SEES_MS = waitMs(30000);
const SPAWN_MS = waitMs(30000);
const DAMAGE_MS = waitMs(70000);
// The server shuts its intermission only once the map's nav planner exists (modes/zombies.js); that build
// is sliced onto a timer, so a cold map on a loaded runner owes it a wait of its own.
const PLANNER_MS = waitMs(30000);
/** One page's state read: a frozen main thread must not eat a whole round's budget. */
const READ_MS = waitMs(5000);
// Evidence stills 06/07: a readable living zombie in view, before melee-fill. The old trigger shot at the tool's
// 2.2 m melee threshold and run 53158880604's pair was one dark unreadable mass filling each frame. Band from
// the sim's own geometry: normal melee reach is 1.45 m (2.0 m undertaker, server/zombies.js), the director never
// spawns closer than 18 m to a living survivor (spotEligible d2 < 324, server/modes/zombies.js), and wave-1
// shamblers close at 3.1 m/s (KIND_STATS) - so [5, 12] m sits inside the 18 m spawn floor with ~3.2 s of approach
// before the 2.2 m melee trigger. A 1.8 m zombie spans ~88 px of a 720p frame (70 px at CI's 576p) at 12 m and
// ~207 px at 5 m at the default 103 deg horizontal FOV (verticalFov, shared/ballistics.js) vs ~455 px at 2.2 m.
// View cone: half the narrowest 70 deg FOV setting (client/src/settings.js) so it holds at any player FOV; line
// of sight from the sim's own gaze-cone eye/chest heights (server/zombies.js sprinter latch: 1.62 / 1.4).
const STILL_MIN_M = 5;
const STILL_MAX_M = 12;
const STILL_VIEW_COS = Math.cos((35 * Math.PI) / 180);
const STILL_EYE_Y = 1.62;
const STILL_CHEST_Y = 1.4;
const INCOMING = /^WAVE 01 INCOMING · \d+S$/;
const WAVE_LIVE = /^WAVE 01 · \d+ REMAINING$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(SHOTS, { recursive: true });

const t0 = Date.now();
const el = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  return ok;
}

let A = null;
let B = null;
const consoleErrors = [];
const pageErrors = [];
const shotErrors = [];

async function shot(client, name) {
  try {
    await client.page.screenshot({ path: join(SHOTS, `${name}.png`), timeout: SHOT_MS });
    return true;
  } catch (err) {
    const why = String(err?.message || err).split('\n')[0];
    shotErrors.push(`${name}: ${why}`);
    console.log(`INFO screenshot ${name}: ${why}`);
    return false;
  }
}

/** Read one page's live client state (server truth as this client holds it). */
const READ = () => {
  const ctx = window.__unkneel?.ctx;
  const g = ctx?.game;
  const m = g?.getMatch?.() || null;
  const s = g?.getLocalState?.() || null;
  const z = g?.getZombiesState?.() || null;
  const w = z?.waveInfo || null;
  return {
    app: ctx?.app?.getState?.() ?? null,
    net: ctx?.net?.getStatus?.() ?? null,
    room: g?.getRoom?.()?.code ?? null,
    loadedMap: ctx?.app?.getLoadedMapId?.() ?? null,
    match: m ? { mode: m.mode ?? null, mapId: m.mapId ?? null, phase: m.phase ?? null } : null,
    localId: g?.getLocalId?.() ?? 0,
    local: s ? { alive: !!s.alive, downed: !!s.downed, hp: Math.round(Number(s.health) || 0) } : null,
    zombies: w ? { wave: w.wave, intermissionMs: w.intermissionMs, remaining: w.remaining } : null,
  };
};

/** Read the HUD elements a player reads in Graveyard: the plate's wave line and scrap, the vitals numeral. */
const READ_HUD = () => {
  const q = (sel) => document.querySelector(sel);
  const plate = q('.hud-zombies');
  const vitals = q('.hud-vitals');
  return {
    plateOn: !!plate && plate.classList.contains('is-on'),
    wave: q('.hud-zombies__wave')?.textContent?.trim() || '',
    scrap: q('.hud-zombies__scrap-value')?.textContent?.trim() || '',
    health: q('.hud-vitals__num')?.textContent?.trim() || '',
    vitalsShown: !!vitals && !vitals.classList.contains('is-hidden'),
  };
};

const read = (client) => client.page.evaluate(READ);
/** The same read, given up on after READ_MS (null, as the callers already handle): a software page's main
 * thread can be a frame or more behind for seconds, and a read that never answers would eat the round. */
const readIn = (client) => Promise.race([read(client).catch(() => null), sleep(READ_MS).then(() => null)]);
const readHud = (client) => client.page.evaluate(READ_HUD);
/** Arm one page's frame recorder for the roster check: every rAF tick logs the remote ids whose live soldier
 * exists in this client's roster (`_dev.liveSoldier`, the same predicate the check always used). A software page starved to ~1 FPS answers an
 * evaluate seconds late, so the recorder reads the roster on the game's own frame cadence and the driver
 * only reads its verdict later (the nav-check-screens-v3 board-held pattern). */
const armSees = (client) => client.page.evaluate(() => {
  const R = (window.__graveSees = []);
  window.__graveSeesStop = false;
  const tick = () => {
    if (window.__graveSeesStop) return;
    try {
      const ctx = window.__unkneel?.ctx;
      const dev = ctx?.characters?._dev;
      const views = ctx?.game?.getRemotePlayers?.() || [];
      const ids = [];
      for (let i = 0; i < views.length; i++) {
        const id = views[i]?.id;
        if (id > 0 && dev?.liveSoldier?.(id)) ids.push(id);
      }
      if (R.length < 9000) R.push(ids);
    } catch {
      // a transient read must not kill the recorder chain
    }
    if (!window.__graveSeesStop) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}).catch(() => null);
/** One page's recorded verdict: did any recorded frame hold `id`'s live soldier, and how many frames ran. */
const readSees = (client, id) => Promise.race([
  client.page.evaluate((targetId) => {
    const R = window.__graveSees;
    if (!Array.isArray(R)) return null;
    return { frames: R.length, sees: R.some((ids) => ids.includes(targetId)) };
  }, id).catch(() => null),
  sleep(READ_MS).then(() => null),
]);
const fmtHud = (h) => `plate ${h.plateOn}, wave "${h.wave}", scrap "${h.scrap}", health "${h.health}", vitalsShown ${h.vitalsShown}`;

/** The Debrief's outcome plate art is a div background set on Image.onload and faded in over 900 ms
 * (screenPostmatch.js setPlate). On a starved software page the tail still can beat that load/fade and
 * catch the bare panel, so wait (bounded, driver-polled) for the plate layer to be opaque before a
 * Debrief still: 'ready', 'none' (no Debrief screen mounted, returns at once) or the last state. */
async function waitDebriefPlate(client, ms) {
  const until = Date.now() + ms;
  for (;;) {
    const st = await Promise.race([
      client.page.evaluate(() => {
        const post = document.querySelector('.sh-post');
        if (!post) return 'none';
        const plate = post.querySelector('.sh-post__plate');
        const img = post.querySelector('.sh-post__plateimg');
        if (!img || !img.classList.contains('is-ready')) return 'loading';
        const op = (el) => Number.parseFloat(getComputedStyle(el).opacity);
        if (op(img) < 0.9 || (plate && op(plate) < 0.9)) return 'fading';
        return 'ready';
      }).catch(() => null),
      sleep(READ_MS).then(() => null),
    ]);
    if (st === 'ready' || st === 'none') return st;
    if (Date.now() >= until) return st || 'unreadable';
    await sleep(250);
  }
}

/** The last non-null probe: the room is torn down after a wipe, and the tail still has to print it. */
let lastProbe = null;

/** The server's own view of the Graveyard match: humans, the horde and the director's counters. */
function serverProbe(room) {
  const m = room?.match;
  if (!m) return null;
  const d = m.zombies || null;
  const h = m.horde || null;
  const humans = [];
  for (const p of m.players.values()) if (p.room && !p.room.isBot) humans.push(p);
  let minDist = Infinity;
  let closest = null;
  let standing = 0;
  const readable = [];
  if (h && d) {
    for (const p of humans) {
      const s = p.state;
      if (!p.hasEntity || !s.alive || s.downed) continue;
      standing++;
      let seen = null;
      for (const a of h.actors) {
        if (!a.active || !a.alive) continue;
        const dx = a.x - s.x;
        const dz = a.z - s.z;
        const dist = Math.hypot(dx, dz);
        if (dist < minDist) {
          minDist = dist;
          closest = { kind: a.kind, dist: +dist.toFixed(2), actorId: a.id, targetId: p.id };
        }
        // Still 06/07 candidate: nearest living zombie in the readable band, ahead of this survivor's yaw
        // (the sim's forward is (-sin yaw, -cos yaw), shared/math.js forwardFromYaw) and in line of sight.
        if (dist >= STILL_MIN_M && dist <= STILL_MAX_M && Number.isFinite(s.yaw)
          && (dx * -Math.sin(s.yaw) + dz * -Math.cos(s.yaw)) / dist >= STILL_VIEW_COS
          && (!seen || dist < seen.dist)
          && m.world?.lineOfSight?.(s.x, s.y + STILL_EYE_Y, s.z, a.x, a.y + STILL_CHEST_Y, a.z)) {
          seen = { kind: a.kind, dist: +dist.toFixed(2), actorId: a.id, targetId: p.id };
        }
      }
      if (seen) readable.push(seen);
    }
  }
  lastProbe = {
    phase: m.phase,
    mode: m.mode.id,
    mapId: m.mapDef.id,
    humans: humans.map((p) => ({
      id: p.id, loaded: !!p.loaded, entity: !!p.hasEntity, alive: !!p.state.alive,
      downed: !!p.state.downed, hp: Math.round(p.state.health),
    })),
    entities: humans.filter((p) => p.hasEntity && p.state.alive).length,
    active: h ? h.activeCount : 0,
    wave: d ? d.wave : null,
    reserves: d ? d.reserves : null,
    spawned: d ? d.spawned : null,
    pending: d ? (d.pendingKinds?.length || 0) + (d.pendingGrave ? 1 : 0) : 0,
    intermissionOpen: d ? !!d.intermissionOpen : false,
    intermissionMs: d ? Math.max(0, Math.round(d.intermissionUntil - m.time)) : null,
    planner: !!(h?.entry?.planner),
    wiped: d ? !!d.wiped : false,
    result: m.zombieResult || null,
    standing,
    minDist: Number.isFinite(minDist) ? +minDist.toFixed(2) : null,
    closest,
    readable,
  };
  return lastProbe;
}

process.env.ENABLE_GRAVEYARD = process.env.ENABLE_GRAVEYARD ?? '1';
const server = await bootToolServer({ port: PORT, distDir: DIST });
const rooms = server.rooms;
// launchOnly: bootPage emits literal --headless=new (headlessArg auto) and glArgs() itself; mute, the
// original's second literal --ignore-gpu-blocklist, window-size and the three backgrounding flags ride
// extraArgs verbatim, in the original order, so the args array is the original's byte for byte.
const { browser } = await bootPage({
  executablePath,
  headless: !HEADED,
  headlessArg: 'auto',
  launchOnly: true,
  extraArgs: [
    '--mute-audio', '--ignore-gpu-blocklist', `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});

async function openClient(tag, url) {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  const page = await context.newPage();
  // Playwright's default 30 s actionability (clicks, fills, evaluates) is a GPU figure: a software page
  // stalled on its own frames needs longer, or a click dies while the page is merely slow.
  page.setDefaultTimeout(waitMs(30000));
  page.on('pageerror', (e) => {
    const text = `${tag} pageerror: ${String(e?.message || e).slice(0, 240)}`;
    pageErrors.push(text);
    console.log(`INFO ${text}`);
  });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = `${tag} console: ${m.text().slice(0, 240)}`;
    if (!consoleErrors.includes(text)) { consoleErrors.push(text); console.log(`INFO ${text}`); }
  });
  await page.goto(url, { waitUntil: 'load', timeout: waitMs(120000) });
  await watchLoadFailures(page);
  return { tag, context, page };
}

/**
 * Record the page's own LOAD_FAILED from the app's event bus before the player acts: the overlay does not
 * carry its detail. Installed before A's PLAY and B's join, so a failed load is never missed.
 */
async function watchLoadFailures(page) {
  await page.waitForFunction(() => !!window.__unkneel?.ctx?.events?.on, null, { timeout: waitMs(60000), polling: 100 });
  await page.evaluate((name) => {
    window.__graveLoadFailed = null;
    window.__unkneel.ctx.events.on(name, (p) => {
      if (p?.code === 'LOAD_FAILED') window.__graveLoadFailed = { detail: String(p.detail ?? ''), message: String(p.message ?? '') };
    });
  }, EV.NET_ERROR);
}

/**
 * The settle predicate both live waits use. A wait ends on 'live', or on a FINAL disconnect: LOAD_FAILED
 * (recorded by watchLoadFailures) leaves the app 'disconnected' with the socket still open - net open,
 * held false, no retry (app.js NET_ERROR -> disconnect(false)). A held drop is recoverable, not final: the
 * seat is held, net is closed and retrying, and the rebind returns through loading -> MATCH_INCOMING ->
 * live (60f14e90), so it never settles here. VERSION's final close leaves the socket closed with no retry,
 * which this cannot tell from a retry in backoff: it is left to the budget's timeout, and the failure
 * detail prints the overlay.
 */
const SETTLED = () => {
  const ctx = window.__unkneel?.ctx;
  const app = ctx?.app?.getState?.();
  if (app === 'live') return true;
  return app === 'disconnected' && ctx?.net?.getStatus?.() === 'open' && !!window.__graveLoadFailed;
};

/** The last match-load error the app itself reported (the errors array also carries other sources, so
 * `.at(-1)` is not it): its source names which load bound gave up. */
const FAIL_DETAIL = () => {
  const errors = window.__unkneel?.errors || [];
  let loadMatch = null;
  for (let i = errors.length - 1; i >= 0; i--) {
    if (String(errors[i]?.source || '').startsWith('loadMatch.')) { loadMatch = errors[i]; break; }
  }
  return {
    kicker: document.querySelector('.sh-lost .sh-kicker')?.textContent?.trim() || '',
    title: document.querySelector('.sh-lost .bl-title')?.textContent?.trim() || '',
    loadDetail: window.__graveLoadFailed?.detail || '',
    loadMatch: loadMatch ? `${loadMatch.source}: ${loadMatch.message || ''}` : '',
  };
};
const readFail = (client) => client.page.evaluate(FAIL_DETAIL).catch(() => null);
const fmtFail = (o) => !o
  ? 'unreadable'
  : `"${o.kicker}" / "${o.title}" (LOAD_FAILED detail ${o.loadDetail || '-'}, ${o.loadMatch || 'no loadMatch error'})`;

/** The Quick Play Graveyard room this server just opened (ours: the only zombies room). */
async function waitZombieRoom(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    for (const r of rooms.rooms.values()) if (r.settings.mode === 'zombies' && r.players.size > 0) return r;
    await sleep(150);
  }
  return null;
}

/**
 * Press a shell control in the page once it exists, is enabled and has a box. Playwright's click
 * waits for two stable frames, which a software page starved of frames by a live sibling page may
 * never produce inside its timeout - B's click on the private tile died that way at 90 s (run
 * 50487587242) though the tile was present (onboarding-crowd/twoplayer press the same way). The
 * first replacement, an in-page waitForFunction poll, still died at the same 90 s on the private
 * tile (run 50506031738, main:447): its chained setTimeout polls need the starved page's own main
 * thread, beside a live sibling rendering at ~1 fps, and the bare timeout named neither the
 * selector's state nor whether a probe ever answered - the failure screenshot showed the tile
 * present, enabled-looking and boxed. So the poll now runs from here: one evaluate at a time
 * probes selector/disabled/box and clicks in that same evaluate when ready (armClick's listener
 * re-checks disabled, menuNav.js:18), raced only against the whole remaining budget. The previous
 * per-slice race (15 s at --slow 3) failed a press that had landed (run 50580742053): the failure
 * screenshot showed the Private room modal open, i.e. a raced-out probe had executed its click in
 * a later main-thread yield and the slice had already discarded its result, while every following
 * slice timed out the same way behind yields further apart than the slice. One outstanding probe
 * also keeps the JOIN ordering the queue used to provide: no later probe exists to fire after a
 * pressed one (and a pressed JOIN reads disabled/pending anyway, panelRoom.js:132). The press is
 * unchanged and the caller's downstream wait stays the verdict, but the budget is the file's goto /
 * B-live class (120 s base, scaled), not the replaced click's 30 s: run 51439040210 starved B's main
 * thread beside live A for the whole scaled 90 s (no evaluate answered, 3 checks already passed),
 * while goto below and B_LIVE_MS already budget a software page beside a live sibling at 120 s.
 * A timeout throws the last probe (or that no evaluate
 * ever answered), so the next failure names the selector's actual state.
 */
async function pressWhenReady(page, selector) {
  await page.bringToFront().catch(() => {});
  const budgetMs = waitMs(120000);
  const until = Date.now() + budgetMs;
  let probe = null;
  const SPENT = {};
  for (;;) {
    const leftMs = until - Date.now();
    if (leftMs <= 0) break;
    // One probe outstanding, raced against the remaining budget only: a probe queued behind a
    // >slice-long starved frame still executes and clicks when the thread yields, and its result
    // must count whenever it lands inside the budget (see the header: run 50580742053's modal
    // was open while every slice reported no answer).
    const r = await Promise.race([
      page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return { exists: false, disabled: null, w: 0, h: 0, hidden: document.hidden, clicked: false };
        const b = el.getBoundingClientRect();
        const ready = !el.disabled && b.width > 0 && b.height > 0;
        if (ready) el.click();
        return { exists: true, disabled: !!el.disabled, w: Math.round(b.width), h: Math.round(b.height), hidden: document.hidden, clicked: ready };
      }, selector).catch(() => null),
      sleep(leftMs).then(() => SPENT),
    ]);
    if (r === SPENT) break;
    if (r) {
      probe = r;
      if (r.clicked) return;
    }
    if (Date.now() < until) await sleep(250);
  }
  throw new Error(`pressWhenReady: ${selector} never ready in ${budgetMs / 1000}s (probe ${
    probe ? `exists ${probe.exists}, disabled ${probe.disabled}, box ${probe.w}x${probe.h}, docHidden ${probe.hidden}` : 'no evaluate answered (page main thread starved)'})`);
}

// The wave-1 intermission is held open only while the guest's page loads its map (software WebGL is slow), and
// the humans' idle clocks are reset while they stand still for the check (the idle kick is 120 s).
let heldRoom = null;
let holdIntermission = false;
const holdTimer = setInterval(() => {
  const m = heldRoom?.match;
  if (!m) return;
  for (const p of m.players.values()) if (p.room && !p.room.isBot) p.lastInputChangeAt = m.time;
  if (holdIntermission && m.phase === PHASE.LIVE && m.zombies) {
    m.zombies.intermissionOpen = true;
    m.zombies.intermissionUntil = Math.max(m.zombies.intermissionUntil, m.time + 5000);
  }
}, 200);

async function waitHuds(ms) {
  const until = Date.now() + ms;
  let a = null;
  let b = null;
  // Each page's own sighting of the line is latched across polls: at a software frame rate the two pages
  // need not show "INCOMING" in the same poll, and the hold extends the window, not the poll's timing.
  let seenInA = false;
  let seenInB = false;
  for (;;) {
    [a, b] = await Promise.all([readHud(A), readHud(B)]);
    seenInA ||= a.plateOn && INCOMING.test(a.wave);
    seenInB ||= b.plateOn && INCOMING.test(b.wave);
    if ((seenInA && seenInB) || Date.now() >= until) break;
    await sleep(400);
  }
  return { a, b, seenInA, seenInB };
}

async function waitWaveLive(ms) {
  const until = Date.now() + ms;
  let out = null;
  for (;;) {
    const [ha, hb, sa, sb] = await Promise.all([readHud(A), readHud(B), read(A), read(B)]);
    out = { ha, hb, sa, sb };
    const live = (h, s) => h.plateOn && WAVE_LIVE.test(h.wave) && !!s.zombies && s.zombies.intermissionMs === 0;
    if ((live(ha, sa) && live(hb, sb)) || Date.now() >= until) break;
    await sleep(300);
  }
  return out;
}

async function main() {
  // A software page's own match-load deadlines stretch with the same multiplier (app.js ?slow=).
  const base = `http://127.0.0.1:${PORT}/?quality=${encodeURIComponent(QUALITY)}&mute=1${SOFTWARE && SLOW > 1 ? `&slow=${SLOW}` : ''}`;

  // ---- host: Home -> mode tag -> Graveyard plate -> PLAY ----
  A = await openClient('A', base);
  await A.page.waitForSelector('[data-id="play"]', { timeout: waitMs(60000) });
  await A.page.waitForFunction(() => {
    const b = document.querySelector('[data-id="play"]');
    return !!b && !b.disabled && window.__unkneel?.ctx?.net?.getStatus?.() === 'open';
  }, null, { timeout: waitMs(60000), polling: 250 });
  await A.page.click('[data-id="modes"]');
  await A.page.waitForSelector('.sh-mode__grid [data-id="mode-zombies"]', { timeout: waitMs(15000) });
  await A.page.click('.sh-mode__grid [data-id="mode-zombies"]');
  // The plate's aria-checked lands with the panel's own frame, not with the click: read it only once the
  // attribute says the plate is picked (a software frame is a second away), and fail on the read if never.
  await A.page.waitForFunction(
    () => document.querySelector('.sh-mode__grid [data-id="mode-zombies"]')?.getAttribute('aria-checked') === 'true',
    null, { timeout: waitMs(10000), polling: 250 },
  );
  const picked = await A.page.evaluate(() => ({
    lit: document.querySelector('.sh-mode__grid [data-id="mode-zombies"]')?.getAttribute('aria-checked') === 'true',
    note: document.querySelector('.sh-mode__note')?.textContent?.trim() || '',
  }));
  await shot(A, '01-picker-graveyard');
  check('menu: the picker offers Graveyard, the plate is chosen and the foot names it',
    picked.lit && /Graveyard/.test(picked.note), `aria-checked lit ${picked.lit}, note "${picked.note}"`);
  await A.page.click('[data-id="play-mode"]');

  const room = await waitZombieRoom(waitMs(30000));
  if (!room) {
    await shot(A, 'fail-no-room');
    check('server: Quick Play opened a zombies room', false,
      `rooms: ${[...rooms.rooms.values()].map((r) => `${r.code}:${r.settings.mode}`).join(', ') || 'none'}`);
    return;
  }
  heldRoom = room;
  holdIntermission = true;
  console.log(`INFO room ${room.code} opened (${room.settings.mode}/${room.settings.mapId}) at ${el()}`);

  // ---- guest: Home, already up, while the host loads ----
  B = await openClient('B', base);
  await B.page.waitForSelector('[data-id="private"]', { timeout: waitMs(90000) });
  await B.page.waitForFunction(() => window.__unkneel?.ctx?.net?.getStatus?.() === 'open', null, { timeout: waitMs(60000), polling: 250 });
  // Arm both pages' roster recorders before B joins: every frame from here on is logged in-page, so the
  // roster check after B is live judges the pages' own painted frames, not a late driver sample.
  await Promise.all([armSees(A), armSees(B)]);

  // ---- host live ----
  const aSettled = await A.page.waitForFunction(SETTLED, null, { timeout: A_LIVE_MS, polling: 250 })
    .then(() => true, () => false);
  const sa = await read(A);
  if (!aSettled || sa.app !== 'live') {
    const overlay = await readFail(A);
    await shot(A, 'fail-a-never-live');
    check('A: Quick Play Graveyard reaches a live match', false,
      `app ${sa.app}, net ${sa.net}, match ${JSON.stringify(sa.match)}, loaded map ${sa.loadedMap}, room ${sa.room}; overlay ${fmtFail(overlay)}; server humans ${JSON.stringify(serverProbe(room)?.humans)}`);
    return;
  }
  const sp1 = serverProbe(room);
  check('A: client state is a live zombies match on mapId graveyard',
    sa.app === 'live' && sa.match?.mode === 'zombies' && sa.match?.mapId === 'graveyard' && sa.loadedMap === 'graveyard',
    `app ${sa.app}, match ${JSON.stringify(sa.match)}, loaded map ${sa.loadedMap}, room ${sa.room}, ${el()}`);
  check('server: the room is a zombies match on graveyard',
    room.settings.mode === 'zombies' && room.settings.mapId === 'graveyard' && sp1?.mode === 'zombies' && sp1?.mapId === 'graveyard',
    `room ${room.settings.mode}/${room.settings.mapId}, match ${sp1?.mode}/${sp1?.mapId}, phase ${sp1?.phase}, humans ${sp1?.humans.length}`);

  // ---- guest joins by the room code, from the Private room panel ----
  // pressWhenReady/keyboard.type, not page.click/fill (their actionability waits starve beside the live
  // host page; see the helper). The code-field wait keeps its 15 s budget, now interval-polled for
  // enabled-with-a-box; typing into the focused field is the player's own input path into it.
  await pressWhenReady(B.page, '[data-id="private"]');
  await B.page.waitForFunction(() => {
    const el = document.querySelector('.sh-modal--room .sh-room__code');
    if (!el || el.disabled) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }, null, { timeout: waitMs(15000), polling: 250 });
  await B.page.evaluate(() => document.querySelector('.sh-modal--room .sh-room__code').focus());
  await B.page.keyboard.type(room.code);
  // A starved page can drop keystrokes the same way it drops frames: read the field back and retype
  // whole when it does not hold the room's code (bounded attempts; an unreadable read also retypes).
  // The JOIN gate below stays the verdict either way (whole code + online, panelRoom.js:132): a field
  // still short at the press times out there naming the probe, never a bypass.
  for (let attempt = 0; attempt < 3; attempt++) {
    const got = await Promise.race([
      B.page.evaluate(() => document.querySelector('.sh-modal--room .sh-room__code')?.value ?? null).catch(() => null),
      sleep(READ_MS).then(() => null),
    ]);
    if (got === room.code) break;
    console.log(`INFO B room-code field held "${got ?? 'unreadable'}" after typing on attempt ${attempt + 1} (want "${room.code}"); retyping`);
    await B.page.keyboard.press('Control+a');
    await B.page.keyboard.type(room.code);
  }
  await pressWhenReady(B.page, '.sh-modal--room [data-id="join"]');
  // Fail fast at the disconnect overlay: see SETTLED for what settles as final and what is a recoverable drop.
  const bSettled = await B.page.waitForFunction(SETTLED, null, { timeout: B_LIVE_MS, polling: 250 })
    .then(() => true, () => false);
  const sb = await read(B);
  if (!bSettled || sb.app !== 'live') {
    const spb = serverProbe(room);
    const overlay = await readFail(B);
    await shot(B, 'fail-b-never-live');
    await shot(A, 'fail-b-never-live-a');
    check('B: joins the host\'s room by its code and reaches a live match', false,
      `B app ${sb.app}, room ${sb.room}, net ${sb.net}; overlay ${fmtFail(overlay)}; ` +
      `server humans ${JSON.stringify(spb?.humans)}, horde active ${spb?.active}`);
    return;
  }
  const sp2 = serverProbe(room);
  check('B: joined the host\'s room by code and is live in the same match',
    sb.app === 'live' && sb.room === room.code && sa.room === room.code,
    `B app ${sb.app}, B room ${sb.room}, A room ${sa.room}, room ${room.code}, ${el()}`);
  check('B: client state is the same zombies match on mapId graveyard',
    sb.match?.mode === 'zombies' && sb.match?.mapId === 'graveyard' && sb.loadedMap === 'graveyard' && sp2?.entities === 2,
    `B match ${JSON.stringify(sb.match)}, loaded map ${sb.loadedMap}; server ${sp2?.mode}/${sp2?.mapId}, humans with an entity ${sp2?.entities}/2`);

  // ---- each client renders the other: the remote player's live soldier is in its roster ----
  // Judge the recorders armed before B joined (CI run 53055376274: A at 1 FPS, every live sample over the
  // 8 s ×3 window missed the frame its roster was built on, while B rendered A). Both pages must have
  // recorded the other's id on some frame; a genuinely missing soldier records none and still fails.
  let aSeesB = false;
  let bSeesA = false;
  let aFrames = 0;
  let bFrames = 0;
  const seesUntil = Date.now() + SEES_MS;
  for (;;) {
    const [ra, rb] = await Promise.all([readSees(A, sb.localId), readSees(B, sa.localId)]);
    if (ra) { aSeesB = ra.sees; aFrames = ra.frames; }
    if (rb) { bSeesA = rb.sees; bFrames = rb.frames; }
    if ((aSeesB && bSeesA) || Date.now() >= seesUntil) break;
    await sleep(300);
  }
  A.page.evaluate(() => { window.__graveSeesStop = true; }).catch(() => {});
  B.page.evaluate(() => { window.__graveSeesStop = true; }).catch(() => {});
  check('each client sees the other: the remote player\'s soldier is in both live rosters',
    sa.localId > 0 && sb.localId > 0 && sa.localId !== sb.localId && aSeesB && bSeesA,
    `A #${sa.localId} sees B: ${aSeesB} (${aFrames} frames), B #${sb.localId} sees A: ${bSeesA} (${bFrames} frames)`);

  // ---- HUD (wave 1 incoming, held open on both pages) ----
  const huds = await waitHuds(waitMs(20000));
  const hudIn = (h, seenIn) => h.plateOn && (seenIn || INCOMING.test(h.wave)) && /^\d+$/.test(h.scrap) && /^\d+$/.test(h.health) && h.vitalsShown;
  check('HUD A: zombies plate, WAVE 01 INCOMING, numeric scrap and health are showing', hudIn(huds.a, huds.seenInA), fmtHud(huds.a));
  check('HUD B: zombies plate, WAVE 01 INCOMING, numeric scrap and health are showing', hudIn(huds.b, huds.seenInB), fmtHud(huds.b));
  await shot(A, '02-live-a');
  await shot(B, '03-live-b');

  // ---- release the intermission: both HUDs must turn the wave line live ----
  // The server shuts the intermission only once its nav planner exists, and that build is sliced onto a
  // timer from the map's first tick: released into a cold planner, the wave stays shut until the wait
  // below runs out. Wait for it while the hold still resets the idle clocks, then clear both fields in
  // one go - the hold's own tick would otherwise re-open what the release closed.
  let plannerReady = serverProbe(room)?.planner === true;
  const plannerUntil = Date.now() + PLANNER_MS;
  while (!plannerReady && Date.now() < plannerUntil) {
    await sleep(200);
    plannerReady = serverProbe(room)?.planner === true;
  }
  check('server: the room\'s nav planner is ready before the wave is released', plannerReady,
    `planner ${plannerReady}, ${el()}`);
  holdIntermission = false;
  if (room.match?.zombies) {
    room.match.zombies.intermissionOpen = false;
    room.match.zombies.intermissionUntil = room.match.time;
  }
  const wave = await waitWaveLive(waitMs(15000));
  const waveLive = (h, s) => h.plateOn && WAVE_LIVE.test(h.wave) && !!s.zombies && s.zombies.intermissionMs === 0;
  check('wave counter: both HUDs advance from WAVE 01 INCOMING to WAVE 01 · N REMAINING',
    waveLive(wave.ha, wave.sa) && waveLive(wave.hb, wave.sb),
    `A "${wave.ha.wave}" (intermission ${wave.sa.zombies?.intermissionMs ?? '-'} ms), B "${wave.hb.wave}" (intermission ${wave.sb.zombies?.intermissionMs ?? '-'} ms)`);

  // ---- wave 1 spawns ----
  const spawnUntil = Date.now() + SPAWN_MS;
  let sp = serverProbe(room) ?? lastProbe;
  while (Date.now() < spawnUntil && sp.active === 0 && !sp.result && !sp.wiped) {
    await sleep(200);
    sp = serverProbe(room) ?? lastProbe;
  }
  check(`zombies: wave 1 spawns enemies within ${SPAWN_MS / 1000} s`, sp.active > 0,
    `active ${sp.active}, spawned ${sp.spawned}, reserves ${sp.reserves}, pending ${sp.pending}, planner ${sp.planner}, wave ${sp.wave}`);

  // ---- a zombie closes on a stationary survivor and does damage (nothing staged: the director's own walk) ----
  const start = {
    at: Date.now(), melee: null, closest: null, serverDmgAt: 0, clientDmgAt: 0,
    clientMin: { A: Infinity, B: Infinity }, downed: false, dead: false, outcome: null,
  };
  // 06/07 evidence: each page fires once, at the first living zombie inside the readable band ahead of its own
  // standing survivor's camera (run 53158880604: the melee-range pair was an unreadable dark mass). A page with
  // no readable-band zombie before melee falls back to today's melee beat below; evidence only, never a check.
  const stillNames = { A: '06-zombies-a', B: '07-zombies-b' };
  const stillLocal = { A: sa.localId, B: sb.localId };
  const stillTaken = { A: false, B: false };
  let iter = 0;
  for (;;) {
    const live = serverProbe(room);
    if (!live) {
      // The loop starts only after the wave went live, so a null probe here is the match torn down (a wipe),
      // not a pre-load transient: never replay lastProbe as if it were live.
      start.outcome = 'match ended before probe';
      break;
    }
    sp = live;
    if (sp.closest && (!start.closest || sp.closest.dist < start.closest.dist)) {
      start.closest = { ...sp.closest, at: +((Date.now() - start.at) / 1000).toFixed(1) };
    }
    const due = [];
    for (const key of ['A', 'B']) {
      if (stillTaken[key]) continue;
      const r = (sp.readable || []).find((c) => c.targetId === stillLocal[key]);
      if (!r) continue;
      stillTaken[key] = true;
      console.log(`INFO graveyard: ${stillNames[key]} at readable ${r.kind} #${r.actorId} ${r.dist} m of #${r.targetId} (${((Date.now() - start.at) / 1000).toFixed(1)} s)`);
      due.push(shot(key === 'A' ? A : B, stillNames[key]));
    }
    if (due.length) await Promise.all(due);
    if (sp.closest && sp.closest.dist <= 2.2 && !start.melee) {
      start.melee = { ...sp.closest, at: +((Date.now() - start.at) / 1000).toFixed(1) };
      // Fallback hit beat for a page that never saw a readable-band zombie: the first zombie at melee range on
      // standing survivors, before the downed screen or the Debrief replaces the view. Evidence only: a failed
      // shot never feeds the checks.
      const fallback = [];
      for (const key of ['A', 'B']) {
        if (stillTaken[key]) continue;
        stillTaken[key] = true;
        console.log(`INFO graveyard: ${stillNames[key]} fallback at melee (${sp.closest.kind} ${sp.closest.dist} m); no readable-band zombie in view of #${stillLocal[key]}`);
        fallback.push(shot(key === 'A' ? A : B, stillNames[key]));
      }
      if (fallback.length) await Promise.all(fallback);
    }
    const serverHurt = sp.humans.some((h) => h.entity && (h.hp < HEALTH_MAX || h.downed || !h.alive));
    if (serverHurt && !start.serverDmgAt) start.serverDmgAt = Date.now();
    if (sp.humans.some((h) => h.downed)) start.downed = true;
    if (sp.humans.some((h) => h.entity && !h.alive)) start.dead = true;
    if (iter++ % 3 === 0) {
      const [ca, cb] = await Promise.all([readIn(A), readIn(B)]);
      for (const [key, s] of [['A', ca], ['B', cb]]) {
        if (!s) continue;
        if (s.local) {
          start.clientMin[key] = Math.min(start.clientMin[key], s.local.hp);
          if (s.local.hp < HEALTH_MAX || s.local.downed || !s.local.alive) {
            if (!start.clientDmgAt) start.clientDmgAt = Date.now();
          }
        } else if (s.app === 'postmatch') {
          if (!start.clientDmgAt) start.clientDmgAt = Date.now();
        }
      }
    }
    if (start.melee && start.serverDmgAt && start.clientDmgAt) break;
    if (sp.result || sp.wiped) break;
    if (start.serverDmgAt && Date.now() - start.serverDmgAt > waitMs(10000)) break;
    if (Date.now() - start.at >= DAMAGE_MS) break;
    await sleep(150);
  }
  const endLive = serverProbe(room);
  const endProbe = endLive ?? lastProbe;
  const endNote = endLive ? '' : ' (room gone)';
  const [endA, endB] = await Promise.all([readIn(A), readIn(B)]);
  await sleep(1200);
  await shot(A, '04-post-melee-a');
  const plate = await Promise.all([waitDebriefPlate(A, waitMs(10000)), waitDebriefPlate(B, waitMs(10000))]);
  if (plate.some((s) => s === 'loading' || s === 'fading')) {
    console.log(`INFO Debrief plate art not ready before 05: A ${plate[0]}, B ${plate[1]}`);
  }
  await shot(A, '05-melee-damage-a');
  await shot(B, '05-melee-damage-b');
  const clientEndHurt = [endA, endB].some((s) => s?.app === 'postmatch'
    || !!(s?.local && (s.local.hp < HEALTH_MAX || s.local.downed || !s.local.alive)));
  const clientSaw = start.clientDmgAt > 0 || start.clientMin.A < HEALTH_MAX || start.clientMin.B < HEALTH_MAX || clientEndHurt;
  const serverSaw = start.serverDmgAt > 0 || start.downed || start.dead;
  const matchEnded = !endLive || start.outcome === 'match ended before probe' || !!endProbe?.result || !!endProbe?.wiped;
  const ok = serverSaw || (matchEnded && clientSaw);
  const provedBy = serverSaw
    ? `server hurt/downed/dead observed${matchEnded ? ' before match end' : ''}`
    : matchEnded && clientSaw ? 'match ended with client-side hurt/downed observed' : 'not observed';
  const serverText = endLive
    ? `server humans ${JSON.stringify(endLive.humans.map((h) => ({ id: h.id, hp: h.hp, alive: h.alive, downed: h.downed })))}`
    : `server probe null (${start.outcome || 'room gone; match ended'}), no stale hp read`;
  const endText = (s) => (s?.local ? `${s.local.hp} hp${s.local.downed ? ' downed' : s.local.alive ? ' alive' : ' dead'}` : `app ${s?.app ?? '-'}`);
  // A torn-down room's last probe is stale: those counters are not the current match, so print '-' for them.
  const tail = (key) => (endLive ? endProbe?.[key] : '-');
  check('zombies: a zombie reaches melee range of a stationary survivor and deals damage',
    ok,
    `proved by ${provedBy}; melee ${start.melee ? `${start.melee.kind} at ${start.melee.dist} m of #${start.melee.targetId} (${start.melee.at} s)` : 'never'}`
      + ` (closest ${start.closest ? `${start.closest.kind} ${start.closest.dist} m at ${start.closest.at} s` : 'none'});`
      + ` ${serverText}; server hurt ${start.serverDmgAt > 0}, downed ${start.downed}, dead ${start.dead};`
      + ` client hurt ${clientSaw} (min A ${start.clientMin.A === Infinity ? '-' : start.clientMin.A}, B ${start.clientMin.B === Infinity ? '-' : start.clientMin.B}; end A ${endText(endA)}, B ${endText(endB)});`
      + ` active ${tail('active')}, spawned ${tail('spawned')}, reserves ${tail('reserves')}, elapsed ${((Date.now() - start.at) / 1000).toFixed(1)} s${endNote}`);
  console.log(`INFO graveyard: room ${room.code}${endNote}, wave ${tail('wave')}, active ${tail('active')}, planner ${tail('planner')}, total ${el()}`);
}

let watchdog = null;
try {
  watchdog = setTimeout(async () => {
    console.log(`FAIL  run watchdog: still running after ${(TOTAL_MS / 1000).toFixed(0)} s`);
    // Leave failure shots on expiry (two captures at most, 720 s each at --slow 3; the 90 min job timeout
    // still holds); exit(1) bypasses finally.
    for (const c of [A, B]) if (c) await shot(c, `fail-watchdog-${c.tag.toLowerCase()}`);
    process.exit(1);
  }, TOTAL_MS);
  await main();
  check('no page errors on either client', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | ').slice(0, 400));
} catch (err) {
  failed++;
  console.log(`FAIL  exception: ${String(err?.stack || err?.message || err).split('\n').slice(0, 4).join(' | ').slice(0, 500)}`);
  for (const c of [A, B]) if (c) await shot(c, `fail-exception-${c.tag.toLowerCase()}`);
} finally {
  clearTimeout(watchdog);
  clearInterval(holdTimer);
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
}
if (consoleErrors.length) {
  console.log(`INFO console errors (${consoleErrors.length}): ${consoleErrors.slice(0, 4).join(' || ').slice(0, 800)}`);
}
const shotNote = shotErrors.length ? `, ${shotErrors.length} screenshot(s) failed (${shotErrors.slice(0, 3).join(' | ').slice(0, 300)})` : '';
console.log(failed ? `graveyard-check: ${failed} check(s) failed, ${passed} passed in ${el()}${shotNote}` : `graveyard-check: OK, ${passed} check(s) passed in ${el()}${shotNote}`);
process.exit(failed ? 1 : 0);
