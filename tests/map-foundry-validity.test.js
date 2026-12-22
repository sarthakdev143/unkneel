// Foundry, the hard gates of CONTRACT 5.6 / 12: the map validates, stays inside its budgets,
// every spawn can reach every other one, and the data is clean (no z-fighting faces, no props
// pushed into each other or floating, no ghost geometry in a walkway, zones that tile the map,
// a light in every interior).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, BRIDGE, HALL } from '../shared/maps/foundry.js';
import { validateMap, computeMapHash } from '../shared/maps/builder.js';
import { spawnReachability, buildReachGrid } from '../shared/maps/reach.js';
import { loadMap, getMapMeta } from '../shared/maps/index.js';
import { PROPS } from '../shared/props.js';
import { SOLID, MAP_MAX_LIGHTS } from '../shared/constants.js';

const def = build();
const world = def.solids.slice(0, def.worldSolidCount);
const f = (v) => Math.round(v * 1000) / 1000;
const box = (s) => `[${s.min.map(f)}]..[${s.max.map(f)}]`;
const tag = (s) => (s.prop >= 0 ? `prop:${def.props[s.prop].type}` : `${s.kind}/${s.surface}`);

test('foundry builds, validates and is registered under its catalogue entry', async () => {
  assert.deepEqual(validateMap(def), []);
  assert.equal(def.id, 'foundry');
  assert.equal(def.name, 'Foundry');
  const meta = getMapMeta('foundry');
  assert.equal(def.blurb, meta.blurb);
  assert.match(def.blurb, /foundry/i);
  const loaded = await loadMap('foundry');
  assert.equal(loaded.hash, def.hash);
  // The night shift: a low moon, the city beyond the fence, the range's wind in the wires.
  assert.equal(def.lighting.timeOfDay, 'night shift');
  assert.equal(def.lighting.backdrop, 'city');
  assert.equal(def.lighting.ambience, 'range');
  assert.ok(def.lighting.sunDir[1] > 0.2 && def.lighting.sunDir[1] < 0.9, 'the moon stands low');
});

test('the map is 100 x 80 m and the file is final', () => {
  const b = def.bounds;
  assert.equal(b.max[0] - b.min[0], 100);
  assert.equal(b.max[2] - b.min[2], 80);
  // Kept as pins: placeholder words are comment hygiene with no runtime trace. The
  // maths/clock ban is censused over every map in tests/shared-determinism, and determinism
  // itself is pinned by the build-twice test below.
  const source = readFileSync(new URL('../shared/maps/foundry.js', import.meta.url), 'utf8');
  assert.ok(!/SKELETON/.test(source), 'skeleton header removed');
  assert.ok(!/\bTODO\b|\bFIXME\b|lorem/i.test(source), 'no placeholder text');
});

test('building twice gives the very same map (deterministic, side-effect free)', () => {
  const again = build();
  assert.equal(again.hash, def.hash);
  assert.equal(computeMapHash(again), def.hash);
  assert.equal(JSON.stringify(again), JSON.stringify(def));
});

test('spawn counts: 10 per team at opposite corners and 22 in the free-for-all', () => {
  assert.equal(def.spawns.alpha.length, 10);
  assert.equal(def.spawns.bravo.length, 10);
  assert.equal(def.spawns.ffa.length, 22);
  assert.ok(def.spawns.alpha.every((s) => s.x < 0 && s.z > 0), 'alpha starts in the south-west');
  assert.ok(def.spawns.bravo.every((s) => s.x > 0 && s.z < 0), 'bravo starts in the north-east');
  // The teams are held apart: no alpha spawn is within 30 m of a bravo spawn.
  const near = def.spawns.alpha.filter((a) => def.spawns.bravo.some((c) => Math.hypot(a.x - c.x, a.z - c.z) < 30));
  assert.equal(near.length, 0, 'the teams start out of sight of each other');
  // The free-for-all holds the three lanes and the hall, and no two of them share a spot.
  const ffa = def.spawns.ffa;
  assert.ok(ffa.some((s) => s.z < -13), 'a spawn in the silo bank');
  assert.ok(ffa.some((s) => s.z >= 16), 'a spawn in the slag pit');
  assert.ok(ffa.some((s) => s.y > 4), 'a spawn on the cooling-yard mezzanine');
  for (let i = 0; i < ffa.length; i++) {
    for (let j = i + 1; j < ffa.length; j++) {
      const d = Math.hypot(ffa[i].x - ffa[j].x, ffa[i].z - ffa[j].z);
      assert.ok(d > 4 || Math.abs(ffa[i].y - ffa[j].y) > 2, `ffa[${i}] and ffa[${j}] are ${d.toFixed(1)} m apart`);
    }
  }
});

