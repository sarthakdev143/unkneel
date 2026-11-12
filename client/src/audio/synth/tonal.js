// Tonal voices for the musical parts of the mix: stings, medals, hit
// confirmation and the menu theme. Everything here is built to be easy on the
// ear for hours of play:
//
//   - harmonic partials only (whole-number ratios), so nothing buzzes or clangs;
//   - pitched material lives in the mid register (roughly 150 Hz - 2.5 kHz),
//     where a low saw stack would read as a horn;
//   - every voice opens with a short sin² attack, so no note starts on a click;
//   - chords are built from consonant intervals (thirds, fifths, sixths,
//     added ninths), never from neighbouring semitones.
//
// The voices take a sample rate so the menu theme can render at SR_BED.

import { SR, white, biquadSweep, lp1, hp1, mixInto, drive } from './dspCore.js';

const TAU = Math.PI * 2;

/** MIDI note number to Hz (A4 = 69 = 440 Hz). */
export const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

/**
 * Add one sine partial with a sin² attack and an exponential decay.
 * Uses the two-term recurrence for the oscillator and an incremental envelope.
 */
function partial(x, f, amp, attack, tau, sr, phase = 0, from = 0) {
  if (f <= 0 || f >= sr * 0.46 || amp === 0) return;
  const w = (TAU * f) / sr;
  const k = 2 * Math.cos(w);
  let y1 = Math.sin(phase - w);
  let y2 = Math.sin(phase - 2 * w);
  const an = Math.max(1, Math.floor(attack * sr));
  const kd = Math.exp(-1 / (tau * sr));
  const end = Math.min(x.length, from + an + Math.ceil(tau * sr * 8));
  let g = 1;
  for (let i = from; i < end; i++) {
    const y = k * y1 - y2;
    y2 = y1;
    y1 = y;
    const j = i - from;
    let e;
    if (j < an) {
      const s = Math.sin((Math.PI * 0.5 * j) / an);
      e = s * s;
    } else {
      g *= kd;
      e = g;
    }
    x[i] += amp * e * y;
  }
}

/**
 * A glass bell / celesta: harmonic partials whose upper members die first,
 * with a faint chorus on the fundamental.
 * @param {number} n samples
 * @param {number} f Hz
 * @param {number} tau decay of the fundamental, seconds
 */
export function glass(n, f, tau, sr = SR, bright = 1) {
  const x = new Float32Array(n);
  partial(x, f, 1, 0.003, tau, sr, 0.3);
  partial(x, f * 1.0021, 0.32, 0.003, tau * 0.9, sr, 1.9);
  partial(x, f * 2, 0.3 * bright, 0.002, tau * 0.5, sr, 0.7);
  partial(x, f * 3, 0.1 * bright, 0.002, tau * 0.3, sr, 2.2);
  partial(x, f * 4, 0.05 * bright, 0.0015, tau * 0.2, sr, 1.1);
  hp1(x, Math.min(f * 0.5, 180), sr);
  return x;
}

/**
 * Two-operator FM with a falling index: a bright, struck attack that settles
 * into a round tone (an electric-piano / mallet colour). The modulator ratio
 * is a whole number, so every sideband is harmonic.
 * @param {{ratio?: number, index?: number, indexTau?: number, tau?: number, attack?: number}} [o]
 */
export function fm(n, f, o = {}, sr = SR) {
  const ratio = o.ratio ?? 2;
  const index = o.index ?? 2;
  const indexTau = o.indexTau ?? 0.1;
  const tau = o.tau ?? 0.6;
  const attack = Math.max(1, Math.floor((o.attack ?? 0.004) * sr));
  const x = new Float32Array(n);
  const wc = (TAU * f) / sr;
  const wm = wc * ratio;
  const kI = Math.exp(-1 / (indexTau * sr));
  const kA = Math.exp(-1 / (tau * sr));
  let I = index;
  let g = 1;
  const end = Math.min(n, attack + Math.ceil(tau * sr * 8));
  for (let i = 0; i < end; i++) {
    let e;
    if (i < attack) {
      const s = Math.sin((Math.PI * 0.5 * i) / attack);
      e = s * s;
    } else {
      g *= kA;
      e = g;
    }
    x[i] = e * Math.sin(wc * i + I * Math.sin(wm * i));
    I *= kI;
  }
  return x;
}

