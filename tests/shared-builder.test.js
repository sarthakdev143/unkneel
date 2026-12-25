import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MapBuilder, validateMap, computeMapHash, DEFAULT_LIGHTING, stretchCoord, unstretchCoord } from '../shared/maps/builder.js';
import { build as buildTestrange } from '../shared/maps/testrange.js';
import { initMaps, listMaps, selectableMaps, availableMapIds, defaultMapId, isMapAvailable, isMapId, getMap, loadMap, getMapMeta, getMapError, registerMap, MAP_IDS } from '../shared/maps/index.js';
import { SOLID, MOVE, MAP_MAX_LIGHTS, DECAL_KINDS } from '../shared/constants.js';
import { SURFACES, isSurfaceId } from '../shared/materials.js';
import { PROPS, PROP_CATEGORIES } from '../shared/props.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
const volume = (s) => (s.max[0] - s.min[0]) * (s.max[1] - s.min[1]) * (s.max[2] - s.min[2]);

/** Minimal sealed arena used by the unit tests below. */
function arena(id = 'unit') {
  const b = new MapBuilder({ id, name: 'Unit' });
  b.bounds([-10, -0.5, -10], [10, 8, 10]);
  b.ground('concrete');
  b.seal();
  return b;
}
const LOOSE = { minTeamSpawns: 0, minFfaSpawns: 0 };

test('testrange builds, validates and has everything a map needs', () => {
  const map = buildTestrange();
  assert.deepEqual(validateMap(map), []);
  assert.equal(map.id, 'testrange');
  assert.ok(map.name && map.blurb);
  assert.equal(map.spawns.alpha.length, 8);
  assert.equal(map.spawns.bravo.length, 8);
  assert.equal(map.spawns.ffa.length, 16);
  assert.ok(map.lights.length >= 3 && map.lights.length <= MAP_MAX_LIGHTS);
  assert.ok(map.decals.length >= 10);
  assert.ok(map.zones.length >= 4);
  assert.ok(map.cinematic.length >= 2);
  assert.ok(map.openings.some((o) => o.kind === 'door') && map.openings.some((o) => o.kind === 'window'));
  assert.equal(map.ramps.length, 1);
  assert.ok(map.cables.length >= 1);
  assert.ok(Number.isInteger(map.hash) && map.hash > 0);
  assert.equal(map.lighting.ambience, 'range');
  near(Math.hypot(...map.lighting.sunDir), 1);
  assert.ok(map.lighting.sunDir[1] > 0, 'sun is above the horizon');
  for (const key of Object.keys(DEFAULT_LIGHTING)) assert.ok(key in map.lighting, `lighting.${key}`);
  assert.deepEqual(map.minimap, { minX: -22, minZ: -16, maxX: 22, maxZ: 16 });
});

test('testrange solids are well formed and prop collision is expanded', () => {
  const map = buildTestrange();
  assert.ok(map.worldSolidCount > 50 && map.worldSolidCount < map.solids.length);
  map.solids.forEach((s, i) => {
    assert.ok(isSurfaceId(s.surface));
    assert.equal(s.surfaceIndex, SURFACES[s.surface].index);
    assert.ok(Number.isInteger(s.tint) && s.tint >= 0 && s.tint <= 0xffffff);
    for (let a = 0; a < 3; a++) assert.ok(s.max[a] > s.min[a]);
    const isProp = i >= map.worldSolidCount;
    assert.equal(s.kind === 'prop', isProp, `solid ${i} kind`);
    assert.equal((s.flags & SOLID.PROP) !== 0, isProp);
    if (isProp) {
      assert.ok(s.flags & SOLID.NO_RENDER, 'prop collision is never drawn as world geometry');
      const inst = map.props[s.prop];
      assert.ok(inst && PROPS[inst.type].collide);
      // A player clip box stops movement only (13.5).
      const clip = (s.flags & SOLID.CLIP) !== 0;
      if (clip) assert.ok(PROPS[inst.type].boxes.some((q) => q.clip), 'only clip boxes are marked as clips');
      assert.equal((s.flags & SOLID.BULLET_PASS) !== 0, PROPS[inst.type].bulletPass || clip);
      assert.ok(s.pen > 0);
    } else {
      assert.equal(s.prop, -1);
    }
  });
  // Every solid box of a prop became one solid; clip boxes became CLIP solids (cut or dropped under ceilings).
  map.props.forEach((p, i) => {
    const solids = map.solids.filter((s) => s.kind === 'prop' && s.prop === i);
    const boxes = PROPS[p.type].boxes;
    assert.equal(solids.filter((s) => !(s.flags & SOLID.CLIP)).length, boxes.filter((b) => !b.clip).length, `${p.type}: solid boxes`);
    if (!boxes.some((b) => b.clip)) assert.equal(solids.filter((s) => s.flags & SOLID.CLIP).length, 0, `${p.type}: no clip box, no clip`);
  });
  const colliding = map.props.filter((p) => PROPS[p.type].collide);
  const withSolids = new Set(map.solids.filter((s) => s.kind === 'prop').map((s) => s.prop));
  assert.equal(withSolids.size, colliding.length, 'every colliding prop produced solids');
  const cats = new Set(map.props.map((p) => PROPS[p.type].category));
  for (const c of PROP_CATEGORIES) assert.ok(cats.has(c), `testrange uses a ${c} prop`);
  for (const p of map.props) {
    assert.ok(PROPS[p.type].variants.includes(p.variant));
    assert.ok(Number.isInteger(p.seed));
  }
  const steps = map.solids.filter((s) => s.kind === 'step');
  assert.ok(steps.some((s) => s.flags & SOLID.NO_RENDER) && steps.some((s) => !(s.flags & SOLID.NO_RENDER)), 'ramp steps hidden, stair steps drawn');
  for (const s of steps) assert.ok(s.flags & SOLID.STEP);
  assert.ok(map.solids.some((s) => s.kind === 'barrier' && s.flags & SOLID.BULLET_PASS && s.flags & SOLID.NO_RENDER));
  const fence = map.solids.find((s) => s.kind === 'prop' && map.props[s.prop].type === 'fence_chainlink');
  assert.ok(fence.flags & SOLID.BULLET_PASS);
  // The penetration test walls exist with the advertised thickness.
  const thin = (surface, t) => map.solids.some((s) => s.kind === 'wall' && s.surface === surface && Math.abs(s.max[2] - s.min[2] - t) < 1e-6);
  assert.ok(thin('wood_planks', 0.1) && thin('metal_corrugated', 0.05) && thin('plaster', 0.2) && thin('concrete', 0.4));
  // A burning barrel brought its light with it.
  assert.ok(map.lights.some((l) => l.fixture === 'fire' && l.flicker > 0));
});

