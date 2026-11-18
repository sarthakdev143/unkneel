// Railyard, the level-design rules of its brief measured on the data: three
// lanes a team can rotate between, wagon roofs you can climb and leave, a
// two-floor tower and a shed catwalk, no spawn sight line, nothing perched
// where a player cannot get down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../shared/maps/railyard.js';
import { buildReachGrid } from '../shared/maps/reach.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { SOLID, RAY, MOVE } from '../shared/constants.js';

const def = build();
const grid = buildReachGrid(def);
const b = def.bounds;
const EYE = 1.62;
const sim = simStatus();
const needWorld = sim.world ? false : `shared/sim/world.js is a placeholder (${sim.placeholders.join(', ')})`;
const world = sim.world ? createWorld(def) : null;

const root = grid.nodeAt(def.spawns.alpha[0].x, 0, def.spawns.alpha[0].z);
const reach = grid.flood(root);
const back = grid.flood(root, true);

/** Breadth-first step counts over the grid from a set of nodes (4-connected). */
function field(starts) {
  const dist = new Int32Array(grid.nodeCount).fill(-1);
  let frontier = [];
  for (const s of starts) if (s >= 0 && dist[s] < 0) { dist[s] = 0; frontier.push(s); }
  while (frontier.length) {
    const next = [];
    for (const a of frontier) {
      const col = grid.nodeCol[a];
      const ix = col % grid.nx;
      const iz = (col - ix) / grid.nx;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const jx = ix + dx;
        const jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= grid.nx || jz >= grid.nz) continue;
        const nc = jx + jz * grid.nx;
        for (let c = grid.colStart[nc]; c < grid.colStart[nc + 1]; c++) {
          if (dist[c] < 0 && grid.canMove(a, c)) { dist[c] = dist[a] + 1; next.push(c); }
        }
      }
    }
    frontier = next;
  }
  return dist;
}
const fromAlpha = field(def.spawns.alpha.map((s) => grid.nodeAt(s.x, s.y, s.z)));
const fromBravo = field(def.spawns.bravo.map((s) => grid.nodeAt(s.x, s.y, s.z)));
const seconds = (steps) => (steps * grid.cell) / 1.2 / MOVE.SPRINT_SPEED;
const nodeOf = (p) => grid.nodeAt(p[0], p[1], p[2], 0.6);

/** Steps to walk onto `goal`: each step is a neighbour that can move toward it. */
function fieldToward(goal) {
  const dist = new Int32Array(grid.nodeCount).fill(-1);
  if (goal < 0) return dist;
  dist[goal] = 0;
  let frontier = [goal];
  while (frontier.length) {
    const next = [];
    for (const a of frontier) {
      const col = grid.nodeCol[a];
      const ix = col % grid.nx;
      const iz = (col - ix) / grid.nx;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const jx = ix + dx;
        const jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= grid.nx || jz >= grid.nz) continue;
        const nc = jx + jz * grid.nx;
        for (let c = grid.colStart[nc]; c < grid.colStart[nc + 1]; c++) {
          if (dist[c] < 0 && grid.canMove(c, a)) { dist[c] = dist[a] + 1; next.push(c); }
        }
      }
    }
    frontier = next;
  }
  return dist;
}

test('freight lane, tower and engine house are connected both ways and nothing reachable is a trap', () => {
  const spots = {
    'north rail path': [0, 0, -35.6],
    'west flatcar': [-15.5, 1.42, -30.4],
    'east flatcar': [15.5, 1.42, -30.4],
    'south rail path': [0, 0, -16.6],
    'west mid': [-22, 0, -4],
    'tower floor': [2.2, 3.2, 3.2],
    'tower ground': [2.2, 0, 3.2],
    'west catwalk': [-20, 3.2, 15.8],
    'east catwalk': [20, 3.2, 15.8],
    'west pit': [-20, -0.8, 24.8],
    'east pit': [20, -0.8, 24.8],
    'shed floor': [0, 0, 30],
  };
  for (const [name, p] of Object.entries(spots)) {
    const n = nodeOf(p);
    assert.ok(n >= 0, `${name} has nothing to stand on`);
    assert.ok(reach[n] === 1, `${name} cannot be reached`);
    assert.ok(back[n] === 1, `${name} cannot be left`);
    assert.ok(Math.abs(grid.nodeY[n] - p[1]) < 0.2, `${name} stands at ${grid.nodeY[n]}`);
  }
  let traps = 0;
  let highest = 0;
  for (let n = 0; n < grid.nodeCount; n++) {
    if (!reach[n]) continue;
    if (grid.nodeY[n] > highest) highest = grid.nodeY[n];
    if (!back[n]) traps++;
  }
  assert.equal(traps, 0, 'a reachable place has no way back');
  // Catwalk and tower floor are 3.2 m. Wagon roofs, parapets and props stay under the shed roof.
  assert.ok(highest >= 3.2 && highest < 4.6, `highest reachable surface is ${highest.toFixed(2)} m`);
});

