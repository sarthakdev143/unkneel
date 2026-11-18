// ctx.game under Node with a fake ctx (CONTRACT 7.3, 8.2, 8.3, 8.6): the room
// mirror, UI intents, the leave sequence, the loading-is-silent rule and join
// in progress. (Combat events, grenades and the camera: netplay-combat.test.js.)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx, createMiniServer, createLink, connectClient } from '../client/src/game/dev/harness.js';
import { EV } from '../shared/events.js';
import { TICK_MS, TEAM, PHASE, BUTTON, LEAN_BUTTONS } from '../shared/constants.js';
import { S2C, C2S } from '../shared/protocol.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';

const sim = simStatus();
const needSim = sim.all ? false : `shared/sim placeholder: ${sim.placeholders.join(', ')}`;

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

/** A game that has a room (and optionally a match) but no simulation running: for the session rules. */
function lobby() {
  const server = createMiniServer({ world, mapDef });
  server.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA });
  server.addPlayer(2, { name: 'Rook', team: TEAM.BRAVO });
  server.addPlayer(3, { name: 'Vik', team: TEAM.ALPHA });
  const link = createLink({ server, playerId: 1 });
  const h = createFakeCtx({ net: link.net });
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  let now = link.now();
  const frame = (ms = TICK_MS) => {
    now += ms;
    link.advanceTo(now);
    return h.frame(ms / 1000);
  };
  return { server, link, h, game, frame };
}

test('lean access: the client follows roomState.lean and masks its own cmds', { skip: needSim }, () => {
  // Refused: the roomState before the match says so, and the client never sends a lean bit.
  const c = connectClient({ createGame, world, mapDef, lean: false });
  assert.equal(c.game.canLean(), false);
  const sent = [];
  const onInput = c.server.onInput;
  c.server.onInput = (id, cmds) => {
    for (const cmd of cmds) sent.push(cmd.buttons);
    return onInput(id, cmds);
  };
  let sprinted = 0;
  for (let i = 0; i < 40; i++) {
    c.run(1, BUTTON.FORWARD | BUTTON.SPRINT | BUTTON.LEAN_RIGHT);
    const s = c.game.getLocalState();
    assert.equal(s.lean, 0, 'the prediction never leans');
    if (s.sprinting) sprinted++;
  }
  assert.ok(sent.length > 20, `cmds reached the server (${sent.length})`);
  assert.ok(sent.every((b) => (b & LEAN_BUTTONS) === 0), 'no cmd carries a lean bit');
  assert.ok(sent.some((b) => (b & BUTTON.SPRINT) !== 0));
  assert.ok(sprinted > 10, `the predicted player sprints (${sprinted} frames)`);
  assert.equal(c.stats().corrections, c.joined.corrections, 'the prediction agrees with the server');
  // Allowed (the default), and a roomState without the field: both may lean.
  const d = connectClient({ createGame, world, mapDef });
  assert.equal(d.game.canLean(), true);
  d.run(15, BUTTON.LEAN_RIGHT);
  assert.equal(d.game.getLocalState().lean, 1);
  const e = connectClient({ createGame, world, mapDef, lean: null });
  assert.equal(e.game.canLean(), true, 'an absent field means allowed');
});

