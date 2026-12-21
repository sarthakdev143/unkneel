import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProjectile, createProjectileOut, launchProjectile, stepProjectile } from '../shared/sim/projectiles.js';
import { createWorld } from '../shared/sim/world.js';
import { loadMap } from '../shared/maps/index.js';
import { DT, PROJECTILE_RADIUS } from '../shared/constants.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { EQUIPMENT } from '../shared/weapons.js';
import { throwVelocity, throwOrigin } from '../shared/ballistics.js';

// The south lane of testrange (z = 14.7, x from -9 to about 5) is open asphalt with the
// ground at y = 0, so these throws behave the same on the placeholder world and the real one.
const ORIGIN = { x: -9, y: 1.5, z: 14.7 };
const EAST = -Math.PI / 2;

async function fly(kind, yaw, pitch, fuse) {
  const world = createWorld(await loadMap('testrange'));
  const eq = EQUIPMENT[kind];
  const o = throwOrigin({ x: 0, y: 0, z: 0 }, ORIGIN.x, ORIGIN.y, ORIGIN.z, yaw);
  const v = throwVelocity({ x: 0, y: 0, z: 0 }, yaw, pitch, eq, 0, 0);
  const p = launchProjectile(createProjectile(), 7, 3, { kind, ox: o.x, oy: o.y, oz: o.z, vx: v.x, vy: v.y, vz: v.z, fuse: fuse ?? eq.fuse });
  const out = createProjectileOut();
  const log = { ticks: 0, bounces: 0, firstBounceTick: -1, minY: Infinity, exploded: false, rested: false };
  for (let i = 0; i < 600 && p.alive; i++) {
    stepProjectile(p, world, DT, out);
    log.ticks++;
    for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz']) assert.ok(Number.isFinite(p[k]), `${k} finite`);
    log.minY = Math.min(log.minY, p.y);
    if (out.bounced) {
      log.bounces++;
      if (log.firstBounceTick < 0) log.firstBounceTick = log.ticks;
      assert.ok(out.speed > 1.5 && out.surface >= 0);
    }
    if (p.resting) log.rested = true;
    if (out.exploded) log.exploded = true;
  }
  return { p, log };
}

test('a grenade dropped on a forklift lands on the forklift, never on the player clip over it', () => {
  const b = new MapBuilder({ id: 'clip', name: 'Clip' });
  b.bounds([-6, -0.5, -6], [6, 8, 6]);
  b.ground('concrete');
  b.prop('forklift', 0, 0, 0, 0);
  const world = createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
  // Dropped from 5 m over the body (top 1.25 m) and over the mast (top 2.15 m).
  for (const [z, top] of [[0.4, 1.25], [-0.65, 2.15]]) {
    const p = launchProjectile(createProjectile(), 1, 1, { kind: 'frag', ox: 0, oy: 5, oz: z, vx: 0, vy: 0, vz: 0, fuse: 3 });
    const out = createProjectileOut();
    for (let i = 0; i < 150 && !p.resting; i++) stepProjectile(p, world, DT, out);
    assert.ok(p.resting, `z ${z}: comes to rest`);
    assert.ok(Math.abs(p.y - (top + PROJECTILE_RADIUS)) < 0.05, `z ${z}: rests on the ${top} m top, not in the air (y ${p.y.toFixed(3)})`);
  }
});

test('a frag flies, bounces on the ground, comes to rest and explodes when the fuse runs out', async () => {
  const { p, log } = await fly('frag', EAST, -0.5);
  assert.equal(p.id, 7);
  assert.equal(p.owner, 3);
  assert.equal(p.kindIndex, EQUIPMENT.frag.index);
  assert.ok(log.exploded && !p.alive);
  assert.ok(Math.abs(log.ticks * DT - EQUIPMENT.frag.fuse) <= DT + 1e-9, `explodes at the fuse (${log.ticks} ticks)`);
  assert.ok(log.bounces >= 1, 'at least one audible bounce');
  assert.ok(log.rested, 'ends up rolling on the floor');
  assert.ok(log.minY > -0.01, 'never sinks through the ground');
  assert.ok(Math.abs(p.y - PROJECTILE_RADIUS) < 0.08, `rests about one radius above the ground (y = ${p.y})`);
  const travelled = p.x - ORIGIN.x;
  assert.ok(travelled > 3 && travelled < 14, `lands a few metres ahead and rolls on (${travelled.toFixed(2)} m)`);
  assert.ok(Math.abs(p.z - ORIGIN.z) < 0.5, 'stays in its lane');
});

function stepWorld() {
  const b = new MapBuilder({ id: 'step', name: 'Step' });
  b.bounds([-6, -0.5, -6], [6, 8, 6]);
  b.ground('concrete');
  b.box([1, 0, -1], [2, 0.04, 1], 'concrete');
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
}

test('a rolling grenade cannot clip a step lower than its radius', () => {
  const world = stepWorld();
  const p = launchProjectile(createProjectile(), 1, 1, {
    kind: 'frag', ox: 0.8, oy: PROJECTILE_RADIUS + 0.005, oz: 0, vx: 10, vy: 0, vz: 0, fuse: 3,
  });
  stepProjectile(p, world, DT, createProjectileOut());
  assert.ok(p.x <= 0.95, `stopped by the 4 cm step before x = 1 (x ${p.x.toFixed(3)})`);
  assert.ok(p.vx < 0, 'bounced back off the step face');
});

test('a bounce reflects the velocity and spends the rest of the tick moving', () => {
  const world = stepWorld();
  const x0 = 0;
  const p = launchProjectile(createProjectile(), 1, 1, {
    kind: 'frag', ox: x0, oy: PROJECTILE_RADIUS + 0.002, oz: 0, vx: 6, vy: -10, vz: 0, fuse: 3,
  });
  const out = stepProjectile(p, world, DT, createProjectileOut());
  assert.ok(out.bounced, 'bounce reported');
  assert.ok(p.x > x0 + 0.05, `kept moving horizontally after the bounce (dx ${(p.x - x0).toFixed(3)})`);
  assert.ok(p.y > PROJECTILE_RADIUS + 0.015, `rose with the remaining tick time (y ${p.y.toFixed(3)})`);
});

test('projectile flight is deterministic and a cooked-out fuse detonates in the hand', async () => {
  const a = await fly('flash', EAST, -0.4);
  const b = await fly('flash', EAST, -0.4);
  assert.deepEqual(a.p, b.p);
  assert.deepEqual(a.log, b.log);
  const world = createWorld(await loadMap('testrange'));
  const p = launchProjectile(createProjectile(), 1, 2, { kind: 'frag', ox: 1, oy: 1.5, oz: 2, vx: 0, vy: 0, vz: 0, fuse: 0 });
  const out = stepProjectile(p, world, DT, createProjectileOut());
  assert.ok(out.exploded && !p.alive);
  assert.deepEqual([p.x, p.y, p.z], [1, 1.5, 2], 'explodes where it was released');
  // a dead projectile is inert
  const again = stepProjectile(p, world, DT, createProjectileOut());
  assert.ok(!again.exploded && !again.bounced && !again.lost);
});
