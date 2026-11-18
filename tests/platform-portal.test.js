import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortal } from '../client/src/platform/portal.js';
import { createApp } from '../client/src/app.js';
import { EV } from '../shared/events.js';
import { BUTTON, PHASE } from '../shared/constants.js';

function harness(t, { fail = false, sdk = null } = {}) {
  const previous = new Map();
  for (const key of ['CrazyGames', 'PokiSDK', 'document']) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  if (sdk) Object.assign(globalThis, sdk);
  const scripts = [];
  const timeouts = [];
  const document = {
    createElement: (tag) => ({ tagName: tag }),
    head: {
      appendChild(script) {
        scripts.push(script);
        queueMicrotask(() => (fail ? script.onerror() : script.onload()));
      },
    },
  };
  globalThis.document = document;
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const state = { now: 0, calls: [] };
  return {
    state,
    scripts,
    env: {
      window: globalThis,
      document,
      location: { search: '' },
      now: () => state.now,
      setTimeout: (fn, ms) => {
        timeouts.push({ fn, ms });
        return timeouts.length - 1;
      },
      clearTimeout: (id) => {
        if (timeouts[id]) timeouts[id].cleared = true;
      },
      onAdRequest: () => state.calls.push('input:block'),
      onAdStart: () => state.calls.push('mute'),
      onAdEnd: () => state.calls.push('unmute'),
      onAdFinished: () => state.calls.push('input:unblock'),
    },
    timeouts,
  };
}

function crazySdk(calls) {
  const sdk = {
    init: () => calls.push('init'),
    game: {
      loadingStart: () => calls.push('loadingStart'),
      loadingStop: () => calls.push('loadingStop'),
      gameplayStart: () => calls.push('gameplayStart'),
      gameplayStop: () => calls.push('gameplayStop'),
      updateRoom: (room) => calls.push(`room:${room.roomId}`),
      leftRoom: () => calls.push('room:left'),
      inviteLink: (params) => `https://crazygames.com/game?room=${params.roomCode}`,
      getInviteParam: (key) => (key === 'roomCode' ? 'ABCDE' : null),
    },
    ad: {
      requestAd: (type, callbacks) => {
        calls.push(`ad:${type}`);
        callbacks.adStarted();
        callbacks.adFinished();
      },
    },
  };
  return { CrazyGames: { SDK: sdk } };
}

function pokiSdk(calls) {
  return {
    PokiSDK: {
      init: () => calls.push('init'),
      gameLoadingFinished: () => calls.push('loadingStop'),
      gameplayStart: () => calls.push('gameplayStart'),
      gameplayStop: () => calls.push('gameplayStop'),
      commercialBreak: (onStart) => {
        calls.push('ad');
        onStart();
        return Promise.resolve();
      },
      shareableURL: async ({ room }) => `https://poki.com/game?gdroom=${room}`,
      getURLParam: (key) => (key === 'room' ? 'ABCDE' : null),
    },
  };
}

