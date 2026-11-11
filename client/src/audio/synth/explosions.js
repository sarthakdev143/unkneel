// Grenades and what they do to the listener: the frag blast with its debris
// tail (near and distant versions), the flashbang, the smoke grenade's pop
// and hiss, tinnitus, the heartbeat and the thud of taking a hit.

import {
  SR, makeRng, jit, rr, white, brown, biquad, biquadSweep, glide, lp1, hp1, decay, decay2, sweepSine, modal, grains, drive,
  softClip, mixInto, normalize, dcBlock, trimTail, taps, rendered, fadeIn, fadeOut, swell,
} from './dsp.js';
import { thud } from './parts.js';

const len = (s) => Math.ceil(s * SR);

/**
 * Frag grenade, close: detonation crack, a saturated blast that darkens, a
 * sub thump, then dirt and fragments raining back for two seconds. Stereo.
 */
function fragNear(variant) {
  const rnd = makeRng(0xb1a57 + variant * 7919);
  const dur = 3.2;
  const n = len(dur);
  const chans = [];
  // shared (mono) parts: crack, blast core, sub
  const core = white(n, rnd);
  const tex = white(n, rnd);
  lp1(tex, 500);
  for (let i = 0; i < n; i++) core[i] *= 0.3 + Math.min(1, Math.abs(tex[i]) * 6);
  decay2(core, 0.035, 0.32, 0.4);
  biquad(core, 'peak', 180, 0.8, 9);
  biquadSweep(core, 'lp', glide(14000, 420, 0.16), 0.6);
  normalize(core, 1);
  drive(core, 6);
  const crack = white(len(0.04), rnd);
  hp1(crack, 2200);
  decay(crack, 0.003);
  normalize(crack, 1);
  crack[0] += 1;
  crack[1] -= 0.6;
  const sub = sweepSine(n, 105 * jit(rnd, 0.06), 30, 0.07, SR);
  decay2(sub, 0.12, 0.42, 0.5);
  drive(sub, 1.8);
  const punch = white(n, rnd);
  lp1(punch, 230);
  lp1(punch, 300);
  decay2(punch, 0.06, 0.3, 0.5);
  normalize(punch, 1);
  drive(punch, 3);
  const mono = new Float32Array(n);
  mixInto(mono, core, 1);
  mixInto(mono, crack, 1);
  mixInto(mono, sub, 0.75);
  mixInto(mono, punch, 1.1);
  const dry = Float32Array.from(mono);
  taps(mono, dry, [[0.004, 0.3, 4000], [0.021, 0.2, 2600], [0.047, 0.14, 1800]]);

  for (let ch = 0; ch < 2; ch++) {
    const x = Float32Array.from(mono);
    // the roar rolling away
    const roar = white(n, rnd);
    decay2(roar, 0.25, 0.75, 0.5, 0.03);
    biquadSweep(roar, 'lp', glide(3800, 300, 0.5), 0.6);
    biquad(roar, 'hp', 60, 0.7);
    mixInto(x, normalize(roar, 1), 0.5);
    const rumble = brown(n, rnd);
    lp1(rumble, 140);
    decay2(rumble, 0.4, 0.9, 0.5, 0.05);
    mixInto(x, normalize(rumble, 1), 0.45);
    // echoes off the far walls
    const e = white(len(0.2), rnd);
    decay(e, 0.05);
    biquad(e, 'bp', 320, 0.6);
    normalize(e, 1);
    taps(x, e, [[rr(rnd, 0.16, 0.24), 0.5 * (ch ? 1 : 0.5), 1600], [rr(rnd, 0.34, 0.5), 0.34 * (ch ? 0.5 : 1), 1100], [rr(rnd, 0.62, 0.85), 0.2, 800]]);
    // debris: fragments first (bright, sparse), then dirt and gravel falling back
    const frags = grains(n, rnd, 26, 0.9, 0.0025, SR, 1.4, 0.12);
    biquad(frags, 'bp', 4200, 0.6);
    mixInto(x, normalize(frags, 1), 0.2);
    const dirt = grains(n, rnd, 150, 1.9, 0.006, SR, 1.1, 0.35);
    biquad(dirt, 'bp', 1500, 0.5);
    for (let i = 0; i < n; i++) dirt[i] *= Math.max(0, 1 - i / (2.5 * SR));
    mixInto(x, normalize(dirt, 1), 0.28);
    const patter = grains(n, rnd, 60, 1.6, 0.012, SR, 1, 0.5);
    biquad(patter, 'bp', 500, 0.7);
    for (let i = 0; i < n; i++) patter[i] *= Math.max(0, 1 - i / (2.6 * SR));
    mixInto(x, normalize(patter, 1), 0.2);
    chans.push(x);
  }
  for (const x of chans) {
    biquad(x, 'loshelf', 120, 0.7, 4);
    dcBlock(x, 24);
  }
  normalize(chans, 1.7);
  for (const x of chans) softClip(x, 1, 0.5);
  return rendered(normalize(trimTail(chans, -60), 0.97));
}

