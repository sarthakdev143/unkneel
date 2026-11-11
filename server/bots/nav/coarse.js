// The coarse level of a NavGrid: clusters, the cluster graph and what follows
// from it (the main component, lane zones). Run as one stage of the sliced
// build (nav/build.js), a bounded chunk per call.
//
// A cluster is a set of nodes inside one 1 m block that walk into each other,
// so a block cut by a wall becomes two clusters and stacked storeys never
// share one. Routes are planned over the few thousand clusters, then refined
// over the nodes of the clusters on the route.

import { BLOCK, CELL, WALK_DY, NODE, MOVE_KIND } from './grid.js';

const PHASE = Object.freeze({ FLOOD: 0, SUMS: 1, CENTRES: 2, ENTRY: 3, LINKS: 4, REVERSE: 5, MAIN: 6, FLAGS: 7, DONE: 8 });

/** Cost in metres added to a coarse move by what it asks of the bot. */
const JUMP_COST = 3;
/** A climb near the limit of a jump (a metre) is one a bot may need two goes at. */
const JUMP_HIGH_COST = 5;
const DROP_COST = 0.8;
const DROP_DEEP_COST = 2.5; // beyond 3 m: slow, loud landing
const DROP_HURT_COST = 14; // beyond the safe fall height
const CROUCH_FACTOR = 1.9;
/** Most neighbours one cluster can have: 8 around it on its own level plus a few up and down. */
const MAX_LINKS = 48;

/**
 * @param {import('./build.js').NavBuilder} builder
 * @returns {boolean} true when the stage is complete
 */
export function buildCoarseStage(builder) {
  const grid = builder.grid;
  if (!builder.sub) {
    grid.cluster = new Int32Array(grid.nodeCount).fill(-1);
    builder.sub = {
      phase: PHASE.FLOOD, cursor: 0, count: 0, stack: new Int32Array(BLOCK * BLOCK * 8),
      sums: null, fill: null, to: null, cost: null, kind: null, total: 0,
      nbr: new Int32Array(MAX_LINKS), nbrKind: new Uint8Array(MAX_LINKS),
      rStart: null, rTo: null, pass: 0, seen: null, root: 0,
    };
  }
  const sub = builder.sub;
  switch (sub.phase) {
    case PHASE.FLOOD:
      flood(grid, sub, 128);
      return false;
    case PHASE.SUMS:
      sums(grid, sub, 256);
      return false;
    case PHASE.CENTRES:
      centres(grid, sub, 256);
      return false;
    case PHASE.ENTRY:
      entries(grid, sub, 256);
      return false;
    case PHASE.LINKS:
      links(grid, sub, 8);
      return false;
    case PHASE.REVERSE:
      reverse(grid, sub, 1024);
      return false;
    case PHASE.MAIN:
      mainComponent(grid, sub, builder.mapDef, 256);
      return false;
    case PHASE.FLAGS:
      return mainFlags(grid, sub, 1024);
    default:
      return true;
  }
}