test('testrange is deterministic', () => {
  const a = buildTestrange();
  const b = buildTestrange();
  assert.equal(a.hash, b.hash);
  assert.equal(computeMapHash(a), a.hash);
  assert.equal(JSON.stringify(a.solids, (k, v) => (v === Infinity ? 'inf' : v)), JSON.stringify(b.solids, (k, v) => (v === Infinity ? 'inf' : v)));
  assert.deepEqual(a.props, b.props);
  const moved = buildTestrange();
  moved.solids[5].max[1] += 0.5;
  assert.notEqual(computeMapHash(moved), a.hash, 'the hash sees collision changes');
});

test('sight blockers: one per sight box of every placed prop and per trim marked sight, turned with the prop, never solids', () => {
  const b = arena('sight');
  const s0 = b.prop('sign_board', 2, 0, 3, 0);
  const s1 = b.prop('sign_board', -4, 0, 3, 90);
  const bush = b.prop('bush', 5, 0, -5, 37);
  const awning = b.prop('awning', 0, 2.8, -9.9, 180);
  const trim = b.trim([1, 1, 1], [2, 2, 1.1], 'fabric', { sight: true });
  b.trim([3, 1, 1], [4, 2, 1.1], 'fabric');
  const map = b.finish(LOOSE);
  const plain = arena('sight').finish(LOOSE);
  assert.equal(map.solids.length, plain.solids.length + 2, 'the two trims are the only new solids: no blocker is a solid');
  assert.equal(map.sightBlockers.length, 1 + 2 + 1 + PROPS.awning.sight.length, 'the sight trim, two signs, the bush and the awning');
  const of = (prop) => map.sightBlockers.filter((s) => s.prop === prop);
  // The trim's own box, first (authored before the props), pointing at its solid.
  assert.deepEqual(map.sightBlockers[0], { min: [1, 1, 1], max: [2, 2, 1.1], prop: -1, solid: trim });
  assert.equal(map.solids[trim].kind, 'trim');
  // A sign facing -Z: its panel runs along X; a quarter turn later it runs along Z.
  const [p0] = of(s0);
  assert.deepEqual([p0.min, p0.max], [[1.1, 1.5, 2.942], [2.9, 2.4, 2.968]]);
  const [p1] = of(s1);
  assert.deepEqual([p1.min, p1.max], [[-4.058, 1.5, 2.1], [-4.032, 2.4, 3.9]]);
  // A bush at any yaw keeps its centred square box.
  const [k] = of(bush);
  assert.deepEqual([k.min, k.max], [[4.62, 0.05, -5.38], [5.38, 0.78, -4.62]]);
  // An awning on a south-facing wall (yaw 180) reaches toward +Z, down from its rail.
  const cloth = of(awning);
  assert.equal(cloth.length, PROPS.awning.sight.length);
  for (const c of cloth) {
    assert.ok(c.min[2] >= -9.9 - 1e-9 && c.max[2] <= -9.9 + 1.4, `the awning reaches into the room: ${c.min} .. ${c.max}`);
    assert.ok(c.max[1] <= 2.8 + 1e-9 && c.min[1] >= 2.8 - 0.7 - 1e-9, 'and hangs below its rail');
  }
  // Blockers are not collision: the hash does not see them.
  const bare = { ...map, sightBlockers: [] };
  assert.equal(computeMapHash(bare), map.hash);
  assert.deepEqual(validateMap(map, { ...LOOSE }), []);
  // Every prop that draws concealment carries all of its blockers: a map that lost them is invalid.
  const missing = validateMap(bare, { ...LOOSE });
  const sightProps = map.props.filter((p) => PROPS[p.type].sight.length > 0).length;
  assert.equal(missing.filter((m) => /sight blockers/.test(m)).length, sightProps, missing.join('\n'));
  const short = { ...map, sightBlockers: map.sightBlockers.filter((s, i) => i !== map.sightBlockers.findIndex((t) => t.prop >= 0 && PROPS[map.props[t.prop].type].sight.length > 1)) };
  assert.ok(validateMap(short, { ...LOOSE }).some((m) => /\(awning\): 4 of 5 sight blockers/.test(m)), 'one blocker short is caught too');
});

test('sight blockers: a quarter-turn-only sight prop refuses other yaws, mirroring and stretching carry blockers along', () => {
  assert.throws(() => arena().prop('sign_board', 0, 0, 0, 30), /90 degree/);
  assert.equal(PROPS.sign_board.anyYaw, false, 'a sign panel turns in quarter turns only');
  const b = arena('mirrored');
  b.mirror('point', (mb) => {
    mb.prop('sign_board', 3, 0, 4, 0);
    mb.trim([5, 1, 5], [6, 2, 5.2], 'fabric', { sight: true });
  });
  const map = b.finish(LOOSE);
  assert.equal(map.sightBlockers.length, 4);
  const signs = map.sightBlockers.filter((s) => s.prop >= 0);
  assert.deepEqual([signs[1].min, signs[1].max], [[-3.9, 1.5, -3.968], [-2.1, 2.4, -3.942]], 'the mirrored sign faces the other way');
  const trims = map.sightBlockers.filter((s) => s.solid >= 0);
  assert.deepEqual([trims[1].min, trims[1].max], [[-6, 1, -5.2], [-5, 2, -5]]);
  for (const t of trims) assert.deepEqual([t.min, t.max], [map.solids[t.solid].min, map.solids[t.solid].max], 'a trim blocker is its trim');
  // stretch(): the blocker moves with its trim.
  const s = new MapBuilder({ id: 'stretched', name: 'S' });
  s.stretch({ x: [[2, 3]] });
  s.bounds([-10, -0.5, -10], [10, 8, 10]);
  s.ground('concrete');
  s.seal();
  s.trim([4, 1, 0], [5, 2, 0.2], 'fabric', { sight: true });
  const st = s.finish(LOOSE);
  assert.deepEqual(st.sightBlockers[0].min, st.solids[st.sightBlockers[0].solid].min);
  assert.equal(st.sightBlockers[0].min[0], 7, 'beyond the seam, moved by the gap');
});

