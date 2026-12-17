// Kill bookkeeping: assists, every medal, the Recon Sweep, regeneration,
// respawns, falls and the kill plane. Kills are fabricated with applyDamage on
// a live in-process match, so nothing here depends on aiming or collision.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  PHASE, TEAM, ZONE, MEDAL, SCORE, PREROUND_MS, RESPAWN_DELAY, SPAWN_PROTECTION, HEALTH_MAX, REGEN_DELAY, ASSIST_WINDOW,
  MULTIKILL_WINDOW, SWEEP_DURATION, KILL_PLANE_MARGIN,
} from '../shared/constants.js';
import { WEAPONS, EQUIPMENT, CAUSE_IDS } from '../shared/weapons.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live match with spawn protection run out. */
function live(opts) {
  const h = createHarness(opts);
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0 });
}

/** Events emitted while `fn` runs. */
function capture(match, fn) {
  const start = match.events.length;
  fn();
  return match.events.slice(start);
}

test('assists: 30 damage inside the window earns one, less or older does not', () => {
  const h = live({ humans: 4, settings: { mode: 'ffa' } });
  const [a, b, c, d] = h.clients;
  const match = h.match;
  const victim = h.player(a);
  const killer = h.player(b);
  const helper = h.player(c);
  const weak = h.player(d);
  const v = victim.state;
  const hurt = (who, amount) => applyDamage(match, victim, who.id, amount, 'kr7', ZONE.TORSO, v.x, v.y + 1, v.z, v.x + 5, v.y + 1.6, v.z);
  hurt(helper, 18);
  hurt(weak, 29);
  hurt(helper, 14);
  for (const x of h.clients) x.events.length = 0;
  hurt(killer, 60);
  h.run(0.1);
  const kill = a.events.find((e) => e.type === 'kill');
  assert.deepEqual(kill.assists, [helper.id], 'two hits adding up to 32 count, 29 does not');
  assert.equal(helper.score.assists, 1);
  assert.equal(helper.score.score, SCORE.ASSIST);
  assert.equal(weak.score.assists, 0);
  assert.equal(killer.score.assists, 0, 'the killer gets the kill, not an assist');
  // The board's score column is the mode's own score: in Free-For-All that is the rounds won (6.8),
  // so the row shows the assist in its own column and the rounds in the score one.
  assert.ok(a.scores.some((r) => r.id === helper.id && r.assists === 1), 'the scoreboard shows it');

  // Damage older than the window is forgotten; so is damage from before the last death.
  h.run(RESPAWN_DELAY + SPAWN_PROTECTION + 0.5);
  hurt(helper, 45);
  h.run(ASSIST_WINDOW + 0.5);
  assert.equal(victim.state.health, HEALTH_MAX, 'and the victim has regenerated');
  for (const x of h.clients) x.events.length = 0;
  hurt(killer, 200);
  h.run(0.1);
  assert.deepEqual(a.events.find((e) => e.type === 'kill').assists, []);
  assert.equal(helper.score.assists, 1);
});

