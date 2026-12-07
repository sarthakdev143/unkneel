// The board's medal sounds (rec-medal, 2026-12-07): one sound per named medal, three recorded
// takes each, cut by the owner from free recordings and mastered on the board. Nothing here is
// synthesised: every file is a take (the table marks each id `synth: false`), loudness-matched to
// the board's own mastering and nothing else.
//
// The six medals and the three takes the owner heard, as they were cut:
//
//   medal:headshot    1urker's bright ting, a cymbal's bell, a glockenspiel C7
//   medal:longshot    a Tibetan tingsha, a tubular bell F5, a harp D6
//   medal:revenge     a gong smacked low, a cello pizzicato D2, a tuned timpani hit
//   medal:first_blood a tubular bell C4, a choked crash, a gong smacked hard
//   medal:unkneeled   a cymbal rolled with wooden mallets, a cymbal crescendo, a bass-drum roll
//   medal:shutdown    a large frame drum, a muted bass drum, a tuned timpani hit
//
// The board's names for the last two are its own: UNKNEELED is the game's RISE comeback medal and
// FINISH is finishing a downed enemy, so the ids are the game's medal ids.
//
// Every take is CC0 1.0 (the freesound pages say "Creative Commons 0"; the VSCO-2 CE repository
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
 * Every recording the medals use: the board's mastered take (`file`, in the sources directory),
 * the page it came from, its author, its licence and what it is for.
 */
export const MEDAL_SOURCES = {
  // ---- the head hit: a bright ting, a cymbal's bell, a glockenspiel ----
  medalHeadshotA: free('medal-headshot-A.mp3', 'ting_1.wav', '1urker', 'https://freesound.org/people/1urker/sounds/435792/', 'medal:headshot A: the head hit\'s own bright ting'),
  medalHeadshotB: vsco('medal-headshot-B.mp3', 'Percussion/susCymb1-hit-bell_pp.wav', `${VSCO}Percussion/susCymb1-hit-bell_pp.wav`, 'medal:headshot B: a cymbal\'s bell, tapped'),
  medalHeadshotC: vsco('medal-headshot-C.mp3', 'Percussion/Glock/glock_medium_C7.wav', `${VSCO}Percussion/Glock/glock_medium_C7.wav`, 'medal:headshot C: a glockenspiel, the highest and purest ping'),
  // ---- the far kill: a tingsha, a bell across the valley, a plucked harp ----
  medalLongshotA: free('medal-longshot-A.mp3', 'Tingsha Cymbal', 'steffcaffrey', 'https://freesound.org/people/steffcaffrey/sounds/435074/', 'medal:longshot A: a Tibetan hand cymbal, a far-carrying ring'),
  medalLongshotB: vsco('medal-longshot-B.mp3', 'Percussion/TB_hit_F5_v3_rr1.wav', `${VSCO}Percussion/TB_hit_F5_v3_rr1.wav`, 'medal:longshot B: a tubular bell, struck softly'),
  medalLongshotC: vsco('medal-longshot-C.mp3', 'Strings/Harp/KSHarp_D6_mf.wav', `${VSCO}Strings/Harp/KSHarp_D6_mf.wav`, 'medal:longshot C: a harp, a single high note with air'),
  // ---- the revenge: dark metal, a sinister pluck, a verdict ----
  medalRevengeA: vsco('medal-revenge-A.mp3', 'VSCO 1 Percussion/varMetal/Gong/gong_smack_low_1.wav', `${VSCO}VSCO%201%20Percussion/varMetal/Gong/gong_smack_low_1.wav`, 'medal:revenge A: a gong smacked low with a hard mallet'),
  medalRevengeB: vsco('medal-revenge-B.mp3', 'Strings/Cello Section/pizzT/pizzT_D2_v2_RR1.wav', `${VSCO}Strings/Cello%20Section/pizzT/pizzT_D2_v2_RR1.wav`, 'medal:revenge B: a cello section, low D, pizzicato'),
  medalRevengeC: vsco('medal-revenge-C.mp3', 'Percussion/Timpani/Timpani5_Hit_v4_rr1_Sum.wav', `${VSCO}Percussion/Timpani/Timpani5_Hit_v4_rr1_Sum.wav`, 'medal:revenge C: a single tuned timpani hit'),
  // ---- the first blood: the match\'s first bell, a hard full stop, a hard gong ----
  medalFirstBloodA: vsco('medal-first-blood-A.mp3', 'Percussion/TB_hit_C4_v4_rr1.wav', `${VSCO}Percussion/TB_hit_C4_v4_rr1.wav`, 'medal:first_blood A: a tubular bell, low C'),
  medalFirstBloodB: vsco('medal-first-blood-B.mp3', 'VSCO 1 Percussion/varMetal/Cymbals/clash/crash_hit_ff_tight.wav', `${VSCO}VSCO%201%20Percussion/varMetal/Cymbals/clash/crash_hit_ff_tight.wav`, 'medal:first_blood B: a crash cymbal, choked'),
  medalFirstBloodC: vsco('medal-first-blood-C.mp3', 'VSCO 1 Percussion/varMetal/Gong/gong_smack_1.wav', `${VSCO}VSCO%201%20Percussion/varMetal/Gong/gong_smack_1.wav`, 'medal:first_blood C: a gong smacked hard'),
  // ---- the comeback (UNKNEELED): rising, and open ----
  medalUnkneeledA: vsco('medal-unkneeled-A.mp3', 'VSCO 1 Percussion/varMetal/Cymbals/susp/susp_hit_woodmall_roll_cresc.wav', `${VSCO}VSCO%201%20Percussion/varMetal/Cymbals/susp/susp_hit_woodmall_roll_cresc.wav`, 'medal:unkneeled A: a suspended cymbal rolled with wooden mallets, swelling to a crest'),
  medalUnkneeledB: vsco('medal-unkneeled-B.mp3', 'Percussion/susCymb1-cresc-Short_v1.wav', `${VSCO}Percussion/susCymb1-cresc-Short_v1.wav`, 'medal:unkneeled B: a suspended-cymbal crescendo'),
  medalUnkneeledC: vsco('medal-unkneeled-C.mp3', 'Percussion/drums/bass/bdrum_roll_short_1.wav', `${VSCO}Percussion/drums/bass/bdrum_roll_short_1.wav`, 'medal:unkneeled C: a bass-drum roll that builds from the floor'),
  // ---- the finish (SHUTDOWN): one heavy blow, a dead thud, a tuned hit ----
  medalShutdownA: vsco('medal-shutdown-A.mp3', 'VSCO 1 Percussion/drums/other/ethnic/giant/mallet/EthnicLargeMallet_hit_ff_1.wav', `${VSCO}VSCO%201%20Percussion/drums/other/ethnic/giant/mallet/EthnicLargeMallet_hit_ff_1.wav`, 'medal:shutdown A: a large frame drum, mallet, ff'),
  medalShutdownB: vsco('medal-shutdown-B.mp3', 'Percussion/drums/bass/bdrum_muted_fff_1.wav', `${VSCO}Percussion/drums/bass/bdrum_muted_fff_1.wav`, 'medal:shutdown B: a concert bass drum, muted, fff'),
  medalShutdownC: vsco('medal-shutdown-C.mp3', 'Percussion/Timpani/Timpani4_Hit_v4_rr1_Sum.wav', `${VSCO}Percussion/Timpani/Timpani4_Hit_v4_rr1_Sum.wav`, 'medal:shutdown C: a timpani, one tuned hit'),
};

