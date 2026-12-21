// Drydock, the hard gates of CONTRACT 5.6 / 12: the map validates, stays inside
// its budgets, every spawn can reach every other one, and the data is clean
// (no z-fighting faces, no props pushed into each other, no ghost geometry in
// a walkway, zones that tile the map, a light in every interior).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, planToWorld } from '../shared/maps/drydock.js';
import { validateMap, computeMapHash } from '../shared/maps/builder.js';
import { spawnReachability, buildReachGrid } from '../shared/maps/reach.js';
import { loadMap, getMapMeta } from '../shared/maps/index.js';
import { PROPS } from '../shared/props.js';
import { SOLID, MAP_MAX_LIGHTS, DECAL_KINDS } from '../shared/constants.js';

const def = build();
const world = def.solids.slice(0, def.worldSolidCount);
const f = (v) => Math.round(v * 1000) / 1000;
const box = (s) => `[${s.min.map(f)}]..[${s.max.map(f)}]`;
/** A plan rectangle (the coordinates written in drydock.js) in world space. */
const rect = (x0, z0, x1, z1) => [...planToWorld(x0, z0), ...planToWorld(x1, z1)];
const tag = (s) => (s.prop >= 0 ? `prop:${def.props[s.prop].type}` : `${s.kind}/${s.surface}`);

test('drydock builds, validates and is registered under its catalogue entry', async () => {
  assert.deepEqual(validateMap(def), []);
  assert.equal(def.id, 'drydock');
  assert.equal(def.name, 'Drydock');
  const meta = getMapMeta('drydock');
  assert.equal(def.blurb, meta.blurb);
  const loaded = await loadMap('drydock');
  assert.equal(loaded.hash, def.hash);
  assert.equal(def.lighting.ambience, 'harbour');
  assert.equal(def.lighting.backdrop, 'harbour');
  assert.equal(def.lighting.timeOfDay, 'golden hour');
});

test('the map is 106 x 86 m (the 86 x 70 m plan, opened up) and the file is final', () => {
  const b = def.bounds;
  assert.equal(b.max[0] - b.min[0], 106);
  assert.equal(b.max[2] - b.min[2], 86);
  // Kept as pins: placeholder words are comment hygiene with no runtime trace; the
  // maths/clock ban is censused over every map in tests/shared-determinism.
  const source = readFileSync(new URL('../shared/maps/drydock.js', import.meta.url), 'utf8');
  assert.ok(!/SKELETON/.test(source), 'skeleton header removed');
  assert.ok(!/\bTODO\b|\bFIXME\b|lorem/i.test(source), 'no placeholder text');
});

test('building twice gives the very same map (deterministic, side-effect free)', () => {
  const again = build();
  assert.equal(again.hash, def.hash);
  assert.equal(computeMapHash(again), def.hash);
  assert.equal(JSON.stringify(again), JSON.stringify(def));
});

test('spawn counts: 12 per team (>= 8) and 26 FFA (>= 16), mirrored east / west', () => {
  assert.equal(def.spawns.alpha.length, 12);
  assert.equal(def.spawns.bravo.length, 12);
  assert.equal(def.spawns.ffa.length, 26);
  def.spawns.alpha.forEach((a, i) => {
    const c = def.spawns.bravo[i];
    assert.ok(a.x < planToWorld(-33.5, 0)[0] && c.x > planToWorld(33.5, 0)[0], 'teams start behind their own screen');
    assert.equal(c.x, -a.x);
    assert.equal(c.z, a.z);
    assert.equal(c.y, a.y);
  });
  // FFA spawns are spread over the whole map, upper floors included.
  const ffa = def.spawns.ffa;
  assert.ok(ffa.some((s) => s.y > 3) && ffa.some((s) => s.z < -20) && ffa.some((s) => s.z > 25));
  for (let i = 0; i < ffa.length; i++) {
    for (let j = i + 1; j < ffa.length; j++) {
      const d = Math.sqrt((ffa[i].x - ffa[j].x) ** 2 + (ffa[i].z - ffa[j].z) ** 2);
      assert.ok(d > 4 || Math.abs(ffa[i].y - ffa[j].y) > 2, `ffa[${i}] and ffa[${j}] are ${d.toFixed(1)} m apart`);
    }
  }
});

