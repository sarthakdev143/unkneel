import { normalizeRoomCode } from '../../../shared/protocol.js';

const PORTALS = {
  crazygames: {
    src: 'https://sdk.crazygames.com/crazygames-sdk-v3.js',
    sdk: (win) => win.CrazyGames?.SDK,
  },
  poki: {
    src: 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js',
    sdk: (win) => win.PokiSDK,
  },
};
const AD_INTERVAL_MS = 3 * 60 * 1000;
const AD_TIMEOUT_MS = 30 * 1000;
const SDK_TIMEOUT_MS = 10 * 1000;
/**
 * CrazyGames' v3 script drops a gameplayStart or gameplayStop within 1000 ms of the last accepted
 * one of the same name (read 2026-11-23). The adapter never calls inside that window: it holds the
 * latest state and sends it once allowed, so the platform always ends on the game's own state.
 */
const CG_PLAY_THROTTLE_MS = 1050;

/** A CrazyGames host: crazygames.com and its country domains, any subdomain (games.crazygames.com). */
const CRAZYGAMES_HOST = /(^|\.)crazygames\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/i;
/** A Poki host: poki.com, any subdomain (www.poki.com). */
const POKI_HOST = /(^|\.)poki\.com$/i;

/**
 * The page really runs inside a portal page: it is framed, and an ancestor origin
 * (location.ancestorOrigins, Chromium and Safari) or the referrer (Firefox) is a host matching
 * `hostRe`. A `?portal=…` page opened on its own (the owner, a friend, a test) is not, so the
 * server's funnel counts only players who came through a portal (CONTRACT 4.2 `hello.portal`).
 * @param {any} win @param {RegExp} hostRe
 */
function framedByHost(win, hostRe) {
  try {
    if (!win || win.top === win.self) return false;
  } catch {
    // a top we may not even compare: framed
  }
  const urls = [];
  try {
    const ao = win.location?.ancestorOrigins;
    if (ao) for (let i = 0; i < ao.length; i++) urls.push(String(ao[i]));
  } catch {
    // unreadable: the referrer alone
  }
  try {
    if (win.document?.referrer) urls.push(String(win.document.referrer));
  } catch {
    // none
  }
  return urls.some((u) => {
    try {
      return hostRe.test(new URL(u).hostname);
    } catch {
      return false;
    }
  });
}

/** The page really runs inside a CrazyGames page (see framedByHost). @param {any} win */
export function framedByCrazyGames(win) {
  return framedByHost(win, CRAZYGAMES_HOST);
}

/** The page really runs inside a Poki page (see framedByHost). @param {any} win */
export function framedByPoki(win) {
  return framedByHost(win, POKI_HOST);
}

