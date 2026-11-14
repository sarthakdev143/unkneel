// Referrals (server/accounts/referrals.js and the service): the /r/CODE link,
// +7 days for an invitee, a friend qualified after 3 counted matches shared
// with the inviter as accounts, and +30 days per block of N qualified friends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../server/index.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { REFERRAL_CODE_LENGTH, isReferralCode, newReferralCode, sharedMatchPairs } from '../server/accounts/referrals.js';
import { ROOM_CODE_ALPHABET } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';

const DAY = 86400000;
let nextId = 1;

function fakeConn() {
  return { id: nextId++, identity: null, sessionProfileId: 0, frames: [], sendMsg(t, f) { this.frames.push({ t, ...f }); } };
}

function credential(t, sub) {
  return t.signer.sign({
    aud: 'cid', iss: 'https://accounts.google.com', sub, email: `${sub}@example.com`, email_verified: true, exp: Math.floor(t.clock.now / 1000) + 3600, given_name: `U${sub}`,
  });
}

/** A signed-in account with a live socket. */
async function account(t, sub, ref) {
  const { profileId } = await t.accounts.signInGoogle(credential(t, sub), undefined, ref);
  const conn = fakeConn();
  conn.sessionProfileId = profileId;
  t.accounts.bindHello(conn);
  return { profileId, conn, row: () => t.store.getProfile(profileId) };
}

function guest(t) {
  const conn = fakeConn();
  t.accounts.bindHello(conn);
  return { profileId: conn.identity.profileId, conn };
}

function tally(overrides = {}) {
  return { kills: 0, deaths: 0, assists: 0, headshots: 0, bestStreak: 0, shots: 0, hits: 0, killsBy: {}, won: false, counted: true, botsOnly: false, ...overrides };
}

let matchNo = 1;
/** A report with these players (each { conn, tally? }). */
function report(t, players) {
  return {
    matchId: matchNo++, endedAt: 0, wallMs: t.clock.now,
    players: players.map((p, i) => ({ id: i + 1, conn: p.conn, identity: p.conn.identity, team: 1, tally: tally(p.tally) })),
  };
}

function rawGet(port, path) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('referral codes: 6 characters of the room-code alphabet, validated, retried on a collision', () => {
  assert.equal(REFERRAL_CODE_LENGTH, 6);
  const code = newReferralCode(mulberry32(1));
  assert.equal(code.length, 6);
  assert.ok([...code].every((ch) => ROOM_CODE_ALPHABET.includes(ch)));
  assert.ok(isReferralCode('K7M2QX'));
  for (const bad of ['K7M2Q', 'K7M2QXX', 'k7m2qx', 'K7M2Q0', 'K7M2QI', '../x', '', null, 5]) assert.equal(isReferralCode(bad), false, String(bad));
  const taken = new Set([newReferralCode(mulberry32(7))]);
  const fresh = newReferralCode(mulberry32(7), (c) => taken.has(c));
  assert.ok(!taken.has(fresh), 'a taken code is drawn again');
});

