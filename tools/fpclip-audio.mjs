#!/usr/bin/env node
// The sound of a first-person clip (tools/fpclip.mjs): its events.json (the local shots, hits and
// kills at their clip times) rendered through the real audio engine in an OfflineAudioContext (the
// dev harness, client/src/audio/dev/harness.html, __audio.timeline), written as audio.wav and muxed
// into clip-audio.mp4 next to clip.mp4. The harness runs from source, so a Vite dev server of the
// tree whose sound you want must be up:
//   PORT=3111 VITE_PORT=3112 npx vite --port 3112 --strictPort
//   node tools/fpclip-audio.mjs --url=http://localhost:3112 --clip=.shots/clip-burst-kr7 [--bed=amb:range]
//   node tools/fpclip-audio.mjs --url=... --scene=burst:kr7 --out=.shots/audio/burst-kr7.wav   (a named scene of offline.js)
import { chromium } from 'playwright-core';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeWav } from '../client/src/audio/dev/wav.mjs';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const i = a.indexOf('=');
  return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const BASE = String(flags.url || 'http://localhost:3112');
const CHROME = process.env.CHROME_BIN || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const browser = await chromium.launch({
  executablePath: existsSync(CHROME) ? CHROME : undefined,
  headless: true,
  args: ['--headless=new', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${BASE}/src/audio/dev/harness.html`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__audio && window.__audio.ready', null, { timeout: 120000 });
  let r;
  let wav;
  if (flags.scene) {
    r = await page.evaluate((name) => window.__audio.scene(name), String(flags.scene));
    wav = resolve(String(flags.out || `.shots/audio/${String(flags.scene).replace(/[:]/g, '-')}.wav`));
  } else if (flags.sound) {
    r = await page.evaluate((id) => window.__audio.sound(id), String(flags.sound));
    wav = resolve(String(flags.out || `.shots/audio/${String(flags.sound).replace(/[:]/g, '-')}.wav`));
  } else {
    const clip = resolve(String(flags.clip));
    const events = JSON.parse(readFileSync(join(clip, 'events.json'), 'utf8'));
    const log = JSON.parse(readFileSync(join(clip, 'log.json'), 'utf8'));
    const seconds = log.length ? log[log.length - 1].t + 0.1 : 4;
    r = await page.evaluate(([ev, o]) => window.__audio.timeline(ev, o), [events, { seconds, bed: flags.bed ? String(flags.bed) : undefined }]);
    wav = join(clip, 'audio.wav');
  }
  const bytes = Buffer.from(r.b64, 'base64');
  const inter = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  const chans = [];
  for (let c = 0; c < r.channels; c++) {
    const ch = new Float32Array(r.frames);
    for (let i = 0; i < r.frames; i++) ch[i] = inter[i * r.channels + c];
    chans.push(ch);
  }
  mkdirSync(dirname(wav), { recursive: true });
  writeWav(wav, chans, r.sampleRate);
  console.log(`${wav}  peak ${r.peak.toFixed(3)} rms ${r.rms.toFixed(4)}  voices ${JSON.stringify(r.voices)}`);
  if (flags.clip) {
    const clip = resolve(String(flags.clip));
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', join(clip, 'clip.mp4'), '-i', wav, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', join(clip, 'clip-audio.mp4')]);
    console.log('->', join(clip, 'clip-audio.mp4'));
  }
} finally {
  await browser.close();
}
