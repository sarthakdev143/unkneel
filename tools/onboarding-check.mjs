// Real-browser check of a brand-new player's first session (CONTRACT 6.1 guided match, 6.7 skill
// rating, 9.12 first session, 9.13 Guide), on its own server in this process with a fresh DATA_DIR
// (never port 3000: the live game; never 3100: the owner's preview). Headless by default; a window
// with --headed.
//   npx vite build && node tools/onboarding-check.mjs [--port 3157] [--headed] [--chrome <exe>] [--shots <dir>] [--slow 3]
// Home (PLAY's one pulse) -> PLAY -> the guided match (the server's room: guided, recruit bots only)
// -> its MAX_PER_MATCH prompts, in whatever order the sequencer shows them (the frame rate decides: a
// slow runner showed sprint before fire, and crouch inside the spend window), each screenshotted and
// then done with the real keys and mouse (the input layer's dev override when Chrome grants no pointer
// lock: a window without the focus, and to turn the view on look) -> the actions the cap held back
// (sidearm, frag, scoreboard: done for real, read off the guide's done set) -> Pause with SKIP TIPS
// -> a death: the death card's loadout line alone, no prompt over it (dealt by this script through the
// server object it owns, nothing a client can reach) -> the match ended (also from here)
// -> the Debrief's line (by the kills) -> Home's Training line -> a second PLAY that is not guided but
// is still in the guide window (GUIDE_MATCHES 3): crouch, the first prompt still owed, shows there.
// Exits 1 on any failure.
import { bootToolServer } from './lib/bootServer.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { killPlayer } from '../server/scoring.js';
import { PHASE, BUTTON, RESPAWN_HOLD_MAX } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { endMatchNow } from './lib/endMatch.mjs';
import { readyLine, roughMatch, landedHits } from '../client/src/ui/onboarding.js';
import { MAX_PER_MATCH, MAX_SHOW } from '../client/src/ui/hud/guideSteps.js';
import { flag } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';

const PORT = Number(flag(process.argv, 'port', 3157));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const HEADLESS = !process.argv.includes('--headed');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = flag(process.argv, 'shots', '.shots/onboarding');
const executablePath = flag(process.argv, 'chrome', chromePath());
const VIEW = { width: 1366, height: 768 };
/** A slow machine (software WebGL on a runner): the frame-quantized waits, times this. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
// Software WebGL (a GPU-less CI runner draws through SwiftShader): frames cost seconds, so the waits the
// Guide's frame counters quantize scale there only (GPU unchanged). At --slow 3 (ci.yml): prompt 180 s,
// gone 24 s, look 18 s, a hold 60 s. The controls card holds prompts off for CONTROLS_LIVE_MS (5 s; the
// guide's `card` check), wall clock since 8b021b37 — not 50 frames / ~100 s at 0.5 FPS. The 180 s prompt
// wait also exceeds the 120 s idle kick, so every passive wait (waitPrompt, waitGone, guideDid, the
// respawn/card waits, the cap and prompt-rest loops) calls keepAlive: it pulses SPRINT (inert: no prompt
// depends on it) to hold the kick off, and returns at once while a step holds its own input (whileHeld,
// the actionHold gate) so it never overwrites the step's override or adds a key to its held keys. The
// prompts abort early when the match is left or the guide resets, so the full budget only goes to a
// stuck one.
/** A page wait's budget: a software runner is SLOW times slower than a GPU, and only its waits grow. */
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const PROMPT_MS = SOFTWARE ? Math.min(60000 * SLOW, 180000) : 30000;
const GONE_MS = SOFTWARE ? 8000 * SLOW : 8000;
const LOOK_MS = SOFTWARE ? 6000 * SLOW : 6000;
const HOLD_MS = SOFTWARE ? 20000 * SLOW : 8000;
// Step 6's sprint attempts: one budget for the whole alive/state-aware walk. The walk probes up to 8
// headings x 24 frames (192, sprintToRecord) and the Guide needs 11 consecutive qualifying frames
// (guide.js, dt clamped 0.1 s): at ~1 fps SwiftShader run 51618213212's 120 s expired at offsets[6]
// (135 deg), best streak 9 of 11 (steering already worked), so the budget covers both.
const SPRINT_MS = HOLD_MS * 6;
// Step 5's spend (hold FIRE to the Guide's 60 % line, hold there until its prompt is up; see
// spendForReload): a software renderer spends a frame or two per second of wall time, and the
// prompt slot and a death or two can sit between the line and the prompt, so the cap is generous.
const SPEND_MS = SOFTWARE ? 30000 * SLOW : 15000;
// The Reload prompt follows a spent magazine within SPACING + its own 0.5 s wait: well under the
// server's 120 s idle kick (server/matchFlow IDLE_KICK_MS), so a miss fails before a kick.
const RELOAD_PROMPT_MS = Math.min(PROMPT_MS, 60000);
// A dead body is back on its feet after RESPAWN_DELAY (4 s; a loadout board holds it to 10 s): one that
// is still down this long, with the keep-alive running, is a break worth naming now, not after 120 s.
const DEAD_MS = 20000;
// A prompt rests after MAX_SHOW seconds on screen (guideSteps, wall clock, frame-quantized): the bound
// for waiting out a prompt the match's cap still owes, or one still up at the respawn.
const REST_MS = MAX_SHOW * 1000 + GONE_MS;
// ms between keep-alive pulses: far under the 120 s idle kick. Each pulse holds its input (SPRINT,
// or ShiftLeft for a locked real window) until the page has rendered and sampled a frame since the
// hold began (debug.frame.frame advances; bounded, then cleared anyway), so a frame slower than the
// old fixed sleep still sees it, and the next frame sees it released: its own buttons change.
const KEEPALIVE_MS = 4000;
// How long a pulse waits for that rendered frame: a software frame can take seconds (scaled with
// --slow); on timeout the pulse is cleared anyway rather than hanging the wait loop, so a wedged
// page gets no pulse that cycle and the kick proceeds.
const PULSE_FRAME_MS = SOFTWARE ? 10000 * SLOW : 3000;
// A software WebGL runner can spend seconds on one frame under load; a picture is not a game assertion.
// Scaled with --slow like the frame-quantized waits (720 s at --slow 3); GPU unchanged.
const SHOT_TIMEOUT = SOFTWARE ? 240000 * SLOW : 30000;

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(SHOTS, { recursive: true });

