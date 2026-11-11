// Ambience: the looping beds of each map (wind, water, dry gusts, interior
// room tone), the looping prop emitters (generator, condenser, barrel fire)
// and the menu drone. Beds and loops are rendered at SR_BED and are exactly
// periodic or cross-faded, so they loop without a seam. The far-away
// one-shots live in ambientShots.js.

import {
  SR_BED, makeRng, rr, white, brown, pink, biquad, biquadSweep, lp1, lp1Loop, hp1, decay, modal, grains, drive, mixInto, normalize,
  rendered, swell, makeLoop, fadeIn,
} from './dsp.js';
import { ambientShotSounds } from './ambientShots.js';

const TAU = Math.PI * 2;
const B = SR_BED;
const lenB = (s) => Math.ceil(s * B);

/**
 * A slow, exactly periodic modulation curve over `n` samples: a few sines
 * with whole numbers of cycles, so a loop multiplied by it stays seamless.
 * Returns values in [lo, hi].
 */
function drift(n, rnd, lo, hi, cycles = [1, 2, 3, 5]) {
  const m = new Float32Array(n);
  const parts = cycles.map((c) => [c, rnd() * TAU, 1 / Math.sqrt(c)]);
  let norm = 0;
  for (const p of parts) norm += p[2];
  // evaluated at control rate (every 64 samples) and interpolated
  const at = (i) => {
    let v = 0;
    for (const [c, ph, a] of parts) v += a * Math.sin((TAU * c * i) / n + ph);
    return lo + (hi - lo) * (0.5 + (0.5 * v) / norm);
  };
  let a = at(0);
  for (let start = 0; start < n; start += 64) {
    const b = at(start + 64);
    const end = Math.min(n, start + 64);
    for (let i = start; i < end; i++) m[i] = a + ((b - a) * (i - start)) / 64;
    a = b;
  }
  return m;
}

/** Finish a stereo noise bed: cross-fade loop, level. */
function bed(chans, loopSeconds, peak) {
  const out = chans.map((c) => makeLoop(c, c.length / B - loopSeconds, B));
  return rendered(normalize(out, peak), B, true);
}

/** Wind over open ground: a wide low roar that breathes, with a higher air layer. */
function windBed(seed, o) {
  const rnd = makeRng(seed);
  const loop = o.loop;
  const n = lenB(loop + 1.5);
  const chans = [];
  for (let ch = 0; ch < 2; ch++) {
    const low = brown(n, rnd);
    const gust = drift(n, rnd, o.gustLo, 1, [1, 2, 3, 5, 8]);
    const tilt = drift(n, rnd, 0, 1, [1, 3, 4]);
    biquadSweep(low, 'bp', (t) => o.lowHz * (0.7 + 0.9 * tilt[Math.min(n - 1, Math.floor(t * B))]), 0.5, B);
    for (let i = 0; i < n; i++) low[i] *= gust[i];
    normalize(low, 1);
    const air = pink(n, rnd);
    biquadSweep(air, 'bp', (t) => o.airHz * (0.6 + 0.9 * gust[Math.min(n - 1, Math.floor(t * B))]), 0.7, B);
    for (let i = 0; i < n; i++) air[i] *= gust[i] * gust[i];
    mixInto(low, normalize(air, 1), o.air, 0, B);
    if (o.whistle > 0) {
      // wind finding a gap: a narrow, wandering band that comes and goes
      const wh = white(n, rnd);
      const wob = drift(n, rnd, 0.8, 1.25, [2, 5, 7]);
      const come = drift(n, rnd, -0.6, 1, [1, 2, 5]);
      biquadSweep(wh, 'bp', (t) => o.whistleHz * wob[Math.min(n - 1, Math.floor(t * B))], 14, B);
      for (let i = 0; i < n; i++) wh[i] *= Math.max(0, come[i]) * gust[i];
      mixInto(low, normalize(wh, 1), o.whistle, 0, B);
    }
    if (o.rustle > 0) {
      const ru = white(n, rnd);
      const flick = white(n, rnd);
      lp1(flick, 7, B);
      normalize(flick, 1);
      hp1(ru, 2600, B);
      lp1(ru, 7000, B);
      for (let i = 0; i < n; i++) ru[i] *= Math.max(0, flick[i]) * gust[i];
      mixInto(low, normalize(ru, 1), o.rustle, 0, B);
    }
    chans.push(low);
  }
  return bed(chans, loop, o.peak);
}

