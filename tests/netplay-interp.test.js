// The snapshot buffer (CONTRACT 7.5): interpolation, the adaptive delay,
// bounded extrapolation when starved, and the death / respawn rules that keep
// RemotePlayerView.alive consistent with the event timeline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInterpolation, interpDelayTarget, SNAPSHOT_INTERVAL_MS } from '../client/src/game/interp.js';
import { PFLAG, INTERP_DELAY_MS, INTERP_DELAY_MAX_MS, MAX_EXTRAPOLATE_MS } from '../shared/constants.js';
import { WEAPON_IDS } from '../shared/weapons.js';

const ALIVE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const player = (id, x, extra = {}) => ({ id, flags: ALIVE, x, y: 0, z: 0, yaw: 0, pitch: 0, weapon: 0, health: 100, ...extra });
const snap = (tick, time, players, projectiles = []) => ({ tick, time, ack: 0, phase: 2, timeLeft: 0, teamScores: [0, 0], self: null, players, projectiles, smokes: [], events: [], scores: null });

function setup() {
  const roster = new Map([[2, { name: 'Rook', team: 2, isBot: false }], [3, { name: 'Vik', team: 1, isBot: true }]]);
  const interp = createInterpolation({ isEnemy: (id) => roster.get(id)?.team === 2, getPlayerInfo: (id) => roster.get(id) || null });
  return { interp, roster };
}

/** Player 2 walking along +x at 6 m/s: snapshots every 33.33 ms from t = 1000. */
function feed(interp, count, { from = 0, speed = 6, lag = 0 } = {}) {
  for (let i = from; i < from + count; i++) {
    const time = 1000 + i * SNAPSHOT_INTERVAL_MS;
    interp.push(snap(i * 2, time, [player(2, (speed * (time - 1000)) / 1000)]), lag >= 0 ? time + lag : 0);
  }
}

test('interp: linear position, shortest-arc yaw, finite-difference velocity, state of the older snapshot', () => {
  const { interp } = setup();
  interp.push(snap(2, 1000, [player(2, 0, { yaw: 3.1, pitch: 0.2, weapon: 1, health: 80 }), player(3, 5)]), 1005);
  interp.push(snap(4, 1040, [player(2, 0.4, { yaw: -3.1, pitch: 0.4, weapon: 2, health: 50, flags: ALIVE | PFLAG.CROUCHED })]), 1045);
  const views = interp.update(1010, 0.016);
  assert.deepEqual(views.map((x) => x.id), [2, 3], 'the row missing from the newer bracket snapshot is still drawn (PVS cull)');
  const v = views[0];
  assert.ok(Math.abs(v.x - 0.1) < 1e-9);
  assert.ok(Math.abs(v.vx - 10) < 1e-9, 'velocity is the difference of the two snapshots');
  // 3.1 -> -3.1 is 0.083 rad the short way round, not 6.2 rad back.
  assert.ok(Math.abs(v.yaw - (3.1 + (2 * Math.PI - 6.2) * 0.25)) < 1e-9);
  assert.ok(Math.abs(v.pitch - 0.25) < 1e-9);
  assert.equal(v.flags, ALIVE, 'flags come from the older snapshot');
  assert.equal(v.weaponId, WEAPON_IDS[1]);
  assert.equal(v.health, 80);
  assert.equal(v.name, 'Rook');
  assert.equal(v.enemy, true);
  assert.equal(v.alive, true);
  assert.equal(interp.get(2), v);
  assert.equal(interp.get(3).x, 5, 'held at the last pose that had it');
  assert.equal(interp.bracket.a.time, 1000);
  assert.equal(interp.bracket.b.time, 1040);
  assert.ok(Math.abs(interp.bracket.t - 0.25) < 1e-9);
});

test('interp: before the clock is synced the newest snapshot is drawn as it is', () => {
  const { interp } = setup();
  feed(interp, 3, { lag: -1 });
  const v = interp.update(0, 0.016)[0];
  assert.ok(Math.abs(v.x - 0.4) < 1e-6);
  assert.equal(interp.getDelay(), INTERP_DELAY_MS);
  assert.equal(interp.stats.starves, 0);
});

