// Offline DSP toolkit, part 1: seeded noise, filters, envelopes, saturation
// and buffer utilities. Pure JavaScript on Float32Array (no Web Audio, no
// DOM), so the same code renders a sound in the game, in the dev harness and
// in Node (tests, WAV export). Every random number comes from a seeded
// generator: a recipe plus a seed is a fixed set of samples on every machine.
// Recipes import everything through ./dsp.js.

/** Sample rate every one-shot is rendered at (the context resamples on playback). */
export const SR = 48000;
/** Sample rate of long beds and loops (wind, drone): nothing up there needs more. */
export const SR_BED = 24000;

const TAU = Math.PI * 2;

/**
 * mulberry32: a small, fast seeded generator.
 * @param {number} seed uint32
 * @returns {() => number} uniform in [0, 1)
 */
export function makeRng(seed) {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform in [lo, hi). */
export const rr = (rnd, lo, hi) => lo + (hi - lo) * rnd();
/** Multiplicative jitter: 1 ± amount. */
export const jit = (rnd, amount) => 1 + (rnd() * 2 - 1) * amount;
export const dbToGain = (db) => Math.pow(10, db / 20);
export const gainToDb = (g) => 20 * Math.log10(Math.max(g, 1e-9));

/** @returns {Float32Array} `seconds` of silence */
export function alloc(seconds, sr = SR) {
  return new Float32Array(Math.max(1, Math.ceil(seconds * sr)));
}

// --------------------------------------------------------------- noise ----

/** White noise in [-1, 1). */
export function white(n, rnd) {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = rnd() * 2 - 1;
  return x;
}

/** Pink noise (Paul Kellet's economy filter), roughly unit peak. */
export function pink(n, rnd) {
  const x = new Float32Array(n);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < n; i++) {
    const w = rnd() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    x[i] = (b0 + b1 + b2 + w * 0.1848) * 0.25;
  }
  return x;
}

/** Brown noise (leaky integrator), roughly unit peak. */
export function brown(n, rnd) {
  const x = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) {
    y = (y + (rnd() * 2 - 1) * 0.06) * 0.997;
    x[i] = y * 3.2;
  }
  return x;
}

// ------------------------------------------------------------- filters ----

const _c = new Float64Array(5);

/**
 * RBJ cookbook biquad coefficients, normalised by a0, written to `out`
 * as [b0, b1, b2, a1, a2].
 * @param {'lp'|'hp'|'bp'|'notch'|'peak'|'loshelf'|'hishelf'} type
 */
export function biquadCoeffs(type, f, q, gainDb, sr, out = _c) {
  const w0 = (TAU * Math.min(Math.max(f, 5), sr * 0.49)) / sr;
  const cs = Math.cos(w0);
  const sn = Math.sin(w0);
  const alpha = sn / (2 * Math.max(q, 0.05));
  let b0;
  let b1;
  let b2;
  let a0;
  let a1;
  let a2;
  if (type === 'lp') {
    b1 = 1 - cs;
    b0 = b1 / 2;
    b2 = b0;
    a0 = 1 + alpha;
    a1 = -2 * cs;
    a2 = 1 - alpha;
  } else if (type === 'hp') {
    b1 = -(1 + cs);
    b0 = (1 + cs) / 2;
    b2 = b0;
    a0 = 1 + alpha;
    a1 = -2 * cs;
    a2 = 1 - alpha;
  } else if (type === 'bp') {
    // constant 0 dB peak gain
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
    a0 = 1 + alpha;
    a1 = -2 * cs;
    a2 = 1 - alpha;
  } else if (type === 'notch') {
    b0 = 1;
    b1 = -2 * cs;
    b2 = 1;
    a0 = 1 + alpha;
    a1 = -2 * cs;
    a2 = 1 - alpha;
  } else {
    const A = Math.pow(10, gainDb / 40);
    if (type === 'peak') {
      b0 = 1 + alpha * A;
      b1 = -2 * cs;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cs;
      a2 = 1 - alpha / A;
    } else {
      const sq = 2 * Math.sqrt(A) * alpha;
      if (type === 'loshelf') {
        b0 = A * (A + 1 - (A - 1) * cs + sq);
        b1 = 2 * A * (A - 1 - (A + 1) * cs);
        b2 = A * (A + 1 - (A - 1) * cs - sq);
        a0 = A + 1 + (A - 1) * cs + sq;
        a1 = -2 * (A - 1 + (A + 1) * cs);
        a2 = A + 1 + (A - 1) * cs - sq;
      } else {
        b0 = A * (A + 1 + (A - 1) * cs + sq);
        b1 = -2 * A * (A - 1 + (A + 1) * cs);
        b2 = A * (A + 1 + (A - 1) * cs - sq);
        a0 = A + 1 - (A - 1) * cs + sq;
        a1 = 2 * (A - 1 - (A + 1) * cs);
        a2 = A + 1 - (A - 1) * cs - sq;
      }
    }
  }
  out[0] = b0 / a0;
  out[1] = b1 / a0;
  out[2] = b2 / a0;
  out[3] = a1 / a0;
  out[4] = a2 / a0;
  return out;
}

