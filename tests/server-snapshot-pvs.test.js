// PVS culling in snapshots (CONTRACT 4.5, server/snapshot.js): the switch, the full-send
// fallbacks that keep the cull from ever running blind, teammates, the dead/downed, and when
// PVS_CULL is read. server-pvs.test.js holds the canSeePlayer geometry itself.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { sendSnapshots } from '../server/snapshot.js';
import { clearPvsTarget } from '../server/pvs.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { CollisionWorld } from '../shared/sim/world.js';
import { C2S, S2C, encodeEvents } from '../shared/protocol.js';
import { TEAM, PFLAG, ZONE, PREROUND_MS, SPAWN_PROTECTION, FIRING_FLAG_MS } from '../shared/constants.js';

before(async () => {
  await initMaps({ build: true });
});

const ORIGINAL_ENV = process.env.PVS_CULL;
after(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.PVS_CULL;
  else process.env.PVS_CULL = ORIGINAL_ENV;
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** Floor and a thick wall at z = 0; the map's own geometry is not needed for PVS. */
function worldWithWall() {
  return new CollisionWorld({
    id: 'snapshot-pvs',
    bounds: { min: [-60, -2, -60], max: [60, 20, 60] },
    solids: [
      { min: [-60, -1, -60], max: [60, 0, 60], surface: 'concrete', kind: 'floor' },
      { min: [-30, 0, -1], max: [30, 8, 1], surface: 'concrete', kind: 'wall' },
    ],
  });
}

function place(p, team, x, z) {
  const s = p.state;
  s.team = team;
  s.x = x; s.y = 0; s.z = z;
  s.vx = 0; s.vy = 0; s.vz = 0;
  s.onGround = true; s.crouched = false; s.crouchT = 0; s.sprinting = false; s.sliding = false;
  s.alive = true; s.downed = false; s.health = 100; s.spawnProt = 0;
  p.wanted = false; p.firingUntil = -1;
  p.bleedAt = 0; p.downBy = 0; p.reviveBy = 0; p.reviveMs = 0; p.reviveBlocked = false;
}

/** Make a placed player audibly sprinting (6 m/s: above the 1 m/s footstep gate, 14 m radius). */
function sprinting(p) {
  p.state.vx = 6;
  p.state.sprinting = true;
}

/**
 * Four live clients placed around the wall, all sprinting (audible 14 m):
 *   a ALPHA at z = 10 (the viewer), b BRAVO at z = -20 (30 m, wall between: culled),
 *   c ALPHA at x = 4, z = -20 (30 m from a, wall between, teammate), d BRAVO at z = -3
 *   (13 m from a, wall between, inside the sprint hearing radius: visible).
 */
function staged({ pvsCull } = {}) {
  const h = createHarness(pvsCull === undefined ? { humans: 4 } : { humans: 4, start: false });
  if (pvsCull !== undefined) {
    // The host hands its switch to the manager before the match exists (room.js -> new Match).
    h.manager.pvsCull = pvsCull;
    h.clients[0].send(C2S.START_MATCH);
    for (const c of h.clients) c.send(C2S.LOADED);
    h.drain();
  }
  h.run(LIVE_AFTER);
  const match = h.match;
  match.world = worldWithWall();
  const [a, b, c, d] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  const pc = h.player(c);
  const pd = h.player(d);
  place(pa, TEAM.ALPHA, 0, 10);
  place(pb, TEAM.BRAVO, 0, -20);
  place(pc, TEAM.ALPHA, 4, -20);
  place(pd, TEAM.BRAVO, 0, -3);
  for (const p of [pa, pb, pc, pd]) sprinting(p);
  // The harness ticks ran before the move: no sighting may linger on the new geometry.
  for (const p of match.order) clearPvsTarget(match, p);
  h.drain();
  return { h, match, clients: [a, b, c, d], players: [pa, pb, pc, pd] };
}

/** Send one snapshot and return the recipient's decoded snap. */
function sendAndTake(h, client) {
  sendSnapshots(h.match);
  const snaps = client.conn.take().filter((m) => m.t === S2C.SNAPSHOT);
  assert.ok(snaps.length, 'the recipient got a snapshot');
  return snaps.at(-1).snap;
}

const ids = (rows) => rows.map((p) => p.id).sort((x, y) => x - y);

test('PVS off (env unset): every other player is sent through the wall (baseline)', () => {
  delete process.env.PVS_CULL;
  const { h, match, clients: [a, b, c, d], players: [, pb, pc, pd] } = staged();
  assert.ok(!match.pvsCull, 'the match itself does not turn culling on');
  const snap = sendAndTake(h, a);
  assert.deepEqual(ids(snap.players), [pb.id, pc.id, pd.id], 'all three others, hidden ones included');
  assert.equal(snap.players.find((p) => p.id === pb.id).x, 0, 'the hidden enemy is at its real position');
});

test('PVS on: wall-hidden enemy culled, teammate and near enemy kept, self never in players', () => {
  process.env.PVS_CULL = '1';
  const { h, match, clients: [a, b, c, d], players: [pa, pb, pc, pd] } = staged();
  assert.equal(match.pvsCull, true, 'the match took PVS_CULL at construction');
  const snapA = sendAndTake(h, a);
  assert.deepEqual(ids(snapA.players), [pc.id, pd.id], 'a: teammate c and near enemy d, never hidden b');
  assert.equal(snapA.self.id, pa.id, 'self is the full state');
  assert.ok(!snapA.players.some((p) => p.id === pa.id), 'self is not repeated in players');
  assert.equal(snapA.players.find((p) => p.id === pc.id).x, 4, 'teammate behind the wall still exact to the cm');

  // Mirror: b (BRAVO, z = -20) culls a (ALPHA, z = 10) 30 m away behind the wall; the close
  // teammate d and audible enemy c (4 m) stay visible.
  const snapB = sendAndTake(h, b);
  assert.deepEqual(ids(snapB.players), [pc.id, pd.id], 'b: a is a wall-hidden enemy; c is heard at 4 m and d is a teammate');
  assert.equal(snapB.self.id, pb.id);
  // All four sprint: c hears b at 4 m and d hears a at 13 m across the wall; c and d stand on
  // the same side of the wall, so each sees the other in the open plus its teammate and near enemy.
  assert.deepEqual(ids(sendAndTake(h, c).players), [pa.id, pb.id, pd.id], 'c: teammate a, near/audible enemy b and enemy d across the yard');
  assert.deepEqual(ids(sendAndTake(h, d).players), [pa.id, pb.id, pc.id], 'd: audible enemy a across the wall, teammate b and enemy c');
});

test('firing under PVS: a wall-hidden enemy inside FIRING_FLAG_MS stays culled from the recipient', () => {
  process.env.PVS_CULL = '1';
  const { h, match, clients: [a], players: [, pb, pc, pd] } = staged();
  pb.firingUntil = match.time + FIRING_FLAG_MS;
  const snap = sendAndTake(h, a);
  assert.deepEqual(ids(snap.players), [pc.id, pd.id], 'a: teammate c and audible enemy d only');
  assert.equal(snap.players.some((p) => p.id === pb.id), false, 'a firing enemy through the wall leaks no row');
});

test('the match takes PVS_CULL at construction: the DO host never needs the tick-loop env', () => {
  // The DO host (fps-server) hands the value down (GameRoom -> RoomManager -> Match); only this
  // Node path reads process.env, and only here, at construction.
  delete process.env.PVS_CULL;
  assert.equal(staged().match.pvsCull, false, 'unset at construction: off');
  process.env.PVS_CULL = '1';
  assert.equal(staged().match.pvsCull, true, 'set at construction: on');
  process.env.PVS_CULL = '0';
  assert.equal(staged().match.pvsCull, false, "'0' is off");
});

test('PVS fallback: a recipient without a body gets the full players list', () => {
  process.env.PVS_CULL = '1';
  const { h, players: [pa, pb, pc, pd] } = staged();
  const late = h.join('Loading One', { loaded: false });
  const snap = sendAndTake(h, late);
  assert.equal(snap.self, null, 'the late client has no body yet');
  assert.deepEqual(ids(snap.players), [pa.id, pb.id, pc.id, pd.id].sort((x, y) => x - y), 'never cull blind: everybody is sent');
});

test('PVS fallback: a match without a world gets the full players list', () => {
  process.env.PVS_CULL = '1';
  const { h, match, clients: [a], players: [, pb, pc, pd] } = staged();
  const saved = match.world;
  try {
    match.world = null;
    const snap = sendAndTake(h, a);
    assert.deepEqual(ids(snap.players), [pb.id, pc.id, pd.id], 'no world to cast against: no culling');
  } finally {
    match.world = saved;
  }
});

test('downed under PVS: hidden enemy downed is still culled; downed teammate rides players and revives', () => {
  process.env.PVS_CULL = '1';
  const { h, match, clients: [a], players: [pa, pb, pc, pd] } = staged();
  // Torso lethal drops (Classic's revive, 6.4): b is a hidden enemy, c a hidden teammate.
  applyDamage(match, pb, pa.id, 500, 'kr7', ZONE.TORSO, 0, 0, 0, 0, 1.6, 0);
  applyDamage(match, pc, pa.id, 500, 'kr7', ZONE.TORSO, 4, 0, 0, 4, 1.6, 0);
  assert.ok(pb.state.downed && pb.state.alive && pc.state.downed && pc.state.alive, 'both are down, not eliminated');
  pc.reviveBy = pa.id;
  pc.reviveMs = 400;

  const snap = sendAndTake(h, a);
  assert.deepEqual(ids(snap.players), [pc.id, pd.id], 'downed enemy b is culled; downed teammate c is kept');
  const rowC = snap.players.find((p) => p.id === pc.id);
  assert.ok((rowC.flags & PFLAG.DOWNED) !== 0, 'the teammate row carries DOWNED');
  assert.equal(snap.players.some((p) => p.id === pb.id), false, 'absence of the downed enemy leaks nothing');

  assert.ok(Array.isArray(snap.revives) && snap.revives.length === 1, 'one revive row: the downed teammate only');
  assert.deepEqual(snap.revives, [{
    id: pc.id, by: pa.id, bleedEndsAt: Math.round(pc.bleedAt || 0), reviveBy: pa.id, reviveMs: 400, blocked: false,
  }], 'the teammate downed by pa, bleeding to bleedAt, revived by pa, 400 ms in, unblocked');
});

test('dead under PVS: a dead recipient sees what its living teammates see, not only what its corpse sees', () => {
  process.env.PVS_CULL = '1';
  const { h, match, clients: [a, b, c, d], players: [pa, pb, pc, pd] } = staged();
  // a is eliminated behind the wall (its corpse at z = 10 sees pb 40 m away only through the
  // wall). The client spectates a living teammate (ui/hud/spectate.js): pc stands on the enemy's
  // side, 20 m from pb with a clear line; pd is an enemy only a's corpse can see.
  place(pc, TEAM.ALPHA, 0, -50);
  place(pb, TEAM.BRAVO, 0, -30);
  place(pd, TEAM.BRAVO, 0, 40);
  assert.deepEqual(ids(sendAndTake(h, c).players), [pa.id, pb.id], 'pc alive: its own eye only, never pa\'s on pd 90 m away');
  pa.state.alive = false;
  for (const p of match.order) clearPvsTarget(match, p);
  h.drain();

  const snapA = sendAndTake(h, a);
  assert.deepEqual(ids(snapA.players), [pb.id, pc.id, pd.id].sort((x, y) => x - y),
    'a: its teammate, the enemy its teammate sees across the wall, and the one its corpse sees');
  assert.equal(snapA.players.find((p) => p.id === pb.id).z, -30, 'the spectated enemy is sent at its real position');
  assert.equal(snapA.self.id, pa.id, 'self is still the corpse');

  // Living recipients are unchanged: no teammate's corpse lends its sight to the living.
  assert.deepEqual(ids(sendAndTake(h, c).players), [pa.id, pb.id], 'pc: teammate a, the enemy it sees; pd 90 m off stays culled');
  assert.deepEqual(ids(sendAndTake(h, b).players), [pc.id, pd.id], 'pb: the enemy pc, the teammate pd');
  assert.deepEqual(ids(sendAndTake(h, d).players), [pa.id, pb.id], 'pd: a corpse-side enemy a, the teammate pb');

  // No living teammate left: the corpse's own eye is all there is (the death camera's view).
  pc.state.alive = false;
  for (const p of match.order) clearPvsTarget(match, p);
  assert.deepEqual(ids(sendAndTake(h, a).players), [pc.id, pd.id], 'a alone: teammate pc, the enemy its corpse sees; pb stays culled');
});

test('PVS_CULL is read per snapshot: toggling the env takes effect on the very next send', () => {
  delete process.env.PVS_CULL;
  const { h, clients: [a], players: [, pb] } = staged();
  const hasB = (snap) => snap.players.some((p) => p.id === pb.id);
  assert.equal(hasB(sendAndTake(h, a)), true, 'unset: off');
  process.env.PVS_CULL = '1';
  assert.equal(hasB(sendAndTake(h, a)), false, "set to '1': the next snapshot culls");
  process.env.PVS_CULL = '0';
  assert.equal(hasB(sendAndTake(h, a)), true, "set to '0': off again on the next snapshot");
  delete process.env.PVS_CULL;
  assert.equal(hasB(sendAndTake(h, a)), true, 'unset again: stays off');
});

test('PVS on: a loading target with no body is absent from the rows by design', () => {
  process.env.PVS_CULL = '1';
  const { h, match, clients: [a], players: [, pb, pc, pd] } = staged();
  const late = h.join('Loading Target', { loaded: false });
  const pLate = h.player(late);
  assert.equal(pLate.hasEntity, false, 'the late joiner has no body yet');
  assert.ok(match.order.includes(pLate), 'it is seated in the match order');
  const snap = sendAndTake(h, a);
  assert.deepEqual(ids(snap.players), [pc.id, pd.id], 'a: the visible entities only, the loading target absent');
  assert.equal(snap.players.some((p) => p.id === pLate.id), false, 'no row for the bodyless target');
  assert.equal(snap.players.some((p) => p.id === pb.id), false, 'the hidden enemy stays culled');
  // Contrast: once that client loads, it has a body and enters the normal visibility rule.
  late.send(C2S.LOADED);
  assert.equal(pLate.hasEntity, true, 'its body exists after loading');
});

test('PVS on: the shared player-row ring is never built or rotated; PVS off builds it as before', () => {
  delete process.env.PVS_CULL;
  const off = staged();
  sendAndTake(off.h, off.clients[0]);
  assert.ok(Array.isArray(off.match.snapTables), 'off: the shared ring exists');
  assert.ok(off.match.snapCount > 0, 'off: it rotates once per snapshot');

  process.env.PVS_CULL = '1';
  const { h, match, clients: [a], players: [, pb] } = staged();
  assert.equal(sendAndTake(h, a).players.some((p) => p.id === pb.id), false, 'on: still culls');
  assert.equal(match.snapTables, undefined, 'on: the shared ring is not allocated');
  assert.equal(match.snapCount, undefined, 'on: the shared ring is not rotated');
});

/** Send one snapshot to every recipient and decode each one's copy (client order). */
function sendAll(h) {
  sendSnapshots(h.match);
  return h.clients.map((c) => {
    const snaps = c.conn.take().filter((m) => m.t === S2C.SNAPSHOT);
    assert.ok(snaps.length, 'the recipient got a snapshot');
    return snaps.at(-1).snap;
  });
}

const ofType = (snap, type) => snap.events.filter((e) => e.type === type);
const bearing = (x, z, rx, rz) => Math.atan2(x - rx, z - rz);
const angleBetween = (p, q) => Math.abs(Math.atan2(Math.sin(p - q), Math.cos(p - q)));

test('events under PVS: a hidden shot keeps its id, weapon and seq, and loses its origin and pellets', () => {
  process.env.PVS_CULL = '1';
  const { h, match, players: [pa, pb, pc, pd] } = staged();
  const ox = pb.state.x;
  const oy = pb.state.y + 1.6;
  const oz = pb.state.z;
  const ends = [ox + 20, oy, oz, 0];
  const shot = { type: 'fire', id: pb.id, w: 3, seq: 7, ox, oy, oz, ends };
  match.emit(shot);
  const [sa, sb, sc, sd] = sendAll(h);

  const hidden = ofType(sa, 'fire')[0];
  assert.ok(hidden, 'the shot still reaches the culled recipient: it is heard, not seen');
  assert.equal(hidden.id, pb.id, 'whose shot it is');
  assert.equal(hidden.w, 3, 'and with what');
  assert.equal(hidden.seq, 7, 'the shot a remote view lines up with');
  assert.deepEqual(hidden.ends, [], 'no pellet end: no tracer, no impact and no near-miss');
  assert.notEqual(hidden.ox, ox, 'never the true origin');
  assert.notEqual(hidden.oz, oz, 'never the true origin');
  assert.equal(hidden.oy, pa.state.y + 1.5, 'reported at the listener\'s own height');
  const trueBearing = bearing(ox, oz, pa.state.x, pa.state.z);
  const gotBearing = bearing(hidden.ox, hidden.oz, pa.state.x, pa.state.z);
  assert.ok(angleBetween(gotBearing, trueBearing) <= Math.PI / 24 + 1e-6, 'the bearing is its 15° sector\'s centre');
  assert.ok(Math.abs(Math.hypot(hidden.ox - pa.state.x, hidden.oz - pa.state.z) - 24) < 0.02,
    'a 30 m shot is reported at the midpoint of the 16–32 m band (to the cm it travels in)');

  for (const [who, snap] of [['the shooter', sb], ['its teammate', sd], ['a recipient that can hear it', sc]]) {
    const whole = ofType(snap, 'fire')[0];
    assert.equal(whole.ox, ox, `${who}: the true origin`);
    assert.equal(whole.oz, oz, `${who}: the true origin`);
    assert.equal(whole.ends.length, 4, `${who}: the pellet ends`);
  }
  // The queued event is read by the bot brains and by every other recipient: it is never edited.
  assert.equal(shot.ox, ox, 'the queued event is untouched');
  assert.equal(shot.ends, ends, 'its pellet list is the same array');
});

test('events under PVS: a hit reaches its attacker and its victim, and is withheld from everyone else', () => {
  process.env.PVS_CULL = '1';
  const { h, match, players: [pa, pb, pc, pd] } = staged();
  match.emit({
    type: 'hit', victim: pd.id, attacker: pb.id, dmg: 27, zone: ZONE.TORSO, x: pd.state.x, y: pd.state.y, z: pd.state.z,
    hp: 73, fatal: false, cause: 1, sx: pb.state.x, sy: pb.state.y, sz: pb.state.z, absorbed: false,
  });
  const [sa, sb, sc, sd] = sendAll(h);
  assert.equal(ofType(sa, 'hit').length, 0, 'a: the victim is in sight, the attacker behind the wall is not: no shot origin, no flinch');
  assert.equal(sa.events.length, 0, 'and nothing else rides with it');
  assert.equal(ofType(sb, 'hit').length, 1, 'b: its own hit');
  assert.equal(ofType(sd, 'hit').length, 1, 'd: the victim');
  assert.equal(ofType(sc, 'hit').length, 1, 'c: it can hear the attacker, so the attacker is not hidden from it');
});

test('events under PVS: a kill always arrives; its fall point, the killer\'s bearing and its health only in sight', () => {
  process.env.PVS_CULL = '1';
  const { h, match, players: [pa, pb, pc, pd] } = staged();
  match.emit({
    type: 'kill', killer: pb.id, victim: pd.id, cause: 1, headshot: false, assists: [], dist: 13, medals: 0, streak: 1,
    score: 100, killerHp: 42, x: pd.state.x, y: pd.state.y, z: pd.state.z, dx: 0.6, dz: -0.8, lag: 1,
  });
  const [sa, sb, sc, sd] = sendAll(h);
  for (const [who, snap] of [['a', sa], ['b', sb], ['c', sc], ['d', sd]]) {
    assert.equal(ofType(snap, 'kill').length, 1, `${who}: the kill reaches it (the feed and the dead mark are global)`);
  }
  const hidden = ofType(sa, 'kill')[0];
  assert.equal(hidden.killer, pb.id);
  assert.equal(hidden.victim, pd.id);
  assert.equal(hidden.score, 100, 'the feed line and its points still arrive');
  assert.equal(hidden.dist, 0, 'no range');
  assert.equal(hidden.killerHp, 0, 'no health of a killer behind the wall');
  assert.deepEqual([hidden.x, hidden.y, hidden.z, hidden.dx, hidden.dz], [0, 0, 0, 0, 0], 'no fall point, no bearing to the killer');

  const seen = ofType(sc, 'kill')[0];
  assert.equal(seen.x, pd.state.x, 'c sees both: the exact fall point');
  assert.equal(seen.killerHp, 42, 'and the killer\'s health');
  assert.equal(seen.dx, 0.6);
  assert.equal(ofType(sb, 'kill')[0].killerHp, 42, 'b: the killer\'s own');
  assert.equal(ofType(sd, 'kill')[0].dist, 13, 'd: the victim\'s own');

  for (const snap of sendAll(h)) assert.equal(snap.events.length, 0, 'never repeated: the list is cleared with the snapshot');
});

test('events under PVS: a spawn is withheld from a recipient that cannot see the spawn point', () => {
  process.env.PVS_CULL = '1';
  const { h, match, players: [pa, pb, pc, pd] } = staged();
  match.emit({ type: 'spawn', id: pb.id, x: pb.state.x, y: pb.state.y, z: pb.state.z, yaw: 0, w0: 1, w1: 2, tac: 0 });
  const [sa, sb, sc, sd] = sendAll(h);
  assert.equal(ofType(sa, 'spawn').length, 0, 'a: the hidden enemy never spawns into its world');
  assert.equal(ofType(sb, 'spawn').length, 1, 'b: its own spawn');
  assert.equal(ofType(sc, 'spawn').length, 1, 'c: it can hear b');
  assert.equal(ofType(sd, 'spawn').length, 1, 'd: b is its teammate');
});

test('events under PVS: world events reach everyone whole, whoever set them off', () => {
  process.env.PVS_CULL = '1';
  const { h, match, players: [, pb] } = staged();
  const x = pb.state.x;
  const y = pb.state.y;
  const z = pb.state.z;
  match.emit({ type: 'explode', kind: 1, x, y, z, owner: pb.id, projId: 9 });
  match.emit({ type: 'propblown', prop: 4, x, y, z, by: pb.id });
  match.emit({ type: 'bounce', projId: 9, kind: 1, x, y, z, speed: 5, surface: 1 });
  match.emit({ type: 'ammo', id: 12, x: 1, y: 0, z: 2 });
  const [sa] = sendAll(h);
  assert.deepEqual(sa.events.map((e) => e.type), ['explode', 'propblown', 'bounce', 'ammo'], 'every world event, in order');
  assert.equal(sa.events[0].x, x, 'the blast point is exact');
  assert.equal(sa.events[0].owner, pb.id, 'and who threw it');
  assert.equal(sa.events[1].x, x, 'so is the prop that went with it');
});

test('events under PVS: a dead recipient gets what its spectated teammate can see, not only what its corpse sees', () => {
  process.env.PVS_CULL = '1';
  const { h, match, players: [pa, pb, pc, pd] } = staged();
  // a's corpse is behind the wall from pb and pe; the living teammate c is on their side and sees both.
  place(pc, TEAM.ALPHA, 0, -50);
  place(pb, TEAM.BRAVO, 0, -30);
  place(pd, TEAM.BRAVO, 0, 40);
  pa.state.alive = false;
  const far = h.join('Hidden Five', { loaded: true });
  const pe = h.player(far);
  place(pe, TEAM.BRAVO, 0, -40);
  for (const p of match.order) clearPvsTarget(match, p);
  h.drain();
  match.events.length = 0; // the join's own spawn is not what this test is about
  const ox = pb.state.x;
  const oy = pb.state.y + 1.6;
  const oz = pb.state.z;
  const px = pe.state.x;
  const pz = pe.state.z;
  match.emit({ type: 'fire', id: pb.id, w: 3, seq: 1, ox, oy, oz, ends: [ox, oy, oz + 10, 0] });
  match.emit({ type: 'fire', id: pe.id, w: 3, seq: 2, ox: px, oy: 1.6, oz: pz, ends: [] });
  const [sa] = sendAll(h);
  const [fromB, fromE] = ofType(sa, 'fire');
  assert.equal(fromB.ox, ox, 'the corpse cannot see pb, the teammate it spectates can: the shot is whole');
  assert.equal(fromB.ends.length, 4, 'with its pellets');
  assert.equal(fromE.ox, px, 'and pe, seen by the same teammate');

  // The last living teammate dies: the corpse's own eye is all there is, and pe is behind the wall.
  pc.state.alive = false;
  for (const p of match.order) clearPvsTarget(match, p);
  match.emit({ type: 'fire', id: pe.id, w: 3, seq: 3, ox: px, oy: 1.6, oz: pz, ends: [] });
  const [sa2] = sendAll(h);
  const hidden = ofType(sa2, 'fire')[0];
  assert.ok(hidden, 'the shot still arrives');
  assert.notEqual(hidden.ox, px, 'hidden from the corpse, with no teammate left to lend its sight: coarsened');
  assert.deepEqual(hidden.ends, []);
});

test('PVS fallback: a recipient with no body gets every event whole, hidden actors and all', () => {
  process.env.PVS_CULL = '1';
  const { h, match, players: [, pb, , pd] } = staged();
  const late = h.join('Loading Two', { loaded: false });
  h.drain();
  match.events.length = 0;
  const ox = pb.state.x;
  match.emit({ type: 'fire', id: pb.id, w: 3, seq: 4, ox, oy: 1.6, oz: pb.state.z, ends: [ox, 1.6, -10, 0] });
  match.emit({
    type: 'hit', victim: pd.id, attacker: pb.id, dmg: 27, zone: ZONE.TORSO, x: pd.state.x, y: pd.state.y, z: pd.state.z,
    hp: 73, fatal: false, cause: 1, sx: ox, sy: 1.6, sz: pb.state.z, absorbed: false,
  });
  sendSnapshots(match);
  const snaps = late.conn.take().filter((m) => m.t === S2C.SNAPSHOT);
  const snap = snaps.at(-1).snap;
  assert.equal(snap.self, null, 'the late client has no body yet');
  assert.deepEqual(snap.events.map((e) => e.type), ['fire', 'hit'], 'every event, culling nothing it cannot judge');
  assert.equal(snap.events[0].ox, ox);
  assert.equal(snap.events[0].ends.length, 4);
});

test('PVS off: every recipient still gets the whole event stream, byte for byte', () => {
  delete process.env.PVS_CULL;
  const { h, match, players: [, pb, , pd] } = staged();
  match.emit({ type: 'fire', id: pb.id, w: 3, seq: 2, ox: pb.state.x, oy: 1.6, oz: pb.state.z, ends: [0, 1.6, -10, 0] });
  match.emit({
    type: 'kill', killer: pb.id, victim: pd.id, cause: 1, headshot: false, assists: [], dist: 13, medals: 0, streak: 1,
    score: 100, killerHp: 42, x: pd.state.x, y: 0, z: pd.state.z, dx: 0.6, dz: -0.8, lag: 1,
  });
  const whole = encodeEvents(match.events, match.tick).slice();
  sendSnapshots(match);
  for (const c of h.clients) {
    const frame = c.conn.frames.at(-1);
    assert.equal(frame.subarray(frame.length - whole.length).toString('hex'), Buffer.from(whole).toString('hex'),
      'the one shared encoding, exactly as encodeEvents wrote it');
  }
  const [sa] = h.clients.map((c) => c.conn.take().filter((m) => m.t === S2C.SNAPSHOT).at(-1).snap);
  assert.equal(ofType(sa, 'fire')[0].ox, pb.state.x, 'the wall-hidden shooter\'s exact origin, as before');
  assert.equal(ofType(sa, 'fire')[0].ends.length, 4, 'its pellets, as before');
  assert.equal(ofType(sa, 'kill')[0].killerHp, 42, 'the hidden killer\'s health, as before');
});

test('PVS switch: explicit pvsCull on at construction culls with env unset; explicit off + env 1 still culls', () => {
  // Manager switch true (env unset): the wired construction value alone turns culling on.
  delete process.env.PVS_CULL;
  const on = staged({ pvsCull: true });
  assert.equal(on.match.pvsCull, true, 'match took the host switch at construction');
  const idsOn = () => ids(sendAndTake(on.h, on.clients[0]).players);
  assert.deepEqual(idsOn(), [on.players[2].id, on.players[3].id],
    'a: hidden b culled by match.pvsCull alone');
  // Manager switch false at construction (env unset), then env set to 1: the snapshot OR gate still culls.
  const off = staged({ pvsCull: false });
  assert.equal(off.match.pvsCull, false, 'match took the explicit off at construction');
  process.env.PVS_CULL = '1';
  assert.deepEqual(ids(sendAndTake(off.h, off.clients[0]).players), [off.players[2].id, off.players[3].id],
    'a: env PVS_CULL=1 turns culling on even with match.pvsCull false');
  // Manager switch true with env unset after match start stays culling.
  delete process.env.PVS_CULL;
  assert.deepEqual(idsOn(), [on.players[2].id, on.players[3].id],
    'a: match.pvsCull stays on with env unset');
});