const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-onboarding-'));
const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
const server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist'), accounts: accounts });
const rooms = server.rooms;
const browser = await chromium.launch({
  executablePath,
  headless: HEADLESS,
  // A visible window behind another (the laptop's owner at work) must still draw every frame: the Guide's
  // timings run on frames.
  args: [
    ...(HEADLESS ? ['--headless=new'] : []), ...glArgs(), '--mute-audio', `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});
const errors = [];
const shotErrors = [];
let shotN = 0;

try {
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name) => {
    shotN++;
    try {
      await page.screenshot({ path: resolve(SHOTS, `${String(shotN).padStart(2, '0')}-${name}.png`), timeout: SHOT_TIMEOUT });
    } catch (e) {
      shotErrors.push(`${name}: ${e.message}`);
      console.log(`      (screenshot ${name} failed: ${e.message})`);
    }
  };
  const state = () => page.evaluate(() => window.__unkneel.ctx.app.getState());
  const waitState = (list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__unkneel.ctx.app.getState()), list, { timeout: SOFTWARE ? timeout * SLOW : timeout, polling: 100 });
  /** The Guide now: is-on is the line up, is-done its done beat (guide.js hide() clears both when the
   * beat ends), and the done set outlives the class. */
  const guideNow = () => page.evaluate(() => {
    const el = document.querySelector('.hud-guide');
    const d = window.__unkneel?.exec?.('hud.guide') || null;
    const game = window.__unkneel?.ctx?.game;
    const v = game?.getLocalView?.() || null;
    const s = game?.getLocalState?.() || null;
    // The words as read: each key cap and word apart ("[R] RELOAD" on screen reads "R Reload").
    const text = el && el.classList.contains('is-on')
      ? [...el.querySelectorAll('.hud-key, .hud-guide__text')].map((n) => n.textContent.trim()).join(' ')
      : '';
    return {
      on: !!el && el.classList.contains('is-on'), done: !!el && el.classList.contains('is-done'), text,
      doneSet: d?.done || [], liveFor: d?.liveFor || 0, app: window.__unkneel.ctx.app.getState(),
      guideLog: window.__unkneelGuideLog ? [...window.__unkneelGuideLog] : null,
      // Why a prompt's `when` can be false (guideSteps `fighting`): no view, dead, or the card up.
      phase: game?.getPhase?.() ?? -1,
      view: { active: !!v?.active, alive: !!v?.alive, downed: !!s?.downed },
      card: !!document.querySelector('.hud-intro.is-on'),
    };
  });
  /** What the guide is saying instead, for a prompt that did not show: the FAIL names it. */
  const notYet = (g) => {
    const bits = [];
    if (!g.view.active) bits.push('no local player');
    else if (!g.view.alive) bits.push(g.view.downed ? 'downed' : 'dead');
    if (g.card) bits.push('the controls card is up');
    if (g.phase !== 2) bits.push(`phase ${g.phase}, not live`);
    if (g.on) bits.push(`showing "${g.text}"${g.done ? ' (done beat)' : ''}`);
    if (g.doneSet.length) bits.push(`done: ${g.doneSet.join(',')}`);
    return bits.join('; ') || 'alive and live, card down, no prompt up';
  };
  /** Every prompt *episode* shown this match, so the cap check counts prompt showings, not only
   * the ones a step got to. Counted as showings (a new episode whenever the text up changes, and
   * again when the same text comes back after nothing was up), matching the guide's own count:
   * guideSteps increments it at every show beginning, and a prompt hidden undone (a death took
   * `when` away) may begin again later and count again, while a rested or done one never returns.
   * Unique-text counting under-read that (50006031738: five texts seen, the guide's cap already
   * spent on a re-show, so no sixth text ever came). The episodes are recorded in the page by a
   * MutationObserver on the guide line (installed before PLAY below), so a show beginning that
   * lives and dies between two driver polls — inside a screenshot, a blocked evaluate, one slow
   * frame — still counts, as the guide counts it; `shown` syncs from that log on every poll, and
   * the poll-transition count remains only as the fallback when the log is absent. Cleared when a
   * new match starts (the guide's cap and rests reset there too). */
  const shown = [];
  let shownText = '';
  const noteShown = (g) => {
    const up = g?.on && !g.done && g.text ? g.text : '';
    if (Array.isArray(g?.guideLog)) {
      shown.length = 0;
      shown.push(...g.guideLog);
    } else if (up && up !== shownText) shown.push(up);
    shownText = up;
  };
  let keptAt = 0;
  /** How many steps are holding real keys/mouse or the input override right now (whileHeld). */
  let actionHold = 0;
  /** Runs an action's own input hold: keepAlive stays silent while it is held (a pulse would press
   * Shift over held keys or overwrite the override the action is driving). */
  const whileHeld = async (fn) => {
    actionHold++;
    try {
      return await fn();
    } finally {
      actionHold--;
    }
  };
  /** Waits (bounded, never throws) for a rendered frame after frame counter `base`: debug.frame.frame
   * increments in beginFrame and input.update samples the devices later in the same runFrame. */
  const waitFrameAfter = (base, timeout = PULSE_FRAME_MS) =>
    page.waitForFunction((n) => (window.__unkneel?.ctx?.debug?.frame?.frame ?? 0) > n, base, { timeout, polling: 100 }).catch(() => {});
  const frameNow = () => page.evaluate(() => window.__unkneel?.ctx?.debug?.frame?.frame ?? null).catch(() => null);
  /**
   * Holds the server's idle clock off during a wait (matchFlow IDLE_KICK_MS 120 s; a guided wait is
   * that long with --slow 3, and an idle player in a live match is also what bots kill). The server
   * counts a cmd as meaningful on a buttons change or a turn of IDLE_MOVE_RAD (matchPlayers
   * stepHuman), so a pulse of SPRINT alone: a buttons change while standing still, inert in the sim
   * (it only scales a run, and the Guide reads sprint off the state while moving, needing a second of
   * it), and nothing any prompt waits on or completes (no look, fire, ads, reload, switch, crouch,
   * lean, frag or scoreboard). Only called from wait loops, never while an action's own input is
   * held: actionHold is checked first, so a held key, button or override is never clobbered.
   */
  const keepAlive = async () => {
    if (actionHold > 0) return;
    if (Date.now() - keptAt < KEEPALIVE_MS) return;
    keptAt = Date.now();
    // A real window with the pointer lock takes a real key; anything else drives the buttons the way
    // the steps' own fallback does. Both hold until a rendered frame has sampled them, so an 80 ms
    // pulse cannot fall between slow (software, sub-1 FPS) frames.
    const real = await page.evaluate(() => !!document.pointerLockElement).catch(() => false);
    if (real) {
      await page.keyboard.down('ShiftLeft').catch(() => {});
      try {
        const base = await page.evaluate(() => window.__unkneel?.ctx?.debug?.frame?.frame ?? null).catch(() => null);
        if (base !== null) await waitFrameAfter(base);
      } finally {
        await page.keyboard.up('ShiftLeft').catch(() => {});
      }
    } else {
      // The override and its baseline frame counter are set in one page task so no frame can slip
      // between them; the wait then guarantees at least one whole rendered frame sampled the hold.
      const base = await page.evaluate((b) => {
        const ctx = window.__unkneel.ctx;
        ctx.input.setOverride(() => ({ buttons: b, dx: 0, dy: 0, slot: -1 }));
        return ctx.debug?.frame?.frame ?? null;
      }, BUTTON.SPRINT).catch(() => null);
      try {
        if (base !== null) await waitFrameAfter(base);
      } finally {
        await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null)).catch(() => {});
      }
    }
  };
  // The prompt matching `re`, once it is current. Aborts early when the match is gone (sent Home, or
  // kicked: the idle kick is 120 s and --slow does not scale it, keepAlive is what holds it off) or the
  // guide reset to a new match, so the remaining steps fail fast with the reason instead of each burning
  // the whole timeout.
  const waitPrompt = async (re, timeout = PROMPT_MS) => {
    const end = Date.now() + timeout;
    let sawLive = false;
    let deadSince = 0;
    let g = null;
    while (Date.now() < end) {
      g = await guideNow();
      noteShown(g);
      if (g.app !== 'live' && g.app !== 'preround') return { text: '', why: `left the match (app: ${g.app})` };
      if (sawLive && g.liveFor === 0) return { text: '', why: `the guide reset (a new match; app: ${g.app})` };
      if (g.liveFor > 0) sawLive = true;
      if (g.on && !g.done && re.test(g.text)) return { text: g.text, why: '' };
      // A death restarts the wait (guideSteps deletes a step's `since` while its `when` is false), so
      // one death only slows it. A body still down past the respawn delay (4 s; a loadout board holds
      // it to 10 s) is a real break: say which condition is unmet now, not after the whole timeout.
      if (g.view.active && !g.view.alive) {
        deadSince ||= Date.now();
        if (Date.now() - deadSince > DEAD_MS) {
          return { text: '', why: `stayed dead ${Math.round((Date.now() - deadSince) / 1000)} s with no respawn (${notYet(g)})` };
        }
      } else deadSince = 0;
      await keepAlive();
      await sleep(100);
    }
    return { text: '', why: `timed out after ${Math.round(timeout / 1000)} s (${g ? notYet(g) : 'no frame read'})` };
  };
  // The prompt goes once its action is recorded (the 0.6 s done beat, then hidden; the done set outlives
  // both). A different prompt taking its place (this one rested un-done) is a failure, named with the text
  // on screen now: a text change alone is never success.
  const waitGone = async (text, action, timeout = GONE_MS) => {
    const end = Date.now() + timeout;
    let g = null;
    while (Date.now() < end) {
      g = await guideNow();
      noteShown(g);
      if (g.doneSet.includes(action)) return { ok: true, why: '' };
      if (g.on && g.done && g.text === text) return { ok: true, why: '' };
      if (g.on && g.text !== text) {
        return { ok: false, why: `it went un-done; showing "${g.text}" (done: ${g.doneSet.join(',') || 'none'})` };
      }
      await keepAlive();
      await sleep(50);
    }
    const saw = g ? (g.on ? `showing "${g.text}"${g.done ? ' (done beat)' : ''}` : 'no prompt up') : 'no frame read';
    return { ok: false, why: `not recorded done in ${Math.round(timeout / 1000)} s (${saw}; done: ${g?.doneSet?.join(',') || 'none'})` };
  };
  /** Held until the Guide's done set includes the action (hud.guide); notes any prompt a poll sees up.
   * keepAlive runs in the loop: it pulses only when no caller holds input (actionHold), so this is
   * safe both after a release and from inside a hold. */
  const guideDid = async (action, timeout = HOLD_MS) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const g = await guideNow();
      noteShown(g);
      if (g.doneSet.includes(action)) return true;
      await keepAlive();
      await sleep(100);
    }
    return false;
  };
  let locked = false;
  /** The pointer lock (a window without the focus never grants it): real keys and mouse when it does. */
  const lock = async () => {
    locked = false;
    for (let i = 0; i < 8 && !locked; i++) {
      await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
      await sleep(300);
      locked = await page.evaluate(() => !!document.pointerLockElement);
      if (!locked) await sleep(500);
    }
  };
  // Every hold below runs inside whileHeld: keepAlive must not pulse while its keys/override are down.
  const holdKeys = async (keys, action) => whileHeld(async () => {
    for (const k of keys) await page.keyboard.down(k);
    try {
      return await guideDid(action);
    } finally {
      for (const k of keys) await page.keyboard.up(k).catch(() => {});
    }
  });
  const holdBits = async (bits, action) => whileHeld(async () => {
    await page.evaluate((b) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: b, dx: 0, dy: 0, slot: -1 })), bits);
    try {
      return await guideDid(action);
    } finally {
      await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    }
  });
  /** Hold a mouse button (or the override bit without the pointer lock) until the Guide records the action. */
  const holdMouse = async (button, bits, action) => {
    if (!locked) return holdBits(bits, action);
    return whileHeld(async () => {
      await page.mouse.down({ button });
      try {
        return await guideDid(action);
      } finally {
        await page.mouse.up({ button }).catch(() => {});
      }
    });
  };
  /** Hold a weapon-slot override until the Guide records the switch (the slot latches after release). */
  const holdSlot = async (slot, action) => whileHeld(async () => {
    await page.evaluate((s) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: s })), slot);
    try {
      return await guideDid(action);
    } finally {
      await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    }
  });
  const roomOfPage = () => page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  const me = async () => {
    const code = await roomOfPage();
    const room = code ? rooms.get(code) : undefined;
    const id = await page.evaluate(() => window.__unkneel.ctx.game.getLocalId());
    return { room, match: room?.match, mp: room?.match?.players?.get(id) };
  };

  // ------------------------------------------------------------------- Home ---
  await page.goto(`http://127.0.0.1:${PORT}/?quality=low&mute=1`, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(180000), polling: 250 });
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open' && !!window.__unkneel.ctx.game.getProfile(), null, { timeout: 60000, polling: 250 });
  const pulsing = await page.evaluate(() => document.querySelector('.sh-home__pulse')?.classList.contains('is-on'));
  await sleep(1150);
  await shot('home-play-pulse');
  check('Home: PLAY pulses once for a brand-new browser', !!pulsing);
  const profile = await page.evaluate(() => window.__unkneel.ctx.game.getProfile());
  check('the server says this profile is new (no counted match)', profile && profile.stats.matches === 0 && !profile.degraded);
  check('the profile carries no rating (hidden)', !/rating/i.test(JSON.stringify(profile)));
  // Record every guide show beginning in the page, at the mutation that paints it, so the cap
  // count (noteShown) cannot miss an episode that begins and ends between two driver polls
  // (50571953984: the guide's cap was spent on a sixth showing the polls never saw — five texts
  // listed, no sixth ever came). The widget writes only on a change, so a new text up (or the
  // same text again after nothing was up) is exactly a show beginning.
  await page.evaluate(() => {
    const read = () => {
      const el = document.querySelector('.hud-guide');
      if (!el || !el.classList.contains('is-on') || el.classList.contains('is-done')) return '';
      return [...el.querySelectorAll('.hud-key, .hud-guide__text')].map((n) => n.textContent.trim()).join(' ');
    };
    if (!window.__unkneelGuideLog) window.__unkneelGuideLog = [];
    let cur = read();
    const tick = () => {
      const t = read();
      if (t && t !== cur) window.__unkneelGuideLog.push(t);
      cur = t;
    };
    new MutationObserver(tick).observe(document.querySelector('.hud-guide') || document.body, { attributes: true, childList: true, subtree: true });
  }).catch(() => {});

  // ------------------------------------------------------------- the match ---
  await page.click('[data-id="play"]');
  await waitState(['preround', 'live']);
  const first = await me();
  check('PLAY: a guided match (server)', !!first.match?.guided, first.match ? '' : 'match gone');
  const tiers = [...(first.match?.players?.values() ?? [])].filter((p) => p.room?.isBot).map((p) => p.botDifficulty);
  check('against bots only, all recruit', tiers.length === 7 && tiers.every((t) => t === 'recruit') && first.room?.humanCount() === 1, tiers.join(',') || (first.match ? '' : 'match gone'));
  await sleep(1500);
  await shot('preround-controls-card');

  // The pointer lock: real keys and mouse when Chrome grants it (a focused window); else the dev override.
  await lock();
  console.log(`      (input: ${locked ? 'real keys and mouse, pointer locked' : 'no pointer lock granted: the input override drives the buttons'})`);
  const press = async (code, ms = 120, bits = 0) => whileHeld(async () => {
    if (locked) {
      await page.keyboard.down(code);
      await sleep(ms);
      await page.keyboard.up(code);
    } else {
      await page.evaluate((b) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: b, dx: 0, dy: 0, slot: -1 })), bits);
      await sleep(ms);
      await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    }
  });
  await page.waitForFunction(() => window.__unkneel.ctx.game.getPhase() === 2, null, { timeout: waitMs(30000), polling: 100 });

  /**
   * Step 5's partly spent magazine, held there until the Reload prompt itself is up: hold FIRE and
   * read the predicted state (the same `ammo[slot]` the Guide reads) until it is at or under the
   * Reload line (guideSteps: 0 < mag <= magSize * 0.6), then hold fire OFF at that partly spent
   * magazine and wait for the prompt slot. Reaching the line once is not enough (50506031738): the
   * prompt also needs the slot free (SPACING since the last show, the prompt ahead of it rested or
   * answered) with `when` still true at that frame, and in that gap the stationary player was
   * downed (the sidearm came up: `switch` in the done set) and respawned on a full magazine, so
   * `when` went false and, fire already released, never became true again in the 60 s passive wait.
   * So the loop owns the whole window: fire off while the line holds (firing on would empty the
   * magazine past it, and an empty one has no Reload prompt), fire on again whenever the line is
   * lost (a respawn refill, a reload finishing), through deaths and downed alike (a downed player's
   * buttons are masked anyway, and its sidearm magazine is not the spent primary's), until the
   * prompt is actually up or the Guide has recorded reload some other way. The outcome (how the
   * magazine spent, whether it was ever seen partly spent) is reported either way. With
   * `stopAtLine` it instead returns the moment the magazine is at the line: the Fire step spends
   * that way, overlapping the Fire->Ads spacing gap and the Ads prompt itself (see step 3), so
   * the Reload line is already reached before the post-Ads slot frees.
   */
  const spendForReload = async (cap = SPEND_MS, stopAtLine = false) => {
    const fire = async (on) => {
      if (locked) {
        if (on) await page.mouse.down({ button: 'left' });
        else await page.mouse.up({ button: 'left' }).catch(() => {});
      } else {
        await page.evaluate((b) => window.__unkneel.ctx.input.setOverride(b ? () => ({ buttons: b, dx: 0, dy: 0, slot: -1 }) : null), on ? BUTTON.FIRE : 0);
      }
    };
    const end = Date.now() + cap;
    let last = null;
    let firing = false;
    // The held trigger (override or mouse) is this loop's own input: keepAlive stays silent while
    // held (whileHeld), and the on/off toggles below are the buttons changes that keep the idle
    // clock fresh across the tens of seconds this can run.
    return await whileHeld(async () => {
      try {
        while (Date.now() < end) {
          // The spend window is tens of seconds: a prompt can show and rest inside it (at a low frame
          // rate crouch did, as the sixth, which capped the match out and held Reload back), so the same
          // loop cadence samples the guide too.
          const g = await guideNow();
          noteShown(g);
          if (g.doneSet.includes('reload')) return { ok: true, why: 'reload already recorded' };
          if (g.on && !g.done && /Reload$/.test(g.text)) return { ok: true, why: 'the Reload prompt is up' };
          last = await page.evaluate(() => {
            const game = window.__unkneel.ctx.game;
            const s = game.getLocalState();
            const v = game.getLocalView();
            if (!s) return null;
            return {
              alive: !!(v && v.active && v.alive), downed: !!s.downed, slot: s.slot, id: (s.weapons || [])[s.slot] || null,
              mag: s.ammo[s.slot], reserve: s.reserve[s.slot], reloading: s.reloadPhase > 0,
            };
          });
          const def = last && last.id ? WEAPONS[last.id] : null;
          if (stopAtLine && last && def && last.alive && !last.downed && !last.reloading && last.reserve > 0 && last.mag > 0 && last.mag <= def.magSize * 0.6) {
            return { ok: true, why: 'the magazine is at the Reload line' };
          }
          // At the match cap the Reload prompt cannot show however long the line holds (guideSteps caps
          // shows; a prompt hidden undone by a death may show again and spend the cap, as Ads did in
          // 51574571509): the magazine at the line is this step's assertion and step 5's tap proves the
          // reload itself, the same waiver step() gives a capped prompt. Waiting out the budget would
          // only burn it on a line that cannot come.
          if (!stopAtLine && shown.length >= MAX_PER_MATCH && last && def && last.alive && !last.downed && !last.reloading && last.reserve > 0 && last.mag > 0 && last.mag <= def.magSize * 0.6) {
            return { ok: true, why: `the cap is spent (${shown.length}/${MAX_PER_MATCH} shown), the magazine at the Reload line` };
          }
          // Fire only while the magazine is above the line (or not yet readable as a gun): at or
          // under it, hold fire off and let the prompt come (see above). Dead or downed, fire is
          // off: their buttons are masked, and a held trigger would spend the respawn's first
          // frames before this loop next polls.
          const want = !!(last && def && last.alive && !last.downed && !last.reloading
            && last.reserve > 0 && (last.mag > def.magSize * 0.6 || last.mag <= 0));
          if (want !== firing) {
            firing = want;
            await fire(want);
          }
          await sleep(SOFTWARE ? 200 : 60);
        }
        const seen = last ? `mag ${last.mag}/${last.id}, slot ${last.slot}${last.reloading ? ', reloading' : ''}${last.downed ? ', downed' : ''}${last.alive ? '' : ', dead'}` : 'no local state';
        return { ok: false, why: `the Reload prompt never came in ${Math.round(cap / 1000)} s (${seen}; prompts shown: ${shown.length})` };
      } finally {
        await fire(false);
      }
    });
  };

  const step = async (n, action, name, re, act, timeout) => {
    // An action done before its prompt ever showed completes its step and that prompt never shows
    // (guideSteps). The pointer-lock click can land live and record fire; waiting for that prompt would
    // burn the whole budget. Pass with no prompt counted: it was never up.
    const before = await guideNow();
    if (before.doneSet.includes(action)) {
      noteShown(before);
      check(`prompt ${n}: ${name}`, true, 'already recorded (pointer-lock click)');
      return;
    }
    // The prompt is not waiting to be seen here either because it already showed and rested this match
    // (another step's window, the spend above, can be longer than MAX_SHOW) or because the cap is spent
    // and it can never show now. Waiting would burn the budget on a line that cannot come: do the action
    // for real and read it off the guide's done set, the way the cap-held steps below do. An act that
    // walked the action itself may return { ok, why } with its own diagnostics (the sprint step).
    const up = before.on && !before.done && re.test(before.text);
    const rested = !up && shown.some((t) => re.test(t));
    if (!up && (rested || shown.length >= MAX_PER_MATCH)) {
      check(`prompt ${n}: ${name}`, true, rested
        ? 'already shown (rested)'
        : `the cap is spent (${shown.length}/${MAX_PER_MATCH} shown), so it cannot show`);
      const info = await act();
      const done = typeof info === 'boolean' ? info
        : info && typeof info === 'object' ? !!info.ok : await guideDid(action);
      check(`  ...and it is recorded done`, done, done ? '' : (info?.why || 'the guide never recorded the action'));
      noteShown(await guideNow());
      return;
    }
    const { text: p, why } = await waitPrompt(re, timeout);
    if (p) await shot(`prompt-${String(n).padStart(2, '0')}-${name}`);
    check(`prompt ${n}: ${name}`, !!p, p || `never showed: ${why}`);
    if (!p) return;
    const info = await act();
    if (info === false || (info && info.ok === false)) {
      check('  ...and it goes once done', false, info?.why || 'the guide never recorded the action');
      noteShown(await guideNow());
      return;
    }
    const gone = await waitGone(p, action);
    check(`  ...and it goes once done`, gone.ok, gone.why);
    noteShown(await guideNow());
  };

  await step(1, 'move', 'move', /Move$/, async () => {
    if (locked) await holdKeys(['KeyW'], 'move');
    else await holdBits(BUTTON.FORWARD, 'move');
  });
  await step(2, 'look', 'look', /Look around$/, async () => {
    // The frame-driven override turns the view whether or not Chrome granted the lock (holdBits does
    // the same): held until the Guide has seen the turn, it costs frames, not round-trips. Forty
    // blocking mouse moves took minutes on a software renderer and let the Fire prompt show and rest
    // before its own step could see it. dx 200 is past the Guide's per-frame look cap (0.35 rad).
    let looked = false;
    await whileHeld(async () => {
      await page.evaluate(() => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 200, dy: 0, slot: -1 })));
      try {
        looked = await guideDid('look', HOLD_MS);
      } finally {
        await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
      }
    });
    // Real mouse moves only as a small fallback if the override did not turn the view.
    for (let i = 0; !looked && locked && i < 4; i++) {
      await page.mouse.move(VIEW.width / 2 + (i % 2 ? 140 : -140), VIEW.height / 2, { steps: 2 });
      looked = await guideDid('look', LOOK_MS);
    }
    check('step 2: the look turned the view and the Guide recorded it', looked, looked ? '' : 'the Guide never recorded a turn');
  });
  await step(3, 'fire', 'fire', /Fire$/, async () => {
    // Keep firing to the Reload line instead of one tap: the first shot records fire (its done
    // beat runs) and the rest spend the magazine while the Fire->Ads spacing gap and then the
    // Ads prompt hold the slot, so Reload — due before Sprint — is already qualified when the
    // post-Ads slot frees. Spending only after Ads (the old order) lost that race at ~1 shot a
    // frame: Sprint took the slot, and Sprint+Crouch (or a death re-show) spent the match's cap
    // before the line was reached, so Reload never came (50571953984). If this times out (deaths
    // refilling the magazine), step 5's spend loop owns the window again.
    await spendForReload(SPEND_MS, true);
  });
  await step(4, 'ads', 'aim down sights', /Aim down sights$/, () => holdMouse('right', BUTTON.ADS, 'ads'));
  // Spend over 40 % of the magazine and hold there: the Reload prompt is for a partly spent one,
  // and spendForReload keeps it spent until the prompt is up (a refill in between is spent again).
  // The prompt wait below keeps its full budget even when the spend timed out: a spend that ended
  // at the line can still be one slot/frame from the prompt, and a 3 s stub budget handed that
  // boundary a second failure for the same root cause (50571953984 prompt 5).
  const spent = await spendForReload();
  if (!spent.ok) check('step 5: the magazine spent to the Reload line', false, spent.why);
  await step(5, 'reload', 'reload', /Reload$/, async () => {
    // A tap loop, not a hold: a reload starts on a press EDGE (weaponSim: pressed = b & ~prevButtons)
    // sampled while alive with free hands, and a held bit sampled dead/downed/busy gives no second
    // edge — holding R through a death or a downed forced sidearm switch (playerSim downed slot 1:
    // how 'switch' entered the done set in run 51459608794) eats the only edge and the Guide never
    // records it. So: make sure the magazine is spent (a respawn tops it up), tap R across up to two
    // rendered frames, release across one frame so the next tap is a fresh edge, retry — the frag
    // step's pattern above, with the magazine re-spent when a respawn refilled it.
    const end = Date.now() + HOLD_MS;
    let last = null;
    const state = () => page.evaluate(() => {
      const c = window.__unkneel.ctx;
      const s = c.game.getLocalState?.() || null;
      const v = c.game.getLocalView?.() || null;
      return {
        app: c.app.getState(), alive: !!(v && v.active && v.alive), downed: !!s?.downed,
        slot: s ? s.slot : -1, id: s ? (s.weapons || [])[s.slot] || null : null,
        mag: s ? s.ammo[s.slot] : -1, reserve: s ? s.reserve[s.slot] : -1,
        reloading: s ? s.reloadPhase !== 0 : false,
        equip: s ? s.equipPhase : -1, switchTimer: s ? s.switchTimer : -1,
        meleeTimer: s ? s.meleeTimer : -1, mantleTimer: s ? s.mantleTimer : -1,
      };
    });
    const tap = (on) => (locked && on
      ? page.keyboard.down('KeyR').catch(() => {})
      : locked
        ? page.keyboard.up('KeyR').catch(() => {})
        : page.evaluate((b) => window.__unkneel.ctx.input.setOverride(b ? () => ({ buttons: b, dx: 0, dy: 0, slot: -1 }) : null), on ? BUTTON.RELOAD : 0).catch(() => {}));
    while (Date.now() < end) {
      const g = await guideNow();
      noteShown(g);
      if (g.doneSet.includes('reload')) return { ok: true, why: '' };
      last = await state();
      if (last.app !== 'live' && last.app !== 'preround') {
        return { ok: false, why: `left the match before the reload (app: ${last.app})` };
      }
      const def = last.id ? WEAPONS[last.id] : null;
      if (last.alive && !last.downed && def && last.mag >= def.magSize && !last.reloading) {
        // Topped up (a respawn): spend back to the Reload line before tapping, or the press is a no-op.
        await spendForReload(Math.max(1000, Math.min(SPEND_MS, end - Date.now())), true);
        continue;
      }
      if (!last.alive || last.downed || last.reloading || last.equip !== 0 || last.switchTimer > 0 || last.meleeTimer > 0 || last.mantleTimer > 0) {
        // Dead, downed, mid-reload or hands busy: a press now is eaten. Keep the idle clock alive
        // (nothing held) and look again; a reload already running records via its start event.
        await keepAlive();
        await sleep(250);
        continue;
      }
      await whileHeld(async () => {
        await tap(true);
        try {
          for (let i = 0; i < 2 && Date.now() < end; i++) {
            const base = await frameNow();
            if (base !== null) await waitFrameAfter(base, Math.max(1, Math.min(PULSE_FRAME_MS, end - Date.now())));
            if ((await guideNow()).doneSet.includes('reload')) break;
            if ((await state()).reloading) break;
          }
        } finally {
          await tap(false);
        }
      });
      if ((await guideNow()).doneSet.includes('reload')) return { ok: true, why: '' };
      // Released across one rendered frame, so the next tap is a fresh edge.
      const rb = await frameNow();
      if (rb !== null) await waitFrameAfter(rb, Math.max(1, Math.min(PULSE_FRAME_MS, end - Date.now())));
      await sleep(120);
    }
    return {
      ok: false,
      why: `the Guide never recorded the reload in ${Math.round(HOLD_MS / 1000)} s (app ${last?.app}, alive ${last?.alive}, downed ${last?.downed}, mag ${last?.mag}/${last?.id}, reloading ${last?.reloading}, equipPhase ${last?.equip}, switchTimer ${last?.switchTimer})`,
    };
  }, RELOAD_PROMPT_MS);
  await sleep(2500);
  // The essentials the first match's cap allows. Which ones is the sequencer's call, not this script's
  // step order: the first relevant step wins each time, so a slow frame rate can put sprint before fire
  // (guideSteps STEPS, and its own test pins the first six as the first match's, STEPS.slice(0, MAX_PER_MATCH)).
  /**
   * Step 6: stands a sprint out until the Guide records it (guide.js reads a second of `sprinting`
   * while moving off the predicted state, at most 0.1 s of dt a frame — FrameInfo.dt's clamp — so
   * on a software renderer that is about 10-11 consecutive qualifying rendered frames (ten clamped
   * 0.1 steps sum to 0.9999999999999999 < 1, so eleven at the clamp), and any frame that
   * samples not-sprinting or speed <= 1 resets the counter). A blind W+Shift hold never gets that
   * second facing a wall: the sim zeroes the velocity into it every tick. On SwiftShader there is
   * a second reset source: the client sends at most 5 cmds a frame (MAX_STEPS_PER_FRAME) at well
   * under 1 fps, the server's starve grace (6 ticks) expires between bursts and it idle-steps the
   * body to a stop with stamina refilled (server/matchPlayers stepHuman), so each frame's
   * reconciliation restarts the prediction near standstill and the end-of-frame velocity is only
   * this frame's <= 5 steps toward the wish direction (stamina 0.99 and speed ~1.1 m/s in the
   * 120 s miss: one rebuilt frame, into an obstacle). The old strafe/arc cycle switched every
   * 2-5 frames and reversed its arc, so the heading only ever oscillated around the wall it
   * spawned facing. This probes headings instead: closed-loop dx turns the aim onto each target
   * heading (0, ±90, 180, ±45, ±135 degrees from the first hold of a life), FORWARD|SPRINT held
   * throughout; a heading locks once 3 consecutive frames qualify settled on it, a locked one is
   * abandoned after 12 consecutive non-qualifying frames and a settled-unlocked one after 4 (or 24 frames overall), so an
   * open heading gets its full qualifying run and a blocked one is left promptly. A death lets
   * go, keeps the idle clock alive and re-probes from the respawn heading; a miss reports the
   * samples and the best qualifying streak rather than "never recorded".
   */
  const sprintToRecord = async (budget = SPRINT_MS) => {
    // Match-clock clamp (audit residual): the wall-clock budget can outlive the guided match
    // (10 min TDM), after which the probe reports "left the match" instead of the sprint
    // verdict. Clamp to the phase time left (minus a margin for the final re-read) when the
    // game exposes it; 0 (unknown) leaves the budget untouched.
    const msLeft = await page.evaluate(() => window.__unkneel.ctx.game.getPhaseTimeLeft?.() || 0).catch(() => 0);
    const end = Date.now() + (msLeft > 0 ? Math.min(budget, Math.max(0, msLeft - 15000)) : budget);
    /** Headings probed, degrees from the first hold's heading this life. */
    const offsets = [0, 90, -90, 180, 45, -45, 135, -135];
    const wrap = (a) => {
      while (a > Math.PI) a -= 2 * Math.PI;
      while (a < -Math.PI) a += 2 * Math.PI;
      return a;
    };
    /** The predicted state the Guide reads for sprint, plus where the match is. */
    const sample = () => page.evaluate(() => {
      const c = window.__unkneel.ctx;
      const s = c.game.getLocalState?.() || null;
      const v = c.game.getLocalView?.() || null;
      return {
        app: c.app.getState(), phase: c.game.getPhase?.() ?? -1, alive: !!(v && v.active && v.alive),
        sprinting: !!s?.sprinting, speed: s ? Math.hypot(s.vx, s.vz) : -1,
        stamina: s ? s.stamina : -1, winded: !!s?.winded, reloading: s ? s.reloadPhase !== 0 : false,
        yaw: v?.yaw ?? 0, x: s?.x ?? 0, z: s?.z ?? 0, onGround: !!s?.onGround,
        frame: c.debug?.frame?.frame ?? 0,
      };
    });
    const diag = (s) => (s
      ? `app ${s.app}, phase ${s.phase}, alive ${s.alive}, sprinting ${s.sprinting}, speed ${s.speed.toFixed(2)} m/s, stamina ${s.stamina.toFixed(2)}${s.winded ? ' winded' : ''}${s.reloading ? ' reloading' : ''}, yaw ${Math.round((s.yaw * 180) / Math.PI)} deg, (${s.x.toFixed(1)}, ${s.z.toFixed(1)}), ground ${s.onGround}`
      : 'no local state');
    let held = false;
    let mode = 0;
    let frameSeen = -1;
    let phaseFrames = 0;
    let badFrames = 0;
    let streak = 0;
    let bestStreak = 0;
    let headingLocked = false;
    let baseYaw = null;
    let holds = 0;
    let deaths = 0;
    let down = false;
    let last = null;
    const targetYaw = () => baseYaw + ((offsets[mode] || 0) * Math.PI) / 180;
    const steer = async (m) => {
      mode = m;
      phaseFrames = 0;
      badFrames = 0;
      streak = 0;
      await page.evaluate((h) => { window.__sprintHold = h; }, { bits: BUTTON.FORWARD | BUTTON.SPRINT, targetYaw: targetYaw() }).catch(() => {});
    };
    const release = async () => {
      if (!held) return;
      held = false;
      actionHold--;
      await page.evaluate(() => {
        window.__sprintHold = null;
        window.__unkneel.ctx.input.setOverride(null);
      }).catch(() => {});
    };
    const hold = async () => {
      if (held) return;
      held = true;
      actionHold++;
      holds++;
      await page.evaluate((h) => {
        window.__sprintHold = h;
        // Closed-loop heading: dx turns the aim onto the target heading (aim.look: yaw -= dx *
        // 0.0022 * sensitivity at the hip), recomputed each frame from the aim yaw, so a target
        // 90 degrees away settles in a frame or two however slow the frames run.
        window.__unkneel.ctx.input.setOverride(() => {
          const x = window.__sprintHold;
          if (!x) return null;
          const c = window.__unkneel.ctx;
          let err = x.targetYaw - (c.game.getLocalView?.()?.yaw ?? 0);
          while (err > Math.PI) err -= 2 * Math.PI;
          while (err < -Math.PI) err += 2 * Math.PI;
          const sens = c.settings?.get?.('sensitivity') || 1;
          let dx = -err / (0.0022 * sens);
          dx = dx > 700 ? 700 : dx < -700 ? -700 : dx;
          return { buttons: x.bits, dx, dy: 0, slot: -1 };
        });
      }, { bits: BUTTON.FORWARD | BUTTON.SPRINT, targetYaw: targetYaw() }).catch(() => {});
    };
    try {
      while (Date.now() < end) {
        const g = await guideNow();
        noteShown(g);
        if (g.doneSet.includes('sprint')) return { ok: true, why: '' };
        const s = await sample();
        last = s;
        if (s.app !== 'live' && s.app !== 'preround') {
          return { ok: false, why: `left the match while sprinting (${diag(s)})` };
        }
        if (!s.alive || s.phase !== PHASE.LIVE) {
          // Dead (or not in the live round): let go so keepAlive can pulse, wait out the respawn.
          if (!down) { down = true; deaths++; }
          await release();
          await keepAlive();
          await sleep(250);
          continue;
        }
        if (down) {
          // A respawn faces a fresh heading: re-probe from it rather than the dead life's.
          down = false;
          baseYaw = null;
          headingLocked = false;
          mode = 0;
        }
        if (baseYaw === null) baseYaw = s.yaw;
        if (!held) {
          frameSeen = s.frame;
          phaseFrames = 0;
          badFrames = 0;
          streak = 0;
          await hold();
        }
        if (s.frame !== frameSeen) {
          frameSeen = s.frame;
          phaseFrames++;
          // The frame the Guide itself samples: sprinting and moving (speed > 1) in the predicted
          // state at the end of this frame's steps is what accumulates its counter.
          const qualifying = s.sprinting && s.speed > 1;
          streak = qualifying ? streak + 1 : 0;
          if (streak > bestStreak) bestStreak = streak;
          badFrames = qualifying ? 0 : badFrames + 1;
          const err = Math.abs(wrap(targetYaw() - s.yaw));
          if (phaseFrames >= 24) {
            // The cap outranks the lock: a heading qualifying 1-in-12 forever never reaches the
            // guide's 11 consecutive frames but would otherwise never be probed past (review MED).
            headingLocked = false;
            await steer((mode + 1) % offsets.length);
          } else if (headingLocked) {
            // An open heading stays until it stops qualifying for a dozen frames (a body, a
            // corner turned into): then it is probed past like any other.
            if (badFrames >= 12) {
              headingLocked = false;
              await steer((mode + 1) % offsets.length);
            }
          } else if (qualifying && err < 0.1 && streak >= 3) {
            headingLocked = true;
          } else if (phaseFrames >= 3 && badFrames >= 4 && err < 0.35) {
            // Settled on the heading (aim on target) and still not qualifying: the way is
            // blocked, probe the next heading instead of re-stalling here.
            await steer((mode + 1) % offsets.length);
          }
        }
        await sleep(200);
      }
    } finally {
      await release();
    }
    // The Guide samples on its own frame; a last frame before the budget expired may have recorded
    // sprint after the loop's last read, so read once more before failing.
    const g = await guideNow();
    noteShown(g);
    if (g.doneSet.includes('sprint')) return { ok: true, why: '' };
    return {
      ok: false,
      why: `sprint not recorded in ${Math.round(budget / 1000)} s (${diag(last)}; ${holds} hold(s), heading ${offsets[mode]} deg, best streak ${bestStreak} frame(s), ${deaths} death(s))`,
    };
  };
  await step(6, 'sprint', 'sprint', /Sprint$/, () => sprintToRecord());
  // The cap: MAX_PER_MATCH prompts a match (guideSteps), counted as showings, not as done, and reset only by
  // a new match (hud resetAll -> guide.reset(); a death keeps it, and a prompt hidden undone by a death may
  // show again and count again: `shown` counts episodes, as the guide does). Only the count is pinned here: the
  // six are whichever showed, in the sequencer's order (crouch was the sixth at a low frame rate, inside
  // the spend window above, where its sampling recorded it).
  {
    const capEnd = Date.now() + REST_MS;
    let g = await guideNow();
    while (shown.length < MAX_PER_MATCH && Date.now() < capEnd) {
      noteShown(g);
      if (shown.length >= MAX_PER_MATCH) break;
      await keepAlive();
      await sleep(250);
      g = await guideNow();
    }
    noteShown(g);
    check(`the match's cap is spent: ${MAX_PER_MATCH} prompts shown this match (counted, any order), no more`, shown.length === MAX_PER_MATCH,
      `${shown.join(', ')}${shown.length < MAX_PER_MATCH ? ` (${notYet(g)})` : ''}`);
  }
  // Anything past the cap is held back this match, whichever prompt it was. An action done before its
  // prompt ever shows still completes its step (guideSteps: "each completes on its action whenever that
  // first happens, shown or not"), so the rest are done here for real and read off the guide's own done
  // set. Crouch's prompt is checked in the second match, where a new match starts the cap again (it is
  // owed there whether or not it was one of this match's six); lean and revive stay unprompted here.
  console.log(`      (cap: ${MAX_PER_MATCH} prompts shown; the rest wait for the next match in the window; the sidearm, the frag and the scoreboard are done here for real, without a prompt)`);
  const stepDone = async (n, action, label, act) => {
    const info = await act();
    const done = typeof info === 'boolean' ? info
      : info && typeof info === 'object' ? !!info.ok : await guideDid(action);
    check(`step ${n}: ${label} is recorded done, its step completed with no prompt spent on it (the cap is full)`, done, done ? '' : (info?.why || 'the guide never recorded the action'));
  };
  await stepDone(7, 'switch', 'the sidearm', async () => {
    if (locked) await press('Digit2', 120);
    else await holdSlot(1, 'switch');
  });
  await stepDone(8, 'frag', 'a frag', async () => {
    // A G pressed while the sidearm switch still has the hands busy is eaten (weaponSim's handsBusy
    // returns before the press edge, and a held bit gives no fresh edge later): first wait (with
    // keepAlive, no input held) for a live, alive player with free hands, then tap G: one press held
    // across rendered frames until a fixed step samples it (equipPhase changes or the Guide's event
    // lands), then released and held released across one rendered frame so the next try is a fresh
    // edge. After the release the Guide's done set is polled (guideDid, keepalive-safe), and a miss
    // names the state.
    const end = Date.now() + HOLD_MS;
    const state = () => page.evaluate(() => {
      const c = window.__unkneel.ctx;
      const s = c.game.getLocalState?.() || null;
      const v = c.game.getLocalView?.() || null;
      return {
        app: c.app.getState(), alive: !!(v && v.active && v.alive),
        equip: s ? s.equipPhase : -1, switchTimer: s ? s.switchTimer : -1,
        meleeTimer: s ? s.meleeTimer : -1, mantleTimer: s ? s.mantleTimer : -1,
        lethal: s ? s.lethalCount : -1,
      };
    });
    let last = null;
    while (Date.now() < end) {
      const g = await guideNow();
      noteShown(g);
      if (g.doneSet.includes('frag')) return { ok: true, why: '' };
      last = await state();
      if (last.app !== 'live' && last.app !== 'preround') {
        return { ok: false, why: `left the match before the frag (app: ${last.app})` };
      }
      if (!last.alive || last.equip < 0 || last.switchTimer > 0 || last.meleeTimer > 0 || last.mantleTimer > 0) {
        // Dead or hands busy (a switch, a swing, a mantle): keep the clock alive and look again.
        await keepAlive();
        await sleep(250);
        continue;
      }
      if (last.equip !== 0) {
        // The frag is in hand (cook/windup/recover), so a press edge was sampled and the Guide's own
        // event either never came or the guide was not listening: another tap gives no fresh cook edge.
        return { ok: false, why: `the frag press landed (equipPhase ${last.equip}, lethalCount ${last.lethal}) but the Guide never recorded it` };
      }
      await whileHeld(async () => {
        if (locked) await page.keyboard.down('KeyG').catch(() => {});
        else await page.evaluate((b) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: b, dx: 0, dy: 0, slot: -1 })), BUTTON.LETHAL).catch(() => {});
        try {
          // Hold across up to two rendered frames: a frame can run without a fixed step (acc < DT),
          // and only a step reads the press edge. Stop as soon as the first frame that does shows it.
          for (let i = 0; i < 2 && Date.now() < end; i++) {
            const base = await frameNow();
            if (base !== null) await waitFrameAfter(base, Math.max(1, Math.min(PULSE_FRAME_MS, end - Date.now())));
            const now = await state();
            const seen = await guideNow();
            noteShown(seen);
            if (now.equip > 0 || seen.doneSet.includes('frag')) break;
          }
        } finally {
          if (locked) await page.keyboard.up('KeyG').catch(() => {});
          else await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null)).catch(() => {});
        }
      });
      // Released: no input held now, so guideDid's keepAlive may pulse.
      if (await guideDid('frag', Math.min(600, Math.max(150, end - Date.now())))) return { ok: true, why: '' };
      await keepAlive();
      // One rendered frame with G up, so the release is sampled before the next press can be an edge.
      const rb = await frameNow();
      if (rb !== null) await waitFrameAfter(rb, Math.max(1, Math.min(PULSE_FRAME_MS, end - Date.now())));
      await sleep(120);
    }
    return {
      ok: false,
      why: `the Guide never recorded the frag in ${Math.round(HOLD_MS / 1000)} s (app ${last?.app}, alive ${last?.alive}, lethalCount ${last?.lethal}, equipPhase ${last?.equip}, switchTimer ${last?.switchTimer}, meleeTimer ${last?.meleeTimer}, mantleTimer ${last?.mantleTimer})`,
    };
  });

  // Pause while tips are still pending (crouch, lean, the scoreboard and revive are left): SKIP TIPS is offered.
  // (A synthetic Esc under the pointer lock only ends the lock in Chrome: the shell opens the Pause, as Esc does.)
  await page.evaluate(() => window.__unkneel.ctx.shell.openPanel('pause'));
  // Pause is an eager panel (PANEL_FACTORIES), so openPanel mounts it synchronously and its
  // show() has already run syncItems() when this resolves: the words read is the same instant
  // as the wait (the old swallowed wait + sleep(500) could judge a panel that never came).
  const pauseWords = await (await page.waitForFunction(() => {
    if (window.__unkneel.ctx.shell.getPanel?.() !== 'pause') return false;
    const words = [...document.querySelectorAll('.sh-pause__item')].map((b) => b.textContent.trim());
    return words.length ? words : false;
  }, null, { timeout: waitMs(5000), polling: 100 })).jsonValue();
  await shot('pause-skip-tips');
  check('Pause offers SKIP TIPS while tips are pending', pauseWords.includes('Skip tips'), pauseWords.join(' | '));
  await page.evaluate(() => window.__unkneel.ctx.shell.closeAll());
  await sleep(1300);
  await lock();

  await stepDone(9, 'scoreboard', 'the scoreboard', async () => {
    if (locked) await press('Tab', 700);
    else {
      // The press and its release: the guide reads the down, the board does not stay up.
      await page.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: true }));
      await sleep(300);
      await page.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: false }));
    }
  });

  // A death (dealt here, through the server): the death card's own loadout line, and no prompt over it
  // (firstrun-1: the guide's "[L] CHANGE LOADOUT" over the card's said it twice).
  const DEATH_WAIT_MS = SOFTWARE ? 20000 * SLOW : 20000;
  // Bounded by the hold itself: the server respawns at lastDeathAt + RESPAWN_HOLD_MAX (10 s) however
  // long the wait runs. Software gets 5 s past the cap so a kill drained just before the spawn
  // snapshot is still seen between frames (and a lost window ends with the server alive, which is
  // what the one retry below keys on); on a GPU the kill drains at once and 5 s is ample.
  const CARD_WAIT_MS = SOFTWARE ? RESPAWN_HOLD_MAX * 1000 + 5000 : 5000;
  /** Live (or pre-round) at Home or not, and alive in it: polled with keepAlive while no input is held. */
  const waitAlive = async (timeout) => {
    const end = Date.now() + timeout;
    let app = 'gone';
    while (Date.now() < end) {
      app = await state().catch(() => 'gone');
      if (app !== 'live' && app !== 'preround') return { ok: false, app };
      if (await page.evaluate(() => !!window.__unkneel.ctx.game.getLocalView()?.alive).catch(() => false)) return { ok: true, app };
      await keepAlive();
      await sleep(250);
    }
    return { ok: false, app };
  };
  let deathRoom = null;
  let deathMp = null;
  {
    // Alive first: the frag above may have caught the player (a second death would say nothing new).
    const a = await waitAlive(DEATH_WAIT_MS);
    const app = await state().catch(() => 'gone');
    const { room, match, mp } = await me();
    const bot = [...(match?.players?.values() ?? [])].find((p) => p.room?.isBot && p.room?.team !== mp?.room?.team);
    if (!a.ok) {
      check('a death could be dealt', false, a.app === 'live' || a.app === 'preround'
        ? `the local player was not alive after ${Math.round(DEATH_WAIT_MS / 1000)} s (app ${a.app})` : `match gone (app: ${a.app})`);
    } else if (!match?.players || !mp?.state) {
      check('a death could be dealt', false, match?.players ? 'local player state gone' : `match gone (app: ${app})`);
    } else if (!mp.state.alive) {
      // killPlayer on a body already down says nothing new: the respawn must be in before the kill.
      check('a death could be dealt', false, 'the local player state was already dead');
    } else if (!bot) {
      check('a death could be dealt', false, 'no opposing bot');
    } else {
      // The killcam off (the player's own setting, restored below): while it plays, .hud-root.is-killcam
      // hides the whole fade layer incl. the death card (hudKillcam.css), and on software frames its
      // clock (capped 0.25 s/frame) outlasts the 10 s hold cap — the spawn snapshot then clears
      // deathInfo in the same drain that carries the kill, and the card is never painted. This step
      // asserts the death card and the guide, not the killcam (killcam-check owns that).
      await page.evaluate(() => window.__unkneel.ctx.settings.set('killcam', false)).catch(() => {});
      killPlayer(match, mp, bot.id, 'kr7', false, mp.state.x, mp.state.y, mp.state.z);
      // Hold the respawn on the game's own loadout-board path (room.holdRespawn): the dead
      // window stretches from RESPAWN_DELAY (4 s) to RESPAWN_HOLD_MAX (10 s), so a software
      // frame backlog cannot drain the kill and the respawn in one frame (game drain applies
      // every queued snapshot in order, clearing deathInfo before the HUD ever paints it).
      deathRoom = room;
      deathMp = mp;
      room?.holdRespawn?.(mp.id, true);
    }
  }
  // Bounded polling for the death card rather than a fixed sleep: the card is up as soon as the HUD
  // paints the death, and a software frame can be seconds late. keepAlive pulses while no input is
  // held; a match left mid-wait aborts early. A timeout is not swallowed here: the assertion below
  // reads the card and names what it found.
  const readDead = () => page.evaluate(() => {
    const el = document.querySelector('.hud-death__loadout');
    // The element is created once and its text outlives the card (menu, respawn, HUD hidden), so its
    // text only counts while it is actually shown: walk out through display/visibility/opacity.
    let visible = !!el;
    for (let n = el; visible && n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) visible = false;
    }
    if (visible) {
      const r = el.getBoundingClientRect();
      visible = el.offsetParent !== null && r.width > 0 && r.height > 0;
    }
    const g = window.__unkneel.ctx.game;
    return {
      guide: !!document.querySelector('.hud-guide.is-on'),
      visible,
      card: visible ? el.textContent || '' : '',
      // Sampled state for a loud failure: what the page believes, independent of the card's paint.
      alive: !!g.getLocalView?.()?.alive,
      info: !!g.getDeathInfo?.(),
      on: !!document.querySelector('.hud-death.is-on'),
      replay: !!g.getReplay?.(),
    };
  });
  let dead = { guide: false, visible: false, card: '' };
  let cardWhy = '';
  // Wait in the page for the transition the client itself needs: the kill drained (view dead,
  // deathInfo set — spawn-swap-check's waitPage), then the card is-on and settled (its own opacity
  // full, the panel's rise finished; loadout-v4-check's predicate). Polling from here at frame
  // cadence cannot see between a drain and its paint, and a software frame can be seconds late;
  // the in-page interval fires between frames, inside the hold window. A timeout is not swallowed:
  // the assertion below reads the card and names the sampled state. The server object this script
  // owns still decides the one retry below: alive again means this death's window passed unseen.
  // The assertion payload is captured inside the predicate, at the settled moment: a probe round
  // trip after the wait resolves can land past the 10 s hold cap, after the spawn drain has
  // cleared deathInfo and the card with it (the f64eb566 read-back race a53cae50 left open).
  const pollCard = async () => {
    const seen = await page.waitForFunction(() => {
      const g = window.__unkneel.ctx.game;
      const view = g.getLocalView?.();
      const card = document.querySelector('.hud-death.is-on');
      if (!view?.active || view.alive || !g.getDeathInfo?.() || !card) return false;
      const panel = card.querySelector('.hud-death__panel');
      if (getComputedStyle(card).opacity !== '1' || (panel?.getAnimations?.() || []).some((a) => a.playState === 'running')) return false;
      const el = card.querySelector('.hud-death__loadout');
      let visible = !!el;
      for (let n = el; visible && n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) visible = false;
      }
      if (visible) {
        const r = el.getBoundingClientRect();
        visible = el.offsetParent !== null && r.width > 0 && r.height > 0;
      }
      if (!visible) return false;
      return {
        guide: !!document.querySelector('.hud-guide.is-on'),
        visible,
        card: el.textContent || '',
        alive: !!view.alive,
        info: !!g.getDeathInfo?.(),
        on: true,
        replay: !!g.getReplay?.(),
      };
    }, null, { timeout: CARD_WAIT_MS, polling: 100 }).then((h) => h.jsonValue(), () => null);
    dead = seen && seen.card ? seen : await readDead().catch(() => dead);
    if (!seen || !dead.card) {
      const app = await state().catch(() => 'gone');
      if (app !== 'live' && app !== 'preround') cardWhy = `match gone (app: ${app}); `;
    }
  };
  await pollCard();
  if (!dead.card && !cardWhy && deathMp?.state?.alive) {
    // One fresh death for a card the first window lost to frame backlog; same assertion below.
    const again = await me();
    const bot2 = [...(again.match?.players?.values() ?? [])].find((p) => p.room?.isBot && p.room?.team !== again.mp?.room?.team);
    if (again.match?.players && again.mp?.state?.alive && bot2) {
      killPlayer(again.match, again.mp, bot2.id, 'kr7', false, again.mp.state.x, again.mp.state.y, again.mp.state.z);
      deathRoom = again.room;
      deathMp = again.mp;
      again.room?.holdRespawn?.(again.mp.id, true);
      await pollCard();
    }
  }
  try {
    await shot('dead-death-card');
    check('dead: one loadout line, the death card\'s; no prompt over it', !dead.guide && dead.visible && /loadout/i.test(dead.card), `${cardWhy}${JSON.stringify(dead)} serverAlive=${deathMp?.state?.alive}`);
    if (dead.card) {
      await page.keyboard.press('KeyL');
      await sleep(900);
      if ((await page.evaluate(() => window.__unkneel.ctx.shell.getPanel?.())) !== 'loadout') await page.evaluate(() => window.__unkneel.ctx.events.emit('ui:openpanel', { panel: 'loadout' }));
      await sleep(800);
      await shot('loadout-from-death');
      await page.evaluate(() => window.__unkneel.ctx.shell.closeAll());
    }
  } finally {
    // Always let the held respawn go, even if a shot or the loadout open threw above.
    deathRoom?.holdRespawn?.(deathMp?.id, false);
    await page.evaluate(() => window.__unkneel.ctx.settings.set('killcam', true)).catch(() => {});
  }
  const back = await waitAlive(DEATH_WAIT_MS);
  const afterDeath = await state().catch(() => 'gone');
  if (!back.ok) {
    check('the respawn after the death card: the local player is alive again', false, back.app === 'live' || back.app === 'preround'
      ? `not alive after ${Math.round(DEATH_WAIT_MS / 1000)} s (app ${back.app})` : `match gone (app: ${back.app})`);
  } else {
    await sleep(1300);
    await lock();
  }
  // The match's sixth prompt may still be owed here (FIRE was recorded by the pointer-lock click, so
  // crouch is it; a death while it is up hides it and freezes its wait instead of spending it): let one
  // that is up rest (MAX_SHOW) or finish, bounded, then assert nothing is left. While dead no prompt
  // shows (guideSteps `fighting`), so the death card's own check above is not this one's. Skipped when
  // the match is gone (the check above named it): nothing left to assert here.
  if (afterDeath === 'live' || afterDeath === 'preround') {
    let rest = await guideNow();
    let gone = '';
    for (const end = Date.now() + REST_MS; rest.on && !rest.done && Date.now() < end; ) {
      if (rest.app !== 'live' && rest.app !== 'preround') { gone = rest.app; break; }
      await keepAlive();
      await sleep(250);
      rest = await guideNow();
    }
    if (gone) check('no prompt on screen after the respawn (this match\'s prompts are spent)', false, `left the match (app: ${gone})`);
    else {
      const stillUp = rest.on && !rest.done;
      check('no prompt on screen after the respawn (this match\'s prompts are spent)', !stillUp, stillUp ? `showing "${rest.text}"` : '');
    }
  }

  // ------------------------------------------------------------ the Debrief ---
  // Gated on the match being live (end it for the Debrief) or already in postmatch: when it is already
  // gone (kicked Home, left) the one check below fails with that reason and the Debrief, Home and
  // second-match lines are skipped instead of reading vacuous values at Home or waiting out a leave
  // button that is not on screen.
  let matchEnded = false;
  {
    const app = await state().catch(() => 'gone');
    const { match } = await me();
    if (app === 'postmatch') {
      matchEnded = true;
    } else if ((app === 'live' || app === 'preround') && match?.players) {
      match.liveStartedAt -= 130000;
      for (const p of match.players.values()) p.joinedAt -= 130000;
      endMatchNow(match, 50);
      try {
        await waitState(['postmatch'], 30000);
        matchEnded = true;
      } catch {
        check('the match can be ended for the Debrief', false, `still ${await state().catch(() => 'gone')} ${Math.round(waitMs(30000) / 1000)} s after the clock ran out`);
      }
    } else {
      check('the match can be ended for the Debrief', false, `match gone (app: ${app})`);
    }
  }
  if (matchEnded) {
    await page.waitForFunction(() => !!window.__unkneel.ctx.game.getProgress?.(), null, { timeout: 15000, polling: 250 }).catch(() => {});
    await sleep(3200);
    const ready = await page.evaluate(() => {
      const el = document.querySelector('.sh-post__ready');
      return el && !el.hidden ? el.textContent : '';
    });
    await shot('debrief-ready-line');
    const mine = await page.evaluate(() => {
      const g = window.__unkneel.ctx.game;
      const r = g.getResult();
      return r ? { mode: r.mode, row: (r.rows || []).find((x) => x.id === g.getLocalId()) || null } : null;
    });
    check('Debrief: the server\'s result is there', !!mine, mine ? '' : 'getResult() returned null after the match ended');
    const kills = landedHits(mine && mine.row);
    const deaths = mine && mine.row ? mine.row.deaths : 0;
    // The line by the result (polish 2, firstrun-1): "You're ready" after a hit landed, "Next match has other
    // players." after a rough match, the honest warm-up line after none.
    check(`Debrief: the line for ${kills} hit(s) landed, ${deaths} death(s)`, ready === readyLine(kills, deaths), ready);
    const newest = accounts.store.db.prepare('SELECT guest_id FROM profiles ORDER BY id DESC LIMIT 1').get() || null;
    const row = newest ? accounts.store.getByGuest(newest.guest_id) : null;
    check('the guided match counted and moved the hidden rating', !!row && row.matches === 1 && row.ratedMatches === 1 && row.rating !== 700,
      row ? `rating ${Number(row.rating).toFixed(0)}, rd ${Number(row.ratingRd).toFixed(0)}` : 'no profile row for this browser');

    // ------------------------------------------------------------- Home again ---
    const leaveReady = await page.evaluate(() => window.__unkneel.ctx.app.getState() === 'postmatch' && !!document.querySelector('.sh-post__leave'));
    if (!leaveReady) {
      check('Debrief: the leave control is on screen', false, `app ${await state().catch(() => 'gone')}`);
    } else {
      await page.click('.sh-post__leave');
      await waitState(['menu'], 20000);
      await sleep(1200);
      const hint = await page.evaluate(() => {
        const el = document.querySelector('.sh-home__hint');
        return el && !el.classList.contains('is-hidden') ? el.textContent : '';
      });
      await shot('home-training-line');
      if (kills === 0) check('no kill: the Debrief named Training, Home says nothing more', hint === '', hint);
      else if (roughMatch(kills, deaths)) check('a rough first match: Home suggests Training in one quiet line', /Training/.test(hint), `${kills} hits, ${deaths} deaths: ${hint}`);
      else check('a first match the Debrief called ready: no Training line (the two agree)', hint === '', `${kills} hits, ${deaths} deaths`);
      check('no second pulse', !(await page.evaluate(() => document.querySelector('.sh-home__pulse')?.classList.contains('is-on'))));

      // A second PLAY: an ordinary matchmade match, bots from the rating. It is not guided, but it is still
      // inside the guide window (GUIDE_MATCHES 3, matches 1 at its start), so the prompts still owed come
      // now: crouch first (never done, whether or not it was one of the first match's six), then lean, then
      // revive.
      await page.click('[data-id="play"]');
      await waitState(['preround', 'live']);
      // A new match starts the guide's cap and its rests over (hud resetAll -> guide.reset()), so what this
      // tool has seen starts over too: crouch may have been one of the first match's six and still show here.
      shown.length = 0;
      shownText = '';
      await page.evaluate(() => { if (window.__unkneelGuideLog) window.__unkneelGuideLog.length = 0; }).catch(() => {});
      const second = await me();
      const tiers2 = [...(second.match?.players?.values() ?? [])].filter((p) => p.room?.isBot).map((p) => p.botDifficulty);
      check('the second PLAY is not guided', second.match?.guided === false && second.match?.matchmade === true, tiers2.join(',') || (second.match ? '' : 'match gone'));
      await page.waitForFunction(() => window.__unkneel.ctx.game.getPhase() === 2, null, { timeout: waitMs(30000), polling: 100 }).catch(() => {});
      await lock();
      await step(10, 'crouch', 'crouch', /Crouch or slide$/, async () => {
        if (locked) await holdKeys(['KeyC'], 'crouch');
        else await holdBits(BUTTON.CROUCH, 'crouch');
      });
    }
  }
} catch (err) {
  console.error(err);
  results.push(false);
} finally {
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('every screenshot written', shotErrors.length === 0, shotErrors.slice(0, 3).join(' | '));
  await browser.close().catch(() => {});
  await server.close();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // a file still held open: the OS cleans the temp folder
  }
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed; screenshots in ${SHOTS}`);
process.exit(failed ? 1 : 0);
