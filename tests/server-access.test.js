// Who gets into a room and what a determined nuisance can do to it, in
// process on a synthetic clock: player ids that never run out, kicks that
// stick, the join throttle, quiet rejoin lines, abandoned lobbies, the room
// limits per address, and which address a proxied connection is counted under.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, MAX_ROOMS, MAX_ROOMS_PER_ADDRESS, RECLAIM_QUIET_MS } from '../server/roomManager.js';
import { LOBBY_IDLE_MS } from '../server/room.js';
import { IdPool, MAX_ID, KICK_BAR_MS, REJOIN_QUIET_MS } from '../server/roomAccess.js';
import { clientAddress, parseProxyTrust } from '../server/address.js';
import { createHarness, fakeConn } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { C2S } from '../shared/protocol.js';
import { ERR, PHASE, MAX_PLAYERS, PREROUND_MS, TICK_MS } from '../shared/constants.js';

before(async () => {
  await initMaps({ build: true });
});

const stubBots = {
  BOT_NAMES: Array.from({ length: 40 }, (_, i) => `Callsign${i + 1}`),
  prepareBots() {},
  createBotBrain: () => ({ think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} }),
};
const botsOf = (room) => [...room.players.values()].filter((p) => p.isBot);
const codes = (conn) => conn.errors.map((e) => e.code);
const TESTRANGE = { mapId: 'testrange', botCount: 0 };

/** Join and leave `cycles` times, each from a connection of its own (so the join throttle is not what is tested). */
function churn(h, cycles) {
  for (let i = 0; i < cycles; i++) {
    const c = fakeConn();
    h.manager.handle(c, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Drifter' });
    assert.equal(c.roomCode, h.room.code, `cycle ${i + 1}: seated (${JSON.stringify(c.errors)})`);
    h.manager.handle(c, { t: C2S.LEAVE_ROOM });
  }
}

test('IdPool: fresh ids first, then given-back ones oldest first, never one a running match has seen', () => {
  const pool = new IdPool(5);
  assert.deepEqual([pool.take(), pool.take(), pool.take()], [1, 2, 3]);
  pool.release(2, false);
  assert.equal(pool.take(), 4, 'a fresh id is preferred while there is one');
  assert.equal(pool.take(), 5);
  assert.equal(pool.available, 1);
  pool.release(1, true);
  pool.release(4, false);
  assert.equal(pool.available, 2, 'the held id does not count');
  assert.deepEqual([pool.take(), pool.take(), pool.take()], [2, 4, 0], 'oldest first; 1 is held; then nothing');
  pool.releaseHeld();
  assert.equal(pool.take(), 1);
});

test('a room cannot be used up: 600 arrivals and a restless bot slider later, friends and bots still get in', () => {
  const h = createHarness({ humans: 1, bots: stubBots, start: false });
  const [host] = h.clients;
  churn(h, 300);
  for (let i = 0; i < 30; i++) {
    host.send(C2S.UPDATE_SETTINGS, { settings: { botCount: 11 } });
    host.send(C2S.UPDATE_SETTINGS, { settings: { botCount: 0 } });
  }
  assert.deepEqual(codes(host.conn), []);
  host.send(C2S.UPDATE_SETTINGS, { settings: { botCount: 5 } });
  const friend = h.join('Friend');
  assert.equal(friend.conn.roomCode, h.room.code, 'a friend still gets in');
  assert.equal(botsOf(h.room).length, 5, 'and so do the bots');
  const ids = [...h.room.players.keys()];
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => Number.isInteger(id) && id >= 1 && id <= MAX_ID), `ids stay on the wire range (${ids})`);
  assert.ok(h.room.hasHumanSlot());
  // The match plays with those ids like with any others.
  host.send(C2S.START_MATCH);
  for (const c of h.clients) c.send(C2S.LOADED);
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.ok(friend.self && friend.self.alive && friend.self.id === friend.id);
});

test('ids in ordinary use are never reused, and the host passes to whoever has been in the room longest', () => {
  const h = createHarness({ humans: 3, start: false });
  const [a, b, c] = h.clients;
  h.manager.leave(b.conn);
  const d = h.join('Fourth');
  assert.equal(d.id, 4, 'the id of the player who left is not handed out again');
  // With the fresh ids used up a newcomer gets a recycled (lower) id, but not the host's chair.
  h.room.ids.next = MAX_ID + 1;
  const e = h.join('Fifth');
  assert.equal(e.id, 2);
  h.manager.leave(a.conn);
  assert.equal(h.room.hostId, c.id, 'the longest-serving human, not the lowest id');
});

