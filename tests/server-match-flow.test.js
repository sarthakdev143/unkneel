// The match flow (CONTRACT 4.2, 6.1): PLAY goes straight into a match; when a match ends everyone
// who played it is on their summary until they choose, and nothing moves them on a timer. Public:
// PLAY AGAIN moves only that player (the room's next match when it runs, another public match, or
// the room's next match started now with bots); a summary left alone for SUMMARY_IDLE_MS sends the
// player Home. Private: the room is back in its lobby at once; BACK TO ROOM is each player's own
// way back, and the host's START takes only the players who are back.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, MAX_ROOMS } from '../server/roomManager.js';
import { LOBBY_IDLE_MS } from '../server/room.js';
import { createHarness, fakeConn } from '../server/testkit.js';
import { initMaps, selectableMaps } from '../shared/maps/index.js';
import { C2S, S2C } from '../shared/protocol.js';
import { ERR, PHASE, PREROUND_MS, TICK_MS, SUMMARY_IDLE_MS } from '../shared/constants.js';

before(async () => {
  await initMaps({ build: true });
});

const stubBots = {
  BOT_NAMES: Array.from({ length: 40 }, (_, i) => `Callsign${i + 1}`),
  prepareBots() {},
  createBotBrain: () => ({ think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} }),
};

/** A RoomManager on a synthetic clock, with helpers to pump it. */
function world() {
  const clock = { t: 1000 };
  const manager = new RoomManager({ now: () => clock.t, bots: stubBots });
  return {
    clock,
    manager,
    /** Pump the loop tick by tick for `ms`. */
    pumpFor(ms) {
      for (let t = 0; t < ms; t += TICK_MS) {
        clock.t += TICK_MS;
        manager.pump(clock.t);
      }
    },
    /** Jump the clock in large steps (only the slow housekeeping matters then). */
    skip(ms, step = 500) {
      for (let t = 0; t < ms; t += step) {
        clock.t += step;
        manager.pump(clock.t);
      }
    },
  };
}

/** Quick Play for a fresh connection. */
function quick(w, name, ip = '') {
  const conn = fakeConn(ip);
  w.manager.handle(conn, { t: C2S.QUICK_PLAY, name });
  return conn;
}

/** Load everyone in `conns`, play past the pre-round and end the match by the clock. */
function finish(w, room, conns) {
  for (const c of conns) w.manager.handle(c, { t: C2S.LOADED });
  w.pumpFor(PREROUND_MS + 200);
  assert.equal(room.match.phase, PHASE.LIVE);
  // The match's own clock ends it (6.8): the phase's clock is the round's.
  room.match.matchEndsAt = room.match.time + 50;
  w.pumpFor(300);
  assert.equal(room.match.phase, PHASE.POST);
}

const types = (msgs) => msgs.map((m) => m.t);
const rowOf = (room, conn) => room.getState().players.find((p) => p.id === conn.playerId);

test('Quick Play: the first roomState already says match (no lobby on the way), then matchStart', () => {
  const w = world();
  const a = quick(w, 'Rook');
  const got = a.take();
  const states = got.filter((m) => m.t === S2C.ROOM_STATE);
  assert.ok(states.length > 0);
  assert.ok(states.every((m) => m.room.phase === 'match'), `every roomState says match (${states.map((m) => m.room.phase)})`);
  assert.ok(got.findIndex((m) => m.t === S2C.ROOM_STATE) < got.findIndex((m) => m.t === S2C.MATCH_START), 'roomState, then matchStart');
  const room = w.manager.get(a.roomCode);
  assert.equal(room.settings.isPublic, true);
  assert.equal(room.phase, 'match');
});

