// The app state machine, boot sequence, match load sequence and frame-loop
// error isolation (CONTRACT 7.1, 7.3, 7.5) against fake subsystems, under Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, SUBSYSTEMS, KNIFE_WAIT_MAX_MS, FX_WAIT_MAX_MS, MATCH_WARM_MAX_MS, BOOT_LAUNCH_SHARE, LAUNCH_HOLD_MS, LAUNCH_FADE_MS, LAUNCH_SAY_MS, MAP_LOAD_MAX_MS, WORLD_IDLE_MAX_MS } from '../client/src/app.js';
import { EV } from '../shared/events.js';
import { PHASE } from '../shared/constants.js';
import { readHomeMode } from '../client/src/core/homeMode.js';
import { createDebug } from '../client/src/core/debug.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 6; i++) await tick();
};

function fakeEnv(search = '') {
  const element = () => ({ classList: { add() {}, remove() {} }, remove() {}, append() {}, appendChild() {}, addEventListener() {}, removeEventListener() {}, style: {}, textContent: '', clientWidth: 1280, clientHeight: 720 });
  const elements = {};
  const listeners = {};
  const urls = [];
  const assigned = [];
  const scripts = [];
  const env = {
    urls,
    scripts,
    elements,
    window: { addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 720 },
    document: {
      hidden: false, pointerLockElement: null, exitPointerLock() {},
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
      createElement: (tagName) => ({ tagName }),
      head: {
        appendChild(script) {
          scripts.push(script);
          queueMicrotask(() => script.onerror?.());
        },
      },
      getElementById: (id) => elements[id] || (elements[id] = element()),
    },
    location: { search, pathname: '/game/', assign: (url) => assigned.push(url) },
    assigned,
    history: { replaceState: (a, b, url) => urls.push(url) },
    storage: null,
    now: () => 0,
    requestFrame: () => 1,
    cancelFrame() {},
  };
  env.listeners = listeners;
  return env;
}

const MAP = { id: 'testrange', hash: 77, lighting: {}, lights: [], cinematic: [] };

/** An app with a fake net, game, environment and two recording subsystems. */
async function harness({ search = '', broken = null, phase = PHASE.PREROUND, loadMap = null, createWorld = null, mapLoadMaxMs = 0, worldIdleMaxMs = 0, hordeLoad = null, fxWaitMaxMs = 0 } = {}) {
  const env = fakeEnv(search);
  const calls = [];
  const state = { room: null, match: null, phase };
  const record = (key) => ({
    init() {
      calls.push(`${key}.init`);
      if (broken === key) throw new Error(`${key} is broken`);
    },
    onMatchStart: (match, mapDef) => calls.push(`${key}.start:${match.matchId}:${mapDef.id}`),
    onMatchEnd: () => calls.push(`${key}.end`),
    update: () => calls.push(`${key}.update`),
  });
  let app = null;
  let sessions = 0;
  const fakes = {
    net: { ...record('net'), connects: 0, status: 'idle', connect() { fakes.net.connects++; fakes.net.status = 'open'; }, getStatus: () => fakes.net.status, getPing: () => 0 },
    engine: { ...record('engine'), render: () => calls.push('engine.render'), setLighting() {}, setStaticLights() {}, getStats: () => ({ drawCalls: 0, triangles: 0, textures: 0, geometries: 0 }) },
    environment: { ...record('environment'), current: null, buildMap: async (mapDef) => (fakes.environment.current = { mapDef, dispose() {} }) },
    game: {
      ...record('game'), getRoom: () => state.room, getMatch: () => state.match, getPhase: () => state.phase, getRemotePlayers: () => [], getLocalView: () => ({ active: false }),
      // As the real one (9.3): a moment later its room, then its LIVE match; the stop leaves that room (8.6).
      startOffline() {
        calls.push(`game.startOffline:${app.ctx.session.kind}`);
        setTimeout(() => {
          if (!app.ctx.session.offline || state.room) return;
          state.room = { code: 'LOCAL', phase: 'match', players: [] };
          app.ctx.events.emit(EV.ROOM_JOINED, { room: state.room, you: 1 });
          state.phase = PHASE.LIVE;
          state.match = { matchId: -++sessions, mapId: 'testrange', mapHash: MAP.hash };
          app.ctx.events.emit(EV.MATCH_INCOMING, { match: state.match });
        }, 0);
      },
      stopOffline() {
        calls.push(`game.stopOffline:${app.ctx.session.kind}`);
        if (!state.room) return;
        const was = app.isInMatch();
        state.room = null;
        state.match = null;
        if (was) app.ctx.events.emit(EV.MATCH_CLOSED, {});
        app.ctx.events.emit(EV.ROOM_LEFT, { reason: 'left' });
      },
    },
    hud: record('hud'),
    ...(hordeLoad ? { characters: { ...record('characters'), loadZombieScene: hordeLoad } } : {}),
  };
  const subsystems = Object.keys(fakes).map((key) => ({ key, factory: 'make', load: async () => ({ make: () => fakes[key] }) }));
  app = createApp({
    env,
    subsystems,
    createWorld: createWorld || ((mapDef) => ({ of: mapDef.id })),
    maps: { initMaps: async () => [], loadMap: loadMap || (async (id) => ({ ...MAP, id })), isMapAvailable: () => true, selectableMaps: () => [] },
    ...(mapLoadMaxMs ? { mapLoadMaxMs } : {}),
    ...(worldIdleMaxMs ? { worldIdleMaxMs } : {}),
    ...(fxWaitMaxMs ? { fxWaitMaxMs } : {}),
  });
  const netErrors = [];
  const netPayloads = [];
  app.ctx.events.on(EV.NET_ERROR, (p) => { netErrors.push(p.code); netPayloads.push(p); });
  const states = [];
  app.ctx.events.on(EV.APP_STATE, (p) => states.push(`${p.prev}>${p.state}`));
  const resizes = [];
  app.ctx.events.on(EV.RESIZE, (p) => resizes.push(p));
  await app.boot();
  await settle();
  const emit = (name, payload) => app.ctx.events.emit(name, payload);
  /** Server says: a match on `mapId` begins. */
  const incoming = async (matchId = 1, mapHash = MAP.hash, mapId = 'testrange', mode = null) => {
    state.match = { matchId, mapId, mapHash, ...(mode ? { mode } : {}) };
    emit(EV.MATCH_INCOMING, { match: state.match });
    await settle();
  };
  /** Tab visibility change, as the browser fires it. */
  const visibility = (hidden) => {
    env.document.hidden = hidden;
    for (const fn of [...(env.listeners.visibilitychange || [])]) fn();
  };
  return { app, ctx: app.ctx, env, calls, states, resizes, fakes, state, emit, incoming, visibility, netErrors, netPayloads };
}

test('the presentation steps take the bent time; the simulation never does', async () => {
  const h = await harness();
  const seen = [];
  h.fakes.game.update = (dt, frame) => {
    frame.scale = 0.5;
    seen.push(['game', dt]);
  };
  h.fakes.environment.update = (dt) => seen.push(['environment', dt]);
  h.fakes.hud.update = (dt) => seen.push(['hud', dt]);
  h.app.frame(16);
  seen.length = 0;
  h.app.frame(32);
  const by = Object.fromEntries(seen.map(([k, dt]) => [k, dt]));
  assert.ok(by.game > 0.005 && by.game < 0.02, 'the simulation took the real time');
  assert.ok(Math.abs(by.environment - by.game * 0.5) < 1e-9, 'the world drew on the bent time');
  assert.ok(Math.abs(by.hud - by.game) < 1e-9, 'the HUD kept its own clock');
  // A frame the game did not touch runs at the world's own speed: the factor is reset every frame.
  seen.length = 0;
  h.fakes.game.update = () => {};
  h.app.frame(48);
  assert.equal(seen[0][0], 'environment');
  assert.ok(Math.abs(seen[0][1] - 0.016) < 1e-9, 'and the world is at its own speed again');
});

test('the subsystem table lists the twelve modules in the contract init order', () => {
  assert.deepEqual(SUBSYSTEMS.map((s) => s.key), ['net', 'engine', 'materials', 'weaponModels', 'environment', 'characters', 'viewmodel', 'fx', 'audio', 'game', 'hud', 'shell']);
  assert.deepEqual(SUBSYSTEMS.map((s) => s.factory), [
    'createNet', 'createEngine', 'createMaterials', 'createWeaponModels', 'createEnvironment', 'createCharacters', 'createViewmodel',
    'createFx', 'createAudio', 'createGame', 'createHud', 'createShell',
  ]);
});

test('boot initialises in order, resizes once, connects once and enters the menu', async () => {
  const h = await harness();
  assert.deepEqual(h.calls.filter((c) => c.endsWith('.init')), ['net.init', 'engine.init', 'environment.init', 'game.init', 'hud.init']);
  assert.deepEqual(h.states, ['boot>menu']);
  assert.deepEqual(h.resizes, [{ width: 1280, height: 720 }]);
  assert.equal(h.fakes.net.connects, 1);
  assert.equal(h.app.getState(), 'menu');
  assert.equal(h.app.isInMatch(), false);
  assert.equal(h.env.window.__unkneel.app, h.app);
  assert.equal(h.env.window.__unkneel.state(), 'menu');
  assert.equal(h.env.window.__unkneel.ready, false);
});

test('the app with no portal query inserts no SDK script', async () => {
  const h = await harness();
  assert.deepEqual(h.env.scripts, []);
  h.app.dispose();
});

test('boot reports the share of steps done to the splash\'s line: no words, no percentage; it only grows; the controller is told the next step', async () => {
  const env = fakeEnv();
  const seen = [];
  // Each subsystem reads the line as its init starts: the share of steps already done.
  const record = () => ({
    init() {
      seen.push(env.elements['boot-fill'].style.transform);
    },
  });
  const fakes = { net: record(), engine: record(), shell: record() };
  const subsystems = Object.keys(fakes).map((key) => ({ key, factory: 'make', load: async () => ({ make: () => fakes[key] }) }));
  const app = createApp({
    env,
    subsystems,
    createWorld: () => ({}),
    maps: { initMaps: async () => [], loadMap: async (id) => ({ ...MAP, id }), isMapAvailable: () => true, selectableMaps: () => [] },
  });
  // main.js reports the fonts/styles step before boot; 2 + 3 subsystems = 5 steps in total.
  app.bootStep(0);
  assert.equal(env.elements['boot-fill'].style.transform, 'scaleX(0.000)');
  await app.boot();
  assert.deepEqual(seen, ['scaleX(0.400)', 'scaleX(0.600)', 'scaleX(0.800)']);
  assert.equal(env.elements['boot-fill'].style.transform, 'scaleX(1.000)');
  for (const gone of ['boot-stage', 'boot-pct']) assert.equal(env.elements[gone], undefined, `nothing writes ${gone}`);
  // A late, smaller report never moves the line back.
  app.bootStep(1);
  assert.equal(env.elements['boot-fill'].style.transform, 'scaleX(1.000)');
  app.dispose();
  // With index.html's controller, the share and where the next step ends go to it instead.
  const env2 = fakeEnv();
  const calls = [];
  env2.window.__bootProgress = (done, next) => calls.push([done, next]);
  const app2 = createApp({ env: env2, subsystems: [], createWorld: () => ({}), maps: { initMaps: async () => [], loadMap: async (id) => ({ ...MAP, id }), isMapAvailable: () => true, selectableMaps: () => [] } });
  app2.bootStep(0);
  await app2.boot();
  assert.deepEqual(calls, [[0, 0.5], [0.5, 1], [1, 1]]);
  app2.dispose();
});

test('a broken subsystem still advances the boot line to the end, and the splash hands over to Home', async () => {
  const env = fakeEnv();
  const landed = [];
  env.window.__bootLand = (mark) => landed.push(mark);
  const subsystems = [
    { key: 'engine', factory: 'make', load: async () => ({ make: () => ({ init() { throw new Error('broken'); } }) }) },
    { key: 'game', factory: 'make', load: async () => ({ make: () => ({ init() {} }) }) },
  ];
  const app = createApp({
    env,
    subsystems,
    createWorld: () => ({}),
    maps: { initMaps: async () => [], loadMap: async (id) => ({ ...MAP, id }), isMapAvailable: () => true, selectableMaps: () => [] },
  });
  await app.boot();
  assert.equal(env.elements['boot-fill'].style.transform, 'scaleX(1.000)');
  assert.equal(app.getState(), 'menu');
  assert.equal(landed.length, 1, 'the splash is told once: glide onto Home\'s mark (or fade without one)');
  app.dispose();
});

