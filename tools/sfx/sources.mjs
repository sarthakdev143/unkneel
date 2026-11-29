// Every recording the sample pipeline uses: where it came from, who made it and its licence.
// Each licence was read on the source page itself (2026-11-21): every freesound page names
// CC0 1.0 and nothing else; both Kenney pages say "Creative Commons CC0", as does the License.txt
// inside each pack. The freesound files are the site's high-quality previews (Ogg Vorbis, up to
// 192 kbps) of the CC0 originals: downloading an original needs a signed-in account.
//
// `file` is relative to the sources directory given to build.mjs (kept outside the repo:
// downloads are untrusted data, and only processed outputs are committed).

const CC0 = 'CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/)';
const fs = (id, user, title, note) => ({
  file: `fs-${id}/preview-hq.ogg`,
  url: `https://freesound.org/people/${user}/sounds/${id}/`,
  title,
  author: user,
  licence: CC0,
  note,
});
const kenney = (pack, packTitle, name) => ({
  file: `kenney-${pack}/Audio/${name}`,
  url: `https://kenney.nl/assets/${pack}`,
  title: `${packTitle}: ${name}`,
  author: 'Kenney (kenney.nl)',
  licence: CC0,
  note: '',
});

/**
 * A Piper voice model (its lines are synthesised into the sources folder by tools/sfx/voices.py, never
 * downloaded as audio). `trained` quotes the model card's training line, read on its page (2026-11-29).
 */
const piper = (name, quality, title, trained, note) => ({
  file: '',
  url: `https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/${name}/${quality}`,
  title: `Piper voice en_US-${name}-${quality}: ${title}, synthesised offline`,
  author: 'Bryce Beattie (voice model); LibriVox readers (recordings)',
  licence: `Public domain. Its model card: "License: public domain" (the dataset) and "${trained}"; the voices' own page (https://brycebeattie.com/files/tts/): "Feel free to use these for any legal and ethical purpose." The piper-voices repository: MIT`,
  note,
});

