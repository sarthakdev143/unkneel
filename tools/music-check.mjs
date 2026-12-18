// The music the player hears (CONTRACT 9.11): the level of the drop-in tracks in the
// real mix, and the music that must actually start in the game.
//
//   node tools/music-check.mjs [--mode=level|live|both] [--port=3141] [--slots=menu,victory] [--slow N]
//
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the live mode's waits on the page -
// the load, the app coming up, the music starting. ci.yml's music row pins --slow 3, and the tool
// defaults to 3 on software (a GPU, and an explicit --slow, are unchanged). The 1 s slot poll and
// the fixed sampling window stay wall-clock: the manifest's arrival is not frames, and a fixed
// window is the measurement.
//
// --mode=level (the default): every track the manifest lists, decoded and rendered
// through the real graph (the music bus, the compressor, the limiter, the safety clip,
// the master) at the default settings: the level that reaches the speaker. It prints
// the level of the file, the level at the speaker and the attenuation between them.
// It fails when the menu music is under the bar: a music the player cannot hear is a
// muted music, whatever the file says.
//
// --mode=live: the game itself in a headless Chrome. A click unlocks the sound, the
// menu music must start (the media element plays) and the master output must carry
// it. The output is measured with an analyser tapped into the graph, so the number
// is what the speaker would get. The play promise is watched too: a blocked play
// (the browser policy) is the difference between a late music and no music.
//
// It serves this checkout's files itself (the level mode imports the client modules as
// they are; the live mode runs the dev server). Never port 3000 (the live game) or
// 3100 (the preview). CI: the numbers are the artifact; the check fails when the
// music is under the bar or does not start.
import { flag, flagEq } from './lib/argv.mjs';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync, existsSync } from 'node:fs';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { scanMusic } from './music.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => flagEq(args, name, def);
const MODE = arg('mode', 'level');
const PORT_BASE = Number(arg('port', 3141));
if (PORT_BASE === 3000 || PORT_BASE === 3100 || PORT_BASE === 3099) throw new Error('never 3000 (the live game) or 3100 (the preview)');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, arg('out', '.shots/music'));
/** The menu music under this at the speaker is music nobody hears (the bar of the check). */
const MIN_RMS_DB = -34;
/**
 * The live measurement's bar: the same music, sampled in short windows over the master output, reads
 * a few dB under the render's figure (a quiet passage of the track). It only has to tell silence
 * from sound: the level mode above is the exact measure.
 */
