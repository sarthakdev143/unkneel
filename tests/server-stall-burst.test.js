// A stalled link must never get an honest player cut off for flooding (CONTRACT 4.1).
//
// The public server sits on a laptop on Wi-Fi behind a tunnel that stalls 120-730 ms about once a
// minute and 1.3-2.6 s now and then, and a busy laptop stalls the server's own event loop (1.7 s
// seen while a browser loaded a map). Either way the client keeps sending its 60 input messages a
// second, and when the link (or the loop) wakes up they all reach the rate limit at the same
// moment. Every timeline below comes from the real client: the game module's input messages at
// the frame rate the page runs at, the net module's pings and the moment it gives a silent link
// up. The stall then compresses arrival times the way a tunnel or a stalled server loop does, and
// the server's real `Connection` judges them exactly as the gateway does
// (`allow(kind, now)`, else `violation(now)`).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Connection, INPUT_LIMIT } from '../server/connection.js';
import { createGame } from '../client/src/game/index.js';
import { connectClient } from '../client/src/game/dev/harness.js';
import { createNet } from '../client/src/net/index.js';
import { createEventBus } from '../shared/events.js';
import { C2S, S2C, encode, encodePong, decode } from '../shared/protocol.js';
import { PROTOCOL_VERSION, TICK_RATE, MAX_STEPS_PER_FRAME } from '../shared/constants.js';
import { BUILD_ID } from '../shared/build.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';

const sim = simStatus();
const needSim = sim.all ? false : `shared/sim placeholder: ${sim.placeholders.join(', ')}`;

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

/** @typedef {{at: number, kind: 'input'|'chat'|'other', cmds?: number}} Send */

/**
 * When the real game module sends its input messages, frame after frame (ms after the first frame).
 * @param {number[]} frames the gap before each frame, ms
 * @returns {Send[]}
 */
function inputTimeline(frames) {
  const c = connectClient({ createGame, world, mapDef, settleFrames: 30 });
  const sends = [];
  const send = c.link.net.send;
  const t0 = c.link.now();
  c.link.net.send = (str) => {
    const msg = decode(str);
    const input = !!msg && msg.t === C2S.INPUT;
    sends.push({ at: c.link.now() - t0, kind: input ? 'input' : 'other', cmds: input ? msg.cmds.length : 0 });
    return send(str);
  };
  for (const ms of frames) c.run(1, 1, ms);
  return sends;
}

const every = (ms, totalMs) => Array.from({ length: Math.round(totalMs / ms) }, () => ms);

/**
 * When the real net module sends its pings over `totalMs`, with every ping answered at once
 * except during the silence that starts at `silentFrom` (ms after the first second of the
 * connection). `gaveUpAt` is when the client itself drops the silent socket (null = it did not).
 */
function pingTimeline(totalMs, silentFrom = Infinity) {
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
  /** @type {any} */
  let socket = null;
  class FakeSocket {
    constructor() {
      this.readyState = 0;
      this.sent = [];
      socket = socket || this;
    }
    send(data) {
      this.sent.push({ at: t.now, msg: decode(data) });
    }
    close() {
      this.readyState = 3;
    }
  }
  const net = createNet({ WebSocket: FakeSocket, location: { protocol: 'https:', host: 'play.example', search: '' }, now: () => t.now, timers, random: () => 0.5, devTools: false, storage: null });
  net.init({ events: createEventBus(), debug: { reportError() {}, registerCommand() {} } });
  net.connect();
  socket.readyState = 1;
  socket.onopen();
  socket.onmessage({ data: encode(S2C.WELCOME, { v: PROTOCOL_VERSION, build: BUILD_ID, serverTime: 1, tickRate: 60, snapshotRate: 30, maxPlayers: 12, maps: [], defaultMapId: 'testrange' }) });
  const start = 1000;
  let answered = 0;
  let gaveUpAt = null;
  for (let at = 0; at <= start + totalMs; at += 10) {
    for (;;) {
      t.list.sort((a, b) => a.at - b.at || a.id - b.id);
      const due = t.list[0];
      if (!due || due.at > at) break;
      t.list.shift();
      t.now = due.at;
      due.fn();
    }
    t.now = at;
    if (gaveUpAt === null && socket.readyState === 3) gaveUpAt = at - start;
    if (at - start < silentFrom) {
      for (; answered < socket.sent.length; answered++) {
        const m = socket.sent[answered].msg;
        if (m && m.t === C2S.PING) socket.onmessage({ data: encodePong(m.clientTime, 1) });
      }
    }
  }
  const pings = socket.sent.filter((s) => s.msg && s.msg.t === C2S.PING && s.at >= start).map((s) => ({ at: s.at - start, kind: /** @type {const} */ ('other') }));
  return { pings, gaveUpAt };
}

