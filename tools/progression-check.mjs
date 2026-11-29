// Real-browser evidence for progression (CONTRACT 6.7, 9.12, 9.13; 2026-11-29): Home's dailies and next
// unlock, the Challenges panel's daily set, a real Rise Quick Play in which the level stamp and the
// challenge toasts come from the server's own live path, and the Debrief's XP fill, level-up and unlock
// reveal with EQUIP. Its own server in this process (never port 3000: the live game), accounts on a
// temporary data dir (never the repo's data/), and a guest whose row is made here: a third counted
// match (the first-3 rule), 150 XP short of level 18 (Crimson camo), two of today's three dailies done
// and the third ("Get 25 kills") two kills short. In the match the clock is moved past the 120 s that
// makes it count (as tests/server-progression does), so its XP and its challenges are sure, and two
// kills of the player are made through the server's own killPlayer (the same path as a shot's).
//   npx vite build && node tools/progression-check.mjs [--port 3291] [--size 1280x720|907x510]
//     [--shots <dir>] [--video <dir>] [--chrome <chrome.exe>] [--headed]   (--video needs ffmpeg)
// Exits 1 on any failed check.
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { openStore } from '../server/accounts/store.js';
import { createAccounts } from '../server/accounts/index.js';
import { signGuest, newGuestId } from '../server/accounts/tokens.js';
import { periods, drawChallenges, utcDay } from '../server/accounts/rules.js';
import { killPlayer } from '../server/scoring.js';
import { IDLE_BRAIN } from '../server/botApi.js';
import { totalXpFor } from '../shared/progression.js';
import { PHASE } from '../shared/constants.js';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const PORT = Number(arg('port', 3291));
if (PORT === 3000 || PORT === 3160) throw new Error('never port 3000 (the live game) nor 3160 (the owner\'s preview)');
const [W, H] = arg('size', '1280x720').split('x').map(Number);
const SHOTS = arg('shots', '');
const VIDEO = arg('video', '');
const HEADED = process.argv.includes('--headed');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = arg('chrome', process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
const tag = `${W}x${H}`;
for (const dir of [SHOTS, VIDEO]) if (dir) mkdirSync(dir, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ the server ---
const data = mkdtempSync(join(tmpdir(), 'unkneel-progression-check-'));
const store = await openStore({ file: join(data, 'breachline.db') });
const secret = randomBytes(32);
const accounts = createAccounts({ store, secret });
const server = await startServer({ port: PORT, distDir: resolve(ROOT, 'dist'), quiet: true, accounts, host: '127.0.0.1' });

// A guest whose day drew "Get 25 kills" among its three.
const now = Date.now();
const day = periods(now).daily.key;
let guestId = '';
let draw = [];
for (let i = 0; i < 500; i++) {
  guestId = newGuestId();
  draw = drawChallenges(guestId, day, 'daily');
  if (draw.some((c) => c.id === 'd_kills')) break;
}
const row = store.createGuest(guestId, now);
store.updateProfile(row.id, { xp: totalXpFor(18) - 150, matches: 2, humanMatches: 2, kills: 40, deaths: 30, streakDays: 2, lastLoginDay: utcDay(now), lastMatchDay: utcDay(now) - 1 });
for (const c of draw) store.setChallenge(row.id, day, c.id, c.id === 'd_kills' ? c.target - 2 : c.target, c.id === 'd_kills' ? 0 : now);
const token = signGuest(secret, guestId);

// ------------------------------------------------------------ the browser ---
const browser = await chromium.launch({
  executablePath,
  headless: !HEADED,
  args: HEADED ? ['--mute-audio'] : ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--mute-audio'],
});
const context = await browser.newContext({ viewport: { width: W, height: H } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript((t) => {
  try {
    localStorage.setItem('unkneel.guest', t);
    localStorage.setItem('bl.refreshHintShown', String(Date.now()));
    localStorage.setItem('unkneel.playPulsed', '1');
  } catch {
    // no storage
  }
}, token);

/** The page's own frames (CDP screencast), cut into segments at the end. */
async function recorder() {
  if (!VIDEO) return null;
  const frames = join(VIDEO, `frames-${tag}`);
  mkdirSync(frames, { recursive: true });
  const cdp = await context.newCDPSession(page);
  const times = [];
  const segs = [];
  let stopped = false;
  cdp.on('Page.screencastFrame', (fr) => {
    if (stopped) return;
    writeFileSync(join(frames, `f${String(times.length).padStart(5, '0')}.jpg`), Buffer.from(fr.data, 'base64'));
    times.push(fr.metadata.timestamp);
    cdp.send('Page.screencastFrameAck', { sessionId: fr.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  return {
    /** A segment of the film: from now for `secs` seconds (wall clock: the frames' own). */
    segment: (secs) => segs.push([Date.now() / 1000, Date.now() / 1000 + secs]),
    async stop() {
      stopped = true;
      await cdp.send('Page.stopScreencast').catch(() => {});
      const ff = process.env.FFMPEG || 'ffmpeg';
      const lines = [];
      let last = -1;
      for (const [a, b] of segs) {
        for (let i = 0; i < times.length; i++) {
          if (times[i] < a || times[i] > b) continue;
          const next = Math.min(times[i + 1] ?? times[i] + 0.1, b);
          lines.push(`file 'frames-${tag}/f${String(i).padStart(5, '0')}.jpg'\nduration ${Math.max(0.01, next - times[i]).toFixed(3)}`);
          last = i;
        }
      }
      if (last < 0) return '';
      writeFileSync(join(VIDEO, `frames-${tag}.txt`), `${lines.join('\n')}\nfile 'frames-${tag}/f${String(last).padStart(5, '0')}.jpg'\n`);
      const film = join(VIDEO, `progression-${tag}.mp4`);
      execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `frames-${tag}.txt`, '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2,fps=30', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '22', film], { cwd: VIDEO });
      rmSync(frames, { recursive: true, force: true });
      rmSync(join(VIDEO, `frames-${tag}.txt`), { force: true });
      return film;
    },
  };
}

const shot = async (name) => SHOTS && page.screenshot({ path: resolve(SHOTS, `${tag}-${name}.png`) });
const appState = () => page.evaluate(() => window.__bl?.ctx?.app?.getState?.());
const waitState = (list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__bl?.ctx?.app?.getState?.()), list, { timeout, polling: 100 });
const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent || '', sel);

let rec = null;
try {
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await waitState(['menu'], 180000);
  await page.waitForFunction(() => (window.__bl?.ctx?.game?.getProfile?.()?.challenges || []).length > 0, null, { timeout: 30000 });
  // A headless page left in the background may stop producing frames (and with them the HUD's updates).
  await page.bringToFront();
  rec = await recorder();
  await sleep(2200);
  rec?.segment(3);
  const dayline = await text('.sh-home__dayline');
  check('Home: the CHALLENGES tile says what is left today and when new ones come', /^1 left · \d+h \d+m$/.test(dayline), dayline);
  const pull = await text('.sh-home__pulltext');
  check('Home: the next unlock pull names the reward and the XP to it', pull === '150 XP to Crimson camo', pull);
  await shot('home');
  await sleep(3000);
  await page.click('[data-id="challenges"]');
  await page.waitForSelector('.sh-chl__set', { timeout: 15000 });
  await sleep(500);
  check('Challenges: the daily set row', (await text('.sh-chl__set .sh-chl__xp')) === '+1,000 XP');
  await shot('challenges');
  await page.keyboard.press('Escape');
  await sleep(400);

  // ------------------------------------------------------------ the match ---
  await page.click('[data-id="play"]');
  await waitState(['live'], 180000);
  const code = await page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null);
  const room = server.rooms.get(code);
  for (let i = 0; i < 200 && room?.match?.phase !== PHASE.LIVE; i++) await sleep(100);
  const match = room.match;
  const human = [...match.players.values()].find((p) => !p.brain && p.room.conn?.identity?.guestId === guestId);
  check('the match: the guest plays it, with its live XP from its row', !!human && !!human.liveXp && human.liveXp.said === 17, human?.liveXp ? JSON.stringify(human.liveXp) : 'none');
  // The 120 s that make the match count (the first-3 rule then pays it in full, and says so live).
  match.liveStartedAt -= 125000;
  for (const p of match.players.values()) p.joinedAt -= 125000;
  // Kept on its feet for the camera: the bots stand at ease (a still player is a target), and any harm is healed.
  for (const p of match.players.values()) if (p.brain) p.brain = IDLE_BRAIN;
  const heal = setInterval(() => {
    if (human.hasEntity && human.state.alive) human.state.health = 100;
  }, 100);
  // After the Rise start card.
  await sleep(6500);
  const target = () => [...match.players.values()].find((p) => p.brain && p.hasEntity && p.state.alive);
  const kill = () => {
    const v = target();
    if (v) killPlayer(match, v, human.id, 'kr7', false, human.state.x, human.state.y + 1.5, human.state.z);
  };
  kill();
  await sleep(1200);
  rec?.segment(9.6);
  kill();
  await page.waitForSelector('.hud-lvl.is-active', { timeout: 5000 });
  await sleep(450);
  check('HUD: the level stamp says the level and what it unlocks', (await text('.hud-lvl__n')) === '18' && (await text('.hud-lvl__unlock')) === 'Crimson camo unlocked', `${await text('.hud-lvl__n')} / ${await text('.hud-lvl__unlock')}`);
  const box = await page.evaluate(() => {
    const r = document.querySelector('.hud-lvl').getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight };
  });
  const cx = box.w / 2;
  const cy = box.h / 2;
  check('HUD: the stamp is clear of the crosshair', !(box.left <= cx && box.right >= cx && box.top <= cy && box.bottom >= cy), JSON.stringify(box));
  await shot('levelup');
  await page.waitForFunction(() => document.querySelector('.hud-ptoast.is-active .hud-ptoast__title')?.textContent === 'Challenge complete', null, { timeout: 8000 });
  await sleep(400);
  await shot('challenge');
  await page.waitForFunction(() => document.querySelector('.hud-ptoast.is-set.is-active'), null, { timeout: 8000 });
  await sleep(500);
  check('HUD: the Daily set beat', (await text('.hud-ptoast__count')) === '+1,000 XP');
  await shot('daily-set');
  clearInterval(heal);

  // ------------------------------------------------------------ the Debrief ---
  await sleep(1500);
  match.phaseEndsAt = match.time + 200;
  await waitState(['postmatch'], 30000);
  rec?.segment(8.6);
  await page.waitForSelector('.sh-rv', { timeout: 15000 });
  await sleep(1400);
  await shot('debrief-fill');
  await page.waitForFunction(() => document.querySelector('.sh-post')?.dataset.phase === 'rest', null, { timeout: 8000 });
  await sleep(900);
  check('Debrief: the reveal shows the Crimson camo on the gun', (await text('.sh-rv__name')) === 'Crimson' && (await text('.sh-rv__kicker')) === 'Unlocked · Camo');
  check('Debrief: LEVEL UP', await page.evaluate(() => document.querySelector('.sh-post').classList.contains('is-levelup')));
  await shot('debrief');
  await page.click('.sh-rv__equip');
  await page.waitForFunction(() => document.querySelector('.sh-rv__equip')?.textContent === 'Equipped', null, { timeout: 8000 });
  await sleep(500);
  check('EQUIP: the server wears it for the next match', JSON.parse(JSON.stringify(store.getProfile(row.id).equipped)).camo === 'crimson');
  await shot('debrief-equipped');
  await sleep(800);
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  check('the walk ran', false, err && err.stack ? err.stack : String(err));
  await shot('failure').catch(() => {});
} finally {
  const film = rec ? await rec.stop().catch((e) => `(video failed: ${e.message})`) : '';
  if (film) console.log(`video: ${film}`);
  await browser.close();
  await server.close?.();
  accounts.close?.();
  rmSync(data, { recursive: true, force: true });
}
const failed = results.filter((r) => !r).length;
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