test('boxcar roofs and the shed roof stay closed; flatcars are the wagon roofs you can play', () => {
  // A 2.35 m boxcar is full cover. Its roof is clipped off so a mantle or a hop from a flatcar cannot land there.
  assert.ok(nodeOf([-28, 2.35, -30.6]) < 0, 'north boxcar roof is not a floor');
  assert.ok(nodeOf([0, 2.35, -30.6]) < 0, 'centre boxcar roof is not a floor');
  assert.ok(nodeOf([0, 7.2, 28]) < 0, 'engine house roof is not a floor');
  const flat = nodeOf([-15.5, 1.42, -30.4]);
  assert.ok(flat >= 0 && reach[flat] === 1 && grid.nodeY[flat] > 1.2 && grid.nodeY[flat] < 1.55);
});

/** Distinct ways into a region: moves from outside to inside, clustered 3 m apart. */
function approaches(inside) {
  const entries = [];
  const pos = [0, 0, 0];
  const other = [0, 0, 0];
  for (let a = 0; a < grid.nodeCount; a++) {
    if (!reach[a]) continue;
    grid.nodePos(a, pos);
    if (inside(pos[0], pos[1], pos[2])) continue;
    const col = grid.nodeCol[a];
    const ix = col % grid.nx;
    const iz = (col - ix) / grid.nx;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const jx = ix + dx;
      const jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= grid.nx || jz >= grid.nz) continue;
      const nc = jx + jz * grid.nx;
      for (let c = grid.colStart[nc]; c < grid.colStart[nc + 1]; c++) {
        grid.nodePos(c, other);
        if (!inside(other[0], other[1], other[2]) || !grid.canMove(a, c)) continue;
        if (!entries.some((e) => Math.abs(e[0] - other[0]) + Math.abs(e[2] - other[2]) < 3)) entries.push(other.slice());
      }
    }
  }
  return entries;
}

test('each half has two rotations between freight and mid, and two between mid and the shed', () => {
  const ground = (y) => y < 1.2;
  const regions = {
    'west freight to mid': (x, y, z) => ground(y) && x < -8 && x > -36 && z < -14.4 && z > -18,
    'east freight to mid': (x, y, z) => ground(y) && x > 8 && x < 36 && z < -14.4 && z > -18,
    'west mid to shed': (x, y, z) => ground(y) && x < -8 && x > -36 && z > 12.4 && z < 16,
    'east mid to shed': (x, y, z) => ground(y) && x > 8 && x < 36 && z > 12.4 && z < 16,
  };
  // The link wall is the boundary. Count doors by approaches into the strip just past the wall,
  // and also require the centre yard (no wall) as a third way that the approaches helper will see
  // only if the strip is the far side. Two doors per half is the bar.
  for (const [name, inside] of Object.entries(regions)) {
    const ways = approaches(inside);
    assert.ok(ways.length >= 2, `${name}: ${ways.length} way(s) ${JSON.stringify(ways)}`);
  }
});

test('the tower and the catwalk each have two ways up and two ways out', () => {
  const up = (y) => Math.abs(y - 3.2) < 0.35;
  const regions = {
    'tower upper': (x, y, z) => up(y) && Math.abs(x) < 5.4 && z > -0.8 && z < 6.8,
    'west catwalk': (x, y, z) => up(y) && x < -10 && x > -33 && z > 14.5 && z < 17.2,
    'east catwalk': (x, y, z) => up(y) && x > 10 && x < 33 && z > 14.5 && z < 17.2,
  };
  for (const [name, inside] of Object.entries(regions)) {
    const ways = approaches(inside);
    assert.ok(ways.length >= 2, `${name}: ${ways.length} approach(es) ${JSON.stringify(ways)}`);
  }
});

test('both teams need the same time to every contested point', () => {
  const centre = {
    'north path': [0, 0, -35.6],
    'south path': [0, 0, -16.6],
    'tower ground': [0, 0, 2.4],
    'tower floor': [0, 3.2, 3.2],
    'shed centre': [0, 0, 28],
  };
  for (const [name, p] of Object.entries(centre)) {
    const n = nodeOf(p);
    assert.ok(n >= 0 && fromAlpha[n] >= 0, `${name} is reachable`);
    const a = seconds(fromAlpha[n]);
    const c = seconds(fromBravo[nodeOf([-p[0], p[1], p[2]])]);
    assert.ok(Math.abs(a - c) <= 0.35, `${name}: alpha ${a.toFixed(2)} s, bravo ${c.toFixed(2)} s`);
    assert.ok(a > 3 && a < 14, `${name} is ${a.toFixed(1)} s from spawn`);
  }
});

