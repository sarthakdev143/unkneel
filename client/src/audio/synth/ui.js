// Interface and feedback sounds: menu clicks (small physical switches, not
// beeps), hit confirmation, and the stings of the match flow. Stings are
// short pieces for low brass, a struck metal bar and a cinematic hit, with
// their own room baked in.

import {
  SR, makeRng, jit, white, brown, biquad, biquadSweep, lp1, hp1, decay, decay2, sweepSine, modal, drive, mixInto,
  normalize, dcBlock, trimTail, rendered, reverb, swell, fadeOut, softClip,
} from './dsp.js';
import { click, thunk, thud, whoosh, assemble } from './parts.js';

const len = (s) => Math.ceil(s * SR);
/** Equal-tempered pitch: semitones above A2 (110 Hz). */
const note = (semi) => 110 * Math.pow(2, semi / 12);
const TAU = Math.PI * 2;

// ------------------------------------------------------------------ ui ----

const UI = {
  hover(rnd) {
    const t = white(len(0.012), rnd);
    hp1(t, 3800);
    decay(t, 0.0018);
    return assemble(0.05, [[normalize(t, 1), 0, 1], [modal(len(0.03), [[2500, 0.005, 1], [3900, 0.003, 0.5]], SR, rnd), 0, 0.5]]);
  },
  click: (rnd) => assemble(0.12, [[click(rnd, 2300, 0.004), 0, 1], [thunk(rnd, 430, 0.012), 0, 0.7]]),
  back: (rnd) => assemble(0.16, [[click(rnd, 1500, 0.005), 0, 0.9], [thunk(rnd, 290, 0.018), 0, 0.9], [click(rnd, 1100, 0.004), 0.035, 0.35]]),
  toggle: (rnd) => assemble(0.14, [[click(rnd, 3300, 0.003), 0, 0.8], [click(rnd, 2500, 0.004), 0.028, 1], [thunk(rnd, 520, 0.01), 0.028, 0.5]]),
  tick: (rnd) => assemble(0.05, [[click(rnd, 4300, 0.0025, 0.5), 0, 1]]),
  confirm(rnd) {
    const bar = (f, at) => [modal(len(0.5), [[f, 0.11, 1], [f * 2.76, 0.05, 0.3], [f * 5.4, 0.02, 0.12]], SR, rnd), at, 0.55];
    const x = assemble(0.7, [[click(rnd, 2300, 0.004), 0, 0.8], [thunk(rnd, 400, 0.014), 0, 0.6], bar(note(17), 0.004), bar(note(24), 0.075)]);
    mixInto(x, reverb(x, { size: 0.7, decay: 0.6, damp: 0.5 }), 0.25);
    return x;
  },
  error: (rnd) => assemble(0.3, [
    [thud(rnd, 150, 0.025, 500), 0, 1],
    [click(rnd, 900, 0.006), 0, 0.4],
    [thud(rnd, 125, 0.03, 420), 0.1, 0.9],
    [click(rnd, 800, 0.006), 0.1, 0.35],
  ]),
};

// ------------------------------------------------------------ feedback ----

/** Hit confirmed: a dry wooden "tk". */
function hitMarker(rnd) {
  const t = white(len(0.03), rnd);
  biquad(t, 'bp', 2300 * jit(rnd, 0.06), 1.4);
  decay(t, 0.004);
  return assemble(0.08, [[normalize(t, 1), 0, 1], [modal(len(0.05), [[1250 * jit(rnd, 0.05), 0.008, 1], [3100, 0.004, 0.5]], SR, rnd), 0, 0.7]]);
}

/** Headshot: the round ringing off a helmet. */
function hitHead(rnd) {
  const f = 2650 * jit(rnd, 0.03);
  const ping = modal(len(0.45), [[f, 0.085, 1], [f * 1.54, 0.06, 0.7], [f * 2.38, 0.04, 0.45], [f * 3.6, 0.02, 0.3], [f * 0.52, 0.03, 0.3]], SR, rnd);
  return assemble(0.5, [[hitMarker(rnd), 0, 0.9], [ping, 0.001, 0.75]]);
}

/** Kill confirmed: a heavier knock under a lower ring. */
function hitKill(rnd) {
  const f = 1320;
  const ping = modal(len(0.5), [[f, 0.11, 1], [f * 1.5, 0.09, 0.7], [f * 2.52, 0.05, 0.4], [f * 4.1, 0.02, 0.2]], SR, rnd);
  const x = assemble(0.65, [[hitMarker(rnd), 0, 0.8], [thud(rnd, 130, 0.04, 480), 0, 0.9], [ping, 0.002, 0.6]]);
  mixInto(x, reverb(x, { size: 0.6, decay: 0.55, damp: 0.5 }), 0.2);
  return x;
}

