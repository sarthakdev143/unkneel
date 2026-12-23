// The accounts service (server/accounts/index.js): identities on sockets,
// Google and dev sign-in, the one-time guest merge, the profile view, and the
// degraded mode when the store is missing or failing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createAccounts, GUEST_PRUNE_DAYS, GUEST_MERGE_CAP } from '../server/accounts/index.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { verifyGuest, signGuest, verifySession, SESSION_COOKIE, GUEST_MAX_AGE_S } from '../server/accounts/tokens.js';
import { AuthError } from '../server/accounts/google.js';
import { totalXpFor } from '../shared/progression.js';
import { skillTier, BOT_RATING, RATING } from '../server/accounts/rating.js';
import { utcDay, periods, drawFor } from '../server/accounts/rules.js';

const DAY = 86400000;
let nextConn = 1;
function fakeConn() {
  return { id: nextConn++, identity: null, sessionProfileId: 0, frames: [], sendMsg(t, f) { this.frames.push({ t, ...f }); } };
}
const profiles = (conn) => conn.frames.filter((f) => f.t === 'profile').map((f) => f.profile);
const secretOf = (accounts) => accounts.secret;

function credential(t, claims = {}) {
  return t.signer.sign({
    aud: 'cid', iss: 'https://accounts.google.com', sub: '42', email: 'Ann@Example.com', email_verified: true,
    exp: Math.floor(t.clock.now / 1000) + 3600, given_name: 'Ann', ...claims,
  });
}

function recordingLog() {
  const lines = [];
  return { lines, info() {}, warn(m) { lines.push(m); }, error(m) { lines.push(m); } };
}

test('bindHello: a guest gets a signed token but no row until it has progress; the same token binds the same guest; a tampered token is a new guest (I1)', async () => {
  const t = await testAccounts();
  const a = fakeConn();
  const reply = t.accounts.bindHello(a);
  assert.ok(reply.guestToken);
  const guestId = verifyGuest(secretOf(t.accounts), reply.guestToken);
  assert.ok(guestId);
  assert.deepEqual(a.identity, { kind: 'guest', profileId: 0, guestId }, 'no row yet');
  assert.equal(t.store.getByGuest(guestId), null, 'a hello writes nothing');
  const view = t.accounts.profileView(a.identity);
  assert.equal(view.degraded, false, 'a fresh guest is not a broken store');
  assert.deepEqual([view.kind, view.level, view.xp], ['guest', 1, 0]);
  assert.equal('access' in view, false, 'no access block: every bit of the game is free');
  assert.equal(view.challenges.length, 5, 'its challenges are drawn from its guest id');
  assert.deepEqual(t.accounts.profileView(a.identity).challenges, view.challenges, 'and stay the same');

  const b = fakeConn();
  assert.deepEqual(t.accounts.bindHello(b, reply.guestToken), {}, 'no new token for a known guest');
  assert.equal(b.identity.guestId, guestId);

  // The first progress creates the row (streak day 1), in one transaction, and every socket of the guest adopts it.
  const exec = t.store.db.exec.bind(t.store.db);
  let begins = 0;
  t.store.db.exec = (sql) => {
    if (/^BEGIN/.test(sql)) begins++;
    return exec(sql);
  };
  const id = t.accounts.ensureProfile(a);
  t.store.db.exec = exec;
  assert.equal(begins, 1, 'created in one transaction');
  assert.ok(id > 0);
  assert.equal(t.store.getByGuest(guestId).id, id);
  assert.equal(t.store.getProfile(id).streakDays, 1);
  assert.equal(a.identity.profileId, id);
  assert.equal(b.identity.profileId, id, 'the other tab adopted the row');
  assert.equal(t.accounts.ensureProfile(b), id, 'once');
  assert.deepEqual(t.accounts.connectionsOf(id).map((x) => x.id).sort(), [a.id, b.id].sort());
  const again = fakeConn();
  t.accounts.bindHello(again, reply.guestToken);
  assert.equal(again.identity.profileId, id, 'a returning guest binds its row');

  const c = fakeConn();
  const tampered = reply.guestToken.slice(0, -2) + (reply.guestToken.endsWith('AA') ? 'BB' : 'AA');
  const r2 = t.accounts.bindHello(c, tampered);
  assert.ok(r2.guestToken);
  assert.notEqual(c.identity.guestId, guestId);

  // A valid token whose row was wiped (a fresh database) keeps its id, row-less until it plays.
  const fresh = await testAccounts();
  const d = fakeConn();
  const token = signGuest(secretOf(fresh.accounts), 'f'.repeat(32));
  assert.deepEqual(fresh.accounts.bindHello(d, token), {});
  assert.deepEqual(d.identity, { kind: 'guest', profileId: 0, guestId: 'f'.repeat(32) });

  t.accounts.detach(a);
  assert.deepEqual(t.accounts.connectionsOf(id).map((x) => x.id).sort(), [b.id, again.id].sort());
});

