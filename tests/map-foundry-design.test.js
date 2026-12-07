// Foundry, the level-design rules of its brief measured on the data: a night-shift steel
// foundry with three lanes down the lot, a casting hall over a molten pour pit that breaks the
// central line, a rail siding under a container gantry, a cooling yard and a slag pit. The scrap
// bay is cover and never a perch; the well is looked at from the bridges and entered from nowhere;
// both teams run the same time to the hall.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, HALL, PIT, KERB, BRIDGE, CENTRE_LINE, ANNEXE, SIDING, BANK, SLAG, LOT } from '../shared/maps/foundry.js';
import { buildReachGrid } from '../shared/maps/reach.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { MOVE, RAY } from '../shared/constants.js';

const def = build();
const grid = buildReachGrid(def);
const EYE = 1.62;
const sim = simStatus();
const needWorld = sim.world ? false : `shared/sim/world.js is a placeholder (${sim.placeholders.join(', ')})`;
const world = sim.world ? createWorld(def) : null;
const nodeOf = (p) => grid.nodeAt(p[0], p[1], p[2], 0.5);
const worldSolids = def.solids.slice(0, def.worldSolidCount);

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

test('the lot is 100 x 80 m of gravel, and the two yards are exact mirrors', () => {
  const b = def.bounds;
  assert.equal(b.max[0] - b.min[0], 100);
  assert.equal(b.max[2] - b.min[2], 80);
  assert.equal(b.min[0], LOT.x0);
  assert.equal(b.max[2], LOT.z1);
  // Everything west of the hall is mirrored east: the same props, at the mirrored place.
  const west = def.props.filter((p) => p.x < -10.25);
  const east = def.props.filter((p) => p.x > 10.25);
  assert.equal(west.length, east.length, 'the yards carry the same number of props');
  for (const p of west) {
    const twin = east.find((q) => Math.abs(q.x + p.x) < 1e-6 && Math.abs(q.z - p.z) < 1e-6 && q.type === p.type);
    assert.ok(twin, `${p.type} at ${p.x}, ${p.z} has no mirror`);
  }
});

test('the casting hall stands 20 x 22 m: brick to the eaves at 8 m, a ridge at 12 m', () => {
  const walls = worldSolids.filter((s) => s.kind === 'wall' && s.surface === 'brick');
  assert.ok(walls.length >= 4, 'brick walls all round');
  // The four walls run from the floor to the eaves; the gable is stepped in brick above them.
  const gable = walls.filter((w) => w.min[1] >= HALL.eave - 1e-6);
  const hall = walls.filter((w) => w.min[1] < HALL.eave - 1e-6);
  assert.ok(hall.length >= 4, 'four walls stand on the floor');
  for (const w of hall) {
    assert.ok(Math.abs(w.max[1] - HALL.eave) < 1e-6, `a wall ends at ${w.max[1]} m`);
  }
  assert.ok(gable.length >= 8, 'the gable is stepped in brick above the eaves');
  for (const w of gable) {
    assert.ok(w.min[1] >= HALL.eave - 1e-6, 'a gable step starts at the eaves');
    assert.ok(w.max[1] > HALL.eave && w.max[1] <= HALL.ridge - 0.35, `a gable step tops at ${w.max[1]} m`);
  }
  const roofs = worldSolids.filter((s) => s.kind === 'roof');
  assert.ok(roofs.length >= 2, 'a stepped gable roof');
  assert.equal(Math.max(...roofs.map((r) => r.max[1])), HALL.ridge, 'the ridge is 12 m over z = 0');
  // The casting floor is at 0 and it is in four pieces: the well is punched out of it.
  const slabs = worldSolids.filter((s) => s.kind === 'floor' && Math.abs(s.max[1]) < 1e-6
    && s.min[0] >= HALL.x0 - 1e-6 && s.max[0] <= HALL.x1 + 1e-6
    && s.min[2] >= HALL.z0 - 1e-6 && s.max[2] <= HALL.z1 + 1e-6);
  assert.equal(slabs.length, 4, 'the casting floor is in four pieces around the well');
  const laid = slabs.reduce((a, s) => a + (s.max[0] - s.min[0]) * (s.max[2] - s.min[2]), 0);
  const want = (HALL.x1 - HALL.x0) * (HALL.z1 - HALL.z0) - (PIT.x1 - PIT.x0 + 0.1) * (PIT.z1 - PIT.z0 + 0.1);
  assert.ok(Math.abs(laid - want) < 1e-6, `the casting floor lays ${laid} of ${want} m2`);
});

