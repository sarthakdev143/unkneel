// Ammo drops: a kill by another player leaves a server-owned ammo box where the
// body fell, and the first living player in reach takes one magazine of reserve
// for the gun in its hands (CONTRACT 6.4a). Kills are fabricated with applyDamage.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, HEALTH_MAX, AMMO_DROP_LIFE_MS, AMMO_DROP_CAP } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live match of `mode` with two humans and no bots. */
function start(mode = 'tdm') {
  // Gun Game's ladder is its score limit: the room rejects one there.
  // The score limit is now the rounds to win (6.8), and Gun Game's ladder is its own limit.
  // One still bot sits on BRAVO, the side the test kills on: a kill that wipes a side ends the
  // round (6.8), and the break that follows would bring everybody back and spoil what is measured.
  const settings = { mode, botCount: 1, timeLimit: 10, ...(mode === 'gungame' ? {} : { scoreLimit: 9 }) };
  const h = createHarness({ humans: 2, settings });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.equal(h.match.mode.id, mode);
  return h;
}

/** Revive `victim` and kill them with `attackerId`. Returns the events that kill produced. */
function die(match, victim, attackerId, cause = 'kr7') {
  victim.state.alive = true;
  victim.state.health = HEALTH_MAX;
  victim.state.spawnProt = 0;
  const startAt = match.events.length;
  applyDamage(
    match, victim, attackerId, 400, cause, 0,
    victim.state.x, victim.state.y + 1, victim.state.z,
    victim.state.x, victim.state.y + 1.6, victim.state.z,
  );
  return match.events.slice(startAt);
}

/** Put `p` on `box` (a body point 0.9 m up is what a take measures from) and stop it moving. */
function standOn(p, box) {
  const s = p.state;
  s.x = box.x;
  s.y = box.y - 0.9;
  s.z = box.z;
  s.vx = 0;
  s.vy = 0;
  s.vz = 0;
  s.onGround = true;
}

function boxes(match) {
  assert.ok(Array.isArray(match.ammoDrops), 'the match owns its ammo boxes');
  return match.ammoDrops;
}

test('a kill drops one box at the death spot; a suicide, a fall and the world drop none', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  const list = boxes(h.match);
  assert.equal(list.length, 0);

  pb.state.x = 4;
  pb.state.z = -6;
  const events = die(h.match, pb, pa.id);
  assert.equal(list.length, 1, 'the kill left one box');
  assert.equal(list[0].x, 4, 'at the victim, not the killer');
  assert.equal(list[0].z, -6);
  assert.ok(events.some((e) => e.type === 'ammo' && e.id === list[0].id));

  die(h.match, pb, pb.id, 'kr7');
  assert.equal(list.length, 1, 'a suicide drops nothing');
  die(h.match, pb, 0, 'fall');
  assert.equal(list.length, 1, 'a fall or the world drops nothing');
});

test('Gun Game never drops a box', () => {
  const h = start('gungame');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  assert.equal(h.match.ammoDrops, null, 'the mode owns no boxes');
  die(h.match, pb, pa.id);
  assert.equal(h.match.ammoDrops, null);
});

test('RISE drops a box (its guided first match shows the feature)', () => {
  const h = start('rise');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  assert.equal(boxes(h.match).length, 0);
  die(h.match, pb, pa.id);
  assert.equal(boxes(h.match).length, 1);
});

test('a living player in reach takes one magazine of reserve, and the box goes', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  const list = boxes(h.match);
  die(h.match, pb, pa.id);
  const box = list[0];
  const s = pa.state;
  const def = WEAPONS[s.weapons[s.slot]];
  s.reserve[s.slot] = def.reserve - def.magSize;
  standOn(pa, box);
  const before = s.reserve[s.slot];
  const startAt = h.match.events.length;
  h.tick();
  assert.equal(list.length, 0, 'the box is taken');
  assert.equal(s.reserve[s.slot], before + def.magSize, 'one magazine of reserve');
  const take = h.match.events.slice(startAt).find((e) => e.type === 'ammotake');
  assert.ok(take, 'the take is announced');
  assert.equal(take.by, pa.id);
  assert.equal(take.slot, s.slot);
  assert.equal(take.rounds, def.magSize);
});

test('a player on a full spawn reserve still takes the box (the fresh-spawn case)', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  die(h.match, pb, pa.id);
  const s = pa.state;
  const def = WEAPONS[s.weapons[s.slot]];
  assert.equal(s.reserve[s.slot], def.reserve, 'a spawned player starts with a full reserve');
  standOn(pa, boxes(h.match)[0]);
  h.tick();
  assert.equal(s.reserve[s.slot], def.reserve + def.magSize, 'a magazine on top of the full reserve');
  assert.equal(boxes(h.match).length, 0, 'the box is taken');
});

test('the top-up is capped at twice the gun\'s spawn reserve', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  die(h.match, pb, pa.id);
  const s = pa.state;
  const def = WEAPONS[s.weapons[s.slot]];
  s.reserve[s.slot] = def.reserve * 2 - 1;
  standOn(pa, boxes(h.match)[0]);
  h.tick();
  assert.equal(s.reserve[s.slot], def.reserve * 2, 'only the last round fits');
  assert.equal(boxes(h.match).length, 0);
});

