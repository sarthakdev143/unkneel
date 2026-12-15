// Wave18 gameplay-audit findings on the bomb (CONTRACT 6.10, 6.11) and the match clock (6.8):
// the carrier leaving the match must not lose the bomb (F1); the plant pauses on exit and the
// defuse belongs to its owner until death (F4, with the defuse kit); objectives are volumes with
// a floor, not columns through the map (F5); a round decided on the match's final tick is scored
// before the match ends (F6). The server is the only authority in every case.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  PHASE, TEAM, SPAWN_PROTECTION, PREROUND_MS, DEFAULT_DEMOLITION_ROUNDS,
  PLANT_MS, DEFUSE_MS, DEFUSE_KIT_MS, ZONE,
} from '../shared/constants.js';
import { BOMB_STATE, inSite } from '../server/bomb.js';
import { activeHardpoint } from '../server/modes/stronghold.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live Demolition match (round 1: ALPHA attacks). */
function start(extra = {}) {
  const settings = { mode: 'bomb', rounds: DEFAULT_DEMOLITION_ROUNDS, botCount: 0, ...extra.settings };
  const h = createHarness({ humans: extra.humans ?? 4, settings, bots: extra.bots ?? null, seed: extra.seed });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

/** The players of each side (humans of the harness). */
function sides(h) {
  const out = { [TEAM.ALPHA]: [], [TEAM.BRAVO]: [] };
  for (const c of h.clients) {
    const p = h.player(c);
    if (p && out[p.state.team]) out[p.state.team].push(p);
  }
  return out;
}

/** Put a player at a point, standing still. */
function place(p, x, z, y = 0) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, onGround: true });
}

/** Damage a player to death. */
function hurt(match, attacker, victim, amount = 999) {
  const a = attacker ? attacker.state : victim.state;
  applyDamage(match, victim, attacker ? attacker.id : 0, amount, 'kr7', ZONE.TORSO, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
  // Revive (34): finish a torso drop, as this helper intends a death.
  if (victim.state.downed) applyDamage(match, victim, attacker ? attacker.id : 0, amount, 'kr7', ZONE.TORSO, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
}

/** Plant the bomb at the site centre and return the bomb. */
function plantBomb(h) {
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  place(carrier, 0, 0);
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  return bomb;
}

// --------------------------------------------------------------------- F1 --

test('F1: the carrier disconnecting drops the bomb where they stood; it is never lost', () => {
  const h = start();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  const other = sides(h)[bomb.attackers].find((p) => p.id !== carrier.id);
  place(carrier, 0, 0);
  h.tick();
  // The socket closes: every departure funnel ends at Match.removePlayer (here through the room).
  h.room.removePlayer(carrier.id, 'left');
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'the bomb lies on the ground, not with the departed');
  assert.equal(bomb.carrierId, 0);
  assert.equal(bomb.x, 0);
  assert.equal(bomb.z, 0);
  assert.ok(h.match.events.some((e) => e.type === 'bombdrop'), 'the drop was announced');
  // And an attacker can still take it up.
  place(other, bomb.x, bomb.z);
  h.tick();
  assert.equal(bomb.state, BOMB_STATE.CARRIED);
  assert.equal(bomb.carrierId, other.id);
});

test('F1: the carrier kicked by the host drops the bomb too', () => {
  const h = start();
  const bomb = h.match.bomb;
  const host = h.clients[0];
  const carrier = sides(h)[bomb.attackers].find((p) => p.id !== h.player(host).id);
  assert.ok(carrier, 'an attacking non-host carries (forced below)');
  bomb.carrierId = carrier.id;
  assert.equal(bomb.state, BOMB_STATE.CARRIED);
  place(carrier, 1, 1);
  h.tick();
  assert.equal(h.room.kick(h.player(host).id, carrier.id), null, 'the kick lands');
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'a kicked carrier drops the bomb');
  assert.equal(bomb.carrierId, 0);
  assert.equal(bomb.x, 1);
  assert.equal(bomb.z, 1);
});

test('F1: a bot dropped for a human seat drops the bomb too', () => {
  const h = start({ humans: 2, settings: { botCount: 4 } });
  const bomb = h.match.bomb;
  const bots = [...h.match.players.values()].filter((p) => p.room.isBot && p.state.team === bomb.attackers);
  assert.ok(bots.length >= 1, 'the attacking side has a bot');
  const bot = bots[0];
  bomb.carrierId = bot.id;
  place(bot, 2, 2);
  h.tick();
  h.room.kick(h.player(h.clients[0]).id, bot.id);
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'the dropped bot\'s bomb lies where it stood');
  assert.equal(bomb.carrierId, 0);
  assert.equal(bomb.x, 2);
  assert.equal(bomb.z, 2);
});

