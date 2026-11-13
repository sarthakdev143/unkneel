// Sandhaven: build quality that a plan view cannot show. Nothing coplanar, no
// floating dressing, props and decals sit on real surfaces, spawns are blind to
// each other and to the lanes, sight lines are capped, interiors are lit.
// Pure geometry on the MapDef (no shared/sim), so nothing here skips.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build, planToWorld } from '../shared/maps/sandhaven.js';
import { SOLID, MOVE } from '../shared/constants.js';
import { PROPS } from '../shared/props.js';

const def = build();
const S = def.solids;
const visible = S.filter((s) => (s.flags & SOLID.NO_RENDER) === 0);
const show = (s) => `${s.kind}/${s.surface} [${s.min}]..[${s.max}]`;
const inside = (t, p, e = 0) => p[0] > t.min[0] - e && p[0] < t.max[0] + e && p[1] > t.min[1] - e && p[1] < t.max[1] + e && p[2] > t.min[2] - e && p[2] < t.max[2] + e;

test('sandhaven: no two visible faces are coplanar and overlapping', () => {
  const found = [];
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    for (const side of ['min', 'max']) {
      const planes = new Map();
      for (const s of visible) {
        const k = Math.round(s[side][axis] * 1000);
        if (!planes.has(k)) planes.set(k, []);
        planes.get(k).push(s);
      }
      for (const list of planes.values()) {
        for (let a = 0; a < list.length; a++) {
          for (let c = a + 1; c < list.length; c++) {
            const p = list[a];
            const q = list[c];
            const u0 = Math.max(p.min[u], q.min[u]);
            const u1 = Math.min(p.max[u], q.max[u]);
            const v0 = Math.max(p.min[v], q.min[v]);
            const v1 = Math.min(p.max[v], q.max[v]);
            if (u1 - u0 <= 0.004 || v1 - v0 <= 0.004) continue;
            // A shared patch that lies inside a third solid is never drawn.
            const pt = [0, 0, 0];
            pt[axis] = p[side][axis] + (side === 'max' ? 0.002 : -0.002);
            pt[u] = (u0 + u1) / 2 + 0.0013;
            pt[v] = (v0 + v1) / 2 + 0.0017;
            if (!visible.some((t) => inside(t, pt))) found.push(`${'xyz'[axis]} ${side} ${p[side][axis]}: ${show(p)} <> ${show(q)}`);
          }
        }
      }
    }
  }
  assert.deepEqual(found, []);
});

test('sandhaven: every piece of trim touches the building it dresses', () => {
  const loose = [];
  for (const s of visible) {
    if (s.kind !== 'trim') continue;
    const touches = visible.some((t) => t !== s && [0, 1, 2].every((a) => s.min[a] <= t.max[a] + 1e-4 && s.max[a] >= t.min[a] - 1e-4));
    if (!touches) loose.push(show(s));
  }
  assert.deepEqual(loose, []);
});

test('sandhaven: thin wall panels are fully backed by their wall (no overhang over openings or edges)', () => {
  const bad = [];
  const structure = visible.filter((s) => s.kind !== 'trim');
  for (const s of visible) {
    if (s.kind !== 'trim') continue;
    const d = [s.max[0] - s.min[0], s.max[1] - s.min[1], s.max[2] - s.min[2]];
    for (const axis of [0, 2]) {
      const other = axis === 0 ? 2 : 0;
      if (d[axis] > 0.1 || d[other] < 0.3 || d[1] <= 0.2) continue;
      const misses = (side) => {
        let n = 0;
        for (let a = 0; a < 5; a++) {
          for (let c = 0; c < 3; c++) {
            const pt = [0, s.min[1] + (d[1] * (c + 0.5)) / 3, 0];
            pt[axis] = side === 'min' ? s.min[axis] - 0.01 : s.max[axis] + 0.01;
            pt[other] = s.min[other] + (d[other] * (a + 0.5)) / 5;
            if (!structure.some((t) => inside(t, pt, 1e-6))) n++;
          }
        }
        return n;
      };
      if (Math.min(misses('min'), misses('max')) > 0) bad.push(show(s));
      break;
    }
  }
  assert.deepEqual(bad, []);
});