test('an id that left a running match stays out of circulation until that match is over', () => {
  const h = createHarness({ humans: 2, bots: stubBots, settings: { botCount: 2 } });
  h.run(PREROUND_MS / 1000 + 0.3);
  const pool = h.room.ids;
  pool.next = MAX_ID + 1; // every fresh id has been issued
  pool.free.push(200, 201);
  const first = h.join('First In');
  assert.equal(first.id, 200);
  h.manager.leave(first.conn);
  assert.ok(pool.held.includes(200), 'held: the match may still name it in a damage log, a grenade or the kill feed');
  const second = h.join('Second In');
  assert.equal(second.id, 201, 'the next arrival does not inherit it');
  h.manager.leave(second.conn);

  // Nothing left to hand out: a join says so in plain words instead of "room full".
  assert.equal(pool.available, 0);
  const late = fakeConn();
  h.manager.handle(late, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Too Late' });
  assert.deepEqual(codes(late), [ERR.NOT_ALLOWED]);
  assert.match(late.errors[0].message, /until its match ends/);
  assert.equal(late.roomCode, null);
  assert.equal(h.room.hasHumanSlot(), false, 'Quick Play skips it meanwhile');

  // The match ends (the private room is back in its lobby at once): everything it held is available again.
  // The match's own clock is the one that ends it (6.8): the phase's clock is the round's.
  h.match.matchEndsAt = h.match.time + 50;
  h.run(0.5);
  assert.equal(h.room.phase, 'lobby');
  assert.equal(pool.held.length, 0);
  h.manager.handle(late, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Too Late' });
  assert.equal(late.roomCode, h.room.code);
  assert.equal(botsOf(h.room).length, 2);
});

test('a kick sticks to the connection and to its address, for ten minutes, and Quick Play does not undo it', () => {
  const clock = { t: 1000 };
  const manager = new RoomManager({ now: () => clock.t, bots: stubBots });
  const host = fakeConn('198.51.100.1');
  manager.handle(host, { t: C2S.QUICK_PLAY, name: 'Host' });
  const room = manager.get(host.roomCode);
  const pest = fakeConn('203.0.113.7');
  manager.handle(pest, { t: C2S.JOIN_ROOM, code: room.code, name: 'Pest' });
  manager.handle(host, { t: C2S.KICK, id: pest.playerId });
  assert.equal(pest.roomCode, null);

  manager.handle(pest, { t: C2S.JOIN_ROOM, code: room.code, name: 'Pest' });
  assert.deepEqual(codes(pest), [ERR.NOT_ALLOWED]);
  // Reloading the page gives a new connection, not a new address.
  const reloaded = fakeConn('203.0.113.7');
  manager.handle(reloaded, { t: C2S.JOIN_ROOM, code: room.code, name: 'Honest Now' });
  assert.deepEqual(codes(reloaded), [ERR.NOT_ALLOWED]);
  assert.match(reloaded.errors[0].message, /host removed you/i);
  // Quick Play would have picked that room: the kicked player gets another one instead.
  manager.handle(reloaded, { t: C2S.QUICK_PLAY, name: 'Honest Now' });
  assert.ok(reloaded.roomCode && reloaded.roomCode !== room.code);
  manager.handle(reloaded, { t: C2S.LEAVE_ROOM });
  // Somebody else is welcome, and Quick Play still fills the room.
  const other = fakeConn('203.0.113.8');
  manager.handle(other, { t: C2S.QUICK_PLAY, name: 'Other' });
  assert.equal(other.roomCode, room.code);

  clock.t += KICK_BAR_MS + 1;
  manager.handle(pest, { t: C2S.JOIN_ROOM, code: room.code, name: 'Pest' });
  assert.equal(pest.roomCode, room.code, 'the bar runs out');
  // A player removed for inactivity, or who simply left, was never barred.
  room.removePlayer(other.playerId, 'idle');
  manager.handle(other, { t: C2S.JOIN_ROOM, code: room.code, name: 'Other' });
  assert.equal(other.roomCode, room.code);
});

test('joining is throttled per connection and per address; going over it counts as abuse', () => {
  const clock = { t: 1000 };
  const manager = new RoomManager({ now: () => clock.t });
  const host = fakeConn();
  manager.handle(host, { t: C2S.CREATE_ROOM, name: 'Host', settings: TESTRANGE });
  const room = manager.get(host.roomCode);
  const hopper = fakeConn();
  const results = [];
  for (let i = 0; i < 8; i++) {
    results.push(manager.handle(hopper, { t: C2S.JOIN_ROOM, code: room.code, name: 'Hopper' }));
    manager.handle(hopper, { t: C2S.LEAVE_ROOM });
  }
  assert.deepEqual(results, [true, true, true, true, true, false, false, false], 'five joins in thirty seconds; the rest are violations');
  assert.deepEqual(codes(hopper), [ERR.RATE_LIMIT, ERR.RATE_LIMIT, ERR.RATE_LIMIT]);
  assert.match(hopper.errors[0].message, /join/i);
  assert.equal(room.ids.next, 7, 'the refused attempts never reached the room');
  // Guessing codes is the same request and has the same budget.
  const guesser = fakeConn();
  const guesses = ['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD', 'EEEEE', 'FFFFF'].map((code) => manager.handle(guesser, { t: C2S.JOIN_ROOM, code, name: 'Guesser' }));
  assert.deepEqual(guesses, [true, true, true, true, true, false]);
  assert.deepEqual(codes(guesser), [ERR.ROOM_NOT_FOUND, ERR.ROOM_NOT_FOUND, ERR.ROOM_NOT_FOUND, ERR.ROOM_NOT_FOUND, ERR.ROOM_NOT_FOUND, ERR.RATE_LIMIT]);
  // Quick Play draws on it too.
  assert.equal(manager.handle(hopper, { t: C2S.QUICK_PLAY, name: 'Hopper' }), false);
  assert.equal(hopper.roomCode, null);
  clock.t += 30001;
  assert.equal(manager.handle(hopper, { t: C2S.JOIN_ROOM, code: room.code, name: 'Hopper' }), true);
  assert.equal(hopper.roomCode, room.code, 'allowed again after the window');

  // One address: a whole party arrives at once, a swarm of sockets does not get more than that.
  clock.t += 60000;
  let seated = 0;
  let refused = 0;
  for (let i = 0; i < 20; i++) {
    const c = fakeConn('203.0.113.20');
    const ok = manager.handle(c, { t: C2S.JOIN_ROOM, code: room.code, name: `Party ${i}` });
    if (c.roomCode) seated++;
    if (!ok) refused++;
    manager.handle(c, { t: C2S.LEAVE_ROOM });
  }
  assert.equal(seated, 16);
  assert.equal(refused, 4);
});

test('a connection that hops in and out is announced once, not every time', () => {
  const h = createHarness({ humans: 2, start: false });
  const [host, guest] = h.clients;
  const hopper = fakeConn();
  host.drain();
  host.chat.length = 0;
  const hop = () => {
    h.manager.handle(hopper, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Hopper' });
    h.manager.handle(hopper, { t: C2S.LEAVE_ROOM });
    h.clock.t += 6100; // stays under the join throttle
  };
  for (let i = 0; i < 4; i++) hop();
  host.drain();
  assert.deepEqual(host.chat.map((m) => m.text), ['Hopper joined', 'Hopper left'], 'four visits, one pair of lines');
  assert.ok(host.room.players.length === 2, 'the roster itself was kept up to date');
  h.clock.t += REJOIN_QUIET_MS;
  hop();
  host.drain();
  assert.equal(host.chat.length, 4, 'a later visit is news again');
  // Everybody else's comings and goings are announced as ever.
  host.chat.length = 0;
  h.manager.leave(guest.conn);
  host.drain();
  assert.deepEqual(host.chat.map((m) => m.text), ['Bravo One left']);
});

test('a lobby nobody touches is closed after fifteen minutes; a busy one, a match and a fresh lobby are not', () => {
  const h = createHarness({ humans: 2, start: false });
  const [a, b] = h.clients;
  const advance = (ms) => {
    h.clock.t += ms;
    h.manager.pump(h.clock.t);
    h.drain();
  };
  advance(LOBBY_IDLE_MS - 5000);
  b.send(C2S.CHAT, { text: 'still waiting for Vik' });
  advance(LOBBY_IDLE_MS - 5000);
  assert.equal(h.manager.size, 1, 'a chat line is activity');
  // A long match is not idleness, and the lobby after it starts a fresh period.
  a.send(C2S.START_MATCH);
  for (const c of h.clients) c.send(C2S.LOADED);
  h.run(PREROUND_MS / 1000 + 0.2);
  h.match.matchEndsAt = h.match.time + LOBBY_IDLE_MS * 3;
  for (let i = 0; i < 20; i++) {
    for (const c of h.clients) h.player(c).lastInputChangeAt = h.match.time + 1e9; // not the idle kick's business here
    advance(LOBBY_IDLE_MS / 10);
  }
  assert.equal(h.room.phase, 'match');
  h.match.matchEndsAt = h.match.time + 50;
  h.run(0.5);
  assert.equal(h.room.phase, 'lobby');
  advance(LOBBY_IDLE_MS - 20000);
  assert.equal(h.manager.size, 1);
  assert.equal(a.kicked, null);
  advance(21000);
  assert.equal(h.manager.size, 0, 'abandoned: closed');
  assert.deepEqual([a.kicked, b.kicked], ['idle', 'idle'], 'its players are sent back to the menu');
  assert.deepEqual([a.conn.roomCode, b.conn.roomCode], [null, null]);
  // They can open a new room straight away.
  a.send(C2S.CREATE_ROOM, { name: 'Alpha One', settings: TESTRANGE });
  assert.ok(a.conn.roomCode);
});

test('one address holds at most four rooms; on a full server an abandoned lobby makes way', () => {
  const clock = { t: 1000 };
  const manager = new RoomManager({ now: () => clock.t });
  const mine = [];
  for (let i = 0; i < MAX_ROOMS_PER_ADDRESS + 1; i++) {
    const c = fakeConn('203.0.113.30');
    manager.handle(c, { t: C2S.CREATE_ROOM, name: 'Squatter', settings: TESTRANGE });
    mine.push(c);
  }
  assert.equal(manager.size, MAX_ROOMS_PER_ADDRESS);
  assert.deepEqual(codes(mine[MAX_ROOMS_PER_ADDRESS]), [ERR.NOT_ALLOWED]);
  assert.match(mine[MAX_ROOMS_PER_ADDRESS].errors[0].message, /4 rooms/);
  manager.handle(mine[MAX_ROOMS_PER_ADDRESS], { t: C2S.QUICK_PLAY, name: 'Squatter' });
  assert.equal(manager.size, MAX_ROOMS_PER_ADDRESS, 'Quick Play is not a way around it');
  manager.handle(mine[0], { t: C2S.LEAVE_ROOM });
  manager.handle(mine[MAX_ROOMS_PER_ADDRESS], { t: C2S.CREATE_ROOM, name: 'Squatter', settings: TESTRANGE });
  assert.ok(mine[MAX_ROOMS_PER_ADDRESS].roomCode, 'closing one frees a place');

  // Fill the server with lobbies from many addresses.
  const conns = [];
  for (let i = 0; manager.size < MAX_ROOMS; i++) {
    const c = fakeConn(`198.51.100.${i}`);
    manager.handle(c, { t: C2S.CREATE_ROOM, name: 'Filler', settings: TESTRANGE });
    assert.deepEqual(c.errors, []);
    conns.push(c);
  }
  const quiet = conns[0];
  const quietCode = quiet.roomCode;
  clock.t += RECLAIM_QUIET_MS - 1000;
  for (const c of conns.slice(1)) manager.handle(c, { t: C2S.CHAT, text: 'here' });
  for (const c of mine) if (c.roomCode) manager.handle(c, { t: C2S.CHAT, text: 'here' });
  const early = fakeConn('192.0.2.1');
  manager.handle(early, { t: C2S.CREATE_ROOM, name: 'Early', settings: TESTRANGE });
  assert.deepEqual(codes(early), [ERR.SERVER_FULL], 'full, and nobody has been quiet for long enough');
  clock.t += 2000;
  const newcomer = fakeConn('192.0.2.2');
  manager.handle(newcomer, { t: C2S.QUICK_PLAY, name: 'Newcomer' });
  assert.ok(newcomer.roomCode, 'the quietest lobby made way');
  assert.equal(manager.size, MAX_ROOMS);
  assert.equal(manager.get(quietCode), null);
  assert.equal(quiet.roomCode, null);
  assert.ok(quiet.take().some((m) => m.t === 'kicked' && m.reason === 'idle'), 'its player is told');
  // A room in a match is never the one that goes.
  assert.equal(manager.get(newcomer.roomCode).phase, 'match');
  clock.t += RECLAIM_QUIET_MS * 2;
  for (const c of conns.slice(1)) manager.handle(c, { t: C2S.CHAT, text: 'here' });
  for (const c of mine) if (c.roomCode) manager.handle(c, { t: C2S.CHAT, text: 'here' });
  manager.handle(early, { t: C2S.CREATE_ROOM, name: 'Early', settings: TESTRANGE });
  assert.equal(codes(early).at(-1), ERR.SERVER_FULL);
  assert.ok(manager.get(newcomer.roomCode), 'the running match stayed');
  assert.equal(manager.size, MAX_ROOMS);
  assert.ok(MAX_PLAYERS > 0 && TICK_MS > 0);
});

test('the address behind a proxy: only a trusted proxy is believed, and its entry is read from the right', () => {
  const off = parseProxyTrust(undefined);
  const local = parseProxyTrust('1');
  const remote = parseProxyTrust('10.0.0.5, 10.0.0.6');
  const twoHops = parseProxyTrust('1', '2');
  assert.equal(off.enabled, false);
  assert.equal(parseProxyTrust('0').enabled, false);
  assert.deepEqual([local.enabled, local.proxies.size, local.hops], [true, 0, 1]);
  assert.deepEqual([...remote.proxies], ['10.0.0.5', '10.0.0.6']);
  assert.equal(parseProxyTrust('1', 'many').hops, 1);

  // No proxy configured: the socket's own address, whatever the header claims.
  assert.deepEqual(clientAddress('203.0.113.9', '1.2.3.4', off), { ip: '203.0.113.9', ignoredHeader: false, localProxy: false });
  assert.equal(clientAddress('::ffff:203.0.113.9', undefined, off).ip, '203.0.113.9');
  assert.equal(clientAddress('127.0.0.1', undefined, off).ip, '', 'this machine itself is never counted');
  assert.equal(clientAddress('::1', undefined, local).ip, '');
  // A proxy or tunnel on this machine while TRUST_PROXY is off: still not counted, but flagged so the log can say what to set.
  assert.deepEqual(clientAddress('127.0.0.1', '203.0.113.9', off), { ip: '', ignoredHeader: false, localProxy: true });
  assert.equal(clientAddress('127.0.0.1', undefined, off).localProxy, false, 'a plain local connection is not a proxy');
  assert.equal(clientAddress('127.0.0.1', '203.0.113.9', local).localProxy, false);
  // A proxy on this machine.
  assert.equal(clientAddress('127.0.0.1', '203.0.113.9', local).ip, '203.0.113.9');
  assert.equal(clientAddress('::ffff:127.0.0.1', '203.0.113.9', local).ip, '203.0.113.9');
  // An appending proxy: the client wrote the first entry itself; the proxy's own is the last.
  assert.equal(clientAddress('127.0.0.1', '6.6.6.6, 203.0.113.9', local).ip, '203.0.113.9', 'a made-up first entry buys nothing');
  assert.equal(clientAddress('127.0.0.1', ['6.6.6.6', '7.7.7.7, 203.0.113.9'], local).ip, '203.0.113.9');
  // The port reached directly, header and all: not believed, and reported so the operator can see it.
  assert.deepEqual(clientAddress('203.0.113.66', '6.6.6.6', local), { ip: '203.0.113.66', ignoredHeader: true, localProxy: false });
  // A proxy on another machine, named in TRUST_PROXY.
  assert.equal(clientAddress('10.0.0.5', '203.0.113.9', remote).ip, '203.0.113.9');
  assert.equal(clientAddress('10.0.0.7', '203.0.113.9', remote).ip, '10.0.0.7');
  // Two proxies in a row (a CDN in front of the local one): the player is the second entry from the right.
  assert.equal(clientAddress('127.0.0.1', '6.6.6.6, 203.0.113.9, 172.68.1.1', twoHops).ip, '203.0.113.9');
  assert.equal(clientAddress('127.0.0.1', '203.0.113.9, 172.68.1.1', twoHops).ip, '203.0.113.9', 'a chain exactly hops long is believed');
  // A chain shorter than the configured hops was not written by all of them: its only entry may be
  // the client's own, so it is not believed at all and the socket peer is counted instead (CRITIQUE 15.3, fail closed).
  assert.deepEqual(clientAddress('127.0.0.1', '203.0.113.9', twoHops), { ip: '', ignoredHeader: true, localProxy: false });
  assert.equal(clientAddress('10.0.0.5', '203.0.113.9', parseProxyTrust('10.0.0.5', '2')).ip, '10.0.0.5', 'a named proxy with a short chain: counted by its own address, not the header');
  assert.equal(clientAddress('127.0.0.1', 'x'.repeat(500), local).ip.length, 64);
});
