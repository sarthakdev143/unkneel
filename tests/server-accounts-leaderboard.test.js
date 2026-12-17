// Public leaderboards (6.7 "Leaderboards"): boards over the profile columns
// already persisted (xp / matches / wins), a public GET /api/leaderboard that
// never sends an id or an email, and a 60 s in-memory cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore, Store, LEADERBOARDS } from '../server/accounts/store.js';
import { MIGRATIONS } from '../server/accounts/migrations.js';
import { loadSqlite } from '../server/accounts/store.js';
import { periods, drawChallenges } from '../server/accounts/rules.js';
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

/** A report/conn harness through the real recordMatch path (account or guest rows). */
function matchRecorder(clock) {
  const frames = [];
  const identityOf = (row) => (row.kind === 'guest'
    ? { kind: 'guest', profileId: 0, guestId: row.guestId }
    : { kind: 'account', profileId: row.id, guestId: '' });
  const connOf = (row) => ({ id: row.id, name: row.name || '', identity: identityOf(row), sendMsg(type, m) { frames.push({ type, ...m }); } });
  const base = { kills: 0, deaths: 0, assists: 0, headshots: 0, bestStreak: 0, shots: 0, hits: 0, killsBy: {}, bounties: 0, won: false, counted: true, botsOnly: false };
  const report = (row, matchId, over = {}, wallMs = clock.now) => ({
    matchId, recordKey: `wk-${matchId}`, endedAt: 0, wallMs, rated: false, lobby: [],
    players: [{ id: 1, conn: connOf(row), identity: identityOf(row), team: 1, tally: { ...base, ...over } }],
  });
  const lastProgress = () => frames.filter((f) => f.progress).at(-1).progress;
  return { identityOf, report, lastProgress };
}

