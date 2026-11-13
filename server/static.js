// Static hosting of the built client (dist/): safe path resolution, MIME
// types, cache policy (hashed assets immutable, index.html revalidated),
// conditional requests, cached gzip / brotli for text responses, and single
// byte ranges for everything else (music streams through <audio>).

import { createReadStream } from 'node:fs';
import { stat, readFile, realpath } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { brotliCompress, gzip, constants as zlib } from 'node:zlib';
import { promisify } from 'node:util';

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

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
  '.wasm': 'application/wasm',
  // drop-in music (client/public/music)
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
};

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
/** Types worth compressing; fonts and images already are. */
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.webmanifest', '.svg', '.txt', '.wasm']);
const COMPRESS_MIN_BYTES = 1024;
const COMPRESS_MAX_BYTES = 16 * 1024 * 1024;
/** Upper bound for compressed copies kept in memory. */
const CACHE_MAX_BYTES = 64 * 1024 * 1024;

const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';
const SHORT = 'public, max-age=3600';

const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * A browser on this machine that opened the game by a loopback address, not through a proxy or
 * tunnel (those connect from loopback too, but name the public host and add X-Forwarded-For).
 * @param {import('node:http').IncomingMessage} req
 */
export function fromThisMachine(req) {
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
 * @param {{lanLinks?: () => string[]}} [opts] lanLinks: the addresses other machines on the
 *   network can open the game at (`/lan.json`, answered only to a browser on this machine)
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function createStaticHandler(distDir, { lanLinks } = {}) {
  const root = resolve(distDir);
  let realRoot = '';
  /** @type {Map<string, {tag: string, br: Promise<Buffer>|null, gz: Promise<Buffer>|null, bytes: number}>} */
  const compressed = new Map();
  let cachedBytes = 0;

  /** True when `file` really lives under dist (a symlink must not lead out of it). */
  async function contained(file) {
    try {
      if (!realRoot) realRoot = await realpath(root);
      const real = await realpath(file);
      return real === realRoot || real.startsWith(realRoot + sep);
    } catch {
      return false;
    }
  }

  /** Compressed copy of a file, made once per version and kept in memory. */
  function getCompressed(file, tag, encoding) {
    let entry = compressed.get(file);
    if (!entry || entry.tag !== tag) {
      if (entry) cachedBytes -= entry.bytes;
      entry = { tag, br: null, gz: null, bytes: 0 };
      compressed.set(file, entry);
    }
    const key = encoding === 'br' ? 'br' : 'gz';
    if (!entry[key]) {
      const slot = entry;
      entry[key] = readFile(file).then((raw) => (
        key === 'br'
          ? brotliAsync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: 5, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } })
          : gzipAsync(raw, { level: 6 })
      )).then((buf) => {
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

  return async function handle(req, res) {
    const pathname = requestPath(req.url);
    if (pathname === null) return plain(res, 400, 'Bad request');
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') return plain(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    if (pathname === '/healthz') return plain(res, 200, 'ok');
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
    for (let i = 0; i < segments.length; i++) if (segments[i].startsWith('.')) return plain(res, 404, 'Not found');

    let file = join(root, pathname);
    if (file !== root && !file.startsWith(root + sep)) return plain(res, 403, 'Forbidden');
    let info = file === root ? null : await statFile(file);
    let isIndex = false;
    if (!info) {
      // Asset-looking paths that do not exist are real 404s; everything else is the app.
      if (extname(pathname) && pathname !== '/index.html') return plain(res, 404, 'Not found');
      file = join(root, 'index.html');
      info = await statFile(file);
      isIndex = true;
      if (!info) return plain(res, 503, 'The client has not been built yet. Run "npm run build" and reload.');
    } else if (file === join(root, 'index.html')) {
      isIndex = true;
    }
    if (!(await contained(file))) return plain(res, 403, 'Forbidden');

    const ext = extname(file).toLowerCase();
    const tag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': isIndex ? REVALIDATE : pathname.startsWith('/assets/') ? IMMUTABLE : SHORT,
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
      const accept = /** @type {string|undefined} */ (req.headers['accept-encoding']);
      const encoding = accepts(accept, 'br') ? 'br' : accepts(accept, 'gzip') ? 'gzip' : '';
      if (encoding) {
        let body = null;
        try {
          body = await getCompressed(file, tag, encoding);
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
