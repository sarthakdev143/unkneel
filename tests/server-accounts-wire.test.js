// Accounts on the real server: the guest token on hello, the httpOnly session
// cookie on the WebSocket upgrade (Origin-checked), the HTTP sign-in routes,
// and the in-place rebind of a signed-in guest's live sockets.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import { sameOrigin, secureRequest, parseProxyTrust, isPublicDnsName } from '../server/address.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { createGoogleVerifier } from '../server/accounts/google.js';
import { SESSION_MAX_AGE_S } from '../server/accounts/tokens.js';
import { PROTOCOL_VERSION, C2S, S2C, encode, decode, createSnapshotReader } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';

let dist;
let main; // { server, t }

async function serve(accountsOverrides = {}) {
  const t = await testAccounts(accountsOverrides);
  const server = await startServer({ port: 0, quiet: true, distDir: dist, accounts: t.accounts });
  return { server, t, origin: `http://127.0.0.1:${server.port}` };
}

before(async () => {
  dist = await mkdtemp(join(tmpdir(), 'bl-wire-'));
  await writeFile(join(dist, 'index.html'), '<!doctype html><title>x</title>');
  main = await serve();
});

after(async () => {
  await main.server.close();
  await rm(dist, { recursive: true, force: true });
});

/** A socket that says hello (with `guest`) and collects what comes back. */
async function connect(env, { guest, origin = env.origin, cookie } = {}) {
  const headers = {};
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  const ws = new WebSocket(`ws://127.0.0.1:${env.server.port}/ws`, { headers });
  const inbox = [];
  const waiters = [];
  const c = {
    ws,
    closed: false,
    all: [],
    next(type, ms = 5000) {
      const i = inbox.findIndex((m) => m.t === type);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), ms);
        waiters.push({ type, resolve: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
    send(type, fields) {
      ws.send(encode(type, fields));
    },
  };
  const reader = createSnapshotReader();
  ws.on('message', (data) => {
    const msg = decode(data, reader);
    c.all.push(msg && msg.t);
    const i = waiters.findIndex((w) => w.type === msg.t);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  });
  ws.on('close', () => {
    c.closed = true;
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID, ...(guest ? { guest } : {}) }));
  c.welcome = await c.next(S2C.WELCOME);
  c.profile = (await c.next(S2C.PROFILE)).profile;
  return c;
}

function post(env, path, body, { origin = env.origin, type = 'application/json', cookie, raw } = {}) {
  const headers = { 'Content-Type': type };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  return fetch(`http://127.0.0.1:${env.server.port}${path}`, { method: 'POST', headers, body: raw ?? JSON.stringify(body), redirect: 'manual' });
}

function credential(env, claims = {}) {
  return env.t.signer.sign({
    aud: 'cid', iss: 'https://accounts.google.com', sub: '42', email: 'Ann@Example.com', email_verified: true,
    exp: Math.floor(env.t.clock.now / 1000) + 3600, given_name: 'Ann', ...claims,
  });
}

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const close = (...cs) => cs.forEach((c) => c.ws.close());

test('wire: a hello without a guest token gets welcome.guestToken and welcome.accounts, then a guest profile', async () => {
  const c = await connect(main);
  assert.match(c.welcome.guestToken, /^g\.[0-9a-f]{32}\./);
  assert.deepEqual(c.welcome.accounts, { google: 'cid', dev: true, support: '' });
  assert.equal(c.profile.kind, 'guest');
  assert.equal(c.profile.level, 1);
  assert.equal(c.profile.degraded, false);
  close(c);
});