test('window.__unkneel.stats() reports the scope lens\'s draw calls (CONTRACT 9.1, 11.2)', async () => {
  const h = await harness();
  const stats = h.env.window.__unkneel.stats;
  assert.deepEqual(Object.keys(stats()), ['fps', 'frameMs', 'drawCalls', 'triangles', 'textures', 'geometries', 'ping', 'players', 'lensCalls']);
  assert.equal(stats().lensCalls, 0, 'an engine that reports no lens');
  h.fakes.engine.getStats = () => ({ drawCalls: 120, triangles: 9000, textures: 0, geometries: 0, lensCalls: 37, lensTriangles: 4000 });
  assert.deepEqual([stats().drawCalls, stats().lensCalls], [120, 37]);
});

test('window.__unkneel is published on a loopback host or with no location (the Node harness), never on a public or LAN host (11.2)', () => {
  const publishes = (hostname) => {
    const win = { addEventListener() {}, ...(hostname === undefined ? {} : { location: { hostname } }) };
    createDebug({ events: { emit() {} }, params: { debug: false }, win }).install({ app: { getState: () => 'menu' } });
    return win.__unkneel !== undefined;
  };
  for (const host of ['localhost', '127.0.0.1', '::1', '[::1]']) assert.equal(publishes(host), true, `${host} publishes __unkneel`);
  for (const host of ['unkneel.pages.dev', 'example.com', '192.168.1.5']) assert.equal(publishes(host), false, `${host} must not publish __unkneel`);
  assert.equal(publishes(undefined), true, 'a fake win with no location still publishes (the harness behaviour)');
});

test('a subsystem whose init throws is reported and left out; the app still boots', async () => {
  const h = await harness({ broken: 'engine' });
  assert.equal(h.ctx.engine, null);
  assert.ok(h.ctx.debug.errors.some((e) => e.source === 'engine.init' && /broken/.test(e.message)));
  assert.equal(h.app.getState(), 'menu');
  assert.ok(h.ctx.game, 'later subsystems were still initialised');
  h.app.frame(16);
  assert.ok(h.calls.includes('game.update'));
});

test('a subsystem whose init throws part-way is disposed and unpublished, never left live (CONTRACT 7.3)', async () => {
  const env = fakeEnv();
  const calls = [];
  const offs = [];
  let seenCtx = null;
  const partial = {
    init(ctx) {
      seenCtx = ctx;
      calls.push('shell.init');
      offs.push(ctx.events.on(EV.RESIZE, () => calls.push('shell.resize')));
      throw new Error('shell broke mid-init');
    },
    dispose() {
      calls.push(seenCtx.shell === partial ? 'shell.dispose:published' : 'shell.dispose:unpublished');
      for (const off of offs) off();
    },
  };
  const subsystems = [
    { key: 'engine', factory: 'make', load: async () => ({ make: () => ({ init() {} }) }) },
    { key: 'shell', factory: 'make', load: async () => ({ make: () => partial }) },
  ];
  const app = createApp({ env, subsystems, createWorld: () => ({}), maps: { initMaps: async () => [], loadMap: async (id) => ({ ...MAP, id }), isMapAvailable: () => true, selectableMaps: () => [] } });
  await app.boot();
  assert.equal(app.ctx.shell, null);
  assert.deepEqual(calls, ['shell.init', 'shell.dispose:unpublished'], 'the partial instance is torn down after its slot is cleared');
  assert.ok(app.ctx.debug.errors.some((e) => e.source === 'shell.init' && /shell broke mid-init/.test(e.message)));
  assert.equal(app.ctx.events.listenerCount(EV.RESIZE), 0, 'its subscription is gone');
  assert.equal(app.getState(), 'menu', 'boot still finishes');
  app.dispose();
});

test('a failed subsystem whose dispose also throws is still dropped and boot still finishes (CONTRACT 7.3)', async () => {
  const env = fakeEnv();
  const subsystems = [
    {
      key: 'engine',
      factory: 'make',
      load: async () => ({
        make: () => ({
          init() { throw new Error('engine broke mid-init'); },
          dispose() { throw new Error('engine dispose broke'); },
        }),
      }),
    },
    { key: 'game', factory: 'make', load: async () => ({ make: () => ({ init() {} }) }) },
  ];
  const app = createApp({ env, subsystems, createWorld: () => ({}), maps: { initMaps: async () => [], loadMap: async (id) => ({ ...MAP, id }), isMapAvailable: () => true, selectableMaps: () => [] } });
  await app.boot();
  assert.equal(app.ctx.engine, null);
  assert.ok(app.ctx.debug.errors.some((e) => e.source === 'engine.init'));
  assert.ok(app.ctx.debug.errors.some((e) => e.source === 'engine.dispose' && /engine dispose broke/.test(e.message)));
  assert.ok(app.ctx.game, 'later subsystems were still initialised');
  assert.equal(app.getState(), 'menu');
  app.dispose();
});

test('a subsystem that fails at boot is named once in a player-facing toast; a healthy boot says nothing (CONTRACT 7.3)', async () => {
  const bootWith = async (subsystems, setup) => {
    const env = fakeEnv();
    if (setup) setup(env);
    const toasts = [];
    const app = createApp({
      env,
      subsystems,
      createWorld: () => ({}),
      maps: { initMaps: async () => [], loadMap: async (id) => ({ ...MAP, id }), isMapAvailable: () => true, selectableMaps: () => [] },
    });
    app.ctx.events.on(EV.TOAST, (p) => toasts.push(p));
    await app.boot();
    return { app, env, toasts };
  };
  const ok = (key) => ({ key, factory: 'make', load: async () => ({ make: () => ({ init() {} }) }) });

  const failed = await bootWith([
    ok('engine'),
    { key: 'audio', factory: 'make', load: async () => { throw new Error('audio chunk 404'); } },
    { key: 'hud', factory: 'make', load: async () => ({ make: () => ({ init() { throw new Error('hud broke'); } }) }) },
    ok('shell'),
  ]);
  assert.equal(failed.app.ctx.audio, null);
  assert.equal(failed.app.ctx.hud, null);
  assert.equal(failed.toasts.length, 1, `one notice for the boot: ${JSON.stringify(failed.toasts)}`);
  assert.equal(failed.toasts[0].kind, 'warn');
  assert.match(failed.toasts[0].text, /Sound/);
  assert.match(failed.toasts[0].text, /The HUD/);
  assert.match(failed.toasts[0].text, /reload/i);
  assert.equal(failed.app.getState(), 'menu', 'the boot still finishes');
  failed.app.dispose();

  const healthy = await bootWith([ok('engine'), ok('audio'), ok('shell')]);
  assert.deepEqual(healthy.toasts, [], 'a healthy boot says nothing');
  healthy.app.dispose();

  // An unlabelled (dev-only) subsystem failing is reported, never named to the player.
  const dev = await bootWith([ok('engine'), { key: 'devOnly', factory: 'make', load: async () => { throw new Error('nope'); } }, ok('shell')]);
  assert.equal(dev.app.ctx.devOnly, null);
  assert.deepEqual(dev.toasts, [], 'dev-only failures stay out of the player’s way');
  dev.app.dispose();

  // Without the shell there is no toast host: the boot splash's own failure screen takes the word.
  let failCalls = 0;
  let landCalls = 0;
  const shellless = await bootWith(
    [ok('engine'), { key: 'shell', factory: 'make', load: async () => { throw new Error('shell chunk 404'); } }],
    (env) => { env.window.__bootFail = () => failCalls++; env.window.__bootLand = () => landCalls++; },
  );
  assert.equal(failCalls, 1, "the splash says Couldn't load with Retry");
  assert.equal(landCalls, 0, 'it never lands over a missing shell');
  assert.equal(shellless.app.getState(), 'menu');
  shellless.app.dispose();
});

