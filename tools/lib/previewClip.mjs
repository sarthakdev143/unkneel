// A preview clip for the owner (tools/progression-check.mjs --preview): the page's own frames at their real
// timing and the sounds the game started, each at the moment it was heard.
//
// The frames come from the CDP screencast, whose timestamps are not the page's clock (on a runner they ran
// seconds apart). So the page stamps its own clock into every frame: a strip of 32 cells under the game
// (the viewport is STRIP px taller than the clip), cell 0 white and cell 31 black as a check, cells 1-30
// the rAF time in ms, painted in the same animation frame as the game and its HUD. Each frame is read back,
// cut to the game's own W x H, and shown for as long as the page showed it. The sound track is built from
// audio.trace (client/src/audio/index.js): every voice the engine started, its own buffer, at its page time,
// at its gain on its bus at a fresh install's volumes.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { busVolume, masterVolume } from '../../client/src/audio/mix.js';
import { DEFAULT_VOLUMES } from '../../client/src/audio/offline.js';

export const STRIP = 8;
const CELLS = 32;
const ff = () => process.env.FFMPEG || 'ffmpeg';

/** Paint the page clock into the strip under the game, every animation frame. */
export async function injectTimeStrip(page, W, H) {
  await page.evaluate(({ W, H, S, N }) => {
    const strip = document.createElement('div');
    strip.style.cssText = `position:fixed;left:0;top:${H}px;width:${W}px;height:${S}px;display:flex;z-index:2147483647;pointer-events:none;background:#000`;
    const cells = Array.from({ length: N }, () => {
      const c = document.createElement('div');
      c.style.cssText = 'flex:1 1 0;height:100%;background:#000';
      strip.append(c);
      return c;
    });
    cells[0].style.background = '#fff';
    document.documentElement.append(strip);
    const paint = (t) => {
      const v = Math.round(t);
      for (let i = 0; i < N - 2; i++) cells[1 + i].style.background = Math.floor(v / 2 ** (N - 3 - i)) % 2 ? '#fff' : '#000';
      requestAnimationFrame(paint);
    };
    requestAnimationFrame(paint);
  }, { W, H, S: STRIP, N: CELLS });
}

