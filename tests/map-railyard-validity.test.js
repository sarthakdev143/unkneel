// Railyard, the hard gates of CONTRACT 5.6 / 12: the map validates, stays inside
// its budgets, every spawn can reach every other one, and the data is clean
// (no z-fighting faces, no props pushed into each other, no ghost geometry in
// a walkway, zones that tile the map, a light in every interior).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from '../shared/maps/railyard.js';
import { validateMap, computeMapHash } from '../shared/maps/builder.js';
import { spawnReachability, buildReachGrid } from '../shared/maps/reach.js';
import { loadMap, getMapMeta } from '../shared/maps/index.js';
import { PROPS } from '../shared/props.js';
import { SOLID, MAP_MAX_LIGHTS, DECAL_KINDS } from '../shared/constants.js';

const def = build();
const world = def.solids.slice(0, def.worldSolidCount);
const f = (v) => Math.round(v * 1000) / 1000;
const box = (s) => `[${s.min.map(f)}]..[${s.max.map(f)}]`;
const tag = (s) => (s.prop >= 0 ? `prop:${def.props[s.prop].type}` : `${s.kind}/${s.surface}`);

test('railyard builds, validates and is registered under its catalogue entry', async () => {
  assert.deepEqual(validateMap(def), []);
  assert.equal(def.id, 'railyard');
  assert.equal(def.name, 'Railyard');
  const meta = getMapMeta('railyard');
  assert.equal(def.blurb, meta.blurb);
  assert.match(def.blurb, /dusk/i);
  const loaded = await loadMap('railyard');
  assert.equal(loaded.hash, def.hash);
  // Dusk on the harbour bed: a low warm sun, the industrial skyline beyond the fences.
  assert.equal(def.lighting.ambience, 'harbour');
  assert.equal(def.lighting.backdrop, 'harbour');
  assert.equal(def.lighting.timeOfDay, 'dusk');
  assert.ok(def.lighting.sunDir[1] < 0.35, 'the sun stands low');
  assert.ok(def.lighting.sunDir[1] > 0.05, 'the sun is still up');
});

test('the map is 104 x 84 m and the file is final', () => {
  const b = def.bounds;
  assert.equal(b.max[0] - b.min[0], 104);
  assert.equal(b.max[2] - b.min[2], 84);
  // Kept as pins: placeholder words are comment hygiene with no runtime trace. The
  // maths/clock ban is censused over every map in tests/shared-determinism, and determinism
  // itself is pinned by the build-twice test below.
  const source = readFileSync(new URL('../shared/maps/railyard.js', import.meta.url), 'utf8');
  assert.ok(!/SKELETON/.test(source), 'skeleton header removed');
  assert.ok(!/\bTODO\b|\bFIXME\b|lorem/i.test(source), 'no placeholder text');
});

test('building twice gives the very same map (deterministic, side-effect free)', () => {
  const again = build();
  assert.equal(again.hash, def.hash);
  assert.equal(computeMapHash(again), def.hash);
  assert.equal(JSON.stringify(again), JSON.stringify(def));
});

test('spawn counts: 12 per team (>= 8) and at least 16 FFA, mirrored east / west', () => {
  assert.equal(def.spawns.alpha.length, 12);
  assert.equal(def.spawns.bravo.length, 12);
  assert.ok(def.spawns.ffa.length >= 16, `ffa spawns ${def.spawns.ffa.length}`);
  def.spawns.alpha.forEach((a, i) => {
    const c = def.spawns.bravo[i];
    assert.ok(a.x < -40 && c.x > 40, 'teams start behind their own screen');
    assert.equal(c.x, -a.x);
    assert.equal(c.z, a.z);
    assert.equal(c.y, a.y);
  });
  const ffa = def.spawns.ffa;
  assert.ok(ffa.some((s) => s.y > 3), 'an upper-floor FFA spawn');
  assert.ok(ffa.some((s) => s.y > 1 && s.y < 2), 'a wagon-roof FFA spawn');
  assert.ok(ffa.some((s) => s.z < -30) && ffa.some((s) => s.z > 20));
  for (let i = 0; i < ffa.length; i++) {
    for (let j = i + 1; j < ffa.length; j++) {
      const d = Math.sqrt((ffa[i].x - ffa[j].x) ** 2 + (ffa[i].z - ffa[j].z) ** 2);
      assert.ok(d > 4 || Math.abs(ffa[i].y - ffa[j].y) > 2, `ffa[${i}] and ffa[${j}] are ${d.toFixed(1)} m apart`);
    }
  }
});

