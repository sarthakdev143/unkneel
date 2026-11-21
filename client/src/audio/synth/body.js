// The player's own body under load (CONTRACT 5.2 rule 13 and 9.11): a breath (an inhale, then a
// louder exhale), the gasp of running out of air, and the thump of the body taking a landing; and the
// shooter's own round through the stock (`punch:<soundClass>`, the low "felt" layer a first-person
// shot has in Call of Duty and Battlefield that a shot heard from outside does not).
// Mono, normalised here; the level is set where they play (vitals.js, wiring.js).

import {
  SR, makeRng, jit, white, biquad, biquadSweep, lp1, hp1, decay, sweepSine, mixInto, normalize, dcBlock, trimTail, rendered,
  fadeIn, fadeOut, swell,
} from './dsp.js';

const len = (s) => Math.ceil(s * SR);

/** Noise through two band-passes along `fAt` (Hz over seconds): an airy, throaty band. */
function airBand(n, rnd, fAt, q) {
  const x = white(n, rnd);
  biquadSweep(x, 'bp', fAt, q);
  biquadSweep(x, 'bp', fAt, q);
  return normalize(x, 1);
}

/** One breath: an inhale rising through 0.9-1.4 kHz, a short catch, then a louder exhale falling through 0.9-0.5 kHz. */
function breath(rnd) {
  const inT = 0.3 * jit(rnd, 0.1);
  const gap = 0.07 * jit(rnd, 0.2);
  const outT = 0.5 * jit(rnd, 0.08);
  const x = new Float32Array(len(inT + gap + outT + 0.04));
  const inLo = 900 * jit(rnd, 0.06);
  const inHi = 1400 * jit(rnd, 0.06);
  const inhale = airBand(len(inT), rnd, (t) => inLo + (inHi - inLo) * Math.min(1, t / inT), 1.3);
  swell(inhale, inT * 0.55, inT * 0.15, inT * 0.12);
  fadeOut(inhale, 0.04);
  mixInto(x, inhale, 0.5, 0);
  const outHi = 900 * jit(rnd, 0.06);
  const outLo = 500 * jit(rnd, 0.06);
  const exhale = airBand(len(outT), rnd, (t) => outHi + (outLo - outHi) * Math.min(1, t / outT), 1.1);
  swell(exhale, outT * 0.18, outT * 0.2, outT * 0.2);
  fadeOut(exhale, outT * 0.3);
  mixInto(x, exhale, 1, inT + gap);
  hp1(x, 280);
  lp1(x, 2600);
  return x;
}

/** Running out of air: a sharp inhaled noise burst at 1-2 kHz with a brief voiced catch near 200 Hz. */
function gasp(rnd) {
  const x = new Float32Array(len(0.4));
  const lo = 1100 * jit(rnd, 0.08);
  const hi = 1900 * jit(rnd, 0.08);
  const burst = airBand(len(0.26), rnd, (t) => lo + (hi - lo) * Math.min(1, t / 0.12), 1.2);
  swell(burst, 0.03, 0.06, 0.05);
  fadeOut(burst, 0.03);
  mixInto(x, burst, 1, 0);
  // the throat catching: a short voiced buzz, its harmonics sliding down a little
  const f = 205 * jit(rnd, 0.06);
  const voice = new Float32Array(len(0.12));
  for (const [h, a] of [[1, 1], [2, 0.6], [3, 0.35], [4, 0.2]]) mixInto(voice, sweepSine(voice.length, f * h * 1.08, f * h, 0.05, SR, h), a);
  fadeIn(voice, 0.008);
  decay(voice, 0.04);
  mixInto(x, normalize(voice, 1), 0.35, 0.05 * jit(rnd, 0.2));
  hp1(x, 120);
  return x;
}

