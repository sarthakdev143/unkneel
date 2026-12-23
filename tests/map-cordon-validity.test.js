// Cordon, the hard gates of CONTRACT 5.6 / 12: the map validates, stays inside
// its budgets, every spawn can reach every other one, and the data is clean
// (no z-fighting faces, no props pushed into each other or floating, no ghost
// geometry in a walkway, no walkable gap under 1.0 m, zones that tile the map,
// a light in every interior).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from '../shared/maps/cordon.js';
import { validateMap, computeMapHash } from '../shared/maps/builder.js';
import { spawnReachability, buildReachGrid } from '../shared/maps/reach.js';
import { loadMap, getMapMeta } from '../shared/maps/index.js';
import { PROPS } from '../shared/props.js';
import { SOLID, MAP_MAX_LIGHTS, MOVE } from '../shared/constants.js';

const def = build();
const world = def.solids.slice(0, def.worldSolidCount);
const f = (v) => Math.round(v * 1000) / 1000;
const box = (s) => `[${s.min.map(f)}]..[${s.max.map(f)}]`;
const tag = (s) => (s.prop >= 0 ? `prop:${def.props[s.prop].type}` : `${s.kind}/${s.surface}`);
const grid = buildReachGrid(def);
const s0 = def.spawns.alpha[0];
const reach = grid.flood(grid.nodeAt(s0.x, s0.y, s0.z));

test('cordon builds, validates and is registered under its catalogue entry', async () => {
  assert.deepEqual(validateMap(def), []);
  assert.equal(def.id, 'cordon');
  assert.equal(def.name, 'Cordon');
  const meta = getMapMeta('cordon');
  // Signed off by the owner (2026-12-06): it is in the rotation and the lobby offers it.
  assert.equal(meta.devOnly, false);
  assert.equal(def.blurb, meta.blurb);
  assert.match(def.blurb, /city/i);
  const loaded = await loadMap('cordon');
  assert.equal(loaded.hash, def.hash);
});

test('an overcast, cold morning: low sun, high sky fill, cool grey haze, a desaturated cool grade, the city backdrop', () => {
  const l = def.lighting;
  assert.equal(l.backdrop, 'city');
  assert.equal(l.ambience, 'harbour');
  assert.match(l.timeOfDay, /overcast/);
  // A softer sun than the clear maps' 4.2, but firstmin-2 keeps the sky's fill under 0.36 of it (tests/engine-render).
  assert.ok(l.sunIntensity < 4, `sun ${l.sunIntensity}`);
  // 45 degrees up at most (2026-11-30: lower, the lanes' floors and the sunny side's lower floors stayed in shadow).
  assert.ok(l.sunDir[1] > 0.2 && l.sunDir[1] < 0.75, 'a morning sun, neither noon nor dusk');
  assert.ok(Math.abs(l.sunDir[0]) < 0.15, 'from the south: neither gate looks into it');
  assert.ok(l.ambientIntensity >= 1.2, 'the sky does most of the lighting');
  assert.ok(l.fogDensity >= 0.004 && l.fogDensity <= 0.008, `fog ${l.fogDensity}`);
  const [r, g, b] = [(l.fogColor >> 16) & 255, (l.fogColor >> 8) & 255, l.fogColor & 255];
  assert.ok(b >= r && Math.max(r, g, b) - Math.min(r, g, b) < 24, 'a cool grey haze');
  assert.ok(l.grade.saturation <= 0.9 && l.grade.saturation >= 0.75, 'desaturated');
  assert.ok(l.grade.temperature < 0, 'cool');
});

test('the shop windows are registered openings, clipped and framed (CRITIQUE 3.3 residual)', () => {
  // The corner shop's three panes are void+clip cuts, not wall openings: shapes.js never sees
  // them, so without an explicit registration worldTrim draws no bars round them and they read
  // as open holes a body cannot fit. The registration is what the bars loop keys off.
  // DS325: the two laundromat shopfronts are also clipped windows, so the pane pin keys off
  // position (the three DS237 panes at z = -22.85 / -12.15), not kind+clip alone.
  const panes = def.openings.filter((o) => o.kind === 'window' && o.clip && (Math.abs(o.z + 22.85) < 0.01 || Math.abs(o.z + 12.15) < 0.01));
  assert.equal(panes.length, 3, `shop panes registered (${panes.length})`);
  for (const o of panes) {
    assert.ok(o.frame, `pane at (${o.x},${o.z}) carries a frame surface`);
    assert.ok(o.width > 0 && o.height > 0, `pane at (${o.x},${o.z}) has size`);
  }
  const at = (x, z) => panes.some((o) => Math.abs(o.x - x) < 0.01 && Math.abs(o.z - z) < 0.01);
  assert.ok(at(-6, -22.85), 'alley-side pane registered');
  assert.ok(at(-4.5, -12.15) && at(4.5, -12.15), 'street-side panes registered');
});

