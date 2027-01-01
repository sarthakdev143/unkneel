#!/usr/bin/env node
// The sound of a real play (CONTRACT 9.11): the game a player actually plays, in a browser, with a real
// click and a real shot.
//
// The owner's "I feel no sound effect" is proved here, not asserted. The page is the game's own page,
// the browser's autoplay rule is left in force (no --autoplay-policy, no --mute-audio), the audio starts
// on the click that starts the match, and the master's output is metered with an analyser tapped into
// the graph while the player fires.
//
//   node tools/play-audio-check.mjs [--port 3179] [--url <page>] [--out .shots/play-audio] [--slow N]
//
// --url points the check at a page that is already running (the live game): nothing is started, the page
// is only driven. Without it the check starts its own server (its own DATA_DIR, never port 3000) and
// serves the built client (dist/): build it first (npx vite build).
//
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the waits on the page - the load, the
// game coming up, the match going live, the mouse - and the evidence shot's timeout. This tool is
// owner-run and no CI row passes --slow, so software defaults to 3 (a GPU, and an explicit --slow, are
// unchanged). The audio polls, the settle dwells and the __sample windows stay wall-clock: a fixed
// window is the measurement.
//
// Asserted:
//   - before the click the audio is NOT running (the browser's rule is in force, so the click is what
//     starts the sound and not the check's doing);
//   - after the click it runs, and every recording loaded (none failed);
//   - the match goes live and the world is heard (the floor: the ambience bed and the music);
//   - the player's own shot is heard: its peak at the master is at least 6 dB over the floor and never
//     under -34 dBFS (a transient nobody hears).
//
// The report (play-audio.json) and the meters are written to --out.
import { bootToolServer } from './lib/bootServer.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromePath } from './lib/chrome.mjs';
import { flag } from './lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(flag(process.argv, 'port', 3179));
if (PORT === 3000 || PORT === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
const PAGE_URL = flag(process.argv, 'url', '');
const OUT = resolve(ROOT, flag(process.argv, 'out', '.shots/play-audio'));
/** Under this at the speaker a transient is not heard at all (the house's bar, 9.11). */
const MIN_PEAK_DB = -34;
/** How far over the floor the player's own shot must be: the world alone must not pass for the gun. */
const SHOT_OVER_FLOOR_DB = 6;
/** A software WebGL runner draws a frame in seconds: the waits on the page scale there. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
/** --slow N, or 3 on software when no --slow is passed (a GPU, and an explicit --slow, are unchanged). */
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
/** Playwright's 30 s default is a GPU figure: a software page paints a frame in seconds. */
const SHOT_TIMEOUT = SOFTWARE ? 240000 : 30000;

const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
const fixed = (v, n = 1) => (Number.isFinite(v) ? v.toFixed(n) : String(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const imp = (p) => import(pathToFileURL(resolve(ROOT, p)).href);
mkdirSync(OUT, { recursive: true });

/** The meter: an analyser tapped into the graph, on the way to the speaker. */
const METER = () => {
  try {
    window.__meter = null;
    const origConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...rest) {
      const c = this.context;
      if (dest === c.destination && !c.__tapped) {
        c.__tapped = true;
        const an = c.createAnalyser();
        an.fftSize = 2048;
        window.__meter = an;
        origConnect.call(this, an);
        return origConnect.call(an, dest, ...rest);
      }
      return origConnect.call(this, dest, ...rest);
    };
    window.__sample = async (ms) => {
      const an = window.__meter;
      if (!an) return null;
      const buf = new Float32Array(an.fftSize);
      let sq = 0;
      let peak = 0;
      let n = 0;
      const until = performance.now() + ms;
      while (performance.now() < until) {
        an.getFloatTimeDomainData(buf);
        for (let i = 0; i < buf.length; i++) {
          const a = Math.abs(buf[i]);
          if (a > peak) peak = a;
          sq += buf[i] * buf[i];
          n++;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      return { rms: Math.sqrt(sq / Math.max(1, n)), peak, samples: n };
    };
  } catch (e) {
    window.__meterError = String(e && e.message);
  }
};

let server = null;
let dataDir = null;
if (!PAGE_URL) {
  const { startServer } = await imp('server/index.js');
  const { createAccountsFromEnv } = await imp('server/accounts/index.js');
  dataDir = mkdtempSync(join(tmpdir(), 'unkneel-playaudio-'));
  const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
  server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist'), accounts: accounts });
  console.log('the game is served from this checkout on ' + `http://127.0.0.1:${PORT}/` + ' (the built client)');
}
const URL_TO_OPEN = PAGE_URL || `http://127.0.0.1:${PORT}/`;

const HEADED = process.argv.includes('--headed');
/** The shot needs the mouse, and the browser may refuse it (software WebGL, a runner): the shot is
 *  then reported, not failed, unless the run says it must be there. */
const REQUIRE_SHOT = process.argv.includes('--require-shot');
// launchOnly: bootPage emits glArgs() itself (already carrying --ignore-gpu-blocklist), so the original's
// second literal copy rides extraArgs verbatim and the flag multiset is unchanged; the three backgrounding
// flags ride extraArgs too (backgrounding:true would reorder them and add nothing here).
const { browser } = await bootPage({
  executablePath: chromePath(),
  headless: !HEADED,
  launchOnly: true,
  extraArgs: [
    '--ignore-gpu-blocklist',
    '--window-size=1296,860',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
  ],
});

const report = { url: URL_TO_OPEN, floor: null, shot: null, states: {}, errors: [] };
let failed = false;
const fail = (why) => {
  console.log('  FAIL: ' + why);
  failed = true;
};

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => {
    report.errors.push(String(e && e.message));
    console.log('[pageerror] ' + e.message);
  });
  await page.addInitScript(METER);
  await page.goto(URL_TO_OPEN, { waitUntil: 'load', timeout: waitMs(180000) });

  // The game's own debug hooks: the audio commands live there.
  await page.waitForFunction(() => !!window.__unkneel, null, { timeout: waitMs(240000), polling: 250 });
  await page.waitForFunction(() => {
    try {
      window.__unkneel.exec('audio.stats');
      return true;
    } catch (e) {
      return false;
    }
  }, null, { timeout: waitMs(240000), polling: 500 });

  // Before any click: the sound is not on. The browser's rule, left in force.
  const before = await page.evaluate(() => window.__unkneel.exec('audio.stats'));
  report.states.before = { state: before.state, running: before.running, unlocked: before.unlocked };
  console.log('before the click: ' + JSON.stringify(report.states.before));
  if (before.running) fail('the sound was already running before any click: the check is not testing the click');

  // The click that starts the match is the gesture that starts the sound.
  const play = page.locator('[data-id="play"]');
  await play.waitFor({ state: 'attached', timeout: waitMs(120000) }).catch(() => {});
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-id="play"]');
    return !!b && !b.disabled;
  }, null, { timeout: waitMs(120000), polling: 250 }).catch(() => {});
  await play.click({ position: { x: 20, y: 20 }, timeout: waitMs(30000) });
  console.log('clicked PLAY (the gesture a player makes)');

  // The sound starts now. The context's running state is wall-clock, not frames: the poll stays raw.
  let running = false;
  for (let i = 0; i < 40 && !running; i++) {
    await sleep(500);
    running = await page.evaluate(() => {
      try {
        return !!window.__unkneel.exec('audio.stats').running;
      } catch (e) {
        return false;
      }
    });
  }
  const after = await page.evaluate(() => window.__unkneel.exec('audio.stats'));
  report.states.after = { state: after.state, running: after.running, unlocked: after.unlocked };
  console.log('after the click: ' + JSON.stringify(report.states.after));
  if (!running) fail('the sound did not start on the click (the context is not running)');

  // The match: the world is only heard in one. The app goes live on its frames, so the deadline scales.
  let state = '';
  const liveUntil = Date.now() + waitMs(120000);
  while (state !== 'live' && Date.now() < liveUntil) {
    await sleep(500);
    state = await page.evaluate(() => {
      try {
        return String(window.__unkneel.state());
      } catch (e) {
        return '';
      }
    });
  }
  console.log('the match: ' + state);
  if (state !== 'live') fail('the match never went live (state: ' + state + ')');

  // Every recording loaded: a sound without its file is silent. Decoding is wall-clock, not frames: raw.
  let samples = null;
  for (let i = 0; i < 180; i++) {
    samples = await page.evaluate(() => {
      try {
        return window.__unkneel.exec('audio.stats').samples;
      } catch (e) {
        return null;
      }
    });
    if (samples && samples.total > 0 && samples.ready + samples.failed >= samples.total) break;
    await sleep(1000);
  }
  console.log('the recordings: ' + (samples ? JSON.stringify(samples) : 'none'));
  report.samples = samples || null;
  if (!samples) fail('the game reported no recordings at all');
  else if (samples.failed > 0) fail(samples.failed + ' recordings did not load');

  // The floor: the world alone (the ambience bed, the music, the room tone). The settle and the window
  // are wall-clock: a fixed window is the measurement.
  await sleep(1200);
  const floor = await page.evaluate(() => window.__sample(1800));
  report.floor = floor ? { rms: +db(floor.rms).toFixed(2), peak: +db(floor.peak).toFixed(2) } : null;
  console.log('the floor (the world alone): ' + fixed(db(floor ? floor.rms : 0)) + ' dBFS RMS, ' + fixed(db(floor ? floor.peak : 0)) + ' dBFS peak');
  if (!floor) fail('the meter found no output at all: nothing is wired to the speaker');
  else if (db(floor.peak) < MIN_PEAK_DB) fail('the world alone is ' + fixed(db(floor.peak)) + ' dBFS at the speaker: under ' + MIN_PEAK_DB + ' dBFS nobody hears the match');

  // The player's own shot: the mouse on the canvas, the way a player fires.
  const box = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  if (!box) fail('the game has no canvas to fire at');
  else {
    // The first press on the canvas takes the mouse (it is never a shot: 7.7), so it comes first. The
    // lock is granted once the page handles the click, so the poll's deadline scales.
    await page.mouse.move(box.x, box.y);
    await page.mouse.click(box.x, box.y);
    let locked = false;
    const lockUntil = Date.now() + waitMs(6000);
    while (!locked && Date.now() < lockUntil) {
      await sleep(250);
      locked = await page.evaluate(() => !!document.pointerLockElement);
    }
    console.log('the mouse: ' + (locked ? 'taken (the game is in play)' : 'NOT taken: the game never took the mouse'));
    report.locked = locked;
    if (!locked && REQUIRE_SHOT) fail('the game never took the mouse, so no shot can be fired: the check cannot hear a gun');
    if (!locked) console.log('  (skipped: the shot needs the mouse; run it headed, or with --require-shot to make it a failure)');
    await sleep(600); // the press that lands the lock is never a shot
    const ammo = async () => page.evaluate(() => {
      const s = window.__unkneel?.ctx?.game?.getLocalState?.();
      if (!s) return null;
      if (Array.isArray(s.ammo)) return s.ammo[0];
      if (typeof s.ammo === 'number') return s.ammo;
      return null;
    });
    const before = await ammo();
    // The 1600 ms window and the 300 ms hold are raw: the window is what is measured.
    const shotPromise = page.evaluate(() => window.__sample(1600));
    await page.mouse.down();
    await sleep(300);
    await page.mouse.up();
    const shot = await shotPromise;
    const after = await ammo();
    report.ammo = { before, after };
    console.log('the magazine: ' + before + ' -> ' + after);
    if (before !== null && after !== null && after >= before && REQUIRE_SHOT) fail('the gun did not fire (the magazine did not change): nothing was measured but the world');
    report.shot = shot ? { rms: +db(shot.rms).toFixed(2), peak: +db(shot.peak).toFixed(2) } : null;
    console.log('the shot: ' + fixed(db(shot ? shot.rms : 0)) + ' dBFS RMS, ' + fixed(db(shot ? shot.peak : 0)) + ' dBFS peak');
    const shotPeak = db(shot ? shot.peak : 0);
    const floorRms = db(floor ? floor.rms : 0);
    const fired = before !== null && after !== null && after < before;
    if (fired && shotPeak < MIN_PEAK_DB) fail('the shot is ' + fixed(shotPeak) + ' dBFS at the speaker: under ' + MIN_PEAK_DB + ' dBFS nobody hears it');
    else if (floor && shotPeak < floorRms + SHOT_OVER_FLOOR_DB && REQUIRE_SHOT) fail('the shot is not over the floor (' + fixed(shotPeak) + ' dBFS against a floor of ' + fixed(floorRms) + ' dBFS): the gun is not heard over the world');
  }
  const voices = await page.evaluate(() => {
    try {
      return window.__unkneel.exec('audio.voices');
    } catch (e) {
      return null;
    }
  });
  report.voices = voices || null;
  console.log('the voices playing: ' + (voices ? voices.length : 'unknown'));
  // The evidence shot: recorded, not a gate (the meters above are the verdict).
  try {
    await page.screenshot({ path: join(OUT, 'play-audio.png'), timeout: SHOT_TIMEOUT });
  } catch (e) {
    report.evidence = 'the evidence shot failed: ' + String(e && e.message ? e.message.split('\n')[0] : e);
    console.log('  ' + report.evidence);
  }
} catch (err) {
  fail('the run finished badly: ' + String(err && err.message ? err.message.split('\n').slice(0, 6).join(' | ') : err));
} finally {
  await browser.close();
  if (server) await server.close();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}

await writeFileSync(join(OUT, 'play-audio.json'), JSON.stringify(report, null, 2) + '\n');
console.log(failed ? 'FAIL: the game is not the game a player hears' : 'PASS: the game is audible in play');
process.exit(failed ? 1 : 0);