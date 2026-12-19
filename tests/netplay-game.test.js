// ctx.game under Node with a fake ctx (CONTRACT 7.3, 8.2, 8.3, 8.6): the room
// mirror, UI intents, the leave sequence, the loading-is-silent rule and join
// in progress. (Combat events, grenades and the camera: netplay-combat.test.js.)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx, createMiniServer, createLink, connectClient } from '../client/src/game/dev/harness.js';
import { EV } from '../shared/events.js';
import { TICK_MS, DT, TEAM, PHASE, BUTTON, LEAN_BUTTONS, CMD_STALL_GRACE_TICKS, RESPAWN_DELAY, ZONE, HEALTH_MAX, ERR } from '../shared/constants.js';
import { S2C, C2S } from '../shared/protocol.js';
import { loadMap } from '../shared/maps/index.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { stepMovement } from '../shared/sim/movement.js';
import { fallDamage } from '../shared/ballistics.js';
import { causeIndex } from '../shared/weapons.js';
import { clonePlayerState, createSimOut, resetSimOut, createInputCmd, copyInputCmd } from '../shared/playerState.js';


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

test('lean: free for every player, the client predicts the lean and sends the bits as pressed', () => {
  const c = connectClient({ createGame, world, mapDef });
  assert.equal('canLean' in c.game, false, 'no access to ask about');
  const sent = [];
  const onInput = c.server.onInput;
  c.server.onInput = (id, cmds) => {
    for (const cmd of cmds) sent.push(cmd.buttons);
    return onInput(id, cmds);
  };
  c.run(15, BUTTON.LEAN_RIGHT);
  assert.equal(c.game.getLocalState().lean, 1, 'the prediction leans');
  assert.ok(sent.length > 5, `cmds reached the server (${sent.length})`);
  assert.ok(sent.some((bits) => (bits & LEAN_BUTTONS) === BUTTON.LEAN_RIGHT), 'the lean bit goes out as pressed');
  assert.equal(c.stats().corrections, c.joined.corrections, 'the prediction agrees with the server');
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

test('the game subsystem installs CrazyGames\' own chunk on a CrazyGames page, and only there (9.14)', async () => {
  for (const name of ['crazygames', 'poki', null]) {
    const server = createMiniServer({ world, mapDef });
    server.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA });
    const link = createLink({ server, playerId: 1 });
    const h = createFakeCtx({ net: link.net });
    const installs = [];
    h.ctx.portal = { name, install: (mod, ctx) => installs.push([typeof mod.createCrazyGames, typeof mod.wireCrazyGames, ctx === h.ctx]) };
    const game = createGame();
    h.ctx.game = game;
    game.init(h.ctx);
    for (let i = 0; i < 20 && installs.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(installs, name === 'crazygames' ? [['function', 'function', true]] : [], String(name));
    game.dispose();
  }
});

test('a portal page (9.14): chat and callsigns through its filter both ways; with its chat off, no player lines in or out', () => {
  const s = lobby();
  const portal = { chat: true, chatEnabled: () => portal.chat, filterText: (text) => String(text).replace(/darn/gi, '****') };
  s.h.ctx.portal = portal;
  const next = s.server.roomState(1, 'lobby');
  next.room.players.find((p) => p.id === 2).name = 'DarnRook';
  s.link.push(next);
  s.frame();
  assert.equal(s.game.getPlayerName(2), '****Rook', 'a callsign shows filtered everywhere it is read');
  s.link.push({ t: S2C.CHAT, from: 2, name: 'DarnRook', team: false, text: 'darn it', time: 1 });
  s.frame();
  assert.deepEqual(s.h.last(EV.CHAT), { from: 2, name: '****Rook', text: '**** it', teamOnly: false, relation: 'hostile' });
  s.h.events.emit(EV.UI_CHAT_SEND, { text: 'oh darn', team: false });
  assert.deepEqual(s.link.sent.at(-1), { t: C2S.CHAT, text: 'oh ****', team: false }, 'what this player sends is filtered too');

  portal.chat = false;
  const lines = s.h.log.filter((e) => e.name === EV.CHAT).length;
  s.link.push({ t: S2C.CHAT, from: 2, name: 'Rook', team: false, text: 'hello?', time: 2 });
  s.link.push({ t: S2C.CHAT, from: 0, name: '', team: false, text: 'Vik left', time: 3 });
  s.frame();
  assert.deepEqual(s.h.log.filter((e) => e.name === EV.CHAT).slice(lines).map((e) => e.payload.text), ['Vik left'], 'only the room\'s own lines');
  const sent = s.link.sent.length;
  s.h.events.emit(EV.UI_CHAT_SEND, { text: 'anyone?', team: false });
  assert.equal(s.link.sent.length, sent, 'nothing is sent');
});

test('room requests sent this page are counted (a portal\'s own Quick Play must never follow the player\'s PLAY)', () => {
  const s = lobby();
  assert.equal(s.game.getRoomRequestCount(), 0);
  s.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  assert.equal(s.game.getRoomRequestCount(), 1);
  s.h.events.emit(EV.UI_JOIN_ROOM, { name: 'Ghost', code: 'ABCDE' });
  assert.equal(s.game.getRoomRequestCount(), 2);
});

test('CrazyGames\' launch Quick Play, sent by the boot before the session existed (7.1), is one of this page\'s room requests: counted, and its answer is the room joined', () => {
  const server = createMiniServer({ world, mapDef });
  server.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA });
  const link = createLink({ server, playerId: 1 });
  const h = createFakeCtx({ net: link.net });
  h.ctx.app.launchQuickPlaySent = () => true;
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  assert.equal(game.getRoomRequestCount(), 1, 'the chunk on Home adds no second Quick Play (9.14)');
  assert.equal(link.sent.length, 0, 'nothing is sent again');
  link.push(server.roomState(1, 'lobby'));
  h.frame(TICK_MS / 1000);
  assert.ok(h.last(EV.ROOM_JOINED), 'its answer is joined');
  // Without one, nothing is counted.
  const plain = createFakeCtx({ net: createLink({ server, playerId: 1 }).net });
  const other = createGame();
  plain.ctx.game = other;
  other.init(plain.ctx);
  assert.equal(other.getRoomRequestCount(), 0);
});

