// Snapshot building (CONTRACT 4.5): every recipient gets one binary frame, a delta against the
// newest frame it acknowledged, and what it rebuilds must be exactly the full frame of protocol 16
// (the oracle below, built from the match as it is at the moment of sending): self exact, others
// quantised, events exactly once with their age, scores when they change. Loss, reordering, late
// and stale acks may only cost bytes.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { sendSnapshots } from '../server/snapshot.js';
import { applyDamage, spawnProjectile } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import * as bots from '../server/bots/index.js';
import {
  decode, decodeSnapshot, createSnapshotReader, packPlayerState, packPublicFromState, packProjectile, packSmoke, packScoreRow, packEvent, packBombInfo,
  HOT, S2C, C2S, SNAPSHOT_HISTORY,
} from '../shared/protocol.js';
import { bombInfo } from '../server/bomb.js';
import { playerFlags, playerStatesEqual } from '../shared/playerState.js';
import { PHASE, PFLAG, ZONE, BUTTON, PREROUND_MS, SPAWN_PROTECTION, SNAPSHOT_EVERY, TICK_MS, FIRING_FLAG_MS } from '../shared/constants.js';
import { EQUIPMENT, WEAPON_IDS } from '../shared/weapons.js';
import { mulberry32 } from '../shared/math.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/**
 * What a protocol 16 client decoded for `recipient` from the match as it is right now: the full JSON
 * frame, through JSON, through decodeSnapshot. Scores travel when this snapshot refreshed them.
 */
function expectedSnap(match, recipient) {
  const time = match.time;
  const players = [];
  for (const p of match.order) {
    if (p.hasEntity && p !== recipient) players.push(packPublicFromState(p.state, playerFlags(p.state, time < p.firingUntil)));
  }
  const projectiles = match.projectiles.map((p) => packProjectile({ id: p.id, kind: p.kindIndex, x: p.x, y: p.y, z: p.z, owner: p.owner }));
  const fresh = match.lastScoresTick === match.tick && match.order.length > 0;
  // The row's score is the mode's own score (6.8): the rounds won in the modes played in rounds.
  const scoreOf = match.mode.scoreOf;
  const rev = [];
  if (recipient.state.team) {
    for (const p of match.order) {
      if (p.hasEntity && p.state.alive && p.state.downed && p.state.team === recipient.state.team) {
        rev.push(p.id, p.downBy || 0, Math.round(p.bleedAt || 0), p.reviveBy || 0, Math.floor(p.reviveMs || 0), p.reviveBlocked ? 1 : 0);
      }
    }
  }
  const control = match.mode.id === 'sitehold' ? (match.siteControl?.contested ? 3 : match.siteControl?.holder || 0) : null;
  const arr = [HOT.SNAPSHOT, match.tick, Math.round(time), recipient.hasEntity ? recipient.state.lastSeq : 0, match.phase,
    match.phaseEndsAt > 0 ? Math.max(0, Math.round(match.phaseEndsAt - time)) : 0, match.teamScores[0], match.teamScores[1], match.round,
    recipient.hasEntity ? packPlayerState(recipient.state) : 0, players, projectiles, match.smokes.map(packSmoke),
    match.events.map((ev) => packEvent(ev, match.tick)), fresh ? match.order.map((p) => packScoreRow(scoreOf ? { ...p.score, score: scoreOf(p) } : p.score)) : 0,
    bombInfo(match) ? packBombInfo(bombInfo(match)) : 0, rev.length ? rev : 0, control, null];
  return decodeSnapshot(JSON.parse(JSON.stringify(arr)));
}

/** Record the oracle of every snapshot frame sent to `conn`, by its frame number. */
function watch(match, recipient) {
  const conn = recipient.room.conn;
  const oracles = new Map();
  const send = conn.send;
  conn.send = (data) => {
    if (typeof data !== 'string') oracles.set(conn.snapSeq, expectedSnap(match, recipient));
    send.call(conn, data);
  };
  return oracles;
}

/** Every message of a conn from its first frame, through a reader of its own (deltas need the frames before them). */
function replay(conn) {
  const reader = createSnapshotReader();
  return conn.frames.map((f) => decode(f, reader));
}