test('wire: the same token on a second socket binds the same guest; a tampered one gets a new token', async () => {
  const a = await connect(main);
  const b = await connect(main, { guest: a.welcome.guestToken });
  assert.equal(b.welcome.guestToken, undefined, 'a known guest gets no new token');
  assert.equal(main.t.store.getByGuest(a.welcome.guestToken.split('.')[1]), null, 'a hello writes no guest row (I1)');
  assert.deepEqual(b.profile.challenges, a.profile.challenges, 'the same guest: the same challenge draw');
  const tampered = `${a.welcome.guestToken.slice(0, -1)}${a.welcome.guestToken.endsWith('A') ? 'B' : 'A'}`;
  const c = await connect(main, { guest: tampered });
  assert.ok(c.welcome.guestToken);
  assert.notEqual(c.welcome.guestToken, a.welcome.guestToken);
  const junk = await connect(main, { guest: 'x'.repeat(150) });
  assert.ok(junk.welcome.guestToken);
  close(a, b, c, junk);
});

test('wire: Google sign-in over HTTP sets an httpOnly SameSite=Lax cookie and rebinds every live socket of that guest in place', async () => {
  const env = await serve();
  try {
    const a = await connect(env);
    const token = a.welcome.guestToken;
    const b = await connect(env, { guest: token });
    a.send(C2S.QUICK_PLAY, { name: 'Ann' });
    const room = await a.next(S2C.ROOM_STATE);
    const playerId = room.you;
    await a.next(S2C.MATCH_START);
    a.send(C2S.LOADED);
    const res = await post(env, '/api/auth/google', { credential: credential(env), guest: token });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.profile.kind, 'account');
    assert.equal(body.merged, 0);
    assert.equal(body.mergeCapped, false, 'the reply says whether the guest was merged (GUEST_MERGE_CAP)');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /^bl_session=s\./);
    for (const part of ['HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(cookie.includes(part), cookie);
    assert.ok(!cookie.includes('Secure'), 'plain http: no Secure flag');
    for (const c of [a, b]) {
      let p = (await c.next(S2C.PROFILE)).profile;
      while (p.kind !== 'account') p = (await c.next(S2C.PROFILE)).profile;
      assert.equal(p.kind, 'account');
      assert.equal(p.name, 'Ann');
    }
    // Still in the room, same player, still playing.
    const conn = env.t.accounts.connectionsOf(env.t.store.getByGoogle('42').id).find((x) => x.playerId);
    assert.equal(conn.playerId, playerId);
    const snapsBefore = a.all.filter((t) => t === S2C.SNAPSHOT).length;
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(a.all.filter((t) => t === S2C.SNAPSHOT).length > snapsBefore, 'snapshots keep coming');
    assert.ok(!a.all.includes(S2C.KICKED) && !a.closed && !b.closed);
    close(a, b);
  } finally {
    await env.server.close();
  }
});

test('wire: the session cookie on the upgrade binds the account; with Origin http://evil.example the cookie is ignored and the socket plays as a guest', async () => {
  const res = await post(main, '/api/auth/dev', { name: 'Rook' });
  assert.equal(res.status, 200);
  const cookie = cookieOf(res);
  const own = await connect(main, { cookie });
  assert.equal(own.profile.kind, 'account');
  assert.equal(own.profile.name, 'Rook');
  const evil = await connect(main, { cookie, origin: 'http://evil.example' });
  assert.equal(evil.profile.kind, 'guest');
  const none = await connect(main, { cookie, origin: null });
  assert.equal(none.profile.kind, 'account', 'no Origin header (not a browser page): the cookie counts');
  close(own, evil, none);
});

