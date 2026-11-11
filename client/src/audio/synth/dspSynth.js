// Offline DSP toolkit, part 2: oscillators, modal synthesis, reflections,
// a small reverb, seamless loops and grain bursts. Recipes import everything
// through ./dsp.js.

import { SR, makeRng, lp1, mixInto } from './dspCore.js';

const TAU = Math.PI * 2;

// --------------------------------------------------------- oscillators ----

/**
 * Sine whose frequency glides f0 -> f1 with time constant `tau`.
 * @returns {Float32Array}
 */
export function sweepSine(n, f0, f1, tau, sr = SR, phase = 0) {
  const x = new Float32Array(n);
  let ph = phase;
  const k = Math.exp(-1 / (tau * sr));
  let d = f0 - f1;
  for (let i = 0; i < n; i++) {
    x[i] = Math.sin(ph);
    ph += (TAU * (f1 + d)) / sr;
    d *= k;
  }
  return x;
}

/**
 * Sum of exponentially damped sines (modal synthesis): the ring of a struck
 * object. Partials are `[frequencyHz, decaySeconds, amplitude]`.
 * @param {Array<[number, number, number]>} partials
 * @returns {Float32Array}
 */
export function modal(n, partials, sr = SR, rnd = null) {
  const x = new Float32Array(n);
  for (let p = 0; p < partials.length; p++) {
    const f = partials[p][0];
    if (f >= sr * 0.48) continue;
    const tau = partials[p][1];
    const amp = partials[p][2];
    // Resonator recurrence: y[n] = 2 r cos(w) y[n-1] - r^2 y[n-2].
    const r = Math.exp(-1 / (tau * sr));
    const w = (TAU * f) / sr;
    const c1 = 2 * r * Math.cos(w);
    const c2 = r * r;
    const ph = rnd ? rnd() * TAU : Math.PI * 0.5;
    let y1 = amp * Math.sin(ph - w) / r;
    let y2 = amp * Math.sin(ph - 2 * w) / (r * r);
    const len = Math.min(n, Math.ceil(tau * sr * 9));
    for (let i = 0; i < len; i++) {
      const y = c1 * y1 - c2 * y2;
      y2 = y1;
      y1 = y;
      x[i] += y;
    }
  }
  return x;
}

/** Detuned additive tone: partials `[ratio, amp]` on fundamental `f` with vibrato. */
export function tone(n, f, partials, sr = SR, vibHz = 0, vibDepth = 0, phase = 0) {
  const x = new Float32Array(n);
  for (let p = 0; p < partials.length; p++) {
    const fr = f * partials[p][0];
    if (fr >= sr * 0.45) continue;
    const amp = partials[p][1];
    let ph = phase + p * 1.7;
    const base = (TAU * fr) / sr;
    for (let i = 0; i < n; i++) {
      x[i] += amp * Math.sin(ph);
      ph += vibHz > 0 ? base * (1 + vibDepth * Math.sin((TAU * vibHz * i) / sr + p)) : base;
    }
  }
  return x;
}

// ------------------------------------------------------- space and time ----

/**
 * Add delayed, optionally darkened copies of `src` into `dst`: discrete
 * reflections. Taps are `[seconds, gain, lowpassHz?]`.
 */
export function taps(dst, src, list, sr = SR) {
  for (const [t, g, lpHz] of list) {
    if (lpHz) {
      const copy = Float32Array.from(src);
      lp1(copy, lpHz, sr);
      mixInto(dst, copy, g, t, sr);
    } else {
      mixInto(dst, src, g, t, sr);
    }
  }
  return dst;
}

/** Feedback comb with a damped loop, added into a new buffer. */
function comb(x, delay, feedback, damp, sr) {
  const d = Math.max(1, Math.round(delay * sr));
  const line = new Float32Array(d);
  const y = new Float32Array(x.length);
  let idx = 0;
  let store = 0;
  for (let i = 0; i < x.length; i++) {
    const o = line[idx];
    store = o * (1 - damp) + store * damp;
    line[idx] = x[i] + store * feedback;
    y[i] = o;
    if (++idx === d) idx = 0;
  }
  return y;
}

/** Schroeder all-pass, in place. */
export function allpass(x, delay, g = 0.5, sr = SR) {
  const d = Math.max(1, Math.round(delay * sr));
  const line = new Float32Array(d);
  let idx = 0;
  for (let i = 0; i < x.length; i++) {
    const o = line[idx];
    const v = x[i] + o * g;
    line[idx] = v;
    x[i] = o - v * g;
    if (++idx === d) idx = 0;
  }
  return x;
}

/**
 * Small Schroeder reverb for tails baked into a sound (stings, room tails):
 * four damped combs into two all-passes. Returns the WET signal only, the
 * same length as `x` (pad `x` with silence for the tail you want).
 * @param {{size?: number, decay?: number, damp?: number, seed?: number}} [o]
 */
export function reverb(x, o = {}, sr = SR) {
  const size = o.size ?? 1;
  const fb = o.decay ?? 0.78;
  const damp = o.damp ?? 0.35;
  const rnd = makeRng(o.seed ?? 7);
  const delays = [0.0297, 0.0371, 0.0411, 0.0437].map((d) => d * size * (1 + 0.04 * (rnd() - 0.5)));
  const y = new Float32Array(x.length);
  for (const d of delays) mixInto(y, comb(x, d, fb, damp, sr), 0.25);
  allpass(y, 0.005 * size, 0.6, sr);
  allpass(y, 0.0017 * size, 0.6, sr);
  return y;
}

/**
 * Make `x` loop seamlessly: the last `xfade` seconds are cross-faded into the
 * head and cut off. Returns a new, shorter array.
 */
export function makeLoop(x, xfade, sr = SR) {
  const xn = Math.min(Math.floor(xfade * sr), Math.floor(x.length / 2));
  const n = x.length - xn;
  const y = x.slice(0, n);
  for (let i = 0; i < xn; i++) {
    const a = i / xn;
    // equal-power: the two halves are uncorrelated noise-like material
    y[i] = y[i] * Math.sin(a * Math.PI * 0.5) + x[n + i] * Math.cos(a * Math.PI * 0.5);
  }
  return y;
}

/**
 * A burst of short grains (debris, gravel, crumble): `count` decaying noise
 * ticks scattered over `span` seconds with density falling off by `skew`.
 * @returns {Float32Array}
 */
export function grains(n, rnd, count, span, tickTau, sr = SR, skew = 2, start = 0) {
  const x = new Float32Array(n);
  for (let g = 0; g < count; g++) {
    const at = Math.floor((start + span * Math.pow(rnd(), skew)) * sr);
    const amp = 0.3 + 0.7 * rnd();
    const tau = tickTau * (0.5 + rnd());
    const len = Math.min(n - at, Math.ceil(tau * sr * 7));
    const k = Math.exp(-1 / (tau * sr));
    let e = amp;
    for (let i = 0; i < len; i++) {
      x[at + i] += (rnd() * 2 - 1) * e;
      e *= k;
    }
  }
  return x;
}
