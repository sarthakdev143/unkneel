// The announcer's voice lines (rec-voice, 2026-12-07): the moments the game speaks in a
// recorded human voice. Nothing here is synthesised: every file is a take the owner cut from a
// free recording (the table marks each id `synth: false`), loudness-matched to the board's own
// mastering (-16 LUFS-M). Every line goes through one shared channel (line(): the band, a lift at
// 1.6 kHz, light saturation, and a small pitch shift toward the common centre), so the voices of
// different recordings sound like one announcer; `voice:tied` and the second "Hurry up"
// (`voice:lead_lost`) were cut, and those moments keep their alert sting (wiring.js).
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
  // ---- Kenney's voiceover pack (CC0) ----
  kenneyHurryMale: {
    file: 'voice-final-B.mp3',
    url: 'https://kenney.nl/assets/voiceover-pack',
    title: 'Voiceover Pack (hurry_up.ogg, male and female)',
    author: 'Kenney (voices: Jeffrey M. Smith, Giselle)',
    licence: 'CC0 (License.txt: "License (Creative Commons Zero, CC0)")',
    note: 'voice:near_victory: "Hurry up" (Jeffrey M. Smith), when the clock is nearly won',
  },
};

/**
 * Opus (WebM) and MP3 bit rates (kbps) of the voice lines (mono). The lines ship MP3 only
 * (`formats: ['mp3']` below — the scoped exception to the two-formats decision, CONTRACT 9.11:
 * eight small files against the portal cap, and MP3 covers every browser); the WebM rate is
 * kept named here only as the rate a future dual-format rebuild would encode.
 */
export const VOICE_RATE = Object.freeze({ webm: 40, mp3: 64 });

/**
 * The loudness every line is levelled to (LUFS, BS.1770 400 ms): the board's own mastering
 * (-16 LUFS-M max), where the owner trimmed, faded and matched the eight takes. One level for all
 * of them, so the announcer says eight lines at one loudness.
 */
export const VOICE_LUFS = -16;

/**
 * The shared channel every line goes through, so the voices of different recordings sound like
 * one announcer: the announcer's band (a 180 Hz high-pass twice, a 3.8 kHz low-pass twice), a
 * 3 dB lift at 1.6 kHz (presence), light saturation, and a pitch shift of at most 3 semitones
 * toward the common centre (the median pitch of the takes, measured). Three lines depart from
 * the shared presence/corner, for what their shipped takes measured (sampleFiles.js): streak7
 * (centroid 484 Hz, 2.1 dB gone under a 200 Hz high-pass) and streak15 (491 Hz, 1.0 dB) sit far
 * under the family's ~825 Hz median centroid, so on a laptop speaker they are the quiet dull
 * ones; the extra high-pass pair throws away low energy such a speaker cannot play anyway and
 * the stronger lift puts the consonants back, and the build then re-levels to the same -16 LUFS.
 * streak20 (1651 Hz, twice the median) is the bright outlier and takes a weaker lift instead.
 */
const BAND = Object.freeze({ hp: 180, lp: 3800, presence: 1600, presenceDb: 3, drive: 1.6, shiftMax: 3 });

/** Median pitch (Hz) of a voice take: autocorrelation on a 12 kHz decimation, unvoiced frames skipped. */
function pitchHz(x) {
  const d = 4, n = Math.floor(x.length / d), y = new Float32Array(n);
  for (let i = 0; i < n; i++) y[i] = (x[d * i] + x[d * i + 1] + x[d * i + 2] + x[d * i + 3]) / d;
  const fs = 48000 / d, W = 480, hop = 240, lo = Math.round(fs / 400), hi = Math.round(fs / 60), out = [];
  for (let s = 0; s + W + hi < n; s += hop) {
    let e = 0;
    for (let i = 0; i < W; i++) e += y[s + i] * y[s + i];
    if (e < 1e-4 * W) continue;
    const r = [];
    let best = 0;
    for (let l = lo; l <= hi; l++) {
      let c = 0, e2 = 0;
      for (let i = 0; i < W; i++) { c += y[s + i] * y[s + i + l]; e2 += y[s + i + l] * y[s + i + l]; }
      r[l] = c / Math.sqrt(e * e2 + 1e-12);
      if (r[l] > best) best = r[l];
    }
    if (best <= 0.5) continue;
    // the shortest lag near the best correlation (the period, not a multiple of it)
    let bl = lo;
    while (bl < hi && r[bl] < 0.9 * best) bl++;
    out.push(fs / bl);
  }
  out.sort((a, b) => a - b);
  return out.length ? out[out.length >> 1] : 0;
}

