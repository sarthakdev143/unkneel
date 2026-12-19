// The board's interface sounds (rec-board-ui, 2026-12-07): the three sounds the reward screen
// makes, cut by the owner from free recordings and mastered on the board. Nothing here is
// synthesised: each file is a take (the table marks each id `synth: false`), loudness-matched to
// the board's own mastering and nothing else.
//
//   ui:xp        broadband dry ticks sliced from a wooden-button recording: the XP counter's tick (three slices)
//   ui:unlock    a steel padlock shackle snapping open (three takes: the board's A, its sibling, a small padlock)
//   ui:complete  a tubular bell, C5: a clear "done" (take A)
//
// The board's own judgement of each take is kept: the XP tick is tiny and dry because it repeats
// many times a second, the unlock is a real shackle opening, and the completion is a bell that
// rings. The levels are the board's mastering, not the level of the synthesised chimes these
// replace (the XP tick used to sit 7 dB lower, the unlock 6 dB higher).
//
// The variants wave (2026-12-19), as fixed on review: the XP tick's three slices are strikes of
// Troube's wooden button (freesound 686544), chosen because they are BROADBAND and dry - the
// seat's defining property above. Measured (repo analysis.describe, 0.3 s cuts): the strikes cut
// here sit at 3414/4182/3270 Hz centroid, high-band share 0.78/0.88/0.76, flatness 0.17/0.01/0.10,
// -40 dB at 70/35/75 ms (v1 is the first strike resampled x1.06, not the 0.32 s strike: that one is
// 6 dB quieter and crest-limited, so it is not cut). The first pick, DesignDean's minimal UI pack (538236), was rejected on
// re-scan: of its 27 strong events none is a broadband dry tick (only two pass 2500 Hz centroid,
// at -40 dB in 215 ms and 135 ms with high-band shares 0.63/0.08; the slices first cut measured
// 732/1196/608 Hz, flatness 0.00, high band at most 0.02 - pure sine pops, however short), and
// benzix2's UI click (467951: 1096 Hz, flatness 0.00, mid band 0.95) is tonal the same way. The
// unlock gains its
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
  // ---- the XP counter's tick: three broadband dry strikes of one wooden-button recording
  // (freesound 686544, CC0 read on its page; strikes near 0.04 s, 0.32 s and 1.33 s) ----
  uiXpTroube: free('fs-686544/preview-hq.ogg', 'wooden button', 'Troube', 'https://freesound.org/people/Troube/sounds/686544/', "ui:xp: broadband dry ticks sliced from the wooden button (onsets near 0.04 s, 0.32 s and 1.33 s): the XP counter's tick"),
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
 * onset, then 0.2 s from 1 ms before it - the wooden button's strikes stand 0.28 s apart, and a
 * longer cut would swallow the next strike).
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
      const cut = h.take(x, on, 1, 0.2);
      return [h.endOnZero(h.trimQuiet(slices[v][2] ? h.resample(cut, slices[v][2]) : cut, -60))];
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
  // The XP tick's slices (Troube 686544): search windows around the measured strikes
  // (0.044 s / 0.324 s / 1.327 s, first sample over a quarter of the window's peak). The middle
  // strike is 6 dB quieter and crest-limited 2.3 LU under target at its own level, so v1 is the
  // first strike resampled x1.06 instead (same crest as v0, which levels cleanly).
  boardUi('ui:xp', 'ui-xp', ['uiXpTroube'], { slices: [[0.0, 0.09], [0.0, 0.09, 1.06], [1.28, 1.38]], variants: 3 }),
  boardUi('ui:unlock', 'ui-unlock', ['uiUnlockA', 'uiUnlockB', 'uiUnlockC']),
];
