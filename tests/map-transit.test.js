// Spawn transit budgets (CONTRACT 5.6): BFS sprint time on the reach grid
// from every alpha/bravo spawn to (a) within 5 m of the bounds centre and
// (b) the nearest site/hardpoint area (ground nodes inside the rectangle).
//
// Anchors are areas, not points: rectangle centres and the exact centre point
// land inside containers, the Bluestone crusher and Foundry's pour pit on
// several maps (no standing node, or a node nobody can leave), so the honest
// measure is reaching the area. Far-side anchors are NOT pinned: Foundry's
// diagonal spawns make alpha-to-silo-bank / bravo-to-slag-pit cross-map runs
// long by design, and each spawn is measured to its nearest objective area.
// The metric is deterministic (BFS on a static grid: no noise, nothing to
// flake), so the x1.15 over the measured baselines recorded beside each cap
// below is not flake headroom: it is deliberate tolerance for future spawn
// tweaks of up to ~1 s, above which a spawn move is a design change that
// must re-measure and re-pin here and in CONTRACT 5.6 in the same commit.
// Baselines measured 2026-12-19 (the six originals at da36c45d, Beacon Point
// added at bf394297, all seven re-measured unchanged at bf394297).
// Caveat: 4-neighbour BFS (steps x cell) overstates diagonal travel vs an
// 8-direction path, and distance / SPRINT_SPEED ignores the stamina pool,
// so a "sprint second" is a path-length unit, not a literal timed run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMap, MAP_IDS, getMapMeta } from '../shared/maps/index.js';
import { buildReachGrid } from '../shared/maps/reach.js';
import { MOVE } from '../shared/constants.js';

const SPEED = MOVE.SPRINT_SPEED; // 6.9 m/s
const CENTRE_RADIUS = 5; // metres around the bounds centre

// Per-map ceilings in seconds (centre median/max, nearest-objective median/max):
// each cap is the worst-team measured baseline beside it x 1.15, rounded to
// 0.1 s (measured 2026-12-19; see the header for why 15%, and CONTRACT 5.6).
const CEILINGS = {
  drydock: { centreMedian: 10.6, centreMax: 13.6, objectiveMedian: 8.0, objectiveMax: 10.2 }, // measured 9.26/11.81, 6.94/8.88
  sandhaven: { centreMedian: 9.9, centreMax: 11.6, objectiveMedian: 5.7, objectiveMax: 6.9 }, // measured 8.61/10.07, 4.93/5.98
  railyard: { centreMedian: 10.8, centreMax: 12.5, objectiveMedian: 8.2, objectiveMax: 9.4 }, // measured 9.40/10.87, 7.17/8.19
  cordon: { centreMedian: 10.2, centreMax: 11.2, objectiveMedian: 7.0, objectiveMax: 7.4 }, // measured 8.86/9.75, 6.12/6.41
  bluestone: { centreMedian: 11.5, centreMax: 13.1, objectiveMedian: 8.6, objectiveMax: 9.8 }, // measured 9.96/11.41, 7.50/8.48
  foundry: { centreMedian: 11.3, centreMax: 11.8, objectiveMedian: 6.3, objectiveMax: 6.8 }, // measured 9.80/10.25, 5.49/5.94
  beacon: { centreMedian: 6.9, centreMax: 7.5, objectiveMedian: 3.2, objectiveMax: 3.8 }, // measured 6.03/6.49, 2.79/3.30
};

// Competitive maps only: 'graveyard' is zombies-only co-op (selectableMaps
// never offers it for PvP) and 'testrange' is dev-only. Named explicitly so
// the coverage test fails loudly the day a new competitive map lands in
// MAP_IDS without measured ceilings here.
const TRANSIT_EXEMPT = ['graveyard', 'testrange'];

