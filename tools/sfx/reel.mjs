// The rec-world listening reel: each scene of client/src/audio/dev/reel.js rendered through the real engine
// twice, today's sounds (the world synthesised) then the world's recordings, one after the other with a title
// card, into one video. Both halves pass through the same graph at the default volumes; each scene's pair
// gets one gain (to -18 LUFS integrated over both halves, ffmpeg loudnorm measured, under -1.5 dBTP), the same
// for A and B, so a quiet scene (far fire, a bed) is heard and the comparison stays fair.
//
//   node tools/sfx/reel.mjs --out <dir> [--port 4219]
//
// Starts a Vite dev server on --port (never 3000), drives the audio harness in Chrome ($CHROME, or the
// system Chrome on Windows), writes <dir>/reel.wav, <dir>/reel.mp4 and the halves as WAVs. Needs ffmpeg.

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { chromePath } from '../lib/chrome.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (name, d) => {
  const i = args.indexOf(name);
  const v = args[i + 1];
  // A token starting '--' is the next flag, not this one's value (tools/lib/argv.mjs flag()).
  return i >= 0 && v !== undefined && !v.startsWith('--') ? v : d;
};
const OUT = resolve(opt('--out', 'out/reel'));
const PORT = Number(opt('--port', 4219));
if (PORT === 3000) throw new Error('port 3000 is the live game');
mkdirSync(OUT, { recursive: true });

/** [scene, title]: in the order the reel plays them. */
const SEGMENTS = [
  ['impacts', 'IMPACTS: stone, metal, wood, glass, dirt'],
  ['nearmiss', 'NEAR MISS: crack and whizz, then the report'],
  ['frags', 'FRAG: 10 m, then 250 m'],
  ['distant', 'DISTANT FIRE: rifle burst 160 m, shotgun 150 m, sniper 230 m'],
  ['harbour', 'AMBIENCE: the harbour (Drydock, Railyard)'],
  ['desert', 'AMBIENCE: the desert (Sandhaven)'],
  ['lowhealth', 'LOW HEALTH: heartbeat, breath, gasp'],
];
const GAP = 0.5;
const SR = 48000;