test('interpDelay: target = clamp(downLag + 2 intervals), moved by at most 50 ms per second', () => {
  assert.equal(interpDelayTarget(5), INTERP_DELAY_MS, 'a LAN stays at the minimum');
  assert.ok(Math.abs(interpDelayTarget(100) - (100 + 2 * SNAPSHOT_INTERVAL_MS)) < 1e-9, '200 ms RTT settles near 170 ms');
  assert.equal(interpDelayTarget(400), INTERP_DELAY_MAX_MS);
  assert.ok(interpDelayTarget(100, 40) > interpDelayTarget(100, 0), 'heavy arrival jitter widens the delay');
  assert.equal(interpDelayTarget(100, 10), interpDelayTarget(100, 0), 'jitter the two-interval margin already covers does not');

  const { interp } = setup();
  assert.equal(interp.getDelay(), INTERP_DELAY_MS, 'starts at the minimum');
  feed(interp, 60, { lag: 20 });
  assert.equal(interp.getDelay(), INTERP_DELAY_MS, 'and stays there on a good link');
  // The link gets slower mid-match: the estimate follows within about a second, the delay at 50 ms per second.
  feed(interp, 150, { from: 60, lag: 100 });
  assert.ok(Math.abs(interp.getDownLag() - 100) < 1);
  interp.updateDelay(0.5);
  assert.ok(Math.abs(interp.getDelay() - 125) < 1e-9, 'half a second moves it 25 ms');
  for (let i = 0; i < 120; i++) interp.updateDelay(1 / 60);
  assert.ok(Math.abs(interp.getDelay() - (100 + 2 * SNAPSHOT_INTERVAL_MS)) < 1, 'and it settles on the target');
  // The lag disappears: the delay comes back down just as gently.
  feed(interp, 300, { from: 210, lag: 3 });
  const before = interp.getDelay();
  interp.updateDelay(0.1);
  assert.ok(before - interp.getDelay() <= 5 + 1e-9);
  for (let i = 0; i < 300; i++) interp.updateDelay(1 / 60);
  assert.equal(interp.getDelay(), INTERP_DELAY_MS);
});

test('interpDelay: the first measurement of a match sets the delay at once; starving speeds the catch-up', () => {
  const { interp } = setup();
  feed(interp, 1, { lag: 100 });
  assert.ok(Math.abs(interp.getDelay() - (100 + 2 * SNAPSHOT_INTERVAL_MS)) < 1e-9, 'a 200 ms link never begins a match starved');
  interp.reset();
  assert.equal(interp.getDelay(), INTERP_DELAY_MS);
  // Good link, then every snapshot suddenly arrives 150 ms late: the render time runs past the data.
  feed(interp, 30, { lag: 5 });
  feed(interp, 30, { from: 30, lag: 150 });
  const newest = 1000 + 59 * SNAPSHOT_INTERVAL_MS;
  interp.update(newest + 40, 0.016);
  assert.equal(interp.stats.starves, 1);
  const d0 = interp.getDelay();
  interp.updateDelay(0.1);
  assert.ok(Math.abs(interp.getDelay() - d0 - 15) < 1e-9, 'while starved the delay grows at 150 ms per second');
});

