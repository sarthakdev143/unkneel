// Real-browser evidence for progression (CONTRACT 6.7, 9.12, 9.13; 2026-11-29): Home's dailies and next
// unlock, the Challenges panel's daily set, a real Quick Play in which the level stamp and the
// challenge toasts come from the server's own live path, the Debrief's XP fill, level-up and unlock
// reveal with EQUIP, and the Profile panel's Prestige line (hidden at level 19, shown once the guest
// row is seeded to level 100 and pushed, then pressed: POST /api/auth/prestige, Prestige 1, server row).
// Its own server in this process (never port 3000: the live game), accounts on a
// temporary data dir (never the repo's data/), and a guest whose row is made here: a third counted
// match (the first-3 rule), 150 XP short of level 18 (Crimson camo), two of today's three dailies done
// and the third ("Get 25 kills") two kills short. In the match the clock is moved past the 120 s that
// makes it count (as tests/server-progression does), so its XP and its challenges are sure, and two
// kills of the player are made through the server's own killPlayer (the same path as a shot's).
//   npx vite build && node tools/progression-check.mjs [--port 3291] [--size 1280x720|907x510]
//     [--shots <dir>] [--video <dir>] [--chrome <chrome.exe>] [--headed] [--slow 3]   (--video needs ffmpeg)
// CHROME and UNKNEEL_GL=swiftshader (tools/lib/chrome.mjs) as on a CI runner; --slow multiplies the short waits, and
// on software WebGL the three gates the frame cost quantizes (the pre-lane frame feed, the holds, whose window is
// that feed's measured frame period, and the no-frame stall).
// --preview <clip.mp4>: the owner's preview instead of the film: the kill that levels up with the stamp in and
// out, cut to the Debrief (XP fill, LEVEL UP, the reveal, EQUIP to Equipped), at the page's real frame timing,
// with the sounds the engine started mixed in at their moments (tools/lib/previewClip.mjs).
// Exits 1 on any failed check.
import { bootToolServer } from './lib/bootServer.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { openStore, resolveDbFile } from '../server/accounts/store.js';
import { createAccounts } from '../server/accounts/index.js';
import { signGuest, newGuestId } from '../server/accounts/tokens.js';
import { periods, drawChallenges, utcDay } from '../server/accounts/rules.js';
import { killPlayer } from '../server/scoring.js';
import { IDLE_BRAIN } from '../server/botApi.js';
import { totalXpFor, LEVEL_MAX } from '../shared/progression.js';
import { PHASE } from '../shared/constants.js';
import { chromePath } from './lib/chrome.mjs';
import { endMatchNow } from './lib/endMatch.mjs';
import { STRIP, injectTimeStrip, buildPreview } from './lib/previewClip.mjs';
import { flag } from './lib/argv.mjs';

