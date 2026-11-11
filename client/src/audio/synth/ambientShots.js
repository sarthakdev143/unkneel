// Ambience one-shots: the sporadic, far-away sounds that make a place feel
// inhabited (gulls, a ship's horn, a dog, a loose shutter ...). Each is a dry
// source put at a distance: darkened and given open air.

import {
  SR, makeRng, jit, rr, white, pink, biquad, biquadSweep, lp1, hp1, decay, decay2, modal, drive, mixInto, normalize,
  dcBlock, trimTail, rendered, reverb, swell, fadeOut,
} from './dsp.js';

const TAU = Math.PI * 2;
const len = (s) => Math.ceil(s * SR);

/** Put a dry mono one-shot far away: darken it and give it open air. */
function far(x, lpHz, wet, peak, size = 1.4) {
  const padded = new Float32Array(x.length + len(0.8));
  padded.set(x);
  lp1(padded, lpHz);
  mixInto(padded, reverb(padded, { size, decay: 0.8, damp: 0.5 }), wet);
  dcBlock(padded, 60);
  const [t] = trimTail([padded], -62);
  return rendered(normalize(t, peak));
}

/** A voiced cry: harmonic stack whose pitch follows `fAt(u)`, u = 0..1. */
function cry(dur, fAt, harmonics, roughHz = 0, rnd = null) {
  const n = len(dur);
  const x = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    ph += (TAU * fAt(u)) / SR;
    let v = 0;
    for (let h = 0; h < harmonics.length; h++) v += harmonics[h] * Math.sin(ph * (h + 1));
    x[i] = v * Math.sin(Math.PI * Math.pow(u, 0.7));
  }
  if (roughHz > 0 && rnd) {
    const r = white(n, rnd);
    lp1(r, roughHz);
    normalize(r, 1);
    for (let i = 0; i < n; i++) x[i] *= 0.45 + 0.55 * Math.abs(r[i]) * 2;
  }
  return x;
}

