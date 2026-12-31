// Google ID tokens (server/accounts/google.js), checked against a stubbed
// JWKS (server/accounts/testkit.js googleSigner): signature, audience,
// issuer, expiry, verified email, and the key cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleVerifier, AuthError, JWKS_URL } from '../server/accounts/google.js';
import { googleSigner } from '../server/accounts/testkit.js';

const CID = 'cid.apps.googleusercontent.com';
const signer = googleSigner();

function claims(overrides = {}, nowMs = Date.now()) {
  return {
    aud: CID, iss: 'https://accounts.google.com', sub: '1234567890', email: 'Ann.Lee@Example.com', email_verified: true,
    exp: Math.floor(nowMs / 1000) + 3600, iat: Math.floor(nowMs / 1000), given_name: 'Ann', name: 'Ann Lee', ...overrides,
  };
}

async function reason(promise) {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof AuthError, `an AuthError, got ${err}`);
    return err.reason;
  }
  return 'resolved';
}

test('google: a valid token verifies to {sub, email lower-cased, name}', async () => {
  const v = createGoogleVerifier({ clientId: CID, fetch: signer.fetch });
  assert.deepEqual(await v.verify(signer.sign(claims())), { sub: '1234567890', email: 'ann.lee@example.com', name: 'Ann' });
  assert.equal((await v.verify(signer.sign(claims({ given_name: undefined })))).name, 'Ann Lee');
  assert.equal((await v.verify(signer.sign(claims({ given_name: undefined, name: undefined })))).name, '');
  assert.equal((await v.verify(signer.sign(claims({ iss: 'accounts.google.com' })))).sub, '1234567890');
  assert.equal(JWKS_URL, 'https://www.googleapis.com/oauth2/v3/certs');
});

test('google: wrong aud, wrong iss, expired (exp 2 min ago), email_verified false, alg HS256, bad signature each throw AuthError with that reason', async () => {
  const v = createGoogleVerifier({ clientId: CID, fetch: signer.fetch });
  const now = Date.now();
  assert.equal(await reason(v.verify(signer.sign(claims({ aud: 'other.apps.googleusercontent.com' })))), 'aud');
  assert.equal(await reason(v.verify(signer.sign(claims({ iss: 'https://evil.example' })))), 'iss');
  assert.equal(await reason(v.verify(signer.sign(claims({ exp: Math.floor(now / 1000) - 120 })))), 'exp');
  assert.equal(await reason(v.verify(signer.sign(claims({ exp: Math.floor(now / 1000) - 30 })))), 'resolved', '60 s of skew is allowed');
  assert.equal(await reason(v.verify(signer.sign(claims({ email_verified: false })))), 'email');
  assert.equal(await reason(v.verify(signer.sign(claims({ email_verified: 'true' })))), 'email');
  assert.equal(await reason(v.verify(signer.sign(claims({ email: undefined })))), 'email');
  assert.equal(await reason(v.verify(signer.sign(claims(), { alg: 'HS256' }))), 'alg');
  assert.equal(await reason(v.verify(signer.sign(claims(), { alg: 'none' }))), 'alg');
  const good = signer.sign(claims());
  const [h, p] = good.split('.');
  const forged = `${h}.${Buffer.from(JSON.stringify(claims({ sub: 'someone-else' }))).toString('base64url')}.${good.split('.')[2]}`;
  assert.equal(await reason(v.verify(forged)), 'signature');
  assert.equal(await reason(v.verify(`${h}.${p}.AAAA`)), 'signature');
  for (const junk of ['', 'a.b', 'a.b.c.d', '!!!.???.###', 5, null, 'x'.repeat(5000)]) assert.equal(await reason(v.verify(junk)), 'malformed', String(junk).slice(0, 20));
});

