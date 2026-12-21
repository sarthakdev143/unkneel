// The accounts store: node:sqlite (DatabaseSync, built into Node >= 22.13)
// behind a small synchronous interface, so a Postgres store can replace it
// later without touching its callers. Every method is synchronous and keyed;
// the prepared statements are made once and reused.
//
// openStore never throws: when node:sqlite cannot load, or the file cannot be
// opened or migrated, it logs one warning and returns null, and the server
// plays on in degraded mode (CONTRACT 6.7).

import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SILENT_LOG } from '../log.js';
import { levelInfo } from '../../shared/progression.js';
import { MIGRATIONS } from './migrations.js';

/** The public boards (CONTRACT 6.7 "Leaderboards"): fixed orderings over columns already persisted. */
export const LEADERBOARDS = Object.freeze({
  level: Object.freeze({ column: 'xp' }),
  wins: Object.freeze({ column: 'wins' }),
  matches: Object.freeze({ column: 'matches' }),
  // This week's XP only: `keyColumn` pins the rows to the week asked for (`leaderboard`'s third argument).
  weekly: Object.freeze({ column: 'week_xp', keyColumn: 'week_key' }),
});
/** The most rows one leaderboard answer carries. */
export const LEADERBOARD_MAX = 50;

/** The accounts database file (Tier 5.8 rename from the game's BREACHLINE days). */
export const DB_FILE = 'unkneel.db';
/** The pre-rename database file: honoured when it is the one on disk, so no account is ever stranded. */
export const LEGACY_DB_FILE = 'breachline.db';

/**
 * The database file to open in `dir`: the new name when it exists, else the legacy game-name
 * file when that exists (an existing deployment's only copy), else the new name (fresh install).
 * @param {string} dir
 * @returns {string}
 */
export function resolveDbFile(dir) {
  const fresh = join(dir, DB_FILE);
  if (existsSync(fresh)) return fresh;
  const legacy = join(dir, LEGACY_DB_FILE);
  return existsSync(legacy) ? legacy : fresh;
}

/**
 * @typedef {Object} ProfileRow
 * @property {number} id
 * @property {'guest'|'account'} kind
 * @property {string|null} guestId
 * @property {string|null} googleSub
 * @property {string|null} email
 * @property {string} name
 * @property {number|null} mergedInto
 * @property {number} createdAt
 * @property {number} xp
 * @property {number} heldXp
 * @property {number} matches
 * @property {number} humanMatches counted matches with another human
 * @property {number} wins
 * @property {number} kills
 * @property {number} deaths
 * @property {number} assists
 * @property {number} headshots
 * @property {number} shots
 * @property {number} hits
 * @property {number} lastMatchDay
 * @property {number} streakDays
 * @property {number} lastLoginDay
 * @property {number} sessionEpoch
 * @property {string|null} referralCode
 * @property {number|null} referredBy
 * @property {number} leanUntil    unused: peek & fire is free for everyone (rows saved before 2026-11-20 keep their old value)
 * @property {number} supporter
 * @property {Record<string, string>} equipped
 * @property {any[]} loadouts
 * @property {number} adsWatched   unused, as leanUntil
 * @property {number} friendsSpent unused, as leanUntil
 * @property {number} rating       the hidden skill rating (rating.js); never sent to a client
 * @property {number} ratingRd     how unsure that rating is
 * @property {number} ratedMatches matches that moved it
 * @property {number} ratedDay     UTC day of the last match that moved it (-1: none): rd widens from it
 * @property {string} weekKey      `periods().weekly.key` of `weekXp` ('' before it: the first record resets)
 * @property {number} weekXp       XP earned in `weekKey` (the `weekly` board's column)
 */