/** Water against a quay wall: slow swells, slaps and gurgles, and the port's hum. */
function harbourBed(seed) {
  const rnd = makeRng(seed);
  const loop = 12;
  const n = lenB(loop + 1.5);
  const chans = [];
  for (let ch = 0; ch < 2; ch++) {
    const wash = pink(n, rnd);
    const swellCurve = drift(n, rnd, 0.15, 1, [3, 4, 7]);
    biquadSweep(wash, 'bp', (t) => 500 + 900 * swellCurve[Math.min(n - 1, Math.floor(t * B))], 0.6, B);
    for (let i = 0; i < n; i++) wash[i] *= swellCurve[i] * swellCurve[i];
    normalize(wash, 1);
    // slaps: short low-passed bursts where a swell meets the wall
    const slaps = new Float32Array(n);
    for (let k = 0; k < 16; k++) {
      const s = white(lenB(0.35), rnd);
      biquad(s, 'bp', rr(rnd, 350, 900), 0.8, 0, B);
      swell(s, 0.02, 0.03, rr(rnd, 0.05, 0.11), B);
      mixInto(slaps, normalize(s, 1), rr(rnd, 0.3, 1), rr(rnd, 0, loop), B);
    }
    mixInto(wash, slaps, 0.5, 0, B);
    // gurgle: tiny resonant blips
    const gurgle = new Float32Array(n);
    for (let k = 0; k < 70; k++) {
      const f = rr(rnd, 500, 1700);
      const g = modal(lenB(0.06), [[f, rr(rnd, 0.006, 0.02), 1]], B, rnd);
      mixInto(gurgle, g, rr(rnd, 0.2, 1), rr(rnd, 0, loop), B);
    }
    mixInto(wash, gurgle, 0.14, 0, B);
    // far machinery: a low, slightly unsteady hum
    const hum = new Float32Array(n);
    for (const [cyc, a] of [[58 * loop, 1], [87 * loop, 0.5], [116 * loop + 1, 0.35]]) {
      const ph = rnd() * TAU;
      for (let i = 0; i < n; i++) hum[i] += a * Math.sin((TAU * cyc * i) / lenB(loop) + ph);
    }
    mixInto(wash, hum, 0.035, 0, B);
    chans.push(wash);
  }
  return bed(chans, loop, 0.5);
}

/** Interior room tone: building rumble and a breath of ventilation. */
function roomBed(seed) {
  const rnd = makeRng(seed);
  const loop = 8;
  const n = lenB(loop + 1.5);
  const chans = [];
  for (let ch = 0; ch < 2; ch++) {
    const low = brown(n, rnd);
    lp1(low, 130, B);
    hp1(low, 35, B);
    normalize(low, 1);
    const air = white(n, rnd);
    biquad(air, 'bp', 520, 0.5, 0, B);
    lp1(air, 1800, B);
    mixInto(low, normalize(air, 1), 0.42, 0, B); // the ventilation is what a small speaker has of the room
    const m = drift(n, rnd, 0.75, 1, [1, 2, 3]);
    for (let i = 0; i < n; i++) low[i] *= m[i];
    chans.push(low);
  }
  return bed(chans, loop, 0.4);
}

// ------------------------------------------------------------ emitters ----