const PORT = Number(flag(process.argv, 'port', 3291));
if (PORT === 3000 || PORT === 3160) throw new Error('never port 3000 (the live game) nor 3160 (the owner\'s preview)');
const [W, H] = flag(process.argv, 'size', '1280x720').split('x').map(Number);
const SHOTS = flag(process.argv, 'shots', '');
const PREVIEW = flag(process.argv, 'preview', '');
const VIDEO = flag(process.argv, 'video', PREVIEW ? resolve(dirname(resolve(PREVIEW)), 'preview-frames') : '');
const HEADED = process.argv.includes('--headed');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = flag(process.argv, 'chrome', chromePath());
/** A slow machine (software WebGL on a runner): the short waits, times this. */
const _s = Number(flag(process.argv, 'slow', '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : 1;
// Software WebGL (a GPU-less runner): tools/lib/chrome.mjs's glArgs() then draws through SwiftShader, whose frames
// cost seconds (ci.yml: --slow 3 for it). The same test glArgs() makes, not glChosen(): only SwiftShader is slow.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
// A hold is read off the page's frame clock (debug.frame.now) at the frame that saw the class change, so both its
// ends are quantized to that frame: ±200 ms at 60 fps, but a software frame is most of a second, so on software the
// window is the --slow margin plus one measured frame period per end (frameRate below sets it; ±600 was thinner
// than one period). This is the floor it starts from, and the whole window on a GPU (200, as it always was).
let HELD_MS = SOFTWARE ? 200 * SLOW : 200;
// The widest a software window may grow: 200*SLOW + 2p overruns it only when p > ~950 ms (a frame that costly is
// the STALL_MS case), and a window wider than this would pass a beat whose neighbour's hold it also covers.
const HELD_CAP_MS = 2500;
// The longest gap between frames that is still a run and not a starved one. On a GPU that is 700 ms. On software
// a frame is most of a second, so the floor is 700*SLOW (2100 at --slow 3), then after the feed sample below it
// grows to 3 measured frame periods: two periods (one skipped frame) is merely slow, not starved, and three keeps
// that slack on top of the observed cost. Capped at STALL_CAP_MS so an outlier period (a paused tab, a GC pause)
// cannot mask real starvation; 4 s is about two slow-3 floors and still short of the wait timeouts.
let STALL_MS = SOFTWARE ? 700 * SLOW : 700;
const STALL_CAP_MS = 4000;
// The pre-lane feed sample (see frameRate below): on software it is at least the stall floor, so the sample can
// hold the gap that floor would call starvation; the derived window needs the period this sample measures.
const FEED_MS = SOFTWARE ? Math.max(1000 * SLOW, STALL_MS) : 1000;
const tag = `${W}x${H}`;
for (const dir of [SHOTS, VIDEO]) if (dir) mkdirSync(dir, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A run whose page was starved of frames is not evidence: stop there (INVALID, exit 2) instead of timing out on it. */
class InvalidRun extends Error {}
const invalid = (why) => {
  console.log(`INVALID  ${why}`);
  process.exitCode = 2;
  throw new InvalidRun(why);
};

// ------------------------------------------------------------ the server ---
const data = mkdtempSync(join(tmpdir(), 'unkneel-progression-check-'));
const store = await openStore({ file: resolveDbFile(data) });
const secret = randomBytes(32);
const accounts = createAccounts({ store, secret });
const server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist'), accounts: accounts });

// A guest whose day drew "Get 25 kills" among its three.
const now = Date.now();
const day = periods(now).daily.key;
let guestId = '';
let draw = [];
for (let i = 0; i < 500; i++) {
  guestId = newGuestId();
  draw = drawChallenges(guestId, day, 'daily');
  if (draw.some((c) => c.id === 'd_kills')) break;
}
const row = store.createGuest(guestId, now);
store.updateProfile(row.id, { xp: totalXpFor(18) - 150, matches: 2, humanMatches: 2, kills: 40, deaths: 30, streakDays: 2, lastLoginDay: utcDay(now), lastMatchDay: utcDay(now) - 1 });
for (const c of draw) store.setChallenge(row.id, day, c.id, c.id === 'd_kills' ? c.target - 2 : c.target, c.id === 'd_kills' ? 0 : now);
const token = signGuest(secret, guestId);

// ------------------------------------------------------------ the browser ---
// bootPage with the page this tool builds next: explicit !HEADED wins resolution; glArgs only when
// headless (the original gated it on !HEADED - withGlArgs:false keeps a headed run byte-identical).
const errors = [];
const { browser, context, page } = await bootPage({
  executablePath,
  headless: !HEADED,
  withGlArgs: !HEADED,
  viewport: { width: W, height: H + (PREVIEW ? STRIP : 0) },
  muteAudio: true,
  extraArgs: ['--autoplay-policy=no-user-gesture-required'],
  errors,
});
await page.addInitScript((t) => {
  try {
    localStorage.setItem('unkneel.guest', t);
    localStorage.setItem('bl.refreshHintShown', String(Date.now()));
    localStorage.setItem('unkneel.playPulsed', '1');
  } catch {
    // no storage
  }
  // The app's own timeline (ms since load), printed if the walk fails: states, the socket, the room, toasts.
  window.__steps = [];
  const watch = setInterval(() => {
    const events = window.__unkneel?.ctx?.events;
    if (!events) return;
    clearInterval(watch);
    const at = (name, detail) => window.__steps.push(`${Math.round(performance.now())} ${name}${detail === undefined ? '' : ` ${detail}`}`);
    events.on('app:state', (p) => at('state', p?.state));
    window.__stateAt = {};
    events.on('app:state', (p) => {
      window.__stateAt[p?.state] = performance.now();
    });
    events.on('net:status', (p) => at('net', p?.status));
    events.on('ui:quickplay', () => at('quickplay'));
    events.on('room:joined', (p) => at('room:joined', p?.room?.code));
    events.on('room:left', (p) => at('room:left', JSON.stringify(p || null).slice(0, 120)));
    events.on('match:incoming', () => at('match:incoming'));
    events.on('match:closed', () => at('match:closed'));
    events.on('ui:toast', (p) => at('toast', JSON.stringify(p || null).slice(0, 160)));
  }, 20);
}, token);
const consoleLines = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') consoleLines.push(`${m.type()}: ${m.text().slice(0, 200)}`);
});

/** The page's own frames (CDP screencast), cut into segments at the end. */
async function recorder() {
  if (!VIDEO) return null;
  const frames = join(VIDEO, `frames-${tag}`);
  mkdirSync(frames, { recursive: true });
  const cdp = await context.newCDPSession(page);
  const times = [];
  const segs = [];
  let stopped = false;
  cdp.on('Page.screencastFrame', (fr) => {
    if (stopped) return;
    writeFileSync(join(frames, `f${String(times.length).padStart(5, '0')}.jpg`), Buffer.from(fr.data, 'base64'));
    times.push(fr.metadata.timestamp);
    cdp.send('Page.screencastFrameAck', { sessionId: fr.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: W, maxHeight: H + (PREVIEW ? STRIP : 0), everyNthFrame: Number(process.env.SCREENCAST_EVERY) || 1 });
  if (PREVIEW) await injectTimeStrip(page, W, H);
  /** The preview's segments (page ms) and its sound track. */
  const preview = { segs: [], trace: null };
  /** Stills to cut from the frames at the end: [name, wall seconds]. */
  const stills = [];
  return {
    preview,
    /** A segment of the film: from now for `secs` seconds (wall clock: the frames' own). */
    segment: (secs) => segs.push([Date.now() / 1000, Date.now() / 1000 + secs]),
    /** A still of the frame drawn at wall time `ms` (the page's Date.now()), cut when the film is. */
    still: (name, ms) => stills.push([name, ms / 1000]),
    /** A segment from now until the returned function is called (plus `tail` seconds). */
    open() {
      const seg = [Date.now() / 1000, Infinity];
      segs.push(seg);
      return (tail = 0.3) => {
        seg[1] = Date.now() / 1000 + tail;
      };
    },
    async stop() {
      stopped = true;
      await cdp.send('Page.stopScreencast').catch(() => {});
      const ff = process.env.FFMPEG || 'ffmpeg';
      if (PREVIEW) {
        const made = buildPreview({ framesDir: frames, W, H, segs: preview.segs, trace: preview.trace || { events: [], bufs: [] }, out: resolve(PREVIEW) });
        console.log(`preview: ${resolve(PREVIEW)}  ${made.seconds.toFixed(1)} s, ${made.frames} frames (${made.unread} unread)`);
        writeFileSync(`${resolve(PREVIEW)}.json`, JSON.stringify({ segs: preview.segs, ...made }, null, 1));
        for (const x of made.sounds) console.log(`  sound ${x.at.toFixed(2)} s  ${x.id}  x${x.gain}`);
        return resolve(PREVIEW);
      }
      // Each still: the first frame drawn at or after its moment.
      for (const [name, t] of stills) {
        const i = times.findIndex((x) => x >= t);
        if (i < 0 || !SHOTS) continue;
        execFileSync(ff, ['-y', '-loglevel', 'error', '-i', join(frames, `f${String(i).padStart(5, '0')}.jpg`), resolve(SHOTS, `${tag}-${name}.png`)]);
      }
      const lines = [];
      let last = -1;
      for (const [a, b] of segs) {
        for (let i = 0; i < times.length; i++) {
          if (times[i] < a || times[i] > b) continue;
          const next = Math.min(times[i + 1] ?? times[i] + 0.1, b);
          lines.push(`file 'frames-${tag}/f${String(i).padStart(5, '0')}.jpg'\nduration ${Math.max(0.01, next - times[i]).toFixed(3)}`);
          last = i;
        }
      }
      if (last < 0) return '';
      writeFileSync(join(VIDEO, `frames-${tag}.txt`), `${lines.join('\n')}\nfile 'frames-${tag}/f${String(last).padStart(5, '0')}.jpg'\n`);
      const film = resolve(VIDEO, `progression-${tag}.mp4`);
      execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `frames-${tag}.txt`, '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2,fps=30', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '22', film], { cwd: VIDEO });
      rmSync(frames, { recursive: true, force: true });
      rmSync(join(VIDEO, `frames-${tag}.txt`), { force: true });
      return film;
    },
  };
}

// A software WebGL runner can spend seconds on one frame; a GPU keeps Playwright's 30 s. --slow scales the software
// budget only (ci.yml: --slow 3), as onboarding-check and the sibling checks do.
const SHOT_TIMEOUT = SOFTWARE ? 240000 * SLOW : 30000;
const shotErrors = [];
// Evidence only: every check reads the page's own state, never the PNG, so a failed still is recorded and the walk
// carries on.
const shot = async (name) => {
  if (!SHOTS) return;
  try {
    await page.screenshot({ path: resolve(SHOTS, `${tag}-${name}.png`), timeout: SHOT_TIMEOUT });
  } catch (e) {
    const why = String(e?.message || e).split('\n')[0];
    shotErrors.push(`${name}: ${why}`);
    console.log(`INFO screenshot ${name}: ${why}`);
  }
};
const appState = () => page.evaluate(() => window.__unkneel?.ctx?.app?.getState?.());
const waitState = (list, timeout = 120000) => page.waitForFunction((l) => l.includes(window.__unkneel?.ctx?.app?.getState?.()), list, { timeout: timeout * SLOW, polling: 100 });
const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent || '', sel);

