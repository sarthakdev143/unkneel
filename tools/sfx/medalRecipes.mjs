// The medal family (CONTRACT 6.4 Medals, 9.11): one stinger for every medal and every life streak
// step, the announcer's words and the players' barks. Built by `node tools/sfx/build.mjs --set medals`
// into client/public/audio/medals/ and the lazily loaded table client/src/audio/medalFiles.js.
//
// One sonic DNA, escalating with the tier. Every stinger opens on the same struck brass "tink" (a
// recorded anvil, its body cut away) and answers it with glockenspiel bells in D. Then, by tier:
//   common  the tink and one or two bells, dry and short (a tick): mono, ~0.3-0.5 s, quiet.
//   skill   a motif of its own (its rhythm and contour, never just a pitch) over a punch of low end
//           and a small room: mono, ~0.6-1.1 s.
//   rare    a recorded cinematic hit (and for the biggest a braam, a riser, a second hit) under a
//           chord and a longer motif, a sub and a hall: stereo, ~1.2-2.4 s, the loudest.
// The life streak ladder climbs on one line: every step has its own count of strikes and notes, its
// own rhythm and layers, and from 5 up the rare tier's weight, each step heavier and brighter than the
// last (no step is another one pitched up: tools/sfx/abx.mjs checks it blind).
//
// Loudness: an absolute momentary target per tier (`LUFS`), set against the synthesised medal
// sting it replaces (sting:medal, -10.8 LUFS M) so the established mix stays where it was.

import { biquad, hp1, lp1, reverb, makeRng, white } from '../../client/src/audio/synth/dsp.js';
import { sub, air } from '../../client/src/audio/synth/tonal.js';
import { thunk, click } from '../../client/src/audio/synth/parts.js';

export const MEDAL_LUFS = Object.freeze({ common: -19, skill: -13.5, rare: -11.5, signature: -10.5, announcer: -12, bark: -16 });
const RATE = Object.freeze({
  common: { webm: 32, mp3: 64 },
  skill: { webm: 44, mp3: 80 },
  rare: { webm: 48, mp3: 96 },
  voice: { webm: 32, mp3: 64 },
});

// ------------------------------------------------------------------ parts --
/** The glockenspiel take (sources.mjs glock) sounds F7 at its own rate (sting:rise: 0.63 is A6). */
const GLOCK_MIDI = 101;
/**
 * UNKNEELED opens on its hit (no lead of silence: samples.js trims any lead over 10 ms). The game starts it
 * on sting:rise's hit, 0.3 s into the rise stinger (its riser leads into it: recipes.mjs), on the audio
 * clock (client/src/audio/medalMix.js MEDAL_RISE_LAG).
 */
const RISE_HIT = 0;
const D = { A4: 69, B4: 71, C5: 72, D5: 74, E5: 76, F5: 77, Fs5: 78, G5: 79, A5: 81, Bb5: 82, C6: 84, D6: 86, E6: 88, F6: 89, Fs6: 90, G6: 91, A6: 93, Bb6: 94, C7: 96, D7: 98, E7: 100, F7: 101, Fs7: 102, A7: 105 };

/** One bell at midi note `m`, `len` seconds, ringing out with `tau`. */
function bell(h, m, len = 0.9, tau = 0.3) {
  const rate = Math.pow(2, (m - GLOCK_MIDI) / 12);
  const x = h.mono('glock');
  const on = h.onset(x, 0, 0.2);
  const y = h.resample(x.slice(Math.max(0, on - h.ms(1)), on + h.sec(len * rate + 0.05)), rate);
  return h.envelope(y.slice(0, h.sec(len)), { pre: 0.001, hold: 0.02, tau });
}

/** The family's struck-brass tink: an anvil's first 70 ms, its body taken off (all the DNA, none of the thud). */
function tink(h, which = 0, hp = 1600, len = 0.07) {
  const x = h.mono(which ? 'anvil2' : 'anvil1');
  const on = h.onset(x, 0, 0.2);
  const y = h.envelope(h.take(x, on, 0.5, len), { pre: 0.0005, hold: 0.004, tau: len / 4 });
  biquad(y, 'hp', hp, 0.7);
  biquad(y, 'hp', hp, 0.7);
  biquad(y, 'peak', 4200, 1, 4);
  return h.norm(y);
}

/** A recorded cinematic hit, from its onset: `key` hardHit, dramaticHit or lowImpact; mono or [l, r]. */
function hit(h, key, { len = 1, hold = 0.1, tau = 0.3, lowCut = 0, mid = 0, stereo = false } = {}) {
  const chans = stereo ? h.stereo(key) : [h.mono(key)];
  const on = h.onset(chans[0], 0, 0.3);
  const out = chans.map((c) => {
    const y = h.fadeOut(h.envelope(h.take(c, on, 1, len), { pre: 0.001, hold, tau }), Math.min(0.25, len / 3));
    if (lowCut) biquad(y, 'loshelf', 110, 0.7, -lowCut);
    if (mid) biquad(y, 'peak', 600, 0.8, mid);
    return y;
  });
  return stereo ? out : out[0];
}

