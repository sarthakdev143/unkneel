// The application: builds ctx, loads and supervises the subsystems, runs the
// state machine of CONTRACT 7.1 and the frame order of 7.5. No gameplay rules
// live here; every subsystem is reached through ctx and may be missing.

import { EV, createEventBus } from '../../shared/events.js';
import { createThermalGovernor } from './render/thermalGovernor.js';
import { PHASE, GAME_VERSION } from '../../shared/constants.js';
import { initMaps, loadMap, isMapAvailable, selectableMaps } from '../../shared/maps/index.js';
import { createWorld } from '../../shared/sim/world.js';
import { simProbe } from '../../shared/simProbe.js';
import { parseParams } from './core/params.js';
import { readHomeMode } from './core/homeMode.js';
import { readSquadCode, writeSquadCode } from './core/squad.js';
import { createSessionKind } from './core/sessionKind.js';
import { createSettings } from './core/settings.js';
import { wireFullscreen } from './core/fullscreen.js';
import { createInput } from './core/input.js';
import { createDebug } from './core/debug.js';
import { createWorldLoader } from './core/worldLoader.js';
import { createPortal } from './platform/portal.js';
import { normalizeRoomCode, sanitizeName, encode, C2S, S2C } from '../../shared/protocol.js';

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
  ['environment', 'update', 'p'],
  ['characters', 'update', 'p'],
  ['viewmodel', 'update', 'p'],
  ['fx', 'update', 'p'],
  ['audio', 'update'],
  ['hud', 'update'],
  ['shell', 'update'],
  ['engine', 'render'],
];
/** While the page is hidden only the simulation side runs. */
const HIDDEN_STEPS = 1;
const HIDDEN_INTERVAL_MS = 100;
/** The match warm-up behind the loading screen (engine.prepareScenes) is given this long at most. */
export const MATCH_WARM_MAX_MS = 8000;
/**
 * The knife's choreography (view/knifeArc.js, a chunk fetched after boot) is waited for behind the
 * loading screen this long at most; if it is not in by then, the knife slot draws the hold until
 * the chunk lands (CONTRACT 7.1, 9.8).
 */
export const KNIFE_WAIT_MAX_MS = 3000;
/**
 * fx sets itself up beside the boot (its sheets painted in a worker: coldstart, CONTRACT 9.10): a match load waits
 * for it this long at most before its warm-up, so fx's batches are in the scene when the warm-up is planned.
 */
export const FX_WAIT_MAX_MS = 8000;
/**
 * A match joined in progress is live the moment the loading screen goes, with no pre-round to take its
 * first frames: the engine draws this many frames of it behind the loading screen first (their links,
 * first-draw variants and uploads), waited for at most LIVE_WARM_MAX_MS (load-2 review).
 */
const LIVE_WARM_FRAMES = 2;
const LIVE_WARM_MAX_MS = 3000;
/** The part of the match's Deploying line the world build fills; the warm-up fills the rest. */
const WORLD_LOAD_SHARE = 0.85;
/** A match's map module (a lazy chunk on a slow link) is given this long to import and build its def. */
export const MAP_LOAD_MAX_MS = 15000;
/** A match's world build with no LOAD_PROGRESS for this long is treated as stalled (cancel, LOAD_FAILED). */
export const WORLD_IDLE_MAX_MS = 30000;
/** FrameInfo.dt is clamped here (0.1 s): a page's frames this slow or slower (10 fps or less) count as slow. */
const SLOW_FRAME_DT = 0.1;
/** A slow page's match-load bounds (map, world idle, fx, horde) stretch by this; ?slow=<n> overrides it. */
const SLOW_LOAD_FACTOR = 3;
/** A horde wait that keeps seeing frames extends up to this many times its idle bound, then fails. */
const HORDE_WAIT_EXTEND = 3;
const LOAD_FAILED_MESSAGE = 'The map could not load. Reload to try again: your callsign, loadout and settings are saved.';
/**
 * CrazyGames' launch (firstmin-1, 7.1): the boot splash holds over Home until the launch leaves it (its match's
 * loading screen, an instant-multiplayer lobby). The boot fills BOOT_LAUNCH_SHARE of the splash's line; the
 * rest creeps over LAUNCH_HOLD_MS while the launch goes; past LAUNCH_HOLD_MS (or on a refusal or a lost socket)
 * it lands on Home as elsewhere. Into a loading screen it fades LAUNCH_FADE_MS after it, once that screen is in.
 */
export const BOOT_LAUNCH_SHARE = 0.8;
export const LAUNCH_HOLD_MS = 15000;
export const LAUNCH_FADE_MS = 240;
/** A hold this long says what it waits on, on the splash (review: 15 s of nothing said looked frozen). */
export const LAUNCH_SAY_MS = 5000;
const LAUNCH_LINES = Object.freeze({ connecting: 'Connecting to the server…', finding: 'Finding a match…' });
const ERROR_REPORT_INTERVAL_MS = 1000;
/** A frame hook that has thrown this many frames in a row is switched off. */
const DISABLE_AFTER_FAILURES = 240;
/** What each frame hook is called in the one notice that says it was switched off. */
const STEP_LABELS = Object.freeze({
  'input.update': 'Controls',
  'game.update': 'Gameplay',
  'engine.update': 'Graphics',
  'engine.render': 'The picture',
  'environment.update': 'The world',
  'characters.update': 'Other players',
  'viewmodel.update': 'The weapon view',
  'fx.update': 'Effects',
  'audio.update': 'Sound',
  'hud.update': 'The HUD',
  'shell.update': 'The menus',
});
/** What a subsystem that failed at boot is called in its one notice (CONTRACT 7.3); unlabelled subsystems are dev-only. */
const SUBSYSTEM_LABELS = Object.freeze({
  net: 'Multiplayer',
  engine: 'Graphics',
  materials: 'Textures',
  weaponModels: 'Weapons',
  environment: 'The world',
  characters: 'Other players',
  viewmodel: 'The weapon view',
  fx: 'Effects',
  audio: 'Sound',
  game: 'Gameplay',
  hud: 'The HUD',
  shell: 'The menus',
});
const MATCH_STATES = new Set(['loading', 'preround', 'live', 'postmatch']);

