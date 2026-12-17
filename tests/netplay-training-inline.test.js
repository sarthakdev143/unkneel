// Training in the page (CONTRACT 9.3 "Offline sessions", 7.1 UI_TRAINING / LEAVE TRAINING; training-inline):
// one game instance on an online page goes into Training and out of it again and again, against a mini
// server it stays connected to. The authority is made per session and dropped at its end; a start still
// on its way never lands; the server's frames meanwhile are not Training's; the network session
// (requests, the account) is left as it was.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx, createMiniServer, createLink } from '../client/src/game/dev/harness.js';
import { TRAINING_FAILED } from '../client/src/core/sessionKind.js';
import { EV } from '../shared/events.js';
import { C2S, S2C } from '../shared/protocol.js';
import { TEAM, TICK_MS, BUTTON, ERR, RAY } from '../shared/constants.js';
import { yawFromDir, pitchFromDir } from '../shared/math.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

/** An online page on Home: the real game module, connected to a mini server through a link. */
function onlinePage(gameOpts) {
  const server = createMiniServer({ world, mapDef });
  server.addPlayer(1, { human: true, name: 'Tester', team: TEAM.ALPHA });
  server.addPlayer(2, { team: TEAM.BRAVO, name: 'Rook' });
  const link = createLink({ server, playerId: 1 });
  let polled = 0;
  const poll = link.net.poll;
  link.net.poll = () => {
    const m = poll();
    if (m) polled++;
    return m;
  };
  const h = createFakeCtx({ net: link.net, state: 'menu' });
  const game = createGame(gameOpts);
  h.ctx.game = game;
  game.init(h.ctx);
  let now = link.now();
  const frame = (ms = TICK_MS) => {
    now += ms;
    link.advanceTo(now);
    return h.frame(ms / 1000);
  };
  const run = (n, buttons = 0) => {
    for (let i = 0; i < n; i++) {
      h.input.buttons = buttons;
      frame();
    }
  };
  /** What the app does on Home's TRAINING (7.1): the session offline with TRAINING's options, then the game's start. */
  const openTraining = () => {
    h.ctx.session.begin({ training: true });
    game.startOffline();
  };
  /** What the app does on LEAVE TRAINING: the session online first, then the game's stop. */
  const leaveTraining = () => {
    h.ctx.session.end();
    game.stopOffline();
  };
  /** Until the fabricated match is incoming (the chunk, loadMap, the knife targets' chunk). */
  const untilLoading = async () => {
    for (let i = 0; i < 40 && h.getState() !== 'loading'; i++) {
      await tick();
      frame();
    }
    assert.equal(h.getState(), 'loading', 'Training\'s match is incoming');
  };
  const sent = (t) => link.sent.filter((m) => m.t === t).length;
  return { server, link, h, game, frame, run, openTraining, leaveTraining, untilLoading, sent, polled: () => polled };
}

test('Training in the page: start, stop, start again; each session its own authority, nothing of it left behind', async () => {
  const p = onlinePage();
  const { h, game } = p;
  p.openTraining();
  await p.untilLoading();
  const first = game.getMatch();
  assert.equal(game.getRoom().code, 'LOCAL');
  assert.ok(first.matchId < 0, `an offline matchId is never a server's (${first.matchId})`);
  h.finishLoading(world, mapDef);
  p.run(3);
  assert.equal(h.getState(), 'live');
  assert.equal(game.getRemotePlayers().length, 9, 'five range targets and four knife targets');
  assert.ok(game.getRemotePlayers().every((d) => d.enemy), 'every target hostile');
  // Hurt a target in this session: the next session's start afresh.
  game.getRemotePlayers()[0].health = 12;
  const marks = h.log.length;
  p.leaveTraining();
  assert.equal(h.getState(), 'menu');
  const said = h.log.slice(marks).map((e) => e.name);
  assert.deepEqual(said.filter((n) => [EV.MATCH_CLOSED, EV.ROOM_LEFT].includes(n)), [EV.MATCH_CLOSED, EV.ROOM_LEFT]);
  assert.deepEqual(h.last(EV.ROOM_LEFT), { reason: 'left' });
  assert.equal(game.getRoom(), null);
  assert.equal(game.getMatch(), null);
  p.run(2);
  assert.deepEqual(game.getRemotePlayers(), [], 'no target is drawn on Home');
  assert.equal(game.getLocalView().active, false);
  assert.equal(p.sent(C2S.LEAVE_ROOM), 0, 'no leaveRoom for Training\'s room: the server never had it');
  assert.equal(p.sent(C2S.INPUT), 0, 'Training sent no input');
  // Again.
  p.openTraining();
  await p.untilLoading();
  const second = game.getMatch();
  assert.notEqual(second.matchId, first.matchId, 'a new matchId each session: a load the leave superseded stays stale');
  h.finishLoading(world, mapDef);
  p.run(3);
  assert.equal(h.getState(), 'live');
  const targets = game.getRemotePlayers();
  assert.equal(targets.length, 9);
  assert.ok(targets.every((d) => d.alive && d.health === 100), 'a new authority: every target whole');
  assert.ok(game.getScores().every((r) => r.kills === 0 && r.deaths === 0));
  assert.equal(game.getLocalView().active, true, 'spawned');
  p.leaveTraining();
  assert.equal(h.errors.length, 0, h.errors.map((e) => e.err?.stack || e.err).join('\n'));
});