// -------------------------------------------------------------- stings ----

/** Low brass: saw-like partials behind a low-pass that opens with the swell. */
function brass(n, f, attack, hold, release, bright = 1) {
  const x = new Float32Array(n);
  for (const det of [0.996, 1, 1.005]) {
    for (let h = 1; h <= 14; h++) {
      const fr = f * h * det;
      if (fr > 9000) break;
      // recurrence oscillator: y[i] = 2 cos(w) y[i-1] - y[i-2]
      const w = (TAU * fr) / SR;
      const k = 2 * Math.cos(w);
      const ph = h * 1.3 + det * 40;
      const a = 1 / Math.pow(h, 0.8);
      let y1 = a * Math.sin(ph - w);
      let y2 = a * Math.sin(ph - 2 * w);
      for (let i = 0; i < n; i++) {
        const y = k * y1 - y2;
        y2 = y1;
        y1 = y;
        x[i] += y;
      }
    }
  }
  const total = attack + hold + release;
  biquadSweep(x, 'lp', (t) => {
    const u = t < attack ? t / attack : t < attack + hold ? 1 : Math.max(0, 1 - (t - attack - hold) / release);
    return 320 + 2600 * bright * u * u;
  }, 0.8);
  hp1(x, 110);
  swell(x, attack, hold, release * 0.35);
  if (total * SR < n) fadeOut(x, 0.05);
  return normalize(x, 1);
}

/** A struck metal bar. */
function bar(n, f, tau) {
  return modal(n, [[f, tau, 1], [f * 2.76, tau * 0.45, 0.35], [f * 5.4, tau * 0.2, 0.15], [f * 8.9, tau * 0.1, 0.07]], SR);
}

/** Cinematic low hit: a deep drum with a breath of air. */
function lowHit(rnd, f = 52, tau = 0.5) {
  const n = len(tau * 5);
  const x = sweepSine(n, f * 2.2, f, 0.03, SR);
  decay2(x, tau * 0.3, tau, 0.5);
  drive(x, 2);
  const skin = white(n, rnd);
  lp1(skin, 900);
  decay2(skin, 0.02, 0.2, 0.3);
  mixInto(x, normalize(skin, 1), 0.5);
  const rum = brown(n, rnd);
  lp1(rum, 90);
  decay(rum, tau);
  mixInto(x, normalize(rum, 1), 0.25);
  hp1(x, 38);
  return normalize(x, 1);
}

/** Give a mono sting its hall and return stereo channels. */
function hall(x, wet, size, seed) {
  const l = Float32Array.from(x);
  const r = Float32Array.from(x);
  mixInto(l, reverb(x, { size, decay: 0.84, damp: 0.4, seed }), wet);
  mixInto(r, reverb(x, { size: size * 1.07, decay: 0.84, damp: 0.4, seed: seed + 9 }), wet);
  return [l, r];
}

