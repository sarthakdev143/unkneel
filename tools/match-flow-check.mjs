// Real-browser check of the match flow (CONTRACT 4.2, 4.3 "After a match", 7.1, 9.12), on its own
// server in this process (never port 3000: the live game). Matches are ended from here, through
// the server object this script owns (no production hook, nothing a client can reach).
//   npx vite build && node tools/match-flow-check.mjs [--port 3147] [--wait 60] [--chrome <chrome.exe>] [--shots <dir>]
// Public: PLAY goes straight into a match (the app never enters `lobby`); at the end the summary
// stays for --wait seconds with nothing moving (client and server); PLAY AGAIN lands in a match;
// MAIN MENU lands on Home. Private (two pages): everyone stays on the summary; BACK TO ROOM is the
// lobby; the host's START takes only the players who are back; the other's BACK TO ROOM then joins
// the running match. Exits 1 on any failure.
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): times the waits on what the page shows -
// boot, state changes, actionability - since a software frame can be seconds and a read lands a
// frame late (ci.yml: --slow 3). Waits on the room's own objects (the server is this process), the
// deliberate dwells (the --wait span, the "nothing moved" windows) and the postmatch settles before
// a shot/click are wall-clock: unscaled (the Debrief DOM mounts synchronously with the state change
// and its entrance is a 420 ms CSS transition, so a raw dwell cannot outrun it).
import { bootToolServer } from './lib/bootServer.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { PHASE } from '../shared/constants.js';
import { endMatchNow } from './lib/endMatch.mjs';
import { flag } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';

const PORT = Number(flag(process.argv, 'port', 3147));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const WAIT_S = Number(flag(process.argv, 'wait', 60));
/** A slow machine (software WebGL on a runner): the waits on drawn state, times this. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const SHOTS = flag(process.argv, 'shots', '');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = flag(process.argv, 'chrome', chromePath());

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist') });
const rooms = server.rooms;
const browser = await chromium.launch({ executablePath, args: ['--headless=new', ...glArgs(), '--mute-audio'] });
const errors = [];

async function openPage(label) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  // Playwright's default 30 s actionability (clicks, reads) is a GPU figure: a software page
  // stalled on its own frames answers late.
  page.setDefaultTimeout(waitMs(30000));
  const url = `http://127.0.0.1:${PORT}/?mute=1&quality=low${SOFTWARE ? `&slow=${SLOW}` : ''}`;
  await page.goto(url, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(180000) });
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: waitMs(60000) });
  // Every app state from here on, and every match that reaches this client.
  await page.evaluate(() => {
    window.__flow = { states: [], incoming: 0 };
    window.__unkneel.ctx.events.on('app:state', (p) => window.__flow.states.push(p.state));
    window.__unkneel.ctx.events.on('match:incoming', () => window.__flow.incoming++);
  });
  return page;
}
const state = (page) => page.evaluate(() => window.__unkneel.ctx.app.getState());
const flow = (page) => page.evaluate(() => ({ ...window.__flow, states: [...window.__flow.states] }));
// The poll interval, not a deadline: unscaled (a slower poll only reads the state less often).
const waitState = (page, list, timeout = waitMs(120000)) => page.waitForFunction((l) => l.includes(window.__unkneel.ctx.app.getState()), list, { timeout, polling: 100 });
const roomOf = (page) => page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
const shot = async (page, name) => SHOTS && page.screenshot({ path: resolve(SHOTS, `${name}.png`), timeout: waitMs(60000) });
const menuWords = (page) => page.evaluate(() => [...document.querySelectorAll('.sh-post__menu button')].filter((b) => b.offsetParent !== null).map((b) => b.querySelector('.sh-fill__label, .sh-tile__label').textContent));

/** End the room's running match from the server side (by its clock), once it is live. */
async function endMatch(code) {
  // The server is this process: its room clock, not the page's, so the poll stays wall-clock.
  for (let i = 0; i < 300; i++) {
    const room = rooms.get(code);
    if (room?.match && room.match.phase === PHASE.LIVE) {
      endMatchNow(room.match);
      return;
    }
    await sleep(100);
  }
  throw new Error(`room ${code}: the match never went live`);
}

