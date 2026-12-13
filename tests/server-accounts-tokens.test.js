// Accounts credentials (server/accounts/tokens.js): the server secret, HMAC
// guest and session tokens, and the cookies that carry them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import {
  loadSecret, newGuestId, signGuest, verifyGuest, signSession, verifySession, parseCookies, sessionCookie, clearSessionCookie, refCookie,
  SESSION_MAX_AGE_S, GUEST_MAX_AGE_S,
} from '../server/accounts/tokens.js';

const SECRET = Buffer.alloc(32, 7);
const OTHER = Buffer.alloc(32, 8);

function recordingLog() {
  const warns = [];
  return { warns, info() {}, warn(m) { warns.push(m); }, error(m) { warns.push(m); } };
}

test('guest token: round-trips; a flipped character, another secret, a missing part or 300 chars all verify to null', () => {
  const id = newGuestId();
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.notEqual(newGuestId(), id);
  const token = signGuest(SECRET, id);
  assert.ok(token.startsWith(`g.${id}.`));
  assert.equal(verifyGuest(SECRET, token), id);
  const last = token[token.length - 1];
  const flipped = token.slice(0, -1) + (last === 'A' ? 'B' : 'A');
  assert.equal(verifyGuest(SECRET, flipped), null);
  const flippedId = `g.${id.slice(0, -1)}${id.endsWith('0') ? '1' : '0'}.${token.split('.').at(-1)}`;
  assert.equal(verifyGuest(SECRET, flippedId), null);
  assert.equal(verifyGuest(OTHER, token), null);
  assert.equal(verifyGuest(SECRET, `g.${id}`), null);
  assert.equal(verifyGuest(SECRET, token.split('.').slice(1).join('.')), null);
  assert.equal(verifyGuest(SECRET, token + 'x'.repeat(300 - token.length)), null);
  assert.equal(verifyGuest(SECRET, 'x'.repeat(300)), null);
  for (const junk of [undefined, null, 5, {}, '', 'g..', `s.1.0.0.${token.split('.')[2]}`]) assert.equal(verifyGuest(SECRET, junk), null);
});

test('guest token dates: a dated token expires after GUEST_MAX_AGE_S; a legacy undated token still verifies (bindHello rotates it)', () => {
  const id = newGuestId();
  const now = 1_800_000_000;
  const dated = signGuest(SECRET, id, now);
  assert.equal(verifyGuest(SECRET, dated, now), id);
  assert.equal(verifyGuest(SECRET, dated, now + GUEST_MAX_AGE_S), id, 'a year is fine');
  assert.equal(verifyGuest(SECRET, dated, now + GUEST_MAX_AGE_S + 1), null, 'older than that is refused');
  assert.equal(verifyGuest(SECRET, signGuest(SECRET, id, now + 86401), now), null, 'future-dated by over a day is refused');
  const legacy = `g.${id}.${createHmac('sha256', SECRET).update(`g.${id}`).digest('base64url')}`;
  assert.equal(verifyGuest(SECRET, legacy, now), id, 'legacy format verifies (no expiry: it rotates on next bind)');
  assert.equal(verifyGuest(SECRET, legacy, now + 20 * GUEST_MAX_AGE_S), id, 'even ancient legacy tokens are not bricked');
});