/** Label clusters: flood through level cardinal moves, walkable both ways, that stay inside the node's block. */
function flood(grid, sub, count) {
  const nx = grid.nx;
  const edges = grid.edges;
  const nodeY = grid.nodeY;
  const nodeCol = grid.nodeCol;
  const cluster = grid.cluster;
  const stack = sub.stack;
  const n = grid.nodeCount;
  const end = Math.min(n, sub.cursor + count);
  for (let a = sub.cursor; a < end; a++) {
    if (cluster[a] >= 0 || (grid.flags[a] & NODE.GHOST) !== 0) continue;
    const id = sub.count++;
    const col = nodeCol[a];
    const bx = Math.floor((col % nx) / BLOCK);
    const bz = Math.floor(Math.floor(col / nx) / BLOCK);
    let top = 0;
    stack[top++] = a;
    cluster[a] = id;
    while (top > 0) {
      const cur = stack[--top];
      for (let dir = 0; dir < 4; dir++) {
        const to = edges[cur * 8 + dir];
        if (to < 0 || cluster[to] >= 0) continue;
        const dy = nodeY[to] - nodeY[cur];
        if (dy > WALK_DY || dy < -WALK_DY) continue;
        // Both ways, or it is a link between clusters: inside a cluster every node reaches every other.
        if (edges[to * 8 + (dir ^ 1)] !== cur) continue;
        const tc = nodeCol[to];
        if (Math.floor((tc % nx) / BLOCK) !== bx || Math.floor(Math.floor(tc / nx) / BLOCK) !== bz) continue;
        if (top >= stack.length) continue;
        cluster[to] = id;
        stack[top++] = to;
      }
    }
  }
  sub.cursor = end;
  if (end < n) return;
  const c = sub.count;
  grid.clusterCount = c;
  grid.cX = new Float32Array(c);
  grid.cY = new Float32Array(c);
  grid.cZ = new Float32Array(c);
  grid.cNode = new Int32Array(c).fill(-1);
  grid.cClear = new Float32Array(c);
  grid.cCrouch = new Uint8Array(c);
  grid.cMain = new Uint8Array(c);
  grid.cZone = new Int32Array(c);
  grid.cPenalty = new Float32Array(c);
  grid.cNodeStart = new Int32Array(c + 1);
  grid.cNodes = new Int32Array(n);
  sub.sums = new Float64Array(c * 6); // x, y, z, clearance, node count, standing count
  sub.phase = PHASE.SUMS;
  sub.cursor = 0;
}

/** Per cluster: sums of its nodes' positions and clearance, and how many of them take the standing hull. */
function sums(grid, sub, count) {
  const n = grid.nodeCount;
  const acc = sub.sums;
  const cluster = grid.cluster;
  const end = Math.min(n, sub.cursor + count);
  for (let a = sub.cursor; a < end; a++) {
    if (cluster[a] < 0) continue;
    const o = cluster[a] * 6;
    acc[o] += grid.nodeX(a);
    acc[o + 1] += grid.nodeY[a];
    acc[o + 2] += grid.nodeZ(a);
    acc[o + 3] += grid.clear[a];
    acc[o + 4] += 1;
    if (grid.flags[a] & NODE.STAND) acc[o + 5] += 1;
  }
  sub.cursor = end;
  if (end < n) return;
  sub.phase = PHASE.CENTRES;
  sub.cursor = 0;
}

/** From the sums: where each cluster is, how roomy, and where its node list starts. */
function centres(grid, sub, count) {
  const acc = sub.sums;
  const start = grid.cNodeStart;
  const cc = grid.clusterCount;
  const end = Math.min(cc, sub.cursor + count);
  for (let c = sub.cursor; c < end; c++) {
    const o = c * 6;
    const k = 1 / acc[o + 4];
    grid.cX[c] = acc[o] * k;
    grid.cY[c] = acc[o + 1] * k;
    grid.cZ[c] = acc[o + 2] * k;
    grid.cClear[c] = acc[o + 3] * k;
    grid.cCrouch[c] = acc[o + 5] === 0 ? 1 : 0;
    grid.cZone[c] = grid.zoneAt(grid.cX[c], grid.cY[c], grid.cZ[c]);
    start[c + 1] = start[c] + acc[o + 4];
    acc[o] = -Infinity; // reused as the best entry-node score
  }
  sub.cursor = end;
  if (end < cc) return;
  sub.fill = start.slice(0, cc);
  sub.phase = PHASE.ENTRY;
  sub.cursor = 0;
}

/** The node list of every cluster and its entry node (needs the centroids). */
function entries(grid, sub, count) {
  const n = grid.nodeCount;
  const acc = sub.sums;
  const cluster = grid.cluster;
  const end = Math.min(n, sub.cursor + count);
  for (let a = sub.cursor; a < end; a++) {
    const c = cluster[a];
    if (c < 0) continue;
    grid.cNodes[sub.fill[c]++] = a;
    const dx = grid.nodeX(a) - grid.cX[c];
    const dz = grid.nodeZ(a) - grid.cZ[c];
    // Roomiest first, then standing room, then the most central.
    const score = grid.clear[a] * 4 + (grid.flags[a] & NODE.STAND ? 2 : 0) - (dx * dx + dz * dz);
    if (score > acc[c * 6]) {
      acc[c * 6] = score;
      grid.cNode[c] = a;
    }
  }
  sub.cursor = end;
  if (end < n) return;
  const guess = grid.clusterCount * 8;
  sub.to = new Int32Array(guess);
  sub.cost = new Float32Array(guess);
  sub.kind = new Uint8Array(guess);
  sub.total = 0;
  grid.cAdjStart = new Int32Array(grid.clusterCount + 1);
  sub.sums = null;
  sub.fill = null;
  sub.phase = PHASE.LINKS;
  sub.cursor = 0;
}

