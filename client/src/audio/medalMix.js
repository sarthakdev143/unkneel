// The medal family in the mix (CONTRACT 6.4 Medals, 9.11): the pure decisions of audio/medals.js, kept
// apart so the tests can pin them. What one kill of yours plays (one stinger: the best of its medals and
// its life streak step; the announcer only on a voiced one), which barks a player hears and when, how much
// each kind of cue holds the music and the ambience under it, and the medal reel's running order.
// Presentation only: nothing here is a rule of the game, and none of it is in the first load.

import { killMedals, reelPlan, REEL_SPAN, REEL_STEP } from '../../../shared/medals.js';
import { RISE_BEAT_MS } from '../../../shared/riseBeat.js';

/** What one kill earns on screen and in sound, and the reel's running order: shared/medals.js (the HUD and the report read the same). */
export { killMedals, reelPlan, REEL_SPAN, REEL_STEP };

/** UNKNEELED's layer starts this long after the rise stinger (sting:rise lands its hit here: recipes.mjs). */
export const MEDAL_RISE_LAG = 0.3;
/** The announcer comes in after the stinger's own hit: this long after it starts, by the stinger's tier. */
export const ANNOUNCE_AFTER = Object.freeze({ common: 0.25, skill: 0.32, rare: 0.45 });
/** On an UNKNEELED kill the word waits for the rise's beat to end (RISEN, the flash, the duck are firstmin-2's). */
export const RISE_WORD_AFTER = RISE_BEAT_MS / 1000 + 0.05;
/** Order of precedence: a stinger of a higher rank replaces one still sounding; a lower one never cuts it. */
export const TIER_RANK = Object.freeze({ common: 1, skill: 2, rare: 3 });
/**
 * How far each cue holds the music and the ambience under it (a gain), and for how long (s), before they
 * open again; never the gunfire (graph.duck). A common tick ducks nothing: it is too small to need it.
 */
export const DUCK = Object.freeze({
  skill: Object.freeze({ level: 0.72, hold: 0.7 }),
  rare: Object.freeze({ level: 0.5, hold: 1.4 }),
  announcer: Object.freeze({ level: 0.55, hold: 0.9 }),
  bark: Object.freeze({ level: 0.82, hold: 0.6 }),
});
/** One bark a player at most this often (s). */
export const BARK_GAP = 4;
/** Enemies hear only these, and only this close (m): information that rewards attention. */
export const BARK_ENEMY_LINES = Object.freeze(['frag', 'reload']);
export const BARK_ENEMY_RANGE = 15;
/** Every third kill or so says "Got one!": `killBarks`. */
export const KILL_BARK_EVERY = 3;

/**
 * Does the local player hear this bark? Its own side hears every line; an enemy (every other player in
 * FFA) only a frag or a reload, and only within BARK_ENEMY_RANGE.
 * @param {string} line reload | frag | down | rise | kill @param {'self'|'friendly'|'hostile'} relation @param {number} dist metres
 */
export function barkHeard(line, relation, dist) {
  if (relation === 'self' || relation === 'friendly') return true;
  return BARK_ENEMY_LINES.includes(line) && dist <= BARK_ENEMY_RANGE;
}

/** Does this kill get a "Got one!"? About one in KILL_BARK_EVERY, the same on every client. @param {number} killerId @param {number} kills the killer's kills so far, this one included */
export function killBarks(killerId, kills) {
  return (kills + killerId) % KILL_BARK_EVERY === 0;
}

/** A player's bark voice: two voices, by id. @param {number} playerId */
export function barkVoice(playerId) {
  return playerId % 2 === 1 ? 'a' : 'b';
}