test('F1: a bomb idle at the round\'s open is assigned when an attacker first stands in the world', () => {
  const h = start();
  const bomb = h.match.bomb;
  // The round opened before any attacker had a body: the bomb waits (IDLE).
  bomb.state = BOMB_STATE.IDLE;
  bomb.carrierId = 0;
  h.tick();
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'stepBomb assigns the carrier it can now see');
  const carrier = h.match.players.get(bomb.carrierId);
  assert.equal(carrier.state.team, bomb.attackers);
});

// --------------------------------------------------------------------- F4 --

test('F4: leaving the site pauses the plant; coming back continues it', () => {
  const h = start();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  const away = h.match.mapDef.spawns.alpha[0];
  assert.equal(inSite(h.match.mapDef, away.x, away.z), false);
  place(carrier, 0, 0);
  h.run(2);
  const paused = bomb.plantMs;
  assert.ok(paused > 1500 && paused < PLANT_MS, `the plant is under way (${paused} ms)`);
  place(carrier, away.x, away.z);
  h.run(1);
  assert.equal(bomb.plantMs, paused, 'the plant is paused, not lost, while the carrier is out');
  assert.equal(bomb.state, BOMB_STATE.CARRIED);
  place(carrier, 0, 0);
  h.run(1.5);
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'the resumed plant still has its remainder to run');
  h.run(1);
  assert.equal(bomb.state, BOMB_STATE.PLANTED, 'the plant completes on its remaining time');
});

test('F4: the carrier dying loses the partial plant (the next carrier starts it)', () => {
  const h = start();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  const defender = sides(h)[bomb.defenders][0];
  place(carrier, 0, 0);
  h.run(2);
  assert.ok(bomb.plantMs > 1500);
  hurt(h.match, defender, carrier);
  assert.equal(bomb.state, BOMB_STATE.DROPPED);
  assert.equal(bomb.plantMs, 0, 'the plant died with the carrier');
});

test('F4: the defuse belongs to its owner: it pauses on exit, no lower id steals it, death loses it', () => {
  const h = start();
  const bomb = plantBomb(h);
  const [a, b] = sides(h)[bomb.defenders];
  assert.ok(a && b, 'two defenders');
  const away = h.match.mapDef.spawns.alpha[0];
  assert.equal(inSite(h.match.mapDef, away.x, away.z), false);
  place(a, bomb.x, bomb.z);
  h.run(3);
  const progress = bomb.defuseMs;
  assert.ok(progress > 2500 && progress < DEFUSE_MS, `the defuse is under way (${progress} ms)`);
  assert.equal(bomb.defuseBy, a.id);
  // The owner leaves; another defender takes the spot. The progress stays the owner's.
  place(a, away.x, away.z);
  place(b, bomb.x, bomb.z);
  h.run(2);
  assert.equal(bomb.defuseBy, a.id, 'the owner sticks until death or the round\'s end');
  assert.equal(bomb.defuseMs, progress, 'paused with its owner away; nobody else advances it');
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  // The owner returns and finishes on the remaining time.
  place(a, bomb.x, bomb.z);
  h.run(3.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED, 'still the remainder to run');
  h.run(1);
  assert.equal(bomb.state, BOMB_STATE.DEFUSED, 'the owner completes the defuse');
});

test('F4: the owning defuser dying loses the defuse progress', () => {
  const h = start();
  const bomb = plantBomb(h);
  const [a, b] = sides(h)[bomb.defenders];
  const attacker = sides(h)[bomb.attackers][0];
  place(a, bomb.x, bomb.z);
  h.run(2);
  assert.ok(bomb.defuseMs > 1500);
  hurt(h.match, attacker, a);
  h.tick();
  assert.equal(bomb.defuseBy, 0, 'death clears the owner');
  assert.equal(bomb.defuseMs, 0, 'and the progress');
  // The next defender starts from nothing: 5 s in is not through a fresh 7 s.
  place(b, bomb.x, bomb.z);
  h.run(5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED, 'a fresh defuse is not done at 5 s');
  h.run(2.5);
  assert.equal(bomb.state, BOMB_STATE.DEFUSED);
});

test('F4: a defender with the defuse kit defuses in DEFUSE_KIT_MS, without one in DEFUSE_MS', () => {
  assert.equal(DEFUSE_KIT_MS, 3500, 'the contracted kit time exists');
  const h = start();
  const bomb = plantBomb(h);
  const defender = sides(h)[bomb.defenders][0];
  defender.hasDefuseKit = true;
  place(defender, bomb.x, bomb.z);
  h.run(3);
  assert.equal(bomb.state, BOMB_STATE.PLANTED, 'not through at 3 s');
  h.run(1);
  assert.equal(bomb.state, BOMB_STATE.DEFUSED, 'through by 4 s: the kit\'s 3.5 s, not 7 s');
});

