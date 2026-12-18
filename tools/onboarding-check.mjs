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
import { PHASE, BUTTON } from '../shared/constants.js';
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
// wait also exceeds the 120 s idle kick, so waitPrompt's keepAlive pulses SPRINT (inert: no prompt
// depends on it) to hold the kick off, and it aborts early when the match is left or the guide resets,
// so the full budget only goes to a stuck prompt.
/** A page wait's budget: a software runner is SLOW times slower than a GPU, and only its waits grow. */
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const PROMPT_MS = SOFTWARE ? Math.min(60000 * SLOW, 180000) : 30000;
const GONE_MS = SOFTWARE ? 8000 * SLOW : 8000;
const LOOK_MS = SOFTWARE ? 6000 * SLOW : 6000;
const HOLD_MS = SOFTWARE ? 20000 * SLOW : 8000;
// Step 5's spend (hold FIRE, read the predicted magazine until the Guide's 60 % line): a software
// renderer spends a frame or two per second of wall time, so the cap is generous there.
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
  /** Every prompt text seen up this match, so the cap check counts prompts that showed and rested, not only
   * the ones a step got to. Cleared when a new match starts (the guide's cap and rests reset there too). */
  const shown = [];
  const noteShown = (g) => {
    if (g?.on && !g.done && g.text && !shown.includes(g.text)) shown.push(g.text);
  };
  let keptAt = 0;
  /** Waits (bounded, never throws) for a rendered frame after frame counter `base`: debug.frame.frame
   * increments in beginFrame and input.update samples the devices later in the same runFrame. */
  const waitFrameAfter = (base, timeout = PULSE_FRAME_MS) =>
    page.waitForFunction((n) => (window.__unkneel?.ctx?.debug?.frame?.frame ?? 0) > n, base, { timeout, polling: 100 }).catch(() => {});
  /**
   * Holds the server's idle clock off during a wait (matchFlow IDLE_KICK_MS 120 s; a guided wait is
   * that long with --slow 3, and an idle player in a live match is also what bots kill). The server
   * counts a cmd as meaningful on a buttons change or a turn of IDLE_MOVE_RAD (matchPlayers
   * stepHuman), so a pulse of SPRINT alone: a buttons change while standing still, inert in the sim
   * (it only scales a run, and the Guide reads sprint off the state while moving, needing a second of
   * it), and nothing any prompt waits on or completes (no look, fire, ads, reload, switch, crouch,
   * lean, frag or scoreboard). Only called from the wait loops, never while an action's own input is
   * held.
   */
  const keepAlive = async () => {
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
  /** Held until the Guide's done set includes the action (hud.guide); notes any prompt a poll sees up. */
  const guideDid = async (action, timeout = HOLD_MS) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const g = await guideNow();
      noteShown(g);
      if (g.doneSet.includes(action)) return true;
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
  const holdKeys = async (keys, action) => {
    for (const k of keys) await page.keyboard.down(k);
    await guideDid(action);
    for (const k of keys) await page.keyboard.up(k);
  };
  const holdBits = async (bits, action) => {
    await page.evaluate((b) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: b, dx: 0, dy: 0, slot: -1 })), bits);
    try {
      return await guideDid(action);
    } finally {
      await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    }
  };
  /** Hold a mouse button (or the override bit without the pointer lock) until the Guide records the action. */
  const holdMouse = async (button, bits, action) => {
    if (!locked) return holdBits(bits, action);
    await page.mouse.down({ button });
    try {
      return await guideDid(action);
    } finally {
      await page.mouse.up({ button }).catch(() => {});
    }
  };
  /** Hold a weapon-slot override until the Guide records the switch (the slot latches after release). */
  const holdSlot = async (slot, action) => {
    await page.evaluate((s) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: s })), slot);
    try {
      return await guideDid(action);
    } finally {
      await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    }
  };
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
  const press = async (code, ms = 120, bits = 0) => {
    if (locked) {
      await page.keyboard.down(code);
      await sleep(ms);
      await page.keyboard.up(code);
    } else {
      await page.evaluate((b) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: b, dx: 0, dy: 0, slot: -1 })), bits);
      await sleep(ms);
      await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    }
  };
  const mouse = async (button, ms, bits) => {
    if (locked) {
      await page.mouse.down({ button });
      await sleep(ms);
      await page.mouse.up({ button });
    } else {
      await press('', ms, bits);
    }
  };
  await page.waitForFunction(() => window.__unkneel.ctx.game.getPhase() === 2, null, { timeout: waitMs(30000), polling: 100 });

  /**
   * Step 5's partly spent magazine: hold FIRE and read the predicted state (the same `ammo[slot]` the
   * Guide reads) until it is at or under the Reload line (guideSteps: 0 < mag <= magSize * 0.6), then
   * release. A fixed wall hold spends too few rounds on a software renderer (a frame simulates a few
   * ticks) and a respawn refills the magazine, so the loop spends again or keeps going until it sees
   * the line; the trigger is pulsed so a slow spend is not idle-kicked as one constant button.
   */
  const spendForReload = async (cap = SPEND_MS) => {
    const fire = async (on) => {
      if (locked) {
        if (on) await page.mouse.down({ button: 'left' });
        else await page.mouse.up({ button: 'left' }).catch(() => {});
      } else {
        await page.evaluate((b) => window.__unkneel.ctx.input.setOverride(b ? () => ({ buttons: b, dx: 0, dy: 0, slot: -1 }) : null), on ? BUTTON.FIRE : 0);
      }
    };
    const end = Date.now() + cap;
    let lastPulse = Date.now();
    let last = null;
    await fire(true);
    try {
      while (Date.now() < end) {
        // The spend window is tens of seconds: a prompt can show and rest inside it (at a low frame
        // rate crouch did, as the sixth, which capped the match out and held Reload back), so the same
        // loop cadence samples the guide too.
        noteShown(await guideNow());
        last = await page.evaluate(() => {
          const g = window.__unkneel.ctx.game;
          const s = g.getLocalState();
          const v = g.getLocalView();
          if (!s) return null;
          return {
            alive: !!(v && v.active && v.alive), slot: s.slot, id: (s.weapons || [])[s.slot] || null,
            mag: s.ammo[s.slot], reserve: s.reserve[s.slot], reloading: s.reloadPhase > 0,
          };
        });
        const def = last && last.id ? WEAPONS[last.id] : null;
        if (last && def && last.alive && last.mag > 0 && last.mag <= def.magSize * 0.6 && last.reserve > 0 && !last.reloading) {
          return { ok: true, why: `mag ${last.mag}/${def.magSize}` };
        }
        if (Date.now() - lastPulse > 15000) {
          await fire(false);
          await sleep(SOFTWARE ? 400 : 80);
          await fire(true);
          lastPulse = Date.now();
        }
        await sleep(SOFTWARE ? 200 : 60);
      }
      const seen = last ? `mag ${last.mag}/${last.id}${last.reloading ? ' reloading' : ''}${last.alive ? '' : ', dead'}` : 'no local state';
      return { ok: false, why: `the magazine never reached 60 % in ${Math.round(cap / 1000)} s (${seen})` };
    } finally {
      await fire(false);
    }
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
    // for real and read it off the guide's done set, the way the cap-held steps below do.
    const up = before.on && !before.done && re.test(before.text);
    const rested = !up && shown.some((t) => re.test(t));
    if (!up && (rested || shown.length >= MAX_PER_MATCH)) {
      check(`prompt ${n}: ${name}`, true, rested
        ? 'already shown (rested)'
        : `the cap is spent (${shown.length}/${MAX_PER_MATCH} shown), so it cannot show`);
      await act();
      const done = await guideDid(action);
      check(`  ...and it is recorded done`, done, done ? '' : 'the guide never recorded the action');
      noteShown(await guideNow());
      return;
    }
    const { text: p, why } = await waitPrompt(re, timeout);
    if (p) await shot(`prompt-${String(n).padStart(2, '0')}-${name}`);
    check(`prompt ${n}: ${name}`, !!p, p || `never showed: ${why}`);
    if (!p) return;
    await act();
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
    await page.evaluate(() => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 200, dy: 0, slot: -1 })));
    let looked = await guideDid('look', HOLD_MS);
    await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    // Real mouse moves only as a small fallback if the override did not turn the view.
    for (let i = 0; !looked && locked && i < 4; i++) {
      await page.mouse.move(VIEW.width / 2 + (i % 2 ? 140 : -140), VIEW.height / 2, { steps: 2 });
      looked = await guideDid('look', LOOK_MS);
    }
    check('step 2: the look turned the view and the Guide recorded it', looked, looked ? '' : 'the Guide never recorded a turn');
  });
  await step(3, 'fire', 'fire', /Fire$/, () => mouse('left', 150, BUTTON.FIRE));
  await step(4, 'ads', 'aim down sights', /Aim down sights$/, () => holdMouse('right', BUTTON.ADS, 'ads'));
  // Spend over 40 % of the magazine: the Reload prompt is for a partly spent one.
  const spent = await spendForReload();
  if (!spent.ok) check('step 5: the magazine spent to the Reload line', false, spent.why);
  await step(5, 'reload', 'reload', /Reload$/, async () => {
    if (locked) await holdKeys(['KeyR'], 'reload');
    else await holdBits(BUTTON.RELOAD, 'reload');
  }, spent.ok ? RELOAD_PROMPT_MS : 3000);
  await sleep(2500);
  // The essentials the first match's cap allows. Which ones is the sequencer's call, not this script's
  // step order: the first relevant step wins each time, so a slow frame rate can put sprint before fire
  // (guideSteps STEPS, and its own test pins the first six as the first match's, STEPS.slice(0, MAX_PER_MATCH)).
  await step(6, 'sprint', 'sprint', /Sprint$/, async () => {
    if (locked) await holdKeys(['KeyW', 'ShiftLeft'], 'sprint');
    else await holdBits(BUTTON.FORWARD | BUTTON.SPRINT, 'sprint');
  });
  // The cap: MAX_PER_MATCH prompts a match (guideSteps), counted as shown, not as done, and reset only by
  // a new match (hud resetAll -> guide.reset(); a death keeps it). Only the count is pinned here: the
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
    await act();
    const done = await guideDid(action);
    check(`step ${n}: ${label} is recorded done, its step completed with no prompt spent on it (the cap is full)`, done, done ? '' : 'the guide never recorded the action');
  };
  await stepDone(7, 'switch', 'the sidearm', async () => {
    if (locked) await press('Digit2', 120);
    else await holdSlot(1, 'switch');
  });
  await stepDone(8, 'frag', 'a frag', async () => {
    // A G pressed while the sidearm switch still has the hands busy is eaten (weaponSim's handsBusy
    // returns before the press edge, and a held bit gives no fresh edge later): tap it instead, one
    // press held across a rendered frame with a frame released after it, so every try is a new edge
    // whether or not the first landed (an 80 ms tap can fall between two software frames entirely).
    // Bounded by the same hold budget a single hold would have had.
    const end = Date.now() + HOLD_MS;
    while (Date.now() < end) {
      if (locked) await page.keyboard.down('KeyG').catch(() => {});
      else await page.evaluate((b) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: b, dx: 0, dy: 0, slot: -1 })), BUTTON.LETHAL).catch(() => {});
      try {
        const base = await page.evaluate(() => window.__unkneel?.ctx?.debug?.frame?.frame ?? null).catch(() => null);
        if (base !== null) await waitFrameAfter(base, Math.max(1, Math.min(PULSE_FRAME_MS, end - Date.now())));
      } finally {
        if (locked) await page.keyboard.up('KeyG').catch(() => {});
        else await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null)).catch(() => {});
      }
      if (await guideDid('frag', 400)) return;
      await sleep(250);
    }
  });

  // Pause while tips are still pending (crouch, lean, the scoreboard and revive are left): SKIP TIPS is offered.
  // (A synthetic Esc under the pointer lock only ends the lock in Chrome: the shell opens the Pause, as Esc does.)
  await page.evaluate(() => window.__unkneel.ctx.shell.openPanel('pause'));
  await page.waitForFunction(() => window.__unkneel.ctx.shell.getPanel?.() === 'pause', null, { timeout: 5000, polling: 100 }).catch(() => {});
  await sleep(500);
  const pauseWords = await page.evaluate(() => [...document.querySelectorAll('.sh-pause__item')].map((b) => b.textContent.trim()));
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
  {
    // Alive first: the frag above may have caught the player (a second death would say nothing new).
    await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView()?.alive, null, { timeout: 20000, polling: 250 }).catch(() => {});
    const { match, mp } = await me();
    if (match?.players && mp?.state) {
      const bot = [...match.players.values()].find((p) => p.room?.isBot && p.room?.team !== mp.room?.team);
      if (bot) killPlayer(match, mp, bot.id, 'kr7', false, mp.state.x, mp.state.y, mp.state.z);
      else check('a death could be dealt', false, 'no opposing bot');
    } else {
      check('a death could be dealt', false, match?.players ? 'local player state gone' : 'match gone');
    }
  }
  // Bounded wait for the death card rather than a fixed sleep: the card is up as soon as the HUD paints
  // the death, and a software frame can be seconds late. A timeout is not swallowed here: the assertion
  // below reads the card and names what it found.
  await page.waitForFunction(() => !!document.querySelector('.hud-death.is-on'), null, { timeout: SOFTWARE ? 20000 * SLOW : 5000, polling: 250 }).catch(() => {});
  const dead = await page.evaluate(() => {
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
    return {
      guide: !!document.querySelector('.hud-guide.is-on'),
      visible,
      card: visible ? el.textContent || '' : '',
    };
  });
  await shot('dead-death-card');
  check('dead: one loadout line, the death card\'s; no prompt over it', !dead.guide && dead.visible && /loadout/i.test(dead.card), JSON.stringify(dead));
  await page.keyboard.press('KeyL');
  await sleep(900);
  if ((await page.evaluate(() => window.__unkneel.ctx.shell.getPanel?.())) !== 'loadout') await page.evaluate(() => window.__unkneel.ctx.events.emit('ui:openpanel', { panel: 'loadout' }));
  await sleep(800);
  await shot('loadout-from-death');
  await page.evaluate(() => window.__unkneel.ctx.shell.closeAll());
  await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView()?.alive, null, { timeout: 20000, polling: 250 }).catch(() => {});
  await sleep(1300);
  await lock();
  // The match's sixth prompt may still be owed here (FIRE was recorded by the pointer-lock click, so
  // crouch is it; a death while it is up hides it and freezes its wait instead of spending it): let one
  // that is up rest (MAX_SHOW) or finish, bounded, then assert nothing is left. While dead no prompt
  // shows (guideSteps `fighting`), so the death card's own check above is not this one's.
  let rest = await guideNow();
  for (const end = Date.now() + REST_MS; rest.on && !rest.done && Date.now() < end; ) {
    await keepAlive();
    await sleep(250);
    rest = await guideNow();
  }
  const stillUp = rest.on && !rest.done;
  check('no prompt on screen after the respawn (this match\'s prompts are spent)', !stillUp, stillUp ? `showing "${rest.text}"` : '');

  // ------------------------------------------------------------ the Debrief ---
  {
    const { match } = await me();
    if (match?.players) {
      match.liveStartedAt -= 130000;
      for (const p of match.players.values()) p.joinedAt -= 130000;
      endMatchNow(match, 50);
      await waitState(['postmatch'], 30000);
    } else {
      check('the match can be ended for the Debrief', false, 'match gone');
    }
  }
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
  const second = await me();
  const tiers2 = [...(second.match?.players?.values() ?? [])].filter((p) => p.room?.isBot).map((p) => p.botDifficulty);
  check('the second PLAY is not guided', second.match?.guided === false && second.match?.matchmade === true, tiers2.join(',') || (second.match ? '' : 'match gone'));
  await page.waitForFunction(() => window.__unkneel.ctx.game.getPhase() === 2, null, { timeout: waitMs(30000), polling: 100 }).catch(() => {});
  await lock();
  await step(10, 'crouch', 'crouch', /Crouch or slide$/, async () => {
    if (locked) await holdKeys(['KeyC'], 'crouch');
    else await holdBits(BUTTON.CROUCH, 'crouch');
  });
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
