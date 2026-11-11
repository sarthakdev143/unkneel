// Time-sliced route planning over a NavGrid, shared by every bot on a map.
//
// A request is solved in three resumable phases: A* over the cluster graph
// (with per-request route noise, team traffic and danger folded into the
// costs, which is where lane variety comes from), A* over the nodes of the
// clusters on that route (clearance-weighted, so paths run down the middle of
// corridors and doorways), then string pulling into a short list of waypoints
// (nav/smooth.js). Brains call pump() with a small work allowance every tick;
// a request never holds a tick for longer than that allowance.

import { hash2, hashToUnit } from '../../../shared/math.js';
import { CELL, DIR_DX, DIR_DZ, DIR_LEN, WALK_DY, NODE } from './grid.js';
import { createSmoother, smoothStep, WAYPOINT_MAX } from './smooth.js';

export const JOB = Object.freeze({ IDLE: 0, QUEUED: 1, RUNNING: 2, DONE: 3, FAILED: 4 });
export const FAIL = Object.freeze({ NONE: 0, NO_START: 1, NO_GOAL: 2, UNREACHABLE: 3, REFINE: 4, CANCELLED: 5 });
export const FAIL_NAMES = Object.freeze(['none', 'no start node', 'no goal node', 'unreachable', 'refine failed', 'cancelled']);

const PHASE = Object.freeze({ COARSE: 0, FINE: 1, SMOOTH: 2 });
/** The coarse heuristic is inflated a little: slightly longer routes, far fewer expansions. */
const COARSE_WEIGHT = 1.2;
/** Per-step cost of walking a cell with this much clearance (index = cells, saturating). */
const CLEAR_COST = new Float32Array([0.55, 0.28, 0.12, 0.04, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const FINE_JUMP_COST = 2;
const FINE_DROP_COST = 0.6;
const FINE_CROUCH_FACTOR = 2;

/** A binary min-heap of (key, id) pairs in typed arrays; stale entries are skipped by the caller. */
class Heap {
  constructor(capacity) {
    this.key = new Float32Array(capacity);
    this.id = new Int32Array(capacity);
    this.size = 0;
  }

  clear() {
    this.size = 0;
  }

  push(key, id) {
    if (this.size === this.key.length) {
      const k = new Float32Array(this.size * 2);
      const d = new Int32Array(this.size * 2);
      k.set(this.key);
      d.set(this.id);
      this.key = k;
      this.id = d;
    }
    const keys = this.key;
    const ids = this.id;
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      keys[i] = keys[parent];
      ids[i] = ids[parent];
      i = parent;
    }
    keys[i] = key;
    ids[i] = id;
  }

  /** Remove the smallest entry and return its id (its key is in `lastKey`). */
  pop() {
    const keys = this.key;
    const ids = this.id;
    const top = ids[0];
    this.lastKey = keys[0];
    const n = --this.size;
    if (n > 0) {
      const key = keys[n];
      const id = ids[n];
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && keys[child + 1] < keys[child]) child++;
        if (keys[child] >= key) break;
        keys[i] = keys[child];
        ids[i] = ids[child];
        i = child;
      }
      keys[i] = key;
      ids[i] = id;
    }
    return top;
  }
}

/**
 * A reusable route request. Fill the inputs, hand it to Planner.request(),
 * read the waypoints when `state` is JOB.DONE.
 */
export function createJob() {
  return {
    state: JOB.IDLE,
    fail: FAIL.NONE,
    // ---- inputs ----
    startNode: -1,
    goalNode: -1,
    /** Seeds the route noise: the same seed gives the same route. */
    seed: 1,
    /** 0 = always the cheapest route, 1 = a zone may look up to twice as long as it is. */
    noise: 0.6,
    /** @type {Float32Array|null} teammates currently routed through each lane zone */
    traffic: null,
    trafficWeight: 0,
    /** @type {Float32Array|null} recent deaths per lane zone */
    danger: null,
    dangerWeight: 0,
    // ---- outputs ----
    count: 0,
    wx: new Float32Array(WAYPOINT_MAX),
    wy: new Float32Array(WAYPOINT_MAX),
    wz: new Float32Array(WAYPOINT_MAX),
    wNode: new Int32Array(WAYPOINT_MAX),
    wFlag: new Uint8Array(WAYPOINT_MAX),
    /** True when the waypoint list stops short of the goal (very long route): replan on arrival. */
    partial: false,
    /** Length of the route in metres. */
    length: 0,
    /** Lane zones the route passes, for the team traffic board. */
    zones: new Int32Array(48),
    zoneCount: 0,
    /** Work units spent (diagnostics). */
    units: 0,
  };
}

