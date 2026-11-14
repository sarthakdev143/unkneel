// Support and ads: the Buy Me a Coffee webhook (signed over the raw bytes,
// idempotent by event id, held for an email with no account yet) and the
// rewarded-ad provider interface with its dev provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../server/index.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { BMC, verifyBmcSignature, parseBmcEvent } from '../server/accounts/support.js';
import { createDevAdProvider, createAdSessions } from '../server/accounts/ads.js';
import { WEBHOOK_RATE } from '../server/accounts/http.js';

const DAY = 86400000;
const SECRET = 'whsec_test_only';

async function serve(overrides = {}) {
  const dist = await mkdtemp(join(tmpdir(), 'bl-support-'));
  await writeFile(join(dist, 'index.html'), '<!doctype html>');
  const lines = [];
  const log = { info() {}, warn(m) { lines.push(m); }, error(m) { lines.push(m); } };
  const t = await testAccounts({ bmcSecret: SECRET, log, ...overrides });
  const server = await startServer({ port: 0, quiet: true, distDir: dist, accounts: t.accounts });
  const origin = `http://127.0.0.1:${server.port}`;
  return {
    t, server, origin, lines,
    async close() {
      await server.close();
      await rm(dist, { recursive: true, force: true });
    },
  };
}

/** POST a webhook body exactly as given (a string), signed unless `sign` is false. */
function hook(env, raw, { sign = true, secret = SECRET, header = 'x-signature-sha256' } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (sign) headers[header] = createHmac('sha256', secret).update(raw).digest('hex');
  return fetch(`${env.origin}/api/webhooks/bmc`, { method: 'POST', headers, body: raw });
}

function donation(email, eventId, extra = {}) {
  // Spaces and key order on purpose: the signature is over these exact bytes.
  return `{ "type": "donation.created",  "live_mode": true, "event_id": "${eventId}", "data": { "id": 77, "supporter_email": "${email}", "amount": 5 } ${extra.tail || ''}}`;
}

function credential(t, sub, email) {
  return t.signer.sign({ aud: 'cid', iss: 'https://accounts.google.com', sub, email, email_verified: true, exp: Math.floor(t.clock.now / 1000) + 3600, given_name: 'Sup' });
}

test('bmc: verifyBmcSignature checks the hex HMAC of the raw bytes under the first header present; parseBmcEvent reads both payload shapes', () => {
  const raw = Buffer.from('{"a": 1}');
  const sig = createHmac('sha256', 's').update(raw).digest('hex');
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': sig }, 's'), true);
  assert.equal(verifyBmcSignature(raw, { 'x-bmc-signature': sig }, 's'), true);
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': sig.slice(0, -2) }, 's'), false, 'length mismatch');
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': sig }, 'other'), false);
  assert.equal(verifyBmcSignature(raw, {}, 's'), false);
  assert.equal(verifyBmcSignature(Buffer.from('{"a":1}'), { 'x-signature-sha256': sig }, 's'), false, 'other bytes, same JSON');
  assert.deepEqual(BMC.HEADERS, ['x-signature-sha256', 'x-bmc-signature']);
  assert.equal(BMC.DAYS, 30);
  assert.deepEqual(parseBmcEvent({ type: 'donation.created', live_mode: false, event_id: 'e1', data: { supporter_email: 'A@B.com', id: 9 } }), { eventId: 'e1', type: 'donation.created', email: 'a@b.com', live: false });
  assert.deepEqual(parseBmcEvent({ supporter_email: 'X@Y.com', support_id: 123, support_coffees: 1 }), { eventId: '123', type: 'coffee_purchase', email: 'x@y.com', live: true });
  assert.equal(parseBmcEvent({ type: 'donation.created', data: {} }), null);
  assert.equal(parseBmcEvent(null), null);
  assert.equal(parseBmcEvent([]), null);
});