test('Quick Play never lands in a room on its summary (POST) or in a lobby: it opens a room that plays now', () => {
  const w = world();
  const a = quick(w, 'First');
  const a2 = quick(w, 'Second');
  const ending = w.manager.get(a.roomCode);
  assert.equal(a2.roomCode, ending.code, 'a running public match takes the next player');
  finish(w, ending, [a, a2]);

  // A hosted public room waiting in its lobby, with more humans.
  const host = fakeConn();
  const guest = fakeConn();
  w.manager.handle(host, { t: C2S.CREATE_ROOM, name: 'Open Host', settings: { mapId: 'testrange', isPublic: true } });
  w.manager.handle(guest, { t: C2S.JOIN_ROOM, name: 'Open Guest', code: host.roomCode });
  const waiting = w.manager.get(host.roomCode);
  assert.equal(waiting.phase, 'lobby');

  const b = quick(w, 'Newcomer');
  assert.ok(b.roomCode);
  assert.notEqual(b.roomCode, ending.code, 'not the finished match');
  assert.notEqual(b.roomCode, waiting.code, 'not the lobby');
  const got = b.take();
  assert.ok(got.some((m) => m.t === S2C.MATCH_START), 'straight into a match');
  assert.ok(got.filter((m) => m.t === S2C.ROOM_STATE).every((m) => m.room.phase === 'match'));
  assert.equal(w.manager.get(b.roomCode).match.phase, PHASE.LOADING);
});

test('a public match end never restarts the room or sends it to a lobby on its own; the finished match is no longer stepped or snapshotted', () => {
  const w = world();
  const a = quick(w, 'Stays');
  const b = quick(w, 'Also Stays');
  const room = w.manager.get(a.roomCode);
  finish(w, room, [a, b]);
  assert.equal(rowOf(room, a).onSummary, true, 'everyone who played is on their summary');
  assert.equal(rowOf(room, b).onSummary, true);
  const match = room.match;
  const tick = match.tick;
  a.take();
  b.take();
  // Nine and a half minutes: well past every old timer (the 20 s end screen, the 8 s requeue).
  w.skip(SUMMARY_IDLE_MS - 30000);
  assert.equal(w.manager.get(room.code), room, 'the room is still there');
  assert.equal(room.phase, 'match');
  assert.equal(room.match, match, 'the same finished match');
  assert.equal(room.match.phase, PHASE.POST);
  assert.equal(room.matchesPlayed, 1, 'no restart');
  assert.equal(match.tick, tick, 'the finished match is not stepped');
  for (const c of [a, b]) {
    const got = types(c.take());
    assert.ok(!got.includes(S2C.MATCH_START), 'no new match');
    assert.ok(!got.includes(S2C.SNAPSHOT), 'no snapshots on the summary');
    assert.ok(!got.includes(S2C.KICKED));
    assert.equal(c.roomCode, room.code);
  }
});

test('Play again moves only that player: the room\'s next match starts with them and the bots, the others stay on their summary until they choose; a later Play again joins that match (rivals stay together)', () => {
  const w = world();
  const a = quick(w, 'Again');
  const b = quick(w, 'Reader');
  const room = w.manager.get(a.roomCode);
  finish(w, room, [a, b]);
  const played = room.settings.mapId;
  const firstMatch = room.match;
  a.take();
  b.take();
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Again' });
  assert.deepEqual(a.errors, []);
  assert.equal(a.roomCode, room.code, 'nothing else plays: the same room, its next match');
  assert.notEqual(room.match, firstMatch);
  assert.equal(room.match.phase, PHASE.LOADING);
  assert.equal(room.matchesPlayed, 2);
  if (selectableMaps().length > 1) assert.notEqual(room.settings.mapId, played, 'on the next map');
  assert.ok(room.match.players.has(a.playerId), 'the player who pressed is in it');
  assert.ok(!room.match.players.has(b.playerId), 'the one who did not is not');
  assert.ok([...room.match.players.values()].some((p) => p.room.isBot), 'with the bots');
  const gotA = a.take();
  assert.ok(gotA.some((m) => m.t === S2C.MATCH_START));
  assert.ok(gotA.filter((m) => m.t === S2C.ROOM_STATE).every((m) => m.room.phase === 'match'), 'never a lobby');
  // The reader is untouched: still on the summary, nothing pulls them in.
  w.pumpFor(PREROUND_MS + 1000);
  const gotB = b.take();
  assert.ok(!gotB.some((m) => m.t === S2C.MATCH_START), 'no matchStart for those who stay');
  assert.ok(!gotB.some((m) => m.t === S2C.SNAPSHOT), 'and no snapshots of a match they are not in');
  assert.equal(rowOf(room, b).onSummary, true);
  assert.equal(rowOf(room, a).onSummary, false);
  // The reader plays again later: into the match the rival started.
  w.manager.handle(b, { t: C2S.PLAY_AGAIN, name: 'Reader' });
  assert.equal(b.roomCode, room.code);
  assert.ok(b.take().some((m) => m.t === S2C.MATCH_START), 'joins it in progress');
  assert.ok(room.match.players.has(b.playerId));
  assert.equal(room.matchesPlayed, 2, 'no restart for them');
  // A repeated press changes nothing.
  w.manager.handle(b, { t: C2S.PLAY_AGAIN, name: 'Reader' });
  assert.deepEqual(b.errors, []);
  assert.equal(room.matchesPlayed, 2);
});

