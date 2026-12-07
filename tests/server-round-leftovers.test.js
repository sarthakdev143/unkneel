// The round layer (CONTRACT 6.8): the round's leftovers go with it. The ammo boxes (6.4a) and the
// dog tags (6.4) a round left on the ground are cleared at the break, so the next round starts with
// the kit everybody was given: a leftover box would be a free magazine and a leftover tag a free
// confirm, handed to whoever walked over it first. A round that won the match has no break, so its
// ground stays as it lies for the end screen.
//
// Every test here states a PROPERTY that holds under any seed.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, HEALTH_MAX } from '../shared/constants.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live match of `mode` with four humans: two a side, so one death does not wipe a side. */
function start(mode) {
  // The limit is the rounds to win (6.8); 7 is a limit every mode played in rounds allows.
  const h = createHarness({ humans: 4, settings: { mode, botCount: 0, timeLimit: 10, scoreLimit: 7 } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE, 'the round is live');
  return h;
};

/** Kill `victim` with one fabricated hit. */
function die(match, victim, attackerId) {
  victim.state.alive = true;
  victim.state.health = HEALTH_MAX;
  victim.state.spawnProt = 0;
  applyDamage(match, victim, attackerId, 400, 'p9', 0,
    victim.state.x, victim.state.y + 1, victim.state.z,
    victim.state.x, victim.state.y + 1.6, victim.state.z);
};

/** The events of `kind` the client received. */
function ofKind(client, kind) {
  return client.events.filter((e) => e.type === kind);
};

test('the round\'s ammo boxes go with it: the break clears them, and the client is told', () => {
  const h = start('tdm');
  const [a, b, c, d] = h.clients;
  const pa = h.player(a);
  // One death does not wipe a side (four humans, two a side), so the round goes on with the box there.
  die(h.match, h.player(b), pa.id);
  h.run(0.2);
  assert.ok(h.match.ammoDrops.length > 0, 'the kill left a box on the ground');
  // The side that lost two is wiped out: the round ends and the break opens.
  die(h.match, h.player(d), pa.id);
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.PREROUND, 'the round ended and the break began');
  assert.equal(h.match.ammoDrops.length, 0, 'the round\'s boxes are gone');
  const dropped = ofKind(a, 'ammo').length;
  const taken = ofKind(a, 'ammotake').length;
  assert.equal(ofKind(a, 'ammoend').length, dropped - taken, 'every box that was not taken was ended, and the client heard it');
});

test('the round\'s dog tags go with it: the break clears them, and the client is told', () => {
  const h = start('killconfirmed');
  const [a, b, c, d] = h.clients;
  const pa = h.player(a);
  die(h.match, h.player(b), pa.id);
  h.run(0.2);
  assert.ok(h.match.tags.length > 0, 'the death left a tag on the ground');
  die(h.match, h.player(d), pa.id);
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.PREROUND, 'the round ended and the break began');
  assert.equal(h.match.tags.length, 0, 'the round\'s tags are gone');
  assert.ok(ofKind(a, 'tagend').length > 0, 'and the client heard about them');
});

test('the round that won the match keeps its ground: there is no break after the last point', () => {
  const h = start('tdm');
  const [a, b, c, d] = h.clients;
  const pa = h.player(a);
  // ALPHA is one round short of the limit, and takes the last one: the match ends at once.
  h.match.teamScores[0] = h.match.settings.scoreLimit - 1;
  die(h.match, h.player(b), pa.id);
  die(h.match, h.player(d), pa.id);
  h.run(0.2);
  assert.equal(h.match.teamScores[0], h.match.settings.scoreLimit, 'the round was scored');
  assert.equal(h.match.phase, PHASE.POST, 'and the match ended at once, with no break');
  assert.equal(ofKind(a, 'ammoend').length, 0, 'the ground stays as it lies for the end screen');
});
