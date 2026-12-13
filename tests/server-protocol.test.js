// Protocol level: the real server on an ephemeral port, real sockets.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import { PROTOCOL_VERSION, C2S, S2C, encode, decode, createSnapshotReader, encodeInput, encodePing } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { WS_CLOSE, ERR, KNIFE_SLOT } from '../shared/constants.js';
import { KNIFE_WIRE_INDEX } from '../shared/weapons.js';

let server;
const sockets = new Set();
// These are wire-protocol tests (everybody sees everybody), not PVS tests — culling has its own
// (tests/server-pvs.test.js). startServer now defaults PVS on; opt this file's server out.
process.env.PVS_CULL = '0';

before(async () => {
  server = await startServer({ port: 0, quiet: true });
});
after(async () => {
  for (const ws of sockets) ws.terminate();
  await server.close();
});

/** A socket with an inbox and a `next(type)` that waits for a message type. */
function connect() {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
  sockets.add(ws);
  const inbox = [];
  const waiters = [];
  const client = {
    ws,
    closed: new Promise((resolve) => ws.on('close', (code) => resolve(code))),
    opened: new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
    }),
    send: (str) => ws.send(str),
    /** Resolves with the next message of `type` (in arrival order); rejects after 5 s. */
    next(type) {
      const i = inbox.findIndex((m) => m.t === type);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), 5000);
        waiters.push({ type, resolve: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
    raw: [],
  };
  const reader = createSnapshotReader();
  ws.on('message', (data) => {
    client.raw.push(data);
    const msg = decode(data, reader);
    assert.ok(msg, `the server sent a decodable frame: ${data.toString().slice(0, 80)}`);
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
  c.welcome = await c.next(S2C.WELCOME);
  return c;
}

test('healthz answers and unknown assets are 404', async () => {
  const ok = await fetch(`http://127.0.0.1:${server.port}/healthz`);
  assert.equal(ok.status, 200);
  const health = JSON.parse(await ok.text());
  assert.equal(health.status, 'ok');
  assert.equal(typeof health.rooms, 'number', 'healthz reports live room count, not a bare ok');
  assert.equal(typeof health.build, 'string', 'and the build being served');
  const missing = await fetch(`http://127.0.0.1:${server.port}/assets/nope.js`);
  assert.equal(missing.status, 404);
  const page = await fetch(`http://127.0.0.1:${server.port}/some/deep/link`);
  assert.ok(page.status === 200 || page.status === 503, 'SPA fallback (or the not-built notice)');
  if (page.status === 200) {
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.equal(page.headers.get('cache-control'), 'no-cache');
  }
});

test('hello is answered with welcome; a wrong build is refused and closed with 4001', async () => {
  const c = await greeted();
  assert.equal(c.welcome.v, PROTOCOL_VERSION);
  assert.equal(c.welcome.build, BUILD_ID);
  assert.equal(c.welcome.tickRate, 60);
  assert.equal(c.welcome.snapshotRate, 30);
  assert.ok(Array.isArray(c.welcome.maps) && c.welcome.maps.length > 0);
  assert.ok(Number.isFinite(c.welcome.serverTime));
  c.send(encodePing(1234));
  const pong = await c.next(S2C.PONG);
  assert.equal(pong.clientTime, 1234);
  assert.ok(Number.isFinite(pong.serverTime));
  c.ws.close();

  const old = connect();
  await old.opened;
  old.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: 'stale-build' }));
  const err = await old.next(S2C.ERROR);
  assert.equal(err.code, ERR.VERSION);
  assert.equal(await old.closed, WS_CLOSE.VERSION);

  // A tab still running the previous protocol (before the knife) is told to update the same way.
  const older = connect();
  await older.opened;
  older.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION - 1, build: BUILD_ID }));
  assert.equal((await older.next(S2C.ERROR)).code, ERR.VERSION);
  assert.equal(await older.closed, WS_CLOSE.VERSION);
});

