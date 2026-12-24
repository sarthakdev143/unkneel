// ctx.net against a fake WebSocket and manual timers (CONTRACT 9.2): hello /
// welcome, the status events, ping / pong, the receive queue, reconnect
// back-off, the closes that are final, liveness and the dev latency simulator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNet, MAX_QUEUED_FRAMES, MAX_QUEUED_CONTROL } from '../client/src/net/index.js';
import { createGuestStore, GUEST_KEY } from '../client/src/net/identity.js';
import { createEventBus, EV } from '../shared/events.js';
import { PROTOCOL_VERSION, S2C, C2S, encode, decode, encodePong, encodeSnapshot, writeSnapshot, encodeEvents } from '../shared/protocol.js';
import { ByteWriter } from '../shared/wire.js';
import { BUILD_ID } from '../shared/build.js';
import { WS_CLOSE, PING_INTERVAL_MS } from '../shared/constants.js';

/** `devTools: 'default'` leaves the option out, as the app does. */
function harness({ search = '', devTools = true, storage, portal } = {}) {
  const t = { now: 0, list: [], next: 1 };
  const timers = {
    setTimeout(fn, ms) {
      const id = t.next++;
      t.list.push({ id, at: t.now + Math.max(0, ms), fn });
      return id;
    },
    clearTimeout(id) {
      t.list = t.list.filter((x) => x.id !== id);
    },
  };
  const advance = (ms) => {
    const end = t.now + ms;
    for (;;) {
      t.list.sort((a, b) => a.at - b.at || a.id - b.id);
      const due = t.list[0];
      if (!due || due.at > end) break;
      t.list.shift();
      // A timer that is overdue (the clock was moved on without running timers) fires late, at the current time.
      t.now = Math.max(t.now, due.at);
      due.fn();
    }
    t.now = end;
  };
  /** The page is not running for `ms`: the clock moves on, no timer fires until the next advance(). */
  const sleep = (ms) => {
    t.now += ms;
  };
  /** @type {any[]} */
  const sockets = [];
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      this.closed = null;
      sockets.push(this);
    }
    send(data) {
      this.sent.push(data);
    }
    close(code) {
      this.closed = code === undefined ? 1005 : code;
      this.readyState = 3;
    }
    // --- test side ---
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
    receive(data) {
      this.onmessage?.({ data });
    }
    drop(code = 1006) {
      this.readyState = 3;
      this.onclose?.({ code });
    }
    messages() {
      return this.sent.map((s) => decode(s));
    }
  }
  const events = createEventBus();
  const statuses = [];
  events.on(EV.NET_STATUS, (p) => statuses.push(`${p.status}:${p.attempt}:${p.intentional}`));
  const errors = [];
  const commands = new Map();
  const options = { WebSocket: FakeSocket, location: { protocol: 'https:', host: 'play.example:8443', search }, now: () => t.now, timers, random: () => 0.5 };
  if (devTools !== 'default') options.devTools = devTools;
  options.storage = storage === undefined ? null : storage;
  const net = createNet(options);
  net.init({ events, debug: { reportError: (s, e) => errors.push(e), registerCommand: (name, fn) => commands.set(name, fn) }, ...(portal !== undefined ? { portal } : {}) });
  const welcome = () => encode(S2C.WELCOME, { v: PROTOCOL_VERSION, build: BUILD_ID, serverTime: 123456, tickRate: 60, snapshotRate: 30, maxPlayers: 12, maps: [{ id: 'testrange', name: 'Test Range', blurb: '' }], defaultMapId: 'testrange' });
  /** Bring the connection to `open`. */
  const establish = () => {
    net.connect();
    const s = sockets[sockets.length - 1];
    s.open();
    s.receive(welcome());
    return s;
  };
  return { net, t, advance, sleep, sockets, statuses, errors, commands, welcome, establish, events };
}

