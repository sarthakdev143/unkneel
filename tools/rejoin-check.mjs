#!/usr/bin/env node
// Tier 2.6 auto-rebind (60f14e90): a private room started from Home as a player does (Home -> Private
// room -> Create, testrange TDM with 2 bots, host clicks START), then the local player's server-side
// socket is terminated without a closing handshake (ws terminate). The server suspends the seat for
// its guest identity (accounts on, temp DATA_DIR) and the page shows the disconnected overlay; the
// page's own automatic reconnect rebinds the held seat with no reload: same local id, team, match and
// room, a new socket on the server, the seat's hold cleared, one seat with the same name, the roster
// unchanged, and no page errors. One in-process server on 3201; exits 1 on any failed check.
// Mid-load drop variant is not covered (only the live-match drop).
//
//   npx vite build && node tools/rejoin-check.mjs [--port 3201] [--dist dist] [--shots .shots/rejoin]
//        [--quality low] [--view 1280x720] [--slow 3] [--timeout 360] [--headed] [--chrome <path>]
// --slow N (software WebGL only): scales the wall budgets and passes ?slow=N so the app stretches its
// match-load deadlines (ci.yml: --slow 3). The watchdog is at least 30 min on software WebGL.
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootToolServer } from './lib/bootServer.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { flag } from './lib/argv.mjs';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { REJOIN_GRACE_MS, rejoinKey } from '../server/room.js';
import { EV } from '../shared/events.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(flag(process.argv, 'port', 3201));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const DIST = resolve(ROOT, flag(process.argv, 'dist', 'dist'));
const SHOTS = resolve(flag(process.argv, 'shots', '.shots/rejoin'));
const QUALITY = flag(process.argv, 'quality', 'low');
const [VW, VH] = String(flag(process.argv, 'view', '1280x720')).split('x').map(Number);
const VIEW = { width: VW || 1280, height: VH || 720 };
/** A slow machine (software WebGL on a runner): the wall budgets, times this. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const TIMEOUT_MS = Math.max(60, Number(flag(process.argv, 'timeout', 360))) * 1000;
const TOTAL_MS = SOFTWARE ? Math.max(waitMs(TIMEOUT_MS), 1800000) : TIMEOUT_MS;
const HEADED = process.argv.includes('--headed');
const HEADLESS = !HEADED;
const executablePath = flag(process.argv, 'chrome', chromePath());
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

/** Read one page's client state (the server's truth as this client holds it). */
const READ = () => {
  const ctx = window.__unkneel?.ctx;
  const g = ctx?.game;
  const r = g?.getRoom?.() || null;
  const m = g?.getMatch?.() || null;
  const id = g?.getLocalId?.() ?? 0;
  let stats = null;
  try {
    stats = window.__unkneel.exec('net.stats');
  } catch (err) {
    stats = { error: String(err?.message || err) };
  }
  return {
    app: ctx?.app?.getState?.() ?? null,
    net: ctx?.net?.getStatus?.() ?? null,
    stats,
    localId: id,
    name: id ? g?.getPlayerName?.(id) || '' : '',
    team: id ? g?.getTeamOf?.(id) ?? null : null,
    roomCode: r?.code ?? null,
    matchId: m?.matchId ?? null,
    mode: m?.mode ?? null,
    mapId: m?.mapId ?? null,
    phase: g?.getPhase?.() ?? null,
    marker: window.__rejoinMark ?? null,
    navs: performance.getEntriesByType('navigation').length,
    seen: window.__rejoinSeen ?? null,
  };
};

const pageErrors = [];
const consoleErrors = [];
/** One screenshot on the page; a software frame can take seconds, so the timeout scales. */
async function shot(pg, name) {
  try {
    await pg.screenshot({ path: join(SHOTS, `${name}.png`), timeout: waitMs(60000) });
    return true;
  } catch (err) {
    console.log(`INFO screenshot ${name}: ${String(err?.message || err).split('\n')[0]}`);
    return false;
  }
}

const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-rejoin-'));
let server = null;
let browser = null;
let context = null;
let page = null;
let watchdog = null;

