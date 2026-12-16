// Real-browser check of the v4 Home (and its dialogs) and the v3 Lobby (CONTRACT 9.12): the keyboard and a gamepad reach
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
const state = () => page.evaluate(() => window.__unkneel?.ctx?.app?.getState?.());
const dialog = (name) => page.evaluate((n) => !!document.querySelector(`.sh-modal--${n}`), name);

await page.goto(`${base}/?mute=1`);
await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: 120000 });
await page.waitForFunction(() => window.__unkneel?.ctx?.net?.getStatus?.() === 'open', null, { timeout: 60000 });
await page.waitForFunction(() => !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: 10000 });
await sleep(600);
await focus('[data-id="play"]');

// ------------------------------------------------------------------ home ---
// v4: PLAY, a 2 x 2 grid under it, the chip and the gear above; the arrows walk it as drawn.
const ROUTE = ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowDown'];
const EXPECT = 'loadout,challenges,training,private,loadout,play,profile,settings,play';
check('Home: PLAY has the focus', (await active()) === 'play', await active());
const walk = [];
for (const k of ROUTE) {
  await press(k);
  walk.push(await active());
}
check('Home: the arrows walk the screen as drawn', walk.join(',') === EXPECT, walk.join(','));
const padWalk = [];
for (const k of ROUTE) {
  await pad(k);
  padWalk.push(await active());
}
check('PAD: the d-pad walks it the same way', padWalk.join(',') === EXPECT, padWalk.join(','));
await focus('[data-id="challenges"]');
await press('Enter');
check('Home: Enter on CHALLENGES opens its dialog', await dialog('challenges'));
await press('Escape');
await sleep(250);
check('Home: Esc closes it, the focus back on its tile', !(await dialog('challenges')) && (await active()) === 'challenges', await active());
await focus('[data-id="private"]');
await padA();
await sleep(250);
check('PAD: A on PRIVATE ROOM opens its dialog on CREATE ROOM', (await dialog('room')) && (await active()) === 'create', await active());
await pad('ArrowDown');
check('PAD: d-pad Down reaches the code field', (await active()) === 'Room code', await active());
await page.keyboard.type('K7M2Q');
await sleep(150);
await pad('ArrowDown');
check('PAD: d-pad Down leaves the field (no trap) for JOIN', (await active()) === 'join', await active());
await pad('ArrowUp');
await pad('ArrowUp');
check('PAD: Up comes back to CREATE ROOM', (await active()) === 'create', await active());
await pad('Escape');
await sleep(250);
check('PAD: B closes the dialog, the focus back on its tile', !(await dialog('room')) && (await active()) === 'private', await active());
await focus('[data-id="play"]');
const tabs = [];
for (let i = 0; i < 7; i++) {
  await press('Tab');
  tabs.push(await active());
}
// PLAY's card first: the mode tag in its corner (the row the old mode picker had; CONTRACT 9.12 Tab
// order), then the grid, then the chip and the gear.
check('Home: Tab follows the screen (the mode tag in the PLAY card, the grid, then the chip and the gear)', tabs.join(',') === 'modes,loadout,challenges,private,training,profile,settings', tabs.join(','));
check('Home: still on Home (nothing was pressed by the walk)', (await state()) === 'menu');

// ----------------------------------------------------------------- lobby ---
// Enter held on CREATE ROOM through the round trip: its auto-repeat must not press START.
await focus('[data-id="private"]');
await press('Enter');
await sleep(300);
await focus('.sh-room__create');
await page.keyboard.down('Enter');
await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'lobby', null, { timeout: 30000 });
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
