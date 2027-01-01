// Coarse-pointer touch-target floors (08-touch-targets, mobile.css): an emulated 844x390 landscape
// phone (hasTouch + isMobile, so Chrome reports a coarse pointer) measures the visible shell
// controls at Home, in a private-room lobby (.sh-lobby__item, .sh-lobby__item--quiet,
// .sh-chat__field; .sh-lobby__copy/.sh-lobby__voicebtn optional; the host's Match setup .sh-set
// rows and .sh-set__step marks as an optional group), in the Training pause (.sh-pause__item) and
// in Settings (.sh-gentle__sl, .sh-gentle__val, .sh-gentle__reset when shown,
// .sh-gentle__item--quiet rows, .sh-gentle__foot). Rows/bars must be >=44px tall;
// buttons/tiles/chips >=44px in both dimensions — the WCAG/Material touch floor mobile.css's raw
// `@media (pointer: coarse)` block exists to guarantee. Bounding boxes are measured in the page;
// a screenshot is evidence, never the verdict.
//
// The fragility this leg guards: many of those floors used to live only under
// `:root[data-input='touch']`, and data-input flips to 'kbm' on the first keyboard/mouse event
// while the pointer stays coarse (core/input.js useKeyboardMouse). So after the pre-flip pass the
// tool presses a real key (page.keyboard, on a non-editable target), asserts <html data-input>
// actually flipped to 'kbm', and re-measures the same controls in that state: the raw coarse
// floors must still hold. A touch tap would flip it straight back.
//
// Route (honest): Home's PRIVATE ROOM tile -> CREATE ROOM dialog's CREATE ROOM button, by taps
// while touch drives (the route tools/nav-check-home-lobby.mjs:173-178, tools/rejoin-check.mjs:121-123
// and tools/loadout-v4-check.mjs:594-596 drive by key/click). It is a private room the page hosts,
// so it stays in its lobby on START MATCH until the host presses it: nothing auto-starts under the
// measurements. The lobby group is measured pre-flip, then THE FLIP (Alt, same mechanism as the
// pause flip) happens inside the lobby with no navigation and the group is re-measured on the same
// DOM; post-flip Match setup and Leave room -> LEAVE use mouse clicks, which keep data-input at
// 'kbm'. Leaving returns to Home and the Training leg below starts there with taps, which restore
// 'touch' for its own touch-first journey: its pause/Settings pass and flip are as before.
//
// Emulation honesty: hasTouch + isMobile at 844x390 CSS px (deviceScaleFactor 1, the pattern
// tools/touch-training-check.mjs uses). Chrome reports a coarse pointer and taps/keys are real
// trusted CDP input events, but this is not a physical phone: no real finger size, bezel, browser
// chrome or gesture navigation. It proves rendered CSS/DOM geometry under a coarse pointer in
// both data-input states, not on-device feel. The in-match HUD touch layer's own sizes are proven
// by touch-training-check.mjs and are not duplicated here.
//
//   npx vite build && node tools/touch-sizes-check.mjs [--port 3209] [--shots <dir>] [--slow 3]
//
// --slow N (software WebGL only scales the condition waits; ci.yml pins 3). Exits 1 on any failed
// check: a measured control under 44px, a required control missing, a group with zero measured
// controls, or the data-input flip not happening.
import { flag as flagValue } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { slowScale } from './lib/chrome.mjs';
import { makeShot } from './lib/shot.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const arg = (name, fallback) => flagValue(argv, name, fallback);
const PORT = Number(arg('port', 3209));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, arg('dist', 'dist'));
const SHOTS = arg('shots', '');
const VIEW = { width: 844, height: 390 };
// Same scaling as touch-training-check.mjs: on a software-GL runner a frame costs seconds, so the
// condition waits scale (--slow 3 there); the waits here are polls on page state, never sleeps.
const { SOFTWARE, SLOW, waitMs, sleep } = slowScale(argv);
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const info = (name, detail = '') => console.log(`INFO  ${name}${detail ? `  (${detail})` : ''}`);

const server = await bootToolServer({ port: PORT, distDir: DIST });
const errors = [];
const { browser, page } = await bootPage({
  argv,
  headedMode: 'always-headless',
  viewport: VIEW,
  contextOptions: { hasTouch: true, isMobile: true },
  muteAudio: true,
  backgrounding: true,
  errors,
  cdp: true,
});

await page.addInitScript(() => {
  try {
    if (!localStorage.getItem('unkneel.settings.v1')) localStorage.setItem('unkneel.settings.v1', JSON.stringify({ quality: 'low', muted: true, _v: 6 }));
  } catch {
    /* no storage */
  }
});

