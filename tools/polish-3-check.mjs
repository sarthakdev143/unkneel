// Real-Chrome look at polish pass 3 (the micro-interactions, 2026-11-26), on its own server in this
// process with no accounts (never port 3000: the live game; never 3100: the owner's preview; never the
// checkout's data/). The bots are held still and the drops, kills and the local player's down are made
// from here, through the server object this script owns (nothing a client can reach).
//   npx vite build && node tools/polish-3-check.mjs [--port 3176] [--quality low] [--out <dir>] [--clip-only] [--shots-only]
// Shots (each motion frozen mid-way through the page's own Web Animations, so the picture is the motion's
// middle, not its end): Home's tile pressed, the loading screen fading in over the flyover, the drop
// confirm round the aim point, your own kill's hairline in the feed, the bleed ring blinking in the last
// 3 s, the respawn veil lifting, the Debrief's ground fading in. Then one silent clip (the page's frames
// at 1280 x 720 through a CDP screencast, cut to its beats with ffmpeg, at most 15 s): a tile press, PLAY to the loading screen's fade,
// an enemy dropped with the confirm, your kill's row in the feed.
import { chromium } from 'playwright-core';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { startServer } from '../server/index.js';
import { applyDamage } from '../server/combat.js';
import { dropPlayer } from '../server/downs.js';
import { IDLE_BRAIN } from '../server/botApi.js';
import { PHASE, ZONE } from '../shared/constants.js';
import { endMatchNow } from './lib/endMatch.mjs';
import { C2S } from '../shared/protocol.js';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const PORT = Number(arg('port', 3176));
if (PORT === 3000 || PORT === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(arg('dist', resolve(ROOT, 'dist')));
const OUT = resolve(arg('out', '.shots/polish-3'));
const QUALITY = arg('quality', 'low');
const VIEW = { width: 1280, height: 720 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

const server = await startServer({ port: PORT, distDir: DIST, quiet: true, accounts: null, host: '127.0.0.1' });
const browser = await chromium.launch({
  executablePath: arg('chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'),
  headless: true,
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--mute-audio', `--window-size=${VIEW.width},${VIEW.height}`, '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
});
/**
 * A real search takes a while; a local server answers at once. The room manager's Quick Play is held
 * `searchMs` (0: at once). A leave while it is held lets it through first, as a server that had already
 * answered: every request gets its answer (the client counts them), and the cancel leaves that room.
 */
let searchMs = 0;
const held = new Map();
const handle = server.rooms.handle.bind(server.rooms);
server.rooms.handle = (conn, msg) => {
  if (msg.t === C2S.QUICK_PLAY && searchMs > 0) {
    const run = () => {
      held.delete(conn);
      handle(conn, msg);
    };
    held.set(conn, { timer: setTimeout(run, searchMs), run });
    return true;
  }
  if (msg.t === C2S.LEAVE_ROOM && held.has(conn)) {
    const h = held.get(conn);
    clearTimeout(h.timer);
    h.run();
  }
  return handle(conn, msg);
};
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

/** A returning player: no first-session tips, no one-time lines, no PLAY glow. */
const SEASONED = () => {
  try {
    localStorage.setItem('unkneel.matchesLoaded', '40');
    localStorage.setItem('unkneel.tips', 'skip');
    localStorage.setItem('unkneel.riseHintSeen', '1');
    localStorage.setItem('unkneel.playPulsed', '1');
    localStorage.setItem('unkneel.readyShown', '1');
    localStorage.setItem('unkneel.settings.v1', JSON.stringify({ callsign: 'Vik', _v: 5 }));
  } catch {}
};

/** In the page: freeze the animations of `selector` `at` ms in, the next time `event` fires (and `when(p)`). */
function hooks() {
  const P = (window.__p3 = { frozen: [], hits: {}, sounds: [] });
  const ctx = window.__bl.ctx;
  // Every UI sound the page asks for (the press, the search, the guide): hover aside.
  ctx.events.on('ui:sound', (p) => p.id !== 'hover' && P.sounds.push(p.id));
  P.freeze = (selector, at) => new Promise((done) => {
    const step = (n) => {
      const el = document.querySelector(selector);
      const anims = el ? el.getAnimations() : [];
      if (anims.length) {
        for (const a of anims) {
          a.pause();
          a.currentTime = at;
        }
        P.frozen.push(...anims);
        done(true);
      } else if (n > 0) requestAnimationFrame(() => step(n - 1));
      else done(false);
    };
    step(90);
  });
  P.arm = (name, event, selector, at, when) => {
    P.hits[name] = 'armed';
    const off = ctx.events.on(event, (p) => {
      if (when && !when(p)) return;
      off();
      P.hits[name] = 'fired';
      P.freeze(selector, at).then((ok) => (P.hits[name] = ok ? 'frozen' : 'missed'));
    });
  };
  P.thaw = () => {
    for (const a of P.frozen) a.play();
    P.frozen.length = 0;
  };
}
const waitHit = (page, name, ms = 20000) => page.waitForFunction((n) => ['frozen', 'missed'].includes(window.__p3.hits[n]), name, { timeout: ms, polling: 30 }).then(() => page.evaluate((n) => window.__p3.hits[n], name));
const waitState = (page, states, ms = 180000) => page.waitForFunction((s) => s.includes(window.__bl?.ctx?.app?.getState?.()), states, { timeout: ms, polling: 100 });

/** The match the page is in, its human and bots; the bots stand still (IDLE_BRAIN). */
async function matchOf(page) {
  const code = await page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null);
  const match = server.rooms.get(code)?.match;
  if (!match) throw new Error('no match on the server');
  const all = [...match.players.values()];
  const human = all.find((p) => !p.brain);
  const bots = all.filter((p) => p.brain);
  for (const b of bots) b.brain = IDLE_BRAIN;
  const enemies = bots.filter((b) => b.state.team !== human.state.team);
  return { match, human, bots, enemies: enemies.length ? enemies : bots, code };
}
/** Put a bot `ahead` metres in front of the human (its own facing), `side` metres across, facing it. */
function placeAhead(human, bot, ahead, side) {
  const h = human.state;
  const fx = -Math.sin(h.yaw);
  const fz = -Math.cos(h.yaw);
  const s = bot.state;
  s.x = h.x + fx * ahead - fz * side;
  s.z = h.z + fz * ahead + fx * side;
  s.y = h.y;
  s.vx = s.vy = s.vz = 0;
  s.yaw = Math.atan2(-(h.x - s.x), -(h.z - s.z));
  s.spawnProt = 0;
}
/** A body shot that drops `bot` (RISE), or a headshot that kills it, by the human. */
function shoot(match, human, bot, zone) {
  const h = human.state;
  const s = bot.state;
  s.spawnProt = 0;
  applyDamage(match, bot, human.id, 300, 'kr7', zone, s.x, s.y + (zone === ZONE.HEAD ? 1.6 : 1.2), s.z, h.x, h.y + 1.6, h.z);
}

/** Home → PLAY → a live Rise match, the page's input held (no pointer lock needed, nothing pressed). */
async function homeToMatch(page, beats, shots) {
  await page.goto(`http://127.0.0.1:${PORT}/?quality=${QUALITY}`);
  await waitState(page, ['menu']);
  await page.waitForFunction(() => window.__bl.ctx.net?.getStatus?.() === 'open' && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: 60000, polling: 200 });
  await sleep(2500);
  await page.evaluate(hooks);
  // A tile pressed (Challenges): a unit lower while held; the release opens its panel, Esc closes it.
  const tile = page.locator('[data-id="challenges"]');
  await tile.hover();
  await sleep(300);
  beats.tile = Date.now();
  await page.mouse.down();
  await sleep(260);
  const pressed = await page.evaluate(() => {
    const el = document.querySelector('[data-id="challenges"]');
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return { ty: m.m42, active: el.matches(':active') };
  });
  check('a held tile sits lower (translateY)', pressed.ty > 0.5, `ty ${pressed.ty.toFixed(2)} px, :active ${pressed.active}`);
  if (shots) await page.screenshot({ path: join(OUT, 'p3-home-tile-pressed.png') });
  await page.mouse.up();
  await sleep(700);
  await page.keyboard.press('Escape');
  await sleep(700);
  if (shots) {
    // A search cancelled with Esc: PLAY's confirm once, then the ✕'s back.
    searchMs = 4000;
    await page.evaluate(() => (window.__p3.sounds.length = 0));
    await page.click('[data-id="play"]');
    await sleep(700);
    await page.keyboard.press('Escape');
    await sleep(500);
    const heard = await page.evaluate(() => window.__p3.sounds.slice());
    check('PLAY says confirm once; Esc cancels with back', JSON.stringify(heard) === '["confirm","back"]', JSON.stringify(heard));
    await page.waitForFunction(() => !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: 10000, polling: 100 });
    await sleep(600);
    searchMs = 1500;
    await page.evaluate(() => (window.__p3.sounds.length = 0));
  }
  // PLAY: the loading screen fades in over the flyover (frozen 90 ms into its 180 for the shot).
  if (shots) await page.evaluate(() => window.__p3.arm('loading', 'app:state', '.sh-loading', 90, (p) => p.state === 'loading'));
  else await page.evaluate(() => window.__bl.ctx.events.on('app:state', (p) => p.state === 'loading' && (window.__p3.loadingAt = Date.now())));
  beats.play = Date.now();
  await page.click('[data-id="play"]');
  if (shots) {
    const hit = await waitHit(page, 'loading', 120000);
    check('the loading screen fades in', hit === 'frozen', hit);
    const op = await page.evaluate(() => getComputedStyle(document.querySelector('.sh-loading')).opacity);
    check('mid-fade: the flyover shows through', Number(op) > 0.1 && Number(op) < 0.95, `opacity ${op}`);
    await page.screenshot({ path: join(OUT, 'p3-loading-fade.png') });
    await page.evaluate(() => window.__p3.thaw());
    const found = await page.evaluate(() => window.__p3.sounds.slice());
    check('a match found after a 1.5 s search: confirm, then complete', JSON.stringify(found) === '["confirm","complete"]', JSON.stringify(found));
    searchMs = 0;
  } else {
    await page.waitForFunction(() => !!window.__p3.loadingAt, null, { timeout: 120000, polling: 50 });
    beats.loading = await page.evaluate(() => window.__p3.loadingAt);
  }
  await waitState(page, ['live']);
  await page.waitForFunction(() => window.__bl.ctx.game.getLocalView().alive, null, { timeout: 30000, polling: 100 });
  await page.evaluate(() => window.__bl.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: 0 })));
  await sleep(1500);
}

