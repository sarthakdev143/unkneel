// Sound ids that are never synthesised where the recorded files can be fetched (CONTRACT 9.11): they
// play their recording or nothing. Until an id's files are decoded it is silent, and it stays silent
// when they cannot be had; a cut id (CUT_IDS: no recording good enough) is silent for good. In Node, or
// in a browser that cannot fetch, every recipe still plays (the tests and the dev tools hear them).
//
// How they load (samples.js sampleOrder): ids in AFTER_GUNS once the guns are in, in that order; ids in
// PER_MAP only for the map that is loaded (scene.js wantedIds), after everything else. Any other id here
// loads with the interface and the hits.
//
// Each builder keeps its ids in its own block, sorted, so that branches merge without a fight.

import { SOUND_INDEX } from './soundIndex.js';

// ---- rec-world: the world, impacts, body and ambience ----
/** Heard in a fight: loaded after the guns, the most frequent first. */
export const WORLD_COMBAT_IDS = Object.freeze([
  'crack', 'whizz',
  'impact:stone', 'impact:plaster', 'impact:dirt', 'impact:sand', 'impact:metal', 'impact:wood', 'impact:glass', 'impact:rubber', 'impact:soft', 'impact:flesh', 'ricochet',
  'distant:kr7', 'distant:warden', 'distant:vesper', 'distant:hammer', 'distant:longbow', 'distant:bulwark', 'distant:p9', 'distant:judge', 'distant:meridian', 'distant:cinder', 'distant:mantis',
  'explosion:frag', 'explosion:frag_far', 'explosion:flash', 'explosion:smoke',
  'bounce:hard', 'bounce:metal', 'bounce:wood', 'bounce:soft',
  'shell:rifle:hard', 'shell:rifle:metal', 'shell:rifle:wood', 'shell:rifle:soft',
  'shell:pistol:hard', 'shell:pistol:metal', 'shell:pistol:wood', 'shell:pistol:soft',
  'shell:shotgun:hard', 'shell:shotgun:metal', 'shell:shotgun:wood', 'shell:shotgun:soft',
  'hit:taken', 'heartbeat', 'breath', 'gasp', 'land_thud', 'tinnitus',
]);
/** The place: the beds, the room tone, the prop emitters and the far one-shots, loaded per map. */
export const WORLD_AMBIENCE_IDS = Object.freeze([
  'amb:wind', 'amb:desert', 'amb:range', 'amb:harbour', 'amb:room',
  'emit:generator', 'emit:ac', 'emit:fire',
  'amb:gull', 'amb:creak', 'amb:buoy', 'amb:dog', 'amb:flap', 'amb:shutter', 'amb:crow', 'amb:halyard', 'amb:gust',
]);
/** Ids of this block with no recording good enough: silent, and why. */
const SOFT_CASING = 'a case landing in dirt, sand or grass makes no sound a player hears over the shot that threw it, and CONTRACT 9.11 allows nothing there; no recording of one was looked for';
export const WORLD_CUT = Object.freeze({
  'shell:pistol:soft': SOFT_CASING,
  'shell:rifle:soft': SOFT_CASING,
  'shell:shotgun:soft': SOFT_CASING,
});
// ---- end rec-world ----

// ---- rec-foley: weapon handling and movement (tools/sfx/foley.mjs FOLEY_SCOPE) ----
/**
 * Loaded with the interface and the hits (they are heard the moment a match starts), but never
 * while a match loads, and at low fetch priority (samples.js FOREGROUND_LATER): see CONTRACT 9.11.
 */
