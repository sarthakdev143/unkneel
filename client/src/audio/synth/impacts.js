// World reactions to projectiles: bullet impacts per impact class, ricochets,
// the supersonic crack and the whizz of a near miss, ejected casings landing
// on four kinds of ground, and a grenade body bouncing.

import { IMPACT_CLASSES } from '../../../../shared/materials.js';
import {
  SR, makeRng, jit, rr, white, biquad, biquadSweep, lp1, hp1, decay, decay2, modal, grains, drive, mixInto, normalize,
  trimTail, rendered, dcBlock, sweepSine, taps, swell,
} from './dsp.js';
import { thud, thunk, click, assemble, scrape, ringNoise } from './parts.js';

const len = (s) => Math.ceil(s * SR);

/** The bullet itself arriving: a very short, very bright snap. */
function snap(rnd, hp, tau) {
  const x = white(len(0.02), rnd);
  hp1(x, hp);
  decay(x, tau);
  x[0] += 0.7;
  return normalize(x, 1);
}

/**
 * What the round knocks loose: a spray of fragments. The first ones are the
 * big ones leaving the hole; what is still falling at the end of `span` is
 * dust, so the spray thins out and dies away instead of ending on a clack.
 */
function debris(rnd, count, span, hz, q = 0.6, tick = 0.003) {
  const x = grains(len(span + 0.08), rnd, count, span, tick, SR, 1.6, 0.006);
  biquad(x, 'bp', hz * jit(rnd, 0.12), q);
  decay(x, span * 0.3);
  return normalize(x, 1);
}

function puff(rnd, dur, hz) {
  const x = white(len(dur), rnd);
  biquad(x, 'bp', hz, 0.5);
  swell(x, 0.006, 0.01, dur * 0.3);
  return normalize(x, 1);
}

