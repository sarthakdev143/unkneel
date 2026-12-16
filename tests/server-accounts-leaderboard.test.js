// Public leaderboards (6.7 "Leaderboards"): boards over the profile columns
// already persisted (xp / matches / wins), a public GET /api/leaderboard that
// never sends an id or an email, and a 60 s in-memory cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore, Store, LEADERBOARDS } from '../server/accounts/store.js';
import { MIGRATIONS } from '../server/accounts/migrations.js';
import { loadSqlite } from '../server/accounts/store.js';
import { periods } from '../server/accounts/rules.js';
import { levelInfo } from '../shared/progression.js';
import { testAccounts, TEST_SECRET, TEST_WALL_START } from '../server/accounts/testkit.js';
import { createAccountRoutes } from '../server/accounts/http.js';
import { signSession } from '../server/accounts/tokens.js';

async function seededStore() {
  const store = await openStore({ file: ':memory:' });
  const ace = store.createAccount({ googleSub: 'ace', email: 'ace@secret.example', name: 'Ace', now: 100, referralCode: 'ACE001', referredBy: null });
  store.updateProfile(ace.id, { xp: 9000, matches: 10, wins: 2, kills: 99 });
  const bee = store.createAccount({ googleSub: 'bee', email: 'bee@secret.example', name: 'Bee', now: 200, referralCode: 'BEE001', referredBy: null });
  store.updateProfile(bee.id, { xp: 9500, matches: 40, wins: 9, kills: 5 });
  const guest = store.createGuest('g'.repeat(32), 300);
  store.updateProfile(guest.id, { xp: 800, matches: 3, wins: 9, kills: 7 });
  const merged = store.createGuest('m'.repeat(32), 400);
  store.updateProfile(merged.id, { xp: 99999, matches: 99, wins: 99, mergedInto: ace.id });
  const fresh = store.createAccount({ googleSub: 'new', email: 'new@secret.example', name: 'New', now: 500, referralCode: 'NEW001', referredBy: null });
  return { store, ace, bee, guest, merged, fresh };
}

test('leaderboard store: level board (xp), wins and matches order by their own column then xp, merged and zero rows stay out', async () => {
  const { store, ace, bee, guest } = await seededStore();
  try {
    const level = store.leaderboard('level', 50);
    assert.deepEqual(level.map((r) => r.callsign), ['Bee', 'Ace', 'Guest'], 'xp desc; a nameless guest row shows as Guest');
    assert.deepEqual(level.map((r) => r.rank), [1, 2, 3]);
    assert.equal(level[1].profileId, ace.id);
    assert.equal(level[1].value, 9000);
    assert.equal(level[1].level, levelInfo(9000).level);
    assert.deepEqual(Object.keys(level[0]).sort(), ['callsign', 'level', 'profileId', 'rank', 'value']);

    const wins = store.leaderboard('wins', 50);
    assert.deepEqual(wins.map((r) => [r.callsign, r.value]), [['Bee', 9], ['Guest', 9], ['Ace', 2]], 'wins desc, xp breaks the tie');
    const matches = store.leaderboard('matches', 50);
    assert.deepEqual(matches.map((r) => [r.callsign, r.value]), [['Bee', 40], ['Ace', 10], ['Guest', 3]]);

    assert.deepEqual(store.leaderboard('level', 2).map((r) => r.callsign), ['Bee', 'Ace'], 'the limit holds');
    assert.equal(store.leaderboard('level', 50).length, 3, 'the merged guest and the zero-xp account are out');
    assert.throws(() => store.leaderboard('bogus', 5), /board/);
    assert.equal(bee.id > 0, true);
    assert.equal(guest.kind, 'guest');
  } finally {
    store.close();
  }
});