test('leaderboard weekly pins: known xpGain banks into week_xp, Monday 00:00 UTC rollover resets it without moving lifetime xp, and level/wins boards stay unfiltered', async () => {
  const { accounts, store, clock } = await testAccounts();
  try {
    const ace = store.createAccount({ googleSub: 'ace', email: 'ace@x.example', name: 'Ace', now: 100, referralCode: 'ACE001', referredBy: null });
    const bee = store.createAccount({ googleSub: 'bee', email: 'bee@x.example', name: 'Bee', now: 200, referralCode: 'BEE001', referredBy: null });
    const { identityOf, report, lastProgress } = matchRecorder(clock);
    const week1 = periods(clock.now).weekly.key;
    assert.equal(week1, 'w2026-11-09');

    // Known XP: a counted, non-bots-only, not-won match with 0 kills on a fresh profile earns
    // complete 250 + firstOfDay 750 (streak bonus 0) = 1000.
    accounts.recordMatch(report(ace, 1));
    let p = lastProgress();
    assert.equal(p.xpAfter - p.xpBefore, 1000, 'known arc gain 1000');
    let a = store.getProfile(ace.id);
    assert.equal(a.weekKey, week1);
    assert.equal(a.weekXp, 1000, 'week_xp is the exact match xpGain');
    assert.equal(a.xp, 1000, 'lifetime xp takes the same gain');

    // ProfileView carries no weekly fields; exportData.week is the profile surface for them,
    // and the profile view matches the store row.
    const exp = accounts.exportData(identityOf(ace));
    assert.deepEqual(exp.week, { key: week1, xp: 1000 }, 'exported weekly figures match the row');
    assert.deepEqual(exp.profile, accounts.profileView(identityOf(ace)));
    assert.equal(exp.profile.xp, a.xp);
    assert.equal(exp.profile.level, levelInfo(a.xp).level);
    assert.equal(exp.profile.heldXp, a.heldXp);

    // A won first match adds the 500 victory line: 250 + 500 + 750 = 1500.
    accounts.recordMatch(report(bee, 2, { won: true }));
    p = lastProgress();
    assert.equal(p.xpAfter - p.xpBefore, 1500, 'known win gain 1500');
    const b = store.getProfile(bee.id);
    assert.equal(b.weekKey, week1);
    assert.equal(b.weekXp, 1500);
    assert.equal(b.xp, 1500);
    assert.equal(b.wins, 1);
    assert.deepEqual(accounts.leaderboard('weekly', 10).map((r) => [r.callsign, r.value]), [['Bee', 1500], ['Ace', 1000]], 'week_xp orders the weekly board');
    assert.deepEqual(accounts.leaderboard('level', 10).map((r) => [r.callsign, r.value]), [['Bee', 1500], ['Ace', 1000]]);
    assert.deepEqual(accounts.leaderboard('wins', 10).map((r) => [r.callsign, r.value]), [['Bee', 1]]);

    // One millisecond before Monday 00:00 UTC is still week 1, even though it is a new UTC day
    // (Sunday -> firstOfDay pays again: 250 + 750 = 1000).
    const boundary = periods(clock.now).weekly.endsAt;
    assert.equal(new Date(boundary).toISOString(), '2026-11-16T00:00:00.000Z');
    clock.now = boundary - 1;
    accounts.recordMatch(report(ace, 3));
    p = lastProgress();
    assert.equal(p.xpAfter - p.xpBefore, 1000);
    a = store.getProfile(ace.id);
    assert.equal(a.weekKey, week1, 'last millisecond of the week keeps the old week key');
    assert.equal(a.weekXp, 2000, 'same week accumulates');
    assert.equal(a.xp, 2000);

    // Monday 00:00 UTC exactly: next match starts week 2 and resets week_xp to its own xpGain.
    // lastMatchDay was Sunday, so firstOfDay pays again: 250 + 750 = 1000.
    clock.now = boundary;
    const week2 = periods(clock.now).weekly.key;
    assert.equal(week2, 'w2026-11-16');
    accounts.recordMatch(report(ace, 4));
    p = lastProgress();
    assert.equal(p.xpAfter - p.xpBefore, 1000);
    a = store.getProfile(ace.id);
    assert.equal(a.weekKey, week2);
    assert.equal(a.weekXp, 1000, 'week_xp resets at the Monday 00:00 UTC boundary, not cumulative');
    assert.equal(a.xp, 3000, 'lifetime xp is unaffected by the weekly reset');

    // Bee's row still says week 1: excluded from the current weekly board, still on the other boards.
    const stale = store.getProfile(bee.id);
    assert.equal(stale.weekKey, week1);
    assert.equal(stale.weekXp, 1500);
    assert.deepEqual(accounts.leaderboard('weekly', 10).map((r) => [r.callsign, r.value]), [['Ace', 1000]], 'last week\'s row is filtered out of this week\'s board');
    assert.deepEqual(accounts.leaderboard('level', 10).map((r) => [r.callsign, r.value]), [['Ace', 3000], ['Bee', 1500]], 'level board uses lifetime xp, not week_key');
    assert.deepEqual(accounts.leaderboard('wins', 10).map((r) => [r.callsign, r.value]), [['Bee', 1]], 'wins board ignores week_key');
  } finally {
    store.close();
  }
});