test('bmc: a correctly signed donation for a known email adds 30 days and the Supporter badge; a bad signature is 401; no secret is 503', async () => {
  const env = await serve();
  try {
    const { profileId } = await env.t.accounts.signInGoogle(credential(env.t, 's1', 'fan@example.com'));
    const before = env.t.store.getProfile(profileId).leanUntil;
    const ok = await hook(env, donation('Fan@Example.com', 'evt-1'));
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, granted: 1 });
    const row = env.t.store.getProfile(profileId);
    assert.equal(row.leanUntil, before + 30 * DAY);
    assert.equal(row.supporter, 1);
    assert.equal(env.t.accounts.profileView({ kind: 'account', profileId, guestId: '' }).supporter, true);
    assert.equal((await hook(env, donation('fan@example.com', 'evt-2'), { secret: 'wrong' })).status, 401);
    assert.equal((await hook(env, donation('fan@example.com', 'evt-3'), { sign: false })).status, 401);
    assert.ok(env.lines.some((l) => /bmc/.test(l) && /x-signature-sha256|headers/.test(l)), 'the rejection names the headers it read');
    assert.ok(env.lines.every((l) => !l.includes('fan@example.com')), 'never the email');
    assert.equal((await hook(env, '{nope')).status, 400);
  } finally {
    await env.close();
  }
  const none = await serve({ bmcSecret: '' });
  try {
    assert.equal((await hook(none, donation('fan@example.com', 'evt-1'))).status, 503);
  } finally {
    await none.close();
  }
});

test('bmc: the same event_id twice grants once', async () => {
  const env = await serve();
  try {
    const { profileId } = await env.t.accounts.signInGoogle(credential(env.t, 's2', 'twice@example.com'));
    const before = env.t.store.getProfile(profileId).leanUntil;
    // A paid grant BMC is told about survives a power cut: its transaction runs with synchronous=FULL.
    const exec = env.t.store.db.exec.bind(env.t.store.db);
    const seen = [];
    env.t.store.db.exec = (sql) => {
      seen.push(sql);
      return exec(sql);
    };
    assert.equal((await hook(env, donation('twice@example.com', 'evt-9'))).status, 200);
    env.t.store.db.exec = exec;
    assert.deepEqual(seen, ['PRAGMA synchronous = FULL', 'BEGIN IMMEDIATE', 'COMMIT', 'PRAGMA synchronous = NORMAL']);
    const again = await hook(env, donation('twice@example.com', 'evt-9'));
    assert.equal(again.status, 200);
    assert.equal((await again.json()).duplicate, true);
    assert.equal(env.t.store.getProfile(profileId).leanUntil, before + 30 * DAY);
  } finally {
    await env.close();
  }
});

test('bmc: an email shared by two accounts gives both the days; refused deliveries log at most once a minute (review Minors 13, 9)', async () => {
  const env = await serve();
  try {
    const one = (await env.t.accounts.signInGoogle(credential(env.t, 'twin-a', 'twin@example.com'))).profileId;
    const two = (await env.t.accounts.signInGoogle(credential(env.t, 'twin-b', 'twin@example.com'))).profileId;
    const before = [one, two].map((id) => env.t.store.getProfile(id).leanUntil);
    assert.equal((await hook(env, donation('twin@example.com', 'evt-twin'))).status, 200);
    assert.deepEqual([one, two].map((id) => env.t.store.getProfile(id).leanUntil), before.map((u) => u + 30 * DAY));
    const refusedBefore = env.lines.filter((l) => /refused/.test(l)).length;
    for (let i = 0; i < 5; i++) assert.equal((await hook(env, donation('x@example.com', `evt-bad-${i}`), { secret: 'wrong' })).status, 401);
    assert.equal(refusedBefore, 0);
    assert.equal(env.lines.filter((l) => /refused/.test(l)).length, 1, 'one line, not five');
  } finally {
    await env.close();
  }
});

