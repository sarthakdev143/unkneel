#!/usr/bin/env node
// Dev only: drives client/src/audio/dev/harness.html in headless Chromium and
// saves what the ENGINE outputs (buses, panners, reverb, compressor, limiter,
// rendered by an OfflineAudioContext) as WAV files.
//
//   PORT=4210 VITE_PORT=4211 npx vite --port 4211 --strictPort &
//   node client/src/audio/dev/render.mjs [--url=http://localhost:4211] [--out=.shots/audio/wet] <spec> ...
//
// spec:  <sound id>            the sound as the game plays it (shot:<weapon> = shot + tail)
//        <sound id>@<metres>   heard from that distance
//        <sound id>+in         listener indoors
//        scene:<name>          a scene of offline.js (burst:kr7, remote:kr7:80, steps:gravel, reload:kr7:empty, firefight);
//                              the line printed for it ends with what the voice allocator did
//        all                   every sound id once
// --max=1 renders with every volume slider at 100% (clipping check); --dry=1 bypasses the engine graph.

import { chromium } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { writeWav, fileName } from './wav.mjs';

function findChrome() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const root = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(root)) {
    const dirs = readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = join(root, d, sub);
        if (existsSync(p)) return p;
      }
    }
  }
  for (const p of ['/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome']) if (existsSync(p)) return p;
  throw new Error('No Chromium binary found; set CHROME_BIN');
}

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
let specs = args.filter((a) => !a.startsWith('--'));
const base = flags.url || `http://localhost:${process.env.VITE_PORT || 4211}`;
const out = resolve(flags.out || '.shots/audio/wet');
const volumes = flags.max === '1' ? { volMaster: 1, volEffects: 1, volAmbience: 1, volUi: 1, muted: false } : undefined;

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
let failed = false;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => {
    failed = true;
    console.log(`[pageerror] ${e.stack || e.message}`);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(`[console.error] ${m.text()}`);
  });
  await page.goto(`${base}/src/audio/dev/harness.html`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__audio && window.__audio.ready', null, { timeout: 60000 });
  // The Vite dev server reloads the page whenever a file it imports is saved
  // (other owners work in the same tree): wait for the harness again and retry.
  const call = async (method, name, opts) => {
    for (let attempt = 0; ; attempt++) {
      try {
        await page.waitForFunction('window.__audio && window.__audio.ready', null, { timeout: 60000 });
        return await page.evaluate(([m, s, o]) => window.__audio[m](s, o), [method, name, opts]);
      } catch (err) {
        if (attempt >= 4 || !/context was destroyed|navigation|Target closed/i.test(String(err && err.message))) throw err;
        await page.waitForTimeout(1500);
      }
    }
  };
  if (specs.includes('all')) specs = await page.evaluate('window.__audio.ids');
  for (const spec of specs) {
    let r;
    let name = fileName(spec);
    if (spec.startsWith('scene:')) {
      const indoor = spec.endsWith('+in');
      const scene = spec.slice(6).replace(/\+in$/, '');
      r = await call('scene', scene, { indoor, volumes });
    } else {
      const indoor = spec.endsWith('+in');
      let id = spec.replace(/\+in$/, '');
      let distance = 0;
      const at = id.lastIndexOf('@');
      if (at > 0) {
        distance = Number(id.slice(at + 1)) || 0;
        id = id.slice(0, at);
      }
      r = await call('sound', id, { distance, indoor, volumes, dry: flags.dry === '1' });
      name = fileName(id) + (distance ? `_${distance}m` : '') + (indoor ? '_in' : '');
    }
    const raw = Buffer.from(r.b64, 'base64');
    const inter = new Float32Array(raw.buffer, raw.byteOffset, r.frames * r.channels);
    const chans = [];
    for (let c = 0; c < r.channels; c++) {
      const x = new Float32Array(r.frames);
      for (let i = 0; i < r.frames; i++) x[i] = inter[i * r.channels + c];
      chans.push(x);
    }
    const path = `${out}/${name}.wav`;
    writeWav(path, chans, r.sampleRate);
    const v = r.voices;
    const alloc = v ? `  voices: ${v.requested} asked, ${v.started} started, ${v.dropped} dropped, ${v.stolen} stolen (${v.stolenLoud} above -30 dBFS), peak ${v.peakVoices}` : '';
    console.log(`${spec.padEnd(28)} ${(r.frames / r.sampleRate).toFixed(2)}s peak ${(20 * Math.log10(Math.max(r.peak, 1e-9))).toFixed(1)} dBFS rms ${(20 * Math.log10(Math.max(r.rms, 1e-9))).toFixed(1)} dB -> ${path}${alloc}`);
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
