// The moves of a NavGrid: the four cardinal targets of every node, the nodes
// that need a crouch, the diagonal targets and the clearance. One stage of the
// sliced build (nav/build.js), a bounded chunk per call. (The chunks are sized
// for cold code: the build of a map's first match runs before the optimising
// compiler has seen any of this, at a tenth of the speed it reaches later.)
//
// The base rule is shared/maps/reach.js `canMove`. The reach model asks
// "could a player get through here at all"; a bot needs "will the simulation
// carry me through if I just walk". So, unless the grid is built with
// `reachModel: true` (the dev check and the tests do that to compare the two),
// a move is also held to what shared/sim/boxMove.js really does and to what a
// bot can be trusted with:
//   - a step up lifts the hull by the whole step height before it moves, so it
//     needs that much head room over the step (a window sill under a lintel, a
//     stair under an overhang);
//   - a jump is taken standing, onto standing room;
//   - a walk off a ledge needs head room at the height it leaves from;
//   - the top of a railing or a thin wall is not a path.
// Where only the crouched hull passes, the node is marked as needing a crouch;
// where nothing passes, there is no move.

import { MOVE } from '../../../shared/constants.js';
import { DIR_DX, DIR_DZ, WALK_DY, LINE_DY, CLEAR_MAX, NODE } from './grid.js';

const EPS = 1e-4;
const JUMP = 1.0;
const DROP = 6;
const CROUCH_ROOM = MOVE.HULL_CROUCH;
const STAND_ROOM = MOVE.HULL_STAND;
const STEP = MOVE.STEP_UP;
const MOVE_NO = 0;
const MOVE_OK = 1;
const MOVE_DUCK = 2;

const PHASE = Object.freeze({ EDGES: 0, DUCK: 1, DIAGONALS: 2, SEED: 3, FLOOD: 4, FILL: 5 });

/**
 * Is the hull footprint of column `col` free of solids between heights lo and hi?
 * @param {any} s the builder's scratch (flat solid boxes and the per-column solid lists)
 */
export function rangeFree(s, col, lo, hi) {
  const box = s.box;
  const list = s.colSol;
  for (let k = s.colSolStart[col], e = s.colSolStart[col + 1]; k < e; k++) {
    const o = list[k] * 6;
    if (hi > box[o + 1] + EPS && lo < box[o + 4] - EPS) return false;
  }
  return true;
}

/** Lowest solid underside at or above height y over the hull footprint of column `col` (Infinity: open sky). */
function ceiling(s, col, y) {
  const box = s.box;
  const list = s.colSol;
  let low = Infinity;
  for (let k = s.colSolStart[col], e = s.colSolStart[col + 1]; k < e; k++) {
    const bottom = box[list[k] * 6 + 1];
    if (bottom >= y - EPS && bottom < low) low = bottom;
  }
  return low;
}

/**
 * Can a hull of height `room` take the step from `from` up to `to` the way
 * the simulation does it: lifted by the step height (or as far as the
 * ceiling over the start allows), moved across, set down?
 */
function stepFits(grid, s, from, to, room) {
  const y1 = grid.nodeY[from];
  const y2 = grid.nodeY[to];
  let lift = ceiling(s, grid.nodeCol[from], y1 + room - 0.02) - (y1 + room);
  if (lift > STEP) lift = STEP;
  // The lift has to reach the step (a tread of exactly the step height counts: the simulation takes it).
  if (lift < y2 - y1 - 0.005) return false;
  return rangeFree(s, grid.nodeCol[to], y2 + 0.02, y1 + lift + room);
}

/** Does the surface of THIN node `node` carry on, within two cells in direction `dir`, into something broad? */
function broadBeyond(grid, node, dir) {
  const nx = grid.nx;
  const col = grid.nodeCol[node];
  let ix = col % nx;
  let iz = (col - ix) / nx;
  let y = grid.nodeY[node];
  for (let k = 0; k < 2; k++) {
    ix += DIR_DX[dir];
    iz += DIR_DZ[dir];
    const next = grid.nodeInColumn(ix, iz, y, STEP);
    if (next < 0) return false;
    if ((grid.flags[next] & NODE.THIN) === 0) return true;
    y = grid.nodeY[next];
  }
  return false;
}

/**
 * The move from node `from` to node `to` of the neighbouring column in
 * direction `dir`: MOVE_NO, MOVE_OK, or MOVE_DUCK (possible, but only
 * crouched). The first three tests are reach.js `canMove` on the builder's own
 * column lists; the rest is what a bot's grid asks on top.
 */