test('a lost connection takes the room requests it carried with it: the boot\'s launch Quick Play no longer counts (Home\'s chunk may ask again), and PLAY, Cancel, PLAY on the next socket joins the second room', () => {
  const server = createMiniServer({ world, mapDef });
  server.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA });
  const link = createLink({ server, playerId: 1 });
  const h = createFakeCtx({ net: link.net });
  h.ctx.app.launchQuickPlaySent = () => true;
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  assert.equal(game.getRoomRequestCount(), 1);
  // The socket is lost before any answer (no room yet): a reconnect follows.
  h.events.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  assert.equal(game.getRoomRequestCount(), 0, 'nothing it asked will be answered');
  h.events.emit(EV.NET_STATUS, { status: 'open', attempt: 0, intentional: false });
  h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  h.events.emit(EV.UI_CANCEL_QUICK_PLAY, {});
  h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  const first = server.roomState(1, 'match');
  first.room.code = 'FIRST';
  const second = server.roomState(1, 'match');
  second.room.code = 'SECND';
  second.you = 4;
  link.push(first);
  link.push(second);
  h.frame(TICK_MS / 1000);
  assert.equal(game.getRoom()?.code, 'SECND', 'the cancelled one dropped, the second one joined');
});

test('CrazyGames: a roster drained before the filter came in (a returning launch room is joined at Home\'s first frame, 7.1) is filtered once it comes (the platform\'s settings are said as the chunk installs)', () => {
  const server = createMiniServer({ world, mapDef });
  server.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA });
  server.addPlayer(2, { name: 'DarnRook', team: TEAM.BRAVO });
  const link = createLink({ server, playerId: 1 });
  const h = createFakeCtx({ net: link.net });
  const listeners = new Set();
  // Before the chunk: the adapter's own pass-through, as portal.js has it.
  const portal = { name: 'crazygames', filterText: (text) => text, chatEnabled: () => false, onSettingsChange: (fn) => (listeners.add(fn), () => listeners.delete(fn)) };
  h.ctx.portal = portal;
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  link.push(server.roomState(1, 'lobby'));
  h.frame(TICK_MS / 1000);
  assert.equal(game.getPlayerName(2), 'DarnRook', 'drained before the filter was in');
  portal.filterText = (text) => String(text).replace(/darn/gi, '****');
  for (const fn of [...listeners]) fn({ chat: true, muteAudio: false });
  assert.equal(game.getPlayerName(2), '****Rook', 'filtered as the chunk comes in');
  game.dispose();
  assert.equal(listeners.size, 0, 'unsubscribed with the game');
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

