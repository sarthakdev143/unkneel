// Real-Chrome check of polish pass 1 (a cold-eyes playtest's findings), on its own server in this
// process with the accounts on a fresh, temporary DATA_DIR (never port 3000: the live game; never the
// checkout's data/). Matches are ended and players made idle from here, through the server object
// this script owns (no production hook, nothing a client can reach).
//   npx vite build && node tools/polish-1-check.mjs [--port 3163] [--headless] [--only debrief,idle,tabs,banners,menus,looks,phone]
//     [--shots <dir>] [--chrome <chrome.exe>] [--slow N]
// UNKNEEL_GL=swiftshader (tools/lib/chrome.mjs) draws in software: --slow (3 by default there) scales
// the frame-spanning page waits and the screenshot timeout; a GPU is unchanged. Dwell sleeps stay raw.
// - debrief: a match ends with the Loadout board up (Pause > LOADOUT, a card just picked): the Debrief
//   shows and no panel is left; the same with Settings up (Pause > SETTINGS).
// - idle: on the Loadout board (Pause > LOADOUT), the server's idle clock wound to 16 s before its
//   limit: the warning shows over the board with its countdown; a key press clears it; wound again,
//   the warning comes back, then the removal lands on Home with its reason.
// - tabs: the loadout tab names after the Longbow is equipped on tab 1 (Home and in a match).
// - banners: the announcements at 1366 x 768 (lead lost, scores tied, an enemy recon sweep, three at
//   once): compact, high, clear of the crosshair, one at a time; screenshots of each.
// - menus: Challenges (progress, no checkbox), Profile's callsign (a 16-letter name whole at 100 %,
//   "Callsign saved" after Enter, the CAREER tab keeping its marker) and its "[ESC] BACK".
// - looks: screenshots of the key hints in the HUD (the pre-round's controls card and [L] LOADOUT, the
//   team labels under the click-to-play shade, the chat's keys, the death card's prompt).
// - phone: the loadout screen at phone width (390x844).
// Prints PASS / FAIL lines; exits 1 on a failure. This is a CI leg (.github/workflows/ci.yml, check
// polish1, headless --slow 3, software WebGL on a GitHub runner).
import { bootToolServer } from './lib/bootServer.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { IDLE_KICK_MS } from '../server/matchFlow.js';
import { PHASE, ANNOUNCE, TEAM, ZONE } from '../shared/constants.js';
import { endMatchNow } from './lib/endMatch.mjs';
import { applyDamage } from '../server/combat.js';
import { flag } from './lib/argv.mjs';
import { chromePath } from './lib/chrome.mjs';

const PORT = Number(flag(process.argv, 'port', 3163));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const SHOTS = flag(process.argv, 'shots', '');
const ONLY = new Set(String(flag(process.argv, 'only', 'debrief,idle,tabs,banners,menus,looks,phone')).split(','));
const HEADED = !process.argv.includes('--headless');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = flag(process.argv, 'chrome', chromePath());
const VIEW = { width: 1366, height: 768 };
// Software WebGL (a GPU-less runner) spends seconds on a frame; a GPU keeps these figures.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
// A software frame can spend minutes on a composited capture; a picture is evidence, not a verdict.
const SHOT_TIMEOUT = SOFTWARE ? 240000 * SLOW : 30000;
// How long before the idle kick a rescue winds the clock. Every rescue's wait deadline is 55 s from
// the wind, so 60 s left only 5 s of headroom: on a starved runner (run 53118730157) the countdown
// poll came back right as the kick landed, the room went, and the move/second spell checks cascaded
// NaN -> null -> fail. 90 s leaves 35 s past the deadline while the rescue stays a rescue (the
// per-spell winds at 16 s and the removal spell are unchanged).
const RESCUE_LEFT_MS = 90000;
const shotErrors = [];

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
// Dwells (transitions, timers, server polls) are wall-clock: raw, never scaled by --slow.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-polish1-'));
const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
const server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist'), accounts: accounts });
const rooms = server.rooms;
// launchOnly: openPage builds each label's own context and page (viewport, timeout, labelled pageerror).
const { browser } = await bootPage({ executablePath, headless: !HEADED, launchOnly: true, muteAudio: true });
const errors = [];