test('sandhaven: props stand on a surface and are not sunk into walls or each other', () => {
  const authored = S.slice(0, def.worldSolidCount).filter((s) => (s.flags & SOLID.PLAYER_PASS) === 0 && s.kind !== 'barrier');
  // Player clips are invisible movement volumes: they may cut through ceilings and each other.
  const propSolids = S.slice(def.worldSolidCount).filter((s) => (s.flags & SOLID.CLIP) === 0);
  const overlap = (p, q, e) => [0, 1, 2].every((a) => Math.min(p.max[a], q.max[a]) - Math.max(p.min[a], q.min[a]) > e[a]);
  const problems = [];
  for (const ps of propSolids) {
    const inst = def.props[ps.prop];
    for (const t of authored) if (overlap(ps, t, [0.02, 0.04, 0.02])) problems.push(`${inst.type} at ${inst.x}, ${inst.y}, ${inst.z} is inside ${show(t)}`);
  }
  for (let a = 0; a < propSolids.length; a++) {
    for (let c = a + 1; c < propSolids.length; c++) {
      if (propSolids[a].prop === propSolids[c].prop || !overlap(propSolids[a], propSolids[c], [0.02, 0.02, 0.02])) continue;
      const A = def.props[propSolids[a].prop];
      const B = def.props[propSolids[c].prop];
      problems.push(`${A.type} at ${A.x}, ${A.z} overlaps ${B.type} at ${B.x}, ${B.z}`);
    }
  }
  const hung = new Set(['awning', 'clothesline', 'pipe_run']); // fixed to a wall or a line, not standing
  const sunk = new Set(['bush']); // planted a little into the soil of a planter
  const surfaces = S.filter((s) => (s.flags & SOLID.NO_RENDER) === 0 || s.kind === 'prop');
  def.props.forEach((p, i) => {
    assert.ok(PROPS[p.type], `prop ${i}: ${p.type}`);
    if (hung.has(p.type) || sunk.has(p.type)) return;
    const stands = surfaces.some((t) => t.prop !== i && p.x >= t.min[0] - 0.01 && p.x <= t.max[0] + 0.01 && p.z >= t.min[2] - 0.01 && p.z <= t.max[2] + 0.01 && Math.abs(t.max[1] - p.y) < 0.011);
    if (!stands) problems.push(`${p.type} at ${p.x}, ${p.y}, ${p.z} hangs in the air`);
  });
  assert.deepEqual(problems, []);
});

test('sandhaven: every decal lies on a visible face, and every sign has its lettering', () => {
  const problems = [];
  def.decals.forEach((d, i) => {
    const n = d.normal;
    const axis = Math.abs(n[0]) > 0.5 ? 0 : Math.abs(n[1]) > 0.5 ? 1 : 2;
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const onFace = visible.some((t) => Math.abs((n[axis] > 0 ? t.max[axis] : t.min[axis]) - d.pos[axis]) < 0.002 && d.pos[u] >= t.min[u] && d.pos[u] <= t.max[u] && d.pos[v] >= t.min[v] && d.pos[v] <= t.max[v]);
    const front = [d.pos[0] + n[0] * 0.012, d.pos[1] + n[1] * 0.012, d.pos[2] + n[2] * 0.012];
    if (!onFace) problems.push(`decal ${i} ${d.kind} at ${d.pos} is not on a face`);
    else if (visible.some((t) => inside(t, front))) problems.push(`decal ${i} ${d.kind} at ${d.pos} is buried`);
    if ((d.kind === 'stencil_text' || d.kind === 'poster') && !/^[A-Z0-9][A-Z0-9 ]+$/.test(d.text)) problems.push(`decal ${i} ${d.kind}: lettering "${d.text}"`);
    assert.ok(d.size[0] > 0.1 && d.size[1] > 0.1 && d.opacity > 0 && d.opacity <= 1);
  });
  for (const p of def.props) if (p.type === 'sign_board' && !/^[A-Z0-9][A-Z0-9 ]+$/.test(p.text)) problems.push(`sign_board at ${p.x}, ${p.z}: lettering "${p.text}"`);
  assert.deepEqual(problems, []);
});

