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
]);
