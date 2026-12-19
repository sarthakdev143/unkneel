// Touch Training layout recheck (REL-TOUCH-LAYOUT): an emulated 844x390 landscape phone enters
// Training, drives the virtual stick, fires with the touch fire button, and the practice tally
// (.hud-practice) must not intersect the weapon selector (.hud-weapon). By CSS construction it
// cannot today (hudTouch.css landscape: tally left edge at 50% + 10 hud-px, bottom-anchored; the
// touch weapon stack's right edge is 28 hud-px left of that line), so this leg is the regression
// guard for the geometry that failed before those rules landed. Bounding boxes are measured in the
// page; a screenshot is evidence, never the verdict.
//
// Emulation honesty: hasTouch + isMobile at 844x390 CSS px (deviceScaleFactor 1, the pattern
// tools/ux-audit.mjs uses). Chrome reports a coarse pointer and touch events are real CDP touch
// events, but this is not a physical phone: no real finger size, bezel, browser chrome, gesture
// navigation or thermal throttling. It proves CSS/DOM geometry and the touch input path, not
// on-device feel.
//
//   npx vite build && node tools/touch-training-check.mjs [--port 3203] [--shots <dir>] [--slow 3]
//
// --slow N (software WebGL only scales the condition waits; ci.yml pins 3). Exits 1 on any failed
// check, with the measured rects named in the failure detail.
import { flag as flagValue } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const arg = (name, fallback) => flagValue(argv, name, fallback);
const PORT = Number(arg('port', 3203));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, arg('dist', 'dist'));
const SHOTS = arg('shots', '');
const VIEW = { width: 844, height: 390 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Same scaling as training-check.mjs: on a software-GL runner a frame costs seconds, so the
// condition waits scale (--slow 3 there); the waits here are polls on page state, never sleeps.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const SLOW = Number(arg('slow', SOFTWARE ? 3 : 1)) || 1;
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const server = await bootToolServer({ port: PORT, distDir: DIST });
const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: true,
  args: ['--headless=new', ...glArgs(), '--mute-audio', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
});
const context = await browser.newContext({ viewport: VIEW, hasTouch: true, isMobile: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const cdp = await context.newCDPSession(page);

await page.addInitScript(() => {
  try {
    if (!localStorage.getItem('unkneel.settings.v1')) localStorage.setItem('unkneel.settings.v1', JSON.stringify({ quality: 'low', muted: true, _v: 6 }));
  } catch {
    /* no storage */
  }
});

const shotErrors = [];
const shot = async (name) => {
  if (!SHOTS) return;
  const err = await page.screenshot({ path: resolve(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 70, timeout: SHOT_MS })
    .then(() => '', (e) => String((e && e.message) || e).slice(0, 120));
  if (!err) return;
  shotErrors.push(`${name}: ${err}`);
  console.log(`INFO screenshot ${name} failed: ${err}`);
};

async function until(fn, timeout = waitMs(120000), what = 'condition') {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await page.evaluate(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

/** One real touch point through CDP (Chrome turns it into the pointer events touchControls.js reads). */
const touch = (type, x, y, id = 1) =>
  cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y, id }],
  });

/** The rects the REL-TOUCH-LAYOUT verdict is about, measured in the page. */
const rects = () =>
  page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10,
        w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10,
        right: Math.round(b.right * 10) / 10, bottom: Math.round(b.bottom * 10) / 10,
        hidden: el.classList.contains('is-hidden') || cs.display === 'none' || cs.visibility === 'hidden',
      };
    };
    return { tally: rect('.hud-practice'), weapon: rect('.hud-weapon') };
  });