/** Skid-mounted diesel generator: firing pulses, valve clatter, exhaust flutter. */
function generator(seed) {
  const rnd = makeRng(seed);
  const loop = 3;
  const n = lenB(loop);
  const x = new Float32Array(n);
  const fire = 26; // firing pulses per second: 78 whole cycles in the loop
  const period = B / fire;
  const pulses = Math.round(loop * fire);
  for (let k = 0; k < pulses; k++) {
    const at = Math.round(k * period);
    const strength = 0.8 + 0.2 * rnd();
    const thump = modal(Math.ceil(period * 1.6), [[78, 0.02, 1], [156, 0.014, 0.7], [240, 0.01, 0.5], [410, 0.006, 0.3]], B, rnd);
    fadeIn(thump, 0.0012, B); // a pressure rise, not a step: 26 clicks a second (one of them on the loop point) are not a diesel
    for (let i = 0; i < thump.length; i++) x[(at + i) % n] += thump[i] * strength;
    const clat = white(Math.ceil(period * 0.5), rnd);
    biquad(clat, 'bp', 1900, 1.2, 0, B);
    decay(clat, 0.004, B);
    for (let i = 0; i < clat.length; i++) x[(at + Math.round(period * 0.45) + i) % n] += clat[i] * 0.25 * strength;
  }
  normalize(x, 1);
  const hum = new Float32Array(n);
  for (const [f, a] of [[52, 1], [104, 0.5], [156, 0.25]]) {
    const cyc = Math.round(f * loop);
    for (let i = 0; i < n; i++) hum[i] += a * Math.sin((TAU * cyc * i) / n);
  }
  mixInto(x, hum, 0.25, 0, B);
  const air = white(lenB(loop + 0.5), rnd);
  biquad(air, 'bp', 700, 0.5, 0, B);
  mixInto(x, makeLoop(normalize(air, 1), 0.5, B), 0.2, 0, B);
  drive(x, 1.6);
  return rendered(normalize(x, 0.6), B, true);
}

/** Condenser unit: fan wash with a blade-pass flutter over a motor hum. */
function condenser(seed) {
  const rnd = makeRng(seed);
  const loop = 3;
  const n = lenB(loop);
  const air = white(lenB(loop + 0.5), rnd);
  biquad(air, 'bp', 620, 0.45, 0, B);
  lp1(air, 3200, B);
  const x = makeLoop(normalize(air, 1), 0.5, B);
  const blade = Math.round(23 * loop);
  for (let i = 0; i < n; i++) x[i] *= 0.78 + 0.22 * Math.sin((TAU * blade * i) / n);
  for (const [f, a] of [[100, 0.22], [200, 0.12], [300, 0.05]]) {
    const cyc = Math.round(f * loop);
    for (let i = 0; i < n; i++) x[i] += a * Math.sin((TAU * cyc * i) / n + f);
  }
  return rendered(normalize(x, 0.5), B, true);
}

/** A fire in an oil drum: a soft roar that flutters, and resin cracking. */
function barrelFire(seed) {
  const rnd = makeRng(seed);
  const loop = 4;
  const n = lenB(loop + 0.6);
  const roar = brown(n, rnd);
  const flut = white(n, rnd);
  lp1(flut, 9, B);
  normalize(flut, 1);
  biquad(roar, 'bp', 320, 0.5, 0, B);
  for (let i = 0; i < n; i++) roar[i] *= 0.6 + 0.4 * flut[i];
  normalize(roar, 1);
  const crackle = grains(n, rnd, 90, loop + 0.5, 0.0012, B, 1, 0);
  hp1(crackle, 1500, B);
  mixInto(roar, normalize(crackle, 1), 0.5, 0, B);
  const pops = grains(n, rnd, 14, loop + 0.5, 0.006, B, 1, 0);
  biquad(pops, 'bp', 900, 1, 0, B);
  mixInto(roar, normalize(pops, 1), 0.5, 0, B);
  return rendered(normalize(makeLoop(roar, 0.6, B), 0.5), B, true);
}

// ---------------------------------------------------------------- menu ----

/**
 * Menu drone: a low D with a slowly beating fifth, a cold shimmer between
 * 300 Hz and 1.5 kHz that swells in and out, and a breath of noise. The low
 * D carries it on headphones; the shimmer and the breath (a good quarter of
 * the energy lies above 250 Hz) are what is left of it on laptop speakers.
 * Exactly periodic over 16 s.
 */
