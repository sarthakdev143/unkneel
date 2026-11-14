// The accounts service (CONTRACT 6.7): who is on each socket (a guest or a
// Google account), sign-in and the one-time guest merge, the profile the
// client shows, and (later tasks) what a match earns. Optional everywhere:
// with no store, or a store that starts throwing, players still bind as
// guests with signed tokens, nothing is saved, and the game goes on.
//
// Never blocks play: binding a socket is a few synchronous keyed SQLite
// statements, no network and no await. Every store call goes through
// guard(), which logs a failing call site at most once a minute.

import { join } from 'node:path';
import { SILENT_LOG } from '../log.js';
import { S2C } from '../../shared/protocol.js';
import { ERR } from '../../shared/constants.js';
import { sanitizeLoadout } from '../../shared/loadouts.js';
import { levelInfo, UNLOCKS, UNLOCK_BY_ID, loadoutSlotsFor, unlocksBetween, LOADOUT_SLOT_LEVELS } from '../../shared/progression.js';
import { SlidingWindow } from '../limits.js';
import { openStore } from './store.js';
import {
  loadSecret, newGuestId, signGuest, verifyGuest, signSession, verifySession, parseCookies, SESSION_COOKIE,
} from './tokens.js';
import { createGoogleVerifier } from './google.js';
import { leanOpen, accessFor, extendLean } from './entitlements.js';
import { isReferralCode, newReferralCode, sharedMatchPairs } from './referrals.js';
import { BMC, verifyBmcSignature, parseBmcEvent, describeDelivery } from './support.js';
import { createDevAdProvider, createAdSessions } from './ads.js';
import { drawChallenges, periods, touchStreak, streakBonus, utcDay, scoreMatch } from './rules.js';

/** @typedef {import('./store.js').Store} Store */
/** @typedef {import('./store.js').ProfileRow} ProfileRow */
/** @typedef {import('../../shared/types.js').ProfileView} ProfileView */
/** @typedef {import('../../shared/types.js').AccountConfig} AccountConfig */
/**
 * Who is on a socket (`conn.identity`). profileId 0 = nothing is saved (degraded).
 * A missing identity reads as a degraded guest everywhere.
 * @typedef {{kind: 'guest'|'account', profileId: number, guestId: string}} Identity
 */

const DAY_MS = 86400000;
/** Days of peek & fire a new account starts with. */
export const ACCOUNT_LEAN_DAYS = 30;
/** A failing call site is logged at most this often. */
const LOG_EVERY_MS = 60000;
const NAME_MAX = 32;

/** Extra days of peek & fire for an account that signed up through a friend's link. */
export const INVITEE_BONUS_DAYS = 7;
/** A friend qualifies after this many counted matches shared with the inviter, both as accounts. */
export const REFERRAL_SHARED_MATCHES = 3;
/** Days a block of qualified friends adds. */
const REFERRAL_BLOCK_DAYS = 30;
/** Days ADS_PER_UNLOCK watched ads add. */
const ADS_UNLOCK_DAYS = 30;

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
export const GUEST_PRUNE_DAYS = 7;
/** Challenge rows of periods that started more than this many days ago are removed. */
export const CHALLENGE_KEEP_DAYS = 14;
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
 * @param {number} [opts.referralBlock]
 * @param {number} [opts.adsPerUnlock]
 * @param {any} [opts.adProvider]
 * @param {string} [opts.supportUrl]
 * @param {string} [opts.bmcSecret]
 * @param {boolean} [opts.devLogin] `?devlogin=` test accounts (DEV_LOGIN=1); never in production whatever this says (A6)
 */
