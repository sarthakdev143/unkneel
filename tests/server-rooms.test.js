// Rooms and lobby rules, in process on a synthetic clock: lifecycle, host
// promotion, settings validation, teams, the bot roster, Quick Play, kicks,
// chat, join in progress and the limits on creating rooms.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, MAX_ROOMS } from '../server/roomManager.js';
import { KICK_BAR_MS } from '../server/roomAccess.js';
import { createHarness, fakeConn } from '../server/testkit.js';
import { REJOIN_GRACE_MS, MAX_SPECTATORS } from '../server/room.js';
import { IDLE_KICK_MS, IDLE_WARN_MS } from '../server/matchFlow.js';
import { initMaps, getMap, registerMap, selectableMaps, defaultMapId } from '../shared/maps/index.js';
import { C2S, S2C } from '../shared/protocol.js';
import { ERR, TEAM, PHASE, MAX_PLAYERS, PREROUND_MS, CHAT_MAX, TICK_MS, DEFAULT_SCORE_LIMIT, DEFAULT_TIME_LIMIT_BY_MODE, DEFAULT_BOT_COUNT } from '../shared/constants.js';
import { WEAPON_IDS } from '../shared/weapons.js';

before(async () => {
  await initMaps({ build: true });
});

const BOT_NAMES = Array.from({ length: 40 }, (_, i) => `Callsign${i + 1}`);
/** A bots module whose brains do nothing (rooms only need its names). */
const stubBots = {
  BOT_NAMES,
  prepareBots() {},
  createBotBrain: () => ({ think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} }),
};

const sizes = (room) => {
  const out = [0, 0, 0];
  for (const p of room.players.values()) out[p.team]++;
  return out;
};
const botsOf = (room) => [...room.players.values()].filter((p) => p.isBot);
const errorCodes = (c) => c.conn.errors.map((e) => e.code);

