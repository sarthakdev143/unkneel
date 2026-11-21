// Real-browser check of the v3 Home and Lobby (CONTRACT 9.12): the keyboard and a gamepad reach
// every control, no text field traps the d-pad, Enter / A selects, Esc / B goes back, the first
// focus is sensible and Tab follows the screen. Keys are pressed for real, and a pad is played the
// way client/src/core/input.js dispatchMenuKey plays it: a synthetic keydown dispatched on the
// focused element (d-pad = arrows, B = Escape); pad A clicks a focused button.
//   npx vite build && PORT=3146 node server/index.js      (never port 3000: the live game)
//   node tools/nav-check-home-lobby.mjs http://localhost:3146 [--chrome <path to chrome.exe>]
// Exits 1 on any failure.
import { chromium } from 'playwright-core';

const base = process.argv[2] || 'http://localhost:3146';
const at = process.argv.indexOf('--chrome');
const executablePath = at > 0 ? process.argv[at + 1] : process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined;
const browser = await chromium.launch({ executablePath, args: ['--headless=new'] });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The focused control, named as a player would. */
const active = () =>
  page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return 'none';
    const label = a.querySelector?.('.sh-lobby__label, .sh-set__label');
    return a.dataset.id || a.getAttribute('aria-label')?.split(':')[0] || (label ? label.textContent : '') || a.textContent.trim() || a.className;
  });
const press = async (k) => {
  await page.keyboard.press(k);
  await sleep(110);
};
/** A pad button, as core/input.js sends it: a bubbling keydown on the focused element. */
const pad = async (key) => {
  await page.evaluate((k) => (document.activeElement || window).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })), key);
  await sleep(110);
};
/** Pad A: core/input.js clicks the focused element when it is a button. */
const padA = async () => {
  await page.evaluate(() => document.activeElement?.matches?.('button') && document.activeElement.click());
  await sleep(150);
};
const focus = (selector) => page.evaluate((s) => document.querySelector(s)?.focus(), selector);
const state = () => page.evaluate(() => window.__bl?.ctx?.app?.getState?.());
const isOpen = () => page.evaluate(() => document.querySelector('.sh-menu__join')?.classList.contains('is-open'));

await page.goto(`${base}/?mute=1`);
await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 120000 });
await page.waitForFunction(() => window.__bl?.ctx?.net?.getStatus?.() === 'open', null, { timeout: 60000 });
await page.waitForFunction(() => !document.querySelector('.sh-menu__play')?.disabled, null, { timeout: 10000 });
await sleep(600);
await focus('.sh-mi[data-id="play"]');

// ------------------------------------------------------------------ home ---
check('Home: PLAY has the focus', (await active()) === 'play', await active());
const walk = [];
for (let i = 0; i < 6; i++) {
  await press('ArrowDown');
  walk.push(await active());
}
check('Home: Down walks the list', walk.join(',') === 'private,join,practice,loadout,settings,controls', walk.join(','));
check('Home: the code boxes are hidden until asked for', !(await isOpen()));
await focus('.sh-mi[data-id="join"]');
await press('Enter');
check('Home: Enter on Join with code opens the boxes, the focus in the field', (await isOpen()) && (await active()) === 'Room code', await active());
await press('ArrowUp');
check('Home: Up leaves the code field for its row', (await active()) === 'join', await active());
await press('ArrowDown');
check('Home: Down from the open row enters the field', (await active()) === 'Room code', await active());
await press('ArrowDown');
check('Home: Down leaves the field (no trap)', (await active()) === 'practice', await active());
await focus('.sh-mi[data-id="join"]');
await press('Enter');
await pad('ArrowDown');
check('PAD: d-pad Down leaves the code field', (await active()) === 'practice', await active());
await focus('.sh-mi[data-id="join"]');
await padA();
check('PAD: A on Join with code opens the boxes', (await isOpen()) && (await active()) === 'Room code', await active());
await pad('Escape');
check('PAD: B in the code field folds the boxes and selects the row', !(await isOpen()) && (await active()) === 'join', await active());
await press('Enter');
await page.keyboard.type('K7M2Q');
await sleep(150);
await press('Tab');
check('Home: Tab from a whole code goes to the join arrow', (await active()) === 'Join room', await active());
await press('Shift+Tab');
check('Home: Shift+Tab goes back to the field', (await active()) === 'Room code', await active());
await press('Escape');
await focus('.sh-mi[data-id="practice"]');
await press('ArrowRight');
check('Home: Right from the list reaches the card (Profile)', (await active()) === 'profile', await active());
await press('ArrowLeft');
check('Home: Left comes back to the line the list had', (await active()) === 'practice', await active());
await pad('ArrowRight');
check('PAD: d-pad Right reaches Profile', (await active()) === 'profile', await active());
await pad('Escape');
check('PAD: B in the corner goes back to the list', (await active()) === 'practice', await active());
await focus('.sh-mid__callsign');
await press('ArrowLeft');
check('Home: Left in the callsign is its caret', (await active()) === 'Callsign', await active());
await press('ArrowDown');
check('Home: Down leaves the callsign', (await active()) === 'profile', await active());
await focus('.sh-mid__callsign');
await pad('ArrowDown');
check('PAD: d-pad Down leaves the callsign', (await active()) === 'profile', await active());
await focus('.sh-mid__callsign');
await pad('Escape');
check('PAD: B in the callsign goes back to the list', (await active()) === 'practice', await active());
await focus('.sh-mid__callsign');
await press('ArrowUp');
check('Home: Up leaves the callsign too (back to the list)', (await active()) === 'practice', await active());
await focus('.sh-mid__callsign');
await pad('ArrowUp');
check('PAD: d-pad Up leaves the callsign', (await active()) === 'practice', await active());
await focus('.sh-mi[data-id="play"]');
const tabs = [];
for (let i = 0; i < 8; i++) {
  await press('Tab');
  tabs.push(await active());
}
check('Home: Tab follows the screen (the list, then the name and the card)', tabs.join(',') === 'private,join,practice,loadout,settings,controls,Callsign,profile', tabs.join(','));
check('Home: still on Home (nothing was pressed by the walk)', (await state()) === 'menu');

