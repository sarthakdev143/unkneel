// Sandhaven: validity, budgets, reachability, gap widths, mirrored fairness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build, planToWorld } from '../shared/maps/sandhaven.js';
import { loadMap } from '../shared/maps/index.js';
import { validateMap, computeMapHash } from '../shared/maps/builder.js';
import { spawnReachability, buildReachGrid } from '../shared/maps/reach.js';
import { SOLID, MAP_MAX_LIGHTS } from '../shared/constants.js';

const def = build();
const SH = 3.2;

/** Positions a round is fought over, on both walk levels, in plan coordinates (as written in sandhaven.js): [x, y, z]. `E` names are the mirror of `W`. */
const KEY_PLAN = {
  fountain: [0, 0.03, -4], arch: [0, 0.03, -13.5], well: [0, 0, -21], hall: [0, 0.08, 13], ruinBack: [0, 0, 34], ruinSlab: [0, SH, 28],
  squareW: [-12, 0.03, 0], squareE: [12, 0.03, 0],
  terraceW: [-24, SH, -20], terraceE: [24, SH, -20],
  upstairsW: [-9, SH, -16], upstairsE: [9, SH, -16],
  watchW: [-22, SH, -1], watchE: [22, SH, -1],
  balconyW: [-16.7, 2.8, 2.5], balconyE: [16.7, 2.8, 2.5],
  courtW: [-20, 0.03, 31], courtE: [20, 0.03, 31],
  streetW: [-22, 0.03, 21], streetE: [22, 0.03, 21],
};
/** The same positions in the built (opened-up) map. */
const KEY = Object.fromEntries(Object.entries(KEY_PLAN).map(([k, p]) => { const [x, z] = planToWorld(p[0], p[2]); return [k, [x, p[1], z]]; }));