test('net: connect says hello, is open only once welcome arrived, and queues everything else', () => {
  const h = harness();
  assert.equal(h.net.getStatus(), 'idle');
  assert.equal(h.net.send('x'), false);
  h.net.connect();
  h.net.connect(); // no-op while connecting
  assert.equal(h.sockets.length, 1);
  const s = h.sockets[0];
  assert.equal(s.url, 'wss://play.example:8443/ws');
  assert.equal(h.net.getStatus(), 'connecting');
  s.open();
  const first = s.messages();
  assert.deepEqual(first[0], { t: C2S.HELLO, v: PROTOCOL_VERSION, build: BUILD_ID });
  assert.equal(first[1].t, C2S.PING, 'the first ping goes out with the hello');
  assert.equal(h.net.getStatus(), 'connecting', 'socket open is not `open`');
  assert.equal(h.net.send('early'), false, 'send is refused until welcome');
  assert.equal(h.net.getWelcome(), null);
  s.receive(h.welcome());
  assert.equal(h.net.getStatus(), 'open');
  assert.equal(h.net.getWelcome().maps[0].id, 'testrange');
  assert.deepEqual(h.statuses, ['connecting:0:false', 'open:0:false']);
  h.net.connect(); // no-op while open
  assert.equal(h.sockets.length, 1);

  assert.equal(h.net.send(encode(C2S.LEAVE_ROOM)), true);
  assert.equal(s.messages().at(-1).t, C2S.LEAVE_ROOM);
  s.receive(encode(S2C.ERROR, { code: 'ROOM_FULL', message: 'That room is full.' }));
  s.receive('not json');
  s.receive(encode(S2C.KICKED, { reason: 'host' }));
  assert.equal(h.net.poll().code, 'ROOM_FULL');
  assert.equal(h.net.poll().t, S2C.KICKED);
  assert.equal(h.net.poll(), null);
  assert.equal(h.net.poll(), null);
});

test('net: pings burst at first, then once a second; pongs drive the clock and the ping', () => {
  const h = harness();
  assert.equal(h.net.serverNow(), 0, '0 before the first pong');
  const s = h.establish();
  const pings = () => s.messages().filter((m) => m.t === C2S.PING);
  assert.equal(pings().length, 1);
  h.advance(999);
  assert.equal(pings().length, 5, 'a burst of five in the first second');
  h.advance(PING_INTERVAL_MS * 3);
  assert.equal(pings().length, 8, 'then one per PING_INTERVAL_MS');
  // Answer the next ping 30 ms after it left: server clock = client clock + 5000 at the midpoint.
  h.advance(PING_INTERVAL_MS - 199);
  const sentAt = pings().at(-1).clientTime;
  assert.equal(sentAt, h.t.now, 'a ping just left');
  h.advance(30);
  s.receive(encodePong(sentAt, sentAt + 15 + 5000));
  assert.ok(Math.abs(h.net.getPing() - (h.t.now - sentAt)) < 1.01);
  assert.ok(Math.abs(h.net.serverNow() - (h.t.now + 5000)) < 1.01, `server time follows (${h.net.serverNow()} vs ${h.t.now + 5000})`);
  h.advance(500);
  assert.ok(Math.abs(h.net.serverNow() - (h.t.now + 5000)) < 1.01, 'and keeps running between pongs');
  assert.ok(Math.abs(h.net.serverTimeAt(h.t.now - 12) - (h.net.serverNow() - 12)) < 1e-6, 'a frame timestamp maps onto the same clock');
});

test('net: an unintentional close retries with back-off 1, 2, 4, 8, 8 s', () => {
  const h = harness();
  const s = h.establish();
  s.drop(1006);
  assert.equal(h.net.getStatus(), 'closed');
  assert.equal(h.net.send('x'), false);
  const waits = [1000, 2000, 4000, 8000, 8000];
  for (let i = 0; i < waits.length; i++) {
    h.advance(waits[i] - 1);
    assert.equal(h.sockets.length, i + 1, `no attempt before ${waits[i]} ms`);
    h.advance(1);
    assert.equal(h.sockets.length, i + 2, `attempt ${i + 1} after ${waits[i]} ms`);
    assert.equal(h.net.getStatus(), 'connecting');
    h.sockets.at(-1).drop(1006);
  }
  assert.deepEqual(h.statuses.slice(2, 8), ['closed:0:false', 'connecting:1:false', 'closed:1:false', 'connecting:2:false', 'closed:2:false', 'connecting:3:false']);
  // A successful welcome resets the attempt counter.
  h.advance(8000);
  const again = h.sockets.at(-1);
  again.open();
  again.receive(h.welcome());
  assert.equal(h.statuses.at(-1), 'open:0:false');
  again.drop(WS_CLOSE.SHUTDOWN);
  h.advance(1000);
  assert.equal(h.net.getStatus(), 'connecting', 'a restarting server is retried from 1 s again');
});

