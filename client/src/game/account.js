// The account mirror (CONTRACT 9.3, 8.2, 8.6): the server's `profile`,
// `progress` and `challenge` messages -> getters and bus events, and the
// account intents -> socket messages or same-origin POSTs (sign-in, dev login,
// sign-out, rewarded ads). Nothing here is held back while the app is loading:
// a profile or a challenge tick is not match flow.

import { EV } from '../../../shared/events.js';
import { C2S, S2C, encode } from '../../../shared/protocol.js';

/** Sign-in refusals (`error` of /api/auth/google, or the HTTP status) -> what the player reads. */
const SIGN_IN_FAILED = 'Google sign-in failed. Try again.';
const SIGN_IN_TEXT = {
  aud: SIGN_IN_FAILED,
  iss: SIGN_IN_FAILED,
  signature: SIGN_IN_FAILED,
  exp: 'That sign-in expired. Try again.',
  email: 'Use a Google account with a verified email.',
};
const NOT_SET_UP = 'Sign-in is not set up on this server.';
/** The server merges at most a few guests into one account (mergeCapped): signed in all the same. */
export const MERGE_CAPPED_TEXT = "Signed in. This browser's guest progress stays separate: an account can take in only a few guests.";
/** An early ad claim (409) waits this long, then tries once more. */
const AD_RETRY_MS = 1500;

/**
 * @param {number} status @param {any} body
 * @returns {string}
 */
export function signInMessage(status, body) {
  if (status === 503) return NOT_SET_UP;
  const reason = body && typeof body.error === 'string' ? body.error : '';
  if (SIGN_IN_TEXT[reason]) return SIGN_IN_TEXT[reason];
  if (status === 429) return 'Too many sign-in attempts. Wait a minute and try again.';
  if (status === 0) return 'The server could not be reached. Try again.';
  return SIGN_IN_FAILED;
}

/** A sign-in or ad call the server never answers gives up after this long (M6). */
export const REQUEST_TIMEOUT_MS = 15000;

const realTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

/**
 * @param {any} g the game module's shared state (ctx, events, offline, result, getLoadout)
 * @param {object} [opts] injection points for tests
 * @param {typeof fetch} [opts.fetch]
 * @param {() => void} [opts.reload] after sign-out
 * @param {() => number} [opts.now] wall ms (ad timing)
 * @param {{setTimeout: Function, clearTimeout: Function}} [opts.timers]
 */