/** Frag grenade from far away: a soft-edged boom and the roll of its echo. Mono. */
function fragFar(variant) {
  const rnd = makeRng(0xfa7b00 + variant * 104729);
  const dur = 2.6;
  const n = len(dur);
  const x = white(n, rnd);
  decay2(x, 0.08, 0.5, 0.5, 0.006);
  biquad(x, 'peak', 150, 0.8, 8);
  biquadSweep(x, 'lp', glide(1400, 260, 0.3), 0.6);
  normalize(x, 1);
  drive(x, 3);
  const sub = sweepSine(n, 80, 32, 0.08, SR);
  decay2(sub, 0.15, 0.5, 0.5);
  fadeIn(sub, 0.006);
  mixInto(x, sub, 0.8);
  const rumble = brown(n, rnd);
  lp1(rumble, 160);
  decay2(rumble, 0.4, 0.9, 0.5, 0.08);
  mixInto(x, normalize(rumble, 1), 0.6);
  const dry = Float32Array.from(x);
  taps(x, dry, [[rr(rnd, 0.25, 0.35), 0.4, 600], [rr(rnd, 0.55, 0.75), 0.25, 420], [rr(rnd, 1.0, 1.2), 0.12, 320]]);
  dcBlock(x, 24);
  const [t] = trimTail([x], -58);
  return rendered(normalize(t, 0.85));
}

/** Flashbang: a hard, bright, very fast bang with a metallic after-ring. Stereo. */
function flash(variant) {
  const rnd = makeRng(0xf1a54 + variant * 31337);
  const dur = 1.5;
  const n = len(dur);
  const chans = [];
  const body = white(n, rnd);
  decay2(body, 0.012, 0.09, 0.3);
  biquad(body, 'peak', 2600, 0.7, 7);
  biquad(body, 'peak', 700, 0.8, 5);
  biquadSweep(body, 'lp', glide(18000, 3000, 0.08), 0.6);
  normalize(body, 1);
  drive(body, 6);
  const crack = white(len(0.03), rnd);
  hp1(crack, 3500);
  decay(crack, 0.0018);
  normalize(crack, 1);
  crack[0] += 1;
  crack[1] -= 0.7;
  const thump = sweepSine(n, 230, 70, 0.02, SR);
  decay(thump, 0.05);
  const ring = modal(n, [[2950, 0.16, 1], [4370, 0.12, 0.7], [6120, 0.08, 0.5], [1810, 0.1, 0.4]], SR, rnd);
  fadeIn(ring, 0.004);
  for (let ch = 0; ch < 2; ch++) {
    const x = new Float32Array(n);
    mixInto(x, body, 1);
    mixInto(x, crack, 1.2);
    mixInto(x, thump, 0.6);
    mixInto(x, ring, 0.1);
    const air = white(n, rnd);
    decay2(air, 0.08, 0.3, 0.4, 0.01);
    biquadSweep(air, 'lp', glide(7000, 900, 0.2), 0.6);
    biquad(air, 'hp', 200, 0.7);
    mixInto(x, normalize(air, 1), 0.3);
    const e = Float32Array.from(body.subarray(0, len(0.1)));
    taps(x, e, [[rr(rnd, 0.07, 0.11), 0.3 * (ch ? 1 : 0.5), 3000], [rr(rnd, 0.17, 0.26), 0.17 * (ch ? 0.5 : 1), 2000]]);
    dcBlock(x, 40);
    chans.push(x);
  }
  normalize(chans, 1.6);
  for (const x of chans) softClip(x, 1, 0.5);
  return rendered(normalize(trimTail(chans, -60), 0.97));
}

/** Smoke grenade: the fuse pops, then the canister vents for four seconds. Mono. */
function smoke(variant) {
  const rnd = makeRng(0x530c3 + variant * 2713);
  const dur = 4.5;
  const n = len(dur);
  const x = new Float32Array(n);
  mixInto(x, thud(rnd, 260, 0.02, 1400), 0.9, 0);
  const pop = white(len(0.05), rnd);
  biquad(pop, 'bp', 2100, 0.8);
  decay(pop, 0.006);
  mixInto(x, normalize(pop, 1), 0.9, 0);
  const hiss = white(n, rnd);
  const flut = white(n, rnd);
  lp1(flut, 14);
  normalize(flut, 1);
  for (let i = 0; i < n; i++) hiss[i] *= 0.6 + 0.4 * flut[i];
  biquadSweep(hiss, 'bp', (t) => 5200 - 2600 * (t / dur), 0.7);
  biquad(hiss, 'hp', 900, 0.7);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    hiss[i] *= Math.min(1, t / 0.08) * Math.exp(-t / 1.5);
  }
  mixInto(x, normalize(hiss, 1), 0.5, 0.02);
  const [t] = trimTail([fadeOut(x, 0.3)], -62);
  return rendered(normalize(t, 0.75));
}