for (const [name, code] of [['VERSION (4001)', WS_CLOSE.VERSION], ['ABUSE (4008)', WS_CLOSE.ABUSE]]) {
  test(`net: no reconnect after close ${name}`, () => {
    const h = harness();
    const s = h.establish();
    s.receive(encode(S2C.ERROR, { code: 'VERSION', message: 'Client and server builds differ. Reload the page.' }));
    s.drop(code);
    assert.equal(h.net.getStatus(), 'closed');
    assert.equal(h.statuses.filter((x) => x.startsWith('closed')).length, 1, 'closed is announced once');
    assert.equal(h.statuses.at(-1), 'closed:0:false', 'not intentional: the app shows the overlay');
    h.advance(60000);
    assert.equal(h.sockets.length, 1, 'stays closed');
    assert.equal(h.net.poll().code, 'VERSION', 'what arrived before the close is still delivered to the game');
    // Only an explicit connect() tries again.
    h.net.connect();
    assert.equal(h.sockets.length, 2);
    assert.equal(h.net.getStatus(), 'connecting');
  });
}

test('net: disconnect() is intentional, final, and closes the socket normally', () => {
  const h = harness();
  const s = h.establish();
  h.net.disconnect();
  assert.equal(s.closed, WS_CLOSE.NORMAL);
  assert.equal(h.net.getStatus(), 'closed');
  assert.equal(h.statuses.at(-1), 'closed:0:true');
  h.advance(60000);
  assert.equal(h.sockets.length, 1);
  assert.equal(h.t.list.length, 0, 'no timer is left armed');
  s.receive(encode(S2C.KICKED, { reason: 'host' }));
  assert.equal(h.net.poll(), null, 'a detached socket delivers nothing');
});

test('net: a manual connect() during the back-off starts over at once', () => {
  const h = harness();
  const s = h.establish();
  s.drop(1006);
  h.advance(1000);
  h.sockets.at(-1).drop(1006); // attempt 1 failed; next retry in 2 s
  h.net.connect();
  assert.equal(h.sockets.length, 3);
  assert.equal(h.statuses.at(-1), 'connecting:0:false', 'the attempt counter starts over');
  h.advance(5000);
  assert.equal(h.sockets.length, 3, 'the pending retry was cancelled');
});

test('net: liveness: no welcome for 10 s, or silence while open, counts as a lost connection', () => {
  const h = harness();
  h.net.connect();
  h.sockets[0].open();
  h.advance(9999);
  assert.equal(h.net.getStatus(), 'connecting');
  h.advance(1);
  assert.equal(h.net.getStatus(), 'closed', 'connect timeout');
  assert.equal(h.sockets[0].readyState, 3, 'the dead socket was closed');
  h.advance(1000);
  const s = h.sockets.at(-1);
  s.open();
  s.receive(h.welcome());
  assert.equal(h.net.getStatus(), 'open');
  // Pongs keep it alive...
  for (let i = 0; i < 12; i++) {
    h.advance(1000);
    s.receive(encodePong(0, 1));
  }
  assert.equal(h.net.getStatus(), 'open');
  // ...and without any frame it is dropped and retried.
  h.advance(11000);
  assert.notEqual(h.sockets.at(-1), s, 'a new attempt was made');
  assert.ok(h.statuses.includes('closed:0:false'));
});

/** Answer every ping the socket has sent and not yet had answered. */
function answerPings(h, s, state) {
  const pings = s.messages().filter((m) => m.t === C2S.PING);
  for (; state.answered < pings.length; state.answered++) s.receive(encodePong(pings[state.answered].clientTime, pings[state.answered].clientTime + 5000));
}

