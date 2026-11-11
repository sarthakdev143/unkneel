// Dev tool: build the navigation of every available map twice. Once with the
// bare reach model, compared with shared/maps/reach.js node for node and flood
// for flood; once as the bots use it (with the simulation's rules for steps,
// jumps and head room on top), reporting what those rules take away, how the
// build slices went and how a batch of routes plans.
//   node server/bots/dev/navcheck.js [mapId ...]
import { initMaps, loadMap, availableMapIds } from '../../../shared/maps/index.js';
import { createWorld } from '../../../shared/sim/world.js';
import { buildReachGrid, spawnReachability } from '../../../shared/maps/reach.js';
import { mulberry32 } from '../../../shared/math.js';
import { NavBuilder } from '../nav/build.js';
import { Planner, createJob, JOB, FAIL_NAMES } from '../nav/planner.js';
import { NODE } from '../nav/grid.js';

function build(world, mapDef, opts) {
  const builder = new NavBuilder(world, mapDef, opts);
  let slices = 0;
  let worst = 0;
  let total = 0;
  while (!builder.done) {
    const t0 = performance.now();
    builder.step(0.7);
    const dt = performance.now() - t0;
    worst = Math.max(worst, dt);
    total += dt;
    slices++;
  }
  return { grid: builder.grid, slices, worst, total };
}

/** Nodes reachable from `root` over the grid's cardinal moves. */
function flood(grid, root) {
  const seen = new Uint8Array(grid.nodeCount);
  const stack = [root];
  seen[root] = 1;
  while (stack.length) {
    const a = stack.pop();
    for (let d = 0; d < 4; d++) {
      const b = grid.edges[a * 8 + d];
      if (b >= 0 && !seen[b]) {
        seen[b] = 1;
        stack.push(b);
      }
    }
  }
  return seen;
}

await initMaps({ build: true });
const ids = process.argv.slice(2).length ? process.argv.slice(2) : availableMapIds();
for (const id of ids) {
  const mapDef = await loadMap(id);
  const world = createWorld(mapDef);
  const reach = buildReachGrid(mapDef);
  const sp = mapDef.spawns.alpha[0];

  // ---- the reach model, node for node ----
  const bare = build(world, mapDef, { reachModel: true }).grid;
  let same = reach.nodeCount === bare.nodeCount;
  if (same) for (let i = 0; i < bare.nodeCount; i++) if (reach.nodeY[i] !== bare.nodeY[i] || reach.nodeCol[i] !== bare.nodeCol[i]) same = false;
  const root = bare.nodeAt(sp.x, sp.y, sp.z, 0.35);
  const want = reach.flood(root, false);
  const seen = flood(bare, root);
  // A ghost (a surface buried under a paint-thin overlay) stands for the node right above it.
  let floodDiff = 0;
  let reachable = 0;
  let ghosts = 0;
  for (let i = 0; i < bare.nodeCount; i++) {
    const ghost = (bare.flags[i] & NODE.GHOST) !== 0;
    if (ghost) ghosts++;
    if (want[i] !== seen[ghost ? i + 1 : i]) floodDiff++;
    if (want[i]) reachable++;
  }
  console.log(`${id}: reach model: nodes ${bare.nodeCount} (reach.js ${reach.nodeCount}, identical ${same}), flood diff ${floodDiff} of ${reachable} reachable, ghosts ${ghosts}; spawnReachability ok ${spawnReachability(mapDef).ok}`);

  // ---- the bots' grid ----
  const { grid, slices, worst, total } = build(world, mapDef);
  const mine = flood(grid, grid.nodeAt(sp.x, sp.y, sp.z, 0.35));
  let lost = 0;
  let mainNodes = 0;
  let crouch = 0;
  let duck = 0;
  for (let i = 0; i < grid.nodeCount; i++) {
    if (seen[i] && !mine[i] && (grid.flags[i] & NODE.GHOST) === 0) lost++;
    if (grid.flags[i] & NODE.MAIN) mainNodes++;
    if (!(grid.flags[i] & NODE.STAND)) crouch++;
    if ((bare.flags[i] & NODE.STAND) && !(grid.flags[i] & NODE.STAND)) duck++;
  }
  let spawnsOff = 0;
  for (const key of ['alpha', 'bravo', 'ffa']) {
    for (const s of mapDef.spawns[key] || []) {
      const n = grid.nodeAt(s.x, s.y, s.z, 0.35);
      if (n < 0 || (grid.flags[n] & NODE.MAIN) === 0) spawnsOff++;
    }
  }
  let mainClusters = 0;
  for (let c = 0; c < grid.clusterCount; c++) mainClusters += grid.cMain[c];
  console.log(`  bot model: ${lost} reachable nodes given up (no walkable way in), main nodes ${mainNodes}, crouch nodes ${crouch} (${duck} of them only for the simulation's step), spawns outside the main component ${spawnsOff}`);
  console.log(`  clusters ${grid.clusterCount} (main ${mainClusters}), links ${grid.cAdjTo.length}, roam ${grid.roamClusters.length}, upper ${grid.upperClusters.length}, vantages ${grid.vantages.length} (upstairs ${grid.vantages.filter((v) => v.storey > 0).length})`);
  console.log(`  build ${total.toFixed(0)} ms in ${slices} slices, worst slice ${worst.toFixed(2)} ms (wall clock)`);

  // Routes between random roam clusters.
  const planner = new Planner(grid);
  const rng = mulberry32(7);
  const job = createJob();
  let ok = 0;
  let units = 0;
  let ms = 0;
  let worstMs = 0;
  let length = 0;
  let wps = 0;
  const N = 300;
  const fails = {};
  for (let i = 0; i < N; i++) {
    job.startNode = grid.cNode[grid.roamClusters[Math.floor(rng() * grid.roamClusters.length)]];
    job.goalNode = grid.cNode[grid.roamClusters[Math.floor(rng() * grid.roamClusters.length)]];
    job.seed = i + 1;
    const t0 = performance.now();
    const solved = planner.solveNow(job);
    const dt = performance.now() - t0;
    ms += dt;
    worstMs = Math.max(worstMs, dt);
    units += job.units;
    if (solved) {
      ok++;
      length += job.length;
      wps += job.count;
    } else fails[FAIL_NAMES[job.fail]] = (fails[FAIL_NAMES[job.fail]] || 0) + 1;
    if (job.state !== JOB.DONE && job.state !== JOB.FAILED) throw new Error('job left unfinished');
  }
  const st = planner.stats;
  console.log(`  routes ${ok}/${N} solved ${JSON.stringify(fails)}, mean ${(ms / N).toFixed(2)} ms (worst ${worstMs.toFixed(2)}), ${(units / N).toFixed(0)} units (coarse ${(st.coarseUnits / N).toFixed(0)}, fine ${(st.fineUnits / N).toFixed(0)}, smooth ${(st.smoothUnits / N).toFixed(0)}) = ${((ms * 1000) / units).toFixed(2)} us per unit, mean length ${(length / ok).toFixed(1)} m in ${(wps / ok).toFixed(1)} waypoints`);
}
