// Account deletion and data export (CONTRACT 6.7): migration 6's REFERENCES ... ON DELETE
// CASCADE with the foreign_keys pragma on, Store.deleteProfile, the service's deleteAccount /
// deleteGuest / exportData, and POST /api/auth/delete and /api/auth/export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { openStore, Store, loadSqlite } from '../server/accounts/store.js';
import { MIGRATIONS } from '../server/accounts/migrations.js';
import { testAccounts, TEST_SECRET, TEST_WALL_START } from '../server/accounts/testkit.js';
import { createAccountRoutes } from '../server/accounts/http.js';
import { signSession, signGuest } from '../server/accounts/tokens.js';
import { createFakeConn } from './support/fakeConn.js';
import { totalXpFor } from '../shared/progression.js';

const CHILD_TABLES = ['weapon_kills', 'challenges', 'grants', 'match_receipts', 'supply_unlocks'];

const fakeConn = () => createFakeConn();
const profiles = (conn) => conn.frames.filter((f) => f.t === 'profile').map((f) => f.profile);

function fakeRes() {
  return {
    status: 0, headers: {}, text: '',
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(text) { this.text = text || ''; },
  };
}

/** One POST through a route factory: the guarded() checks need an Origin, a JSON type and a body stream. */
async function post(route, path, body, { cookie, origin = 'http://127.0.0.1:3000', type = 'application/json' } = {}) {
  const text = body === undefined ? '' : JSON.stringify(body);
  const req = Readable.from([Buffer.from(text)]);
  Object.assign(req, {
    method: 'POST',
    url: path,
    headers: {
      host: '127.0.0.1:3000',
      'content-type': type,
      'content-length': String(Buffer.byteLength(text)),
      ...(origin === null ? {} : { origin }),
      ...(cookie ? { cookie } : {}),
    },
    socket: { remoteAddress: '127.0.0.1' },
  });
  const res = fakeRes();
  assert.equal(await route(req, res), true, path);
  return { status: res.status, headers: res.headers, body: res.text ? JSON.parse(res.text) : null };
}

test('migration 6: openStore turns foreign_keys on and every child table cascades from profiles; the referrals index survives', async () => {
  assert.equal(MIGRATIONS.at(-1).version, 10, 'migration 10 (the prestige counter) is the last word');
  const store = await openStore({ file: ':memory:' });
  try {
    assert.equal(store.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, 'the pragma is on for this connection');
    const fks = (table) => store.db.prepare(`PRAGMA foreign_key_list(${table})`).all();
    for (const table of CHILD_TABLES) {
      assert.deepEqual(fks(table).map((r) => [r.table, r.on_delete]), [['profiles', 'CASCADE']], table);
    }
    const referralFks = fks('referrals');
    assert.equal(referralFks.length, 2, 'invitee_id and inviter_id both point at profiles');
    for (const r of referralFks) assert.deepEqual([r.table, r.on_delete], ['profiles', 'CASCADE']);
    assert.ok(store.db.prepare('PRAGMA index_list(referrals)').all().some((r) => r.name === 'referrals_inviter'), 'the rebuilt table keeps its index');
  } finally {
    store.close();
  }
});

test('migration 6: every child table refuses a row for a profile that does not exist', async () => {
  const store = await openStore({ file: ':memory:' });
  try {
    const insert = (sql) => () => store.db.prepare(sql).run();
    assert.throws(insert("INSERT INTO weapon_kills (profile_id, weapon, kills) VALUES (999, 'kr7', 1)"), /FOREIGN KEY/i);
    assert.throws(insert("INSERT INTO challenges (profile_id, period_key, challenge_id, progress) VALUES (999, 'd2026-11-14', 'd_kills', 1)"), /FOREIGN KEY/i);
    assert.throws(insert("INSERT INTO grants (profile_id, source, days, ref, created_at) VALUES (999, 'bmc', 0, 'g', 0)"), /FOREIGN KEY/i);
    assert.throws(insert("INSERT INTO match_receipts (profile_id, record_key) VALUES (999, 'r')"), /FOREIGN KEY/i);
    assert.throws(insert("INSERT INTO supply_unlocks (profile_id, unlock_id) VALUES (999, 'u')"), /FOREIGN KEY/i);
    assert.throws(insert('INSERT INTO referrals (invitee_id, inviter_id) VALUES (999, 998)'), /FOREIGN KEY/i);
  } finally {
    store.close();
  }
});

