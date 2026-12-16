// CollisionWorld: grid raycasts against a brute-force reference, bullet
// penetration, line of sight, masks, and the hull sweep (sliding, tunnelling,
// step-up, ground snap, ceilings) on purpose-built arenas and on testrange.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, createMoveResult, createRayHit, createBulletTrace, traceDamageMul } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { loadMap } from '../shared/maps/index.js';
import { RAY, SOLID, MOVE, MAX_PENETRATIONS, PEN_MIN_DAMAGE_MUL } from '../shared/constants.js';
import { WEAPONS, WEAPON_LIST } from '../shared/weapons.js';
import { getSurfaceByIndex, surfaceIndex } from '../shared/materials.js';
import { penetrationCost, penetrationDamageMul } from '../shared/ballistics.js';
import { mulberry32 } from '../shared/math.js';


const SKIN = 0.001;
const HW = MOVE.HULL_HALF;
const H = MOVE.HULL_STAND;

/** A flat 60 x 60 m concrete yard (ground top at y = 0) plus whatever `build` adds. */
function arena(build) {
  const b = new MapBuilder({ id: 'simtest', name: 'Sim Test' });
  b.bounds([-30, -0.5, -30], [30, 20, 30]);
  b.ground('concrete');
  if (build) build(b);
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
}

// ----------------------------------------------------------- references ----
/** Slab test written independently of the implementation (plain divisions, no grid). */
function slab(s, o, d) {
  let t0 = -Infinity;
  let t1 = Infinity;
  let axis = -1;
  let exitAxis = -1;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-12) {
      if (o[a] < s.min[a] || o[a] > s.max[a]) return null;
      continue;
    }
    let near = (s.min[a] - o[a]) / d[a];
    let far = (s.max[a] - o[a]) / d[a];
    if (near > far) [near, far] = [far, near];
    if (near > t0) {
      t0 = near;
      axis = a;
    }
    if (far < t1) {
      t1 = far;
      exitAxis = a;
    }
  }
  if (t0 > t1 || t1 <= 0) return null;
  return { tIn: Math.max(t0, 0), tOut: t1, rawIn: t0, axis: t0 >= 0 ? axis : -1, exitAxis };
}

function bruteRay(solids, o, d, maxDist, mask) {
  let best = null;
  for (let i = 0; i < solids.length; i++) {
    if (solids[i].flags & mask) continue;
    const h = slab(solids[i], o, d);
    if (!h || h.rawIn > maxDist) continue;
    if (!best || h.tIn < best.tIn) best = { ...h, solid: i };
  }
  return best;
}

function bruteTrace(solids, o, d, maxDist, penPower) {
  const hits = [];
  for (let i = 0; i < solids.length; i++) {
    if (solids[i].flags & RAY.BULLET) continue;
    const h = slab(solids[i], o, d);
    if (h && h.rawIn <= maxDist) hits.push({ ...h, solid: i });
  }
  hits.sort((a, b) => a.tIn - b.tIn || a.solid - b.solid);
  let impacts = [];
  let power = Math.max(penPower, 0);
  let pierced = 0;
  let endT = maxDist;
  let stopped = false;
  for (const h of hits) {
    const s = solids[h.solid];
    const cost = penPower > 0 && pierced < MAX_PENETRATIONS ? penetrationCost(getSurfaceByIndex(s.surfaceIndex), h.tOut - h.tIn, s.pen) : Infinity;
    if (!(cost <= power)) {
      impacts.push({ t: h.tIn, solid: h.solid, exit: false, mul: 0, axis: h.axis });
      impacts.sort((a, b) => a.t - b.t);
      impacts = impacts.slice(0, impacts.findIndex((im) => im.mul === 0 && im.solid === h.solid) + 1);
      endT = h.tIn;
      stopped = true;
      break;
    }
    power -= cost;
    const mul = penetrationDamageMul(power, penPower);
    impacts.push({ t: h.tIn, solid: h.solid, exit: false, mul, axis: h.axis });
    if (h.tOut <= maxDist) impacts.push({ t: h.tOut, solid: h.solid, exit: true, mul, axis: h.exitAxis });
    pierced++;
  }
  if (!stopped) impacts.sort((a, b) => a.t - b.t);
  for (let k = 1; k < impacts.length; k++) impacts[k].mul = Math.min(impacts[k].mul, impacts[k - 1].mul);
  return { impacts, endT, stopped };
}

function randomDir(rng) {
  for (;;) {
    const x = rng() * 2 - 1;
    const y = rng() * 2 - 1;
    const z = rng() * 2 - 1;
    const l = Math.hypot(x, y, z);
    if (l > 0.05 && l <= 1) return [x / l, y / l, z / l];
  }
}

function randomPoint(rng, b, margin = 0) {
  return [
    b.min[0] - margin + rng() * (b.max[0] - b.min[0] + 2 * margin),
    b.min[1] - margin + rng() * (Math.min(b.max[1], 8) - b.min[1] + 2 * margin),
    b.min[2] - margin + rng() * (b.max[2] - b.min[2] + 2 * margin),
  ];
}

// -------------------------------------------------------------- raycast ----
test('raycast agrees with a brute-force scan of every solid on 20k random rays', async () => {
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const rng = mulberry32(20240611);
  const hit = createRayHit();
  const masks = [RAY.BULLET, RAY.PLAYER, RAY.ALL];
  let hits = 0;
  let misses = 0;
  let insideStarts = 0;
  for (let n = 0; n < 20000; n++) {
    // A few rays start outside the map and outside the grid on purpose.
    const o = randomPoint(rng, map.bounds, n % 50 === 0 ? 12 : 0);
    const d = randomDir(rng);
    const maxDist = n % 7 === 0 ? 2 + rng() * 6 : n % 11 === 0 ? Infinity : 80;
    const mask = masks[n % 3];
    const ref = bruteRay(map.solids, o, d, maxDist, mask);
    const got = world.raycast(o[0], o[1], o[2], d[0], d[1], d[2], maxDist, mask, hit);
    const label = `ray ${n} from ${o} dir ${d} max ${maxDist} mask ${mask}`;
    if (ref && Math.abs(ref.rawIn - maxDist) < 1e-9) continue; // a hit exactly at the range limit may go either way
    assert.equal(got, ref !== null, label);
    if (!ref) {
      misses++;
      continue;
    }
    hits++;
    assert.ok(Math.abs(hit.t - ref.tIn) < 1e-9, `${label}: t ${hit.t} vs ${ref.tIn}`);
    assert.ok(hit.t >= 0 && hit.t <= maxDist);
    if (hit.solid !== ref.solid) {
      // Only acceptable for two solids entered at the very same distance.
      const other = slab(map.solids[hit.solid], o, d);
      assert.ok(other && Math.abs(other.tIn - ref.tIn) < 1e-9, `${label}: solid ${hit.solid} vs ${ref.solid}`);
      continue;
    }
    assert.equal(hit.surface, map.solids[ref.solid].surfaceIndex, label);
    assert.ok(Math.abs(hit.x - (o[0] + d[0] * ref.tIn)) < 1e-9 && Math.abs(hit.y - (o[1] + d[1] * ref.tIn)) < 1e-9 && Math.abs(hit.z - (o[2] + d[2] * ref.tIn)) < 1e-9, label);
    const normal = [hit.nx, hit.ny, hit.nz];
    assert.equal(Math.abs(hit.nx) + Math.abs(hit.ny) + Math.abs(hit.nz), 1, `${label}: axis-aligned unit normal`);
    assert.ok(normal[0] * d[0] + normal[1] * d[1] + normal[2] * d[2] < 0, `${label}: normal opposes the ray`);
    if (ref.axis >= 0) {
      assert.equal(Math.abs(normal[ref.axis]), 1, `${label}: normal axis`);
      // The hit point lies on that face of the solid.
      const s = map.solids[ref.solid];
      const face = normal[ref.axis] > 0 ? s.max[ref.axis] : s.min[ref.axis];
      assert.ok(Math.abs([hit.x, hit.y, hit.z][ref.axis] - face) < 1e-9, `${label}: point on the face`);
    } else {
      insideStarts++;
      assert.equal(hit.t, 0, `${label}: starts inside`);
      const dominant = Math.max(Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2]));
      assert.equal(Math.abs(normal[0] * d[0] + normal[1] * d[1] + normal[2] * d[2]), dominant, `${label}: inside start, normal on the dominant axis`);
    }
  }
  assert.ok(hits > 12000 && misses > 500 && insideStarts > 100, `mix of outcomes (${hits} hits, ${misses} misses, ${insideStarts} inside starts)`);
});

