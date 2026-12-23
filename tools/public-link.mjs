// A stable public address for the game on this PC, free, with no domain:
//
//   players -> https://unkneel.pages.dev                  (a Pages project: proxies to the Worker below)
//              https://<worker>.<subdomain>.workers.dev   (a Worker with a VPC service binding)
//           -> Workers VPC service -> named tunnel -> http://127.0.0.1:PORT (the game server)
//
// The named tunnel (created once with `cloudflared tunnel create`, run by the Cloudflare
// service on this PC) is the only way in, and its address never changes: a PC or tunnel restart
// needs no redeploy and no new hostname. (The account-less quick tunnel this used before minted
// a random *.trycloudflare.com per start; when a restart left the deployed Worker naming a dead
// hostname, every player got the Worker's 503. That rotation is what this design removes.)
// The VPC service (ensureVpcService) pins the Worker to 127.0.0.1:PORT through that tunnel.
//
// Both front doors forward every request, WebSockets included, and name the address players used
// (X-Forwarded-Host / -Proto / -For), so start the server with TRUST_PROXY=1 PROXY_HOPS=2. The
// Worker overwrites any spoofed X-Forwarded-For with CF-Connecting-IP (CONTRACT 4); the server
// reads the chain from the right and refuses a chain shorter than the hops.
//
// The Pages deployment also holds the build's static files (tools/pages-assets.mjs), so they come
// from Cloudflare's edge instead of the laptop's Wi-Fi: hashed build files, models, art, audio,
// fonts, icons. Pages, the API, the socket and anything the server fills in still come through
// the Worker, and so does any file the edge does not hold (CONTRACT 4). The script watches dist/:
// when a ship rewrites it, the plain forwarder goes out at once (no file of the old build is
// served next to the new server), and once the new build is served and uploaded, a deployment
// with its files. Deployments go through one queue; uploads never hold them up. While an upload
// fails the plain forwarder stays live (everything through the Worker, as before) and the tries
// back off, then stop (createFrontDoor). A watchdog redeploys the Worker if the public health
// check fails while the local server answers (config drift heals itself).
//
//   node tools/public-link.mjs            (PORT, WORKER_NAME, PAGES_PROJECT, PAGES_BRANCH,
//                                         TUNNEL_NAME, VPC_SERVICE_NAME from the environment;
//                                         PAGES_BRANCH other than main: a preview, to try this whole loop on another tunnel)
//   node tools/public-link.mjs --deploy-pages --branch <name> --dist <dir>
//       one deployment of the Pages project and exit: a preview at https://<name>.<project>.pages.dev,
//       or (--branch main, deliberately) production. The Worker/VPC end is ensured first (idempotent).
//
// Needs the named tunnel's connector running (`cloudflared service install` + `tunnel run`, or
// the connector already installed) and, in .env at the repo root, CLOUDFLARE_API_TOKEN and
// CLOUDFLARE_ACCOUNT_ID (the CLOUDFARE_ spelling is accepted too). The token needs Workers
// Scripts: Edit and the tunnel/VPC read-write permissions. Secrets are never printed.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIME_TYPES } from '../server/static.js';
import { EDGE_CACHE, edgeRoute, distVersion, collectAssets, uploadAssets, apiPathForLog } from './pages-assets.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const API = 'https://api.cloudflare.com/client/v4';
const API_TIMEOUT_MS = 60_000;
/** Health checks: how often, how long each may take, how many failures in a row redeploy the Worker. */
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
 * The address Pages proxies to: the workers.dev Worker (its name and the account's subdomain).
 * Anything else would make the Pages project an open proxy to an arbitrary host.
 */
const WORKER_TARGET = /^https:\/\/[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*\.workers\.dev$/;

/** A Pages branch name (''/spaces/specials would deploy somewhere unintended). @param {string} branch */
export function assertBranch(branch) {
  if (!/^[a-z0-9][a-z0-9-]{0,27}$/i.test(branch || '')) throw new Error(`not a branch name: ${branch}`);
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
 * The forwarding core both front doors share, as generated source. `base` is the URL the request
 * path is resolved against ('http://guest.internal' through the VPC binding, whose configured
 * host:port always routes; the workers.dev address from Pages, checked below), and `invoke` is
 * the fetch call that reaches the game server. A path is never resolved against `base` unchecked:
 * "//host/x" would be a protocol-relative reference to another host (and "/\host" parses the
 * same), so such paths are refused and the resolved origin is verified.
 *
 * X-Forwarded-For trust basis (PROXY_HOPS=2, CONTRACT 4): CF-Connecting-IP is set by Cloudflare's
 * edge from the real peer; the front door overwrites X-Forwarded-For with it (deleting it when
 * absent, so a client-supplied value never survives). The server reads the chain from the right
 * (server/address.js) and refuses a chain shorter than the hops, so the counted address is the
 * real client IP on the [clientIP, edgeIP] chain the tunnel appends to. No page ever names an
 * internal address: the client connects to its own host's /ws and the upgrade is proxied here.
 * @param {{base: string, invoke: string, checkOrigin?: boolean, urlDeclared?: boolean}} opts
 */
function forwardSource({ base, invoke, checkOrigin = false, urlDeclared = false }) {
  return `${urlDeclared ? '' : '    const url = new URL(request.url);\n'}    // The game server and nothing else. A path is never resolved against the base unchecked.
    const refuse = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    if (url.pathname.startsWith('//') || url.pathname.includes('\\\\')) return refuse();
    const target = new URL(url.pathname + url.search, ${JSON.stringify(base)});
${checkOrigin ? `    if (target.origin !== ${JSON.stringify(base)}) return refuse();\n` : ''}    const headers = new Headers(request.headers);
    headers.set('X-Forwarded-Host', url.host);
    headers.set('X-Forwarded-Proto', 'https');
    // Overwrite, never append: a browser-supplied X-Forwarded-For is discarded here.
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip) headers.set('X-Forwarded-For', ip); else headers.delete('X-Forwarded-For');
    const down = () => new Response('UNKNEEL is restarting. Try again in a minute.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '30', 'Cache-Control': 'no-store' } });
    try {
      const res = await ${invoke};
      // 52x: Cloudflare could not reach the origin (the PC or the game server is down).
      if (res.status >= 520 && res.status <= 530) return down();
      if (!(res.headers.get('Content-Type') || '').includes('text/html')) return res;
      // HTML stays uncached (its origin tokens vary by the host the player reached).
      const page = new Response(res.body, res);
      page.headers.set('Cache-Control', 'no-store');
      page.headers.delete('ETag');
      page.headers.delete('Last-Modified');
      return page;
    } catch {
      return down();
    }
`;
}

/**
 * The workers.dev Worker's source: forward everything to the game server through the VPC service
 * binding (env.GUEST, pinned to 127.0.0.1:PORT on the named tunnel), WebSocket upgrades included.
 * Deployed by deployWorker; it never names a tunnel hostname, so there is nothing to rotate.
 */
export function vpcWorkerSource() {
  return `// Generated by tools/public-link.mjs: forwards the game to the server on the owner's PC,
// through the Workers VPC service on the named tunnel (127.0.0.1:PORT there).
export default {
  async fetch(request, env) {
${forwardSource({ base: 'http://guest.internal', invoke: "env.GUEST.fetch(target, { method: request.method, headers, body: request.body, redirect: 'manual' })" })}  },
};
`;
}

/**
 * The Pages deployment's _worker.js source: static files the deployment holds come from the edge
 * first (with `edge`, env.ASSETS; an Upgrade always falls through), everything else is proxied to
 * the workers.dev Worker at `target`. Pages deployments take no VPC binding, so the Worker is
 * the one hop that reaches the tunnel.
 * @param {string} target https://<worker>.<subdomain>.workers.dev
 * @param {{edge?: boolean}} [opts]
 */
export function pagesWorkerSource(target, { edge = false } = {}) {
  if (!WORKER_TARGET.test(target || '')) throw new Error(`not a workers.dev address: ${target}`);
  return `// Generated by tools/public-link.mjs: forwards the game to the workers.dev Worker, which reaches
// the server on the owner's PC through a VPC service on the named tunnel.
${edge ? edgeSource() : ''}export default {
  async fetch(request${edge ? ', env' : ''}) {
${edge ? '    const url = new URL(request.url);\n    const file = await edgeFile(request, env, url);\n    if (file) return file;\n' : ''}${forwardSource({ base: target, invoke: "fetch(target, { method: request.method, headers, body: request.body, redirect: 'manual' })", checkOrigin: true, urlDeclared: edge })}  },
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

/**
 * The one healthy named tunnel to use: the named one when `name` is given, else the only healthy
 * tunnel on the account. A named tunnel is created once (`cloudflared tunnel create <name>`) and
 * its connector run (`cloudflared service install`, then `tunnel run <name>`); this only finds
 * it. Throws with that guidance when there is nothing unambiguous to use.
 * @param {{token: string, account: string}} creds @param {string|null} name @param {typeof fetch} [fetchImpl]
 */
export async function findNamedTunnel(creds, name, fetchImpl = fetch) {
  const tunnels = await api(creds, `/accounts/${creds.account}/cfd_tunnel?is_deleted=false`, {}, fetchImpl);
  const healthy = (tunnels || []).filter((t) => t.status === 'healthy');
  if (name) {
    const found = healthy.find((t) => t.name === name);
    if (found) return found;
    throw new Error(`named tunnel "${name}" is not connected (healthy: ${healthy.map((t) => t.name).join(', ') || 'none'}); create it with \`cloudflared tunnel create ${name}\` and run its connector (cloudflared service install)`);
  }
  if (healthy.length === 1) return healthy[0];
  if (healthy.length === 0) throw new Error('no healthy named tunnel on the account; create one with `cloudflared tunnel create <name>` and run its connector (cloudflared service install), or set TUNNEL_NAME');
  throw new Error(`several healthy named tunnels (${healthy.map((t) => t.name).join(', ')}): set TUNNEL_NAME to pick one`);
}

/**
 * The VPC service that pins the Worker to 127.0.0.1:port through the named tunnel: found by name
 * (its port verified, so a stale service can never silently point at another program), else
 * created. Reaching an existing healthy service needs no API write at all.
 * @param {{token: string, account: string}} creds
 * @param {{name: string, port: number, tunnelId: string}} want
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<string>} the service_id
 */
export async function ensureVpcService(creds, { name, port, tunnelId }, fetchImpl = fetch) {
  const path = `/accounts/${creds.account}/connectivity/directory/services`;
  const services = await api(creds, path, {}, fetchImpl);
  const found = (services || []).find((s) => s.name === name);
  if (found) {
    if (found.type !== 'http' || found.http_port !== port) {
      throw new Error(`VPC service "${name}" exists but points at ${found.type}${found.http_port ? ` port ${found.http_port}` : ''}, not http port ${port}; delete it in the dashboard/API or set VPC_SERVICE_NAME to a fresh name`);
    }
    return found.service_id;
  }
  const created = await api(creds, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, type: 'http', http_port: port, host: { ipv4: '127.0.0.1', network: { tunnel_id: tunnelId } } }),
  }, fetchImpl);
  if (!created?.service_id) throw new Error(`creating VPC service "${name}" returned no service_id`);
  return created.service_id;
}

