import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initMaps, getMap } from '../shared/maps/index.js';
import { CollisionWorld } from '../shared/sim/world.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';
import { predictThrowPath, createThrowPreview, THROW_PREVIEW_MAX_POINTS } from '../shared/sim/throwPreview.js';
import { createProjectile, createProjectileOut, launchProjectile, stepProjectile } from '../shared/sim/projectiles.js';
import { DT, MOVE, PROJECTILE_RADIUS, KILL_PLANE_MARGIN } from '../shared/constants.js';
import { EQUIPMENT, LETHAL_ID } from '../shared/weapons.js';
import { getEyePos, hullHeight } from '../shared/pose.js';
import { throwOrigin, throwVelocity } from '../shared/ballistics.js';

before(async () => {
  await initMaps({ build: true });
});

test('predictThrowPath traces a parabolic arc that lands on the floor and bounces off walls', () => {
  const map = getMap('testrange');
  const world = new CollisionWorld(map);
  const sp = map.spawns.alpha[0];
  const state = createPlayerState(1);
  resetForSpawn(state, sp.x, sp.y, sp.z, sp.yaw, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  const preview = createThrowPreview();

  predictThrowPath(state, sp.yaw, 0.25, world, 'frag', preview);
  assert.ok(preview.count >= 10, `expected >=10 arc points, got ${preview.count}`);
  assert.ok(preview.hasLanding, 'expected landing point');
  const dist = Math.hypot(preview.landX - sp.x, preview.landZ - sp.z);
  assert.ok(dist > 5, `expected throw distance > 5m, got ${dist}`);
});

// Replicated oracle for predictThrowPath (throwPreview.js:48-87): same origin clamp,
// velocity, fuse and launch, stepped tick-for-tick, sampling every 2 ticks exactly as
// the preview does. Returns the branch outcome the preview must mirror.
function oracleThrow(state, yaw, pitch, world, eqId) {
  const eq = EQUIPMENT[eqId] || EQUIPMENT[LETHAL_ID];
  const eye = { x: 0, y: 0, z: 0 };
  const vec = { x: 0, y: 0, z: 0 };
  getEyePos(eye, state);
  throwOrigin(vec, eye.x, eye.y, eye.z, yaw);
  const inset = PROJECTILE_RADIUS + 0.01;
  const reach = MOVE.HULL_HALF - inset;
  const top = state.y + hullHeight(state.crouched) - inset;
  const action = {
    kind: eq.id,
    ox: vec.x < state.x - reach ? state.x - reach : vec.x > state.x + reach ? state.x + reach : vec.x,
    oy: vec.y > top ? top : vec.y,
    oz: vec.z < state.z - reach ? state.z - reach : vec.z > state.z + reach ? state.z + reach : vec.z,
    vx: 0, vy: 0, vz: 0, fuse: 0,
  };
  throwVelocity(vec, yaw, pitch, eq, state.vx, state.vz);
  action.vx = vec.x; action.vy = vec.y; action.vz = vec.z;
  const left = eq.id === LETHAL_ID ? eq.fuse - state.cookTimer : eq.fuse;
  action.fuse = left > 0.1 ? left : 0.1;
  const proj = createProjectile();
  const pOut = createProjectileOut();
  launchProjectile(proj, -1, state.id, action);
  const sampled = [[proj.x, proj.y, proj.z]];
  let branch = 'capped';
  let final = null;
  const maxTicks = THROW_PREVIEW_MAX_POINTS * 2;
  for (let i = 1; i <= maxTicks && proj.alive; i++) {
    stepProjectile(proj, world, DT, pOut);
    if (i % 2 === 0 && sampled.length < THROW_PREVIEW_MAX_POINTS) sampled.push([proj.x, proj.y, proj.z]);
    if (proj.resting || pOut.exploded || pOut.lost) {
      branch = pOut.lost ? 'lost' : (proj.resting ? 'resting' : 'exploded');
      final = [proj.x, proj.y, proj.z];
      break;
    }
  }
  return { branch, final, sampled, bounces: null };
}

test('predictThrowPath landing contract: resting/exploded lands on the final step pos, lost falls back to the last sampled point', () => {
  // One wide floor (top y=0): case (a) a lobbed frag settles/explodes on it; case (b) the
  // same throw from the pad edge flies past the floor's edge and below the kill plane.
  const world = new CollisionWorld({
    id: 'throw-preview-contract',
    bounds: { min: [-60, 0, -60], max: [60, 30, 60] },
    solids: [{ min: [-30, -1, -30], max: [30, 0, 30], surface: 'concrete', kind: 'floor' }],
  });
  const state = createPlayerState(1);
  const preview = createThrowPreview();
  // The preview stores points in a Float32Array; 1e-4 is ~100x its resolution at these
  // ranges and still orders below the branch errors below (metres).
  const near = (a, b) => Math.abs(a - b) < 1e-4;

  // (a) exploded: land == final projectile position at the branch tick, exactly. A cooked
  // frag (0.11 s of fuse left) explodes mid-flight on an odd tick — 0.28 m past the last
  // sampled point — so this discriminates the branch assignment (`hasLanding = !lost`)
  // from its swap, which would fall back to the last sampled point instead.
  resetForSpawn(state, 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  state.onGround = true;
  state.cookTimer = EQUIPMENT.frag.fuse - 0.11;
  const a = oracleThrow(state, 0.3, 0.45, world, 'frag');
  assert.equal(a.branch, 'exploded', `case (a) oracle must explode, got ${a.branch}`);
  const aLast = a.sampled[a.sampled.length - 1];
  const aGap = Math.hypot(a.final[0] - aLast[0], a.final[1] - aLast[1], a.final[2] - aLast[2]);
  assert.ok(aGap > 0.1, `case (a) setup: final pos must sit clear of the last sampled point (gap ${aGap})`);
  predictThrowPath(state, 0.3, 0.45, world, 'frag', preview);
  assert.equal(preview.hasLanding, true, 'case (a) has a landing');
  assert.ok(near(preview.landX, a.final[0]) && near(preview.landY, a.final[1]) && near(preview.landZ, a.final[2]),
    `case (a) land (${preview.landX}, ${preview.landY}, ${preview.landZ}) must equal the final step pos (${a.final})`);

  // (b) lost: land == last sampled point (the fallback), NOT the lost position below the plane.
  resetForSpawn(state, 28, 0, 0, -Math.PI / 2, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  state.onGround = true;
  const b = oracleThrow(state, -Math.PI / 2, 0, world, 'frag');
  assert.equal(b.branch, 'lost', `case (b) oracle must go lost, got ${b.branch}`);
  assert.ok(b.final[1] < world.bounds.min[1] - KILL_PLANE_MARGIN, 'case (b) final pos is below the kill plane');
  predictThrowPath(state, -Math.PI / 2, 0, world, 'frag', preview);
  assert.equal(preview.hasLanding, true, 'case (b) falls back to a landing (last sampled)');
  const last = b.sampled[b.sampled.length - 1];
  assert.ok(near(preview.landX, last[0]) && near(preview.landY, last[1]) && near(preview.landZ, last[2]),
    `case (b) land (${preview.landX}, ${preview.landY}, ${preview.landZ}) must equal the last sampled point (${last})`);
});