test('room: ROOM_JOINED then ROOM_STATE, roster diffs, getters, relations', () => {
  const s = lobby();
  assert.equal(s.game.getRoom(), null);
  assert.equal(s.game.getLocalId(), 0);
  assert.equal(s.game.getPlayerName(2), '');
  assert.equal(s.game.getPhase(), -1);
  assert.deepEqual(s.game.getTeamScores(), [0, 0]);
  assert.equal(s.game.getLocalView().active, false);
  assert.equal(s.game.getLocalState(), null);
  s.link.push(s.server.roomState(1, 'lobby'));
  s.frame();
  assert.deepEqual(s.h.names().filter((n) => n.startsWith('room:')), ['room:joined', 'room:state']);
  assert.equal(s.h.getState(), 'lobby');
  assert.equal(s.game.getLocalId(), 1);
  assert.equal(s.game.isHost(), true);
  assert.equal(s.game.getPlayerName(2), 'Rook');
  assert.equal(s.game.getPlayerName(0), '');
  assert.equal(s.game.getTeamOf(3), TEAM.ALPHA);
  assert.deepEqual([s.game.isEnemy(1), s.game.isEnemy(2), s.game.isEnemy(3), s.game.isEnemy(99)], [false, true, false, true]);
  assert.equal(s.game.getSelectableMaps()[0].id, 'testrange');
  // A player leaves, another joins, the host changes.
  const next = s.server.roomState(1, 'lobby');
  next.room.players = next.room.players.filter((p) => p.id !== 3);
  next.room.players.push({ id: 4, name: 'Late', team: TEAM.BRAVO, isBot: true, isHost: false, loadout: s.game.getLoadout(), ping: 0, loaded: true });
  next.room.hostId = 2;
  s.link.push(next);
  s.frame();
  assert.deepEqual(s.h.last(EV.PLAYER_JOINED), { id: 4, name: 'Late', team: TEAM.BRAVO, isBot: true });
  assert.deepEqual(s.h.last(EV.PLAYER_LEFT), { id: 3, name: 'Vik', isBot: true });
  assert.deepEqual(s.h.last(EV.HOST_CHANGED), { id: 2, name: 'Rook', isYou: false });
  assert.equal(s.game.isHost(), false);
  // Chat relations and server errors pass straight through.
  s.link.push({ t: S2C.CHAT, from: 2, name: 'Rook', team: false, text: 'hi', time: 1 });
  s.link.push({ t: S2C.CHAT, from: 0, name: '', team: false, text: 'Late joined', time: 2 });
  s.link.push({ t: S2C.ERROR, code: 'NOT_HOST', message: 'Only the host can do that.' });
  s.frame();
  assert.deepEqual(s.h.log.filter((e) => e.name === EV.CHAT).map((e) => e.payload.relation), ['hostile', 'system']);
  assert.deepEqual(s.h.last(EV.NET_ERROR), { code: 'NOT_HOST', message: 'Only the host can do that.' });
});

test('intents: UI events become protocol messages; the loadout is saved and announced', () => {
  const s = lobby();
  const emit = (name, payload) => s.h.events.emit(name, payload);
  emit(EV.UI_CREATE_ROOM, { name: 'Ghost', settings: { mapId: 'testrange' } });
  emit(EV.UI_JOIN_ROOM, { name: 'Ghost', code: 'ABCDE' });
  emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  emit(EV.UI_SET_TEAM, { team: 2 });
  emit(EV.UI_UPDATE_ROOM_SETTINGS, { settings: { botCount: 3 } });
  emit(EV.UI_START_MATCH, {});
  emit(EV.UI_KICK, { id: 5 });
  emit(EV.UI_CHAT_SEND, { text: 'gl', team: true });
  assert.deepEqual(s.link.sent.map((m) => m.t), [C2S.CREATE_ROOM, C2S.JOIN_ROOM, C2S.QUICK_PLAY, C2S.SET_TEAM, C2S.UPDATE_SETTINGS, C2S.START_MATCH, C2S.KICK, C2S.CHAT]);
  assert.equal(s.h.settings.callsign, 'Ghost', 'the callsign is saved');
  assert.deepEqual(s.link.sent[0].loadout, s.game.getLoadout());
  assert.equal(s.link.sent[1].code, 'ABCDE');
  assert.deepEqual(s.link.sent[7], { t: C2S.CHAT, text: 'gl', team: true });
  // Outside a room the loadout is only saved; in a room it is also sent. Garbage is sanitised.
  emit(EV.UI_SET_LOADOUT, { loadout: { primary: 'longbow', secondary: 'judge', tactical: 'smoke' } });
  assert.equal(s.link.sent.length, 8);
  assert.deepEqual(s.game.getLoadout(), { primary: 'longbow', secondary: 'judge', tactical: 'smoke' });
  assert.deepEqual(s.h.last(EV.LOADOUT_CHANGED), { loadout: { primary: 'longbow', secondary: 'judge', tactical: 'smoke' }, pending: false });
  s.link.push(s.server.roomState(1, 'lobby'));
  s.frame();
  emit(EV.UI_SET_LOADOUT, { loadout: { primary: 'nonsense', secondary: 'p9', tactical: 'flash' } });
  assert.equal(s.link.sent.at(-1).t, C2S.SET_LOADOUT);
  assert.equal(s.link.sent.at(-1).loadout.secondary, 'p9');
  assert.notEqual(s.link.sent.at(-1).loadout.primary, 'nonsense');
});