test('idle warning: the server idleWarning becomes IDLE_WARNING {ms} for the match this client is in; ms 0 lifts it', () => {
  const c = connectClient({ createGame, world, mapDef });
  const got = [];
  c.h.events.on(EV.IDLE_WARNING, (p) => got.push(p.ms));
  c.link.push({ t: S2C.IDLE_WARNING, ms: 15000 });
  c.frame();
  c.link.push({ t: S2C.IDLE_WARNING, ms: 0 });
  c.frame();
  // Anything but a positive number lifts it: a warning never counts down from garbage.
  for (const ms of [-5, 'soon', null]) c.link.push({ t: S2C.IDLE_WARNING, ms });
  c.frame();
  assert.deepEqual(got, [15000, 0, 0, 0, 0]);
  // Outside a match (in a lobby): nothing to warn about.
  const s = lobby();
  const none = [];
  s.h.events.on(EV.IDLE_WARNING, (p) => none.push(p.ms));
  s.link.push({ t: S2C.IDLE_WARNING, ms: 15000 });
  s.frame();
  assert.deepEqual(none, []);
});

test('leave: state is cleared first, then MATCH_CLOSED (if a match was active), then ROOM_LEFT', () => {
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

  // A lost connection mid-match (Tier 2.6): the seat is held for a rejoin — nothing leaves,
  // room and match survive the drop, and the reconnect asks to rebind the same seat.
  c = connectClient({ createGame, world, mapDef });
  const lost = [];
  c.h.events.on(EV.MATCH_CLOSED, () => lost.push('closed'));
  c.h.events.on(EV.ROOM_LEFT, (p) => lost.push(p.reason));
  const code = c.game.getRoom().code;
  c.h.events.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  assert.deepEqual(lost, [], 'no leave while the seat is held');
  assert.ok(c.game.getRoom() && c.game.getMatch(), 'room and match survive the drop');
  c.h.events.emit(EV.NET_STATUS, { status: 'open' });
  assert.equal(c.link.sent.at(-1).t, C2S.JOIN_ROOM, 'the reconnect asks to rebind');
  assert.equal(c.link.sent.at(-1).code, code, 'to the same room');
  // An intentional close still leaves at once.
  c.h.events.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: true });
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

test('rejoin refused (the room is gone, 7.2): the hold ends, the stale room and match go, the refusal is said', () => {
  const c = connectClient({ createGame, world, mapDef });
  const seen = [];
  c.h.events.on(EV.MATCH_CLOSED, () => seen.push('closed'));
  c.h.events.on(EV.ROOM_LEFT, (p) => seen.push(p.reason));
  c.h.events.emit(EV.NET_STATUS, { status: 'closed', attempt: 0, intentional: false });
  c.h.events.emit(EV.NET_STATUS, { status: 'open' });
  assert.equal(c.link.sent.at(-1).t, C2S.JOIN_ROOM, 'the reconnect asked to rebind');
  // The server has no such room any more (0 rooms: a restart): the refusal answers the rebind.
  c.link.push({ t: S2C.ERROR, code: 'ROOM_NOT_FOUND', message: 'No room with that code.' });
  c.frame();
  assert.deepEqual(seen, ['disconnected'], 'the lost-connection leave: no MATCH_CLOSED over the overlay');
  assert.deepEqual([c.game.getRoom(), c.game.getMatch()], [null, null], 'no stale room or match is kept');
  assert.equal(c.h.last(EV.NET_ERROR).code, 'ROOM_NOT_FOUND');
});

test('a SAVE_DOWN notice is no room answer: it never consumes the answer to a cancelled Quick Play (LOW-3)', () => {
  // The store-outage notice (ERR.SAVE_DOWN) is unsolicited: while a cancelled Quick Play is still
  // unanswered it must not count as that request's answer, or the roomState behind it — the answer
  // that should be dropped unseen — joins instead. A real refusal code (NOT_ALLOWED) still answers.
  for (const [code, joined] of [[ERR.SAVE_DOWN, false], [ERR.NOT_ALLOWED, true]]) {
    const s = lobby();
    s.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Tester', mode: 'tdm' });
    s.h.events.emit(EV.UI_CANCEL_QUICK_PLAY, {});
    s.link.push({ t: S2C.ERROR, code, message: 'notice' });
    s.link.push(s.server.roomState(1, 'lobby'));
    s.frame();
    assert.deepEqual(s.h.last(EV.NET_ERROR), { code, message: 'notice' }, `${code}: the error still toasts`);
    assert.equal(s.h.count(EV.ROOM_JOINED), joined ? 1 : 0, `${code}: ${joined ? 'a refusal answers the request, so its roomState joins' : 'the notice answers nothing, so the cancelled answer drops unseen'}`);
    assert.equal(s.game.getRoom() !== null, joined, `${code}: room kept iff the answer was consumed`);
  }
});