// ----------------------------------------------------------------- lobby ---
// Enter held on Private room through the round trip: its auto-repeat must not press START.
await focus('.sh-mi[data-id="private"]');
await page.keyboard.down('Enter');
await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'lobby', null, { timeout: 30000 });
await sleep(900);
check('Lobby: the room opens on START MATCH', (await active()) === 'Start match', await active());
for (let i = 0; i < 4; i++) {
  await page.keyboard.down('Enter'); // already down: Playwright sends it with repeat set
  await sleep(120);
}
await page.keyboard.up('Enter');
await sleep(600);
check('Lobby: an Enter held from Home (auto-repeat) never starts the match', (await state()) === 'lobby' && (await active()) === 'Start match', `${await state()} / ${await active()}`);
await press('ArrowUp');
check('Lobby: Up from START reaches Copy invite link', (await active()) === 'Copy invite link', await active());
await press('ArrowDown');
const lwalk = [];
for (let i = 0; i < 5; i++) {
  await press('ArrowDown');
  lwalk.push(await active());
}
check('Lobby: Down walks the menu, Leave room last', lwalk.join(',') === 'Match setup,Loadout,Settings,Controls,Leave room', lwalk.join(','));
await press('ArrowRight');
const side = await page.evaluate(() => document.querySelector('.sh-lobby__side')?.contains(document.activeElement));
check('Lobby: Right goes over to the teams', side, await active());
await press('ArrowLeft');
check('Lobby: Left comes back to the column', (await active()) === 'Leave room', await active());
await page.evaluate(() => document.activeElement?.blur());
await press('ArrowDown');
check('Lobby: with nothing focused, the first arrow lands on START (never Leave room)', (await active()) === 'Start match', await active());
await page.evaluate(() => document.activeElement?.blur());
await press('Tab');
check('Lobby: so does the first Tab', (await active()) === 'Start match', await active());
// The host's match setup, in place of the menu.
await focus('.sh-lobby__setupbtn');
await padA();
check('PAD: A on Match setup opens it on the Map row', (await active()) === 'Map', await active());
await press('ArrowDown');
await press('ArrowDown');
await press('ArrowDown');
await press('ArrowDown');
const before = await page.evaluate(() => document.activeElement.querySelector('.sh-set__value')?.textContent);
await pad('ArrowRight');
await sleep(500);
const after = await page.evaluate(() => document.activeElement.querySelector('.sh-set__value')?.textContent);
check('PAD: d-pad Right steps the Bots row', (await active()) === 'Bots' && Number(after) === Number(before) + 1, `${before} -> ${after}`);
await padA();
await sleep(500);
const again = await page.evaluate(() => document.activeElement.querySelector('.sh-set__value')?.textContent);
check('PAD: A steps it on', Number(again) === Number(after) + 1, `${after} -> ${again}`);
await pad('Escape');
check('PAD: B closes the setup and gives the focus back to Match setup', (await active()) === 'Match setup' && !(await page.evaluate(() => document.querySelector('.sh-lobby__col').classList.contains('is-setup'))), await active());
// The chat field: reached at the end of the right side, left with the d-pad or B.
await press('ArrowRight');
for (let i = 0; i < 30 && (await active()) !== 'Chat message'; i++) await press('ArrowDown');
check('Lobby: Down through the teams reaches the chat field', (await active()) === 'Chat message', await active());
await page.keyboard.type('gg');
await press('ArrowLeft');
check('Lobby: Left in the chat field is its caret', (await active()) === 'Chat message', await active());
await pad('ArrowDown');
check('PAD: d-pad Down leaves the chat field for its send key', (await active()) === 'Send message', await active());
await pad('ArrowUp');
await pad('ArrowUp');
check('PAD: d-pad Up leaves the chat field', (await active()) !== 'Chat message', await active());
await focus('.sh-chat__field');
await pad('Escape');
const back = await page.evaluate(() => document.querySelector('.sh-lobby__col')?.contains(document.activeElement));
check('PAD: B in the chat field goes back to the column', back, await active());
await focus('.sh-lobby__start');
await pad('Escape');
check('PAD: B on the column never leaves the room', (await state()) === 'lobby' && (await active()) === 'Start match', await active());

check('No page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(results.join('\n'));
await browser.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