async function main() {
  // A private room from Home (Home's own way in), on the test range, started by its host.
  const press = async (sel) => {
    const item = page.locator(sel).first();
    await item.waitFor({ state: 'visible', timeout: waitMs(30000) });
    await page.bringToFront();
    const b = await item.boundingBox();
    if (!b) throw new Error(`no box for ${sel}`);
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  };

  await press('.sh-home__tile--private');
  await press('.sh-room__create');
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'lobby', null, { timeout: waitMs(30000), polling: 100 });
  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  if (!code) throw new Error('no room code in the lobby');
  const room = server.rooms.get(code);
  if (!room) throw new Error(`no room ${code} on the server`);
  const hostId = await page.evaluate(() => window.__unkneel.ctx.game.getLocalId());
  if (!hostId) throw new Error('no local player id in the lobby');
  if (room.hostId !== hostId) throw new Error(`server host ${room.hostId} is not the local player ${hostId}`);
  const setErr = room.updateSettings(room.hostId, { mapId: 'testrange', mode: 'tdm', botCount: 2 });
  if (setErr) throw new Error(`room.updateSettings: ${setErr.code} ${setErr.message}`);
  await page.waitForFunction(() => {
    const s = window.__unkneel?.ctx?.game?.getRoom?.()?.settings;
    return !!s && s.mapId === 'testrange' && s.mode === 'tdm' && s.botCount === 2 && s.isPublic === false;
  }, null, { timeout: waitMs(15000), polling: 100 });
  await press('.sh-lobby__start');
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(180000), polling: 250 });
  await page.waitForFunction(() => !!window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: waitMs(30000), polling: 100 });
  console.log(`INFO room ${code} live on map testrange (tdm, 2 bots) at ${el()}`);

  // Marker: survives only when the rebind is on this same page (no reload). The state recorder proves
  // the disconnected overlay appeared during the ~1 s reconnect window even if a software page is
  // slow to answer a poll after it.
  const MARK = `rejoin-${Date.now().toString(36)}`;
  await page.evaluate(({ mark, appState }) => {
    window.__rejoinMark = mark;
    const seen = (window.__rejoinSeen = { states: [], disconnected: false, lost: null });
    window.__unkneel.ctx.events.on(appState, (p) => {
      seen.states.push(p?.state ?? null);
      if (p?.state === 'disconnected' && !seen.disconnected) {
        seen.disconnected = true;
        queueMicrotask(() => {
          const box = document.querySelector('.sh-lost');
          seen.lost = box ? {
            kicker: box.querySelector('.sh-kicker')?.textContent?.trim() || '',
            title: box.querySelector('.bl-title')?.textContent?.trim() || '',
            label: box.querySelector('[role="alertdialog"]')?.getAttribute('aria-label') || '',
          } : null;
        });
      }
    });
  }, { mark: MARK, appState: EV.APP_STATE });

  const base = await page.evaluate(READ);
  const baseOk = base.app === 'live' && base.roomCode === code && base.localId === hostId && base.matchId != null
    && base.mapId === 'testrange' && base.mode === 'tdm' && base.marker === MARK && base.stats?.status === 'open' && base.stats?.connects >= 1;
  if (!check('client: live testrange tdm match as host before the drop, stats open', baseOk,
    `app ${base.app}, room ${base.roomCode}/${code}, localId ${base.localId}/${hostId}, matchId ${base.matchId}, ${base.mode}/${base.mapId}, stats ${base.stats?.status} connects ${base.stats?.connects}, marker ${base.marker === MARK}`)) {
    await shot(page, 'fail-baseline');
    return;
  }

  // Server precondition: the seat has a socket with a provable guest identity that rejoin can key on.
  const rec = room.players.get(base.localId);
  const oldConn = rec?.conn || null;
  const key = oldConn ? rejoinKey(oldConn) : null;
  const preOk = !!rec && !!oldConn && !!key && /^g:[0-9a-f]{32}$/.test(key) && rec.name === base.name
    && room.hostId === base.localId && !!room.openMatch();
  if (!check('server: local player seated in the running match with a guest identity that can rejoin', preOk,
    `id ${base.localId}, conn ${!!oldConn}, key ${key}, name "${rec?.name}", host ${room.hostId}, openMatch ${!!room.openMatch()}`)) {
    await shot(page, 'fail-precondition');
    return;
  }
  const playersSize = room.players.size;
  const oldData = {
    localId: base.localId, name: base.name, team: base.team, roomCode: base.roomCode, matchId: base.matchId,
    mode: base.mode, mapId: base.mapId, connects: base.stats.connects, closes: base.stats.closes,
  };

  // Drop the server-side socket with no closing handshake: gateway close -> rooms.leave -> room.suspend.
  oldConn.terminate();
  const dropAt = Date.now();

  // Held (raw poll <= 15 s, capped by the grace): seat suspended with its identity key; the server
  // release only runs at the grace. Raw, not --slow-scaled: this is an in-process poll with no
  // frames, and scaling would stretch it to exactly the grace on SwiftShader, racing the release.
  let heldSeen = null;
  const heldDeadline = Math.min(Date.now() + 15000, dropAt + REJOIN_GRACE_MS);
  while (Date.now() < heldDeadline) {
    if (rec.conn === null && rec.goneAt > 0 && rec.identityKey === key) {
      heldSeen = { atMs: Date.now() - dropAt, goneAt: rec.goneAt, identityKey: rec.identityKey };
      break;
    }
    await sleep(10);
  }
  if (!check('server: the dropped socket suspends the seat and holds its guest identity', !!heldSeen,
    heldSeen ? `held ${heldSeen.atMs} ms after terminate, goneAt ${heldSeen.goneAt}, identityKey ${heldSeen.identityKey}`
      : `missed: conn ${rec.conn ? 'connected' : 'null'}, goneAt ${rec.goneAt}, identityKey ${rec.identityKey}, expected ${key}, ${el()}`)) {
    await shot(page, 'fail-server-hold');
    return;
  }

  // Page: disconnected overlay is up (the state latch records it even if a slow page has already reconnected).
  await page.waitForFunction(() => {
    const seen = window.__rejoinSeen;
    if (seen && seen.lost) return true;
    return window.__unkneel?.ctx?.app?.getState?.() === 'disconnected' && !!document.querySelector('.sh-lost');
  }, null, { timeout: waitMs(15000), polling: 50 }).catch(() => {});
  await shot(page, '01-disconnected');
  const atDrop = await page.evaluate(READ).catch(() => null);
  const seen = atDrop?.seen || null;
  const overlayOk = !!seen && seen.disconnected === true && !!seen.lost
    && seen.lost.kicker === 'Session ended' && seen.lost.title === 'Connection lost';
  if (!check('page: the app showed disconnected with the .sh-lost overlay ("Session ended" / "Connection lost")', overlayOk,
    `states ${JSON.stringify(seen?.states || [])}, overlay ${JSON.stringify(seen?.lost || null)}, current app ${atDrop?.app}, net ${atDrop?.net}`)) {
    await shot(page, 'fail-page-overlay');
    return;
  }
  if (!check('no page errors on the drop', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | ').slice(0, 400))) {
    await shot(page, 'fail-drop-errors');
    return;
  }

  // Auto-rebind on the same page, two-phase deadlines: until the server rebinds the held seat the
  // raw dropAt + REJOIN_GRACE_MS bound applies (past it the seat is released, so a rebind is then
  // impossible). Once rebound is first observed, the reload-to-live leg is frame-bound
  // (disconnected -> loading -> loadMatch, slow-scaled in the app), so it gets waitMs(40000) from
  // that moment instead — the grace bounds the server leg only, not the client's world build.
  let rebindDeadline = dropAt + REJOIN_GRACE_MS;
  let reboundAt = 0;
  let st = null;
  let rebindMs = 0;
  for (;;) {
    const connNow = rec.conn;
    const rebound = !!connNow && connNow !== oldConn && rec.goneAt === 0 && rec.identityKey === null;
    if (rebound && !reboundAt) {
      reboundAt = Date.now();
      rebindDeadline = reboundAt + waitMs(40000);
    }
    st = await page.evaluate(READ).catch(() => null);
    if (rebound && st?.app === 'live' && st?.stats?.status === 'open') {
      rebindMs = Date.now() - dropAt;
      break;
    }
    if (Date.now() >= rebindDeadline) break;
    await sleep(100);
  }

  const newConn = rec.conn;
  const rebound = !!newConn && newConn !== oldConn && rec.goneAt === 0 && rec.identityKey === null;
  if (!rebound) {
    check('server: the held seat rebound to a new socket', false,
      `conn new ${!!newConn && newConn !== oldConn}, goneAt ${rec.goneAt}, identityKey ${rec.identityKey}, client app ${st?.app}, net ${st?.stats?.status}, ${el()}`);
    await shot(page, 'fail-not-rebound');
    return;
  }

  st = (await page.evaluate(READ).catch(() => null)) || st;
  const finalConn = rec.conn;
  const seats = [...room.players.values()].filter((p) => !p.isBot && p.name === oldData.name);
  const sameRecord = room.players.get(oldData.localId) === rec;
  const srvOk = !!finalConn && finalConn !== oldConn && rec.conn === finalConn && rec.goneAt === 0 && rec.identityKey === null
    && sameRecord && seats.length === 1 && seats[0] === rec && room.players.size === playersSize
    && room.code === oldData.roomCode && room.match?.matchId === oldData.matchId;
  if (!check('server: rebind on a new socket cleared the hold, one seat with the same name, roster unchanged', srvOk,
    `new conn ${!!finalConn && finalConn !== oldConn}, goneAt ${rec.goneAt}, identityKey ${rec.identityKey}, same record ${sameRecord}, seats "${oldData.name}" ${seats.length}, players ${room.players.size}/${playersSize}, matchId ${room.match?.matchId}/${oldData.matchId}`)) {
    await shot(page, 'fail-server-rebind');
  }

  const statsOk = st?.stats?.status === 'open' && st.stats.connects >= oldData.connects + 1
    && st.stats.closes >= oldData.closes + 1 && st.stats.lastCloseCode === 1006;
  if (!check('net: automatic reconnect incremented connects and closes (abnormal close 1006), socket open', statsOk,
    `before connects ${oldData.connects} closes ${oldData.closes}; after ${JSON.stringify({
      status: st?.stats?.status, connects: st?.stats?.connects, closes: st?.stats?.closes, lastCloseCode: st?.stats?.lastCloseCode, attempt: st?.stats?.attempt,
    })}`)) {
    await shot(page, 'fail-net-stats');
  }

  const sameSeat = st?.app === 'live' && st.localId === oldData.localId && st.team === oldData.team
    && st.matchId === oldData.matchId && st.roomCode === oldData.roomCode && st.mode === oldData.mode
    && st.mapId === oldData.mapId && st.marker === MARK && st.navs === 1;
  if (!check('page: same page live again with the same local id, team, match and room, no reload (marker survives)', sameSeat,
    `app ${st?.app}, localId ${st?.localId}/${oldData.localId}, team ${st?.team}/${oldData.team}, matchId ${st?.matchId}/${oldData.matchId}, room ${st?.roomCode}/${oldData.roomCode}, ${st?.mode}/${st?.mapId}, marker ${st?.marker === MARK}, navs ${st?.navs}, rebound in ${rebindMs || Date.now() - dropAt} ms, ${el()}`)) {
    await shot(page, 'fail-same-seat');
  }

  await shot(page, '02-resumed-live');
}

