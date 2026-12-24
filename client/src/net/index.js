// ctx.net: the WebSocket, hello / welcome, ping / pong clock sync, the receive
// queue the game module drains, liveness and the reconnect policy
// (CONTRACT 9.2). Everything that is a rule lives in the pure files next to
// this one (clockSync.js, reconnect.js, latencySim.js); this file is the
// socket plumbing around them.

import { EV } from '../../../shared/events.js';
import { PROTOCOL_VERSION, C2S, S2C, HELLO_PORTALS, encode, decode, encodePing, createSnapshotReader } from '../../../shared/protocol.js';
import { BUILD_ID } from '../../../shared/build.js';
import { PING_INTERVAL_MS, WS_CLOSE, SNAPSHOT_RATE } from '../../../shared/constants.js';
import { createClockSync } from './clockSync.js';
import { isFinalClose, backoffDelayMs } from './reconnect.js';
import { createLatencySim, parseLatencyParams } from './latencySim.js';
import { createGuestStore, browserStorage } from './identity.js';
import { socketUrl, readServerMeta } from './endpoint.js';

/** The first pings of a connection are sent quickly so the clock converges before a match starts. */
const PING_BURST = 5;
const PING_BURST_INTERVAL_MS = 200;
/** No welcome this long after the socket was created: give up on this attempt. */
const CONNECT_TIMEOUT_MS = 10000;
/** A ping left this long ago and nothing at all has come back since (pongs take one round trip): the link is dead. */
const SILENCE_TIMEOUT_MS = 9000;
/**
 * The ping timer fired this much later than it was set for: the page was not running (a hidden
 * tab whose timers the browser wakes once a minute, a laptop that slept). Whatever the server
 * sent meanwhile may still be queued behind this very callback, so silence proves nothing yet.
 */
const LATE_WAKE_MS = 2000;
/** The latency simulator and the commands that drive it exist in development builds only: in a shipped build they would be a lag switch. */
const DEV_BUILD = !!(import.meta.env && import.meta.env.DEV);
const ABNORMAL_CLOSE = 1006;
/** "No timestamp" for the liveness bookkeeping (0 is a valid clock reading). */
const NONE = -1;
const OPEN = 1;
/**
 * Snapshot frames the receive queue keeps at most: two seconds at `SNAPSHOT_RATE`. A page that stopped draining
 * (rAF paused in a hidden tab, a stalled thread) has no use for older state — it cannot be drawn, since
 * interpolation only reaches `INTERP_DELAY_MAX_MS` (250 ms) back — and draining minutes of backlog in
 * one frame is an event storm. Snapshot overflow drops the oldest snapshot alone; control frames (everything
 * else queued: economy, errors, spawn swap, vending results, chat) are one-shot and are never evicted for it.
 */
export const MAX_QUEUED_FRAMES = SNAPSHOT_RATE * 2;
/**
 * Control frames are not re-sent by the server, so a snapshot flood must not push them out. They still need a
 * bound of their own against a pathological all-control flood: five snapshot windows (10 s at `SNAPSHOT_RATE`),
 * enough to hold a legitimate stall's burst of chat, results and errors without an unbounded queue or event storm.
 */
export const MAX_QUEUED_CONTROL = MAX_QUEUED_FRAMES * 5;

const realTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

/**
 * @param {object} [options] injection points for tests; the app calls createNet()
 * @param {any} [options.WebSocket] constructor (default: the global one)
 * @param {{protocol:string, host:string, search:string}} [options.location]
 * @param {() => number} [options.now] ms clock (default performance.now)
 * @param {{setTimeout: Function, clearTimeout: Function}} [options.timers]
 * @param {() => number} [options.random]
 * @param {boolean} [options.devTools] enable ?lag= / ?jitter= / ?loss= and `net.lag` / `net.drop` (default: development builds only)
 * @param {{getItem(k: string): string|null, setItem(k: string, v: string): void}|null} [options.storage] where the guest token is kept (default: localStorage; null = memory only)
 */