/**
 * Opus (WebM) and MP3 bit rates (kbps) of the medal sounds (mono). A medal is a short percussive
 * hit: 48 kbps Opus keeps it whole, and the MP3 copy is the one a browser without WebM gets.
 */
export const MEDAL_RATE = Object.freeze({ webm: 40, mp3: 80 });

/**
 * The loudness every medal is levelled to (LUFS, BS.1770 400 ms): the board's own mastering, take
 * by take - the owner's own judgement of how loud each medal is - so a medal sits where the board
 * said it would.
 */
export const MEDAL_LUFS = Object.freeze({
  'medal:headshot': -19,
  'medal:longshot': -20,
  'medal:revenge': -18,
  'medal:first_blood': -17,
  'medal:unkneeled': -17,
  'medal:shutdown': -18,
});

/**
 * One medal: the board's three takes as they were mastered, each trimmed and faded the way every
 * recorded file is (build.mjs endOnZero). The bank picks the take, so a medal never sounds like
 * one recording played twice in a row.
 */
function medal(id, file, takes) {
  return {
    id,
    file,
    variants: takes.length,
    channels: 1,
    rate: MEDAL_RATE,
    sources: takes,
    // a recorded-only id: the table marks it `synth: false`, the game plays its recording or nothing
    recordedOnly: true,
    lufs: MEDAL_LUFS[id],
    build(v, h) {
      const x = h.mono(takes[v]);
      return [h.endOnZero(h.trimQuiet(x, -48))];
    },
  };
}

/** Every id this group owns (the six medals), in the order the game shows them. */
export const MEDAL_IDS = Object.freeze([
  'medal:headshot', 'medal:longshot', 'medal:revenge', 'medal:first_blood', 'medal:unkneeled', 'medal:shutdown',
]);

export const MEDAL_RECIPES = [
  medal('medal:headshot', 'medal-headshot', ['medalHeadshotA', 'medalHeadshotB', 'medalHeadshotC']),
  medal('medal:longshot', 'medal-longshot', ['medalLongshotA', 'medalLongshotB', 'medalLongshotC']),
  medal('medal:revenge', 'medal-revenge', ['medalRevengeA', 'medalRevengeB', 'medalRevengeC']),
  medal('medal:first_blood', 'medal-first-blood', ['medalFirstBloodA', 'medalFirstBloodB', 'medalFirstBloodC']),
  medal('medal:unkneeled', 'medal-unkneeled', ['medalUnkneeledA', 'medalUnkneeledB', 'medalUnkneeledC']),
  medal('medal:shutdown', 'medal-shutdown', ['medalShutdownA', 'medalShutdownB', 'medalShutdownC']),
];
