// MOST WANTED in a real Chrome on its own in-process server (CONTRACT 6.4 "Bounty", 9.9, 9.13): stills of the
// marker over an enemy holder's head (off the crosshair, then under it with its name), the killfeed's lines, the
// holder's own "YOU ARE MOST WANTED" line and the minimap's ping, at each --views size (default the brief's
// 1280x720 and 907x510, CrazyGames' frame), plus a pixel check that the marker really drew (the frame read with
// the marker, then without it, in the same task as its draw, as bodies-check reads a body).
// The bots are puppets placed and steered through the server's own objects; the
// bounty is given by setting a streak on the server and re-running its election (server/bounty.js refreshBounty).
//   npx vite build && node tools/bounty-check.mjs [--port=3172] [--dist=dist] [--out=<dir>] [--quality=low] [--views=1280x720,907x510] [--headed]
// CI (a runner, software WebGL): CHROME=/usr/bin/google-chrome UNKNEEL_GL=swiftshader node tools/bounty-check.mjs --out=ci-out
// Never port 3000 (the live game) or 3100 (the owner's preview).
import { bootToolServer } from './lib/bootServer.mjs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { holdMatchClocks } from './lib/endMatch.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => (args.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${def}`).slice(name.length + 3);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(arg('out', join(root, '.shots', 'bounty')));
mkdirSync(out, { recursive: true });
const port = Number(arg('port', 3172));
if (port === 3000 || port === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
const distDir = resolve(arg('dist', join(root, 'dist')));
const quality = arg('quality', 'low');
const views = arg('views', '1280x720,907x510').split(',').map((v) => v.split('x').map(Number));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { startServer } = await import('../server/index.js');
const { PHASE } = await import('../shared/constants.js');
const { noteStreak, refreshBounty } = await import('../server/bounty.js');
const { killPlayer } = await import('../server/scoring.js');

const server = await bootToolServer({ port, distDir: distDir });
const browser = await chromium.launch({ executablePath: chromePath(), headless: !args.includes('--headed'), args: [...glArgs(), '--autoplay-policy=no-user-gesture-required'] });
const [W0, H0] = views[0];
const context = await browser.newContext({ viewport: { width: W0, height: H0 } });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const summary = { port, quality, views: views.map((v) => v.join('x')), shots: [], checks: {}, pageErrors };
const fail = [];
let keep = 0;

/** A bot brain that stands where it is put. */
function puppet() {
  const want = { yaw: 0, pitch: 0, slot: 0, buttons: 0 };
  return { want, brain: { think: () => ({ buttons: want.buttons, yaw: want.yaw, pitch: want.pitch, slot: want.slot }), onEvent() {}, dispose() {} } };
}

/** In the page: the aim-driver on the input override (a remote player's body at `h` m, `off` radians to the side). */
function instrument() {
  const L = (window.__bc = { aim: null });
  const ctx = window.__unkneel.ctx;
  const PER_RAD = 1 / 0.0022;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  ctx.input.setOverride((frame) => {
    let dx = 0;
    let dy = 0;
    const aim = L.aim;
    const view = ctx.game.getLocalView();
    if (aim && view && view.active) {
      const t = ctx.game.getRemotePlayer(aim.id);
      if (t) {
        const vx = t.x - view.x;
        const vz = t.z - view.z;
        const yaw = Math.atan2(-vx, -vz) + (aim.off || 0);
        const pitch = Math.atan2(t.y + aim.h - view.y, Math.hypot(vx, vz));
        const sens = Math.max(0.1, ctx.settings.get('sensitivity'));
        const k = Math.min(1, frame.dt * 12);
        dx = (wrap(view.yaw - yaw) * k * PER_RAD) / sens;
        dy = ((view.pitch - pitch) * k * PER_RAD) / sens;
      }
    }
    return { buttons: 0, dx, dy, slot: 0 };
  });
}

/** In the page: the marker's pixels (the frame drawn with it, then without it), its state, the HUD's words. */
async function look(pixels = true) {
  return page.evaluate(async (pixels) => {
    const ctx = window.__unkneel.ctx;
    const marker = await ctx.characters.loadBountyMarker();
    const state = marker ? marker.state() : null;
    let px = -1;
    if (pixels && marker && marker.sprite.visible) {
      const R = ctx.engine.renderer;
      const gl = R.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const fr = { now: performance.now(), dt: 0, time: performance.now() / 1000, frame: 0, alpha: 1, state: ctx.app.getState() };
      const read = () => {
        ctx.engine.render(0, fr);
        R.setRenderTarget(null);
        const buf = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        return buf;
      };
      const A = read();
      marker.sprite.visible = false;
      const B = read();
      marker.sprite.visible = true;
      px = 0;
      for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 24) px++;
    }
    // A row's words as read: its cells apart (the flex gap is the space).
    const text = (sel) => [...document.querySelectorAll(sel)].map((n) => [...n.children].map((c) => c.textContent.trim()).filter(Boolean).join(' ')).filter(Boolean);
    // The minimap's brass (the holder's blip and ping, --hud-accent #c9a66b) in its canvas.
    let mapBrass = 0;
    let dial = null;
    const mc = document.querySelector('.hud-map__canvas');
    const mg = mc && mc.getContext('2d');
    if (mg && mc.width > 0) {
      const d = mg.getImageData(0, 0, mc.width, mc.height).data;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && Math.abs(d[i] - 201) < 28 && Math.abs(d[i + 1] - 166) < 28 && Math.abs(d[i + 2] - 107) < 32 && d[i] > d[i + 2] + 50) mapBrass++;
      // The dial as drawn now (a slow renderer's next frame may already have let a ping go before a screenshot).
      if (mapBrass > 0) dial = mc.toDataURL('image/png');
    }
    const line = document.querySelector('.hud-wanted');
    return {
      holder: ctx.game.getMostWanted(), you: ctx.game.getLocalId(), marker: state, markerPx: px, mapBrass, dial,
      hud: window.__unkneel.commands().includes('hud.bounty') ? window.__unkneel.exec('hud.bounty') : null,
      view: (() => {
        const v = ctx.game.getRemotePlayer(ctx.game.getMostWanted());
        return v ? { alive: v.alive, enemy: v.enemy, flags: v.flags, x: Math.round(v.x), z: Math.round(v.z) } : null;
      })(),
      times: { server: Math.round(ctx.game.getServerTime()), frame: Math.round(ctx.debug.frame.now), perf: Math.round(performance.now()) },
      feed: text('.hud-feed__row:not(.is-free) .hud-feed__box'), wantedLine: line ? { on: line.classList.contains('is-on'), text: line.textContent.trim() } : null,
    };
  }, pixels);
}

async function shot(name) {
  const [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
  const file = `${name}-${w}x${h}.png`;
  await page.screenshot({ path: join(out, file) });
  summary.shots.push(file);
  return file;
}

try {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, fov: 90, callsign: 'Vasquez', _v: 8 }));
      localStorage.setItem('unkneel.tips', 'skip');
    } catch {}
  });
  await page.goto(`http://127.0.0.1:${port}/?autoplay=1&map=testrange&mode=tdm&bots=3&mute=1&quality=${quality}`);
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: 240000, polling: 250 });
  await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: 60000, polling: 100 });
  await page.evaluate(instrument);
  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  const match = server.rooms.get(code)?.match;
  if (!match) throw new Error('no match on the server');
  const all = () => [...match.players.values()];
  const human = all().find((p) => !p.brain);
  const bots = all().filter((p) => p.brain);
  const puppets = new Map();
  for (const b of bots) {
    const p = puppet();
    b.brain = p.brain;
    puppets.set(b.id, Object.assign(p, { player: b }));
  }
  const enemies = bots.filter((b) => b.state.team !== human.state.team).map((b) => puppets.get(b.id));
  if (enemies.length < 2) throw new Error(`want two enemies: ${enemies.length}`);
  const [e1, e2] = enemies;
  // A slow renderer's looks outlast the idle kick and the match's clock: the human's input stays fresh, the end 5 min off.
  keep = setInterval(() => {
    human.lastInputChangeAt = match.time;
    holdMatchClocks(match);
  }, 500);
  const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
  const PLAYER_AT = { x: -16, z: -6 };
  const placeAt = (b, x, z) => {
    const s = b.player.state;
    Object.assign(s, { x, z, y: 0, vx: 0, vy: 0, vz: 0, spawnProt: 0 });
    b.want.yaw = yawTo(human.state.x - x, human.state.z - z);
    s.yaw = b.want.yaw;
  };
  // The bots fought until they became puppets: a human killed meanwhile respawns first (then it is staged).
  for (const end = Date.now() + 30000; !(human.hasEntity && human.state.alive) && Date.now() < end; ) await sleep(200);
  await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: 30000, polling: 200 });
  for (const b of puppets.values()) {
    if (!b.player.state.alive) b.player.respawnAt = match.time;
  }
  await sleep(500);
  for (const b of puppets.values()) placeAt(b, -21, 8 + b.player.id * 1.5);
  Object.assign(human.state, { x: PLAYER_AT.x, y: 0, z: PLAYER_AT.z, vx: 0, vy: 0, vz: 0, onGround: true, fallPeakY: 0, pitch: 0 });
  await sleep(1500);
  const setAim = (aim) => page.evaluate((a) => (window.__bc.aim = a), aim);
  const holderIs = (id, ms = 30000) => page.waitForFunction((x) => window.__unkneel.ctx.game.getMostWanted() === x, id, { timeout: ms, polling: 100 });
  /** Give `p` the bounty: a streak over everyone's, then the election. */
  const crown = (p, streak) => {
    p.score.streak = streak;
    noteStreak(match, p);
    refreshBounty(match);
  };

  // ---- 1. an enemy holder in front, off the crosshair: the marker alone; then under the crosshair: over its name ----
  placeAt(e1, -8, -6.4);
  await setAim({ id: e1.player.id, h: 1.2, off: 0.12 });
  crown(e1.player, 6);
  await holderIs(e1.player.id);
  await sleep(1500);
  {
    const seen = await look();
    if (!seen.feed.some((t) => /is MOST WANTED/.test(t))) fail.push(`no "is MOST WANTED" line (${seen.feed.join(' | ')})`);
    summary.checks.feedWanted = seen.feed;
  }
  await sleep(2500);
  for (const [w, h] of views) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(3500);
    const seen = await look();
    seen.dial = !!seen.dial;
    const file = await shot('marker');
    summary.checks[`marker ${w}x${h}`] = { file, ...seen };
    if (!seen.marker?.visible || !(seen.markerPx > 12)) fail.push(`marker ${w}x${h}: not drawn (${JSON.stringify(seen.marker)}, ${seen.markerPx} px)`);
  }
  await setAim({ id: e1.player.id, h: 1.2, off: 0 });
  for (const [w, h] of views) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(3500);
    const seen = await look();
    summary.checks[`named ${w}x${h}`] = { file: await shot('marker-named'), ...seen };
    if (!seen.marker?.visible) fail.push(`named ${w}x${h}: the marker went under the crosshair`);
  }
  // ---- 2. the killfeed's lines and the popup, event-timed at each size ----
  // A feed line lives 6.5 s and a popup 2.6 s of frame time, and a software renderer draws a frame every second or
  // more: at each size a fresh holder is crowned, then the local player ends its bounty, and each still is taken the
  // moment its words are on screen and not fading (cheap DOM polls, no 3D re-render), then checked still there.
  killPlayer(match, e1.player, human.id, 'kr7', false, human.state.x, human.state.y + 1.6, human.state.z);
  await holderIs(0);
  /**
   * The visible rows' words and the popups' (a row fading out does not count, nor one whose entrance is still
   * running: a slow renderer's still caught a row at the start of its 180 ms fade, its words in the DOM, unseen).
   */
  const words = (strict = true) => page.evaluate((strict) => {
    // After the still a new row or the popup's bump may animate: then only "still there, not fading out" is asked.
    const settled = (el) => !!el && (!strict || (el.getAnimations({ subtree: true }).every((a) => a.playState !== 'running' && a.playState !== 'pending') && getComputedStyle(el).opacity === '1'));
    const rows = [...document.querySelectorAll('.hud-feed__row:not(.is-free):not(.is-leaving)')].filter(settled);
    const pop = document.querySelector('.hud-pop');
    return {
      feed: rows.map((r) => [...r.querySelector('.hud-feed__box').children].map((c) => c.textContent.trim()).filter(Boolean).join(' ')),
      pop: settled(pop) ? (pop.textContent || '').replace(/s+/g, ' ').trim() : '',
    };
  }, strict);
  /** Poll until `ok(words)` (at most `ms`); then the still at once, then the words again: both must hold. */
  async function eventShot(name, ok, ms = 30000) {
    let w = null;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
      w = await words();
      if (ok(w)) break;
    }
    const before = w && ok(w);
    const file = before ? await shot(name) : null;
    const after = await words(false);
    return { file, before, after: ok(after), words: after };
  }
  const reviveAt = async (b, x, z) => {
    if (!b.player.state.alive) b.player.respawnAt = match.time;
    for (const end = Date.now() + 20000; !b.player.state.alive && Date.now() < end; ) await sleep(200);
    await sleep(800);
    placeAt(b, x, z);
  };
  for (let i = 0; i < views.length; i++) {
    const [w, h] = views[i];
    await page.setViewportSize({ width: w, height: h });
    await reviveAt(e1, -8, -6.4);
    await setAim({ id: e1.player.id, h: 1.2, off: 0.12 });
    await sleep(2500);
    const name = e1.player.room.name;
    crown(e1.player, 6);
    await holderIs(e1.player.id);
    const wanted = await eventShot('feed-wanted', (x) => x.feed.some((t) => t === `${name} is MOST WANTED`));
    summary.checks[`feed wanted ${w}x${h}`] = wanted;
    if (!wanted.before || !wanted.after) fail.push(`feed wanted ${w}x${h}: the line was not on screen with its still (${JSON.stringify(wanted.words)})`);
    killPlayer(match, e1.player, human.id, 'kr7', false, human.state.x, human.state.y + 1.6, human.state.z);
    await holderIs(0);
    const ended = await eventShot('feed-ended', (x) => x.feed.some((t) => /ended .*'s? bounty$/i.test(t)) && /Bounty/.test(x.pop));
    summary.checks[`feed ended ${w}x${h}`] = ended;
    if (!ended.before || !ended.after) fail.push(`feed ended ${w}x${h}: the line and the popup were not on screen with its still (${JSON.stringify(ended.words)})`);
  }
  // ---- 3. the local player holds it: its own quiet line ----
  await setAim({ id: e2.player.id, h: 1.2, off: 0.5 });
  crown(human, 7);
  await holderIs(human.id);
  for (const [w, h] of views) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(3000);
    const seen = await look();
    summary.checks[`wanted ${w}x${h}`] = { file: await shot('you-wanted'), ...seen };
    if (!seen.wantedLine?.on) fail.push(`wanted ${w}x${h}: no "you are most wanted" line`);
  }
  // ---- 4. an enemy holder out of sight, far off: the minimap's brass ping ----
  placeAt(e2, 6, 10);
  const before = (await look(false)).mapBrass;
  summary.checks.mapBrassBefore = before;
  crown(e2.player, 9);
  await holderIs(e2.player.id);
  await setAim({ id: e2.player.id, h: 1.2, off: Math.PI / 2 });
  for (const [w, h] of views) {
    await page.setViewportSize({ width: w, height: h });
    // A ping lasts 2 s of the 4: wait until the brass is on the dial (a slow renderer draws a few frames a second).
    let seen = null;
    // Cheap polls (no 3D re-render): a ping is on the dial for one frame of a slow renderer.
    const end = Date.now() + 40000;
    do {
      seen = await look(false);
      if (seen.mapBrass > before + 5) break;
      await sleep(150);
    } while (Date.now() < end);
    if (seen.dial) {
      const dialFile = `minimap-dial-${w}x${h}.png`;
      writeFileSync(join(out, dialFile), Buffer.from(seen.dial.split(',')[1], 'base64'));
      summary.shots.push(dialFile);
    }
    seen.dial = !!seen.dial;
    summary.checks[`minimap ${w}x${h}`] = { file: await shot('minimap-ping'), ...seen };
    if (!(seen.mapBrass > before + 5)) fail.push(`minimap ${w}x${h}: no brass ping drawn (${seen.mapBrass} px, ${before} before)`);
  }
} catch (err) {
  fail.push(`error: ${err && err.stack ? err.stack : err}`);
} finally {
  clearInterval(keep);
  summary.fail = fail;
  for (const c of Object.values(summary.checks)) if (c && typeof c.dial === 'string') c.dial = true;
  writeFileSync(join(out, 'bounty-summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ shots: summary.shots, fail, pageErrors }, null, 2));
  await browser.close().catch(() => {});
  await Promise.resolve(server.close?.()).catch(() => {});
  process.exit(fail.length || pageErrors.length ? 1 : 0);
}