test('budgets: solids <= 1900, props <= 450, lights <= 16', () => {
  assert.ok(def.solids.length <= 1900, `solids ${def.solids.length}`);
  assert.ok(def.props.length <= 450, `props ${def.props.length}`);
  assert.ok(def.lights.length <= MAP_MAX_LIGHTS, `lights ${def.lights.length}`);
  assert.ok(def.props.length >= 90, `only ${def.props.length} props`);
  assert.ok(def.cinematic.length >= 4, `${def.cinematic.length} shots`);
  assert.ok(def.zones.length >= 12, `${def.zones.length} zones`);
});

test('every spawn can walk to every other spawn and back', () => {
  const r = spawnReachability(def);
  assert.deepEqual(r.unplaced, []);
  assert.deepEqual(r.unreachable, []);
  assert.equal(r.ok, true);
  assert.equal(r.spawns.length, def.spawns.alpha.length + def.spawns.bravo.length + def.spawns.ffa.length);
});

test('zones tile the map without overlap and carry upper-case callouts', () => {
  const z = def.zones;
  assert.equal(new Set(z.map((q) => q.id)).size, z.length);
  let area = 0;
  for (let i = 0; i < z.length; i++) {
    assert.match(z[i].name, /^[A-Z0-9 ]+$/, z[i].name);
    area += (z[i].max[0] - z[i].min[0]) * (z[i].max[1] - z[i].min[1]);
    for (let j = i + 1; j < z.length; j++) {
      const ox = Math.min(z[i].max[0], z[j].max[0]) - Math.max(z[i].min[0], z[j].min[0]);
      const oz = Math.min(z[i].max[1], z[j].max[1]) - Math.max(z[i].min[1], z[j].min[1]);
      assert.ok(!(ox > 1e-6 && oz > 1e-6), `${z[i].id} overlaps ${z[j].id}`);
    }
  }
  const total = (def.bounds.max[0] - def.bounds.min[0]) * (def.bounds.max[2] - def.bounds.min[2]);
  assert.ok(Math.abs(area - total) < 1e-6, `zones cover ${area} of ${total} m2`);
  for (const key of ['alpha', 'bravo', 'ffa']) {
    for (const s of def.spawns[key]) {
      assert.ok(z.some((q) => s.x >= q.min[0] && s.x <= q.max[0] && s.z >= q.min[1] && s.z <= q.max[1]), `${key} spawn ${s.x}, ${s.z}`);
    }
  }
});