/** The body taking a landing: a damped 110 -> 70 Hz thump and a short 200-300 Hz knock. */
function landThud(rnd) {
  const x = new Float32Array(len(0.34));
  const f0 = 110 * jit(rnd, 0.06);
  const body = sweepSine(len(0.32), f0, f0 * 0.64, 0.06, SR);
  fadeIn(body, 0.003);
  decay(body, 0.075);
  mixInto(x, body, 1, 0);
  const knock = white(len(0.08), rnd);
  biquad(knock, 'bp', 250 * jit(rnd, 0.1), 1.4);
  decay(knock, 0.022);
  mixInto(x, normalize(knock, 1), 0.28, 0.002);
  lp1(x, 900);
  return x;
}

/**
 * The punch of each sound class (WeaponDef.soundClass): a pitch-falling thump (f0 -> f1 Hz, the fall's time
 * constant `sweep`), its decay `tau` (seconds), the stock's slap on the shoulder (`slap`, a share) and how
 * hard the second harmonic sounds (`h2`: what a laptop speaker can play of it).
 */
export const PUNCH = Object.freeze({
  ar: { f0: 125, f1: 56, sweep: 0.028, tau: 0.055, slap: 0.4, h2: 0.32 },
  br: { f0: 112, f1: 48, sweep: 0.034, tau: 0.075, slap: 0.45, h2: 0.3 },
  smg: { f0: 150, f1: 70, sweep: 0.02, tau: 0.042, slap: 0.35, h2: 0.34 },
  shotgun: { f0: 112, f1: 44, sweep: 0.04, tau: 0.1, slap: 0.55, h2: 0.45 },
  sniper: { f0: 108, f1: 42, sweep: 0.045, tau: 0.11, slap: 0.55, h2: 0.45 },
  lmg: { f0: 115, f1: 50, sweep: 0.03, tau: 0.068, slap: 0.42, h2: 0.3 },
  pistol: { f0: 165, f1: 82, sweep: 0.018, tau: 0.036, slap: 0.3, h2: 0.36 },
  revolver: { f0: 128, f1: 58, sweep: 0.03, tau: 0.075, slap: 0.42, h2: 0.3 },
});

/** The round felt through the stock: a damped, falling thump, its octave, and the slap of the stock. */
function recoilPunch(rnd, p) {
  const n = len(p.tau * 3.5 + 0.02);
  const x = new Float32Array(n);
  const f0 = p.f0 * jit(rnd, 0.04);
  const f1 = p.f1 * jit(rnd, 0.04);
  const body = sweepSine(n, f0, f1, p.sweep, SR);
  fadeIn(body, 0.0015);
  decay(body, p.tau);
  mixInto(x, body, 1, 0);
  const octave = sweepSine(n, f0 * 2, f1 * 2, p.sweep, SR, 0.4);
  fadeIn(octave, 0.0015);
  decay(octave, p.tau * 0.55);
  mixInto(x, octave, p.h2, 0);
  const slap = white(len(0.04), rnd);
  lp1(slap, 380);
  lp1(slap, 380);
  hp1(slap, 55);
  decay(slap, 0.009);
  mixInto(x, normalize(slap, 1), p.slap, 0);
  // Gone with the blow: the last of the ring is faded out rather than left to hum.
  fadeOut(x, p.tau * 1.2);
  return x;
}

/** @returns {Array<{id: string, cat: string, variants: number, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function bodySounds() {
  const list = [];
  const add = (id, variants, make, cat = 'body') => {
    const index = list.length;
    list.push({
      id,
      cat,
      variants,
      render(variant) {
        const rnd = makeRng(0xb0d7 ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(variant + 1, 0x85ebca6b));
        const x = make(rnd);
        dcBlock(x, 25);
        normalize(x, 1);
        const [t] = trimTail([x], -60);
        return rendered(normalize(t, 0.5));
      },
    });
  };
  add('breath', 4, breath);
  add('gasp', 2, gasp);
  add('land_thud', 2, landThud);
  for (const cls of Object.keys(PUNCH)) add(`punch:${cls}`, 3, (rnd) => recoilPunch(rnd, PUNCH[cls]), 'punch');
  return list;
}