/** Chords as semitones above A2. */
const STING = {
  match_start(rnd) {
    const n = len(2.6);
    const x = new Float32Array(n);
    mixInto(x, lowHit(rnd, 58, 0.45), 0.55, 0);
    for (const s of [-7, 0, 5, 12]) mixInto(x, brass(len(1.2), note(s), 0.05, 0.35, 0.7, 1.1), 0.42, 0.01);
    mixInto(x, whoosh(rnd, 0.5, 300, 2400, 0.8, 0.85), 0.25, 0);
    return hall(x, 0.3, 1.5, 3);
  },
  victory(rnd) {
    const n = len(4.2);
    const x = new Float32Array(n);
    // D major rising: D A D | F# A D | A D F# (top voice climbs)
    const steps = [[0, [-7, 0, 5]], [0.5, [-3, 0, 5, 9]], [1.0, [0, 5, 9, 12]]];
    for (const [at, chord] of steps) {
      const long = at === 1.0;
      for (const s of chord) mixInto(x, brass(len(long ? 2.4 : 0.6), note(s), 0.06, long ? 0.9 : 0.3, long ? 1.3 : 0.25, 1.25), 0.34, at);
      mixInto(x, lowHit(rnd, long ? 55 : 70, long ? 0.5 : 0.25), long ? 0.5 : 0.35, at);
    }
    mixInto(x, bar(len(1.5), note(29), 0.5), 0.12, 1.0);
    mixInto(x, bar(len(1.5), note(36), 0.4), 0.08, 1.02);
    return hall(x, 0.32, 1.7, 5);
  },
  defeat(rnd) {
    const n = len(4.2);
    const x = new Float32Array(n);
    // D minor sinking: D F A -> C Eb G -> Bb D (low, dark, slow)
    const steps = [[0, [-7, -4, 0]], [0.9, [-9, -6, -2]], [1.8, [-11, -7]]];
    for (const [at, chord] of steps) {
      const last = at === 1.8;
      for (const s of chord) mixInto(x, brass(len(last ? 2.2 : 1.1), note(s + 12), 0.2, last ? 0.6 : 0.5, last ? 1.4 : 0.4, 0.5), 0.22, at);
      for (const s of chord) mixInto(x, brass(len(last ? 2.2 : 1.1), note(s), 0.2, last ? 0.6 : 0.5, last ? 1.4 : 0.4, 0.6), 0.36, at);
    }
    mixInto(x, lowHit(rnd, 50, 0.6), 0.55, 0);
    mixInto(x, lowHit(rnd, 46, 0.7), 0.45, 1.8);
    return hall(x, 0.36, 1.8, 7);
  },
  draw(rnd) {
    const n = len(3.2);
    const x = new Float32Array(n);
    for (const s of [-7, -2, 0, 5, 10]) mixInto(x, brass(len(2), note(s), 0.15, 0.6, 1.2, 0.8), 0.36, 0);
    mixInto(x, lowHit(rnd, 54, 0.5), 0.5, 0);
    return hall(x, 0.33, 1.6, 9);
  },
  medal(rnd) {
    const x = assemble(0.9, [
      [click(rnd, 3600, 0.006), 0, 0.5],
      [bar(len(0.6), note(24), 0.16), 0, 0.6],
      [bar(len(0.6), note(29), 0.2), 0.09, 0.7],
    ]);
    return hall(x, 0.22, 0.9, 11);
  },
  medal_big(rnd) {
    const x = assemble(1.6, [
      [lowHit(rnd, 64, 0.25), 0, 0.4],
      [bar(len(0.8), note(24), 0.18), 0, 0.5],
      [bar(len(0.8), note(29), 0.2), 0.09, 0.55],
      [bar(len(0.9), note(36), 0.26), 0.18, 0.65],
      [brass(len(0.9), note(5), 0.04, 0.2, 0.6, 1), 0.02, 0.2],
      [brass(len(0.9), note(12), 0.04, 0.2, 0.6, 1), 0.02, 0.16],
    ]);
    return hall(x, 0.28, 1.2, 13);
  },
  score(rnd) {
    return [assemble(0.2, [[thunk(rnd, 520, 0.014), 0, 0.8], [bar(len(0.15), note(17), 0.03), 0, 0.5]])];
  },
  /** Recon sweep on our side: a sonar ping answered by its own echo. */
  sweep(rnd) {
    const ping = bar(len(1), note(31), 0.22);
    hp1(ping, 300);
    const x = assemble(1.8, [[click(rnd, 3000, 0.004), 0, 0.3], [ping, 0, 0.7], [ping, 0.42, 0.22], [ping, 0.84, 0.08]]);
    return hall(x, 0.3, 1.5, 15);
  },
  /** Their sweep: a low, uneasy double pulse. */
  sweep_enemy(rnd) {
    const pulse = () => {
      const p = brass(len(0.4), note(2), 0.02, 0.1, 0.25, 0.8);
      mixInto(p, brass(len(0.4), note(3), 0.02, 0.1, 0.25, 0.6), 0.6, 0);
      return p;
    };
    const x = assemble(1.4, [[pulse(), 0, 0.8], [pulse(), 0.28, 0.7], [lowHit(rnd, 56, 0.3), 0, 0.3]]);
    return hall(x, 0.3, 1.4, 17);
  },
  /** Neutral announcement: a radio keying up and a soft two-note marker. */
  announce(rnd) {
    const sq = white(len(0.07), rnd);
    biquad(sq, 'bp', 2400, 1.2);
    swell(sq, 0.004, 0.03, 0.01);
    const x = assemble(0.9, [[normalize(sq, 1), 0, 0.25], [bar(len(0.5), note(19), 0.12), 0.07, 0.5], [bar(len(0.5), note(24), 0.14), 0.19, 0.5]]);
    return hall(x, 0.2, 1, 19);
  },
  announce_good(rnd) {
    const x = assemble(1.1, [[bar(len(0.5), note(17), 0.12), 0, 0.5], [bar(len(0.5), note(21), 0.12), 0.1, 0.5], [bar(len(0.6), note(24), 0.2), 0.2, 0.6], [click(rnd, 3000, 0.004), 0, 0.2]]);
    return hall(x, 0.24, 1.1, 21);
  },
  announce_bad(rnd) {
    const x = assemble(1.2, [[bar(len(0.5), note(15), 0.14), 0, 0.5], [bar(len(0.7), note(10), 0.22), 0.14, 0.6], [lowHit(rnd, 60, 0.25), 0.14, 0.3]]);
    return hall(x, 0.26, 1.2, 23);
  },
  /** The local player goes down: a dull blow and the floor dropping away. */
  death(rnd) {
    const n = len(1.6);
    const x = new Float32Array(n);
    mixInto(x, lowHit(rnd, 52, 0.45), 0.7, 0);
    const fall = sweepSine(len(1.2), 220, 60, 0.35, SR);
    swell(fall, 0.02, 0.1, 0.35);
    mixInto(x, fall, 0.35, 0.02);
    for (const s of [5, 6, -7]) mixInto(x, brass(len(1.2), note(s), 0.05, 0.2, 0.9, 0.5), 0.3, 0.02);
    return hall(x, 0.3, 1.5, 25);
  },
  /** Countdown second: a muted wooden tock. */
  countdown(rnd) {
    return [assemble(0.25, [[thunk(rnd, 660, 0.02), 0, 1], [click(rnd, 1900, 0.004, 0.4), 0, 0.5]])];
  },
  /** Final ten seconds: the same clock, tighter and higher. */
  countdown_final(rnd) {
    return [assemble(0.25, [[thunk(rnd, 990, 0.016), 0, 1], [click(rnd, 2800, 0.004, 0.5), 0, 0.6], [bar(len(0.2), note(29), 0.04), 0, 0.25]])];
  },
};

