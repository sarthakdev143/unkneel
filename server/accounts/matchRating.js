// The match ratings (CONTRACT 6.7 "Skill rating"): everyone's new rating from
// everyone's rating before the match, worked out with rating.js's pure math.
// One transaction over the store and nothing else: the accounts service owns
// the match record (and calls this inside its match-end transaction, before
// anyone's record is written, guarded there); this module only reads the
// before-ratings and computes the new ones.

import { utcDay } from './rules.js';
import { RATING, BOT_RATING, playerPerformance, rateMatch, inflateRd } from './rating.js';

/**
 * @param {{store: import('./store.js').Store|null}} opts
 */
export function createMatchRating({ store }) {
  /**
   * The new ratings of a match's people (6.7 "Skill rating"), all worked out from everyone's rating
   * before it: the people of a counted, matchmade match (`report.rated`), each against every other
   * participant who had a body at the end (bots at their tier's mark, people at their rating). Runs
   * inside the match-end transaction, before anyone's record is written.
   * @param {import('../matchReport.js').MatchReport} report
   * @param {Map<string, {profileId: number, guestId: string, sockets: any[]}>} people
   * @returns {Map<string, {rating: number, rd: number}>} person key -> new rating
   */
  function rateMatchPeople(report, people) {
    const out = new Map();
    if (!report.rated || !report.lobby || report.lobby.length < 2) return out;
    const today = utcDay(report.wallMs);
    /** person key -> {rating, rd} before the match */
    const before = new Map();
    /** player id -> person key */
    const personOf = new Map();
    for (const [key, person] of people) {
      for (const pl of person.sockets) personOf.set(pl.id, key);
      let row = person.profileId > 0 ? store.getProfile(person.profileId) : store.getByGuest(person.guestId);
      if (row && row.mergedInto) row = store.getProfile(row.mergedInto);
      // Days since the last RATED match (a bots-only match never moves lastMatchDay, ruling A1).
      const idle = row && row.ratedDay >= 0 ? today - row.ratedDay : 0;
      before.set(key, row ? { rating: row.rating, rd: inflateRd(row.ratingRd, idle) } : { rating: RATING.START, rd: RATING.START_RD });
    }
    for (const [key, person] of people) {
      let best = person.sockets[0];
      for (const pl of person.sockets) if (pl.tally.kills > best.tally.kills) best = pl;
      if (!best.tally.counted) continue;
      const lobby = [];
      for (const o of report.lobby) {
        if (personOf.get(o.id) === key) continue;
        const theirs = o.bot ? { rating: BOT_RATING[o.bot] ?? BOT_RATING.regular } : before.get(personOf.get(o.id) || '') || { rating: RATING.START };
        lobby.push({ rating: theirs.rating, perf: playerPerformance(o) });
      }
      if (lobby.length === 0) continue;
      const mine = /** @type {{rating: number, rd: number}} */ (before.get(key));
      const next = rateMatch({ rating: mine.rating, rd: mine.rd, perf: playerPerformance(best.tally) }, lobby);
      out.set(key, { rating: next.rating, rd: next.rd });
    }
    return out;
  }

  return { rateMatchPeople };
}