try {
  // ------------------------------------------------------------- public ---
  const A = await openPage('A');
  await A.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(30000) });
  // The press and Home's answer in one turn, before the server's reply can arrive.
  const finding = await A.evaluate(() => {
    document.querySelector('[data-id="play"]').click();
    const home = document.querySelector('.sh-menu');
    const cancel = document.querySelector('[data-id="cancel"]');
    return {
      hook: 'finding' in home.dataset,
      label: document.querySelector('[data-id="play"] .sh-fill__label').textContent,
      cancel: !!cancel && !cancel.classList.contains('is-hidden') && cancel.offsetParent !== null,
      focus: document.activeElement === cancel,
    };
  });
  check('PLAY: Home says "Finding match" with a CANCEL (focused) and the data-finding hook', finding.hook && finding.label === 'Finding match' && finding.cancel && finding.focus, JSON.stringify(finding));
  await waitState(A, ['preround', 'live']);
  let f = await flow(A);
  check('PLAY goes straight into a match: the app never enters the lobby', !f.states.includes('lobby'), f.states.join(' > '));
  const code = await roomOf(A);
  const room = rooms.get(code);
  check('in a public room that plays now', !!room && room.settings.isPublic && room.phase === 'match', code);
  await endMatch(code);
  await waitState(A, ['postmatch'], waitMs(60000));
  await sleep(4000);
  await shot(A, '01-public-summary');
  check('a public summary: PLAY AGAIN, SCOREBOARD, MAIN MENU', JSON.stringify(await menuWords(A)) === JSON.stringify(['Play again', 'Scoreboard', 'Main menu']), (await menuWords(A)).join(', '));
  const before = await flow(A);
  const played = room.matchesPlayed;
  const finished = room.match;
  console.log(`      waiting ${WAIT_S} s on the summary...`);
  // The --wait span is the window the check observes (nothing may move in it): real seconds, unscaled.
  await sleep(WAIT_S * 1000);
  f = await flow(A);
  check(`${WAIT_S} s later the client is still on the summary`, (await state(A)) === 'postmatch' && f.states.length === before.states.length, f.states.slice(before.states.length).join(' > ') || 'no state change');
  check('no new match reached the client', f.incoming === before.incoming);
  check('the server room did not move: same finished match, nothing restarted', rooms.get(code) === room && room.match === finished && room.match.phase === PHASE.POST && room.matchesPlayed === played && room.phase === 'match');
  check('the player is still in it, on their summary', !!room.getState().players.find((p) => !p.isBot && p.onSummary));
  await A.click('.sh-post__again');
  await waitState(A, ['preround', 'live'], waitMs(120000));
  f = await flow(A);
  const after = f.states.slice(before.states.length);
  check('PLAY AGAIN lands in a match, never a lobby', !after.includes('lobby') && after.includes('loading'), after.join(' > '));
  const code2 = await roomOf(A);
  const room2 = rooms.get(code2);
  check('a new match (this room\'s next one: nothing else plays on this server)', !!room2?.match && room2.match !== finished && room2.matchesPlayed >= 1, `${code2}, match #${room2?.match?.matchId}`);
  await endMatch(code2);
  await waitState(A, ['postmatch'], waitMs(60000));
  await sleep(2500);
  await A.click('.sh-post__leave');
  await waitState(A, ['menu'], waitMs(30000));
  f = await flow(A);
  check('MAIN MENU lands on Home', (await state(A)) === 'menu' && (await roomOf(A)) === null);
  // The empty room is dropped on the server's own clock (this process, not the page): unscaled.
  await sleep(500);
  check('and the empty finished room is gone', !rooms.get(code2));
  await shot(A, '02-home');
  // A held Enter on PLAY (its auto-repeat) never flips PLAY and CANCEL: one request, straight into a match.
  await A.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(30000) });
  await A.evaluate(() => {
    window.__flow.asked = { play: 0, cancel: 0 };
    window.__unkneel.ctx.events.on('ui:quickplay', () => window.__flow.asked.play++);
    window.__unkneel.ctx.events.on('ui:cancelquickplay', () => window.__flow.asked.cancel++);
    document.querySelector('[data-id="play"]').focus();
  });
  for (let i = 0; i < 12; i++) await A.keyboard.down('Enter');
  await A.keyboard.up('Enter');
  await waitState(A, ['preround', 'live'], waitMs(120000));
  const asked = await A.evaluate(() => window.__flow.asked);
  check('a held Enter on PLAY: one Quick Play, no cancel, into a match', asked.play === 1 && asked.cancel === 0, JSON.stringify(asked));
  await A.close();

  // ------------------------------------------------------------ private ---
  const H = await openPage('Host');
  const M = await openPage('Member');
  await H.evaluate(() => window.__unkneel.ctx.events.emit('ui:createroom', { name: 'Host', settings: { botCount: 2 } }));
  await waitState(H, ['lobby']);
  const pcode = await roomOf(H);
  await M.evaluate((c) => window.__unkneel.ctx.events.emit('ui:joinroom', { name: 'Member', code: c }), pcode);
  await waitState(M, ['lobby']);
  await H.evaluate(() => window.__unkneel.ctx.events.emit('ui:startmatch', {}));
  await Promise.all([waitState(H, ['preround', 'live']), waitState(M, ['preround', 'live'])]);
  await endMatch(pcode);
  await Promise.all([waitState(H, ['postmatch'], waitMs(60000)), waitState(M, ['postmatch'], waitMs(60000))]);
  const proom = rooms.get(pcode);
  check('a private room is in its lobby at once, everyone on their summary', proom.phase === 'lobby' && proom.getState().players.filter((p) => !p.isBot).every((p) => p.onSummary));
  // A negative dwell: both must rest on the summary for a real 10 s, so it stays wall-clock.
  await sleep(10000);
  check('10 s later both are still on the summary', (await state(H)) === 'postmatch' && (await state(M)) === 'postmatch');
  for (const [p, who] of [[H, 'host'], [M, 'member']]) {
    const words = await menuWords(p);
    check(`a private summary (${who}): BACK TO ROOM, SCOREBOARD, LEAVE ROOM`, JSON.stringify(words) === JSON.stringify(['Back to room', 'Scoreboard', 'Leave room']), words.join(', '));
  }
  await shot(M, '03-private-summary');
  await H.click('.sh-post__again');
  await waitState(H, ['lobby'], waitMs(30000));
  check('the host\'s BACK TO ROOM is the lobby', true);
  const onResults = await H.evaluate(() => [...document.querySelectorAll('.sh-roster__row')].some((r) => /On results/.test(r.textContent)));
  check('the lobby shows who is still on the results', onResults);
  await shot(H, '04-lobby-on-results');
  const mIncoming = (await flow(M)).incoming;
  await H.evaluate(() => window.__unkneel.ctx.events.emit('ui:startmatch', {}));
  await waitState(H, ['preround', 'live']);
  // A negative dwell (the member must not be pulled off the summary): real seconds, unscaled.
  await sleep(5000);
  check('the host\'s START never pulls the member off their summary', (await state(M)) === 'postmatch' && (await flow(M)).incoming === mIncoming);
  await M.click('.sh-post__again');
  await waitState(M, ['preround', 'live'], waitMs(120000));
  const mStates = (await flow(M)).states;
  check('the member\'s BACK TO ROOM joins the running match', !mStates.slice(-4).includes('lobby'), mStates.slice(-4).join(' > '));
  await shot(M, '05-member-joined');
} catch (err) {
  check('the flow ran to the end', false, err.message);
} finally {
  await browser.close();
  await server.close();
}
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
