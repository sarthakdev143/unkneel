// Real-browser check of the v4 Home (and its dialogs) and the v3 Lobby (CONTRACT 9.12): the keyboard and a gamepad reach
// every control, no text field traps the d-pad, Enter / A selects, Esc / B goes back, the first
// focus is sensible and Tab follows the screen. Keys are pressed for real, and a pad is played the
// way client/src/core/input.js dispatchMenuKey plays it: a synthetic keydown dispatched on the
// focused element (d-pad = arrows, B = Escape); pad A clicks a focused button.
//   node tools/nav-check-home-lobby.mjs --boot[=<port>] [--headed] [--shots <dir>] [--chrome=<path to chrome>]
//   node tools/nav-check-home-lobby.mjs --url=http://localhost:3146 [--headed] [--shots <dir>] [--chrome=<path to chrome>]
// The old positional form (http://localhost:3146 [--chrome <path>]) keeps working.
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): times the waits on the page's drawn state and
// focus (boot, the net opening, state/focus transitions). ci.yml's navhome row pins --slow 3, which
// is also the software default; a GPU is unchanged. The pacing sleeps stay wall-clock (see sleep below).
// No screenshots unless --shots <dir> (evidence stills only; the verdict is unchanged).
// Exits 1 on any failure.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath } from './lib/chrome.mjs';
import { parseFlags, flag } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { makeShot } from './lib/shot.mjs';

/** A software WebGL runner: the page answers state/focus reads seconds late, so the waits scale. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
/** --slow N, or 3 on software (ci.yml's row pins 3; GPU keeps 1, waitMs is a no-op there). */
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);

/**
 * The tool's argv (Tier 5.6: the shared dialect; the positional base and the space-form
 * --chrome survive as compat). `base` is null when --boot must supply it; `chrome` null
 * means the shared chromePath() default ($CHROME, else system Chrome there, else bundled).
 * @param {string[]} argv
 * @returns {{base: string | null, chrome: string | null, boot: number | null}}
 */
