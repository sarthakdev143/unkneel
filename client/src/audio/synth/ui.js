// Interface and feedback sounds: menu clicks (small physical switches, not
// beeps), hit confirmation, and the stings of the match flow. Five of the
// stings are still synthesised - short pieces for glass bells, a struck FM key,
// soft pads and a clean low hit (tonal.js), always on consonant chords in the
// mid register, with their own room baked in. The other ten are the board's
// own recordings (rec-board-stings, 2026-12-07) and hold no recipe at all: a
// sound is its recording or silence (CONTRACT 9.11), never a synthesised
// stand-in. Nothing here may honk: no saw stacks, no low brass, no neighbouring
// semitones.

import { SR, makeRng, jit, white, biquad, lp1, hp1, decay, modal, mixInto, normalize, dcBlock, trimTail, rendered, reverb } from './dsp.js';
import { click, thunk, thud, assemble } from './parts.js';
import { midi, glass, fm, pad, sub, air } from './tonal.js';
import { hush } from './hush.js';

const len = (s) => Math.ceil(s * SR);

/**
 * A sound the board recorded (rec-board-ui 2026-12-07): it has one take and no recipe, so the
 * tools and the tests render a hush for it (hush.js) and never a synthesised stand-in for it.
 */
const RECORDED = Symbol('recorded');
/** The three interface sounds the board recorded, each with its own hush seed. */
const RECORDED_UI = Object.freeze({ xp: 0x6de1b1, unlock: 0x6de1b2, complete: 0x6de1b3 });
/**
 * The ten match-flow stings the board recorded (rec-board-stings, 2026-12-07), each with its own
 * hush seed. Their recipes are gone: the game plays their files, and what the tools and the tests
 * render in their place is the air before the sound, never a stand-in for it.
 */
const RECORDED_STING = Object.freeze({
  score: 0x6de1c1,
  sweep: 0x6de1c3,
  sweep_enemy: 0x6de1c5,
  announce: 0x6de1c8,
  announce_good: 0x6de1cb,
  announce_bad: 0x6de1cc,
  death: 0x6de1cd,
  countdown: 0x6de1cf,
  countdown_final: 0x6de1c11,
  draw: 0x6de1c12,
  // the two medal stings joined them in wave 14: the recorded bell and the recorded swell take
  // their ids over, and the catalogue keeps no synthesised stand-in for either.
  medal: 0x6de1c14,
  medal_big: 0x6de1c15,
});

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
  // The XP counter's tick, the unlock and the completion are the board's own recordings now
  // (tools/sfx/boardUi.mjs, rec-board-ui 2026-12-07): a wood click that can repeat many times a
  // second, a steel padlock shackle opening, and a tubular bell. They have no recipe here on
  // purpose: the game holds no recipe, and a synthesised stand-in is not the recorded sound.
  xp: RECORDED,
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
  unlock: RECORDED,
  complete: RECORDED,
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
  /** The board's own take (rec-board-stings): no recipe, only a hush. */
  draw: RECORDED,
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
  /** The other nine the board recorded (rec-board-stings): no recipe, only a hush. */
  score: RECORDED,
  sweep: RECORDED,
  sweep_enemy: RECORDED,
  announce: RECORDED,
  announce_good: RECORDED,
  announce_bad: RECORDED,
  death: RECORDED,
  countdown: RECORDED,
  countdown_final: RECORDED,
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
  const uiPeak = { hover: 0.16, click: 0.4, back: 0.38, toggle: 0.36, tick: 0.2, confirm: 0.42, error: 0.45, levelup: 0.5 };
  for (const [name, make] of Object.entries(UI)) {
    const seed = RECORDED_UI[name];
    if (seed !== undefined) {
      // the board's own take, and no recipe (the list keeps its place, so every other sound's
      // seed - and so every other sound - is untouched). The XP tick and the padlock are one take
      // each; the reward screen's finishing sound moved to the metal family (wave 14) and comes
      // with three takes, so the bank can vary it.
      list.push({ id: `ui:${name}`, cat: 'ui', variants: name === 'complete' ? 3 : 1, heavy: false, render: () => hush(seed) });
      continue;
    }
    add(`ui:${name}`, 'ui', name === 'hover' || name === 'tick' ? 3 : 2, uiPeak[name], make);
  }
  // Loud enough to read through the shooter's own gunfire: the hit is the most important sound in a fight.
  add('hit:marker', 'feedback', 4, 0.8, hitMarker);
  add('hit:head', 'feedback', 2, 0.85, hitHead);
  add('hit:kill', 'feedback', 2, 0.9, hitKill);
  const peaks = { match_start: 0.78, victory: 0.8, defeat: 0.72, medal: 0.48, medal_big: 0.6 };
  // Mood belongs to the music volume; information (the clock, the lead, the recon sweep, medals) to
  // the interface volume, so turning the ambience down to hear footsteps never silences it.
  const mood = ['match_start', 'victory', 'defeat', 'draw', 'death'];
  // too slow to render inside a frame: these wait for the background render
  const slow = ['match_start', 'victory', 'defeat', 'draw', 'death', 'sweep', 'sweep_enemy', 'medal_big', 'announce_bad'];
  for (const [name, make] of Object.entries(STING)) {
    const seed = RECORDED_STING[name];
    if (seed !== undefined) {
      // the recorded take, and no recipe (the list keeps its place, so every other sound's seed
      // - and so every other sound - is untouched). Wave 14 re-voiced the ten match-flow stings
      // in the game's own metal family, three takes each, so the bank can vary them.
      list.push({ id: `sting:${name}`, cat: mood.includes(name) ? 'sting' : 'alert', variants: 3, heavy: slow.includes(name), render: () => hush(seed) });
      continue;
    }
    add(`sting:${name}`, mood.includes(name) ? 'sting' : 'alert', 1, peaks[name], make, slow.includes(name));
  }
  // last: a render's seed is its place in this list, so an id added anywhere else would change every sound after it
  // The drop confirm: the recorded metal ping, and no recipe at all. The glockenspiel tone that used to
  // stand here left the game with the rest of the celesta (wave 14), so the tools and the tests render the
  // air before the ping, never a tone in its place.
  list.push({ id: 'hit:confirm', cat: 'feedback', variants: 1, heavy: false, render: () => hush(0x6de1c16) });
  // After it, for the same reason: RISE's rise, whose fallback is the big medal's bells.
  add('sting:rise', 'alert', 1, 0.6, STING.medal_big, true);
  return list;
}
