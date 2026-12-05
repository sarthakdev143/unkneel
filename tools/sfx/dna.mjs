// The game's sonic DNA (tools/sfx): the pieces every recorded sting is built from, so the
// family reads as one voice wherever it is made (the stings of the match flow, the medals, the
// progression's chimes).
//
// A piece is always a recording: the glockenspiel take (fs-348924, bells in D) played at a rate,
// the struck anvil (fs-270589 / fs-270588, the family's brass), the cinematic hits and the struck
// pot. Nothing here generates a tone: a note is a recording played at another rate, a room is a
// filter on the recording, an envelope is a fade. The one thing the house allows under a recorded
// hit is a pad (a chord's body), and only where the house already uses one (the match's own stings).

import { biquad, reverb } from '../../client/src/audio/synth/dsp.js';

/** The glockenspiel take (sources.mjs glock) sounds F7: the MIDI number every bell rate is from. */
export const BELL_MIDI = 101;

/**
 * The glockenspiel note (about 2795 Hz) at a rate, cut to a length in seconds.
 * @param {any} h the build's helpers
 * @param {number} rate 1 is F7; a semitone is 2^(1/12)
 * @param {number} len seconds
 * @param {number} tau the fall's time constant
 */
export function bell(h, rate, len, tau) {
  const x = h.mono('glock');
  const on = h.onset(x, 0, 0.2);
  const y = h.resample(x.slice(Math.max(0, on - h.ms(1)), on + h.sec(len / rate + 0.05)), rate);
  return h.envelope(y.slice(0, h.sec(len)), { pre: 0.001, hold: 0.02, tau });
}

/** The rate the glockenspiel sounds a MIDI note at. @param {number} m the MIDI number */
export const bellMidi = (m) => Math.pow(2, (m - BELL_MIDI) / 12);

/**
 * Stereo from mono with a little baked room: dry centre, decorrelated reverb either side.
 * @param {any} h @param {Float32Array} x @param {number} wet @param {number} size @param {number} seed
 */
export function room(h, x, wet, size, seed) {
  const l = Float32Array.from(x);
  const r = Float32Array.from(x);
  h.mixInPlace(l, reverb(x, { size, decay: 0.8, damp: 0.45, seed }), wet);
  h.mixInPlace(r, reverb(x, { size: size * 1.07, decay: 0.8, damp: 0.45, seed: seed + 9 }), wet);
  return [l, r];
}

/**
 * The family's struck brass: an anvil's first 70 ms, its body cut away (all the DNA, none of the
 * thud). The headshot ring and every medal open on it.
 * @param {any} h @param {string} key anvil1 or anvil2 @param {{hp?: number, len?: number}} [opts]
 */
export function tink(h, key = 'anvil1', { hp = 1600, len = 0.07 } = {}) {
  const x = h.mono(key);
  const on = h.onset(x, 0, 0.3);
  const y = h.envelope(h.take(x, on, 0.5, len), { pre: 0.0005, hold: 0.004, tau: len / 4 });
  biquad(y, 'hp', hp, 0.7);
  biquad(y, 'hp', hp, 0.7);
  biquad(y, 'peak', 4200, 1, 4);
  return h.norm(y);
}