export function resolveArgs(argv) {
  const flags = parseFlags(argv);
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    // The space-form value flags (read by flag(), so the same guard): the next token is
    // theirs only when it exists and is not another flag.
    if ((argv[i] === '--chrome' || argv[i] === '--slow' || argv[i] === '--shots') && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) { i++; continue; }
    if (!argv[i].startsWith('--')) pos.push(argv[i]);
  }
  return {
    base: (typeof flags.url === 'string' && flags.url) || pos[0] || null,
    chrome: (typeof flags.chrome === 'string' && flags.chrome) || flag(argv, 'chrome', null) || null,
    boot: flags.boot === undefined ? null : flags.boot === true ? 0 : Number(flags.boot),
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { base: wantedBase, chrome, boot } = resolveArgs(process.argv.slice(2));
  const SHOTS = flag(process.argv, 'shots', '');
  const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const shotErrors = [];
  const booted = boot !== null ? await bootToolServer({ port: boot }) : null;
  const base = (wantedBase || (booted ? `http://127.0.0.1:${booted.port}` : 'http://localhost:3146')).replace(/\/$/, '');
  const { browser, page, errors } = await bootPage({
    executablePath: chrome || chromePath(),
    headlessArg: 'none',
    viewport: { width: 1366, height: 768 },
    useContext: false,
    defaultTimeoutMs: waitMs(30000),
  });
  const results = [];
  const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  // Pacing dwell and deliberate holds (after a press, before a read): wall-clock, unscaled. The waits on the
  // page's drawn state are until/untilFocus, whose timeouts scale on software GL.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /** The focused control, named as a player would. Function-form only: string predicates make
   * Playwright eval the expression in-page, which the page CSP can reject (one such EvalError
   * failed run 52035749888's Esc check while every sibling string wait passed). */
  const activeName = () => {
    const a = document.activeElement;
    if (!a || a === document.body) return 'none';
    const label = a.querySelector?.('.sh-lobby__label, .sh-set__label');
    return a.dataset.id || a.getAttribute('aria-label')?.split(':')[0] || (label ? label.textContent : '') || a.textContent.trim() || a.className;
  };
  const active = () => page.evaluate(activeName);
  /** A page condition; false on timeout (scaled on software GL), so the check still records the actual value.
   * The rejection reason is logged, never swallowed silently: a fast reject (CSP/navigation) is
   * diagnosable from the log line instead of reading as a plain timeout. */
  const until = (fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout: waitMs(timeout) }).then(() => true, (e) => {
    console.log(`INFO wait rejected: ${String(e?.message || e).split('\n')[0]}`);
    return false;
  });
  const untilFocus = (want, timeout = 10000) => until((w) => {
    const a = document.activeElement;
    if (!a || a === document.body) return 'none' === w;
    const label = a.querySelector?.('.sh-lobby__label, .sh-set__label');
    const name = a.dataset.id || a.getAttribute('aria-label')?.split(':')[0] || (label ? label.textContent : '') || a.textContent.trim() || a.className;
    return name === w;
  }, want, timeout);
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
  // Evidence only: failed stills go to shotErrors (never the page-error check), never fail a check.
  const shot = makeShot({ page, shotsDir: SHOTS, timeoutMs: SHOT_MS, errors: shotErrors });

  await page.goto(`${base}/?mute=1`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.net?.getStatus?.() === 'open', null, { timeout: waitMs(60000) });
  await page.waitForFunction(() => document.querySelector('[data-id="play"]')?.disabled === false, null, { timeout: waitMs(10000) });
  await sleep(600);
  await focus('[data-id="play"]');

  // ------------------------------------------------------------------ home ---
  // v4: PLAY, a 2 x 2 grid under it, the chip and the gear above; the arrows walk it as drawn.
  const ROUTE = ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowDown'];
  const EXPECT = 'loadout,challenges,training,private,loadout,play,profile,settings,play';
  const EXPECTED = EXPECT.split(',');
  check('Home: PLAY has the focus', (await active()) === 'play', await active());
  const walk = [];
  for (let i = 0; i < ROUTE.length; i++) {
    await press(ROUTE[i]);
    await untilFocus(EXPECTED[i]); // a timeout leaves the actual in the failure, as before
    walk.push(await active());
  }
  check('Home: the arrows walk the screen as drawn', walk.join(',') === EXPECT, walk.join(','));
  const padWalk = [];
  for (let i = 0; i < ROUTE.length; i++) {
    await pad(ROUTE[i]);
    await untilFocus(EXPECTED[i]);
    padWalk.push(await active());
  }
  check('PAD: the d-pad walks it the same way', padWalk.join(',') === EXPECT, padWalk.join(','));
  await shot('navhome-home-play');
  await focus('[data-id="challenges"]');
  await press('Enter');
  check('Home: Enter on CHALLENGES opens its dialog', await dialog('challenges'));
  await press('Escape');
  await sleep(250);
  check('Home: Esc closes it, the focus back on its tile', await until(() => !document.querySelector('.sh-modal--challenges') && document.activeElement?.dataset?.id === 'challenges'), await active());
  await focus('[data-id="private"]');
  await padA();
  await sleep(250);
  check('PAD: A on PRIVATE ROOM opens its dialog on CREATE ROOM', await until(() => !!document.querySelector('.sh-modal--room') && document.activeElement?.dataset?.id === 'create'), await active());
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
  check('PAD: B closes the dialog, the focus back on its tile', await until(() => !document.querySelector('.sh-modal--room') && document.activeElement?.dataset?.id === 'private'), await active());
  await focus('[data-id="play"]');
  const TABS = 'modes,loadout,challenges,private,training,squad,profile,settings'.split(',');
  const tabs = [];
  for (let i = 0; i < TABS.length; i++) {
    await press('Tab');
    await untilFocus(TABS[i]);
    tabs.push(await active());
  }
  // PLAY's card first: the mode tag in its corner (the row the old mode picker had; CONTRACT 9.12 Tab
  // order), then the grid, then the chip and the gear.
  check('Home: Tab follows the screen (the mode tag in the PLAY card, the grid, then the chip and the gear)', tabs.join(',') === 'modes,loadout,challenges,private,training,squad,profile,settings', tabs.join(','));
  check('Home: still on Home (nothing was pressed by the walk)', (await state()) === 'menu');

  // ----------------------------------------------------------------- lobby ---
  // Enter held on CREATE ROOM through the round trip: its auto-repeat must not press START.
  await focus('[data-id="private"]');
  await press('Enter');
  await sleep(300);
  await focus('.sh-room__create');
  await page.keyboard.down('Enter');
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'lobby', null, { timeout: waitMs(30000) });
  await sleep(900);
  check('Lobby: the room opens on START MATCH', await untilFocus('Start match', 30000), await active());
  await shot('navhome-lobby-start');
  for (let i = 0; i < 4; i++) {
    await page.keyboard.down('Enter'); // already down: Playwright sends it with repeat set
    await sleep(120);
  }
  await page.keyboard.up('Enter');
  await sleep(600);
  check('Lobby: an Enter held from Home (auto-repeat) never starts the match', (await state()) === 'lobby' && (await active()) === 'Start match', `${await state()} / ${await active()}`);
  // Host of a private room (CREATE ROOM above): the voice link field stands between the voice row
  // and the menu in the lobby column, so Up from START reaches it first, then Mic, then Team voice.
  await press('ArrowUp');
  check('Lobby: Up from START reaches the voice link field', (await active()) === 'Voice link (optional)', await active());
  await press('ArrowUp');
  check('Lobby: Up again reaches the mic toggle', (await active()).startsWith('Mic:'), await active());
  await press('ArrowUp');
  check('Lobby: Up once more reaches Team voice', (await active()) === 'Team voice', await active());
  await press('ArrowUp');
  check('Lobby: Up once more reaches Copy spectator link', (await active()) === 'Copy spectator link', await active());
  await press('ArrowUp');
  check('Lobby: Up once more reaches Copy invite link', (await active()) === 'Copy invite link', await active());
  for (let i = 0; i < 6 && (await active()) !== 'Start match'; i++) await press('ArrowDown');
  const LWALK = 'Match setup,Loadout,Settings,Controls,Leave room'.split(',');
  const lwalk = [];
  for (let i = 0; i < LWALK.length; i++) {
    await press('ArrowDown');
    await untilFocus(LWALK[i]);
    lwalk.push(await active());
  }
  check('Lobby: Down walks the menu, Leave room last', lwalk.join(',') === LWALK.join(','), lwalk.join(','));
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
  check('PAD: A on Match setup opens it on the Map row', await untilFocus('Map'), await active());
  await press('ArrowDown');
  await press('ArrowDown');
  await press('ArrowDown');
  await press('ArrowDown');
  const before = await page.evaluate(() => document.activeElement.querySelector('.sh-set__value')?.textContent);
  await pad('ArrowRight');
  await sleep(500);
  // Row identity is data-key='botDifficulty' (the 'Bot skill' NAME comes from the aria-label
  // fallback in activeName): dataset.id never equals it, so the old wait could never succeed.
  const botSkillChanged = (prev) => document.activeElement?.dataset?.key === 'botDifficulty' && document.activeElement.querySelector('.sh-set__value')?.textContent !== prev;
  await until(botSkillChanged, before);
  const after = await page.evaluate(() => document.activeElement.querySelector('.sh-set__value')?.textContent);
  check('PAD: d-pad Right steps the Bots row', (await active()) === 'Bot skill' && before === 'Regular' && after === 'Veteran', `${before} -> ${after} @ ${await active()}`);
  await padA();
  await sleep(500);
  await until(botSkillChanged, after);
  const again = await page.evaluate(() => document.activeElement.querySelector('.sh-set__value')?.textContent);
  check('PAD: A steps it on', again === 'Recruit', `${after} -> ${again}`);
  await pad('Escape');
  check('PAD: B closes the setup and gives the focus back to Match setup', await until((want) => {
    if (document.querySelector('.sh-lobby__col')?.classList.contains('is-setup')) return false;
    const a = document.activeElement;
    if (!a || a === document.body) return false;
    const label = a.querySelector?.('.sh-lobby__label, .sh-set__label');
    const name = a.dataset.id || a.getAttribute('aria-label')?.split(':')[0] || (label ? label.textContent : '') || a.textContent.trim() || a.className;
    return name === want;
  }, 'Match setup'), await active());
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
  if (shotErrors.length) console.log(`INFO ${shotErrors.length} screenshot(s) failed: ${shotErrors.slice(0, 3).join(' | ')}`);
  console.log(results.join('\n'));
  await browser.close();
  await booted?.close?.();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
