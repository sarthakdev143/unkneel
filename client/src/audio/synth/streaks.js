// The life-streak ladder's five steps (rec-board-streaks, 2026-12-07): the sound the game
// plays when a player is on a run of kills. Each step is one of the owner's own recordings, one
// take per step, cut and mastered on the board.
//
// The catalogue renders a hush for each of them (hush.js), because the game plays their files: a
// sound is its recording or silence (CONTRACT 9.11), never a synthesised stand-in. The hush is the
// air before the sound - a quarter of a second of filtered noise that marks the moment and says
// nothing. It is never a tone, and it never pretends to be the sound.
//
// The ladder's ids are the steps of the kill event's `streak`: streak:2, streak:3, streak:4,
// streak:5 and streak:7.

import { hush } from './hush.js';

/** The five steps of the ladder, each with the seed of its hush (fixed, so every render is the same). */
const STREAKS = Object.freeze([
  ['streak:2', 0x6de1d1],
  ['streak:3', 0x6de1d2],
  ['streak:4', 0x6de1d3],
  ['streak:5', 0x6de1d4],
  ['streak:7', 0x6de1d5],
]);

/**
 * @returns {Array<{id: string, cat: string, variants: number, heavy: boolean, render: (variant: number) => import('./dsp.js').Rendered}>}
 */
export function streakSounds() {
  return STREAKS.map(([id, seed]) => ({
    id,
    // a step of the ladder is information, not music: it belongs to the interface's volume
    cat: 'alert',
    // three takes each, so the bank can vary a step and a run never repeats itself
    variants: 3,
    heavy: false,
    render: () => hush(seed),
  }));
}