export class Planner {
  /** @param {import('./grid.js').NavGrid} grid */
  constructor(grid) {
    this.grid = grid;
    /** @type {ReturnType<typeof createJob>[]} */
    this.queue = [];
    this.serial = 0;
    this.phase = PHASE.COARSE;
    const cc = grid.clusterCount;
    const n = grid.nodeCount;
    this.cG = new Float32Array(cc);
    this.cParent = new Int32Array(cc);
    this.cSeen = new Uint32Array(cc);
    this.cClosed = new Uint32Array(cc);
    this.cCorridor = new Uint32Array(cc);
    this.cHeap = new Heap(1024);
    this.fG = new Float32Array(n);
    this.fParent = new Int32Array(n);
    this.fSeen = new Uint32Array(n);
    this.fClosed = new Uint32Array(n);
    this.fHeap = new Heap(1024);
    this.zMul = new Float32Array(grid.zoneCount);
    this.zSeen = new Uint32Array(grid.zoneCount);
    /** The node path of the request being refined, goal first. */
    this.path = new Int32Array(1024);
    this.pathLen = 0;
    this.smoother = createSmoother();
    /** Totals for the dev harness. */
    this.stats = { solved: 0, failed: 0, units: 0, coarseUnits: 0, fineUnits: 0, smoothUnits: 0, maxUnits: 0, fails: [0, 0, 0, 0, 0, 0] };
  }

  /** Queue a request (a request already queued or running is restarted). */
  request(job) {
    this.cancel(job);
    job.state = JOB.QUEUED;
    job.fail = FAIL.NONE;
    job.count = 0;
    job.partial = false;
    job.units = 0;
    this.queue.push(job);
  }

  /** Withdraw a request; safe on a request that is not queued. */
  cancel(job) {
    const at = this.queue.indexOf(job);
    if (at < 0) return;
    this.queue.splice(at, 1);
    if (at === 0) this.phase = PHASE.COARSE;
    job.state = JOB.IDLE;
  }

  /**
   * Spend up to `units` of work on the request at the head of the queue.
   * One unit is one expanded cluster, one expanded node or one sight-line test.
   * @param {number} units
   */
  pump(units) {
    while (units > 0 && this.queue.length > 0) {
      const job = this.queue[0];
      if (job.state === JOB.QUEUED) this._begin(job);
      if (job.state === JOB.RUNNING) {
        let used;
        if (this.phase === PHASE.COARSE) used = this._coarse(job, units);
        else if (this.phase === PHASE.FINE) used = this._fine(job, units);
        else used = this._smooth(job, units);
        units -= used;
        job.units += used;
        this.stats.units += used;
      }
      if (job.state !== JOB.RUNNING) {
        this.queue.shift();
        this.phase = PHASE.COARSE;
        if (job.state === JOB.DONE) this.stats.solved++;
        else {
          this.stats.failed++;
          this.stats.fails[job.fail]++;
        }
        if (job.units > this.stats.maxUnits) this.stats.maxUnits = job.units;
      }
    }
  }

  /** Solve one request to the end, ahead of the queue (tests, the dev harness). */
  solveNow(job) {
    this.request(job);
    while (job.state === JOB.QUEUED || job.state === JOB.RUNNING) this.pump(1e9);
    return job.state === JOB.DONE;
  }

  _fail(job, why) {
    job.state = JOB.FAILED;
    job.fail = why;
    job.count = 0;
    return 1;
  }

