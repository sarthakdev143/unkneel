// Builds the fine level of a NavGrid from a CollisionWorld, in slices.
//
// The model is the one shared/maps/reach.js proves maps with (and the test
// suite compares the two node for node): a node is a height in a 0.25 m
// column where the crouched hull stands on the top face of a solid its
// footprint overlaps; a move goes to a neighbouring column, up by at most a
// jump or down by at most a safe-ish drop. On top of that this builder records
// which nodes take the standing hull, the eight explicit move targets of every
// node, and how far each node is from the nearest wall or ledge.
//
// This file drives the build and makes the nodes; nav/links.js makes the
// moves between them (and says where a bot's moves differ from the reach
// model's), nav/coarse.js the cluster level, nav/vantage.js the places worth
// going to.
//
// Nothing here may run for long: the server builds this while matches are
// ticking, so every stage does a bounded chunk of work per call to step().

import { SOLID, MOVE } from '../../../shared/constants.js';
import { NavGrid, CELL, NODE, GHOST_DY, THIN_SUPPORT } from './grid.js';
import { buildLinkStage, rangeFree } from './links.js';
import { buildCoarseStage } from './coarse.js';
import { buildVantageStage } from './vantage.js';

const EPS = 1e-4;
/** The player hull, exactly (MOVE.HULL_HALF), so a gap the grid finds is one the player fits through. */
const HULL = MOVE.HULL_HALF;
const CROUCH_ROOM = MOVE.HULL_CROUCH;
const STAND_ROOM = MOVE.HULL_STAND;
const FOOT_AREA = 4 * HULL * HULL;
const BUCKET = 2;

const STAGE = Object.freeze({ BUCKETS: 0, COLUMNS: 1, LINKS: 2, COARSE: 3, VANTAGE: 4, DONE: 5 });

/** Growable Int32Array / Float32Array writer (the node count is not known in advance). */
function grow(arr, need) {
  if (need <= arr.length) return arr;
  const next = new arr.constructor(Math.max(need, arr.length * 2));
  next.set(arr);
  return next;
}

export class NavBuilder {
  /**
   * @param {import('../../../shared/sim/world.js').CollisionWorld} world
   * @param {import('../../../shared/types.js').MapDef} mapDef
   * @param {{reachModel?: boolean}} [opts] reachModel: moves exactly as shared/maps/reach.js allows them,
   *   without the simulation's rules a bot's grid adds (nav/links.js); for comparing the two
   */
  constructor(world, mapDef, opts = {}) {
    this.world = world;
    this.mapDef = mapDef;
    this.reachModel = opts.reachModel === true;
    this.grid = new NavGrid(world.bounds, mapDef.hash >>> 0);
    this.stage = STAGE.BUCKETS;
    this.cursor = 0;
    /** Scratch shared by the stages; dropped when the build is done. */
    this.s = null;
    /** Sub-state of the later stages (links.js, coarse.js, vantage.js). */
    this.sub = null;
  }

  get done() {
    return this.stage === STAGE.DONE;
  }

  /**
   * Run for at most about `budgetMs` of wall time.
   * @param {number} budgetMs
   * @returns {boolean} true when the grid is ready
   */
  step(budgetMs) {
    if (this.stage === STAGE.DONE) return true;
    const t0 = performance.now();
    const grid = this.grid;
    grid.buildSlices++;
    for (;;) {
      switch (this.stage) {
        case STAGE.BUCKETS:
          this._buckets(64);
          break;
        case STAGE.COLUMNS:
          this._columns(16);
          break;
        case STAGE.LINKS:
          if (buildLinkStage(this)) this._next(STAGE.COARSE);
          break;
        case STAGE.COARSE:
          if (buildCoarseStage(this)) this._next(STAGE.VANTAGE);
          break;
        case STAGE.VANTAGE:
          if (buildVantageStage(this)) this._next(STAGE.DONE);
          break;
        default:
      }
      if (this.stage === STAGE.DONE) {
        this._account(performance.now() - t0);
        grid.ready = true;
        this.s = null;
        this.sub = null;
        return true;
      }
      if (performance.now() - t0 >= budgetMs) break;
    }
    this._account(performance.now() - t0);
    return false;
  }

  _account(ms) {
    const grid = this.grid;
    grid.buildMs += ms;
    if (ms > grid.buildWorstMs) grid.buildWorstMs = ms;
  }

  _next(stage) {
    this.stage = stage;
    this.cursor = 0;
    this.sub = null;
  }

