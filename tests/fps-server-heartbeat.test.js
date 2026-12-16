// The Durable Object host's liveness reap (CRITIQUE 11.4). The gateway's sweep
// cannot run as written on a DO socket — the socket has no `ping()` (the edge
// answers protocol pings itself), so `Connection.heartbeat` has no round trip to
// measure. What is kept is its *budget*: a peer that has said nothing for
// WS_PING_MISSES x WS_PING_INTERVAL_MS, widened by the room's pingGrace exactly
// as connection.js widens it, is gone. These pin that budget and the sweep that
// enforces it, driven with a fake clock and fake sockets (the seam
// Connection's own clock parameter already offers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GameRoom } from '../fps-server/src/GameRoom.js';
import { Connection } from '../server/connection.js';
import { WS_PING_INTERVAL_MS, WS_PING_MISSES } from '../shared/constants.js';
import { HELLO_TIMEOUT_MS, CLOSE_POLICY } from '../server/gatewayConstants.js';
import { encodePing } from '../shared/protocol.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** The `ws` surface Connection drives, as a DO socket gives it. */
function fakeSocket() {
  const handlers = new Map();
  return {
    readyState: 1,
    bufferedAmount: 0,
    sent: [],
    closedWith: null,
    terminated: false,
    accepted: false,
    on(ev, cb) { handlers.set(ev, cb); },
    send(data) { this.sent.push(data); },
    close(code) { this.closedWith = code ?? 1000; },
    terminate() { this.terminated = true; },
    pause() {},
    accept() { this.accepted = true; },
  };
}

/**
 * A GameRoom with the Durable Object platform stubbed: the map build is skipped
 * (nothing here names a map) and the clock is the test's. The room's own
 * manager is kept, so the pump runs the production code on the fake time.
 */
function makeRoom(clock) {
  const state = { blockConcurrencyWhile() { /* maps: not needed by the sweep */ } };
  return new GameRoom(state, {}, clock);
}

/** Accept a socket the way fetch() does, without the Workers WebSocketPair. */
function connect(room, clock) {
  const ws = fakeSocket();
  const conn = new Connection(ws, '', clock);
  room.connections.add(conn);
  room.lastSeen.set(conn, clock());
  return { ws, conn };
}

test('the sweep reaps a greeted peer after WS_PING_MISSES x WS_PING_INTERVAL_MS of silence, not before', () => {
  const budget = WS_PING_INTERVAL_MS * WS_PING_MISSES;
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { ws, conn } = connect(room, clock);
  conn.greeted = true;

  t += budget - 1;
  room.sweep(t);
  assert.equal(conn.closed, false, `still alive one ms inside the ${budget} ms budget`);
  assert.equal(ws.terminated, false);

  t += 2;
  room.sweep(t);
  assert.equal(conn.closed, true, `gone one ms past the ${budget} ms budget`);
  assert.equal(ws.terminated, true, 'a dead peer is dropped, not asked to close');
  assert.match(conn.dropReason, /silent/, 'the drop says why');
});

test('the room pingGrace widens the same budget, as Connection.heartbeat widens it', () => {
  // ROOM_PING_MISSES in server/room.js: what a player in a room is allowed.
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { conn } = connect(room, clock);
  conn.greeted = true;
  conn.pingGrace = () => 15;

  t += WS_PING_INTERVAL_MS * 12;
  room.sweep(t);
  assert.equal(conn.closed, false, '12 s of silence is inside a room player\'s 30 s grace');

  t += WS_PING_INTERVAL_MS * 4;
  room.sweep(t);
  assert.equal(conn.closed, true, '32 s is past it');
});

test('a peer that keeps talking is never reaped, and its frames still reach the pong', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { ws, conn } = connect(room, clock);
  conn.greeted = true;

  // The client pings every PING_INTERVAL_MS; two seconds apart keeps clear of the ping bucket.
  for (let i = 0; i < 20; i++) {
    t += WS_PING_INTERVAL_MS;
    room.onMessage(conn, encodePing(t), false);
    room.sweep(t);
    assert.equal(conn.closed, false, `alive after ${i + 1} answered frames`);
  }
  assert.ok(ws.sent.length >= 20, 'every ping was answered');
});

test('a socket that never says hello still closes at HELLO_TIMEOUT_MS, with the policy code', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { ws, conn } = connect(room, clock);

  t += HELLO_TIMEOUT_MS;
  room.sweep(t);
  assert.equal(conn.closed, false, 'not before the hello timeout');

  t += 1;
  room.sweep(t);
  assert.equal(conn.closed, true);
  assert.equal(ws.closedWith, CLOSE_POLICY);
});

test('tick() runs the sweep on a cadence taken from the shared ping interval', () => {
  const cadence = WS_PING_INTERVAL_MS / 4;
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { conn } = connect(room, clock);
  conn.greeted = true;
  // Backdate so the silence budget falls due just inside the next cadence window.
  room.lastSeen.set(conn, 1000 - WS_PING_INTERVAL_MS * WS_PING_MISSES);

  room.tick(); // first tick arms the cadence at t = 1000
  assert.equal(conn.closed, false, 'exactly at the budget is not yet past it');

  t = 1000 + cadence - 1;
  room.tick();
  assert.equal(conn.closed, false, 'a tick before the cadence does not sweep');

  t = 1000 + cadence;
  room.tick();
  assert.equal(conn.closed, true, 'the tick that comes due enforces the budget');

  room.stopLoop();
});

test('Tier 5.7: the budget and the ping machinery come from shared/constants, never a copy', () => {
  const room = src('fps-server/src/GameRoom.js');
  for (const name of ['WS_PING_INTERVAL_MS', 'WS_PING_MISSES', 'HELLO_TIMEOUT_MS']) {
    assert.doesNotMatch(room, new RegExp(`const ${name} =`), `GameRoom must not redefine ${name}`);
  }
  assert.match(room, /WS_PING_INTERVAL_MS,\s*WS_PING_MISSES,?[\s\S]{0,200}from '\.\.\/\.\.\/shared\/constants\.js'/,
    'the sweep interval and the miss budget are imported from the shared module');
  // The trap this pins: Connection.heartbeat counts a miss when it cannot ping,
  // so calling it on this transport would drop every live socket after 5 x 2 s.
  assert.doesNotMatch(room, /\.heartbeat\(/, 'no heartbeat() on a transport with no ping frame');
});
