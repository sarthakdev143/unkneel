#!/usr/bin/env node
// Two real browsers through the human path: menu -> Private room -> Create room -> invite link
// -> lobby -> Start match -> live -> forfeit -> post-match -> lobby -> second
// match with bots and kills. Both players are driven by ?botplay=1, so no
// pointer lock is needed; everything else goes through the real UI.
//
//   node tools/twoplayer.mjs --url=http://localhost:3300 [--out=.shots/two] [--map=drydock] [--slow 3] [--spawn-server]
//
// The Chrome is --chrome, else $CHROME, else a valid $CHROME_BIN (a stale one is ignored), else
// tools/lib/chrome.mjs's default (the system Chrome on Windows); UNKNEEL_GL=swiftshader draws in
// software on a GPU-less runner (CI).
// Prints one line per step, "twoplayer: OK" at the end, exit 1 on failure.
// Software WebGL on a GPU-less box: expect very low frame rates, timeouts are generous.
// --slow N (software WebGL only) scales every waitMs() wait; software defaults to 2, a GPU is unchanged,
// and an invalid or non-positive --slow falls back to the default. ci.yml's row passes 3. Roster waits
// use rosterMs(), which preserves their 1.5x roster premium at
// every SLOW (software default 2 -> 90 s, CI 3 -> 135 s; GPU 30 s), whereas waitMs() would shrink
// today's software value to 60 s at the default 2x. Every other inline wait is a waitMs().
import { flag, parseFlags } from './lib/argv.mjs';
import { match2Verdict, lateJoinVerdict } from './lib/twoplayerBars.mjs';
import { WS_CLOSE } from '../shared/constants.js';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromePath, glArgs } from './lib/chrome.mjs';

const flags = parseFlags();
const BASE = String(flags.url || 'http://localhost:3300').replace(/\/$/, '');
const OUT = resolve(String(flags.out || '.shots/two'));
const MAP = flags.map ? String(flags.map) : '';
const W = Number(flags.width || 800);
const H = Number(flags.height || 450);
const Q = `quality=low&mute=1&botplay=1`;
const executablePath = flag(
  process.argv,
  'chrome',
  chromePath(process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN) ? process.env.CHROME_BIN : undefined),
);
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
// Software WebGL starves the page's main thread, so every wait that can be held up by a frame
// (state changes, network round trips, actionability) gets double headroom by default, and --slow N
// (ci.yml passes 3) widens it further. GPU runs are unchanged.
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '2' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 2 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const rosterMs = (ms) => (SOFTWARE ? ms * SLOW * 1.5 : ms);
mkdirSync(OUT, { recursive: true });

// --spawn-server: this script runs the server itself, so it can restart it mid-match.
let server = null;
async function startServer() {
  const port = new URL(BASE).port || '80';
  if (Number(port) === 3000 || Number(port) === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
  // PVS_CULL=0: this tool asserts one player sees the other as a remote, and
  // idle players spawn apart without line of sight; the server's PVS_CULL=1
  // default would cull them out of snapshots. The production default stays.
  // Temp DATA_DIR: the spawned main() would otherwise open the live data/ (migrations + maintenance).
  server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1', PVS_CULL: '0', DATA_DIR: mkdtempSync(join(tmpdir(), 'unkneel-twoplayer-')) }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => process.stdout.write(`  ${String(d).trim()}\n`));
  server.stderr.on('data', (d) => process.stdout.write(`  [server stderr] ${String(d).trim()}\n`));
  // Restarting while software-rendered pages hammer the CPU: the boot loop gets the same headroom.
  for (let i = 0; i < waitMs(60); i++) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not come up');
}
async function stopServer() {
  if (!server) return;
  const s = server;
  server = null;
  const gone = new Promise((r) => s.once('exit', r));
  s.kill('SIGTERM');
  await gone;
}
if (flags['spawn-server']) await startServer();

const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
let failed = false;
function check(cond, msg) {
  if (cond) log('PASS', msg);
  else { failed = true; log('FAIL', msg); }
  return cond;
}

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--headless=new', ...glArgs(), '--no-sandbox', '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});