const PROFILE_FIELDS = [
  'id', 'kind', 'guestId', 'googleSub', 'email', 'name', 'mergedInto', 'createdAt', 'xp', 'heldXp', 'matches', 'humanMatches', 'wins',
  'kills', 'deaths', 'assists', 'headshots', 'shots', 'hits', 'lastMatchDay', 'streakDays', 'lastLoginDay', 'sessionEpoch',
  'referralCode', 'referredBy', 'leanUntil', 'supporter', 'equipped', 'loadouts', 'adsWatched', 'friendsSpent',
  'rating', 'ratingRd', 'ratedMatches', 'ratedDay', 'weekKey', 'weekXp',
];
const snake = (name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** camelCase field -> column */
const COLUMN = Object.freeze(Object.fromEntries(PROFILE_FIELDS.map((f) => [f, snake(f)])));
const JSON_FIELDS = new Set(['equipped', 'loadouts']);

function parseJson(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' ? v : fallback;
  } catch {
    return fallback;
  }
}

/** @returns {ProfileRow|null} */
function toProfile(r) {
  if (!r) return null;
  const out = /** @type {any} */ ({});
  for (const f of PROFILE_FIELDS) out[f] = r[COLUMN[f]];
  out.equipped = parseJson(r.equipped, {});
  out.loadouts = parseJson(r.loadouts, []);
  if (!Array.isArray(out.loadouts)) out.loadouts = [];
  return out;
}

let sqliteModule = null;

/**
 * node:sqlite, loaded once. Node prints an ExperimentalWarning the first time
 * it loads; that one warning (it carries no code: matched by its name and
 * text) is kept out of the server log, every other warning passes (ruling A2).
 */
export function loadSqlite() {
  if (!sqliteModule) {
    sqliteModule = (async () => {
      const original = process.emitWarning;
      process.emitWarning = function filtered(warning, ...args) {
        const type = typeof args[0] === 'string' ? args[0] : args[0] && args[0].type;
        const name = type || (warning && warning.name);
        const text = typeof warning === 'string' ? warning : warning && warning.message;
        if (name === 'ExperimentalWarning' && /^SQLite\b/.test(String(text))) return undefined;
        return original.call(this, warning, ...args);
      };
      try {
        return await import('node:sqlite');
      } finally {
        process.emitWarning = original;
      }
    })();
  }
  return sqliteModule;
}

export class Store {
  /** @param {any} db a DatabaseSync */
  constructor(db) {
    this.db = db;
    /** Migrations applied by this open. */
    this.applied = 0;
    this._depth = 0;
    /** @type {Map<string, any>} */
    this._statements = new Map();
  }

  /** A prepared statement, made once per SQL text. */
  _q(sql) {
    let st = this._statements.get(sql);
    if (!st) {
      st = this.db.prepare(sql);
      this._statements.set(sql, st);
    }
    return st;
  }

