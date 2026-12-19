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
import { WS_PING_INTERVAL_MS, WS_PING_MISSES, MAX_CLIENT_FRAME_BYTES, PROTOCOL_VERSION, ERR } from '../shared/constants.js';
import { HELLO_TIMEOUT_MS, CLOSE_POLICY } from '../server/gatewayConstants.js';
import { encodePing, encode, decode, C2S, S2C } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { RATING } from '../server/accounts/rating.js';
import { initMaps } from '../shared/maps/index.js';

// The Quick Play pins at the foot of this file seat real matches, so build the maps once
// here (as fps-server-drift.test.js already does); the sweep pins above never name one.
await initMaps({ build: true });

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

  // A C2S.PING is graded 'other' (GameRoom.onMessage), and that window (SlidingWindow 20 / 1000 ms,
  // connection.js LIMITS) is fed real serverNow(), not this fake clock: these 20 synchronous pings
  // land in the same real second and exactly fill it, zero margin. A 21st frame in that second
  // (another ping, or any other 'other' message) would be rate-limited.
  for (let i = 0; i < 20; i++) {
    t += WS_PING_INTERVAL_MS;
    room.onMessage(conn, encodePing(t), false);
    room.sweep(t);
    assert.equal(conn.closed, false, `alive after ${i + 1} answered frames`);
  }
  const pongs = sent(ws).filter((m) => m && m.t === S2C.PONG);
  assert.equal(pongs.length, 20, 'every ping was answered with a pong');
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

// Kept as a pin: single-source import structure (a same-valued copy is behaviourally
// indistinguishable); the budget values and the no-heartbeat sweep are driven above.
test('Tier 5.7: the budget and the ping machinery come from shared/constants, never a copy', () => {
  const room = src('fps-server/src/GameRoom.js');
  for (const name of ['WS_PING_INTERVAL_MS', 'WS_PING_MISSES', 'HELLO_TIMEOUT_MS']) {
    assert.doesNotMatch(room, new RegExp(`const ${name} =`), `GameRoom must not redefine ${name}`);
  }
  assert.match(room, /import\s*\{[^}]*\bWS_PING_INTERVAL_MS,\s*WS_PING_MISSES\b[^}]*\}\s*from\s*'\.\.\/\.\.\/shared\/constants\.js'/,
    'the sweep interval and the miss budget are imported together from the shared module');
  assert.match(room, /import\s*\{[^}]*\bHELLO_TIMEOUT_MS\b[^}]*\}\s*from\s*'\.\.\/\.\.\/server\/gatewayConstants\.js'/,
    'the hello timeout is imported from the gateway constants');
  // The trap this pins: Connection.heartbeat counts a miss when it cannot ping,
  // so calling it on this transport would drop every live socket after 5 x 2 s.
  assert.doesNotMatch(room, /\.heartbeat\(/, 'no heartbeat() on a transport with no ping frame');
});

// ------------------------------------------------------------ divergence audit fixes
// The DO host's degraded-guest identity + skill seed (§1/§3), the forced strike leave (§5),
// and the pre-decode frame cap (§6), driven through GameRoom.onMessage on the fake sockets.

const GUEST_ID = 'a'.repeat(32);
const GUEST_TOKEN = `g.${GUEST_ID}.${'x'.repeat(43)}`;

/** Say hello the way the gateway path does (version + build must match, or no welcome). */
function hello(room, conn, guest) {
  room.onMessage(conn, encode(C2S.HELLO, {
    v: PROTOCOL_VERSION, build: BUILD_ID, ...(guest ? { guest } : {}),
  }), false);
}

/** The decoded frames a fake socket was sent. */
const sent = (ws) => ws.sent.map((f) => decode(f));