test('migration 6: deleting a profile takes its rows from all six child tables and leaves the other profile whole', async () => {
  const store = await openStore({ file: ':memory:' });
  try {
    const a = store.createGuest('a'.repeat(32), 1);
    const b = store.createAccount({ googleSub: 'b', email: 'b@x.example', name: 'Bee', now: 1, referralCode: 'BBB001', referredBy: null });
    for (const id of [a.id, b.id]) {
      store.addWeaponKills(id, { kr7: 1 });
      store.setChallenge(id, 'd2026-11-14', 'd_kills', 1, 0);
      store.addReceipt(id, 'r1');
      store.grantSupplyUnlock(id, 'u1');
      store.db.prepare("INSERT INTO grants (profile_id, source, days, ref, created_at) VALUES (?, 'bmc', 0, ?, 0)").run(id, `g${id}`);
    }
    store.addReferral(a.id, b.id);
    store.db.prepare('DELETE FROM profiles WHERE id = ?').run(b.id);
    for (const table of CHILD_TABLES) {
      assert.equal(store.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE profile_id = ?`).get(b.id).n, 0, table);
      assert.equal(store.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE profile_id = ?`).get(a.id).n, 1, table);
    }
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM referrals').get().n, 0, 'the row whose inviter went is gone');
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE invitee_id = ?').get(a.id).n, 0);
  } finally {
    store.close();
  }
});

