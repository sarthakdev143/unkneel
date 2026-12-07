// The alert layer in one voice (wave 14, 2026-12-07): the sounds of the match's moments, all
// of them recordings from Kenney's CC0 packs (kenney.nl).
//
// Why this module exists: these moments used to play the board's own takes - the marimba,
// the log drum, the vibraphone, the gong, the harp, the cello, the tuba, the glockenspiel, the
// timpani, the tubular bell - and the glockenspiel that the constructions of the match's own
// stings carried under them. The owner heard them as "vibes as if it is a ninja name"
// (2026-12-07), and they did not match the game's language: the game's own victory, defeat
// and rise sit 15 to 27 dB darker above 2 kHz than the board's takes did.
//
// What is here instead is the game's own material: the struck metal, the glass, the wood and
// the sub weight of Kenney's Impact Sounds and Sci-Fi Sounds (every take CC0 1.0, credited
// with its page and its author in client/public/audio/LICENSES.md and on the game's own
// licence page). Each take is cut to its own content and faded at the end, and the build
// levels it to the loudness its place in the ladder calls for.
//
// Nothing here is synthesised: a take is a take.

/** The packs every take comes from. */
const PACKS = {
  sci: { slug: 'sci-fi-sounds', title: 'Sci-Fi Sounds' },
  imp: { slug: 'impact-sounds', title: 'Impact Sounds' },
  ui: { slug: 'interface-sounds', title: 'Interface Sounds' },
};

/** A take from one of the packs (CC0 1.0). */
const kenney = (pack, name, note) => ({
  file: 'kenney-' + pack.slug + '/Audio/' + name,
  url: 'https://kenney.nl/assets/' + pack.slug,
  title: pack.title + ': ' + name.replace(/.ogg$/, ''),
  author: 'Kenney (kenney.nl)',
  licence: 'CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/)',
  quote: 'This content is free to use in personal, educational and commercial projects.',
  get: 'kenney:' + pack.slug,
  note,
});

/**
 * Every recording the alert layer uses: the take (in the sources directory), the pack's
 * page, its author, its licence and what it is for.
 */