test('validateMap checks sight blockers: well formed, and on their prop or their trim', () => {
  const b = arena('badsight');
  b.prop('bush', 2, 0, 2, 0);
  b.trim([1, 1, 1], [2, 2, 1.1], 'fabric', { sight: true });
  const map = b.finish(LOOSE);
  assert.deepEqual(validateMap(map, LOOSE), []);
  const broken = (fn) => {
    const m = structuredClone(map);
    fn(m);
    return validateMap(m, LOOSE).join('\n');
  };
  assert.match(broken((m) => (m.sightBlockers[1].max[1] = m.sightBlockers[1].min[1])), /sight blocker 1: degenerate/);
  assert.match(broken((m) => (m.sightBlockers[1].prop = 99)), /sight blocker 1: no prop 99/);
  assert.match(broken((m) => (m.sightBlockers[1].min[0] += 6) && (m.sightBlockers[1].max[0] += 6)), /sight blocker 1: off its prop/);
  assert.match(broken((m) => (m.sightBlockers[0].max[2] += 0.5)), /sight blocker 0: not on its trim/);
  assert.match(broken((m) => (m.sightBlockers[0].solid = 0)), /sight blocker 0: not on its trim/);
});

test('every testrange spawn stands on something inside the bounds', () => {
  const map = buildTestrange();
  const blockers = map.solids.filter((s) => !(s.flags & SOLID.PLAYER_PASS));
  const all = [...map.spawns.alpha, ...map.spawns.bravo, ...map.spawns.ffa];
  assert.equal(all.length, 32);
  for (const sp of all) {
    assert.ok(Number.isFinite(sp.yaw) && sp.yaw > -Math.PI - 1e-9 && sp.yaw <= Math.PI + 1e-9);
    const under = blockers.some((s) => sp.x >= s.min[0] && sp.x <= s.max[0] && sp.z >= s.min[2] && sp.z <= s.max[2] && s.max[1] <= sp.y + 0.02 && s.max[1] >= sp.y - 0.3);
    assert.ok(under, `spawn ${JSON.stringify(sp)} has ground`);
  }
  for (const sp of map.spawns.alpha) assert.ok(sp.x < 0, 'ALPHA spawns west');
  for (const sp of map.spawns.bravo) assert.ok(sp.x > 0, 'BRAVO spawns east');
  assert.ok(map.spawns.ffa.some((s) => s.y > 3), 'an FFA spawn is upstairs');
});

test('validateMap catches broken maps', () => {
  const bad = (mutate, pattern, opts) => {
    const map = buildTestrange();
    mutate(map);
    const problems = validateMap(map, opts);
    assert.ok(problems.some((p) => pattern.test(p)), `expected ${pattern} in ${JSON.stringify(problems.slice(0, 4))}`);
  };
  bad((m) => { m.spawns.alpha[0].x = 0; m.spawns.alpha[0].y = 0.02; m.spawns.alpha[0].z = 0.4; }, /inside a solid/);
  bad((m) => { m.spawns.bravo[0].y = 6; }, /nothing to stand on/);
  bad((m) => { m.spawns.ffa[0].x = 500; }, /outside the bounds/);
  bad((m) => { m.spawns.alpha.length = 3; }, /spawns\.alpha: 3 < 8/);
  bad((m) => { m.spawns.ffa.length = 15; }, /spawns\.ffa: 15 < 16/);
  bad((m) => { m.solids[0].surface = 'cheese'; }, /unknown surface/);
  bad((m) => { m.solids[3].max[0] = m.solids[3].min[0]; }, /degenerate/);
  bad((m) => { m.props[0].type = 'unicorn'; }, /unknown type/);
  bad((m) => { m.props[0].variant = 'plaid'; }, /unknown variant/);
  bad((m) => { m.props.find((p) => p.type === 'container_20').yaw = 0.4; }, /multiple of 90/);
  bad((m) => { m.decals[0].kind = 'sticker'; }, /unknown kind/);
  bad((m) => { m.decals[0].normal = [0.7, 0.7, 0]; }, /axis-aligned/);
  bad((m) => { while (m.lights.length <= MAP_MAX_LIGHTS) m.lights.push({ ...m.lights[0] }); }, /too many lights/);
  bad((m) => { m.zones.push({ ...m.zones[0] }); }, /duplicate id/);
  bad((m) => { m.cinematic.length = 1; }, /cinematic/);
  bad((m) => { m.bounds.max[0] = m.bounds.min[0]; }, /bounds/);
  // Remove the invisible shell + the visible wall on one side: the map leaks.
  bad((m) => { m.solids = m.solids.filter((s) => !(s.max[0] > 22.01 && s.min[0] >= 22 - 1e-9)); }, /not sealed, east/);
  bad((m) => { m.solids = m.solids.filter((s) => !(s.kind === 'floor' && s.min[1] < -1)); }, /not sealed, floor/);
  const leaky = buildTestrange();
  leaky.solids = leaky.solids.filter((s) => s.kind !== 'barrier');
  assert.ok(validateMap(leaky).some((p) => /not sealed/.test(p)));
  assert.equal(validateMap(leaky, { sealed: false }).length, 0, 'sealing check can be switched off');
});

