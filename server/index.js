// Process entry: static hosting of dist/, the /ws endpoint and the room loop.
//
//   PORT=3000 node server/index.js
//
// Environment: PORT (default 3000), HOST (bind address, default all
// interfaces — loopback when TRUST_PROXY is on, since a trusted local proxy/tunnel is then the
// only legitimate caller), MAX_CONNECTIONS (default 512), TRUST_PROXY (1 = believe the
// X-Forwarded-For, -Proto and -Host of a proxy or tunnel on this machine; a list
// of addresses = also of those proxies), PROXY_HOPS (proxies in front, default 1).
// Accounts (CONTRACT 6.7): DATA_DIR, GOOGLE_CLIENT_ID, SESSION_SECRET,
// BMC_WEBHOOK_SECRET, BMC_PAGE_URL, DEV_LOGIN, NODE_ENV; a .env file in the
// working folder is read first when present. SERVER_PRIORITY (normal | above |
// high; default above on Windows, normal elsewhere): the process's scheduling
// priority (server/priority.js).

import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BUILD_ID } from '../shared/build.js';
import { GAME_NAME } from '../shared/constants.js';
import { initMaps, availableMapIds } from '../shared/maps/index.js';
import { createLogger } from './log.js';
import { createStaticHandler } from './static.js';
import { createGateway } from './gateway.js';
import { readClientBuild } from './clientBuild.js';
import { parseProxyTrust } from './address.js';
import { RoomManager } from './roomManager.js';
import { createAccountsFromEnv } from './accounts/index.js';
import { createAccountRoutes } from './accounts/http.js';
import { applyPriority } from './priority.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_DIST = resolve(REPO_ROOT, 'dist');
/** Where the accounts database and the generated session secret live unless DATA_DIR says otherwise. */
export const DEFAULT_DATA_DIR = resolve(REPO_ROOT, 'data');

function lanAddresses() {
  const out = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const net of list || []) if (net.family === 'IPv4' && !net.internal) out.push(net.address);
  }
  return out;
}

/** Inside a container the interfaces and the port are the container's own: nobody outside can use them. */
function inContainer() {
  return process.env.BREACHLINE_CONTAINER === '1' || existsSync('/.dockerenv') || existsSync('/run/.containerenv');
}

/**
 * The answer to a connection the HTTP parser gave up on. A browser opens spare connections
 * ahead of time and may leave them silent past the header timeout: such a socket is closed
 * without a word, because a status written onto it would be read as the answer to the next
 * page load sent down it (Chrome then shows an error page for a plain reload). A request that
 * did start and stalled gets 408, which browsers retry; a malformed one 400; oversized headers 431.
 * @param {Error & {code?: string}} err
 * @param {import('node:net').Socket} socket
 */
export function answerClientError(err, socket) {
  const code = err && err.code;
  if (code === 'ECONNRESET' || !socket.writable) {
    socket.destroy();
    return;
  }
  if (code === 'ERR_HTTP_REQUEST_TIMEOUT') {
    if (socket.bytesRead === 0) socket.destroy();
    else socket.end('HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n');
    return;
  }
  if (code === 'HPE_HEADER_OVERFLOW') {
    socket.end('HTTP/1.1 431 Request Header Fields Too Large\r\nConnection: close\r\n\r\n');
    return;
  }
  socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
}

/**
 * @param {{port?: number, distDir?: string, quiet?: boolean, host?: string, trustProxy?: string, proxyHops?: string, accounts?: any, clientBuild?: string}} [opts]
 *   port 0 picks a free port; trustProxy / proxyHops default to the TRUST_PROXY / PROXY_HOPS environment (address.js);
 *   accounts = the accounts service (server/accounts; main() builds it from the environment), null = none:
 *   no identities, no /api routes (tests and tools stay off the real data folder)
 * @returns {Promise<{port: number, close: () => Promise<void>, rooms: RoomManager}>}
 */