test('migration 6 on a populated version-5 database: one migration, orphans gone, valid rows untouched, nothing applied twice', async () => {
  const sqlite = await loadSqlite();
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec('CREATE TABLE migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  for (const m of MIGRATIONS.filter((x) => x.version <= 5)) {
    db.exec(m.sql);
    db.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, 0)').run(m.version);
  }
  db.prepare("INSERT INTO profiles (kind, guest_id, created_at) VALUES ('guest', 'a', 0)").run();
  db.prepare("INSERT INTO profiles (kind, guest_id, created_at) VALUES ('guest', 'b', 0)").run();
  db.prepare("INSERT INTO weapon_kills (profile_id, weapon, kills) VALUES (1, 'kr7', 3)").run();
  db.prepare("INSERT INTO weapon_kills (profile_id, weapon, kills) VALUES (999, 'kr7', 9)").run();
  db.prepare("INSERT INTO challenges (profile_id, period_key, challenge_id, progress, done_at) VALUES (1, 'd2026-11-14', 'd_kills', 5, 0)").run();
  db.prepare("INSERT INTO challenges (profile_id, period_key, challenge_id, progress, done_at) VALUES (999, 'd2026-11-14', 'd_kills', 5, 0)").run();
  db.prepare("INSERT INTO match_receipts (profile_id, record_key) VALUES (1, 'r1')").run();
  db.prepare("INSERT INTO supply_unlocks (profile_id, unlock_id) VALUES (2, 'u1')").run();
  db.prepare("INSERT INTO referrals (invitee_id, inviter_id) VALUES (2, 1)").run();
  db.prepare("INSERT INTO referrals (invitee_id, inviter_id) VALUES (999, 1)").run();
  db.prepare("INSERT INTO grants (profile_id, source, days, ref, created_at) VALUES (1, 'bmc', 0, 'g1', 0)").run();
  db.prepare("INSERT INTO grants (profile_id, source, days, ref, created_at) VALUES (999, 'bmc', 0, 'g9', 0)").run();
  const store = new Store(db);
  try {
    store.migrate();
    assert.equal(store.applied, 5, 'migrations 6, 7, 8, 9 and 10 were pending');
    assert.deepEqual(db.prepare('SELECT version FROM migrations ORDER BY version').all().map((r) => r.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(store.weaponKills(1), [{ weapon: 'kr7', kills: 3 }], 'the valid row came across byte for byte');
    assert.equal(store.addReceipt(1, 'r1'), false, 'the valid receipt is still claimed');
    assert.deepEqual(store.supplyUnlocks(2), ['u1']);
    assert.deepEqual({ ...db.prepare('SELECT invitee_id, inviter_id, shared_matches, qualified_at FROM referrals').get() }, { invitee_id: 2, inviter_id: 1, shared_matches: 0, qualified_at: 0 });
    for (const table of ['weapon_kills', 'challenges', 'match_receipts', 'grants']) {
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE profile_id = 999`).get().n, 0, `${table}: the orphan is gone`);
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM referrals').get().n, 1, 'the orphaned referral row is gone, the valid one stays');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE invitee_id = 999').get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM challenges WHERE profile_id = 1 AND challenge_id = 'd_kills'").get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM grants').get().n, 1, 'only the valid grant remains');
    const appliedOnce = store.applied;
    store.migrate();
    assert.equal(store.applied, appliedOnce, 'nothing is applied twice');
  } finally {
    store.close();
  }
});

test('deleteAccount: removes the account, its merged guest and every child row; keeps the webhook ledger; clears the invitee\'s referred_by; live sockets drop to a guest', async () => {
  const { accounts, store } = await testAccounts();
  try {
    const account = store.createAccount({ googleSub: 'ann', email: 'ann@example.com', name: 'Ann', now: 100, referralCode: 'ANN001', referredBy: null });
    store.updateProfile(account.id, { xp: 5000, matches: 3, weekKey: 'w2026-11-09', weekXp: 300 });
    store.addWeaponKills(account.id, { kr7: 4 });
    store.setChallenge(account.id, 'd2026-11-14', 'd_kills', 4, 0);
    store.addReceipt(account.id, 'rec-1');
    store.grantSupplyUnlock(account.id, 'camo_sand');
    store.db.prepare("INSERT INTO grants (profile_id, source, days, ref, created_at) VALUES (?, 'bmc', 0, 'grant-1', 0)").run(account.id);
    const guest = store.createGuest('ab'.repeat(16), 50);
    store.updateProfile(guest.id, { xp: 100, matches: 1 });
    store.addWeaponKills(guest.id, { knife: 2 });
    accounts.mergeGuest(guest.guestId, account.id);
    const invitee = store.createAccount({ googleSub: 'bea', email: 'bea@example.com', name: 'Bea', now: 200, referralCode: 'BEA001', referredBy: account.id });
    store.addReferral(invitee.id, account.id);
    store.addPendingSupport('ann@example.com', 'ev-1', 1);
    store.markWebhook('bmc', 'bmc:donation:1', 0);

    const conn = fakeConn();
    conn.identity = { kind: 'account', profileId: account.id, guestId: '99'.repeat(16) };
    accounts.attach(conn);
    const token = signSession(TEST_SECRET, account.id, account.sessionEpoch, Math.floor(TEST_WALL_START / 1000));
    assert.equal(accounts.sessionFromCookie(`bl_session=${token}`), account.id);

    const out = accounts.deleteAccount(account.id);
    assert.deepEqual(out, {
      profile: true, mergedGuests: 1, weaponKills: 3, challenges: 1, receipts: 1, supplyUnlocks: 1, grants: 1, referrals: 1, pendingSupport: 1,
    });
    assert.equal(store.getProfile(account.id), null);
    assert.equal(store.getProfile(guest.id), null, 'the merged guest row goes with the account');
    assert.equal(store.getProfile(invitee.id).referredBy, null, 'the back-pointer is cleared, not left dangling');
    assert.deepEqual(store.accountsByEmail('ann@example.com'), []);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM pending_support').get().n, 0, 'the held donation cannot re-claim the badge');
    assert.equal(store.markWebhook('bmc', 'bmc:donation:1', 0), false, 'the replay ledger is kept');
    for (const table of ['weapon_kills', 'challenges', 'grants', 'match_receipts', 'supply_unlocks']) {
      assert.equal(store.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE profile_id IN (?, ?)`).get(account.id, guest.id).n, 0, table);
    }
    assert.equal(accounts.sessionFromCookie(`bl_session=${token}`), 0, 'the old session names nothing');
    assert.deepEqual(conn.identity, { kind: 'guest', profileId: 0, guestId: '99'.repeat(16) });
    assert.equal(profiles(conn).at(-1).kind, 'guest');
    assert.equal(accounts.deleteAccount(account.id), null, 'a second delete finds nothing');
  } finally {
    store.close();
  }
});