export const FOLEY_IDS = Object.freeze([
  'ads:in', 'ads:out',
  'belt:box_off', 'belt:box_on', 'belt:close', 'belt:lay', 'belt:open',
  'body_fall', 'bolt:close', 'bolt:open',
  'charge:lmg', 'charge:pistol', 'charge:rifle', 'charge:smg',
  'cycle:bolt_manual', 'cycle:pump',
  'draw:pistol', 'draw:rifle', 'dry:pistol', 'dry:rifle',
  'gear', 'holster', 'jump',
  'knife:concrete', 'knife:draw', 'knife:glass', 'knife:metal', 'knife:soft', 'knife:stab', 'knife:wood', 'knife:world',
  'land:concrete', 'land:dirt', 'land:gravel', 'land:metal', 'land:sand', 'land:soft', 'land:tile', 'land:wood',
  'mag_in:bolt', 'mag_in:rifle', 'mag_in:smg', 'mag_out:bolt', 'mag_out:rifle', 'mag_out:smg',
  'pin_pull', 'release:rifle', 'respawn', 'shell_insert', 'slide',
  'step:concrete', 'step:dirt', 'step:gravel', 'step:metal', 'step:sand', 'step:soft', 'step:tile', 'step:wood',
  'throw', 'vault',
]);
/** Ids of this block with no recording good enough: silent, and why (none). */
export const FOLEY_CUT = Object.freeze({});
// ---- end rec-foley ----

// ---- rec-voice: the announcer's voice lines (tools/sfx/voice.mjs) ----
/**
 * The announcer's eight lines: recorded only (their files in client/public/audio; the table marks
 * them `synth: false`), and loaded with the interface and the hits: they are rare, but one can fire
 * at any moment of a match, so they are in none of the three tiers below. (`tied` and `lead_lost`
 * were cut: the server's codes keep their alert sting, `wiring.js`.)
 */
export const VOICE_IDS = Object.freeze([
  'voice:near_victory', 'voice:one_minute', 'voice:streak10', 'voice:streak15',
  'voice:streak20', 'voice:streak5', 'voice:streak6', 'voice:streak7',
]);
// ---- end rec-voice ----

/**
 * Every id that plays a recording or nothing: both blocks, and every cut id. The announcer's
 * lines (VOICE_IDS) play a recording or nothing too: they are marked `synth: false` in the table
 * and recordedOnlyIds() below folds them in. They are not in this set, which
 * tests/audio-recorded-only.test.js pins to the world block and the foley: the voice lines are
 * counted in the audio budget with the rest of the game's sounds.
 */
export const RECORDED_ONLY = Object.freeze(new Set([...WORLD_COMBAT_IDS, ...WORLD_AMBIENCE_IDS, ...FOLEY_IDS, ...Object.keys(WORLD_CUT), ...Object.keys(FOLEY_CUT)]));
/** Loaded after the guns, in this order. */
export const AFTER_GUNS = Object.freeze([...WORLD_COMBAT_IDS]);
export const GRAVEYARD_AUDIO_IDS = Object.freeze(SOUND_INDEX.filter(({ id, cat }) => cat === 'zombie' || id === 'amb:graveyard').map(({ id }) => id));
/** Loaded only for the map that is loaded. */
export const PER_MAP = Object.freeze(new Set([...WORLD_AMBIENCE_IDS, ...GRAVEYARD_AUDIO_IDS]));
/** Held while a match loads and fetched at low priority: their first use waits for nothing else. */
export const FOREGROUND_LATER = Object.freeze(new Set(FOLEY_IDS));
/** Cut ids and why: silent wherever recordings are played. */
export const CUT_IDS = Object.freeze({ ...WORLD_CUT, ...FOLEY_CUT });

/**
 * The one gate (bank.js `silent`): every id that plays a recording or nothing where recordings can be
 * fetched. RECORDED_ONLY (both blocks and every cut id), and any row of the table marked `synth: false`.
 * @param {Record<string, {synth?: boolean}>} table
 * @returns {Set<string>}
 */
export function recordedOnlyIds(table) {
  const out = new Set([...RECORDED_ONLY, ...VOICE_IDS]);
  for (const [id, e] of Object.entries(table)) if (e && e.synth === false) out.add(id);
  return out;
}
