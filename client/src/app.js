// The application: builds ctx, loads and supervises the subsystems, runs the
// state machine of CONTRACT 7.1 and the frame order of 7.5. No gameplay rules
// live here; every subsystem is reached through ctx and may be missing.

import { EV, createEventBus } from '../../shared/events.js';
import { PHASE, GAME_VERSION } from '../../shared/constants.js';
import { initMaps, loadMap, isMapAvailable, selectableMaps } from '../../shared/maps/index.js';
import { createWorld } from '../../shared/sim/world.js';
import { simProbe } from '../../shared/simProbe.js';
import { parseParams } from './core/params.js';
import { createSettings } from './core/settings.js';
import { createInput } from './core/input.js';
import { createDebug } from './core/debug.js';
import { createWorldLoader } from './core/worldLoader.js';
import { createBotplay } from './core/botplay.js';

/** @typedef {import('../../shared/types.js').AppState} AppState */

/**
 * Lazy loaders for the module entry points that exist on disk. A literal
 * `import('./x/index.js')` of a missing file makes the Vite dev server answer
 * 500 for THIS file, which would take the whole app down with one absent
 * module; a glob simply has no entry for it. Each value is still a plain lazy
 * `() => import(path)`, one chunk per module.
 */
let entryPoints = {};
try {
  entryPoints = import.meta.glob([
    './net/index.js',
    './render/index.js',
    './materials/index.js',
    './models/weapons/index.js',
    './world/index.js',
    './entities/index.js',
    './view/index.js',
    './fx/index.js',
    './audio/index.js',
    './game/index.js',
    './ui/hud/index.js',
    './ui/shell/index.js',
  ]);
} catch {
  // Not running under Vite (Node tests inject their own subsystems).
}

function subsystem(key, factory, path) {
  const load = () => (entryPoints[path] ? entryPoints[path]() : Promise.reject(new Error(`${path} is not present`)));
  return Object.freeze({ key, factory, path, load });
}

/** Subsystems in init order (also the onMatchStart order; onMatchEnd runs in reverse). */
export const SUBSYSTEMS = Object.freeze([
  subsystem('net', 'createNet', './net/index.js'),
  subsystem('engine', 'createEngine', './render/index.js'),
  subsystem('materials', 'createMaterials', './materials/index.js'),
  subsystem('weaponModels', 'createWeaponModels', './models/weapons/index.js'),
  subsystem('environment', 'createEnvironment', './world/index.js'),
  subsystem('characters', 'createCharacters', './entities/index.js'),
  subsystem('viewmodel', 'createViewmodel', './view/index.js'),
  subsystem('fx', 'createFx', './fx/index.js'),
  subsystem('audio', 'createAudio', './audio/index.js'),
  subsystem('game', 'createGame', './game/index.js'),
  subsystem('hud', 'createHud', './ui/hud/index.js'),
  subsystem('shell', 'createShell', './ui/shell/index.js'),
]);

/** Frame steps 3 to 12 (CONTRACT 7.5): [ctx key, method]. Steps 1, 2 and 13 are core's own. */
const FRAME_STEPS = [
  ['game', 'update'],
  ['engine', 'update'],
  ['environment', 'update'],
  ['characters', 'update'],
  ['viewmodel', 'update'],
  ['fx', 'update'],
  ['audio', 'update'],
  ['hud', 'update'],
  ['shell', 'update'],
  ['engine', 'render'],
];
/** While the page is hidden only the simulation side runs. */
const HIDDEN_STEPS = 1;
const HIDDEN_INTERVAL_MS = 100;
const ERROR_REPORT_INTERVAL_MS = 1000;
/** The lobby backdrop follows the host's map pick this long after the last change (7.1). */
const LOBBY_BACKDROP_DEBOUNCE_MS = 400;
/** A frame hook that has thrown this many frames in a row is switched off. */
const DISABLE_AFTER_FAILURES = 240;
const MATCH_STATES = new Set(['loading', 'preround', 'live', 'postmatch']);