  /**
   * Stage 0: flat copies of the blocking solids and a 2 m bucket index over
   * them, in four passes (copy, count, fill, scratch) of bounded chunks.
   */
  _buckets(count) {
    const solids = this.world.solids;
    const grid = this.grid;
    const n = solids.length;
    if (!this.sub) {
      const b = this.world.bounds;
      const bnx = Math.max(1, Math.ceil((b.max[0] - grid.x0) / BUCKET));
      const bnz = Math.max(1, Math.ceil((b.max[2] - grid.z0) / BUCKET));
      this.sub = {
        pass: 0, box: new Float64Array(n * 6), blockers: new Int32Array(n), blockerCount: 0, bnx, bnz,
        start: new Int32Array(bnx * bnz + 1), range: null, items: null, fill: null,
      };
    }
    const sub = this.sub;
    const box = sub.box;
    const bnx = sub.bnx;
    const bnz = sub.bnz;
    const clampB = (v, m) => (v < 0 ? 0 : v >= m ? m - 1 : v);
    if (sub.pass === 0) {
      const end = Math.min(n, this.cursor + count);
      for (let i = this.cursor; i < end; i++) {
        const sd = solids[i];
        if ((sd.flags & SOLID.PLAYER_PASS) !== 0) continue;
        sub.blockers[sub.blockerCount++] = i;
        const o = i * 6;
        box[o] = sd.min[0];
        box[o + 1] = sd.min[1];
        box[o + 2] = sd.min[2];
        box[o + 3] = sd.max[0];
        box[o + 4] = sd.max[1];
        box[o + 5] = sd.max[2];
      }
      this.cursor = end;
      if (end < n) return;
      sub.range = new Int32Array(sub.blockerCount * 4);
      sub.pass = 1;
      this.cursor = 0;
      return;
    }
    if (sub.pass === 1) {
      const end = Math.min(sub.blockerCount, this.cursor + count);
      const range = sub.range;
      const start = sub.start;
      for (let k = this.cursor; k < end; k++) {
        const o = sub.blockers[k] * 6;
        const ax = clampB(Math.floor((box[o] - HULL - grid.x0) / BUCKET), bnx);
        const bx = clampB(Math.floor((box[o + 3] + HULL - grid.x0) / BUCKET), bnx);
        const az = clampB(Math.floor((box[o + 2] - HULL - grid.z0) / BUCKET), bnz);
        const bz = clampB(Math.floor((box[o + 5] + HULL - grid.z0) / BUCKET), bnz);
        range[k * 4] = ax;
        range[k * 4 + 1] = bx;
        range[k * 4 + 2] = az;
        range[k * 4 + 3] = bz;
        for (let iz = az; iz <= bz; iz++) for (let ix = ax; ix <= bx; ix++) start[ix + iz * bnx + 1]++;
      }
      this.cursor = end;
      if (end < sub.blockerCount) return;
      for (let i = 0; i < bnx * bnz; i++) start[i + 1] += start[i];
      sub.items = new Int32Array(start[bnx * bnz]);
      sub.fill = start.slice(0, bnx * bnz);
      sub.pass = 2;
      this.cursor = 0;
      return;
    }
    if (sub.pass === 2) {
      // Ascending solid order inside a bucket, like reach.js, so ties resolve the same way.
      const end = Math.min(sub.blockerCount, this.cursor + count);
      const range = sub.range;
      const items = sub.items;
      const fill = sub.fill;
      for (let k = this.cursor; k < end; k++) {
        const id = sub.blockers[k];
        for (let iz = range[k * 4 + 2]; iz <= range[k * 4 + 3]; iz++) {
          for (let ix = range[k * 4]; ix <= range[k * 4 + 1]; ix++) items[fill[ix + iz * bnx]++] = id;
        }
      }
      this.cursor = end;
      if (end >= sub.blockerCount) sub.pass = 3;
      return;
    }
    const cols = grid.nx * grid.nz;
    this.s = {
      box, bnx, bnz, bStart: sub.start, bItems: sub.items,
      // Per column: the solids its hull footprint overlaps (CSR, grown as columns are scanned).
      colSolStart: new Int32Array(cols + 1),
      colSol: new Int32Array(cols * 2),
      colSolCount: 0,
      nodeY: new Float32Array(cols + 1024),
      nodeCol: new Int32Array(cols + 1024),
      flags: new Uint8Array(cols + 1024),
      colStart: new Int32Array(cols + 1),
      tops: new Float64Array(64),
    };
    this._next(STAGE.COLUMNS);
  }