export function createAccounts({
  store, secret, googleClientId = '', google = null, production = false, wallNow = Date.now, log = SILENT_LOG, referralBlock = 3,
  adsPerUnlock = 5, adProvider = null, supportUrl = '', bmcSecret = '', devLogin = false,
}) {
  const verifier = google || (googleClientId ? createGoogleVerifier({ clientId: googleClientId }) : null);
  const adSessions = adProvider ? createAdSessions(adProvider) : null;
  const devEnabled = !!devLogin && !production;
  /** @type {Set<any>} */
  const conns = new Set();
  /** site -> wall ms of its last log line */
  const loggedAt = new Map();
  let failing = false;
  let noStoreLogged = false;
  /** @type {Map<number, SlidingWindow>} profile id -> its account-write budget */
  const writeBudget = new Map();
  /** @type {Map<number, boolean>} profiles to push at the next flush -> whether their rooms are re-sent too */
  const pending = new Map();
  let pushScheduled = false;
  /** @type {ReturnType<typeof setInterval>|null} */
  let maintenanceTimer = null;

  /**
   * Run one store call. On a throw: log the site (once a minute), remember
   * the store is failing, and return the fallback.
   * @template T @param {string} site @param {() => T} fn @param {T} fallback @returns {T}
   */
  function guard(site, fn, fallback) {
    if (!store) return fallback;
    try {
      const out = fn();
      failing = false;
      return out;
    } catch (err) {
      failing = true;
      const now = wallNow();
      const last = loggedAt.get(site);
      if (last === undefined || now - last >= LOG_EVERY_MS) {
        loggedAt.set(site, now);
        log.warn(`accounts: ${site} failed (${(err && err.message) || err})`);
      }
      return fallback;
    }
  }

  function equippedOf(row, level) {
    if (row.kind !== 'account') return { ...DEFAULT_EQUIPPED };
    const pick = (kind, fallback) => {
      const id = row.equipped && row.equipped[kind];
      const u = typeof id === 'string' ? UNLOCK_BY_ID[id] : null;
      return u && u.kind === kind && u.level <= level ? id : fallback;
    };
    return { camo: pick('camo', 'stock'), card: pick('card', 'card_basic'), title: pick('title', '') };
  }

  function challengeViews(row, now) {
    const p = periods(now);
    const stored = row.id > 0 ? store.getChallenges(row.id, [p.daily.key, p.weekly.key]) : [];
    const out = [];
    for (const [period, info] of /** @type {const} */ ([['daily', p.daily], ['weekly', p.weekly]])) {
      for (const def of drawChallenges(seedOf(row), info.key, period)) {
        const s = stored.find((x) => x.periodKey === info.key && x.challengeId === def.id);
        out.push({
          id: def.id, period, label: def.label, progress: s ? Math.min(s.progress, def.target) : 0, target: def.target, xp: def.xp, done: !!(s && s.doneAt > 0), endsAt: info.endsAt,
        });
      }
    }
    return out;
  }

  /** @returns {import('../../shared/types.js').ReferralView|null} */
  function referralOf(row) {
    if (!row.referralCode) return null;
    const qualified = store.countQualified(row.id);
    const unspent = qualified - row.friendsSpent;
    const n = referralBlock;
    return {
      code: row.referralCode,
      path: `/r/${row.referralCode}`,
      qualified,
      block: n,
      // Spent friends stay spent when N changes: a deficit is made up first.
      toNext: unspent < 0 ? n - unspent : n - (unspent % n),
      // An initial, not the friend's Google name: invite links get posted publicly.
      pending: store.pendingReferrals(row.id).map((p) => ({ name: p.name ? `${[...p.name][0]}.` : '?', matches: p.sharedMatches })),
    };
  }

  /** Every complete block of N unspent qualified friends adds 30 days, once per block. */
  function payBlocks(inviterId, now) {
    const n = referralBlock;
    let paid = false;
    for (;;) {
      const more = store.transaction(() => {
        const row = store.getProfile(inviterId);
        if (!row || store.countQualified(inviterId) - row.friendsSpent < n) return false;
        // The grant ref names the block by the friends spent before it: unique whatever N becomes.
        const granted = store.addGrant(inviterId, 'referral', REFERRAL_BLOCK_DAYS, `block:${inviterId}:${row.friendsSpent}`, now);
        store.updateProfile(inviterId, { friendsSpent: row.friendsSpent + n, ...(granted ? { leanUntil: extendLean(row, REFERRAL_BLOCK_DAYS, now) } : {}) });
        return true;
      });
      if (!more) break;
      paid = true;
    }
    if (paid) accounts.pushProfile(inviterId);
  }

  /** After a recorded match: one shared match per linked pair, qualification at 3, then the blocks. */
  function referralPass(report) {
    const now = report.wallMs;
    const pairs = sharedMatchPairs(report, (id) => store.getProfile(id)?.referredBy ?? null);
    const inviters = new Set();
    for (const [invitee, inviter] of pairs) {
      store.transaction(() => {
        const r = store.getReferral(invitee);
        if (!r || r.inviterId !== inviter || r.qualifiedAt > 0) return;
        const shared = r.sharedMatches + 1;
        store.updateReferral(invitee, { sharedMatches: shared, qualifiedAt: shared >= REFERRAL_SHARED_MATCHES ? now : 0 });
      });
      inviters.add(inviter);
    }
    for (const inviter of inviters) payBlocks(inviter, now);
  }

  function statsOf(row) {
    const top = row.id > 0 ? store.weaponKills(row.id)[0] : null;
    return {
      matches: row.matches, wins: row.wins, kills: row.kills, deaths: row.deaths, assists: row.assists, headshots: row.headshots,
      shots: row.shots, hits: row.hits, favWeapon: top && top.kills > 0 ? top.weapon : '',
    };
  }

  /**
   * The access block for one recipient: during a match its lean flag is the one frozen when
   * it entered the match (conn.leanFrozen), so no profile push contradicts what the match enforces.
   * @returns {import('../../shared/types.js').AccessView}
   */
  function accessOf(row, conn) {
    const access = accessFor(row, { wallMs: wallNow(), adsPerUnlock, adsAvailable: adProvider !== null });
    const frozen = conn ? conn.leanFrozen : null;
    if (typeof frozen === 'boolean') access.lean = frozen;
    return access;
  }

  /** The view of a profile nobody can save for (no store, a failing store, a vanished row). */
  function degradedView(identity) {
    return {
      kind: identity && identity.kind === 'account' ? 'account' : 'guest', name: '', xp: 0, ...levelInfo(0), heldXp: 0, equipped: { ...DEFAULT_EQUIPPED },
      owned: [], loadouts: [], loadoutSlots: 1, challenges: [], streak: { days: 0, bonusXp: 0 }, stats: emptyStats(),
      access: { lean: true, until: 0, guestMatchesLeft: -1, ads: { available: false, watched: 0, needed: adsPerUnlock }, battlePass: 'soon' },
      referral: null, supporter: false, degraded: true,
    };
  }

  /**
   * One player's match, in one transaction: XP, held XP, career stats, the day, weapon
   * kills and challenge progress, all from the server's own tally.
   * @param {number} profileId @param {import('../../shared/types.js').MatchTally} tally
   * @param {import('../matchReport.js').MatchReport} report
   * @returns {import('../../shared/types.js').MatchProgress|null}
   */
  function recordOne(person, tally, report) {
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
      const per = periods(report.wallMs);
      const stored = dry ? [] : store.getChallenges(row.id, [per.daily.key, per.weekly.key]);
      const challenges = [];
      for (const [period, key] of /** @type {const} */ ([['daily', per.daily.key], ['weekly', per.weekly.key]])) {
        for (const def of drawChallenges(seedOf(row), key, period)) {
          const s = stored.find((x) => x.periodKey === key && x.challengeId === def.id);
          challenges.push({ def, periodKey: key, progress: s ? s.progress : 0, done: !!(s && s.doneAt > 0) });
        }
      }
      const score = scoreMatch({ row, tally, wallMs: report.wallMs, challenges });
      const counted = !!tally.counted;
      // Ruling A1: a bots-only match is a career match, never one of a guest's lean matches.
      // A4 (widened): a player's first counted matches count for the lean matches even with bots only.
      const withPeople = counted && (!tally.botsOnly || score.exempt);
      const xpAfter = row.xp + score.xpGain;
      const heldAfter = row.heldXp + score.heldGain;
      if (!dry) store.updateProfile(row.id, {
        xp: xpAfter,
        heldXp: heldAfter,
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
      });
      if (!dry) store.addWeaponKills(row.id, tally.killsBy);
      for (const u of score.challengeUpdates) {
        if (dry || (u.after === u.before && !u.completedNow)) continue;
        store.setChallenge(row.id, u.periodKey, u.def.id, u.after, u.done ? report.wallMs : 0);
      }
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
        profileId: row.id,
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
    };
  }

  /** The ProfileView of a row (a real one, or a row-less guest's virtual one). */
  function buildView(row, conn) {
    const now = wallNow();
    const info = levelInfo(row.xp);
    const account = row.kind === 'account';
    return {
      kind: row.kind, name: row.name, xp: row.xp, level: info.level, into: info.into, need: info.need, heldXp: row.heldXp,
      equipped: equippedOf(row, info.level),
      owned: account ? UNLOCKS.filter((u) => u.level <= info.level).map((u) => u.id) : [],
      loadouts: account ? row.loadouts : [],
      loadoutSlots: account ? loadoutSlotsFor(info.level) : 1,
      challenges: challengeViews(row, now),
      streak: { days: row.streakDays, bonusXp: streakBonus(row.streakDays) },
      stats: statsOf(row),
      access: accessOf(row, conn),
      referral: account ? referralOf(row) : null,
      supporter: row.supporter > 0,
      degraded: false,
    };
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
      // A brand-new account that arrives through a friend's link is that friend's invitee (6.7).
      const code = typeof refCode === 'string' ? refCode.toUpperCase() : '';
      const inviter = isReferralCode(code) ? store.getByReferralCode(code) : null;
      const referredBy = inviter && inviter.kind === 'account' ? inviter.id : null;
      const days = ACCOUNT_LEAN_DAYS + (referredBy ? INVITEE_BONUS_DAYS : 0);
      const referralCode = newReferralCode(Math.random, (c) => !!store.getByReferralCode(c));
      row = store.createAccount({ googleSub: sub, email, name, now, referralCode, leanUntil: now + days * DAY_MS, referredBy });
      if (referredBy) store.addReferral(row.id, referredBy);
    } else if ((email && row.email !== email) || (name && !row.name)) {
      store.updateProfile(row.id, { email: email || row.email, name: row.name || name });
      row = /** @type {ProfileRow} */ (store.getProfile(row.id));
    }
    return row;
  }

  /** The shared tail of Google and dev sign-in: account, merge, session, rebind. */
  /**
   * One support event for one account: +days once per ref, and the Supporter badge. Inside a transaction.
   * @returns {boolean} true when the days were added (false for a ref granted before)
   */
  function applySupport(profileId, ref, days, now) {
    const row = store.getProfile(profileId);
    if (!row) return false;
    const granted = store.addGrant(profileId, 'support', days, ref, now);
    store.updateProfile(profileId, { supporter: 1, ...(granted ? { leanUntil: extendLean(row, days, now) } : {}) });
    return granted;
  }

  function signIn({ sub, email, name }, guestToken, refCode) {
    if (!store) throw new Error('store');
    const now = wallNow();
    const guestId = verifyGuest(secret, guestToken);
    const { row, merged, mergeCapped } = store.transaction(() => {
      const account = findOrCreateAccount({ sub, email, name: cleanDisplayName(name), now, refCode });
      // Support that arrived for this email before it had an account is granted now, once.
      if (email) for (const held of store.takePendingSupport(email)) applySupport(account.id, `${held.ref}:${account.id}`, held.days, now);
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
    referralBlock,
    adsPerUnlock,
    adProvider,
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
      return { google: googleClientId, dev: devEnabled, support: supportUrl, ads: adProvider !== null, adsNeeded: adsPerUnlock, referralBlock };
    },

    /**
     * The account a `bl_session` cookie names, when the token is genuine and its epoch current.
     * @param {string|undefined} cookieHeader @returns {number} profile id, 0 = none
     */
    sessionFromCookie(cookieHeader) {
      const token = parseCookies(cookieHeader)[SESSION_COOKIE];
      if (!token || !store) return 0;
      const s = verifySession(secret, token, Math.floor(wallNow() / 1000));
      if (!s) return 0;
      const row = guard('session lookup', () => store.getProfile(s.profileId), null);
      return row && row.kind === 'account' && row.sessionEpoch === s.epoch ? row.id : 0;
    },

    /**
     * Bind a greeted socket: the account of its upgrade cookie, else the guest of its token
     * (or a brand-new guest). Never throws.
     * @param {any} conn @param {string} [guestToken]
     * @returns {{guestToken?: string}} a new signed guest token when one was minted
     */
    bindHello(conn, guestToken) {
      const now = wallNow();
      const reply = {};
      let guestId = verifyGuest(secret, guestToken);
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
        reply.guestToken = signGuest(secret, guestId);
      }
      const gid = guestId;
      const sessionId = conn.sessionProfileId > 0 ? conn.sessionProfileId : 0;
      /** @type {Identity} */
      const identity = guard('bind', () => {
        // A hello never writes a new row: a guest has none until it earns something (I1).
        const row = sessionId ? store.getProfile(sessionId) : guestRow || store.getByGuest(gid);
        if (!row || row.mergedInto || (sessionId && row.kind !== 'account')) return { kind: 'guest', profileId: 0, guestId: gid };
        const streak = touchStreak(row, utcDay(now));
        if (streak) store.updateProfile(row.id, streak);
        return { kind: row.kind, profileId: row.id, guestId: gid };
      }, { kind: 'guest', profileId: 0, guestId: gid });
      conn.identity = identity;
      accounts.attach(conn);
      accounts.refresh(conn);
      return reply;
    },

    attach(conn) {
      conns.add(conn);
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
    },

    detach(conn) {
      conns.delete(conn);
    },

    /** Live connections bound to a profile. @param {number} profileId */
    connectionsOf(profileId) {
      const out = [];
      if (!(profileId > 0)) return out;
      for (const c of conns) if (c.identity && c.identity.profileId === profileId) out.push(c);
      return out;
    },

    /**
     * @param {Identity|null|undefined} identity @param {any} [conn] the recipient (its frozen lean flag, 6.7)
     * @returns {ProfileView}
     */
    profileView(identity, conn = null) {
      const id = identity && identity.profileId > 0 ? identity.profileId : 0;
      if (!id) {
        // A guest that has not earned anything yet: a fresh view, not a broken store.
        if (store && !failing && identity && identity.kind === 'guest' && identity.guestId) return buildView(virtualGuestRow(identity.guestId), conn);
        return degradedView(identity);
      }
      const view = guard('profile', () => {
        const row = store.getProfile(id);
        return row ? buildView(row, conn) : null;
      }, null);
      return view || degradedView(identity);
    },

    /** `profile` to one socket. */
    sendProfile(conn) {
      conn.sendMsg(S2C.PROFILE, { profile: accounts.profileView(conn.identity, conn) });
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
      const row = id ? guard('cosmetics', () => store.getProfile(id), null) : null;
      if (!row) return { ...PLAIN_CARD, guest: !identity || identity.kind !== 'account' };
      const level = levelInfo(row.xp).level;
      const eq = equippedOf(row, level);
      return { level, title: eq.title ? UNLOCK_BY_ID[eq.title].name : '', card: eq.card, camo: eq.camo, supporter: row.supporter > 0, guest: row.kind !== 'account' };
    },

    /** Re-read a socket's lobby card (`conn.cosmetics`, what roomState shows). */
    refresh(conn) {
      conn.cosmetics = accounts.cosmetics(conn.identity);
    },

    /**
     * Equip an owned camo, card or title (`id: ''` takes it off).
     * @param {Identity|null|undefined} identity @param {string} kind @param {string} id
     * @returns {null|{code: string, message: string}}
     */
    equip(identity, kind, id) {
      if (!identity || identity.kind !== 'account' || !(identity.profileId > 0)) return notAllowed('Sign in to keep your unlocks.');
      if (!EQUIP_KINDS.has(kind) || typeof id !== 'string') return notAllowed('Not unlocked yet.');
      const row = guard('equip', () => store.getProfile(identity.profileId), null);
      if (!row) return notAllowed('Your progress cannot be saved right now.');
      const level = levelInfo(row.xp).level;
      const u = id && Object.hasOwn(UNLOCK_BY_ID, id) ? UNLOCK_BY_ID[id] : null;
      if (id && (!u || u.kind !== kind || u.level > level)) return notAllowed('Not unlocked yet.');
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
     * Keep a loadout in one of the account's slots (1, a 2nd at level 5, a 3rd at 15).
     * @param {Identity|null|undefined} identity @param {number} slot @param {any} loadout (sanitised here)
     * @returns {null|{code: string, message: string}}
     */
    saveLoadout(identity, slot, loadout) {
      if (!identity || identity.kind !== 'account' || !(identity.profileId > 0)) return notAllowed('Sign in to keep your loadouts.');
      const row = guard('save loadout', () => store.getProfile(identity.profileId), null);
      if (!row) return notAllowed('Your progress cannot be saved right now.');
      if (!Number.isInteger(slot) || slot < 0 || slot >= loadoutSlotsFor(levelInfo(row.xp).level)) {
        return notAllowed(Number.isInteger(slot) && slot > 0 && slot < LOADOUT_SLOT_LEVELS.length ? `That loadout slot unlocks at level ${LOADOUT_SLOT_LEVELS[slot]}.` : 'No such loadout slot.');
      }
      const loadouts = row.loadouts.slice(0, LOADOUT_SLOT_LEVELS.length);
      while (loadouts.length < slot) loadouts.push(sanitizeLoadout(undefined));
      loadouts[slot] = sanitizeLoadout(loadout);
      if (JSON.stringify(loadouts) === JSON.stringify(row.loadouts)) return null;
      if (!takeWrite(row.id)) return TOO_MANY_WRITES;
      if (!guard('save loadout', () => (store.updateProfile(row.id, { loadouts }), true), false)) return notAllowed('Your progress cannot be saved right now.');
      schedulePush(row.id, false);
      return null;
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

    /**
     * May this identity peek & fire right now? Fails open: no store, a failing store, a
     * missing row or no identity all say yes.
     * @param {Identity|null|undefined} identity
     */
    leanAllowed(identity) {
      if (!identity || !(identity.profileId > 0) || !store) return true;
      const row = guard('lean access', () => store.getProfile(identity.profileId), null);
      return leanOpen(row, wallNow());
    },

    /**
     * Add peek & fire days, once per (source, ref): a replayed grant changes nothing.
     * @param {number} profileId @param {'referral'|'ads'|'support'|'invitee'} source @param {number} days @param {string} ref
     * @returns {boolean} true when the days were added
     */
    grantDays(profileId, source, days, ref) {
      const now = wallNow();
      const ok = guard('grant', () => store.transaction(() => {
        const row = store.getProfile(profileId);
        if (!row || !store.addGrant(profileId, source, days, ref, now)) return false;
        store.updateProfile(profileId, { leanUntil: extendLean(row, days, now) });
        return true;
      }), false);
      if (ok) accounts.pushProfile(profileId);
      return ok;
    },

    /** Every session of the account ends (the epoch moves on). @param {number} profileId */
    signOut(profileId) {
      guard('sign out', () => store.durable(() => {
        const row = store.getProfile(profileId);
        if (row) store.updateProfile(profileId, { sessionEpoch: row.sessionEpoch + 1 });
      }), undefined);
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
        store.updateProfile(accountId, {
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
        });
        const kills = {};
        for (const r of store.weaponKills(g.id)) kills[r.weapon] = r.kills;
        store.addWeaponKills(accountId, kills);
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
          for (const def of drawChallenges(seed, key, period)) {
            const s = stored.find((x) => x.periodKey === key && x.challengeId === def.id);
            if (s && s.doneAt > 0) continue;
            out.push({ id: def.id, label: def.label, metric: def.metric, mode: def.mode, target: def.target, base: s ? Math.min(s.progress, def.target) : 0 });
          }
        }
        return out;
      }, []);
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
      const committed = guard('record match', () => {
        store.transaction(() => {
          for (const person of people.values()) {
            const sockets = person.sockets;
            let best = sockets[0];
            for (const pl of sockets) if (pl.tally.kills > best.tally.kills) best = pl;
            const result = guard('record match', () => store.savepoint(() => recordOne(person, best.tally, report)), null);
            if (!result) continue;
            const { profileId, ...progress } = result;
            recorded.push([profileId, sockets, progress, person.profileId > 0 ? '' : person.guestId]);
          }
          guard('referrals', () => store.savepoint(() => referralPass(report)), undefined);
        });
        return true;
      }, false);
      if (!committed) return;
      for (const [profileId, sockets, progress, newGuest] of recorded) {
        if (newGuest && profileId > 0) adoptGuestRow(newGuest, profileId);
        for (const pl of sockets) {
          // Only the freeze of the match recorded here: a next match may already have frozen its own.
          if (pl.conn.leanFrozenMatch === report.matchId) pl.conn.leanFrozen = null;
          pl.conn.sendMsg(S2C.PROGRESS, { progress });
        }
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
      // Paid days BMC is told about must survive a power cut: committed with a full fsync.
      const outcome = guard('bmc webhook', () => store.durable(() => {
        // Keyed by type and id (ids of different event kinds may share numbers), and per account when granted.
        const key = `bmc:${ev.type}:${ev.eventId}`;
        if (!store.markWebhook('bmc', key, now)) return { duplicate: true };
        const matched = store.accountsByEmail(ev.email);
        if (matched.length === 0) {
          store.addPendingSupport(ev.email, key, BMC.DAYS, now);
          return { held: true };
        }
        for (const row of matched) applySupport(row.id, `${key}:${row.id}`, BMC.DAYS, now);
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

    /**
     * Start a rewarded ad for an account.
     * @param {number} profileId @returns {{sessionId: string, minMs: number}|null} null without a provider
     */
    adStart(profileId) {
      return adSessions ? adSessions.start(profileId, wallNow()) : null;
    },

    /**
     * An ad was watched: one more toward ADS_PER_UNLOCK; at the count, +30 days and back to 0.
     * @param {number} profileId @param {any} sessionId @param {any} proof
     * @returns {'ok'|'early'|'unknown'}
     */
    adComplete(profileId, sessionId, proof) {
      if (!adSessions || !store) return 'unknown';
      const now = wallNow();
      const result = adSessions.complete(profileId, sessionId, proof, now);
      if (result !== 'ok') return result;
      guard('ads', () => store.transaction(() => {
        const row = store.getProfile(profileId);
        if (!row) return;
        const watched = row.adsWatched + 1;
        if (watched < adsPerUnlock) {
          store.updateProfile(profileId, { adsWatched: watched });
          return;
        }
        // The ref names the session that completed the unlock: unique, and a replay grants nothing.
        const granted = store.addGrant(profileId, 'ads', ADS_UNLOCK_DAYS, `ads:${profileId}:${sessionId}`, now);
        store.updateProfile(profileId, { adsWatched: watched - adsPerUnlock, ...(granted ? { leanUntil: extendLean(row, ADS_UNLOCK_DAYS, now) } : {}) });
      }), undefined);
      accounts.pushProfile(profileId);
      return 'ok';
    },

    close() {
      if (maintenanceTimer) clearInterval(maintenanceTimer);
      maintenanceTimer = null;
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
 * AD_PROVIDER: the simulated 'dev' provider (also when unset) only with dev login on
 * (DEV_LOGIN=1, never in production: ruling A6); no real network is wired yet.
 */
function adProviderFromEnv(value, devLogin, log) {
  const name = String(value || '').trim().toLowerCase();
  if ((name === 'dev' || !name) && devLogin) return createDevAdProvider();
  if (name === 'dev') log.warn('accounts: AD_PROVIDER=dev needs DEV_LOGIN=1 outside production; rewarded ads are off');
  else if (name && name !== 'none') log.warn(`accounts: AD_PROVIDER "${name}" is not known; rewarded ads are off`);
  return null;
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * The accounts of a real server, from the environment (CONTRACT 6.7).
 * @param {{env?: Record<string, string|undefined>, dataDir: string, log?: import('../log.js').Logger}} opts
 */
export async function createAccountsFromEnv({ env = process.env, dataDir, log = SILENT_LOG }) {
  const production = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const dir = env.DATA_DIR || dataDir;
  const store = await openStore({ file: join(dir, 'breachline.db'), log });
  const secret = loadSecret({ env, dataDir: dir, production, log });
  // Ruling A6: dev sign-in and simulated ads are opt-in, and never in production.
  const devLogin = env.DEV_LOGIN === '1' && !production;
  if (env.DEV_LOGIN === '1' && production) log.warn('accounts: DEV_LOGIN=1 is ignored in production');
  const accounts = createAccounts({
    devLogin,
    store,
    secret,
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    production,
    log,
    referralBlock: positiveInt(env.REFERRAL_BLOCK, 3),
    adsPerUnlock: positiveInt(env.ADS_PER_UNLOCK, 5),
    supportUrl: env.BMC_PAGE_URL || '',
    bmcSecret: env.BMC_WEBHOOK_SECRET || '',
    adProvider: adProviderFromEnv(env.AD_PROVIDER, devLogin, log),
  });
  log.info(`accounts: ${store ? `saving to ${join(dir, 'breachline.db')}` : 'no database (degraded: progress is not saved)'}; Google sign-in ${accounts.config().google ? 'on' : 'not set up'}`);
  return accounts;
}