/** Each frame's page time (ms), or null where the strip does not read. */
export function readStrip(framesDir, W, H) {
  const raw = execFileSync(ff(), ['-loglevel', 'error', '-start_number', '0', '-i', join(framesDir, 'f%05d.jpg'), '-vf', `crop=${W}:${STRIP - 2}:0:${H + 1},scale=${CELLS}:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], { maxBuffer: 1 << 28 });
  const out = [];
  for (let f = 0; f + CELLS <= raw.length; f += CELLS) {
    const c = raw.subarray(f, f + CELLS);
    if (c[0] < 160 || c[CELLS - 1] > 96) {
      out.push(null);
      continue;
    }
    let v = 0;
    let clear = true;
    for (let i = 1; i < CELLS - 1; i++) {
      if (c[i] > 70 && c[i] < 185) clear = false;
      v = v * 2 + (c[i] >= 128 ? 1 : 0);
    }
    out.push(clear ? v : null);
  }
  return out;
}

function wav(file, { sr, ch, b64 }) {
  const pcm = Buffer.from(b64, 'base64');
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(ch, 22);
  head.writeUInt32LE(sr, 24);
  head.writeUInt32LE(sr * ch * 2, 28);
  head.writeUInt16LE(ch * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  writeFileSync(file, Buffer.concat([head, pcm]));
}

/**
 * The clip: `segs` ([from, to] page ms) cut together, each frame held as long as the page held it, and every
 * traced voice that sounds inside a segment at its place in it.
 * @param {{framesDir: string, W: number, H: number, segs: number[][], trace: {events: any[], bufs: any[]}, out: string}} o
 * @returns {{seconds: number, frames: number, unread: number, sounds: {id: string, at: number, gain: number}[]}}
 */
export function buildPreview({ framesDir, W, H, segs, trace, out }) {
  const times = readStrip(framesDir, W, H);
  const unread = times.filter((t) => t === null).length;
  /** [frame index, page ms], the page clock rising (a frame sent twice is shown once). */
  const shown = [];
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t === null || (shown.length && t <= shown[shown.length - 1][1])) continue;
    shown.push([i, t]);
  }
  const lines = [];
  let offset = 0;
  const placed = [];
  for (const [a, b] of segs) {
    let first = -1;
    for (let k = 0; k < shown.length; k++) if (shown[k][1] <= a) first = k;
    if (first < 0) first = shown.findIndex(([, t]) => t > a);
    for (let k = Math.max(0, first); k < shown.length && shown[k][1] < b; k++) {
      const from = Math.max(shown[k][1], a);
      const to = Math.min(shown[k + 1] ? shown[k + 1][1] : b, b);
      if (to <= from) continue;
      lines.push(`file '${resolve(framesDir, `f${String(shown[k][0]).padStart(5, '0')}.jpg`).replace(/\\/g, '/')}'\nduration ${((to - from) / 1000).toFixed(4)}`);
    }
    for (const e of trace.events) {
      const b0 = trace.bufs[e.buf];
      const len = (b0.b64.length * 3) / 4 / 2 / b0.ch / b0.sr / (e.rate || 1) * 1000;
      if (e.at >= b || e.at + len <= a) continue;
      placed.push({ ...e, outAt: offset + Math.max(0, e.at - a), skip: Math.max(0, a - e.at), until: b - e.at });
    }
    offset += b - a;
  }
  if (!lines.length) throw new Error('no frame inside the segments');
  const lastFile = lines[lines.length - 1].split('\n')[0];
  const work = `${out}.parts`;
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'frames.txt'), `${lines.join('\n')}\n${lastFile}\n`);
  const seconds = offset / 1000;

  // The sound track.
  const inputs = [];
  const chains = [];
  const sounds = [];
  placed.forEach((e, j) => {
    const file = join(work, `b${e.buf}.wav`);
    wav(file, trace.bufs[e.buf]);
    inputs.push('-f', 'wav', '-i', file);
    const gain = e.gain * busVolume(e.bus, DEFAULT_VOLUMES) * masterVolume(DEFAULT_VOLUMES);
    const sr = trace.bufs[e.buf].sr;
    chains.push(`[${j}:a]asetrate=${Math.round(sr * (e.rate || 1))},aresample=48000,aformat=channel_layouts=stereo,atrim=start=${(e.skip / 1000).toFixed(4)}:end=${(e.until / 1000).toFixed(4)},asetpts=PTS-STARTPTS,volume=${gain.toFixed(4)},adelay=${Math.round(e.outAt)}:all=1[s${j}]`);
    sounds.push({ id: e.id, at: Math.round(e.outAt) / 1000, gain: Number(gain.toFixed(3)) });
  });
  const track = join(work, 'track.wav');
  if (placed.length) {
    const mix = `${chains.join(';')};${placed.map((_, j) => `[s${j}]`).join('')}amix=inputs=${placed.length}:normalize=0:duration=longest,apad=whole_dur=${seconds.toFixed(3)},atrim=0:${seconds.toFixed(3)}[mix]`;
    execFileSync(ff(), ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', mix, '-map', '[mix]', '-ar', '48000', track], { maxBuffer: 1 << 26 });
  } else {
    execFileSync(ff(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', seconds.toFixed(3), track]);
  }
  execFileSync(ff(), ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(work, 'frames.txt'), '-f', 'wav', '-i', track, '-vf', `crop=${W}:${H}:0:0,fps=30,format=yuv420p`, '-c:v', 'libx264', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-t', seconds.toFixed(3), out]);
  return { seconds, frames: shown.length, unread, sounds };
}
