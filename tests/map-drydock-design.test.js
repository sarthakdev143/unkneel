// Drydock, the level-design rules of its brief measured on the data: walkable
// gaps, mirrored travel time, spawn safety, where the long sight lines are,
// two approaches to every strong position, two entrances to every interior.
// Movement questions use the reachability grid of shared/maps/reach.js; sight
// questions use the real collision world and skip while it is a placeholder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, planToWorld, worldToPlan } from '../shared/maps/drydock.js';
import { buildReachGrid } from '../shared/maps/reach.js';
import { createWorld } from '../shared/sim/world.js';
import { SOLID, RAY, MOVE } from '../shared/constants.js';

const def = build();
const grid = buildReachGrid(def);
const b = def.bounds;
const EYE = 1.62;
const world = createWorld(def);

/** A plan point [x, y, z] (the coordinates written in drydock.js) in the built, opened-up map. */
const W = (p) => { const [x, z] = planToWorld(p[0], p[2]); return [x, p[1], z]; };
/** A region test written in plan coordinates, applied to a world point. */
const inPlan = (pred) => (x, y, z) => { const [px, pz] = worldToPlan(x, z); return pred(px, y, pz); };
const nodeOf = (p) => grid.nodeAt(...W(p), 0.6);
const root = grid.nodeAt(def.spawns.alpha[0].x, 0, def.spawns.alpha[0].z);
const reach = grid.flood(root);

/** Breadth-first step counts over the grid from a set of nodes (4-connected, 0.25 m per step). */
function field(starts) {
  const dist = new Int32Array(grid.nodeCount).fill(-1);
  let frontier = [];
  for (const s of starts) if (s >= 0 && dist[s] < 0) { dist[s] = 0; frontier.push(s); }
  while (frontier.length) {
    const next = [];
    for (const a of frontier) {
      const col = grid.nodeCol[a];
      const ix = col % grid.nx;
      const iz = (col - ix) / grid.nx;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const jx = ix + dx;
        const jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= grid.nx || jz >= grid.nz) continue;
        const nc = jx + jz * grid.nx;
        for (let c = grid.colStart[nc]; c < grid.colStart[nc + 1]; c++) {
          if (dist[c] < 0 && grid.canMove(a, c)) { dist[c] = dist[a] + 1; next.push(c); }
        }
      }
    }
    frontier = next;
  }
  return dist;
}
const fromAlpha = field(def.spawns.alpha.map((s) => grid.nodeAt(s.x, s.y, s.z)));
const fromBravo = field(def.spawns.bravo.map((s) => grid.nodeAt(s.x, s.y, s.z)));
/** Seconds at sprint speed; grid steps are Manhattan, hence the 1.2 allowance for diagonals. */
const seconds = (steps) => (steps * grid.cell) / 1.2 / MOVE.SPRINT_SPEED;

