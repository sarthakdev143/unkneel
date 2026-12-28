// The one-time guest merge (CONTRACT 6.7): fold a guest's progress into the
// account its browser signed in on — XP (held guest XP moves into lifetime XP),
// career stats, weapon kills, receipts, supply unlocks, the capped rating
// choice, today's challenge progress and the daily-set marker — then mark the
// guest merged so its token starts a new guest from then on. One transaction
// over the store and nothing else: the accounts service owns sign-in (the
// account, the cap answer, the session, the socket rebind) and calls this
// inside its own transaction; this module only moves the rows.

import { drawFor, periods, advance, SET_ID } from './rules.js';
import { mergeRatings } from './rating.js';
import { seedOf, storedIds } from './view.js';

/** Guests one account may absorb, ever (one merge per browser it first signs in on, up to this many). */
export const GUEST_MERGE_CAP = 3;

/**
 * @param {{store: import('./store.js').Store|null, wallNow: () => number}} opts
 */
export function createGuestMerge({ store, wallNow }) {
  /**
   * Fold a guest's progress into an account, once.
   * @param {string} guestId @param {number} accountId @returns {number} the XP merged (0 when already merged)
   */
  function mergeGuest(guestId, accountId) {
    return store.transaction(() => {
      const g = store.getByGuest(guestId);
      if (!g || g.kind !== 'guest' || g.mergedInto || g.id === accountId) return 0;
      if (store.countMergedInto(accountId) >= GUEST_MERGE_CAP) return 0;
      const a = store.getProfile(accountId);
      if (!a) return 0;
      const moved = g.xp + g.heldXp;
      // The hidden rating comes along (6.7): the surer of the two is kept (rating.js mergeRatings).
      const r = mergeRatings({ rating: a.rating, rd: a.ratingRd, rated: a.ratedMatches }, { rating: g.rating, rd: g.ratingRd, rated: g.ratedMatches });
      store.updateProfile(accountId, {
        rating: r.rating,
        ratingRd: r.rd,
        ratedMatches: r.rated,
        ratedDay: Math.max(a.ratedDay, g.ratedDay),
        xp: a.xp + moved,
        matches: a.matches + g.matches,
        humanMatches: a.humanMatches + g.humanMatches,
        wins: a.wins + g.wins,
        kills: a.kills + g.kills,
        deaths: a.deaths + g.deaths,
        assists: a.assists + g.assists,
        headshots: a.headshots + g.headshots,
        shots: a.shots + g.shots,
        hits: a.hits + g.hits,
        prestige: (a.prestige || 0) + (g.prestige || 0),
        streakDays: Math.max(a.streakDays, g.streakDays),
        lastLoginDay: Math.max(a.lastLoginDay, g.lastLoginDay),
        lastMatchDay: Math.max(a.lastMatchDay, g.lastMatchDay),
        // A new account keeps what its guest wore and the loadouts it kept; one that has its own keeps those.
        ...(Object.keys(a.equipped || {}).length === 0 && Object.keys(g.equipped || {}).length > 0 ? { equipped: g.equipped } : {}),
        ...((a.loadouts || []).length === 0 && (g.loadouts || []).length > 0 ? { loadouts: g.loadouts } : {}),
      });
      const kills = {};
      for (const r of store.weaponKills(g.id)) kills[r.weapon] = r.kills;
      store.addWeaponKills(accountId, kills);
      store.moveReceiptsAndSupply(g.id, accountId);
      // The guest's current challenge progress comes along: a period the account has not started
      // adopts the guest's whole draw (the rows define the seed-drawn challenges); one already
      // begun keeps its own draw and adds the guest's progress on the challenges both share.
      const per = periods(wallNow());
      for (const [period, key] of /** @type {const} */ ([['daily', per.daily.key], ['weekly', per.weekly.key]])) {
        const guestRows = store.getChallenges(g.id, [key]).filter((x) => x.challengeId !== SET_ID);
        if (guestRows.length === 0) continue;
        const guestDraw = drawFor(seedOf(g), key, period, storedIds(guestRows, key));
        const acctRows = store.getChallenges(accountId, [key]).filter((x) => x.challengeId !== SET_ID);
        if (acctRows.length === 0) {
          for (const def of guestDraw) {
            const s = guestRows.find((x) => x.challengeId === def.id);
            store.setChallenge(accountId, key, def.id, s ? Math.min(s.progress, def.target) : 0, s ? s.doneAt : 0);
          }
        } else {
          const acctDraw = drawFor(seedOf(a), key, period, storedIds(acctRows, key));
          for (const def of acctDraw) {
            const theirs = guestRows.find((x) => x.challengeId === def.id);
            if (!theirs) continue;
            const mine = acctRows.find((x) => x.challengeId === def.id);
            const before = mine ? mine.progress : 0;
            const after = advance(def, before, theirs.progress);
            const doneAt = (mine && mine.doneAt) || theirs.doneAt || 0;
            if (!mine || after !== before || doneAt !== (mine.doneAt || 0)) store.setChallenge(accountId, key, def.id, after, doneAt);
          }
        }
      }
      // A set the guest was paid today stays paid for the account: one set bonus a person a day.
      for (const x of store.getChallenges(g.id, [periods(wallNow()).daily.key])) {
        if (x.challengeId === SET_ID) store.setChallenge(accountId, x.periodKey, SET_ID, 1, x.doneAt || wallNow());
      }
      store.deleteChallenges(g.id);
      store.updateProfile(g.id, { mergedInto: accountId });
      return moved;
    });
  }

  return { mergeGuest };
}