/** @type {Record<string, {file: string, url: string, title: string, author: string, licence: string, note: string}>} */
export const SOURCES = {
  // ---- guns: one firearm per weapon, each recorded by the person who fired it ----
  ar15: fs(427596, 'michorvath', 'AR15 rifle shot', 'KR-7 assault rifle'),
  saiga308: fs(696023, 'areniporgen', 'Izhmash Saiga MK-106.wav', 'Warden-H battle rifle (.308, recorded close, outdoors)'),
  mp5: fs(201671, 'Franki-01234', 'MP5 submachine gun down the street.aif', 'Vesper-9 sub-machine gun (live blanks, recorded for a film)'),
  mossberg: fs(159710, 'AnthonyChan0', 'Mossberg 500A - 1 shot and pump', 'Hammer-12 shotgun (12 gauge, woodland)'),
  sako: fs(452154, 'bananplyte', 'Rifle Shots', 'Longbow .338 sniper rifle (Sako 85 hunting rifle)'),
  bmg50: fs(668071, 'ajhartman42295', '50 cal shot.wav', 'Longbow .338: the blast layer (.50 BMG at an outdoor range)'),
  hk53: fs(725696, 'areniporgen', 'Heckler & Koch HK53', 'Bulwark light machine gun (5.56 full auto, recorded close)'),
  m9mm: fs(427592, 'michorvath', '9mm pistol shot', 'P9 pistol'),
  mag357: fs(49512, 'Jon285', '357Mag.wav', 'Judge .44 revolver (.357 Magnum revolver, six rounds)'),
  // ---- hit feedback ----
  anvil1: fs(270589, 'michorvath', 'Anvil Hit 1', 'headshot ring'),
  anvil2: fs(270588, 'michorvath', 'Anvil Hit 2', 'headshot ring'),
  bulletPing: fs(351371, 'wilhellboy', 'HeavyBulletPing.mp3', 'headshot ring (pots struck to sound like a round off armour)'),
  glock: fs(348924, 'cabled_mess', 'Glockenspiel_46_f4_04', 'kill confirm tone, level-up and stinger bells'),
  punchMed0: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_medium_000.ogg'),
  punchMed1: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_medium_001.ogg'),
  punchMed2: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_medium_002.ogg'),
  punchMed3: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_medium_003.ogg'),
  punchHeavy0: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_heavy_000.ogg'),
  punchHeavy1: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_heavy_001.ogg'),
  softHeavy0: kenney('impact-sounds', 'Impact Sounds', 'impactSoft_heavy_000.ogg'),
  softHeavy1: kenney('impact-sounds', 'Impact Sounds', 'impactSoft_heavy_001.ogg'),
  metalLight0: kenney('impact-sounds', 'Impact Sounds', 'impactMetal_light_000.ogg'),
  metalLight1: kenney('impact-sounds', 'Impact Sounds', 'impactMetal_light_001.ogg'),
  // ---- stingers ----
  riser: fs(244249, 'soramoosic', 'impact riser 01', 'match start: the rise'),
  hardHit: fs(328448, 'Vendarro', 'Hard Cinematic Hit', 'match start and victory: the hit'),
  braam: fs(647712, 'unfa', 'Braam', 'match start and defeat: the low brass'),
  dramaticHit: fs(222517, 'qubodup', 'Dramatic Hit', 'victory: cymbal and bass hit (itself made from CC0 sounds by LloydEvans09 and snakebarney)'),
  lowImpact: fs(408141, 'Jofae', 'Cinematic Low Pitch Impact', 'defeat: the low impact'),
  // ---- the knife (each page read 2026-11-22: CC0 1.0 and nothing else) ----
  fleshStabs: fs(635049, 'sillygrizzlies', 'Flesh Stabs and Slashes 2', 'knife flesh hit: a watermelon stabbed with a butter knife'),
  melonStab: fs(411743, 'neilsher', 'Knife Stab.wav', 'knife flesh hit: the body of the blow (a knife into a melon)'),
  cableSwoosh: fs(507466, 'Danjocross', 'Clean fast Swoosh.aiff', 'knife swing and miss (a cable swung past the microphone)'),
  whipWoosh: fs(389590, 'Jofae', 'Swing Woosh', 'knife swing and miss (a bullwhip swung through the air)'),
  bambooSwosh: fs(60024, 'qubodup', 'swosh swinging sword 37.flac', 'knife swing and miss (a bamboo stick swung)'),
  schwing: fs(524215, 'magnuswaker', 'Schwing 1', 'knife kill: two large knives scraped together'),
  unsheath: fs(466216, 'Harrisando', 'UnsheathingSmallKnife.wav', 'knife kill: a butter knife drawn along a fork'),
  // ---- the sidearms' reloads (each page read 2026-11-22: CC0 1.0 and nothing else) ----
  g17mag: fs(842729, 'Stoniac', 'Glock17_Magazine', "P9 magazine out and in (a Glock 17's magazine in and out of its well)"),
  g17slide: fs(842731, 'Stoniac', 'Glock17_Slide', "P9 slide released home (a Glock 17's slide racked and released)"),
  g17handling: fs(880542, 'Benthran', 'Pistol - Glock 17 Handling', 'P9 magazine out (a Glock 17 ejected, reloaded, dry fired, cocked)'),
  revReload: fs(722902, 'tkane0512', 'Revolver Reload Break 2', 'Judge .44 cylinder open, rounds in, cylinder shut (a revolver reload: break, speed loader, close)'),
  revHandling: fs(475421, 'o_ciz', 'Revolver reloading_1(gun, pistol, weapon, metal).wav', 'Judge .44 ejector rod, second takes of the cylinder open and shut'),
  propRevolver: fs(177863, 'Dredile', 'Clean Revolver Reload', 'Judge .44 rounds in (a prop revolver and loose casings)'),
  casingsTile: fs(318964, 'GryffDavid', 'Bouncing Shell Casings (Various Sizes)', 'Judge .44 empties falling (range casings bouncing on a tiled floor)'),
  casingsConcrete: fs(210102, 'GrayJoy', 'Brass bullet shell casing drop onto concrete, multiple takes', 'Judge .44 empties falling (brass dropped on concrete)'),
  // ---- interface ----
  uiTick1: kenney('interface-sounds', 'Interface Sounds', 'tick_001.ogg'),
  uiTick2: kenney('interface-sounds', 'Interface Sounds', 'tick_002.ogg'),
  uiSelect1: kenney('interface-sounds', 'Interface Sounds', 'select_001.ogg'),
  uiSelect2: kenney('interface-sounds', 'Interface Sounds', 'select_002.ogg'),
  uiBack2: kenney('interface-sounds', 'Interface Sounds', 'back_002.ogg'),
  uiBack4: kenney('interface-sounds', 'Interface Sounds', 'back_004.ogg'),
  uiConfirm3: kenney('interface-sounds', 'Interface Sounds', 'confirmation_003.ogg'),
  uiConfirm2: kenney('interface-sounds', 'Interface Sounds', 'confirmation_002.ogg'),
  uiError4: kenney('interface-sounds', 'Interface Sounds', 'error_004.ogg'),
  uiError3: kenney('interface-sounds', 'Interface Sounds', 'error_003.ogg'),
  uiToggle1: kenney('interface-sounds', 'Interface Sounds', 'toggle_001.ogg'),
  uiToggle2: kenney('interface-sounds', 'Interface Sounds', 'toggle_002.ogg'),
  // ---- the voices (streaks, 2026-11-29): synthesised offline by Piper (tools/sfx/voices.py) ----
  // Each model card read on its page: the dataset's licence "public domain", recorded for LibriVox (or
  // LJ Speech, itself LibriVox readings); kristin "Trained from scratch", john "Finetuned from Kristin",
  // ljspeech "Trained from scratch"; the voices' author (brycebeattie.com/files/tts/): "public domain ...
  // Feel free to use these for any legal and ethical purpose". No voice fine-tuned from lessac (its
  // Blizzard 2013 licence is research only) or trained on a non-commercial corpus is used.
  piperKristin: piper('kristin', 'medium', 'Kristin (US English, female)', 'Trained from scratch on medium quality settings for 2000 epochs ... All recordings came from LibriVox.org.', 'the announcer: every voiced medal and streak word'),
  piperJohn: piper('john', 'medium', 'John (US English, male)', 'Finetuned from Kristin (above) on medium quality settings for an additional 600 epochs ... All recordings came from LibriVox.org.', 'barks, voice a (over the radio)'),
  piperLJSpeech: piper('ljspeech', 'high', 'LJ Speech (US English, female)', 'Trained from scratch for 1000 epochs on medium quality settings using the LJ Speech dataset', 'barks, voice b (over the radio); the LJ Speech page (https://keithito.com/LJ-Speech-Dataset/): "This dataset is in the public domain in the US ... There are no restrictions on its use."'),
};
