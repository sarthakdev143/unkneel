// Adversarial clients against the real server on an ephemeral port: garbage,
// oversized and binary frames, stale builds, floods, bad field values, full
// and missing rooms, kicks, and humans vanishing mid-match.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import { Connection, INPUT_LIMIT, PING_RETENTION } from '../server/connection.js';
import { PROTOCOL_VERSION, C2S, S2C, encode, decode, createSnapshotReader, encodeInput } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { WS_CLOSE, ERR, MAX_CLIENT_FRAME_BYTES, CHAT_MAX, WS_PING_INTERVAL_MS, WS_PING_MISSES, MAX_PLAYERS } from '../shared/constants.js';

let server;
const sockets = new Set();

before(async () => {
  server = await startServer({ port: 0, quiet: true });
});
after(async () => {
  for (const ws of sockets) ws.terminate();
  await server.close();
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A socket with an inbox, `next(type)` and counters per message type. */
function connect() {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
  sockets.add(ws);
  const inbox = [];
  const waiters = [];
  const client = {
    ws,
    all: [],
    closed: new Promise((resolve) => ws.on('close', (code) => resolve(code))),
    opened: new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
    }),
    send: (str) => ws.send(str),
    next(type, ms = 5000) {
      const i = inbox.findIndex((m) => m.t === type);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), ms);
        waiters.push({ type, resolve: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
    /** Resolves with the next message of `type` for which `test(msg)` holds. */
    async until(type, check) {
      for (;;) {
        const msg = await client.next(type);
        if (check(msg)) return msg;
      }
    },
    errors: () => client.all.filter((m) => m.t === S2C.ERROR).map((m) => m.code),
  };
  ws.on('error', () => {});
  const reader = createSnapshotReader();
  ws.on('message', (data) => {
    const msg = decode(data, reader);
    assert.ok(msg, 'the server only sends decodable frames');
    client.all.push(msg);
    const i = waiters.findIndex((w) => w.type === msg.t);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  });
  return client;
}

async function greeted() {
  const c = connect();
  await c.opened;
  c.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID }));
  await c.next(S2C.WELCOME);
  return c;
}

/** A greeted client that created a room on the test range. */
async function host(settings = {}) {
  const c = await greeted();
  c.send(encode(C2S.CREATE_ROOM, { name: 'Host', settings: { mapId: 'testrange', botCount: 0, ...settings } }));
  const state = await c.next(S2C.ROOM_STATE);
  c.code = state.room.code;
  c.id = state.you;
  return c;
}

async function joiner(code, name) {
  const c = await greeted();
  c.send(encode(C2S.JOIN_ROOM, { name, code }));
  const state = await c.next(S2C.ROOM_STATE);
  c.id = state.you;
  c.code = code;
  return c;
}

test('malformed JSON and binary frames are refused; the fifth within ten seconds closes with 4008', async () => {
  const c = await greeted();
  c.send('{"t":"chat","text":');
  c.send('[1,[1,0,0,0,0]]'); // an input cmd with five fields
  c.send(Buffer.from([1, 2, 3, 4])); // binary
  c.send('"just a string"');
  assert.equal(c.ws.readyState, WebSocket.OPEN, 'four strikes: still connected');
  c.send('[99,1,2,3]'); // unknown hot code
  assert.equal(await c.closed, WS_CLOSE.ABUSE);
  assert.deepEqual(c.errors(), [ERR.BAD_MESSAGE, ERR.BAD_MESSAGE, ERR.BAD_MESSAGE, ERR.BAD_MESSAGE, ERR.BAD_MESSAGE]);
  const ok = await fetch(`http://127.0.0.1:${server.port}/healthz`);
  assert.equal(await ok.text(), 'ok', 'the server is fine');
});