/** The room as the server sends it, with `onSummary` set for the ids in `away`. */
function roomWith(c, phase, away) {
  const state = c.server.roomState(1, phase);
  state.room.players = state.room.players.map((p) => ({ ...p, onSummary: away.includes(p.id) }));
  return state;
}

test('the summary stays: a room in its lobby or playing on without the local player never closes it; only the answer to their own BACK TO ROOM does', () => {
  const c = connectClient({ createGame, world, mapDef });
  const result = { matchId: 1, mode: 'tdm', mapId: 'testrange', reason: 'score', draw: false, winnerTeam: TEAM.ALPHA, winnerId: 0, teamScores: [50, 3], rows: [], mvpId: 1, durationMs: 1 };
  c.link.push({ t: S2C.MATCH_END, result });
  c.link.push(roomWith(c, 'lobby', [1, 2]));
  c.frame();
  assert.equal(c.h.getState(), 'postmatch');
  // A minute of a private room in its lobby, then playing a match without this player, then its lobby again.
  for (let i = 0; i < 60; i++) c.frame(1000);
  c.link.push(roomWith(c, 'match', [1]));
  c.frame();
  c.link.push(roomWith(c, 'lobby', [1, 2]));
  c.frame();
  assert.equal(c.h.getState(), 'postmatch', 'nothing moved the player off the summary');
  assert.equal(c.h.count(EV.MATCH_CLOSED), 0);
  assert.equal(c.game.getResult(), result);
  // Their own BACK TO ROOM: sent, and the summary closes on the answer.
  c.h.events.emit(EV.UI_BACK_TO_ROOM, {});
  assert.equal(c.link.sent.at(-1).t, C2S.BACK_TO_ROOM);
  c.link.push(roomWith(c, 'lobby', [2]));
  c.frame();
  assert.equal(c.h.count(EV.MATCH_CLOSED), 1);
  assert.equal(c.h.getState(), 'lobby');
  assert.equal(c.game.getMatch(), null);
  assert.equal(c.game.getResult(), null);
});

test('a public PLAY AGAIN that moves the player: the new room is a join, the summary stays until its matchStart, then loading', () => {
  const c = connectClient({ createGame, world, mapDef });
  const result = { matchId: 1, mode: 'tdm', mapId: 'testrange', reason: 'score', draw: false, winnerTeam: TEAM.ALPHA, winnerId: 0, teamScores: [50, 3], rows: [], mvpId: 1, durationMs: 1 };
  c.link.push({ t: S2C.MATCH_END, result });
  c.frame();
  assert.equal(c.h.getState(), 'postmatch');
  const joined = c.h.count(EV.ROOM_JOINED);
  const moved = roomWith(c, 'match', []);
  moved.room.code = 'NEWRM';
  moved.room.settings.isPublic = true;
  c.link.push(moved);
  c.frame();
  assert.equal(c.h.count(EV.ROOM_JOINED), joined + 1, 'another room: announced as a join');
  assert.equal(c.game.getRoom().code, 'NEWRM');
  assert.equal(c.h.getState(), 'postmatch', 'the summary stays until the match comes');
  assert.equal(c.h.count(EV.MATCH_CLOSED), 0);
  c.link.push(c.server.matchStart());
  c.frame();
  assert.equal(c.h.getState(), 'loading');
});

