// Settings and Controls v3: keyboard and gamepad parity in a real browser (CONTRACT 9.12), after the
// 2026-11-21 friction pass (no fold, the tip, typed values, the reset mark, Controls as one list).
//   node tools/settings-nav-check.mjs --boot[=<port>] [--headed] [--shots=<dir>] [--chrome=<path>] [--slow N]
//   node tools/settings-nav-check.mjs --url=http://localhost:3141 [--headed] [--shots=<dir>] [--chrome=<path>] [--slow N]
// The old positional form (http://localhost:3141 [--headed] [--shots dir]) keeps working.
// Real keys go through Playwright; the pad is driven the way core/input.js does it: the d-pad
// and B are synthetic keydowns dispatched on the focused element (dispatchMenuKey), A is a
// click() on the focused button. Prints PASS / FAIL lines and exits non-zero on a failure. It
// changes settings and keys in its own browser profile only.
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { parseFlags, flag } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';

// Software WebGL on a CI runner spends seconds on a frame; a GPU keeps these figures.
// ci.yml's navsettings row pins --slow 3, which is also the software default; an explicit --slow
// (--slow N or --slow=N) overrides it (a GPU stays unscaled either way).
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv.slice(2), 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const SHOT_TIMEOUT = SOFTWARE ? 240000 : 30000;

/**
 * The tool's argv (Tier 5.6: the shared dialect; the positional base and the space-form
 * --shots/--chrome survive as compat). `base` is null when --boot must supply it.
 * @param {string[]} argv
 * @returns {{base: string | null, headed: boolean, shots: string | null, boot: number | null}}
 */
