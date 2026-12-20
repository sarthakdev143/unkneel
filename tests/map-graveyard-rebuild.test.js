// Graveyard rebuild gates (docs/GRAVEYARD-REBUILD.md §§3,6): the from-scratch
// cemetery must fit its boss, keep every light out of solid masonry, tile its
// zones, and spawn survivors/director anchors from map data. Phase (a)
// blockout gates; dressing-density gates land with phase (b).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { spawnReachability } from '../shared/maps/reach.js';
import { zombieStats } from '../server/zombies.js';

let map;
before(async () => {
  await initMaps({ build: true });
  map = await loadMap('graveyard');
});

test('bounds and zones tile the 64x64 lot (brief zones)', () => {
  assert.deepEqual([map.bounds.min[0], map.bounds.max[0]], [-32, 32]);
  assert.deepEqual([map.bounds.min[2], map.bounds.max[2]], [-32, 32]);
  const ids = map.zones.map((z) => z.id).sort();
  assert.deepEqual(ids, ['bell', 'chapel', 'courtyard', 'crypts', 'gate', 'keeper', 'mausoleum', 'tombs']);
});

test('every door admits the boss: width >= 1.8 m and head >= boss height + 0.25', () => {
  const boss = zombieStats('undertaker', 1);
  const doors = map.openings.filter((o) => o.kind === 'door');
  assert.ok(doors.length >= 8, `blockout has doors (${doors.length})`);
  for (const d of doors) {
    const head = d.y + d.height / 2;
    assert.ok(d.width >= 1.8, `door at (${d.x},${d.z}) width ${d.width} >= 1.8`);
    assert.ok(head >= boss.height + 0.25, `door at (${d.x},${d.z}) head ${head.toFixed(2)} >= boss+0.25`);
    assert.ok(d.width >= boss.half * 2 + 0.5, `door at (${d.x},${d.z}) width clears boss hull`);
  }
});

test('boss kinds are resized to the door rule (brief B-1)', () => {
  assert.ok(zombieStats('undertaker', 1).height <= 2.2, 'undertaker height <= 2.20');
  assert.ok(zombieStats('undertaker', 1).half <= 0.42, 'undertaker half <= 0.42');
  assert.ok(zombieStats('bloater', 1).half <= 0.42, 'bloater half <= 0.42');
});

test('no light is entombed inside a solid; count within the cap', () => {
  assert.ok(map.lights.length <= 12, `${map.lights.length} lights <= 12`);
  for (const l of map.lights) {
    const [x, y, z] = l.pos;
    const inside = map.solids.some((s) => x > s.min[0] + 0.01 && x < s.max[0] - 0.01 && y > s.min[1] + 0.01 && y < s.max[1] - 0.01 && z > s.min[2] + 0.01 && z < s.max[2] - 0.01);
    assert.equal(inside, false, `light at (${x},${y},${z}) is not inside masonry`);
  }
});

test('bell terrace is solid to the ground at y=2 (no crawlspace underneath)', () => {
  const slab = map.solids.find((s) => s.min[0] <= -9 && s.max[0] >= 9 && s.min[2] <= -27 && s.max[2] >= -19 && Math.abs(s.max[1] - 2) < 1e-6 && s.min[1] === 0);
  assert.ok(slab, 'a solid terrace slab covers the boss arena to y=2');
});

test('density floors (brief D-1): props >= 200, decals >= 220, solids <= 1200', () => {
  assert.ok(map.props.length >= 200, `props ${map.props.length} >= 200`);
  assert.ok(map.decals.length >= 220, `decals ${map.decals.length} >= 220`);
  assert.ok(map.solids.length <= 1200, `solids ${map.solids.length} <= 1200`);
});

test('spawns: 8 survivor, 16 director anchors, >=16 ffa', () => {
  assert.equal(map.spawns.alpha.length, 8);
  assert.equal(map.spawns.bravo.length, 16);
  assert.ok(map.spawns.ffa.length >= 16);
});

test('every spawn can walk to every other spawn and back', () => {
  const r = spawnReachability(map);
  assert.deepEqual(r.unplaced, []);
  assert.deepEqual(r.unreachable, []);
  assert.equal(r.ok, true);
  assert.equal(r.spawns.length, map.spawns.alpha.length + map.spawns.bravo.length + map.spawns.ffa.length);
});