const MIN_LIVE_RMS_DB = -40;
/** Over this at the speaker the music would fight the effects. */
const MAX_RMS_DB = -20;
const SR = 48000;
/** The volume settings a fresh install has (client/src/core/settings.js): what the level is measured at. */
const DEFAULTS = { volMaster: 0.8, volEffects: 1, volAmbience: 0.7, volMusic: 0.35, volUi: 0.8, muted: false };
// A software WebGL runner draws a frame in seconds, so the waits on the live page scale there. A GPU,
// and the level page (no frames), are unchanged.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
/** --slow N; ci.yml's music row pins --slow 3, and software defaults to 3 (a GPU, and an explicit --slow, are unchanged). */
const _s = Number(flag(args, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
mkdirSync(OUT, { recursive: true });

// ------------------------------------------------------------------ the level page ----
// The real modules, imported as they are: the graph, the mix table and the slot gains.
const PAGE = `<!doctype html><meta charset="utf-8"><title>music level</title>
<script type="module">
import { createGraph } from '/client/src/audio/graph.js';
import { BUSES, busVolume, masterVolume } from '/client/src/audio/mix.js';
import { MUSIC_FILE_GAIN } from '/client/src/audio/musicFiles.js';
const SR = ${SR};
/** RMS and peak of a set of channels. */
function level(chans) {
  let sq = 0, peak = 0, n = 0;
  for (const ch of chans) {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
      sq += ch[i] * ch[i];
      n++;
    }
  }
  return { rms: Math.sqrt(sq / Math.max(1, n)), peak };
}
/** The volume settings a fresh install has (client/src/core/settings.js). */
const DEFAULTS = { volMaster: 0.8, volEffects: 1, volAmbience: 0.7, volMusic: 0.35, volUi: 0.8, muted: false };
window.__levels = async ({ manifest, volumes, seconds }) => {
  const out = {};
  for (const [slot, file] of Object.entries(manifest)) {
    const res = await fetch('/client/public/music/' + file);
    if (!res.ok) { out[slot] = { error: 'fetch ' + res.status }; continue; }
    const bytes = await res.arrayBuffer();
    const probe = new OfflineAudioContext(2, 1, SR);
    let decoded;
    try { decoded = await probe.decodeAudioData(bytes.slice(0)); }
    catch (err) { out[slot] = { error: 'decode: ' + err.message }; continue; }
    const own = level([decoded.getChannelData(0), decoded.getChannelData(1)]);
    const len = Math.max(1, Math.min(decoded.duration, seconds));
    const oac = new OfflineAudioContext(2, Math.ceil(len * SR), SR);
    const graph = createGraph(oac);
    const vol = volumes || DEFAULTS;
    const busGains = { body: busVolume('weapons', vol) };
    for (const b of BUSES) busGains[b] = busVolume(b, vol);
    graph.prime(masterVolume(vol), busGains, 0);
    const src = oac.createBufferSource();
    src.buffer = decoded;
    const gain = oac.createGain();
    gain.gain.value = MUSIC_FILE_GAIN[slot] ?? 0.4;
    src.connect(gain);
    gain.connect(graph.buses.music);
    src.start(0);
    const rendered = await oac.startRendering();
    out[slot] = {
      file: own,
      out: level([rendered.getChannelData(0), rendered.getChannelData(1)]),
      gain: MUSIC_FILE_GAIN[slot] ?? 0.4,
      seconds: decoded.duration,
    };
  }
  return out;
};
window.__ready = true;
</script>`;

const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.bin': 'application/octet-stream', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.webm': 'audio/webm' };
/** The checkout over http: the client modules and the music files. */
function serveFiles() {
  const PORT = PORT_BASE;
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:' + PORT);
    if (url.pathname === '/' || url.pathname === '/music.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE);
      return;
    }
    const path = normalize(join(ROOT, decodeURIComponent(url.pathname)));
    if (!path.startsWith(ROOT) || !/^[\\/](client|shared)[\\/]/.test(path.slice(ROOT.length))) {
      res.writeHead(404);
      res.end();
      return;
    }
    try {
      const body = await readFile(path);
      res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
}

/** The built client (dist/): what a player gets. The dev server is the fallback. */
function serveDist() {
  const dir = resolve(ROOT, 'dist');
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:1');
    const path = normalize(join(dir, decodeURIComponent(url.pathname)));
    if (!path.startsWith(dir)) {
      res.writeHead(404);
      res.end();
      return;
    }
    try {
      const body = await readFile(path);
      res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      // a folder or a missing file: the page itself
      try {
        const body = await readFile(join(dir, 'index.html'));
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end();
      }
    }
  });
}

const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
const fixed = (v, n = 1) => (Number.isFinite(v) ? v.toFixed(n) : String(v));