test('map-transit: ceilings cover every competitive map in MAP_IDS', () => {
  for (const id of TRANSIT_EXEMPT) assert.ok(MAP_IDS.includes(id), `map-transit: exempt "${id}" is not in MAP_IDS (stale exemption)`);
  const competitive = MAP_IDS.filter((id) => !TRANSIT_EXEMPT.includes(id) && !getMapMeta(id).devOnly);
  assert.deepEqual(
    Object.keys(CEILINGS).sort(),
    [...competitive].sort(),
    `map-transit: CEILINGS must pin exactly the competitive maps (${competitive.join(', ')}); measure any new map and add its x1.15 ceilings here and in CONTRACT 5.6`,
  );
});

/** Walking distance (grid steps * cell) from one node to every other node.
 * Copied from tests/map-sandhaven-layout.test.js (the reach-grid precedent). */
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

/** Lowest node of every column (nodes are sorted by height), with positions. */
function groundNodes(grid) {
  const out = [];
  const p = [0, 0, 0];
  for (let col = 0; col < grid.nx * grid.nz; col++) {
    const node = grid.colStart[col];
    if (node >= grid.colStart[col + 1]) continue;
    grid.nodePos(node, p);
    out.push({ node, x: p[0], z: p[2] });
  }
  return out;
}

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Shortest BFS distance from a distance array to any node in the set, in sprint seconds. */
function secondsTo(dist, nodes) {
  let best = Infinity;
  for (const n of nodes) if (dist[n] < best) best = dist[n];
  return best / SPEED;
}

for (const [id, cap] of Object.entries(CEILINGS)) {
  test(`map-transit: ${id} spawn-to-centre/objective sprint budgets`, async () => {
    const def = await loadMap(id);
    const grid = buildReachGrid(def);
    const grounds = groundNodes(grid);
    const cx = (def.bounds.min[0] + def.bounds.max[0]) / 2;
    const cz = (def.bounds.min[2] + def.bounds.max[2]) / 2;
    const centreNodes = grounds.filter((g) => Math.hypot(g.x - cx, g.z - cz) <= CENTRE_RADIUS).map((g) => g.node);
    const objectiveRects = [...(def.sites || []), ...(def.hardpoints || [])];
    assert.ok(objectiveRects.length > 0, `${id}: no sites/hardpoints to anchor to`);
    const objectiveNodes = grounds.filter((g) => objectiveRects.some((r) => g.x >= r.min[0] && g.x <= r.max[0] && g.z >= r.min[1] && g.z <= r.max[1])).map((g) => g.node);
    assert.ok(centreNodes.length > 0, `${id}: no ground node within ${CENTRE_RADIUS} m of the bounds centre`);
    assert.ok(objectiveNodes.length > 0, `${id}: no ground node in any site/hardpoint`);

    for (const team of ['alpha', 'bravo']) {
      assert.ok(def.spawns[team].length > 0, `${id}: no ${team} spawns`);
      const centreSecs = [];
      const objectiveSecs = [];
      for (const spawn of def.spawns[team]) {
        const start = grid.nodeAt(spawn.x, spawn.y, spawn.z);
        assert.ok(start >= 0, `${id}: ${team} spawn at ${spawn.x}, ${spawn.y}, ${spawn.z} has no walkable node`);
        const dist = distances(grid, start);
        centreSecs.push(secondsTo(dist, centreNodes));
        objectiveSecs.push(secondsTo(dist, objectiveNodes));
      }
      for (const [label, secs, medianCap, maxCap] of [
        ['centre', centreSecs, cap.centreMedian, cap.centreMax],
        ['objective', objectiveSecs, cap.objectiveMedian, cap.objectiveMax],
      ]) {
        assert.ok(secs.every(Number.isFinite), `${id}: a ${team} spawn cannot walk to the ${label} anchor`);
        assert.ok(median(secs) <= medianCap, `${id}: ${team} median sprint to ${label} is ${median(secs).toFixed(2)} s > ${medianCap} s`);
        assert.ok(Math.max(...secs) <= maxCap, `${id}: slowest ${team} sprint to ${label} is ${Math.max(...secs).toFixed(2)} s > ${maxCap} s`);
      }
    }
  });
}