test('loadSecret: a weak SESSION_SECRET (one distinct character) is refused in production and the file secret used; outside production it stands', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bl-secret-weak-'));
  try {
    const weak = 'a'.repeat(40);
    const prodLog = recordingLog();
    const prod = loadSecret({ env: { SESSION_SECRET: weak }, dataDir: dir, production: true, log: prodLog });
    assert.notDeepEqual(prod, Buffer.from(weak), 'production does not sign with the weak secret');
    assert.ok(prodLog.warns.some((w) => /too weak/.test(w)), 'and says so');
    const devLog = recordingLog();
    assert.deepEqual(loadSecret({ env: { SESSION_SECRET: weak }, dataDir: dir, production: false, log: devLog }), Buffer.from(weak), 'dev keeps its fixture secret');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('session token: round-trips; tampered, too old (180 d + 1 s) and future-dated by over a day are null', () => {
  const now = 1_800_000_000;
  const token = signSession(SECRET, 42, 3, now);
  assert.deepEqual(verifySession(SECRET, token, now), { profileId: 42, epoch: 3 });
  assert.deepEqual(verifySession(SECRET, token, now + SESSION_MAX_AGE_S), { profileId: 42, epoch: 3 });
  assert.equal(SESSION_MAX_AGE_S, 180 * 86400);
  assert.equal(verifySession(SECRET, token, now + SESSION_MAX_AGE_S + 1), null, 'too old');
  assert.equal(verifySession(SECRET, signSession(SECRET, 42, 3, now + 86401), now), null, 'future-dated');
  assert.deepEqual(verifySession(SECRET, signSession(SECRET, 42, 3, now + 86400), now), { profileId: 42, epoch: 3 }, 'a day of clock skew is fine');
  assert.equal(verifySession(SECRET, token.replace('s.42.', 's.43.'), now), null, 'tampered id');
  assert.equal(verifySession(SECRET, token.replace('.3.', '.4.'), now), null, 'tampered epoch');
  assert.equal(verifySession(OTHER, token, now), null);
  assert.equal(verifySession(SECRET, signGuest(SECRET, newGuestId()), now), null, 'a guest token is not a session');
  for (const junk of [undefined, null, 5, '', 's.1.2.3', 'x'.repeat(400)]) assert.equal(verifySession(SECRET, junk, now), null);
});

test('loadSecret: SESSION_SECRET wins; otherwise one file is created (0600 where the OS has modes) and re-read; production without SESSION_SECRET warns once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bl-secret-'));
  try {
    const long = 'unkneel-test-secret-0123456789abcdef';
    const log = recordingLog();
    assert.deepEqual(loadSecret({ env: { SESSION_SECRET: long }, dataDir: dir, production: true, log }), Buffer.from(long));
    assert.equal(log.warns.length, 0);

    const a = loadSecret({ env: { SESSION_SECRET: 'too-short' }, dataDir: dir, production: false, log });
    assert.equal(a.length >= 32, true);
    assert.equal(log.warns.length, 0, 'not production: no warning');
    const file = join(dir, 'session-secret');
    assert.match(readFileSync(file, 'utf8').trim(), /^[0-9a-f]{64}$/);
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    const b = loadSecret({ env: {}, dataDir: dir, production: true, log });
    assert.deepEqual(b, a, 'the file is re-read, not replaced');
    assert.equal(log.warns.length, 1);
    assert.match(log.warns[0], /SESSION_SECRET/);

    // An unwritable folder (a path under a file): a random secret in memory, and a warning.
    const blocker = join(dir, 'blocker');
    writeFileSync(blocker, 'x');
    const log2 = recordingLog();
    const c = loadSecret({ env: {}, dataDir: join(blocker, 'data'), production: false, log: log2 });
    assert.equal(c.length >= 32, true);
    assert.equal(log2.warns.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cookies: parseCookies survives garbage; sessionCookie carries HttpOnly, SameSite=Lax, Path=/, Max-Age=15552000 and Secure only when asked', () => {
  assert.deepEqual({ ...parseCookies(undefined) }, {});
  assert.deepEqual({ ...parseCookies('') }, {});
  assert.deepEqual({ ...parseCookies('a=1; b=2; a=3') }, { a: '1', b: '2' }, 'first value wins');
  assert.deepEqual({ ...parseCookies('x=%E0%A4%A; =nokey; flag; y = 2 ;;') }, { x: '%E0%A4%A', y: '2' }, 'a bad escape is kept raw, nothing throws');
  assert.equal(parseCookies('__proto__=1; constructor=2').constructor, '2');
  assert.equal(Object.getPrototypeOf(parseCookies('a=1')), null);

  const plain = sessionCookie('s.1.0.5.abc', false);
  for (const part of ['bl_session=s.1.0.5.abc', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=15552000']) assert.ok(plain.split('; ').includes(part), `${part} in ${plain}`);
  assert.ok(!plain.includes('Secure'));
  assert.ok(sessionCookie('t', true).split('; ').includes('Secure'));
  const cleared = clearSessionCookie(true);
  assert.ok(cleared.startsWith('bl_session=;'));
  for (const part of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0', 'Secure']) assert.ok(cleared.split('; ').includes(part), `${part} in ${cleared}`);
  const ref = refCookie('K7M2QX');
  for (const part of ['bl_ref=K7M2QX', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) assert.ok(ref.split('; ').includes(part), `${part} in ${ref}`);
  assert.ok(!ref.includes('Secure'));
  assert.ok(refCookie('K7M2QX', true).split('; ').includes('Secure'), 'Secure on an https page (review Minor 8)');
});
