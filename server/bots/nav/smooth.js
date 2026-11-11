// String pulling: turns the cell-by-cell node path of the planner into the few
// waypoints a bot actually steers at. A stretch of path collapses into one
// straight leg when the bot could walk that line blind, i.e. every cell under
// it is level walking and keeps two cells of clearance from walls and ledges;
// where the path squeezes through a doorway the leg follows the planned cells
// (which the clearance-weighted search already centred). Jumps, drops and
// crouch stretches always get their own waypoint, flagged.

import { WALK_DY, LINE_DY, NODE } from './grid.js';

export const WAYPOINT_MAX = 96;
/** Waypoint flag bits: what it takes to reach the waypoint from the one before. */
export const WP = Object.freeze({
  JUMP: 1, // climb: needs a jump
  DROP: 2, // step off a ledge
  CROUCH: 4, // crouch all the way
  NARROW: 8, // little clearance: steer exactly, do not cut the corner
});

/** Path nodes a single leg may span (10 m). */
const LOOK = 40;
const LINE_CLEAR = 2;

export function createSmoother() {
  return {
    /** @type {import('./grid.js').NavGrid|null} */
    grid: null,
    /** @type {Int32Array|null} */
    path: null,
    n: 0,
    /** @type {any} */
    job: null,
    anchor: 0,
    done: true,
    /** @param {import('./grid.js').NavGrid} grid @param {Int32Array} path @param {number} n @param {any} job */
    begin(grid, path, n, job) {
      this.grid = grid;
      this.path = path;
      this.n = n;
      this.job = job;
      this.anchor = 0;
      this.done = false;
      job.count = 0;
      job.length = 0;
      job.partial = false;
    },
  };
}

function emit(sm, node, flag) {
  const job = sm.job;
  const grid = sm.grid;
  const i = job.count++;
  const x = grid.nodeX(node);
  const y = grid.nodeY[node];
  const z = grid.nodeZ(node);
  const from = i > 0 ? job.wNode[i - 1] : sm.path[0];
  const dx = x - grid.nodeX(from);
  const dz = z - grid.nodeZ(from);
  job.length += Math.sqrt(dx * dx + dz * dz);
  job.wx[i] = x;
  job.wy[i] = y;
  job.wz[i] = z;
  job.wNode[i] = node;
  job.wFlag[i] = flag;
}

/**
 * Pull a few more legs.
 * @param {ReturnType<typeof createSmoother>} sm
 * @param {number} units work allowance (one per sight-line test, at least one per leg)
 * @returns {number} units used (never 0)
 */
export function smoothStep(sm, units) {
  const grid = sm.grid;
  const path = sm.path;
  const n = sm.n;
  const job = sm.job;
  const nodeY = grid.nodeY;
  const nodeCol = grid.nodeCol;
  const flags = grid.flags;
  const clear = grid.clear;
  let used = 0;
  if (n <= 1) {
    // Already there: one waypoint, the goal itself.
    if (n === 1) emit(sm, path[0], 0);
    sm.done = true;
    return 1;
  }
  while (used < units && !sm.done) {
    const a = sm.anchor;
    if (a >= n - 1) {
      sm.done = true;
      break;
    }
    if (job.count >= WAYPOINT_MAX) {
      job.partial = true;
      sm.done = true;
      break;
    }
    const pa = path[a];
    const p1 = path[a + 1];
    const dy1 = nodeY[p1] - nodeY[pa];
    let flag = 0;
    let best = a + 1;
    if (dy1 > WALK_DY) flag = WP.JUMP;
    else if (dy1 < -WALK_DY) flag = WP.DROP;
    else {
      const stand = flags[p1] & NODE.STAND;
      const step = nodeCol[p1] - nodeCol[pa];
      let straight = true;
      let fails = 0;
      const limit = Math.min(n - 1, a + LOOK);
      for (let j = a + 2; j <= limit; j++) {
        const pj = path[j];
        const pp = path[j - 1];
        const dy = nodeY[pj] - nodeY[pp];
        if (dy > WALK_DY || dy < -WALK_DY) break;
        if ((flags[pj] & NODE.STAND) !== stand) break;
        if (straight && nodeCol[pj] - nodeCol[pp] === step) {
          // The planned cells already form this line: nothing to test.
          best = j;
          continue;
        }
        straight = false;
        if (dy > LINE_DY || dy < -LINE_DY) break;
        // Test every other node (and always the last one in reach).
        if (((j - a) & 1) === 1 && j !== limit) continue;
        used++;
        if (grid.lineWalk(pa, pj, LINE_CLEAR)) {
          best = j;
          fails = 0;
        } else if (++fails >= 2) {
          break;
        }
      }
      if (!stand) flag |= WP.CROUCH;
      let room = 255;
      for (let j = a + 1; j <= best; j++) if (clear[path[j]] < room) room = clear[path[j]];
      if (room < LINE_CLEAR) flag |= WP.NARROW;
    }
    emit(sm, path[best], flag);
    sm.anchor = best;
    used++;
  }
  if (sm.anchor >= n - 1) sm.done = true;
  return used > 0 ? used : 1;
}
