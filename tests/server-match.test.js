// An in-process room and match driven with synthetic time: two scripted
// players, no sockets. Covers the lobby -> pre-round -> live -> post -> lobby
// flow, snapshots, acks, the event stream and the match clock.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/roomManager.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { encode, decode, C2S, S2C } from '../shared/protocol.js';
import { TICK_MS, PHASE, SNAPSHOT_EVERY, ZONE, BUTTON, RESPAWN_DELAY, PREROUND_MS, TEAM, RAY } from '../shared/constants.js';
import { simStatus } from '../shared/simStatus.js';
import { chestHeight, eyeHeight } from '../shared/pose.js';
import { yawFromDir, pitchFromDir, roundTo } from '../shared/math.js';

before(async () => {
  await initMaps({ build: true });
});

/** A Connection stand-in with the same public surface the rooms use. */
function fakeConn() {
  const conn = {
    id: 0, name: '', roomCode: null, playerId: 0, rtt: 12, frames: [], errors: [], cursor: 0,
    send(str) {
      conn.frames.push(str);
    },
    sendMsg(type, fields) {
      conn.frames.push(encode(type, fields));
    },
    error(code, message) {
      conn.errors.push({ code, message });
    },
    close() {},
    /** Decoded messages received since the last call. */
    take() {
      const out = conn.frames.slice(conn.cursor).map((f) => decode(f));
      conn.cursor = conn.frames.length;
      return out;
    },
  };
  return conn;
}

/**
 * Two humans in one TDM room on the test range, match started and loaded. `opts.botCount`
 * puts still bots in the room: a kill that wipes a side ends the round (6.8), and the break
 * that follows brings everybody back, so a scenario that means to go on needs a second body.
 */
function setup(opts = {}) {
  const clock = { t: 5000 };
  const manager = new RoomManager({ now: () => clock.t, bots: null });
  const a = fakeConn();
  const b = fakeConn();
  manager.handle(a, { t: C2S.CREATE_ROOM, name: 'Alpha One', settings: { mapId: 'testrange', botCount: opts.botCount || 0, mode: 'tdm' } });
  const room = manager.get(a.roomCode);
  assert.ok(room, 'the room exists');
  manager.handle(b, { t: C2S.JOIN_ROOM, code: room.code, name: 'Bravo One' });
  assert.deepEqual([a.errors, b.errors], [[], []]);
  const clients = [a, b].map((conn) => ({ conn, seq: 0, self: null, snapshots: 0, events: [], order: [], yaw: 0, pitch: 0, buttons: 0, time: 0, players: [], phase: -1, result: null }));

  function drain() {
    for (const c of clients) {
      for (const msg of c.conn.take()) {
        assert.ok(msg, 'every frame decodes');
        c.order.push(msg.t);
        if (msg.t === S2C.SNAPSHOT) {
          c.snapshots++;
          c.self = msg.snap.self || c.self;
          c.ack = msg.snap.ack;
          c.time = msg.snap.time;
          c.phase = msg.snap.phase;
          c.players = msg.snap.players;
          if (msg.snap.scores) c.scores = msg.snap.scores;
          for (const ev of msg.snap.events) c.events.push(ev);
        } else if (msg.t === S2C.MATCH_END) {
          c.result = msg.result;
        } else if (msg.t === S2C.ROOM_STATE) {
          c.room = msg.room;
        } else if (msg.t === S2C.MATCH_START) {
          c.match = msg.match;
        }
      }
    }
  }

  /** Advance simulated time; every client with an entity sends one cmd per tick. */
  function run(seconds) {
    const ticks = Math.round((seconds * 1000) / TICK_MS);
    for (let i = 0; i < ticks; i++) {
      clock.t += TICK_MS;
      for (const c of clients) {
        if (!c.self) continue;
        c.seq += 1;
        manager.handle(c.conn, { t: C2S.INPUT, cmds: [{ seq: c.seq, buttons: c.buttons, yaw: c.yaw, pitch: c.pitch, slot: 0, rt: Math.round(c.time) }] });
      }
      manager.pump(clock.t);
      drain();
    }
  }

  manager.handle(a, { t: C2S.START_MATCH });
  manager.handle(a, { t: C2S.LOADED });
  manager.handle(b, { t: C2S.LOADED });
  drain();
  return { manager, room, clock, clients, run, drain, match: room.match };
}

test('lobby state reaches both players and the host can start the match', () => {
  const { clients, room, match } = setup();
  const [a, b] = clients;
  assert.equal(a.room.players.length, 2);
  assert.equal(a.room.hostId, a.conn.playerId);
  assert.equal(a.room.phase, 'match');
  assert.deepEqual(a.room.players.map((p) => p.team).sort(), [TEAM.ALPHA, TEAM.BRAVO], 'the two humans are on opposite teams');
  assert.equal(a.match.mapId, 'testrange');
  assert.equal(a.match.mapHash, match.mapDef.hash);
  assert.equal(b.match.matchId, a.match.matchId);
  assert.equal(room.phase, 'match');
});