/** Walking distance (grid steps * cell) from one node to every other node. */
function distances(grid, start) {
  const dist = new Float32Array(grid.nodeCount).fill(Infinity);
  const { nx, nz } = grid;
  let frontier = [start];
  dist[start] = 0;
  while (frontier.length > 0) {
    const next = [];
    for (const a of frontier) {
      const col = grid.nodeCol[a];
      const ix = col % nx;
      const iz = (col - ix) / nx;
      const cols = [];
      if (ix > 0) cols.push(col - 1);
      if (ix < nx - 1) cols.push(col + 1);
      if (iz > 0) cols.push(col - nx);
      if (iz < nz - 1) cols.push(col + nx);
      for (const c of cols) {
        for (let n = grid.colStart[c]; n < grid.colStart[c + 1]; n++) {
          if (dist[n] !== Infinity || !grid.canMove(a, n)) continue;
          dist[n] = dist[a] + grid.cell;
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return dist;
}

/** Both-way connectivity of every key position on a grid, from the first alpha spawn. */
function keyReport(grid) {
  const s = def.spawns.alpha[0];
  const root = grid.nodeAt(s.x, s.y, s.z);
  const fwd = grid.flood(root);
  const back = grid.flood(root, true);
  const bad = [];
  for (const [name, p] of Object.entries(KEY)) {
    const n = grid.nodeAt(p[0], p[1], p[2]);
    if (n < 0) bad.push(`${name}: nothing to stand on`);
    else if (!fwd[n]) bad.push(`${name}: cannot be reached`);
    else if (!back[n]) bad.push(`${name}: cannot be left`);
  }
  return { root, fwd, back, bad };
}

test('sandhaven builds, validates and is registered', async () => {
  assert.deepEqual(validateMap(def), []);
  assert.equal(def.id, 'sandhaven');
  assert.equal(def.name, 'Sandhaven');
  const viaRegistry = await loadMap('sandhaven');
  assert.equal(viaRegistry.hash, def.hash);
  assert.equal(computeMapHash(def), def.hash);
});

test('sandhaven build is deterministic', () => {
  const again = build();
  assert.equal(again.hash, def.hash);
  assert.equal(JSON.stringify(again), JSON.stringify(def));
});

test('sandhaven spawn counts and budgets', () => {
  assert.ok(def.spawns.alpha.length >= 8, `alpha spawns ${def.spawns.alpha.length}`);
  assert.ok(def.spawns.bravo.length >= 8, `bravo spawns ${def.spawns.bravo.length}`);
  assert.equal(def.spawns.alpha.length, def.spawns.bravo.length);
  assert.ok(def.spawns.ffa.length >= 16, `ffa spawns ${def.spawns.ffa.length}`);
  assert.ok(def.solids.length <= 1900, `solids ${def.solids.length} > 1900`);
  assert.ok(def.props.length <= 450, `props ${def.props.length} > 450`);
  assert.ok(def.lights.length <= MAP_MAX_LIGHTS, `lights ${def.lights.length}`);
  // The 86 x 70 m plan with its market square opened up 14 m wider: 100 x 70 m (MapBuilder.stretch), two walk levels.
  assert.equal(def.bounds.max[0] - def.bounds.min[0], 100);
  assert.equal(def.bounds.max[2] - def.bounds.min[2], 70);
});

test('sandhaven: every spawn reaches every other spawn (spawnReachability)', () => {
  const r = spawnReachability(def);
  assert.deepEqual(r.unplaced, []);
  assert.deepEqual(r.unreachable, []);
  assert.equal(r.ok, true);
  assert.equal(r.spawns.length, def.spawns.alpha.length + def.spawns.bravo.length + def.spawns.ffa.length);
});

test('sandhaven: every spawn and key position is reachable on foot, standing, without a jump', () => {
  const opts = { jump: 0.45, clearance: 1.8 };
  const r = spawnReachability(def, opts);
  assert.deepEqual(r.unplaced, []);
  assert.deepEqual(r.unreachable, []);
  assert.deepEqual(keyReport(buildReachGrid(def, opts)).bad, []);
});

test('sandhaven: every walkable gap is at least 1.0 m wide', () => {
  // Grow every obstacle by 0.1 m per side and test on a 0.1 m grid: a 1.0 m gap is then
  // always found (0.8 m left for the 0.69 m test hull), a gap under 0.89 m never is.
  const D = 0.1;
  const fat = {
    ...def,
    solids: def.solids.map((s) => {
      if ((s.flags & SOLID.PLAYER_PASS) !== 0 || s.kind === 'floor' || s.kind === 'roof' || s.kind === 'step') return s;
      return { ...s, min: [s.min[0] - D, s.min[1], s.min[2] - D], max: [s.max[0] + D, s.max[1], s.max[2] + D] };
    }),
  };
  const r = spawnReachability(fat, { cell: 0.1 });
  assert.deepEqual(r.unplaced, []);
  assert.deepEqual(r.unreachable, []);
  assert.deepEqual(keyReport(buildReachGrid(fat, { cell: 0.1 })).bad, []);
});

test('sandhaven: both walk levels are connected both ways, nothing is a trap, roofs stay out of reach', () => {
  const grid = buildReachGrid(def);
  const { fwd, back, bad } = keyReport(grid);
  assert.deepEqual(bad, []);
  let highest = 0;
  let traps = 0;
  for (let n = 0; n < grid.nodeCount; n++) {
    if (!fwd[n]) continue;
    if (grid.nodeY[n] > highest) highest = grid.nodeY[n];
    if (!back[n]) traps++;
  }
  assert.equal(traps, 0, 'a reachable place has no way back');
  // The upper level is 3.2 m; the tallest thing to stand on there is a 0.9 m terrace parapet.
  assert.ok(highest >= SH && highest <= 4.15, `highest reachable surface is ${highest.toFixed(2)} m`);
});

test('sandhaven: both teams travel the same distance to every contested position', () => {
  const grid = buildReachGrid(def);
  const mirrorOf = (name) => (name.endsWith('W') ? `${name.slice(0, -1)}E` : name.endsWith('E') ? `${name.slice(0, -1)}W` : name);
  const perTeam = {};
  for (const team of ['alpha', 'bravo']) {
    const fields = def.spawns[team].map((s) => distances(grid, grid.nodeAt(s.x, s.y, s.z)));
    perTeam[team] = {};
    for (const [name, p] of Object.entries(KEY)) {
      const n = grid.nodeAt(p[0], p[1], p[2]);
      const d = fields.map((f) => f[n]);
      perTeam[team][name] = { avg: d.reduce((a, c) => a + c, 0) / d.length, min: Math.min(...d) };
    }
  }
  for (const name of Object.keys(KEY)) {
    const a = perTeam.alpha[name];
    const b = perTeam.bravo[mirrorOf(name)];
    assert.ok(Number.isFinite(a.avg) && Number.isFinite(b.avg), `${name}: no path`);
    assert.ok(Math.abs(a.avg - b.avg) <= 1.5, `${name}: alpha walks ${a.avg.toFixed(1)} m, bravo ${b.avg.toFixed(1)} m`);
    assert.ok(Math.abs(a.min - b.min) <= 1.5, `${name}: nearest alpha spawn ${a.min.toFixed(1)} m, bravo ${b.min.toFixed(1)} m`);
  }
  // The centre is contested: nobody gets there in under 6 s of sprinting (6.9 m/s); the average is about 10 s.
  for (const name of ['fountain', 'well', 'hall']) {
    const d = perTeam.alpha[name].avg;
    assert.ok(d > 41 && d < 97, `${name} is ${d.toFixed(1)} m from the alpha spawns`);
  }
});

test('sandhaven: no ground point is more than 7.5 m from cover (the square is open ground on purpose)', () => {
  // Cover = anything that blocks a player, stands on the ground and is at least crouch-height (0.8 m).
  const grid = buildReachGrid(def);
  const s = def.spawns.alpha[0];
  const reach = grid.flood(grid.nodeAt(s.x, s.y, s.z));
  const cover = def.solids.filter((c) => (c.flags & SOLID.PLAYER_PASS) === 0 && c.kind !== 'barrier' && c.min[1] < 0.5 && c.max[1] >= 0.8);
  let worst = 0;
  let where = '';
  const p = [0, 0, 0];
  for (let n = 0; n < grid.nodeCount; n += 2) {
    if (!reach[n] || grid.nodeY[n] > 0.2) continue;
    grid.nodePos(n, p);
    let best = Infinity;
    for (const c of cover) {
      const dx = Math.max(c.min[0] - p[0], 0, p[0] - c.max[0]);
      const dz = Math.max(c.min[2] - p[2], 0, p[2] - c.max[2]);
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    if (best > worst) {
      worst = best;
      where = `${p[0].toFixed(1)}, ${p[2].toFixed(1)}`;
    }
  }
  assert.ok(Math.sqrt(worst) <= 7.5, `${Math.sqrt(worst).toFixed(1)} m of open ground around ${where}`);
});

test('sandhaven: zones tile the map and every spawn stands in exactly one', () => {
  const b = def.bounds;
  let area = 0;
  def.zones.forEach((z, i) => {
    area += (z.max[0] - z.min[0]) * (z.max[1] - z.min[1]);
    for (let j = i + 1; j < def.zones.length; j++) {
      const o = def.zones[j];
      const ox = Math.min(z.max[0], o.max[0]) - Math.max(z.min[0], o.min[0]);
      const oz = Math.min(z.max[1], o.max[1]) - Math.max(z.min[1], o.min[1]);
      assert.ok(!(ox > 1e-6 && oz > 1e-6), `zones ${z.id} and ${o.id} overlap`);
    }
    assert.match(z.name, /^[A-Z][A-Z ]+$/, `zone name "${z.name}"`);
  });
  assert.ok(Math.abs(area - (b.max[0] - b.min[0]) * (b.max[2] - b.min[2])) < 1e-6, 'zones do not cover the whole map');
  for (const key of ['alpha', 'bravo', 'ffa']) {
    for (const s of def.spawns[key]) {
      const hits = def.zones.filter((z) => s.x > z.min[0] && s.x < z.max[0] && s.z > z.min[1] && s.z < z.max[1]);
      assert.equal(hits.length, 1, `spawn at ${s.x}, ${s.z}`);
    }
  }
});