/**
 * The link (or the server's loop) stalls: whatever was sent while it lasted arrives together when it ends.
 * @param {Send[]} sends @param {Array<[number, number]>} stalls [start ms, length ms]
 */
function deliver(sends, stalls) {
  const out = sends.map((s) => {
    let at = s.at;
    for (const [from, ms] of stalls) if (at >= from && at < from + ms) at = from + ms;
    return { ...s, at };
  });
  return out.sort((a, b) => a.at - b.at);
}

/** The server's verdict on these arrivals: what the gateway does with each message. */
function judge(arrivals) {
  const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send() {}, close() {}, terminate() {}, ping() {}, pause() {} });
  const conn = new Connection(/** @type {any} */ (ws));
  const T0 = 50000;
  let refused = 0;
  let closedAt = null;
  let burst = 0;
  for (let i = 0, run = 0; i < arrivals.length; i++) {
    const a = arrivals[i];
    run = i > 0 && arrivals[i - 1].at === a.at ? run + 1 : 1;
    if (a.kind === 'input') burst = Math.max(burst, run);
    if (conn.allow(a.kind, T0 + a.at)) continue;
    refused++;
    if (conn.violation(T0 + a.at)) {
      closedAt = a.at;
      break;
    }
  }
  return { refused, closed: closedAt !== null, closedAt, burst };
}

const timelines = new Map();
/** Cached: the real client is driven once per frame pattern. */
function client(name) {
  if (!timelines.has(name)) {
    const patterns = {
      '60 Hz': () => every(1000 / 60, 14000),
      '144 Hz': () => every(1000 / 144, 14000),
      '30 Hz': () => every(1000 / 30, 14000),
      'hidden tab, 100 ms timer': () => every(100, 34000),
      'hidden tab, 1 s timer': () => every(1000, 34000),
    };
    timelines.set(name, inputTimeline(patterns[name]()));
  }
  return timelines.get(name);
}

test('stall bursts: a link or server stall of 0.5-3 s delivers its input at once, and none of it is refused (30, 60, 144 Hz)', { skip: needSim }, () => {
  const { pings } = pingTimeline(14000);
  const bursts = {};
  for (const rate of ['30 Hz', '60 Hz', '144 Hz']) {
    const sends = [...client(rate), ...pings];
    for (const ms of [500, 1000, 1100, 1500, 2000, 2600, 3000]) {
      const v = judge(deliver(sends, [[2000, ms]]));
      bursts[`${rate} ${ms}`] = v.burst;
      assert.equal(v.refused, 0, `${rate}, a ${ms} ms stall: ${v.refused} messages refused (a burst of ${v.burst})${v.closed ? ', and the player was cut off' : ''}`);
    }
  }
  // The client sends one message a stepped frame: 60 a second at any refresh rate above 60 Hz.
  assert.ok(bursts['60 Hz 3000'] >= 180 && bursts['144 Hz 3000'] >= 180, `3 s of input arrives as one burst of ${bursts['60 Hz 3000']} messages`);
  assert.ok(bursts['60 Hz 1100'] > 60, 'the burst outgrows what the second after it leaves room for');
});

test('stall bursts: the Wi-Fi pattern (stalls back to back) and the server loop stalling 1.7 s', { skip: needSim }, () => {
  const { pings } = pingTimeline(14000);
  for (const rate of ['60 Hz', '144 Hz']) {
    const sends = [...client(rate), ...pings];
    const patterns = {
      'two 2.6 s stalls 1.5 s apart': [[1000, 2600], [5100, 2600]],
      'a 730 ms stall, then 3 s': [[1000, 730], [2500, 3000]],
      'the server loop stalls 1.7 s, then the link 2.6 s': [[1000, 1700], [4000, 2600]],
      'three 3 s stalls a second apart': [[500, 3000], [4500, 3000], [8500, 3000]],
    };
    for (const [name, stalls] of Object.entries(patterns)) {
      const v = judge(deliver(sends, stalls));
      assert.equal(v.refused, 0, `${rate}, ${name}: ${v.refused} refused`);
    }
  }
});

