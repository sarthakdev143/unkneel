// Walkability analysis of a MapDef straight from its solids (it does not use
// shared/sim, so it gives the same answer whether or not the real
// CollisionWorld has landed). Map tests MUST use spawnReachability() to prove
// that every spawn can walk to every other spawn; the bots owner may reuse the
// grid or compare its nav grid against it.
//
// Model: a column grid (default 0.25 m). A node is a height in a column where
// the crouched player hull fits, standing on the top face of a player-blocking
// solid that its footprint overlaps. A move goes to one of the four
// neighbouring columns when the target is at most `jump` higher (step-up and
// jumping) or at most `drop` lower, and the hull fits through the transition.
// Jumps across gaps are not modelled, so the result is conservative: what it
// calls reachable really is. Two things to know when reusing the grid: its hull
// is the player's own (MOVE.HULL_HALF), and the overlap test allows EPS (0.1 mm)
// of slack at solid faces, which still guarantees every gap >= 0.95 m is found on
// 0.25 m columns, so a node centre may sit up to 0.1 mm closer to a wall than the
// sim lets a player stand; and it uses crouch clearance, so a node may need crouching.

import { SOLID, MOVE } from '../constants.js';

/** @typedef {import('../types.js').MapDef} MapDef */

const EPS = 1e-4;

/**
 * @typedef {Object} ReachGrid
 * @property {number} cell          column size in metres
 * @property {number} nx            columns along X
 * @property {number} nz            columns along Z
 * @property {number} nodeCount
 * @property {Float32Array} nodeY   standing height of every node
 * @property {Int32Array} nodeCol   column index (ix + iz * nx) of every node
 * @property {Int32Array} colStart  first node of each column (length nx * nz + 1); nodes of a column are sorted by height
 * @property {(x: number, y: number, z: number, tolerance?: number) => number} nodeAt  node nearest a feet position (searches neighbouring columns), -1 if none
 * @property {(from: number, to: number) => boolean} canMove  directed move between nodes of adjacent columns
 * @property {(start: number, reverse?: boolean) => Uint8Array} flood  1 for every node reachable from `start` (reverse: every node that can reach it)
 * @property {(node: number, out?: number[]) => number[]} nodePos  [x, y, z] of a node
 */

/**
 * Build the walkability grid of a map.
 * @param {MapDef} mapDef
 * @param {{cell?: number, jump?: number, drop?: number, clearance?: number, mantle?: {rise: number, top: number}|null}} [opts]
 *   cell: column size, default 0.25 m (guarantees that every gap >= 0.95 m wide is found);
 *   jump: highest ledge a move may climb, default 1.0 m (a jump clears 1.0 m cover);
 *   mantle: also climb up to `rise` onto a ledge whose top is at most `top` (world y), default none;
 *   drop: deepest fall a move may take, default 6 m (a little above MOVE.FALL_SAFE);
 *   clearance: head room required, default MOVE.HULL_CROUCH (crouch-walking counts as reachable)
 * @returns {ReachGrid}
 */
