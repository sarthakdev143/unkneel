// Real-browser check of friends on one Wi-Fi (CONTRACT 4.2 quickPlay, 6.1): five brand-new players
// from the same address press PLAY one after another and every one of them lands in a match: the
// first MAX_GUIDED_ROOMS (2) in guided matches of their own, the rest each in a fresh ordinary
// (recruit) room of their own past the guided cap (4.2: never seated in another's match); nobody
// is refused. Its own server in this process with a fresh DATA_DIR and TRUST_PROXY=1, each browser
// context sending one X-Forwarded-For (the address the server counts), never port 3000 or 3100.
//   npx vite build && node tools/onboarding-crowd-check.mjs [--port 3161] [--headless] [--chrome <path>] [--shots <dir>] [--slow 3] [--timeout 360]
//
// --slow N (software WebGL only): scales the waits on the page's drawn state and the captures (a GPU is
// unchanged). A software runner spends seconds on one frame; five pages make that worse. Nothing reads the
// PNGs (a picture is evidence, never a verdict): a capture that times out is recorded, not thrown.
// Exits 1 on any failure. No local runs on the dev laptop: this is a CI leg (.github/workflows/ci.yml,
// check crowd, headless --slow 3, software WebGL on a GitHub runner).
import { bootToolServer } from './lib/bootServer.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { MAX_GUIDED_ROOMS } from '../server/roomManager.js';
import { REJOIN_GRACE_MS } from '../server/room.js';
import { holdMatchClocks } from './lib/endMatch.mjs';
import { flag } from './lib/argv.mjs';