test('the facade door fronts are registered openings (CRITIQUE 3.24 residual)', () => {
  // The facade() fronts are carve voids behind non-colliding kit props; shapes.js never sees
  // them, so without registration the openings census undercounts Cordon's real doors (the
  // §3.24/DS313 blindness). Tag is the exception: it overlays the corner shop's DS237 pane.
  const doors = def.openings.filter((o) => o.kind === 'door');
  assert.equal(doors.length, 3, `door fronts registered (${doors.length}): glass door + two mirrored kit_door`);
  for (const o of doors) {
    assert.ok(o.frame, `door at (${o.x},${o.z}) carries a frame surface`);
    assert.ok(o.width >= 1.0 && o.height >= 2.0, `door at (${o.x},${o.z}) admits a body (${o.width} x ${o.height})`);
    assert.equal(o.clip, false, `door at (${o.x},${o.z}) is passable, not clipped`);
  }
  const at = (x, z) => doors.some((o) => Math.abs(o.x - x) < 0.01 && Math.abs(o.z - z) < 0.01);
  assert.ok(at(0, -12.15), 'corner-shop glass door registered');
  assert.ok(at(-21.4, -22.85) && at(21.4, -22.85), 'stair-hall kit_door fronts registered (mirrored pair)');
  const shopfronts = def.openings.filter((o) => o.kind === 'window' && o.clip && Math.abs(o.z - 6.15) < 0.01);
  assert.equal(shopfronts.length, 2, `laundromat shopfronts registered (${shopfronts.length})`);
  for (const o of shopfronts) assert.ok(o.width > 0 && o.height > 0, `shopfront at (${o.x},${o.z}) has size`);
});

test('the map is 92 x 72 m and the file is final and deterministic', () => {
  const b = def.bounds;
  assert.equal(b.max[0] - b.min[0], 92);
  assert.equal(b.max[2] - b.min[2], 72);
  assert.equal(b.min[0], -b.max[0], 'centred on the mirror line');
  // Kept as a pin: placeholder words are comment hygiene with no runtime trace. The
  // engine-maths ban (CONTRACT 5.6) is censused over every map in tests/shared-determinism,
  // and determinism itself is pinned by the build-twice test below.
  const source = readFileSync(new URL('../shared/maps/cordon.js', import.meta.url), 'utf8');
  assert.ok(!/\bTODO\b|\bFIXME\b|lorem/i.test(source), 'no placeholder text');
});

test('building twice gives the very same map (deterministic, side-effect free)', () => {
  const again = build();
  assert.equal(again.hash, def.hash);
  assert.equal(computeMapHash(again), def.hash);
  assert.equal(JSON.stringify(again), JSON.stringify(def));
});

test('spawn counts: 10 per team, 21 FFA, mirrored east / west', () => {
  assert.equal(def.spawns.alpha.length, 10);
  assert.equal(def.spawns.bravo.length, 10);
  assert.equal(def.spawns.ffa.length, 21);
  def.spawns.alpha.forEach((a, i) => {
    const c = def.spawns.bravo[i];
    assert.ok(a.x < -39 && c.x > 39, 'teams start in their own gate');
    assert.equal(c.x, -a.x);
    assert.equal(c.z, a.z);
    assert.equal(c.y, a.y);
  });
  const ffa = def.spawns.ffa;
  for (let i = 0; i < ffa.length; i++) {
    for (let j = i + 1; j < ffa.length; j++) {
      const d = Math.sqrt((ffa[i].x - ffa[j].x) ** 2 + (ffa[i].z - ffa[j].z) ** 2);
      assert.ok(d > 4 || Math.abs(ffa[i].y - ffa[j].y) > 2, `ffa[${i}] and ffa[${j}] are ${d.toFixed(1)} m apart`);
    }
  }
});

