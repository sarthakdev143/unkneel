// The short pre-round of a fresh Quick Play room (CONTRACT 6.3 step 2): a room Quick Play opens for a
// player, whose first match has that player as its only human, goes live QUICK_PREROUND_MS after they
// load, never PREROUND_MS: time to gameplay is what CrazyGames measures (Sandhaven's cold load is near its
// 20 s limit). It is counted from that player's `loaded`, so they always get the whole of it (firstrun-1,
// 2026-11-26: a cold opener past LOAD_WAIT_MS had been left 1.2-1.5 s of it, the rest of a pre-round that
// began without them). Anything else keeps the normal pre-round: a second human loading with them, a
// private room, the room's next match; a human who joins a running pre-round gets what is left of it.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/roomManager.js';
import { QUICK_PREROUND_MS, QUICK_LOAD_WAIT_MS, preroundMs } from '../server/matchFlow.js';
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

test('a fresh Quick Play room with one human: QUICK_PREROUND_MS, counted from their load, then the round is live', () => {
  assert.ok(QUICK_PREROUND_MS < PREROUND_MS);
  assert.equal(QUICK_PREROUND_MS, 2000);
  const w = world();
  const a = quick(w, 'Solo');
  const room = w.manager.get(a.roomCode);
  assert.equal(room.match.quickStart, true);
  // However long the client takes (under LOAD_WAIT_MS), nothing counts down before it says loaded.
  w.pumpFor(LOAD_WAIT_MS - 1500);
  assert.equal(room.match.phase, PHASE.LOADING);
  loaded(w, a);
  const loadedAt = w.clock.t;
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(room.match.phaseEndsAt >= loadedAt + QUICK_PREROUND_MS && room.match.phaseEndsAt <= loadedAt + QUICK_PREROUND_MS + 2 * TICK_MS, `ends ${room.match.phaseEndsAt - loadedAt} ms after the load`);
  w.pumpFor(QUICK_PREROUND_MS - 150);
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
  w.pumpFor(2 * TICK_MS);
  assert.ok(preroundOf(room.match) <= QUICK_PREROUND_MS && preroundOf(room.match) > QUICK_PREROUND_MS - 3 * TICK_MS);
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
  assert.ok(preroundOf(room.match) > QUICK_PREROUND_MS, 'two humans: PREROUND_MS');
  assert.equal(preroundMs(room.match), PREROUND_MS);
});

test('a human who joins the short pre-round gets what is left of it; the round is not held for them', () => {
  const w = world();
  const a = quick(w, 'Opener');
  const room = w.manager.get(a.roomCode);
  loaded(w, a);
  w.pumpFor(2 * TICK_MS);
  const ends = room.match.phaseEndsAt;
  w.pumpFor(500);
  const b = quick(w, 'Joiner');
  assert.equal(b.roomCode, room.code);
  loaded(w, b);
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phaseEndsAt, ends);
  w.pumpFor(QUICK_PREROUND_MS);
  assert.equal(room.match.phase, PHASE.LIVE);
});

test('a private room, and a Quick Play room\'s next match: the normal pre-round, never restarted', () => {
  const w = world();
  const host = fakeConn();
  w.manager.handle(host, { t: C2S.CREATE_ROOM, name: 'Host', settings: { mapId: 'testrange', isPublic: false } });
  w.manager.handle(host, { t: C2S.START_MATCH });
  const priv = w.manager.get(host.roomCode);
  assert.equal(priv.match.quickStart, false);
  w.pumpFor(LOAD_WAIT_MS + 2000);
  assert.equal(priv.match.phase, PHASE.PREROUND);
  const privEnds = priv.match.phaseEndsAt;
  loaded(w, host);
  w.pumpFor(2 * TICK_MS);
  assert.equal(priv.match.phaseEndsAt, privEnds, 'a late host does not restart a private room\'s pre-round');

  const a = quick(w, 'Again');
  const room = w.manager.get(a.roomCode);
  loaded(w, a);
  w.pumpFor(QUICK_PREROUND_MS + 200);
  assert.equal(room.match.phase, PHASE.LIVE);
  // The match's own clock ends it (6.8): the phase's clock is the round's.
  room.match.matchEndsAt = room.match.time + 50;
  w.pumpFor(300);
  assert.equal(room.match.phase, PHASE.POST);
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Again' });
  assert.equal(a.roomCode, room.code, 'the room\'s own next match');
  assert.equal(room.match.quickStart, false);
  loaded(w, a);
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(preroundOf(room.match) > QUICK_PREROUND_MS, 'not a fresh room: PREROUND_MS');
});