export function createNet(options = {}) {
  const now = options.now || (() => performance.now());
  const timers = options.timers || realTimers;
  const clock = createClockSync();
  const sim = createLatencySim({ now, setTimer: timers.setTimeout, clearTimer: timers.clearTimeout, random: options.random });
  const guest = createGuestStore(options.storage === undefined ? browserStorage() : options.storage);
  /** Rebuilds this socket's snapshot deltas (CONTRACT 4.5); emptied with every new socket. */
  const snapshots = createSnapshotReader();

  let ctx = null;
  /** @type {WebSocket|null} */
  let ws = null;
  /** @type {'idle'|'connecting'|'open'|'closed'} */
  let status = 'idle';
  const queue = [];
  let head = 0;
  let queuedSnapshots = 0;
  let queuedControl = 0;
  /** watch(): who reads a frame type as it arrives (the app during the boot, 7.1); the frame is still queued. */
  const watchers = [];
  let welcome = null;
  let attempt = 0;
  let intentional = false;
  let retryTimer = null;
  let pingTimer = null;
  let connectTimer = null;
  /** The init MATCH_READY subscription, released on dispose. */
  let matchReadyOff = null;
  let pingsSent = 0;
  /** When the oldest ping that nothing has been received after was sent (NONE = no ping is waiting). */
  let unansweredSince = NONE;
  /** When the ping timer is meant to fire next. */
  let wakeDueAt = NONE;
  const devTools = options.devTools === undefined ? DEV_BUILD : !!options.devTools;
  /** Exact send time of the pings in flight, keyed by the rounded value on the wire. */
  const pingTimes = new Map();
  const statusPayload = { status: 'idle', attempt: 0, intentional: false };
  const counters = { connects: 0, closes: 0, lastCloseCode: 0, sent: 0, received: 0, dropped: 0, undecodable: 0, timeouts: 0 };

  const getLocation = () => options.location || globalThis.location || { protocol: 'http:', host: 'localhost', search: '' };
  const getSocketClass = () => options.WebSocket || globalThis.WebSocket;
  /** A game server the page names (endpoint.js), or '' for the page's own host. */
  const getServer = () => (options.server !== undefined ? options.server : readServerMeta(globalThis.document));

  function setStatus(next) {
    status = next;
    statusPayload.status = next;
    statusPayload.attempt = attempt;
    statusPayload.intentional = intentional;
    ctx?.events.emit(EV.NET_STATUS, statusPayload);
  }

  function clearTimer(id) {
    if (id !== null) timers.clearTimeout(id);
    return null;
  }

  function stopTimers() {
    pingTimer = clearTimer(pingTimer);
    connectTimer = clearTimer(connectTimer);
    retryTimer = clearTimer(retryTimer);
  }

  // ---------------------------------------------------------------- frames ---
  function writeFrame(item) {
    if (item.socket === ws && item.socket.readyState === OPEN) item.socket.send(item.data);
  }

  /** Hand one frame to the socket (through the latency simulator). */
  function transmit(socket, data) {
    counters.sent += 1;
    sim.push(sim.UP, writeFrame, { socket, data });
  }

  function onPong(msg, at) {
    const sentAt = pingTimes.get(msg.clientTime);
    pingTimes.delete(msg.clientTime);
    clock.addSample(sentAt === undefined ? msg.clientTime : sentAt, msg.serverTime, at);
  }

  function clearQueue() {
    queue.length = 0;
    head = 0;
    queuedSnapshots = 0;
    queuedControl = 0;
  }

  /** Drop the oldest queued frame of one kind (`snapshot` true: snapshot, false: control). */
  function dropOldest(snapshot) {
    for (let i = head; i < queue.length; i++) {
      if ((queue[i].t === S2C.SNAPSHOT) === snapshot) {
        queue.splice(i, 1);
        return;
      }
    }
  }

  /** One frame from the server, at the moment the application sees it. */
  function deliver(item) {
    if (item.socket !== ws) return;
    const at = now();
    unansweredSince = NONE;
    counters.received += 1;
    // Text frames are JSON; the snapshot is a binary frame (an ArrayBuffer: binaryType below).
    const msg = decode(item.data, snapshots);
    if (!msg) {
      // No per-frame log (a corrupt or skewed peer would spam it): counted in `net.stats` on demand.
      counters.undecodable += 1;
      return;
    }
    if (msg.t === S2C.PONG) {
      onPong(msg, at);
    } else if (msg.t === S2C.WELCOME) {
      // Stored before the status says open: an open handler may already sign in with it.
      if (typeof msg.guestToken === 'string') guest.set(msg.guestToken);
      welcome = msg;
      attempt = 0;
      connectTimer = clearTimer(connectTimer);
      setStatus('open');
    } else {
      // The interpolation delay is measured from the true arrival, not from the frame that drains the queue.
      if (msg.t === S2C.SNAPSHOT) msg.recvAt = clock.serverNow(at);
      // (A copy: a watcher may unsubscribe as it reads.)
      if (watchers.length) {
        for (const w of watchers.slice()) {
          if (w.type !== msg.t) continue;
          try {
            w.fn(msg);
          } catch (err) {
            ctx?.debug?.reportError('net.watch', err);
          }
        }
      }
      queue.push(msg);
      if (msg.t === S2C.SNAPSHOT) {
        queuedSnapshots += 1;
        if (queuedSnapshots > MAX_QUEUED_FRAMES) {
          // Over the snapshot bound: the oldest snapshot goes (stale state cannot be drawn) and is counted in `net.stats`.
          dropOldest(true);
          queuedSnapshots -= 1;
          counters.dropped += 1;
        }
      } else {
        queuedControl += 1;
        if (queuedControl > MAX_QUEUED_CONTROL) {
          // Only an all-control flood can reach this: the oldest control frame goes and is counted in `net.stats`.
          dropOldest(false);
          queuedControl -= 1;
          counters.dropped += 1;
        }
      }
    }
  }

  // ------------------------------------------------------------------ ping ---
  function sendPing() {
    const socket = ws;
    if (!socket || socket.readyState !== OPEN) return;
    const at = now();
    if (pingTimes.size > 16) pingTimes.clear();
    pingTimes.set(Math.round(at), at);
    pingsSent += 1;
    if (unansweredSince === NONE) unansweredSince = at;
    transmit(socket, encodePing(at));
  }

  /**
   * Liveness is judged by pings that went unanswered while this loop was running on time,
   * never by how long ago something was received when the timer happens to wake up: a timer
   * that fires a minute late on a healthy link must send a ping and wait, not hang up.
   */
  function pingLoop() {
    pingTimer = null;
    const socket = ws;
    if (!socket) return;
    const at = now();
    if (wakeDueAt !== NONE && at - wakeDueAt > LATE_WAKE_MS) unansweredSince = NONE;
    if (status === 'open' && unansweredSince !== NONE && at - unansweredSince >= SILENCE_TIMEOUT_MS + sim.getConfig().lag) {
      counters.timeouts += 1;
      abort(socket);
      return;
    }
    sendPing();
    const wait = pingsSent < PING_BURST ? PING_BURST_INTERVAL_MS : PING_INTERVAL_MS;
    wakeDueAt = at + wait;
    pingTimer = timers.setTimeout(pingLoop, wait);
  }

  // ------------------------------------------------------------- lifecycle ---
  function open(manual) {
    if (status === 'connecting' || status === 'open') return;
    stopTimers();
    if (manual) attempt = 0;
    intentional = false;
    welcome = null;
    clock.reset();
    sim.clear();
    snapshots.reset();
    pingTimes.clear();
    pingsSent = 0;
    unansweredSince = NONE;
    wakeDueAt = NONE;
    const loc = getLocation();
    const url = socketUrl(loc, getServer());
    setStatus('connecting');
    let socket;
    try {
      const Socket = getSocketClass();
      socket = new Socket(url);
    } catch (err) {
      ctx?.debug?.reportError('net', err);
      onClose(ABNORMAL_CLOSE, null);
      return;
    }
    ws = socket;
    // Binary frames as ArrayBuffers, read at once (a Blob would be read asynchronously, out of order).
    socket.binaryType = 'arraybuffer';
    counters.connects += 1;
    socket.onopen = () => {
      if (ws !== socket) return;
      const token = guest.get();
      const hello = { v: PROTOCOL_VERSION, build: BUILD_ID };
      if (token) hello.guest = token;
      // A portal page says so (4.2 `hello.portal`): the server's funnel counts it apart. Only when the
      // game is really framed by that portal (portal.framed): the URL opened on its own and the normal
      // site send nothing.
      const portal = ctx?.portal?.framed ? ctx.portal.name : null;
      if (HELLO_PORTALS.includes(portal)) hello.portal = portal;
      transmit(socket, encode(C2S.HELLO, hello));
      pingLoop();
    };
    socket.onmessage = (e) => {
      if (ws === socket) sim.push(sim.DOWN, deliver, { socket, data: e.data });
    };
    socket.onclose = (e) => onClose(e && typeof e.code === 'number' ? e.code : ABNORMAL_CLOSE, socket);
    socket.onerror = () => {}; // a close event always follows
    // A timer that fires late means the page itself was busy (boot on a slow
    // machine): the open / welcome events may still be queued behind it, so
    // the attempt gets one more period instead of being dropped unseen.
    let extended = false;
    let dueAt = now() + CONNECT_TIMEOUT_MS;
    const onConnectTimeout = () => {
      connectTimer = null;
      if (ws !== socket || status !== 'connecting') return;
      if (!extended && now() - dueAt > LATE_WAKE_MS) {
        extended = true;
        dueAt = now() + CONNECT_TIMEOUT_MS;
        connectTimer = timers.setTimeout(onConnectTimeout, CONNECT_TIMEOUT_MS);
        return;
      }
      counters.timeouts += 1;
      abort(socket);
    };
    connectTimer = timers.setTimeout(onConnectTimeout, CONNECT_TIMEOUT_MS);
  }

  /** Drop a socket that stopped answering and treat it as lost. */
  function abort(socket) {
    detach(socket);
    onClose(ABNORMAL_CLOSE, null);
  }

  function detach(socket) {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    try {
      socket.close();
    } catch {
      // already closed
    }
    if (ws === socket) ws = null;
  }

  function onClose(code, socket) {
    if (socket && ws !== socket) return;
    ws = null;
    stopTimers();
    sim.clear();
    counters.closes += 1;
    counters.lastCloseCode = code;
    const final = isFinalClose(code, intentional);
    // A reconnect follows: what this socket queued goes with it (the server let its room go, 9.2). A final
    // close keeps it: the error said before it (VERSION) is still the game's to read.
    if (!final) clearQueue();
    setStatus('closed');
    if (final) return;
    const wait = backoffDelayMs(attempt);
    attempt += 1;
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      if (status === 'closed') open(false);
    }, wait);
  }

  function disconnect() {
    intentional = true;
    stopTimers();
    sim.clear();
    const socket = ws;
    ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      try {
        socket.close(WS_CLOSE.NORMAL);
      } catch {
        // never opened
      }
    }
    if (status !== 'closed') setStatus('closed');
  }

  function stats() {
    return {
      status,
      attempt,
      ping: Math.round(clock.getPing()),
      bestRtt: Math.round(clock.getBestRtt()),
      jitter: Math.round(clock.getJitter() * 10) / 10,
      offset: Math.round(clock.getOffset()),
      samples: clock.getSampleCount(),
      queued: queue.length - head,
      sim: sim.getConfig(),
      ...counters,
    };
  }

  return {
    init(context) {
      ctx = context;
      const debug = ctx.debug;
      debug?.registerCommand?.('net.stats', stats);
      // The match is loaded: what the page measured while it was busy loading no longer shows as ping (the HUD,
      // grenade prediction), and a burst of pings measures it afresh.
      matchReadyOff = ctx.events?.on?.(EV.MATCH_READY, () => {
        clock.resetPing();
        pingsSent = 0;
      }) || null;
      if (!devTools) return;
      // Development builds only: ?lag= / ?jitter= / ?loss= and the matching commands (see latencySim.js).
      sim.configure(parseLatencyParams(getLocation().search));
      debug?.registerCommand?.('net.lag', (lag = 0, jitter = 0, loss = 0) => {
        sim.configure({ lag, jitter, loss });
        return sim.getConfig();
      });
      debug?.registerCommand?.('net.drop', () => {
        if (ws) abort(ws);
        return status;
      });
    },
    /** No-op while connecting or open. */
    connect() {
      open(true);
    },
    /** Intentional: no overlay, no auto-reconnect. */
    disconnect,
    getStatus: () => status,
    /** @param {string} str an encoded frame @returns {boolean} false when not open */
    send(str) {
      const socket = ws;
      if (!socket || status !== 'open' || socket.readyState !== OPEN) return false;
      transmit(socket, str);
      return true;
    },
    /** Next queued decoded message, or null. */
    poll() {
      if (head >= queue.length) {
        if (head > 0) clearQueue();
        return null;
      }
      const msg = queue[head];
      queue[head++] = null;
      if (msg.t === S2C.SNAPSHOT) queuedSnapshots -= 1;
      else queuedControl -= 1;
      return msg;
    },
    /** The newest snapshot frame this socket rebuilt, for the `ack` of the next input (0 = none: a whole frame comes next). */
    snapshotAck: () => snapshots.ack(),
    getPing: () => clock.getPing(),
    serverNow: () => clock.serverNow(now()),
    /**
     * Private to the game module: the estimated server time at a client timestamp. A frame is
     * drawn for its requestAnimationFrame time, not for the moment its callback happened to run.
     */
    serverTimeAt: (clientMs) => clock.serverNow(clientMs),
    getWelcome: () => welcome,
    /** fn(msg) for each frame of `type` as it arrives, left queued for poll() (the app's boot, CONTRACT 7.1). */
    watch(type, fn) {
      const w = { type, fn };
      watchers.push(w);
      return () => {
        const i = watchers.indexOf(w);
        if (i >= 0) watchers.splice(i, 1);
      };
    },
    /** Private to the game module (sign-in merges this guest): the guest token, or null before the first welcome minted one. */
    getGuestToken: () => guest.get(),
    dispose() {
      matchReadyOff?.();
      matchReadyOff = null;
      disconnect();
    },
  };
}