/** The low brass swell (sources.mjs braam), its first `len` seconds. */
function braam(h, len = 1.4, stereo = false) {
  const chans = stereo ? h.stereo('braam') : [h.mono('braam')];
  const on = h.onset(chans[0], 0, 1);
  const out = chans.map((c) => {
    const y = h.envelope(h.take(c, on, 5, len), { pre: 0.01, hold: 0.25, tau: 0.35 });
    biquad(y, 'lp', 1800, 0.7);
    return h.fadeOut(y, 0.3);
  });
  return stereo ? out : out[0];
}

/** The recorded riser cut so its loudest point lands `lead` seconds in (the hit goes there). */
function riserInto(h, lead, stereo = false) {
  const chans = stereo ? h.stereo('riser') : [h.mono('riser')];
  const peakAt = h.loudestAt(chans[0], 8, 11);
  const out = chans.map((c) => {
    const y = c.slice(peakAt - h.sec(lead), peakAt + h.sec(0.03));
    h.fadeIn(y, Math.min(0.15, lead * 0.6));
    return h.fadeOut(y, 0.03);
  });
  return stereo ? out : out[0];
}

/** The knife's steel shing (sources.mjs schwing): its first `len` seconds. */
function shing(h, len = 0.45) {
  const x = h.mono('schwing');
  const on = h.onset(x, 0, 0.5);
  const y = h.envelope(h.take(x, on, 2, len), { pre: 0.002, hold: 0.05, tau: 0.12 });
  biquad(y, 'hp', 900, 0.7);
  return h.norm(y);
}

/** A whoosh (sources.mjs cableSwoosh) whose loudest point is `at` seconds in. */
function swoosh(h, at = 0.12, len = 0.35) {
  const x = h.mono('cableSwoosh');
  const p = h.loudestAt(x, 0, x.length / 48000 - 0.05);
  const y = new Float32Array(h.sec(len));
  for (let i = 0; i < y.length; i++) y[i] = x[p - h.sec(at) + i] || 0;
  h.fadeIn(y, at * 0.8);
  h.fadeOut(y, len - at);
  biquad(y, 'hp', 500, 0.7);
  return h.norm(y);
}

/** The synthesised low end of every tier: a clean sub at `hz`. */
const subHit = (h, hz, tau, len = 1) => sub(h.sec(len), hz, tau, 48000);

/** A falling sine, `f0` to `f1` Hz over `dur` (SHUTDOWN's power-down). */
function fall(h, f0, f1, dur, len) {
  const n = h.sec(len);
  const y = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / 48000;
    const f = f0 * Math.pow(f1 / f0, Math.min(1, t / dur));
    ph += (2 * Math.PI * f) / 48000;
    const e = Math.min(1, t / 0.01) * Math.exp(-Math.max(0, t - dur * 0.7) / 0.12);
    y[i] = e * (Math.sin(ph) + 0.3 * Math.sin(2 * ph) + 0.12 * Math.sin(3 * ph));
  }
  return y;
}

/** Mix a list of [mono source, at seconds, gain] into `len` seconds of mono. */
function layer(h, len, parts) {
  let y = new Float32Array(h.sec(len));
  for (const [src, at, gain] of parts) if (src) y = h.mix(y, src, gain, at);
  return y.length > h.sec(len) ? y.slice(0, h.sec(len)) : y;
}

/** Bells for a motif: [[note, at, gain, len?, tau?], ...] as layer parts. */
const bells = (h, motif) => motif.map(([m, at, gain, len = 0.9, tau = 0.3]) => [bell(h, m, len, tau), at, gain]);

/** A small room baked into mono (skill), or a stereo hall around mono (rare). */
function roomMono(x, wet, size, seed) {
  const y = Float32Array.from(x);
  const r = reverb(x, { size, decay: 0.75, damp: 0.5, seed });
  for (let i = 0; i < y.length; i++) y[i] += r[i] * wet;
  return y;
}
function hall(h, x, wet, size, seed) {
  const l = Float32Array.from(x);
  const r = Float32Array.from(x);
  h.mixInPlace(l, reverb(x, { size, decay: 0.82, damp: 0.42, seed }), wet);
  h.mixInPlace(r, reverb(x, { size: size * 1.07, decay: 0.82, damp: 0.42, seed: seed + 9 }), wet);
  return [l, r];
}
/** Stereo layers (rare): mono parts placed a hair apart, then the hall. */
function wide(h, len, parts, wet, size, seed) {
  const dry = layer(h, len, parts);
  return hall(h, dry, wet, size, seed);
}

/**
 * Clean ends for every channel at once: cut where the loudest channel falls under `db` (one length for
 * all, so a stereo pair stays a pair), fade the last `tail` seconds, then the build's own silent ends.
 */
