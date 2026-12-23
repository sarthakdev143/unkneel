// The music the game ships: where each track comes from, what licence it carries, and which
// moment of the game it fills.
//
// Two sources, and both of them are real recordings (the house rule: recorded or silent):
//
//   - the Dark Sci-Fi Audio Pack by SRG774 (CC0): the two end-of-match stings.
//   - Kevin MacLeod on incompetech.com (CC BY 4.0): the menu bed and the three beds under a
//     match. That licence asks for a credit, so every one of those tracks carries its credit
//     line here, and the credit is written into the licence file and the licence page.
//
// A source licence is read off its own page before anything is downloaded (tools/music/fetch.mjs):
// CC0, or CC BY 4.0 with the credit the licence names. Nothing else is fetched, so a file whose
// licence was never checked cannot reach the game.

/** The sources the tracks come from, by id. */
export const SOURCES = Object.freeze({
  pack: Object.freeze({
    id: 'dark-sci-fi-audio-pack',
    title: 'Dark Sci-Fi Audio Pack',
    author: 'SRG774',
    page: 'https://opengameart.org/content/dark-sci-fi-audio-pack',
    file: 'https://opengameart.org/sites/default/files/ogg.zip',
    licence: 'CC0 1.0 Universal (Public Domain Dedication)',
    licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    licenceText:
      "This asset pack is released under the Creative Commons CC0 Public Domain Dedication. You can copy, modify, distribute, and perform the work, even for commercial purposes, all without asking permission or providing attribution. Though not required, mentioning SRG774 or linking back to this pack is always highly appreciated.",
    /** What the page has to carry for the fetch to go on (the licence, read on the page). */
    accept: Object.freeze({ link: 'creativecommons.org/publicdomain/zero/1.0', text: 'CC0 Public Domain Dedication' }),
    /** The licence text is the source own words, so it is quoted in the licence file. */
    quote: true,
  }),
  macleod: Object.freeze({
    id: 'kevin-macleod-incompetech',
    title: 'Kevin MacLeod (incompetech.com)',
    author: 'Kevin MacLeod',
    page: 'https://incompetech.com/music/royalty-free/music.html',
    /** Where a track's recording is fetched from (the file name is appended). */
    download: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/',
    licence: 'Creative Commons: By Attribution 4.0',
    licenceUrl: 'http://creativecommons.org/licenses/by/4.0/',
    licenceText:
      "Every track by Kevin MacLeod on incompetech.com is licensed under the Creative Commons Attribution 4.0 licence. The licence asks for a credit: the attribution code, with the track own name, is the credit, and it is printed in the licence file and in the game own licence page.",
    /** What a track page has to carry for the fetch to go on. */
    accept: Object.freeze({ link: 'creativecommons.org/licenses/by/4.0', text: 'Licensed under Creative Commons: By Attribution 4.0 License' }),
    /** The terms this licence does not allow: a fetch stops on any of them. */
    refuse: Object.freeze(['Non-Commercial', 'NonCommercial', 'NoDerivatives', 'ShareAlike']),
  }),
});

/** The pack own tracks, by its file names. */
export const PACK_TRACKS = Object.freeze({
  title: Object.freeze({ file: 'title.ogg', title: 'Title', note: 'Main screen menu loop.' }),
  sector: Object.freeze({ file: 'sector.ogg', title: 'Sector', note: 'Mysterious, ambient alien theme.' }),
  airy: Object.freeze({ file: 'airy.ogg', title: 'Airy', note: 'Open, weightless, eerie floating ambiance.' }),
  pulse: Object.freeze({ file: 'pulse.ogg', title: 'Pulse', note: 'Rhythmic, extraterrestrial pulse heartbeat.' }),
  urgent: Object.freeze({ file: 'urgent.ogg', title: 'Urgent', note: 'Driving, urgent pulse for high stakes.' }),
  transmission: Object.freeze({ file: 'transmission.ogg', title: 'Transmission', note: 'Cinematic, ominous ending theme.' }),
  victory: Object.freeze({ file: 'victory.ogg', title: 'Victory', note: 'Satisfying win or level cleared sound.' }),
  hover: Object.freeze({ file: 'hover.ogg', title: 'Hover', note: 'Sleek UI selection sound.' }),
});

