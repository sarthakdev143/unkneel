// The navigation data of one map and the queries the brains run against it.
//
// Two levels. The fine level is a layered column grid with the very model of
// shared/maps/reach.js (0.25 m columns, a node wherever the crouched hull can
// stand, moves up by a step or a jump and down by a drop), so what the map
// tests prove reachable is exactly what a bot can plan through. The coarse
// level groups the nodes of every 1 m block that walk into each other into a
// cluster; routes are planned over clusters and refined over nodes.
//
// Everything is flat typed arrays, filled by nav/build.js and nav/coarse.js.

import { MOVE } from '../../../shared/constants.js';

/** Column size in metres (the reach grid's). */
export const CELL = 0.25;
/** Columns per cluster block edge (1 m blocks). */
export const BLOCK = 4;
/** Lane zones are this many metres square; traffic and danger are kept per zone. */
export const ZONE_SIZE = 6;
/** Storeys a lane zone distinguishes. */
export const ZONE_LEVELS = 3;

/** Edge slots of a node: four cardinal moves, then four diagonal ones. */
export const DIR_DX = Object.freeze([1, -1, 0, 0, 1, 1, -1, -1]);
export const DIR_DZ = Object.freeze([0, 0, 1, -1, 1, -1, 1, -1]);
export const DIR_LEN = Object.freeze([CELL, CELL, CELL, CELL, CELL * Math.SQRT2, CELL * Math.SQRT2, CELL * Math.SQRT2, CELL * Math.SQRT2]);

/**
 * A height change the walking hull takes by itself (step-up and ground snap).
 * Half a centimetre over the step height: node heights are 32-bit floats, and
 * a tread of exactly the step height must not read as a climb.
 */
export const WALK_DY = MOVE.STEP_UP + 0.005;
/** Height change along a line a bot may walk blind (stairs, ramps, kerbs). */
export const LINE_DY = 0.3;
/** Clearance is counted in cells and saturates here. */
export const CLEAR_MAX = 15;

/** Node flag bits. */
export const NODE = Object.freeze({
  STAND: 1, // the standing hull fits (otherwise the node needs a crouch)
  MAIN: 2, // part of the component every spawn belongs to (reachable and escapable)
  // Buried under a paint-thin overlay (a 2 cm apron on the ground): the reach
  // model lists both surfaces, a player only ever stands on the upper one.
  // A ghost has no moves, belongs to no cluster and is never a start or a goal.
  GHOST: 4,
  // Little under the feet: the top of a railing, a fence or a thin wall, or the
  // outermost strip of a ledge. The hull does stand there (any overlap holds
  // it up), but a bot neither walks along such a thing nor climbs onto it; it
  // only crosses it on the way onto, or off, something broader.
  THIN: 8,
});
/** Share of the hull footprint that must rest on something for a node not to be THIN. */
export const THIN_SUPPORT = 0.4;
/** Two nodes of one column closer than this are one surface seen twice. */
export const GHOST_DY = 0.05;

/** Kinds of a move, fine or coarse. */
export const MOVE_KIND = Object.freeze({ WALK: 0, JUMP: 1, DROP: 2 });

/** Storey index used for lane zones and the harness' storey statistics. */
export function storeyOf(y) {
  return y < 2 ? 0 : y < 5.4 ? 1 : 2;
}