test('net: liveness: a ping timer that wakes up late on a healthy link sends a ping and waits; it never hangs up', () => {
  const h = harness();
  const s = h.establish();
  const state = { answered: 0 };
  for (let i = 0; i < 8; i++) {
    h.advance(1000);
    answerPings(h, s, state);
  }
  assert.equal(h.net.getStatus(), 'open');
  // A hidden tab: the browser wakes the chained timer once a minute. The server answers every ping at once.
  for (let minute = 0; minute < 5; minute++) {
    h.sleep(60000);
    h.advance(0);
    assert.equal(h.net.getStatus(), 'open', `still open after ${minute + 1} throttled minute(s)`);
    answerPings(h, s, state);
  }
  // A suspended laptop: the pong to the last ping is still queued behind the timer that wakes first.
  h.advance(1000);
  h.sleep(45000);
  h.advance(0);
  assert.equal(h.net.getStatus(), 'open', 'silence measured across a sleep proves nothing');
  answerPings(h, s, state);
  for (let i = 0; i < 12; i++) {
    h.advance(1000);
    answerPings(h, s, state);
  }
  assert.equal(h.net.getStatus(), 'open');
  assert.equal(h.sockets.length, 1, 'one socket all along');
  assert.equal(h.commands.get('net.stats')().timeouts, 0);

  // A link that really is dead is still found: nine seconds of pings on time with nothing coming back.
  h.advance(8999);
  assert.equal(h.net.getStatus(), 'open');
  h.advance(1001);
  assert.equal(h.net.getStatus(), 'closed');
  assert.equal(s.readyState, 3, 'the dead socket was closed by the client');
  assert.equal(h.commands.get('net.stats')().timeouts, 1);

  // Dead while the tab is throttled: undecided as long as the timer only wakes once a minute, found as soon as it runs on time.
  h.advance(1000);
  const again = h.sockets.at(-1);
  again.open();
  again.receive(h.welcome());
  for (let minute = 0; minute < 3; minute++) {
    h.sleep(60000);
    h.advance(0);
  }
  assert.equal(h.net.getStatus(), 'open');
  h.advance(10000);
  assert.equal(h.net.getStatus(), 'closed');
});

test('net: the latency simulator and its commands exist in development builds only', () => {
  // What a shipped build does: createNet() without the dev switch (no import.meta.env.DEV under Node either).
  const shipped = harness({ search: '?lag=1500&jitter=200&loss=20', devTools: 'default' });
  assert.deepEqual([...shipped.commands.keys()], ['net.stats'], 'no net.lag, no net.drop');
  assert.deepEqual(shipped.commands.get('net.stats')().sim, { lag: 0, jitter: 0, loss: 0 }, '?lag= is ignored');
  shipped.net.connect();
  shipped.sockets[0].open();
  assert.equal(shipped.sockets[0].messages()[0].t, C2S.HELLO, 'frames leave at once');
  shipped.sockets[0].receive(shipped.welcome());
  assert.equal(shipped.net.getStatus(), 'open');
  const dev = harness({ search: '?lag=80' });
  assert.deepEqual([...dev.commands.keys()].sort(), ['net.drop', 'net.lag', 'net.stats']);
  assert.equal(dev.commands.get('net.stats')().sim.lag, 80);
});

test('net: a socket rebuilds its snapshot deltas and acknowledges the newest; a new socket starts from nothing', () => {
  const h = harness();
  const s = h.establish();
  assert.equal(h.net.snapshotAck(), 0, 'nothing rebuilt yet: the next frame comes whole');
  const w = new ByteWriter();
  const frame = (seq, base, x) => {
    const cur = { seq, tick: seq * 2, time: 1000 + seq * 33, ack: 0, phase: 2, timeLeft: 0, scoreA: 0, scoreB: 0, fresh: false, self: null,
      players: [7, 1, x, 0, 0, 0, 0, 0, 100, 0], skip: -1, projectiles: [], smokes: [], scores: [] };
    w.reset();
    writeSnapshot(w, cur, base, encodeEvents([], cur.tick));
    return { cur, bytes: w.toBytes() };
  };
  const one = frame(1, null, 100);
  s.receive(one.bytes.buffer);
  assert.equal(h.net.poll().snap.players[0].x, 1);
  assert.equal(h.net.snapshotAck(), 1);
  const two = frame(2, one.cur, 250);
  s.receive(two.bytes.buffer);
  assert.equal(h.net.poll().snap.players[0].x, 2.5, 'a delta against the frame acknowledged');
  assert.equal(h.net.snapshotAck(), 2);
  // The socket drops; on the next one the old frames mean nothing.
  s.drop();
  h.advance(5000);
  const s2 = h.sockets.at(-1);
  assert.notEqual(s2, s);
  s2.open();
  s2.receive(h.welcome());
  assert.equal(h.net.snapshotAck(), 0, 'a new socket acknowledges nothing');
  s2.receive(frame(3, two.cur, 400).bytes.buffer);
  assert.equal(h.net.poll(), null, 'a delta against the frames of the old socket is refused');
  s2.receive(frame(1, null, 400).bytes.buffer);
  assert.equal(h.net.poll().snap.players[0].x, 4);
});

/** A full snapshot frame (no delta base), numbered by tick. */
function snapshotFrame(tick) {
  return encodeSnapshot({ tick, time: 1000 + tick * 33, ack: 0, phase: 2, timeLeft: 0, teamScores: [0, 0], self: null, players: [], projectiles: [], smokes: [], events: [] }, tick).buffer;
}