test('bindHello: an expired guest token is a fresh guest (new token, no old row); a legacy token upgrades in place', async () => {
  const t = await testAccounts();
  const nowSec = Math.floor(t.clock.now / 1000);
  const oldId = 'e'.repeat(32);
  const old = t.store.createGuest(oldId, t.clock.now);
  t.store.updateProfile(old.id, { xp: 500 });
  const expired = signGuest(secretOf(t.accounts), oldId, nowSec - GUEST_MAX_AGE_S - 1);
  const c = fakeConn();
  const reply = t.accounts.bindHello(c, expired);
  assert.ok(reply.guestToken, 'expired token -> a fresh guest token');
  assert.notEqual(c.identity.guestId, oldId);
  assert.equal(c.identity.profileId, 0);
  assert.equal(c.identity.kind, 'guest');
  assert.equal(c.identity.guestId, verifyGuest(secretOf(t.accounts), reply.guestToken, nowSec));
  assert.equal(t.accounts.profileView(c.identity).xp, 0, 'old progress is not handed back');

  const keepId = 'f'.repeat(32);
  const keep = t.store.createGuest(keepId, t.clock.now);
  t.store.updateProfile(keep.id, { xp: 250 });
  const legacy = `g.${keepId}.${createHmac('sha256', secretOf(t.accounts)).update(`g.${keepId}`).digest('base64url')}`;
  const d = fakeConn();
  const up = t.accounts.bindHello(d, legacy);
  assert.equal(d.identity.guestId, keepId, 'a legacy undated token keeps its guest');
  assert.equal(d.identity.profileId, keep.id);
  assert.match(up.guestToken, new RegExp(`^g\\.${keepId}\\.${nowSec}\\.`));
  assert.deepEqual(t.accounts.bindHello(fakeConn(), up.guestToken), {}, 'the replacement is not re-minted');

  t.clock.now += (GUEST_MAX_AGE_S + 1) * 1000;
  const e = fakeConn();
  const after = t.accounts.bindHello(e, up.guestToken);
  assert.ok(after.guestToken);
  assert.notEqual(e.identity.guestId, keepId, 'the dated token expires too');
});

test('bindHello: a session profile id from the upgrade binds the account and keeps the hello guest id for later rebinds', async () => {
  const t = await testAccounts();
  const { profileId } = t.accounts.signInDev('Rook');
  const conn = fakeConn();
  conn.sessionProfileId = profileId;
  const guestToken = signGuest(secretOf(t.accounts), 'a'.repeat(32));
  assert.deepEqual(t.accounts.bindHello(conn, guestToken), {});
  assert.deepEqual(conn.identity, { kind: 'account', profileId, guestId: 'a'.repeat(32) });
  assert.equal(t.store.getByGuest('a'.repeat(32)), null, 'no guest row is made for an account socket');
  assert.equal(t.accounts.profileView(conn.identity).kind, 'account');
});

test('bindHello: streak: day 1 → 1, next day → 2, same day twice → 2, a gap → 1', async () => {
  const t = await testAccounts();
  const first = fakeConn();
  const { guestToken } = t.accounts.bindHello(first);
  const id = t.accounts.ensureProfile(first);
  assert.equal(t.store.getProfile(id).streakDays, 1);
  assert.equal(t.store.getProfile(id).lastLoginDay, utcDay(t.clock.now));
  t.clock.now += DAY;
  t.accounts.bindHello(fakeConn(), guestToken);
  assert.equal(t.store.getProfile(id).streakDays, 2);
  t.accounts.bindHello(fakeConn(), guestToken);
  assert.equal(t.store.getProfile(id).streakDays, 2);
  t.clock.now += 3 * DAY;
  t.accounts.bindHello(fakeConn(), guestToken);
  assert.equal(t.store.getProfile(id).streakDays, 1);
  assert.equal(t.accounts.profileView(first.identity).streak.days, 1);
});

test('prune: never-played guest rows older than GUEST_PRUNE_DAYS and challenge rows older than two weeks go; played, merged and recent rows stay (I1)', async () => {
  const t = await testAccounts();
  const now = t.clock.now;
  const old = now - (GUEST_PRUNE_DAYS + 1) * DAY;
  const idle = t.store.createGuest('1'.repeat(32), old);
  const played = t.store.createGuest('2'.repeat(32), old);
  t.store.updateProfile(played.id, { xp: 100 });
  const recent = t.store.createGuest('3'.repeat(32), now - DAY);
  const merged = t.store.createGuest('4'.repeat(32), old);
  t.store.updateProfile(merged.id, { mergedInto: 99 });
  t.store.setChallenge(played.id, 'd2026-10-01', 'd_kills', 3, 0);
  t.store.setChallenge(played.id, 'w2026-11-09', 'w_kills', 4, 0);
  t.store.setChallenge(played.id, 'd2026-11-14', 'd_knife', 1, 0);
  const out = t.accounts.maintain();
  assert.deepEqual(out, { guests: 1, challenges: 1 });
  assert.equal(t.store.getProfile(idle.id), null);
  for (const r of [played, recent, merged]) assert.ok(t.store.getProfile(r.id), r.guestId);
  assert.deepEqual(t.store.getChallenges(played.id, ['d2026-10-01', 'w2026-11-09', 'd2026-11-14']).map((x) => x.periodKey).sort(), ['d2026-11-14', 'w2026-11-09']);
  assert.deepEqual(t.accounts.maintain(), { guests: 0, challenges: 0 }, 'nothing twice');
});