/** Resolve in a fresh task: a MessageChannel message, unclamped (setTimeout without one). */
let taskChannel = null;
const taskWaiters = [];
function nextTask() {
  if (typeof MessageChannel !== 'function' || typeof window === 'undefined') return new Promise((resolve) => setTimeout(resolve, 0));
  if (!taskChannel) {
    taskChannel = new MessageChannel();
    taskChannel.port1.onmessage = () => taskWaiters.shift()?.();
  }
  return new Promise((resolve) => {
    taskWaiters.push(resolve);
    taskChannel.port2.postMessage(0);
  });
}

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
 * The owner's optional analytics (6.7): on idle (a timer where there is no requestIdleCallback,
 * Safari), only when the page names an id, never in a portal's iframe. Kept lean: the first-load
 * budget has only a few hundred bytes of room.
 * @param {{window: any, document: any}} env
 */
function scheduleAnalytics(env) {
  const win = env.window;
  const doc = env.document;
  const later = win.requestIdleCallback || (win.setTimeout && ((fn) => win.setTimeout(fn, 1500)));
  if (later) {
    later(() => {
      const ga = doc.querySelector?.('meta[name="ga-id"]')?.content;
      const cl = doc.querySelector?.('meta[name="clarity-id"]')?.content;
      if ((!ga && !cl) || new URLSearchParams(win.location?.search || '').has('portal')) return;
      const tag = (url) => { const s = doc.createElement('script'); s.async = true; s.src = url; doc.head.append(s); };
      win.dataLayer = win.dataLayer || [];
      if (ga && ga.startsWith('GTM-')) {
        // A Tag Manager container (the owner's, 2026-12-15): its own bootstrap, the tags inside it load the rest.
        win.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
        tag(`https://www.googletagmanager.com/gtm.js?id=${ga}`);
      } else if (ga) {
        win.gtag = (...args) => win.dataLayer.push(args);
        tag(`https://www.googletagmanager.com/gtag/js?id=${ga}`);
        win.gtag('js', new Date());
        win.gtag('config', ga);
      }
      if (cl) {
        win.clarity = win.clarity || ((...args) => (win.clarity.q = win.clarity.q || []).push(args));
        tag(`https://www.clarity.ms/tag/${cl}`);
      }
    });
  }
}

/**
 * @param {object} [options] everything is injectable so the state machine runs under Node in tests
 * @param {any} [options.env] window / document / location / history / storage / now / requestFrame / cancelFrame
 * @param {ReadonlyArray<{key: string, factory: string, load: () => Promise<any>}>} [options.subsystems]
 * @param {{initMaps: Function, loadMap: Function, isMapAvailable: Function, selectableMaps: Function}} [options.maps]
 * @param {(mapDef: any) => any} [options.createWorld]
 * @param {number} [options.launchHoldMs] tests: LAUNCH_HOLD_MS
 * @param {number} [options.launchSayMs] tests: LAUNCH_SAY_MS
 * @param {number} [options.mapLoadMaxMs] tests: MAP_LOAD_MAX_MS
 * @param {number} [options.worldIdleMaxMs] tests: WORLD_IDLE_MAX_MS
 * @param {number} [options.fxWaitMaxMs] tests: FX_WAIT_MAX_MS
 * @param {() => Promise<void>} [options.yieldTask] tests: the boot's yield between two inits (nextTask)
 */
