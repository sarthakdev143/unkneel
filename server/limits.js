// Rate-limit building blocks: the allocation-free window behind the message
// limits of CONTRACT 4.1, and the per-connection / per-address budgets for
// the expensive requests (opening a room, joining one).

/**
 * Allocation-free sliding window: remembers the last `max` accepted stamps in
 * a ring; a new event passes when the oldest of them has left the window.
 */
export class SlidingWindow {
  /** @param {number} max @param {number} windowMs */
  constructor(max, windowMs) {
    this.times = new Float64Array(max).fill(-Infinity);
    this.head = 0;
    this.windowMs = windowMs;
  }

  /** @param {number} now ms @returns {boolean} */
  allow(now) {
    if (now - this.times[this.head] < this.windowMs) return false;
    this.times[this.head] = now;
    this.head = (this.head + 1) % this.times.length;
    return true;
  }
}

/** Sliding-window counter over a small array of stamps. */
function takeStamp(stamps, limit, now) {
  while (stamps.length > 0 && now - stamps[0] >= limit[1]) stamps.shift();
  if (stamps.length >= limit[0]) return false;
  stamps.push(now);
  return true;
}

/**
 * A budget for one kind of request, counted twice: per connection and per
 * remote address (connections without a counted address, `ip === ''`, only
 * have the first).
 */
export class RequestBudget {
  /**
   * @param {[number, number]} perConnection [requests, window ms]
   * @param {[number, number]} perAddress [requests, window ms]
   */
  constructor(perConnection, perAddress) {
    this.perConnection = perConnection;
    this.perAddress = perAddress;
    /** @type {WeakMap<object, number[]>} */
    this.byConnection = new WeakMap();
    /** @type {Map<string, number[]>} */
    this.byAddress = new Map();
  }

  /**
   * @param {{ip?: string}} conn @param {number} now ms
   * @returns {boolean} true when the request fits both windows (it is then counted)
   */
  take(conn, now) {
    let mine = this.byConnection.get(conn);
    if (!mine) {
      mine = [];
      this.byConnection.set(conn, mine);
    }
    if (!takeStamp(mine, this.perConnection, now)) return false;
    if (!conn.ip) return true;
    let theirs = this.byAddress.get(conn.ip);
    if (!theirs) {
      theirs = [];
      this.byAddress.set(conn.ip, theirs);
    }
    return takeStamp(theirs, this.perAddress, now);
  }

  /** Forget addresses whose window has emptied (called from slow housekeeping). */
  prune(now) {
    for (const [ip, stamps] of this.byAddress) {
      if (stamps.length === 0 || now - stamps[stamps.length - 1] >= this.perAddress[1]) this.byAddress.delete(ip);
    }
  }
}
