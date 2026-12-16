// Real-Chrome check of ux-3 (the owner's notes of 2026-11-22), on its own server in this process with
// the accounts on a fresh, temporary DATA_DIR (never port 3000: the live game; never 3100: the owner's
// preview; never the checkout's data/). Matches are ended and stats credited from here, through the
// server object this script owns (nothing a client can reach).
//   npx vite build && node tools/ux-3-check.mjs [--port 3173] [--headless] [--only steady,loadout,report]
//     [--shots <dir>] [--video <dir>] [--dist <dir>] [--chrome <chrome.exe>]
// - steady: a fresh guest is on Steady; a browser that stored Classic before settings version 4 is moved
//   to Steady once (the record rewritten); a Classic picked after that survives a reload.
// - loadout: Home's LOADOUT, then the numbers beside the bars of the gun in use (visible, inside the
//   window), the Longbow hovered with a real mouse (its numbers and the difference in green / red), DETAILS.
// - report: a guided first match ended with stats credited: the Match report (CONTRACT 9.12) on the right,
//   SUMMARY coming in (the K / D / A count, the grid cell by cell, the honours) and then standing, complete,
//   never moving on; the first Debrief's line beside it (--video records it). A second match: SCOREBOARD
//   clicked on the Debrief's first frame shows the report's SCOREBOARD tab at once. A third: a key 1.5 s in
//   ends SUMMARY's entrance (one in its first moments does not).
// Prints PASS / FAIL lines; exits 1 on a failure.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { PHASE } from '../shared/constants.js';
import { endMatchNow } from './lib/endMatch.mjs';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const PORT = Number(arg('port', 3173));
if (PORT === 3000 || PORT === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = arg('shots', '');
const VIDEO = arg('video', '');
const DIST = path.resolve(arg('dist', path.resolve(ROOT, 'dist')));
const ONLY = new Set(String(arg('only', 'steady,loadout,report')).split(','));
const HEADED = !process.argv.includes('--headless');
const executablePath = arg('chrome', process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
const VIEW = { width: 1366, height: 768 };
const SETTINGS_KEY = 'unkneel.settings.v1';

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
if (VIDEO) fs.mkdirSync(VIDEO, { recursive: true });

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unkneel-ux3-'));
const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
const server = await startServer({ port: PORT, distDir: DIST, quiet: true, accounts, host: '127.0.0.1' });
const rooms = server.rooms;
const browser = await chromium.launch({
  executablePath,
  headless: !HEADED,
  args: [
    ...(HEADED ? [] : ['--headless=new']), '--use-angle=d3d11', '--enable-gpu', '--mute-audio', `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});
const errors = [];

async function openPage(label, init = null) {
  const context = await browser.newContext({ viewport: VIEW });
  if (init) await context.addInitScript(init.fn, init.arg);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/?mute=1&quality=low`);
  return page;
}
async function toHome(page) {
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: 180000 });
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: 60000 });
  await page.waitForFunction(() => !!window.__unkneel.ctx.game?.getProfile?.(), null, { timeout: 30000 }).catch(() => {});
}
const waitState = (page, list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__unkneel.ctx.app.getState()), list, { timeout, polling: 'raf' });
const roomOf = (page) => page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
const shot = async (page, name) => SHOTS && page.screenshot({ path: path.resolve(SHOTS, `${name}.png`) });
async function centre(page, sel) {
  return page.evaluate((s) => {
    const el = [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, sel);
}
async function press(page, sel) {
  const at = await centre(page, sel);
  if (!at) throw new Error(`nothing to press: ${sel}`);
  await page.mouse.click(at.x, at.y);
}
async function playToLive(page) {
  await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: 30000 });
  await press(page, '[data-id="play"]');
  await waitState(page, ['preround', 'live']);
  const code = await roomOf(page);
  for (let i = 0; i < 600; i++) {
    if (rooms.get(code)?.match?.phase === PHASE.LIVE) break;
    await sleep(100);
  }
  await waitState(page, ['live'], 60000);
}
async function me(page) {
  const room = rooms.get(await roomOf(page));
  const id = await page.evaluate(() => window.__unkneel.ctx.game.getLocalId());
  return { match: room?.match, mp: room?.match?.players.get(id) };
}
/** Stats credited on the server, then the match ended by its clock with time enough behind it to count. */
async function endMatch(page, stats = {}) {
  const { match, mp } = await me(page);
  mp.score.kills = stats.kills ?? 7;
  mp.score.assists = stats.assists ?? 2;
  mp.score.score = stats.score ?? 5000;
  mp.headshots = stats.headshots ?? 3;
  mp.bestStreak = stats.bestStreak ?? 5;
  mp.shots = stats.shots ?? 120;
  mp.shotsHit = stats.hits ?? 41;
  match.liveStartedAt -= 130000;
  for (const p of match.players.values()) p.joinedAt -= 130000;
  endMatchNow(match, 50);
}
/** What the Debrief's right side, the Match report (CONTRACT 9.12), is doing now. */
const right = (page) => page.evaluate(() => {
  const vis = (s) => {
    const el = document.querySelector(s);
    return !!el && el.offsetParent !== null;
  };
  const text = (el) => el?.textContent?.trim() || '';
  return {
    report: vis('.sh-post__report') && vis('.sh-rp'),
    tab: document.querySelector('.sh-rp__tab[aria-selected="true"]')?.dataset.tab || '',
    board: vis('.sh-rp__board'),
    playing: !!document.querySelector('.sh-rp.is-playing'),
    kda: [...document.querySelectorAll('.sh-rp__fig')].map((f) => `${f.dataset.key}=${text(f.querySelector('.sh-rp__big'))}`),
    stats: [...document.querySelectorAll('.sh-rp__cell.is-in')].map((c) => `${c.dataset.key}=${text(c.querySelector('.sh-rp__val'))}`),
    honours: [...document.querySelectorAll('.sh-rp__honour.is-in')].map((m) => text(m)),
    focus: document.activeElement?.textContent?.trim() || '',
    ready: (() => {
      const el = document.querySelector('.sh-post__ready');
      return el && !el.hidden ? el.textContent : '';
    })(),
  };
});