function browserEnv() {
  return {
    window,
    document,
    location: window.location,
    history: window.history,
    storage: (() => {
      try {
        return window.localStorage;
      } catch {
        return null; // storage can be blocked outright
      }
    })(),
    now: () => performance.now(),
    requestFrame: (fn) => window.requestAnimationFrame(fn),
    cancelFrame: (id) => window.cancelAnimationFrame(id),
  };
}

/**
 * @param {object} [options] everything is injectable so the state machine runs under Node in tests
 * @param {any} [options.env] window / document / location / history / storage / now / requestFrame / cancelFrame
 * @param {ReadonlyArray<{key: string, factory: string, load: () => Promise<any>}>} [options.subsystems]
 * @param {{initMaps: Function, loadMap: Function, isMapAvailable: Function, selectableMaps: Function}} [options.maps]
 * @param {(mapDef: any) => any} [options.createWorld]
 */
export function createApp(options = {}) {
  const env = options.env || browserEnv();
  const subsystems = options.subsystems || SUBSYSTEMS;
  const maps = options.maps || { initMaps, loadMap, isMapAvailable, selectableMaps };
  const doc = env.document;

  const params = parseParams(env.location.search);
  let debug = null;
  const events = createEventBus({ onError: (err, name) => debug?.reportError(`event:${name}`, err) });
  debug = createDebug({ events, params, win: env.window });

  /** @type {AppState} */
  let state = 'boot';
  /** @type {AppState} */
  let prevState = 'boot';
  let emittingState = false;
  const pendingStates = [];
  let booted = false;
  let disposed = false;
  let frameId = 0;
  let hiddenTimer = null;
  let matchStarted = false;
  let autoplayStage = params.autoplay && !params.offline ? 'wait' : 'off';
  /** @type {Array<{name: string, key: string, method: string, failures: number, reportedAt: number, disabled: boolean}>} */
  const steps = FRAME_STEPS.map(([key, method]) => ({ name: `${key}.${method}`, key, method, failures: 0, reportedAt: -Infinity, disabled: false, ms: 0 }));
  const inputStep = { name: 'input.update', failures: 0, reportedAt: -Infinity, disabled: false, ms: 0 };
  /** app.profile: timing the frame steps, and over how many frames. */
  let profiling = false;
  let profiledFrames = 0;

  const ctx = {
    app: null,
    events,
    settings: createSettings({ storage: env.storage, events, params, reportError: (s, e) => debug.reportError(s, e) }),
    input: null,
    debug,
    params,
    dom: {
      app: doc.getElementById('app'),
      canvas: doc.getElementById('gl'),
      hud: doc.getElementById('layer-hud'),
      shell: doc.getElementById('layer-shell'),
      overlay: doc.getElementById('layer-overlay'),
      dev: doc.getElementById('layer-dev'),
    },
    net: null,
    game: null,
    engine: null,
    materials: null,
    weaponModels: null,
    environment: null,
    characters: null,
    viewmodel: null,
    fx: null,
    audio: null,
    hud: null,
    shell: null,
    world: null,
    mapDef: null,
  };
  const worldLoader = createWorldLoader(ctx, { createWorld: options.createWorld || createWorld });

  // ------------------------------------------------------------- helpers ---
  function guard(source, fn) {
    try {
      return fn();
    } catch (err) {
      debug.reportError(source, err);
      return undefined;
    }
  }

  /** Call one lifecycle method on every loaded subsystem, isolated from each other. */
  function forEachSubsystem(method, args, reverse = false) {
    const list = reverse ? [...subsystems].reverse() : subsystems;
    for (const entry of list) {
      const sub = ctx[entry.key];
      if (sub && typeof sub[method] === 'function') guard(`${entry.key}.${method}`, () => sub[method](...args));
    }
  }

  function setAddress(url) {
    // Dev URLs (?autoplay, ?offline) keep their query so a reload repeats the run.
    if (params.autoplay || params.offline) return;
    guard('history', () => env.history.replaceState(null, '', url));
  }

  function releasePointer() {
    guard('input.exitPointerLock', () => ctx.input?.exitPointerLock());
  }

  /**
   * Change the state and announce it. A transition requested from inside an
   * APP_STATE handler takes effect at once but is announced after the current
   * announcement has reached every subscriber, so nobody sees states out of order.
   * @param {AppState} next
   */
  function setState(next) {
    if (next === state) return;
    prevState = state;
    state = next;
    if (state !== 'live') debug.setReady(false);
    pendingStates.push({ state: next, prev: prevState });
    if (emittingState) return;
    emittingState = true;
    try {
      while (pendingStates.length > 0) events.emit(EV.APP_STATE, pendingStates.shift());
    } finally {
      emittingState = false;
    }
  }

  function endMatch() {
    if (matchStarted) {
      matchStarted = false;
      forEachSubsystem('onMatchEnd', [], true);
    }
    releasePointer();
  }

  // ---------------------------------------------------------- world load ---
  const setTimer = (fn, ms) => (env.setTimeout ? env.setTimeout(fn, ms) : setTimeout(fn, ms));
  const clearTimer = (t) => (env.clearTimeout ? env.clearTimeout(t) : clearTimeout(t));
  /** The lobby backdrop's pending load: the map it is for, and its debounce timer. */
  let backdropPending = null;
  let backdropTimer = null;

  function cancelLobbyBackdrop() {
    if (backdropTimer !== null) clearTimer(backdropTimer);
    backdropTimer = null;
    backdropPending = null;
  }

  /** The room's map, when this client has it. */
  function roomMapId() {
    const id = ctx.game?.getRoom?.()?.settings?.mapId;
    return typeof id === 'string' && maps.isMapAvailable(id) ? id : null;
  }

  /**
   * CONTRACT 7.1: in the lobby the room's own map is the loaded world (the stage stands in it).
   * `delayMs` debounces the host clicking through the map list; a load never starts outside the
   * lobby, so a match load is never interrupted (it supersedes a backdrop build instead).
   */
  function syncLobbyBackdrop(delayMs) {
    if (state !== 'lobby') return;
    const id = roomMapId();
    if (!id || (id === worldLoader.getLoadedMapId() && !worldLoader.isLoading())) {
      cancelLobbyBackdrop();
      return;
    }
    // Already waiting for this pick: an unrelated room update does not hold it back.
    if (backdropPending === id && backdropTimer !== null) return;
    cancelLobbyBackdrop();
    if (delayMs > 0) {
      backdropPending = id;
      backdropTimer = setTimer(() => {
        backdropTimer = null;
        backdropPending = null;
        loadLobbyBackdrop(id);
      }, delayMs);
    } else {
      loadLobbyBackdrop(id);
    }
  }

  /** The match load's stale checks: the app left the lobby, or the room moved on to another map. */
  async function loadLobbyBackdrop(id) {
    const stale = () => disposed || state !== 'lobby' || roomMapId() !== id;
    if (stale()) return;
    let mapDef = null;
    try {
      mapDef = await maps.loadMap(id);
    } catch (err) {
      debug.reportError('backdrop', err);
      return;
    }
    if (!mapDef || stale()) return;
    await worldLoader.loadWorld(mapDef);
  }

  function startBackdrop() {
    if (params.autoplay || params.offline) return; // a match load follows at once
    const id = params.map && maps.isMapAvailable(params.map) ? params.map : maps.selectableMaps()[0]?.id;
    if (!id) return;
    maps
      .loadMap(id)
      .then((mapDef) => worldLoader.loadWorld(mapDef))
      .catch((err) => debug.reportError('backdrop', err));
  }

  /** The match load sequence of CONTRACT 7.1, tagged with the match id. */
  async function loadMatch(match) {
    const matchId = match.matchId;
    const stale = () => disposed || state !== 'loading' || ctx.game?.getMatch()?.matchId !== matchId;
    let mapDef = null;
    try {
      mapDef = await maps.loadMap(match.mapId);
    } catch (err) {
      debug.reportError('loadMap', err);
    }
    if (stale()) return;
    if (!mapDef || mapDef.hash !== match.mapHash) {
      events.emit(EV.NET_ERROR, { code: 'VERSION', message: 'This page and the server were built from different map data. Reload the page.' });
      return;
    }
    const loaded = await worldLoader.loadWorld(mapDef);
    if (!loaded || stale()) return;
    matchStarted = true;
    const live = ctx.game.getMatch();
    forEachSubsystem('onMatchStart', [live, mapDef]);
    if (stale()) return;
    events.emit(EV.MATCH_READY, { match: live, mapDef });
  }

  // -------------------------------------------------------- state machine ---
  function wireStateMachine() {
    events.on(EV.ROOM_JOINED, (p) => {
      if (state !== 'menu') return;
      setState('lobby');
      if (p && p.room) setAddress(`/?room=${p.room.code}`);
      if (autoplayStage === 'created') {
        autoplayStage = 'done';
        events.emit(EV.UI_START_MATCH, {});
      }
    });
    // The lobby's backdrop is the room's map: at once on entering the lobby, debounced when the
    // host changes it; leaving the lobby drops a pending pick.
    events.on(EV.APP_STATE, (p) => {
      if (p.state === 'lobby') syncLobbyBackdrop(0);
      else cancelLobbyBackdrop();
    });
    events.on(EV.ROOM_STATE, () => syncLobbyBackdrop(LOBBY_BACKDROP_DEBOUNCE_MS));
    events.on(EV.ROOM_LEFT, (p) => {
      if (state !== 'lobby' || !p || (p.reason !== 'left' && p.reason !== 'kicked')) return;
      params.room = null;
      setState('menu');
      setAddress('/');
    });
    events.on(EV.MATCH_INCOMING, (p) => {
      if (!p || !p.match) return;
      // 'loading' is accepted too: a newer match simply supersedes the load in progress.
      if (state !== 'lobby' && state !== 'menu' && state !== 'postmatch' && state !== 'loading') return;
      const fromMatch = state === 'postmatch';
      setState('loading');
      if (fromMatch) endMatch();
      loadMatch(p.match).catch((err) => debug.reportError('loadMatch', err));
    });
    events.on(EV.MATCH_READY, () => {
      if (state !== 'loading') return;
      const phase = ctx.game ? ctx.game.getPhase() : PHASE.LIVE;
      setState(phase === PHASE.LIVE ? 'live' : phase === PHASE.POST ? 'postmatch' : 'preround');
    });
    events.on(EV.PHASE_CHANGED, (p) => {
      if (state === 'preround' && p && p.phase === PHASE.LIVE) setState('live');
    });
    events.on(EV.MATCH_END, () => {
      if (state !== 'preround' && state !== 'live') return;
      setState('postmatch');
      releasePointer();
    });
    events.on(EV.MATCH_CLOSED, () => {
      if (!MATCH_STATES.has(state)) return;
      const toLobby = !!ctx.game?.getRoom();
      setState(toLobby ? 'lobby' : 'menu');
      endMatch();
      if (!toLobby) {
        params.room = null;
        setAddress('/');
      }
    });
    events.on(EV.NET_STATUS, (p) => {
      if (!p) return;
      if (p.status === 'open' && autoplayStage === 'wait' && state === 'menu') {
        autoplayStage = 'created';
        const settings = { isPublic: false };
        if (params.map && maps.isMapAvailable(params.map)) settings.mapId = params.map;
        if (params.mode) settings.mode = params.mode;
        if (params.bots !== null) settings.botCount = params.bots;
        events.emit(EV.UI_CREATE_ROOM, { name: ctx.settings.get('callsign') || 'Operator', settings });
        return;
      }
      if (p.status === 'closed' && !p.intentional && state !== 'menu' && state !== 'boot' && state !== 'disconnected') disconnect();
    });
    events.on(EV.NET_ERROR, (p) => {
      if (p && p.code === 'VERSION' && state !== 'disconnected') disconnect();
    });
    events.on(EV.UI_RETURN_TO_MENU, () => {
      if (state !== 'disconnected') return;
      setState('menu');
      guard('net.connect', () => ctx.net?.connect());
    });
    // Practice (an offline session, ?offline): there is no room to leave, so leaving loads the
    // page again without the practice query: the menu, connected.
    events.on(EV.UI_LEAVE_ROOM, () => {
      if (!params.offline) return;
      guard('practice.leave', () => env.location.assign(env.location.pathname || '/'));
    });
  }

  function disconnect() {
    const wasInMatch = MATCH_STATES.has(state);
    setState('disconnected');
    if (wasInMatch) endMatch();
    else releasePointer();
  }

  // ----------------------------------------------------------------- loop ---
  function runStep(step, target, frame, hidden) {
    if (step.disabled || !target) return;
    const fn = target[step.method || 'update'];
    if (typeof fn !== 'function') return;
    const t0 = profiling ? env.now() : 0;
    try {
      if (step === inputStep) fn.call(target, frame);
      else fn.call(target, frame.dt, frame);
      step.failures = 0;
      if (profiling) step.ms += env.now() - t0;
    } catch (err) {
      step.failures += 1;
      // At most one report per second per hook; a hook that never recovers is
      // switched off so it cannot starve the rest of the frame.
      if (frame.now - step.reportedAt >= ERROR_REPORT_INTERVAL_MS) {
        step.reportedAt = frame.now;
        debug.reportError(step.name, err);
      }
      if (!hidden && step.failures >= DISABLE_AFTER_FAILURES) {
        step.disabled = true;
        debug.reportError(step.name, new Error(`${step.name} disabled after ${step.failures} consecutive errors`));
      }
    }
  }

  /** CONTRACT 7.6: with no game module the app parks the world camera itself. */
  function fallbackCamera() {
    const camera = ctx.engine?.camera;
    if (!camera) return;
    const cam = params.cam;
    if (cam) {
      camera.position.set(cam.x, cam.y, cam.z);
      camera.rotation.order = 'YXZ';
      camera.rotation.set(cam.pitch, cam.yaw, 0);
    } else if (ctx.mapDef?.cinematic?.[0]) {
      const shot = ctx.mapDef.cinematic[0];
      camera.position.set(shot.pos[0], shot.pos[1], shot.pos[2]);
      camera.lookAt(shot.look[0], shot.look[1], shot.look[2]);
    }
    camera.updateMatrixWorld?.();
  }

  function runFrame(now, hidden) {
    const frame = debug.beginFrame(now, state);
    if (profiling) profiledFrames++;
    runStep(inputStep, ctx.input, frame, hidden);
    const count = hidden ? HIDDEN_STEPS : steps.length;
    for (let i = 0; i < count; i++) {
      const step = steps[i];
      if (i === 1 && !ctx.game) guard('fallbackCamera', fallbackCamera);
      runStep(step, ctx[step.key], frame, hidden);
    }
    if (!hidden && state === 'live') debug.setReady(true);
    debug.endFrame();
  }

  function onAnimationFrame(now) {
    if (disposed) return;
    frameId = env.requestFrame(onAnimationFrame);
    runFrame(now, false);
  }

  function onVisibility() {
    const hidden = !!doc.hidden;
    events.emit(EV.VISIBILITY, { hidden });
    if (hiddenTimer !== null) clearInterval(hiddenTimer);
    hiddenTimer = null;
    // requestAnimationFrame stops in a hidden tab; keep the connection,
    // prediction and match state alive at a low rate.
    if (hidden && !disposed) hiddenTimer = setInterval(() => doc.hidden && runFrame(env.now(), true), HIDDEN_INTERVAL_MS);
  }

  /** Settings are saved with a short delay; a closing tab must not lose the last change. */
  function flushSettings() {
    ctx.settings.flush();
  }

  /**
   * Crouch + forward is Ctrl+W, which closes a browser tab and cannot be
   * prevented from script. Asking before the page unloads turns that slip into
   * a dialog the player dismisses instead of a lost match. Dev runs
   * (?autoplay, ?offline) are exempt so automated reloads never hang.
   */
  function onBeforeUnload(e) {
    if ((state !== 'preround' && state !== 'live') || params.autoplay || params.offline) return;
    e.preventDefault();
    e.returnValue = '';
  }

  function emitResize() {
    const canvas = ctx.dom.canvas;
    const width = Math.max(1, Math.round(canvas?.clientWidth || env.window.innerWidth || 1));
    const height = Math.max(1, Math.round(canvas?.clientHeight || env.window.innerHeight || 1));
    events.emit(EV.RESIZE, { width, height });
  }

  // ----------------------------------------------------------------- boot ---
  async function boot() {
    if (booted) return app;
    booted = true;
    ctx.input = createInput({ ctx, win: env.window, doc });
    debug.install(ctx);
    // Determinism check: this hash must equal the server's for the same map
    // (tools/simparity.mjs compares the two).
    // Frame cost per step: `app.profile on`, play a while, then `app.profile` for the averages
    // (ms per frame) and to switch it off. Off, the frame loop does not read the clock for it.
    debug.registerCommand('app.profile', (arg) => {
      if (arg === 'on') {
        profiling = true;
        profiledFrames = 0;
        for (const step of [inputStep, ...steps]) step.ms = 0;
        return 'profiling';
      }
      if (!profiling) return null;
      profiling = false;
      const frames = Math.max(1, profiledFrames);
      const ms = {};
      let total = 0;
      for (const step of [inputStep, ...steps]) {
        ms[step.name] = Math.round((step.ms / frames) * 1000) / 1000;
        total += step.ms;
      }
      return { frames: profiledFrames, ms, total: Math.round((total / frames) * 1000) / 1000 };
    });
    debug.registerCommand('core.simprobe', async (mapId, ticks) =>
      simProbe(await maps.loadMap(mapId || params.map || maps.selectableMaps()[0]?.id), ticks ? { ticks: Number(ticks) } : undefined),
    );
    wireStateMachine();
    try {
      await maps.initMaps();
    } catch (err) {
      debug.reportError('initMaps', err);
    }
    for (const entry of subsystems) {
      try {
        const mod = await entry.load();
        const instance = mod[entry.factory]();
        ctx[entry.key] = instance;
        await instance.init(ctx);
      } catch (err) {
        ctx[entry.key] = null;
        debug.reportError(`${entry.key}.init`, err);
      }
      if (disposed) return app;
    }
    if (params.botplay) ctx.input.setOverride(createBotplay(ctx));
    env.window.addEventListener('resize', emitResize);
    env.window.addEventListener('pagehide', flushSettings);
    env.window.addEventListener('beforeunload', onBeforeUnload);
    doc.addEventListener('visibilitychange', onVisibility);
    emitResize();
    if (!params.offline) guard('net.connect', () => ctx.net?.connect());
    setState('menu');
    const splash = doc.getElementById('boot-splash');
    if (splash) {
      splash.classList?.add('is-leaving');
      setTimeout(() => splash.remove?.(), 260);
    }
    startBackdrop();
    frameId = env.requestFrame(onAnimationFrame);
    if (doc.hidden) onVisibility();
    return app;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    env.cancelFrame(frameId);
    if (hiddenTimer !== null) clearInterval(hiddenTimer);
    cancelLobbyBackdrop();
    env.window.removeEventListener('resize', emitResize);
    env.window.removeEventListener('pagehide', flushSettings);
    env.window.removeEventListener('beforeunload', onBeforeUnload);
    doc.removeEventListener('visibilitychange', onVisibility);
    if (matchStarted) forEachSubsystem('onMatchEnd', [], true);
    forEachSubsystem('dispose', [], true);
    ctx.input?.dispose();
    ctx.settings.dispose();
    events.clear();
  }

  const app = {
    ctx,
    version: GAME_VERSION,
    boot,
    dispose,
    getState: () => state,
    getPrevState: () => prevState,
    isInMatch: () => MATCH_STATES.has(state),
    loadWorld: (mapDef, onProgress) => worldLoader.loadWorld(mapDef, onProgress),
    getLoadedMapId: () => worldLoader.getLoadedMapId(),
    /** Test hook: run one frame without requestAnimationFrame. */
    frame: (now, hidden = false) => runFrame(now, hidden),
  };
  ctx.app = app;
  return app;
}