  /** Bring the schema up to the last migration, each in its own transaction. */
  migrate() {
    this.db.exec('CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
    const done = new Set(this.db.prepare('SELECT version FROM migrations').all().map((r) => r.version));
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      this.transaction(() => {
        this.db.exec(m.sql);
        this.db.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, ?)').run(m.version, Date.now());
      });
      this.applied++;
    }
  }

  /**
   * Run `fn` in one transaction (BEGIN IMMEDIATE / COMMIT, ROLLBACK on a throw).
   * A nested call runs inline, inside the outer transaction.
   * @template T @param {() => T} fn @returns {T}
   */
  transaction(fn) {
    if (this._depth > 0) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this._depth++;
    try {
      const out = fn();
      this._depth--;
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this._depth = 0;
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // the transaction is already gone
      }
      throw err;
    }
  }

  /**
   * Run `fn` so that a throw undoes only its own writes: a SAVEPOINT inside a running
   * transaction (one player's record inside one match-end transaction), else a transaction.
   * @template T @param {() => T} fn @returns {T}
   */
  savepoint(fn) {
    if (this._depth === 0) return this.transaction(fn);
    const name = `sp${this._depth}`;
    this.db.exec(`SAVEPOINT ${name}`);
    this._depth++;
    try {
      const out = fn();
      this._depth--;
      this.db.exec(`RELEASE ${name}`);
      return out;
    } catch (err) {
      this._depth--;
      try {
        this.db.exec(`ROLLBACK TO ${name}`);
        this.db.exec(`RELEASE ${name}`);
      } catch {
        // the outer transaction is gone too: its own catch rolls back
      }
      throw err;
    }
  }

  /**
   * A transaction committed with synchronous=FULL (an fsync), for writes that must survive a
   * power cut: money acknowledged to a payment provider, a sign-out. Back to NORMAL afterwards.
   * Inside a running transaction it runs inline (the outer one decides).
   * @template T @param {() => T} fn @returns {T}
   */
  durable(fn) {
    if (this._depth > 0) return fn();
    this.db.exec('PRAGMA synchronous = FULL');
    try {
      return this.transaction(fn);
    } finally {
      this.db.exec('PRAGMA synchronous = NORMAL');
    }
  }

  close() {
    this._statements.clear();
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }

  // ---------------------------------------------------------- profiles ---
  /** @param {number} id @returns {ProfileRow|null} */
  getProfile(id) {
    return toProfile(this._q('SELECT * FROM profiles WHERE id = ?').get(id));
  }

  /** @param {string} guestId @returns {ProfileRow|null} */
  getByGuest(guestId) {
    return toProfile(this._q('SELECT * FROM profiles WHERE guest_id = ?').get(guestId));
  }

  /** @param {string} sub @returns {ProfileRow|null} */
  getByGoogle(sub) {
    return toProfile(this._q('SELECT * FROM profiles WHERE google_sub = ?').get(sub));
  }

  /** @param {string} code @returns {ProfileRow|null} */
  getByReferralCode(code) {
    return toProfile(this._q('SELECT * FROM profiles WHERE referral_code = ?').get(code));
  }

  /** Accounts (not guests) whose Google email is `email`. @returns {ProfileRow[]} */
  accountsByEmail(email) {
    return this._q("SELECT * FROM profiles WHERE email = ? AND kind = 'account' ORDER BY id").all(email).map(toProfile);
  }

  /** @param {string} guestId @param {number} now @returns {ProfileRow} */
  createGuest(guestId, now) {
    const r = this._q("INSERT INTO profiles (kind, guest_id, created_at) VALUES ('guest', ?, ?)").run(guestId, now);
    return /** @type {ProfileRow} */ (this.getProfile(Number(r.lastInsertRowid)));
  }

  /**
   * @param {{googleSub: string, email: string, name: string, now: number, referralCode: string|null, referredBy: number|null}} a
   * @returns {ProfileRow}
   */
  createAccount({ googleSub, email, name, now, referralCode, referredBy }) {
    return this.transaction(() => {
      const r = this._q(
        "INSERT INTO profiles (kind, google_sub, email, name, created_at, referral_code, referred_by) VALUES ('account', ?, ?, ?, ?, ?, ?)",
      ).run(googleSub, email, name || '', now, referralCode ?? null, referredBy ?? null);
      const id = Number(r.lastInsertRowid);
      const retired = this._q('SELECT epoch FROM retired_profiles WHERE id = ?').get(id);
      if (retired) {
        // The rowid belonged to a deleted account: bump the epoch so its old session tokens
        // (signed with the retired epoch) fail sessionFromCookie's epoch check.
        this._q('UPDATE profiles SET session_epoch = ? WHERE id = ?').run(Number(retired.epoch) + 1, id);
        this._q('DELETE FROM retired_profiles WHERE id = ?').run(id);
      }
      return /** @type {ProfileRow} */ (this.getProfile(id));
    });
  }

  /**
   * @param {number} id @param {Partial<ProfileRow>} patch camelCase fields; `equipped` / `loadouts` are JSON-encoded
   * @throws on an unknown field (or `id`)
   */
  updateProfile(id, patch) {
    const keys = Object.keys(patch).sort();
    if (keys.length === 0) return;
    for (const k of keys) {
      if (k === 'id' || !Object.prototype.hasOwnProperty.call(COLUMN, k)) throw new Error(`updateProfile: unknown field "${k}"`);
    }
    const sql = `UPDATE profiles SET ${keys.map((k) => `${COLUMN[k]} = ?`).join(', ')} WHERE id = ?`;
    const values = keys.map((k) => (JSON_FIELDS.has(k) ? JSON.stringify(patch[k]) : patch[k] ?? null));
    this._q(sql).run(...values, id);
  }

  /**
   * One public board (CONTRACT 6.7 "Leaderboards"): rows ordered by the board's column
   * (xp for `level`, `wins`, `matches`, `week_xp` for `weekly`), xp then earliest profile
   * breaking ties. Merged guests and rows the board scores 0 are out. A board with a
   * `keyColumn` (`weekly`) shows only the rows whose key is `weekKey` (the caller's week:
   * last week's rows never show). `profileId` rides along for the HTTP layer's `you` mark
   * only; it is never sent to a client.
   * @param {string} board @param {number} [limit] clamped to 1..LEADERBOARD_MAX
   * @param {string} [weekKey] `periods().weekly.key` the `weekly` board asks for ('' matches nothing)
   * @returns {Array<{rank: number, profileId: number, callsign: string, level: number, value: number}>}
   */
  leaderboard(board, limit = LEADERBOARD_MAX, weekKey = '') {
    const spec = LEADERBOARDS[board];
    if (!spec) throw new Error(`leaderboard: unknown board "${board}"`);
    const n = Math.max(1, Math.min(LEADERBOARD_MAX, Math.floor(Number(limit)) || LEADERBOARD_MAX));
    const keyed = spec.keyColumn ? ` AND ${spec.keyColumn} = ?` : '';
    const rows = this._q(
      `SELECT id, name, xp, ${spec.column} AS value FROM profiles WHERE merged_into IS NULL AND ${spec.column} > 0${keyed} ORDER BY ${spec.column} DESC, xp DESC, created_at ASC, id ASC LIMIT ?`,
    ).all(...(spec.keyColumn ? [String(weekKey)] : []), n);
    return rows.map((r, i) => ({
      rank: i + 1,
      profileId: Number(r.id),
      callsign: String(r.name || '').trim() || 'Guest',
      level: levelInfo(r.xp).level,
      value: Number(r.value),
    }));
  }

  // ------------------------------------------------------- weapon kills ---
  /** @param {number} id @param {Record<string, number>} killsBy */
  addWeaponKills(id, killsBy) {
    const st = this._q('INSERT INTO weapon_kills (profile_id, weapon, kills) VALUES (?, ?, ?) ON CONFLICT (profile_id, weapon) DO UPDATE SET kills = kills + excluded.kills');
    for (const [weapon, n] of Object.entries(killsBy)) if (n > 0) st.run(id, weapon, n);
  }

  /** @returns {Array<{weapon: string, kills: number}>} */
  weaponKills(id) {
    return this._q('SELECT weapon, kills FROM weapon_kills WHERE profile_id = ? ORDER BY kills DESC, weapon').all(id).map((r) => ({ weapon: r.weapon, kills: r.kills }));
  }

  // ------------------------------------------------- receipts & supply ---
  /** Claim a match report for a profile once. @returns {boolean} true only the first time. */
  addReceipt(id, recordKey) {
    const r = this._q('INSERT INTO match_receipts (profile_id, record_key) VALUES (?, ?) ON CONFLICT (profile_id, record_key) DO NOTHING').run(id, recordKey);
    return r.changes > 0;
  }

  /** @returns {string[]} unlock ids granted by supply drops */
  supplyUnlocks(id) {
    return this._q('SELECT unlock_id FROM supply_unlocks WHERE profile_id = ? ORDER BY unlock_id').all(id).map((r) => r.unlock_id);
  }

  grantSupplyUnlock(id, unlockId) {
    this._q('INSERT INTO supply_unlocks (profile_id, unlock_id) VALUES (?, ?) ON CONFLICT (profile_id, unlock_id) DO NOTHING').run(id, unlockId);
  }

  /** Union a merged guest's receipts and supply grants into the account (the guest keeps none). */
  moveReceiptsAndSupply(fromId, toId) {
    this._q('INSERT INTO match_receipts (profile_id, record_key) SELECT ?, record_key FROM match_receipts WHERE profile_id = ? ON CONFLICT (profile_id, record_key) DO NOTHING').run(toId, fromId);
    this._q('DELETE FROM match_receipts WHERE profile_id = ?').run(fromId);
    this._q('INSERT INTO supply_unlocks (profile_id, unlock_id) SELECT ?, unlock_id FROM supply_unlocks WHERE profile_id = ? ON CONFLICT (profile_id, unlock_id) DO NOTHING').run(toId, fromId);
    this._q('DELETE FROM supply_unlocks WHERE profile_id = ?').run(fromId);
  }

  // --------------------------------------------------------- challenges ---
  /** @param {number} id @param {string[]} periodKeys */
  getChallenges(id, periodKeys) {
    const st = this._q('SELECT period_key, challenge_id, progress, done_at FROM challenges WHERE profile_id = ? AND period_key = ?');
    const out = [];
    for (const key of periodKeys) {
      for (const r of st.all(id, key)) out.push({ periodKey: r.period_key, challengeId: r.challenge_id, progress: r.progress, doneAt: r.done_at });
    }
    return out;
  }

  setChallenge(id, periodKey, challengeId, progress, doneAt) {
    this._q(
      'INSERT INTO challenges (profile_id, period_key, challenge_id, progress, done_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (profile_id, period_key, challenge_id) DO UPDATE SET progress = excluded.progress, done_at = excluded.done_at',
    ).run(id, periodKey, challengeId, progress, doneAt);
  }

  deleteChallenges(id) {
    this._q('DELETE FROM challenges WHERE profile_id = ?').run(id);
  }

  // -------------------------------------------------------- housekeeping ---
  /** Guests already merged into this account. @param {number} accountId */
  countMergedInto(accountId) {
    return Number(this._q('SELECT COUNT(*) AS n FROM profiles WHERE merged_into = ?').get(accountId).n);
  }

  /** Remove guest rows that never played (and were never merged) made before `beforeMs`. @returns {number} rows removed */
  pruneGuests(beforeMs) {
    return Number(this._q("DELETE FROM profiles WHERE kind = 'guest' AND merged_into IS NULL AND matches = 0 AND xp = 0 AND held_xp = 0 AND created_at < ?").run(beforeMs).changes);
  }

  /**
   * Delete one profile and everything keyed to it (CONTRACT 6.7 "Deleting an account"): its child
   * rows in every table, any guest it merged, and its held donations. The webhook ledger and the
   * anonymous counters stay. The deletes are explicit (migration 6's ON DELETE CASCADE is the
   * second line of defence) so a directly constructed Store works too. `referred_by` has no
   * foreign key: the back-pointers are cleared by hand. `merged_into` is left alone on rows that
   * are not deleted: nulling it would resurrect a merged guest on the leaderboards. Every deleted
   * guest id is revoked (migration 8) in the same transaction, so its stateless token binds no row.
   * @param {number} id @param {number} [nowMs] the revocation stamp (the accounts wall clock)
   * @returns {false|{profile: true, mergedGuests: number, weaponKills: number,
   *   challenges: number, receipts: number, supplyUnlocks: number, grants: number, referrals: number,
   *   pendingSupport: number, mergedGuestIds: number[]}} false when there is no such row;
   *   `mergedGuestIds` is for the service's rate-limit cleanup and never leaves the server
   */
  deleteProfile(id, nowMs = Date.now()) {
    return this.transaction(() => {
      const row = this.getProfile(id);
      if (!row) return false;
      // Only accounts are retired: session tokens are keyed by profile id, while guest tokens are
      // keyed by guest id, so a reused id can never authenticate a guest session (merged guests
      // are deleted with their account and have no session of their own).
      if (row.kind === 'account') this._q('INSERT OR REPLACE INTO retired_profiles (id, epoch) VALUES (?, ?)').run(id, row.sessionEpoch);
      const mergedRows = this._q('SELECT id, guest_id FROM profiles WHERE merged_into = ?').all(id);
      const mergedGuestIds = mergedRows.map((r) => Number(r.id));
      for (const gid of [row.kind === 'guest' ? row.guestId : null, ...mergedRows.map((r) => r.guest_id)]) {
        if (gid) this.revokeGuest(gid, nowMs);
      }
      const counts = {
        profile: true, mergedGuests: mergedGuestIds.length, weaponKills: 0, challenges: 0, receipts: 0, supplyUnlocks: 0, grants: 0, referrals: 0, pendingSupport: 0,
      };
      this._q('UPDATE profiles SET referred_by = NULL WHERE referred_by = ?').run(id);
      for (const pid of [id, ...mergedGuestIds]) {
        counts.weaponKills += Number(this._q('DELETE FROM weapon_kills WHERE profile_id = ?').run(pid).changes);
        counts.challenges += Number(this._q('DELETE FROM challenges WHERE profile_id = ?').run(pid).changes);
        counts.receipts += Number(this._q('DELETE FROM match_receipts WHERE profile_id = ?').run(pid).changes);
        counts.supplyUnlocks += Number(this._q('DELETE FROM supply_unlocks WHERE profile_id = ?').run(pid).changes);
        counts.grants += Number(this._q('DELETE FROM grants WHERE profile_id = ?').run(pid).changes);
        counts.referrals += Number(this._q('DELETE FROM referrals WHERE invitee_id = ? OR inviter_id = ?').run(pid, pid).changes);
        this._q('DELETE FROM profiles WHERE id = ?').run(pid);
      }
      // Emails are stored lower-cased by the donation path (support.js); a guest has none.
      if (row.kind === 'account' && row.email) counts.pendingSupport = Number(this._q('DELETE FROM pending_support WHERE email = ?').run(row.email).changes);
      return { ...counts, mergedGuestIds };
    });
  }

  /** Remove challenge rows of periods that started before `isoDate` (YYYY-MM-DD). @returns {number} rows removed */
  pruneChallenges(isoDate) {
    return Number(this._q('DELETE FROM challenges WHERE substr(period_key, 2) < ?').run(isoDate).changes);
  }

  // ---------------------------------------------------- guest revocation ---
  /** A deleted guest id can never bind again (CONTRACT 6.7 "Deleting an account"). */
  revokeGuest(guestId, nowMs) {
    this._q('INSERT INTO revoked_guests (guest_id, revoked_at) VALUES (?, ?) ON CONFLICT (guest_id) DO UPDATE SET revoked_at = excluded.revoked_at').run(guestId, nowMs);
  }

  /** @returns {boolean} */
  isGuestRevoked(guestId) {
    return !!this._q('SELECT 1 FROM revoked_guests WHERE guest_id = ?').get(guestId);
  }

  // ------------------------------------------------------- daily counts ---
  /** Add `n` to a day's counter (made at 0 when new). @param {number} day UTC day @param {string} metric @param {number} [n] */
  bumpDaily(day, metric, n = 1) {
    this._q('INSERT INTO daily_counts (day, metric, value) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET value = value + excluded.value').run(day, metric, n);
  }

  /** Raise a day's counter to `value` when that is higher (a peak never goes down). */
  raiseDaily(day, metric, value) {
    this._q('INSERT INTO daily_counts (day, metric, value) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET value = MAX(value, excluded.value)').run(day, metric, value);
  }

  /** @returns {Array<{day: number, metric: string, value: number}>} the counters of days `from`..`to`, by day then metric */
  dailyCounts(from, to) {
    return this._q('SELECT day, metric, value FROM daily_counts WHERE day BETWEEN ? AND ? ORDER BY day, metric').all(from, to).map((r) => ({ day: r.day, metric: r.metric, value: r.value }));
  }

  // ---------------------------------------------------------- referrals ---
  /** Who invited a new account (attribution only: an invite earns nothing). */
  addReferral(inviteeId, inviterId) {
    this._q('INSERT INTO referrals (invitee_id, inviter_id) VALUES (?, ?)').run(inviteeId, inviterId);
  }

  // ------------------------------------------ webhooks, pending support ---
  /** @returns {boolean} false when the event was seen before */
  markWebhook(provider, eventId, now) {
    return this._q('INSERT OR IGNORE INTO webhook_events (provider, event_id, received_at) VALUES (?, ?, ?)').run(provider, eventId, now).changes === 1;
  }

  /** A donation for an email with no account yet (days is 0: a donation adds no days). @returns {boolean} false when that ref is already held */
  addPendingSupport(email, ref, now) {
    return this._q('INSERT OR IGNORE INTO pending_support (email, ref, days, created_at) VALUES (?, ?, 0, ?)').run(email, ref, now).changes === 1;
  }

  /** The held donations of one email, removed as they are returned. @returns {Array<{ref: string}>} */
  takePendingSupport(email) {
    return this.transaction(() => {
      const rows = this._q('SELECT ref FROM pending_support WHERE email = ? ORDER BY id').all(email).map((r) => ({ ref: r.ref }));
      if (rows.length > 0) this._q('DELETE FROM pending_support WHERE email = ?').run(email);
      return rows;
    });
  }
}