function finish(h, chans, tail = 0.12, db = -50) {
  let peak = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  const thr = peak * Math.pow(10, db / 20);
  const n = Math.max(...chans.map((c) => c.length));
  let last = 0;
  for (const c of chans) for (let i = c.length - 1; i > last; i--) if (Math.abs(c[i]) >= thr) last = i;
  const len = Math.min(n, last + h.sec(0.01));
  return chans.map((c) => {
    const y = new Float32Array(len);
    y.set(c.subarray(0, Math.min(len, c.length)));
    return h.endOnZero(h.fadeOut(y, Math.min(tail, len / 48000 / 3)));
  });
}

// ----------------------------------------------------------------- recipes --
/** A seed of the whole id (FNV-1a): no two recipes share their noise or their room. */
function seedOf(id) {
  let x = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) x = Math.imul(x ^ id.charCodeAt(i), 0x01000193);
  return x >>> 0;
}

const recipe = (id, tier, len, sources, build, o = {}) => ({
  id: `medal:${id}`,
  file: `medal-${id.replace(/_/g, '-')}`,
  variants: 1,
  channels: tier === 'rare' ? 2 : 1,
  rate: RATE[tier],
  tier,
  lufs: o.lufs ?? MEDAL_LUFS[tier],
  ceiling: 0.84,
  sources: ['anvil1', 'anvil2', 'glock', ...sources],
  build(v, h) {
    const made = build(h, makeRng(seedOf(id)));
    const chans = Array.isArray(made) ? made : [made];
    return finish(h, chans, o.tail ?? 0.12);
  },
});

const COMMON = [
  // HEADSHOT: the brightest tick, one high bell, gone at once.
  recipe('headshot', 'common', 0.35, [], (h) => {
    const y = layer(h, 0.35, [[tink(h, 1, 2400), 0, 0.8], ...bells(h, [[D.A7, 0.004, 0.55, 0.3, 0.07]])]);
    hp1(y, 600);
    return y;
  }),
  // POINT BLANK: a close, dry knock and a low bell, as tight as the shot.
  recipe('point_blank', 'common', 0.32, [], (h, rnd) => layer(h, 0.32, [
    [thunk(rnd, 210, 0.02), 0, 0.9], [tink(h, 0, 1200), 0.002, 0.45], ...bells(h, [[D.D6, 0.006, 0.6, 0.25, 0.06]]),
  ])),
  // LONGSHOT: one bell and its echo coming back from far off, twice.
  recipe('longshot', 'common', 0.55, [], (h) => {
    const b = bell(h, D.E7, 0.3, 0.08);
    const echo = Float32Array.from(b);
    lp1(echo, 2200, 48000);
    return layer(h, 0.55, [[tink(h, 1, 2000), 0, 0.6], [b, 0.003, 0.6], [echo, 0.17, 0.25], [echo, 0.32, 0.1]]);
  }),
  // QUICK DRAW: a holster's snap, two ticks a beat apart, then the bell.
  recipe('quick_draw', 'common', 0.36, [], (h, rnd) => layer(h, 0.36, [
    [click(rnd, 3200, 0.004), 0, 0.7], [tink(h, 0, 1800), 0.05, 0.7], ...bells(h, [[D.C7, 0.052, 0.5, 0.25, 0.07]]),
  ])),
  // BOOM: a low thump with a crackle on it and a bell above.
  recipe('boom', 'common', 0.5, [], (h, rnd) => {
    const crackle = white(h.sec(0.12), rnd);
    biquad(crackle, 'bp', 2600, 1.5);
    h.envelope(crackle, { pre: 0.001, hold: 0.01, tau: 0.03 });
    return layer(h, 0.5, [[subHit(h, 66, 0.1, 0.5), 0, 0.6], [thunk(rnd, 260, 0.04), 0, 0.5], [h.norm(crackle), 0.004, 0.5], [tink(h, 1, 1400), 0, 0.45], ...bells(h, [[D.A6, 0.01, 0.5, 0.3, 0.08]])]);
  }),
];

/** A skill stinger: the tink, a punch of low end, the motif's bells, a small room. */
function skill(id, len, motif, { low = 60, lowGain = 0.5, extra = [], sources = [], wet = 0.2 } = {}) {
  return recipe(id, 'skill', len, sources, (h, rnd) => {
    const y = layer(h, len, [
      [tink(h, 0, 1500), 0, 0.6],
      [subHit(h, low, 0.14, Math.min(len, 0.8)), 0, lowGain],
      [thunk(rnd, 320, 0.025), 0, 0.35],
      ...bells(h, motif),
      ...extra.map(([make, at, gain]) => [make(h, rnd), at, gain]),
    ]);
    return roomMono(y, wet, 0.6, seedOf(id) % 997);
  });
}