export function buildReachGrid(mapDef, opts = {}) {
  const cell = opts.cell || 0.25;
  const jump = opts.jump !== undefined ? opts.jump : 1.0;
  const drop = opts.drop !== undefined ? opts.drop : 6;
  const clearance = opts.clearance !== undefined ? opts.clearance : MOVE.HULL_CROUCH;
  const mantle = opts.mantle || null;
  const hw = MOVE.HULL_HALF;
  const b = mapDef.bounds;
  const x0 = b.min[0];
  const z0 = b.min[2];
  const nx = Math.max(1, Math.ceil((b.max[0] - x0) / cell - EPS));
  const nz = Math.max(1, Math.ceil((b.max[2] - z0) / cell - EPS));
  const solids = mapDef.solids;
  /** @type {number[]} */
  const blockers = [];
  for (let i = 0; i < solids.length; i++) if ((solids[i].flags & SOLID.PLAYER_PASS) === 0) blockers.push(i);

  // Coarse buckets (2 m) so each column only looks at nearby solids.
  const BUCKET = 2;
  const bnx = Math.max(1, Math.ceil((b.max[0] - x0) / BUCKET));
  const bnz = Math.max(1, Math.ceil((b.max[2] - z0) / BUCKET));
  /** @type {number[][]} */
  const buckets = Array.from({ length: bnx * bnz }, () => []);
  const bclamp = (v, n) => (v < 0 ? 0 : v >= n ? n - 1 : v);
  for (const i of blockers) {
    const s = solids[i];
    const ax = bclamp(Math.floor((s.min[0] - hw - x0) / BUCKET), bnx);
    const bx = bclamp(Math.floor((s.max[0] + hw - x0) / BUCKET), bnx);
    const az = bclamp(Math.floor((s.min[2] - hw - z0) / BUCKET), bnz);
    const bz = bclamp(Math.floor((s.max[2] + hw - z0) / BUCKET), bnz);
    for (let iz = az; iz <= bz; iz++) for (let ix = ax; ix <= bx; ix++) buckets[ix + iz * bnx].push(i);
  }

  const colX = (ix) => x0 + (ix + 0.5) * cell;
  const colZ = (iz) => z0 + (iz + 0.5) * cell;

  // Per column: the solids whose footprint overlaps the hull footprint there.
  /** @type {Int32Array[]} */
  const colSolids = new Array(nx * nz);
  const scratch = [];
  for (let iz = 0; iz < nz; iz++) {
    const cz = colZ(iz);
    const biz = bclamp(Math.floor((cz - z0) / BUCKET), bnz);
    for (let ix = 0; ix < nx; ix++) {
      const cx = colX(ix);
      const bucket = buckets[bclamp(Math.floor((cx - x0) / BUCKET), bnx) + biz * bnx];
      scratch.length = 0;
      for (let k = 0; k < bucket.length; k++) {
        const s = solids[bucket[k]];
        if (cx + hw > s.min[0] + EPS && cx - hw < s.max[0] - EPS && cz + hw > s.min[2] + EPS && cz - hw < s.max[2] - EPS) scratch.push(bucket[k]);
      }
      colSolids[ix + iz * nx] = Int32Array.from(scratch);
    }
  }

  /** Is column `col` free of solids between the heights lo and hi (for the hull footprint)? */
  const rangeFree = (col, lo, hi) => {
    const list = colSolids[col];
    for (let k = 0; k < list.length; k++) {
      const s = solids[list[k]];
      if (hi > s.min[1] + EPS && lo < s.max[1] - EPS) return false;
    }
    return true;
  };
  /** Does the hull fit in column `col` with its feet at height y? */
  const hullFree = (col, y) => rangeFree(col, y + 0.02, y + clearance);

  // Nodes.
  const colStart = new Int32Array(nx * nz + 1);
  /** @type {number[]} */
  const ys = [];
  /** @type {number[]} */
  const cols = [];
  const tops = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const col = ix + iz * nx;
      colStart[col] = ys.length;
      const list = colSolids[col];
      tops.length = 0;
      for (let k = 0; k < list.length; k++) {
        // Like the real hull, a node is supported by ANY solid its footprint overlaps
        // (a player stands on a crate with only the edge of the hull on it).
        const top = solids[list[k]].max[1];
        if (top < b.min[1] - 1 || top + clearance > b.max[1] + EPS) continue;
        tops.push(top);
      }
      tops.sort((p, q) => p - q);
      let last = -Infinity;
      for (let k = 0; k < tops.length; k++) {
        const y = tops[k];
        if (y - last < 0.01) continue;
        last = y;
        if (hullFree(col, y)) {
          ys.push(y);
          cols.push(col);
        }
      }
    }
  }
  colStart[nx * nz] = ys.length;
  const nodeY = Float32Array.from(ys);
  const nodeCol = Int32Array.from(cols);
  const nodeCount = nodeY.length;

  const canMove = (from, to) => {
    const y1 = nodeY[from];
    const y2 = nodeY[to];
    const dy = y2 - y1;
    if (dy < -drop - EPS) return false;
    // Above a jump only a mantle climbs, and only onto low cover (MOVE.MANTLE_TOP).
    if (dy > jump + EPS && !(mantle && dy <= mantle.rise + EPS && y2 <= mantle.top + EPS)) return false;
    // Going up: there must be room above the start to rise to the target height.
    // Going down: the hull walks out over the target column at the start height
    // and falls, so that whole shaft must be empty down to the landing (a drop
    // never passes through a roof or a floor slab to a node underneath it).
    if (dy > 0.02) return hullFree(nodeCol[from], y2);
    if (dy < -0.02) return rangeFree(nodeCol[to], y2 + 0.02, y1 + clearance);
    return true;
  };

  const neighbourCols = (col, out) => {
    const ix = col % nx;
    const iz = (col - ix) / nx;
    let n = 0;
    if (ix > 0) out[n++] = col - 1;
    if (ix < nx - 1) out[n++] = col + 1;
    if (iz > 0) out[n++] = col - nx;
    if (iz < nz - 1) out[n++] = col + nx;
    return n;
  };

  const flood = (start, reverse = false) => {
    const seen = new Uint8Array(nodeCount);
    if (start < 0 || start >= nodeCount) return seen;
    const stack = [start];
    const nb = [0, 0, 0, 0];
    seen[start] = 1;
    while (stack.length > 0) {
      const a = /** @type {number} */ (stack.pop());
      const n = neighbourCols(nodeCol[a], nb);
      for (let k = 0; k < n; k++) {
        for (let c = colStart[nb[k]]; c < colStart[nb[k] + 1]; c++) {
          if (seen[c]) continue;
          if (reverse ? canMove(c, a) : canMove(a, c)) {
            seen[c] = 1;
            stack.push(c);
          }
        }
      }
    }
    return seen;
  };

  const nodeAt = (x, y, z, tolerance = 0.35) => {
    const ix0 = Math.floor((x - x0) / cell);
    const iz0 = Math.floor((z - z0) / cell);
    let best = -1;
    let bestD = Infinity;
    for (let r = 0; r <= 3 && best < 0; r++) {
      for (let iz = iz0 - r; iz <= iz0 + r; iz++) {
        if (iz < 0 || iz >= nz) continue;
        for (let ix = ix0 - r; ix <= ix0 + r; ix++) {
          if (ix < 0 || ix >= nx) continue;
          if (Math.max(Math.abs(ix - ix0), Math.abs(iz - iz0)) !== r) continue;
          const col = ix + iz * nx;
          for (let c = colStart[col]; c < colStart[col + 1]; c++) {
            if (Math.abs(nodeY[c] - y) > tolerance) continue;
            const d = Math.sqrt((colX(ix) - x) ** 2 + (colZ(iz) - z) ** 2);
            if (d < bestD) {
              bestD = d;
              best = c;
            }
          }
        }
      }
    }
    return best;
  };

  const nodePos = (node, out = [0, 0, 0]) => {
    const col = nodeCol[node];
    const ix = col % nx;
    out[0] = colX(ix);
    out[1] = nodeY[node];
    out[2] = colZ((col - ix) / nx);
    return out;
  };

  return { cell, nx, nz, nodeCount, nodeY, nodeCol, colStart, nodeAt, canMove, flood, nodePos };
}

