// A stable public address for the game on this PC, free, with no domain:
//
//   players -> https://unkneel.pages.dev                 (a Pages project, fixed address: the one to share)
//              https://<worker>.<subdomain>.workers.dev  (the same code as a Worker, for links already out)
//           -> https://<random>.trycloudflare.com          (a Cloudflare quick tunnel, new each start)
//           -> http://localhost:PORT                        (npm run play)
//
// The Worker forwards every request, WebSockets included, and names the address players used
// (X-Forwarded-Host / -Proto / -For), so start the server with TRUST_PROXY=1 PROXY_HOPS=2.
// The tunnel's hostname is never published in a page (no <meta name="unkneel-server">): the
// client connects to its own pages.dev/workers.dev host at /ws and this Worker proxies the
// upgrade, overwriting any spoofed X-Forwarded-For with CF-Connecting-IP (CONTRACT 4).
// Each time the tunnel starts this script re-deploys the Worker with the tunnel's new address,
// and it restarts the tunnel if it ever stops.
//
// The Pages deployment also holds the build's static files (tools/pages-assets.mjs), so they come
// from Cloudflare's edge instead of the laptop's Wi-Fi: hashed build files, models, art, audio,
// fonts, icons. Pages, the API, the socket and anything the server fills in still come through the
// tunnel, and so does any file the edge does not hold (CONTRACT 4). The script watches dist/: when
// a ship rewrites it, the plain forwarder goes out at once (no file of the old build is served next
// to the new server), and once the new build is served and uploaded, a deployment with its files.
// Deployments go through one queue, always to the newest tunnel; uploads never hold them up, so a
// tunnel restart goes out at once. While an upload fails the plain forwarder stays live (everything
// through the tunnel, as before) and the tries back off, then stop (createFrontDoor).
//
//   node tools/public-link.mjs            (PORT, WORKER_NAME, PAGES_PROJECT, PAGES_BRANCH, CLOUDFLARED from the environment;
//                                         PAGES_BRANCH other than main: a preview, to try this whole loop on another tunnel)
//   node tools/public-link.mjs --deploy-pages --branch <name> --origin https://<x>.trycloudflare.com --dist <dir>
//       one deployment of the Pages project and exit: a preview at https://<name>.<project>.pages.dev,
//       or (--branch main, deliberately) production
//
// Needs cloudflared (on PATH, in %USERPROFILE%\cloudflared.exe, or CLOUDFLARED=<path>) and, in
// .env at the repo root, CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (the CLOUDFARE_ spelling
// is accepted too). The token needs Workers Scripts: Edit. Secrets are never printed.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPriority } from '../server/priority.js';
import { MIME_TYPES } from '../server/static.js';
import { EDGE_CACHE, edgeRoute, distVersion, collectAssets, uploadAssets, apiPathForLog } from './pages-assets.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const API = 'https://api.cloudflare.com/client/v4';
const API_TIMEOUT_MS = 60_000;
const RESTART_MS = 5000;
/** Tunnel health checks: how often, how long each may take, how many failures in a row restart it. */
const HEALTH_EVERY_MS = 60_000;
const HEALTH_TIMEOUT_MS = 15_000;
const HEALTH_FAILS = 3;
/** How often dist/ is looked at. */
const DIST_POLL_MS = 5000;
/** After a failed upload or deployment: 1 min, doubling, at most 30 min; one build's upload is given up after 6 tries in a row. */
const RETRY_BASE_MS = 60_000;
const RETRY_CAP_MS = 30 * 60_000;
const UPLOAD_TRIES = 6;

/**
 * A quick tunnel's address: hyphen-joined random words. Never api.trycloudflare.com, which a failed
 * request for a tunnel names in the line cloudflared prints before it exits.
 */
const QUICK_TUNNEL = /^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com$/;

/** The quick tunnel's address in a line of cloudflared's log, or null. @param {string} line */
export function parseTunnelUrl(line) {
  for (const m of String(line || '').matchAll(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi)) {
    const url = m[0].toLowerCase();
    if (QUICK_TUNNEL.test(url)) return url;
  }
  return null;
}