test('axis-aligned and planar rays (zero direction components) match the reference too', async () => {
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const rng = mulberry32(99);
  const hit = createRayHit();
  const r = Math.SQRT1_2;
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [r, 0, r], [-r, 0, r], [r, r, 0], [0, -r, -r], [r, 0, -r], [0, r, r]];
  let checked = 0;
  for (let n = 0; n < 6000; n++) {
    // Snap some origins to round coordinates: rays that run exactly along faces and cell borders.
    const o = randomPoint(rng, map.bounds).map((v) => (n % 3 === 0 ? Math.round(v * 2) / 2 : v));
    const d = dirs[n % dirs.length];
    const ref = bruteRay(map.solids, o, d, 100, RAY.BULLET);
    const got = world.raycast(o[0], o[1], o[2], d[0], d[1], d[2], 100, RAY.BULLET, hit);
    assert.equal(got, ref !== null, `ray ${n} from ${o} dir ${d}`);
    if (ref) {
      assert.ok(Math.abs(hit.t - ref.tIn) < 1e-9, `ray ${n} from ${o} dir ${d}: ${hit.t} vs ${ref.tIn}`);
      checked++;
    }
  }
  assert.ok(checked > 3000, `${checked} hits compared`);
});

test('ray edge cases: inside starts, surface starts, zero range, bad input', () => {
  const world = arena((b) => {
    b.box([4, 0, -1], [6, 2, 1], 'brick');
  });
  const hit = createRayHit();
  // Inside a solid: that solid at t = 0, normal opposing the ray along its dominant axis.
  assert.ok(world.raycast(5, 1, 0, 0.6, 0.8, 0, 10, RAY.ALL, hit));
  assert.deepEqual([hit.t, hit.nx, hit.ny, hit.nz, hit.x, hit.y, hit.z], [0, 0, -1, 0, 5, 1, 0]);
  assert.equal(world.solids[hit.solid].surface, 'brick');
  assert.equal(hit.surface, surfaceIndex('brick'));
  assert.ok(world.raycast(5, 1, 0, -1, 0, 0, 10, RAY.ALL, hit));
  assert.deepEqual([hit.t, hit.nx], [0, 1]);
  // (dominant axis of the direction, not the face nearest the origin)
  assert.ok(world.raycast(4.1, 1, 0, 0.6, 0.8, 0, 10, RAY.ALL, hit));
  assert.deepEqual([hit.t, hit.nx, hit.ny, hit.nz], [0, 0, -1, 0]);
  // Starting ON a face: going in hits at 0 with that face's normal, going out does not hit the solid.
  assert.ok(world.raycast(4, 1, 0, 1, 0, 0, 10, RAY.ALL, hit));
  assert.deepEqual([hit.t, hit.nx, hit.ny, hit.nz], [0, -1, 0, 0]);
  assert.equal(world.raycast(4, 1, 0, -1, 0, 0, 3, RAY.ALL, hit), false);
  // Exact distances and normals from outside.
  assert.ok(world.raycast(0, 1, 0, 1, 0, 0, 10, RAY.ALL, hit));
  assert.deepEqual([hit.t, hit.x, hit.nx], [4, 4, -1]);
  assert.ok(world.raycast(5, 6, 0, 0, -1, 0, 10, RAY.ALL, hit));
  assert.deepEqual([hit.t, hit.y, hit.ny], [4, 2, 1]);
  // Range limits: just short misses, exactly at the face hits.
  assert.equal(world.raycast(0, 1, 0, 1, 0, 0, 3.999, RAY.ALL, hit), false);
  assert.ok(world.raycast(0, 1, 0, 1, 0, 0, 4, RAY.ALL, hit));
  assert.equal(world.raycast(0, 1, 0, 1, 0, 0, 0, RAY.ALL, hit), false);
  // From far outside the grid, and pointing away from everything.
  assert.ok(world.raycast(-500, 1, 0, 1, 0, 0, Infinity, RAY.ALL, hit));
  assert.ok(Math.abs(hit.t - 504) < 1e-9);
  assert.equal(world.raycast(0, 50, 0, 0, 1, 0, Infinity, RAY.ALL, hit), false);
  assert.equal(world.raycast(0, 500, 0, 1, 0, 0, Infinity, RAY.ALL, hit), false);
  // Garbage in: no hit, no hang, no exception.
  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.equal(world.raycast(bad, 1, 0, 1, 0, 0, 10, RAY.ALL, hit), false);
    assert.equal(world.raycast(0, 1, 0, bad, 0, 0, 10, RAY.ALL, hit), false);
  }
  assert.equal(world.raycast(0, 1, 0, 1, 0, 0, NaN, RAY.ALL, hit), false);
  assert.equal(world.raycast(0, 1, 0, 0, 0, 0, 10, RAY.ALL, hit), false, 'zero direction outside any solid');
  // groundAt: standing height under a point; isCovered: something overhead.
  assert.ok(world.groundAt(5, 5, 0, 10, hit));
  assert.deepEqual([hit.y, hit.surface], [2, surfaceIndex('brick')]);
  assert.ok(world.groundAt(0, 5, 0, 10, hit));
  assert.deepEqual([hit.y, hit.surface], [0, surfaceIndex('concrete')]);
  assert.equal(world.groundAt(0, 5, 0, 4.9, hit), false);
  assert.ok(world.groundAt(0, 0, 0, 1, hit), 'a point exactly on the ground');
  assert.equal(hit.t, 0);
  // A player clip is ground for players, not for objects (smoke, bodies, debris: RAY.OBJECT).
  {
    const cb = new MapBuilder({ id: 'gclip', name: 'G' });
    cb.bounds([-5, -0.5, -5], [5, 6, 5]);
    cb.ground('concrete');
    cb.clip([-1, 0, -1], [1, 2, 1]);
    const cw = createWorld(cb.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
    assert.ok(cw.groundAt(0, 4, 0, 10, hit));
    assert.equal(hit.y, 2, 'players stand on the clip');
    assert.ok(cw.groundAt(0, 4, 0, 10, hit, RAY.OBJECT));
    assert.equal(hit.y, 0, 'objects fall through it to the ground');
  }
  // An empty world answers every query without solids.
  const empty = createWorld({ solids: [], bounds: { min: [-1, -1, -1], max: [1, 1, 1] } });
  assert.equal(empty.raycast(0, 0, 0, 1, 0, 0, 100, RAY.ALL, hit), false);
  assert.equal(empty.lineOfSight(0, 0, 0, 5, 5, 5), true);
  assert.equal(empty.overlapBox(-1, -1, -1, 1, 1, 1), false);
  const mv = empty.moveBox(0, 0, 0, HW, H, 1, -1, 1, MOVE.STEP_UP, createMoveResult());
  assert.deepEqual([mv.x, mv.y, mv.z, mv.onGround, mv.groundSolid, mv.hitX, mv.hitY, mv.hitZ], [1, -1, 1, false, -1, false, false, false]);
});

test('masks: barriers stop players not bullets, trim stops nothing, bulletPass props stop players only', async () => {
  const world = arena((b) => {
    b.barrier([4, 0, -2], [4.2, 3, 2]);
    b.trim([8, 0, -2], [8.2, 3, 2], 'wood_planks');
    b.box([12, 0, -2], [12.2, 3, 2], 'glass', { flags: SOLID.PLAYER_PASS });
    b.box([16, 0, -2], [16.2, 3, 2], 'concrete');
  });
  const hit = createRayHit();
  const cast = (mask) => (world.raycast(0, 1, 0, 1, 0, 0, 100, mask, hit) ? hit.t : -1);
  assert.equal(cast(RAY.ALL), 4, 'ALL hits the barrier first');
  assert.equal(cast(RAY.PLAYER), 4, 'the player mask hits the barrier');
  assert.equal(cast(RAY.BULLET), 12, 'bullets skip barrier and trim, hit the player-pass glass');
  assert.ok(world.raycast(5, 1, 0, 1, 0, 0, 100, RAY.PLAYER, hit));
  assert.equal(hit.t, 11, 'the player mask skips trim and player-pass solids');
  assert.ok(world.raycast(5, 1, 0, 1, 0, 0, 100, RAY.ALL, hit));
  assert.equal(hit.t, 3, 'ALL hits the trim');
  // Movement: stopped by the barrier, free through trim and player-pass solids, stopped by the wall.
  const mv = createMoveResult();
  world.moveBox(3, 0, 0, HW, H, 1, 0, 0, 0, mv);
  assert.ok(mv.hitX && Math.abs(mv.x - (4 - HW - SKIN)) < 1e-9);
  world.moveBox(7, 0, 0, HW, H, 12, 0, 0, 0, mv);
  assert.ok(mv.hitX && Math.abs(mv.x - (16 - HW - SKIN)) < 1e-9, `passes trim and glass, stops at concrete (x = ${mv.x})`);
  // Overlap queries follow the same masks; touching faces do not count.
  assert.equal(world.overlapBox(3.9, 0.5, -1, 4.1, 1, 1), true);
  assert.equal(world.overlapBox(3.9, 0.5, -1, 4.1, 1, 1, RAY.BULLET), false);
  assert.equal(world.overlapBox(7.9, 0.5, -1, 8.1, 1, 1), false, 'trim is not there for players');
  assert.equal(world.overlapBox(7.9, 0.5, -1, 8.1, 1, 1, RAY.ALL), true);
  assert.equal(world.overlapBox(3, 0.5, -1, 4, 1, 1), false, 'touching the barrier face');
  assert.equal(world.overlapBox(3, 0, -1, 3.5, 1, 1), false, 'resting on the ground');
  assert.equal(world.overlapBox(3, -0.001, -1, 3.5, 1, 1), true);
  // Line of sight: default mask is vision (bullets).
  assert.equal(world.lineOfSight(0, 1, 0, 10, 1, 0), true, 'barrier and trim do not block vision');
  assert.equal(world.lineOfSight(0, 1, 0, 14, 1, 0), false, 'glass does');
  assert.equal(world.lineOfSight(0, 1, 0, 10, 1, 0, RAY.PLAYER), false);
  assert.equal(world.lineOfSight(13, 1, 0, 20, 1, 0), false);
  assert.equal(world.lineOfSight(13, 1, 0, 16, 1, 0), true, 'the open segment ends ON the wall face');
  assert.equal(world.lineOfSight(16.2, 1, 0, 20, 1, 0), true, 'and may start on one');
  assert.equal(world.lineOfSight(16.1, 1, 0, 20, 1, 0), false, 'starting inside a solid is blocked');
  assert.equal(world.lineOfSight(3, 1, 0, 3, 1, 0), true, 'degenerate segment');

  // The same on real map data: chain-link fence and railing props.
  const map = await loadMap('testrange');
  const range = createWorld(map);
  const fence = map.solids.find((s) => s.kind === 'prop' && map.props[s.prop].type === 'fence_chainlink');
  assert.ok(fence.flags & SOLID.BULLET_PASS);
  const fx = (fence.min[0] + fence.max[0]) / 2;
  assert.equal(range.lineOfSight(fx, 1, fence.min[2] - 1, fx, 1, fence.max[2] + 1), true, 'you can see through the fence');
  assert.equal(range.lineOfSight(fx, 1, fence.min[2] - 1, fx, 1, fence.max[2] + 1, RAY.PLAYER), false, 'a grenade cannot fly through it');
  range.moveBox(fx, 0, fence.min[2] - 1, HW, H, 0, 0, 3, MOVE.STEP_UP, mv);
  assert.ok(mv.hitZ && mv.z < fence.min[2] - HW, 'and nobody walks through it');
  // Roofs: inside the office is covered, the yard is not, and the perimeter barrier above does not count.
  assert.equal(range.isCovered(13, 1, -8), true);
  assert.equal(range.isCovered(-10, 1, -13), false);
  assert.equal(range.isCovered(13, 1, -8, 0.5), false, 'nothing within half a metre');
});

