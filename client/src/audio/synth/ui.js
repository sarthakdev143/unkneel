// Interface and feedback sounds: menu clicks (small physical switches, not
// beeps), hit confirmation, and the stings of the match flow. Stings are
// short pieces for glass bells, a struck FM key, soft pads and a clean low
// hit (tonal.js), always on consonant chords in the mid register, with their
// own room baked in. Nothing here may honk: no saw stacks, no low brass, no
// neighbouring semitones.

import { SR, makeRng, jit, white, biquad, lp1, hp1, decay, modal, mixInto, normalize, dcBlock, trimTail, rendered, reverb, swell } from './dsp.js';
import { click, thunk, thud, assemble } from './parts.js';
import { midi, glass, fm, pad, sub, air } from './tonal.js';

const len = (s) => Math.ceil(s * SR);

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
    const x = assemble(0.7, [
      [click(rnd, 2300, 0.004), 0, 0.7],
      [thunk(rnd, 400, 0.014), 0, 0.5],
      [glass(len(0.5), midi(86), 0.1, SR, 0.6), 0.004, 0.42],
      [glass(len(0.6), midi(93), 0.15, SR, 0.5), 0.07, 0.38],
    ]);
    mixInto(x, reverb(x, { size: 0.7, decay: 0.6, damp: 0.5 }), 0.22);
    return x;
  },
  error: (rnd) => assemble(0.3, [
    [thud(rnd, 150, 0.025, 500), 0, 1],
    [click(rnd, 900, 0.006), 0, 0.4],
    [thud(rnd, 125, 0.03, 420), 0.1, 0.9],
    [click(rnd, 800, 0.006), 0.1, 0.35],
  ]),
  // ---- progression (the post-match reward loop, the challenge toast) ----
  /** One step of an XP count-up: a soft, slightly tonal tick that can repeat quickly. */
  xp: (rnd) => assemble(0.08, [
    [click(rnd, 5200, 0.002, 0.5), 0, 0.55],
    [glass(len(0.07), midi(100), 0.018, SR, 0.35), 0, 0.5],
  ]),
  /** Level up: a rising fifth on glass bells with an octave on top, in a little room. */
  levelup(rnd) {
    const x = assemble(0.86, [
      [click(rnd, 2600, 0.003), 0, 0.4],
      [glass(len(0.5), midi(84), 0.11, SR, 0.7), 0, 0.5],
      [glass(len(0.62), midi(91), 0.15, SR, 0.85), 0.13, 0.55],
      [glass(len(0.56), midi(96), 0.13, SR, 0.6), 0.15, 0.32],
    ]);
    mixInto(x, reverb(x, { size: 0.75, decay: 0.55, damp: 0.45 }), 0.24);
    return x;
  },
  /** An unlock: a bright shimmer of high bells, staggered. */
  unlock(rnd) {
    const x = assemble(0.66, [
      [glass(len(0.42), midi(96), 0.09, SR, 0.9), 0, 0.36],
      [glass(len(0.42), midi(100), 0.09, SR, 0.9), 0.035, 0.32],
      [glass(len(0.45), midi(103), 0.1, SR, 0.9), 0.07, 0.3],
      [glass(len(0.5), midi(108), 0.12, SR, 1), 0.105, 0.26],
    ]);
    mixInto(x, reverb(x, { size: 0.6, decay: 0.5, damp: 0.5 }), 0.2);
    return x;
  },
  /** A challenge complete: a quick two-note confirm chirp. */
  complete: (rnd) => assemble(0.36, [
    [click(rnd, 2400, 0.003), 0, 0.5],
    [glass(len(0.22), midi(88), 0.06, SR, 0.6), 0, 0.45],
    [glass(len(0.3), midi(95), 0.08, SR, 0.7), 0.06, 0.5],
  ]),
};

// ------------------------------------------------------------ feedback ----

/**
 * Hit confirmed: a crisp tick over a short, meaty body thud. Built to cut through the shooter's
 * own gunfire (the tick sits above the muzzle blast's energy, the thud gives it weight) without
 * being shrill.
 */
