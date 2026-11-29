// A blind ABX self-check for the medal family (CONTRACT 9.11): can each medal and each streak or
// multi-kill step be told from its neighbour without looking at its name? Nobody listens here: a
// nearest-neighbour classifier does, on features of the files as they ship (the Opus .webm decoded).
//
//   node tools/sfx/abx.mjs [--trials 24] [--json out.json]
//
// Each trial plays X, a copy of A or of B as a player might hear it: through a laptop speaker (a
// 200 Hz high-pass, 24 dB/octave), 0-25 ms late, 0-8 dB quieter, under a bed of gunfight noise
// (band noise 14 dB under the sound). X is called A or B by which template its features sit nearer (a
// template: the mean features of six degraded copies of the original, so both went through the same).
//   full     the whole picture: the loudness envelope (10 ms frames), six bands over time, the chroma
//   pitchless nothing that moves with pitch or with a playback-rate change: the envelope, its onsets
//            and the spectral flatness, each stretched over the sound's own active span, and the count
//            of strikes. If one step were another one pitched up (or sped up), this pass could not
//            tell them apart: the negative control (a step against itself 2 semitones up, played
//            faster) shows it cannot, and the real pairs' margins are read against the control's.
// Then the whole family at once: X (each medal, degraded) classified among all of them.

import { writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, resample } from './lib.mjs';
import { biquad, makeRng } from '../../client/src/audio/synth/dsp.js';
import { MEDAL_FILES } from '../../client/src/audio/medalFiles.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = join(ROOT, 'client', 'public', 'audio-medals');
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const TRIALS = Number(opt('--trials', 24));
const SR = 48000;
const LEN = 2.6;
if (!existsSync(DIR)) throw new Error('build the medal set first: node tools/sfx/build.mjs --sources <dir> --set medals');

/** Mono at 48 kHz, LEN seconds (zero padded), from the shipped .webm. */
function load(id) {
  const e = MEDAL_FILES[id];
  const chans = decode(join(DIR, `${e.files[0]}.webm`), 2);
  const n = Math.round(LEN * SR);
  const y = new Float32Array(n);
  for (let i = 0; i < Math.min(n, chans[0].length); i++) y[i] = (chans[0][i] + chans[1][i]) / 2;
  return y;
}

/** What a player hears: speaker, late, quieter, under noise. */
function degrade(x, rnd) {
  const y = new Float32Array(x.length);
  const late = Math.floor(rnd() * 0.025 * SR);
  const g = Math.pow(10, (-8 * rnd()) / 20);
  for (let i = late; i < y.length; i++) y[i] = x[i - late] * g;
  for (let k = 0; k < 2; k++) biquad(y, 'hp', 200, 0.707);
  let e = 0;
  for (let i = 0; i < y.length; i++) e += y[i] * y[i];
  const rms = Math.sqrt(e / y.length);
  const noise = new Float32Array(y.length);
  for (let i = 0; i < noise.length; i++) noise[i] = rnd() * 2 - 1;
  biquad(noise, 'bp', 900 + 1500 * rnd(), 0.6);
  let ne = 0;
  for (let i = 0; i < noise.length; i++) ne += noise[i] * noise[i];
  const ng = (rms * Math.pow(10, -14 / 20)) / Math.max(1e-9, Math.sqrt(ne / noise.length));
  for (let i = 0; i < y.length; i++) y[i] += noise[i] * ng;
  return y;
}

const TW = new Map();
/** cos and sin of -2 pi k / n, k < n / 2. */
function twiddles(n) {
  if (!TW.has(n)) {
    const c = new Float64Array(n / 2);
    const s = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      c[k] = Math.cos((-2 * Math.PI * k) / n);
      s[k] = Math.sin((-2 * Math.PI * k) / n);
    }
    TW.set(n, [c, s]);
  }
  return TW.get(n);
}
/** A small real FFT magnitude (radix-2), size a power of two. */
function mag(frame) {
  const n = frame.length;
  const re = Float64Array.from(frame);
  const im = new Float64Array(n);
  const [tc, ts] = twiddles(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = tc[k * step];
        const wi = ts[k * step];
        const xr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const xi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k + len / 2] = re[i + k] - xr;
        im[i + k + len / 2] = im[i + k] - xi;
        re[i + k] += xr;
        im[i + k] += xi;
      }
    }
  }
  const out = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) out[i] = Math.hypot(re[i], im[i]);
  return out;
}

const BANDS = [[200, 400], [400, 800], [800, 1600], [1600, 3200], [3200, 6400], [6400, 16000]];

