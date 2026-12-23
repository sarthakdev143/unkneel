// The accounts service (CONTRACT 6.7): who is on each socket (a guest or a
// Google account), sign-in and the one-time guest merge, the profile the
// client shows, and (later tasks) what a match earns. Optional everywhere:
// with no store, or a store that starts throwing, players still bind as
// guests with signed tokens, nothing is saved, and the game goes on.
//
// Never blocks play: binding a socket is a few synchronous keyed SQLite
// statements, no network and no await. Every store call goes through
// guard(), which logs a failing call site at most once a minute, and whose
// first failure of an outage tells every live socket once that progress is
// not being saved (7.3).

import { join } from 'node:path';
import { randomInt } from 'node:crypto';
import { SILENT_LOG } from '../log.js';
import { S2C } from '../../shared/protocol.js';
import { ERR } from '../../shared/constants.js';
import { sanitizeLoadout } from '../../shared/loadouts.js';
import { WEAPON_IDS } from '../../shared/weapons.js';
import { levelInfo, UNLOCKS, UNLOCK_BY_ID, loadoutSlotsFor, unlocksBetween, LOADOUT_SLOT_LEVELS } from '../../shared/progression.js';
import { SlidingWindow } from '../limits.js';
import { openStore, resolveDbFile } from './store.js';
import {
  loadSecret, newGuestId, signGuest, verifyGuestToken, signSession, verifySession, parseCookies, SESSION_COOKIE,
} from './tokens.js';
import { createGoogleVerifier } from './google.js';
import { isReferralCode, newReferralCode } from './referrals.js';
import { BMC, verifyBmcSignature, parseBmcEvent, describeDelivery } from './support.js';
import { drawFor, periods, touchStreak, streakBonus, utcDay, scoreMatch, advance, SET_ID } from './rules.js';
import { RATING, BOT_RATING, playerPerformance, rateMatch, inflateRd, mergeRatings, skillTier } from './rating.js';
import { createFunnel, FUNNEL, portalMetric, fromPortal } from './funnel.js';

/** @typedef {import('./store.js').Store} Store */
/** @typedef {import('./store.js').ProfileRow} ProfileRow */
/** @typedef {import('../../shared/types.js').ProfileView} ProfileView */
/** @typedef {import('../../shared/types.js').AccountConfig} AccountConfig */
/**
 * Who is on a socket (`conn.identity`). profileId 0 = nothing is saved (degraded).
 * A missing identity reads as a degraded guest everywhere.
 * @typedef {{kind: 'guest'|'account', profileId: number, guestId: string}} Identity
 */
/**
 * What the rooms know of a socket's skill (`conn.skill`, refreshed with its lobby card): its hidden
 * rating and its counted matches (0: a new profile, whose first Quick Play is the guided match).
 * null when the server cannot know (no store, a failing one, no identity): then the rooms behave as
 * if ratings did not exist. Never sent to a client.
 * @typedef {{rating: number, rd: number, matches: number}} Skill
 */

const DAY_MS = 86400000;
/** A failing call site is logged at most this often. */
const LOG_EVERY_MS = 60000;
/** What a player is told when the store starts failing (7.3): Home's degraded line, as a toast. */
const SAVE_FAIL_MESSAGE = 'Progress is not being saved right now.';
const NAME_MAX = 32;

/** The lobby card of a human the store knows nothing about. */
const PLAIN_CARD = Object.freeze({ level: 1, title: '', card: 'card_basic', camo: 'stock', supporter: false, guest: true });
const EQUIP_KINDS = new Set(['camo', 'card', 'title']);
const notAllowed = (message) => ({ code: ERR.NOT_ALLOWED, message });
/** Account writes (equip, saveLoadout) a profile may make: [writes, window ms] across all its sockets (I2). */
export const ACCOUNT_WRITES = Object.freeze([6, 3000]);
const TOO_MANY_WRITES = Object.freeze({ code: ERR.RATE_LIMIT, message: 'Too many changes. Wait a moment.' });

const DEFAULT_EQUIPPED = Object.freeze({ camo: 'stock', card: 'card_basic', title: '' });

/** Guests one account may absorb, ever (one merge per browser it first signs in on, up to this many). */
export const GUEST_MERGE_CAP = 3;
/** Guest rows that never played are removed after this many days (I1). */
export const GUEST_PRUNE_DAYS = 30;
/** Challenge rows of periods that started more than this many days ago are removed. */
const CHALLENGE_KEEP_DAYS = 14;
const MAINTENANCE_EVERY_MS = DAY_MS;

/**
 * What seeds a profile's challenge draw: a guest's id for guests (the same before and after it
 * has a row), the profile id for accounts.
 */
function seedOf(row) {
  return row.kind === 'guest' && row.guestId ? row.guestId : row.id;
}

/** A display name from Google: no control characters, trimmed, at most 32 characters. */
function cleanDisplayName(name) {
  // eslint-disable-next-line no-control-regex
  return String(name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NAME_MAX);
}

function emptyStats() {
  return { matches: 0, wins: 0, kills: 0, deaths: 0, assists: 0, headshots: 0, shots: 0, hits: 0, favWeapon: '' };
}

/**
 * @param {Object} opts
 * @param {Store|null} opts.store
 * @param {Buffer} opts.secret
 * @param {string} [opts.googleClientId] '' = Google sign-in is not set up
 * @param {{verify(idToken: string): Promise<{sub: string, email: string, name: string}>}|null} [opts.google] made from googleClientId when null
 * @param {boolean} [opts.production]
 * @param {() => number} [opts.wallNow] wall clock, ms epoch (2.3)
 * @param {import('../log.js').Logger} [opts.log]
 * @param {string} [opts.supportUrl]
 * @param {string} [opts.bmcSecret]
 * @param {boolean} [opts.devLogin] `?devlogin=` test accounts (DEV_LOGIN=1); never in production whatever this says (A6)
 */