/** @returns {Array<{id: string, cat: string, variants: number, heavy?: boolean, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function uiSounds() {
  const list = [];
  const add = (id, cat, variants, peak, make, heavy = false) => {
    const index = list.length;
    list.push({
      id,
      cat,
      variants,
      heavy,
      render(variant) {
        const rnd = makeRng(0x0c11c ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(variant + 1, 0x85ebca6b));
        const made = make(rnd);
        const chans = Array.isArray(made) ? made : [made];
        for (const c of chans) dcBlock(c, 30);
        normalize(chans, 1.15);
        for (const c of chans) softClip(c, 1, 0.7);
        return rendered(normalize(trimTail(chans, -62), peak));
      },
    });
  };
  const uiPeak = { hover: 0.16, click: 0.4, back: 0.38, toggle: 0.36, tick: 0.2, confirm: 0.45, error: 0.45 };
  for (const [name, make] of Object.entries(UI)) add(`ui:${name}`, 'ui', name === 'hover' || name === 'tick' ? 3 : 2, uiPeak[name], make);
  add('hit:marker', 'feedback', 3, 0.55, hitMarker);
  add('hit:head', 'feedback', 2, 0.6, hitHead);
  add('hit:kill', 'feedback', 2, 0.7, hitKill);
  const peaks = { death: 0.7, match_start: 0.8, victory: 0.85, defeat: 0.8, draw: 0.75, medal: 0.5, medal_big: 0.65, score: 0.25, sweep: 0.5, sweep_enemy: 0.55, announce: 0.4, announce_good: 0.45, announce_bad: 0.5, countdown: 0.4, countdown_final: 0.45 };
  // Mood belongs to the music volume; information (the clock, the lead, the recon sweep, medals) to
  // the interface volume, so turning the ambience down to hear footsteps never silences it.
  const mood = ['match_start', 'victory', 'defeat', 'draw', 'death'];
  // too slow to render inside a frame: these wait for the background render
  const slow = ['match_start', 'victory', 'defeat', 'draw', 'death', 'sweep', 'sweep_enemy', 'medal_big', 'announce_bad'];
  for (const [name, make] of Object.entries(STING)) add(`sting:${name}`, mood.includes(name) ? 'sting' : 'alert', 1, peaks[name], make, slow.includes(name));
  return list;
}