test('every walkable gap is at least 1.0 m wide', () => {
  const blockers = def.solids.filter((s) => (s.flags & SOLID.PLAYER_PASS) === 0 && s.kind !== 'floor' && s.kind !== 'roof' && s.kind !== 'barrier' && s.kind !== 'step');
  const all = def.solids.filter((s) => (s.flags & SOLID.PLAYER_PASS) === 0);
  const narrow = [];
  for (let i = 0; i < blockers.length; i++) {
    const A = blockers[i];
    for (let j = i + 1; j < blockers.length; j++) {
      const B = blockers[j];
      if (A.prop >= 0 && A.prop === B.prop) continue;
      for (const [ax, ox] of [[0, 2], [2, 0]]) {
        const gap = Math.max(B.min[ax] - A.max[ax], A.min[ax] - B.max[ax]);
        if (!(gap >= MOVE.HULL_HALF * 2 - 1e-6 && gap < 1.0 - 1e-6)) continue;
        const lo = Math.max(A.min[ox], B.min[ox]);
        const hi = Math.min(A.max[ox], B.max[ox]);
        if (hi - lo < 0.3) continue;
        const mid = B.min[ax] >= A.max[ax] ? (A.max[ax] + B.min[ax]) / 2 : (B.max[ax] + A.min[ax]) / 2;
        const p = [0, 0, 0];
        p[ax] = mid;
        p[ox] = (lo + hi) / 2;
        if (p[0] <= b.min[0] || p[0] >= b.max[0] || p[2] <= b.min[2] || p[2] >= b.max[2]) continue;
        // A floor somebody can reach, with both solids standing in the way of a body on it.
        const ix = Math.floor((p[0] - b.min[0]) / grid.cell);
        const iz = Math.floor((p[2] - b.min[2]) / grid.cell);
        const floors = new Set();
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const jx = ix + dx;
            const jz = iz + dz;
            if (jx < 0 || jz < 0 || jx >= grid.nx || jz >= grid.nz) continue;
            const col = jx + jz * grid.nx;
            for (let n = grid.colStart[col]; n < grid.colStart[col + 1]; n++) if (reach[n]) floors.add(Math.round(grid.nodeY[n] * 100) / 100);
          }
        }
        for (const g of floors) {
          const blocks = (S) => S.min[1] < g + 1.2 - 0.01 && S.max[1] > g + 0.45 + 0.01;
          if (!blocks(A) || !blocks(B)) continue;
          // The slot itself must be empty and have that floor under it.
          const filled = all.some((S) => p[0] > S.min[0] && p[0] < S.max[0] && p[2] > S.min[2] && p[2] < S.max[2] && S.min[1] < g + 1.1 && S.max[1] > g + 0.1);
          const floored = all.some((S) => p[0] >= S.min[0] && p[0] <= S.max[0] && p[2] >= S.min[2] && p[2] <= S.max[2] && Math.abs(S.max[1] - g) < 0.02);
          if (!filled && floored) narrow.push(`${gap.toFixed(3)} m at ${p.map((v) => v.toFixed(2))} (floor ${g})`);
        }
      }
    }
  }
  assert.deepEqual(narrow, []);
});

test('stairs are at least 1.2 m wide and every doorway at least 1.0 m', () => {
  const steps = def.solids.filter((s) => s.kind === 'step');
  assert.ok(steps.length > 80);
  for (const s of steps) {
    const w = Math.min(s.max[0] - s.min[0], s.max[2] - s.min[2]);
    const l = Math.max(s.max[0] - s.min[0], s.max[2] - s.min[2]);
    assert.ok(l >= 1.2 - 1e-6, `stair width ${l}`);
    assert.ok(w > 0.15, `tread depth ${w}`);
    assert.ok(s.max[1] - s.min[1] <= 3.2 + 1e-6);
  }
  for (const o of def.openings) if (o.kind === 'door') assert.ok(o.width >= 1.0 && o.height >= 2.0, `door ${o.width} x ${o.height}`);
});

test('clipped windows carry the barred metal frame by default, never the plain timber frame', () => {
  const clips = def.openings.filter((o) => o.clip);
  assert.ok(clips.length > 0, 'drydock ships clipped windows');
  for (const o of clips) assert.equal(o.frame, 'metal_plate', `clip opening at (${o.x}, ${o.y}, ${o.z})`);
  // The treatment is distinct: a plain (unclipped) window keeps the default timber frame.
  assert.ok(def.openings.some((o) => !o.clip && o.kind === 'window' && o.frame === 'wood_planks'));
});

