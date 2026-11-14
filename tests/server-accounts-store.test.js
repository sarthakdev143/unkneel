// The accounts store (server/accounts/store.js): node:sqlite behind a small
// synchronous interface, a migrations table, and a degraded open that never throws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openStore } from '../server/accounts/store.js';
import { MIGRATIONS } from '../server/accounts/migrations.js';

function recordingLog() {
  const warns = [];
  return { warns, info() {}, warn(m) { warns.push(m); }, error(m) { warns.push(m); } };
}

const tempDir = () => mkdtempSync(join(tmpdir(), 'bl-store-'));

test('store: opens :memory:, applies every migration once and records it; a second open of the same file applies nothing', async () => {
  const mem = await openStore({ file: ':memory:', log: recordingLog() });
  assert.ok(mem);
  assert.deepEqual(mem.db.prepare('SELECT version FROM migrations ORDER BY version').all().map((r) => r.version), MIGRATIONS.map((m) => m.version));
  mem.close();

  const dir = tempDir();
  try {
    const file = join(dir, 'nested', 'test.db');
    const first = await openStore({ file, log: recordingLog() });
    assert.ok(first);
    assert.equal(first.applied, MIGRATIONS.length);
    first.createGuest('b'.repeat(32), 5);
    first.close();
    const second = await openStore({ file, log: recordingLog() });
    assert.ok(second);
    assert.equal(second.applied, 0, 'nothing is applied twice');
    assert.deepEqual(second.db.prepare('SELECT version FROM migrations ORDER BY version').all().map((r) => r.version), MIGRATIONS.map((m) => m.version));
    assert.ok(second.getByGuest('b'.repeat(32)), 'the data survived the reopen');
    second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('store: a file database runs WAL with synchronous NORMAL and a short busy timeout (I3)', async () => {
  const dir = tempDir();
  try {
    const store = await openStore({ file: join(dir, 'p.db'), log: recordingLog() });
    assert.equal(store.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(store.db.prepare('PRAGMA synchronous').get().synchronous, 1, 'NORMAL');
    assert.ok(store.db.prepare('PRAGMA busy_timeout').get().timeout <= 100, 'a locked database never stalls the loop for long');
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('store: a savepoint inside a transaction rolls back only its own writes', async () => {
  const store = await openStore({ file: ':memory:', log: recordingLog() });
  const a = store.createGuest('1'.repeat(32), 1);
  const b = store.createGuest('2'.repeat(32), 1);
  store.transaction(() => {
    store.savepoint(() => store.updateProfile(a.id, { xp: 10 }));
    assert.throws(() => store.savepoint(() => {
      store.updateProfile(b.id, { xp: 20 });
      store.transaction(() => store.updateProfile(b.id, { kills: 2 })); // nested: inline
      throw new Error('one player fails');
    }), /one player fails/);
    store.savepoint(() => store.updateProfile(a.id, { kills: 1 }));
  });
  assert.equal(store.getProfile(a.id).xp, 10);
  assert.equal(store.getProfile(a.id).kills, 1);
  assert.equal(store.getProfile(b.id).xp, 0, 'rolled back to the savepoint');
  assert.equal(store.getProfile(b.id).kills, 0);
  assert.equal(store.savepoint(() => 5), 5, 'outside a transaction it is one');
  store.close();
});

test('store: a guest round-trips with every default; updateProfile maps camelCase, JSON-encodes equipped / loadouts and refuses unknown keys', async () => {
  const store = await openStore({ file: ':memory:', log: recordingLog() });
  const g = store.createGuest('a'.repeat(32), 1000);
  assert.equal(g.kind, 'guest');
  assert.equal(g.guestId, 'a'.repeat(32));
  assert.equal(g.createdAt, 1000);
  assert.equal(g.xp, 0);
  assert.equal(g.heldXp, 0);
  assert.equal(g.matches, 0);
  assert.equal(g.humanMatches, 0);
  assert.equal(g.lastMatchDay, -1);
  assert.equal(g.lastLoginDay, -1);
  assert.equal(g.streakDays, 0);
  assert.equal(g.leanUntil, 0);
  assert.equal(g.supporter, 0);
  assert.equal(g.mergedInto, null);
  assert.equal(g.googleSub, null);
  assert.deepEqual(g.equipped, {});
  assert.deepEqual(g.loadouts, []);
  store.updateProfile(g.id, { xp: 5, equipped: { camo: 'sand' }, loadouts: [{ primary: 'kr7' }], lastMatchDay: 20000 });
  const back = store.getProfile(g.id);
  assert.equal(back.xp, 5);
  assert.equal(back.equipped.camo, 'sand');
  assert.deepEqual(back.loadouts, [{ primary: 'kr7' }]);
  assert.equal(back.lastMatchDay, 20000);
  assert.throws(() => store.updateProfile(g.id, { bogus: 1 }), /bogus/);
  assert.throws(() => store.updateProfile(g.id, { id: 9 }), /id/);
  assert.equal(store.getProfile(9999), null);
  assert.equal(store.getByGuest('nope'), null);
  store.close();
});

test('store: transaction rolls back on a throw; unique keys hold (google sub, referral code, grant source+ref, webhook event)', async () => {
  const store = await openStore({ file: ':memory:', log: recordingLog() });
  const g = store.createGuest('c'.repeat(32), 1);
  assert.throws(() => store.transaction(() => {
    store.updateProfile(g.id, { xp: 99 });
    store.transaction(() => store.updateProfile(g.id, { kills: 3 })); // nested: runs inline
    throw new Error('boom');
  }), /boom/);
  assert.equal(store.getProfile(g.id).xp, 0, 'rolled back');
  assert.equal(store.getProfile(g.id).kills, 0, 'the nested write rolled back too');
  assert.equal(store.transaction(() => 7), 7);

  const a = store.createAccount({ googleSub: '42', email: 'ann@example.com', name: 'Ann', now: 10, referralCode: 'K7M2QX', leanUntil: 20, referredBy: null });
  assert.equal(a.kind, 'account');
  assert.equal(a.googleSub, '42');
  assert.equal(a.leanUntil, 20);
  assert.equal(store.getByGoogle('42').id, a.id);
  assert.equal(store.getByReferralCode('K7M2QX').id, a.id);
  assert.deepEqual(store.accountsByEmail('ann@example.com').map((r) => r.id), [a.id]);
  assert.throws(() => store.createAccount({ googleSub: '42', email: 'x@example.com', name: 'X', now: 10, referralCode: 'AAAAAA', leanUntil: 0, referredBy: null }));
  assert.throws(() => store.createAccount({ googleSub: '43', email: 'x@example.com', name: 'X', now: 10, referralCode: 'K7M2QX', leanUntil: 0, referredBy: null }));
  assert.equal(store.addGrant(1, 'ads', 30, 'x', 0), true);
  assert.equal(store.addGrant(1, 'ads', 30, 'x', 0), false);
  assert.equal(store.addGrant(1, 'support', 30, 'x', 0), true, 'another source, same ref');
  assert.equal(store.markWebhook('bmc', 'e1', 0), true);
  assert.equal(store.markWebhook('bmc', 'e1', 0), false);
  store.close();
});

test('store: takePendingSupport returns and removes the rows of one email only', async () => {
  const store = await openStore({ file: ':memory:', log: recordingLog() });
  assert.equal(store.addPendingSupport('a@x.com', 'ev1', 30, 1), true);
  assert.equal(store.addPendingSupport('a@x.com', 'ev1', 30, 1), false, 'the same ref is held once');
  store.addPendingSupport('a@x.com', 'ev2', 30, 2);
  store.addPendingSupport('b@x.com', 'ev3', 30, 3);
  assert.deepEqual(store.takePendingSupport('a@x.com'), [{ ref: 'ev1', days: 30 }, { ref: 'ev2', days: 30 }]);
  assert.deepEqual(store.takePendingSupport('a@x.com'), []);
  assert.deepEqual(store.takePendingSupport('b@x.com'), [{ ref: 'ev3', days: 30 }]);
  store.close();
});

test('store: weapon kills accumulate per weapon; challenges upsert per (profile, period, id)', async () => {
  const store = await openStore({ file: ':memory:', log: recordingLog() });
  const g = store.createGuest('d'.repeat(32), 1);
  store.addWeaponKills(g.id, { kr7: 3, knife: 1 });
  store.addWeaponKills(g.id, { kr7: 2, p9: 0 });
  const kills = Object.fromEntries(store.weaponKills(g.id).map((r) => [r.weapon, r.kills]));
  assert.deepEqual(kills, { kr7: 5, knife: 1 });
  store.setChallenge(g.id, 'd2026-11-14', 'd_kills', 5, 0);
  store.setChallenge(g.id, 'd2026-11-14', 'd_kills', 25, 77);
  store.setChallenge(g.id, 'w2026-11-09', 'w_kills', 40, 0);
  store.setChallenge(g.id, 'd2026-11-13', 'd_knife', 1, 0);
  const rows = store.getChallenges(g.id, ['d2026-11-14', 'w2026-11-09']).sort((a, b) => a.challengeId.localeCompare(b.challengeId));
  assert.deepEqual(rows, [
    { periodKey: 'd2026-11-14', challengeId: 'd_kills', progress: 25, doneAt: 77 },
    { periodKey: 'w2026-11-09', challengeId: 'w_kills', progress: 40, doneAt: 0 },
  ]);
  store.deleteChallenges(g.id);
  assert.deepEqual(store.getChallenges(g.id, ['d2026-11-14', 'w2026-11-09', 'd2026-11-13']), []);

  // Referrals: one inviter, two friends, one of them qualified.
  const inviter = store.createAccount({ googleSub: 'i', email: 'i@x.com', name: 'Inv', now: 1, referralCode: 'AAAAAA', leanUntil: 0, referredBy: null });
  const f1 = store.createAccount({ googleSub: 'f1', email: 'f1@x.com', name: 'Fay', now: 1, referralCode: 'BBBBBB', leanUntil: 0, referredBy: inviter.id });
  const f2 = store.createAccount({ googleSub: 'f2', email: 'f2@x.com', name: 'Gus', now: 1, referralCode: 'CCCCCC', leanUntil: 0, referredBy: inviter.id });
  store.addReferral(f1.id, inviter.id);
  store.addReferral(f2.id, inviter.id);
  store.updateReferral(f1.id, { sharedMatches: 3, qualifiedAt: 50 });
  store.updateReferral(f2.id, { sharedMatches: 1, qualifiedAt: 0 });
  assert.deepEqual(store.getReferral(f1.id), { inviteeId: f1.id, inviterId: inviter.id, sharedMatches: 3, qualifiedAt: 50 });
  assert.equal(store.getReferral(inviter.id), null);
  assert.equal(store.countQualified(inviter.id), 1);
  assert.deepEqual(store.pendingReferrals(inviter.id), [{ inviteeId: f2.id, name: 'Gus', sharedMatches: 1 }]);
  store.close();
});

test('openStore: the node:sqlite ExperimentalWarning is kept out of the log; other warnings still print (ruling A2)', () => {
  const store = new URL('../server/accounts/store.js', import.meta.url).href;
  const script = `const m = await import(${JSON.stringify(store)});
const s = await m.openStore({ file: ':memory:' });
if (!s) process.exit(3);
s.createGuest('e'.repeat(32), 1);
s.close();
process.emitWarning('a different experiment', 'ExperimentalWarning');`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /SQLite/);
  assert.match(r.stderr, /ExperimentalWarning: a different experiment/);
});

test('openStore: an unopenable path returns null and warns once', async () => {
  const dir = tempDir();
  try {
    const blocker = join(dir, 'a-file');
    writeFileSync(blocker, 'x');
    const log = recordingLog();
    const store = await openStore({ file: join(blocker, 'x.db'), log });
    assert.equal(store, null);
    assert.equal(log.warns.length, 1, log.warns.join('\n'));
    assert.match(log.warns[0], /accounts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