/**
 * The part of the Pages Worker that answers static files from the deployment (env.ASSETS): GET and
 * HEAD of a path edgeRoute names, sent with the game server's content type and the edge's cache
 * policy. Anything else, and any miss, is left to the tunnel (null).
 */
function edgeSource() {
  return `// Static files come from this Pages deployment, on Cloudflare's edge, when it holds them
// (CONTRACT 4). Everything else, and any miss, goes through the tunnel as before.
const MIME = ${JSON.stringify(MIME_TYPES)};
const CACHE = ${JSON.stringify(EDGE_CACHE)};
const edgeRoute = ${edgeRoute.toString()};
async function edgeFile(request, env, url) {
  // An Upgrade (the WebSocket at /ws) returns null here too: edgeFile only answers static
  // GET/HEAD, so an upgrade falls through to the forwarder below, never to ASSETS/static.
  if (!env || !env.ASSETS || (request.method !== 'GET' && request.method !== 'HEAD') || request.headers.has('Upgrade')) return null;
  // ASSETS answers any Range with the whole file: right for "bytes=0-" (how browsers open a video),
  // wrong for any other range (Safari's "bytes=0-1" probe needs a 206). Those go to the server.
  const range = request.headers.get('Range');
  if (range !== null && range.trim() !== 'bytes=0-') return null;
  const route = edgeRoute(url.pathname);
  if (!route) return null;
  let res;
  try {
    res = await env.ASSETS.fetch(request);
  } catch {
    return null;
  }
  // A miss, a redirect, an error or an HTML page (Pages' own answers): the game server's to answer.
  if ((res.status !== 200 && res.status !== 206 && res.status !== 304) || (res.headers.get('Content-Type') || '').includes('text/html')) return null;
  const out = new Response(res.status === 304 ? null : res.body, res);
  out.headers.set('Content-Type', MIME[url.pathname.slice(url.pathname.lastIndexOf('.'))] || 'application/octet-stream');
  out.headers.set('Cache-Control', CACHE[route]);
  out.headers.set('X-Content-Type-Options', 'nosniff');
  out.headers.set('X-Unkneel-Edge', '1');
  // No header the game server does not send for the same file.
  out.headers.delete('Access-Control-Allow-Origin');
  out.headers.delete('Referrer-Policy');
  return out;
}
`;
}

/**
 * The Worker's source: forward everything to `origin`, keeping the method, body and headers
 * (a WebSocket upgrade passes straight through the fetch below), and say which address the
 * player used. With `edge` (the Pages deployment that holds the static files) those come
 * from the edge first (edgeFile returns null for an Upgrade, so /ws always forwards).
 *
 * X-Forwarded-For trust basis (PROXY_HOPS=2, CONTRACT 4): the browser cannot spoof its
 * counted address on this path. CF-Connecting-IP is set by Cloudflare's edge from the real
 * peer; the Worker overwrites X-Forwarded-For with it (deleting it when absent, so a
 * client-supplied value never survives), then the tunnel edge appends the Cloudflare edge
 * IP it sees on the Worker's subrequest. The server receives [clientIP, edgeIP] and
 * PROXY_HOPS=2 picks clientIP. The page never names the tunnel, so its hostname is not
 * published; it is rotated on every tunnel restart (the old hostname dies with the tunnel).
 * @param {string} origin https://<random>.trycloudflare.com
 * @param {{edge?: boolean}} [opts]
 */
