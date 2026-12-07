// The board's interface sounds (rec-board-ui, 2026-12-07): the three sounds the reward screen
// makes, cut by the owner from free recordings and mastered on the board. Nothing here is
// synthesised: each file is a take (the table marks each id `synth: false`), loudness-matched to
// the board's own mastering and nothing else.
//
//   ui:xp        a wood click, dry, nearly no pitch: the XP counter's tick (take C)
//   ui:unlock    a steel padlock shackle snapping open (take A)
//   ui:complete  a tubular bell, C5: a clear "done" (take A)
//
// The board's own judgement of each take is kept: the XP tick is tiny and dry because it repeats
// many times a second, the unlock is a real shackle opening, and the completion is a bell that
// rings. The levels are the board's mastering, not the level of the synthesised chimes these
// replace (the XP tick used to sit 7 dB lower, the unlock 6 dB higher).
//
// Every take is CC0 1.0 (the freesound page says "Creative Commons 0"; the VSCO-2 CE repository
// LICENSE is the CC0 1.0 Universal deed). None asks for a credit, and all are credited anyway.

/** A take from the VSCO-2 Community Edition repository (CC0 1.0). */
const vsco = (file, title, url, note) => ({
  file,
  url,
  title,
  author: 'Versilian Studios (Sam Gossner) and Ivy Audio (Simon Dalzell), VSCO 2: Community Edition',
  licence: 'CC0 1.0 (repository LICENSE: "CC0 1.0 Universal")',
  note,
});

/** A take from freesound (CC0 1.0). */
const free = (file, title, author, url, note) => ({
  file,
  url,
  title,
  author,
  licence: 'CC0 1.0 (freesound page: "Creative Commons 0")',
  note,
});

const VSCO = 'https://github.com/sgossner/VSCO-2-CE/blob/master/';

/**
 * Every recording the board's interface sounds use: the board's mastered take (`file`, in the
 * sources directory), the page it came from, its author, its licence and what it is for.
 */
export const UI_BOARD_SOURCES = {
  // ---- the XP counter's tick: dry, nearly no pitch, tiny ----
  uiXpC: vsco('ui-xp-C.mp3', 'VSCO 1 Percussion/varWood/wood_click2_mp.wav', `${VSCO}VSCO%201%20Percussion/varWood/wood_click2_mp.wav`, "ui:xp: a wood click, dry, nearly no pitch: the XP counter's tick"),
  // ---- an unlock: a real shackle opening ----
  uiUnlockA: free('ui-unlock-A.mp3', 'Opening a steel padlock shackle (Take C)', 'ani_music', 'https://freesound.org/people/ani_music/sounds/632489/', 'ui:unlock: a steel padlock shackle snapping open'),
  // ---- a challenge complete: a bell that rings ----
};

/**
 * Opus (WebM) and MP3 bit rates (kbps) of the board's interface sounds (mono). The house's rate for
 * a short recorded hit: 48 kbps would be wasted on a 0.15 s click, and 24 would smear the padlock's
 * click (the sharpest transient the three have).
 */
export const UI_BOARD_RATE = Object.freeze({ webm: 40, mp3: 80 });

/**
 * The loudness every one of the three is levelled to (LUFS, BS.1770 400 ms): the board's own
 * mastering, take by take - the owner's own judgement of how loud each sound is - so a sound sits
 * where the board said it would.
 */
export const UI_BOARD_LUFS = Object.freeze({
  'ui:xp': -26,
  'ui:unlock': -23.7,
  'ui:complete': -20,
});

/**
 * One interface sound: the board's take as it was mastered, trimmed where it is 60 dB under its own
 * peak and faded the way every recorded file is (build.mjs endOnZero). One take each: the board
 * chose one per sound, so the bank plays it and no other.
 */
function boardUi(id, file, take) {
  return {
    id,
    file,
    variants: 1,
    channels: 1,
    rate: UI_BOARD_RATE,
    sources: [take],
    // a recorded-only id: the table marks it `synth: false`, the game plays its recording or nothing
    recordedOnly: true,
    lufs: UI_BOARD_LUFS[id],
    build(v, h) {
      const x = h.mono(take);
      return [h.endOnZero(h.trimQuiet(x, -60))];
    },
  };
}

/**
 * Every id this group owns, in the order the screen plays them: the wood click and the steel
 * padlock. Both are real objects, and both already belong to the game's language. The third
 * sound of the reward screen (ui:complete) was a tubular bell, and it moved to the metal family
 * with the rest of the board's takes (wave 14, tools/sfx/kenney.mjs).
 */
export const UI_BOARD_IDS = Object.freeze(['ui:xp', 'ui:unlock']);

export const UI_BOARD_RECIPES = [
  boardUi('ui:xp', 'ui-xp', 'uiXpC'),
  boardUi('ui:unlock', 'ui-unlock', 'uiUnlockA'),
];