test('Play again prefers its own room\'s running match, then another public match with a seat; the finished room closes with its last player', () => {
  const w = world();
  const a = quick(w, 'Old Room');
  const old = w.manager.get(a.roomCode);
  finish(w, old, [a]);
  // Another public match is playing now.
  const c = quick(w, 'Elsewhere');
  const other = w.manager.get(c.roomCode);
  assert.notEqual(other, old);
  a.take();
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Old Room' });
  assert.equal(a.roomCode, other.code, 'its own room has no match running: the public match that does');
  const got = a.take();
  assert.ok(got.some((m) => m.t === S2C.MATCH_START));
  assert.ok(got.filter((m) => m.t === S2C.ROOM_STATE).every((m) => m.room.code === other.code && m.room.phase === 'match'), 'only the new room, never a lobby');
  assert.equal(w.manager.get(old.code), null, 'the finished room went with its last player');
});

test('Play again from a summary that cannot be served (join budget spent) keeps the player in its room, on the summary', () => {
  const w = world();
  const a = quick(w, 'Busy');
  const room = w.manager.get(a.roomCode);
  finish(w, room, [a]);
  // Spend the rest of the join budget (5 per 30 s per connection; the first Quick Play took one).
  for (let i = 0; i < 4; i++) w.manager._joins.take(a, w.clock.t);
  a.errors.length = 0;
  const ok = w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Busy' });
  assert.equal(ok, false, 'counted as over budget');
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.RATE_LIMIT]);
  assert.equal(a.roomCode, room.code, 'still in the finished room');
  assert.equal(room.match.phase, PHASE.POST);
  assert.equal(rowOf(room, a).onSummary, true, 'still on the summary');
  w.clock.t += 31000;
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Busy' });
  assert.equal(room.match.phase, PHASE.LOADING, 'later it plays');
  assert.ok(room.match.players.has(a.playerId));
});

test('a finished public room: joining it by code, starting it again or readying in it changes nothing', () => {
  const w = world();
  const a = quick(w, 'Host Of It');
  const room = w.manager.get(a.roomCode);
  finish(w, room, [a]);
  a.take();
  const late = fakeConn();
  w.manager.handle(late, { t: C2S.JOIN_ROOM, name: 'Late', code: room.code });
  assert.deepEqual(late.errors.map((e) => e.code), [ERR.NOT_ALLOWED]);
  assert.match(late.errors[0].message, /ended/i);
  assert.equal(late.roomCode, null);
  assert.equal(room.hostId, a.playerId);
  w.manager.handle(a, { t: C2S.START_MATCH });
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.NOT_ALLOWED], 'the host cannot restart a finished public match for everyone');
  a.errors.length = 0;
  w.manager.handle(a, { t: C2S.SET_READY, ready: true });
  w.manager.handle(a, { t: C2S.BACK_TO_ROOM });
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.NOT_ALLOWED], 'ready is ignored; a public match has no room to go back to');
  assert.equal(room.matchesPlayed, 1);
  assert.equal(room.match.phase, PHASE.POST);
  assert.ok(!types(a.take()).includes(S2C.MATCH_START));
});