test('snapshots flow at 30 Hz with acks, the other player and the phase machine', () => {
  const { clients, run, match } = setup();
  const [a, b] = clients;
  run(1);
  assert.equal(match.phase, PHASE.PREROUND, 'everyone loaded: the pre-round starts at once');
  assert.ok(a.self && b.self, 'both have an entity');
  assert.equal(a.self.id, a.conn.playerId);
  assert.ok(a.self.alive);
  assert.ok(Math.abs(a.snapshots - 60 / SNAPSHOT_EVERY) <= 2, `about 30 snapshots in a second, got ${a.snapshots}`);
  assert.equal(a.players.length, 1);
  assert.equal(a.players[0].id, b.conn.playerId);
  assert.ok(a.events.filter((e) => e.type === 'spawn').length >= 2, 'both spawns were announced');
  // One cmd per tick is simulated one-to-one: the ack trails by at most the jitter buffer.
  assert.ok(a.seq - a.ack <= 3, `ack ${a.ack} follows seq ${a.seq}`);

  // Buttons are ignored before the round is live.
  const before = { x: a.self.x, z: a.self.z };
  a.buttons = BUTTON.FORWARD;
  run(1);
  assert.equal(match.phase, PHASE.PREROUND);
  assert.deepEqual({ x: a.self.x, z: a.self.z }, before, 'no movement during the pre-round');

  run(PREROUND_MS / 1000);
  assert.equal(match.phase, PHASE.LIVE);
  assert.equal(a.phase, PHASE.LIVE);
  assert.ok(a.events.some((e) => e.type === 'announce'), 'MATCH_LIVE was announced');
  const moved = Math.hypot(a.self.x - before.x, a.self.z - before.z);
  assert.ok(moved > 1, `the player walks once live (moved ${moved.toFixed(2)} m)`);
  assert.ok(a.seq - a.ack <= 3, 'acks keep up while moving');
});

test('a kill reaches every client as hit + kill, scores update and the victim respawns', () => {
  // A still bot sits on BRAVO: the kill must not wipe the side, or the round would end and the
  // break would bring the victim back before its own respawn (6.8).
  const { clients, run, match } = setup({ botCount: 1 });
  const [a, b] = clients;
  run(PREROUND_MS / 1000 + 2.5);
  assert.equal(match.phase, PHASE.LIVE);
  const killer = match.players.get(a.conn.playerId);
  const victim = match.players.get(b.conn.playerId);
  assert.equal(victim.state.spawnProt, 0, 'spawn protection has run out');
  a.events.length = 0;
  b.events.length = 0;
  const v = victim.state;
  applyDamage(match, victim, killer.id, 250, 'kr7', ZONE.HEAD, v.x, v.y + 1.6, v.z, killer.state.x, killer.state.y + 1.6, killer.state.z);
  run(0.1);
  for (const c of [a, b]) {
    const types = c.events.map((e) => e.type);
    assert.ok(types.indexOf('hit') >= 0 && types.indexOf('kill') > types.indexOf('hit'), `hit then kill, got ${types.join(',')}`);
    const kill = c.events.find((e) => e.type === 'kill');
    assert.equal(kill.killer, killer.id);
    assert.equal(kill.victim, victim.id);
    assert.equal(kill.headshot, true);
    assert.equal(kill.score, 125);
  }
  assert.equal(b.self.alive, false, 'the victim sees itself dead');
  assert.equal(killer.score.kills, 1);
  assert.equal(victim.score.deaths, 1);
  assert.equal(killer.roundScore, 0, 'Classic has no rounds: a kill is the score of a side, not of a round (6.8)');
  assert.deepEqual(match.teamScores, killer.state.team === 1 ? [1, 0] : [0, 1], 'the side\'s kills are the score the side holds');
  assert.ok(a.scores && a.scores.some((r) => r.id === killer.id && r.kills === 1 && r.score === 125), 'the scoreboard row reached the client');
  b.events.length = 0;
  run(RESPAWN_DELAY + 0.3);
  assert.ok(b.events.some((e) => e.type === 'spawn' && e.id === victim.id), 'the victim respawned');
  assert.equal(b.self.alive, true);
  assert.equal(b.self.health, 100);
});