test('Quick Play: a room that is playing is never shown as a lobby; a cancelled Quick Play drops the room it lands in, unseen', () => {
  const s = lobby();
  s.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  s.link.push(s.server.roomState(1, 'match'));
  s.frame();
  assert.equal(s.h.getState(), 'menu', 'a room that plays: no lobby on the way');
  assert.ok(s.game.getRoom());
  s.link.push(s.server.matchStart());
  s.frame();
  assert.equal(s.h.getState(), 'loading');

  // Cancelled before the answer came: the room and its match are dropped when they arrive.
  const t = lobby();
  t.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  t.h.events.emit(EV.UI_CANCEL_QUICK_PLAY, {});
  assert.deepEqual(t.link.sent.map((m) => m.t), [C2S.QUICK_PLAY, C2S.LEAVE_ROOM]);
  t.link.push(t.server.roomState(1, 'match'));
  t.link.push(t.server.matchStart());
  t.frame();
  assert.equal(t.game.getRoom(), null, 'never joined');
  assert.equal(t.game.getMatch(), null);
  assert.equal(t.h.count(EV.ROOM_JOINED), 0);
  assert.equal(t.h.count(EV.MATCH_INCOMING), 0);
  assert.equal(t.h.getState(), 'menu');
  t.link.push(t.server.roomState(1, 'match'));
  t.frame();
  assert.equal(t.game.getRoom(), null, 'a broadcast from that room still in flight is not a join either');
  // The next PLAY is a fresh request: its room is joined, even the same room again (a new join has a new id there).
  t.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  const again = t.server.roomState(1, 'match');
  again.you = 4;
  t.link.push(again);
  t.frame();
  assert.ok(t.game.getRoom());

  // Cancelled after the room arrived: it is left (ROOM_LEFT left).
  const u = lobby();
  u.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  u.link.push(u.server.roomState(1, 'match'));
  u.frame();
  u.h.events.emit(EV.UI_CANCEL_QUICK_PLAY, {});
  assert.equal(u.link.sent.at(-1).t, C2S.LEAVE_ROOM);
  assert.equal(u.game.getRoom(), null);
  assert.equal(u.h.last(EV.ROOM_LEFT).reason, 'left');
  u.link.push(u.server.matchStart());
  u.frame();
  assert.equal(u.game.getMatch(), null, 'its matchStart, still in flight, is not this client\'s');
  assert.equal(u.h.getState(), 'menu');

  // A refusal ends a cancelled search: the next room is joined.
  const v = lobby();
  v.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  v.h.events.emit(EV.UI_CANCEL_QUICK_PLAY, {});
  v.link.push({ t: S2C.ERROR, code: 'SERVER_FULL', message: 'full' });
  v.frame();
  v.link.push(v.server.roomState(1, 'lobby'));
  v.frame();
  assert.ok(v.game.getRoom());
});



test('match flow: the result outcome is relative to the local player; a stopped match (the lobby, no result held) closes at once', () => {
  const stopped = connectClient({ createGame, world, mapDef });
  stopped.link.push(stopped.server.roomState(1, 'lobby'));
  stopped.frame();
  assert.equal(stopped.h.count(EV.MATCH_CLOSED), 1, 'no result: the match was stopped, straight to the lobby');
  assert.equal(stopped.h.getState(), 'lobby');

  const c = connectClient({ createGame, world, mapDef });
  const result = { matchId: 1, mode: 'tdm', mapId: 'testrange', reason: 'score', draw: false, winnerTeam: TEAM.BRAVO, winnerId: 0, teamScores: [3, 50], rows: [], mvpId: 2, durationMs: 1 };
  c.link.push({ t: S2C.MATCH_END, result });
  c.frame();
  assert.equal(c.h.last(EV.MATCH_END).outcome, 'defeat');
  assert.equal(c.h.count(EV.MATCH_RESULT), 1, 'the result is announced once');
  assert.equal(c.h.last(EV.MATCH_RESULT).outcome, 'defeat', 'and its outcome with it: the moment starts here');
  assert.equal(c.h.getState(), 'postmatch');
  assert.equal(c.game.getResult().winnerTeam, TEAM.BRAVO);
  assert.equal(c.game.getCameraMode(), 'cinematic', 'the end screen sits over the cinematic');
  const corrections = c.stats().corrections;
  c.run(30);
  assert.equal(c.stats().corrections, corrections, 'the post-match coast of the body is not a misprediction');
  c.link.push(roomWith(c, 'lobby', [1]));
  c.frame();
  assert.equal(c.h.getState(), 'postmatch', 'on the summary until BACK TO ROOM');
  c.link.push(roomWith(c, 'lobby', []));
  c.frame();
  assert.equal(c.h.count(EV.MATCH_CLOSED), 1);
  assert.equal(c.h.getState(), 'lobby');
  assert.notEqual(c.game.getRoom(), null);
  assert.equal(c.game.getMatch(), null);
  assert.equal(c.game.getResult(), null);
});