async function openPage(label, viewport = VIEW) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  // Playwright's 30 s actionability (a locator click, a text read) is a GPU figure: a software page answers late.
  page.setDefaultTimeout(waitMs(30000));
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/?mute=1&quality=low`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(180000) });
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: waitMs(60000) });
  await page.waitForFunction(() => !!window.__unkneel.ctx.game?.getProfile?.(), null, { timeout: waitMs(30000) }).catch(() => {});
  return page;
}
const state = (page) => page.evaluate(() => window.__unkneel.ctx.app.getState());
const waitState = (page, list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__unkneel.ctx.app.getState()), list, { timeout: waitMs(timeout), polling: 100 });
const roomOf = (page) => page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
const panelOf = (page) => page.evaluate(() => window.__unkneel.ctx.shell.getPanel());
// Evidence only: no check reads the PNG, so a failed capture is recorded and the run goes on.
const shot = async (page, name) => {
  if (!SHOTS) return;
  try {
    await page.screenshot({ path: resolve(SHOTS, `${name}.png`), timeout: SHOT_TIMEOUT });
  } catch (e) {
    const why = String(e?.message || e).split('\n')[0];
    shotErrors.push(`${name}: ${why}`);
    console.log(`INFO screenshot ${name}: ${why}`);
  }
};
/** A real mouse click in the middle of the first visible element matching `sel`. */
async function press(page, sel) {
  const box = await page.evaluate((s) => {
    const el = [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, sel);
  if (!box) throw new Error(`nothing to press: ${sel}`);
  await page.mouse.click(box.x, box.y);
}

/** PLAY on Home (a real click), then wait for the round to go live. */
async function playToLive(page) {
  await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(30000) });
  await press(page, '[data-id="play"]');
  await waitState(page, ['preround', 'live']);
  const code = await roomOf(page);
  // Server poll (in this process, wall-clock): raw.
  for (let i = 0; i < 300; i++) {
    const room = rooms.get(code);
    if (room?.match && room.match.phase === PHASE.LIVE) break;
    await sleep(100);
  }
  await waitState(page, ['live'], 60000);
  return code;
}
/** End the room's running match from the server side (by its clock). */
function endMatch(code) {
  const room = rooms.get(code);
  if (!room?.match || room.match.phase !== PHASE.LIVE) throw new Error(`room ${code}: no live match`);
  endMatchNow(room.match);
}
/**
 * Make the running match a full one for its humans, as the tester's was (it levelled the guest up): nine
 * minutes of live play behind them and twenty kills, so the report counts it and the Debrief has XP, a
 * level-up and its reward sequence to show.
 */
function fullMatch(code) {
  const match = rooms.get(code)?.match;
  if (!match) throw new Error(`room ${code}: no match`);
  match.liveStartedAt = match.time - 9 * 60000;
  for (const p of match.players.values()) {
    if (p.room.isBot) continue;
    p.joinedAt = match.liveStartedAt;
    p.score.kills = 20;
    p.score.score = 2400;
    p.headshots = 6;
  }
}
/**
 * Wind every human's idle clock to `leftMs` before the idle limit, the warning unsaid (so a fresh
 * spell says it again). `keepWarned` leaves `idleWarned` set: winding back out of the warn zone must
 * not unsay a warning the client still shows, or the server's gated lift (matchPlayers: `ms: 0` only
 * when `idleWarned`) never fires on the move that should clear it.
 */
function windIdle(code, leftMs, keepWarned = false) {
  const match = rooms.get(code)?.match;
  // No match (the idle step outlived its room on a starved runner): the caller judges through
  // its checks below — serverCounted stays false and the run FAILs honestly instead of dying
  // here with "the run finished" (run 51750500681: the countdown reads consumed the 60 s
  // rescue budget, the kick landed, and this throw aborted the leg).
  if (!match) return false;
  for (const p of match.players.values()) if (!p.room.isBot) {
    p.lastInputChangeAt = match.time - (IDLE_KICK_MS - leftMs);
    if (!keepWarned) p.idleWarned = false;
  }
  return true;
}
/** The room's human player, or null when the room/match is gone (a kick can land mid-step on a
 *  starved runner — D5-site review): every caller below null-checks instead of dying with
 *  "the run finished" on a room that left. */
function humanOf(code) {
  const match = rooms.get(code)?.match;
  if (!match) return null;
  return [...match.players.values()].find((x) => !x.room.isBot) || null;
}
const visible = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)].some((e) => e.isConnected && e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden' && Number(getComputedStyle(e).opacity) > 0.5), sel);
/** Each tab as a player reads it: its number, then its name ("1 · Longbow .338"). */
const tabNames = (page) => page.evaluate(() => [...document.querySelectorAll('.sh-arsenal__tabs .sh-tab')].map((t) => `${t.querySelector('.sh-tab__num').textContent} · ${(t.querySelector('.sh-tab__name') || t.querySelector('.sh-tab__role')).textContent}`.trim()));
const toasts = (page) => page.evaluate(() => [...document.querySelectorAll('.sh-toast')].map((t) => t.textContent.replace(/\s+/g, ' ').trim()));

try {
  // ------------------------------------------------------------ debrief ---
  if (ONLY.has('debrief') || ONLY.has('tabs')) {
    const A = await openPage('debrief');
    if (ONLY.has('tabs')) {
      await press(A, '[data-id="loadout"]');
      await A.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'loadout', null, { timeout: waitMs(30000) });
      await sleep(600);
      await press(A, '.sh-card[data-id="longbow"]');
      await sleep(500);
      const names = await tabNames(A);
      check('Home board: tab 1 is named for its Longbow', /^1\s*·?\s*Longbow \.338$/i.test(names[0]), names.join(' | '));
      check('Home board: no two tabs read the same, no role names', new Set(names).size === names.length && !names.some((n) => /recon|cqb|assault|support|breacher|marksman/i.test(n)), names.join(' | '));
      await shot(A, 'tabs-home-longbow');
      const always = await A.evaluate(() => [...document.querySelectorAll('.sh-always')].map((t) => ({ lock: !!t.querySelector('.sh-always__lock, [class*="lock"]'), button: t.tagName === 'BUTTON' || t.tabIndex >= 0 })));
      check('ALWAYS tiles: no padlock, nothing to press', always.length === 2 && always.every((t) => !t.lock && !t.button), JSON.stringify(always));
      await press(A, '.sh-arsenal__back');
      await A.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === null, null, { timeout: waitMs(30000) });
    }
    if (ONLY.has('debrief')) {
      const code = await playToLive(A);
      await A.evaluate(() => window.__unkneel.ctx.shell.openPanel('pause'));
      await A.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'pause', null, { timeout: waitMs(20000), polling: 100 }).catch(() => {}); // a 400 ms dwell is shorter than one starved frame (cf. :475)
      await press(A, '.sh-pause__item:nth-child(2)');
      await A.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'loadout', null, { timeout: waitMs(30000) });
      await sleep(400);
      await press(A, '.sh-card[data-id="longbow"]');
      await sleep(300);
      if (ONLY.has('tabs')) {
        const names = await tabNames(A);
        check('match board: tab 1 is named for its Longbow, no duplicates', /^1\s*·?\s*Longbow \.338$/i.test(names[0]) && new Set(names).size === names.length, names.join(' | '));
        await shot(A, 'tabs-match-longbow');
      }
      fullMatch(code);
      endMatch(code);
      await waitState(A, ['postmatch'], 30000);
      await sleep(1500);
      check('match end with the Loadout board up (from Pause): the Debrief shows', (await state(A)) === 'postmatch' && (await visible(A, '.sh-post')), await state(A));
      check('and no panel is left open', (await panelOf(A)) === null && !(await visible(A, '.sh-loadout')) && !(await visible(A, '.sh-modal--pause')));
      await shot(A, 'debrief-after-board');
      // A full match: the XP, the level-up and the profile that follow (progress, profile) must not move it.
      // Timed dwell: the 8 s report check (raw wall-clock).
      await sleep(6000);
      const xp = await A.evaluate(() => document.querySelector('.sh-post')?.textContent.match(/\+[\d,]+ XP/)?.[0] || '');
      check('8 s later, through its XP and level-up, the Debrief is still there', (await state(A)) === 'postmatch' && (await visible(A, '.sh-post')) && (await panelOf(A)) === null, xp);
      await shot(A, 'debrief-full-match');
      // The same with Settings up.
      await press(A, '.sh-post__again');
      await waitState(A, ['live'], 120000);
      const code2 = await roomOf(A);
      for (let i = 0; i < 300 && rooms.get(code2)?.match?.phase !== PHASE.LIVE; i++) await sleep(100); // server poll: raw
      await A.evaluate(() => window.__unkneel.ctx.shell.openPanel('pause'));
      await A.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'pause', null, { timeout: waitMs(20000), polling: 100 }).catch(() => {}); // a 400 ms dwell is shorter than one starved frame (cf. :475)
      await press(A, '.sh-pause__item:nth-child(3)');
      await A.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'settings', null, { timeout: waitMs(30000) });
      await sleep(400);
      endMatch(code2);
      await waitState(A, ['postmatch'], 30000);
      await sleep(1500);
      check('match end with Settings up (from Pause): the Debrief shows, no panel left', (await visible(A, '.sh-post')) && (await panelOf(A)) === null);
      await shot(A, 'debrief-after-settings');
      // The scoreboard held open (Tab) as the match ends: the Debrief, no HUD board over it.
      await press(A, '.sh-post__again');
      await waitState(A, ['live'], 120000);
      const code3 = await roomOf(A);
      for (let i = 0; i < 300 && rooms.get(code3)?.match?.phase !== PHASE.LIVE; i++) await sleep(100); // server poll: raw
      // The pointer lock first (retried, as in the idle section below): without it a kbm Tab
      // never becomes the scoreboard action (input's 'game' mode needs the lock), and no lock
      // was ever verified here. No lock granted: the same action the HUD listens for, directly
      // (onboarding-check's fallback) — the board still paints and hides for real.
      let locked = false;
      for (let i = 0; i < 4 && !locked; i++) {
        await A.mouse.click(VIEW.width / 2, VIEW.height / 2);
        await sleep(250);
        locked = await A.evaluate(() => !!document.pointerLockElement);
        if (!locked) await sleep(450);
      }
      let boardUp = false;
      let after = null;
      try {
        if (locked) await A.keyboard.down('Tab');
        else await A.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: true }));
        // The board paints on a rendered frame (and fades in): wait for it, never a fixed dwell —
        // a software frame spans seconds, so 500 ms sampled a board that was never up yet.
        // Kept swallowed (DS433): this predicate (is-on + visibility + opacity) is deliberately
        // NOT the visible() read below (offsetParent/isConnected/>0.5-opacity, no is-on), and a
        // throw here would exit via the finally, skipping the merged check at the end of the try.
        await A.waitForFunction(() => {
          const el = document.querySelector('.hud-board');
          return !!el && el.classList.contains('is-on') && getComputedStyle(el).visibility !== 'hidden' && Number(getComputedStyle(el).opacity) > 0.5;
        }, null, { timeout: waitMs(8000), polling: 100 }).catch(() => {});
        boardUp = await visible(A, '.hud-board');
        endMatch(code3);
        await waitState(A, ['postmatch'], 30000);
        await sleep(1500);
        after = await A.evaluate(() => {
          const hud = document.querySelector('.hud-root');
          return { hudHidden: !hud || hud.classList.contains('is-hidden') || getComputedStyle(hud).visibility === 'hidden', panel: window.__unkneel.ctx.shell.getPanel() };
        });
      } finally {
        // Released on every path, including a throw above (the release must not mask it).
        if (locked) await A.keyboard.up('Tab').catch(() => {});
        else await A.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: false })).catch(() => {});
      }
      console.log(`      (the scoreboard hold: ${locked ? 'Tab, pointer locked' : 'synthetic input:action, no lock granted — Tab not exercised'})`);
      check(locked ? 'match end with the scoreboard held (Tab): the Debrief shows, the HUD board is gone' : 'match end with the scoreboard held (synthetic action — no pointer lock): the Debrief shows, the HUD board is gone', boardUp && (await visible(A, '.sh-post')) && after.hudHidden && after.panel === null, JSON.stringify({ boardUp, locked, ...after }));
      await shot(A, 'debrief-after-scoreboard');
      await press(A, '.sh-post__leave');
      await waitState(A, ['menu'], 30000);
    }
    await A.context().close();
  }

  // --------------------------------------------------------------- idle ---
  if (ONLY.has('idle')) {
    const B = await openPage('idle');
    const code = await playToLive(B);
    await B.evaluate(() => window.__unkneel.ctx.shell.openPanel('pause'));
    await B.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'pause', null, { timeout: waitMs(20000), polling: 100 }).catch(() => {}); // a 400 ms dwell is shorter than one starved frame (cf. :475)
    await press(B, '.sh-pause__item:nth-child(2)');
    await B.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'loadout', null, { timeout: waitMs(30000) });
    await sleep(500);
    // The second spell's pattern (below), applied to this first one too: confirm in-process that
    // the server said it, then rescue its clock back out (60 s, the warning stays said) BEFORE
    // waiting on the painted line, and judge the predicate's own first sighting. A raw 5 s wait
    // raced the kick at this wind's +16 s under --slow 3: a seconds-long software frame can
    // coalesce warning and kick into one drain (is-on set and cleared before any poll paints it,
    // run 51439040210's second-spell failure) or simply not drain within 5 s, so the read below
    // judged null while the same server/client pair passed the countdown and second spells
    // minutes later (run 51551215979). The snapshot is taken inside the wait (the banners'
    // pattern): a separate evaluate can land seconds later, past a ticking paint's 1[0-9] s.
    // Retried x3 like the countdown spell below (re-wound to 16000 each attempt): a starved
    // frame can still coalesce warn+kick despite the rescue, and one null sighting false-fails.
    let warn = null;
    for (let attempt = 0; attempt < 3 && !warn; attempt++) {
      windIdle(code, 16000);
      const firstWindAt = Date.now();
      while (Date.now() < firstWindAt + 10000 && rooms.get(code)?.match && !humanOf(code)?.idleWarned) await sleep(100);
      const firstRescueAt = Date.now();
      if (rooms.get(code)?.match) windIdle(code, RESCUE_LEFT_MS, true);
      if (!rooms.get(code)?.match) break;
      if (firstRescueAt + 55000 - Date.now() > 0) {
        try {
          const h = await B.waitForFunction(() => {
            const el = document.querySelector('.sh-idle.is-on');
            if (!el) return false;
            const r = el.getBoundingClientRect();
            // The line takes no pointer (pointer-events: none), which elementFromPoint skips: ask with it on.
            el.style.pointerEvents = 'auto';
            const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            el.style.pointerEvents = '';
            return { text: el.textContent.replace(/\s+/g, ' ').trim(), onTop: !!at && el.contains(at), panel: window.__unkneel.ctx.shell.getPanel() };
          }, null, { timeout: firstRescueAt + 55000 - Date.now(), polling: 100 });
          warn = await h.jsonValue();
        } catch { warn = null; }
      }
    }
    check('the idle warning shows over the Loadout board', !!warn && warn.onTop && warn.panel === 'loadout', JSON.stringify(warn));
    check('it says why, when and what to do', !!warn && /removed for inactivity in 1[0-9] s/i.test(warn.text) && /move to stay/i.test(warn.text), warn?.text);
    // A software capture can outlive the 16 s left: rescue the idle clock BEFORE it (the move below
    // does the same with RESCUE_LEFT_MS), or the kick lands during the capture, the room goes with its last
    // human, and the re-wind after it finds no match (CI run 51428361588: the checks printed, then
    // 14 s in the capture, then `room 25E3W: no match` here). keepWarned: the warning is still up.
    // (D5: windIdle no longer throws when the room is already gone — it returns false and the
    // checks below judge a kicked room honestly instead of aborting the leg.)
    windIdle(code, RESCUE_LEFT_MS, true);
    await shot(B, 'idle-warning-over-board');
    // The second spell below's convention, applied to the countdown itself: confirm in-process that
    // the server said it, rescue its clock back out (60 s, the warning stays said) BEFORE waiting on
    // the painted line, then judge to that budget's +55 s deadline. The old shape — one raw 12.5 s
    // wall-clock deadline shared by a "fresh 14/15 s" wait and the smaller-seconds wait, against the
    // kick at this wind's +16 s — timed out under --slow 3: page polls queue behind seconds-long
    // software frames, so the fresh wait never saw 14/15 (paints jump 15 -> 12 -> ... between polls),
    // expired at the deadline, and `first` was read at 4 s with no budget left for a smaller paint
    // (run 51459608794: "4 s, then 4 s"). The rescue owes no such race: the painted countdown runs
    // off the client's own endsAt (warn drain + the ms the server sent), floors at 1 s, and is only
    // lifted by a move or the kick — 55 s of rescued budget is ample for a frame to paint a smaller
    // second, and the ticking assertion below is unchanged. A first poll landing after the paint
    // already floored at 1 s has no smaller second to show, so that spell re-winds (bounded).
    // Scope to .sh-idle__text: the .sh-idle__said sentence ("in 15 seconds...") also contains
    // "in 15 s" and never changes, so the whole element would match stale immediately.
    const secs = (t) => Number((t || '').match(/in (\d+) s/)?.[1] || NaN);
    const readIdleText = () => B.evaluate(() => document.querySelector('.sh-idle.is-on .sh-idle__text')?.textContent.replace(/\s+/g, ' ').trim() || '');
    let first = NaN;
    let later = '';
    for (let attempt = 0; attempt < 3 && !(first > 1); attempt++) {
      const windAt = Date.now();
      windIdle(code, 16000);
      while (Date.now() < windAt + 10000 && rooms.get(code)?.match && !humanOf(code)?.idleWarned) await sleep(100);
      const rescueAt = Date.now();
      if (rooms.get(code)?.match) windIdle(code, RESCUE_LEFT_MS, true);
      if (!rooms.get(code)?.match) break;
      const deadline = rescueAt + 55000;
      // The first painted second above the 1 s floor, captured in-page at the poll that saw it (a
      // driver-side read afterwards can land past the floor and straddle the budget's end).
      if (deadline - Date.now() > 0) {
        first = await B.waitForFunction(() => {
          const m = /in (\d+) s/.exec(document.querySelector('.sh-idle.is-on .sh-idle__text')?.textContent || '');
          return m && Number(m[1]) > 1 ? Number(m[1]) : false;
        }, null, { timeout: deadline - Date.now(), polling: 100 }).then((h) => h.jsonValue(), () => NaN);
      }
      if (!(first > 1)) continue;
      // The countdown repaints a frame after its second: wait for a smaller one (a fixed dwell
      // has none to show), captured IN the same poll that saw it (D3): the old separate
      // readIdleText() round-trip could land past the floor/kick and read '' — a false
      // "countdown stopped" on a ticking warning. The poll returns the smaller second itself.
      if (deadline - Date.now() > 0) {
        const smaller = await B.waitForFunction((n) => {
          const m = /in (\d+) s/.exec(document.querySelector('.sh-idle.is-on .sh-idle__text')?.textContent || '');
          return m && Number(m[1]) < n && Number(m[1]) >= 1 ? Number(m[1]) : false;
        }, first, { timeout: deadline - Date.now(), polling: 100 }).then((h) => h.jsonValue(), () => NaN);
        if (Number.isFinite(smaller)) later = `in ${smaller} s`;
      }
      if (!later) later = await readIdleText();
    }
    check('the countdown runs', secs(later) < first && secs(later) >= 1, `${first} s, then ${secs(later)} s`);
    // Back to the match and a key: the warning goes, the server's clock with it. The harness's own
    // clicks and waits can outlast the 15 s left on a loaded machine: the server's clock is moved back
    // (the warning stays said: it is lifted only by a move), so the kick never lands mid-step.
    // keepWarned: the client warning is still up, so the server must still know it warned — clearing
    // idleWarned here suppresses the `ms: 0` lift on the move (gated on it in matchPlayers).
    const windAt = Date.now();
    const wound = windIdle(code, RESCUE_LEFT_MS, true);
    // The wind left this human RESCUE_LEFT_MS idle at this match time (the server's count is read against
    // it). No match (wound === false): the kick already landed — judge honestly below.
    const windMatch = wound ? rooms.get(code).match.time : NaN;
    // The clear wait is bounded by this wind's wall-clock budget (as the countdown deadline above;
    // the in-process server's sim time runs with it): the lift painted by +55 s, well clear of the
    // kick at +RESCUE_LEFT_MS; past it, once the move is counted the kick is a fresh IDLE_KICK_MS away. An
    // absolute deadline, not a `--slow` duration: a software frame spans seconds (this run's banners
    // landed 4.9–7.5 s after their 2 s bound), so a fixed 5 s×3 hold can end between the key's frame
    // and the cmd's frame.
    const clearDeadline = windAt + 55000;
    await B.evaluate(() => window.__unkneel.ctx.shell.closeAll());
    await sleep(300);
    // Unlocked, the keys drive nothing: the click that takes the pointer back, then a step. Chrome
    // refuses a lock asked for too soon after one was released, so the click is tried again until it holds.
    // A visible Chrome that does not have the focus (the laptop's owner at another window) gets no lock
    // at all: then the step is driven through the input layer's dev override (the same cmds, the same
    // wire), never by a hook on the server. The hold lasts until the server counts the move: a fixed
    // one can fall between software frames.
    let locked = false;
    for (let i = 0; i < 4 && !locked; i++) {
      await B.mouse.click(VIEW.width / 2, VIEW.height / 2);
      await sleep(250);
      locked = await B.evaluate(() => !!document.pointerLockElement);
      if (!locked) await sleep(450);
    }
    const from = humanOf(code)?.lastInputChangeAt;
    // Capture the server's count the moment it moves, before the release: the warning-clear wait
    // below can dwell for seconds (a software frame, or its full timeout on failure), and no input
    // lands meanwhile, so a clock read after it measures the wait, not the move.
    let idleAtMove = NaN;
    let serverCounted = false;
    const noteCounted = () => {
      const m = rooms.get(code)?.match;
      const at = m && humanOf(code)?.lastInputChangeAt;
      idleAtMove = m && at !== from ? at - windMatch + RESCUE_LEFT_MS : NaN;
      serverCounted = !!m && at !== from && idleAtMove < IDLE_KICK_MS;
    };
    // Wait on the count itself, not a wall-clock deadline (DS436): a cmd landing in the last 100 ms of
    // one (or during the release) still cleared the warning while the sample said not counted, or the
    // kick could land under the read. The key is held while the match clock is inside the idle limit,
    // so the count lands inside; noteCounted keeps an uncounted/kicked move a FAIL, not a throw.
    const captureCounted = async () => {
      while (rooms.get(code)?.match && humanOf(code)?.lastInputChangeAt === from && rooms.get(code).match.time - windMatch < IDLE_KICK_MS) await sleep(100);
      noteCounted();
    };
    if (locked) {
      await B.keyboard.down('KeyW');
      await captureCounted();
      await B.keyboard.up('KeyW');
    } else {
      await B.evaluate(() => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 1, dx: 0, dy: 0, slot: 0 })));
      await captureCounted();
      await B.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    }
    console.log(`      (the step: ${locked ? 'W with the pointer locked' : 'the input override, no lock granted'})`);
    // The lift is sent the tick the server counts the move; its paint waits on the client's frame
    // loop (interval polling, not rAF, so the detection itself adds no frame of latency). A late
    // count leaves no wind deadline to race: the kick is a fresh IDLE_KICK_MS away, so the paint gets
    // at least waitMs(8000) and a timeout is swallowed for the visibility check below (DS436).
    // Run 51850006139: the server counted the move at 61,900 ms (PASS below) yet the paint had not
    // landed after one full budget — the step's own log line to the FAIL spans 53 s on that
    // frame-starved runner (its banners landed 8–14 s after their own 2 s bound). One budget is a
    // single software frame's patience; retry the paint wait in bounded rounds (each round is one
    // fresh budget, so a starved frame that lands mid-round is covered) and only then judge. A
    // genuinely stuck warning still fails: the rounds are finite and the check below is unchanged.
    for (let round = 0; round < 4 && (await visible(B, '.sh-idle.is-on')); round++) {
      await B.waitForFunction(() => !document.querySelector('.sh-idle.is-on'), null, { timeout: Math.max(waitMs(8000), clearDeadline - Date.now()), polling: 100 }).catch(() => {});
    }
    check('moving clears the warning', !(await visible(B, '.sh-idle.is-on')));
    check('and the server counts the move', serverCounted, `${Math.round(idleAtMove)} ms idle at the move`);
    // Idle again, on the Pause this time: the warning, then the removal with its reason.
    // Open (idempotent) and CONFIRM the panel is up before winding: a fixed 400 ms dwell is
    // shorter than one starved software frame, so the wind can land while the pause is still
    // opening and the snapshot below reads panel null (run 51768732704) though the warning is
    // up and correct. Wait for the panel itself, scaled, then judge.
    await B.evaluate(() => window.__unkneel.ctx.shell.openPanel('pause'));
    await B.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'pause', null, { timeout: waitMs(20000), polling: 100 }).catch(() => {});
    // Confirm in-process that the server said it, then rescue the clock back out (60 s, the warning
    // stays said) BEFORE waiting on the painted line — the board capture's own pattern, applied to
    // the wait: the server says each spell once and the client drains the network once per frame,
    // so a frame spanning the 15 s warn window coalesces warning and kick into one drain (the
    // warn sets is-on, ROOM_LEFT clears it in the same batch, never painted: CI run 51439040210,
    // warn null and the pause capture already Home). The rescue leaves a 90 s sim budget for a
    // frame to drain and paint in; the poll below runs to its +55 s (the move step's deadline).
    // Retried x3 like the first spell (re-wound to 16000 each attempt): a starved frame can still
    // coalesce warn+kick despite the rescue, and one null sighting false-fails.
    let again = null;
    for (let attempt = 0; attempt < 3 && !again; attempt++) {
      const secondWindAt = Date.now();
      windIdle(code, 16000);
      while (Date.now() < secondWindAt + 10000 && rooms.get(code)?.match && !humanOf(code)?.idleWarned) await sleep(100);
      const rescueAt = Date.now();
      if (rooms.get(code)?.match) windIdle(code, RESCUE_LEFT_MS, true);
      if (!rooms.get(code)?.match) break;
      const warnDeadline = rescueAt + 55000;
      // Judge from this ONE snapshot (the first spell's pattern at the `warn` read above): a second
      // evaluate can straddle the rescued budget's expiry — the frame between drains ROOM_LEFT,
      // idle.clear() drops .is-on, and visible() reads false on a widget the snapshot just proved
      // up (CI run 51449128137: opacity 1, pause, "in 9 s", yet the check failed). So `again` is
      // captured in the same read that ends the wait; a null attempt retries, a non-null breaks.
      if (warnDeadline - Date.now() > 0) {
        try {
          const h = await B.waitForFunction(() => {
            const el = document.querySelector('.sh-idle.is-on');
            if (!el || !el.isConnected || el.offsetParent === null) return false;
            const cs = getComputedStyle(el);
            if (cs.visibility === 'hidden' || !(Number(cs.opacity) > 0.5)) return false;
            return { connected: el.isConnected, opacity: Number(cs.opacity), visibility: cs.visibility, panel: window.__unkneel.ctx.shell.getPanel(), text: el.textContent.replace(/\s+/g, ' ').trim() };
          }, null, { timeout: warnDeadline - Date.now(), polling: 100 });
          again = await h.jsonValue();
        } catch { again = null; }
      }
    }
    check('the warning fires again for a second idle spell (over the Pause)', !!again && again.connected && again.opacity > 0.5 && again.visibility !== 'hidden' && again.panel === 'pause' && /removed for inactivity in \d+ s/i.test(again.text) && /move to stay/i.test(again.text), JSON.stringify(again));
    // Rescue again before the capture (a capture can outlive the budget left), then a fresh spell
    // for the removal. Guarded: on the failure path above the kick may already have landed.
    if (rooms.get(code)?.match) windIdle(code, RESCUE_LEFT_MS, true);
    await shot(B, 'idle-warning-over-pause');
    if (rooms.get(code)?.match) windIdle(code, 16000);
    await waitState(B, ['menu'], 30000);
    // Read the reason at once: its toast lives 4 s from the drain that showed Home, and a dwell or
    // capture between that drain and this read spends it (run 51439040210: words empty at +4 s).
    const words = await toasts(B);
    check('the removal lands on Home and says why', (await state(B)) === 'menu' && words.some((t) => /removed for inactivity/i.test(t)), words.join(' | '));
    await sleep(600);
    check('the warning is gone with the match', !(await visible(B, '.sh-idle.is-on')));
    await shot(B, 'idle-removed');
    await B.context().close();
  }

  // -------------------------------------------------------------- menus ---
  if (ONLY.has('menus')) {
    const D = await openPage('menus');
    await press(D, '[data-id="challenges"]');
    await D.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'challenges', null, { timeout: waitMs(30000) });
    await sleep(700);
    const chl = await D.evaluate(() => {
      // The daily-set row ("All three", panelChallenges setRow) is also a .sh-chl__row but by design
      // has no bar and reads "N to go" (CONTRACT 9.12): it is not a challenge row, so count it apart.
      const all = [...document.querySelectorAll('.sh-chl__row')];
      const rows = all.filter((r) => !r.classList.contains('sh-chl__set'));
      const sets = all.filter((r) => r.classList.contains('sh-chl__set'));
      return { rows: rows.length, setRows: sets.length, marks: document.querySelectorAll('.sh-chl__mark').length, bars: rows.filter((r) => r.querySelector('.sh-chl__bar')?.getBoundingClientRect().height >= 2).length, counts: rows.map((r) => r.querySelector('.sh-chl__count').textContent), setCounts: sets.map((r) => r.querySelector('.sh-chl__count').textContent) };
    });
    check('Challenges: progress ("N / M" and a bar), no checkbox', chl.rows > 0 && chl.setRows <= 1 && chl.marks === 0 && chl.bars === chl.rows && chl.counts.every((c) => /\d+ \/ \d+|Done/.test(c)) && chl.setCounts.every((c) => /\d+ to go|Done/.test(c)), JSON.stringify(chl));
    await shot(D, 'challenges');
    await D.keyboard.press('Escape');
    await D.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === null, null, { timeout: waitMs(30000) });
    await sleep(300);
    await press(D, '[data-id="profile"]');
    await D.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'profile', null, { timeout: waitMs(30000) });
    await sleep(700);
    await press(D, '.sh-prof__rename');
    await D.waitForFunction(() => document.activeElement?.classList.contains('sh-prof__namefield'), null, { timeout: waitMs(30000) });
    await D.keyboard.press('Control+A');
    await D.keyboard.type('WWWWWWWWWWWWWWWW');
    await D.keyboard.press('Enter');
    await sleep(300);
    const prof = await D.evaluate(() => {
      const title = document.querySelector('.sh-prof__callsign');
      const note = document.querySelector('.sh-prof__namenote');
      const tick = (el) => Number(getComputedStyle(el, '::before').opacity);
      return {
        name: title.textContent, whole: title.scrollWidth <= title.clientWidth + 1, note: note.hidden ? '' : note.textContent,
        careerTick: tick(document.querySelector('.sh-prof__item[data-page="career"]')), renameTick: tick(document.querySelector('.sh-prof__rename')),
        foot: getComputedStyle(document.querySelector('.sh-modal--profile .sh-v3__foot > b')).textTransform,
      };
    });
    await shot(D, 'profile-callsign-saved');
    check('Profile: "Callsign saved" after Enter', prof.note === 'Callsign saved', JSON.stringify(prof));
    check('Profile: a 16-letter callsign of wide capitals is whole at 100 %', prof.whole, prof.name);
    check('Profile: the CAREER tab keeps its marker; CHANGE CALLSIGN takes none', prof.careerTick === 1 && prof.renameTick === 0, JSON.stringify(prof));
    check('Profile: its foot reads [ESC] BACK (capitals, as Settings)', prof.foot === 'uppercase', prof.foot);
    // The note's timer (SAVED_MS=2400, panelProfile.js) is delivered on the page's main thread,
    // so a starved software frame can hold it past a raw sleep(2600); wait for the hidden state
    // itself (scaled), then judge by the same read. Shown-ness was judged above ('Callsign saved').
    await D.waitForFunction(() => document.querySelector('.sh-prof__namenote')?.hidden === true, null, { timeout: waitMs(10000), polling: 100 }).catch(() => {});
    check('Profile: the note goes by itself', await D.evaluate(() => document.querySelector('.sh-prof__namenote').hidden));
    await D.context().close();
  }

  // -------------------------------------------------------------- phone ---
  // A phone held upright (390 x 844): the loadout tabs' names ellipsize inside their tabs.
  if (ONLY.has('phone')) {
    const P = await openPage('phone', { width: 390, height: 844 });
    await press(P, '[data-id="loadout"]');
    await P.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'loadout', null, { timeout: waitMs(30000) });
    await sleep(700);
    // The primaries are a strip that scrolls sideways here: the click scrolls the Longbow into view first.
    await P.locator('.sh-card[data-id="longbow"]').click();
    await sleep(500);
    await P.evaluate(() => document.querySelector('.sh-arsenal__board')?.scrollTo?.(0, 0));
    await sleep(200);
    const tabs = await P.evaluate(() => {
      const list = [...document.querySelectorAll('.sh-arsenal__tabs .sh-tab')];
      const name = list[0].querySelector('.sh-tab__name');
      const cs = getComputedStyle(name);
      const boxes = list.map((t) => t.getBoundingClientRect());
      return {
        text: name.textContent, clipped: name.scrollWidth > name.clientWidth, ellipsis: cs.textOverflow, overflow: cs.overflowX,
        inside: name.getBoundingClientRect().right <= boxes[0].right + 0.5, apart: boxes.every((b, i) => i === 0 || b.left >= boxes[i - 1].right - 0.5),
        onScreen: boxes.every((b) => b.left >= 0 && b.right <= innerWidth + 0.5), pageScroll: document.documentElement.scrollWidth <= innerWidth,
      };
    });
    check('phone 390: tab 1\'s name ellipsizes inside its tab; the tabs stay apart and on the screen', /longbow/i.test(tabs.text) && tabs.ellipsis === 'ellipsis' && tabs.overflow === 'hidden' && tabs.inside && tabs.apart && tabs.onScreen && tabs.pageScroll, JSON.stringify(tabs));
    await shot(P, 'tabs-phone-390');
    await P.context().close();
  }

  // -------------------------------------------------------------- looks ---
  if (ONLY.has('looks')) {
    const E = await openPage('looks');
    await E.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(30000) });
    await press(E, '[data-id="play"]');
    await waitState(E, ['preround', 'live']);
    if ((await state(E)) === 'preround') {
      await sleep(1200);
      const pre = await E.evaluate(() => document.querySelector('.hud-pre__hint')?.textContent || '');
      check('pre-round: the hint is [L] LOADOUT', pre === 'LLoadout', pre);
      await shot(E, 'looks-preround');
    }
    await waitState(E, ['live'], 60000);
    await sleep(1500);
    await shot(E, 'looks-click-to-play-labels');
    await E.mouse.click(VIEW.width / 2, VIEW.height / 2);
    await sleep(600);
    await E.keyboard.press('Enter');
    await sleep(500);
    await shot(E, 'looks-chat');
    await E.keyboard.press('Escape');
    await sleep(400);
    await E.mouse.click(VIEW.width / 2, VIEW.height / 2);
    await sleep(500);
    const code = await roomOf(E);
    const match = rooms.get(code).match;
    const me = [...match.players.values()].find((p) => !p.room.isBot);
    const bot = [...match.players.values()].find((p) => p.room.isBot && p.hasEntity);
    // Wait for the card ITSELF (D8): the previous fixed 1500 ms dwell plus a read of the always-
    // present .hud-death__loadout passed even if the card never rendered, because the key's '['
    // ::before and 0 border are unconditional CSS. Judge the ON card with the prompt branch up
    // (pointer locked here): on + prompt + key L + Loadout label, then the cap details.
    // The card lives only for the respawn countdown (RESPAWN_DELAY 4 s, server time): one starved
    // software frame can span that whole window — the damage lands, the frame that would paint
    // the card also processes the respawn, and no poll ever sees it ON (runs 51791350596,
    // 51862889983: prompt null though the damage landed). Two defences, neither of which can
    // pass a card that never rendered: (1) a MutationObserver recorder (the DS435 banner
    // pattern below) stamps the first ON sighting with the prompt branch up — a microtask after
    // the DOM mutation, so it lands inside the very frame that turns the card on; (2) if that
    // frame jumped clean past the respawn, the kill is simply done again (bounded, 3 deaths),
    // each judged by the same real render.
    await E.evaluate(() => {
      window.__deathSeen = null;
      window.__deathFirstOn = null;
      const root = document.querySelector('.hud-death');
      if (!root) return;
      const snap = () => {
        if (!root.classList.contains('is-on')) return;
        const btn = root.querySelector('.hud-death__loadout');
        const key = btn?.querySelector('.hud-key');
        const s = { on: true, prompt: !!btn?.classList.contains('is-prompt'), text: btn?.textContent ?? '', key: key?.textContent ?? '', before: key ? getComputedStyle(key, '::before').content : '', border: key ? getComputedStyle(key).borderTopWidth : '' };
        window.__deathFirstOn ??= s;
        if (s.prompt || !window.__deathSeen) window.__deathSeen = s; // latch the prompt branch once seen
      };
      new MutationObserver(snap).observe(root, { subtree: true, attributes: true, childList: true, characterData: true });
      snap();
    });
    const prompt = await (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) {
          await E.mouse.click(VIEW.width / 2, VIEW.height / 2).catch(() => {}); // re-lock for the prompt branch
          await sleep(500);
          await E.evaluate(() => { window.__deathSeen = null; window.__deathFirstOn = null; }).catch(() => {});
        }
        for (const until = Date.now() + waitMs(30000); !me.state.alive && Date.now() < until;) await sleep(200);
        me.state.spawnProt = 0;
        applyDamage(match, me, bot.id, 500, 'kr7', ZONE.TORSO, me.state.x, me.state.y + 1.2, me.state.z, bot.state.x, bot.state.y + 1.6, bot.state.z);
        const hit = await E.waitForFunction(() => {
          if (window.__deathSeen?.prompt) return window.__deathSeen;
          const card = document.querySelector('.hud-death.is-on .hud-death__loadout');
          if (!card?.classList.contains('is-prompt')) return false;
          const key = card.querySelector('.hud-key');
          return { on: true, prompt: true, text: card.textContent, key: key?.textContent ?? '', before: key ? getComputedStyle(key, '::before').content : '', border: key ? getComputedStyle(key).borderTopWidth : '' };
        }, null, { timeout: waitMs(20000), polling: 100 })
          .then((h) => h.jsonValue(), () => null);
        if (hit) return hit;
        // Scoreboard still held by the click above? Release before the next death (the board hides the card).
        await E.keyboard.up('Tab').catch(() => {});
        await sleep(200);
      }
      return null;
    })();
    if (!prompt) console.log(`INFO death card: first ON sighting across 3 deaths was ${JSON.stringify(await E.evaluate(() => window.__deathFirstOn).catch(() => null))} (null = the card never turned on in any frame)`);
    check('death card: the key prompt is [L] LOADOUT, no boxed cap', !!prompt && prompt.on === true && prompt.prompt === true && prompt.key === 'L' && /Loadout/.test(prompt.text) && prompt.before === '"["' && prompt.border === '0px', JSON.stringify(prompt));
    // Evidence clip of the ON card itself, taken immediately (the full-frame shot below can land
    // after respawn in the recorder path and show a live screen). onCardCaptured says whether the
    // clip honestly shows the card; judge only true stills at review.
    let onCardCaptured = false;
    if (prompt && SHOTS) {
      try {
        const el = E.locator('.hud-death.is-on').first();
        if (await el.count()) {
          await el.screenshot({ path: resolve(SHOTS, 'looks-death-card-clip.png'), timeout: SHOT_TIMEOUT });
          onCardCaptured = true;
        }
      } catch { onCardCaptured = false; }
    }
    console.log(`INFO death card: onCardCaptured=${onCardCaptured}`);
    await shot(E, 'looks-death-prompt');
    await E.context().close();
  }

  // ------------------------------------------------------------ banners ---
  if (ONLY.has('banners')) {
    const C = await openPage('banners');
    await playToLive(C);
    // Take the pointer (a real click on the canvas) so the click-to-play scrim is not over the scene.
    await C.mouse.click(VIEW.width / 2, VIEW.height / 2);
    await sleep(2800); // pointer/settle dwell: raw
    const box = () => C.evaluate(() => {
      const el = document.querySelector('.hud-status');
      const r = el.getBoundingClientRect();
      const title = el.querySelector('.hud-status__title');
      return { on: el.classList.contains('is-on'), top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height, text: title.textContent, font: parseFloat(getComputedStyle(title).fontSize) };
    });
    const emit = (name, p) => C.evaluate(([n, x]) => window.__unkneel.ctx.events.emit(n, x), [name, p]);
    // A banner sighting recorder (DS435): a MutationObserver stamps the first instant each
    // banner text is seen ON with its box — the in-page proof a poll cannot give when the whole
    // show+expiry lands inside one starved frame (run 51618213212 lead-lost: text/box present,
    // on=false at every poll, off 37022 ms after asked; the same words read on:true minutes
    // later in "three at once"). Installed once here; the per-case wait below still gates live.
    await C.evaluate(() => {
      window.__bannerSeen = {};
      const snap = () => {
        const el = document.querySelector('.hud-status');
        const t = el?.querySelector('.hud-status__title');
        if (!el || !t || !el.classList.contains('is-on')) return;
        const text = t.textContent;
        (window.__bannerSeq ||= []).push({ text, at: performance.now() });
        if (window.__bannerSeen[text]) return;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (!(r.width > 0 && r.height > 0 && r.top > 0 && cs.visibility === 'visible' && cs.display !== 'none')) return;
        window.__bannerSeen[text] = { on: true, top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height, text, visibility: cs.visibility, display: cs.display, font: parseFloat(getComputedStyle(t).fontSize) };
      };
      new MutationObserver(snap).observe(document.querySelector('.hud-status'), { attributes: true, subtree: true, characterData: true, childList: true });
      snap();
    });
    const cases = [
      ['banner-lead-lost', 'match:announce', { code: ANNOUNCE.LEAD_TAKEN, team: TEAM.BRAVO, id: 0, relation: 'hostile' }, 'Enemy team has taken the lead'],
      ['banner-tied', 'match:announce', { code: ANNOUNCE.TIED, team: 0, id: 0, relation: 'neutral' }, 'Scores tied'],
      ['banner-sweep', 'match:sweep', { playerId: 99, team: TEAM.BRAVO, until: 0, friendly: false }, 'Enemy recon sweep'],
    ];
    const said = {};
    for (const [name, ev, payload, title] of cases) {
      // Drain first: a line showing when this one is asked for queues it behind the screen (status.js
      // announce), and the queued next line lights the moment this one expires — the sample then reads
      // another line's title and the gone-wait lands on the next line coming on. The line is off only
      // when the queue is empty (expiry shows the next waiting line in the same update). Interval
      // polling, not rAF, to a deadline (the idle section's pattern).
      await C.waitForFunction(() => !document.querySelector('.hud-status')?.classList.contains('is-on'), null, { timeout: waitMs(8000), polling: 100 }).catch(() => {});
      const askedAt = Date.now();
      await emit(ev, payload);
      // Poll the asserted condition itself (on, with this case's words up) and capture the box in the
      // same in-page task that sees it: a fixed dwell + a separate read races the 2 s frame-time
      // lifetime under multi-second software frames (CI 50506031738: asked-to-print 14.4 s, the sample
      // landed after the expiry frame had turned it off — text and box stay, `is-on` does not).
      let b;
      try {
        const h = await C.waitForFunction((want) => {
          const el = document.querySelector('.hud-status');
          if (!el || !el.classList.contains('is-on')) return false;
          const t = el.querySelector('.hud-status__title');
          if (!t || t.textContent !== want) return false;
          const r = el.getBoundingClientRect();
          return { on: true, top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height, text: t.textContent, font: parseFloat(getComputedStyle(t).fontSize) };
        }, title, { timeout: waitMs(8000), polling: 100 });
        b = await h.jsonValue();
      } catch {
        // Never seen on by the poll: the recorder may have stamped the show+expiry the poll
        // missed inside one frame (the box as it stands has the text but on:false by then). A
        // fallback reading another line's box is not this line being on (DS436).
        b = (await C.evaluate((want) => window.__bannerSeen?.[want] || null, title).catch(() => null)) || await box();
        if (b.text !== title) b = { ...b, on: false };
      }
      said[name] = b.text;
      await sleep(250); // settle before the still: raw
      await shot(C, name);
      // Clear of the crosshair: the line ends well above the screen's upper third; compact: narrow and short.
      check(`${name}: compact and high (${b.text})`, b.on && b.bottom <= VIEW.height / 3 - 40 && b.w <= VIEW.width * 0.36 && b.h <= 44, JSON.stringify(b));
      // Its 2 s lifetime is applied on a frame, and a software frame can outlast it: the check is that it
      // goes by itself, the measured stay is reported (a bound would gate on frame rate, ci.yml's rule).
      // Captured atomically like the sample above: reading the box after the wait resolves lets a
      // queued line (or a fresh real announce) light `is-on` in the gap and fail a true expiry.
      let gone;
      try {
        const h = await C.waitForFunction(() => {
          const el = document.querySelector('.hud-status');
          return el && !el.classList.contains('is-on') ? { on: false } : false;
        }, null, { timeout: waitMs(8000), polling: 100 });
        gone = await h.jsonValue();
      } catch {
        // First wait timed out (D11): give the frame one fresh scaled window before judging —
        // a single box() read races the expiry frame either way (still on -> false FAIL;
        // already off -> vacuous pass). A line that then goes is judged on that capture.
        const h2 = await C.waitForFunction(() => {
          const el = document.querySelector('.hud-status');
          return el && !el.classList.contains('is-on') ? { on: false } : false;
        }, null, { timeout: waitMs(8000), polling: 100 }).catch(() => null);
        gone = h2 ? await h2.jsonValue().catch(() => ({ on: true })) : await box();
      }
      console.log(`INFO ${name}: off ${Date.now() - askedAt} ms after the line was asked for (2 s bound, a slow frame lands it late)`);
      check(`${name}: gone by itself`, !gone.on);
    }
    check('the tie reads SCORES TIED', /^scores tied$/i.test(said['banner-tied']), said['banner-tied']);
    // Three at once: one line at a time, the rest after it. The old driver-side loop sampled
    // box() 30x200 ms raw — under slow frames it ended before the 2nd/3rd line ever showed, and
    // a frame gap over STALE_MS drops queued lines entirely (a real product rule, so a dropped
    // line is NOT a pass). Record the sequence in-page instead (D9): the observer stamps every
    // on-sighting with its time; the judge waits (scaled) for >=2 distinct titles after the
    // emits, and a dropped queue still fails honestly (fewer than 2 sightings in the window).
    await C.evaluate(() => { window.__bannerSeq = []; });
    await emit('match:announce', { code: ANNOUNCE.LEAD_TAKEN, team: TEAM.BRAVO, id: 0, relation: 'hostile' });
    await emit('match:sweep', { playerId: 99, team: TEAM.BRAVO, until: 0, friendly: false });
    await emit('match:announce', { code: ANNOUNCE.ONE_MINUTE, team: 0, id: 0, relation: 'neutral' });
    const seen = await C.waitForFunction(() => {
      const seq = window.__bannerSeq || [];
      const distinct = [...new Set(seq.map((s) => s.text))];
      return distinct.length >= 2 ? distinct : false;
    }, null, { timeout: waitMs(20000), polling: 100 })
      .then((h) => h.jsonValue(), async () => (await C.evaluate(() => [...new Set((window.__bannerSeq || []).map((s) => s.text))]).catch(() => [])));
    check('three at once: shown one after another', seen.length >= 2, seen.join(' > '));
    await shot(C, 'hud-nametags-1366');
    await C.context().close();
  }
} catch (err) {
  check('the run finished', false, err && err.stack ? err.stack.split('\n').slice(0, 3).join(' / ') : String(err));
} finally {
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  await server.close();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // the database may still be closing
  }
}
const failed = results.filter((r) => !r).length;
const shotNote = shotErrors.length ? `, ${shotErrors.length} screenshot(s) failed (${shotErrors.slice(0, 3).join(' | ').slice(0, 300)})` : '';
console.log(failed ? `${failed} FAILED of ${results.length}${shotNote}` : `all ${results.length} passed${shotNote}`);
process.exit(failed ? 1 : 0);