test('the summary cap: a player idle on a public summary for SUMMARY_IDLE_MS is sent Home (kicked: summary), also while the room plays its next match; any request restarts their clock; the room closes with its last player', () => {
  assert.equal(SUMMARY_IDLE_MS, 10 * 60000);
  const w = world();
  const a = quick(w, 'Idle One');
  const b = quick(w, 'Chatty');
  const c = quick(w, 'Plays On');
  const room = w.manager.get(a.roomCode);
  finish(w, room, [a, b, c]);
  // One of them plays the next match: the others' summaries are untouched by it.
  w.manager.handle(c, { t: C2S.PLAY_AGAIN, name: 'Plays On' });
  w.manager.handle(c, { t: C2S.LOADED });
  w.pumpFor(PREROUND_MS + 200);
  // (Not the in-match idle kick's business here: c never moves.)
  room.match.players.get(c.playerId).lastInputChangeAt = Infinity;
  room.match.matchEndsAt = Infinity;
  w.skip(SUMMARY_IDLE_MS / 2);
  w.manager.handle(b, { t: C2S.CHAT, text: 'gg' });
  w.skip(SUMMARY_IDLE_MS / 2 - 12000);
  assert.equal(a.roomCode, room.code, 'nobody goes before the cap');
  w.skip(13000);
  assert.equal(a.roomCode, null, 'the idle player is sent Home');
  assert.ok(a.take().some((m) => m.t === S2C.KICKED && m.reason === 'summary'), 'told why, quietly (its own reason)');
  assert.equal(b.roomCode, room.code, 'the player who chatted has their own clock');
  assert.equal(c.roomCode, room.code, 'a player in the match is never capped');
  w.skip(SUMMARY_IDLE_MS / 2 - 10000);
  assert.equal(b.roomCode, room.code);
  w.skip(11000);
  assert.equal(b.roomCode, null);
  w.manager.handle(c, { t: C2S.LEAVE_ROOM });
  assert.equal(w.manager.get(room.code), null, 'the room is gone with its last player');
});

/** A private room of three whose first match has just ended (everyone on their summary). */
function privateAfterMatch() {
  const h = createHarness({ humans: 3 });
  h.run(PREROUND_MS / 1000 + 0.2);
  h.match.matchEndsAt = h.match.time + 50;
  for (const c of h.clients) c.order.length = 0;
  h.runUntil(() => !!h.clients[0].result, 2);
  return h;
}

test('private room: back in its lobby the tick the match ends, everyone on their summary, and nothing moves anyone for a minute', () => {
  const h = privateAfterMatch();
  const [host, member] = h.clients;
  assert.equal(h.room.phase, 'lobby', 'the room is in its lobby at once');
  assert.equal(h.room.match, null);
  for (const c of h.clients) {
    const end = c.order.indexOf(S2C.MATCH_END);
    assert.ok(end >= 0);
    assert.ok(c.order.indexOf(S2C.ROOM_STATE, end) > end, 'matchEnd, then the lobby roomState');
    assert.equal(c.room.phase, 'lobby');
    assert.ok(c.room.players.find((p) => p.id === c.id).onSummary, 'their own row says they are on the summary');
  }
  for (const c of h.clients) c.order.length = 0;
  const snaps = host.snapshots;
  h.run(60);
  assert.equal(h.room.phase, 'lobby', 'a minute later: still the lobby');
  assert.equal(h.room.matchesPlayed, 1, 'no new match');
  assert.ok(!host.order.includes(S2C.MATCH_START) && !member.order.includes(S2C.MATCH_START));
  assert.equal(host.snapshots, snaps, 'no snapshots');
  // PLAY AGAIN is not a private summary's action.
  member.send(C2S.PLAY_AGAIN, { name: 'Member' });
  assert.deepEqual(member.conn.errors.map((e) => e.code), [ERR.NOT_ALLOWED]);
  assert.equal(h.room.matchesPlayed, 1);
});