export function createApp(options = {}) {
  const env = options.env || browserEnv();
  const subsystems = options.subsystems || SUBSYSTEMS;
  const maps = options.maps || { initMaps, loadMap, isMapAvailable, selectableMaps };
  const launchHoldMs = options.launchHoldMs || LAUNCH_HOLD_MS;
  const launchSayMs = options.launchSayMs || LAUNCH_SAY_MS;
  const mapLoadMaxMs = options.mapLoadMaxMs || MAP_LOAD_MAX_MS;
  const worldIdleMaxMs = options.worldIdleMaxMs || WORLD_IDLE_MAX_MS;
  const fxWaitMaxMs = options.fxWaitMaxMs || FX_WAIT_MAX_MS;
  const yieldTask = options.yieldTask || nextTask;
  const doc = env.document;

  const params = parseParams(env.location.search);
  // A squad link (`?squad=`, 6.1) puts this browser in that squad for good, like the room code a
  // `?room=` link opened its join prompt for: Quick Play carries it from the first press.
  if (params.squad) writeSquadCode(params.squad);
  // What kind of session the page runs now (7.2): a ?offline=1 deep link starts offline, Home's TRAINING
  // makes it offline in the page. The one source of truth for it; the URL only seeds it.
  const session = createSessionKind(params);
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
  const thermal = createThermalGovernor();
  events.on(EV.SETTINGS_CHANGED, (p) => {
    if (p?.key === 'fpsCap') thermal.setFpsCap(p.value);
  });
  let matchStarted = false;
  let autoplayStage = params.autoplay && !session.offline ? 'wait' : 'off';
  let portalHasInput = false;
  let portalDead = false;
  let adRequested = false;
  let adActive = false;
  let inertBeforeAd = false;
  /** CrazyGames asked for silence (game.settings.muteAudio): held apart from an ad's mute. */
  let platformMuted = false;
  /** @type {Array<{name: string, key: string, method: string, failures: number, reportedAt: number, disabled: boolean}>} */
  // 'p': a presentation step, which runs on the world's own clock (the slow-motion beat, 7.5).
  const steps = FRAME_STEPS.map(([key, method, p]) => ({ name: `${key}.${method}`, key, method, presentation: p === 'p', failures: 0, reportedAt: -Infinity, disabled: false, ms: 0 }));
  const inputStep = { name: 'input.update', failures: 0, reportedAt: -Infinity, disabled: false, ms: 0 };
  /** app.profile: timing the frame steps, and over how many frames. */
  let profiling = false;
  let profiledFrames = 0;

  const ctx = {
    app: null,
    thermal,
    events,
    settings: createSettings({ storage: env.storage, events, params, reportError: (s, e) => debug.reportError(s, e) }),
    input: null,
    debug,
    params,
    session,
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
    portal: null,
    world: null,
    mapDef: null,
  };
  thermal.setFpsCap(ctx.settings.get('fpsCap'));
  const portalEnv = { ...env };
  const portal = createPortal(params, portalEnv);
  ctx.portal = portal;
  // Fullscreen (the owner, 2026-12-07): the F key toggles it, and a match start asks for it (the
  // browser grants it only from the click that starts the match).
  ctx.fullscreen = wireFullscreen(ctx);
  // CrazyGames times load to play (9.14): a player who never chose a preset starts on low, Ultra on auto.
  if (portal.name === 'crazygames' && !params.quality) {
    const chosen = ctx.settings.get('quality');
    if (chosen === 'auto' || chosen === 'ultra') ctx.settings.override('quality', chosen === 'auto' ? 'low' : 'auto');
  }
  portalEnv.onAdRequest = () => {
    if (adRequested) return;
    adRequested = true;
    inertBeforeAd = !!ctx.dom.app?.inert;
    if (ctx.dom.app) ctx.dom.app.inert = true;
    ctx.input?.setBlocked(true);
  };
  /** One transient mute, two reasons: an ad playing, or the platform's own mute (never the saved preference). */
  const applyTransientMute = () => ctx.audio?.setTransientMute(adActive || platformMuted);
  portalEnv.onAdStart = () => {
    if (adActive) return;
    adActive = true;
    applyTransientMute();
  };
  portalEnv.onAdEnd = () => {
    if (!adActive) return;
    adActive = false;
    applyTransientMute();
  };
  portalEnv.onSettings = (s) => {
    const muted = !!s?.muteAudio;
    if (muted === platformMuted) return;
    platformMuted = muted;
    applyTransientMute();
  };
  portalEnv.onAdFinished = () => {
    if (!adRequested) return;
    adRequested = false;
    try {
      if (ctx.dom.app) ctx.dom.app.inert = inertBeforeAd;
    } finally {
      ctx.input?.setBlocked(false);
    }
  };
  const worldLoader = createWorldLoader(ctx, { createWorld: options.createWorld || createWorld });

  // The static boot splash (index.html, 7.1): one line, no words and no percentage. Steps: the fonts
  // and styles (main.js reports them), the map modules, then one per subsystem. The share done only
  // ever grows; the splash's own controller eases the line between steps (window.__bootProgress,
  // told where the next step ends), and without it (tests) the fill is set directly.
  const bootFill = doc.getElementById('boot-fill');
  const bootTotal = 2 + subsystems.length;
  let bootDone = 0;
  /** @param {number} done steps already finished */
  function bootStep(done) {
    const frac = Math.max(bootDone, Math.min(1, Math.max(0, done / bootTotal)));
    bootDone = frac;
    // CrazyGames' launch: the boot is BOOT_LAUNCH_SHARE of the line, the launch the rest (holdSplash).
    const share = launching ? BOOT_LAUNCH_SHARE : 1;
    const controller = env.window?.__bootProgress;
    if (typeof controller === 'function') controller(frac * share, Math.min(1, (done + 1) / bootTotal) * share);
    else if (bootFill && bootFill.style) bootFill.style.transform = `scaleX(${(frac * share).toFixed(3)})`;
  }

  // Start every download now, before boot(), so the chunks overlap the font
  // wait in main.js. Init stays in the order below. A rejection is stored on
  // the result: load() must not become an unhandled rejection if boot is slow
  // or never runs, and boot still reports it as `${key}.init`.
  /** @type {Map<object, Promise<{mod: any, err: unknown}>>} */
  const pendingLoads = new Map();
  for (const entry of subsystems) {
    pendingLoads.set(entry, Promise.resolve().then(() => entry.load()).then(
      (mod) => ({ mod, err: null }),
      (err) => ({ mod: null, err }),
    ));
  }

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
    // Dev URLs (?autoplay, ?offline) keep their query so a reload repeats the run, and Training never
    // shows its room. In CrazyGames' frame there is no address bar to show, and the frame's own query
    // (its invite and instant-join parameters, read by the SDK) must stay as the platform set it.
    if (params.autoplay || session.offline || portal.name === 'crazygames') return;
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
    // Poki's first-input latch is per match (9.14): the report, Home and the lobby are the next match's.
    if (next === 'postmatch' || next === 'menu' || next === 'lobby') portalHasInput = false;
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

  /** The app state of the phase the game holds now: after the load (MATCH_READY) or a rejoin's rebind. */
  function phaseState() {
    const phase = ctx.game ? ctx.game.getPhase() : PHASE.LIVE;
    return phase === PHASE.LIVE ? 'live' : phase === PHASE.POST ? 'postmatch' : 'preround';
  }

  function syncPortalGameplay() {
    if (!portal.name) return;
    const canPlay =
      state === 'live' &&
      !doc.hidden &&
      !portalDead &&
      !ctx.shell?.isBlocking?.() &&
      (portal.name !== 'poki' || portalHasInput);
    if (canPlay) portal.gameplayStart();
    else portal.gameplayStop();
  }

  // ---------------------------------------------------------- world load ---
  /**
   * Resolves once a match load has asked for its world (the boot is over; a build of another map is
   * cancelled by then), or on dispose.
   */
  let releaseMatchWorld = () => {};
  const matchWorld = new Promise((resolve) => (releaseMatchWorld = resolve));
  /** A match load has asked for its world: the early world must not start after it (it would cancel that build). */
  let matchWorldWasAsked = false;
  const matchWorldAsked = () => {
    matchWorldWasAsked = true;
    releaseMatchWorld();
  };

  // ------------------------------------------------- CrazyGames' launch ---
  // CrazyGames goes from load straight into a Quick Play (7.1 step 4, 9.14). A first visit's is the guided
  // match on the default map: that world builds from the environment's init on (load-2). A returning
  // browser's map can be any: its socket opens right after net's init and the plain launch's Quick Play goes
  // out during the boot, so the map its matchStart names is the world built early (load-3).
  const launching = portal.name === 'crazygames' && !params.autoplay && !session.offline;
  /** A returning browser (a guest token kept, 9.2) launching on CrazyGames: decided at net's init. */
  let early = false;
  /** The launch's Quick Play went out on the socket that is open. */
  let launchSent = false;
  /** portal.plainLaunch(): the username ('' none) of a plain launch, null for another; undefined until answered. */
  let launchUser;
  /** The map the launch's matchStart named, and the one the early world was started for. */
  let launchMap = '';
  let earlyMap = '';
  let environmentUp = false;
  const launchOffs = [];

  /** Once per socket, while booting and before the game subsystem is made (its session adopts it, 9.3). */
  function launchQuickPlay() {
    const net = ctx.net;
    if (launchSent || state !== 'boot' || ctx.game || typeof launchUser !== 'string' || net?.getStatus?.() !== 'open') return;
    // Home's chip would show the same (claimCallsign, 9.12): the username, the saved callsign, a new one. No
    // profile is waited for: a guest's has no name (only Google accounts do, never on CrazyGames), and a
    // server without accounts sends none.
    const name = sanitizeName(launchUser) || ctx.settings.get('callsign') || `Operator-${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')}`;
    ctx.settings.set('callsign', name);
    // The launch plays the mode this browser chose (CONTRACT 4.2): a portal launch is a Quick Play
    // like any other, and a launch that dropped the mode would be the server's own pool whatever the
    // player wants.
    launchSent = net.send(encode(C2S.QUICK_PLAY, { name, loadout: ctx.settings.get('loadout'), mode: readHomeMode(), squad: readSquadCode() || undefined })) === true;
  }

  function watchLaunch() {
    const net = ctx.net;
    // No token: the server makes a new guest, whose Quick Play is the guided match on the default map (6.1).
    early = launching && !!net?.getGuestToken?.();
    if (!launching) return;
    // A first visit's socket opens now too (coldstart): its connect, hello and welcome (about 0.7 s through the
    // public tunnel) go on beside the boot, and Home's Quick Play goes out the moment Home is up. Only its match
    // waits for the boot (the guided match's load clock, 6.3).
    if (!early) {
      guard('net.connect', () => net?.connect?.());
      return;
    }
    if (net.watch) {
      launchOffs.push(
        net.watch(S2C.MATCH_START, (m) => {
          if (!launchSent || state !== 'boot' || typeof m.match?.mapId !== 'string') return;
          launchMap = m.match.mapId;
          startEarlyWorld();
        }),
      );
    }
    launchOffs.push(
      events.on(EV.NET_STATUS, (p) => {
        if (state !== 'boot') return;
        // A lost socket takes its request with it (the server lets its room go); the next welcome sends it again.
        if (p?.status === 'closed') launchSent = false;
        else if (p?.status === 'open') launchQuickPlay();
      }),
    );
    void portal.plainLaunch().then((user) => {
      launchUser = user;
      launchQuickPlay();
    });
    guard('net.connect', () => net.connect());
  }

  /**
   * The launch's own map (a first visit's default map; a returning browser's, the one its matchStart named),
   * from the moment the environment can build it, while the rest of the boot goes on. The match's load takes
   * it over (the same map in flight is the same build, 7.4; another map supersedes it). A build done sooner
   * is announced (WORLD_LOADED) only when a match load begins: every subsystem
   * listens by then, and the engine does not warm-draw it behind Home (prepareScenes draws it, 9.4).
   */
  function startEarlyWorld() {
    const id = early ? launchMap : launching ? maps.selectableMaps()[0]?.id : '';
    if (!id || id === earlyMap || !environmentUp || disposed || matchWorldWasAsked) return;
    earlyMap = id;
    maps
      .loadMap(id)
      .then((mapDef) => (disposed || matchWorldWasAsked ? false : worldLoader.loadWorld(mapDef, undefined, { share: WORLD_LOAD_SHARE, announceAfter: matchWorld })))
      .catch((err) => debug.reportError('earlyWorld', err));
  }

  function startBackdrop() {
    // A match load follows at once (CrazyGames goes straight into Quick Play: its map is the first built).
    if (params.autoplay || session.offline || portal.name === 'crazygames') return;
    const id = params.map && maps.isMapAvailable(params.map) ? params.map : maps.selectableMaps()[0]?.id;
    if (!id) return;
    maps
      .loadMap(id)
      .then((mapDef) => worldLoader.loadWorld(mapDef))
      .catch((err) => debug.reportError('backdrop', err));
  }

  /** The current match load's inactivity watchdog (a newer match stops the older one's). */
  let matchIdle = null;
  /** The newest load begun: a drop-interrupted load of the same match goes stale when the rebind starts another. */
  let loadSeq = 0;

  /**
   * The match-load deadline multiplier (7.1): ?slow=<n> (tools: graveyard-check --slow) or a page whose
   * last frame interval hit FrameInfo.dt's clamp (10 fps or less: software GL, a starved machine).
   */
  function loadSlowFactor() {
    const raw = Number(new URLSearchParams(env.location?.search || '').get('slow'));
    if (Number.isFinite(raw) && raw > 1) return Math.min(raw, 10);
    return debug.frame.dt >= SLOW_FRAME_DT ? SLOW_LOAD_FACTOR : 1;
  }

  /** A match load that gave up (7.1): the Reload overlay, and which bound fired for the error list / tools. */
  function matchLoadFailed(detail) {
    debug.reportError(`loadMatch.${detail}`, new Error(`match load gave up (${detail})`));
    events.emit(EV.NET_ERROR, { code: 'LOAD_FAILED', message: LOAD_FAILED_MESSAGE, detail });
  }

  /**
   * A Graveyard horde load (its lazy chunk and rigs) while the loading screen keeps drawing: a frame
   * seen in each slice extends the wait, up to `hardMs`; with no frame for `idleMs` (a wedged main
   * thread) or at `hardMs` it resolves false. The bound stays; a slow page only finishes late.
   */
  function waitWhileFrames(p, idleMs, hardMs) {
    const slice = Math.max(1, Math.floor(Math.min(idleMs, hardMs) / 4));
    const idle = Math.max(1, Math.ceil(idleMs / slice));
    const hard = Math.max(1, Math.ceil(hardMs / slice));
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      let waited = 0;
      let alive = idle;
      let frames = debug.frame.frame;
      const finish = (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      };
      p.then(finish, () => finish(false));
      const step = () => {
        if (done) return;
        waited++;
        if (debug.frame.frame !== frames) {
          frames = debug.frame.frame;
          alive = idle;
        } else alive--;
        if (alive <= 0 || waited >= hard) return finish(false);
        timer = setTimeout(step, slice);
      };
      timer = setTimeout(step, slice);
    });
  }

  /** The match load sequence of CONTRACT 7.1, tagged with the match id. */
  async function loadMatch(match) {
    const matchId = match.matchId;
    const seq = ++loadSeq;
    // The render-scale ladder is down-only within a match; each one starts from the top again.
    thermal.reset();
    const stale = () => disposed || state !== 'loading' || seq !== loadSeq || ctx.game?.getMatch()?.matchId !== matchId;
    // A newer match takes over: the older load's watchdog must never fire into this one's build.
    matchIdle?.stop();
    matchIdle = null;
    let mapDef = null;
    let mapTimer = null;
    let mapTimedOut = false;
    const slow = loadSlowFactor();
    try {
      // A map module that never answers (a lazy chunk stalled on a slow link) must not hold the loading screen.
      mapDef = await Promise.race([
        maps.loadMap(match.mapId),
        new Promise((resolve) => { mapTimer = setTimeout(() => { mapTimedOut = true; resolve(null); }, mapLoadMaxMs * slow); }),
      ]);
    } catch (err) {
      debug.reportError('loadMap', err);
    } finally {
      clearTimeout(mapTimer);
    }
    if (stale()) return;
    // A map that is missing or failed is the player's to retry, not a build mismatch: Reload, not VERSION.
    if (!mapDef) {
      matchLoadFailed(mapTimedOut ? 'map-timeout' : 'map-failed');
      return;
    }
    if (mapDef.hash !== match.mapHash) {
      events.emit(EV.NET_ERROR, { code: 'VERSION', message: 'This page and the server were built from different map data. Reload the page.' });
      return;
    }
    const loading = worldLoader.loadWorld(mapDef, undefined, { share: WORLD_LOAD_SHARE });
    // CrazyGames' early world: this load has taken it over, or cancelled it for another map.
    matchWorldAsked();
    // A build that stops reporting progress (a stalled prop or worker fetch) would hold the loading
    // screen for ever: the splash's own watchdog is finished by now. Cancel it and report it as failed.
    let idleTimer = null;
    let offIdle = null;
    let worldIdleFired = false;
    const idleCtl = {
      stop() {
        if (idleTimer !== null) clearTimeout(idleTimer);
        if (offIdle) offIdle();
        idleTimer = null;
        offIdle = null;
      },
    };
    matchIdle = idleCtl;
    const idle = new Promise((resolve) => {
      const arm = () => {
        if (idleTimer !== null) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          // A match superseded meanwhile must not cancel the newer one's build.
          worldIdleFired = !stale();
          if (worldIdleFired) worldLoader.cancel();
          resolve(false);
        }, worldIdleMaxMs * slow);
      };
      offIdle = events.on(EV.LOAD_PROGRESS, arm);
      arm();
    });
    const loaded = await Promise.race([loading, idle]);
    idleCtl.stop();
    if (matchIdle === idleCtl) matchIdle = null;
    if (stale()) return;
    // A build that threw or could not finish (worldLoader resolved false without its own LOAD_FAILED).
    if (!loaded) {
      matchLoadFailed(worldIdleFired ? 'world-idle' : 'world-failed');
      return;
    }
    matchStarted = true;
    // A match is a fresh start for the frame hooks too (CRITIQUE 24.1): one switched off for a
    // transient error burst (a device change, a resize) must not stay off for the page's life.
    rearmFrameHooks();
    const live = ctx.game.getMatch();
    forEachSubsystem('onMatchStart', [live, mapDef]);
    if (stale()) return;
    // Every program the match draws with, compiled, linked and drawn once behind the loading screen:
    // its first frame builds no shader (0.8-1.2 s on an Intel HD 4000 before). Never longer than
    // MATCH_WARM_MAX_MS: a stuck GPU must not strand the loading screen.
    // The rest of the Deploying line is this warm-up: its real progress, never backwards.
    const deploying = (f) => {
      if (!stale()) events.emit(EV.LOAD_PROGRESS, { progress: WORLD_LOAD_SHARE + (1 - WORLD_LOAD_SHARE) * Math.min(1, Math.max(0, f)), label: 'Deploying' });
    };
    // The effect batches and Graveyard rigs go in the scene before the warm-up is planned. They
    // start together but wait on separate clocks: a slow effect load is no missing horde.
    const fxWaitMs = fxWaitMaxMs * slow;
    const bounded = (p) => {
      let timer;
      return Promise.race([p, new Promise((r) => { timer = setTimeout(() => r(false), fxWaitMs); })]).finally(() => clearTimeout(timer));
    };
    const horde = live.mode === 'zombies' ? ctx.characters?.loadZombieScene?.(live) : null;
    // Both clocks are armed now, so the worst case is one wait, not two.
    const hordeWait = horde ? waitWhileFrames(horde, fxWaitMs, fxWaitMs * HORDE_WAIT_EXTEND) : null;
    await bounded(Promise.resolve(ctx.fx?.whenReady?.(fxWaitMs)).catch(() => false));
    if (stale()) return;
    if (live.mode === 'zombies') {
      // A horde that cannot load (or has no manager) means invisible enemies: refuse the match.
      // A timeout is a failure too, so retry rather than play without the dead.
      const loaded = hordeWait ? await hordeWait : null;
      if (stale()) return;
      if (!loaded) {
        matchLoadFailed(loaded === false ? 'horde-timeout' : 'horde-failed');
        return;
      }
    }
    // The knife's choreography is waited for alongside (KNIFE_WAIT_MAX_MS at most): never a swing without it.
    const knife = Promise.resolve(ctx.viewmodel?.whenKnifeReady?.(KNIFE_WAIT_MAX_MS)).catch(() => false);
    const warm = Promise.resolve(ctx.engine?.prepareScenes?.(deploying)).catch(() => false);
    await Promise.race([Promise.all([warm, knife]), new Promise((r) => setTimeout(r, MATCH_WARM_MAX_MS))]);
    deploying(1);
    if (stale()) return;
    if (ctx.game?.getPhase?.() === PHASE.LIVE) {
      const drawn = Promise.resolve(ctx.engine?.warmFrames?.(LIVE_WARM_FRAMES)).catch(() => false);
      await Promise.race([drawn, new Promise((r) => setTimeout(r, LIVE_WARM_MAX_MS))]);
      if (stale()) return;
    }
    events.emit(EV.MATCH_READY, { match: live, mapDef });
  }

  // -------------------------------------------------------- state machine ---
  function wireStateMachine() {
    events.on(EV.APP_STATE, syncPortalGameplay);
    events.on(EV.UI_PANEL_CHANGED, syncPortalGameplay);
    events.on(EV.VISIBILITY, syncPortalGameplay);
    events.on(EV.POINTER_LOCK, syncPortalGameplay);
    events.on(EV.GAME_INPUT, () => {
      portalHasInput = true;
      syncPortalGameplay();
    });
    events.on(EV.LOCAL_DIED, () => {
      portalDead = true;
      syncPortalGameplay();
    });
    events.on(EV.LOCAL_SPAWNED, () => {
      portalDead = false;
      syncPortalGameplay();
    });
    events.on(EV.ROOM_JOINED, (p) => {
      // From Home, or a public summary's PLAY AGAIN that moved this player to another room.
      if (state !== 'menu' && state !== 'postmatch') return;
      // A room that is playing (Quick Play, a code joined in progress) is never shown as a lobby: its
      // `matchStart` follows at once and takes the client from here to loading.
      if (state === 'menu' && p?.room?.phase !== 'match') setState('lobby');
      // Training's room is its own: never the portal's, never the address bar's.
      if (p && p.room && !session.offline) {
        portal.roomJoined(p.room.code);
        portal.prepareInviteLink(p.room.code);
        setAddress(`/?room=${p.room.code}${portal.name ? `&portal=${portal.name}` : ''}`);
      }
      if (autoplayStage === 'created') {
        autoplayStage = 'done';
        events.emit(EV.UI_START_MATCH, {});
      }
    });
    events.on(EV.ROOM_LEFT, (p) => {
      if (!p || (p.reason !== 'left' && p.reason !== 'kicked')) return;
      // Home already (a Quick Play cancelled after its room arrived, a match left): the portal and the address follow.
      if (state === 'menu') {
        portal.roomLeft();
        params.room = null;
        setAddress(portal.name ? `/?portal=${portal.name}` : '/');
        return;
      }
      if (state !== 'lobby') return;
      portal.roomLeft();
      params.room = null;
      setState('menu');
      setAddress(portal.name ? `/?portal=${portal.name}` : '/');
    });
    events.on(EV.MATCH_INCOMING, (p) => {
      if (!p || !p.match) return;
      // A rebind after a drop, in a world this page already loaded (7.2): the phase the server sends now is
      // the truth (the match may have gone LIVE while this page was away), nothing loads, and MATCH_READY
      // answers the seat with LOADED — a stray one for a still-loaded held seat changes nothing server-side.
      // A held drop (still on the overlay) resumes the same way; a drop before the load finished has no
      // world and falls through to load the match again.
      if (state === 'preround' || state === 'live' || (state === 'disconnected' && droppedFrom && droppedFrom !== 'loading')) {
        setState(phaseState());
        events.emit(EV.MATCH_READY, { match: p.match, mapDef: ctx.mapDef || null });
        return;
      }
      // 'loading' and 'disconnected' (a drop before the load finished) are accepted too: a newer match, or
      // the rebind's, supersedes the load in progress.
      if (state !== 'lobby' && state !== 'menu' && state !== 'postmatch' && state !== 'loading' && state !== 'disconnected') return;
      const fromMatch = state === 'postmatch';
      portal.loadingStart();
      setState('loading');
      if (fromMatch || matchStarted) endMatch();
      loadMatch(p.match).catch((err) => debug.reportError('loadMatch', err));
    });
    events.on(EV.MATCH_READY, () => {
      if (state !== 'loading') return;
      portal.loadingStop();
      setState(phaseState());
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
      // A held seat's rebind into a room whose match ended while this page was away (7.2): that room is
      // the truth now (its lobby), and the match the page kept over the drop is over.
      if (!MATCH_STATES.has(state) && !(state === 'disconnected' && droppedFrom)) return;
      portal.loadingStop();
      const toLobby = !!ctx.game?.getRoom();
      setState(toLobby ? 'lobby' : 'menu');
      endMatch();
      if (!toLobby) {
        params.room = null;
        setAddress(portal.name ? `/?portal=${portal.name}` : '/');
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
      // In Training (an offline session) a lost socket changes nothing: net keeps retrying.
      // Mid-match the seat is held for a rejoin (Tier 2.6): the overlay shows, the match is not
      // ended, and the rebind that follows an unintentional close's reconnect answers it: no phase
      // is guessed from the open socket (a refused rejoin leaves no room to return to, 7.2).
      if (p.status === 'closed' && !p.intentional && !session.offline && state !== 'menu' && state !== 'boot' && state !== 'disconnected') {
        disconnect(!!ctx.game?.getRoom() && !!ctx.game?.getMatch());
      }
    });
    events.on(EV.NET_ERROR, (p) => {
      if (p?.code === 'VERSION') portal.loadingStop();
      if (p && p.code === 'VERSION' && state !== 'disconnected') disconnect();
      // A match whose world cannot load (worldLoader, 7.4): the same overlay, with Reload, never a
      // match without a world. A menu backdrop that failed is only reported: PLAY loads again.
      if (p?.code === 'LOAD_FAILED' && MATCH_STATES.has(state)) {
        portal.loadingStop();
        disconnect();
      }
    });
    events.on(EV.UI_RETURN_TO_MENU, () => {
      if (state !== 'disconnected') return;
      setState('menu');
      guard('net.connect', () => ctx.net?.connect());
    });
    // Training opens and closes in the page (7.1): no reload.
    events.on(EV.UI_TRAINING, startTraining);
    events.on(EV.UI_LEAVE_ROOM, () => {
      if (session.offline) stopTraining();
    });
  }

  /** Home's TRAINING: the session offline with Training's options, then the game's start (its match loads as any). */
  function startTraining() {
    if (state !== 'menu' || session.offline || !ctx.game?.startOffline || ctx.game.getRoom()) return;
    // Training's own options: the authority's chunk knows them (offline.js TRAINING).
    session.begin({ training: true });
    ctx.game.startOffline();
  }

  /**
   * LEAVE TRAINING: the session online first (everything the leave announces sees an online page), then
   * the game's stop (its room left: MATCH_CLOSED takes the app to menu); a deep link's page connects now.
   */
  function stopTraining() {
    session.end();
    ctx.game?.stopOffline?.();
    if (ctx.net?.getStatus?.() === 'idle') guard('net.connect', () => ctx.net.connect());
  }

  /** The state a held drop interrupted (null when not held): a 'loading' one has no world to return to. */
  let droppedFrom = null;
  function disconnect(held = false) {
    // Never the overlay over a running range: Training ends first.
    if (session.offline) stopTraining();
    droppedFrom = held ? state : null;
    const wasInMatch = MATCH_STATES.has(state);
    setState('disconnected');
    if (held) releasePointer();
    else if (wasInMatch) endMatch();
    else releasePointer();
  }

  // ----------------------------------------------------------------- loop ---
  /** Recovery boundary for the frame hooks: re-enable a switched-off hook with a fresh failure budget. */
  function rearmFrameHooks() {
    for (const step of [inputStep, ...steps]) {
      step.disabled = false;
      step.failures = 0;
    }
  }

  function runStep(step, target, frame, hidden) {
    if (step.disabled || !target) return;
    const fn = target[step.method || 'update'];
    if (typeof fn !== 'function') return;
    const t0 = profiling ? env.now() : 0;
    try {
      if (step === inputStep) fn.call(target, frame);
      else fn.call(target, step.presentation ? frame.dt * (frame.scale || 1) : frame.dt, frame);
      step.failures = 0;
      if (profiling) step.ms += env.now() - t0;
    } catch (err) {
      // A hidden frame is not a rendered frame (CONTRACT 7.5): report it, but do not
      // spend it toward the switch-off, or a hook that only fails on the hidden timer
      // dies on its first visible frame back (CRITIQUE 4.9 residual).
      if (!hidden) step.failures += 1;
      // At most one report per second per hook; a hook that never recovers is
      // switched off so it cannot starve the rest of the frame.
      if (frame.now - step.reportedAt >= ERROR_REPORT_INTERVAL_MS) {
        step.reportedAt = frame.now;
        debug.reportError(step.name, err);
      }
      if (!hidden && step.failures >= DISABLE_AFTER_FAILURES) {
        step.disabled = true;
        debug.reportError(step.name, new Error(`${step.name} disabled after ${step.failures} consecutive errors`));
        // One plain notice for the player when the switch-off happens, never per frame.
        events.emit(EV.TOAST, { text: `${STEP_LABELS[step.name] || 'Part of the game'} stopped working — the match continues.`, kind: 'warn', ms: 6000 });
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

  let lastRenderedAt = -Infinity;
  function onAnimationFrame(now) {
    if (disposed) return;
    frameId = env.requestFrame(onAnimationFrame);
    const inMenu = state === 'menu' || state === 'lobby' || state === 'postmatch';
    if (!thermal.shouldRender(now, inMenu, false)) return;
    // One thermal sample per rendered frame, from the gap since the last one actually
    // rendered: cap waits are the target itself, loading and tab-resume gaps say nothing.
    const gap = now - lastRenderedAt;
    lastRenderedAt = now;
    if (Number.isFinite(lastRenderedAt) && gap > 0 && gap <= 250 && state !== 'loading') thermal.recordFrame(gap, now);
    runFrame(now, false);
  }

  function onVisibility() {
    const hidden = !!doc.hidden;
    events.emit(EV.VISIBILITY, { hidden });
    if (hiddenTimer !== null) clearInterval(hiddenTimer);
    hiddenTimer = null;
    // A tab coming back is a recovery boundary like a match start (CRITIQUE 24.1 residual):
    // a hook switched off for a transient burst must not stay off for the rest of a long match.
    if (!hidden) rearmFrameHooks();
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
    // Not in CrazyGames' frame: leaving the page there is the platform's navigation, never a slip.
    if ((state !== 'preround' && state !== 'live') || params.autoplay || session.offline || portal.name === 'crazygames') return;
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
    if (portal.name) {
      void portal.loadingStart();
      void portal.init().then(() => {
        if (disposed) return;
        const invitedRoom = portal.inviteRoomFromUrl();
        // CrazyGames' invite is joined with no dialog (platform/crazygames.js, 9.14): `params.room`
        // stays unset there, or Home would open the join prompt for it as it shows.
        if (invitedRoom && portal.name !== 'crazygames') {
          params.room = normalizeRoomCode(invitedRoom) || params.room;
          if (state === 'menu') ctx.shell?.openPanel?.('join');
        }
      }).catch((err) => debug.reportError('portal.init', err));
    }
    if (disposed) return app;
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
    bootStep(1);
    try {
      await maps.initMaps();
    } catch (err) {
      debug.reportError('initMaps', err);
    }
    for (const [i, entry] of subsystems.entries()) {
      bootStep(2 + i);
      try {
        const loaded = await pendingLoads.get(entry);
        if (loaded.err) throw loaded.err;
        const mod = loaded.mod;
        const instance = mod[entry.factory]();
        ctx[entry.key] = instance;
        await instance.init(ctx);
      } catch (err) {
        const partial = ctx[entry.key];
        ctx[entry.key] = null;
        // A subsystem whose init threw part-way is torn down, not left live with its subscriptions (CONTRACT 7.3).
        if (partial) guard(`${entry.key}.dispose`, () => partial.dispose?.());
        debug.reportError(`${entry.key}.init`, err);
      }
      if (disposed) return app;
      if (entry.key === 'engine' && ctx.engine) prepareAhead(i);
      if (entry.key === 'net') watchLaunch();
      if (entry.key === 'environment') {
        environmentUp = true;
        startEarlyWorld();
      }
      // A task of the page's own before the next init (coldstart): inits that return at once ran back to back in one
      // task (2 s on the HD 4000 laptop: viewmodel to shell), and the world build's slices, the world asset's download
      // and the workers' answers waited behind it.
      await yieldTask();
      if (disposed) return app;
    }
    bootStep(bootTotal);
    // Every user-facing subsystem left null is named once to the player (CONTRACT 7.3): the boot goes
    // on without it, so this is the only sign. Dev-only modules (unlabelled) are not named.
    const failedLabels = subsystems.filter((e) => SUBSYSTEM_LABELS[e.key] && !ctx[e.key]).map((e) => SUBSYSTEM_LABELS[e.key]);
    if (failedLabels.length > 0) {
      events.emit(EV.TOAST, { text: `Some of the game didn't load (${failedLabels.join(', ')}) — reload the page to try again.`, kind: 'warn', ms: 6000 });
    }
    // The platform may have asked for silence before the audio existed.
    if (platformMuted) applyTransientMute();
    env.window.addEventListener('resize', emitResize);
    env.window.addEventListener('pagehide', flushSettings);
    env.window.addEventListener('beforeunload', onBeforeUnload);
    doc.addEventListener('visibilitychange', onVisibility);
    emitResize();
    if (!session.offline) guard('net.connect', () => ctx.net?.connect());
    if (portal.name) void portal.loadingStop();
    // The launch's frames are the game's to drain from here (Home's first frame).
    for (const off of launchOffs.splice(0)) off?.();
    setState('menu');
    // The splash hands over: its mark glides onto Home's (index.html's controller), or it fades. On
    // CrazyGames' launch it holds over Home until the launch has left it (holdSplash, firstmin-1).
    const splash = doc.getElementById('boot-splash');
    if (splash) {
      // With no shell there is no toast host: the splash's own failure screen (7.1) says it, with Retry.
      if (failedLabels.includes(SUBSYSTEM_LABELS.shell) && env.window?.__bootFail) env.window.__bootFail();
      else if (launching) holdSplash(splash);
      else landSplash(splash, homeMark());
    }
    startBackdrop();
    frameId = env.requestFrame(onAnimationFrame);
    if (doc.hidden) onVisibility();
    scheduleAnalytics(env);
    return app;
  }

  /**
   * Once the engine is up (CONTRACT 7.3, coldstart): every later subsystem whose module exports `prepare(ctx)`
   * is told, before its own init, so work that needs only the engine starts beside the boot instead of
   * when its init comes (fx's sheets). Each as its module arrives (the boot never waits for it); a module whose
   * init has begun is past it; a throw is only reported.
   * @param {number} at the engine's index in the init order
   */
  function prepareAhead(at) {
    for (const entry of subsystems.slice(at + 1)) {
      void pendingLoads.get(entry).then((loaded) => {
        const prepare = loaded?.mod?.prepare;
        if (disposed || ctx[entry.key] || typeof prepare !== 'function') return;
        guard(`${entry.key}.prepare`, () => prepare(ctx));
      });
    }
  }

  /** Home's logo mark, where the splash's mark glides to (null: none on screen, a fade). */
  const homeMark = () => doc.querySelector?.('.sh-home__logo .sh-logo__mark') || null;

  /** The splash goes: onto Home's mark (index.html's controller), or a fade without it. */
  function landSplash(splash, mark) {
    const land = env.window?.__bootLand;
    if (typeof land === 'function') land(mark);
    else {
      splash.classList?.add('is-leaving');
      setTimeout(() => splash.remove?.(), 260);
    }
  }

  /** Ends CrazyGames' splash hold (dispose); a no-op when none is held. */
  let releaseHold = () => {};
  /**
   * CrazyGames' launch (firstmin-1, 7.1 step 3): the state is `menu` as anywhere, but the splash stays over Home
   * (its layer inert: no press, no key) while the launch goes, its line creeping through the launch's share
   * (BOOT_LAUNCH_SHARE to the end, over LAUNCH_HOLD_MS). The launch leaving Home (its match's loading screen, an
   * instant-multiplayer lobby, the disconnected overlay) fades the splash LAUNCH_FADE_MS later, once that screen
   * is in; a refusal (`NET_ERROR`), a lost socket or LAUNCH_HOLD_MS without either lands it on Home as elsewhere.
   */
  function holdSplash(splash) {
    const layer = ctx.dom.shell;
    if (layer) layer.inert = true;
    const controller = env.window?.__bootProgress;
    if (typeof controller === 'function') controller(BOOT_LAUNCH_SHARE, 1, launchHoldMs);
    const offs = [];
    let timer = null;
    /** Past LAUNCH_SAY_MS one calm line on the splash: what the launch waits on (and again when that changes). */
    let saying = false;
    const say = () => {
      const line = ctx.net?.getStatus?.() === 'open' ? LAUNCH_LINES.finding : LAUNCH_LINES.connecting;
      if (saying === line) return;
      saying = line;
      env.window?.__bootSay?.(line);
    };
    const sayTimer = setTimeout(say, launchSayMs);
    releaseHold = (toHome) => {
      releaseHold = () => {};
      for (const off of offs) off();
      clearTimeout(timer);
      clearTimeout(sayTimer);
      if (layer) layer.inert = false;
      if (disposed) return;
      if (toHome) landSplash(splash, homeMark());
      else setTimeout(() => !disposed && landSplash(splash, null), LAUNCH_FADE_MS);
    };
    offs.push(
      events.on(EV.APP_STATE, (p) => {
        if (p?.state !== 'menu') releaseHold(false);
      }),
      events.on(EV.NET_ERROR, () => releaseHold(true)),
      events.on(EV.NET_STATUS, (p) => {
        if (p?.status === 'closed' && !p.intentional) releaseHold(true);
        else if (saying) say();
      }),
    );
    timer = setTimeout(() => releaseHold(true), launchHoldMs);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    releaseHold(false);
    // A build held unannounced (the early world) is disposed, never announced.
    worldLoader.cancel();
    matchWorldAsked();
    for (const off of launchOffs.splice(0)) off?.();
    env.cancelFrame(frameId);
    if (hiddenTimer !== null) clearInterval(hiddenTimer);
    portalEnv.onAdEnd();
    portalEnv.onAdFinished();
    portal.gameplayStop();
    portal.loadingStop();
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
    bootStep,
    dispose,
    getState: () => state,
    getPrevState: () => prevState,
    isInMatch: () => MATCH_STATES.has(state),
    loadWorld: (mapDef, onProgress) => worldLoader.loadWorld(mapDef, onProgress),
    getLoadedMapId: () => worldLoader.getLoadedMapId(),
    /** A world build is in flight (or held, unannounced: CrazyGames' early world). */
    isLoadingWorld: () => worldLoader.isLoading(),
    /** A world is being built now (a held early world is not): Home's flyover waits for it (polish 5). */
    isBuildingWorld: () => worldLoader.isBuilding(),
    /** CrazyGames' launch Quick Play went out during the boot (7.1 step 4): the session counts it (9.3). */
    launchQuickPlaySent: () => launchSent,
    /** Test hook: run one frame without requestAnimationFrame. */
    frame: (now, hidden = false) => runFrame(now, hidden),
  };
  ctx.app = app;
  return app;
}