export function createAccounts({
  store, secret, googleClientId = '', google = null, production = false, wallNow = Date.now, log = SILENT_LOG,
  supportUrl = '', bmcSecret = '', devLogin = false,
}) {
  const verifier = google || (googleClientId ? createGoogleVerifier({ clientId: googleClientId }) : null);
  const devEnabled = !!devLogin && !production;
  /** @type {Set<any>} */
  const conns = new Set();
  /** site -> wall ms of its last log line */
  const loggedAt = new Map();
  let failing = false;
  /** Sockets already told this outage that progress is not being saved (7.3): one notice a session, never per save. */
  const saveWarned = new Set();
  let noStoreLogged = false;
  /** @type {Map<number, SlidingWindow>} profile id -> its account-write budget */
  const writeBudget = new Map();
  /** @type {Map<number, boolean>} profiles to push at the next flush -> whether their rooms are re-sent too */
  const pending = new Map();
  let pushScheduled = false;
  /** @type {ReturnType<typeof setInterval>|null} */
  let maintenanceTimer = null;
  /** @type {ReturnType<typeof setTimeout>|null} the next 00:00 UTC (dayTurn) */
  let dayTimer = null;
  /** The profile push at each 00:00 UTC, two seconds past it (a wall clock may run a little behind). */
  function scheduleDayTurn() {
    const now = wallNow();
    dayTimer = setTimeout(() => {
      accounts.dayTurn();
      scheduleDayTurn();
    }, (utcDay(now) + 1) * DAY_MS - now + 2000);
    dayTimer.unref?.();
  }
  /** The anonymous daily counters (funnel.js): never a cause of a failed bind or record. */
  const funnel = createFunnel({ store, wallNow, log });

  /**
   * Tell one socket its progress is not being saved (7.3): the existing `error` message the client
   * toasts (EV.NET_ERROR), once per socket per outage — never per failed save, and nothing on recovery.
   * @param {any} conn
   */
  function warnSaveDown(conn) {
    if (saveWarned.has(conn)) return;
    saveWarned.add(conn);
    try {
      conn.sendMsg(S2C.ERROR, { code: ERR.SAVE_DOWN, message: SAVE_FAIL_MESSAGE });
    } catch (err) {
      saveWarned.delete(conn);
      logOnce('save notice', `accounts: save-failure notice failed for connection #${conn && conn.id} (${(err && err.message) || err})`);
    }
  }

  /** The outage's first failure reaches every live socket once; a socket binding later is told at attach. */
  function warnSaveDownClients() {
    for (const c of [...conns]) warnSaveDown(c);
  }

  /**
   * Run one store call. On a throw: log the site (once a minute), remember
   * the store is failing, and return the fallback.
   * @template T @param {string} site @param {() => T} fn @param {T} fallback @returns {T}
   */
  function guard(site, fn, fallback) {
    if (!store) return fallback;
    try {
      const out = fn();
      if (failing) {
        failing = false;
        saveWarned.clear();
        log.info('accounts: the store recovered; progress is being saved again');
      }
      return out;
    } catch (err) {
      if (!failing) {
        // The outage's first failure is an error, once: a dead disk must not hide behind one
        // throttled warn a minute while players silently stop being saved for (7.3).
        failing = true;
        log.error(`accounts: store failed (${(err && err.message) || err}); progress is not being saved`, err);
        warnSaveDownClients();
      }
      const now = wallNow();
      const last = loggedAt.get(site);
      if (last === undefined || now - last >= LOG_EVERY_MS) {
        loggedAt.set(site, now);
        log.warn(`accounts: ${site} failed (${(err && err.message) || err})`);
      }
      return fallback;
    }
  }

  /** Weapon mastery tiers (playbook M7): 50 bronze, 150 silver, 500 gold per gun. */
  function masteryTier(kills) {
    return kills >= 500 ? 3 : kills >= 150 ? 2 : kills >= 50 ? 1 : 0;
  }

  function masteryOf(row) {
    if (!row || row.id <= 0) return [];
    const by = new Map(store.weaponKills(row.id).map((r) => [r.weapon, r.kills]));
    return WEAPON_IDS.filter((id) => by.has(id)).map((id) => ({ weapon: id, kills: by.get(id), tier: masteryTier(by.get(id)) }));
  }

  function supplyIdsOf(row) {
    return row && row.id > 0 ? store.supplyUnlocks(row.id) : [];
  }

  /** Level grants plus supply-drop grants: the one entitlement every surface reads. */
  function ownedIdsOf(row, level) {
    const ids = new Set(UNLOCKS.filter((u) => u.level <= level && (row.id > 0 || DEFAULT_EQUIPPED[u.kind] === u.id)).map((u) => u.id));
    for (const id of supplyIdsOf(row)) ids.add(id);
    return ids;
  }

  /** What a row wears, kept only while its level (or a supply grant) still allows it. */
  function equippedOf(row, level) {
    const supply = new Set(supplyIdsOf(row));
    const pick = (kind, fallback) => {
      const id = row.equipped && row.equipped[kind];
      const u = typeof id === 'string' ? UNLOCK_BY_ID[id] : null;
      return u && u.kind === kind && (u.level <= level || supply.has(id)) ? id : fallback;
    };
    return { camo: pick('camo', 'stock'), card: pick('card', 'card_basic'), title: pick('title', '') };
  }

  function challengeViews(row, now) {
    const p = periods(now);
    const stored = row.id > 0 ? store.getChallenges(row.id, [p.daily.key, p.weekly.key]) : [];
    const out = [];
    for (const [period, info] of /** @type {const} */ ([['daily', p.daily], ['weekly', p.weekly]])) {
      for (const def of drawFor(seedOf(row), info.key, period, storedIds(stored, info.key))) {
        const s = stored.find((x) => x.periodKey === info.key && x.challengeId === def.id);
        out.push({
          id: def.id, period, label: def.label, progress: s ? Math.min(s.progress, def.target) : 0, target: def.target, xp: def.xp, done: !!(s && s.doneAt > 0), endsAt: info.endsAt,
        });
      }
    }
    return out;
  }

  /** The challenge ids a profile has stored for one period key (drawFor keeps a day begun under the old draw). */
  function storedIds(stored, key) {
    return stored.filter((x) => x.periodKey === key).map((x) => x.challengeId);
  }

  /**
   * The invite link of an account: its code and path, nothing counted (an invite earns nothing).
   * @returns {import('../../shared/types.js').ReferralView|null}
   */
  function referralOf(row) {
    return row.referralCode ? { code: row.referralCode, path: `/r/${row.referralCode}` } : null;
  }

  function statsOf(row) {
    const top = row.id > 0 ? store.weaponKills(row.id)[0] : null;
    return {
      matches: row.matches, wins: row.wins, kills: row.kills, deaths: row.deaths, assists: row.assists, headshots: row.headshots,
      shots: row.shots, hits: row.hits, favWeapon: top && top.kills > 0 ? top.weapon : '',
    };
  }

  /** The view of a profile nobody can save for (no store, a failing store, a vanished row). */
  function degradedView(identity) {
    return {
      kind: identity && identity.kind === 'account' ? 'account' : 'guest', name: '', xp: 0, ...levelInfo(0), heldXp: 0, equipped: { ...DEFAULT_EQUIPPED },
      owned: [], mastery: [], loadouts: [], loadoutSlots: 1, challenges: [], streak: { days: 0, bonusXp: 0 }, stats: emptyStats(),
      // The visible tier of the (unknowable, degraded) rating: the first band, label only.
      ...skillTier(RATING.START),
      referral: null, supporter: false, degraded: true,
    };
  }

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
          row = virtualGuestRow(person.guestId);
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
        for (const m of masteryOf(row)) {
          if (m.tier > masteryTier(killsBefore.get(m.weapon) || 0)) masteryGained.push({ weapon: m.weapon, tier: m.tier });
        }
      }
      // Every third counted match: one uniform supply drop above the post-award level.
      let supplyDrop = null;
      if (!dry && counted && (row.matches + 1) % 3 === 0) {
        const owned = ownedIdsOf(row, levelInfo(xpAfter).level);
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

  /** Every live socket of a row-less guest takes its new row. */
  function adoptGuestRow(guestId, profileId) {
    for (const c of conns) {
      const id = c.identity;
      if (!id || id.kind !== 'guest' || id.guestId !== guestId || id.profileId > 0) continue;
      c.identity = { ...id, profileId };
      accounts.refresh(c);
    }
  }

  /** A guest that has no row yet, as a row of defaults (for its view and its challenge draw). */
  function virtualGuestRow(guestId) {
    return {
      id: 0, kind: 'guest', guestId, googleSub: null, email: null, name: '', mergedInto: null, createdAt: wallNow(), xp: 0, heldXp: 0, matches: 0,
      humanMatches: 0, wins: 0, kills: 0, deaths: 0, assists: 0, headshots: 0, shots: 0, hits: 0, lastMatchDay: -1, streakDays: 0, lastLoginDay: -1,
      sessionEpoch: 0, referralCode: null, referredBy: null, leanUntil: 0, supporter: 0, equipped: {}, loadouts: [], adsWatched: 0, friendsSpent: 0,
      rating: RATING.START, ratingRd: RATING.START_RD, ratedMatches: 0, ratedDay: -1, weekKey: '', weekXp: 0,
    };
  }

  /** The ProfileView of a row (a real one, or a row-less guest's virtual one). */
  function buildView(row) {
    const now = wallNow();
    const info = levelInfo(row.xp);
    const account = row.kind === 'account';
    // A guest owns, wears and keeps loadouts by its level as an account does: its row is the server's
    // (keyed by its signed guest token) and so is its XP. Only the invite link is an account's.
    return {
      kind: row.kind, name: row.name, xp: row.xp, level: info.level, into: info.into, need: info.need, heldXp: row.heldXp,
      equipped: equippedOf(row, info.level),
      // A guest with no row yet (it has earned nothing: I1) has nothing to keep a pick in, so it owns
      // only what it wears; its first match that earns something makes the row.
      owned: [...ownedIdsOf(row, info.level)],
      mastery: masteryOf(row),
      loadouts: row.loadouts || [],
      loadoutSlots: loadoutSlotsFor(info.level),
      challenges: challengeViews(row, now),
      streak: { days: row.streakDays, bonusXp: streakBonus(row.streakDays) },
      // The visible tier label derived from the hidden rating (rating.js skillTier): never the number.
      ...skillTier(row.rating),
      stats: statsOf(row),
      referral: account ? referralOf(row) : null,
      supporter: row.supporter > 0,
      degraded: false,
    };
  }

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

  /** The lobby card of a row (or of a human the store knows nothing about). */
  function cardOf(row, identity) {
    if (!row) return { ...PLAIN_CARD, guest: !identity || identity.kind !== 'account' };
    const level = levelInfo(row.xp).level;
    const eq = equippedOf(row, level);
    return { level, title: eq.title ? UNLOCK_BY_ID[eq.title].name : '', card: eq.card, camo: eq.camo, supporter: row.supporter > 0, guest: row.kind !== 'account' };
  }

  /** The Skill of a socket from its row (or a row-less guest's start); null when nothing can be known. */
  function skillOf(row, identity) {
    if (row) return { rating: row.rating, rd: row.ratingRd, matches: row.matches };
    if (store && !failing && identity && identity.kind === 'guest' && identity.guestId && !(identity.profileId > 0)) {
      return { rating: RATING.START, rd: RATING.START_RD, matches: 0 };
    }
    return null;
  }

  /**
   * The row an equip or a loadout save writes to: an account's, or a guest's (adopted by its sockets
   * when they did not know it yet). null: a guest that has earned nothing yet (no row: level 1), a
   * merged guest, or a store that cannot answer.
   * @param {Identity} identity @param {string} site
   */
  function writableRow(identity, site) {
    if (identity.profileId > 0) return guard(site, () => store.getProfile(identity.profileId), null);
    if (identity.kind !== 'guest' || !identity.guestId) return null;
    const row = guard(site, () => store.getByGuest(identity.guestId), null);
    if (!row || row.mergedInto) return null;
    adoptGuestRow(identity.guestId, row.id);
    return row;
  }

  /** One account write by a profile (equip, saveLoadout), unless it used up ACCOUNT_WRITES (I2). */
  function takeWrite(profileId) {
    let w = writeBudget.get(profileId);
    if (!w) {
      if (writeBudget.size >= 4096) writeBudget.delete(writeBudget.keys().next().value);
      w = new SlidingWindow(ACCOUNT_WRITES[0], ACCOUNT_WRITES[1]);
      writeBudget.set(profileId, w);
    }
    return w.allow(performance.now());
  }

  /**
   * Tell a profile's sockets (and, for a lobby-card change, their rooms) at the next
   * setImmediate: changes in one loop turn are sent once, one roomState per room (I2).
   */
  function schedulePush(profileId, rooms) {
    pending.set(profileId, (pending.get(profileId) || false) || rooms);
    if (pushScheduled) return;
    pushScheduled = true;
    setImmediate(flushPushes);
  }

  function flushPushes() {
    pushScheduled = false;
    const batch = [...pending];
    pending.clear();
    const roomsSent = new Set();
    // Every socket's card first, then the sends: a room re-sent for one tab shows the other tabs' new card too.
    // It runs from setImmediate: a socket or a room that throws skips only itself, and is logged.
    const each = (c, fn) => {
      try {
        fn(c);
      } catch (err) {
        logOnce('push', `accounts: profile push failed for connection #${c && c.id} (${(err && err.message) || err})`);
      }
    };
    const sockets = batch.map(([profileId, rooms]) => [accounts.connectionsOf(profileId), rooms]);
    for (const [list] of sockets) for (const c of list) each(c, accounts.refresh);
    for (const [list, rooms] of sockets) {
      for (const c of list) {
        each(c, accounts.sendProfile);
        if (rooms && c.roomCode && !roomsSent.has(c.roomCode)) {
          roomsSent.add(c.roomCode);
          each(c, identityChanged);
        }
      }
    }
  }

  /** A log line for a site at most once a minute (deliveries from outside are not a log flood). */
  function logOnce(site, message) {
    const now = wallNow();
    const last = loggedAt.get(site);
    if (last !== undefined && now - last < LOG_EVERY_MS) return;
    loggedAt.set(site, now);
    log.warn(message);
  }

  /** Tell the rooms a socket's card changed (they re-broadcast). */
  function identityChanged(conn) {
    try {
      accounts.onIdentityChanged(conn);
    } catch (err) {
      log.error('accounts: identity change handler failed', err);
    }
  }

  /** The account a sign-in names, created when new. Runs inside a transaction. */
  function findOrCreateAccount({ sub, email, name, now, refCode }) {
    let row = store.getByGoogle(sub);
    if (!row) {
      // A brand-new account that arrives through a friend's link records who invited it (6.7); it earns nothing.
      const code = typeof refCode === 'string' ? refCode.toUpperCase() : '';
      const inviter = isReferralCode(code) ? store.getByReferralCode(code) : null;
      const referredBy = inviter && inviter.kind === 'account' ? inviter.id : null;
      const referralCode = newReferralCode(() => randomInt(0, 0x100000000) / 0x100000000, (c) => !!store.getByReferralCode(c));
      row = store.createAccount({ googleSub: sub, email, name, now, referralCode, referredBy });
      if (referredBy) store.addReferral(row.id, referredBy);
    } else if ((email && row.email !== email) || (name && !row.name)) {
      store.updateProfile(row.id, { email: email || row.email, name: row.name || name });
      row = /** @type {ProfileRow} */ (store.getProfile(row.id));
    }
    return row;
  }

  /** A donation for one account: the cosmetic Supporter badge, and nothing else (6.7). Inside a transaction. */
  function applySupport(profileId) {
    if (store.getProfile(profileId)) store.updateProfile(profileId, { supporter: 1 });
  }

  /**
   * The guest a hello or sign-in token names: null for a forged, expired or deleted one. A deleted
   * guest (revoked in the store, migration 8) binds exactly like an unknown token: a fresh guest.
   * @param {string} [token]
   * @returns {{guestId: string, legacy: boolean}|null}
   */
  function guestTokenOf(token) {
    const verified = verifyGuestToken(secret, token, Math.floor(wallNow() / 1000));
    if (!verified) return null;
    if (store && guard('bind', () => store.isGuestRevoked(verified.guestId), false)) return null;
    return verified;
  }

  /** The shared tail of Google and dev sign-in: account, merge, session, rebind. */
  function signIn({ sub, email, name }, guestToken, refCode) {
    if (!store) throw new Error('store');
    const now = wallNow();
    const guestId = guestTokenOf(guestToken)?.guestId || null;
    const { row, merged, mergeCapped } = store.transaction(() => {
      const account = findOrCreateAccount({ sub, email, name: cleanDisplayName(name), now, refCode });
      // A donation that arrived for this email before it had an account gives its badge now.
      if (email && store.takePendingSupport(email).length > 0) applySupport(account.id);
      // At most GUEST_MERGE_CAP guests ever fold into one account: past that the player is signed in
      // and the guest stays as it was (guest daily bonuses cannot be farmed into one account).
      const g = guestId ? store.getByGuest(guestId) : null;
      const capped = !!g && g.kind === 'guest' && !g.mergedInto && g.id !== account.id && store.countMergedInto(account.id) >= GUEST_MERGE_CAP;
      return { row: account, merged: guestId && !capped ? accounts.mergeGuest(guestId, account.id) : 0, mergeCapped: capped };
    });
    const sessionToken = signSession(secret, row.id, row.sessionEpoch, Math.floor(now / 1000));
    if (guestId) accounts.rebindGuest(guestId, row.id);
    return { profileId: row.id, sessionToken, merged, mergeCapped };
  }

  const accounts = {
    secret,
    store,
    log,
    wallNow,
    supportUrl,
    bmcSecret,
    production,
    guard,
    /** True when nothing can be saved: no store, or the store's last call failed. */
    get degraded() {
      return !store || failing;
    },

    /** @returns {AccountConfig} */
    config() {
      // The support link promises a Supporter badge: it is offered only when one can be granted,
      // with the webhook that grants it and Google sign-in (the badge goes on an account) set up.
      return { google: googleClientId, dev: devEnabled, support: supportUrl && bmcSecret && googleClientId ? supportUrl : '' };
    },

    /**
     * The account a `bl_session` cookie names, when the token is genuine and its epoch current.
     * @param {string|undefined} cookieHeader @returns {{profileId: number, epoch: number}|null}
     */
    sessionOf(cookieHeader) {
      const token = parseCookies(cookieHeader)[SESSION_COOKIE];
      if (!token || !store) return null;
      const s = verifySession(secret, token, Math.floor(wallNow() / 1000));
      if (!s) return null;
      const row = guard('session lookup', () => store.getProfile(s.profileId), null);
      return row && row.kind === 'account' && row.sessionEpoch === s.epoch ? { profileId: row.id, epoch: row.sessionEpoch } : null;
    },

    /**
     * The account a `bl_session` cookie names, when the token is genuine and its epoch current.
     * @param {string|undefined} cookieHeader @returns {number} profile id, 0 = none
     */
    sessionFromCookie(cookieHeader) {
      return accounts.sessionOf(cookieHeader)?.profileId || 0;
    },

    /**
     * Bind a greeted socket: the account of its upgrade cookie, else the guest of its token
     * (or a brand-new guest). Never throws.
     * @param {any} conn @param {string} [guestToken]
     * @returns {{guestToken?: string}} a new signed guest token when one was minted
     */
    bindHello(conn, guestToken) {
      const now = wallNow();
      const nowSec = Math.floor(now / 1000);
      const reply = {};
      const verified = guestTokenOf(guestToken);
      let guestId = verified ? verified.guestId : null;
      let guestRow = null;
      if (guestId) {
        guestRow = guard('bind', () => store.getByGuest(/** @type {string} */ (guestId)), null);
        // A merged guest's progress lives in its account now: this browser starts a new guest.
        if (guestRow && guestRow.mergedInto) {
          guestId = null;
          guestRow = null;
        }
      }
      if (!guestId) {
        guestId = newGuestId();
        reply.guestToken = signGuest(secret, guestId, nowSec);
      } else if (verified.legacy) {
        // An undated token from before expiry existed: same guest, a dated replacement so it expires too.
        reply.guestToken = signGuest(secret, guestId, nowSec);
      }
      const gid = guestId;
      const sessionId = conn.sessionProfileId > 0 ? conn.sessionProfileId : 0;
      const today = utcDay(now);
      /** A profile seen on an earlier day is back (the funnel's `returned`). */
      let returning = false;
      /** @type {Identity} */
      const identity = guard('bind', () => {
        // A hello never writes a new row: a guest has none until it earns something (I1).
        const row = sessionId ? store.getProfile(sessionId) : guestRow || store.getByGuest(gid);
        const staleSession = sessionId && conn.sessionEpoch != null && row && row.sessionEpoch !== conn.sessionEpoch;
        if (!row || row.mergedInto || (sessionId && (row.kind !== 'account' || staleSession))) return { kind: 'guest', profileId: 0, guestId: gid };
        const streak = touchStreak(row, today);
        if (streak) store.updateProfile(row.id, streak);
        returning = !!streak && row.lastLoginDay >= 0 && row.lastLoginDay < today;
        return { kind: row.kind, profileId: row.id, guestId: gid };
      }, { kind: 'guest', profileId: 0, guestId: gid });
      conn.identity = identity;
      if (returning) {
        funnel.bump(FUNNEL.RETURNED, today);
        if (fromPortal(conn)) funnel.bump(portalMetric(FUNNEL.RETURNED), today);
      }
      accounts.attach(conn);
      accounts.refresh(conn);
      return reply;
    },

    /** A human loaded into a match (the RoomManager): the funnel's first or second start. @param {any} conn */
    noteMatchStart(conn) {
      funnel.started(conn);
    },

    /**
     * The humans seated in rooms right now (the RoomManager, twice a second), and of them those on
     * CrazyGames sockets: the day's peaks. @param {number} n @param {number} [portal]
     */
    notePlayers(n, portal = 0) {
      funnel.players(n, portal);
    },

    attach(conn) {
      conns.add(conn);
      // A socket that binds into an ongoing outage (its own bind may have been the first failure):
      // its one notice for this outage, here (7.3).
      if (failing) warnSaveDown(conn);
    },

    /**
     * The row of a socket's guest, made now when it has none (with streak day 1, one
     * transaction); every socket of that guest adopts it. Accounts return their id.
     * @param {any} conn @returns {number} profile id, 0 when nothing can be saved
     */
    ensureProfile(conn) {
      const idn = conn && conn.identity;
      if (!idn) return 0;
      if (idn.profileId > 0 || idn.kind !== 'guest' || !idn.guestId) return idn.profileId > 0 ? idn.profileId : 0;
      const row = guard('guest row', () => {
        const found = store.getByGuest(idn.guestId);
        if (found && found.mergedInto) return null;
        return found || createGuestRow(idn.guestId, wallNow());
      }, null);
      if (!row) return 0;
      adoptGuestRow(idn.guestId, row.id);
      return row.id;
    },

    /**
     * Housekeeping (startup and daily): never-played guest rows older than GUEST_PRUNE_DAYS
     * and challenge rows of periods older than CHALLENGE_KEEP_DAYS go.
     * @returns {{guests: number, challenges: number}}
     */
    maintain() {
      const now = wallNow();
      const out = guard('maintenance', () => ({
        guests: store.pruneGuests(now - GUEST_PRUNE_DAYS * DAY_MS),
        challenges: store.pruneChallenges(new Date(now - CHALLENGE_KEEP_DAYS * DAY_MS).toISOString().slice(0, 10)),
      }), { guests: 0, challenges: 0 });
      if (out.guests || out.challenges) log.info(`accounts: removed ${out.guests} never-played guest(s) and ${out.challenges} old challenge row(s)`);
      return out;
    },

    /** Run maintain() now and once a day until close(). */
    startMaintenance() {
      if (!store || maintenanceTimer) return;
      accounts.maintain();
      maintenanceTimer = setInterval(() => accounts.maintain(), MAINTENANCE_EVERY_MS);
      maintenanceTimer.unref?.();
      scheduleDayTurn();
    },

    /**
     * 00:00 UTC (progression): a new day draws new dailies, so every live socket gets its profile again, and
     * Home shows the new three and their reset at once, never yesterday's with "now".
     */
    dayTurn() {
      for (const c of conns) if (c.identity) accounts.sendProfile(c);
    },

    detach(conn) {
      conns.delete(conn);
      saveWarned.delete(conn);
    },

    /** Live connections bound to a profile. @param {number} profileId */
    connectionsOf(profileId) {
      const out = [];
      if (!(profileId > 0)) return out;
      for (const c of conns) if (c.identity && c.identity.profileId === profileId) out.push(c);
      return out;
    },

    /**
     * @param {Identity|null|undefined} identity
     * @returns {ProfileView}
     */
    profileView(identity) {
      const id = identity && identity.profileId > 0 ? identity.profileId : 0;
      if (!id) {
        // A guest that has not earned anything yet: a fresh view, not a broken store.
        if (store && !failing && identity && identity.kind === 'guest' && identity.guestId) return buildView(virtualGuestRow(identity.guestId));
        return degradedView(identity);
      }
      const view = guard('profile', () => {
        const row = store.getProfile(id);
        return row ? buildView(row) : null;
      }, null);
      return view || degradedView(identity);
    },

    /** `profile` to one socket. */
    sendProfile(conn) {
      conn.sendMsg(S2C.PROFILE, { profile: accounts.profileView(conn.identity) });
    },

    /** `profile` to every live socket of a profile. @param {number} profileId */
    pushProfile(profileId) {
      for (const c of accounts.connectionsOf(profileId)) {
        accounts.refresh(c);
        accounts.sendProfile(c);
      }
    },

    /**
     * The lobby card of an identity: guests show their level only; accounts what they
     * equipped, as long as they still own it.
     * @param {Identity|null|undefined} identity
     * @returns {{level: number, title: string, card: string, camo: string, supporter: boolean, guest: boolean}}
     */
    cosmetics(identity) {
      const id = identity && identity.profileId > 0 ? identity.profileId : 0;
      return cardOf(id ? guard('cosmetics', () => store.getProfile(id), null) : null, identity);
    },

    /**
     * What the rooms know of an identity's skill (the Skill typedef); null when nothing can be known.
     * @param {Identity|null|undefined} identity @returns {Skill|null}
     */
    skill(identity) {
      const id = identity && identity.profileId > 0 ? identity.profileId : 0;
      return skillOf(id ? guard('skill', () => store.getProfile(id), null) : null, identity);
    },

    /** Re-read a socket's lobby card (`conn.cosmetics`, what roomState shows) and its skill (`conn.skill`): one read. */
    refresh(conn) {
      const identity = conn.identity;
      const id = identity && identity.profileId > 0 ? identity.profileId : 0;
      const row = id ? guard('cosmetics', () => store.getProfile(id), null) : null;
      conn.cosmetics = cardOf(row, identity);
      conn.skill = skillOf(row, identity);
    },

    /**
     * Equip an owned finish (camo), card or title (`id: ''` takes it off). Accounts and guests alike:
     * what the profile's level has unlocked, nothing above it.
     * @param {Identity|null|undefined} identity @param {string} kind @param {string} id
     * @returns {null|{code: string, message: string}}
     */
    equip(identity, kind, id) {
      if (!identity) return notAllowed('Your progress cannot be saved right now.');
      if (!EQUIP_KINDS.has(kind) || typeof id !== 'string') return notAllowed('Not unlocked yet.');
      const row = writableRow(identity, 'equip');
      if (!row && identity.kind === 'account') return notAllowed('Your progress cannot be saved right now.');
      const level = row ? levelInfo(row.xp).level : 1;
      const u = id && Object.hasOwn(UNLOCK_BY_ID, id) ? UNLOCK_BY_ID[id] : null;
      if (id && (!u || u.kind !== kind || (u.level > level && !supplyIdsOf(row).includes(id)))) return notAllowed('Not unlocked yet.');
      // A guest that has earned nothing yet has no row to keep a pick in (I1): what it wears already is
      // fine, anything else waits for its first match.
      if (!row) return (DEFAULT_EQUIPPED[kind] || '') === id ? null : notAllowed('Play a match first to wear that.');
      // Already so: nothing to write, nothing to tell anyone (I2).
      if ((row.equipped[kind] || '') === id) return null;
      if (!takeWrite(row.id)) return TOO_MANY_WRITES;
      const equipped = { ...row.equipped };
      if (id) equipped[kind] = id;
      else delete equipped[kind];
      if (!guard('equip', () => (store.updateProfile(row.id, { equipped }), true), false)) return notAllowed('Your progress cannot be saved right now.');
      schedulePush(row.id, true);
      return null;
    },

    /**
     * Keep a loadout in one of the profile's slots (1, a 2nd at level 5, a 3rd at 15): an account's or
     * a guest's, by its level.
     * @param {Identity|null|undefined} identity @param {number} slot @param {any} loadout (sanitised here)
     * @returns {null|{code: string, message: string}}
     */
    saveLoadout(identity, slot, loadout) {
      if (!identity) return notAllowed('Your progress cannot be saved right now.');
      const row = writableRow(identity, 'save loadout');
      if (!row && identity.kind === 'account') return notAllowed('Your progress cannot be saved right now.');
      if (!Number.isInteger(slot) || slot < 0 || slot >= loadoutSlotsFor(row ? levelInfo(row.xp).level : 1)) {
        return notAllowed(Number.isInteger(slot) && slot > 0 && slot < LOADOUT_SLOT_LEVELS.length ? `That loadout slot unlocks at level ${LOADOUT_SLOT_LEVELS[slot]}.` : 'No such loadout slot.');
      }
      // A guest that has earned nothing yet has one slot: the kit its browser keeps. Nothing to save.
      if (!row) return null;
      const loadouts = row.loadouts.slice(0, LOADOUT_SLOT_LEVELS.length);
      while (loadouts.length < slot) loadouts.push(sanitizeLoadout(undefined));
      loadouts[slot] = sanitizeLoadout(loadout);
      if (JSON.stringify(loadouts) === JSON.stringify(row.loadouts)) return null;
      if (!takeWrite(row.id)) return TOO_MANY_WRITES;
      if (!guard('save loadout', () => (store.updateProfile(row.id, { loadouts }), true), false)) return notAllowed('Your progress cannot be saved right now.');
      schedulePush(row.id, false);
      return null;
    },

    /**
     * One public leaderboard (CONTRACT 6.7 "Leaderboards"), rows as the store makes them
     * (profileId included for the HTTP layer's `you` mark only); null when no store can answer.
     * The `weekly` board is the week of the accounts wall clock (never the client's).
     * @param {string} board @param {number} [limit]
     */
    leaderboard(board, limit) {
      if (!store) return null;
      return guard('leaderboard', () => store.leaderboard(board, limit, periods(wallNow()).weekly.key), null);
    },

    /** Called after a socket's identity or lobby card changed in place: the server re-broadcasts its room. @type {(conn: any) => void} */
    onIdentityChanged: () => {},

    /**
     * Google sign-in: verify the credential, find or create the account, merge the
     * guest of this browser (once), rebind that guest's live sockets.
     * @param {string} credential @param {string} [guestToken] @param {string} [_refCode] (Task 8)
     * @returns {Promise<{profileId: number, sessionToken: string, merged: number}>}
     */
    async signInGoogle(credential, guestToken, refCode) {
      if (!store) throw new Error('store');
      if (!verifier) throw new Error('google sign-in is not set up');
      const who = await verifier.verify(credential);
      return signIn(who, guestToken, refCode);
    },

    /**
     * A local test account (`?devlogin=<name>`); refused in production.
     * @param {string} name a sanitised callsign @param {string} [guestToken]
     */
    signInDev(name, guestToken) {
      if (!devEnabled) throw new Error('dev sign-in is off (DEV_LOGIN=1 turns it on outside production)');
      const lower = String(name).toLowerCase();
      return signIn({ sub: `dev:${lower}`, email: `${lower}@dev.local`, name }, guestToken);
    },

    /** Every session of the account ends (the epoch moves on). @param {number} profileId */
    signOut(profileId) {
      guard('sign out', () => store.durable(() => {
        const row = store.getProfile(profileId);
        if (row) store.updateProfile(profileId, { sessionEpoch: row.sessionEpoch + 1 });
      }), undefined);
    },

    /**
     * Delete an account and everything saved for it (CONTRACT 6.7 "Deleting an account"): the
     * profile, its child rows, the guests it merged, its held donations. The replay ledger and the
     * anonymous counters stay. Live sockets of the account play on as row-less guests (a guest
     * token stays valid and simply has no row); the old session cookie names nothing, so every
     * old token is a guest. `null` when there was nothing to delete (or no store).
     * @param {number} profileId @returns {null|object} the deleted counts
     */
    deleteAccount(profileId) {
      const out = guard('delete account', () => store.durable(() => store.deleteProfile(profileId, wallNow())), null);
      if (!out) return null;
      const { mergedGuestIds, ...counts } = out;
      for (const pid of [profileId, ...mergedGuestIds]) writeBudget.delete(pid);
      for (const c of [...conns]) {
        if (c.sessionProfileId === profileId) c.sessionProfileId = 0;
        if (!c.identity || c.identity.kind !== 'account' || c.identity.profileId !== profileId) continue;
        c.identity = { kind: 'guest', profileId: 0, guestId: c.identity.guestId || '' };
        accounts.refresh(c);
        accounts.sendProfile(c);
        identityChanged(c);
      }
      return counts;
    },

    /**
     * Delete one guest's saved progress, through its signed guest token. A merged guest is
     * refused (`null`): its data already lives in the account, which is deleted by signing in.
     * Its live sockets become row-less guests; the token stays valid and a later match makes a
     * fresh row. @param {string} guestId @returns {null|object} the deleted counts
     */
    deleteGuest(guestId) {
      const row = guard('delete guest', () => store.getByGuest(guestId), null);
      if (!row || row.mergedInto) return null;
      const out = guard('delete guest', () => store.durable(() => store.deleteProfile(row.id, wallNow())), null);
      if (!out) return null;
      const { mergedGuestIds, ...counts } = out;
      for (const pid of [row.id, ...mergedGuestIds]) writeBudget.delete(pid);
      for (const c of [...conns]) {
        if (!c.identity || c.identity.kind !== 'guest' || c.identity.guestId !== guestId) continue;
        c.identity = { ...c.identity, profileId: 0 };
        accounts.refresh(c);
        accounts.sendProfile(c);
        identityChanged(c);
      }
      return counts;
    },

    /**
     * Everything saved for an identity, for the player to keep (CONTRACT 6.7 "Exporting your
     * data"): the profile view the client already sees, the full per-weapon table, the supply
     * unlocks and this week's XP. The hidden skill rating and the Google subject are never
     * included. null when the identity has no row (nothing is saved for it).
     * @param {Identity|null|undefined} identity @returns {object|null}
     */
    exportData(identity) {
      if (!identity) return null;
      return guard('export', () => {
        const id = identity.profileId > 0 ? identity.profileId : 0;
        const row = id ? store.getProfile(id) : identity.kind === 'guest' && identity.guestId ? store.getByGuest(identity.guestId) : null;
        if (!row) return null;
        return {
          format: 'unkneel.export',
          version: 1,
          exportedAt: new Date(wallNow()).toISOString(),
          account: row.kind === 'account'
            ? { kind: row.kind, name: row.name, email: row.email, createdAt: row.createdAt, supporter: row.supporter > 0, referralCode: row.referralCode }
            : { kind: row.kind, createdAt: row.createdAt },
          profile: buildView(row),
          weaponKills: store.weaponKills(row.id),
          supplyUnlocks: store.supplyUnlocks(row.id),
          week: { key: row.weekKey, xp: row.weekXp },
        };
      }, null);
    },

    /**
     * Fold a guest's progress into an account, once.
     * @param {string} guestId @param {number} accountId @returns {number} the XP merged (0 when already merged)
     */
    mergeGuest(guestId, accountId) {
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
    },

    /**
     * Every live socket of a guest becomes the account, in place: it keeps its
     * room and its player; it gets the new profile.
     * @param {string} guestId @param {number} accountId
     */
    rebindGuest(guestId, accountId) {
      for (const c of [...conns]) {
        if (!c.identity || c.identity.guestId !== guestId) continue;
        c.identity = { ...c.identity, kind: 'account', profileId: accountId, guestId };
        accounts.refresh(c);
        accounts.sendProfile(c);
        identityChanged(c);
      }
    },

    /**
     * A human's active (not done) challenges right now, for the live ticks of a match.
     * @param {Identity|null|undefined} identity
     * @returns {Array<{id: string, label: string, metric: string, mode: 'sum'|'max', target: number, base: number}>}
     */
    liveChallenges(identity) {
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
    },

    /**
     * Where a human's XP stands as a match starts, for its live level (live.js): the row's XP, its
     * counted matches (the first-3 rule) and its level (`said`: the highest level told so far). A
     * row-less guest starts at 0; null when nothing can be known (no identity, no store, a failing one).
     * @param {Identity|null|undefined} identity
     * @returns {{profileId: number, xp: number, matches: number, said: number}|null}
     */
    liveXp(identity) {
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
    },

    /**
     * Record what a finished match earned each human (after the tick: Room.onMatchResult).
     * The whole match end is ONE transaction (one commit, I3); each person's record runs in
     * its own savepoint, so a failure for one is logged and rolls back that person alone.
     * One person on several sockets in the match (tabs of one guest or account) is recorded
     * once, from its best tally (most kills, then the first), and every one of those sockets
     * gets the same `progress`, then the new `profile`.
     * @param {import('../matchReport.js').MatchReport} report
     */
    recordMatch(report) {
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
          const ratings = guard('rate match', () => rateMatchPeople(report, people), new Map());
          let firsts = 0;
          /** Of them, people playing on a CrazyGames socket (the funnel's cg: twins). */
          let portalFirsts = 0;
          for (const [key, person] of people) {
            const sockets = person.sockets;
            let best = sockets[0];
            for (const pl of sockets) if (pl.tally.kills > best.tally.kills) best = pl;
            const callsign = sockets.map((pl) => String(pl.conn?.name || '').trim()).find(Boolean) || '';
            const result = guard('record match', () => store.savepoint(() => recordOne(person, best.tally, report, ratings.get(key) || null, callsign)), null);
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
        accounts.pushProfile(profileId);
      }
    },

    /**
     * A Buy Me a Coffee delivery (`POST /api/webhooks/bmc`), its body exactly as received.
     * @param {Buffer} raw @param {Record<string, any>} headers
     * @returns {{status: number, body: object}}
     */
    supportWebhook(raw, headers) {
      if (!bmcSecret || !store) return { status: 503, body: { error: 'unavailable' } };
      if (!verifyBmcSignature(raw, headers, bmcSecret)) {
        logOnce('bmc refused', `accounts: bmc webhook refused (bad or missing signature): ${describeDelivery(headers, null)}`);
        return { status: 401, body: { error: 'signature' } };
      }
      let json;
      try {
        json = JSON.parse(raw.toString('utf8'));
      } catch {
        logOnce('bmc json', `accounts: bmc webhook refused (not JSON): ${describeDelivery(headers, null)}`);
        return { status: 400, body: { error: 'json' } };
      }
      const ev = parseBmcEvent(json);
      if (!ev) {
        logOnce('bmc ignored', `accounts: bmc webhook ignored (no supporter email or event id): ${describeDelivery(headers, json)}`);
        return { status: 200, body: { ok: true, ignored: true } };
      }
      if (!BMC.GRANT_TYPES.includes(ev.type)) return { status: 200, body: { ok: true, ignored: true } };
      if (production && !ev.live) return { status: 200, body: { ok: true, test: true } };
      const now = wallNow();
      // A donation BMC is told about must survive a power cut: committed with a full fsync.
      const outcome = guard('bmc webhook', () => store.durable(() => {
        // Keyed by type and id (ids of different event kinds may share numbers).
        const key = `bmc:${ev.type}:${ev.eventId}`;
        if (!store.markWebhook('bmc', key, now)) return { duplicate: true };
        const matched = store.accountsByEmail(ev.email);
        if (matched.length === 0) {
          store.addPendingSupport(ev.email, key, now);
          return { held: true };
        }
        for (const row of matched) applySupport(row.id);
        return { granted: matched.map((r) => r.id) };
      }), null);
      if (!outcome) return { status: 503, body: { error: 'unavailable' } };
      if (outcome.duplicate) return { status: 200, body: { ok: true, duplicate: true } };
      if (outcome.held) {
        log.warn(`accounts: bmc webhook unmatched (no account with that email yet; held until it signs in): ${describeDelivery(headers, json)}`);
        return { status: 200, body: { ok: true, held: true } };
      }
      for (const id of outcome.granted) accounts.pushProfile(id);
      return { status: 200, body: { ok: true, granted: outcome.granted.length } };
    },

    close() {
      if (maintenanceTimer) clearInterval(maintenanceTimer);
      maintenanceTimer = null;
      if (dayTimer) clearTimeout(dayTimer);
      dayTimer = null;
      try {
        store?.close();
      } catch {
        // already closed
      }
    },
  };
  return accounts;
}

