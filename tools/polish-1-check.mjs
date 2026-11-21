// Real-Chrome check of polish pass 1 (a cold-eyes playtest's findings), on its own server in this
// process with the accounts on a fresh, temporary DATA_DIR (never port 3000: the live game; never the
// checkout's data/). Matches are ended and players made idle from here, through the server object
// this script owns (no production hook, nothing a client can reach).
//   npx vite build && node tools/polish-1-check.mjs [--port 3163] [--headless] [--only debrief,idle,tabs,banners,menus]
//     [--shots <dir>] [--chrome <chrome.exe>]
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
// Prints PASS / FAIL lines; exits 1 on a failure.
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { IDLE_KICK_MS } from '../server/matchFlow.js';
import { PHASE, ANNOUNCE, TEAM } from '../shared/constants.js';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const PORT = Number(arg('port', 3163));
if (PORT === 3000) throw new Error('never port 3000: the live game runs there');
const SHOTS = arg('shots', '');
const ONLY = new Set(String(arg('only', 'debrief,idle,tabs,banners,menus')).split(','));
const HEADED = !process.argv.includes('--headless');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = arg('chrome', process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
const VIEW = { width: 1366, height: 768 };

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-polish1-'));
const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
const server = await startServer({ port: PORT, distDir: resolve(ROOT, 'dist'), quiet: true, accounts, host: '127.0.0.1' });
const rooms = server.rooms;
const browser = await chromium.launch({ executablePath, headless: !HEADED, args: [...(HEADED ? [] : ['--headless=new']), '--use-angle=d3d11', '--enable-gpu', '--mute-audio'] });
const errors = [];

async function openPage(label) {
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/?mute=1&quality=low`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 180000 });
  await page.waitForFunction(() => window.__bl.ctx.net?.getStatus?.() === 'open', null, { timeout: 60000 });
  await page.waitForFunction(() => !!window.__bl.ctx.game?.getProfile?.(), null, { timeout: 30000 }).catch(() => {});
  return page;
}
const state = (page) => page.evaluate(() => window.__bl.ctx.app.getState());
const waitState = (page, list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__bl.ctx.app.getState()), list, { timeout, polling: 100 });
const roomOf = (page) => page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null);
const panelOf = (page) => page.evaluate(() => window.__bl.ctx.shell.getPanel());
const shot = async (page, name) => SHOTS && page.screenshot({ path: resolve(SHOTS, `${name}.png`) });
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
  await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: 30000 });
  await press(page, '[data-id="play"]');
  await waitState(page, ['preround', 'live']);
  const code = await roomOf(page);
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
  room.match.phaseEndsAt = room.match.time + 300;
}
/** Wind every human's idle clock to `leftMs` before the idle limit. */
function windIdle(code, leftMs) {
  const match = rooms.get(code)?.match;
  if (!match) throw new Error(`room ${code}: no match`);
  for (const p of match.players.values()) if (!p.room.isBot) p.lastInputChangeAt = match.time - (IDLE_KICK_MS - leftMs);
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
      await A.waitForFunction(() => window.__bl.ctx.shell.getPanel() === 'loadout');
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
      await A.waitForFunction(() => window.__bl.ctx.shell.getPanel() === null);
    }
    if (ONLY.has('debrief')) {
      const code = await playToLive(A);
      await A.evaluate(() => window.__bl.ctx.shell.openPanel('pause'));
      await sleep(400);
      await press(A, '.sh-pause__item:nth-child(2)');
      await A.waitForFunction(() => window.__bl.ctx.shell.getPanel() === 'loadout');
      await sleep(400);
      await press(A, '.sh-card[data-id="longbow"]');
      await sleep(300);
      if (ONLY.has('tabs')) {
        const names = await tabNames(A);
        check('match board: tab 1 is named for its Longbow, no duplicates', /^1\s*·?\s*Longbow \.338$/i.test(names[0]) && new Set(names).size === names.length, names.join(' | '));
        await shot(A, 'tabs-match-longbow');
      }
      endMatch(code);
      await waitState(A, ['postmatch'], 30000);
      await sleep(1500);
      check('match end with the Loadout board up (from Pause): the Debrief shows', (await state(A)) === 'postmatch' && (await visible(A, '.sh-post')), await state(A));
      check('and no panel is left open', (await panelOf(A)) === null && !(await visible(A, '.sh-loadout')) && !(await visible(A, '.sh-modal--pause')));
      await shot(A, 'debrief-after-board');
      await sleep(2500);
      check('3 s later the Debrief is still there', (await state(A)) === 'postmatch' && (await visible(A, '.sh-post')));
      // The same with Settings up.
      await press(A, '.sh-post__again');
      await waitState(A, ['live'], 120000);
      const code2 = await roomOf(A);
      for (let i = 0; i < 300 && rooms.get(code2)?.match?.phase !== PHASE.LIVE; i++) await sleep(100);
      await A.evaluate(() => window.__bl.ctx.shell.openPanel('pause'));
      await sleep(400);
      await press(A, '.sh-pause__item:nth-child(3)');
      await A.waitForFunction(() => window.__bl.ctx.shell.getPanel() === 'settings');
      await sleep(400);
      endMatch(code2);
      await waitState(A, ['postmatch'], 30000);
      await sleep(1500);
      check('match end with Settings up (from Pause): the Debrief shows, no panel left', (await visible(A, '.sh-post')) && (await panelOf(A)) === null);
      await shot(A, 'debrief-after-settings');
      await press(A, '.sh-post__leave');
      await waitState(A, ['menu'], 30000);
    }
    await A.context().close();
  }

  // --------------------------------------------------------------- idle ---
  if (ONLY.has('idle')) {
    const B = await openPage('idle');
    const code = await playToLive(B);
    await B.evaluate(() => window.__bl.ctx.shell.openPanel('pause'));
    await sleep(400);
    await press(B, '.sh-pause__item:nth-child(2)');
    await B.waitForFunction(() => window.__bl.ctx.shell.getPanel() === 'loadout');
    await sleep(500);
    windIdle(code, 16000);
    await B.waitForFunction(() => !!document.querySelector('.sh-idle.is-on'), null, { timeout: 5000 }).catch(() => {});
    const warn = await B.evaluate(() => {
      const el = document.querySelector('.sh-idle.is-on');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      // The line takes no pointer (pointer-events: none), which elementFromPoint skips: ask with it on.
      el.style.pointerEvents = 'auto';
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      el.style.pointerEvents = '';
      return { text: el.textContent.replace(/\s+/g, ' ').trim(), onTop: !!at && el.contains(at), panel: window.__bl.ctx.shell.getPanel() };
    });
    check('the idle warning shows over the Loadout board', !!warn && warn.onTop && warn.panel === 'loadout', JSON.stringify(warn));
    check('it says why, when and what to do', !!warn && /removed for inactivity in 1[0-9] s/i.test(warn.text) && /move to stay/i.test(warn.text), warn?.text);
    await shot(B, 'idle-warning-over-board');
    await sleep(2100);
    const later = await B.evaluate(() => document.querySelector('.sh-idle.is-on')?.textContent.replace(/\s+/g, ' ').trim() || '');
    check('the countdown runs', /in 1[0-3] s/i.test(later) && later !== warn?.text, later);
    // Back to the match and a key: the warning goes, the server's clock with it.
    await B.evaluate(() => window.__bl.ctx.shell.closeAll());
    await sleep(300);
    // Unlocked, the keys drive nothing: the click that takes the pointer back, then a step.
    await B.mouse.click(VIEW.width / 2, VIEW.height / 2);
    await sleep(400);
    await B.keyboard.down('KeyW');
    await sleep(400);
    await B.keyboard.up('KeyW');
    await B.waitForFunction(() => !document.querySelector('.sh-idle.is-on'), null, { timeout: 3000 }).catch(() => {});
    check('moving clears the warning', !(await visible(B, '.sh-idle.is-on')));
    const idleNow = (() => {
      const match = rooms.get(code)?.match;
      const p = [...match.players.values()].find((x) => !x.room.isBot);
      return match.time - p.lastInputChangeAt;
    })();
    check('and the server counts the move', idleNow < 5000, `${Math.round(idleNow)} ms idle`);
    // Idle again, on the Pause this time: the warning, then the removal with its reason.
    await B.evaluate(() => window.__bl.ctx.shell.openPanel('pause'));
    await sleep(400);
    windIdle(code, 16000);
    await B.waitForFunction(() => !!document.querySelector('.sh-idle.is-on'), null, { timeout: 5000 }).catch(() => {});
    await sleep(400); // its fade-in
    check('the warning fires again for a second idle spell (over the Pause)', await visible(B, '.sh-idle.is-on'));
    await shot(B, 'idle-warning-over-pause');
    await waitState(B, ['menu'], 30000);
    await sleep(600);
    const words = await toasts(B);
    check('the removal lands on Home and says why', (await state(B)) === 'menu' && words.some((t) => /removed for inactivity/i.test(t)), words.join(' | '));
    check('the warning is gone with the match', !(await visible(B, '.sh-idle.is-on')));
    await shot(B, 'idle-removed');
    await B.context().close();
  }

  // -------------------------------------------------------------- menus ---
  if (ONLY.has('menus')) {
    const D = await openPage('menus');
    await press(D, '[data-id="challenges"]');
    await D.waitForFunction(() => window.__bl.ctx.shell.getPanel() === 'challenges');
    await sleep(700);
    const chl = await D.evaluate(() => {
      const rows = [...document.querySelectorAll('.sh-chl__row')];
      return { rows: rows.length, marks: document.querySelectorAll('.sh-chl__mark').length, bars: rows.filter((r) => r.querySelector('.sh-chl__bar')?.getBoundingClientRect().height >= 2).length, counts: rows.map((r) => r.querySelector('.sh-chl__count').textContent) };
    });
    check('Challenges: progress ("N / M" and a bar), no checkbox', chl.rows > 0 && chl.marks === 0 && chl.bars === chl.rows && chl.counts.every((c) => /\d+ \/ \d+|Done/.test(c)), JSON.stringify(chl));
    await shot(D, 'challenges');
    await D.keyboard.press('Escape');
    await D.waitForFunction(() => window.__bl.ctx.shell.getPanel() === null);
    await sleep(300);
    await press(D, '[data-id="profile"]');
    await D.waitForFunction(() => window.__bl.ctx.shell.getPanel() === 'profile');
    await sleep(700);
    await press(D, '.sh-prof__rename');
    await D.waitForFunction(() => document.activeElement?.classList.contains('sh-prof__namefield'));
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
    await sleep(2600);
    check('Profile: the note goes by itself', await D.evaluate(() => document.querySelector('.sh-prof__namenote').hidden));
    await D.context().close();
  }

  // ------------------------------------------------------------ banners ---
  if (ONLY.has('banners')) {
    const C = await openPage('banners');
    await playToLive(C);
    // Take the pointer (a real click on the canvas) so the click-to-play scrim is not over the scene.
    await C.mouse.click(VIEW.width / 2, VIEW.height / 2);
    await sleep(2800);
    const box = () => C.evaluate(() => {
      const el = document.querySelector('.hud-status');
      const r = el.getBoundingClientRect();
      const title = el.querySelector('.hud-status__title');
      return { on: el.classList.contains('is-on'), top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height, text: title.textContent, font: parseFloat(getComputedStyle(title).fontSize) };
    });
    const emit = (name, p) => C.evaluate(([n, x]) => window.__bl.ctx.events.emit(n, x), [name, p]);
    const cases = [
      ['banner-lead-lost', 'match:announce', { code: ANNOUNCE.LEAD_TAKEN, team: TEAM.BRAVO, id: 0, relation: 'hostile' }],
      ['banner-tied', 'match:announce', { code: ANNOUNCE.TIED, team: 0, id: 0, relation: 'neutral' }],
      ['banner-sweep', 'match:sweep', { playerId: 99, team: TEAM.BRAVO, until: 0, friendly: false }],
    ];
    const said = {};
    for (const [name, ev, payload] of cases) {
      await emit(ev, payload);
      await sleep(250);
      const b = await box();
      said[name] = b.text;
      await sleep(250);
      await shot(C, name);
      // Clear of the crosshair: the line ends well above the screen's upper third; compact: narrow and short.
      check(`${name}: compact and high (${b.text})`, b.on && b.bottom <= VIEW.height / 3 - 40 && b.w <= VIEW.width * 0.36 && b.h <= 44, JSON.stringify(b));
      await sleep(2300);
      check(`${name}: gone within 2 s`, !(await box()).on);
    }
    check('the tie reads SCORES TIED', /^scores tied$/i.test(said['banner-tied']), said['banner-tied']);
    // Three at once: one line at a time, the rest after it.
    const seen = [];
    await emit('match:announce', { code: ANNOUNCE.LEAD_TAKEN, team: TEAM.BRAVO, id: 0, relation: 'hostile' });
    await emit('match:sweep', { playerId: 99, team: TEAM.BRAVO, until: 0, friendly: false });
    await emit('match:announce', { code: ANNOUNCE.ONE_MINUTE, team: 0, id: 0, relation: 'neutral' });
    for (let i = 0; i < 30; i++) {
      const b = await box();
      if (b.on && seen[seen.length - 1] !== b.text) seen.push(b.text);
      await sleep(200);
    }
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
console.log(failed ? `${failed} FAILED of ${results.length}` : `all ${results.length} passed`);
process.exit(failed ? 1 : 0);