test('wire: POST /api/auth/google from another Origin is 403; text/plain is 415; 17 KiB is 413; 31 in a minute is 429', async () => {
  const env = await serve();
  try {
    assert.equal((await post(env, '/api/auth/google', { credential: 'x' }, { origin: 'http://evil.example' })).status, 403);
    assert.equal((await post(env, '/api/auth/google', { credential: 'x' }, { origin: null })).status, 403, 'an Origin header is required');
    assert.equal((await post(env, '/api/auth/google', { credential: 'x' }, { type: 'text/plain' })).status, 415);
    assert.equal((await post(env, '/api/auth/google', null, { raw: JSON.stringify({ credential: 'x'.repeat(17 * 1024) }) })).status, 413);
    assert.equal((await post(env, '/api/auth/google', null, { raw: '{nope' })).status, 400);
    const bad = await post(env, '/api/auth/google', { credential: 'not.a.jwt' });
    assert.equal(bad.status, 401);
    assert.deepEqual(await bad.json(), { error: 'malformed' });
    assert.equal(bad.headers.get('cache-control'), 'no-store');
    assert.equal((await post(env, '/api/auth/google', { credential: 5 })).status, 400);
    assert.equal((await fetch(`http://127.0.0.1:${env.server.port}/api/nothing`)).status, 404);
  } finally {
    await env.server.close();
  }
  const fresh = await serve();
  try {
    for (let i = 0; i < 30; i++) assert.equal((await post(fresh, '/api/auth/google', { credential: 'not.a.jwt' })).status, 401, `request ${i + 1}`);
    const limited = await post(fresh, '/api/auth/google', { credential: 'not.a.jwt' });
    assert.equal(limited.status, 429);
  } finally {
    await fresh.server.close();
  }
});

test('wire: Google unreachable (the JWKS cannot be fetched) is 503, not 401: the credential was not the problem (review Minor 1)', async () => {
  const env = await serve({ google: createGoogleVerifier({ clientId: 'cid', fetch: async () => { throw new Error('offline'); } }) });
  try {
    const res = await post(env, '/api/auth/google', { credential: credential(env) });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'jwks' });
  } finally {
    await env.server.close();
  }
});

test('sameOrigin: Vite dev (Host localhost:5173, Origin http://localhost:5173) passes; an untrusted TLS proxy (Host play.example.com, Origin https://play.example.com, no TRUST_PROXY) passes and secureRequest is true; a trusted proxy with X-Forwarded-Host and X-Forwarded-Proto https passes; Origin https://evil.example fails', () => {
  const req = (headers, peer = '127.0.0.1') => ({ headers, socket: { remoteAddress: peer } });
  const none = parseProxyTrust('');
  const trusted = parseProxyTrust('1');
  const vite = req({ host: 'localhost:5173', origin: 'http://localhost:5173' });
  assert.equal(sameOrigin(vite, none), true);
  assert.equal(secureRequest(vite, none), false);
  const tls = req({ host: 'play.example.com', origin: 'https://play.example.com' }, '10.0.0.9');
  assert.equal(sameOrigin(tls, none), true);
  assert.equal(secureRequest(tls, none), true);
  const proxied = req({ host: '127.0.0.1:3000', origin: 'https://play.example.com', 'x-forwarded-host': 'play.example.com', 'x-forwarded-proto': 'https' });
  assert.equal(sameOrigin(proxied, trusted), true);
  assert.equal(secureRequest(proxied, trusted), true);
  assert.equal(sameOrigin(req({ host: 'play.example.com', origin: 'https://evil.example' }), none), false);
  assert.equal(sameOrigin(req({ host: 'play.example.com', origin: 'https://play.example.com.evil.example' }), none), false);
  assert.equal(sameOrigin(req({ host: 'play.example.com', origin: 'null' }), none), false);
  assert.equal(sameOrigin(req({ host: 'play.example.com:80', origin: 'http://play.example.com' }), none), true, 'a default port is the same host');
  assert.equal(sameOrigin(req({ host: 'play.example.com' }), none), true, 'no Origin header');
  assert.equal(sameOrigin(req({ origin: 'http://play.example.com' }), none), false, 'no Host to compare with');
});