/**
 * Tinnitus: a tight cluster of very high partials that beat against each
 * other, rendered at full length; the engine fades it over the stun time. Mono.
 */
function tinnitus() {
  const dur = 6;
  const n = len(dur);
  const x = new Float32Array(n);
  const parts = [[4180, 1], [4236, 0.7], [6270, 0.35], [8350, 0.18], [3310, 0.15]];
  for (const [f, a] of parts) {
    for (let i = 0; i < n; i++) x[i] += a * Math.sin((2 * Math.PI * f * i) / SR + f);
  }
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    x[i] *= Math.min(1, t / 0.03) * (0.35 + 0.65 * Math.exp(-t / 2.2));
  }
  fadeOut(x, 0.6);
  return rendered(normalize(x, 0.5));
}

/**
 * One heartbeat: lub, then a lighter dub. Mono. Each is a short damped thud
 * of the chest: its weight sits between 150 and 400 Hz (the second to
 * fourth harmonics of the pulse and the body's own knock), with the 50-100
 * Hz fundamental kept 6 dB under them, so the beat is heard on laptop
 * speakers and small earbuds and is not a sub-bass thump on headphones.
 */
function heartbeat(variant) {
  const rnd = makeRng(0x4ea27 + variant * 613);
  const n = len(0.55);
  const x = new Float32Array(n);
  const beat = (f, tau) => {
    const b = new Float32Array(len(0.25));
    // the pulse and its harmonics, each sliding down as the muscle relaxes; the higher, the shorter
    for (const [h, a, t] of [[1, 0.5, 1], [2, 1, 0.8], [3, 0.8, 0.65], [4, 0.5, 0.5]]) {
      const part = sweepSine(b.length, f * h, f * h * 0.6, 0.03, SR, h * 0.9);
      decay(part, tau * t);
      mixInto(b, part, a);
    }
    fadeIn(b, 0.004);
    // the knock of the chest wall
    const body = white(len(0.2), rnd);
    biquad(body, 'bp', 250 * jit(rnd, 0.06), 0.9);
    lp1(body, 600);
    decay(body, tau * 0.6);
    mixInto(b, normalize(body, 1), 0.9);
    return normalize(b, 1);
  };
  mixInto(x, beat(92 * jit(rnd, 0.04), 0.055), 1, 0);
  mixInto(x, beat(108 * jit(rnd, 0.04), 0.042), 0.62, 0.21 * jit(rnd, 0.05));
  normalize(x, 1);
  drive(x, 1.8);
  lp1(x, 900);
  dcBlock(x, 40);
  const [t] = trimTail([x], -56);
  return rendered(normalize(t, 0.42));
}

/** Being hit: a dull blow to the body with the breath knocked out. Mono. */
function hitTaken(variant) {
  const rnd = makeRng(0x7a4e2 + variant * 4099);
  const n = len(0.4);
  const x = new Float32Array(n);
  mixInto(x, thud(rnd, 85 * jit(rnd, 0.08), 0.05, 300), 1, 0);
  const slap = white(len(0.06), rnd);
  biquad(slap, 'bp', 1300 * jit(rnd, 0.1), 0.7);
  decay(slap, 0.008);
  mixInto(x, normalize(slap, 1), 0.4, 0);
  const breath = white(len(0.2), rnd);
  biquad(breath, 'bp', 900, 0.8);
  swell(breath, 0.02, 0.02, 0.05);
  mixInto(x, normalize(breath, 1), 0.12, 0.03);
  drive(x, 2);
  const [t] = trimTail([x], -56);
  return rendered(normalize(t, 0.85));
}

/** @returns {Array<{id: string, cat: string, variants: number, heavy?: boolean, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function explosionSounds() {
  return [
    { id: 'explosion:frag', cat: 'explosion', variants: 2, heavy: true, render: fragNear },
    { id: 'explosion:frag_far', cat: 'explosion_far', variants: 2, heavy: true, render: fragFar },
    { id: 'explosion:flash', cat: 'explosion', variants: 2, heavy: true, render: flash },
    { id: 'explosion:smoke', cat: 'smoke', variants: 1, heavy: true, render: smoke },
    { id: 'tinnitus', cat: 'body', variants: 1, heavy: true, render: tinnitus },
    { id: 'heartbeat', cat: 'body', variants: 3, render: heartbeat },
    { id: 'hit:taken', cat: 'body', variants: 3, render: hitTaken },
  ];
}