try {
  await page.goto(`http://127.0.0.1:${PORT}/`, { timeout: waitMs(120000) });
  await until(() => !!document.querySelector('[data-id="training"]'), waitMs(180000), 'Home interactive');
  await page.locator('[data-id="training"]').tap({ timeout: waitMs(30000) });
  await until(
    () => window.__unkneel?.ctx?.app?.getState?.() === 'live' && !!document.querySelector('.hud-root.is-touch'),
    waitMs(120000),
    'Training live with the touch HUD shown',
  );
  check('Training enters live under touch emulation (844x390 landscape)', true);

  // Drive the virtual stick: touch down in the left move zone, push up (forward), hold until the
  // local player has actually moved, then release. The wait is on the player's position.
  const before = await page.evaluate(() => {
    const v = window.__unkneel.ctx.game.getLocalView();
    window.__tp0 = { x: v.x, z: v.z };
    return { x: v.x, z: v.z };
  });
  await touch('touchStart', 110, 280);
  await touch('touchMove', 110, 210);
  const moved = await until(() => {
    const v = window.__unkneel?.ctx?.game?.getLocalView?.();
    return v && window.__tp0 && Math.hypot(v.x - window.__tp0.x, v.z - window.__tp0.z) > 0.5 ? { x: v.x, z: v.z } : null;
  }, waitMs(30000), 'the stick move').catch(() => null);
  await touch('touchEnd', 110, 210);
  check('virtual stick move moves the player', !!moved, moved ? `from ${JSON.stringify(before)} to ${JSON.stringify(moved)}` : `still at ${JSON.stringify(before)}`);

  // Fire with the touch fire button, held until the tally's shots count rises.
  const fireBox = await page.locator('.hud-touch__button--fire').boundingBox({ timeout: waitMs(30000) });
  const fx = fireBox.x + fireBox.width / 2;
  const fy = fireBox.y + fireBox.height / 2;
  await touch('touchStart', fx, fy, 2);
  const shots = await until(
    () => Number(document.querySelector('.hud-practice__shots')?.textContent || 0) || null,
    waitMs(30000),
    'the tally shots after the touch fire button',
  ).catch(() => 0);
  await touch('touchEnd', fx, fy, 2);
  check('touch fire button fires (tally shots > 0)', shots > 0, `shots=${shots}`);

  // The layout verdict: tally visible, and its rect clear of the weapon selector's rect.
  const r = await rects();
  await shot('touch-training-landscape');
  const overlapX = r.tally && r.weapon ? Math.min(r.tally.right, r.weapon.right) - Math.max(r.tally.x, r.weapon.x) : 0;
  const overlapY = r.tally && r.weapon ? Math.min(r.tally.bottom, r.weapon.bottom) - Math.max(r.tally.y, r.weapon.y) : 0;
  const intersects = overlapX > 0.5 && overlapY > 0.5;
  check('practice tally is shown in Training', !!r.tally && !r.tally.hidden && r.tally.w > 0 && r.tally.h > 0, JSON.stringify(r.tally));
  check(
    'tally rect does not intersect the weapon selector rect at 844x390 landscape',
    !!r.tally && !!r.weapon && !r.weapon.hidden && r.weapon.w > 0 && r.weapon.h > 0 && !intersects,
    `tally=${JSON.stringify(r.tally)} weapon=${JSON.stringify(r.weapon)} overlapX=${Math.round(overlapX * 10) / 10} overlapY=${Math.round(overlapY * 10) / 10}`,
  );

  // Pause from the touch button, as a finger would.
  const pauseBox = await page.locator('.hud-touch__button--pause').first().boundingBox({ timeout: waitMs(30000) }); // .first(): the rotate cover reuses the class (review LOW-1)
  await page.touchscreen.tap(pauseBox.x + pauseBox.width / 2, pauseBox.y + pauseBox.height / 2);
  const paused = await until(
    () => !!document.querySelector('.sh-pause__item--leave') && document.querySelector('.sh-pause__item--leave').offsetParent !== null,
    waitMs(30000),
    'the pause panel from the touch pause button',
  ).catch(() => null);
  check('touch pause button opens the pause', !!paused, paused ? '' : 'no pause panel after the tap');
  await shot('touch-training-pause');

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