test('Tier 2.6: a spectator joins bodiless, watches snapshots, takes no playing seat, and is capped', () => {
  const h = createHarness({ humans: 2, start: false, settings: { botCount: 0 } });
  const [a] = h.clients;
  const spec = fakeConn();
  h.manager.handle(spec, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Watcher', spectator: true });
  assert.ok(spec.playerId > 0, 'the spectator is seated');
  const rec = h.room.players.get(spec.playerId);
  assert.equal(rec.spectator, true);
  assert.equal(rec.team, TEAM.NONE, 'spectators sit outside the teams');
  assert.equal(h.room.humanCount(), 2, 'a spectator takes no playing seat');
  assert.equal(h.room.getState().players.find((p) => p.id === rec.id).spectator, true, 'the roster row flags it');
  a.send(C2S.START_MATCH);
  for (const c of h.clients) c.send(C2S.LOADED);
  h.manager.handle(spec, { t: C2S.LOADED });
  h.run(PREROUND_MS / 1000 + 3);
  assert.equal(h.match.phase, PHASE.LIVE);
  const mp = h.match.players.get(rec.id);
  assert.ok(mp, 'the spectator has a match seat');
  assert.equal(mp.hasEntity, false, 'but no body');
  spec.take();
  h.run(1);
  assert.ok(spec.take().some((f) => f && f.t === S2C.SNAPSHOT), 'the spectator receives snapshots');
  // Its input is dropped whole: no body ever moves.
  h.manager.handle(spec, { t: C2S.INPUT, cmds: [{ seq: 1, buttons: 255, yaw: 1, pitch: 0, slot: 0, rt: 0 }], ack: 0 });
  h.run(0.5);
  assert.equal(mp.hasEntity, false);
  assert.equal(mp.state.alive, false);
  // The cap: MAX_SPECTATORS seats, the next watcher is refused.
  const extras = [];
  for (let i = 1; i < MAX_SPECTATORS; i++) {
    const c = fakeConn();
    h.manager.handle(c, { t: C2S.JOIN_ROOM, code: h.room.code, name: `Watcher ${i}`, spectator: true });
    assert.ok(c.playerId > 0, `spectator ${i} seated`);
    extras.push(c);
  }
  const late = fakeConn();
  h.manager.handle(late, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Too Late', spectator: true });
  assert.equal(late.playerId, 0, 'past the cap there is no seat');
  assert.ok(late.errors.some((e) => e.code === ERR.NOT_ALLOWED), 'and the refusal says why');
  // Leaving releases the spectator seat at once.
  h.manager.handle(spec, { t: C2S.LEAVE_ROOM });
  assert.equal(h.room.players.has(rec.id), false);
});

test('spectator gate: a public room seats watchers in lobby, loading and pre-round, never once live', () => {
  const h = createHarness({ humans: 1, start: false, settings: { isPublic: true, botCount: 0 } });
  const [a] = h.clients;
  const lobby = fakeConn();
  h.manager.handle(lobby, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Lobby Watcher', spectator: true });
  assert.ok(lobby.playerId > 0, 'a public lobby takes a spectator');
  h.manager.handle(lobby, { t: C2S.LEAVE_ROOM });
  a.send(C2S.START_MATCH);
  a.send(C2S.LOADED);
  h.drain();
  assert.equal(h.match.phase, PHASE.LOADING);
  const loading = fakeConn();
  h.manager.handle(loading, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Loading Watcher', spectator: true });
  assert.ok(loading.playerId > 0, 'a public loading match takes a spectator');
  h.manager.handle(loading, { t: C2S.LEAVE_ROOM });
  h.run(0.1);
  assert.equal(h.match.phase, PHASE.PREROUND);
  const preround = fakeConn();
  h.manager.handle(preround, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Preround Watcher', spectator: true });
  assert.ok(preround.playerId > 0, 'a public pre-round takes a spectator');
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.equal(h.match.phase, PHASE.LIVE);
  const live = fakeConn();
  h.manager.handle(live, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Live Watcher', spectator: true });
  assert.equal(live.playerId, 0, 'a live public match takes no spectator');
  assert.deepEqual(live.errors, [{
    code: ERR.NOT_ALLOWED,
    message: 'Spectating is closed while this public match is live. Join as a player or wait for the next match.',
  }]);
  // The gate is for spectator seats only: a player still joins the public match in progress.
  const player = fakeConn();
  h.manager.handle(player, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Late Player' });
  assert.ok(player.playerId > 0, 'a player still joins a live public match');
});

test('spectator gate: a public match closes the watcher seats the pre-round took', () => {
  const h = createHarness({ humans: 1, start: false, settings: { isPublic: true, botCount: 0 } });
  const [a] = h.clients;
  a.send(C2S.START_MATCH);
  a.send(C2S.LOADED);
  h.drain();
  h.run(0.1);
  assert.equal(h.match.phase, PHASE.PREROUND);
  const spec = fakeConn();
  h.manager.handle(spec, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Preround Watcher', spectator: true });
  const id = spec.playerId;
  assert.ok(id > 0, 'the public pre-round seats a watcher');
  assert.equal(h.match.players.get(id).hasEntity, false, 'bodiless, as ever');
  spec.take();
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.equal(h.room.players.has(id), false, 'the live match closes the watcher seat');
  assert.equal(h.match.players.has(id), false, 'and drops it from the match');
  assert.equal(spec.playerId, 0, 'the socket is out of the room');
  const frames = spec.take();
  assert.deepEqual(frames.filter((f) => f && f.t === S2C.KICKED).map((f) => f.reason), ['server'], 'told the way a seat removed by the server is told');
  assert.ok(!frames.some((f) => f && f.t === S2C.SNAPSHOT && f.snap.phase >= PHASE.LIVE), 'no live snapshot reaches it');
  // The playing seats are untouched.
  assert.ok(h.room.players.has(a.id), 'the player keeps its seat');
  assert.ok(h.match.players.get(a.id).hasEntity, 'and its body');
  const shots = a.snapshots;
  h.run(0.5);
  assert.ok(a.snapshots > shots, 'the player still gets snapshots');
});

test('spectator gate: a private room still takes watchers while its match is live', () => {
  const h = createHarness({ humans: 1, bots: stubBots, settings: { isPublic: false, botCount: 3 } });
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.equal(h.match.phase, PHASE.LIVE);
  const spec = fakeConn();
  h.manager.handle(spec, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Private Watcher', spectator: true });
  assert.ok(spec.playerId > 0, 'a private live match takes a spectator');
  assert.equal(h.room.players.get(spec.playerId).spectator, true);
  assert.equal(h.room.spectatorCount(), 1);
});

test('spectator gate: a private match keeps the watcher seats its pre-round took', () => {
  const h = createHarness({ humans: 1, start: false, settings: { isPublic: false, botCount: 3 }, bots: stubBots });
  const [a] = h.clients;
  a.send(C2S.START_MATCH);
  a.send(C2S.LOADED);
  h.drain();
  h.run(0.1);
  assert.equal(h.match.phase, PHASE.PREROUND);
  const spec = fakeConn();
  h.manager.handle(spec, { t: C2S.JOIN_ROOM, code: h.room.code, name: 'Private Preround Watcher', spectator: true });
  const id = spec.playerId;
  assert.ok(id > 0, 'the private pre-round seats a watcher');
  spec.take();
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.ok(h.room.players.has(id), 'the live private match keeps the watcher seat');
  assert.ok(h.match.players.has(id), 'and its match seat');
  assert.ok(spec.take().some((f) => f && f.t === S2C.SNAPSHOT), 'the watcher still receives snapshots');
});

test('Tier 2.6: a dropped socket mid-match holds its seat through the grace; the same identity rebinds it', () => {
  const h = createHarness({ humans: 2 });
  const [a, b] = h.clients;
  h.run(PREROUND_MS / 1000 + 3);
  assert.equal(h.match.phase, PHASE.LIVE);
  a.conn.identity = { kind: 'guest', profileId: 0, guestId: 'guest-rejoin' };
  b.conn.identity = { kind: 'guest', profileId: 0, guestId: 'guest-b' };
  const id = a.id;
  const code = h.room.code;
  h.manager.leave(a.conn);
  assert.ok(h.room.players.has(id), 'the seat is held after the socket drops');
  assert.equal(h.room.players.get(id).conn, null, 'no socket on the held seat');
  assert.ok(h.match.players.has(id), 'the entity stays in the match');
  h.run(3);
  assert.ok(h.room.players.has(id), 'still held inside the grace');
  // A different identity joining does not take the held seat (it gets its own).
  const stranger = fakeConn();
  stranger.identity = { kind: 'guest', profileId: 0, guestId: 'someone-else' };
  h.manager.handle(stranger, { t: C2S.JOIN_ROOM, code, name: 'Stranger' });
  assert.notEqual(stranger.playerId, id, 'a stranger does not take the held seat');
  if (stranger.playerId) h.room.removePlayer(stranger.playerId);
  // The same identity reconnects: it rebinds to the same seat, team and match.
  const back = fakeConn();
  back.identity = { kind: 'guest', profileId: 0, guestId: 'guest-rejoin' };
  h.manager.handle(back, { t: C2S.JOIN_ROOM, code, name: 'Alpha One' });
  assert.equal(back.playerId, id, 'rebound to the same player id');
  assert.equal(h.room.players.get(id).conn, back, 'the seat points at the new socket');
  const msgs = back.take();
  assert.ok(msgs.some((m) => m.t === S2C.ROOM_STATE), 'room state resent');
  assert.ok(msgs.some((m) => m.t === S2C.MATCH_START && m.match.matchId === h.match.matchId), 'match info resent');
  // INPUT in flight on the dead socket was lost, but the rejoined client's seq
  // has advanced past it: the rebind re-bases the queue, so its next input is
  // accepted instead of gapping (and abuse-closing) an honest rejoin.
  const jumped = a.seq + 3;
  assert.equal(h.manager.handle(back, { t: C2S.INPUT, cmds: [{ seq: jumped, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 }, { seq: jumped + 1, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 }], ack: 0 }), true, 'post-rebind input past the lost seqs is accepted');
  assert.equal(h.match.players.get(id).cmdQueue.lastQueuedSeq, jumped + 1, 'the new base is the rejoined client\'s seq');
  assert.equal(back.errors.some((e) => e.code === ERR.RATE_LIMIT), false, 'no refusal toast for the rejoined player');
  // An explicit leave releases at once, grace or not.
  b.send(C2S.LEAVE_ROOM);
  assert.equal(h.room.players.has(b.id), false, 'an explicit leave is not held');
  // Drop again and let the grace expire: the seat is released.
  h.manager.leave(back);
  assert.ok(h.room.players.has(id), 'held again after the second drop');
  h.run(REJOIN_GRACE_MS / 1000 + 2);
  assert.equal(h.room.players.has(id), false, 'the seat is released after the grace');
});

test('Tier 2.6: a rebind restarts the idle clock: a rejoined player is not removed on its pre-drop spell', () => {
  const h = createHarness({ humans: 2 });
  const [a, b] = h.clients;
  h.run(PREROUND_MS / 1000 + 3);
  assert.equal(h.match.phase, PHASE.LIVE);
  a.conn.identity = { kind: 'guest', profileId: 0, guestId: 'guest-idle' };
  // a stands still past the warning point; b keeps looking around.
  const warnAt = (IDLE_KICK_MS - IDLE_WARN_MS) / 1000;
  for (let s = 0; s < warnAt + 2; s++) { b.yaw = (s % 10) / 10; h.run(1); }
  assert.equal(a.idle.length, 1, 'warned before the drop');
  const id = a.id;
  const code = h.room.code;
  h.manager.leave(a.conn);
  assert.ok(h.room.players.has(id), 'the seat is held after the drop');
  h.run(3);
  const back = fakeConn();
  back.identity = { kind: 'guest', profileId: 0, guestId: 'guest-idle' };
  h.manager.handle(back, { t: C2S.JOIN_ROOM, code, name: 'Alpha One' });
  assert.equal(back.playerId, id, 'rebound to the same seat');
  assert.equal(h.match.players.get(id).lastInputChangeAt, h.match.time, 'the rebind restarts the idle clock');
  assert.ok(back.take().some((m) => m.t === S2C.IDLE_WARNING && m.ms === 0), 'the idle warning is lifted');
  // Just inside the full limit the rejoined player is still seated, though its pre-drop
  // spell alone would have expired seconds after the rebind.
  for (let s = 0; s < IDLE_KICK_MS / 1000 - 2; s++) { b.yaw = (s % 10) / 10; h.run(1); }
  assert.ok(h.room.players.has(id), 'not removed on the pre-drop clock');
  for (let s = 0; s < 5 && h.room.players.has(id); s++) { b.yaw = (s % 10) / 10 + 0.05; h.run(1); }
  assert.equal(h.room.players.has(id), false, 'a full idle spell after the rebind still removes');
  assert.ok(back.take().some((m) => m.t === S2C.KICKED && m.reason === 'idle'), 'removed as idle, told why');
});

test('create, join and leave: ids, host promotion to the lowest id, system chat and room destruction', () => {
  const h = createHarness({ humans: 3, start: false });
  const [a, b, c] = h.clients;
  assert.deepEqual([a.id, b.id, c.id], [1, 2, 3]);
  assert.equal(h.room.hostId, a.id);
  assert.equal(a.room.code.length, 5);
  assert.equal(a.room.phase, 'lobby');
  assert.deepEqual(a.room.players.map((p) => p.isHost), [true, false, false]);
  assert.ok(a.chat.some((m) => m.from === 0 && m.text === 'Bravo One joined'), 'the others are told about a join');
  assert.ok(!a.chat.some((m) => m.text === 'Alpha One joined'), 'creating a room is not announced to its creator');

  a.send(C2S.LEAVE_ROOM);
  h.drain();
  assert.equal(a.conn.roomCode, null);
  assert.equal(h.room.hostId, b.id, 'the lowest remaining id is the host');
  assert.equal(c.room.hostId, b.id);
  assert.ok(c.chat.some((m) => m.text === 'Alpha One left'));
  assert.ok(c.chat.some((m) => m.text === 'Bravo One is now the host'));
  assert.equal(c.room.players.length, 2);

  // Ids are never reused within a room.
  const d = h.join('Late One');
  assert.equal(d.id, 4);
  h.manager.leave(b.conn);
  assert.equal(h.room.hostId, c.id);
  h.manager.leave(c.conn);
  h.manager.leave(d.conn);
  assert.equal(h.manager.size, 0, 'the room dies with its last human');
  assert.equal(h.manager.get(a.room.code), null);
});

test('requests outside a room, bad names, unknown rooms and duplicate names', () => {
  const manager = new RoomManager({ now: () => 1000 });
  const a = fakeConn();
  manager.handle(a, { t: C2S.START_MATCH });
  manager.handle(a, { t: C2S.CHAT, text: 'hi' });
  manager.handle(a, { t: C2S.INPUT, cmds: [] });
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.NOT_IN_ROOM, ERR.NOT_IN_ROOM], 'stray input after leaving is not an error');
  a.errors.length = 0;
  manager.handle(a, { t: C2S.CREATE_ROOM, name: '?' });
  manager.handle(a, { t: C2S.JOIN_ROOM, name: 'Rook', code: 'ZZZZZ' });
  manager.handle(a, { t: C2S.JOIN_ROOM, name: 'Rook', code: 'not a code' });
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.NAME_INVALID, ERR.ROOM_NOT_FOUND, ERR.ROOM_NOT_FOUND]);
  manager.handle(a, { t: C2S.CREATE_ROOM, name: '  Rook  ', settings: { mapId: 'testrange' } });
  const room = manager.get(a.roomCode);
  assert.equal(room.players.get(a.playerId).name, 'Rook');
  a.errors.length = 0;
  manager.handle(a, { t: C2S.CREATE_ROOM, name: 'Rook' });
  manager.handle(a, { t: C2S.JOIN_ROOM, name: 'Rook', code: room.code });
  manager.handle(a, { t: C2S.QUICK_PLAY, name: 'Rook' });
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.ALREADY_IN_ROOM, ERR.ALREADY_IN_ROOM, ERR.ALREADY_IN_ROOM]);
  const b = fakeConn();
  const c = fakeConn();
  manager.handle(b, { t: C2S.JOIN_ROOM, name: 'rook', code: room.code.toLowerCase() });
  manager.handle(c, { t: C2S.JOIN_ROOM, name: 'ROOK', code: ` ${room.code} ` });
  assert.deepEqual(room.humans().map((p) => p.name), ['Rook', 'rook 2', 'ROOK 3']);
  assert.equal(room.players.size, 8, 'the default room has five bots');
  assert.ok(botsOf(room).every((p) => /^Unit \d+$/.test(p.name)), 'without a bots module the bots get plain unit names');
});

test('settings: host only, lobby only, every field validated, mode change re-teams and resets the score limit', () => {
  const h = createHarness({ humans: 2, start: false });
  const [a, b] = h.clients;
  b.send(C2S.UPDATE_SETTINGS, { settings: { botCount: 3 } });
  assert.deepEqual(errorCodes(b), [ERR.NOT_HOST]);
  const bad = [
    [{ scoreLimit: 51 }, ERR.BAD_SETTINGS, /scoreLimit/],
    [{ timeLimit: 7 }, ERR.BAD_SETTINGS, /timeLimit/],
    [{ botCount: 12 }, ERR.BAD_SETTINGS, /botCount/],
    [{ botCount: 2.5 }, ERR.BAD_SETTINGS, /botCount/],
    [{ botDifficulty: 'godlike' }, ERR.BAD_SETTINGS, /botDifficulty/],
    [{ mode: 'ctf' }, ERR.BAD_SETTINGS, /mode/],
    [{ isPublic: 'yes' }, ERR.BAD_SETTINGS, /isPublic/],
    [{ mapId: 'no_such_map' }, ERR.MAP_UNAVAILABLE, /mapId/],
  ];
  for (const [patch, code, field] of bad) {
    a.conn.errors.length = 0;
    a.send(C2S.UPDATE_SETTINGS, { settings: patch });
    assert.equal(a.conn.errors.length, 1, `${JSON.stringify(patch)} is refused`);
    assert.equal(a.conn.errors[0].code, code);
    assert.match(a.conn.errors[0].message, field, 'the message names the field');
  }
  a.conn.errors.length = 0;
  a.send(C2S.UPDATE_SETTINGS, { settings: { mode: 'ffa', timeLimit: 5, isPublic: true, junk: 1 } });
  h.drain();
  assert.deepEqual(a.conn.errors, []);
  assert.equal(b.room.settings.mode, 'ffa');
  assert.equal(b.room.settings.scoreLimit, 25, 'the score limit follows the mode (Deathmatch\'s own default)');
  assert.equal(b.room.settings.timeLimit, 5);
  assert.equal(b.room.settings.isPublic, true);
  assert.ok(!('junk' in b.room.settings), 'unknown keys are ignored');
  assert.deepEqual(b.room.players.map((p) => p.team), [0, 0], 'no teams in FFA');
  a.send(C2S.SET_TEAM, { team: 1 });
  assert.equal(a.conn.errors[0].code, ERR.NOT_ALLOWED);
  a.send(C2S.UPDATE_SETTINGS, { settings: { mode: 'tdm' } });
  h.drain();
  assert.deepEqual(b.room.players.map((p) => p.team), [TEAM.ALPHA, TEAM.BRAVO], 'teams alternate in id order');
  assert.equal(b.room.settings.scoreLimit, 50, 'and back to Classic\'s own default');

  a.send(C2S.START_MATCH);
  a.conn.errors.length = 0;
  a.send(C2S.UPDATE_SETTINGS, { settings: { botCount: 1 } });
  a.send(C2S.SET_TEAM, { team: 2 });
  a.send(C2S.START_MATCH);
  assert.deepEqual(errorCodes(a), [ERR.NOT_ALLOWED, ERR.NOT_ALLOWED, ERR.NOT_ALLOWED], 'locked while a match runs');
});

test('a room on the dev map is still accepted after a real map was registered', () => {
  // Whatever real maps this tree already has, one more is registered here, so
  // the picker is certain to hide the dev map from this point on.
  registerMap({ id: 'unit_arena', name: 'Unit Arena', blurb: 'test', devOnly: false }, () => ({ ...getMap('testrange'), id: 'unit_arena' }));
  const picker = selectableMaps().map((m) => m.id);
  assert.ok(picker.includes('unit_arena'), 'the lobby picker offers the real map');
  assert.ok(!picker.includes('testrange'), 'and no longer the dev map');
  assert.ok(picker.includes(defaultMapId()), 'the default map is one the picker offers, never a dev map');
  const manager = new RoomManager({ now: () => 1000 });
  const a = fakeConn();
  manager.handle(a, { t: C2S.CREATE_ROOM, name: 'Dev', settings: { mapId: 'testrange' } });
  assert.deepEqual(a.errors, []);
  const room = manager.get(a.roomCode);
  assert.equal(room.settings.mapId, 'testrange');
  assert.equal(manager.handle(a, { t: C2S.START_MATCH }), true);
  assert.equal(room.match.mapDef.id, 'testrange');
  const b = fakeConn();
  manager.handle(b, { t: C2S.CREATE_ROOM, name: 'Real' });
  assert.equal(manager.get(b.roomCode).settings.mapId, defaultMapId(), 'the default follows the selectable maps');
  manager.handle(b, { t: C2S.UPDATE_SETTINGS, settings: { mapId: 'testrange' } });
  assert.deepEqual(b.errors, []);
  assert.equal(manager.get(b.roomCode).settings.mapId, 'testrange', 'a host may still switch to the dev map');
  // A second room on the real map plays too.
  const c = fakeConn();
  manager.handle(c, { t: C2S.CREATE_ROOM, name: 'Arena', settings: { mapId: 'unit_arena' } });
  assert.deepEqual(c.errors, []);
  assert.equal(manager.handle(c, { t: C2S.START_MATCH }), true);
  assert.equal(manager.get(c.roomCode).match.mapDef.id, 'unit_arena');
});

test('Tier 2.6: a lobby team pick that would stack the humans more than one apart is refused', () => {
  const h = createHarness({ humans: 4, start: false, settings: { botCount: 0, mode: 'tdm' } });
  const humans = [...h.room.players.values()].filter((p) => !p.isBot);
  const count = (team) => humans.filter((p) => p.team === team).length;
  assert.deepEqual([count(TEAM.ALPHA), count(TEAM.BRAVO)], [2, 2], 'balanced on join');
  const alphaClient = h.clients.find((cl) => h.room.players.get(cl.id).team === TEAM.ALPHA);
  assert.ok(alphaClient);
  // Picking BRAVO would make it 1 v 3: refused, and the player stays put.
  alphaClient.send(C2S.SET_TEAM, { team: TEAM.BRAVO });
  assert.ok(alphaClient.conn.errors.some((e) => e.code === ERR.NOT_ALLOWED), 'the stacking pick is refused');
  assert.equal(h.room.players.get(alphaClient.id).team, TEAM.ALPHA, 'and the player stays put');
  assert.deepEqual([count(TEAM.ALPHA), count(TEAM.BRAVO)], [2, 2], 'still balanced');
  // Picking the side you are already on is still fine.
  alphaClient.conn.errors.length = 0;
  alphaClient.send(C2S.SET_TEAM, { team: TEAM.ALPHA });
  assert.deepEqual(alphaClient.conn.errors, []);
});

test('bots fill to botCount, take real callsigns, balance the teams and make room for humans', () => {
  const h = createHarness({ humans: 1, bots: stubBots, start: false, settings: { botCount: 5 } });
  const [a] = h.clients;
  assert.equal(botsOf(h.room).length, 5);
  assert.ok(botsOf(h.room).every((b) => BOT_NAMES.includes(b.name) && b.conn === null && b.loaded), 'bots carry names from the bots module');
  assert.equal(new Set(a.room.players.map((p) => p.name)).size, 6, 'names are unique');
  assert.ok(botsOf(h.room).every((b) => WEAPON_IDS.includes(b.loadout.primary)), 'bots have a loadout');
  assert.deepEqual(sizes(h.room).slice(1), [3, 3]);

  // The host switches side: a bot moves the other way to keep 3 v 3.
  a.send(C2S.SET_TEAM, { team: TEAM.BRAVO });
  assert.equal(h.room.players.get(a.id).team, TEAM.BRAVO);
  assert.deepEqual(sizes(h.room).slice(1), [3, 3]);
  a.send(C2S.SET_TEAM, { team: 0 });
  assert.deepEqual(sizes(h.room).slice(1), [3, 3], 'auto = the smaller team');

  // 11 bots wanted, but never more than 12 players.
  a.send(C2S.UPDATE_SETTINGS, { settings: { botCount: 11 } });
  assert.equal(h.room.players.size, MAX_PLAYERS);
  assert.deepEqual(sizes(h.room).slice(1), [6, 6]);
  const b = h.join('Bravo One');
  assert.equal(h.room.players.size, MAX_PLAYERS, 'a bot left for the human');
  assert.equal(botsOf(h.room).length, 10);
  assert.deepEqual(sizes(h.room).slice(1), [6, 6], 'and the teams are still even');
  h.manager.leave(b.conn);
  assert.equal(botsOf(h.room).length, 11, 'the seat is back-filled when the human leaves');
  assert.deepEqual(sizes(h.room).slice(1), [6, 6]);

  // Kicking a bot means one bot fewer, not a replacement.
  const victim = botsOf(h.room)[0];
  a.send(C2S.KICK, { id: victim.id });
  h.drain();
  assert.equal(h.room.settings.botCount, 10);
  assert.equal(botsOf(h.room).length, 10);
  assert.ok(!h.room.players.has(victim.id));
  assert.equal(a.room.settings.botCount, 10, 'the lobby shows the new bot count');
});

test('a room holds at most twelve humans; the thirteenth gets ROOM_FULL', () => {
  const h = createHarness({ humans: 12, bots: stubBots, start: false, settings: { botCount: 4 } });
  assert.equal(h.room.players.size, 12);
  assert.equal(botsOf(h.room).length, 0, 'the humans pushed every bot out');
  const extra = fakeConn();
  h.manager.handle(extra, { t: C2S.JOIN_ROOM, name: 'Thirteen', code: h.room.code });
  assert.deepEqual(extra.errors.map((e) => e.code), [ERR.ROOM_FULL]);
  assert.equal(extra.roomCode, null);
  h.manager.leave(h.clients[11].conn);
  assert.equal(botsOf(h.room).length, 1, 'a bot returns when a human leaves');
  h.manager.handle(extra, { t: C2S.JOIN_ROOM, name: 'Thirteen', code: h.room.code });
  assert.equal(extra.roomCode, h.room.code, 'and makes room again');
});

test('kick: host only, not yourself, known ids only; the target is told and removed', () => {
  const h = createHarness({ humans: 3, start: true });
  const [a, b, c] = h.clients;
  b.send(C2S.KICK, { id: c.id });
  a.send(C2S.KICK, { id: a.id });
  a.send(C2S.KICK, { id: 99 });
  assert.deepEqual(errorCodes(b), [ERR.NOT_HOST]);
  assert.deepEqual(errorCodes(a), [ERR.NOT_ALLOWED, ERR.NOT_ALLOWED]);
  assert.equal(h.room.players.size, 3);
  a.send(C2S.KICK, { id: c.id });
  h.drain();
  assert.equal(c.kicked, 'host');
  assert.equal(c.conn.roomCode, null);
  assert.ok(!h.match.players.has(c.id), 'the kicked player left the running match too');
  assert.equal(a.room.players.length, 2);
  assert.ok(a.chat.some((m) => m.text === 'Alpha Two was removed by the host'));
  // The socket stays open, but the removal sticks: no walking straight back in.
  c.send(C2S.JOIN_ROOM, { code: h.room.code, name: 'Alpha Two' });
  assert.equal(c.conn.roomCode, null);
  assert.equal(c.conn.errors.at(-1).code, ERR.NOT_ALLOWED);
  assert.match(c.conn.errors.at(-1).message, /host removed you/i);
  assert.equal(h.room.players.size, 2);
  // CONTRACT 4.2 `kick` says only "kicked to the target, roomState": the bar itself is the
  // actual rule (roomAccess.KICK_BAR_MS, 10 min, on the connection and its address), so pin it.
  h.clock.t += KICK_BAR_MS - 2000;
  c.send(C2S.JOIN_ROOM, { code: h.room.code, name: 'Alpha Two' });
  assert.equal(c.conn.roomCode, null, 'still barred just before the bar runs out');
  assert.equal(c.conn.errors.at(-1).code, ERR.NOT_ALLOWED);
  // Other rooms are open to the kicked player, and so is this one once the bar has run out.
  h.clock.t += KICK_BAR_MS + 1000;
  c.send(C2S.JOIN_ROOM, { code: h.room.code, name: 'Alpha Two' });
  assert.equal(c.conn.roomCode, h.room.code);
  assert.equal(c.id, 4, 'with a new id');
});

test('chat is sanitised, capped, and team chat stays inside the team', () => {
  const h = createHarness({ humans: 4, start: false });
  const [a, b, c, d] = h.clients;
  assert.deepEqual(h.clients.map((x) => h.room.players.get(x.id).team), [1, 2, 1, 2]);
  for (const x of h.clients) x.chat.length = 0;
  a.send(C2S.CHAT, { text: `  push\tleft \u0007 now ${'x'.repeat(300)}` });
  a.send(C2S.CHAT, { text: ' \n ' });
  a.send(C2S.CHAT, { text: 'flank right', team: true });
  h.drain();
  assert.equal(b.chat.length, 1, 'the other team only gets the public line; an empty line is dropped');
  assert.equal(b.chat[0].text.length, CHAT_MAX);
  assert.ok(b.chat[0].text.startsWith('push left now xxx'));
  assert.equal(b.chat[0].from, a.id);
  assert.equal(b.chat[0].name, 'Alpha One');
  assert.equal(b.chat[0].team, false);
  assert.deepEqual(c.chat.map((m) => m.team), [false, true]);
  assert.equal(c.chat[1].text, 'flank right');
  assert.equal(d.chat.length, 1);
  assert.equal(a.chat.length, 2, 'the sender sees its own lines');
});

test('a human who joins a running match gets matchStart, a body after loaded, and the weaker side', () => {
  const h = createHarness({ humans: 2, bots: stubBots, settings: { botCount: 2 } });
  const [a] = h.clients;
  h.run(PREROUND_MS / 1000 + 0.2);
  assert.equal(h.match.phase, PHASE.LIVE);
  h.match.teamScores[0] = 3; // ALPHA is ahead in rounds won, the teams are 2 v 2
  const late = h.join('Late One', { loaded: false });
  assert.equal(late.order.filter((t) => t === S2C.MATCH_START).length, 1);
  assert.ok(late.order.indexOf(S2C.ROOM_STATE) < late.order.indexOf(S2C.MATCH_START), 'roomState first, then matchStart');
  assert.equal(late.match.phase, PHASE.LIVE);
  assert.equal(late.match.mapHash, h.match.mapDef.hash);
  assert.deepEqual(late.match.teamScores, [3, 0]);
  assert.equal(h.room.players.get(late.id).team, TEAM.BRAVO, 'level teams: the newcomer reinforces the side that is behind');
  h.run(0.2);
  assert.ok(late.snapshots > 0, 'snapshots arrive while still loading');
  assert.equal(late.self, null, 'but without a body');
  assert.ok(!a.players.some((p) => p.id === late.id));
  late.send(C2S.LOADED);
  h.run(0.2);
  assert.ok(late.self && late.self.alive, 'the body arrives after loaded');
  assert.equal(late.self.team, TEAM.BRAVO);
  assert.ok(a.players.some((p) => p.id === late.id), 'everyone else sees it');
  assert.ok(a.room.players.find((p) => p.id === late.id).loaded);
});

test('a join after a private match ended lands in the lobby (it played nothing: no summary) and plays the next match', () => {
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(PREROUND_MS / 1000 + 0.2);
  h.match.matchEndsAt = h.match.time + 100;
  h.run(0.5);
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(h.room.phase, 'lobby');
  const late = h.join('Late One');
  assert.ok(late.room, 'the joiner is in the room');
  assert.equal(late.room.phase, 'lobby');
  assert.equal(late.room.players.find((p) => p.id === late.id).onSummary, false, 'back in the room from the start');
  assert.ok(!late.order.includes(S2C.MATCH_START));
  assert.ok(!late.order.includes(S2C.MATCH_END), 'no result of a match it did not play');
  a.send(C2S.BACK_TO_ROOM);
  a.send(C2S.START_MATCH);
  h.drain();
  assert.ok(late.order.includes(S2C.MATCH_START));
  for (const c of h.clients) c.send(C2S.LOADED);
  h.run(0.2);
  assert.ok(late.self && late.self.alive);
});

test('in a match the kit is bought, not chosen: a change is refused, a purchase is re-equipped in place', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb' } });
  const [a, b] = h.clients;
  h.run(0.5);
  assert.equal(h.match.phase, PHASE.PREROUND);
  const before = { x: a.self.x, z: a.self.z, yaw: a.self.yaw };
  b.events.length = 0;
  // The economy (6.9): in a match the kit is bought, not chosen - a loadout change is refused in
  // every mode, and the room keeps the kit the player brought.
  a.send(C2S.SET_LOADOUT, { loadout: { primary: 'hammer', secondary: 'judge', tactical: 'smoke' } });
  h.run(0.1);
  assert.equal(a.conn.errors.length, 1, 'the change is refused');
  assert.equal(a.conn.errors[0].code, 'NOT_ALLOWED');
  assert.deepEqual(a.self.weapons, ['kr7', 'p9'], 'the kit in the hands is untouched');
  assert.deepEqual(h.room.players.get(a.id).loadout, { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, 'the room keeps the kit');
  // The purchase is what changes the kit, and it applies at once: the same place, and the others
  // see a spawn event with the new weapons.
  h.buyKit(a, { primary: 'hammer', secondary: 'judge', tactical: 'smoke' });
  h.run(0.1);
  assert.deepEqual(a.self.weapons, ['hammer', 'judge']);
  assert.equal(a.self.tactical, 'smoke');
  assert.deepEqual({ x: a.self.x, z: a.self.z, yaw: a.self.yaw }, before, 'same place');
  const spawn = b.events.find((e) => e.type === 'spawn' && e.id === a.id);
  assert.ok(spawn, 'the others get a spawn event with the new weapons');
  assert.equal(WEAPON_IDS[spawn.w0], 'hammer');
  // Once live, a change is refused as well: the kit waits for the next buy window.
  h.run(PREROUND_MS / 1000);
  a.send(C2S.SET_LOADOUT, { loadout: { primary: 'longbow', secondary: 'p9', tactical: 'flash' } });
  h.run(0.1);
  assert.deepEqual(a.self.weapons, ['hammer', 'judge'], 'the kit in the hands is untouched');
  assert.equal(h.room.players.get(a.id).loadout.primary, 'hammer', 'the room keeps the kit it was bought');
});

test('Quick Play creates a public room with bots and starts at once; the next player joins it', () => {
  const clock = { t: 1000 };
  const manager = new RoomManager({ now: () => clock.t, bots: stubBots });
  const a = fakeConn();
  manager.handle(a, { t: C2S.QUICK_PLAY, name: 'Rook' });
  const room = manager.get(a.roomCode);
  assert.ok(room);
  assert.equal(room.settings.isPublic, true);
  assert.equal(room.settings.botCount, 7);
  assert.equal(room.players.size, 8);
  assert.equal(room.phase, 'match', 'the match starts immediately');
  const types = a.take().map((m) => m.t);
  assert.ok(types.includes(S2C.ROOM_STATE) && types.includes(S2C.MATCH_START));

  // A private room with more humans is not a Quick Play target.
  const p1 = fakeConn();
  const p2 = fakeConn();
  manager.handle(p1, { t: C2S.CREATE_ROOM, name: 'Private One', settings: { mapId: 'testrange' } });
  manager.handle(p2, { t: C2S.JOIN_ROOM, name: 'Private Two', code: p1.roomCode });
  const b = fakeConn();
  manager.handle(b, { t: C2S.QUICK_PLAY, name: 'Vik' });
  assert.equal(b.roomCode, room.code, 'the second Quick Play lands in the public room');
  assert.equal(manager.size, 2);
  assert.ok(b.take().some((m) => m.t === S2C.MATCH_START), 'and straight into its match');

  // After the match the room keeps its summary and waits: no lobby, and a new match never starts by itself.
  manager.handle(a, { t: C2S.LOADED });
  manager.handle(b, { t: C2S.LOADED });
  const pumpFor = (ms) => {
    for (let t = 0; t < ms; t += TICK_MS) {
      clock.t += TICK_MS;
      manager.pump(clock.t);
    }
  };
  pumpFor(PREROUND_MS + 200);
  room.match.matchEndsAt = room.match.time + 50;
  pumpFor(30000);
  assert.equal(room.phase, 'match', 'never a lobby');
  assert.equal(room.match.phase, PHASE.POST);
  assert.equal(room.matchesPlayed, 1, 'no automatic restart');
  // Quick Play never parks a newcomer on a finished match: it opens a room that plays now.
  const idle = fakeConn();
  manager.handle(idle, { t: C2S.QUICK_PLAY, name: 'Impatient' });
  assert.notEqual(idle.roomCode, room.code);
  assert.equal(manager.get(idle.roomCode).phase, 'match');
  manager.handle(idle, { t: C2S.LEAVE_ROOM });
  // Nobody can start it again for everyone: the host's START is refused.
  b.take();
  manager.handle(a, { t: C2S.START_MATCH });
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.NOT_ALLOWED]);
  // PLAY AGAIN: the next match starts for the player who pressed it (nothing else plays), and only them.
  manager.handle(a, { t: C2S.PLAY_AGAIN, name: 'Rook' });
  assert.equal(room.matchesPlayed, 2);
  assert.notEqual(room.match.phase, PHASE.POST, 'a fresh match replaced the finished one');
  assert.ok(!b.take().some((m) => m.t === S2C.MATCH_START), 'the other player stays on their summary');
  // A newcomer joins that match straight away, by Quick Play or by code.
  const c = fakeConn();
  manager.handle(c, { t: C2S.JOIN_ROOM, name: 'Late', code: room.code });
  assert.equal(c.roomCode, room.code);
  assert.ok(c.take().some((m) => m.t === S2C.MATCH_START));
});

test('Quick Play takes the playing public match with the most humans, and never one on its summary', () => {
  const clock = { t: 1000 };
  const manager = new RoomManager({ now: () => clock.t, bots: stubBots });
  const pumpFor = (ms) => {
    for (let t = 0; t < ms; t += TICK_MS) {
      clock.t += TICK_MS;
      manager.pump(clock.t);
    }
  };
  const a = fakeConn();
  const a2 = fakeConn();
  manager.handle(a, { t: C2S.QUICK_PLAY, name: 'First' });
  manager.handle(a2, { t: C2S.QUICK_PLAY, name: 'Second' });
  const ending = manager.get(a.roomCode);
  assert.equal(a2.roomCode, ending.code);
  manager.handle(a, { t: C2S.LOADED });
  manager.handle(a2, { t: C2S.LOADED });
  pumpFor(PREROUND_MS + 200);
  ending.match.matchEndsAt = ending.match.time + 50;
  pumpFor(500);
  assert.equal(ending.match.phase, PHASE.POST);

  // Nothing is playing: the room on its summary (two humans) is never a target; a new room plays now.
  const b = fakeConn();
  manager.handle(b, { t: C2S.QUICK_PLAY, name: 'Plays Now' });
  assert.notEqual(b.roomCode, ending.code);
  const fresh = manager.get(b.roomCode);
  assert.ok(b.take().some((m) => m.t === S2C.MATCH_START));

  // A hosted public room in the middle of its match, with two humans: fuller than the fresh one (a Rise
  // room: PLAY's pool).
  const host = fakeConn();
  const guest = fakeConn();
  manager.handle(host, { t: C2S.CREATE_ROOM, name: 'Open Host', settings: { mapId: 'testrange', isPublic: true, botCount: 3, mode: 'tdm' } });
  manager.handle(guest, { t: C2S.JOIN_ROOM, name: 'Open Guest', code: host.roomCode });
  manager.handle(host, { t: C2S.START_MATCH });
  const playing = manager.get(host.roomCode);
  const d = fakeConn();
  manager.handle(d, { t: C2S.QUICK_PLAY, name: 'Most Humans' });
  assert.equal(d.roomCode, playing.code, 'the playing match with the most humans');
  assert.ok(d.take().some((m) => m.t === S2C.MATCH_START));
  assert.equal(fresh.humanCount(), 1);
  assert.equal(ending.humanCount(), 2, 'the finished room still holds its readers, untouched');
});

test('creating rooms is rate limited per connection and the server caps the room count', () => {
  const clock = { t: 1000 };
  const manager = new RoomManager({ now: () => clock.t });
  const a = fakeConn();
  for (let i = 0; i < 6; i++) {
    manager.handle(a, { t: C2S.CREATE_ROOM, name: 'Spammer', settings: { mapId: 'testrange' } });
    manager.handle(a, { t: C2S.LEAVE_ROOM });
  }
  assert.deepEqual(a.errors.map((e) => e.code), [ERR.RATE_LIMIT, ERR.RATE_LIMIT], 'four rooms pass, the rest wait');
  assert.match(a.errors[0].message, /rooms/i);
  clock.t += 31000;
  manager.handle(a, { t: C2S.CREATE_ROOM, name: 'Spammer', settings: { mapId: 'testrange' } });
  assert.ok(a.roomCode, 'allowed again after the window');
  manager.handle(a, { t: C2S.LEAVE_ROOM });

  // Many connections from one address share a larger budget.
  let refused = 0;
  for (let i = 0; i < 14; i++) {
    const c = fakeConn('203.0.113.9');
    manager.handle(c, { t: C2S.CREATE_ROOM, name: 'Same Address', settings: { mapId: 'testrange' } });
    if (c.errors.some((e) => e.code === ERR.RATE_LIMIT)) refused++;
    manager.handle(c, { t: C2S.LEAVE_ROOM });
  }
  assert.equal(refused, 2, 'twelve rooms per address and minute');
  assert.equal(manager.size, 0);

  clock.t += 120000;
  const conns = [];
  while (manager.size < MAX_ROOMS) {
    const c = fakeConn();
    manager.handle(c, { t: C2S.CREATE_ROOM, name: 'Filler', settings: { mapId: 'testrange' } });
    assert.deepEqual(c.errors, []);
    conns.push(c);
  }
  const extra = fakeConn();
  manager.handle(extra, { t: C2S.CREATE_ROOM, name: 'Too Many', settings: { mapId: 'testrange' } });
  manager.handle(extra, { t: C2S.QUICK_PLAY, name: 'Too Many' });
  assert.deepEqual(extra.errors.map((e) => e.code), [ERR.SERVER_FULL, ERR.SERVER_FULL]);
  for (const c of conns) manager.leave(c);
  assert.ok(manager.size <= 12);
});

// The private-room lifecycle a host and a guest actually live through, pinned through CREATE_ROOM /
// RoomManager / Room (CONTRACT 4.2, 6.1).

test('a lobby-created private room starts each mode on that mode\'s own terms', () => {
  process.env.ENABLE_GRAVEYARD = '1';
  try {
    const manager = new RoomManager({ now: () => 1000 });
    const cases = [['tdm', { mapId: 'testrange' }], ['ffa', { mapId: 'testrange' }], ['bomb', { mapId: 'testrange' }], ['sitehold', { mapId: 'testrange' }], ['zombies', {}]];
    for (const [mode, extra] of cases) {
      const c = fakeConn();
      manager.handle(c, { t: C2S.CREATE_ROOM, name: 'Host', settings: { ...extra, mode } });
      assert.deepEqual(c.errors, [], `${mode}: the room is created`);
      const room = manager.get(c.roomCode);
      assert.equal(room.phase, 'lobby', `${mode}: a private room opens in its lobby`);
      assert.equal(room.settings.mode, mode);
      assert.equal(room.settings.isPublic, false, `${mode}: private`);
      assert.equal(room.settings.mapId, mode === 'zombies' ? 'graveyard' : 'testrange');
      assert.equal(room.settings.scoreLimit, DEFAULT_SCORE_LIMIT[mode], `${mode}: its own score limit`);
      assert.equal(room.settings.timeLimit, DEFAULT_TIME_LIMIT_BY_MODE[mode], `${mode}: its own clock`);
      assert.equal(room.settings.botCount, mode === 'zombies' ? 0 : DEFAULT_BOT_COUNT, `${mode}: its own bot count`);
      assert.equal(botsOf(room).length, mode === 'zombies' ? 0 : DEFAULT_BOT_COUNT, `${mode}: the roster is seated before the first match`);
      const state = JSON.parse(c.frames.at(-1));
      assert.equal(state.t, S2C.ROOM_STATE);
      assert.equal(state.you, c.playerId, 'its own row');
      assert.equal(state.room.phase, 'lobby');
      assert.deepEqual(state.room.settings, room.settings, `${mode}: the host is told the terms it will play`);
      manager.leave(c);
      assert.equal(manager.size, 0);
    }
  } finally {
    delete process.env.ENABLE_GRAVEYARD;
  }
});

test('a host settings change is a roomState frame on the guest: the map and the score limit it now plays', () => {
  const h = createHarness({ humans: 2, start: false });
  const [a, b] = h.clients;
  h.drain();
  const before = b.conn.frames.length;
  b.send(C2S.UPDATE_SETTINGS, { settings: { mapId: 'sandhaven', scoreLimit: 75 } });
  assert.deepEqual(errorCodes(b), [ERR.NOT_HOST], 'a guest cannot set the room up');
  assert.equal(b.conn.frames.length, before, 'a refusal is not broadcast');
  a.send(C2S.UPDATE_SETTINGS, { settings: { mapId: 'sandhaven', scoreLimit: 75 } });
  h.drain();
  assert.deepEqual(errorCodes(a), []);
  assert.equal(b.room.settings.mapId, 'sandhaven');
  assert.equal(b.room.settings.scoreLimit, 75);
  const frame = JSON.parse(b.conn.frames.at(-1));
  assert.equal(frame.t, S2C.ROOM_STATE, 'the guest gets the room as it now is');
  assert.equal(frame.room.settings.mapId, 'sandhaven');
  assert.equal(frame.room.settings.scoreLimit, 75);
  assert.equal(frame.you, b.id, 'with its own row');
});

test('the host leaving the lobby hands the room on to the longest-seated human; the last human closes it', () => {
  // CONTRACT 4.2 "Disconnects": "If the host left, the human who has been in the room longest
  // becomes host, preferring one who is back in it (not `onSummary` ...). A room is destroyed
  // (match stopped, timers cleared) when its last human leaves."
  const h = createHarness({ humans: 2, start: false });
  const [a, b] = h.clients;
  const code = h.room.code;
  h.drain();
  a.send(C2S.LEAVE_ROOM);
  h.drain();
  assert.equal(h.manager.get(code), h.room, 'the room is not closed while a human is left');
  assert.equal(h.room.hostId, b.id, 'the longest-seated human is the host');
  assert.equal(b.kicked, null, 'a plain leave is not a kick');
  const frame = JSON.parse(b.conn.frames.at(-1));
  assert.equal(frame.t, S2C.ROOM_STATE);
  assert.equal(frame.room.hostId, b.id);
  assert.equal(frame.room.players.find((p) => p.id === b.id).isHost, true, 'its own row is the host');
  assert.equal(frame.room.players.find((p) => p.id === a.id), undefined, 'the leaver is gone');
  b.send(C2S.LEAVE_ROOM);
  assert.equal(h.manager.size, 0, 'the room closes with its last human');
  assert.equal(h.manager.get(code), null);
});

test('one human and bots: a dropped socket holds its seat and the match plays on; past the grace the room closes', () => {
  // CONTRACT 9 "Mid-match rejoin (Tier 2.6)": the seat is held for REJOIN_GRACE_MS and the same
  // identity rebinds it; past the grace the seat is released. CONTRACT 4.2: the room dies with its
  // last human (bots are not humans).
  const h = createHarness({ humans: 1, bots: stubBots, settings: { botCount: 3 } });
  const [a] = h.clients;
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.equal(h.match.phase, PHASE.LIVE, 'the match runs with one human and bots');
  const id = a.id;
  const code = h.room.code;
  a.conn.identity = { kind: 'guest', profileId: 0, guestId: 'guest-solo' };
  h.manager.leave(a.conn);
  assert.ok(h.room.players.has(id), 'the seat is held');
  assert.equal(h.room.players.get(id).conn, null, 'with no socket');
  assert.ok(h.match.players.has(id), 'its body stays in the match');
  const tick = h.match.tick;
  h.run(1);
  assert.equal(h.match.phase, PHASE.LIVE, 'the bots keep the match running');
  assert.ok(h.match.tick > tick, 'and it is still stepped');
  // Inside the grace the same identity rebinds the seat, the body and the match.
  const back = fakeConn();
  back.identity = { kind: 'guest', profileId: 0, guestId: 'guest-solo' };
  h.manager.handle(back, { t: C2S.JOIN_ROOM, code, name: 'Alpha One' });
  assert.equal(back.playerId, id, 'the same seat');
  assert.equal(h.match.players.get(id).room.conn, back, 'the same body, on the new socket');
  const msgs = back.take();
  assert.ok(msgs.some((m) => m.t === S2C.ROOM_STATE));
  assert.ok(msgs.some((m) => m.t === S2C.MATCH_START));
  // Drop again and let the grace run out: the seat goes, and the room with its last human.
  h.manager.leave(back);
  assert.ok(h.room.players.has(id), 'held again');
  h.run(REJOIN_GRACE_MS / 1000 + 2);
  assert.equal(h.manager.get(code), null, 'the room closes with its last human');
  assert.equal(h.manager.size, 0);
});
