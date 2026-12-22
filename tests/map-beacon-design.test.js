// Beacon Point, the level-design rules of its brief measured on the data: a decommissioned
// coastal lighthouse at blue hour. Three lanes run the site - the cliff steps in the west, the
// tower spine and the stair trench in the middle, the haul road in the east - and they are
// fought over at the beacon court, the open ground at the tower's foot. The teams start at
// opposite ends, each behind its own cover, and the site has three levels with a legible way
// up to each of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, HEAD, LEVEL, CLIFF, TOWER, HOUSE, BOAT, COURT, TRENCH, LANES } from '../shared/maps/beacon.js';
import { buildReachGrid } from '../shared/maps/reach.js';
import { createWorld, createRayHit } from '../shared/sim/world.js';
import { MOVE, RAY, MAP_ACTIVE_LIGHTS, MAP_MAX_LIGHTS } from '../shared/constants.js';

const def = build();
const grid = buildReachGrid(def);
const worldSolids = def.solids.slice(0, def.worldSolidCount);
const world = createWorld(def);
const hit = createRayHit();
const EYE = 1.62;
const DEG = Math.PI / 180;
const RANGE = 40;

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

/** The walkable node in the column of (x, z) that stands at height y. */
function nodeAtLevel(x, z, y, tol = 0.35) {
  const ix = Math.floor((x - def.bounds.min[0]) / grid.cell);
  const iz = Math.floor((z - def.bounds.min[2]) / grid.cell);
  if (ix < 0 || iz < 0 || ix >= grid.nx || iz >= grid.nz) return -1;
  const col = ix + iz * grid.nx;
  let best = -1;
  let bestD = Infinity;
  for (let c = grid.colStart[col]; c < grid.colStart[col + 1]; c++) {
    const p = grid.nodePos(c);
    if (Math.abs(p[1] - y) > tol) continue;
    const d = Math.hypot(p[0] - x, p[2] - z);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}
const centroid = (list) => ({
  x: list.reduce((a, s) => a + s.x, 0) / list.length,
  z: list.reduce((a, s) => a + s.z, 0) / list.length,
});

test('the site is 68 x 60 m: a headland in the north, a rock shelf and the sea in the south', () => {
  const b = def.bounds;
  assert.equal(b.max[0] - b.min[0], 68);
  assert.equal(b.max[2] - b.min[2], 60);
  assert.equal(b.min[0], HEAD.x0);
  assert.equal(b.max[0], HEAD.x1);
  assert.equal(b.min[2], HEAD.z0);
  assert.equal(b.max[2], HEAD.z1);
  // Three levels, and they are far enough apart to fight on.
  assert.equal(LEVEL.turf, 0, 'the headland turf');
  assert.equal(LEVEL.rock, -6, 'the rock shelf under it');
  assert.equal(LEVEL.gallery, 9.7, 'the tower gallery');
  assert.ok(LEVEL.turf - LEVEL.rock >= 6, 'the cliff is six metres of stone');
  assert.ok(LEVEL.gallery - LEVEL.turf > 9, 'the gallery is nine and a half metres over the turf');
  // The cliff runs across the middle of the site: the plateau to the north, the rocks to the south.
  assert.ok(CLIFF.face < 0 && CLIFF.face > -12, 'the cliff face is south of the headland');
  assert.ok(COURT.z1 <= 0 && COURT.z0 < COURT.z1, 'the court is on the headland');
  assert.ok(BOAT.deck < 0, 'the boathouse stands down on the rocks');
});

test('the sea meets the drawn slipway and extends past the play area in all three open directions', () => {
  const { water, ramps } = def;
  const slip = ramps.find((r) => r.dir === '-z' && r.surface === 'concrete');
  assert.ok(water && slip && slip.min[1] < water.y && water.y < slip.max[1]);
  // The ramp is a smooth wedge in the renderer. A plane starting at the shelf edge leaves a dry seam.
  const fraction = (water.y - slip.min[1]) / (slip.max[1] - slip.min[1]);
  const waterline = slip.max[2] - fraction * (slip.max[2] - slip.min[2]);
  assert.ok(water.min[1] <= waterline, `water starts at ${water.min[1]}, past the slipway waterline ${waterline}`);
  const width = HEAD.x1 - HEAD.x0;
  assert.ok(water.min[0] <= HEAD.x0 - width && water.max[0] >= HEAD.x1 + width, 'sea extends offshore to either side');
  assert.ok(water.max[1] >= HEAD.z1 + width, 'sea extends beyond the southern boundary');
});

test('three lanes run the site end to end, and each comes down the cliff in its own way', () => {
  assert.deepEqual(Object.keys(LANES), ['west', 'centre', 'east']);
  const alpha = centroid(def.spawns.alpha);
  const bravo = centroid(def.spawns.bravo);
  const descents = [];
  for (const [key, lane] of Object.entries(LANES)) {
    assert.ok(lane.path.length >= 8, `${key}: the lane is a route, not a hop`);
    // Every point of the lane is ground a man can stand on, and it is on the walked route.
    for (const p of lane.path) {
      const n = grid.nodeAt(p[0], p[1], p[2], 0.5);
      assert.ok(n >= 0, `${key}: no ground to stand on at ${p.join(', ')}`);
      assert.ok(fromAlpha[n] >= 0 && fromBravo[n] >= 0, `${key}: ${p.join(', ')} is off the walked route`);
    }
    // It starts at ALPHA's end and finishes at BRAVO's end.
    const a = lane.path[0];
    const z = lane.path[lane.path.length - 1];
    assert.ok(Math.hypot(a[0] - alpha.x, a[2] - alpha.z) < 14, `${key}: the lane starts at alpha's yard`);
    assert.ok(Math.hypot(z[0] - bravo.x, z[2] - bravo.z) < 14, `${key}: the lane ends at bravo's boathouse`);
    // It comes down the cliff: the lane crosses a flight of steps between the levels.
    const flight = lane.path.filter((p) => p[1] > LEVEL.rock && p[1] < LEVEL.turf - 0.1);
    assert.ok(flight.length >= 1, `${key}: the lane has a flight between the levels`);
    descents.push([key, flight[0]]);
  }
  // The three flights are three different places on the cliff, so no two lanes are the same lane.
  for (let i = 0; i < descents.length; i++) {
    for (let j = i + 1; j < descents.length; j++) {
      const gap = Math.abs(descents[i][1][0] - descents[j][1][0]);
      assert.ok(gap >= 20, `${descents[i][0]} and ${descents[j][0]} come down within ${gap.toFixed(1)} m of each other`);
    }
  }
  // And the lanes are named for what they are.
  assert.equal(LANES.west.name, 'CLIFF STEPS');
  assert.equal(LANES.centre.name, 'TOWER SPINE');
  assert.equal(LANES.east.name, 'HAUL ROAD');
});

test('the contested middle is the beacon court, and both teams reach it in the same time', () => {
  const court = def.zones.find((z) => z.name === 'BEACON COURT');
  assert.ok(court, 'the court is named for the callouts');
  // The tower stands in it and the stair trench cuts through it: that is what makes it the middle.
  assert.ok(court.min[0] <= TOWER.x0 && court.max[0] >= TOWER.x1, 'the tower stands in the court');
  assert.ok(court.min[1] <= TRENCH.z0 && court.max[1] >= TRENCH.z1, 'the trench cuts through the court');
  assert.ok(court.min[0] <= 0 && court.max[0] >= 0, 'the court is on the centre line');
  assert.ok(court.min[1] <= 0 && court.max[1] >= 0, 'the court straddles the cliff line');
  // The middle lane crosses it, and the flank lanes bypass it: the rotations are round the middle.
  const inCourt = (p) => p[0] > court.min[0] && p[0] < court.max[0] && p[2] > court.min[1] && p[2] < court.max[1];
  assert.ok(LANES.centre.path.some(inCourt), 'the middle lane crosses the court');
  assert.ok(!LANES.west.path.some(inCourt), 'the west lane is the rotation round the court');
  assert.ok(!LANES.east.path.some(inCourt), 'the east lane is the rotation round the court');
  // Both teams stand on it inside eight seconds: the middle is fought for, not owned.
  const times = (x, z) => {
    const n = nodeAtLevel(x, z, LEVEL.turf, 0.7);
    assert.ok(n >= 0, `the court has open ground at ${x}, ${z}`);
    return [seconds(fromAlpha[n]), seconds(fromBravo[n])];
  };
  for (const [x, z] of [[-7, -10], [-5, -12], [-3, -10], [-2, -10], [2, -10], [3, -10], [5, -12], [7, -10]]) {
    const [a, b] = times(x, z);
    assert.ok(a <= 8 && b <= 8, `the court is ${a.toFixed(1)} s from alpha and ${b.toFixed(1)} s from bravo`);
  }
  // The trench mouth, where the stair comes up, is where the two sides meet: level there.
  for (const [x, z] of [[-2, -10], [2, -10]]) {
    const [a, b] = times(x, z);
    assert.ok(Math.abs(a - b) <= 1.5, `alpha ${a.toFixed(1)} s, bravo ${b.toFixed(1)} s at the trench mouth`);
  }
  // The east half of the court is level ground between the teams.
  for (const [x, z] of [[3, -10], [5, -12], [7, -10]]) {
    const [a, b] = times(x, z);
    assert.ok(Math.abs(a - b) <= 1.0, `alpha ${a.toFixed(1)} s, bravo ${b.toFixed(1)} s on the east half`);
  }
  // The west end is alpha's own ground, and it is never more than a couple of seconds closer.
  {
    const [a, b] = times(-7, -10);
    assert.ok(a <= b, 'alpha reaches the west end of the court first');
    assert.ok(b - a <= 2.5, `the west end is ${(b - a).toFixed(1)} s closer to alpha`);
  }
});

test('the teams start at opposite ends of the site, each behind its own cover', () => {
  assert.equal(def.spawns.alpha.length, 10);
  assert.equal(def.spawns.bravo.length, 10);
  const alpha = centroid(def.spawns.alpha);
  const bravo = centroid(def.spawns.bravo);
  assert.ok(Math.hypot(alpha.x - bravo.x, alpha.z - bravo.z) > 40, 'the teams start far apart');
  assert.ok(alpha.x < 0 && alpha.z < 0, 'alpha holds the headland in the north-west');
  assert.ok(bravo.x > 0 && bravo.z > 0, 'bravo holds the rocks in the south-east');
  // Alpha starts in the station yard, behind the yard wall that stands between it and the court.
  const alphaXs = def.spawns.alpha.map((s) => s.x);
  const alphaZs = def.spawns.alpha.map((s) => s.z);
  const yardWall = worldSolids.find((s) => s.kind === 'wall' && s.surface === 'granite'
    && s.min[1] <= 0.01 && s.max[1] >= 1.2 && s.max[1] <= 2.5
    && s.max[2] > Math.max(...alphaZs) && s.max[2] < COURT.z0
    && s.min[0] < Math.max(...alphaXs) && s.max[0] > Math.min(...alphaXs));
  assert.ok(yardWall, 'alpha starts behind the station yard wall');
  // Bravo starts inside the boathouse, with its timber walls on both sides of it.
  const bravoXs = def.spawns.bravo.map((s) => s.x);
  const shed = worldSolids.filter((s) => s.kind === 'wall' && s.surface === 'wood_planks'
    && s.max[1] - s.min[1] >= 2 && Math.abs(s.min[1] - BOAT.deck) < 0.01);
  const west = shed.find((s) => s.max[0] <= Math.min(...bravoXs) && s.max[0] >= Math.min(...bravoXs) - 4.5);
  const east = shed.find((s) => s.min[0] >= Math.max(...bravoXs) && s.min[0] <= Math.max(...bravoXs) + 5);
  assert.ok(west, 'the boathouse wall stands west of bravo');
  assert.ok(east, 'the boathouse wall stands east of bravo');
  // The free-for-all holds the three lanes, the gallery and the shore.
  assert.ok(def.spawns.ffa.length >= 16);
  assert.ok(def.spawns.ffa.some((s) => s.z < -20), 'a spawn on the headland');
  assert.ok(def.spawns.ffa.some((s) => s.z > 6), 'a spawn on the shore');
  assert.ok(def.spawns.ffa.some((s) => s.y > 5), 'a spawn on the gallery');
  assert.ok(def.spawns.ffa.some((s) => s.y < -4), 'a spawn on the rock shelf');
});

test('no spawn faces a wall: the way out or the fight is in front of every man', () => {
  const walled = [];
  for (const team of ['alpha', 'bravo', 'ffa']) {
    def.spawns[team].forEach((sp, i) => {
      let sum = 0;
      let near = Infinity;
      for (let a = -15; a <= 15; a += 5) {
        const dx = -Math.sin(sp.yaw + a * DEG);
        const dz = -Math.cos(sp.yaw + a * DEG);
        const t = world.raycast(sp.x, sp.y + EYE, sp.z, dx, 0, dz, RANGE, RAY.BULLET, hit) ? hit.t : RANGE;
        sum += t;
        near = Math.min(near, t);
      }
      if (sum / 7 < 5 || near < 1.5) {
        walled.push(`${team}[${i}] (${sp.x}, ${sp.z}) yaw ${Math.round(sp.yaw / DEG)}: mean ${(sum / 7).toFixed(1)} m, nearest ${near.toFixed(1)} m`);
      }
    });
  }
  assert.deepEqual(walled, []);
});

// Beyond the facing rule above (which looks along the spawn's own yaw): an enemy spawn in clear
// sight eye to eye is a duel the moment both spawns are taken, whatever way a man is facing.
test('no spawn sees an enemy spawn', () => {
  const los = (ax, ay, az, bx, by, bz) => world.lineOfSight(ax, ay, az, bx, by, bz, RAY.BULLET);
  for (const a of def.spawns.alpha) {
    for (const c of def.spawns.bravo) {
      assert.ok(!los(a.x, a.y + EYE, a.z, c.x, c.y + EYE, c.z), `spawn ${[a.x, a.z]} sees spawn ${[c.x, c.z]}`);
    }
  }
});

test('three levels, and a legible way up to each of them', () => {
  const levels = { turf: 0, rock: 0, gallery: 0 };
  const pos = [0, 0, 0];
  for (let n = 0; n < grid.nodeCount; n++) {
    grid.nodePos(n, pos);
    if (Math.abs(pos[1] - LEVEL.turf) < 0.05) levels.turf++;
    else if (Math.abs(pos[1] - LEVEL.rock) < 0.05) levels.rock++;
    else if (Math.abs(pos[1] - LEVEL.gallery) < 0.05) levels.gallery++;
  }
  assert.ok(levels.turf > 500, `${levels.turf} places to stand on the turf`);
  assert.ok(levels.rock > 200, `${levels.rock} places to stand on the rock shelf`);
  assert.ok(levels.gallery > 50, `${levels.gallery} places to stand on the gallery`);
  // The gallery is on the walked route: the way up is walked, not wished for.
  const gallery = nodeAtLevel(0, -16, LEVEL.gallery, 0.2);
  assert.ok(gallery >= 0, 'the gallery has ground');
  assert.ok(fromAlpha[gallery] >= 0, 'the gallery can be walked to from alpha spawn');
  assert.ok(fromBravo[gallery] >= 0, 'and from bravo spawn');
  // The way up is a real flight of steps, not a ramp of geometry.
  const flight = worldSolids.filter((s) => s.kind === 'step' && s.surface === 'metal_plate');
  assert.ok(flight.length >= 20, `${flight.length} steps of the tower stair`);
  assert.ok(Math.min(...flight.map((s) => s.min[1])) < 0.1, 'the flight starts on the turf');
  assert.ok(Math.max(...flight.map((s) => s.max[1])) > LEVEL.gallery - 0.2, 'the flight reaches the gallery');
  // And the cliff is climbed by steps too, not by a ramp of geometry.
  const cliffSteps = worldSolids.filter((s) => s.kind === 'step' && s.surface === 'granite');
  assert.ok(cliffSteps.length >= 20, `${cliffSteps.length} steps cut into the cliff`);
});

test('the tower is the signature: a tapered stone tower, a gallery, a lamp room and a slate cap', () => {
  const courses = worldSolids.filter((s) => s.kind === 'wall' && s.surface === 'granite'
    && s.min[0] >= TOWER.x0 - 0.01 && s.max[0] <= TOWER.x1 + 0.01
    && s.min[2] >= TOWER.z0 - 0.01 && s.max[2] <= TOWER.z1 + 0.01
    && s.min[1] >= LEVEL.turf - 0.01);
  assert.ok(courses.length >= 5, `${courses.length} courses of stone`);
  const byHeight = courses.slice().sort((a, b) => a.min[1] - b.min[1]);
  for (let i = 1; i < byHeight.length; i++) {
    const w = byHeight[i].max[0] - byHeight[i].min[0];
    const below = byHeight[i - 1].max[0] - byHeight[i - 1].min[0];
    assert.ok(w <= below + 1e-6, 'the tower tapers as it rises');
  }
  // The gallery corbels out over the cliff.
  const deck = worldSolids.find((s) => s.kind === 'floor' && Math.abs(s.max[1] - TOWER.gallery) < 1e-6
    && s.min[0] <= TOWER.x0 && s.max[0] >= TOWER.x1);
  assert.ok(deck, 'the gallery deck');
  assert.ok(deck.min[0] < TOWER.x0 && deck.max[0] > TOWER.x1, 'the gallery overhangs the tower east and west');
  assert.ok(deck.min[2] < TOWER.z0 && deck.max[2] > TOWER.z1, 'and north and south');
  // The lamp room is glazed on four sides and the cap is slate on top of it.
  const glass = worldSolids.filter((s) => s.surface === 'glass' && s.min[1] >= TOWER.gallery - 0.01);
  assert.ok(glass.length >= 4, 'the lamp room is glazed all round');
  const roof = worldSolids.filter((s) => s.kind === 'roof');
  assert.ok(roof.length >= 2, 'the cap is stepped');
  assert.equal(Math.max(...roof.map((r) => r.max[1])), def.bounds.max[1], 'the cap tops the site');
});

test('the site is lit by the lamps and the last of the sun, never by more than six at once', () => {
  assert.ok(def.lights.length <= MAP_MAX_LIGHTS, `${def.lights.length} lights`);
  // The engine keeps the nearest six live, so no single place on the site may be reached by more.
  const pos = [0, 0, 0];
  let worst = 0;
  for (let n = 0; n < grid.nodeCount; n++) {
    grid.nodePos(n, pos);
    let live = 0;
    for (const l of def.lights) {
      if (Math.hypot(pos[0] - l.pos[0], pos[1] - l.pos[1], pos[2] - l.pos[2]) <= l.range) live++;
    }
    if (live > worst) worst = live;
  }
  assert.ok(worst <= MAP_ACTIVE_LIGHTS, `${worst} lights reach one place, the engine keeps ${MAP_ACTIVE_LIGHTS}`);
  for (const l of def.lights) assert.ok(l.intensity > 0 && l.range > 0);
  // Blue hour: the sun is down over the water and the lamps carry the site.
  assert.equal(def.lighting.timeOfDay, 'blue hour');
  assert.ok(def.lighting.sunDir[1] > 0.15 && def.lighting.sunDir[1] < 0.5, 'the sun is low');
  assert.ok(def.lighting.ambientIntensity / def.lighting.sunIntensity <= 0.45, 'the shade side reads as shade');
  assert.ok(def.lighting.ambientIntensity / def.lighting.sunIntensity >= 0.2, 'the shade side is not black');
});

test('the site speaks only in its own props and surfaces', () => {
  const ALLOWED_PROPS = new Set([
    'ammo_crate', 'barrel', 'bench', 'burning_barrel', 'bush', 'cable_spool', 'crate_wood_l',
    'crate_wood_m', 'crate_wood_s', 'dead_tree', 'desk', 'flag_pole', 'forklift', 'generator',
    'jersey_barrier', 'locker_row', 'mooring_bollard', 'pallet_stack', 'power_pole', 'railing',
    'rubble_pile', 'sack_pile', 'sandbag_wall', 'shelf_rack', 'sign_board', 'street_light',
    'table', 'tarp', 'tyre_stack', 'water_tank',
  ]);
  for (const p of def.props) {
    assert.ok(ALLOWED_PROPS.has(p.type), `prop ${p.type} is not on the beacon's list`);
    assert.ok(!p.type.startsWith('kit_'), 'no kit assets');
  }
  const ALLOWED_SURFACES = new Set([
    'brick', 'concrete', 'dirt', 'glass', 'granite', 'gravel', 'metal_corrugated',
    'metal_plate', 'plaster', 'sand', 'wood_planks',
  ]);
  for (const s of worldSolids) assert.ok(ALLOWED_SURFACES.has(s.surface), `surface ${s.surface} is not on the list`);
  assert.ok(def.props.length >= 90, `only ${def.props.length} props`);
});

test('the zones name every part of the site, and the cameras read it', () => {
  const names = new Set(def.zones.map((z) => z.name));
  for (const n of ['SIGNAL STATION', 'KEEPER HOUSE', 'BEACON COURT', 'HAUL ROAD', 'CLIFF STEPS', 'BOATHOUSE', 'SLIPWAY', 'WEST SHORE', 'ROCK SHELF']) {
    assert.ok(names.has(n), n);
  }
  for (const z of def.zones) assert.match(z.name, /^[A-Z0-9 ]+$/, z.name);
  assert.equal(new Set(def.zones.map((z) => z.id)).size, def.zones.length, 'every zone has its own name');
  // The shots are inside the site and they look at the place.
  assert.ok(def.cinematic.length >= 2, `${def.cinematic.length} shots`);
  for (const shot of def.cinematic) {
    for (const v of [shot.pos, shot.look]) {
      assert.ok(v[0] >= def.bounds.min[0] && v[0] <= def.bounds.max[0], 'a camera inside the site');
      assert.ok(v[2] >= def.bounds.min[2] && v[2] <= def.bounds.max[2], 'a camera inside the site');
    }
  }
});