test('referral: /r/K7M2QX sets bl_ref (HttpOnly, Lax, 30 d) and redirects to /; /r/../x redirects with no cookie', async () => {
  const dist = await mkdtemp(join(tmpdir(), 'bl-ref-'));
  await writeFile(join(dist, 'index.html'), '<!doctype html>');
  const t = await testAccounts();
  const server = await startServer({ port: 0, quiet: true, distDir: dist, accounts: t.accounts });
  try {
    const ok = await rawGet(server.port, '/r/K7M2QX');
    assert.equal(ok.status, 302);
    assert.equal(ok.headers.location, '/');
    const cookie = ok.headers['set-cookie'][0];
    for (const part of ['bl_ref=K7M2QX', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) assert.ok(cookie.split('; ').includes(part), cookie);
    const lower = await rawGet(server.port, '/r/k7m2qx?utm=x');
    assert.ok(lower.headers['set-cookie'][0].startsWith('bl_ref=K7M2QX;'), 'a lower-case link still counts');
    for (const path of ['/r/../x', '/r/%2e%2e/x', '/r/NOPE', '/r/']) {
      const bad = await rawGet(server.port, path);
      assert.equal(bad.status, 302, path);
      assert.equal(bad.headers.location, '/');
      assert.equal(bad.headers['set-cookie'], undefined, path);
    }
  } finally {
    await server.close();
    await rm(dist, { recursive: true, force: true });
  }
});

test('referral: a new Google account with bl_ref of another account gets referredBy and 37 days; an existing account and a self-referral are ignored', async () => {
  const t = await testAccounts();
  const inviter = await account(t, 'inv');
  const code = inviter.row().referralCode;
  assert.ok(isReferralCode(code), 'every account has a code');
  const friend = await account(t, 'fr', code);
  assert.equal(friend.row().referredBy, inviter.profileId);
  assert.equal(friend.row().leanUntil, t.clock.now + 37 * DAY);
  assert.deepEqual(t.store.getReferral(friend.profileId), { inviteeId: friend.profileId, inviterId: inviter.profileId, sharedMatches: 0, qualifiedAt: 0 });

  // An existing account is never re-attributed (a second sign-in with a code).
  const other = await account(t, 'oth');
  await t.accounts.signInGoogle(credential(t, 'oth'), undefined, code);
  assert.equal(other.row().referredBy, null);
  assert.equal(other.row().leanUntil, t.clock.now + 30 * DAY);
  // Its own code.
  await t.accounts.signInGoogle(credential(t, 'inv'), undefined, code);
  assert.equal(inviter.row().referredBy, null);
  // Unknown or malformed codes, and dev accounts, are ignored.
  const nobody = await account(t, 'nob', 'ZZZZZZ');
  assert.equal(nobody.row().referredBy, null);
  const junk = await account(t, 'jnk', '../x');
  assert.equal(junk.row().referredBy, null);
  assert.equal(t.store.getProfile(t.accounts.signInDev('Devvy').profileId).referredBy, null);

  // The inviter's view.
  const view = t.accounts.profileView(inviter.conn.identity);
  assert.deepEqual(view.referral, { code, path: `/r/${code}`, qualified: 0, block: 3, toNext: 3, pending: [{ name: 'U.', matches: 0 }] }, 'a friend shows as an initial: invite links get posted publicly (review Minor 12)');
  assert.equal(t.accounts.profileView(guest(t).conn.identity).referral, null, 'guests have no link');
});

test('referral: three counted matches together qualify the friend; a match where the inviter played as a guest, or the friend was not counted, does not count', async () => {
  const t = await testAccounts();
  const inviter = await account(t, 'inv');
  const friend = await account(t, 'fr', inviter.row().referralCode);
  const asGuest = guest(t);
  t.accounts.recordMatch(report(t, [{ conn: asGuest.conn }, { conn: friend.conn }]));
  t.accounts.recordMatch(report(t, [{ conn: inviter.conn }, { conn: friend.conn, tally: { counted: false } }]));
  t.accounts.recordMatch(report(t, [{ conn: inviter.conn, tally: { counted: false } }, { conn: friend.conn }]));
  assert.equal(t.store.getReferral(friend.profileId).sharedMatches, 0, 'both must be counted');
  assert.deepEqual(sharedMatchPairs(report(t, [{ conn: inviter.conn }, { conn: friend.conn, tally: { counted: false } }]), (id) => t.store.getProfile(id)?.referredBy ?? null), []);
  t.accounts.recordMatch(report(t, [{ conn: inviter.conn }, { conn: friend.conn }]));
  t.accounts.recordMatch(report(t, [{ conn: inviter.conn }, { conn: friend.conn }]));
  assert.deepEqual(t.store.getReferral(friend.profileId), { inviteeId: friend.profileId, inviterId: inviter.profileId, sharedMatches: 2, qualifiedAt: 0 });
  t.accounts.recordMatch(report(t, [{ conn: inviter.conn }, { conn: friend.conn }]));
  const r = t.store.getReferral(friend.profileId);
  assert.equal(r.sharedMatches, 3);
  assert.equal(r.qualifiedAt, t.clock.now);
  t.accounts.recordMatch(report(t, [{ conn: inviter.conn }, { conn: friend.conn }]));
  assert.equal(t.store.getReferral(friend.profileId).sharedMatches, 3, 'a qualified friend stops counting');
  assert.equal(t.accounts.profileView(inviter.conn.identity).referral.qualified, 1);
});

test('referral: with N = 3, the 3rd qualified friend adds 30 days once; the 6th adds another; replaying the same report changes nothing', async () => {
  const t = await testAccounts();
  const inviter = await account(t, 'inv');
  const code = inviter.row().referralCode;
  const start = inviter.row().leanUntil;
  const friends = [];
  for (let i = 0; i < 6; i++) friends.push(await account(t, `f${i}`, code));
  const playThree = (f) => {
    let last = null;
    for (let m = 0; m < 3; m++) {
      last = report(t, [{ conn: inviter.conn }, { conn: f.conn }]);
      t.accounts.recordMatch(last);
    }
    return last;
  };
  playThree(friends[0]);
  playThree(friends[1]);
  assert.equal(inviter.row().leanUntil, start);
  const third = playThree(friends[2]);
  assert.equal(inviter.row().leanUntil, start + 30 * DAY);
  assert.equal(inviter.row().friendsSpent, 3);
  t.accounts.recordMatch(third);
  assert.equal(inviter.row().leanUntil, start + 30 * DAY, 'replaying changes nothing');
  assert.equal(inviter.row().friendsSpent, 3);
  for (const f of friends.slice(3)) playThree(f);
  assert.equal(inviter.row().leanUntil, start + 60 * DAY);
  assert.equal(inviter.row().friendsSpent, 6);
  const view = t.accounts.profileView(inviter.conn.identity).referral;
  assert.equal(view.qualified, 6);
  assert.equal(view.toNext, 3);
  assert.deepEqual(view.pending, []);
  // The inviter's socket heard about it.
  assert.ok(inviter.conn.frames.filter((f) => f.t === 'profile').at(-1).profile.access.until >= start + 60 * DAY);
});

test('referral: N raised from 3 to 10 with 4 qualified and 3 spent waits for 13 qualified', async () => {
  const t = await testAccounts({ referralBlock: 10 });
  const inviter = await account(t, 'inv');
  const code = inviter.row().referralCode;
  t.store.updateProfile(inviter.profileId, { friendsSpent: 3 });
  const start = inviter.row().leanUntil;
  const qualifyNew = async (i) => {
    const f = await account(t, `q${i}`, code);
    for (let m = 0; m < 3; m++) t.accounts.recordMatch(report(t, [{ conn: inviter.conn }, { conn: f.conn }]));
  };
  for (let i = 0; i < 4; i++) await qualifyNew(i);
  assert.equal(t.store.countQualified(inviter.profileId), 4);
  assert.equal(t.accounts.profileView(inviter.conn.identity).referral.toNext, 9);
  for (let i = 4; i < 12; i++) await qualifyNew(i);
  assert.equal(inviter.row().leanUntil, start, '12 qualified, 3 spent: 9 unspent, not 10');
  await qualifyNew(12);
  assert.equal(inviter.row().leanUntil, start + 30 * DAY, 'the 13th makes a block of 10');
  assert.equal(inviter.row().friendsSpent, 13);
});