test('Training left mid-load: before its chunk lands nothing is fabricated; during the loading screen it closes; the next start is whole', async () => {
  const p = onlinePage();
  const { h, game } = p;
  // Pressed and left at once (the chunk, loadMap and the knife targets' chunk still on their way).
  p.openTraining();
  p.leaveTraining();
  for (let i = 0; i < 20; i++) {
    await tick();
    p.frame();
  }
  assert.equal(h.count(EV.ROOM_JOINED), 0, 'a start still on its way never fabricates its room');
  assert.equal(h.count(EV.MATCH_INCOMING), 0);
  assert.equal(game.getRoom(), null);
  assert.equal(h.getState(), 'menu');
  // Left from the loading screen (the world still building).
  p.openTraining();
  await p.untilLoading();
  p.leaveTraining();
  assert.equal(h.getState(), 'menu');
  assert.equal(game.getRoom(), null);
  assert.equal(h.count(EV.MATCH_CLOSED), 1);
  // A press while one is opening starts one session, not two.
  p.openTraining();
  game.startOffline();
  await p.untilLoading();
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(h.count(EV.MATCH_INCOMING), 2, 'one match per start');
  h.finishLoading(world, mapDef);
  p.run(3);
  assert.equal(h.getState(), 'live');
  assert.equal(game.getRemotePlayers().length, 9);
  assert.equal(h.count(EV.LOCAL_SPAWNED), 1);
  // A start while one runs changes nothing (no second authority, no new match).
  const match = game.getMatch();
  game.startOffline();
  for (let i = 0; i < 10; i++) {
    await tick();
    p.frame();
  }
  assert.equal(game.getMatch(), match);
  assert.equal(h.count(EV.MATCH_INCOMING), 2);
  assert.equal(h.errors.length, 0);
});

test('Training left while its authority starts (its map and the knife targets chunk on their way): that authority never fabricates its room', async () => {
  let made = 0;
  let leave = null;
  const p = onlinePage({
    loadOffline: async () => {
      const mod = await import('../client/src/game/offline.js');
      return {
        createOfflineAuthority(g) {
          made++;
          // Left the moment this authority's start has begun (before its first await is over).
          queueMicrotask(() => leave());
          return mod.createOfflineAuthority(g);
        },
      };
    },
  });
  const { h, game } = p;
  leave = p.leaveTraining;
  p.openTraining();
  for (let i = 0; i < 20; i++) {
    await tick();
    p.frame();
  }
  assert.equal(made, 1, 'its authority was made and started');
  assert.equal(h.ctx.session.offline, false);
  assert.equal(h.count(EV.ROOM_JOINED), 0, 'a disposed authority fabricates nothing');
  assert.equal(h.count(EV.MATCH_INCOMING), 0);
  assert.equal(game.getRoom(), null);
  assert.equal(h.getState(), 'menu');
  assert.equal(h.errors.length, 0);
});


