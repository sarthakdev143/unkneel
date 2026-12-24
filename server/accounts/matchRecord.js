// One player's match record (CONTRACT 6.7): XP, held XP, career stats, the
// day, weapon kills, challenge progress and the supply drop, in one
// transaction. The accounts service owns the match end around it — the guard,
// the savepoint per person, the ratings, the funnel counters, and adopting a
// guest's new row on its sockets after the commit; this module only records
// the one person it is handed, with the pure scoring in rules.js.

import { randomInt } from 'node:crypto';
import { levelInfo, UNLOCKS, unlocksBetween } from '../../shared/progression.js';
import { drawFor, periods, utcDay, scoreMatch, SET_ID } from './rules.js';
import { seedOf, storedIds } from './view.js';

/** @typedef {import('./store.js').ProfileRow} ProfileRow */

/**
 * @param {{store: import('./store.js').Store|null, view: ReturnType<import('./view.js').createProfileView>}} opts
 */
export function createMatchRecord({ store, view }) {
  /**
   * One player's match, in one transaction: XP, held XP, career stats, the day, weapon
   * kills and challenge progress, all from the server's own tally.
   * @param {number} profileId @param {import('../../shared/types.js').MatchTally} tally
   * @param {import('../matchReport.js').MatchReport} report
   * @param {{rating: number, rd: number}|null} [rated] the new rating, worked out from everyone's before the match
   * @returns {import('../../shared/types.js').MatchProgress|null}
   */
  function recordOne(person, tally, report, rated = null, callsign = '') {
    return store.transaction(() => {
      let row = person.profileId > 0 ? store.getProfile(person.profileId) : store.getByGuest(person.guestId);
      // A guest merged by a sign-in that landed between the POST tick and now: its account takes the match.
      if (row && row.mergedInto) row = store.getProfile(row.mergedInto);
      // A guest's row is made by its first match that earned something (I1); one that earned
      // nothing still gets its (empty) progress, from a row of defaults, and nothing is written.
      let dry = false;
      if (!row) {
        if (person.profileId > 0 || !person.guestId) return null;
        if (tally.counted || tally.kills > 0 || tally.assists > 0) row = createGuestRow(person.guestId, report.wallMs);
        else {
          row = view.virtualGuestRow(person.guestId);
          dry = true;
        }
      }
      // A retried report (same record key) credits nobody twice: the receipt is claimed
      // inside this transaction, before any total moves, and rolls back with a failure.
      const recordKey = report.recordKey || null;
      if (!dry && recordKey && row.id > 0 && !store.addReceipt(row.id, recordKey)) return null;
      const killsBefore = dry ? new Map() : new Map(store.weaponKills(row.id).map((r) => [r.weapon, r.kills]));
      const per = periods(report.wallMs);
      const stored = dry ? [] : store.getChallenges(row.id, [per.daily.key, per.weekly.key]);
      const challenges = [];
      for (const [period, key] of /** @type {const} */ ([['daily', per.daily.key], ['weekly', per.weekly.key]])) {
        for (const def of drawFor(seedOf(row), key, period, storedIds(stored, key))) {
          const s = stored.find((x) => x.periodKey === key && x.challengeId === def.id);
          challenges.push({ def, periodKey: key, progress: s ? s.progress : 0, done: !!(s && s.doneAt > 0) });
        }
      }
      // One set bonus a person a day: its marker row says whether today's was paid (another room, a merged guest).
      const setPaid = stored.some((x) => x.periodKey === per.daily.key && x.challengeId === SET_ID);
      const score = scoreMatch({ row, tally, wallMs: report.wallMs, challenges, setPaid });
      const counted = !!tally.counted;
      // humanMatches counts counted matches with other people: a bots-only match is not one (ruling A1),
      // except among a player's first counted matches (A4, widened).
      const withPeople = counted && (!tally.botsOnly || score.exempt);
      const xpAfter = row.xp + score.xpGain;
      const heldAfter = row.heldXp + score.heldGain;
      // This week's XP (CONTRACT 6.7 "Leaderboards", the `weekly` board): it counts the same xpGain the
      // row's xp takes, so nothing that pays no XP moves it; a new week (or an old row's '' key) resets it.
      const week = score.xpGain > 0
        ? (row.weekKey === per.weekly.key ? { weekXp: row.weekXp + score.xpGain } : { weekKey: per.weekly.key, weekXp: score.xpGain })
        : {};
      if (!dry) store.updateProfile(row.id, {
        xp: xpAfter,
        heldXp: heldAfter,
        ...week,
        matches: row.matches + (counted ? 1 : 0),
        humanMatches: row.humanMatches + (withPeople ? 1 : 0),
        wins: row.wins + (counted && tally.won ? 1 : 0),
        kills: row.kills + tally.kills,
        deaths: row.deaths + tally.deaths,
        assists: row.assists + tally.assists,
        headshots: row.headshots + tally.headshots,
        shots: row.shots + tally.shots,
        hits: row.hits + tally.hits,
        lastMatchDay: score.lastMatchDay,
        ...(row.kind === 'guest' && callsign && callsign !== row.name ? { name: callsign } : {}),
        // The hidden rating (6.7 "Skill rating"): rateMatchPeople rated only a counted, matchmade match.
        ...(rated ? { rating: rated.rating, ratingRd: rated.rd, ratedMatches: row.ratedMatches + 1, ratedDay: utcDay(report.wallMs) } : {}),
      });
      if (!dry && withPeople) store.addWeaponKills(row.id, tally.killsBy);
      const masteryGained = [];
      if (!dry) {
        for (const m of view.masteryOf(row)) {
          if (m.tier > view.masteryTier(killsBefore.get(m.weapon) || 0)) masteryGained.push({ weapon: m.weapon, tier: m.tier });
        }
      }
      // Every third counted match: one uniform supply drop above the post-award level.
      let supplyDrop = null;
      if (!dry && counted && (row.matches + 1) % 3 === 0) {
        const owned = view.ownedIdsOf(row, levelInfo(xpAfter).level);
        const pool = UNLOCKS.filter((u) => (u.kind === 'camo' || u.kind === 'card' || u.kind === 'title') && u.level > levelInfo(xpAfter).level && !owned.has(u.id));
        if (pool.length > 0) {
          const pick = pool[randomInt(pool.length)];
          store.grantSupplyUnlock(row.id, pick.id);
          supplyDrop = { unlockId: pick.id, exhausted: false };
        } else supplyDrop = { unlockId: '', exhausted: true };
      }
      for (const u of score.challengeUpdates) {
        if (dry || (u.after === u.before && !u.completedNow)) continue;
        store.setChallenge(row.id, u.periodKey, u.def.id, u.after, u.done ? report.wallMs : 0);
      }
      if (!dry && score.lines.some((l) => l.key === 'dailySet')) store.setChallenge(row.id, per.daily.key, SET_ID, 1, report.wallMs);
      const levelBefore = levelInfo(row.xp).level;
      const levelAfter = levelInfo(xpAfter).level;
      return {
        matchId: report.matchId,
        counted,
        botsOnly: !!tally.botsOnly,
        xpFactor: score.xpFactor,
        lines: score.lines,
        xpBefore: row.xp,
        xpAfter,
        levelBefore,
        levelAfter,
        unlocked: unlocksBetween(levelBefore, levelAfter),
        challenges: score.challengeUpdates.map((u) => ({
          id: u.def.id, label: u.def.label, period: u.def.period, before: u.before, after: u.after, target: u.def.target, done: u.done, xp: u.def.xp,
        })),
        held: row.kind === 'guest',
        heldXp: heldAfter,
        supplyDrop,
        masteryGained,
        profileId: row.id,
        // For the funnel counters only (recordMatch takes it off before `progress` goes out).
        firstCounted: counted && row.matches === 0,
      };
    });
  }

  /** A guest's row, made with streak day 1, in one transaction (I1). @returns {ProfileRow} */
  function createGuestRow(guestId, now) {
    return store.transaction(() => {
      const r = store.createGuest(guestId, now);
      store.updateProfile(r.id, { streakDays: 1, lastLoginDay: utcDay(now) });
      return /** @type {ProfileRow} */ (store.getProfile(r.id));
    });
  }

  return { recordOne, createGuestRow };
}
