// Every recording the sample pipeline uses: where it came from, who made it and its licence.
// Each licence was read on the source page itself (2026-11-21): every freesound page names
// CC0 1.0 and nothing else; both Kenney pages say "Creative Commons CC0", as does the License.txt
// inside each pack. The freesound files are the site's high-quality previews (Ogg Vorbis, up to
// 192 kbps) of the CC0 originals: downloading an original needs a signed-in account.
//
// `file` is relative to the sources directory given to build.mjs (kept outside the repo:
// downloads are untrusted data, and only processed outputs are committed).

import { FOLEY_SOURCES } from './foley.mjs';
// ---- the announcer's voice lines (voice.mjs, rec-voice 2026-12-07) ----
import { VOICE_SOURCES } from './voice.mjs';
// ---- end ----
// ---- the board's interface sounds (boardUi.mjs, rec-board-ui 2026-12-07): every take is CC0 ----
import { UI_BOARD_SOURCES } from './boardUi.mjs';
// ---- end ----
// ---- the alert layer in one voice (kenney.mjs, wave 14): every take is CC0 ----
import { KENNEY_SOURCES } from './kenney.mjs';
// ---- end ----

const CC0 = 'CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/)';
const fs = (id, user, title, note) => ({
  file: `fs-${id}/preview-hq.ogg`,
  url: `https://freesound.org/people/${user}/sounds/${id}/`,
  title,
  author: user,
  licence: CC0,
  note,
});
/**
 * The licence line every freesound page of the freesound blocks shows under "Creative Commons 0"
 * (each page read on the page itself).
 */
const FS_CC0_QUOTE = 'You can copy, modify, distribute and perform the sound, even for commercial purposes, all without the need of asking permission to the author.';
/**
 * A freesound recording whose licence line carries the page's own wording: the guns' block has no
 * quote column of its own, so the wording goes into the licence line itself (the world block's
 * rule, and the announcer's: a credit that shows what the page says).
 */
const fsq = (id, user, uid, title, note) => ({
  ...fs(id, user, title, note),
  licence: `${CC0} (page: "Creative Commons 0"): "${FS_CC0_QUOTE}"`,
  quote: FS_CC0_QUOTE,
  get: `https://cdn.freesound.org/previews/${Math.floor(id / 1000)}/${id}_${uid}-hq.ogg`,
});
const kenney = (pack, packTitle, name, note = '') => ({
  file: `kenney-${pack}/Audio/${name}`,
  url: `https://kenney.nl/assets/${pack}`,
  title: `${packTitle}: ${name}`,
  author: 'Kenney (kenney.nl)',
  licence: CC0,
  note,
});

// ---- rec-world: the world, impacts, body and ambience (tools/sfx/world.mjs) ----
/** Kenney's Impact Sounds License.txt, under "License: (Creative Commons Zero, CC0)" (read 2026-11-30). */
const KENNEY_CC0_QUOTE = 'This content is free to use in personal, educational and commercial projects.';
/**
 * A freesound recording of the rec-world block: its page, its licence quoted from the page, and `get`, the
 * site's HQ preview that tools/sfx/fetch.mjs downloads (`uid`: the uploader's number in that address).
 */
const wfs = (id, user, uid, title, note) => ({
  ...fs(id, user, title, note),
  quote: FS_CC0_QUOTE,
  get: `https://cdn.freesound.org/previews/${Math.floor(id / 1000)}/${id}_${uid}-hq.ogg`,
});
/**
 * A freesound recording of the Graveyard block (tools/sfx/graveyard.mjs): like wfs but with no
 * `get`, so fetch.mjs reads the preview address from the page itself (and stops unless the page
 * names CC0 1.0 alone); the page's licence wording is quoted here.
 */
const zfs = (id, user, title, note) => ({ ...fs(id, user, title, note), quote: FS_CC0_QUOTE });
/** A file of Kenney's Impact Sounds (fetch.mjs downloads the pack). */
const wkenney = (name, note) => ({ ...kenney('impact-sounds', 'Impact Sounds', name, note), quote: KENNEY_CC0_QUOTE, get: 'kenney:impact-sounds' });
// ---- end rec-world ----