  _begin(job) {
    const grid = this.grid;
    job.state = JOB.RUNNING;
    this.serial++;
    this.phase = PHASE.COARSE;
    if (job.startNode < 0 || job.startNode >= grid.nodeCount) return this._fail(job, FAIL.NO_START);
    if (job.goalNode < 0 || job.goalNode >= grid.nodeCount || grid.cluster[job.goalNode] < 0) return this._fail(job, FAIL.NO_GOAL);
    const start = grid.cluster[job.startNode];
    if (start < 0) return this._fail(job, FAIL.NO_START);
    const heap = this.cHeap;
    heap.clear();
    this.cG[start] = 0;
    this.cParent[start] = -1;
    this.cSeen[start] = this.serial;
    heap.push(0, start);
    return 0;
  }

  /** Cost multiplier of a lane zone for this request: route noise, traffic, danger. */
  _zone(job, zone) {
    if (this.zSeen[zone] === this.serial) return this.zMul[zone];
    let mul = 1 + job.noise * hashToUnit(hash2(zone, job.seed));
    if (job.traffic) mul += job.trafficWeight * job.traffic[zone];
    if (job.danger) mul += job.dangerWeight * job.danger[zone];
    this.zSeen[zone] = this.serial;
    this.zMul[zone] = mul;
    return mul;
  }

  _coarse(job, units) {
    const grid = this.grid;
    const serial = this.serial;
    const heap = this.cHeap;
    const g = this.cG;
    const parent = this.cParent;
    const seen = this.cSeen;
    const closed = this.cClosed;
    const adjStart = grid.cAdjStart;
    const adjTo = grid.cAdjTo;
    const adjCost = grid.cAdjCost;
    const cX = grid.cX;
    const cY = grid.cY;
    const cZ = grid.cZ;
    const goal = grid.cluster[job.goalNode];
    const gx = cX[goal];
    const gy = cY[goal];
    const gz = cZ[goal];
    let used = 0;
    while (used < units) {
      if (heap.size === 0) {
        this.stats.coarseUnits += used;
        return used + this._fail(job, FAIL.UNREACHABLE);
      }
      const a = heap.pop();
      if (closed[a] === serial) continue;
      closed[a] = serial;
      used++;
      if (a === goal) {
        this.stats.coarseUnits += used;
        this._corridor(job, goal);
        return used;
      }
      const ga = g[a];
      for (let k = adjStart[a], e = adjStart[a + 1]; k < e; k++) {
        const b = adjTo[k];
        if (closed[b] === serial) continue;
        const gb = ga + adjCost[k] * this._zone(job, grid.cZone[b]) + grid.cPenalty[b];
        if (seen[b] === serial && gb >= g[b]) continue;
        seen[b] = serial;
        g[b] = gb;
        parent[b] = a;
        const dx = cX[b] - gx;
        const dz = cZ[b] - gz;
        const dy = cY[b] - gy;
        heap.push(gb + (Math.sqrt(dx * dx + dz * dz) + (dy < 0 ? -dy : dy) * 0.5) * COARSE_WEIGHT, b);
      }
    }
    this.stats.coarseUnits += used;
    return used;
  }

  /** The coarse route is known: mark its clusters and start the fine search inside them. */
  _corridor(job, goal) {
    const grid = this.grid;
    const serial = this.serial;
    const corridor = this.cCorridor;
    job.zoneCount = 0;
    let lastZone = -1;
    for (let c = goal; c >= 0; c = this.cParent[c]) {
      corridor[c] = serial;
      const zone = grid.cZone[c];
      if (zone !== lastZone && job.zoneCount < job.zones.length) {
        let known = false;
        for (let i = 0; i < job.zoneCount; i++) if (job.zones[i] === zone) known = true;
        if (!known) job.zones[job.zoneCount++] = zone;
        lastZone = zone;
      }
    }
    const heap = this.fHeap;
    heap.clear();
    // Searched backwards (from the goal), so the parent chain reads start -> goal.
    const from = job.goalNode;
    this.fG[from] = 0;
    this.fParent[from] = -1;
    this.fSeen[from] = serial;
    heap.push(0, from);
    this.phase = PHASE.FINE;
  }