const isSnapshotFrame = (f) => typeof f !== 'string' && f[0] === HOT.SNAPSHOT;
/** Frame number and baseline distance of a binary frame (its first two varints after the code). */
function frameHead(f) {
  let pos = 1;
  const uv = () => {
    let out = 0;
    let scale = 1;
    for (;;) {
      const b = f[pos++];
      out += (b & 0x7f) * scale;
      if (b < 0x80) return out;
      scale *= 128;
    }
  };
  const seq = uv();
  return { seq, back: uv() };
}

const idleCmd = (c) => ({ seq: ++c.seq, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 });

test('every recipient rebuilds exactly the protocol 16 frame, with and without scores, and gets a copy of its own', () => {
  const h = createHarness({ humans: 3 });
  const [a, b, c] = h.clients;
  h.run(LIVE_AFTER);
  const match = h.match;
  const late = h.join('Late One', { loaded: false }); // a recipient without a body
  // Make the frame as rich as it gets: a hit, a kill, a throw, a bounce-less grenade, a smoke cloud, a sweep.
  const pa = h.player(a);
  const pb = h.player(b);
  a.buttons = BUTTON.FIRE | BUTTON.FORWARD;
  h.run(0.2);
  spawnProjectile(match, pa, { kind: 'frag', ox: pa.state.x, oy: pa.state.y + 1.5, oz: pa.state.z, vx: 3.21, vy: 4.5, vz: -2.75, fuse: 2.2 });
  spawnProjectile(match, pb, { kind: 'smoke', ox: pb.state.x, oy: pb.state.y + 0.2, oz: pb.state.z, vx: 0, vy: 0, vz: 0, fuse: 0.001 });
  match.step(match.time + TICK_MS); // the smoke pops; odd / even tick does not matter here
  if (match.events.length === 0) match.step(match.time + TICK_MS);
  pb.state.spawnProt = 0;
  applyDamage(match, pb, pa.id, 34.4, 'kr7', ZONE.LIMB, pb.state.x + 0.123, pb.state.y + 0.777, pb.state.z, pa.state.x, pa.state.y + 1.62, pa.state.z);
  applyDamage(match, h.player(c), pa.id, 500, 'kr7', ZONE.HEAD, 1.005, 1.615, -2.335, pa.state.x, pa.state.y + 1.62, pa.state.z);
  assert.ok(match.events.length >= 4 && match.smokes.length === 1 && match.projectiles.length === 1);
  h.drain();

  for (const withScores of [true, false]) {
    match.scoresDirty = withScores;
    match.lastScoresTick = match.tick - 1; // refreshed just now: only a change sends them
    const recipients = [...match.players.values()].filter((p) => p.room.conn);
    const kept = match.events.slice();
    const expected = new Map();
    const sends = recipients.map((p) => p.room.conn.send);
    for (const p of recipients) {
      const conn = p.room.conn;
      const send = conn.send;
      conn.send = (data) => {
        expected.set(p.id, expectedSnap(match, p));
        send.call(conn, data);
      };
    }
    const before = recipients.map((p) => p.room.conn.frames.length);
    sendSnapshots(match);
    const sent = recipients.map((p, i) => {
      const conn = p.room.conn;
      conn.send = sends[i];
      assert.equal(conn.frames.length, before[i] + 1, 'one frame per human');
      return conn.frames.at(-1);
    });
    // Rebuilt only now, after every frame of this snapshot went out: none was written over by the next.
    h.drain();
    recipients.forEach((p, i) => {
      assert.ok(sent[i] instanceof Uint8Array && isSnapshotFrame(sent[i]), 'a binary frame');
      const msg = replay(p.room.conn).at(-1);
      assert.equal(msg.t, S2C.SNAPSHOT);
      assert.deepEqual(msg.snap, expected.get(p.id), `player ${p.id} (scores: ${withScores}) rebuilds the full frame`);
      assert.equal(msg.snap.scores !== null, withScores);
    });
    // Pooled slabs may share an ArrayBuffer; the bytes of two frames never overlap.
    for (let i = 0; i < sent.length; i++) {
      for (let j = i + 1; j < sent.length; j++) {
        const [x, y] = [sent[i], sent[j]];
        const apart = x.buffer !== y.buffer || x.byteOffset + x.byteLength <= y.byteOffset || y.byteOffset + y.byteLength <= x.byteOffset;
        assert.ok(apart, `the frames of players ${recipients[i].id} and ${recipients[j].id} share bytes`);
      }
    }
    assert.equal(match.events.length, 0, 'the event list is cleared once sent');
    for (const ev of kept) match.events.push(ev); // same content for the second pass
  }
  const frame = replay(late.conn).at(-1);
  assert.equal(frame.t, S2C.SNAPSHOT);
  assert.equal(frame.snap.self, null, 'a client that is still loading gets no self');
  assert.equal(frame.snap.ack, 0);
  assert.equal(frame.snap.players.length, 3, 'and everybody else as "others"');
  assert.ok(late.conn.frames.filter(isSnapshotFrame).every((f) => frameHead(f).back === 0), 'it acknowledges nothing (no input yet): full frames');
});