test('hello binds an ephemeral degraded-guest identity and the start skill seed, before any room', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { ws, conn } = connect(room, clock);

  hello(room, conn, GUEST_TOKEN);
  assert.deepEqual(conn.identity, { kind: 'guest', profileId: 0, guestId: GUEST_ID },
    'the guest id its token names, deterministically (no DB to verify or mint)');
  assert.deepEqual(conn.skill, { rating: RATING.START, rd: RATING.START_RD, matches: 0 },
    'skillOf\'s row-less guest: a newcomer Quick Play can recognise');
  assert.equal(sent(ws).some((m) => m && m.t === S2C.WELCOME && 'guestToken' in m), false,
    'a token-bearing hello gets no new token in welcome (bindHello semantics)');

  // A repeated hello does not rebind: bound once, at the first hello, as on the gateway.
  hello(room, conn, `g.${'b'.repeat(32)}.${'y'.repeat(43)}`);
  assert.equal(conn.identity.guestId, GUEST_ID, 'the first hello\'s identity stands');

  const other = connect(room, clock);
  hello(room, other.conn);
  assert.match(other.conn.identity.guestId, /^[0-9a-f]{32}$/, 'no token: a fresh 32-hex guest id');
  assert.notEqual(other.conn.identity.guestId, GUEST_ID);
  assert.deepEqual(other.conn.skill, { rating: RATING.START, rd: RATING.START_RD, matches: 0 });
  const mintedId = other.conn.identity.guestId;
  const minted = `g.${mintedId}.do`;
  const otherWelcome = sent(other.ws).find((m) => m && m.t === S2C.WELCOME);
  assert.ok(otherWelcome, 'a tokenless hello still gets its welcome');
  assert.equal(otherWelcome.guestToken, minted, 'it mints the degraded guest token naming the new id');
  assert.match(otherWelcome.guestToken, /^g\.[0-9a-f]{32}\.do$/);
  assert.ok(otherWelcome.guestToken.length <= 200, 'fits GUEST_TOKEN_MAX in server/validate.js');
  assert.equal(other.conn.mintedGuestToken, null, 'the token is spent by the welcome that carried it');

  // Re-hello on the same socket neither rebinds nor re-mints (bound once, like the gateway).
  hello(room, other.conn, GUEST_TOKEN);
  assert.equal(other.conn.identity.guestId, mintedId, 'the minted identity stands');
  assert.equal(sent(other.ws).filter((m) => m && m.t === S2C.WELCOME && 'guestToken' in m).length, 1,
    'the first welcome carries the minted token; a repeated hello re-sends none, as on Node');

  // A malformed guest field takes the minting branch too.
  const junk = connect(room, clock);
  hello(room, junk.conn, 'not a guest token');
  assert.match(junk.conn.identity.guestId, /^[0-9a-f]{32}$/, 'a junk guest field mints a fresh id');
  assert.equal(sent(junk.ws).find((m) => m && m.t === S2C.WELCOME).guestToken,
    `g.${junk.conn.identity.guestId}.do`, 'and its degraded token');
});

test('a newcomer\'s first Quick Play on the DO host is guided, and its LOADED graduates the seed', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { conn } = connect(room, clock);
  hello(room, conn, GUEST_TOKEN);
  assert.equal(conn.skill.matches, 0, 'the newcomer predicate Quick Play reads');

  room.onMessage(conn, encode(C2S.QUICK_PLAY, { name: 'Newbie' }), false);
  const roomObj = room.manager.get(conn.roomCode);
  assert.ok(roomObj, 'Quick Play seated them');
  assert.equal(roomObj.match.guided, true, 'their own guided first match, as on Node');

  room.onMessage(conn, encode(C2S.LOADED, {}), false);
  assert.equal(conn.skill.matches, 1, 'the completed load is the counted match: no longer a newcomer');

  room.onMessage(conn, encode(C2S.LOADED, {}), false);
  assert.equal(conn.skill.matches, 1, 'a stray repeat LOADED counts nothing');
});

test('a summary-sitter\'s stray LOADED does not graduate the newcomer seed', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { conn } = connect(room, clock);
  hello(room, conn);
  room.onMessage(conn, encode(C2S.QUICK_PLAY, { name: 'Sitter' }), false);
  const roomObj = room.manager.get(conn.roomCode);
  const record = roomObj.players.get(conn.playerId);
  assert.ok(roomObj && record && conn.skill.matches === 0, 'seated in a guided first match');

  // A public match ends for this player (summary), then the room starts its next match: the
  // sitter stays in the room with loaded=false but is not in the running match's roster.
  roomObj.onMatchFinished(roomObj.match);
  roomObj._begin();
  assert.equal(record.onSummary, true, 'on their summary');
  assert.equal(record.loaded, false, 'the next match reset the record');
  assert.equal(roomObj.match.players.has(conn.playerId), false, 'not in the new match');
  room.onMessage(conn, encode(C2S.LOADED, {}), false);
  assert.equal(conn.skill.matches, 0, 'a summary-sitter stray LOADED counts nothing');
});

test('a dropped socket\'s seat suspends and rebinds to the same identity on rejoin', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const first = connect(room, clock);
  hello(room, first.conn, GUEST_TOKEN);
  room.onMessage(first.conn, encode(C2S.QUICK_PLAY, { name: 'Newbie' }), false);
  const roomObj = room.manager.get(first.conn.roomCode);
  const seatId = first.conn.playerId;
  assert.ok(roomObj && seatId > 0, 'seated in a running match');

  room.onClose(first.conn);
  const held = roomObj.findSuspended(`g:${GUEST_ID}`);
  assert.ok(held, 'the seat is held for the identity (the drop suspends, it does not remove)');
  assert.equal(held.id, seatId);
  assert.equal(roomObj.players.get(seatId).conn, null, 'held seat has no socket');

  const second = connect(room, clock);
  hello(room, second.conn, GUEST_TOKEN);
  assert.equal(second.conn.identity.guestId, GUEST_ID, 'same token, same identity on the new socket');
  room.onMessage(second.conn, encode(C2S.JOIN_ROOM, { name: 'Newbie', code: roomObj.code }), false);
  assert.equal(second.conn.playerId, seatId, 'rebound to the same seat, not a new one');
  assert.equal(roomObj.players.get(seatId).conn, second.conn);
  assert.equal(roomObj.findSuspended(`g:${GUEST_ID}`), null, 'the hold is released by the rebind');
});