function growTo(arr, need) {
  if (need <= arr.length) return arr;
  const next = new arr.constructor(Math.max(need, arr.length * 2));
  next.set(arr);
  return next;
}

/** One link per ordered pair of clusters joined by a fine move, keeping the easiest kind, with a base cost. */
function links(grid, sub, count) {
  const cc = grid.clusterCount;
  const edges = grid.edges;
  const cluster = grid.cluster;
  const nodeY = grid.nodeY;
  const nbr = sub.nbr;
  const nbrKind = sub.nbrKind;
  const end = Math.min(cc, sub.cursor + count);
  for (let ca = sub.cursor; ca < end; ca++) {
    let m = 0;
    for (let i = grid.cNodeStart[ca], e = grid.cNodeStart[ca + 1]; i < e; i++) {
      const a = grid.cNodes[i];
      for (let dir = 0; dir < 8; dir++) {
        const to = edges[a * 8 + dir];
        if (to < 0) continue;
        const cb = cluster[to];
        if (cb === ca) continue;
        const dy = nodeY[to] - nodeY[a];
        const kind = dy > WALK_DY ? MOVE_KIND.JUMP : dy < -WALK_DY ? MOVE_KIND.DROP : MOVE_KIND.WALK;
        let j = 0;
        while (j < m && nbr[j] !== cb) j++;
        if (j === m) {
          if (m >= MAX_LINKS) continue;
          nbr[m] = cb;
          nbrKind[m] = kind;
          m++;
        } else if (kind < nbrKind[j]) {
          nbrKind[j] = kind;
        }
      }
    }
    if (sub.total + m > sub.to.length) {
      sub.to = growTo(sub.to, sub.total + m);
      sub.cost = growTo(sub.cost, sub.total + m);
      sub.kind = growTo(sub.kind, sub.total + m);
    }
    for (let j = 0; j < m; j++) {
      const cb = nbr[j];
      const k = nbrKind[j];
      const dx = grid.cX[cb] - grid.cX[ca];
      const dz = grid.cZ[cb] - grid.cZ[ca];
      const dy = grid.cY[cb] - grid.cY[ca];
      let c = Math.max(CELL, Math.sqrt(dx * dx + dz * dz));
      if (k === MOVE_KIND.JUMP) c += JUMP_COST + (dy > 0.8 ? JUMP_HIGH_COST : 0);
      else if (k === MOVE_KIND.DROP) c += DROP_COST + (dy < -3 ? DROP_DEEP_COST : 0) + (dy < -4.8 ? DROP_HURT_COST : 0);
      if (grid.cCrouch[cb]) c *= CROUCH_FACTOR;
      // Squeezing along a wall is slower and uglier than walking a room's middle.
      const room = grid.cClear[cb];
      if (room < 1) c += 0.5;
      else if (room < 2) c += 0.2;
      const at = sub.total++;
      sub.to[at] = cb;
      sub.cost[at] = c;
      sub.kind[at] = k;
    }
    grid.cAdjStart[ca + 1] = sub.total;
  }
  sub.cursor = end;
  if (end < cc) return;
  grid.cAdjTo = sub.to.slice(0, sub.total);
  grid.cAdjCost = sub.cost.slice(0, sub.total);
  grid.cAdjKind = sub.kind.slice(0, sub.total);
  sub.to = sub.cost = sub.kind = null;
  sub.phase = PHASE.REVERSE;
}