test('lineOfSight agrees with the brute-force reference on 6k random segments', async () => {
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const rng = mulberry32(31337);
  let clear = 0;
  let blocked = 0;
  for (let n = 0; n < 6000; n++) {
    const a = randomPoint(rng, map.bounds);
    const b = n % 4 === 0 ? a.map((v) => v + (rng() - 0.5) * 3) : randomPoint(rng, map.bounds);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len, (b[2] - a[2]) / len];
    const mask = n % 2 ? RAY.BULLET : RAY.PLAYER;
    let expected = true;
    let marginal = false;
    for (const s of map.solids) {
      if (s.flags & mask) continue;
      const h = slab(s, a, d);
      if (!h) continue;
      if (Math.abs(h.rawIn - len) < 1e-9) marginal = true;
      else if (h.rawIn < len) expected = false;
    }
    if (marginal) continue;
    assert.equal(world.lineOfSight(a[0], a[1], a[2], b[0], b[1], b[2], mask), expected, `segment ${n} ${a} -> ${b}`);
    if (expected) clear++;
    else blocked++;
  }
  assert.ok(clear > 500 && blocked > 2000, `${clear} clear, ${blocked} blocked`);
});

// ----------------------------------------------------------- firstSolid ----
test('firstSolid agrees with raycast and lineOfSight on 2k random segments', async () => {
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const rng = mulberry32(4242);
  const hit = createRayHit();
  const out = { solid: -1, surface: 0, t: 0, x: 0, y: 0, z: 0, thickness: 0 };
  let solid = 0;
  let clear = 0;
  for (let n = 0; n < 2000; n++) {
    const a = randomPoint(rng, map.bounds);
    const b = n % 4 === 0 ? a.map((v) => v + (rng() - 0.5) * 3) : randomPoint(rng, map.bounds);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) continue;
    const mask = [RAY.BULLET, RAY.PLAYER, RAY.ALL][n % 3];
    const blocked = world.firstSolid(a[0], a[1], a[2], b[0], b[1], b[2], out, mask);
    assert.equal(blocked, !world.lineOfSight(a[0], a[1], a[2], b[0], b[1], b[2], mask), `segment ${n} agrees with lineOfSight`);
    const cast = world.raycast(a[0], a[1], a[2], dx / len, dy / len, dz / len, len, mask, hit);
    if (!blocked) {
      assert.ok(!cast || hit.t >= len - 1e-9, `segment ${n}: clear means raycast finds nothing on the open segment`);
      clear++;
      continue;
    }
    solid++;
    assert.ok(cast, `segment ${n}: raycast sees the solid firstSolid reports`);
    assert.equal(out.solid, hit.solid, `segment ${n}: nearest solid`);
    assert.equal(out.surface, hit.surface, `segment ${n}: surface`);
    assert.ok(Math.abs(out.t - hit.t) < 1e-9, `segment ${n}: t ${out.t} vs ${hit.t}`);
    assert.ok(
      Math.abs(out.x - hit.x) < 1e-9 && Math.abs(out.y - hit.y) < 1e-9 && Math.abs(out.z - hit.z) < 1e-9,
      `segment ${n}: hit point`,
    );
    assert.ok(out.t >= 0 && out.t < len, `segment ${n}: t ${out.t} on the open segment`);
    assert.ok(out.thickness > 0 && out.thickness <= len - out.t + 1e-9, `segment ${n}: thickness ${out.thickness} inside the segment`);
  }
  assert.ok(solid > 500 && clear > 50, `${solid} blocked, ${clear} clear`);
});

test('firstSolid thickness: the solid crossed along the segment, clamped to it', () => {
  const world = arena((b) => {
    b.box([4, 0, -4], [4.2, 3, 4], 'concrete'); // a wall 0.2 m thick in x
    b.box([8, 0, -1], [12, 3, 1], 'concrete'); // 4 m thick in x
  });
  const out = { solid: -1, surface: 0, t: 0, x: 0, y: 0, z: 0, thickness: 0 };
  // Square on: t = 4, thickness = the wall's 0.2 m.
  assert.ok(world.firstSolid(0, 1, 0, 10, 1, 0, out));
  assert.ok(Math.abs(out.t - 4) < 1e-9, `t ${out.t}`);
  assert.ok(Math.abs(out.x - 4) < 1e-9 && Math.abs(out.y - 1) < 1e-9 && Math.abs(out.z) < 1e-9, 'hit point');
  assert.ok(Math.abs(out.thickness - 0.2) < 1e-9, `thickness ${out.thickness}`);
  // At 45° the same wall is crossed for 0.2 / cos 45 = 0.283 m.
  assert.ok(world.firstSolid(0, 1, -4, 8, 1, 4, out));
  assert.ok(out.thickness > 0.2, `an angled crossing is longer (${out.thickness})`);
  assert.ok(Math.abs(out.thickness - 0.2 * Math.SQRT2) < 1e-9, `45° crossing ${out.thickness}`);
  // A solid deeper than the segment: thickness stops at the segment's end.
  assert.ok(world.firstSolid(6, 1, 0, 9, 1, 0, out));
  assert.ok(Math.abs(out.t - 2) < 1e-9, `t ${out.t}`);
  assert.ok(Math.abs(out.thickness - 1) < 1e-9, `clamped to the segment (${out.thickness})`);
  assert.ok(out.thickness <= 9 - 6 - out.t + 1e-9);
  // The first solid only: the far wall adds nothing.
  assert.ok(world.firstSolid(0, 1, 0, 20, 1, 0, out));
  assert.ok(Math.abs(out.thickness - 0.2) < 1e-9, `first solid only (${out.thickness})`);
});

test('firstSolid: the open segment, an inside start, a degenerate segment and masks', () => {
  const world = arena((b) => {
    b.barrier([4, 0, -2], [4.2, 3, 2]);
    b.box([12, 0, -2], [12.2, 3, 2], 'glass', { flags: SOLID.PLAYER_PASS });
  });
  const out = { solid: -1, surface: 0, t: 0, x: 0, y: 0, z: 0, thickness: 0 };
  const probe = (ax, ay, az, bx, by, bz, mask) => world.firstSolid(ax, ay, az, bx, by, bz, out, mask);
  assert.equal(probe(10, 1, 0, 12, 1, 0), false, 'the open segment ends ON the wall face');
  assert.equal(probe(12.2, 1, 0, 20, 1, 0), false, 'and may start on one');
  assert.equal(probe(12.1, 1, 0, 20, 1, 0), true, 'starting inside a solid hits at t = 0');
  assert.equal(out.t, 0);
  assert.ok(Math.abs(out.x - 12.1) < 1e-9 && Math.abs(out.thickness - 0.1) < 1e-9, `inside start thickness ${out.thickness}`);
  assert.equal(probe(3, 1, 0, 3, 1, 0), false, 'degenerate segment');
  // Masks: vision (the default) passes the barrier and stops at the glass; players stop at the barrier.
  assert.equal(probe(0, 1, 0, 6, 1, 0), false, 'vision passes the barrier');
  assert.equal(probe(0, 1, 0, 13, 1, 0), true, 'vision stops at the glass');
  assert.ok(Math.abs(out.t - 12) < 1e-9, `vision t ${out.t}`);
  assert.equal(probe(0, 1, 0, 13, 1, 0, RAY.PLAYER), true, 'players stop at the barrier');
  assert.ok(Math.abs(out.t - 4) < 1e-9, `player t ${out.t}`);
  // No allocation when the caller owns `out`: the same object is filled again.
  const again = { solid: -1, surface: 0, t: 0, x: 0, y: 0, z: 0, thickness: 0 };
  assert.ok(world.firstSolid(0, 1, 0, 13, 1, 0, again, RAY.PLAYER));
  assert.equal(again.solid, out.solid);
  assert.equal(again.surface, out.surface);
});

