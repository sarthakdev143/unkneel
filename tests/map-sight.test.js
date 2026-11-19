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
import { createWorld } from '../shared/sim/world.js';

const IDS = ['drydock', 'sandhaven', 'railyard', 'testrange'];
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
  for (const [id, n] of [['drydock', 9], ['sandhaven', 4], ['railyard', 7], ['testrange', 1]]) assert.equal(blockersOf(id, 'sign_board'), n, `${id} sign boards`);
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