test('interpDelay: the seed is the lowest of the first lags, and is taken afresh when the loading screen goes', () => {
  // The first snapshot of a match is stamped while the page starts to build the world: 207 ms "late" on a LAN.
  const { interp } = setup();
  const at = (i) => 1000 + i * SNAPSHOT_INTERVAL_MS;
  const push = (i, lag) => interp.push(snap(i * 2, at(i), [player(2, i * 0.2)]), at(i) + lag);
  push(0, 207);
  assert.equal(interp.getDelay(), interpDelayTarget(207), 'one sample is all there is: believed for the moment');
  [175, 133, 41, 17, 9, 6].forEach((lag, k) => push(k + 1, lag));
  assert.equal(interp.getDownLag(), 6, 'a stall can only make a snapshot late: the lowest lag is the link');
  assert.equal(interp.getDelay(), INTERP_DELAY_MS, 'the match begins at the LAN delay, not 200 ms in the past');
  // Loading goes on and every arrival is late by a slice of the build; the smoothed estimate drifts up.
  for (let i = 7; i < 60; i++) push(i, i % 3 === 0 ? 4 : 60 + (i % 5) * 20);
  assert.ok(interp.getDownLag() > 40, `drifted to ${interp.getDownLag()}`);
  for (let i = 0; i < 60; i++) interp.updateDelay(1 / 60);
  assert.ok(interp.getDelay() > INTERP_DELAY_MS + 10);
  // The loading screen goes: start again from what the link shows.
  interp.settle();
  assert.equal(interp.getDownLag(), 4);
  assert.equal(interp.getJitter(), 0);
  assert.equal(interp.getDelay(), INTERP_DELAY_MS);
  // On a slow link the same rule lands on the slow link's delay.
  interp.reset();
  for (let i = 0; i < 12; i++) push(i, 100 + (i === 0 ? 150 : i % 4));
  interp.settle();
  assert.ok(Math.abs(interp.getDelay() - (100 + 2 * SNAPSHOT_INTERVAL_MS)) < 1e-9);
  // Nothing measured yet: nothing to settle on.
  interp.reset();
  interp.settle();
  assert.equal(interp.getDelay(), INTERP_DELAY_MS);
});

test('interpDelay: downLag is smoothed over about a second and one late snapshot barely moves it', () => {
  const { interp } = setup();
  feed(interp, 30, { lag: 20 });
  interp.push(snap(200, 1000 + 30 * SNAPSHOT_INTERVAL_MS, [player(2, 6)]), 1000 + 30 * SNAPSHOT_INTERVAL_MS + 220);
  assert.ok(interp.getDownLag() < 30, `one 220 ms straggler moved the estimate to ${interp.getDownLag()}`);
  assert.ok(interp.getJitter() > 0);
  assert.equal(interp.stats.late, 1, 'it arrived too late for the current delay');
});

test('remote lean: interpolated between snapshots, held while starved, 0 for a new player', () => {
  const { interp } = setup();
  interp.push(snap(2, 1000, [player(2, 0, { lean: 0.2 })]), 1005);
  interp.push(snap(4, 1040, [player(2, 0, { lean: 0.8 })]), 1045);
  let v = interp.update(1020, 0.016)[0];
  assert.ok(Math.abs(v.lean - 0.5) < 1e-9, `halfway: ${v.lean}`);
  v = interp.update(1300, 0.016)[0];
  assert.equal(v.lean, 0.8, 'past the newest snapshot it holds');
  // A player first seen has lean 0 until its first row says otherwise.
  const fresh = setup().interp;
  fresh.push(snap(2, 1000, [player(2, 0)]), 1005);
  fresh.push(snap(4, 1040, [player(2, 0)]), 1045);
  assert.equal(fresh.update(1020, 0.016)[0].lean, 0);
});