test('leaderboard migration 5: adds week_key and week_xp with defaults; an old row starts this week at 0', async () => {
  assert.equal(LEADERBOARDS.weekly?.column, 'week_xp', 'the weekly board reads week_xp');
  const sqlite = await loadSqlite();
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec('CREATE TABLE migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  for (const m of MIGRATIONS.filter((x) => x.version <= 4)) {
    db.exec(m.sql);
    db.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, 0)').run(m.version);
  }
  db.prepare("INSERT INTO profiles (kind, google_sub, email, name, created_at) VALUES ('account', 'old', 'old@x.example', 'Old', 0)").run();
  const store = new Store(db);
  try {
    store.migrate();
    const old = store.getProfile(1);
    assert.equal(old.weekKey, '', 'no week yet');
    assert.equal(old.weekXp, 0, 'no weekly XP yet');
    assert.equal(old.xp, 0, 'nothing rewritten');
    assert.deepEqual(store.leaderboard('weekly', 50, periods(TEST_WALL_START).weekly.key), [], 'an old row is off this week\'s board');
  } finally {
    store.close();
  }
});

test('leaderboard store: weekly board orders by week_xp and shows only the asked week', async () => {
  const { store, ace, bee, guest } = await seededStore();
  try {
    const week = periods(TEST_WALL_START).weekly.key;
    const lastWeek = periods(TEST_WALL_START - 7 * 86400000).weekly.key;
    store.updateProfile(ace.id, { weekKey: week, weekXp: 1200 });
    store.updateProfile(bee.id, { weekKey: week, weekXp: 3400 });
    store.updateProfile(guest.id, { weekKey: lastWeek, weekXp: 99999 });
    const board = store.leaderboard('weekly', 50, week);
    assert.deepEqual(board.map((r) => [r.callsign, r.value]), [['Bee', 3400], ['Ace', 1200]], 'week_xp desc, a last-week row stays out');
    assert.equal(board[0].level, levelInfo(9500).level, 'level still comes from lifetime xp');
    assert.deepEqual(store.leaderboard('weekly', 50, periods(TEST_WALL_START + 7 * 86400000).weekly.key), [], 'a week nobody played is empty');
  } finally {
    store.close();
  }
});

