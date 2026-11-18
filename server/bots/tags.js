// Kill Confirmed: which dog tag a bot walks to, and the errand that does it.
// Enemy tags are worth more than friendly ones. Nothing outside TAG_SEEK counts.
// The brain calls seekTag only when it is not in a fight.

import { TAG_SEEK } from '../../shared/constants.js';
import { ERRAND, dist2, endErrand, setErrand, sampleNear } from './errands.js';

/** An enemy tag is worth this many friendly tags at the same distance. */
const ENEMY_WEIGHT = 2;
const SEEK2 = TAG_SEEK * TAG_SEEK;
/** Already walking to a tag this close (m^2): leave the route alone. */
const KEEP2 = 2.25;

/**
 * The tag this bot should walk to, or null. Horizontal distance. Does not
 * retain `tags` (the api reuses that array).
 * @param {{x:number, z:number, team:number}} me
 * @param {Array<{id:number, x:number, z:number, team:number}>} tags
 */
export function pickDogTag(me, tags) {
  let best = null;
  let bestScore = 0;
  for (let i = 0; i < tags.length; i++) {
    const t = tags[i];
    const dx = t.x - me.x;
    const dz = t.z - me.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 1e-6 || d2 > SEEK2) continue;
    const score = (t.team !== me.team ? ENEMY_WEIGHT : 1) * (1 - Math.sqrt(d2) / TAG_SEEK);
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

/**
 * Point the bot at the best nearby tag. Returns true when that errand is in
 * hand, so the caller still runs roam to walk it and skips choosing another.
 * @param {any} bot @param {import('../../shared/types.js').PlayerState} me @param {number} now
 */
export function seekTag(bot, me, now) {
  const api = bot.api;
  if (api.mode !== 'killconfirmed' || typeof api.tags !== 'function') return false;
  const tag = pickDogTag(me, api.tags());
  if (!tag) {
    if (bot.errand === ERRAND.TAG) endErrand(bot);
    return false;
  }
  if (bot.errand === ERRAND.TAG && dist2(bot.goalX, bot.goalZ, tag.x, tag.z) < KEEP2) return true;
  const grid = bot.grid;
  if (!grid || !grid.ready) return false;
  let node = grid.nodeAt(tag.x, tag.y, tag.z, 1.6, 6, true);
  if (node < 0) node = sampleNear(bot, tag.x, tag.z, 0, 8);
  if (node < 0) return false;
  bot.holding = false;
  bot.scanUntil = 0;
  bot.cover.active = false;
  return setErrand(bot, me, ERRAND.TAG, node, now, false);
}