export async function startServer({
  port = Number(process.env.PORT || 3000), distDir = DEFAULT_DIST, quiet = false, host = process.env.HOST || undefined,
  trustProxy = process.env.TRUST_PROXY, proxyHops = process.env.PROXY_HOPS, accounts = null,
  // The client bundle welcome.client names: dist/'s own, unless a tool rehearses a ship (tools/knife-check.mjs --prompt).
  clientBuild = readClientBuild(distDir),
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT must be an integer 0..65535 (got "${process.env.PORT}")`);
  // PVS anti-wallhack culling is on for every server started through here (live, tools, previews);
  // PVS_CULL=0 opts out explicitly. It used to be set only in main(), so tool servers ran unculled.
  process.env.PVS_CULL ??= '1';
  const log = createLogger({ quiet });
  await initMaps({ build: true });
  // Rule I3: the bots module is optional and loaded exactly once, here.
  let bots = null;
  try {
    bots = await import('./bots/index.js');
  } catch (err) {
    log.warn(`bots module unavailable (${err && err.message}); bots will stand still`);
  }
  const rooms = new RoomManager({ bots, log, accounts });
  // A sign-in or an equip changes a lobby card: the room is re-sent (6.7).
  if (accounts) accounts.onIdentityChanged = (conn) => rooms.refreshPlayer(conn);
  let listeningPort = port;
  const proxyTrust = parseProxyTrust(trustProxy, proxyHops);
  // Behind a trusted proxy/tunnel on this machine the origin's only legitimate caller is loopback:
  // bind there (unless HOST says otherwise) so the plain-HTTP origin is not also reachable,
  // unproxied and uncounted, on every LAN interface. Direct self-hosting (no proxy trust) is
  // unaffected and keeps its LAN addresses.
  const bindHost = host ?? (proxyTrust.enabled ? '127.0.0.1' : undefined);
  const routes = accounts ? createAccountRoutes(accounts, { proxyTrust, production: !!accounts.production, log }) : null;
  // Never-played guests and old challenge rows are pruned now and once a day (I1).
  if (accounts) accounts.startMaintenance();
  const serveStatic = createStaticHandler(distDir, {
    // Inside a container the interfaces are the container's own: no address worth sharing.
    // Bound to one address (HOST, e.g. loopback behind a proxy): only that one is reachable.
    lanLinks: () => (inContainer() || (bindHost && bindHost !== '0.0.0.0' && bindHost !== '::') ? [] : lanAddresses().map((a) => `http://${a}:${listeningPort}`)),
    proxyTrust,
    health: () => ({ rooms: rooms.size, build: BUILD_ID }),
  });
  const http = createServer((req, res) => {
    // The accounts routes (/api, /r/) answer first; everything else is the static site.
    (routes ? routes(req, res) : Promise.resolve(false)).then((answered) => (answered ? undefined : serveStatic(req, res))).catch((err) => {
      log.error(`http ${req.method} ${req.url} failed`, err);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end();
    });
  });
  // Slow or stuck HTTP peers must not hold sockets open for long.
  http.headersTimeout = 15000;
  http.requestTimeout = 30000;
  http.keepAliveTimeout = 5000;
  const gateway = createGateway({
    rooms,
    log,
    maxConnections: Math.max(1, Number(process.env.MAX_CONNECTIONS) || 512),
    proxyTrust,
    accounts,
    clientBuild,
  });
  http.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    gateway.handleUpgrade(req, socket, head);
  });
  http.on('clientError', answerClientError);
  await new Promise((done, fail) => {
    http.once('error', fail);
    http.listen(port, bindHost, () => {
      http.off('error', fail);
      done(undefined);
    });
  });
  rooms.start();
  const actualPort = /** @type {any} */ (http.address()).port;
  listeningPort = actualPort;
  const maps = availableMapIds();
  log.info(`${GAME_NAME} ${BUILD_ID} listening on http://localhost:${actualPort} (maps: ${maps.join(', ') || 'none'}; bots: ${bots ? 'on' : 'off'})`);
  if (inContainer()) {
    // The bridge address and the inner port mean nothing outside the container.
    log.info('running in a container: share http://<address of the host machine>:<published port> (the left side of -p)');
  } else {
    const lan = lanAddresses();
    if (lan.length > 0 && !bindHost) log.info(`on your network: ${lan.map((a) => `http://${a}:${actualPort}`).join('  ')}`);
  }
  if (!existsSync(join(distDir, 'index.html'))) log.warn(`no built client in ${distDir}: run "npm run build" (the game server itself is up)`);
  let closed = null;
  return {
    port: actualPort,
    rooms,
    close() {
      if (!closed) {
        closed = (async () => {
          rooms.stop();
          await gateway.close();
          rooms.destroyAll();
          http.closeAllConnections?.();
          await new Promise((done) => http.close(() => done(undefined)));
          if (accounts) accounts.close();
          log.info('stopped');
        })();
      }
      return closed;
    },
  };
}

/**
 * Step one of main(): the process's priority from SERVER_PRIORITY, ahead of the browser, builds and
 * tests that share the host (6.1). A refusal is a warning, with the system's code.
 * @param {Record<string, string|undefined>} [env] @param {{warn: (m: string) => void}} [log]
 * @param {Parameters<typeof applyPriority>[1]} [deps] tests inject setPriority / platform
 */
export function raiseOwnPriority(env = process.env, log = createLogger(), deps = {}) {
  const priority = applyPriority(env.SERVER_PRIORITY, deps);
  if (!priority.applied) log.warn(`could not set the process priority to ${priority.level} (${priority.error}): it keeps its priority`);
  return priority;
}

async function main() {
  const log = createLogger();
  // A .env next to where the server is started, else the one beside DATA_DIR (never in tests:
  // only here). The fallback matters: the live loop runs the server from the live worktree but
  // keeps DATA_DIR (and its .env) in another checkout — cwd-only loading silently left
  // GOOGLE_CLIENT_ID/SESSION_SECRET unset there. loadEnvFile never overrides a variable the
  // launcher already set (DATA_DIR, TRUST_PROXY, ...).
  const envFiles = ['.env'];
  if (process.env.DATA_DIR) envFiles.push(join(process.env.DATA_DIR, '..', '.env'));
  for (const file of envFiles) {
    if (!existsSync(file)) continue;
    try {
      process.loadEnvFile(file);
    } catch (err) {
      log.warn(`could not read ${file} (${err && err.message})`);
    }
    break;
  }
  raiseOwnPriority(process.env, log);
  let accounts = null;
  try {
    accounts = await createAccountsFromEnv({ dataDir: DEFAULT_DATA_DIR, log });
  } catch (err) {
    log.error('accounts unavailable: players play as anonymous guests', err);
  }
  let server;
  try {
    server = await startServer({ accounts });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') log.error(`port ${process.env.PORT || 3000} is already in use: stop the other process or start with PORT=<free port>`);
    else log.error('could not start', err);
    process.exit(1);
  }
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) process.exit(1); // a second signal: stop waiting
    stopping = true;
    log.info(`${signal} received, closing ${server.rooms.size} room${server.rooms.size === 1 ? '' : 's'}`);
    setTimeout(() => process.exit(0), 3000).unref();
    server.close().then(() => process.exit(0), () => process.exit(1));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  // A bug in one handler must not end everybody's match.
  process.on('uncaughtException', (err) => log.error('uncaught exception (still running)', err));
  process.on('unhandledRejection', (err) => log.error('unhandled rejection (still running)', err));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
