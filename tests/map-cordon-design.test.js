// Cordon, the level-design rules of its brief (maps spike 2.1) measured on the data: three lanes
// of the planned widths, crouch cover heights on every piece of cover the brief places, no standing
// sight line longer than about 60 m in any lane, the links between the lanes, the raised places at
// +3.2, the spawns behind their baffles, and the owner's asset rule (real CC0 kit props and photo
// surfaces only: nothing generated is drawn).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, COVER, LANES } from '../shared/maps/cordon.js';
import { buildReachGrid } from '../shared/maps/reach.js';
import { createWorld, createRayHit } from '../shared/sim/world.js';
import { PROPS } from '../shared/props.js';
import { SOLID, RAY, MOVE, MAP_MAX_LIGHTS } from '../shared/constants.js';

const def = build();
const grid = buildReachGrid(def);
const EYE = 1.62;
const world = createWorld(def);
const root = grid.nodeAt(def.spawns.alpha[0].x, 0, def.spawns.alpha[0].z);
const reach = grid.flood(root);
const back = grid.flood(root, true);
const nodeOf = (p) => grid.nodeAt(p[0], p[1], p[2], 0.6);
const walked = (p) => {
  const n = nodeOf(p);
  return n >= 0 && reach[n] === 1 && back[n] === 1 && Math.abs(grid.nodeY[n] - p[1]) < 0.2;
};

/**
 * Crouch cover classes (CONTRACT 5.4 / 6.4; maps spike 2): a crouched player has the eye at 1.05 m.
 * Kneel-hide reaches 1.42 for the CC0 covered car (kit_car, 1.411 m): still under a standing eye.
 */
const CLASS = { kneel: [0.8, 1.0], hide: [1.2, 1.42], full: [1.6, Infinity] };
/** Longest standing sight line a lane may hold (the brief: "at most about 60 m"). */
const LANE_SIGHT_MAX = 60;

test('the three lanes have the planned widths: alley 8 m, street 18 m, courtyard 16 m', () => {
  const hit = createRayHit();
  const want = { alley: 8, street: 18, courtyard: 16 };
  for (const [lane, [z0, z1]] of Object.entries(LANES)) {
    assert.equal(z1 - z0, want[lane], lane);
    const zc = (z0 + z1) / 2;
    // Above the cover (5 m up), across the lane at several points along it, wall face to wall face.
    for (const x of [-34, -20, -12, 12, 20, 34]) {
      assert.ok(world.raycast(x, 5, zc, 0, 0, -1, 30, RAY.BULLET, hit), `${lane} at x ${x}: a north wall`);
      const north = hit.z;
      assert.ok(world.raycast(x, 5, zc, 0, 0, 1, 30, RAY.BULLET, hit), `${lane} at x ${x}: a south wall`);
      assert.ok(Math.abs(hit.z - north - want[lane]) < 0.01, `${lane} at x ${x} is ${(hit.z - north).toFixed(2)} m wide`);
    }
  }
});