/** @type {Record<string, (rnd: () => number) => Float32Array>} keyed by impact class */
const IMPACT = {
  stone: (rnd) => assemble(0.5, [
    [snap(rnd, 2500, 0.0015), 0, 1],
    [thud(rnd, 260, 0.012, 1400), 0, 0.4],
    [debris(rnd, 24, 0.3, 3200), 0.004, 0.75],
    [puff(rnd, 0.16, 1700), 0.002, 0.35],
  ]),
  plaster: (rnd) => assemble(0.5, [
    [snap(rnd, 1800, 0.002), 0, 0.8],
    [thud(rnd, 200, 0.018, 900), 0, 0.55],
    [debris(rnd, 28, 0.38, 1900, 0.5, 0.005), 0.006, 0.8],
    [puff(rnd, 0.22, 1100), 0.002, 0.45],
  ]),
  dirt: (rnd) => assemble(0.5, [
    [thud(rnd, 95, 0.035, 380), 0, 1],
    [puff(rnd, 0.22, 900), 0.002, 0.55],
    [debris(rnd, 12, 0.28, 1500, 0.5, 0.006), 0.02, 0.35],
  ]),
  sand: (rnd) => assemble(0.5, [
    [thud(rnd, 80, 0.03, 260), 0, 0.7],
    [puff(rnd, 0.26, 2600), 0.001, 0.8],
    [debris(rnd, 20, 0.25, 4200, 0.5, 0.002), 0.03, 0.2],
  ]),
  metal(rnd) {
    // plate steel: a bright spang of many rough, inharmonic resonances
    const f = rr(rnd, 1100, 1700);
    const ring = new Float32Array(len(0.4));
    for (const [ratio, tau, g] of [[1, 0.05, 1], [1.47, 0.045, 0.9], [2.09, 0.035, 0.8], [2.56, 0.03, 0.7], [3.4, 0.022, 0.6], [4.3, 0.016, 0.5], [5.9, 0.012, 0.4]]) {
      mixInto(ring, ringNoise(rnd, f * ratio * jit(rnd, 0.04), 22, tau), g);
    }
    const tone = modal(len(0.3), [[f * 1.47, 0.06, 1], [f * 2.56, 0.04, 0.6]], SR, rnd);
    mixInto(ring, tone, 0.22);
    return assemble(0.5, [
      [snap(rnd, 3000, 0.0012), 0, 1],
      [normalize(ring, 1), 0.0005, 0.8],
      [thunk(rnd, 320, 0.02), 0, 0.35],
      [debris(rnd, 8, 0.14, 5200, 0.8, 0.0015), 0.004, 0.3],
    ]);
  },
  wood(rnd) {
    const f = rr(rnd, 260, 380);
    const knock = modal(len(0.2), [[f, 0.028, 1], [f * 2.2, 0.018, 0.6], [f * 3.9, 0.01, 0.4]], SR, rnd);
    return assemble(0.45, [
      [snap(rnd, 1500, 0.002), 0, 0.8],
      [knock, 0, 0.9],
      [debris(rnd, 9, 0.16, 2300, 0.9, 0.004), 0.004, 0.45],
      [scrape(rnd, 0.05, 1800, 900, 1.5, 0.9), 0.002, 0.3],
    ]);
  },
  glass(rnd) {
    const shards = new Float32Array(len(0.6));
    for (let i = 0; i < 18; i++) {
      const sh = ringNoise(rnd, rr(rnd, 3200, 9500), 18, rr(rnd, 0.004, 0.018));
      mixInto(shards, sh, rr(rnd, 0.2, 0.8), Math.pow(rnd(), 1.8) * 0.4);
    }
    return assemble(0.6, [
      [snap(rnd, 4000, 0.001), 0, 1],
      [thud(rnd, 400, 0.008, 2500), 0, 0.3],
      [normalize(shards, 1), 0.001, 0.6],
      [debris(rnd, 30, 0.38, 6500, 0.5, 0.0015), 0.004, 0.7],
    ]);
  },
  rubber: (rnd) => assemble(0.35, [
    [thud(rnd, 150, 0.03, 500), 0, 1],
    [sweepSine(len(0.12), 260, 150, 0.03).map((v, i) => v * Math.exp(-i / (0.03 * SR))), 0, 0.35],
    [puff(rnd, 0.06, 800), 0, 0.2],
  ]),
  soft: (rnd) => assemble(0.35, [
    [thud(rnd, 100, 0.03, 300), 0, 1],
    [puff(rnd, 0.12, 700), 0.001, 0.5],
    [debris(rnd, 6, 0.12, 1100, 0.5, 0.006), 0.01, 0.15],
  ]),
  flesh(rnd) {
    const wet = white(len(0.1), rnd);
    biquad(wet, 'bp', 1500 * jit(rnd, 0.15), 0.7);
    lp1(wet, 3200);
    decay2(wet, 0.006, 0.025, 0.4);
    return assemble(0.35, [
      [thud(rnd, 120, 0.035, 340), 0, 1],
      [normalize(wet, 1), 0.001, 0.6],
      [puff(rnd, 0.08, 600), 0.002, 0.3],
    ]);
  },
};

/** A bullet tumbling away after glancing off something hard: a falling whine. */
function ricochet(rnd) {
  const dur = rr(rnd, 0.35, 0.6);
  const n = len(dur);
  const f0 = rr(rnd, 2600, 4600);
  const f1 = f0 * rr(rnd, 0.35, 0.55);
  const x = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const f = f0 + (f1 - f0) * Math.pow(u, 0.6);
    // the tumble: a fast wobble that slows down
    const wob = 1 + 0.035 * Math.sin(2 * Math.PI * (70 - 40 * u) * (i / SR));
    ph += (2 * Math.PI * f * wob) / SR;
    x[i] = (Math.sin(ph) + 0.35 * Math.sin(2.02 * ph)) * Math.pow(1 - u, 1.6);
  }
  const air = white(n, rnd);
  biquadSweep(air, 'bp', (t) => f0 + (f1 - f0) * Math.pow(t / dur, 0.6), 5);
  for (let i = 0; i < n; i++) air[i] *= Math.pow(1 - i / n, 1.4);
  mixInto(x, normalize(air, 1), 0.7);
  x[0] = 0;
  return normalize(x, 1);
}

