// The announcer's voice lines (rec-voice, 2026-12-07): the ten moments the game speaks in a
// recorded human voice. Nothing here is synthesised: every file is a take the owner cut from a
// free recording (the table marks each id `synth: false`), loudness-matched to the board's own
// mastering and nothing else.
//
// The announcer is not one person: the lines are free recordings chosen so that no line is
// spliced and no single voice covers everything. The board's takes, as they were cut:
//
//   voice:streak5       "Unstoppable!"          jkerman      (freesound 718360)
//   voice:streak6       "Dominating"            arkhados     (OpenGameArt: announcer kill sounds)
//   voice:streak7       "Killing spree"         arkhados     (the same pack)
//   voice:streak10      "Rampage"               arkhados     (the same pack)
//   voice:streak15      "Godlike"               arkhados     (the same pack)
//   voice:streak20      "Rampage!"              jkerman      (the same freesound pack)
//   voice:one_minute    "One minute remaining"  qubodup      (freesound 221871)
//   voice:near_victory  "Hurry up"              Kenney, male (kenney.nl voiceover pack)
//   voice:tied          "The clock is ticking"  tim-rockk    (OpenGameArt: game voice)
//   voice:lead_lost     "Hurry up"              Kenney, female (the same pack)
//
// The licences are not all CC0: three of the five sources are CC BY (3.0 and 4.0) and ask for
// the credit, so every row of client/public/audio/LICENSES.md carries the credit line its
// licence wants (the board's own wording, quoted from the source page). The other two are CC0
// and are credited anyway.

import { biquad } from '../../client/src/audio/synth/dspCore.js';

/**
 * Every recording the announcer uses: the board's mastered take (`file`, in the sources
 * directory), the page it came from, its author, its licence with the credit line, and what it
 * is for. Each page was read on the board (2026-11-30) and its licence quoted there.
 */
export const VOICE_SOURCES = {
  // ---- the Arkhados announcer: Antti Saari's voice, edited by TripleSnail (CC BY 3.0) ----
  arkhadosKillingSpree: {
    file: 'voice-streak5-A.mp3',
    url: 'https://opengameart.org/content/announcer-kill-sounds',
    title: 'Announcer kill sounds (Arkhados deathmatch)',
    author: 'recorded by Antti Saari, edited by TripleSnail',
    licence: 'CC BY 3.0 (page: "License(s): CC-BY 3.0"; "Recorded by Antti Saari Edited by TripleSnail"). Credit: Announcer kill sounds, recorded by Antti Saari, edited by TripleSnail, CC BY 3.0',
    note: 'voice:streak7: "Killing spree", at seven kills in a life',
  },
  arkhadosDominating: {
    file: 'voice-streak5-B.mp3',
    url: 'https://opengameart.org/content/announcer-kill-sounds',
    title: 'Announcer kill sounds (Arkhados deathmatch)',
    author: 'recorded by Antti Saari, edited by TripleSnail',
    licence: 'CC BY 3.0 (page: "License(s): CC-BY 3.0"; "Recorded by Antti Saari Edited by TripleSnail"). Credit: Announcer kill sounds, recorded by Antti Saari, edited by TripleSnail, CC BY 3.0',
    note: 'voice:streak6: "Dominating", at six kills in a life',
  },
  arkhadosRampage: {
    file: 'voice-streak10-A.mp3',
    url: 'https://opengameart.org/content/announcer-kill-sounds',
    title: 'Announcer kill sounds (Arkhados deathmatch)',
    author: 'recorded by Antti Saari, edited by TripleSnail',
    licence: 'CC BY 3.0 (page: "License(s): CC-BY 3.0"; "Recorded by Antti Saari Edited by TripleSnail"). Credit: Announcer kill sounds, recorded by Antti Saari, edited by TripleSnail, CC BY 3.0',
    note: 'voice:streak10: "Rampage", at ten kills in a life',
  },
  arkhadosGodlike: {
    file: 'voice-streak10-B.mp3',
    url: 'https://opengameart.org/content/announcer-kill-sounds',
    title: 'Announcer kill sounds (Arkhados deathmatch)',
    author: 'recorded by Antti Saari, edited by TripleSnail',
    licence: 'CC BY 3.0 (page: "License(s): CC-BY 3.0"; "Recorded by Antti Saari Edited by TripleSnail"). Credit: Announcer kill sounds, recorded by Antti Saari, edited by TripleSnail, CC BY 3.0',
    note: 'voice:streak15: "Godlike", at fifteen kills in a life',
  },
  // ---- jkerman's arena announcer (CC BY 4.0) ----
  jkermanUnstoppable: {
    file: 'voice-streak5-C.mp3',
    url: 'https://freesound.org/people/jkerman/sounds/718360/',
    title: 'Old-school arena FPS announcer voice lines',
    author: 'jkerman',
    licence: 'CC BY 4.0 (freesound: "Attribution 4.0"). Credit: Old-school arena FPS announcer voice lines by jkerman, CC BY 4.0',
    note: 'voice:streak5: "Unstoppable!", at five kills in a life',
  },
  jkermanRampage: {
    file: 'voice-streak10-C.mp3',
    url: 'https://freesound.org/people/jkerman/sounds/718360/',
    title: 'Old-school arena FPS announcer voice lines',
    author: 'jkerman',
    licence: 'CC BY 4.0 (freesound: "Attribution 4.0"). Credit: Old-school arena FPS announcer voice lines by jkerman, CC BY 4.0',
    note: 'voice:streak20: "Rampage!", at twenty kills in a life',
  },
  // ---- qubodup's cyborg announcer (CC BY 4.0) ----
  qubodupOneMinute: {
    file: 'voice-final-A.mp3',
    url: 'https://freesound.org/people/qubodup/sounds/221871/',
    title: 'FPS Announcer',
    author: 'qubodup (Iwan Gabovitch)',
    licence: 'CC BY 4.0 (freesound: "Attribution 4.0"). Credit: FPS Announcer by qubodup, CC BY 4.0',
    note: 'voice:one_minute: "One minute remaining", when the clock is down to a minute',
  },
  // ---- tim-rockk's voice-over stab (CC0) ----
  timrockkClockTicking: {
    file: 'voice-final-C.mp3',
    url: 'https://opengameart.org/content/game-voice',
    title: 'game voice',
    author: 'tim-rockk',
    licence: 'CC0 (page: "License(s): CC0")',
    note: 'voice:tied: "The clock is ticking", when the last minute is level',
  },
  // ---- Kenney's voiceover pack (CC0): the same line, a man and a woman ----
  kenneyHurryMale: {
    file: 'voice-final-B.mp3',
    url: 'https://kenney.nl/assets/voiceover-pack',
    title: 'Voiceover Pack (hurry_up.ogg, male and female)',
    author: 'Kenney (voices: Jeffrey M. Smith, Giselle)',
    licence: 'CC0 (License.txt: "License (Creative Commons Zero, CC0)")',
    note: 'voice:near_victory: "Hurry up" (Jeffrey M. Smith), when the clock is nearly won',
  },
  kenneyHurryFemale: {
    file: 'voice-final-B2.mp3',
    url: 'https://kenney.nl/assets/voiceover-pack',
    title: 'Voiceover Pack (hurry_up.ogg, male and female)',
    author: 'Kenney (voices: Jeffrey M. Smith, Giselle)',
    licence: 'CC0 (License.txt: "License (Creative Commons Zero, CC0)")',
    note: 'voice:lead_lost: "Hurry up" (Giselle), when the lead is lost',
  },
};