test('Graveyard exposes the latest server state to client systems and clears it on leave', () => {
  const s = lobby();
  assert.equal(s.game.getZombiesState(), null);
  assert.equal(s.game.getBombState(), null, 'no bomb objective before a match says there is one');
  s.link.push(s.server.roomState(1, 'match'));
  const start = s.server.matchStart();
  start.match.mode = 'zombies';
  s.link.push(start);
  s.frame();
  assert.equal(s.game.getMatch()?.mode, 'zombies');
  assert.equal(s.game.getBombState(), null, 'a Graveyard match has no Demolition site or bomb');
  const zombies = {
    waveInfo: { wave: 1, remaining: 8, bossHp: 0, bossMaxHp: 0 },
    survivors: [{ id: 1, scrap: 150 }],
    enemies: [], clouds: [], rockets: [], cues: [],
  };
  s.link.push({
    t: S2C.SNAPSHOT,
    snap: {
      seq: 1, tick: 1, time: s.link.now(), phase: PHASE.LIVE, timeLeft: 0,
      self: null, players: [], events: [], projectiles: [], smokes: [], teamScores: [0, 0],
      zombies,
    },
  });
  s.frame(1);
  assert.deepEqual(s.h.errors, []);
  assert.equal(s.game.getZombiesState(), zombies);
  s.h.events.emit(EV.UI_LEAVE_ROOM, {});
  assert.equal(s.game.getZombiesState(), null);
  s.game.dispose();
});

test('Demolition exposes its site even when the bomb is idle; Classic exposes no bomb state', () => {
  const s = lobby();
  s.link.push(s.server.roomState(1, 'match'));
  s.link.push(s.server.matchStart());
  s.frame();
  assert.equal(s.game.getBombState(), null);
  s.server.matchId++;
  const demo = s.server.matchStart();
  demo.match.mode = 'bomb';
  s.link.push(demo);
  s.frame();
  s.link.push({
    t: S2C.SNAPSHOT,
    snap: {
      seq: 1, tick: 1, time: s.link.now(), phase: PHASE.LIVE, timeLeft: 0,
      self: null, players: [], events: [], projectiles: [], smokes: [], teamScores: [0, 0],
      bomb: { state: 'idle' },
    },
  });
  s.frame(1);
  assert.equal(s.game.getBombState()?.state, 'idle');
  s.game.dispose();
});

test('loading is silent: state is applied, FLOW / SRV events wait, MATCH_INCOMING and NET events do not', () => {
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


test('Quick Play cancel is per request: a new request sent before the cancelled one is answered gets its own room; the cancelled one stays dropped', () => {
  for (const next of [EV.UI_CREATE_ROOM, EV.UI_QUICK_PLAY, EV.UI_JOIN_ROOM]) {
    const s = lobby();
    s.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
    s.h.events.emit(EV.UI_CANCEL_QUICK_PLAY, {});
    // Within the same round trip, the player asks again.
    s.h.events.emit(next, { name: 'Ghost', code: 'ABCDE', settings: {} });
    assert.deepEqual(s.link.sent.map((m) => m.t).slice(0, 2), [C2S.QUICK_PLAY, C2S.LEAVE_ROOM]);
    // The server answers in order: the cancelled Quick Play's room (and its match), then the new request's room.
    const cancelled = s.server.roomState(1, 'match');
    cancelled.room.code = 'OLDRM';
    s.link.push(cancelled);
    s.link.push(s.server.matchStart());
    const wanted = s.server.roomState(1, next === EV.UI_CREATE_ROOM ? 'lobby' : 'match');
    wanted.room.code = 'NEWRM';
    s.link.push(wanted);
    s.frame();
    assert.equal(s.game.getRoom()?.code, 'NEWRM', `${next}: the new request's room is adopted`);
    assert.equal(s.h.count(EV.ROOM_JOINED), 1, `${next}: the cancelled room was never joined`);
    assert.equal(s.h.count(EV.MATCH_INCOMING), 0, `${next}: the cancelled room's match was dropped`);
  }
  // A cancelled request refused by the server: the refusal answers it, the next room is adopted.
  const r = lobby();
  r.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  r.h.events.emit(EV.UI_CANCEL_QUICK_PLAY, {});
  r.h.events.emit(EV.UI_QUICK_PLAY, { name: 'Ghost' });
  r.link.push({ t: S2C.ERROR, code: 'RATE_LIMIT', message: 'slow down' });
  const room = r.server.roomState(1, 'match');
  room.room.code = 'NEWRM';
  r.link.push(room);
  r.frame();
  assert.equal(r.game.getRoom()?.code, 'NEWRM');
});

test('a downed body that stalls coasts in the harness exactly as the server\'s idle step does (6.3, 5.4 rule 2a)', () => {
  const srv = createMiniServer({ world, mapDef });
  srv.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA });
  const p = srv.players.get(1);
  srv.spawn(1);
  // Dropped to the knees mid-run (5.4 rule 2a), then the client stalls.
  p.state.downed = true;
  p.state.crouched = true;
  p.state.crouchT = 1;
  p.state.vx = 3.5;
  p.state.vz = 1.2;
  p.lastCmd.buttons = BUTTON.FORWARD | BUTTON.CROUCH;
  p.lastCmd.yaw = 0.7;
  p.lastCmd.pitch = -0.1;
  // The server's idle step, run directly on a copy of the same body: the last cmd, the kneel held.
  const idle = copyInputCmd(createInputCmd(), p.lastCmd);
  idle.buttons = BUTTON.CROUCH;
  const expected = clonePlayerState(p.state);
  const out = createSimOut();
  const coasted = 20;
  for (let i = 0; i < coasted; i++) {
    resetSimOut(out);
    stepMovement(expected, idle, world, DT, out);
    expected.spawnProt = Math.max(0, expected.spawnProt - DT);
  }
  // No cmds at all: the starve grace is waited out, then every tick is one idle step.
  for (let i = 0; i < coasted + CMD_STALL_GRACE_TICKS; i++) srv.step();
  assert.equal(srv.idleSteps, coasted, 'the stalled body was coasted');
  assert.equal(srv.idleCmd.buttons, BUTTON.CROUCH, 'the idle cmd holds the kneel');
  for (const f of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'pitch', 'crouchT', 'crouched', 'crouchDown', 'downed', 'onGround', 'stepDist', 'lean', 'stamina', 'spawnProt']) {
    assert.equal(p.state[f], expected[f], `${f}: the harness coast is the server's idle step`);
  }
  // A standing body's idle step carries no buttons at all.
  p.state.downed = false;
  srv.step();
  assert.equal(srv.idleCmd.buttons, 0, 'a standing body coasts with no buttons');
});

