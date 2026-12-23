// Which remote address a socket is counted under for the per-address limits,
// with and without a reverse proxy in front (TRUST_PROXY / PROXY_HOPS), and
// which origin a page names as its own (requestOrigin) under the same trust.
//
// X-Forwarded-For is only as honest as whoever wrote it. Each proxy appends
// the address it saw, so the entries a client can make up are on the left and
// the ones our own proxies wrote are on the right. The header is therefore
// read from the right, and only when the socket itself comes from a proxy we
// were told to trust: a client that reaches the port directly cannot choose
// its own address.
//
// The public link is a single path (CONTRACT 4, tools/public-link.mjs): browser ->
// Cloudflare edge (the Worker/Pages function sees CF-Connecting-IP, set by the edge)
// -> the Worker overwrites X-Forwarded-For with that client IP (a spoofed value is
// discarded) -> the tunnel edge appends the Cloudflare edge IP it sees -> here, as
// [clientIP, edgeIP]. TRUST_PROXY=1 PROXY_HOPS=2 therefore picks clientIP, and no
// player-controlled entry survives. The page never names the tunnel hostname.

const LOOPBACK = new Set(['127.0.0.1', '::1']);
const ADDRESS_MAX = 64;
const HOPS_MAX = 8;

/** '::ffff:10.0.0.5' and '10.0.0.5' are the same peer. */
function normalizeAddress(address) {
  const a = String(address || '').trim().toLowerCase();
  return a.startsWith('::ffff:') && a.includes('.') ? a.slice(7) : a;
}

/** @param {string} address a normalised address */
function isLoopback(address) {
  return LOOPBACK.has(address);
}

/**
 * @typedef {Object} ProxyTrust
 * @property {boolean} enabled      read X-Forwarded-For at all
 * @property {Set<string>} proxies  peers besides loopback whose header is believed
 * @property {number} hops          proxies between the players and this server (which entry from the right is the player)
 */

/**
 * Read the TRUST_PROXY and PROXY_HOPS settings.
 * - unset, empty, `0`, `off`, `false`: the header is never read;
 * - `1`, `on`, `true`: believed from a proxy or tunnel on this machine (loopback);
 * - a comma-separated list of addresses: believed from loopback and from those proxies.
 * @param {string|undefined} trust @param {string|undefined} [hops]
 * @returns {ProxyTrust}
 */
export function parseProxyTrust(trust, hops) {
  const value = String(trust || '').trim().toLowerCase();
  const n = Number(hops);
  const out = { enabled: false, proxies: new Set(), hops: Number.isInteger(n) && n >= 1 && n <= HOPS_MAX ? n : 1 };
  if (!value || value === '0' || value === 'off' || value === 'false') return out;
  out.enabled = true;
  if (value === '1' || value === 'on' || value === 'true') return out;
  for (const part of value.split(',')) {
    const address = normalizeAddress(part);
    if (address) out.proxies.add(address);
  }
  return out;
}

/**
 * Whether the X-Forwarded-* headers of a connection from `peer` are believed: TRUST_PROXY is on and
 * the peer is this machine or one of the named proxies.
 * @param {string|undefined} peer the socket's remote address @param {ProxyTrust} trust
 */
function trustsPeer(peer, trust) {
  const from = normalizeAddress(peer);
  return trust.enabled && (isLoopback(from) || trust.proxies.has(from));
}

/**
 * The address a connection is counted under.
 * @param {string|undefined} peer the socket's remote address
 * @param {string|string[]|undefined} forwardedFor the X-Forwarded-For header
 * @param {ProxyTrust} trust
 * @returns {{ip: string, ignoredHeader: boolean, localProxy: boolean}} ip '' = not counted (the machine itself);
 *   ignoredHeader = a header was present but not believed (untrusted peer, or a chain shorter than the configured hops);
 *   localProxy = a proxy or tunnel on this machine sent the header while TRUST_PROXY is off
 *   (its players are then all "this machine": the operator is told once how to count them)
 */
export function clientAddress(peer, forwardedFor, trust) {
  const from = normalizeAddress(peer);
  let ip = from;
  let ignoredHeader = false;
  let localProxy = false;
  const header = Array.isArray(forwardedFor) ? forwardedFor.join(',') : String(forwardedFor || '');
  if (header) {
    if (!trust.enabled) {
      localProxy = isLoopback(from);
    } else if (trustsPeer(from, trust)) {
      const list = [];
      for (const part of header.split(',')) {
        const entry = normalizeAddress(part);
        if (entry) list.push(entry);
      }
      // The hops-th entry from the right is the last one a trusted proxy wrote. A chain shorter
      // than hops was not written by every proxy we configured (one was bypassed or never
      // appended), so its entries may be the client's own: refuse it and count the socket peer.
      if (list.length >= trust.hops) ip = list[list.length - trust.hops].slice(0, ADDRESS_MAX);
      else if (list.length > 0) ignoredHeader = true;
    } else {
      ignoredHeader = true;
    }
  }
  // Loopback is this machine: a local proxy without the header, a tunnel, the dev server. Never counted.
  return { ip: isLoopback(ip) ? '' : ip, ignoredHeader, localProxy };
}