test('no two visible faces are coplanar and overlapping (z-fighting)', () => {
  const vis = def.solids.filter((s, i) => {
    if (i < def.worldSolidCount) return (s.flags & SOLID.NO_RENDER) === 0;
    const pd = PROPS[def.props[s.prop].type];
    return pd.decals || pd.boxes.some((b) => b.decals);
  });
  const inside = (q, S) => q[0] > S.min[0] && q[0] < S.max[0] && q[1] > S.min[1] && q[1] < S.max[1] && q[2] > S.min[2] && q[2] < S.max[2];
  const found = [];
  for (let i = 0; i < vis.length; i++) {
    const A = vis[i];
    for (let j = i + 1; j < vis.length; j++) {
      const B = vis[j];
      if (A.prop >= 0 && A.prop === B.prop) continue;
      for (let ax = 0; ax < 3; ax++) {
        const u = (ax + 1) % 3;
        const v = (ax + 2) % 3;
        const ou = Math.min(A.max[u], B.max[u]) - Math.max(A.min[u], B.min[u]);
        const ov = Math.min(A.max[v], B.max[v]) - Math.max(A.min[v], B.min[v]);
        if (ou <= 0.011 || ov <= 0.011) continue;
        for (const side of ['min', 'max']) {
          if (Math.abs(A[side][ax] - B[side][ax]) >= 0.004) continue;
          const q = [0, 0, 0];
          q[ax] = A[side][ax] + (side === 'max' ? 0.002 : -0.002);
          q[u] = (Math.max(A.min[u], B.min[u]) + Math.min(A.max[u], B.max[u])) / 2;
          q[v] = (Math.max(A.min[v], B.min[v]) + Math.min(A.max[v], B.max[v])) / 2;
          if (vis.some((S) => S !== A && S !== B && inside(q, S))) continue;
          if (ax === 1 && side === 'min' && q[1] < 0.01) continue;
          found.push(`${'xyz'[ax]} ${side} @${f(A[side][ax])}: ${tag(A)} ${box(A)} ~ ${tag(B)} ${box(B)}`);
        }
      }
    }
  }
  assert.deepEqual(found, []);
});

test('props neither interpenetrate nor float, and trims never stand in a walkway', () => {
  const blockers = def.solids.filter((s) => (s.flags & (SOLID.PLAYER_PASS | SOLID.CLIP)) === 0 && s.kind !== 'barrier');
  const pen = [];
  for (let i = def.worldSolidCount; i < def.solids.length; i++) {
    const A = def.solids[i];
    if (A.flags & (SOLID.PLAYER_PASS | SOLID.CLIP)) continue;
    for (const B of blockers) {
      if (B === A || (B.prop >= 0 && B.prop <= A.prop)) continue;
      const d = [0, 1, 2].map((k) => Math.min(A.max[k], B.max[k]) - Math.max(A.min[k], B.min[k]));
      if (d[0] > 0.012 && d[1] > 0.012 && d[2] > 0.012) pen.push(`${tag(A)} ${box(A)} into ${tag(B)} ${box(B)}`);
    }
  }
  assert.deepEqual(pen, []);

  const floating = [];
  def.props.forEach((p, i) => {
    if (!PROPS[p.type].collide) return;
    const ok = blockers.some((s) => s.prop !== i && p.x > s.min[0] - 0.01 && p.x < s.max[0] + 0.01 && p.z > s.min[2] - 0.01 && p.z < s.max[2] + 0.01 && Math.abs(s.max[1] - p.y) < 0.03);
    if (!ok) floating.push(`${p.type} at ${[p.x, p.y, p.z]}`);
  });
  assert.deepEqual(floating, []);

  const grid = buildReachGrid(def);
  const s0 = def.spawns.alpha[0];
  const reach = grid.flood(grid.nodeAt(s0.x, s0.y, s0.z));
  const b = def.bounds;
  const ghosts = [];
  for (const s of world) {
    if (s.kind !== 'trim') continue;
    const ix0 = Math.max(0, Math.floor((s.min[0] - b.min[0]) / grid.cell));
    const ix1 = Math.min(grid.nx - 1, Math.floor((s.max[0] - b.min[0]) / grid.cell));
    const iz0 = Math.max(0, Math.floor((s.min[2] - b.min[2]) / grid.cell));
    const iz1 = Math.min(grid.nz - 1, Math.floor((s.max[2] - b.min[2]) / grid.cell));
    scan: for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const cx = b.min[0] + (ix + 0.5) * grid.cell;
        const cz = b.min[2] + (iz + 0.5) * grid.cell;
        if (cx < s.min[0] || cx > s.max[0] || cz < s.min[2] || cz > s.max[2]) continue;
        const col = ix + iz * grid.nx;
        for (let n = grid.colStart[col]; n < grid.colStart[col + 1]; n++) {
          const y = grid.nodeY[n];
          if (reach[n] && s.max[1] > y + 0.06 && s.min[1] < y + 1.75) {
            ghosts.push(`trim/${s.surface} ${box(s)}`);
            break scan;
          }
        }
      }
    }
  }
  assert.deepEqual(ghosts, []);
});

