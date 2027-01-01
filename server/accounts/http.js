// The HTTP side of accounts (CONTRACT 6.7): sign-in, sign-out, invite links,
// deletion, data export and the support webhook. Runs in front of the static
// handler; returns true when it answered the request.
//
// Every POST under /api/auth/ must come from a page of this
// site (an Origin header whose host is ours), carry JSON of at most 16 KiB,
// and stay under 30 requests a minute per address.

import { ERR } from '../../shared/constants.js';
import { sanitizeName } from '../../shared/protocol.js';
import { SILENT_LOG } from '../log.js';
import { clientAddress, sameOrigin, secureRequest, parseProxyTrust } from '../address.js';
import { SlidingWindow } from '../limits.js';
import { AuthError } from './google.js';
import { sessionCookie, clearSessionCookie, parseCookies, refCookie, REF_COOKIE, verifyGuest } from './tokens.js';
import { isReferralCode } from './referrals.js';
import { LEADERBOARDS, LEADERBOARD_MAX } from './store.js';

function decodeSegment(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return '';
  }
}

/** JSON bodies of the auth routes. */
const BODY_MAX = 16 * 1024;
/** The raw body of a webhook delivery. */
const WEBHOOK_BODY_MAX = 64 * 1024;
const CREDENTIAL_MAX = 4096;
const GUEST_MAX = 200;
/** Requests per minute per address on the guarded routes. */
const RATE = [30, 60000];
/** Webhook deliveries per minute per address: far more than a payment provider sends, a cap on floods. */
export const WEBHOOK_RATE = [120, 60000];
/** Buckets kept before the oldest quiet ones are dropped. */
const BUCKETS_MAX = 4096;
/** How long one leaderboard answer is reused (CONTRACT 6.7 "Leaderboards"). */
const LEADERBOARD_CACHE_MS = 60000;

// The same security headers server/static.js puts on static answers (CRITIQUE 15 N3), with a
// JSON-tight CSP: an API answer is never a document, so nothing may load from it.
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'",
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
};

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...SECURITY_HEADERS };

function sendJson(res, status, body, extra = {}) {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { ...JSON_HEADERS, 'Content-Length': Buffer.byteLength(text), ...extra });
  res.end(text);
  return true;
}