/** The shock wave of a supersonic round passing: a dry, razor-thin crack. */
function sonicCrack(rnd) {
  const n = len(0.25);
  const x = white(len(0.02), rnd);
  hp1(x, 2800);
  decay(x, rr(rnd, 0.0007, 0.0012));
  const out = new Float32Array(n);
  out[0] = 1;
  out[1] = -0.8;
  mixInto(out, normalize(x, 1), 0.9);
  // its own tiny echo off the ground and a breath of air behind it
  taps(out, Float32Array.from(out.subarray(0, len(0.02))), [[rr(rnd, 0.003, 0.007), 0.35, 6000], [rr(rnd, 0.014, 0.03), 0.16, 3500]]);
  const air = white(n, rnd);
  biquad(air, 'bp', 3000, 0.5);
  decay2(air, 0.02, 0.06, 0.4, 0.002);
  mixInto(out, normalize(air, 1), 0.12);
  return out;
}

/** A round going by: a fast doppler zip, pitch and level falling as it leaves. */
function whizz(rnd) {
  const dur = rr(rnd, 0.16, 0.24);
  const n = len(dur);
  const f0 = rr(rnd, 3800, 5600);
  const x = white(n, rnd);
  biquadSweep(x, 'bp', (t) => f0 * (1 - 0.62 * Math.pow(t / dur, 0.5)), 3.2);
  const y = white(n, rnd);
  biquadSweep(y, 'bp', (t) => f0 * 0.5 * (1 - 0.6 * Math.pow(t / dur, 0.5)), 2);
  mixInto(x, y, 0.6);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    x[i] *= Math.min(1, u / 0.12) * Math.pow(1 - u, 1.3);
  }
  return normalize(x, 1);
}

/** Brass / hull modes per casing type: [base Hz, ring seconds, body Hz]. */
const CASING = {
  rifle: { f: 3400, tau: 0.016, ratios: [1, 1.52, 2.24, 2.96, 3.9], body: 0 },
  pistol: { f: 4700, tau: 0.012, ratios: [1, 1.47, 2.11, 3.02], body: 0 },
  shotgun: { f: 1250, tau: 0.007, ratios: [1, 1.8, 2.9], body: 420 },
};

/**
 * A casing landing: two or three bounces, each quicker and quieter.
 * @param {'rifle'|'pistol'|'shotgun'} type
 * @param {'hard'|'metal'|'wood'|'soft'} ground
 */
function casing(rnd, type, ground) {
  const c = CASING[type] || CASING.rifle;
  if (ground === 'soft') {
    return assemble(0.2, [[thud(rnd, 180, 0.012, 600), 0, 1], [click(rnd, c.f * 0.5, 0.002, 0.3), 0, 0.15]]);
  }
  const ringMul = ground === 'metal' ? 1.5 : ground === 'wood' ? 0.45 : 1;
  const bright = ground === 'wood' ? 0.5 : 1;
  const out = new Float32Array(len(0.7));
  let t = 0;
  let gap = rr(rnd, 0.09, 0.14);
  let amp = 1;
  const bounces = 3 + (rnd() < 0.5 ? 1 : 0);
  for (let b = 0; b < bounces; b++) {
    const f = c.f * jit(rnd, 0.07);
    const ring = modal(len(0.2), c.ratios.map((r, i) => [f * r, c.tau * ringMul / (1 + i * 0.35), bright / (1 + i * 0.6)]), SR, rnd);
    mixInto(out, ring, amp * 0.6, t);
    for (let i = 0; i < c.ratios.length; i++) mixInto(out, ringNoise(rnd, f * c.ratios[i], 16, c.tau * ringMul * 0.8), (amp * 0.5 * bright) / (1 + i * 0.5), t);
    mixInto(out, click(rnd, c.f * 0.8, 0.002, 1), amp * 0.5, t);
    if (c.body) mixInto(out, thunk(rnd, c.body, 0.012), amp * 0.9, t);
    if (ground === 'metal') mixInto(out, modal(len(0.15), [[rr(rnd, 700, 1100), 0.04, 1], [rr(rnd, 1500, 2100), 0.03, 0.6]], SR, rnd), amp * 0.3, t);
    if (ground === 'wood') mixInto(out, thunk(rnd, 300, 0.014), amp * 0.5, t);
    t += gap;
    gap *= rr(rnd, 0.5, 0.65);
    amp *= rr(rnd, 0.45, 0.6);
  }
  return out;
}

