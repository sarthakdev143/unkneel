// Kill Confirmed: which dog tag a bot walks to, and the errand that does it.
// Enemy tags are worth more than friendly ones. Nothing outside TAG_SEEK counts,
// and a bot never walks back onto the tag it just dropped. A tag is left alone
// when it has no nav node a bot can reach (the main component: a player can
// mantle onto a ledge a bot cannot climb), and again when the route to it
// fails. The brain calls seekTag only when it is not in a fight, not hunting,
// and not getting into or holding cover. A hurt-cover run that has finished
// does not count: only a live cover errand, an active cover search, or a fresh
// wound does.

import { TAG_SEEK } from '../../shared/constants.js';
import { ERRAND, dist2, endErrand, setErrand } from './errands.js';
import { NODE } from './nav/grid.js';

/** An enemy tag is worth this many friendly tags at the same distance. */
const ENEMY_WEIGHT = 2;
const SEEK2 = TAG_SEEK * TAG_SEEK;
/** Already walking to a tag this close (m^2): leave the route alone. */
const KEEP2 = 2.25;

/**
 * The tag this bot should walk to, or null. Horizontal distance. Does not
 * retain `tags` (the api reuses that array).
 * @param {{id?:number, x:number, z:number, team:number}} me
 * @param {Array<{id:number, x:number, z:number, team:number, victim?:number}>} tags
 * @param {number[]} [skip] tag ids already found to have no reachable node
 */
export function pickDogTag(me, tags, skip) {
  let best = null;
  let bestScore = 0;
  for (let i = 0; i < tags.length; i++) {
    const t = tags[i];
    if (t.victim != null && t.victim === me.id) continue;
    if (skip) {
      let skipped = false;
      for (let s = 0; s < skip.length; s++) if (skip[s] === t.id) { skipped = true; break; }
      if (skipped) continue;
    }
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

/** Retire a tag for this life. The list is capped; the oldest entry falls off. */
export function skipTag(bot, id) {
  if (id == null) return;
  if (!bot.skippedTags) bot.skippedTags = [];
  bot.skippedTags.push(id);
  if (bot.skippedTags.length > 24) bot.skippedTags.shift();
}

/**
 * Point the bot at the best nearby tag. Returns true when that errand is in
 * hand, so the caller still runs roam to walk it and skips choosing another.
 * @param {any} bot @param {import('../../shared/types.js').PlayerState} me @param {number} now
 */
export function seekTag(bot, me, now) {
  if (bot.holding || bot.cover.active) return false;
  if (bot.errand === ERRAND.COVER || bot.errand === ERRAND.HUNT) return false;
  const hurtAt = bot.senses ? bot.senses.hurtAt : -1e9;
  const hurt = me.health < 72 && now - hurtAt < 6000;
  if (hurt) {
    if (bot.errand === ERRAND.TAG) endErrand(bot);
    return false;
  }
  const api = bot.api;
  if (api.mode !== 'killconfirmed' || typeof api.tags !== 'function') return false;
  const tags = api.tags();
  const grid = bot.grid;
  if (!grid || !grid.ready) {
    if (tags.length === 0 && bot.errand === ERRAND.TAG) endErrand(bot);
    return false;
  }
  if (!bot.skippedTags) bot.skippedTags = [];
  for (let n = 0; n < tags.length; n++) {
    const tag = pickDogTag(me, tags, bot.skippedTags);
    if (!tag) break;
    const node = grid.nodeAt(tag.x, tag.y, tag.z, 1.6, 6, true);
    if (node >= 0 && (grid.flags[node] & NODE.MAIN) !== 0) {
      if (bot.errand === ERRAND.TAG && bot.tagId === tag.id && (dist2(bot.goalX, bot.goalZ, tag.x, tag.z) < KEEP2 || bot.goalNode === node)) return true;
      bot.tagId = tag.id;
      bot.holding = false;
      bot.scanUntil = 0;
      bot.cover.active = false;
      return setErrand(bot, me, ERRAND.TAG, node, now, false);
    }
    skipTag(bot, tag.id);
  }
  if (bot.errand === ERRAND.TAG) endErrand(bot);
  return false;
}
