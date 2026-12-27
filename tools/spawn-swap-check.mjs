// The spawn swap in a real Chrome on its own in-process server (CONTRACT 4.2, 4.3, 9.12, 9.13):
// a private room made and started from Home as a player does (no autoplay: a mouse player's pointer lock,
// Pause and CLICK TO RESUME), its bots standing still; the local player is killed through the server
// object and respawns (the respawn held, room.holdRespawn, until the page has drawn the death: a
// software frame can outlast RESPAWN_DELAY and the page would never show the player dead); then, with
// the real keyboard and mouse:
//   swap    inside the window: L opens the board ("Applies now · 4"), a click on the Longbow: the board
//           closes by that click, the pointer is locked again, and the Longbow is in the hands at once
//           (the server's state and the page's agree; the pick's own work and the long tasks are printed)
//   fired   the next life: the weapon corner's "[L] CHANGE LOADOUT · 5", then a shot first (the press waits
//           out the lock's own settle — input.js swallows one within LOCK_SETTLE_MS of the grant — and for a
//           zero-button rendered frame, since resetForSpawn's prevButtons mask swallows a press in the spawn's
//           first cmd; a retry puts another zero-button frame between release and press; in headless the draw
//           is waited out on every renderer, since the override's press is buffered only 0.1 s and a held
//           bolt never re-edges): the prompt goes, L does nothing, the Pause's Loadout says "Applies at next
//           spawn", a pick waits (announced as next spawn), and the life after has it
//   blend   a re-equip with nothing over the view (the player's UI_SET_LOADOUT): the drawn gun model and
//           its height every frame, judged by time against the blend (tools/swapVerdict.mjs)
//   blind   the board up in the window, a hit through the server: the board and every panel gone at once,
//           the pointer asked back (or CLICK TO RESUME), the hit on the HUD
//   runout  the board opened at once and left open: "Applies now · 5" counts down, and the board (every
//           panel) closes when the window runs out, the pointer asked back
//           when the window runs out
//   resume  dead with the board up until the hold's cap: the spawn comes with no gesture, CLICK TO RESUME
//           is up, and the prompt shows beside it
// Out (--out, default .shots/spawn-swap): screenshots and summary.json.
//   npx vite build && node tools/spawn-swap-check.mjs [--port 3187] [--dist dist] [--out <dir>] [--quality low]
//        [--headed] [--chrome <exe>] [--slow 3]
// Headless by default (tools/lib/chrome.mjs picks the Chrome and its WebGL; UNKNEEL_GL=swiftshader on a
// runner; --headed opens a visible window). Never port 3000 (the live game) or 3100 (the owner's preview).
// --slow N (software WebGL only): scales the frame-quantized budgets (the board's close floor/fallback,
// the pick's server wait, and every wait on page state a drawn frame carries: the death and the respawn,
// the prompt at the respawn, the pick's in-hands probe, the screencast's capture spans, the blend's frames
// at rest, and the evidence captures' own timeout, 240 s × --slow on software WebGL, 720 s at ci.yml's
// --slow 3); the close budget also tracks 2x
// the measured median frame interval (its cap is max(3 s, 2 frame + 1 s), up to 8 s), since software frames
// can be a second apart (ci.yml: --slow 3).
// Accounts off (bootToolServer's default): nothing under data/ is opened. When headless Chrome refuses the
// pointer lock, the input layer's dev override drives play and the lock-only assertions are printed as
// "INFO skipped-in-headless ..." (never counted as passes). About a minute.
import { flag } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const arg = (name, def) => flag(args, name, def);
/** A slow machine (software WebGL on a runner): the frame-quantized budgets, times this. */
const SLOW = Number(arg('slow', '1')) || 1;
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
// At SwiftShader's ~1 fps the board's close is frame-driven (index.js syncSwapBoard from update), so the gap
// from hit to close is quantized to one or two frame periods, and the pick's check waits on the same main
// thread: both sub-second budgets grow with --slow on software WebGL only. The close budget is measured
// from debug.frame.now deltas around the check: max(100 * SLOW, 2 x median frame ms), capped at
// closeCapMs = max(3000, 2 x median frame ms + 1000), itself ceilinged at 8000: a frame-quantized close is
// at most 2 frame periods + 1 s slack, and frames past ~4 s are a stalled renderer (or outlast the 5 s swap
// window), not a budget, so a stalled run still fails. The panel-close wait is cap + 1000 accordingly. With
// no delta to measure, the static fallback max(100 * SLOW, 1200) covers the ~1 fps frame quantization (a
// 300 ms budget is under one frame). The runout's +1500 and the resume cap's +3000 are extra slack, scaled
// on software WebGL too, as is the wait for the respawn's CLICK TO RESUME to be drawn.
const CLOSE_CAP_MIN_MS = 3000;
const CLOSE_CAP_SLACK_MS = 1000;
const CLOSE_CAP_MAX_MS = 8000;
const closeCapMs = (medianFrameMs) => Math.min(CLOSE_CAP_MAX_MS, Math.max(CLOSE_CAP_MIN_MS, 2 * medianFrameMs + CLOSE_CAP_SLACK_MS));
const medianFrame = (deltas) => {
  const sorted = [...deltas].sort((a, b) => a - b);
  return sorted.length ? (sorted.length % 2 ? sorted[sorted.length >> 1] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : 0;
};
const CLOSE_FALLBACK_MS = SOFTWARE ? Math.max(100 * SLOW, 1200) : 100;
const SERVER_MS = SOFTWARE ? 1000 * SLOW : 1000;
// client/src/core/input.js: a press within this of the lock's grant is the click that took the mouse, not a shot.
const LOCK_SETTLE_MS = 250;
const HEADED = args.includes('--headed');
const HEADLESS = !HEADED;
const VIEW = { width: 1280, height: 720 };
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(arg('out', '.shots/spawn-swap'));
mkdirSync(out, { recursive: true });
// The frames of an earlier run would read as this one's.
for (const f of readdirSync(out)) if (/^(swap-3-blend|blend)-\d+\.jpg$/.test(f)) rmSync(join(out, f));
const port = Number(arg('port', 3187));
if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const distDir = resolve(arg('dist', join(root, 'dist')));
const quality = arg('quality', 'low');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { ZONE, SPAWN_SWAP_MS, RESPAWN_HOLD_MAX, BUTTON } = await import('../shared/constants.js');
const { WEAPONS } = await import('../shared/weapons.js');
const { swapBlendVerdict } = await import('./swapVerdict.mjs');
const { applyDamage } = await import('../server/combat.js');
const { IDLE_BRAIN } = await import('../server/botApi.js');
const { openSwap, swapOpen } = await import('../server/spawnSwap.js');
const { chromium } = require('playwright-core');
// A software renderer's frame can outlast RESPAWN_DELAY (4 s), so the kill and the spawn land inside one
// frame and the page never draws the death: the respawn is held (room.holdRespawn) until the page has seen
// it, and the waits that span a frame scale with --slow there. The server stops holding at RESPAWN_HOLD_MAX
// after the death (server/matchPlayers.js, stepRegenAndRespawn), so the death's wait ends before that.
// What stays unscaled is not frame-gated: DOM state and Playwright's own actionability (a press), a browser
// event (the pointer lock's grant, Esc's Pause), the in-process server object (synchronous), the negatives
// ("L does nothing", the board stays up: a longer wait only adds strictness), and the 20-50 ms polls.
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
// A capture waits on a composited frame, which software WebGL can spend minutes on: the time it needs there
// only (GPU unchanged). A picture is evidence, never a verdict, so a failed one is recorded and the run goes on.
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
// The death wait spans the hold cap (resume-leg precedent further down): the page-side
// alive flag is written only per rendered frame, so one starved frame can straddle
// death→cap-spawn and no poll ever sees !alive. The wait below latches on local:died
// (the resume leg's __capEvents shape), which the snapshot edge emits in-page even when
// the dead frame itself is never painted; the deadline only bounds a genuinely
// never-processed death, after which the kill is restaged (bounded).
const DEATH_MS = RESPAWN_HOLD_MAX * 1000 + waitMs(3000);
const RESPAWN_MS = waitMs(15000);
const BLEND_MS = waitMs(15000);

const server = await bootToolServer({ port, distDir: distDir });
const browser = await chromium.launch({
  executablePath: arg('chrome', chromePath()),
  headless: HEADLESS,
  args: [
    ...(HEADLESS ? ['--headless=new'] : []), ...glArgs(), '--mute-audio', '--autoplay-policy=no-user-gesture-required',
    `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});
const summary = { port, quality, headless: HEADLESS, input: '', checks: {}, skipped: [], failures: [], deaths: [], shotErrors: [] };
const pageErrors = [];
const check = (name, ok, detail) => {
  summary.checks[name] = { ok: !!ok, ...detail };
  if (!ok) summary.failures.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail)}`);
};
const skip = (name, why) => {
  summary.skipped.push({ name, why });
  console.log(`INFO skipped-in-headless ${name}: ${why}`);
};

const context = await browser.newContext({ viewport: VIEW });
const page = await context.newPage();
page.on('pageerror', (e) => pageErrors.push(e.message));
try {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, fov: 90, _v: 4 }));
      localStorage.setItem('unkneel.tips', 'skip');
    } catch {}
  });
  await page.goto(`http://127.0.0.1:${port}/?mute=1&quality=${quality}`);
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu' && window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: waitMs(180000), polling: 250 });
  await sleep(800);
  const press = async (sel) => {
    const el = page.locator(sel).first();
    await el.waitFor({ state: 'visible', timeout: waitMs(30000) });
    await page.bringToFront();
    const b = await el.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  };
  // A private room from Home (Home's own way in), on the test range, started by its host.
  await press('.sh-home__tile--private');
  await press('.sh-room__create');
  await page.waitForFunction(() => window.__unkneel.ctx.app.getState() === 'lobby', null, { timeout: waitMs(30000), polling: 100 });
  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  const room = server.rooms.get(code);
  if (!room) throw new Error('no room on the server');
  room.updateSettings(room.hostId, { mapId: 'testrange', mode: 'tdm', botCount: 2 });
  await sleep(600);
  await press('.sh-lobby__start');
  await page.waitForFunction(() => window.__unkneel.ctx.app.getState() === 'live', null, { timeout: waitMs(180000), polling: 250 });
  await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: waitMs(30000), polling: 100 });
  // Death latch for dieAndRespawn (installed once, before any kill): counts local:died
  // edges in-page, so a death whose only frame straddles the hold cap still registers.
  await page.evaluate(() => {
    window.__deathDied = 0;
    window.__unkneel.ctx.events.on('local:died', () => { window.__deathDied++; });
  });
  const match = room.match;
  if (!match) throw new Error('no match on the server');
  const all = () => [...match.players.values()];
  const human = all().find((p) => !p.brain);
  // The bots stand still, far behind the player: nobody but the script hurts anybody.
  let k = 0;
  for (const b of all().filter((p) => p.brain)) {
    b.brain = IDLE_BRAIN;
    Object.assign(b.state, { x: 18, z: 12 - 3 * k++, y: 0, vx: 0, vy: 0, vz: 0 });
  }
  const page$ = {
    state: () => page.evaluate(() => {
      const ctx = window.__unkneel.ctx;
      const g = ctx.game;
      const s = g.getLocalState();
      const chip = document.querySelector('.hud-weapon__swap');
      const note = document.querySelector('.sh-arsenal__note');
      return {
        alive: g.getLocalView().alive, weapons: s ? [...s.weapons] : null, swap: Math.round(g.getSpawnSwap()), panel: ctx.shell.getPanel(),
        locked: !!document.pointerLockElement, chip: chip && chip.classList.contains('is-on') ? chip.textContent : '',
        note: note && note.isConnected && note.offsetParent !== null ? note.textContent : '',
        resume: !!document.querySelector('.hud-resume.is-on'), mode: ctx.input.getMode(), device: ctx.input.getDevice?.(),
        status: document.querySelector('.hud-status.is-on')?.textContent || '',
      };
    }),
  };
  // Every capture here is evidence: each check reads the page's and the server's own state before the shot,
  // so a capture that times out (a software frame can take a minute) is recorded and never thrown away with
  // the rest of the leg's checks.
  const shot = async (name) => {
    const err = await page.screenshot({ path: join(out, `${name}.png`), timeout: SHOT_MS })
      .then(() => '', (e) => String((e && e.message) || e).slice(0, 120));
    if (!err) return;
    summary.shotErrors.push({ name, why: err });
    console.log(`INFO screenshot ${name} failed: ${err}`);
  };
  const waitPage = (fn, ms = 5000, arg) => page.waitForFunction(fn, arg, { timeout: ms, polling: 30 });
  const waitFor = async (cond, ms, step = 20) => {
    const end = Date.now() + ms;
    while (!cond() && Date.now() < end) await sleep(step);
    return cond();
  };
  /**
   * Killed through the server (a headshot from a bot), then back at the normal respawn. The respawn is
   * held until the page has drawn the death: a software frame can outlast RESPAWN_DELAY, and the kill
   * and the spawn would otherwise land inside one frame with the player never shown dead.
   */
  async function dieAndRespawn({ hold = false } = {}) {
    await keepAlive();
    for (let attempt = 0; attempt < 3; attempt++) {
      const base = await page.evaluate(() => window.__deathDied ?? 0).catch(() => 0);
      const s = human.state;
      s.spawnProt = 0;
      const by = all().find((p) => p.brain);
      applyDamage(match, human, by ? by.id : 0, 1000, 'kr7', ZONE.HEAD, s.x, s.y + 1.6, s.z, s.x + 4, s.y + 1.6, s.z);
      // room.holdRespawn (server/room.js): honoured only while dead, and killPlayer just cleared it.
      room.holdRespawn(human.id, true);
      const killedAt = Date.now();
      const seen = await waitPage(
        (b) => (window.__deathDied ?? 0) > b || !window.__unkneel.ctx.game.getLocalView().alive,
        DEATH_MS, base,
      ).then(() => true, () => false);
      if (seen) { summary.deaths.push(Date.now() - killedAt); break; }
      console.log(`INFO death attempt ${attempt + 1}: no latched death in ${DEATH_MS}ms serverAlive=${human.state.alive}; restaging`);
      room.holdRespawn(human.id, false);
      await waitPage(() => window.__unkneel.ctx.game.getLocalView().alive, RESPAWN_MS).catch(() => {});
      if (attempt === 2) throw new Error(`death never drawn after 3 kills: serverAlive=${human.state.alive} page=${JSON.stringify(await page$.state().catch(() => null))}`);
    }
    if (hold) return;
    room.holdRespawn(human.id, false);
    await waitPage(() => window.__unkneel.ctx.game.getLocalView().alive, RESPAWN_MS);
  }

  let headlessOverride = false;
  /**
   * The input layer's dev override stands in for the pointer lock when headless Chrome refuses it
   * (killcam/onboarding's approach). It only mirrors the game's own pointer transitions: a blocking
   * panel releases it, a lock request recaptures it; it is never reported as a real lock.
   */
  async function engageOverride() {
    if (headlessOverride) return;
    headlessOverride = true;
    summary.input = 'override';
    await page.evaluate(() => {
      const H = (window.__hl = { on: true, ov: { buttons: 0, dx: 0, dy: 0, slot: 0 } });
      const input = window.__unkneel.ctx.input;
      const bus = window.__unkneel.ctx.events;
      const apply = () => input.setOverride(H.on ? () => H.ov : null);
      apply();
      bus.on('ui:panelchanged', (p) => {
        if (p?.blocking && H.on) {
          H.on = false;
          apply();
        }
      });
      bus.on('ui:pointerlock', () => {
        if (!H.on) {
          H.on = true;
          apply();
        }
      });
    });
    console.log('INFO headless: pointer lock not granted; the input override drives play');
  }
  const setOverride = (on) => page.evaluate((v) => {
    const H = window.__hl;
    if (!H) return;
    H.on = v;
    window.__unkneel.ctx.input.setOverride(v ? () => H.ov : null);
  }, on);
  /** The pointer, taken by a real click on CLICK TO PLAY / CLICK TO RESUME (Chrome may refuse one right after a release). */
  async function takePointer() {
    if (headlessOverride) {
      await setOverride(true);
      return false;
    }
    for (let i = 0; i < 4 && !(await page$.state()).locked; i++) {
      // The page must be in front for a lock (another window on this desktop may have the focus).
      await page.bringToFront();
      await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
      // A refused press (no lock, no request pending) ends the wait at once: no point holding the timeout.
      await waitPage(() => !!document.pointerLockElement || !window.__unkneel.ctx.input.isLockPending?.(), 1500).catch(() => {});
    }
    if ((await page$.state()).locked) return true;
    if (HEADLESS) await engageOverride();
    return false;
  }
  /**
   * The lock's own press, settled: input.js swallows every press within LOCK_SETTLE_MS of the grant (it is
   * the click that took the mouse, not a shot) and a press before the mode settles to 'game' only re-asks
   * the lock. So poll the page's own state for locked && mode 'game', then wait the settle out (scaled on
   * software WebGL, where one frame can outlast it). LOCK_SETTLE_MS mirrors client/src/core/input.js.
   */
  async function settleLock() {
    const end = Date.now() + waitMs(3000);
    let s = await page$.state();
    while (!(s.locked && s.mode === 'game') && Date.now() < end) {
      await sleep(50);
      s = await page$.state();
    }
    await sleep(waitMs(LOCK_SETTLE_MS) + 50);
    return s.locked && s.mode === 'game';
  }
  let keepFlip = 1;
  /**
   * Meaningful input against the idle kick (server/matchFlow.js findIdle, 120 s without a buttons change or a
   * look of at least IDLE_MOVE_RAD from the anchor, server/matchPlayers.js idleLooked): this tool otherwise
   * never moves, so the long software sections outlast the kick and the client is removed to Home mid-run —
   * CI 50483513261 died exactly there (the runout respawn wait timed out on a player already gone; the death
   * wait before it passed in 2 ms on the reset view). Turn 60 counts (~0.13 rad at sensitivity 1) one way for
   * one rendered frame — the frame whose cmd resets the clock — then back; alternate the way each call.
   */
  async function keepAlive() {
    const turn = (counts) => (headlessOverride
      ? page.evaluate((dx) => { window.__hl.ov.dx += dx; }, counts).catch(() => {})
      : page.mouse.move(VIEW.width / 2 + counts, VIEW.height / 2).catch(() => {}));
    const n0 = await page.evaluate(() => window.__unkneel.ctx.debug.frame.frame).catch(() => 0);
    await turn(60 * keepFlip);
    keepFlip = -keepFlip;
    await waitPage((n) => window.__unkneel.ctx.debug.frame.frame > n, waitMs(3000), n0).catch(() => {});
    if (headlessOverride) await page.evaluate(() => { window.__hl.ov.dx = 0; }).catch(() => {});
    else await page.mouse.move(VIEW.width / 2, VIEW.height / 2).catch(() => {});
  }
  /** Server ms left of the spawn swap window (the authoritative clock, server/matchPlayers.js). */
  const swapLeftMs = () => (human.swapUntil > 0 ? Math.max(0, Math.ceil(human.swapUntil - match.time)) : 0);
  /**
   * Wait for the next rendered frame with no fire held and return its period in ms (0 when none landed
   * inside `ms`). resetForSpawn leaves prevButtons = BUTTON_MASK, so a cmd carrying FIRE is swallowed with
   * FIRE recorded as held, never a fresh edge; a zero-button frame's cmd clears it.
   */
  async function waitZeroFrame(ms) {
    const read = () => page.evaluate(() => {
      const f = window.__unkneel.ctx.debug.frame;
      return { n: f.frame, now: f.now };
    });
    const a = await read();
    const ok = await waitPage((n) => window.__unkneel.ctx.debug.frame.frame > n, Math.round(ms), a.n).catch(() => false);
    if (!ok) return 0;
    const b = await read();
    return Math.max(1, Math.round((b.now - a.now) / Math.max(1, b.n - a.n)));
  }
  /**
   * A zero-button rendered frame whose cmd the server has taken (prevButtons back to 0), or 0 when none
   * landed before the swap window's remaining time ran short. The frame wait is scaled on software and
   * bounded by the window's own remaining ms, so a starved run aborts to the existing FAIL detail.
   */
  async function zeroButtonsFrame() {
    const frameMs = await waitZeroFrame(Math.min(waitMs(3000), Math.max(1, swapLeftMs())));
    if (!frameMs) return 0;
    const clean = await waitFor(() => human.state.prevButtons === 0, Math.min(waitMs(1000), Math.max(0, swapLeftMs())), 10);
    return clean ? frameMs : 0;
  }
  /**
   * The swap window must still be open at the press: on the server's own clock as well as the page's
   * (the chip can lag a frame behind it). The final fired check would also pass on a shot after the
   * window timed out by itself (a late-shot false pass), so a closed window here is a leg failure, not a
   * skip. Returns the page state it read, so the caller can gate the press on the lock and the mode.
   */
  async function windowOpenBeforeShot(extra = {}) {
    const s = await page$.state();
    const left = swapLeftMs();
    const open = s.swap > 0 && left > 0;
    check('the swap window is open at the shot', open, {
      swap: s.swap, swapLeft: left, swapUntil: human.swapUntil, chip: s.chip, shots: human.shots,
      panel: s.panel, locked: s.locked, mode: s.mode, ...extra,
      ...(open ? {} : { why: s.swap > 0 ? 'the server window closed before the shot' : 'window already closed before the shot' }),
    });
    return s;
  }
  /** A key pressed as a player does it: the page in front (another window on this desktop may have the focus). */
  const key = async (code) => {
    await page.bringToFront();
    await page.keyboard.press(code);
  };
  /** What Esc does in a real Chrome with the pointer locked: the browser drops the lock (the game opens the Pause). */
  const esc = async () => {
    if ((await page$.state()).locked) await page.evaluate(() => document.exitPointerLock());
    else await key('Escape');
  };
  /**
   * L opens the loadout board (or the economy's buy board, kitPanelFor) while the player is dead (no live
   * body: `view.active && !view.alive`), in the loading phase or the pre-round, or alive in the live round
   * inside the client's own spawn swap window (hud/index.js:424-437: `dead || swap || LOADING || PREROUND`,
   * gated on a shown HUD, a game and not Play of the Match), and that window is the server's clock
   * (server/spawnSwap.js:19: SPAWN_SWAP_MS 5 s in the live round, min(SPAWN_SWAP_MS, SPAWN_PROTECTION * 1000) =
   * 1.5 s before it; once latched, the board closes on the next shell update frame where getSpawnSwap() <= 0,
   * shell/index.js:464-476 syncSwapBoard, polled at :715). At a software frame rate the wait for the spawn,
   * the key's delivery (its keydown runs at a frame's boundary) and the board's open can each cost a frame
   * of it, so the press is repeated while the window runs, and a window the frames ate is opened afresh
   * first by the server's own opener (openSwap, the same the `fired` shot below uses) — never extended.
   * Bounded: three windows. Sets `reopened` to how many times it did that.
   */
  let reopened = 0;
  async function openBoardInWindow() {
    reopened = 0;
    for (let i = 0; i < 3; i++) {
      if (swapLeftMs() <= 0) {
        // The client's countdown lags the server's clock by the round trip, and its handler keeps the old
        // `until` while that is still ahead (client/src/game/spawnSwap.js:41): a reopen sent now would collapse to the lag,
        // and the board would shut again before the press. Let the client's own window end first.
        await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() <= 0, waitMs(1000)).catch(() => {});
        openSwap(match, human);
        reopened++;
      }
      // The client's own message and a living body both in the prediction: getSpawnSwap is 0 while dead.
      await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() > 0, Math.min(waitMs(3000), Math.max(1, swapLeftMs()))).catch(() => {});
      await key('KeyL');
      // The board can open only while the window runs, so this wait spans no more than what is left of it.
      const left = swapLeftMs();
      if (left <= 0) continue;
      if (await waitPage(() => window.__unkneel.ctx.shell.getPanel() === 'loadout', Math.min(waitMs(3000), left)).catch(() => false)) return true;
    }
    return false;
  }
  await sleep(1200);
  const firstLocked = await takePointer();
  if (firstLocked) summary.input = 'pointer-lock';
  if (headlessOverride) skip('pointer locked to start', 'pointer lock not granted in headless; the input override drives play');
  else check('pointer locked to start', firstLocked, await page$.state());
  // The page's own clock: when the pick was clicked, when the new gun was in the local state.
  await page.evaluate(() => {
    const P = (window.__ss = { downAt: 0, inHandsAt: 0, want: '', long: [], emits: [], changes: [] });
    // How long the pick's own work takes on the main thread (the board, the session, the viewmodel's
    // build of the new guns), and every LOADOUT_CHANGED (pending: next spawn).
    const bus = window.__unkneel.ctx.events;
    const emit = bus.emit.bind(bus);
    bus.emit = (name, payload) => {
      if (name !== 'ui:setloadout') return emit(name, payload);
      const t0 = performance.now();
      const r = emit(name, payload);
      P.emits.push([Math.round(t0 - P.downAt), Math.round(performance.now() - t0)]);
      return r;
    };
    bus.on('loadout:changed', (p) => P.changes.push({ primary: p.loadout.primary, pending: p.pending }));
    window.addEventListener('pointerdown', () => (P.downAt = performance.now()), true);
    // Long main-thread tasks around the pick (a rig built, a shader compiled): what a hitch there would be.
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (P.want) P.long.push([Math.round(e.startTime - P.downAt), Math.round(e.duration)]);
      }).observe({ type: 'longtask', buffered: false });
    } catch {}
    const tick = () => {
      const s = window.__unkneel.ctx.game.getLocalState();
      if (P.want && !P.inHandsAt && s && s.weapons[0] === P.want) P.inHandsAt = performance.now();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const cdp = await context.newCDPSession(page);
  let clip = null;
  cdp.on('Page.screencastFrame', (f) => {
    if (clip) clip.push(f.data);
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });

  // ---- swap ------------------------------------------------------------------------------------
  // L at once, then the state read, the check and the click with nothing between them: the window is
  // 5 s and a 1280x720 screenshot costs seconds at a software renderer's frame rate, so a sleep or a
  // shot here eats it and the board closes before the pick (the board up is on the screencast's own
  // frames, from the click's fade on).
  await dieAndRespawn();
  if (!(await openBoardInWindow())) throw new Error('L did not open the loadout board inside the spawn swap window');
  let st = await page$.state();
  check('L opens the board alive in the window, "Applies now"', st.panel === 'loadout' && /^Applies now · \d$/.test(st.note), { note: st.note, locked: st.locked, reopened });
  const box = await page.locator('.sh-card[data-id="longbow"]').boundingBox();
  await page.evaluate(() => (window.__ss.want = 'longbow'));
  clip = [];
  await page.bringToFront();
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });
  const clickAt = Date.now();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await waitFor(() => human.state.weapons[0] === 'longbow', 2000, 2);
  const serverMs = Date.now() - clickAt;
  // The probe's in-hands mark is set on a drawn frame, and the capture span below is frames: both scale.
  await waitPage(() => window.__ss.inHandsAt > 0, waitMs(3000)).catch(() => {});
  await sleep(waitMs(900));
  await cdp.send('Page.stopScreencast');
  const frames = clip;
  clip = null;
  // The swap as it played: the board fading, the old gun going down, the new one coming up.
  frames.slice(0, 40).forEach((data, i) => writeFileSync(join(out, `swap-3-blend-${String(i).padStart(2, '0')}.jpg`), Buffer.from(data, 'base64')));
  const probe = await page.evaluate(() => window.__ss);
  const inHands = Math.round(probe.inHandsAt - probe.downAt);
  summary.swapLongTasks = probe.long;
  summary.swapPickWork = probe.emits;
  console.log(`the pick's own work (start ms after the click, duration ms): ${JSON.stringify(probe.emits)}`);
  console.log(`long tasks around the pick (start ms after the click, duration ms): ${JSON.stringify(probe.long)}`);
  st = await page$.state();
  await shot('swap-4-in-hands');
  // --slow on software WebGL: the click is picked up on the main thread, a frame apart.
  const pickCore = human.state.weapons[0] === 'longbow' && st.weapons?.[0] === 'longbow' && !st.panel && !st.resume && serverMs < SERVER_MS;
  const pickDetail = {
    server: [...human.state.weapons], page: st.weapons, panel: st.panel, locked: st.locked, resume: st.resume, mode: st.mode, ms: inHands, serverMs, swapLeft: st.swap, chip: st.chip,
  };
  if (headlessOverride) {
    check('the pick is in the hands at once, the board closed by the click, no CLICK TO RESUME', pickCore, pickDetail);
    skip('the pointer locked again after the pick', 'pointer lock not granted in headless');
  } else {
    check('the pick is in the hands at once, the board closed by the click, the pointer locked again', pickCore && st.locked, pickDetail);
  }

  // ---- fired: the next life shoots first --------------------------------------------------------
  await dieAndRespawn();
  // The window and the HUD's prompt are read off the prediction, a frame behind: the wait scales, the window not.
  await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() > 0, Math.min(waitMs(3000), Math.max(1, swapLeftMs()))).catch(() => {});
  st = await page$.state();
  check('the prompt is up at the respawn', /Change loadout/.test(st.chip) && st.swap > 0, { chip: st.chip, swap: st.swap });
  // The lock can be gone across the respawn (headless Chrome refuses it again): take it back, or the
  // input override, before the shot — a click on the unlocked playfield only captures the mouse, no shot.
  await takePointer();
  const shotsBefore = human.shots;
  // A software frame advances the predicted sim at most 5 ticks (MAX_STEPS_PER_FRAME): the Longbow's
  // 0.46 s draw takes ~7 s of wall while the server's 5 s window counts wall time, so the window is
  // gone before the draw clears. Wait out the draw in the prediction, then open the server window
  // afresh and tell the client (whose own countdown ran out): chip, prediction and server agree.
  const waitDrawClear = () => waitPage(() => {
    const s = window.__unkneel.ctx.game.getLocalState();
    return !!s && s.switchTimer <= 0;
  }, waitMs(8000)).catch(() => false);
  const extendSwap = async () => {
    // The server's own opener (server/spawnSwap.js): the same window and the same message, not a
    // hand-rolled swapUntil + S2C.
    openSwap(match, human);
    await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() > 0, Math.min(waitMs(1000), Math.max(1, swapLeftMs()))).catch(() => {});
  };
  // What the window assert and the fired check report: the frame period the press was gated on, whether
  // the draw had cleared, and whether the window was re-opened.
  let frameMs = 0;
  let drawClear = true;
  let extended = false;
  if (headlessOverride) {
    // The override's buttons=0 must be sampled by a rendered frame before FIRE, or the spawn's first cmd
    // carries FIRE into prevButtons = BUTTON_MASK and never registers as an edge. The press is buffered
    // only 0.1 s and a held bolt never re-edges, so one inside the draw is swallowed: the draw is waited
    // out on every renderer here (the poll costs at most the draw itself).
    await page.evaluate(() => (window.__hl.ov.buttons = 0));
    drawClear = !!(await waitDrawClear());
    frameMs = await zeroButtonsFrame();
    if (SOFTWARE && drawClear) {
      await extendSwap();
      extended = true;
      // No zero-button frame after this: it already landed (and measured frameMs) above, the override's
      // buttons are still 0, and re-measuring burns a whole frame of the fresh 5 s window — at a 1.7 s
      // frame that left swapLeftMs() < frameMs at the gate, so no shot was ever fired (CI401).
    }
    const fire = async () => {
      await page.evaluate((b) => (window.__hl.ov.buttons = b), BUTTON.FIRE);
      // Hold FIRE across frames until the server counts the shot, bounded at 2 frames: truncating the
      // hold to what is left of the window can release the (unlatched) override before any frame samples
      // it, which reads exactly like a shot the client ignored.
      await waitFor(() => human.shots > shotsBefore, Math.max(waitMs(2000), 2 * frameMs), 20);
      await page.evaluate(() => (window.__hl.ov.buttons = 0));
    };
    const before = await windowOpenBeforeShot({ frameMs, drawClear, extended, shotsBefore });
    if (before.swap > 0 && swapLeftMs() > 0 && drawClear && frameMs && swapLeftMs() > frameMs) {
      await fire();
      // One retry, the pointer loop's shape: another zero-button frame, the window re-asserted on a
      // fresh read, then the press again.
      if (human.shots === shotsBefore) {
        const again = await zeroButtonsFrame();
        if (again) {
          const retry = await windowOpenBeforeShot({ frameMs: again, drawClear, extended, shotsBefore });
          if (retry.swap > 0 && retry.mode === 'game' && swapLeftMs() > again) {
            frameMs = again;
            await fire();
          }
        }
      }
    }
  } else {
    // takePointer's click is the lock's grant, and input.js swallows every press within LOCK_SETTLE_MS of
    // it: a press made the moment the lock lands is the click that took the mouse, never a shot. Settle
    // first, then press only after a zero-button frame (resetForSpawn's prevButtons mask swallows a press
    // in the spawn's first cmd, and a retry with no rendered release frame keeps sending FIRE held) until
    // the server counts the shot, inside what is left of the swap window and its measured frame period.
    let locked = await settleLock();
    // A lock that lands late is waited for once more, rather than left to burn the window.
    if (!locked) locked = await settleLock();
    frameMs = await zeroButtonsFrame();
    if (SOFTWARE) {
      drawClear = !!(await waitDrawClear());
      if (drawClear) {
        await extendSwap();
        extended = true;
        // No post-extension zero frame (see the override branch): the one above already measured
        // frameMs with buttons up, and another burns a frame of the fresh window, leaving
        // swapLeftMs() < frameMs at the loop gate so the press never happens (CI401).
      }
    }
    let before = await windowOpenBeforeShot({ frameMs, drawClear, extended, shotsBefore });
    let relockTried = false;
    for (;;) {
      // The lock and the mode are page state, not constants: re-read them at the loop head (a lock lost
      // mid-loop is taken back once, through settleLock) and gate the press on the refreshed values.
      let s = await page$.state();
      if (!s.locked && !relockTried) {
        relockTried = true;
        await settleLock();
        s = await page$.state();
      }
      locked = s.locked;
      before = { ...before, mode: s.mode };
      // The press needs the lock and the game mode as well as the window (the assert's detail records them).
      // A frame-period measurement that failed (a starved software frame) is not a closing window: the
      // press still goes while the window outlasts half its life — a slow frame and the round trip fit
      // inside that — and the hold runs to the window's end, so the next rendered frame samples the press.
      const shotRoom = frameMs ? swapLeftMs() > frameMs : swapLeftMs() > SPAWN_SWAP_MS / 2;
      if (!(locked && before.mode === 'game' && before.swap > 0 && swapLeftMs() > 0 && drawClear && human.shots === shotsBefore && shotRoom)) break;
      await page.mouse.move(VIEW.width / 2, VIEW.height / 2);
      await page.mouse.down();
      // Hold across frames until the server counts the shot (bounded at 2 frames): truncating the hold
      // to swapLeftMs() - frameMs can release before the next frame samples the press. With no measured
      // period the hold runs to the window's end: the press is sampled on the next rendered frame, whenever it comes.
      const waitShot = Math.max(waitMs(500), 2 * frameMs, frameMs ? 0 : Math.max(0, swapLeftMs()));
      await waitFor(() => human.shots > shotsBefore, waitShot, 20);
      await page.mouse.up();
      if (human.shots > shotsBefore) break;
      if (swapLeftMs() <= frameMs) break;
      frameMs = await zeroButtonsFrame();
      if (!frameMs) break;
      before = await windowOpenBeforeShot({ frameMs, drawClear, extended, shotsBefore });
    }
  }
  // The server closes its window in the same step that counts the shot, but the client's
  // spawnSwap message is queued behind its next snapshot: on a starved software frame the
  // page can still show the old countdown after human.shots has advanced (run
  // 52060411320: shots=1, swap=1425, chip still up). Wait for the client to consume the
  // closure (bounded by one frame span) instead of asserting from a lagging frame; the
  // server-side swapUntil === 0 half of the check below stays the authority.
  await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() <= 0, waitMs(8000)).catch(() => {});
  await sleep(250);
  st = await page$.state();
  await shot('fired-1-after-shot');
  check('the first shot closes the window: no prompt', human.shots > shotsBefore && st.swap === 0 && st.chip === '' && human.swapUntil === 0, {
    shots: human.shots, shotsBefore, swap: st.swap, chip: st.chip, mode: st.mode, frameMs, drawClear, extended,
  });
  await keepAlive();
  // A screenshot costs seconds at a software renderer's frame rate: taken after the window is closed, not inside it.
  await shot('swap-1-prompt');
  await key('KeyL');
  // A negative: the board must not open at all. openPanel runs on the key's own event, not on a frame, so this
  // stays wall-clock (a longer wait would only add strictness).
  await sleep(300);
  check('L does nothing after the window', (await page$.state()).panel === null, {});
  // The Pause's Loadout: Esc frees the pointer and opens the Pause.
  await esc();
  await waitPage(() => window.__unkneel.ctx.shell.getPanel() === 'pause', waitMs(8000));
  await sleep(300);
  await page.locator('button.sh-pause__item', { hasText: /^Loadout$/i }).first().click();
  await waitPage(() => window.__unkneel.ctx.shell.getPanel() === 'loadout', waitMs(8000));
  await sleep(450);
  st = await page$.state();
  await shot('fired-2-board-next');
  check('the board says "Applies at next spawn"', st.note === 'Applies at next spawn', { note: st.note });
  const hammer = await page.locator('.sh-card[data-id="hammer"]').boundingBox();
  await page.mouse.click(hammer.x + hammer.width / 2, hammer.y + hammer.height / 2);
  await sleep(400);
  st = await page$.state();
  check('the pick waits: the board stays, the hands keep the Longbow', st.panel === 'loadout' && human.state.weapons[0] === 'longbow' && st.weapons?.[0] === 'longbow', { panel: st.panel, weapons: st.weapons });
  await key('Escape');
  await waitPage(() => window.__unkneel.ctx.shell.getPanel() === 'pause', waitMs(8000));
  await sleep(300);
  // RESUME: back to the match with the pointer; the HUD's line about the pick is still up.
  await page.bringToFront();
  await page.locator('button.sh-pause__item').first().click();
  await waitPage(() => window.__unkneel.ctx.shell.getPanel() === null, headlessOverride ? 1200 : 3000).catch(() => {});
  if (headlessOverride && (await page$.state()).panel === 'pause') {
    skip('Pause RESUME closes on the pointer lock', 'pointer lock not granted in headless; the pause was closed directly to continue');
    await page.evaluate(() => window.__unkneel.ctx.shell.closeAll());
    await setOverride(true);
  }
  await sleep(150);
  await shot('fired-3-saved-next-spawn');
  st = await page$.state();
  const changes = await page.evaluate(() => window.__ss.changes);
  check('the pick is announced as waiting for the next spawn', changes.at(-1)?.primary === 'hammer' && changes.at(-1)?.pending === true, { last: changes.at(-1), status: st.status });
  await takePointer();
  await dieAndRespawn();
  await sleep(300);
  check('the life after has it', human.state.weapons[0] === 'hammer', { server: [...human.state.weapons] });

  // ---- blend: the re-equip with nothing over the view (the player's change as the board's pick makes it,
  // UI_SET_LOADOUT), so the swap blend itself is on the frames: the Hammer goes down, the Bulwark (the
  // longest draw) comes up. Judged by time (tools/swapVerdict.mjs), so any frame rate gives one verdict.
  await dieAndRespawn();
  // The window refresh runs first, with no recorder on: the client's own countdown to zero (a message
  // sent while its `until` is still ahead collapses to the lag, client/src/game/spawnSwap.js:41 —
  // server/spawnSwap.js is the server's own opener), then a fresh window from the server as
  // openBoardInWindow does, and the client's message. The screencast and the frame recorder start only
  // here: started at the spawn they ran through this ~5 s wait, the recorder's cap filled with the
  // wait's hammer-at-rest frames, and the clip held them as the blend.
  await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() <= 0, SPAWN_SWAP_MS + waitMs(1500)).catch(() => {});
  openSwap(match, human);
  await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() > 0, Math.min(waitMs(3000), Math.max(1, swapLeftMs()))).catch(() => {});
  clip = [];
  await page.bringToFront();
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });
  // Every frame, the gun the first-person rig draws (its model, `viewmodel-weapon:<id>`) and its height in the
  // view's own space: which gun is in the hands, and where.
  await page.evaluate(() => {
    const M = (window.__mz = []);
    const eng = window.__unkneel.ctx.engine;
    const vm = (eng.viewScene || eng.viewCamera).getObjectByName('viewmodel');
    const t0 = performance.now();
    const tick = () => {
      let shown = '';
      let y = 0;
      for (const c of vm.children) {
        if (c.visible && c.name.startsWith('viewmodel-weapon:')) {
          shown = c.name.slice(17);
          y = c.position.y;
        }
      }
      const s = window.__unkneel.ctx.game.getLocalState();
      M.push([Math.round(performance.now() - t0), vm.visible ? shown : '', +y.toFixed(3), s ? s.weapons[s.slot] || '' : '', s ? +s.switchTimer.toFixed(4) : 0]);
      // 2000 tuples is a few hundred KB. This recorder runs past the window until the post-emit wait,
      // so a high rAF can reach the cap (bounded; a tail cut after the during-draw frames still passes
      // the verdict, which substitutes the rest height — cut before them and it fails).
      if (M.length < 2000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // Two drawn frames at rest before the re-equip and two of the new gun after it: the verdict reads its
  // rest height from the last old-gun frame before the re-equip lands. The spawn is long past (the window
  // refresh above waited it out), so the hammer is already at rest: two frames, not the 0.36 s draw.
  await waitPage(() => window.__mz.filter((f) => f[1] === 'hammer' && !(f[4] > 0)).length >= 2, BLEND_MS).catch(() => {});
  // The window is 5 s from openSwap: the client's message (~1 frame), the two rest frames (~2 s at a
  // software 1 fps) and the emit's round trip sit inside it — unless the rate is so low (~0.4 fps) that
  // the two rest frames alone eat the window. If what is left is low, refresh it (as at the top of this
  // leg: let the client's window end, openSwap, await the fresh one) immediately before the snapshot;
  // the recorder keeps running and its cap bounds the extra frames. A stall past even a fresh window
  // still closes it, and the assert below fails loudly rather than passing quietly on the next spawn.
  if (swapLeftMs() < waitMs(1000)) {
    await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() <= 0, SPAWN_SWAP_MS + waitMs(1500)).catch(() => {});
    openSwap(match, human);
    await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() > 0, Math.min(waitMs(3000), Math.max(1, swapLeftMs()))).catch(() => {});
  }
  const leftAtEmit = swapLeftMs();
  const openAtEmit = swapOpen(match, human);
  const swapUntilAtEmit = human.swapUntil;
  const serverTimeAtEmit = match.time;
  check('the swap window is open at the re-equip', openAtEmit && leftAtEmit > 0, {
    swapLeftAtEmit: leftAtEmit, swapUntil: swapUntilAtEmit, serverTime: serverTimeAtEmit,
  });
  // swapBlend arms for ARM_MS (2 s, CONTRACT 9.8) at the pick, but the landing frame is the next
  // rendered frame: at multi-second software frames it can fall past the arm and the new gun is drawn
  // rising with no holster (CI 50580742053: land frame switchTimer 0.4567 drawn bulwark at -0.349).
  // Re-assert the pick until the prediction holds the gun (openBoardInWindow repeats L the same way):
  // each in-window pick re-arms, so the landing frame is inside the arm whenever it comes.
  const emitLoadout = (primary) => page.evaluate((p) => window.__unkneel.ctx.events.emit('ui:setloadout', { loadout: { primary: p, secondary: 'p9', tactical: 'flash' } }), primary);
  const repeatEmit = async (primary) => {
    const until = Date.now() + Math.max(1, swapLeftMs());
    let landed = false;
    while (!landed && Date.now() < until) {
      await emitLoadout(primary);
      landed = await waitPage((p) => { const s = window.__unkneel.ctx.game.getLocalState(); return !!s && s.weapons[0] === p; }, 400, primary).catch(() => false);
    }
    return landed;
  };
  const pageLanded = await repeatEmit('bulwark');
  // The server re-equips in place (its swapOpen was true at the emit) and the prediction carries the
  // Bulwark: assert both before waiting on the blend's drawn frames.
  const serverBulwark = await waitFor(() => human.state.weapons[0] === 'bulwark', waitMs(1000), 10);
  const pageBulwark = pageLanded || await waitPage(() => {
    const s = window.__unkneel.ctx.game.getLocalState();
    return !!s && s.weapons[0] === 'bulwark';
  }, waitMs(3000)).catch(() => false);
  st = await page$.state();
  check('the re-equip landed inside the window: the server and the prediction hold the Bulwark', !!serverBulwark && !!pageBulwark, {
    swapLeftAtEmit: leftAtEmit, swapOpenAtEmit: openAtEmit, swapUntilAtEmit, serverTime: serverTimeAtEmit,
    panel: st.panel, weapons: { server: [...human.state.weapons], page: st.weapons }, swap: st.swap,
  });
  if (serverBulwark && pageBulwark) await waitPage(() => window.__mz.filter((f) => f[3] === 'bulwark').length >= 2, BLEND_MS).catch(() => {});
  let mz = await page.evaluate(() => window.__mz.slice());
  const blendOpts = { from: 'hammer', to: 'bulwark', drawTime: WEAPONS.bulwark.drawTime };
  let verdict = swapBlendVerdict(mz, blendOpts);
  // An expired arm reads as the new gun already rising at the land frame (drawn below the old gun's
  // rest, not popped in at rest): restage hammer -> bulwark once with a fresh window and judge the new
  // segment by the same verdict. A pop at rest is not this signature and is never retried.
  const armExpired = !verdict.ok && verdict.bad[0]?.[0] === 'the new gun is drawn before the old one has gone down' && verdict.bad[0][1][2] < verdict.rest - 0.02;
  summary.blendAttempts = 1;
  if (armExpired) {
    console.log('INFO blend attempt 1 reads as an expired arm (new gun rising at the land frame); restaging hammer -> bulwark once');
    await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() <= 0, SPAWN_SWAP_MS + waitMs(1500)).catch(() => {});
    openSwap(match, human);
    await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() > 0, Math.min(waitMs(3000), Math.max(1, swapLeftMs()))).catch(() => {});
    const mzBefore = await page.evaluate(() => window.__mz.length);
    await repeatEmit('hammer');
    await waitPage((n) => window.__mz.some((f, i) => i >= n && f[3] === 'hammer' && !(f[4] > 0)), BLEND_MS, mzBefore).catch(() => {});
    if (swapLeftMs() < waitMs(1000)) {
      await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() <= 0, SPAWN_SWAP_MS + waitMs(1500)).catch(() => {});
      openSwap(match, human);
      await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() > 0, Math.min(waitMs(3000), Math.max(1, swapLeftMs()))).catch(() => {});
    }
    await repeatEmit('bulwark');
    mz = await page.evaluate(() => window.__mz.slice());
    const segIdx = Math.max(0, mz.findIndex((f, i) => i >= mzBefore && f[3] === 'hammer'));
    await waitPage((n) => window.__mz.filter((f, i) => i >= n && f[3] === 'bulwark').length >= 2, BLEND_MS, segIdx).catch(() => {});
    mz = await page.evaluate(() => window.__mz.slice());
    verdict = swapBlendVerdict(mz.slice(segIdx), blendOpts);
    summary.blendAttempts = 2;
  }
  await cdp.send('Page.stopScreencast');
  summary.blendMuzzle = mz;
  console.log(`blend: [ms, gun drawn, its height, the sim's gun, its draw timer] ${JSON.stringify(mz.slice(0, 40))}`);
  check('the swap blend, by time: the old gun going down, then the new one coming up (no pop at rest)', verdict.ok, { why: verdict.why, framesInDraw: verdict.during, rest: verdict.rest, bad: verdict.bad.slice(0, 3), attempts: summary.blendAttempts });
  const blend = clip;
  clip = null;
  blend.slice(0, 40).forEach((data, i) => writeFileSync(join(out, `blend-${String(i).padStart(2, '0')}.jpg`), Buffer.from(data, 'base64')));
  check('the re-equip in the open: in the hands, frames of the blend saved', human.state.weapons[0] === 'bulwark' && blend.length > 0, { frames: blend.length });

  // ---- blind: the board up in the window, then a hit (the window shuts): the board goes at once ------------
  await dieAndRespawn();
  if (!(await openBoardInWindow())) throw new Error('L did not open the loadout board inside the spawn swap window (blind)');
  await sleep(300);
  {
    const s = human.state;
    s.spawnProt = 0;
    const by = all().find((p) => p.brain);
    await page.evaluate((trackFrames) => {
      window.__ss.hitAt = 0;
      window.__ss.closedAt = 0;
      if (trackFrames) {
        // debug.frame.now is the rAF timestamp of the last rendered frame (core/debug.js beginFrame), so
        // consecutive changes are real frame intervals around the check, as progression's frameRate.
        window.__ss.frameDeltas = [];
        window.__ss.stopFrames = false;
        const frameNow = () => window.__unkneel.ctx.debug.frame.now;
        let last = frameNow();
        const tick = () => {
          const now = frameNow();
          if (now !== last) {
            window.__ss.frameDeltas.push(now - last);
            if (window.__ss.frameDeltas.length > 16) window.__ss.frameDeltas.shift();
            last = now;
          }
          if (!window.__ss.stopFrames) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }
      window.__unkneel.ctx.events.on('combat:damaged', () => (window.__ss.hitAt ||= performance.now()));
      window.__unkneel.ctx.events.on('ui:panelchanged', (p) => !p?.panel && (window.__ss.closedAt ||= performance.now()));
    }, SOFTWARE);
    // Driver-side stamps for the fallback below: issued just before the server hit lands, and first
    // observed shut in the poll loop (both conservatively widen the measured interval).
    const hitIssuedAt = Date.now();
    let closedAtDriver = 0;
    applyDamage(match, human, by ? by.id : 0, 30, 'kr7', ZONE.TORSO, s.x, s.y + 1.2, s.z, s.x + 4, s.y + 1.6, s.z);
    if (SOFTWARE) {
      // The close is frame-driven: wait up to cap + 1000, cap measured live from the frame deltas so far.
      let cap = closeCapMs(0);
      const waitStart = Date.now();
      for (;;) {
        const now = await page.evaluate(() => ({ open: window.__unkneel.ctx.shell.getPanel() !== null, deltas: window.__ss.frameDeltas.slice() }));
        if (!now.open) { closedAtDriver = Date.now(); break; }
        cap = closeCapMs(medianFrame(now.deltas));
        if (Date.now() - waitStart > cap + CLOSE_CAP_SLACK_MS) break;
        await sleep(30);
      }
    } else {
      await waitPage(() => window.__unkneel.ctx.shell.getPanel() === null, 3000)
        .then(() => { closedAtDriver = Date.now(); }, () => {});
    }
    await sleep(250);
    const blind = await page$.state();
    // The health is read before the screenshot: a screenshot costs seconds at a software frame rate and
    // the server's regen would have restored it.
    const hp = human.state.health;
    const aliveAfterHit = human.state.alive;
    // The hit stamp is the client's combat:damaged, from the snapshot that carried the hit — and at a
    // software frame rate that snapshot can be evicted before it drains: the net queue keeps only the
    // newest SNAPSHOT_RATE*2 snapshots (client/src/net/index.js, dropOldest on overflow) while the
    // spawn-swap {ms:0} control frame that shuts the window has its own bound and survives, so the
    // board still closes with no hit event at all (hitAt stays 0 and the old gap read closedAt − 0,
    // CI 50575590350: 187365). Fall back then — only then, a hit stamp that landed keeps its event
    // gap, negative included — to the driver stamps above, which widen the interval either way.
    const stamps = await page.evaluate(() => ({ hitAt: window.__ss.hitAt, closedAt: window.__ss.closedAt }));
    const eventGap = stamps.hitAt > 0 && stamps.closedAt > 0 ? Math.round(stamps.closedAt - stamps.hitAt) : -1;
    const driverGap = closedAtDriver > 0 && stamps.closedAt > 0 ? closedAtDriver - hitIssuedAt : -1;
    const gap = stamps.hitAt > 0 ? eventGap : driverGap;
    const frameDeltas = SOFTWARE ? await page.evaluate(() => {
      window.__ss.stopFrames = true;
      return window.__ss.frameDeltas.slice();
    }) : [];
    const medianFrameMs = medianFrame(frameDeltas);
    const closeMs = !SOFTWARE ? 100
      : medianFrameMs > 0 ? Math.min(closeCapMs(medianFrameMs), Math.max(100 * SLOW, 2 * medianFrameMs)) : CLOSE_FALLBACK_MS;
    await shot('blind-1-hit-closes-board');
    // Headless without a lock: the override recaptures play only when the game emits ui:pointerlock, so mode 'game' is the asked-back state.
    const blindInPlay = blind.locked || blind.resume || (headlessOverride && blind.mode === 'game');
    // The close is frame-driven (shell update -> syncSwapBoard): budget max(100 * SLOW, 2x median frame ms), capped.
    check('a hit in the window closes the board at once; the pointer is asked back (or CLICK TO RESUME)', aliveAfterHit && hp === 70 && blind.panel === null && blindInPlay && gap >= 0 && gap < closeMs, {
      panel: blind.panel, locked: blind.locked, resume: blind.resume, mode: blind.mode, msFromHitToClose: gap, gapFrom: stamps.hitAt > 0 ? 'event' : 'driver', closeMs, frameMs: Math.round(medianFrameMs), frameSamples: frameDeltas.length, hp,
    });
    await takePointer();
  }

  // ---- runout: the board left open while the window runs out: it closes with it ------------------------
  await dieAndRespawn();
  await waitPage(() => window.__unkneel.ctx.game.getSpawnSwap() > 0, Math.min(waitMs(2000), Math.max(1, swapLeftMs()))).catch(() => {});
  console.log(`runout: before L ${JSON.stringify(await page$.state())}`);
  if (!(await openBoardInWindow())) throw new Error('L did not open the loadout board inside the spawn swap window (runout)');
  await sleep(300);
  const before = (await page$.state()).note;
  await shot('runout-1-board-now');
  await waitPage(() => window.__unkneel.ctx.shell.getPanel() === null, SPAWN_SWAP_MS + waitMs(1500)).catch(() => {});
  await sleep(250);
  const after = await page$.state();
  await shot('runout-2-board-closed');
  const runoutInPlay = after.locked || after.resume || (headlessOverride && after.mode === 'game');
  check('the board counts the window down and closes with it, the pointer asked back (or CLICK TO RESUME)', /^Applies now · \d$/.test(before) && after.panel === null && runoutInPlay, {
    before, panel: after.panel, locked: after.locked, resume: after.resume, mode: after.mode,
  });
  await takePointer();

  // ---- resume: dead on the board until the hold's cap ------------------------------------------
  // The spawn at the cap closes the board and the HUD draws CLICK TO RESUME and the swap prompt on
  // that frame, but the prompt lives only inside the client's SPAWN_SWAP_MS window (CI 50506031738:
  // a sequential alive wait, then a resume-only wait whose 9 s scaled timeout outlives the 5 s
  // window, then a separate state sample read swap 0 / no chip / no resume). Capture the
  // side-by-side atomically inside the predicate (onboarding-check's pollCard pattern), armed
  // before the cap lands: the deadline spans cap + window + frame slack, the predicate's own
  // swap > 0 is the guard, and a timeout still fails loud on a fresh sample.
  // Two slow-frame hazards remain (CI 50580742053 fell to the second): a frame-stamped recorder
  // judges the painted frames themselves, so a coexistence lasting one frame pair is not lost
  // between polls; and closesOnSpawn rides the LOCAL_DIED/LOCAL_SPAWNED events inside snapshots,
  // which the net queue drops past 2 s of backlog (net/index.js MAX_QUEUED_FRAMES) before a slow
  // drain — the board then latches in syncSwapBoard and closes only at the window's end, asking
  // for the pointer lock (that run's fallback: locked true, swap 0, panel null) and no frame ever
  // paints resume beside the prompt. Restage the cap spawn (bounded, as openBoardInWindow's
  // windows) when no painted frame shows the side-by-side; the assertion itself is unchanged.
  await page.evaluate(() => {
    const R = (window.__capFrames = []);
    const C = (window.__capEvents = { died: 0, spawned: 0 });
    window.__unkneel.ctx.events.on('local:died', () => C.died++);
    window.__unkneel.ctx.events.on('local:spawned', () => C.spawned++);
    const tick = () => {
      const ctx = window.__unkneel.ctx;
      const g = ctx.game;
      const s = g.getLocalState();
      const chip = document.querySelector('.hud-weapon__swap');
      const note = document.querySelector('.sh-arsenal__note');
      R.push({
        frame: ctx.debug.frame.frame,
        alive: g.getLocalView().alive, weapons: s ? [...s.weapons] : null, swap: Math.round(g.getSpawnSwap()), panel: ctx.shell.getPanel(),
        locked: !!document.pointerLockElement, chip: chip && chip.classList.contains('is-on') ? chip.textContent : '',
        note: note && note.isConnected && note.offsetParent !== null ? note.textContent : '',
        resume: !!document.querySelector('.hud-resume.is-on'), mode: ctx.input.getMode(), device: ctx.input.getDevice?.(),
        status: document.querySelector('.hud-status.is-on')?.textContent || '',
      });
      if (R.length < 900 && !window.__capStop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  let capAttempts = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    capAttempts = attempt + 1;
    await dieAndRespawn({ hold: true });
    await sleep(300);
    await key('KeyL');
    await waitPage(() => window.__unkneel.ctx.shell.getPanel() === 'loadout', waitMs(8000));
    const capBase = await page.evaluate(() => {
      let dropped = null;
      try { dropped = window.__unkneel.exec('net.stats')?.dropped ?? null; } catch {}
      return { idx: window.__capFrames.length, dropped, died: window.__capEvents?.died ?? null, spawned: window.__capEvents?.spawned ?? null };
    });
    const fromIdx = capBase.idx;
    const capSeen = await waitPage(() => {
      const ctx = window.__unkneel.ctx;
      const g = ctx.game;
      const s = g.getLocalState();
      const chip = document.querySelector('.hud-weapon__swap');
      const note = document.querySelector('.sh-arsenal__note');
      const at = {
        alive: g.getLocalView().alive, weapons: s ? [...s.weapons] : null, swap: Math.round(g.getSpawnSwap()), panel: ctx.shell.getPanel(),
        locked: !!document.pointerLockElement, chip: chip && chip.classList.contains('is-on') ? chip.textContent : '',
        note: note && note.isConnected && note.offsetParent !== null ? note.textContent : '',
        resume: !!document.querySelector('.hud-resume.is-on'), mode: ctx.input.getMode(), device: ctx.input.getDevice?.(),
        status: document.querySelector('.hud-status.is-on')?.textContent || '',
      };
      return at.alive && at.panel === null && at.resume && at.swap > 0 && /Change loadout/.test(at.chip) ? at : false;
    }, RESPAWN_HOLD_MAX * 1000 + SPAWN_SWAP_MS + waitMs(3000)).then((h) => h.jsonValue(), () => null);
    const capFrames = await page.evaluate(() => window.__capFrames.slice());
    const painted = capFrames.slice(fromIdx).find((f) => f.alive && f.panel === null && f.resume && f.swap > 0 && /Change loadout/.test(f.chip)) || null;
    st = capSeen ?? painted ?? (await page$.state());
    if (capSeen || painted) break;
    const capNow = await page.evaluate(() => {
      let dropped = null, queued = null;
      try { const s = window.__unkneel.exec('net.stats'); dropped = s?.dropped ?? null; queued = s?.queued ?? null; } catch {}
      return { dropped, queued, died: window.__capEvents?.died ?? null, spawned: window.__capEvents?.spawned ?? null };
    }).catch(() => ({ dropped: null, queued: null, died: null, spawned: null }));
    const delta = (a, b) => (a === null || b === null ? null : b - a);
    console.log(`INFO resume attempt ${attempt + 1}: no painted frame shows CLICK TO RESUME beside the prompt; frames=${JSON.stringify(capFrames.slice(fromIdx))}; netDroppedDelta=${delta(capBase.dropped, capNow.dropped)} (dropped ${capBase.dropped}->${capNow.dropped}, queued=${capNow.queued}); localDiedDelta=${delta(capBase.died, capNow.died)} (${capBase.died}->${capNow.died}) localSpawnedDelta=${delta(capBase.spawned, capNow.spawned)} (${capBase.spawned}->${capNow.spawned}); restaging`);
  }
  await page.evaluate(() => (window.__capStop = true)).catch(() => {});
  await shot('resume-1-click-to-resume');
  check('spawned at the cap: CLICK TO RESUME and the prompt side by side', st.resume && /Change loadout/.test(st.chip), { ...st, attempts: capAttempts });

  check('no page errors', pageErrors.length === 0, { errors: pageErrors.slice(0, 5) });
} catch (err) {
  summary.failures.push(`error: ${err.message}`);
  await page.screenshot({ path: join(out, 'error.png'), timeout: SHOT_MS }).catch(() => {});
  console.log(`FAIL ${err.stack}`);
} finally {
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  await browser.close().catch(() => {});
  await server.close?.();
  console.log(summary.failures.length === 0 ? `ALL PASS${summary.skipped.length ? ` (skipped-in-headless: ${summary.skipped.length})` : ''}` : `FAILED: ${summary.failures.join(', ')}`);
  process.exit(summary.failures.length === 0 ? 0 : 1);
}