test('deleteGuest: removes an unmerged guest\'s rows and drops its sockets to a row-less guest; a merged guest is refused untouched', async () => {
  const { accounts, store } = await testAccounts();
  try {
    const guest = store.createGuest('i'.repeat(32), 1);
    store.addWeaponKills(guest.id, { kr7: 1 });
    store.setChallenge(guest.id, 'd2026-11-14', 'd_kills', 1, 0);
    const conn = fakeConn();
    conn.identity = { kind: 'guest', profileId: guest.id, guestId: guest.guestId };
    accounts.attach(conn);
    const out = accounts.deleteGuest(guest.guestId);
    assert.deepEqual(out, {
      profile: true, mergedGuests: 0, weaponKills: 1, challenges: 1, receipts: 0, supplyUnlocks: 0, grants: 0, referrals: 0, pendingSupport: 0,
    });
    assert.equal(store.getProfile(guest.id), null);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM weapon_kills WHERE profile_id = ?').get(guest.id).n, 0);
    assert.equal(conn.identity.profileId, 0, 'the socket plays on as a row-less guest');
    assert.equal(profiles(conn).at(-1).degraded, false, 'a row-less guest is not a broken store');

    const account = store.createAccount({ googleSub: 'ace', email: 'ace@example.com', name: 'Ace', now: 1, referralCode: 'ACE001', referredBy: null });
    const merged = store.createGuest('j'.repeat(32), 1);
    accounts.mergeGuest(merged.guestId, account.id);
    assert.equal(accounts.deleteGuest(merged.guestId), null, 'a merged guest is deleted through its account');
    assert.ok(store.getProfile(merged.id), 'nothing was deleted');
    assert.equal(accounts.deleteGuest('nope'), null);
  } finally {
    store.close();
  }
});

test('guest tokens are revoked on deletion: deleteGuest and deleteAccount (merged guest) make the old token bind a fresh guest and merge nothing', async () => {
  const { accounts, store, clock } = await testAccounts();
  try {
    const nowSec = Math.floor(clock.now / 1000);
    const g1 = store.createGuest('c1'.repeat(16), clock.now);
    store.updateProfile(g1.id, { xp: 400 });
    const t1 = signGuest(TEST_SECRET, g1.guestId, nowSec);
    assert.equal(accounts.bindHello(fakeConn(), t1).guestToken, undefined, 'valid before deletion');
    accounts.deleteGuest(g1.guestId);
    const a = fakeConn();
    const r1 = accounts.bindHello(a, t1);
    assert.ok(r1.guestToken, 'deleted guest token -> a new token');
    assert.notEqual(a.identity.guestId, g1.guestId);
    assert.equal(store.getByGuest(g1.guestId), null, 'no row revived');
    assert.equal(store.isGuestRevoked(g1.guestId), true);
    assert.equal(accounts.signInDev('AfterDelete', t1).merged, 0, 'a revoked token merges nothing');

    const acct = store.createAccount({ googleSub: 'del', email: 'del@example.com', name: 'Del', now: clock.now, referralCode: 'DEL001', referredBy: null });
    const g2 = store.createGuest('c2'.repeat(16), clock.now);
    accounts.mergeGuest(g2.guestId, acct.id);
    const t2 = signGuest(TEST_SECRET, g2.guestId, nowSec);
    accounts.deleteAccount(acct.id);
    const b = fakeConn();
    const r2 = accounts.bindHello(b, t2);
    assert.ok(r2.guestToken);
    assert.notEqual(b.identity.guestId, g2.guestId);
    assert.equal(b.identity.profileId, 0);
  } finally {
    store.close();
  }
});