/** A 400 g steel grenade body hitting the ground. */
function grenadeBounce(rnd, ground) {
  const f = 1150 * jit(rnd, 0.08);
  const ringTau = ground === 'metal' ? 0.07 : ground === 'soft' ? 0.006 : ground === 'wood' ? 0.02 : 0.035;
  const ring = modal(len(0.4), [[f, ringTau, 1], [f * 1.94, ringTau * 0.8, 0.7], [f * 3.1, ringTau * 0.5, 0.5], [f * 4.7, ringTau * 0.3, 0.3]], SR, rnd);
  const items = [
    [thud(rnd, ground === 'soft' ? 95 : 150, 0.02, ground === 'soft' ? 300 : 700), 0, 1],
    [ring, 0, ground === 'soft' ? 0.15 : 0.6],
  ];
  if (ground !== 'soft') items.push([click(rnd, 2100, 0.004), 0, 0.6]);
  if (ground === 'metal') items.push([modal(len(0.35), [[rr(rnd, 380, 520), 0.09, 1], [rr(rnd, 900, 1300), 0.06, 0.6]], SR, rnd), 0, 0.5]);
  if (ground === 'wood') items.push([thunk(rnd, 220, 0.03), 0, 0.8]);
  if (ground === 'soft') items.push([puff(rnd, 0.1, 900), 0, 0.4]);
  return assemble(0.45, items);
}

export const GROUND_KINDS = Object.freeze(['hard', 'metal', 'wood', 'soft']);

/** @returns {Array<{id: string, cat: string, variants: number, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function impactSounds() {
  const list = [];
  const add = (id, cat, variants, peak, make, trimDb = -58) => {
    const index = list.length;
    list.push({
      id,
      cat,
      variants,
      render(variant) {
        const rnd = makeRng(0x1a9ac7 ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(variant + 1, 0x85ebca6b));
        const x = make(rnd);
        dcBlock(x, 40);
        drive(x, 1.3);
        const [t] = trimTail([x], trimDb);
        return rendered(normalize(t, peak));
      },
    });
  };
  for (const cls of IMPACT_CLASSES) add(`impact:${cls}`, 'impact', 3, cls === 'flesh' ? 0.6 : 0.8, IMPACT[cls] || IMPACT.stone);
  add('ricochet', 'impact', 4, 0.42, ricochet);
  add('crack', 'crack', 4, 0.9, sonicCrack);
  add('whizz', 'crack', 4, 0.5, whizz);
  for (const type of Object.keys(CASING)) {
    for (const ground of GROUND_KINDS) add(`shell:${type}:${ground}`, 'shell', ground === 'soft' ? 2 : 3, ground === 'soft' ? 0.2 : 0.45, (rnd) => casing(rnd, type, ground));
  }
  for (const ground of GROUND_KINDS) add(`bounce:${ground}`, 'bounce', 2, 0.7, (rnd) => grenadeBounce(rnd, ground));
  return list;
}
