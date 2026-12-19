// One client socket: framing helpers, the rate limits of CONTRACT 4.1, and
// the protocol-level liveness pings that measure RTT and reap dead peers.

import { randomFillSync } from 'node:crypto';
import { encode, S2C } from '../shared/protocol.js';
import { ERR, WS_CLOSE, WS_PING_INTERVAL_MS, WS_PING_MISSES, TICK_RATE } from '../shared/constants.js';
import { SlidingWindow, TokenBucket } from './limits.js';

const DEFAULT_MESSAGES = {
  [ERR.VERSION]: 'Client and server builds differ. Reload the page.',
  [ERR.BAD_MESSAGE]: 'Malformed or unknown message.',
  [ERR.RATE_LIMIT]: 'Too many messages.',
  [ERR.NAME_INVALID]: 'Callsign must be 2-16 letters, digits or _ - . [ ].',
  [ERR.NOT_IN_ROOM]: 'That needs a room.',
  [ERR.ALREADY_IN_ROOM]: 'Leave the current room first.',
  [ERR.ROOM_NOT_FOUND]: 'No room with that code.',
  [ERR.ROOM_FULL]: 'That room is full.',
  [ERR.NOT_HOST]: 'Only the host can do that.',
  [ERR.BAD_SETTINGS]: 'Invalid room settings.',
  [ERR.MAP_UNAVAILABLE]: 'That map is not available on this server.',
  [ERR.NOT_ALLOWED]: 'Not possible right now.',
  [ERR.SERVER_FULL]: 'The server has reached its room limit (64 rooms).',
  [ERR.SAVE_DOWN]: 'Progress is not being saved right now.',
};

// [max messages, window ms] per message class (CONTRACT 4.1). `control` counts the
// WebSocket ping frames a peer sends and the pong frames nobody asked it for:
// the game client never sends either (proxies' keep-alive pings are why the window
// tolerates a few), so a stream of them is a flood like any other.
const LIMITS = { chat: [4, 3000], other: [20, 1000], control: [20, 1000] };
/**
 * Pings whose payload is kept for an answer. It is the longest grace any connection gets, so every
 * ping that is still out can still be answered: `LOADING_PING_MISSES` in `server/room.js:35` (30)
 * must never exceed it, or a slow load's answers arrive for payloads already forgotten and are
 * counted as an unsolicited control flood. The value is repeated rather than imported because
 * `room.js` pulls in `match.js` and `modes/*`: importing it here would drag the whole match layer
 * into this base module and invert the layering. A client that loads a map over a slow link can
 * have all of them out at once; the answers then arrive in a burst and must count as answers, not
 * as control frames (CONTRACT 6.1).
 */
export const PING_RETENTION = 30;
/**
 * `voice`: WebRTC signalling (CONTRACT 4.1, PROTOCOL 38). ICE trickle is many small frames in
 * the first second of a mesh (a handful per peer), so the class is far above `other` yet still
 * bounded: past it the frames drop as RATE_LIMIT and five in ten seconds close the socket.
 */
export const VOICE_LIMIT = Object.freeze([100, 1000]);
/**
 * Seconds of input an honest client can have in flight when a stall ends. A client sends one input
 * message per frame that stepped, so at most TICK_RATE a second whatever its refresh rate. When the
 * link stalls (a tunnel, the host's Wi-Fi) or the server's own loop does, it keeps sending, and
 * everything it sent meanwhile reaches the server at the same moment. It gives a silent socket up
 * itself after at most 10 s (its 9 s silence timeout, counted from its first unanswered 1 s ping),
 * and a hidden tab sends at most ten a second for the server's ping grace (60 s worst case while
 * loading, 30 s in a room), so 12 s of input covers every burst a live socket can still deliver
 * (short of a link that holds only the client's frames for over 12 s while the server's keep
 * reaching it).
 */
const INPUT_BURST_SECONDS = 12;
/**
 * `input`: a token bucket (CONTRACT 4.1). The sustained rate is twice the client's, so the bucket is
 * always full in play and refills after a burst while play goes on; the burst lets a stall's input
 * through at once. A flood is still cut: past the burst at once, or after burst / (r − 120) s at a
 * sustained r above 120 a second. What a burst costs is the decoding of its frames: its simulation
 * is bounded by the cmd queue and the step credit (6.3) like any other input.
 */
export const INPUT_LIMIT = Object.freeze({ rate: 120, windowMs: 1000, burst: TICK_RATE * INPUT_BURST_SECONDS });
/**
 * `contextPing` (CONTRACT 4.1/4.5): a token bucket of one ping per 2 s with a burst of 2, so an
 * honest double-tap lands and a ping flood is held to one every 2 s.
 */