test('leaderboard weekly: recordMatch adds this match\'s xpGain to week_xp, a new week resets it, and a dry or zero-xp record does not move it', async () => {
  const { accounts, store, clock } = await testAccounts();
  try {
    const ace = store.createAccount({ googleSub: 'ace', email: 'ace@x.example', name: 'Ace', now: 100, referralCode: 'ACE001', referredBy: null });
    const bee = store.createAccount({ googleSub: 'bee', email: 'bee@x.example', name: 'Bee', now: 200, referralCode: 'BEE001', referredBy: null });
    const frames = [];
    const identityOf = (row) => ({ kind: 'account', profileId: row.id, guestId: '' });
    const connOf = (row) => ({ id: row.id, identity: identityOf(row), sendMsg(type, m) { frames.push({ type, ...m }); } });
    const base = { kills: 0, deaths: 0, assists: 0, headshots: 0, bestStreak: 0, shots: 0, hits: 0, killsBy: {}, bounties: 0, won: false, counted: true, botsOnly: false };
    const report = (row, matchId, over = {}) => ({
      matchId, recordKey: `wk-${matchId}`, endedAt: 0, wallMs: clock.now, rated: false, lobby: [],
      players: [{ id: 1, conn: connOf(row), identity: identityOf(row), team: 1, tally: { ...base, ...over } }],
    });
    const lastXpGain = () => {
      const p = frames.filter((f) => f.progress).at(-1).progress;
      return p.xpAfter - p.xpBefore;
    };
    const week1 = periods(clock.now).weekly.key;

    accounts.recordMatch(report(ace, 1, { kills: 2, won: true }));
    const aceGain = lastXpGain();
    let a = store.getProfile(ace.id);
    assert.equal(a.weekKey, week1);
    assert.equal(a.weekXp, aceGain, 'week_xp is this match\'s xpGain, not lifetime xp');
    assert.ok(a.weekXp > 0, 'earned this week');

    accounts.recordMatch(report(bee, 2, { kills: 4, won: true }));
    const beeGain = lastXpGain();
    assert.ok(beeGain > aceGain, 'bee earned more this week');
    assert.deepEqual(accounts.leaderboard('weekly', 10).map((r) => [r.callsign, r.value]), [['Bee', beeGain], ['Ace', aceGain]]);

    // A second match in the same week adds its own xpGain.
    accounts.recordMatch(report(ace, 3, { kills: 1, won: true }));
    a = store.getProfile(ace.id);
    assert.equal(a.weekXp, aceGain + lastXpGain(), 'same week accumulates');

    // A recorded match that earns no XP (uncounted, bots only, no kills) moves nothing.
    const before = store.getProfile(ace.id);
    accounts.recordMatch(report(ace, 4, { counted: false, botsOnly: true, deaths: 1 }));
    const after = store.getProfile(ace.id);
    assert.equal(after.weekXp, before.weekXp, 'zero xpGain adds nothing');
    assert.equal(after.weekKey, before.weekKey);

    // A dry run (a guest with no row yet that earned nothing) writes no row.
    const guestId = 'g'.repeat(32);
    const dryConn = { id: 77, identity: { kind: 'guest', profileId: 0, guestId }, sendMsg() {} };
    accounts.recordMatch({ matchId: 5, recordKey: 'wk-5', endedAt: 0, wallMs: clock.now, rated: false, lobby: [], players: [{ id: 1, conn: dryConn, identity: dryConn.identity, team: 1, tally: { ...base, counted: false } }] });
    assert.equal(store.getByGuest(guestId), null, 'dry: no row, no weekly write');

    // Next week (Monday 00:00 UTC): the first earning match resets week_xp to its own xpGain.
    clock.now = periods(clock.now).weekly.endsAt + 1000;
    const week2 = periods(clock.now).weekly.key;
    assert.notEqual(week2, week1);
    const stale = store.getProfile(bee.id);
    assert.equal(stale.weekKey, week1, 'bee has not played this week yet');
    assert.deepEqual(accounts.leaderboard('weekly', 10).map((r) => r.callsign), [], 'nothing from last week shows this week');
    accounts.recordMatch(report(ace, 6, { kills: 1, won: true }));
    const ace2 = lastXpGain();
    a = store.getProfile(ace.id);
    assert.equal(a.weekKey, week2);
    assert.equal(a.weekXp, ace2, 'the week boundary reset week_xp to this match');
    assert.ok(a.weekXp < before.weekXp + ace2, 'no last-week XP carried over');
    assert.ok(a.xp > a.weekXp, 'week_xp is its own counter, not lifetime xp');
    assert.deepEqual(accounts.leaderboard('weekly', 10).map((r) => [r.callsign, r.value]), [['Ace', ace2]], 'bee\'s last-week row is out');
  } finally {
    store.close();
  }
});

function fakeRes() {
  return {
    status: 0, headers: {}, text: '',
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(text) { this.text = text || ''; },
  };
}
const call = async (route, url, headers = {}) => {
  const req = { method: 'GET', url, headers, socket: { remoteAddress: '127.0.0.1' } };
  const res = fakeRes();
  assert.equal(await route(req, res), true, url);
  return { status: res.status, headers: res.headers, body: res.text ? JSON.parse(res.text) : null };
};