test('a whole bot match, tick by tick: each frame rebuilds the full frame of its tick, nearly all of them as deltas', () => {
  const h = createHarness({ humans: 2, bots, settings: { mapId: 'drydock', botCount: 6, mode: 'ffa' }, seed: 4242 });
  const [a, b] = h.clients;
  const oracles = [watch(h.match, h.player(a)), watch(h.match, h.player(b))];
  const rng = mulberry32(9);
  let lateJoiner = null;
  for (let t = 0; t < 60 * 40; t++) {
    // Two humans that run, turn, crouch and shoot; one more joins halfway and leaves again.
    for (const c of [a, b]) {
      if (t % 20 === 0) {
        c.buttons = (rng() < 0.7 ? BUTTON.FORWARD : 0) | (rng() < 0.4 ? BUTTON.FIRE : 0) | (rng() < 0.2 ? BUTTON.CROUCH : 0) | (rng() < 0.3 ? BUTTON.SPRINT : 0) | (rng() < 0.05 ? BUTTON.LETHAL : 0);
        c.yaw = (rng() - 0.5) * 6;
        c.pitch = Math.round((rng() - 0.5) * 50) / 100;
      }
    }
    if (t === 60 * 15) lateJoiner = h.join('Late One');
    if (t === 60 * 28) h.manager.leave(lateJoiner.conn);
    h.tick();
  }
  for (const [i, c] of [a, b].entries()) {
    const frames = c.conn.frames.filter(isSnapshotFrame);
    const msgs = replay(c.conn).filter((m) => m && m.t === S2C.SNAPSHOT);
    assert.equal(msgs.length, frames.length, 'every frame rebuilds');
    let deltas = 0;
    frames.forEach((f, k) => {
      const { seq, back } = frameHead(f);
      if (back > 0) deltas++;
      assert.deepEqual(msgs[k].snap, oracles[i].get(seq), `client ${c.name}, frame ${seq} (tick ${msgs[k].snap.tick})`);
    });
    assert.ok(deltas >= frames.length - 3, `${deltas} of ${frames.length} frames are deltas (the first ones, before an ack, are whole)`);
    assert.ok(msgs.some((m) => m.snap.events.some((e) => e.type === 'kill')), 'the match had kills');
  }
});

