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
// added at bf394297, all seven re-measured unchanged at bf394297). DS288
// (2026-12-23) re-measured the five maps whose team spawns moved inward for
// pacing: Foundry ~8 m toward the centre (open corners), Cordon 5 m to just
// behind its baffles, Bluestone 1 m, Sandhaven and Railyard 0.5 m — the most
// each screened strip takes before a spawn stands in a screen/baffle or the
// facing-view and lane-depth rules (tests/map-spawn-facing, the per-map
// design tests) break. Drydock's strip takes none: even 0.5 m opens a 25.3 m
// lane sightline (cap 22 m in tests/map-drydock-design), so it is unchanged.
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
// 0.1 s (measured 2026-12-19; DS288 pacing re-measure 2026-12-23 for the five
// maps whose team spawns moved — see the header and CONTRACT 5.6).
const CEILINGS = {
  drydock: { centreMedian: 10.6, centreMax: 13.6, objectiveMedian: 8.0, objectiveMax: 10.2 }, // measured 9.26/11.81, 6.94/8.88 (unchanged by DS288)
  sandhaven: { centreMedian: 9.8, centreMax: 11.5, objectiveMedian: 5.6, objectiveMax: 6.8 }, // measured 8.53/10.00, 4.86/5.91
  railyard: { centreMedian: 10.7, centreMax: 12.4, objectiveMedian: 8.2, objectiveMax: 9.3 }, // measured 9.33/10.80, 7.10/8.12
  cordon: { centreMedian: 9.3, centreMax: 10.4, objectiveMedian: 6.2, objectiveMax: 6.5 }, // measured 8.13/9.02, 5.40/5.69
  bluestone: { centreMedian: 11.3, centreMax: 13.0, objectiveMedian: 8.5, objectiveMax: 9.6 }, // measured 9.82/11.27, 7.36/8.33
  foundry: { centreMedian: 9.5, centreMax: 10.0, objectiveMedian: 5.1, objectiveMax: 5.5 }, // measured 8.26/8.73, 4.42/4.78
  beacon: { centreMedian: 6.9, centreMax: 7.5, objectiveMedian: 3.2, objectiveMax: 3.8 }, // measured 6.03/6.49, 2.79/3.30 (unchanged)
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