test('an oversized frame ends the connection without touching anyone else', async () => {
  const bystander = await host();
  const c = await greeted();
  c.send(encode(C2S.CHAT, { text: 'x'.repeat(MAX_CLIENT_FRAME_BYTES + 10) }));
  const code = await c.closed;
  assert.ok(code === 1009 || code === 1006, `closed by the frame size limit (code ${code})`);
  // A frame right at the limit is still read (and refused for its content, not its size).
  const d = await greeted();
  d.send(JSON.stringify({ t: 'chat', text: 'y'.repeat(MAX_CLIENT_FRAME_BYTES - 40) }));
  assert.equal((await d.next(S2C.ERROR)).code, ERR.BAD_MESSAGE);
  assert.equal(d.ws.readyState, WebSocket.OPEN);
  bystander.send(encode(C2S.CHAT, { text: 'still here' }));
  assert.equal((await bystander.until(S2C.CHAT, (m) => m.from !== 0)).text, 'still here');
  d.ws.close();
  bystander.ws.close();
});

test('a stale build, a wrong protocol version or a hello without a build are closed with 4001', async () => {
  for (const hello of [{ v: PROTOCOL_VERSION, build: `${BUILD_ID}x` }, { v: PROTOCOL_VERSION + 1, build: BUILD_ID }, { v: PROTOCOL_VERSION }]) {
    const c = connect();
    await c.opened;
    c.send(encode(C2S.HELLO, hello));
    assert.equal((await c.next(S2C.ERROR)).code, ERR.VERSION);
    assert.equal(await c.closed, WS_CLOSE.VERSION);
    assert.ok(!c.all.some((m) => m.t === S2C.WELCOME));
  }
  // Nothing but hello (and ping) works before the greeting.
  const early = connect();
  await early.opened;
  early.send(encode(C2S.QUICK_PLAY, { name: 'Too Early' }));
  early.send(encodeInput([{ seq: 1, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 }]));
  assert.equal((await early.next(S2C.ERROR)).code, ERR.BAD_MESSAGE);
  assert.equal((await early.next(S2C.ERROR)).code, ERR.BAD_MESSAGE);
  assert.equal(server.rooms.size, 0);
  early.ws.close();
});

test('every field is checked for type, range and length before a room sees it', async () => {
  const c = await host();
  await sleep(1050); // a fresh rate-limit window for the burst below
  const bad = [
    { t: C2S.KICK, id: 'abc' },
    { t: C2S.KICK, id: 0 },
    { t: C2S.KICK, id: 256 },
    { t: C2S.KICK, id: 1.5 },
    { t: C2S.KICK, id: null },
    { t: C2S.SET_TEAM, team: 3 },
    { t: C2S.SET_TEAM, team: '1' },
    { t: C2S.SET_LOADOUT, loadout: 'kr7' },
    { t: C2S.SET_LOADOUT, loadout: { primary: { toString: 1 } } },
    { t: C2S.UPDATE_SETTINGS, settings: [] },
    { t: C2S.UPDATE_SETTINGS, settings: { botCount: '3' } },
    { t: C2S.UPDATE_SETTINGS, settings: { mapId: 7 } },
    { t: C2S.UPDATE_SETTINGS, settings: { isPublic: 1 } },
    { t: C2S.CHAT, text: 42 },
    { t: C2S.CHAT, text: 'z'.repeat(CHAT_MAX * 4 + 1) },
    { t: C2S.CHAT, text: 'hi', team: 'yes' },
    { t: 'constructor' },
    { t: '__proto__' },
    { t: 'selfDestruct' },
  ];
  for (const msg of bad) c.send(JSON.stringify(msg));
  await sleep(150);
  assert.deepEqual(c.errors(), bad.map(() => ERR.BAD_MESSAGE), 'each one is BAD_MESSAGE');
  assert.equal(c.ws.readyState, WebSocket.OPEN, 'wrong values are refused, not punished');
  await sleep(1000); // a fresh rate-limit window
  // Names: too long raw, wrong type, and one that cleans up to something valid.
  c.send(encode(C2S.LEAVE_ROOM));
  c.send(JSON.stringify({ t: C2S.CREATE_ROOM, name: 'n'.repeat(200) }));
  c.send(JSON.stringify({ t: C2S.CREATE_ROOM, name: ['Rook'] }));
  c.send(JSON.stringify({ t: C2S.JOIN_ROOM, name: 'Rook', code: 'ABCDE'.repeat(20) }));
  c.send(JSON.stringify({ t: C2S.CREATE_ROOM, name: '<b>R@@k!</b> 7', settings: { mapId: 'testrange', botCount: 99 } }));
  await sleep(150);
  assert.deepEqual(c.errors().slice(bad.length), [ERR.BAD_MESSAGE, ERR.BAD_MESSAGE, ERR.BAD_MESSAGE, ERR.BAD_SETTINGS]);
  c.send(JSON.stringify({ t: C2S.CREATE_ROOM, name: '<b>R@@k!</b> 7', settings: { mapId: 'testrange', botCount: 0 } }));
  const state = await c.until(S2C.ROOM_STATE, (m) => m.room.players.length === 1 && m.room.players[0].name !== 'Host');
  assert.equal(state.room.players[0].name, 'bRkb 7', 'markup is stripped from callsigns');
  // Kicking an id nobody has is refused politely.
  c.send(encode(C2S.KICK, { id: 200 }));
  assert.equal((await c.until(S2C.ERROR, (m) => m.code === ERR.NOT_ALLOWED)).code, ERR.NOT_ALLOWED);
  c.ws.close();
});