async function waitFor(url, ms) {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() - t0 > ms) throw new Error(`${url} did not answer`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

const vite = spawn(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
let browser = null;
try {
  const base = `http://localhost:${PORT}`;
  await waitFor(`${base}/src/audio/dev/harness.html`, 90000);
  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.goto(`${base}/src/audio/dev/harness.html`, { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction('window.__audio && window.__audio.ready', null, { timeout: 90000 });
  /** @type {Array<{title: string, label: string, chans: Float32Array[]}>} */
  const parts = [];
  for (const [scene, title] of SEGMENTS) {
    for (const recorded of [false, true]) {
      const r = await page.evaluate(([s, rec]) => window.__audio.reel(s, { recorded: rec }), [scene, recorded]);
      const raw = Buffer.from(r.b64, 'base64');
      const inter = new Float32Array(raw.buffer, raw.byteOffset, r.frames * r.channels);
      const chans = [0, 1].map((c) => {
        const x = new Float32Array(r.frames);
        for (let i = 0; i < r.frames; i++) x[i] = inter[i * r.channels + Math.min(c, r.channels - 1)];
        return x;
      });
      parts.push({ title, label: recorded ? 'B   RECORDED (this branch)' : 'A   TODAY (synthesised)', chans });
      console.log(`${scene.padEnd(10)} ${recorded ? 'recorded' : 'today   '} ${(r.frames / SR).toFixed(2)} s peak ${(20 * Math.log10(Math.max(r.peak, 1e-9))).toFixed(1)} dBFS`);
    }
  }
  // one gain per scene pair, the same for its A and its B
  const writeWav16 = (file, L, R) => {
    const n = L.length;
    const b = Buffer.alloc(44 + n * 4);
    b.write('RIFF', 0);
    b.writeUInt32LE(36 + n * 4, 4);
    b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20);
    b.writeUInt16LE(2, 22);
    b.writeUInt32LE(SR, 24);
    b.writeUInt32LE(SR * 4, 28);
    b.writeUInt16LE(4, 32);
    b.writeUInt16LE(16, 34);
    b.write('data', 36);
    b.writeUInt32LE(n * 4, 40);
    for (let i = 0; i < n; i++) {
      b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(L[i] * 32767))), 44 + i * 4);
      b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(R[i] * 32767))), 46 + i * 4);
    }
    writeFileSync(file, b);
  };
  const measure = (file) => {
    const m = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'loudnorm=I=-18:TP=-1.5:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' });
    return JSON.parse(m.stderr.slice(m.stderr.lastIndexOf('{'), m.stderr.lastIndexOf('}') + 1));
  };
  const pairGains = [];
  for (let k = 0; k < parts.length; k += 2) {
    const [a, b] = [parts[k], parts[k + 1]];
    const L2 = new Float32Array(a.chans[0].length + b.chans[0].length);
    const R2 = new Float32Array(L2.length);
    L2.set(a.chans[0], 0);
    L2.set(b.chans[0], a.chans[0].length);
    R2.set(a.chans[1], 0);
    R2.set(b.chans[1], a.chans[0].length);
    const tmpWav = join(OUT, `pair-${k / 2}.wav`);
    writeWav16(tmpWav, L2, R2);
    const j = measure(tmpWav);
    const g = Math.min(-18 - Number(j.input_i), -1.5 - Number(j.input_tp));
    const lin = 10 ** (g / 20);
    for (const p of [a, b]) for (const c of p.chans) for (let i = 0; i < c.length; i++) c[i] *= lin;
    pairGains.push({ scene: a.title, gainDb: +g.toFixed(2), integrated: j.input_i, truePeak: j.input_tp });
    console.log(`${a.title.slice(0, 40).padEnd(40)} pair gain ${g.toFixed(1)} dB (integrated ${j.input_i} LUFS, true peak ${j.input_tp} dBTP)`);
  }
  // one track: the parts with a gap between them, and the card times
  const gap = Math.round(GAP * SR);
  const total = parts.reduce((n, p) => n + p.chans[0].length + gap, gap);
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  const cards = [];
  let at = gap;
  for (const p of parts) {
    L.set(p.chans[0], at);
    R.set(p.chans[1], at);
    cards.push({ from: (at - gap / 2) / SR, to: (at + p.chans[0].length + gap / 2) / SR, title: p.title, label: p.label });
    at += p.chans[0].length + gap;
  }
  const wav = join(OUT, 'reel-raw.wav');
  writeWav16(wav, L, R);
  // the pairs carry their gains: the reel itself is left as it is
  const json = measure(wav);
  const gain = 0;
  console.log(`reel ${(total / SR).toFixed(1)} s, integrated ${json.input_i} LUFS, true peak ${json.input_tp} dBTP`);
  const font = process.platform === 'win32' ? 'C\\:/Windows/Fonts/arialbd.ttf' : '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
  // the cards' words go through text files: no filtergraph escaping to get wrong
  const cardFile = (name, text) => {
    const f = join(OUT, `card-${name}.txt`);
    writeFileSync(f, text);
    return f.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '$1\\:');
  };
  const draw = cards.flatMap((c, i) => {
    const when = `enable='between(t,${c.from.toFixed(3)},${c.to.toFixed(3)})'`;
    return [
      `drawtext=fontfile='${font}':textfile='${cardFile(`${i}a`, c.title)}':fontcolor=0xE8E6E1:fontsize=34:x=(w-text_w)/2:y=h/2-60:${when}`,
      `drawtext=fontfile='${font}':textfile='${cardFile(`${i}b`, c.label)}':fontcolor=${c.label.startsWith('B') ? '0xC9A66B' : '0x8FA3B0'}:fontsize=46:x=(w-text_w)/2:y=h/2+10:${when}`,
    ];
  });
  draw.push(`drawtext=fontfile='${font}':textfile='${cardFile('foot', 'UNKNEEL  rec-world  A/B: A today, B recorded')}':fontcolor=0x5A6470:fontsize=22:x=40:y=h-50`);
  const mp4 = join(OUT, 'reel.mp4');
  const v = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x0D0F12:s=1280x720:r=24:d=${(total / SR).toFixed(3)}`, '-i', wav,
    '-vf', draw.join(','), '-af', `volume=${gain.toFixed(2)}dB`, '-c:v', 'libx264', '-preset', 'medium', '-tune', 'stillimage', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', mp4], { encoding: 'utf8' });
  if (v.status !== 0) throw new Error(v.stderr);
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-af', `volume=${gain.toFixed(2)}dB`, join(OUT, 'reel.wav')]);
  writeFileSync(join(OUT, 'reel.json'), JSON.stringify({ seconds: total / SR, pairGains, loudness: json, cards }, null, 1));
  console.log(`${mp4} ${existsSync(mp4) ? 'written' : 'MISSING'}`);
} finally {
  if (browser) await browser.close();
  vite.kill();
}