export class NavGrid {
  /**
   * @param {{min: number[], max: number[]}} bounds
   * @param {number} hash MapDef.hash
   */
  constructor(bounds, hash) {
    this.hash = hash;
    this.x0 = bounds.min[0];
    this.z0 = bounds.min[2];
    this.nx = Math.max(1, Math.ceil((bounds.max[0] - this.x0) / CELL - 1e-4));
    this.nz = Math.max(1, Math.ceil((bounds.max[2] - this.z0) / CELL - 1e-4));
    this.ready = false;

    // ---- fine level (nav/build.js) ----
    this.nodeCount = 0;
    /** Standing height of every node. */
    this.nodeY = new Float32Array(0);
    /** Column (ix + iz * nx) of every node. */
    this.nodeCol = new Int32Array(0);
    /** First node of each column; a column's nodes are sorted by height. */
    this.colStart = new Int32Array(0);
    this.flags = new Uint8Array(0);
    /** Eight targets per node (-1 = no move that way). */
    this.edges = new Int32Array(0);
    /** Cells to the nearest wall or ledge, saturating at CLEAR_MAX. */
    this.clear = new Uint8Array(0);

    // ---- coarse level (nav/coarse.js) ----
    this.cluster = new Int32Array(0);
    this.clusterCount = 0;
    /** Nodes of every cluster (CSR: cNodes[cNodeStart[c] .. cNodeStart[c + 1])). */
    this.cNodeStart = new Int32Array(0);
    this.cNodes = new Int32Array(0);
    this.cX = new Float32Array(0);
    this.cY = new Float32Array(0);
    this.cZ = new Float32Array(0);
    /** The node a cluster is entered at when nothing better is known: its roomiest, most central one. */
    this.cNode = new Int32Array(0);
    /** Mean clearance of the cluster's nodes, in cells. */
    this.cClear = new Float32Array(0);
    /** 1 when every node of the cluster needs a crouch. */
    this.cCrouch = new Uint8Array(0);
    /** 1 when the cluster belongs to the main component. */
    this.cMain = new Uint8Array(0);
    this.cZone = new Int32Array(0);
    /** CSR adjacency. */
    this.cAdjStart = new Int32Array(0);
    this.cAdjTo = new Int32Array(0);
    this.cAdjCost = new Float32Array(0);
    this.cAdjKind = new Uint8Array(0);
    /** Extra cost learnt from bots that got stuck in a cluster (per process, per map). */
    this.cPenalty = new Float32Array(0);
    this.penalised = 0;

    // ---- lane zones ----
    this.zoneNx = Math.max(1, Math.ceil((bounds.max[0] - this.x0) / ZONE_SIZE));
    this.zoneNz = Math.max(1, Math.ceil((bounds.max[2] - this.z0) / ZONE_SIZE));
    this.zoneCount = this.zoneNx * this.zoneNz * ZONE_LEVELS;

    // ---- points of interest (nav/vantage.js) ----
    /** Main-component clusters roomy enough to be a destination. */
    this.roamClusters = new Int32Array(0);
    /** The same, restricted to upper storeys. */
    this.upperClusters = new Int32Array(0);
    /** @type {Array<{node: number, x: number, y: number, z: number, yaw: number, view: number, storey: number}>} */
    this.vantages = [];
    /** How much more an upstairs vantage is worth than one on the ground (more where they are rare). */
    this.highGround = 1;
    /** Wall time the build took, in how many slices, and the longest of them (diagnostics). */
    this.buildMs = 0;
    this.buildSlices = 0;
    this.buildWorstMs = 0;
  }

  nodeX(n) {
    return this.x0 + ((this.nodeCol[n] % this.nx) + 0.5) * CELL;
  }

  nodeZ(n) {
    const col = this.nodeCol[n];
    return this.z0 + ((col - (col % this.nx)) / this.nx + 0.5) * CELL;
  }

  /**
   * The node nearest a feet position, or -1. Searches the columns around the
   * point; a node counts when its height is within `tolY`.
   * @param {number} x @param {number} y @param {number} z
   * @param {number} [tolY] @param {number} [radius] columns
   * @param {boolean} [mainFirst] prefer a node of the main component (a body
   *   beside a fence post stands on the ground, not on the post): a node off
   *   it is returned only when no main node is in reach
   */
  nodeAt(x, y, z, tolY = 0.7, radius = 3, mainFirst = false) {
    const nx = this.nx;
    const nz = this.nz;
    const ix0 = Math.floor((x - this.x0) / CELL);
    const iz0 = Math.floor((z - this.z0) / CELL);
    const colStart = this.colStart;
    const nodeY = this.nodeY;
    const flags = this.flags;
    let best = -1;
    let bestD = Infinity;
    let other = -1;
    let otherD = Infinity;
    for (let r = 0; r <= radius; r++) {
      // A node in ring r is at least (r - 0.5) cells away: stop once nothing nearer can turn up.
      if (best >= 0 && (r - 0.5) * CELL > bestD) break;
      for (let iz = iz0 - r; iz <= iz0 + r; iz++) {
        if (iz < 0 || iz >= nz) continue;
        const edgeRow = iz === iz0 - r || iz === iz0 + r;
        for (let ix = ix0 - r; ix <= ix0 + r; ix += edgeRow ? 1 : 2 * r || 1) {
          if (ix < 0 || ix >= nx) continue;
          const col = ix + iz * nx;
          const cx = this.x0 + (ix + 0.5) * CELL - x;
          const cz = this.z0 + (iz + 0.5) * CELL - z;
          for (let c = colStart[col], e = colStart[col + 1]; c < e; c++) {
            const f = flags[c];
            if (f & NODE.GHOST) continue;
            const dy = nodeY[c] - y;
            if (dy > tolY || dy < -tolY) continue;
            const d = Math.sqrt(cx * cx + cz * cz) + (dy < 0 ? -dy : dy) * 0.5;
            if (mainFirst && (f & NODE.MAIN) === 0) {
              if (d < otherD) {
                otherD = d;
                other = c;
              }
            } else if (d < bestD) {
              bestD = d;
              best = c;
            }
          }
        }
      }
    }
    return best >= 0 ? best : other;
  }

