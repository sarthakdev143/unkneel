// The round layer (CONTRACT 6.8): Demolition is the only mode played in rounds, and what a round
// leaves behind goes with it. The bomb is the round's - the next round gives it a new carrier and
// clears the plant and the defuse - the round's own score starts from nothing at the break, and the
// round that won the match keeps its ground: there is no break after the last point, so nobody is
// brought back for a match that is over.
//
// The ammo boxes and the dog tags a round used to leave on the ground are gone with their modes:
// Demolition is the only mode with a break, and its kills leave no box (the bomb lies where the
// carrier fell instead) and no tag (Kill Confirmed is gone with the wave of 2026-12-09).
//
// Every test here states a PROPERTY that holds under any seed.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { BOMB_STATE } from '../server/bomb.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, HEALTH_MAX, TEAM } from '../shared/constants.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live Demolition match with four humans: two a side, so one death does not wipe a side. */
function start() {
  // The limit is the rounds to win (6.8): a round mode takes no score limit of its own.
  const h = createHarness({ humans: 4, settings: { mode: 'bomb', botCount: 0, timeLimit: 10 } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE, 'the round is live');
  return h;
}

/** Kill `victim` with one fabricated hit. */
function die(match, victim, attackerId) {
  victim.state.alive = true;
  victim.state.health = HEALTH_MAX;
  victim.state.spawnProt = 0;
  applyDamage(match, victim, attackerId, 400, 'p9', 0,
    victim.state.x, victim.state.y + 1, victim.state.z,
    victim.state.x, victim.state.y + 1.6, victim.state.z);
}

/** The events of `kind` the client received. */
function ofKind(client, kind) {
  return client.events.filter((e) => e.type === kind);
}

test('the bomb is the round\'s: the next round gives it a new carrier and clears the plant', () => {
  const h = start();
  const [a, b, c, d] = h.clients;
  const bomb = h.match.bomb;
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'the round opens with the bomb carried');
  assert.equal(bomb.attackers, TEAM.ALPHA, 'the first round: ALPHA attacks');
  assert.equal(bomb.defenders, TEAM.BRAVO, 'and BRAVO defends');
  const carrier = h.match.players.get(bomb.carrierId);
  assert.ok(carrier && carrier.state.team === TEAM.ALPHA, 'an attacker carries it');
  // The carrier falls: the bomb lies where they fell, for the next attacker to take (6.10).
  die(h.match, carrier, h.player(c).id);
  h.run(0.2);
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'the bomb lies where the carrier fell');
  assert.equal(bomb.carrierId, 0, 'nobody carries it');
  // The round ends: the defenders are wiped out and the attackers take it.
  die(h.match, h.player(b), h.player(c).id);
  die(h.match, h.player(d), h.player(c).id);
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.PREROUND, 'the round ended and the break began');
  assert.equal(h.match.teamScores[0], 1, 'the round went to the attackers');
  // The break is over and the next round opens.
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.equal(h.match.phase, PHASE.LIVE, 'the next round is live');
  assert.equal(h.match.round, 2, 'the second round');
  assert.equal(bomb.attackers, TEAM.BRAVO, 'the sides swap who attacks');
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'the bomb is the new round\'s, not a leftover on the ground');
  const next = h.match.players.get(bomb.carrierId);
  assert.ok(next && next.state.team === TEAM.BRAVO, 'a new attacker carries it');
  assert.notEqual(bomb.carrierId, carrier.id, 'not the one who fell');
  assert.equal(bomb.plantMs, 0, 'the plant starts from nothing');
  assert.equal(bomb.defuseMs, 0, 'and so does the defuse');
  assert.ok(ofKind(a, 'bombcarry').length >= 2, 'and the client was told about the carrier in each round');
});

test('the round\'s score is the round\'s: a kill counts in it, and the break clears it', () => {
  const h = start();
  const [a, b, c, d] = h.clients;
  const pa = h.player(a);
  die(h.match, h.player(b), pa.id);
  h.run(0.2);
  assert.equal(pa.roundScore, 1, 'the kill is the score of the round in play (6.8)');
  assert.deepEqual(h.match.teamScores, [0, 0], 'and the side\'s own score counts the rounds won: none is over');
  // The round ends: the defenders are wiped out.
  die(h.match, h.player(d), pa.id);
  h.run(0.2);
  assert.equal(h.match.phase, PHASE.PREROUND, 'the round ended and the break began');
  assert.equal(h.match.teamScores[0], 1, 'the round was scored for the attackers');
  assert.equal(pa.roundScore, 0, 'the round\'s own score starts from nothing');
});

test('the round that won the match keeps its ground: there is no break after the last point', () => {
  const h = start();
  const [a, b, c, d] = h.clients;
  const pa = h.player(a);
  const spawns = ofKind(b, 'spawn').length;
  // ALPHA is one round short of the limit, and takes the last one: the match ends at once.
  h.match.teamScores[0] = h.match.settings.scoreLimit - 1;
  die(h.match, h.player(b), pa.id);
  die(h.match, h.player(d), pa.id);
  h.run(0.2);
  assert.equal(h.match.teamScores[0], h.match.settings.scoreLimit, 'the round was scored');
  assert.equal(h.match.phase, PHASE.POST, 'and the match ended at once, with no break');
  // No break: the round's dead stay dead, and nobody is brought back for a match that is over.
  assert.equal(ofKind(b, 'spawn').length, spawns, 'the round\'s dead are not brought back');
});