/** A host in a running match on the test range whose body is in the world (a snapshot with `self` has arrived). */
async function playing() {
  const c = await host();
  c.send(encode(C2S.START_MATCH));
  await c.next(S2C.MATCH_START);
  c.send(encode(C2S.LOADED));
  let snap = (await c.next(S2C.SNAPSHOT)).snap;
  while (!snap.self) snap = (await c.next(S2C.SNAPSHOT)).snap;
  return c;
}

test('a stalled link delivers ten seconds of input at once: nothing is refused and the player plays on', async () => {
  const c = await playing();
  // 60 input messages a second, held up by a stalled tunnel (or a stalled server loop) for 10 s, arrive together...
  let seq = 1;
  for (; seq <= 600; seq++) c.send(encodeInput([{ seq, buttons: 1, yaw: 0, pitch: 0, slot: 0, rt: 0 }]));
  // ...and the client goes on at 60 a second.
  for (let i = 0; i < 40; i++, seq++) {
    c.send(encodeInput([{ seq, buttons: 1, yaw: 0, pitch: 0, slot: 0, rt: 0 }]));
    await sleep(1000 / 60);
  }
  await sleep(50);
  assert.deepEqual(c.errors(), [], 'not one message refused');
  assert.equal(c.ws.readyState, WebSocket.OPEN, 'and the player is still in the match');
  const after = c.all.length;
  await c.until(S2C.SNAPSHOT, (m) => !!m.snap.self && c.all.indexOf(m) >= after);
  c.ws.close();
});

test('input flooding: past the stall burst at once, the flood is refused and then disconnected', async () => {
  const c = await playing();
  for (let seq = 1; seq <= INPUT_LIMIT.burst + 140; seq++) c.send(encodeInput([{ seq, buttons: 1, yaw: 0, pitch: 0, slot: 0, rt: 0 }]));
  assert.equal(await Promise.race([c.closed, sleep(5000).then(() => 'still open after 5 s')]), WS_CLOSE.ABUSE);
  const errors = c.errors();
  assert.equal(errors.length, 5, 'five refusals, then the socket is closed: no error storm back at the flooder');
  assert.ok(errors.every((e) => e === ERR.RATE_LIMIT));
  await sleep(50);
  assert.equal(server.rooms.size, 0, 'and its room is cleaned up');
});

test('input that skips sequence numbers is refused, and persistent skipping is disconnected', async () => {
  const c = await host();
  c.send(encode(C2S.START_MATCH));
  await c.next(S2C.MATCH_START);
  c.send(encode(C2S.LOADED));
  let snap = (await c.next(S2C.SNAPSHOT)).snap;
  while (!snap.self) snap = (await c.next(S2C.SNAPSHOT)).snap;
  for (let i = 0; i < 6; i++) c.send(encodeInput([{ seq: 10 + i * 50, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 }]));
  assert.equal(await c.closed, WS_CLOSE.ABUSE);
  const errors = c.all.filter((m) => m.t === S2C.ERROR);
  assert.equal(errors.length, 5);
  assert.ok(errors.every((e) => e.code === ERR.RATE_LIMIT && /sequence/i.test(e.message)));
});

