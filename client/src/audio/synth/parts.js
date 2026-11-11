// Small physical building blocks shared by the foley, mechanism and impact
// recipes: every one returns a new mono Float32Array at SR.

import { SR, jit, rr, white, biquad, biquadSweep, lp1, hp1, decay, decay2, modal, drive, mixInto, normalize, swell } from './dsp.js';

const len = (seconds) => Math.max(8, Math.ceil(seconds * SR));

/**
 * A hard metallic click: a few inharmonic modes and a noise tick.
 * @param {() => number} rnd
 * @param {number} hz     pitch centre of the part (small parts: 3-6 kHz, heavy parts: 1-2 kHz)
 * @param {number} [ringTau] seconds the metal rings
 * @param {number} [tick] level of the noise tick against the modes
 */
export function click(rnd, hz, ringTau = 0.006, tick = 0.8) {
  const n = len(Math.max(0.03, ringTau * 8));
  const x = new Float32Array(n);
  // machined parts meeting: several rough resonances, each a narrow band of
  // noise, with only a trace of clean ring
  const ratios = [1, 1.59, 2.47, 3.81];
  const gains = [1, 0.7, 0.5, 0.3];
  for (let i = 0; i < ratios.length; i++) {
    const f = hz * ratios[i] * jit(rnd, 0.05);
    if (f < 18000) mixInto(x, bandBurst(rnd, f, 9, ringTau / (1 + i * 0.4)), gains[i]);
  }
  mixInto(x, modal(n, [[hz * 1.59 * jit(rnd, 0.04), ringTau * 0.8, 1]], SR, rnd), 0.18);
  const t = white(Math.min(n, len(0.012)), rnd);
  hp1(t, Math.min(9000, hz * 0.9));
  decay(t, 0.002);
  mixInto(x, t, tick);
  return normalize(x, 1);
}

/** A narrow band of noise that dies away: the rough ring of a real part. */
function bandBurst(rnd, hz, q, tau) {
  const x = white(len(Math.max(0.01, tau * 7)), rnd);
  biquad(x, 'bp', hz, q);
  decay(x, tau);
  return normalize(x, 1);
}

/**
 * A dull body knock: something with mass seating against something else.
 * @param {number} hz    body resonance (120-500 Hz)
 * @param {number} [tau] seconds
 */
export function thunk(rnd, hz, tau = 0.03) {
  const n = len(tau * 8);
  const x = new Float32Array(n);
  mixInto(x, bandBurst(rnd, hz * jit(rnd, 0.05), 3.5, tau * 0.8), 1);
  mixInto(x, bandBurst(rnd, hz * 2.3 * jit(rnd, 0.06), 4, tau * 0.45), 0.5);
  mixInto(x, bandBurst(rnd, hz * 4.1 * jit(rnd, 0.06), 4, tau * 0.25), 0.25);
  const b = white(n, rnd);
  lp1(b, hz * 3);
  decay(b, tau * 0.25);
  mixInto(x, normalize(b, 1), 0.2);
  return normalize(x, 1);
}

/**
 * Metal sliding on metal or polymer: band-passed noise whose centre moves,
 * broken up by stick-slip roughness.
 * @param {number} dur   seconds
 * @param {number} f0    Hz at the start
 * @param {number} f1    Hz at the end
 * @param {number} [q]
 * @param {number} [grit] 0..1 depth of the stick-slip texture
 */
export function scrape(rnd, dur, f0, f1, q = 1.4, grit = 0.6) {
  const n = len(dur);
  const x = white(n, rnd);
  const tex = white(n, rnd);
  lp1(tex, 260);
  normalize(tex, 1);
  for (let i = 0; i < n; i++) x[i] *= 1 - grit + grit * Math.min(1, Math.abs(tex[i]) * 2.5);
  biquadSweep(x, 'bp', (t) => f0 + (f1 - f0) * (t / dur), q);
  swell(x, dur * 0.25, dur * 0.4, dur * 0.12);
  return normalize(x, 1);
}

/**
 * Loose small parts knocking: `count` clicks scattered over `dur`.
 * @param {number} hz centre pitch of the parts
 */
export function rattle(rnd, dur, count, hz, ringTau = 0.004) {
  const x = new Float32Array(len(dur + 0.04));
  for (let i = 0; i < count; i++) {
    mixInto(x, click(rnd, hz * rr(rnd, 0.7, 1.4), ringTau * rr(rnd, 0.6, 1.4), 0.6), rr(rnd, 0.3, 1), rr(rnd, 0, dur));
  }
  return normalize(x, 1);
}

/**
 * Fabric moving: a soft, low swish.
 * @param {number} dur
 * @param {number} [hz] band centre
 */
export function cloth(rnd, dur, hz = 900) {
  const n = len(dur);
  const x = white(n, rnd);
  const tex = white(n, rnd);
  lp1(tex, 40);
  normalize(tex, 1);
  for (let i = 0; i < n; i++) x[i] *= 0.4 + 0.6 * Math.abs(tex[i]);
  biquad(x, 'bp', hz * jit(rnd, 0.15), 0.5);
  lp1(x, hz * 3);
  swell(x, dur * 0.35, dur * 0.15, dur * 0.2);
  return normalize(x, 1);
}

/**
 * Air moved by something fast: a whoosh whose pitch rises to `fPeak` and
 * falls again.
 */
export function whoosh(rnd, dur, fLow, fPeak, q = 1.2, peakAt = 0.45) {
  const n = len(dur);
  const x = white(n, rnd);
  biquadSweep(x, 'bp', (t) => {
    const u = t / dur;
    const k = u < peakAt ? u / peakAt : 1 - (u - peakAt) / (1 - peakAt);
    return fLow + (fPeak - fLow) * k * k;
  }, q);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const k = u < peakAt ? u / peakAt : 1 - (u - peakAt) / (1 - peakAt);
    x[i] *= k * k * (3 - 2 * k);
  }
  return normalize(x, 1);
}

/**
 * A short saturated noise knock with a body resonance: fists, boots, bodies.
 */
export function thud(rnd, hz, tau, lpHz) {
  const n = len(tau * 9);
  const x = white(n, rnd);
  lp1(x, lpHz);
  lp1(x, lpHz * 1.5);
  decay2(x, tau * 0.3, tau, 0.5);
  normalize(x, 1);
  drive(x, 2.5);
  // only a hint of pitch: a body, not a drum
  const m = modal(n, [[hz * jit(rnd, 0.06), tau * 0.7, 1], [hz * 1.7, tau * 0.4, 0.3]], SR, rnd);
  mixInto(x, m, 0.3);
  return normalize(x, 1);
}

/**
 * Noise ringing in a narrow band: struck sheet metal, glass, a hollow panel.
 * Rougher than a pure mode, which is what real objects sound like.
 */
export function ringNoise(rnd, hz, q, tau) {
  const x = white(len(tau * 7), rnd);
  biquad(x, 'bp', hz * jit(rnd, 0.05), q);
  biquad(x, 'bp', hz * jit(rnd, 0.05), q * 0.6);
  decay(x, tau);
  return normalize(x, 1);
}

/** Assemble parts on a timeline: `[part, seconds, gain]`. Returns a new buffer. */
export function assemble(seconds, items) {
  const x = new Float32Array(len(seconds));
  for (const [part, at, gain] of items) mixInto(x, part, gain, at);
  return x;
}
