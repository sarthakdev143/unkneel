// The killcam's recorder (CONTRACT 7.5 "Killcam"): every snapshot's rows, the local player's own state
// packed like a row, projectiles and events, in a ring of typed arrays that wraps without growing; the
// down bookmark (RISE) that outlives the ring's window until a rise or a spawn; a clip frozen out of
// the ring that survives the frames recorded after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRecorder, createTrack, RING_FRAMES, RING_EVENTS, ROW, MAX_ROWS } from '../client/src/game/replayRecorder.js';
import { createPlayerState } from '../shared/playerState.js';
import { PFLAG } from '../shared/constants.js';
import { heldWeaponWireIndex } from '../shared/weapons.js';

const YOU = 1;
const row = (id, x, over = {}) => ({ id, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, x, y: 0, z: -x, yaw: 0.1 * id, pitch: -0.02, weapon: 0, health: 100, lean: 0, ...over });
function snapAt(i, { events = [], self = null, players = null, projectiles = [] } = {}) {
  const time = 10_000 + i * (1000 / 30);
  return { tick: 600 + i * 2, time, self, players: players || [row(5, i * 0.1), row(7, -i * 0.1)], projectiles, events: events.map((e) => ({ tick: 600 + i * 2, time, ...e })), smokes: [], teamScores: [0, 0], scores: null };
}

test('every public row is kept, and the local player\'s own state as a row of its own (its row is not in players)', () => {
  const rec = createRecorder();
  rec.setLocalId(YOU);
  const self = createPlayerState(YOU);
  self.x = 3;
  self.y = 1;
  self.z = -4;
  self.yaw = 1.2;
  self.pitch = 0.3;
  self.alive = true;
  self.onGround = true;
  self.crouched = true;
  self.adsProgress = 1;
  self.health = 62.4;
  self.lean = -0.5;
  rec.record(snapAt(0, { self, players: [row(5, 1), row(YOU, 99)] }));
  const ring = rec.ring;
  assert.equal(ring.size, 1);
  assert.equal(ring.counts[ring.slot(0)], 2, 'the 5 row, and self (a stray own row in players is ignored)');
  const o = ring.rowOf(0, YOU);
  assert.ok(o >= 0);
  const r = Array.from(ring.rows.subarray(o, o + ROW));
  assert.equal(r[0], YOU);
  assert.equal(r[1] & (PFLAG.ALIVE | PFLAG.CROUCHED | PFLAG.ADS | PFLAG.ON_GROUND), PFLAG.ALIVE | PFLAG.CROUCHED | PFLAG.ADS | PFLAG.ON_GROUND);
  assert.deepEqual(r.slice(2, 5), [3, 1, -4]);
  assert.ok(Math.abs(r[5] - 1.2) < 1e-6 && Math.abs(r[6] - 0.3) < 1e-6);
  assert.equal(r[7], heldWeaponWireIndex(self.weapons[self.slot]));
  assert.equal(r[8], 63, 'health as the wire has it, ceiled');
  assert.equal(r[9], -0.5);
  const five = ring.rowOf(0, 5);
  assert.equal(ring.rows[five + 2], 1);
});

test('the ring wraps at its capacity without growing: the same typed arrays, the oldest frames dropped', () => {
  const rec = createRecorder();
  rec.setLocalId(YOU);
  const { rows, times } = rec.ring;
  for (let i = 0; i < 3000; i++) rec.record(snapAt(i, { events: i % 10 === 0 ? [{ type: 'fire', id: 5 }] : [] }));
  assert.equal(rec.ring.size, RING_FRAMES);
  assert.equal(rec.ring.rows, rows, 'no new storage');
  assert.equal(rec.ring.times, times);
  assert.ok(Math.abs(rec.ring.newest() - rec.ring.oldest() - (RING_FRAMES - 1) * (1000 / 30)) < 1e-6);
  assert.ok(rec.ring.newest() - rec.ring.oldest() >= 13_000, 'over 13 s held');
  assert.equal(rec.ring.rows.length, RING_FRAMES * MAX_ROWS * ROW);
  // Events too: only the newest RING_EVENTS, in order.
  const list = rec.eventsBetween(0, Infinity, []);
  assert.ok(list.length <= RING_EVENTS && list.length > 0);
  for (let i = 1; i < list.length; i++) assert.ok(list[i].time >= list[i - 1].time);
});

test("the events outlast the frames: eight rifles firing (720 rpm, every shot a hit) for the ring's whole 13.3 s, the oldest frame's shots kept", () => {
  const rec = createRecorder();
  rec.setLocalId(YOU);
  const shooters = [2, 3, 4, 5, 6, 7, 8, 9];
  const per = 1000 / 30;
  const cycle = 60_000 / 720;
  const next = new Map(shooters.map((id, k) => [id, 10_000 + k * 7]));
  for (let i = 0; i < 600; i++) {
    const t = 10_000 + i * per;
    const events = [];
    for (const id of shooters) {
      while (next.get(id) <= t) {
        events.push({ type: 'fire', id, time: next.get(id) }, { type: 'hit', attacker: id, victim: 1 + (id % 3), time: next.get(id) });
        next.set(id, next.get(id) + cycle);
      }
    }
    rec.record({ ...snapAt(i, { players: shooters.map((id) => row(id, id)) }), events: events.map((e) => ({ tick: 0, ...e })) });
  }
  const from = rec.ring.oldest();
  const list = rec.eventsBetween(from, rec.ring.newest(), []);
  // A DROPPED shot from the ring's first frames still has its dropper's fire: tracers and sound.
  const early = list.filter((e) => e.type === 'fire' && e.id === 2 && e.time <= from + 500);
  assert.ok(early.length >= 5, `the dropper's shots in the first half second of the frames: ${early.length}`);
  assert.ok(list[0].time <= from + 100, `the oldest kept event at ${list[0].time - from} ms into the frames`);
});