test('leaderboard http: GET defaults to the level board, clamps n, refuses a bad board, and sends no id or email', async () => {
  const { accounts, store } = await testAccounts();
  try {
    const ace = store.createAccount({ googleSub: 'ace', email: 'ace@secret.example', name: 'Ace', now: 100, referralCode: 'ACE001', referredBy: null });
    store.updateProfile(ace.id, { xp: 9000, matches: 10, wins: 2 });
    const bee = store.createAccount({ googleSub: 'bee', email: 'bee@secret.example', name: 'Bee', now: 200, referralCode: 'BEE001', referredBy: null });
    store.updateProfile(bee.id, { xp: 9500, matches: 40, wins: 9 });
    const route = createAccountRoutes(accounts);

    const def = await call(route, '/api/leaderboard');
    assert.equal(def.status, 200);
    assert.equal(def.body.board, 'level');
    assert.deepEqual(def.body.entries.map((e) => e.callsign), ['Bee', 'Ace']);
    assert.deepEqual(Object.keys(def.body.entries[0]).sort(), ['callsign', 'level', 'rank', 'value', 'you']);
    assert.equal(JSON.stringify(def.body).includes('secret.example'), false, 'no email');
    assert.equal(JSON.stringify(def.body).includes('profileId'), false, 'no profile id');

    const wins = await call(route, '/api/leaderboard?board=wins&n=1');
    assert.deepEqual(wins.body.entries.map((e) => [e.callsign, e.value]), [['Bee', 9]]);
    const clamped = await call(route, '/api/leaderboard?board=matches&n=999');
    assert.equal(clamped.body.entries.length, 2, 'n clamps to the 50 cap (only two rows exist)');

    const bad = await call(route, '/api/leaderboard?board=bogus');
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.body, { error: 'board' });

    // A signed-in caller is marked on their own row, without exposing the id.
    const token = signSession(TEST_SECRET, ace.id, ace.sessionEpoch, Math.floor(TEST_WALL_START / 1000));
    const mine = await call(route, '/api/leaderboard?board=level&n=50', { cookie: `bl_session=${token}` });
    assert.equal(mine.body.entries.find((e) => e.callsign === 'Ace')?.you, true);
    assert.equal(mine.body.entries.find((e) => e.callsign === 'Bee')?.you, false);
  } finally {
    store.close();
  }
});

test('leaderboard http: board=weekly serves this week\'s week_xp only', async () => {
  const { accounts, store } = await testAccounts();
  try {
    const week = periods(TEST_WALL_START).weekly.key;
    const lastWeek = periods(TEST_WALL_START - 7 * 86400000).weekly.key;
    const ace = store.createAccount({ googleSub: 'ace', email: 'ace@x.example', name: 'Ace', now: 100, referralCode: 'ACE001', referredBy: null });
    store.updateProfile(ace.id, { xp: 9000, weekKey: week, weekXp: 800 });
    const old = store.createAccount({ googleSub: 'old', email: 'old@x.example', name: 'Old', now: 200, referralCode: 'OLD001', referredBy: null });
    store.updateProfile(old.id, { xp: 9500, weekKey: lastWeek, weekXp: 4000 });
    const route = createAccountRoutes(accounts);
    const res = await call(route, '/api/leaderboard?board=weekly&n=10');
    assert.equal(res.status, 200);
    assert.equal(res.body.board, 'weekly');
    assert.deepEqual(res.body.entries.map((e) => [e.callsign, e.value]), [['Ace', 800]], 'only this week');
    assert.equal(JSON.stringify(res.body).includes('profileId'), false, 'no profile id');
  } finally {
    store.close();
  }
});

test('leaderboard http: a second call within 60 s serves the cache; without a store the board is 503', async () => {
  const { accounts, store } = await testAccounts();
  try {
    const ace = store.createAccount({ googleSub: 'ace', email: 'ace@x.example', name: 'Ace', now: 100, referralCode: 'ACE001', referredBy: null });
    store.updateProfile(ace.id, { xp: 9000, matches: 1, wins: 1 });
    const route = createAccountRoutes(accounts);
    const first = await call(route, '/api/leaderboard?board=level&n=10');
    store.updateProfile(ace.id, { xp: 123456 });
    const second = await call(route, '/api/leaderboard?board=level&n=10');
    assert.deepEqual(second.body, first.body, 'the cached payload, not the new xp');
  } finally {
    store.close();
  }

  const gone = await testAccounts({ store: null });
  const route = createAccountRoutes(gone.accounts);
  const res = await call(route, '/api/leaderboard');
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { error: 'unavailable' });
});