  /**
   * A* over nodes, restricted to the corridor. It runs from the goal toward
   * the start over REVERSED moves, so reading the parents from the start gives
   * the path in walking order without a second pass.
   */
  _fine(job, units) {
    const grid = this.grid;
    const serial = this.serial;
    const heap = this.fHeap;
    const g = this.fG;
    const parent = this.fParent;
    const seen = this.fSeen;
    const closed = this.fClosed;
    const edges = grid.edges;
    const nodeY = grid.nodeY;
    const clear = grid.clear;
    const flags = grid.flags;
    const cluster = grid.cluster;
    const nodeCol = grid.nodeCol;
    const colStart = grid.colStart;
    const nx = grid.nx;
    const nz = grid.nz;
    const x0 = grid.x0;
    const z0 = grid.z0;
    const corridor = this.cCorridor;
    const target = job.startNode;
    const tx = grid.nodeX(target);
    const tz = grid.nodeZ(target);
    let used = 0;
    while (used < units) {
      if (heap.size === 0) {
        this.stats.fineUnits += used;
        return used + this._fail(job, FAIL.REFINE);
      }
      const a = heap.pop();
      if (closed[a] === serial) continue;
      closed[a] = serial;
      used++;
      if (a === target) {
        this.stats.fineUnits += used;
        this._trace(job);
        return used;
      }
      const ga = g[a];
      const ya = nodeY[a];
      // Cost of standing on `a`, paid by whoever steps onto it.
      const onto = CLEAR_COST[clear[a]];
      const crouch = (flags[a] & NODE.STAND) === 0;
      // Predecessors of `a`: every node of the column behind (against `dir`)
      // whose move in direction `dir` lands on `a`. Usually one (the level
      // neighbour), sometimes more (a ledge above that drops onto `a`).
      const colA = nodeCol[a];
      const ax = colA % nx;
      const az = (colA - ax) / nx;
      for (let dir = 0; dir < 8; dir++) {
        const bx = ax - DIR_DX[dir];
        const bz = az - DIR_DZ[dir];
        if (bx < 0 || bz < 0 || bx >= nx || bz >= nz) continue;
        const colB = bx + bz * nx;
        for (let from = colStart[colB], last = colStart[colB + 1]; from < last; from++) {
          if (edges[from * 8 + dir] !== a) continue;
          if (closed[from] === serial || corridor[cluster[from]] !== serial) continue;
          let step = DIR_LEN[dir];
          if (crouch) step *= FINE_CROUCH_FACTOR;
          const dy = ya - nodeY[from];
          if (dy > WALK_DY) step += dy > 0.85 ? FINE_JUMP_COST * 3 : FINE_JUMP_COST;
          else if (dy < -WALK_DY) step += FINE_DROP_COST;
          const gb = ga + step + onto;
          if (seen[from] === serial && gb >= g[from]) continue;
          seen[from] = serial;
          g[from] = gb;
          parent[from] = a;
          const dx = x0 + (bx + 0.5) * CELL - tx;
          const dz = z0 + (bz + 0.5) * CELL - tz;
          heap.push(gb + Math.sqrt(dx * dx + dz * dz), from);
        }
      }
    }
    this.stats.fineUnits += used;
    return used;
  }

  /** Read the node path out of the parent chain and hand it to the smoother. */
  _trace(job) {
    let n = 0;
    for (let a = job.startNode; a >= 0; a = this.fParent[a]) {
      if (n === this.path.length) {
        const next = new Int32Array(n * 2);
        next.set(this.path);
        this.path = next;
      }
      this.path[n++] = a;
    }
    this.pathLen = n;
    this.smoother.begin(this.grid, this.path, n, job);
    this.phase = PHASE.SMOOTH;
  }

  _smooth(job, units) {
    const used = smoothStep(this.smoother, units);
    this.stats.smoothUnits += used;
    if (this.smoother.done) job.state = JOB.DONE;
    return used;
  }
}