test('bmc: the webhook has its own loose rate limit per address (review Minor 9)', async () => {
  const env = await serve();
  try {
    for (let i = 0; i < WEBHOOK_RATE[0]; i++) assert.notEqual((await hook(env, '{}', { sign: false })).status, 429, `delivery ${i + 1}`);
    assert.equal((await hook(env, '{}', { sign: false })).status, 429);
  } finally {
    await env.close();
  }
});

test('bmc: an unknown email is held and granted when that email first signs in with Google', async () => {
  const env = await serve();
  try {
    const held = await hook(env, donation('Later@Example.com', 'evt-20'));
    assert.deepEqual(await held.json(), { ok: true, held: true });
    assert.ok(env.lines.some((l) => /unmatched/.test(l)), 'an unmatched delivery is logged');
    assert.ok(env.lines.every((l) => !/later@example\.com/i.test(l)));
    const { profileId } = await env.t.accounts.signInGoogle(credential(env.t, 's3', 'later@example.com'));
    const row = env.t.store.getProfile(profileId);
    assert.equal(row.leanUntil, env.t.clock.now + 60 * DAY, '30 days of a new account + 30 days of support');
    assert.equal(row.supporter, 1);
    assert.deepEqual(env.t.store.takePendingSupport('later@example.com'), [], 'used up');
    // A second sign-in grants nothing more.
    await env.t.accounts.signInGoogle(credential(env.t, 's3', 'later@example.com'));
    assert.equal(env.t.store.getProfile(profileId).leanUntil, env.t.clock.now + 60 * DAY);
  } finally {
    await env.close();
  }
});

test('bmc: the flat legacy payload is read too; a test event in production is acknowledged without a grant; other types are ignored', async () => {
  const env = await serve({ production: true });
  try {
    const { profileId } = await env.t.accounts.signInGoogle(credential(env.t, 's4', 'flat@example.com'));
    const before = env.t.store.getProfile(profileId).leanUntil;
    const flat = await hook(env, '{"supporter_email":"flat@example.com","support_id":555,"support_coffees":3}');
    assert.deepEqual(await flat.json(), { ok: true, granted: 1 });
    assert.equal(env.t.store.getProfile(profileId).leanUntil, before + 30 * DAY);
    const test = await hook(env, '{"type":"donation.created","live_mode":false,"event_id":"t-1","data":{"supporter_email":"flat@example.com","id":1}}');
    assert.deepEqual(await test.json(), { ok: true, test: true });
    const other = await hook(env, '{"type":"extra_purchase.created","live_mode":true,"event_id":"x-1","data":{"supporter_email":"flat@example.com","id":2}}');
    assert.deepEqual(await other.json(), { ok: true, ignored: true });
    assert.equal(env.t.store.getProfile(profileId).leanUntil, before + 30 * DAY);
    const big = await hook(env, `{"pad":"${'x'.repeat(70 * 1024)}"}`);
    assert.equal(big.status, 413);
  } finally {
    await env.close();
  }
});