export function workerSource(origin, { edge = false } = {}) {
  if (!QUICK_TUNNEL.test(origin)) throw new Error(`not a quick tunnel address: ${origin}`);
  return `// Generated by tools/public-link.mjs: forwards the game to the tunnel on the owner's PC.
const ORIGIN = ${JSON.stringify(origin)};
${edge ? edgeSource() : ''}export default {
  async fetch(request${edge ? ', env' : ''}) {
    const url = new URL(request.url);
    // The tunnel and nothing else. A path is never resolved against ORIGIN: "//host/x" would be a
    // protocol-relative reference to another host (and "/\\host" parses the same). Such paths are
    // refused; any other path and query are set on a copy of ORIGIN, which keeps its host.
    const refuse = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    if (url.pathname.startsWith('//') || url.pathname.includes('\\\\')) return refuse();
${edge ? '    const file = await edgeFile(request, env, url);\n    if (file) return file;\n' : ''}    const target = new URL(ORIGIN);
    target.pathname = url.pathname;
    target.search = url.search;
    if (target.origin !== ORIGIN) return refuse();
    const headers = new Headers(request.headers);
    headers.set('X-Forwarded-Host', url.host);
    headers.set('X-Forwarded-Proto', 'https');
    // Overwrite, never append: a browser-supplied X-Forwarded-For is discarded here. The
    // tunnel edge appends its own entry on the way in, giving [clientIP, edgeIP] (hops=2).
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip) headers.set('X-Forwarded-For', ip); else headers.delete('X-Forwarded-For');
    const down = () => new Response('UNKNEEL is restarting. Try again in a minute.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '30', 'Cache-Control': 'no-store' } });
    try {
      const res = await fetch(target, { method: request.method, headers, body: request.body, redirect: 'manual' });
      // 52x: Cloudflare could not reach the tunnel (the PC or the game server is down).
      if (res.status >= 520 && res.status <= 530) return down();
      if (!(res.headers.get('Content-Type') || '').includes('text/html')) return res;
      // Never name the tunnel in the page: the client falls back to this host's /ws and the
      // upgrade is proxied above, so the tunnel hostname reaches no browser (CONTRACT 4).
      // HTML stays uncached (its origin tokens vary by the host the player reached).
      const page = new Response(res.body, res);
      page.headers.set('Cache-Control', 'no-store');
      page.headers.delete('ETag');
      page.headers.delete('Last-Modified');
      return page;
    } catch {
      return down();
    }
  },
};
`;
}

/** KEY=value lines of a .env file (quotes stripped). @param {string} text */
export function parseEnv(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

export function credentials() {
  const file = process.env.ENV_FILE || join(ROOT, '.env');
  const env = { ...(existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}), ...process.env };
  const token = env.CLOUDFLARE_API_TOKEN || env.CLOUDFARE_API_TOKEN;
  const account = env.CLOUDFLARE_ACCOUNT_ID || env.CLOUDFARE_ACCOUNT_ID;
  if (!token || !account) throw new Error('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set in .env');
  return { token, account };
}

async function api(creds, path, init = {}, fetchImpl = fetch) {
  const res = await fetchImpl(`${API}${path}`, { signal: AbortSignal.timeout(API_TIMEOUT_MS), ...init, headers: { Authorization: `Bearer ${creds.token}`, ...(init.headers || {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    const why = (body.errors || []).map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
    throw new Error(`Cloudflare API ${apiPathForLog(path)}: ${why}`);
  }
  return body.result;
}

/** Uploads the Worker and turns on its workers.dev address; returns that address. */
export async function deployWorker(creds, name, origin) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ main_module: 'worker.js', compatibility_date: '2025-01-01' })], { type: 'application/json' }));
  form.append('worker.js', new Blob([workerSource(origin)], { type: 'application/javascript+module' }), 'worker.js');
  await api(creds, `/accounts/${creds.account}/workers/scripts/${name}`, { method: 'PUT', body: form });
  await api(creds, `/accounts/${creds.account}/workers/scripts/${name}/subdomain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, previews_enabled: false }),
  });
  const sub = await api(creds, `/accounts/${creds.account}/workers/subdomain`);
  return `https://${name}.${sub.subdomain}.workers.dev`;
}

/**
 * A deployment of the Pages project. Without a manifest: no static files, every request goes to
 * `_worker.js`, the same forwarding code as the Worker (the plain forwarder). With one (from
 * uploadAssets): the files it names, and the Worker that serves them from the edge. Branch main is
 * production (<project>.pages.dev); any other is a preview at <branch>.<project>.pages.dev.
 * @param {string} origin
 * @param {{manifest?: Record<string, string>|null, branch?: string}} [opts]
 */