test('wall(): openings cut exact holes and record Opening hints', () => {
  const b = arena();
  b.wall([-4, 2], [4, 2], { height: 3, thickness: 0.2, surface: 'brick', tint: 1, openings: [{ at: 2, width: 1, kind: 'door' }, { at: 6, width: 2, sill: 1, head: 2.2 }] });
  const map = b.finish(LOOSE);
  const walls = map.solids.filter((s) => s.kind === 'wall');
  assert.equal(walls.length, 6, '3 full pieces + door lintel + window sill + window lintel');
  const total = walls.reduce((a, s) => a + volume(s), 0);
  near(total, 8 * 3 * 0.2 - 1 * 2.1 * 0.2 - 2 * 1.2 * 0.2);
  for (const s of walls) {
    assert.equal(s.surface, 'brick');
    assert.equal(s.tint, SURFACES.brick.tints[1]);
    near(s.min[2], 1.9);
    near(s.max[2], 2.1);
  }
  assert.deepEqual(map.openings.map((o) => [o.kind, o.axis, o.x, o.y, o.z, o.width, o.height]), [['door', 'x', -2, 1.05, 2, 1, 2.1], ['window', 'x', 2, 1.6, 2, 2, 1.2]]);
  assert.equal(map.openings[0].frame, 'wood_planks');
  assert.equal(map.openings[0].surface, 'brick');
  // Reversed direction measures `at` from the other end; Z walls work the same way.
  const b2 = arena();
  b2.wall([3, 4], [3, -4], { openings: [{ at: 1, width: 1 }] });
  const m2 = b2.finish(LOOSE);
  assert.deepEqual([m2.openings[0].axis, m2.openings[0].x, m2.openings[0].z], ['z', 3, 3]);
  assert.throws(() => arena().wall([0, 0], [3, 3]), /axis-aligned/);
  assert.throws(() => arena().wall([0, 0], [0, 0]), /axis-aligned/);
  assert.throws(() => arena().wall([0, 0], [4, 0], { openings: [{ at: 3.8, width: 1 }] }), /leaves the wall/);
  assert.throws(() => arena().wall([0, 0], [4, 0], { openings: [{ at: 1, width: 1 }, { at: 1.5, width: 1 }] }), /overlaps/);
});

test('clips: clip() boxes, a window opening with clip, a wall topClip; movement-only flags', () => {
  const b = new MapBuilder({ id: 'clips', name: 'Clips' });
  b.bounds([-10, -0.5, -10], [10, 8, 10]);
  b.ground('concrete');
  const CLIP_FLAGS = SOLID.NO_RENDER | SOLID.BULLET_PASS | SOLID.NO_DECAL | SOLID.CLIP;
  const i = b.clip([0, 0, 0], [1, 2, 1]);
  b.wall([-5, 3], [5, 3], { height: 2.6, thickness: 0.2, topClip: 1.0, openings: [{ at: 2, width: 1.2, sill: 1.0, head: 2.2, clip: true }, { at: 6, width: 1.0 }] });
  const def = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false });
  const clips = def.solids.filter((s) => (s.flags & SOLID.CLIP) !== 0);
  assert.equal(def.solids[i].flags, CLIP_FLAGS);
  for (const c of clips) assert.equal(c.flags, CLIP_FLAGS, 'every clip: never drawn, no bullets or decals stopped, movement only');
  const near = (a, e) => a.every((v, k) => Math.abs(v - e[k]) < 1e-9);
  assert.ok(clips.some((c) => near(c.min, [-3.6, 1.0, 2.9]) && near(c.max, [-2.4, 2.2, 3.1])), 'the window is filled');
  assert.ok(clips.some((c) => near(c.min, [-5, 2.6, 2.9]) && near(c.max, [5, 3.6, 3.1])), 'the wall top is capped');
  assert.equal(clips.length, 3, 'the door stays open');
});

test('a prop clip ends at the ceiling over it, and is dropped when there is no room for one', () => {
  const b = new MapBuilder({ id: 'clipcap', name: 'Clip cap' });
  b.bounds([-10, -0.5, -10], [10, 12, 10]);
  b.ground('concrete');
  b.box([-4, 3.2, -1], [-1, 3.45, 1], 'concrete', { kind: 'roof' }); // a slab over the first rack
  b.box([1, 3.0, -1], [4, 3.3, 1], 'concrete', { kind: 'roof' }); // a slab resting on the second
  b.prop('shelf_rack', -2.5, 0, 0);
  b.prop('shelf_rack', 2.5, 0, 0);
  b.prop('shelf_rack', 0, 0, 6);
  const def = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false });
  const clipOf = (i) => def.solids.filter((s) => s.prop === i && (s.flags & SOLID.CLIP) !== 0);
  assert.deepEqual(clipOf(0).map((s) => s.max[1]), [3.2], 'stops under the slab: no pillar in the room above');
  assert.deepEqual(clipOf(1), [], 'no room left: no clip');
  assert.deepEqual(clipOf(2).map((s) => s.max[1]), [5.5], 'in the open: full height');
});

test('a prop clip half under a ceiling is cut there only: the open half keeps its full height', () => {
  const b = new MapBuilder({ id: 'clippart', name: 'Clip part' });
  b.bounds([-10, -0.5, -10], [10, 12, 10]);
  b.ground('concrete');
  b.box([0, 3.2, -1], [2, 3.45, 1], 'concrete', { kind: 'roof' }); // a canopy over the rack's east half
  b.prop('shelf_rack', 0, 0, 0); // x -1.35..1.35
  const def = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false });
  const clips = def.solids.filter((s) => s.prop === 0 && (s.flags & SOLID.CLIP) !== 0).map((s) => [s.min[0], s.max[0], s.max[1]]).sort((p, q) => p[0] - q[0]);
  assert.deepEqual(clips, [[-1.35, 0, 5.5], [0, 1.35, 3.2]]);
});

