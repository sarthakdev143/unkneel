// Bluestone, the level design of its brief measured on the data (maps brief and spike, 2026-11-30):
// three tiers joined both ways, kerbs on every lip low enough that a downed player shoots down
// over them (and a clip so nobody walks off), the three RISE cover heights, no open line longer than
// about 60 m, spawns that see nothing of the lanes, and nothing perched where a player cannot get down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, T0, T1, T2, KERB, KERB_T, RIM_Z, BENCH1_Z, BENCH2_Z, STRIP_X, CRANE_X, CRANE_Y, SURFACES_USED } from '../shared/maps/bluestone.js';
import { PROPS } from '../shared/props.js';
import { SURFACES } from '../shared/materials.js';
import { buildReachGrid } from '../shared/maps/reach.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { SOLID, RAY, MOVE } from '../shared/constants.js';

const def = build();
const grid = buildReachGrid(def);
const EYE = MOVE.EYE_STAND;
const KNEEL = MOVE.EYE_CROUCH;
const sim = simStatus();
const needWorld = sim.world ? false : `shared/sim/world.js is a placeholder (${sim.placeholders.join(', ')})`;
const world = sim.world ? createWorld(def) : null;

const root = grid.nodeAt(def.spawns.alpha[0].x, def.spawns.alpha[0].y, def.spawns.alpha[0].z);
const reach = grid.flood(root);
const back = grid.flood(root, true);
const nodeOf = (p) => grid.nodeAt(p[0], p[1], p[2], 0.6);
const pos = [0, 0, 0];
const isClip = (s) => (s.flags & SOLID.CLIP) !== 0;
/** The top of the column a solid stands in: the blocks laid on it, course on course (a cut-block stack). */
const columnTop = (s) => {
  let top = s.max[1];
  for (let grew = true; grew; ) {
    grew = false;
    for (const q of def.solids) {
      if (q.kind !== 'block' || q.prop >= 0 || isClip(q) || Math.abs(q.min[1] - top) > 1e-6) continue;
      if (q.min[0] < s.max[0] - 1e-3 && q.max[0] > s.min[0] + 1e-3 && q.min[2] < s.max[2] - 1e-3 && q.max[2] > s.min[2] + 1e-3) {
        top = q.max[1];
        grew = true;
      }
    }
  }
  return top;
};
const kerbs = def.solids.filter((s) => s.kind === 'block' && s.prop < 0 && Math.abs(s.max[1] - s.min[1] - KERB) < 1e-6);

/** The lips: where a tier's floor ends over a drop. `up` is the side the high floor is on. */
const LIPS = [
  { name: 'rim', axis: 'z', at: RIM_Z, up: -1, y: T2, drop: T2, span: [-40, 40] },
  { name: 'bench 1', axis: 'z', at: BENCH1_Z, up: 1, y: T1, drop: T1, span: [-40, 40] },
  { name: 'bench 2', axis: 'z', at: BENCH2_Z, up: 1, y: T2, drop: T2 - T1, span: [-40, 40] },
  { name: 'crusher roof south', axis: 'z', at: -6, up: -1, y: T2, drop: T2, span: [-8, 8] },
  { name: 'crusher roof north', axis: 'z', at: -20, up: 1, y: T2, drop: T2, span: [-8, 8] },
  { name: 'crusher roof west', axis: 'x', at: -8, up: 1, y: T2, drop: T2, span: [-20, -6] },
  { name: 'crusher roof east', axis: 'x', at: 8, up: -1, y: T2, drop: T2, span: [-20, -6] },
];
/** Distance from a plan point to a lip line, on its high side (negative on the low side or past its ends). */
function behind(lip, x, z) {
  const along = lip.axis === 'z' ? x : z;
  const across = lip.axis === 'z' ? z : x;
  if (along < lip.span[0] || along > lip.span[1]) return -1;
  return (across - lip.at) * lip.up;
}

