// Invite links (server/accounts/referrals.js and the service): the /r/CODE link
// and who invited a new account. An invite earns nothing: every bit of the game
// is free (2026-11-20), so there are no days, no qualified friends and no blocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../server/index.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { REFERRAL_CODE_LENGTH, isReferralCode, newReferralCode } from '../server/accounts/referrals.js';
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

test('referral: a new Google account with bl_ref of another account records its inviter and earns nothing; an existing account and a self-referral are ignored', async () => {
  const t = await testAccounts();
  const inviter = await account(t, 'inv');
  const code = inviter.row().referralCode;
  assert.ok(isReferralCode(code), 'every account has a code');
  const friend = await account(t, 'fr', code);
  assert.equal(friend.row().referredBy, inviter.profileId);
  assert.equal(friend.row().leanUntil, 0, 'no days: nothing to earn');
  assert.deepEqual({ ...t.store.db.prepare('SELECT invitee_id, inviter_id FROM referrals WHERE invitee_id = ?').get(friend.profileId) }, { invitee_id: friend.profileId, inviter_id: inviter.profileId });

  // An existing account is never re-attributed (a second sign-in with a code).
  const other = await account(t, 'oth');
  await t.accounts.signInGoogle(credential(t, 'oth'), undefined, code);
  assert.equal(other.row().referredBy, null);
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
  assert.deepEqual(view.referral, { code, path: `/r/${code}` }, 'the link, nothing counted');
  assert.equal(t.accounts.profileView(guest(t).conn.identity).referral, null, 'guests have no link');
});

test('referral: matches played together earn nothing: no shared-match count, no days, the same view', async () => {
  const t = await testAccounts();
  const inviter = await account(t, 'inv');
  const friends = [];
  for (const sub of ['f1', 'f2', 'f3']) friends.push(await account(t, sub, inviter.row().referralCode));
  const before = t.accounts.profileView(inviter.conn.identity);
  for (let i = 0; i < 4; i++) t.accounts.recordMatch(report(t, [inviter, ...friends]));
  const rows = t.store.db.prepare('SELECT shared_matches, qualified_at FROM referrals ORDER BY invitee_id').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, friends.map(() => ({ shared_matches: 0, qualified_at: 0 })));
  assert.equal(inviter.row().leanUntil, 0);
  assert.equal('friendsSpent' in inviter.row(), false, 'no friends-spent counter: migration 9 dropped the column, and nothing counts friends any more');
  assert.deepEqual(t.accounts.profileView(inviter.conn.identity).referral, before.referral);
});