test('room join and leave move between menu and lobby and keep the address bar in step', async () => {
  const h = await harness({ search: '?room=K7M2P' });
  assert.equal(h.ctx.params.room, 'K7M2P');
  h.state.room = { code: 'K7M2P' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  assert.equal(h.app.getState(), 'lobby');
  assert.equal(h.env.urls.at(-1), '/?room=K7M2P');
  h.emit(EV.ROOM_LEFT, { reason: 'disconnected' });
  assert.equal(h.app.getState(), 'lobby', 'the NET_STATUS row owns disconnects');
  h.state.room = null;
  h.emit(EV.ROOM_LEFT, { reason: 'left' });
  assert.equal(h.app.getState(), 'menu');
  assert.equal(h.env.urls.at(-1), '/');
  assert.equal(h.ctx.params.room, null, 'the share link is not offered again');
});

test('a match loads, starts every subsystem in order and follows the phases to the lobby', async () => {
  const h = await harness();
  h.state.room = { code: 'ABCDE' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  const ready = [];
  h.ctx.events.on(EV.MATCH_READY, (p) => ready.push(p));
  const loadedBefore = [];
  h.ctx.events.on(EV.WORLD_LOADED, () => loadedBefore.push(h.calls.filter((c) => c.includes('.start')).length));
  await h.incoming(4);
  assert.deepEqual(loadedBefore, [0], 'WORLD_LOADED fires before any onMatchStart');
  assert.deepEqual(h.calls.filter((c) => c.includes('.start')), ['net.start:4:testrange', 'engine.start:4:testrange', 'environment.start:4:testrange', 'game.start:4:testrange', 'hud.start:4:testrange']);
  assert.equal(ready.length, 1);
  assert.equal(ready[0].match, h.state.match, 'MATCH_READY carries the live match object');
  assert.equal(h.app.getState(), 'preround');
  assert.equal(h.app.getLoadedMapId(), 'testrange');
  assert.deepEqual(h.ctx.world, { of: 'testrange' });
  assert.equal(h.app.isInMatch(), true);

  h.emit(EV.PHASE_CHANGED, { phase: PHASE.LIVE, prev: PHASE.PREROUND, endsAt: 0 });
  assert.equal(h.app.getState(), 'live');
  assert.equal(h.env.window.__unkneel.ready, false, 'not ready before a live frame was rendered');
  h.app.frame(16);
  assert.equal(h.env.window.__unkneel.ready, true);
  h.emit(EV.MATCH_END, { result: {}, outcome: 'victory' });
  assert.equal(h.app.getState(), 'postmatch');
  assert.equal(h.env.window.__unkneel.ready, false);
  h.emit(EV.MATCH_CLOSED, {});
  assert.equal(h.app.getState(), 'lobby');
  assert.deepEqual(h.calls.filter((c) => c.endsWith('.end')), ['hud.end', 'game.end', 'environment.end', 'engine.end', 'net.end'], 'onMatchEnd runs in reverse init order');
  assert.deepEqual(h.states, ['boot>menu', 'menu>lobby', 'lobby>loading', 'loading>preround', 'preround>live', 'live>postmatch', 'postmatch>lobby']);
  assert.equal(h.app.getLoadedMapId(), 'testrange', 'the world stays loaded as the backdrop');
});

test('the state after loading is read from the game at that moment', async () => {
  const live = await harness({ phase: PHASE.LIVE });
  await live.incoming();
  assert.equal(live.app.getState(), 'live');
  const post = await harness({ phase: PHASE.POST });
  await post.incoming();
  assert.equal(post.app.getState(), 'postmatch');
});

test('leaving mid-match goes to the menu; without a started match onMatchEnd is not called', async () => {
  const h = await harness();
  await h.incoming();
  h.state.room = null;
  h.state.match = null;
  h.emit(EV.MATCH_CLOSED, {});
  h.emit(EV.ROOM_LEFT, { reason: 'left' });
  assert.equal(h.app.getState(), 'menu');
  assert.equal(h.calls.filter((c) => c.endsWith('.end')).length, 5);
  h.calls.length = 0;
  h.emit(EV.MATCH_CLOSED, {});
  assert.equal(h.calls.length, 0, 'MATCH_CLOSED is ignored outside a match');
});

test('Training opens in the page (7.1 UI_TRAINING): the session offline with TRAINING, the game\'s start, a match like any other; no page load, no address', async () => {
  const h = await harness({ phase: PHASE.LIVE });
  assert.equal(h.ctx.session.kind, 'online');
  // The portal is never told of Training's room (it is the client's own; 9.14).
  const told = [];
  h.ctx.portal.roomJoined = (code) => told.push(`joined:${code}`);
  h.ctx.portal.prepareInviteLink = (code) => told.push(`invite:${code}`);
  h.emit(EV.UI_TRAINING, {});
  assert.equal(h.ctx.session.offline, true);
  assert.deepEqual(h.ctx.session.options, { training: true }, 'Training\'s own options (offline.js TRAINING)');
  assert.deepEqual(h.calls.filter((c) => c.startsWith('game.startOffline')), ['game.startOffline:offline'], 'the session is offline before the game starts');
  h.emit(EV.UI_TRAINING, {});
  assert.equal(h.calls.filter((c) => c.startsWith('game.startOffline')).length, 1, 'a second press while it opens starts nothing');
  await settle();
  assert.equal(h.app.getState(), 'live');
  assert.deepEqual(h.states, ['boot>menu', 'menu>loading', 'loading>live']);
  assert.equal(h.calls.filter((c) => c === 'hud.start:-1:testrange').length, 1, 'its world loads as a match\'s');
  assert.deepEqual(h.env.urls, [], 'the address bar never shows Training\'s room');
  assert.deepEqual(h.env.assigned, [], 'no page load');
  assert.deepEqual(told, [], 'nor the portal');
  h.emit(EV.UI_TRAINING, {});
  assert.equal(h.calls.filter((c) => c.startsWith('game.startOffline')).length, 1, 'not from a match');
});

test('Training opens only from Home with no room, and only once a game exists', async () => {
  const h = await harness();
  h.state.room = { code: 'ABCDE', phase: 'lobby' };
  h.emit(EV.UI_TRAINING, {});
  assert.equal(h.ctx.session.offline, false, 'a room (a Quick Play\'s answer on Home) keeps the page online');
  h.state.room = null;
  h.emit(EV.ROOM_JOINED, { room: { code: 'ABCDE', phase: 'lobby' } });
  assert.equal(h.app.getState(), 'lobby');
  h.emit(EV.UI_TRAINING, {});
  assert.equal(h.ctx.session.offline, false, 'not from the lobby');
  assert.equal(h.calls.filter((c) => c.startsWith('game.startOffline')).length, 0);
});

test('LEAVE TRAINING closes it in the page: the session online first, then the game\'s stop; Home, connected; and again', async () => {
  const h = await harness({ phase: PHASE.LIVE });
  h.emit(EV.UI_TRAINING, {});
  await settle();
  assert.equal(h.app.getState(), 'live');
  const seen = [];
  h.ctx.events.on(EV.MATCH_CLOSED, () => seen.push(`closed:${h.ctx.session.kind}`));
  h.ctx.events.on(EV.APP_STATE, (p) => seen.push(`${p.state}:${h.ctx.session.kind}`));
  h.calls.length = 0;
  h.emit(EV.UI_LEAVE_ROOM, {});
  assert.equal(h.app.getState(), 'menu');
  assert.deepEqual(seen.sort(), ['closed:online', 'menu:online'], 'everything the leave announces sees an online page');
  assert.deepEqual(h.calls.filter((c) => c.startsWith('game.stopOffline')), ['game.stopOffline:online']);
  assert.equal(h.calls.filter((c) => c.endsWith('.end')).length, 5, 'onMatchEnd on every subsystem');
  assert.deepEqual(h.env.assigned, [], 'no page load');
  assert.equal(h.fakes.net.connects, 1, 'the page\'s own socket, untouched');
  // In again, out again.
  h.emit(EV.UI_TRAINING, {});
  await settle();
  assert.equal(h.app.getState(), 'live');
  assert.equal(h.ctx.game.getMatch().matchId, -2);
  h.emit(EV.UI_LEAVE_ROOM, {});
  assert.equal(h.app.getState(), 'menu');
  assert.equal(h.ctx.session.offline, false);
  // Online, leaving is the session's business: no page load, no stop.
  h.calls.length = 0;
  h.emit(EV.UI_LEAVE_ROOM, {});
  assert.deepEqual(h.calls.filter((c) => c.startsWith('game.stopOffline')), []);
});

test('Training left while it opens (Home still up): the session online again, the game\'s start dropped', async () => {
  const h = await harness({ phase: PHASE.LIVE });
  h.emit(EV.UI_TRAINING, {});
  h.emit(EV.UI_LEAVE_ROOM, {});
  await settle();
  assert.equal(h.ctx.session.offline, false);
  assert.equal(h.app.getState(), 'menu', 'the fake\'s late room is refused once the session is online');
  assert.deepEqual(h.calls.filter((c) => c.startsWith('game.')), ['game.init', 'game.startOffline:offline', 'game.stopOffline:online']);
});

test('a ?offline=1 deep link: no socket at boot; LEAVE TRAINING goes to Home in the page, connects, and the address loses the dev query (the portal kept)', async () => {
  const h = await harness({ search: '?offline=1&portal=poki&map=testrange&dummies=5&moving=1', phase: PHASE.LIVE });
  assert.equal(h.fakes.net.connects, 0, 'practice never connects at boot');
  assert.equal(h.ctx.session.offline, true);
  const o = h.ctx.session.options;
  assert.deepEqual([o.map, o.dummies, o.moving, o.hostile, o.knife], ['testrange', 5, true, false, false], 'the URL\'s options');
  // The game starts its own on the first menu (9.3); here, by hand.
  h.ctx.game.startOffline();
  await settle();
  assert.equal(h.app.getState(), 'live');
  h.emit(EV.UI_LEAVE_ROOM, {});
  assert.equal(h.app.getState(), 'menu');
  assert.deepEqual(h.env.assigned, [], 'no page load');
  assert.equal(h.fakes.net.connects, 1, 'the socket opens now');
  assert.equal(h.env.urls.at(-1), '/?portal=poki', 'Home\'s own address, the portal kept');
  assert.equal(h.ctx.session.offline, false);
});

test('Training through a lost connection plays on; a version error ends it first (the overlay over Home, never over a running range)', async () => {
  const h = await harness({ phase: PHASE.LIVE });
  h.emit(EV.UI_TRAINING, {});
  await settle();
  h.emit(EV.NET_STATUS, { status: 'closed', attempt: 1, intentional: false });
  assert.equal(h.app.getState(), 'live', 'a socket drop changes nothing in Training');
  h.emit(EV.NET_STATUS, { status: 'open', attempt: 0, intentional: false });
  assert.equal(h.app.getState(), 'live');
  h.emit(EV.NET_ERROR, { code: 'VERSION', message: 'Reload' });
  assert.equal(h.app.getState(), 'disconnected');
  assert.equal(h.ctx.session.offline, false, 'Training ended first');
  assert.equal(h.calls.filter((c) => c.startsWith('game.stopOffline')).length, 1);
  assert.equal(h.state.room, null);
  // Online, a lost connection in a match still disconnects.
  const online = await harness({ phase: PHASE.LIVE });
  online.state.room = { code: 'ABCDE', phase: 'match' };
  await online.incoming(1);
  assert.equal(online.app.getState(), 'live');
  online.emit(EV.NET_STATUS, { status: 'closed', attempt: 1, intentional: false });
  assert.equal(online.app.getState(), 'disconnected');
});


test('app.profile: off by default; on, it times every frame step and reports the average per frame', async () => {
  const h = await harness();
  const profile = (...args) => h.ctx.debug.exec('app.profile', ...args);
  assert.equal(profile(), null, 'nothing measured until it is switched on');
  profile('on');
  for (let i = 0; i < 10; i++) h.app.frame(16);
  const report = profile();
  assert.equal(report.frames, 10);
  for (const name of ['game.update', 'engine.render', 'hud.update']) {
    assert.ok(Number.isFinite(report.ms[name]) && report.ms[name] >= 0, `${name}: ${report.ms[name]}`);
  }
  assert.ok(Number.isFinite(report.total));
  assert.equal(profile(), null, 'reading it switches it off');
});

test('a superseded load never starts the match', async () => {
  const h = await harness();
  h.state.match = { matchId: 1, mapId: 'testrange', mapHash: MAP.hash };
  h.emit(EV.MATCH_INCOMING, { match: h.state.match });
  // The player leaves before the world is built.
  h.state.match = null;
  h.emit(EV.MATCH_CLOSED, {});
  await settle();
  assert.equal(h.app.getState(), 'menu');
  assert.equal(h.calls.filter((c) => c.includes('.start')).length, 0);
});

test('a Graveyard match loads its horde before starting; a horde that cannot load refuses the match', async () => {
  const ok = await harness({ hordeLoad: async () => ({ object: {} }) });
  await ok.incoming(1, MAP.hash, 'graveyard', 'zombies');
  assert.deepEqual(ok.netErrors, []);
  assert.equal(ok.app.getState(), 'preround');
  assert.ok(ok.calls.includes('characters.start:1:graveyard'));

  const bad = await harness({ hordeLoad: async () => null });
  const ready = [];
  bad.ctx.events.on(EV.MATCH_READY, () => ready.push(1));
  await bad.incoming(1, MAP.hash, 'graveyard', 'zombies');
  assert.deepEqual(bad.netErrors, ['LOAD_FAILED']);
  assert.equal(bad.netPayloads[0].detail, 'horde-failed', 'the detail names the horde');
  assert.equal(bad.app.getState(), 'disconnected');
  assert.deepEqual(ready, [], 'the match never becomes playable without its enemies');
});

test('a horde load that never answers is bounded: LOAD_FAILED, not an endless loading screen', async () => {
  const h = await harness({ hordeLoad: () => new Promise(() => {}), fxWaitMaxMs: 20 });
  await h.incoming(1, MAP.hash, 'graveyard', 'zombies');
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(h.netErrors, ['LOAD_FAILED']);
  assert.equal(h.netPayloads[0].detail, 'horde-timeout');
  assert.equal(h.app.getState(), 'disconnected');
});

test('a slow page (frames at or under 10 fps, or ?slow=3) stretches the match load bounds, never removes them', async (t) => {
  const never = () => new Promise(() => {});
  // Frames 200 ms apart: dt is at its 0.1 s clamp, the slow-page signal (software WebGL, a starved laptop).
  const slow = await harness({ loadMap: never, mapLoadMaxMs: 100 });
  // The tool's knob (graveyard-check --slow 3) without any slow frame.
  const param = await harness({ search: '?slow=3', loadMap: never, mapLoadMaxMs: 100 });
  // A fast page keeps the plain bound.
  const fast = await harness({ loadMap: never, mapLoadMaxMs: 100 });
  // The bounds are setTimeout deadlines: advance a mocked clock instead of sleeping. A real sleep
  // (settle's six macrotask hops plus a fixed wait) drifts past the 300 ms stretch on a loaded host,
  // which is how this test once failed in an integration run with no change to the app.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  /** Let the emitted load reach its awaited map import, which arms the deadline. */
  const drain = async () => { for (let i = 0; i < 8; i++) { t.mock.timers.tick(0); await null; } };
  const start = async (h) => {
    h.state.match = { matchId: 1, mapId: 'testrange', mapHash: MAP.hash };
    h.emit(EV.MATCH_INCOMING, { match: h.state.match });
    await drain();
  };
  /** Advance the mocked clock by `ms` and let the promises it wakes run. */
  const advance = async (ms) => { t.mock.timers.tick(ms); await drain(); };

  slow.app.frame(1000);
  slow.app.frame(1200);
  await start(slow);
  await advance(299);
  assert.deepEqual(slow.netErrors, [], 'past the desktop bound (100 ms), still loading at 3x');
  assert.equal(slow.app.getState(), 'loading');
  await advance(1);
  assert.deepEqual(slow.netErrors, ['LOAD_FAILED'], 'the stretched bound still ends the wait');
  assert.equal(slow.netPayloads[0].detail, 'map-timeout', 'the detail names the bound that gave up');
  assert.ok(slow.ctx.debug.errors.some((e) => e.source === 'loadMatch.map-timeout'), 'reported with the detail');
  assert.equal(slow.app.getState(), 'disconnected');

  await start(param);
  await advance(299);
  assert.deepEqual(param.netErrors, [], 'still loading on a ?slow=3 page');
  assert.equal(param.app.getState(), 'loading');
  await advance(1);
  assert.deepEqual(param.netErrors, ['LOAD_FAILED']);
  assert.equal(param.netPayloads[0].detail, 'map-timeout');

  await start(fast);
  await advance(99);
  assert.deepEqual(fast.netErrors, [], 'a fast page keeps the plain 100 ms bound');
  await advance(1);
  assert.deepEqual(fast.netErrors, ['LOAD_FAILED']);
  assert.equal(fast.netPayloads[0].detail, 'map-timeout');
});

test('a slow page stretches the world idle bound x3; a build that stops reporting still fails', async (t) => {
  const h = await harness({ search: '?slow=3', worldIdleMaxMs: 80 });
  h.fakes.environment.buildMap = () => new Promise(() => {});
  // Mocked clock, as in the map-bound test above: sleep-and-sample races the 240 ms deadline under load.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const drain = async () => { for (let i = 0; i < 8; i++) { t.mock.timers.tick(0); await null; } };
  h.state.match = { matchId: 1, mapId: 'testrange', mapHash: MAP.hash };
  h.emit(EV.MATCH_INCOMING, { match: h.state.match });
  await drain();
  t.mock.timers.tick(239);
  await drain();
  assert.deepEqual(h.netErrors, [], 'past the desktop idle bound (80 ms), still building at 3x');
  t.mock.timers.tick(1);
  await drain();
  assert.deepEqual(h.netErrors, ['LOAD_FAILED'], 'the stretched bound still ends the wait');
  assert.equal(h.netPayloads[0].detail, 'world-idle');
  assert.ok(h.ctx.debug.errors.some((e) => e.source === 'loadMatch.world-idle'));
  assert.equal(h.app.getState(), 'disconnected');
});

test('a horde wait extends while the loading screen still draws frames, then fails once they stop', async () => {
  const h = await harness({ hordeLoad: () => new Promise(() => {}), fxWaitMaxMs: 200 });
  await h.incoming(1, MAP.hash, 'graveyard', 'zombies');
  let t = 1000;
  // 14 frames 25 ms apart span the same ~350 ms, past the flat 200 ms bound; counting frames keeps
  // every one drawn even when a loaded host stretches the timers.
  for (let i = 0; i < 14; i++) {
    h.app.frame((t += 25));
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.deepEqual(h.netErrors, [], 'frames past the flat 200 ms bound keep the horde load alive');
  assert.equal(h.app.getState(), 'loading');
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(h.netErrors, ['LOAD_FAILED'], 'no frames for the idle bound: the wait gives up');
  assert.equal(h.netPayloads[0].detail, 'horde-timeout');
  assert.equal(h.app.getState(), 'disconnected');
});

test('a horde wait that keeps seeing frames still ends at its hard bound on a slow page', async () => {
  const h = await harness({ search: '?slow=3', hordeLoad: () => new Promise(() => {}), fxWaitMaxMs: 40 });
  await h.incoming(1, MAP.hash, 'graveyard', 'zombies');
  let t = 1000;
  const until = Date.now() + 2000;
  while (!h.netErrors.length && Date.now() < until) {
    h.app.frame((t += 15));
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.deepEqual(h.netErrors, ['LOAD_FAILED'], 'the hard bound (3 x idle x slow) still ends a stuck horde');
  assert.equal(h.netPayloads[0].detail, 'horde-timeout');
  assert.equal(h.app.getState(), 'disconnected');
});

test('a map hash mismatch is a version error: disconnected, loaded is never sent', async () => {
  const h = await harness();
  const errors = [];
  h.ctx.events.on(EV.NET_ERROR, (p) => errors.push(p.code));
  await h.incoming(1, 999);
  assert.deepEqual(errors, ['VERSION']);
  assert.equal(h.app.getState(), 'disconnected');
  assert.equal(h.calls.filter((c) => c.includes('.start')).length, 0);
});

test('a world that cannot load is a load failure: disconnected (the overlay with Retry), loaded is never sent', async () => {
  const h = await harness();
  h.fakes.environment.buildMap = async () => {
    throw Object.assign(new Error('the mesher could not load'), { code: 'WORLD_UNAVAILABLE' });
  };
  const errors = [];
  h.ctx.events.on(EV.NET_ERROR, (p) => errors.push(p.code));
  await h.incoming(1);
  assert.deepEqual(errors, ['LOAD_FAILED']);
  assert.equal(h.app.getState(), 'disconnected');
  assert.equal(h.calls.filter((c) => c.includes('.start')).length, 0, 'no world-less match');
});

test('a match whose map module rejects or comes back missing is a load failure with Reload, never a version error', async () => {
  for (const loadMap of [async () => { throw new Error('map module 404'); }, async () => undefined]) {
    const h = await harness({ loadMap });
    await h.incoming(1);
    assert.deepEqual(h.netErrors, ['LOAD_FAILED'], 'actionable: the map, not a build mismatch');
    assert.equal(h.app.getState(), 'disconnected');
    assert.equal(h.calls.filter((c) => c.includes('.start')).length, 0, 'no world-less match');
  }
});

test('a match map load that never answers is bounded: LOAD_FAILED instead of an endless loading screen', async () => {
  assert.ok(MAP_LOAD_MAX_MS >= 10000 && MAP_LOAD_MAX_MS <= 30000, String(MAP_LOAD_MAX_MS));
  const h = await harness({ loadMap: () => new Promise(() => {}), mapLoadMaxMs: 20 });
  await h.incoming(1);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(h.netErrors, ['LOAD_FAILED']);
  assert.equal(h.app.getState(), 'disconnected');
  assert.equal(h.calls.filter((c) => c.includes('.start')).length, 0);
});

test('a match world build that stops reporting progress is bounded: LOAD_FAILED, not an endless loading screen', async () => {
  assert.ok(WORLD_IDLE_MAX_MS >= 10000 && WORLD_IDLE_MAX_MS <= 60000, String(WORLD_IDLE_MAX_MS));
  const h = await harness({ worldIdleMaxMs: 30 });
  h.fakes.environment.buildMap = () => new Promise(() => {});
  await h.incoming(1);
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(h.netErrors, ['LOAD_FAILED'], 'one actionable message');
  assert.equal(h.app.getState(), 'disconnected');
  assert.equal(h.calls.filter((c) => c.includes('.start')).length, 0, 'no match without its world');
});

test('a match world build that keeps reporting progress is not cut off by the idle bound', async () => {
  const h = await harness({ worldIdleMaxMs: 200 });
  let finish;
  h.fakes.environment.buildMap = () => new Promise((r) => (finish = r));
  await h.incoming(1);
  for (let i = 0; i < 5; i++) {
    h.emit(EV.LOAD_PROGRESS, { progress: i / 10, label: 'Building geometry' });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(h.netErrors, [], 'progress keeps the build alive');
  }
  finish();
  await settle();
  assert.equal(h.app.getState(), 'preround');
});

test('a match whose world build throws is a load failure, once, not a stuck loading screen', async () => {
  const h = await harness({ createWorld: () => { throw new Error('no world'); } });
  await h.incoming(1);
  assert.deepEqual(h.netErrors, ['LOAD_FAILED'], 'one message, no duplicate');
  assert.equal(h.app.getState(), 'disconnected');
  assert.equal(h.calls.filter((c) => c.includes('.start')).length, 0);
  assert.ok(h.ctx.debug.errors.some((e) => e.source === 'loadWorld'), 'the throw is still reported');
});

test('a superseded match load that fails stays silent: no LOAD_FAILED for a match no longer wanted', async () => {
  const h = await harness();
  let releaseA;
  const gateA = new Promise((r) => (releaseA = r));
  h.fakes.environment.buildMap = async (mapDef) => {
    if (mapDef.id !== 'a') return (h.fakes.environment.current = { mapDef, dispose() {} });
    await gateA;
    throw Object.assign(new Error('the mesher could not load'), { code: 'WORLD_UNAVAILABLE' });
  };
  h.state.room = { code: 'ABCDE' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  await h.incoming(1, MAP.hash, 'a');
  await h.incoming(2, MAP.hash, 'b');
  releaseA();
  await settle();
  assert.deepEqual(h.netErrors, [], 'the newer match is unaffected');
  assert.equal(h.app.getState(), 'preround');
  assert.ok(h.calls.includes('hud.start:2:b'));
});

test('a menu backdrop whose map fails to load is only reported: no LOAD_FAILED, Home stays', async () => {
  const h = await harness({ search: '?map=testrange', loadMap: async () => { throw new Error('map module 404'); } });
  assert.deepEqual(h.netErrors, [], 'intentional preloading stays silent');
  assert.equal(h.app.getState(), 'menu');
  assert.ok(h.ctx.debug.errors.some((e) => e.source === 'backdrop'), 'but it is reported');
});

test('a lost connection shows the disconnected state except in the menu; return reconnects', async () => {
  const h = await harness();
  h.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  assert.equal(h.app.getState(), 'menu', 'the menu only changes its status line');
  await h.incoming();
  h.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  assert.equal(h.app.getState(), 'disconnected');
  assert.equal(h.calls.filter((c) => c.endsWith('.end')).length, 5, 'the running match was ended first');
  h.emit(EV.MATCH_READY, {});
  h.emit(EV.MATCH_CLOSED, {});
  assert.equal(h.app.getState(), 'disconnected', 'match events are ignored while disconnected');
  h.emit(EV.UI_RETURN_TO_MENU, {});
  assert.equal(h.app.getState(), 'menu');
  assert.equal(h.fakes.net.connects, 2);
  h.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: true });
  assert.equal(h.app.getState(), 'menu');
});

test('a drop before the match load finished (7.1/7.2): the reconnect holds the overlay for the rebind, whose MATCH_START loads the match again and sends LOADED', async () => {
  let mapCalls = 0;
  let releaseFirst = () => {};
  const h = await harness({
    mapLoadMaxMs: 1000,
    loadMap: async (id) => {
      mapCalls++;
      // The first load is still waiting on its map module when the socket drops.
      if (mapCalls === 1) await new Promise((resolve) => (releaseFirst = resolve));
      return { ...MAP, id };
    },
  });
  let ready = 0;
  h.ctx.events.on(EV.MATCH_READY, () => ready++);
  h.state.room = { code: 'ABCDE', phase: 'lobby' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  void h.incoming(4);
  await settle();
  assert.equal(h.app.getState(), 'loading', 'the map module is still on its way');
  h.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  assert.equal(h.app.getState(), 'disconnected');
  // Auto-reconnect: the seat is held, but no world was ever loaded. No state is guessed from the phase
  // the match mirrors (LOADING / PREROUND): the overlay holds for the rebind's MATCH_START.
  h.emit(EV.NET_STATUS, { status: 'open', attempt: 1, intentional: false });
  assert.equal(h.app.getState(), 'disconnected');
  // The rebind: roomState + matchStart with the match now LIVE.
  h.state.phase = PHASE.LIVE;
  h.emit(EV.MATCH_INCOMING, { match: h.state.match });
  // The interrupted load's map module arrives late: it must go stale, not fight the rebind's load.
  releaseFirst();
  await settle();
  assert.equal(h.app.getState(), 'live', 'the rebind loads the match and its fresh LIVE phase takes the app live');
  assert.equal(mapCalls, 2, 'the load ran again for the rebound seat');
  assert.equal(h.calls.filter((c) => c.startsWith('hud.start')).length, 1, 'subsystems started once, for the rebound match');
  assert.equal(ready, 1, 'MATCH_READY fires, so the session sends C2S.LOADED for the seat the server is waiting on');
  assert.ok(!h.states.includes('disconnected>preround'), `never a guessed preround (${h.states})`);
  assert.ok(h.states.includes('disconnected>loading'), `the rebind goes back through loading (${h.states})`);
  assert.deepEqual(h.netErrors, [], 'the interrupted load never failed the match');
});

test('a drop during the pre-round (7.2): the overlay holds for the rebind, whose MATCH_START names the phase it returns to with no reload', async () => {
  let mapCalls = 0;
  const h = await harness({ loadMap: async (id) => (mapCalls++, { ...MAP, id }) });
  let ready = 0;
  h.ctx.events.on(EV.MATCH_READY, () => ready++);
  h.state.room = { code: 'ABCDE', phase: 'lobby' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  await h.incoming(5);
  assert.equal(h.app.getState(), 'preround');
  assert.equal(ready, 1);
  h.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  assert.equal(h.app.getState(), 'disconnected');
  h.emit(EV.NET_STATUS, { status: 'open', attempt: 1, intentional: false });
  assert.equal(h.app.getState(), 'disconnected', 'the overlay holds until the rebind answers');
  // The rebind: roomState, then matchStart with the match now LIVE.
  h.state.phase = PHASE.LIVE;
  h.emit(EV.ROOM_STATE, { room: { code: 'ABCDE', phase: 'match' }, you: 1 });
  assert.equal(h.app.getState(), 'disconnected', 'a room still playing is not the phase: the matchStart names it');
  h.emit(EV.MATCH_INCOMING, { match: h.state.match });
  assert.equal(h.app.getState(), 'live', 'the phase the server sends now is the truth, not the stale one dropped from');
  assert.equal(mapCalls, 1, 'the loaded world stays: no second load');
  assert.equal(h.calls.filter((c) => c.startsWith('hud.start')).length, 1, 'subsystems start once');
  assert.equal(ready, 2, 'MATCH_READY answers the seat (LOADED is a stray no-op for a still-loaded held seat)');
});

test('a held drop whose rejoin is refused (the room is gone, 7.2): no phase is guessed from the open socket, the overlay stays and Return to menu works', async () => {
  const h = await harness();
  h.state.room = { code: 'ABCDE', phase: 'lobby' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  await h.incoming(7);
  assert.equal(h.app.getState(), 'preround');
  h.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  assert.equal(h.app.getState(), 'disconnected');
  // The socket comes back (welcome): the seat's rebind is still unanswered.
  h.emit(EV.NET_STATUS, { status: 'open', attempt: 1, intentional: false });
  assert.equal(h.app.getState(), 'disconnected', 'the rebind answer decides, not the open socket');
  // The server has no such room any more (a restart): the session drops the stale room and match, and says why.
  h.state.room = null;
  h.state.match = null;
  h.emit(EV.ROOM_LEFT, { reason: 'disconnected' });
  h.emit(EV.NET_ERROR, { code: 'ROOM_NOT_FOUND', message: 'No room with that code.' });
  assert.equal(h.app.getState(), 'disconnected', 'never a match without a world');
  assert.deepEqual(h.netErrors, ['ROOM_NOT_FOUND'], 'the refusal reaches the player');
  h.emit(EV.UI_RETURN_TO_MENU, {});
  assert.equal(h.app.getState(), 'menu', 'the overlay is the way out');
  assert.equal(h.fakes.net.connects, 2);
});

test('a held drop whose match ended while away (7.2): the rebind closes the kept match and lands in that room\'s lobby', async () => {
  const h = await harness();
  h.state.room = { code: 'ABCDE', phase: 'lobby' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  await h.incoming(8);
  h.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  h.emit(EV.NET_STATUS, { status: 'open', attempt: 1, intentional: false });
  assert.equal(h.app.getState(), 'disconnected');
  // The rebind: its room, now in its lobby (its match ended while this page was away).
  h.state.match = null;
  h.emit(EV.ROOM_STATE, { room: { code: 'ABCDE', phase: 'lobby' }, you: 1 });
  h.emit(EV.MATCH_CLOSED, {});
  assert.equal(h.app.getState(), 'lobby');
  assert.equal(h.calls.filter((c) => c.endsWith('.end')).length, 5, 'the kept match ended on every subsystem');
});

test('?autoplay creates a room once connected and starts the match once joined', async () => {
  const h = await harness({ search: '?autoplay=1&map=testrange&mode=ffa&bots=3' });
  const sent = [];
  h.ctx.events.on(EV.UI_CREATE_ROOM, (p) => sent.push(['create', p]));
  h.ctx.events.on(EV.UI_START_MATCH, () => sent.push(['start']));
  h.emit(EV.NET_STATUS, { status: 'open', attempt: 0, intentional: false });
  assert.deepEqual(sent, [['create', { name: 'Operator', settings: { isPublic: false, mapId: 'testrange', mode: 'ffa', botCount: 3 } }]]);
  h.state.room = { code: 'ABCDE' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  assert.deepEqual(sent[1], ['start']);
  h.emit(EV.NET_STATUS, { status: 'open', attempt: 0, intentional: false });
  assert.equal(sent.length, 2, 'only once per page load');
  assert.deepEqual(h.env.urls, [], 'dev URLs keep their query');
});

test('the frame runs in contract order and a throwing subsystem cannot stop the others', async () => {
  const h = await harness();
  h.calls.length = 0;
  h.app.frame(1000);
  assert.deepEqual(h.calls, ['game.update', 'engine.update', 'environment.update', 'hud.update', 'engine.render']);
  h.fakes.game.update = () => {
    throw new Error('game exploded');
  };
  const before = h.ctx.debug.errors.length;
  for (let i = 1; i <= 30; i++) h.app.frame(1000 + i * 16);
  const reports = h.ctx.debug.errors.slice(before).filter((e) => e.source === 'game.update');
  assert.equal(reports.length, 1, 'errors are reported at most once per second per hook');
  assert.equal(h.calls.filter((c) => c === 'engine.render').length, 31, 'every frame still rendered');
  h.app.frame(2600);
  assert.equal(h.ctx.debug.errors.filter((e) => e.source === 'game.update').length, 2);
  // While the page is hidden only the simulation side runs.
  h.calls.length = 0;
  h.fakes.game.update = () => h.calls.push('game.update');
  h.app.frame(3000, true);
  assert.deepEqual(h.calls, ['game.update']);
});

test('a hook that never recovers is switched off; one that recovers is not', async () => {
  const h = await harness();
  let failing = true;
  let calls = 0;
  h.fakes.hud.update = () => {
    calls++;
    if (failing) throw new Error('hud exploded');
  };
  for (let i = 0; i < 100; i++) h.app.frame(i * 16);
  failing = false;
  for (let i = 100; i < 200; i++) h.app.frame(i * 16);
  assert.equal(calls, 200, 'still being called after it recovered');
  failing = true;
  for (let i = 200; i < 600; i++) h.app.frame(i * 16);
  assert.ok(calls < 600, 'a permanently broken hook is disabled');
  assert.ok(h.ctx.debug.errors.some((e) => /disabled after/.test(e.message)));
});

test('a hook disabled in one match runs again in the next (CRITIQUE 24.1)', async () => {
  const h = await harness();
  let calls = 0;
  const real = () => {
    calls++;
  };
  // Drive hud.update to the 240-consecutive-failure switch-off.
  h.fakes.hud.update = () => {
    calls++;
    throw new Error('hud exploded');
  };
  for (let i = 0; i < 300; i++) h.app.frame(i * 16);
  assert.equal(calls, 240, 'the broken hook was switched off after 240 consecutive failures');
  // A new match starts (onMatchStart is the match boundary): the hook must be
  // given its chance again, not stay dead for the page's life.
  h.fakes.hud.update = real;
  await h.incoming(2);
  const before = calls;
  h.app.frame(600 * 16);
  assert.equal(calls, before + 1, 'the recovered hook runs in the new match');
});

test('a hook disabled in a match re-arms when the tab becomes visible again, not before (CRITIQUE 24.1 residual)', async () => {
  const h = await harness();
  let calls = 0;
  h.fakes.hud.update = () => {
    calls++;
    throw new Error('hud exploded');
  };
  for (let i = 0; i < 300; i++) h.app.frame(i * 16);
  assert.equal(calls, 240, 'the broken hook was switched off after 240 consecutive failures');
  for (let i = 300; i < 310; i++) h.app.frame(i * 16);
  assert.equal(calls, 240, 'without a recovery trigger the hook stays off');
  // Hiding is not recovering; coming back is.
  h.visibility(true);
  h.visibility(false);
  const reports = h.ctx.debug.errors.filter((e) => e.source === 'hud.update').length;
  h.app.frame(310 * 16);
  assert.equal(calls, 241, 'the re-armed hook runs and reports again');
  assert.ok(h.ctx.debug.errors.filter((e) => e.source === 'hud.update').length > reports, 'its next failure is reported again');
  // The budget resets with the re-arm: failures up to the new 239th do not switch it off at once.
  for (let i = 311; i < 549; i++) h.app.frame(i * 16);
  assert.equal(calls, 479, 'a full new 240-failure budget, not the spent one');
  h.app.frame(549 * 16);
  h.app.frame(550 * 16);
  assert.equal(calls, 480, 'and it switches off again only at the new 240th failure');
});

test('hidden-frame failures are reported but do not count toward the switch-off (CRITIQUE 4.9 residual)', async () => {
  const h = await harness();
  let calls = 0;
  h.fakes.game.update = () => {
    calls++;
    throw new Error('game exploded');
  };
  // 300 failures on hidden (unrendered, 100 ms) frames: past the 240 limit, but hidden
  // failures must not be spent toward it (CONTRACT 7.5: 240 consecutive *rendered* frames).
  for (let i = 0; i < 300; i++) h.app.frame(i * 100, true);
  assert.equal(calls, 300, 'the hidden loop keeps calling the hook');
  assert.ok(h.ctx.debug.errors.some((e) => e.source === 'game.update'), 'hidden failures are still reported');
  // Back visible: one (and two) rendered failures must not switch it off at once.
  h.app.frame(300 * 100);
  h.app.frame(301 * 100);
  assert.equal(calls, 302, 'the first visible failures do not inherit the hidden count');
});

test('a hook switched off for repeated errors says so once, plainly; a healthy frame loop says nothing', async () => {
  const h = await harness();
  const toasts = [];
  h.ctx.events.on(EV.TOAST, (p) => toasts.push(p));
  h.fakes.hud.update = () => {
    throw new Error('hud exploded');
  };
  for (let i = 0; i < 239; i++) h.app.frame(i * 16);
  assert.deepEqual(toasts, [], 'nothing while the hook may still recover');
  h.app.frame(239 * 16);
  assert.deepEqual(toasts, [{ text: 'The HUD stopped working — the match continues.', kind: 'warn', ms: 6000 }], 'one honest notice at the switch-off');
  for (let i = 240; i < 600; i++) h.app.frame(i * 16);
  assert.equal(toasts.length, 1, 'once per disable, never per frame');

  const healthy = await harness();
  const quiet = [];
  healthy.ctx.events.on(EV.TOAST, (p) => quiet.push(p));
  for (let i = 0; i < 250; i++) healthy.app.frame(i * 16);
  assert.deepEqual(quiet, [], 'a steady frame loop says nothing');
});

test('a state change requested inside an APP_STATE handler is announced in order', async () => {
  const h = await harness();
  const seen = [];
  h.ctx.events.on(EV.APP_STATE, (p) => {
    if (p.state === 'lobby') h.emit(EV.MATCH_INCOMING, { match: (h.state.match = { matchId: 9, mapId: 'testrange', mapHash: MAP.hash }) });
  });
  h.ctx.events.on(EV.APP_STATE, (p) => seen.push(p.state));
  h.state.room = { code: 'ABCDE' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  await settle();
  assert.deepEqual(seen.slice(0, 2), ['lobby', 'loading'], 'a later subscriber never sees loading before lobby');
});

test('with no game module the app parks the world camera itself', async () => {
  const env = fakeEnv('?cam=1,2,3,90,0');
  const camera = { position: { set: (...a) => (camera.pos = a) }, rotation: { order: '', set: (...a) => (camera.rot = a) }, updateMatrixWorld() {} };
  const engine = { init() {}, camera, update() {}, render() {} };
  const app = createApp({
    env,
    subsystems: [{ key: 'engine', factory: 'make', load: async () => ({ make: () => engine }) }, { key: 'game', factory: 'make', load: async () => { throw new Error('missing'); } }],
    maps: { initMaps: async () => [], loadMap: async () => MAP, isMapAvailable: () => false, selectableMaps: () => [] },
    createWorld: () => ({}),
  });
  await app.boot();
  app.frame(16);
  assert.equal(app.ctx.game, null);
  assert.deepEqual(camera.pos, [1, 2, 3]);
  assert.equal(camera.rotation.order, 'YXZ');
  assert.ok(Math.abs(camera.rot[1] - Math.PI / 2) < 1e-9);
});

test('match flow: a room that is playing (Quick Play, a code joined in progress) is never shown as a lobby; a public PLAY AGAIN that moves rooms keeps the summary until the match comes', async () => {
  const h = await harness();
  h.state.room = { code: 'QUICK', phase: 'match' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  assert.equal(h.app.getState(), 'menu', 'no lobby on the way');
  assert.equal(h.env.urls.at(-1), '/?room=QUICK', 'the address still follows the room');
  await h.incoming(2);
  assert.equal(h.app.getState(), 'preround');
  assert.ok(!h.states.includes('menu>lobby'), `never the lobby (${h.states})`);
  h.emit(EV.MATCH_END, { result: {}, outcome: 'victory' });
  assert.equal(h.app.getState(), 'postmatch');
  // PLAY AGAIN moved this player to another room: still the summary, the address follows.
  h.state.room = { code: 'NEXTR', phase: 'match' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 3 });
  assert.equal(h.app.getState(), 'postmatch');
  assert.equal(h.env.urls.at(-1), '/?room=NEXTR');
  await h.incoming(3);
  assert.ok(h.states.includes('postmatch>loading'), 'the summary gives way to the next match only');
  // Home's CANCEL after the room arrived: ROOM_LEFT on the menu puts the address back.
  const c = await harness();
  c.state.room = { code: 'QUICK', phase: 'match' };
  c.emit(EV.ROOM_JOINED, { room: c.state.room, you: 1 });
  c.state.room = null;
  c.emit(EV.ROOM_LEFT, { reason: 'left' });
  assert.equal(c.app.getState(), 'menu');
  assert.equal(c.env.urls.at(-1), '/');
});

test('a match load waits for the engine to prepare the scenes behind the loading screen before MATCH_READY', async () => {
  const h = await harness();
  let finish = null;
  const order = [];
  h.fakes.engine.prepareScenes = () => {
    order.push(`prepare after ${h.calls.filter((c) => c.includes('.start')).length} starts`);
    return new Promise((r) => (finish = r));
  };
  h.ctx.events.on(EV.MATCH_READY, () => order.push('ready'));
  h.state.room = { code: 'ABCDE' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  await h.incoming(5);
  assert.deepEqual(order, ['prepare after 5 starts'], 'after every onMatchStart, and MATCH_READY waits');
  assert.equal(h.app.getState(), 'loading', 'the loading screen stays up');
  finish(true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(order, ['prepare after 5 starts', 'ready']);
  assert.equal(h.app.getState(), 'preround');
});

test('the match warm-up fills the rest of the Deploying line with its real progress', async () => {
  const h = await harness();
  let tell = null;
  let finish = null;
  h.fakes.engine.prepareScenes = (onProgress) => {
    tell = onProgress;
    return new Promise((r) => (finish = r));
  };
  const progress = [];
  h.ctx.events.on(EV.LOAD_PROGRESS, (p) => progress.push(p.progress));
  h.state.room = { code: 'ABCDE' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  await h.incoming(6);
  assert.ok(progress.length > 0 && Math.max(...progress) <= 0.85 + 1e-9, 'the world build stops at its share');
  tell(0.5);
  assert.ok(Math.abs(progress.at(-1) - 0.925) < 1e-9, 'half the warm-up: half the rest');
  finish(true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(progress.at(-1), 1, 'full when the match is ready');
});

test('a match load waits for the knife\'s choreography too (the viewmodel\'s whenKnifeReady, at most KNIFE_WAIT_MAX_MS) before MATCH_READY', async () => {
  const h = await harness();
  let arrive = null;
  const asked = [];
  h.ctx.viewmodel = {
    whenKnifeReady(maxMs) {
      asked.push(maxMs);
      return new Promise((r) => (arrive = r));
    },
  };
  const order = [];
  h.ctx.events.on(EV.MATCH_READY, () => order.push('ready'));
  h.state.room = { code: 'ABCDE' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  await h.incoming(7);
  assert.deepEqual(asked, [KNIFE_WAIT_MAX_MS], 'asked once, with the cap');
  assert.ok(KNIFE_WAIT_MAX_MS <= 3000 && KNIFE_WAIT_MAX_MS < MATCH_WARM_MAX_MS, 'a short cap, inside the warm-up\'s');
  assert.deepEqual(order, [], 'the warm-up is done, the knife is not: the loading screen stays');
  assert.equal(h.app.getState(), 'loading');
  arrive(false);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(order, ['ready'], 'in (or past its cap, the Old knife standing in): the match goes on');
});

/**
 * CrazyGames' launch (CONTRACT 7.1 step 4) against a fake net the test drives: `welcome(w)` opens it
 * (NET_STATUS open), `frame(msg)` hands a frame to its watchers as `net.watch` does (the frame stays
 * queued for game), `lose()` closes it. The environment records its builds (`build:<id>`), which wait
 * for `release()`. `hold` lists subsystems whose init waits for `open(key)`. `sdk`: CrazyGames' SDK (else
 * none loads: a plain launch with no username). `mapGate[id]`: that map's module waits for the promise.
 * `guest`: the guest token the browser keeps (a returning browser by default; null: a first visit).
 */
async function launchHarness(search = '?portal=crazygames', { hold = [], sdk = null, mapGate = null, saved = null, guest = 'g.tok', launchHoldMs, launchSayMs } = {}) {
  const env = fakeEnv(search);
  // index.html's splash controller, as the app sees it: what it is told.
  const landed = [];
  const progress = [];
  env.window.__bootLand = (mark) => landed.push(mark ?? null);
  env.window.__bootProgress = (done, next, ms) => progress.push([done, next, ms]);
  const said = [];
  env.window.__bootSay = (text) => said.push(text);
  if (sdk) {
    env.window.CrazyGames = { SDK: sdk };
    env.document.head.appendChild = (script) => {
      env.scripts.push(script);
      queueMicrotask(() => script.onload?.());
    };
  }
  // Saved settings (else every key at its default).
  if (saved) env.storage = { getItem: (k) => (k === 'unkneel.settings.v1' ? JSON.stringify({ ...saved, _v: 99 }) : null), setItem() {}, removeItem() {} };
  const calls = [];
  const state = { match: null };
  const gates = {};
  const opens = {};
  for (const key of hold) gates[key] = new Promise((resolve) => (opens[key] = resolve));
  let release;
  let gate = new Promise((resolve) => (release = resolve));
  const record = (key) => ({
    init: async () => {
      calls.push(`${key}.init`);
      await gates[key];
    },
    onMatchStart() {},
    onMatchEnd() {},
  });
  const net = {
    ...record('net'),
    status: 'idle',
    welcomed: null,
    sent: [],
    watchers: [],
    /** A socket opens only from idle or closed: connect() is a no-op while connecting or open (9.2). */
    connect() {
      if (net.status !== 'idle' && net.status !== 'closed') return;
      calls.push('connect');
      net.status = 'connecting';
    },
    getStatus: () => net.status,
    getWelcome: () => net.welcomed,
    getPing: () => 0,
    getGuestToken: () => guest,
    send(str) {
      if (net.status !== 'open') return false;
      const msg = JSON.parse(str);
      net.sent.push(msg);
      calls.push(`send:${msg.t}`);
      return true;
    },
    watch(type, fn) {
      const w = { type, fn };
      net.watchers.push(w);
      return () => {
        const i = net.watchers.indexOf(w);
        if (i >= 0) net.watchers.splice(i, 1);
      };
    },
  };
  const fakes = {
    net,
    engine: { ...record('engine'), setLighting() {}, setStaticLights() {} },
    environment: {
      ...record('environment'),
      current: null,
      buildMap: async (mapDef, opts) => {
        calls.push(`build:${mapDef.id}`);
        await gate;
        if (opts?.isCancelled?.()) return null;
        return (fakes.environment.current = { mapDef, dispose: () => calls.push(`disposed:${mapDef.id}`) });
      },
    },
    characters: record('characters'),
    game: { ...record('game'), getRoom: () => null, getMatch: () => state.match, getPhase: () => PHASE.PREROUND },
    hud: record('hud'),
  };
  const subsystems = Object.keys(fakes).map((key) => ({ key, factory: 'make', load: async () => ({ make: () => fakes[key] }) }));
  const app = createApp({
    env,
    subsystems,
    createWorld: (mapDef) => ({ of: mapDef.id }),
    maps: { initMaps: async () => [], loadMap: async (id) => (mapGate?.[id] && (await mapGate[id]), { ...MAP, id }), isMapAvailable: () => true, selectableMaps: () => [{ id: 'drydock' }, { id: 'sandhaven' }] },
    ...(launchHoldMs ? { launchHoldMs } : {}),
    ...(launchSayMs ? { launchSayMs } : {}),
  });
  app.ctx.events.on(EV.APP_STATE, (p) => calls.push(`state:${p.state}`));
  app.ctx.events.on(EV.WORLD_LOADED, (p) => calls.push(`loaded:${p.mapDef.id}`));
  app.ctx.events.on(EV.MATCH_READY, () => calls.push('ready'));
  const status = (s) => app.ctx.events.emit(EV.NET_STATUS, { status: s, attempt: 0, intentional: false });
  const h = {
    app,
    env,
    calls,
    net,
    landed,
    progress,
    said,
    at: (name) => calls.indexOf(name),
    builds: () => calls.filter((c) => c.startsWith('build:')),
    quickPlays: () => net.sent.filter((m) => m.t === 'quickPlay'),
    /** Settle until `name` is in the calls (a subsystem's init begun, a build begun). */
    until: async (name) => {
      for (let i = 0; i < 60 && !calls.includes(name); i++) await tick();
      assert.ok(calls.includes(name), `never: ${name} (${calls.join(' ')})`);
    },
    open: async (key) => {
      opens[key]();
      await settle();
    },
    /** The server's welcome: the status is open. `accounts`: the server keeps accounts (a profile follows). */
    welcome: async (accounts = null) => {
      net.status = 'open';
      net.welcomed = { accounts, defaultMapId: 'drydock', maps: [] };
      status('open');
      await settle();
    },
    frame: async (msg) => {
      for (const w of [...net.watchers]) if (w.type === msg.t) w.fn(msg);
      await settle();
    },
    matchStart: (mapId) => h.frame({ t: 'matchStart', match: { matchId: 1, mapId, mapHash: MAP.hash } }),
    lose: async () => {
      net.status = 'closed';
      status('closed');
      await settle();
    },
    release: async () => {
      release();
      gate = new Promise((resolve) => (release = resolve));
      await settle();
    },
    /** Home's first frame drains the launch's matchStart: the match load (7.1). */
    incoming: async (matchId, mapId) => {
      state.match = { matchId, mapId, mapHash: MAP.hash };
      app.ctx.events.emit(EV.MATCH_INCOMING, { match: state.match });
      await settle();
    },
  };
  return h;
}

const ACCOUNTS = { google: '', dev: false, support: '' };

test('CrazyGames: the socket opens right after net\'s init, before any other subsystem\'s, for a returning browser (a guest token kept) and a first visit alike (coldstart: its handshake no longer waits for the boot); elsewhere at the end of the boot', async () => {
  for (const guest of ['g.tok', null]) {
    const h = await launchHarness('?portal=crazygames', { guest });
    await h.app.boot();
    await settle();
    assert.ok(h.at('connect') > h.at('net.init') && h.at('connect') < h.at('engine.init'), `${guest ? 'returning' : 'first visit'}: ${h.calls.join(' ')}`);
    assert.equal(h.calls.filter((c) => c === 'connect').length, 1, 'the end of the boot connects no second socket (connect is a no-op while connecting)');
    h.app.dispose();
  }
  for (const [search, guest] of [['', 'g.tok'], ['?portal=poki', 'g.tok'], ['?portal=crazygames&autoplay=1', 'g.tok']]) {
    const o = await launchHarness(search, { guest });
    await o.app.boot();
    await settle();
    assert.ok(o.at('connect') > o.at('hud.init'), `${search || 'no query'} ${guest ? 'returning' : 'first visit'}: ${o.calls.join(' ')}`);
    o.app.dispose();
  }
  const offline = await launchHarness('?portal=crazygames&offline=1');
  await offline.app.boot();
  await settle();
  assert.equal(offline.at('connect'), -1, 'practice never connects');
  offline.app.dispose();
});

test('CrazyGames\' plain launch: its Quick Play goes out during the boot as soon as the welcome is in (no profile is waited for: a server without accounts sends none); once; under a generated name it saves, with the saved loadout', async () => {
  const h = await launchHarness('?portal=crazygames', { hold: ['engine'] });
  const booting = h.app.boot();
  await h.until('engine.init');
  await h.welcome(ACCOUNTS);
  assert.equal(h.quickPlays().length, 1, `at the welcome, whatever its accounts say: ${h.calls.join(' ')}`);
  const [qp] = h.quickPlays();
  assert.match(qp.name, /^Operator-\d{4}$/, 'no saved callsign, no profile name: a generated one, as Home\'s chip would show');
  assert.equal(h.app.ctx.settings.get('callsign'), qp.name, 'saved, as claimCallsign saves the name a room request used');
  assert.deepEqual(qp.loadout, h.app.ctx.settings.get('loadout'));
  assert.equal(qp.mode, readHomeMode(), 'the launch plays the mode this browser plays (Rise to begin with)');
  assert.equal(h.app.launchQuickPlaySent(), true);
  // Another open (a repeated status) or profile on the same socket sends nothing more.
  await h.welcome(ACCOUNTS);
  await h.frame({ t: 'profile', profile: { name: 'Vik', stats: { matches: 0 } } });
  await h.open('engine');
  await booting;
  await settle();
  assert.equal(h.quickPlays().length, 1, 'once');
  assert.ok(h.at('send:quickPlay') < h.at('state:menu'), 'long before Home');
  h.app.dispose();
});

test('CrazyGames\' launch name: the CrazyGames username, else the saved callsign', async () => {
  const user = (username) => ({
    environment: 'local',
    init: async () => {},
    game: { isInstantMultiplayer: false, getInviteParam: () => null, settings: {} },
    user: { isUserAccountAvailable: true, getUser: async () => (username ? { username } : null) },
  });
  const signedIn = await launchHarness('?portal=crazygames', { hold: ['engine'], sdk: user('Singing.Cheese_1'), saved: { callsign: 'Vik' } });
  signedIn.app.boot();
  await signedIn.until('engine.init');
  await signedIn.welcome(ACCOUNTS);
  assert.equal(signedIn.quickPlays()[0]?.name, 'Singing.Cheese_1');
  signedIn.app.dispose();

  const saved = await launchHarness('?portal=crazygames', { hold: ['engine'], sdk: user(null), saved: { callsign: 'Vik' } });
  saved.app.boot();
  await saved.until('engine.init');
  await saved.welcome(ACCOUNTS);
  assert.equal(saved.quickPlays()[0]?.name, 'Vik');
  saved.app.dispose();
});

test('CrazyGames: the early world is the map the launch\'s matchStart names: a returning player\'s Sandhaven, never the default map first; the match load takes that build over', async () => {
  const h = await launchHarness('?portal=crazygames', { hold: ['engine'] });
  const booting = h.app.boot();
  await h.until('engine.init');
  await h.welcome(null);
  await h.matchStart('sandhaven');
  assert.deepEqual(h.builds(), [], 'named before the environment is up: built from its init on');
  await h.open('engine');
  await booting;
  await settle();
  assert.deepEqual(h.builds(), ['build:sandhaven'], h.calls.join(' '));
  assert.ok(h.at('build:sandhaven') > h.at('environment.init') && h.at('build:sandhaven') < h.at('game.init'), h.calls.join(' '));
  assert.equal(h.app.isLoadingWorld(), true);
  await h.incoming(1, 'sandhaven');
  await h.release();
  assert.deepEqual(h.builds(), ['build:sandhaven'], 'one build: the match took it over');
  assert.ok(h.at('loaded:sandhaven') > h.at('state:loading') && h.at('ready') > h.at('loaded:sandhaven'), h.calls.join(' '));
  assert.equal(h.app.getState(), 'preround');
  h.app.dispose();

  // Named after the environment is up: it starts building at once.
  const late = await launchHarness('?portal=crazygames', { hold: ['characters'] });
  late.app.boot();
  await late.until('characters.init');
  await late.welcome(null);
  assert.deepEqual(late.builds(), [], 'nothing is built before the map is named');
  await late.matchStart('railyard');
  assert.deepEqual(late.builds(), ['build:railyard'], late.calls.join(' '));
  late.app.dispose();
});

test('CrazyGames: with no map named during the boot nothing is built early; the match load builds its map', async () => {
  const h = await launchHarness();
  await h.app.boot();
  await settle();
  assert.equal(h.app.getState(), 'menu');
  assert.deepEqual(h.builds(), [], h.calls.join(' '));
  assert.equal(h.app.isLoadingWorld(), false, 'no world held behind Home');
  await h.incoming(1, 'railyard');
  await h.release();
  assert.deepEqual(h.builds(), ['build:railyard']);
  assert.ok(h.calls.includes('ready'));
  h.app.dispose();
});

test('CrazyGames: a build done early is announced (WORLD_LOADED) only once its match load begins, so the boot is over and no menu frame warms it', async () => {
  const h = await launchHarness('?portal=crazygames', { hold: ['characters', 'hud'] });
  const booting = h.app.boot();
  await h.until('characters.init');
  await h.welcome(null);
  await h.matchStart('drydock');
  await h.release();
  await h.open('characters');
  await h.until('hud.init');
  assert.equal(h.at('loaded:drydock'), -1, `built, not announced during the boot: ${h.calls.join(' ')}`);
  await h.open('hud');
  await booting;
  await settle();
  assert.equal(h.app.getState(), 'menu');
  assert.equal(h.at('loaded:drydock'), -1, `not announced on Home: ${h.calls.join(' ')}`);
  assert.equal(h.app.isBuildingWorld(), false, 'built and held: not being built (the flyovers do not wait for it)');
  await h.incoming(1, 'drydock');
  assert.ok(h.at('loaded:drydock') > h.at('state:loading') && h.at('ready') > h.at('loaded:drydock'), h.calls.join(' '));
  assert.deepEqual(h.builds(), ['build:drydock'], 'built once');
  h.app.dispose();
});

test('no launch Quick Play and no early world off CrazyGames, in practice, with ?autoplay, for an invite, for instant multiplayer, or once the game subsystem is made', async () => {
  for (const search of ['', '?portal=poki', '?portal=crazygames&offline=1', '?portal=crazygames&autoplay=1']) {
    const h = await launchHarness(search);
    await h.app.boot();
    await settle();
    await h.welcome(null);
    await h.matchStart('sandhaven');
    assert.deepEqual(h.quickPlays(), [], search || 'no query');
    assert.deepEqual(h.builds().filter((b, i) => h.calls.indexOf(b) < h.at('state:menu')), [], `${search || 'no query'}: ${h.calls.join(' ')}`);
    h.app.dispose();
  }
  const sdk = (game) => ({ environment: 'local', init: async () => {}, game: { settings: {}, isInstantMultiplayer: false, getInviteParam: () => null, ...game }, user: { isUserAccountAvailable: false } });
  for (const [label, game] of [['an invite', { getInviteParam: (k) => (k === 'roomCode' ? 'ABCDE' : null) }], ['instant multiplayer', { isInstantMultiplayer: true }]]) {
    const h = await launchHarness('?portal=crazygames', { hold: ['engine'], sdk: sdk(game) });
    h.app.boot();
    await h.until('engine.init');
    await h.welcome(null);
    await h.matchStart('sandhaven');
    await h.open('engine');
    await settle();
    assert.deepEqual(h.quickPlays(), [], `${label}: its room is entered from Home (crazygames.js)`);
    assert.deepEqual(h.builds(), [], `${label}: ${h.calls.join(' ')}`);
    assert.equal(h.app.launchQuickPlaySent(), false);
    h.app.dispose();
  }
  // The welcome only after the game subsystem is made: its session would not count a request sent now.
  const slow = await launchHarness('?portal=crazygames', { hold: ['game'] });
  slow.app.boot();
  await slow.until('game.init');
  await slow.welcome(null);
  assert.deepEqual(slow.quickPlays(), [], 'Home\'s chunk enters the launch\'s room instead');
  slow.app.dispose();
});

test('CrazyGames, a first visit (no guest token: a new guest, whose Quick Play is the guided match on the default map): load-2\'s path, the default map built from the environment\'s init on, no Quick Play during the boot; the match on that map takes the same build over, another map supersedes it', async () => {
  const h = await launchHarness('?portal=crazygames', { guest: null, hold: ['characters'] });
  const booting = h.app.boot();
  await h.until('characters.init');
  await h.welcome(null);
  await h.matchStart('sandhaven');
  assert.deepEqual(h.quickPlays(), [], 'no Quick Play during the boot: Home\'s chunk sends it (9.14)');
  assert.deepEqual(h.builds(), ['build:drydock'], h.calls.join(' '));
  assert.ok(h.at('build:drydock') > h.at('environment.init') && h.at('game.init') === -1, h.calls.join(' '));
  assert.equal(h.app.launchQuickPlaySent(), false);
  await h.open('characters');
  await booting;
  await settle();
  assert.equal(h.app.getState(), 'menu');
  // The guided match comes on that map while it builds: no second build, ready once it is in.
  await h.incoming(1, 'drydock');
  assert.deepEqual(h.builds(), ['build:drydock']);
  await h.release();
  assert.ok(h.at('loaded:drydock') > h.at('state:loading') && h.at('ready') > h.at('loaded:drydock'), h.calls.join(' '));
  h.app.dispose();

  // Built and held, then a match on another map (no guided room free): superseded, never announced.
  const other = await launchHarness('?portal=crazygames', { guest: null });
  await other.app.boot();
  await settle();
  await other.release();
  await other.incoming(1, 'sandhaven');
  await other.release();
  assert.equal(other.at('loaded:drydock'), -1, other.calls.join(' '));
  assert.ok(other.at('build:sandhaven') > 0 && other.at('loaded:sandhaven') > other.at('build:sandhaven') && other.at('ready') > other.at('loaded:sandhaven'), other.calls.join(' '));
  other.app.dispose();
});

// firstmin-1: on CrazyGames Home showed for ~2.7 s with live buttons, "Connecting to the server…", then jumped
// into a match by itself, under the reviewer's click. The splash now holds over Home through the launch.
test('CrazyGames (firstmin-1): the boot splash holds over Home until the launch\'s match loads, its line still creeping; Home takes no press meanwhile; then it fades over the loading screen', async () => {
  assert.ok(BOOT_LAUNCH_SHARE > 0.5 && BOOT_LAUNCH_SHARE < 1, 'the boot leaves the line room for the launch');
  assert.ok(LAUNCH_HOLD_MS >= 10000 && LAUNCH_HOLD_MS <= 20000);
  const h = await launchHarness('?portal=crazygames', { guest: null });
  await h.app.boot();
  await h.until('state:menu');
  assert.equal(h.app.getState(), 'menu', 'the state machine is on Home, as before');
  assert.deepEqual(h.landed, [], 'but the splash stays up over it');
  assert.equal(h.app.ctx.dom.shell.inert, true, 'and Home takes no press (nor a key) under it');
  const last = h.progress.at(-1);
  assert.ok(last[0] <= BOOT_LAUNCH_SHARE + 1e-9 && last[1] === 1, `the boot filled its share and the line creeps on toward the match (${last})`);
  assert.ok(last[2] >= 10000, 'slowly: it never sits still nor runs out before the match comes');
  assert.ok(h.progress.every(([done]) => done <= BOOT_LAUNCH_SHARE + 1e-9), 'no boot step fills the line');
  await h.welcome();
  await h.incoming(1, 'drydock');
  assert.equal(h.app.getState(), 'loading');
  assert.equal(h.app.ctx.dom.shell.inert, false);
  assert.deepEqual(h.landed, [], 'not at once: the loading screen fades in first');
  await new Promise((r) => setTimeout(r, LAUNCH_FADE_MS + 60));
  assert.deepEqual(h.landed, [null], 'then the splash fades over it (no glide: Home is not shown)');
  h.app.dispose();
});

// Review: a Quick Play with no answer held the splash 15.4 s with nothing said, then showed an idle Home. After
// LAUNCH_SAY_MS of the hold one calm line says what it waits on, so it never looks frozen.
test('CrazyGames (firstmin-1): a hold past LAUNCH_SAY_MS says what it waits on, connecting or finding a match; a quick launch says nothing', async () => {
  assert.ok(LAUNCH_SAY_MS >= 3000 && LAUNCH_SAY_MS <= 6000);
  const h = await launchHarness('?portal=crazygames', { guest: null, launchSayMs: 40 });
  await h.app.boot();
  await h.until('state:menu');
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(h.said, ['Connecting to the server…'], 'the socket not open yet');
  await h.welcome();
  assert.deepEqual(h.said, ['Connecting to the server…', 'Finding a match…'], 'then, open, the match');
  await h.incoming(1, 'drydock');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(h.said.length, 2, 'nothing more once the match loads');
  h.app.dispose();
  const q = await launchHarness('?portal=crazygames', { guest: null });
  await q.app.boot();
  await q.until('state:menu');
  await q.welcome();
  await q.incoming(1, 'drydock');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(q.said, [], 'a quick launch: no line');
  q.app.dispose();
});

test('CrazyGames (firstmin-1): a launch that cannot go (a refusal, a lost socket, no match within LAUNCH_HOLD_MS) lands the splash on Home, which takes presses again; elsewhere Home comes at once', async () => {
  for (const end of ['refused', 'lost', 'slow']) {
    const h = await launchHarness('?portal=crazygames', { guest: null, launchHoldMs: 120 });
    await h.app.boot();
    await h.until('state:menu');
    assert.deepEqual(h.landed, [], end);
    if (end === 'refused') h.app.ctx.events.emit(EV.NET_ERROR, { code: 'ROOM_FULL', message: 'No room' });
    if (end === 'lost') await h.lose();
    if (end === 'slow') await new Promise((r) => setTimeout(r, 200));
    await settle();
    assert.equal(h.landed.length, 1, `${end}: the splash lands on Home`);
    assert.equal(h.app.ctx.dom.shell.inert, false, `${end}: Home takes presses`);
    assert.equal(h.app.getState(), 'menu');
    h.app.dispose();
  }
  for (const search of ['', '?portal=poki', '?portal=crazygames&autoplay=1']) {
    const h = await launchHarness(search, { guest: null });
    await h.app.boot();
    await h.until('state:menu');
    assert.equal(h.landed.length, 1, `${search || 'the site'}: Home at once, as before`);
    assert.notEqual(h.app.ctx.dom.shell.inert, true);
    assert.ok(h.progress.some(([done]) => done === 1), `${search || 'the site'}: the boot fills the whole line`);
    h.app.dispose();
  }
});

test('CrazyGames: a socket lost during the boot takes its launch Quick Play with it; the next socket\'s welcome sends it again, and the map it names supersedes the early build', async () => {
  const h = await launchHarness('?portal=crazygames', { hold: ['characters'] });
  h.app.boot();
  await h.until('characters.init');
  await h.welcome(null);
  await h.matchStart('drydock');
  assert.deepEqual(h.builds(), ['build:drydock']);
  await h.lose();
  assert.equal(h.app.launchQuickPlaySent(), false, 'the server let its room go with the socket');
  await h.welcome(null);
  assert.equal(h.quickPlays().length, 2, 'sent again on the new socket');
  assert.equal(h.app.launchQuickPlaySent(), true);
  await h.matchStart('sandhaven');
  await h.release();
  await h.release();
  assert.deepEqual(h.builds(), ['build:drydock', 'build:sandhaven'], h.calls.join(' '));
  h.app.dispose();
});

test('CrazyGames: an early build held when the app is disposed is disposed with it and never announced', async () => {
  const h = await launchHarness('?portal=crazygames', { hold: ['engine'] });
  const booting = h.app.boot();
  await h.until('engine.init');
  await h.welcome(null);
  await h.matchStart('drydock');
  await h.open('engine');
  await booting;
  await settle();
  await h.release();
  // Built and held (no match load yet). Every WORLD_LOADED the loader emits from here on is counted.
  const emit = h.app.ctx.events.emit.bind(h.app.ctx.events);
  h.app.ctx.events.emit = (name, payload) => {
    if (name === EV.WORLD_LOADED) h.calls.push('emit:loaded');
    return emit(name, payload);
  };
  h.app.dispose();
  await settle();
  assert.equal(h.calls.includes('emit:loaded'), false, h.calls.join(' '));
  assert.ok(h.calls.includes('disposed:drydock'), `the held world is disposed: ${h.calls.join(' ')}`);
  assert.equal(h.app.getLoadedMapId(), null);
});

test('CrazyGames: the early world never starts once a match load has asked for its world (it would cancel that build)', async () => {
  let mapIn;
  const drydockMap = new Promise((resolve) => (mapIn = resolve));
  const h = await launchHarness('?portal=crazygames', { hold: ['engine'], mapGate: { drydock: drydockMap } });
  const booting = h.app.boot();
  await h.until('engine.init');
  await h.welcome(null);
  await h.matchStart('drydock');
  await h.open('engine');
  await booting;
  await settle();
  // The named map's module is slow; a match on another map (another socket's room) is loaded meanwhile.
  await h.incoming(1, 'sandhaven');
  mapIn();
  await settle();
  await h.release();
  assert.equal(h.calls.includes('build:drydock'), false, h.calls.join(' '));
  assert.ok(h.calls.includes('loaded:sandhaven') && h.calls.includes('ready'), h.calls.join(' '));
  h.app.dispose();
});

test('a match joined in progress (live at load: no pre-round) waits for the engine to draw its warm frames behind the loading screen before MATCH_READY; a fresh room does not', async () => {
  // load-2 review: without them the first live frames linked programs and uploaded the world, 0.85-1.2 s
  // frames in the first 2 s of play on the HD 4000.
  for (const [phase, waits] of [[PHASE.LIVE, true], [PHASE.PREROUND, false]]) {
    const h = await harness({ phase });
    let drawn = null;
    let asked = 0;
    h.fakes.engine.warmFrames = (n) => {
      asked = n;
      return new Promise((r) => (drawn = r));
    };
    const order = [];
    h.ctx.events.on(EV.MATCH_READY, () => order.push('ready'));
    h.state.room = { code: 'ABCDE' };
    h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
    await h.incoming(5);
    if (waits) {
      assert.ok(asked >= 2, 'at least two warm frames');
      assert.deepEqual(order, [], 'MATCH_READY waits for them');
      drawn(true);
      await settle();
      assert.deepEqual(order, ['ready']);
      assert.equal(h.app.getState(), 'live');
    } else {
      assert.equal(asked, 0, 'the pre-round takes the first frames');
      assert.deepEqual(order, ['ready']);
    }
  }
});

test('coldstart: once the engine is up, each later subsystem module\'s prepare(ctx) runs before that subsystem\'s init (fx starts its sheets beside the boot); never one before the engine, never once its init began, a throwing one only reported', async () => {
  const env = fakeEnv();
  const calls = [];
  const sub = (key, extra = {}) => ({
    key,
    factory: 'make',
    load: async () => ({
      make: () => ({ init: () => calls.push(`${key}.init`) }),
      ...extra,
    }),
  });
  const errors = [];
  const subsystems = [
    sub('net', { prepare: () => calls.push('net.prepare') }),
    sub('engine'),
    sub('materials'),
    sub('fx', { prepare: (ctx) => calls.push(`fx.prepare:${!!ctx.engine}`) }),
    sub('audio', { prepare: () => { throw new Error('nope'); } }),
    sub('hud'),
  ];
  const app = createApp({ env, subsystems, createWorld: () => ({}), maps: { initMaps: async () => [], loadMap: async (id) => ({ ...MAP, id }), isMapAvailable: () => true, selectableMaps: () => [] } });
  app.ctx.debug.reportError = (source, err) => errors.push(`${source}: ${err.message}`);
  await app.boot();
  await settle();
  assert.deepEqual(calls, ['net.init', 'engine.init', 'fx.prepare:true', 'materials.init', 'fx.init', 'audio.init', 'hud.init']);
  assert.deepEqual(errors.filter((e) => /prepare/.test(e)), ['audio.prepare: nope']);
  assert.equal(app.getState(), 'menu');
});

test('coldstart: prepare() fetches CrazyGames\' chunk once the engine is up, only on CrazyGames', async () => {
  const { registerHooks } = await import('node:module');
  const game = await import('../client/src/game/index.js');
  assert.equal(typeof game.prepare, 'function');
  let loads = 0;
  const hook = registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('/platform/crazygames.js')) loads++;
      return nextLoad(url, context);
    },
  });
  try {
    game.prepare({});
    game.prepare({ portal: { name: 'poki', install() {} } });
    game.prepare({ portal: { name: 'crazygames' } });
    await settle();
    assert.equal(loads, 0, 'no portal, another portal, or no install: the chunk is not fetched');
    game.prepare({ portal: { name: 'crazygames', install() {} } });
    await settle();
    assert.equal(loads, 1, 'CrazyGames fetches its chunk ahead of init');
    const mod = await import('../client/src/platform/crazygames.js');
    assert.equal(typeof mod.createCrazyGames, 'function', 'the chunk that was fetched');
  } finally {
    hook.deregister();
  }
});

test('coldstart: the boot gives the page a task between one subsystem\'s init and the next (the world build, downloads and worker answers run there, not after the whole boot)', async () => {
  const env = fakeEnv();
  const calls = [];
  const sub = (key) => ({ key, factory: 'make', load: async () => ({ make: () => ({ init: () => calls.push(key) }) }) });
  const app = createApp({
    env,
    subsystems: [sub('net'), sub('engine'), sub('hud'), sub('shell')],
    createWorld: () => ({}),
    maps: { initMaps: async () => [], loadMap: async (id) => ({ ...MAP, id }), isMapAvailable: () => true, selectableMaps: () => [] },
    yieldTask: () => {
      calls.push('task');
      return new Promise((resolve) => setTimeout(resolve, 0));
    },
  });
  await app.boot();
  await settle();
  assert.deepEqual(calls, ['net', 'task', 'engine', 'task', 'hud', 'task', 'shell', 'task']);
  assert.equal(app.getState(), 'menu');
});

test('coldstart: a match load waits for fx to be set up (its init returns at once) before the warm-up is planned, at most FX_WAIT_MAX_MS', async () => {
  assert.ok(FX_WAIT_MAX_MS >= 4000 && FX_WAIT_MAX_MS <= 10000, String(FX_WAIT_MAX_MS));
  const h = await harness();
  let fxReady = null;
  const order = [];
  h.app.ctx.fx = { whenReady: (maxMs) => (order.push(`fx wait ${maxMs}`), new Promise((r) => (fxReady = r))) };
  h.fakes.engine.prepareScenes = () => (order.push('prepare'), Promise.resolve(true));
  h.ctx.events.on(EV.MATCH_READY, () => order.push('ready'));
  h.state.room = { code: 'ABCDE' };
  h.emit(EV.ROOM_JOINED, { room: h.state.room, you: 1 });
  await h.incoming(5);
  assert.deepEqual(order, [`fx wait ${FX_WAIT_MAX_MS}`], 'the warm-up is not planned before fx is in');
  fxReady(true);
  await settle();
  assert.deepEqual(order, [`fx wait ${FX_WAIT_MAX_MS}`, 'prepare', 'ready']);
});

test('coldstart: the viewmodel module prepares the knife\'s chunk once the engine is up (its init imports the same module)', async () => {
  const { registerHooks } = await import('node:module');
  const view = await import('../client/src/view/index.js');
  assert.equal(typeof view.prepare, 'function');
  let loads = 0;
  const hook = registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('/view/knifeArc.js')) loads++;
      return nextLoad(url, context);
    },
  });
  try {
    view.prepare();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(loads, 1, 'prepare() fetches the knife chunk');
  } finally {
    hook.deregister();
  }
});