test('net: the receive queue is bounded; a flood of snapshots keeps the newest and counts the ones it dropped', () => {
  const h = harness();
  const s = h.establish();
  // A page that stopped draining (rAF paused in a hidden tab, a stalled main thread): frames pile up.
  const N = 300;
  for (let i = 1; i <= N; i++) s.receive(snapshotFrame(i));
  const st = h.commands.get('net.stats')();
  assert.equal(st.queued, MAX_QUEUED_FRAMES, 'the queue stops at its bound');
  assert.equal(st.dropped, N - MAX_QUEUED_FRAMES, 'every frame dropped is counted');
  const ticks = [];
  for (let msg = h.net.poll(); msg; msg = h.net.poll()) ticks.push(msg.snap.tick);
  assert.equal(ticks.length, MAX_QUEUED_FRAMES, 'the drain is bounded too: one frame never fires a storm');
  assert.equal(ticks[0], N - MAX_QUEUED_FRAMES + 1, 'the oldest snapshots are the ones dropped');
  assert.equal(ticks.at(-1), N, 'the newest frame survived');
  // Once drained, the queue fills again from nothing: the bound costs no slot.
  s.receive(encode(S2C.ERROR, { code: 'after', message: 'one' }));
  assert.equal(h.net.poll().code, 'after');
  assert.equal(h.commands.get('net.stats')().queued, 0);
});

test('net: a stall past the queue bound drops stale snapshots, never a control frame (economy, error)', () => {
  const h = harness();
  const s = h.establish();
  // A >2 s stall (SwiftShader CI, an HD 4000, a hidden tab): 90 snapshots and, between them, the two frames
  // the server will not send again.
  h.sleep(2500);
  const control = [];
  for (let i = 1; i <= 90; i++) {
    s.receive(snapshotFrame(i));
    if (i === 10) {
      s.receive(encode(S2C.ECONOMY, { cash: 900, spent: 0 }));
      control.push(S2C.ECONOMY);
    }
    if (i === 50) {
      s.receive(encode(S2C.ERROR, { code: 'BUY', message: 'out of range' }));
      control.push(S2C.ERROR);
    }
  }
  const st = h.commands.get('net.stats')();
  assert.equal(st.queued, MAX_QUEUED_FRAMES + 2, 'the snapshots were trimmed to their bound; both control frames stayed');
  assert.equal(st.dropped, 90 - MAX_QUEUED_FRAMES, 'only snapshots were dropped');
  const drained = [];
  for (let msg = h.net.poll(); msg; msg = h.net.poll()) drained.push(msg);
  assert.deepEqual(drained.filter((m) => m.t !== S2C.SNAPSHOT).map((m) => m.t), control, 'both control frames survived, in order');
  const snaps = drained.filter((m) => m.t === S2C.SNAPSHOT);
  assert.equal(snaps.length, MAX_QUEUED_FRAMES);
  assert.equal(snaps[0].snap.tick, 90 - MAX_QUEUED_FRAMES + 1, 'the stale head went first');
  assert.equal(snaps.at(-1).snap.tick, 90);
});

test('net: control frames have their own, much larger bound: an all-control flood drops its own oldest', () => {
  const h = harness();
  const s = h.establish();
  const N = 400;
  for (let i = 0; i < N; i++) s.receive(encode(S2C.ERROR, { code: `E${i}`, message: 'flood' }));
  const st = h.commands.get('net.stats')();
  assert.equal(st.queued, MAX_QUEUED_CONTROL, 'control frames stop at their own bound');
  assert.equal(st.dropped, N - MAX_QUEUED_CONTROL, 'every frame dropped is counted');
  const codes = [];
  for (let msg = h.net.poll(); msg; msg = h.net.poll()) codes.push(msg.code);
  assert.equal(codes[0], `E${N - MAX_QUEUED_CONTROL}`, 'the oldest control frames are the ones dropped');
  assert.equal(codes.at(-1), `E${N - 1}`);
  // The other direction: a control flood never pushes a snapshot out either.
  for (let i = 1; i <= MAX_QUEUED_FRAMES; i++) s.receive(snapshotFrame(i));
  for (let i = 0; i < N; i++) s.receive(encode(S2C.ERROR, { code: `F${i}`, message: 'flood' }));
  const kinds = [];
  for (let msg = h.net.poll(); msg; msg = h.net.poll()) kinds.push(msg.t);
  assert.equal(kinds.filter((t) => t === S2C.SNAPSHOT).length, MAX_QUEUED_FRAMES, 'every snapshot queued survived');
  assert.equal(kinds.filter((t) => t === S2C.ERROR).length, MAX_QUEUED_CONTROL);
});