test('malformed and out-of-order frames are refused without closing the socket', async () => {
  const early = connect();
  await early.opened;
  early.send(encode(C2S.CREATE_ROOM, { name: 'Too Early' }));
  assert.equal((await early.next(S2C.ERROR)).code, ERR.BAD_MESSAGE);
  early.ws.close();

  const c = await greeted();
  c.send('not json');
  assert.equal((await c.next(S2C.ERROR)).code, ERR.BAD_MESSAGE);
  c.send(JSON.stringify({ t: 'input', cmds: [[1, 0, 0, 0, 0, 0]] }));
  assert.equal((await c.next(S2C.ERROR)).code, ERR.BAD_MESSAGE, 'a cold input frame is refused');
  c.send(encode(C2S.START_MATCH));
  assert.equal((await c.next(S2C.ERROR)).code, ERR.NOT_IN_ROOM);
  c.send(encode(C2S.CREATE_ROOM, { name: '!' }));
  assert.equal((await c.next(S2C.ERROR)).code, ERR.NAME_INVALID);
  c.send(encode(C2S.JOIN_ROOM, { name: 'Tester', code: 'ZZZZZ' }));
  assert.equal((await c.next(S2C.ERROR)).code, ERR.ROOM_NOT_FOUND);
  c.send(encode(C2S.CREATE_ROOM, { name: 'Tester', settings: { mapId: 'no_such_map' } }));
  assert.equal((await c.next(S2C.ERROR)).code, ERR.BAD_SETTINGS);
  assert.equal(c.ws.readyState, WebSocket.OPEN);
  c.ws.close();
});

test('two clients share a room, chat, play a match and see each other in snapshots', async () => {
  const host = await greeted();
  host.send(encode(C2S.CREATE_ROOM, { name: 'Host', settings: { mapId: 'testrange', botCount: 1, mode: 'ffa' } }));
  const created = await host.next(S2C.ROOM_STATE);
  assert.equal(created.room.code.length, 5);
  assert.equal(created.room.hostId, created.you);
  assert.equal(created.room.settings.mode, 'ffa');
  assert.equal(created.room.players.filter((p) => p.isBot).length, 1);
  assert.equal(server.rooms.size, 1);

  const guest = await greeted();
  guest.send(encode(C2S.JOIN_ROOM, { name: 'Host', code: created.room.code.toLowerCase() }));
  const joined = await guest.next(S2C.ROOM_STATE);
  assert.equal(joined.room.players.filter((p) => !p.isBot).length, 2);
  assert.equal(joined.room.players.find((p) => p.id === joined.you).name, 'Host 2', 'duplicate names get a suffix');
  assert.notEqual(joined.you, created.you);

  guest.send(encode(C2S.START_MATCH));
  assert.equal((await guest.next(S2C.ERROR)).code, ERR.NOT_HOST);
  guest.send(encode(C2S.CHAT, { text: '  hello   there ' }));
  let chat = await host.next(S2C.CHAT);
  while (chat.from === 0) chat = await host.next(S2C.CHAT); // skip the "joined" system lines
  assert.equal(chat.text, 'hello there');
  assert.equal(chat.from, joined.you);

  host.send(encode(C2S.UPDATE_SETTINGS, { settings: { botCount: 2 } }));
  host.send(encode(C2S.START_MATCH));
  const start = await host.next(S2C.MATCH_START);
  assert.equal(start.match.mapId, 'testrange');
  assert.equal(start.match.mode, 'ffa');
  assert.ok(Number.isInteger(start.match.mapHash));
  await guest.next(S2C.MATCH_START);
  host.send(encode(C2S.LOADED));
  guest.send(encode(C2S.LOADED));

  // Wait for an entity, then send consecutive cmds and watch the ack follow.
  let snap = (await host.next(S2C.SNAPSHOT)).snap;
  for (let i = 0; i < 60 && !snap.self; i++) snap = (await host.next(S2C.SNAPSHOT)).snap;
  assert.ok(snap.self, 'the host got its entity');
  assert.equal(snap.self.id, created.you);
  for (let seq = 1; seq <= 20; seq += 2) {
    host.send(encodeInput([{ seq, buttons: 0, yaw: 0.5, pitch: 0, slot: 0, rt: snap.time }, { seq: seq + 1, buttons: 0, yaw: 0.5, pitch: 0, slot: 0, rt: snap.time }]));
  }
  let acked = 0;
  let sawGuest = false;
  let sawBots = 0;
  let lastTick = snap.tick;
  for (let i = 0; i < 90 && (acked < 20 || !sawGuest); i++) {
    snap = (await host.next(S2C.SNAPSHOT)).snap;
    assert.ok(snap.tick > lastTick, 'snapshot ticks increase');
    lastTick = snap.tick;
    acked = snap.ack;
    if (snap.players.some((p) => p.id === joined.you)) sawGuest = true;
    sawBots = Math.max(sawBots, snap.players.filter((p) => p.id !== joined.you).length);
  }
  assert.equal(acked, 20, 'every cmd was applied and acknowledged');
  assert.equal(snap.self.yaw, 0.5, 'the server state carries the cmd angles');
  assert.ok(sawGuest, 'the other human is in the snapshot');
  assert.equal(sawBots, 2, 'both bots have entities');

  // The guest leaves: the host is told, the match goes on.
  guest.send(encode(C2S.LEAVE_ROOM));
  let state = await host.next(S2C.ROOM_STATE);
  while (state.room.players.some((p) => p.id === joined.you)) state = await host.next(S2C.ROOM_STATE);
  assert.equal(state.room.phase, 'match');
  host.ws.close();
  await host.closed;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(server.rooms.size, 0, 'the room dies with its last human');
  guest.ws.close();
});