test('the pour pit is a 5 x 3 m well 1.5 m deep, kerbed on all four sides at 1.9 m', () => {
  assert.equal(PIT.x1 - PIT.x0, 5);
  assert.equal(PIT.z1 - PIT.z0, 3);
  assert.equal(PIT.floor, -1.5, 'the floor of the well is 1.5 m below the casting floor');
  // The well has its own floor: the pour skin, 1.5 m down, spread under the whole well.
  const well = worldSolids.find((s) => s.kind === 'floor' && s.max[1] <= PIT.floor + 1e-6
    && s.min[0] <= 0 && s.max[0] >= 0 && s.min[2] <= 0 && s.max[2] >= 0);
  assert.ok(well, 'the well has its own floor');
  assert.equal(Math.round(well.max[1] * 100) / 100, PIT.floor);
  assert.ok(well.min[0] <= PIT.x0 && well.max[0] >= PIT.x1, 'the pour skin spans the well');
  assert.ok(well.min[2] <= PIT.z0 && well.max[2] >= PIT.z1, 'the pour skin spans the well');
  // The kerb: four steel walls, 0.4 m thick and 1.9 m high, one on every side of the well.
  const kerb = worldSolids.filter((s) => s.kind === 'wall' && s.surface === 'metal_plate' && Math.abs(s.max[1] - KERB.height) < 1e-6);
  assert.equal(kerb.length, 4, 'a kerb on each side of the well');
  assert.equal(KERB.height, 1.9, 'the kerb stands 1.9 m: high enough to hide a man across it');
  assert.equal(KERB.thickness, 0.4);
  for (const k of kerb) {
    const thick = Math.min(k.max[0] - k.min[0], k.max[2] - k.min[2]);
    assert.ok(Math.abs(thick - KERB.thickness) < 1e-6, `a kerb run is ${thick} m thick`);
    assert.ok(k.min[1] <= 0.01, 'the kerb starts on the floor');
  }
  // Each kerb run is named by the face it keeps against the well.
  const side = (k) => {
    if (Math.abs(k.max[0] - PIT.x0) < 1e-6) return 'west';
    if (Math.abs(k.min[0] - PIT.x1) < 1e-6) return 'east';
    if (Math.abs(k.max[2] - PIT.z0) < 1e-6) return 'north';
    return 'south';
  };
  const sides = new Set(kerb.map(side));
  assert.deepEqual([...sides].sort(), ['east', 'north', 'south', 'west'], 'the well is kerbed all round');
});

test('the two catwalk bridges are the only way over the well, and the well is entered from nowhere', () => {
  const decks = worldSolids.filter((s) => s.kind === 'floor' && Math.abs(s.max[1] - BRIDGE.deck) < 1e-6);
  assert.equal(decks.length, 2, 'two bridges');
  for (const [x0, x1] of [BRIDGE.west, BRIDGE.east]) {
    const d = decks.find((s) => s.min[0] >= x0 - 0.01 && s.max[0] <= x1 + 0.01);
    assert.ok(d, `a deck from ${x0} to ${x1}`);
    assert.ok(d.min[2] <= BRIDGE.z0 && d.max[2] >= BRIDGE.z1, 'the deck spans the well');
  }
  // Over the well itself the only ground a man can stand on is the two decks: the roof is
  // a roof, the kerb is clipped, and the pour is 1.5 m down with no way in.
  const over = new Map();
  const pos = [0, 0, 0];
  for (let n = 0; n < grid.nodeCount; n++) {
    grid.nodePos(n, pos);
    if (pos[0] <= PIT.x0 || pos[0] >= PIT.x1 || pos[2] <= PIT.z0 || pos[2] >= PIT.z1) continue;
    if (fromAlpha[n] < 0 && fromBravo[n] < 0) continue;
    over.set(pos[1].toFixed(2), (over.get(pos[1].toFixed(2)) || 0) + 1);
  }
  assert.deepEqual([...over.keys()].sort(), ['2.30'], 'the well is crossed by the two decks and nothing else');
  // And the floor of the well is never reached: the kerb is closed, so the pour is only seen from above.
  const floorNode = nodeOf([0, PIT.floor, 0]);
  assert.ok(floorNode >= 0, 'the well has a floor');
  assert.equal(fromAlpha[floorNode], -1, 'nobody can get down into the well');
  assert.equal(fromBravo[floorNode], -1, 'nor from the other side');
});