// --------------------------------------------------------------------- the level mode ----
async function levelMode() {
  const PORT = PORT_BASE;
  const manifest = scanMusic();
  const slots = Object.keys(manifest).filter((k) => k !== 'v' && k !== 'tempo');
  if (!slots.length) {
    console.log('FAIL: no music track is listed in the manifest');
    return 1;
  }
  const server = serveFiles();
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ['--headless=new', '--mute-audio', ...glArgs()] });
  const report = { slots: {}, volumes: null };
  let failed = false;
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log('[pageerror] ' + e.message));
    await page.goto('http://127.0.0.1:' + PORT + '/music.html', { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction('window.__ready === true', null, { timeout: 30000 });
    const levels = await page.evaluate((o) => window.__levels(o), { manifest, volumes: DEFAULTS, seconds: 12 });
    report.volumes = DEFAULTS;
    console.log('the volumes of a fresh install: ' + JSON.stringify(DEFAULTS));
    console.log('slot        file RMS / peak      at the speaker RMS / peak    attenuation');
    for (const slot of slots) {
      const m = levels[slot];
      if (!m || m.error) { console.log(slot.padEnd(10) + ' ERROR ' + (m ? m.error : 'no measurement')); failed = true; continue; }
      const att = db(m.out.rms) - db(m.file.rms);
      report.slots[slot] = { fileRms: +db(m.file.rms).toFixed(2), filePeak: +db(m.file.peak).toFixed(2), outRms: +db(m.out.rms).toFixed(2), outPeak: +db(m.out.peak).toFixed(2), attenuation: +att.toFixed(2), gain: m.gain, seconds: +m.seconds.toFixed(1) };
      console.log(slot.padEnd(10) + (fixed(db(m.file.rms)) + ' / ' + fixed(db(m.file.peak))).padEnd(22) + (fixed(db(m.out.rms)) + ' / ' + fixed(db(m.out.peak))).padEnd(24) + fixed(att) + ' dB');
      if (slot === 'menu') {
        const rms = db(m.out.rms);
        if (rms < MIN_RMS_DB) { console.log('  FAIL: the menu music is ' + fixed(rms) + ' dBFS at the speaker: under ' + MIN_RMS_DB + ' dBFS nobody hears it'); failed = true; }
        if (rms > MAX_RMS_DB) { console.log('  FAIL: the menu music is ' + fixed(rms) + ' dBFS at the speaker: over ' + MAX_RMS_DB + ' dBFS it would fight the effects'); failed = true; }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  await writeFile(join(OUT, 'music-level.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(failed ? 'FAIL: the music is not at the level a player can hear' : 'PASS: every track is at the level a player can hear');
  return failed ? 1 : 0;
}

// ---------------------------------------------------------------------- the live mode ----
async function liveMode() {
  const PORT = PORT_BASE + 1;
  // The built client when it is there (what a player gets), the dev server otherwise.
  const useDist = arg('serve', 'auto') !== 'dev' && existsSync(resolve(ROOT, 'dist', 'index.html'));
  let vite = null;
  let server = null;
  if (useDist) {
    server = serveDist();
    await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  } else {
    const { createServer: createVite } = await import('vite');
    vite = await createVite({ configFile: resolve(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, host: '127.0.0.1' }, logLevel: 'warn' });
    await vite.listen();
  }
  console.log('the game is served from ' + (useDist ? 'the built client (dist/)' : 'the dev server'));
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ['--headless=new', ...glArgs(), '--window-size=1280,760'] });
  const report = {};
  let failed = false;
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', (e) => console.log('[pageerror] ' + e.message));
    // The analyser tapped into the graph (what reaches the speaker) and the media elements.
    await page.addInitScript(() => {
      window.__meter = null;
      window.__media = [];
      window.__playLog = [];
      const origConnect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (dest, ...rest) {
        const ctx = this.context;
        if (dest === ctx.destination && !ctx.__tapped) {
          ctx.__tapped = true;
          const an = ctx.createAnalyser();
          an.fftSize = 2048;
          window.__meter = an;
          origConnect.call(this, an);
          return origConnect.call(an, dest, ...rest);
        }
        return origConnect.call(this, dest, ...rest);
      };
      const origSource = AudioContext.prototype.createMediaElementSource;
      AudioContext.prototype.createMediaElementSource = function (el) {
        window.__media.push(el);
        return origSource.call(this, el);
      };
      const origPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...a) {
        const p = origPlay.apply(this, a);
        if (p && p.then) p.then(() => window.__playLog.push({ ok: true }), (e) => window.__playLog.push({ ok: false, name: e && e.name, message: e && String(e.message || '') }));
        return p;
      };
      window.__sample = async (ms) => {
        const an = window.__meter;
        if (!an) return null;
        const buf = new Float32Array(an.fftSize);
        let sq = 0, peak = 0, n = 0;
        const until = performance.now() + ms;
        while (performance.now() < until) {
          an.getFloatTimeDomainData(buf);
          for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > peak) peak = a; sq += buf[i] * buf[i]; n++; }
          await new Promise((r) => setTimeout(r, 40));
        }
        return { rms: Math.sqrt(sq / Math.max(1, n)), peak, samples: n };
      };
    });
    await page.goto('http://127.0.0.1:' + PORT + '/?debug=1', { waitUntil: 'load', timeout: waitMs(180000) });
    // The app is up when its context is (window.__unkneel): the whole boot can take minutes in
    // software WebGL on a runner, and the music does not wait for the first frame.
    await page.waitForFunction(() => !!window.__unkneel, null, { timeout: waitMs(240000), polling: 250 });
    const state = await page.evaluate(() => window.__unkneel.state());
    console.log('the app is up: ' + state);
    // A click is the gesture that unlocks the sound.
    await page.mouse.click(640, 360);
    // The music starts when the manifest is known and the scene asks for it, which is a frame of the
    // app: the deadline scales with software WebGL, the 1 s poll interval does not.
    let slot = null;
    const until = Date.now() + waitMs(90000);
    while (Date.now() < until && !slot) {
      await page.waitForTimeout(1000);
      slot = await page.evaluate(() => {
        try { return window.__unkneel.exec('audio.stats').musicFile; } catch { return null; }
      });
    }
    // a fixed sampling window is the measurement: wall-clock on any renderer
    const measured = await page.evaluate(() => window.__sample(4000));
    const stats = await page.evaluate(() => {
      let s = null;
      try { s = window.__unkneel.exec('audio.stats'); } catch { s = null; }
      const media = (window.__media || []).map((el) => ({ src: el.currentSrc || el.src, paused: el.paused, currentTime: +el.currentTime.toFixed(2), readyState: el.readyState, error: el.error ? el.error.code : null }));
      return { stats: s, media, plays: window.__playLog || [], meter: !!window.__meter };
    });
    report.state = state;
    report.stats = stats.stats;
    report.media = stats.media;
    report.plays = stats.plays;
    report.measured = measured;
    slot = (stats.stats && stats.stats.musicFile) || slot;
    const rms = measured ? db(measured.rms) : -Infinity;
    const peak = measured ? db(measured.peak) : -Infinity;
    console.log('the music playing: ' + (slot || 'nothing'));
    for (const m of stats.media) console.log('  the element: ' + m.src + ' paused=' + m.paused + ' t=' + m.currentTime + 's ready=' + m.readyState + (m.error ? ' error=' + m.error : ''));
    for (const pl of stats.plays) console.log('  play: ' + (pl.ok ? 'started' : 'refused (' + pl.name + ': ' + pl.message + ')'));
    console.log('the master output: ' + fixed(rms) + ' dBFS RMS, ' + fixed(peak) + ' dBFS peak');
    if (!slot) { console.log('  FAIL: no music track is playing'); failed = true; }
    else if (rms < MIN_LIVE_RMS_DB) { console.log('  FAIL: the music is ' + fixed(rms) + ' dBFS at the speaker: under ' + MIN_LIVE_RMS_DB + ' dBFS nobody hears it'); failed = true; }
    const el = stats.media[0];
    if (el && el.paused) { console.log('  FAIL: the music element is paused'); failed = true; }
    const refused = stats.plays.filter((x) => !x.ok);
    if (refused.length) { console.log('  FAIL: the browser refused to play the music'); failed = true; }
  } finally {
    await browser.close();
    if (vite) await vite.close();
    if (server) server.close();
  }
  await writeFile(join(OUT, 'music-live.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(failed ? 'FAIL: the music does not play at a level a player can hear' : 'PASS: the music plays at a level a player can hear');
  return failed ? 1 : 0;
}

let code = 0;
if (MODE === 'level' || MODE === 'both') code |= await levelMode();
if (MODE === 'live' || MODE === 'both') code |= await liveMode();
process.exit(code);