/** Features: { env, onsets, flat, bands, chroma } as plain arrays. */
function features(x) {
  const hop = SR / 100;
  const env = [];
  for (let i = 0; i + hop <= x.length; i += hop) {
    let e = 0;
    for (let k = i; k < i + hop; k++) e += x[k] * x[k];
    env.push(10 * Math.log10(e / hop + 1e-12));
  }
  const top = Math.max(...env);
  const envN = env.map((v) => Math.max(-50, v - top) / 50 + 1); // 0 (-50 dB) .. 1 (the loudest frame)
  const onsets = envN.map((v, i) => (i ? Math.max(0, v - envN[i - 1]) : 0));
  const N = 2048;
  const bands = [];
  const flat = [];
  const chroma = new Array(12).fill(0);
  const win = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  for (let i = 0; i + N <= x.length; i += N / 2) {
    const m = mag(Array.from(x.subarray(i, i + N), (v, k) => v * win[k]));
    const bs = BANDS.map(([lo, hi]) => {
      let s = 0;
      for (let b = Math.floor((lo * N) / SR); b < Math.min(m.length, Math.ceil((hi * N) / SR)); b++) s += m[b] * m[b];
      return s;
    });
    const tot = bs.reduce((a, b) => a + b, 0) + 1e-12;
    bands.push(...bs.map((s) => s / tot));
    let ls = 0;
    let s = 0;
    let n = 0;
    for (let b = Math.floor((200 * N) / SR); b < Math.floor((12000 * N) / SR); b++) {
      const p = m[b] * m[b] + 1e-14;
      ls += Math.log(p);
      s += p;
      n++;
    }
    flat.push(Math.exp(ls / n) / (s / n));
    for (let b = Math.floor((200 * N) / SR); b < Math.floor((5000 * N) / SR); b++) {
      const f = (b * SR) / N;
      const pc = ((Math.round(12 * Math.log2(f / 440)) % 12) + 12) % 12;
      chroma[pc] += m[b] * m[b];
    }
  }
  const cs = chroma.reduce((a, b) => a + b, 0) + 1e-12;
  // The active span (the first frame within 20 dB of the loudest to the last within 25 dB, above a
  // gunfight bed): what the pitchless pass stretches every curve over, so a sound played faster or
  // slower lines up with itself.
  let a0 = envN.findIndex((v) => v >= 0.6);
  let a1 = envN.length - 1;
  while (a1 > a0 && envN[a1] < 0.5) a1--;
  if (a0 < 0) a0 = 0;
  const stretch = (curve, from, to, bins = 64) => {
    const out = new Array(bins);
    for (let i = 0; i < bins; i++) {
      const p = from + ((to - from) * i) / (bins - 1);
      const k = Math.min(curve.length - 2, Math.max(0, Math.floor(p)));
      const f = Math.min(1, Math.max(0, p - k));
      out[i] = curve[k] * (1 - f) + curve[k + 1] * f;
    }
    return out;
  };
  const fr = (envN.length - 1) / Math.max(1, flat.length - 1); // env frames per spectral frame
  const strikes = onsets.filter((v, i) => v > 0.08 && (i < 2 || onsets[i - 1] <= 0.08)).length;
  return {
    env: envN, onsets, flat, bands, chroma: chroma.map((c) => c / cs),
    envT: stretch(envN, a0, a1), onsetsT: stretch(onsets, a0, a1), flatT: stretch(flat, a0 / fr, Math.max(a0 / fr + 1, a1 / fr), 32), strikes,
  };
}

const dist = (a, b) => {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += (a[i] - b[i]) * (a[i] - b[i]);
  return Math.sqrt(s / Math.max(1, Math.min(a.length, b.length)));
};
const PASSES = {
  full: (p, q) => dist(p.env, q.env) + dist(p.bands, q.bands) * 2 + dist(p.chroma, q.chroma) * 3 + dist(p.onsets, q.onsets) * 2,
  pitchless: (p, q) => dist(p.envT, q.envT) + dist(p.onsetsT, q.onsetsT) * 2 + dist(p.flatT, q.flatT) * 2 + Math.abs(p.strikes - q.strikes) * 0.05,
};

const ids = Object.keys(MEDAL_FILES).filter((id) => id.startsWith('medal:'));
const name6 = (id) => id.replace(/^medal:|^control:/, '');
const sound = new Map(ids.map((id) => [id, load(id)]));
/**
 * Each sound's template: the mean features of TEMPLATE_TAKES degraded copies (its own seeds), so X and
 * what it is compared with went through the same speaker and the same kind of noise.
 */
