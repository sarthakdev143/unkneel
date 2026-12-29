// The account mirror in netplay (client/src/game/account.js, CONTRACT 9.3):
// profile / progress / challenge messages -> getters and bus events, the
// sign-in / dev-login calls (same-origin fetch) and the socket intents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAccount, REQUEST_TIMEOUT_MS } from '../client/src/game/account.js';
import { createNet } from '../client/src/net/index.js';
import { createEventBus, EV } from '../shared/events.js';
import { S2C, C2S, decode, encode, PROTOCOL_VERSION } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { readHomeMode } from '../client/src/core/homeMode.js';

const CONFIG = Object.freeze({ google: 'client.apps.googleusercontent.com', dev: true, support: '' });
const LOADOUT = Object.freeze({ primary: 'kr7', secondary: 'p9', tactical: 'flash' });

const guestProfile = (extra = {}) => ({ kind: 'guest', name: 'Vik', xp: 900, level: 2, into: 100, need: 920, heldXp: 0, ...extra });
const accountProfile = (extra = {}) => ({ ...guestProfile(), kind: 'account', ...extra });

/** Manual timers and a fake fetch that answers from a queue of replies. */
function setup({ state = 'menu', config = CONFIG, params = {}, guest = 'g.tok', offline = false, status = undefined } = {}) {
  const events = createEventBus();
  const log = [];
  for (const name of [EV.PROFILE, EV.MATCH_PROGRESS, EV.CHALLENGE_TICK, EV.LEVEL_UP, EV.ACCOUNT_STATUS, EV.NET_ERROR]) {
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
    ...(status ? { getStatus: () => status } : {}),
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

test('account: setProfile (the prestige POST answer) replaces the mirror and emits PROFILE like a socket push, so getProfile readers are fresh without one', () => {
  const a = setup({ state: 'menu' });
  a.open();
  a.account.handleMessage({ t: S2C.PROFILE, profile: guestProfile({ level: 100, prestige: 1 }) });
  const before = a.of(EV.PROFILE).length;
  const next = guestProfile({ level: 100, prestige: 2 });
  a.account.setProfile(next);
  assert.equal(a.account.getProfile(), next, 'the mirror is the HTTP answer itself, no socket push awaited');
  assert.equal(a.of(EV.PROFILE).length, before + 1);
  assert.deepEqual(a.of(EV.PROFILE).at(-1), { profile: next });
  assert.equal(a.account.getAccountStatus().status, 'guest', 'resting status follows the new profile, as on a push');
  const signed = accountProfile({ level: 100, prestige: 3 });
  a.account.setProfile(signed);
  assert.equal(a.account.getProfile(), signed);
  assert.equal(a.account.getAccountStatus().status, 'account');
});

test('account: a level message (the live level, 6.7) emits LEVEL_UP with the level; a tick-only message never does, nor a bad level', () => {
  const a = setup({ state: 'live' });
  a.open();
  assert.equal(a.account.handleMessage({ t: S2C.CHALLENGE, level: 5 }), true);
  assert.deepEqual(a.of(EV.LEVEL_UP), [{ level: 5 }]);
  assert.deepEqual(a.of(EV.CHALLENGE_TICK), [], 'no tick in a level message');
  a.account.handleMessage({ t: S2C.CHALLENGE, tick: { id: 'd_kills', label: 'Get 25 kills', progress: 1, target: 25, done: false } });
  for (const level of [0, 1, -3, 2.5, '6', null]) a.account.handleMessage({ t: S2C.CHALLENGE, level });
  assert.deepEqual(a.of(EV.LEVEL_UP), [{ level: 5 }]);
  // The set beat is the server's (review): setComplete rides the challenge event, alone.
  a.account.handleMessage({ t: S2C.CHALLENGE, setComplete: true });
  assert.deepEqual(a.of(EV.CHALLENGE_TICK).at(-1), { setComplete: true });
});

test('account on CrazyGames or Poki (9.14): no Google sign-in and no donation link; the normal site keeps both', () => {
  const full = { google: 'client.apps.googleusercontent.com', dev: false, support: 'https://buymeacoffee.com/unkneel' };
  for (const name of ['crazygames', 'poki']) {
    const p = setup({ config: full });
    p.g.ctx.portal = { name };
    p.open();
    assert.deepEqual(p.account.getAccountConfig(), { google: '', dev: false, support: '' }, `${name}: only its own login and its own monetization`);
    assert.equal(p.account.getAccountStatus().status, 'guest', 'a guest still plays, progress kept by the guest token');
  }

  const site = setup({ config: full });
  site.g.ctx.portal = { name: null };
  site.open();
  assert.deepEqual(site.account.getAccountConfig(), full);
});

test('account: a socket already open when it wires (the CrazyGames launch connects during the boot, 9.2) is read then: the config and the status', () => {
  const full = { google: 'client.apps.googleusercontent.com', dev: false, support: 'https://buymeacoffee.com/unkneel' };
  const early = setup({ config: full, status: 'open' });
  assert.deepEqual(early.account.getAccountConfig(), full, 'no NET_STATUS open is waited for: it came before');
  assert.equal(early.account.getAccountStatus().status, 'guest');
  const notYet = setup({ config: full, status: 'connecting' });
  assert.equal(notYet.account.getAccountConfig(), null, 'not open yet: the open event brings it');
  assert.equal(notYet.account.getAccountStatus().status, 'offline');
  notYet.open();
  assert.deepEqual(notYet.account.getAccountConfig(), full);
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

test('account: no rewarded ads (every bit of the game is free): no ad state, and nothing is ever posted to /api/ads', async () => {
  const a = setup();
  a.open();
  a.account.handleMessage({ t: S2C.PROFILE, profile: accountProfile() });
  await flush();
  assert.equal('getAdState' in a.account, false);
  for (const name of ['AD_STATE', 'UI_WATCH_AD']) assert.equal(name in EV, false, name);
  assert.equal(a.calls.some((c) => c.url.startsWith('/api/ads')), false);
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
    { t: C2S.PLAY_AGAIN, name: 'Operator-0412', loadout: LOADOUT, mode: readHomeMode() },
  ]);
  assert.equal(a.settings.get('callsign'), 'Operator-0412', 'the callsign is saved as UI_QUICK_PLAY does');
  // Training in a connected page: the account's own messages still go (an equip, a saved slot); never a
  // room's (PLAY AGAIN).
  const off = setup({ offline: true });
  off.events.emit(EV.UI_EQUIP, { kind: 'camo', id: 'sand' });
  off.events.emit(EV.UI_PLAY_AGAIN, { name: 'Vik' });
  assert.deepEqual(off.sent, [{ t: C2S.EQUIP, kind: 'camo', id: 'sand' }], 'the account is not Training\'s: its equip goes; no PLAY AGAIN');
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
