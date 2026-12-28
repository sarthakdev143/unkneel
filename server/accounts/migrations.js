// The accounts database schema, as an ordered list of migrations. Each one
// runs once, inside its own transaction, and is recorded in `migrations`.
// Never edit a released migration: append a new version instead.
// Note (v1 below): referrals.shared_matches/qualified_at are legacy columns nothing increments
// or reads — a referral earns nothing, so there is no qualification to game; a future reward
// must design its anti-alt rule in the same commit.

/** @type {ReadonlyArray<{version: number, sql: string}>} */
export const MIGRATIONS = Object.freeze([
  Object.freeze({
    version: 1,
    sql: `
CREATE TABLE profiles (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('guest','account')),
  guest_id TEXT UNIQUE,
  google_sub TEXT UNIQUE,
  email TEXT,
  name TEXT NOT NULL DEFAULT '',
  merged_into INTEGER,
  created_at INTEGER NOT NULL,
  xp INTEGER NOT NULL DEFAULT 0,
  held_xp INTEGER NOT NULL DEFAULT 0,
  matches INTEGER NOT NULL DEFAULT 0,
  human_matches INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  deaths INTEGER NOT NULL DEFAULT 0,
  assists INTEGER NOT NULL DEFAULT 0,
  headshots INTEGER NOT NULL DEFAULT 0,
  shots INTEGER NOT NULL DEFAULT 0,
  hits INTEGER NOT NULL DEFAULT 0,
  last_match_day INTEGER NOT NULL DEFAULT -1,
  streak_days INTEGER NOT NULL DEFAULT 0,
  last_login_day INTEGER NOT NULL DEFAULT -1,
  session_epoch INTEGER NOT NULL DEFAULT 0,
  referral_code TEXT UNIQUE,
  referred_by INTEGER,
  lean_until INTEGER NOT NULL DEFAULT 0,
  supporter INTEGER NOT NULL DEFAULT 0,
  equipped TEXT NOT NULL DEFAULT '{}',
  loadouts TEXT NOT NULL DEFAULT '[]',
  ads_watched INTEGER NOT NULL DEFAULT 0,
  friends_spent INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX profiles_email ON profiles(email);
CREATE TABLE weapon_kills (
  profile_id INTEGER NOT NULL,
  weapon TEXT NOT NULL,
  kills INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (profile_id, weapon)
);
CREATE TABLE challenges (
  profile_id INTEGER NOT NULL,
  period_key TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  progress INTEGER NOT NULL,
  done_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (profile_id, period_key, challenge_id)
);
CREATE TABLE referrals (
  invitee_id INTEGER PRIMARY KEY,
  inviter_id INTEGER NOT NULL,
  shared_matches INTEGER NOT NULL DEFAULT 0,
  qualified_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX referrals_inviter ON referrals(inviter_id);
CREATE TABLE grants (
  id INTEGER PRIMARY KEY,
  profile_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  days INTEGER NOT NULL,
  ref TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (source, ref)
);
CREATE TABLE webhook_events (
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (provider, event_id)
);
CREATE TABLE pending_support (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  ref TEXT UNIQUE,
  days INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX pending_support_email ON pending_support(email);
`,
  }),
  // The hidden skill rating (CONTRACT 6.7 "Skill rating", server/accounts/rating.js): RATING.START /
  // START_RD for every row; a profile that has played (3+ counted matches) before ratings existed
  // starts at RATING.SEED_PLAYED with RATING.SEED_RD, the regular bots it was facing (tests pin the
  // numbers to rating.js). rated_day is the UTC day of the last rated match (-1: none), which the
  // rd widens from. Adds columns only: nothing is dropped or rewritten.
  Object.freeze({
    version: 2,
    sql: `
ALTER TABLE profiles ADD COLUMN rating REAL NOT NULL DEFAULT 700;
ALTER TABLE profiles ADD COLUMN rating_rd REAL NOT NULL DEFAULT 300;
ALTER TABLE profiles ADD COLUMN rated_matches INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN rated_day INTEGER NOT NULL DEFAULT -1;
UPDATE profiles SET rating = 1100, rating_rd = 200 WHERE matches >= 3;
`,
  }),
  // The funnel counters (CONTRACT 6.7 "Funnel counters", server/accounts/funnel.js): one number per UTC
  // day and metric, for the owner's `node tools/stats.mjs`. Anonymous by construction: no profile id,
  // guest id or address. A new table only: no existing row is read or written.
  Object.freeze({
    version: 3,
    sql: `
CREATE TABLE daily_counts (
  day INTEGER NOT NULL,
  metric TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
) WITHOUT ROWID;
`,
  }),
  // Match receipts (dedupe a retried report) and supply-drop grants (playbook M7): both keyed
  // by the real profile id, written inside the record transaction or not at all.
  Object.freeze({
    version: 4,
    sql: `
CREATE TABLE match_receipts (
  profile_id INTEGER NOT NULL REFERENCES profiles(id),
  record_key TEXT NOT NULL,
  PRIMARY KEY (profile_id, record_key)
);
CREATE TABLE supply_unlocks (
  profile_id INTEGER NOT NULL REFERENCES profiles(id),
  unlock_id TEXT NOT NULL,
  PRIMARY KEY (profile_id, unlock_id)
);
`,
  }),
  // This week's XP (CONTRACT 6.7 "Leaderboards", the `weekly` board): the period key (`periods().weekly.key`,
  // e.g. 'w2026-11-09') and the XP earned in it. Empty / 0 for rows written before it: the first record
  // resets both. Adds columns only: nothing is dropped or rewritten.
  Object.freeze({
    version: 5,
    sql: `
ALTER TABLE profiles ADD COLUMN week_key TEXT NOT NULL DEFAULT '';
ALTER TABLE profiles ADD COLUMN week_xp INTEGER NOT NULL DEFAULT 0;
`,
  }),
  // Every child table cascades from its profile (CONTRACT 6.7 "Deleting an account"), so
  // `DELETE FROM profiles` can never strand rows. SQLite cannot add a constraint, so each table
  // is rebuilt: create, copy, drop, rename (the column list is the released one, verbatim).
  // Orphan rows go first: none were reachable (the tables without a REFERENCES could hold them,
  // and the copy would refuse them once the constraint exists). `profiles` itself is not rebuilt:
  // its merged_into / referred_by stay bare integers (a merged guest is not a foreign key; the
  // service clears back-pointers). PRAGMA foreign_keys is a no-op inside this transaction and
  // per connection: openStore turns it on after migrate(), not here.
  Object.freeze({
    version: 6,
    sql: `
DELETE FROM weapon_kills   WHERE profile_id NOT IN (SELECT id FROM profiles);
DELETE FROM challenges     WHERE profile_id NOT IN (SELECT id FROM profiles);
DELETE FROM grants         WHERE profile_id NOT IN (SELECT id FROM profiles);
DELETE FROM match_receipts WHERE profile_id NOT IN (SELECT id FROM profiles);
DELETE FROM supply_unlocks WHERE profile_id NOT IN (SELECT id FROM profiles);
DELETE FROM referrals WHERE invitee_id NOT IN (SELECT id FROM profiles)
                      OR inviter_id NOT IN (SELECT id FROM profiles);

CREATE TABLE weapon_kills_v6 (
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  weapon TEXT NOT NULL,
  kills INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (profile_id, weapon)
);
INSERT INTO weapon_kills_v6 (profile_id, weapon, kills) SELECT profile_id, weapon, kills FROM weapon_kills;
DROP TABLE weapon_kills;
ALTER TABLE weapon_kills_v6 RENAME TO weapon_kills;

CREATE TABLE challenges_v6 (
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  period_key TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  progress INTEGER NOT NULL,
  done_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (profile_id, period_key, challenge_id)
);
INSERT INTO challenges_v6 (profile_id, period_key, challenge_id, progress, done_at) SELECT profile_id, period_key, challenge_id, progress, done_at FROM challenges;
DROP TABLE challenges;
ALTER TABLE challenges_v6 RENAME TO challenges;

CREATE TABLE match_receipts_v6 (
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  record_key TEXT NOT NULL,
  PRIMARY KEY (profile_id, record_key)
);
INSERT INTO match_receipts_v6 (profile_id, record_key) SELECT profile_id, record_key FROM match_receipts;
DROP TABLE match_receipts;
ALTER TABLE match_receipts_v6 RENAME TO match_receipts;

CREATE TABLE supply_unlocks_v6 (
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  unlock_id TEXT NOT NULL,
  PRIMARY KEY (profile_id, unlock_id)
);
INSERT INTO supply_unlocks_v6 (profile_id, unlock_id) SELECT profile_id, unlock_id FROM supply_unlocks;
DROP TABLE supply_unlocks;
ALTER TABLE supply_unlocks_v6 RENAME TO supply_unlocks;

CREATE TABLE grants_v6 (
  id INTEGER PRIMARY KEY,
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  days INTEGER NOT NULL,
  ref TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (source, ref)
);
INSERT INTO grants_v6 (id, profile_id, source, days, ref, created_at) SELECT id, profile_id, source, days, ref, created_at FROM grants;
DROP TABLE grants;
ALTER TABLE grants_v6 RENAME TO grants;

CREATE TABLE referrals_v6 (
  invitee_id INTEGER PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  inviter_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  shared_matches INTEGER NOT NULL DEFAULT 0,
  qualified_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO referrals_v6 (invitee_id, inviter_id, shared_matches, qualified_at) SELECT invitee_id, inviter_id, shared_matches, qualified_at FROM referrals;
DROP TABLE referrals;
ALTER TABLE referrals_v6 RENAME TO referrals;
CREATE INDEX referrals_inviter ON referrals(inviter_id);
`,
  }),
  // Retired account ids (INTEGER PRIMARY KEY is the rowid, so SQLite reuses the id of a deleted
  // max-id profile) and the session epoch their last owner had. createAccount bumps the reusing
  // account past that epoch, so none of the deleted account's 180-day session tokens match it.
  // A new table only.
  Object.freeze({
    version: 7,
    sql: `
CREATE TABLE retired_profiles (
  id INTEGER PRIMARY KEY,
  epoch INTEGER NOT NULL
);
`,
  }),
  // Revoked guest ids (CONTRACT 6.7 "Deleting an account"): a guest token is stateless, so deleting
  // a guest (or an account and the guests it merged) records the id here, and bindHello/sign-in treat
  // it as unknown: a fresh guest, same flow as an expired token. Kept (a row per deleted guest, never
  // pruned): a pre-expiry undated token has no clock to expire on, so its tombstone must outlive it.
  // A new table only.
  Object.freeze({
    version: 8,
    sql: `
CREATE TABLE revoked_guests (
  guest_id TEXT PRIMARY KEY,
  revoked_at INTEGER NOT NULL
) WITHOUT ROWID;
`,
  }),
  // The dead counters of the retired access economy (CRITIQUE 16.14, DS313 census): ads_watched
  // and friends_spent were last written before 2026-11-20 and nothing reads or writes them any
  // more (the ProfileRow plumbing carried them only as inert defaults, removed with this drop).
  // DROP COLUMN is enough (SQLite >= 3.35, bundled with node:sqlite; engines pin node >= 22.13):
  // neither column carries an index or a constraint, so no table rebuild. lean_until stays: it is
  // not this migration's business, and old rows keep their old value, unused (CONTRACT 6.7).
  Object.freeze({
    version: 9,
    sql: `
ALTER TABLE profiles DROP COLUMN ads_watched;
ALTER TABLE profiles DROP COLUMN friends_spent;
`,
  }),
  // The prestige count (CONTRACT 6.7 "Prestige"): how many times a level-100 profile has
  // prestiges. The prestige action itself lives in writes.js; this is only the counter's home.
  // Adds one column only: nothing is dropped or rewritten.
  Object.freeze({
    version: 10,
    sql: `
ALTER TABLE profiles ADD COLUMN prestige INTEGER NOT NULL DEFAULT 0;
`,
  }),
]);