test('three tiers: the pit at 0, bench 1 and the strips at 3.2, the rim and bench 2 at 6.4; every place is reached both ways', () => {
  const spots = {
    'west strip': [-47, T1, 0],
    'rim west': [-30, T2, -30],
    'rim centre': [0, T2, -28],
    'gantry': [0, T2, -23],
    'pit west': [-32, T0, -6],
    'pit centre': [-16, T0, -12],
    'crusher hall': [-5, T0, -13],
    'crusher deck': [-5, T1, -17],
    'crusher roof': [-5, T2, -18],
    'bench 1 west': [-34, T1, 14],
    'centre stairs landing': [0, T1, 7.2],
    'bench 2 west': [-31, T2, 19.5],
    'bench 2 centre': [0, T2, 18.6],
  };
  for (const [name, p] of Object.entries(spots)) {
    for (const x of [p[0], -p[0]]) {
      const n = nodeOf([x, p[1], p[2]]);
      assert.ok(n >= 0, `${name} (${x}) has nothing to stand on`);
      assert.ok(reach[n] === 1, `${name} (${x}) cannot be reached`);
      assert.ok(back[n] === 1, `${name} (${x}) cannot be left`);
      assert.ok(Math.abs(grid.nodeY[n] - p[1]) < 0.05, `${name} (${x}) stands at ${grid.nodeY[n]}`);
    }
  }
  let traps = 0;
  let highest = 0;
  for (let n = 0; n < grid.nodeCount; n++) {
    if (!reach[n]) continue;
    if (grid.nodeY[n] > highest) highest = grid.nodeY[n];
    if (!back[n]) traps++;
  }
  assert.equal(traps, 0, 'a reachable place has no way back');
  // The +6.4 tiers, and a kneel block on one of them: nothing higher.
  assert.ok(highest >= T2 && highest <= T2 + 0.95, `highest reachable surface is ${highest.toFixed(2)} m`);
});

test('every lip carries a 0.45 m kerb under a player clip: nobody walks off a lip or stands on its kerb', () => {
  // Along each lip, every 0.25 m: a kerb of exactly KERB with a clip over it, or something solid and
  // tall standing on the lip (a crane truck, a cabin, a bowser), or the head of a stair or a ramp.
  const tall = def.solids.filter((s) => !isClip(s) && (s.flags & SOLID.PLAYER_PASS) === 0 && s.kind !== 'floor' && s.kind !== 'step' && columnTop(s) - s.min[1] >= 2);
  const steps = def.solids.filter((s) => s.kind === 'step');
  const open = [];
  for (const lip of LIPS) {
    for (let a = lip.span[0] + 0.125; a < lip.span[1]; a += 0.25) {
      const inner = lip.at + lip.up * (KERB_T / 2);
      const [x, z] = lip.axis === 'z' ? [a, inner] : [inner, a];
      const at = (s) => x > s.min[0] && x < s.max[0] && z > s.min[2] && z < s.max[2];
      const kerb = kerbs.find((s) => at(s) && Math.abs(s.min[1] - lip.y) < 1e-6);
      if (kerb) {
        const clip = def.solids.find((s) => isClip(s) && at(s) && Math.abs(s.min[1] - kerb.max[1]) < 1e-6);
        if (!clip) open.push(`${lip.name} kerb at ${a.toFixed(2)} has no clip over it`);
        continue;
      }
      if (tall.some((s) => at(s) && s.min[1] <= lip.y + 0.01)) continue;
      // The floor runs on over the lip (the centre stairs' landing is flush with bench 1).
      const [lx, lz] = lip.axis === 'z' ? [a, lip.at - lip.up * 0.1] : [lip.at - lip.up * 0.1, a];
      if (def.solids.some((s) => !isClip(s) && Math.abs(s.max[1] - lip.y) < 1e-6 && lx > s.min[0] && lx < s.max[0] && lz > s.min[2] && lz < s.max[2])) continue;
      if (steps.some((s) => at(s) || (lip.axis === 'z' ? x > s.min[0] && x < s.max[0] && Math.abs((lip.up > 0 ? s.max[2] : s.min[2]) - lip.at) < 0.01 : false))) continue;
      // The gantry runs on from the rim lip and from the roof's north edge.
      if (lip.axis === 'z' && Math.abs(x) < 1.5 && (lip.name === 'rim' || lip.name === 'crusher roof north')) continue;
      open.push(`${lip.name} open at ${a.toFixed(2)}`);
    }
  }
  assert.deepEqual(open.filter((_, i) => i < 8), [], `${open.length} spots`);
  // No move of the grid crosses a lip to the floor below it, and nobody stands on a kerb.
  const off = [];
  const other = [0, 0, 0];
  for (let n = 0; n < grid.nodeCount; n++) {
    if (!reach[n]) continue;
    grid.nodePos(n, pos);
    const lips = LIPS.filter((l) => Math.abs(pos[1] - l.y) < 0.05 && behind(l, pos[0], pos[2]) >= 0 && behind(l, pos[0], pos[2]) < 1.5);
    if (lips.length) {
      const col = grid.nodeCol[n];
      const ix = col % grid.nx;
      for (const c2 of [col - 1, col + 1, col - grid.nx, col + grid.nx]) {
        if (c2 < 0 || c2 >= grid.nx * grid.nz || (Math.abs((c2 % grid.nx) - ix) > 1)) continue;
        for (let m = grid.colStart[c2]; m < grid.colStart[c2 + 1]; m++) {
          if (!(grid.nodeY[m] < pos[1] - 1 && grid.canMove(n, m))) continue;
          grid.nodePos(m, other);
          for (const lip of lips) if (behind(lip, other[0], other[2]) < 0) off.push(`${lip.name}: ${pos.map((v) => v.toFixed(2))}`);
        }
      }
    }
    if (kerbs.some((s) => Math.abs(pos[1] - s.max[1]) < 0.02 && pos[0] > s.min[0] - 0.35 && pos[0] < s.max[0] + 0.35 && pos[2] > s.min[2] - 0.35 && pos[2] < s.max[2] + 0.35)) off.push(`on a kerb: ${pos.map((v) => v.toFixed(2))}`);
  }
  assert.deepEqual(off.slice(0, 6), [], `${off.length} ways off`);
});

