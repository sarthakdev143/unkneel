// The music pipeline's own tools: the tempo of a track (measured, never guessed), a seamless loop
// crossfade, and the loudness of a file. Node only; the game never imports this file.
//
// The tempo: the house needs one number per reactive track so that the music crossfades on a bar
// line (CONTRACT 9.11 "Reactive music"). It is measured, not guessed: the onset train is picked
// out of a spectral-flux envelope, and the pulse is one of the autocorrelation's peaks, chosen with
// a prior (game music beats near 120, an octave either side) because a period and its multiples
// score the same. The musical level is that pulse or half of it: a track whose notes carry the
// accents every other pulse is read at the slower level.
//
// A track with no pulse to speak of is reported with a low confidence, and is shipped without a
// tempo: the engine then crossfades over 1.5 s instead of on a bar line.

import { spawnSync } from 'node:child_process';

/** The analysis sample rate: the envelope does not need more. */
export const SR_ENV = 12000;
/** The envelope's hop, in samples at SR_ENV: 256 samples = 21.3 ms a frame. */
export const HOP = 256;
/** The FFT window, in samples at SR_ENV: 1024 = 85 ms. */
export const WIN = 1024;
/** How close an onset may sit to a grid line and still count, in seconds. */
export const GRID_TOL_S = 0.07;
/** The beat a piece of game music usually sits near, in beats a minute: the prior that breaks the
 * tie between a period and its multiples. An octave either side is still plausible. */
export const TEMPO_PRIOR_BPM = 120;
/** Below this share of onsets a grid explains, the track has no beat the house can rely on. */
export const TEMPO_MIN_CONFIDENCE = 0.55;

/** Decode any file to Float32 channels (stereo by default) at `sr`. */
export function decodeAudio(file, channels = 2, sr = 48000) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-acodec', 'pcm_f32le', '-ac', String(channels), '-ar', String(sr), '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error('ffmpeg could not decode ' + file + ': ' + r.stderr);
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

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const tr = re[i]; re[i] = re[j]; re[j] = tr; const ti = im[i]; im[i] = im[j]; im[j] = ti; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const pr = re[i + k + len / 2];
        const pi = im[i + k + len / 2];
        const vr = pr * cr - pi * ci;
        const vi = pr * ci + pi * cr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** The spectral flux of a mono signal: how much the spectrum brightens from frame to frame. */
export function fluxEnvelope(x, sr) {
  const hop = Math.round((HOP * sr) / SR_ENV);
  const win = Math.round((WIN * sr) / SR_ENV);
  const frames = Math.max(1, Math.floor((x.length - win) / hop));
  const half = win / 2;
  const flux = new Float32Array(frames);
  const window = new Float32Array(win);
  for (let i = 0; i < win; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win);
  let prev = new Float32Array(half);
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(win);
    const im = new Float64Array(win);
    for (let i = 0; i < win; i++) re[i] = x[f * hop + i] * window[i];
    fft(re, im);
    const mag = new Float32Array(half);
    for (let k = 0; k < half; k++) mag[k] = Math.log1p(20 * Math.hypot(re[k], im[k]));
    let s = 0;
    for (let k = 1; k < half; k++) {
      const d = mag[k] - prev[k];
      if (d > 0) s += d;
    }
    flux[f] = s;
    prev = mag;
  }
  return { flux, fps: sr / hop };
}

/**
 * The onsets of a flux envelope: the peaks that stand above their neighbourhood, with the strength
 * of the hit. The strength is the energy of the signal around the onset, not the flux: the flux
 * depends on where the hit falls inside the analysis frame and alternates with it, while the energy
 * of the hit itself does not.
 */
export function pickOnsets(flux, fps, x, sr, threshold = 1.25) {
  const frames = flux.length;
  const w = Math.max(4, Math.round(0.5 * fps));
  const out = [];
  let last = -1;
  for (let f = 1; f < frames - 1; f++) {
    let sum = 0;
    let cnt = 0;
    for (let i = Math.max(0, f - w); i <= Math.min(frames - 1, f + w); i++) { sum += flux[i]; cnt++; }
    const th = (sum / cnt) * threshold;
    if (flux[f] > th && flux[f] >= flux[f - 1] && flux[f] > flux[f + 1]) {
      const t = f / fps;
      if (last < 0 || t - last > 0.09) {
        out.push({ t, s: hitEnergy(x, sr, t) });
        last = t;
      }
    }
  }
  return out;
}

/** The energy of the signal around `t`, over a window of `half` seconds either side. */
export function hitEnergy(x, sr, t, half = 0.02) {
  const a = Math.max(0, Math.round((t - half) * sr));
  const b = Math.min(x.length, Math.round((t + half) * sr));
  if (b <= a) return 0;
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / (b - a));
}

/**
 * The share of `onsets` a grid of period `tau` catches, at its best phase: the largest number of
 * onsets that fall within `tol` of one grid line, over all the onsets. A grid finer than the pulse
 * leaves onsets between its lines and a coarser one leaves whole pulses between them; both lose.
 */