function classify(grid, s, reachModel, from, to, dir) {
  const y1 = grid.nodeY[from];
  const y2 = grid.nodeY[to];
  const dy = y2 - y1;
  if (dy > JUMP + EPS || dy < -DROP - EPS) return MOVE_NO;
  const fromCol = grid.nodeCol[from];
  const toCol = grid.nodeCol[to];
  // Up: room above the start to rise to the target height. Down: the whole
  // shaft over the landing must be empty (never through a slab to a node below).
  if (dy > 0.02 && !rangeFree(s, fromCol, y2 + 0.02, y2 + CROUCH_ROOM)) return MOVE_NO;
  if (dy < -0.02 && !rangeFree(s, toCol, y2 + 0.02, y1 + CROUCH_ROOM)) return MOVE_NO;
  if (reachModel) return MOVE_OK;

  const flags = grid.flags;
  const fromStand = (flags[from] & NODE.STAND) !== 0;
  const toStand = (flags[to] & NODE.STAND) !== 0;
  if ((flags[to] & NODE.THIN) !== 0 && dy > -STEP - 0.005) {
    // Onto something thin: never along it, and up onto it only where it is the rim of something broader.
    if ((flags[from] & NODE.THIN) !== 0) return MOVE_NO;
    if (dy > 0.005 && !broadBeyond(grid, to, dir)) return MOVE_NO;
  }
  if (dy > STEP + 0.005) {
    // A jump, taken standing: head room over the take-off up to the landing height, standing room on the landing.
    if (!fromStand || !toStand) return MOVE_NO;
    return rangeFree(s, fromCol, y1 + 0.02, y2 + STAND_ROOM + 0.02) ? MOVE_OK : MOVE_NO;
  }
  if (dy > 0.005) {
    if (fromStand && toStand && stepFits(grid, s, from, to, STAND_ROOM)) return MOVE_OK;
    return stepFits(grid, s, from, to, CROUCH_ROOM) ? MOVE_DUCK : MOVE_NO;
  }
  if (dy < -0.005) {
    // Walking off or down: the hull leaves at the height it stands on.
    if (fromStand && rangeFree(s, toCol, y2 + 0.02, y1 + STAND_ROOM)) return MOVE_OK;
    // Already crouched: the reach test above was the whole question.
    if (!fromStand) return MOVE_OK;
    // Crouched it would fit; worth it for a stair tread, not for a blind drop.
    return dy >= -STEP ? MOVE_DUCK : MOVE_NO;
  }
  return MOVE_OK;
}

/**
 * @param {import('./build.js').NavBuilder} builder
 * @returns {boolean} true when the stage is complete
 */
export function buildLinkStage(builder) {
  const grid = builder.grid;
  if (!builder.sub) {
    builder.sub = {
      phase: PHASE.EDGES, cursor: 0,
      /** Nodes some move only reaches crouched. */
      duck: new Uint8Array(grid.nodeCount),
      queue: null, head: 0, tail: 0,
    };
  }
  const sub = builder.sub;
  switch (sub.phase) {
    case PHASE.EDGES:
      edges(builder, sub, 24);
      return false;
    case PHASE.DUCK:
      applyDuck(grid, sub, 1024);
      return false;
    case PHASE.DIAGONALS:
      diagonals(grid, sub, 128);
      return false;
    case PHASE.SEED:
      seedClearance(grid, sub, 128);
      return false;
    case PHASE.FLOOD:
      floodClearance(grid, sub, 128);
      return false;
    default:
      return fillClearance(grid, sub, 2048);
  }
}

function advance(sub, phase) {
  sub.phase = phase;
  sub.cursor = 0;
}

/** The four cardinal targets of `count` nodes. */
function edges(builder, sub, count) {
  const grid = builder.grid;
  const s = builder.s;
  const reachModel = builder.reachModel;
  const nx = grid.nx;
  const nz = grid.nz;
  const colStart = grid.colStart;
  const nodeY = grid.nodeY;
  const out = grid.edges;
  const flags = grid.flags;
  const end = Math.min(grid.nodeCount, sub.cursor + count);
  for (let a = sub.cursor; a < end; a++) {
    const base = a * 8;
    out[base] = out[base + 1] = out[base + 2] = out[base + 3] = -1;
    out[base + 4] = out[base + 5] = out[base + 6] = out[base + 7] = -1;
    if (flags[a] & NODE.GHOST) continue;
    const col = grid.nodeCol[a];
    const ix = col % nx;
    const iz = (col - ix) / nx;
    const y = nodeY[a];
    for (let dir = 0; dir < 4; dir++) {
      const jx = ix + DIR_DX[dir];
      const jz = iz + DIR_DZ[dir];
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const ncol = jx + jz * nx;
      let best = -1;
      let bestD = Infinity;
      let bestKind = MOVE_NO;
      for (let c = colStart[ncol], e = colStart[ncol + 1]; c < e; c++) {
        if (flags[c] & NODE.GHOST) continue;
        const d = Math.abs(nodeY[c] - y);
        if (d >= bestD) continue;
        // Real nodes of one column are a crouch height apart, so at most one of them is a legal move.
        const kind = classify(grid, s, reachModel, a, c, dir);
        if (kind !== MOVE_NO) {
          bestD = d;
          best = c;
          bestKind = kind;
        }
      }
      if (bestKind === MOVE_DUCK) sub.duck[best] = 1;
      out[base + dir] = best;
    }
  }
  sub.cursor = end;
  if (end >= grid.nodeCount) advance(sub, PHASE.DUCK);
}

