// The pre-round of a fresh Quick Play room (CONTRACT 6.3 step 2; firstrun-1, 2026-11-26): the countdown
// starts when the room's human reports `loaded`, and it is the whole pre-round, PREROUND_MS, as PLAY AGAIN
// gets (the 2 s short pre-round of 2026-11-23 left a newcomer 1.2-1.9 s: the controls card, the team
// splash and the Rise rule were gone before anyone could read them). An opener still loading when
// LOAD_WAIT_MS runs out starts the pre-round without them; their load restarts it once, PREROUND_MS from
// then, so one slow client holds the room LOAD_WAIT_MS + 2 x PREROUND_MS at most. Everyone else is
// unchanged: a second human who loads with the opener, a private room, the room's next match get
// PREROUND_MS; a human who joins a running pre-round gets what is left of it; a match in progress is joined live.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/roomManager.js';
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
    clock,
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
/** What is left of the pre-round, as the match has it now. */
const preroundOf = (match) => match.phaseEndsAt - match.time;

test('a fresh Quick Play room with one human: the whole pre-round from their load, as PLAY AGAIN gets', () => {
  const w = world();
  const a = quick(w, 'Solo');
  const room = w.manager.get(a.roomCode);
  assert.equal(room.match.quickStart, true);
  assert.equal(room.match.phase, PHASE.LOADING);
  // However long the client takes (under LOAD_WAIT_MS), nothing counts down before it says loaded.
  w.pumpFor(LOAD_WAIT_MS - 1500);
  assert.equal(room.match.phase, PHASE.LOADING);
  loaded(w, a);
  const loadedAt = w.clock.t;
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  w.pumpFor(PREROUND_MS - 200);
  assert.equal(room.match.phase, PHASE.PREROUND, `still the pre-round ${w.clock.t - loadedAt} ms after the load`);
  w.pumpFor(300);
  assert.equal(room.match.phase, PHASE.LIVE);
});

test('a new profile\'s guided first match (Rise) is a fresh Quick Play room too: the whole pre-round', () => {
  const w = world();
  const a = quick(w, 'Newbie', { matches: 0, rating: 1000 });
  const room = w.manager.get(a.roomCode);
  assert.equal(room.match.guided, true);
  assert.equal(room.settings.mode, 'rise');
  loaded(w, a);
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(preroundOf(room.match) > PREROUND_MS - 3 * TICK_MS, `pre-round of ${preroundOf(room.match)} ms`);
});

test('a second human who loads with the opener: the normal pre-round', () => {
  const w = world();
  const a = quick(w, 'Opener');
  const b = quick(w, 'Second');
  assert.equal(b.roomCode, a.roomCode, 'Quick Play seats the second player in the loading match');
  const room = w.manager.get(a.roomCode);
  loaded(w, a, b);
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(preroundOf(room.match) > PREROUND_MS - 3 * TICK_MS);
});

test('a human who joins a running pre-round gets what is left of it; the round is not held for them', () => {
  const w = world();
  const a = quick(w, 'Opener');
  const room = w.manager.get(a.roomCode);
  loaded(w, a);
  w.pumpFor(2 * TICK_MS);
  const ends = room.match.phaseEndsAt;
  w.pumpFor(1500);
  const b = quick(w, 'Joiner');
  assert.equal(b.roomCode, room.code);
  loaded(w, b);
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phaseEndsAt, ends);
  w.pumpFor(PREROUND_MS);
  assert.equal(room.match.phase, PHASE.LIVE);
});

