// The GameRoom Durable Object: the whole Node server's multiplayer heart
// (RoomManager + Match + shared/sim) running as it does on the PC, one DO per
// room name. The Worker (src/index.js) routes /ws here by ?room= (default
// "main"); inside, the client still creates/joins coded rooms over the socket
// exactly as against server/gateway.js.
//
// Transport adaptations, and only these:
// - A DO socket has no `ping()` and the edge answers protocol pings itself, so
//   the gateway's heartbeat cannot be mirrored: it measures a round trip it
//   starts with a ping frame, and the client answers no server-started probe
//   (its only ping/pong exchange is the one it starts). Liveness is therefore
//   the peer's own traffic — the client pings every PING_INTERVAL_MS and sends
//   inputs — reaped at the same budget the gateway's unanswered pings allow
//   (WS_PING_MISSES x WS_PING_INTERVAL_MS, widened by the room's pingGrace
//   exactly as Connection.heartbeat widens it), and conn.rtt stays 0: lag comp
//   keeps the 200 ms allowance floor here until the client echoes a probe.
//   The hello timeout reap from that sweep is kept.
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
  WS_PING_INTERVAL_MS, WS_PING_MISSES, MAX_CLIENT_FRAME_BYTES,
} from '../../shared/constants.js';
import { RATING } from '../../server/accounts/rating.js';
import { BUILD_ID } from '../../shared/build.js';
import { initMaps, selectableMaps, defaultMapId } from '../../shared/maps/index.js';
import {
  HELLO_TIMEOUT_MS, CLOSE_POLICY, ABUSE_REFUSE_MS, CONNECTS_PER_ADDRESS,
  GATEWAY_MAX_CONNECTIONS, GATEWAY_MAX_PER_ADDRESS, NO_ACCOUNTS,
} from '../../server/gatewayConstants.js';

const LOG = { info: (...a) => console.log('[gameroom]', ...a), warn: (...a) => console.warn('[gameroom]', ...a), error: (...a) => console.error('[gameroom]', ...a) };
/**
 * The sweep's cadence: four times per shared ping interval, which is the gateway's own
 * 500 ms (server/gateway.js SWEEP_INTERVAL_MS), taken from the shared interval so the
 * two hosts cannot drift.
 */
const SWEEP_MS = WS_PING_INTERVAL_MS / 4;

/**
 * The ephemeral degraded-guest identity of a DO hello (no accounts store here): the guest id a
 * well-formed client token names (`g.<32 hex>.<sig>` — the signature cannot be checked without
 * the Node secret, so the token's own id is taken as-is, exactly what verifyGuest returns for a
 * genuine one), else a fresh 16-byte CSPRNG id in newGuestId's 32-hex shape, drawn the way
 * shared/protocol.js draws room-code indexes (crypto.getRandomValues). Deterministic for a
 * token-bearing browser, so its writes across two sockets (a suspend/rejoin) share one key.
 * A hello that minted an id gets the degraded token `g.<id>.do` (no Node signature, so Node's
 * verifyGuest refuses it) in its welcome, so the client presents it on reconnect and the same
 * guestId can rebind a held seat.
 * @param {unknown} token the hello's `guest` field
 * @returns {{guestId: string, minted: boolean}}
 */
const GUEST_ID_RE = /^g\.([0-9a-f]{32})\./;
function ephemeralGuestId(token) {
  const m = typeof token === 'string' ? GUEST_ID_RE.exec(token) : null;
  if (m) return { guestId: m[1], minted: false };
  const buf = new Uint8Array(16);
  globalThis.crypto.getRandomValues(buf);
  return { guestId: [...buf].map((b) => b.toString(16).padStart(2, '0')).join(''), minted: true };
}

const UTF8 = new TextEncoder();

/** @param {unknown} raw a DO socket frame @returns {number} its size in bytes */
function frameBytes(raw) {
  if (typeof raw === 'string') return UTF8.encode(raw).byteLength;
  if (raw instanceof ArrayBuffer) return raw.byteLength;
  if (ArrayBuffer.isView(raw)) return raw.byteLength;
  return 0;
}

