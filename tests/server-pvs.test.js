import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEAM } from '../shared/constants.js';
import { CollisionWorld } from '../shared/sim/world.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';
import { canSeePlayer, PVS_HEARING_RADIUS_M } from '../server/pvs.js';

function player(id, team, x, y, z) {
  const state = createPlayerState(id);
  resetForSpawn(state, x, y, z, 0, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  state.team = team;
  return { id, hasEntity: true, state, wanted: false, firingUntil: -1 };
}

test('canSeePlayer culls distant silent enemies behind solid walls while keeping teammates, firing, wanted and nearby enemies visible', () => {
  const world = new CollisionWorld({
    id: 'pvs-test',
    bounds: { min: [-60, -2, -60], max: [60, 20, 60] },
    solids: [
      { min: [-60, -1, -60], max: [60, 0, 60], surface: 'concrete', kind: 'floor' },
      // Thick wall at z = 0 between viewer (z = 20) and enemy (z = -20)
      { min: [-30, 0, -1], max: [30, 8, 1], surface: 'concrete', kind: 'wall' },
    ],
  });
  const match = { world, time: 1000, mode: { hasTeams: true } };
  const viewer = player(1, TEAM.ALPHA, 0, 0, 20);
  const farHidden = player(2, TEAM.BRAVO, 0, 0, -20);
  const teammate = player(3, TEAM.ALPHA, 0, 0, -20);
  const nearEnemy = player(4, TEAM.BRAVO, 0, 0, 20 - (PVS_HEARING_RADIUS_M - 2));

  assert.equal(canSeePlayer(match, viewer, farHidden), false, 'occluded distant silent enemy is culled');
  assert.equal(canSeePlayer(match, viewer, teammate), true, 'teammate is always visible');
  assert.equal(canSeePlayer(match, viewer, nearEnemy), true, 'close enemy within hearing radius is visible');

  farHidden.firingUntil = 1500;
  assert.equal(canSeePlayer(match, viewer, farHidden), true, 'firing enemy is revealed');
  farHidden.firingUntil = -1;
  farHidden.wanted = true;
  assert.equal(canSeePlayer(match, viewer, farHidden), true, 'wanted target is always revealed');
});

test('a viewer with no entity in the world (never loaded) sees nobody, whatever the exceptions', () => {
  const world = new CollisionWorld({
    id: 'pvs-test-unloaded',
    bounds: { min: [-60, -2, -60], max: [60, 20, 60] },
    solids: [{ min: [-60, -1, -60], max: [60, 0, 60], surface: 'concrete', kind: 'floor' }],
  });
  const match = { world, time: 1000, mode: { hasTeams: true } };
  // Seated in the match but never loaded/spawned: no entity, so no world position to see from.
  // Joining and staying unloaded must not become a free wallhack feed.
  const unloaded = { id: 9, hasEntity: false, state: createPlayerState(9), wanted: false, firingUntil: -1 };
  unloaded.state.team = TEAM.ALPHA;
  const teammate = player(3, TEAM.ALPHA, 0, 0, -20);
  const enemy = player(2, TEAM.BRAVO, 0, 0, -20);
  enemy.wanted = true;
  enemy.firingUntil = 1500;
  assert.equal(canSeePlayer(match, unloaded, teammate), false, 'not even teammates');
  assert.equal(canSeePlayer(match, unloaded, enemy), false, 'not firing or wanted enemies either');
});