// A host name or IPv4 address, or a bracketed IPv6 address, then an optional port: nothing that
// could close an HTML attribute or a JSON string once printed into a page.
const HOST_RE = /^(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*|\[[0-9a-f:.]+\])(?::(\d{1,5}))?$/;
const HOST_MAX = 260;

/**
 * A Host-style value (`name[:port]`), lowercased, or '' when it is anything else.
 * @param {string|string[]|undefined} value
 */
export function cleanHost(value) {
  const host = String(value || '').trim().toLowerCase();
  if (!host || host.length > HOST_MAX) return '';
  const m = HOST_RE.exec(host);
  if (!m) return '';
  if (m[1] !== undefined && (Number(m[1]) < 1 || Number(m[1]) > 65535)) return '';
  return host;
}

/** The entry of an X-Forwarded-* list our own outermost proxy wrote (the same position clientAddress reads). */
function forwardedEntry(header, hops) {
  const list = (Array.isArray(header) ? header.join(',') : String(header || '')).split(',').map((s) => s.trim()).filter(Boolean);
  return list.length > 0 ? list[Math.max(0, list.length - hops)] : '';
}

/**
 * The origin a browser reached this server at (`scheme://host[:port]`), for the absolute links a
 * page carries (canonical address, link previews). `http://` and the Host header; a proxy the
 * server trusts (trustsPeer) may say otherwise with X-Forwarded-Proto (http or https) and
 * X-Forwarded-Host. '' when no plain host name is available: a header is never echoed as it came.
 * @param {import('node:http').IncomingMessage} req @param {ProxyTrust} trust
 */
export function requestOrigin(req, trust) {
  let scheme = 'http';
  let host = cleanHost(req.headers.host);
  const peer = req.socket?.remoteAddress;
  if (trustsPeer(peer, trust)) {
    const proto = forwardedEntry(req.headers['x-forwarded-proto'], trust.hops).toLowerCase();
    if (proto === 'http' || proto === 'https') scheme = proto;
    const forwardedHost = cleanHost(forwardedEntry(req.headers['x-forwarded-host'], trust.hops));
    if (forwardedHost) host = forwardedHost;
  } else if (isLoopback(normalizeAddress(peer))) {
    // Without TRUST_PROXY a proxy on this machine (the usual friends' setup: npm run play plus a
    // cloudflared or ngrok tunnel) still names the scheme players used, so a shared link's preview
    // says https. Only http or https, and never the host: the worst a sender can do is pick one.
    const proto = forwardedEntry(req.headers['x-forwarded-proto'], 1).toLowerCase();
    if (proto === 'https') scheme = proto;
  }
  return host ? `${scheme}://${host}` : '';
}

/** Suffixes that are never a public host: mDNS, router and reserved intranet names. */
const LOCAL_SUFFIXES = ['.local', '.localhost', '.internal', '.lan', '.home'];

/**
 * Is this Host header value a public DNS name (CRITIQUE 15.5)? HSTS rides on one whether or not
 * the proxy trust let an https signal through; loopback, LAN addresses, single-label intranet
 * names and IP literals never get pinned to a scheme this plain-http server does not speak.
 * @param {string|string[]|undefined} value a Host header (name[:port])
 */
export function isPublicDnsName(value) {
  const host = cleanHost(value);
  if (!host || host.startsWith('[')) return false;
  const name = host.split(':')[0];
  if (!name.includes('.')) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return false;
  return !LOCAL_SUFFIXES.some((s) => name.endsWith(s));
}

/** The host[:port] of an origin, lowercased, with a default port dropped; '' when it is not a URL. */
function originHost(origin) {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Does the request come from a page of this site? True without an Origin header (not a browser
 * page: the caller decides what that may do), else when the Origin's host[:port] is the host the
 * request reached (requestOrigin, under the same proxy trust). Hosts only, not schemes: behind a
 * TLS proxy the server does not trust, requestOrigin says http:// while the page says https://,
 * and comparing schemes would refuse every sign-in. A foreign page still differs by host.
 * @param {import('node:http').IncomingMessage} req @param {ProxyTrust} trust
 */
export function sameOrigin(req, trust) {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  const own = requestOrigin(req, trust);
  const host = originHost(String(origin));
  return !!own && !!host && host === originHost(own);
}

/**
 * Did the browser use https? Then cookies get the Secure flag.
 * @param {import('node:http').IncomingMessage} req @param {ProxyTrust} trust
 */
export function secureRequest(req, trust) {
  return String(req.headers.origin || '').toLowerCase().startsWith('https:') || requestOrigin(req, trust).startsWith('https:');
}