test('net: undecodable frames are counted in net.stats and never queued; valid frames do not increment it', () => {
  const h = harness();
  const s = h.establish();
  const stats = () => h.commands.get('net.stats')();
  assert.equal(stats().undecodable, 0, 'nothing undecodable yet (the welcome decoded)');
  s.receive(encode(S2C.ERROR, { code: 'ok', message: 'valid' }));
  s.receive(snapshotFrame(7));
  assert.equal(stats().undecodable, 0, 'valid frames do not increment it');
  // Three frames `decode` rejects: bad JSON text, and a JSON array with an unknown hot code.
  s.receive('not json');
  s.receive('{{{not json');
  s.receive('[99]');
  assert.equal(stats().undecodable, 3, 'every undecodable frame is counted');
  assert.equal(stats().dropped, 0, 'a decode failure is not a queue eviction');
  assert.equal(h.net.poll().code, 'ok', 'the valid control frame is still queued, in order');
  assert.equal(h.net.poll().snap.tick, 7, 'the valid snapshot is still queued behind it');
  assert.equal(h.net.poll(), null, 'no undecodable frame was queued');
});

test('net: snapshots are stamped with their arrival time; a socket that fails to construct retries', () => {
  const h = harness();
  const s = h.establish();
  const ping = s.messages().find((m) => m.t === C2S.PING);
  s.receive(encodePong(ping.clientTime, 70000));
  h.advance(40);
  assert.equal(s.binaryType, 'arraybuffer', 'binary frames arrive as ArrayBuffers, synchronously');
  s.receive(encodeSnapshot({ tick: 10, time: 70030, ack: 0, phase: 2, timeLeft: 0, teamScores: [0, 0], self: null, players: [], projectiles: [], smokes: [], events: [], scores: null }).buffer);
  const msg = h.net.poll();
  assert.equal(msg.t, S2C.SNAPSHOT);
  assert.ok(Math.abs(msg.recvAt - h.net.serverNow()) < 1e-6, 'recvAt is the estimated server time of arrival');

  const events = createEventBus();
  const seen = [];
  events.on(EV.NET_STATUS, (p) => seen.push(p.status));
  class Broken {
    constructor() {
      throw new Error('blocked');
    }
  }
  const errors = [];
  const net = createNet({ WebSocket: Broken, location: { protocol: 'http:', host: 'x', search: '' }, now: () => 0, timers: { setTimeout: () => 1, clearTimeout() {} } });
  net.init({ events, debug: { reportError: (src, e) => errors.push(e), registerCommand() {} } });
  net.connect();
  assert.deepEqual(seen, ['connecting', 'closed']);
  assert.equal(errors.length, 1);
});

test('net: ?lag= delays both directions and is measured as ping', () => {
  const h = harness({ search: '?lag=100&jitter=0' });
  assert.deepEqual(h.commands.get('net.stats')().sim, { lag: 100, jitter: 0, loss: 0 });
  h.net.connect();
  const s = h.sockets[0];
  s.open();
  assert.equal(s.sent.length, 0, 'the hello is still on its way');
  h.advance(50);
  assert.equal(s.messages()[0].t, C2S.HELLO);
  s.receive(h.welcome());
  assert.equal(h.net.getStatus(), 'connecting', 'the welcome is still on its way');
  h.advance(50);
  assert.equal(h.net.getStatus(), 'open');
  // Pings answered instantly by the server still take the simulated round trip.
  let answered = s.messages().filter((m) => m.t === C2S.PING).length;
  for (let i = 0; i < 400; i++) {
    h.advance(10);
    const pings = s.messages().filter((m) => m.t === C2S.PING);
    for (; answered < pings.length; answered++) s.receive(encodePong(pings[answered].clientTime, pings[answered].clientTime + 50 + 9000));
  }
  assert.ok(Math.abs(h.net.getPing() - 100) < 1.5, `measured ${h.net.getPing()}`);
  assert.ok(Math.abs(h.net.serverNow() - (h.t.now + 9000)) < 1.5, 'and the clock is centred on the round trip');
  // The dev command changes it at run time.
  assert.deepEqual(h.commands.get('net.lag')(0, 0, 0), { lag: 0, jitter: 0, loss: 0 });
});

