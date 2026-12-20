// MOST WANTED in a real Chrome on its own in-process server (CONTRACT 6.4 "Bounty", 9.9, 9.13): stills of the
// marker over an enemy holder's head (off the crosshair, then under it with its name), the killfeed's lines, the
// holder's own "YOU ARE MOST WANTED" line and the minimap's ping, at each --views size (default the brief's
// 1280x720 and 907x510, CrazyGames' frame), plus a pixel check that the marker really drew (the frame read with
// the marker, then without it, in the same task as its draw, as bodies-check reads a body).
// The bots are puppets placed and steered through the server's own objects; the
// bounty is given by setting a streak on the server and re-running its election (server/bounty.js refreshBounty).
//   npx vite build && node tools/bounty-check.mjs [--port=3172] [--dist=dist] [--out=<dir>] [--quality=low] [--views=1280x720,907x510] [--slow 3] [--headed]
// CI (a runner, software WebGL): CHROME=/usr/bin/google-chrome UNKNEEL_GL=swiftshader node tools/bounty-check.mjs --out=ci-out
// Never port 3000 (the live game) or 3100 (the owner's preview).
import { flag, flagEq } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { holdMatchClocks } from './lib/endMatch.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => flagEq(args, name, def);
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
/** A page wait's budget: a software runner is SLOW times slower than a GPU, and only its waits grow. */
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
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
// Playwright's default 30 s actionability is a GPU figure: a software page stalled on its own frames needs longer.
page.setDefaultTimeout(waitMs(30000));
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const summary = { port, quality, gl: process.env.UNKNEEL_GL || 'gpu', views: views.map((v) => v.join('x')), shots: [], checks: {}, pageErrors };
const fail = [];
const shotErrors = [];
// A software WebGL runner spends seconds on one frame; a GPU keeps Playwright's 30 s. --slow scales the software
// budget only (ci.yml: --slow 3), as ux-audit and the sibling checks do.
const SHOT_TIMEOUT = SOFTWARE ? 240000 * SLOW : 30000;
// A run watchdog, so a hung leg still writes its summary instead of dying with the job's 90 min hard cancel. The
// 12 stills alone could hang for 12 x SHOT_TIMEOUT (8640 s on software), and the scaled waits' maxima at --slow 3
// sum to ~4180 s (goto 360, live 720, local alive 180 + 90, the eight holder reads 8 x 270, the four event shots
// 4 x 90, the two minimap polls 2 x 120, the raw server polls 70): a healthy run is 4-6 min and only a degraded one
// reaches this. 60 min software leaves room under the job's 90 for the summary and the browser close; a GPU's waits
// are seconds, so 30 min there. A shot that cannot finish inside the budget is skipped and recorded, never thrown.
const TOTAL_MS = SOFTWARE ? 3600000 : 1800000;
const t0 = Date.now();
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
  // The feed and the popup as the page shows them, sampled on wall-clock. A row lives 6.5 s and a popup 2.6 s of
  // frame time, and a software frame takes seconds: a read taken after a still can outlive what it was checking.
  const log = (L.log = []);
  // A pooled row keeps its last text after it expires (`is-free`), so only live rows' words count for the popup.
  // The feed's words are kept by slot too (the live pool rows in DOM order): a bounty's line can be replaced by
  // an identical one between two samples (count 1 -> 1), so shown() needs the rows' order, not only their count.
  const sample = () => {
    const slots = [...document.querySelectorAll('.hud-feed__row:not(.is-free) .hud-feed__box')]
      .map((b) => [...b.children].map((c) => c.textContent.trim()).filter(Boolean).join(' '));
    const feed = slots.filter(Boolean);
    const pop = [...document.querySelectorAll('.hud-poplist__row:not(.is-free)')].map((r) => (r.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
    const last = log[log.length - 1];
    if (!last || last.slots.join('\u0000') !== slots.join('\u0000') || last.pop !== pop) log.push({ t: Math.round(performance.now()), feed, slots, pop });
  };
  // A baseline at instrument time, so the first mark() always has a state to compare against (no row counts as new
  // merely for being up when the sampler starts).
  sample();
  setInterval(sample, 150);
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

/**
 * `look()` once the marker is actually drawn: its state advances only on a rendered frame (a sight check
 * every few frames, then the fade), and a software frame takes seconds, so a fixed dwell after crown/resize
 * can sample the pre-frame state (`shown: 0, inSight: false`) for a holder in plain sight (CI run 50506031738:
 * the same unmoving geometry read `shown: 1` one size later). Poll the drawn state, then take the pixel read;
 * on deadline the last state is returned and the caller's assertion fails with it as evidence.
 */
async function lookWhenVisible(ms = waitMs(30000)) {
  let seen = await look(false);
  for (const end = Date.now() + ms; !seen.marker?.visible && Date.now() < end; await sleep(200)) seen = await look(false);
  return look();
}

// Evidence only: every check reads the page's own state (pixels, the sampler, the HUD's words), never the PNG, so a
// slow or failed still is recorded and the run carries on.
async function shot(name) {
  if (Date.now() - t0 + SHOT_TIMEOUT > TOTAL_MS) {
    shotErrors.push(`${name}: skipped, the run watchdog's budget is spent`);
    return null;
  }
  const [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
  const file = `${name}-${w}x${h}.png`;
  try {
    await page.screenshot({ path: join(out, file), timeout: SHOT_TIMEOUT });
    summary.shots.push(file);
    return file;
  } catch (e) {
    shotErrors.push(`${file}: ${e.message}`);
    return null;
  }
}

const writeSummary = () => {
  summary.fail = fail;
  summary.shotErrors = shotErrors;
  for (const c of Object.values(summary.checks)) if (c && typeof c.dial === 'string') c.dial = true;
  writeFileSync(join(out, 'bounty-summary.json'), JSON.stringify(summary, null, 2));
};
// Mirror of graveyard-check's watchdog, but it writes the summary itself: exit(1) bypasses finally, and the
// summary is the record. A capture in flight is dropped (an over-budget shot is skipped above).
const watchdog = setTimeout(() => {
  fail.push(`run watchdog: still running after ${(TOTAL_MS / 1000).toFixed(0)} s`);
  writeSummary();
  console.log(JSON.stringify({ shots: summary.shots, shotErrors, fail, pageErrors }, null, 2));
  process.exit(1);
}, TOTAL_MS);

try {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('unkneel.settings.v1', JSON.stringify({ loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, fov: 90, callsign: 'Vasquez', _v: 8 }));
      localStorage.setItem('unkneel.tips', 'skip');
    } catch {}
  });
  await page.goto(`http://127.0.0.1:${port}/?autoplay=1&map=testrange&mode=tdm&bots=3&mute=1&quality=${quality}`, { waitUntil: 'load', timeout: waitMs(120000) });
  // The idle kick (120 s of the human's own input) and the match's clock run while a software page loads its map, and
  // the waits below can outlast them: hold every human's input and every match's clocks from the moment the room
  // exists (the page joins seconds before it is live), not after the live wait.
  keep = setInterval(() => {
    for (const r of server.rooms.rooms.values()) {
      const m = r.match;
      if (!m) continue;
      for (const p of m.players.values()) if (!p.brain) p.lastInputChangeAt = m.time;
      holdMatchClocks(m);
    }
  }, 500);
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(240000), polling: 250 });
  await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: waitMs(60000), polling: 100 });
  await page.evaluate(instrument);
  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  const match = server.rooms.get(code)?.match;
  if (!match) throw new Error('no match on the server');
  // `bounty` is one shot (the server never repeats it) and a slow page's receive queue could still lose it: keep the
  // last one so holderIs can send it again instead of waiting out a timeout for an event that is not coming.
  let lastBounty = null;
  const emit = match.emit.bind(match);
  match.emit = (ev) => {
    if (ev && ev.type === 'bounty') lastBounty = ev;
    return emit(ev);
  };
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
  // `keep`, installed before the live wait, already holds the idle kick and the match clock off for this match.
  const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
  const PLAYER_AT = { x: -16, z: -6 };
  const placeAt = (b, x, z) => {
    const s = b.player.state;
    Object.assign(s, { x, z, y: 0, vx: 0, vy: 0, vz: 0, spawnProt: 0 });
    b.want.yaw = yawTo(human.state.x - x, human.state.z - z);
    s.yaw = b.want.yaw;
  };
  // The bots fought until they became puppets: a human killed meanwhile respawns first (then it is staged).
  // Server objects on the match clock (not a page wait): raw, the scaled budgets do not apply.
  for (const end = Date.now() + 30000; !(human.hasEntity && human.state.alive) && Date.now() < end; ) await sleep(200);
  await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView().alive, null, { timeout: waitMs(30000), polling: 200 });
  for (const b of puppets.values()) {
    if (!b.player.state.alive) b.player.respawnAt = match.time;
  }
  await sleep(500);
  for (const b of puppets.values()) placeAt(b, -21, 8 + b.player.id * 1.5);
  Object.assign(human.state, { x: PLAYER_AT.x, y: 0, z: PLAYER_AT.z, vx: 0, vy: 0, vz: 0, onGround: true, fallPeakY: 0, pitch: 0 });
  await sleep(1500);
  const setAim = (aim) => page.evaluate((a) => (window.__bc.aim = a), aim);
  // A software frame holds the page for seconds, so a round-trip's budget on SwiftShader is not a GPU's (--slow).
  const holderMs = SOFTWARE ? 90000 * SLOW : 30000;
  /**
   * Wait for the client's holder to be `id`: if its `bounty` event was lost, the last one is sent again (once the
   * first few seconds have shown it is not merely in flight).
   */
  async function holderIs(id, ms = holderMs) {
    const end = Date.now() + ms;
    let resentAt = Date.now();
    for (;;) {
      if (await page.evaluate((x) => window.__unkneel.ctx.game.getMostWanted() === x, id)) return;
      if (Date.now() >= end) throw new Error(`the client's holder is not ${id} after ${ms} ms`);
      if (lastBounty && lastBounty.id === id && Date.now() - resentAt > 5000) {
        match.emit(lastBounty);
        resentAt = Date.now();
      }
      await sleep(500);
    }
  }
  /** Give `p` the bounty: a streak over everyone's, then the election. */
  const crown = (p, streak) => {
    p.score.streak = streak;
    noteStreak(match, p);
    refreshBounty(match);
  };
  /**
   * The feed rows and Bounty popups that *appeared* in the page's sampler between `from` and now (a row that
   * merely persists from before `from` does not count, so a previous still's row cannot pass a later check; an
   * identical text that expires and is re-created after `from` does count when the sampled sequence changed).
   * The assertion reads this: a still is taken seconds after the words are on screen on a software renderer.
   * A feed row is new when the sample holds more copies of its words than the one before, or when it is past
   * the rows still up from the previous sample: the feed is FIFO (old rows expire at the front, new ones append
   * at the end), so a row that only moved up a slot is the same row, while a row that replaced an identical
   * one is new. Byte-identical sampled sequences remain indistinguishable (net-zero changes wholly between
   * ticks are invisible), and with repeated identical rows maximal-overlap alignment can read a shift as pure
   * persistence.
   */
  const shown = (from) => page.evaluate((from) => {
    const log = window.__bc.log;
    const feed = [];
    const pops = [];
    const count = (a, s) => a.filter((x) => x === s).length;
    const bounties = (s) => (s.match(/Bounty/g) || []).length;
    const add = (t) => { if (t && !feed.includes(t)) feed.push(t); };
    for (let i = from; i < log.length; i++) {
      const prev = i > 0 ? log[i - 1] : { feed: [], slots: [], pop: '' };
      const now = log[i];
      const before = prev.slots || [];
      const slots = now.slots || [];
      for (const r of now.feed) if (count(now.feed, r) > count(prev.feed, r)) add(r);
      let up = 0;
      for (let k = Math.min(before.length, slots.length); k > 0 && !up; k--) {
        let same = true;
        for (let j = 0; j < k; j++) if (before[before.length - k + j] !== slots[j]) { same = false; break; }
        if (same) up = k;
      }
      for (let s = up; s < slots.length; s++) add(slots[s]);
      if (bounties(now.pop) > bounties(prev.pop) && !pops.includes(now.pop)) pops.push(now.pop);
    }
    return { feed, pops };
  }, from);
  /** What the page shows now (the sampler's latest state): whether the still caught the words still up. */
  const current = () => page.evaluate(() => {
    const log = window.__bc.log;
    const e = log[log.length - 1];
    return { feed: e ? e.feed : [], pops: e && e.pop ? [e.pop] : [] };
  });
  /** Where the sampler is now: the window an event's words must appear in. */
  const mark = () => page.evaluate(() => window.__bc.log.length);
  /** Wait (at most `ms`) for the sampler to show words `ok`; then the still, which is evidence only (`still`). */
  async function eventShot(name, ok, from, ms = waitMs(30000)) {
    let seen = null;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
      seen = await shown(from);
      if (ok(seen)) break;
    }
    const saw = !!seen && ok(seen);
    const file = saw ? await shot(name) : null;
    return { file, saw, still: file ? ok(await current()) : false, words: seen };
  }

  // ---- 1. an enemy holder in front, off the crosshair: the marker alone; then under the crosshair: over its name ----
  placeAt(e1, -8, -6.4);
  await setAim({ id: e1.player.id, h: 1.2, off: 0.12 });
  const first = await mark();
  crown(e1.player, 6);
  await holderIs(e1.player.id);
  await sleep(1500);
  {
    const seen = await shown(first);
    if (!seen.feed.some((t) => /is MOST WANTED/.test(t))) fail.push(`no "is MOST WANTED" line (${seen.feed.join(' | ')})`);
    summary.checks.feedWanted = seen.feed;
  }
  await sleep(2500);
  for (const [w, h] of views) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(3500);
    const seen = await lookWhenVisible();
    seen.dial = !!seen.dial;
    const file = await shot('marker');
    summary.checks[`marker ${w}x${h}`] = { file, ...seen };
    if (!seen.marker?.visible || !(seen.markerPx > 12)) fail.push(`marker ${w}x${h}: not drawn (${JSON.stringify(seen.marker)}, ${seen.markerPx} px)`);
  }
  await setAim({ id: e1.player.id, h: 1.2, off: 0 });
  for (const [w, h] of views) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(3500);
    const seen = await lookWhenVisible();
    summary.checks[`named ${w}x${h}`] = { file: await shot('marker-named'), ...seen };
    if (!seen.marker?.visible) fail.push(`named ${w}x${h}: the marker went under the crosshair`);
  }
  // ---- 2. the killfeed's lines and the popup, event-timed at each size ----
  // At each size a fresh holder is crowned, then the local player ends its bounty: the assertion is on the page's
  // own sampler (the words as they appeared, wall-clock), and the still is taken the moment they were seen.
  killPlayer(match, e1.player, human.id, 'kr7', false, human.state.x, human.state.y + 1.6, human.state.z);
  await holderIs(0);
  const reviveAt = async (b, x, z) => {
    // Server objects on the match clock: raw, the scaled page budgets do not apply.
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
    let from = await mark();
    crown(e1.player, 6);
    await holderIs(e1.player.id);
    const wanted = await eventShot('feed-wanted', (x) => x.feed.some((t) => t === `${name} is MOST WANTED`), from);
    summary.checks[`feed wanted ${w}x${h}`] = wanted;
    if (!wanted.saw) fail.push(`feed wanted ${w}x${h}: the line was never shown (${JSON.stringify(wanted.words)})`);
    from = await mark();
    killPlayer(match, e1.player, human.id, 'kr7', false, human.state.x, human.state.y + 1.6, human.state.z);
    await holderIs(0);
    const ended = await eventShot('feed-ended', (x) => x.feed.some((t) => /ended .*'s? bounty$/i.test(t)) && x.pops.some((p) => /Bounty/.test(p)), from);
    summary.checks[`feed ended ${w}x${h}`] = ended;
    if (!ended.saw) fail.push(`feed ended ${w}x${h}: the line and the popup were never shown (${JSON.stringify(ended.words)})`);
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
    // Cheap polls (no 3D re-render, but page-state reads): a ping is on the dial for one frame of a slow renderer.
    const end = Date.now() + waitMs(40000);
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
  clearTimeout(watchdog);
  clearInterval(keep);
  writeSummary();
  console.log(JSON.stringify({ shots: summary.shots, shotErrors, fail, pageErrors }, null, 2));
  await browser.close().catch(() => {});
  await Promise.resolve(server.close?.()).catch(() => {});
  process.exit(fail.length || pageErrors.length ? 1 : 0);
}