test('leave: state is cleared first, then MATCH_CLOSED (if a match was active), then ROOM_LEFT', { skip: needSim }, () => {
  // From a running match.
  let c = connectClient({ createGame, world, mapDef });
  const seen = [];
  const snapshot = (name) => seen.push({ name, room: c.game.getRoom(), match: c.game.getMatch(), view: c.game.getLocalView().active, remotes: c.game.getRemotePlayers().length });
  c.h.events.on(EV.MATCH_CLOSED, () => snapshot('closed'));
  c.h.events.on(EV.ROOM_LEFT, (p) => snapshot(`left:${p.reason}`));
  assert.equal(c.h.getState(), 'live');
  c.h.events.emit(EV.UI_LEAVE_ROOM, {});
  assert.equal(c.link.sent.at(-1).t, C2S.LEAVE_ROOM);
  assert.deepEqual(seen.map((e) => e.name), ['closed', 'left:left'], 'MATCH_CLOSED before ROOM_LEFT');
  for (const e of seen) assert.deepEqual([e.room, e.match, e.view], [null, null, false], `${e.name}: getRoom() and getMatch() are already null`);
  assert.equal(c.h.getState(), 'menu');
  assert.equal(c.game.getPhase(), -1);
  c.frame();
  assert.equal(c.game.getRemotePlayers().length, 0);
  assert.equal(c.game.getCameraMode(), 'cinematic');
  c.h.events.emit(EV.UI_LEAVE_ROOM, {});
  assert.equal(seen.length, 2, 'leaving twice does nothing');

  // Kicked during a match: the same sequence with reason kicked.
  c = connectClient({ createGame, world, mapDef });
  const order = [];
  c.h.events.on(EV.MATCH_CLOSED, () => order.push('closed'));
  c.h.events.on(EV.ROOM_LEFT, (p) => order.push(p.reason));
  c.link.push({ t: S2C.KICKED, reason: 'host' });
  c.frame();
  assert.deepEqual(order, ['closed', 'kicked']);
  assert.equal(c.game.getRoom(), null);

  // A lost connection: ROOM_LEFT {disconnected} only (the NET_STATUS row owns the transition).
  c = connectClient({ createGame, world, mapDef });
  const lost = [];
  c.h.events.on(EV.MATCH_CLOSED, () => lost.push('closed'));
  c.h.events.on(EV.ROOM_LEFT, (p) => lost.push(p.reason));
  c.h.events.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  assert.deepEqual(lost, ['disconnected']);
  assert.deepEqual([c.game.getRoom(), c.game.getMatch()], [null, null]);

  // From the lobby (no match): ROOM_LEFT only.
  const s = lobby();
  const lobbyOrder = [];
  s.h.events.on(EV.MATCH_CLOSED, () => lobbyOrder.push('closed'));
  s.h.events.on(EV.ROOM_LEFT, (p) => lobbyOrder.push(p.reason));
  s.link.push(s.server.roomState(1, 'lobby'));
  s.frame();
  s.h.events.emit(EV.UI_LEAVE_ROOM, {});
  assert.deepEqual(lobbyOrder, ['left']);
});