export function pagesDeployForm(origin, { manifest = null, branch = 'main' } = {}) {
  if (!/^[a-z0-9][a-z0-9-]{0,27}$/i.test(branch)) throw new Error(`not a branch name: ${branch}`);
  const source = workerSource(origin, { edge: Boolean(manifest) });
  const form = new FormData();
  form.append('manifest', manifest ? JSON.stringify(manifest) : '{}');
  form.append('branch', branch);
  form.append('_worker.js', new Blob([source], { type: 'application/javascript+module' }), '_worker.js');
  return form;
}

/**
 * Reads a build and uploads the static files the Pages project lacks (slow on a slow uplink: it
 * never holds up a deployment). Returns what a deployment of those files needs, or null when there
 * is no build. Throws when the upload fails or the build changes while it is read or sent.
 * @param {{token: string, account: string}} creds @param {string} project @param {string} distDir
 * @param {{fetchImpl?: typeof fetch, log?: {log: (m: string) => void}, upload?: {backoffMs?: number}}} [opts]
 * @returns {Promise<{version: string, manifest: Record<string, string>, files: number, uploaded: number, uploadedBytes: number}|null>}
 */
export async function prepareAssets(creds, project, distDir, { fetchImpl = fetch, log = console, upload = {} } = {}) {
  const set = await collectAssets(distDir);
  if (!set) return null;
  const up = await uploadAssets(creds, project, set.files, { fetchImpl, log, ...upload });
  return { version: set.version, manifest: up.manifest, files: set.files.length, uploaded: up.uploaded, uploadedBytes: up.uploadedBytes };
}

/**
 * One deployment of the Pages project (created on first use), and nothing else: no reading, no
 * upload. With `manifest` (from prepareAssets) the deployment holds those files and the Worker
 * serves them from the edge; without, it is the plain forwarder. Returns its addresses.
 * @param {{token: string, account: string}} creds @param {string} project @param {string} origin
 * @param {{manifest?: Record<string, string>|null, branch?: string, fetchImpl?: typeof fetch}} [opts]
 */
export async function deployPages(creds, project, origin, { manifest = null, branch = 'main', fetchImpl = fetch } = {}) {
  const base = `/accounts/${creds.account}/pages/projects`;
  let info = await api(creds, `${base}/${project}`, {}, fetchImpl).catch(() => null);
  if (!info) {
    // Created on first use. A lookup lost to a flaky network finds it already there: go on, and
    // let the deployment itself say if the project is really missing.
    info = await api(creds, base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: project, production_branch: 'main' }) }, fetchImpl).catch(() => null);
  }
  const result = await api(creds, `${base}/${project}/deployments`, { method: 'POST', body: pagesDeployForm(origin, { manifest, branch }) }, fetchImpl);
  const host = info?.subdomain || `${project}.pages.dev`;
  // A preview's own address (Pages lower-cases the branch for it); main is production's.
  const url = branch === 'main' ? `https://${host}` : `https://${branch.toLowerCase()}.${host}`;
  return { url, deployment: result?.url || null, aliases: result?.aliases || [], edge: Boolean(manifest), files: manifest ? Object.keys(manifest).length : 0 };
}

/**
 * What the dist/ watcher does at a poll. `state.deployed`: the build version whose files the live
 * deployment holds (null: the plain forwarder); `state.seen`: the version at the previous poll;
 * `state.retryAt`: nothing before then (backing off after a failure); `state.gaveUp`: the build
 * whose upload was given up. The edge copy is withdrawn as soon as dist/ stops matching it
 * ('forwarder'); a build is uploaded once it has held still for a poll and the game server answers
 * ('assets'); otherwise nothing (null).
 * @param {{deployed: string|null, seen: string|null, retryAt: number, gaveUp?: string|null}} state
 * @param {{version: string|null, healthy: boolean, now: number}} observed
 * @returns {'forwarder'|'assets'|null}
 */
export function distAction(state, { version, healthy, now }) {
  if (now < state.retryAt) return null;
  if (state.deployed !== null && version !== state.deployed) return 'forwarder';
  if (version !== null && version === state.seen && version !== state.deployed && version !== state.gaveUp && healthy) return 'assets';
  return null;
}