test('chat: four lines per three seconds, the fifth is refused; long lines are cut to 120 characters', async () => {
  const a = await host();
  const b = await joiner(a.code, 'Guest');
  for (let i = 1; i <= 5; i++) a.send(encode(C2S.CHAT, { text: i === 1 ? 'w'.repeat(300) : `line ${i}` }));
  const lines = [];
  while (lines.length < 4) {
    const msg = await b.next(S2C.CHAT);
    if (msg.from !== 0) lines.push(msg.text);
  }
  assert.equal(lines[0].length, CHAT_MAX);
  assert.deepEqual(lines.slice(1), ['line 2', 'line 3', 'line 4']);
  assert.equal((await a.next(S2C.ERROR)).code, ERR.RATE_LIMIT);
  await sleep(200);
  assert.ok(!b.all.some((m) => m.t === S2C.CHAT && m.text === 'line 5'), 'the fifth line never arrives');
  assert.equal(a.ws.readyState, WebSocket.OPEN, 'one refusal is not a disconnect');
  a.ws.close();
  b.ws.close();
});

test('more than twenty requests a second are refused', async () => {
  const c = await host();
  for (let i = 0; i < 30; i++) c.send(encode(C2S.SET_TEAM, { team: (i % 2) + 1 }));
  assert.equal(await c.closed, WS_CLOSE.ABUSE, 'a client that keeps hammering is closed');
  assert.equal(c.errors().filter((e) => e === ERR.RATE_LIMIT).length, 5);
  assert.ok(c.all.filter((m) => m.t === S2C.ROOM_STATE).length <= 21, 'at most twenty were handled');
});

test('creating room after room over one socket runs into the creation limit', async () => {
  const c = await greeted();
  for (let i = 0; i < 6; i++) {
    c.send(encode(C2S.CREATE_ROOM, { name: 'Churn', settings: { mapId: 'testrange', botCount: 0 } }));
    c.send(encode(C2S.LEAVE_ROOM));
  }
  await sleep(200);
  const errors = c.all.filter((m) => m.t === S2C.ERROR);
  assert.deepEqual(errors.map((e) => e.code), [ERR.RATE_LIMIT, ERR.RATE_LIMIT]);
  assert.match(errors[0].message, /rooms/i);
  assert.equal(c.all.filter((m) => m.t === S2C.ROOM_STATE).length, 4);
  assert.equal(server.rooms.size, 0);
  c.ws.close();
});

test('a full room refuses the thirteenth human; a room that does not exist is "not found"', async () => {
  const a = await host();
  const guests = [];
  for (let i = 1; i < MAX_PLAYERS; i++) guests.push(await joiner(a.code, `Guest ${i}`));
  assert.equal(server.rooms.get(a.code).players.size, MAX_PLAYERS);
  const extra = await greeted();
  extra.send(encode(C2S.JOIN_ROOM, { name: 'Thirteen', code: a.code }));
  assert.equal((await extra.next(S2C.ERROR)).code, ERR.ROOM_FULL);
  extra.send(encode(C2S.JOIN_ROOM, { name: 'Thirteen', code: 'QQQQQ' }));
  assert.equal((await extra.next(S2C.ERROR)).code, ERR.ROOM_NOT_FOUND);
  // Someone leaves: the seat is free.
  guests[0].ws.close();
  await a.until(S2C.ROOM_STATE, (m) => !m.room.players.some((p) => p.id === guests[0].id) && m.room.players.length === MAX_PLAYERS - 1);
  extra.send(encode(C2S.JOIN_ROOM, { name: 'Thirteen', code: a.code }));
  const state = await extra.next(S2C.ROOM_STATE);
  assert.equal(state.room.players.length, MAX_PLAYERS);
  for (const g of [a, extra, ...guests]) g.ws.close();
  await sleep(100);
  assert.equal(server.rooms.size, 0);
});