export const KENNEY_SOURCES = {
  imp_impactMetal_medium_001: kenney(PACKS.imp, "impactMetal_medium_001.ogg", "a metal hit"),
  imp_impactMetal_medium_003: kenney(PACKS.imp, "impactMetal_medium_003.ogg", "a metal hit"),
  imp_impactMetal_medium_004: kenney(PACKS.imp, "impactMetal_medium_004.ogg", "a metal hit"),
  sci_forceField_002: kenney(PACKS.sci, "forceField_002.ogg", "the sci-fi swell: a force field opening"),
  sci_forceField_004: kenney(PACKS.sci, "forceField_004.ogg", "the sci-fi swell: a force field opening"),
  sci_forceField_000: kenney(PACKS.sci, "forceField_000.ogg", "the sci-fi swell: a force field opening"),
  sci_spaceEngineSmall_002: kenney(PACKS.sci, "spaceEngineSmall_002.ogg", "a small engine: something is coming"),
  sci_spaceEngineSmall_004: kenney(PACKS.sci, "spaceEngineSmall_004.ogg", "a small engine: something is coming"),
  sci_spaceEngineSmall_001: kenney(PACKS.sci, "spaceEngineSmall_001.ogg", "a small engine: something is coming"),
  sci_laserRetro_003: kenney(PACKS.sci, "laserRetro_003.ogg", "a short sci tone: a cue"),
  sci_laserRetro_000: kenney(PACKS.sci, "laserRetro_000.ogg", "a short sci tone: a cue"),
  sci_laserRetro_001: kenney(PACKS.sci, "laserRetro_001.ogg", "a short sci tone: a cue"),
  sci_doorOpen_001: kenney(PACKS.sci, "doorOpen_001.ogg", "a hatch opening: good news"),
  sci_doorOpen_002: kenney(PACKS.sci, "doorOpen_002.ogg", "a hatch opening: good news"),
  sci_doorOpen_000: kenney(PACKS.sci, "doorOpen_000.ogg", "a hatch opening: good news"),
  sci_doorClose_000: kenney(PACKS.sci, "doorClose_000.ogg", "a hatch closing: bad news"),
  sci_doorClose_001: kenney(PACKS.sci, "doorClose_001.ogg", "a hatch closing: bad news"),
  sci_doorClose_002: kenney(PACKS.sci, "doorClose_002.ogg", "a hatch closing: bad news"),
  sci_explosionCrunch_001: kenney(PACKS.sci, "explosionCrunch_001.ogg", "the crunch: debris and a low hit"),
  sci_explosionCrunch_002: kenney(PACKS.sci, "explosionCrunch_002.ogg", "the crunch: debris and a low hit"),
  sci_explosionCrunch_000: kenney(PACKS.sci, "explosionCrunch_000.ogg", "the crunch: debris and a low hit"),
  sci_computerNoise_002: kenney(PACKS.sci, "computerNoise_002.ogg", "a machine hum: the round is drawn"),
  sci_computerNoise_003: kenney(PACKS.sci, "computerNoise_003.ogg", "a machine hum: the round is drawn"),
  sci_computerNoise_001: kenney(PACKS.sci, "computerNoise_001.ogg", "a machine hum: the round is drawn"),
  imp_impactWood_medium_002: kenney(PACKS.imp, "impactWood_medium_002.ogg", "a wooden knock: the clock"),
  imp_impactWood_medium_003: kenney(PACKS.imp, "impactWood_medium_003.ogg", "a wooden knock: the clock"),
  imp_impactWood_medium_001: kenney(PACKS.imp, "impactWood_medium_001.ogg", "a wooden knock: the clock"),
  imp_impactWood_light_002: kenney(PACKS.imp, "impactWood_light_002.ogg", "a light wooden knock: the last beat of the clock"),
  imp_impactWood_light_000: kenney(PACKS.imp, "impactWood_light_000.ogg", "a light wooden knock: the last beat of the clock"),
  imp_impactWood_light_004: kenney(PACKS.imp, "impactWood_light_004.ogg", "a light wooden knock: the last beat of the clock"),
  imp_impactBell_heavy_000: kenney(PACKS.imp, "impactBell_heavy_000.ogg", "a bell"),
  imp_impactBell_heavy_001: kenney(PACKS.imp, "impactBell_heavy_001.ogg", "a bell"),
  imp_impactBell_heavy_002: kenney(PACKS.imp, "impactBell_heavy_002.ogg", "a bell"),
  sci_spaceEngineLarge_001: kenney(PACKS.sci, "spaceEngineLarge_001.ogg", "a large engine rising: the biggest moment"),
  sci_spaceEngineLarge_000: kenney(PACKS.sci, "spaceEngineLarge_000.ogg", "a large engine rising: the biggest moment"),
  imp_impactMetal_light_003: kenney(PACKS.imp, "impactMetal_light_003.ogg", "a bright metal tick"),
  imp_impactMetal_light_000: kenney(PACKS.imp, "impactMetal_light_000.ogg", "a bright metal tick"),
  imp_impactMetal_light_001: kenney(PACKS.imp, "impactMetal_light_001.ogg", "a bright metal tick"),
  imp_impactBell_heavy_004: kenney(PACKS.imp, "impactBell_heavy_004.ogg", "a bell"),
  imp_impactPunch_medium_000: kenney(PACKS.imp, "impactPunch_medium_000.ogg", "a punch: a step up the ladder"),
  imp_impactPunch_medium_001: kenney(PACKS.imp, "impactPunch_medium_001.ogg", "a punch: a step up the ladder"),
  imp_impactPunch_medium_003: kenney(PACKS.imp, "impactPunch_medium_003.ogg", "a punch: a step up the ladder"),
  imp_impactPlate_light_000: kenney(PACKS.imp, "impactPlate_light_000.ogg", "a light plate: a step up the ladder"),
  imp_impactPlate_light_001: kenney(PACKS.imp, "impactPlate_light_001.ogg", "a light plate: a step up the ladder"),
  imp_impactPlate_light_002: kenney(PACKS.imp, "impactPlate_light_002.ogg", "a light plate: a step up the ladder"),
  imp_impactWood_medium_000: kenney(PACKS.imp, "impactWood_medium_000.ogg", "a wooden knock: the clock"),
  imp_impactWood_medium_004: kenney(PACKS.imp, "impactWood_medium_004.ogg", "a wooden knock: the clock"),
  imp_impactPlate_heavy_003: kenney(PACKS.imp, "impactPlate_heavy_003.ogg", "a heavy plate: a wide, ringing hit"),
  imp_impactPlate_heavy_001: kenney(PACKS.imp, "impactPlate_heavy_001.ogg", "a heavy plate: a wide, ringing hit"),
  imp_impactPlate_heavy_004: kenney(PACKS.imp, "impactPlate_heavy_004.ogg", "a heavy plate: a wide, ringing hit"),
  ui_maximize_002: kenney(PACKS.ui, "maximize_002.ogg", "a rising shimmer: something finished"),
  ui_maximize_003: kenney(PACKS.ui, "maximize_003.ogg", "a rising shimmer: something finished"),
  ui_maximize_009: kenney(PACKS.ui, "maximize_009.ogg", "a rising shimmer: something finished"),
  imp_impactGlass_light_002: kenney(PACKS.imp, "impactGlass_light_002.ogg", "a small glass tick"),
  imp_impactGlass_light_000: kenney(PACKS.imp, "impactGlass_light_000.ogg", "a small glass tick"),
  imp_impactGlass_light_004: kenney(PACKS.imp, "impactGlass_light_004.ogg", "a small glass tick"),
  imp_impactMetal_light_002: kenney(PACKS.imp, "impactMetal_light_002.ogg", "a bright metal tick"),
  imp_impactMetal_light_004: kenney(PACKS.imp, "impactMetal_light_004.ogg", "a bright metal tick"),
  imp_impactPunch_medium_004: kenney(PACKS.imp, "impactPunch_medium_004.ogg", "a punch: a step up the ladder"),
  imp_impactPunch_medium_002: kenney(PACKS.imp, "impactPunch_medium_002.ogg", "a punch: a step up the ladder"),
  imp_impactPlate_medium_003: kenney(PACKS.imp, "impactPlate_medium_003.ogg", "a plate: a ringing hit"),
  imp_impactPlate_medium_004: kenney(PACKS.imp, "impactPlate_medium_004.ogg", "a plate: a ringing hit"),
  imp_impactPlate_medium_000: kenney(PACKS.imp, "impactPlate_medium_000.ogg", "a plate: a ringing hit"),
  sci_laserLarge_001: kenney(PACKS.sci, "laserLarge_001.ogg", "a bright sci tone"),
  sci_laserLarge_004: kenney(PACKS.sci, "laserLarge_004.ogg", "a bright sci tone"),
  sci_laserRetro_002: kenney(PACKS.sci, "laserRetro_002.ogg", "a short sci tone: a cue"),
};