test('stall bursts: the longest silence a client sits through before it gives the socket up itself; all of it passes', { skip: needSim }, () => {
  const { pings, gaveUpAt } = pingTimeline(14000, 1000);
  assert.ok(gaveUpAt !== null, 'the client drops a silent socket');
  const silence = gaveUpAt - 1000;
  assert.ok(silence <= (INPUT_LIMIT.burst / TICK_RATE) * 1000, `it gives up after ${silence} ms of silence, within the ${INPUT_LIMIT.burst} message burst at ${TICK_RATE} a second`);
  for (const rate of ['60 Hz', '144 Hz']) {
    // Everything sent before it gave up is still delivered (TCP), then the socket closes.
    const sends = [...client(rate), ...pings].filter((s) => s.at < gaveUpAt);
    const v = judge(deliver(sends, [[1000, silence]]));
    assert.ok(v.burst >= 540, `${rate}: ${v.burst} input messages at once`);
    assert.equal(v.refused, 0, `${rate}: ${silence} ms of input at once, ${v.refused} refused`);
  }
});

test('stall bursts: a hidden tab keeps the match alive on its timer; a stall up to the server\'s 30 s ping grace passes', { skip: needSim }, () => {
  for (const name of ['hidden tab, 100 ms timer', 'hidden tab, 1 s timer']) {
    const sends = client(name);
    assert.ok(sends.filter((s) => s.kind === 'input').length <= 34 * 10 + 1, `${name}: at most one message a timer tick`);
    for (const ms of [3000, 10000, 30000]) {
      const v = judge(deliver(sends, [[2000, ms]]));
      assert.equal(v.refused, 0, `${name}, a ${ms} ms stall: ${v.refused} refused`);
    }
  }
});

test('stall bursts: a client whose page stalls sends one bounded message when it wakes, never its backlog', { skip: needSim }, () => {
  const sends = inputTimeline([...every(1000 / 60, 2000), 2000, ...every(1000 / 60, 2000)]);
  const inputs = sends.filter((s) => s.kind === 'input');
  const woke = inputs.findIndex((s, i) => i > 0 && s.at - inputs[i - 1].at > 1000);
  assert.ok(woke > 0, 'nothing is sent while the page is stalled');
  assert.ok(inputs[woke].cmds <= MAX_STEPS_PER_FRAME, `the first frame after it sends ${inputs[woke].cmds} cmds, the rest of the 2 s is dropped`);
  const next = inputs.filter((s) => s.at >= inputs[woke].at && s.at < inputs[woke].at + 1000).length;
  assert.ok(next <= TICK_RATE + 1, `then one message a frame: ${next} in the second after`);
  assert.equal(judge(sends).refused, 0);
});

test('floods are still cut: over the burst at once, or above 120 a second for long', () => {
  /** n messages a second for `seconds`, as evenly as the clock allows. */
  const flood = (perSecond, seconds) => Array.from({ length: Math.round(perSecond * seconds) }, (_, i) => ({ at: Math.floor((i * 1000) / perSecond), kind: /** @type {const} */ ('input') }));
  const once = judge(Array.from({ length: INPUT_LIMIT.burst + 5 }, () => ({ at: 0, kind: /** @type {const} */ ('input') })));
  assert.deepEqual([once.closed, once.closedAt, once.refused], [true, 0, 5], 'the burst plus five at once: cut there and then');
  const saved = judge([{ at: 0, kind: 'input' }, ...Array.from({ length: INPUT_LIMIT.burst + 5 }, () => ({ at: 600000, kind: /** @type {const} */ ('input') }))]);
  assert.deepEqual([saved.closed, saved.refused], [true, 5], 'ten minutes of silence buy no bigger burst');
  const fast = judge(flood(10000, 2));
  assert.ok(fast.closed && fast.closedAt < 100, `10 000 a second: cut after ${fast.closedAt} ms`);
  const double = judge(flood(240, 20));
  assert.ok(double.closed && double.closedAt <= ((INPUT_LIMIT.burst / (240 - INPUT_LIMIT.rate)) * 1000) + 100, `240 a second: cut after ${double.closedAt} ms`);
  const over = judge(flood(130, 120));
  assert.ok(over.closed, `130 a second (sustained over the limit): cut after ${over.closedAt} ms`);
  const under = judge(flood(120, 60));
  assert.deepEqual([under.closed, under.refused], [false, 0], 'the limit itself (120 a second, twice what a client sends, so the bucket refills in play), for a minute, passes');
});