test('sit out (I5): when the room moves on without the local player (sittingOut in roomState), the end screen closes into the lobby; the others are not affected', { skip: needSim }, () => {
  const c = connectClient({ createGame, world, mapDef });
  const result = { matchId: 1, mode: 'tdm', mapId: 'testrange', reason: 'score', draw: false, winnerTeam: TEAM.ALPHA, winnerId: 0, teamScores: [50, 3], rows: [], mvpId: 1, durationMs: 1, returnAt: 1 };
  c.link.push({ t: S2C.MATCH_END, result });
  c.frame();
  assert.equal(c.h.getState(), 'postmatch');
  // Someone else's room state says the local player sits out: nothing for them.
  const other = c.server.roomState(1, 'match');
  other.room.players = other.room.players.map((p) => ({ ...p, sittingOut: p.id !== 1 }));
  c.link.push(other);
  c.frame();
  assert.equal(c.h.getState(), 'postmatch', 'another player sitting out changes nothing here');
  const mine = c.server.roomState(1, 'match');
  mine.room.players = mine.room.players.map((p) => ({ ...p, sittingOut: p.id === 1 }));
  c.link.push(mine);
  c.frame();
  assert.equal(c.h.count(EV.MATCH_CLOSED), 1);
  assert.equal(c.h.getState(), 'lobby', 'the room plays on; this player waits in its lobby');
  assert.equal(c.game.getMatch(), null);
  assert.equal(c.game.getResult(), null);
});

test('gun game: every other operator is an enemy', () => {
  const s = lobby();
  const state = s.server.roomState(1, 'lobby');
  state.room.settings.mode = 'gungame';
  for (const p of state.room.players) p.team = TEAM.NONE;
  s.link.push(state);
  s.frame();
  assert.deepEqual([s.game.isEnemy(1), s.game.isEnemy(2), s.game.isEnemy(3)], [false, true, true]);
});

test('gun game result: the knife-rung winner is a victory only for that player', { skip: needSim }, () => {
  const c = connectClient({ createGame, world, mapDef });
  const win = { matchId: 1, mode: 'gungame', mapId: 'testrange', reason: 'score', draw: false, winnerTeam: TEAM.NONE, winnerId: 1, teamScores: [9, 0], rows: [], mvpId: 1, durationMs: 1, returnAt: 1 };
  c.link.push({ t: S2C.MATCH_END, result: win });
  c.frame();
  assert.equal(c.h.last(EV.MATCH_END).outcome, 'victory');

  const lost = connectClient({ createGame, world, mapDef });
  const other = { ...win, winnerId: 2 };
  lost.link.push({ t: S2C.MATCH_END, result: other });
  lost.frame();
  assert.equal(lost.h.last(EV.MATCH_END).outcome, 'defeat');
});

test('match flow: return to the lobby closes the match; the result outcome is relative to the local player', { skip: needSim }, () => {
  const c = connectClient({ createGame, world, mapDef });
  const result = { matchId: 1, mode: 'tdm', mapId: 'testrange', reason: 'score', draw: false, winnerTeam: TEAM.BRAVO, winnerId: 0, teamScores: [3, 50], rows: [], mvpId: 2, durationMs: 1, returnAt: 1 };
  c.link.push({ t: S2C.MATCH_END, result });
  c.frame();
  assert.equal(c.h.last(EV.MATCH_END).outcome, 'defeat');
  assert.equal(c.h.getState(), 'postmatch');
  assert.equal(c.game.getResult().winnerTeam, TEAM.BRAVO);
  assert.equal(c.game.getCameraMode(), 'cinematic', 'the end screen sits over the cinematic');
  const corrections = c.stats().corrections;
  c.run(30);
  assert.equal(c.stats().corrections, corrections, 'the post-match coast of the body is not a misprediction');
  c.link.push(c.server.roomState(1, 'lobby'));
  c.frame();
  assert.equal(c.h.count(EV.MATCH_CLOSED), 1);
  assert.equal(c.h.getState(), 'lobby');
  assert.notEqual(c.game.getRoom(), null);
  assert.equal(c.game.getMatch(), null);
  assert.equal(c.game.getResult(), null);
});