/** Uploads the Worker (with its VPC service binding) and turns on its workers.dev address; returns that address. */
export async function deployWorker(creds, name, serviceId, fetchImpl = fetch) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({
    main_module: 'worker.js', compatibility_date: '2025-01-01',
    bindings: [{ type: 'vpc_service', name: 'GUEST', service_id: serviceId }],
  })], { type: 'application/json' }));
  form.append('worker.js', new Blob([vpcWorkerSource()], { type: 'application/javascript+module' }), 'worker.js');
  await api(creds, `/accounts/${creds.account}/workers/scripts/${name}`, { method: 'PUT', body: form }, fetchImpl);
  await api(creds, `/accounts/${creds.account}/workers/scripts/${name}/subdomain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, previews_enabled: false }),
  }, fetchImpl);
  const sub = await api(creds, `/accounts/${creds.account}/workers/subdomain`, {}, fetchImpl);
  return `https://${name}.${sub.subdomain}.workers.dev`;
}

/**
 * The whole stable path, resolved and deployed: named tunnel -> VPC service -> Worker. Returns
 * the workers.dev address Pages proxies to. Idempotent: every step reuses what is already right,
 * so the watchdog can call it again to heal drift.
 * @param {{token: string, account: string}} creds
 * @param {{port: number, tunnelName: string|null, serviceName: string, workerName: string}} want
 * @param {typeof fetch} [fetchImpl]
 */
