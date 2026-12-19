// Gun feel (CONTRACT 7.6): what Heavy does to the local shot's sound, measured in the engine itself.
// One local shot of each gun, each of its three recorded variants, rendered by the real audio graph
// (player, strip, reverb, compressor, limiter, safety clip) in an OfflineAudioContext of a headless
// Chrome, at the default volumes, Current then Heavy with the same random seed. Per gun:
//   under 150 Hz    share of the energy below 150 Hz (the whole render, its tail included), Current -> Heavy
//   150-300 Hz      the band's energy, Heavy over Current (dB), and its share of the whole
//   first 100 ms    the share under 150 Hz in the first 100 ms
//   peak            the sample peak at the output (dBFS), Heavy minus Current (the worst variant)
//   momentary       the loudest 400 ms (K-weighted, BS.1770), Heavy minus Current (the worst variant)
// The pass bar: under 150 Hz at least 15%, 150-300 Hz up 3 dB or more, the momentary peak within
// +1 dB, and no clipping: the output under the safety curve's knee (0.85) in both. The sample peak is
// shown, not judged: a thump of any useful size adds to a light gun's own peaks (P9: about +3 dB).
// --probe: each recorded file's peak and onset; --spectrum: energy by band; --peaks: where the peaks fall.
// --sustained: a 2 s KR-7 burst and 2 s of P9 taps (every 150 ms), Current and Heavy: the shared
// compressor's gain reduction and the level of a footstep at 1.0 s heard through it (bar: Heavy ducks it
// at most 1.5 dB more than Current).
//   node tools/gunfeel-audio.mjs [--port=3174] [--guns=kr7,warden] [--json=<file>] [--low='{"kr7":{"hz":65,"amp":0.5,"body":6}}'] [--voice='{"warden":{"tailMul":1.3,"rate":1.0}}']
// It serves this checkout's files itself (no Vite, no game server). Never port 3000 (the live game).
import { flagEq } from './lib/argv.mjs';
import { chromePath } from './lib/chrome.mjs';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const args = process.argv.slice(2);
const arg = (name, def) => flagEq(args, name, def);
const PORT = Number(arg('port', 3174));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOW = arg('low', '');
const VOICE = arg('voice', '');
const JSON_OUT = arg('json', '');
// The Chrome: $CHROME (CI: the runner's), else $CHROME_BIN when set, else chromePath's own default
// (the system Chrome on Windows, Playwright's own elsewhere).
const CHROME = chromePath(process.env.CHROME_BIN || undefined);