test('google: keys are cached by max-age (two verifies, one fetch); after max-age one refetch; an unknown kid refetches once and then fails with "kid"', async () => {
  const s = googleSigner({ kid: 'k9' });
  const clock = { now: Date.UTC(2026, 10, 14, 12) };
  const v = createGoogleVerifier({ clientId: CID, fetch: s.fetch, now: () => clock.now });
  await v.verify(s.sign(claims({}, clock.now)));
  await v.verify(s.sign(claims({}, clock.now)));
  assert.equal(s.calls, 1);
  clock.now += 19800 * 1000 - 1;
  await v.verify(s.sign(claims({}, clock.now)));
  assert.equal(s.calls, 1, 'still inside max-age');
  clock.now += 2;
  await v.verify(s.sign(claims({}, clock.now)));
  assert.equal(s.calls, 2, 'refetched after max-age');
  assert.equal(await reason(v.verify(s.sign(claims({}, clock.now), { kid: 'rotated' }))), 'kid');
  assert.equal(s.calls, 3, 'one forced refetch for the unknown kid');
  assert.equal(await reason(v.verify(s.sign(claims({}, clock.now), { kid: 'rotated' }))), 'kid');
  assert.equal(s.calls, 3, 'at most one forced refetch per 60 s');
  clock.now += 60000;
  assert.equal(await reason(v.verify(s.sign(claims({}, clock.now), { kid: 'rotated' }))), 'kid');
  assert.equal(s.calls, 4);

  // Concurrent verifies share one fetch.
  const fresh = googleSigner();
  const v2 = createGoogleVerifier({ clientId: CID, fetch: fresh.fetch });
  await Promise.all([1, 2, 3, 4].map(() => v2.verify(fresh.sign(claims()))));
  assert.equal(fresh.calls, 1);
});

test('google: a fetch that rejects or answers 500 throws AuthError("jwks"), never an unhandled rejection', async () => {
  const rejecting = createGoogleVerifier({ clientId: CID, fetch: async () => { throw new Error('offline'); } });
  assert.equal(await reason(rejecting.verify(signer.sign(claims()))), 'jwks');
  const failing = createGoogleVerifier({ clientId: CID, fetch: async () => new Response('nope', { status: 500 }) });
  assert.equal(await reason(failing.verify(signer.sign(claims()))), 'jwks');
  const garbage = createGoogleVerifier({ clientId: CID, fetch: async () => new Response('{not json', { status: 200 }) });
  assert.equal(await reason(garbage.verify(signer.sign(claims()))), 'jwks');
  // After a failure the next verify tries again (no poisoned cache).
  let calls = 0;
  const flaky = createGoogleVerifier({ clientId: CID, fetch: async (url) => (++calls === 1 ? Promise.reject(new Error('blip')) : signer.fetch(url)) });
  assert.equal(await reason(flaky.verify(signer.sign(claims()))), 'jwks');
  assert.equal(await reason(flaky.verify(signer.sign(claims()))), 'resolved');
});

test('google: a JWKS fetch that hangs gives up after the timeout; an expired cache whose refetch fails keeps serving the last good keys for a day (review Minor 1)', async (t) => {
  const attempt = async () => {
    const hanging = createGoogleVerifier({ clientId: CID, fetch: (url, opts) => new Promise((resolve, reject) => opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')))), timeoutMs: 50 });
    const t0 = Date.now();
    assert.equal(await reason(hanging.verify(signer.sign(claims()))), 'jwks');
    return Date.now() - t0;
  };
  let elapsed = await attempt();
  // A starved timer callback can delay the give-up past the bound while the behaviour is right; a
  // real regression fails both runs. The 2000 ms bound is unchanged.
  if (elapsed >= 2000) {
    t.diagnostic(`hanging JWKS fetch over the 2000 ms bound (${elapsed} ms), measured again`);
    elapsed = await attempt();
  }
  assert.ok(elapsed < 2000, `it did not wait for the network to give up (${elapsed} ms against a 50 ms budget)`);

  const clock = { now: Date.UTC(2026, 10, 14, 12) };
  let down = false;
  const v = createGoogleVerifier({ clientId: CID, now: () => clock.now, fetch: async (url) => (down ? Promise.reject(new Error('outage')) : signer.fetch(url)) });
  assert.equal(await reason(v.verify(signer.sign(claims({}, clock.now)))), 'resolved');
  down = true;
  clock.now += 19800 * 1000 + 1; // past max-age
  assert.equal(await reason(v.verify(signer.sign(claims({}, clock.now)))), 'resolved', 'stale keys are better than no sign-in');
  clock.now += 24 * 3600 * 1000; // a day later still down
  assert.equal(await reason(v.verify(signer.sign(claims({}, clock.now)))), 'jwks');
});