test('RISE: a downed player kneeling against a kerb shoots down into the tier below; no berm at a lip', () => {
  // Ray against the kerbs alone: the kerb hides no chest (1.2 m up) beyond D of the face below it.
  const slab = (o, d, s) => {
    let t0 = 0;
    let t1 = 1;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(d[k]) < 1e-9) {
        if (o[k] <= s.min[k] || o[k] >= s.max[k]) return false;
        continue;
      }
      let a = (s.min[k] - o[k]) / d[k];
      let b = (s.max[k] - o[k]) / d[k];
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
      if (t0 >= t1) return false;
    }
    return true;
  };
  const hidden = [];
  let samples = 0;
  for (const lip of LIPS) {
    const reachOut = lip.drop > 4 ? 7 : 3.5;
    for (const k of kerbs) {
      if (Math.abs(k.min[1] - lip.y) > 1e-6) continue;
      const along = lip.axis === 'z' ? [k.min[0], k.max[0]] : [k.min[2], k.max[2]];
      const across = lip.axis === 'z' ? [k.min[2], k.max[2]] : [k.min[0], k.max[0]];
      if (Math.abs((lip.up > 0 ? across[0] : across[1]) - lip.at) > 1e-6) continue;
      const innerFace = lip.up > 0 ? across[1] : across[0];
      for (let a = along[0] + 0.5; a < along[1]; a += 1) {
        const eyeC = innerFace + lip.up * MOVE.HULL_HALF;
        const tgtC = lip.at - lip.up * reachOut;
        const eye = lip.axis === 'z' ? [a, lip.y + KNEEL, eyeC] : [eyeC, lip.y + KNEEL, a];
        const tgt = lip.axis === 'z' ? [a, lip.y - lip.drop + 1.2, tgtC] : [tgtC, lip.y - lip.drop + 1.2, a];
        const d = [tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]];
        samples++;
        if (kerbs.some((s) => slab(eye, d, s))) hidden.push(`${lip.name} at ${a.toFixed(1)}`);
      }
    }
  }
  assert.ok(samples > 150, `${samples} samples`);
  assert.deepEqual(hidden, []);
  // Nothing between kerb height and full cover stands within 1.5 m behind a lip: that would hide the drop from the knees.
  const berms = def.solids.filter((s) => {
    if (isClip(s) || s.flags & SOLID.PLAYER_PASS || s.kind === 'floor' || s.kind === 'step' || s.kind === 'barrier') return false;
    const h = columnTop(s) - s.min[1];
    if (!(h > KERB + 0.01 && h < 1.6)) return false;
    return LIPS.some((l) => Math.abs(s.min[1] - l.y) < 0.01 && [[s.min[0], s.min[2]], [s.max[0], s.max[2]], [s.min[0], s.max[2]], [s.max[0], s.min[2]]].some(([x, z]) => behind(l, x, z) >= 0 && behind(l, x, z) < 1.5));
  });
  assert.deepEqual(berms.map((s) => `${s.min} .. ${s.max}`), []);
});

