// The board's interface sounds (rec-board-ui, 2026-12-07): the three sounds the reward screen
// makes, cut by the owner from free recordings and mastered on the board. Nothing here is
// synthesised: each file is a take (the table marks each id `synth: false`), loudness-matched to
// the board's own mastering and nothing else.
//
//   ui:xp        dry ticks sliced from a minimal-UI pack: the XP counter's tick (three slices)
//   ui:unlock    a steel padlock shackle snapping open (three takes: the board's A, its sibling, a small padlock)
//   ui:complete  a tubular bell, C5: a clear "done" (take A)
//
// The board's own judgement of each take is kept: the XP tick is tiny and dry because it repeats
// many times a second, the unlock is a real shackle opening, and the completion is a bell that
// rings. The levels are the board's mastering, not the level of the synthesised chimes these
// replace (the XP tick used to sit 7 dB lower, the unlock 6 dB higher).
//
// The variants wave (2026-12-19): the XP tick's three slices are the driest ticks measured in
// DesignDean's minimal UI pack (freesound 538236: most of the pack rings past 150 ms; the three
// cut here reach -40 dB at 135/40/70 ms at full-pack peaks), replacing the single wood click on
// the sourcing verdict; benzix2's UI click (467951, measured 1096 Hz centroid, -40 dB at 75 ms,
// one take) was the alternative and lost on having one strike to slice. The unlock gains its
// ani_music sibling (632488: 12275 Hz, -40 dB at 30 ms, against the board take's 11415 Hz/35 ms)
// and Rudmer_Rotteveel's small padlock (536414: 11394 Hz, flatness 0.50, -40 dB at 55 ms).
//
// Every take is CC0 1.0 (each freesound page says "Creative Commons 0", quoted on its source).
// None asks for a credit, and all are credited anyway.

/** The licence line every freesound page here shows under "Creative Commons 0" (read on the page). */
const FS_QUOTE = 'You can copy, modify, distribute and perform the sound, even for commercial purposes, all without the need of asking permission to the author.';

/** A take from freesound (CC0 1.0), its page's licence wording quoted. */
const free = (file, title, author, url, note) => ({
  file,
  url,
  title,
  author,
  licence: `CC0 1.0 (freesound page: "Creative Commons 0"): "${FS_QUOTE}"`,
  quote: FS_QUOTE,
  note,
});

/**
 * Every recording the board's interface sounds use: the board's mastered take (`file`, in the
 * sources directory), the page it came from, its author, its licence and what it is for.
 */
export const UI_BOARD_SOURCES = {
  // ---- the XP counter's tick: three dry slices of one minimal-UI pack (freesound 538236, CC0
  // read on its page: the pack is 32 s of pops/clicks/ticks; the slices are below) ----
  uiXpPack: free('fs-538236/preview-hq.ogg', 'Minimal UI pack – pops clicks ticks.wav', 'DesignDean', 'https://freesound.org/people/DesignDean/sounds/538236/', "ui:xp: dry ticks sliced from the pack (onsets near 17.56 s, 18.74 s and 19.84 s): the XP counter's tick"),
  // ---- an unlock: a real shackle opening, three takes ----
  uiUnlockA: free('ui-unlock-A.mp3', 'Opening a steel padlock shackle (Take C)', 'ani_music', 'https://freesound.org/people/ani_music/sounds/632489/', 'ui:unlock: a steel padlock shackle snapping open'),
  uiUnlockB: free('fs-632488/preview-hq.ogg', 'Opening a steel padlock shackle with key turning', 'ani_music', 'https://freesound.org/people/ani_music/sounds/632488/', 'ui:unlock variant 2: a steel padlock shackle opening with key turning, the sibling of 632489'),
  uiUnlockC: free('fs-536414/preview-hq.ogg', 'Small Padlock Opening', 'Rudmer_Rotteveel', 'https://freesound.org/people/Rudmer_Rotteveel/sounds/536414/', 'ui:unlock variant 3: a small padlock opening'),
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
 * One interface sound: the board's takes as they were mastered, trimmed where they are 60 dB under
 * their own peak and faded the way every recorded file is (build.mjs endOnZero). Variant `v` plays
 * take `v` (or, with `slices`, slice `v` of the one take: `[from, to]` seconds searched for its
 * onset, then 0.3 s from 1 ms before it).
 */
function boardUi(id, file, takes, { slices = null, variants = takes.length } = {}) {
  return {
    id,
    file,
    variants,
    channels: 1,
    rate: UI_BOARD_RATE,
    sources: takes,
    // a recorded-only id: the table marks it `synth: false`, the game plays its recording or nothing
    recordedOnly: true,
    lufs: UI_BOARD_LUFS[id],
    build(v, h) {
      const x = h.mono(slices ? takes[0] : takes[v]);
      if (!slices) return [h.endOnZero(h.trimQuiet(x, -60))];
      const on = h.onset(x, slices[v][0], slices[v][1], 0.25);
      return [h.endOnZero(h.trimQuiet(h.take(x, on, 1, 0.3), -60))];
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
  // The XP tick's slices (DesignDean 538236): search windows around the measured onsets
  // (17.556 s / 18.735 s / 19.838 s, first sample over a quarter of the window's peak).
  boardUi('ui:xp', 'ui-xp', ['uiXpPack'], { slices: [[17.5, 17.62], [18.68, 18.79], [19.78, 19.89]], variants: 3 }),
  boardUi('ui:unlock', 'ui-unlock', ['uiUnlockA', 'uiUnlockB', 'uiUnlockC']),
];