const pageFailed = new WeakMap(); // per-page pageerror latch (the global `failed` stays the exit code)
async function openPlayer(tag, path, { width = W, height = H } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') log(`[${tag} console.${m.type()}]`, m.text().slice(0, 300)); });
  page.on('pageerror', (e) => { failed = true; pageFailed.set(page, true); log(`[${tag} pageerror]`, (e.stack || e.message).slice(0, 600)); });
  // Playwright's default 30 s actionability timeout is the one that trips under software load
  // (join dialog, Start match, setup stepper clicks); waits with their own timeout are unaffected.
  page.setDefaultTimeout(waitMs(30000));
  try {
    await page.goto(`${BASE}${path}`, { waitUntil: 'load', timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__unkneel && window.__unkneel.state && window.__unkneel.state() !== 'boot', null, { timeout: waitMs(180000), polling: 250 });
  } catch (err) {
    // Boot wedge: mark it reopenable BEFORE closing (the caller cannot see this page object
    // otherwise) and close the context here so a throw never leaks it.
    err.diag = { wedged: true, netStats: { closes: 1 }, loaded: false, roomPhase: null, state: null };
    await context.close().catch(() => {});
    throw err;
  }
  return { tag, page, context };
}
// failOnClose: a wait whose only way forward is a socket that must stay up passes the close code that
// ends it for good. 4008 (abuse) is final (net/reconnect.js isFinalClose: no retry), so a page showing
// the disconnected overlay with that code never reaches the target and the poll is rejected at once
// instead of burning the timeout. Transient closes (a restart's 1006/4009, a reconnect's back-off) carry
// other codes and keep polling, so restart/rejoin flows are untouched.
// deadState: a state that makes the target unreachable for this match (postmatch while waiting for
// live after the clock ran out during a page freeze) ends the wait at once instead of burning the
// timeout; the catch below still logs the full diagnostic. deadAfterJoin: 'lobby' counts dead only
// once the room is joined (getRoom set) — the normal path menu→loading never passes through lobby,
// so lobby-after-join means the match ended under the load and no MATCH_START is coming.
async function waitState(p, states, timeout = waitMs(240000), failOnClose = 0, deadState = null, deadAfterJoin = false) {
  // Driver-side wedge budget: a page wedged in its world load may never evaluate the
  // predicate at all (main thread stuck, socket 1006 auto-reconnecting so failOnClose
  // never fires), so the wait would burn the full timeout before any diag exists (run
  // 52060411320's 900s). Race the wait against a scaled budget; on wedge, fail with a
  // pingDeath-shaped diag so the caller's bounded reopen can act on it.
  const WEDGE_MS = waitMs(300000);
  let wedgeTimer = null;
  const wedge = new Promise((resolve) => { wedgeTimer = setTimeout(() => resolve('wedge'), WEDGE_MS); });
  try {
    const outcome = await Promise.race([
      p.page.waitForFunction(({ states, failOnClose, deadState, deadAfterJoin }) => {
        const s = window.__unkneel.state();
        if (states.includes(s)) return true;
        if (deadState && s === deadState) throw new Error(`reached ${deadState} while waiting for ${states.join('|')} (the match ended before this player went live)`);
        if (deadAfterJoin && s === 'lobby' && window.__unkneel.ctx.game?.getRoom?.()) throw new Error(`reached lobby after joining while waiting for ${states.join('|')} (the match ended before this player went live)`);
        if (failOnClose && s === 'disconnected') {
          let code = 0;
          try { code = window.__unkneel.exec('net.stats')?.lastCloseCode || 0; } catch { /* no stats: keep polling */ }
          if (code === failOnClose) throw new Error(`disconnected after final close ${code}, waiting for ${states.join('|')}`);
        }
        return false;
      }, { states, failOnClose, deadState, deadAfterJoin }, { timeout, polling: 500 }).then(() => 'ok'),
      wedge,
    ]);
    clearTimeout(wedgeTimer);
    if (outcome === 'wedge') throw Object.assign(new Error(`wait wedged ${WEDGE_MS}ms without reaching ${states.join('|')} (page main thread starved in load?)`), { diag: { wedged: true, state: null, netStats: { closes: 1 }, room: null, loaded: false, roomPhase: null } });
  } catch (err) {
    clearTimeout(wedgeTimer);
    // A wedged page cannot evaluate: keep the synthetic ping-death diag instead of
    // clobbering it with {evalFailed} (review MEDIUM — that erased the reopen signature).
    const diag = err.diag?.wedged ? err.diag : await p.page.evaluate(() => ({
      state: window.__unkneel.state(),
      net: window.__unkneel.ctx.net?.getStatus?.(),
      netStats: (() => { try { return window.__unkneel.exec('net.stats'); } catch { return null; } })(),
      room: window.__unkneel.ctx.game?.getRoom?.()?.code || null,
      // Phase/roomPhase/matchId/loaded: distinguishes "never got MATCH_START" from "match already
      // over" from "still loading" — the three ways a late-join wait can legitimately die
      // (run 52060411320 burned 900s in lobby after the match clock expired during C's load).
      phase: window.__unkneel.ctx.game?.getPhase?.() ?? null,
      roomPhase: window.__unkneel.ctx.game?.getRoom?.()?.phase || null,
      matchId: window.__unkneel.ctx.game?.getMatch?.()?.matchId || null,
      loaded: (() => { try { const g = window.__unkneel.ctx.game; return g.getRoom()?.players?.find((x) => x.id === g.getLocalId())?.loaded ?? null; } catch { return null; } })(),
      panel: window.__unkneel.ctx.shell?.getPanel?.() || null,
      toasts: [...document.querySelectorAll('[class*="toast"]')].map((e) => e.innerText.trim()).filter(Boolean).slice(-5),
      errors: window.__unkneel.errors.map((e) => `${e.source || ''}: ${e.message || e}`.slice(0, 200)),
      dialog: document.querySelector('[role="dialog"]')?.innerText?.replace(/\s+/g, ' ').slice(0, 300) || null,
    })).catch((e) => ({ evalFailed: e.message }));
    log(`[${p.tag}] waiting for ${states.join('|')} failed:`, JSON.stringify(diag));
    err.diag = diag; // callers may retry on a provable signature (late-join ping-death)
    await shot(p, `stuck-${states.join('-')}`);
    throw err;
  }
}
const shot = async (p, name) => {
  try { await p.page.screenshot({ path: join(OUT, `${p.tag}-${name}.png`), timeout: waitMs(60000) }); } catch (e) { log(`shot ${p.tag}-${name} failed: ${e.message}`); }
};
const errors = (p) => p.page.evaluate(() => window.__unkneel.errors.map((e) => `${e.source || ''}: ${e.message || e}`.slice(0, 200)));
const modules = (p) => p.page.evaluate(() => {
  const keys = ['net', 'game', 'engine', 'materials', 'environment', 'weaponModels', 'viewmodel', 'characters', 'fx', 'audio', 'shell', 'hud', 'input', 'settings'];
  return keys.filter((k) => !window.__unkneel.ctx[k]);
});

async function fillCallsign(p, name, inDialog = false) {
  const scope = inDialog ? p.page.getByRole('dialog') : p.page;
  const field = scope.getByPlaceholder('Enter a callsign').first();
  await field.waitFor({ timeout: waitMs(60000) });
  await field.fill(name);
  await field.press('Tab');
}

// Join the room through the join dialog's own button. Under the load of three
// software-rendered pages Playwright's actionability wait can time out on a visible,
// enabled button, so wait for it in the page and click it there.
async function joinRoom(p) {
  const btn = p.page.getByRole('button', { name: /Join room/ });
  await btn.waitFor({ state: 'visible', timeout: waitMs(120000) });
  await p.page.waitForFunction(() => {
    const b = document.querySelector('.sh-modal--join button.bl-btn--primary');
    return !!b && !b.disabled;
  }, null, { timeout: waitMs(60000), polling: 250 });
  await p.page.evaluate(() => document.querySelector('.sh-modal--join button.bl-btn--primary').click());
}

try {
  // ---------------------------------------------------------------- host ---
  const A = await openPlayer('A', `/?${Q}`);
  await waitState(A, ['menu'], waitMs(180000));
  await A.page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: waitMs(60000), polling: 250 });
  check((await modules(A)).length === 0, `A: every ctx module present (missing: ${(await modules(A)).join(',') || 'none'})`);
  await shot(A, '01-menu');
  await A.page.click('[data-id="private"]');
  await A.page.waitForSelector('.sh-modal--room [data-id="create"]', { timeout: waitMs(15000) });
  await A.page.click('.sh-modal--room [data-id="create"]');
  await waitState(A, ['lobby'], waitMs(60000));
  const code = await A.page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code);
  check(/^[A-Z0-9]{5}$/.test(code || ''), `A: lobby with room code ${code}`);

  // Match setup lives in the lobby column in place of the menu; closed it is display:none, so
  // its rows are invisible and not in the a11y tree. Open it first: each row is a button whose
  // aria-label carries the value. A click on a row steps it on (wrapping at the end); the marks
  // on a focused row step it back, stopping at 0.
  // Spam up to the max and down to 0 as fast as the page takes it: the server's rate limit must not trip.
  const rowEnd = async (row, which) => ((await row.locator(`.sh-set__step--${which}`).getAttribute('class')) || '').includes('is-end');
  const botsRow = A.page.locator('.sh-set[data-key="botCount"]');
  const timeRow = A.page.locator('.sh-set[data-key="timeLimit"]');
  await A.page.click('.sh-lobby__setupbtn');
  await botsRow.waitFor({ timeout: waitMs(15000) });
  const botsStart = await A.page.evaluate(() => window.__unkneel.ctx.game.getRoom().settings.botCount);
  let presses = 0;
  while (presses < 30 && !(await rowEnd(botsRow, 'next'))) { await botsRow.click({ delay: 0 }); presses++; }
  await botsRow.focus();
  while (presses < 60 && !(await rowEnd(botsRow, 'prev'))) { await botsRow.locator('.sh-set__step--prev').click({ delay: 0 }); presses++; }
  // The settings round-trip, not a stopwatch: wait for the server's own count to settle at 0.
  await A.page.waitForFunction(() => window.__unkneel.ctx.net.getStatus() === 'open'
    && window.__unkneel.state() === 'lobby'
    && window.__unkneel.ctx.game.getRoom().settings.botCount === 0, null, { timeout: waitMs(60000), polling: 250 });
  check(await A.page.evaluate(() => window.__unkneel.ctx.net.getStatus() === 'open' && window.__unkneel.state() === 'lobby'),
    `A: still connected and in the lobby after ${presses} rapid stepper presses (bots started at ${botsStart})`);
  const botsAfter = await A.page.evaluate(() => window.__unkneel.ctx.game.getRoom().settings.botCount);
  check(botsAfter === 0, `A: bot count settled at 0 (got ${botsAfter})`);
  if (MAP) {
    await A.page.evaluate((m) => window.__unkneel.ctx.events.emit('ui:roomsettings', { settings: { mapId: m } }), MAP).catch(() => {});
  }
  // Shortest time limit through the real control: a row click steps it on (10 -> 15 -> 20 -> 5).
  for (let i = 0; i < 5 && (await timeRow.getAttribute('aria-label')) !== 'Time limit: 5 min'; i++) {
    await timeRow.click({ delay: 0 });
  }
  const timeLabel = await timeRow.getAttribute('aria-label');
  check(timeLabel === 'Time limit: 5 min', `A: match setup stepped the time limit to ${timeLabel}`);
  // Back to the room's menu: START only exists outside the setup.
  await A.page.click('.sh-lobby__done');
  await A.page.waitForFunction(() => !document.querySelector('.sh-lobby__col.is-setup'), null, { timeout: waitMs(15000), polling: 250 }); // polling: rAF default dies on one >45 s starved frame

  // ---------------------------------------------------------------- join ---
  const B = await openPlayer('B', `/?room=${code}&${Q}`);
  await fillCallsign(B, 'BRAVO', true);
  await joinRoom(B);
  await waitState(B, ['lobby'], waitMs(60000));
  await A.page.waitForFunction(() => window.__unkneel.ctx.game.getRoom().players.filter((p) => !p.isBot).length === 2, null, { timeout: rosterMs(30000), polling: 250 });
  check(true, 'A sees B in the lobby roster');
  await shot(A, '02-lobby');
  await shot(B, '02-lobby');
  check((await modules(B)).length === 0, `B: every ctx module present (missing: ${(await modules(B)).join(',') || 'none'})`);

  // --------------------------------------------------------------- match 1 ---
  await A.page.getByRole('button', { name: /Start match/ }).click();
  await Promise.all([waitState(A, ['preround', 'live'], undefined, WS_CLOSE.ABUSE), waitState(B, ['preround', 'live'], undefined, WS_CLOSE.ABUSE)]);
  log('both in match; waiting for live');
  await Promise.all([waitState(A, ['live'], undefined, WS_CLOSE.ABUSE), waitState(B, ['live'], undefined, WS_CLOSE.ABUSE)]);
  const ids = await Promise.all([A, B].map((p) => p.page.evaluate(() => window.__unkneel.ctx.game.getLocalId())));
  await Promise.all([
    A.page.waitForFunction((id) => !!window.__unkneel.ctx.game.getRemotePlayer(id), ids[1], { timeout: waitMs(60000), polling: 250 }),
    B.page.waitForFunction((id) => !!window.__unkneel.ctx.game.getRemotePlayer(id), ids[0], { timeout: waitMs(60000), polling: 250 }),
  ]);
  const seeA = await A.page.evaluate((id) => !!window.__unkneel.ctx.game.getRemotePlayer(id), ids[1]);
  const seeB = await B.page.evaluate((id) => !!window.__unkneel.ctx.game.getRemotePlayer(id), ids[0]);
  check(seeA && seeB, `each player has the other as a remote (A sees B: ${seeA}, B sees A: ${seeB})`);
  const mapId = await A.page.evaluate(() => window.__unkneel.ctx.app.getLoadedMapId?.());
  log('map', mapId, 'ids', ids.join(','));
  await shot(A, '03-live');
  await shot(B, '03-live');

  // ---------------------------------------------------------- forfeit ---
  await B.context.close();
  log('B closed its tab; expecting forfeit');
  await waitState(A, ['postmatch'], waitMs(90000));
  const result = await A.page.evaluate(() => window.__unkneel.ctx.game.getResult());
  check(result && result.reason === 'forfeit', `A: match ended by ${result && result.reason}`);
  // Dwells below are deliberate waits, not deadlines: the fade before the shot, the no-auto-return
  // window, and the kill poll period.
  await A.page.waitForTimeout(1500);
  await shot(A, '04-postmatch-forfeit');
  const postText = await A.page.evaluate(() => document.getElementById('layer-shell')?.innerText || document.body.innerText);
  log('post-match text:', postText.replace(/\s+/g, ' ').slice(0, 300));
  // Nothing moves a player off the summary by itself: BACK TO ROOM (the private summary's action).
  // A bare 5 s dwell passed vacuously on a frozen page (no frame = no shell.update = no auto-return
  // could fire). Require a frame that BEGAN at/after the 5 s mark (debug.frame stamps beginFrame,
  // step 1 of the frame whose steps include shell.update; interval polls are separate tasks, so
  // observing it proves that frame completed) — one post-mark frame, no frame-rate assumption.
  const dwellBase = await A.page.evaluate(() => ({ n: window.__unkneel.ctx.debug.frame.frame, t: performance.now() }));
  let heldOnSummary = false;
  try {
    await A.page.waitForFunction(({ n, t }) => {
      const f = window.__unkneel.ctx.debug.frame;
      // visibilityState guard: hidden frames advance debug.frame via game.update only
      // (HIDDEN_STEPS, no shell.update) — they must not satisfy this latch.
      return document.visibilityState === 'visible' && f.frame > n && f.now - t >= 5000 && window.__unkneel.state() === 'postmatch';
    }, dwellBase, { timeout: waitMs(60000), polling: 250 });
    heldOnSummary = true;
  } catch { heldOnSummary = false; }
  check(heldOnSummary && (await A.page.evaluate(() => window.__unkneel.state() === 'postmatch')), 'A: still on the summary (no automatic return to the lobby)');
  // Through the real button, not an emitted event: the summary's own click handler is part of the flow.
  const backToRoom = A.page.locator('.sh-post__again');
  const backLabel = (await backToRoom.locator('.sh-fill__label').innerText()).trim();
  check(/back to room/i.test(backLabel), `A: the summary's main button is Back to room (got "${backLabel}")`);
  await backToRoom.click();
  await waitState(A, ['lobby'], waitMs(30000));
  check(true, 'A went back to the room from the summary');

  // --------------------------------------------------------------- match 2 ---
  // Back to setup for match 2: four bots, and the longer clock gives the late joiner time.
  await A.page.click('.sh-lobby__setupbtn');
  await botsRow.waitFor({ timeout: waitMs(15000) });
  for (let i = 0; i < 4; i++) await botsRow.click({ delay: 0 });
  for (let i = 0; i < 5 && (await timeRow.getAttribute('aria-label')) !== 'Time limit: 10 min'; i++) {
    await timeRow.click({ delay: 0 });
  }
  await A.page.click('.sh-lobby__done');
  await A.page.waitForFunction(() => !document.querySelector('.sh-lobby__col.is-setup'), null, { timeout: waitMs(15000), polling: 250 }); // polling: rAF default dies on one >45 s starved frame
  const B2 = await openPlayer('B2', `/?room=${code}&${Q}`);
  await fillCallsign(B2, 'BRAVO', true);
  await joinRoom(B2);
  await waitState(B2, ['lobby'], waitMs(60000));
  await A.page.waitForFunction(() => window.__unkneel.ctx.game.getRoom().players.filter((p) => !p.isBot).length === 2, null, { timeout: rosterMs(30000), polling: 250 });
  // Killfeed sighting recorder (before match 2 starts, so no match-1 row can latch): the feed
  // row lives 6.5 s (client/src/ui/hud/feed.js LIFE_MS) and expires per frame, so one starved
  // software frame can show+expire it between polls (run 51959774105: bare 45 s wait timeout
  // after a 214 s frame gap). The recorder stamps in a microtask after the row mutation; it
  // cannot pass a feed that never rendered. Pattern: polish-1-check.mjs death-card recorder.
  await Promise.all([A, B2].map((p) => p.page.evaluate(() => {
    window.__feedSeen = '';
    const root = document.querySelector('.hud-feed');
    if (!root) return;
    const snap = () => {
      const s = [...root.querySelectorAll('.hud-feed__row:not(.is-free) .hud-feed__box:not(.is-note) .hud-feed__name:not(.is-hidden)')]
        .map((n) => n.textContent.trim()).filter(Boolean).join(' ');
      if (s) window.__feedSeen = s;
    };
    new MutationObserver(snap).observe(root, { subtree: true, attributes: true, childList: true, characterData: true });
    snap();
  })));
  await A.page.getByRole('button', { name: /Start match/ }).click();
  await Promise.all([waitState(A, ['live'], undefined, WS_CLOSE.ABUSE), waitState(B2, ['live'], undefined, WS_CLOSE.ABUSE)]);
  log('match 2 live; waiting for kills');
  const killDeadline = Date.now() + waitMs(150000);
  let kills = 0;
  while (Date.now() < killDeadline) {
    kills = await A.page.evaluate(() => (window.__unkneel.ctx.game.getScores() || []).reduce((n, r) => n + r.kills, 0));
    if (kills >= 2) break;
    await A.page.waitForTimeout(3000); // poll pacing within killDeadline
  }
  // A has scored; wait for B2's own page to count the same kills before the shared bar reads it.
  await B2.page.waitForFunction((n) => (window.__unkneel.ctx.game.getScores() || []).reduce((t, r) => t + r.kills, 0) >= n, kills, { timeout: waitMs(60000), polling: 250 });
  const scoresB = await B2.page.evaluate(() => (window.__unkneel.ctx.game.getScores() || []).reduce((n, r) => n + r.kills, 0));
  // A kill row in the feed: a live, non-note row with a visible name (the killfeed outlives a kill by 6.5 s).
  // Wait on the recorder's latched sighting (installed above): the predicate references only
  // window.__feedSeen, so it serializes cleanly, and the catch→evaluate fallback reads the latch
  // even if the driver timeout fires during the very frame that stamped it (polish-1 pattern).
  // The string format matches the old feedKills read, so match2Verdict needs no change; an empty
  // latch still fails honestly there — it cannot pass a feed that never rendered.
  const feeds = await Promise.all([A, B2].map(async (p) => {
    try {
      return await (await p.page.waitForFunction(() => window.__feedSeen || false, null, { timeout: waitMs(60000), polling: 250 })).jsonValue();
    } catch {
      return await p.page.evaluate(() => window.__feedSeen || '').catch(() => '');
    }
  }));
  log('killfeed A:', JSON.stringify(feeds[0].slice(0, 160)), 'B:', JSON.stringify(feeds[1].slice(0, 160)));
  // Evidence still: CDP-capture the newest live row's rect directly (both pages in parallel).
  // The old element screenshot paid Playwright's pre-capture polls on SwiftShader, by which
  // time the 6.5s row had expired — evaluate said true, the PNG showed wall (run 52065964750).
  // feedClipHasRow now means the row text was live&painted on BOTH sides of the capture
  // (pre-rect + post-check), so it can never claim true over an empty clip; the latch text
  // above remains the verdict input, this stays evidence-only.
  const clipFeedRow = async (p, tag) => {
    try {
      const target = await p.page.evaluate(() => {
        const rows = [...document.querySelectorAll('.hud-feed__row:not(.is-free):not(.is-leaving)')];
        for (let i = rows.length - 1; i >= 0; i--) {
          const names = [...rows[i].querySelectorAll('.hud-feed__box:not(.is-note) .hud-feed__name:not(.is-hidden)')]
            .map((n) => n.textContent.trim()).filter(Boolean);
          if (!names.length) continue;
          const cs = getComputedStyle(rows[i]);
          const r = rows[i].getBoundingClientRect();
          if (cs.visibility === 'hidden' || Number(cs.opacity) === 0 || r.width === 0 || r.height === 0) continue;
          const x = Math.max(0, r.x - 4), y = Math.max(0, r.y - 2);
          return { text: names.join(' '), clip: { x, y, width: Math.min(r.width + 8, innerWidth - x), height: Math.min(r.height + 4, innerHeight - y) } };
        }
        return null;
      }).catch(() => null);
      if (!target) { log(`killfeed clip ${tag}: feedClipHasRow=false (no live row at rect)`); return; }
      const cdp = await p.page.context().newCDPSession(p.page);
      try {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, clip: { ...target.clip, scale: 1 } });
        writeFileSync(join(OUT, `${tag}-05b-killfeed.png`), Buffer.from(data, 'base64'));
      } finally { await cdp.detach().catch(() => {}); }
      const still = await p.page.evaluate(({ t, clip }) => {
        // Same-row re-check: a row whose rect still overlaps the captured clip AND carries
        // the target text. A repeat same-pair kill lands in a NEW row (bottom slot), so a
        // whole-feed text search would claim true over an empty clip — rect overlap cannot.
        const rows = [...document.querySelectorAll('.hud-feed__row:not(.is-free):not(.is-leaving)')];
        return rows.some((row) => {
          const names = [...row.querySelectorAll('.hud-feed__box:not(.is-note) .hud-feed__name:not(.is-hidden)')]
            .map((n) => n.textContent.trim()).filter(Boolean).join(' ');
          if (names !== t) return false;
          const r = row.getBoundingClientRect();
          return r.x < clip.x + clip.width && r.x + r.width > clip.x && r.y < clip.y + clip.height && r.y + r.height > clip.y;
        });
      }, { t: target.text, clip: target.clip }).catch(() => false);
      log(`killfeed clip ${tag}: feedClipHasRow=${still} (row at rect: ${JSON.stringify(target.text.slice(0, 80))})`);
    } catch { /* evidence only */ }
  };
  await Promise.all([[A, 'A'], [B2, 'B']].map(([p, t]) => clipFeedRow(p, t)));
  const m2 = match2Verdict({ killsA: kills, killsB: scoresB, feeds });
  check(m2.ok, `match 2: ${m2.why}`);
  await shot(A, '05-match2');
  await shot(B2, '05-match2');

  for (const p of [A, B2]) {
    const errs = await errors(p);
    check(errs.length === 0, `${p.tag}: __unkneel.errors empty${errs.length ? ` -> ${errs.join(' | ')}` : ''}`);
  }
  const net = await A.page.evaluate(() => window.__unkneel.exec('game.netstats'));
  log('A netstats', JSON.stringify(net).slice(0, 300));

  // ------------------------------------------------- late join, mid-match ---
  // Fail fast if the match is nearly over: C's world load under three software renderers can
  // outlast the remaining clock, and a postmatch/lobby landing then burns the full wait
  // (run 52060411320: C wedged twice in load, the clock expired, 900s in lobby).
  const aClock = await A.page.evaluate(() => ({ state: window.__unkneel.state(), leftMs: window.__unkneel.ctx.game.getPhaseTimeLeft() }));
  // leftMs is SIM time (the match clock); only C's load is wall-costly on software GL, so the
  // gate scales the load allowance, never the sim reading. (Scaling leftMs's threshold by
  // --slow 3 turned 240s into 720s and failed a healthy 526s — run 52075113280.)
  check(aClock.state === 'live' && aClock.leftMs > waitMs(240000) / SLOW, `A is live with time for C to join (${JSON.stringify(aClock)})`);
  // C opens at 640x360 (third software renderer: -36% raster vs the 800x450 others, the one
  // load lever that exists — quality is already the low floor, deviceScaleFactor already 1).
  // Bounded reopen on a provable ping-death (socket died, never loaded, match still live with
  // clock re-gated): a wedged load is retried ONCE as a fresh cold link-join; anything else
  // (reached live, match over) throws untouched so the verdict bar cannot soften.
  async function attemptC(tag) {
    const failedBefore = failed;
    let p = null;
    try {
      // openPlayer INSIDE the try: a goto/boot wedge is the same failure class as a load
      // wedge and must be reopenable too (its context never leaks — closed in catch).
      p = await openPlayer(tag, `/?room=${code}&${Q}`, { width: 640, height: 360 });
      await fillCallsign(p, 'CHARLIE', true);
      await joinRoom(p);
      // deadState: postmatch (clock ran out); deadAfterJoin: lobby once joined (the normal
      // menu→loading path never passes through lobby, so lobby-after-join means the match
      // ended under C's load and no MATCH_START is coming — fail in seconds, not 900s).
      await waitState(p, ['live'], waitMs(300000), WS_CLOSE.ABUSE, 'postmatch', true);
      return p;
    } catch (e) {
      // Snapshot/restore (not recompute): a discarded attempt restores `failed` to its
      // pre-attempt value, so earlier check() failures and A/B2 pageerrors survive the
      // discard while C1's own pageerror (which only this attempt caused) does not poison
      // the exit code after a successful reopen. The cause stays in the log either way.
      const ownFailed = p ? pageFailed.get(p.page) : false;
      if (p) await p.context.close().catch(() => {});
      if (ownFailed) failed = failedBefore;
      throw e;
    }
  }
  let C;
  try {
    C = await attemptC('C');
  } catch (e1) {
    const d = e1.diag || {};
    const clock = await A.page.evaluate(() => ({ state: window.__unkneel.state(), leftMs: window.__unkneel.ctx.game.getPhaseTimeLeft() }));
    const pingDeath = (d.netStats?.closes >= 1 || d.netStats?.timeouts >= 1) && d.loaded !== true
      && d.roomPhase !== 'lobby' && d.state !== 'live';
    if (!pingDeath || clock.state !== 'live' || !(clock.leftMs > waitMs(240000) / SLOW)) throw e1;
    log('[C] attempt 1 ping-death, match still live — reopening once:', JSON.stringify(d));
    C = await attemptC('C2');
  }
  const expectedRemotes = await C.page.evaluate(() => {
    const g = window.__unkneel.ctx.game;
    return (g.getRoom()?.players || []).filter((p) => p.id !== g.getLocalId()).length;
  });
  await C.page.waitForFunction((n) => window.__unkneel.ctx.game.getRemotePlayers().length >= n, expectedRemotes, { timeout: waitMs(60000), polling: 250 });
  const cSees = await C.page.evaluate(() => window.__unkneel.ctx.game.getRemotePlayers().length);
  const late = lateJoinVerdict({ seen: cSees, expected: expectedRemotes });
  check(late.ok, `C joined the running match by link and is live (${late.why})`);
  await shot(C, '06-latejoin');
  const cErr = await errors(C);
  check(cErr.length === 0, `C: __unkneel.errors empty${cErr.length ? ` -> ${cErr.join(' | ')}` : ''}`);
  await C.context.close();

  // ----------------------------------------------- server restart mid-match ---
  if (flags['spawn-server']) {
    await stopServer();
    log('server stopped mid-match');
    await Promise.all([waitState(A, ['disconnected'], waitMs(60000)), waitState(B2, ['disconnected'], waitMs(60000))]);
    check(true, 'both players see the connection-lost screen');
    await shot(A, '07-disconnected');
    // Return to menu before the server is back: the menu is local, and a socket that answers first
    // rebinds the held seat and takes the overlay down before Playwright's click can land.
    for (const p of [A, B2]) {
      await p.page.evaluate(() => [...document.querySelectorAll('.sh-lost button')].find((b) => /Return to menu/.test(b.textContent)).click());
    }
    await startServer();
    log('server restarted');
    for (const p of [A, B2]) {
      await waitState(p, ['menu'], waitMs(60000));
      await p.page.waitForFunction(() => window.__unkneel.ctx.net.getStatus() === 'open', null, { timeout: waitMs(60000), polling: 500 });
    }
    check(true, 'both returned to the menu and reconnected');
    await A.page.click('[data-id="private"]');
    await A.page.waitForSelector('.sh-modal--room [data-id="create"]', { timeout: waitMs(15000) });
    await A.page.click('.sh-modal--room [data-id="create"]');
    await waitState(A, ['lobby'], waitMs(60000));
    const code2 = await A.page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code);
    await B2.page.goto(`${BASE}/?room=${code2}&${Q}`, { waitUntil: 'load', timeout: waitMs(120000) });
    await B2.page.waitForFunction(() => window.__unkneel?.state?.() && window.__unkneel.state() !== 'boot', null, { timeout: waitMs(180000), polling: 250 });
    await fillCallsign(B2, 'BRAVO', true);
    await joinRoom(B2);
    await waitState(B2, ['lobby'], waitMs(300000));
    await A.page.waitForFunction(() => window.__unkneel.ctx.game.getRoom().players.filter((p) => !p.isBot).length === 2, null, { timeout: rosterMs(30000), polling: 250 });
    check(true, `after the restart A hosts room ${code2} and B rejoined it by link`);
    for (const p of [A, B2]) {
      const errs = await errors(p);
      check(errs.length === 0, `${p.tag}: __unkneel.errors empty after restart${errs.length ? ` -> ${errs.join(' | ')}` : ''}`);
    }
  }
} catch (err) {
  failed = true;
  log('FAIL exception', err.stack || err.message);
} finally {
  await browser.close();
  await stopServer();
}
console.log(failed ? 'twoplayer: FAIL' : 'twoplayer: OK');
process.exit(failed ? 1 : 0);
