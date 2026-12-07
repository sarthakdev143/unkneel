// The announcer's voice lines (rec-voice, 2026-12-07): the catalogue's entries for the ten ids
// the game speaks. The game never renders a recipe (the client holds none: a sound is its
// recording or silence, CONTRACT 9.11), and these ten are recorded only: the table marks them
// `synth: false` (tools/sfx/voice.mjs), so without their files they are silent, never a tone.
//
// The render below is what the tools and the tests hear when no file is in: a quiet hush, the
// breath before a line, so a missing file is heard as a mark in the silence and not as a word
// the announcer never said. Each line has its own, and none of them is a tone.

import { SR, makeRng, white, biquad, decay2, fadeOut, normalize, rendered } from './dsp.js';

/** The announcer's ten lines, each with the seed of its hush (fixed, so every render is the same). */
const LINES = Object.freeze([
  ['voice:streak5', 0x5ce7a1],
  ['voice:streak6', 0x5ce7a2],
  ['voice:streak7', 0x5ce7a3],
  ['voice:streak10', 0x5ce7a4],
  ['voice:streak15', 0x5ce7a5],
  ['voice:streak20', 0x5ce7a6],
  ['voice:one_minute', 0x5ce7a7],
  ['voice:near_victory', 0x5ce7a8],
  ['voice:tied', 0x5ce7a9],
  ['voice:lead_lost', 0x5ce7aa],
]);

/**
 * A hush: the breath before a line, filtered noise that rises and falls. A quarter of a second,
 * a peak of -24 dBFS: it marks the moment and says nothing.
 */
function hush(seed) {
  const rnd = makeRng(seed);
  const x = white(Math.ceil(0.26 * SR), rnd);
  biquad(x, 'bp', 1200, 0.7);
  biquad(x, 'bp', 2400, 0.6);
  decay2(x, 0.03, 0.09, 0.45, 0.012);
  fadeOut(x, 0.05);
  const [y] = normalize([x], 0.06);
  return rendered([y]);
}

/**
 * @returns {Array<{id: string, cat: string, variants: number, heavy: boolean, render: (variant: number) => import('./dsp.js').Rendered}>}
 */
export function voiceSounds() {
  return LINES.map(([id, seed]) => ({
    id,
    // an announcement, like the countdown and the medals: the interface's volume, not music's
    cat: 'alert',
    variants: 1,
    heavy: false,
    render: () => hush(seed),
  }));
}