export function createAccount(g, opts = {}) {
  const ctx = g.ctx;
  const bus = g.events;
  const fetchFn = opts.fetch || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  const reload = opts.reload || (() => globalThis.location?.reload());
  const now = opts.now || (() => Date.now());
  const timers = opts.timers || realTimers;
  const offs = [];

  /** @type {import('../../../shared/types.js').ProfileView|null} */
  let profile = null;
  /** @type {import('../../../shared/types.js').MatchProgress|null} */
  let progress = null;
  /** @type {import('../../../shared/types.js').AccountConfig|null} */
  let config = null;
  const status = { status: 'offline', error: '' };
  const ad = { phase: 'idle', endsAt: 0, error: '' };
  let adTimer = null;
  let devTried = false;

  // --------------------------------------------------------------- state ---
  function setStatus(next, error = '') {
    status.status = next;
    status.error = error;
    bus.emit(EV.ACCOUNT_STATUS, { status: next, error });
  }
  /** What the status is when nothing is in flight. */
  const restingStatus = () => (!config ? 'offline' : profile && profile.kind === 'account' ? 'account' : 'guest');

  function setProfile(next) {
    profile = next;
    bus.emit(EV.PROFILE, { profile });
    if (status.status !== 'signing-in') setStatus(restingStatus());
  }

  function setAd(phase, endsAt = 0, error = '') {
    ad.phase = phase;
    ad.endsAt = endsAt;
    ad.error = error;
    bus.emit(EV.AD_STATE, { phase, endsAt, error });
  }

  // ---------------------------------------------------------------- http ---
  /** Same-origin JSON POST. Never throws: a network failure, or no answer in REQUEST_TIMEOUT_MS, is status 0. */
  async function post(url, body) {
    if (!fetchFn) return { status: 0, body: null };
    const abort = typeof AbortController === 'function' ? new AbortController() : null;
    const deadline = abort ? timers.setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS) : null;
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body || {}),
        signal: abort ? abort.signal : undefined,
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      return { status: res.status, body: data };
    } catch {
      return { status: 0, body: null };
    } finally {
      if (deadline !== null) timers.clearTimeout(deadline);
    }
  }

  const guestToken = () => ctx.net?.getGuestToken?.() || undefined;

  async function signIn(url, fields) {
    const before = restingStatus();
    setStatus('signing-in');
    const res = await post(url, { ...fields, guest: guestToken() });
    if (res.status === 200 && res.body && res.body.profile) {
      profile = res.body.profile;
      setStatus(restingStatus());
      bus.emit(EV.PROFILE, { profile });
      if (res.body.mergeCapped) bus.emit(EV.TOAST, { text: MERGE_CAPPED_TEXT, kind: 'info', ms: 8000 });
      return;
    }
    const message = signInMessage(res.status, res.body);
    setStatus(before, message);
    bus.emit(EV.NET_ERROR, { code: 'SIGN_IN', message });
  }

  // ----------------------------------------------------------------- ads ---
  async function claimAd(sessionId, retried) {
    setAd('claiming');
    const res = await post('/api/ads/complete', { sessionId });
    if (res.status === 200) {
      setAd('idle');
      if (res.body && res.body.profile) setProfile(res.body.profile);
      return;
    }
    if (res.status === 409 && !retried) {
      adTimer = timers.setTimeout(() => {
        adTimer = null;
        claimAd(sessionId, true);
      }, AD_RETRY_MS);
      return;
    }
    setAd('idle', 0, res.status === 401 ? 'Sign in first.' : 'That ad did not count. Try again.');
  }

  async function watchAd() {
    if (ad.phase !== 'idle') return;
    setAd('starting');
    const res = await post('/api/ads/start', {});
    if (res.status === 200 && res.body && typeof res.body.sessionId === 'string') {
      const minMs = Math.max(0, Number(res.body.minMs) || 0);
      const sessionId = res.body.sessionId;
      setAd('watching', now() + minMs);
      adTimer = timers.setTimeout(() => {
        adTimer = null;
        claimAd(sessionId, false);
      }, minMs);
      return;
    }
    const error = res.status === 401 ? 'Sign in first.' : res.status === 404 ? 'Ad unlocks are coming soon.' : 'Ads could not start. Try again.';
    setAd('idle', 0, error);
  }

  // ------------------------------------------------------------- wiring ---
  const send = (type, fields) => (g.offline ? false : !!ctx.net?.send(encode(type, fields)));

  function wire() {
    const on = (name, fn) => offs.push(bus.on(name, fn));
    on(EV.NET_STATUS, (p) => {
      if (p.status === 'open') {
        config = ctx.net?.getWelcome?.()?.accounts || null;
        setStatus(restingStatus());
        // ?devlogin=<name>: once per page, and only where the server allows it.
        if (!devTried && ctx.params.devlogin && config && config.dev) {
          devTried = true;
          signIn('/api/auth/dev', { name: ctx.params.devlogin });
        }
      } else if (p.status === 'closed') {
        config = null;
        setStatus('offline');
      }
    });
    on(EV.UI_SIGN_IN, (p) => {
      if (status.status === 'signing-in' || !p || typeof p.credential !== 'string') return;
      signIn('/api/auth/google', { credential: p.credential });
    });
    on(EV.UI_SIGN_OUT, async () => {
      await post('/api/auth/logout', {});
      reload();
    });
    on(EV.UI_WATCH_AD, () => {
      watchAd();
    });
    on(EV.UI_EQUIP, (p) => send(C2S.EQUIP, { kind: p.kind, id: p.id }));
    on(EV.UI_SAVE_LOADOUT, (p) => send(C2S.SAVE_LOADOUT, { slot: p.slot, loadout: p.loadout }));
    on(EV.UI_SET_READY, (p) => send(C2S.SET_READY, { ready: !!p.ready }));
    on(EV.UI_PLAY_AGAIN, (p) => {
      if (g.offline) return;
      ctx.settings.set('callsign', p.name);
      send(C2S.PLAY_AGAIN, { name: p.name, loadout: g.getLoadout() });
    });
  }

  /** @param {any} msg @returns {boolean} true when it was an account message */
  function handleMessage(msg) {
    switch (msg.t) {
      case S2C.PROFILE:
        if (msg.profile) setProfile(msg.profile);
        return true;
      case S2C.PROGRESS:
        if (msg.progress) {
          progress = msg.progress;
          bus.emit(EV.MATCH_PROGRESS, { progress });
        }
        return true;
      case S2C.CHALLENGE:
        if (msg.tick) bus.emit(EV.CHALLENGE_TICK, { tick: msg.tick });
        return true;
      default:
        return false;
    }
  }

  return {
    wire,
    handleMessage,
    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      if (adTimer !== null) timers.clearTimeout(adTimer);
      adTimer = null;
    },
    getProfile: () => profile,
    /** Only the progress of the result on screen: a late one for an older match never shows. */
    getProgress: () => (progress && g.result && progress.matchId === g.result.matchId ? progress : null),
    getAccountConfig: () => config,
    getAccountStatus: () => status,
    getAdState: () => ad,
  };
}
