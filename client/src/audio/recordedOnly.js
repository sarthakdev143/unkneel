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

// ---- rec-world: the world, impacts, body and ambience ----
/** Heard in a fight: loaded after the guns, the most frequent first. */
export const WORLD_COMBAT_IDS = Object.freeze([
  'crack', 'whizz',
  'impact:stone', 'impact:plaster', 'impact:dirt', 'impact:sand', 'impact:metal', 'impact:wood', 'impact:glass', 'impact:rubber', 'impact:soft', 'impact:flesh', 'ricochet',
  'distant:kr7', 'distant:warden', 'distant:vesper', 'distant:hammer', 'distant:longbow', 'distant:bulwark', 'distant:p9', 'distant:judge',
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
const SOFT_CASING = 'a case landing in dirt, sand or grass makes no sound a player hears over the shot that threw it; CONTRACT 9.11 allows nothing there, and no recording of one read as more than a faint rustle';
export const WORLD_CUT = Object.freeze({
  'shell:pistol:soft': SOFT_CASING,
  'shell:rifle:soft': SOFT_CASING,
  'shell:shotgun:soft': SOFT_CASING,
});
// ---- end rec-world ----

/** Every id that plays a recording or nothing. */
export const RECORDED_ONLY = Object.freeze(new Set([...WORLD_COMBAT_IDS, ...WORLD_AMBIENCE_IDS]));
/** Loaded after the guns, in this order. */
export const AFTER_GUNS = Object.freeze([...WORLD_COMBAT_IDS]);
/** Loaded only for the map that is loaded. */
export const PER_MAP = Object.freeze(new Set(WORLD_AMBIENCE_IDS));
/** Cut ids and why: silent wherever recordings are played. */
export const CUT_IDS = Object.freeze({ ...WORLD_CUT });
