// The music the game ships: where each track comes from, what licence it carries, and which
// moment of the game it fills.
//
// The pack is CC0 (public domain): the licence is read on the page when the files are fetched
// (tools/music/fetch.mjs) and copied here, so the build never carries a file whose licence was
// never checked.

/** The pack the tracks come from. */
export const PACK = Object.freeze({
  id: 'dark-sci-fi-audio-pack',
  title: 'Dark Sci-Fi Audio Pack',
  author: 'SRG774',
  page: 'https://opengameart.org/content/dark-sci-fi-audio-pack',
  file: 'https://opengameart.org/sites/default/files/ogg.zip',
  licence: 'CC0 1.0 Universal (Public Domain Dedication)',
  licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  licenceText:
    'This asset pack is released under the Creative Commons CC0 Public Domain Dedication. You can copy, modify, distribute, and perform the work, even for commercial purposes, all without asking permission or providing attribution. Though not required, mentioning SRG774 or linking back to this pack is always highly appreciated.',
});

/** The pack's own tracks, by its file names. */
export const TRACKS = Object.freeze({
  title: Object.freeze({ file: 'title.ogg', title: 'Title', note: 'Main screen menu loop.' }),
  sector: Object.freeze({ file: 'sector.ogg', title: 'Sector', note: 'Mysterious, ambient alien theme.' }),
  airy: Object.freeze({ file: 'airy.ogg', title: 'Airy', note: 'Open, weightless, eerie floating ambiance.' }),
  pulse: Object.freeze({ file: 'pulse.ogg', title: 'Pulse', note: 'Rhythmic, extraterrestrial pulse heartbeat.' }),
  urgent: Object.freeze({ file: 'urgent.ogg', title: 'Urgent', note: 'Driving, urgent pulse for high stakes.' }),
  transmission: Object.freeze({ file: 'transmission.ogg', title: 'Transmission', note: 'Cinematic, ominous ending theme.' }),
  victory: Object.freeze({ file: 'victory.ogg', title: 'Victory', note: 'Satisfying win or level cleared sound.' }),
  hover: Object.freeze({ file: 'hover.ogg', title: 'Hover', note: 'Sleek UI selection sound.' }),
});

/**
 * The slots the game fills, in the order of MUSIC_SLOTS. Every slot here loops: the menu while the
 * player is in it, the in-match beds under a match, the end screens while they last.
 *
 *   seconds  how long the loop is (the source is cut to it, and loops seamlessly)
 *   quality  the Ogg Vorbis quality (-q): 1 is about 80 kbit/s, 2 about 112
 *   lufs     the loudness of the master (BS.1770 integrated): the game plays the slots at their
 *            own level (MUSIC_FILE_GAIN), so one loudness for all of them keeps the mix as designed
 */
export const SLOTS = Object.freeze({
  menu: Object.freeze({ track: 'title', seconds: 120, quality: 1, lufs: -14 }),
  calm: Object.freeze({ track: 'airy', seconds: 56, quality: 1, lufs: -14 }),
  lift: Object.freeze({ track: 'pulse', seconds: 64, quality: 1, lufs: -14 }),
  final: Object.freeze({ track: 'urgent', seconds: 50, quality: 1, lufs: -14 }),
  victory: Object.freeze({ track: 'victory', seconds: 6, quality: 2, lufs: -14 }),
  defeat: Object.freeze({ track: 'transmission', seconds: 40, quality: 1, lufs: -14 }),
});
