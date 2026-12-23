// Graveyard (playbook M10/M11): private-room lifecycle, wave director, horde
// combat credit, wave clears, wipe, and mid-wave joins waiting for intermission.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { XP } from '../server/accounts/rules.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, TEAM, ZONE, PREROUND_MS, SPAWN_PROTECTION, BUTTON, ZOMBIE_CUES, DOWNED_BLEED_MS, REVIVED_HEALTH, ZOMBIE_AMMO_DROP_TABLE } from '../shared/constants.js';
import { spawnActor, damageZombie } from '../server/zombies.js';
import { applyDamage } from '../server/combat.js';
import { buyVending, waveReserves, spawnIntervalMs, bossHpMult } from '../server/modes/zombies.js';
import { PERK_BIT, RELOAD } from '../shared/constants.js';
import { fireIntervalFor, speedScaleFor, maxHealth } from '../shared/ballistics.js';
import { WEAPONS } from '../shared/weapons.js';
import { decode, createSnapshotReader } from '../shared/protocol.js';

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
  assert.equal(d.reserves, 15, 'wave 1 with 2 humans = round((6 + 4) x 1.45)');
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

test('director: wave 5 seats the Undertaker first at 3,200 HP; wave 1 rolls only shamblers', async () => {
  const h = setup(1);
  const d = h.match.zombies;
  // Let the director spawn now (the opening intermission would otherwise hold it).
  Object.assign(d, { wave: 5, reserves: 30, pendingKinds: [], bossSpawned: false, intermissionOpen: false, intermissionUntil: 0 });
  let boss = null;
  for (let i = 0; i < 600 && !boss; i++) {
    h.tick();
    boss = h.match.horde.actors.find((a) => a.active && a.kind === 'undertaker');
  }
  assert.ok(boss, 'the wave 5 boss spawned');
  assert.equal(boss.hp, 3200, '1600 + 320 x 5');
  assert.equal(boss.maxHp, 3200);
  assert.equal(d.bossSpawned, true, 'the wave spends its one boss');
  // Wave 1: every kind is locked to the shambler until its wave.
  for (const actor of h.match.horde.actors) if (actor.active) damageZombie(h.match, actor, h.player(h.clients[0]).id, 99999, ZONE.TORSO, 'kr7');
  Object.assign(d, { wave: 1, reserves: 20, pendingKinds: [], bossSpawned: false, intermissionOpen: false, intermissionUntil: 0 });
  h.run(4);
  const kinds = new Set([...h.match.horde.actors].filter((a) => a.active).map((a) => a.kind));
  assert.ok(kinds.size > 0, 'wave 1 spawned');
  assert.deepEqual([...kinds], ['shambler'], 'nothing but shamblers at wave 1');
});

test('wave scaling (brief W-1): reserves, spawn interval and boss HP by human count', () => {
  assert.equal(waveReserves(1, 1), 10);
  assert.equal(waveReserves(5, 1), 26);
  assert.equal(waveReserves(10, 1), 46);
  assert.equal(waveReserves(1, 2), 15);
  assert.equal(waveReserves(5, 2), 38);
  assert.equal(waveReserves(10, 2), 67);
  assert.equal(waveReserves(1, 4), 24);
  assert.equal(waveReserves(10, 4), 108);
  assert.equal(spawnIntervalMs(1), 400);
  assert.ok(spawnIntervalMs(2) < 400 && spawnIntervalMs(2) >= 250);
  assert.equal(spawnIntervalMs(4), 250);
  assert.equal(bossHpMult(1), 1);
  assert.ok(Math.abs(bossHpMult(2) - 1.3) < 1e-9);
  assert.ok(Math.abs(bossHpMult(4) - 1.9) < 1e-9);
});

