// Real-browser check of a brand-new player's first session (CONTRACT 6.1 guided match, 6.7 skill
// rating, 9.12 first session, 9.13 Guide), on its own server in this process with a fresh DATA_DIR
// (never port 3000: the live game; never 3100: the owner's preview). Headless by default; a window
// with --headed.
//   npx vite build && node tools/onboarding-check.mjs [--port 3157] [--headed] [--chrome <exe>] [--shots <dir>] [--slow 3]
// Home (PLAY's one pulse) -> PLAY -> the guided match (the server's room: guided, recruit bots only)
// -> each prompt as it comes, screenshotted, then done with the real keys and mouse (the input
// layer's dev override only when Chrome grants no pointer lock: a window without the focus) -> Pause
// with SKIP TIPS -> the Scoreboard prompt -> a death: the death card's loadout line alone, no prompt
// over it (dealt by this script through the server object it owns, nothing a client can reach) -> the
// match ended (also from here)
// -> the Debrief's line (by the kills) -> Home's Training line -> a second PLAY that is not guided.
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
import { endMatchNow } from './lib/endMatch.mjs';
import { readyLine, roughMatch, landedHits } from '../client/src/ui/onboarding.js';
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
const SLOW = Number(flag(process.argv, 'slow', '1')) || 1;
// Software WebGL (a GPU-less CI runner draws through SwiftShader): frames cost seconds, so the waits the
// Guide's frame counters quantize scale there only (GPU unchanged). At --slow 3 (ci.yml): prompt 120 s,
// gone 24 s, look 18 s, a hold 60 s.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const PROMPT_MS = SOFTWARE ? 40000 * SLOW : 30000;
const GONE_MS = SOFTWARE ? 8000 * SLOW : 8000;
const LOOK_MS = SOFTWARE ? 6000 * SLOW : 6000;
const HOLD_MS = SOFTWARE ? 20000 * SLOW : 8000;
// A software WebGL runner can spend seconds on one frame under load; a picture is not a game assertion.
const SHOT_TIMEOUT = SOFTWARE ? 240000 : 30000;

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
  const waitState = (list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__unkneel.ctx.app.getState()), list, { timeout, polling: 100 });
  const prompt = () => page.evaluate(() => {
    const el = document.querySelector('.hud-guide');
    if (!el || !el.classList.contains('is-on')) return '';
    // The words as read: each key cap and word apart ("[R] RELOAD" on screen reads "R Reload").
    return [...el.querySelectorAll('.hud-key, .hud-guide__text')].map((n) => n.textContent.trim()).join(' ');
  });
  const waitPrompt = async (re, timeout = PROMPT_MS) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const p = await prompt();
      if (re.test(p) && !(await page.evaluate(() => document.querySelector('.hud-guide')?.classList.contains('is-done')))) return p;
      await sleep(100);
    }
    return '';
  };
  const waitGone = async (timeout = GONE_MS) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const done = await page.evaluate(() => {
        const el = document.querySelector('.hud-guide');
        return !el.classList.contains('is-on') || el.classList.contains('is-done');
      });
      if (done) return true;
      await sleep(50);
    }
    return false;
  };
  /** Held until the Guide's done set includes the action (hud.guide): a busy machine draws fewer frames. */
  const guideDid = (action, timeout = HOLD_MS) => page.waitForFunction((a) => {
    const d = window.__unkneel?.exec?.('hud.guide');
    return !!d?.done?.includes(a);
  }, action, { timeout, polling: 100 }).catch(() => {});
  const holdKeys = async (keys, action) => {
    for (const k of keys) await page.keyboard.down(k);
    await guideDid(action);
    for (const k of keys) await page.keyboard.up(k);
  };
  const holdBits = async (bits, action) => {
    await page.evaluate((b) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: b, dx: 0, dy: 0, slot: -1 })), bits);
    await guideDid(action);
    await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
  };
  const roomOfPage = () => page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  const me = async () => {
    const code = await roomOfPage();
    const room = rooms.get(code);
    const id = await page.evaluate(() => window.__unkneel.ctx.game.getLocalId());
    return { room, match: room?.match, mp: room?.match?.players.get(id) };
  };

  // ------------------------------------------------------------------- Home ---
  await page.goto(`http://127.0.0.1:${PORT}/?quality=low&mute=1`, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: 180000, polling: 250 });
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
  check('PLAY: a guided match (server)', !!first.match?.guided);
  const tiers = [...first.match.players.values()].filter((p) => p.room.isBot).map((p) => p.botDifficulty);
  check('against bots only, all recruit', tiers.length === 7 && tiers.every((t) => t === 'recruit') && first.room.humanCount() === 1, tiers.join(','));
  await sleep(1500);
  await shot('preround-controls-card');

  // The pointer lock: real keys and mouse when Chrome grants it (a focused window); else the dev override.
  let locked = false;
  for (let i = 0; i < 8 && !locked; i++) {
    await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
    await sleep(300);
    locked = await page.evaluate(() => !!document.pointerLockElement);
    if (!locked) await sleep(500);
  }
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
  await page.waitForFunction(() => window.__unkneel.ctx.game.getPhase() === 2, null, { timeout: 30000, polling: 100 });

  const step = async (n, name, re, act) => {
    const p = await waitPrompt(re);
    if (p) await shot(`prompt-${String(n).padStart(2, '0')}-${name}`);
    const why = p ? '' : JSON.stringify(await page.evaluate(() => window.__unkneel.exec('hud.guide')));
    check(`prompt ${n}: ${name}`, !!p, p || `never showed: ${why}`);
    if (!p) return;
    await act();
    const gone = await waitGone();
    check(`  ...and it goes once done`, gone);
  };

  await step(1, 'move', /Move$/, async () => {
    if (locked) await holdKeys(['KeyW'], 'move');
    else await holdBits(BUTTON.FORWARD, 'move');
  });
  await step(2, 'look', /Look around$/, async () => {
    if (locked) {
      for (let i = 0; i < 40; i++) await page.mouse.move(VIEW.width / 2 + ((i % 20) - 10) * 12, VIEW.height / 2, { steps: 2 });
    }
    await sleep(300);
    if (await page.evaluate(() => document.querySelector('.hud-guide').classList.contains('is-done'))) return;
    console.log('      (synthetic mouse moves did not turn the view under the lock: the override turns it)');
    // Per frame: held until the Guide has seen the turn (a busy machine draws fewer frames).
    await page.evaluate(() => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 25, dy: 0, slot: -1 })));
    await guideDid('look', LOOK_MS);
    await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
  });
  await step(3, 'fire', /Fire$/, () => mouse('left', 150, BUTTON.FIRE));
  await step(4, 'aim down sights', /Aim down sights$/, () => mouse('right', 700, BUTTON.ADS));
  // Spend over 40 % of the magazine: the Reload prompt is for a partly spent one.
  await mouse('left', 1500, BUTTON.FIRE);
  await step(5, 'reload', /Reload$/, () => press('KeyR', 120, BUTTON.RELOAD));
  await sleep(2500);
  await step(6, 'sprint and crouch', /Sprint.*Crouch$/, async () => {
    if (locked) {
      await holdKeys(['KeyW', 'ShiftLeft'], 'sprint');
      await holdKeys(['KeyC'], 'crouch');
    } else {
      await holdBits(BUTTON.FORWARD | BUTTON.SPRINT, 'sprint');
      await holdBits(BUTTON.CROUCH, 'crouch');
    }
  });
  await step(7, 'sidearm', /Switch to sidearm$/, async () => {
    if (locked) await press('Digit2', 120);
    else {
      await page.evaluate(() => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: 1 })));
      await sleep(800);
      await page.evaluate(() => window.__unkneel.ctx.input.setOverride(null));
    }
  });
  await step(8, 'frag', /Throw a frag$/, () => press('KeyG', 300, BUTTON.LETHAL));

  // Pause while the Scoreboard prompt is still to come: SKIP TIPS is offered.
  // (A synthetic Esc under the pointer lock only ends the lock in Chrome: the shell opens the Pause, as Esc does.)
  await page.evaluate(() => window.__unkneel.ctx.shell.openPanel('pause'));
  await page.waitForFunction(() => window.__unkneel.ctx.shell.getPanel?.() === 'pause', null, { timeout: 5000, polling: 100 }).catch(() => {});
  await sleep(500);
  const pauseWords = await page.evaluate(() => [...document.querySelectorAll('.sh-pause__item')].map((b) => b.textContent.trim()));
  await shot('pause-skip-tips');
  check('Pause offers SKIP TIPS while tips are pending', pauseWords.includes('Skip tips'), pauseWords.join(' | '));
  await page.evaluate(() => window.__unkneel.ctx.shell.closeAll());
  await sleep(1300);
  locked = false;
  for (let i = 0; i < 8 && !locked; i++) {
    await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
    await sleep(300);
    locked = await page.evaluate(() => !!document.pointerLockElement);
    if (!locked) await sleep(600);
  }

  // Forty seconds into the round: the Scoreboard prompt (it may be up already).
  await step(9, 'scoreboard', /Scoreboard$/, async () => {
    if (locked) await press('Tab', 700);
    else await page.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: true }));
  });

  // A death (dealt here, through the server): the death card's own loadout line, and no prompt over it
  // (firstrun-1: the guide's "[L] CHANGE LOADOUT" over the card's said it twice).
  {
    const { match, mp } = await me();
    const bot = [...match.players.values()].find((p) => p.room.isBot && p.room.team !== mp.room.team);
    killPlayer(match, mp, bot.id, 'kr7', false, mp.state.x, mp.state.y, mp.state.z);
  }
  await sleep(2500);
  const dead = await page.evaluate(() => ({
    guide: !!document.querySelector('.hud-guide.is-on'),
    card: document.querySelector('.hud-death__loadout')?.textContent || '',
  }));
  await shot('dead-death-card');
  check('dead: one loadout line, the death card\'s; no prompt over it', !dead.guide && /loadout/i.test(dead.card), JSON.stringify(dead));
  await page.keyboard.press('KeyL');
  await sleep(900);
  if ((await page.evaluate(() => window.__unkneel.ctx.shell.getPanel?.())) !== 'loadout') await page.evaluate(() => window.__unkneel.ctx.events.emit('ui:openpanel', { panel: 'loadout' }));
  await sleep(800);
  await shot('loadout-from-death');
  await page.evaluate(() => window.__unkneel.ctx.shell.closeAll());
  await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: 20000, polling: 250 }).catch(() => {});
  await sleep(1300);
  locked = false;
  for (let i = 0; i < 8 && !locked; i++) {
    await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
    await sleep(300);
    locked = await page.evaluate(() => !!document.pointerLockElement);
    if (!locked) await sleep(600);
  }
  check('every prompt taught: nothing is left on screen', !(await page.evaluate(() => document.querySelector('.hud-guide.is-on:not(.is-done)'))));

  // ------------------------------------------------------------ the Debrief ---
  {
    const { match } = await me();
    match.liveStartedAt -= 130000;
    for (const p of match.players.values()) p.joinedAt -= 130000;
    endMatchNow(match, 50);
  }
  await waitState(['postmatch'], 30000);
  await page.waitForFunction(() => !!window.__unkneel.ctx.game.getProgress?.(), null, { timeout: 15000, polling: 250 }).catch(() => {});
  await sleep(3200);
  const ready = await page.evaluate(() => {
    const el = document.querySelector('.sh-post__ready');
    return el && !el.hidden ? el.textContent : '';
  });
  await shot('debrief-ready-line');
  const mine = await page.evaluate(() => {
    const r = window.__unkneel.ctx.game.getResult();
    return { mode: r.mode, row: r.rows.find((x) => x.id === window.__unkneel.ctx.game.getLocalId()) || null };
  });
  const kills = landedHits(mine.row, mine.mode);
  const deaths = mine.row ? mine.row.deaths : 0;
  // The line by the result (polish 2, firstrun-1): "You're ready" after a hit landed, "Next match has other
  // players." after a rough match, the honest warm-up line after none.
  check(`Debrief: the line for ${kills} hit(s) landed, ${deaths} death(s)`, ready === readyLine(kills, deaths), ready);
  const row = accounts.store.getByGuest(accounts.store.db.prepare('SELECT guest_id FROM profiles ORDER BY id DESC LIMIT 1').get().guest_id);
  check('the guided match counted and moved the hidden rating', row.matches === 1 && row.ratedMatches === 1 && row.rating !== 700, `rating ${row.rating.toFixed(0)}, rd ${row.ratingRd.toFixed(0)}`);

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

  // A second PLAY: an ordinary matchmade match, bots from the rating.
  await page.click('[data-id="play"]');
  await waitState(['preround', 'live']);
  const second = await me();
  const tiers2 = [...second.match.players.values()].filter((p) => p.room.isBot).map((p) => p.botDifficulty);
  check('the second PLAY is not guided', second.match.guided === false && second.match.matchmade === true, tiers2.join(','));
  await sleep(2500);
  await page.waitForFunction(() => window.__unkneel.ctx.game.getPhase() === 2, null, { timeout: 30000, polling: 100 }).catch(() => {});
  await sleep(4000);
  check('and teaches nothing', (await prompt()) === '');
  await shot('second-match-no-prompts');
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
