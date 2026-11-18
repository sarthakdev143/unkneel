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

/** Portal SDKs are optional integrations: a missing or blocked script must never stop the game. */
export function createPortal(params = {}, env = {}) {
  const raw = params.portal || new URLSearchParams(env.location?.search || '').get('portal');
  const name = typeof raw === 'string' && PORTALS[raw.toLowerCase()] ? raw.toLowerCase() : null;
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

  function safeCall(fn) {
    try {
      const result = fn();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Portal SDK calls can throw on unsupported host domains.
    }
  }

  function sync(sdkInstance) {
    const game = sdkInstance.game;
    if (name === 'crazygames' && game) {
      if (loading !== sdkLoading) {
        sdkLoading = loading;
        safeCall(() => game[loading ? 'loadingStart' : 'loadingStop']?.call(game));
      }
      if (playing !== sdkPlaying) {
        sdkPlaying = playing;
        safeCall(() => game[playing ? 'gameplayStart' : 'gameplayStop']?.call(game));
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
    if (initPromise) return initPromise;
    initPromise = new Promise((resolve) => {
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
              sdk = candidate;
              sync(sdk);
              finish(sdk);
            })
            .catch(() => finish(null));
        };
        script.onerror = () => finish(null);
        timeout = timers.set(() => finish(null), SDK_TIMEOUT_MS);
        (doc.head || doc.body || doc.documentElement).appendChild(script);
      } catch {
        finish(null);
      }
    });
    return initPromise;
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
    } else playing = value;
    return invoke(sync);
  }

  async function commercialBreak() {
    if (!name) return;
    const at = now();
    if (at - lastAdAt < AD_INTERVAL_MS) return;
    lastAdAt = at;
    const sdkInstance = await init();
    if (!sdkInstance) return;
    await new Promise((resolve) => {
      let started = false;
      let finished = false;
      const timeout = timers.set(finish, AD_TIMEOUT_MS);
      function onStarted() {
        if (started || finished) return;
        started = true;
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

  return {
    name,
    init,
    loadingStart: () => setHook('loading', true),
    loadingStop: () => setHook('loading', false),
    gameplayStart: () => setHook('playing', true),
    gameplayStop: () => setHook('playing', false),
    commercialBreak,
    inviteLink,
    inviteRoomFromUrl,
    prepareInviteLink,
    roomJoined(roomCode) {
      if (name !== 'crazygames') return Promise.resolve();
      const code = normalizeRoomCode(roomCode);
      if (!code) return Promise.resolve();
      return invoke((sdkInstance) => sdkInstance.game?.updateRoom?.({ roomId: code, isJoinable: true, inviteParams: { roomCode: code } }));
    },
    roomLeft() {
      if (name !== 'crazygames') return Promise.resolve();
      return invoke((sdkInstance) => sdkInstance.game?.leftRoom?.());
    },
  };
}