test('the central line is broken at floor level and open from the bridge', { skip: needWorld }, () => {
  const los = (a, b) => world.lineOfSight(a[0], a[1], a[2], b[0], b[1], b[2], RAY.BULLET);
  // Across the well, and nothing else: the kerb is what breaks the line.
  assert.ok(!los([-4.5, EYE, 0], [4.5, EYE, 0]), 'a standing man cannot see across the well');
  assert.ok(!los([-6, EYE, 0], [6, EYE, 0]), 'the 12 m central line is closed');
  // On a bridge the same line is open: the deck is the one place the hall is one room again.
  assert.ok(los([-4.5, BRIDGE.deck + EYE, 0], [4.5, BRIDGE.deck + EYE, 0]), 'the bridge sees down the hall');
  // And the pour itself is in sight from the deck.
  assert.ok(world.sightLine(0, BRIDGE.deck + EYE, 0, 0, PIT.floor + 0.5, 0), 'the pour is seen from the bridge');
});

test('three lanes run the length of the lot, and each can be walked end to end', () => {
  const lanes = {
    'the rail lane (west siding)': [[-44, 0, -12], [-20, 0, -4]],
    'the rail lane (east siding)': [[44, 0, -12], [20, 0, -4]],
    'the hall lane (north apron to south apron)': [[0, 0, -12], [0, 0, 15]],
    'the slag lane (west)': [[-46, 0, 18], [-46, 0, 30]],
    'the slag lane (east)': [[46, 0, 18], [46, 0, 30]],
  };
  for (const [name, [from, to]] of Object.entries(lanes)) {
    const a = nodeOf(from);
    const b = nodeOf(to);
    assert.ok(a >= 0, `${name}: the north end has ground to stand on`);
    assert.ok(b >= 0, `${name}: the south end has ground to stand on`);
    assert.ok(fromAlpha[a] >= 0 && fromAlpha[b] >= 0, `${name}: both ends are on the walked route`);
    // The lane is a route, not two islands: the flood that reaches one end reaches the other.
    assert.ok(grid.canMove(a, a), 'the grid is connected');
    const reach = field([a]);
    assert.ok(reach[b] >= 0, `${name}: the lane is not walkable end to end`);
  }
});

test('the scrap bay is full cover and never a perch', () => {
  const containers = def.props.filter((p) => p.type === 'container_20' || p.type === 'container_40');
  assert.ok(containers.length >= 8, `only ${containers.length} containers`);
  const pos = [0, 0, 0];
  let tops = 0;
  let reached = 0;
  for (let n = 0; n < grid.nodeCount; n++) {
    grid.nodePos(n, pos);
    if (Math.abs(pos[1] - 2.49) > 0.01) continue;
    tops++;
    if (fromAlpha[n] >= 0) reached++;
  }
  assert.ok(tops > 100, 'the containers have tops');
  assert.equal(reached, 0, 'no container top is on the walked route: the bay is cover, not a perch');
});