test('a scripted player shoots the other one dead through the real sim', { skip: simStatus().all ? false : `shared/sim placeholders: ${simStatus().placeholders.join(', ')}` }, () => {
  const { clients, run, match } = setup();
  const [a, b] = clients;
  run(PREROUND_MS / 1000 + 2.5);
  const shooter = match.players.get(a.conn.playerId).state;
  const target = match.players.get(b.conn.playerId).state;
  // Stand the target a few metres from the shooter on open ground with a clear line.
  let placed = false;
  for (const sp of match.mapDef.spawns.ffa) {
    for (const [dx, dz] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
      const x = sp.x + dx;
      const z = sp.z + dz;
      const free = !match.world.overlapBox(x - 0.4, sp.y + 0.05, z - 0.4, x + 0.4, sp.y + 1.8, z + 0.4, RAY.PLAYER);
      if (placed || !free || !match.world.lineOfSight(sp.x, sp.y + 1.5, sp.z, x, sp.y + 1.2, z)) continue;
      Object.assign(shooter, { x: sp.x, y: sp.y, z: sp.z, vx: 0, vy: 0, vz: 0 });
      Object.assign(target, { x, y: sp.y, z, vx: 0, vy: 0, vz: 0 });
      placed = true;
    }
  }
  assert.ok(placed, 'found an open spot on the test range');
  const ex = target.x - shooter.x;
  const ey = target.y + chestHeight(0) - (shooter.y + eyeHeight(0));
  const ez = target.z - shooter.z;
  a.yaw = roundTo(yawFromDir(ex, ez), 5);
  a.pitch = roundTo(pitchFromDir(ex, ey, ez), 5);
  a.buttons = BUTTON.FIRE;
  a.events.length = 0;
  b.events.length = 0;
  run(0.7);
  // The first burst drops the target (revive): re-aim at the prone chest to finish it.
  if (target.downed) {
    const ey2 = target.y + 0.3 - (shooter.y + eyeHeight(0));
    a.pitch = roundTo(pitchFromDir(ex, ey2, ez), 5);
  }
  a.events.length = 0;
  b.events.length = 0;
  run(1.3);
  const types = b.events.map((e) => e.type);
  assert.ok(types.includes('fire'), 'the other client saw the shots');
  assert.ok(types.includes('hit'), 'the shots hit');
  const kill = b.events.find((e) => e.type === 'kill');
  assert.ok(kill, `a kill happened (events: ${[...new Set(types)].join(',')})`);
  assert.equal(kill.killer, a.conn.playerId);
  assert.equal(kill.victim, b.conn.playerId);
  assert.ok(types.indexOf('fire') < types.indexOf('hit'), 'fire is emitted before hit');
});

test('the match ends on the time limit: last snapshot, then matchEnd, then the (private) room is in its lobby at once', () => {
  const { clients, run, match, room } = setup();
  const [a] = clients;
  run(PREROUND_MS / 1000 + 0.5);
  assert.equal(match.phase, PHASE.LIVE);
  // Shorten the match's own clock instead of simulating five minutes (6.8): the phase's
  // clock is the round's, and a round that ends is not the match.
  match.matchEndsAt = match.time + 500;
  a.order.length = 0;
  run(1);
  assert.equal(match.phase, PHASE.POST);
  assert.ok(a.result, 'matchEnd arrived');
  assert.equal(a.result.reason, 'time');
  assert.equal(a.result.draw, true, 'nobody scored');
  assert.equal(a.result.rows.length, 2);
  const end = a.order.indexOf(S2C.MATCH_END);
  assert.equal(a.order[end - 1], S2C.SNAPSHOT, 'the forced snapshot precedes matchEnd');
  assert.equal(a.phase, PHASE.POST);
  assert.equal(room.phase, 'lobby');
  assert.equal(room.match, null);
  assert.equal(a.room.phase, 'lobby', 'the lobby state was broadcast');
  assert.ok(a.order.indexOf(S2C.ROOM_STATE, end) > end, 'after matchEnd');
});

test('a stalled server skips time, never ticks: the match clock stays within one tick', () => {
  const { clock, manager, match, run } = setup();
  run(0.5);
  const ticksBefore = match.tick;
  clock.t += 500;
  manager.pump(clock.t);
  assert.ok(clock.t - match.time >= 0 && clock.t - match.time < TICK_MS, `match time ${match.time} follows the clock ${clock.t}`);
  assert.ok(match.tick - ticksBefore <= 6, 'the backlog was dropped, not replayed');
});

test('a sequence gap is refused and never re-based; resending the missing seq recovers', () => {
  const { clients, run, manager, match } = setup();
  const [a] = clients;
  run(0.5);
  const p = match.players.get(a.conn.playerId);
  const cmd = (seq) => ({ seq, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 });
  const base = a.seq;
  const gap = base + 5;
  assert.equal(manager.handle(a.conn, { t: C2S.INPUT, cmds: [cmd(gap)] }), false, 'a gap counts as a violation');
  assert.equal(p.cmdQueue.lastQueuedSeq, base, 'a gap never re-bases the queue (security S3: no sequence shopping for spread seeds)');
  assert.equal(manager.handle(a.conn, { t: C2S.INPUT, cmds: [cmd(gap)] }), false, 'a later seq is still a gap until the missing one is resent');
  assert.equal(manager.handle(a.conn, { t: C2S.INPUT, cmds: [cmd(base + 1)] }), true, 'resending the missing seq is accepted again');
  run(0.5);
  assert.ok(a.seq - a.ack <= 3, 'the client recovers once the missing seqs flow again');
});

test('leaving promotes a new host and the last human leaving destroys the room', () => {
  const { clients, manager, room, drain } = setup();
  const [a, b] = clients;
  manager.handle(a.conn, { t: C2S.LEAVE_ROOM });
  drain();
  assert.equal(room.hostId, b.conn.playerId);
  assert.equal(b.room.players.length, 1);
  assert.equal(manager.size, 1);
  manager.leave(b.conn);
  assert.equal(manager.size, 0);
});
