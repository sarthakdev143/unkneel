// The static half of the public link (CONTRACT 4): the files of dist/ that Cloudflare's edge serves
// from the Pages deployment, so a player's first load does not wait on the laptop's Wi-Fi upload.
//
//   edgeRoute(pathname)   which paths the edge may answer, and how long a browser keeps them. The
//                         generated _worker.js carries this very function (its source), and the
//                         upload takes exactly the files it names, so the two cannot disagree.
//   collectAssets(dist)   those files, keyed by content, with the build's version (index.html).
//   uploadAssets(...)     Pages' direct-upload protocol (as wrangler 3.99 does it): an upload token,
//                         check-missing, the missing files in base64 buckets, upsert-hashes. It
//                         returns the manifest ({ "/path": key }) a deployment names its files with.
//
// index.html, the files the server fills in or makes (site.webmanifest, robots.txt, sitemap.xml),
// the build's config (music/manifest.json), the API and the socket always come from the game server.

import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { MIME_TYPES } from '../server/static.js';

const API = 'https://api.cloudflare.com/client/v4';
/** Pages' limits: 25 MiB a file. Buckets stay well under its 40 MiB a request (base64 adds a third). */
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const BUCKET_BYTES = 16 * 1024 * 1024;
const API_TIMEOUT_MS = 60_000;
/** One bucket on a slow uplink: 16 MiB at 1 Mbit/s is about two minutes. */
const UPLOAD_TIMEOUT_MS = 6 * 60_000;
const ATTEMPTS = 3;

/** How long a browser keeps what the edge sent: hashed files for good, the rest for the same hour
 *  the game server allows (server/static.js SHORT), so one URL is as fresh through either door. */
export const EDGE_CACHE = Object.freeze({
  immutable: 'public, max-age=31536000, immutable',
  short: 'public, max-age=3600',
});

/**
 * 'immutable' for a hashed build file (/assets/), 'short' for another static file the edge may
 * serve (the origin's own hour), null for anything the game server must answer. Self-contained: the
 * Worker runs its source.
 * @param {string} pathname a URL's path, as the browser sent it (still percent-encoded)
 * @returns {'immutable'|'short'|null}
 */
export function edgeRoute(pathname) {
  // Plain names only. Dot-segments, dotfiles, encoded bytes, doubled slashes and the like are the
  // server's to answer (it rejects them its own way).
  if (typeof pathname !== 'string' || !/^(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/.test(pathname)) return null;
  const ext = (/\.([a-z0-9]+)$/.exec(pathname) || [])[1];
  if (!ext) return null;
  // Pages, the files the server fills in per request, and the build's precompressed siblings.
  if (ext === 'html' || ext === 'htm' || ext === 'webmanifest' || ext === 'br' || ext === 'gz') return null;
  if (pathname.startsWith('/assets/')) return 'immutable';
  // Config written by the build (music/manifest.json), robots.txt's sitemap: they come with the server.
  if (ext === 'json' || ext === 'xml') return null;
  if (/^\/(models|art|audio|brand|keyart|licenses|music)\//.test(pathname)) return 'short';
  // Icons and pictures at the top (favicon, touch icons, the link-preview picture, keyart.webp).
  if (/^\/[^/]+\.(png|jpe?g|webp|avif|gif|svg|ico)$/.test(pathname)) return 'short';
  return null;
}

/**
 * The key a file is stored under: 32 hex characters from its bytes and its extension (an opaque
 * name to Pages; wrangler uses the same shape with another hash).
 * @param {Buffer} bytes @param {string} ext without the dot
 */
export function assetKey(bytes, ext) {
  return createHash('sha256').update(ext).update('\0').update(bytes).digest('hex').slice(0, 32);
}

/**
 * The build's version: index.html's size and modification time (every build writes it), or null
 * when there is no build (or it is being written).
 * @param {string} distDir
 */
export async function distVersion(distDir) {
  try {
    const info = await stat(join(distDir, 'index.html'));
    return info.isFile() ? `${info.size}-${Math.round(info.mtimeMs)}` : null;
  } catch {
    return null;
  }
}

/** Every file under `dir` (forward-slash paths from the root, with a leading slash). */
async function walk(root, dir = root, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) await walk(root, file, out);
    else if (entry.isFile()) out.push({ file, path: `/${relative(root, file).split(sep).join('/')}` });
  }
  return out;
}

/**
 * The files of a build the edge serves, read and keyed, or null when there is no build. Throws when
 * the build changes while it is read (a ship in progress), or a file is too big for Pages.
 * @param {string} distDir
 * @param {{onRead?: () => void}} [opts] onRead: called once the files are read (tests change the build there)
 * @returns {Promise<{version: string, files: Array<{path: string, file: string, size: number, hash: string, contentType: string}>}|null>}
 */
