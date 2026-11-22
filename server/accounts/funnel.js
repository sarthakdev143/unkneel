// The funnel counters (CONTRACT 6.7 "Funnel counters"): anonymous daily numbers that tell the owner
// whether new players stick. One row per UTC day and metric in `daily_counts` (migration 3), read
// only by `node tools/stats.mjs`; nothing goes on the wire and no route serves them.
//
// Counted, never listed: no profile id, guest id or address is stored. The one memory of who is the
// once-a-day set of people already counted as starting a first or second match, kept in this
// process only, emptied at UTC midnight and lost on a restart (so those two can count a person twice
// on a day the server restarts: an upper bound).
//
// A counter never costs a match: every write is its own savepoint (inside the match-end transaction
// too), a failure is caught and logged at most once a minute, and it never marks the accounts
// service as failing (guided matches stay on).

import { utcDay } from './rules.js';

export const FUNNEL = Object.freeze({
  /** A profile with no counted match yet loaded into a match (once per person per day). */
  FIRST_STARTED: 'first_started',
  /** A profile's first counted match was recorded (its `matches` went 0 -> 1). */
  FIRST_FINISHED: 'first_finished',
  /** A profile with exactly one counted match loaded into a match (once per person per day). */
  SECOND_STARTED: 'second_started',
  /** A profile seen on an earlier UTC day bound a socket again (once per profile per day). */
  RETURNED: 'returned',
  /** A match reached its end with at least one human in it. */
  MATCHES_FINISHED: 'matches_finished',
  /** The most humans seated in rooms at once that day (lobby, match or summary). */
  PEAK_PLAYERS: 'peak_players',
});
export const FUNNEL_METRICS = Object.freeze(Object.values(FUNNEL));

const LOG_EVERY_MS = 60000;

/** Who a socket is, for the once-a-day memory only: its profile, else its guest, else the socket. */
function personKey(conn) {
  const idn = conn && conn.identity;
  if (idn && idn.profileId > 0) return `p${idn.profileId}`;
  if (idn && idn.guestId) return `g${idn.guestId}`;
  return `c${conn ? conn.id : 0}`;
}

/**
 * @param {{store: import('./store.js').Store|null, wallNow: () => number, log: import('../log.js').Logger}} opts
 */
export function createFunnel({ store, wallNow, log }) {
  let loggedAt = -Infinity;
  /** The UTC day the memories below are about. */
  let day = -1;
  /** person key -> the start metrics already counted for it today */
  const counted = new Map();
  /** Today's peak as far as this process knows (the store keeps the true one with MAX). */
  let peak = 0;

  function today() {
    const d = utcDay(wallNow());
    if (d !== day) {
      day = d;
      counted.clear();
      peak = 0;
    }
    return d;
  }

  /** Run one write; a failure is logged (once a minute) and swallowed. @returns {boolean} */
  function write(fn) {
    if (!store) return false;
    try {
      store.savepoint(fn);
      return true;
    } catch (err) {
      const now = wallNow();
      if (now - loggedAt >= LOG_EVERY_MS) {
        loggedAt = now;
        log.warn(`accounts: a funnel counter failed (${(err && err.message) || err}); play goes on`);
      }
      return false;
    }
  }

  const funnel = {
    /** Add `n` to a counter of `d` (a UTC day). */
    bump(metric, d, n = 1) {
      if (n > 0) write(() => store.bumpDaily(d, metric, n));
    },

    /**
     * A human loaded into a match: a first or second start, by its counted matches (`conn.skill`),
     * once per person per UTC day. Nothing when the server cannot know (no skill).
     * @param {any} conn
     */
    started(conn) {
      const skill = conn && conn.skill;
      if (!skill) return;
      const metric = skill.matches === 0 ? FUNNEL.FIRST_STARTED : skill.matches === 1 ? FUNNEL.SECOND_STARTED : null;
      if (!metric) return;
      const d = today();
      const key = personKey(conn);
      const seen = counted.get(key);
      if (seen && seen.has(metric)) return;
      if (seen) seen.add(metric);
      else counted.set(key, new Set([metric]));
      funnel.bump(metric, d);
    },

    /** The humans seated in rooms right now: today's peak is written when this beats it. @param {number} n */
    players(n) {
      const d = today();
      if (n <= peak) return;
      peak = n;
      write(() => store.raiseDaily(d, FUNNEL.PEAK_PLAYERS, n));
    },
  };
  return funnel;
}