test('acks: a fresh one names the baseline; none, a future, an evicted, a fractional or another socket\'s get a whole frame', () => {
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(LIVE_AFTER);
  const p = h.player(a);
  const lastHead = (conn = a.conn) => frameHead(conn.frames.filter(isSnapshotFrame).at(-1));
  const snapshotTick = () => {
    h.tick();
    if (h.match.tick % SNAPSHOT_EVERY !== 0) h.tick();
  };
  snapshotTick();
  const { seq } = lastHead();
  assert.ok(lastHead().back > 0, 'in play: a delta');
  a.sending = false;
  for (const [ack, why] of [[0, 'no ack'], [seq + 50, 'a frame never sent'], [seq - SNAPSHOT_HISTORY - 1, 'evicted'], [seq - 0.5, 'not an integer']]) {
    h.manager.handle(a.conn, { t: C2S.INPUT, cmds: [idleCmd(a)], ack });
    snapshotTick();
    assert.equal(lastHead().back, 0, `${why}: a whole frame`);
  }
  // A good ack again: the very next frame is a delta against it.
  const good = lastHead().seq;
  h.manager.handle(a.conn, { t: C2S.INPUT, cmds: [idleCmd(a)], ack: good });
  snapshotTick();
  assert.equal(lastHead().seq - lastHead().back, good);
  // Its history belongs to the socket: another socket for the same player (never happens: a closed socket leaves) starts over.
  // Its numbers overlap the old socket's, and the ack names a frame the OLD socket was sent that is still kept.
  const other = { ...a.conn, frames: [], snapSeq: good - 5, send(d) { other.frames.push(d); } };
  p.room.conn = other;
  p.snapAck = good - 10;
  assert.equal(p.snapHist[(good - 10) % SNAPSHOT_HISTORY]?.seq, good - 10, 'that frame is still in the ring');
  snapshotTick();
  assert.equal(lastHead(other).back, 0, 'another socket\'s frame number is not a baseline');
  assert.ok(decode(other.frames.filter(isSnapshotFrame).at(-1)), 'and the whole frame decodes on its own');
  // An input still in flight on the new socket that names the old socket's kept frame: the ring was emptied with the switch.
  assert.ok(lastHead(other).seq > good - 10 && lastHead(other).seq - (good - 10) <= SNAPSHOT_HISTORY, 'a number the new socket could name');
  h.manager.handle(other, { t: C2S.INPUT, cmds: [idleCmd(a)], ack: good - 10 });
  snapshotTick();
  assert.equal(lastHead(other).back, 0, 'the old socket\'s frame is no baseline on the new one, even inside the ring\'s reach');
});

test('one socket from match to match: an ack still in flight from the old match never names a frame of the new one', () => {
  const h1 = createHarness({ humans: 2, seed: 1 });
  h1.run(LIVE_AFTER);
  const h2 = createHarness({ humans: 2, seed: 2 });
  h2.run(LIVE_AFTER + 3);
  const wanderer = h1.clients[0];
  const oldAck = wanderer.conn.reader.ack();
  assert.ok(oldAck > 0);
  h1.manager.leave(wanderer.conn);
  // Into the other server's running match on the same socket (its frame numbers carry on).
  wanderer.conn.roomCode = null;
  h2.manager.handle(wanderer.conn, { t: C2S.JOIN_ROOM, code: h2.room.code, name: wanderer.name });
  h2.manager.handle(wanderer.conn, { t: C2S.LOADED });
  assert.ok(h2.match.players.get(wanderer.conn.playerId), 'seated in the running match');
  // Stale input from the old match arrives now, acknowledging old frame numbers.
  for (let i = 0; i < 8; i++) {
    h2.manager.handle(wanderer.conn, { t: C2S.INPUT, cmds: [{ seq: 10000 + i, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 }], ack: oldAck - i });
    h2.tick();
  }
  const fresh = wanderer.conn.frames.filter(isSnapshotFrame).filter((f) => frameHead(f).seq > oldAck);
  assert.ok(fresh.length >= 3, 'frames of the new match arrived');
  for (const f of fresh) assert.equal(frameHead(f).back, 0, 'none is a delta against the old match');
  const reader = createSnapshotReader();
  assert.ok(fresh.every((f) => decode(f, reader)?.snap.players.length >= 2), 'and each one rebuilds the new match on its own');
});