/** The loudness every one of them is levelled to (LUFS, BS.1770 400 ms). */
export const KENNEY_REFERENCE_LUFS = Object.freeze({
  "sting:score": -24,
  "sting:sweep": -12.6,
  "sting:sweep_enemy": -14.3,
  "sting:announce": -15.3,
  "sting:announce_good": -14.6,
  "sting:announce_bad": -16.2,
  "sting:death": -13.5,
  "sting:draw": -13.5,
  "sting:countdown": -26,
  "sting:countdown_final": -24.5,
  "sting:medal": -14,
  "sting:medal_big": -12,
  "medal:headshot": -19,
  "medal:longshot": -20,
  "medal:revenge": -18,
  "medal:first_blood": -18,
  "medal:unkneeled": -17,
  "medal:shutdown": -18,
  "ui:complete": -26,
  "streak:2": -21,
  "streak:3": -20,
  "streak:4": -19,
  "streak:5": -18,
  "streak:7": -17,
});

/** The bit rates the small ones and the heavy ones are built at. */
const RATE = {
  small: { webm: 40, mp3: 80 },
  big: { webm: 48, mp3: 96 },
};

/**
 * One alert sound: a take, cut to its own content and faded at the end, levelled by the
 * build to the loudness the moment already had. Three takes each, so the bank can vary it.
 */
function alert(id, file, takes, len, rate) {
  return {
    id,
    file,
    variants: takes.length,
    channels: 1,
    rate: RATE[rate],
    sources: takes,
    // a recorded-only id: the table marks it 'synth: false', the game plays its recording or nothing
    recordedOnly: true,
    lufs: KENNEY_REFERENCE_LUFS[id],
    build(v, h) {
      const x = h.mono(takes[v % takes.length]);
      const on = h.onset(x, 0, 0.2);
      const y = h.take(x, on, 1, len);
      return [h.endOnZero(h.fadeOut(y, 0.06))];
    },
  };
}