test('no spawn sees an enemy spawn', { skip: needWorld }, () => {
  const los = (ax, ay, az, bx, by, bz) => world.lineOfSight(ax, ay, az, bx, by, bz, RAY.BULLET);
  for (const a of def.spawns.alpha) {
    for (const c of def.spawns.bravo) {
      assert.ok(!los(a.x, a.y + EYE, a.z, c.x, c.y + EYE, c.z), `spawn ${[a.x, a.z]} sees spawn ${[c.x, c.z]}`);
    }
  }
});

test('the north rail path is the long sight line; a spawn does not look down it', { skip: needWorld }, () => {
  const los = (p, q) => world.lineOfSight(p[0], p[1] + EYE, p[2], q[0], q[1] + EYE, q[2], RAY.BULLET);
  assert.ok(los([-30, 0, -35.6], [30, 0, -35.6]), 'the north path is one long sight line');
  // The engine house is broken up: no end-to-end shot down the shed.
  assert.ok(!los([-28, 0, 30], [28, 0, 30]), 'the shed is not a firing range');
  let deepest = 0;
  const pos = [0, 0, 0];
  for (let n = 0; n < grid.nodeCount; n += 4) {
    if (!reach[n] || grid.nodeY[n] > 0.3) continue;
    grid.nodePos(n, pos);
    if (Math.abs(pos[0]) > 34) continue;
    for (const s of [...def.spawns.alpha, ...def.spawns.bravo]) {
      const d = Math.sqrt((s.x - pos[0]) ** 2 + (s.z - pos[2]) ** 2);
      if (d <= deepest || d < 12) continue;
      if (los([s.x, s.y, s.z], pos)) deepest = d;
    }
  }
  assert.ok(deepest < 28, `a spawn sees ${deepest.toFixed(1)} m into a lane`);
});

test('a shot at tank height meets the shell, and the wagon sign is on it', { skip: needWorld }, () => {
  const tanks = def.rounds.filter((r) => r.surface === 'painted_metal' && r.radius > 0.5);
  assert.equal(tanks.length, 2);
  const hit = { t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: -1, surface: 0 };
  const y = 1.6;
  for (const tank of tanks) {
    const dy = y - tank.a[1];
    const half = Math.sqrt(tank.radius * tank.radius - dy * dy);
    const zc = tank.a[2];
    const x = (tank.a[0] + tank.b[0]) / 2;
    for (const dir of [1, -1]) {
      const shellZ = zc + dir * half;
      const ok = world.raycast(x, y, shellZ + dir * 4, 0, 0, -dir, 8, RAY.BULLET, hit);
      assert.ok(ok, `ray hits the ${x < 0 ? 'west' : 'east'} tank from the ${dir > 0 ? 'south' : 'north'}`);
      const miss = Math.abs(hit.z - shellZ);
      assert.ok(miss <= 0.15, `hit z ${hit.z.toFixed(3)} is ${miss.toFixed(3)} m off the shell at ${shellZ.toFixed(3)}`);
    }
  }
  for (const text of ['WAGON 03', 'WAGON 08']) {
    const sign = def.decals.find((d) => d.text === text);
    assert.ok(sign, text);
    const tank = tanks.find((t) => Math.sign(t.a[0]) === Math.sign(sign.pos[0]));
    const half = Math.sqrt(tank.radius * tank.radius - (sign.pos[1] - tank.a[1]) ** 2);
    const shellZ = tank.a[2] + Math.sign(sign.normal[2]) * half;
    const miss = Math.abs(sign.pos[2] - shellZ);
    assert.ok(miss <= 0.15, `${text} at z ${sign.pos[2].toFixed(3)} is ${miss.toFixed(3)} m off the shell`);
  }
});

test('a low shot passes the open belly between a wagon\'s wheel sets', { skip: needWorld }, () => {
  const hit = { t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: -1, surface: 0 };
  // Centre boxcar south face z = -28.6; west tank south face z = -20.2. x is midway between the bogies.
  const shots = [
    { name: 'centre boxcar', x: 0, face: -28.6 },
    { name: 'west tank', x: -28.5, face: -20.2 },
  ];
  for (const shot of shots) {
    const ok = world.raycast(shot.x, 0.25, shot.face + 2, 0, 0, -1, 8, RAY.BULLET, hit);
    assert.ok(ok, `${shot.name}: the centre sill still stops a shot`);
    assert.ok(hit.z < shot.face - 0.4, `${shot.name}: low shot stopped at z ${hit.z.toFixed(3)}, on the outer skin`);
  }
});

