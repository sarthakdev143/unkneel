// The /ws endpoint: accepts sockets, enforces connection caps and the frame
// size limit, routes every frame through decode -> rate limit -> validation,
// answers hello / ping itself and hands everything else to the RoomManager.
// WebSocket control frames are counted too. One sweep timer drives liveness
// pings and reaps silent or dead peers.

import { WebSocketServer } from 'ws';
import {
  PROTOCOL_VERSION, TICK_RATE, SNAPSHOT_RATE, MAX_PLAYERS, MAX_CLIENT_FRAME_BYTES, WS_CLOSE, ERR,
} from '../shared/constants.js';
import { C2S, S2C, decode, encodePong } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { selectableMaps, defaultMapId } from '../shared/maps/index.js';
import { serverNow } from './clock.js';
import { Connection } from './connection.js';
import { validateMessage, helloPortal } from './validate.js';
import { clientAddress, parseProxyTrust, sameOrigin } from './address.js';
import { SILENT_LOG } from './log.js';

/** A socket that has not said hello after this long is closed. */
const HELLO_TIMEOUT_MS = 10000;
const SWEEP_INTERVAL_MS = 500;
const SHUTDOWN_GRACE_MS = 300;
const CLOSE_POLICY = 1008;
/** After a connection was closed for abuse its address gets no new socket for this long. */
export const ABUSE_REFUSE_MS = 30000;
/**
 * New sockets one counted address may open: [sockets, window ms]. Twelve players behind one NAT
 * reconnecting a few times a minute fit; a connect / hello / close loop does not (I1).
 */
export const CONNECTS_PER_ADDRESS = Object.freeze([60, 60000]);
/** `welcome.accounts` of a server running without the accounts service. */
const NO_ACCOUNTS = Object.freeze({ google: '', dev: false, support: '' });

function refuse(socket, status, reason) {
  try {
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    socket.destroy();
  }
}

/**
 * @param {Object} opts
 * @param {import('./roomManager.js').RoomManager} opts.rooms
 * @param {import('./log.js').Logger} [opts.log]
 * @param {number} [opts.maxConnections] sockets accepted at once
 * @param {number} [opts.maxPerAddress] sockets per remote address (connections from this machine itself are not counted)
 * @param {import('./address.js').ProxyTrust} [opts.proxyTrust] whose X-Forwarded-For is believed (address.js); default: nobody's
 * @param {any} [opts.accounts] the accounts service (server/accounts, 6.7), or null: players then play without identities
 * @param {string} [opts.clientBuild] the client bundle dist/ serves (server/clientBuild.js), sent as welcome.client; '' for none
 */