/** Portal SDKs are optional integrations: a missing or blocked script must never stop the game. */
export function createPortal(params = {}, env = {}) {
  const raw = params.portal || new URLSearchParams(env.location?.search || '').get('portal');
  const key = typeof raw === 'string' ? raw.toLowerCase() : '';
  const name = Object.hasOwn(PORTALS, key) ? key : null;
  const win = env.window || globalThis;
  const doc = env.document || win.document;
  const timers = {
    set: (fn, ms) => (env.setTimeout || globalThis.setTimeout)(fn, ms),
    clear: (id) => (env.clearTimeout || globalThis.clearTimeout)(id),
  };
  const now = env.now || (() => (globalThis.performance?.now?.() ?? Date.now()));
  const inviteLinks = new Map();
  let sdk = null;
  let initPromise = null;
  let loading = false;
  let sdkLoading = false;
  let playing = false;
  let sdkPlaying = false;
  let pokiLoadingStarted = false;
  let pokiLoadingFinished = false;
  let lastAdAt = -Infinity;
  const crazy = name === 'crazygames';
  /** Portals that prohibit player text chat (9.14): CrazyGames via its filter/disableChat, Poki always off. */
  const chatOff = crazy || name === 'poki';
  /** CrazyGames' happytime: said once when a match's play starts, until the next match loads. */
  let happySent = false;
  /** When gameplayStart / gameplayStop last reached CrazyGames (now()), and the call held meanwhile. */
  const lastPlay = {};
  let playTimer = null;
  /** CrazyGames' features (platform/crazygames.js), once the game subsystem installs them. */
  let ext = null;
  /** Listeners by kind ('settings', 'join', 'user'): kept here, so they may come before the chunk. */
  const listeners = { settings: new Set(), join: new Set(), user: new Set() };

  function safeCall(fn) {
    try {
      const result = fn();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Portal SDK calls can throw on unsupported host domains.
    }
  }

  function emit(kind, value) {
    if (kind === 'settings') safeCall(() => env.onSettings?.({ ...value }));
    for (const fn of [...listeners[kind]]) safeCall(() => fn(kind === 'settings' ? { ...value } : value));
  }

  function on(kind, fn) {
    listeners[kind].add(fn);
    return () => listeners[kind].delete(fn);
  }

  function sync(sdkInstance) {
    const game = sdkInstance.game;
    if (name === 'crazygames' && game) {
      if (loading !== sdkLoading) {
        sdkLoading = loading;
        safeCall(() => game[loading ? 'loadingStart' : 'loadingStop']?.call(game));
      }
      if (playTimer !== null) timers.clear(playTimer);
      playTimer = null;
      // Back to what the platform holds: a held call is simply not sent.
      if (playing === sdkPlaying) return;
      const method = playing ? 'gameplayStart' : 'gameplayStop';
      const wait = lastPlay[method] === undefined ? 0 : lastPlay[method] + CG_PLAY_THROTTLE_MS - now();
      if (wait > 0) {
        playTimer = timers.set(() => {
          playTimer = null;
          if (sdk) sync(sdk);
        }, wait);
        return;
      }
      sdkPlaying = playing;
      lastPlay[method] = now();
      safeCall(() => game[method]?.call(game));
      if (playing && !happySent) {
        happySent = true;
        safeCall(() => game.happytime?.call(game));
      }
    } else if (name === 'poki' && sdkInstance) {
      if (loading && !sdkLoading) {
        sdkLoading = true;
      } else if (!loading) {
        const hadLoading = sdkLoading || pokiLoadingStarted;
        sdkLoading = false;
        if (hadLoading && !pokiLoadingFinished) {
          pokiLoadingFinished = true;
          safeCall(() => sdkInstance.gameLoadingFinished?.());
        }
      }
      if (playing !== sdkPlaying) {
        sdkPlaying = playing;
        safeCall(() => sdkInstance[playing ? 'gameplayStart' : 'gameplayStop']?.());
      }
    }
  }

  function init() {
    if (!name) return Promise.resolve(null);
    if (!initPromise) initPromise = loadSdk();
    return initPromise;
  }

  function loadSdk() {
    return new Promise((resolve) => {
      let settled = false;
      let timeout;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (timeout !== undefined) timers.clear(timeout);
        resolve(value);
      };
      try {
        if (!doc?.createElement) return finish(null);
        const script = doc.createElement('script');
        script.src = PORTALS[name].src;
        script.async = true;
        script.onload = () => {
          const candidate = PORTALS[name].sdk(win);
          if (!candidate || typeof candidate.init !== 'function') return finish(null);
          Promise.resolve()
            .then(() => candidate.init())
            .then(() => {
              // CrazyGames' script outside CrazyGames (and not on a local host): every call would throw.
              if (crazy && candidate.environment === 'disabled') return finish(null);
              sdk = candidate;
              sync(sdk);
              return finish(sdk);
            })
            .catch(() => finish(null));
        };
        script.onerror = () => finish(null);
        timeout = timers.set(() => finish(null), SDK_TIMEOUT_MS);
        (doc.head || doc.body || doc.documentElement).appendChild(script);
      } catch {
        finish(null);
      }
      return undefined;
    });
  }

  function invoke(fn) {
    if (!name) return Promise.resolve();
    return init().then((sdkInstance) => {
      if (sdkInstance) safeCall(() => fn(sdkInstance));
    });
  }

  function setHook(key, value) {
    if (!name || (key === 'loading' ? loading : playing) === value) return Promise.resolve();
    if (key === 'loading') {
      loading = value;
      if (name === 'poki' && value) pokiLoadingStarted = true;
      if (value) happySent = false;
    } else playing = value;
    return invoke(sync);
  }

  async function commercialBreak() {
    if (!name) return;
    if (now() - lastAdAt < AD_INTERVAL_MS) return;
    const sdkInstance = await init();
    if (!sdkInstance) return;
    await new Promise((resolve) => {
      let started = false;
      let finished = false;
      const timeout = timers.set(finish, AD_TIMEOUT_MS);
      function onStarted() {
        if (started || finished) return;
        started = true;
        lastAdAt = now(); // only a shown ad starts the cooldown: a failed request may retry at once
        safeCall(() => env.onAdStart?.());
      }
      function finish() {
        if (finished) return;
        finished = true;
        timers.clear(timeout);
        if (started) safeCall(() => env.onAdEnd?.());
        safeCall(() => env.onAdFinished?.());
        resolve();
      }
      safeCall(() => env.onAdRequest?.());
      try {
        if (name === 'crazygames') {
          if (typeof sdkInstance.ad?.requestAd !== 'function') return finish();
          const request = sdkInstance.ad?.requestAd?.('midgame', {
            adStarted: onStarted,
            adFinished: finish,
            adError: finish,
          });
          if (request && typeof request.catch === 'function') request.catch(finish);
        } else {
          const request = sdkInstance.commercialBreak?.(onStarted);
          if (request && typeof request.then === 'function') request.then(finish, finish);
          else if (typeof sdkInstance.commercialBreak !== 'function') finish();
        }
      } catch {
        finish();
      }
    });
  }

  function inviteLink(roomCode) {
    const code = normalizeRoomCode(roomCode);
    if (!code || !name) return null;
    if (name === 'poki') return inviteLinks.get(code) || null;
    try {
      const url = sdk?.game?.inviteLink?.({ roomCode: code });
      return typeof url === 'string' ? url : null;
    } catch {
      return null;
    }
  }

  async function prepareInviteLink(roomCode) {
    const code = normalizeRoomCode(roomCode);
    if (!code || !name) return null;
    const sdkInstance = await init();
    if (!sdkInstance) return null;
    if (name === 'crazygames') return inviteLink(code);
    try {
      const url = await sdkInstance.shareableURL?.({ room: code });
      if (typeof url !== 'string') return null;
      inviteLinks.set(code, url);
      return url;
    } catch {
      return null;
    }
  }

  function inviteRoomFromUrl() {
    if (!name || !sdk) return null;
    try {
      const game = sdk.game;
      const rawCode =
        (name === 'crazygames' && (game?.getInviteParam?.('roomCode') ?? game?.inviteParams?.roomCode)) ||
        (name === 'poki' && (sdk.getURLParam?.('room') ?? sdk.getURLParam?.('roomCode')));
      return normalizeRoomCode(rawCode);
    } catch {
      return null;
    }
  }

  const api = {
    name,
    /** Inside a real portal page (framedByCrazyGames / framedByPoki): only then does the hello say `portal`. */
    framed: name === 'crazygames' ? framedByCrazyGames(win) : name === 'poki' ? framedByPoki(win) : false,
    init,
    loadingStart: () => setHook('loading', true),
    loadingStop: () => setHook('loading', false),
    gameplayStart: () => setHook('playing', true),
    gameplayStop: () => setHook('playing', false),
    commercialBreak,
    inviteLink,
    inviteRoomFromUrl,
    prepareInviteLink,
    /**
     * CrazyGames' features (CONTRACT 9.14), a chunk the game subsystem `import()`s on this page
     * only: `mod` is platform/crazygames.js; with a ctx it also wires the app's side.
     */
    install(mod, ctx) {
      if (!crazy || ext) return ext;
      ext = mod.createCrazyGames({ ready: init(), now, timers, emit });
      if (ctx) mod.wireCrazyGames(ctx, api);
      return ext;
    },
    /** The room the player is in and whether a friend could join it; CrazyGames hears each change once. */
    roomJoined: (roomCode, joinable = true) => (ext ? ext.roomJoined(roomCode, joinable) : Promise.resolve()),
    roomLeft: () => (ext ? ext.roomLeft() : Promise.resolve()),
    /** chat: player chat shown and sent; muteAudio: the platform asks for silence. */
    getSettings: () => (ext ? ext.getSettings() : { chat: !chatOff, muteAudio: false }),
    /** CrazyGames: only with its filter in, and not while the player turned chat off there; Poki: never. */
    chatEnabled: () => (ext ? ext.chatEnabled() : !chatOff),
    /** Chat and callsigns as a CrazyGames page shows them (profanity masked); elsewhere unchanged. */
    filterText: (text) => (ext ? ext.filterText(text) : text),
    onSettingsChange: (fn) => on('settings', fn),
    /** A CrazyGames invite accepted while the game is open: the room code. */
    onJoinRoom: (fn) => on('join', fn),
    /** A guest signed in on CrazyGames: the username. */
    onUsernameChange: (fn) => on('user', fn),
    /** CrazyGames launched the game for a party: straight into a joinable room. */
    instantMultiplayer: () => !!ext?.instantMultiplayer(),
    /** The signed-in CrazyGames username (null: a guest, or no account here). */
    username: () => (ext ? ext.username() : Promise.resolve(null)),
    /**
     * CrazyGames' plain launch (no invite, not instant multiplayer), once the SDK has answered or failed:
     * its signed-in username ('' for none); null for any other launch. No chunk: the boot reads it (7.1).
     * @returns {Promise<string|null>}
     */
    async plainLaunch() {
      if (!crazy) return null;
      const s = await init();
      if (inviteRoomFromUrl() || s?.game?.isInstantMultiplayer) return null;
      try {
        const user = s?.user?.isUserAccountAvailable ? await s.user.getUser() : null;
        return typeof user?.username === 'string' ? user.username : '';
      } catch {
        return '';
      }
    },
  };
  return api;
}