test('prune boundary: GUEST_PRUNE_DAYS is 30; a 29-day never-played guest survives and a 31-day one goes; a guest that played is never pruned however old (I1)', async () => {
  assert.equal(GUEST_PRUNE_DAYS, 30, 'a guest gets a month, not a week');
  const t = await testAccounts();
  const now = t.clock.now;
  const young = t.store.createGuest('5'.repeat(32), now - 29 * DAY);
  const aged = t.store.createGuest('6'.repeat(32), now - 31 * DAY);
  const longAgo = now - 400 * DAY;
  // Any progress at all (a match, XP or held XP) keeps the row, however old it is.
  const played = t.store.createGuest('7'.repeat(32), longAgo);
  t.store.updateProfile(played.id, { matches: 1 });
  const earned = t.store.createGuest('8'.repeat(32), longAgo);
  t.store.updateProfile(earned.id, { xp: 1 });
  const held = t.store.createGuest('9'.repeat(32), longAgo);
  t.store.updateProfile(held.id, { heldXp: 1 });
  const out = t.accounts.maintain();
  assert.equal(out.guests, 1);
  assert.equal(t.store.getProfile(aged.id), null, 'the 31-day never-played guest is gone');
  for (const r of [young, played, earned, held]) assert.ok(t.store.getProfile(r.id), r.guestId);
  assert.deepEqual(t.accounts.maintain(), { guests: 0, challenges: 0 }, 'nothing twice');
});

test('signInGoogle: creates the account (no access clock: lean_until stays 0), merges the guest (xp + heldXp, stats, weapon kills) exactly once, and returns a verifiable session', async () => {
  const t = await testAccounts();
  const g = fakeConn();
  const { guestToken } = t.accounts.bindHello(g);
  const guestRow = t.store.getProfile(t.accounts.ensureProfile(g));
  t.store.updateProfile(guestRow.id, { xp: 900, heldXp: 600, matches: 2, humanMatches: 1, wins: 1, kills: 14, deaths: 9, assists: 3, headshots: 4, shots: 300, hits: 120, lastMatchDay: 100, equipped: { camo: 'stock', title: 't_rifleman' }, loadouts: [{ primary: 'longbow', secondary: 'judge', tactical: 'smoke' }] });
  t.store.addWeaponKills(guestRow.id, { kr7: 10, knife: 4 });
  t.store.setChallenge(guestRow.id, 'd2026-11-14', 'd_kills', 14, 0);

  const out = await t.accounts.signInGoogle(credential(t), guestToken);
  assert.equal(out.merged, 1500);
  const acct = t.store.getProfile(out.profileId);
  assert.equal(acct.kind, 'account');
  assert.equal(acct.googleSub, '42');
  assert.equal(acct.email, 'ann@example.com');
  assert.equal(acct.name, 'Ann');
  assert.equal(acct.leanUntil, 0);
  assert.equal(acct.xp, 1500);
  assert.equal(acct.heldXp, 0);
  assert.deepEqual([acct.matches, acct.wins, acct.kills, acct.deaths, acct.assists, acct.headshots, acct.shots, acct.hits], [2, 1, 14, 9, 3, 4, 300, 120]);
  assert.equal(acct.lastMatchDay, 100);
  assert.deepEqual(Object.fromEntries(t.store.weaponKills(acct.id).map((r) => [r.weapon, r.kills])), { kr7: 10, knife: 4 });
  assert.equal(t.store.getProfile(guestRow.id).mergedInto, acct.id);
  assert.deepEqual(acct.equipped, { camo: 'stock', title: 't_rifleman' }, 'a new account keeps what its guest wore');
  assert.deepEqual(acct.loadouts, [{ primary: 'longbow', secondary: 'judge', tactical: 'smoke' }], 'and its loadouts');
  assert.deepEqual(t.store.getChallenges(guestRow.id, ['d2026-11-14']), [], 'the guest challenges are gone');
  assert.deepEqual(verifySession(secretOf(t.accounts), out.sessionToken, Math.floor(t.clock.now / 1000)), { profileId: acct.id, epoch: 0 });
  assert.equal(t.accounts.sessionFromCookie(`${SESSION_COOKIE}=${out.sessionToken}; other=1`), acct.id);

  const again = await t.accounts.signInGoogle(credential(t), guestToken);
  assert.equal(again.merged, 0, 'the merge happens once');
  assert.equal(again.profileId, acct.id);
  assert.equal(t.store.getProfile(acct.id).xp, 1500);

  // The merged guest's token no longer names a guest: the next hello gets a new one.
  const later = fakeConn();
  assert.ok(t.accounts.bindHello(later, guestToken).guestToken);

  await assert.rejects(t.accounts.signInGoogle(credential(t, { aud: 'nope' }), guestToken), (err) => err instanceof AuthError && err.reason === 'aud');
});

