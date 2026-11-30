// The sample pipeline's own tools: ffmpeg decode and encode, WAV writing, BS.1770 loudness, a
// look-ahead peak limiter, resampling (a playback-rate change) and the cut envelope. Node only;
// the game never imports this file.

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

export const SR = 48000;

/** Decode any file to Float32 channels at 48 kHz (mono unless `channels` says otherwise). */
export function decode(file, channels = 1) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-acodec', 'pcm_f32le', '-ac', String(channels), '-ar', String(SR), '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg could not decode ${file}: ${r.stderr}`);
  const all = new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.byteLength));
  const n = all.length / channels;
  const out = [];
  for (let c = 0; c < channels; c++) {
    const ch = new Float32Array(n);
    for (let i = 0; i < n; i++) ch[i] = all[i * channels + c];
    out.push(ch);
  }
  return out;
}

/** 32-bit float WAV. */
export function writeWav(file, chans) {
  const n = chans[0].length;
  const nc = chans.length;
  const buf = Buffer.alloc(44 + n * nc * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * nc * 4, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(3, 20);
  buf.writeUInt16LE(nc, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * nc * 4, 28);
  buf.writeUInt16LE(nc * 4, 32);
  buf.writeUInt16LE(32, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * nc * 4, 40);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nc; c++) {
      buf.writeFloatLE(chans[c][i], o);
      o += 4;
    }
  }
  writeFileSync(file, buf);
}

/**
 * Encode a WAV: `webm` is Opus in WebM, `mp3` is LAME. Metadata is stripped and the output is
 * bit-exact, so a rebuild from the same sources gives the same bytes.
 */
export function encode(wav, out, kind, kbps) {
  const args = ['-v', 'error', '-y', '-i', wav, '-map_metadata', '-1'];
  if (kind === 'webm') args.push('-c:a', 'libopus', '-b:a', `${kbps}k`, '-vbr', 'on', '-application', 'audio', '-f', 'webm', '-dash', '0', '-cues_to_front', '1');
  else args.push('-c:a', 'libmp3lame', '-b:a', `${kbps}k`, '-f', 'mp3', '-write_xing', '1');
  args.push('-fflags', '+bitexact', '-flags', '+bitexact', out);
  const r = spawnSync('ffmpeg', args);
  if (r.status !== 0) throw new Error(`ffmpeg could not encode ${out}: ${r.stderr}`);
}

export const dbToGain = (db) => Math.pow(10, db / 20);
export const gainToDb = (g) => 20 * Math.log10(Math.max(1e-12, g));

export function peakOf(chans) {
  let p = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
  return p;
}

function biquadRun(x, b0, b1, b2, a1, a2) {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/**
 * Loudness after BS.1770-4 K-weighting at 48 kHz: the loudest momentary (400 ms) value, which is
 * the meaningful figure for a transient (a gated integrated value is near-meaningless for 0.3 s).
 */
export function momentaryMax(chans) {
  const k = chans.map((c) => biquadRun(biquadRun(c, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585), 1, -2, 1, -1.99004745483398, 0.99007225036621));
  const n = k[0].length;
  const blk = 19200;
  const hop = 960;
  let best = 0;
  for (let s = 0; s === 0 || s + blk <= n + hop; s += hop) {
    let z = 0;
    for (const c of k) {
      let a = 0;
      for (let i = s; i < Math.min(n, s + blk); i++) a += c[i] * c[i];
      z += a / blk;
    }
    if (z > best) best = z;
    if (s + blk >= n) break;
  }
  return -0.691 + 10 * Math.log10(best + 1e-12);
}

/**
 * Mean loudness after BS.1770-4 K-weighting at 48 kHz over the whole sound, ungated: the level of a
 * bed or an emitter, whose loudest 400 ms says little about how loud it sits under a minute of play.
 */
export function meanLoudness(chans) {
  let z = 0;
  for (const c of chans) {
    const k = biquadRun(biquadRun(c, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585), 1, -2, 1, -1.99004745483398, 0.99007225036621);
    let a = 0;
    for (let i = 0; i < k.length; i++) a += k[i] * k[i];
    z += a / Math.max(1, k.length);
  }
  return -0.691 + 10 * Math.log10(z + 1e-12);
}

/**
 * Look-ahead peak limiter: the gain falls ahead of a peak (over `look` seconds) and recovers with
 * `release`, so nothing passes `ceiling` and no sample is clipped. In place on all channels.
 */
export function limit(chans, ceiling = 0.94, look = 0.0015, release = 0.04) {
  const n = chans[0].length;
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let a = 0;
    for (const c of chans) a = Math.max(a, Math.abs(c[i]));
    need[i] = a > ceiling ? ceiling / a : 1;
  }
  const L = Math.max(1, Math.round(look * SR));
  const kr = Math.exp(-1 / (release * SR));
  let g = 1;
  for (let i = 0; i < n; i++) {
    // attack: a straight ramp down that reaches each coming peak's need exactly at that peak
    let target = 1;
    for (let j = i; j < Math.min(n, i + L); j++) {
      if (need[j] < 1) target = Math.min(target, need[j] + ((1 - need[j]) * (j - i)) / L);
    }
    // release: back toward unity with time constant `release`, never above the ramp
    g = target < g ? target : Math.min(target, 1 - (1 - g) * kr);
    for (const c of chans) c[i] *= g;
  }
  return chans;
}

/** Scale channels so their momentary loudness is `lufs`, then limit to `ceiling`; repeated until both hold. */
export function toLoudness(chans, lufs, ceiling = 0.94, passes = 6) {
  for (let pass = 0; pass < passes; pass++) {
    const now = momentaryMax(chans);
    const g = dbToGain(lufs - now);
    for (const c of chans) for (let i = 0; i < c.length; i++) c[i] *= g;
    if (peakOf(chans) > ceiling) limit(chans, ceiling);
    if (Math.abs(momentaryMax(chans) - lufs) < 0.15 && peakOf(chans) <= ceiling + 1e-6) break;
  }
  return chans;
}

/** Scale channels so their mean loudness (meanLoudness) is `lufs`, then limit to `ceiling`; repeated until both hold. */
export function toMeanLoudness(chans, lufs, ceiling = 0.94) {
  for (let pass = 0; pass < 6; pass++) {
    const g = dbToGain(lufs - meanLoudness(chans));
    for (const c of chans) for (let i = 0; i < c.length; i++) c[i] *= g;
    if (peakOf(chans) > ceiling) limit(chans, ceiling);
    if (Math.abs(meanLoudness(chans) - lufs) < 0.15 && peakOf(chans) <= ceiling + 1e-6) break;
  }
  return chans;
}

/**
 * A seamless loop of `len` samples cut from each channel at `start`: its first `xfade` samples are
 * an equal-power crossfade from the recording just after the cut (`start + len` on) into the
 * recording at `start`, so the loop's last sample runs on into its first as the recording ran on.
 * Equal power for noise-like recordings (wind, water, room tone), whose two halves are uncorrelated and
 * sum without a dip; `linear` (equal gain) for a hum whose halves are in phase (alignedLength).
 * Needs `start + len + xfade` samples.
 */
export function circularBody(chans, start, len, xfade, linear = false) {
  return chans.map((x) => {
    if (start + len + xfade > x.length) throw new Error(`circularBody: ${start + len + xfade} samples wanted, ${x.length} there`);
    const y = x.slice(start, start + len);
    for (let i = 0; i < xfade; i++) {
      const t = (i + 0.5) / xfade;
      const a = linear ? t : Math.sin((Math.PI / 2) * t);
      const b = linear ? 1 - t : Math.cos((Math.PI / 2) * t);
      y[i] = x[start + i] * a + x[start + len + i] * b;
    }
    return y;
  });
}

/**
 * For an engine's hum: the loop length within `search` samples of `len` at which the recording after the
 * cut (`start + len` on) best matches the recording at `start` over `xfade` samples (normalised
 * correlation of the mono sum), so the crossfade joins two halves in phase. Returns [length, correlation].
 */
export function alignedLength(chans, start, len, xfade, search) {
  const n = chans[0].length;
  const mono = new Float32Array(n);
  for (const c of chans) for (let i = 0; i < n; i++) mono[i] += c[i];
  let best = len;
  let bestR = -2;
  const step = Math.max(1, Math.floor(xfade / 2000));
  for (let L = len - search; L <= len + search; L++) {
    if (start + L + xfade > n) break;
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (let i = 0; i < xfade; i += step) {
      const a = mono[start + i];
      const b = mono[start + L + i];
      ab += a * b;
      aa += a * a;
      bb += b * b;
    }
    const r = ab / Math.sqrt(aa * bb + 1e-12);
    if (r > bestR) {
      bestR = r;
      best = L;
    }
  }
  return [best, bestR];
}

/**
 * A loop's file: the loop with `pad` samples of itself either side (its end before it, its start
 * after it), so a decoder's priming or padding, or a resampler's edge, never reaches the seam.
 * Returns the channels and the loop points in seconds.
 */
export function padLoop(chans, pad) {
  const len = chans[0].length;
  const out = chans.map((y) => {
    const z = new Float32Array(len + 2 * pad);
    for (let i = 0; i < z.length; i++) z[i] = y[(((i - pad) % len) + len) % len];
    return z;
  });
  return { chans: out, loop: [pad / SR, (pad + len) / SR] };
}

/** Play `x` at `rate` (cubic interpolation): pitch and length change together, like a tape. */
export function resample(x, rate) {
  if (rate === 1) return Float32Array.from(x);
  const n = Math.floor((x.length - 1) / rate);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * rate;
    const k = Math.floor(p);
    const f = p - k;
    const a = x[k - 1] ?? x[k];
    const b = x[k];
    const c = x[k + 1] ?? b;
    const d = x[k + 2] ?? c;
    y[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }
  return y;
}

/** First sample whose level reaches `frac` of the loudest sample between `from` and `to`. */
export function onsetIn(x, from, to, frac = 0.25) {
  const a = Math.max(0, Math.floor(from * SR));
  const b = Math.min(x.length, Math.ceil(to * SR));
  let p = 0;
  for (let i = a; i < b; i++) p = Math.max(p, Math.abs(x[i]));
  for (let i = a; i < b; i++) if (Math.abs(x[i]) >= p * frac) return i;
  return a;
}

/**
 * Cut a take: `pre` seconds before the onset (faded in over that time), `len` seconds in all.
 * The tail: full level for `hold` seconds after the onset, then an exponential fall (`tau`), and a
 * raised-cosine fade over the last `fade` seconds so the cut ends exactly on zero.
 */
export function cut(x, onset, { pre = 0.002, len, hold = 0.05, tau = 0.1, fade = 0.02 }) {
  const start = Math.max(0, onset - Math.round(pre * SR));
  const n = Math.min(x.length - start, Math.round(len * SR));
  const y = x.slice(start, start + n);
  const preN = onset - start;
  for (let i = 0; i < preN; i++) y[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / preN);
  const holdN = preN + Math.round(hold * SR);
  const k = Math.exp(-1 / (tau * SR));
  let g = 1;
  for (let i = holdN; i < n; i++) {
    g *= k;
    y[i] *= g;
  }
  const fN = Math.min(n, Math.round(fade * SR));
  for (let i = 0; i < fN; i++) y[n - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fN);
  return y;
}

/** Mix `src` into `dst` at `at` seconds with `gain` (dst grows if it must). Returns dst. */
export function mix(dst, src, gain = 1, at = 0) {
  const o = Math.round(at * SR);
  const out = dst.length >= o + src.length ? dst : (() => {
    const z = new Float32Array(o + src.length);
    z.set(dst);
    return z;
  })();
  for (let i = 0; i < src.length; i++) out[o + i] += src[i] * gain;
  return out;
}

/** Fit `x` to exactly `n` samples (pad with zeros or cut, with a 10 ms fade on a cut). */
export function fit(x, n) {
  if (x.length === n) return x;
  const y = new Float32Array(n);
  y.set(x.subarray(0, Math.min(n, x.length)));
  if (x.length > n) {
    const f = Math.min(n, Math.round(0.01 * SR));
    for (let i = 0; i < f; i++) y[n - 1 - i] *= i / f;
  }
  return y;
}