test('leaderboard weekly pins: held XP never enters week_xp — guest challenge XP pays as xpGain now, legacy heldXp banks into lifetime xp only', async () => {
  const { accounts, store, clock } = await testAccounts();
  try {
    const week = periods(clock.now).weekly.key;
    const day = periods(clock.now).daily.key;
    const guestId = 'c'.repeat(32);
    const guest = store.createGuest(guestId, 100);
    const { identityOf, report, lastProgress } = matchRecorder(clock);

    // Pick one of this guest's drawn sum challenges and leave it one step from done, so the
    // next match completes it through the real recordMatch path.
    const drawn = [
      ...drawChallenges(guestId, week, 'weekly').map((def) => ({ def, periodKey: week })),
      ...drawChallenges(guestId, day, 'daily').map((def) => ({ def, periodKey: day })),
    ];
    const pick = drawn.find(({ def }) => def.mode === 'sum' && ['kills', 'wins', 'matches', 'assists', 'headshots'].includes(def.metric));
    assert.ok(pick, 'a drawn sum challenge can be advanced by a simple tally');
    store.setChallenge(guest.id, pick.periodKey, pick.def.id, pick.def.target - 1, 0);
    const over = {};
    if (pick.def.metric === 'kills') over.kills = 1;
    else if (pick.def.metric === 'headshots') over.headshots = 1;
    else if (pick.def.metric === 'assists') over.assists = 1;
    else if (pick.def.metric === 'wins') over.won = true;

    accounts.recordMatch(report(guest, 10, over));
    const p = lastProgress();
    const gain = p.xpAfter - p.xpBefore;
    const challengeLine = p.lines.find((l) => l.key === 'challenge');
    assert.ok(challengeLine, 'the challenge line is present');
    assert.equal(challengeLine.held, false, 'a guest challenge is paid as xpGain today (since 2026-11-29), never held');
    assert.ok(gain >= pick.def.xp, 'xpGain includes the challenge XP');
    let row = store.getByGuest(guestId);
    assert.equal(row.heldXp, 0, 'no new held XP is created');
    assert.equal(row.weekKey, week);
    assert.equal(row.weekXp, gain, 'the guest challenge XP counts to week_xp in the week it is earned');

    // Simulate a pre-2026-11-29 held balance on the guest row. It must not join week_xp at earn:
    // recordOne adds only score.xpGain to week_xp and only score.heldGain to heldXp (which is
    // always 0 now because no line sets held: true).
    store.updateProfile(guest.id, { heldXp: 600 });
    accounts.recordMatch(report(guest, 11));
    const gain2 = lastProgress().xpAfter - lastProgress().xpBefore;
    row = store.getByGuest(guestId);
    assert.equal(row.heldXp, 600, 'legacy held XP stays held after a match');
    assert.equal(row.weekXp, gain + gain2, 'held XP did not join week_xp when the match was earned');
    assert.equal(row.xp, gain + gain2, 'lifetime xp took only the match xpGain');

    // Bank at sign-in (mergeGuest): heldXp moves into lifetime xp, but mergeGuest never touches
    // week_key/week_xp. CONTRACT 6.7 defines week_xp as recordOne's xpGain, so this is
    // consistent with the contract, though banked held XP raises lifetime xp without counting
    // on the weekly board.
    const acct = store.createAccount({ googleSub: 'holder', email: 'h@x.example', name: 'Holder', now: 200, referralCode: 'HOLD01', referredBy: null });
    const moved = accounts.mergeGuest(guestId, acct.id);
    assert.equal(moved, row.xp + 600, 'merge banks lifetime xp plus legacy held xp');
    let acc = store.getProfile(acct.id);
    assert.equal(acc.xp, row.xp + 600, 'the 600 held XP is now lifetime xp');
    assert.equal(acc.weekKey, '', 'merge does not set a week key');
    assert.equal(acc.weekXp, 0, 'banked held XP is not counted into this week at bank');
    assert.deepEqual(accounts.leaderboard('weekly', 10).map((r) => r.callsign), [], 'the merged account is not on this week\'s board for banked held XP');

    // Its own first match this week sets week_xp to that match's xpGain only, never the banked 600.
    accounts.recordMatch(report(acct, 12, {}, clock.now));
    const gain3 = lastProgress().xpAfter - lastProgress().xpBefore;
    acc = store.getProfile(acct.id);
    assert.equal(acc.weekKey, week);
    assert.equal(acc.weekXp, gain3, 'week_xp is only the account\'s own match xpGain, not the banked held XP');
    assert.equal(acc.xp, row.xp + 600 + gain3);
    assert.deepEqual(accounts.leaderboard('weekly', 10).map((r) => [r.callsign, r.value]), [['Holder', gain3]]);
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