test('through a lossy, reordering link with late acks, every frame that arrives rebuilds its tick exactly', () => {
  const h = createHarness({ humans: 2, bots, settings: { mapId: 'drydock', botCount: 5 }, seed: 77 });
  const [a] = h.clients;
  const oracles = watch(h.match, h.player(a));
  const rng = mulberry32(31);
  // The recipient's own end of the link: frames drop (8%) and arrive up to 4 ticks late, out of order; its
  // acks take 12 ticks (a 200 ms round trip) and a third of them are lost.
  const reader = createSnapshotReader();
  const down = [];
  const up = [];
  let serverAck = 0;
  a.ackFrom = () => serverAck;
  let cursor = 0;
  let rebuilt = 0;
  let lost = 0;
  let deltas = 0;
  for (let t = 0; t < 60 * 30; t++) {
    if (t % 30 === 0) {
      a.buttons = BUTTON.FORWARD | (rng() < 0.5 ? BUTTON.FIRE : 0) | (rng() < 0.3 ? BUTTON.SPRINT : 0);
      a.yaw = (rng() - 0.5) * 6;
    }
    while (up.length && up[0].at <= t) serverAck = up.shift().ack;
    h.tick();
    const frames = a.conn.frames;
    for (; cursor < frames.length; cursor++) {
      if (!isSnapshotFrame(frames[cursor])) continue;
      if (rng() < 0.08) {
        lost++;
        continue;
      }
      down.push({ at: t + Math.floor(rng() * 5), f: frames[cursor] });
    }
    down.sort((x, y) => x.at - y.at);
    while (down.length && down[0].at <= t) {
      const { f } = down.shift();
      const { seq, back } = frameHead(f);
      const msg = decode(f, reader);
      assert.ok(msg, `frame ${seq} rebuilds: its baseline ${seq - back} was acknowledged, so it is here`);
      assert.deepEqual(msg.snap, oracles.get(seq), `frame ${seq}`);
      rebuilt++;
      if (back > 0) deltas++;
    }
    if (rng() > 0.33) up.push({ at: t + 12, ack: reader.ack() });
  }
  assert.ok(lost > 20 && rebuilt > 700, `${rebuilt} rebuilt, ${lost} lost`);
  assert.ok(deltas > rebuilt * 0.9, `${deltas} deltas of ${rebuilt}`);
});

for (const [lag, deepest] of [[2 * (SNAPSHOT_HISTORY - 2), SNAPSHOT_HISTORY - 3], [2 * SNAPSHOT_HISTORY - 1, SNAPSHOT_HISTORY]]) {
  test(`acks a second late (${lag} ticks): deltas against baselines up to SNAPSHOT_HISTORY frames back still rebuild exactly`, () => {
    const h = createHarness({ humans: 2, bots, settings: { mapId: 'drydock', botCount: 6, mode: 'ffa' }, seed: 515 });
    const [a, b] = h.clients;
    const oracles = watch(h.match, h.player(a));
    const rng = mulberry32(5);
    const acks = [];
    // The ack the server sees is the one the client had `lag` ticks ago (two ticks a frame).
    a.ackFrom = () => (acks.length >= lag ? acks[acks.length - lag] : 0);
    const reader = createSnapshotReader();
    let cursor = 0;
    const backs = [];
    for (let t = 0; t < 60 * 20; t++) {
      for (const c of [a, b]) {
        if (t % 25 === 0) {
          c.buttons = BUTTON.FORWARD | (rng() < 0.4 ? BUTTON.SPRINT : 0) | (rng() < 0.3 ? BUTTON.FIRE : 0);
          c.yaw = (rng() - 0.5) * 6;
        }
      }
      h.tick();
      for (; cursor < a.conn.frames.length; cursor++) {
        const f = a.conn.frames[cursor];
        if (!isSnapshotFrame(f)) continue;
        const { seq, back } = frameHead(f);
        const msg = decode(f, reader);
        assert.deepEqual(msg?.snap, oracles.get(seq), `frame ${seq} against ${seq - back}`);
        if (back) backs.push(back);
      }
      acks.push(reader.ack());
    }
    const deep = backs.slice(100);
    assert.ok(deep.length > 200 && Math.max(...deep) === Math.min(SNAPSHOT_HISTORY, Math.max(...deep)) && Math.max(...deep) >= deepest,
      `baselines ${Math.min(...deep)}..${Math.max(...deep)} frames back`);
    if (deepest === SNAPSHOT_HISTORY) assert.ok(deep.includes(SNAPSHOT_HISTORY), 'the oldest baseline the server may name is named');
  });
}