const PORT = Number(flag(process.argv, 'port', 3161));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const HEADLESS = process.argv.includes('--headless');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = flag(process.argv, 'shots', '.shots/onboarding');
const executablePath = flag(process.argv, 'chrome', chromePath());
const WIFI = '203.0.113.7';
const PLAYERS = 5;
const VIEW = { width: 800, height: 450 };
// The same test glArgs() makes, not a reading of the chosen renderer: only SwiftShader is slow.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? 3 : 1));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
// A capture waits on a composited frame, which software WebGL (five pages, one drawing) can spend minutes
// on: 30 s on a GPU, 240 s x --slow on software (720 s at 3).
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
// The scoreboard foot is written by the HUD's own frame update; a software frame can take seconds
// (mirrors onboarding-check's PULSE_FRAME_MS). CI 50506031738 player 2: landed, then no frame painted
// the board within 30 s with two sibling matches on the runner — the wait is a budget, not the verdict.
const BOARD_MS = SOFTWARE ? 30000 * SLOW : 3000;
// A run watchdog, so a wedged leg FAILs with its stage instead of dying at the job's timeout. The waits
// scale with --slow (five players' goto 120, boot 300, play 180 and captures 240 s); software gets at
// least 10 min per player (50 min, under the 90 min job cap), a GPU the default 6 min.
const _t = Number(flag(process.argv, 'timeout', 360));
const TIMEOUT_MS = (Number.isFinite(_t) && _t > 0 ? Math.max(60, _t) : 360) * 1000;
const TOTAL_MS = SOFTWARE ? Math.max(waitMs(TIMEOUT_MS), PLAYERS * 600000) : TIMEOUT_MS;
// The tool never tests a time limit or a score limit: hold every landed match's clock and kill limit open
// on the server object this script owns (a guided match is default 10-min TDM, first to 50 kills, and five
// software boots can outlast both).
const HOLD_MS = 60 * 60 * 1000;
const shotErrors = [];
/** Evidence, never a verdict: a capture that times out is recorded, not thrown. */
const shot = async (page, name) => {
  const err = await page.screenshot({ path: resolve(SHOTS, name), timeout: SHOT_MS })
    .then(() => '', (e) => String((e && e.message) || e).split('\n')[0].slice(0, 120));
  if (!err) return;
  shotErrors.push(`${name}: ${err}`);
  console.log(`INFO screenshot ${name} failed: ${err}`);
};

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
mkdirSync(SHOTS, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-crowd-'));
const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
const server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist'), accounts: accounts, trustProxy: '1' });
const rooms = server.rooms;
const browser = await chromium.launch({ executablePath, headless: HEADLESS, args: [...(HEADLESS ? ['--headless=new'] : []), ...glArgs(), '--mute-audio'] });
const errors = [];
const seen = [];
/** Read the match's remaining clock and push it out (and lift the kill limit) on the server object this script owns. */
const holdOpen = (room) => {
  const match = room?.match;
  if (!match || match.ended) return null;
  // Classic (classic.js getWinner) reads settings.scoreLimit live every tick, and settings is this match's
  // own copy (match.js), so raising it here cannot touch the room's: the bots cannot finish on kills.
  if (match.settings) match.settings.scoreLimit = 1e9;
  // A match still in its pre-round has matchEndsAt 0 and holdMatchClocks leaves it 0: nothing is held yet,
  // and a "held open" log would be fabricated (the timeLimit fallback is not the match clock).
  const left = match.matchEndsAt > 0 ? Math.max(0, match.matchEndsAt - match.time) : null;
  holdMatchClocks(match, HOLD_MS);
  return left;
};
// A player already checked is frozen (its page stops drawing: five matches drawn at once swamp a 4-thread
// laptop), and so that it is not removed for idling meanwhile, its seat is kept active from here, through
// the server object this script owns (nothing a client can reach).
const keepAlive = setInterval(() => {
  for (const s of seen) {
    // Claim this player's room server-side the moment PLAY creates it, before the page lands: under
    // swiftshader starvation the socket drops mid-load (CI 50506031738, players 3-5), the seat is
    // suspended, and the 45 s grace expires while the page is still building — the sole human's room
    // is destroyed and the rebind reads ROOM_NOT_FOUND, so preround never arrives and the code (which
    // only rode the landing wait) is never captured. Players are sequential and each PLAY opens at
    // most one room on this address, so the one unclaimed WIFI room is this player's.
    if (!s.code && s.pending) {
      const claimed = [...rooms.rooms.values()].find((r) => r.ownerIp === WIFI && !seen.some((o) => o !== s && o.code === r.code));
      if (claimed) {
        s.code = claimed.code;
        console.log(`INFO player ${s.n}: room ${s.code} claimed server-side before landing (seat held through the load)`);
      }
    }
    const room = s.code ? rooms.get(s.code) : null;
    if (!room) continue;
    const held = holdOpen(room);
    if (s.guided && held !== null && !s.heldLogged) {
      s.heldLogged = true;
      console.log(`INFO room ${s.code}: guided match had ${Math.round(held / 1000)} s left; held open (clock and score limit)`);
    }
    const mp = room.match?.players.get(s.seat?.id ?? s.conn?.playerId);
    if (mp) mp.lastInputChangeAt = room.match.time;
    // A seat held for a rejoin (socket dropped while this page was starved or frozen) must not
    // expire mid-check: tickSlow releases it at REJOIN_GRACE_MS and the last human's removal
    // destroys the room, so the client's late reconnect reads ROOM_NOT_FOUND (CI 50498193426:
    // players 3-5, room already gone when the code was read). The tool owns this server and
    // never tests grace expiry, so it holds the seat open like it holds the clocks above.
    // Before landing the seat is unresolved (the page may not answer yet): hold every suspended
    // human seat in the room — in this check each claimed room has exactly one human.
    const seats = s.seat ? [room.players.get(s.seat.id)] : [...room.players.values()].filter((p) => !p.isBot);
    for (const seat of seats) if (seat?.goneAt > 0) seat.goneAt = Math.round(performance.now());
  }
}, 2000);
/** Fail fast when a guided match expires mid-flow (the backstop behind holdOpen). */
const requireGuided = (want, when) => {
  const running = rooms._guidedRunning();
  if (running < want) {
    const s = seen[seen.length - 1];
    const count = s?.code ? rooms.get(s.code)?.humanCount?.() : undefined;
    throw new Error(`guided window expired: ${running}/${want} guided match(es) still running ${when} (room ${s?.code ?? '-'}, guided ${s?.guided ?? '-'}, ${count ?? '-'} human(s))`);
  }
};
let stage = 'start';

let watchdog = null;
try {
  watchdog = setTimeout(() => {
    console.log(`FAIL  run watchdog: still running after ${(TOTAL_MS / 1000).toFixed(0)} s (${stage})`);
    // exit(1) bypasses finally: the browser and mkdtemp dir are left behind (the job's own timeout cleans them).
    process.exit(1);
  }, TOTAL_MS);
  for (let i = 0; i < PLAYERS; i++) {
    requireGuided(Math.min(i, MAX_GUIDED_ROOMS), `before player ${i + 1}`);
    stage = `player ${i + 1} boot`;
    // A fresh context: its own storage, so a brand-new guest; the same address as the others.
    const context = await browser.newContext({ viewport: VIEW, extraHTTPHeaders: { 'X-Forwarded-For': WIFI } });
    const page = await context.newPage();
    // Playwright's default 30 s actionability (clicks, evaluates) is a GPU figure: a software page stalled
    // on its own frames needs longer, or a click dies while the page is merely slow.
    page.setDefaultTimeout(waitMs(30000));
    page.on('pageerror', (e) => errors.push(`player ${i + 1}: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/?quality=low&mute=1`, { timeout: waitMs(120000) });
    // PLAY enabled, not just socket open: the shell enables it on its own NET_STATUS paint, which can
    // lag the transport reading 'open' here (CI #401: player 3's bare click then stalled 90 s on the
    // still-disabled button). Polling interval, not rAF: a software page starved of frames must not
    // stall the wait itself (onboarding-check waits the same way).
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu' && window.__unkneel.ctx.net?.getStatus?.() === 'open' && !!window.__unkneel.ctx.game.getProfile() && !!document.querySelector('[data-id="play"]') && !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(300000), polling: 250 });
    const fresh = await page.evaluate(() => window.__unkneel.ctx.game.getProfile().stats.matches === 0);
    const toasts = [];
    await page.exposeFunction('__crowdToast', (t) => toasts.push(t));
    await page.evaluate(() => window.__unkneel.ctx.events.on('net:error', (p) => window.__crowdToast(`${p.code}: ${p.message || ''}`)));
    stage = `player ${i + 1} play`;
    // A DOM click, not page.click: Playwright's actionability needs two stable rAF frames, which a
    // software page with sibling contexts open can starve past its timeout (CI #401, player 3). The
    // press is the same one a real click makes (armClick's click listener, disabled-guarded), and the
    // inMatch wait below stays the verdict. firstmin/match-flow/load-timing press PLAY this way. The
    // inMatch wait polls on an interval, not rAF (Playwright's default), for the same starvation reason
    // as the boot wait above; its timeout is unchanged.
    await page.evaluate(() => document.querySelector('[data-id="play"]').click());
    // Provisional entry, claimed server-side by keepAlive as soon as the room exists (see there):
    // the code must be held from room creation, not only from landing — a drop during the load
    // (CI 50506031738) destroys the room before preround ever names it.
    const entry = { page, context, n: i + 1, code: null, guided: null, seat: null, conn: null, pending: true };
    seen.push(entry);
    // The code rides the landing wait itself: a second evaluate after it can be starved past
    // the seat grace on a software page, by when the sole human's room is already destroyed
    // server-side and the captured code points at nothing (CI 50498193426, players 3-5).
    // The budget also covers a drop-and-reload cycle (a rebind into a still-loading page loads the
    // world again): player 1 lands in seconds alone, player 2 in ~85 s with one sibling; players
    // 3+ load with two matches live on the runner. The verdict is unchanged: preround/live + code.
    // Driver-side poll, not waitForFunction (the seat/board polls below already moved for this
    // reason): an in-page poll's deadline fires driver-side while a seconds-long software frame
    // still holds the main thread, so a page landing just after it reads landed=null even though
    // it is in the match when it next answers (run 51607424866 player 5: claimed 15:28:08, the
    // 540 s in-page deadline expired frozen at ~15:37, seat bound server-side throughout, board
    // never sampled — players 1-4 landed in 16 s/155 s/452 s/577 s on the same recipe).
    let landed = null;
    const landDeadline = performance.now() + waitMs(180000);
    for (;;) {
      const codeNow = await page.evaluate(() => {
        if (!['preround', 'live'].includes(window.__unkneel.ctx.app.getState())) return '';
        return window.__unkneel.ctx.game.getRoom()?.code || '';
      }).catch(() => '');
      if (codeNow) { landed = codeNow; break; }
      if (performance.now() >= landDeadline) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    let inMatch = landed !== null;
    const code = landed ?? entry.code ?? null;
    const room = code ? rooms.get(code) : null;
    // Identify this page's seat by its player id (stable across a rebind), not by a one-shot scan for a
    // live conn: a socket dropped during the long software load holds the seat with conn = null
    // (server/room.js suspend stamps goneAt on the record) until the client's reconnect rebinds it
    // within REJOIN_GRACE_MS; past that tickSlow releases the seat and waiting only burns time.
    // Re-resolve every poll (getLocalId() can read 0 in the landing instant; the record object is
    // the same across a rebind) and dedup fallback picks by seat, not conn snapshot (a rebind
    // would make an earlier player's seat look unseen). Deadlines use performance.now(): goneAt
    // is stamped on the server clock (server/clock.js), so the grace cap compares like with like.
    const resolveSeat = async () => {
      if (!room) return null;
      const id = await page.evaluate(() => window.__unkneel.ctx.game.getLocalId?.() || 0).catch(() => 0);
      return (id ? room.players.get(id) : null)
        || [...room.players.values()].find((p) => !p.isBot && p.conn && p.conn.ip === WIFI && !seen.some((s) => s.seat === p)) || null;
    };
    let me = await resolveSeat();
    // Hold this seat's clocks from the landing instant (the server object is this script's own):
    // a suspended seat's grace and the match idle clock both run while the poll below waits for
    // a starved page to rebind, and either expiry removes the sole human and destroys the room
    // before the checks ever read it (CI 50498193426). holdOpen also lifts the score limit.
    const holdSeat = () => {
      if (!room || room.destroyed) return;
      holdOpen(room);
      const seat = me ? room.players.get(me.id) : null;
      if (seat?.goneAt > 0) seat.goneAt = Math.round(performance.now());
      const mp = seat ? room.match?.players.get(seat.id) : null;
      if (mp && room.match) mp.lastInputChangeAt = room.match.time;
    };
    holdSeat();
    const pollUntil = performance.now() + waitMs(90000);
    for (;;) {
      if (!room || me?.conn?.ip === WIFI || room.destroyed) break;
      if (me && me.goneAt > 0 && room.players.get(me.id) !== me) break; // seat released: no rebind is coming
      const graceUntil = me && me.goneAt > 0 ? me.goneAt + REJOIN_GRACE_MS : Infinity;
      if (performance.now() >= Math.min(pollUntil, graceUntil)) break;
      await new Promise((r) => setTimeout(r, 250));
      if (!(me?.conn?.ip === WIFI)) me = (await resolveSeat()) || me;
      holdSeat();
    }
    const boundIp = me?.conn?.ip || '';
    const guided = !!room?.match?.guided;
    entry.code = code;
    entry.guided = guided;
    entry.seat = me;
    entry.conn = me?.conn;
    entry.pending = false;
    const held = room ? holdOpen(room) : null;
    if (guided && held !== null) {
      seen[i].heldLogged = true;
      console.log(`INFO player ${i + 1}: guided match had ${Math.round(held / 1000)} s left; held open (clock and score limit)`);
    }
    requireGuided(Math.min(i + 1, MAX_GUIDED_ROOMS), `after player ${i + 1} landed`);
    // The scoreboard's foot is drawn by the HUD's own frame update, which a software page stretches;
    // wait for the held board to show the expected room line (guided: none) instead of a fixed sleep.
    // Driver-side poll, not waitForFunction: its deadline fires while a software frame (the first
    // post-landing frames compile the world) still holds the main thread, and an in-page poll timer
    // cannot run mid-task to see the board that task paints (CI 50565442279 player 3: the room text
    // already read "Room MQH7M" and the shot shows the board up, yet the wait timed out). Each sample
    // re-asserts the hold (a frame-boundary reset clears it, scoreboard.js reset/hidden) and reads
    // is-on + text atomically; the deadline is checked between samples, like the seat poll above.
    stage = `player ${i + 1} scoreboard`;
    const wantBoard = guided ? '' : `Room ${code}`;
    const boardDeadline = performance.now() + BOARD_MS;
    let board = '';
    let boardOn = false;
    let boardReady = false;
    let landedCode = '';
    for (;;) {
      const snap = await page.evaluate(() => {
        window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: true });
        const el = document.querySelector('.hud-board__room');
        const st = window.__unkneel?.ctx?.app?.getState?.();
        const landed = (st === 'preround' || st === 'live') ? window.__unkneel?.ctx?.game.getRoom?.()?.code || '' : '';
        return { on: !!el?.closest('.hud-board')?.classList.contains('is-on'), text: el?.textContent || '', landed };
      }).catch(() => null);
      if (snap) { boardOn = snap.on; board = snap.text; if (snap.landed) landedCode = snap.landed; }
      if (snap?.on && snap.text === wantBoard) { boardReady = true; break; }
      if (performance.now() >= boardDeadline) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    // The landing wait is an in-page poll: its deadline fires driver-side while a software frame still
    // holds the main thread, so a page landing just after it reads inMatch=false even though it is in
    // the match when it next answers (player 5, run 51439040210: seat bound to WIFI, board shows the
    // room, every later check passes). A board sample that saw preround/live + this room's code is
    // the same verdict read driver-side at a reachable moment, like the board sample itself above.
    if (!inMatch && landedCode && landedCode === code) inMatch = true;
    stage = `player ${i + 1} capture`;
    await shot(page, `crowd-${i + 1}-${guided ? 'guided' : 'ordinary'}.png`);
    await page.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: false }));
    check(`player ${i + 1}: brand new, from ${WIFI}, in a match`, fresh && inMatch && !!me && boundIp === WIFI, `room ${code}, counted address ${boundIp || '?'}, fresh ${fresh}, inMatch ${inMatch}`);
    check(`player ${i + 1}: ${i < MAX_GUIDED_ROOMS ? 'a guided match of its own' : 'an ordinary match'}`, guided === i < MAX_GUIDED_ROOMS, guided ? 'guided' : `ordinary, ${room?.humanCount()} human(s)`);
    check(`player ${i + 1}: never refused`, toasts.length === 0, toasts.join(' | '));
    check(`player ${i + 1}: the scoreboard ${guided ? 'hides' : 'shows'} the room code`, boardReady && (guided ? board === '' : board === `Room ${code}`), boardReady ? (board || '(none)') : `timed out after ${BOARD_MS} ms; room text "${board}", board on=${boardOn}`);
    // Only the newest window draws; the others keep their places in their matches.
    stage = 'freeze players';
    const cdp = await context.newCDPSession(page);
    // Page is frozen until context.close(): no page JS (evaluate, waitForFunction, screenshot) between here and close, or it hangs.
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  }
  stage = 'final checks';
  requireGuided(MAX_GUIDED_ROOMS, 'at the end of the flow');
  check('every player still in its match at the end', seen.every((s) => rooms.get(s.code)?.openMatch()?.players.has(s.seat?.id ?? s.conn?.playerId)));
  const codes = seen.map((s) => s.code);
  // Past the guided cap each newcomer gets a fresh room of their own (CONTRACT 4.2, the wave21
  // cliff; server-onboarding pins it), so the five codes are all distinct and the three ordinary
  // rooms are the address's counted ones (guided rooms counted apart).
  check('two guided rooms, then a fresh ordinary room for each of the other three', new Set(codes).size === PLAYERS, codes.join(', '));
  check('the address holds three counted rooms (the guided ones are counted apart)', [...rooms.rooms.values()].filter((r) => r.ownerIp === WIFI && !r.hostsGuided).length === PLAYERS - MAX_GUIDED_ROOMS);
} catch (err) {
  // Named, loud: the bare error object carried no FAIL line (CI #401 read as a clean log to a grep).
  console.log(`FAIL  ${stage}: ${String((err && err.message) || err).split('\n')[0]}`);
  console.error(err);
  results.push(false);
} finally {
  clearTimeout(watchdog);
  clearInterval(keepAlive);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  for (const s of seen) await s.context.close().catch(() => {});
  await browser.close().catch(() => {});
  await server.close();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // a file still held open: the OS cleans the temp folder
  }
}
const failed = results.filter((r) => !r).length;
const shotNote = shotErrors.length ? `, ${shotErrors.length} screenshot(s) failed (${shotErrors.slice(0, 3).join(' | ').slice(0, 300)})` : '';
console.log(`\n${results.length - failed}/${results.length} passed; screenshots in ${SHOTS}${shotNote}`);
process.exit(failed ? 1 : 0);