/** Filter `x` in place with a fixed biquad (transposed direct form II). */
export function biquad(x, type, f, q = 0.707, gainDb = 0, sr = SR) {
  const c = biquadCoeffs(type, f, q, gainDb, sr);
  const b0 = c[0];
  const b1 = c[1];
  const b2 = c[2];
  const a1 = c[3];
  const a2 = c[4];
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y;
    x[i] = y;
  }
  return x;
}

/**
 * Biquad whose centre / cutoff follows `fAt(seconds)`; coefficients are
 * refreshed every 32 samples. In place.
 * @param {(t: number) => number} fAt
 */
export function biquadSweep(x, type, fAt, q = 0.707, sr = SR, gainDb = 0) {
  let z1 = 0;
  let z2 = 0;
  const n = x.length;
  for (let start = 0; start < n; start += 32) {
    const c = biquadCoeffs(type, fAt(start / sr), q, gainDb, sr);
    const b0 = c[0];
    const b1 = c[1];
    const b2 = c[2];
    const a1 = c[3];
    const a2 = c[4];
    const end = Math.min(n, start + 32);
    for (let i = start; i < end; i++) {
      const v = x[i];
      const y = b0 * v + z1;
      z1 = b1 * v - a1 * y + z2;
      z2 = b2 * v - a2 * y;
      x[i] = y;
    }
  }
  return x;
}

/** Exponential glide helper for biquadSweep: f1 + (f0 - f1) e^(-t / tau). */
export const glide = (f0, f1, tau) => (t) => f1 + (f0 - f1) * Math.exp(-t / tau);

/** One-pole low-pass, in place. */
export function lp1(x, f, sr = SR) {
  const a = 1 - Math.exp((-TAU * f) / sr);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y += a * (x[i] - y);
    x[i] = y;
  }
  return x;
}

/**
 * One-pole low-pass of an exactly periodic buffer, in place, in its steady
 * state: the filter is run once to find the state it has at the loop point
 * and then again from there, so the last sample leads into the first with
 * no step. (Started from zero, a filter makes a loop click at its seam.)
 */
export function lp1Loop(x, f, sr = SR) {
  const a = 1 - Math.exp((-TAU * f) / sr);
  let y = 0;
  for (let i = 0; i < x.length; i++) y += a * (x[i] - y);
  for (let i = 0; i < x.length; i++) {
    y += a * (x[i] - y);
    x[i] = y;
  }
  return x;
}

/** One-pole high-pass, in place. */
export function hp1(x, f, sr = SR) {
  const a = 1 - Math.exp((-TAU * f) / sr);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    y += a * (v - y);
    x[i] = v - y;
  }
  return x;
}

// ----------------------------------------------------------- envelopes ----

/** Multiply by e^(-t / tau), in place. */
export function decay(x, tau, sr = SR) {
  const k = Math.exp(-1 / (tau * sr));
  let g = 1;
  for (let i = 0; i < x.length; i++) {
    x[i] *= g;
    g *= k;
  }
  return x;
}

/**
 * Two-stage decay: (1 - mix) e^(-t/tau1) + mix e^(-t/tau2), with a linear
 * attack of `attack` seconds. In place.
 */
export function decay2(x, tau1, tau2, mix, attack = 0, sr = SR) {
  const k1 = Math.exp(-1 / (tau1 * sr));
  const k2 = Math.exp(-1 / (tau2 * sr));
  let g1 = 1 - mix;
  let g2 = mix;
  const an = Math.floor(attack * sr);
  for (let i = 0; i < x.length; i++) {
    const a = i < an ? i / an : 1;
    x[i] *= (g1 + g2) * a;
    g1 *= k1;
    g2 *= k2;
  }
  return x;
}