test('kick mid-match: the target is told, keeps its socket and cannot walk back in', async () => {
  const a = await host();
  const b = await joiner(a.code, 'Guest');
  a.send(encode(C2S.START_MATCH));
  await b.next(S2C.MATCH_START);
  b.send(encode(C2S.KICK, { id: a.id }));
  assert.equal((await b.next(S2C.ERROR)).code, ERR.NOT_HOST);
  a.send(encode(C2S.KICK, { id: b.id }));
  assert.equal((await b.next(S2C.KICKED)).reason, 'host');
  assert.equal(b.ws.readyState, WebSocket.OPEN);
  const after = await a.until(S2C.ROOM_STATE, (m) => m.room.players.length === 1);
  assert.equal(after.room.phase, 'match');
  b.send(encode(C2S.START_MATCH));
  assert.equal((await b.next(S2C.ERROR)).code, ERR.NOT_IN_ROOM, 'kicked means out of the room');
  b.send(encode(C2S.JOIN_ROOM, { name: 'Guest', code: a.code }));
  const refused = await b.next(S2C.ERROR);
  assert.equal(refused.code, ERR.NOT_ALLOWED);
  assert.match(refused.message, /host removed you/i);
  assert.equal(server.rooms.get(a.code).players.size, 1, 'the kick sticks');
  // Any other room is still open to it.
  b.send(encode(C2S.CREATE_ROOM, { name: 'Guest', settings: { mapId: 'testrange', botCount: 0 } }));
  const own = await b.until(S2C.ROOM_STATE, (m) => m.room.code !== a.code);
  assert.equal(own.room.players.length, 1);
  a.ws.close();
  b.ws.close();
  await sleep(100);
  assert.equal(server.rooms.size, 0);
});

test('the host vanishes mid-match, then everyone: promotion, a running match, then nothing left', async () => {
  const a = await host({ botCount: 2 });
  const b = await joiner(a.code, 'Second');
  const c = await joiner(a.code, 'Third');
  a.send(encode(C2S.START_MATCH));
  for (const x of [a, b, c]) {
    await x.next(S2C.MATCH_START);
    x.send(encode(C2S.LOADED));
  }
  let snap = (await b.next(S2C.SNAPSHOT)).snap;
  while (!snap.self) snap = (await b.next(S2C.SNAPSHOT)).snap;
  assert.ok(snap.players.some((p) => p.id === a.id), 'the host is in the world');
  a.ws.terminate(); // no goodbye: the tab was closed
  const promoted = await b.until(S2C.ROOM_STATE, (m) => m.room.hostId === b.id);
  assert.equal(promoted.room.phase, 'match');
  assert.ok(!promoted.room.players.some((p) => p.id === a.id));
  const line = await c.until(S2C.CHAT, (m) => /is now the host/.test(m.text));
  assert.equal(line.text, 'Second is now the host');
  // The match never paused: snapshots keep coming, without the old host.
  const tick = snap.tick;
  for (let i = 0; i < 20; i++) snap = (await b.next(S2C.SNAPSHOT)).snap;
  assert.ok(snap.tick > tick);
  assert.ok(!snap.players.some((p) => p.id === a.id));

  // Rejoin over a new socket.
  const back = await joiner(a.code, 'Host');
  const start = await back.next(S2C.MATCH_START);
  assert.equal(start.match.matchId, server.rooms.get(a.code).match.matchId);
  back.send(encode(C2S.LOADED));
  let mine = (await back.next(S2C.SNAPSHOT)).snap;
  for (let i = 0; i < 120 && !mine.self; i++) mine = (await back.next(S2C.SNAPSHOT)).snap;
  assert.ok(mine.self && mine.self.alive, 'back in the match with a fresh body');
  assert.equal(server.rooms.get(a.code).hostId, b.id, 'the returning player is not the host any more');

  const match = server.rooms.get(a.code).match;
  for (const x of [b, c, back]) x.ws.terminate();
  await sleep(150);
  assert.equal(server.rooms.size, 0, 'everyone gone: the room is destroyed mid-match');
  assert.equal(match.ended, true, 'and its match stopped');
});