const SKILL = [
  // FIRST BLOOD: dark and certain: a low minor third, long then short, over a deeper punch.
  skill('first_blood', 1.0, [[D.D6, 0, 0.6, 0.8, 0.3], [D.F6, 0.22, 0.45, 0.7, 0.25], [D.A5, 0.36, 0.35, 0.6, 0.25]], { low: 46, lowGain: 0.7 }),
  // REVENGE: down a fifth and back: the debt paid.
  skill('revenge', 0.95, [[D.A6, 0, 0.5, 0.5, 0.15], [D.D6, 0.12, 0.5, 0.5, 0.15], [D.A6, 0.3, 0.55, 0.6, 0.25]], { low: 55 }),
  // SAVIOR: a quick bright rise up the major triad, air around it: a shield.
  skill('savior', 0.85, [[D.D6, 0, 0.45, 0.4, 0.12], [D.Fs6, 0.06, 0.45, 0.4, 0.12], [D.A6, 0.12, 0.55, 0.6, 0.22]], {
    low: 70, lowGain: 0.3, extra: [[(h, rnd) => air(h.sec(0.4), rnd, 4200, 0.12, 48000), 0.1, 0.25]],
  }),
  // BLINDSIDE: a whoosh past the ear, then a low-high pair from behind.
  skill('blindside', 0.8, [[D.F6, 0.14, 0.5, 0.4, 0.1], [D.C7, 0.22, 0.45, 0.5, 0.18]], {
    low: 62, lowGain: 0.35, sources: ['cableSwoosh'], extra: [[(h) => swoosh(h, 0.12, 0.3), 0, 0.5]],
  }),
  // NO-SCOPE: a rapid triplet up, high and showy.
  skill('no_scope', 0.75, [[D.D7, 0, 0.45, 0.25, 0.06], [D.E7, 0.05, 0.45, 0.25, 0.06], [D.A7, 0.1, 0.55, 0.5, 0.2]], { low: 75, lowGain: 0.25 }),
  // HUMILIATION: the knife's steel shing and one flat low bell.
  skill('humiliation', 0.85, [[D.D6, 0.18, 0.5, 0.6, 0.3]], {
    low: 58, lowGain: 0.4, sources: ['schwing'], extra: [[(h) => shing(h, 0.4), 0, 0.6]],
  }),
  // COMEBACK: three notes climbing slowly, each louder than the last.
  skill('comeback', 1.05, [[D.A5, 0, 0.3, 0.5, 0.2], [D.D6, 0.18, 0.45, 0.5, 0.2], [D.F6, 0.36, 0.65, 0.7, 0.3]], { low: 50, lowGain: 0.55 }),
  // BUZZER BEATER: a clock's tick-tock, then the chord lands with the bell on top.
  skill('buzzer_beater', 1.0, [[D.D6, 0.24, 0.35, 0.6, 0.3], [D.F6, 0.24, 0.3, 0.6, 0.3], [D.A6, 0.24, 0.3, 0.6, 0.3], [D.D7, 0.27, 0.45, 0.7, 0.3]], {
    low: 48, lowGain: 0.6, extra: [[(h, rnd) => thunk(rnd, 1100, 0.012), 0, 0.7], [(h, rnd) => thunk(rnd, 780, 0.014), 0.11, 0.7]],
  }),
  // The ladder's first steps: as many strikes and bells as kills, each step a layer heavier.
  // 2 BACK TO BACK: two strikes, a fifth apart.
  skill('streak_2', 0.7, [[D.D6, 0, 0.5, 0.45, 0.14], [D.A6, 0.1, 0.55, 0.55, 0.2]], {
    low: 60, lowGain: 0.35, extra: [[(h) => tink(h, 1, 1500), 0.1, 0.55]],
  }),
  // 3 ON A ROLL: three, up the minor triad, a punch under the last.
  skill('streak_3', 0.85, [[D.D6, 0, 0.45, 0.4, 0.12], [D.F6, 0.085, 0.5, 0.4, 0.12], [D.A6, 0.17, 0.6, 0.6, 0.22]], {
    low: 55, lowGain: 0.5, extra: [[(h) => tink(h, 1, 1500), 0.085, 0.5], [(h) => tink(h, 0, 1500), 0.17, 0.55], [(h, rnd) => thunk(rnd, 240, 0.03), 0.17, 0.5]],
  }),
  // 4 HEATING UP: four, into the octave, the low end now a sub, and a crackle of heat on top.
  skill('streak_4', 1.0, [[D.D6, 0, 0.45, 0.35, 0.1], [D.F6, 0.075, 0.5, 0.35, 0.1], [D.A6, 0.15, 0.55, 0.35, 0.12], [D.D7, 0.225, 0.65, 0.7, 0.28]], {
    low: 46, lowGain: 0.75, wet: 0.25,
    extra: [[(h) => tink(h, 1, 1500), 0.075, 0.45], [(h) => tink(h, 0, 1500), 0.15, 0.5], [(h) => tink(h, 1, 1500), 0.225, 0.6],
      [(h, rnd) => air(h.sec(0.5), rnd, 5200, 0.2, 48000), 0.22, 0.2]],
  }),
];

/** A rare stinger: stereo, a recorded hit, the sub, a chord or motif, a hall. `parts(h, rnd)` returns mono layer parts. */
function rare(id, len, parts, { sources = [], wet = 0.3, size = 1.2, lufs, tail = 0.3, tinkAt = 0 } = {}) {
  return recipe(id, 'rare', len, sources, (h, rnd) => wide(h, len, [[tink(h, 0, 1400), tinkAt, 0.5], ...parts(h, rnd)], wet, size, seedOf(id) % 997), { lufs, tail });
}
const HIT = ['hardHit'];