// ------------------------------------------------------- stillness gate --

test('stillness: a moving or airborne carrier cannot plant; standing still plants', () => {
  const h = start();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  // Sprinting through the site: no plant progress, however long it runs.
  const plantTicks = Math.ceil(PLANT_MS / 1000 * 60) + 30;
  for (let i = 0; i < plantTicks; i++) {
    place(carrier, 0, 0);
    carrier.state.vx = 3;
    h.tick();
  }
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'a moving carrier never plants');
  assert.equal(bomb.plantMs, 0, 'no plant progress while moving');
  // Airborne over the site: no plant either.
  for (let i = 0; i < 60; i++) {
    Object.assign(carrier.state, { x: 0, y: 1.5, z: 0, vx: 0, vy: 2, vz: 0, onGround: false });
    h.tick();
  }
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'an airborne carrier never plants');
  assert.equal(bomb.plantMs, 0);
  // Standing still on the floor: the plant runs.
  place(carrier, 0, 0);
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED, 'a still carrier plants');
});

test('stillness: a moving defender cannot defuse; moving pauses an owned defuse', () => {
  const h = start();
  const bomb = plantBomb(h);
  const defender = sides(h)[bomb.defenders][0];
  const defuseTicks = Math.ceil(DEFUSE_MS / 1000 * 60) + 30;
  for (let i = 0; i < defuseTicks; i++) {
    place(defender, bomb.x, bomb.z);
    defender.state.vx = 3;
    h.tick();
  }
  assert.equal(bomb.state, BOMB_STATE.PLANTED, 'a moving defender never defuses');
  assert.equal(bomb.defuseMs, 0, 'no defuse progress while moving');
  // Stand still: the defuse runs.
  place(defender, bomb.x, bomb.z);
  h.run(2);
  const progress = bomb.defuseMs;
  assert.ok(progress > 1500, `the defuse is under way (${progress} ms)`);
  // Start moving: the owned defuse pauses with its progress kept.
  for (let i = 0; i < 60; i++) {
    Object.assign(defender.state, { x: bomb.x, y: bomb.y, z: bomb.z, vx: 3, vy: 0, vz: 0, onGround: true });
    h.tick();
  }
  assert.equal(bomb.defuseMs, progress, 'moving pauses the owned defuse');
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  // Still again: it finishes.
  place(defender, bomb.x, bomb.z);
  h.run(DEFUSE_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.DEFUSED, 'a still defender finishes the defuse');
});

// --------------------------------------------------------------------- F5 --

test('F5: the plant needs the carrier on the site\'s floor, not merely above its rectangle', () => {
  const h = start();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  assert.equal(inSite(h.match.mapDef, 0, 0), true);
  // High above the site (another floor): re-place every tick so gravity cannot land the carrier.
  for (let i = 0; i < 15; i++) { place(carrier, 0, 0, 10); h.tick(); }
  assert.equal(bomb.plantMs, 0, 'no plant through the floor');
  assert.equal(bomb.state, BOMB_STATE.CARRIED);
  // Within the same-floor tolerance (a jump's height): once landed and still, the plant runs
  // (airborne does not count — the stillness gate above).
  place(carrier, 0, 0, 1.5);
  h.run(1);
  assert.ok(bomb.plantMs > 0, 'the plant runs on the site\'s own floor once landed');
});

test('F5: pickup and defuse respect the bomb\'s floor', () => {
  const h = start({ humans: 4 });
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  const other = sides(h)[bomb.attackers].find((p) => p.id !== carrier.id);
  const defender = sides(h)[bomb.defenders][0];
  place(carrier, 0, 0);
  h.tick();
  hurt(h.match, defender, carrier);
  assert.equal(bomb.state, BOMB_STATE.DROPPED);
  // An attacker on the floor above cannot scoop the bomb through the ceiling.
  place(other, bomb.x, bomb.z, 10);
  h.tick();
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'no pickup through a floor');
  place(other, bomb.x, bomb.z);
  h.tick();
  assert.equal(bomb.state, BOMB_STATE.CARRIED);
  // Plant it, then the same for the defuse.
  place(other, 0, 0);
  h.run(PLANT_MS / 1000 + 0.5);
  assert.equal(bomb.state, BOMB_STATE.PLANTED);
  for (let i = 0; i < 15; i++) { place(defender, bomb.x, bomb.z, 10); h.tick(); }
  assert.equal(bomb.defuseMs, 0, 'no defuse through a floor');
  place(defender, bomb.x, bomb.z);
  h.tick(); h.tick();
  assert.ok(bomb.defuseMs > 0, 'the defuse runs on the bomb\'s floor');
});