let rec = null;
try {
  // The DOM is enough: the app says when it is ready (menu); a loaded laptop can take its time over the assets.
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded', timeout: 60000 * SLOW });
  await waitState(['menu'], 180000);
  await page.waitForFunction(() => (window.__unkneel?.ctx?.game?.getProfile?.()?.challenges || []).length > 0, null, { timeout: 30000 * SLOW });
  // A headless page left in the background may stop producing frames (and with them the HUD's updates).
  await page.bringToFront();
  rec = await recorder();
  await sleep(2200);
  rec?.segment(3);
  const dayline = await text('.sh-home__dayline');
  // timeLeftLabel (shell/model.js) drops zero units: under an hour to the reset it reads "41m", not "0h 41m".
  check('Home: the CHALLENGES tile says what is left today and when new ones come', /^1 left · (?:\d+h \d+m|\d+m)$/.test(dayline), dayline);
  const pull = await text('.sh-home__pulltext');
  check('Home: the next unlock pull names the reward and the XP to it', pull.startsWith('150 XP to Crimson camo') && pull.endsWith('Rising next'), pull);
  await shot('home');
  await sleep(3000);
  await page.click('[data-id="challenges"]');
  await page.waitForSelector('.sh-chl__set', { timeout: 15000 * SLOW });
  await sleep(500);
  check('Challenges: the daily set row', (await text('.sh-chl__set .sh-chl__xp')) === '+1,000 XP');
  await shot('challenges');
  await page.keyboard.press('Escape');
  await sleep(400);

  // ------------------------------------------------------------ the match ---
  await page.click('[data-id="play"]');
  await waitState(['live'], 180000);
  const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
  const room = server.rooms.get(code);
  for (let i = 0; i < 200 && room?.match?.phase !== PHASE.LIVE; i++) await sleep(100);
  const match = room.match;
  const human = [...match.players.values()].find((p) => !p.brain && p.room.conn?.identity?.guestId === guestId);
  check('the match: the guest plays it, with its live XP from its row', !!human && !!human.liveXp && human.liveXp.said === 17, human?.liveXp ? JSON.stringify(human.liveXp) : 'none');
  // The 120 s that make the match count (the first-3 rule then pays it in full, and says so live).
  match.liveStartedAt -= 125000;
  for (const p of match.players.values()) p.joinedAt -= 125000;
  // Kept on its feet for the camera: the bots stand at ease (a still player is a target), and any harm is healed.
  for (const p of match.players.values()) if (p.brain) p.brain = IDLE_BRAIN;
  const heal = setInterval(() => {
    if (human.hasEntity && human.state.alive) human.state.health = 100;
  }, 100);
  // After the pre-round.
  await sleep(6500);
  // The lane's log, kept by the page itself: every class change of the stamp and the toast with its title and
  // the frame clock, so a moment the script polls late is still seen in order.
  await page.evaluate(() => {
    window.__lane = [];
    const note = (el) => {
      if (!(el instanceof Element) || !el.matches('.hud-lvl, .hud-ptoast')) return;
      window.__lane.push({ cls: el.className, title: el.querySelector('.hud-ptoast__title, .hud-lvl__n')?.textContent || '', frame: window.__unkneel.ctx.debug.frame.now, wall: Date.now(), pt: performance.now() });
    };
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'attributes') note(m.target);
        else for (const n of m.addedNodes) if (n instanceof Element) [n, ...n.querySelectorAll('.hud-lvl, .hud-ptoast')].forEach(note);
      }
    }).observe(document.getElementById('layer-hud'), { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    // The longest wall-clock stretch with no new frame, from here on: the HUD times its lane by frames.
    window.__stall = 0;
    let lastFrame = window.__unkneel.ctx.debug.frame.now;
    let lastAt = performance.now();
    setInterval(() => {
      const f = window.__unkneel.ctx.debug.frame.now;
      const t = performance.now();
      if (f !== lastFrame) {
        lastFrame = f;
        lastAt = t;
      } else window.__stall = Math.max(window.__stall, t - lastAt);
    }, 50);
  });
  // debug.frame.now is the rAF timestamp of the last rendered frame (client/src/core/debug.js beginFrame), so
  // (b - a) / ms is the share of the window frame timestamps spanned, not a frame count: over a window shorter
  // than one software frame it reads 0 whenever no frame lands in it, which says the sample was short, not that
  // the run was starved. On software the window is therefore the stall floor, and the bar is that the clock moved.
  // frame.frame counts beginFrame's frames, so the same window's span over its count is the page's frame period:
  // the software hold window is built from it, one period per quantized end, with no second sampler of its own.
  const frameRate = async (ms) => {
    const read = () => page.evaluate(() => ({ now: window.__unkneel.ctx.debug.frame.now, n: window.__unkneel.ctx.debug.frame.frame }));
    const a = await read();
    await sleep(ms);
    const b = await read();
    return { fed: (b.now - a.now) / ms, period: b.n > a.n ? (b.now - a.now) / (b.n - a.n) : 0 };
  };
  const { fed, period } = await frameRate(FEED_MS);
  if (SOFTWARE ? fed <= 0 : fed < 0.5) invalid(`the page made frames for ${Math.round(fed * 100)}% of ${FEED_MS} ms: a starved run, not evidence`);
  // A period the sample could not measure (never after fed > 0: the clock only moves with a frame) falls back to a
  // static window wide enough for a software frame of a second.
  if (SOFTWARE) HELD_MS = period > 0 ? Math.min(Math.round(200 * SLOW + 2 * period), HELD_CAP_MS) : Math.max(200 * SLOW, 1600);
  // Starvation is relative to the measured period, so one missed software frame (2p) is not called a stall; the
  // floor keeps the old margin when the run is fast, and the cap bounds what a wild period can excuse.
  if (SOFTWARE && period > 0) STALL_MS = Math.min(Math.max(700 * SLOW, 3 * period), STALL_CAP_MS);
  const lane = () => page.evaluate(() => window.__lane);
  const laneHas = (re, title) => page.waitForFunction(([r, t]) => window.__lane.some((e) => new RegExp(r).test(e.cls) && (!t || e.title === t)), [re, title], { timeout: 12000 * SLOW });
  // A teammate's death is nobody's kill in a mode with teams (server/scoring.js killPlayer nulls the killer on
  // state.team === state.team, CONTRACT 6.4b), so a kill of one pays no XP and the stamp could never come: the
  // target is an enemy of the guest there, the same field the server's gate reads (match.mode.hasTeams, state.team).
  const target = () => {
    const bots = [...match.players.values()].filter((p) => p.brain && p.hasEntity && p.state.alive);
    return match.mode.hasTeams ? bots.find((p) => p.state.team !== human.state.team) || null : bots[0] || null;
  };
  const kill = () => {
    const v = target();
    if (v) killPlayer(match, v, human.id, 'kr7', false, human.state.x, human.state.y + 1.5, human.state.z);
  };
  const kills0 = human.score.kills;
  kill();
  await sleep(1200);
  if (PREVIEW) await page.evaluate(() => window.__unkneel.exec('audio.trace', 'on'));
  const closeHud = rec?.open();
  kill();
  // Both kills must be the guest's before the lane is waited on: one the server does not credit leaves the XP
  // short of level 18, and that is a failed run here, not a 36 s wait on a stamp that cannot come.
  const landed = human.score.kills - kills0;
  check('the match: both kills are the guest\'s, so its XP crosses level 18', landed === 2, `${landed} credited, liveXp ${JSON.stringify(human.liveXp)}`);
  if (landed !== 2) throw new Error('the kills did not land: no level stamp can come');
  await laneHas('hud-lvl.*is-active', '18');
  check('HUD: the level stamp says the level and what it unlocks', (await text('.hud-lvl__n')) === '18' && (await text('.hud-lvl__unlock')) === 'Crimson camo unlocked', `${await text('.hud-lvl__n')} / ${await text('.hud-lvl__unlock')}`);
  const box = await page.evaluate(() => {
    const r = document.querySelector('.hud-lvl').getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight };
  });
  const cx = box.w / 2;
  const cy = box.h / 2;
  check('HUD: the stamp is clear of the crosshair', !(box.left <= cx && box.right >= cx && box.top <= cy && box.bottom >= cy), JSON.stringify(box));
  await laneHas('hud-ptoast.*is-active', 'Challenge complete');
  await laneHas('hud-ptoast.*is-set.*is-active|hud-ptoast.*is-active.*is-set');
  check('HUD: the Daily set beat says the bonus', (await text('.hud-ptoast__count')) === '+1,000 XP');
  // Until the set beat has left the lane.
  await page.waitForFunction(() => window.__lane.some((e) => /hud-ptoast/.test(e.cls) && /is-set/.test(e.cls) && !/is-active/.test(e.cls)), null, { timeout: 12000 * SLOW });
  closeHud?.(0.2);
  // In order, from the page's own log: the stamp, then the challenge, then the set; never the toast under the stamp.
  const log = await lane();
  const at = (pred) => log.findIndex(pred);
  const iStamp = at((e) => /hud-lvl/.test(e.cls) && /is-active/.test(e.cls));
  const iDone = at((e) => /hud-ptoast/.test(e.cls) && /is-active/.test(e.cls) && e.title === 'Challenge complete');
  const iSet = at((e) => /hud-ptoast/.test(e.cls) && /is-set/.test(e.cls) && /is-active/.test(e.cls));
  check('HUD: the lane in order: stamp, then the challenge, then the set', iStamp >= 0 && iStamp < iDone && iDone < iSet, `${iStamp} < ${iDone} < ${iSet}`);
  // Never a toast on screen while the stamp holds the lane: between the stamp's in and out, no toast active but yielding.
  const iStampOut = log.findIndex((e, i) => i > iStamp && /hud-lvl/.test(e.cls) && !/is-active/.test(e.cls));
  const under = log.slice(iStamp, iStampOut).some((e) => /hud-ptoast/.test(e.cls) && /is-active/.test(e.cls) && !/is-yield/.test(e.cls));
  check('HUD: no toast under the stamp', iStampOut > iStamp && !under);
  // How long each held the lane, in the page's own frame time: the stamp 1.5 s, the challenge 2.4 s, the set 3.2 s.
  const iSetOut = log.findIndex((e, i) => i > iSet && /hud-ptoast/.test(e.cls) && /is-set/.test(e.cls) && !/is-active/.test(e.cls));
  // Post-lane re-sample (item 15): a period spike after the pre-lane sample must not leave the hold
  // window built from the smaller pre-lane period alone; use max(pre, post), caps unchanged.
  if (SOFTWARE) {
    const post = await frameRate(FEED_MS);
    let peak = Math.max(period, post.period);
    if (peak > 0) {
      let uncapped = Math.round(200 * SLOW + 2 * peak);
      // One frame period of quantization per hold end: once the uncapped window reaches the cap, the capped
      // window is narrower than the quantization it must absorb. Exit 2 cannot express that here (the CI leg
      // fails on any nonzero code), so re-sample once and judge with min(peak, retry) at the same cap: a
      // transient spike retries away, a sustained starved period still fails the check below honestly.
      if (uncapped >= HELD_CAP_MS) {
        const retry = await frameRate(FEED_MS);
        console.log(`INFO hold window cap-bound (peak ${Math.round(peak)} ms, uncapped ${uncapped} ms vs cap ${HELD_CAP_MS} ms), re-sampled period ${Math.round(retry.period)} ms`);
        peak = Math.min(peak, retry.period);
        uncapped = Math.round(200 * SLOW + 2 * peak);
      }
      HELD_MS = Math.min(uncapped, HELD_CAP_MS);
      STALL_MS = Math.min(Math.max(700 * SLOW, 3 * peak), STALL_CAP_MS);
    }
  }
  const held = [log[iStampOut].frame - log[iStamp].frame, log[iSet].frame - log[iDone].frame, iSetOut > 0 ? log[iSetOut].frame - log[iSet].frame : -1].map(Math.round);
  check('HUD: the stamp, the challenge and the set each hold the lane their time', Math.abs(held[0] - 1500) < HELD_MS && Math.abs(held[1] - 2400) < HELD_MS && Math.abs(held[2] - 3200) < HELD_MS, `${held.join(' / ')} ms, ±${HELD_MS}`);
  // The stills: the frame the screencast drew half a second into each (its entrance done), whatever this script's lag.
  if (rec && PREVIEW) rec.preview.segs.push([log[iStamp].pt - 1300, log[iStampOut].pt + 450]);
  rec?.still('levelup', log[iStamp].wall + 500);
  rec?.still('challenge', log[iDone].wall + 500);
  rec?.still('daily-set', log[iSet].wall + 600);
  const stall = await page.evaluate(() => window.__stall);
  if (stall > STALL_MS) invalid(`the page made no frame for ${Math.round(stall)} ms during the lane: a starved run, not evidence`);
  clearInterval(heal);

  // ------------------------------------------------------------ the Debrief ---
  await sleep(1500);
  endMatchNow(match, 200);
  await waitState(['postmatch'], 30000);
  rec?.segment(8.6);
  await page.waitForSelector('.sh-rv', { timeout: 15000 * SLOW });
  await sleep(1400);
  await shot('debrief-fill');
  await page.waitForFunction(() => document.querySelector('.sh-post')?.dataset.phase === 'rest', null, { timeout: 8000 * SLOW });
  await sleep(900);
  check('Debrief: the reveal shows the Crimson camo on the gun', (await text('.sh-rv__name')) === 'Crimson' && (await text('.sh-rv__more')) === 'Camo');
  check('Debrief: LEVEL UP', await page.evaluate(() => document.querySelector('.sh-post').classList.contains('is-levelup')));
  await shot('debrief');
  await page.click('.sh-rv__equip');
  await page.waitForFunction(() => document.querySelector('.sh-rv__equip')?.textContent === 'Equipped', null, { timeout: 8000 * SLOW });
  if (rec && PREVIEW) {
    const [postAt, eqAt] = await page.evaluate(() => [window.__stateAt.postmatch, performance.now()]);
    await sleep(1600);
    rec.preview.segs.push([postAt + 150, eqAt + 1200]);
    rec.preview.trace = await page.evaluate(() => {
      const tr = window.__unkneel.exec('audio.trace', 'off') || [];
      const bufs = [];
      const index = new Map();
      const events = tr.map((e) => {
        let k = index.get(e.buffer);
        if (k === undefined) {
          k = bufs.length;
          index.set(e.buffer, k);
          const b = e.buffer;
          const ch = b.numberOfChannels;
          const data = Array.from({ length: ch }, (_, c) => b.getChannelData(c));
          const pcm = new Int16Array(b.length * ch);
          for (let i = 0; i < b.length; i++) for (let c = 0; c < ch; c++) {
            const v = Math.max(-1, Math.min(1, data[c][i]));
            pcm[i * ch + c] = v < 0 ? v * 0x8000 : v * 0x7fff;
          }
          const bytes = new Uint8Array(pcm.buffer);
          let str = '';
          for (let i = 0; i < bytes.length; i += 0x8000) str += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          bufs.push({ sr: b.sampleRate, ch, b64: btoa(str) });
        }
        return { id: e.id, at: e.at, gain: e.gain, rate: e.rate, bus: e.bus, buf: k };
      });
      return { events, bufs };
    });
  }
  await sleep(500);
  check('EQUIP: the server wears it for the next match', JSON.parse(JSON.stringify(store.getProfile(row.id).equipped)).camo === 'crimson');
  await shot('debrief-equipped');
  // ------------------------------------------------------------ Profile: Prestige ---
  // Back on Home, the Profile panel at level 19: the Prestige line is offered only at level 100
  // (panelProfile.js paint), so it must be hidden here (the gate proof). Then the guest row is
  // seeded to level 100 and accounts.pushProfile sends S2C.PROFILE over the live socket (the same
  // profile push as any progress write); the open panel repaints on EV.PROFILE, the line shows,
  // and a real press POSTs /api/auth/prestige; the server writes prestige 1 and pushes the
  // profile, and the panel repaints to label and who-line "Prestige 1".
  await page.click('.sh-post__leave', { timeout: 60000 * SLOW });
  await waitState(['menu'], 30000);
  await page.waitForSelector('[data-id="profile"]', { state: 'visible', timeout: 15000 * SLOW });
  await sleep(600);
  await page.click('[data-id="profile"]', { timeout: 60000 * SLOW });
  await page.waitForFunction(() => window.__unkneel?.ctx?.shell?.getPanel?.() === 'profile', null, { timeout: 15000 * SLOW });
  await page.waitForSelector('.sh-prof__col', { state: 'visible', timeout: 15000 * SLOW });
  await sleep(900);
  const lowLevel = await page.evaluate((max) => {
    const btn = document.querySelector('.sh-prof__prestige');
    return { level: window.__unkneel?.ctx?.game?.getProfile?.()?.level ?? null, max, hidden: !btn || btn.hidden || btn.offsetParent === null };
  }, LEVEL_MAX);
  check(`Profile: at level ${lowLevel.level} (below ${LEVEL_MAX}) the Prestige line is hidden`, lowLevel.level !== null && lowLevel.level < LEVEL_MAX && lowLevel.hidden, JSON.stringify(lowLevel));
  store.updateProfile(row.id, { xp: totalXpFor(LEVEL_MAX) });
  accounts.pushProfile(row.id);
  await page.waitForFunction(() => {
    const btn = document.querySelector('.sh-prof__prestige');
    return !!btn && !btn.hidden && btn.offsetParent !== null;
  }, null, { timeout: 15000 * SLOW, polling: 100 });
  const offered = await page.evaluate(() => ({
    level: window.__unkneel?.ctx?.game?.getProfile?.()?.level ?? null,
    label: (document.querySelector('.sh-prof__prestige .sh-vi__label')?.textContent || '').trim(),
    who: (document.querySelector('.sh-prof__who')?.textContent || '').trim(),
  }));
  check('Profile: at level 100 the Prestige line shows, labelled Prestige, with no count in the who-line yet', offered.level === LEVEL_MAX && offered.label === 'Prestige' && !/Prestige \d/.test(offered.who), JSON.stringify(offered));
  await sleep(900);
  await shot('profile-prestige-available');
  await page.click('.sh-prof__prestige', { timeout: 60000 * SLOW });
  await page.waitForFunction(() => {
    const btn = document.querySelector('.sh-prof__prestige');
    return !!btn && !btn.hidden && btn.offsetParent !== null && (btn.querySelector('.sh-vi__label')?.textContent || '').trim() === 'Prestige 1';
  }, null, { timeout: 15000 * SLOW, polling: 100 });
  const prestiged = await page.evaluate(() => ({
    label: (document.querySelector('.sh-prof__prestige .sh-vi__label')?.textContent || '').trim(),
    who: (document.querySelector('.sh-prof__who')?.textContent || '').trim(),
    level: window.__unkneel?.ctx?.game?.getProfile?.()?.level ?? null,
  }));
  check('Profile: the Prestige press POSTs and re-renders: label and who-line read Prestige 1 at level 100', prestiged.label === 'Prestige 1' && /(^| · )Prestige 1( · |$)/.test(prestiged.who) && prestiged.level === LEVEL_MAX, JSON.stringify(prestiged));
  const stored = store.getProfile(row.id);
  check('Profile: the server row is the authority: prestige 1, XP untouched at level 100', stored.prestige === 1 && stored.xp === totalXpFor(LEVEL_MAX), `prestige ${stored.prestige}, xp ${stored.xp}`);
  await sleep(900);
  await shot('profile-prestige-1');
  await sleep(400);
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  if (!(err instanceof InvalidRun)) check('the walk ran', false, err && err.stack ? err.stack : String(err));
  // What the lane did, and whether the page was starved of frames meanwhile.
  const diag = await page.evaluate(() => ({ lane: window.__lane || null, stall: window.__stall ?? null, steps: window.__steps || [] })).catch(() => null);
  if (consoleLines.length) console.log(`  console:\n    ${consoleLines.slice(-12).join('\n    ')}`);
  if (diag) {
    console.log(`  steps:\n    ${diag.steps.join('\n    ')}`);
    console.log(`  lane log: ${JSON.stringify(diag.lane)}`);
    if (diag.stall > STALL_MS) {
      console.log(`INVALID  the page made no frame for ${Math.round(diag.stall)} ms: a starved run, not evidence`);
      process.exitCode = 2;
    }
  }
  await shot('failure');
} finally {
  const film = rec ? await rec.stop().catch((e) => `(video failed: ${e.message})`) : '';
  if (film) console.log(`video: ${film}`);
  await browser.close();
  await server.close?.();
  accounts.close?.();
  rmSync(data, { recursive: true, force: true });
}
const failed = results.filter((r) => !r).length;
const shotNote = shotErrors.length ? `, ${shotErrors.length} screenshot(s) failed (${shotErrors.slice(0, 3).join(' | ').slice(0, 300)})` : '';
console.log(`${results.length - failed}/${results.length} checks passed${shotNote}`);
process.exit(process.exitCode || (failed ? 1 : 0));