test('the north stair feet and the rail shutters are clear of the cover parked beside them (CRITIQUE 12.4)', () => {
  // The jersey barriers flanking the north catwalk stairs sat 0.25 m from the stair centreline —
  // inside the 0.70 m hull (half-width 0.35 m) of a player stepping onto the tread.
  const jerseys = def.props.filter((p) => p.type === 'jersey_barrier' && Math.abs(p.x) < 5 && p.z < -5);
  assert.equal(jerseys.length, 2, 'one barrier flanking each north stair');
  const stairEdge = Math.abs(BRIDGE.west[0]); // 2.1 m: the stair's outer edge, hull and all
  for (const p of jerseys) {
    const sx = Math.abs(Math.sin(p.yaw)) > 0.5 ? PROPS[p.type].size[2] : PROPS[p.type].size[0];
    const inner = Math.abs(p.x) - sx / 2;
    assert.ok(inner >= stairEdge + 0.1, `jersey at x=${p.x}: inner edge ${inner.toFixed(2)} m vs stair edge ${stairEdge} m`);
  }
  // The ladle cars stood on the rail 0.35 m inside the shutter wall face (1.55 m tall, unjumpable):
  // a player stepping out of the 4 m shutter needs a landing clear of the car.
  const decks = def.solids.filter((s) => s.prop < 0 && s.min[1] === 0.75 && s.max[1] === 0.95
    && Math.abs((s.min[2] + s.max[2]) / 2 + 7) < 0.1 && Math.abs((s.min[0] + s.max[0]) / 2) < HALL.x1);
  assert.equal(decks.length, 2, 'one ladle car on the hall rail per side');
  const wallFace = HALL.x1 - 0.25; // the 0.5 m end walls stand on x = ±10
  for (const d of decks) {
    const gap = wallFace - Math.max(Math.abs(d.min[0]), Math.abs(d.max[0]));
    assert.ok(gap >= 1, `ladle car deck ${box(d)}: ${gap.toFixed(2)} m clear of the shutter wall`);
  }
});

test('every interior has a light, and the lot is lit by lamps', () => {
  const lit = (x0, z0, x1, z1, y0, y1) => def.lights.some((l) => l.pos[0] >= x0 && l.pos[0] <= x1 && l.pos[2] >= z0 && l.pos[2] <= z1 && l.pos[1] >= y0 && l.pos[1] <= y1);
  assert.ok(lit(-9, -10, 9, 10, 3, 8), 'the casting hall');
  assert.ok(lit(-41, 1, -31, 15, 2, 7), 'the cooling yard');
  assert.ok(lit(-49, -36, -43, -32, 1, 4), 'the gatehouse');
  assert.ok(lit(-48, -12, -12, -4, 4, 8), 'the siding lane');
  assert.ok(lit(-48, 17, -15, 31, 0, 3), 'the slag pit');
  for (const l of def.lights) assert.ok(l.intensity > 0 && l.range > 0);
});

test('the foundry speaks in steel and stone, and carries no signage', () => {
  // No sign boards and no lettering decals: the vocabulary of the brief has no signage on it,
  // but ground wear (oil, cracks, tyre marks, patches) is dressing, not signage (CRITIQUE 23.3).
  const wear = new Set(['oil_stain', 'crack', 'tyre_marks', 'patch', 'puddle', 'scorch', 'manhole', 'drain', 'grime', 'rust_streak', 'water_stain', 'sand_drift']);
  assert.ok(def.decals.length >= 20, `only ${def.decals.length} decals: the shift leaves marks`);
  for (const d of def.decals) {
    assert.ok(wear.has(d.kind), `${d.kind} is not ground wear`);
    assert.equal(d.text || '', '', `${d.kind} carries text`);
  }
  assert.equal(def.props.filter((p) => p.type === 'sign_board').length, 0);
  for (const p of def.props) assert.equal(p.text || '', '', `${p.type} carries text`);
});
