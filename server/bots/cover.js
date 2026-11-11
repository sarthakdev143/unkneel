// Getting out of the line of fire. The search walks outward from the bot over
// the cluster graph (so "near" means near on foot, and never through a wall),
// testing a few places per tick: a place is cover when the threat's eye can
// see neither a crouched nor, better, a standing body there. It costs a
// handful of rays per tick and usually ends within a quarter of a second.
//
// Why a bot takes cover decides how far it will go for it and how long it
// stays: hurt (until it has healed), to reload, to watch the spot an enemy
// vanished at instead of running after it, because something it cannot see
// is shooting at it, or to fight from: a post behind something chest-high,
// where it stands up to shoot and drops down between bursts.

import { MOVE_KIND } from './nav/grid.js';
import { ERRAND, COVER, setErrand } from './errands.js';
import { smokeRetreat } from './grenade.js';

const QUEUE = 192;
/** Cover closer to the threat than this is a trap, not cover. */
const MIN_THREAT_DIST = 5;
const HEAD_CROUCH = 1.05;
const HEAD_STAND = 1.6;

/** Cluster links (about as many metres on foot) a bot will go for cover, by reason (index COVER.*). */
const REACH = Object.freeze([0, 16, 7, 9, 12, 6]);
/** Places tested per tick while a search runs. */
const CHECKS_PER_TICK = 5;

export class CoverSearch {
  /**
   * @param {import('../../shared/types.js').BotMatchApi} api
   * @param {import('./nav/grid.js').NavGrid} grid
   */
  constructor(api, grid) {
    this.api = api;
    this.grid = grid;
    this.queue = new Int32Array(QUEUE);
    this.depth = new Uint8Array(QUEUE);
    this.head = 0;
    this.tail = 0;
    /** Per-search visit marks, sized on first use (the grid may not be ready at construction). */
    this.seen = null;
    this.serial = 0;
    this.active = false;
    this.maxDepth = 16;
    this.tx = 0;
    this.ty = 0;
    this.tz = 0;
    /** A second pair of eyes to be hidden from (a crossfire), when `two` is set. */
    this.two = false;
    this.ux = 0;
    this.uy = 0;
    this.uz = 0;
    /** Result of the last finished search: a node, or -1. */
    this.node = -1;
    /** True when the found place only hides a crouched body (one can stand up and shoot over it). */
    this.low = false;
    /** Looking for a place to fight from: low cover first, full cover as the fallback (otherwise the reverse). */
    this.preferLow = false;
    /** The other kind of cover met on the way, used if the preferred kind does not turn up. */
    this.fallback = -1;
    /** COVER.* the running (or last) search is for. */
    this.why = COVER.NONE;
  }

  /**
   * Begin a search.
   * @param {number} startNode the bot's node
   * @param {number} tx @param {number} ty @param {number} tz the threat's eye
   * @param {number} [maxDepth] cluster links the search may walk out
   * @param {boolean} [preferLow] look for chest-high cover to fight from
   */
  start(startNode, tx, ty, tz, maxDepth = 16, preferLow = false) {
    const grid = this.grid;
    this.active = false;
    this.node = -1;
    this.fallback = -1;
    this.low = false;
    if (!grid.ready || startNode < 0) return false;
    if (!this.seen || this.seen.length !== grid.clusterCount) this.seen = new Uint32Array(grid.clusterCount);
    const c = grid.cluster[startNode];
    if (c < 0) return false;
    this.serial++;
    this.head = 0;
    this.tail = 0;
    this.queue[this.tail] = c;
    this.depth[this.tail++] = 0;
    this.seen[c] = this.serial;
    this.maxDepth = maxDepth;
    this.preferLow = preferLow;
    this.tx = tx;
    this.ty = ty;
    this.tz = tz;
    this.two = false;
    this.active = true;
    return true;
  }