test('room() and building(): shells, slabs, holes and floor heights', () => {
  const b = arena();
  const r = b.room([-6, -6], [-2, -1], { height: 2.8, thickness: 0.2, wall: 'plaster', floor: 'tile', ceiling: 'concrete', openings: { s: [{ at: 2, width: 1 }], w: [{ at: 2.5, width: 1.2, sill: 1 }] } });
  near(r.floorY, 0.08);
  near(r.topY, 3.0);
  const info = b.building([1, -6], [7, 0], { storeys: 2, storeyHeight: 3, stairHole: { min: [1.25, -5.75], max: [2.5, -2] }, openings: [{ s: [{ at: 3, width: 1.2 }] }, {}] });
  assert.deepEqual(info.floors.map((v) => Math.round(v * 1000) / 1000), [0.08, 3]);
  near(info.roofY, 6);
  const map = b.finish(LOOSE);
  const inRoom = (s) => s.min[0] >= -6 - 1e-9 && s.max[0] <= -2 + 1e-9 && s.min[2] >= -6 - 1e-9 && s.max[2] <= -1 + 1e-9;
  const roomWalls = map.solids.filter((s) => s.kind === 'wall' && inRoom(s));
  // No two wall pieces of the room overlap (corners are not double-built).
  for (let i = 0; i < roomWalls.length; i++) {
    for (let j = i + 1; j < roomWalls.length; j++) {
      const a = roomWalls[i];
      const c = roomWalls[j];
      const overlap = a.min[0] < c.max[0] - 1e-9 && a.max[0] > c.min[0] + 1e-9 && a.min[1] < c.max[1] - 1e-9 && a.max[1] > c.min[1] + 1e-9 && a.min[2] < c.max[2] - 1e-9 && a.max[2] > c.min[2] + 1e-9;
      assert.equal(overlap, false);
    }
  }
  const wallVol = roomWalls.reduce((a, s) => a + volume(s), 0);
  near(wallVol, (2 * 4 + 2 * (5 - 0.4)) * 0.2 * 2.8 - 1 * 2.1 * 0.2 - 1.2 * 1.2 * 0.2, 1e-6);
  const west = map.openings.find((o) => o.axis === 'z' && Math.abs(o.x - -5.9) < 1e-6);
  near(west.z, -6 + 2.5, 1e-6);
  assert.ok(map.solids.some((s) => s.kind === 'floor' && s.surface === 'tile' && Math.abs(s.max[1] - 0.08) < 1e-9));
  assert.ok(map.solids.some((s) => s.kind === 'roof' && inRoom(s) && Math.abs(s.min[1] - 2.8) < 1e-9));
  // Building: the intermediate slab has a hole, the roof does not, and there is a parapet.
  const inB = (s) => s.min[0] >= 1 - 1e-9 && s.max[0] <= 7 + 1e-9 && s.min[2] >= -6 - 1e-9 && s.max[2] <= 0 + 1e-9;
  const slab = map.solids.filter((s) => s.kind === 'roof' && inB(s) && Math.abs(s.max[1] - 3) < 1e-9);
  const roof = map.solids.filter((s) => s.kind === 'roof' && inB(s) && Math.abs(s.max[1] - 6) < 1e-9);
  near(slab.reduce((a, s) => a + volume(s), 0), (36 - 1.25 * 3.75) * 0.25, 1e-6);
  near(roof.reduce((a, s) => a + volume(s), 0), 36 * 0.25, 1e-6);
  const holeCovered = slab.some((s) => 1.8 > s.min[0] && 1.8 < s.max[0] && -4 > s.min[2] && -4 < s.max[2]);
  assert.equal(holeCovered, false);
  assert.ok(map.solids.some((s) => s.kind === 'wall' && inB(s) && Math.abs(s.min[1] - 6) < 1e-9 && Math.abs(s.max[1] - 6.9) < 1e-9), 'parapet');
});

test('stairs() and ramp(): walkable step sizes, direction, hidden ramp steps', () => {
  for (const dir of ['+x', '-x', '+z', '-z']) {
    const b = arena();
    const res = b.stairs({ at: [0, 0, 0], dir, rise: 3, run: 4.5, width: 1.4, surface: 'metal_plate' });
    near(res.topY, 3);
    const map = b.finish(LOOSE);
    const steps = map.solids.filter((s) => s.kind === 'step');
    assert.equal(steps.length, 15);
    const axis = dir[1] === 'x' ? 0 : 2;
    const sgn = dir[0] === '+' ? 1 : -1;
    steps.sort((p, q) => p.max[1] - q.max[1]);
    steps.forEach((s, i) => {
      near(s.max[1], (i + 1) * 0.2);
      near(s.min[1], 0);
      near(s.max[axis] - s.min[axis], 0.3);
      near(s.max[2 - axis] - s.min[2 - axis], 1.4);
      const centre = (s.min[axis] + s.max[axis]) / 2;
      near(centre, sgn * (i + 0.5) * 0.3);
      assert.ok(s.max[1] - (i ? steps[i - 1].max[1] : 0) <= MOVE.STEP_UP);
      assert.equal(s.flags, SOLID.STEP);
    });
    near(res.top[axis === 0 ? 0 : 1], sgn * 4.5);
  }
  const b = arena();
  b.ramp({ at: [-5, 0, 0], dir: '+x', rise: 1.2, run: 4, width: 2, surface: 'concrete' });
  b.stairs({ at: [5, 0, 5], dir: '-z', rise: 2, run: 3, fill: false });
  const map = b.finish(LOOSE);
  const rampSteps = map.solids.filter((s) => s.kind === 'step' && s.flags & SOLID.NO_RENDER);
  assert.equal(rampSteps.length, 10);
  for (const s of rampSteps) assert.ok(s.max[1] - s.min[1] > 0);
  assert.deepEqual(map.ramps, [{ min: [-5, 0, -1], max: [-1, 1.2, 1], dir: '+x', surface: 'concrete', tint: SURFACES.concrete.tints[0] }]);
  const open = map.solids.filter((s) => s.kind === 'step' && !(s.flags & SOLID.NO_RENDER));
  assert.ok(open.every((s) => s.max[1] - s.min[1] <= 0.21), 'open treads are thin');
  assert.throws(() => arena().stairs({ at: [0, 0, 0], dir: '+x', rise: 3, run: 3, steps: 4 }), /too tall/);
  assert.throws(() => arena().stairs({ at: [0, 0, 0], dir: 'up', rise: 1, run: 1 }), /bad dir/);
});