/** A storage double: getItem / setItem over a Map, optionally throwing on every call. */
function fakeStorage(initial = {}, { throws = false } = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(k) {
      if (throws) throw new Error('SecurityError');
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (throws) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
  };
}

test('net: hello carries the stored guest token; a welcome with guestToken stores it before NET_STATUS open', () => {
  const storage = fakeStorage({ [GUEST_KEY]: 'g.old.token' });
  const h = harness({ storage });
  const seenAtOpen = [];
  h.events.on(EV.NET_STATUS, (p) => {
    if (p.status === 'open') seenAtOpen.push(storage.map.get(GUEST_KEY), h.net.getGuestToken());
  });
  h.net.connect();
  const s = h.sockets[0];
  s.open();
  assert.deepEqual(s.messages()[0], { t: C2S.HELLO, v: PROTOCOL_VERSION, build: BUILD_ID, guest: 'g.old.token' });
  const w = JSON.parse(h.welcome());
  s.receive(JSON.stringify({ ...w, guestToken: 'g.new.token' }));
  assert.deepEqual(seenAtOpen, ['g.new.token', 'g.new.token'], 'stored and readable in the open handler');
  // A welcome without a token (the stored one was valid) keeps what is stored.
  s.drop(1006);
  h.advance(1000);
  const s2 = h.sockets[1];
  s2.open();
  assert.equal(s2.messages()[0].guest, 'g.new.token');
  s2.receive(h.welcome());
  assert.equal(h.net.getGuestToken(), 'g.new.token');
  assert.equal(storage.map.get(GUEST_KEY), 'g.new.token');
});

test('net: a CrazyGames or Poki page says so in every hello (portal: crazygames / poki, for the funnel split on the server); an unframed portal URL and the normal site say nothing', () => {
  const cg = harness({ portal: { name: 'crazygames', framed: true } });
  cg.net.connect();
  cg.sockets[0].open();
  assert.deepEqual(cg.sockets[0].messages()[0], { t: C2S.HELLO, v: PROTOCOL_VERSION, build: BUILD_ID, portal: 'crazygames' });
  cg.sockets[0].drop(1006);
  cg.advance(1000);
  cg.sockets[1].open();
  assert.equal(cg.sockets[1].messages()[0].portal, 'crazygames', 'a reconnect says it again');
  const pk = harness({ portal: { name: 'poki', framed: true } });
  pk.net.connect();
  pk.sockets[0].open();
  assert.deepEqual(pk.sockets[0].messages()[0], { t: C2S.HELLO, v: PROTOCOL_VERSION, build: BUILD_ID, portal: 'poki' });
  // A portal URL opened on its own (not framed by that portal) is not counted as that portal.
  for (const portal of [{ name: 'crazygames', framed: false }, { name: 'crazygames' }, { name: 'poki', framed: false }, { name: 'poki' }, { name: null }, null]) {
    const h = harness({ portal });
    h.net.connect();
    h.sockets[0].open();
    assert.deepEqual(h.sockets[0].messages()[0], { t: C2S.HELLO, v: PROTOCOL_VERSION, build: BUILD_ID }, JSON.stringify(portal));
  }
});

test('net: a storage that throws is ignored: the first hello has no guest, the minted token is kept in memory, the reconnect hello carries it, and getGuestToken returns it', () => {
  const h = harness({ storage: fakeStorage({}, { throws: true }) });
  assert.equal(h.net.getGuestToken(), null);
  h.net.connect();
  const s = h.sockets[0];
  s.open();
  assert.deepEqual(s.messages()[0], { t: C2S.HELLO, v: PROTOCOL_VERSION, build: BUILD_ID }, 'no guest field at all');
  s.receive(JSON.stringify({ ...JSON.parse(h.welcome()), guestToken: 'g.minted' }));
  assert.equal(h.net.getStatus(), 'open');
  assert.equal(h.net.getGuestToken(), 'g.minted');
  s.drop(1006);
  h.advance(1000);
  h.sockets[1].open();
  assert.equal(h.sockets[1].messages()[0].guest, 'g.minted');
  assert.equal(h.errors.length, 0);
});

test('identity: the guest store keeps an in-memory copy, reads storage first, and survives a missing storage', () => {
  const kept = fakeStorage({ [GUEST_KEY]: 'g.saved' });
  assert.equal(createGuestStore(kept).get(), 'g.saved');
  const none = createGuestStore(null);
  assert.equal(none.get(), null);
  none.set('g.one');
  assert.equal(none.get(), 'g.one');
  const s = fakeStorage();
  const store = createGuestStore(s);
  store.set('g.two');
  assert.equal(s.map.get(GUEST_KEY), 'g.two');
  assert.equal(GUEST_KEY, 'unkneel.guest');
});

