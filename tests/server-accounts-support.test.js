// Support: the Buy Me a Coffee webhook (signed over the raw bytes, idempotent by
// event id, held for an email with no account yet). A donation is optional and
// gives only the cosmetic Supporter badge: no days, no access (2026-11-20).
// There are no rewarded ads.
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
import { WEBHOOK_RATE } from '../server/accounts/http.js';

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
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': sig.toUpperCase() }, 's'), true, 'uppercase hex');
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': `sha256=${sig}` }, 's'), true, 'sha256= prefix');
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': ` sha256=${sig.toUpperCase()} ` }, 's'), true, 'prefix, uppercase and whitespace');
  assert.equal(verifyBmcSignature(raw, { 'x-bmc-signature': sig }, 's'), true);
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': sig.slice(0, -2) }, 's'), false, 'length mismatch');
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': sig.slice(0, -1) + (sig.endsWith('0') ? '1' : '0') }, 's'), false, 'forged digest');
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': sig }, 'other'), false);
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': createHmac('sha256', 's').update(raw).digest('base64') }, 's'), false, 'base64 is not BMC\'s hex scheme');
  assert.equal(verifyBmcSignature(raw, {}, 's'), false);
  assert.equal(verifyBmcSignature(raw, { 'x-signature-sha256': sig }, ''), false, 'no secret');
  assert.equal(verifyBmcSignature(Buffer.from('{"a":1}'), { 'x-signature-sha256': sig }, 's'), false, 'other bytes, same JSON');
  assert.equal(verifyBmcSignature(Buffer.from('{"a":1}'), { 'x-signature-sha256': sig.toUpperCase() }, 's'), false, 'tampered body, uppercase');
  assert.deepEqual(BMC.HEADERS, ['x-signature-sha256', 'x-bmc-signature']);
  assert.equal('DAYS' in BMC, false, 'a donation adds no days');
  assert.deepEqual(parseBmcEvent({ type: 'donation.created', live_mode: false, event_id: 'e1', data: { supporter_email: 'A@B.com', id: 9 } }), { eventId: 'e1', type: 'donation.created', email: 'a@b.com', live: false });
  assert.deepEqual(parseBmcEvent({ supporter_email: 'X@Y.com', support_id: 123, support_coffees: 1 }), { eventId: '123', type: 'coffee_purchase', email: 'x@y.com', live: true });
  assert.equal(parseBmcEvent({ type: 'donation.created', data: {} }), null);
  assert.equal(parseBmcEvent(null), null);
  assert.equal(parseBmcEvent([]), null);
});