// -------------------------------------------------------- sight blockers ----
test('sightLine: a sight blocker stops the eye and nothing else; lineOfSight, bullets and bodies are unchanged', () => {
  const world = arena((b) => {
    // A bush on the line x = 0 (its dense core, about 0.05 .. 0.8 m), a cloth screen at x = 6, a wall at x = 12.
    b.prop('bush', 0, 0, 0, 30);
    b.trim([6, 0.9, -1], [6.05, 2.2, 1], 'fabric', { sight: true });
    b.box([12, 0, -1], [12.3, 3, 1], 'concrete');
  });
  assert.equal(world.sightBlockers.length, 2, 'one blocker for the bush, one for the screen');
  // Through the bush core: the eye is stopped, a bullet and a body are not.
  assert.equal(world.sightLine(-3, 0.4, 0, 3, 0.4, 0), false, 'the bush hides what is behind it');
  assert.equal(world.sightBlocked(-3, 0.4, 0, 3, 0.4, 0), true);
  assert.equal(world.lineOfSight(-3, 0.4, 0, 3, 0.4, 0), true, 'lineOfSight (the bullet mask) still passes the bush');
  const hit = createRayHit();
  assert.equal(world.raycast(-3, 0.4, 0, 1, 0, 0, 6, RAY.ALL, hit), false, 'no solid there at all, whatever the mask');
  const trace = world.traceBullet(-3, 0.4, 0, 1, 0, 0, 6, 0, createBulletTrace());
  assert.equal(trace.count, 0, 'a bullet flies through');
  const mv = createMoveResult();
  world.moveBox(-2, 0, 0, HW, H, 4, 0, 0, 0, mv);
  assert.equal(mv.hitX, false, 'and so does a body');
  // Over the bush, and under or over the screen: clear.
  assert.equal(world.sightLine(-3, 1.3, 0, 3, 1.3, 0), true, 'over the bush');
  assert.equal(world.sightLine(3, 0.5, 0, 9, 0.5, 0), true, 'under the screen');
  assert.equal(world.sightLine(3, 1.5, 0, 9, 1.5, 0), false, 'through the screen');
  assert.equal(world.lineOfSight(3, 1.5, 0, 9, 1.5, 0), true);
  // The world still blocks: sightLine is lineOfSight AND no sight blocker.
  assert.equal(world.sightLine(9, 1.5, 0, 15, 1.5, 0), false, 'the wall');
  assert.equal(world.sightBlocked(9, 1.5, 0, 15, 1.5, 0), false, 'which is no sight blocker');
  // The open segment, as lineOfSight: ending on a face is clear, starting or ending inside is not.
  assert.equal(world.sightLine(3, 1.5, 0, 6, 1.5, 0), true, 'ends on the screen face');
  assert.equal(world.sightLine(6.05, 1.5, 0, 9, 1.5, 0), true, 'starts on its far face');
  assert.equal(world.sightLine(6.02, 1.5, 0, 9, 1.5, 0), false, 'an eye inside a blocker sees nothing');
  assert.equal(world.sightLine(3, 1.5, 0, 6.02, 1.5, 0), false, 'nor is a point inside one seen');
  assert.equal(world.sightLine(-2, 0.4, 0, -2, 0.4, 0), true, 'degenerate segment');
  // A map without blockers: sightLine is exactly lineOfSight.
  const bare = arena((b) => b.box([4, 0, -1], [4.2, 3, 1], 'concrete'));
  assert.equal(bare.sightBlockers.length, 0);
  assert.equal(bare.sightLine(0, 1, 0, 3, 1, 0), true);
  assert.equal(bare.sightLine(0, 1, 0, 6, 1, 0), false);
});

test('sightLine agrees with the brute-force reference (solids and blockers) on 6k random segments of sandhaven', async () => {
  const map = await loadMap('sandhaven');
  const world = createWorld(map);
  assert.ok(map.sightBlockers.length > 50, `sandhaven has its bushes, awnings and washing (${map.sightBlockers.length})`);
  const rng = mulberry32(4711);
  let clear = 0;
  let blocked = 0;
  let byBlocker = 0;
  for (let n = 0; n < 6000; n++) {
    // Most segments run near a blocker, at the heights people stand and look.
    const s = map.sightBlockers[n % map.sightBlockers.length];
    const c = [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2, (s.min[2] + s.max[2]) / 2];
    const a = [c[0] + (rng() - 0.5) * 16, c[1] + (rng() - 0.5) * 3, c[2] + (rng() - 0.5) * 16];
    const b = [2 * c[0] - a[0] + (rng() - 0.5) * 2, 2 * c[1] - a[1] + (rng() - 0.5) * 2, 2 * c[2] - a[2] + (rng() - 0.5) * 2];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len, (b[2] - a[2]) / len];
    let expected = true;
    let viaBlocker = false;
    let marginal = false;
    const visit = (box, isBlocker) => {
      const h = slab(box, a, d);
      if (!h) return;
      if (Math.abs(h.rawIn - len) < 1e-9 || Math.abs(h.tOut) < 1e-9) marginal = true;
      else if (h.rawIn < len) {
        expected = false;
        if (isBlocker) viaBlocker = true;
      }
    };
    for (const solid of map.solids) if (!(solid.flags & RAY.BULLET)) visit(solid, false);
    for (const blocker of map.sightBlockers) visit(blocker, true);
    if (marginal) continue;
    assert.equal(world.sightLine(a[0], a[1], a[2], b[0], b[1], b[2]), expected, `segment ${n} ${a} -> ${b}`);
    if (expected) clear++;
    else blocked++;
    if (viaBlocker) byBlocker++;
  }
  // Coverage floor (not correctness): both branches must be exercised deeply. Sandhaven shrank
  // 82 -> 70 m deep (2026-12-17 transit fix), so the same seeded sampling finds fewer clear
  // segments (304 -> 278); 250 keeps the clear branch substantial without letting a stale map pass.
  assert.ok(clear > 250 && blocked > 1000 && byBlocker > 500, `${clear} clear, ${blocked} blocked, ${byBlocker} by a blocker`);
});

// -------------------------------------------------------------- bullets ----
test('traceBullet: entry and exit distances give the true path length at any angle', () => {
  // A 0.1 m wood wall (x 4.95 .. 5.05), 4 m high.
  const world = arena((b) => {
    b.wall([5, -25], [5, 25], { height: 4, thickness: 0.1, surface: 'wood_planks' });
  });
  const trace = createBulletTrace();
  const kr7 = WEAPONS.kr7;
  for (const yawDeg of [0, 15, 30, 45, 60]) {
    for (const pitchDeg of [0, 6, -6]) {
      const yaw = (yawDeg * Math.PI) / 180;
      const pitch = (pitchDeg * Math.PI) / 180;
      const d = [Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch)];
      world.traceBullet(0, 2, 0, d[0], d[1], d[2], 60, kr7.penPower, trace);
      const thickness = 0.1 / d[0];
      const label = `yaw ${yawDeg} pitch ${pitchDeg}`;
      assert.ok(trace.count >= 2, label);
      const [entry, exit] = trace.impacts;
      assert.equal(entry.exit, false);
      assert.equal(exit.exit, true);
      assert.equal(entry.solid, exit.solid);
      assert.ok(Math.abs(entry.t - 4.95 / d[0]) < 1e-9, `${label}: entry ${entry.t}`);
      assert.ok(Math.abs(exit.t - entry.t - thickness) < 1e-9, `${label}: thickness ${exit.t - entry.t} vs ${thickness}`);
      assert.ok(Math.abs(entry.x - 4.95) < 1e-9 && Math.abs(exit.x - 5.05) < 1e-9, `${label}: holes on the two faces`);
      assert.deepEqual([entry.nx, entry.ny, entry.nz], [-1, 0, 0], 'entry normal faces the shooter');
      assert.deepEqual([exit.nx, exit.ny, exit.nz], [1, 0, 0], 'exit normal points out along the ray');
      assert.equal(entry.surface, surfaceIndex('wood_planks'));
      // cost = penCost(3 per metre) * path; damage multiplier from the power left.
      const cost = 3 * thickness;
      const mul = PEN_MIN_DAMAGE_MUL + (1 - PEN_MIN_DAMAGE_MUL) * ((kr7.penPower - cost) / kr7.penPower);
      assert.ok(Math.abs(entry.mul - mul) < 1e-9 && exit.mul === entry.mul, `${label}: mul ${entry.mul} vs ${mul}`);
      assert.equal(traceDamageMul(trace, entry.t - 0.01), 1, 'full damage in front of the wall');
      assert.ok(Math.abs(traceDamageMul(trace, exit.t + 0.5) - mul) < 1e-9, 'reduced damage behind it');
    }
  }
  // Too oblique: the path exceeds MAX_PEN_PATH (0.3 m) and the bullet stops in the wall.
  const yaw = (75 * Math.PI) / 180;
  world.traceBullet(0, 2, 0, Math.cos(yaw), 0, Math.sin(yaw), 60, WEAPONS.longbow.penPower, trace);
  assert.equal(trace.count, 1);
  assert.deepEqual([trace.stopped, trace.impacts[0].exit, trace.impacts[0].mul], [true, false, 0]);
  assert.ok(Math.abs(trace.endT - 4.95 / Math.cos(yaw)) < 1e-9);
  assert.equal(traceDamageMul(trace, trace.endT + 1), 0);
  // Over the wall: nothing in the way.
  world.traceBullet(0, 1.2, 0, Math.cos(0.7), Math.sin(0.7), 0, 20, 1, trace);
  assert.deepEqual([trace.count, trace.stopped, trace.endT], [0, false, 20]);
});