export async function resolveTarget(creds, { port, tunnelName, serviceName, workerName }, fetchImpl = fetch) {
  const tunnel = await findNamedTunnel(creds, tunnelName, fetchImpl);
  const serviceId = await ensureVpcService(creds, { name: serviceName, port, tunnelId: tunnel.id }, fetchImpl);
  return deployWorker(creds, workerName, serviceId, fetchImpl);
}

/**
 * A deployment of the Pages project. Without a manifest: no static files, every request goes to
 * `_worker.js`, the same forwarding code as the proxy (the plain forwarder). With one (from
 * uploadAssets): the files it names, and the Worker that serves them from the edge. Branch main is
 * production (<project>.pages.dev); any other is a preview at <branch>.<project>.pages.dev.
 * @param {string} target https://<worker>.<subdomain>.workers.dev (see pagesWorkerSource)
 * @param {{manifest?: Record<string, string>|null, branch?: string}} [opts]
 */
export function pagesDeployForm(target, { manifest = null, branch = 'main' } = {}) {
  assertBranch(branch);
  const source = pagesWorkerSource(target, { edge: Boolean(manifest) });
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
 * @param {{token: string, account: string}} creds @param {string} project @param {string} target
 * @param {{manifest?: Record<string, string>|null, branch?: string, fetchImpl?: typeof fetch}} [opts]
 */
export async function deployPages(creds, project, target, { manifest = null, branch = 'main', fetchImpl = fetch } = {}) {
  const base = `/accounts/${creds.account}/pages/projects`;
  let info = await api(creds, `${base}/${project}`, {}, fetchImpl).catch(() => null);
  if (!info) {
    // Created on first use. A lookup lost to a flaky network finds it already there: go on, and
    // let the deployment itself say if the project is really missing.
    info = await api(creds, base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: project, production_branch: 'main' }) }, fetchImpl).catch(() => null);
  }
  const result = await api(creds, `${base}/${project}/deployments`, { method: 'POST', body: pagesDeployForm(target, { manifest, branch }) }, fetchImpl);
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
 * The Pages front door and what it holds, kept by main() while the link runs. The workers.dev
 * Worker (the other door) is deployed once by resolveTarget: its address never changes, so only
 * Pages needs managing here.
 * - Deployments go through one queue, in order, each naming the target; a deployment identical
 *   to the live one (same target, same files) is skipped.
 * - Uploads (slow) run outside that queue, one at a time, so nothing ever waits on one.
 * - `up(target)`: the doors go live at the target: Pages with the files of an unchanged build
 *   when their manifest is known (the plain forwarder if that deployment fails), otherwise the
 *   plain forwarder, the files following from the polls.
 * - `poll()`: one look at dist/ (distAction). The edge copy is withdrawn as soon as the build
 *   changes; a served build is uploaded, then deployed if the build has not changed meanwhile.
 *   While nothing has been deployed yet (the boot deployment failed), the plain forwarder is
 *   retried from the polls, backing off like any failure.
 * - A failure changes nothing that is live (an upload only ever runs while the plain forwarder is
 *   live). The next try waits retryDelay (1 min doubling, at most 30 min); one build's upload is
 *   given up after `uploadTries` failures in a row, in one log line, until the build changes or
 *   public-link restarts.
 * @param {{
 *   prepare: () => Promise<{version: string, manifest: Record<string, string>, files: number, uploaded: number, uploadedBytes: number}|null>,
 *   post: (target: string, manifest: Record<string, string>|null) => Promise<{url: string, edge: boolean, files: number}>,
 *   version: () => Promise<string|null>,
 *   healthy: () => Promise<boolean>,
 *   now?: () => number,
 *   log?: {log: (m: string) => void, error: (m: string) => void},
 *   retryBaseMs?: number, retryCapMs?: number, uploadTries?: number,
 * }} deps
 */