/** The wait before the next try after `fails` failures in a row: 1 min, doubling, at most 30 min. */
export function retryDelay(fails, baseMs = RETRY_BASE_MS, capMs = RETRY_CAP_MS) {
  return Math.min(capMs, baseMs * 2 ** Math.max(0, fails - 1));
}

/**
 * The two front doors and what they hold, kept by main() while the tunnel runs.
 * - Deployments (quick requests) go through one queue, in order, each naming the newest tunnel; a
 *   deployment identical to the live one (same tunnel, same files) is skipped.
 * - Uploads (slow) run outside that queue, one at a time, so nothing ever waits on one.
 * - `tunnelUp(url)`: a new tunnel. Both doors point at it at once: Pages with the files of an
 *   unchanged build when their manifest is known (the plain forwarder if that deployment fails),
 *   otherwise the plain forwarder, the files following from the polls.
 * - `poll()`: one look at dist/ (distAction). The edge copy is withdrawn as soon as the build
 *   changes; a served build is uploaded, then deployed if the build has not changed meanwhile.
 * - A failure changes nothing that is live (an upload only ever runs while the plain forwarder is
 *   live). The next try waits retryDelay (1 min doubling, at most 30 min); one build's upload is
 *   given up after `uploadTries` failures in a row, in one log line, until the build changes or
 *   public-link restarts.
 * @param {{
 *   prepare: () => Promise<{version: string, manifest: Record<string, string>, files: number, uploaded: number, uploadedBytes: number}|null>,
 *   post: (origin: string, manifest: Record<string, string>|null) => Promise<{url: string, edge: boolean, files: number}>,
 *   deployWorker: (url: string) => Promise<string>,
 *   version: () => Promise<string|null>,
 *   healthy: () => Promise<boolean>,
 *   now?: () => number,
 *   log?: {log: (m: string) => void, error: (m: string) => void},
 *   retryBaseMs?: number, retryCapMs?: number, uploadTries?: number,
 * }} deps
 */