test('traceBullet: power budget, the penetration limit, overlaps and range ends', () => {
  const world = arena((b) => {
    // Four 2 cm plywood sheets one metre apart, then concrete.
    for (const x of [2, 3, 4, 5]) b.wall([x, -3], [x, 3], { height: 3, thickness: 0.02, surface: 'wood_planks' });
    b.wall([8, -3], [8, 3], { height: 3, thickness: 0.4, surface: 'concrete' });
    // A fixed-cost solid, an impenetrable fixed-cost solid and a free one, on another lane.
    b.box([2, 0, 10], [2.5, 3, 12], 'wood_crate', { pen: 0.3 });
    b.box([4, 0, 10], [4.5, 3, 12], 'fabric', { pen: 0 });
    b.box([6, 0, 10], [6.5, 3, 12], 'wood_crate', { pen: Infinity });
    // Overlapping solids on a third lane: a crate half sunk into a thin wall.
    b.wall([3, 19], [3, 23], { height: 3, thickness: 0.1, surface: 'wood_planks' }); // x 2.95 .. 3.05
    b.box([3, 0, 20], [3.6, 3, 22], 'wood_crate', { pen: 0.2 }); // enters inside the wall
    // Nested solids on a fourth lane: a small block wholly inside a 12 m long one (several grid cells).
    b.box([2, 0, -22], [14, 3, -18], 'fabric', { pen: 0.1 });
    b.box([3, 0, -21], [3.5, 3, -19], 'wood_crate', { pen: 0.1 });
    b.box([16, 0, -22], [16.5, 3, -18], 'concrete');
  });
  const trace = createBulletTrace();
  const shoot = (z, power, maxDist = 50) => world.traceBullet(0, 1, z, 1, 0, 0, maxDist, power, trace);

  // 3 sheets pierced (cost 0.06 each), the fourth always stops the bullet.
  shoot(0, 1.0);
  assert.equal(trace.count, 7);
  assert.deepEqual(trace.impacts.map((im) => im.exit), [false, true, false, true, false, true, false]);
  assert.ok(trace.impacts.every((im, k) => k === 0 || im.t >= trace.impacts[k - 1].t), 'ordered by distance');
  for (let k = 0; k < 3; k++) {
    const mul = penetrationDamageMul(1.0 - 0.06 * (k + 1), 1.0);
    assert.ok(Math.abs(trace.impacts[k * 2].mul - mul) < 1e-9 && Math.abs(trace.impacts[k * 2 + 1].mul - mul) < 1e-9, `sheet ${k}`);
  }
  assert.deepEqual([trace.impacts[6].mul, trace.stopped], [0, true]);
  assert.ok(Math.abs(trace.endT - 4.99) < 1e-9, `stops on the 4th sheet (${trace.endT})`);
  // Not enough power for the second sheet: 0.06 + 0.06 > 0.1.
  shoot(0, 0.1);
  assert.equal(trace.count, 3);
  assert.ok(Math.abs(trace.endT - 2.99) < 1e-9 && trace.stopped);
  assert.ok(Math.abs(trace.impacts[0].mul - penetrationDamageMul(0.04, 0.1)) < 1e-9);
  // No power: never penetrates, even a zero-cost solid.
  shoot(0, 0);
  assert.deepEqual([trace.count, trace.stopped, trace.impacts[0].mul], [1, true, 0]);
  assert.ok(Math.abs(trace.endT - 1.99) < 1e-9);
  shoot(11, 0);
  assert.equal(trace.count, 1);
  shoot(11, -5);
  assert.equal(trace.count, 1);

  // Fixed costs: 0.3 for the crate whatever its 0.5 m thickness, 0 for the cloth, never for the last.
  shoot(11, 0.4);
  assert.equal(trace.count, 5);
  assert.ok(Math.abs(trace.impacts[0].mul - penetrationDamageMul(0.1, 0.4)) < 1e-9, 'the walkthrough (g) number: 0.55');
  assert.ok(Math.abs(trace.impacts[0].mul - 0.55) < 1e-9);
  assert.ok(Math.abs(trace.impacts[1].t - trace.impacts[0].t - 0.5) < 1e-9, 'exit after the full 0.5 m');
  assert.equal(trace.impacts[2].mul, trace.impacts[0].mul, 'the free solid costs nothing');
  assert.deepEqual([trace.impacts[4].mul, trace.stopped, trace.impacts[4].exit], [0, true, false]);
  assert.ok(Math.abs(trace.endT - 6) < 1e-9);
  shoot(11, 0.29);
  assert.equal(trace.count, 1, 'too weak for the crate');

  // Overlap: wall entry (2.95), crate entry (3.0, inside the wall), wall exit (3.05), crate exit (3.6).
  shoot(21, 1.0, 5);
  assert.equal(trace.count, 4);
  const hits = trace.impacts.slice(0, trace.count);
  assert.deepEqual(hits.map((im) => Math.round(im.t * 100) / 100), [2.95, 3, 3.05, 3.6]);
  assert.deepEqual(hits.map((im) => im.exit), [false, false, true, true]);
  const afterWall = penetrationDamageMul(1.0 - 0.3, 1.0);
  const afterBoth = penetrationDamageMul(1.0 - 0.3 - 0.2, 1.0);
  assert.ok(Math.abs(trace.impacts[0].mul - afterWall) < 1e-9);
  assert.ok(hits.slice(1).every((im) => Math.abs(im.mul - afterBoth) < 1e-9), 'mul never rises again along the path');
  assert.deepEqual([trace.stopped, trace.endT], [false, 5]);
  // Overlap where the second solid stops the bullet inside the first: the first one's exit hole never happens.
  shoot(21, 0.4, 5);
  assert.equal(trace.count, 2);
  assert.deepEqual(trace.impacts.slice(0, 2).map((im) => [Math.round(im.t * 100) / 100, im.exit]), [[2.95, false], [3, false]]);
  assert.deepEqual([trace.impacts[1].mul, trace.stopped], [0, true]);
  assert.ok(Math.abs(trace.endT - 3) < 1e-9);

  // Nested: outer in (2), inner in (3), inner out (3.5), outer out (14), then the concrete stops it (16).
  shoot(-20, 1.0);
  assert.deepEqual(trace.impacts.slice(0, trace.count).map((im) => [im.t, im.exit]), [[2, false], [3, false], [3.5, true], [14, true], [16, false]]);
  assert.deepEqual([trace.impacts[0].solid === trace.impacts[3].solid, trace.impacts[1].solid === trace.impacts[2].solid, trace.impacts[0].solid !== trace.impacts[1].solid], [true, true, true]);
  assert.ok(Math.abs(trace.impacts[0].mul - penetrationDamageMul(0.9, 1)) < 1e-9);
  assert.ok(trace.impacts.slice(1, 4).every((im) => Math.abs(im.mul - penetrationDamageMul(0.8, 1)) < 1e-9), 'inside and behind the inner block the bullet has paid for both');
  assert.deepEqual([trace.impacts[4].mul, trace.stopped, trace.endT], [0, true, 16]);

  // Range: a solid beyond maxDist is not there; an exit beyond maxDist is not recorded.
  shoot(0, 1.0, 1.5);
  assert.deepEqual([trace.count, trace.stopped, trace.endT], [0, false, 1.5]);
  shoot(11, 0.4, 2.2);
  assert.equal(trace.count, 1, 'entry at 2.0 only: the bullet vanishes inside the crate');
  assert.deepEqual([trace.impacts[0].exit, trace.stopped, trace.endT], [false, false, 2.2]);
  assert.ok(trace.impacts[0].mul > 0);
  // The trace object and its impact records are reused, never replaced.
  const records = new Set(trace.impacts);
  shoot(0, 1.0);
  assert.equal(trace.impacts.length, MAX_PENETRATIONS * 2 + 1);
  assert.ok(trace.impacts.every((im) => records.has(im)) && new Set(trace.impacts).size === trace.impacts.length);
});

