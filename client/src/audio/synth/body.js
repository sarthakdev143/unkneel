// The player's own body under load (CONTRACT 5.2 rule 13 and 9.11): a breath (an inhale, then a
// louder exhale), the gasp of running out of air, and the thump of the body taking a landing.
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

/** @returns {Array<{id: string, cat: string, variants: number, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function bodySounds() {
  const list = [];
  const add = (id, variants, make) => {
    const index = list.length;
    list.push({
      id,
      cat: 'body',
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
  return list;
}