test('isPublicDnsName: a public DNS host is one; loopback, LAN, single-label and IP hosts are not (CRITIQUE 15.5)', () => {
  for (const host of ['unkneel.pages.dev', 'play.example.com', 'play.example.com:8443', 'EXAMPLE.COM']) {
    assert.equal(isPublicDnsName(host), true, host);
  }
  for (const host of ['localhost', 'localhost:3000', '127.0.0.1:3000', '192.168.1.5', '10.0.0.9:3000', '[::1]:3000', 'myhost', 'game.local', 'router.lan', 'nas.internal', '']) {
    assert.equal(isPublicDnsName(host), false, host || '(empty)');
  }
});

test('wire: /api/auth/dev is 404 when production, and when dev login is not switched on (A6)', async () => {
  for (const overrides of [{ production: true, devLogin: true }, { devLogin: false }]) {
    const env = await serve(overrides);
    try {
      assert.equal((await post(env, '/api/auth/dev', { name: 'Rook' })).status, 404, JSON.stringify(overrides));
      const c = await connect(env);
      assert.equal(c.welcome.accounts.dev, false);
      close(c);
    } finally {
      await env.server.close();
    }
  }
});

test('wire: logout clears the cookie and a reconnect with the old cookie is a guest', async () => {
  const res = await post(main, '/api/auth/dev', { name: 'Vik' });
  const cookie = cookieOf(res);
  const signedIn = await connect(main, { cookie });
  assert.equal(signedIn.profile.kind, 'account');
  const out = await post(main, '/api/auth/logout', {}, { cookie });
  assert.equal(out.status, 204);
  const cleared = out.headers.get('set-cookie');
  assert.match(cleared, /^bl_session=;/);
  assert.ok(cleared.includes('Max-Age=0'));
  const afterwards = await connect(main, { cookie });
  assert.equal(afterwards.profile.kind, 'guest');
  assert.equal((await post(main, '/api/auth/logout', {})).status, 204, 'logging out twice is fine');
  close(signedIn, afterwards);
});

test('wire: a tampered session cookie signature names no account (sessionFromCookie 0, export 401)', async () => {
  const env = await serve();
  try {
    const res = await post(env, '/api/auth/dev', { name: 'Tamper' });
    assert.equal(res.status, 200);
    const cookie = cookieOf(res);
    const id = env.t.accounts.sessionFromCookie(cookie);
    assert.ok(id > 0);
    const token = cookie.slice('bl_session='.length);
    const last = token[token.length - 1];
    const tampered = `bl_session=${token.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`;
    assert.equal(env.t.accounts.sessionFromCookie(tampered), 0);
    const out = await post(env, '/api/auth/export', {}, { cookie: tampered });
    assert.equal(out.status, 401);
    assert.deepEqual(await out.json(), { error: 'session' });
    assert.equal(env.t.accounts.sessionFromCookie(cookie), id, 'the untampered cookie still works');
  } finally {
    await env.server.close();
  }
});

test('wire: a session cookie past the 180-day TTL names no account, and a fresh sign-in still works', async () => {
  const env = await serve();
  try {
    const res = await post(env, '/api/auth/dev', { name: 'Old' });
    assert.equal(res.status, 200);
    const cookie = cookieOf(res);
    const id = env.t.store.getByGoogle('dev:old').id;
    assert.equal(env.t.accounts.sessionFromCookie(cookie), id);
    env.t.clock.now += (SESSION_MAX_AGE_S + 1) * 1000;
    assert.equal(env.t.accounts.sessionFromCookie(cookie), 0);
    const out = await post(env, '/api/auth/export', {}, { cookie });
    assert.equal(out.status, 401);
    assert.deepEqual(await out.json(), { error: 'session' });
    const fresh = await post(env, '/api/auth/dev', { name: 'Old' });
    assert.equal(fresh.status, 200);
    assert.equal(env.t.accounts.sessionFromCookie(cookieOf(fresh)), id);
  } finally {
    await env.server.close();
  }
});