const shotErrors = [];
const shot = makeShot({ page, shotsDir: SHOTS, timeoutMs: SHOT_MS, errors: shotErrors });

async function until(fn, timeout = waitMs(120000), what = 'condition') {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await page.evaluate(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

const dataInput = () => page.evaluate(() => document.documentElement.dataset.input || '(unset)');

/**
 * The verdict's numbers, measured in the page: every match of each selector with its rendered
 * rect. Hidden matches (display:none, visibility:hidden — e.g. a reset mark at its default — or
 * inside a [hidden] subtree) and zero-size rects are counted, not measured.
 */
const measureData = (controls) =>
  page.evaluate((list) => {
    const round1 = (n) => Math.round(n * 10) / 10;
    return list.map(({ sel, kind, required }) => {
      const els = [...document.querySelectorAll(sel)];
      const rects = [];
      let hidden = 0;
      for (const el of els) {
        const b = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const shown = b.width > 0 && b.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && !el.closest('[hidden]');
        if (!shown) {
          hidden++;
          continue;
        }
        rects.push({ w: round1(b.width), h: round1(b.height) });
      }
      return { sel, kind, required: !!required, dom: els.length, hidden, rects };
    });
  }, controls);

/** One PASS/FAIL line per measured control; absent/hidden optional controls are reported, not failed. */
async function measureGroup(label, controls) {
  const data = await measureData(controls);
  let measured = 0;
  for (const entry of data) {
    if (entry.rects.length === 0) {
      if (entry.required) {
        check(`${label} ${entry.sel} present`, false, `missing selector ${entry.sel}: 0 visible (${entry.dom} in DOM, ${entry.hidden} hidden)`);
      } else {
        info(`${label} ${entry.sel} absent/hidden — reported, not failed`, `${entry.dom} in DOM, ${entry.hidden} hidden`);
      }
      continue;
    }
    entry.rects.forEach((r, i) => {
      measured++;
      const ok = entry.kind === 'bar' ? r.h >= 44 : r.w >= 44 && r.h >= 44;
      check(
        `${label} ${entry.sel}#${i} ${entry.kind === 'bar' ? 'row/bar' : 'button'} >=44px`,
        ok,
        `${r.w}x${r.h}px, need ${entry.kind === 'bar' ? 'h>=44' : 'w>=44 & h>=44'}`,
      );
    });
  }
  if (measured === 0) check(`${label} measured at least one control`, false, 'zero visible controls measured in this group');
  return measured;
}

// 'bar' = a full-width row (height is the floor); 'button' = a tile/chip (both dimensions).
const HOME = [
  { sel: '[data-id="play"]', kind: 'button', required: true },
  { sel: '.sh-home__mode', kind: 'button', required: true },
  { sel: '.sh-home__squad', kind: 'button', required: false },
  { sel: '[data-id="settings"]', kind: 'button', required: false },
];
// The lobby (08-touch-targets A1/A2/A19/A20): rows/bars use the height floor; copy-link and voice
// buttons are tiles (both dimensions). On this route the host sees START, Match setup, Loadout,
// the quiet Settings/Controls/Leave room lines, both copy links, the voice scope + mic buttons and
// the chat field, so the quiet rows are required here; copy/voice stay optional-reported only so a
// route or build that hides them says so instead of failing on an absent selector.
const LOBBY = [
  { sel: '.sh-lobby__item', kind: 'bar', required: true },
  { sel: '.sh-lobby__item--quiet', kind: 'bar', required: true },
  { sel: '.sh-chat__field', kind: 'bar', required: true },
  { sel: '.sh-lobby__copy', kind: 'button', required: false },
  { sel: '.sh-lobby__voicebtn', kind: 'button', required: false },
];
// Match setup (08-touch-targets A4/A5) is the host's panel in place of the menu; its rows are bars
// and its ‹ › marks are row-height steppers (the row click is the other hit). Optional group: if
// MATCH SETUP does not open on this route it is reported, not failed.
const LOBBY_SETUP = [
  { sel: '.sh-set', kind: 'bar', required: true },
  { sel: '.sh-set__step', kind: 'bar', required: true },
];
const PAUSE = [{ sel: '.sh-pause__item', kind: 'bar', required: true }];
const SETTINGS_MENU = [
  { sel: '.sh-gentle__item--quiet', kind: 'bar', required: true },
  { sel: '.sh-gentle__foot', kind: 'bar', required: true },
];
const SETTINGS_CATEGORY = [
  { sel: '.sh-gentle__sl', kind: 'bar', required: true },
  { sel: '.sh-gentle__val', kind: 'button', required: true },
  { sel: '.sh-gentle__reset', kind: 'button', required: false },
  { sel: '.sh-gentle__foot', kind: 'bar', required: true },
  { sel: '.sh-gentle__item--quiet', kind: 'bar', required: false },
];

const PAUSE_SETTINGS = () => page.locator('.sh-pause__item').filter({ hasText: 'Settings' });
const SOUND_CATEGORY = () => page.locator('.sh-gentle__item[data-id="sound"]');
const SETTINGS_FOOT = () => page.locator('.sh-modal--settings .sh-gentle__foot');

async function waitVisible(locator, what) {
  await locator.first().waitFor({ state: 'visible', timeout: waitMs(30000) });
  info(`reached ${what}`);
}

/**
 * THE FLIP: a real trusted key press on a non-editable target. core/input.js onKeyDown calls
 * useKeyboardMouse() before any action lookup, so Alt flips data-input to 'kbm' without pressing
 * anything else; the coarse pointer does not change. Returns before/after for the check detail.
 */
async function flipToKbm() {
  const before = await dataInput();
  await page.keyboard.press('Alt');
  let flipped = true;
  try {
    await until(() => (document.documentElement.dataset.input === 'kbm' ? true : null), waitMs(30000), 'data-input flipping to kbm');
  } catch {
    flipped = false;
  }
  const after = await dataInput();
  return { before, after, flipped: flipped && after === 'kbm' };
}

/**
 * Match setup is an optional lobby group: `press(selector)` opens/closes its controls (tap while
 * touch drives, click after the flip). A tap that never opens the panel is reported, not failed.
 */
async function measureLobbySetup(label, press) {
  await press('.sh-lobby__setupbtn');
  let opened = true;
  try {
    await page.locator('.sh-lobby__col.is-setup .sh-set').first().waitFor({ state: 'visible', timeout: waitMs(15000) });
  } catch {
    opened = false;
  }
  if (!opened) {
    info(`${label} MATCH SETUP unreachable on this route — optional group reported, not failed`);
    return;
  }
  await measureGroup(label, LOBBY_SETUP);
  await press('.sh-lobby__done');
  await waitVisible(page.locator('.sh-lobby__setupbtn'), 'the lobby menu back from Match setup');
}

try {
  await page.goto(`http://127.0.0.1:${PORT}/`, { timeout: waitMs(120000) });
  await until(
    () => !!document.querySelector('[data-id="training"]') && !!document.querySelector('[data-id="play"]') && !!document.querySelector('.sh-home__mode'),
    waitMs(180000),
    'Home interactive',
  );
  info('data-input at Home', await dataInput());
  await measureGroup('home (coarse, touch)', HOME);
  await shot('touch-sizes-home');

  // Lobby: Home -> PRIVATE ROOM -> CREATE ROOM by tap while touch drives (the route the tools in
  // the header use). The created private room opens on START with every host control visible.
  await until(() => window.__unkneel?.ctx?.net?.getStatus?.() === 'open', waitMs(60000), 'the net open for a private room');
  await page.locator('.sh-home__tile--private').tap({ timeout: waitMs(30000) });
  await waitVisible(page.locator('.sh-room__create'), 'the Private room dialog');
  await page.locator('.sh-room__create').tap({ timeout: waitMs(30000) });
  await until(() => window.__unkneel?.ctx?.app?.getState?.() === 'lobby', waitMs(30000), 'the created room\'s lobby');
  await waitVisible(page.locator('.sh-lobby__setupbtn'), 'the lobby menu (room host)');
  check('a private room opens in its lobby under touch emulation (Home PRIVATE ROOM -> CREATE ROOM)', true);
  await measureGroup('lobby (coarse, touch)', LOBBY);
  await shot('touch-sizes-lobby-touch');
  await measureLobbySetup('lobby-setup (coarse, touch)', (sel) => page.locator(sel).first().tap({ timeout: waitMs(30000) }));

  // Flip inside the lobby (no navigation): the same Alt mechanism as the pause flip below.
  const lobbyFlip = await flipToKbm();
  check(
    'lobby flip: a keyboard press flips <html data-input> to kbm on the coarse pointer',
    lobbyFlip.flipped,
    `before=${lobbyFlip.before} after=${lobbyFlip.after} via page.keyboard.press('Alt')`,
  );
  await measureGroup('lobby (coarse, after kbm flip)', LOBBY);
  await shot('touch-sizes-lobby-kbm');
  await measureLobbySetup('lobby-setup (coarse, after kbm flip)', (sel) => page.locator(sel).first().click({ timeout: waitMs(30000) }));

  // Back to Home by mouse click (keeps kbm) for the Training leg, whose taps restore touch.
  await page.locator('.sh-lobby__leave').first().click({ timeout: waitMs(30000) });
  await waitVisible(page.locator('.sh-lobby__confirm [data-id="leave-yes"]'), 'the Leave room confirm');
  await page.locator('.sh-lobby__confirm [data-id="leave-yes"]').first().click({ timeout: waitMs(30000) });
  await until(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', waitMs(60000), 'the app back at Home after leaving the room');
  await waitVisible(page.locator('[data-id="training"]'), 'Home again after leaving the room');
  check('lobby exit returns to Home before the Training leg', true);

  // Training -> touch pause ring -> pause (the touch-training route, as a finger would).
  await page.locator('[data-id="training"]').tap({ timeout: waitMs(30000) });
  await until(
    () => window.__unkneel?.ctx?.app?.getState?.() === 'live' && !!document.querySelector('.hud-root.is-touch'),
    waitMs(120000),
    'Training live with the touch HUD shown',
  );
  check('Training enters live under touch emulation (844x390 landscape)', true);

  const pauseBox = await page.locator('.hud-touch__button--pause').first().boundingBox({ timeout: waitMs(30000) });
  await page.touchscreen.tap(pauseBox.x + pauseBox.width / 2, pauseBox.y + pauseBox.height / 2);
  await until(
    () => !!document.querySelector('.sh-pause__item--leave') && document.querySelector('.sh-pause__item--leave').offsetParent !== null,
    waitMs(30000),
    'the pause panel from the touch pause button',
  );
  check('touch pause button opens the pause', true);
  await measureGroup('pause (coarse, touch)', PAUSE);
  await shot('touch-sizes-pause-touch');

  // Pause -> SETTINGS -> Sound (sliders), by tap while touch still drives.
  await PAUSE_SETTINGS().tap({ timeout: waitMs(30000) });
  await waitVisible(page.locator('.sh-gentle__menu'), 'the Settings menu');
  await measureGroup('settings-menu (coarse, touch)', SETTINGS_MENU);
  await SOUND_CATEGORY().tap({ timeout: waitMs(30000) });
  await waitVisible(page.locator('.sh-gentle__sl'), 'the Sound sliders');
  await measureGroup('settings-category (coarse, touch)', SETTINGS_CATEGORY);
  await shot('touch-sizes-settings-touch');

  // Back out to the pause (foot: category -> menu -> pause), still by touch.
  await SETTINGS_FOOT().tap({ timeout: waitMs(30000) });
  await waitVisible(page.locator('.sh-gentle__menu'), 'the Settings menu on the way back');
  await SETTINGS_FOOT().tap({ timeout: waitMs(30000) });
  await until(
    () => !!document.querySelector('.sh-pause__item--leave') && document.querySelector('.sh-pause__item--leave').offsetParent !== null,
    waitMs(30000),
    'the pause panel again',
  );

  // THE PAUSE FLIP: the same trusted Alt press on the focused pause button; the Training tap above
  // restored 'touch', so the pre-flip pause/Settings pass stays touch-first as before.
  const pauseFlip = await flipToKbm();
  check(
    'flip precondition: a keyboard press flips <html data-input> to kbm on the coarse pointer',
    pauseFlip.flipped,
    `before=${pauseFlip.before} after=${pauseFlip.after} via page.keyboard.press('Alt')`,
  );
  await measureGroup('pause (coarse, after kbm flip)', PAUSE);
  await shot('touch-sizes-pause-kbm');

  // Post-flip navigation by mouse click, which keeps data-input at 'kbm' (a tap would restore
  // 'touch' and void the measurement). The floors must hold in this state with no touch input.
  await PAUSE_SETTINGS().click({ timeout: waitMs(30000) });
  await waitVisible(page.locator('.sh-gentle__menu'), 'the Settings menu after the flip');
  await measureGroup('settings-menu (coarse, after kbm flip)', SETTINGS_MENU);
  await SOUND_CATEGORY().click({ timeout: waitMs(30000) });
  await waitVisible(page.locator('.sh-gentle__sl'), 'the Sound sliders after the flip');
  await measureGroup('settings-category (coarse, after kbm flip)', SETTINGS_CATEGORY);
  await shot('touch-sizes-settings-kbm');
  info('data-input at the end', await dataInput());

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  check('the run', false, err?.stack || String(err));
  await shot('zz-failure');
} finally {
  if (shotErrors.length) console.log(`INFO ${shotErrors.length} screenshot(s) failed: ${shotErrors.slice(0, 3).join(' | ')}`);
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
}
console.log(results.every(Boolean) ? 'ALL PASS' : `${results.filter((r) => !r).length} FAILED`);
process.exit(results.every(Boolean) ? 0 : 1);
