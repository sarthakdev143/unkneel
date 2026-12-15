// The GameRoom Durable Object: the whole Node server's multiplayer heart
// (RoomManager + Match + shared/sim) running as it does on the PC, one DO per
// room name. The Worker (src/index.js) routes /ws here by ?room= (default
// "main"); inside, the client still creates/joins coded rooms over the socket
// exactly as against server/gateway.js.
//
// Transport adaptations, and only these:
// - A DO WebSocket has no `ping()` and the edge answers protocol pings itself,
//   so the gateway's heartbeat sweep is not run (conn.rtt therefore stays 0;
//   liveness is the close event the edge fires for a dead peer). The hello
//   timeout reap from that sweep is kept.
// - accept() (not the hibernation API): the 60 Hz loop must tick between
//   messages, so the object stays resident while anyone is connected and the
//   interval is cleared when the last player leaves. Duration is billed for
//   that residency — see README for the Free-plan budget math.
// Everything else is the production code path: Connection rate limits
// (CONTRACT 4.1), gateway message classification/strikes, RoomManager pump.

import { RoomManager } from '../../server/roomManager.js';
import { Connection } from '../../server/connection.js';
import * as botsModule from '../../server/bots/index.js';
import { validateMessage, helloPortal } from '../../server/validate.js';
import { serverNow } from '../../server/clock.js';
import { C2S, S2C, decode, encodePong } from '../../shared/protocol.js';
import {
  PROTOCOL_VERSION, TICK_RATE, SNAPSHOT_RATE, MAX_PLAYERS, TICK_MS, ERR, WS_CLOSE,
} from '../../shared/constants.js';
import { BUILD_ID } from '../../shared/build.js';
import { initMaps, selectableMaps, defaultMapId } from '../../shared/maps/index.js';

const HELLO_TIMEOUT_MS = 10_000; // server/gateway.js
const MAX_CONNECTIONS = 512; // gateway default
const MAX_PER_ADDRESS = 32; // gateway default
const ABUSE_REFUSE_MS = 30_000; // gateway
const CONNECTS_PER_ADDRESS = [60, 60_000]; // gateway
const NO_ACCOUNTS = Object.freeze({ google: '', dev: false, support: '' }); // gateway's accounts:null shape
const LOG = { info: (...a) => console.log('[gameroom]', ...a), warn: (...a) => console.warn('[gameroom]', ...a), error: (...a) => console.error('[gameroom]', ...a) };

/**
 * The `ws` surface server/connection.js drives, over a Durable Object socket:
 * emitter-style `on`, readyState/bufferedAmount, send/close/terminate. There is
 * no ping() on a DO socket (the edge handles protocol pings invisibly), so
 * ping is a no-op and the heartbeat sweep that would consume pongs is not run.
 */
class DosWs {
  /** @param {WebSocket} socket the accepted server side of a WebSocketPair */
  constructor(socket) {
    this.socket = socket;
  }

  get readyState() { return this.socket.readyState; }
  get bufferedAmount() { return this.socket.bufferedAmount || 0; }

  on(event, cb) {
    this.socket.addEventListener(event, (e) => {
      if (event === 'message') cb(e.data, typeof e.data !== 'string');
      else if (event === 'close') cb(e.code ?? 1005);
      else if (event === 'pong') cb(e.data);
      else cb(e);
    });
  }

  send(data) {
    try { this.socket.send(data); } catch { /* already closing */ }
  }

  close(code) {
    try { this.socket.close(code); } catch { /* already closing */ }
  }

  terminate() {
    try { this.socket.close(); } catch { /* already gone */ }
  }

  ping() { /* no DO socket ping: see the class comment */ }
  pause() { /* DO sockets have no pause; Connection only calls it optionally */ }
}

export class GameRoom {
  constructor(state, env) {
    this.ctx = state;
    this.env = env;
    this.manager = new RoomManager({ bots: botsModule, accounts: null, log: LOG });
    /** @type {Set<Connection>} */
    this.connections = new Set();
    /** @type {Map<string, number>} sockets per counted address (CF-Connecting-IP) */
    this.perAddress = new Map();
    /** @type {Map<string, number>} address -> server ms until which it gets no new socket */
    this.refusedUntil = new Map();
    /** @type {Map<string, number[]>} address -> recent connect stamps, oldest first */
    this.recentConnects = new Map();
    this.timer = null;
    this._sweepAt = 0;
    // Maps must be built before any welcome/match can name them (server/index.js boot).
    this.ctx.blockConcurrencyWhile(() => initMaps({ build: true }));
  }

  /** The gateway's abuse strike: fifth violation in ten seconds ends the socket (CONTRACT 4.1). */
  strike(conn, now, why) {
    if (!conn.violation(now)) return;
    LOG.warn(`connection #${conn.id} closed for abuse (${why})`);
    if (conn.ip) this.refusedUntil.set(conn.ip, now + ABUSE_REFUSE_MS);
    try { this.manager.leave(conn); } catch (err) { LOG.error('leave failed for connection #' + conn.id, err); }
  }