test('budgets: solids <= 1900, props <= 450, lights <= 16', () => {
  assert.ok(def.solids.length <= 1900, `solids ${def.solids.length}`);
  assert.ok(def.props.length <= 450, `props ${def.props.length}`);
  assert.ok(def.lights.length <= MAP_MAX_LIGHTS, `lights ${def.lights.length}`);
  assert.ok(def.decals.length >= 120, 'the yard is dressed');
  assert.ok(def.cinematic.length >= 4);
  assert.ok(def.props.length >= 80, `only ${def.props.length} props`);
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
    assert.match(z[i].name, /^[A-Z0-9 ]+$/);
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
    for (const s of def.spawns[key]) assert.ok(z.some((q) => s.x >= q.min[0] && s.x <= q.max[0] && s.z >= q.min[1] && s.z <= q.max[1]), `${key} spawn ${s.x}, ${s.z}`);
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

test('decals lie on a surface, use catalogue kinds and carry only finished lettering', () => {
  const faces = def.solids.filter((s) => (s.flags & SOLID.NO_RENDER) === 0 || s.prop >= 0);
  const bare = [];
  def.decals.forEach((d, i) => {
    assert.ok(DECAL_KINDS.includes(d.kind), d.kind);
    assert.ok(d.opacity > 0 && d.opacity <= 1);
    if (d.kind === 'stencil_text' || d.kind === 'poster') {
      assert.match(d.text, /^[A-Z0-9 ]+$/, `decal ${i} text "${d.text}"`);
      assert.ok(d.text.trim().length > 0);
    }
    const ax = d.normal.findIndex((v) => Math.abs(v) > 0.5);
    const side = d.normal[ax] > 0 ? 'max' : 'min';
    const u = (ax + 1) % 3;
    const v = (ax + 2) % 3;
    const h = Math.min(d.size[0], d.size[1]) * 0.35;
    for (const [du, dv] of [[0, 0], [h, h], [-h, h], [h, -h], [-h, -h]]) {
      const q = d.pos.slice();
      q[u] += du;
      q[v] += dv;
      if (!faces.some((s) => Math.abs(s[side][ax] - d.pos[ax]) < 0.03 && q[u] >= s.min[u] - 0.01 && q[u] <= s.max[u] + 0.01 && q[v] >= s.min[v] - 0.01 && q[v] <= s.max[v] + 0.01)) {
        bare.push(`decal ${i} ${d.kind} "${d.text}" at ${d.pos.map(f)}`);
        break;
      }
    }
  });
  assert.deepEqual(bare, []);
  for (const p of def.props) if (p.type === 'sign_board') assert.match(p.text, /^[A-Z0-9 ]+$/);
});

test('every interior has a light', () => {
  const lit = (x0, z0, x1, z1, y0, y1) => def.lights.some((l) => l.pos[0] >= x0 && l.pos[0] <= x1 && l.pos[2] >= z0 && l.pos[2] <= z1 && l.pos[1] >= y0 && l.pos[1] <= y1);
  assert.ok(lit(-5, -1, 5, 7, 1.5, 3.1), 'tower ground floor');
  assert.ok(lit(-5, -1, 5, 7, 4, 6.4), 'tower upper floor');
  assert.ok(lit(-30, 16, -8, 40, 3, 7.2), 'west engine house');
  assert.ok(lit(8, 16, 30, 40, 3, 7.2), 'east engine house');
  assert.ok(lit(-48, -20, -40, 20, 2, 6), 'west spawn yard');
  assert.ok(lit(40, -20, 48, 20, 2, 6), 'east spawn yard');
  for (const l of def.lights) assert.ok(l.intensity > 0 && l.range > 0);
});

test('no light is entombed inside a solid', () => {
  for (const l of def.lights) {
    const [x, y, z] = l.pos;
    const inside = def.solids.some((s) => x > s.min[0] + 0.01 && x < s.max[0] - 0.01 && y > s.min[1] + 0.01 && y < s.max[1] - 0.01 && z > s.min[2] + 0.01 && z < s.max[2] - 0.01);
    assert.equal(inside, false, `light at (${x},${y},${z}) is not inside a solid`);
  }
});

test('the engine house is filled, not a row of downward spots', () => {
  assert.ok(def.lighting.interiorAmbient > 0.05 && def.lighting.interiorAmbient < 1, 'baked interior fill');
  const shed = def.lights.filter((l) => l.pos[2] > 16 && l.pos[2] < 40 && l.pos[1] > 2.5 && l.pos[1] < 7.5);
  assert.ok(shed.length >= 3, `shed lights ${shed.length}`);
  assert.ok(shed.some((l) => l.kind === 'point'), 'a wide fluorescent');
  assert.ok(shed.some((l) => l.kind === 'spot' && l.dir[1] > 0.5), 'a ceiling-facing fixture');
  for (const [x0, z0, x1, z1] of [[-24, 21.5, -16, 28.5], [16, 21.5, 24, 28.5]]) {
    assert.ok(
      shed.some((l) => {
        const dx = l.pos[0] < x0 ? x0 - l.pos[0] : l.pos[0] > x1 ? l.pos[0] - x1 : 0;
        const dz = l.pos[2] < z0 ? z0 - l.pos[2] : l.pos[2] > z1 ? l.pos[2] - z1 : 0;
        return Math.hypot(dx, dz) < 8 && l.range >= 12;
      }),
      `inspection pit ${x0} has a light`,
    );
  }
});

test('wheels are short cylinders and tank barrels keep a round silhouette', () => {
  const rounds = def.rounds;
  assert.ok(Array.isArray(rounds) && rounds.length > 0);
  const wheels = rounds.filter((r) => r.surface === 'rubber');
  const rims = rounds.filter((r) => r.surface === 'metal_plate' && r.radius < 0.14);
  const tanks = rounds.filter((r) => r.surface === 'painted_metal' && r.radius > 0.5);
  assert.equal(wheels.length, 72, 'one tyre per wheel');
  assert.ok(wheels.every((r) => r.segs >= 6 && r.segs <= 10), 'low-segment tyres');
  assert.equal(rims.length, 72, 'a lighter rim on every wheel');
  assert.equal(tanks.length, 2, 'one tank wagon each side');
  assert.ok(tanks.every((r) => r.segs >= 12 && r.segs <= 16 && r.omit > 0.8), 'tanks are rounder where the silhouette shows');
});

test('sleepers alternate so the track is not one timber ribbon', () => {
  const ties = def.solids.filter((s) => s.kind === 'trim' && s.surface === 'wood_planks' && s.max[1] < 0.08 && s.min[1] > 0 && s.max[0] - s.min[0] < 0.5);
  assert.ok(ties.length > 200, `only ${ties.length} sleepers`);
  const tops = new Set(ties.map((s) => Math.round(s.max[1] * 1000)));
  const ends = new Set(ties.map((s) => Math.round((s.max[2] - s.min[2]) * 100)));
  assert.ok(tops.size >= 2, `sleeper tops ${[...tops]}`);
  assert.ok(ends.size >= 2, `sleeper lengths ${[...ends]}`);
  assert.ok(Math.max(...ties.map((s) => s.max[1])) <= 0.055, 'under the ghost cap');
});