test('RISE: K1, a downed player on the bench 1 kerb shoots a pit target 11 m away', { skip: needWorld }, () => {
  const eye = [-22, T1 + KNEEL, BENCH1_Z + KERB_T + MOVE.HULL_HALF];
  const target = [-16.8, 1.2, -0.4];
  assert.ok(world.lineOfSight(eye[0], eye[1], eye[2], target[0], target[1], target[2], RAY.BULLET), 'over the kerb');
  const d = Math.sqrt((eye[0] - target[0]) ** 2 + (eye[1] - target[1]) ** 2 + (eye[2] - target[2]) ** 2);
  assert.ok(d > 9 && d < 13, `${d.toFixed(1)} m`);
});

test('RISE cover classes on every tier: kneel shoot-over 0.8-1.0 m, kneel-hide 1.2-1.4 m (kit props), full cover 2.4 m and up (stacks)', () => {
  // A cut-block stack is several blocks; its height is that of its column (the blocks over one footprint).
  const blocks = def.solids.filter((s) => s.kind === 'block' && s.prop < 0 && !isClip(s) && !(s.flags & SOLID.PLAYER_PASS));
  const column = (s) => blocks.filter((q) => q.min[0] < s.max[0] - 1e-3 && q.max[0] > s.min[0] + 1e-3 && q.min[2] < s.max[2] - 1e-3 && q.max[2] > s.min[2] + 1e-3).reduce((top, q) => Math.max(top, q.max[1]), s.max[1]) - s.min[1];
  const cover = def.props.filter((p) => PROPS[p.type].collide);
  for (const [name, y] of [['pit', T0], ['bench 1', T1], ['+6.4 tiers', T2]]) {
    const on = cover.filter((p) => Math.abs(p.y - y) < 1e-6).map((p) => PROPS[p.type].size[1]);
    assert.ok(on.filter((h) => h >= 0.8 && h <= 1.0).length >= 2, `${name}: kneel shoot-over`);
    assert.ok(on.filter((h) => h >= 1.15 && h <= 1.4).length >= 1, `${name}: kneel-hide`);
    assert.ok(blocks.filter((s) => Math.abs(s.min[1] - y) < 1e-6 && column(s) >= 2.4).length >= 3, `${name}: full cover`);
  }
  // Kneel-hide in the pit is what a mantle climbs (MANTLE_TOP is a world height: only pit-floor cover counts).
  assert.ok(cover.some((p) => p.y === T0 && PROPS[p.type].size[1] >= 1.2 && PROPS[p.type].size[1] <= MOVE.MANTLE_TOP), 'mantle cover in the pit');
});