test('liveness: a peer that stops answering pings is terminated; answered pings measure the round trip', () => {
  const ws = Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0, pings: [], sent: [], terminated: 0, closedWith: 0,
    ping(data) {
      ws.pings.push(Buffer.from(data));
    },
    send(str) {
      ws.sent.push(str);
    },
    terminate() {
      ws.terminated++;
    },
    close(code) {
      ws.closedWith = code;
    },
  });
  let now = 50000;
  const conn = new Connection(/** @type {any} */ (ws), '', () => now);
  assert.equal(conn.heartbeat(now + 100), true);
  assert.equal(ws.pings.length, 0, 'not before the first interval');
  // Answered pings: the round trip is measured from when the server sent each one.
  for (let i = 0; i < 3; i++) {
    now += WS_PING_INTERVAL_MS + 1;
    assert.equal(conn.heartbeat(now), true);
    const payload = ws.pings[ws.pings.length - 1];
    assert.equal(payload.length, 8);
    now += 40; // the answer takes 40 ms
    assert.equal(conn.pong(payload), true);
    assert.equal(conn.pong(payload), false, 'the same pong does not count twice');
  }
  assert.equal(ws.pings.length, 3);
  assert.equal(new Set(ws.pings.map((b) => b.toString('hex'))).size, 3, 'every ping carries fresh random bytes');
  assert.ok(Math.abs(conn.rtt - 40) < 1e-6, `rtt is the round trip (${conn.rtt.toFixed(1)} ms)`);

  // A forged pong: a payload the server never sent, an old one, or the timestamp trick. None moves the ping.
  now += WS_PING_INTERVAL_MS + 1;
  conn.heartbeat(now);
  const forged = Buffer.alloc(8);
  forged.writeDoubleLE(now - 9100, 0);
  assert.equal(conn.pong(forged), false);
  assert.equal(conn.pong(ws.pings[0]), false);
  assert.equal(conn.pong(Buffer.alloc(3)), false);
  assert.ok(Math.abs(conn.rtt - 40) < 1e-6, 'the displayed ping cannot be chosen by the client');

  // Silence, or pongs nobody asked for: WS_PING_MISSES pings go unanswered, then the socket is dropped.
  conn.pong(ws.pings[ws.pings.length - 1]);
  let alive = true;
  let rounds = 0;
  while (alive && rounds < 20) {
    now += WS_PING_INTERVAL_MS + 1;
    alive = conn.heartbeat(now);
    conn.pong(forged);
    rounds++;
  }
  assert.equal(rounds, WS_PING_MISSES + 1, 'five unanswered pings, terminated on the next beat');
  assert.equal(ws.terminated, 1);

  // Rate windows and the back-pressure guard.
  const ws2 = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, sent: [], terminated: 0, send(s) { ws2.sent.push(s); }, terminate() { ws2.terminated++; }, close() {}, ping() {} });
  const c2 = new Connection(/** @type {any} */ (ws2));
  let allowed = 0;
  for (let i = 0; i < INPUT_LIMIT.burst + 50; i++) if (c2.allow('input', 1000)) allowed++;
  assert.equal(allowed, INPUT_LIMIT.burst, 'a stall burst of inputs passes at once, the rest is refused');
  allowed = 0;
  for (let i = 0; i < 200; i++) if (c2.allow('input', 2000)) allowed++;
  assert.equal(allowed, 120, 'then 120 inputs per second');
  assert.equal(c2.allow('input', 2009), true, 'refilled one at a time');
  assert.equal(c2.allow('input', 2009), false);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => c2.allow('chat', 5000 + i)), [true, true, true, true, false]);
  assert.equal(c2.allow('chat', 8002), true);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((i) => c2.violation(20000 + i * 2600)), [false, false, false, false, false, false, false], 'violations spread out (never five within ten seconds) are forgiven');
  assert.deepEqual([0, 1, 2, 3].map((i) => c2.violation(60000 + i * 100)), [false, false, false, false]);
  let closedWith = 0;
  ws2.close = (code) => {
    closedWith = code;
  };
  assert.equal(c2.violation(60400), true, 'the fifth within ten seconds is not');
  assert.equal(closedWith, WS_CLOSE.ABUSE);
  assert.equal(c2.closed, true);
  assert.deepEqual([1, 2, 3].map((i) => c2.allow('control', 70000 + i)), [true, true, true], 'control frames have a window of their own');

  // Back-pressure: a peer that does not read is cut off instead of being queued for without bound.
  const ws3 = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, sent: [], terminated: 0, send(s) { ws3.sent.push(s); }, terminate() { ws3.terminated++; }, close() {}, ping() {} });
  const c3 = new Connection(/** @type {any} */ (ws3));
  c3.sendMsg(S2C.KICKED, { reason: 'server' });
  assert.equal(ws3.sent.length, 1);
  ws3.bufferedAmount = 3 * 1024 * 1024;
  c3.send('x');
  assert.equal(ws3.sent.length, 1, 'nothing more is queued for a peer that does not read');
  assert.equal(ws3.terminated, 1);
  assert.equal(c3.closed, true);
});