const RARE = [
  // The multi-kills: as many hits as kills, each level its own rhythm, chord and length.
  // DOUBLE KILL: a heartbeat: two hard hits a long beat apart, the open fifth (D and A) on them. Short.
  rare('double_kill', 1.15, (h) => [
    [hit(h, 'hardHit', { len: 0.45, tau: 0.1, lowCut: 6 }), 0, 0.75], [hit(h, 'hardHit', { len: 0.6, tau: 0.18, lowCut: 3 }), 0.24, 0.9],
    [subHit(h, 52, 0.25, 0.8), 0.24, 0.45], ...bells(h, [[D.D7, 0.002, 0.5, 0.35, 0.1], [D.A7, 0.242, 0.55, 0.6, 0.2]]),
  ], { sources: HIT, wet: 0.2, size: 0.8, tail: 0.2 }),
  // TRIPLE KILL: a waltz: three even hits, F major climbing on them (F A C), the sub on the third.
  rare('triple_kill', 1.5, (h) => [
    ...[0, 0.17, 0.34].map((at, i) => [hit(h, 'hardHit', { len: i === 2 ? 0.9 : 0.35, tau: i === 2 ? 0.28 : 0.08, lowCut: i === 2 ? 2 : 7 }), at, 0.65 + 0.12 * i]),
    [subHit(h, 44, 0.35, 1.1), 0.34, 0.55],
    ...bells(h, [[D.F6, 0.002, 0.45, 0.3, 0.09], [D.A6, 0.172, 0.5, 0.3, 0.09], [D.C7, 0.342, 0.6, 0.9, 0.35], [D.F7, 0.342, 0.3, 0.9, 0.35]]),
  ], { sources: HIT, wet: 0.26, size: 1.0 }),
  // QUAD KILL: a drum roll: four hits in a rush (80 ms apart), then the braam swelling up under a held
  // G minor chord. The roll first, the weight after.
  rare('quad_kill', 1.9, (h) => [
    ...[0, 0.08, 0.16, 0.24].map((at) => [hit(h, 'hardHit', { len: 0.3, tau: 0.06, lowCut: 8 }), at, 0.6]),
    [braam(h, 1.5), 0.3, 0.6], [subHit(h, 41, 0.45, 1.4), 0.3, 0.55],
    ...bells(h, [[D.G6, 0.32, 0.4, 1.3, 0.55], [D.Bb6, 0.32, 0.35, 1.3, 0.55], [D.D7, 0.32, 0.35, 1.3, 0.55], [D.G6, 0.002, 0.3, 0.2, 0.05], [D.G6, 0.162, 0.3, 0.2, 0.05]]),
  ], { sources: ['hardHit', 'braam'], wet: 0.3, size: 1.1 }),
  // MASSACRE: five hits in a stumbling run (each sooner than the last) into the dramatic hit and the
  // braam, then five bells falling down the scale and back up to the octave. No riser: it never waits.
  rare('massacre', 2.3, (h) => [
    ...[0, 0.11, 0.2, 0.27, 0.32].map((at) => [hit(h, 'hardHit', { len: 0.25, tau: 0.05, lowCut: 8 }), at, 0.5]),
    [hit(h, 'dramaticHit', { len: 1.8, tau: 0.5, hold: 0.2 }), 0.36, 1], [braam(h, 1.8), 0.36, 0.5], [subHit(h, 38, 0.5, 1.8), 0.36, 0.55],
    ...bells(h, [[D.D7, 0.38, 0.5, 0.35, 0.1], [D.C7, 0.48, 0.45, 0.35, 0.1], [D.A6, 0.58, 0.45, 0.35, 0.1], [D.F6, 0.68, 0.45, 0.35, 0.1], [D.D7, 0.82, 0.65, 1.3, 0.5]]),
  ], { sources: ['dramaticHit', 'braam', 'hardHit'], wet: 0.34, size: 1.3, tail: 0.4 }),
  // SHUTDOWN: a machine powering down into a low impact, a dark chord falling a step.
  rare('shutdown', 1.8, (h) => [
    [fall(h, 640, 90, 0.5, 0.9), 0, 0.45], [hit(h, 'lowImpact', { len: 1.3, tau: 0.4, mid: 7, lowCut: 5 }), 0.42, 1], [subHit(h, 44, 0.4, 1.3), 0.42, 0.4],
    ...bells(h, [[D.F6, 0.44, 0.45, 0.7, 0.25], [D.D6, 0.6, 0.5, 1, 0.4]]),
  ], { sources: ['lowImpact'], wet: 0.3, size: 1.2 }),
  // UNKNEELED: the signature, built ON the rise (firstmin-2's sting:rise: its riser leads 0.3 s into its
  // hard hit, then two bells). Started on the rise stinger's hit (the kill and the rise share a tick: the
  // game plays it MEDAL_RISE_LAG after it), this is the layer that makes that rise a medal: the dramatic hit widens
  // it, a sub and a burst of bright air under it, and the major triad climbs to the octave in bells over the
  // rise's own two. No riser or hard hit of its own: the rise has them, so nothing flams.
  rare('unkneeled', 2.4, (h, rnd) => [
    [hit(h, 'dramaticHit', { len: 1.8, tau: 0.55, hold: 0.25 }), RISE_HIT, 0.9],
    [subHit(h, 41, 0.5, 1.6), RISE_HIT, 0.6], [air(h.sec(0.9), rnd, 6000, 0.35, 48000), RISE_HIT, 0.3],
    ...bells(h, [[D.D6, RISE_HIT + 0.04, 0.45, 0.5, 0.18], [D.Fs6, RISE_HIT + 0.12, 0.5, 0.5, 0.18], [D.A6, RISE_HIT + 0.2, 0.55, 0.5, 0.18],
      [D.D7, RISE_HIT + 0.28, 0.7, 1.5, 0.6], [D.Fs7, RISE_HIT + 0.44, 0.35, 1.2, 0.5]]),
  ], { sources: ['dramaticHit'], wet: 0.36, size: 1.4, lufs: MEDAL_LUFS.signature, tail: 0.45, tinkAt: RISE_HIT }),
  // The ladder from 5: each step its own count of hits, its own chord and rhythm, heavier as it climbs.
  // 5 UNSTOPPABLE: one hard hit and a five-bell run up the scale, fast.
  rare('streak_5', 1.6, (h) => [
    [hit(h, 'hardHit', { len: 1, tau: 0.3 }), 0, 0.85], [subHit(h, 48, 0.35, 1.1), 0, 0.6],
    ...bells(h, [[D.D6, 0.02, 0.4, 0.3, 0.1], [D.E6, 0.07, 0.4, 0.3, 0.1], [D.F6, 0.12, 0.45, 0.3, 0.1], [D.A6, 0.17, 0.5, 0.3, 0.1], [D.D7, 0.22, 0.65, 1, 0.4]]),
  ], { sources: HIT, wet: 0.28, size: 1.0 }),
  // 6 DOMINATING: the braam under a slow D minor stab, two long bells.
  rare('streak_6', 1.8, (h) => [
    [braam(h, 1.5), 0, 0.5], [hit(h, 'hardHit', { len: 1.1, tau: 0.35 }), 0, 0.8], [subHit(h, 46, 0.4, 1.4), 0, 0.45],
    ...bells(h, [[D.D6, 0.02, 0.35, 1, 0.4], [D.F6, 0.02, 0.3, 1, 0.4], [D.A6, 0.02, 0.3, 1, 0.4], [D.A6, 0.3, 0.5, 0.8, 0.3], [D.D7, 0.6, 0.6, 1, 0.4]]),
  ], { sources: ['hardHit', 'braam'], wet: 0.3, size: 1.1 }),
  // 7 RELENTLESS: a pulse of three low strikes driving into the hit, a G minor answer.
  rare('streak_7', 1.8, (h, rnd) => [
    ...[0, 0.11, 0.22].map((at) => [thunk(rnd, 150, 0.04), at, 0.8]), ...[0, 0.11, 0.22].map((at) => [subHit(h, 52, 0.08, 0.3), at, 0.45]),
    [hit(h, 'hardHit', { len: 1.2, tau: 0.35 }), 0.33, 0.9], [subHit(h, 40, 0.45, 1.3), 0.33, 0.65],
    ...bells(h, [[D.G6, 0.35, 0.45, 0.4, 0.15], [D.Bb6, 0.43, 0.5, 0.4, 0.15], [D.D7, 0.51, 0.6, 1.1, 0.45]]),
  ], { sources: HIT, wet: 0.3, size: 1.1 }),
  // 8 UNKNEELABLE: the brand word. The riser into the hit, B flat major ringing wide and high.
  rare('streak_8', 2.0, (h, rnd) => [
    [riserInto(h, 0.3), 0, 0.5], [hit(h, 'hardHit', { len: 1.3, tau: 0.4 }), 0.3, 0.9], [subHit(h, 39, 0.5, 1.5), 0.3, 0.7],
    [air(h.sec(0.6), rnd, 5000, 0.25, 48000), 0.3, 0.18],
    ...bells(h, [[D.Bb6, 0.32, 0.5, 0.9, 0.35], [D.D7, 0.4, 0.5, 0.9, 0.35], [D.F7, 0.48, 0.55, 1.2, 0.45], [D.Bb5, 0.32, 0.3, 1.2, 0.5]]),
  ], { sources: ['riser', 'hardHit'], wet: 0.32, size: 1.2 }),
  // 9 UNTOUCHABLE: weightless: a soft hit, a shimmer of air and a high cluster of bells hanging long.
  rare('streak_9', 2.0, (h, rnd) => [
    [hit(h, 'hardHit', { len: 0.8, tau: 0.25, lowCut: 4 }), 0, 0.6], [subHit(h, 44, 0.4, 1.2), 0, 0.55],
    [air(h.sec(1.4), rnd, 7000, 0.5, 48000), 0.02, 0.3],
    ...bells(h, [[D.A6, 0.03, 0.4, 1.4, 0.6], [D.E7, 0.1, 0.45, 1.4, 0.6], [D.A7, 0.17, 0.45, 1.5, 0.7], [D.E7, 0.42, 0.35, 1.2, 0.5], [D.A7, 0.5, 0.35, 1.2, 0.5]]),
  ], { sources: HIT, wet: 0.42, size: 1.5, tail: 0.5 }),
  // 10 LEGENDARY: the dramatic hit and the braam, D major at last (the Picardy third), long hall.
  rare('streak_10', 2.4, (h) => [
    [hit(h, 'dramaticHit', { len: 1.9, tau: 0.6, hold: 0.25 }), 0, 1], [braam(h, 2), 0, 0.55], [subHit(h, 37, 0.6, 1.9), 0, 0.8],
    ...bells(h, [[D.D6, 0.03, 0.45, 1.2, 0.5], [D.Fs6, 0.14, 0.5, 1.2, 0.5], [D.A6, 0.25, 0.55, 1.2, 0.5], [D.D7, 0.36, 0.7, 1.6, 0.7]]),
  ], { sources: ['dramaticHit', 'braam'], wet: 0.36, size: 1.4, tail: 0.5 }),
  // 15 GODLIKE: two hits a beat apart, the low impact under the braam, six bells in a cascade.
  rare('streak_15', 2.4, (h) => [
    [hit(h, 'dramaticHit', { len: 1.8, tau: 0.6, hold: 0.25 }), 0, 0.95], [hit(h, 'lowImpact', { len: 1.6, tau: 0.5, lowCut: 5, mid: 4 }), 0.2, 0.7], [braam(h, 2), 0, 0.45],
    [subHit(h, 38, 0.5, 2), 0.2, 0.45],
    ...bells(h, [[D.D7, 0.22, 0.45, 0.5, 0.15], [D.A6, 0.3, 0.45, 0.5, 0.15], [D.Fs6, 0.38, 0.45, 0.5, 0.15], [D.A6, 0.46, 0.5, 0.5, 0.15], [D.D7, 0.54, 0.55, 0.6, 0.2], [D.Fs7, 0.62, 0.65, 1.5, 0.6]]),
  ], { sources: ['dramaticHit', 'lowImpact', 'braam'], wet: 0.38, size: 1.5, tail: 0.5 }),
  // 20 IMMORTAL: the riser into everything at once, the chord held like a choir, bells on its crown.
  rare('streak_20', 2.4, (h, rnd) => [
    [riserInto(h, 0.4), 0, 0.5], [hit(h, 'dramaticHit', { len: 1.8, tau: 0.6, hold: 0.3 }), 0.4, 1], [hit(h, 'hardHit', { len: 1, tau: 0.3 }), 0.4, 0.6],
    [braam(h, 1.9), 0.4, 0.6], [subHit(h, 34, 0.7, 1.9), 0.4, 0.85], [air(h.sec(1), rnd, 6500, 0.45, 48000), 0.4, 0.22],
    ...bells(h, [[D.D7, 0.42, 0.45, 1.6, 0.7], [D.Fs7, 0.42, 0.4, 1.6, 0.7], [D.A7, 0.6, 0.5, 1.5, 0.7]]),
  ], { sources: ['riser', 'dramaticHit', 'hardHit', 'braam'], wet: 0.4, size: 1.6, tail: 0.5 }),
  // 25 MYTHIC (and every fifth kill past it): everything lands at once (the dramatic hit on the low
  // impact under the braam), then eight bells run up two octaves and ring on, the longest tail of all.
  rare('streak_25', 2.4, (h) => [
    [hit(h, 'dramaticHit', { len: 1.9, tau: 0.65, hold: 0.3 }), 0, 1], [hit(h, 'lowImpact', { len: 1.5, tau: 0.5, lowCut: 5, mid: 4 }), 0, 0.6], [braam(h, 2.1), 0, 0.5],
    [subHit(h, 36, 0.6, 2), 0, 0.5],
    ...bells(h, [[D.D6, 0.12, 0.4, 0.4, 0.12], [D.F6, 0.2, 0.4, 0.4, 0.12], [D.A6, 0.28, 0.45, 0.4, 0.12], [D.C7, 0.36, 0.45, 0.4, 0.12], [D.D7, 0.44, 0.5, 0.4, 0.12],
      [D.F7, 0.52, 0.5, 0.4, 0.12], [D.A7, 0.6, 0.55, 0.6, 0.2], [D.D7, 0.72, 0.6, 1.6, 0.7]]),
  ], { sources: ['dramaticHit', 'lowImpact', 'braam'], wet: 0.42, size: 1.7, tail: 0.5 }),
];