/** Chrome's screencast frames, encoded by the system's ffmpeg to an MP4 when it stops. */
async function recorder(page, name) {
  const cdp = await page.context().newCDPSession(page);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ux3-rec-'));
  const frames = [];
  let stopped = false;
  cdp.on('Page.screencastFrame', (f) => {
    if (stopped) return;
    const file = path.join(dir, `${String(frames.length).padStart(5, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    frames.push({ file, t: f.metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1 });
  return async () => {
    await cdp.send('Page.stopScreencast').catch(() => {});
    await sleep(200);
    stopped = true;
    await cdp.detach().catch(() => {});
    if (frames.length < 2) return '';
    const lines = ['ffconcat version 1.0'];
    frames.forEach((f, i) => {
      const next = frames[i + 1] ? frames[i + 1].t : f.t + 1;
      lines.push(`file '${f.file.replace(/\\/g, '/')}'`, `duration ${Math.max(0.01, next - f.t).toFixed(3)}`);
    });
    lines.push(`file '${frames.at(-1).file.replace(/\\/g, '/')}'`);
    const list = path.join(dir, 'frames.txt');
    fs.writeFileSync(list, `${lines.join('\n')}\n`);
    const out = path.join(VIDEO, `${name}.mp4`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '22', '-movflags', '+faststart', out]);
    fs.rmSync(dir, { recursive: true, force: true });
    return out;
  };
}

try {
  // ------------------------------------------------------------- steady ---
  if (ONLY.has('steady')) {
    const page = await openPage('steady-fresh');
    await toHome(page);
    const feel = await page.evaluate(() => window.__unkneel.ctx.settings.get('aimFeel'));
    check('steady: a fresh guest is on Steady', feel === 'steady', feel);
    await page.context().close();

    // A browser that stored Classic (F8's last flip) before settings version 4: written once only.
    const old = { fn: ([key, rec]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, rec); }, arg: [SETTINGS_KEY, JSON.stringify({ aimFeel: 'classic', sensitivity: 2.5, _v: 3 })] };
    const page2 = await openPage('steady-migrate', old);
    await toHome(page2);
    const moved = await page2.evaluate((k) => ({ feel: window.__unkneel.ctx.settings.get('aimFeel'), sens: window.__unkneel.ctx.settings.get('sensitivity'), stored: JSON.parse(localStorage.getItem(k)) }), SETTINGS_KEY);
    check('steady: a Classic stored before the migration is Steady once, the record rewritten (version 4), the rest kept', moved.feel === 'steady' && moved.stored._v === 4 && moved.stored.aimFeel === 'steady' && moved.sens === 2.5, JSON.stringify({ feel: moved.feel, v: moved.stored._v, sens: moved.sens }));
    await page2.evaluate(() => {
      window.__unkneel.ctx.events.emit('ui:setsetting', { key: 'aimFeel', value: 'classic' });
      window.__unkneel.ctx.settings.flush();
    });
    await page2.reload();
    await toHome(page2);
    const kept = await page2.evaluate(() => window.__unkneel.ctx.settings.get('aimFeel'));
    check('steady: a Classic picked after the migration survives a reload', kept === 'classic', kept);
    await page2.context().close();
  }

  // ------------------------------------------------------------ loadout ---
  if (ONLY.has('loadout')) {
    const page = await openPage('loadout');
    await toHome(page);
    await press(page, '.sh-home__tile--loadout');
    await page.waitForSelector('.sh-card[data-id="longbow"]', { state: 'visible', timeout: 15000 });
    await sleep(900);
    const read = () => page.evaluate(() => [...document.querySelectorAll('.sh-bar')].map((b) => {
      const v = b.querySelector('.sh-bar__value');
      const d = b.querySelector('.sh-bar__delta');
      const r = v.getBoundingClientRect();
      return { stat: b.dataset.stat, value: v.textContent, delta: d.textContent, sign: d.dataset.sign, color: getComputedStyle(d).color, visible: v.offsetParent !== null && r.width > 0 && r.right <= innerWidth && r.bottom <= innerHeight, fontSize: getComputedStyle(v).fontSize };
    }));
    const bars = await read();
    check('loadout: beside each bar of the gun in use its real number, visible', bars.map((b) => b.value).join(' | ') === 'Body 30 · Head 45 | 25 m | 720 RPM | 100%' && bars.every((b) => b.visible), bars.map((b) => `${b.value}${b.visible ? '' : ' (hidden)'}`).join(' | '));
    await shot(page, 'loadout-numbers');
    await page.hover('.sh-card[data-id="longbow"]');
    await sleep(500);
    const hover = await read();
    check('loadout: the Longbow hovered shows its numbers and the difference, green and red', hover[0].value === 'Body 110 · Head 220' && hover[0].delta === '+80' && hover[0].sign === 'gain' && hover[2].delta === '\u2212675 RPM' && hover[2].sign === 'loss' && hover[0].color !== hover[2].color, hover.map((b) => `${b.value} ${b.delta} ${b.color}`).join(' | '));
    await shot(page, 'loadout-hover-longbow');
    await page.hover('.sh-card[data-id="hammer"]');
    await sleep(400);
    await shot(page, 'loadout-hover-hammer');
    await page.mouse.move(5, 5);
    await press(page, '.sh-arsenal__detailsbtn');
    await sleep(400);
    const details = await page.evaluate(() => [...document.querySelectorAll('.sh-arsenal__detail')].map((r) => `${r.querySelector('dt').textContent}: ${r.querySelector('dd').textContent}`));
    check('loadout: DETAILS holds the rest (magazine, falloff, aim time, reload, recoil)', details.length === 5 && /Falloff: 30 → 22 by 60 m/.test(details.join('|')), details.join(' | '));
    await shot(page, 'loadout-details');
    await press(page, '.sh-arsenal__detailsbtn');
    // Shorter windows: a 1366 x 768 laptop's Chrome has about 650 px inside; a phone on its side and upright.
    for (const [w, hgt] of [[1366, 650], [844, 390], [390, 844]]) {
      await page.setViewportSize({ width: w, height: hgt });
      await sleep(700);
      const fit = await page.evaluate(() => {
        const box = (s) => document.querySelector(s)?.getBoundingClientRect();
        const bars = [...document.querySelectorAll('.sh-bar')].map((b) => {
          const v = b.querySelector('.sh-bar__value').getBoundingClientRect();
          const l = b.querySelector('.sh-bar__label').getBoundingClientRect();
          return { text: b.querySelector('.sh-bar__value').textContent, w: v.width, clash: v.left < l.right - 1 && v.top < l.bottom && v.bottom > l.top, inside: v.right <= innerWidth + 0.5 };
        });
        const info = box('.sh-arsenal__detailsbtn');
        const picks = box('.sh-arsenal__picks');
        const head = box('.sh-arsenal__head');
        const name = box('.sh-arsenal__name');
        // Side by side (the phone held sideways) the picks are another column: no overlap to look for.
        const below = picks && info && picks.left < info.right && picks.right > info.left;
        return { bars, overlapPicks: !!below && info.bottom > picks.top + 1, overlapHead: !!(head && name) && name.top < head.bottom - 1 };
      });
      const ok = fit.bars.every((b) => b.w > 0 && !b.clash && b.inside) && !fit.overlapPicks && !fit.overlapHead;
      check(`loadout ${w} x ${hgt}: the numbers fit beside their labels, nothing overlaps the head or the picks`, ok, JSON.stringify({ bars: fit.bars.filter((b) => !(b.w > 0 && !b.clash && b.inside)).map((b) => b.text), overlapPicks: fit.overlapPicks, overlapHead: fit.overlapHead }));
      await shot(page, `loadout-${w}x${hgt}`);
    }
    await page.context().close();
  }

  // ------------------------------------------------------------- report ---
  if (ONLY.has('report')) {
    const page = await openPage('report');
    await toHome(page);
    // Match 1, the guided first one: SUMMARY comes in, recorded.
    await playToLive(page);
    await sleep(1500);
    const stop = VIDEO ? await recorder(page, 'report') : null;
    await endMatch(page);
    await waitState(page, ['postmatch'], 30000);
    const t0 = Date.now();
    const at = async (ms) => sleep(Math.max(0, ms - (Date.now() - t0)));
    await at(1300);
    const early = await right(page);
    check('report: on the right, SUMMARY coming in (K / D / A, the grid, the honours)', early.report && early.tab === 'summary' && early.playing && early.kda.length === 3, JSON.stringify({ tab: early.tab, playing: early.playing, kda: early.kda }));
    await shot(page, 'report-1s');
    await at(3000);
    await shot(page, 'report-3s');
    await at(4500);
    const full = await right(page);
    const want = ['score=5,000', 'accuracy=34%', 'bestStreak=5'];
    check('report: SUMMARY stands complete, every number final, then the honours', !full.playing && full.kda[0] === 'kills=7' && full.kda[2] === 'assists=2' && full.stats.length >= 7 && want.every((s) => full.stats.includes(s)) && full.honours[0] === 'MVP', `${full.kda.join(',')} | ${full.stats.join(',')} | ${full.honours.join(', ')}`);
    check('report: the first Debrief\'s line still reads beside it', full.ready === "You're ready. Matches now include other players.", full.ready);
    await shot(page, 'report-complete');
    await at(9700);
    const end = await right(page);
    check('report: it never moves on (still SUMMARY, never the scoreboard), the focus untouched', end.report && end.tab === 'summary' && !end.board && end.focus === 'Play again', JSON.stringify({ tab: end.tab, board: end.board, focus: end.focus }));
    await shot(page, 'report-still');
    await sleep(600);
    const clip = stop ? await stop() : '';
    if (clip) console.log(`      clip: ${clip}`);
    await press(page, '.sh-post__leave');
    await waitState(page, ['menu'], 20000);
    await sleep(800);

    // Match 2: SCOREBOARD clicked on the Debrief's first frame.
    await playToLive(page);
    await sleep(1200);
    await endMatch(page, { kills: 3, assists: 1, headshots: 1, bestStreak: 2, shots: 60, hits: 18, score: 900 });
    await waitState(page, ['postmatch'], 30000);
    const shownAt = Date.now();
    const btn = await centre(page, '.sh-post__boardbtn');
    await page.mouse.click(btn.x, btn.y);
    const clickedMs = Date.now() - shownAt;
    await sleep(150);
    const first = await right(page);
    check('report: SCOREBOARD works on the Debrief\'s first frame (the report\'s SCOREBOARD tab)', first.report && first.tab === 'board' && first.board, `clicked ${clickedMs} ms after the screen showed; ${JSON.stringify({ tab: first.tab, board: first.board })}`);
    await shot(page, 'report-frame0-scoreboard');
    await press(page, '.sh-post__leave');
    await waitState(page, ['menu'], 20000);
    await sleep(800);

    // Match 3: a key 1.5 s in ends SUMMARY's entrance (not one in its first moments).
    await playToLive(page);
    await sleep(1200);
    await endMatch(page, { kills: 4, assists: 0, headshots: 2, bestStreak: 3, shots: 80, hits: 30, score: 1200 });
    await waitState(page, ['postmatch'], 30000);
    const s0 = Date.now();
    await sleep(250);
    await page.keyboard.press('KeyX');
    await sleep(100);
    const guarded = await right(page);
    check('report: a key in its first moments does not end the entrance (a trigger finger)', guarded.playing && guarded.tab === 'summary', JSON.stringify({ playing: guarded.playing, tab: guarded.tab }));
    await sleep(Math.max(0, 1500 - (Date.now() - s0)));
    await page.keyboard.press('KeyX');
    await sleep(150);
    const skipped = await right(page);
    check('report: a fresh key ends it: SUMMARY complete at once, still on SUMMARY', !skipped.playing && skipped.tab === 'summary' && skipped.kda[0] === 'kills=4' && skipped.stats.length >= 7, JSON.stringify({ playing: skipped.playing, tab: skipped.tab, kda: skipped.kda, stats: skipped.stats.length }));
    await shot(page, 'report-skipped');
    await page.context().close();
  }
} catch (err) {
  check('the run finished', false, err.stack || String(err));
} finally {
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close().catch(() => {});
  await server.close();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // a file still held open: the OS cleans the temp folder
  }
  const failed = results.filter((ok) => !ok).length;
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