test('profile id reuse: deleting the max-id account and signing up again never revives its old session', async () => {
  const { accounts, store, signer, clock } = await testAccounts();
  try {
    const cred = (sub) => signer.sign({
      aud: 'cid', iss: 'https://accounts.google.com', sub, email: `${sub}@example.com`, email_verified: true,
      exp: Math.floor(clock.now / 1000) + 3600, given_name: sub,
    });
    const first = await accounts.signInGoogle(cred('old'), undefined);
    const oldEpoch = store.getProfile(first.profileId).sessionEpoch;
    const oldCookie = `bl_session=${first.sessionToken}`;
    assert.equal(accounts.sessionFromCookie(oldCookie), first.profileId);
    accounts.deleteAccount(first.profileId);

    const second = await accounts.signInGoogle(cred('new'), undefined);
    assert.equal(second.profileId, first.profileId, 'SQLite reused the deleted max id');
    assert.equal(store.getProfile(second.profileId).sessionEpoch, oldEpoch + 1, 'the new owner starts past the retired epoch');
    assert.equal(accounts.sessionFromCookie(oldCookie), 0, 'the deleted account\'s cookie never names the new account');

    // A socket upgraded with the old cookie before the deletion is gone (its epoch is the old one).
    const stale = fakeConn();
    stale.sessionProfileId = first.profileId;
    stale.sessionEpoch = oldEpoch;
    accounts.bindHello(stale, signGuest(TEST_SECRET, 'ab'.repeat(16)));
    assert.equal(stale.identity.profileId, 0, 'bindHello does not bind the account that reused the id');
    assert.equal(stale.identity.kind, 'guest');

    assert.equal(accounts.sessionFromCookie(`bl_session=${second.sessionToken}`), second.profileId, 'the new account\'s own cookie works');
  } finally {
    store.close();
  }
});

test('deleteAccount clears sessionProfileId on its live sockets; a later hello never binds the account that reuses the id', async () => {
  const { accounts, store, signer, clock } = await testAccounts();
  try {
    const cred = (sub) => signer.sign({
      aud: 'cid', iss: 'https://accounts.google.com', sub, email: `${sub}@example.com`, email_verified: true,
      exp: Math.floor(clock.now / 1000) + 3600, given_name: sub,
    });
    const first = await accounts.signInGoogle(cred('sockold'), undefined);
    const conn = fakeConn();
    const guestToken = signGuest(TEST_SECRET, 'cd'.repeat(16));
    conn.sessionProfileId = first.profileId;
    conn.sessionEpoch = store.getProfile(first.profileId).sessionEpoch;
    accounts.bindHello(conn, guestToken);
    assert.equal(conn.identity.kind, 'account');
    assert.equal(conn.identity.profileId, first.profileId);

    accounts.deleteAccount(first.profileId);
    assert.equal(conn.sessionProfileId, 0, 'the deleted account id is cleared from the socket');
    assert.deepEqual(conn.identity, { kind: 'guest', profileId: 0, guestId: 'cd'.repeat(16) });

    const second = await accounts.signInGoogle(cred('socknew'), undefined);
    assert.equal(second.profileId, first.profileId, 'the id was reused');
    accounts.bindHello(conn, guestToken);
    assert.equal(conn.identity.profileId, 0, 'a hello on the old socket does not bind the new account');
    assert.equal(conn.identity.kind, 'guest');
  } finally {
    store.close();
  }
});

test('http delete: a signed-in account needs confirm, clears the cookie and is gone; a guest deletes with its token in the body; no auth is 401', async () => {
  const { accounts, store } = await testAccounts();
  try {
    const account = store.createAccount({ googleSub: 'ann', email: 'ann@example.com', name: 'Ann', now: 100, referralCode: 'ANN001', referredBy: null });
    const route = createAccountRoutes(accounts);
    const token = signSession(TEST_SECRET, account.id, account.sessionEpoch, Math.floor(TEST_WALL_START / 1000));
    const cookie = `bl_session=${token}`;

    assert.deepEqual((await post(route, '/api/auth/delete', { confirm: true })).body, { error: 'session' }, 'no cookie, no guest token');
    const noConfirm = await post(route, '/api/auth/delete', {}, { cookie });
    assert.equal(noConfirm.status, 400);
    assert.deepEqual(noConfirm.body, { error: 'fields' });
    assert.ok(store.getProfile(account.id), 'nothing was deleted without confirm');

    const done = await post(route, '/api/auth/delete', { confirm: true }, { cookie });
    assert.equal(done.status, 200);
    assert.equal(done.body.ok, true);
    assert.equal(done.body.deleted.profile, true);
    assert.match(done.headers['Set-Cookie'], /bl_session=;.*Max-Age=0/, 'the cookie is cleared');
    assert.equal(store.getProfile(account.id), null);
    assert.deepEqual((await post(route, '/api/auth/delete', { confirm: true }, { cookie })).body, { error: 'session' }, 'the old cookie names nothing');

    const guest = store.createGuest('cd'.repeat(16), 1);
    const guestToken = signGuest(TEST_SECRET, guest.guestId);
    const guestDone = await post(route, '/api/auth/delete', { confirm: true, guest: guestToken });
    assert.equal(guestDone.status, 200);
    assert.equal(store.getProfile(guest.id), null);
    assert.deepEqual((await post(route, '/api/auth/delete', { confirm: true, guest: guestToken })).body, { error: 'not found' });
    assert.deepEqual((await post(route, '/api/auth/delete', { confirm: true, guest: 'g.nope' })).body, { error: 'session' }, 'a forged token names nothing');
    assert.deepEqual((await post(route, '/api/auth/delete', { confirm: true }, { origin: 'http://evil.example' })).body, { error: 'origin' });
    assert.deepEqual((await post(route, '/api/auth/delete', { confirm: true }, { type: 'text/plain' })).body, { error: 'json' });
  } finally {
    store.close();
  }

  const gone = await testAccounts({ store: null });
  const route = createAccountRoutes(gone.accounts);
  const res = await post(route, '/api/auth/delete', { confirm: true });
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { error: 'unavailable' });
});