// ------------------------------------------------------------------ voices --
/** Gentle compression: a fast peak follower pulling everything over `thr` down by `ratio`. */
function compress(y, thr = 0.25, ratio = 3, att = 0.002, rel = 0.08) {
  const ka = Math.exp(-1 / (att * 48000));
  const kr = Math.exp(-1 / (rel * 48000));
  let env = 0;
  for (let i = 0; i < y.length; i++) {
    const a = Math.abs(y[i]);
    env = a > env ? ka * env + (1 - ka) * a : kr * env + (1 - kr) * a;
    if (env > thr) y[i] *= Math.pow(thr / env, 1 - 1 / ratio);
  }
  return y;
}
function saturate(y, drive) {
  const k = Math.tanh(drive);
  for (let i = 0; i < y.length; i++) y[i] = Math.tanh(y[i] * drive) / k;
  return y;
}
/** One synthesised line (tools/sfx/voices.mjs wrote it into the sources folder), trimmed. */
function line(h, rel) {
  const x = h.monoFile(rel);
  return h.trimQuiet(h.norm(x), -45);
}

/** The announcer: clean and powerful: body and presence, compressed, a little plate. */
function announcer(id, voice) {
  return {
    id: `voice:${id}`, file: `voice-${id.replace(/_/g, '-')}`, variants: 1, channels: 1, rate: RATE.voice, tier: 'announcer', lufs: MEDAL_LUFS.announcer,
    ceiling: 0.84, sources: [voice],
    build(v, h) {
      let y = line(h, `tts/announcer/${id}.wav`);
      biquad(y, 'hp', 85, 0.7);
      biquad(y, 'peak', 180, 0.9, 2.5);
      biquad(y, 'peak', 3200, 1, 3.5);
      biquad(y, 'hishelf', 9000, 0.7, -2);
      y = saturate(compress(h.norm(y), 0.3, 4), 1.4);
      y = h.pad(h.fadeIn(y, 0.004), 0.5);
      return finish(h, [roomMono(y, 0.14, 0.8, 41)], 0.12, -50);
    },
  };
}