  /** Stage 1: the nodes of `count` columns. */
  _columns(count) {
    const s = this.s;
    const grid = this.grid;
    const b = this.world.bounds;
    const nx = grid.nx;
    const cols = nx * grid.nz;
    const box = s.box;
    const minY = b.min[1] - 1;
    const maxY = b.max[1] + EPS;
    const end = Math.min(cols, this.cursor + count);
    let n = grid.nodeCount;
    for (let col = this.cursor; col < end; col++) {
      const ix = col % nx;
      const iz = (col - ix) / nx;
      const cx = grid.x0 + (ix + 0.5) * CELL;
      const cz = grid.z0 + (iz + 0.5) * CELL;
      let bx = Math.floor((cx - grid.x0) / BUCKET);
      let bz = Math.floor((cz - grid.z0) / BUCKET);
      if (bx >= s.bnx) bx = s.bnx - 1;
      if (bz >= s.bnz) bz = s.bnz - 1;
      const bucket = bx + bz * s.bnx;
      // The solids under this hull footprint.
      let m = s.colSolCount;
      s.colSolStart[col] = m;
      const bEnd = s.bStart[bucket + 1];
      if (m + (bEnd - s.bStart[bucket]) > s.colSol.length) s.colSol = grow(s.colSol, m + (bEnd - s.bStart[bucket]));
      const list = s.colSol;
      for (let k = s.bStart[bucket]; k < bEnd; k++) {
        const i = s.bItems[k];
        const o = i * 6;
        if (cx + HULL > box[o] + EPS && cx - HULL < box[o + 3] - EPS && cz + HULL > box[o + 2] + EPS && cz - HULL < box[o + 5] - EPS) list[m++] = i;
      }
      const first = s.colSolCount;
      s.colSolCount = m;
      s.colSolStart[col + 1] = m;
      // Candidate standing heights: the top of each of them, ascending.
      let t = 0;
      if (m - first > s.tops.length) s.tops = new Float64Array((m - first) * 2);
      const tops = s.tops;
      for (let k = first; k < m; k++) {
        const top = box[list[k] * 6 + 4];
        if (top < minY || top + CROUCH_ROOM > maxY) continue;
        let j = t++;
        while (j > 0 && tops[j - 1] > top) {
          tops[j] = tops[j - 1];
          j--;
        }
        tops[j] = top;
      }
      s.colStart[col] = n;
      if (n + t > s.nodeY.length) {
        s.nodeY = grow(s.nodeY, n + t);
        s.nodeCol = grow(s.nodeCol, n + t);
        s.flags = grow(s.flags, n + t);
      }
      let last = -Infinity;
      for (let k = 0; k < t; k++) {
        const y = tops[k];
        if (y - last < 0.01) continue;
        last = y;
        if (!rangeFree(s, col, y + 0.02, y + CROUCH_ROOM)) continue;
        // The same surface again, a hair higher: the one below is buried.
        if (n > s.colStart[col] && y - s.nodeY[n - 1] < GHOST_DY) s.flags[n - 1] |= NODE.GHOST;
        s.nodeY[n] = y;
        s.nodeCol[n] = col;
        let flag = rangeFree(s, col, y + 0.02, y + STAND_ROOM) ? NODE.STAND : 0;
        // How much of the footprint rests on something at this height (or a step below it)?
        let support = 0;
        for (let j = first; j < m && support < FOOT_AREA; j++) {
          const o = list[j] * 6;
          const top = box[o + 4];
          if (top > y + 0.01 || top < y - 0.5) continue;
          const wx = Math.min(cx + HULL, box[o + 3]) - Math.max(cx - HULL, box[o]);
          const wz = Math.min(cz + HULL, box[o + 5]) - Math.max(cz - HULL, box[o + 2]);
          if (wx > 0 && wz > 0) support += wx * wz;
        }
        if (support < FOOT_AREA * THIN_SUPPORT) flag |= NODE.THIN;
        s.flags[n] = flag;
        n++;
      }
    }
    grid.nodeCount = n;
    this.cursor = end;
    if (end < cols) return;
    s.colStart[cols] = n;
    grid.nodeY = s.nodeY.slice(0, n);
    grid.nodeCol = s.nodeCol.slice(0, n);
    grid.flags = s.flags.slice(0, n);
    grid.colStart = s.colStart;
    // Every slot is written by the link stage, so no fill pass is needed here.
    grid.edges = new Int32Array(n * 8);
    grid.clear = new Uint8Array(n);
    s.nodeY = s.nodeCol = s.flags = null;
    this._next(STAGE.LINKS);
  }
}