test('traceBullet on testrange: wood and sheet metal pass, plaster depends on the weapon, concrete never, crates are hollow', async () => {
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const trace = createBulletTrace();
  const through = (z0, z1, def) => {
    // Straight south (+Z) through a test wall at x = -13, chest height.
    world.traceBullet(-13, 1.3, z0, 0, 0, 1, z1 - z0, def.penPower, trace);
    return !trace.stopped;
  };
  for (const def of WEAPON_LIST) {
    if (def.id === 'hydra') continue; // penPower 0 by design (CONTRACT 13.2): the rocket never penetrates walls
    assert.equal(through(2.5, 5.5, def), true, `${def.id} passes 100 mm of wood`);
    assert.equal(through(6.5, 9.5, def), true, `${def.id} passes sheet metal`);
    // 200 mm plaster costs 0.5: only the weapons with clearly more power than that get through.
    if (def.penPower >= 0.6) assert.equal(through(10.5, 13.5, def), true, `${def.id} passes 200 mm of plaster`);
    if (def.penPower < 0.5) assert.equal(through(10.5, 13.5, def), false, `${def.id} is stopped by 200 mm of plaster`);
    world.traceBullet(-3.5, 1.3, 8.5, 0, 0, 1, 4, def.penPower, trace);
    assert.ok(trace.stopped && trace.count === 1 && trace.impacts[0].mul === 0, `${def.id} is stopped by concrete`);
    assert.ok(Math.abs(trace.endT - 1.3) < 1e-9);
  }
  // The window in the plaster wall (sill 1.0, head 2.1) is a real hole.
  world.traceBullet(-11, 1.5, 10.5, 0, 0, 1, 3, 0, trace);
  assert.deepEqual([trace.count, trace.stopped], [0, false]);
  world.traceBullet(-11, 0.5, 10.5, 0, 0, 1, 3, 0, trace);
  assert.equal(trace.stopped, true, 'below the sill');

  // Walkthrough (g): shotgun pellets through the crate at (-1.5, -1): prop solid, pen 0.3, wood_crate.
  const crate = map.solids.find((s) => s.kind === 'prop' && map.props[s.prop].type === 'crate_wood_m');
  assert.equal(crate.pen, 0.3);
  const cz = (crate.min[2] + crate.max[2]) / 2;
  world.traceBullet(crate.min[0] - 2, 0.6, cz, 1, 0, 0, 3.5, WEAPONS.hammer.penPower, trace);
  assert.equal(trace.count, 2);
  assert.equal(map.solids[trace.impacts[0].solid], crate);
  assert.ok(Math.abs(trace.impacts[0].t - 2) < 1e-9 && Math.abs(trace.impacts[1].t - 2 - (crate.max[0] - crate.min[0])) < 1e-9);
  assert.ok(Math.abs(trace.impacts[0].mul - 0.55) < 1e-9 && trace.impacts[1].exit);
  assert.equal(trace.stopped, false);
  // The 20 ft container is impenetrable steel for everything.
  world.traceBullet(-14, 1.2, -5, 0, 0, -1, 10, WEAPONS.longbow.penPower, trace);
  assert.ok(trace.stopped && trace.count === 1);
});

