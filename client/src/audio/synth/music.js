// The menu theme: an original, calm-but-alert loop for the front end, rendered
// at SR_BED. 16 bars at 96 BPM (40 s) in D minor:
//
//   | Dm(add9) | Bbmaj7 | F(add9) | Csus2 |  x2, the second pass with the
//                                            melody answered an octave up
//
//   pad      warm detuned chords, slow attack, long release into the next
//   bass     a pure sine on the root, one note per chord
//   pulse    a soft plucked eighth-note arpeggio, ping-ponged left / right
//   bells    a sparse melody on the glass voice
//   air      a breath of filtered noise that swells with the phrase
//
// The loop is seamless by construction: everything is rendered once into a
// buffer longer than the loop and the overhang is folded back onto the start;
// the room is applied to two passes and the second one is kept.

import { SR_BED, makeRng, pink, biquad, lp1Loop, normalize, rendered, reverb, mixInto } from './dsp.js';
import { midi, glass, fm, pad, place } from './tonal.js';

const B = SR_BED;
const BPM = 96;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const BARS = 16;
export const MENU_THEME_SECONDS = BAR * BARS;

/** Chords, two bars each: pad voicing (MIDI), bass root (MIDI), arpeggio tones (MIDI). */
const CHORDS = [
  { pad: [50, 53, 57, 64], bass: 38, arp: [62, 65, 69, 76] }, // Dm(add9)
  { pad: [46, 53, 57, 62], bass: 34, arp: [58, 62, 65, 69] }, // Bbmaj7
  { pad: [53, 57, 60, 67], bass: 41, arp: [60, 65, 69, 72] }, // F(add9)
  { pad: [48, 55, 62, 64], bass: 36, arp: [60, 62, 67, 72] }, // Csus2
];

/** Melody per pass: [beat within the 8-bar phrase, MIDI, decay seconds]. */
const MELODY_A = [[0, 69, 1.4], [6, 76, 1.1], [8, 74, 1.4], [14, 72, 1.0], [16, 72, 1.4], [22, 69, 1.0], [24, 74, 1.2], [28, 76, 1.0], [30, 74, 1.4]];
const MELODY_B = [[0, 81, 1.4], [3, 79, 0.8], [6, 76, 1.1], [8, 74, 1.4], [11, 77, 0.8], [14, 72, 1.0], [16, 72, 1.4], [19, 76, 0.8], [22, 77, 1.0], [24, 79, 1.2], [27, 76, 0.9], [30, 74, 1.6]];

/** Arpeggio order through the four chord tones, eight eighths per bar. */
const ARP = [0, 1, 2, 3, 2, 1, 2, 1];

export function menuTheme() {
  const rnd = makeRng(0x7e3a);
  const n = Math.round(MENU_THEME_SECONDS * B);
  const over = Math.round(10 * B); // room for the longest release
  const L = new Float32Array(n + over);
  const R = new Float32Array(n + over);
  const len = (s) => Math.ceil(s * B);

  // Both passes share their chords, bass and plucks: each distinct note is rendered once and
  // placed as often as it sounds (the render runs in the sound worker at start-up; keep it quick).
  const pluckCache = new Map();
  const pluckOf = (m) => {
    if (!pluckCache.has(m)) pluckCache.set(m, fm(len(1.2), midi(m), { ratio: 1, index: 0.9, indexTau: 0.025, tau: 0.22, attack: 0.003 }, B));
    return pluckCache.get(m);
  };
  CHORDS.forEach((c, k) => {
    const starts = [k * 2 * BAR, 8 * BAR + k * 2 * BAR];
    // pad: each note slightly different left and right for width
    c.pad.forEach((m, i) => {
      const nn = len(2 * BAR + 8);
      const l = pad(nn, midi(m), 1.1, 2 * BAR - 1.1, 1.3, B, { bright: 0.55, voices: [-0.0035, 0.002], phase: i });
      const r = pad(nn, midi(m), 1.1, 2 * BAR - 1.1, 1.3, B, { bright: 0.55, voices: [-0.002, 0.0038], phase: i + 2 });
      for (const at of starts) {
        mixInto(L, l, 0.11, at, B);
        mixInto(R, r, 0.11, at, B);
      }
    });
    // bass: one long sine-like note (pad with a single voice, very dark)
    const bass = pad(len(2 * BAR + 4), midi(c.bass), 0.08, 2 * BAR - 0.4, 0.5, B, { bright: 0.15, voices: [0] });
    for (const at of starts) place(L, R, bass, 0.13, at, 0, B);
    // pulse: eighth-note plucks, quieter on the off-beats, in from bar 2 of the first pass
    starts.forEach((at, pass) => {
      for (let e = 0; e < 16; e++) {
        if (pass === 0 && k === 0 && e < 8) continue;
        const accent = e % 4 === 0 ? 1 : e % 2 === 0 ? 0.75 : 0.55;
        place(L, R, pluckOf(c.arp[ARP[e % 8]]), 0.1 * accent, at + (e * BEAT) / 2, e % 2 ? 0.45 : -0.45, B);
      }
    });
  });
  // melody: the first pass, then the answer an octave-ish up
  const bellCache = new Map();
  [MELODY_A, MELODY_B].forEach((line, pass) => {
    for (const [beat, m, tau] of line) {
      const key = `${m}:${tau}`;
      if (!bellCache.has(key)) bellCache.set(key, glass(len(tau * 7), midi(m), tau, B, 0.55));
      place(L, R, bellCache.get(key), 0.2, pass * 8 * BAR + beat * BEAT, ((m % 5) - 2) * 0.15, B);
    }
  });

  // fold the overhang back onto the head: the loop now carries its own tails
  for (let i = 0; i < over; i++) {
    L[i] += L[n + i];
    R[i] += R[n + i];
  }
  const l0 = L.subarray(0, n);
  const r0 = R.subarray(0, n);

  // the room: run two passes through the reverb and keep the second (steady state)
  const twice = (x) => {
    const y = new Float32Array(2 * n);
    y.set(x, 0);
    y.set(x, n);
    return y;
  };
  const wetL = reverb(twice(l0), { size: 1.9, decay: 0.86, damp: 0.5, seed: 31 }, B).subarray(n);
  const wetR = reverb(twice(r0), { size: 2.05, decay: 0.86, damp: 0.5, seed: 47 }, B).subarray(n);

  // air: pink noise in a soft band, swelling twice per pass; made periodic by folding as well
  const breath = pink(n + B, rnd);
  biquad(breath, 'bp', 700, 0.5, 0, B);
  for (let i = 0; i < B; i++) {
    const a = i / B;
    breath[i] = breath[i] * Math.sin(a * Math.PI * 0.5) + breath[n + i] * Math.cos(a * Math.PI * 0.5);
  }
  normalize(breath, 1);

  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const swellAmt = 0.5 - 0.5 * Math.cos((2 * Math.PI * 4 * i) / n);
    const b = breath[i] * (0.012 + 0.03 * swellAmt);
    outL[i] = l0[i] + wetL[i] * 0.42 + b;
    outR[i] = r0[i] + wetR[i] * 0.42 + b * 0.9;
  }
  // periodic filter only: a one-shot filter would leave a step at the loop point
  for (const x of [outL, outR]) lp1Loop(x, 9000, B);
  return rendered(normalize([outL, outR], 0.5), B, true);
}
