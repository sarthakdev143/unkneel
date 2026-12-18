// Real-browser check of friends on one Wi-Fi (CONTRACT 4.2 quickPlay, 6.1): five brand-new players
// from the same address press PLAY one after another and every one of them lands in a match: the
// first MAX_GUIDED_ROOMS (2) in guided matches of their own, the rest in an ordinary one; nobody is
// refused. Its own server in this process with a fresh DATA_DIR and TRUST_PROXY=1, each browser
// context sending one X-Forwarded-For (the address the server counts), never port 3000 or 3100.
//   npx vite build && node tools/onboarding-crowd-check.mjs [--port 3161] [--headless] [--shots <dir>] [--slow 3]
//
// --slow N (software WebGL only): scales the waits on the page's drawn state and the captures (a GPU is
// unchanged). A software runner spends seconds on one frame; five pages make that worse. Nothing reads the
// PNGs (a picture is evidence, never a verdict): a capture that times out is recorded, not thrown.
// Exits 1 on any failure.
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
// A player already checked is frozen (its page stops drawing: five matches drawn at once swamp a 4-thread
// laptop), and so that it is not removed for idling meanwhile, its seat is kept active from here, through
// the server object this script owns (nothing a client can reach).
const keepAlive = setInterval(() => {
  for (const s of seen) {
    const room = s.code ? rooms.get(s.code) : null;
    const mp = room?.match?.players.get(s.conn?.playerId);
    if (mp) mp.lastInputChangeAt = room.match.time;
  }
}, 2000);

try {
  for (let i = 0; i < PLAYERS; i++) {
    // A fresh context: its own storage, so a brand-new guest; the same address as the others.
    const context = await browser.newContext({ viewport: VIEW, extraHTTPHeaders: { 'X-Forwarded-For': WIFI } });
    const page = await context.newPage();
    // Playwright's default 30 s actionability (clicks, evaluates) is a GPU figure: a software page stalled
    // on its own frames needs longer, or a click dies while the page is merely slow.
    page.setDefaultTimeout(waitMs(30000));
    page.on('pageerror', (e) => errors.push(`player ${i + 1}: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/?quality=low&mute=1`, { timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu' && window.__unkneel.ctx.net?.getStatus?.() === 'open' && !!window.__unkneel.ctx.game.getProfile(), null, { timeout: waitMs(300000) });
    const fresh = await page.evaluate(() => window.__unkneel.ctx.game.getProfile().stats.matches === 0);
    const toasts = [];
    await page.exposeFunction('__crowdToast', (t) => toasts.push(t));
    await page.evaluate(() => window.__unkneel.ctx.events.on('net:error', (p) => window.__crowdToast(`${p.code}: ${p.message || ''}`)));
    await page.click('[data-id="play"]');
    const inMatch = await page.waitForFunction(() => ['preround', 'live'].includes(window.__unkneel.ctx.app.getState()), null, { timeout: waitMs(60000) }).then(() => true, () => false);
    const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
    const room = code ? rooms.get(code) : null;
    const me = room ? [...room.players.values()].find((p) => !p.isBot && p.conn && p.conn.ip === WIFI && !seen.some((s) => s.conn === p.conn)) : null;
    const guided = !!room?.match?.guided;
    seen.push({ page, context, code, guided, conn: me?.conn });
    // Frame-spanning: the HUD's scoreboard and its foot are drawn over frames, so a software page stretches both.
    await page.waitForTimeout(waitMs(1500));
    // The scoreboard's foot: a guided match shows no room code.
    await page.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: true }));
    await page.waitForTimeout(waitMs(400));
    const board = await page.evaluate(() => document.querySelector('.hud-board__room')?.textContent || '');
    await shot(page, `crowd-${i + 1}-${guided ? 'guided' : 'ordinary'}.png`);
    await page.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: false }));
    check(`player ${i + 1}: brand new, from ${WIFI}, in a match`, fresh && inMatch && !!me, `room ${code}, counted address ${me?.conn?.ip || '?'}`);
    check(`player ${i + 1}: ${i < MAX_GUIDED_ROOMS ? 'a guided match of its own' : 'an ordinary match'}`, guided === i < MAX_GUIDED_ROOMS, guided ? 'guided' : `ordinary, ${room?.humanCount()} human(s)`);
    check(`player ${i + 1}: never refused`, toasts.length === 0, toasts.join(' | '));
    check(`player ${i + 1}: the scoreboard ${guided ? 'hides' : 'shows'} the room code`, guided ? board === '' : board === `Room ${code}`, board || '(none)');
    // Only the newest window draws; the others keep their places in their matches.
    const cdp = await context.newCDPSession(page);
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  }
  check('every player still in its match at the end', seen.every((s) => rooms.get(s.code)?.openMatch()?.players.has(s.conn?.playerId)));
  const codes = seen.map((s) => s.code);
  check('two guided rooms, then one ordinary room for the other three', new Set(codes).size === 3 && codes[2] === codes[3] && codes[3] === codes[4], codes.join(', '));
  check('the address holds only one counted room (the guided ones are counted apart)', [...rooms.rooms.values()].filter((r) => r.ownerIp === WIFI && !r.hostsGuided).length === 1);
} catch (err) {
  console.error(err);
  results.push(false);
} finally {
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
