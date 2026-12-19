// Real-browser check of the v4 screens (CONTRACT 7.1, 9.12, 9.13), on its own server in this process
// (never port 3000: the live game; never 3160: the owner's preview). Accounts on a temporary data dir
// (never the repo's data/), so challenges, the XP bar and the level emblem are real. Matches are ended
// from here, through the server object this script owns (as tools/match-flow-check.mjs does).
//   npx vite build && node tools/screens-v4-check.mjs [--port 3191] [--input mouse|keys|pad] [--headed]
//     [--video <dir>] [--shots <dir>] [--chrome <chrome.exe>] [--slow N]   (--video needs ffmpeg: FFMPEG= or the PATH)
// The walk: first visit -> Home; open Challenges; open Profile; PLAY -> a match (and, headed, the pointer
// taken; the pause menu's RESUME takes it back in one input); the match ends -> read the Debrief;
// PLAY AGAIN -> the next match; it ends -> MAIN MENU -> Home. Every press is counted (the click
// budgets: Home to a match 1, the Debrief to the next match 1, RESUME 1). --input picks how a player
// presses: the mouse (real clicks), the keys (Enter / arrows / Esc) or a pad (core/input.js's way: the
// d-pad and B as keydowns on the focused control, A as a click of it). Exits 1 on any failure.
import { bootToolServer } from './lib/bootServer.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { PHASE } from '../shared/constants.js';
import { endMatchNow } from './lib/endMatch.mjs';
import { flag } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';

const PORT = Number(flag(process.argv, 'port', 3191));
if (PORT === 3000 || PORT === 3160) throw new Error('never port 3000 (the live game) nor 3160 (the owner\'s preview)');
const INPUT = flag(process.argv, 'input', 'mouse');
const HEADED = process.argv.includes('--headed');
const VIDEO = flag(process.argv, 'video', '');
const SHOTS = flag(process.argv, 'shots', '');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = flag(process.argv, 'chrome', chromePath());
// A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on a frame: the frame-spanning page
// waits and the capture timeout scale there only (--slow, 3 by default on software; a GPU is unchanged).
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const SHOT_TIMEOUT = SOFTWARE ? 240000 * SLOW : 30000;

const results = [];
const budgets = {};
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
/** Wall-clock dwell or poll cadence (raw, not a frame-spanning budget). */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const dir of [VIDEO, SHOTS]) if (dir) mkdirSync(dir, { recursive: true });

const data = mkdtempSync(join(tmpdir(), 'unkneel-v4-check-'));
const accounts = await createAccountsFromEnv({ env: { DATA_DIR: data }, dataDir: data });
const server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist'), accounts: accounts });
const browser = await chromium.launch({
  executablePath,
  headless: !HEADED,
  args: HEADED ? ['--mute-audio', '--window-size=1366,860', ...glArgs()] : ['--headless=new', '--mute-audio', ...glArgs()],
});
const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
// Playwright's 30 s action timeout is a GPU figure: a software page answers late.
page.setDefaultTimeout(waitMs(30000));

/**
 * --video: the page's own frames (CDP screencast) to disk, encoded at the end by the system's ffmpeg
 * (FFMPEG, else ffmpeg on the PATH) into one film of the walk and one clip a part (boot, Home,
 * pause-resume, debrief), cut at the marks the walk sets.
 */