test('interp: starved, it coasts for MAX_EXTRAPOLATE_MS, then holds, and eases back onto real data', () => {
  const { interp } = setup();
  feed(interp, 6); // newest at t = 1166.67, x = 1.0
  const last = 1000 + 5 * SNAPSHOT_INTERVAL_MS;
  let v = interp.update(last - 10, 0.016)[0];
  assert.ok(Math.abs(v.x - 6 * ((last - 10 - 1000) / 1000)) < 1e-9);
  assert.equal(interp.stats.starves, 0);
  v = interp.update(last + 50, 0.016)[0];
  assert.ok(Math.abs(v.x - (1 + 6 * 0.05)) < 1e-9, 'extrapolated along the last velocity');
  assert.ok(Math.abs(v.vx - 6) < 1e-9);
  v = interp.update(last + 300, 0.016)[0];
  assert.ok(Math.abs(v.x - (1 + (6 * MAX_EXTRAPOLATE_MS) / 1000)) < 1e-9, 'never further than MAX_EXTRAPOLATE_MS ahead');
  assert.equal(v.vx, 0, 'held');
  assert.deepEqual([interp.stats.starves, interp.stats.starvedFrames, interp.stats.heldFrames], [1, 1, 1]);
  // Data returns, and the player had actually stopped at x = 1.0: no jump back, the difference bleeds away.
  const heldX = v.x;
  for (let i = 6; i < 40; i++) interp.push(snap(i * 2, 1000 + i * SNAPSHOT_INTERVAL_MS, [player(2, 1)]), 0);
  let t = last + 310;
  v = interp.update(t, 0.01)[0];
  assert.ok(Math.abs(v.x - heldX) < 1e-9, 'first frame back on data is drawn where the guess was');
  let prevX = v.x;
  for (let i = 0; i < 100; i++) {
    t += 5;
    v = interp.update(t, 0.005)[0];
    assert.ok(v.x <= prevX + 1e-9 && prevX - v.x < 0.05, 'it slides, a few centimetres per frame at most');
    prevX = v.x;
  }
  assert.ok(Math.abs(v.x - 1) < 0.02, 'and ends on the real position');
  assert.equal(interp.stats.starves, 1);
});

test('interp: a kill freezes the view and hides it at once, whatever the delayed snapshots say', () => {
  const { interp } = setup();
  feed(interp, 6);
  const t = 1000 + 3.5 * SNAPSHOT_INTERVAL_MS;
  let v = interp.update(t, 0.016)[0];
  const x = v.x;
  assert.equal(v.alive, true);
  interp.markDead(2); // the kill event of the newest snapshot was just drained
  assert.equal(v.alive, false, 'already false when PLAYER_DIED is emitted');
  assert.equal(v.flags & PFLAG.ALIVE, 0);
  for (let i = 1; i <= 5; i++) {
    v = interp.update(t + i * 16, 0.016)[0];
    assert.equal(v.alive, false);
    assert.equal(v.x, x, 'frozen at its last rendered pose');
    assert.equal(v.vx, 0);
  }
  assert.equal(interp.get(2), v, 'still listed: the corpse needs its pose');
});

test('interp: a respawn appears only when the render time reaches it, at the spawn, never sliding from the corpse', () => {
  const { interp } = setup();
  feed(interp, 4); // alive, walking
  let v = interp.update(1000 + 2.5 * SNAPSHOT_INTERVAL_MS, 0.016)[0];
  interp.markDead(2);
  const corpseX = v.x;
  // Dead body in the snapshots for a while, then the spawn 40 m away.
  for (let i = 4; i < 10; i++) interp.push(snap(i * 2, 1000 + i * SNAPSHOT_INTERVAL_MS, [player(2, 0.6, { flags: 0, health: 0 })]), 0);
  const spawnTime = 1000 + 10 * SNAPSHOT_INTERVAL_MS;
  interp.push(snap(20, spawnTime, [player(2, 40, { yaw: 1.5 })]), 0);
  interp.markSpawn(2, spawnTime, 40, 0, 0);
  for (let i = 11; i < 16; i++) interp.push(snap(i * 2, 1000 + i * SNAPSHOT_INTERVAL_MS, [player(2, 40 + (i - 10) * 0.2, { yaw: 1.5 })]), 0);
  // Render times before the spawn: still the corpse.
  for (const t of [spawnTime - 150, spawnTime - 40, spawnTime - 1]) {
    v = interp.update(t, 0.016)[0];
    assert.equal(v.alive, false, `hidden at ${t - spawnTime} ms`);
    assert.equal(v.x, corpseX);
  }
  // From the spawn on: alive, at the spawn, moving only between snapshots after it.
  v = interp.update(spawnTime, 0.016)[0];
  assert.equal(v.alive, true);
  assert.equal(v.x, 40);
  assert.equal(v.yaw, 1.5);
  v = interp.update(spawnTime + SNAPSHOT_INTERVAL_MS * 1.5, 0.016)[0];
  assert.ok(Math.abs(v.x - 40.3) < 1e-9);
  assert.ok(v.x >= 40, 'no frame between the corpse and the spawn');
});