test('http security headers (CRITIQUE 15 N3): JSON answers, the 204 logout and the /r/ redirect carry the central security headers like static answers do', async () => {
  const { accounts, store } = await testAccounts();
  try {
    const route = createAccountRoutes(accounts);
    const security = {
      'Content-Security-Policy': "default-src 'none'",
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
    };
    const denied = await post(route, '/api/auth/delete', { confirm: true });
    assert.equal(denied.status, 401);
    for (const [name, value] of Object.entries(security)) assert.equal(denied.headers[name], value, `JSON answer: ${name}`);
    assert.equal(denied.headers['X-Content-Type-Options'], 'nosniff');

    const out = await post(route, '/api/auth/logout', {});
    assert.equal(out.status, 204);
    for (const [name, value] of Object.entries(security)) assert.equal(out.headers[name], value, `logout 204: ${name}`);

    const req = Readable.from([]);
    Object.assign(req, { method: 'GET', url: '/r/ANN001', headers: { host: '127.0.0.1:3000' }, socket: { remoteAddress: '127.0.0.1' } });
    const res = fakeRes();
    assert.equal(await route(req, res), true);
    assert.equal(res.status, 302);
    for (const [name, value] of Object.entries(security)) assert.equal(res.headers[name], value, `/r/ redirect: ${name}`);
  } finally {
    store.close();
  }
});

test('http export: an account and a guest get their data with the hidden rating fields left out; no auth is 401, no store 503, a row-less guest 404', async () => {
  const { accounts, store, clock } = await testAccounts();
  try {
    const account = store.createAccount({ googleSub: 'ann', email: 'ann@example.com', name: 'Ann', now: 100, referralCode: 'ANN001', referredBy: null });
    store.updateProfile(account.id, { xp: 5000, matches: 3, weekKey: 'w2026-11-09', weekXp: 300 });
    store.addWeaponKills(account.id, { kr7: 4 });
    store.grantSupplyUnlock(account.id, 'camo_sand');
    const route = createAccountRoutes(accounts);
    const token = signSession(TEST_SECRET, account.id, account.sessionEpoch, Math.floor(TEST_WALL_START / 1000));
    const cookie = `bl_session=${token}`;

    const res = await post(route, '/api/auth/export', {}, { cookie });
    assert.equal(res.status, 200);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    const body = res.body;
    assert.equal(body.format, 'unkneel.export');
    assert.equal(body.version, 1);
    assert.equal(body.exportedAt, new Date(clock.now).toISOString());
    assert.deepEqual(body.account, { kind: 'account', name: 'Ann', email: 'ann@example.com', createdAt: 100, supporter: false, referralCode: 'ANN001' });
    assert.deepEqual(body.profile, accounts.profileView({ kind: 'account', profileId: account.id, guestId: '' }));
    assert.deepEqual(body.weaponKills, [{ weapon: 'kr7', kills: 4 }]);
    assert.deepEqual(body.supplyUnlocks, ['camo_sand']);
    assert.deepEqual(body.week, { key: 'w2026-11-09', xp: 300 });
    const text = JSON.stringify(body);
    for (const hidden of ['rating', 'ratingRd', 'ratedMatches', 'ratedDay', 'googleSub', 'sessionEpoch']) {
      assert.equal(text.includes(hidden), false, `${hidden} never leaves the server`);
    }

    const guest = store.createGuest('ef'.repeat(16), 1);
    const guestRes = await post(route, '/api/auth/export', { guest: signGuest(TEST_SECRET, guest.guestId) });
    assert.equal(guestRes.status, 200);
    assert.equal(guestRes.body.account.kind, 'guest');
    assert.equal('email' in guestRes.body.account, false, 'a guest has no email');

    assert.deepEqual((await post(route, '/api/auth/export', {})).body, { error: 'session' });
    assert.deepEqual((await post(route, '/api/auth/export', { guest: signGuest(TEST_SECRET, '12'.repeat(16)) })).body, { error: 'not found' }, 'a valid token with no row has nothing to export');
  } finally {
    store.close();
  }

  const gone = await testAccounts({ store: null });
  const route = createAccountRoutes(gone.accounts);
  const res = await post(route, '/api/auth/export', {});
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { error: 'unavailable' });
});