async function startRecording(dir) {
  const frames = join(dir, 'frames');
  mkdirSync(frames, { recursive: true });
  const cdp = await context.newCDPSession(page);
  const times = [];
  const marks = [];
  cdp.on('Page.screencastFrame', (fr) => {
    writeFileSync(join(frames, `f${String(times.length).padStart(5, '0')}.jpg`), Buffer.from(fr.data, 'base64'));
    times.push(fr.metadata.timestamp);
    cdp.send('Page.screencastFrameAck', { sessionId: fr.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 1366, maxHeight: 768, everyNthFrame: 1 });
  return {
    // A mark is a moment on the frames' own clock: a screencast frame's timestamp is when it was drawn,
    // in seconds since 1970 (the clock of Date.now()), while the frames reach this process late.
    mark: (name) => marks.push({ name, t: Date.now() / 1000 }),
    async stop() {
      await cdp.send('Page.stopScreencast').catch(() => {});
      if (times.length < 2) return [];
      const ff = process.env.FFMPEG || 'ffmpeg';
      const list = times.map((t, i) => `file 'frames/f${String(i).padStart(5, '0')}.jpg'\nduration ${Math.max(0.01, (times[i + 1] ?? t + 0.1) - t).toFixed(3)}`).join('\n');
      // The last frame named twice: the concat reader drops the last duration otherwise.
      writeFileSync(join(dir, 'frames.txt'), `${list}\nfile 'frames/f${String(times.length - 1).padStart(5, '0')}.jpg'\n`);
      const film = join(dir, 'walk.mp4');
      execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-fps_mode', 'vfr', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '24', 'walk.mp4'], { cwd: dir });
      const out = [film];
      const t0 = times[0];
      const end = times[times.length - 1] - t0;
      for (let i = 0; i < marks.length; i++) {
        const a = Math.max(0, marks[i].t - t0);
        const b = Math.min(end, i + 1 < marks.length ? marks[i + 1].t - t0 : end);
        if (!(b > a)) continue;
        const clip = join(dir, `${String(i + 1).padStart(2, '0')}-${marks[i].name}.mp4`);
        execFileSync(ff, ['-y', '-loglevel', 'error', '-ss', a.toFixed(2), '-to', b.toFixed(2), '-i', film, '-c:v', 'libx264', '-crf', '24', '-pix_fmt', 'yuv420p', clip]);
        out.push(clip);
      }
      rmSync(frames, { recursive: true, force: true });
      rmSync(join(dir, 'frames.txt'), { force: true });
      return out;
    },
  };
}
const rec = VIDEO ? await startRecording(VIDEO) : null;
const mark = (name) => rec?.mark(name);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// The 40 Hz screen check would toast over the run (headless frame pacing): it has been seen.
await page.addInitScript(() => {
  try {
    localStorage.setItem('bl.refreshHintShown', String(Date.now()));
  } catch {
    // no storage
  }
});

const state = () => page.evaluate(() => window.__unkneel?.ctx?.app?.getState?.());
const waitState = (list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__unkneel?.ctx?.app?.getState?.()), list, { timeout: waitMs(timeout), polling: 100 });
// Evidence stills only: a PNG is never read back, so a capture that times out is reported, not fatal.
const shot = async (name) => {
  if (!SHOTS) return;
  try {
    await page.screenshot({ path: resolve(SHOTS, `${name}.png`), timeout: SHOT_TIMEOUT });
  } catch (err) {
    console.log(`shot ${name}: missed (${err.message})`);
  }
};
const focusedId = () => page.evaluate(() => document.activeElement?.dataset?.id || document.activeElement?.className || '');
const locked = () => page.evaluate(() => document.pointerLockElement === document.querySelector('canvas#gl'));
/** Visible solid fills on the screen: the one next action. */
const fills = () => page.evaluate(() => [...document.querySelectorAll('#layer-shell .sh-fill')].filter((b) => b.offsetParent !== null).length);

/** One press of a control, the way the chosen input makes it. Returns how many inputs it took. */
async function press(selector, how = INPUT) {
  if (how === 'mouse') {
    await page.click(selector);
    return 1;
  }
  // Keys and a pad reach the control by its focus, as the screen's own walk would.
  await page.evaluate((s) => document.querySelector(s)?.focus(), selector);
  if (how === 'keys') await page.keyboard.press('Enter');
  else await page.evaluate(() => document.activeElement?.click());
  return 1;
}
/** Back out of a dialog: the mouse on its close, a key's Esc, a pad's B. */
async function back(closeSelector) {
  if (INPUT === 'mouse') await page.click(closeSelector);
  else if (INPUT === 'keys') await page.keyboard.press('Escape');
  else await page.evaluate(() => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })));
}

/** End the room's running match from the server side, once it is live. */
async function endMatch() {
  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  for (let i = 0; i < 300; i++) {
    const room = server.rooms.get(code);
    if (room?.match && room.match.phase === PHASE.LIVE) {
      endMatchNow(room.match);
      return;
    }
    await sleep(100);
  }
  throw new Error(`room ${code}: the match never went live`);
}