export function resolveArgs(argv) {
  const flags = parseFlags(argv);
  // Positionals, skipping the value token a space-form --shots, --chrome or --slow consumes.
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    // A value flag consumes the next token only when it exists and is not another flag
    // (flag()'s guard: `--chrome --slow 3` must not eat --slow, nor `--shots --chrome` the path).
    if ((argv[i] === '--shots' || argv[i] === '--chrome' || argv[i] === '--slow') && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) { i++; continue; }
    if (!argv[i].startsWith('--')) pos.push(argv[i]);
  }
  return {
    base: (typeof flags.url === 'string' && flags.url) || pos[0] || null,
    headed: flags.headed === true,
    shots: (typeof flags.shots === 'string' && flags.shots) || flag(argv, 'shots', null) || null,
    boot: flags.boot === undefined ? null : flags.boot === true ? 0 : Number(flags.boot),
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { base: wantedBase, headed, shots, boot } = resolveArgs(process.argv.slice(2));
  const booted = boot !== null ? await bootToolServer({ port: boot }) : null;
  const base = (wantedBase || (booted ? `http://127.0.0.1:${booted.port}` : 'http://localhost:3141')).replace(/\/$/, '');

  const browser = await chromium.launch({ executablePath: flag(process.argv, 'chrome', chromePath()), headless: !headed, args: glArgs() });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const results = [];
  const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shotErrors = [];
  // Evidence only: no check reads the PNG, so a failed still is recorded and the walk carries on.
  async function shot(name) {
    if (!shots) return;
    await page.mouse.move(1, 1);
    await sleep(700);
    try {
      await page.screenshot({ path: join(shots, name + '.png'), timeout: SHOT_TIMEOUT });
    } catch (e) {
      const why = String(e?.message || e).split('\n')[0];
      shotErrors.push(`${name}: ${why}`);
      console.log(`INFO screenshot ${name}: ${why}`);
    }
  }
  const press = async (k) => {
    await page.keyboard.press(k);
    await sleep(90);
  };
  /** A d-pad press or B, as core/input dispatchMenuKey sends it. */
  const pad = async (key) => {
    await page.evaluate((k) => (document.activeElement || window).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })), key);
    await sleep(90);
  };
  /** Pad A: core/input clicks the focused button. */
  const padA = async () => {
    await page.evaluate(() => document.activeElement?.matches?.('button') && document.activeElement.click());
    await sleep(120);
  };
  /** What has the focus: a line's key, row, id or class. */
  const active = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      if (!a || a === document.body) return 'none';
      return a.dataset?.key || a.dataset?.row || a.dataset?.id || (a.dataset?.more ? 'more' : '') || a.getAttribute('aria-label') || a.className;
    });
  const setting = (k) => page.evaluate((key) => window.__unkneel.ctx.settings.get(key), k);
  /** The page's tip: the selected line's one explanation. */
  const tip = () => page.evaluate(() => [...document.querySelectorAll('.sh-panels .sh-gentle__tip')].map((n) => n.textContent).join(' '));
  const panel = () => page.evaluate(() => window.__unkneel.ctx.shell.getPanel());
  const head = () => page.evaluate(() => [...document.querySelectorAll('.sh-panels .sh-gentle__kicker, .sh-panels .sh-gentle__title')].map((n) => n.textContent).join(' / '));
  const open = async (name) => {
    await page.evaluate((n) => window.__unkneel.exec('shell.panel', n), name);
    await sleep(400);
  };
  /** The focused line stands wholly inside the rows' window. */
  const inView = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      const win = a?.closest('.sh-gentle__win');
      if (!win) return true;
      const r = a.getBoundingClientRect();
      const w = win.getBoundingClientRect();
      return r.top >= w.top - 1 && r.bottom <= w.bottom + 1;
    });

  await page.goto(`${base}/?mute=1`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(120000) });
  await sleep(1500);

  // ------------------------------------------------------------- Settings ---
  /** Every key hint on the open page ("[Esc]" and the like) is part of a button that works: no dead hints. */
  const deadHints = () => page.evaluate(() => [...document.querySelectorAll('.sh-panels *')].filter((n) => n.childElementCount === 0 && /^[[A-Za-z ]+]$/.test(n.textContent.trim()) && n.offsetParent && !n.closest('button')).map((n) => n.textContent.trim()));
  await open('settings');
  check('Settings: no key hint that is not a button', (await deadHints()).length === 0, (await deadHints()).join(','));
  check('Settings opens on its seven categories, Graphics first', (await active()) === 'graphics', await active());
  check('The head says the game, then Settings', /^unkneel \/ settings$/i.test(await head()), await head());
  await press('ArrowDown');
  await press('ArrowDown');
  check('Down walks the categories', (await active()) === 'mouse', await active());
  check('A selected category says what it holds, in the tip', /aim sensitivity/i.test(await tip()), await tip());
  await press('ArrowUp');
  check('Up walks back', (await active()) === 'sound', await active());
  check('Sound tip mentions team voice and mute', /team voice/i.test(await tip()) && /mute/i.test(await tip()), await tip());
  await shot('settings');
  await press('Enter');
  check('Sound opens on Master volume', (await active()) === 'volMaster', await active());
  await press('ArrowDown');
  check('Mute is one step from Master volume', (await active()) === 'muted', await active());
  await shot('sound');
  await press('Escape');
  await press('ArrowUp');
  await press('ArrowUp');
  check('Up stops at the first line', (await active()) === 'graphics', await active());
  await press('Tab');
  check('Tab follows the screen', (await active()) === 'sound', await active());
  await press('Shift+Tab');
  await press('Enter');
  check('Enter opens Graphics on its first row, Quality', (await active()) === 'quality', await active());
  check('The head says Settings, then the category', /Settings \/ Graphics/i.test(await head()), await head());
  const q0 = await setting('quality');
  await press('ArrowRight');
  const q1 = await setting('quality');
  check('Right steps the value (Quality)', q0 === 'auto' && q1 === 'low', `${q0} -> ${q1}`);
  await press('ArrowLeft');
  check('Left steps it back', (await setting('quality')) === 'auto');
  check('The selected row explains itself in the tip; no row has a line of its own', /next map load/.test(await tip()) && (await page.evaluate(() => document.querySelectorAll('.sh-gentle__row .sh-gentle__why').length)) === 0, await tip());
  check('Field of view stands under Quality: nothing waits behind a fold', await page.evaluate(() => document.querySelector('[data-key="fov"]')?.hidden === false && !document.querySelector('[data-more]')));
  await press('ArrowDown');
  check('Down reaches Frame rate cap', (await active()) === 'fpsCap', await active());
  await press('ArrowDown');
  check('Down reaches Field of view', (await active()) === 'fov', await active());
  const fov0 = await setting('fov');
  await press('ArrowRight');
  check('Right moves a slider one step', (await setting('fov')) === fov0 + 1, `${fov0} -> ${await setting('fov')}`);
  check('Away from its default, the row shows its reset mark', await page.evaluate(() => getComputedStyle(document.querySelector('[data-key="fov"] .sh-gentle__reset')).visibility === 'visible'));
  await press('Backspace');
  check('Backspace puts the row back to its default', (await setting('fov')) === fov0, String(await setting('fov')));
  await press('Escape');
  check('Esc steps back to the categories, on the one it came from', (await active()) === 'graphics' && (await panel()) === 'settings', await active());

  // The pad: d-pad, A, B.
  for (let i = 0; i < 4; i += 1) await pad('ArrowDown');
  check('PAD: d-pad Down walks to Crosshair', (await active()) === 'crosshair', await active());
  await padA();
  check('PAD: A opens Crosshair on Style', (await active()) === 'crosshairStyle', await active());
  // panelSettings' openCategory hides the preview and reveals it one rAF later, so a software
  // rasteriser (SwiftShader) can land its frame after the 120 ms padA wait: wait for the reveal.
  await page.waitForFunction(() => {
    const xp = document.querySelector('.sh-modal--settings .sh-gentle__xp');
    if (!xp || xp.hidden) return false;
    const r = xp.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }, null, { timeout: waitMs(10000), polling: 50 }).catch(() => {});
  check('Crosshair: the preview stands at the centre of the screen', await page.evaluate(() => {
    const xp = document.querySelector('.sh-modal--settings .sh-gentle__xp');
    if (!xp || xp.hidden) return false;
    const r = xp.getBoundingClientRect();
    return Math.abs(r.left - innerWidth / 2) < 2 && Math.abs(r.top - innerHeight / 2) < 2;
  }));
  check('Crosshair: all ten styles on the line, no "+4"', await page.evaluate(() => document.querySelectorAll('[data-key="crosshairStyle"] .sh-gentle__tile').length === 10 && !document.querySelector('.sh-gentle__tile--door')));
  await pad('ArrowRight');
  check('PAD: d-pad Right steps the style', (await setting('crosshairStyle')) === 'dot', await setting('crosshairStyle'));
  await pad('ArrowLeft');
  await pad('ArrowDown');
  check('PAD: d-pad Down reaches Colour', (await active()) === 'crosshairColor', await active());
  await pad('ArrowRight');
  check('PAD: d-pad Right picks the next colour', (await setting('crosshairColor')) === 'green', await setting('crosshairColor'));
  await pad('ArrowLeft');
  // Walk to the last row: every line on the way stays in the window.
  let allInView = true;
  let last = '';
  for (let i = 0; i < 16; i += 1) {
    await pad('ArrowDown');
    allInView = allInView && (await inView());
    last = await active();
  }
  check('PAD: the last row of Crosshair is reachable and in view', last === 'crosshairCode' && allInView, `${last}, in view ${allInView}`);
  await pad('ArrowRight');
  await padA();
  await sleep(300);
  const field = await page.evaluate(() => document.activeElement?.tagName === 'INPUT' && document.activeElement.getAttribute('aria-label'));
  check('Paste with no clipboard opens one field for the code, focused', field === 'Paste a crosshair code', String(field));
  await page.keyboard.type('nonsense');
  await pad('ArrowUp');
  check('PAD: d-pad Up leaves the field (no trap)', (await active()) === 'crosshairCode', await active());
  await padA();
  await sleep(300);
  await pad('Escape');
  check('PAD: B leaves the field to its row', (await active()) === 'crosshairCode', await active());
  await press('Enter');
  await sleep(300);
  await page.keyboard.type('BL1-0w8131e01i1w');
  await press('Enter');
  await sleep(200);
  check('Enter in the field applies a code and returns to the row', (await active()) === 'crosshairCode', await active());
  // Off / On by Enter (pad A): Dynamic gap.
  for (let i = 0; i < 9 && (await active()) !== 'crosshairDynamic'; i += 1) await pad('ArrowUp');
  const dyn = await setting('crosshairDynamic');
  await padA();
  check('PAD: A flips Off / On', (await setting('crosshairDynamic')) === !dyn);
  await padA();
  await pad('Escape');
  check('PAD: B steps back one level', (await active()) === 'crosshair' && (await panel()) === 'settings', await active());
  await pad('Escape');
  check('PAD: B on the categories closes Settings', (await panel()) === null, String(await panel()));

  // A typed value: Enter on a slider row opens one field over its number.
  await open('settings');
  await press('ArrowDown');
  await press('ArrowDown');
  await press('Enter');
  check('Mouse & Aim opens on Mouse sensitivity, Aim sensitivity under it', (await active()) === 'sensitivity' && (await page.evaluate(() => document.querySelector('[data-key="adsSensitivity"]')?.hidden === false)), await active());
  await press('Enter');
  const typing = await page.evaluate(() => document.activeElement?.tagName === 'INPUT' && document.activeElement.getAttribute('aria-label'));
  check('Enter on a slider opens its typed field, focused', typing === 'Type Mouse sensitivity', String(typing));
  await page.keyboard.type('1.3');
  await press('Enter');
  check('Typed 1.3 + Enter sets 1.30 and returns to the row', (await setting('sensitivity')) === 1.3 && (await active()) === 'sensitivity', `${await setting('sensitivity')} ${await active()}`);
  await press('Enter');
  await page.keyboard.type('7');
  await press('Escape');
  check('Esc in the field cancels it (the page stays)', (await setting('sensitivity')) === 1.3 && (await panel()) === 'settings' && (await active()) === 'sensitivity');
  await press('Escape');
  await press('Escape');

  // About · version · Licences: Licences is a line the keys and the d-pad reach, after the reset.
  await open('settings');
  for (let i = 0; i < 7; i += 1) await press('ArrowDown');
  check('Down from the last category reaches Reset to defaults', (await active()) === 'reset', await active());
  await pad('ArrowDown');
  check('PAD: the d-pad reaches Licences after it', (await active()) === 'licences', await active());
  check('…in the About line, with the version', /^About · v\d+\.\d+\.\d+ · Licences$/.test(await page.evaluate(() => document.querySelector('.sh-modal--settings .sh-gentle__about')?.textContent || '')));
  await press('Escape');

  // Device rows: a gamepad appears.
  await page.evaluate(() => window.dispatchEvent(new Event('gamepadconnected')));
  await open('settings');
  await press('ArrowDown');
  await press('ArrowDown');
  await press('Enter');
  const rowsShown = await page.evaluate(() => [...document.querySelectorAll('.sh-gentle__win [data-key]')].filter((r) => !r.hidden).map((r) => r.dataset.key));
  check('Mouse & Aim: the gamepad row shows once a pad is present; touch rows do not without touch', rowsShown.includes('gamepadSensitivity') && !rowsShown.includes('touchSensitivity'), rowsShown.join(','));
  await press('Escape');
  await press('Escape');

  // ------------------------------------------------------------- Controls ---
  await open('controls');
  check('Controls: no key hint that is not a button', (await deadHints()).length === 0, (await deadHints()).join(','));
  check('Controls opens on the list itself, on Fire', (await active()) === 'fire', await active());
  check('The groups: Combat first, then Movement, Weapons, Interface, Hold or toggle', (await page.evaluate(() => [...document.querySelectorAll('.sh-modal--controls .sh-gentle__group')].map((g) => g.textContent).join('|'))) === 'Combat|Movement|Weapons|Interface|Hold or toggle');
  check('A pad present: its fixed buttons stand before the keys (Reload: X)', (await page.evaluate(() => document.querySelector('.sh-modal--controls [data-row="reload"] .sh-gentle__pad')?.textContent)) === 'X');
  check('Reload is on the first view, unscrolled', await page.evaluate(() => {
    const r = document.querySelector('.sh-modal--controls [data-row="reload"]').getBoundingClientRect();
    const w = document.querySelector('.sh-modal--controls .sh-gentle__win').getBoundingClientRect();
    return r.top >= w.top && r.bottom <= w.bottom && r.bottom < innerHeight;
  }));
  await press('ArrowDown');
  await press('ArrowDown');
  check('Down walks to Reload', (await active()) === 'reload', await active());
  // Reload's second key: Right to "+", Enter, then X (which Switch weapon has).
  await press('ArrowRight');
  await press('Enter');
  check('Enter waits for a key: "Press a key…" on the row', await page.evaluate(() => !!document.querySelector('.sh-gentle__key--listen')));
  await press('KeyX');
  await sleep(150);
  const reload = await page.evaluate(() => window.__unkneel.ctx.settings.get('bindings').reload);
  check('The key is bound to the second slot', JSON.stringify(reload) === '["KeyR","KeyX"]', JSON.stringify(reload));
  check('Focus stays on the row after a rebind', (await active()) === 'reload', await active());
  check('A key that does two things: the tip says so, the key in brass', /now also triggers Switch weapon/.test(await tip()) && (await page.evaluate(() => !!document.activeElement.querySelector('.sh-gentle__key--warn'))), await tip());
  check('…and a dot on both groups', await page.evaluate(() => ['Combat', 'Weapons'].every((t) => { const g = [...document.querySelectorAll('.sh-modal--controls .sh-gentle__group')].find((x) => x.textContent === t); return g && !g.querySelector('i').hidden; })));
  // Pad A on a key then B cancels; focus back on the row.
  await page.evaluate(() => document.activeElement.blur());
  await page.evaluate(() => document.querySelector('[data-row="reload"]').focus());
  await padA();
  check('PAD: A on a key waits for one', await page.evaluate(() => !!document.querySelector('.sh-gentle__key--listen')));
  await pad('Escape');
  check('PAD: B cancels the wait, focus on the row', !(await page.evaluate(() => !!document.querySelector('.sh-gentle__key--listen'))) && (await active()) === 'reload', await active());
  await padA();
  await pad('ArrowDown');
  check('PAD: the d-pad never binds a key; it cancels and moves on', (await active()) === 'melee' && JSON.stringify(await page.evaluate(() => window.__unkneel.ctx.settings.get('bindings').reload)) === '["KeyR","KeyX"]', await active());
  // Backspace clears the selected key.
  await press('ArrowUp');
  await press('ArrowRight');
  await press('Backspace');
  check('Backspace on a selected key clears it', JSON.stringify(await page.evaluate(() => window.__unkneel.ctx.settings.get('bindings').reload)) === '["KeyR"]');
  // Hold or toggle, in the same list.
  await page.evaluate(() => document.querySelector('.sh-modal--controls [data-key="adsToggle"]').focus());
  await press('ArrowRight');
  check('Hold or toggle: Right picks Toggle', (await setting('adsToggle')) === true);
  await press('ArrowLeft');
  // Reset asks in the page.
  for (let i = 0; i < 6; i += 1) await press('ArrowDown');
  check('Down reaches Reset keys to defaults', (await active()) === 'reset', await active());
  await press('Enter');
  check('Reset asks first, in the page', /Reset all keys\?/.test(await page.evaluate(() => document.activeElement.textContent)));
  await pad('Escape');
  check('PAD: B closes the question', !/Reset all keys\?/.test(await page.evaluate(() => document.activeElement.textContent)) && (await panel()) === 'controls');
  await press('Escape');
  check('Esc closes Controls (one level)', (await panel()) === null, String(await panel()));

  // -------------------------------------------------------------- pointer ---
  await page.mouse.move(1200, 700);
  await open('settings');
  await page.locator('.sh-gentle__item[data-id="graphics"]').click();
  await sleep(250);
  check('MOUSE: a click opens Graphics', (await active()) === 'quality', await active());
  // Low, not Ultra: Ultra rebuilds the menu's materials at once (about 8 s on the HD 4000, materials/library.js ensure).
  await page.locator('[data-key="quality"] .sh-gentle__opt', { hasText: 'Low' }).click();
  check('MOUSE: a click on an option word picks it', (await setting('quality')) === 'low', await setting('quality'));
  await page.locator('[data-key="quality"] .sh-gentle__reset').click();
  check('MOUSE: the reset mark puts it back', (await setting('quality')) === 'auto', await setting('quality'));
  const track = await page.locator('[data-key="fov"] .sh-gentle__sl').boundingBox();
  await page.mouse.move(track.x + 2, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2, { steps: 4 });
  await page.mouse.move(track.x + track.width + 30, track.y + track.height / 2, { steps: 4 });
  await page.mouse.up();
  check('MOUSE: dragging the slider sets the value, to its end', (await setting('fov')) === 110, String(await setting('fov')));
  await press('Escape');
  await page.locator('.sh-gentle__item[data-id="crosshair"]').click();
  await sleep(250);
  await page.locator('[data-key="crosshairStyle"] .sh-gentle__tile[data-style="plus"]').click();
  check('MOUSE: a style tile picks its style', (await setting('crosshairStyle')) === 'plus');
  await page.locator('[data-key="crosshairStyle"] .sh-gentle__tile[data-style="x"]').click();
  check('MOUSE: every style is one click (no "+4")', (await setting('crosshairStyle')) === 'x');
  await page.locator('[data-key="crosshairColor"] i[data-color="cyan"]').click();
  check('MOUSE: a swatch picks its colour (on a row that was not selected)', (await setting('crosshairColor')) === 'cyan', await setting('crosshairColor'));
  // The keyboard reaches the custom colour: Right from the last preset stands on it; the pad stops before it.
  await page.locator('[data-key="crosshairColor"] i[data-color="red"]').click();
  await press('ArrowRight');
  check('Right from the last preset stands on the custom colour (Enter opens the picker)', await page.evaluate(() => document.querySelector('[data-key="crosshairColor"] .is-custom').classList.contains('is-cur')));
  await press('ArrowLeft');
  check('Left from it returns to the last preset', (await setting('crosshairColor')) === 'red');
  await press('Escape');
  await page.locator('.sh-gentle__item[data-id="mouse"]').click();
  await sleep(250);
  await page.locator('[data-key="sensitivity"] .sh-gentle__val').click();
  await sleep(150);
  await page.keyboard.type('0.85');
  await page.keyboard.press('Enter');
  await sleep(150);
  check('MOUSE: a click on the number, typed 0.85 + Enter, sets it', (await setting('sensitivity')) === 0.85, String(await setting('sensitivity')));
  await press('Escape');
  await page.locator('.sh-gentle__item[data-id="controls"]').click();
  await sleep(300);
  await page.locator('.sh-modal--settings [data-row="reload"] .sh-gentle__key').first().click();
  check('MOUSE: Settings > Controls, one click on Reload\'s key waits for a key', await page.evaluate(() => !!document.querySelector('.sh-modal--settings [data-row="reload"] .sh-gentle__key--listen')));
  await press('KeyT');
  check('MOUSE: …and the next key binds it', JSON.stringify(await page.evaluate(() => window.__unkneel.ctx.settings.get('bindings').reload)) === '["KeyT"]');
  await press('Escape');
  await press('Escape');
  await open('controls');
  await page.locator('.sh-modal--controls [data-row="swap"] .sh-gentle__key').first().click();
  check('MOUSE: one click on a key of a row lower in the list waits for a key', await page.evaluate(() => !!document.querySelector('[data-row="swap"] .sh-gentle__key--listen')));
  await press('KeyB');
  check('MOUSE: …and the next key binds it', JSON.stringify(await page.evaluate(() => window.__unkneel.ctx.settings.get('bindings').swap)) === '["KeyB"]');
  await press('Escape');

  // --------------------------------------------------------------- touch ---
  const touchFoot = await page.evaluate(() => {
    document.documentElement.dataset.input = 'touch';
    window.__unkneel.exec('shell.panel', 'settings');
    const foot = document.querySelector('.sh-modal--settings .sh-gentle__foot');
    const b = foot.querySelector('b');
    const out = foot.getBoundingClientRect().height > 0 && getComputedStyle(b).display === 'none';
    delete document.documentElement.dataset.input;
    return out;
  });
  check('Touch: Back stays a button you can tap, without the Esc key cap', touchFoot);
  await sleep(300);
  await page.evaluate(() => document.querySelector('.sh-modal--settings .sh-gentle__foot').click());
  await sleep(300);
  check('Tapping Back closes the page', (await panel()) === null, String(await panel()));

  // A finger: taps on a touch screen.
  {
    const ctxTouch = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: false });
    const tp = await ctxTouch.newPage();
    tp.on('pageerror', (e) => errors.push(e.message));
    await tp.goto(`${base}/?mute=1&touch=1`, { waitUntil: 'load', timeout: waitMs(120000) });
    await tp.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(120000) });
    await sleep(1200);
    await tp.evaluate(() => window.__unkneel.exec('shell.panel', 'settings'));
    await sleep(400);
    const tap = async (sel, text) => {
      const loc = text ? tp.locator(sel, { hasText: text }) : tp.locator(sel);
      const b = await loc.first().boundingBox();
      await tp.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await sleep(250);
    };
    await tap('.sh-gentle__item[data-id="graphics"]');
    await tap('[data-key="quality"] .sh-gentle__opt', 'Low');
    check('TOUCH: a tap opens a category and a tap picks an option', (await tp.evaluate(() => window.__unkneel.ctx.settings.get('quality'))) === 'low');
    await tap('.sh-modal--settings .sh-gentle__foot');
    await tap('.sh-modal--settings .sh-gentle__foot');
    check('TOUCH: Back taps out level by level', (await tp.evaluate(() => window.__unkneel.ctx.shell.getPanel())) === null);
    await ctxTouch.close();
  }

  // ------------------------------------------------------------- a match ---
  await page.goto(`${base}/?mute=1&offline=1&map=drydock&dummies=2&quality=low`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => ['live', 'preround'].includes(window.__unkneel?.ctx?.app?.getState?.()), null, { timeout: waitMs(120000) });
  await sleep(1500);
  await open('pause');
  await page.evaluate(() => [...document.querySelectorAll('.sh-pause__item')].find((b) => /settings/i.test(b.textContent)).focus());
  await padA();
  await sleep(300);
  check('In a match: Settings opens from the Pause, over the match', (await panel()) === 'settings' && (await page.evaluate(() => document.querySelector('.sh-modal--settings').dataset.ground)) === 'match');
  check('…saying the match is in progress', /Match in progress \/ Settings/i.test(await head()), await head());
  check('…with neither the shell scrim nor the engine blur', await page.evaluate(() => !document.querySelector('.sh-scrim').classList.contains('is-active')));
  await pad('Escape');
  check('PAD: B returns to the Pause', (await panel()) === 'pause', String(await panel()));

  check('No page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(results.join('\n'));
  if (shotErrors.length) console.log(`INFO ${shotErrors.length} screenshot(s) failed: ${shotErrors.slice(0, 3).join(' | ')}`);
  await browser.close();
  await booted?.close?.();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