test('liveness on a slow link: an answer that arrives after the next ping still counts, a silent link does not', () => {
  const ws = Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0, pings: [], terminated: 0,
    ping(data) {
      ws.pings.push(Buffer.from(data));
    },
    send() {},
    terminate() {
      ws.terminated++;
    },
    close() {},
  });
  let now = 80000;
  const conn = new Connection(/** @type {any} */ (ws), '', () => now);
  // A round trip of 2.5 s against a ping every 2 s: every answer is one ping late.
  const rtt = WS_PING_INTERVAL_MS + 500;
  const due = [];
  let next = now + WS_PING_INTERVAL_MS + 1;
  for (let step = 0; step < 400; step++) {
    now += 100;
    if (now >= next) {
      next += WS_PING_INTERVAL_MS + 1;
      const before = ws.pings.length;
      assert.equal(conn.heartbeat(now), true, `still alive at beat ${before + 1}`);
      if (ws.pings.length > before) due.push({ at: now + rtt, payload: ws.pings[ws.pings.length - 1] });
    }
    while (due.length > 0 && due[0].at <= now) assert.equal(conn.pong(due.shift().payload), true, 'a late answer is still an answer');
  }
  assert.ok(ws.pings.length >= 15, `${ws.pings.length} pings went out over 40 s`);
  assert.equal(ws.terminated, 0, 'slow is not dead');
  assert.ok(Math.abs(conn.rtt - rtt) <= 100, `the displayed ping is the real round trip (${conn.rtt.toFixed(0)} ms)`);
  // An answer settles the pings before it as well; neither it nor they can be replayed.
  const stale = due.map((d) => d.payload);
  now += WS_PING_INTERVAL_MS + 1;
  conn.heartbeat(now);
  const newest = ws.pings[ws.pings.length - 1];
  assert.equal(conn.pong(newest), true);
  for (const payload of stale) assert.equal(conn.pong(payload), false, 'older pings were settled by the newer answer');
  assert.equal(conn.pong(newest), false);
  // Then the link goes silent: five beats later it is dropped.
  let alive = true;
  let rounds = 0;
  while (alive && rounds < 20) {
    now += WS_PING_INTERVAL_MS + 1;
    alive = conn.heartbeat(now);
    rounds++;
  }
  assert.equal(rounds, WS_PING_MISSES + 1);
  assert.equal(ws.terminated, 1);
});