export const PING_LIMIT = Object.freeze({ rate: 1, windowMs: 2000, burst: 2 });
const VIOLATION_WINDOW_MS = 10000;
const VIOLATION_MAX = 5;
/** A client that stops reading is cut off once this much is queued for it. */
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
/** After our close frame the peer has this long to finish the handshake; then the socket is destroyed. */
const CLOSE_GRACE_MS = 1000;
/** A peer closed for abuse is not read any more and is destroyed this soon (long enough for the close frame to leave). */
const ABUSE_GRACE_MS = 250;
const PING_BYTES = 8;

let nextConnectionId = 1;

export class Connection {
  /**
   * @param {import('ws').WebSocket} ws
   * @param {string} [ip] remote address used for per-address limits ('' = exempt)
   * @param {() => number} [clock] ms, the time base of `heartbeat(now)` (tests inject one)
   */
  constructor(ws, ip = '', clock = () => performance.now()) {
    this.ws = ws;
    this.id = nextConnectionId++;
    this.ip = ip;
    this.clock = clock;
    this.name = '';
    /** @type {string|null} */
    this.roomCode = null;
    this.playerId = 0;
    /** Why the server dropped this socket without a close handshake ('' when it did not). */
    this.dropReason = '';
    /**
     * Set by the room: how many unanswered pings in a row this player is
     * allowed. A browser that is loading a map, compiling shaders on its first
     * frames or simply on a slow machine can stop answering for many seconds
     * without being gone; only sockets outside a room keep the short default.
     * @type {(() => number) | null}
     */
    this.pingGrace = null;
    /** Smoothed server-measured round trip in ms. */
    this.rtt = 0;
    /** Snapshot frames sent on this socket: the number of the last one (CONTRACT 4.5). */
    this.snapSeq = 0;
    this.greeted = false;
    /** The portal the first `hello` named (`helloPortal`: 'crazygames' or ''), for the funnel counters only (6.7). */
    this.portal = '';
    /**
     * Who is on this socket (server/accounts, CONTRACT 6.7), bound at `hello`; null = a degraded guest.
     * @type {import('./accounts/index.js').Identity|null}
     */
    this.identity = null;
    /**
     * The DO host's minted degraded-guest token (fps-server GameRoom): set on the first hello and
     * spent by the welcome that carries it. The Node gateway never reads it (its token rides the
     * bindHello extra), so null is harmless on both hosts.
     * @type {string|null}
     */
    this.mintedGuestToken = null;
    /** The account of a valid session cookie on the upgrade request (0 = none). */
    this.sessionProfileId = 0;
    /** The session epoch the upgrade cookie carried (null = no session); rechecked at hello. */
    this.sessionEpoch = null;
    /** This socket's lobby card (accounts.refresh), what roomState shows. @type {any} */
    this.cosmetics = null;
    /**
     * What the rooms know of this socket's skill (CONTRACT 6.7, the Skill typedef), set by
     * accounts.refresh on Node and at hello on the DO host; null = nothing known yet.
     * @type {{rating: number, rd: number, matches: number}|null}
     */
    this.skill = null;
    /** The squad code Quick Play / PLAY AGAIN kept for this session (CONTRACT 6.1); null = none. @type {string|null} */
    this.squad = null;
    /** The last vending purchase on this socket, for an exact retry's cached result (server/modes/zombies.js); null = none yet. @type {object|null} */
    this._vendingCache = null;
    this.createdAt = clock();
    this._limits = {
      input: new TokenBucket(INPUT_LIMIT.rate, INPUT_LIMIT.windowMs, INPUT_LIMIT.burst),
      ping: new TokenBucket(PING_LIMIT.rate, PING_LIMIT.windowMs, PING_LIMIT.burst),
      chat: new SlidingWindow(LIMITS.chat[0], LIMITS.chat[1]),
      voice: new SlidingWindow(VOICE_LIMIT[0], VOICE_LIMIT[1]),
      other: new SlidingWindow(LIMITS.other[0], LIMITS.other[1]),
      control: new SlidingWindow(LIMITS.control[0], LIMITS.control[1]),
    };
    this._violations = new Float64Array(VIOLATION_MAX).fill(-Infinity);
    this._violationHead = 0;
    /**
     * The pings that are out and unanswered, oldest first: the random payload and the send time of each
     * (at most PING_RETENTION, the longest grace a peer may run up, so every ping still out is answerable).
     * @type {{payload: Buffer, sentAt: number}[]}
     */
    this._pings = [];
    this._lastPingAt = this.createdAt;
    this._misses = 0;
    this._closed = false;
    this._closeTimer = null;
    ws.on('close', () => {
      this._closed = true;
      if (this._closeTimer) clearTimeout(this._closeTimer);
      this._closeTimer = null;
    });
  }

  /** True once the server has closed (or is closing) this socket: nothing it still sends is handled. */
  get closed() {
    return this._closed;
  }

