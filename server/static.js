// Static hosting of the built client (dist/): safe path resolution, MIME
// types, cache policy (hashed assets immutable, index.html revalidated),
// conditional requests, cached gzip / brotli for text responses (a build-time
// .br / .gz sibling when it is not older than the file, otherwise on the fly),
// and single byte ranges for everything else (music streams through <audio>).
//
// index.html names its own origin (canonical address, link previews), and the
// game has no fixed address: the page is filled in per request with the origin
// the browser used (requestOrigin), and robots.txt / sitemap.xml are made the
// same way unless dist/ carries its own.

import { createReadStream } from 'node:fs';
import { stat, readFile, realpath } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { brotliCompress, gzip, constants as zlib } from 'node:zlib';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { parseProxyTrust, requestOrigin, secureRequest, isPublicDnsName } from './address.js';
import { GAME_NAME_PARTS } from '../shared/constants.js';
import { fillTokens, SITE_ORIGIN_TOKEN } from '../shared/siteTokens.js';

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

// The page and manifest tokens live in shared/siteTokens.js (the Vite config fills them too).
export { SITE_ORIGIN_TOKEN, GAME_NAME_TOKEN, GAME_NAME_HEAD_TOKEN, GAME_NAME_TAIL_TOKEN } from '../shared/siteTokens.js';
/** Files filled in per request (origin and name tokens): revalidated, never a byte range. */
const RENDERED_FILES = new Set(['/site.webmanifest']);
/** Request headers a per-origin response depends on. */
const VARY_ORIGIN = 'Host, X-Forwarded-Host, X-Forwarded-Proto';
/** Filled-in pages kept with their compressed copies. Host is the client's choice: never unbounded. */
const RENDERED_MAX = 8;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.wasm': 'application/wasm',
  // drop-in music (client/public/music)
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  // map flyovers (client/public/art/flyover)
  '.mp4': 'video/mp4',
};
/** The types above, also sent by the public link's edge for the files it serves (tools/public-link.mjs). */
export const MIME_TYPES = Object.freeze({ ...MIME });

/**
 * One byte range of a `Range: bytes=...` header, clamped to the file, or
 * null when the header asks for something this server does not serve (several
 * ranges, another unit) and the whole file should go out instead; 'bad' when
 * the range lies outside the file.
 * @param {string|undefined} header @param {number} size
 * @returns {{start: number, end: number}|null|'bad'}
 */
export function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start;
  let end;
  if (m[1] === '') {
    // suffix: the last N bytes
    const n = Number(m[2]);
    if (n === 0) return 'bad';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return 'bad';
  return { start, end };
}
/** Types worth compressing; fonts and images already are. `.bin` is soldier.bin. */
export const COMPRESSIBLE_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.webmanifest', '.svg', '.txt', '.xml', '.wasm', '.bin']);
const COMPRESSIBLE = COMPRESSIBLE_EXTENSIONS;
const COMPRESS_MIN_BYTES = 1024;
export const COMPRESS_MAX_BYTES = 16 * 1024 * 1024;
/** Upper bound for compressed copies kept in memory. */
const CACHE_MAX_BYTES = 64 * 1024 * 1024;

const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';
const SHORT = 'public, max-age=3600';
/** Sent on every static response: no referrer leaks off-origin, and the hardware the game never
 *  touches (camera, geolocation) stays off. The microphone is `microphone=(self)` for team
 *  voice chat (PROTOCOL 38): same-origin only, and the client opens it solely on the player's
 *  own Team voice setting — the policy permits, it never asks. */
const REFERRER_POLICY = 'same-origin';
const PERMISSIONS_POLICY = 'camera=(), microphone=(self), geolocation=()';
/** The full CSP the page is served under (inventoried against the client, 2026-12-10). `script-src`
 *  pins the executable inline scripts by their sha256 (tests/server-static.test.js recomputes every
 *  inline block's hash from client/index.html - and dist/index.html when built - so an edit to a boot
 *  block that forgets this list fails the test instead of silently breaking the boot): the soldier
 *  preload and the splash controller in index.html, plus Vite's injected modulepreload polyfill,
 *  which only exists in the build. `style-src` keeps 'unsafe-inline' deliberately: the boot splash's
 *  own <style> rides it, and inline style attributes/properties are written all over the canvas and
 *  DOM code (hud/util.js styleCell et al.) - dropping it would need a hash per element. External
 *  scripts are exactly the ones the client loads itself: Google Identity Services
 *  (ui/shell/googleButton.js, accounts.google.com; its button iframe rides frame-src) and the portal
 *  SDKs platform/portal.js injects (sdk.crazygames.com, game-cdn.poki.com). `connect-src` covers the
 *  game socket (same-origin /ws, or a portal-named server meta - endpoint.js: such a host must be a
 *  *.workers.dev / *.trycloudflare.com socket or it is blocked here) and the GSI/SDK calls.
 *  `frame-ancestors *` stays: portals embed the game in an iframe by design (CONTRACT 9.14), so
 *  clickjacking protection is the portals' frame, not ours. */
