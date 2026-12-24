// A human's live state at a match start (CONTRACT 6.7): its active (not done)
// challenges for the live ticks, and where its XP stands for the live level
// (live.js), including today's draw for the set beat. The accounts service
// owns the guard (the outage state behind it); it, the store and the wall
// clock arrive here as deps, and this module owns only these two reads.

import { levelInfo } from '../../shared/progression.js';
import { drawFor, periods, SET_ID } from './rules.js';
import { storedIds } from './view.js';

/**
 * Who is on a socket (`conn.identity`). profileId 0 = nothing is saved (degraded).
 * @typedef {{kind: 'guest'|'account', profileId: number, guestId: string}} Identity
 */

/**
 * @param {{store: import('./store.js').Store|null, guard: (site: string, fn: () => any, fallback: any) => any, wallNow: () => number}} opts
 */
export function createLiveState({ store, guard, wallNow }) {
  /**
   * A human's active (not done) challenges right now, for the live ticks of a match.
   * @param {Identity|null|undefined} identity
   * @returns {Array<{id: string, label: string, metric: string, mode: 'sum'|'max', target: number, base: number}>}
   */
  function liveChallenges(identity) {
    const id = identity && identity.profileId > 0 ? identity.profileId : 0;
    // A row-less guest has its challenges too (drawn from its guest id), with nothing done yet.
    if (!identity || (!id && !(identity.kind === 'guest' && identity.guestId))) return [];
    return guard('live challenges', () => {
      const p = periods(wallNow());
      const stored = id ? store.getChallenges(id, [p.daily.key, p.weekly.key]) : [];
      const seed = identity.kind === 'guest' && identity.guestId ? identity.guestId : id;
      const out = [];
      for (const [period, key] of /** @type {const} */ ([['daily', p.daily.key], ['weekly', p.weekly.key]])) {
        for (const def of drawFor(seed, key, period, storedIds(stored, key))) {
          const s = stored.find((x) => x.periodKey === key && x.challengeId === def.id);
          if (s && s.doneAt > 0) continue;
          out.push({ id: def.id, label: def.label, metric: def.metric, mode: def.mode, target: def.target, period, base: s ? Math.min(s.progress, def.target) : 0 });
        }
      }
      return out;
    }, []);
  }

  /**
   * Where a human's XP stands as a match starts, for its live level (live.js): the row's XP, its
   * counted matches (the first-3 rule) and its level (`said`: the highest level told so far). A
   * row-less guest starts at 0; null when nothing can be known (no identity, no store, a failing one).
   * @param {Identity|null|undefined} identity
   * @returns {{profileId: number, xp: number, matches: number, said: number}|null}
   */
  function liveXp(identity) {
    if (!identity || !store) return null;
    const id = identity.profileId > 0 ? identity.profileId : 0;
    if (!id && !(identity.kind === 'guest' && identity.guestId)) return null;
    return guard('live xp', () => {
      const row = id ? store.getProfile(id) : null;
      if (id && !row) return null;
      const xp = row ? row.xp : 0;
      // Today's draw for the set beat (live.js): its dailies, those already done, whether today's set was
      // paid, when the day ends, and the wall clock now (the live step reads the match clock from here).
      const wallAt = wallNow();
      const day = periods(wallAt).daily;
      const stored = id ? store.getChallenges(id, [day.key]) : [];
      const seed = identity.kind === 'guest' && identity.guestId ? identity.guestId : id;
      const dailies = drawFor(seed, day.key, 'daily', storedIds(stored, day.key)).map((d) => d.id);
      return {
        profileId: id, xp, matches: row ? row.matches : 0, said: levelInfo(xp).level,
        wallAt, dayEndsAt: day.endsAt, dailies,
        dailiesDone: dailies.filter((d) => stored.some((x) => x.challengeId === d && x.doneAt > 0)),
        setPaid: stored.some((x) => x.challengeId === SET_ID),
      };
    }, null);
  }

  return { liveChallenges, liveXp };
}