function menuDrone() {
  const rnd = makeRng(0xd205e);
  const loop = 16;
  const n = lenB(loop);
  const chans = [];
  const q = (f) => Math.round(f * loop) / loop; // whole cycles per loop
  for (let ch = 0; ch < 2; ch++) {
    const x = new Float32Array(n);
    const add = (f, a, lfoCycles = 0, lfoDepth = 0) => {
      // recurrence oscillator; the slow tremolo is evaluated every 64 samples
      const w = (TAU * q(f)) / B;
      const k = 2 * Math.cos(w);
      const ph = rnd() * TAU;
      const lph = rnd() * TAU;
      let y1 = Math.sin(ph - w);
      let y2 = Math.sin(ph - 2 * w);
      const lfo = (i) => (lfoCycles ? 1 - lfoDepth * (0.5 + 0.5 * Math.sin((TAU * lfoCycles * i) / n + lph)) : 1);
      let m0 = lfo(0);
      for (let start = 0; start < n; start += 64) {
        const m1 = lfo(start + 64);
        const end = Math.min(n, start + 64);
        for (let i = start; i < end; i++) {
          const y = k * y1 - y2;
          y2 = y1;
          y1 = y;
          x[i] += a * (m0 + ((m1 - m0) * (i - start)) / 64) * y;
        }
        m0 = m1;
      }
    };
    // root D1 / D2 with harmonics, detuned a hair between the channels
    const d = 73.42 * (ch ? 1.0015 : 0.9985);
    add(d / 2, 0.22, 1, 0.3);
    add(d, 0.62, 1, 0.25);
    add(d * 2, 0.5, 1, 0.25);
    for (let h = 3; h <= 14; h++) add(d * h, 0.9 / Math.pow(h, 0.72), 2 + (h % 5), 0.75);
    for (let h = 1; h <= 8; h++) add(d * 2.003 * h, 0.62 / Math.pow(h, 0.85), 3, 0.5);
    // the fifth, quiet and beating
    for (let h = 1; h <= 5; h++) add(d * 3 * (ch ? 1.002 : 0.998) * h, 0.34 / Math.pow(h, 1.1), 2, 0.8);
    // minor seconds high up: unease
    add(d * 8, 0.2, 3, 1);
    add(d * 8.5, 0.17, 5, 1);
    add(d * 12.05, 0.13, 4, 1);
    add(d * 16.9, 0.07, 7, 1);
    lp1Loop(x, 2200, B);
    normalize(x, 1);
    const air = pink(lenB(loop + 1.5), rnd);
    biquad(air, 'bp', 560, 0.6, 0, B);
    const breath = makeLoop(normalize(air, 1), 1.5, B);
    const sw = drift(n, rnd, 0.15, 1, [1, 2]);
    for (let i = 0; i < n; i++) x[i] += breath[i] * 0.34 * sw[i];
    chans.push(x);
  }
  return rendered(normalize(chans, 0.5), B, true);
}

/** @returns {Array<{id: string, cat: string, variants: number, heavy?: boolean, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function ambienceSounds() {
  const list = [
    { id: 'amb:wind', cat: 'bed', variants: 1, heavy: true, render: () => windBed(0xa1b1, { loop: 12, lowHz: 260, airHz: 1100, air: 0.35, gustLo: 0.35, whistle: 0, whistleHz: 0, rustle: 0, peak: 0.5 }) },
    { id: 'amb:desert', cat: 'bed', variants: 1, heavy: true, render: () => windBed(0xde5e27, { loop: 14, lowHz: 330, airHz: 1700, air: 0.5, gustLo: 0.2, whistle: 0.12, whistleHz: 1250, rustle: 0.12, peak: 0.5 }) },
    { id: 'amb:range', cat: 'bed', variants: 1, heavy: true, render: () => windBed(0x2a46e, { loop: 12, lowHz: 230, airHz: 900, air: 0.3, gustLo: 0.4, whistle: 0, whistleHz: 0, rustle: 0.3, peak: 0.45 }) },
    { id: 'amb:harbour', cat: 'bed', variants: 1, heavy: true, render: () => harbourBed(0x4a2b02) },
    { id: 'amb:room', cat: 'bed', variants: 1, heavy: true, render: () => roomBed(0x2003) },
    { id: 'emit:generator', cat: 'emitter', variants: 1, heavy: true, render: () => generator(0x6e4) },
    { id: 'emit:ac', cat: 'emitter', variants: 1, heavy: true, render: () => condenser(0xac) },
    { id: 'emit:fire', cat: 'emitter', variants: 1, heavy: true, render: () => barrelFire(0xf12e) },
    { id: 'music:menu', cat: 'music', variants: 1, heavy: true, render: menuDrone },
  ];
  for (const e of ambientShotSounds()) list.push(e);
  return list;
}
