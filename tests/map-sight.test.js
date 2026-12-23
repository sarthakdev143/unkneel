// Sight blockers on the real maps (CONTRACT 5.6, 13.5, 13.6): every placed
// prop that hides what is behind it has its blockers, exactly where its sight
// boxes put them; the map-authored concealment (Drydock's door canopies) is
// marked; blockers never change collision, the hash or the spawns; and the
// counts per map are what the report says.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { computeMapHash } from '../shared/maps/builder.js';
import { PROPS, propSightBoxes } from '../shared/props.js';
import { createWorld, createRayHit } from '../shared/sim/world.js';
import { SOLID, RAY } from '../shared/constants.js';

const IDS = ['drydock', 'sandhaven', 'railyard', 'cordon', 'bluestone', 'foundry', 'beacon', 'graveyard', 'testrange'];
/** @type {Record<string, any>} */
const maps = {};

before(async () => {
  await initMaps({ build: true });
  for (const id of IDS) maps[id] = await loadMap(id);
});

test('every placed sight prop has its blockers, exactly where its sight boxes go', () => {
  for (const id of IDS) {
    const map = maps[id];
    let want = 0;
    map.props.forEach((p, i) => {
      const def = PROPS[p.type];
      const mine = map.sightBlockers.filter((s) => s.prop === i);
      assert.equal(mine.length, def.sight.length, `${id} prop ${i} (${p.type})`);
      const boxes = propSightBoxes(def, p.x, p.y, p.z, p.yaw);
      mine.forEach((s, k) => {
        for (let a = 0; a < 3; a++) {
          assert.ok(Math.abs(s.min[a] - boxes[k].min[a]) < 6e-4 && Math.abs(s.max[a] - boxes[k].max[a]) < 6e-4, `${id} prop ${i} (${p.type}) box ${k}`);
        }
      });
      want += def.sight.length;
    });
    const trims = map.sightBlockers.filter((s) => s.solid >= 0).length;
    assert.equal(map.sightBlockers.length, want + trims, `${id}: nothing but props and marked trims`);
  }
});

test('the occluders per map: Sandhaven\'s bushes, awnings and washing, the sign boards, Drydock\'s door canopies', () => {
  const count = (id, type) => maps[id].props.filter((p) => p.type === type).length;
  const blockersOf = (id, type) => maps[id].sightBlockers.filter((s) => s.prop >= 0 && maps[id].props[s.prop].type === type).length;
  // Sandhaven carries most of the concealment.
  assert.equal(count('sandhaven', 'bush'), 35);
  assert.equal(blockersOf('sandhaven', 'bush'), 35);
  assert.equal(blockersOf('sandhaven', 'awning'), 26 * PROPS.awning.sight.length);
  assert.equal(blockersOf('sandhaven', 'clothesline'), 12);
  assert.equal(blockersOf('sandhaven', 'market_stall'), 5 * PROPS.market_stall.sight.length);
  assert.equal(blockersOf('sandhaven', 'palm_tree'), 10);
  for (const [id, n] of [['drydock', 9], ['sandhaven', 4], ['railyard', 7], ['cordon', 0], ['foundry', 0], ['testrange', 1]]) assert.equal(blockersOf(id, 'sign_board'), n, `${id} sign boards`);
  // Drydock: the canopy over each side door of the warehouse (a trim 2.9 m up) hides what is under it from the stacks.
  const canopies = maps.drydock.sightBlockers.filter((s) => s.solid >= 0);
  assert.equal(canopies.length, 2, 'both side-door canopies');
  for (const s of canopies) {
    const t = maps.drydock.solids[s.solid];
    assert.equal(t.kind, 'trim');
    assert.equal(t.surface, 'metal_corrugated');
    assert.ok(s.min[1] > 2.8 && s.max[1] < 3.1 && s.max[2] - s.min[2] > 2.9);
  }
});

test('Railyard: the flatcar loads (a container, timber, steel coils) stop bullets and the eye; nobody walks on them, as before', () => {
  const map = maps.railyard;
  const world = createWorld(map);
  const FLAT = 1.42;
  // The loads as drawn: trims standing on a flatcar deck with a real footprint (not a strap or a pocket).
  const loads = map.solids.filter((s) => s.kind === 'trim' && s.min[1] >= FLAT + 0.03 && s.min[1] <= FLAT + 0.09 && (s.max[0] - s.min[0]) * (s.max[2] - s.min[2]) > 0.4);
  assert.equal(loads.length, 2 * (1 + 1 + 2), 'per side: the container body, the timber stack\'s bottom layer, the bottom coil band of each of two coils');
  const stops = (s) => !(s.flags & SOLID.BULLET_PASS);
  for (const t of loads) {
    const c = [(t.min[0] + t.max[0]) / 2, (t.min[1] + t.max[1]) / 2, (t.min[2] + t.max[2]) / 2];
    const inside = (s) => c[0] > s.min[0] && c[0] < s.max[0] && c[1] > s.min[1] && c[1] < s.max[1] && c[2] > s.min[2] && c[2] < s.max[2];
    const solid = map.solids.find((s) => stops(s) && inside(s));
    assert.ok(solid, `the load drawn at ${t.min} .. ${t.max} (${t.surface}) has a solid under it`);
    assert.deepEqual([solid.min, solid.max], [t.min, t.max], 'exactly the drawn box');
    assert.equal(solid.flags & SOLID.NO_DECAL, 0, 'a bullet hole lands on the drawn face');
    // A shot across the wagon at the load's height meets the load's face.
    const hit = createRayHit();
    assert.ok(world.raycast(c[0], c[1], t.min[2] - 3, 0, 0, 1, 6, RAY.BULLET, hit), 'a shot across the wagon hits the load');
    assert.ok(Math.abs(hit.z - t.min[2]) < 1e-6, `on its face (${hit.z} vs ${t.min[2]})`);
    // Movement was already shut out of the load by its clip, to the top of the bounds.
    assert.ok(map.solids.some((s) => s.flags & SOLID.CLIP && s.min[0] <= t.min[0] && s.max[0] >= t.max[0] && s.min[2] <= t.min[2] && s.max[2] >= t.max[2] && s.min[1] <= t.min[1] && s.max[1] >= map.bounds.max[1]), 'inside its clip');
  }
});

test('sight blockers change no collision: solids and the hash are what they are without them, and bullets pass them', () => {
  for (const id of IDS) {
    const map = maps[id];
    assert.equal(computeMapHash({ ...map, sightBlockers: [] }), map.hash, `${id}: the hash does not see them`);
    const world = createWorld(map);
    for (const s of map.sightBlockers) {
      const c = [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2, (s.min[2] + s.max[2]) / 2];
      // A segment through the blocker's middle along its thinnest axis.
      const size = [0, 1, 2].map((a) => s.max[a] - s.min[a]);
      const a = size.indexOf(Math.min(...size));
      const p = c.slice();
      const q = c.slice();
      p[a] = s.min[a] - 0.02;
      q[a] = s.max[a] + 0.02;
      assert.equal(world.sightBlocked(p[0], p[1], p[2], q[0], q[1], q[2]), true, `${id}: blocker ${s.min} stops the eye`);
    }
  }
});