/** Every id the alert layer owns, in the order the game plays them. */
export const KENNEY_RECIPES = [
  alert("sting:score", "sting-score", ["imp_impactMetal_medium_001", "imp_impactMetal_medium_003", "imp_impactMetal_medium_004"], 0.4, "small"),
  alert("sting:sweep", "sting-sweep", ["sci_forceField_002", "sci_forceField_004", "sci_forceField_000"], 0.95, "big"),
  alert("sting:sweep_enemy", "sting-sweep-enemy", ["sci_spaceEngineSmall_002", "sci_spaceEngineSmall_004", "sci_spaceEngineSmall_001"], 0.9, "big"),
  alert("sting:announce", "sting-announce", ["sci_laserRetro_003", "sci_laserRetro_000", "sci_laserRetro_001"], 0.6, "big"),
  alert("sting:announce_good", "sting-announce-good", ["sci_doorOpen_001", "sci_doorOpen_002", "sci_doorOpen_000"], 0.7, "big"),
  alert("sting:announce_bad", "sting-announce-bad", ["sci_doorClose_000", "sci_doorClose_001", "sci_doorClose_002"], 0.7, "big"),
  alert("sting:death", "sting-death", ["sci_explosionCrunch_001", "sci_explosionCrunch_002", "sci_explosionCrunch_000"], 1.4, "big"),
  alert("sting:draw", "sting-draw", ["sci_computerNoise_002", "sci_computerNoise_003", "sci_computerNoise_001"], 1.2, "big"),
  alert("sting:countdown", "sting-countdown", ["imp_impactWood_medium_002", "imp_impactWood_medium_003", "imp_impactWood_medium_001"], 0.3, "small"),
  alert("sting:countdown_final", "sting-countdown-final", ["imp_impactWood_light_002", "imp_impactWood_light_000", "imp_impactWood_light_004"], 0.35, "small"),
  alert("sting:medal", "sting-medal", ["imp_impactBell_heavy_000", "imp_impactBell_heavy_001", "imp_impactBell_heavy_002"], 1.6, "big"),
  alert("sting:medal_big", "sting-medal-big", ["sci_spaceEngineLarge_001", "sci_spaceEngineLarge_000", "sci_spaceEngineSmall_004"], 1.1, "big"),
  alert("medal:headshot", "medal-headshot", ["imp_impactMetal_light_003", "imp_impactMetal_light_000", "imp_impactMetal_light_001"], 0.5, "small"),
  alert("medal:longshot", "medal-longshot", ["imp_impactBell_heavy_001", "imp_impactBell_heavy_002", "imp_impactBell_heavy_004"], 1.4, "small"),
  alert("medal:revenge", "medal-revenge", ["imp_impactPunch_medium_000", "imp_impactPunch_medium_001", "imp_impactPunch_medium_003"], 0.7, "small"),
  alert("medal:first_blood", "medal-first-blood", ["imp_impactPlate_light_000", "imp_impactPlate_light_001", "imp_impactPlate_light_002"], 0.9, "small"),
  alert("medal:unkneeled", "medal-unkneeled", ["imp_impactWood_medium_000", "imp_impactWood_medium_004", "imp_impactWood_medium_003"], 0.7, "small"),
  alert("medal:shutdown", "medal-shutdown", ["imp_impactPlate_heavy_003", "imp_impactPlate_heavy_001", "imp_impactPlate_heavy_004"], 0.6, "small"),
  alert("ui:complete", "ui-complete", ["ui_maximize_002", "ui_maximize_003", "ui_maximize_009"], 0.3, "small"),
  alert("streak:2", "streak-2", ["imp_impactGlass_light_002", "imp_impactGlass_light_000", "imp_impactGlass_light_004"], 0.35, "small"),
  alert("streak:3", "streak-3", ["imp_impactMetal_light_001", "imp_impactMetal_light_002", "imp_impactMetal_light_004"], 0.45, "small"),
  alert("streak:4", "streak-4", ["imp_impactPunch_medium_004", "imp_impactPunch_medium_002", "imp_impactPunch_medium_001"], 0.7, "small"),
  alert("streak:5", "streak-5", ["imp_impactPlate_medium_003", "imp_impactPlate_medium_004", "imp_impactPlate_medium_000"], 0.7, "small"),
  alert("streak:7", "streak-7", ["sci_laserLarge_001", "sci_laserLarge_004", "sci_laserRetro_002"], 0.8, "small"),
];