test('an opener still loading when the load wait runs out (QUICK_LOAD_WAIT_MS, alone in a room that is not guided): their load restarts the pre-round at QUICK_PREROUND_MS from then (shorter)', () => {
  const w = world();
  const a = quick(w, 'Slow');
  const room = w.manager.get(a.roomCode);
  w.pumpFor(QUICK_LOAD_WAIT_MS + 100);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(preroundOf(room.match) > PREROUND_MS - 200, 'begun without them: the full one');
  w.pumpFor(300);
  loaded(w, a);
  const loadedAt = w.clock.t;
  w.pumpFor(2 * TICK_MS);
  assert.ok(Math.abs(room.match.phaseEndsAt - (loadedAt + QUICK_PREROUND_MS)) <= TICK_MS, `ends ${room.match.phaseEndsAt - loadedAt} ms after the load`);
  w.pumpFor(QUICK_PREROUND_MS + 100);
  assert.equal(room.match.phase, PHASE.LIVE);
});

test('an opener who loads as that pre-round runs out still gets the whole QUICK_PREROUND_MS (firstrun-1: 1.2-1.5 s); the room is held QUICK_LOAD_WAIT_MS + PREROUND_MS + QUICK_PREROUND_MS at most', () => {
  const w = world();
  const a = quick(w, 'Slowest');
  const room = w.manager.get(a.roomCode);
  const start = room.match.startTime;
  w.pumpFor(QUICK_LOAD_WAIT_MS + PREROUND_MS - 500);
  assert.equal(room.match.phase, PHASE.PREROUND);
  loaded(w, a);
  const loadedAt = w.clock.t;
  w.pumpFor(2 * TICK_MS);
  assert.ok(room.match.phaseEndsAt >= loadedAt + QUICK_PREROUND_MS - TICK_MS, `the whole short pre-round: ${room.match.phaseEndsAt - loadedAt} ms`);
  assert.ok(room.match.phaseEndsAt - start <= QUICK_LOAD_WAIT_MS + PREROUND_MS + QUICK_PREROUND_MS, `held ${room.match.phaseEndsAt - start} ms`);
  w.pumpFor(QUICK_PREROUND_MS - 300);
  assert.equal(room.match.phase, PHASE.PREROUND);
  w.pumpFor(400);
  assert.equal(room.match.phase, PHASE.LIVE);

  const w2 = world();
  const b = quick(w2, 'Later');
  const room2 = w2.manager.get(b.roomCode);
  w2.pumpFor(QUICK_LOAD_WAIT_MS + PREROUND_MS + 200);
  assert.equal(room2.match.phase, PHASE.LIVE);
  loaded(w2, b);
  w2.pumpFor(2 * TICK_MS);
  assert.equal(room2.match.phase, PHASE.LIVE, 'a match already live is joined live');
});

test('never restarted while another human is in the match', () => {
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
  assert.equal(room.match.phaseEndsAt, ends, 'the loaded player is not kept waiting, nor cut short, for the late one');
});

