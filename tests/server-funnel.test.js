// The funnel counters (CONTRACT 6.7 "Funnel counters"): anonymous daily numbers for the owner, kept by
// the server in the accounts database (migration 3) and read only by `node tools/stats.mjs`. A day is a
// UTC day; a counter is a number, never a list of who: no profile id, guest id or address is stored,
// nothing goes on the wire, no route serves them, and a failing counter never costs a match record.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../server/roomManager.js';
import { fakeConn } from '../server/testkit.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { Store, loadSqlite, openStore } from '../server/accounts/store.js';
import { MIGRATIONS } from '../server/accounts/migrations.js';
import { FUNNEL, FUNNEL_METRICS } from '../server/accounts/funnel.js';
import { utcDay } from '../server/accounts/rules.js';
import { readFunnel } from '../tools/stats.mjs';
import { initMaps } from '../shared/maps/index.js';
import { C2S } from '../shared/protocol.js';
import { PHASE, PREROUND_MS, TICK_MS } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';

const DAY_MS = 86400000;
const STATS = fileURLToPath(new URL('../tools/stats.mjs', import.meta.url));

before(async () => {
  await initMaps({ build: true });
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

async function world(overrides = {}) {
  const t = await testAccounts(overrides);
  const clock = { t: 5000.01 };
  const manager = new RoomManager({ now: () => clock.t, random: mulberry32(91), accounts: t.accounts });
  t.accounts.onIdentityChanged = (conn) => manager.refreshPlayer(conn);
  const conns = [];
  const w = {
    t, manager, clock, conns,
    today: () => utcDay(t.clock.now),
    pump(seconds) {
      const n = Math.round((seconds * 1000) / TICK_MS);
      for (let i = 0; i < n; i++) {
        clock.t += TICK_MS;
        manager.pump(clock.t);
      }
    },
    /** A browser saying hello: a brand-new guest, or the guest of `token`. */
    guest(token) {
      const conn = fakeConn();
      const reply = t.accounts.bindHello(conn, token);
      conn.token = reply.guestToken || token;
      conns.push(conn);
      return conn;
    },
    /** A guest with a row and `matches` counted matches. */
    played(matches) {
      const conn = w.guest();
      const id = t.accounts.ensureProfile(conn);
      t.store.updateProfile(id, { matches });
      t.accounts.refresh(conn);
      return conn;
    },
    /** Quick Play, then `loaded`: the room. */
    play(conn, name = 'Player') {
      manager.handle(conn, { t: C2S.QUICK_PLAY, name });
      const room = manager.get(conn.roomCode);
      if (!room) throw new Error(`no room: ${JSON.stringify(conn.errors)}`);
      manager.handle(conn, { t: C2S.LOADED });
      return room;
    },
    leave(conn) {
      manager.handle(conn, { t: C2S.LEAVE_ROOM });
    },
    live(room) {
      w.pump(PREROUND_MS / 1000 + 0.5);
      assert.equal(room.match.phase, PHASE.LIVE);
    },
    /** End a match by time; `ageMs` of live play for everyone in it first (120 s counts it). */
    async finish(room, ageMs = 130000) {
      const m = room.match;
      m.liveStartedAt -= ageMs;
      for (const p of m.players.values()) p.joinedAt -= ageMs;
      m.phaseEndsAt = m.time + 20;
      for (let i = 0; i < 20 && m.phase !== PHASE.POST; i++) w.pump(0.1);
      assert.equal(m.phase, PHASE.POST);
      await settle();
      return m;
    },
    /** Every counter of a day (0 when it has no row). */
    counts(day = w.today()) {
      const out = Object.fromEntries(FUNNEL_METRICS.map((m) => [m, 0]));
      for (const r of t.store.dailyCounts(day, day)) out[r.metric] = r.value;
      return out;
    },
  };
  return w;
}

/** A database as the live server has it before this change: migrations 1 and 2, with a row. */
async function versionTwo(file = ':memory:') {
  const sqlite = await loadSqlite();
  const db = new sqlite.DatabaseSync(file);
  db.exec('CREATE TABLE migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  for (const m of MIGRATIONS.filter((x) => x.version <= 2)) {
    db.exec(m.sql);
    db.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, 0)').run(m.version);
  }
  db.prepare("INSERT INTO profiles (kind, guest_id, created_at, matches, xp) VALUES ('guest', 'veteran', 0, 40, 12345)").run();
  return db;
}

test('migration 3 adds the daily counters to a version-2 database in one transaction: one new table, every old row as it was', async () => {
  const m3 = MIGRATIONS.find((m) => m.version === 3);
  assert.ok(m3, 'migration 3 exists');
  assert.equal(MIGRATIONS.at(-1), m3);
  assert.doesNotMatch(m3.sql, /\b(DROP|ALTER|UPDATE|DELETE|INSERT)\b/i, 'additive only: it creates, it never rewrites');
  const db = await versionTwo();
  const store = new Store(db);
  store.migrate();
  assert.equal(store.applied, 1);
  assert.deepEqual(db.prepare('SELECT version FROM migrations ORDER BY version').all().map((r) => r.version), [1, 2, 3]);
  const cols = db.prepare('PRAGMA table_info(daily_counts)').all().map((c) => c.name);
  assert.deepEqual(cols, ['day', 'metric', 'value'], 'a day, a metric name and a number: nothing that names a player');
  const vet = store.getByGuest('veteran');
  assert.equal(vet.matches, 40);
  assert.equal(vet.xp, 12345);
  store.close();
});

test('first match started: a new profile loading into a match counts once a day, however often it starts; a played profile does not', async () => {
  const w = await world();
  const a = w.guest();
  w.play(a, 'Newbie');
  assert.equal(w.counts()[FUNNEL.FIRST_STARTED], 1);
  // Quits the first match and starts again the same day: still one person.
  w.leave(a);
  w.play(a, 'Newbie');
  assert.equal(w.counts()[FUNNEL.FIRST_STARTED], 1);
  // A second tab of the same guest is the same person too.
  const a2 = w.guest(a.token);
  w.play(a2, 'Newbie');
  assert.equal(w.counts()[FUNNEL.FIRST_STARTED], 1);
  const b = w.guest();
  w.play(b, 'Other');
  assert.equal(w.counts()[FUNNEL.FIRST_STARTED], 2);
  const vet = w.played(5);
  w.play(vet, 'Vet');
  const c = w.counts();
  assert.equal(c[FUNNEL.FIRST_STARTED], 2, 'a profile with counted matches is no newcomer');
  assert.equal(c[FUNNEL.SECOND_STARTED], 0);
});

test('a match is started when the player has loaded into it, not when it is merely seated', async () => {
  const w = await world();
  const a = w.guest();
  w.manager.handle(a, { t: C2S.QUICK_PLAY, name: 'Newbie' });
  assert.ok(w.manager.get(a.roomCode));
  assert.equal(w.counts()[FUNNEL.FIRST_STARTED], 0, 'still loading the map');
  w.manager.handle(a, { t: C2S.LOADED });
  assert.equal(w.counts()[FUNNEL.FIRST_STARTED], 1);
  w.manager.handle(a, { t: C2S.LOADED });
  assert.equal(w.counts()[FUNNEL.FIRST_STARTED], 1, 'a repeated loaded changes nothing');
});

test('first match finished and matches finished are counted in the match-end record; a match too short to count finishes a match, not a first match', async () => {
  const w = await world();
  const a = w.guest();
  const room = w.play(a);
  w.live(room);
  await w.finish(room);
  let c = w.counts();
  assert.equal(c[FUNNEL.FIRST_FINISHED], 1);
  assert.equal(c[FUNNEL.MATCHES_FINISHED], 1);

  const b = w.guest();
  const room2 = w.play(b);
  w.live(room2);
  await w.finish(room2, 1000);
  c = w.counts();
  assert.equal(c[FUNNEL.MATCHES_FINISHED], 2);
  assert.equal(c[FUNNEL.FIRST_FINISHED], 1, 'under two minutes of play: not a counted match');

  // a's next counted match is no first match.
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Player' });
  w.manager.handle(a, { t: C2S.LOADED });
  const again = w.manager.get(a.roomCode);
  w.live(again);
  await w.finish(again);
  c = w.counts();
  assert.equal(c[FUNNEL.FIRST_FINISHED], 1);
  assert.equal(c[FUNNEL.MATCHES_FINISHED], 3);
});

test('second match started: after the first counted match, the next match loaded is a second start (once a day)', async () => {
  const w = await world();
  const a = w.guest();
  const room = w.play(a);
  w.live(room);
  await w.finish(room);
  assert.equal(a.skill.matches, 1);
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Player' });
  w.manager.handle(a, { t: C2S.LOADED });
  let c = w.counts();
  assert.equal(c[FUNNEL.SECOND_STARTED], 1);
  assert.equal(c[FUNNEL.FIRST_STARTED], 1);
  w.leave(a);
  w.play(a);
  c = w.counts();
  assert.equal(c[FUNNEL.SECOND_STARTED], 1, 'the same person the same day');
});

test('returned: a profile seen on an earlier UTC day that binds again counts once that day; a new guest and a same-day visit do not', async () => {
  const w = await world();
  const a = w.guest();
  w.t.accounts.ensureProfile(a);
  w.guest(a.token);
  assert.equal(w.counts()[FUNNEL.RETURNED], 0, 'the same day');
  w.t.clock.now += DAY_MS;
  w.guest(a.token);
  w.guest(a.token);
  w.guest();
  assert.equal(w.counts()[FUNNEL.RETURNED], 1, 'once, and only the returning profile');
  assert.equal(w.counts(w.today() - 1)[FUNNEL.RETURNED], 0);
});

test('returned: an account binding for the first time (signed up today, never bound) is new, not back', async () => {
  const w = await world();
  const g = w.guest();
  const { profileId } = w.t.accounts.signInDev('Rook', g.token);
  assert.equal(w.t.store.getProfile(profileId).lastLoginDay, -1, 'a sign-up has never bound a socket');
  const conn = fakeConn();
  conn.sessionProfileId = profileId;
  w.t.accounts.bindHello(conn);
  assert.equal(conn.identity.profileId, profileId);
  assert.equal(w.counts()[FUNNEL.RETURNED], 0);
  w.t.clock.now += DAY_MS;
  const next = fakeConn();
  next.sessionProfileId = profileId;
  w.t.accounts.bindHello(next);
  assert.equal(w.counts()[FUNNEL.RETURNED], 1, 'the next day it is back');
});

test('peak players: the most humans in rooms at once that day, written only when it rises; the next UTC day starts again', async () => {
  const w = await world();
  const writes = [];
  const raise = w.t.store.raiseDaily.bind(w.t.store);
  w.t.store.raiseDaily = (...args) => {
    writes.push(args);
    return raise(...args);
  };
  const people = [w.guest(), w.guest(), w.played(4)];
  for (const p of people) w.play(p);
  w.pump(1.2);
  assert.equal(w.counts()[FUNNEL.PEAK_PLAYERS], 3);
  const after = writes.length;
  w.leave(people[0]);
  w.pump(3);
  assert.equal(w.counts()[FUNNEL.PEAK_PLAYERS], 3, 'a peak never goes down');
  assert.equal(writes.length, after, 'no write while the count does not rise');
  w.t.clock.now += DAY_MS;
  w.pump(1.2);
  assert.equal(w.counts()[FUNNEL.PEAK_PLAYERS], 2, 'a new day has its own peak');
  assert.equal(w.counts(w.today() - 1)[FUNNEL.PEAK_PLAYERS], 3);
});

test('UTC midnight: the once-a-day memory of who started resets, and a match counts on the day it ends', async () => {
  const w = await world();
  w.t.clock.now = Date.UTC(2026, 10, 14, 23, 59, 50);
  const day = w.today();
  const a = w.guest();
  const room = w.play(a);
  assert.equal(w.counts(day)[FUNNEL.FIRST_STARTED], 1);
  w.live(room);
  w.t.clock.now = Date.UTC(2026, 10, 15, 0, 0, 10);
  await w.finish(room, 1000);
  assert.equal(w.counts(day)[FUNNEL.MATCHES_FINISHED], 0);
  assert.equal(w.counts(day + 1)[FUNNEL.MATCHES_FINISHED], 1);
  w.leave(a);
  w.play(a);
  assert.equal(w.counts(day + 1)[FUNNEL.FIRST_STARTED], 1, 'a new day: counted again');
  assert.equal(w.counts(day)[FUNNEL.FIRST_STARTED], 1);
});

test('a failing counter never costs a match: the record is kept, the server is not degraded, and newcomers still get the guided match', async () => {
  const w = await world();
  w.t.store.db.exec('DROP TABLE daily_counts');
  const a = w.guest();
  const room = w.play(a);
  assert.equal(room.match.guided, true);
  w.live(room);
  await w.finish(room);
  assert.equal(w.t.store.getByGuest(a.identity.guestId).matches, 1, 'the match was recorded');
  assert.equal(w.t.accounts.degraded, false);
  const b = w.guest();
  w.t.clock.now += DAY_MS;
  w.guest(a.token);
  assert.equal(w.play(b).match.guided, true, 'the rooms still know who is new');
  w.pump(1.2);
});

test('privacy: no frame any player received carries a counter, and the table holds only known metric names', async () => {
  const w = await world();
  const a = w.guest();
  const room = w.play(a);
  w.live(room);
  await w.finish(room);
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Player' });
  w.manager.handle(a, { t: C2S.LOADED });
  w.pump(1.2);
  for (const conn of w.conns) {
    // A binary snapshot frame is numbers only; its bytes are looked through as text all the same.
    for (const f of conn.frames) assert.doesNotMatch(typeof f === 'string' ? f : Buffer.from(f).toString('latin1'), /first_started|first_finished|second_started|matches_finished|peak_players|daily_counts|firstCounted/);
  }
  const names = w.t.store.db.prepare('SELECT DISTINCT metric FROM daily_counts').all().map((r) => r.metric);
  assert.ok(names.length >= 4);
  for (const n of names) assert.ok(FUNNEL_METRICS.includes(n), n);
});

test('tools/stats.mjs reads the counters read-only and prints each day; a version-2 database is reported, never migrated', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bl-funnel-'));
  try {
    const file = join(dir, 'breachline.db');
    const store = await openStore({ file });
    const day = utcDay(Date.UTC(2026, 10, 20, 9));
    store.bumpDaily(day, FUNNEL.FIRST_STARTED, 7);
    store.bumpDaily(day, FUNNEL.FIRST_FINISHED, 5);
    store.bumpDaily(day, FUNNEL.SECOND_STARTED, 3);
    store.bumpDaily(day + 1, FUNNEL.RETURNED, 2);
    store.raiseDaily(day, FUNNEL.PEAK_PLAYERS, 9);
    store.raiseDaily(day, FUNNEL.PEAK_PLAYERS, 4);
    store.close();
    const before = readFileSync(file);
    const rows = readFunnel(file);
    assert.equal(rows.migrated, true);
    const d = rows.days.find((r) => r.day === day);
    assert.equal(d[FUNNEL.FIRST_STARTED], 7);
    assert.equal(d[FUNNEL.PEAK_PLAYERS], 9);
    const out = execFileSync(process.execPath, [STATS, `--data=${dir}`, '--days=3650'], { encoding: 'utf8' });
    assert.match(out, /2026-11-20/);
    assert.match(out, /2026-11-21/);
    assert.deepEqual(readFileSync(file), before, 'the database file is byte for byte as it was');
    assert.equal(existsSync(`${file}-journal`), false);

    const old = join(dir, 'old.db');
    (await versionTwo(old)).close();
    const oldBytes = readFileSync(old);
    assert.equal(readFunnel(old).migrated, false);
    const said = execFileSync(process.execPath, [STATS, `--db=${old}`], { encoding: 'utf8' });
    assert.match(said, /not yet/i);
    assert.deepEqual(readFileSync(old), oldBytes, 'never migrated by a read');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