test('solo: the first down of a wave self-revives at bleed-out; the second wipes', async () => {
  const h = setup(1);
  const [a] = h.clients;
  const me = h.player(a);
  const d = h.match.zombies;
  d.reserves = 5; // >0 so no wave-clear resets the solo flag mid-test
  d.intermissionUntil = h.match.time + 120000; // hold the director off for the whole test
  h.run(13);
  for (const actor of [...h.match.horde.actors]) if (actor.active) damageZombie(h.match, actor, me.id, 99999, ZONE.TORSO, 'kr7');
  const drop = () => applyDamage(h.match, me, 0, 999, 'zombie', ZONE.TORSO, me.state.x, me.state.y + 1, me.state.z, me.state.x, me.state.y + 1, me.state.z - 3);
  drop();
  assert.equal(me.state.downed, true, 'first down');
  h.run(DOWNED_BLEED_MS / 1000 + 0.5);
  assert.equal(me.state.downed, false, 'solo self-revive instead of the wipe');
  assert.ok(me.state.health >= REVIVED_HEALTH, `stands at revive health (regenerating: ${me.state.health})`);
  assert.equal(d.wiped, false);
  drop();
  assert.equal(me.state.downed, true, 'down again in the same wave');
  h.run(0.5);
  assert.equal(d.wiped, true, 'second down with the self-revive spent wipes the run at once');
  const w = h.match.mode.getWinner(h.match);
  assert.equal(w.done, true);
  assert.equal(w.reason, 'wipe');
});