//  The analytics origins are allowed for the owner's optional GA4 and Clarity (app.js, 6.7), as
//  Microsoft's and Google's own guidance lists them: GA4 loads and sends from *.googletagmanager.com
//  and *.google-analytics.com; Clarity loads from *.clarity.ms and sends to it and c.bing.com. The
//  page loads none of them unless GA_ID / CLARITY_ID are set: a permission, not a request.
const PAGE_CSP = "default-src 'none'; "
  + "script-src 'self' 'sha256-fP8kXXY2+eM+Dbosp0iHESUI1xjfIvW4G502siZ2zW8=' 'sha256-WD4zQU0h5vwbT5L98MlKJ5x13jJEiwynckhil/+AsM4=' 'sha256-rkaPBzCU7oztJ3ZAhoANVWJS1F5Pe35dqtiXQc+WmhM=' https://accounts.google.com https://sdk.crazygames.com https://game-cdn.poki.com https://*.googletagmanager.com https://*.clarity.ms; "
  + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.google-analytics.com https://*.clarity.ms https://c.bing.com; font-src 'self' data:; media-src 'self' blob: data:; "
  + "connect-src 'self' wss://*.workers.dev wss://*.trycloudflare.com https://www.googleapis.com https://accounts.google.com https://sdk.crazygames.com https://game-cdn.poki.com https://*.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://*.clarity.ms https://c.bing.com; "
  + "worker-src 'self' blob:; frame-src 'self' https://accounts.google.com https://sdk.crazygames.com https://game-cdn.poki.com; "
  + "manifest-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'; frame-ancestors *";
const HSTS = 'max-age=31536000; includeSubDomains';

const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * A browser on this machine that opened the game by a loopback address, not through a proxy or
 * tunnel (those connect from loopback too, but name the public host and add X-Forwarded-For).
 * @param {import('node:http').IncomingMessage} req
 */
function fromThisMachine(req) {
  if (!LOOPBACK_PEERS.has(req.socket?.remoteAddress || '')) return false;
  if (req.headers['x-forwarded-for'] || req.headers.forwarded) return false;
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  return LOOPBACK_HOSTS.has(host);
}

function plain(res, status, text, extra) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  res.end(res.req.method === 'HEAD' ? undefined : body);
}

/** @param {string|undefined} header Accept-Encoding @param {string} name @returns {boolean} */
function accepts(header, name) {
  if (!header) return false;
  for (const part of header.split(',')) {
    const [token, ...params] = part.trim().toLowerCase().split(';');
    if (token.trim() !== name) continue;
    for (const p of params) {
      const m = /^\s*q\s*=\s*([0-9.]+)\s*$/.exec(p);
      if (m && Number(m[1]) === 0) return false;
    }
    return true;
  }
  return false;
}

/** @param {string|string[]|undefined} header Accept-Encoding @returns {'br'|'gzip'|''} */
function pickEncoding(header) {
  const accept = Array.isArray(header) ? header.join(',') : header;
  return accepts(accept, 'br') ? 'br' : accepts(accept, 'gzip') ? 'gzip' : '';
}

/** @param {Buffer} raw @param {'br'|'gzip'} encoding @returns {Promise<Buffer>} */
function compress(raw, encoding) {
  return encoding === 'br'
    ? brotliAsync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: 5, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } })
    : gzipAsync(raw, { level: 6 });
}

/** Version of a file on disk, for its ETag. */
function versionOf(info) {
  return `${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}`;
}

/** The generated robots.txt: everything but the endpoints that are not pages, and where the sitemap is. */
export function robotsTxt(origin) {
  const lines = ['User-agent: *', 'Disallow: /ws', 'Disallow: /lan.json', 'Disallow: /healthz', 'Disallow: /api/', 'Disallow: /r/'];
  if (origin) lines.push('', `Sitemap: ${origin}/sitemap.xml`);
  return `${lines.join('\n')}\n`;
}