export async function collectAssets(distDir, { onRead } = {}) {
  const version = await distVersion(distDir);
  if (!version) return null;
  const files = [];
  for (const { file, path } of await walk(distDir)) {
    if (!edgeRoute(path)) continue;
    const bytes = await readFile(file);
    if (bytes.length > MAX_FILE_BYTES) throw new Error(`${path} is over Pages' 25 MiB a file`);
    const ext = extname(path).slice(1);
    files.push({ path, file, size: bytes.length, hash: assetKey(bytes, ext), contentType: MIME_TYPES[`.${ext}`] || 'application/octet-stream' });
  }
  onRead?.();
  if ((await distVersion(distDir)) !== version) throw new Error('the build changed while it was read');
  return { version, files };
}

/**
 * Files grouped into upload requests of at most `maxBytes` each; a bigger file goes alone.
 * @template {{size: number}} F @param {F[]} files @param {number} [maxBytes] @returns {F[][]}
 */
export function planBuckets(files, maxBytes = BUCKET_BYTES) {
  const buckets = [];
  let current = [];
  let bytes = 0;
  for (const f of [...files].sort((a, b) => b.size - a.size)) {
    if (current.length && bytes + f.size > maxBytes) {
      buckets.push(current);
      current = [];
      bytes = 0;
    }
    current.push(f);
    bytes += f.size;
  }
  if (current.length) buckets.push(current);
  return buckets;
}

/** An API path fit for a log line: no query, and the account (a credential) left out. @param {string} path */
export function apiPathForLog(path) {
  return path.split('?')[0].replace(/^\/accounts\/[^/]+/, '/accounts/…');
}

/**
 * One call to the Cloudflare API with a bearer token; the result, or an error naming the endpoint
 * and Cloudflare's codes (never the token or the account).
 */
async function call(fetchImpl, bearer, path, { method = 'GET', json, timeoutMs = API_TIMEOUT_MS } = {}) {
  const res = await fetchImpl(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${bearer}`, ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: json === undefined ? undefined : JSON.stringify(json),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    const why = (body.errors || []).map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
    throw new Error(`Cloudflare API ${apiPathForLog(path)}: ${why}`);
  }
  return body.result;
}

/** `fn`, tried up to ATTEMPTS times with a doubling pause between tries. */
async function retry(fn, backoffMs) {
  let last;
  for (let i = 0; i < ATTEMPTS; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (i < ATTEMPTS - 1) await new Promise((r) => setTimeout(r, backoffMs * 2 ** i));
    }
  }
  throw last;
}

/**
 * Uploads the files the Pages project does not hold yet (unchanged files are never sent again) and
 * returns the deployment's manifest. Buckets go one at a time: the uplink is the players' too.
 * @param {{token: string, account: string}} creds
 * @param {string} project
 * @param {Array<{path: string, file: string, size: number, hash: string, contentType: string}>} files
 * @param {{fetchImpl?: typeof fetch, log?: {log: (m: string) => void}, backoffMs?: number}} [opts]
 * @returns {Promise<{manifest: Record<string, string>, uploaded: number, uploadedBytes: number}>}
 */
export async function uploadAssets(creds, project, files, { fetchImpl = fetch, log = { log() {} }, backoffMs = 1000 } = {}) {
  // A fresh upload token before each step: a slow uplink can outlast one.
  const token = () => retry(async () => (await call(fetchImpl, creds.token, `/accounts/${creds.account}/pages/projects/${project}/upload-token`)).jwt, backoffMs);
  const unique = [...new Map(files.map((f) => [f.hash, f])).values()];
  const hashes = unique.map((f) => f.hash);
  let jwt = await token();
  const missing = new Set(await retry(() => call(fetchImpl, jwt, '/pages/assets/check-missing', { method: 'POST', json: { hashes } }), backoffMs));
  const todo = unique.filter((f) => missing.has(f.hash));
  let uploadedBytes = 0;
  for (const bucket of planBuckets(todo)) {
    jwt = await token();
    const payload = await Promise.all(bucket.map(async (f) => {
      // Read again now: a file is only sent under its key if it still is the file that was keyed.
      const bytes = await readFile(f.file);
      if (assetKey(bytes, extname(f.path).slice(1)) !== f.hash) throw new Error(`${f.path} changed after it was read: the build changed`);
      return { key: f.hash, value: bytes.toString('base64'), metadata: { contentType: f.contentType }, base64: true };
    }));
    const auth = jwt;
    await retry(() => call(fetchImpl, auth, '/pages/assets/upload', { method: 'POST', json: payload, timeoutMs: UPLOAD_TIMEOUT_MS }), backoffMs);
    uploadedBytes += bucket.reduce((n, f) => n + f.size, 0);
  }
  if (todo.length) log.log(`[public-link] uploaded ${todo.length} static file${todo.length === 1 ? '' : 's'} (${(uploadedBytes / 1048576).toFixed(1)} MB); ${unique.length - todo.length} already there`);
  jwt = await token();
  const auth = jwt;
  await retry(() => call(fetchImpl, auth, '/pages/assets/upsert-hashes', { method: 'POST', json: { hashes } }), backoffMs);
  return { manifest: Object.fromEntries(files.map((f) => [f.path, f.hash])), uploaded: todo.length, uploadedBytes };
}
