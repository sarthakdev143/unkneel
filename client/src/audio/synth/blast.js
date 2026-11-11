// The physics of a gunshot, as building blocks. A shot is not a burst of
// noise with an envelope: it is one pressure wave leaving the muzzle (a
// Friedlander pulse: instant rise, a millisecond of overpressure, a longer
// and shallower suction), the torn gas jet behind it, and then that same
// wave arriving again and again from the ground and from every surface
// around the shooter. The first arrivals are separate and sharp, later ones
// crowd together and lose their top. `spread` builds that field by adding
// delayed, aged copies of the muzzle wave itself, so what follows the crack
// has the colour and the grain of the weapon, never of a noise generator.

import { SR, biquad, lp1, hp1 } from './dsp.js';

/**
 * Friedlander blast wave with unit peak: (1 - u) e^(-b u), u = t / tPos.
 * With b = 1 the suction exactly cancels the overpressure (no net impulse),
 * and the spectrum peaks at 1 / (2 pi tPos) Hz.
 * @param {number} tPos positive-phase duration, seconds (calibre and charge)
 * @param {number} [b]  decay constant of the wave
 */
export function friedlander(tPos, b = 1) {
  const span = tPos * SR;
  const n = Math.max(8, Math.ceil(span * 10));
  const x = new Float32Array(n);
  const fade = Math.floor(n * 0.75);
  for (let i = 0; i < n; i++) {
    const u = i / span;
    const v = (1 - u) * Math.exp(-b * u);
    x[i] = i > fade ? v * (1 - (i - fade) / (n - fade)) : v;
  }
  return x;
}

/**
 * The N-wave of a supersonic bullet: a jump up, a straight fall through
 * zero, a jump back. Unit peak.
 * @param {number} dur seconds between the two shocks (about bullet length / speed)
 */
export function nWave(dur) {
  const n = Math.max(4, Math.round(dur * SR));
  const x = new Float32Array(n + 1);
  for (let i = 0; i < n; i++) x[i] = 1 - (2 * i) / (n - 1);
  return x;
}

/**
 * The gas jet behind the blast: turbulence that tears for a few
 * milliseconds. Band-limited noise under a fast rise and an exponential fall.
 * @param {() => number} rnd
 * @param {{tau: number, rise?: number, hp: number, lp: number}} o
 */
export function gasJet(rnd, o) {
  const n = Math.ceil(o.tau * 7 * SR);
  const x = new Float32Array(n);
  const rise = Math.max(1, (o.rise || 0.0002) * SR);
  const k = Math.exp(-1 / (o.tau * SR));
  let e = 1;
  for (let i = 0; i < n; i++) {
    x[i] = (rnd() * 2 - 1) * e * (1 - Math.exp(-i / rise));
    e *= k;
  }
  hp1(x, o.hp);
  lp1(x, o.lp);
  let m = 0;
  for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) for (let i = 0; i < n; i++) x[i] /= m;
  return x;
}

/**
 * @typedef {Object} FieldSpec  the reflections around a shooter
 * @property {number} len      seconds the field lasts
 * @property {number} first    seconds before the first surface answers
 * @property {number} dense    arrivals per second once they have crowded together
 * @property {number} grow     seconds until they have (density rises with the square of time)
 * @property {number} tau1     fast decay of the field's level, seconds
 * @property {number} tau2     slow decay, seconds
 * @property {number} mix      share of the slow stage
 * @property {number} [attack] seconds the field takes to swell (a wide bore pushes air for longer)
 * @property {number} level    level of the field against the direct wave
 * @property {number} lp0      low-pass of the first arrivals, Hz
 * @property {number} lp1      low-pass of the last, Hz
 * @property {Array<[number, number, number]>} [fixed]  named arrivals: [seconds, gain, lowpassHz] (the ground, a wall)
 */

/**
 * @typedef {Object} Field
 * @property {number} count
 * @property {number} fixed   how many of the first entries are named arrivals (absolute gains)
 * @property {Float32Array} at    seconds
 * @property {Float32Array} gain
 * @property {Uint8Array} stage   index into the aged copies of the source
 * @property {Float32Array} stageHz low-pass of each stage
 */

const STAGES = 6;