/** The generated sitemap.xml: the game is one page. @param {string} origin @param {number} [modifiedMs] */
export function sitemapXml(origin, modifiedMs) {
  const lastmod = Number.isFinite(modifiedMs) ? `\n    <lastmod>${new Date(/** @type {number} */ (modifiedMs)).toISOString().slice(0, 10)}</lastmod>` : '';
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + `  <url>\n    <loc>${origin}/</loc>${lastmod}\n  </url>\n`
    + '</urlset>\n';
}

/**
 * The decoded path of a request target, or null when it is malformed. Parsed
 * by hand: a target such as `//host/x` is a path here, not an authority.
 * @param {string|undefined} target req.url
 */
function requestPath(target) {
  let raw = target || '/';
  if (/^https?:\/\//i.test(raw)) {
    // absolute-form (a forward proxy): keep only the path
    const slash = raw.indexOf('/', raw.indexOf('//') + 2);
    raw = slash === -1 ? '/' : raw.slice(slash);
  }
  if (raw[0] !== '/') return null;
  const end = raw.search(/[?#]/);
  try {
    return decodeURIComponent(end === -1 ? raw : raw.slice(0, end));
  } catch {
    return null;
  }
}

async function statFile(file) {
  try {
    const info = await stat(file);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} distDir folder that holds index.html and assets/
 * @param {{lanLinks?: () => string[], proxyTrust?: import('./address.js').ProxyTrust, gameName?: ReadonlyArray<string>, analytics?: {ga?: string, clarity?: string}}} [opts] lanLinks: the
 *   addresses other machines on the network can open the game at (`/lan.json`, answered only to a
 *   browser on this machine); proxyTrust: whose X-Forwarded-Proto / X-Forwarded-Host name the
 *   page's origin (address.js; default: nobody's); gameName: the name's two halves (tests only;
 *   default GAME_NAME_PARTS); analytics: the owner's GA4 and Clarity ids, from GA_ID and
 *   CLARITY_ID (none by default: the page loads no third-party script)
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function createStaticHandler(distDir, {
  lanLinks,
  accountsDegraded = null,
  proxyTrust = parseProxyTrust(undefined),
  gameName = GAME_NAME_PARTS,
  analytics = { ga: process.env.GA_ID || '', clarity: process.env.CLARITY_ID || '' },
} = {}) {
  const root = resolve(distDir);
  let realRoot = '';
  /** Real path of root/index.html once it exists. @type {string|null} */
  let realIndexPath = null;
  /** @type {Map<string, {tag: string, br: Promise<Buffer>|null, gz: Promise<Buffer>|null, bytes: number}>} */
  const compressed = new Map();
  let cachedBytes = 0;
  /** index.html / site.webmanifest as read from disk, once per version. @type {Map<string, {version: string, text: Promise<string>}>} */
  const sources = new Map();
  /** Filled-in pages by file, version and origin, least recently used first. Kept apart from `compressed`. */
  /** @type {Map<string, {body: Buffer, br: Promise<Buffer>|null, gzip: Promise<Buffer>|null}>} */
  const rendered = new Map();

  /** index.html (or the manifest) with the origin and the name filled in. */
  async function renderPage(file, version, origin) {
    const key = `${file} ${version} ${origin}`;
    let page = rendered.get(key);
    if (page) {
      rendered.delete(key);
    } else {
      let source = sources.get(file);
      if (!source || source.version !== version) {
        const text = readFile(file, 'utf8');
        source = { version, text };
        sources.set(file, source);
        text.catch(() => {
          if (sources.get(file)?.text === text) sources.delete(file);
        });
      }
      page = { body: Buffer.from(fillTokens(await source.text, origin, gameName, analytics), 'utf8'), br: null, gzip: null };
    }
    rendered.set(key, page);
    while (rendered.size > RENDERED_MAX) rendered.delete(rendered.keys().next().value);
    return page;
  }

  /** The page itself (or the manifest): per origin, revalidated, compressed on request. Never a byte range. */
  async function sendIndex(req, res, file, info, type = MIME['.html']) {
    const origin = requestOrigin(req, proxyTrust);
    const version = versionOf(info);
    const tag = `"${version}-${createHash('sha1').update(origin).digest('base64url').slice(0, 10)}"`;
    const headers = {
      'Content-Type': type,
      'Cache-Control': REVALIDATE,
      ETag: tag,
      Vary: `Accept-Encoding, ${VARY_ORIGIN}`,
      'X-Content-Type-Options': 'nosniff',
    };
    if (req.headers['if-none-match'] === tag) {
      res.writeHead(304, headers);
      res.end();
      return undefined;
    }
    const page = await renderPage(file, version, origin);
    let body = page.body;
    const encoding = body.length >= COMPRESS_MIN_BYTES ? pickEncoding(req.headers['accept-encoding']) : '';
    if (encoding) {
      if (!page[encoding]) {
        const pending = compress(page.body, encoding);
        page[encoding] = pending;
        pending.catch(() => {
          if (page[encoding] === pending) page[encoding] = null;
        });
      }
      try {
        body = await page[encoding];
        headers['Content-Encoding'] = encoding;
      } catch {
        body = page.body; // fall back to the uncompressed page
      }
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
    return undefined;
  }

  /** True when `file` really lives under dist (a symlink must not lead out of it). */
  /** The real path of `file` when it lies inside the root (symlinks followed), else null. */
  async function realInside(file) {
    try {
      if (!realRoot) realRoot = await realpath(root);
      const real = await realpath(file);
      return real === realRoot || real.startsWith(realRoot + sep) ? real : null;
    } catch {
      return null;
    }
  }
  /** The real path of the page (null while it has not been built). */
  async function realIndex() {
    if (!realIndexPath) realIndexPath = await realInside(join(root, 'index.html'));
    return realIndexPath;
  }

  /**
   * Encoded bytes of a file: the build-time sibling when it is not older than
   * the file, otherwise a fresh compress. One copy per version, kept in memory.
   */
  function getCompressed(file, tag, encoding, info) {
    let entry = compressed.get(file);
    if (!entry || entry.tag !== tag) {
      if (entry) cachedBytes -= entry.bytes;
      entry = { tag, br: null, gz: null, bytes: 0 };
      compressed.set(file, entry);
    }
    const key = encoding === 'br' ? 'br' : 'gz';
    if (!entry[key]) {
      const slot = entry;
      entry[key] = readEncoded(file, info, encoding).then((buf) => {
        slot.bytes += buf.length;
        cachedBytes += buf.length;
        return buf;
      });
      entry[key].catch(() => {
        slot[key] = null;
      });
    }
    return entry[key];
  }

  /** @param {string} file @param {import('node:fs').Stats} info @param {'br'|'gzip'} encoding */
  async function readEncoded(file, info, encoding) {
    const sibling = `${file}.${encoding === 'br' ? 'br' : 'gz'}`;
    const sib = await statFile(sibling);
    if (sib && sib.mtimeMs >= info.mtimeMs) return readFile(sibling);
    return compress(await readFile(file), encoding);
  }

  return async function handle(req, res) {
    // Security headers on every answer (setHeader merges under each writeHead below, 304s included).
    // HSTS when the browser used https (secureRequest, the cookie rule's twin) OR the Host is a
    // public DNS name (CRITIQUE 15.5): on the public host the pin rides even if the proxy trust is
    // misconfigured and no https signal survives, while loopback/LAN addresses are never pinned
    // to a scheme this plain-http server does not speak.
    res.setHeader('Referrer-Policy', REFERRER_POLICY);
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    res.setHeader('Content-Security-Policy', PAGE_CSP);
    if (secureRequest(req, proxyTrust) || isPublicDnsName(req.headers.host)) res.setHeader('Strict-Transport-Security', HSTS);
    const pathname = requestPath(req.url);
    if (pathname === null) return plain(res, 400, 'Bad request');
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') return plain(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    // A failing account store answers 503: a green check on a dead disk hides lost progress (7.3).
    if (pathname === '/healthz') return accountsDegraded?.() ? plain(res, 503, 'degraded') : plain(res, 200, 'ok');
    // The host's invite link: a page opened at localhost would otherwise hand out a localhost link.
    if (pathname === '/lan.json') {
      if (!lanLinks || !fromThisMachine(req)) return plain(res, 404, 'Not found');
      return plain(res, 200, JSON.stringify({ lan: lanLinks() }), { 'Content-Type': 'application/json; charset=utf-8' });
    }
    // The game socket lives here; a plain request for it is a client that did not upgrade.
    if (pathname === '/ws') return plain(res, 426, 'This endpoint speaks WebSocket only', { Upgrade: 'websocket', Connection: 'Upgrade' });
    // No NUL bytes, no backslashes, no dot-segments or dotfiles: nothing in dist/ needs them.
    if (pathname.includes('\0') || pathname.includes('\\')) return plain(res, 400, 'Bad request');
    const segments = pathname.split('/');
    // Hidden files, and names Windows would read as another file: an alternate data stream
    // ("index.html::$DATA") or a trailing dot or space ("index.html.").
    for (let i = 0; i < segments.length; i++) if (/^\.|:|[. ]$/.test(segments[i])) return plain(res, 404, 'Not found');
    // name.js.br / name.js.gz are build artifacts, not URLs, while the plain file exists.
    if (pathname.endsWith('.br') || pathname.endsWith('.gz')) {
      const plainName = pathname.slice(0, pathname.lastIndexOf('.'));
      const plainFile = join(root, plainName);
      if (plainFile !== root && plainFile.startsWith(root + sep) && await statFile(plainFile)) return plain(res, 404, 'Not found');
    }

    let file = join(root, pathname);
    if (file !== root && !file.startsWith(root + sep)) return plain(res, 403, 'Forbidden');
    let info = file === root ? null : await statFile(file);
    let isIndex = false;
    if (!info) {
      // For crawlers, made per origin (a sitemap must hold absolute addresses); a file in dist/ wins.
      if (pathname === '/robots.txt') {
        return plain(res, 200, robotsTxt(requestOrigin(req, proxyTrust)), { 'Cache-Control': SHORT, Vary: VARY_ORIGIN });
      }
      if (pathname === '/sitemap.xml') {
        const origin = requestOrigin(req, proxyTrust);
        if (!origin) return plain(res, 404, 'Not found');
        const page = await statFile(join(root, 'index.html'));
        return plain(res, 200, sitemapXml(origin, page ? page.mtimeMs : undefined), {
          'Content-Type': MIME['.xml'], 'Cache-Control': SHORT, Vary: VARY_ORIGIN,
        });
      }
      // Asset-looking paths that do not exist are real 404s; everything else is the app.
      if (extname(pathname) && pathname !== '/index.html') return plain(res, 404, 'Not found');
      file = join(root, 'index.html');
      info = await statFile(file);
      isIndex = true;
      if (!info) return plain(res, 503, 'The client has not been built yet. Run "npm run build" and reload.');
    }
    const real = await realInside(file);
    if (!real) return plain(res, 403, 'Forbidden');
    // Any other name the disk resolves to the page ("/INDEX.HTML" on a case-insensitive disk,
    // "/INDEX~1.HTM" as a Windows short name) gets the filled-in page too, never the raw template.
    if (!isIndex && real === (await realIndex())) isIndex = true;
    // (Linux on a case-insensitive disk keeps the requested case in realpath: compare spellings too.)
    if (!isIndex && file.toLowerCase() === join(root, 'index.html').toLowerCase()) isIndex = true;
    if (isIndex) return sendIndex(req, res, file, info);
    if (RENDERED_FILES.has(pathname)) return sendIndex(req, res, file, info, MIME[extname(file).toLowerCase()]);

    const ext = extname(file).toLowerCase();
    const tag = `"${versionOf(info)}"`;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': pathname.startsWith('/assets/') ? IMMUTABLE : SHORT,
      ETag: tag,
      'X-Content-Type-Options': 'nosniff',
    };
    const canCompress = COMPRESSIBLE.has(ext) && info.size >= COMPRESS_MIN_BYTES && info.size <= COMPRESS_MAX_BYTES;
    if (canCompress) headers.Vary = 'Accept-Encoding';
    if (req.headers['if-none-match'] === tag) {
      res.writeHead(304, headers);
      res.end();
      return undefined;
    }

    if (canCompress && cachedBytes < CACHE_MAX_BYTES) {
      const encoding = pickEncoding(req.headers['accept-encoding']);
      if (encoding) {
        let body = null;
        try {
          body = await getCompressed(file, tag, encoding, info);
        } catch {
          body = null; // fall through to the uncompressed file
        }
        if (body) {
          headers['Content-Encoding'] = encoding;
          headers['Content-Length'] = body.length;
          res.writeHead(200, headers);
          res.end(method === 'HEAD' ? undefined : body);
          return undefined;
        }
      }
    }

    // Byte ranges for uncompressed files: an <audio> element streams and loops music with them.
    headers['Accept-Ranges'] = 'bytes';
    const range = canCompress ? null : parseRange(/** @type {string|undefined} */ (req.headers.range), info.size);
    if (range === 'bad') return plain(res, 416, 'Range not satisfiable', { 'Content-Range': `bytes */${info.size}` });
    if (range) {
      headers['Content-Range'] = `bytes ${range.start}-${range.end}/${info.size}`;
      headers['Content-Length'] = range.end - range.start + 1;
      res.writeHead(206, headers);
      if (method === 'HEAD') {
        res.end();
        return undefined;
      }
      const part = createReadStream(file, { start: range.start, end: range.end });
      part.on('error', () => res.destroy());
      part.pipe(res);
      return undefined;
    }
    headers['Content-Length'] = info.size;
    res.writeHead(200, headers);
    if (method === 'HEAD') {
      res.end();
      return undefined;
    }
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
    return undefined;
  };
}