test('over a socket a cmd with slot 2 draws the knife, which the others see; slot 7 means the primary', async () => {
  const host = await greeted();
  host.send(encode(C2S.CREATE_ROOM, { name: 'Blade', settings: { mapId: 'testrange', botCount: 0, mode: 'ffa' } }));
  const created = await host.next(S2C.ROOM_STATE);
  const guest = await greeted();
  guest.send(encode(C2S.JOIN_ROOM, { name: 'Watcher', code: created.room.code }));
  await guest.next(S2C.ROOM_STATE);
  host.send(encode(C2S.START_MATCH));
  await host.next(S2C.MATCH_START);
  await guest.next(S2C.MATCH_START);
  host.send(encode(C2S.LOADED));
  guest.send(encode(C2S.LOADED));
  let snap = (await host.next(S2C.SNAPSHOT)).snap;
  for (let i = 0; i < 60 && !snap.self; i++) snap = (await host.next(S2C.SNAPSHOT)).snap;
  assert.ok(snap.self, 'the host got its entity');
  assert.equal(snap.self.slot, 0);

  // Two cmds per snapshot, 60 a second like a real client, until `done(self)` (at most 4 s).
  let seq = 0;
  const cmd = (slot) => ({ seq: ++seq, buttons: 0, yaw: 0, pitch: 0, slot, rt: snap.time });
  async function hold(slot, done) {
    for (let i = 0; i < 120; i++) {
      host.send(encodeInput([cmd(slot), cmd(slot)]));
      snap = (await host.next(S2C.SNAPSHOT)).snap;
      if (done(snap.self)) return true;
    }
    return false;
  }
  // Junk never starts a switch.
  let moved = false;
  await hold(-1, (s) => {
    if (s.slot !== 0 || s.nextSlot !== -1) moved = true;
    return snap.ack >= 20;
  });
  assert.equal(moved, false, 'slot -1 is decoded as 0');
  assert.ok(await hold(KNIFE_SLOT, (s) => s.slot === KNIFE_SLOT && s.switchTimer <= 0), 'slot 2 draws the knife');

  // The others see it in the host's public row.
  let seen = -1;
  for (let i = 0; i < 90 && seen !== KNIFE_WIRE_INDEX; i++) {
    const row = (await guest.next(S2C.SNAPSHOT)).snap.players.find((p) => p.id === created.you);
    if (row) seen = row.weapon;
  }
  assert.equal(seen, KNIFE_WIRE_INDEX, 'a held knife is KNIFE_WIRE_INDEX to everyone else');

  assert.ok(await hold(7, (s) => s.slot === 0 && s.nextSlot === -1 && s.switchTimer <= 0), 'slot 7 is decoded as 0: back to the primary');
  host.ws.close();
  guest.ws.close();
  await host.closed;
  await guest.closed;
});

test('chat and callsigns are profanity-masked by the server before relay (a raw socket cannot bypass it)', async () => {
  const host = await greeted();
  host.send(encode(C2S.CREATE_ROOM, { name: 'shit', settings: { mapId: 'testrange', botCount: 0, mode: 'ffa' } }));
  const created = await host.next(S2C.ROOM_STATE);
  assert.equal(created.room.players[0].name, '****', 'the callsign itself is masked in room state');
  const guest = await greeted();
  guest.send(encode(C2S.JOIN_ROOM, { name: 'Guest', code: created.room.code }));
  await guest.next(S2C.ROOM_STATE);
  guest.send(encode(C2S.CHAT, { text: 'gg shit, Harriet f***ing gg' }));
  let chat = await host.next(S2C.CHAT);
  while (chat.from === 0) chat = await host.next(S2C.CHAT);
  assert.equal(chat.text, 'gg ****, Harriet f***ing gg', 'profane words masked whole, names the filter is tuned to spare untouched');
  host.ws.close();
  guest.ws.close();
  await host.closed;
  await guest.closed;
});
