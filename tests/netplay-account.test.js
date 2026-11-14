// The account mirror in netplay (client/src/game/account.js, CONTRACT 9.3):
// profile / progress / challenge messages -> getters and bus events, the
// sign-in / dev-login / ads calls (same-origin fetch) and the socket intents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAccount, REQUEST_TIMEOUT_MS } from '../client/src/game/account.js';
import { createNet } from '../client/src/net/index.js';
import { createEventBus, EV } from '../shared/events.js';
import { S2C, C2S, decode, encode, PROTOCOL_VERSION } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';

const CONFIG = Object.freeze({ google: 'client.apps.googleusercontent.com', dev: true, support: '', ads: true, adsNeeded: 5, referralBlock: 3 });
const LOADOUT = Object.freeze({ primary: 'kr7', secondary: 'p9', tactical: 'flash' });

const guestProfile = (extra = {}) => ({ kind: 'guest', name: 'Vik', xp: 900, level: 2, into: 100, need: 920, heldXp: 0, ...extra });
const accountProfile = (extra = {}) => ({ ...guestProfile(), kind: 'account', ...extra });

/** Manual timers and a fake fetch that answers from a queue of replies. */
function setup({ state = 'menu', config = CONFIG, params = {}, guest = 'g.tok', offline = false } = {}) {
  const events = createEventBus();
  const log = [];
  for (const name of [EV.PROFILE, EV.MATCH_PROGRESS, EV.CHALLENGE_TICK, EV.ACCOUNT_STATUS, EV.AD_STATE, EV.NET_ERROR]) {
    events.on(name, (p) => log.push([name, JSON.parse(JSON.stringify(p))]));
  }
  const t = { now: 1000, list: [], next: 1 };
  const timers = {
    setTimeout(fn, ms) {
      const id = t.next++;
      t.list.push({ id, at: t.now + ms, fn });
      return id;
    },
    clearTimeout(id) {
      t.list = t.list.filter((x) => x.id !== id);
    },
  };
  const advance = (ms) => {
    const end = t.now + ms;
    for (;;) {
      t.list.sort((a, b) => a.at - b.at);
      if (!t.list[0] || t.list[0].at > end) break;
      const due = t.list.shift();
      t.now = due.at;
      due.fn();
    }
    t.now = end;
  };
  const calls = [];
  const replies = [];
  const fetch = async (url, init) => {
    calls.push({ url, method: init.method, type: init.headers['Content-Type'], credentials: init.credentials, body: init.body ? JSON.parse(init.body) : null });
    const r = replies.shift() || { status: 200, body: {} };
    // A hung server: nothing comes until the request is aborted.
    if (r.hang) {
      return new Promise((resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  };
  const sent = [];
  let welcome = config ? { accounts: config } : null;
  const net = {
    send: (str) => {
      sent.push(decode(str));
      return true;
    },
    getGuestToken: () => guest,
    getWelcome: () => welcome,
  };
  const settings = new Map([['callsign', 'Vik']]);
  let appState = state;
  const ctx = {
    events,
    net,
    params: { devlogin: null, ...params },
    settings: { get: (k) => settings.get(k), set: (k, v) => settings.set(k, v) },
    app: { getState: () => appState },
    debug: { reportError: (s, e) => log.push(['error', String(e)]) },
  };
  const g = { ctx, events, offline, result: null, getLoadout: () => ({ ...LOADOUT }) };
  let reloads = 0;
  const account = createAccount(g, { fetch, reload: () => reloads++, now: () => t.now, timers });
  account.wire();
  const open = () => events.emit(EV.NET_STATUS, { status: 'open', attempt: 0, intentional: false });
  return {
    account, events, log, calls, replies, sent, settings, g, advance, t, open,
    setState: (s) => (appState = s),
    setWelcome: (w) => (welcome = w),
    reloads: () => reloads,
    of: (name) => log.filter(([n]) => n === name).map(([, p]) => p),
  };
}

/** Lets the fake fetch's promises settle. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('account: profile / progress / challenge messages update the getters and emit PROFILE / MATCH_PROGRESS / CHALLENGE_TICK, also while the app is loading', () => {
  const a = setup({ state: 'loading' });
  a.open();
  const profile = guestProfile();
  assert.equal(a.account.handleMessage({ t: S2C.PROFILE, profile }), true);
  assert.equal(a.account.getProfile(), profile);
  assert.deepEqual(a.of(EV.PROFILE), [{ profile }]);
  assert.equal(a.account.getAccountStatus().status, 'guest');
  const progress = { matchId: 7, counted: true, botsOnly: false, lines: [], xpBefore: 0, xpAfter: 300, levelBefore: 1, levelAfter: 1, unlocked: [], challenges: [], held: true, heldXp: 0 };
  assert.equal(a.account.handleMessage({ t: S2C.PROGRESS, progress }), true);
  assert.deepEqual(a.of(EV.MATCH_PROGRESS), [{ progress }]);
  const tick = { id: 'd_kills', label: 'Get 15 kills', progress: 4, target: 15, done: false };
  assert.equal(a.account.handleMessage({ t: S2C.CHALLENGE, tick }), true);
  assert.deepEqual(a.of(EV.CHALLENGE_TICK), [{ tick }]);
  assert.equal(a.account.handleMessage({ t: S2C.ROOM_STATE, room: null, you: 0 }), false, 'other messages are not consumed');
});

test('account: getProgress only answers for the current result matchId', () => {
  const a = setup();
  const progress = { matchId: 7, lines: [] };
  a.account.handleMessage({ t: S2C.PROGRESS, progress });
  assert.equal(a.account.getProgress(), null, 'no result yet');
  a.g.result = { matchId: 7 };
  assert.equal(a.account.getProgress(), progress);
  a.g.result = { matchId: 8 };
  assert.equal(a.account.getProgress(), null, 'a newer match');
  a.g.result = null;
  assert.equal(a.account.getProgress(), null);
});

test('account (M6): a sign-in the server never answers gives up after REQUEST_TIMEOUT_MS: the status comes back with "could not be reached", and a new sign-in works', async () => {
  const a = setup();
  a.open();
  a.account.handleMessage({ t: S2C.PROFILE, profile: guestProfile() });
  a.replies.push({ hang: true });
  a.events.emit(EV.UI_SIGN_IN, { credential: 'c' });
  await flush();
  assert.equal(a.account.getAccountStatus().status, 'signing-in');
  a.advance(REQUEST_TIMEOUT_MS - 1);
  await flush();
  assert.equal(a.account.getAccountStatus().status, 'signing-in', 'not before the deadline');
  a.advance(1);
  await flush();
  assert.deepEqual(a.account.getAccountStatus(), { status: 'guest', error: 'The server could not be reached. Try again.' });
  a.replies.push({ status: 200, body: { profile: accountProfile() } });
  a.events.emit(EV.UI_SIGN_IN, { credential: 'c' });
  await flush();
  assert.equal(a.account.getAccountStatus().status, 'account', 'UI_SIGN_IN is not stuck');
});

test('account: UI_SIGN_IN posts {credential, guest}; a 401 {error:"exp"} emits NET_ERROR SIGN_IN "That sign-in expired. Try again." and restores the status', async () => {
  const a = setup();
  a.open();
  a.account.handleMessage({ t: S2C.PROFILE, profile: guestProfile() });
  a.replies.push({ status: 401, body: { error: 'exp' } });
  a.events.emit(EV.UI_SIGN_IN, { credential: 'header.payload.sig' });
  assert.equal(a.account.getAccountStatus().status, 'signing-in');
  await flush();
  assert.deepEqual(a.calls[0], { url: '/api/auth/google', method: 'POST', type: 'application/json', credentials: 'same-origin', body: { credential: 'header.payload.sig', guest: 'g.tok' } });
  assert.deepEqual(a.of(EV.NET_ERROR), [{ code: 'SIGN_IN', message: 'That sign-in expired. Try again.' }]);
  assert.deepEqual(a.account.getAccountStatus(), { status: 'guest', error: 'That sign-in expired. Try again.' });
  // The other refusals.
  for (const [reply, text] of [
    [{ status: 401, body: { error: 'aud' } }, 'Google sign-in failed. Try again.'],
    [{ status: 401, body: { error: 'signature' } }, 'Google sign-in failed. Try again.'],
    [{ status: 401, body: { error: 'email' } }, 'Use a Google account with a verified email.'],
    [{ status: 503, body: { error: 'unavailable' } }, 'Sign-in is not set up on this server.'],
  ]) {
    a.replies.push(reply);
    a.events.emit(EV.UI_SIGN_IN, { credential: 'c' });
    await flush();
    assert.equal(a.of(EV.NET_ERROR).at(-1).message, text);
  }
  // Success: the profile the answer carries, status account.
  a.replies.push({ status: 200, body: { profile: accountProfile(), merged: true } });
  a.events.emit(EV.UI_SIGN_IN, { credential: 'c' });
  await flush();
  assert.equal(a.account.getProfile().kind, 'account');
  assert.deepEqual(a.account.getAccountStatus(), { status: 'account', error: '' });
  // Sign out posts the logout and reloads the page.
  a.events.emit(EV.UI_SIGN_OUT, {});
  await flush();
  assert.equal(a.calls.at(-1).url, '/api/auth/logout');
  assert.equal(a.reloads(), 1);
});

test('account: devlogin posts once after the first open, never when config.dev is false', async () => {
  const a = setup({ params: { devlogin: 'Ann' } });
  assert.equal(a.calls.length, 0, 'nothing before the socket is open');
  a.open();
  await flush();
  a.open();
  await flush();
  assert.equal(a.calls.length, 1);
  assert.deepEqual(a.calls[0], { url: '/api/auth/dev', method: 'POST', type: 'application/json', credentials: 'same-origin', body: { name: 'Ann', guest: 'g.tok' } });
  const b = setup({ params: { devlogin: 'Ann' }, config: { ...CONFIG, dev: false } });
  b.open();
  await flush();
  assert.equal(b.calls.length, 0);
  const c = setup();
  c.open();
  await flush();
  assert.equal(c.calls.length, 0, 'no ?devlogin');
});

test('account: UI_WATCH_AD goes starting → watching (endsAt = now + minMs) → claiming → idle; a 404 says ad unlocks are coming soon', async () => {
  const a = setup();
  a.open();
  a.account.handleMessage({ t: S2C.PROFILE, profile: accountProfile() });
  a.replies.push({ status: 200, body: { sessionId: 's1', minMs: 15000 } });
  a.events.emit(EV.UI_WATCH_AD, {});
  assert.equal(a.account.getAdState().phase, 'starting');
  a.events.emit(EV.UI_WATCH_AD, {}); // a second press while busy does nothing
  await flush();
  assert.equal(a.calls.length, 1);
  assert.equal(a.calls[0].url, '/api/ads/start');
  assert.deepEqual(a.account.getAdState(), { phase: 'watching', endsAt: 1000 + 15000, error: '' });
  const watched = accountProfile({ access: { lean: true, ads: { watched: 1, needed: 5 } } });
  a.replies.push({ status: 200, body: { profile: watched } });
  a.advance(15000);
  assert.equal(a.account.getAdState().phase, 'claiming');
  await flush();
  assert.deepEqual(a.calls[1], { url: '/api/ads/complete', method: 'POST', type: 'application/json', credentials: 'same-origin', body: { sessionId: 's1' } });
  assert.deepEqual(a.account.getAdState(), { phase: 'idle', endsAt: 0, error: '' });
  assert.equal(a.account.getProfile(), watched);
  assert.deepEqual(a.of(EV.AD_STATE).map((p) => p.phase), ['starting', 'watching', 'claiming', 'idle']);
  // 409: early, waits and retries once.
  a.replies.push({ status: 200, body: { sessionId: 's2', minMs: 1000 } }, { status: 409, body: { error: 'early' } }, { status: 200, body: { profile: watched } });
  a.events.emit(EV.UI_WATCH_AD, {});
  await flush();
  a.advance(1000);
  await flush();
  a.advance(1500);
  await flush();
  assert.deepEqual(a.calls.slice(2).map((c) => c.url), ['/api/ads/start', '/api/ads/complete', '/api/ads/complete']);
  assert.equal(a.account.getAdState().phase, 'idle');
  // 404 and 401.
  a.replies.push({ status: 404, body: { error: 'not found' } });
  a.events.emit(EV.UI_WATCH_AD, {});
  await flush();
  assert.deepEqual(a.account.getAdState(), { phase: 'idle', endsAt: 0, error: 'Ad unlocks are coming soon.' });
  a.replies.push({ status: 401, body: { error: 'signin' } });
  a.events.emit(EV.UI_WATCH_AD, {});
  await flush();
  assert.equal(a.account.getAdState().error, 'Sign in first.');
});

test('account: UI_EQUIP / UI_SAVE_LOADOUT / UI_SET_READY / UI_PLAY_AGAIN send equip / saveLoadout / setReady / playAgain (playAgain with the saved loadout)', () => {
  const a = setup();
  a.events.emit(EV.UI_EQUIP, { kind: 'camo', id: 'sand' });
  a.events.emit(EV.UI_SAVE_LOADOUT, { slot: 1, loadout: { ...LOADOUT, primary: 'longbow' } });
  a.events.emit(EV.UI_SET_READY, { ready: true });
  a.settings.set('callsign', '');
  a.events.emit(EV.UI_PLAY_AGAIN, { name: 'Operator-0412' });
  assert.deepEqual(a.sent, [
    { t: C2S.EQUIP, kind: 'camo', id: 'sand' },
    { t: C2S.SAVE_LOADOUT, slot: 1, loadout: { ...LOADOUT, primary: 'longbow' } },
    { t: C2S.SET_READY, ready: true },
    { t: C2S.PLAY_AGAIN, name: 'Operator-0412', loadout: LOADOUT },
  ]);
  assert.equal(a.settings.get('callsign'), 'Operator-0412', 'the callsign is saved as UI_QUICK_PLAY does');
  const off = setup({ offline: true });
  off.events.emit(EV.UI_EQUIP, { kind: 'camo', id: 'sand' });
  off.events.emit(EV.UI_PLAY_AGAIN, { name: 'Vik' });
  assert.deepEqual(off.sent, [], 'nothing is sent offline');
});

test('account: a guest token minted while storage is blocked is what UI_SIGN_IN posts', async () => {
  const sockets = [];
  class FakeSocket {
    constructor() {
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }
    send(d) {
      this.sent.push(d);
    }
    close() {
      this.readyState = 3;
    }
  }
  const blocked = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('SecurityError');
    },
  };
  const events = createEventBus();
  const timers = { setTimeout: () => 0, clearTimeout() {} };
  const net = createNet({ WebSocket: FakeSocket, location: { protocol: 'http:', host: 'localhost', search: '' }, now: () => 0, timers, storage: blocked, devTools: false });
  net.init({ events, debug: { reportError() {}, registerCommand() {} } });
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return { ok: false, status: 401, json: async () => ({ error: 'aud' }) };
  };
  const ctx = { events, net, params: { devlogin: null }, settings: { get: () => '', set() {} }, app: { getState: () => 'menu' }, debug: { reportError() {} } };
  const account = createAccount({ ctx, events, offline: false, result: null, getLoadout: () => LOADOUT }, { fetch, reload() {}, now: () => 0, timers });
  account.wire();
  net.connect();
  sockets[0].readyState = 1;
  sockets[0].onopen();
  sockets[0].onmessage({ data: encode(S2C.WELCOME, { v: PROTOCOL_VERSION, build: BUILD_ID, serverTime: 1, tickRate: 60, snapshotRate: 30, maxPlayers: 12, maps: [], defaultMapId: 'testrange', accounts: CONFIG, guestToken: 'g.minted' }) });
  assert.equal(net.getStatus(), 'open');
  events.emit(EV.UI_SIGN_IN, { credential: 'c' });
  await flush();
  assert.deepEqual(calls, [{ credential: 'c', guest: 'g.minted' }]);
});

test('account: a sign-in whose guest merge was capped (mergeCapped) still signs in and says so gently in a toast', async () => {
  const a = setup();
  const toasts = [];
  a.events.on(EV.TOAST, (p) => toasts.push(p));
  a.open();
  a.replies.push({ status: 200, body: { profile: accountProfile(), merged: false, mergeCapped: true } });
  a.events.emit(EV.UI_SIGN_IN, { credential: 'c' });
  await flush();
  assert.equal(a.account.getAccountStatus().status, 'account');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].kind, 'info');
  assert.match(toasts[0].text, /^Signed in\. This browser's guest progress stays separate/);
  a.replies.push({ status: 200, body: { profile: accountProfile(), merged: true, mergeCapped: false } });
  a.events.emit(EV.UI_SIGN_IN, { credential: 'c' });
  await flush();
  assert.equal(toasts.length, 1, 'no note for a normal merge');
});