try {
  // ----------------------------------------------------------------- boot ---
  const t0 = Date.now();
  mark('boot');
  await page.goto(`http://127.0.0.1:${PORT}/?quality=low&mute=1`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(180000) });
  check('first visit: the boot lands on Home', true, `${Date.now() - t0} ms to Home`);
  await page.waitForFunction(() => !document.getElementById('boot-splash'), null, { timeout: waitMs(5000) });
  check('the splash is gone once it lands (no black flash, no stage words)', true);
  mark('home');
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(60000) });
  await page.waitForFunction(() => window.__unkneel.ctx.game?.getProfile?.(), null, { timeout: waitMs(20000) }).catch(() => {});
  await sleep(800);
  await shot('home');
  const home = await page.evaluate(() => {
    const root = document.querySelector('.sh-home');
    // The pull line is sanctioned by 9.12 ("1,240 XP to Crimson camo"): read Home without it.
    const pull = root?.querySelector('.sh-home__pull')?.innerText || '\u0000';
    return {
      buttons: [...document.querySelectorAll('.sh-home button')].filter((b) => b.offsetParent !== null).map((b) => b.dataset.id),
      logo: !!document.querySelector('.sh-home .sh-logo'),
      text: (root?.innerText || '').replace(pull, ''),
    };
  });
  check('Home: nine buttons (PLAY, its mode tag, four tiles, the squad chip, the profile chip, the gear) and the logo', home.logo && JSON.stringify(home.buttons) === JSON.stringify(['play', 'modes', 'loadout', 'challenges', 'private', 'training', 'squad', 'profile', 'settings']), home.buttons.join(','));
  check('Home: PLAY is the one filled control', (await fills()) === 1);
  const kicker = /up to 12|\bXP\b|\[Enter\]|\d+ ms|v\d+\.\d/i.exec(home.text);
  check('Home: no kicker, no sentences, no XP outside the pull line, no hints, no ping, no version', !kicker, `${kicker ? `"${kicker[0]}" in ` : ''}${home.text.replace(/\s+/g, ' ').slice(0, 120)}`);
  check(`${INPUT}: the screen opens on PLAY`, (await focusedId()) === 'play', await focusedId());

  // -------------------------------------------------------- challenges ---
  budgets.challenges = await press('[data-id="challenges"]');
  await page.waitForSelector('.sh-modal--challenges .sh-chl__row', { timeout: waitMs(5000) });
  check('Challenges: today\'s, in one press', budgets.challenges === 1);
  await shot('challenges');
  await back('.sh-modal--challenges .sh-dialog__close');
  await page.waitForFunction(() => !document.querySelector('.sh-modal--challenges'), null, { timeout: waitMs(5000) });
  // ------------------------------------------------------------ profile ---
  await press('[data-id="profile"]');
  await page.waitForSelector('.sh-prof__col', { timeout: waitMs(5000) });
  check('Profile: the chip opens it', true);
  await shot('profile');
  await back('.sh-v3__foot');
  await page.waitForFunction(() => !document.querySelector('.sh-prof__col'), null, { timeout: waitMs(5000) });
  await sleep(300);

  // --------------------------------------------------------------- PLAY ---
  // --shots: hold the Quick Play request a moment so FINDING MATCH can be pictured (the screenshot only).
  if (SHOTS) {
    await page.evaluate(() => {
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function hold(data) {
        if (typeof data === 'string' && data.includes('"quickPlay"') && !window.__heldOnce) {
          window.__heldOnce = true;
          setTimeout(() => send.call(this, data), 1500);
          return undefined;
        }
        return send.call(this, data);
      };
    });
  }
  let inputs = 0;
  if (INPUT === 'mouse') inputs += await press('[data-id="play"]');
  else {
    await page.evaluate(() => document.querySelector('[data-id="play"]').focus());
    if (INPUT === 'keys') await page.keyboard.press('Enter');
    else await page.evaluate(() => document.activeElement.click());
    inputs += 1;
  }
  if (SHOTS) {
    await sleep(500);
    await shot('home-finding');
    await waitState(['loading', 'preround', 'live']);
    if ((await state()) === 'loading') {
      await sleep(400);
      await shot('loading');
    }
  }
  await waitState(['preround', 'live']);
  budgets.homeToMatch = inputs;
  if (SHOTS) {
    await sleep(600);
    await shot('preround');
  }
  check('Home -> in a match: one press', inputs === 1, `${inputs}`);
  if (HEADED && INPUT !== 'pad') {
    await sleep(400);
    let inControl = await locked();
    let extra = 0;
    if (!inControl) {
      // The load outlived the press's activation: the one click on the match.
      await page.waitForFunction((live) => window.__unkneel.ctx.game.getPhase?.() === live, PHASE.LIVE, { timeout: waitMs(30000) }).catch(() => {});
      await page.mouse.click(683, 420);
      extra = 1;
      await sleep(500);
      inControl = await locked();
    }
    budgets.homeToControl = inputs + extra;
    check('Home -> in control (the pointer taken)', inControl, `${inputs + extra} input(s)`);
    // Pause, and RESUME in one input.
    mark('pause-resume');
    await page.evaluate(() => document.exitPointerLock());
    await page.waitForFunction(() => window.__unkneel.ctx.shell.getPanel?.() === 'pause', null, { timeout: waitMs(5000) });
    await shot('pause');
    // On film the pause is held long enough to be seen (the press itself is the same one).
    if (VIDEO) await sleep(1500);
    const box = await page.evaluate(() => {
      const r = document.querySelector('.sh-pause__item')?.getBoundingClientRect();
      return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
    await page.mouse.click(box.x, box.y);
    let at = -1;
    for (let t = 0; t < 2500; t += 100) {
      await sleep(100);
      if (await locked()) {
        at = t + 100;
        break;
      }
    }
    budgets.resume = at >= 0 ? 1 : 2;
    check('Pause -> RESUME: one input, the pointer taken back', at >= 0, at >= 0 ? `locked after ${at} ms` : 'not locked in 2.5 s');
    if (VIDEO) await sleep(1500);
  }
  await endMatch();
  await waitState(['postmatch'], 60000);
  mark('debrief');

  // ----------------------------------------------------------- Debrief ---
  await sleep(200);
  check('Debrief: the main button has the focus from the first frame', (await page.evaluate(() => document.activeElement?.classList.contains('sh-post__again'))));
  // The XP fill lasts at least 600 ms (DEBRIEF.MIN_FILL_MS, rewardTimeline.js) unless skipped (reduced motion, player skip) or a viewer seek to the end (uiSeek=end; a numeric uiSeek freezes mid-fill), and a software page starves the frames: wait for the settle, don't time it.
  await page.waitForFunction(() => document.querySelector('.sh-post')?.dataset.phase === 'rest', null, { timeout: waitMs(5000), polling: 250 }).catch(() => {});
  // 'rest' is not terminal across progress arrivals: updateRewards sets it with no progress once the
  // pending window passes, then a late/replacement progress startFills and paintXp flips it back to
  // 'xp' (within one fill it is final). Read the settled state now, before the shot: a capture may
  // take up to SHOT_TIMEOUT (720 s on a software runner) and straddle that restart into a spurious FAIL.
  const debrief = await page.evaluate(() => ({
    outcome: document.querySelector('.sh-post__banner')?.textContent,
    line: document.querySelector('.sh-post__line')?.textContent,
    figs: [...document.querySelectorAll('.sh-post__fig')].map((f) => f.innerText.replace(/\s+/g, ' ')),
    menu: [...document.querySelectorAll('.sh-post__menu button')].filter((b) => b.offsetParent !== null).map((b) => b.querySelector('.sh-fill__label, .sh-tile__label').textContent),
    phase: document.querySelector('.sh-post')?.dataset.phase,
    text: document.querySelector('.sh-post__col')?.innerText || '',
  }));
  await shot('debrief');
  check('Debrief: the outcome, one score line, three numbers', !!debrief.outcome && !!debrief.line && debrief.figs.length === 3, `${debrief.outcome} | ${debrief.line} | ${debrief.figs.join(' / ')}`);
  check('Debrief: PLAY AGAIN, SCOREBOARD, MAIN MENU', JSON.stringify(debrief.menu) === JSON.stringify(['Play again', 'Scoreboard', 'Main menu']), debrief.menu.join(', '));
  check('Debrief: one filled control', (await fills()) === 1);
  check('Debrief: settled, nothing counting down', debrief.phase === 'rest' && !/\bin \d|\d+ ?s\b|Lobby/.test(debrief.text), debrief.phase);
  // The Match report on the right (CONTRACT 9.12): SCOREBOARD shows its SCOREBOARD tab; it never closes.
  const boardTab = () => page.evaluate(() => {
    const el = document.querySelector('.sh-rp__board');
    const tab = document.querySelector('.sh-rp__tab[aria-selected="true"]')?.dataset.tab;
    return !!el && el.offsetParent !== null && tab === 'board';
  });
  await press('.sh-post__boardbtn');
  await sleep(300);
  check('Debrief: SCOREBOARD in one press (the report\'s SCOREBOARD tab)', await boardTab());
  await shot('debrief-board');
  await back('.sh-post__boardbtn');
  await sleep(300);
  check('Debrief: the report never closes (a back leaves it on its tab)', await boardTab());
  const before = await state();
  await sleep(4000);
  check('Debrief: nothing moves the player on (4 s later)', (await state()) === before && before === 'postmatch');

  // -------------------------------------------------------- PLAY AGAIN ---
  mark('next-match');
  const again = await press('.sh-post__again');
  await waitState(['preround', 'live'], 120000);
  budgets.debriefToMatch = again;
  check('Debrief -> the next match: one press', again === 1);
  await endMatch();
  await waitState(['postmatch'], 60000);
  await sleep(1000);
  await press('.sh-post__leave');
  await waitState(['menu'], 30000);
  check('MAIN MENU lands on Home', (await state()) === 'menu');
} catch (err) {
  check('the walk ran to the end', false, err.message);
} finally {
  if (rec) {
    try {
      for (const file of await rec.stop()) console.log('video:', file);
    } catch (err) {
      console.log('video: not encoded', err.message);
    }
  }
  await context.close();
  await browser.close();
  await server.close();
  accounts.close?.();
  try {
    rmSync(data, { recursive: true, force: true });
  } catch {
    // the store may still hold its file for a moment
  }
}
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(`budgets (${INPUT}${HEADED ? ', headed' : ''}): ${JSON.stringify(budgets)}`);
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
