// The sound the player hears (CONTRACT 9.11): the level of the recorded sounds in the real
// mix, and the sound the real game makes at the speaker.
//
//   node tools/sfx-check.mjs [--mode=level|live|both] [--port=3143] [--ids=a,b,c] [--out=.shots/sfx] [--slow N]
//
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): scales the live mode's waits on the page - the
// load, the app coming up, the audio commands registering. ci.yml's sfx row pins --slow 3, and the tool
// defaults to 3 on software (a GPU, and an explicit --slow, are unchanged). The audio polls and the
// measurement dwells stay wall-clock: the context's state and the recordings' load are not frames, and a
// fixed window is the measurement.
//
// --mode=level: every recorded file is decoded and rendered through the real graph (the bus,
// the compressor, the limiter, the safety clip, the master) at the default settings: the level
// that reaches the speaker. It fails when a sound under the bar is one nobody can hear, and
// when the loudest is over the ceiling (the safety clip would have to work).
//
// --mode=live: the game itself in a headless Chrome. Each sound is played through the engine
// own path (the audio.play command) and the master output is measured with an analyser tapped
// into the graph: the level the speaker would get. The music is muted for the measure
// (volMusic 0), so only the sound under test is on the meter.
//
// It serves this checkout own files (the level mode imports the client modules as they are;
// the live mode runs the built client, or the dev server when there is no build).
// Never port 3000 (the live game) or 3100 (the preview).
import { flag, flagEq } from './lib/argv.mjs';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync, existsSync } from 'node:fs';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';