export function createFrontDoor({ prepare, post, deployWorker, version, healthy, now = Date.now, log = console, retryBaseMs = RETRY_BASE_MS, retryCapMs = RETRY_CAP_MS, uploadTries = UPLOAD_TRIES }) {
  const state = {
    /** The newest tunnel: every deployment names it. */
    origin: /** @type {string|null} */ (null),
    /** The tunnel the doors point at once a deployment to it worked (the watchdog checks it). */
    live: /** @type {string|null} */ (null),
    /** The build whose files the live deployment holds (null: the plain forwarder), and their manifest. */
    deployed: /** @type {string|null} */ (null),
    manifest: /** @type {Record<string, string>|null} */ (null),
    /** The live deployment: its tunnel and files (a deployment just like it is skipped). */
    posted: /** @type {string|null} */ (null),
    seen: /** @type {string|null} */ (null),
    /** Backing off: failures in a row for build `failing`, no try before `retryAt`, `gaveUp` on a build's upload. */
    failing: /** @type {string|null|undefined} */ (undefined),
    fails: 0,
    retryAt: 0,
    gaveUp: /** @type {string|null} */ (null),
    uploading: false,
    /** The tunnel each door was last deployed to; a door left behind by a failed deployment is moved by the polls, backing off. */
    pagesAt: /** @type {string|null} */ (null),
    workerAt: /** @type {string|null} */ (null),
    repairFails: 0,
    repairAt: 0,
  };
  let queue = Promise.resolve();
  let queued = 0;
  const serially = (job) => {
    queued++;
    const run = queue.then(job).finally(() => {
      queued--;
    });
    queue = run.catch(() => {});
    return run;
  };
  const filesKey = (manifest) => (manifest ? createHash('sha256').update(JSON.stringify(Object.entries(manifest).sort())).digest('hex') : 'forwarder');
  /** One Pages deployment naming the newest tunnel (inside the queue); skipped when the live one is the same. */
  const deploy = async (manifest, build) => {
    const key = `${state.origin} ${filesKey(manifest)}`;
    const out = key === state.posted ? null : await post(/** @type {string} */ (state.origin), manifest);
    state.posted = key;
    state.pagesAt = state.origin;
    state.deployed = manifest ? build : null;
    state.manifest = manifest;
    return out;
  };
  /** A failure for `build`: wait longer before the next try; give its upload up after too many. */
  const failed = (build, upload, err) => {
    if (state.failing !== build) {
      state.failing = build;
      state.fails = 0;
    }
    state.fails++;
    if (upload && state.fails >= uploadTries) {
      state.gaveUp = build;
      state.retryAt = 0;
      log.error(`[public-link] gave up uploading the build's static files after ${state.fails} tries (${err.message}): everything goes through the tunnel until the next build or a restart of public-link`);
      return;
    }
    const wait = retryDelay(state.fails, retryBaseMs, retryCapMs);
    state.retryAt = now() + wait;
    log.error(`[public-link] ${upload ? 'the static files were not uploaded' : 'could not redeploy the Pages project'} (${err.message}): next try in ${Math.round(wait / 1000)} s`);
  };
  const succeeded = () => {
    state.fails = 0;
    state.retryAt = 0;
  };
  /**
   * A door a tunnel restart could not move (its deployment failed) still names the old, dead
   * tunnel: move it (Pages as the plain forwarder; the files follow from the polls), backing off
   * like any failure. Runs inside the queue at each poll, never behind an upload.
   */
  const repair = async () => {
    const url = state.origin;
    if (!url || (state.pagesAt === url && state.workerAt === url) || now() < state.repairAt) return;
    let failure = null;
    if (state.pagesAt !== url) {
      try {
        const out = await deploy(null, null);
        if (out) log.log(`[public-link] moved ${out.url} to the tunnel ${url} (${describe(out)})`);
      } catch (err) {
        failure = err;
      }
    }
    if (state.workerAt !== url) {
      try {
        log.log(`[public-link] moved ${await deployWorker(url)} to the tunnel ${url}`);
        state.workerAt = url;
      } catch (err) {
        failure = failure || err;
      }
    }
    if (state.pagesAt === url || state.workerAt === url) state.live = url;
    if (!failure) {
      state.repairFails = 0;
      state.repairAt = 0;
      return;
    }
    state.repairFails++;
    const wait = retryDelay(state.repairFails, retryBaseMs, retryCapMs);
    state.repairAt = now() + wait;
    log.error(`[public-link] a front door still names an old tunnel (${failure.message}): next try in ${Math.round(wait / 1000)} s`);
  };
  /** Uploads a served build outside the queue, then deploys it if it is still the build on disk. */
  const upload = async (build) => {
    state.uploading = true;
    try {
      const set = await prepare();
      if (!set) return;
      await serially(async () => {
        // The build changed while it was uploaded: these files are not the server's any more.
        if ((await version()) !== set.version) {
          log.log('[public-link] the build changed during the upload: not deployed; the next poll looks again');
          return;
        }
        const out = await deploy(set.manifest, set.version);
        succeeded();
        if (out) log.log(`[public-link] the build is served: redeployed ${out.url} (${describe(out)})`);
      });
    } catch (err) {
      failed(build, true, err);
    } finally {
      state.uploading = false;
    }
  };
  return {
    state,
    /** @param {string} url */
    tunnelUp(url) {
      state.origin = url;
      return serially(async () => {
        if (state.origin !== url) return { live: false }; // a newer tunnel came up; its own job follows
        const current = await version();
        state.seen = current;
        const front = async () => {
          if (current !== null && current === state.deployed && state.manifest) {
            try {
              return await deploy(state.manifest, current);
            } catch (err) {
              log.error(`[public-link] the deployment with static files failed (${err.message}): the plain forwarder goes out`);
            }
          }
          return deploy(null, null);
        };
        const [pages, worker] = await Promise.allSettled([front(), deployWorker(url)]);
        if (pages.status === 'rejected') log.error(`[public-link] could not deploy the Pages project: ${pages.reason.message}`);
        if (worker.status === 'rejected') log.error(`[public-link] could not deploy the Worker: ${worker.reason.message}`);
        else state.workerAt = url;
        const links = [];
        if (pages.status === 'fulfilled') links.push(`${pages.value?.url || 'Pages (unchanged)'} (${state.deployed ? `${Object.keys(state.manifest || {}).length} static files on the edge` : 'no static files yet: everything through the tunnel'})`);
        if (worker.status === 'fulfilled') links.push(worker.value);
        if (!links.length) return { live: false };
        state.live = url;
        log.log(`[public-link] live: ${links.join('  and  ')}  (tunnel ${url})`);
        return { live: true };
      });
    },
    poll() {
      if (!state.origin || queued) return null;
      return serially(async () => {
        await repair();
        // One upload at a time; the repair above never waits for it.
        if (state.uploading) return null;
        const current = await version();
        if (current !== state.failing) {
          // A new build: its own count, and a fresh try.
          state.failing = current;
          state.fails = 0;
          state.retryAt = 0;
        }
        const at = now();
        let action = distAction(state, { version: current, healthy: true, now: at });
        if (action === 'assets') action = distAction(state, { version: current, healthy: await healthy(), now: at });
        state.seen = current;
        if (action === 'forwarder') {
          try {
            const out = await deploy(null, null);
            succeeded();
            if (out) log.log(`[public-link] the build changed: redeployed ${out.url} (${describe(out)})`);
          } catch (err) {
            failed(current, false, err);
          }
        }
        return action === 'assets' ? current : null;
      }).then((build) => (build ? upload(build) : undefined)).catch((err) => log.error(`[public-link] could not look at the build: ${err.message}`));
    },
  };
}