test('prop(), decal(), light(), spawn(), zone() and friends', () => {
  const b = arena();
  const i0 = b.prop('container_20', 0, 0, 5, 90, { variant: 'green' });
  const i1 = b.prop('traffic_cone', 3, 0, 3, 33);
  // A sign board's panel blocks sight, so it turns in quarter turns (the cone shows any yaw).
  const i2 = b.prop('sign_board', -3, 0, 3, 90, { text: 'DEPOT 4' });
  const i3 = b.prop('burning_barrel', 5, 0, -5);
  b.prop('burning_barrel', 6, 0, -5, 0, { light: false });
  assert.deepEqual([i0, i1, i2, i3], [0, 1, 2, 3]);
  assert.throws(() => arena().prop('container_20', 0, 0, 0, 45), /90 degree/);
  assert.throws(() => arena().prop('nope', 0, 0, 0), /unknown prop/);
  assert.throws(() => arena().prop('barrel', 0, 0, 0, 0, { variant: 'pink' }), /no variant/);
  assert.throws(() => arena().decal('sticker', [0, 0, 0]), /unknown kind/);
  assert.throws(() => arena().light([0, 3, 0], { fixture: 'disco' }), /unknown fixture/);
  assert.throws(() => arena().spawn('gamma', 0, 0, 0), /bad team/);
  assert.throws(() => arena().box([0, 0, 0], [1, 1, 1], 'cheese'), /unknown surface/);
  assert.throws(() => arena().box([0, 0, 0], [1, 0, 1], 'concrete'), /degenerate/);
  assert.throws(() => new MapBuilder({ id: 'x', name: 'X' }).ground('concrete'), /bounds/);
  b.decal('arrow', [1, 0, 1], { size: [2, 1], rot: 90, color: 0xffffff, opacity: 0.5 });
  b.decal('poster', [0, 1.5, -10], { normal: [0, 0, 1], text: 'NOTICE' });
  b.light([0, 3, 0], { kind: 'spot', dir: [0, -2, 0], intensity: 80, range: 12, fixture: 'flood' });
  b.cable([-5, 6, 0], [5, 6, 0], { sag: 0.8 });
  b.water(-0.2, [5, 5], [-5, -5]);
  b.spawn('alpha', -8, 0, -8, -90, { ffa: true });
  b.spawn('bravo', 8, 0, 8, 90);
  b.spawn('ffa', 0, 0, -8, 180);
  b.zone('mid', 'MIDDLE', [-3, -3], [3, 3]);
  b.trim([-1, 0, -9], [1, 0.1, -8.9], 'wood_planks');
  b.minimap(-12, -12, 12, 12);
  b.lighting({ exposure: 1.3, sunDir: [0, 10, 0], windDir: [3, 4], grade: { contrast: 1.2 } });
  const map = b.finish(LOOSE);
  near(map.props[0].yaw, Math.PI / 2);
  assert.equal(map.props[0].variant, 'green');
  near(map.props[1].yaw, (33 * Math.PI) / 180);
  assert.equal(map.props[2].text, 'DEPOT 4');
  assert.ok(PROPS.traffic_cone.variants.includes(map.props[1].variant));
  const cont = map.solids.find((s) => s.prop === 0);
  near(cont.max[0] - cont.min[0], 2.44);
  near(cont.max[2] - cont.min[2], 6.06);
  assert.equal(map.solids.filter((s) => s.prop === 1 || s.prop === 2).length, 0, 'decorative props add no collision');
  assert.equal(map.lights.filter((l) => l.fixture === 'fire').length, 1, 'one barrel light suppressed');
  assert.deepEqual(map.lights.find((l) => l.fixture === 'fire').pos, [5, 1.2, -5]);
  const spot = map.lights.find((l) => l.kind === 'spot');
  assert.deepEqual(spot.dir, [0, -1, 0]);
  near(map.decals[0].rot, Math.PI / 2);
  assert.deepEqual(map.decals[0].size, [2, 1]);
  assert.equal(map.decals[0].color, 0xffffff);
  assert.equal(map.decals[1].color, -1);
  assert.equal(map.decals[1].text, 'NOTICE');
  assert.deepEqual(map.cables, [{ a: [-5, 6, 0], b: [5, 6, 0], sag: 0.8, thickness: 0.03 }]);
  assert.deepEqual(map.water, { y: -0.2, min: [-5, -5], max: [5, 5] });
  assert.equal(map.spawns.alpha.length, 1);
  assert.equal(map.spawns.ffa.length, 2);
  near(map.spawns.alpha[0].yaw, -Math.PI / 2);
  near(map.spawns.bravo[0].yaw, Math.PI / 2);
  assert.deepEqual(map.zones, [{ id: 'mid', name: 'MIDDLE', min: [-3, -3], max: [3, 3] }]);
  const trim = map.solids.find((s) => s.kind === 'trim');
  assert.equal(trim.flags, SOLID.PLAYER_PASS | SOLID.BULLET_PASS);
  assert.deepEqual(map.minimap, { minX: -12, minZ: -12, maxX: 12, maxZ: 12 });
  assert.equal(map.lighting.exposure, 1.3);
  assert.deepEqual(map.lighting.sunDir, [0, 1, 0]);
  near(map.lighting.windDir[0], 0.6);
  assert.equal(map.lighting.grade.contrast, 1.2);
  assert.equal(map.lighting.grade.vignette, DEFAULT_LIGHTING.grade.vignette, 'unspecified grade fields keep defaults');
  assert.equal(map.cinematic.length, 4, 'default cinematic shots are generated');
  assert.throws(() => b.finish(LOOSE), /already finished/);
});