test('drawn only with photo surfaces and the Bluestone and quarry kits: no procedural prop, no decal, no fixture mesh', () => {
  const photo = new Set(SURFACES_USED);
  const drawn = def.solids.filter((s, i) => i < def.worldSolidCount && !(s.flags & SOLID.NO_RENDER));
  assert.deepEqual([...new Set(drawn.map((s) => s.surface).filter((id) => !photo.has(id)))], [], 'every drawn face is a photo surface');
  for (const id of SURFACES_USED) assert.ok(SURFACES[id] && SURFACES[id].index >= 24, `${id} is a photo surface of the catalogue`);
  assert.deepEqual([...new Set((def.ramps || []).map((r) => r.surface).filter((id) => !photo.has(id)))], [], 'ramps too');
  assert.deepEqual([...new Set(def.props.map((p) => p.type).filter((t) => !['bluestone', 'quarry'].includes(PROPS[t].kit)))], [], 'every prop is a kit prop of the Bluestone or quarry atlas');
  assert.equal(def.decals.length, 0);
  assert.equal((def.rounds || []).length, 0, 'no generated cylinders');
  assert.equal((def.cables || []).length, 0, 'no generated cables');
  for (const l of def.lights) assert.equal(l.fixture, 'none');
  // Every light stands at a floodlight (a kit prop) or inside the crusher plant.
  for (const l of def.lights) {
    const atFlood = def.props.some((p) => p.type === 'kit_flood_tower' && Math.abs(p.x - l.pos[0]) < 1.5 && Math.abs(p.z - l.pos[2]) < 1.5 && l.pos[1] > p.y);
    const inPlant = Math.abs(l.pos[0]) < 8 && l.pos[2] > -20 && l.pos[2] < -6;
    assert.ok(atFlood || inPlant, `light at ${l.pos}`);
  }
});

test('nothing tall is stood on: stacks, the plant, the crane and the kit props up on the tiers are capped', () => {
  const perched = [];
  for (let n = 0; n < grid.nodeCount; n++) {
    if (!reach[n]) continue;
    grid.nodePos(n, pos);
    const under = def.solids.find((s) => !isClip(s) && !(s.flags & SOLID.PLAYER_PASS) && Math.abs(s.max[1] - pos[1]) < 0.03 && pos[0] > s.min[0] && pos[0] < s.max[0] && pos[2] > s.min[2] && pos[2] < s.max[2]);
    if (!under) continue;
    // A block or a course of a stack: what counts is how high its top stands over the tier it stands on.
    const tierUnder = [T2, T1, T0].find((t) => under.min[1] >= t - 1e-6) ?? T0;
    if ((under.kind === 'block' || under.kind === 'wall') && under.max[1] - tierUnder > 1.0) perched.push(`${under.kind}/${under.surface} ${under.min}..${under.max}`);
    // A kit prop: only the pit's kneel-hide may be climbed (a mantle, MANTLE_TOP); up on a tier, nothing over a jump.
    if (under.kind === 'prop') {
      const p = def.props[under.prop];
      const h = PROPS[p.type].size[1];
      if (p.y > T0 + 0.01 ? h > 1.0 : h > MOVE.MANTLE_TOP) perched.push(`${p.type} at ${p.x}, ${p.y}, ${p.z}`);
    }
  }
  assert.deepEqual([...new Set(perched)].slice(0, 6), []);
});