test('what a client decodes is the match: self exact, others in centimetres, dead bodies stay', () => {
  // A still bot sits on BRAVO: the kill must not wipe the side, or the round would end and the
  // break would put the body back on its feet (6.8).
  const h = createHarness({ humans: 3, settings: { botCount: 1 } });
  const [a, b, c] = h.clients;
  h.run(LIVE_AFTER);
  const match = h.match;
  a.buttons = BUTTON.FORWARD | BUTTON.SPRINT;
  a.yaw = 0.73125;
  a.pitch = -0.2;
  b.buttons = BUTTON.CROUCH;
  h.run(0.7);
  if (match.tick % SNAPSHOT_EVERY !== 0) h.tick();
  const pa = h.player(a);
  const pb = h.player(b);
  assert.ok(playerStatesEqual(a.self, pa.state), 'self is the full state, bit for bit (reconciliation depends on it)');
  assert.equal(a.ack, pa.state.lastSeq);
  assert.equal(a.tick, match.tick);
  assert.equal(a.time, Math.round(match.time));
  assert.ok(!a.players.some((p) => p.id === a.id), 'the recipient is not in its own "players" list');
  assert.equal(a.players.length, 3, 'everybody else is: the two others and the bot');
  const seen = c.players.find((p) => p.id === a.id);
  assert.ok(Math.abs(seen.x - pa.state.x) <= 0.005 && Math.abs(seen.y - pa.state.y) <= 0.005 && Math.abs(seen.z - pa.state.z) <= 0.005, 'positions to the centimetre');
  assert.ok(Math.abs(seen.yaw - 0.73125) <= 0.0005 && Math.abs(seen.pitch + 0.2) <= 0.0005, 'angles to the milliradian');
  assert.equal(seen.health, 100);
  assert.equal(WEAPON_IDS[seen.weapon], 'kr7');
  assert.ok((seen.flags & PFLAG.ALIVE) !== 0 && (seen.flags & PFLAG.SPRINTING) !== 0 && (seen.flags & PFLAG.ON_GROUND) !== 0);
  const crouched = c.players.find((p) => p.id === b.id);
  assert.ok((crouched.flags & PFLAG.CROUCHED) !== 0);

  // Dead: still listed, without ALIVE, where the body fell.
  const where = { x: pb.state.x, z: pb.state.z };
  applyDamage(match, pb, pa.id, 500, 'kr7', ZONE.HEAD, 0, 1, 0, 1, 1.6, 1); // HEAD: eliminated (a torso hit only drops them now, revive 34)
  h.run(0.1);
  const body = c.players.find((p) => p.id === b.id);
  assert.ok(body, 'a dead player keeps its row');
  assert.equal(body.flags & PFLAG.ALIVE, 0);
  assert.equal(body.health, 0);
  assert.ok(Math.abs(body.x - where.x) < 0.02 && Math.abs(body.z - where.z) < 0.02);
  assert.equal(b.self.alive, false);
  // Somebody who leaves disappears.
  h.manager.leave(b.conn);
  h.run(0.1);
  assert.ok(!c.players.some((p) => p.id === b.id));
});

test('events arrive exactly once, in order, stamped with the tick they happened on', () => {
  const h = createHarness({ humans: 2 });
  const [a, b] = h.clients;
  h.run(LIVE_AFTER);
  const match = h.match;
  const pa = h.player(a);
  const pb = h.player(b);
  // Emit on the tick BEFORE a snapshot tick, so the event travels with age 1.
  if (match.tick % SNAPSHOT_EVERY !== 0) h.tick();
  for (const c of h.clients) c.events.length = 0;
  h.clock.t += TICK_MS;
  h.manager.pump(h.clock.t); // an odd tick: no snapshot
  const emittedOn = match.tick;
  assert.equal(emittedOn % SNAPSHOT_EVERY, 1);
  applyDamage(match, pb, pa.id, 20, 'kr7', ZONE.TORSO, 0, 1, 0, 1, 1.6, 1);
  applyDamage(match, pb, pa.id, 21, 'p9', ZONE.LIMB, 0, 1, 0, 1, 1.6, 1);
  h.drain();
  assert.equal(a.events.length, 0, 'nothing is sent between snapshots');
  h.tick();
  for (const c of h.clients) {
    const hits = c.events.filter((e) => e.type === 'hit');
    assert.deepEqual(hits.map((e) => e.dmg), [20, 21], 'both events, in emission order');
    assert.ok(hits.every((e) => e.tick === emittedOn), 'restored to the tick they happened on');
    assert.ok(hits.every((e) => Math.abs(e.time - (c.time - TICK_MS)) <= 1), 'and to that tick\'s server time');
  }
  h.run(0.5);
  assert.equal(a.events.filter((e) => e.type === 'hit').length, 2, 'never repeated in later snapshots');
});