const PAGE = `<!doctype html><meta charset="utf-8"><title>gun feel audio</title><script type="module">
import { createBank } from '/client/src/audio/bank.js';
import { createSamples } from '/client/src/audio/samples.js';
import { renderOffline } from '/client/src/audio/offline.js';
import { GUN_VOICE } from '/client/src/audio/mix.js';
import { WEAPONS } from '/shared/weapons.js';
const WEAPONS_GAP = { kr7: WEAPONS.kr7.fireInterval };
const SR = 48000;
const fft = (re, im) => {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    const wr = Math.cos(a);
    const wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
};
/** Energy by band of channels x[c] from sample a to b: {low: < 150, body: 150-300, all}. */
const EDGES = [100, 150, 200, 250, 300, 400, 600, 1000, 2000, 24000];
function bands(chans, a, b) {
  let n = 1;
  while (n < b - a) n <<= 1;
  const out = { low: 0, body: 0, all: 0, bins: EDGES.map(() => 0) };
  for (const ch of chans) {
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = a; i < b; i++) re[i - a] = ch[i];
    fft(re, im);
    for (let k = 1; k < n / 2; k++) {
      const f = (k * SR) / n;
      const e = 2 * (re[k] * re[k] + im[k] * im[k]);
      out.all += e;
      if (f < 150) out.low += e;
      else if (f < 300) out.body += e;
      for (let j = 0; j < EDGES.length; j++) if (f < EDGES[j]) { out.bins[j] += e; break; }
    }
  }
  return out;
}
/** BS.1770 K-weighting at 48 kHz (the two standard biquads). */
function kWeight(x) {
  const st = [[1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585], [1, -2, 1, -1.99004745483398, 0.99007225036621]];
  let y = x;
  for (const [b0, b1, b2, a1, a2] of st) {
    const o = new Float64Array(y.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const v = b0 * y[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v;
    }
    y = o;
  }
  return y;
}
/** The loudest 400 ms window (10 ms hop), LUFS. */
function momentaryMax(chans) {
  const w = Math.round(0.4 * SR);
  const hop = Math.round(0.01 * SR);
  const k = chans.map(kWeight);
  const sq = k.map((y) => { const c = new Float64Array(y.length + 1); for (let i = 0; i < y.length; i++) c[i + 1] = c[i] + y[i] * y[i]; return c; });
  let best = 0;
  const len = chans[0].length;
  for (let s = 0; s + w <= len; s += hop) {
    let ms = 0;
    for (const c of sq) ms += (c[s + w] - c[s]) / w;
    best = Math.max(best, ms);
  }
  return -0.691 + 10 * Math.log10(best || 1e-12);
}
const db = (v) => 10 * Math.log10(v);
window.__run = async ({ guns, low, voice }) => {
  if (voice) for (const id of Object.keys(voice)) if (!WEAPONS[id]) throw new Error('voice: unknown gun "' + id + '"');
  const bank = createBank({ useWorker: false });
  const decoder = new OfflineAudioContext(1, 1, SR);
  const samples = createSamples({ ac: decoder, bank, base: '/client/public/audio/', canPlayType: (t) => new Audio().canPlayType(t) });
  await samples.load(guns.map((g) => 'shot:' + g));
  const out = {};
  for (const id of guns) {
    const rec = bank.get('shot:' + id);
    if (!rec.sampled) throw new Error(id + ': the recorded files did not load');
    const res = { current: [], heavy: [] };
    for (let v = 0; v < rec.variants; v++) {
      for (const feel of ['current', 'heavy']) {
        const pick = bank.pickVariant;
        bank.pickVariant = (r, x) => (r === rec ? v : pick(r, x));
        const seconds = rec.buffers[v].duration + 0.35 + 2.2;
        const r = await renderOffline({ bank, seconds, seed: 4242, script: ({ player, at }) => {
          if (voice && voice[id]) {
            // weaponMix (mix.js) already baked the gun's GUN_VOICE into mix.level/tail, so an override rescales by ratio; rate/lp are direct fields.
            const v = voice[id];
            const cur = GUN_VOICE[id] || { rate: 1, lp: 22000, gainDb: 0, tailMul: 1 };
            const m = player.weapons[id].mix;
            if (v.tailMul !== undefined) m.tail *= v.tailMul / cur.tailMul;
            if (v.gainDb !== undefined) m.level *= 10 ** ((v.gainDb - cur.gainDb) / 20);
            if (v.rate !== undefined) m.rate = v.rate;
            if (v.lp !== undefined) m.lp = v.lp;
          }
          if (low && low[id]) {
            player.weapons[id].mix.low = { trim: 0, ...low[id] };
            player.weapons[id].low = null;
          }
          at(0.05, (delay) => player.shotLocal(id, delay, feel === 'heavy'));
        } });
        bank.pickVariant = pick;
        const chans = r.channels;
        const len = chans[0].length;
        let peak = 0;
        let peakAt = 0;
        for (const ch of chans) for (let i = 0; i < len; i++) if (Math.abs(ch[i]) > peak) { peak = Math.abs(ch[i]); peakAt = i; }
        const start = Math.round(0.05 * SR);
        res[feel].push({ whole: bands(chans, 0, len), first: bands(chans, start, start + Math.round(0.1 * SR)), peak, peakMs: Math.round(((peakAt - Math.round(0.05 * SR)) / SR) * 10000) / 10, momentary: momentaryMax(chans) });
      }
    }
    const sum = (list, part, k) => list.reduce((n, x) => n + x[part][k], 0);
    const c = res.current;
    const h = res.heavy;
    out[id] = {
      variants: c.length,
      low150: [sum(c, 'whole', 'low') / sum(c, 'whole', 'all'), sum(h, 'whole', 'low') / sum(h, 'whole', 'all')],
      first100low150: [sum(c, 'first', 'low') / sum(c, 'first', 'all'), sum(h, 'first', 'low') / sum(h, 'first', 'all')],
      bodyDb: db(sum(h, 'whole', 'body') / sum(c, 'whole', 'body')),
      bodyShare: [sum(c, 'whole', 'body') / sum(c, 'whole', 'all'), sum(h, 'whole', 'body') / sum(h, 'whole', 'all')],
      first100BodyDb: db(sum(h, 'first', 'body') / sum(c, 'first', 'body')),
      above150Db: db((sum(h, 'whole', 'all') - sum(h, 'whole', 'low')) / (sum(c, 'whole', 'all') - sum(c, 'whole', 'low'))),
      peakDbfs: [20 * Math.log10(Math.max(...c.map((x) => x.peak))), 20 * Math.log10(Math.max(...h.map((x) => x.peak)))],
      peakDelta: Math.max(...c.map((x, i) => 20 * Math.log10(h[i].peak / x.peak))),
      momentary: [Math.max(...c.map((x) => x.momentary)), Math.max(...h.map((x) => x.momentary))],
      momentaryDelta: Math.max(...c.map((x, i) => h[i].momentary - x.momentary)),
      peakMs: [c.map((x) => x.peakMs), h.map((x) => x.peakMs)],
      bins: [c, h].map((list) => { const t = sum(list, "whole", "all"); return EDGES.map((_, j) => list.reduce((n, x) => n + x.whole.bins[j], 0) / t); }),
      maxOut: Math.max(...h.map((x) => x.peak), ...c.map((x) => x.peak)),
    };
  }
  return out;
};
window.__probe = async ({ guns }) => {
  const bank = createBank({ useWorker: false });
  const decoder = new OfflineAudioContext(1, 1, SR);
  const samples = createSamples({ ac: decoder, bank, base: '/client/public/audio/', canPlayType: (t) => new Audio().canPlayType(t) });
  await samples.load(guns.map((g) => 'shot:' + g));
  const out = {};
  for (const id of guns) {
    const rec = bank.get('shot:' + id);
    out[id] = rec.buffers.map((b) => {
      const x = b.getChannelData(0);
      let peak = 0, at = 0, onset = -1;
      for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (onset < 0 && a > 0.01) onset = i; if (a > peak) { peak = a; at = i; } }
      return { ch: b.numberOfChannels, sr: b.sampleRate, ms: Math.round(b.duration * 1000), peak: +peak.toFixed(3), peakMs: +(at / b.sampleRate * 1000).toFixed(1), onsetMs: +(onset / b.sampleRate * 1000).toFixed(1) };
    });
  }
  return out;
};
/**
 * Sustained fire (CONTRACT 7.6 Gun feel): a 2 s KR-7 burst and 2 s of P9 taps every 150 ms, Current
 * and Heavy, each with and without a footstep (concrete, 3 m to the side, at 1.0 s; started on the
 * graph directly, so it draws nothing from the player's random source). The compressor's gain
 * reduction is read 60 times a second; the footstep's level is the RMS of (with - without) over its
 * length: what reaches the ear of it through the same shared compressor.
 */
window.__sustained = async ({ low }) => {
  const bank = createBank({ useWorker: false });
  const decoder = new OfflineAudioContext(1, 1, SR);
  const samples = createSamples({ ac: decoder, bank, base: '/client/public/audio/', canPlayType: (t) => new Audio().canPlayType(t) });
  await samples.load(['shot:kr7', 'shot:p9']);
  const step = bank.get('step:concrete');
  const scenes = { 'kr7 burst': { id: 'kr7', gap: WEAPONS_GAP.kr7 }, 'p9 taps': { id: 'p9', gap: 0.15 } };
  const out = {};
  for (const [name, sc] of Object.entries(scenes)) {
    const res = {};
    for (const feel of ['current', 'heavy']) {
      const run = async (withStep) => {
        const red = [];
        const r = await renderOffline({ bank, seconds: 3, seed: 777, script: ({ player, graph, at }) => {
          if (low && low[sc.id]) {
            player.weapons[sc.id].mix.low = { trim: 0, ...low[sc.id] };
            player.weapons[sc.id].low = null;
          }
          for (let t = 0.02; t < 2; t += sc.gap) at(t, (delay) => player.shotLocal(sc.id, delay, feel === 'heavy'));
          for (let t = 0; t < 2.2; t += 1 / 60) at(t, () => red.push(graph.comp.reduction));
          if (withStep) {
            at(0.95, (delay) => {
              const buf = bank.buffer(step, 0, graph.ac, true);
              graph.start(buf, 'foley', graph.ac.currentTime + delay + 0.05, 0.3, 1, 22000, 0.1, 4, true, 3, 0.1, 0, 0, null);
            });
          }
        } });
        return { chans: r.channels, red, len: Math.round((bank.buffer(step, 0, decoder, true).duration) * SR) };
      };
      const a = await run(true);
      const b = await run(false);
      const from = Math.round(1.0 * SR);
      let sq = 0;
      for (let c = 0; c < 2; c++) for (let i = from; i < from + a.len; i++) { const d = a.chans[c][i] - b.chans[c][i]; sq += d * d; }
      const rms = Math.sqrt(sq / (2 * a.len));
      const red = b.red.slice(1);
      res[feel] = { stepDb: 20 * Math.log10(rms), redMax: Math.min(...red), redMean: red.reduce((n, v) => n + v, 0) / red.length, momentary: momentaryMax(b.chans) };
    }
    out[name] = res;
  }
  return out;
};
window.__ready = true;
</script>`;