test('both teams need the same time to every contested point (mirrored fairness)', () => {
  const centre = { 'quay edge walk': [0, 0, -32], 'office quay door': [0, 0, -18.2], balcony: [0, 3.2, -17.8], 'office first floor': [0, 3.2, -9.6], tunnel: [0, 0, -7.3], 'centre dock': [3, 0, 12.8], 'gallery centre': [0, 3.2, 17], 'sorting floor': [0, 0, 25] };
  for (const [name, p] of Object.entries(centre)) {
    const n = nodeOf(p);
    assert.ok(n >= 0 && fromAlpha[n] >= 0, `${name} is reachable`);
    const a = seconds(fromAlpha[nodeOf(p)]);
    const c = seconds(fromBravo[nodeOf([-p[0], p[1], p[2]])]);
    assert.ok(Math.abs(a - c) <= 0.25, `${name}: alpha ${a.toFixed(2)} s, bravo ${c.toFixed(2)} s`);
    // the opened-up map (106 x 90 m) puts the middle a little further out: still under 12 s at a sprint
    assert.ok(a > 3.5 && a < 12, `${name} is ${a.toFixed(1)} s from spawn`);
  }
  const sides = { 'crane leg': [-18, 0, -30.5], 'north path': [-20, 0, -12.6], 'container deck': [-17.5, 2.59, -7.6], 'south path': [-18, 0, -3], 'dock door': [-16.3, 0, 13], 'gallery end': [-18, 3.2, 17], 'racks': [-18, 0, 28], 'forecourt': [-4, 0, -7] };
  for (const [name, p] of Object.entries(sides)) {
    const near = seconds(fromAlpha[nodeOf(p)]);
    const mirrored = seconds(fromBravo[nodeOf([-p[0], p[1], p[2]])]);
    const far = seconds(fromBravo[nodeOf(p)]);
    assert.ok(Math.abs(near - mirrored) <= 0.25, `${name}: alpha ${near.toFixed(2)} s, bravo (mirrored) ${mirrored.toFixed(2)} s`);
    assert.ok(far > near, `${name} belongs to the nearer team`);
  }
});

test('two levels: office floor, balcony, gallery and both container decks are walkable', () => {
  for (const p of [[0, 3.2, -9.6], [0, 3.2, -17.8], [-7.7, 3.2, -16.5], [0, 3.2, 17], [-20, 3.2, 17], [-17.5, 2.59, -7.6], [17.5, 2.59, -7.6], [-24, 2.75, -7.6]]) {
    const n = nodeOf(p);
    assert.ok(n >= 0 && reach[n] === 1, `${p} is reachable`);
    assert.ok(Math.abs(grid.nodeY[n] - p[1]) < 0.05);
  }
  // Nothing above the upper floors can be climbed (no roof camping).
  let top = 0;
  for (let n = 0; n < grid.nodeCount; n++) if (reach[n] && grid.nodeY[n] > top) top = grid.nodeY[n];
  assert.ok(top < 4.4, `highest reachable point ${top}`);
});

/** Distinct ways into a region: moves from outside to inside, clustered 3 m apart. */
function approaches(inside) {
  const entries = [];
  const pos = [0, 0, 0];
  const other = [0, 0, 0];
  for (let a = 0; a < grid.nodeCount; a++) {
    if (!reach[a]) continue;
    grid.nodePos(a, pos);
    if (inside(pos[0], pos[1], pos[2])) continue;
    const col = grid.nodeCol[a];
    const ix = col % grid.nx;
    const iz = (col - ix) / grid.nx;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const jx = ix + dx;
      const jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= grid.nx || jz >= grid.nz) continue;
      const nc = jx + jz * grid.nx;
      for (let c = grid.colStart[nc]; c < grid.colStart[nc + 1]; c++) {
        grid.nodePos(c, other);
        if (!inside(other[0], other[1], other[2]) || !grid.canMove(a, c)) continue;
        if (!entries.some((e) => Math.abs(e[0] - other[0]) + Math.abs(e[2] - other[2]) < 3)) entries.push(other.slice());
      }
    }
  }
  return entries;
}