test('every spawn reaches the shed within about 1.4× a straight walk', () => {
  // A 4-connected grid turns a diagonal into about √2. 1.45 is "about 1.4×" plus the snap onto a node.
  const LIMIT = 1.45;
  const goals = {
    centre: [0, 0, 28],
    west: [-30, 0, 22],
    east: [30, 0, 22],
  };
  const toward = {};
  for (const [name, p] of Object.entries(goals)) {
    const n = nodeOf(p);
    assert.ok(n >= 0 && reach[n] === 1, `${name} is standing floor inside the shed`);
    toward[name] = fieldToward(n);
  }
  const bad = [];
  for (const team of ['alpha', 'bravo']) {
    const bay = team === 'alpha' ? 'west' : 'east';
    for (const s of def.spawns[team]) {
      const from = grid.nodeAt(s.x, s.y, s.z);
      for (const name of ['centre', bay]) {
        const steps = from < 0 ? -1 : toward[name][from];
        const p = goals[name];
        const straight = Math.hypot(s.x - p[0], s.z - p[2]);
        const walked = steps * grid.cell;
        const ratio = walked / straight;
        if (!(steps >= 0 && ratio <= LIMIT)) {
          bad.push(`${team} ${s.x.toFixed(1)},${s.z.toFixed(1)} → ${name}: ${steps < 0 ? 'no path' : `${ratio.toFixed(2)}× (${walked.toFixed(1)} / ${straight.toFixed(1)} m)`}`);
        }
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('open ground has cover within a short sprint, and walkable gaps stay at least 1.0 m', () => {
  const cover = def.solids.filter((s) => (s.flags & SOLID.BULLET_PASS) === 0 && s.kind !== 'floor' && s.kind !== 'roof' && s.kind !== 'step' && s.kind !== 'barrier');
  let worst = 0;
  let where = null;
  for (let z = b.min[2] + 1; z < b.max[2] - 1; z += 2) {
    for (let x = -34; x <= 34; x += 2) {
      const n = grid.nodeAt(x, 0, z, 0.45);
      if (n < 0 || !reach[n] || grid.nodeY[n] > 0.4 || grid.nodeY[n] < -0.2) continue;
      let best = Infinity;
      for (const s of cover) {
        if (s.max[1] < 0.8 || s.min[1] > 0.5) continue;
        const dx = Math.max(s.min[0] - x, 0, x - s.max[0]);
        const dz = Math.max(s.min[2] - z, 0, z - s.max[2]);
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d < best) best = d;
      }
      if (best > worst) { worst = best; where = [x, z]; }
    }
  }
  assert.ok(worst <= 12, `${worst.toFixed(1)} m to the nearest cover at ${where}`);

  const blockers = def.solids.filter((s) => (s.flags & SOLID.PLAYER_PASS) === 0 && !['floor', 'roof', 'barrier', 'step'].includes(s.kind));
  const narrow = [];
  for (let i = 0; i < blockers.length; i++) {
    const A = blockers[i];
    for (let j = i + 1; j < blockers.length; j++) {
      const B = blockers[j];
      if (A.prop >= 0 && A.prop === B.prop) continue;
      for (const ax of [0, 2]) {
        const gap = Math.max(B.min[ax] - A.max[ax], A.min[ax] - B.max[ax]);
        if (!(gap >= MOVE.HULL_HALF * 2 - 1e-6 && gap < 1.0 - 1e-6)) continue;
        const ox = ax === 0 ? 2 : 0;
        const lo = Math.max(A.min[ox], B.min[ox]);
        const hi = Math.min(A.max[ox], B.max[ox]);
        if (hi - lo < 0.8) continue;
        const mid = B.min[ax] >= A.max[ax] ? (A.max[ax] + B.min[ax]) / 2 : (B.max[ax] + A.min[ax]) / 2;
        const p = ax === 0 ? [mid, 0, (lo + hi) / 2] : [(lo + hi) / 2, 0, mid];
        const n = grid.nodeAt(p[0], 0, p[2], 0.8);
        if (n < 0 || !reach[n] || grid.nodeY[n] > 0.5) continue;
        narrow.push(`${gap.toFixed(2)} m at ${p[0].toFixed(1)}, ${p[2].toFixed(1)}`);
      }
    }
  }
  assert.deepEqual(narrow.slice(0, 8), [], `${narrow.length} narrow gaps`);
});