test('loading is silent: state is applied, FLOW / SRV events wait, MATCH_INCOMING and NET events do not', { skip: needSim }, () => {
  const s = lobby();
  s.server.players.get(2).spawn = mapDef.spawns.bravo[0];
  s.link.push(s.server.roomState(1));
  const start = s.server.matchStart();
  start.match.scores = [{ id: 2, kills: 4, deaths: 1, assists: 0, score: 400, ping: 30, streak: 2 }, { id: 3, kills: 6, deaths: 0, assists: 1, score: 650, ping: 10, streak: 6 }];
  start.match.teamScores = [6, 4];
  start.match.sweeps = [{ team: TEAM.ALPHA, id: 3, until: s.server.time + 60000 }];
  s.link.push(start);
  s.frame();
  assert.equal(s.h.getState(), 'loading');
  assert.equal(s.h.count(EV.MATCH_INCOMING), 1);
  // Join in progress: everything already running is readable at once.
  assert.equal(s.game.getPhase(), PHASE.LIVE);
  assert.deepEqual(s.game.getTeamScores(), [6, 4]);
  assert.deepEqual(s.game.getScores().map((r) => r.id), [3, 2], 'sorted by score');
  assert.equal(s.game.getScore(2).kills, 4);
  assert.equal(s.game.getScore(77), null);
  assert.equal(s.game.isSweepActive(), true);
  assert.ok(s.game.getPhaseTimeLeft() > 500000);
  // While the world builds: players spawn, one dies, a smoke pops, the score moves.
  s.server.spawn(2);
  s.server.spawn(3);
  s.server.smokes.push({ id: 9, x: 1, y: 0, z: 1, radius: 5, until: s.server.time + 14000 });
  for (let i = 0; i < 20; i++) s.frame();
  s.server.kill(2, 3);
  s.server.teamScores = [7, 4];
  for (let i = 0; i < 20; i++) s.frame();
  const quiet = s.h.names().filter((n) => !n.startsWith('room:') && n !== EV.MATCH_INCOMING && n !== EV.APP_STATE);
  assert.deepEqual(quiet, [], `nothing but NET events and MATCH_INCOMING while loading (saw ${quiet})`);
  assert.deepEqual(s.game.getTeamScores(), [7, 4], 'but the state kept up');
  assert.equal(s.game.getSmokes().length, 1);
  assert.equal(s.game.getMatch().teamScores[0], 7, 'getMatch() is the live object');
  assert.ok(s.game.getMatch().tick > 0);
  assert.equal(s.game.getRemotePlayer(2).alive, false, 'the kill was applied to the view');
  // A newer match supersedes the load in progress.
  s.server.matchId = 2;
  s.link.push(s.server.matchStart());
  s.frame();
  assert.equal(s.h.count(EV.MATCH_INCOMING), 2);
  assert.equal(s.game.getMatch().matchId, 2);
  assert.deepEqual([s.game.getScores().length, s.game.isSweepActive()], [0, false], 'match-scoped state restarts with the new matchStart');
  for (let i = 0; i < 6; i++) s.frame();
  // Loading done: events flow from the next snapshot on, nothing is replayed.
  s.h.finishLoading(world, mapDef);
  assert.equal(s.h.getState(), 'live');
  assert.equal(s.link.sent.at(-1).t, C2S.LOADED);
  assert.equal(s.h.count(EV.SMOKE_START), 0);
  s.server.spawn(1);
  for (let i = 0; i < 12; i++) s.frame();
  assert.equal(s.h.count(EV.LOCAL_SPAWNED), 1);
  assert.equal(s.h.count(EV.KILL), 0, 'the kill that happened during loading is not replayed');
  assert.equal(s.game.getSmokes().length, 1, 'the cloud is read from the getter instead');
  assert.equal(s.h.errors.length, 0);
});