test('private room: BACK TO ROOM is each player\'s own way back; the room shows who is back; START takes only those, the rest stay on their summary and BACK TO ROOM later joins the match', () => {
  const h = privateAfterMatch();
  const [host, member, reader] = h.clients;
  host.send(C2S.BACK_TO_ROOM);
  member.send(C2S.BACK_TO_ROOM);
  h.drain();
  assert.deepEqual(host.conn.errors, []);
  const flags = Object.fromEntries(reader.room.players.filter((p) => !p.isBot).map((p) => [p.name, p.onSummary]));
  assert.deepEqual(flags, { 'Alpha One': false, 'Bravo One': false, 'Alpha Two': true }, 'everyone can see who is back');
  // Ready works for those who are back.
  member.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.equal(member.room.players.find((p) => p.id === member.id).ready, true);
  for (const c of h.clients) c.order.length = 0;
  host.send(C2S.START_MATCH);
  h.drain();
  assert.equal(h.room.matchesPlayed, 2);
  assert.ok(host.order.includes(S2C.MATCH_START) && member.order.includes(S2C.MATCH_START), 'those who are back play');
  assert.ok(!reader.order.includes(S2C.MATCH_START), 'the reader is not pulled in');
  assert.ok(!h.room.match.players.has(reader.id));
  assert.equal(reader.room.players.find((p) => p.id === reader.id).onSummary, true);
  const readerSnaps = reader.snapshots;
  for (const c of [host, member]) c.send(C2S.LOADED);
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.ok(host.snapshots > 0);
  assert.equal(reader.snapshots, readerSnaps, 'no snapshots of a match the reader is not in');
  // BACK TO ROOM while the room plays: straight into that match, in progress.
  reader.order.length = 0;
  reader.send(C2S.BACK_TO_ROOM);
  h.drain();
  assert.ok(reader.order.includes(S2C.MATCH_START), 'joins the running match');
  assert.ok(h.room.match.players.has(reader.id));
  assert.equal(reader.room.players.find((p) => p.id === reader.id).onSummary, false);
  // A repeated BACK TO ROOM changes nothing.
  reader.order.length = 0;
  reader.send(C2S.BACK_TO_ROOM);
  h.drain();
  assert.deepEqual(reader.conn.errors, []);
  assert.ok(!reader.order.includes(S2C.MATCH_START));
});

test('private room: a player still on an earlier summary is not sent the result of a match they did not play', () => {
  const h = privateAfterMatch();
  const [host, member, reader] = h.clients;
  const firstResult = reader.result;
  host.send(C2S.BACK_TO_ROOM);
  member.send(C2S.BACK_TO_ROOM);
  host.send(C2S.START_MATCH);
  for (const c of [host, member]) c.send(C2S.LOADED);
  h.run(PREROUND_MS / 1000 + 0.3);
  h.match.matchEndsAt = h.match.time + 50;
  h.runUntil(() => host.result !== firstResult && host.result.matchId !== firstResult.matchId, 2);
  assert.equal(reader.result, firstResult, 'the reader keeps their own summary');
  assert.equal(h.room.phase, 'lobby');
  assert.equal(reader.room.players.find((p) => p.id === reader.id).onSummary, true);
});

test('private room: the lobby idle limit is what closes a room whose players never leave the summary', () => {
  const h = privateAfterMatch();
  const advance = (ms) => {
    for (let t = 0; t < ms; t += 500) {
      h.clock.t += 500;
      h.manager.pump(h.clock.t);
    }
    h.drain();
  };
  advance(SUMMARY_IDLE_MS + 60000);
  assert.equal(h.manager.size, 1, 'the summary cap is a public-match rule');
  advance(LOBBY_IDLE_MS - SUMMARY_IDLE_MS);
  assert.equal(h.manager.size, 0);
  assert.deepEqual(h.clients.map((c) => c.kicked), ['idle', 'idle', 'idle']);
});

test('a public match that keeps failing sends its players Home instead of to a lobby', () => {
  const w = world();
  const a = quick(w, 'Unlucky');
  const room = w.manager.get(a.roomCode);
  w.manager.handle(a, { t: C2S.LOADED });
  w.pumpFor(200);
  a.take();
  room.match.step = () => {
    throw new Error('boom');
  };
  room.logError = () => {};
  w.pumpFor(TICK_MS * 12);
  assert.equal(a.roomCode, null);
  assert.ok(a.take().some((m) => m.t === S2C.KICKED && m.reason === 'server'));
  assert.equal(w.manager.get(room.code), null);
});

test('a Quick Play whose new match cannot start leaves nobody seated in a room they cannot see', () => {
  const w = world();
  w.manager._quickPlayMap = () => 'no_such_map';
  const a = quick(w, 'Stranded');
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.MAP_UNAVAILABLE]);
  assert.equal(a.roomCode, null, 'not seated');
  assert.equal(w.manager.size, 0, 'the room it opened is closed again');
  assert.ok(!types(a.take()).includes(S2C.ROOM_STATE), 'and it never heard of it');
});