/**
 * Command-line options. --deploy-pages makes one deployment and exits; it needs an explicit
 * --branch (main is production), --origin (the tunnel) and --dist (the build that server serves),
 * never a default.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const out = { deployPages: false, branch: null, origin: null, dist: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--deploy-pages') out.deployPages = true;
    else if (arg === '--branch' || arg === '--origin' || arg === '--dist') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      out[arg.slice(2)] = value;
    } else throw new Error(`unknown argument: ${arg}`);
  }
  if (out.deployPages) {
    if (!out.branch) throw new Error('--deploy-pages needs --branch <name> (main is production)');
    if (!out.origin) throw new Error('--deploy-pages needs --origin https://<x>.trycloudflare.com');
    // Never this checkout's own dist/ by default: on main, a build the live server does not serve.
    if (!out.dist) throw new Error('--deploy-pages needs --dist <the build the server at --origin serves>');
    workerSource(out.origin);
  }
  return out;
}

/** True when the game server on this machine answers. */
async function localHealthy(port) {
  try {
    return (await fetch(`http://localhost:${port}/healthz`, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}

/** One line on what a Pages deployment holds. */
function describe(out) {
  return out.edge ? `${out.files} static files on the edge` : 'no static files: everything through the tunnel';
}

/**
 * Counts failed tunnel health checks: `record(ok)` is true once `limit` checks in a row have
 * failed (a quick tunnel can die while cloudflared keeps running), then the count starts over.
 * @param {number} limit
 */
export function createWatchdog(limit) {
  let failures = 0;
  return {
    record(ok) {
      failures = ok ? 0 : failures + 1;
      if (failures < limit) return false;
      failures = 0;
      return true;
    },
    reset() {
      failures = 0;
    },
  };
}

function cloudflaredPath() {
  if (process.env.CLOUDFLARED) return process.env.CLOUDFLARED;
  for (const p of [join(homedir(), 'cloudflared.exe'), join(homedir(), 'cloudflared', 'cloudflared.exe')]) if (existsSync(p)) return p;
  return 'cloudflared';
}

let tunnelPriorityWarned = false;

/**
 * Every packet of every player passes through the tunnel: cloudflared gets the game server's
 * priority (server/priority.js). A refusal is said once, not at every tunnel restart.
 * @param {number} pid @param {Record<string, string|undefined>} [env] @param {{warn: (m: string) => void}} [log]
 * @param {{setPriority?: Function, platform?: string}} [deps]
 */
export function raiseTunnelPriority(pid, env = process.env, log = console, deps = {}) {
  const result = applyPriority(env.SERVER_PRIORITY, { ...deps, pid });
  if (!result.applied && !tunnelPriorityWarned) {
    tunnelPriorityWarned = true;
    log.warn(`[public-link] could not set the tunnel's priority to ${result.level} (${result.error}): it keeps its priority`);
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const port = Number(process.env.PORT || 3000);
  const name = process.env.WORKER_NAME || 'unkneel';
  const project = process.env.PAGES_PROJECT || 'unkneel';
  const creds = credentials();
  const distDir = resolve(args.dist || join(ROOT, 'dist'));
  if (args.deployPages) {
    const set = await prepareAssets(creds, project, distDir);
    const out = await deployPages(creds, project, /** @type {string} */ (args.origin), { manifest: set?.manifest ?? null, branch: /** @type {string} */ (args.branch) });
    console.log(`[public-link] deployed branch ${args.branch} (${describe(out)}): ${[...out.aliases, out.deployment].filter(Boolean).join('  ')}`);
    return;
  }
  const branch = process.env.PAGES_BRANCH || 'main';
  pagesDeployForm('https://branch-name-check.trycloudflare.com', { branch }); // a bad PAGES_BRANCH stops here, not at the first deployment
  const bin = cloudflaredPath();
  let stopping = false;
  let child = null;
  const dog = createWatchdog(HEALTH_FAILS);
  const door = createFrontDoor({
    prepare: () => prepareAssets(creds, project, distDir),
    post: (origin, manifest) => deployPages(creds, project, origin, { manifest, branch }),
    deployWorker: (url) => deployWorker(creds, name, url),
    version: () => distVersion(distDir),
    healthy: () => localHealthy(port),
  });

  const start = () => {
    console.log(`[public-link] starting a tunnel to http://localhost:${port}`);
    door.state.live = null;
    dog.reset();
    child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    if (child.pid) raiseTunnelPriority(child.pid);
    let deployed = false;
    const onData = (chunk) => {
      if (deployed) return;
      const url = parseTunnelUrl(chunk.toString());
      if (!url) return;
      deployed = true;
      // Both front doors point at the new tunnel: the Pages address (the one to share, with the
      // build's static files when the server is up) and the older workers.dev address (links
      // already out there keep working).
      void door.tunnelUp(url);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      console.error(`[public-link] cloudflared did not start (${err.message}). Install it, or set CLOUDFLARED to its path.`);
      process.exit(1);
    });
    child.on('exit', (code) => {
      if (stopping) return;
      console.error(`[public-link] the tunnel stopped (code ${code}); restarting in ${RESTART_MS / 1000} s`);
      setTimeout(start, RESTART_MS);
    });
    return child;
  };

  start();
  // A quick tunnel can stop answering while cloudflared keeps running (a network change, an
  // edge reset). Check it through its own address; after a few failures in a row, restart it:
  // the exit handler starts a new tunnel and redeploys the Worker to its new address.
  setInterval(async () => {
    const tunnelUrl = door.state.live;
    if (!tunnelUrl || stopping) return;
    let ok = false;
    try {
      ok = (await fetch(`${tunnelUrl}/healthz`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) })).ok;
    } catch {
      ok = false;
    }
    if (dog.record(ok)) {
      console.error(`[public-link] the tunnel stopped answering (${HEALTH_FAILS} checks); restarting it`);
      door.state.live = null;
      child?.kill();
    }
  }, HEALTH_EVERY_MS).unref?.();
  // A ship rewrites dist/ and restarts the server: the edge copy of the old build is withdrawn at
  // once, and the new build's files go up once it is served (createFrontDoor, distAction).
  setInterval(() => {
    if (!stopping) void door.poll();
  }, DIST_POLL_MS).unref?.();
  const stop = () => {
    stopping = true;
    child?.kill();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[public-link] ${err.message}`);
    process.exit(1);
  });
}