test('F5: Stronghold counts only the site\'s own floor', () => {
  const settings = { mode: 'sitehold', botCount: 0 };
  const h = createHarness({ humans: 2, settings });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  const [alpha] = h.clients.map((c) => h.player(c)).filter((p) => p.state.team === TEAM.ALPHA);
  assert.ok(alpha);
  const hill = activeHardpoint(h.match);
  const cx = (hill.min[0] + hill.max[0]) / 2;
  const cz = (hill.min[1] + hill.max[1]) / 2;
  // Stage the hold from nothing: the match seed is the room's CSPRNG, and the live window of
  // LIVE_AFTER can put a holder inside this hill on its own floor (alpha spawning in the hill
  // scored a point before this test staged anything, ~1 run in 10). Clear that accrual and put
  // every other holder far away, so the only question left is alpha's floor. (A downed player
  // counts as standing for its mode, CONTRACT 6.4 Revive — but alpha here is standing, above.)
  h.match.teamScores[0] = 0;
  h.match.teamScores[1] = 0;
  h.match.holdMs[0] = 0;
  h.match.holdMs[1] = 0;
  const others = [...h.match.players.values()].filter((p) => p !== alpha);
  for (let i = 0; i < 90; i++) {
    place(alpha, cx, cz, 10);
    for (const o of others) place(o, cx + 80, cz + 80, 10);
    h.tick();
  }
  assert.deepEqual(h.match.teamScores, [0, 0], 'a floor above holds nothing');
  place(alpha, cx, cz);
  for (const o of others) place(o, cx + 80, cz + 80);
  h.run(2);
  assert.ok(h.match.teamScores[0] > 0, 'on the site\'s floor the hold scores');
});

// --------------------------------------------------------------------- F6 --

test('F6: a bomb detonating on the match\'s final tick scores its round before the match ends', () => {
  const h = start({ humans: 3 });
  const bomb = plantBomb(h);
  const limit = Math.ceil(DEFAULT_DEMOLITION_ROUNDS / 2);
  h.match.teamScores[h.match.teamScores.indexOf(0)] = limit - 1;
  h.match.teamScores[bomb.attackers - 1] = limit - 1;
  h.match.teamScores[bomb.defenders - 1] = limit - 1;
  // The bomb's clock and the match's clock run out together.
  const expiry = h.match.time + 100;
  bomb.endsAt = expiry;
  h.match.matchEndsAt = expiry;
  h.run(1);
  assert.equal(bomb.state, BOMB_STATE.EXPLODED, 'the bomb got its final tick');
  assert.equal(h.match.phase, PHASE.POST, 'the match is over');
  assert.equal(h.match.teamScores[bomb.attackers - 1], limit, 'the decided round was scored first');
  assert.equal(h.match.result.winnerTeam, bomb.attackers);
  assert.equal(h.match.result.reason, 'score', 'the round, not the clock, decided the match');
});

test('blast LOS: a victim behind a wall inside the radius takes no blast damage', () => {
  const h = start({ humans: 4 });
  const bomb = plantBomb(h);
  const bystanders = [...h.match.players.values()].filter((p) => p.id !== bomb.carrierId && p.id !== bomb.plantedBy);
  assert.ok(bystanders.length >= 2, 'two bystanders to stage');
  // Stage the planted bomb just south of the office wall (z -5.25..-5): one victim in the
  // open on the south side, one inside the radius on the north side behind the wall.
  const world = h.match.world;
  Object.assign(bomb, { x: 13, y: 0, z: -3.8 });
  assert.ok(world.lineOfSight(bomb.x, bomb.y + 1, bomb.z, 13, 1, -1), 'staging: open spot really is open');
  assert.equal(world.lineOfSight(bomb.x, bomb.y + 1, bomb.z, 13, 1, -6.5), false, 'staging: walled spot really is walled');
  const [openP, walledP] = bystanders;
  place(openP, 13, -1);
  place(walledP, 13, -6.5);
  const openHp = openP.state.health;
  const walledHp = walledP.state.health;
  bomb.endsAt = h.match.time - 1;
  h.tick();
  assert.equal(bomb.state, BOMB_STATE.EXPLODED);
  assert.ok(openP.state.health < openHp || openP.state.downed || !openP.state.alive, 'the open victim takes the blast');
  assert.equal(walledP.state.health, walledHp, 'the walled victim is untouched');
  assert.equal(walledP.state.downed, false);
});