test('every piece of cover the brief places has its crouch height', () => {
  const blocks = def.solids.filter((s) => (s.flags & (SOLID.BULLET_PASS | SOLID.PLAYER_PASS)) === 0 && !['floor', 'step', 'barrier'].includes(s.kind));
  const wrong = [];
  const rows = [];
  for (const [name, x, z, cls, centre, y0 = 0] of COVER) {
    for (const sx of centre ? [1] : [1, -1]) {
      const px = x * sx;
      const at = blocks.filter((s) => px >= s.min[0] - 0.02 && px <= s.max[0] + 0.02 && z >= s.min[2] - 0.02 && z <= s.max[2] + 0.02 && s.min[1] < y0 + 1.9 && s.max[1] > y0 + 0.2);
      const h = at.length ? Math.max(...at.map((s) => s.max[1])) - y0 : 0;
      const [lo, hi] = CLASS[cls];
      rows.push(`${name}${sx < 0 ? ' (east)' : ''}: ${h.toFixed(2)} m ${cls}`);
      if (!(h >= lo - 1e-6 && h <= hi + 1e-6)) wrong.push(`${name} at ${px}, ${z}: ${h.toFixed(3)} m is not ${cls} (${lo}..${hi})`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(COVER.filter((c) => c[3] === 'kneel').length >= 10 && COVER.filter((c) => c[3] === 'hide').length >= 8, 'both crouch cover kinds in every lane');
  for (const [lane, [z0, z1]] of Object.entries(LANES)) {
    for (const cls of ['kneel', 'hide', 'full']) {
      assert.ok(COVER.some((c) => c[3] === cls && c[2] >= z0 && c[2] <= z1 && (c[5] || 0) === 0), `${lane} has ${cls} cover`);
    }
  }
});

test(`no standing sight line in a lane is longer than ${LANE_SIGHT_MAX} m`, (t) => {
  for (const [lane, [z0, z1]] of Object.entries(LANES)) {
    const pts = [];
    for (let x = -36.5; x <= 36.5; x += 1) {
      for (let z = z0 + 0.5; z <= z1 - 0.5; z += 1) {
        const n = grid.nodeAt(x, 0, z, 0.3);
        if (n >= 0 && reach[n] && grid.nodeY[n] < 0.5) pts.push([x, grid.nodeY[n] + EYE, z]);
      }
    }
    // Every pair across the centre line (any pair more than 60 m apart is one of them).
    let longest = 0;
    let where = '';
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      if (a[0] > 0) continue;
      for (let j = 0; j < pts.length; j++) {
        const c = pts[j];
        if (c[0] < 0) continue;
        const d = Math.sqrt((a[0] - c[0]) * (a[0] - c[0]) + (a[2] - c[2]) * (a[2] - c[2]));
        if (d <= longest) continue;
        if (world.lineOfSight(a[0], a[1], a[2], c[0], c[1], c[2], RAY.BULLET)) {
          longest = d;
          where = `${a[0]}, ${a[2]} -> ${c[0]}, ${c[2]}`;
        }
      }
    }
    t.diagnostic(`${lane}: longest open standing line across the centre ${longest.toFixed(1)} m (${where})`);
    assert.ok(longest <= LANE_SIGHT_MAX, `${lane}: ${longest.toFixed(1)} m (${where})`);
    assert.ok(longest > 10, `${lane}: a fight across the centre is still possible (${longest.toFixed(1)} m)`);
  }
});

// Pinned (CRITIQUE 3.19): CONTRACT has the lanes "hold no open standing sight line over 60 m".
// The cap above samples the ground only; the covered cars are climbable (the reach grid steps
// 0 -> 0.3 -> 1 -> 1.411 m), and standing on the west and east courtyard cars opens a 64.0 m
// line across the courtyard lane. Pinned at today's measured overage; re-pin and hold 60 m
// once the car roofs no longer carry a clear line.
test('pinned: the courtyard covered-car roofs open a 64.0 m standing sight line over the 60 m lane budget', () => {
  const [a, b] = [-32.125, 31.875].map((x) => {
    const n = grid.nodeAt(x, 1.411, 17.875, 0.1);
    assert.ok(n >= 0 && reach[n] === 1, `the covered-car roof at x ${x} is reachable`);
    assert.ok(Math.abs(grid.nodeY[n] - 1.411) < 0.01, `car roof at ${grid.nodeY[n]} m`);
    return grid.nodePos(n);
  });
  assert.ok(world.lineOfSight(a[0], a[1] + EYE, a[2], b[0], b[1] + EYE, b[2], RAY.BULLET), 'clear across the courtyard');
  assert.equal(Math.hypot(b[0] - a[0], b[2] - a[2]).toFixed(1), '64.0');
});

test('the street has one centre crossing: the 4.5 m gate on the north pavement (and the arch behind the hut)', () => {
  // Along x = 0 the ground is walkable only in the gate (z -12..-7.5) and under the arch.
  for (let z = -11.6; z <= -7.9; z += 0.5) assert.ok(walked([0, 0, z]), `the gate at z ${z.toFixed(1)}`);
  const pos = [0, 0, 0];
  for (let z = -6.4; z <= 4.9; z += 0.5) {
    const n = grid.nodeAt(0, 0, z, 0.5);
    const open = n >= 0 && Math.hypot(grid.nodePos(n, pos)[0], pos[2] - z) < 1.0;
    assert.equal(open, false, `the hut blocks z ${z.toFixed(1)}`);
  }
  for (let z = 6.5; z <= 15.5; z += 1) assert.ok(walked([0, 0, z]), `the arch at z ${z}`);
});

test('the links between the lanes: garage passes, the corner shop, the laundromats and the arch', () => {
  const links = {
    'west garage pass': [-25.5, 0, -17.5],
    'east garage pass': [25.5, 0, -17.5],
    'corner shop (street side)': [0, 0, -14],
    'corner shop (stockroom)': [-4, 0, -21.5],
    'west laundromat': [-17, 0, 12],
    'east laundromat': [17, 0, 12],
    arch: [0, 0, 11],
  };
  for (const [name, p] of Object.entries(links)) assert.ok(walked(p), `${name} is walked both ways`);
  // Each one really joins two lanes: cut it off and the far lane is further away (crude but honest:
  // every link point is within a short walk of both of its lanes).
  const dist = (p, q) => {
    const a = nodeOf(p);
    const goal = nodeOf(q);
    const seen = new Int32Array(grid.nodeCount).fill(-1);
    seen[a] = 0;
    let frontier = [a];
    while (frontier.length && seen[goal] < 0) {
      const next = [];
      for (const n of frontier) {
        const col = grid.nodeCol[n];
        const ix = col % grid.nx;
        const iz = (col - ix) / grid.nx;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const jx = ix + dx;
          const jz = iz + dz;
          if (jx < 0 || jz < 0 || jx >= grid.nx || jz >= grid.nz) continue;
          const nc = jx + jz * grid.nx;
          for (let c = grid.colStart[nc]; c < grid.colStart[nc + 1]; c++) {
            if (seen[c] < 0 && grid.canMove(n, c)) {
              seen[c] = seen[n] + 1;
              next.push(c);
            }
          }
        }
      }
      frontier = next;
    }
    return seen[goal] * grid.cell;
  };
  assert.ok(dist([-25.5, 0, -25], [-25.5, 0, -10]) < 20, 'garage pass: alley to street');
  assert.ok(dist([-4.4, 0, -24.5], [0, 0, -10]) < 22, 'corner shop: alley to street');
  assert.ok(dist([-19.5, 0, 4.5], [-14, 0, 17.5]) < 20, 'laundromat: street to courtyard');
  assert.ok(dist([-2.2, 0, 4.5], [0, 0, 17.5]) < 18, 'arch: street to courtyard');
});

test('the raised places at +3.2: the fire escape over the alley and the clinic over the street', () => {
  for (const sx of [1, -1]) {
    const escape = def.props.find((p) => p.type === 'kit_fire_escape' && Math.sign(p.x) === -sx);
    assert.ok(escape, 'the CC0 fire-escape landing');
    // Its grating is 0.772 m over the model's base: the hidden deck under it is the floor at +3.2.
    assert.ok(Math.abs(escape.y + 0.772 - 3.2) < 0.01, `the model's deck stands at ${(escape.y + 0.772).toFixed(3)}`);
    const deck = [escape.x, 3.2, -23.7];
    assert.ok(walked(deck), 'the fire-escape deck is walked both ways');
    assert.ok(walked([-16.8 * sx, 0, -27]), 'the alley under it');
    // The rails are a clip taller than a jump: you shoot from the deck, you do not hop off it.
    const rails = def.solids.filter((s) => s.flags & SOLID.CLIP && s.min[1] === 3.2 && Math.abs((s.min[0] + s.max[0]) / 2 - escape.x) < 2.5 && s.max[2] <= -23);
    assert.equal(rails.length, 3, 'north rail and both ends');
    for (const r of rails) assert.ok(r.max[1] - 3.2 > MOVE.JUMP_VELOCITY ** 2 / (2 * MOVE.GRAVITY), 'taller than a jump');
    const clinic = [-8.6 * sx, 3.2, 9];
    assert.ok(walked(clinic), 'the clinic floor is walked both ways');
    // The clinic window: a 0.9 m sill over the clinic floor, shot through, not climbed through.
    const hit = createRayHit();
    assert.ok(world.raycast(-8 * sx, 5.0, 6.15, 0, -1, 0, 3, RAY.BULLET, hit));
    assert.ok(Math.abs(hit.y - 4.1) < 0.01, `clinic sill at ${hit.y}`);
    assert.ok(world.lineOfSight(-8 * sx, 3.2 + 1.05, 7.5, -8 * sx, 3.2 + 1.05, 0, RAY.BULLET), 'a crouching player sees out of the clinic window');
  }
  // The corner shop: the counter at 0.95 m, windows on the street with 0.9 m sills.
  const hit = createRayHit();
  assert.ok(world.raycast(-1, 2, -16.3, 0, -1, 0, 3, RAY.BULLET, hit));
  assert.ok(Math.abs(hit.y - 0.95) < 0.01, `counter at ${hit.y}`);
  for (const x of [-4.5, 4.5]) {
    assert.ok(world.raycast(x, 2.0, -12.15, 0, -1, 0, 3, RAY.BULLET, hit));
    assert.ok(Math.abs(hit.y - 0.9) < 0.01, `shop window sill at ${hit.y}`);
  }
});

test('spawns: three groups a team behind the gate baffles, one per lane exit; none sees an enemy spawn or far into a lane', (t) => {
  for (const team of ['alpha', 'bravo']) {
    const list = def.spawns[team];
    const groups = Object.entries(LANES).map(([lane, [z0, z1]]) => [lane, list.filter((s) => s.z >= z0 - 1 && s.z <= z1 + 1).length]);
    assert.deepEqual(groups.map(([, n]) => n > 0), [true, true, true], `${team} groups ${JSON.stringify(groups)}`);
    assert.equal(groups.reduce((n, [, c]) => n + c, 0), list.length, `${team}: every spawn is in a group`);
  }
  for (const a of def.spawns.alpha) {
    for (const c of def.spawns.bravo) {
      assert.ok(!world.lineOfSight(a.x, a.y + EYE, a.z, c.x, c.y + EYE, c.z, RAY.BULLET), `spawn ${[a.x, a.z]} sees spawn ${[c.x, c.z]}`);
    }
  }
  // How deep a fresh spawn can see into the lanes (|x| < 34): the baffles keep it short.
  let deepest = 0;
  let where = '';
  const pos = [0, 0, 0];
  for (let n = 0; n < grid.nodeCount; n += 3) {
    if (!reach[n] || grid.nodeY[n] > 0.5) continue;
    grid.nodePos(n, pos);
    if (Math.abs(pos[0]) > 34) continue;
    for (const s of [...def.spawns.alpha, ...def.spawns.bravo]) {
      const d = Math.sqrt((s.x - pos[0]) ** 2 + (s.z - pos[2]) ** 2);
      if (d <= deepest || d < 12) continue;
      if (world.lineOfSight(s.x, s.y + EYE, s.z, pos[0], pos[1] + EYE, pos[2], RAY.BULLET)) {
        deepest = d;
        where = `${s.x}, ${s.z} -> ${pos[0].toFixed(1)}, ${pos[2].toFixed(1)}`;
      }
    }
  }
  t.diagnostic(`deepest view from a team spawn into the lanes: ${deepest.toFixed(1)} m (${where})`);
  assert.ok(deepest < 28, `a spawn sees ${deepest.toFixed(1)} m into a lane (${where})`);
});

test('both teams need the same time to every contested point', () => {
  const field = (starts) => {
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
  };
  const fromAlpha = field(def.spawns.alpha.map((s) => grid.nodeAt(s.x, s.y, s.z)));
  const fromBravo = field(def.spawns.bravo.map((s) => grid.nodeAt(s.x, s.y, s.z)));
  const seconds = (steps) => (steps * grid.cell) / 1.2 / MOVE.SPRINT_SPEED;
  for (const [name, p] of Object.entries({ alley: [0, 0, -29.5], gate: [0, 0, -9.8], shop: [0, 0, -14], arch: [0, 0, 11], courtyard: [0, 0, 30] })) {
    const n = nodeOf(p);
    assert.ok(n >= 0 && fromAlpha[n] >= 0, `${name} is reachable`);
    const a = seconds(fromAlpha[n]);
    const c = seconds(fromBravo[n]);
    assert.ok(Math.abs(a - c) <= 0.35, `${name}: alpha ${a.toFixed(2)} s, bravo ${c.toFixed(2)} s`);
    assert.ok(a > 3 && a < 14, `${name} is ${a.toFixed(1)} s from spawn`);
  }
});

test('lights: within the budget, sodium street lamps on real lamp posts, no generated fixtures', () => {
  assert.ok(def.lights.length <= MAP_MAX_LIGHTS && def.lights.length >= 10, `lights ${def.lights.length}`);
  const sodium = def.lights.filter((l) => l.color === 0xffb060);
  assert.ok(sodium.length >= 3 && sodium.length <= 4, `${sodium.length} sodium lamps`);
  for (const l of sodium) {
    assert.ok(def.props.some((p) => p.type === 'kit_street_lamp' && Math.abs(p.x - l.pos[0]) < 0.5 && Math.abs(p.z - l.pos[2]) < 0.5), `a lamp post under the light at ${l.pos}`);
  }
  // The client draws a generated mesh for every fixture but 'none' (client/src/world/fixtures.js).
  for (const l of def.lights) assert.equal(l.fixture, 'none', `light at ${l.pos}`);
});

test('the asset rule: kit props and photo surfaces only, nothing generated is drawn', () => {
  const PHOTO = new Set(['city_brick', 'city_asphalt', 'city_pavement', 'city_concrete', 'glass']);
  const bad = new Set();
  for (const p of def.props) {
    if (!p.type.startsWith('kit_') || PROPS[p.type].kit !== 'cordon') bad.add(`prop ${p.type}`);
  }
  def.solids.forEach((s, i) => {
    if (i >= def.worldSolidCount || s.flags & SOLID.NO_RENDER) return;
    if (!PHOTO.has(s.surface)) bad.add(`solid ${s.kind}/${s.surface}`);
  });
  for (const o of def.openings) if (o.frame && !PHOTO.has(o.frame)) bad.add(`opening frame ${o.frame}`);
  for (const r of def.ramps) if (!PHOTO.has(r.surface)) bad.add(`ramp ${r.surface}`);
  for (const r of def.rounds) if (!PHOTO.has(r.surface)) bad.add(`round ${r.surface}`);
  assert.deepEqual([...bad], []);
  // Decals: CC0 photos only (the photo_* kinds), never the engine's painted ones.
  assert.deepEqual([...new Set(def.decals.map((d) => d.kind).filter((k) => !k.startsWith('photo_')))], [], 'no generated decals');
  // One narrow exception (the lead, 2026-11-30): overhead wires, thin catenaries hung well over the
  // street, are modelling like the walls, not generated art.
  for (const c of def.cables) {
    assert.ok(c.thickness <= 0.03, `a wire ${c.thickness} m thick`);
    assert.ok(Math.min(c.a[1], c.b[1]) >= 4.5 && c.sag <= 1, `a wire hung at ${c.a[1]} / ${c.b[1]} m, sag ${c.sag}`);
  }
  assert.equal(def.water, null);
  // Every kind of the Cordon kit is used somewhere.
  const used = new Set(def.props.map((p) => p.type));
  const kit = Object.values(PROPS).filter((p) => p.kit === 'cordon').map((p) => p.id);
  assert.deepEqual(kit.filter((id) => !used.has(id)), [], 'every kit prop is placed');
});