test('mirror(): point symmetry reflects geometry, rotates props and swaps teams', () => {
  const b = arena();
  let passes = 0;
  b.mirror('point', (m, mirrored) => {
    passes++;
    assert.equal(m.isMirrored, mirrored);
    m.box([2, 0, 1], [4, 2, 3], 'brick');
    m.prop('sedan', 6, 0, 6, 0);
    m.spawn('alpha', -8, 0, -6, -90);
    m.spawn('ffa', -8, 0, 2, 0);
    m.stairs({ at: [-9, 0, 5], dir: '+z', rise: 1, run: 1.5, steps: 5 });
    m.ramp({ at: [5, 0, -8], dir: '+x', rise: 0.6, run: 2, width: 1 });
    m.zone(mirrored ? 'b_side' : 'a_side', mirrored ? 'B SIDE' : 'A SIDE', [-10, -10], [0, 0]);
    m.light([3, 2.5, 2], { kind: 'spot', dir: [1, -1, 0] });
    m.decal('arrow', [1, 0, 1], { rot: 0 });
  });
  assert.equal(passes, 2);
  assert.throws(() => b.mirror('point', (m) => m.mirror('x', () => {})), /nesting/);
  assert.throws(() => arena().mirror('diag', () => {}), /bad mode/);
  const map = b.finish(LOOSE);
  const bricks = map.solids.filter((s) => s.surface === 'brick');
  assert.deepEqual(bricks.map((s) => [s.min, s.max]), [[[2, 0, 1], [4, 2, 3]], [[-4, 0, -3], [-2, 2, -1]]]);
  assert.deepEqual([map.props[1].x, map.props[1].z], [-6, -6]);
  near(Math.abs(map.props[1].yaw), Math.PI);
  assert.equal(map.spawns.alpha.length, 1);
  assert.equal(map.spawns.bravo.length, 1);
  assert.deepEqual([map.spawns.bravo[0].x, map.spawns.bravo[0].z], [8, 6]);
  near(map.spawns.bravo[0].yaw, Math.PI / 2);
  assert.equal(map.spawns.ffa.length, 2);
  assert.deepEqual(map.zones.map((z) => [z.id, z.min, z.max]), [['a_side', [-10, -10], [0, 0]], ['b_side', [0, 0], [10, 10]]]);
  assert.deepEqual(map.ramps.map((r) => r.dir), ['+x', '-x']);
  assert.deepEqual(map.ramps[1].min, [-7, 0, 7.5]);
  near(map.lights[1].dir[0], -Math.SQRT1_2);
  near(Math.abs(map.decals[1].rot), Math.PI);
  // Every authored solid has a point-mirrored twin.
  const key = (s) => `${s.min.join(',')}|${s.max.join(',')}`;
  const keys = new Set(map.solids.map(key));
  for (const s of map.solids.filter((x) => x.kind === 'step' || x.surface === 'brick' || x.kind === 'prop')) {
    const twin = { min: [-s.max[0], s.min[1], -s.max[2]].map((v) => v + 0), max: [-s.min[0], s.max[1], -s.min[2]].map((v) => v + 0) };
    assert.ok(keys.has(key(twin)), `twin of ${key(s)}`);
  }
});

test('mirror(): axis modes', () => {
  const bx = arena();
  bx.mirror('x', (m) => { m.box([2, 0, 1], [4, 2, 3], 'brick'); m.spawn('alpha', -6, 0, 5, -90); }, { cx: 1 });
  const mx = bx.finish(LOOSE);
  assert.deepEqual(mx.solids.filter((s) => s.surface === 'brick').map((s) => [s.min, s.max]), [[[2, 0, 1], [4, 2, 3]], [[-2, 0, 1], [0, 2, 3]]]);
  near(mx.spawns.bravo[0].x, 8);
  near(mx.spawns.bravo[0].yaw, Math.PI / 2);
  const bz = arena();
  bz.mirror('z', (m) => { m.spawn('alpha', 0, 0, -8, 0); m.stairs({ at: [0, 0, 2], dir: '+z', rise: 0.4, run: 0.6, steps: 2 }); }, { swapTeams: false });
  const mz = bz.finish(LOOSE);
  assert.equal(mz.spawns.alpha.length, 2);
  assert.equal(mz.spawns.bravo.length, 0);
  near(Math.abs(mz.spawns.alpha[1].yaw), Math.PI);
  near(mz.spawns.alpha[1].z, 8);
  const steps = mz.solids.filter((s) => s.kind === 'step');
  assert.equal(steps.length, 4);
  assert.ok(steps.some((s) => s.max[2] <= -2 + 1e-9));
});

test('stretch(): seams open space, boxes across them stretch, everything else moves whole', () => {
  const seams = [[3, 2]];
  assert.equal(stretchCoord(seams, 1), 1);
  assert.equal(stretchCoord(seams, 4), 6);
  assert.equal(stretchCoord(seams, -4), -6);
  assert.equal(unstretchCoord(seams, 6), 4);
  assert.equal(unstretchCoord(seams, 4), 3, 'inside the new space: on the seam');
  assert.equal(unstretchCoord(seams, -1), -1);

  const b = new MapBuilder({ id: 's', name: 'S' });
  b.stretch({ x: [[3, 2]], z: [[4, 1]] });
  b.bounds([-10, -0.5, -10], [10, 8, 10]);
  b.ground('concrete');
  b.seal();
  b.mirror('x', (m) => {
    m.box([1, 0, -1], [5, 1, 1], 'brick'); // across x = 3: stretches
    m.prop('crate_wood_m', 6, 0, 0); // beyond the seam: moves whole
    m.spawn('alpha', 8, 0, 6, 90);
  });
  b.light([0, 3, 7]);
  b.zone('all', 'ALL', [-10, -10], [10, 10]);
  b.world((w) => w.box([3.5, 0, 6], [4.5, 1, 6.5], 'concrete')); // placed in the new space directly
  const map = b.finish(LOOSE);
  assert.deepEqual(map.bounds.min, [-12, -0.5, -11]);
  assert.deepEqual(map.bounds.max, [12, 8, 11]);
  const bricks = map.solids.filter((s) => s.surface === 'brick').map((s) => [s.min[0], s.max[0]]).sort((p, q) => p[0] - q[0]);
  assert.deepEqual(bricks, [[-7, -1], [1, 7]], 'a box across the seam grows by the gap, its twin too');
  const crates = map.props.filter((p) => p.type === 'crate_wood_m').map((p) => p.x).sort((p, q) => p - q);
  assert.deepEqual(crates, [-8, 8]);
  near(map.spawns.alpha[0].x, 10);
  near(map.spawns.alpha[0].z, 7);
  near(map.lights[0].pos[2], 8);
  assert.deepEqual([map.zones[0].min, map.zones[0].max], [[-12, -11], [12, 11]]);
  assert.ok(map.solids.some((s) => s.surface === 'concrete' && s.min[0] === 3.5 && s.max[2] === 6.5), 'world() takes coordinates as they are');
  const ground = map.solids.find((s) => s.kind === 'floor');
  assert.deepEqual([ground.min[0], ground.max[0]], [-14, 14], 'the ground follows the stretched bounds once');

  // Stairs, ramps, doors and windows cannot be stretched: the builder refuses a seam through one.
  const stair = new MapBuilder({ id: 't', name: 'T' });
  stair.stretch({ x: [[3, 2]] });
  stair.bounds([-10, -0.5, -10], [10, 8, 10]);
  assert.throws(() => stair.stairs({ at: [2, 0, 0], dir: '+x', rise: 1, run: 2 }), /crosses the seam x = 3/);
  assert.throws(() => stair.wall([0, 5], [6, 5], { openings: [{ at: 3, width: 1.2 }] }), /a door crosses the seam/);
  stair.stairs({ at: [3.5, 0, 0], dir: '+x', rise: 1, run: 2 }); // clear of the seam: fine
  assert.throws(() => new MapBuilder({ id: 'u', name: 'U' }).bounds([-1, 0, -1], [1, 1, 1]).stretch({ x: [[1, 1]] }), /before bounds/);
});