try {
  watchdog = setTimeout(async () => {
    console.log(`FAIL  run watchdog: still running after ${(TOTAL_MS / 1000).toFixed(0)} s`);
    failed++;
    if (page) await shot(page, 'fail-watchdog');
    process.exit(1);
  }, TOTAL_MS);

  const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
  server = await bootToolServer({ port: PORT, distDir: DIST, accounts });
  console.log(`INFO server on :${PORT}, temp DATA_DIR ${dataDir}`);
  browser = await chromium.launch({
    executablePath,
    headless: HEADLESS,
    args: [
      ...(HEADLESS ? ['--headless=new'] : []), ...glArgs(), '--mute-audio', '--autoplay-policy=no-user-gesture-required',
      `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    ],
  });
  context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  page = await context.newPage();
  page.setDefaultTimeout(waitMs(30000));
  page.on('pageerror', (e) => {
    const text = String(e?.message || e).slice(0, 240);
    pageErrors.push(text);
    console.log(`INFO pageerror: ${text}`);
  });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text().slice(0, 240);
    if (!consoleErrors.includes(text)) consoleErrors.push(text);
  });

  const url = `http://127.0.0.1:${PORT}/?quality=${encodeURIComponent(QUALITY)}&mute=1${SOFTWARE && SLOW > 1 ? `&slow=${SLOW}` : ''}`;
  await page.goto(url, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu' && window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: waitMs(180000), polling: 250 });
  await sleep(waitMs(800));
  await main();
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | ').slice(0, 400));
} catch (err) {
  failed++;
  console.log(`FAIL  exception: ${String(err?.stack || err?.message || err).split('\n').slice(0, 4).join(' | ').slice(0, 500)}`);
  if (page) await shot(page, 'fail-exception');
} finally {
  clearTimeout(watchdog);
  await browser?.close().catch(() => {});
  await server?.close().catch(() => {});
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // the database may still be open on Windows
  }
}
if (consoleErrors.length) {
  console.log(`INFO console errors (${consoleErrors.length}): ${consoleErrors.slice(0, 4).join(' || ').slice(0, 800)}`);
}
console.log(failed ? `rejoin-check: ${failed} check(s) failed, ${passed} passed in ${el()}` : `rejoin-check: OK, ${passed} check(s) passed in ${el()}`);
process.exit(failed ? 1 : 0);