/** Reverse adjacency, for the "can get back" flood of the main component. Three passes of bounded chunks. */
function reverse(grid, sub, count) {
  const cc = grid.clusterCount;
  const start = grid.cAdjStart;
  const to = grid.cAdjTo;
  if (!sub.rStart) {
    sub.rStart = new Int32Array(cc + 1);
    sub.rTo = new Int32Array(to.length);
    sub.pass = 0;
    sub.cursor = 0;
  }
  const rStart = sub.rStart;
  if (sub.pass === 0) {
    const end = Math.min(to.length, sub.cursor + count);
    for (let i = sub.cursor; i < end; i++) rStart[to[i] + 1]++;
    sub.cursor = end;
    if (end < to.length) return;
    for (let c = 0; c < cc; c++) rStart[c + 1] += rStart[c];
    sub.fill = rStart.slice(0, cc);
    sub.pass = 1;
    sub.cursor = 0;
    return;
  }
  // Clusters whose links fit the allowance (a cluster has at most a few dozen).
  let budget = count;
  let a = sub.cursor;
  for (; a < cc && budget > 0; a++) {
    for (let k = start[a]; k < start[a + 1]; k++) sub.rTo[sub.fill[to[k]]++] = a;
    budget -= start[a + 1] - start[a] + 1;
  }
  sub.cursor = a;
  if (a < cc) return;
  sub.fill = null;
  sub.pass = 0;
  sub.cursor = 0;
  sub.phase = PHASE.MAIN;
}

/**
 * Mark the main component: the clusters a spawn can reach AND get back from.
 * Goals are only ever picked there, so no bot plans into a pit it cannot leave.
 * Two floods (forward, then over the reversed links), `count` clusters per call.
 */
function mainComponent(grid, sub, mapDef, count) {
  const cc = grid.clusterCount;
  if (cc === 0) {
    sub.phase = PHASE.FLAGS;
    return;
  }
  if (!sub.seen) {
    let root = -1;
    for (const key of ['alpha', 'bravo', 'ffa']) {
      for (const sp of mapDef.spawns[key] || []) {
        const node = grid.nodeAt(sp.x, sp.y, sp.z, 0.35, 3);
        if (node >= 0) {
          root = grid.cluster[node];
          break;
        }
      }
      if (root >= 0) break;
    }
    sub.root = root < 0 ? 0 : root;
    sub.seen = new Uint8Array(cc);
    sub.stack = new Int32Array(cc);
    sub.pass = 0;
    sub.top = 0;
    sub.cursor = 0;
    return;
  }
  const seen = sub.seen;
  const stack = sub.stack;
  const adjStart = sub.pass === 0 ? grid.cAdjStart : sub.rStart;
  const adjTo = sub.pass === 0 ? grid.cAdjTo : sub.rTo;
  const bit = sub.pass === 0 ? 1 : 2;
  let top = sub.top;
  if (top === 0 && (seen[sub.root] & bit) === 0) {
    stack[top++] = sub.root;
    seen[sub.root] |= bit;
  }
  let budget = count;
  while (top > 0 && budget-- > 0) {
    const a = stack[--top];
    for (let k = adjStart[a]; k < adjStart[a + 1]; k++) {
      const b = adjTo[k];
      if (seen[b] & bit) continue;
      seen[b] |= bit;
      stack[top++] = b;
    }
  }
  sub.top = top;
  if (top > 0) return;
  if (sub.pass === 0) {
    sub.pass = 1;
    return;
  }
  // The marks themselves, a bounded stretch of clusters per call.
  const end = Math.min(cc, sub.cursor + count * 4);
  for (let c = sub.cursor; c < end; c++) grid.cMain[c] = seen[c] === 3 ? 1 : 0;
  sub.cursor = end;
  if (end < cc) return;
  sub.cursor = 0;
  sub.phase = PHASE.FLAGS;
}

/** Copy the main-component mark down to the nodes. @returns {boolean} true when done */
function mainFlags(grid, sub, count) {
  const flags = grid.flags;
  const cluster = grid.cluster;
  const end = Math.min(grid.nodeCount, sub.cursor + count);
  for (let a = sub.cursor; a < end; a++) if (cluster[a] >= 0 && grid.cMain[cluster[a]]) flags[a] |= NODE.MAIN;
  sub.cursor = end;
  if (end < grid.nodeCount) return false;
  sub.phase = PHASE.DONE;
  return true;
}