/**
 * Check that every spawn of a map can walk to every other spawn (and back).
 * @param {MapDef} mapDef
 * @param {{cell?: number, jump?: number, drop?: number, clearance?: number}} [opts] see buildReachGrid
 * @returns {{ok: boolean, nodes: number, spawns: Array<{label: string, x: number, y: number, z: number, node: number}>,
 *   unplaced: string[], unreachable: Array<[string, string]>}}
 *   `unplaced`: spawns with no walkable node under them; `unreachable`: [from, to] pairs with no path
 *   (always relative to the first placed spawn: if A reaches the root and the root reaches B, A reaches B);
 *   labels look like 'alpha[3]'. `ok` is true when both lists are empty.
 */
export function spawnReachability(mapDef, opts = {}) {
  const grid = buildReachGrid(mapDef, opts);
  const spawns = [];
  const unplaced = [];
  for (const key of ['alpha', 'bravo', 'ffa']) {
    mapDef.spawns[key].forEach((sp, i) => {
      const label = `${key}[${i}]`;
      const node = grid.nodeAt(sp.x, sp.y, sp.z);
      spawns.push({ label, x: sp.x, y: sp.y, z: sp.z, node });
      if (node < 0) unplaced.push(label);
    });
  }
  /** @type {Array<[string, string]>} */
  const unreachable = [];
  const root = spawns.find((s) => s.node >= 0);
  if (root) {
    const fwd = grid.flood(root.node, false);
    const back = grid.flood(root.node, true);
    for (const s of spawns) {
      if (s === root || s.node < 0) continue;
      if (!fwd[s.node]) unreachable.push([root.label, s.label]);
      if (!back[s.node]) unreachable.push([s.label, root.label]);
    }
  }
  return { ok: unplaced.length === 0 && unreachable.length === 0, nodes: grid.nodeCount, spawns, unplaced, unreachable };
}