/**
 * The body of a request, up to `max` bytes.
 * @returns {Promise<Buffer|null>} null when it is longer (the rest is discarded)
 */
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > max) {
      req.resume();
      resolve(null);
      return;
    }
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk) => {
      if (over) return;
      size += chunk.length;
      if (size > max) {
        over = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const optionalString = (v, max) => v === undefined || (typeof v === 'string' && v.length <= max);

/**
 * @param {ReturnType<import('./index.js').createAccounts>} accounts
 * @param {{proxyTrust?: import('../address.js').ProxyTrust, production?: boolean, log?: import('../log.js').Logger}} [opts]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<boolean>}
 */
export function createAccountRoutes(accounts, { proxyTrust = parseProxyTrust(''), production = false, log = SILENT_LOG } = {}) {
  /**
   * A per-address limiter: true when the request is over the limit. Buckets are kept in
   * least-recently-used order, so a flood of new addresses evicts the quiet ones first.
   * @param {[number, number]} rate [requests, window ms]
   */
  function limiter(rate) {
    /** @type {Map<string, SlidingWindow>} address ('local' = this machine) -> window */
    const buckets = new Map();
    return (req) => {
      const { ip } = clientAddress(req.socket?.remoteAddress, req.headers['x-forwarded-for'], proxyTrust);
      const key = ip || 'local';
      let w = buckets.get(key);
      if (w) {
        buckets.delete(key);
      } else {
        if (buckets.size >= BUCKETS_MAX) buckets.delete(buckets.keys().next().value);
        w = new SlidingWindow(rate[0], rate[1]);
      }
      buckets.set(key, w);
      return !w.allow(performance.now());
    };
  }
  const rateLimited = limiter(RATE);
  const webhookLimited = limiter(WEBHOOK_RATE);
  const leaderboardLimited = limiter(RATE);
  /** `board:n` -> { at, rows } (rows keep their profile ids; they never leave this closure). */
  const leaderboardCache = new Map();
  /** Cookies carry Secure on an https request, and always in production (the 180-day session must
   *  not ride plain http just because a proxy's scheme was not believed). */
  const cookieSecure = (req) => production || secureRequest(req, proxyTrust);

  /**
   * The checks every guarded POST passes, then its JSON body.
   * @returns {Promise<{ok: true, body: any} | {ok: false}>} ok false = already answered
   */
  async function guarded(req, res) {
    if (rateLimited(req)) {
      sendJson(res, 429, { error: 'rate' }, { 'Retry-After': '60' });
      return { ok: false };
    }
    if (req.headers.origin === undefined || !sameOrigin(req, proxyTrust)) {
      sendJson(res, 403, { error: 'origin' });
      return { ok: false };
    }
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') {
      sendJson(res, 415, { error: 'json' });
      return { ok: false };
    }
    const raw = await readBody(req, BODY_MAX);
    if (!raw) {
      sendJson(res, 413, { error: 'size' }, { Connection: 'close' });
      return { ok: false };
    }
    let body;
    try {
      body = raw.length === 0 ? {} : JSON.parse(raw.toString('utf8'));
    } catch {
      sendJson(res, 400, { error: 'json' });
      return { ok: false };
    }
    if (!isObj(body)) {
      sendJson(res, 400, { error: 'json' });
      return { ok: false };
    }
    return { ok: true, body };
  }

  /** 200 with the profile and the session cookie, after a sign-in. */
  function signedIn(req, res, out, guestToken) {
    const identity = { kind: 'account', profileId: out.profileId, guestId: verifyGuest(accounts.secret, guestToken, Math.floor(accounts.wallNow() / 1000)) || '' };
    return sendJson(res, 200, { profile: accounts.profileView(identity), merged: out.merged, mergeCapped: !!out.mergeCapped }, { 'Set-Cookie': sessionCookie(out.sessionToken, cookieSecure(req)) });
  }

  function signInFailed(res, err) {
    // Google out of reach is the server's problem, not a bad credential.
    if (err instanceof AuthError) return sendJson(res, err.reason === 'jwks' ? 503 : 401, { error: err.reason });
    if (err && err.message === 'store') return sendJson(res, 503, { error: 'unavailable' });
    log.error('accounts: sign-in failed', err);
    return sendJson(res, 500, { error: 'server' });
  }

  async function google(req, res) {
    const g = await guarded(req, res);
    if (!g.ok) return true;
    const { credential, guest } = g.body;
    if (typeof credential !== 'string' || credential.length > CREDENTIAL_MAX || !optionalString(guest, GUEST_MAX)) return sendJson(res, 400, { error: 'fields' });
    if (!accounts.config().google || !accounts.store) return sendJson(res, 503, { error: 'unavailable' });
    const ref = parseCookies(req.headers.cookie)[REF_COOKIE];
    try {
      return signedIn(req, res, await accounts.signInGoogle(credential, guest, ref), guest);
    } catch (err) {
      return signInFailed(res, err);
    }
  }

  async function dev(req, res) {
    if (!accounts.config().dev) return sendJson(res, 404, { error: 'not found' });
    const g = await guarded(req, res);
    if (!g.ok) return true;
    const { name, guest } = g.body;
    const clean = typeof name === 'string' ? sanitizeName(name) : null;
    if (!clean || !optionalString(guest, GUEST_MAX)) return sendJson(res, 400, { error: 'fields' });
    if (!accounts.store) return sendJson(res, 503, { error: 'unavailable' });
    try {
      return signedIn(req, res, accounts.signInDev(clean, guest), guest);
    } catch (err) {
      return signInFailed(res, err);
    }
  }

  async function logout(req, res) {
    const g = await guarded(req, res);
    if (!g.ok) return true;
    const id = accounts.sessionFromCookie(req.headers.cookie);
    if (id > 0) accounts.signOut(id);
    res.writeHead(204, { 'Cache-Control': 'no-store', 'Set-Cookie': clearSessionCookie(cookieSecure(req)), ...SECURITY_HEADERS });
    res.end();
    return true;
  }

  /**
   * Who a guarded POST names: the account of the session cookie, else the guest of a signed
   * token in the body (`body.guest`: the token lives in localStorage, never in a cookie).
   * @returns {{kind: 'account'|'guest', profileId: number, guestId: string}|null}
   */
  function identityOf(req, body) {
    const id = accounts.sessionFromCookie(req.headers.cookie);
    if (id > 0) return { kind: 'account', profileId: id, guestId: '' };
    const token = body.guest;
    const guestId = typeof token === 'string' && token.length <= GUEST_MAX ? verifyGuest(accounts.secret, token, Math.floor(accounts.wallNow() / 1000)) : null;
    return guestId ? { kind: 'guest', profileId: 0, guestId } : null;
  }

  /** `POST /api/auth/delete` `{confirm: true}`: the signed-in account, else the guest of `guest`. Irreversible. */
  async function deleteProfile(req, res) {
    const g = await guarded(req, res);
    if (!g.ok) return true;
    if (!accounts.store) return sendJson(res, 503, { error: 'unavailable' });
    if (g.body.confirm !== true) return sendJson(res, 400, { error: 'fields' });
    const identity = identityOf(req, g.body);
    if (!identity) return sendJson(res, 401, { error: 'session' });
    if (identity.kind === 'account') {
      const out = accounts.deleteAccount(identity.profileId);
      if (!out) return sendJson(res, 503, { error: 'unavailable' });
      return sendJson(res, 200, { ok: true, deleted: out }, { 'Set-Cookie': clearSessionCookie(cookieSecure(req)) });
    }
    const out = accounts.deleteGuest(identity.guestId);
    if (!out) return sendJson(res, 404, { error: 'not found' });
    return sendJson(res, 200, { ok: true, deleted: out });
  }

  /** `POST /api/auth/prestige`: the opt-in level-100 prestige (CONTRACT 6.7 "Prestige"), for the signed-in
   *  account or the guest of `guest`; answers the profile it just changed. */
  async function prestige(req, res) {
    const g = await guarded(req, res);
    if (!g.ok) return true;
    if (!accounts.store) return sendJson(res, 503, { error: 'unavailable' });
    const identity = identityOf(req, g.body);
    if (!identity) return sendJson(res, 401, { error: 'session' });
    const err = accounts.prestige(identity);
    if (err) {
      if (err.code === ERR.RATE_LIMIT) return sendJson(res, 429, { error: 'rate', message: err.message }, { 'Retry-After': '60' });
      return sendJson(res, 409, { error: 'prestige', message: err.message });
    }
    // The row the prestige wrote, not profileView(identity): the guest identity here has profileId 0
    // (the token names a guest id), and profileView answers the fresh virtual guest for that.
    const row = identity.profileId > 0 ? accounts.store.getProfile(identity.profileId) : accounts.store.getByGuest(identity.guestId);
    const viewIdentity = row ? { ...identity, profileId: row.id } : identity;
    return sendJson(res, 200, { ok: true, profile: accounts.profileView(viewIdentity) });
  }

  /** `POST /api/auth/export`: everything saved for the signed-in account, or for the guest of `guest`. */
  async function exportData(req, res) {
    const g = await guarded(req, res);
    if (!g.ok) return true;
    if (!accounts.store) return sendJson(res, 503, { error: 'unavailable' });
    const identity = identityOf(req, g.body);
    if (!identity) return sendJson(res, 401, { error: 'session' });
    const data = accounts.exportData(identity);
    if (!data) return sendJson(res, 404, { error: 'not found' });
    return sendJson(res, 200, data, { 'Content-Disposition': 'attachment; filename="unkneel-export.json"' });
  }

  /**
   * `/r/<code>`, read from the raw path (before any dot-segment is resolved): a well-formed code
   * goes into the bl_ref cookie (whether an account owns it is checked at sign-up); always back to the game.
   */
  function referral(req, res, rawPath) {
    const code = decodeSegment(rawPath.slice(3)).toUpperCase();
    const headers = { Location: '/', 'Cache-Control': 'no-store', ...SECURITY_HEADERS };
    if (isReferralCode(code)) headers['Set-Cookie'] = refCookie(code, cookieSecure(req));
    res.writeHead(302, headers);
    res.end();
    return true;
  }

  /**
   * `GET /api/leaderboard?board=level|wins|matches|weekly&n=50` (CONTRACT 6.7 "Leaderboards"): public,
   * like `/r/<code>`; rate-limited like the auth routes, and one answer per board+size is
   * reused for a minute so a crowd cannot keep sqlite busy. The caller's own row (from its
   * session cookie, when it has one) is marked `you`; ids and emails never go out.
   */
  function leaderboard(req, res, url) {
    if (leaderboardLimited(req)) return sendJson(res, 429, { error: 'rate' }, { 'Retry-After': '60' });
    const board = url.searchParams.get('board') ?? 'level';
    if (!Object.hasOwn(LEADERBOARDS, board)) return sendJson(res, 400, { error: 'board' });
    const raw = url.searchParams.get('n');
    const parsed = raw === null ? LEADERBOARD_MAX : Math.floor(Number(raw));
    const n = Number.isFinite(parsed) ? Math.max(1, Math.min(LEADERBOARD_MAX, parsed)) : LEADERBOARD_MAX;
    const key = `${board}:${n}`;
    const hit = leaderboardCache.get(key);
    let rows = hit && Date.now() - hit.at < LEADERBOARD_CACHE_MS ? hit.rows : null;
    if (!rows) {
      if (!accounts.store || typeof accounts.leaderboard !== 'function') return sendJson(res, 503, { error: 'unavailable' });
      rows = accounts.leaderboard(board, n);
      if (!rows) return sendJson(res, 503, { error: 'unavailable' });
      leaderboardCache.set(key, { at: Date.now(), rows });
    }
    const youId = typeof accounts.sessionFromCookie === 'function' ? accounts.sessionFromCookie(req.headers.cookie) : 0;
    return sendJson(res, 200, {
      board,
      entries: rows.map((r) => ({ rank: r.rank, callsign: r.callsign, level: r.level, value: r.value, you: youId > 0 && r.profileId === youId })),
    });
  }

  /** Buy Me a Coffee: no Origin / JSON checks (a server calls it); the raw bytes are what is signed. */
  async function bmcWebhook(req, res) {
    if (webhookLimited(req)) return sendJson(res, 429, { error: 'rate' }, { 'Retry-After': '60' });
    const raw = await readBody(req, WEBHOOK_BODY_MAX);
    if (!raw) return sendJson(res, 413, { error: 'size' }, { Connection: 'close' });
    const out = accounts.supportWebhook(raw, req.headers);
    return sendJson(res, out.status, out.body);
  }

  const POST_ROUTES = {
    '/api/auth/google': google, '/api/auth/dev': dev, '/api/auth/logout': logout,
    '/api/auth/delete': deleteProfile, '/api/auth/export': exportData, '/api/auth/prestige': prestige,
    '/api/webhooks/bmc': bmcWebhook,
  };

  return async function route(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return false;
    }
    const pathname = url.pathname;
    const method = req.method || 'GET';
    const rawPath = String(req.url || '').split('?')[0];
    if (rawPath.startsWith('/r/') && (method === 'GET' || method === 'HEAD')) return referral(req, res, rawPath);
    if (pathname === '/api/leaderboard' && method === 'GET') return leaderboard(req, res, url);
    if (pathname !== '/api' && !pathname.startsWith('/api/')) return false;
    const handler = method === 'POST' && Object.hasOwn(POST_ROUTES, pathname) ? POST_ROUTES[pathname] : null;
    if (handler) return handler(req, res);
    return sendJson(res, 404, { error: 'not found' });
  };
}
