import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEAM } from '../shared/constants.js';
import { CollisionWorld } from '../shared/sim/world.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';
import { canSeePlayer, PVS_HEARING_WALK_M, PVS_HEARING_SPRINT_M } from '../server/pvs.js';

function player(id, team, x, y, z) {
  const state = createPlayerState(id);
  resetForSpawn(state, x, y, z, 0, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  state.team = team;
  return { id, hasEntity: true, state, wanted: false, firingUntil: -1 };
}

test('canSeePlayer culls distant silent enemies behind solid walls while keeping teammates, wanted and unoccluded enemies visible', () => {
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
  const nearEnemy = player(4, TEAM.BRAVO, 0, 0, 4);

  assert.equal(canSeePlayer(match, viewer, farHidden), false, 'occluded distant silent enemy is culled');
  assert.equal(canSeePlayer(match, viewer, teammate), true, 'teammate is always visible');
  assert.equal(canSeePlayer(match, viewer, nearEnemy), true, 'an unoccluded enemy is visible in the open');

  farHidden.firingUntil = 1500;
  assert.equal(canSeePlayer(match, viewer, farHidden), false, 'firing does not reveal a wall-hidden enemy');
  farHidden.firingUntil = -1;
  farHidden.wanted = true;
  assert.equal(canSeePlayer(match, viewer, farHidden), true, 'wanted target is always revealed');
});

test('PVS hearing exemption needs audible footsteps: walk 8 m, sprint 14 m, crouch steps queue no hearing', () => {
  assert.equal(PVS_HEARING_WALK_M, 8, 'walking steps carry 8 m');
  assert.equal(PVS_HEARING_SPRINT_M, 14, 'sprinting steps carry 14 m');
  const wall = { min: [-3, 0, -1], max: [3, 8, 1], surface: 'concrete', kind: 'wall' };
  const match = { world: visibilityWorld([wall]), time: 1000, mode: { hasTeams: true } };
  const viewer = player(1, TEAM.ALPHA, 0, 0, 4);

  const stationary = player(2, TEAM.BRAVO, 0, 0, -6);
  assert.equal(canSeePlayer(match, viewer, stationary), false, 'a stationary hidden enemy at 10 m is culled');

  const crouched = player(3, TEAM.BRAVO, 0, 0, -3);
  crouched.state.crouched = true;
  crouched.state.vx = 2;
  assert.equal(canSeePlayer(match, viewer, crouched), false, 'a crouch-moving hidden enemy at 7 m queues no hearing');

  const walking = player(4, TEAM.BRAVO, 0, 0, -3);
  walking.state.vx = 2;
  assert.equal(canSeePlayer(match, viewer, walking), true, 'a walking hidden enemy at 7 m is heard');

  const sprinting = player(5, TEAM.BRAVO, 0, 0, -9);
  sprinting.state.vx = 6;
  sprinting.state.sprinting = true;
  assert.equal(canSeePlayer(match, viewer, sprinting), true, 'a sprinting hidden enemy at 13 m is heard');

  const walkingFar = player(6, TEAM.BRAVO, 0, 0, -6);
  walkingFar.state.vx = 2;
  assert.equal(canSeePlayer(match, viewer, walkingFar), false, 'a walking hidden enemy at 10 m is beyond 8 m');

  const sprintingFar = player(7, TEAM.BRAVO, 0, 0, -11);
  sprintingFar.state.vx = 6;
  sprintingFar.state.sprinting = true;
  assert.equal(canSeePlayer(match, viewer, sprintingFar), false, 'a sprinting hidden enemy at 15 m is beyond 14 m');
});

function visibilityWorld(solids) {
  return new CollisionWorld({
    id: 'pvs-samples', bounds: { min: [-60, -2, -60], max: [60, 20, 60] },
    solids: [{ min: [-60, -1, -60], max: [60, 0, 60], surface: 'concrete', kind: 'floor' }, ...solids],
  });
}

test('PVS samples feet and shoulders instead of losing a target at a cover edge', () => {
  const viewer = player(1, TEAM.ALPHA, 0, 0, 20);
  const lowCover = { world: visibilityWorld([{ min: [-2, 1.2, -0.2], max: [2, 8, 0.2], surface: 'concrete', kind: 'wall' }]), time: 1000, mode: { hasTeams: true } };
  assert.equal(canSeePlayer(lowCover, viewer, player(2, TEAM.BRAVO, 0, 0, -20)), true, 'a ray below the floating cover sees the feet');
  const edgeCover = { world: visibilityWorld([{ min: [0.1, 0, 5], max: [3, 8, 5.4], surface: 'concrete', kind: 'wall' }]), time: 1000, mode: { hasTeams: true } };
  assert.equal(canSeePlayer(edgeCover, viewer, player(3, TEAM.BRAVO, 0.4, 0, -20)), true, 'the shoulder ray clears the door edge');
});

test('PVS linger retains a geometric sighting for 180ms without refreshing on misses', () => {
  const wall = { min: [-3, 0, -0.2], max: [3, 8, 0.2], surface: 'concrete', kind: 'wall' };
  const match = { world: visibilityWorld([wall]), time: 1000, mode: { hasTeams: true } };
  const viewer = player(1, TEAM.ALPHA, 0, 0, 20);
  const target = player(2, TEAM.BRAVO, 0, 0, -20);
  assert.equal(canSeePlayer(match, viewer, target), false, 'initially hidden targets have no linger');
  target.state.x = 5;
  assert.equal(canSeePlayer(match, viewer, target), true, 'peek establishes visibility');
  target.state.x = 0;
  match.time = 1179;
  assert.equal(canSeePlayer(match, viewer, target), true, 'retained inside the hysteresis window');
  match.time = 1300;
  assert.equal(canSeePlayer(match, viewer, target), false, 'misses did not refresh the timestamp');
  match.time = 1350;
  target.state.x = 5;
  assert.equal(canSeePlayer(match, viewer, target), true, 'a new peek starts a new window');
  target.state.x = 0;
  target.spawnedAt = 2000;
  assert.equal(canSeePlayer(match, viewer, target), false, 'a new life cannot inherit the old life linger');
});

test('canSeePlayer: bodiless viewers (spectator, loading) get every row; a bodied viewer is still culled', () => {
  // CONTRACT 4.5: the spectator feed is an accepted trusted role (the client camera is a free/orbit
  // director rig, so no geometric cull is correct for it). The gate is the seat, roomManager.join.
  const wall = { min: [-3, 0, -0.2], max: [3, 8, 0.2], surface: 'concrete', kind: 'wall' };
  const match = { world: visibilityWorld([wall]), time: 1000, mode: { hasTeams: true } };
  const hidden = player(2, TEAM.BRAVO, 0, 0, -20);
  const spectator = { id: 9, hasEntity: false, state: createPlayerState(9), wanted: false, firingUntil: -1, room: { spectator: true } };
  assert.equal(canSeePlayer(match, spectator, hidden), true, 'a spectator gets the wall-hidden enemy row');
  const loading = { id: 10, hasEntity: false, state: createPlayerState(10), wanted: false, firingUntil: -1, room: { spectator: false } };
  assert.equal(canSeePlayer(match, loading, hidden), true, 'a loading player still gets the full fallback (snapshot-pvs pins it)');
  const bodied = player(11, TEAM.ALPHA, 0, 0, 20);
  assert.equal(canSeePlayer(match, bodied, hidden), false, 'a bodied viewer in the same spot is culled as before');
  const bodilessTarget = { id: 12, hasEntity: false, state: createPlayerState(12), wanted: false, firingUntil: -1 };
  assert.equal(canSeePlayer(match, spectator, bodilessTarget), false, 'a target with no body is never sent to anyone');
});