test('interp: a spawn on the spot of a living player is a re-equip and never hides them', () => {
  const { interp } = setup();
  feed(interp, 6, { speed: 0 });
  let v = interp.update(1000 + 3 * SNAPSHOT_INTERVAL_MS, 0.016)[0];
  assert.equal(v.alive, true);
  interp.markSpawn(2, 1000 + 5 * SNAPSHOT_INTERVAL_MS, 0.2, 0, 0);
  v = interp.update(1000 + 3.5 * SNAPSHOT_INTERVAL_MS, 0.016)[0];
  assert.equal(v.alive, true, 'pre-round loadout change: the soldier stays visible');
  // A spawn somewhere else is a real respawn even without a kill having been seen.
  interp.markSpawn(2, 1000 + 5 * SNAPSHOT_INTERVAL_MS, 30, 0, 0);
  v = interp.update(1000 + 4 * SNAPSHOT_INTERVAL_MS, 0.016)[0];
  assert.equal(v.alive, false);
});

test('interp: a first spawn hides the newcomer until the render time reaches it; leavers are forgotten', () => {
  const { interp, roster } = setup();
  feed(interp, 4);
  const joinTime = 1000 + 4 * SNAPSHOT_INTERVAL_MS;
  roster.set(4, { name: 'Late', team: 2, isBot: false });
  interp.markSpawn(4, joinTime, 9, 0, 0);
  interp.push(snap(8, joinTime, [player(2, 0.8), player(4, 9)]), 0);
  interp.push(snap(10, joinTime + SNAPSHOT_INTERVAL_MS, [player(2, 1), player(4, 9)]), 0);
  let views = interp.update(joinTime - 50, 0.016);
  assert.deepEqual(views.map((v) => v.id), [2], 'not drawn before it existed');
  views = interp.update(joinTime + 10, 0.016);
  assert.deepEqual(views.map((v) => [v.id, v.alive]), [[2, true], [4, true]]);
  assert.equal(views[1].name, 'Late');
  interp.push(snap(12, joinTime + 2 * SNAPSHOT_INTERVAL_MS, [player(4, 9)]), 0);
  views = interp.update(joinTime + 20, 0.016);
  assert.deepEqual(views.map((v) => v.id), [2, 4], 'still drawn: the render bracket has player 2');
  views = interp.update(joinTime + 2 * SNAPSHOT_INTERVAL_MS, 0.016);
  assert.deepEqual(views.map((v) => v.id), [4], 'player 2 left the match');
  assert.equal(interp.get(2), null);
  interp.reset();
  assert.equal(interp.update(joinTime, 0.016).length, 0);
  assert.equal(interp.size(), 0);
});

test('interp (PVS): a row culled from the newer bracket snapshot is drawn until the render time reaches it', () => {
  const { interp } = setup();
  // The server omits player 3 from the snapshot at 1040 (a wall between) but keeps player 2.
  interp.push(snap(2, 1000, [player(2, 0), player(3, 5)]), 1005);
  interp.push(snap(4, 1040, [player(2, 0.24)]), 1045);
  // Inside the bracket the culled row is still drawn: held at the last pose that had it.
  let views = interp.update(1020, 0.016);
  assert.deepEqual(views.map((v) => v.id), [2, 3], 'the render bracket still has the row');
  assert.equal(views[1].x, 5, 'held where the snapshot that had it put it, no trail across the gap');
  assert.equal(views[1].alive, true);
  assert.equal(interp.get(3), views[1]);
  // The render time reaches the snapshot that omitted it: now it goes.
  views = interp.update(1040, 0.016);
  assert.deepEqual(views.map((v) => v.id), [2]);
  assert.equal(interp.get(3), null, 'forgotten with the row');
  // Re-entry interpolates from the new sample.
  interp.push(snap(6, 1080, [player(2, 0.48), player(3, 9)]), 1085);
  interp.push(snap(8, 1120, [player(2, 0.72), player(3, 9.24)]), 1125);
  views = interp.update(1100, 0.016);
  assert.deepEqual(views.map((v) => v.id), [2, 3]);
  assert.ok(Math.abs(views[1].x - 9.12) < 1e-9, `from the new row, not the old one: ${views[1].x}`);
});