test('medals: first blood, double, triple, quad kill and massacre, revenge, longshot, streaks', () => {
  const h = live({ humans: 12, settings: { mode: 'ffa', scoreLimit: 15 } });
  const match = h.match;
  const players = h.clients.map((c) => h.player(c));
  const [k, r] = players;
  const victims = players.slice(2);
  const kills = [];
  const kill = (killer, victim, cause = 'kr7', zone = ZONE.TORSO) => {
    victim.state.alive = true;
    victim.state.health = HEALTH_MAX;
    victim.state.spawnProt = 0;
    const ev = capture(match, () => applyDamage(match, victim, killer.id, 300, cause, zone, 0, 1, 0, killer.state.x, killer.state.y + 1.6, killer.state.z));
    const out = ev.find((e) => e.type === 'kill');
    kills.push(out);
    return out;
  };
  const has = (ev, bit) => (ev.medals & bit) !== 0;
  for (const p of players) place(p, p.state.x, p.state.y, p.state.z);

  const first = kill(k, victims[0]);
  assert.ok(has(first, MEDAL.FIRST_BLOOD));
  assert.equal(first.streak, 1);
  const second = kill(k, victims[1]);
  assert.ok(has(second, MEDAL.DOUBLE_KILL) && !has(second, MEDAL.FIRST_BLOOD), 'first blood only once per match');
  const third = kill(k, victims[2]);
  assert.ok(has(third, MEDAL.TRIPLE_KILL) && !has(third, MEDAL.DOUBLE_KILL));
  const fourth = kill(k, victims[3]);
  assert.ok(has(fourth, MEDAL.QUAD_KILL) && !has(fourth, MEDAL.DOUBLE_KILL) && !has(fourth, MEDAL.TRIPLE_KILL), 'after a triple the chain goes on');
  const fifth = kill(k, victims[4]);
  assert.ok(has(fifth, MEDAL.MASSACRE) && !has(fifth, MEDAL.DOUBLE_KILL));
  assert.equal(fifth.streak, 5, 'five kills without dying: the streak names the step (UNSTOPPABLE)');

  // Outside the multikill window nothing chains.
  match.time += MULTIKILL_WINDOW * 1000 + 100;
  const sixth = kill(k, victims[5]);
  assert.equal(sixth.medals & (MEDAL.DOUBLE_KILL | MEDAL.TRIPLE_KILL), 0);
  for (let i = 6; i < 9; i++) {
    match.time += MULTIKILL_WINDOW * 1000 + 100;
    kill(k, victims[i]);
  }
  match.time += MULTIKILL_WINDOW * 1000 + 100;
  const tenth = kill(k, victims[9]);
  assert.equal(tenth.streak, 10);
  assert.equal(k.bestStreak, 10);

  // Revenge: r is killed by k, then kills k.
  match.time += 10000;
  kill(k, r);
  assert.equal(r.lastKilledBy, k.id);
  const revenge = kill(r, k);
  assert.ok(has(revenge, MEDAL.REVENGE));
  assert.equal(k.score.streak, 0, 'dying ends the streak');
  assert.equal(k.bestStreak, 11);
  const again = kill(r, k);
  assert.ok(!has(again, MEDAL.REVENGE), 'revenge is taken once');

  // Longshot: beyond 40 m (a sniper's own range is far longer), with a gun only.
  match.time += 10000;
  place(r, 0, 0, 0);
  place(victims[0], 46, 0, 0);
  const far = kill(r, victims[0], 'longbow', ZONE.HEAD);
  assert.ok(has(far, MEDAL.LONGSHOT) && has(far, MEDAL.HEADSHOT));
  assert.ok(Math.abs(far.dist - 46) < 0.01);
  match.time += 10000;
  place(victims[1], 39, 0, 0);
  assert.ok(!has(kill(r, victims[1], 'longbow'), MEDAL.LONGSHOT), '39 m is not a longshot');
  match.time += 10000;
  place(victims[2], 60, 0, 0);
  assert.ok(!has(kill(r, victims[2], 'frag', ZONE.NONE), MEDAL.LONGSHOT), 'a grenade is never a longshot');
  assert.equal(r.headshots, 1);
});

test('Recon Sweep: every third kill of a streak, for the team in TDM and the player in FFA', () => {
  const h = live({ humans: 4 });
  const [a, b, c] = h.clients;
  const match = h.match;
  const killer = h.player(a);
  const victim = h.player(b);
  const streaks = [];
  const kill = () => {
    victim.state.alive = true;
    victim.state.downed = false;
    victim.state.health = HEALTH_MAX;
    victim.state.spawnProt = 0;
    victim.bleedAt = 0;
    victim.revivedThisLife = false;
    const ev = capture(match, () => {
      applyDamage(match, victim, killer.id, 300, 'kr7', ZONE.TORSO, 0, 1, 0, 1, 1.6, 1);
      // Revive (34): a torso drop in TDM leaves them on their knees; finish them.
      if (victim.state.downed) applyDamage(match, victim, killer.id, 300, 'kr7', ZONE.TORSO, 0, 1, 0, 1, 1.6, 1);
    });
    for (const e of ev) if (e.type === 'streak') streaks.push(e);
  };
  kill();
  kill();
  assert.equal(streaks.length, 0);
  assert.deepEqual(match.sweeps, []);
  const before = match.time;
  kill();
  assert.equal(streaks.length, 1);
  assert.deepEqual({ id: streaks[0].id, count: streaks[0].count, team: streaks[0].team }, { id: killer.id, count: 3, team: TEAM.ALPHA });
  assert.equal(streaks[0].sweepUntil, Math.round(before + SWEEP_DURATION * 1000));
  assert.equal(match.sweeps.length, 1);
  assert.deepEqual(match.getInfo().sweeps, [{ team: TEAM.ALPHA, id: killer.id, until: streaks[0].sweepUntil }], 'a late joiner learns about the running sweep');
  kill();
  kill();
  kill();
  assert.equal(streaks.length, 2, 'the sixth kill renews it');
  assert.equal(match.sweeps.length, 1, 'one sweep per team, extended');
  assert.equal(match.sweeps[0].until, streaks[1].sweepUntil);
  h.run(SWEEP_DURATION - 1);
  assert.equal(match.sweeps.length, 1, 'still running a second before the end');
  h.run(1.5);
  assert.deepEqual(match.sweeps, [], 'and it runs out');
  assert.deepEqual(c.events.filter((e) => e.type === 'streak').length, 2, 'clients get the streak events');

  const f = live({ humans: 3, settings: { mode: 'ffa' } });
  const fk = f.player(f.clients[0]);
  const fv = f.player(f.clients[1]);
  let got = null;
  for (let i = 0; i < 3; i++) {
    fv.state.alive = true;
    fv.state.health = HEALTH_MAX;
    fv.state.spawnProt = 0;
    const ev = capture(f.match, () => applyDamage(f.match, fv, fk.id, 300, 'p9', ZONE.TORSO, 0, 1, 0, 1, 1.6, 1));
    got = ev.find((e) => e.type === 'streak') || got;
  }
  assert.ok(got);
  assert.equal(got.team, 0, 'FFA: only the player benefits');
  assert.equal(got.id, fk.id);
});