/**
 * The accounts of a real server, from the environment (CONTRACT 6.7).
 * @param {{env?: Record<string, string|undefined>, dataDir: string, log?: import('../log.js').Logger}} opts
 */
export async function createAccountsFromEnv({ env = process.env, dataDir, log = SILENT_LOG }) {
  // Production unless explicitly development: a server started with NODE_ENV unset (the usual
  // `npm start` / `npm run play`) must not grow dev-login or test-webhook behaviour by default.
  // Local tooling opts in with NODE_ENV=development (and DEV_LOGIN=1 for dev sign-in).
  const production = String(env.NODE_ENV || '').trim().toLowerCase() !== 'development';
  const dir = env.DATA_DIR || dataDir;
  const dbFile = resolveDbFile(dir);
  const store = await openStore({ file: dbFile, log });
  const secret = loadSecret({ env, dataDir: dir, production, log });
  // Ruling A6: dev sign-in is opt-in, and never in production.
  const devLogin = env.DEV_LOGIN === '1' && !production;
  if (env.DEV_LOGIN === '1' && production) log.warn('accounts: DEV_LOGIN=1 is ignored in production');
  const accounts = createAccounts({
    devLogin,
    store,
    secret,
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    production,
    log,
    supportUrl: env.BMC_PAGE_URL || '',
    bmcSecret: env.BMC_WEBHOOK_SECRET || '',
  });
  log.info(`accounts: ${store ? `saving to ${dbFile}` : 'no database (degraded: progress is not saved)'}; Google sign-in ${accounts.config().google ? 'on' : 'not set up'}`);
  return accounts;
}
