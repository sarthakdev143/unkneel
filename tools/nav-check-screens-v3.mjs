// Real-browser check of the v3 Post-match and Profile (CONTRACT 9.12; the Loadout's is tools/loadout-v4-check.mjs): the keyboard and a
// gamepad reach every control, Enter / A selects, Esc / B goes back, no text field traps the d-pad,
// the first focus is sensible and Tab follows the screen. Keys are pressed for real, and a pad is
// played the way client/src/core/input.js plays it: the d-pad and B as a synthetic keydown dispatched
// on the focused element (dispatchMenuKey), A as a click() on the focused button.
//   node tools/nav-check-screens-v3.mjs --boot=3163 [--viewer=http://127.0.0.1:3194] [--shots <dir>] [--chrome=<chrome>]
//   node tools/nav-check-screens-v3.mjs --url=http://localhost:3163 [--viewer=http://127.0.0.1:3194] [--shots <dir>]
// The old positional form (<base> <viewer> [--chrome <path>]) keeps working; a base of "-"
// checks the post-match alone. --boot boots the game build (never port 3000); the viewer is
// a Vite dev server (npm run dev:client) for the post-match fixtures (a public room on a live
// clock, a private room's host and member, a guest's sign-in door; Profile's SIGN OUT and
// SIGN IN). Without --viewer (or the positional viewer) the tool starts its own Vite dev server on
// 3194 (its own dependency cache, proxying the game to this run's server) and stops it again, so one
// command runs the whole check (CI row viable); --viewer points it at one already running instead.
// Narrow windows (844 x 390, 390 x 844) check the focus stays in view. Exits 1 on
// any failure (a match in which nobody dies in 150 s prints SKIP for the death card).
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the page waits and actionability
// budgets; software defaults to 3; a GPU is unchanged. No screenshots unless --shots <dir> (evidence
// stills only; the verdict is unchanged); the pacing sleeps are raw (see sleep).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath } from './lib/chrome.mjs';
import { parseFlags, flag } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { makeShot } from './lib/shot.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
/** The Vite dev server the post-match fixtures need (the viewer is a dev-only page, not in the build). */
const VIEWER_PORT = 3194;