test('respawn after four seconds with protection, health regenerates, falls and the kill plane give nobody a kill', () => {
  // A still bot sits on BRAVO: the fall must not wipe the side, or the round would end and the
  // break would bring the victim back before its own respawn (6.8).
  const h = live({ humans: 2, settings: { botCount: 1 } });
  const [a, b] = h.clients;
  const match = h.match;
  const pa = h.player(a);
  const pb = h.player(b);
  // Damage, then regeneration after REGEN_DELAY.
  applyDamage(match, pb, pa.id, 60, 'kr7', ZONE.TORSO, 0, 1, 0, 1, 1.6, 1);
  h.run(REGEN_DELAY - 0.5);
  assert.equal(b.self.health, 40, 'no regeneration yet');
  h.run(1.5);
  assert.ok(b.self.health > 55 && b.self.health < HEALTH_MAX, `regenerating (${b.self.health})`);
  h.run(3);
  assert.equal(b.self.health, HEALTH_MAX);

  // The kill plane.
  b.events.length = 0;
  pb.state.y = match.mapDef.bounds.min[1] - KILL_PLANE_MARGIN - 1;
  h.run(0.1);
  const kill = b.events.find((e) => e.type === 'kill');
  assert.ok(kill);
  assert.equal(kill.killer, 0);
  assert.equal(CAUSE_IDS[kill.cause], 'world');
  assert.deepEqual([kill.dx, kill.dz], [0, 0]);
  assert.equal(pa.score.kills, 0);
  assert.deepEqual(match.teamScores, [0, 0]);
  const hit = b.events.find((e) => e.type === 'hit');
  assert.equal(hit.attacker, 0);
  assert.equal(b.self.alive, false);

  // Respawn: after RESPAWN_DELAY, protected, full kit.
  h.run(RESPAWN_DELAY - 0.3);
  assert.equal(b.self.alive, false);
  h.run(0.5);
  assert.equal(b.self.alive, true);
  assert.equal(b.self.health, HEALTH_MAX);
  assert.ok(b.self.spawnProt > 0);
  assert.equal(b.self.ammo[0], WEAPONS[b.self.weapons[0]].magSize);
  assert.equal(b.self.lethalCount, EQUIPMENT.frag.count);
  const spawn = b.events.filter((e) => e.type === 'spawn').pop();
  assert.equal(spawn.id, pb.id);
  assert.ok(Math.abs(spawn.x - b.self.x) < 0.02 && Math.abs(spawn.z - b.self.z) < 0.02);
  // While protected nothing but the world can hurt: the hit is absorbed whole (PROTOCOL 43) —
  // no damage, and the shooter still gets the notice as one absorbed hit event and nothing else.
  match.events.length = 0;
  applyDamage(match, pb, pa.id, 80, 'kr7', ZONE.TORSO, 0, 1, 0, 1, 1.6, 1);
  assert.equal(pb.state.health, HEALTH_MAX);
  const absorbed = match.events.filter((e) => e.type === 'hit');
  assert.equal(absorbed.length, 1, 'exactly the absorbed notice, no damaging hit');
  assert.deepEqual(
    [absorbed[0].victim, absorbed[0].attacker, absorbed[0].dmg, absorbed[0].absorbed, absorbed[0].fatal],
    [pb.id, pa.id, 0, true, false],
    'dmg 0, absorbed, not fatal',
  );
  applyDamage(match, pb, 0, 30, 'fall', ZONE.NONE, 0, 0, 0, 0, 0, 0);
  assert.equal(pb.state.health, HEALTH_MAX - 30, 'a fall ignores spawn protection');
  h.run(SPAWN_PROTECTION + 0.2);
  assert.equal(b.self.spawnProt, 0);
});