test('a new timeline (time going back) starts the recording over', () => {
  const rec = createRecorder();
  rec.setLocalId(YOU);
  for (let i = 0; i < 20; i++) rec.record(snapAt(i));
  rec.record(snapAt(2));
  assert.equal(rec.ring.size, 1);
});

test('indexAt and rowOf find a player\'s row at a time; projectiles are kept per frame', () => {
  const rec = createRecorder();
  rec.setLocalId(YOU);
  for (let i = 0; i < 30; i++) rec.record(snapAt(i, { projectiles: i > 10 ? [{ id: 3, kind: 0, x: i, y: 1, z: 2, owner: 5 }] : [] }));
  const ring = rec.ring;
  const i = ring.indexAt(10_000 + 15.5 * (1000 / 30));
  assert.equal(i, 15);
  assert.equal(ring.indexAt(5_000), -1);
  assert.equal(ring.rows[ring.rowOf(i, 5) + 2], 1.5);
  assert.equal(ring.rowOf(i, 42), -1);
  assert.equal(ring.pcounts[ring.slot(i)], 1);
  assert.equal(ring.projs[ring.slot(i) * 8 * 6 + 2], 15);
  assert.equal(ring.pcounts[ring.slot(5)], 0);
});

test('the down bookmark: the local player\'s down kept past the ring\'s window, cleared by its rise or a spawn', () => {
  const rec = createRecorder();
  rec.setLocalId(YOU);
  rec.record(snapAt(0, { events: [{ type: 'down', id: YOU, by: 7, cause: 0, ms: 9000, lag: 140 }] }));
  rec.record(snapAt(1, { events: [{ type: 'down', id: 5, by: 1, cause: 0, ms: 9000, lag: 0 }] }));
  assert.deepEqual(rec.getDown(), { time: 10_000, by: 7, cause: 0, lag: 140 });
  for (let i = 2; i < 1000; i++) rec.record(snapAt(i));
  assert.equal(rec.getDown().by, 7, 'outlives the frames');
  rec.record(snapAt(1000, { events: [{ type: 'rise', id: YOU, by: 5, hp: 50 }] }));
  assert.equal(rec.getDown(), null, 'risen: a later kill is a plain one');
  rec.record(snapAt(1001, { events: [{ type: 'down', id: YOU, by: 7, cause: 0, ms: 9000, lag: 0 }] }));
  rec.record(snapAt(1002, { events: [{ type: 'spawn', id: YOU, x: 0, y: 0, z: 0, yaw: 0, w0: 0, w1: 0, tac: 0 }] }));
  assert.equal(rec.getDown(), null, 'a new life');
});

test('a clip frozen out of the ring survives the frames recorded after it', () => {
  const rec = createRecorder();
  rec.setLocalId(YOU);
  for (let i = 0; i < 100; i++) rec.record(snapAt(i));
  const clip = createTrack(96);
  const t0 = 10_000 + 40 * (1000 / 30);
  const t1 = 10_000 + 80 * (1000 / 30);
  const n = clip.copyFrom(rec.ring, t0, t1);
  assert.equal(n, 42, 'the frames from t0 to t1, and one after');
  assert.equal(clip.timeAt(0), t0);
  for (let i = 100; i < 1000; i++) rec.record(snapAt(i));
  assert.ok(rec.ring.oldest() > t1, 'the ring has moved on');
  assert.equal(clip.rows[clip.rowOf(0, 5) + 2], 4);
  assert.equal(clip.size, 42);
  // Too long a span keeps its newest end.
  const short = createTrack(10);
  short.copyFrom(rec.ring, rec.ring.oldest(), rec.ring.newest());
  assert.equal(short.size, 10);
  assert.equal(short.timeAt(9), rec.ring.newest());
});

test('lastEvent and aliveBetween answer the clip rules\' questions', () => {
  const rec = createRecorder();
  rec.setLocalId(YOU);
  for (let i = 0; i < 60; i++) {
    const dead = i >= 20 && i < 30;
    rec.record(snapAt(i, {
      players: [row(5, i * 0.1, dead ? { flags: 0 } : {}), row(7, 0)],
      events: i === 12 ? [{ type: 'throw', id: 5, kind: 0, projId: 3 }] : [],
    }));
  }
  const throwAt = 10_000 + 12 * (1000 / 30);
  assert.equal(rec.lastEvent((e) => e.type === 'throw' && e.id === 5, 20_000)?.time, throwAt);
  assert.equal(rec.lastEvent((e) => e.type === 'throw' && e.id === 7, 20_000), null);
  assert.equal(rec.lastEvent((e) => e.type === 'throw', 20_000, throwAt), null, 'nothing after `since`');
  assert.equal(rec.aliveBetween(5, 10_000 + 21 * 33.4, 10_000 + 29 * 33.3), false);
  assert.equal(rec.aliveBetween(5, 10_000, 10_000 + 25 * 33.3), true);
  assert.equal(rec.aliveBetween(9, 10_000, 20_000), false);
});
