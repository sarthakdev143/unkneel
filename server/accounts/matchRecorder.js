// The match-end orchestration (CONTRACT 6.7): group a finished match's
// sockets by person, rate everyone from everyone's before-rating, record
// each person in its own savepoint inside the one match-end transaction,
// bump the funnel counters in that same transaction, then tell each
// recorded person its progress and its new profile. The accounts service
// owns the guard (the outage state behind it), adopting a guest's new row
// on its sockets and pushing profiles; those arrive here as deps, and this
// module owns only the grouping, the transaction shape and the sends after
// the commit. One player's record is matchRecord.js, the ratings are
// matchRating.js, the counters are funnel.js.

import { S2C } from '../../shared/protocol.js';
import { utcDay } from './rules.js';
import { FUNNEL, portalMetric, fromPortal } from './funnel.js';

/**
 * @param {{store: import('./store.js').Store|null, guard: (site: string, fn: () => any, fallback: any) => any, matchRating: ReturnType<import('./matchRating.js').createMatchRating>, matchRecord: ReturnType<import('./matchRecord.js').createMatchRecord>, funnel: ReturnType<import('./funnel.js').createFunnel>, adoptGuestRow: (guestId: string, profileId: number) => void, pushProfile: (profileId: number) => void, log: import('../log.js').Logger}} opts
 */
export function createMatchRecorder({ store, guard, matchRating, matchRecord, funnel, adoptGuestRow, pushProfile, log }) {
  let noStoreLogged = false;

  /**
   * Record what a finished match earned each human (after the tick: Room.onMatchResult).
   * The whole match end is ONE transaction (one commit, I3); each person's record runs in
   * its own savepoint, so a failure for one is logged and rolls back that person alone.
   * One person on several sockets in the match (tabs of one guest or account) is recorded
   * once, from its best tally (most kills, then the first), and every one of those sockets
   * gets the same `progress`, then the new `profile`.
   * @param {import('../matchReport.js').MatchReport} report
   */
  function recordMatch(report) {
    if (!store) {
      if (!noStoreLogged) {
        noStoreLogged = true;
        log.warn('accounts: no database: matches are not recorded');
      }
      return;
    }
    /** @type {Map<string, {profileId: number, guestId: string, sockets: any[]}>} one entry per person */
    const people = new Map();
    for (const pl of report.players) {
      const idn = pl.identity;
      const profileId = idn && idn.profileId > 0 ? idn.profileId : 0;
      const guestId = idn && idn.kind === 'guest' && idn.guestId ? idn.guestId : '';
      const key = profileId ? `p${profileId}` : guestId ? `g${guestId}` : '';
      if (!key) continue;
      if (!people.has(key)) people.set(key, { profileId, guestId, sockets: [] });
      people.get(key).sockets.push(pl);
    }
    /** @type {Array<[number, any[], any, string]>} profile id, sockets, progress, the guest id of a row made now */
    const recorded = [];
    const day = utcDay(report.wallMs);
    const committed = guard('record match', () => {
      store.transaction(() => {
        // Everyone's new rating from everyone's old one, before any record is written.
        const ratings = guard('rate match', () => matchRating.rateMatchPeople(report, people), new Map());
        let firsts = 0;
        /** Of them, people playing on a CrazyGames socket (the funnel's cg: twins). */
        let portalFirsts = 0;
        for (const [key, person] of people) {
          const sockets = person.sockets;
          let best = sockets[0];
          for (const pl of sockets) if (pl.tally.kills > best.tally.kills) best = pl;
          const callsign = sockets.map((pl) => String(pl.conn?.name || '').trim()).find(Boolean) || '';
          const result = guard('record match', () => store.savepoint(() => matchRecord.recordOne(person, best.tally, report, ratings.get(key) || null, callsign)), null);
          if (!result) continue;
          const { profileId, firstCounted, ...progress } = result;
          if (firstCounted) {
            firsts++;
            if (sockets.some((pl) => fromPortal(pl.conn))) portalFirsts++;
          }
          recorded.push([profileId, sockets, progress, person.profileId > 0 ? '' : person.guestId]);
        }
        // The funnel (funnel.js), each in its own savepoint: a failing counter never undoes the record.
        if (report.players.length > 0) funnel.bump(FUNNEL.MATCHES_FINISHED, day);
        if (report.players.some((pl) => fromPortal(pl.conn))) funnel.bump(portalMetric(FUNNEL.MATCHES_FINISHED), day);
        funnel.bump(FUNNEL.FIRST_FINISHED, day, firsts);
        funnel.bump(portalMetric(FUNNEL.FIRST_FINISHED), day, portalFirsts);
      });
      return true;
    }, false);
    if (!committed) return;
    for (const [profileId, sockets, progress, newGuest] of recorded) {
      if (newGuest && profileId > 0) adoptGuestRow(newGuest, profileId);
      for (const pl of sockets) pl.conn.sendMsg(S2C.PROGRESS, { progress });
      pushProfile(profileId);
    }
  }

  return { recordMatch };
}
