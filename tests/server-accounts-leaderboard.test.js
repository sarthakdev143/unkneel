// Public leaderboards (6.7 "Leaderboards"): boards over the profile columns
// already persisted (xp / matches / wins), a public GET /api/leaderboard that
// never sends an id or an email, and a 60 s in-memory cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../server/accounts/store.js';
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