test('Quick Play rooms take turns over the maps', () => {
  const maps = selectableMaps().map((m) => m.id);
  const w = world();
  const seen = new Set();
  for (let i = 0; i < maps.length; i++) {
    const c = quick(w, `P${i}`, `198.51.100.${i}`);
    const room = w.manager.get(c.roomCode);
    seen.add(room.settings.mapId);
    // Finish it so the next Quick Play cannot join it.
    finish(w, room, [c]);
  }
  assert.equal(seen.size, maps.length, `every map comes round (${[...seen]})`);
  assert.ok(w.manager.size <= MAX_ROOMS);
});

test('a match nobody plays any more stops: its last human left while the others are on their summaries (public: finished again; private: the lobby)', () => {
  const w = world();
  const a = quick(w, 'Leaves');
  const b = quick(w, 'Reads');
  const room = w.manager.get(a.roomCode);
  finish(w, room, [a, b]);
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Leaves' });
  w.manager.handle(a, { t: C2S.LOADED });
  w.pumpFor(1000);
  const deserted = room.match;
  assert.equal(deserted.phase === PHASE.PREROUND || deserted.phase === PHASE.LIVE, true);
  b.take();
  w.manager.handle(a, { t: C2S.LEAVE_ROOM });
  assert.equal(room.finished, true, 'finished again: no bots playing for nobody');
  const tick = deserted.tick;
  w.pumpFor(2000);
  assert.equal(deserted.tick, tick, 'not stepped');
  const got = b.take();
  assert.ok(!got.some((m) => m.t === S2C.MATCH_END || m.t === S2C.MATCH_START), 'the reader keeps their summary, untouched');
  assert.equal(rowOf(room, b).onSummary, true);
  w.manager.handle(b, { t: C2S.PLAY_AGAIN, name: 'Reads' });
  assert.equal(room.match.phase, PHASE.LOADING, 'and a PLAY AGAIN starts the next one as usual');

  const h = privateAfterMatch();
  const [host, member] = h.clients;
  host.send(C2S.BACK_TO_ROOM);
  host.send(C2S.START_MATCH);
  h.drain();
  assert.equal(h.room.phase, 'match');
  h.manager.leave(host.conn);
  assert.equal(h.room.phase, 'lobby', 'private: back to its lobby');
  assert.equal(h.room.hostId, member.id);
  assert.equal(member.room.players.find((p) => p.id === member.id).onSummary, true, 'the others stay on their summaries');
});

test('Quick Play ranks the running public matches by the humans playing in them, not by readers still on a summary', () => {
  const w = world();
  // Room R: four finish; one plays again (one human playing, three still reading).
  const r = [1, 2, 3, 4].map((i) => quick(w, `R${i}`, `198.51.100.${i}`));
  const roomR = w.manager.get(r[0].roomCode);
  finish(w, roomR, r);
  w.manager.handle(r[0], { t: C2S.PLAY_AGAIN, name: 'R1' });
  assert.equal(roomR.match.phase, PHASE.LOADING);
  // Room S: a hosted public room playing with two humans (a Classic room: PLAY's pool).
  const host = fakeConn('198.51.100.21');
  const guest = fakeConn('198.51.100.22');
  w.manager.handle(host, { t: C2S.CREATE_ROOM, name: 'S Host', settings: { mapId: 'testrange', isPublic: true, mode: 'tdm' } });
  w.manager.handle(guest, { t: C2S.JOIN_ROOM, name: 'S Guest', code: host.roomCode });
  w.manager.handle(host, { t: C2S.START_MATCH });
  const roomS = w.manager.get(host.roomCode);
  assert.equal(roomR.humanCount(), 4);
  assert.equal(roomS.humanCount(), 2);
  const q = quick(w, 'Newcomer', '198.51.100.31');
  assert.equal(q.roomCode, roomS.code, 'two playing beat one playing and three reading');
});