test('ads: a guest gets 401; complete before 3000 ms is early; five completions add 30 days once and reset the count to 0; a session id cannot be reused', async () => {
  const env = await serve({ adProvider: createDevAdProvider() });
  try {
    const post = (path, body, cookie) => fetch(`${env.origin}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: env.origin, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body),
    });
    assert.equal(env.t.accounts.config().ads, true);
    const guest = await post('/api/ads/start', {});
    assert.equal(guest.status, 401);
    assert.deepEqual(await guest.json(), { error: 'signin' });
    const signIn = await post('/api/auth/dev', { name: 'Watcher' });
    const cookie = signIn.headers.get('set-cookie').split(';')[0];
    const { profile } = await signIn.json();
    const id = env.t.store.getByGoogle('dev:watcher').id;
    const before = env.t.store.getProfile(id).leanUntil;
    assert.equal(profile.access.ads.needed, 5);
    let last = null;
    for (let i = 1; i <= 5; i++) {
      const s = await (await post('/api/ads/start', {}, cookie)).json();
      assert.equal(s.minMs, 3000);
      if (i === 1) {
        const early = await post('/api/ads/complete', { sessionId: s.sessionId }, cookie);
        assert.equal(early.status, 409);
        assert.deepEqual(await early.json(), { error: 'early' });
      }
      env.t.clock.now += 3000;
      const done = await post('/api/ads/complete', { sessionId: s.sessionId }, cookie);
      assert.equal(done.status, 200, `ad ${i}`);
      last = (await done.json()).profile;
      if (i < 5) assert.equal(last.access.ads.watched, i);
      const reuse = await post('/api/ads/complete', { sessionId: s.sessionId }, cookie);
      assert.equal(reuse.status, 404, 'single use');
    }
    assert.equal(last.access.ads.watched, 0, 'the count resets');
    const row = env.t.store.getProfile(id);
    assert.equal(row.adsWatched, 0);
    assert.equal(row.leanUntil, before + 30 * DAY);
    assert.equal((await post('/api/ads/complete', { sessionId: 'nope' }, cookie)).status, 404);
  } finally {
    await env.close();
  }
});

test('ads: production without AD_PROVIDER has config().ads false and /api/ads/start 404', async () => {
  const env = await serve({ production: true, adProvider: null });
  try {
    assert.equal(env.t.accounts.config().ads, false);
    const res = await fetch(`${env.origin}/api/ads/start`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: env.origin }, body: '{}' });
    assert.equal(res.status, 404);
  } finally {
    await env.close();
  }
  // Ruling A6: dev sign-in and the simulated ads are opt-in (DEV_LOGIN=1), and never in production.
  const dir = await mkdtemp(join(tmpdir(), 'bl-env-'));
  const make = (env) => createAccountsFromEnv({ env: { DATA_DIR: dir, SESSION_SECRET: 'p'.repeat(40), ...env }, dataDir: dir });
  try {
    for (const [env, on] of [
      [{}, false],
      [{ AD_PROVIDER: 'dev' }, false],
      [{ DEV_LOGIN: '1' }, true],
      [{ DEV_LOGIN: '1', AD_PROVIDER: 'dev' }, true],
      [{ NODE_ENV: 'production' }, false],
      [{ NODE_ENV: 'production', DEV_LOGIN: '1', AD_PROVIDER: 'dev' }, false],
      [{ NODE_ENV: ' Production ', DEV_LOGIN: '1' }, false],
    ]) {
      const a = await make(env);
      assert.equal(a.config().ads, on, `ads with ${JSON.stringify(env)}`);
      assert.equal(a.config().dev, on, `dev sign-in with ${JSON.stringify(env)}`);
      a.close();
    }
    const withPage = await make({ BMC_PAGE_URL: 'https://buymeacoffee.com/x' });
    assert.equal(withPage.config().support, 'https://buymeacoffee.com/x');
    withPage.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ad sessions: one open per profile, single use, expire after their ttl', () => {
  const sessions = createAdSessions(createDevAdProvider({ minMs: 1000 }), { ttlMs: 5000 });
  const a = sessions.start(1, 0);
  const b = sessions.start(1, 10);
  assert.notEqual(a.sessionId, b.sessionId);
  assert.equal(sessions.complete(1, a.sessionId, undefined, 2000), 'unknown', 'a newer session replaced it');
  assert.equal(sessions.complete(2, b.sessionId, undefined, 2000), 'unknown', 'another profile');
  assert.equal(sessions.complete(1, b.sessionId, undefined, 500), 'early');
  assert.equal(sessions.complete(1, b.sessionId, undefined, 1010), 'ok');
  assert.equal(sessions.complete(1, b.sessionId, undefined, 1020), 'unknown');
  const c = sessions.start(1, 0);
  assert.equal(sessions.complete(1, c.sessionId, undefined, 6000), 'unknown', 'expired');
});