test('app restores audio, input, and UI interactivity after an ad', async (t) => {
  const h = harness(t);
  const sdk = crazySdk(h.state.calls);
  let releaseSdkInit;
  sdk.CrazyGames.SDK.init = () => {
    h.state.calls.push('init');
    return new Promise((resolve) => (releaseSdkInit = resolve));
  };
  let adCallbacks;
  sdk.CrazyGames.SDK.ad.requestAd = (_type, callbacks) => {
    adCallbacks = callbacks;
  };
  Object.assign(globalThis, sdk);
  const elements = new Map();
  const element = () => ({
    classList: { add() {}, remove() {} },
    style: { setProperty() {} },
    addEventListener() {},
    removeEventListener() {},
    append() {},
    appendChild() {},
    remove() {},
    clientWidth: 1280,
    clientHeight: 720,
  });
  const doc = Object.assign(h.env.document, {
    hidden: false,
    pointerLockElement: null,
    exitPointerLock() {},
    addEventListener() {},
    removeEventListener() {},
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
  });
  const handlers = new Map();
  const win = Object.assign(Object.create(globalThis), {
    CrazyGames: sdk.CrazyGames,
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      handlers.get(type)?.delete(fn);
    },
    fire(type, event) {
      for (const fn of handlers.get(type) || []) fn({ target: {}, ...event });
    },
  });
  const appState = { room: null, match: null };
  const storedSettings = new Map([['unkneel.settings.v1', '{"muted":false}']]);
  h.env.storage = {
    getItem: (key) => storedSettings.get(key) || null,
    setItem: (key, value) => storedSettings.set(key, value),
  };
  const game = {
    init() {},
    getRoom: () => appState.room,
    getMatch: () => appState.match,
    getPhase: () => PHASE.LIVE,
    getRemotePlayers: () => [],
    getLocalView: () => ({ active: false }),
  };
  const map = { id: 'testrange', hash: 7, lighting: {}, lights: [] };
  let shellInitialized = false;
  let openedPanel = null;
  const shell = {
    init() {
      shellInitialized = true;
    },
    openPanel: (panel) => (openedPanel = panel),
  };
  const app = createApp({
    env: {
      ...h.env,
      window: win,
      document: doc,
      location: { search: '?portal=crazygames&autoplay=1', pathname: '/game/' },
      history: { replaceState() {} },
      requestFrame: () => 1,
      cancelFrame() {},
    },
    subsystems: [
      { key: 'game', factory: 'make', load: async () => ({ make: () => game }) },
      { key: 'shell', factory: 'make', load: async () => ({ make: () => shell }) },
    ],
    maps: { initMaps: async () => [], loadMap: async () => map, isMapAvailable: () => true, selectableMaps: () => [] },
    createWorld: () => ({}),
  });
  assert.equal(app.ctx.portal.name, 'crazygames');
  assert.equal(win.CrazyGames?.SDK, sdk.CrazyGames.SDK);
  const booting = app.boot();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const readyWithoutSdk = app.getState() === 'menu' && !!app.ctx.input && shellInitialized;
  releaseSdkInit?.();
  await booting;
  assert.ok(readyWithoutSdk, 'portal SDK initialization does not hold up app and UI boot');
  const transientMutes = [];
  app.ctx.audio = { setTransientMute: (muted) => transientMutes.push(muted) };
  assert.equal(await app.ctx.portal.init(), sdk.CrazyGames.SDK);
  assert.equal(app.ctx.params.room, 'ABCDE', 'the late SDK invite reaches the ready menu');
  assert.equal(openedPanel, 'join');
  assert.equal(h.scripts.length, 1);
  assert.ok(h.state.calls.includes('init'));
  appState.room = { code: 'ABCDE' };
  app.ctx.events.emit(EV.ROOM_JOINED, { room: appState.room });
  appState.match = { matchId: 1, mapId: map.id, mapHash: map.hash };
  app.ctx.events.emit(EV.MATCH_INCOMING, { match: appState.match });
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(app.getState(), 'live');
  assert.equal(h.state.calls.filter((call) => call === 'gameplayStart').length, 1);
  app.ctx.events.emit(EV.LOCAL_DIED, {});
  await Promise.resolve();
  assert.equal(h.state.calls.filter((call) => call === 'gameplayStop').length, 1);
  app.ctx.events.emit(EV.LOCAL_SPAWNED, {});
  await Promise.resolve();
  assert.equal(h.state.calls.filter((call) => call === 'gameplayStart').length, 2);
  app.frame(16);
  win.fire('keydown', { code: 'KeyW' });
  assert.equal(app.ctx.input.getButtons(), BUTTON.FORWARD);

  const ad = app.ctx.portal.commercialBreak();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.ok(adCallbacks, 'the ad request provides lifecycle callbacks');
  assert.equal(app.ctx.settings.get('muted'), false, 'audio stays on until an ad actually starts');
  assert.equal(app.ctx.dom.app.inert, true);
  assert.equal(app.ctx.input.getMode(), 'ui');
  assert.equal(app.ctx.input.getButtons(), 0);
  adCallbacks.adStarted();
  assert.equal(app.ctx.settings.get('muted'), false, 'an ad never changes the saved preference');
  app.ctx.settings.flush();
  assert.equal(JSON.parse(storedSettings.get('unkneel.settings.v1')).muted, false, 'closing during the ad cannot persist a mute');
  assert.deepEqual(transientMutes, [true]);
  win.fire('keydown', { code: 'Space' });
  adCallbacks.adFinished();
  await ad;
  assert.equal(app.ctx.settings.get('muted'), false);
  assert.deepEqual(transientMutes, [true, false]);
  assert.equal(app.ctx.dom.app.inert, false);
  assert.equal(app.ctx.input.getMode(), 'game');
  assert.equal(app.ctx.input.getButtons(), 0, 'input held during the ad is discarded');
  app.dispose();
});