test('sandhaven: decals do not hang over openings, edges or trim; wall panels do not clash', () => {
  const problems = [];
  def.decals.forEach((d, i) => {
    if (d.kind === 'sand_drift' || d.kind === 'grime') return; // soft-edged, meant to run into corners
    const n = d.normal;
    const axis = Math.abs(n[0]) > 0.5 ? 0 : Math.abs(n[1]) > 0.5 ? 1 : 2;
    const ua = axis === 1 ? 0 : axis === 0 ? 2 : 0;
    const va = axis === 1 ? 2 : 1;
    const turned = Math.abs(d.rot) > 0.01;
    const w = turned ? Math.min(d.size[0], d.size[1]) : d.size[0];
    const h = turned ? Math.min(d.size[0], d.size[1]) : d.size[1];
    let ok = 0;
    for (let a = 0; a < 5; a++) {
      for (let c = 0; c < 5; c++) {
        const p = d.pos.slice();
        p[ua] += ((a + 0.5) / 5 - 0.5) * w * 0.9;
        p[va] += ((c + 0.5) / 5 - 0.5) * h * 0.9;
        const back = p.slice();
        back[axis] -= n[axis] * 0.01;
        const front = p.slice();
        front[axis] += n[axis] * 0.012;
        if (visible.some((t) => inside(t, back, 1e-6)) && !visible.some((t) => inside(t, front))) ok++;
      }
    }
    if (ok < 20) problems.push(`decal ${i} ${d.kind} "${d.text}" at ${d.pos}: ${ok * 4}% on its surface`);
  });
  const panels = visible.filter((s) => s.kind === 'trim' && Math.min(s.max[0] - s.min[0], s.max[2] - s.min[2]) <= 0.32);
  const contains = (o, i) => [0, 1, 2].filter((k) => o.max[k] - o.min[k] > 0.33).every((k) => o.min[k] <= i.min[k] + 1e-6 && o.max[k] >= i.max[k] - 1e-6);
  const plinth = (s) => s.min[1] === 0 && Math.abs(s.max[1] - 0.45) < 1e-6;
  for (let a = 0; a < panels.length; a++) {
    for (let c = a + 1; c < panels.length; c++) {
      const p = panels[a];
      const q = panels[c];
      if (![0, 1, 2].every((k) => Math.min(p.max[k], q.max[k]) - Math.max(p.min[k], q.min[k]) > 0.005)) continue;
      // A leaf in its surround, a door leaf folded back over the plinth: meant. Anything else is an accident.
      if (contains(p, q) || contains(q, p) || plinth(p) || plinth(q)) continue;
      problems.push(`panels clash: ${show(p)} <> ${show(q)}`);
    }
  }
  assert.deepEqual(problems, []);
});

// ---- sight: a 0.2 m occupancy grid of everything that stops a bullet at standing eye height ----
const b = def.bounds;
const CELL = 0.2;
const nx = Math.ceil((b.max[0] - b.min[0]) / CELL);
const nz = Math.ceil((b.max[2] - b.min[2]) / CELL);
const occ = new Uint8Array(nx * nz);
for (const s of S) {
  if ((s.flags & SOLID.BULLET_PASS) !== 0) continue;
  if (!(s.min[1] < MOVE.EYE_STAND - 0.17 && s.max[1] >= MOVE.EYE_STAND + 0.1)) continue;
  const x0 = Math.max(0, Math.floor((s.min[0] - b.min[0]) / CELL));
  const x1 = Math.min(nx - 1, Math.ceil((s.max[0] - b.min[0]) / CELL) - 1);
  const z0 = Math.max(0, Math.floor((s.min[2] - b.min[2]) / CELL));
  const z1 = Math.min(nz - 1, Math.ceil((s.max[2] - b.min[2]) / CELL) - 1);
  for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) occ[ix + iz * nx] = 1;
}
const blocked = (x, z) => {
  const ix = Math.floor((x - b.min[0]) / CELL);
  const iz = Math.floor((z - b.min[2]) / CELL);
  return ix < 0 || iz < 0 || ix >= nx || iz >= nz || occ[ix + iz * nx] === 1;
};
/** Free distance from (x, z) along the unit direction (dx, dz). */
function ray(x, z, dx, dz, max = 130) {
  let d = 0;
  while (d < max) {
    d += 0.1;
    if (blocked(x + dx * d, z + dz * d)) return d - 0.1;
  }
  return max;
}
const sees = (ax, az, bx, bz) => {
  const len = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
  return ray(ax, az, (bx - ax) / len, (bz - az) / len, len + 1) >= len - 0.25;
};
// the yard walls stand at |x| = 32.25 in the plan; the built map is opened up (MapBuilder.stretch)
const YARD_X = planToWorld(32, 0)[0];
/** A plan point [x, z] in the built map. */
const W2 = (x, z) => planToWorld(x, z);

test('sandhaven: no team spawn sees an enemy spawn or looks down a lane', () => {
  for (const a of def.spawns.alpha) for (const e of def.spawns.bravo) assert.ok(!sees(a.x, a.z, e.x, e.z), `alpha ${a.x}, ${a.z} sees bravo ${e.x}, ${e.z}`);
  // Lane probes: the square, the well court, the street axis, the alleys, the courtyards.
  const probes = [];
  for (let px = -27; px <= 27; px += 1.5) {
    for (const pz of [-28, -24.5, -10.5, -6, -1, 4, 9.5, 18.2, 21, 24, 30]) {
      const [x, z] = W2(px, pz);
      if (!blocked(x, z)) probes.push([x, z, px]);
    }
  }
  for (const team of ['alpha', 'bravo']) {
    for (const s of def.spawns[team]) {
      // A spawning player sees only the first stretch of the approach past the own yard wall: the
      // part of each ray beyond the wall line. (The plan allowed about 25 m; the opened-up town adds
      // up to 6 m of wider street to the same lines, hence 32 m.)
      let far = 0;
      for (let i = 0; i < 720; i++) {
        const a = (i / 720) * 2 * Math.PI;
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        if (dx * s.x >= 0) continue; // only rays heading into the town
        const d = ray(s.x, s.z, dx, dz);
        if (Math.abs(s.x + dx * d) >= YARD_X) continue;
        const past = d - (Math.abs(s.x) - YARD_X) / Math.abs(dx);
        if (past > far) far = past;
      }
      assert.ok(far <= 32, `${team} spawn ${s.x}, ${s.z} sees ${far.toFixed(1)} m past its yard wall`);
      const seen = probes.filter(([x, z, px]) => Math.abs(px) < 26 && sees(s.x, s.z, x, z));
      assert.ok(seen.length <= 2, `${team} spawn ${s.x}, ${s.z} sees lane points ${JSON.stringify(seen.slice(0, 4))}`);
    }
  }
});