/** The credit line the CC BY licence asks for, with the track own name in it. */
const MACLEOD_CREDIT = (title) =>
  '"' + title + '" Kevin MacLeod (incompetech.com) Licensed under Creative Commons: By Attribution 4.0 License http://creativecommons.org/licenses/by/4.0/';

/**
 * Kevin MacLeod tracks, by the slot they fill. The BPM is the track own: the file carries it in
 * its tempo tag and the track page names it (the fetch checks the two against each other), so
 * the engine can switch from one bed to the next on a bar line.
 *
 *   bpm   the tempo the track own metadata and page give
 */
export const MACLEOD_TRACKS = Object.freeze({
  'dark-fog': Object.freeze({
    file: 'Dark Fog.mp3',
    title: 'Dark Fog',
    source: 'macleod',
    bpm: 71,
    page: 'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1300031',
    credit: MACLEOD_CREDIT('Dark Fog'),
    note: 'A dark, somber synth-and-percussion groove.',
  }),
  'stay-the-course': Object.freeze({
    file: 'Stay the Course.mp3',
    title: 'Stay the Course',
    source: 'macleod',
    bpm: 60,
    page: 'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1900018',
    credit: MACLEOD_CREDIT('Stay the Course'),
    note: 'A low rumble marking the seconds, under an ominous synth.',
  }),
  satiate: Object.freeze({
    file: 'Satiate.mp3',
    title: 'Satiate',
    source: 'macleod',
    bpm: 90,
    page: 'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1200055',
    credit: MACLEOD_CREDIT('Satiate'),
    note: 'Restless low strings with the percussion on top.',
  }),
  'long-time-coming': Object.freeze({
    file: 'Long Time Coming.mp3',
    title: 'Long Time Coming',
    source: 'macleod',
    bpm: 120,
    page: 'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100173',
    credit: MACLEOD_CREDIT('Long Time Coming'),
    note: 'A crescendo that breaks into heavy percussion.',
  }),
});

/** Every track the game builds, by the name the slots use. */
export const TRACKS = Object.freeze({
  ...PACK_TRACKS,
  ...MACLEOD_TRACKS,
});

/**
 * The slots the game fills, in the order of MUSIC_SLOTS. Every slot here loops — the menu while the
 * player is in it, the in-match beds under a match, the end screens while they last — except `victory`,
 * a 4.4 s sting the game plays once before handing back to the menu bed (musicFiles.js STING_SLOTS).
 *
 *   track    the track the slot plays (TRACKS)
 *   start    where in the recording the loop is cut, in seconds; without it the build cuts the
 *            loop where the material matches itself best (the pack tracks)
 *   seconds  how long the loop is (the source is cut to it, and loops seamlessly)
 *   quality  the Ogg Vorbis quality (-q): 1 is about 80 kbit/s, 2 about 112
 *   lufs     the loudness of the master (BS.1770 integrated): the game plays the slots at their
 *            own level (MUSIC_FILE_GAIN), so one loudness for all of them keeps the mix as designed
 *   tempo    the tempo the slot engine may switch on (the track own BPM) and how many beats a
 *            bar has; without it the switch is a plain crossfade
 */
export const SLOTS = Object.freeze({
  // The owner picks (2026-12-07): the menu bed and the three beds under a match.
  menu: Object.freeze({ track: 'dark-fog', start: 29.6, seconds: 40.57, quality: 1, lufs: -14 }),
  calm: Object.freeze({ track: 'stay-the-course', start: 60.05, seconds: 32, quality: 1, lufs: -14, tempo: Object.freeze({ bpm: 60, beats: 2 }) }),
  lift: Object.freeze({ track: 'satiate', start: 40.11, seconds: 37.33, quality: 1, lufs: -14, tempo: Object.freeze({ bpm: 90, beats: 4 }) }),
  final: Object.freeze({ track: 'long-time-coming', start: 216, seconds: 46, quality: 1, lufs: -14, tempo: Object.freeze({ bpm: 120, beats: 4 }) }),
  victory: Object.freeze({ track: 'victory', seconds: 6, quality: 2, lufs: -14 }),
  defeat: Object.freeze({ track: 'transmission', seconds: 40, quality: 1, lufs: -14 }),
});

/** The source a track comes from. */
export function sourceOf(track) {
  const id = track.source || 'pack';
  const source = SOURCES[id];
  if (!source) throw new Error('no such music source: ' + id);
  return source;
}