test('load-3: a lone opener of a fresh Quick Play room (not guided) is waited for QUICK_LOAD_WAIT_MS (20 s): loading at 16 s, it gets the whole short pre-round from its load, and no body (no bot) is in play before it', () => {
  assert.equal(QUICK_LOAD_WAIT_MS, 20000);
  assert.ok(QUICK_LOAD_WAIT_MS > LOAD_WAIT_MS);
  const w = world();
  const a = quick(w, 'Returning');
  const room = w.manager.get(a.roomCode);
  assert.equal(room.match.guided, false);
  w.pumpFor(16000);
  assert.equal(room.match.phase, PHASE.LOADING, 'past LOAD_WAIT_MS: still waiting for its only human');
  assert.equal([...room.match.players.values()].filter((p) => p.hasEntity).length, 0, 'nobody spawned: the bots cannot score');
  assert.deepEqual(room.match.teamScores, [0, 0]);
  loaded(w, a);
  const loadedAt = w.clock.t;
  w.pumpFor(2 * TICK_MS);
  assert.equal(room.match.phase, PHASE.PREROUND);
  assert.ok(Math.abs(room.match.phaseEndsAt - (loadedAt + QUICK_PREROUND_MS)) <= 2 * TICK_MS, `the whole countdown: ${room.match.phaseEndsAt - loadedAt} ms`);
  w.pumpFor(QUICK_PREROUND_MS - 200);
  assert.equal(room.match.phase, PHASE.PREROUND);
  w.pumpFor(300);
  assert.equal(room.match.phase, PHASE.LIVE);
});

test('load-3: a second human seated while the opener loads brings the wait back to LOAD_WAIT_MS (nobody else waits 20 s), and keeps it there once seated', () => {
  const w = world();
  const a = quick(w, 'Opener');
  const room = w.manager.get(a.roomCode);
  w.pumpFor(3000);
  const b = quick(w, 'Second');
  assert.equal(b.roomCode, a.roomCode, 'Quick Play seats them in the loading match');
  loaded(w, b);
  w.pumpFor(LOAD_WAIT_MS - 3000 + 100);
  assert.equal(room.match.phase, PHASE.PREROUND, 'LOAD_WAIT_MS from the match start, as before');

  // Seated after LOAD_WAIT_MS has passed: the room starts at once; and a second human who leaves again does not
  // bring the long wait back.
  const w2 = world();
  const c = quick(w2, 'Opener');
  const room2 = w2.manager.get(c.roomCode);
  w2.pumpFor(LOAD_WAIT_MS + 2000);
  assert.equal(room2.match.phase, PHASE.LOADING);
  const d = quick(w2, 'Late');
  assert.equal(d.roomCode, c.roomCode);
  w2.pumpFor(2 * TICK_MS);
  assert.equal(room2.match.phase, PHASE.PREROUND, 'past LOAD_WAIT_MS with two humans: the pre-round begins');

  const w3 = world();
  const e = quick(w3, 'Opener');
  const room3 = w3.manager.get(e.roomCode);
  const f = quick(w3, 'Passing');
  assert.equal(f.roomCode, e.roomCode);
  w3.pumpFor(1000);
  w3.manager.handle(f, { t: C2S.LEAVE_ROOM });
  w3.pumpFor(LOAD_WAIT_MS);
  assert.equal(room3.match.phase, PHASE.PREROUND, 'once a second human was seated, LOAD_WAIT_MS');
});

test('load-3: a guided first match and a private room keep LOAD_WAIT_MS', () => {
  const w = world();
  const a = quick(w, 'Newbie', { matches: 0, rating: 1000 });
  const room = w.manager.get(a.roomCode);
  assert.equal(room.match.guided, true);
  w.pumpFor(LOAD_WAIT_MS + 100);
  assert.equal(room.match.phase, PHASE.PREROUND, 'guided: unchanged');
  const host = fakeConn();
  w.manager.handle(host, { t: C2S.CREATE_ROOM, name: 'Host', settings: { mapId: 'testrange', isPublic: false } });
  w.manager.handle(host, { t: C2S.START_MATCH });
  const priv = w.manager.get(host.roomCode);
  w.pumpFor(LOAD_WAIT_MS + 100);
  assert.equal(priv.match.phase, PHASE.PREROUND, 'private: unchanged');
});