test('sandhaven: no eye-level sight line through the town is longer than 72 m', () => {
  // Rays both ways from a 1.5 m lattice of free points outside the yards, 72 directions.
  let longest = 0;
  let where = '';
  for (let z = b.min[2] + 0.75; z < b.max[2]; z += 1.5) {
    for (let x = -YARD_X + 0.75; x < YARD_X; x += 1.5) {
      if (blocked(x, z)) continue;
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * Math.PI;
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        // Only the part of the line that lies between the two yard walls counts.
        const f = Math.min(ray(x, z, dx, dz), dx > 1e-6 ? (YARD_X - x) / dx : dx < -1e-6 ? (-YARD_X - x) / dx : 130);
        const r = Math.min(ray(x, z, -dx, -dz), dx > 1e-6 ? (x + YARD_X) / dx : dx < -1e-6 ? (x - YARD_X) / -dx : 130);
        if (f + r > longest) {
          longest = f + r;
          where = `through ${x}, ${z} at ${Math.round((a * 180) / Math.PI)} deg`;
        }
      }
    }
  }
  // The plan capped this at 56 m; the market square was opened up 14 m wide and 12 m deep
  // (playtest: "still congested"), which lengthens the diagonals across it. 72 m keeps the
  // longest of them within the range of the longest lanes of the genre.
  assert.ok(longest <= 72, `longest sight line ${longest.toFixed(1)} m ${where}`);
  assert.ok(longest >= 35, 'the square should still offer a long shot');
});

test('sandhaven: every enterable interior has a light, the dressing is dense', () => {
  // [name, x0, z0, x1, z1, floor y] of the west rooms; the east rooms are their mirror.
  const rooms = [['alley house', -29.5, -26.5, -18, -13, 0], ['tea room', -14.5, -23, -3.5, -13, 0], ['upstairs', -14.5, -19, -3.5, -13, 3.2], ['guard room', -26, -7, -18, 5, 0], ['watch room', -26, -7, -18, 5, 3.2], ['side hall', -15, 11, -5, 17, 0]];
  for (const [name, px0, pz0, px1, pz1, y] of rooms) {
    const [x0, z0] = W2(px0, pz0);
    const [x1, z1] = W2(px1, pz1);
    for (const sx of [1, -1]) {
      const lit = def.lights.some((l) => l.pos[0] * sx > x0 && l.pos[0] * sx < x1 && l.pos[2] > z0 && l.pos[2] < z1 && l.pos[1] > y + 2 && l.pos[1] < y + 3.2);
      assert.ok(lit, `${sx > 0 ? 'west' : 'east'} ${name} has no light`);
    }
  }
  const [, hz0] = W2(0, 11);
  const [, hz1] = W2(0, 15.5);
  assert.ok(def.lights.some((l) => Math.abs(l.pos[0]) < 5 && l.pos[2] > hz0 && l.pos[2] < hz1), 'middle hall has no light');
  assert.ok(def.props.length >= 300, `only ${def.props.length} props`);
  assert.ok(def.decals.length >= 300, `only ${def.decals.length} decals`);
  assert.ok(def.cables.length >= 20, `only ${def.cables.length} cables`);
  assert.ok(S.filter((s) => s.kind === 'trim').length >= 500, 'facade trim is missing');
  const kinds = new Set(def.props.map((p) => p.type));
  for (const type of ['market_stall', 'fountain', 'awning', 'clothesline', 'pickup', 'sedan', 'cargo_truck', 'rubble_pile', 'palm_tree', 'sack_pile', 'crate_wood_m']) assert.ok(kinds.has(type), `no ${type} on the map`);
  assert.equal(def.lighting.ambience, 'desert');
  assert.equal(def.lighting.backdrop, 'desert');
  assert.ok(def.lighting.sunDir[1] > 0.8, 'late-morning sun should stand high');
});
