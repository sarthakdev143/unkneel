// The spawn swap in a real visible Chrome on its own in-process server (CONTRACT 4.2, 4.3, 9.12, 9.13):
// the local player is killed through the server object and respawns; then, with the real keyboard and
// mouse:
//   swap    inside the window: the weapon corner's "[L] CHANGE LOADOUT · 5", L opens the board ("Applies
//           now · 4"), a click on the Longbow: the board closes by that click, the pointer is locked
//           again, and the Longbow is in the hands at once (the server's state and the page's agree),
//           drawn by the swap blend (a burst of frames of the old gun going down, the new one coming up)
//   fired   the next life fires first: the prompt goes, L does nothing, the Pause's Loadout says "Applies
//           at next spawn", a pick waits ("Loadout saved · Next spawn"), and the life after has it
//   flip    the board opened at once and left open: "Applies now · 5" flips to "Applies at next spawn"
//           when the window runs out
//   resume  dead with the board up until the hold's cap: the spawn comes with no gesture, CLICK TO RESUME
//           is up, and the prompt shows beside it
// Out (--out, default C:/Users/umesh/.claude/unkneel-tools/spawn-swap): screenshots and summary.json.
//   npx vite build && node tools/spawn-swap-check.mjs --port=3187 [--dist=dist] [--out=<dir>] [--quality=low]
// Never port 3000 (the live game) or 3100 (the owner's preview). One visible window, about a minute.
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const arg = (name, def) => (args.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${def}`).slice(name.length + 3);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(arg('out', 'C:/Users/umesh/.claude/unkneel-tools/spawn-swap'));
mkdirSync(out, { recursive: true });
const port = Number(arg('port', 3187));
if (port === 3000 || port === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const distDir = resolve(arg('dist', join(root, 'dist')));
const quality = arg('quality', 'low');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { startServer } = await import('../server/index.js');
const { ZONE, SPAWN_SWAP_MS, RESPAWN_HOLD_MAX } = await import('../shared/constants.js');
const { applyDamage } = await import('../server/combat.js');
const { IDLE_BRAIN } = await import('../server/botApi.js');
const { chromium } = require('playwright-core');

const server = await startServer({ port, distDir, quiet: true, accounts: null, host: '127.0.0.1' });
const browser = await chromium.launch({
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: false,
  args: ['--use-angle=d3d11', '--enable-gpu', '--window-size=1300,790', '--autoplay-policy=no-user-gesture-required'],
});
const VIEW = { width: 1280, height: 720 };
const summary = { port, quality, checks: {}, failures: [] };
const pageErrors = [];
const check = (name, ok, detail) => {
  summary.checks[name] = { ok: !!ok, ...detail };
  if (!ok) summary.failures.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail)}`);
};