/** A bark: the player on the radio: band-limited, driven, with the squelch keying in and out. */
function bark(id, who, voice) {
  return {
    id: `bark:${id}:${who}`, file: `bark-${id}-${who}`, variants: 1, channels: 1, rate: RATE.voice, tier: 'bark', lufs: MEDAL_LUFS.bark,
    ceiling: 0.84, sources: [voice],
    build(v, h) {
      const rnd = makeRng(seedOf(`bark:${id}:${who}`));
      let y = line(h, `tts/barks-${who}/${id}.wav`);
      for (const f of [340, 340]) biquad(y, 'hp', f, 0.7);
      for (const f of [3100, 3100]) biquad(y, 'lp', f, 0.7);
      biquad(y, 'peak', 1700, 1.2, 5);
      y = saturate(compress(h.norm(y), 0.25, 5), 3.2);
      // the squelch: a key-up click and hiss before the words, a short burst of noise after them
      const hiss = (len, tau) => {
        const n = white(h.sec(len), rnd);
        biquad(n, 'bp', 2200, 0.8);
        return h.envelope(n, { pre: 0.002, hold: len * 0.3, tau });
      };
      const bed = white(y.length, rnd);
      biquad(bed, 'bp', 1800, 0.7);
      let out = new Float32Array(h.sec(0.06) + y.length + h.sec(0.14));
      out = h.mix(out, hiss(0.05, 0.015), 0.25, 0);
      out = h.mix(out, click(rnd, 2600, 0.003), 0.35, 0.002);
      out = h.mix(out, y, 1, 0.06);
      out = h.mix(out, bed, 0.025, 0.06);
      out = h.mix(out, hiss(0.11, 0.04), 0.3, 0.06 + y.length / 48000);
      return [h.endOnZero(out)];
    },
  };
}