test('bmc: a correctly signed donation for a known email gives the Supporter badge and nothing else; a bad signature is 401; no secret is 503', async () => {
  const env = await serve();
  try {
    const { profileId } = await env.t.accounts.signInGoogle(credential(env.t, 's1', 'fan@example.com'));
    const before = env.t.store.getProfile(profileId).leanUntil;
    const ok = await hook(env, donation('Fan@Example.com', 'evt-1'));
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, granted: 1 });
    const row = env.t.store.getProfile(profileId);
    assert.equal(row.leanUntil, before, 'no days');
    assert.equal(row.supporter, 1);
    assert.equal(env.t.store.db.prepare('SELECT COUNT(*) AS n FROM grants').get().n, 0, 'no grant row');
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

test('bmc: the same event_id twice is acknowledged once and changes nothing more', async () => {
  const env = await serve();
  try {
    const { profileId } = await env.t.accounts.signInGoogle(credential(env.t, 's2', 'twice@example.com'));
    const before = env.t.store.getProfile(profileId).leanUntil;
    // A donation BMC is told about survives a power cut: its transaction runs with synchronous=FULL.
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
    assert.equal(env.t.store.getProfile(profileId).leanUntil, before);
    assert.equal(env.t.store.getProfile(profileId).supporter, 1);
  } finally {
    await env.close();
  }
});

test('bmc: an email shared by two accounts gives both the badge; refused deliveries log at most once a minute (review Minors 13, 9)', async () => {
  const env = await serve();
  try {
    const one = (await env.t.accounts.signInGoogle(credential(env.t, 'twin-a', 'twin@example.com'))).profileId;
    const two = (await env.t.accounts.signInGoogle(credential(env.t, 'twin-b', 'twin@example.com'))).profileId;
    const before = [one, two].map((id) => env.t.store.getProfile(id).leanUntil);
    assert.equal((await hook(env, donation('twin@example.com', 'evt-twin'))).status, 200);
    assert.deepEqual([one, two].map((id) => env.t.store.getProfile(id).leanUntil), before, 'no days');
    assert.deepEqual([one, two].map((id) => env.t.store.getProfile(id).supporter), [1, 1]);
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

test('bmc: an unknown email is held and gives the badge when that email first signs in with Google', async () => {
  const env = await serve();
  try {
    const held = await hook(env, donation('Later@Example.com', 'evt-20'));
    assert.deepEqual(await held.json(), { ok: true, held: true });
    assert.ok(env.lines.some((l) => /unmatched/.test(l)), 'an unmatched delivery is logged');
    assert.ok(env.lines.every((l) => !/later@example\.com/i.test(l)));
    const { profileId } = await env.t.accounts.signInGoogle(credential(env.t, 's3', 'later@example.com'));
    const row = env.t.store.getProfile(profileId);
    assert.equal(row.leanUntil, 0, 'no days, for the account or the donation');
    assert.equal(row.supporter, 1);
    assert.deepEqual(env.t.store.takePendingSupport('later@example.com'), [], 'used up');
    // A second sign-in changes nothing.
    await env.t.accounts.signInGoogle(credential(env.t, 's3', 'later@example.com'));
    assert.equal(env.t.store.getProfile(profileId).leanUntil, 0);
    assert.equal(env.t.store.getProfile(profileId).supporter, 1);
  } finally {
    await env.close();
  }
});

test('bmc: the flat legacy payload is read too; a test event in production is acknowledged without the badge; other types are ignored', async () => {
  const env = await serve({ production: true });
  try {
    const { profileId } = await env.t.accounts.signInGoogle(credential(env.t, 's4', 'flat@example.com'));
    const before = env.t.store.getProfile(profileId).leanUntil;
    const flat = await hook(env, '{"supporter_email":"flat@example.com","support_id":555,"support_coffees":3}');
    assert.deepEqual(await flat.json(), { ok: true, granted: 1 });
    assert.equal(env.t.store.getProfile(profileId).supporter, 1);
    assert.equal(env.t.store.getProfile(profileId).leanUntil, before);
    const test = await hook(env, '{"type":"donation.created","live_mode":false,"event_id":"t-1","data":{"supporter_email":"flat@example.com","id":1}}');
    assert.deepEqual(await test.json(), { ok: true, test: true });
    const other = await hook(env, '{"type":"extra_purchase.created","live_mode":true,"event_id":"x-1","data":{"supporter_email":"flat@example.com","id":2}}');
    assert.deepEqual(await other.json(), { ok: true, ignored: true });
    assert.equal(env.t.store.getProfile(profileId).leanUntil, before);
    const big = await hook(env, `{"pad":"${'x'.repeat(70 * 1024)}"}`);
    assert.equal(big.status, 413);
  } finally {
    await env.close();
  }
});

test('no rewarded ads: /api/ads/* is a plain 404 with dev sign-in on, and the config has no ads; dev sign-in stays opt-in (ruling A6)', async () => {
  const env = await serve();
  try {
    assert.deepEqual(Object.keys(env.t.accounts.config()).sort(), ['dev', 'google', 'support']);
    for (const path of ['/api/ads/start', '/api/ads/complete']) {
      const res = await fetch(`${env.origin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: env.origin }, body: '{}' });
      assert.equal(res.status, 404, path);
      assert.deepEqual(await res.json(), { error: 'not found' });
    }
  } finally {
    await env.close();
  }
  const dir = await mkdtemp(join(tmpdir(), 'bl-env-'));
  const make = (env) => createAccountsFromEnv({ env: { DATA_DIR: dir, SESSION_SECRET: 'p'.repeat(40), ...env }, dataDir: dir });
  try {
    for (const [env, on] of [
      [{}, false],
      [{ AD_PROVIDER: 'dev' }, false],
      // Unset NODE_ENV is production: DEV_LOGIN alone no longer opens dev sign-in.
      [{ DEV_LOGIN: '1' }, false],
      [{ NODE_ENV: 'production' }, false],
      [{ NODE_ENV: 'production', DEV_LOGIN: '1' }, false],
      [{ NODE_ENV: ' Production ', DEV_LOGIN: '1' }, false],
      [{ NODE_ENV: 'development', DEV_LOGIN: '1' }, true],
      [{ NODE_ENV: ' Development ', DEV_LOGIN: '1' }, true],
      [{ NODE_ENV: 'development' }, false],
    ]) {
      const a = await make(env);
      assert.equal(a.config().dev, on, `dev sign-in with ${JSON.stringify(env)}`);
      assert.equal('ads' in a.config(), false);
      a.close();
    }
    // The link promises a Supporter badge, so it shows only when one can be granted: the webhook
    // that grants it and Google sign-in (the badge goes on an account) are both set up.
    for (const [env, shown] of [
      [{ BMC_PAGE_URL: 'https://buymeacoffee.com/x' }, false],
      [{ BMC_PAGE_URL: 'https://buymeacoffee.com/x', BMC_WEBHOOK_SECRET: 'w'.repeat(24) }, false],
      [{ BMC_PAGE_URL: 'https://buymeacoffee.com/x', GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com' }, false],
      [{ BMC_PAGE_URL: 'https://buymeacoffee.com/x', BMC_WEBHOOK_SECRET: 'w'.repeat(24), GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com' }, true],
    ]) {
      const a = await make(env);
      assert.equal(a.config().support, shown ? 'https://buymeacoffee.com/x' : '', `support link with ${Object.keys(env).join(', ')}`);
      a.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