  /** @param {string} str an already encoded frame */
  send(str) {
    const ws = this.ws;
    if (ws.readyState !== 1) return;
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      // The peer is not reading: drop it instead of queueing without bound.
      this.dropReason = `not reading (${Math.round(ws.bufferedAmount / 1024)} KB queued)`;
      this.terminate();
      return;
    }
    ws.send(str);
  }

  /** @param {string} type one of S2C @param {object} [fields] */
  sendMsg(type, fields) {
    this.send(encode(type, fields));
  }

  /** @param {string} code one of ERR @param {string} [message] plain English, shown in a toast */
  error(code, message) {
    this.sendMsg(S2C.ERROR, { code, message: message || DEFAULT_MESSAGES[code] || code });
  }

  /**
   * Close with a code the client can read. The closing handshake is not left
   * to the peer's goodwill: whoever does not answer the close frame is
   * destroyed after a short grace, and a peer closed for abuse is not even
   * read any more in the meantime.
   * @param {number} [code] a WS_CLOSE code
   */
  close(code = WS_CLOSE.NORMAL) {
    if (this._closed) return;
    this._closed = true;
    const abuse = code === WS_CLOSE.ABUSE;
    try {
      this.ws.close(code);
      if (abuse) this.ws.pause?.();
    } catch {
      // already closing
    }
    this._closeTimer = setTimeout(() => this.terminate(), abuse ? ABUSE_GRACE_MS : CLOSE_GRACE_MS);
    this._closeTimer.unref?.();
  }

  /** Drop the socket without a closing handshake (dead or hostile peer). */
  terminate() {
    this._closed = true;
    if (this._closeTimer) clearTimeout(this._closeTimer);
    this._closeTimer = null;
    try {
      this.ws.terminate();
    } catch {
      // already gone
    }
  }

  /**
   * True when a message of this class may pass (CONTRACT 4.1).
   * @param {'input'|'ping'|'chat'|'voice'|'other'|'control'} kind @param {number} now ms
   */
  allow(kind, now) {
    return this._limits[kind].allow(now);
  }

  /**
   * Count one abuse violation. The fifth within ten seconds closes the socket
   * with 4008.
   * @param {number} now ms
   * @returns {boolean} true when the socket was closed for abuse
   */
  violation(now) {
    const v = this._violations;
    v[this._violationHead] = now;
    this._violationHead = (this._violationHead + 1) % v.length;
    // The slot the head now points at holds the oldest of the last five.
    if (now - v[this._violationHead] >= VIOLATION_WINDOW_MS) return false;
    this.close(WS_CLOSE.ABUSE);
    return true;
  }

  /**
   * Liveness and RTT (CONTRACT 6.1), driven by the gateway's sweep timer: a
   * protocol-level ping every WS_PING_INTERVAL_MS; WS_PING_MISSES unanswered
   * pings in a row mean the peer is gone. Each ping carries fresh random
   * bytes, so only a peer that really received it can answer it.
   * @param {number} now ms on this connection's clock (performance.now())
   * @returns {boolean} false when the connection is dead and was terminated
   */
  heartbeat(now) {
    if (now - this._lastPingAt < WS_PING_INTERVAL_MS) return true;
    const limit = this.pingGrace ? Math.max(WS_PING_MISSES, this.pingGrace()) : WS_PING_MISSES;
    if (this._misses >= limit) {
      this.dropReason = `${this._misses} pings unanswered`;
      this.terminate();
      return false;
    }
    this._lastPingAt = now;
    this._misses++;
    if (this.ws.readyState !== 1) return true;
    const payload = randomFillSync(Buffer.allocUnsafe(PING_BYTES));
    if (this._pings.length >= PING_RETENTION) this._pings.shift();
    this._pings.push({ payload, sentAt: now });
    try {
      this.ws.ping(payload);
    } catch {
      // socket already gone; the close handler cleans up
    }
    return true;
  }

  /**
   * A pong frame arrived. It counts only as the answer to a ping that is out,
   * and only once: the round trip is measured from when the server sent that
   * ping, never from anything the peer wrote, and a pong nobody asked for
   * neither refreshes liveness nor moves the displayed ping. An answer to an
   * older ping (a link slower than the ping interval) still counts: it settles
   * that ping and every one before it.
   * @param {Buffer} data the pong's payload
   * @returns {boolean} false for an unsolicited pong (the gateway counts it as a control frame)
   */
  pong(data) {
    if (!Buffer.isBuffer(data) || data.length !== PING_BYTES) return false;
    const pings = this._pings;
    let i = pings.length - 1;
    while (i >= 0 && !pings[i].payload.equals(data)) i--;
    if (i < 0) return false;
    const sample = this.clock() - pings[i].sentAt;
    pings.splice(0, i + 1);
    // What is still out was sent after the one just answered: those are the misses so far.
    this._misses = pings.length;
    if (sample >= 0 && sample <= WS_PING_INTERVAL_MS * WS_PING_MISSES) this.rtt = this.rtt === 0 ? sample : this.rtt + (sample - this.rtt) * 0.25;
    return true;
  }
}
