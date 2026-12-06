// The prop collision is what is drawn (CONTRACT 13.5, the owner's 2026-12-07: "there are bugs
// where invisible edges of objects block the bullet, physics makes no sense there, the bullet
// should pass through the edges"). A bullet must pass through the open air of a prop and stop
// only at the material that is really there: under a table, over a bench, under a car, and down
// into the open bed of a pickup (which used to carry an invisible lid).
//
// Every case is a real trace through the shared collision world: the same code the server shoots
// with. The world is a flat yard with the prop in it and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, createBulletTrace } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { PEN_MIN_DAMAGE_MUL } from '../shared/constants.js';
import { simStatus } from '../shared/simStatus.js';

const st = simStatus();
const skip = st.world ? false : 'shared/sim/world.js is a placeholder';

/** A flat 60 x 60 m concrete yard (ground top at y = 0) plus the props `build` adds. */
function yard(build) {
  const b = new MapBuilder({ id: 'props', name: 'Props Yard' });
  b.bounds([-30, -0.5, -30], [30, 20, 30]);
  b.ground('concrete');
  if (build) build(b);
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
}

/**
 * One bullet through the world. `from` and `to` are the ends of the shot (a unit direction is
 * made of them). `penPower` is the weapon's penetration power.
 * @param {ReturnType<typeof yard>} world @param {number[]} from @param {number[]} to @param {number} [penPower]
 */
function shoot(world, from, to, penPower = 1.0) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const len = Math.hypot(dx, dy, dz);
  const trace = createBulletTrace();
  world.traceBullet(from[0], from[1], from[2], dx / len, dy / len, dz / len, len, penPower, trace);
  return { trace, impacts: trace.impacts.slice(0, trace.count), at: (i) => [trace.impacts[i].x, trace.impacts[i].y, trace.impacts[i].z] };
}

const near = (v, want, tol = 0.02) => Math.abs(v - want) <= tol;

test('a bullet under a table passes through it: the space under the top is air', { skip }, () => {
  const world = yard((b) => b.prop('table', 0, 0, 0));
  // A round through the open space under the top (the top is at 0.732, the legs are at the corners).
  const shot = shoot(world, [-3, 0.3, 0], [3, 0.3, 0]);
  assert.equal(shot.impacts.length, 0, `nothing may stop it: ${JSON.stringify(shot.at(0))}`);
  assert.equal(shot.trace.stopped, false, 'the bullet never stopped');
  // And the top itself is cover: a round at the top's height stops at the top's edge.
  const high = shoot(world, [-3, 0.75, 0], [3, 0.75, 0]);
  assert.ok(high.impacts.length >= 1, 'the top stops the round');
  assert.ok(near(high.at(0)[0], -0.798), `it stops at the top's edge, not in the air (${high.at(0)})`);
});

test('a bullet over a bench passes between the slats and stops at them', { skip }, () => {
  const world = yard((b) => b.prop('bench', 0, 0, 0));
  // The seat is at 0.408-0.448: a round above it flies over the bench.
  const over = shoot(world, [-3, 0.6, 0], [3, 0.6, 0]);
  assert.equal(over.impacts.length, 0, `nothing may stop it: ${JSON.stringify(over.at(0))}`);
  // And under it: the space between the two end frames is air (the frames themselves are iron).
  const under = shoot(world, [-0.5, 0.2, 0], [0.5, 0.2, 0]);
  assert.equal(under.impacts.length, 0, `nothing may stop it: ${JSON.stringify(under.at(0))}`);
  // The end frame is cast iron: it stops a round.
  const frame = shoot(world, [-3, 0.2, 0], [3, 0.2, 0]);
  assert.ok(frame.impacts.length >= 1, 'the end frame stops the round');
  assert.ok(near(frame.at(0)[0], -0.623), `it stops at the frame (\${frame.at(0)})`);
  // The seat is the only cover: a round at the seat's height stops at it.
  const seat = shoot(world, [-3, 0.43, 0], [3, 0.43, 0]);
  assert.ok(seat.impacts.length >= 1, 'the seat stops the round');
  assert.ok(near(seat.at(0)[0], -0.798), `it stops at the seat's edge (${seat.at(0)})`);
});