export function createGateway({ rooms, log = SILENT_LOG, maxConnections = 512, maxPerAddress = 32, proxyTrust = parseProxyTrust(''), accounts = null, clientBuild = '' }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_FRAME_BYTES, perMessageDeflate: false });
  /** @type {Set<Connection>} */
  const connections = new Set();
  /** @type {Map<string, number>} sockets per counted address */
  const perAddress = new Map();
  /** @type {Map<string, number>} address -> server ms until which it gets no new socket */
  const refusedUntil = new Map();
  /** @type {Map<string, number[]>} address -> server ms of its recent new sockets, oldest first */
  const recentConnects = new Map();

  /** One more new socket for this address, unless it opened CONNECTS_PER_ADDRESS in the window. */
  function takeConnect(ip, now) {
    let stamps = recentConnects.get(ip);
    if (!stamps) {
      stamps = [];
      recentConnects.set(ip, stamps);
    }
    while (stamps.length > 0 && now - stamps[0] >= CONNECTS_PER_ADDRESS[1]) stamps.shift();
    if (stamps.length >= CONNECTS_PER_ADDRESS[0]) return false;
    stamps.push(now);
    return true;
  }
  let closing = false;
  let headerWarned = false;
  let proxyHinted = false;

  function addressOf(req) {
    const { ip, ignoredHeader, localProxy } = clientAddress(req.socket.remoteAddress, req.headers['x-forwarded-for'], proxyTrust);
    if (ignoredHeader && !headerWarned) {
      headerWarned = true;
      log.warn(`ignoring X-Forwarded-For from ${req.socket.remoteAddress}: it is not a trusted proxy (list its address in TRUST_PROXY if it is yours)`);
    }
    if (localProxy && !proxyHinted) {
      // Without TRUST_PROXY everyone behind a local proxy or tunnel is "this machine" and no per-address limit applies.
      proxyHinted = true;
      log.info('players are arriving through a proxy or tunnel on this machine: start with TRUST_PROXY=1 so connection limits, room limits and kicks apply per player');
    }
    return ip;
  }

  /** @param {Connection} conn @param {{guestToken?: string}} [extra] what binding the socket produced */
  function welcome(conn, extra = {}) {
    conn.sendMsg(S2C.WELCOME, {
      v: PROTOCOL_VERSION,
      build: BUILD_ID,
      serverTime: serverNow(),
      tickRate: TICK_RATE,
      snapshotRate: SNAPSHOT_RATE,
      maxPlayers: MAX_PLAYERS,
      maps: selectableMaps().map((m) => ({ id: m.id, name: m.name, blurb: m.blurb })),
      defaultMapId: defaultMapId(),
      graveyard: process.env.ENABLE_GRAVEYARD === '1',
      accounts: accounts ? accounts.config() : NO_ACCOUNTS,
      ...(extra.guestToken ? { guestToken: extra.guestToken } : {}),
      // The client bundle served here: a page running another one offers a refresh (shared/clientBuild.js).
      ...(clientBuild ? { client: clientBuild } : {}),
    });
  }

  /** One abuse violation; the fifth within ten seconds ends the connection there and then. */
  function strike(conn, now, why) {
    if (!conn.violation(now)) return;
    log.warn(`connection #${conn.id} closed for abuse (${why})`);
    if (conn.ip) refusedUntil.set(conn.ip, now + ABUSE_REFUSE_MS);
    // Out of its room at once, not when the socket finally goes (forced: no rejoin hold).
    try {
      rooms.leave(conn, true);
    } catch (err) {
      log.error(`leave failed for connection #${conn.id}`, err);
    }
  }

  /** A WebSocket ping, or a pong nobody asked for: counted like any other frame. */
  function onControl(conn) {
    if (conn.closed) return;
    const now = serverNow();
    if (!conn.allow('control', now)) strike(conn, now, 'control frame flood');
  }

  /** @param {Connection} conn @param {import('ws').RawData} raw @param {boolean} isBinary */
  function onMessage(conn, raw, isBinary) {
    // Whatever a closed connection still has in flight is not served.
    if (conn.closed) return;
    const now = serverNow();
    const msg = isBinary ? null : decode(raw.toString());
    if (!msg) {
      conn.error(ERR.BAD_MESSAGE);
      strike(conn, now, 'malformed frames');
      return;
    }
    const kind = msg.t === C2S.INPUT ? 'input' : msg.t === C2S.CONTEXT_PING ? 'ping' : msg.t === C2S.CHAT ? 'chat' : msg.t === C2S.VOICE ? 'voice' : 'other';
    if (!conn.allow(kind, now)) {
      conn.error(ERR.RATE_LIMIT);
      strike(conn, now, `${kind} flood`);
      return;
    }
    if (msg.t === C2S.PING) {
      // Answered straight from the socket handler, never delayed to a tick.
      conn.send(encodePong(msg.clientTime, serverNow()));
      return;
    }
    if (validateMessage(msg)) {
      conn.error(ERR.BAD_MESSAGE);
      return;
    }
    if (msg.t === C2S.HELLO) {
      if (msg.v !== PROTOCOL_VERSION || msg.build !== BUILD_ID) {
        conn.error(ERR.VERSION);
        conn.close(WS_CLOSE.VERSION);
        return;
      }
      // A socket is bound once, at its first hello; a repeated hello only gets its welcome again.
      const first = !conn.greeted;
      conn.greeted = true;
      // Before the identity is bound, so the funnel's `returned` sees it (6.7 "Funnel counters").
      if (first) conn.portal = helloPortal(msg.portal);
      let extra = {};
      if (accounts && first) {
        try {
          extra = accounts.bindHello(conn, msg.guest) || {};
        } catch (err) {
          log.error(`accounts: binding connection #${conn.id} failed`, err);
        }
      }
      welcome(conn, extra);
      if (accounts) accounts.sendProfile(conn);
      return;
    }
    if (!conn.greeted) {
      conn.error(ERR.BAD_MESSAGE, 'Say hello first.');
      return;
    }
    if (!rooms.handle(conn, msg)) {
      // A room / join request over its budget has had its own error already.
      if (msg.t === C2S.INPUT) conn.error(ERR.RATE_LIMIT, 'Input sequence gap.');
      strike(conn, now, msg.t === C2S.INPUT ? 'input sequence gaps' : 'room request flood');
    }
  }

  function onClose(conn) {
    if (!connections.delete(conn)) return;
    accounts?.detach(conn);
    if (conn.ip) {
      const n = (perAddress.get(conn.ip) || 1) - 1;
      if (n > 0) perAddress.set(conn.ip, n);
      else perAddress.delete(conn.ip);
    }
    try {
      rooms.leave(conn);
    } catch (err) {
      log.error(`leave failed for connection #${conn.id}`, err);
    }
  }

  /** `upgrade` handler of the HTTP server. */
  function handleUpgrade(req, socket, head) {
    let pathname = '';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      pathname = '';
    }
    if (pathname !== '/ws') return refuse(socket, 404, 'Not Found');
    if (closing || connections.size >= maxConnections) return refuse(socket, 503, 'Service Unavailable');
    const ip = addressOf(req);
    if (ip && (perAddress.get(ip) || 0) >= maxPerAddress) return refuse(socket, 429, 'Too Many Requests');
    if (ip && (refusedUntil.get(ip) || 0) > serverNow()) return refuse(socket, 429, 'Too Many Requests');
    // The browser retries a refused socket with back-off: nothing breaks, the loop is just slowed down.
    if (ip && !takeConnect(ip, serverNow())) return refuse(socket, 429, 'Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => {
      const conn = new Connection(ws, ip);
      // The httpOnly session cookie rides the same-origin upgrade (6.7); a page of another site never binds it.
      if (accounts && sameOrigin(req, proxyTrust)) conn.sessionProfileId = accounts.sessionFromCookie(req.headers.cookie);
      connections.add(conn);
      if (ip) perAddress.set(ip, (perAddress.get(ip) || 0) + 1);
      ws.on('message', (raw, isBinary) => {
        try {
          onMessage(conn, raw, isBinary);
        } catch (err) {
          log.error(`message handler failed for connection #${conn.id}`, err);
        }
      });
      ws.on('ping', () => onControl(conn));
      ws.on('pong', (data) => {
        if (!conn.pong(data)) onControl(conn);
      });
      ws.on('close', (code) => {
        // A player who vanishes mid-match is the first thing a host asks about.
        if (conn.playerId && (conn.dropReason || (code !== 1000 && code !== 1001 && code !== 1005))) {
          log.info(`connection #${conn.id} (player #${conn.playerId}) closed: ${conn.dropReason || `code ${code}`}`);
        }
        onClose(conn);
      });
      // Oversized frames, resets and protocol errors all end in `close`.
      ws.on('error', () => {});
    });
    return undefined;
  }

  const sweep = setInterval(() => {
    const now = performance.now();
    for (const conn of connections) {
      if (!conn.greeted && now - conn.createdAt > HELLO_TIMEOUT_MS) {
        conn.close(CLOSE_POLICY);
        continue;
      }
      conn.heartbeat(now);
    }
    if (refusedUntil.size > 0) {
      const serverTime = serverNow();
      for (const [ip, until] of refusedUntil) if (until <= serverTime) refusedUntil.delete(ip);
    }
    if (recentConnects.size > 0) {
      const serverTime = serverNow();
      for (const [ip, stamps] of recentConnects) {
        if (stamps.length === 0 || serverTime - stamps[stamps.length - 1] >= CONNECTS_PER_ADDRESS[1]) recentConnects.delete(ip);
      }
    }
  }, SWEEP_INTERVAL_MS);
  sweep.unref?.();

  return {
    connections,
    handleUpgrade,
    /** Tell every client the server is going away, then drop what is left. */
    async close() {
      closing = true;
      clearInterval(sweep);
      for (const conn of connections) conn.close(WS_CLOSE.SHUTDOWN);
      // Give the closing handshakes a moment so clients see 4009, not a reset.
      const deadline = performance.now() + SHUTDOWN_GRACE_MS;
      while (connections.size > 0 && performance.now() < deadline) await new Promise((done) => setTimeout(done, 10));
      for (const conn of connections) conn.terminate();
      await new Promise((done) => wss.close(() => done(undefined)));
    },
  };
}
