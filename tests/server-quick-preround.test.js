// The short pre-round (CONTRACT 6.3 step 2): a room Quick Play opens for a player, whose first
// match has that player as its only human, goes live QUICK_PREROUND_MS after they load, not
// PREROUND_MS. Anything else keeps the normal pre-round: a second human loading with them, a
// private room, the room's next match; a human who joins that short pre-round gets what is left.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/roomManager.js';
import { QUICK_PREROUND_MS, preroundMs } from '../server/matchFlow.js';
import { fakeConn } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { C2S } from '../shared/protocol.js';
import { LOAD_WAIT_MS, PHASE, PREROUND_MS, TICK_MS } from '../shared/constants.js';

before(async () => {
  await initMaps({ build: true });
});

const stubBots = {
  BOT_NAMES: Array.from({ length: 40 }, (_, i) => `Callsign${i + 1}`),
  prepareBots() {},
  createBotBrain: () => ({ think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} }),
};

function world() {
  const clock = { t: 1000 };
  const manager = new RoomManager({ now: () => clock.t, bots: stubBots });
  return {
    manager,
    pumpFor(ms) {
      for (let t = 0; t < ms; t += TICK_MS) {
        clock.t += TICK_MS;
        manager.pump(clock.t);
      }
    },
  };
}

const quick = (w, name, skill = null) => {
  const conn = fakeConn();
  if (skill) conn.skill = skill;
  w.manager.handle(conn, { t: C2S.QUICK_PLAY, name });
  return conn;
};
const loaded = (w, ...conns) => conns.forEach((c) => w.manager.handle(c, { t: C2S.LOADED }));
/** The pre-round's length as the match set it on the tick it began. */
const preroundOf = (match) => match.phaseEndsAt - match.time;

test('a fresh Quick Play room with one human: the pre-round is QUICK_PREROUND_MS, then the round is live', () => {
  assert.ok(QUICK_PREROUND_MS < PREROUND_MS);
  const w = world();
  const a = quick(w, 'Solo');
  const room = w.manager.get(a.roomCode);
  assert.equal(room.match.quickStart, true);
  assert.equal(room.match.phase, PHASE.LOADING);
  loaded(w, a);
  w.pumpFor(3 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  const left = preroundOf(room.match);
  assert.ok(left <= QUICK_PREROUND_MS && left > QUICK_PREROUND_MS - 4 * TICK_MS, `pre-round of ${left} ms`);
  w.pumpFor(QUICK_PREROUND_MS - 100);
  assert.equal(room.match.phase, PHASE.PREROUND);
  w.pumpFor(200);
  assert.equal(room.match.phase, PHASE.LIVE);
});

test('a new profile\'s guided first match is a fresh Quick Play room too: the short pre-round', () => {
  const w = world();
  const a = quick(w, 'Newbie', { matches: 0, rating: 1000 });
  const room = w.manager.get(a.roomCode);
  assert.equal(room.match.guided, true);
  loaded(w, a);
  w.pumpFor(3 * TICK_MS);
  assert.ok(preroundOf(room.match) <= QUICK_PREROUND_MS);
});

test('a second human who loads with the opener: the normal pre-round', () => {
  const w = world();
  const a = quick(w, 'Opener');
  const b = quick(w, 'Second');
  assert.equal(b.roomCode, a.roomCode, 'Quick Play seats the second player in the loading match');
  const room = w.manager.get(a.roomCode);
  loaded(w, a, b);
  w.pumpFor(3 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(preroundOf(room.match) > QUICK_PREROUND_MS, 'two humans: PREROUND_MS');
  assert.equal(preroundMs(room.match), PREROUND_MS);
});

test('a human who joins the short pre-round gets what is left of it; the round is not held for them', () => {
  const w = world();
  const a = quick(w, 'Opener');
  const room = w.manager.get(a.roomCode);
  loaded(w, a);
  w.pumpFor(3 * TICK_MS);
  const ends = room.match.phaseEndsAt;
  w.pumpFor(500);
  const b = quick(w, 'Joiner');
  assert.equal(b.roomCode, room.code);
  loaded(w, b);
  w.pumpFor(3 * TICK_MS);
  assert.equal(room.match.phaseEndsAt, ends);
  w.pumpFor(QUICK_PREROUND_MS);
  assert.equal(room.match.phase, PHASE.LIVE);
});

test('a private room, and a Quick Play room\'s next match: the normal pre-round', () => {
  const w = world();
  const host = fakeConn();
  w.manager.handle(host, { t: C2S.CREATE_ROOM, name: 'Host', settings: { mapId: 'testrange', isPublic: false } });
  w.manager.handle(host, { t: C2S.START_MATCH });
  const priv = w.manager.get(host.roomCode);
  assert.equal(priv.match.quickStart, false);
  loaded(w, host);
  w.pumpFor(3 * TICK_MS);
  assert.ok(preroundOf(priv.match) > QUICK_PREROUND_MS);

  const a = quick(w, 'Again');
  const room = w.manager.get(a.roomCode);
  loaded(w, a);
  w.pumpFor(QUICK_PREROUND_MS + 200);
  assert.equal(room.match.phase, PHASE.LIVE);
  room.match.phaseEndsAt = room.match.time + 50;
  w.pumpFor(300);
  assert.equal(room.match.phase, PHASE.POST);
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Again' });
  assert.equal(a.roomCode, room.code, 'the room\'s own next match');
  assert.equal(room.match.quickStart, false);
  loaded(w, a);
  w.pumpFor(3 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(preroundOf(room.match) > QUICK_PREROUND_MS, 'not a fresh room: PREROUND_MS');
});

test('an opener still loading when LOAD_WAIT_MS runs out: the normal pre-round until they load, then QUICK_PREROUND_MS from their load', () => {
  const w = world();
  const a = quick(w, 'Slow');
  const room = w.manager.get(a.roomCode);
  w.pumpFor(LOAD_WAIT_MS + 100);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(preroundOf(room.match) > PREROUND_MS - 200, `pre-round of ${preroundOf(room.match)} ms`);
  // When they load during it, they get QUICK_PREROUND_MS from then, not the rest of the long one.
  w.pumpFor(300);
  loaded(w, a);
  w.pumpFor(3 * TICK_MS);
  assert.ok(preroundOf(room.match) <= QUICK_PREROUND_MS, `left ${preroundOf(room.match)} ms after loading`);
  assert.ok(preroundOf(room.match) > QUICK_PREROUND_MS - 4 * TICK_MS);
  w.pumpFor(QUICK_PREROUND_MS + 100);
  assert.equal(room.match.phase, PHASE.LIVE);
});

test('RISE · NEW MODE: a fresh Rise room Quick Play opens has the short pre-round too', () => {
  const w = world();
  const a = fakeConn();
  w.manager.handle(a, { t: C2S.QUICK_PLAY, name: 'Riser', mode: 'rise' });
  const room = w.manager.get(a.roomCode);
  assert.equal(room.settings.mode, 'rise');
  assert.equal(room.match.quickStart, true);
  loaded(w, a);
  w.pumpFor(3 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(preroundOf(room.match) <= QUICK_PREROUND_MS);
});