test('signInGoogle: carries the guest\'s current daily and weekly challenge progress into the merged account', async () => {
  const t = await testAccounts();
  const g = fakeConn();
  const { guestToken } = t.accounts.bindHello(g);
  const guestRow = t.store.getProfile(t.accounts.ensureProfile(g));
  const p = periods(t.clock.now);
  const daily = drawFor(guestRow.guestId, p.daily.key, 'daily', []);
  const weekly = drawFor(guestRow.guestId, p.weekly.key, 'weekly', []);
  const d0 = Math.min(2, daily[0].target);
  const w0 = Math.min(2, weekly[0].target);
  t.store.setChallenge(guestRow.id, p.daily.key, daily[0].id, d0, 0);
  t.store.setChallenge(guestRow.id, p.daily.key, daily[1].id, daily[1].target, t.clock.now);
  t.store.setChallenge(guestRow.id, p.weekly.key, weekly[0].id, w0, 0);

  const out = await t.accounts.signInGoogle(credential(t), guestToken);
  const acct = t.store.getProfile(out.profileId);
  const view = t.accounts.profileView({ kind: 'account', profileId: acct.id, guestId: guestRow.guestId });
  const got = Object.fromEntries(view.challenges.map((c) => [c.id, c]));
  assert.equal(view.challenges.filter((c) => c.period === 'daily').length, 3, 'the guest\'s daily draw carries whole');
  assert.equal(view.challenges.filter((c) => c.period === 'weekly').length, 2, 'and its weekly draw');
  assert.equal(got[daily[0].id].progress, d0);
  assert.equal(got[daily[0].id].done, false);
  assert.equal(got[daily[1].id].progress, daily[1].target);
  assert.equal(got[daily[1].id].done, true, 'a done guest challenge stays done');
  assert.equal(got[daily[2].id].progress, 0, 'the guest draw\'s untouched challenge is shown at 0');
  assert.equal(got[weekly[0].id].progress, w0);
  assert.deepEqual(t.store.getChallenges(guestRow.id, [p.daily.key, p.weekly.key]), [], 'the guest rows are gone');
});

test('signInGoogle: merging a guest keeps the account\'s own challenge progress and adds the guest\'s', async () => {
  const t = await testAccounts();
  const first = await t.accounts.signInGoogle(credential(t));
  const p = periods(t.clock.now);
  const mine = drawFor(first.profileId, p.daily.key, 'daily', []);
  const a = Math.min(2, mine[0].target);
  const b = Math.min(2, mine[1].target);
  t.store.setChallenge(first.profileId, p.daily.key, mine[0].id, a, 0);
  const device = fakeConn();
  const { guestToken } = t.accounts.bindHello(device);
  const guestRow = t.store.getProfile(t.accounts.ensureProfile(device));
  t.store.setChallenge(guestRow.id, p.daily.key, mine[1].id, b, 0);
  await t.accounts.signInGoogle(credential(t), guestToken);
  const view = t.accounts.profileView({ kind: 'account', profileId: first.profileId, guestId: 'x' });
  const got = Object.fromEntries(view.challenges.map((c) => [c.id, c]));
  assert.equal(got[mine[0].id].progress, a, 'the account keeps its own progress');
  assert.equal(got[mine[1].id].progress, b, 'the guest\'s progress on the account\'s draw is added');
});

test('signInGoogle: merging a guest takes the larger progress on a best-of (max) challenge, never the sum', async () => {
  const t = await testAccounts();
  const first = await t.accounts.signInGoogle(credential(t));
  const p = periods(t.clock.now);
  const def = drawFor(first.profileId, p.weekly.key, 'weekly', []).find((d) => d.mode === 'max');
  assert.ok(def, 'the account weekly draw holds a max challenge');
  const v = Math.floor(def.target / 2) + 1;
  t.store.setChallenge(first.profileId, p.weekly.key, def.id, v, 0);
  const device = fakeConn();
  const { guestToken } = t.accounts.bindHello(device);
  const guestRow = t.store.getProfile(t.accounts.ensureProfile(device));
  t.store.setChallenge(guestRow.id, p.weekly.key, def.id, v, 0);
  await t.accounts.signInGoogle(credential(t), guestToken);
  const view = t.accounts.profileView({ kind: 'account', profileId: first.profileId, guestId: 'x' });
  const got = Object.fromEntries(view.challenges.map((c) => [c.id, c]));
  assert.equal(got[def.id].progress, v, 'a best streak of v on each side merges to v, not 2v');
  assert.equal(got[def.id].done, false, 'and does not complete the challenge nobody completed');
});