test('sight lines: no more than 60 m inside a lane, about 60 m across the tiers (standing eyes, every 2 m)', { skip: needWorld }, () => {
  const STEP = 2;
  const pts = [];
  const seen = new Set();
  for (let n = 0; n < grid.nodeCount; n++) {
    if (!reach[n]) continue;
    grid.nodePos(n, pos);
    const kx = Math.round(pos[0] / STEP);
    const kz = Math.round(pos[2] / STEP);
    const key = `${kx},${kz},${Math.round(pos[1] / 1.5)}`;
    if (seen.has(key) || Math.abs(pos[0] - kx * STEP) > 0.3 || Math.abs(pos[2] - kz * STEP) > 0.3) continue;
    seen.add(key);
    pts.push([pos[0], pos[1], pos[2]]);
  }
  const lane = (p) => {
    if (Math.abs(p[0]) > -STRIP_X) return 'strip';
    if (p[2] < RIM_Z && Math.abs(p[1] - T2) < 0.2) return 'rim';
    if (p[2] > RIM_Z && p[2] < BENCH1_Z && p[1] < 1) return 'pit';
    if (p[2] > BENCH1_Z && p[2] < BENCH2_Z && Math.abs(p[1] - T1) < 0.2) return 'bench 1';
    if (p[2] > BENCH2_Z && Math.abs(p[1] - T2) < 0.2) return 'bench 2';
    return '';
  };
  const lanes = pts.map(lane);
  const best = {};
  let longest = [0];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i];
      const b = pts[j];
      const d = Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
      const same = lanes[i] && lanes[i] !== 'strip' && lanes[i] === lanes[j] ? lanes[i] : '';
      if (d <= 20 || (d <= longest[0] && (!same || d <= (best[same] || 0)))) continue;
      if (!world.lineOfSight(a[0], a[1] + EYE, a[2], b[0], b[1] + EYE, b[2], RAY.BULLET)) continue;
      if (same && d > (best[same] || 0)) best[same] = d;
      if (d > longest[0]) longest = [d, a, b];
    }
  }
  for (const name of ['rim', 'pit', 'bench 1', 'bench 2']) {
    assert.ok(best[name] > 25, `${name}: a lane worth the name (${(best[name] || 0).toFixed(1)} m)`);
    assert.ok(best[name] <= 60, `${name}: ${best[name].toFixed(1)} m`);
  }
  assert.ok(longest[0] <= 62, `${longest[0].toFixed(1)} m from ${longest[1]} to ${longest[2]}`);
});

test('the crane beams stand across the eye of a kneeling or standing player on a +6.4 tier, from the rim lip to bench 2', { skip: needWorld }, () => {
  // The girder of each: an I-section, flanges and web, solid from its foot to its top over the whole span.
  for (const side of [-1, 1]) {
    const parts = def.solids.filter((s) => s.kind === 'block' && s.prop < 0 && Math.abs((s.min[0] + s.max[0]) / 2 - side * Math.abs(CRANE_X)) < 0.01 && s.min[1] >= CRANE_Y[0] - 1e-6 && s.max[1] <= CRANE_Y[1] + 1e-6 && s.max[2] - s.min[2] > 30);
    assert.equal(parts.length, 3, 'two flanges and a web');
    parts.sort((a, b) => a.min[1] - b.min[1]);
    for (let k = 1; k < 3; k++) assert.ok(Math.abs(parts[k].min[1] - parts[k - 1].max[1]) < 1e-6, 'one continuous section');
    const [lo, hi] = [parts[0].min[1], parts[2].max[1]];
    assert.ok(lo < T2 + KNEEL && hi > T2 + 0.9 + EYE, 'kneeling, standing, and standing on a kneel block');
    for (const s of parts) assert.ok(s.min[2] <= RIM_Z && s.max[2] >= BENCH2_Z, 'over the whole pit and bench 1');
    assert.ok(lo - T1 >= MOVE.HULL_STAND + 1, 'bench 1 walks under it');
  }
  // The level line from the west end of the rim lip to the east end of bench 2 meets a beam.
  assert.equal(world.lineOfSight(-38, T2 + EYE, RIM_Z - 0.8, 38, T2 + EYE, BENCH2_Z + 0.8, RAY.BULLET), false);
  // A line down into the pit passes under it.
  assert.ok(world.lineOfSight(CRANE_X + 4, T2 + KNEEL, RIM_Z - 0.65, CRANE_X - 2, 1.2, RIM_Z + 8, RAY.BULLET), 'from the rim lip down past the crane');
});

