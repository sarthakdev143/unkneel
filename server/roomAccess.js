// Who may sit in a room, and under which id: the player-id pool, the memory
// of who the host removed, and the quiet period that keeps a connection which
// hops in and out from filling everybody's chat.

/** Player ids are 1..MAX_ID (one byte on the wire); 0 means nobody. */
export const MAX_ID = 255;
/** A player the host removed cannot come back for this long. */
export const KICK_BAR_MS = 10 * 60000;
/** A connection's join / leave lines are announced at most once per this period. */
export const REJOIN_QUIET_MS = 30000;
const BAR_LIST_MAX = 64;
const QUIET_LIST_MAX = 64;

/**
 * Player ids of one room (CONTRACT 2.2). Fresh ids are handed out first, so
 * in any ordinary session an id is never used twice. Only when all 255 have
 * been issued does the pool fall back to ids that were given back, oldest
 * first, and never to one a running match has seen: those are held until the
 * match is over, because its damage logs, grenades and kill feed still name
 * them. Without the fallback a long-lived room would lock up for good after
 * its 255th join or bot change.
 */
export class IdPool {
  constructor(max = MAX_ID) {
    this.max = max;
    this.next = 1;
    /** @type {number[]} given back and safe to hand out again, oldest first */
    this.free = [];
    /** @type {number[]} given back during a match that knew them */
    this.held = [];
  }

  /** How many ids can be handed out right now. */
  get available() {
    return this.max - this.next + 1 + this.free.length;
  }

  /** @returns {number} an id, or 0 when none is left */
  take() {
    if (this.next <= this.max) return this.next++;
    return this.free.length > 0 ? /** @type {number} */ (this.free.shift()) : 0;
  }

  /**
   * @param {number} id
   * @param {boolean} hold true when the running match has seen this id
   */
  release(id, hold) {
    (hold ? this.held : this.free).push(id);
  }

  /** The match is over: nothing refers to the held ids any more. */
  releaseHeld() {
    for (let i = 0; i < this.held.length; i++) this.free.push(this.held[i]);
    this.held.length = 0;
  }
}

/** The keys one connection is remembered under: itself, and its counted address when it has one. */
function keysOf(conn) {
  return conn.ip ? [`c${conn.id}`, `a${conn.ip}`] : [`c${conn.id}`];
}

/** A small map of key -> expiry stamp that forgets by itself. */
class ExpiringSet {
  /** @param {number} max entries kept; the oldest goes first */
  constructor(max) {
    this.max = max;
    /** @type {Map<string, number>} */
    this.until = new Map();
  }

  /** @param {string} key @param {number} until ms */
  add(key, until) {
    this.until.delete(key);
    this.until.set(key, until);
    if (this.until.size > this.max) this.until.delete(this.until.keys().next().value);
  }

  /** @param {string} key @param {number} now ms */
  has(key, now) {
    const until = this.until.get(key);
    if (until === undefined) return false;
    if (now < until) return true;
    this.until.delete(key);
    return false;
  }

  get size() {
    return this.until.size;
  }
}

/**
 * Players the host removed. A kick sticks to the connection and, when the
 * server can tell addresses apart, to the address, so reloading the page is
 * not a way back in.
 */
export class BarList {
  constructor() {
    this.entries = new ExpiringSet(BAR_LIST_MAX);
  }

  /** @param {{id: number, ip?: string}} conn @param {number} now ms */
  bar(conn, now) {
    for (const key of keysOf(conn)) this.entries.add(key, now + KICK_BAR_MS);
  }

  /** @param {{id: number, ip?: string}} conn @param {number} now ms @returns {boolean} */
  isBarred(conn, now) {
    if (this.entries.size === 0) return false;
    for (const key of keysOf(conn)) if (this.entries.has(key, now)) return true;
    return false;
  }
}

/**
 * Which joins are worth a chat line. The first join of a connection is
 * announced; when the same connection comes back within REJOIN_QUIET_MS its
 * join and its next leave stay silent (the roster still updates).
 */
export class JoinNotices {
  constructor() {
    this.entries = new ExpiringSet(QUIET_LIST_MAX);
  }

  /**
   * @param {{id: number}} conn @param {number} now ms
   * @returns {boolean} true when this join should be announced
   */
  announce(conn, now) {
    const key = `c${conn.id}`;
    if (this.entries.has(key, now)) return false;
    this.entries.add(key, now + REJOIN_QUIET_MS);
    return true;
  }
}