test('Training: a car on the range is shot until it goes up (this authority keeps its own hit points, 6.4b)', async () => {
  const p = onlinePage();
  const { h, game } = p;
  p.openTraining();
  await p.untilLoading();
  h.finishLoading(world, mapDef);
  p.run(3);
  const index = mapDef.props.findIndex((x) => x.type === 'cargo_truck');
  assert.ok(index >= 0, 'the range has a cargo truck');
  const prop = mapDef.props[index];
  const at = { x: prop.x, y: prop.y + 1.2, z: prop.z };
  const box = (x, y, z) => [x - 0.1, y - 0.1, z - 0.1, x + 0.1, y + 0.1, z + 0.1];
  assert.equal(world.overlapBox(...box(at.x, at.y, at.z), RAY.SHOT), true, 'the truck stops a bullet');
  // Turn towards it: the look deltas, a closed loop (the recoil kick moves the aim while firing).
  const look = (wantYaw, wantPitch) => {
    for (let i = 0; i < 40; i++) {
      const v = game.getLocalView();
      let dy = wantYaw - v.yaw;
      while (dy > Math.PI) dy -= 2 * Math.PI;
      while (dy < -Math.PI) dy += 2 * Math.PI;
      const dp = wantPitch - v.pitch;
      if (Math.abs(dy) < 0.004 && Math.abs(dp) < 0.004) return true;
      h.input.dx = -dy / 0.0022;
      h.input.dy = -dp / 0.0022;
      p.frame();
    }
    return false;
  };
  let boom = null;
  for (let i = 0; i < 400 && !boom; i++) {
    const v = game.getLocalView();
    look(yawFromDir(at.x - v.x, at.z - v.z), pitchFromDir(at.x - v.x, at.y - v.y, at.z - v.z));
    h.input.buttons = BUTTON.FIRE;
    p.frame();
    boom = h.log.find((e) => e.name === EV.EXPLOSION && e.payload && e.payload.kind === 'prop') || null;
  }
  h.input.buttons = 0;
  assert.ok(boom, 'the truck went up');
  assert.equal(world.overlapBox(...box(at.x, at.y, at.z), RAY.SHOT), false, 'and a bullet goes through the wreck');
  assert.equal(world.overlapBox(...box(at.x, at.y, at.z), RAY.PLAYER), true, 'but the wreck is still cover');
  assert.equal(h.errors.length, 0, 'no page error');
});
test('Training then PLAY: the online match is the server\'s again (LOADED sent, input sent, no targets, no local resolution)', async () => {
  const p = onlinePage();
  const { h, game, server, link } = p;
  p.openTraining();
  await p.untilLoading();
  h.finishLoading(world, mapDef);
  p.run(30, BUTTON.FIRE);
  assert.ok(h.count(EV.LOCAL_FIRE) > 0);
  p.leaveTraining();
  // The server's room and match, as a Quick Play's answer brings them.
  h.events.emit(EV.UI_QUICK_PLAY, { name: 'Tester' });
  assert.equal(p.sent(C2S.QUICK_PLAY), 1, 'the request goes out: the session is online again');
  link.push(server.roomState(1));
  link.push(server.matchStart());
  for (let i = 0; i < 20 && h.getState() !== 'loading'; i++) p.frame();
  assert.equal(h.getState(), 'loading');
  assert.equal(game.getRoom().code, 'TESTS');
  h.finishLoading(world, mapDef);
  p.frame();
  assert.equal(p.sent(C2S.LOADED), 1, 'loaded is sent: no authority to spawn the player locally');
  server.spawn(2);
  server.spawn(1);
  for (let i = 0; i < 200 && !game.getLocalView().active; i++) p.frame();
  assert.equal(game.getLocalView().active, true, 'spawned by the server');
  p.run(20);
  assert.ok(p.sent(C2S.INPUT) > 0, 'input goes to the server');
  assert.deepEqual(game.getRemotePlayers().map((v) => v.id), [2], 'only the server\'s players, no range target');
  assert.ok(!game.getRemotePlayers().some((v) => /Target|Knife/.test(v.name || '')));
  assert.equal(h.errors.length, 0);
});