test('signInGoogle: a returning account on a new device merges that new guest into the existing account', async () => {
  const t = await testAccounts();
  const first = await t.accounts.signInGoogle(credential(t));
  t.store.updateProfile(first.profileId, { xp: 1000, kills: 5, streakDays: 2, lastLoginDay: 5 });
  const device = fakeConn();
  const { guestToken } = t.accounts.bindHello(device);
  t.store.updateProfile(t.accounts.ensureProfile(device), { xp: 300, kills: 2, streakDays: 1, lastLoginDay: 9 });
  const out = await t.accounts.signInGoogle(credential(t), guestToken);
  assert.equal(out.profileId, first.profileId);
  assert.equal(out.merged, 300);
  const row = t.store.getProfile(first.profileId);
  assert.equal(row.xp, 1300);
  assert.equal(row.kills, 7);
  assert.equal(row.streakDays, 2);
  assert.equal(row.lastLoginDay, 9);
});

test('signInGoogle: an account that has its own finish, title and loadouts keeps them over the picks of the guest it absorbs', async () => {
  const t = await testAccounts();
  const first = await t.accounts.signInGoogle(credential(t));
  const mine = { equipped: { camo: 'slate', title: 't_operator' }, loadouts: [{ primary: 'kr7', secondary: 'p9', tactical: 'flash' }] };
  t.store.updateProfile(first.profileId, { xp: 5000, ...mine });
  const device = fakeConn();
  const { guestToken } = t.accounts.bindHello(device);
  t.store.updateProfile(t.accounts.ensureProfile(device), { xp: 300, equipped: { camo: 'sand', title: 't_rifleman' }, loadouts: [{ primary: 'longbow', secondary: 'judge', tactical: 'smoke' }] });
  await t.accounts.signInGoogle(credential(t), guestToken);
  const row = t.store.getProfile(first.profileId);
  assert.deepEqual(row.equipped, mine.equipped, 'the account’s own finish and title win');
  assert.deepEqual(row.loadouts, mine.loadouts, 'and its own loadouts');
});

test('rebindGuest: two connections of one guest both become the account and both get a profile; another guest is untouched', async () => {
  const t = await testAccounts();
  const a = fakeConn();
  const { guestToken } = t.accounts.bindHello(a);
  const b = fakeConn();
  t.accounts.bindHello(b, guestToken);
  const other = fakeConn();
  t.accounts.bindHello(other);
  const changed = [];
  t.accounts.onIdentityChanged = (conn) => changed.push(conn.id);
  const guestId = a.identity.guestId;
  const out = await t.accounts.signInGoogle(credential(t), guestToken);
  for (const conn of [a, b]) {
    assert.deepEqual(conn.identity, { kind: 'account', profileId: out.profileId, guestId });
    assert.equal(profiles(conn).at(-1).kind, 'account');
  }
  assert.deepEqual(changed.sort(), [a.id, b.id].sort());
  assert.equal(other.identity.kind, 'guest');
  assert.equal(profiles(other).length, 0);
  assert.deepEqual(t.accounts.connectionsOf(out.profileId).map((c) => c.id).sort(), [a.id, b.id].sort());
  t.accounts.pushProfile(out.profileId);
  assert.equal(profiles(a).length, 2);
});

test('signInGoogle: one account merges at most GUEST_MERGE_CAP guests, ever; past the cap the player is still signed in, the guest is left as it was, and the answer says so', async () => {
  const t = await testAccounts();
  assert.equal(GUEST_MERGE_CAP, 3);
  const playedGuest = () => {
    const c = fakeConn();
    const { guestToken } = t.accounts.bindHello(c);
    t.store.updateProfile(t.accounts.ensureProfile(c), { xp: 100 });
    return { c, guestToken };
  };
  let accountId = 0;
  for (let i = 0; i < GUEST_MERGE_CAP; i++) {
    const g = playedGuest();
    const out = await t.accounts.signInGoogle(credential(t), g.guestToken);
    assert.equal(out.merged, 100, `merge ${i + 1}`);
    assert.equal(out.mergeCapped, false);
    accountId = out.profileId;
  }
  const extra = playedGuest();
  const out = await t.accounts.signInGoogle(credential(t), extra.guestToken);
  assert.equal(out.profileId, accountId, 'still signed in');
  assert.equal(out.merged, 0);
  assert.equal(out.mergeCapped, true, 'the answer says the guest was not merged');
  const guestRow = t.store.getByGuest(extra.c.identity.guestId);
  assert.equal(guestRow.mergedInto, null, 'the guest is left as it was');
  assert.equal(guestRow.xp, 100);
  assert.equal(t.store.getProfile(accountId).xp, 300);
  assert.equal(extra.c.identity.kind, 'account', 'its sockets are the account now');
});

