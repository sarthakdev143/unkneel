// A carrier who falls through the kill plane must not leave the bomb below the map
// (CONTRACT 6.10): the bomb is never lost and lies on the map until an attacker takes it.
// A below-bounds drop is moved to a valid attacker spawn, where a standing teammate can
// recover it; an ordinary drop stays exactly where the carrier fell.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  PHASE, SPAWN_PROTECTION, PREROUND_MS, KILL_PLANE_MARGIN, DEFAULT_DEMOLITION_ROUNDS, ZONE,
} from '../shared/constants.js';
import { BOMB_STATE } from '../server/bomb.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live Demolition match (round 1: ALPHA attacks). */
function start() {
  const settings = { mode: 'bomb', rounds: DEFAULT_DEMOLITION_ROUNDS, botCount: 0 };
  const h = createHarness({ humans: 4, settings, seed: 20261111 });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

/** The players of the attacking side that have a body. */
function attackers(h) {
  const bomb = h.match.bomb;
  return [...h.match.players.values()].filter((p) => p.hasEntity && p.state.team === bomb.attackers);
}

/** Put a player at a point, standing still. */
function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, onGround: true });
}

test('a carrier falling through the kill plane leaves the bomb on the map, and a standing teammate recovers it', () => {
  const h = start();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  const mate = attackers(h).find((p) => p.id !== carrier.id);
  assert.ok(mate, 'the attacking side has a teammate');
  const bounds = h.match.mapDef.bounds;
  // Keep the teammate away from the drop, so the recovery below is the test's own walk-over.
  place(mate, 0, 0, 0);
  // The carrier is below the kill plane: the next step kills them by 'world'.
  place(carrier, 0, bounds.min[1] - KILL_PLANE_MARGIN - 2, 0);
  h.tick();
  assert.equal(carrier.state.alive, false, 'the kill plane took the carrier');
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'the bomb dropped');
  assert.ok(
    bomb.x >= bounds.min[0] && bomb.x <= bounds.max[0]
      && bomb.y >= bounds.min[1] && bomb.y <= bounds.max[1]
      && bomb.z >= bounds.min[2] && bomb.z <= bounds.max[2],
    `the bomb is on the map, not below it (${bomb.x}, ${bomb.y}, ${bomb.z})`,
  );
  // A real standing attacker walks over it and takes it.
  place(mate, bomb.x, bomb.y, bomb.z);
  h.tick();
  assert.equal(mate.state.alive, true, 'the recovery spot does not kill the teammate');
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'the teammate picked it up');
  assert.equal(bomb.carrierId, mate.id);
});

test('an ordinary drop stays exactly where the carrier fell', () => {
  const h = start();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  for (const p of attackers(h)) if (p.id !== carrier.id) place(p, 15, 0, 10);
  place(carrier, 2, 0, 3);
  applyDamage(h.match, carrier, 0, 1000, 'fall', ZONE.NONE, 2, 1, 3, 2, 1, 3);
  assert.equal(carrier.state.alive, false, 'the fall took the carrier');
  assert.equal(bomb.state, BOMB_STATE.DROPPED);
  assert.deepEqual([bomb.x, bomb.y, bomb.z], [2, 0, 3], 'a valid drop is not moved');
});