export function catchShare(onsets, tau, tol) {
  if (!onsets.length) return 0;
  const BIN = 0.005;
  const bins = Math.max(32, Math.round(tau / BIN));
  const hist = new Int32Array(bins);
  const span = Math.max(1, Math.round(tol / BIN));
  for (const o of onsets) {
    const p = ((o.t % tau) + tau) % tau;
    const mid = Math.round(p / BIN);
    for (let d = -span; d <= span; d++) {
      const b = ((mid + d) % bins + bins) % bins;
      hist[b]++;
    }
  }
  let best = 0;
  for (const v of hist) if (v > best) best = v;
  return best / onsets.length;
}

/**
 * The mean strength of the onsets a grid of period `tau` catches, at its best phase: the accents of
 * the track tell the pulse from the subdivision it is counted in.
 */
export function meanCaught(onsets, tau, tol) {
  if (!onsets.length) return 0;
  const BIN = 0.005;
  const bins = Math.max(32, Math.round(tau / BIN));
  const hist = new Int32Array(bins);
  const span = Math.max(1, Math.round(tol / BIN));
  for (const o of onsets) {
    const p = ((o.t % tau) + tau) % tau;
    const mid = Math.round(p / BIN);
    for (let d = -span; d <= span; d++) {
      const b = ((mid + d) % bins + bins) % bins;
      hist[b]++;
    }
  }
  let bestBin = 0;
  let bestCount = -1;
  for (let b = 0; b < bins; b++) if (hist[b] > bestCount) { bestCount = hist[b]; bestBin = b; }
  const phase = bestBin * BIN;
  let sum = 0;
  let n = 0;
  for (const o of onsets) {
    const d = Math.abs(o.t - (phase + Math.round((o.t - phase) / tau) * tau));
    if (d <= tol) { sum += o.s; n++; }
  }
  return n ? sum / n : 0;
}

/**
 * The tempo of a track: the pulse it repeats on, and how sure the measurement is.
 *
 * @param {Float32Array[]} chans the decoded channels
 * @param {number} sr the sample rate they were decoded at
 * @returns {{bpm: number, pulse: number, onsets: number, confidence: number, seconds: number}}
 */
export function measureTempo(chans, sr, threshold = 1.25) {
  const n = chans[0].length;
  const mono = new Float32Array(n);
  for (const c of chans) for (let i = 0; i < n; i++) mono[i] += c[i] / chans.length;
  const { flux, fps } = fluxEnvelope(mono, sr);
  const env = flux;
  let peak = 0;
  for (const v of env) peak = Math.max(peak, v);
  if (peak > 0) for (let i = 0; i < env.length; i++) env[i] /= peak;
  const onsets = pickOnsets(env, fps, mono, sr, threshold);
  const dur = n / sr;

  // The autocorrelation of the envelope, over the lags a pulse can have.
  const minLag = Math.max(2, Math.round((60 / 240) * fps));
  const maxLag = Math.round((60 / 40) * fps);
  const acf = new Float64Array(maxLag * 4 + 2);
  for (let L = 0; L < acf.length; L++) {
    let s = 0;
    for (let t = 0; t + L < env.length; t++) s += env[t] * env[t + L];
    acf[L] = s / Math.max(1, env.length - L);
  }
  const at = (lag) => {
    if (lag <= 0) return 0;
    const i = Math.floor(lag);
    const f = lag - i;
    const a = acf[Math.min(acf.length - 1, i)];
    const b = acf[Math.min(acf.length - 1, i + 1)];
    return a + (b - a) * f;
  };

  // The pulse is a real periodicity of the music: one of the autocorrelation's peaks. A period and
  // its multiples score the same, so a prior breaks the tie: game music beats near 120, an octave
  // either side.
  const peaks = [];
  for (let L = minLag; L <= maxLag; L++) {
    if (acf[L] <= acf[L - 1] || acf[L] < acf[L + 1]) continue;
    const a = acf[L - 1];
    const b = acf[L];
    const c = acf[L + 1];
    const d = a - 2 * b + c;
    const shift = d === 0 ? 0 : (0.5 * (a - c)) / d;
    peaks.push({ lag: L + shift });
  }
  let best = { bpm: 0, score: -1 };
  for (const p of peaks) {
    const bpm = (60 * fps) / p.lag;
    if (bpm < 40 || bpm > 240) continue;
    let s = 0;
    for (let m = 1; m <= 4; m++) {
      const l = p.lag * m;
      if (l >= acf.length - 1) break;
      s += at(l) / m;
    }
    const octaves = Math.log2(bpm / TEMPO_PRIOR_BPM);
    s *= Math.exp(-(octaves * octaves) / 2);
    if (s > best.score) best = { bpm, score: s };
  }
  const pulse = best.bpm || 120;

  // The musical level: the pulse, or half of it when the notes carry the accents there.
  const tauPulse = 60 / pulse;
  const atPulse = meanCaught(onsets, tauPulse, 0.12 * tauPulse);
  const halfTau = tauPulse * 2;
  const atHalf = meanCaught(onsets, halfTau, 0.12 * halfTau);
  const useHalf = atHalf > atPulse * 1.08;
  const bpm = useHalf ? pulse / 2 : pulse;
  const tau = 60 / bpm;
  const share = catchShare(onsets, tau, 0.12 * tau);
  return {
    bpm: Math.round(bpm * 10) / 10,
    pulse: Math.round(pulse * 10) / 10,
    onsets: onsets.length,
    confidence: Math.round(share * 1000) / 1000,
    seconds: Math.round(dur * 100) / 100,
    level: useHalf ? 'half' : 'pulse',
  };
}