test('every strong position has at least two approaches, every interior two entrances', () => {
  const at = (y) => (py) => Math.abs(py - y) < 0.3;
  const up = at(3.2);
  const regions = {
    'office balcony': (x, y, z) => up(y) && Math.abs(x) <= 8.4 && z >= -18.5 && z <= -16,
    'office first floor': (x, y, z) => up(y) && Math.abs(x) < 6.75 && z > -16.75 && z < -8.75,
    'west gallery': (x, y, z) => up(y) && x < 0 && x > -22 && z > 15.2 && z < 18.5,
    'east gallery': (x, y, z) => up(y) && x > 0 && x < 22 && z > 15.2 && z < 18.5,
    'west container deck': (x, y, z) => y > 2.5 && y < 2.9 && x > -26.8 && x < -14.5 && z > -8.9 && z < -6.4,
    'east container deck': (x, y, z) => y > 2.5 && y < 2.9 && x < 26.8 && x > 14.5 && z > -8.9 && z < -6.4,
    'office ground floor': (x, y, z) => y < 1 && Math.abs(x) < 6.75 && z > -16.75 && z < -8.75,
    warehouse: (x, y, z) => y < 1 && Math.abs(x) < 26.8 && z > 15.2 && z < 35,
    'west tally office': (x, y, z) => y < 1 && x > -11.95 && x < -6.05 && z > 15.44 && z < 18.29,
    'east tool crib': (x, y, z) => y < 1 && x < 11.95 && x > 6.05 && z > 15.44 && z < 18.29,
  };
  for (const [name, inside] of Object.entries(regions)) {
    const ways = approaches(inPlan(inside));
    assert.ok(ways.length >= 2, `${name}: ${ways.length} approach(es) ${JSON.stringify(ways)}`);
  }
  assert.ok(approaches(inPlan(regions.warehouse)).length >= 6, 'the warehouse has three loading doors and doors at both ends');
});

test('no spawn sees an enemy spawn, and none sees deep into a lane', () => {
  const los = (ax, ay, az, bx, by, bz) => world.lineOfSight(ax, ay, az, bx, by, bz, RAY.BULLET);
  for (const a of def.spawns.alpha) {
    for (const c of def.spawns.bravo) {
      assert.ok(!los(a.x, a.y + EYE, a.z, c.x, c.y + EYE, c.z) && !los(a.x, a.y + EYE, a.z, c.x, c.y + 1.0, c.z), `spawn ${[a.x, a.z]} sees spawn ${[c.x, c.z]}`);
    }
  }
  // From a team spawn nothing beyond the entry apron of a lane is visible.
  let deepest = 0;
  const pos = [0, 0, 0];
  for (let n = 0; n < grid.nodeCount; n += 3) {
    if (!reach[n]) continue;
    grid.nodePos(n, pos);
    if (Math.abs(worldToPlan(pos[0], pos[2])[0]) > 31.7) continue;
    for (const s of [...def.spawns.alpha, ...def.spawns.bravo]) {
      const d = Math.sqrt((s.x - pos[0]) ** 2 + (s.z - pos[2]) ** 2);
      if (d <= deepest || d < 12) continue;
      if (los(s.x, s.y + EYE, s.z, pos[0], pos[1] + 1.5, pos[2])) deepest = d;
    }
  }
  assert.ok(deepest < 22, `a spawn sees ${deepest.toFixed(1)} m into a lane`);
});