test('portal is off by default and inserts no script', async (t) => {
  const h = harness(t);
  const portal = createPortal({}, h.env);
  await portal.init();
  await portal.loadingStart();
  await portal.loadingStop();
  await portal.gameplayStart();
  await portal.gameplayStop();
  await portal.commercialBreak();
  assert.equal(portal.name, null);
  assert.deepEqual(h.scripts, []);
});

test('each portal calls its documented lifecycle and ad methods', async (t) => {
  const crazy = harness(t);
  Object.assign(globalThis, crazySdk(crazy.state.calls));
  crazy.env.location.search = '?portal=crazygames';
  const cg = createPortal({}, crazy.env);
  await cg.init();
  await cg.loadingStart();
  await cg.loadingStop();
  await cg.gameplayStart();
  await cg.gameplayStop();
  await cg.roomJoined('ABCDE');
  await cg.roomLeft();
  await cg.commercialBreak();
  assert.deepEqual(crazy.state.calls, [
    'init', 'loadingStart', 'loadingStop', 'gameplayStart', 'gameplayStop',
    'room:ABCDE', 'room:left', 'input:block', 'ad:midgame', 'mute', 'unmute', 'input:unblock',
  ]);
  assert.equal(crazy.scripts[0].src, 'https://sdk.crazygames.com/crazygames-sdk-v3.js');

  const poki = harness(t);
  Object.assign(globalThis, pokiSdk(poki.state.calls));
  poki.env.location.search = '?portal=poki';
  const pk = createPortal({}, poki.env);
  await pk.init();
  await pk.loadingStart();
  await pk.loadingStop();
  await pk.gameplayStart();
  await pk.gameplayStart();
  await pk.gameplayStop();
  await pk.gameplayStop();
  await pk.commercialBreak();
  assert.deepEqual(poki.state.calls, [
    'init', 'loadingStop', 'gameplayStart', 'gameplayStop', 'input:block', 'ad', 'mute',
    'unmute', 'input:unblock',
  ]);
  assert.equal(poki.scripts[0].src, 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js');
});

test('Poki reports gameLoadingFinished only once for the portal session', async (t) => {
  const h = harness(t);
  Object.assign(globalThis, pokiSdk(h.state.calls));
  const portal = createPortal({ portal: 'poki' }, h.env);
  await portal.init();
  for (let i = 0; i < 2; i++) {
    await portal.loadingStart();
    await portal.loadingStop();
  }
  assert.equal(h.state.calls.filter((call) => call === 'loadingStop').length, 1);
});

test('Poki reports the initial loading completion when SDK init finishes late', async (t) => {
  const h = harness(t);
  const sdk = pokiSdk(h.state.calls);
  let releaseInit;
  sdk.PokiSDK.init = () => new Promise((resolve) => (releaseInit = resolve));
  Object.assign(globalThis, sdk);
  const portal = createPortal({ portal: 'poki' }, h.env);
  const init = portal.init();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const start = portal.loadingStart();
  const stop = portal.loadingStop();
  releaseInit();
  await Promise.all([init, start, stop]);
  assert.equal(h.state.calls.filter((call) => call === 'loadingStop').length, 1);
});

test('commercialBreak mutes and blocks input only while the ad is running', async (t) => {
  const h = harness(t, { sdk: crazySdk([]) });
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  await portal.init();
  await portal.commercialBreak();
  assert.deepEqual(h.state.calls, ['input:block', 'mute', 'unmute', 'input:unblock']);
});

test('an unfilled ad releases input without muting the game', async (t) => {
  const h = harness(t);
  const sdk = crazySdk(h.state.calls);
  sdk.CrazyGames.SDK.ad.requestAd = (_type, callbacks) => callbacks.adError();
  Object.assign(globalThis, sdk);
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  await portal.commercialBreak();
  assert.deepEqual(h.state.calls, ['init', 'input:block', 'input:unblock']);
});

test('commercialBreak always resolves after the 30-second fallback', async (t) => {
  const h = harness(t);
  const sdk = crazySdk(h.state.calls);
  sdk.CrazyGames.SDK.ad.requestAd = (_type, callbacks) => callbacks.adStarted();
  Object.assign(globalThis, sdk);
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  const pending = portal.commercialBreak();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  const timeout = h.timeouts.find((timer) => timer.ms === 30000);
  assert.ok(timeout, 'a 30-second completion fallback is armed');
  timeout.fn();
  await pending;
  assert.deepEqual(h.state.calls, ['init', 'input:block', 'mute', 'unmute', 'input:unblock']);
});

test('commercialBreak is throttled to once per three minutes', async (t) => {
  const h = harness(t);
  const sdk = crazySdk(h.state.calls);
  sdk.CrazyGames.SDK.ad.requestAd = (type, callbacks) => {
    h.state.calls.push(`ad:${type}`);
    callbacks.adFinished();
  };
  Object.assign(globalThis, sdk);
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  await portal.commercialBreak();
  h.state.now = 179999;
  await portal.commercialBreak();
  h.state.now = 180000;
  await portal.commercialBreak();
  assert.equal(h.state.calls.filter((call) => call === 'ad:midgame').length, 2);
});

test('SDK load failure leaves every hook safe and ad request resolves', async (t) => {
  const h = harness(t, { fail: true });
  const portal = createPortal({ portal: 'poki' }, h.env);
  await portal.init();
  await portal.loadingStart();
  await portal.loadingStop();
  await portal.gameplayStart();
  await portal.gameplayStop();
  await portal.commercialBreak();
  assert.equal(portal.inviteLink('ABCDE'), null);
  assert.equal(portal.inviteRoomFromUrl(), null);
  assert.equal(h.scripts.length, 1);
});

test('a rejected SDK init and throwing ad methods resolve safely and release input', async (t) => {
  const failed = harness(t);
  const brokenInit = pokiSdk(failed.state.calls);
  brokenInit.PokiSDK.init = () => Promise.reject(new Error('init rejected'));
  Object.assign(globalThis, brokenInit);
  const poki = createPortal({ portal: 'poki' }, failed.env);
  assert.equal(await poki.init(), null);
  await assert.doesNotReject(poki.commercialBreak());
  assert.deepEqual(failed.state.calls, []);

  const h = harness(t);
  const sdk = crazySdk(h.state.calls);
  sdk.CrazyGames.SDK.ad.requestAd = () => {
    throw new Error('ad request threw');
  };
  Object.assign(globalThis, sdk);
  const crazy = createPortal({ portal: 'crazygames' }, h.env);
  await assert.doesNotReject(crazy.commercialBreak());
  assert.deepEqual(h.state.calls, ['init', 'input:block', 'input:unblock']);

  const pokiThrow = harness(t);
  const sdkThrow = pokiSdk(pokiThrow.state.calls);
  sdkThrow.PokiSDK.commercialBreak = () => {
    throw new Error('commercial break threw');
  };
  Object.assign(globalThis, sdkThrow);
  const pokiWithThrow = createPortal({ portal: 'poki' }, pokiThrow.env);
  await assert.doesNotReject(pokiWithThrow.commercialBreak());
  assert.deepEqual(pokiThrow.state.calls, ['init', 'input:block', 'input:unblock']);
});

test('invite links round-trip through the CrazyGames and Poki share APIs', async (t) => {
  const crazy = harness(t, { sdk: crazySdk([]) });
  const cg = createPortal({ portal: 'crazygames' }, crazy.env);
  await cg.init();
  assert.equal(cg.inviteLink('ABCDE'), 'https://crazygames.com/game?room=ABCDE');
  assert.equal(cg.inviteRoomFromUrl(), 'ABCDE');

  const poki = harness(t, { sdk: pokiSdk([]) });
  const pk = createPortal({ portal: 'poki' }, poki.env);
  await pk.init();
  assert.equal(await pk.prepareInviteLink('ABCDE'), 'https://poki.com/game?gdroom=ABCDE');
  assert.equal(pk.inviteLink('ABCDE'), 'https://poki.com/game?gdroom=ABCDE');
  assert.equal(pk.inviteRoomFromUrl(), 'ABCDE');
});