function hitMarker(rnd) {
  const tick = white(len(0.02), rnd);
  hp1(tick, 2600);
  biquad(tick, 'bp', 3400 * jit(rnd, 0.05), 1.1);
  decay(tick, 0.0035);
  const ring = modal(len(0.05), [[3100 * jit(rnd, 0.03), 0.009, 1], [4700 * jit(rnd, 0.03), 0.006, 0.45]], SR, rnd);
  const flesh = white(len(0.07), rnd);
  lp1(flesh, 1400);
  hp1(flesh, 250);
  decay(flesh, 0.018);
  return assemble(0.14, [
    [normalize(tick, 1), 0, 0.9],
    [ring, 0, 0.5],
    [thud(rnd, 190 * jit(rnd, 0.06), 0.045, 1100), 0.002, 0.85],
    [normalize(flesh, 1), 0.001, 0.32],
  ]);
}

/**
 * Headshot: the bright, metallic "dink" of a round glancing off a helmet, on a hard edge of its
 * own. It shares no layer with the body hit (recorded take: samples.js).
 */
function hitHead(rnd) {
  const f = 2650 * jit(rnd, 0.02);
  const ding = modal(len(0.35), [[f, 0.09, 1], [f * 1.505, 0.07, 0.55], [f * 2.27, 0.045, 0.35], [f * 1.31, 0.05, 0.25]], SR, rnd);
  hp1(ding, 1500);
  const edge = white(len(0.012), rnd);
  hp1(edge, 4000);
  decay(edge, 0.002);
  return assemble(0.4, [[normalize(edge, 1), 0, 0.5], [ding, 0.001, 1]]);
}

/**
 * Kill confirmed, the fallback until its recorded muted triangle (tools/sfx) is in: the body going
 * down, low and with a short room. It shares no layer with the body hit.
 */
function hitKill(rnd) {
  const x = assemble(0.7, [
    [thud(rnd, 120, 0.07, 700), 0, 1],
    [thud(rnd, 70, 0.11, 400), 0.008, 0.8],
    [thunk(rnd, 260, 0.03), 0, 0.4],
  ]);
  mixInto(x, reverb(x, { size: 0.6, decay: 0.55, damp: 0.6 }), 0.16);
  return x;
}

/** The glockenspiel tone's fallback: one bell (RISE's drop confirm, rise.js; the kill's tone until killsound). */
function hitConfirm() {
  const x = assemble(0.6, [[glass(len(0.5), midi(89), 0.16, SR, 0.6), 0, 1]]);
  hp1(x, 500);
  return x;
}

// -------------------------------------------------------------- stings ----

/** Give a mono sting its hall and return stereo channels. */
function hall(x, wet, size, seed) {
  const l = Float32Array.from(x);
  const r = Float32Array.from(x);
  mixInto(l, reverb(x, { size, decay: 0.84, damp: 0.45, seed }), wet);
  mixInto(r, reverb(x, { size: size * 1.07, decay: 0.84, damp: 0.45, seed: seed + 9 }), wet);
  return [l, r];
}

/** A struck chord on the FM key, one voice per MIDI note. */
function stab(x, notes, at, gain, tau = 0.45, index = 1.7) {
  for (const m of notes) mixInto(x, fm(len(tau * 6 + 0.1), midi(m), { ratio: 2, index, indexTau: 0.07, tau }), gain, at);
}

/** A held pad chord. */
function chord(x, notes, at, attack, hold, release, gain, bright = 0.7) {
  const n = len(attack + hold + release * 6);
  notes.forEach((m, i) => mixInto(x, pad(n, midi(m), attack, hold, release, SR, { bright, phase: i * 1.3 }), gain, at));
}

/** Bells in sequence: [[midiNote, atSeconds, tau, gain], ...]. */
function bells(x, list, bright = 0.7) {
  for (const [m, at, tau, gain] of list) mixInto(x, glass(len(tau * 7 + 0.05), midi(m), tau, SR, bright), gain, at);
}