  /** The gateway's welcome payload, accounts-less (this port ships no accounts service). */
  welcome(conn) {
    conn.sendMsg(S2C.WELCOME, {
      v: PROTOCOL_VERSION,
      build: BUILD_ID,
      serverTime: serverNow(),
      tickRate: TICK_RATE,
      snapshotRate: SNAPSHOT_RATE,
      maxPlayers: MAX_PLAYERS,
      maps: selectableMaps().map((m) => ({ id: m.id, name: m.name, blurb: m.blurb })),
      defaultMapId: defaultMapId(),
      graveyard: this.env.ENABLE_GRAVEYARD === '1',
      accounts: NO_ACCOUNTS,
    });
  }

  /** server/gateway.js onMessage, minus the accounts binding (accounts: null here). */
  onMessage(conn, raw, isBinary) {
    if (conn.closed) return;
    const now = serverNow();
    const msg = isBinary ? null : decode(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    if (!msg) {
      conn.error(ERR.BAD_MESSAGE);
      this.strike(conn, now, 'malformed frames');
      return;
    }
    const kind = msg.t === C2S.INPUT ? 'input' : msg.t === C2S.CONTEXT_PING ? 'ping' : msg.t === C2S.CHAT ? 'chat' : msg.t === C2S.VOICE ? 'voice' : 'other';
    if (!conn.allow(kind, now)) {
      conn.error(ERR.RATE_LIMIT);
      this.strike(conn, now, `${kind} flood`);
      return;
    }
    if (msg.t === C2S.PING) {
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
      const first = !conn.greeted;
      conn.greeted = true;
      if (first) conn.portal = helloPortal(msg.portal);
      this.welcome(conn);
      return;
    }
    if (!conn.greeted) {
      conn.error(ERR.BAD_MESSAGE, 'Say hello first.');
      return;
    }
    if (!this.manager.handle(conn, msg)) {
      if (msg.t === C2S.INPUT) conn.error(ERR.RATE_LIMIT, 'Input sequence gap.');
      this.strike(conn, now, msg.t === C2S.INPUT ? 'input sequence gaps' : 'room request flood');
    }
  }

  onClose(conn) {
    if (!this.connections.delete(conn)) return;
    if (conn.ip) {
      const n = (this.perAddress.get(conn.ip) || 1) - 1;
      if (n > 0) this.perAddress.set(conn.ip, n);
      else this.perAddress.delete(conn.ip);
    }
    try { this.manager.leave(conn); } catch (err) { LOG.error(`leave failed for connection #${conn.id}`, err); }
    if (this.connections.size === 0) this.stopLoop();
  }

  /** One more new socket for this address, unless it opened CONNECTS_PER_ADDRESS in the window. */
  takeConnect(ip, now) {
    let stamps = this.recentConnects.get(ip);
    if (!stamps) {
      stamps = [];
      this.recentConnects.set(ip, stamps);
    }
    while (stamps.length > 0 && now - stamps[0] >= CONNECTS_PER_ADDRESS[1]) stamps.shift();
    if (stamps.length >= CONNECTS_PER_ADDRESS[0]) return false;
    stamps.push(now);
    return true;
  }

  startLoop() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stopLoop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    const now = performance.now();
    // The gateway sweep's hello reap (its heartbeat pings cannot run here: see DosWs).
    if (now - this._sweepAt >= 500) {
      this._sweepAt = now;
      for (const conn of this.connections) {
        if (!conn.greeted && now - conn.createdAt > HELLO_TIMEOUT_MS) conn.close(1008);
      }
      const serverTime = serverNow();
      for (const [ip, until] of this.refusedUntil) if (until <= serverTime) this.refusedUntil.delete(ip);
      for (const [ip, stamps] of this.recentConnects) {
        if (stamps.length === 0 || serverTime - stamps[stamps.length - 1] >= CONNECTS_PER_ADDRESS[1]) this.recentConnects.delete(ip);
      }
    }
    try {
      this.manager.pump(now);
    } catch (err) {
      LOG.error('pump failed', err);
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== '/ws' || request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket upgrade at /ws', { status: 426 });
    }
    const ip = request.headers.get('CF-Connecting-IP') || '';
    const now = serverNow();
    if (this.connections.size >= MAX_CONNECTIONS) return new Response('Service Unavailable', { status: 503 });
    if (ip && (this.perAddress.get(ip) || 0) >= MAX_PER_ADDRESS) return new Response('Too Many Requests', { status: 429 });
    if (ip && (this.refusedUntil.get(ip) || 0) > now) return new Response('Too Many Requests', { status: 429 });
    if (ip && !this.takeConnect(ip, now)) return new Response('Too Many Requests', { status: 429 });

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    // accept(), not the hibernation API: the tick loop below must run between
    // messages. The object stays resident (duration-billed) only while a
    // socket is open; stopLoop clears the timer when the last one leaves.
    server.accept();
    const ws = new DosWs(server);
    const conn = new Connection(ws, ip);
    this.connections.add(conn);
    if (ip) this.perAddress.set(ip, (this.perAddress.get(ip) || 0) + 1);
    ws.on('message', (raw, isBinary) => {
      try { this.onMessage(conn, raw, isBinary); } catch (err) { LOG.error(`message handler failed for connection #${conn.id}`, err); }
    });
    ws.on('close', () => this.onClose(conn));
    ws.on('error', () => {});
    this.startLoop();
    return new Response(null, { status: 101, webSocket: client });
  }
}
