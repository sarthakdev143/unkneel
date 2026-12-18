// Headed Chrome on its own in-process server: the frames of a real pointer-lock release (Esc -> Pause)
// and of a first kill, which a headless run cannot give (no real lock; a driven player rarely kills).
//   node tools/perf-headed.mjs [--port=3144] [--slow N]
// The kill is set up from the server side: every bot's brain is idled and its health set to 1, one is
// put six metres in front of the local player, and the page holds the mouse (fire) for half a second.
// Opens a visible window for about two minutes; never port 3000 (the live game).
//
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the boot/state waits and the page's
// actionability defaults (software defaults to 3; a GPU is unchanged). The measured windows and the
// pacing sleeps stay raw: they are the measurement.
import { bootToolServer } from './lib/bootServer.mjs';
import { flag, flagEq } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { IDLE_BRAIN } from '../server/botApi.js';
import { applyDamage } from '../server/combat.js';
import { ZONE } from '../shared/constants.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const args = process.argv.slice(2);
const port = Number(flagEq(args, 'port', '3144'));
/** Another build to serve (a before / after comparison): --dist=<dir>. */
const distArg = flagEq(args, 'dist', '');
if (port === 3000) throw new Error('never port 3000: the live game runs there');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on a frame: the boot/state waits scale there only. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(args, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await bootToolServer({ port, distDir: distArg ? resolve(distArg) : resolve(root, 'dist') });
const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: false,
  args: [...glArgs(), '--window-size=1366,820', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 720 } });
// Playwright's 30 s actionability/read budget is a GPU figure; a software page answers late.
page.setDefaultTimeout(waitMs(30000));
page.setDefaultNavigationTimeout(waitMs(120000));
await page.addInitScript(() => {
  const H = (window.__hitch = { frames: [], loaf: [], marks: {} });
  let last = 0;
  const tick = (t) => {
    if (last) H.frames.push([last, t - last]);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  H.mark = (n) => (H.marks[n] = performance.now());
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) H.loaf.push({ t: e.startTime, d: e.duration, s: e.scripts.map((x) => `${x.invoker}:${x.sourceFunctionName}:${Math.round(x.duration)}${x.forcedStyleAndLayoutDuration > 1 ? `(layout ${Math.round(x.forcedStyleAndLayoutDuration)})` : ''}`).join(' ; ') });
  }).observe({ type: 'long-animation-frame' });
});
const report = [];
const windowOf = async (name, span) =>
  page.evaluate(
    async ([n, ms]) => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const H = window.__hitch;
      const at = H.marks[n];
      if (at === undefined) return `${n}: not reached`;
      const fr = H.frames.filter(([t, d]) => t + d >= at && t <= at + ms).map(([, d]) => d);
      const worst = Math.round(Math.max(0, ...fr));
      const loaf = H.loaf.filter((l) => l.t + l.d >= at && l.t <= at + ms && l.d > 50).map((l) => `${Math.round(l.d)}ms [${l.s}]`);
      return `${n}: worst ${worst} ms, ${fr.filter((d) => d > 50).length} over 50 (of ${fr.length})${loaf.length ? `; ${loaf.slice(0, 3).join(' | ')}` : ''}`;
    },
    [name, span],
  );