test('spawns: none sees an enemy spawn or far into a lane, and none faces a spawn an enemy may take', { skip: needWorld }, () => {
  const los = (a, b, h) => world.lineOfSight(a.x, a.y + EYE, a.z, b[0], b[1] + h, b[2], RAY.BULLET);
  for (const a of def.spawns.alpha) {
    for (const c of def.spawns.bravo) assert.ok(!los(a, [c.x, c.y, c.z], EYE), `spawn ${[a.x, a.z]} sees spawn ${[c.x, c.z]}`);
  }
  // Past the strip's ways out (|x| < 38), the deepest a spawn sees of anywhere a player stands: the
  // screens leave a look at the foot of its own ramp and the west end of bench 1, no lane beyond.
  let deepest = [0];
  for (let n = 0; n < grid.nodeCount; n += 2) {
    if (!reach[n]) continue;
    grid.nodePos(n, pos);
    if (Math.abs(pos[0]) >= 38) continue;
    for (const s of [...def.spawns.alpha, ...def.spawns.bravo]) {
      const d = Math.sqrt((s.x - pos[0]) ** 2 + (s.z - pos[2]) ** 2);
      if (d > deepest[0] && los(s, pos, 1.2)) deepest = [d, [s.x, s.z], pos.map((v) => v.toFixed(1))];
    }
  }
  assert.ok(deepest[0] < 30, `a spawn at ${deepest[1]} sees ${deepest[2]}, ${deepest[0].toFixed(1)} m away`);
  // CONTRACT 5.6 (tests/map-spawn-facing holds every map players meet on; Bluestone is a dev map until it is dressed).
  const DEG = Math.PI / 180;
  const RIVALS = { alpha: ['bravo', 'ffa'], bravo: ['alpha', 'ffa'], ffa: ['alpha', 'bravo', 'ffa'] };
  const facing = [];
  for (const team of ['alpha', 'bravo', 'ffa']) {
    def.spawns[team].forEach((sp, i) => {
      const fx = -Math.sin(sp.yaw);
      const fz = -Math.cos(sp.yaw);
      for (const other of RIVALS[team]) {
        def.spawns[other].forEach((op, j) => {
          const dx = op.x - sp.x;
          const dz = op.z - sp.z;
          const d = Math.hypot(dx, dz);
          if (d < 1 || d > 30) return;
          if (Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / d))) / DEG > 10) return;
          if (!world.sightLine(sp.x, sp.y + EYE, sp.z, op.x, op.y + EYE, op.z)) return;
          facing.push(`${team}[${i}] looks at ${other}[${j}]`);
        });
      }
    });
  }
  assert.deepEqual(facing, []);
});

test('both teams need the same time to every contested point, and each half reaches every lane two ways', () => {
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
          for (let c = grid.colStart[nc]; c < grid.colStart[nc + 1]; c++) if (dist[c] < 0 && grid.canMove(a, c)) { dist[c] = dist[a] + 1; next.push(c); }
        }
      }
      frontier = next;
    }
    return dist;
  };
  const fromAlpha = field(def.spawns.alpha.map((s) => grid.nodeAt(s.x, s.y, s.z)));
  const fromBravo = field(def.spawns.bravo.map((s) => grid.nodeAt(s.x, s.y, s.z)));
  const seconds = (steps) => (steps * grid.cell) / 1.2 / MOVE.SPRINT_SPEED;
  for (const [name, p] of Object.entries({ 'rim centre': [0, T2, -28], 'crusher roof': [0, T2, -7.2], 'crusher hall': [0, T0, -9], 'block yard': [0, T0, -5.2], 'stairs landing': [0, T1, 7.2], 'drill rig': [0, T1, 16], 'hopper': [0, T2, 25] })) {
    const n = nodeOf(p);
    const m = nodeOf([-p[0], p[1], p[2]]);
    assert.ok(n >= 0 && fromAlpha[n] >= 0 && m >= 0 && fromBravo[m] >= 0, `${name} is reachable`);
    const a = seconds(fromAlpha[n]);
    const c = seconds(fromBravo[m]);
    assert.ok(Math.abs(a - c) <= 0.35, `${name}: alpha ${a.toFixed(2)} s, bravo ${c.toFixed(2)} s`);
    assert.ok(a > 3 && a < 16, `${name} is ${a.toFixed(1)} s from spawn`);
  }
  // Ways into each lane from the west half (the east is the mirror): moves from outside it to inside, 3 m apart.
  const approaches = (inside) => {
    const entries = [];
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
  };
  const west = (x) => x < -1.6 && x > STRIP_X;
  const regions = {
    rim: (x, y, z) => west(x) && Math.abs(y - T2) < 0.05 && z < RIM_Z,
    pit: (x, y, z) => west(x) && x < -8 && y < 0.05 && z > RIM_Z && z < BENCH1_Z,
    'bench 1': (x, y, z) => west(x) && Math.abs(y - T1) < 0.05 && z > BENCH1_Z && z < BENCH2_Z,
    'bench 2': (x, y, z) => west(x) && Math.abs(y - T2) < 0.05 && z > BENCH2_Z,
  };
  for (const [name, inside] of Object.entries(regions)) {
    const ways = approaches(inside);
    assert.ok(ways.length >= 2, `${name}: ${ways.length} way(s) ${JSON.stringify(ways)}`);
  }
});

