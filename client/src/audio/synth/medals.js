// The board's medal sounds (rec-medal, 2026-12-07): the catalogue's entries for the six medals
// that have a sound of their own. The game never renders a recipe (the client holds none: a sound
// is its recording or silence, CONTRACT 9.11), and these six are recorded only: the table marks
// them `synth: false` (tools/sfx/medals.mjs), so without their files they are silent, never a
// tone.
//
// The render below is what the tools and the tests hear when no file is in: a quiet hush (hush.js),
// the air before a medal lands, so a missing file is heard as a mark in the silence and not as a sound
// the game never played. Each medal has its own, and none of them is a tone.

import { hush } from './hush.js';

/** The six medals, each with the seed of its hush (fixed, so every render is the same). */
const MEDALS = Object.freeze([
  ['medal:headshot', 0x6de1a1],
  ['medal:longshot', 0x6de1a2],
  ['medal:revenge', 0x6de1a3],
  ['medal:first_blood', 0x6de1a4],
  ['medal:unkneeled', 0x6de1a5],
  ['medal:shutdown', 0x6de1a6],
]);

/**
 * @returns {Array<{id: string, cat: string, variants: number, heavy: boolean, render: (variant: number) => import('./dsp.js').Rendered}>}
 */
export function medalSounds() {
  return MEDALS.map(([id, seed]) => ({
    id,
    // a medal, like the countdown and the announcer: the interface's volume, not music's
    cat: 'alert',
    // three takes each, as the board cut them
    variants: 3,
    heavy: false,
    render: () => hush(seed),
  }));
}