/** Each take's pitch shift (semitones, clamped): toward the median pitch of all the lines, measured once, for every source a line carries. */
let shifts = null;
function shiftOf(h) {
  if (!shifts) {
    const f = new Map();
    for (const r of VOICE_RECIPES) for (const s of r.sources) if (!f.has(s)) f.set(s, pitchHz(h.mono(s)));
    const all = [...f.values()].filter((x) => x > 0).sort((a, b) => a - b);
    const centre = all[all.length >> 1] || 0;
    shifts = new Map([...f].map(([k, v]) => [k, v > 0 && centre ? Math.max(-BAND.shiftMax, Math.min(BAND.shiftMax, 12 * Math.log2(centre / v))) : 0]));
  }
  return shifts;
}

/**
 * One voice line: the board's take as it was mastered through the shared channel, the quiet ends
 * cut and the file padded and faded the way every recorded file is (build.mjs endOnZero). One
 * variant each: a line is said once, and it is said the same way every time.
 */
function line(id, file, source, { hp = 0, presenceDb = BAND.presenceDb } = {}) {
  return {
    id,
    file,
    variants: 1,
    channels: 1,
    rate: VOICE_RATE,
    // MP3 only (2026-12-28, portal 1,500-file cap): build.mjs encodes just this kind and writes
    // `formats: ['mp3']` into the table, so samples.js never asks a WebM browser for a .webm copy
    formats: ['mp3'],
    sources: [source],
    // The line's own corner/lift on top of the shared channel (0 / BAND.presenceDb when it takes
    // the channel as-is): what its build runs, and what tests/audio-voice pins against the
    // measurement in sampleFiles.js.
    hp,
    presenceDb,
    // a recorded-only id: the table marks it `synth: false`, the game plays its recording or nothing
    recordedOnly: true,
    // the board's mastering (-16 LUFS): kept, whatever the channel took
    lufs: VOICE_LUFS,
    build(v, h) {
      const y = h.mono(source);
      if (hp) {
        biquad(y, 'hp', hp, 0.7);
        biquad(y, 'hp', hp, 0.7);
      }
      for (let i = 0; i < 2; i++) biquad(y, 'hp', BAND.hp, 0.7);
      for (let i = 0; i < 2; i++) biquad(y, 'lp', BAND.lp, 0.7);
      biquad(y, 'peak', BAND.presence, 0.9, presenceDb);
      const k = BAND.drive, tn = Math.tanh(k);
      for (let i = 0; i < y.length; i++) y[i] = Math.tanh(k * y[i]) / tn;
      const semis = shiftOf(h).get(source) || 0;
      const body = semis ? h.resample(y, 2 ** (semis / 12)) : y;
      return [h.endOnZero(h.trimQuiet(body, -48))];
    },
  };
}

/** Every id this group owns (the announcer's eight lines), in the order the game says them. */
export const VOICE_IDS = Object.freeze([
  'voice:streak5', 'voice:streak6', 'voice:streak7', 'voice:streak10', 'voice:streak15',
  'voice:streak20', 'voice:one_minute', 'voice:near_victory',
]);

export const VOICE_RECIPES = [
  // ---- the streak: the life gets away from the player, and the announcer says so ----
  line('voice:streak5', 'voice-streak5', 'jkermanUnstoppable'),
  line('voice:streak6', 'voice-streak6', 'arkhadosDominating'),
  // streak7/streak15: the dull two (484/491 Hz centroid, 2.1/1.0 dB hp200 — see BAND above).
  line('voice:streak7', 'voice-streak7', 'arkhadosKillingSpree', { hp: 240, presenceDb: 6 }),
  line('voice:streak10', 'voice-streak10', 'arkhadosRampage'),
  line('voice:streak15', 'voice-streak15', 'arkhadosGodlike', { hp: 220, presenceDb: 5 }),
  // streak20: the bright one (1651 Hz) — a weaker lift, so the shared +3 dB does not push it harsh.
  line('voice:streak20', 'voice-streak20', 'jkermanRampage', { presenceDb: 1 }),
  // ---- the last minute: the clock and the win ----
  line('voice:one_minute', 'voice-one-minute', 'qubodupOneMinute'),
  line('voice:near_victory', 'voice-near-victory', 'kenneyHurryMale'),
];