test('interp (revive): the channel owner is marked reviving; an enemy beside a downed enemy is inferred, a distant one is not', () => {
  const { interp, roster } = setup();
  roster.set(4, { name: 'Mate', team: 1, isBot: false });
  roster.set(5, { name: 'DownFoe', team: 2, isBot: false });
  roster.set(6, { name: 'FarFoe', team: 2, isBot: false });
  const downed = ALIVE | PFLAG.DOWNED;
  const players = () => [
    player(2, 11),
    player(3, 0, { flags: downed }),
    player(4, 1),
    player(5, 10, { flags: downed }),
    player(6, 13),
  ];
  const s0 = snap(2, 1000, players());
  s0.revives = [{ id: 3, by: 2, bleedEndsAt: 16000, reviveBy: 4, reviveMs: 1000, blocked: false }];
  const s1 = snap(4, 1040, players());
  s1.revives = [{ id: 3, by: 2, bleedEndsAt: 16000, reviveBy: 4, reviveMs: 1040, blocked: false }];
  interp.push(s0, 1005);
  interp.push(s1, 1045);
  const byId = new Map(interp.update(1020, 0.016).map((v) => [v.id, v]));
  assert.equal(byId.get(4).reviving, true, 'the own-team channel owner from SNAP_REVIVES');
  assert.equal(byId.get(3).reviving, false, 'the downed player is not its own reviver');
  assert.equal(byId.get(2).reviving, true, 'an enemy in channel radius of a downed enemy reads as reviving');
  assert.equal(byId.get(6).reviving, false, 'a same-team player outside the radius does not');
  assert.equal(byId.get(5).reviving, false, 'nor does the downed enemy');
});

test('interp (hitbox-sync): flagsAge is how far the drawn moment is past the snapshot the flags came from, flagsNext the next snapshot\'s flags', () => {
  const CROUCHED = ALIVE | PFLAG.CROUCHED;
  const { interp } = setup();
  interp.push(snap(2, 1000, [player(2, 0)]), 1005);
  interp.push(snap(4, 1040, [player(2, 0.4, { flags: CROUCHED })]), 1045);
  let v = interp.update(1010, 0.016)[0];
  assert.equal(v.flags, ALIVE, 'flags of the older snapshot');
  assert.ok(Math.abs(v.flagsAge - 0.01) < 1e-9, `flagsAge ${v.flagsAge}`);
  assert.equal(v.flagsNext, CROUCHED, 'the next snapshot shows the crouch');
  v = interp.update(1039, 0.016)[0];
  assert.ok(Math.abs(v.flagsAge - 0.039) < 1e-9);
  // past the newest snapshot: its own flags, nothing next
  v = interp.update(1050, 0.016)[0];
  assert.equal(v.flags, CROUCHED);
  assert.equal(v.flagsNext, CROUCHED);
  assert.ok(Math.abs(v.flagsAge - 0.01) < 1e-9, `flagsAge ${v.flagsAge}`);
});

test('interp (hitbox-sync): a player first seen in the newer snapshot of the pair takes its flags with no age and nothing next', () => {
  const { interp } = setup();
  interp.push(snap(2, 1000, [player(3, 5)]), 1005);
  interp.push(snap(4, 1040, [player(2, 0.4, { flags: ALIVE | PFLAG.CROUCHED }), player(3, 5)]), 1045);
  const v = interp.update(1010, 0.016).find((x) => x.id === 2);
  assert.ok(v, 'drawn from the newer snapshot');
  assert.equal(v.flags, ALIVE | PFLAG.CROUCHED);
  assert.equal(v.flagsAge, 0, 'the drawn moment is before that snapshot: no age');
  assert.equal(v.flagsNext, v.flags);
});