/**
 * A warm pad note: detuned voices of a soft, mostly-fundamental tone with an
 * attack / hold / release envelope, darkened by a gentle low-pass.
 * @param {number} attack seconds @param {number} hold seconds @param {number} release seconds (time constant)
 * @param {{bright?: number, voices?: number[], phase?: number}} [o]
 */
export function pad(n, f, attack, hold, release, sr = SR, o = {}) {
  const bright = o.bright ?? 1;
  const voices = o.voices ?? [-0.004, 0, 0.0045];
  const x = new Float32Array(n);
  const an = Math.max(1, Math.floor(attack * sr));
  const hn = Math.floor((attack + hold) * sr);
  const kr = Math.exp(-1 / (release * sr));
  const end = Math.min(n, hn + Math.ceil(release * sr * 7));
  const parts = [[1, 1], [2, 0.2 * bright], [3, 0.06 * bright], [4, 0.025 * bright]];
  let v = 0;
  for (const det of voices) {
    for (const [h, a] of parts) {
      const fr = f * (1 + det) * h;
      if (fr >= sr * 0.45) continue;
      const w = (TAU * fr) / sr;
      const k = 2 * Math.cos(w);
      const ph = (o.phase ?? 0) + v * 2.39 + h * 0.77;
      let y1 = Math.sin(ph - w);
      let y2 = Math.sin(ph - 2 * w);
      for (let i = 0; i < end; i++) {
        const y = k * y1 - y2;
        y2 = y1;
        y1 = y;
        x[i] += a * y;
      }
      v++;
    }
  }
  // envelope
  let g = 1;
  for (let i = 0; i < n; i++) {
    if (i >= end) {
      x[i] = 0;
      continue;
    }
    if (i < an) {
      const s = Math.sin((Math.PI * 0.5 * i) / an);
      x[i] *= s * s;
    } else if (i > hn) {
      g *= kr;
      x[i] *= g;
    }
  }
  lp1(x, 1700 + 1300 * bright, sr);
  const norm = 1 / voices.length;
  for (let i = 0; i < n; i++) x[i] *= norm;
  return x;
}

/**
 * A clean cinematic low hit: a sine that drops a little into `f` and decays,
 * lightly saturated so it still reads on small speakers.
 */
export function sub(n, f, tau, sr = SR) {
  const x = new Float32Array(n);
  let ph = 0;
  const kg = Math.exp(-1 / (0.035 * sr));
  const kd = Math.exp(-1 / (tau * sr));
  const an = Math.floor(0.002 * sr);
  let d = f * 0.9;
  let g = 1;
  for (let i = 0; i < n; i++) {
    ph += (TAU * (f + d)) / sr;
    d *= kg;
    const e = i < an ? i / an : (g *= kd);
    x[i] = e * Math.sin(ph);
  }
  drive(x, 1.3);
  hp1(x, 28, sr);
  return x;
}

/** The air of an impact: a short burst of soft, darkened noise. */
export function air(n, rnd, lpHz = 2600, tau = 0.06, sr = SR) {
  const x = white(n, rnd);
  lp1(x, lpHz, sr);
  lp1(x, lpHz * 1.4, sr);
  hp1(x, 180, sr);
  const k = Math.exp(-1 / (tau * sr));
  const an = Math.floor(0.0015 * sr);
  let g = 1;
  for (let i = 0; i < n; i++) x[i] *= i < an ? i / an : (g *= k);
  return x;
}

/** A soft rising noise swell (a reversed breath), `dur` seconds to its peak. */
export function riser(n, rnd, dur, f0 = 500, f1 = 4500, sr = SR) {
  const x = white(n, rnd);
  biquadSweep(x, 'bp', (t) => f0 * Math.pow(f1 / f0, Math.min(1, t / dur)), 0.9, sr);
  const peakAt = Math.max(1, Math.floor(dur * sr));
  for (let i = 0; i < n; i++) x[i] *= i < peakAt ? Math.pow(i / peakAt, 2.2) : 0;
  return x;
}

/** Mix a mono voice into a stereo pair at `pan` (-1 left .. 1 right), equal power. */
export function place(l, r, src, gain, at, pan = 0, sr = SR) {
  const a = ((pan + 1) * Math.PI) / 4;
  mixInto(l, src, gain * Math.cos(a), at, sr);
  mixInto(r, src, gain * Math.sin(a), at, sr);
}
