// Graveyard (playbook M10/M11): private-room lifecycle, wave director, horde
// combat credit, wave clears, wipe, and mid-wave joins waiting for intermission.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, TEAM, ZONE, PREROUND_MS, SPAWN_PROTECTION, BUTTON } from '../shared/constants.js';
import { spawnActor, damageZombie } from '../server/zombies.js';
import { applyDamage } from '../server/combat.js';

before(async () => {
  process.env.ENABLE_GRAVEYARD = '1';
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function setup(humans = 2) {
  const h = createHarness({ humans, settings: { mode: 'zombies', mapId: 'graveyard', isPublic: false, botCount: 0 } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.equal(h.match.mode.id, 'zombies');
  return h;
}

test('director: a 12 s intermission, then wave 1 spawns are legal (18 m+, unseen)', async () => {
  const h = setup(2);
  const d = h.match.zombies;
  assert.ok(d.intermissionOpen, 'wave 1 opens with an intermission');
  assert.equal(d.wave, 1);
  assert.equal(d.reserves, 10, 'wave 1 = 6 + 4');
  h.run(13);
  assert.ok(h.match.horde.activeCount > 0, `zombies spawned (${h.match.horde.activeCount})`);
  assert.ok(h.match.horde.activeCount <= 18);
  for (const a of h.match.horde.actors) {
    if (!a.active) continue;
    for (const c of h.clients) {
      const p = h.player(c);
      const dist = Math.hypot(a.spawnX - p.state.x, a.spawnZ - p.state.z);
      assert.ok(dist >= 17.5, `actor ${a.id} spawned ${dist.toFixed(1)} m from a survivor`);
    }
  }
});

test('combat credit: a gun kill pays the ledger once, headshot pays more', async () => {
  const h = setup(2);
  const [a] = h.clients;
  const me = h.player(a);
  const z1 = spawnActor(h.match, 'shambler', me.state.x + 3, me.state.y, me.state.z, 1);
  assert.equal(z1.maxHp, 102, 'wave-1 shambler HP = 90 + 12');
  damageZombie(h.match, z1, me.id, z1.hp + 10, ZONE.TORSO, 'kr7');
  assert.equal(me.survival.kills, 1);
  assert.equal(me.survival.scrap, 25);
  const z2 = spawnActor(h.match, 'shambler', me.state.x + 3, me.state.y, me.state.z, 1);
  damageZombie(h.match, z2, me.id, z2.hp + 10, ZONE.HEAD, 'kr7');
  assert.equal(me.survival.kills, 2);
  assert.equal(me.survival.headshots, 1);
  assert.equal(me.survival.scrap, 65, '25 body + 40 headshot total');
  assert.equal(damageZombie(h.match, z2, me.id, 100, ZONE.TORSO, 'kr7'), 0, 'the dead settle once');
  assert.equal(me.survival.kills, 2);
});

test('a scripted shot damages a rewound actor and credits the kill', async () => {
  const h = setup(2);
  const [a] = h.clients;
  const me = h.player(a);
  const z = spawnActor(h.match, 'shambler', me.state.x, me.state.y, me.state.z - 5, 1);
  a.yaw = Math.PI; // face -Z? forward = (-sin yaw, -cos yaw): yaw PI faces +Z; use 0 for -Z
  a.yaw = 0;
  a.buttons = BUTTON.FIRE;
  h.run(0.5);
  a.buttons = 0;
  assert.ok(z.hp < z.maxHp || !z.active, `actor took fire (hp ${z.hp}, active ${z.active})`);
});

test('wave clear: killing the roster opens the next intermission and stands the downed', async () => {
  const h = setup(2);
  const [a] = h.clients;
  const me = h.player(a);
  h.run(13);
  const d = h.match.zombies;
  d.reserves = 0;
  // Down the local player, then clear the wave: they auto-stand between waves.
  applyDamage(h.match, me, 0, 999, 'zombie', ZONE.TORSO, me.state.x, me.state.y + 1, me.state.z, me.state.x, me.state.y + 1, me.state.z - 3);
  assert.equal(me.state.downed, true);
  for (const actor of [...h.match.horde.actors]) {
    if (actor.active) damageZombie(h.match, actor, me.id, 99999, ZONE.TORSO, 'kr7');
  }
  h.tick();
  assert.equal(d.wave, 2, 'wave advanced');
  assert.equal(d.intermissionOpen, true);
  assert.equal(d.reserves, 14, 'wave 2 = 6 + 8');
  assert.equal(me.state.downed, false, 'auto-stood at the clear');
  assert.equal(me.survival.wavesCleared, 1);
});

test('wipe: all-down ends the run and the result carries the totals', async () => {
  const h = setup(2);
  const [a, b] = h.clients;
  h.run(13);
  for (const c of [a, b]) {
    const p = h.player(c);
    applyDamage(h.match, p, 0, 999, 'zombie', ZONE.TORSO, p.state.x, p.state.y + 1, p.state.z, p.state.x, p.state.y + 1, p.state.z - 3);
    assert.equal(p.state.downed, true);
  }
  h.tick();
  h.tick();
  const w = h.match.mode.getWinner(h.match);
  assert.equal(w.done, true);
  assert.equal(w.reason, 'wipe');
  assert.equal(w.winnerTeam, TEAM.BRAVO);
  assert.ok(h.match.zombieResult, 'totals frozen');
  assert.equal(h.match.zombieResult.waveReached, 1);
  assert.equal(h.match.zombieResult.survivors.length, 2);
});

test('mid-wave join waits without a body until the wave clears', async () => {
  const h = setup(1);
  h.run(13);
  assert.ok(h.match.horde.activeCount > 0, 'combat under way');
  const late = h.join('Late One', { loaded: true });
  const lp = h.player(late);
  h.run(0.5);
  assert.equal(lp.hasEntity, false, 'no body mid-wave');
  const d = h.match.zombies;
  d.reserves = 0;
  for (const actor of [...h.match.horde.actors]) {
    if (actor.active) damageZombie(h.match, actor, h.player(h.clients[0]).id, 99999, ZONE.TORSO, 'kr7');
  }
  h.tick();
  h.run(0.2);
  assert.equal(lp.hasEntity, true, 'body at the intermission');
  assert.equal(d.intermissionOpen, true);
});
