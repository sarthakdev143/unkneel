// Google Identity Services ID tokens, verified on the server (CONTRACT 6.7):
// an RS256 JWT signed by one of Google's published keys (the JWKS, cached
// for as long as Google's Cache-Control says), for our client id, from
// Google's issuer, not expired, with a verified email. No library: node:crypto
// reads the JWK and checks the signature.

import { createPublicKey, verify as cryptoVerify } from 'node:crypto';

export const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const DEFAULT_MAX_AGE_S = 3600;
/** An unknown key id forces at most one refetch per this long. */
const FORCED_REFETCH_MS = 60000;
/** Expiry is allowed this much clock skew. */
const SKEW_MS = 60000;
const TOKEN_MAX = 4096;
/** A JWKS fetch gives up after this long. */
const JWKS_TIMEOUT_MS = 5000;
/** Keys whose max-age ran out keep serving this long when Google cannot be reached. */
const STALE_KEYS_MS = 24 * 3600 * 1000;

/** Why a credential was refused. */
export class AuthError extends Error {
  /** @param {'malformed'|'alg'|'kid'|'signature'|'aud'|'iss'|'exp'|'email'|'jwks'} reason @param {string} [detail] */
  constructor(reason, detail) {
    super(`sign-in refused (${reason}${detail ? `: ${detail}` : ''})`);
    this.name = 'AuthError';
    this.reason = reason;
  }
}

function decodePart(part) {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new AuthError('malformed');
  let value;
  try {
    value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    throw new AuthError('malformed');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AuthError('malformed');
  return value;
}

/**
 * @param {{clientId: string, fetch?: typeof globalThis.fetch, now?: () => number, timeoutMs?: number}} opts
 * @returns {{verify(idToken: string): Promise<{sub: string, email: string, name: string}>}}
 */
export function createGoogleVerifier({ clientId, fetch = globalThis.fetch, now = Date.now, timeoutMs = JWKS_TIMEOUT_MS }) {
  /** @type {Map<string, import('node:crypto').KeyObject>|null} */
  let keys = null;
  let expiresAt = 0;
  /** @type {Promise<Map<string, any>>|null} */
  let inflight = null;
  let lastForcedAt = -Infinity;
  let fetchedAt = 0;

  async function download() {
    let res;
    try {
      // A black-holed connection must not park every sign-in until the network gives up.
      res = await fetch(JWKS_URL, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new AuthError('jwks', err && err.message);
    }
    if (!res || !res.ok) throw new AuthError('jwks', `HTTP ${res && res.status}`);
    let body;
    try {
      body = await res.json();
    } catch {
      throw new AuthError('jwks', 'not JSON');
    }
    const map = new Map();
    for (const jwk of (body && Array.isArray(body.keys) ? body.keys : [])) {
      if (!jwk || typeof jwk.kid !== 'string') continue;
      try {
        map.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
      } catch {
        // a key we cannot read is a key nobody can use
      }
    }
    const m = /max-age=(\d+)/i.exec((res.headers && res.headers.get && res.headers.get('cache-control')) || '');
    keys = map;
    fetchedAt = now();
    expiresAt = fetchedAt + (m ? Number(m[1]) : DEFAULT_MAX_AGE_S) * 1000;
    return map;
  }

  /** A refetch that failed: the last good keys still serve for STALE_KEYS_MS after they expired. */
  async function refreshOrStale() {
    try {
      await refresh();
    } catch (err) {
      if (!keys || now() - expiresAt > STALE_KEYS_MS) throw err;
    }
  }

  /** One fetch at a time: concurrent callers share it. */
  function refresh() {
    if (!inflight) {
      inflight = download().finally(() => {
        inflight = null;
      });
    }
    return inflight;
  }

  async function keyFor(kid) {
    if (!keys || now() >= expiresAt) await refreshOrStale();
    let key = keys && keys.get(kid);
    if (!key && now() - lastForcedAt >= FORCED_REFETCH_MS) {
      // Google rotates its keys: a kid we have not seen may be brand new.
      lastForcedAt = now();
      await refresh();
      key = keys && keys.get(kid);
    }
    if (!key) throw new AuthError('kid');
    return key;
  }

  return {
    async verify(idToken) {
      if (typeof idToken !== 'string' || idToken.length === 0 || idToken.length > TOKEN_MAX) throw new AuthError('malformed');
      const parts = idToken.split('.');
      if (parts.length !== 3) throw new AuthError('malformed');
      const header = decodePart(parts[0]);
      const payload = decodePart(parts[1]);
      if (header.alg !== 'RS256') throw new AuthError('alg');
      if (typeof header.kid !== 'string') throw new AuthError('kid');
      const key = await keyFor(header.kid);
      let ok = false;
      try {
        ok = cryptoVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
      } catch {
        ok = false;
      }
      if (!ok) throw new AuthError('signature');
      if (payload.aud !== clientId) throw new AuthError('aud');
      if (!ISSUERS.has(payload.iss)) throw new AuthError('iss');
      if (!(Number(payload.exp) * 1000 > now() - SKEW_MS)) throw new AuthError('exp');
      if (payload.email_verified !== true || typeof payload.email !== 'string' || payload.email.length === 0) throw new AuthError('email');
      if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 255) throw new AuthError('malformed');
      const name = typeof payload.given_name === 'string' && payload.given_name ? payload.given_name : typeof payload.name === 'string' ? payload.name : '';
      return { sub: payload.sub, email: payload.email.toLowerCase(), name };
    },
  };
}