  /** The node of column (ix, iz) nearest height y within tolY, or -1. */
  nodeInColumn(ix, iz, y, tolY) {
    if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) return -1;
    const col = ix + iz * this.nx;
    let best = -1;
    let bestD = tolY;
    for (let c = this.colStart[col], e = this.colStart[col + 1]; c < e; c++) {
      if (this.flags[c] & NODE.GHOST) continue;
      const d = Math.abs(this.nodeY[c] - y);
      if (d <= bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  /** Kind of the move from node a to node b (which must be an edge target of a). */
  moveKind(a, b) {
    const dy = this.nodeY[b] - this.nodeY[a];
    return dy > WALK_DY ? MOVE_KIND.JUMP : dy < -WALK_DY ? MOVE_KIND.DROP : MOVE_KIND.WALK;
  }

  /**
   * Can a bot walk the straight line from node a to node b without looking?
   * Marches the grid cell by cell: every cell on the way must be walked into
   * (no jump, no drop, no steep step) and keep `minClear` cells from walls and
   * ledges, so the hull never clips a corner between two cell centres.
   * @param {number} a @param {number} b
   * @param {number} minClear cells of clearance every cell strictly between a and b must have
   * @param {number} [maxCells] give up beyond this many cells
   * @returns {boolean}
   */
  lineWalk(a, b, minClear, maxCells = 96) {
    if (a === b) return true;
    const nx = this.nx;
    const colA = this.nodeCol[a];
    const colB = this.nodeCol[b];
    let ix = colA % nx;
    let iz = (colA - ix) / nx;
    const bx = colB % nx;
    const bz = (colB - bx) / nx;
    const dx = bx - ix;
    const dz = bz - iz;
    const sx = dx > 0 ? 1 : -1;
    const sz = dz > 0 ? 1 : -1;
    const ax = dx < 0 ? -dx : dx;
    const az = dz < 0 ? -dz : dz;
    if (ax + az > maxCells) return false;
    const dirX = dx > 0 ? 0 : 1;
    const dirZ = dz > 0 ? 2 : 3;
    const edges = this.edges;
    const nodeY = this.nodeY;
    const clear = this.clear;
    let cur = a;
    // Integer DDA over the cell-centre line: `err` says which boundary comes first.
    let err = ax - az;
    let stepsX = ax;
    let stepsZ = az;
    while (stepsX > 0 || stepsZ > 0) {
      let dir;
      if (stepsZ === 0 || (stepsX > 0 && err > 0)) {
        dir = dirX;
        err -= 2 * az;
        stepsX--;
        ix += sx;
      } else if (stepsX === 0 || err < 0) {
        dir = dirZ;
        err += 2 * ax;
        stepsZ--;
        iz += sz;
      } else {
        // Exactly through a corner: take the diagonal, which the grid only offers when both ways round are open.
        dir = dx > 0 ? (dz > 0 ? 4 : 5) : dz > 0 ? 6 : 7;
        err += 2 * ax - 2 * az;
        stepsX--;
        stepsZ--;
        ix += sx;
        iz += sz;
      }
      const next = edges[cur * 8 + dir];
      if (next < 0) return false;
      const dy = nodeY[next] - nodeY[cur];
      if (dy > LINE_DY || dy < -LINE_DY) return false;
      if (next !== b && clear[next] < minClear) return false;
      cur = next;
    }
    return cur === b;
  }

  /** Lane zone of a position. */
  zoneAt(x, y, z) {
    let zx = Math.floor((x - this.x0) / ZONE_SIZE);
    let zz = Math.floor((z - this.z0) / ZONE_SIZE);
    if (zx < 0) zx = 0;
    else if (zx >= this.zoneNx) zx = this.zoneNx - 1;
    if (zz < 0) zz = 0;
    else if (zz >= this.zoneNz) zz = this.zoneNz - 1;
    return zx + zz * this.zoneNx + storeyOf(y) * this.zoneNx * this.zoneNz;
  }

  /** A bot could not get through here: make every later route think twice. */
  penalise(clusterId, amount) {
    if (clusterId < 0 || clusterId >= this.clusterCount) return;
    if (this.cPenalty[clusterId] === 0) this.penalised++;
    this.cPenalty[clusterId] = Math.min(60, this.cPenalty[clusterId] + amount);
  }

  /** Halve every stuck penalty (called at match start): a warm server forgets old routes
   *  over matches instead of carrying one match's stuck spots forever (Tier 3.6). */
  decayPenalties() {
    let live = 0;
    for (let i = 0; i < this.cPenalty.length; i++) {
      const v = this.cPenalty[i] * 0.5;
      this.cPenalty[i] = v < 0.05 ? 0 : v;
      if (this.cPenalty[i] > 0) live++;
    }
    this.penalised = live;
  }
}