test('a reserve at the ceiling leaves the box for someone else', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  die(h.match, pb, pa.id);
  const s = pa.state;
  const def = WEAPONS[s.weapons[s.slot]];
  s.reserve[s.slot] = def.reserve * 2;
  standOn(pa, boxes(h.match)[0]);
  h.tick();
  assert.equal(s.reserve[s.slot], def.reserve * 2);
  assert.equal(boxes(h.match).length, 1, 'nothing to add, so nothing taken');
});

test('the lowest living id takes it when two are in reach', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  die(h.match, pb, pa.id);
  const box = boxes(h.match)[0];
  const [first, second] = h.match.order;
  for (const p of [first, second]) {
    const def = WEAPONS[p.state.weapons[p.state.slot]];
    p.state.reserve[p.state.slot] = def.reserve - def.magSize;
    standOn(p, box);
  }
  h.tick();
  assert.equal(boxes(h.match).length, 0, 'one box, one take');
  assert.equal(h.match.events.filter((e) => e.type === 'ammotake').at(-1).by, first.id, 'the lowest id wins');
  assert.equal(second.state.reserve[second.state.slot], WEAPONS[second.state.weapons[second.state.slot]].reserve - WEAPONS[second.state.weapons[second.state.slot]].magSize, 'the other took nothing');
});

test('a dead player in reach takes nothing', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  die(h.match, pb, pa.id);
  const box = boxes(h.match)[0];
  const s = pb.state;
  const def = WEAPONS[s.weapons[s.slot]];
  s.reserve[s.slot] = def.reserve - def.magSize;
  standOn(pb, box);
  h.tick();
  assert.equal(s.alive, false, 'the victim is still down');
  assert.equal(s.reserve[s.slot], def.reserve - def.magSize);
  assert.equal(boxes(h.match).length, 1, 'the box waits');
});

test('the break takes the round\'s boxes with it: the floor of the next round is clean', () => {
  // The boxes a round left on the ground go with it (6.8): the next round starts with the kit
  // everybody was given, and a leftover box would be a free magazine for whoever walks over it.
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  const list = boxes(h.match);
  const bot = [...h.match.players.values()].find((p) => p.room.isBot);
  die(h.match, pb, pa.id);
  assert.equal(list.length, 1, 'the kill left one box on the ground');
  for (const c of h.clients) c.events.length = 0;
  // BRAVO's last player goes down: the round is over and the break opens.
  die(h.match, bot, pa.id);
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.PREROUND, 'the round is over: the break');
  assert.equal(list.length, 0, 'the box went with the round');
  assert.ok(h.clients[0].events.some((e) => e.type === 'ammoend'), 'and the client is told it is gone');
});

test('a round that wins the match has no break: its ground stays as it lies for the end screen', () => {
  // The deciding round ends the match, and there is no break then: what the round left on the
  // ground stays there for the end screen (6.8).
  const h = createHarness({ humans: 2, settings: { botCount: 1, mode: 'tdm', scoreLimit: 3, timeLimit: 10 } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  const list = boxes(h.match);
  const bot = [...h.match.players.values()].find((p) => p.room.isBot);
  h.match.teamScores[0] = 2; // ALPHA is one round short of the limit
  die(h.match, pb, pa.id);
  assert.equal(list.length, 1, 'the kill left one box on the ground');
  die(h.match, bot, pa.id);
  assert.equal(list.length, 2, 'and the second kill another');
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.POST, 'the round won the match: it is over');
  assert.equal(list.length, 2, 'the ground stays as it lies');
});

test('a box expires after AMMO_DROP_LIFE_MS', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  die(h.match, pb, pa.id);
  const list = boxes(h.match);
  const box = list[0];
  const id = box.id;
  // Out of everyone's reach, as the dog-tag test does: nobody collects it first.
  box.x += 40;
  box.z += 40;
  for (const c of h.clients) c.events.length = 0;
  h.run(AMMO_DROP_LIFE_MS / 1000 - 1);
  assert.equal(list.length, 1, 'the box is still there just before 30 s');
  for (const c of h.clients) c.events.length = 0;
  h.run(1.3);
  assert.equal(list.length, 0, 'the box is gone');
  assert.ok(h.clients[0].events.some((e) => e.type === 'ammoend' && e.id === id));
});

test('at most AMMO_DROP_CAP boxes are kept; the oldest goes', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  const list = boxes(h.match);
  const firstId = [];
  for (let i = 0; i < AMMO_DROP_CAP + 1; i++) {
    die(h.match, pb, pa.id);
    firstId.push(list[0].id);
  }
  assert.equal(list.length, AMMO_DROP_CAP);
  assert.equal(list.some((t) => t.id === firstId[0]), false, 'the oldest is dropped');
  assert.ok(h.match.events.some((e) => e.type === 'ammoend' && e.id === firstId[0]));
});

test('a mid-match joiner is sent the live boxes on matchStart', () => {
  const h = start('tdm');
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  die(h.match, pb, pa.id);
  const info = h.match.getInfo();
  assert.deepEqual(info.ammoDrops, [{ id: 1, x: pb.state.x, y: h.match.ammoDrops[0].y, z: pb.state.z }]);
});