test('a private room, and a Quick Play room\'s next match: the normal pre-round, never restarted', () => {
  const w = world();
  const host = fakeConn();
  w.manager.handle(host, { t: C2S.CREATE_ROOM, name: 'Host', settings: { mapId: 'testrange', isPublic: false } });
  w.manager.handle(host, { t: C2S.START_MATCH });
  const priv = w.manager.get(host.roomCode);
  assert.equal(priv.match.quickStart, false);
  // Late past LOAD_WAIT_MS: a private room's pre-round is not restarted for its host.
  w.pumpFor(LOAD_WAIT_MS + 2000);
  assert.equal(priv.match.phase, PHASE.PREROUND);
  const privEnds = priv.match.phaseEndsAt;
  loaded(w, host);
  w.pumpFor(2 * TICK_MS);
  assert.equal(priv.match.phaseEndsAt, privEnds);

  const a = quick(w, 'Again');
  const room = w.manager.get(a.roomCode);
  loaded(w, a);
  w.pumpFor(PREROUND_MS + 200);
  assert.equal(room.match.phase, PHASE.LIVE);
  room.match.phaseEndsAt = room.match.time + 50;
  w.pumpFor(300);
  assert.equal(room.match.phase, PHASE.POST);
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Again' });
  assert.equal(a.roomCode, room.code, 'the room\'s own next match');
  assert.equal(room.match.quickStart, false);
  loaded(w, a);
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(preroundOf(room.match) > PREROUND_MS - 3 * TICK_MS);
});

test('an opener still loading when LOAD_WAIT_MS runs out: the pre-round starts without them and restarts once from their load', () => {
  const w = world();
  const a = quick(w, 'Slow');
  const room = w.manager.get(a.roomCode);
  w.pumpFor(LOAD_WAIT_MS + 100);
  assert.equal(room.match.phase, PHASE.PREROUND);
  const first = room.match.phaseEndsAt;
  w.pumpFor(3000);
  loaded(w, a);
  const loadedAt = w.clock.t;
  w.pumpFor(2 * TICK_MS);
  assert.ok(room.match.phaseEndsAt > first, 'restarted');
  assert.ok(room.match.phaseEndsAt >= loadedAt + PREROUND_MS - TICK_MS && room.match.phaseEndsAt <= loadedAt + PREROUND_MS + TICK_MS, `ends ${room.match.phaseEndsAt - loadedAt} ms after the load`);
  w.pumpFor(PREROUND_MS - 300);
  assert.equal(room.match.phase, PHASE.PREROUND);
  w.pumpFor(400);
  assert.equal(room.match.phase, PHASE.LIVE);
});

test('the cap: an opener who loads as the deadline\'s pre-round ends holds the room LOAD_WAIT_MS + 2 x PREROUND_MS at most; one who loads later joins live', () => {
  const w = world();
  const a = quick(w, 'Slowest');
  const room = w.manager.get(a.roomCode);
  const start = room.match.startTime;
  w.pumpFor(LOAD_WAIT_MS + PREROUND_MS - 100);
  assert.equal(room.match.phase, PHASE.PREROUND);
  loaded(w, a);
  w.pumpFor(2 * TICK_MS);
  assert.ok(room.match.phaseEndsAt - start <= LOAD_WAIT_MS + 2 * PREROUND_MS, `held ${room.match.phaseEndsAt - start} ms`);
  w.pumpFor(PREROUND_MS + 100);
  assert.equal(room.match.phase, PHASE.LIVE);

  const w2 = world();
  const b = quick(w2, 'Later');
  const room2 = w2.manager.get(b.roomCode);
  w2.pumpFor(LOAD_WAIT_MS + PREROUND_MS + 200);
  assert.equal(room2.match.phase, PHASE.LIVE);
  loaded(w2, b);
  w2.pumpFor(2 * TICK_MS);
  assert.equal(room2.match.phase, PHASE.LIVE, 'a match in progress is joined live, as before');
});

test('never restarted while another loaded human waits in the pre-round', () => {
  const w = world();
  const a = quick(w, 'Opener');
  const b = quick(w, 'Ready');
  assert.equal(b.roomCode, a.roomCode);
  const room = w.manager.get(a.roomCode);
  loaded(w, b);
  w.pumpFor(LOAD_WAIT_MS + 100);
  assert.equal(room.match.phase, PHASE.PREROUND);
  const ends = room.match.phaseEndsAt;
  w.pumpFor(2000);
  loaded(w, a);
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phaseEndsAt, ends, 'the loaded player is not kept waiting for the late one');
});