test('scores travel when a row changes and at least once a second; timeLeft follows the phase', () => {
  const h = createHarness({ humans: 2, start: false });
  const [a, b] = h.clients;
  a.send(C2S.START_MATCH);
  a.send(C2S.LOADED);
  h.run(0.2);
  const first = replay(a.conn).find((m) => m && m.t === S2C.SNAPSHOT);
  assert.equal(first.snap.phase, PHASE.LOADING);
  assert.equal(first.snap.timeLeft, 0, 'loading is open-ended');
  assert.ok(first.snap.scores, 'the first snapshot carries the scoreboard');
  b.send(C2S.LOADED);
  h.run(0.2);
  assert.equal(a.phase, PHASE.PREROUND);
  h.run(PREROUND_MS / 1000 + 1);
  assert.equal(a.phase, PHASE.LIVE);

  // Count the snapshots with scores over three quiet seconds.
  let withScores = 0;
  let total = 0;
  let lastLeft = Infinity;
  const frames = a.conn.frames;
  let from = frames.length;
  h.run(3);
  const all = replay(a.conn);
  for (let i = from; i < frames.length; i++) {
    const msg = all[i];
    if (msg.t !== S2C.SNAPSHOT) continue;
    total++;
    if (msg.snap.scores) withScores++;
    assert.ok(msg.snap.timeLeft < lastLeft, 'timeLeft counts down');
    lastLeft = msg.snap.timeLeft;
  }
  assert.ok(total >= 88 && total <= 92, `30 snapshots a second (${total} in 3 s)`);
  assert.ok(withScores >= 3 && withScores <= 4, `quiet: scores once a second for the pings (${withScores})`);
  assert.ok(Math.abs(lastLeft - (h.match.phaseEndsAt - h.match.time)) < 40);
  assert.deepEqual(a.scores.map((r) => r.ping), [12, 12], 'pings come from the connections\' rtt');

  // A kill: the very next snapshot has the new rows.
  from = frames.length;
  const pb = h.player(b);
  pb.state.spawnProt = 0;
  applyDamage(h.match, pb, a.id, 500, 'kr7', ZONE.TORSO, 0, 1, 0, 1, 1.6, 1);
  // Revive (34): a torso drop leaves them on their knees; finish them so the row below is a kill's.
  if (pb.state.downed) applyDamage(h.match, pb, a.id, 500, 'kr7', ZONE.TORSO, 0, 1, 0, 1, 1.6, 1);
  h.tick();
  h.tick();
  const next = replay(a.conn).slice(from).find((m) => m.t === S2C.SNAPSHOT);
  assert.ok(next.snap.scores, 'a changed row is sent at once');
  assert.deepEqual(next.snap.scores.find((r) => r.id === a.id), { id: a.id, kills: 1, deaths: 0, assists: 0, score: 100, ping: 12, streak: 1 });
  assert.deepEqual(next.snap.teamScores, [1, 0]);
});

test('the firing flag is up for FIRING_FLAG_MS after a shot, and grenades and smoke are listed', () => {
  const h = createHarness({ humans: 2 });
  const [a, b] = h.clients;
  h.run(LIVE_AFTER);
  const row = () => b.players.find((p) => p.id === a.id);
  assert.equal(row().flags & PFLAG.FIRING, 0);
  a.buttons = BUTTON.FIRE;
  h.run(0.1);
  assert.ok((row().flags & PFLAG.FIRING) !== 0, 'firing: this is what puts an enemy on the minimap');
  a.buttons = 0;
  h.run(0.1);
  assert.ok((row().flags & PFLAG.FIRING) !== 0, 'still flagged shortly after the last round');
  h.run(FIRING_FLAG_MS / 1000 + 0.1);
  assert.equal(row().flags & PFLAG.FIRING, 0);

  a.buttons = BUTTON.TACTICAL;
  a.pitch = 0.3;
  h.run(0.1);
  a.buttons = 0;
  h.runUntil(() => b.projectiles.length > 0, 2);
  const proj = b.projectiles[0];
  assert.equal(proj.owner, a.id);
  assert.equal(proj.kind, EQUIPMENT.flash.index);
  const thrown = b.events.find((e) => e.type === 'throw');
  assert.equal(thrown.projId, proj.id);
  h.runUntil(() => b.projectiles.length === 0, 4);
  assert.ok(b.events.some((e) => e.type === 'explode' && e.projId === proj.id), 'it went off and left the list');
});