test('traceBullet agrees with a sort-everything reference on 6k random shots', async () => {
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const rng = mulberry32(8086);
  const trace = createBulletTrace();
  const hit = createRayHit();
  let penetrated = 0;
  let cornerExits = 0;
  for (let n = 0; n < 6000; n++) {
    const o = randomPoint(rng, map.bounds);
    const d = randomDir(rng);
    d[1] *= 0.25; // mostly level shots, like real ones
    const l = Math.hypot(d[0], d[1], d[2]);
    d[0] /= l;
    d[1] /= l;
    d[2] /= l;
    const def = WEAPON_LIST[n % WEAPON_LIST.length];
    const maxDist = n % 9 === 0 ? 3 + rng() * 5 : def.maxRange;
    const ref = bruteTrace(map.solids, o, d, maxDist, def.penPower);
    world.traceBullet(o[0], o[1], o[2], d[0], d[1], d[2], maxDist, def.penPower, trace);
    const label = `shot ${n} from ${o} dir ${d} ${def.id}`;
    assert.equal(trace.count, ref.impacts.length, label);
    assert.equal(trace.stopped, ref.stopped, label);
    assert.ok(Math.abs(trace.endT - ref.endT) < 1e-9, label);
    for (let k = 0; k < trace.count; k++) {
      const a = trace.impacts[k];
      const b = ref.impacts[k];
      assert.ok(Math.abs(a.t - b.t) < 1e-9 && a.exit === b.exit && a.solid === b.solid && Math.abs(a.mul - b.mul) < 1e-9, `${label}: impact ${k} ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
      assert.equal(a.surface, map.solids[a.solid].surfaceIndex);
      const dot = a.nx * d[0] + a.ny * d[1] + a.nz * d[2];
      assert.ok(a.exit ? dot > 0 : dot < 0, `${label}: impact ${k} normal`);
      // The normal is that of the face the bullet really went through (entry and exit faces often differ).
      if (b.axis >= 0) assert.equal(Math.abs([a.nx, a.ny, a.nz][b.axis]), 1, `${label}: impact ${k} normal axis`);
      if (a.exit && b.axis !== ref.impacts.find((im) => im.solid === b.solid && !im.exit).axis) cornerExits++;
    }
    if (trace.count > 1) penetrated++;
    // The first impact is what a plain bullet raycast sees.
    const first = world.raycast(o[0], o[1], o[2], d[0], d[1], d[2], maxDist, RAY.BULLET, hit);
    assert.equal(first, trace.count > 0, label);
    if (first) assert.ok(Math.abs(hit.t - trace.impacts[0].t) < 1e-12 && hit.solid === trace.impacts[0].solid, label);
  }
  assert.ok(penetrated > 300, `plenty of shots went through something (${penetrated})`);
  assert.ok(cornerExits > 20, `some bullets left through a different face than they entered (${cornerExits})`);
});

// ------------------------------------------------------------- moveBox -----
test('moveBox never tunnels and keeps a 1 mm skin', () => {
  const world = arena((b) => {
    b.wall([5, -5], [5, 5], { height: 3, thickness: 0.05, surface: 'metal_corrugated' }); // x 4.975 .. 5.025
    b.floor([-5, 10], [5, 20], 3, 'metal_plate', { thickness: 0.05 }); // a thin deck at y = 3
  });
  const mv = createMoveResult();
  for (const dx of [0.05, 0.3, 0.75, 1, 2, 5, 25]) {
    world.moveBox(4, 0, 0, HW, H, dx, 0, 0, 0, mv);
    const stop = 4.975 - HW - SKIN;
    assert.ok(Math.abs(mv.x - Math.min(4 + dx, stop)) < 1e-9, `dx ${dx}: x = ${mv.x}`);
    assert.equal(mv.hitX, 4 + dx > stop);
    // And from the other side, moving -X.
    world.moveBox(6, 0, 0, HW, H, -dx, 0, 0, 0, mv);
    assert.ok(Math.abs(mv.x - Math.max(6 - dx, 5.025 + HW + SKIN)) < 1e-9, `dx -${dx}: x = ${mv.x}`);
  }
  for (const dy of [-0.5, -0.75, -1, -4, -9, -40]) {
    world.moveBox(0, 3.6, 15, HW, H, 0, dy, 0, 0, mv);
    assert.ok(Math.abs(mv.y - Math.max(3.6 + dy, 3 + SKIN)) < 1e-9, `falling ${dy}: y = ${mv.y}`);
    assert.equal(mv.hitY, 3.6 + dy < 3 + SKIN);
    assert.equal(mv.onGround, mv.y - 3 <= 0.02);
    // Jumping up into the deck from below: the head (y + 1.8) stops under it (bottom at 2.95).
    world.moveBox(0, 0.5, 15, HW, H, 0, -dy, 0, 0, mv);
    assert.ok(Math.abs(mv.y - Math.min(0.5 - dy, 2.95 - H - SKIN)) < 1e-9, `rising ${-dy}: y = ${mv.y}`);
    assert.equal(mv.onGround, false, 'a rising box is never grounded');
  }
  // Diagonal at terminal fall speed toward the corner of deck and nothing: still no pass-through.
  world.moveBox(0, 3.7, 15, HW, H, 0.75, -0.75, 0.75, 0, mv);
  assert.ok(mv.y >= 3 + SKIN - 1e-12 && mv.hitY);
});

test('moveBox slides along walls, rests in corners without jitter and reports the ground it stands on', () => {
  const world = arena((b) => {
    b.wall([5, -10], [5, 10], { height: 3, thickness: 0.2 }); // face at x = 4.9
    b.wall([-10, 5], [4.9, 5], { height: 3, thickness: 0.2 }); // face at z = 4.9
    b.floor([-20, -20], [-10, -10], 0.02, 'wood_planks', { thickness: 0.02 });
    b.floor([-10, -20], [0, -10], 0.02, 'metal_plate', { thickness: 0.02 });
  });
  const mv = createMoveResult();
  // Into the wall at an angle: X stops at the skin, Z is untouched.
  world.moveBox(4.3, 0, 0, HW, H, 0.5, 0, 0.37, MOVE.STEP_UP, mv);
  assert.ok(Math.abs(mv.x - (4.9 - HW - SKIN)) < 1e-12);
  assert.equal(mv.z, 0.37);
  assert.deepEqual([mv.hitX, mv.hitZ, mv.stepped], [true, false, 0]);
  // Already at the wall and pushing: no movement into it, full tangential movement, forever.
  let x = mv.x;
  let z = mv.z;
  for (let i = 0; i < 200; i++) {
    world.moveBox(x, 0, z, HW, H, 0.1, -0.005, -0.01, MOVE.STEP_UP, mv);
    assert.equal(mv.x, x, 'no creep into the wall');
    assert.ok(Math.abs(mv.z - (z - 0.01)) < 1e-15);
    assert.ok(mv.hitX && !mv.hitZ && mv.onGround);
    z = mv.z;
  }
  // Pressed into the corner: the position reaches a fixed point and stays bit-identical.
  x = 4;
  z = 4;
  let y = 0.3;
  const seen = [];
  for (let i = 0; i < 300; i++) {
    world.moveBox(x, y, z, HW, H, 0.12, -0.05, 0.12, MOVE.STEP_UP, mv);
    x = mv.x;
    y = mv.y;
    z = mv.z;
    seen.push(`${x},${y},${z}`);
  }
  assert.equal(new Set(seen.slice(50)).size, 1, 'no jitter in a corner');
  assert.ok(Math.abs(x - (4.9 - HW - SKIN)) < 1e-9 && Math.abs(z - (4.9 - HW - SKIN)) < 1e-9 && Math.abs(y - SKIN) < 1e-9);
  assert.deepEqual([mv.hitX, mv.hitY, mv.hitZ, mv.onGround], [true, true, true, true]);
  // Resting on the ground: exactly still, tick after tick.
  y = 0;
  for (let i = 0; i < 50; i++) {
    world.moveBox(0, y, 0, HW, H, 0, -0.00556, 0, MOVE.STEP_UP, mv);
    assert.ok(mv.onGround && mv.hitY && mv.stepped === 0);
    assert.equal(mv.y, y);
  }
  // groundSolid: the highest surface under the box; between equal heights the one under the centre.
  const surfaceUnder = (px, pz) => {
    world.moveBox(px, 0.021, pz, HW, H, 0, -0.01, 0, MOVE.STEP_UP, mv);
    assert.ok(mv.onGround);
    return world.solids[mv.groundSolid].surface;
  };
  assert.equal(surfaceUnder(-15, -15), 'wood_planks');
  assert.equal(surfaceUnder(-5, -15), 'metal_plate');
  assert.equal(surfaceUnder(-10.2, -15), 'wood_planks', 'straddling the seam, centre on the wood');
  assert.equal(surfaceUnder(-9.8, -15), 'metal_plate', 'straddling the seam, centre on the steel');
  assert.equal(surfaceUnder(0.2, -15), 'metal_plate', 'half off the plate still stands on it (2 cm above the concrete)');
  world.moveBox(5, 0.5, -15, HW, H, 0, -0.01, 0, 0, mv);
  assert.deepEqual([mv.onGround, mv.groundSolid], [false, -1]);
});

test('moveBox step-up: 0.4 m is climbed, 0.5 m blocks, and only when the lifted box fits', () => {
  const world = arena((b) => {
    b.box([2, 0, -1], [4, 0.4, 1], 'concrete'); // climbable
    b.box([2, 0, 9], [4, 0.5, 11], 'concrete'); // too tall
    b.box([2, 0, 19], [4, 0.45, 21], 'concrete'); // exactly the limit
    b.box([2, 0, -11], [4, 0.4, -9], 'concrete'); // climbable, but under a low ceiling
    b.roof([0, -12], [6, -8], 2.0, 'concrete');
  });
  const mv = createMoveResult();
  const approach = (z, stepUp, y = 0) => world.moveBox(1.5, y, z, HW, H, 0.3, -0.005, 0, stepUp, mv);
  approach(0, MOVE.STEP_UP);
  assert.ok(Math.abs(mv.x - 1.8) < 1e-12 && Math.abs(mv.y - (0.4 + SKIN)) < 1e-9, `climbed (${mv.x}, ${mv.y})`);
  assert.ok(Math.abs(mv.stepped - (0.4 + SKIN)) < 1e-9 && mv.onGround && !mv.hitX);
  assert.equal(world.solids[mv.groundSolid].max[1], 0.4);
  approach(0, 0);
  assert.ok(mv.hitX && Math.abs(mv.x - (2 - HW - SKIN)) < 1e-12 && mv.stepped === 0, 'no step-up without stepUp');
  approach(10, MOVE.STEP_UP);
  assert.ok(mv.hitX && Math.abs(mv.x - (2 - HW - SKIN)) < 1e-12 && mv.y === 0 && mv.stepped === 0, '0.5 m blocks');
  approach(20, MOVE.STEP_UP);
  assert.ok(!mv.hitX && mv.y >= 0.45 && mv.y <= 0.45 + SKIN + 1e-9, `0.45 m is exactly climbable (y = ${mv.y})`);
  approach(20, MOVE.STEP_UP, SKIN);
  assert.ok(!mv.hitX && Math.abs(mv.y - (0.45 + SKIN)) < 1e-9, 'also from the resting height');
  approach(-10, MOVE.STEP_UP);
  assert.ok(mv.hitX && mv.stepped === 0 && mv.y === 0, 'no room above the step: stay down');
  world.moveBox(1.5, 0, -10, HW, MOVE.HULL_CROUCH, 0.3, -0.005, 0, MOVE.STEP_UP, mv);
  assert.ok(!mv.hitX && mv.stepped > 0.4, 'the crouched hull fits');
  // Diagonal approach: blocked on X by the step, free on Z; the step is still taken.
  world.moveBox(1.5, 0, 0, HW, H, 0.3, -0.005, 0.2, MOVE.STEP_UP, mv);
  assert.ok(Math.abs(mv.x - 1.8) < 1e-12 && Math.abs(mv.z - 0.2) < 1e-12 && mv.stepped > 0.4);
  // Pushing against the tall block never lifts the box.
  let y = 0;
  for (let i = 0; i < 30; i++) {
    world.moveBox(2 - HW - SKIN, y, 10, HW, H, 0.1, -0.005, 0.01, MOVE.STEP_UP, mv);
    y = mv.y;
  }
  assert.ok(y <= SKIN + 1e-12);
});

test('moveBox ground snap: follows drops up to stepUp, leaves bigger ones to gravity', () => {
  const world = arena((b) => {
    b.box([2, 0, -1], [3, 0.4, 1], 'wood_planks');
    b.box([2, 0, 9], [3, 0.5, 11], 'wood_planks');
  });
  const mv = createMoveResult();
  // Walk off the 0.4 m block.
  world.moveBox(2.9, 0.4, 0, HW, H, 0.5, -0.005, 0, MOVE.STEP_UP, mv);
  assert.ok(Math.abs(mv.x - 3.4) < 1e-12 && Math.abs(mv.y - SKIN) < 1e-9, `snapped down (${mv.y})`);
  // The 5 mm of ordinary fall come first; the snap covers the rest.
  assert.ok(mv.onGround && Math.abs(mv.stepped - (SKIN - 0.395)) < 1e-9, `stepped ${mv.stepped}`);
  assert.equal(world.solids[mv.groundSolid].surface, 'concrete');
  // Still partly on the block: stays up there.
  world.moveBox(2.9, 0.4, 0, HW, H, 0.3, -0.005, 0, MOVE.STEP_UP, mv);
  assert.ok(mv.onGround && mv.stepped === 0 && mv.y === 0.4);
  assert.equal(world.solids[mv.groundSolid].surface, 'wood_planks');
  // No stepUp (airborne caller): no snap.
  world.moveBox(2.9, 0.4, 0, HW, H, 0.5, -0.005, 0, 0, mv);
  assert.ok(!mv.onGround && mv.stepped === 0 && Math.abs(mv.y - 0.395) < 1e-12);
  // 0.5 m is beyond the snap: the box is airborne and keeps its small fall.
  world.moveBox(2.9, 0.5, 10, HW, H, 0.5, -0.005, 0, MOVE.STEP_UP, mv);
  assert.ok(!mv.onGround && mv.stepped === 0 && Math.abs(mv.y - 0.495) < 1e-12);
  assert.equal(mv.groundSolid, -1);
  // Moving up never snaps or grounds.
  world.moveBox(2.9, 0.4, 0, HW, H, 0.5, 0.05, 0, MOVE.STEP_UP, mv);
  assert.ok(!mv.onGround && Math.abs(mv.y - 0.45) < 1e-12);
});

test('moveBox edge cases: a hop that lands on nothing is no step; a box touching or slightly inside a surface never sinks deeper', () => {
  const world = arena((b) => {
    b.box([5, 0, -1], [5.05, 0.3, 1], 'metal_plate'); // a low, 5 cm thin rail
    b.wall([10, 9], [10, 13], { height: 3, thickness: 0.4 }); // faces at x = 9.8 and 10.2
  });
  const mv = createMoveResult();
  // One huge move would carry the lifted box clean over the rail: it must not count as a step.
  world.moveBox(4, 0, 0, HW, H, 1.6, -0.005, 0, MOVE.STEP_UP, mv);
  assert.ok(mv.hitX && Math.abs(mv.x - (5 - HW - SKIN)) < 1e-9 && mv.stepped === 0, `stopped at the rail (x ${mv.x})`);
  // At walking pace the same rail is stepped onto and off again, never jumped.
  let x = 4;
  let y = 0;
  const heights = new Set();
  for (let i = 0; i < 40; i++) {
    world.moveBox(x, y, 0, HW, H, 0.07, -0.005, 0, MOVE.STEP_UP, mv);
    assert.ok(mv.onGround, `grounded all the way over the rail (tick ${i})`);
    x = mv.x;
    y = mv.y;
    heights.add(Math.round(y * 1000) / 1000);
  }
  assert.ok(x > 6 && heights.has(0.301) && Math.abs(y - SKIN) < 1e-9, `crossed it on foot (x ${x}, heights ${[...heights]})`);

  // Exactly touching the floor (a spawn height): held, tick after tick, never through it.
  world.moveBox(0, 0, 5, HW, H, 0, -5, 0, 0, mv);
  assert.deepEqual([mv.y, mv.hitY, mv.onGround], [0, true, true]);
  // A hair or a centimetre INSIDE the floor: still held (cannot sink), free to rise or walk.
  for (const sunk of [1e-12, 1e-6, 0.01, 0.05]) {
    world.moveBox(0, -sunk, 5, HW, H, 0, -5, 0, 0, mv);
    assert.deepEqual([mv.y, mv.hitY, mv.onGround], [-sunk, true, true], `sunk ${sunk}: held`);
    world.moveBox(0, -sunk, 5, HW, H, 0.3, 0, 0.3, 0, mv);
    assert.ok(Math.abs(mv.x - 0.3) < 1e-12 && Math.abs(mv.z - 5.3) < 1e-12 && !mv.hitX && !mv.hitZ, `sunk ${sunk}: walks freely`);
    world.moveBox(0, -sunk, 5, HW, H, 0, 0.2, 0, 0, mv);
    assert.ok(Math.abs(mv.y - (0.2 - sunk)) < 1e-12 && !mv.hitY, `sunk ${sunk}: rises freely`);
  }
  // The same against a wall: touching or a little inside its face it cannot go deeper, only back out or along.
  for (const inside of [0, 1e-12, 1e-6, 0.02]) {
    const start = 9.8 - HW + inside;
    world.moveBox(start, 0, 11, HW, H, 1, 0, 0, 0, mv);
    assert.ok(mv.hitX && mv.x === start, `inside ${inside}: no deeper`);
    world.moveBox(start, 0, 11, HW, H, -0.5, 0, 0.5, 0, mv);
    assert.ok(Math.abs(mv.x - (start - 0.5)) < 1e-12 && !mv.hitX, `inside ${inside}: backs out`);
    world.moveBox(start, 0, 11, HW, H, 0, 0, 0.5, 0, mv);
    assert.ok(Math.abs(mv.z - 11.5) < 1e-12 && !mv.hitZ, `inside ${inside}: slides along`);
  }
});

test('moveBox fuzz on testrange: 60k random sweeps from free positions never end inside a solid', async () => {
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const blockers = map.solids.filter((s) => (s.flags & SOLID.PLAYER_PASS) === 0);
  const TOL = 1e-7;
  const inside = (x, y, z, hw, h) => blockers.find((s) => x - hw + TOL < s.max[0] && x + hw - TOL > s.min[0] && y + TOL < s.max[1] && y + h - TOL > s.min[1] && z - hw + TOL < s.max[2] && z + hw - TOL > s.min[2]);
  const groundBelow = (x, y, z, hw) => blockers.some((s) => x - hw + TOL < s.max[0] && x + hw - TOL > s.min[0] && z - hw + TOL < s.max[2] && z + hw - TOL > s.min[2] && y - s.max[1] <= 0.02 && y - s.max[1] >= -0.05);
  const rng = mulberry32(55);
  const mv = createMoveResult();
  let moves = 0;
  let blockedMoves = 0;
  let steps = 0;
  let snaps = 0;
  while (moves < 60000) {
    const hw = rng() < 0.8 ? HW : 0.1 + rng() * 0.4;
    const h = rng() < 0.5 ? H : rng() < 0.5 ? MOVE.HULL_CROUCH : 0.3 + rng() * 2;
    let x = -21 + rng() * 42;
    let z = -15 + rng() * 30;
    let y = rng() < 0.5 ? 0 : rng() * 5;
    if (inside(x, y, z, hw, h)) continue;
    // A short chain of moves from this start: each result is the next start.
    for (let k = 0; k < 6; k++) {
      const big = rng() < 0.2 ? 1.5 : 0.25;
      const dx = (rng() * 2 - 1) * big * (rng() < 0.15 ? 0 : 1);
      const dz = (rng() * 2 - 1) * big * (rng() < 0.15 ? 0 : 1);
      const dy = rng() < 0.5 ? -rng() * 0.1 : (rng() * 2 - 1) * big;
      const stepUp = rng() < 0.6 ? MOVE.STEP_UP : 0;
      world.moveBox(x, y, z, hw, h, dx, dy, dz, stepUp, mv);
      moves++;
      const label = `move ${moves}: (${x}, ${y}, ${z}) hw ${hw} h ${h} by (${dx}, ${dy}, ${dz}) stepUp ${stepUp} -> (${mv.x}, ${mv.y}, ${mv.z})`;
      assert.ok(Number.isFinite(mv.x) && Number.isFinite(mv.y) && Number.isFinite(mv.z), label);
      const bad = inside(mv.x, mv.y, mv.z, hw, h);
      if (bad) assert.fail(`${label} ends inside ${JSON.stringify(bad)}`);
      // Never further than asked, never backwards.
      const mx = mv.x - x;
      const mz = mv.z - z;
      assert.ok(mx * dx >= 0 && Math.abs(mx) <= Math.abs(dx) + 1e-12, `${label}: x`);
      assert.ok(mz * dz >= 0 && Math.abs(mz) <= Math.abs(dz) + 1e-12, `${label}: z`);
      // An unblocked axis travels the full distance (compared with a float tolerance).
      if (!mv.hitX) assert.ok(Math.abs(mx - dx) < 1e-12, `${label}: hitX`);
      if (!mv.hitZ) assert.ok(Math.abs(mz - dz) < 1e-12, `${label}: hitZ`);
      assert.ok(mv.y >= y + Math.min(dy, 0) - stepUp - 1e-12 && mv.y <= y + Math.max(dy, 0) + stepUp + 1e-12, `${label}: y`);
      if (stepUp === 0) {
        assert.equal(mv.stepped, 0, label);
        assert.ok(Math.abs(mv.y - y) <= Math.abs(dy) + 1e-12 && (mv.y - y) * dy >= 0, `${label}: plain vertical move`);
      }
      assert.ok(Math.abs(mv.stepped) <= MOVE.STEP_UP + 1e-12, label);
      // Ground flag against the brute-force definition.
      if (dy > 0) assert.equal(mv.onGround, false, label);
      else assert.equal(mv.onGround, groundBelow(mv.x, mv.y, mv.z, hw), `${label}: onGround`);
      assert.equal(mv.onGround, mv.groundSolid >= 0, label);
      if (mv.onGround) assert.equal(map.solids[mv.groundSolid].flags & SOLID.PLAYER_PASS, 0);
      // A grounded walker (stepUp > 0, not rising) that is not on the ground afterwards has no floor within stepUp.
      if (dy <= 0 && stepUp > 0 && !mv.onGround) {
        const floor = blockers.some((s) => mv.x - hw + TOL < s.max[0] && mv.x + hw - TOL > s.min[0] && mv.z - hw + TOL < s.max[2] && mv.z + hw - TOL > s.min[2] && mv.y - s.max[1] >= -0.05 && mv.y - s.max[1] <= stepUp - 0.002);
        assert.equal(floor, false, `${label}: should have snapped down`);
      }
      if (mv.hitX || mv.hitZ || mv.hitY) blockedMoves++;
      if (mv.stepped > 0) steps++;
      if (mv.stepped < 0) snaps++;
      x = mv.x;
      y = mv.y;
      z = mv.z;
    }
  }
  assert.ok(blockedMoves > 10000 && steps > 100 && snaps > 100, `${blockedMoves} blocked, ${steps} step-ups, ${snaps} snaps`);
});