// Props: the facade and street dressing (2026-11-30) is several hundred instances of a few dozen kit
// props, drawn instanced; what bounds it is the triangle and draw-call budget (tests/environment-budget).
test('budgets: solids <= 1900, props <= 700, lights <= 16', () => {
  assert.ok(def.solids.length <= 1900, `solids ${def.solids.length}`);
  assert.ok(def.props.length <= 700, `props ${def.props.length}`);
  assert.ok(def.lights.length <= MAP_MAX_LIGHTS, `lights ${def.lights.length}`);
  assert.ok(def.cinematic.length >= 4);
  assert.ok(def.props.length >= 150, `only ${def.props.length} props: the facades are dressed`);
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
  for (const name of ['WEST GATE', 'EAST GATE', 'SHUTTER ALLEY', 'CORNER SHOP', 'CHECKPOINT', 'COURTYARD']) {
    assert.ok(z.some((q) => q.name === name), name);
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
  assert.deepEqual(found.slice(0, 10), [], `${found.length} coplanar faces`);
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

test('every walkable gap is at least 1.0 m: nothing a player squeezes through or sticks in', () => {
  const blockers = def.solids.filter((s) => (s.flags & SOLID.PLAYER_PASS) === 0 && !['floor', 'roof', 'barrier', 'step'].includes(s.kind));
  const narrow = [];
  for (let i = 0; i < blockers.length; i++) {
    const A = blockers[i];
    for (let j = i + 1; j < blockers.length; j++) {
      const B = blockers[j];
      if (A.prop >= 0 && A.prop === B.prop) continue;
      for (const ax of [0, 2]) {
        const gap = Math.max(B.min[ax] - A.max[ax], A.min[ax] - B.max[ax]);
        if (!(gap >= MOVE.HULL_HALF * 2 - 1e-6 && gap < 1.0 - 1e-6)) continue;
        const ox = ax === 0 ? 2 : 0;
        const lo = Math.max(A.min[ox], B.min[ox]);
        const hi = Math.min(A.max[ox], B.max[ox]);
        if (hi - lo < 0.8) continue;
        const ylo = Math.max(A.min[1], B.min[1]);
        const yhi = Math.min(A.max[1], B.max[1]);
        if (yhi - ylo < 0.3) continue;
        const mid = B.min[ax] >= A.max[ax] ? (A.max[ax] + B.min[ax]) / 2 : (B.max[ax] + A.min[ax]) / 2;
        const p = ax === 0 ? [mid, (lo + hi) / 2] : [(lo + hi) / 2, mid];
        const n = grid.nodeAt(p[0], ylo, p[1], 0.8);
        if (n < 0 || !reach[n]) continue;
        narrow.push(`${gap.toFixed(2)} m at ${p[0].toFixed(1)}, ${f(ylo)}, ${p[1].toFixed(1)}: ${tag(A)} / ${tag(B)}`);
      }
    }
  }
  assert.deepEqual(narrow.slice(0, 8), [], `${narrow.length} narrow gaps`);
});

test('every interior has a light, and the map stays within the light budget', () => {
  const lit = (x0, z0, x1, z1, y0, y1) => def.lights.some((l) => l.pos[0] >= x0 && l.pos[0] <= x1 && l.pos[2] >= z0 && l.pos[2] <= z1 && l.pos[1] >= y0 && l.pos[1] <= y1);
  for (const s of [1, -1]) {
    const box2 = (x0, x1) => (s > 0 ? [x0, x1] : [-x1, -x0]);
    const [p0, p1] = box2(-27, -24);
    assert.ok(lit(p0, -23, p1, -12, 2, 3.6), `garage pass ${s}`);
    const [h0, h1] = box2(-22.2, -14.2);
    assert.ok(lit(h0, -22.7, h1, -21.3, 3.2, 5.8), `stair hall ${s}`);
    const [w0, w1] = box2(-21.7, -11.3);
    assert.ok(lit(w0, 6.3, w1, 15.7, 1.5, 2.95), `laundromat ${s}`);
    const [c0, c1] = box2(-13, -4.3);
    assert.ok(lit(c0, 6.3, c1, 11.7, 4.5, 6.0), `clinic ${s}`);
  }
  assert.ok(lit(-6.7, -22.7, 6.7, -12.3, 2, 3.6), 'corner shop');
  assert.ok(lit(-3, 6, 3, 16, 2, 4.2), 'arch');
  assert.ok(def.lights.length >= 10 && def.lights.length <= MAP_MAX_LIGHTS, `lights ${def.lights.length}`);
  for (const l of def.lights) assert.ok(l.intensity > 0 && l.range > 0);
  assert.ok(def.lighting.interiorAmbient > 0.05 && def.lighting.interiorAmbient < 1, 'baked interior fill');
});