test('signOut: bumps the epoch, so sessionFromCookie of the old token is 0', async () => {
  const t = await testAccounts();
  const { profileId, sessionToken } = await t.accounts.signInGoogle(credential(t));
  assert.equal(t.accounts.sessionFromCookie(`${SESSION_COOKIE}=${sessionToken}`), profileId);
  t.accounts.signOut(profileId);
  assert.equal(t.accounts.sessionFromCookie(`${SESSION_COOKIE}=${sessionToken}`), 0);
  const next = await t.accounts.signInGoogle(credential(t));
  assert.equal(t.accounts.sessionFromCookie(`${SESSION_COOKIE}=${next.sessionToken}`), profileId);
  assert.equal(t.accounts.sessionFromCookie(undefined), 0);
  assert.equal(t.accounts.sessionFromCookie('bl_session=garbage'), 0);
});

test('coalesced pushes: a socket that throws on send skips only itself, and the failure is logged (hardening)', async () => {
  const log = recordingLog();
  const t = await testAccounts({ log });
  const { profileId } = t.accounts.signInDev('Fragile');
  t.store.updateProfile(profileId, { xp: totalXpFor(10) });
  const broken = fakeConn();
  broken.sendMsg = () => {
    throw new Error('socket gone');
  };
  const fine = fakeConn();
  for (const c of [broken, fine]) {
    c.identity = { kind: 'account', profileId, guestId: '' };
    t.accounts.attach(c);
  }
  const uncaught = [];
  const onUncaught = (err) => uncaught.push(err);
  process.on('uncaughtException', onUncaught);
  try {
    assert.equal(t.accounts.equip(fine.identity, 'camo', 'sand'), null);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.off('uncaughtException', onUncaught);
  }
  assert.deepEqual(uncaught, []);
  assert.equal(profiles(fine).at(-1).equipped.camo, 'sand', 'the other socket still got its profile');
  assert.ok(log.lines.some((l) => /push/.test(l)), log.lines.join(' | '));
});

test('durable writes: the sign-out epoch is written with synchronous=FULL around it, then back to NORMAL (hardening)', async () => {
  const t = await testAccounts();
  const { profileId } = t.accounts.signInDev('Leaver');
  const exec = t.store.db.exec.bind(t.store.db);
  const seen = [];
  t.store.db.exec = (sql) => {
    seen.push(sql);
    return exec(sql);
  };
  t.accounts.signOut(profileId);
  t.store.db.exec = exec;
  assert.deepEqual(seen, ['PRAGMA synchronous = FULL', 'BEGIN IMMEDIATE', 'COMMIT', 'PRAGMA synchronous = NORMAL']);
  assert.equal(t.store.getProfile(profileId).sessionEpoch, 1);
});

test('signInDev: refused unless dev login is switched on (DEV_LOGIN=1), and always in production; otherwise dev:<name> is one account per name (A6)', async () => {
  const off = await testAccounts({ devLogin: false });
  assert.throws(() => off.accounts.signInDev('Rook'), /DEV_LOGIN/);
  assert.equal(off.accounts.config().dev, false);
  const prod = await testAccounts({ production: true, devLogin: true });
  assert.throws(() => prod.accounts.signInDev('Rook'), /DEV_LOGIN|production/);
  assert.equal(prod.accounts.config().dev, false);
  const t = await testAccounts();
  assert.equal(t.accounts.config().dev, true);
  const a = t.accounts.signInDev('Rook');
  const b = t.accounts.signInDev('rook');
  const c = t.accounts.signInDev('Vik');
  assert.equal(a.profileId, b.profileId);
  assert.notEqual(a.profileId, c.profileId);
  const row = t.store.getProfile(a.profileId);
  assert.equal(row.googleSub, 'dev:rook');
  assert.equal(row.email, 'rook@dev.local');
  assert.equal(row.name, 'Rook');
});