/** A deck `h` metres over the ground, its south edge (z = -3) five metres ahead of the alpha spawn. */
function ledge(h) {
  const b = new MapBuilder({ id: 'falltest', name: 'Fall Test' });
  b.bounds([-40, -0.5, -40], [40, 40, 40]);
  b.ground('concrete');
  b.box([-6, 0, -3], [6, h, 4], 'concrete');
  b.spawn('alpha', 0, h, 2);
  b.spawn('bravo', 0, h, 2);
  b.spawn('ffa', 0, h, 2);
  const map = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false });
  return { map, world: createWorld(map) };
}

test('a walked-off ledge takes the server\'s fall damage on the cmd path (matchPlayers fall -> applyDamage)', () => {
  const { map, world: w } = ledge(9);
  const srv = createMiniServer({ world: w, mapDef: map });
  srv.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA });
  const p = srv.players.get(1);
  srv.spawn(1);
  const cmd = createInputCmd();
  cmd.yaw = 0; // forward is -Z: off the deck's south edge
  let peak = p.state.y;
  let landY = -1;
  for (let i = 0; i < 240 && landY < 0; i++) {
    cmd.seq = p.state.lastSeq + 1;
    cmd.buttons = BUTTON.FORWARD | BUTTON.SPRINT;
    cmd.rt = srv.time;
    srv.runCmd(p, cmd);
    if (p.state.onGround && p.state.y < peak - 1) landY = p.state.y;
    else peak = Math.max(peak, p.state.y);
  }
  assert.ok(landY >= 0, 'the walk-off landed');
  assert.equal(srv.idleSteps, 0, 'the fall landed in a cmd step, not a coast');
  const dmg = Math.round(fallDamage(peak - landY));
  assert.ok(dmg > 0, `a ${peak - landY} m fall hurts (${dmg})`);
  assert.equal(p.state.health, HEALTH_MAX - dmg, 'the server fall() health, exactly');
  assert.equal(p.state.alive, true);
  const hit = srv.events.find((e) => e.type === 'hit');
  assert.deepEqual(
    [hit.victim, hit.attacker, hit.dmg, hit.zone, hit.fatal, hit.cause, hit.hp, hit.absorbed],
    [1, 0, dmg, ZONE.NONE, false, causeIndex('fall'), HEALTH_MAX - dmg, false],
    'the environmental hit: the world as attacker, the fall damage, no spawn protection',
  );
  assert.equal(srv.events.some((e) => e.type === 'kill'), false, 'a 9 m fall does not kill');
});