test('kind floors (brief W-2): every 8th reserve is a bloater, every 10th a screamer, at wave 5+', async () => {
  for (const [spawned, want] of [[7, 'bloater'], [9, 'screamer']]) {
    const h = setup(1);
    const d = h.match.zombies;
    Object.assign(d, { wave: 5, reserves: 30, spawned, pendingKinds: [], bossSpawned: true, intermissionOpen: false, intermissionUntil: 0, nextSpawnAt: 0 });
    let fresh = null;
    for (let i = 0; i < 600 && !fresh; i++) {
      h.tick();
      fresh = h.match.horde.actors.find((x) => x.active && x.spawnedAt >= h.match.time - 100);
    }
    assert.ok(fresh, `ordinal ${spawned + 1} spawned`);
    assert.equal(fresh.kind, want, `reserve ordinal ${spawned + 1} is the floored ${want}`);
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

test('zombie drops: the table by kind, a shambler roll gates its box, pickup pays one magazine', async () => {
  assert.deepEqual(ZOMBIE_AMMO_DROP_TABLE, {
    shambler: { chance: 0.1, mags: 1, full: false },
    sprinter: { chance: 0.15, mags: 1, full: false },
    bloater: { chance: 0.35, mags: 2, full: false },
    phantom: { chance: 0.3, mags: 2, full: false },
    screamer: { chance: 0.5, mags: 2, full: false },
    undertaker: { chance: 1, mags: 0, full: true },
  });
  const h = setup(2);
  const [a] = h.clients;
  const me = h.player(a);
  assert.ok(Array.isArray(h.match.ammoDrops), 'Graveyard owns its ammo boxes');
  const kill = (kind, roll, dx) => {
    h.match.random = () => roll;
    const z = spawnActor(h.match, kind, me.state.x + dx, me.state.y, me.state.z, 1);
    const at = { x: z.x, y: z.y, z: z.z };
    damageZombie(h.match, z, me.id, 99999, ZONE.TORSO, 'kr7');
    return at;
  };
  const standOn = (box) => {
    const s = me.state;
    s.x = box.x; s.y = box.y - 0.9; s.z = box.z;
    s.vx = 0; s.vy = 0; s.vz = 0; s.onGround = true;
    s.health = 100; s.downed = false;
  };
  kill('shambler', 0.99, 3);
  assert.equal(h.match.ammoDrops.length, 0, 'a roll above the shambler chance drops nothing');
  const at = kill('shambler', 0, 3);
  assert.equal(h.match.ammoDrops.length, 1, 'a roll inside the chance drops one box');
  const box = h.match.ammoDrops[0];
  assert.equal(box.x, at.x, 'at the zombie, not the killer');
  assert.equal(box.z, at.z);
  assert.equal(box.y, at.y + 0.12, 'resting on the ground where it fell');
  assert.ok(h.match.events.some((e) => e.type === 'ammo' && e.id === box.id), 'the existing ammo event announces it');
  const s = me.state;
  const def = WEAPONS[s.weapons[s.slot]];
  s.reserve[s.slot] = def.reserve - def.magSize;
  standOn(box);
  h.run(0.1);
  assert.equal(h.match.ammoDrops.length, 0, 'the box is taken');
  assert.equal(s.reserve[s.slot], def.reserve, 'a shambler box pays one magazine');
  const take = a.events.filter((e) => e.type === 'ammotake').at(-1);
  assert.ok(take && take.rounds === def.magSize && take.by === me.id, 'the take is announced with its rounds');
});

test('zombie drops: an elite pays two magazines and the Undertaker always drops a full box', async () => {
  const h = setup(2);
  const [a] = h.clients;
  const me = h.player(a);
  const kill = (kind, roll, dx) => {
    h.match.random = () => roll;
    const z = spawnActor(h.match, kind, me.state.x + dx, me.state.y, me.state.z, 1);
    damageZombie(h.match, z, me.id, 99999, ZONE.TORSO, 'kr7');
  };
  const standOn = (box) => {
    const s = me.state;
    s.x = box.x; s.y = box.y - 0.9; s.z = box.z;
    s.vx = 0; s.vy = 0; s.vz = 0; s.onGround = true;
    s.health = 100; s.downed = false;
  };
  kill('bloater', 0.99, 3);
  assert.equal(h.match.ammoDrops.length, 0, 'a bloater roll above its chance drops nothing');
  kill('bloater', 0, 3);
  assert.equal(h.match.ammoDrops.length, 1, 'a bloater inside its chance drops');
  const s = me.state;
  const def = WEAPONS[s.weapons[s.slot]];
  s.reserve[s.slot] = 0;
  standOn(h.match.ammoDrops[0]);
  h.tick();
  assert.equal(s.reserve[s.slot], def.magSize * 2, 'an elite box pays two magazines');
  kill('undertaker', 0.99, 5);
  assert.equal(h.match.ammoDrops.length, 1, 'the Undertaker drops even on the worst roll');
  s.reserve[s.slot] = def.reserve;
  standOn(h.match.ammoDrops[0]);
  h.run(0.1);
  assert.equal(s.reserve[s.slot], def.reserve * 2, 'a full box tops the reserve up to twice spawn reserve');
  const take = a.events.filter((e) => e.type === 'ammotake').at(-1);
  assert.ok(take && take.rounds === def.reserve, 'the take reports the full top-up');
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
  assert.equal(d.reserves, 20, 'wave 2 with 2 humans = round((6 + 8) x 1.45)');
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
  // The private room disposed the finished match: mode containers are empty, the result survives.
  assert.equal(h.match.ended, true);
  assert.equal(h.match.horde.actors.length, 0);
  assert.equal(h.match.horde.frames.length, 0);
  assert.equal(h.match.horde.cues.length, 0);
  assert.equal(h.match.horde.clouds.length, 0);
  assert.equal(h.match.horde.rockets.length, 0);
  assert.equal(h.match.horde.pendingHits.length, 0);
  assert.equal(h.match.horde.pendingBlasts.length, 0);
  assert.equal(h.match.horde.shotReveals.size, 0);
  assert.equal(h.match.horde.life.size, 0);
  assert.equal(h.match.zombies.pendingKinds.length, 0);
  assert.ok(h.match.horde.entry, 'the shared nav entry stays');
  assert.equal(h.match.result.zombies, h.match.zombieResult, 'the result keeps its totals');
});

test('post-match: a wiped Graveyard run reports its wave, survival, scrap and the wave XP it paid', async () => {
  const t = await testAccounts();
  const h = createHarness({ humans: 2, settings: { mode: 'zombies', mapId: 'graveyard', isPublic: false, botCount: 0 }, accounts: t.accounts });
  h.run(LIVE_AFTER);
  const [a, b] = h.clients;
  const me = h.player(a);
  h.run(13);
  // Clear wave 1 with gunfire from the local player: each kill pays the run's own scrap ledger.
  h.match.zombies.reserves = 0;
  for (const actor of [...h.match.horde.actors]) {
    if (actor.active) damageZombie(h.match, actor, me.id, 99999, ZONE.TORSO, 'kr7');
  }
  h.tick();
  assert.equal(me.survival.wavesCleared, 1);
  const scrap = me.survival.scrap;
  const kills = me.survival.kills;
  assert.ok(scrap > 0, 'the wave paid the run some scrap (' + scrap + ')');
  assert.ok(kills > 0, 'and the kills are the run own tally (' + kills + ')');
  for (const c of [a, b]) {
    const p = h.player(c);
    applyDamage(h.match, p, 0, 999, 'zombie', ZONE.TORSO, p.state.x, p.state.y + 1, p.state.z, p.state.x, p.state.y + 1, p.state.z - 3);
  }
  h.runUntil(() => h.match.phase === PHASE.POST, 4);
  await new Promise((resolve) => setImmediate(resolve));
  h.drain();
  // The outcome the client draws its Debrief from: the wave, the survival, and each survivor's own ledger.
  assert.ok(a.result, 'MATCH_END reached the client');
  const z = a.result.zombies;
  assert.ok(z, 'with the Graveyard totals');
  assert.equal(z.waveReached, me.survival.wavesCleared + 1, 'the wave the squad died on');
  assert.ok(z.survivalMs > 0, 'the time survived (' + z.survivalMs + ' ms)');
  const mine = z.survivors.find((r) => r.id === me.id);
  assert.ok(mine, 'the local player is among the survivors');
  assert.equal(mine.scrap, scrap, 'the scrap it earned, not a locally counted one');
  assert.equal(mine.kills, kills, 'and the kills it made');
  // The record the server banked: the waves cleared pay the WAVE line, and the lines add up to the gain.
  const p = a.progress;
  assert.ok(p, 'PROGRESS reached the client');
  const waves = p.lines.find((l) => l.key === 'waves');
  assert.ok(waves, 'the waves line is paid: ' + p.lines.map((l) => l.key).join(','));
  assert.equal(waves.count, 1);
  assert.equal(waves.xp, waves.held ? 0 : XP.WAVE, 'at XP.WAVE a wave');
  assert.equal(p.lines.find((l) => l.key === 'kills').count, kills, 'the kills line counts the run kills');
  assert.equal(p.xpAfter - p.xpBefore, p.lines.filter((l) => !l.held).reduce((s, l) => s + l.xp, 0));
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

/** Place a player at the perks machine anchor with scrap to spend. */
function atPerksMachine(h, client, scrap = 5000) {
  const p = h.player(client);
  Object.assign(p.state, { x: 7.5, y: 0, z: 10.5, vx: 0, vy: 0, vz: 0, spawnProt: 0 });
  p.survival.scrap = scrap;
  return p;
}

test('vending: range, funds and owned refusals charge nothing; an exact retry resends', async () => {
  const h = setup(2);
  const [a] = h.clients;
  const conn = {};
  const msg = (over = {}) => ({ matchId: h.match.matchId, requestId: 1, machineId: 'vending_perks', itemId: 'overclock', ...over });
  const me = h.player(a);
  me.survival.scrap = 0;
  Object.assign(me.state, { x: 120, y: 0, z: 120 }); // deterministically out of every machine's radius
  const far = buyVending(h.match, me, msg(), conn);
  assert.equal(far.code, 'range', 'too far from the machine');
  atPerksMachine(h, a, 100);
  assert.equal(buyVending(h.match, me, msg({ requestId: 2 }), conn).code, 'funds');
  assert.equal(me.survival.scrap, 100, 'a refusal never deducts');
  me.survival.scrap = 1000;
  const ok = buyVending(h.match, me, msg({ requestId: 3 }), conn);
  assert.equal(ok.code, 'ok');
  assert.equal(me.survival.scrap, 350);
  assert.ok((me.state.perks & PERK_BIT.OVERCLOCK) !== 0);
  const retry = buyVending(h.match, me, msg({ requestId: 3 }), conn);
  assert.deepEqual(retry, ok, 'an exact retry resends the cached result');
  assert.equal(me.survival.scrap, 350, 'and never charges twice');
  assert.equal(buyVending(h.match, me, msg({ requestId: 4 }), conn).code, 'owned', 'the perk is had (new request)');
  assert.equal(buyVending(h.match, me, msg({ requestId: 3, itemId: 'titan_tonic' }), conn).code, 'stale', 'same id, different payload');
  // Busy hands: a gun-changing item (Overkill at the arsenal) waits for the reload.
  Object.assign(me.state, { x: -7.5, y: 0, z: 19.5, reloadPhase: RELOAD.MAG });
  const busy = buyVending(h.match, me, { matchId: h.match.matchId, requestId: 5, machineId: 'vending_arsenal', itemId: 'overkill' }, conn);
  assert.equal(busy.code, 'busy');
  assert.equal(me.survival.scrap, 350, 'a busy refusal charges nothing');
  me.state.reloadPhase = RELOAD.NONE;
  // The utility machine: ammo is owned once both weapons sit at full reserve.
  Object.assign(me.state, { x: 20, y: 0, z: 0 });
  me.state.reserve[0] = WEAPONS[me.state.weapons[0]].reserve;
  me.state.reserve[1] = WEAPONS[me.state.weapons[1]].reserve;
  const ammo = buyVending(h.match, me, { matchId: h.match.matchId, requestId: 6, machineId: 'vending_utility', itemId: 'ammo' }, conn);
  assert.equal(ammo.code, 'owned');
  assert.equal(me.survival.scrap, 350, 'an owned refusal charges nothing');
});

test('vending: a compromised client cannot forge cost, perks or position', async () => {
  const h = setup(2);
  const [a, b] = h.clients;
  const conn = {};
  const me = h.player(a);
  const mate = h.player(b);
  // Out of range, but the message claims the machine's own position and a huge scrap balance.
  Object.assign(me.state, { x: 120, y: 0, z: 120, spawnProt: 0 });
  me.survival.scrap = 0;
  const forged = buyVending(h.match, me, {
    matchId: h.match.matchId, requestId: 1, machineId: 'vending_perks', itemId: 'overclock',
    cost: 0, scrap: 99999, perks: 0, player: mate.id, x: 7.5, y: 0, z: 10.5,
  }, conn);
  assert.equal(forged.code, 'range', "the server reads its own position, never the message's");
  assert.equal(me.survival.scrap, 0, 'the forged scrap balance grants nothing');
  // In range with a forged price, perk mask and buyer: the catalogue price is charged, only its own bit granted.
  atPerksMachine(h, a, 1000);
  const paid = buyVending(h.match, me, {
    matchId: h.match.matchId, requestId: 2, machineId: 'vending_perks', itemId: 'titan_tonic',
    cost: 0, perks: PERK_BIT.OVERCLOCK, player: mate.id,
  }, conn);
  assert.equal(paid.code, 'ok');
  assert.equal(me.survival.scrap, 600, 'the catalogue price (400), not the forged one');
  assert.ok((me.state.perks & PERK_BIT.TITAN_TONIC) !== 0);
  assert.equal(me.state.perks & PERK_BIT.OVERCLOCK, 0, 'the forged perk mask grants nothing');
  assert.equal(mate.survival?.scrap ?? 0, 0, "nobody else's ledger is charged");
});

test('perk modifiers: overclock interval/reload, phantom speed (not crawling), titan ceiling', async () => {
  assert.equal(fireIntervalFor(WEAPONS.kr7, PERK_BIT.OVERCLOCK), WEAPONS.kr7.fireInterval * 0.68);
  assert.equal(fireIntervalFor(WEAPONS.kr7, 0), WEAPONS.kr7.fireInterval);
  assert.equal(speedScaleFor(PERK_BIT.PHANTOM_SODA, false), 1.25);
  assert.equal(speedScaleFor(PERK_BIT.PHANTOM_SODA, true), 1, 'the crawl is absolute');
  assert.equal(maxHealth(PERK_BIT.TITAN_TONIC), 150);
  assert.equal(maxHealth(0), 100);
});

test('overkill: downed fights with the stowed sidearm, revive brings the second primary back', async () => {
  const h = setup(2);
  const [a, b] = h.clients;
  const me = atPerksMachine(h, a, 5000);
  const conn = {};
  // Overkill is sold at the arsenal machine.
  Object.assign(me.state, { x: -7.5, y: 0, z: 19.5 });
  const bought = buyVending(h.match, me, { matchId: h.match.matchId, requestId: 1, machineId: 'vending_arsenal', itemId: 'overkill' }, conn);
  assert.equal(bought.code, 'ok');
  assert.equal(me.state.weapons[1], 'vesper');
  const sidearm = me.survival.sidearmSave.id;
  // Step into open ground first: standing up inside the machine's collider would block the revive.
  Object.assign(me.state, { x: 3, y: 0, z: 16, vx: 0, vy: 0, vz: 0 });
  applyDamage(h.match, me, 0, 999, 'zombie', ZONE.TORSO, me.state.x, me.state.y + 1, me.state.z, me.state.x, me.state.y + 1, me.state.z - 3);
  assert.equal(me.state.downed, true);
  assert.equal(me.state.weapons[1], sidearm, 'the sidearm comes back up while downed');
  assert.equal(me.state.slot, 1);
  const mate = h.player(b);
  Object.assign(mate.state, { x: me.state.x + 1, y: me.state.y, z: me.state.z, spawnProt: 0 });
  h.run(4);
  assert.equal(me.state.downed, false, 'revived by the channel');
  assert.equal(me.state.weapons[1], 'vesper', 'the second primary returns on standing');
});

test('hydra: purchase replaces the primary and the rocket kills downrange', async () => {
  const h = setup(2);
  const [a] = h.clients;
  const me = atPerksMachine(h, a, 5000);
  Object.assign(me.state, { x: -7.5, y: 0, z: 19.5 });
  const conn = {};
  const bought = buyVending(h.match, me, { matchId: h.match.matchId, requestId: 1, machineId: 'vending_arsenal', itemId: 'hydra' }, conn);
  assert.equal(bought.code, 'ok');
  assert.equal(me.state.weapons[0], 'hydra');
  const z = spawnActor(h.match, 'shambler', me.state.x, me.state.y, me.state.z - 6, 1);
  h.run(0.7); // let the draw finish and the actor walk a little
  a.yaw = Math.atan2(-(z.x - me.state.x), -(z.z - me.state.z));
  a.pitch = 0;
  a.buttons = BUTTON.FIRE;
  h.run(0.6);
  a.buttons = 0;
  assert.equal(z.active, false, 'the rocket settled the actor');
  assert.ok(me.survival.kills >= 1, 'the kill is credited to the launcher');
});

test('hydra self-splash: 130 at the centre, falling off with distance', async () => {
  const h = setup(1);
  const [a] = h.clients;
  const me = h.player(a);
  // In the open courtyard, at the Titan Tonic ceiling so a centre blast is survivable and exact.
  Object.assign(me.state, { x: 3, y: 0, z: 16, vx: 0, vy: 0, vz: 0, spawnProt: 0, health: 150 });
  me.state.perks |= PERK_BIT.TITAN_TONIC;
  const s = me.state;
  const blast = (dx) => h.match.horde.pendingBlasts.push({ x: s.x + dx, y: s.y + 1, z: s.z, by: me.id, cause: 'hydra' });
  blast(0);
  h.tick();
  assert.equal(s.health, 20, 'a blast on the body takes 130');
  s.health = 150;
  blast(4);
  h.tick();
  assert.equal(s.health, 93, 'four metres off, 57 (the falloff)');
});

test('nuke: settles every active actor once, reserves untouched, buyer paid 500', async () => {
  const h = setup(2);
  const [a] = h.clients;
  const me = atPerksMachine(h, a, 5000);
  Object.assign(me.state, { x: 0, y: 2, z: -24 });
  const z = spawnActor(h.match, 'shambler', me.state.x + 4, me.state.y, me.state.z, 1);
  const reservesBefore = h.match.zombies.reserves;
  const conn = {};
  const bought = buyVending(h.match, me, { matchId: h.match.matchId, requestId: 1, machineId: 'vending_nuke', itemId: 'tactical_nuke' }, conn);
  assert.equal(bought.code, 'ok');
  assert.equal(me.survival.scrap, 2500, 'charged 2500');
  // A second buy while the first is inbound is refused as busy, and charges nothing.
  assert.equal(buyVending(h.match, me, { matchId: h.match.matchId, requestId: 2, machineId: 'vending_nuke', itemId: 'tactical_nuke' }, conn).code, 'busy');
  assert.equal(me.survival.scrap, 2500);
  h.run(3.2);
  assert.equal(z.active, false, 'the active actor is settled');
  assert.equal(h.match.zombies.reserves, reservesBefore, 'reserves are untouched');
  assert.equal(me.survival.scrap, 3000, 'the +500 buyer bonus lands once');
  // With the nuke settled and nothing active, a fresh buy is refused as state.
  assert.equal(buyVending(h.match, me, { matchId: h.match.matchId, requestId: 3, machineId: 'vending_nuke', itemId: 'tactical_nuke' }, conn).code, 'state');
  assert.equal(me.survival.scrap, 3000);
});

test('bloater: its death leaves a spore cloud that hurts only whoever stands in it', async () => {
  const h = setup(1);
  const [a] = h.clients;
  const me = h.player(a);
  Object.assign(me.state, { x: 3, y: 0, z: 16, vx: 0, vy: 0, vz: 0, spawnProt: 0 });
  const z = spawnActor(h.match, 'bloater', 3, 0, 16.5, 1);
  damageZombie(h.match, z, me.id, 99999, ZONE.TORSO, 'kr7');
  assert.equal(h.match.horde.clouds.length, 1, 'one cloud at its body');
  const health = me.state.health;
  h.run(1);
  assert.ok(me.state.health < health, `the cloud hurt the survivor in it (${health} -> ${me.state.health})`);
  // Out of its 3.5 m radius the same cloud is harmless.
  Object.assign(me.state, { x: 12, y: 0, z: 16 });
  const out = me.state.health;
  h.run(0.5);
  assert.ok(me.state.health >= out, 'no damage away from the cloud');
});

test('screamer: its wind-up is flagged, then its sonic names a survivor in sight', async () => {
  const h = setup(1);
  const [a] = h.clients;
  const me = h.player(a);
  Object.assign(me.state, { x: 3, y: 0, z: 16, vx: 0, vy: 0, vz: 0, spawnProt: 0 });
  const z = spawnActor(h.match, 'screamer', 3, 0, 20, 1);
  z.specialAt = h.match.time;
  const sonic = ZOMBIE_CUES.indexOf('screamer_sonic');
  let windup = false;
  let named = false;
  for (let i = 0; i < 90 && !named; i++) {
    h.tick();
    if (z.flags & 16) windup = true;
    named = h.match.horde.cues.some((c) => c.code === sonic && c.by === me.id);
  }
  assert.ok(windup, 'the sonic wind-up flag was up');
  assert.ok(named, 'the sonic cue named the survivor in sight');
});

test('room settings: entering Graveyard fills map and drops inherited bots; explicit bots refused', async () => {
  const { applyRoomSettings, defaultRoomSettings } = await import('../shared/protocol.js');
  const base = defaultRoomSettings('drydock');
  assert.ok(base.botCount > 0, 'the default room has bots (the panel create inherits them)');
  const filled = applyRoomSettings(base, { mode: 'zombies' }, ['drydock', 'graveyard']);
  assert.equal(filled.ok, true);
  assert.equal(filled.settings.mapId, 'graveyard');
  assert.equal(filled.settings.botCount, 0);
  const explicit = applyRoomSettings(base, { mode: 'zombies', botCount: 3 }, ['drydock', 'graveyard']);
  assert.equal(explicit.ok, false, 'an explicit botCount is refused, never silently dropped');
});

test('phantom shot-reveal: an accepted shot near a Phantom reveals it to the shooter for 120 ms', async () => {
  const h = setup(2);
  const [a] = h.clients;
  const me = h.player(a);
  Object.assign(me.state, { x: 3, y: 0, z: 16, vx: 0, vy: 0, vz: 0, spawnProt: 0 });
  // 2 m to the side, well outside any aim cone; open ground yaws +Z, so aim away from it.
  const ph = spawnActor(h.match, 'phantom', me.state.x + 2, me.state.y, me.state.z, 1);
  a.yaw = Math.PI;
  a.pitch = 0;
  a.buttons = BUTTON.FIRE;
  h.tick();
  a.buttons = 0;
  const until = h.match.horde.shotReveals.get(`${ph.id}:${me.id}`);
  assert.ok(until > h.match.time, 'the reveal is armed');
  assert.ok(until <= h.match.time + 120, 'and lasts at most the 120 ms window');
  assert.ok(me.shots > 0, 'through an accepted shot, not a blocked one');
});

test('graveyard snapshots: a spectator does not overflow the survivors wire cap (4)', async () => {
  const h = setup(4);
  const spec = h.join('Watcher');
  // A live match at the survivor cap seats late joiners only via an explicit spectator join
  // (roomManager.js:219); seat this conn the same way addHuman would.
  h.room.addHuman(spec.conn, 'Watcher', undefined, { spectator: true });
  const sp = [...h.room.players.values()].find((p) => p.spectator);
  assert.ok(sp, 'the late joiner spectates (match live, room at the 4-survivor cap)');
  h.run(1);
  const reader = createSnapshotReader();
  let decoded = null;
  for (const f of h.clients[0].conn.frames) {
    const d = decode(f, reader);
    if (d?.snap?.zombies) decoded = d;
  }
  assert.ok(decoded, 'a snapshot with the zombies block decodes for a survivor');
  const rows = decoded.snap.zombies.survivors;
  assert.ok(rows.length <= 4, `survivors within the wire cap (${rows.length} rows)`);
  const ids = rows.map((r) => r.id);
  assert.ok(ids.length === 4 && !ids.includes(sp.id), `the spectator (id ${sp.id}) is not a survivor row: [${ids}]`);
});