test('profileView: a level-5 account owns every unlock up to 5 and has 2 loadout slots; a level-5 guest too (its row and its level are kept by the server: the same gates); 3 daily + 2 weekly challenges with endsAt', async () => {
  const t = await testAccounts();
  const { profileId } = t.accounts.signInDev('Rook');
  t.store.updateProfile(profileId, { xp: totalXpFor(5) + 10, kills: 10, deaths: 5 });
  t.store.addWeaponKills(profileId, { kr7: 6, judge: 4 });
  const view = t.accounts.profileView({ kind: 'account', profileId, guestId: '' });
  assert.equal(view.kind, 'account');
  assert.equal(view.level, 5);
  assert.equal(view.into, 10);
  assert.deepEqual(view.owned.sort(), ['stock', 'sand', 'card_basic', 'card_grid', 't_recruit', 't_rifleman', 't_operator', 'slot_2'].sort());
  assert.equal(view.loadoutSlots, 2);
  assert.deepEqual(view.equipped, { camo: 'stock', card: 'card_basic', title: '' });
  assert.equal(view.stats.kills, 10);
  assert.equal(view.stats.favWeapon, 'kr7');
  assert.equal(view.degraded, false);
  assert.equal(view.supporter, false);
  assert.deepEqual(view.referral, { code: view.referral.code, path: `/r/${view.referral.code}` }, 'an account has its invite link, and nothing counted');
  const daily = view.challenges.filter((c) => c.period === 'daily');
  const weekly = view.challenges.filter((c) => c.period === 'weekly');
  assert.equal(daily.length, 3);
  assert.equal(weekly.length, 2);
  assert.ok(daily.every((c) => c.endsAt === (utcDay(t.clock.now) + 1) * DAY && c.progress === 0 && !c.done));
  assert.ok(weekly.every((c) => c.endsAt > t.clock.now && c.endsAt - t.clock.now <= 7 * DAY));

  const g = fakeConn();
  t.accounts.bindHello(g);
  t.store.updateProfile(t.accounts.ensureProfile(g), { xp: totalXpFor(5) });
  const gv = t.accounts.profileView(g.identity);
  assert.equal(gv.kind, 'guest');
  assert.equal(gv.level, 5);
  assert.deepEqual(gv.owned.sort(), view.owned.sort(), 'a guest owns what its level has unlocked, as an account does');
  assert.equal(gv.loadoutSlots, 2);
  assert.deepEqual(gv.loadouts, []);
  assert.deepEqual(gv.equipped, { camo: 'stock', card: 'card_basic', title: '' });
  assert.equal(gv.referral, null, 'the invite link stays with accounts');
  assert.equal(gv.challenges.length, 5);
  t.accounts.sendProfile(g);
  assert.equal(profiles(g).at(-1).level, 5);
});

test('profileView tier: the visible skill tier is derived from the hidden rating (bands over the bot marks), the number itself never crosses', async () => {
  assert.deepEqual(skillTier(RATING.START), { tier: 'Recruit', nextTier: 'Rising' });
  assert.deepEqual(skillTier(BOT_RATING.recruit), { tier: 'Rising', nextTier: 'Regular' });
  assert.deepEqual(skillTier(BOT_RATING.regular), { tier: 'Regular', nextTier: 'Veteran' });
  assert.deepEqual(skillTier(BOT_RATING.veteran), { tier: 'Veteran', nextTier: 'Apex' });
  assert.deepEqual(skillTier(BOT_RATING.veteran + 300), { tier: 'Apex', nextTier: null });
  assert.equal(skillTier(NaN).tier, 'Recruit', 'an unknowable rating reads as the first band');

  const t = await testAccounts();
  const { profileId } = t.accounts.signInDev('Tiered');
  const view = () => t.accounts.profileView({ kind: 'account', profileId, guestId: '' });
  assert.equal(view().tier, 'Recruit', 'a new profile (the start rating) is Recruit');
  assert.equal(view().nextTier, 'Rising');
  t.store.updateProfile(profileId, { rating: BOT_RATING.regular + 25 });
  assert.equal(view().tier, 'Regular');
  assert.equal(view().nextTier, 'Veteran');
  t.store.updateProfile(profileId, { rating: BOT_RATING.veteran + 900 });
  assert.equal(view().tier, 'Apex');
  assert.equal(view().nextTier, null, 'at the top there is no next tier');
  const wire = JSON.stringify(view());
  assert.doesNotMatch(wire, /"rating"|ratingRd|ratedMatches/, 'the hidden number stays off the wire');

  const down = await testAccounts({ store: null });
  const conn = fakeConn();
  down.accounts.bindHello(conn);
  const dv = down.accounts.profileView(conn.identity);
  assert.equal(dv.degraded, true);
  assert.deepEqual([dv.tier, dv.nextTier], ['Recruit', 'Rising'], 'degraded: the first band, label only');
});

test('store down: createAccounts({store: null}) binds guests with signed tokens, profileView says degraded, signInGoogle rejects with store', async () => {
  const t = await testAccounts({ store: null });
  assert.equal(t.accounts.degraded, true);
  const conn = fakeConn();
  const reply = t.accounts.bindHello(conn);
  assert.ok(verifyGuest(secretOf(t.accounts), reply.guestToken));
  assert.deepEqual(conn.identity, { kind: 'guest', profileId: 0, guestId: verifyGuest(secretOf(t.accounts), reply.guestToken) });
  const again = fakeConn();
  assert.deepEqual(t.accounts.bindHello(again, reply.guestToken), {}, 'a valid token keeps its id even without a store');
  const view = t.accounts.profileView(conn.identity);
  assert.equal(view.degraded, true);
  assert.equal(view.level, 1);
  await assert.rejects(t.accounts.signInGoogle(credential(t), reply.guestToken), /store/);
  assert.throws(() => t.accounts.signInDev('Rook'), /store/);
  assert.equal(t.accounts.sessionFromCookie('bl_session=s.1.0.1.x'), 0);
});