/** A node some move only reaches crouched is a crouch node from here on. */
function applyDuck(grid, sub, count) {
  const duck = sub.duck;
  const flags = grid.flags;
  const end = Math.min(grid.nodeCount, sub.cursor + count);
  for (let a = sub.cursor; a < end; a++) if (duck[a]) flags[a] &= ~NODE.STAND;
  sub.cursor = end;
  if (end >= grid.nodeCount) advance(sub, PHASE.DIAGONALS);
}

/** Diagonal targets where both ways round the corner are level walking. */
function diagonals(grid, sub, count) {
  const out = grid.edges;
  const nodeY = grid.nodeY;
  const end = Math.min(grid.nodeCount, sub.cursor + count);
  for (let a = sub.cursor; a < end; a++) {
    const y = nodeY[a];
    for (let dir = 4; dir < 8; dir++) {
      const dirX = DIR_DX[dir] > 0 ? 0 : 1;
      const dirZ = DIR_DZ[dir] > 0 ? 2 : 3;
      const viaX = out[a * 8 + dirX];
      const viaZ = out[a * 8 + dirZ];
      if (viaX < 0 || viaZ < 0) continue;
      if (Math.abs(nodeY[viaX] - y) > LINE_DY || Math.abs(nodeY[viaZ] - y) > LINE_DY) continue;
      const d1 = out[viaX * 8 + dirZ];
      if (d1 < 0 || d1 !== out[viaZ * 8 + dirX]) continue;
      if (Math.abs(nodeY[d1] - nodeY[viaX]) > LINE_DY || Math.abs(nodeY[d1] - nodeY[viaZ]) > LINE_DY) continue;
      out[a * 8 + dir] = d1;
    }
  }
  sub.cursor = end;
  if (end >= grid.nodeCount) advance(sub, PHASE.SEED);
}

/**
 * Clearance is a breadth-first distance in cells from every node that has a
 * wall, a ledge or a climb on one of its four sides. This pass finds those.
 */
function seedClearance(grid, sub, count) {
  const n = grid.nodeCount;
  const out = grid.edges;
  const nodeY = grid.nodeY;
  const flags = grid.flags;
  const clear = grid.clear;
  if (!sub.queue) {
    sub.queue = new Int32Array(n);
    sub.head = 0;
    sub.tail = 0;
    clear.fill(255);
  }
  const end = Math.min(n, sub.cursor + count);
  for (let a = sub.cursor; a < end; a++) {
    // A standing node beside one that needs a crouch is beside an obstacle:
    // a body half a cell off the line would be under that low ceiling.
    const stand = flags[a] & NODE.STAND;
    let open = true;
    for (let dir = 0; dir < 4 && open; dir++) {
      const to = out[a * 8 + dir];
      if (to < 0) open = false;
      else {
        const dy = nodeY[to] - nodeY[a];
        if (dy > WALK_DY || dy < -WALK_DY) open = false;
        else if (stand && (flags[to] & NODE.STAND) === 0) open = false;
      }
    }
    if (!open) {
      clear[a] = 0;
      if ((flags[a] & NODE.GHOST) === 0) sub.queue[sub.tail++] = a;
    }
  }
  sub.cursor = end;
  if (end >= n) advance(sub, PHASE.FLOOD);
}

function floodClearance(grid, sub, count) {
  const out = grid.edges;
  const nodeY = grid.nodeY;
  const clear = grid.clear;
  const queue = sub.queue;
  let budget = count;
  while (sub.head < sub.tail && budget-- > 0) {
    const a = queue[sub.head++];
    const next = clear[a] + 1;
    if (next > CLEAR_MAX) continue;
    for (let dir = 0; dir < 4; dir++) {
      const to = out[a * 8 + dir];
      if (to < 0 || clear[to] !== 255) continue;
      const dy = nodeY[to] - nodeY[a];
      if (dy > WALK_DY || dy < -WALK_DY) continue;
      clear[to] = next;
      queue[sub.tail++] = to;
    }
  }
  if (sub.head >= sub.tail) advance(sub, PHASE.FILL);
}

/** Whatever the flood did not reach is as roomy as it gets. @returns {boolean} true when done */
function fillClearance(grid, sub, count) {
  const clear = grid.clear;
  const end = Math.min(grid.nodeCount, sub.cursor + count);
  for (let a = sub.cursor; a < end; a++) if (clear[a] === 255) clear[a] = CLEAR_MAX;
  sub.cursor = end;
  return end >= grid.nodeCount;
}