test('perimeter() builds visible walls on the bounds and seals the map', () => {
  const b = new MapBuilder({ id: 'p', name: 'P' });
  b.bounds([-5, -0.5, -5], [5, 6, 5]);
  b.ground('dirt', { tint: 1 });
  b.perimeter({ height: 3, thickness: 0.5, surface: 'brick', sides: 'ns' });
  const map = b.finish(LOOSE);
  const walls = map.solids.filter((s) => s.kind === 'wall');
  assert.equal(walls.length, 2);
  assert.ok(walls.every((s) => s.surface === 'brick' && Math.abs(s.max[1] - 3) < 1e-9));
  assert.ok(walls.some((s) => Math.abs(s.max[2] - -5) < 1e-9) && walls.some((s) => Math.abs(s.min[2] - 5) < 1e-9), 'inner faces lie on the bounds');
  assert.equal(map.solids.filter((s) => s.kind === 'barrier').length, 5);
  assert.equal(map.solids[0].tint, SURFACES.dirt.tints[1]);
  const open = new MapBuilder({ id: 'o', name: 'O' });
  open.bounds([-5, -0.5, -5], [5, 6, 5]);
  open.ground('dirt');
  assert.throws(() => open.finish(LOOSE), /not sealed/);
});

test('map registry tolerates missing map files and falls back to the dev map', async () => {
  assert.deepEqual(MAP_IDS, ['drydock', 'sandhaven', 'railyard', 'cordon', 'bluestone', 'foundry', 'beacon', 'graveyard', 'testrange']);
  const metas = await initMaps({ build: true });
  assert.deepEqual(metas.map((m) => m.id), ['drydock', 'sandhaven', 'railyard', 'cordon', 'bluestone', 'foundry', 'beacon', 'graveyard', 'testrange']);
  assert.equal(isMapAvailable('testrange'), true);
  assert.equal(isMapId('drydock'), true);
  assert.equal(isMapId('nope'), false);
  assert.equal(isMapAvailable('nope'), false);
  assert.deepEqual(listMaps().map((m) => m.id), ['drydock', 'sandhaven', 'railyard', 'cordon', 'bluestone', 'foundry', 'beacon', 'graveyard'], 'dev maps are hidden by default (only the Proving Ground is dev-only)');
  assert.deepEqual(selectableMaps().map((m) => m.id), ['drydock', 'sandhaven', 'railyard', 'cordon', 'bluestone', 'foundry', 'beacon'], 'the competitive rotation excludes Graveyard');
  assert.deepEqual(selectableMaps('zombies').map((m) => m.id), ['graveyard'], 'Graveyard mode offers only its own map');
  assert.equal(getMapMeta('testrange').devOnly, true);
  assert.equal(getMapMeta('nope'), null);
  const selectable = selectableMaps();
  assert.ok(selectable.length >= 1);
  assert.ok(selectable.every((m) => m.available));
  const real = metas.filter((m) => m.available && !m.devOnly);
  if (real.length === 0) {
    assert.deepEqual(selectable.map((m) => m.id), ['testrange'], 'only the dev map exists yet');
    assert.equal(defaultMapId(), 'testrange');
  } else {
    assert.ok(selectable.every((m) => !m.devOnly));
    assert.deepEqual(real.map((m) => m.id).filter((id) => id !== 'graveyard'), ['drydock', 'sandhaven', 'railyard', 'cordon', 'bluestone', 'foundry', 'beacon'], 'the rotation: Cordon and Bluestone joined it on the owner\'s word (2026-12-06), and Beacon Point with the seventh map (2026-12-07); Graveyard is co-op only');
    assert.equal(defaultMapId(), 'drydock');
  }
  for (const m of metas) {
    if (m.available) {
      const def = getMap(m.id);
      assert.equal(def.id, m.id);
      assert.equal(await loadMap(m.id), def, 'maps are built once and cached');
      assert.deepEqual(validateMap(def), [], `${m.id} is valid`);
    } else {
      assert.ok(getMapError(m.id).length > 0);
      assert.throws(() => getMap(m.id), /not available/);
      await assert.rejects(loadMap(m.id));
    }
  }
  await assert.rejects(loadMap('nope'), /Unknown map/);
  assert.throws(() => getMap('nope'), /Unknown map/);
  registerMap({ id: 'unit_registered', name: 'Unit' }, () => { const b = arena('unit_registered'); return b.finish(LOOSE); });
  assert.equal(isMapAvailable('unit_registered'), true);
  assert.equal(getMap('unit_registered').id, 'unit_registered');
  assert.equal(listMaps().some((m) => m.id === 'unit_registered'), false, 'registered maps default to dev-only');
});

test('map registry: concurrent loads share one import, and the Vite glob names every catalogue file', async () => {
  // loadMap while initMaps is still importing must wait for that import, not report "not available".
  const [, def] = await Promise.all([initMaps(), loadMap('testrange')]);
  assert.equal(def.id, 'testrange');
  assert.equal(await loadMap('testrange'), def, 'built once, then cached');
  // Behavioural (Tier 6.1 conversion): the catalogue the glob feeds is what initMaps loaded —
  // every id initMaps() resolved is available, selectable excludes exactly the dev-only
  // testrange/graveyard pair the catalogue declares, and the full literal list is present.
  // (The glob literal itself is bundler syntax with no Node-observable seam; its EFFECT —
  // these nine maps loading — is what is asserted here and in CI's build.)
  assert.deepEqual(MAP_IDS, ['drydock', 'sandhaven', 'railyard', 'cordon', 'bluestone', 'foundry', 'beacon', 'graveyard', 'testrange'], 'the catalogue initMaps loaded');
  assert.ok(MAP_IDS.every((id) => availableMapIds().includes(id)), 'every catalogued map built available');
  assert.deepEqual(selectableMaps().map((m) => m.id), ['drydock', 'sandhaven', 'railyard', 'cordon', 'bluestone', 'foundry', 'beacon'], 'selectable is the seven competitive maps');
});