// ------------------------------------------------------------------ review fixes ---
test('a private room cannot be made public while anyone is still on their summary (their BACK TO ROOM stays valid); once everyone is back it can', () => {
  const h = privateAfterMatch();
  const [host, member, reader] = h.clients;
  host.send(C2S.BACK_TO_ROOM);
  member.send(C2S.BACK_TO_ROOM);
  h.drain();
  host.conn.errors.length = 0;
  host.send(C2S.UPDATE_SETTINGS, { settings: { isPublic: true } });
  assert.deepEqual(host.conn.errors.map((e) => e.code), [ERR.NOT_ALLOWED]);
  assert.match(host.conn.errors[0].message, /results/i, 'says why');
  assert.equal(h.room.settings.isPublic, false);
  host.send(C2S.UPDATE_SETTINGS, { settings: { botCount: 3 } });
  assert.equal(h.room.settings.botCount, 3, 'the rest of the setup is free');
  reader.send(C2S.BACK_TO_ROOM);
  h.drain();
  assert.deepEqual(reader.conn.errors, [], 'the reader\'s BACK TO ROOM is still valid');
  assert.equal(reader.room.players.find((p) => p.id === reader.id).onSummary, false);
  host.conn.errors.length = 0;
  host.send(C2S.UPDATE_SETTINGS, { settings: { isPublic: true } });
  assert.deepEqual(host.conn.errors, []);
  assert.equal(h.room.settings.isPublic, true, 'everyone is back: allowed');
});

test('host migration prefers a player who is back in the room over one still on their summary', () => {
  const h = privateAfterMatch();
  const [host, onResults, back] = h.clients;
  host.send(C2S.BACK_TO_ROOM);
  back.send(C2S.BACK_TO_ROOM);
  h.drain();
  h.manager.leave(host.conn);
  h.drain();
  assert.equal(h.room.hostId, back.id, 'the player in the lobby hosts, not the one who has been here longer but is reading results');
  assert.notEqual(h.room.hostId, onResults.id);
  back.send(C2S.START_MATCH);
  assert.deepEqual(back.conn.errors, [], 'and can start');
  // Nobody back: the longest-seated human hosts, as before.
  const g = privateAfterMatch();
  const [gHost, first] = g.clients;
  g.manager.leave(gHost.conn);
  assert.equal(g.room.hostId, first.id);
});

test('Play again prefers its own room\'s running next match even when another public match has more humans playing', () => {
  const w = world();
  const a = quick(w, 'Rival A', '198.51.100.1');
  const b = quick(w, 'Rival B', '198.51.100.2');
  const room = w.manager.get(a.roomCode);
  finish(w, room, [a, b]);
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Rival A' });
  assert.equal(room.match.phase, PHASE.LOADING, 'A restarted the room (nothing else played)');
  // Another public match, fuller.
  const host = fakeConn('198.51.100.21');
  const guest = fakeConn('198.51.100.22');
  w.manager.handle(host, { t: C2S.CREATE_ROOM, name: 'Other Host', settings: { mapId: 'testrange', isPublic: true } });
  w.manager.handle(guest, { t: C2S.JOIN_ROOM, name: 'Other Guest', code: host.roomCode });
  w.manager.handle(host, { t: C2S.START_MATCH });
  assert.ok(w.manager.get(host.roomCode).playingCount() > room.playingCount());
  w.manager.handle(b, { t: C2S.PLAY_AGAIN, name: 'Rival B' });
  assert.equal(b.roomCode, room.code, 'B rejoins its rival in its own room');
  assert.ok(room.match.players.has(b.playerId));
});

test('READY from a player still on their summary changes nothing and sends nothing', () => {
  const h = privateAfterMatch();
  const [, member] = h.clients;
  for (const c of h.clients) c.order.length = 0;
  member.send(C2S.SET_READY, { ready: true });
  h.drain();
  assert.deepEqual(member.conn.errors, []);
  assert.equal(h.room.players.get(member.id).ready, false);
  assert.ok(h.clients.every((c) => !c.order.includes(S2C.ROOM_STATE)), 'no roomState');
});

test('a public PLAY AGAIN whose match cannot start leaves the room and the player exactly as they were', () => {
  const w = world();
  const a = quick(w, 'Unlucky Again');
  const room = w.manager.get(a.roomCode);
  finish(w, room, [a]);
  const finished = room.match;
  const mapId = room.settings.mapId;
  room._begin = () => ({ code: ERR.MAP_UNAVAILABLE, message: 'no map' });
  w.manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Unlucky Again' });
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.MAP_UNAVAILABLE]);
  assert.equal(room.match, finished, 'the finished match is still there');
  assert.equal(room.finished, true);
  assert.equal(room.settings.mapId, mapId, 'the map turn is undone');
  assert.equal(rowOf(room, a).onSummary, true, 'the player is back on their summary');
});