/** Multiply by `fn(seconds)`, in place. */
export function shape(x, fn, sr = SR) {
  for (let i = 0; i < x.length; i++) x[i] *= fn(i / sr);
  return x;
}

/** Raised-cosine fade over the first `seconds`, in place. */
export function fadeIn(x, seconds, sr = SR) {
  const n = Math.min(x.length, Math.floor(seconds * sr));
  for (let i = 0; i < n; i++) x[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
  return x;
}

/** Raised-cosine fade over the last `seconds`, in place. */
export function fadeOut(x, seconds, sr = SR) {
  const n = Math.min(x.length, Math.floor(seconds * sr));
  const base = x.length - n;
  for (let i = 0; i < n; i++) x[base + i] *= 0.5 + 0.5 * Math.cos((Math.PI * i) / n);
  return x;
}

/** Attack / hold / release window: sin² in, flat, e^(-t/release) out. In place. */
export function swell(x, attack, hold, release, sr = SR) {
  const an = attack * sr;
  const hn = (attack + hold) * sr;
  const k = Math.exp(-1 / (release * sr));
  let g = 1;
  for (let i = 0; i < x.length; i++) {
    if (i < an) {
      const s = Math.sin((Math.PI * 0.5 * i) / an);
      x[i] *= s * s;
    } else if (i > hn) {
      g *= k;
      x[i] *= g;
    }
  }
  return x;
}

// ----------------------------------------------------------- nonlinear ----

/** tanh saturation normalised so a unit input peak stays near unit. In place. */
export function drive(x, amount) {
  const norm = 1 / Math.tanh(amount);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * amount) * norm;
  return x;
}

/** Soft limiter: linear below `knee`, tanh shoulder up to `ceiling`. In place. */
export function softClip(x, ceiling = 0.98, knee = 0.6) {
  const span = ceiling - knee;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const a = v < 0 ? -v : v;
    if (a > knee) {
      const y = knee + span * Math.tanh((a - knee) / span);
      x[i] = v < 0 ? -y : y;
    }
  }
  return x;
}

// ----------------------------------------------------------- utilities ----

/** dst[offset + i] += src[i] * gain. */
export function mixInto(dst, src, gain = 1, offsetSeconds = 0, sr = SR) {
  const off = Math.max(0, Math.round(offsetSeconds * sr));
  const n = Math.min(src.length, dst.length - off);
  for (let i = 0; i < n; i++) dst[off + i] += src[i] * gain;
  return dst;
}

export function scale(x, g) {
  for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}

export function peak(x) {
  let m = 0;
  for (let i = 0; i < x.length; i++) {
    const a = x[i] < 0 ? -x[i] : x[i];
    if (a > m) m = a;
  }
  return m;
}

export function rms(x, from = 0, to = x.length) {
  let s = 0;
  const end = Math.min(to, x.length);
  for (let i = from; i < end; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, end - from));
}

/** Scale one or more channels together so the loudest sample is `target`. */
export function normalize(channels, target = 0.9) {
  const list = Array.isArray(channels) ? channels : [channels];
  let m = 0;
  for (const c of list) m = Math.max(m, peak(c));
  if (m > 1e-9) for (const c of list) scale(c, target / m);
  return channels;
}

/** Remove DC and anything below `f` (default 25 Hz). In place. */
export function dcBlock(x, f = 25, sr = SR) {
  return hp1(x, f, sr);
}

/**
 * Cut trailing samples below `db` (relative to full scale), keeping a short
 * fade so the buffer ends on zero. Channels are trimmed to the same length.
 * @param {Float32Array[]} channels
 * @returns {Float32Array[]} new arrays (subarray copies)
 */
export function trimTail(channels, db = -66, sr = SR) {
  const thr = dbToGain(db);
  let last = 0;
  for (const c of channels) {
    for (let i = c.length - 1; i > last; i--) {
      if (c[i] > thr || c[i] < -thr) {
        last = i;
        break;
      }
    }
  }
  const n = Math.min(channels[0].length, last + Math.floor(0.012 * sr));
  return channels.map((c) => fadeOut(c.slice(0, n), 0.01, sr));
}

/** @typedef {{sampleRate: number, channels: Float32Array[], loop?: boolean}} Rendered */

/** Wrap one or two channels as a rendered sound. @returns {Rendered} */
export function rendered(channels, sr = SR, loop = false) {
  return { sampleRate: sr, channels: Array.isArray(channels) ? channels : [channels], loop };
}