/** @type {Record<string, {file: string, url: string, title: string, author: string, licence: string, note: string, quote?: string, get?: string}>} */
export const SOURCES = {
  // ---- guns: one firearm per weapon, each recorded by the person who fired it ----
  ar15: fs(427596, 'michorvath', 'AR15 rifle shot', 'KR-7 assault rifle'),
  saiga308: fs(696023, 'areniporgen', 'Izhmash Saiga MK-106.wav', 'Warden-H battle rifle and Meridian .300 marksman rifle (a .308 take, recorded close, outdoors; cut two ways)'),
  mp5: fs(201671, 'Franki-01234', 'MP5 submachine gun down the street.aif', 'Vesper-9 sub-machine gun (live blanks, recorded for a film)'),
  mossberg: fs(159710, 'AnthonyChan0', 'Mossberg 500A - 1 shot and pump', 'Hammer-12 shotgun (12 gauge, woodland)'),
  saiga12k: fs(569309, 'Kobrakon47', 'Saiga 12k Gunshot(12ga)', 'Cinder-12 semi-automatic shotgun (12 gauge, one round a take)'),
  sako: fs(452154, 'bananplyte', 'Rifle Shots', 'Longbow .338 sniper rifle (Sako 85 hunting rifle)'),
  bmg50: fs(668071, 'ajhartman42295', '50 cal shot.wav', 'Longbow .338: the blast layer (.50 BMG at an outdoor range)'),
  hk53: fs(725696, 'areniporgen', 'Heckler & Koch HK53', 'Bulwark light machine gun (5.56 full auto, recorded close)'),
  m9mm: fs(427592, 'michorvath', '9mm pistol shot', 'P9 pistol'),
  // The Mantis .45 (freesound 734062, read on its page on 2026-12-30: the page names CC0 1.0 and
  // nothing else, and the wording it shows under "Creative Commons 0" is quoted in the licence
  // line above). A Heckler & Koch USP fired once, close, outdoors: the machine pistol's round.
  usp45: fsq(734062, 'areniporgen', 15072041, 'Heckler & Koch USP45', 'Mantis .45 machine pistol (a .45 ACP pistol, one round, recorded close outdoors)'),
  // The Hydra RPG launcher (freesound 249298, read on its page: CC0 1.0 and nothing else, quoted
  // in the licence line above): an RPG launcher fired three times, recorded at a medium exterior
  // distance. Three firings, three takes.
  rpgLauncher: fsq(249298, 'klangfabrik', 181941, 'rpg launcher three shots.wav', 'Hydra RPG launcher (three medium-distance exterior firings)'),
  // ElevenLabs Sound Effects (owner-supplied candidates, evaluated 2026-12-23, ds294): the distant
  // launcher shot and the ammo-box landing are the two that cleared measurement; the close shot, the
  // tier-reward tone and the boss-spawn drone were rejected (see world.mjs/foley.mjs notes).
  elHydraDistant: {
    file: 'hydra-rocket-launcher-distant-shot.wav',
    url: 'ElevenLabs Sound Effects (generated 2026-12-23)',
    title: 'Rocket launcher shot, distant',
    author: 'ElevenLabs Sound Effects',
    licence: 'ElevenLabs Sound Effects, commercial plan, generated 2026-12-23',
    note: 'distant:hydra variant 4: a distant launcher shot, cut and darkened like its siblings',
  },
  elAmmoLand: {
    file: 'zombie-ammo-drop-landing.wav',
    url: 'ElevenLabs Sound Effects (generated 2026-12-23)',
    title: 'Ammo box landing',
    author: 'ElevenLabs Sound Effects',
    licence: 'ElevenLabs Sound Effects, commercial plan, generated 2026-12-23',
    note: 'ammo:land: an ammo box thudding onto the ground, its rounds settling after',
  },
  mag357: fs(49512, 'Jon285', '357Mag.wav', 'Judge .44 revolver (.357 Magnum revolver, six rounds)'),
  // ---- hit feedback ----
  anvil1: fs(270589, 'michorvath', 'Anvil Hit 1', 'headshot ring'),
  anvil2: fs(270588, 'michorvath', 'Anvil Hit 2', 'headshot ring'),
  bulletPing: fs(351371, 'wilhellboy', 'HeavyBulletPing.mp3', 'headshot ring (pots struck to sound like a round off armour)'),
  // The kill (killsound, 2026-11-30: the owner's pick). VSCO-2 CE's repository LICENSE (read
  // 2026-11-30) is the CC0 1.0 Universal deed; its Readme.txt asks for credit and that the samples
  // are not sold as they are: requests, not conditions, under CC0.
  vscoTriangle: {
    file: 'vsco2ce/Percussion/Triangle6-HitFM_v2_rr1_Sum.wav',
    url: 'https://github.com/sgossner/VSCO-2-CE/blob/master/Percussion/Triangle6-HitFM_v2_rr1_Sum.wav',
    get: 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/Percussion/Triangle6-HitFM_v2_rr1_Sum.wav',
    title: 'VSCO 2: Community Edition, Triangle6-HitFM_v2_rr1_Sum.wav',
    author: 'Versilian Studios (Sam Gossner) and Ivy Audio (Simon Dalzell)',
    licence: `${CC0}: the repository's LICENSE is "CC0 1.0 Universal"`,
    note: 'the kill: a triangle, fully muted, hit hard (VSCO 2: CE, http://vis.versilstudios.net/vsco-community.html)',
  },
  // The kill's siblings (the audio variants wave): the same Triangle6 fully-muted hard hit, the other
  // round-robin and the other version. Measured raw (tools/sfx lib decode + analysis describe):
  // v2_rr2 peaks -22.8 dBFS, centroid 10180 Hz; v1_rr1 peaks -29.0 dBFS, centroid 9491 Hz (the
  // current v2_rr1: -19.1 dBFS, 9667 Hz) - one family, three strikes. v1_rr2 is registered spare
  // (NOT CUT: -26.0 dBFS, 7874 Hz, the darkest of the four) in case a take is ever replaced.
  vscoTriangleRr2: {
    file: 'vsco2ce/Percussion/Triangle6-HitFM_v2_rr2_Sum.wav',
    url: 'https://github.com/sgossner/VSCO-2-CE/blob/master/Percussion/Triangle6-HitFM_v2_rr2_Sum.wav',
    get: 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/Percussion/Triangle6-HitFM_v2_rr2_Sum.wav',
    title: 'VSCO 2: Community Edition, Triangle6-HitFM_v2_rr2_Sum.wav',
    author: 'Versilian Studios (Sam Gossner) and Ivy Audio (Simon Dalzell)',
    licence: `${CC0}: the repository's LICENSE is "CC0 1.0 Universal"`,
    note: 'the kill variant 2: the same fully muted triangle, hit hard, second round-robin strike (VSCO 2: CE)',
  },
  vscoTriangleV1: {
    file: 'vsco2ce/Percussion/Triangle6-HitFM_v1_rr1_Sum.wav',
    url: 'https://github.com/sgossner/VSCO-2-CE/blob/master/Percussion/Triangle6-HitFM_v1_rr1_Sum.wav',
    get: 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/Percussion/Triangle6-HitFM_v1_rr1_Sum.wav',
    title: 'VSCO 2: Community Edition, Triangle6-HitFM_v1_rr1_Sum.wav',
    author: 'Versilian Studios (Sam Gossner) and Ivy Audio (Simon Dalzell)',
    licence: `${CC0}: the repository's LICENSE is "CC0 1.0 Universal"`,
    note: 'the kill variant 3: the same fully muted triangle, hit hard, version 1 first strike (VSCO 2: CE)',
  },
  vscoTriangleV1Rr2: {
    file: 'vsco2ce/Percussion/Triangle6-HitFM_v1_rr2_Sum.wav',
    url: 'https://github.com/sgossner/VSCO-2-CE/blob/master/Percussion/Triangle6-HitFM_v1_rr2_Sum.wav',
    get: 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/Percussion/Triangle6-HitFM_v1_rr2_Sum.wav',
    title: 'VSCO 2: Community Edition, Triangle6-HitFM_v1_rr2_Sum.wav',
    author: 'Versilian Studios (Sam Gossner) and Ivy Audio (Simon Dalzell)',
    licence: `${CC0}: the repository's LICENSE is "CC0 1.0 Universal"`,
    note: 'NOT CUT (spare): the kill family\'s fourth strike, version 1 second round-robin (VSCO 2: CE)',
  },
  // The drop confirm's wooden strike (the audio variants wave): a clave hit, measured against the
  // current sparkLight (Kenney impactMetal_light_001) - processed through the recipe's own chain
  // both sit at ~2450 Hz centroid (claves 2434 Hz, sparkLight 2451 Hz), the claves in the high
  // band (0.72 of energy) like the metal tick (0.80), a little longer to -40 dB (155 ms against
  // 105 ms). The brake drum measured darker and far longer (1943 Hz, -40 dB at 205 ms, mid band
  // 0.71) and was rejected (tools/sfx/recipes.mjs hit:confirm).
  vscoClaves: {
    file: 'vsco2ce/Percussion/Claves1_Hit_v2_rr1_Sum.wav',
    url: 'https://github.com/sgossner/VSCO-2-CE/blob/master/Percussion/Claves1_Hit_v2_rr1_Sum.wav',
    get: 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/Percussion/Claves1_Hit_v2_rr1_Sum.wav',
    title: 'VSCO 2: Community Edition, Claves1_Hit_v2_rr1_Sum.wav',
    author: 'Versilian Studios (Sam Gossner) and Ivy Audio (Simon Dalzell)',
    licence: `${CC0}: the repository's LICENSE is "CC0 1.0 Universal"`,
    note: 'the drop confirm variant 1: claves struck - a dry wooden tick at the metal ping\'s own pitch (VSCO 2: CE)',
  },
  punchMed0: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_medium_000.ogg', 'the hit marker: a punch'),
  punchMed1: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_medium_001.ogg', 'the hit marker: a punch'),
  punchMed2: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_medium_002.ogg', 'the hit marker: a punch'),
  punchMed3: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_medium_003.ogg', 'the hit marker: a punch'),
  punchHeavy0: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_heavy_000.ogg', 'the hit marker: a heavier punch'),
  punchHeavy1: kenney('impact-sounds', 'Impact Sounds', 'impactPunch_heavy_001.ogg', 'the hit marker: a heavier punch'),
  softHeavy0: kenney('impact-sounds', 'Impact Sounds', 'impactSoft_heavy_000.ogg', 'the announcements: the body under the bad news'),
  softHeavy1: kenney('impact-sounds', 'Impact Sounds', 'impactSoft_heavy_001.ogg', 'the world: a soft thud'),
  metalLight0: kenney('impact-sounds', 'Impact Sounds', 'impactMetal_light_000.ogg', 'the announcements: the tick a radio makes when it keys up'),
  woodTock: wkenney('impactWood_medium_000.ogg', 'the countdown\'s clock: a wooden knock (Kenney Impact Sounds)'),
  metalLight1: kenney('impact-sounds', 'Impact Sounds', 'impactMetal_light_001.ogg', 'the headshot ring: a metal tick on its edge'),
  // ---- the metal family that replaced the glockenspiel (wave 14: the celesta left the game) ----
  sparkMedium: kenney('impact-sounds', 'Impact Sounds', 'impactMetal_medium_001.ogg', 'the alerts: a metal hit'),
  // The drop confirm's darker siblings (the audio variants wave): the medium metal hits either side
  // of sparkMedium. Through the recipe's chain they measure 1275 Hz (medium_000, -40 dB at 110 ms)
  // and 1093 Hz (medium_002, -40 dB at 55 ms) against the current tick's 2451 Hz - the confirm
  // falling darker as it repeats is the variation, the bright strike is variant 1 (vscoClaves).
  metalMedium0: kenney('impact-sounds', 'Impact Sounds', 'impactMetal_medium_000.ogg', 'the drop confirm variant 2: a medium metal hit'),
  metalMedium2: kenney('impact-sounds', 'Impact Sounds', 'impactMetal_medium_002.ogg', 'the drop confirm variant 3: a short medium metal hit'),
  sparkHeavy: kenney('impact-sounds', 'Impact Sounds', 'impactMetal_heavy_001.ogg', 'the alerts: a heavy metal hit'),
  pingTin: kenney('impact-sounds', 'Impact Sounds', 'impactTin_medium_001.ogg', 'the alerts: a small metal ping'),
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
  uiTick1: kenney('interface-sounds', 'Interface Sounds', 'tick_001.ogg', 'the interface: a tick'),
  uiTick2: kenney('interface-sounds', 'Interface Sounds', 'tick_002.ogg', 'the interface: a tick'),
  uiSelect1: kenney('interface-sounds', 'Interface Sounds', 'select_001.ogg', 'the interface: a click'),
  uiSelect2: kenney('interface-sounds', 'Interface Sounds', 'select_002.ogg', 'the interface: a click'),
  uiBack2: kenney('interface-sounds', 'Interface Sounds', 'back_002.ogg', 'the interface: back'),
  uiBack4: kenney('interface-sounds', 'Interface Sounds', 'back_004.ogg', 'the interface: back'),
  uiConfirm3: kenney('interface-sounds', 'Interface Sounds', 'confirmation_003.ogg', 'the interface: confirm'),
  uiConfirm2: kenney('interface-sounds', 'Interface Sounds', 'confirmation_002.ogg', 'the interface: confirm'),
  uiError4: kenney('interface-sounds', 'Interface Sounds', 'error_004.ogg', 'the interface: an error'),
  uiError3: kenney('interface-sounds', 'Interface Sounds', 'error_003.ogg', 'the interface: an error'),
  uiToggle1: kenney('interface-sounds', 'Interface Sounds', 'toggle_001.ogg', 'the interface: a toggle'),
  uiToggle2: kenney('interface-sounds', 'Interface Sounds', 'toggle_002.ogg', 'the interface: a toggle'),
  uiToggle3: kenney('interface-sounds', 'Interface Sounds', 'toggle_003.ogg', 'the interface: a toggle'),
  uiToggle4: kenney('interface-sounds', 'Interface Sounds', 'toggle_004.ogg', 'the interface: a toggle'),
  uiTick4: kenney('interface-sounds', 'Interface Sounds', 'tick_004.ogg', 'the interface: a tick'),
  uiSelect3: kenney('interface-sounds', 'Interface Sounds', 'select_003.ogg', 'the interface: a click'),
  uiSelect4: kenney('interface-sounds', 'Interface Sounds', 'select_004.ogg', 'the interface: a click'),
  uiBack1: kenney('interface-sounds', 'Interface Sounds', 'back_001.ogg', 'the interface: back'),
  uiBack3: kenney('interface-sounds', 'Interface Sounds', 'back_003.ogg', 'the interface: back'),
  uiConfirm1: kenney('interface-sounds', 'Interface Sounds', 'confirmation_001.ogg', 'the interface: confirm'),
  uiConfirm4: kenney('interface-sounds', 'Interface Sounds', 'confirmation_004.ogg', 'the interface: confirm'),
  uiError1: kenney('interface-sounds', 'Interface Sounds', 'error_001.ogg', 'the interface: an error'),
  uiError2: kenney('interface-sounds', 'Interface Sounds', 'error_002.ogg', 'the interface: an error'),
  // ---- the weapon handling and movement foley (foley.mjs, rec-foley 2026-11-30) ----
  ...FOLEY_SOURCES,
  // ---- the announcer's voice lines (voice.mjs, rec-voice 2026-12-07): three of the five sources are CC BY ----
  ...VOICE_SOURCES,
  // ---- the alert layer in one voice (kenney.mjs, wave 14): every take is CC0 1.0 ----
  ...KENNEY_SOURCES,
  // ---- the board's interface sounds (boardUi.mjs, rec-board-ui 2026-12-07): every take is CC0 1.0 ----
  ...UI_BOARD_SOURCES,
  // ---- rec-world: the world, impacts, body and ambience (each page read 2026-11-30: CC0 1.0 and nothing else) ----
  // ---- DS295: the owner's ElevenLabs emitter alternates (commercial account, generated
  // 2026-12-23; raw files in the elevenlabs-2026-12-23 archive outside the repo, named at the
  // sources root). Measured by DS293; emit-fire-2 rejected (rumble and pops, not crackle) and
  // deliberately absent here.
  elAc2: { file: 'emit-ac-2.wav', url: 'ElevenLabs Sound Effects (commercial account)', title: 'emit-ac-2.wav (ElevenLabs generation)', author: 'ElevenLabs Sound Effects (commercial account)', licence: 'ElevenLabs Sound Effects (commercial account), generated 2026-12-23', note: 'emit:ac variant 2: an air-conditioning unit hum' },
  elAc3: { file: 'emit-ac-3.wav', url: 'ElevenLabs Sound Effects (commercial account)', title: 'emit-ac-3.wav (ElevenLabs generation)', author: 'ElevenLabs Sound Effects (commercial account)', licence: 'ElevenLabs Sound Effects (commercial account), generated 2026-12-23', note: 'emit:ac variant 3: an air-conditioning unit hum' },
  elGen2: { file: 'emit-generator-2.wav', url: 'ElevenLabs Sound Effects (commercial account)', title: 'emit-generator-2.wav (ElevenLabs generation)', author: 'ElevenLabs Sound Effects (commercial account)', licence: 'ElevenLabs Sound Effects (commercial account), generated 2026-12-23', note: 'emit:generator variant 2: a running generator' },
  elGen3: { file: 'emit-generator-3.wav', url: 'ElevenLabs Sound Effects (commercial account)', title: 'emit-generator-3.wav (ElevenLabs generation)', author: 'ElevenLabs Sound Effects (commercial account)', licence: 'ElevenLabs Sound Effects (commercial account), generated 2026-12-23', note: 'emit:generator variant 3: a running generator' },
  elFire3: { file: 'emit-fire-3.wav', url: 'ElevenLabs Sound Effects (commercial account)', title: 'emit-fire-3.wav (ElevenLabs generation)', author: 'ElevenLabs Sound Effects (commercial account)', licence: 'ElevenLabs Sound Effects (commercial account), generated 2026-12-23', note: 'emit:fire variant 2: a fire crackling (the weakest accept: a hiss swell repeats)' },
  acUnit: wfs(192240, 'Ligidium', 3276562, 'Air Conditioning Unit 2.wav', 'emit:ac: an outdoor air-conditioning unit'),
  bagWall: wfs(235451, 'jcdecha', 3843719, 'Body_Hit_Coat_Against_Wall.wav', 'hit:taken: a body or cloth bag hitting a wall'),
  brassConcrete: wfs(210102, 'GrayJoy', 3278936, 'Brass bullet shell casing drop onto concrete, multiple takes', 'shell:*:hard: brass casings dropped onto concrete, many takes'),
  breathSport: wfs(434828, 'florianreichelt', 6253486, 'intense and very intimate breathing after sport', 'breath: intense breathing after sport, close and clean'),
  casing30Desk: wfs(205126, 'Danwardvs', 3310361, '.30 Shell Bouncing', 'shell:*:wood: a .30 carbine case dropped onto a wooden desk'),
  casing30Range: wfs(460859, 'MPierluissi', 4986614, 'BLLTShel_30CAL BULLET DROP_MP.wav', 'shell:*:metal: a .30 calibre case dropped at a range, ringing'),
  casingsConcrete2: wfs(834236, 'barryshamir', 14047045, 'Bullet casings falling', 'shell:*:hard: empty casings dropped on a concrete floor'),
  cherryBomb: wfs(870713, 'CHallSmith', 18412227, 'Cherry Bomb Explodes, Normal Speed', 'explosion:flash: a cherry bomb set off in an empty street'),
  clothThud: wfs(496187, 'JonasTisell', 3910073, 'Light Body thud (on clothing)', 'impact:flesh: a light body thud on clothing'),
  crowHooded: wfs(741366, 'Mish7913', 16104671, 'Hooded Crow: Cawing', 'amb:crow: a hooded crow cawing'),
  desertGrass: wfs(146436, 'felix.blume', 1661766, 'Dry grass rustling in the wind, in the desert of Chile.', 'amb:desert: dry grass rustling in the wind, Atacama desert'),
  dieselGen: wfs(606933, 'Garuda1982', 2061858, 'large diesel emergency generator is running', 'emit:generator: a large diesel emergency generator running'),
  dist9mm: wfs(377789, 'johanwestling', 4817223, 'gun_9mm_15m_in_front_m10.wav', 'distant:vesper, p9 and judge: a 9 mm pistol on an outdoor range, 15 m from the recorder'),
  distAr15: wfs(427597, 'michorvath', 3094998, 'AR15 rifle shot from 50 yards away', 'distant:kr7 and bulwark: an AR-15 fired and recorded about 50 yards away'),
  distHunt: wfs(842326, 'iainmccurdy', 3655844, 'Distant Gunfire', 'distant:longbow: two shots of distant gunfire, a boar hunt in Provence'),
  distM110: wfs(815476, 'qubodup', 71257, 'Sniper Shot Echoey', 'distant:warden: an M110 (7.62 NATO) at a sniper competition, its echo (US Army footage, public domain)'),
  distShotguns: wfs(435411, 'moosegravy', 6138164, 'Side by side multiple shooters.wav', 'distant:hammer: shotguns at a pheasant shoot, from various shooters at varying distances'),
  // ---- the far reports' second pool (2026-12-29: the owner: "many of them are repeatative and boring") ----
  // The five recordings above carried nine far reports between them, so a match heard the same two takes
  // again and again. These fourteen are a second pool: each one's page names CC0 1.0 and nothing else
  // (read on the page on 2026-12-29), and most of them hold several shots, so each far report can take
  // a different one.
  distRange9mm: wfs(377786, 'johanwestling', 4817223, 'gun_.22mm_7.5mm_9mm_close_single_shots_m10.wav', 'distant:vesper, p9 and judge: the 9 mm range session\'s other single shots'),
  distPistolMid: wfs(675649, 'craigsmith', 2524442, 'S19-17 Exterior pistol shots; medium distance.wav', 'distant:p9 and judge: exterior pistol shots at a medium distance'),
  distPistolSet: wfs(825955, 'MalikArsYasakani', 16860678, 'Pistol Shot Sounds', 'distant:vesper and judge: a set of pistol shots'),
  distPistolFar: wfs(385812, 'morganpurkis', 5937039, 'Single Distant Pistol Gunshot.wav', 'distant:vesper and p9: a single distant pistol gunshot'),
  distRifleNat: wfs(486063, 'craigsmith', 2524442, 'R12-09-Rifle Shots, Natural Reverb.wav', 'distant:kr7, warden and meridian: rifle shots with a natural reverb'),
  distRifleBoom: wfs(438579, 'craigsmith', 2524442, 'G35-14-Booming Rifle Blasts.wav', 'distant:warden, meridian and longbow: booming rifle blasts'),
  distSemi: wfs(421710, 'SuperPhat', 7542558, 'SemiAutoRifleShot.wav', 'distant:kr7, vesper and meridian: a semi-automatic rifle shot'),
  distGunShot: wfs(794816, 'Waqar.khan', 17087671, 'A_Gun_shot', 'distant:kr7: a gun shot'),
  distBurst: wfs(337242, 'adrilahan', 3221261, 'Distant Three Round Burst', 'distant:bulwark: a distant three round burst (the cadence of a machine gun)'),
  distShotgunWar: wfs(751279, 'Julien_Matthey', 1535323, 'JM_WEAPON_Shotgun 01 - Multiple shots (war scene ambience distant)', 'distant:hammer: a war scene\'s distant shotgun shots'),
  distVeryFar: wfs(431828, 'moosegravy', 6138164, 'Very distant shot.wav', 'distant:hammer and longbow: a very distant shot'),
  distWoods: wfs(274745, 'ameslynn', 3556036, 'Shots in the woods.wav', 'distant:kr7, warden, bulwark and meridian: shots in the woods'),
  distBigReverb: wfs(164668, 'deleted_user_2104797', 2104797, 'Gun_big_reverb 3.wav', 'distant:longbow and warden: a gunshot in a big reverb'),
  distGunFar1: wfs(384717, 'morganpurkis', 5937039, 'Distant Gunshot 1.wav', 'distant:meridian: a distant gunshot'),
  dogEcho: wfs(453433, 'kyles', 612689, 'dog barks far echo.flac', 'amb:dog: dog barks far off, with echo'),
  dogFar: wfs(440865, 'v23', 1751509, 'Angry big dog barking - Far [d15].wav', 'amb:dog: a big dog barking, 30-40 m away'),
  dynamiteFar: wfs(251401, 'felix.blume', 1661766, 'Dynamite explosion in the mountain', 'explosion:frag_far: dynamite blasting rock on a mountain road, its echoes'),
  fireAmb: wfs(508110, 'ahriik', 6657854, 'fire ambience, flames, crackles, pops, burning', 'emit:fire: a fire burning, crackles and pops'),
  firecrackerCity: wfs(609588, 'unfa', 1038806, 'Firecracker Explosion', 'explosion:flash: a firecracker in a concrete city street'),
  flagHighWind: wfs(451958, 'kyles', 612689, 'flag flaps back and forth between 2 flags in high wind on mountain good crisp fabric detail.flac', 'amb:flap: flags flapping in high wind on a mountain'),
  flagVillage: wfs(154794, 'felix.blume', 1661766, 'A flag flapping in the wind, at the small village of Assem Souk, in the High Atlas (Morocco).', 'amb:flap: a flag flapping in the wind, a village in the High Atlas'),
  flagWireMast: wfs(146272, 'felix.blume', 1661766, 'A flag flapping in the wind, the wire is knocking the metal mast, on the top of the chilean cliff.', 'amb:halyard: a flag\'s wire knocking a metal mast in the wind'),
  gaspRun: wfs(249925, 'launemax', 389377, 'gasp after a run', 'gasp: gasping into the microphone after a heavy run'),
  glassBreak: wfs(164462, 'martinimeniscus', 2320755, 'Glass Hit FF221.aif', 'impact:glass: a small glass hit and shattering'),
  glassClatter: wfs(828101, 'Wigglesworth', 6775466, 'Clatter of glass falling onto glass from a short distance, no shatter', 'impact:glass: glass falling onto glass'),
  gravelThrow: wfs(787857, 'Zeinel-2-and-Hope-sounds-3', 16746666, 'Gravel Throwing', 'impact:dirt and sand: gravel thrown on the ground'),
  gullCall: wfs(73497, 'nigelcoop', 1088850, 'Gull.wav', 'amb:gull: a single herring gull call'),
  gullPass: wfs(744592, 'genghisattenborough', 205108, 'Herring Gull passing over roof', 'amb:gull: a herring gull passing over a roof at night'),
  gullRoof: wfs(538016, 'Canardo55', 11982267, 'Herring Gull 1.wav', 'amb:gull: a herring gull calling from a rooftop'),
  gustCorridor: wfs(352421, 'joseph.larralde', 269279, 'wind_gust.aif', 'amb:gust: a wind gust from a corridor in a storm'),
  hallTone: wfs(399168, 'detringer', 5642097, 'Room tone: hall: empy space: elevator: heavy air.WAV', 'amb:room: room tone of an empty hall'),
  halyardClang: wfs(585388, 'Tomkin90', 11198131, 'Halyard', 'amb:halyard: halyards clanging on sailboats in the wind'),
  halyardsPort: wfs(538010, 'bruno.auzet', 11519060, 'halyards clattering port.wav', 'amb:halyard: halyards clattering on masts in a river port'),
  heartbeat: wfs(273150, 'michorvath', 3094998, 'Heart Beating', 'heartbeat: a steady heartbeat'),
  hull12Concrete: wfs(436070, 'rammbostein', 4174990, '12 Gauge Shell drop', 'shell:shotgun: an empty 12 gauge hull dropped on concrete'),
  hull12Garage: wfs(773860, 'MrGungus', 15468302, '12 guage shotgun shell drop', 'shell:shotgun: a 12 gauge hull dropped on a garage floor'),
  hull12Wood: wfs(620929, 'Metrolynn', 6493174, 'empty shotgun shells/casings hitting ground bouncing', 'shell:shotgun:wood: two empty shotgun hulls bouncing on a wood floor'),
  kImpGeneric1: wkenney('impactGeneric_light_001.ogg', 'impact:plaster: a light generic knock'),
  kImpGlass1: wkenney('impactGlass_light_001.ogg', 'impact:glass: glass struck lightly'),
  kImpGlass3: wkenney('impactGlass_light_003.ogg', 'impact:glass: glass struck lightly'),
  kImpMetalH1: wkenney('impactMetal_heavy_001.ogg', 'bounce:metal: heavy metal struck'),
  kImpMining0: wkenney('impactMining_000.ogg', 'impact:stone: a pick into rock'),
  kImpMining2: wkenney('impactMining_002.ogg', 'impact:stone: a pick into rock'),
  kImpMining4: wkenney('impactMining_004.ogg', 'impact:stone: a pick into rock'),
  kImpPlank1: wkenney('impactPlank_medium_001.ogg', 'impact:wood: a plank struck'),
  kImpPlate1: wkenney('impactPlate_light_001.ogg', 'impact:metal: a metal plate struck lightly'),
  kImpPunchH2: wkenney('impactPunch_heavy_002.ogg', 'impact:flesh: a heavy punch'),
  kImpPunchH3: wkenney('impactPunch_heavy_003.ogg', 'impact:flesh: a heavy punch'),
  kImpPunchH4: wkenney('impactPunch_heavy_004.ogg', 'impact:flesh: a heavy punch'),
  kImpSoft0: wkenney('impactSoft_medium_000.ogg', 'impact:soft: something soft struck'),
  kImpSoft1: wkenney('impactSoft_medium_001.ogg', 'impact:soft: something soft struck'),
  kImpSoftH0: wkenney('impactSoft_heavy_000.ogg', 'impact:soft: something soft struck hard'),
  kImpTin0: wkenney('impactTin_medium_000.ogg', 'shell:shotgun:metal: a tin struck'),
  kImpTin1: wkenney('impactTin_medium_001.ogg', 'shell:shotgun:metal: a tin struck'),
  kImpTin2: wkenney('impactTin_medium_002.ogg', 'shell:shotgun:metal: a tin struck'),
  kImpWood1: wkenney('impactWood_light_001.ogg', 'impact:wood: wood struck lightly'),
  landJump: wfs(572459, 'nhill2003', 7139862, 'jump_land.wav', 'land_thud: landing on the ground after a jump'),
  landSticks: wfs(364690, 'alegemaate', 2531187, 'Human Impact on Ground', 'land_thud: landing on the ground after a jump onto sticks'),
  marinaWind: wfs(360633, 'Pfannkuchn', 627541, 'Stronger wind at a marina, rattling at masts and rigging of the yachts.', 'amb:wind: stronger wind at a marina, masts and rigging rattling'),
  metalDirt: wfs(640204, '7of9Designs', 12131847, 'Heavy Metal Thud on Ground', 'bounce:soft: a heavy metal object hitting dirt'),
  metalFoley: wfs(182263, 'martian', 84709, 'Foley bullet hit metal 02.wav', 'impact:metal: foley of bullets hitting metal'),
  metalGarage: wfs(874472, 'loganzsound', 16682330, 'Metal Drop in Garage', 'bounce:metal: metal dropped in a garage, bouncing and rolling'),
  mooringRope: wfs(145721, 'Rmutt', 981371, 'Mooring Rope.wav', 'amb:creak: a ferry\'s mooring rope creaking on its cleat, San Francisco Bay'),
  pebbles: wfs(734669, 'Vrymaa', 13973196, 'Stone - Throwing pebbles', 'impact:stone: little stones thrown on pebbles'),
  plateHammer: wfs(784157, 'loganzsound', 16682330, 'Metal Plate Hit 6', 'impact:metal: a thick metal plate struck with a small hammer'),
  ricoDesert: wfs(523404, 'C-V', 8956746, '22 caliber gunfire with ricochet.wav', 'whizz: a .22 semi-automatic with ricochets, recorded in the desert (the bullets\' whine)'),
  ricoSet: wfs(148840, 'cedarstudios', 2676248, 'ricochet.mp3', 'ricochet: .22 ricochets, separated from the shots'),
  roadFlare: wfs(348766, 'frankelmedico', 299928, 'ROAD FLARE.wav', 'explosion:smoke: a road flare igniting and burning'),
  rockDirt1: wfs(319222, 'worthahep88', 3443504, 'Single Rock hit Dirt.wav', 'impact:dirt: a rock hitting dirt'),
  rockDirt2: wfs(319229, 'worthahep88', 3443504, 'Single Rock hit dirt 2.wav', 'impact:dirt and sand: a rock hitting dirt'),
  rockWood1: wfs(319226, 'worthahep88', 3443504, 'Single rock hitting wood.wav', 'impact:wood: a rock hitting wood'),
  rockWood2: wfs(319228, 'worthahep88', 3443504, 'Single Rock hitting wood 2.wav', 'impact:wood: a rock hitting wood'),
  rockWood4: wfs(319227, 'worthahep88', 3443504, 'Single Rock hitting wood 4.wav', 'impact:wood: a rock hitting wood'),
  sandWall: wfs(340307, 'The_Sean_', 4724636, 'OsVaDuThDustThrowThud.wav', 'impact:plaster and sand: sand thrown at a wall'),
  shipBell: wfs(353233, 'Sojan', 5477651, 'Ship Bell Single Ring', 'amb:buoy: one ring of a small ship bell, dulled for distance'),
  shutterWind: wfs(468209, 'markdmurray', 9931663, 'Wind Howling and whistling and banging louder.wav', 'amb:shutter: a window shutter banging in a howling wind'),
  slingFlyby: wfs(394208, 'saturdaysoundguy', 7280678, 'Slingshot flyby.wav', 'whizz: a washer shot past the microphone from a slingshot'),
  snapper: wfs(161001, 'deleted_user_1371021', 1371021, 'Whipper Snappers/Bullet Hits.wav', 'impact:stone and plaster: the snap of a whipper-snapper firecracker on concrete'),
  steelHammer: wfs(386130, 'ldezem', 1655965, 'Anvil - Lokomo 125 kg - Hammer on 6mm steel 1 time short', 'impact:metal: a 6 mm steel plate struck with a hammer on an anvil'),
  tanneriteNear: wfs(530162, 'wyskoj', 8338966, 'Light explosion near in forest.flac', 'explosion:frag: Tannerite strapped to a tree, set off by a rifle shot, near'),
  tanneriteTree: wfs(530163, 'wyskoj', 8338966, 'Heavy explosion in forest debris tree falling.flac', 'explosion:frag: Tannerite inside a hollow tree, its debris'),
  toolboxDrops: wfs(556648, 'Nox_Sound', 9250976, 'Foley_Object_Toolbox_Metal_Drop_Mono.wav', 'bounce:*: a steel toolbox dropped on concrete, wood, gravel and grass'),
  tuningForks: wfs(19308, 'martian', 84709, 'tim ring tone sharp.wav', 'tinnitus: very large tuning forks ringing'),
  tyreBike: wfs(267921, 'ChemiCatz', 59530, 'tire_thump.wav', 'impact:rubber: bicycle tyre hits'),
  tyrePunch: wfs(445781, 'DDT197', 8292592, 'Punching rubber tire.WAV', 'impact:rubber: a rubber tyre punched (a see-saw\'s shock absorber)'),
  wharfWater: wfs(332268, 'Travesia_Sonora', 5838800, 'Hollow Wharf', 'amb:harbour: water sloshing under a wharf, Auckland harbour'),
  whipChain: wfs(791469, 'modusmogulus', 15956618, 'Real Steel Chain-whip  (Multiple cracks)', 'crack: a steel chain-whip cracking (a whip\'s crack is a sonic boom, like a passing round\'s)'),
  whipCracks: wfs(118068, 'G.Lamont', 2110106, 'Whip Cracks.WAV', 'crack: a whip cracked again and again'),
  windAnatolia: wfs(167684, 'felix.blume', 1661766, 'Strong wind blowing in the plain in Anatolia (Turkey)', 'amb:gust: strong wind on a plain in Anatolia'),
  windGrass: wfs(139337, 'felix.blume', 1661766, 'Wind is blowing in the grass of a patagonian plain. Wind is blowing in the trees in background. (Tierra del fuego, Argentina).', 'amb:range: wind blowing in the grass of a Patagonian plain, trees behind'),
  woodCrack: wfs(567053, 'Sheyvan', 3248005, 'Woodcrack (1)', 'impact:wood: wood cracking'),
  // ---- end rec-world ----
  // ---- Graveyard voices and cues (tools/sfx/graveyard.mjs): each page read on the page itself
  // (the zombie sourcing hunt, CC0-verified): the rank-1 takes that replace the synth bakes,
  // family by family. fetch.mjs re-reads every page and stops unless it names CC0 1.0 alone.
  zShamblerGrowl5: zfs(555417, 'tonsil5', 'Zombie Growl 5', 'zmb:shambler variant 1: a zombie growl'),
  zShamblerGrowlEzcah: zfs(204821, 'Ezcah', 'Zombie Growl 01', 'zmb:shambler variant 2: a zombie growl'),
  zShamblerGroan: zfs(754438, 'OwNathan', 'Zombie Groan 0', 'zmb:shambler variant 3: a zombie groan'),
  zSprinterScreechGoose: zfs(125388, 'thegoose09', 'Monster Screech', 'zmb:sprinter variant 1: a monster screech, loudest segment cut'),
  zSprinterScreechKhrinx: zfs(565024, 'Khrinx', 'Monster screech', 'zmb:sprinter variant 2: a monster screech, loudest segment cut'),
  zSprinterScreechAllen: zfs(725210, 'zombieallen', 'Evil Screech', 'zmb:sprinter variant 3: an evil screech, loudest segment cut'),
  zBloaterAlienGrowl: zfs(370165, 'eurekaliza94', 'AlienGrowl', 'zmb:bloater variant 1: an alien growl'),
  zBloaterHunt: zfs(653581, 'InMotionAudio', 'CREAHmn_Zombie01_InMotionAudio_FREESampleSunday.wav', 'zmb:bloater variant 2: a long creature growl hunt, one segment sliced'),
  zPhantomWhisper2: zfs(570849, 'rafaelzimrp', 'Whisper2', 'zmb:phantom variant 1: a whisper (listening-gated: intelligibility measured, see graveyard.mjs)'),
  zPhantomWhisper5: zfs(570851, 'rafaelzimrp', 'Whisper5', 'zmb:phantom variant 2: a whisper (listening-gated: intelligibility measured, see graveyard.mjs)'),
  zPhantomGhostWhispers: zfs(175944, 'Litruv', 'Ghost Whispers', 'NOT CUT: measured speech-like (flatness 0.155), held out of zmb:phantom pending a listen (see graveyard.mjs)'),
  zScreamerInhalePack: zfs(737561, 'FuzzyTuesday', 'Screeching Inhale Pack', 'zmb:screamer: a screeching inhale pack, the third inhale sliced for variant 1'),
  zScreamerMonsterScream: zfs(705784, 'Marvin_Chiriguaya', 'Monster scream', 'zmb:screamer_sonic: a monster scream'),
  zUndertakerDeepGrowl: zfs(222523, 'uagadugu', 'Deep Monster Growl', 'zmb:undertaker: a deep monster growl over the retained synth chain ticks and sub'),
  zWaveBellSorana: zfs(57070, 'dADDoiT', 'sorana bells', 'zmb:wave_bell variant 1: bells (variant 2 reuses shipBell)'),
  zBossThunderStrike: zfs(840628, 'loganzsound', 'Closeup Thunder Strike 01', 'zmb:boss_thunder: a close thunder strike, cut about 2 s at the crack'),
  zNukeBoom: zfs(251759, 'misosound', 'BOOMING PUNCHY EXPLOSION', 'zmb:nuke_blast: a booming punchy explosion under the retained synth tinnitus ring'),
  // ---- end Graveyard voices ----
};