/**
 * The level-up stinger (progression review, 2026-11-29: the owner wants the level-up to feel big): the HUD's
 * level stamp and the Debrief's level-up beat. A clean low hit for weight, a struck D major chord on the FM
 * key, and four glass bells rising D-F#-A-D over it, in the stings' hall; about 1.4 s, nothing honking.
 */
function rankup(rnd) {
  const x = new Float32Array(len(1.25));
  mixInto(x, sub(len(0.7), 55, 0.2), 0.5, 0);
  mixInto(x, air(len(0.3), rnd, 3600, 0.05), 0.18, 0);
  stab(x, [62, 66, 69, 74], 0, 0.16, 0.36, 1.6);
  bells(x, [[81, 0.04, 0.26, 0.2], [85, 0.1, 0.28, 0.2], [88, 0.16, 0.32, 0.21], [93, 0.22, 0.45, 0.24]], 0.65);
  return hall(x, 0.24, 1.05, 21);
}

/** Chords as MIDI notes; everything here sits in D. */
const STING = {
  /** LIVE: a clean low hit under a bright D(add9) stab and two rising bells. */
  match_start(rnd) {
    const x = new Float32Array(len(2.6));
    mixInto(x, sub(len(1.6), 49, 0.3), 0.45, 0);
    mixInto(x, air(len(0.4), rnd, 3200, 0.07), 0.3, 0);
    stab(x, [62, 66, 69, 76], 0, 0.2, 0.42, 1.8);
    bells(x, [[81, 0.09, 0.35, 0.2], [86, 0.18, 0.45, 0.18]]);
    return hall(x, 0.26, 1.3, 3);
  },
  /** Bb - C - D: the lift into the home chord, with the bells climbing over it. */
  victory(rnd) {
    const x = new Float32Array(len(4.4));
    const steps = [[0, [58, 62, 65], 46], [0.42, [60, 64, 67], 48], [0.84, [62, 66, 69, 74], 50]];
    steps.forEach(([at, notes, bass], k) => {
      const last = k === steps.length - 1;
      stab(x, notes, at, 0.11, last ? 0.9 : 0.32, 1.5);
      chord(x, notes, at, 0.03, last ? 1.0 : 0.3, last ? 0.9 : 0.15, 0.1, 0.75);
      mixInto(x, sub(len(last ? 2.4 : 0.8), midi(bass - 12), last ? 0.6 : 0.2), last ? 0.42 : 0.3, at);
    });
    bells(x, [[74, 0.84, 0.9, 0.12], [78, 0.925, 0.9, 0.12], [81, 1.01, 0.9, 0.12], [86, 1.095, 1.1, 0.13], [93, 1.3, 0.7, 0.06]]);
    mixInto(x, air(len(0.6), rnd, 3600, 0.1), 0.18, 0.84);
    return hall(x, 0.3, 1.5, 5);
  },
  /** Dm - Bbmaj7 - Dm(add9): slow and dark, but every chord is consonant. */
  defeat() {
    const x = new Float32Array(len(4.6));
    const steps = [[0, [62, 65, 69], 38], [1.0, [58, 62, 65, 69], 34], [2.0, [62, 65, 69, 76], 38]];
    steps.forEach(([at, notes, bass], k) => {
      const last = k === steps.length - 1;
      chord(x, notes, at, 0.25, last ? 0.8 : 0.6, last ? 1.1 : 0.35, 0.12, 0.45);
      mixInto(x, sub(len(last ? 2.6 : 1.4), midi(bass), last ? 0.9 : 0.5), 0.3, at);
    });
    bells(x, [[81, 0.05, 1.0, 0.11], [77, 1.05, 1.0, 0.11], [74, 2.05, 1.3, 0.12]], 0.5);
    return hall(x, 0.34, 1.6, 7);
  },
  /** An open Dsus2 that neither resolves up nor down. */
  draw() {
    const x = new Float32Array(len(3.4));
    chord(x, [62, 69, 76], 0, 0.12, 0.8, 0.8, 0.13, 0.6);
    stab(x, [62, 69, 76], 0, 0.08, 0.6, 1.2);
    mixInto(x, sub(len(1.8), midi(38), 0.6), 0.32, 0);
    bells(x, [[81, 0.1, 0.8, 0.11], [88, 0.4, 0.9, 0.09]], 0.6);
    return hall(x, 0.33, 1.5, 9);
  },
  medal(rnd) {
    const x = assemble(0.9, [[click(rnd, 3600, 0.006), 0, 0.45]]);
    bells(x, [[88, 0, 0.22, 0.55], [93, 0.075, 0.3, 0.6]], 0.6);
    return hall(x, 0.2, 0.9, 11);
  },
  medal_big(rnd) {
    const x = new Float32Array(len(1.8));
    mixInto(x, sub(len(0.9), 65, 0.25), 0.34, 0);
    mixInto(x, air(len(0.3), rnd, 3400, 0.05), 0.16, 0);
    stab(x, [69, 76], 0, 0.12, 0.4, 1.5);
    bells(x, [[81, 0, 0.35, 0.17], [85, 0.065, 0.38, 0.17], [88, 0.13, 0.42, 0.17], [93, 0.195, 0.55, 0.18]], 0.6);
    return hall(x, 0.26, 1.2, 13);
  },
  score(rnd) {
    const x = assemble(0.3, [[thunk(rnd, 520, 0.014), 0, 0.7]]);
    bells(x, [[88, 0, 0.08, 0.45]], 0.5);
    return [x];
  },
  /** Recon sweep on our side: a pure sonar ping answered by its own echo. */
  sweep(rnd) {
    const ping = glass(len(1.2), midi(86), 0.25, SR, 0.25);
    const echo = Float32Array.from(ping);
    biquad(echo, 'lp', 2400, 0.7);
    const x = assemble(1.9, [[click(rnd, 3000, 0.004), 0, 0.25], [ping, 0, 0.7], [echo, 0.42, 0.24], [echo, 0.84, 0.09]]);
    return hall(x, 0.28, 1.5, 15);
  },
  /** Their sweep: a quick falling fourth, twice. Tense by rhythm, not by clash. */
  sweep_enemy(rnd) {
    const x = new Float32Array(len(1.5));
    const key = (m) => fm(len(0.6), midi(m), { ratio: 1, index: 1.1, indexTau: 0.04, tau: 0.11 });
    for (const at of [0, 0.34]) {
      mixInto(x, key(81), 0.5, at);
      mixInto(x, key(76), 0.5, at + 0.12);
    }
    mixInto(x, sub(len(0.7), 58, 0.18), 0.22, 0);
    mixInto(x, air(len(0.2), rnd, 2400, 0.03), 0.1, 0);
    return hall(x, 0.24, 1.3, 17);
  },
  /** Neutral announcement: a radio keying up and a soft rising fourth. */
  announce(rnd) {
    const sq = white(len(0.07), rnd);
    biquad(sq, 'bp', 2400, 1.2);
    swell(sq, 0.004, 0.03, 0.01);
    const x = assemble(0.9, [[normalize(sq, 1), 0, 0.2]]);
    bells(x, [[81, 0.07, 0.18, 0.45], [86, 0.17, 0.24, 0.45]], 0.55);
    return hall(x, 0.2, 1, 19);
  },
  announce_good(rnd) {
    const x = assemble(1.1, [[click(rnd, 3000, 0.004), 0, 0.2]]);
    bells(x, [[74, 0, 0.15, 0.42], [78, 0.09, 0.15, 0.42], [81, 0.18, 0.32, 0.48]], 0.6);
    return hall(x, 0.24, 1.1, 21);
  },
  announce_bad() {
    const x = new Float32Array(len(1.3));
    bells(x, [[77, 0, 0.2, 0.45], [74, 0.14, 0.38, 0.5]], 0.45);
    mixInto(x, sub(len(0.8), 58, 0.2), 0.24, 0.14);
    return hall(x, 0.26, 1.2, 23);
  },
  /** The local player goes down: a muffled blow and a soft, dark fifth. */
  death(rnd) {
    const x = new Float32Array(len(2));
    mixInto(x, sub(len(1.2), 55, 0.3), 0.42, 0);
    mixInto(x, air(len(0.5), rnd, 1300, 0.09), 0.4, 0);
    chord(x, [62, 69], 0.02, 0.03, 0.15, 0.5, 0.2, 0.3);
    // a soft falling fifth on the bells: the floor going out from under you, gently
    bells(x, [[69, 0.06, 0.45, 0.16], [62, 0.3, 0.8, 0.18]], 0.35);
    return hall(x, 0.3, 1.4, 25);
  },
  /** Countdown second: a muted wooden tock. */
  countdown(rnd) {
    return [assemble(0.25, [[thunk(rnd, 660, 0.02), 0, 1], [click(rnd, 1900, 0.004, 0.4), 0, 0.5]])];
  },
  /** Final ten seconds: the same clock, tighter and higher, with a faint bell on top. */
  countdown_final(rnd) {
    const x = assemble(0.3, [[thunk(rnd, 990, 0.016), 0, 1], [click(rnd, 2800, 0.004, 0.5), 0, 0.6]]);
    bells(x, [[86, 0, 0.05, 0.22]], 0.5);
    return [x];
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
        // clean mastering: headroom instead of a soft clipper, so tonal sounds stay clean
        return rendered(normalize(trimTail(chans, -62), peak));
      },
    });
  };
  const uiPeak = { hover: 0.16, click: 0.4, back: 0.38, toggle: 0.36, tick: 0.2, confirm: 0.42, error: 0.45, xp: 0.18, levelup: 0.5, unlock: 0.4, complete: 0.4 };
  for (const [name, make] of Object.entries(UI)) add(`ui:${name}`, 'ui', name === 'hover' || name === 'tick' || name === 'xp' ? 3 : 2, uiPeak[name], make);
  // Loud enough to read through the shooter's own gunfire: the hit is the most important sound in a fight.
  add('hit:marker', 'feedback', 4, 0.8, hitMarker);
  add('hit:head', 'feedback', 2, 0.85, hitHead);
  add('hit:kill', 'feedback', 2, 0.9, hitKill);
  const peaks = { death: 0.62, match_start: 0.78, victory: 0.8, defeat: 0.72, draw: 0.7, medal: 0.48, medal_big: 0.6, score: 0.25, sweep: 0.48, sweep_enemy: 0.5, announce: 0.4, announce_good: 0.44, announce_bad: 0.46, countdown: 0.4, countdown_final: 0.45 };
  // Mood belongs to the music volume; information (the clock, the lead, the recon sweep, medals) to
  // the interface volume, so turning the ambience down to hear footsteps never silences it.
  const mood = ['match_start', 'victory', 'defeat', 'draw', 'death'];
  // too slow to render inside a frame: these wait for the background render
  const slow = ['match_start', 'victory', 'defeat', 'draw', 'death', 'sweep', 'sweep_enemy', 'medal_big', 'announce_bad'];
  for (const [name, make] of Object.entries(STING)) add(`sting:${name}`, mood.includes(name) ? 'sting' : 'alert', 1, peaks[name], make, slow.includes(name));
  // last: a render's seed is its place in this list, so an id added anywhere else would change every sound after it
  add('hit:confirm', 'feedback', 1, 0.6, hitConfirm);
  // After it, for the same reason: RISE's rise, whose fallback is the big medal's bells.
  add('sting:rise', 'alert', 1, 0.6, STING.medal_big, true);
  // After that, for the same reason: the level-up stinger (progression review).
  add('ui:rankup', 'ui', 1, 0.62, rankup, true);
  return list;
}