  /** Also stay out of sight of a second threat (call right after start()). */
  alsoFrom(ux, uy, uz) {
    this.two = true;
    this.ux = ux;
    this.uy = uy;
    this.uz = uz;
  }

  /** Can either threat see a body part at this point? */
  _seen(x, y, z) {
    const api = this.api;
    if (api.lineOfSight(this.tx, this.ty, this.tz, x, y, z)) return true;
    return this.two && api.lineOfSight(this.ux, this.uy, this.uz, x, y, z);
  }

  /**
   * Test up to `checks` more places.
   * @returns {boolean} true when the search has finished (see `node`)
   */
  step(checks) {
    if (!this.active) return true;
    const grid = this.grid;
    const queue = this.queue;
    const seen = this.seen;
    while (this.head < this.tail && checks > 0) {
      const c = queue[this.head];
      const d = this.depth[this.head++];
      if (d > 0) {
        const node = grid.cNode[c];
        const x = grid.nodeX(node);
        const y = grid.nodeY[node];
        const z = grid.nodeZ(node);
        const dx = x - this.tx;
        const dz = z - this.tz;
        if (dx * dx + dz * dz > MIN_THREAT_DIST * MIN_THREAT_DIST && grid.cClear[c] >= 1 && grid.cMain[c]) {
          checks--;
          if (!this._seen(x, y + HEAD_CROUCH, z) && !this._seen(x, y + 0.45, z)) {
            const low = this._seen(x, y + HEAD_STAND, z);
            if (low === this.preferLow) {
              this.node = node;
              this.low = low;
              this.active = false;
              return true;
            }
            if (this.fallback < 0) this.fallback = node;
          }
        }
      }
      if (d >= this.maxDepth) continue;
      for (let k = grid.cAdjStart[c], e = grid.cAdjStart[c + 1]; k < e; k++) {
        if (grid.cAdjKind[k] !== MOVE_KIND.WALK) continue;
        const b = grid.cAdjTo[k];
        if (seen[b] === this.serial || this.tail >= QUEUE) continue;
        seen[b] = this.serial;
        queue[this.tail] = b;
        this.depth[this.tail++] = d + 1;
      }
    }
    if (this.head < this.tail) return false;
    this.node = this.fallback;
    this.low = this.fallback >= 0 && !this.preferLow;
    this.active = false;
    return true;
  }
}

/**
 * Start looking for cover from a threat.
 * @param {any} bot the Bot (brain.js)
 * @param {{x:number, y:number, z:number}} me
 * @param {number} tx @param {number} ty @param {number} tz the threat's eye
 * @param {number} why COVER.*
 * @returns {boolean} true when a search is under way
 */
export function seekCover(bot, me, tx, ty, tz, why) {
  if (!bot.grid.ready || bot.errand === ERRAND.COVER) return false;
  const from = bot.grid.nodeAt(me.x, me.y, me.z, 0.8, 3, true);
  bot.threatX = tx;
  bot.threatY = ty;
  bot.threatZ = tz;
  if (!bot.cover.start(from, tx, ty, tz, REACH[why], why === COVER.POST)) return false;
  bot.cover.why = why;
  bot.stats.coverSought[why]++;
  return true;
}

/**
 * Carry a running search on; when it ends with a place, start the run there.
 * @returns {number} 0 still searching (or nothing running), 1 a cover run has started, -1 the search found nothing
 */
export function pumpCover(bot, me, now) {
  const cover = bot.cover;
  if (!cover.active) return 0;
  if (!cover.step(CHECKS_PER_TICK)) return 0;
  const node = cover.node;
  if (node < 0 || !setErrand(bot, me, ERRAND.COVER, node, now, false)) return -1;
  bot.coverLow = cover.low;
  bot.coverWhy = cover.why;
  bot.stats.coverRuns++;
  bot.stats.coverFound[cover.why]++;
  // Breaking away hurt under fire from range: smoke between the bot and the threat.
  if (cover.why === COVER.HURT) smokeRetreat(bot, me, now);
  return 1;
}