test('the pickup\'s load bed is open: a round goes down into it and stops at its floor', { skip }, () => {
  const world = yard((b) => b.prop('pickup', 0, 0, 0));
  // Straight down into the middle of the bed (the bed runs z 0.53 to 2.585).
  const down = shoot(world, [0, 3, 1.5], [0, 0, 1.5]);
  assert.ok(down.impacts.length >= 1, 'the bed\'s floor stops the round');
  assert.ok(near(down.at(0)[1], 0.64), `it stops at the bed's floor, not at an invisible lid (${down.at(0)})`);
  // Under the truck: the space under the bed is air (the underbody panel is at 0.39).
  const under = shoot(world, [-3, 0.2, 1.5], [3, 0.2, 1.5]);
  assert.equal(under.impacts.length, 0, `nothing may stop it: ${JSON.stringify(under.at(0))}`);
  // The bed's side wall is steel: a round into it spends its power and comes out the other side.
  const wall = shoot(world, [-3, 0.85, 1.5], [3, 0.85, 1.5]);
  assert.ok(wall.impacts.length >= 2, 'the wall is entered and left');
  assert.ok(near(wall.at(0)[0], -0.92), `it enters at the bed's outer wall (${wall.at(0)})`);
});

test('under a car is air, and its glass is penetrable', { skip }, () => {
  const world = yard((b) => b.prop('sedan', 0, 0, 0));
  // Under the car: nothing is drawn there, so nothing may stop a round.
  const under = shoot(world, [-3, 0.12, 0], [3, 0.12, 0]);
  assert.equal(under.impacts.length, 0, `nothing may stop it: ${JSON.stringify(under.at(0))}`);
  // Through the cabin's glass: the glass is penetrable (pen 0.35), the flank is not.
  const glass = shoot(world, [-3, 1.15, 0.3], [3, 1.15, 0.3]);
  assert.ok(glass.impacts.length >= 1, 'the glass is hit');
  assert.ok(near(glass.at(0)[0], -0.80), `it enters at the glass (${glass.at(0)})`);
  // The flank is steel: the round stops in the door.
  const flank = shoot(world, [-3, 0.6, 0.3], [3, 0.6, 0.3]);
  assert.ok(flank.impacts.length === 1, 'the flank stops the round');
  assert.ok(near(flank.at(0)[0], -0.87), `it stops at the door's skin (${flank.at(0)})`);
});

test('a desk has a knee hole: a round goes through it, and the top is cover', { skip }, () => {
  const world = yard((b) => b.prop('desk', 0, 0, 0));
  // The knee hole: under the top, between the panel leg and the pedestal.
  const knee = shoot(world, [-0.6, 0.4, 0], [0.2, 0.4, 0]);
  assert.equal(knee.impacts.length, 0, `nothing may stop it: ${JSON.stringify(knee.at(0))}`);
  // The top: cover.
  const top = shoot(world, [-3, 0.74, 0], [3, 0.74, 0]);
  assert.ok(top.impacts.length >= 1, 'the top stops the round');
  assert.ok(near(top.at(0)[0], -0.748), `it stops at the top's edge (${top.at(0)})`);
});

test('a round that grazes a thin panel still goes through it, a little weaker', { skip }, () => {
  // The wallbang case (the owner's "things like wallbang"): the top of a table is 4.4 cm of wood,
  // so a round crosses it and comes out with less power than it went in with.
  const world = yard((b) => b.prop('table', 0, 0, 0));
  const shot = shoot(world, [-3, 0.754, 0], [3, 0.754, 0]);
  assert.ok(shot.impacts.length >= 2, 'the top is entered and left');
  const mul = shot.impacts[0].mul;
  assert.ok(mul > PEN_MIN_DAMAGE_MUL && mul < 1, `the round comes out weaker (${mul})`);
  assert.ok(near(mul, PEN_MIN_DAMAGE_MUL + (1 - PEN_MIN_DAMAGE_MUL) * 0.8, 0.001), `the cost is the top's 0.2 (${mul})`);
});