test('wire: logout bumps the session epoch so the old cookie fails and a fresh login works', async () => {
  const env = await serve();
  try {
    const res = await post(env, '/api/auth/dev', { name: 'Epoch' });
    assert.equal(res.status, 200);
    const cookie = cookieOf(res);
    const id = env.t.store.getByGoogle('dev:epoch').id;
    const epochBefore = env.t.store.getProfile(id).sessionEpoch;
    assert.equal(env.t.accounts.sessionFromCookie(cookie), id);
    const out = await post(env, '/api/auth/logout', {}, { cookie });
    assert.equal(out.status, 204);
    assert.equal(env.t.store.getProfile(id).sessionEpoch, epochBefore + 1);
    assert.equal(env.t.accounts.sessionFromCookie(cookie), 0);
    assert.equal((await post(env, '/api/auth/export', {}, { cookie })).status, 401);
    const fresh = await post(env, '/api/auth/dev', { name: 'Epoch' });
    assert.equal(fresh.status, 200);
    const freshCookie = cookieOf(fresh);
    assert.notEqual(freshCookie, cookie);
    assert.equal(env.t.accounts.sessionFromCookie(freshCookie), id);
    assert.equal((await post(env, '/api/auth/export', {}, { cookie: freshCookie })).status, 200);
  } finally {
    await env.server.close();
  }
});

test('wire: every guarded auth POST refuses a missing Origin (403), a foreign Origin (403) and a non-JSON body (415)', async () => {
  const env = await serve();
  try {
    const routes = ['/api/auth/google', '/api/auth/dev', '/api/auth/logout', '/api/auth/delete', '/api/auth/export'];
    for (const path of routes) {
      const none = await post(env, path, {}, { origin: null });
      assert.equal(none.status, 403, `${path} no Origin`);
      assert.deepEqual(await none.json(), { error: 'origin' });
      const foreign = await post(env, path, {}, { origin: 'http://evil.example' });
      assert.equal(foreign.status, 403, `${path} foreign Origin`);
      assert.deepEqual(await foreign.json(), { error: 'origin' });
      const plain = await post(env, path, {}, { type: 'text/plain' });
      assert.equal(plain.status, 415, `${path} text/plain`);
      assert.deepEqual(await plain.json(), { error: 'json' });
    }
  } finally {
    await env.server.close();
  }
});

test('wire: delete without confirm is 400 fields; export and delete without any identity are 401 session', async () => {
  const env = await serve();
  try {
    const noIdExport = await post(env, '/api/auth/export', {});
    assert.equal(noIdExport.status, 401);
    assert.deepEqual(await noIdExport.json(), { error: 'session' });
    const noIdDelete = await post(env, '/api/auth/delete', { confirm: true });
    assert.equal(noIdDelete.status, 401);
    assert.deepEqual(await noIdDelete.json(), { error: 'session' });
    const res = await post(env, '/api/auth/dev', { name: 'Confirm' });
    assert.equal(res.status, 200);
    const cookie = cookieOf(res);
    const id = env.t.store.getByGoogle('dev:confirm').id;
    const noConfirm = await post(env, '/api/auth/delete', {}, { cookie });
    assert.equal(noConfirm.status, 400);
    assert.deepEqual(await noConfirm.json(), { error: 'fields' });
    assert.ok(env.t.store.getProfile(id), 'the account remains without confirm');
  } finally {
    await env.server.close();
  }
});

test('store down: with accounts built on store null the welcome arrives, profile.degraded is true and a quickPlay match starts', async () => {
  const env = await serve({ store: null });
  try {
    const c = await connect(env);
    assert.ok(c.welcome.guestToken);
    assert.equal(c.profile.degraded, true);
    assert.equal('access' in c.profile, false);
    c.send(C2S.QUICK_PLAY, { name: 'Solo' });
    const start = await c.next(S2C.MATCH_START);
    assert.ok(start.match.matchId > 0);
    assert.equal((await post(env, '/api/auth/google', { credential: credential(env) })).status, 503);
    close(c);
  } finally {
    await env.server.close();
  }
});