test('store throws: with a Proxy store whose every method throws, bindHello still binds a degraded guest with a signed token, profileView says degraded, and 50 binds within a minute log once per site', async () => {
  const broken = new Proxy({}, { get: () => () => { throw new Error('disk gone'); } });
  const log = recordingLog();
  const t = await testAccounts({ store: broken, log });
  const conn = fakeConn();
  const reply = t.accounts.bindHello(conn);
  assert.ok(verifyGuest(secretOf(t.accounts), reply.guestToken));
  assert.equal(conn.identity.profileId, 0);
  assert.equal(conn.identity.kind, 'guest');
  assert.equal(t.accounts.profileView(conn.identity).degraded, true);
  assert.equal(t.accounts.degraded, true);
  for (let i = 0; i < 50; i++) {
    const c = fakeConn();
    c.sessionProfileId = i % 2;
    t.accounts.bindHello(c, reply.guestToken);
    t.accounts.profileView(c.identity);
    t.accounts.sessionFromCookie(`bl_session=${'s.1.0.1.' + 'a'.repeat(43)}`);
  }
  const sites = log.lines.map((l) => l.match(/^accounts: (.+?) failed/)?.[1]);
  assert.ok(sites.every(Boolean), log.lines.join('\n'));
  assert.equal(new Set(sites).size, sites.length, `one line per site: ${log.lines.join(' | ')}`);
  assert.ok(sites.length <= 4);
  t.clock.now += 61000;
  t.accounts.bindHello(fakeConn());
  assert.equal(log.lines.length, sites.length + 1, 'a minute later the site logs again');
});

test('store failure is loud once per outage: one error when it starts failing, one when it recovers (7.3)', async () => {
  const real = await testAccounts();
  let broken = true;
  const store = new Proxy({}, {
    get: (_t, p) => (...a) => {
      if (broken) throw new Error('disk gone');
      const f = real.store[p];
      return typeof f === 'function' ? f.apply(real.store, a) : f;
    },
  });
  const seen = { info: [], warn: [], error: [] };
  const log = { info: (m) => seen.info.push(m), warn: (m) => seen.warn.push(m), error: (m) => seen.error.push(m) };
  const t = await testAccounts({ store, log });
  t.accounts.bindHello(fakeConn());
  assert.equal(seen.error.length, 1, 'the outage opens with one error, not a throttled warn');
  assert.match(seen.error[0], /not being saved/, 'the error says what it costs players');
  t.accounts.bindHello(fakeConn());
  t.accounts.profileView({ kind: 'guest', guestId: 'x'.repeat(32), profileId: 0 });
  assert.equal(seen.error.length, 1, 'still failing: no second error');
  broken = false;
  t.accounts.bindHello(fakeConn());
  assert.ok(seen.info.some((m) => /recovered/.test(m)), 'recovery is logged once');
  broken = true;
  t.accounts.bindHello(fakeConn());
  assert.equal(seen.error.length, 2, 'a second outage is loud again');
});

test('store failure tells the player once: one error notice a session per outage, none while healthy or on recovery (7.3)', async () => {
  const real = await testAccounts();
  let broken = false;
  const store = new Proxy({}, {
    get: (_t, p) => (...a) => {
      if (broken) throw new Error('disk gone');
      const f = real.store[p];
      return typeof f === 'function' ? f.apply(real.store, a) : f;
    },
  });
  const t = await testAccounts({ store });
  const notices = (conn) => conn.frames.filter((f) => f.t === 'error');
  const conn = fakeConn();
  t.accounts.bindHello(conn);
  assert.deepEqual(notices(conn), [], 'a healthy store says nothing');

  broken = true;
  t.accounts.ensureProfile(conn);
  assert.deepEqual(notices(conn), [{ t: 'error', code: 'SAVE_DOWN', message: 'Progress is not being saved right now.' }],
    'the first failure after healthy tells the live socket once, in the toast-shaped error message, under its own code (never a room refusal)');

  // A burst of further failures (and operations) in the same outage: still one.
  t.accounts.ensureProfile(conn);
  t.accounts.profileView(conn.identity);
  t.accounts.ensureProfile(conn);
  assert.equal(notices(conn).length, 1, 'a failure burst does not repeat the notice');

  // A socket that binds during the outage gets its one notice at bind, then silence.
  const late = fakeConn();
  t.accounts.bindHello(late);
  assert.equal(notices(late).length, 1, 'a late joiner is told once too');
  t.accounts.ensureProfile(late);
  assert.equal(notices(late).length, 1);
  assert.equal(notices(conn).length, 1, 'and the first socket is not told again');

  // Recovery is silent for players: no "fixed" counterpart.
  broken = false;
  t.accounts.ensureProfile(conn);
  assert.equal(t.accounts.degraded, false);
  assert.equal(notices(conn).length, 1, 'recovery sends the player nothing');
  assert.equal(notices(late).length, 1);

  // A new outage after recovery tells them again: once per outage, not once ever.
  broken = true;
  t.accounts.profileView(conn.identity);
  assert.equal(notices(conn).length, 2, 'a second outage tells the session again');
  assert.equal(notices(late).length, 2, 'the transition reaches every live socket, the late joiner included');
});