const TEMPLATE_TAKES = 6;
const trnd = makeRng(0x7e3);
function template(x) {
  const takes = [];
  for (let i = 0; i < TEMPLATE_TAKES; i++) takes.push(features(degrade(x, trnd)));
  const mean = {};
  for (const k of Object.keys(takes[0])) {
    if (typeof takes[0][k] === 'number') mean[k] = takes.reduce((a, t) => a + t[k], 0) / takes.length;
    else mean[k] = takes[0][k].map((_, i) => takes.reduce((a, t) => a + (t[k][i] ?? 0), 0) / takes.length);
  }
  return mean;
}
const feat = new Map(ids.map((id) => [id, template(sound.get(id))]));
const ladder = ['streak_2', 'streak_3', 'streak_4', 'streak_5', 'streak_6', 'streak_7', 'streak_8', 'streak_9', 'streak_10', 'streak_15', 'streak_20', 'streak_25'];
const multi = ['double_kill', 'triple_kill', 'quad_kill', 'massacre'];
const pairs = [];
for (const line of [ladder, multi]) for (let i = 0; i + 1 < line.length; i++) pairs.push([`medal:${line[i]}`, `medal:${line[i + 1]}`]);
// the common ticks against each other too (the quietest, the easiest to blur)
const common = ['headshot', 'point_blank', 'longshot', 'quick_draw', 'boom'].map((m) => `medal:${m}`);
for (let i = 0; i < common.length; i++) for (let k = i + 1; k < common.length; k++) pairs.push([common[i], common[k]]);

// The negative controls: a step against itself 2 semitones up (a tape-speed change: higher and shorter).
const CONTROLS = ['streak_3', 'streak_5', 'streak_8'];
for (const c of CONTROLS) {
  const id = `medal:${c}`;
  const up = resample(sound.get(id), Math.pow(2, 2 / 12));
  const y = new Float32Array(sound.get(id).length);
  y.set(up.subarray(0, Math.min(up.length, y.length)));
  sound.set(`control:${c}+2`, y);
  feat.set(`control:${c}+2`, template(y));
  pairs.push([id, `control:${c}+2`]);
}

const rnd = makeRng(0xab5);
const result = { trials: TRIALS, pairs: [], family: {}, controls: [] };
let worst = { full: 1, pitchless: 1 };
for (const [a, b] of pairs) {
  const row = { a, b };
  const right = { full: 0, pitchless: 0 };
  const margin = { full: Infinity, pitchless: Infinity };
  for (let t = 0; t < TRIALS; t++) {
    const truth = t % 2 ? b : a;
    const other = truth === a ? b : a;
    const fx = features(degrade(sound.get(truth), rnd));
    for (const [name, d] of Object.entries(PASSES)) {
      const ds = d(fx, feat.get(truth));
      const dd = d(fx, feat.get(other));
      if (ds < dd) right[name]++;
      margin[name] = Math.min(margin[name], dd / Math.max(1e-9, ds));
    }
  }
  const control = b.startsWith('control:');
  for (const name of Object.keys(PASSES)) {
    row[name] = right[name] / TRIALS;
    row[`${name}Margin`] = Math.round(margin[name] * 100) / 100;
    if (!control) worst[name] = Math.min(worst[name], right[name] / TRIALS);
  }
  (control ? result.controls : result.pairs).push(row);
  console.log(`${name6(a).padEnd(12)} vs ${name6(b).padEnd(12)}  full ${(100 * row.full).toFixed(0).padStart(3)}% (margin x${row.fullMargin})  pitchless ${(100 * row.pitchless).toFixed(0).padStart(3)}% (margin x${row.pitchlessMargin})`);
}
// The family: every medal, degraded, among all of them.
for (const [name, d] of Object.entries(PASSES)) {
  let right = 0;
  let total = 0;
  const confused = [];
  for (const id of ids) {
    for (let t = 0; t < Math.max(4, TRIALS / 4); t++) {
      const fx = features(degrade(sound.get(id), rnd));
      let best = null;
      let bd = Infinity;
      for (const other of ids) {
        const dd = d(fx, feat.get(other));
        if (dd < bd) {
          bd = dd;
          best = other;
        }
      }
      total++;
      if (best === id) right++;
      else confused.push(`${id.slice(6)} heard as ${best.slice(6)}`);
    }
  }
  result.family[name] = { accuracy: right / total, confused: [...new Set(confused)] };
  console.log(`family (${ids.length} sounds), ${name}: ${(100 * right / total).toFixed(1)}% named right${confused.length ? `; confused: ${[...new Set(confused)].join(', ')}` : ''}`);
}
const ctl = result.controls;
const realMin = Math.min(...result.pairs.map((r) => r.pitchlessMargin));
result.realMinPitchlessMargin = realMin;
console.log(`\nnegative controls (a step against itself 2 semitones up): pitchless ${ctl.map((r) => `${(100 * r.pitchless).toFixed(0)}% x${r.pitchlessMargin}`).join(', ')}; full ${ctl.map((r) => `${(100 * r.full).toFixed(0)}%`).join(', ')}`);
console.log(`real pairs' smallest pitchless margin x${realMin}, the controls' largest x${Math.max(...ctl.map((r) => r.pitchlessMargin))}`);
console.log(`\nworst adjacent pair: full ${(100 * worst.full).toFixed(0)}%, pitchless ${(100 * worst.pitchless).toFixed(0)}%`);
const out = opt('--json', '');
if (out) writeFileSync(out, JSON.stringify(result, null, 1));