const args = process.argv.slice(2);
const arg = (name, def) => flagEq(args, name, def);
const MODE = arg('mode', 'level');
const PORT_BASE = Number(arg('port', 3143));
if (PORT_BASE === 3000 || PORT_BASE === 3100 || PORT_BASE === 3099) throw new Error('never 3000 (the live game) or 3100 (the preview)');
/** A software WebGL runner draws the boot's frames in seconds: the waits on the page scale there. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
/** --slow N; ci.yml's sfx row pins --slow 3, and software defaults to 3 (a GPU, and an explicit --slow, are unchanged). */
const _s = Number(flag(args, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, arg('out', '.shots/sfx'));
const SR = 48000;
/** The volume settings a fresh install has (client/src/core/settings.js). */
const DEFAULTS = { volMaster: 0.8, volEffects: 1, volAmbience: 0.7, volMusic: 0.35, volUi: 0.8, muted: false };
/** Under this at the speaker a transient is not heard at all. */
const MIN_PEAK_DB = -34;
/** Over this the safety clip has to work: the mix is too hot. */
const MAX_PEAK_DB = -1.5;
/** One sound of every family a player hears in a fight. */
const IDS = (arg('ids', '') || [
  'shot:kr7', 'shot:longbow', 'distant:kr7', 'step:concrete', 'step:metal',
  'impact:stone', 'impact:metal', 'hit:marker', 'hit:head', 'hit:kill',
  'ui:click', 'ui:hover', 'ui:confirm', 'gear', 'mag_in:rifle', 'release:rifle',
  'bolt:close', 'cycle:pump', 'crack', 'whizz', 'ricochet', 'land_thud',
  'body_fall', 'jump', 'breath', 'shell:rifle:metal', 'explosion:frag',
  'sting:match_start', 'sting:victory',
].join(',')).split(',').map((s) => s.trim()).filter(Boolean);
mkdirSync(OUT, { recursive: true });

/** The catalogue: which sounds the game has, and the family (the category) of each. */
const CATALOGUE = new Map(buildCatalogue().map((e) => [e.id, e.cat]));
/** The sounds under test: the ones the game has and that have a recording. */
const ITEMS = [];
const MISSING = [];
for (const id of IDS) {
  const cat = CATALOGUE.get(id);
  const file = SAMPLE_FILES[id] && SAMPLE_FILES[id].files[0];
  if (!cat || !file) { MISSING.push(id + (cat ? ' (no recording)' : ' (not a sound id of the game)')); continue; }
  ITEMS.push({ id, cat, file });
}

const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
const fixed = (v, n = 1) => (Number.isFinite(v) ? v.toFixed(n) : String(v));

// ------------------------------------------------------------------ the level page ----
// The real modules, imported as they are: the graph, the mix table and the weapon levels.
const PAGE = `<!doctype html><meta charset="utf-8"><title>sfx level</title>
<script type="module">
import { createGraph } from '/client/src/audio/graph.js';
import { BUSES, busVolume, masterVolume, CATEGORY, weaponMix } from '/client/src/audio/mix.js';
const SR = 48000;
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
/** The channels of a buffer (a recording may be mono). */
function channels(buf) {
  const out = [];
  for (let c = 0; c < buf.numberOfChannels; c++) out.push(buf.getChannelData(c));
  return out;
}
/**
 * The sound through the real graph. The reverb in or out, and the compressor as the game
 * has it or wide open (the threshold below its lowest signal, so it does not act): the stage
 * that tells a crushed transient from a quiet one.
 */
const LEAD = 0.3;
/** The channels of a render, without the lead-in before the sound started. */
function after(chans, lead) {
  const n = Math.round(lead * SR);
  return chans.map((c) => c.subarray(Math.min(n, c.length)));
}
async function render(buffer, c, g, volumes, len, reverb, comp) {
  const oac = new OfflineAudioContext(2, Math.ceil((LEAD + len) * SR), SR);
  const graph = createGraph(oac, { reverb: reverb });
  if (!comp) { graph.comp.threshold.value = -60; graph.comp.ratio.value = 1; }
  const busGains = { body: busVolume('weapons', volumes) };
  for (const b of BUSES) busGains[b] = busVolume(b, volumes);
  graph.prime(masterVolume(volumes), busGains, 0);
  const idx = graph.start(buffer, c.bus, LEAD, g, 1, 22000, c.send, c.prio, false, 0, 0, 0, 0, null, null);
  if (idx < 0) return null;
  const rendered = await oac.startRendering();
  return level(after(channels(rendered), LEAD));
}
/** The same file at the same gain, with the master and the trim but none of the dynamics. */
async function bare(buffer, g, volumes, len) {
  const oac = new OfflineAudioContext(2, Math.ceil((LEAD + len) * SR), SR);
  const gain = oac.createGain();
  gain.gain.value = g * masterVolume(volumes) * 0.9;
  const src = oac.createBufferSource();
  src.buffer = buffer;
  src.connect(gain);
  gain.connect(oac.destination);
  src.start(LEAD);
  const rendered = await oac.startRendering();
  return level(after(channels(rendered), LEAD));
}
window.__levels = async ({ items, volumes }) => {
  const out = {};
  for (const it of items) {
    const c = CATEGORY[it.cat];
    if (!c) { out[it.id] = { error: 'no category ' + it.cat }; continue; }
    const res = await fetch('/client/public/audio/' + it.file + '.webm');
    if (!res.ok) { out[it.id] = { error: 'fetch ' + res.status }; continue; }
    const bytes = await res.arrayBuffer();
    const probe = new OfflineAudioContext(2, 1, SR);
    let decoded = null;
    try { decoded = await probe.decodeAudioData(bytes.slice(0)); } catch (err) { out[it.id] = { error: 'decode: ' + err.message }; continue; }
    const own = level(channels(decoded));
    const len = Math.max(0.2, decoded.duration);
    // the level the sound is played at: a shot at its own weapon level, the rest at the category level
    const w = it.cat === 'shot' ? weaponMix(it.id.split(':')[1]) : null;
    const g = w ? w.level : c.gain;
    const full = await render(decoded, c, g, volumes, len, true, true);
    const dry = await render(decoded, c, g, volumes, len, false, true);
    const open = await render(decoded, c, g, volumes, len, false, false);
    const plain = await bare(decoded, g, volumes, len);
    out[it.id] = { cat: it.cat, bus: c.bus, gain: g, file: own, out: full, dry, open, bare: plain };
  }
  return out;
};
window.__ready = true;
</script>`;

const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.bin': 'application/octet-stream', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.webm': 'audio/webm' };
/** The checkout over http: the client modules and the audio files. */
function serveFiles() {
  const PORT = PORT_BASE;
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:' + PORT);
    if (url.pathname === '/' || url.pathname === '/sfx.html') {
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

/** The built client (dist/): what a player gets. */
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

// --------------------------------------------------------------------- the level mode ----
async function levelMode() {
  const PORT = PORT_BASE;
  if (!ITEMS.length) {
    console.log('FAIL: none of the ids asked for is a sound of the game');
    return 1;
  }
  const server = serveFiles();
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ['--headless=new', '--mute-audio', ...glArgs()] });
  const report = { volumes: DEFAULTS, items: {} };
  let failed = false;
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log('[pageerror] ' + e.message));
    // The level page draws no frames (an offline render of each file): these waits are module load and a
    // render, and they scale too so a software runner's cold module load is not cut short.
    await page.goto('http://127.0.0.1:' + PORT + '/sfx.html', { waitUntil: 'load', timeout: waitMs(60000) });
    await page.waitForFunction('window.__ready === true', null, { timeout: waitMs(30000) });
    const levels = await page.evaluate((o) => window.__levels(o), { items: ITEMS, volumes: DEFAULTS });
    console.log('the volumes of a fresh install: ' + JSON.stringify(DEFAULTS));
    console.log('id                     file RMS / peak      at the speaker RMS / peak    attenuation');
    for (const it of ITEMS) {
      const m = levels[it.id];
      if (!m || m.error) { console.log(it.id.padEnd(22) + ' ERROR ' + (m ? m.error : 'no measurement')); failed = true; continue; }
      const att = db(m.out.rms) - db(m.file.rms);
      report.items[it.id] = { cat: m.cat, bus: m.bus, gain: m.gain, fileRms: +db(m.file.rms).toFixed(2), filePeak: +db(m.file.peak).toFixed(2), outRms: +db(m.out.rms).toFixed(2), outPeak: +db(m.out.peak).toFixed(2), attenuation: +att.toFixed(2) };
      console.log(it.id.padEnd(22) + (fixed(db(m.file.rms)) + ' / ' + fixed(db(m.file.peak))).padEnd(22) + (fixed(db(m.out.rms)) + ' / ' + fixed(db(m.out.peak))).padEnd(24) + fixed(att) + ' dB' + '   bare ' + fixed(db(m.bare.peak)) + '  open ' + fixed(db(m.open.peak)) + '  comp ' + fixed(db(m.dry.peak)));
      const peak = db(m.out.peak);
      if (peak < MIN_PEAK_DB) { console.log('  FAIL: ' + it.id + ' is ' + fixed(peak) + ' dBFS at the speaker: under ' + MIN_PEAK_DB + ' dBFS nobody hears it'); failed = true; }
      if (peak > MAX_PEAK_DB) { console.log('  FAIL: ' + it.id + ' is ' + fixed(peak) + ' dBFS at the speaker: over ' + MAX_PEAK_DB + ' dBFS the safety clip is working'); failed = true; }
    }
  } finally {
    await browser.close();
    server.close();
  }
  await writeFile(join(OUT, 'sfx-level.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(failed ? 'FAIL: a sound is not at the level a player can hear' : 'PASS: every sound is at the level a player can hear');
  return failed ? 1 : 0;
}

// ---------------------------------------------------------------------- the live mode ----
async function liveMode() {
  const PORT = PORT_BASE + 1;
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
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ['--headless=new', ...glArgs(), '--autoplay-policy=no-user-gesture-required', '--window-size=1280,760'] });
  const report = { items: {}, floor: null };
  let failed = false;
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', (e) => console.log('[pageerror] ' + e.message));
    // the analyser tapped into the graph (what reaches the speaker), and the music muted for the measure
    await page.addInitScript(() => {
      try { localStorage.setItem('unkneel.settings.v1', JSON.stringify({ _v: 8, volMusic: 0 })); } catch (e) { /* no storage */ }
      window.__meter = null;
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
      window.__sample = async (ms) => {
        const an = window.__meter;
        if (!an) return null;
        const buf = new Float32Array(an.fftSize);
        let sq = 0, peak = 0, n = 0;
        const until = performance.now() + ms;
        while (performance.now() < until) {
          an.getFloatTimeDomainData(buf);
          for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > peak) peak = a; sq += buf[i] * buf[i]; n++; }
          await new Promise((r) => setTimeout(r, 25));
        }
        return { rms: Math.sqrt(sq / Math.max(1, n)), peak, samples: n };
      };
    });
    await page.goto('http://127.0.0.1:' + PORT + '/?debug=1', { waitUntil: 'load', timeout: waitMs(180000) });
    await page.waitForFunction(() => !!window.__unkneel, null, { timeout: waitMs(240000), polling: 250 });
    // the audio module registers its commands when it starts: wait for them
    await page.waitForFunction(() => { try { window.__unkneel.exec('audio.stats'); return true; } catch (e) { return false; } }, null, { timeout: waitMs(240000), polling: 500 });
    // the sound is unlocked without a click (the browser is allowed to start audio on its own)
    await page.evaluate(() => window.__unkneel.exec('audio.unlock'));
    // The context's running state and the recordings' load are wall-clock, not frames: the polls below
    // stay raw, and so do the __sample dwells (a fixed window is the measurement).
    let running = false;
    for (let i = 0; i < 30 && !running; i++) {
      await page.waitForTimeout(500);
      running = await page.evaluate(() => { try { return !!window.__unkneel.exec('audio.stats').running; } catch (e) { return false; } });
    }
    if (!running) { console.log('  FAIL: the sound never started (the context is not running)'); failed = true; }
    // every recording is loaded before the measure: a sound without its file is silent
    let loaded = null;
    for (let i = 0; i < 180; i++) {
      loaded = await page.evaluate(() => { try { return window.__unkneel.exec('audio.stats').samples; } catch (e) { return null; } });
      if (loaded && loaded.total > 0 && loaded.ready + loaded.failed >= loaded.total) break;
      await page.waitForTimeout(1000);
    }
    console.log('the recordings: ' + (loaded ? JSON.stringify(loaded) : 'none'));
    if (loaded && loaded.failed > 0) { console.log('  FAIL: ' + loaded.failed + ' recordings did not load'); failed = true; }
    const floor = await page.evaluate(() => window.__sample(1500));
    report.floor = floor ? { rms: +db(floor.rms).toFixed(2), peak: +db(floor.peak).toFixed(2) } : null;
    console.log('the floor (nothing playing): ' + fixed(db(floor ? floor.rms : 0)) + ' dBFS RMS, ' + fixed(db(floor ? floor.peak : 0)) + ' dBFS peak');
    for (const it of ITEMS) {
      const m = await page.evaluate(async (id) => {
        try { window.__unkneel.exec('audio.play', id); } catch (e) { return { error: String(e && e.message) }; }
        return await window.__sample(1500);
      }, it.id);
      if (!m || m.error) { console.log(it.id.padEnd(22) + ' ERROR ' + (m ? m.error : 'no measurement')); failed = true; continue; }
      const peak = db(m.peak);
      const rms = db(m.rms);
      report.items[it.id] = { rms: +rms.toFixed(2), peak: +peak.toFixed(2) };
      console.log(it.id.padEnd(22) + fixed(rms) + ' dBFS RMS, ' + fixed(peak) + ' dBFS peak');
      if (peak < MIN_PEAK_DB) { console.log('  FAIL: ' + it.id + ' is ' + fixed(peak) + ' dBFS at the speaker: under ' + MIN_PEAK_DB + ' dBFS nobody hears it'); failed = true; }
      if (peak > MAX_PEAK_DB) { console.log('  FAIL: ' + it.id + ' is ' + fixed(peak) + ' dBFS at the speaker: over ' + MAX_PEAK_DB + ' dBFS the safety clip is working'); failed = true; }
    }
  } finally {
    await browser.close();
    if (vite) await vite.close();
    if (server) server.close();
  }
  await writeFile(join(OUT, 'sfx-live.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(failed ? 'FAIL: a sound is not at the level a player can hear' : 'PASS: every sound is at the level a player can hear');
  return failed ? 1 : 0;
}

let code = 0;
if (MISSING.length) console.log('not measured (no recording or not a sound of the game): ' + MISSING.join(', '));
if (MODE === 'level' || MODE === 'both') code |= await levelMode();
if (MODE === 'live' || MODE === 'both') code |= await liveMode();
process.exit(code);