/**
 * Lay out a field of reflections. Arrival times are a Poisson process whose
 * rate grows with t^2 (the number of image sources inside a growing sphere)
 * up to `dense`; each arrival's gain is set so the field's RMS level follows
 * `level` times the two-stage decay whatever the local density (for a source
 * of unit energy; `spread` normalises by the source), with a random sign.
 * The layout belongs to the weapon and the place: pass the weapon's own
 * generator so every round meets the same surfaces.
 * @param {() => number} own
 * @param {FieldSpec} o
 * @returns {Field}
 */
export function reflectionField(own, o) {
  const max = Math.ceil(o.dense * o.len) + 64;
  const at = new Float32Array(max);
  const gain = new Float32Array(max);
  const stage = new Uint8Array(max);
  const stageHz = new Float32Array(STAGES);
  for (let s = 0; s < STAGES; s++) stageHz[s] = o.lp0 * Math.pow(o.lp1 / o.lp0, s / (STAGES - 1));
  let count = 0;
  let fixed = 0;
  const stageOf = (t) => Math.min(STAGES - 1, Math.floor(STAGES * Math.sqrt(t / o.len)));
  for (const f of o.fixed || []) {
    at[count] = f[0];
    gain[count] = f[1];
    // the nearest stage to the low-pass asked for
    let best = 0;
    for (let s = 1; s < STAGES; s++) if (Math.abs(Math.log(stageHz[s] / f[2])) < Math.abs(Math.log(stageHz[best] / f[2]))) best = s;
    stage[count++] = best;
    fixed++;
  }
  // Thinning: candidates arrive at the full rate, and each is kept with the
  // probability that the rate at its own time allows.
  const floor = o.dense * 0.02;
  let t = o.first;
  while (count < max) {
    t += -Math.log(1 - own() * 0.9999) / o.dense;
    if (t >= o.len) break;
    const g = t / o.grow;
    const rate = Math.min(o.dense, floor + o.dense * g * g);
    if (own() * o.dense > rate) continue;
    const env = ((1 - o.mix) * Math.exp(-t / o.tau1) + o.mix * Math.exp(-t / o.tau2)) * (o.attack ? 1 - Math.exp(-t / o.attack) : 1);
    at[count] = t;
    gain[count] = (o.level * env * (own() < 0.5 ? -1 : 1) * (0.45 + 1.1 * own())) / Math.sqrt(rate);
    stage[count++] = stageOf(t);
  }
  return { count, fixed, at, gain, stage, stageHz };
}

/**
 * Add the field's arrivals of `src` into `out`: each is a delayed copy of
 * the source, aged (low-passed) by how far it travelled. `rnd` moves every
 * arrival by up to `jitter` seconds and `wobble` of its level, so two rounds
 * are never the same samples while the weapon keeps its voice.
 * @param {Float32Array} out
 * @param {Float32Array} src
 * @param {Field} field
 * @param {() => number} rnd
 * @param {number} [jitter] seconds
 * @param {number} [wobble] spread of each arrival's level between rounds (0.3: 0.85 .. 1.15)
 */
export function spread(out, src, field, rnd, jitter = 0.00005, wobble = 0.14) {
  /** @type {Float32Array[]} */
  const aged = [];
  for (let s = 0; s < field.stageHz.length; s++) {
    const c = Float32Array.from(src);
    lp1(c, field.stageHz[s]);
    if (s > 1) lp1(c, field.stageHz[s] * 1.6);
    aged.push(c);
  }
  const n = out.length;
  const m = src.length;
  // random arrivals of gain g at rate r carry the power r g^2 E, E = the source's energy in seconds
  let energy = 0;
  for (let i = 0; i < m; i++) energy += src[i] * src[i];
  const norm = 1 / Math.sqrt(Math.max(energy / SR, 1e-12));
  for (let k = 0; k < field.count; k++) {
    const start = Math.max(0, Math.round((field.at[k] + (rnd() - 0.5) * jitter) * SR));
    const fixed = k < field.fixed;
    const g = field.gain[k] * (fixed ? 1 : norm) * (1 - wobble / 2 + wobble * rnd());
    const a = aged[field.stage[k]];
    const end = Math.min(m, n - start);
    for (let i = 0; i < end; i++) out[start + i] += a[i] * g;
  }
  return out;
}

/**
 * Colour a source with the weapon's own resonances (bore, chamber, muzzle
 * device, receiver): a few heavily damped peaks, `[hz, q, dB]`.
 * @param {Float32Array} x
 * @param {Array<[number, number, number]>} formants
 */
export function resonate(x, formants) {
  for (const [hz, q, db] of formants) biquad(x, 'peak', hz, q, db);
  return x;
}