try {
  await page.goto(`http://127.0.0.1:${port}/?mute=1`);
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu' && window.__unkneel.ctx.app.getLoadedMapId?.() != null, null, { timeout: waitMs(180000), polling: 250 });
  await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: waitMs(60000) });
  await sleep(3000);
  await page.evaluate(() => {
    const H = window.__hitch;
    const bl = window.__unkneel;
    bl.ctx.events.on('player:died', (p) => {
      if (!p.local && p.killerId === bl.ctx.game.getLocalId() && !H.marks['first kill']) H.mark('first kill');
      if (!H.marks['first death']) H.mark('first death');
    });
    bl.ctx.events.on('app:state', (p) => {
      if ((p.state === 'preround' || p.state === 'live') && !H.marks['first match frame']) H.mark('first match frame');
    });
  });
  await page.click('[data-id="play"]');
  await page.waitForFunction(() => ['preround', 'live'].includes(window.__unkneel.ctx.app.getState()), null, { timeout: waitMs(120000), polling: 100 });
  report.push(await windowOf('first match frame', 3000));
  await page.waitForFunction(() => window.__unkneel.ctx.app.getState() === 'live', null, { timeout: waitMs(120000), polling: 250 });
  await sleep(2500);

  // A real pointer lock, released by Esc: the browser lets the lock go, the game opens the Pause.
  const box = await page.locator('canvas').first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => !!document.pointerLockElement, null, { timeout: waitMs(10000) }).catch(() => {});
  const locked = await page.evaluate(() => !!document.pointerLockElement);
  await sleep(2000);
  await page.evaluate(() => window.__hitch.mark('esc releases the lock'));
  await page.keyboard.press('Escape');
  // A key sent through the DevTools protocol reaches the page but not the browser's own Esc: let the
  // lock go as Chrome does on that key.
  const viaKey = await page.evaluate(() => !document.pointerLockElement);
  if (!viaKey) await page.evaluate(() => document.exitPointerLock());
  await sleep(1500);
  const panel = await page.evaluate(() => window.__unkneel.ctx.shell.getPanel());
  report.push(`${await windowOf('esc releases the lock', 1500)} (lock taken: ${locked}, released by the key: ${viaKey}, panel after: ${panel})`);

  // Back in, then a kill: a still bot at 1 health six metres ahead, and half a second of fire.
  await page.evaluate(() => window.__unkneel.exec('shell.panel', null));
  await sleep(1200);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(1500);
  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  const match = server.rooms.get(code)?.match;
  const players = match ? [...match.players.values()] : [];
  const human = players.find((p) => !p.brain && p.state?.alive);
  const bots = players.filter((p) => p.brain && p.state);
  for (const b of bots) {
    b.brain = IDLE_BRAIN;
    if (b.state.alive) b.state.health = 1;
  }
  // An enemy (a teammate takes no damage in a team mode).
  const target = bots.find((b) => b.state.alive && (!human || !b.state.team || b.state.team !== human.state.team));
  // Where the page really looks: six metres along its camera.
  const aim = await page.evaluate(() => {
    const c = window.__unkneel.ctx.engine.camera;
    const e = c.matrixWorld.elements;
    return { x: c.position.x, y: c.position.y, z: c.position.z, dx: -e[8], dy: -e[9], dz: -e[10] };
  });
  if (human && target) {
    // Four metres along the view ray, the body centred on it (feet 1.2 m below the point).
    const len = Math.hypot(aim.dx, aim.dy, aim.dz) || 1;
    target.state.x = aim.x + (aim.dx / len) * 4;
    target.state.z = aim.z + (aim.dz / len) * 4;
    target.state.y = Math.max(human.state.y - 0.5, aim.y + (aim.dy / len) * 4 - 1.2);
    target.state.vx = target.state.vy = target.state.vz = 0;
  }
  await page.evaluate(() => {
    const H = window.__hitch;
    H.fired = 0;
    H.hits = 0;
    window.__unkneel.ctx.events.on('local:fire', () => H.fired++);
    window.__unkneel.ctx.events.on('combat:hit', () => H.hits++);
  });
  await sleep(600);
  await page.mouse.down();
  await sleep(600);
  await page.mouse.up();
  await sleep(1000);
  // Shots that missed (a placed bot is not always where the rewound hit test looks): the kill the
  // server would have scored, from the player's gun, so the page gets the same kill events.
  let byServer = false;
  if (target?.state.alive && human) {
    byServer = true;
    const s = human.state;
    applyDamage(match, target, human.id, 1000, 'kr7', ZONE.BODY ?? 1, target.state.x, target.state.y + 1.2, target.state.z, s.x, s.y + 1.6, s.z);
  }
  await sleep(2500);
  const shots = await page.evaluate((id) => { const r = window.__unkneel.ctx.game.getRemotePlayer?.(id); const c = window.__unkneel.ctx.engine.camera.position; return { fired: window.__hitch.fired, hits: window.__hitch.hits, target: r ? [r.x, r.y, r.z].map((v) => +(+v).toFixed(1)) : null, cam: [c.x, c.y, c.z].map((v) => +v.toFixed(1)) }; }, target?.id);
  report.push(`${await windowOf('first kill', 2000)} (scored by ${byServer ? 'the server for the player' : 'the shots'}; ${JSON.stringify(shots)})`);
  report.push(await windowOf('first death', 2000));

  // The scoreboard held, then the Loadout board, each for the first time this match.
  await page.evaluate(() => {
    window.__hitch.mark('scoreboard');
    window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: true });
  });
  await sleep(1200);
  await page.evaluate(() => window.__unkneel.ctx.events.emit('input:action', { action: 'scoreboard', down: false }));
  report.push(await windowOf('scoreboard', 1000));
  await sleep(800);
  await page.evaluate(() => {
    window.__hitch.mark('loadout board');
    window.__unkneel.exec('shell.panel', 'loadout');
  });
  await sleep(1500);
  report.push(await windowOf('loadout board', 1500));
} finally {
  console.log(report.join('\n'));
  await browser.close();
  await server.close();
}