test('a late burst of pongs for pings issued while loading is answered, not counted as abuse', () => {
  const mk = () => Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0, pings: [], terminated: 0, closedWith: 0,
    ping(data) { this.pings.push(Buffer.from(data)); },
    send() {}, terminate() { this.terminated++; }, close(code) { this.closedWith = code; },
  });
  // A client loading a map is allowed LOADING_PING_MISSES unanswered pings (server/room.js:35),
  // so thirty can be out at once when a slow link finally delivers the answers together.
  const ws = mk();
  let now = 200000;
  const conn = new Connection(/** @type {any} */ (ws), '', () => now);
  conn.pingGrace = () => 30;
  for (let i = 0; i < 30; i++) {
    now += WS_PING_INTERVAL_MS + 1;
    assert.equal(conn.heartbeat(now), true, `alive at ping ${i + 1}`);
  }
  assert.equal(ws.pings.length, 30, 'thirty pings out, none answered yet');
  // The oldest ping that is still out is not forgotten: its payload is what its answer carries.
  assert.equal(conn.pong(ws.pings[0]), true, 'the oldest ping still out is still an answer');
  // The rest arrive in one burst, each routed exactly as the gateway routes a pong (gateway.js:236).
  const at = now;
  let strikes = 0;
  for (let i = 1; i < ws.pings.length; i++) {
    if (conn.pong(ws.pings[i])) continue;
    if (!conn.allow('control', at)) {
      strikes++;
      if (conn.violation(at)) break;
    }
  }
  assert.equal(strikes, 0, 'answers to real pings are not a control-frame flood');
  assert.equal(conn.closed, false);
  assert.equal(ws.closedWith, 0, 'not closed with 4008');
  assert.equal(ws.terminated, 0);

  // A payload this connection was never sent is still nobody's answer.
  const liarWs = mk();
  const liar = new Connection(/** @type {any} */ (liarWs), '', () => now);
  liar.pingGrace = () => 30;
  now += WS_PING_INTERVAL_MS + 1;
  liar.heartbeat(now);
  assert.equal(liar.pong(ws.pings[0]), false, 'another connection\'s payload answers nothing here');
  assert.equal(liar.pong(liarWs.pings[0]), true);

  // Retention is bounded by the longest grace, so memory cannot grow with a peer that outlives it:
  // with a grace above the cap only the pings older than the cap are dropped.
  const overWs = mk();
  const over = new Connection(/** @type {any} */ (overWs), '', () => now);
  over.pingGrace = () => 40;
  for (let i = 0; i < 40; i++) {
    now += WS_PING_INTERVAL_MS + 1;
    assert.equal(over.heartbeat(now), true);
  }
  assert.equal(overWs.pings.length, 40);
  assert.equal(over.pong(overWs.pings[9]), false, 'past the cap, the oldest payload is gone');
  assert.equal(over.pong(overWs.pings[10]), true, 'everything within the cap is kept');
});

test('the room ping graces never exceed the pings connection.js retains to answer them', async () => {
  // PING_RETENTION is imported so the value Connection uses is the one checked. The two graces are
  // what a real player's connection is granted — addHuman sets conn.pingGrace, and a running match
  // widens it until that player has loaded the map — rather than the private constants read back out
  // of room.js's source; the pair must stay ordered or an answerable ping is evicted and its pong
  // counted as an unsolicited control frame (the false-4008 bug).
  const c = await host();
  const grace = () => server.rooms.get(c.code).players.get(c.id).conn.pingGrace();
  const room = grace();
  assert.equal(typeof room, 'number', 'a player in a room is granted a grace');
  c.send(encode(C2S.START_MATCH));
  await c.next(S2C.MATCH_START);
  const loading = grace();
  assert.ok(room <= loading, `the lobby's grace (${room}) is never wider than a map load's (${loading})`);
  assert.ok(loading <= PING_RETENTION,
    `the loading grace (${loading}) must not exceed PING_RETENTION (${PING_RETENTION}) from server/connection.js`);
});

test('a player in a room, and more so one loading a map, gets a longer ping grace than a bare socket', () => {
  const mk = () => Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, terminated: 0, send() {}, terminate() { this.terminated++; }, close() {}, ping() {} });
  const run = (grace) => {
    const ws = mk();
    let now = 1000;
    const conn = new Connection(/** @type {any} */ (ws), '', () => now);
    if (grace !== null) conn.pingGrace = () => grace;
    let alive = true;
    let seconds = 0;
    while (alive && seconds < 200) {
      now += WS_PING_INTERVAL_MS + 1;
      seconds = (now - 1000) / 1000;
      alive = conn.heartbeat(now);
    }
    return { seconds, dropReason: conn.dropReason, terminated: ws.terminated };
  };
  const bare = run(null);
  assert.ok(bare.seconds <= 14, `a silent socket outside a room is dropped within ~12 s (took ${bare.seconds} s)`);
  assert.equal(bare.terminated, 1);
  const inRoom = run(15);
  assert.ok(inRoom.seconds >= 28 && inRoom.seconds <= 36, `a silent player in a room is kept about 30 s (took ${inRoom.seconds} s)`);
  const loading = run(30);
  assert.ok(loading.seconds >= 58 && loading.seconds <= 66, `a silent loading player is kept about a minute (took ${loading.seconds} s)`);
  assert.match(loading.dropReason, /30 pings unanswered/);
  assert.ok(run(1).seconds <= 14, 'a grace below the default never shortens it');
});