test('the quay carries the long sight line; the maze, docks and warehouse stay short', () => {
  const los = (p, q) => world.lineOfSight(p[0], p[1] + EYE, p[2], q[0], q[1] + EYE, q[2], RAY.BULLET);
  const plos = (p, q) => los(W(p), W(q));
  // Edge walk, end to end.
  assert.ok(plos([-30, 0, -32.4], [30, 0, -32.4]), 'the edge walk is one long sight line');
  // ...with the crane legs and the cargo on the apron breaking the truck lane beside it.
  assert.ok(!plos([-30, 0, -22], [30, 0, -22]));
  // No straight shot through the other two lanes.
  for (const z of [-11.5, -7.3, -3, 6, 12.8, 17, 20, 23, 28, 33.5]) {
    for (const [x0, x1] of [[-30.5, 30.5], [-26, 26], [-30.5, 12], [-12, 30.5]]) assert.ok(!plos([x0, 0, z], [x1, 0, z]), `open from x ${x0} to ${x1} at z ${z} (plan)`);
  }
  // Ground cells outside the quay: how far can a standing player see another one?
  const zoneOf = (x, z) => (def.zones.find((q) => x >= q.min[0] && x < q.max[0] && z >= q.min[1] && z < q.max[1]) || { id: '' }).id;
  const cells = [];
  for (let z = b.min[2] + 0.5; z < b.max[2]; z += 1) {
    for (let x = b.min[0] + 0.5; x < b.max[0]; x += 1) {
      const n = grid.nodeAt(x, 0, z, 0.2);
      if (n < 0 || !reach[n] || grid.nodeY[n] > 0.3) continue;
      const zone = zoneOf(x, z);
      if (zone.startsWith('quay') || zone.startsWith('gate')) continue;
      cells.push([x, grid.nodeY[n], z]);
    }
  }
  let longest = 0;
  let over45 = 0;
  for (let i = 0; i < cells.length; i++) {
    let far = false;
    for (let j = 0; j < cells.length; j++) {
      const d2 = (cells[i][0] - cells[j][0]) ** 2 + (cells[i][2] - cells[j][2]) ** 2;
      if (d2 < 45 * 45 || (far && d2 <= longest * longest)) continue;
      if (!los(cells[i], cells[j])) continue;
      far = true;
      if (d2 > longest * longest) longest = Math.sqrt(d2);
    }
    if (far) over45++;
  }
  // Second playtest ("still congested, make it bigger, with areas like CS / Valorant maps"): the
  // plan was opened up to 106 x 86 m with wide alleys, so lines across the yard are long by design
  // (about 44% of open ground sees 45 m or more). Capped so no lane becomes a 100 m firing range.
  assert.ok(longest < 80, `longest sight line off the quay is ${longest.toFixed(1)} m`);
  assert.ok(over45 / cells.length < 0.5, `${over45} of ${cells.length} cells off the quay see further than 45 m`);
});

test('the middle is open ground: wide alleys either side of the office', () => {
  // Wall-to-wall width across each alley at chest height, at three points along it.
  const blockers = def.solids.filter((s) => (s.flags & SOLID.PLAYER_PASS) === 0 && !['floor', 'roof', 'barrier', 'step'].includes(s.kind) && s.min[1] < 1.6 && s.max[1] > 0.6);
  for (const id of ['alley_w', 'alley_e']) {
    const zone = def.zones.find((q) => q.id === id);
    const cx = (zone.min[0] + zone.max[0]) / 2;
    for (const t of [0.25, 0.5, 0.75]) {
      const z = zone.min[1] + (zone.max[1] - zone.min[1]) * t;
      let left = -Infinity;
      let right = Infinity;
      for (const s of blockers) {
        if (s.min[2] > z || s.max[2] < z) continue;
        if (s.max[0] <= cx) left = Math.max(left, s.max[0]);
        else if (s.min[0] >= cx) right = Math.min(right, s.min[0]);
      }
      assert.ok(right - left >= 8, `${id} at z ${z.toFixed(1)}: ${(right - left).toFixed(1)} m wall to wall`);
    }
  }
});

test('open ground has cover within reach everywhere', () => {
  const cover = def.solids.filter((s) => (s.flags & SOLID.BULLET_PASS) === 0 && s.kind !== 'floor' && s.kind !== 'roof' && s.kind !== 'step');
  let worst = 0;
  let where = null;
  for (let z = b.min[2] + 0.5; z < b.max[2]; z += 1) {
    for (let x = W([-31.2, 0, 0])[0]; x < W([31.7, 0, 0])[0]; x += 1) {
      const n = grid.nodeAt(x, 0, z, 0.2);
      if (n < 0 || !reach[n] || grid.nodeY[n] > 0.3) continue;
      let best = Infinity;
      for (const s of cover) {
        if (s.max[1] < 0.8 || s.min[1] > 0.5) continue; // something a crouching player can hide behind
        const dx = Math.max(s.min[0] - x, 0, x - s.max[0]);
        const dz = Math.max(s.min[2] - z, 0, z - s.max[2]);
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d < best) best = d;
      }
      if (best > worst) { worst = best; where = [x, z]; }
    }
  }
  // Open ground is meant to exist now (the crossing plaza, the wide alleys), but nowhere is a
  // player more than a short sprint (about 1.5 s) from something to hide behind.
  assert.ok(worst <= 9, `${worst.toFixed(1)} m to the nearest cover at ${where}`);
});
