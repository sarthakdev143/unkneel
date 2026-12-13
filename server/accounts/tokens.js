// Credentials the server signs itself: the server secret, the guest token
// (kept by the browser in localStorage) and the session token (an httpOnly
// cookie), plus the Set-Cookie strings that carry them (CONTRACT 6.7).
// Both tokens are `<kind>.<fields>.<HMAC-SHA256 base64url>`; nothing in them
// is secret, the signature is what makes them unforgeable.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SILENT_LOG } from '../log.js';

export const SESSION_COOKIE = 'bl_session';
export const REF_COOKIE = 'bl_ref';
/** A session lasts this long from sign-in (seconds). */
export const SESSION_MAX_AGE_S = 180 * 86400;
/** The referral cookie lasts this long (seconds). */
export const REF_MAX_AGE_S = 30 * 86400;
/** A token issued further in the future than this is refused (seconds of clock skew allowed). */
const FUTURE_SKEW_S = 86400;
/** A guest token carrying an issue time is refused after this long unused (seconds).
 *  bindHello reissues on every hello, so an active guest's token never ages out; legacy
 *  tokens without an issue time are accepted and rotated into this form on next bind. */
export const GUEST_MAX_AGE_S = 365 * 86400;
const TOKEN_MAX = 200;
const SECRET_MIN = 32;
/** Distinct characters a configured SESSION_SECRET needs in production: 'aaaa…'×40 is long but guessable. */
const SECRET_MIN_DISTINCT = 10;
const SECRET_FILE = 'session-secret';

const GUEST_RE = /^g\.([0-9a-f]{32})(?:\.([0-9]{1,12}))?\.([A-Za-z0-9_-]{43})$/;
const SESSION_RE = /^s\.([1-9][0-9]{0,14})\.([0-9]{1,9})\.([0-9]{1,12})\.([A-Za-z0-9_-]{43})$/;

function mac(secret, data) {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

function sameMac(secret, data, sig) {
  const want = Buffer.from(mac(secret, data));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/**
 * The secret every token is signed with: SESSION_SECRET when it is long
 * enough, else DATA_DIR/session-secret (made once, 32 random bytes as hex,
 * mode 0600), else a random secret that lives until the process exits.
 * @param {{env?: Record<string, string|undefined>, dataDir: string, production?: boolean, log?: import('../log.js').Logger}} opts
 * @returns {Buffer}
 */
export function loadSecret({ env = process.env, dataDir, production = false, log = SILENT_LOG }) {
  const configured = env.SESSION_SECRET || '';
  if (configured.length >= SECRET_MIN) {
    // In production a long-but-degenerate secret ('aaaa…'×40) is refused — any leaked guest
    // token would be a known-answer pair against it — and the generated file secret is used.
    // Outside production the configured value stands (tests and local dev keep their fixtures).
    if (!production || new Set(configured).size >= SECRET_MIN_DISTINCT) return Buffer.from(configured, 'utf8');
    log.warn('accounts: SESSION_SECRET is too weak (fewer than 10 distinct characters); using a secret generated into the data folder');
  }
  if (production) log.warn('accounts: SESSION_SECRET is not set (or shorter than 32 characters); using a secret generated into the data folder');
  const file = join(dataDir, SECRET_FILE);
  try {
    const text = readFileSync(file, 'utf8').trim();
    if (text.length >= SECRET_MIN) return Buffer.from(text, 'utf8');
  } catch {
    // not made yet
  }
  const fresh = randomBytes(32).toString('hex');
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, `${fresh}\n`, { mode: 0o600 });
  } catch (err) {
    log.warn(`accounts: cannot write ${file} (${err && err.message}); guests keep their progress only until the server restarts`);
  }
  return Buffer.from(fresh, 'utf8');
}

/** A new guest id: 32 lowercase hex characters. */
export function newGuestId() {
  return randomBytes(16).toString('hex');
}

/**
 * @param {Buffer} secret @param {string} guestId @param {number} [iatSec] issue time (seconds)
 * @returns {string} `g.<guestId>.<iatSec>.<sig>`
 */
export function signGuest(secret, guestId, iatSec = Math.floor(Date.now() / 1000)) {
  return `g.${guestId}.${iatSec}.${mac(secret, `g.${guestId}.${iatSec}`)}`;
}

/**
 * @param {Buffer} secret @param {string} token @param {number} [nowSec]
 * @returns {string|null} the guest id of a genuine token. Legacy tokens (`g.<id>.<sig>`, minted
 * before guest tokens carried an issue time) verify without expiry; bindHello rotates them.
 */
export function verifyGuest(secret, token, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || token.length > TOKEN_MAX) return null;
  const m = GUEST_RE.exec(token);
  if (!m) return null;
  if (m[2] !== undefined) {
    if (!sameMac(secret, `g.${m[1]}.${m[2]}`, m[3])) return null;
    const iat = Number(m[2]);
    if (nowSec - iat > GUEST_MAX_AGE_S || iat > nowSec + FUTURE_SKEW_S) return null;
    return m[1];
  }
  return sameMac(secret, `g.${m[1]}`, m[3]) ? m[1] : null;
}

/** @returns {string} `s.<profileId>.<epoch>.<iatSec>.<sig>` */
export function signSession(secret, profileId, epoch, iatSec) {
  const body = `s.${profileId}.${epoch}.${iatSec}`;
  return `${body}.${mac(secret, body)}`;
}

/**
 * @param {Buffer} secret @param {any} token @param {number} nowSec
 * @returns {{profileId: number, epoch: number}|null} null when forged, expired or dated too far ahead
 */
export function verifySession(secret, token, nowSec) {
  if (typeof token !== 'string' || token.length > TOKEN_MAX) return null;
  const m = SESSION_RE.exec(token);
  if (!m) return null;
  if (!sameMac(secret, `s.${m[1]}.${m[2]}.${m[3]}`, m[4])) return null;
  const iat = Number(m[3]);
  if (nowSec - iat > SESSION_MAX_AGE_S || iat > nowSec + FUTURE_SKEW_S) return null;
  return { profileId: Number(m[1]), epoch: Number(m[2]) };
}

/**
 * A Cookie header as name -> value. Never throws; the first value of a name wins.
 * @param {string|undefined} header @returns {Record<string, string>}
 */
export function parseCookies(header) {
  const out = Object.create(null);
  if (typeof header !== 'string' || header.length === 0) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name || name in out) continue;
    let value = part.slice(eq + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      // kept as sent
    }
    out[name] = value;
  }
  return out;
}

// No __Host- prefix: the game is reached as localhost, a LAN address and through tunnels on
// several hostnames, and __Host- would also demand Secure unconditionally (unusable on the
// plain-http LAN address). The caller passes `secure` = production OR an https request
// (accounts/http.js); HttpOnly + SameSite=Lax hold either way.
const BASE = 'HttpOnly; SameSite=Lax; Path=/';

/** @param {string} token @param {boolean} secure */
export function sessionCookie(token, secure) {
  return `${SESSION_COOKIE}=${token}; ${BASE}; Max-Age=${SESSION_MAX_AGE_S}${secure ? '; Secure' : ''}`;
}

/** @param {boolean} secure */
export function clearSessionCookie(secure) {
  return `${SESSION_COOKIE}=; ${BASE}; Max-Age=0${secure ? '; Secure' : ''}`;
}

/** @param {string} code a referral code @param {boolean} [secure] */
export function refCookie(code, secure = false) {
  return `${REF_COOKIE}=${code}; ${BASE}; Max-Age=${REF_MAX_AGE_S}${secure ? '; Secure' : ''}`;
}