test('http prestige: level 100 answers the changed profile with its XP kept; below 100 is 409; no auth is 401 (6.7)', async () => {
  const { accounts, store } = await testAccounts();
  try {
    const account = store.createAccount({ googleSub: 'max', email: 'max@example.com', name: 'Max', now: 100, referralCode: null, referredBy: null });
    store.updateProfile(account.id, { xp: totalXpFor(100) + 7 });
    const route = createAccountRoutes(accounts);
    const cookie = `bl_session=${signSession(TEST_SECRET, account.id, account.sessionEpoch, Math.floor(TEST_WALL_START / 1000))}`;

    const res = await post(route, '/api/auth/prestige', {}, { cookie });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.profile.prestige, 1, 'the answer carries the new count');
    assert.equal(res.body.profile.level, 100);
    assert.equal(store.getProfile(account.id).xp, totalXpFor(100) + 7, 'the overflow is kept, not spent');

    const young = store.createAccount({ googleSub: 'ned', email: 'ned@example.com', name: 'Ned', now: 100, referralCode: null, referredBy: null });
    const youngCookie = `bl_session=${signSession(TEST_SECRET, young.id, young.sessionEpoch, Math.floor(TEST_WALL_START / 1000))}`;
    const no = await post(route, '/api/auth/prestige', {}, { cookie: youngCookie });
    assert.equal(no.status, 409);
    assert.deepEqual(no.body, { error: 'prestige', message: 'Prestige unlocks at level 100.' });
    assert.equal(store.getProfile(young.id).prestige, 0, 'a refusal writes nothing');

    assert.deepEqual((await post(route, '/api/auth/prestige', {})).body, { error: 'session' });
  } finally {
    store.close();
  }
});

test('http prestige for a guest: the 200 body is the row that changed (not the row-less virtual profile); a guest row below 100 is 409', async () => {
  // The guest identity the route derives has profileId 0 (the token names a guest id): profileView on
  // that identity answers the fresh virtual guest, so the answer must come from the row the prestige
  // wrote — panelProfile.setProfile(body.profile) repaints the whole app from it (a level-1 flash
  // until the socket push replaces it, and any HTTP-only reader stayed wrong).
  const { accounts, store } = await testAccounts();
  try {
    const guest = store.createGuest('ef'.repeat(16), 1);
    store.updateProfile(guest.id, { xp: totalXpFor(100) + 11, prestige: 0 });
    const route = createAccountRoutes(accounts);
    const token = signGuest(TEST_SECRET, guest.guestId);

    const res = await post(route, '/api/auth/prestige', { guest: token });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.profile.level, 100, 'the answer is the level-100 row, not the virtual level-1 guest');
    assert.equal(res.body.profile.prestige, 1, 'the answer carries the incremented count');
    assert.equal(res.body.profile.xp, totalXpFor(100) + 11, 'the overflow is kept');
    assert.equal(store.getProfile(guest.id).prestige, 1, 'the row is written');

    const young = store.createGuest('12'.repeat(16), 1);
    const no = await post(route, '/api/auth/prestige', { guest: signGuest(TEST_SECRET, young.guestId) });
    assert.equal(no.status, 409);
    assert.equal(store.getProfile(young.id).prestige, 0, 'a refusal writes nothing');
  } finally {
    store.close();
  }
});