/** A software WebGL runner: the page answers state reads seconds late, so the waits scale. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
/** --slow N, or 3 on software when no row passes one (GPU keeps 1; waitMs is a no-op there). */
const SLOW = Math.max(1, Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1')) || 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);

/**
 * The tool's own Vite dev server for the viewer (loadout-v4-check's way), on its own port and its own
 * dependency cache, proxying the game's socket to the server this run uses (never 3000).
 * @param {string} url the viewer's address @param {string} gameBase the game server this run uses
 */
function startViewer(url, gameBase) {
  const port = new URL(url).port;
  const vite = resolve(ROOT, 'node_modules/vite/bin/vite.js');
  // Never proxy to 3000 (the live game; bootServer refuses it too). A viewer-only run ('-') proxies
  // /api to a dead port (9) instead, so the Profile fixture's fetch resolves HTTP 502 (not the live
  // server's answer) and its panel draws the empty board.
  const gamePort = gameBase === '-' ? '9' : new URL(gameBase).port || '9';
  const child = spawn(process.execPath, [vite, '--port', port, '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
    env: { ...process.env, VITE_PORT: port, PORT: gamePort },
  });
  // A failed spawn (ENOENT vite) emits 'error' and leaves exitCode null; flag it for waitForViewer.
  child.on('error', (e) => { child.spawnError = e; });
  return child;
}

/**
 * Waits for the viewer to answer (its first compile takes a while on a runner). Fails fast when
 * the child has exited, was killed by a signal, or failed to spawn (Vite's --strictPort refuses a
 * port someone else holds): waiting out the scaled timeout would only delay the same failure.
 * @param {string} url @param {import('node:child_process').ChildProcess | null} server @param {number} [timeoutMs]
 */
async function waitForViewer(url, server = null, timeoutMs = waitMs(180000)) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`${url}/dev/viewer.html`);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    if (server && (server.exitCode !== null || server.signalCode !== null || server.spawnError)) {
      throw new Error(`viewer exited (port ${VIEWER_PORT} already in use?)${server.spawnError ? `: ${server.spawnError.message}` : ''}`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/**
 * The tool's argv (Tier 5.6: the shared dialect; positionals and the space-form --chrome/--slow
 * survive as compat). `base` null means --boot supplies it; base "-" is viewer-only mode.
 * Port 3000 is refused for base and boot alike: that is the live game.
 * @param {string[]} argv
 * @returns {{base: string | null, viewer: string | null, chrome: string | null, boot: number | null}}
 */
export function resolveArgs(argv) {
  const flags = parseFlags(argv);
  // Only these are read in space form (--chrome, --shots via flag(), --slow via SLOW); --url/--viewer/--boot are = only.
  const VALUE_FLAGS = ['chrome', 'slow', 'shots'];
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && !a.includes('=') && VALUE_FLAGS.includes(a.slice(2))) {
      if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) i++;
      continue;
    }
    if (!a.startsWith('--')) pos.push(a);
  }
  const base = (typeof flags.url === 'string' && flags.url) || pos[0] || null;
  const boot = flags.boot === undefined ? null : flags.boot === true ? 0 : Number(flags.boot);
  if ((base && /:0*3000\b/.test(base)) || boot === 3000) throw new Error('never port 3000: that is the live game');
  return {
    base,
    viewer: (typeof flags.viewer === 'string' && flags.viewer) || pos[1] || null,
    chrome: (typeof flags.chrome === 'string' && flags.chrome) || flag(argv, 'chrome', null) || null,
    boot,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { base: wantedBase, viewer: wantedViewer, chrome, boot } = resolveArgs(process.argv.slice(2));
  const SHOTS = flag(process.argv, 'shots', '');
  const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const shotErrors = [];
  // The tool's own viewer runs on VIEWER_PORT: a game booted there would fight it for the port.
  if (boot === VIEWER_PORT) throw new Error(`never port ${VIEWER_PORT}: the tool's own viewer runs there`);
  const booted = boot !== null && wantedBase !== '-' ? await bootToolServer({ port: boot }) : null;
  const base = (wantedBase || (booted ? `http://127.0.0.1:${booted.port}` : 'http://localhost:3163')).replace(/\/$/, '');
  let viewer = (wantedViewer || '').replace(/\/$/, '');
  // launchOnly: the tool builds all six pages as implicit contexts (browser.newPage({viewport})), each
  // with its own timeout and pageerror array, so bootPage emits the identical launch only.
  const { browser } = await bootPage({ executablePath: chrome || chromePath(), headless: true, headlessArg: 'auto', launchOnly: true });
  const results = [];
  const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  // Pacing dwell and deliberate holds (after a press, before a read): wall-clock, unscaled. The waits on the
  // page's drawn state are goto/waitForFunction, whose timeouts scale on software GL.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function driver(page) {
    return {
      /** The focused control, named as a player would. */
      active: () =>
        page.evaluate(() => {
          const a = document.activeElement;
          if (!a || a === document.body) return 'none';
          const label = a.querySelector?.('.sh-vi__label, .sh-fill__label, .sh-tile__label');
          if (a.classList.contains('sh-kit')) return `kit:${a.dataset.kit}`;
          if (a.classList.contains('sh-post__xp')) return 'XP';
          return a.dataset.id || a.dataset.kind || a.getAttribute('aria-label') || (label ? label.textContent : '') || a.textContent.trim() || a.className;
        }),
      press: async (k) => {
        await page.keyboard.press(k);
        await sleep(120);
      },
      /** A pad's d-pad or B, as core/input.js sends it: a bubbling keydown on the focused element. */
      pad: async (key) => {
        await page.evaluate((k) => (document.activeElement || window).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })), key);
        await sleep(120);
      },
      /** Pad A: core/input.js clicks the focused element when it is a button. */
      padA: async () => {
        await page.evaluate(() => document.activeElement?.matches?.('button') && document.activeElement.click());
        await sleep(180);
      },
      /** Is the element on screen (laid out and not hidden)? */
      shown: (selector) =>
        page.evaluate((s) => {
          const el = document.querySelector(s);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        }, selector),
    };
  }

  // The viewer is a dev-only page (client/dev/viewer.html, not in the build): without --viewer (or the
  // positional viewer) this run starts its own Vite dev server on its own port (loadout-v4-check's way)
  // and stops it in the finally below.
  let viewerServer = null;
  try {
    if (!viewer) {
      viewer = `http://127.0.0.1:${VIEWER_PORT}`;
      viewerServer = startViewer(viewer, base);
      if (!(await waitForViewer(viewer, viewerServer))) throw new Error(`the viewer at ${viewer} never came up`);
    }

    // ------------------------------------------------------------- post-match ---
    {
      const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
      page.setDefaultTimeout(waitMs(30000));
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const d = driver(page);
      // Evidence only: failed stills go to shotErrors, never the page-error checks or the verdict.
      const shot = makeShot({ page, shotsDir: SHOTS, timeoutMs: SHOT_MS, errors: shotErrors });
      await page.goto(`${viewer}/dev/viewer.html?asset=ui:postmatch:live`, { waitUntil: 'load', timeout: waitMs(120000) });
      await page.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: waitMs(120000) });
      const phase = () => page.evaluate(() => document.querySelector('.sh-post')?.dataset.phase);
      // v4, the Clean Debrief: everything at once, PLAY AGAIN focused from the first frame, the XP filling.
      check('Debrief: the buttons are up at once, PLAY AGAIN has the focus', (await d.shown('.sh-post__menu .sh-post__again')) && (await d.active()) === 'Play again', `${await phase()} / ${await d.active()}`);
      await sleep(900);
      check('Debrief: the XP fills', (await phase()) === 'xp', await phase());
      await d.press('KeyX');
      // The press lands in a frame; the phase flips on the NEXT painted frame (paintXp). On a
      // starved runner one frame can span the old fixed 300 ms dwell (run 51755668712: still
      // 'xp' at the read) — wait for the painted state itself (scaled), then judge.
      await page.waitForFunction(() => document.querySelector('.sh-post')?.dataset.phase === 'rest', null, { timeout: waitMs(20000), polling: 100 }).catch(() => {});
      check('Debrief: a fresh key skips the XP to the end', (await phase()) === 'rest', await phase());
      // The Match report (CONTRACT 9.12, 2026-11-23) stands on the right: past its 0.6 s guard the same key
      // ends SUMMARY's entrance, which simply stands; B closes nothing (the report never goes).
      const tab = () => page.evaluate(() => document.querySelector('.sh-rp__tab[aria-selected="true"]')?.dataset.tab || 'none');
      const playing = () => page.evaluate(() => !!document.querySelector('.sh-rp.is-playing'));
      check('Debrief: the same key ends the report\'s entrance; SUMMARY stands complete', (await d.shown('.sh-rp__summary')) && !(await playing()) && (await tab()) === 'summary', `${await tab()} / playing ${await playing()}`);
      await shot('navscreens-debrief');
      await d.pad('Escape');
      check('PAD: B closes nothing: the report stays on SUMMARY, the focus on PLAY AGAIN', (await d.shown('.sh-post__report')) && (await tab()) === 'summary' && (await d.active()) === 'Play again', `${await tab()} / ${await d.active()}`);
      // The report's tabs: the d-pad's Left / Right and the bumpers (PageUp / PageDown), anywhere on the screen.
      await d.pad('ArrowRight');
      check('PAD: Right steps the report to MEDALS, the focus stays put', (await tab()) === 'medals' && (await d.shown('.sh-rp__medals')) && (await d.active()) === 'Play again', `${await tab()} / ${await d.active()}`);
      await d.pad('PageDown');
      check('PAD: RB steps it to WEAPONS', (await tab()) === 'weapons' && (await d.shown('.sh-rp__weapons')), await tab());
      await d.pad('PageDown');
      check('PAD: RB again steps it to SCOREBOARD', (await tab()) === 'board' && (await d.shown('.sh-rp__board')), await tab());
      await d.pad('PageDown');
      check('PAD: RB once more goes round to SUMMARY', (await tab()) === 'summary', await tab());
      const walk = [];
      for (let i = 0; i < 3; i++) {
        await d.pad('ArrowDown');
        walk.push(await d.active());
      }
      check('PAD: the d-pad walks the menu (nothing counts down, no Cancel), and stops at the end', walk.join(',') === 'Scoreboard,Main menu,Main menu', walk.join(','));
      await d.press('ArrowUp');
      check('Post-match: Up walks back', (await d.active()) === 'Scoreboard', await d.active());
      await d.press('Enter');
      check('Post-match: Enter on SCOREBOARD shows the report\'s SCOREBOARD tab', (await tab()) === 'board' && (await d.shown('.sh-rp__board')), await tab());
      await d.press('ArrowUp');
      check('Post-match: the tab stays while the focus walks', (await tab()) === 'board' && (await d.active()) === 'Play again', `${await tab()} / ${await d.active()}`);
      await d.pad('Escape');
      check('PAD: B leaves the report on its tab', (await tab()) === 'board' && (await d.shown('.sh-rp__board')) && (await d.active()) === 'Play again', `${await tab()} / ${await d.active()}`);
      await d.press('ArrowUp');
      await d.press('ArrowUp');
      await d.press('ArrowUp');
      check('Post-match: Up from PLAY AGAIN reaches the XP bar', (await d.active()) === 'XP', await d.active());
      await d.padA();
      check('PAD: A on the XP bar opens the breakdown on the right', await d.shown('.sh-post__breakdown'), '');
      await d.pad('ArrowRight');
      await d.pad('PageDown');
      check('PAD: under the open breakdown the d-pad and bumpers leave the report\'s tab alone', (await tab()) === 'board', await tab());
      await d.press('Escape');
      check('Post-match: Esc closes the breakdown onto the bar', !(await d.shown('.sh-post__breakdown')) && (await d.active()) === 'XP', await d.active());
      const tabs = [];
      for (let i = 0; i < 4; i++) {
        await d.press('Tab');
        tabs.push(await d.active());
      }
      check('Post-match: Tab follows the screen and wraps', tabs.join(',') === 'Play again,Scoreboard,Main menu,XP', tabs.join(','));
      await d.press('ArrowDown');
      await d.pad('Escape');
      const sent = await page.evaluate(() => (window.__shellSent || []).map(([n, p]) => `${n}:${JSON.stringify(p)}`));
      check('PAD: B with no door open sends nothing (nothing to cancel)', sent.length === 0, sent.join(' | '));
      await d.padA();
      const sent2 = await page.evaluate(() => (window.__shellSent || []).map(([n]) => n));
      check('PAD: A on PLAY AGAIN sends it', sent2.some((n) => n === 'ui:playagain'), sent2.join(','));
      check('Post-match: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
      await page.close();
    }

    // ------------------------------------- private rooms, the guest door, profile sign in / out ---
    /** A settled viewer fixture with the focus on `focus`. */
    async function fixture(asset, focus) {
      const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
      page.setDefaultTimeout(waitMs(30000));
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${viewer}/dev/viewer.html?asset=${asset}${focus ? `&focus=${focus}` : ''}`, { waitUntil: 'load', timeout: waitMs(120000) });
      await page.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: waitMs(120000) });
      await sleep(1200);
      return { page, d: driver(page), errors, sent: () => page.evaluate(() => (window.__shellSent || []).map(([n, p]) => `${n}:${JSON.stringify(p)}`)) };
    }
    {
      // A private room, host and member alike: BACK TO ROOM (no READY, no start on the summary).
      for (const [asset, who] of [['ui:postmatch', 'host'], ['ui:postmatch:private', 'member']]) {
        const f = await fixture(asset, '.sh-post__again');
        check(`Private ${who}: BACK TO ROOM has the focus`, (await f.d.active()) === 'Back to room', await f.d.active());
        await f.d.padA();
        const sent = await f.sent();
        check(`PAD: A on the ${who}'s BACK TO ROOM sends it (never READY or a start)`, sent.length === 1 && sent[0].startsWith('ui:backtoroom'), sent.join(' | '));
        check(`Private ${who}: no page errors`, f.errors.length === 0, f.errors.slice(0, 2).join(' | '));
        await f.page.close();
      }
      // A guest (v4): one line to sign in, under the XP: Up from the main button reaches it.
      const guest = await fixture('ui:postmatch:guest', '.sh-post__again');
      await guest.d.pad('ArrowUp');
      // The viewer mocks Google's button as a real button beside the line (the real one is a frame the walk never stops on).
      if ((await guest.d.active()) === 'Sign in with Google') await guest.d.pad('ArrowUp');
      check('Guest: the d-pad reaches "Sign in to keep your progress" (Up from the main button)', (await guest.d.active()) === 'Sign in to keep your progress', await guest.d.active());
      await guest.d.padA();
      await sleep(400);
      check('PAD: A on it opens the sign-in page', await guest.page.evaluate(() => !!document.querySelector('.sh-modal--signin')), '');
      await guest.d.pad('Escape');
      await sleep(300);
      check('PAD: B closes the sign-in page back to the post-match', await guest.page.evaluate(() => !document.querySelector('.sh-modal--signin') || document.querySelector('.sh-modal--signin').classList.contains('is-leaving')), '');
      await guest.page.close();
      // Profile: SIGN OUT for an account, SIGN IN for a guest.
      const account = await fixture('ui:profile');
      for (let i = 0; i < 4; i++) await account.d.pad('ArrowDown');
      check('Profile (account): the d-pad reaches SIGN OUT (after CHANGE CALLSIGN)', (await account.d.active()) === 'Sign out', await account.d.active());
      await account.d.padA();
      await sleep(300);
      check('PAD: A on SIGN OUT signs out', await account.page.evaluate(() => [...document.querySelectorAll('.sh-toast')].some((t) => /sign out/i.test(t.textContent))), '');
      await account.page.close();
      const g = await fixture('ui:profile:guest');
      for (let i = 0; i < 4; i++) await g.d.pad('ArrowDown');
      check('Profile (guest): the d-pad reaches SIGN IN (after CHANGE CALLSIGN)', (await g.d.active()) === 'Sign in', await g.d.active());
      await g.d.padA();
      await sleep(400);
      check('PAD: A on SIGN IN opens the sign-in page', await g.page.evaluate(() => !!document.querySelector('.sh-modal--signin')), '');
      await g.page.close();
    }

    // ------------------------------------------------------ loadout and profile ---
    // (a build URL of "-" checks the post-match alone)
    if (base !== '-') {
      const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
      page.setDefaultTimeout(waitMs(30000));
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const d = driver(page);
      const shot = makeShot({ page, shotsDir: SHOTS, timeoutMs: SHOT_MS, errors: shotErrors });
      const panel = () => page.evaluate(() => window.__unkneel?.ctx?.shell?.getPanel?.());
      const open = async (name) => {
        await page.evaluate((n) => window.__unkneel.exec('shell.panel', n), name);
        await sleep(500);
      };
      await page.goto(`${base}/?mute=1`, { waitUntil: 'load', timeout: waitMs(120000) });
      await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(120000) });
      await page.waitForFunction(() => window.__unkneel?.ctx?.net?.getStatus?.() === 'open', null, { timeout: waitMs(60000) });
      await sleep(800);

      // The Loadout (the Arsenal Board) has its own check: tools/loadout-v4-check.mjs.

      await open('profile');
      check('Profile: opens on CAREER, Career on show', (await d.active()) === 'Career' && (await d.shown('.sh-prof__page[data-page="career"]')), await d.active());
      await shot('navscreens-profile');
      await d.pad('ArrowDown');
      check('PAD: d-pad Down selects UNLOCKS and shows its page', (await d.active()) === 'Unlocks' && (await d.shown('.sh-prof__page[data-page="unlocks"]')), await d.active());
      await d.padA();
      check('PAD: A goes into the kinds', (await d.active()) === 'camo', await d.active());
      await d.pad('ArrowRight');
      check('PAD: d-pad Right shows the next kind', (await d.active()) === 'card', await d.active());
      await d.pad('ArrowDown');
      check('PAD: d-pad Down goes into the tiles', await page.evaluate(() => document.activeElement?.classList.contains('sh-utile')), await d.active());
      await d.pad('Escape');
      check('PAD: B comes back to UNLOCKS', (await d.active()) === 'Unlocks', await d.active());
      await d.press('ArrowDown');
      await d.press('Enter');
      check('Profile: Enter on INVITE goes onto COPY (no text field)', (await d.active()) === 'Copy' && (await page.evaluate(() => [...document.querySelectorAll('.sh-prof input')].filter((i) => i.offsetParent !== null).length)) === 0, await d.active());
      await d.pad('ArrowDown');
      check('PAD: d-pad Down reaches the share buttons', (await d.active()) === 'WhatsApp', await d.active());
      await d.pad('ArrowLeft');
      check('PAD: d-pad Left at the edge comes back to INVITE', (await d.active()) === 'Invite', await d.active());
      await d.press('Escape');
      check('Profile: Esc on the menu closes the page', (await panel()) === null, String(await panel()));

      check('Build: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
      await page.close();

      // ------------------------------------------------- loadout from the death card ---
      // A real match against bots on the test range, the local player standing still: when the bots kill
      // it, the death card's "[L] Change loadout" opens the loadout over the match.
      {
        const pm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
        pm.setDefaultTimeout(waitMs(30000));
        const merr = [];
        pm.on('pageerror', (e) => merr.push(e.message));
        const md = driver(pm);
        await pm.goto(`${base}/?autoplay=1&map=testrange&bots=7&mute=1&quality=low`, { waitUntil: 'load', timeout: waitMs(120000) });
        await pm.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(180000) }).catch(() => {});
        // Frame-stamped recorder for the board-held check below, armed before death (the
        // spawn-swap capFrames pattern, tools/spawn-swap-check.mjs): every painted frame
        // inside the dead window records {frame, tuple, stillDead, deadLeft} in-page, so
        // no driver round-trip has to land inside the window to observe it.
        await pm.evaluate(() => {
          const R = (window.__navHoldFrames = []);
          window.__navHoldStop = false;
          const tick = () => {
            if (window.__navHoldStop) return;
            try {
              // The hold is asserted EVERY tick from arming, alive included — not only on
              // dead ticks. scoreboard.js flips .hud-board.is-on in its next HUD update
              // (held is just a flag on INPUT_ACTION), so asserting on the first dead tick
              // and reading the tuple in that same tick records the PRE-hold tuple; the
              // settled tuple can then only appear a frame later (app.js re-registers its
              // rAF before runFrame, so this tick reads that frame's post-update DOM — but
              // the emit this tick lands in the NEXT frame's update). At 1.3-3.6 s a frame
              // that next painted frame lands past respawnAt (CI 51449128137: settled tuple
              // at deadLeft=-134 ms), and no retry can fix a one-frame lag. Asserting from
              // arming means the death frame itself already runs with held=true, so its
              // painted frame is settled while stillDead. (CSS adds no lag of its own:
              // .hud-board.is-on's transition omits visibility, and is-board/killcam hide
              // the death card with !important and no visibility transition.)
              window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: true });
              const g = window.__unkneel.ctx.game;
              const info = g.getDeathInfo?.();
              const isOn = document.querySelector('.hud-death')?.classList.contains('is-on') === true;
              if (info || isOn) {
                const now = g.getServerTime();
                if (R.length < 900) {
                  R.push({
                    frame: window.__unkneel.ctx.debug?.frame?.frame ?? null,
                    tuple: ['.hud-board', '.hud-death', '.hud-death__loadout'].map((s) => getComputedStyle(document.querySelector(s)).visibility).join(','),
                    stillDead: isOn && !!info && info.respawnAt > now,
                    deadLeft: info ? info.respawnAt - now : null,
                    at: info ? info.respawnAt : null,
                  });
                }
              }
            } catch {
              // a transient read must not kill the recorder chain
            }
            if (!window.__navHoldStop) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }).catch(() => {});
        // The [L] presser is armed here too, alongside the recorder and BEFORE any death is waited
        // or judged for (DS406: armed only after judgeBoardOnce returned, the presser's first tick
        // landed past respawnAt — the settled tuple had deadLeft=213 ms, and sleep(300) plus an
        // evaluate round-trip queue behind a 1.3-3.6 s software frame). Its tick guard already
        // confines it to the death window (below), so running it through the board judging is
        // safe: alive ticks dispatch nothing, and a panel it opens on a judging death leaves the
        // judged tuple unchanged (.hud-board.is-on sets its own visibility:visible over the
        // behind-root, and the death card stays !important-hidden under is-board) while the
        // loadout board holds the respawn to RESPAWN_HOLD_MAX (shared/constants.js 10 s).
        // The killcam plays over the death (the card steps aside with the rest of the HUD while
        // it runs), so the button is not there to click: [L] is the way in, as the card's own
        // prompt says, and opening the board holds the respawn. The presser runs in-page in the
        // game's own rAF cadence (not an evaluate -> CDP press -> sleep -> read chain from the
        // driver: on software GL each round-trip queues behind a 1.3-3.6 s frame, CI 51449128137).
        // It triggers on the HUD gate's own predicate (hud/index.js: view.active && !view.alive),
        // NOT on getDeathInfo(): the kill event rides one snapshot, and the net queue keeps only
        // the newest 60 (2 s at 30 Hz, net/index.js MAX_QUEUED_FRAMES) — at a 1.3-3.6 s frame
        // cadence the snapshot carrying a later death's kill is routinely evicted before the
        // frame that would drain it, so deathInfo never appears for those deaths (the board
        // death above, early and faster-framed, survived: deadLeft 2577 ms) and a
        // deathInfo-gated presser never fires (CI 51459608794). The snap.self view shows dead
        // either way. It re-presses every tick while dead with no panel up (a dispatch the
        // input mode drops costs one tick, not the death) and records the open in that same
        // tick (panel, ground, focused card): the driver's read after waitForFunction can land
        // after the spawn that closes a board whose holdRespawn lost the race to respawnAt, so
        // the same predicates are also judged in-page at the capture tick (the recorder's
        // pattern above). The keyup keeps KeyL from staying latched in heldCodes. Assertions
        // unchanged in strength: loadout over the match, focus on the primary in use.
        await pm.evaluate(() => {
          window.__navLStop = false;
          window.__navLWant = true;
          window.__navLSeen = null;
          window.__navLDispatches = 0;
          const tick = () => {
            if (window.__navLStop) return;
            try {
              const u = window.__unkneel;
              const g = u.ctx.game;
              const view = g.getLocalView?.();
              if (window.__navLWant && view?.active && !view.alive && !u.ctx.shell.getPanel()) {
                window.__navLDispatches++;
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', bubbles: true, cancelable: true }));
                window.dispatchEvent(new KeyboardEvent('keyup', { key: 'l', code: 'KeyL', bubbles: true, cancelable: true }));
                if (!window.__navLSeen && u.ctx.shell.getPanel() === 'loadout') {
                  window.__navLSeen = {
                    panel: 'loadout',
                    ground: document.querySelector('.sh-loadout')?.dataset.ground || null,
                    focusId: document.activeElement?.dataset?.id || null,
                    at: g.getServerTime?.() ?? null,
                  };
                }
              }
            } catch {
              // a transient read must not kill the presser chain
            }
            if (!window.__navLStop) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }).catch(() => {});
        // A death window can expire before any painted frame lands inside it still dead (CI run
        // 51439040210: the recorder's tail frame already sat 4 s past respawnAt, tuple correct —
        // the kill snapshot drained a software frame late, so no frame existed in the
        // intersection to judge, and the [L] press then landed on a respawned player, where it
        // legitimately does nothing). That is the runner's frame cadence, not the board: a fresh
        // death gets the same assertions (onboarding-check's retry), up to three windows each for
        // the board-held judgement and the [L] press, and [L] is pressed only while the in-page
        // view is dead, never at a player the server has already respawned.
        const diedAt = () =>
          pm.waitForFunction(() => document.querySelector('.hud-death.is-on'), null, { timeout: waitMs(150000) }).then(
            () => true,
            () => false,
          );
        const aliveAt = () =>
          pm.waitForFunction(() => window.__unkneel?.ctx?.game?.getLocalView?.()?.alive === true, null, { timeout: waitMs(150000) }).then(
            () => true,
            () => false,
          );
        /** The next death after this life: alive first (the last window is over), then the card. */
        const nextDeath = async () => (await aliveAt()) && (await diedAt());
        const died = await diedAt();
        if (!died) results.push('SKIP  Death card: no death came in 150 s (the [L] path was not checked)');
        else {
          await sleep(500);
          // Holding the scoreboard while dead: the death card (which shows itself with visibility: visible)
          // steps back with the rest of the HUD; the chat stands over its scrim.
          const board = (down) => pm.evaluate((d) => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: d }), down);
          const judgeBoardOnce = async () => {
            await board(true);
            // Judge the recorder's painted frames (armed above, before death), not live driver
            // samples. The dead window is RESPAWN_DELAY (4 s of server time, shared/constants.js;
            // respawnAt = ev.time + RESPAWN_DELAY*1000; the scoreboard does not hold the respawn,
            // only the loadout board does, CONTRACT 9.12), and on software GL a frame spans
            // 1.3-3.6 s: the waitForFunction wait (CI 50580742053) and the driver-side sample
            // loop (CI 50589003934, d3ea5dee) both failed with the tuple settled but
            // stillDead=false, because each evaluate round-trip queues behind a frame task, so by
            // capture instant the respawn had passed — stillDead judged in-page at capture, so
            // the sample was truthful but late; the settled tuple only exists for the few painted
            // frames after the class flip (scoreboard.js update: held sets .hud-board.is-on and
            // the root's is-board, hudBoard.css steps .hud-fade back), which no poll observes in
            // time. The recorder runs in the game's own rAF cadence (the game re-registers its
            // frame callback before running the frame, app.js onAnimationFrame, so a later-armed
            // recorder reads that frame's post-update DOM) and stamps stillDead from the same
            // tick's server clock (getServerTime = net.serverNow(), clockSync-slewed; respawnAt
            // is server time, so the comparison is sound). Pass iff some recorded painted frame
            // shows the settled tuple while stillDead — the deadLeft budget below stays the
            // window definition, and the flush slack after it only waits for the recorder to
            // deliver frames already judged in-page; it cannot widen the window.
            const start = await pm.evaluate(() => {
              const g = window.__unkneel.ctx.game;
              const info = g.getDeathInfo?.();
              return { from: (window.__navHoldFrames || []).length, deadLeft: info ? info.respawnAt - g.getServerTime() : null };
            }).catch(() => null);
            const from = start?.from ?? 0;
            const deadLeft = start?.deadLeft ?? null;
            const budget = Number.isFinite(deadLeft) && deadLeft > 0 ? Math.min(waitMs(8000), deadLeft) : 1;
            const flushDeadline = Date.now() + budget + waitMs(8000);
            let held = { tuple: '(no sample)', stillDead: false };
            for (;;) {
              const found = await pm.evaluate(() => {
                const R = window.__navHoldFrames || [];
                return R.find((f) => f.tuple === 'visible,hidden,hidden' && f.stillDead === true) || null;
              }).catch(() => null);
              if (found) {
                held = found;
                break;
              }
              if (Date.now() >= flushDeadline) break;
              // A recorded frame past respawn is the last dead frame there will be (after the
              // spawn, death info is gone and the recorder pushes nothing): no hit is coming.
              // Only a frame pushed AFTER this judge started counts: R is never cleared, so an
              // earlier attempt's tail (deadLeft <= 0) would otherwise end a fresh attempt
              // before its first frame lands. The hit search above stays whole-log (a hit frame
              // from any attempt is the same evidence); the tail is scoped by index instead.
              const tailInfo = await pm.evaluate(() => {
                const R = window.__navHoldFrames || [];
                return { idx: R.length - 1, frame: R.at(-1) || null };
              }).catch(() => null);
              const tail = tailInfo?.frame || null;
              if (tail && tailInfo.idx >= from && tail.deadLeft !== null && tail.deadLeft <= 0) {
                // Final find: a hit frame may have been pushed between the poll and the tail read.
                const last = await pm.evaluate(() => {
                  const R = window.__navHoldFrames || [];
                  return R.find((f) => f.tuple === 'visible,hidden,hidden' && f.stillDead === true) || null;
                }).catch(() => null);
                held = last || tail;
                break;
              }
              await sleep(250);
            }
            if (held.tuple === '(no sample)') {
              const tail = await pm.evaluate(() => (window.__navHoldFrames || []).at(-1) || null).catch(() => null);
              if (tail) held = tail;
            }
            return held;
          };
          let held = { tuple: '(no sample)', stillDead: false };
          // Up to five death windows (was three): on a runner whose frame cadence exceeds the
          // 4 s dead window, whole windows can pass with no settled still-dead frame recorded
          // (run 52240224999 history + run 52430615365: tuple visible,visible,hidden,
          // deadLeft −7137 after three attempts). Criteria unchanged — a settled tuple
          // recorded stillDead is still the only pass; more windows, not a wider window.
          for (let attempt = 0; attempt < 5; attempt++) {
            held = await judgeBoardOnce();
            if (held.tuple === 'visible,hidden,hidden' && held.stillDead === true) break;
            console.log(`INFO board-held attempt ${attempt + 1}: tuple=${held.tuple} stillDead=${held.stillDead} deadLeft=${held.deadLeft ?? '?'}`);
            await board(false);
            if (attempt < 4 && !(await nextDeath())) break;
          }
          // Stop the recorder before releasing the hold, so its per-frame re-assert cannot undo it.
          await pm.evaluate(() => (window.__navHoldStop = true)).catch(() => {});
          check('Board held while dead: the board shows, the death card and its button step back', held.tuple === 'visible,hidden,hidden' && held.stillDead === true, `${held.tuple}, stillDead=${held.stillDead}, frame=${held.frame ?? '?'}, deadLeft=${held.deadLeft ?? '?'}`);
          await board(false);
          await sleep(300);
          // The presser above (armed before the first death) has been firing in-page since the
          // judging deaths; this loop only reads its in-page verdict per attempt (DS411).
          let over = ['', ''];
          let seen = null;
          let dispatches = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            await pm
              .waitForFunction(() => window.__unkneel?.ctx?.shell?.getPanel?.() === 'loadout' || !!window.__navLSeen, null, { timeout: waitMs(150000) })
              .then(() => {}, () => {});
            over = await pm.evaluate(() => [window.__unkneel.ctx.shell.getPanel(), document.querySelector('.sh-loadout')?.dataset.ground]).catch(() => over);
            seen = await pm.evaluate(() => window.__navLSeen || null).catch(() => seen);
            dispatches = await pm.evaluate(() => window.__navLDispatches ?? null).catch(() => dispatches);
            console.log(`INFO death-card [L] attempt ${attempt + 1}: __navLDispatches=${dispatches} __navLSeen=${JSON.stringify(seen)} panel=${over[0]} ground=${over[1]}`);
            if ((over[0] === 'loadout' && over[1] === 'match') || (seen?.panel === 'loadout' && seen?.ground === 'match')) break;
            // No match, no more deaths to press on (a wait above can outlast the match).
            const inMatchNow = await pm.evaluate(() => ['live', 'preround'].includes(window.__unkneel?.ctx?.app?.getState?.())).catch(() => false);
            if (!inMatchNow) break;
          }
          await pm.evaluate(() => {
            window.__navLWant = false;
            window.__navLStop = true;
          }).catch(() => {});
          check('Death card: [L] Change loadout opens the loadout over the match', (over[0] === 'loadout' && over[1] === 'match') || (seen?.panel === 'loadout' && seen?.ground === 'match'), `${over.join(' / ')} dispatches=${dispatches ?? '?'}${seen ? ` seen=${seen.panel}/${seen.ground}` : ''}`);
          const primary = await pm.evaluate(() => window.__unkneel.ctx.game.getLoadout()?.primary);
          const activeNow = await md.active();
          check('Death card: the loadout opens on the primary in use', activeNow === primary || seen?.focusId === primary, `${activeNow} / ${primary}${seen ? ` seenFocus=${seen.focusId}` : ''}`);
          await md.pad('Escape');
          check('PAD: B closes the page (back to the match)', (await pm.evaluate(() => window.__unkneel.ctx.shell.getPanel())) === null, '');
        }
        check('Match: no page errors', merr.length === 0, merr.slice(0, 2).join(' | '));
        await pm.close();
      }

      // --------------------------------------------------------- narrow windows ---
      // Below 1000 px wide each screen is one scrolling column: the focused control, and a door the keys
      // open, must come into view.
      const inView = (p, selector) =>
        p.evaluate((s) => {
          const el = s ? document.querySelector(s) : document.activeElement;
          if (!el || el === document.body) return false;
          const r = el.getBoundingClientRect();
          return r.height > 0 && r.top >= -1 && r.top < innerHeight - 8;
        }, selector);
      for (const [w, h] of [
        [844, 390],
        [390, 844],
      ]) {
        const tag = `${w}x${h}`;
        const pm = await browser.newPage({ viewport: { width: w, height: h } });
        pm.setDefaultTimeout(waitMs(30000));
        const pd = driver(pm);
        await pm.goto(`${viewer}/dev/viewer.html?asset=ui:postmatch:live`, { waitUntil: 'load', timeout: waitMs(120000) });
        await pm.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: waitMs(120000) });
        await sleep(2300);
        await pd.press('KeyX');
        await sleep(400);
        for (let i = 0; i < 3; i++) await pd.pad('ArrowDown');
        check(`${tag} post-match: the walk keeps the focused line in view`, ['Main menu', 'Leave room'].includes(await pd.active()) && (await inView(pm)), await pd.active());
        await pd.press('ArrowUp');
        await pd.press('Enter');
        const pmTab = await pm.evaluate(() => document.querySelector('.sh-rp__tab[aria-selected="true"]')?.dataset.tab || 'none');
        check(`${tag} post-match: SCOREBOARD from the menu brings the report's SCOREBOARD tab into view`, pmTab === 'board' && (await inView(pm, '.sh-rp__board')), pmTab);
        await pd.press('ArrowUp');
        check(`${tag} post-match: Up brings the focus back into view`, ['Play again', 'Back to room'].includes(await pd.active()) && (await inView(pm)), await pd.active());
        await pm.close();

        const pb = await browser.newPage({ viewport: { width: w, height: h } });
        pb.setDefaultTimeout(waitMs(30000));
        const bd = driver(pb);
        await pb.goto(`${base}/?mute=1`, { waitUntil: 'load', timeout: waitMs(120000) });
        await pb.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(120000) });
        await sleep(800);
        await pb.evaluate(() => window.__unkneel.exec('shell.panel', 'profile'));
        await sleep(500);
        await bd.pad('ArrowDown');
        await bd.padA();
        await bd.pad('ArrowDown');
        check(`${tag} profile: a tile under the menu comes into view`, (await pb.evaluate(() => document.activeElement?.classList.contains('sh-utile'))) && (await inView(pb)), await bd.active());
        await pb.close();
      }
    }
  } catch (e) {
    results.push(`FAIL  the run threw: ${String(e?.message || e).split('\n')[0]}`);
  } finally {
    viewerServer?.kill();
    await browser.close().catch(() => {});
    await booted?.close?.();
  }
  if (shotErrors.length) console.log(`INFO ${shotErrors.length} screenshot(s) failed: ${shotErrors.slice(0, 3).join(' | ')}`);
  console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