test('the lot speaks only in the catalogue\'s props and surfaces', () => {
  const ALLOWED_PROPS = new Set([
    'container_20', 'container_40', 'forklift', 'cargo_truck', 'gantry_crane', 'pipe_run',
    'generator', 'water_tank', 'barrel', 'sandbag_wall', 'pallet_stack', 'rubble_pile',
    'burning_barrel', 'street_light', 'power_pole', 'jersey_barrier', 'cable_spool', 'railing',
  ]);
  for (const p of def.props) {
    assert.ok(ALLOWED_PROPS.has(p.type), `prop ${p.type} is not on the foundry's list`);
    assert.ok(!p.type.startsWith('kit_'), 'no kit assets');
  }
  const ALLOWED_SURFACES = new Set([
    'brick', 'concrete', 'concrete_dark', 'metal_plate', 'metal_rust', 'metal_corrugated',
    'painted_metal', 'gravel', 'dirt', 'steel_plate', 'steel_corrugated',
  ]);
  for (const s of worldSolids) assert.ok(ALLOWED_SURFACES.has(s.surface), `surface ${s.surface} is not on the list`);
  assert.ok(def.props.length >= 90, `only ${def.props.length} props`);
  assert.ok(def.lights.length <= 16, `${def.lights.length} lights`);
});

test('the teams start in opposite corners and run the same time to the hall', () => {
  const alpha = def.spawns.alpha;
  const bravo = def.spawns.bravo;
  assert.equal(alpha.length, 10);
  assert.equal(bravo.length, 10);
  assert.ok(alpha.every((s) => s.x < 0 && s.z > 0), 'alpha starts in the south-west');
  assert.ok(bravo.every((s) => s.x > 0 && s.z < 0), 'bravo starts in the north-east');
  // Each end wall has a 2 m door in its south half and a 4 m rail shutter in its north
  // half. Alpha comes up from the south-west and uses the door; bravo comes down from the
  // north-east and uses the shutter. So each team is measured against its own way in.
  const points = {
    'the near entrance': [[-9.5, 0, 4], [10, 0, -7]],
    'the far entrance': [[-10, 0, -7], [9.5, 0, 4]],
    'the near bridge': [[-1.45, BRIDGE.deck, 0], [1.45, BRIDGE.deck, 0]],
    'the far bridge': [[1.45, BRIDGE.deck, 0], [-1.45, BRIDGE.deck, 0]],
  };
  for (const [name, [p, q]] of Object.entries(points)) {
    const na = nodeOf(p);
    const nb = nodeOf(q);
    assert.ok(na >= 0 && nb >= 0, `${name} has ground to stand on`);
    const a = seconds(fromAlpha[na]);
    const c = seconds(fromBravo[nb]);
    assert.ok(Math.abs(a - c) <= 1.0, `${name}: alpha ${a.toFixed(1)} s, bravo ${c.toFixed(1)} s`);
    assert.ok(a > 4, `${name} is ${a.toFixed(1)} s from the spawn`);
  }
});

test('it is the night shift: the lamps carry the lot and the sky only fills the shade', () => {
  const l = def.lighting;
  assert.equal(l.timeOfDay, 'night shift');
  assert.equal(l.backdrop, 'city');
  assert.equal(l.ambience, 'range');
  assert.ok(l.ambientIntensity / l.sunIntensity <= 0.36, 'the shade side reads as shade');
  assert.ok(l.ambientIntensity / l.sunIntensity >= 0.2, 'the shade side is not black');
  assert.ok(l.fogDensity > 0.004 && l.fogDensity < 0.012, `haze ${l.fogDensity}`);
  assert.ok(l.grade.contrast >= 1.1, 'the grade has some bite');
  assert.ok(l.grade.saturation <= 0.95, 'the night takes the colour out a little');
  assert.ok(l.grade.vignette >= 0.3, 'the corners fall away');
  // Lamps, not a sun: the lot is lit from the fixtures.
  const lamps = def.lights.filter((q) => q.pos[1] > 1);
  assert.ok(lamps.length >= 10, `only ${lamps.length} lamps`);
  assert.ok(def.lights.every((q) => q.intensity > 0 && q.range > 0));
});

test('the zones name every part of the site', () => {
  const names = new Set(def.zones.map((z) => z.name));
  for (const n of ['CASTING HALL', 'POUR PIT', 'SIDING', 'SILO BANK', 'COOLING YARD', 'SLAG PIT', 'YARD']) {
    assert.ok(names.has(n), n);
  }
  for (const z of def.zones) assert.match(z.name, /^[A-Z0-9 ]+$/, z.name);
});
