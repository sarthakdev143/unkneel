// Generated impulse responses for the two convolution reverbs. They are the
// tail of every gunshot (each round feeds them; nothing restarts) and the
// space around everything else.
//
// Outdoor: open ground with hard surfaces at a distance. Nothing for the
// first 70 ms, then separate returns (a wall, the far side of the yard, the
// buildings beyond), each a tight cluster of arrivals, later and duller than
// the one before; under them a scatter that starts sparse and crowds
// together while it darkens, and the ground's low roll.
// Indoor: close walls. Arrivals from 3 ms, dense at once, a short boxy decay.
// Stereo, decorrelated, fixed energy.

import { SR, makeRng, rr, biquad, biquadSweep, glide, hp1, lp1, mixInto, rendered } from './dsp.js';

const len = (s) => Math.ceil(s * SR);

function energy(chans) {
  let e = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) e += c[i] * c[i];
  return e;
}

/** Scale channels together to a total energy of `target` per channel. */
function setEnergy(chans, target) {
  const g = Math.sqrt((target * chans.length) / Math.max(energy(chans), 1e-12));
  for (const c of chans) for (let i = 0; i < c.length; i++) c[i] *= g;
  return chans;
}

/** A few arrivals within `span` seconds: one surface is never one reflection. */
function cluster(rnd, span, count, lpHz) {
  const x = new Float32Array(len(span + 0.004));
  for (let j = 0; j < count; j++) {
    const at = j === 0 ? 0 : Math.floor(rnd() * rnd() * span * SR);
    x[at] += (rnd() < 0.5 ? -1 : 1) * (j === 0 ? 1 : 0.3 + 0.5 * rnd());
  }
  lp1(x, lpHz);
  lp1(x, lpHz * 1.6);
  return x;
}

/**
 * Scatter: arrivals that start separate and crowd together. A sample
 * carries one with a probability that grows with t^2 up to `dense` arrivals
 * per second, scaled so the power follows `env` whatever the density.
 */
function scatter(n, rnd, from, full, dense, env) {
  const x = new Float32Array(n);
  const start = Math.floor(from * SR);
  const top = Math.min(1, dense / SR);
  for (let i = start; i < n; i++) {
    const u = (i - start) / SR / full;
    const p = Math.min(top, 0.004 * top + top * u * u);
    if (rnd() < p) x[i] = ((rnd() * 2 - 1) * env(i / SR)) / Math.sqrt(p);
  }
  return x;
}

/**
 * @typedef {Object} OutdoorSpec
 * @property {number} seconds
 * @property {number} echoes    how many separate returns
 * @property {number} echoGain  level of each return against the one before
 * @property {number} dense     arrivals per second the scatter grows to
 * @property {number} full      seconds until it has
 * @property {number} tau       slow decay of the scatter, seconds
 * @property {[number, number, number]} share   energy of the returns, the scatter and the ground's roll
 */
/** @type {OutdoorSpec} */
export const OUTDOOR = Object.freeze({ seconds: 2.6, echoes: 9, echoGain: 0.76, dense: 400, full: 0.45, tau: 0.34, share: [0.4, 0.52, 0.08] });

/** @param {OutdoorSpec} [o] */
export function outdoorIr(o = OUTDOOR) {
  const rnd = makeRng(0x0a7d002);
  const n = len(o.seconds);
  const echoes = [new Float32Array(n), new Float32Array(n)];
  let t = rr(rnd, 0.074, 0.09);
  for (let k = 0; k < o.echoes && t < o.seconds - 0.3; k++) {
    const side = k % 2;
    const g = Math.pow(o.echoGain, k);
    const hz = Math.max(700, 5600 * Math.pow(0.79, k));
    for (let ch = 0; ch < 2; ch++) {
      mixInto(echoes[ch], cluster(rnd, 0.006 + 0.004 * k, 3 + (k >> 1), hz), g * (ch === side ? 1 : 0.42), t + (ch === side ? 0 : 0.0005));
    }
    t += rr(rnd, 0.045, 0.095) * (1 + k * 0.3);
  }
  const wash = [];
  const low = [];
  // the ground's roll is shared by both channels: bass stays in the middle
  const roll = scatter(n, rnd, 0.05, 0.05, SR, (s) => Math.exp(-s / 0.3) * (1 - Math.exp(-s / 0.08)));
  lp1(roll, 150);
  lp1(roll, 220);
  hp1(roll, 45);
  for (let ch = 0; ch < 2; ch++) {
    const x = scatter(n, rnd, 0.06, o.full, o.dense, (s) => (0.55 * Math.exp(-s / (o.tau * 0.4)) + 0.45 * Math.exp(-s / o.tau)) * (1 - Math.exp(-s / 0.05)));
    biquadSweep(x, 'lp', glide(5200, 520, 0.42), 0.6);
    hp1(x, 150);
    wash.push(x);
    low.push(roll);
  }
  // shares of the energy: the separate returns, the scatter under them, the roll
  setEnergy(echoes, o.share[0]);
  setEnergy(wash, o.share[1]);
  setEnergy(low, o.share[2]);
  const chans = [0, 1].map((ch) => {
    const x = new Float32Array(n);
    mixInto(x, echoes[ch], 1);
    mixInto(x, wash[ch], 1);
    mixInto(x, low[ch], 1);
    // end on silence
    const fade = len(0.25);
    for (let i = 0; i < fade; i++) x[n - 1 - i] *= i / fade;
    return x;
  });
  return rendered(setEnergy(chans, 0.5));
}

/** Interior room: dense early reflections from 3 ms, RT60 about 0.7 s, boxy. */
export function indoorIr() {
  const rnd = makeRng(0x12d002);
  const n = len(1.0);
  const chans = [];
  for (let ch = 0; ch < 2; ch++) {
    const x = scatter(n, rnd, 0.003, 0.03, SR, (s) => (0.5 * Math.exp(-s / 0.045) + 0.5 * Math.exp(-s / 0.11)) * (1 - Math.exp(-s / 0.004)));
    biquadSweep(x, 'lp', glide(8000, 1300, 0.17), 0.6);
    hp1(x, 170);
    // walls a few metres away: the first arrivals stand out of the wash
    for (let k = 0; k < 12; k++) {
      const at = rr(rnd, 0.003, 0.055);
      mixInto(x, cluster(rnd, 0.002, 2, rr(rnd, 3000, 8000)), rr(rnd, 0.35, 1) * (1 - at * 9) * 0.5, at);
    }
    biquad(x, 'peak', 310, 1, 4); // the box
    const fade = len(0.15);
    for (let i = 0; i < fade; i++) x[n - 1 - i] *= i / fade;
    chans.push(x);
  }
  return rendered(setEnergy(chans, 0.5));
}