/** Announcer lines: the rare medals named for it, FIRST BLOOD and the streak words from 5 up (medalVoiced). */
export const ANNOUNCER_LINES = Object.freeze({
  unkneeled: 'Unkneeled!', shutdown: 'Shutdown!', triple_kill: 'Triple kill!', quad_kill: 'Quad kill!', massacre: 'Massacre!', first_blood: 'First blood!',
  streak_5: 'Unstoppable!', streak_6: 'Dominating!', streak_7: 'Relentless!', streak_8: 'Unkneelable!', streak_9: 'Untouchable!', streak_10: 'Legendary!',
  streak_15: 'Godlike!', streak_20: 'Immortal!', streak_25: 'Mythic!',
});
/** The players' barks (CONTRACT 9.11): one line each, in two voices (`a`, `b`). */
export const BARK_LINES = Object.freeze({ reload: 'Reloading!', frag: 'Frag out!', down: "I'm down!", rise: 'Back up!', kill: 'Got one!' });
export const VOICES = Object.freeze({ announcer: 'piperKristin', a: 'piperJohn', b: 'piperLJSpeech' });

export const MEDAL_RECIPES = [
  ...COMMON,
  ...SKILL,
  ...RARE,
  ...Object.keys(ANNOUNCER_LINES).map((id) => announcer(id, VOICES.announcer)),
  ...['a', 'b'].flatMap((who) => Object.keys(BARK_LINES).map((id) => bark(id, who, VOICES[who]))),
];
