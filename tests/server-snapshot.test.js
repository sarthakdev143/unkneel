// Snapshot building (CONTRACT 4.5): the server's frame builder must stay
// byte-identical to encodeSnapshotPacked of shared/protocol.js, and what a
// client decodes must be the match state: self exact, others quantised,
// events exactly once with their age, scores when they change.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { sendSnapshots } from '../server/snapshot.js';
import { applyDamage, spawnProjectile } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  decode, encodeSnapshotPacked, packPlayerState, packPublicFromState, packProjectile, packSmoke, packScoreRow, packEvent, S2C, C2S,
} from '../shared/protocol.js';
import { playerFlags, playerStatesEqual } from '../shared/playerState.js';
import { PHASE, PFLAG, ZONE, BUTTON, PREROUND_MS, SPAWN_PROTECTION, SNAPSHOT_EVERY, TICK_MS, FIRING_FLAG_MS } from '../shared/constants.js';
import { EQUIPMENT, WEAPON_IDS } from '../shared/weapons.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** What shared/protocol.js would send to `recipient` for the match as it is right now. */
function expectedFrame(match, recipient, withScores) {
  const time = match.time;
  const players = [];
  for (const p of match.players.values()) {
    if (p.hasEntity && p !== recipient) players.push(packPublicFromState(p.state, playerFlags(p.state, time < p.firingUntil)));
  }
  const projectiles = match.projectiles.map((p) => packProjectile({ id: p.id, kind: p.kindIndex, x: p.x, y: p.y, z: p.z, owner: p.owner }));
  const smokes = match.smokes.map(packSmoke);
  const events = match.events.map((ev) => packEvent(ev, match.tick));
  const scores = withScores ? [...match.players.values()].map((p) => packScoreRow(p.score)) : null;
  return encodeSnapshotPacked(
    match.tick, time, recipient.hasEntity ? recipient.state.lastSeq : 0, match.phase, match.phaseEndsAt > 0 ? Math.max(0, match.phaseEndsAt - time) : 0,
    match.teamScores[0], match.teamScores[1], recipient.hasEntity ? packPlayerState(recipient.state) : null, players, projectiles, smokes, events, scores,
  );
}

test('the server frame is byte-identical to encodeSnapshotPacked, with and without scores', () => {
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

  for (const withScores of [true, false]) {
    match.scoresDirty = withScores;
    match.lastScoresTick = match.tick;
    const recipients = [...match.players.values()].filter((p) => p.room.conn);
    const expected = recipients.map((p) => expectedFrame(match, p, withScores));
    const kept = match.events.slice();
    for (const p of recipients) p.room.conn.frames.length = p.room.conn.cursor = 0;
    sendSnapshots(match);
    recipients.forEach((p, i) => {
      assert.equal(p.room.conn.frames.length, 1, 'one frame per human');
      assert.equal(p.room.conn.frames[0], expected[i], `the frame for player ${p.id} (scores: ${withScores}) matches shared/protocol.js byte for byte`);
    });
    assert.equal(match.events.length, 0, 'the event list is cleared once sent');
    for (const ev of kept) match.events.push(ev); // same content for the second pass
  }
  const frame = decode(late.conn.frames[0]);
  assert.equal(frame.t, S2C.SNAPSHOT);
  assert.equal(frame.snap.self, null, 'a client that is still loading gets no self');
  assert.equal(frame.snap.ack, 0);
  assert.equal(frame.snap.players.length, 3, 'and everybody else as "others"');
});

test('what a client decodes is the match: self exact, others in centimetres, dead bodies stay', () => {
  const h = createHarness({ humans: 3 });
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
  assert.equal(a.players.length, 2, 'the recipient is not in its own "players" list');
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
  applyDamage(match, pb, pa.id, 500, 'kr7', ZONE.TORSO, 0, 1, 0, 1, 1.6, 1);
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
  const first = decode(a.conn.frames.find((f) => f.startsWith('[3,')));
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
  for (let i = from; i < frames.length; i++) {
    const msg = decode(frames[i]);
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
  h.tick();
  h.tick();
  const next = frames.slice(from).map((f) => decode(f)).find((m) => m.t === S2C.SNAPSHOT);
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