/**
 * Opus (WebM) and MP3 bit rates (kbps) of the voice lines (mono). Speech at 40 kbps Opus keeps
 * the voices whole; the MP3 copy is the one a browser without WebM gets.
 */
export const VOICE_RATE = Object.freeze({ webm: 40, mp3: 64 });

/**
 * The loudness every line is levelled to (LUFS, BS.1770 400 ms): the board's own mastering
 * (-16 LUFS-M max), where the owner trimmed, faded and matched the ten takes. One level for all
 * of them, so the announcer says ten lines at one loudness.
 */
export const VOICE_LUFS = -16;

/**
 * One voice line: the board's take as it was mastered, its rumble under `hp` Hz taken off, the
 * quiet ends cut and the file padded and faded the way every recorded file is (build.mjs
 * endOnZero). One variant each: a line is said once, and it is said the same way every time.
 */
function line(id, file, source, { hp = 0 } = {}) {
  return {
    id,
    file,
    variants: 1,
    channels: 1,
    rate: VOICE_RATE,
    sources: [source],
    // a recorded-only id: the table marks it `synth: false`, the game plays its recording or nothing
    recordedOnly: true,
    // the board's mastering: the target, so the build only has to level what the take lost
    lufs: VOICE_LUFS,
    build(v, h) {
      const y = h.mono(source);
      if (hp) {
        biquad(y, 'hp', hp, 0.7);
        biquad(y, 'hp', hp, 0.7);
      }
      return [h.endOnZero(h.trimQuiet(y, -48))];
    },
  };
}

/** Every id this group owns (the announcer's ten lines), in the order the game says them. */
export const VOICE_IDS = Object.freeze([
  'voice:streak5', 'voice:streak6', 'voice:streak7', 'voice:streak10', 'voice:streak15',
  'voice:streak20', 'voice:one_minute', 'voice:near_victory', 'voice:tied', 'voice:lead_lost',
]);

export const VOICE_RECIPES = [
  // ---- the streak: the life gets away from the player, and the announcer says so ----
  line('voice:streak5', 'voice-streak5', 'jkermanUnstoppable'),
  line('voice:streak6', 'voice-streak6', 'arkhadosDominating'),
  line('voice:streak7', 'voice-streak7', 'arkhadosKillingSpree'),
  line('voice:streak10', 'voice-streak10', 'arkhadosRampage'),
  line('voice:streak15', 'voice-streak15', 'arkhadosGodlike'),
  line('voice:streak20', 'voice-streak20', 'jkermanRampage'),
  // ---- the last minute: the clock, the lead and the win ----
  line('voice:one_minute', 'voice-one-minute', 'qubodupOneMinute'),
  line('voice:near_victory', 'voice-near-victory', 'kenneyHurryMale'),
  line('voice:tied', 'voice-tied', 'timrockkClockTicking'),
  line('voice:lead_lost', 'voice-lead-lost', 'kenneyHurryFemale'),
];