const context = await browser.newContext({ viewport: VIEW });
const page = await context.newPage();
page.on('pageerror', (e) => pageErrors.push(e.message));
try {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, fov: 90, _v: 4 }));
      localStorage.setItem('unkneel.tips', 'skip');
    } catch {}
  });
  await page.goto(`http://127.0.0.1:${port}/?autoplay=1&map=testrange&mode=tdm&bots=2&mute=1&quality=${quality}`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'live', null, { timeout: 180000, polling: 250 });
  await page.waitForFunction(() => window.__bl.ctx.game.getLocalView().alive, null, { timeout: 30000, polling: 100 });
  const code = await page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null);
  const match = server.rooms.get(code)?.match;
  if (!match) throw new Error('no match on the server');
  const all = () => [...match.players.values()];
  const human = all().find((p) => !p.brain);
  // The bots stand still, far behind the player: nobody but the script hurts anybody.
  let k = 0;
  for (const b of all().filter((p) => p.brain)) {
    b.brain = IDLE_BRAIN;
    Object.assign(b.state, { x: 18, z: 12 - 3 * k++, y: 0, vx: 0, vy: 0, vz: 0 });
  }
  const page$ = {
    state: () => page.evaluate(() => {
      const ctx = window.__bl.ctx;
      const g = ctx.game;
      const s = g.getLocalState();
      const chip = document.querySelector('.hud-weapon__swap');
      const note = document.querySelector('.sh-arsenal__note');
      return {
        alive: g.getLocalView().alive, weapons: s ? [...s.weapons] : null, swap: Math.round(g.getSpawnSwap()), panel: ctx.shell.getPanel(),
        locked: !!document.pointerLockElement, chip: chip && chip.classList.contains('is-on') ? chip.textContent : '',
        note: note && note.isConnected && note.offsetParent !== null ? note.textContent : '',
        resume: !!document.querySelector('.hud-resume.is-on'),
        status: document.querySelector('.hud-status.is-on')?.textContent || '',
      };
    }),
  };
  const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) });
  const waitPage = (fn, ms = 5000, arg) => page.waitForFunction(fn, arg, { timeout: ms, polling: 30 });
  const waitFor = async (cond, ms, step = 20) => {
    const end = Date.now() + ms;
    while (!cond() && Date.now() < end) await sleep(step);
    return cond();
  };
  /** Killed through the server (a headshot from a bot), then back at the normal respawn. */
  async function dieAndRespawn({ hold = false } = {}) {
    const s = human.state;
    s.spawnProt = 0;
    const by = all().find((p) => p.brain);
    applyDamage(match, human, by.id, 1000, 'kr7', ZONE.HEAD, s.x, s.y + 1.6, s.z, s.x + 4, s.y + 1.6, s.z);
    await waitPage(() => !window.__bl.ctx.game.getLocalView().alive, 5000);
    if (hold) return;
    await waitPage(() => window.__bl.ctx.game.getLocalView().alive, 15000);
  }

  // The pointer, taken by a real click on CLICK TO PLAY.
  await sleep(1200);
  await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
  await waitPage(() => !!document.pointerLockElement, 5000).catch(() => {});
  await sleep(500);
  check('pointer locked to start', (await page$.state()).locked, {});

  // ---- swap ------------------------------------------------------------------------------------
  await dieAndRespawn();
  await sleep(250);
  let st = await page$.state();
  await shot('swap-1-prompt');
  check('the prompt is up at the respawn', /Change loadout/.test(st.chip) && st.swap > SPAWN_SWAP_MS - 1500, { chip: st.chip, swap: st.swap });
  await page.keyboard.press('KeyL');
  await waitPage(() => window.__bl.ctx.shell.getPanel() === 'loadout', 3000);
  await sleep(450);
  st = await page$.state();
  await shot('swap-2-board-now');
  check('L opens the board alive in the window, "Applies now"', st.panel === 'loadout' && /^Applies now · \d$/.test(st.note), { note: st.note, locked: st.locked });
  const box = await page.locator('.sh-card[data-id="longbow"]').boundingBox();
  const clickAt = Date.now();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const frames = [];
  for (let i = 0; i < 7; i++) {
    frames.push(`swap-3-blend-${i}`);
    await shot(frames[i]);
    await sleep(40);
  }
  await waitFor(() => human.state.weapons[0] === 'longbow', 2000);
  await waitPage(() => window.__bl.ctx.game.getLocalState()?.weapons[0] === 'longbow', 3000).catch(() => {});
  const inHands = Date.now() - clickAt;
  await sleep(600);
  st = await page$.state();
  await shot('swap-4-in-hands');
  check('the pick is in the hands at once, the board closed by the click, the pointer locked again', human.state.weapons[0] === 'longbow' && st.weapons?.[0] === 'longbow' && !st.panel && st.locked && !st.resume, {
    server: [...human.state.weapons], page: st.weapons, panel: st.panel, locked: st.locked, resume: st.resume, ms: inHands, swapLeft: st.swap, chip: st.chip,
  });

  // ---- fired: the next life shoots first --------------------------------------------------------
  await dieAndRespawn();
  await sleep(700);
  await page.mouse.down();
  await sleep(60);
  await page.mouse.up();
  await sleep(250);
  st = await page$.state();
  await shot('fired-1-after-shot');
  check('the first shot closes the window: no prompt', human.shots > 0 && st.swap === 0 && st.chip === '' && human.swapUntil === 0, { shots: human.shots, swap: st.swap, chip: st.chip });
  await page.keyboard.press('KeyL');
  await sleep(300);
  check('L does nothing after the window', (await page$.state()).panel === null, {});
  // The Pause's Loadout: Esc frees the pointer and opens the Pause.
  await page.keyboard.press('Escape');
  await waitPage(() => window.__bl.ctx.shell.getPanel() === 'pause', 3000);
  await sleep(300);
  await page.locator('button.sh-pause__item', { hasText: /^Loadout$/i }).first().click();
  await waitPage(() => window.__bl.ctx.shell.getPanel() === 'loadout', 3000);
  await sleep(450);
  st = await page$.state();
  await shot('fired-2-board-next');
  check('the board says "Applies at next spawn"', st.note === 'Applies at next spawn', { note: st.note });
  const hammer = await page.locator('.sh-card[data-id="hammer"]').boundingBox();
  await page.mouse.click(hammer.x + hammer.width / 2, hammer.y + hammer.height / 2);
  await sleep(400);
  st = await page$.state();
  check('the pick waits: the board stays, the hands keep the Longbow', st.panel === 'loadout' && human.state.weapons[0] === 'longbow' && st.weapons?.[0] === 'longbow', { panel: st.panel, weapons: st.weapons });
  await page.keyboard.press('Escape');
  await sleep(250);
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
  await sleep(500);
  await dieAndRespawn();
  await sleep(300);
  check('the life after has it', human.state.weapons[0] === 'hammer', { server: [...human.state.weapons] });

  // ---- flip: the board left open while the window runs out ---------------------------------------
  await dieAndRespawn();
  await page.keyboard.press('KeyL');
  await waitPage(() => window.__bl.ctx.shell.getPanel() === 'loadout', 3000);
  await sleep(300);
  const before = (await page$.state()).note;
  await shot('flip-1-board-now');
  await waitPage(() => document.querySelector('.sh-arsenal__note')?.textContent === 'Applies at next spawn', SPAWN_SWAP_MS + 1500);
  await sleep(200);
  await shot('flip-2-board-next');
  check('the line flips when the window runs out', /^Applies now · \d$/.test(before), { before, after: (await page$.state()).note });
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.mouse.click(VIEW.width / 2, VIEW.height / 2);
  await sleep(500);

  // ---- resume: dead on the board until the hold's cap ------------------------------------------
  await dieAndRespawn({ hold: true });
  await sleep(300);
  await page.keyboard.press('KeyL');
  await waitPage(() => window.__bl.ctx.shell.getPanel() === 'loadout', 3000);
  await waitPage(() => window.__bl.ctx.game.getLocalView().alive, RESPAWN_HOLD_MAX * 1000 + 3000);
  await sleep(400);
  st = await page$.state();
  await shot('resume-1-click-to-resume');
  check('spawned at the cap: CLICK TO RESUME and the prompt side by side', st.resume && /Change loadout/.test(st.chip), { resume: st.resume, chip: st.chip, locked: st.locked });

  check('no page errors', pageErrors.length === 0, { errors: pageErrors.slice(0, 5) });
} catch (err) {
  summary.failures.push(`error: ${err.message}`);
  console.log(`FAIL ${err.stack}`);
} finally {
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  await browser.close().catch(() => {});
  await server.close?.();
  console.log(summary.failures.length === 0 ? 'ALL PASS' : `FAILED: ${summary.failures.join(', ')}`);
  process.exit(summary.failures.length === 0 ? 0 : 1);
}
