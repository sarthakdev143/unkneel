import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortal } from '../client/src/platform/portal.js';
import * as crazyMod from '../client/src/platform/crazygames.js';
import { roomJoinable } from '../client/src/platform/crazygames.js';
import { createApp } from '../client/src/app.js';
import { EV, createEventBus } from '../shared/events.js';
import { BUTTON, PHASE } from '../shared/constants.js';
import { readHomeMode } from '../client/src/core/homeMode.js';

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
  const docHandlers = new Map();
  const doc = Object.assign(h.env.document, {
    hidden: false,
    pointerLockElement: null,
    exitPointerLock() {},
    addEventListener(type, fn) {
      if (!docHandlers.has(type)) docHandlers.set(type, new Set());
      docHandlers.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docHandlers.get(type)?.delete(fn);
    },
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
  // A few tasks, the SDK's init still unanswered (the boot gives the page a task between inits: coldstart).
  for (let i = 0; i < 8 && app.getState() !== 'menu'; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  const readyWithoutSdk = app.getState() === 'menu' && !!app.ctx.input && shellInitialized;
  releaseSdkInit?.();
  await booting;
  assert.ok(readyWithoutSdk, 'portal SDK initialization does not hold up app and UI boot');
  const transientMutes = [];
  app.ctx.audio = { setTransientMute: (muted) => transientMutes.push(muted) };
  assert.equal(await app.ctx.portal.init(), sdk.CrazyGames.SDK);
  assert.equal(app.ctx.params.room, null, 'CrazyGames: the invite is not a share link (Home would open the join prompt for one)');
  assert.equal(openedPanel, null, 'CrazyGames: an invite is joined directly, never through the callsign dialog');
  assert.equal(h.scripts.length, 1);
  assert.ok(h.state.calls.includes('init'));
  appState.room = { code: 'ABCDE' };
  app.ctx.events.emit(EV.ROOM_JOINED, { room: appState.room });
  appState.match = { matchId: 1, mapId: map.id, mapHash: map.hash };
  app.ctx.events.emit(EV.MATCH_INCOMING, { match: appState.match });
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(app.getState(), 'live');
  assert.equal(h.state.calls.filter((call) => call === 'gameplayStart').length, 1);
  // Seconds apart, as a death and a respawn are (the SDK's throttle drops calls within a second).
  h.state.now = 3000;
  app.ctx.events.emit(EV.LOCAL_DIED, {});
  await Promise.resolve();
  assert.equal(h.state.calls.filter((call) => call === 'gameplayStop').length, 1);
  h.state.now = 6000;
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
  // A hidden tab is an interruption (9.14): gameplay stops; visible again resumes.
  const fireDoc = (type) => {
    for (const fn of docHandlers.get(type) || []) fn({ target: doc });
  };
  h.state.now += 2000;
  const stops = h.state.calls.filter((call) => call === 'gameplayStop').length;
  doc.hidden = true;
  fireDoc('visibilitychange');
  await Promise.resolve();
  assert.equal(h.state.calls.filter((call) => call === 'gameplayStop').length, stops + 1, 'hidden tab: gameplayStop');
  h.state.now += 2000;
  const starts = h.state.calls.filter((call) => call === 'gameplayStart').length;
  doc.hidden = false;
  fireDoc('visibilitychange');
  await Promise.resolve();
  assert.equal(h.state.calls.filter((call) => call === 'gameplayStart').length, starts + 1, 'visible again: gameplayStart');
  app.dispose();
});

/** addEventListener / fire on a plain object: the events the core input module listens to. */
function eventTarget(extra = {}) {
  const handlers = new Map();
  return Object.assign(extra, {
    addEventListener(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      handlers.get(type)?.delete(fn);
    },
    fire(type, event = {}) {
      const e = { type, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...event };
      for (const fn of [...(handlers.get(type) || [])]) fn(e);
      return e;
    },
  });
}

/** The app on Poki against a mock SDK, its input events reaching the real core input module. */
async function pokiApp(t, { search = '?portal=poki&autoplay=1&touch=1' } = {}) {
  const h = harness(t);
  const sdk = pokiSdk(h.state.calls);
  Object.assign(globalThis, sdk);
  const elements = new Map();
  const element = () => eventTarget({
    classList: { add() {}, remove() {} },
    style: { setProperty() {} },
    append() {},
    appendChild() {},
    remove() {},
    clientWidth: 1280,
    clientHeight: 720,
  });
  const doc = Object.assign(h.env.document, eventTarget(), {
    hidden: false,
    pointerLockElement: null,
    exitPointerLock() {
      doc.pointerLockElement = null;
      doc.fire('pointerlockchange');
    },
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
  });
  const win = Object.assign(Object.create(globalThis), eventTarget(), {
    PokiSDK: sdk.PokiSDK,
    innerWidth: 1280,
    innerHeight: 720,
  });
  const appState = { room: null, match: null };
  const storedSettings = new Map();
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
  const shell = { init() {} };
  const app = createApp({
    env: {
      ...h.env,
      window: win,
      document: doc,
      location: { search, pathname: '/game/' },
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
  t.after(() => app.dispose());
  assert.equal(app.ctx.portal.name, 'poki');
  assert.equal(win.PokiSDK, sdk.PokiSDK);
  await app.boot();
  assert.equal(await app.ctx.portal.init(), sdk.PokiSDK);
  await settle();
  const count = (name) => h.state.calls.filter((call) => call === name).length;
  const enterMatch = async (matchId = 1) => {
    if (!appState.room) {
      appState.room = { code: 'ABCDE' };
      app.ctx.events.emit(EV.ROOM_JOINED, { room: appState.room });
    }
    appState.match = { matchId, mapId: map.id, mapHash: map.hash };
    app.ctx.events.emit(EV.MATCH_INCOMING, { match: appState.match });
    await settle();
  };
  const lock = () => {
    doc.pointerLockElement = doc.getElementById('gl');
    doc.fire('pointerlockchange');
  };
  return { app, h, win, doc, appState, enterMatch, lock, starts: () => count('gameplayStart'), stops: () => count('gameplayStop') };
}

test('Poki app: gameplayStart waits for the first game input in a live match, then reports once', async (t) => {
  const p = await pokiApp(t);
  const { app, h } = p;
  assert.equal(app.getState(), 'menu');
  await p.enterMatch(1);
  assert.equal(app.getState(), 'live');
  assert.equal(p.starts(), 0, 'Poki: no gameplayStart before the first game input');
  app.ctx.input.setTouchButton('fire', true, 1);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(p.starts(), 1, 'Poki: the first touch input starts gameplay once');
  app.ctx.input.setTouchButton('fire', false, 1);
  app.ctx.input.setTouchButton('fire', true, 1);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(p.starts(), 1, 'Poki: later input does not start it again');
});

test('Poki app: a lock grant alone latches no game input; locked mouse look does', async (t) => {
  const p = await pokiApp(t, { search: '?portal=poki&autoplay=1' });
  const { app, doc } = p;
  await p.enterMatch(1);
  assert.equal(app.getState(), 'live');
  assert.equal(p.starts(), 0, 'no gameplayStart before the first game input');
  p.lock();
  assert.equal(app.ctx.input.getMode(), 'game');
  await settle();
  assert.equal(p.starts(), 0, 'the pointer-lock grant is not game input: a menu click never starts play (9.14)');
  doc.fire('mousemove', { movementX: 0, movementY: 0 });
  await settle();
  assert.equal(p.starts(), 0, 'a move with no look delta is no input');
  doc.fire('mousemove', { movementX: 7, movementY: -3 });
  await settle();
  assert.equal(p.starts(), 1, 'locked mouse look is game input: gameplayStart');
  assert.deepEqual(app.ctx.input.consumeLook({ dx: 0, dy: 0 }), { dx: 7, dy: -3, mouseDx: 7, mouseDy: -3 }, 'and the look is reported to the game');
  doc.fire('mousemove', { movementX: -2, movementY: 0 });
  await settle();
  assert.equal(p.starts(), 1, 'later look does not start gameplay again');
});

test('Poki app: each match waits for its own first kbm input; a carried-over latch never starts the next match', async (t) => {
  const p = await pokiApp(t, { search: '?portal=poki&autoplay=1' });
  const { app, win, h } = p;
  await p.enterMatch(1);
  assert.equal(app.getState(), 'live');
  p.lock();
  win.fire('keydown', { code: 'KeyW', target: {} });
  await settle();
  assert.equal(p.starts(), 1, 'match 1: the first kbm key starts gameplay');
  win.fire('keyup', { code: 'KeyW', target: {} });
  win.fire('keydown', { code: 'KeyD', target: {} });
  await settle();
  assert.equal(p.starts(), 1, 'later keys in the same match do not start it again');
  win.fire('keyup', { code: 'KeyD', target: {} });
  const stops = p.stops();
  h.state.now += 2000;
  app.ctx.events.emit(EV.MATCH_END, {});
  await settle();
  assert.equal(app.getState(), 'postmatch');
  assert.equal(p.stops(), stops + 1, 'the report is not play: gameplayStop');
  h.state.now += 2000;
  await p.enterMatch(2);
  assert.equal(app.getState(), 'live');
  assert.equal(p.starts(), 1, 'match 2: no gameplayStart until its own first input');
  p.lock();
  await settle();
  assert.equal(p.starts(), 1, 'neither the load nor the lock grant starts it');
  win.fire('keydown', { code: 'KeyW', target: {} });
  await settle();
  assert.equal(p.starts(), 2, 'match 2: the first kbm key starts gameplay once');
  win.fire('keyup', { code: 'KeyW', target: {} });
  win.fire('keydown', { code: 'KeyD', target: {} });
  await settle();
  assert.equal(p.starts(), 2, 'later keys in match 2 do not start it again');
  win.fire('keyup', { code: 'KeyD', target: {} });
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

test('only crazygames and poki activate: unknown names and inherited object keys are no portal', async (t) => {
  for (const value of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'bogus', '']) {
    const h = harness(t);
    h.env.location.search = `?portal=${value}`;
    const portal = createPortal({}, h.env);
    assert.equal(portal.name, null, `?portal=${value}: no portal`);
    assert.equal(portal.framed, false);
    assert.equal(portal.chatEnabled(), true, `?portal=${value}: not a portal's chat rules`);
    assert.equal(await portal.init(), null, `?portal=${value}: init resolves without an SDK`);
    assert.deepEqual(h.scripts, [], `?portal=${value}: no SDK script`);
  }
  for (const [raw, name] of [['crazygames', 'crazygames'], ['CrazyGames', 'crazygames'], ['POKI', 'poki']]) {
    const h = harness(t);
    assert.equal(createPortal({ portal: raw }, h.env).name, name, `${raw}: still a portal`);
  }
});

test('each portal calls its documented lifecycle and ad methods', async (t) => {
  const crazy = harness(t);
  Object.assign(globalThis, crazySdk(crazy.state.calls));
  crazy.env.location.search = '?portal=crazygames';
  const cg = createPortal({}, crazy.env);
  await cg.init();
  await cg.install(crazyMod).ready; // rooms are CrazyGames' chunk (the game subsystem installs it)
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

test('CrazyGames happytime fires once when play begins in a match, never on boot or the menu, once again in the next match; no SDK is safe', async (t) => {
  const h = harness(t);
  datedTimers(h);
  const sdk = crazySdk(h.state.calls);
  sdk.CrazyGames.SDK.game.happytime = () => h.state.calls.push('happytime');
  Object.assign(globalThis, sdk);
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  await portal.init();
  await portal.loadingStart(); // boot
  await portal.loadingStop(); // the menu
  assert.equal(h.state.calls.filter((call) => call === 'happytime').length, 0, 'not on boot or the menu');
  h.state.now = 1000;
  await portal.loadingStart(); // a match loads
  await portal.loadingStop();
  await portal.gameplayStart(); // live: play begins
  assert.deepEqual(h.state.calls.filter((call) => call === 'gameplayStart' || call === 'happytime'), ['gameplayStart', 'happytime']);
  h.state.now = 2200;
  await portal.gameplayStop(); // a pause
  h.state.now = 2300;
  await portal.gameplayStart(); // resume, same match
  h.state.now = 3500;
  runDue(h);
  assert.equal(h.state.calls.filter((call) => call === 'happytime').length, 1, 'once in a match, not on every resume');
  h.state.now = 4000;
  await portal.gameplayStop(); // the match ends
  h.state.now = 5000;
  await portal.loadingStart(); // the next match
  await portal.loadingStop();
  await portal.gameplayStart();
  assert.equal(h.state.calls.filter((call) => call === 'happytime').length, 2, 'once in the next match');

  const blocked = createPortal({ portal: 'crazygames' }, harness(t, { fail: true }).env);
  await assert.doesNotReject(blocked.gameplayStart());
  assert.equal(blocked.name, 'crazygames');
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
  await portal.init();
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
    callbacks.adStarted();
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

test('a failed or unfilled ad request does not start the cooldown; the next trigger retries at once, and only a shown ad holds it', async (t) => {
  const h = harness(t);
  const sdk = crazySdk(h.state.calls);
  const requested = [];
  let mode = 'error';
  const requestAd = (type, callbacks) => {
    requested.push(type);
    h.state.calls.push(`ad:${type}`);
    if (mode === 'error') return callbacks.adError();
    if (mode === 'throw') throw new Error('ad request threw');
    callbacks.adStarted();
    callbacks.adFinished();
    return undefined;
  };
  sdk.CrazyGames.SDK.ad.requestAd = requestAd;
  Object.assign(globalThis, sdk);
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  await portal.commercialBreak(); // unfilled: adError, no ad shown
  h.state.now = 1;
  mode = 'throw';
  await assert.doesNotReject(portal.commercialBreak());
  h.state.now = 2;
  sdk.CrazyGames.SDK.ad.requestAd = undefined; // no ad method at all
  await portal.commercialBreak();
  sdk.CrazyGames.SDK.ad.requestAd = requestAd;
  h.state.now = 3;
  mode = 'ok';
  await portal.commercialBreak(); // 3 ms after the first: still allowed; this one shows
  assert.equal(requested.length, 3, 'each failed request left the next trigger free');
  assert.deepEqual(h.state.calls.filter((call) => call === 'mute' || call === 'unmute'), ['mute', 'unmute'], 'only the ad that showed muted');
  h.state.now = 1000;
  await portal.commercialBreak();
  assert.equal(requested.length, 3, 'the shown ad starts the cooldown');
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

/**
 * A CrazyGames SDK that throttles the way the v3 script does (read 2026-11-23): gameplayStart and
 * gameplayStop each drop a call within 1000 ms of their last accepted one; updateRoom and leftRoom
 * each throw `rateLimited` within 250 ms. `sent` is what reached the platform, `dropped` what did not.
 */
function throttledCrazySdk(h, extra = {}) {
  const sent = [];
  const dropped = [];
  const last = {};
  const gate = (method, ms, fn, throws = false) => (...args) => {
    const at = h.state.now;
    if (last[method] !== undefined && at - last[method] <= ms) {
      dropped.push(method);
      if (throws) throw Object.assign(new Error(`${method}() call throttled, delay ${ms}`), { code: 'rateLimited' });
      return undefined;
    }
    last[method] = at;
    sent.push(fn ? fn(...args) : method);
    return undefined;
  };
  const listeners = { settings: [], join: [], auth: [] };
  const sdk = {
    init: async () => {},
    environment: 'crazygames',
    game: {
      settings: { disableChat: false, muteAudio: false, ...(extra.settings || {}) },
      isInstantMultiplayer: !!extra.instant,
      loadingStart() {},
      loadingStop() {},
      gameplayStart: gate('gameplayStart', 1000),
      gameplayStop: gate('gameplayStop', 1000),
      updateRoom: gate('updateRoom', 250, (room) => `room:${room.roomId}:${room.isJoinable ? 'open' : 'closed'}:${room.inviteParams?.roomCode || ''}`, true),
      leftRoom: gate('leftRoom', 250, () => 'room:left', true),
      inviteLink: (params) => `https://crazygames.com/game/unkneel?roomCode=${params.roomCode}`,
      getInviteParam: () => null,
      addSettingsChangeListener: (fn) => listeners.settings.push(fn),
      addJoinRoomListener: (fn) => listeners.join.push(fn),
    },
    user: {
      isUserAccountAvailable: true,
      getUser: async () => extra.user ?? null,
      addAuthListener: (fn) => listeners.auth.push(fn),
    },
    ad: { requestAd: (_type, callbacks) => callbacks.adError() },
  };
  Object.assign(globalThis, { CrazyGames: { SDK: sdk } });
  return { sdk, sent, dropped, listeners };
}

/** Run the timers armed so far whose time has come, in order (the harness's fake setTimeout). */
function runDue(h) {
  for (const timer of h.timeouts) {
    if (!timer.cleared && !timer.ran && timer.at !== undefined && timer.at <= h.state.now) {
      timer.ran = true;
      timer.fn();
    }
  }
}

/** The harness's setTimeout, recording when each timer is due. */
function datedTimers(h) {
  h.env.setTimeout = (fn, ms) => {
    h.timeouts.push({ fn, ms, at: h.state.now + ms });
    return h.timeouts.length - 1;
  };
}

test('CrazyGames: gameplay start and stop never fall inside the SDK throttle, and the latest state always lands', async (t) => {
  const h = harness(t);
  datedTimers(h);
  const cg = throttledCrazySdk(h);
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  await portal.init();
  await portal.gameplayStart(); // t = 0
  h.state.now = 400;
  await portal.gameplayStop(); // a pause
  h.state.now = 700;
  await portal.gameplayStart(); // resumed at once: the SDK would drop this start (700 ms after the last)
  assert.deepEqual(cg.sent, ['gameplayStart', 'gameplayStop'], 'the early start waits');
  for (const at of [900, 1000, 1100]) {
    h.state.now = at;
    runDue(h);
  }
  assert.deepEqual(cg.sent, ['gameplayStart', 'gameplayStop', 'gameplayStart'], 'and lands once the throttle allows it');
  assert.deepEqual(cg.dropped, [], 'nothing reached a throttled SDK method');

  // A stop and a start again inside the window: the platform already says "playing", so nothing goes.
  h.state.now = 1300;
  await portal.gameplayStop();
  h.state.now = 1400;
  await portal.gameplayStart();
  for (const at of [1500, 2500, 3500]) {
    h.state.now = at;
    runDue(h);
  }
  assert.deepEqual(cg.sent, ['gameplayStart', 'gameplayStop', 'gameplayStart'], 'the held stop was taken back');
  assert.deepEqual(cg.dropped, []);

  // A death and a respawn inside one window end on the state the game is in.
  h.state.now = 5000;
  await portal.gameplayStop();
  h.state.now = 5100;
  await portal.gameplayStart();
  h.state.now = 5200;
  await portal.gameplayStop();
  for (const at of [6000, 7000]) {
    h.state.now = at;
    runDue(h);
  }
  assert.equal(cg.sent.at(-1), 'gameplayStop', 'the last word is the game\'s state');
  assert.deepEqual(cg.dropped, []);
});

test('CrazyGames rooms: reported once per change, joinability follows the room, inside the 250 ms throttle, left once', async (t) => {
  const h = harness(t);
  datedTimers(h);
  const cg = throttledCrazySdk(h);
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  assert.equal(await portal.roomJoined('ABCDE'), undefined, 'nothing before the chunk is installed');
  await portal.install(crazyMod).ready;
  await portal.roomJoined('abcde', true);
  h.state.now = 10;
  await portal.roomJoined('ABCDE', true); // the same room, the same state: nothing new to say
  assert.deepEqual(cg.sent, ['room:ABCDE:open:ABCDE']);
  h.state.now = 100;
  await portal.roomJoined('ABCDE', false); // it filled up 100 ms later
  assert.deepEqual(cg.sent, ['room:ABCDE:open:ABCDE'], 'held until the throttle allows it');
  h.state.now = 300;
  runDue(h);
  assert.deepEqual(cg.sent, ['room:ABCDE:open:ABCDE', 'room:ABCDE:closed:ABCDE']);
  h.state.now = 320;
  await portal.roomLeft();
  await portal.roomLeft();
  assert.deepEqual(cg.sent.slice(2), ['room:left'], 'left once');
  // Leaving and joining another room inside the window: the new room is reported when allowed.
  h.state.now = 330;
  await portal.roomJoined('FGHJK', true);
  h.state.now = 600;
  runDue(h);
  assert.deepEqual(cg.sent.slice(3), ['room:FGHJK:open:FGHJK']);
  // A room left before its pending report went out is never reported at all.
  h.state.now = 650;
  await portal.roomJoined('MNPQR', true);
  assert.ok(h.timeouts.some((timer) => !timer.cleared && !timer.ran), 'its report waits for the throttle');
  h.state.now = 660;
  await portal.roomLeft();
  h.state.now = 2000;
  runDue(h);
  assert.deepEqual(cg.sent.slice(4), ['room:left']);
  assert.deepEqual(cg.dropped, [], 'nothing reached a throttled SDK method');
});

test('roomJoinable: open while a human seat is free, closed for a guided first match or a finished public room', () => {
  const humans = (n, bots = 0) => [
    ...Array.from({ length: n }, (_, i) => ({ id: i + 1, isBot: false })),
    ...Array.from({ length: bots }, (_, i) => ({ id: 100 + i, isBot: true })),
  ];
  const room = (players, isPublic = false) => ({ code: 'ABCDE', phase: 'match', maxPlayers: 12, players, settings: { isPublic } });
  assert.equal(roomJoinable(room(humans(2, 10))), true, 'bots make way for a friend');
  assert.equal(roomJoinable(room(humans(12))), false, 'twelve humans: full');
  assert.equal(roomJoinable(room(humans(3)), { guided: true }), false, 'a newcomer\'s guided match takes nobody by code');
  assert.equal(roomJoinable(room(humans(3), true), { finished: true }), false, 'a finished public room takes nobody');
  assert.equal(roomJoinable(room(humans(3), false), { finished: true }), true, 'a private room\'s lobby follows its match');
  assert.equal(roomJoinable(null), false);
});

test('CrazyGames settings: chat and the platform mute follow the SDK and its change listener; nothing else changes', async (t) => {
  const h = harness(t);
  const seen = [];
  h.env.onSettings = (s) => seen.push({ ...s });
  const cg = throttledCrazySdk(h, { settings: { disableChat: true } });
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  assert.deepEqual(portal.getSettings(), { chat: false, muteAudio: false }, 'chat waits for the chunk and its filter');
  await portal.install(crazyMod).ready;
  assert.deepEqual(portal.getSettings(), { chat: false, muteAudio: false });
  assert.equal(portal.chatEnabled(), false);
  const changes = [];
  const off = portal.onSettingsChange((s) => changes.push({ ...s }));
  cg.listeners.settings[0]({ disableChat: false, muteAudio: true });
  assert.deepEqual(portal.getSettings(), { chat: true, muteAudio: true });
  assert.equal(portal.chatEnabled(), true);
  assert.deepEqual(changes, [{ chat: true, muteAudio: true }]);
  off();
  cg.listeners.settings[0]({ disableChat: true, muteAudio: true });
  assert.equal(changes.length, 1, 'an unsubscribed listener hears nothing');
  assert.deepEqual(seen.at(-1), { chat: false, muteAudio: true }, 'the app hears every change');

  const plain = createPortal({}, harness(t).env);
  assert.deepEqual(plain.getSettings(), { chat: true, muteAudio: false }, 'the normal site: chat on, never muted');
  assert.equal(plain.chatEnabled(), true);
  assert.equal(plain.filterText('fuck'), 'fuck', 'and its text untouched');
});

test('Poki (9.14): player chat is off framed or not; CrazyGames and the normal site keep their rules', async (t) => {
  const page = (framed) => {
    const win = { location: { ancestorOrigins: framed ? ['https://www.poki.com'] : [] }, document: { referrer: '' } };
    win.self = win;
    win.top = framed ? {} : win;
    return win;
  };
  for (const framed of [true, false]) {
    const h = harness(t);
    const win = page(framed);
    win.PokiSDK = pokiSdk(h.state.calls).PokiSDK;
    const portal = createPortal({ portal: 'poki' }, { ...h.env, window: win });
    assert.equal(portal.framed, framed);
    await portal.init();
    assert.equal(portal.chatEnabled(), false, `Poki framed=${framed}: no player chat`);
    assert.deepEqual(portal.getSettings(), { chat: false, muteAudio: false }, `Poki framed=${framed}: chat off`);
  }

  const crazy = createPortal({ portal: 'crazygames' }, harness(t).env);
  assert.equal(crazy.chatEnabled(), false, 'CrazyGames unchanged: chat waits for its chunk');
  assert.deepEqual(crazy.getSettings(), { chat: false, muteAudio: false });

  const plain = createPortal({}, harness(t).env);
  assert.equal(plain.chatEnabled(), true, 'the normal site unchanged: chat on');
  assert.deepEqual(plain.getSettings(), { chat: true, muteAudio: false });
});

test('CrazyGames text filter: in the CrazyGames chunk; until it is installed player chat is held back', async (t) => {
  const h = harness(t);
  throttledCrazySdk(h);
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  assert.equal(portal.chatEnabled(), false, 'no filter yet: no player chat');
  assert.equal(portal.filterText('shit'), 'shit');
  await portal.install(crazyMod).ready;
  assert.equal(portal.chatEnabled(), true);
  assert.equal(portal.filterText('gg you shit'), 'gg you ****');
  assert.equal(portal.filterText('Operator-0042'), 'Operator-0042');

  const blocked = harness(t, { fail: true });
  const noSdk = createPortal({ portal: 'crazygames' }, blocked.env);
  await noSdk.install(crazyMod).ready;
  assert.equal(noSdk.chatEnabled(), true, 'a blocked SDK still filters: the list is the game\'s own');
  assert.equal(noSdk.filterText('shit'), '****');
});

test('CrazyGames instant multiplayer, the join-room listener and the signed-in username', async (t) => {
  const h = harness(t);
  const cg = throttledCrazySdk(h, { instant: true, user: { username: 'Singing.Cheese_1' } });
  const portal = createPortal({ portal: 'crazygames' }, h.env);
  const joins = [];
  portal.onJoinRoom((code) => joins.push(code));
  assert.equal(portal.instantMultiplayer(), false, 'unknown before the SDK answers');
  await portal.install(crazyMod).ready;
  assert.equal(portal.instantMultiplayer(), true);
  cg.listeners.join[0]({ roomCode: 'abcde' });
  cg.listeners.join[0]({ roomCode: 'not a code!' });
  cg.listeners.join[0](null);
  assert.deepEqual(joins, ['ABCDE'], 'only a real room code reaches the game');
  assert.equal(await portal.username(), 'Singing.Cheese_1');
  cg.sdk.user.getUser = async () => null;
  assert.equal(await portal.username(), null, 'a guest has none');
  cg.sdk.user.isUserAccountAvailable = false;
  assert.equal(await portal.username(), null);

  const plain = createPortal({}, harness(t).env);
  assert.equal(plain.instantMultiplayer(), false);
  assert.equal(await plain.username(), null);
  assert.equal(typeof plain.onJoinRoom(() => {}), 'function', 'subscribing is always safe');
  assert.equal(plain.install(crazyMod), null, 'and the chunk is never installed off CrazyGames');
});

test('plainLaunch(): once the SDK has answered, a plain CrazyGames launch is its signed-in username (\'\' for none); an invite or instant multiplayer, or no CrazyGames, is null; no chunk needed', async (t) => {
  const h = harness(t);
  const cg = throttledCrazySdk(h, { user: { username: 'Singing.Cheese_1' } });
  const signedIn = createPortal({ portal: 'crazygames' }, h.env);
  assert.equal(await signedIn.plainLaunch(), 'Singing.Cheese_1', 'before the chunk is installed');
  cg.sdk.user.getUser = async () => null;
  assert.equal(await createPortal({ portal: 'crazygames' }, h.env).plainLaunch(), '', 'a guest');
  cg.sdk.user.getUser = async () => {
    throw new Error('no user service');
  };
  assert.equal(await createPortal({ portal: 'crazygames' }, h.env).plainLaunch(), '', 'a user service that throws is no user');
  cg.sdk.user.isUserAccountAvailable = false;
  assert.equal(await createPortal({ portal: 'crazygames' }, h.env).plainLaunch(), '');
  cg.sdk.game.getInviteParam = (key) => (key === 'roomCode' ? 'abcde' : null);
  assert.equal(await createPortal({ portal: 'crazygames' }, h.env).plainLaunch(), null, 'an invite');
  cg.sdk.game.getInviteParam = () => null;
  cg.sdk.game.isInstantMultiplayer = true;
  assert.equal(await createPortal({ portal: 'crazygames' }, h.env).plainLaunch(), null, 'instant multiplayer');

  const failed = createPortal({ portal: 'crazygames' }, harness(t, { fail: true }).env);
  assert.equal(await failed.plainLaunch(), '', 'no SDK (blocked or failed): a plain launch with no username, as the chunk plays it');
  assert.equal(await createPortal({ portal: 'poki' }, harness(t, { sdk: pokiSdk([]) }).env).plainLaunch(), null, 'Poki');
  assert.equal(await createPortal({}, harness(t).env).plainLaunch(), null, 'the normal site');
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

// ------------------------------------------------------------ the app on CrazyGames ---
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A room as the server sends it: `humans` players and `bots` bots. */
function roomOf(code, humans = 1, bots = 0, phase = 'lobby') {
  const players = [
    ...Array.from({ length: humans }, (_, i) => ({ id: i + 1, name: `P${i + 1}`, isBot: false })),
    ...Array.from({ length: bots }, (_, i) => ({ id: 50 + i, name: `Bot${i}`, isBot: true })),
  ];
  return { code, hostId: 1, phase, maxPlayers: 12, players, settings: { isPublic: false } };
}

/** The app booted in CrazyGames' frame against a throttled SDK, with a fake net, audio and game. */
async function crazyApp(t, { extra = {}, invite = null, settings = null, beforeInstall = null } = {}) {
  const h = harness(t);
  datedTimers(h);
  const cg = throttledCrazySdk(h, extra);
  if (invite) cg.sdk.game.getInviteParam = (key) => (key === 'roomCode' ? invite : null);
  const urls = [];
  const state = { room: null, match: null, phase: PHASE.LIVE, net: 'connecting', requests: 0 };
  const element = () => ({ classList: { add() {}, remove() {} }, style: { setProperty() {} }, addEventListener() {}, removeEventListener() {}, append() {}, appendChild() {}, remove() {}, clientWidth: 1280, clientHeight: 720 });
  const elements = new Map();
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
  const win = Object.assign(Object.create(globalThis), { CrazyGames: globalThis.CrazyGames, innerWidth: 1280, innerHeight: 720, addEventListener() {}, removeEventListener() {} });
  const mutes = [];
  const loadedMaps = [];
  const fakes = {
    net: { init() {}, connect() {}, getStatus: () => state.net, getPing: () => 0 },
    audio: { init() {}, setTransientMute: (muted) => mutes.push(muted) },
    game: {
      init() {}, getRoom: () => state.room, getMatch: () => state.match, getPhase: () => state.phase, getRemotePlayers: () => [], getLocalView: () => ({ active: false }), getRoomRequestCount: () => state.requests,
      // Training (9.3), as the real game makes it: its own room, then its LIVE match; the stop leaves that room.
      startOffline() {
        state.room = { code: 'LOCAL', hostId: 1, phase: 'match', maxPlayers: 12, players: [{ id: 1, name: 'P1', isBot: false }], settings: { isPublic: false } };
        app.ctx.events.emit(EV.ROOM_JOINED, { room: state.room, you: 1 });
        app.ctx.events.emit(EV.ROOM_STATE, { room: state.room, you: 1 });
        state.match = { matchId: -1, mapId: 'testrange', mapHash: 7 };
        app.ctx.events.emit(EV.MATCH_INCOMING, { match: state.match });
      },
      stopOffline() {
        if (!state.room) return;
        state.room = null;
        state.match = null;
        app.ctx.events.emit(EV.MATCH_CLOSED, {});
        app.ctx.events.emit(EV.ROOM_LEFT, { reason: 'left' });
      },
    },
    shell: { init() {}, claimCallsign: () => 'Operator-0042' },
  };
  let app = null;
  app = createApp({
    env: {
      ...h.env,
      window: win,
      document: doc,
      location: { search: '?portal=crazygames', pathname: '/' },
      history: { replaceState: (_a, _b, url) => urls.push(url) },
      // Saved settings, when the test has some (else none: every key at its default).
      storage: settings ? { getItem: (k) => (k === 'unkneel.settings.v1' ? JSON.stringify({ ...settings, _v: 99 }) : null), setItem() {} } : null,
      requestFrame: () => 1,
      cancelFrame() {},
    },
    subsystems: Object.keys(fakes).map((key) => ({ key, factory: 'make', load: async () => ({ make: () => fakes[key] }) })),
    // A selectable map, so a page that builds a menu backdrop would load it here.
    maps: { initMaps: async () => [], loadMap: async (id) => (loadedMaps.push(id), { id: 'testrange', hash: 7, lighting: {}, lights: [] }), isMapAvailable: () => true, selectableMaps: () => [{ id: 'drydock' }] },
    createWorld: () => ({}),
  });
  const emitted = [];
  for (const name of [EV.UI_JOIN_ROOM, EV.UI_CREATE_ROOM, EV.UI_LEAVE_ROOM, EV.UI_QUICK_PLAY]) app.ctx.events.on(name, (p) => emitted.push([name, p]));
  await app.boot();
  await app.ctx.portal.init();
  // The chunk can land after Home is up (a slow network): whatever the player did meanwhile.
  if (beforeInstall) await beforeInstall({ app, state, emit: (name, payload) => app.ctx.events.emit(name, payload) });
  app.ctx.portal.install(crazyMod, app.ctx);
  await settle();
  t.after(() => app.dispose());
  const emit = (name, payload) => app.ctx.events.emit(name, payload);
  const connect = async () => {
    state.net = 'open';
    emit(EV.NET_STATUS, { status: 'open' });
    await settle();
  };
  const joinRoom = async (room) => {
    state.room = room;
    emit(EV.ROOM_JOINED, { room, you: 1 });
    emit(EV.ROOM_STATE, { room, you: 1 });
    await settle();
  };
  const later = (ms) => {
    h.state.now += ms;
    runDue(h);
  };
  return { h, cg, app, state, urls, mutes, emitted, emit, connect, joinRoom, later, loadedMaps };
}

test('CrazyGames app: an invite joins its room from Home once connected, under the player\'s name, and the room is reported as it fills', async (t) => {
  const c = await crazyApp(t, { invite: 'abcde' });
  assert.deepEqual(c.emitted, [], 'nothing before the connection is up');
  await c.connect();
  assert.equal(c.emitted.length, 1);
  const [name, payload] = c.emitted[0];
  assert.equal(name, EV.UI_JOIN_ROOM, 'straight in: no callsign dialog');
  assert.equal(payload.code, 'ABCDE');
  assert.equal(payload.name, 'Operator-0042', 'under the name Home shows (the shell claims it)');
  await c.joinRoom(roomOf('ABCDE', 3, 6));
  assert.equal(c.app.getState(), 'lobby');
  assert.deepEqual(c.cg.sent.filter((s) => s.startsWith('room:')), ['room:ABCDE:open:ABCDE']);
  c.later(100);
  c.emit(EV.ROOM_STATE, { room: (c.state.room = roomOf('ABCDE', 12)), you: 1 });
  await settle();
  c.later(400);
  assert.deepEqual(c.cg.sent.filter((s) => s.startsWith('room:')), ['room:ABCDE:open:ABCDE', 'room:ABCDE:closed:ABCDE'], 'full: closed to friends');
  assert.deepEqual(c.urls, [], 'the frame\'s address (its invite parameters) is never rewritten');
  assert.deepEqual(c.cg.dropped, []);
});

test('CrazyGames app: instant multiplayer opens a private room; an invite accepted in a room leaves it and joins the friend\'s', async (t) => {
  const c = await crazyApp(t, { extra: { instant: true } });
  await c.connect();
  assert.deepEqual(c.emitted.map(([n, p]) => [n, p.settings]), [[EV.UI_CREATE_ROOM, { isPublic: false, mode: 'tdm' }]], 'a private room in the mode this browser chose, Classic to begin with');
  await c.joinRoom(roomOf('KMNPQ'));
  assert.equal(c.app.getState(), 'lobby');
  assert.deepEqual(c.cg.sent.filter((s) => s.startsWith('room:')), ['room:KMNPQ:open:KMNPQ'], 'joinable at once');
  c.later(1000);
  c.cg.listeners.join[0]({ roomCode: 'fghjk' });
  assert.equal(c.emitted.at(-1)[0], EV.UI_LEAVE_ROOM, 'out of this room first');
  c.state.room = null;
  c.emit(EV.ROOM_LEFT, { reason: 'left' });
  await settle();
  assert.deepEqual(c.emitted.at(-1), [EV.UI_JOIN_ROOM, { name: c.emitted.at(-1)[1].name, code: 'FGHJK' }]);
  assert.ok(c.cg.sent.includes('room:left'));
  c.cg.listeners.join[0]({ roomCode: 'FGHJK' });
  await c.joinRoom(roomOf('FGHJK', 2));
  c.cg.listeners.join[0]({ roomCode: 'FGHJK' });
  assert.equal(c.emitted.filter(([n]) => n === EV.UI_LEAVE_ROOM).length, 1, 'an invite to the room the player is in changes nothing');
  // The connection lost: out of the room as far as CrazyGames knows, too.
  c.later(1000);
  c.state.room = null;
  c.emit(EV.ROOM_LEFT, { reason: 'disconnected' });
  await settle();
  assert.equal(c.cg.sent.at(-1), 'room:left');
  assert.deepEqual(c.cg.dropped, []);
});

test('CrazyGames app: Training is gameplay (a start in it, a stop out of it), its room is never reported, and an invite in Training leaves it and joins from Home', async (t) => {
  const c = await crazyApp(t);
  await c.connect();
  assert.deepEqual(c.emitted.map(([n]) => n), [EV.UI_QUICK_PLAY], 'the plain launch\'s Quick Play');
  // That match played and left: Home, nothing under way.
  c.state.requests = 1;
  c.later(2000);
  const told = [];
  const roomJoined = c.app.ctx.portal.roomJoined;
  c.app.ctx.portal.roomJoined = (code, joinable) => (told.push(code), roomJoined(code, joinable));
  c.emit(EV.UI_TRAINING, {});
  await settle();
  assert.equal(c.app.getState(), 'live', 'in the range');
  c.later(1500);
  assert.ok(c.cg.sent.includes('gameplayStart'), 'Training is gameplay');
  assert.deepEqual(c.cg.sent.filter((x) => x.startsWith('room:') && x !== 'room:left'), [], 'Training\'s room is never reported: no invite link to a room that does not exist');
  assert.deepEqual(c.urls, [], 'and no address');
  assert.deepEqual(told, [], 'neither the app nor the CrazyGames chunk names it to the portal (whatever its code)');
  // A friend's invite while in the range.
  c.later(1500);
  c.cg.listeners.join[0]({ roomCode: 'fghjk' });
  await settle();
  assert.equal(c.app.getState(), 'menu', 'out of Training (in the page)');
  assert.equal(c.app.ctx.session.offline, false);
  assert.deepEqual(c.emitted.at(-1), [EV.UI_JOIN_ROOM, { name: c.emitted.at(-1)[1].name, code: 'FGHJK' }], 'and into the friend\'s room from Home, connected all along');
  c.later(1500);
  assert.equal(c.cg.sent.filter((x) => x === 'gameplayStart').length, c.cg.sent.filter((x) => x === 'gameplayStop').length, 'every start has its stop');
  assert.equal(c.cg.sent.filter((x) => x.startsWith('gameplay')).at(-1), 'gameplayStop', 'out of Training is a stop');
  assert.deepEqual(c.cg.dropped, []);
});

test('CrazyGames app: a launch\'s own Quick Play is never armed while Training opens, so no later visit to Home fires it', async (t) => {
  // The chunk (or the SDK) answers late, while the player has already pressed TRAINING (Home up, the session offline).
  const c = await crazyApp(t, { beforeInstall: ({ app }) => app.ctx.session.begin({ map: 'testrange', dummies: 5 }) });
  c.emit(EV.UI_LEAVE_ROOM, {});
  assert.equal(c.app.ctx.session.offline, false, 'left again (or it did not open): Home');
  await c.connect();
  assert.deepEqual(c.emitted.filter(([n]) => n !== EV.UI_LEAVE_ROOM), [], 'nothing armed for this visit to Home: the player chose Training');
});

test('CrazyGames app: TRAINING pressed while Home still connects drops the plain launch\'s armed Quick Play; LEAVE TRAINING is Home, never matchmaking', async (t) => {
  const c = await crazyApp(t);
  // The launch is armed (a plain launch: Quick Play), waiting for the socket.
  c.emit(EV.UI_TRAINING, {});
  await settle();
  assert.equal(c.app.getState(), 'live', 'in the range');
  await c.connect();
  c.later(1500);
  c.emit(EV.UI_LEAVE_ROOM, {});
  await settle();
  assert.equal(c.app.getState(), 'menu');
  assert.deepEqual(c.emitted.filter(([n]) => n === EV.UI_QUICK_PLAY || n === EV.UI_JOIN_ROOM || n === EV.UI_CREATE_ROOM), [], 'the player chose Training: no matchmaking behind their back');
  // An invite is another matter: it waits through Training and joins from Home once the player is back.
  const d = await crazyApp(t, { invite: 'abcde' });
  d.emit(EV.UI_TRAINING, {});
  await settle();
  await d.connect();
  assert.equal(d.app.getState(), 'live', 'Training plays on while the invite waits');
  assert.deepEqual(d.emitted.filter(([n]) => n === EV.UI_JOIN_ROOM), []);
  d.later(1500);
  d.emit(EV.UI_LEAVE_ROOM, {});
  await settle();
  assert.deepEqual(d.emitted.filter(([n]) => n === EV.UI_JOIN_ROOM).map(([, p]) => p.code), ['ABCDE'], 'then the room of the friend');
});

test('CrazyGames app: the platform mute holds across an ad, never touches the saved preference; the signed-in username is the callsign', async (t) => {
  const c = await crazyApp(t, { extra: { settings: { muteAudio: true }, user: { username: 'Singing.Cheese_1' } } });
  assert.equal(c.app.ctx.settings.get('callsign'), 'Singing.Cheese_1', 'friends see the CrazyGames name');
  assert.equal(c.mutes.at(-1), true, 'silent as the platform asks');
  c.cg.sdk.ad.requestAd = (_type, callbacks) => {
    callbacks.adStarted();
    callbacks.adFinished();
  };
  await c.app.ctx.portal.commercialBreak();
  assert.equal(c.mutes.at(-1), true, 'an ad ending does not unmute what the platform muted');
  c.cg.listeners.settings[0]({ muteAudio: false, disableChat: false });
  assert.equal(c.mutes.at(-1), false);
  assert.equal(c.app.ctx.settings.get('muted'), false, 'the saved preference never changes');
});
test('CrazyGames app: a plain launch goes straight into Quick Play once, builds no menu backdrop and starts on the low preset', async (t) => {
  const c = await crazyApp(t);
  assert.deepEqual(c.loadedMaps, [], 'no menu backdrop: the match\'s map is the first one built');
  assert.equal(c.app.ctx.settings.get('quality'), 'low', 'a player who never chose a preset starts on low here');
  assert.deepEqual(c.emitted, [], 'nothing before the connection is up');
  await c.connect();
  const launch = c.emitted[0];
  assert.equal(launch[0], EV.UI_QUICK_PLAY, 'into a match with no click');
  assert.equal(launch[1].name, 'Operator-0042');
  assert.equal(launch[1].mode, readHomeMode(), 'the launch plays the mode this browser plays (Rise to begin with; a newcomer\'s is the guided Rise match)');
  // The match comes and goes; Home after it stays Home.
  await c.joinRoom(roomOf('MNPQR', 1, 7, 'match'));
  c.state.room = null;
  c.emit(EV.ROOM_LEFT, { reason: 'left' });
  c.emit(EV.APP_STATE, { state: 'menu', prev: 'postmatch' });
  c.emit(EV.NET_STATUS, { status: 'open' });
  await settle();
  assert.equal(c.emitted.filter(([n]) => n === EV.UI_QUICK_PLAY).length, 1, 'once per page: Home is reachable after the match');
});

test('CrazyGames app: a preset the player chose is kept; Ultra starts on auto instead', async (t) => {
  for (const [stored, start] of [['ultra', 'auto'], ['medium', 'medium'], ['high', 'high']]) {
    const c = await crazyApp(t, { settings: { quality: stored } });
    assert.equal(c.app.ctx.settings.get('quality'), start, stored);
  }
});
test('CrazyGames app: a late SDK or chunk never adds a Quick Play to the one the player already asked for', async (t) => {
  // PLAY pressed on Home before the chunk was in: the request is on its way, no room yet.
  const pressed = await crazyApp(t, {
    beforeInstall: ({ state, emit }) => {
      state.net = 'open';
      state.requests = 1;
      emit(EV.UI_QUICK_PLAY, { name: 'Vik' });
    },
  });
  await pressed.connect();
  assert.equal(pressed.emitted.filter(([n]) => n === EV.UI_QUICK_PLAY).length, 1, 'only the player\'s own');
  // Already in a match by the time the SDK answered: nothing is armed for the next visit to Home.
  const inMatch = await crazyApp(t, {
    beforeInstall: ({ state, emit }) => {
      state.room = roomOf('MNPQR', 1, 7, 'match');
      emit(EV.APP_STATE, { state: 'loading', prev: 'menu' });
    },
  });
  await inMatch.connect();
  inMatch.state.room = null;
  inMatch.emit(EV.ROOM_LEFT, { reason: 'left' });
  inMatch.emit(EV.APP_STATE, { state: 'menu', prev: 'postmatch' });
  await settle();
  assert.equal(inMatch.emitted.filter(([n]) => n === EV.UI_QUICK_PLAY).length, 0, 'Home after that match stays Home');
});
test('CrazyGames chunk: answered while the app is still booting, the launch\'s Quick Play waits for Home', async () => {
  const events = createEventBus();
  let state = 'boot';
  const sent = [];
  events.on(EV.UI_QUICK_PLAY, (p) => sent.push(p));
  const ctx = {
    events,
    app: { getState: () => state },
    net: { getStatus: () => 'open' },
    game: { getRoom: () => null, getRoomRequestCount: () => 0 },
    shell: { claimCallsign: () => 'Vik' },
    settings: { get: () => 'Vik' },
  };
  const portal = {
    init: async () => ({}),
    username: async () => null,
    inviteRoomFromUrl: () => null,
    instantMultiplayer: () => false,
    onJoinRoom: () => () => {},
    onUsernameChange: () => () => {},
    roomJoined() {},
    roomLeft() {},
  };
  crazyMod.wireCrazyGames(ctx, portal);
  await settle();
  assert.deepEqual(sent, [], 'nothing while booting');
  state = 'menu';
  events.emit(EV.APP_STATE, { state: 'menu', prev: 'boot' });
  assert.deepEqual(sent, [{ name: 'Vik', mode: readHomeMode() }], 'on reaching Home, in the mode this browser plays');
});
test('portal: framed only inside a real CrazyGames page (ancestor origin or referrer); the URL opened on its own is not', async () => {
  const { framedByCrazyGames, framedByPoki } = await import('../client/src/platform/portal.js');
  const top = {};
  const page = ({ framed = true, ancestors = [], referrer = '' } = {}) => {
    const win = { location: { ancestorOrigins: ancestors.length || framed ? Object.assign([...ancestors], { length: ancestors.length }) : undefined }, document: { referrer } };
    win.self = win;
    win.top = framed ? top : win;
    return win;
  };
  assert.equal(framedByCrazyGames(page({ ancestors: ['https://www.crazygames.com'] })), true);
  assert.equal(framedByCrazyGames(page({ ancestors: ['https://games.crazygames.com', 'https://www.crazygames.com'] })), true);
  assert.equal(framedByCrazyGames(page({ ancestors: ['https://www.crazygames.co.uk'] })), true);
  assert.equal(framedByCrazyGames(page({ referrer: 'https://www.crazygames.com/game/unkneel' })), true, 'Firefox: the referrer');
  assert.equal(framedByCrazyGames(page({ framed: false, referrer: 'https://www.crazygames.com/' })), false, 'not framed: opened on its own');
  assert.equal(framedByCrazyGames(page({ framed: false })), false);
  assert.equal(framedByCrazyGames(page({ ancestors: ['http://localhost:5173'] })), false, 'a local test page');
  assert.equal(framedByCrazyGames(page({ ancestors: ['https://crazygames.evil.example'] })), false);
  assert.equal(framedByCrazyGames(page({ ancestors: ['https://notcrazygames.com'] })), false);
  assert.equal(framedByCrazyGames(page({ referrer: 'not a url' })), false);
  assert.equal(framedByCrazyGames(null), false);
  // createPortal exposes it for the hello: framed by that portal only.
  const framedWin = page({ ancestors: ['https://www.crazygames.com'] });
  assert.equal(createPortal({ portal: 'crazygames' }, { window: framedWin, document: framedWin.document }).framed, true);
  assert.equal(createPortal({ portal: 'poki' }, { window: framedWin, document: framedWin.document }).framed, false);
  const pokiWin = page({ ancestors: ['https://www.poki.com'] });
  assert.equal(framedByPoki(pokiWin), true);
  assert.equal(framedByPoki(page({ referrer: 'https://www.poki.com/g/x' })), true, 'Poki: the referrer');
  assert.equal(framedByPoki(page({ framed: false, referrer: 'https://www.poki.com/' })), false, 'Poki opened on its own is not framed');
  assert.equal(framedByPoki(page({ ancestors: ['https://poki.evil.example'] })), false);
  assert.equal(framedByPoki(framedWin), false, 'a CrazyGames frame is not a Poki frame');
  assert.equal(framedByPoki(null), false);
  assert.equal(createPortal({ portal: 'poki' }, { window: pokiWin, document: pokiWin.document }).framed, true);
  const alone = page({ framed: false });
  assert.equal(createPortal({ portal: 'crazygames' }, { window: alone, document: alone.document }).framed, false);
});