test('walkable gaps stay at least 1.0 m, and open ground has cover within a short sprint', () => {
  const b = def.bounds;
  const blockers = def.solids.filter((s) => (s.flags & SOLID.PLAYER_PASS) === 0 && !isClip(s) && !['floor', 'roof', 'barrier', 'step'].includes(s.kind));
  const narrow = [];
  for (let i = 0; i < blockers.length; i++) {
    const A = blockers[i];
    for (let j = i + 1; j < blockers.length; j++) {
      const B = blockers[j];
      if (Math.min(A.max[1], B.max[1]) - Math.max(A.min[1], B.min[1]) < 1) continue;
      for (const ax of [0, 2]) {
        const gap = Math.max(B.min[ax] - A.max[ax], A.min[ax] - B.max[ax]);
        if (!(gap >= MOVE.HULL_HALF * 2 - 1e-6 && gap < 1.0 - 1e-6)) continue;
        const ox = ax === 0 ? 2 : 0;
        const lo = Math.max(A.min[ox], B.min[ox]);
        const hi = Math.min(A.max[ox], B.max[ox]);
        if (hi - lo < 0.8) continue;
        const mid = B.min[ax] >= A.max[ax] ? (A.max[ax] + B.min[ax]) / 2 : (B.max[ax] + A.min[ax]) / 2;
        const y = Math.max(A.min[1], B.min[1]);
        const p = ax === 0 ? [mid, y, (lo + hi) / 2] : [(lo + hi) / 2, y, mid];
        const n = grid.nodeAt(p[0], p[1], p[2], 0.8);
        if (n < 0 || !reach[n]) continue;
        narrow.push(`${gap.toFixed(2)} m at ${p.map((v) => v.toFixed(1))}`);
      }
    }
  }
  assert.deepEqual(narrow.slice(0, 8), [], `${narrow.length} narrow gaps`);
  const cover = def.solids.filter((s) => (s.flags & SOLID.BULLET_PASS) === 0 && !['floor', 'roof', 'step', 'barrier'].includes(s.kind) && s.max[1] - s.min[1] >= 0.8);
  let worst = 0;
  let where = null;
  for (let z = b.min[2] + 1; z < b.max[2] - 1; z += 2) {
    for (let x = -39; x <= 39; x += 2) {
      for (const y of [T0, T1, T2]) {
        const n = grid.nodeAt(x, y, z, 0.3);
        if (n < 0 || !reach[n] || Math.abs(grid.nodeY[n] - y) > 0.05) continue;
        let best = Infinity;
        for (const s of cover) {
          if (Math.abs(s.min[1] - y) > 0.3 && !(s.min[1] < y && s.max[1] > y + 0.8)) continue;
          const dx = Math.max(s.min[0] - x, 0, x - s.max[0]);
          const dz = Math.max(s.min[2] - z, 0, z - s.max[2]);
          best = Math.min(best, Math.sqrt(dx * dx + dz * dz));
        }
        if (best > worst) {
          worst = best;
          where = [x, y, z];
        }
      }
    }
  }
  assert.ok(worst <= 10, `${worst.toFixed(1)} m to the nearest cover at ${where}`);
});