test('a tokenless hello\'s minted guest token rebinds the suspended seat on the next socket', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const first = connect(room, clock);
  hello(room, first.conn);
  const welcome = sent(first.ws).find((m) => m && m.t === S2C.WELCOME);
  const token = welcome && welcome.guestToken;
  const guestId = first.conn.identity.guestId;
  assert.equal(token, `g.${guestId}.do`, 'the welcome carries the token a browser stores for its next hello');

  room.onMessage(first.conn, encode(C2S.QUICK_PLAY, { name: 'Newbie' }), false);
  const roomObj = room.manager.get(first.conn.roomCode);
  const seatId = first.conn.playerId;
  assert.ok(roomObj && seatId > 0, 'seated in a running match');

  room.onClose(first.conn);
  assert.ok(roomObj.findSuspended(`g:${guestId}`), 'the dropped seat is held for this guest id');

  const second = connect(room, clock);
  hello(room, second.conn, token);
  assert.equal(second.conn.identity.guestId, guestId, 'the minted token names the same guest on reconnect');
  assert.equal(sent(second.ws).some((m) => m && m.t === S2C.WELCOME && 'guestToken' in m), false,
    'the reconnecting hello mints no new token');
  room.onMessage(second.conn, encode(C2S.JOIN_ROOM, { name: 'Newbie', code: roomObj.code }), false);
  assert.equal(second.conn.playerId, seatId, 'the same seat is rebound, not a new one');
  assert.equal(roomObj.players.get(seatId).conn, second.conn);
  assert.equal(roomObj.findSuspended(`g:${guestId}`), null, 'the hold is released by the rebind');
});

test('an abuse strike removes the seat at once: no suspend hold for a rejoin', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { conn } = connect(room, clock);
  hello(room, conn, GUEST_TOKEN);
  room.onMessage(conn, encode(C2S.QUICK_PLAY, { name: 'Trouble' }), false);
  const roomObj = room.manager.get(conn.roomCode);
  const seatId = conn.playerId;
  assert.ok(roomObj && seatId > 0, 'seated');

  for (let i = 0; i < 5; i++) room.onMessage(conn, 'not json', false);
  assert.equal(conn.closed, true, 'the fifth violation in the window ends the socket');
  assert.equal(roomObj.players.has(seatId), false, 'the seat is gone, not held (forced leave)');
  assert.equal(roomObj.findSuspended(`g:${GUEST_ID}`), null, 'nothing for a rejoin to rebind to');
});

test('an oversized frame is refused before decode, in the malformed-frame strike bucket', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { ws, conn } = connect(room, clock);
  // A ping that would decode and pong if the cap were not applied first (trailing spaces are
  // legal JSON padding, so only the pre-decode cap can refuse it).
  const big = encodePing(t).padEnd(MAX_CLIENT_FRAME_BYTES + 1, ' ');

  room.onMessage(conn, big, false);
  const frames = sent(ws);
  assert.equal(frames.some((m) => m && m.t === S2C.PONG), false, 'never decoded: no pong');
  assert.ok(frames.some((m) => m && m.t === S2C.ERROR && m.code === ERR.BAD_MESSAGE),
    'answered as a malformed frame');
  assert.equal(conn.closed, false, 'one violation is a warning, not yet a close');

  for (let i = 0; i < 4; i++) room.onMessage(conn, big, false);
  assert.equal(conn.closed, true, 'five oversized frames in the window strike the socket out');
});

test('the frame cap counts UTF-8 bytes, not string length: a multibyte oversize frame is refused', () => {
  let t = 1000;
  const clock = () => t;
  const room = makeRoom(clock);
  const { ws, conn } = connect(room, clock);
  // Valid JSON hello whose extra pad field is short in chars but over the byte cap (3 bytes each).
  const pad = '€'.repeat(Math.ceil(MAX_CLIENT_FRAME_BYTES / 3) + 1);
  const multi = encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID, pad });
  assert.ok(multi.length <= MAX_CLIENT_FRAME_BYTES, 'under the cap when counted as chars');
  assert.ok(new TextEncoder().encode(multi).byteLength > MAX_CLIENT_FRAME_BYTES, 'over it as bytes');

  room.onMessage(conn, multi, false);
  const frames = sent(ws);
  assert.equal(frames.some((m) => m && m.t === S2C.WELCOME), false, 'never decoded: no welcome');
  assert.ok(frames.some((m) => m && m.t === S2C.ERROR && m.code === ERR.BAD_MESSAGE),
    'answered as a malformed frame');
  assert.equal(conn.closed, false, 'one violation is a warning, not yet a close');

  for (let i = 0; i < 4; i++) room.onMessage(conn, multi, false);
  assert.equal(conn.closed, true, 'five oversized multibyte frames strike the socket out');
});