export function createFrontDoor({ prepare, post, version, healthy, now = Date.now, log = console, retryBaseMs = RETRY_BASE_MS, retryCapMs = RETRY_CAP_MS, uploadTries = UPLOAD_TRIES }) {
  const state = {
    /** The workers.dev address Pages proxies to: every deployment names it. */
    target: /** @type {string|null} */ (null),
    /** The target the door is live at once a deployment to it worked (the watchdog checks it). */
    live: /** @type {string|null} */ (null),
    /** The build whose files the live deployment holds (null: the plain forwarder), and their manifest. */
    deployed: /** @type {string|null} */ (null),
    manifest: /** @type {Record<string, string>|null} */ (null),
    /** The live deployment: its target and files (a deployment just like it is skipped). */
    posted: /** @type {string|null} */ (null),
    seen: /** @type {string|null} */ (null),
    /** Backing off: failures in a row for build `failing`, no try before `retryAt`, `gaveUp` on a build's upload. */
    failing: /** @type {string|null|undefined} */ (undefined),
    fails: 0,
    retryAt: 0,
    gaveUp: /** @type {string|null} */ (null),
    uploading: false,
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
  /** One Pages deployment naming the target (inside the queue); skipped when the live one is the same. */
  const deploy = async (manifest, build) => {
    const key = `${state.target} ${filesKey(manifest)}`;
    const out = key === state.posted ? null : await post(/** @type {string} */ (state.target), manifest);
    state.posted = key;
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
      log.error(`[public-link] gave up uploading the build's static files after ${state.fails} tries (${err.message}): everything goes through the Worker until the next build or a restart of public-link`);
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
    /** @param {string} target the workers.dev address Pages proxies to */
    up(target) {
      state.target = target;
      return serially(async () => {
        if (state.target !== target) return { live: false }; // a newer target came up; its own job follows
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
        try {
          const out = await front();
          state.live = target;
          log.log(`[public-link] live: ${out?.url || 'Pages (unchanged)'} (${state.deployed ? `${Object.keys(state.manifest || {}).length} static files on the edge` : 'no static files yet: everything through the Worker'})  (Worker ${target})`);
          return { live: true };
        } catch (err) {
          log.error(`[public-link] could not deploy the Pages project: ${err.message}`);
          return { live: false };
        }
      });
    },
    poll() {
      if (!state.target || queued) return null;
      return serially(async () => {
        // One upload at a time.
        if (state.uploading) return null;
        const current = await version();
        if (current !== state.failing) {
          // A new build: its own count, and a fresh try.
          state.failing = current;
          state.fails = 0;
          state.retryAt = 0;
        }
        const at = now();
        // Nothing deployed yet (the boot deployment failed): the plain forwarder goes out here,
        // backing off like any failure, so a Pages outage at boot heals itself from the polls.
        if (!state.posted) {
          if (at < state.retryAt) return null;
          try {
            const out = await deploy(null, null);
            succeeded();
            state.live = state.target;
            if (out) log.log(`[public-link] deployed ${out.url} (${describe(out)})`);
          } catch (err) {
            failed(current, false, err);
          }
          return null;
        }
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
 * --branch (main is production) and --dist (the build the server serves), never a default.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const out = { deployPages: false, branch: null, dist: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--deploy-pages') out.deployPages = true;
    else if (arg === '--branch' || arg === '--dist') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      out[arg.slice(2)] = value;
    } else if (arg.startsWith('--branch=') || arg.startsWith('--dist=')) {
      // The --name=value spelling (the shared tools dialect); an empty value is caught
      // by the deploy checks below, as a missing one is.
      out[arg.slice(2, arg.indexOf('='))] = arg.slice(arg.indexOf('=') + 1);
    } else throw new Error(`unknown argument: ${arg}`);
  }
  if (out.deployPages) {
    if (!out.branch) throw new Error('--deploy-pages needs --branch <name> (main is production)');
    assertBranch(out.branch);
    // Never this checkout's own dist/ by default: on main, a build the live server does not serve.
    if (!out.dist) throw new Error('--deploy-pages needs --dist <the build the server serves>');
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
  return out.edge ? `${out.files} static files on the edge` : 'no static files: everything through the Worker';
}

/**
 * Counts failed public health checks: `record(ok)` is true once `limit` checks in a row have
 * failed, then the count starts over.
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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const port = Number(process.env.PORT || 3000);
  const name = process.env.WORKER_NAME || 'unkneel';
  const project = process.env.PAGES_PROJECT || 'unkneel';
  const creds = credentials();
  const distDir = resolve(args.dist || join(ROOT, 'dist'));
  const want = {
    port,
    tunnelName: process.env.TUNNEL_NAME || null,
    serviceName: process.env.VPC_SERVICE_NAME || 'unkneel-live',
    workerName: name,
  };
  if (args.deployPages) {
    // The Worker end is ensured first (idempotent), so the proxy target is the live one.
    const target = await resolveTarget(creds, want);
    const set = await prepareAssets(creds, project, distDir);
    const out = await deployPages(creds, project, target, { manifest: set?.manifest ?? null, branch: /** @type {string} */ (args.branch) });
    console.log(`[public-link] deployed branch ${args.branch} (${describe(out)}): ${[...out.aliases, out.deployment].filter(Boolean).join('  ')}`);
    return;
  }
  const branch = process.env.PAGES_BRANCH || 'main';
  assertBranch(branch); // a bad PAGES_BRANCH stops here, not at the first deployment
  const dog = createWatchdog(HEALTH_FAILS);
  const door = createFrontDoor({
    prepare: () => prepareAssets(creds, project, distDir),
    post: (target, manifest) => deployPages(creds, project, target, { manifest, branch }),
    version: () => distVersion(distDir),
    healthy: () => localHealthy(port),
  });
  let stopping = false;
  /** @type {string|null} */
  let target = null;
  let booting = false;
  // Resolve the stable path (named tunnel -> VPC service -> Worker) and bring Pages up at it.
  // Retried by the interval below until it first succeeds: the tunnel connector may still be
  // starting when this loop starts at logon.
  const boot = async () => {
    if (booting || stopping) return;
    booting = true;
    try {
      target = await resolveTarget(creds, want);
      dog.reset();
      await door.up(target);
    } catch (err) {
      console.error(`[public-link] the public link is not up yet (${err.message}): retrying in ${HEALTH_EVERY_MS / 1000} s`);
      target = null;
    } finally {
      booting = false;
    }
  };
  await boot();
  // Not unref'd: with no child process to spawn, these timers are what keep this process alive.
  setInterval(() => {
    if (!stopping && !target) void boot();
  }, HEALTH_EVERY_MS);
  // Watchdog: the public address through the Worker. While the local server answers but the
  // public one does not (config drift, a wedged deployment), redeploy the whole path; while the
  // local server itself is down there is nothing here to fix (its own loop/guard restarts it).
  setInterval(async () => {
    if (!target || stopping) return;
    // While the game server itself is down there is nothing here to fix (its own loop/guard
    // restarts it); only a public failure with a healthy local server means drift to heal.
    if (!(await localHealthy(port))) { dog.reset(); return; }
    let ok = false;
    try {
      ok = (await fetch(`${target}/healthz`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) })).ok;
    } catch {
      ok = false;
    }
    if (dog.record(ok)) {
      console.error(`[public-link] the public address stopped answering (${HEALTH_FAILS} checks); redeploying the Worker and Pages deployment`);
      door.state.live = null;
      target = null;
      void boot();
    }
  }, HEALTH_EVERY_MS);
  // A ship rewrites dist/ and restarts the server: the edge copy of the old build is withdrawn at
  // once, and the new build's files go up once it is served (createFrontDoor, distAction).
  setInterval(() => {
    if (!stopping && target) void door.poll();
  }, DIST_POLL_MS);
  const stop = () => {
    stopping = true;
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