test('a coast that lands takes the server\'s fall damage in the idle step, fatally when the drop is lethal', () => {
  const { map, world: w } = ledge(16);
  const srv = createMiniServer({ world: w, mapDef: map });
  srv.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA });
  const p = srv.players.get(1);
  srv.spawn(1);
  // The client stalls one tick after its last cmd carried the body over the edge: the coast falls alone.
  p.state.onGround = false;
  p.state.z = -3.5;
  p.state.vy = 0;
  const idleBefore = srv.idleSteps;
  for (let i = 0; i < 300 && p.state.alive; i++) srv.step();
  assert.ok(srv.idleSteps - idleBefore > 0, 'the coast ran as idle steps');
  assert.equal(p.state.alive, false, 'a 16 m fall is lethal');
  const dmg = Math.round(fallDamage(16 - p.state.y));
  assert.equal(dmg, HEALTH_MAX, `the direct computation is lethal (${dmg})`);
  assert.equal(p.state.health, 0);
  const hit = srv.events.find((e) => e.type === 'hit');
  assert.deepEqual([hit.attacker, hit.dmg, hit.fatal, hit.cause, hit.hp], [0, dmg, true, causeIndex('fall'), 0], 'the fatal fall hit');
  const kill = srv.events.find((e) => e.type === 'kill');
  assert.deepEqual([kill.killer, kill.victim, kill.cause], [0, 1, causeIndex('fall')], 'the world\'s kill, no killer to credit');
  assert.equal(p.respawnAt, srv.time + RESPAWN_DELAY * 1000, 'the respawn clock');
  for (let i = 0; i < (RESPAWN_DELAY * 1000) / TICK_MS; i++) srv.step();
  assert.equal(p.state.alive, true, 'and the body comes back on the clock');
  assert.equal(p.state.health, HEALTH_MAX);
});

test('a puppet\'s cmd is built exactly as the server builds a bot\'s (matchPlayers.js stepBot)', async () => {
  const { Match } = await import('../server/match.js');
  const settings = { mapId: mapDef.id, mode: 'tdm', scoreLimit: 100000, timeLimit: 600, botCount: 1, botDifficulty: 'regular', public: false };
  let time = 1000;
  const match = new Match(null, { mapDef, settings, seed: 1, startTime: time, bots: null });
  const bot = match.addPlayer({ id: 1, name: 'Bot', team: TEAM.ALPHA, isBot: true, conn: null, loaded: true });
  let fields = { buttons: 0, yaw: 0, pitch: 0, slot: 0 };
  bot.brain = { think: () => fields, onEvent() {}, dispose() {} };
  match.step((time += TICK_MS)); // LOADING -> PREROUND: the bot gets its body
  assert.equal(bot.hasEntity, true);
  match.phase = PHASE.LIVE;
  match.phaseEndsAt = time + 600000;
  match.matchEndsAt = match.phaseEndsAt;
  // The harness on the same clock, so rt matches too.
  const srv = createMiniServer({ world, mapDef, startTime: time });
  srv.addPlayer(2, { name: 'Puppet', team: TEAM.BRAVO });
  const puppet = srv.players.get(2);
  srv.spawn(2);
  puppet.script = (f) => Object.assign(f, fields);
  // Brain output the wire would tidy: yaw outside (-PI, PI], pitch past the limit, a slot no cmd may ask for.
  for (const c of [
    { buttons: 0, yaw: 0, pitch: 0, slot: 0 },
    { buttons: BUTTON.FIRE | BUTTON.ADS, yaw: 3.5, pitch: 2, slot: 1 },
    { buttons: BUTTON.FORWARD, yaw: -7.1, pitch: -2, slot: 2 },
    { buttons: BUTTON.BACKWARD, yaw: 1.23456789, pitch: -0.123456789, slot: 7 },
    { buttons: 0, yaw: NaN, pitch: Infinity, slot: undefined },
  ]) {
    fields = c;
    bot.state.lastSeq = 0;
    puppet.state.lastSeq = 0;
    match.step((time += TICK_MS));
    srv.step();
    assert.deepEqual({ ...puppet.lastCmd }, { ...bot.lastCmd }, JSON.stringify(c));
  }
});