const ONE_SHOTS = {
  /** Gulls circling somewhere over the water. */
  gull(rnd) {
    const x = new Float32Array(len(3));
    let t = 0;
    const calls = 3 + Math.floor(rnd() * 3);
    for (let i = 0; i < calls; i++) {
      const f = rr(rnd, 1500, 2100);
      const d = rr(rnd, 0.22, 0.42);
      const c = cry(d, (u) => f * (1 + 0.35 * Math.sin(Math.PI * Math.min(1, u * 1.6)) - 0.25 * u), [1, 0.6, 0.35, 0.15], 600, rnd);
      biquad(c, 'peak', 2600, 2, 8);
      mixInto(x, c, rr(rnd, 0.5, 1), t);
      t += d + rr(rnd, 0.08, 0.5);
    }
    return far(x.subarray(0, len(t + 0.1)), 4200, 0.5, 0.3);
  },
  /** Steel under load: a slow groan that stick-slips. */
  creak(rnd) {
    const dur = rr(rnd, 1.2, 2);
    const n = len(dur);
    const x = new Float32Array(n);
    const f0 = rr(rnd, 70, 120);
    let ph = 0;
    const wander = white(n, rnd);
    lp1(wander, 3);
    normalize(wander, 1);
    for (let i = 0; i < n; i++) {
      const u = i / n;
      ph += (TAU * f0 * (1 + 0.3 * wander[i] + 0.25 * u)) / SR;
      const saw = (ph / TAU) % 1;
      x[i] = (saw * 2 - 1) * Math.sin(Math.PI * u);
    }
    const a = Float32Array.from(x);
    biquad(a, 'bp', rr(rnd, 500, 800), 9);
    const b = Float32Array.from(x);
    biquad(b, 'bp', rr(rnd, 1100, 1600), 12);
    const mix = new Float32Array(n);
    mixInto(mix, normalize(a, 1), 1);
    mixInto(mix, normalize(b, 1), 0.6);
    return far(mix, 2600, 0.6, 0.32, 1.8);
  },
  /** A ship's horn a long way down the channel. */
  horn(rnd) {
    const dur = rr(rnd, 2.2, 3.2);
    const n = len(dur);
    const x = new Float32Array(n);
    const f = rr(rnd, 98, 124);
    for (const det of [1, 1.004, 1.5]) {
      for (let h = 1; h <= 9; h++) {
        const w = (TAU * f * det * h) / SR;
        const a = (det === 1.5 ? 0.3 : 1) / h;
        for (let i = 0; i < n; i++) x[i] += a * Math.sin(w * i + h);
      }
    }
    swell(x, 0.18, dur - 0.7, 0.2);
    fadeOut(x, 0.3);
    return far(x, 700, 0.8, 0.3, 2);
  },
  /** A channel buoy's bell rolling in the swell. */
  buoy(rnd) {
    const x = new Float32Array(len(2.4));
    const f = rr(rnd, 620, 760);
    let t = 0;
    for (let i = 0; i < 2 + Math.floor(rnd() * 2); i++) {
      const bell = modal(len(1.4), [[f, 0.5, 1], [f * 2.0, 0.35, 0.6], [f * 2.76, 0.3, 0.45], [f * 4.07, 0.15, 0.3], [f * 5.4, 0.1, 0.2]], SR, rnd);
      mixInto(x, bell, rr(rnd, 0.5, 1), t);
      t += rr(rnd, 0.45, 0.9);
    }
    return far(x, 3000, 0.6, 0.26, 1.6);
  },
  /** A dog somewhere in the town, answering nothing in particular. */
  dog(rnd) {
    const x = new Float32Array(len(2.5));
    let t = 0;
    const barks = 2 + Math.floor(rnd() * 3);
    const f = rr(rnd, 330, 460);
    for (let i = 0; i < barks; i++) {
      const d = rr(rnd, 0.11, 0.17);
      const c = cry(d, (u) => f * (1.25 - 0.5 * u), [1, 0.8, 0.6, 0.45, 0.3, 0.2], 900, rnd);
      const breath = white(len(d), rnd);
      swell(breath, 0.01, d * 0.4, 0.03);
      mixInto(c, breath, 0.5);
      biquad(c, 'peak', 950, 2.5, 10);
      biquad(c, 'peak', 1700, 3, 6);
      drive(c, 2);
      mixInto(x, c, rr(rnd, 0.6, 1), t);
      t += d + rr(rnd, 0.16, 0.55);
    }
    return far(x.subarray(0, len(t + 0.1)), 2400, 0.6, 0.3, 1.5);
  },
  /** An awning or tarpaulin snapping in a gust. */
  flap(rnd) {
    const dur = rr(rnd, 1.2, 2);
    const x = new Float32Array(len(dur + 0.2));
    let t = 0;
    while (t < dur) {
      const s = white(len(0.09), rnd);
      lp1(s, rr(rnd, 500, 1100));
      hp1(s, 110);
      decay2(s, 0.006, 0.03, 0.4, 0.004);
      const u = t / dur;
      mixInto(x, normalize(s, 1), (0.3 + 0.7 * rnd()) * Math.sin(Math.PI * u), t);
      t += rr(rnd, 0.06, 0.16);
    }
    return far(x, 2600, 0.3, 0.3, 1);
  },
  /** A loose shutter knocking against its frame. */
  shutter(rnd) {
    const x = new Float32Array(len(1.6));
    let t = 0;
    for (let i = 0; i < 2 + Math.floor(rnd() * 2); i++) {
      const f = rr(rnd, 190, 260);
      const k = modal(len(0.25), [[f, 0.04, 1], [f * 2.3, 0.025, 0.6], [f * 4.1, 0.012, 0.3]], SR, rnd);
      const tick = white(len(0.03), rnd);
      biquad(tick, 'bp', 1400, 0.8);
      decay(tick, 0.005);
      mixInto(k, tick, 0.5);
      mixInto(x, k, rr(rnd, 0.5, 1), t);
      t += rr(rnd, 0.25, 0.6);
    }
    return far(x.subarray(0, len(t + 0.1)), 2200, 0.45, 0.28, 1.2);
  },
  /** A crow over the far tree line. */
  crow(rnd) {
    const x = new Float32Array(len(2.4));
    let t = 0;
    const f = rr(rnd, 520, 640);
    for (let i = 0; i < 2 + Math.floor(rnd() * 3); i++) {
      const d = rr(rnd, 0.2, 0.3);
      const c = cry(d, (u) => f * (1.08 - 0.2 * u), [1, 0.9, 0.8, 0.6, 0.5, 0.35, 0.25], 2400, rnd);
      biquad(c, 'peak', 1500, 2.2, 9);
      drive(c, 3);
      mixInto(x, c, rr(rnd, 0.6, 1), t);
      t += d + rr(rnd, 0.15, 0.4);
    }
    return far(x.subarray(0, len(t + 0.1)), 3000, 0.55, 0.26, 1.5);
  },
  /** A halyard slapping a steel flag pole. */
  halyard(rnd) {
    const x = new Float32Array(len(2));
    let t = 0;
    const f = rr(rnd, 2100, 2700);
    for (let i = 0; i < 4 + Math.floor(rnd() * 4); i++) {
      const k = modal(len(0.3), [[f * jit(rnd, 0.02), 0.07, 1], [f * 1.63, 0.05, 0.5], [f * 2.4, 0.03, 0.3], [f * 0.31, 0.04, 0.3]], SR, rnd);
      mixInto(x, k, rr(rnd, 0.3, 1), t);
      t += rr(rnd, 0.12, 0.4);
    }
    return far(x.subarray(0, len(t + 0.2)), 4500, 0.35, 0.22, 1);
  },
  /** A single gust passing through. */
  gust(rnd) {
    const dur = rr(rnd, 2.2, 3.4);
    const n = len(dur);
    const x = pink(n, rnd);
    const f = rr(rnd, 350, 600);
    biquadSweep(x, 'bp', (t) => f * (0.7 + 1.1 * Math.sin((Math.PI * t) / dur)), 0.7);
    for (let i = 0; i < n; i++) {
      const s = Math.sin((Math.PI * i) / n);
      x[i] *= s * s;
    }
    return rendered(normalize(x, 0.3));
  },
};

/** @returns {Array<{id: string, cat: string, variants: number, heavy: boolean, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function ambientShotSounds() {
  return Object.entries(ONE_SHOTS).map(([name, make], index) => ({
    id: `amb:${name}`,
    cat: 'ambient',
    variants: 3,
    heavy: true,
    render: (variant) => make(makeRng(0xa3b1e ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(variant + 1, 0x85ebca6b))),
  }));
}