test('Training while the server speaks: its room and match frames are not Training\'s; the account is still heard; the queue is drained', async () => {
  const p = onlinePage();
  const { h, game, server, link } = p;
  p.openTraining();
  await p.untilLoading();
  h.finishLoading(world, mapDef);
  p.run(3);
  const match = game.getMatch();
  const incoming = h.count(EV.MATCH_INCOMING);
  const joined = h.count(EV.ROOM_JOINED);
  // A room and its match arriving now (the answer of an invite, a stray broadcast), a snapshot, a kick.
  link.push(server.roomState(1));
  link.push(server.matchStart());
  link.push({ t: S2C.KICKED, reason: 'host' });
  link.push({ t: S2C.CHAT, from: 7, name: 'Rook', text: 'gg', team: false });
  link.push({ t: S2C.CHAT, from: 0, name: '', text: 'The server restarts in 5 minutes.', team: false });
  link.push({ t: S2C.PROFILE, profile: { id: 'g1', name: '', level: 3, xp: 10, stats: { matches: 4 } } });
  const polled = p.polled();
  p.run(5);
  assert.ok(p.polled() - polled >= 5, 'every frame is drained while in Training (nothing piles up)');
  assert.equal(game.getRoom().code, 'LOCAL', 'still Training\'s room');
  assert.equal(game.getMatch(), match, 'still Training\'s match');
  assert.equal(h.count(EV.MATCH_INCOMING), incoming);
  assert.equal(h.count(EV.ROOM_JOINED), joined);
  assert.equal(h.count(EV.ROOM_LEFT), 0, 'a kick for a server room never leaves Training');
  assert.deepEqual(h.log.filter((e) => e.name === EV.CHAT).map((e) => [e.payload.relation, e.payload.text]), [['system', 'The server restarts in 5 minutes.']], 'a system line is heard; a room\'s chat is not');
  assert.equal(h.getState(), 'live');
  assert.equal(game.getRemotePlayers().length, 9);
  assert.equal(h.count(EV.PROFILE), 1, 'the account is heard as ever');
  assert.equal(game.getProfile().level, 3);
  assert.equal(h.errors.length, 0);
});

test('Training and room requests: one unanswered is cancelled as Training starts; its answer in Training is counted; PLAY afterwards lands in its room', async () => {
  const p = onlinePage();
  const { h, game, server, link } = p;
  h.events.emit(EV.UI_QUICK_PLAY, { name: 'Tester' });
  assert.equal(p.sent(C2S.QUICK_PLAY), 1);
  p.openTraining();
  assert.equal(p.sent(C2S.LEAVE_ROOM), 1, 'the request still unanswered is cancelled (Home\'s CANCEL), before Training\'s room');
  await p.untilLoading();
  h.finishLoading(world, mapDef);
  p.run(2);
  // Its answer comes now: counted, its room ignored.
  link.push(server.roomState(1));
  p.run(2);
  assert.equal(h.count(EV.NET_ERROR), 0);
  p.run(3);
  assert.equal(game.getRoom().code, 'LOCAL');
  p.leaveTraining();
  h.events.emit(EV.UI_QUICK_PLAY, { name: 'Tester' });
  // The same room, joined anew: the server gives the player a new id there (8.6).
  link.push({ ...server.roomState(1), you: 3 });
  link.push(server.matchStart());
  for (let i = 0; i < 20 && h.getState() !== 'loading'; i++) p.frame();
  assert.equal(game.getRoom()?.code, 'TESTS', 'the new PLAY\'s room is joined, never taken for the cancelled one\'s');
  assert.equal(h.getState(), 'loading');
  assert.equal(h.errors.length, 0);
});

test('Training and a refused request: the refusal of one cancelled as Training began is counted and never said over the range; PLAY afterwards lands', async () => {
  const p = onlinePage();
  const { h, game, server, link } = p;
  h.events.emit(EV.UI_JOIN_ROOM, { name: 'Tester', code: 'ABCDE' });
  p.openTraining();
  await p.untilLoading();
  h.finishLoading(world, mapDef);
  p.run(2);
  link.push({ t: S2C.ERROR, code: ERR.ROOM_FULL, message: 'That room is full.' });
  p.run(3);
  assert.equal(h.count(EV.NET_ERROR), 0, 'no "room full" over the range for a join the player gave up');
  assert.equal(game.getRoom().code, 'LOCAL');
  p.leaveTraining();
  h.events.emit(EV.UI_QUICK_PLAY, { name: 'Tester' });
  link.push(server.roomState(1));
  link.push(server.matchStart());
  for (let i = 0; i < 20 && h.getState() !== 'loading'; i++) p.frame();
  assert.equal(game.getRoom()?.code, 'TESTS', 'the refusal was that request\'s answer: the new one lands');
  assert.equal(h.errors.length, 0);
});