/**
 * The `ws` surface server/connection.js drives, over a Durable Object socket:
 * emitter-style `on`, readyState/bufferedAmount, send/close/terminate. There is
 * no ping() on a DO socket (the edge handles protocol pings invisibly), so
 * ping is a no-op and `Connection.heartbeat` is never called on this
 * transport: it counts a miss per interval it cannot probe, and would drop
 * every live socket after WS_PING_MISSES of them.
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
  /**
   * @param {DurableObjectState} state
   * @param {any} env
   * @param {() => number} [clock] ms, the time base of the sweep (tests inject one, as
   *   `Connection`'s own clock parameter allows; production is performance.now())
   */
  constructor(state, env, clock = () => performance.now()) {
    this.ctx = state;
    this.env = env;
    /** The sweep's clock; the connections are created on it too, so createdAt compares with it. */
    this.clock = clock;
    // PVS culling is handed down from [vars] once: the shared snapshot gate must not depend on
    // process.env being populated inside the tick loop (nodejs_compat_populate_process_env).
    // Node default on; only an explicit '0' disables here (junk values fail closed here, off on Node).
    this.manager = new RoomManager({ bots: botsModule, accounts: null, log: LOG, pvsCull: this.env.PVS_CULL !== '0' });
    /** @type {Set<Connection>} */
    this.connections = new Set();
    /** @type {Map<Connection, number>} when each socket last sent anything, ms on `clock` */
    this.lastSeen = new Map();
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
    try { this.manager.leave(conn, true); } catch (err) { LOG.error('leave failed for connection #' + conn.id, err); }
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
      // Mirrors bindHello: only a hello that minted the guest gets its token in the welcome.
      ...(conn.mintedGuestToken ? { guestToken: conn.mintedGuestToken } : {}),
      // The client bundle served here: a page running another one offers a refresh (shared/clientBuild.js).
      ...(this.env.CLIENT_BUILD ? { client: this.env.CLIENT_BUILD } : {}),
    });
    // The token rides the first hello's welcome only: a repeated hello re-sends none (bindHello).
    conn.mintedGuestToken = null;
  }

  /** server/gateway.js onMessage, minus the accounts binding (accounts: null here). */
  onMessage(conn, raw, isBinary) {
    if (conn.closed) return;
    // A frame of any kind is this transport's liveness proof (see the header: there is no ping).
    this.lastSeen.set(conn, this.clock());
    const now = serverNow();
    // The gateway's ws maxPayload (MAX_CLIENT_FRAME_BYTES) has no DO equivalent, so the cap is
    // enforced here, before decode: an oversized frame is a malformed frame, strike and all.
    if (frameBytes(raw) > MAX_CLIENT_FRAME_BYTES) {
      conn.error(ERR.BAD_MESSAGE);
      this.strike(conn, now, 'malformed frames');
      return;
    }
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
      if (first) {
        conn.portal = helloPortal(msg.portal);
        // The degraded-guest binding bindHello gives a socket with no store behind it
        // (server/accounts/index.js): a guest identity that seat-holds and rejoins key on
        // (`rejoinKey`), and the start-of-curve skill skillOf gives a row-less guest — so a
        // newcomer's first Quick Play is guided here as on Node, and graduates on its LOADED.
        const guest = ephemeralGuestId(msg.guest);
        conn.identity = { kind: 'guest', profileId: 0, guestId: guest.guestId };
        if (guest.minted) conn.mintedGuestToken = `g.${guest.guestId}.do`;
        conn.skill = { rating: RATING.START, rd: RATING.START_RD, matches: 0 };
      }
      this.welcome(conn);
      return;
    }
    if (!conn.greeted) {
      conn.error(ERR.BAD_MESSAGE, 'Say hello first.');
      return;
    }
    // A LOADED that really loads this socket into its match (both the room record and the
    // running match's roster, as RoomManager's guard) is this host's counted match for the
    // ephemeral skill seed: matches leaves 0, so the next Quick Play is no longer a newcomer's
    // guided one. Stray/repeat LOADEDs and a summary-sitter's count nothing.
    let loads = false;
    if (msg.t === C2S.LOADED && conn.roomCode) {
      const room = this.manager.rooms.get(conn.roomCode);
      const record = room && room.match ? room.players.get(conn.playerId) : null;
      loads = !!record && record.loaded === false && room.match.players.has(conn.playerId);
    }
    if (!this.manager.handle(conn, msg)) {
      if (msg.t === C2S.INPUT) conn.error(ERR.RATE_LIMIT, 'Input sequence gap.');
      this.strike(conn, now, msg.t === C2S.INPUT ? 'input sequence gaps' : 'room request flood');
    } else if (loads) {
      conn.skill = { rating: RATING.START, rd: RATING.START_RD, matches: (conn.skill ? conn.skill.matches : 0) + 1 };
    }
  }

  onClose(conn) {
    if (!this.connections.delete(conn)) return;
    this.lastSeen.delete(conn);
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

  /**
   * The gateway's sweep (server/gateway.js), with its heartbeat replaced by the silence
   * budget that heartbeat amounts to (see the header): a greeted peer that has said nothing for
   * WS_PING_MISSES x WS_PING_INTERVAL_MS — widened by the room's pingGrace exactly as
   * server/connection.js widens it — is gone, and a socket that never said hello closes at
   * HELLO_TIMEOUT_MS. Address bookkeeping ages out here too, on the server clock.
   * @param {number} now ms on this room's clock
   */
  sweep(now) {
    for (const conn of this.connections) {
      if (!conn.greeted) {
        if (now - conn.createdAt > HELLO_TIMEOUT_MS) conn.close(CLOSE_POLICY);
        continue;
      }
      const limit = conn.pingGrace ? Math.max(WS_PING_MISSES, conn.pingGrace()) : WS_PING_MISSES;
      const silent = now - (this.lastSeen.get(conn) ?? conn.createdAt);
      if (silent <= WS_PING_INTERVAL_MS * limit) continue;
      conn.dropReason = `${Math.round(silent / 1000)} s silent`;
      conn.terminate();
    }
    const serverTime = serverNow();
    for (const [ip, until] of this.refusedUntil) if (until <= serverTime) this.refusedUntil.delete(ip);
    for (const [ip, stamps] of this.recentConnects) {
      if (stamps.length === 0 || serverTime - stamps[stamps.length - 1] >= CONNECTS_PER_ADDRESS[1]) this.recentConnects.delete(ip);
    }
  }

  tick() {
    const now = this.clock();
    if (now - this._sweepAt >= SWEEP_MS) {
      this._sweepAt = now;
      this.sweep(now);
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
    if (this.connections.size >= GATEWAY_MAX_CONNECTIONS) return new Response('Service Unavailable', { status: 503 });
    if (ip && (this.perAddress.get(ip) || 0) >= GATEWAY_MAX_PER_ADDRESS) return new Response('Too Many Requests', { status: 429 });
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
    const conn = new Connection(ws, ip, this.clock);
    this.connections.add(conn);
    this.lastSeen.set(conn, this.clock());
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