test('the dock trucks leave a landing between their rear and the loading door (CRITIQUE 12.4)', () => {
  // The west/east loading doors are 4 m openings centred at plan x = ±15 in the wall at z = 15
  // (face z = 15.0); a truck backed across one must leave at least a hull-width of room to step out.
  const doorFace = planToWorld(0, 15)[1]; // the wall stands on z = 15.1 plan, 0.2 m thick: face at 15 (world = plan here)
  const truckX = Math.abs(planToWorld(-14.2, 0)[0]);
  const trucks = def.props.filter((p) => p.type === 'cargo_truck' && Math.abs(Math.abs(p.x) - truckX) < 0.1 && p.z > 5 && p.z < doorFace);
  assert.equal(trucks.length, 2, 'one dock truck per half');
  for (const p of trucks) {
    const rear = p.z + PROPS[p.type].size[2] / 2; // yaw 0: the 7.6 m length runs along z, rear to the door
    assert.ok(doorFace - rear >= 1, `truck at (${p.x}, ${p.z}): rear ${rear.toFixed(2)} leaves ${(doorFace - rear).toFixed(2)} m to the door face`);
  }
});

test('budgets: solids <= 1900, props <= 450, lights <= 16', () => {
  assert.ok(def.solids.length <= 1900, `solids ${def.solids.length}`);
  assert.ok(def.props.length <= 450, `props ${def.props.length}`);
  assert.ok(def.lights.length <= MAP_MAX_LIGHTS, `lights ${def.lights.length}`);
  assert.ok(def.decals.length >= 300, 'the set is dressed');
  assert.ok(def.cinematic.length >= 4);
});

test('every spawn can walk to every other spawn and back', () => {
  const r = spawnReachability(def);
  assert.deepEqual(r.unplaced, []);
  assert.deepEqual(r.unreachable, []);
  assert.equal(r.ok, true);
  assert.equal(r.spawns.length, 50);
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
    for (const s of def.spawns[key]) assert.ok(z.some((q) => s.x >= q.min[0] && s.x <= q.max[0] && s.z >= q.min[1] && s.z <= q.max[1]));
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
          // Not a problem where the shared patch is buried in a third solid or rests on the ground.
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
  // Player clips are invisible movement volumes: they may cut through anything, and hold nothing up.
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
    if (!PROPS[p.type].collide) return; // wall-hung and roof-top dressing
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
          // Thin overlays on a floor are fine; anything a body would walk through is not.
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
    assert.ok(DECAL_KINDS.includes(d.kind));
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

test('every interior has a light, and the water lies beyond the quay edge only', () => {
  const lit = (px0, pz0, px1, pz1, y0, y1) => { const [x0, z0, x1, z1] = rect(px0, pz0, px1, pz1); return def.lights.some((l) => l.pos[0] >= x0 && l.pos[0] <= x1 && l.pos[2] >= z0 && l.pos[2] <= z1 && l.pos[1] >= y0 && l.pos[1] <= y1); };
  assert.ok(lit(-7, -17, 7, -8.5, 0, 3.2), 'office ground floor');
  assert.ok(lit(-7, -17, 7, -8.5, 3.2, 6.4), 'office first floor');
  assert.ok(lit(-27, 18.5, 27, 35, 3.2, 9), 'warehouse hall');
  assert.ok(lit(-22, 15, 0, 18.5, 0, 3.2) && lit(0, 15, 22, 18.5, 0, 3.2), 'under the gallery');
  assert.ok(def.water && def.water.max[1] <= def.bounds.min[2] && def.water.y < 0);
  for (const l of def.lights) assert.ok(l.intensity > 0 && l.range > 0);
});