/**
 * PLAY AGAIN on a CPU slowed 6x (CDP): the match loads in the same task as the state change, so the
 * loading screen's fade starts late. Every frame until the Debrief is gone: the loading screen's opacity
 * and whether the Debrief is still under it (never a half-clear loading screen over the stale canvas),
 * and the screencast's pictures as one strip.
 */
async function playAgainStrip(page, context) {
  const cdp = await context.newCDPSession(page);
  const pics = [];
  cdp.on('Page.screencastFrame', (fr) => {
    pics.push({ wall: fr.metadata.timestamp * 1000, data: fr.data });
    cdp.send('Page.screencastFrameAck', { sessionId: fr.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await page.evaluate(() => {
    const P = window.__p3;
    P.frames = [];
    const t0 = performance.now();
    const step = () => {
      const load = document.querySelector('.sh-loading');
      P.frames.push({ t: Math.round(performance.now() - t0), load: load ? Number(getComputedStyle(load).opacity) : -1, post: !!document.querySelector('.sh-post') });
      if (performance.now() - t0 < 6000 && !(load && !document.querySelector('.sh-post') && Number(getComputedStyle(load).opacity) >= 0.999)) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const clickAt = Date.now();
  await page.click('.sh-post__again');
  await page.waitForFunction(() => {
    const f = window.__p3.frames.at(-1);
    return f && f.load >= 0.999 && !f.post;
  }, null, { timeout: 30000, polling: 100 }).catch(() => {});
  await sleep(300);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await cdp.send('Page.stopScreencast').catch(() => {});
  const frames = await page.evaluate(() => window.__p3.frames);
  const bare = frames.filter((f) => f.load >= 0 && f.load < 0.999 && !f.post);
  const fading = frames.filter((f) => f.load >= 0 && f.load < 0.999);
  check('PLAY AGAIN at 6x CPU: the Debrief stays under every half-clear frame of the loading screen', bare.length === 0 && fading.length > 0,
    `${frames.length} frames, ${fading.length} mid-fade (opacity ${fading.map((f) => f.load.toFixed(2)).join(' ')}), ${bare.length} over the bare canvas; Debrief gone at ${frames.find((f) => !f.post)?.t ?? '-'} ms`);
  writeFileSync(join(OUT, 'p3-playagain-throttled.json'), JSON.stringify(frames, null, 1));
  // The pictures from the press to the loading screen standing alone: one strip.
  const dir = join(OUT, '_strip');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const shots = pics.filter((p) => p.wall >= clickAt - 100 && p.wall <= clickAt + 4000);
  shots.slice(0, 24).forEach((p, i) => writeFileSync(join(dir, `f${String(i).padStart(3, '0')}.jpg`), Buffer.from(p.data, 'base64')));
  const n = Math.min(24, shots.length);
  if (n > 0) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '1', '-i', join(dir, 'f%03d.jpg'), '-vf', `scale=320:-2,tile=4x${Math.ceil(n / 4)}:padding=4`, '-frames:v', '1', join(OUT, 'p3-playagain-throttled-strip.png')]);
    writeFileSync(join(OUT, 'p3-playagain-throttled-strip.json'), JSON.stringify(shots.slice(0, 24).map((p) => Math.round(p.wall - clickAt))));
  }
  rmSync(dir, { recursive: true, force: true });
}

async function shotsRun() {
  const context = await browser.newContext({ viewport: VIEW });
  await context.addInitScript(SEASONED);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await homeToMatch(page, {}, true);
    const { match, human, enemies } = await matchOf(page);
    check('PLAY is a Rise match', match.mode.id === 'rise', match.mode.id);
    const [e1, e2] = enemies;
    placeAhead(human, e1, 7, -1.2);
    placeAhead(human, e2, 9, 1.4);
    await sleep(1200);
    // The drop confirm: frozen 150 ms into its 480 (the kill pulse at its widest).
    await page.evaluate(() => window.__p3.arm('drop', 'combat:downed', '.hud-rise__drop', 150, (p) => p.byRelation === 'self' && !p.local));
    shoot(match, human, e1, ZONE.TORSO);
    const drop = await waitHit(page, 'drop');
    check('a standing drop plays the drop confirm', drop === 'frozen' && e1.state.downed, `${drop}, downed ${e1.state.downed}`);
    await page.screenshot({ path: join(OUT, 'p3-drop-confirm.png') });
    await page.evaluate(() => window.__p3.thaw());
    await sleep(1600);
    // Your own kill: the hairline under its row (drawn in 320 ms).
    shoot(match, human, e2, ZONE.HEAD);
    await sleep(700);
    const mine = await page.evaluate(() => {
      const row = [...document.querySelectorAll('.hud-feed__box.is-mine')].at(-1);
      const line = row?.querySelector('.hud-feed__line');
      return row ? { text: row.textContent, line: new DOMMatrixReadOnly(getComputedStyle(line).transform).a, w: line.getBoundingClientRect().width } : null;
    });
    check('your kill\'s row carries the hairline', !!mine && mine.line > 0.99 && mine.w > 20, JSON.stringify(mine));
    await page.screenshot({ path: join(OUT, 'p3-own-kill-row.png') });
    await page.screenshot({ path: join(OUT, 'p3-own-kill-row-crop.png'), clip: { x: VIEW.width - 460, y: 0, width: 460, height: 200 } });
    // The bleed ring: the human dropped, held to its last 3 s, the blink frozen at its dimmest.
    for (const b of enemies) placeAhead(human, b, 30 + b.id, 0);
    await sleep(500);
    // Dropped by a standing enemy (a downed one would rise on it).
    const by = enemies.find((b) => b.state.alive && !b.state.downed) || e2;
    dropPlayer(match, human, by.id, 'kr7', human.state.x, human.state.y + 1.6, human.state.z + 5);
    await page.waitForFunction(() => !!window.__bl.ctx.game.getDownInfo(), null, { timeout: 10000, polling: 50 });
    await page.waitForFunction(() => {
      const d = window.__bl.ctx.game.getDownInfo();
      return d && d.until - window.__bl.ctx.game.getServerTime() < 2400;
    }, null, { timeout: 15000, polling: 50 });
    const urgent = await page.evaluate(() => document.querySelector('.hud-rise__ring')?.classList.contains('is-urgent'));
    const blink = await page.evaluate(() => window.__p3.freeze('.hud-rise__ring.is-urgent .hud-rise__arc', 500));
    check('the last 3 s of the bleed-out: the arc blinks', urgent && blink, `is-urgent ${urgent}, animation ${blink}`);
    await page.screenshot({ path: join(OUT, 'p3-bleed-ring.png') });
    await page.screenshot({ path: join(OUT, 'p3-bleed-ring-crop.png'), clip: { x: VIEW.width / 2 - 120, y: VIEW.height / 2 - 120, width: 240, height: 240 } });
    await page.evaluate(() => window.__p3.thaw());
    // Bled out, then the respawn: the veil 60 ms into its 160.
    await page.evaluate(() => window.__p3.arm('veil', 'local:spawned', '.hud-veil', 60));
    const veil = await waitHit(page, 'veil', 30000);
    const vop = await page.evaluate(() => getComputedStyle(document.querySelector('.hud-veil')).opacity);
    check('the respawn after a death lifts a veil', veil === 'frozen' && Number(vop) > 0.2 && Number(vop) < 0.9, `${veil}, opacity ${vop}`);
    await page.screenshot({ path: join(OUT, 'p3-respawn-veil.png') });
    await page.evaluate(() => window.__p3.thaw());
    await sleep(800);
    // The end: the Debrief's ground fades in over the frozen last frame (frozen 110 ms into its 250).
    await page.evaluate(() => window.__p3.arm('debrief', 'app:state', '.sh-post__plate', 110, (p) => p.state === 'postmatch'));
    if (match.phase !== PHASE.LIVE) throw new Error('the match is not live');
    endMatchNow(match);
    const deb = await waitHit(page, 'debrief', 30000);
    const pop = await page.evaluate(() => getComputedStyle(document.querySelector('.sh-post__plate')).opacity);
    check('the Debrief arrives in a fade', deb === 'frozen' && Number(pop) > 0.1 && Number(pop) < 0.95, `${deb}, opacity ${pop}`);
    await page.screenshot({ path: join(OUT, 'p3-debrief-fade.png') });
    await page.evaluate(() => window.__p3.thaw());
    await sleep(1500);
    await page.screenshot({ path: join(OUT, 'p3-debrief-after.png') });
    await playAgainStrip(page, context);
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await context.close().catch(() => {});
  }
}

async function clipRun() {
  searchMs = 1500;
  // The page's own frames (CDP screencast, as tools/rise-check.mjs records): Playwright's recordVideo
  // needs its own ffmpeg build in the shared browser cache, which this machine does not have.
  const context = await browser.newContext({ viewport: VIEW });
  await context.addInitScript(SEASONED);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const pics = [];
  cdp.on('Page.screencastFrame', (fr) => {
    pics.push({ wall: fr.metadata.timestamp * 1000, data: fr.data });
    cdp.send('Page.screencastFrameAck', { sessionId: fr.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, everyNthFrame: 1, maxWidth: VIEW.width, maxHeight: VIEW.height });
  const beats = {};
  try {
    await homeToMatch(page, beats, false);
    const { match, human, enemies } = await matchOf(page);
    const [e1, e2] = enemies;
    placeAhead(human, e1, 7, -1.2);
    placeAhead(human, e2, 9, 1.4);
    await sleep(1500);
    beats.drop = Date.now();
    shoot(match, human, e1, ZONE.TORSO);
    await sleep(1600);
    beats.kill = Date.now();
    shoot(match, human, e2, ZONE.HEAD);
    await sleep(2600);
    await cdp.send('Page.stopScreencast').catch(() => {});
  } finally {
    await page.close();
    await context.close().catch(() => {});
  }
  // The beats (wall ms): the press and its panel, PLAY to the loading screen's fade, the drop, the kill's row.
  const cuts = [
    [beats.tile - 400, beats.tile + 1900],
    [beats.play - 300, beats.loading + 1100],
    [beats.drop - 700, beats.drop + 1300],
    [beats.kill - 400, beats.kill + 2400],
  ];
  const total = cuts.reduce((n, [a, b]) => n + (b - a), 0);
  if (total > 14800) cuts[1][0] = cuts[1][1] - Math.max(1600, cuts[1][1] - cuts[1][0] - (total - 14800));
  const dir = join(OUT, '_frames');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // The loading screen's first 200 ms, frame by frame, for the eye.
  pics.filter((p) => p.wall >= beats.loading - 20 && p.wall <= beats.loading + 1500).forEach((p, i) => writeFileSync(join(OUT, `p3-loading-fade-clip-${i}-${Math.round(p.wall - beats.loading)}ms.jpg`), Buffer.from(p.data, 'base64')));
  let list = '';
  let n = 0;
  let last = '';
  for (const [a, b] of cuts) {
    // The frame on screen at the cut's start, then every frame inside it, each until the next.
    const before = pics.filter((p) => p.wall <= a).at(-1);
    const inside = pics.filter((p) => p.wall > a && p.wall < b);
    const seq = before ? [{ ...before, wall: a }, ...inside] : inside;
    seq.forEach((p, i) => {
      const file = join(dir, `${String(n++).padStart(5, '0')}.jpg`);
      writeFileSync(file, Buffer.from(p.data, 'base64'));
      const next = i + 1 < seq.length ? seq[i + 1].wall : b;
      list += `file '${file.replace(/\\/g, '/')}'\nduration ${Math.max(0.001, (next - p.wall) / 1000).toFixed(4)}\n`;
      last = file;
    });
  }
  list += `file '${last.replace(/\\/g, '/')}'\n`;
  writeFileSync(join(dir, 'list.txt'), list);
  const mp4 = join(OUT, 'clip.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', 'fps=30,format=yuv420p', '-an', '-c:v', 'libx264', '-crf', '20', mp4]);
  rmSync(dir, { recursive: true, force: true });
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4], { encoding: 'utf8' }).trim());
  const rel = (t) => +((t - beats.tile) / 1000).toFixed(2);
  check('the clip is 15 s or less', dur <= 15.05, `${dur.toFixed(2)} s from ${pics.length} frames; cuts (s from the press) ${JSON.stringify(cuts.map(([a, b]) => [rel(a), rel(b)]))}`);
  writeFileSync(join(OUT, 'clip-beats.json'), JSON.stringify({ beats: Object.fromEntries(Object.entries(beats).map(([k, v]) => [k, rel(v)])), cuts: cuts.map(([a, b]) => [rel(a), rel(b)]), frames: pics.length }, null, 2));
}

try {
  if (!process.argv.includes('--clip-only')) await shotsRun();
  if (!process.argv.includes('--shots-only')) await clipRun();
} finally {
  await browser.close().catch(() => {});
  await server.close();
}
console.log(results.every(Boolean) ? 'ALL PASS' : 'SOME FAILED');
process.exitCode = results.every(Boolean) ? 0 : 1;