test('Training through a socket reconnect: it plays on; the requests the socket took with it are forgotten; PLAY afterwards lands', async () => {
  const p = onlinePage();
  const { h, game, server, link } = p;
  h.events.emit(EV.UI_QUICK_PLAY, { name: 'Tester' });
  p.openTraining();
  await p.untilLoading();
  h.finishLoading(world, mapDef);
  p.run(2);
  h.events.emit(EV.NET_STATUS, { status: 'closed', attempt: 1, intentional: false });
  p.run(3);
  assert.equal(h.getState(), 'live', 'Training plays on');
  assert.equal(game.getRoom().code, 'LOCAL', 'a lost socket never leaves Training\'s room');
  assert.equal(h.count(EV.ROOM_LEFT), 0);
  h.events.emit(EV.NET_STATUS, { status: 'open', attempt: 0, intentional: false });
  p.run(3);
  assert.equal(game.getRemotePlayers().length, 9);
  p.leaveTraining();
  // The cancelled request went with the old socket: the next PLAY's answer is its own.
  h.events.emit(EV.UI_QUICK_PLAY, { name: 'Tester' });
  link.push(server.roomState(1));
  link.push(server.matchStart());
  for (let i = 0; i < 20 && h.getState() !== 'loading'; i++) p.frame();
  assert.equal(game.getRoom()?.code, 'TESTS');
  assert.equal(h.getState(), 'loading');
  assert.equal(h.errors.length, 0);
});

test('Training that cannot open (its chunk refused): the session ends again, a toast says so, and the next press tries afresh', async () => {
  let refuse = true;
  const p = onlinePage({ loadOffline: () => (refuse ? Promise.reject(new Error('chunk refused')) : import('../client/src/game/offline.js')) });
  const { h, game } = p;
  p.openTraining();
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(h.ctx.session.offline, false, 'back online (the app\'s LEAVE path: UI_LEAVE_ROOM)');
  assert.ok(h.log.some((e) => e.name === EV.TOAST && e.payload.text === TRAINING_FAILED), 'said once, plainly (Home\'s own words for it)');
  assert.equal(h.getState(), 'menu');
  assert.equal(game.getRoom(), null);
  refuse = false;
  p.openTraining();
  await p.untilLoading();
  assert.equal(game.getRoom().code, 'LOCAL', 'a refused chunk is asked for again on the next press');
  assert.equal(h.errors.filter((e) => e.source === 'game.offline').length, 1, 'the refusal reported once');
});

test('Offline start without knife targets: their chunk is never fetched, and a refused knife chunk does not stop the match', async () => {
  let refused = 0;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith('knifeLab.js')) {
        refused++;
        throw new Error('knifeLab refused');
      }
      return next(specifier, context);
    },
  });
  try {
    const p = onlinePage();
    const { h, game } = p;
    h.ctx.session.begin({ map: 'testrange', dummies: 5, moving: true, hostile: true, knife: false });
    game.startOffline();
    await p.untilLoading();
    h.finishLoading(world, mapDef);
    p.run(3);
    assert.equal(h.getState(), 'live');
    assert.equal(game.getRoom().code, 'LOCAL');
    assert.equal(game.getRemotePlayers().length, 5, 'the five range targets, no knife targets');
    assert.equal(refused, 0, 'the knife chunk was not fetched at all');
    assert.equal(h.log.filter((e) => e.name === EV.TOAST && e.payload.text === TRAINING_FAILED).length, 0);
    assert.equal(h.errors.length, 0, h.errors.map((e) => e.err?.stack || e.err).join('\n'));
    game.stopOffline();
  } finally {
    hooks.deregister();
  }
});

test('Offline start with knife targets: their chunk is fetched once and the knife targets stand', async () => {
  let fetches = 0;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith('knifeLab.js')) fetches++;
      return next(specifier, context);
    },
  });
  try {
    const p = onlinePage();
    const { h, game } = p;
    p.openTraining();
    await p.untilLoading();
    h.finishLoading(world, mapDef);
    p.run(3);
    assert.equal(game.getRoom().code, 'LOCAL');
    assert.equal(game.getRemotePlayers().length, 9, 'five range targets and four knife targets');
    assert.equal(fetches, 1, 'the knife chunk is fetched once for the match');
    assert.equal(h.errors.length, 0, h.errors.map((e) => e.err?.stack || e.err).join('\n'));
    game.stopOffline();
  } finally {
    hooks.deregister();
  }
});