/**
 * @param {{file: string, log?: import('../log.js').Logger}} opts file is a path (its folder is created) or ':memory:'
 * @returns {Promise<Store|null>} null (after one warning) when the store cannot be used
 */
export async function openStore({ file, log = SILENT_LOG }) {
  let sqlite;
  try {
    sqlite = await loadSqlite();
  } catch (err) {
    log.warn(`accounts: node:sqlite is not available (${err && err.message}); playing without saved progress`);
    return null;
  }
  let db = null;
  try {
    const memory = file === ':memory:';
    if (!memory) mkdirSync(dirname(file), { recursive: true });
    db = new sqlite.DatabaseSync(file);
    if (!memory) {
      db.exec('PRAGMA journal_mode = WAL');
      // WAL + NORMAL: durable across a process crash, at most the last commits lost on a power cut;
      // a commit costs ~0.1 ms instead of a ~7 ms fsync on the loop every room ticks on (I3).
      db.exec('PRAGMA synchronous = NORMAL');
      // Another writer (an operator's sqlite3 session) blocks a statement this long at most.
      db.exec('PRAGMA busy_timeout = 100');
    }
    const store = new Store(db);
    store.migrate();
    // Enforce migration 6's REFERENCES on this connection: the pragma is per connection and a
    // no-op inside a transaction, so it runs here, after migrate(). Read-only tools and a
    // directly constructed Store (tests) do not get it; deleteProfile deletes children itself.
    // (node:sqlite already defaults enableForeignKeyConstraints to true; stating it keeps the
    // guarantee if that default changes or a connection is opened another way.)
    db.exec('PRAGMA foreign_keys = ON');
    return store;
  } catch (err) {
    try {
      db?.close();
    } catch {
      // never opened
    }
    log.warn(`accounts: could not open the database ${file} (${err && err.message}); playing without saved progress`);
    return null;
  }
}