const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.webm': 'audio/webm', '.mp3': 'audio/mpeg', '.html': 'text/html' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/' || url.pathname === '/gunfeel.html') {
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
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
// Audio-render harness (headless OfflineAudioContext), no WebGL/GPU flags: fixed 30 s ready wait, no frame waits; --slow inapplicable (ci.yml's gunfeel row passes none).
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/gunfeel.html`);
  await page.waitForFunction('window.__ready === true', null, { timeout: 30000 });
  const guns = arg('guns', 'kr7,vesper,p9,judge,warden,bulwark,longbow,hammer').split(',');
  if (args.includes('--sustained')) {
    if (VOICE) throw new Error('--voice is not applied under --sustained (only __run measures the voice override) — refusing to measure the default voice under an override\'s name');
    const s = await page.evaluate((o) => window.__sustained(o), { low: LOW ? JSON.parse(LOW) : null });
    console.log('scene        feel     compressor reduction max / mean   footstep at 1.0 s   momentary');
    let sustainedOk = true;
    for (const [name, x] of Object.entries(s)) {
      for (const feel of ['current', 'heavy']) {
        const y = x[feel];
        console.log(`${name.padEnd(12)} ${feel.padEnd(8)} ${y.redMax.toFixed(2).padStart(6)} / ${y.redMean.toFixed(2).padStart(6)} dB          ${y.stepDb.toFixed(2).padStart(7)} dB      ${y.momentary.toFixed(2)} LUFS`);
      }
      const duck = x.current.stepDb - x.heavy.stepDb;
      if (duck > 1.5) sustainedOk = false;
      console.log(`${name.padEnd(12)} Heavy ducks the footstep ${duck.toFixed(2)} dB more than Current: ${duck <= 1.5 ? 'PASS' : 'FAIL'} (bar 1.5 dB)`);
    }
    await browser.close();
    server.close();
    process.exit(sustainedOk ? 0 : 1);
  }
  if (args.includes('--probe')) console.log(JSON.stringify(await page.evaluate((o) => window.__probe(o), { guns })));
  const r = await page.evaluate((o) => window.__run(o), { guns, low: LOW ? JSON.parse(LOW) : null, voice: VOICE ? JSON.parse(VOICE) : null });
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const sgn = (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
  console.log('gun      under150 (whole)   first100ms        150-300Hz           above150  peak dBFS (delta)       momentary LUFS (delta)   out');
  let anyFail = false;
  for (const id of guns) {
    const x = r[id];
    const pass = id in { kr7: 1, vesper: 1, p9: 1, judge: 1, warden: 1 }
      ? (x.low150[1] >= 0.15 && x.bodyDb >= 3 && x.momentaryDelta <= 1 && x.maxOut < 0.85 ? 'PASS' : 'FAIL')
      : (Math.abs(x.peakDelta) < 1e-6 && Math.abs(x.bodyDb) < 1e-6 ? 'same' : 'CHANGED');
    if (pass !== 'PASS' && pass !== 'same') anyFail = true;
    console.log(`${id.padEnd(8)} ${pct(x.low150[0]).padStart(6)} -> ${pct(x.low150[1]).padStart(6)}  ${pct(x.first100low150[0]).padStart(6)} -> ${pct(x.first100low150[1]).padStart(6)}  ${sgn(x.bodyDb).padStart(6)} dB (${pct(x.bodyShare[0])} -> ${pct(x.bodyShare[1])})  ${sgn(x.above150Db).padStart(6)} dB  ${x.peakDbfs[0].toFixed(1)} -> ${x.peakDbfs[1].toFixed(1)} (${sgn(x.peakDelta)})  ${x.momentary[0].toFixed(1)} -> ${x.momentary[1].toFixed(1)} (${sgn(x.momentaryDelta)})  ${x.maxOut.toFixed(3)} ${pass}`);
  }
  if (args.includes('--spectrum')) for (const id of guns) for (const k of [0, 1]) console.log(id.padEnd(8), k ? 'heavy  ' : 'current', [100, 150, 200, 250, 300, 400, 600, 1000, 2000, 24000].map((e, j) => '<' + e + ' ' + (r[id].bins[k][j] * 100).toFixed(1) + '%').join('  '));
  if (args.includes('--peaks')) for (const id of guns) console.log(id, 'peak at (ms after the shot) current', r[id].peakMs[0].join(' '), '| heavy', r[id].peakMs[1].join(' '));
  if (JSON_OUT) await writeFile(JSON_OUT, JSON.stringify(r, null, 1));
  process.exitCode = anyFail ? 1 : 0;
} finally {
  await browser.close();
  server.close();
}
