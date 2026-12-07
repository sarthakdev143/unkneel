// The hush: what a sound that has no recording left sounds like to the tools and the tests.
//
// The game holds no recipe at all (bank.js): a sound is its recording or silence. The tools and the
// tests do render the catalogue, and a rendered recipe for a recorded-only id would be a
// synthesised substitute for a sound the player never hears. So a recorded-only id renders this
// instead: a quarter of a second of filtered noise, the air before the sound, which marks the
// moment and says nothing. It is never a tone, and it never pretends to be the sound.

import { SR, makeRng, white, biquad, decay2, fadeOut, normalize, rendered } from './dsp.js';

/**
 * A hush: the air before a medal lands (or before an interface sound), filtered noise that rises
 * and falls. A quarter of a second, a peak of -24 dBFS: it marks the moment and says nothing.
 * @param {number} seed the id's own seed, so every hush is the same every time it is rendered
 * @param {number} [peak] its own peak (the default is the house's: a mark in the silence)
 */
export function hush(seed, peak = 0.06) {
  const rnd = makeRng(seed);
  const x = white(Math.ceil(0.26 * SR), rnd);
  biquad(x, 'bp', 1200, 0.7);
  biquad(x, 'bp', 2400, 0.6);
  decay2(x, 0.03, 0.09, 0.45, 0.012);
  fadeOut(x, 0.05);
  const [y] = normalize([x], peak);
  return rendered([y]);
}