test('net: watch(type, fn) sees each frame of its type as it arrives and leaves it queued for poll(); unsubscribed, it sees nothing more; a fn that throws is reported, the frame still queued', () => {
  const h = harness();
  const s = h.establish();
  const seen = [];
  const off = h.net.watch(S2C.MATCH_START, (msg) => seen.push(msg.match.mapId));
  h.net.watch(S2C.PROFILE, () => {
    throw new Error('a broken watcher');
  });
  s.receive(encode(S2C.ROOM_STATE, { room: { code: 'ABCDE' }, you: 1 }));
  s.receive(encode(S2C.MATCH_START, { match: { matchId: 1, mapId: 'sandhaven' } }));
  s.receive(encode(S2C.PROFILE, { profile: { name: 'Vik' } }));
  assert.deepEqual(seen, ['sandhaven'], 'as it arrives: nothing has polled yet');
  assert.equal(h.errors.length, 1, 'reported');
  assert.deepEqual([h.net.poll().t, h.net.poll().t, h.net.poll().t, h.net.poll()], [S2C.ROOM_STATE, S2C.MATCH_START, S2C.PROFILE, null], 'every frame still queued, in order');
  off();
  s.receive(encode(S2C.MATCH_START, { match: { matchId: 2, mapId: 'railyard' } }));
  assert.deepEqual(seen, ['sandhaven']);
  assert.equal(h.net.poll().match.mapId, 'railyard');
});

test('net: the frames of a socket lost without a final close go with it (its rooms are gone on the server); a final close keeps them for the game', () => {
  const h = harness();
  const s = h.establish();
  s.receive(encode(S2C.ROOM_STATE, { room: { code: 'ABCDE' }, you: 1 }));
  s.receive(encode(S2C.MATCH_START, { match: { matchId: 1, mapId: 'drydock' } }));
  s.drop(1006);
  assert.equal(h.net.poll(), null, 'nobody drains a room the server let go with the socket');
  h.advance(1000);
  const s2 = h.sockets.at(-1);
  s2.open();
  s2.receive(h.welcome());
  s2.receive(encode(S2C.ROOM_STATE, { room: { code: 'FGHJK' }, you: 1 }));
  assert.equal(h.net.poll().room.code, 'FGHJK', 'the next socket\'s own frames');
  s2.receive(encode(S2C.ERROR, { code: 'VERSION', message: 'Reload.' }));
  s2.drop(WS_CLOSE.VERSION);
  assert.equal(h.net.poll().code, 'VERSION', 'a final close keeps what came before it');
});

test('net: MATCH_READY starts the shown ping over from the best round trip (pongs handled late while the match loaded are dropped from it), and the pings burst again', () => {
  const h = harness();
  const s = h.establish();
  const pings = () => s.messages().filter((m) => m.t === C2S.PING);
  // Pongs answered at once on the wire, handled late by a busy page: 1 ms best, 400 ms typical.
  for (const late of [1, 400, 420, 380, 410]) {
    const sentAt = pings().at(-1).clientTime;
    h.sleep(late);
    s.receive(encodePong(sentAt, sentAt + 5000));
    h.advance(250);
  }
  assert.ok(h.net.getPing() >= 380, `inflated: ${h.net.getPing()}`);
  h.advance(PING_INTERVAL_MS * 2);
  const before = pings().length;
  h.events.emit(EV.MATCH_READY, { match: {}, mapDef: {} });
  assert.equal(h.net.getPing(), 1, 'the best round trip seen');
  assert.equal(h.commands.get('net.stats')().jitter, 0);
  h.advance(PING_INTERVAL_MS + 600);
  assert.ok(pings().length - before >= 3, `a burst again: ${pings().length - before}`);
});

test('net: dispose drops the MATCH_READY subscription init made (CONTRACT 7.3)', () => {
  const h = harness();
  assert.equal(h.events.listenerCount(EV.MATCH_READY), 1, 'init subscribed for the ping reset');
  h.net.dispose();
  assert.equal(h.events.listenerCount(EV.MATCH_READY), 0, 'dispose unsubscribes');
  assert.equal(h.net.getStatus(), 'closed');
  h.net.dispose();
  assert.equal(h.events.listenerCount(EV.MATCH_READY), 0, 'a second dispose changes nothing');
});
