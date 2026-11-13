import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MapBuilder } from '../shared/maps/builder.js';
import { loadMap } from '../shared/maps/index.js';
import { buildReachGrid, spawnReachability } from '../shared/maps/reach.js';
import { mapPlanSvg } from '../shared/maps/plan.js';
import { initMaps, MAP_IDS } from '../shared/maps/index.js';
import { MOVE } from '../shared/constants.js';

const MANTLE = Object.freeze({ rise: MOVE.MANTLE_MAX, top: MOVE.MANTLE_TOP });
/** Apex of a standing jump (CONTRACT 5.2 rule 7). */
const JUMP_APEX = (MOVE.JUMP_VELOCITY * MOVE.JUMP_VELOCITY) / (2 * MOVE.GRAVITY) - 0.055;

test('the mantle option climbs low cover only: up to MANTLE_MAX, never past MANTLE_TOP', () => {
  const reaches = (build) => {
    const def = arena(build);
    const grid = buildReachGrid(def, { mantle: MANTLE });
    const from = grid.nodeAt(-8, 0, -8);
    const seen = grid.flood(from);
    return (x, y, z) => {
      const n = grid.nodeAt(x, y, z, 0.05);
      return n >= 0 && seen[n] === 1;
    };
  };
  let r = reaches((b) => b.box([2, 0, 2], [5, 1.3, 5], 'concrete'));
  assert.ok(r(3.5, 1.3, 3.5), '1.3 m cover is mantled');
  r = reaches((b) => b.box([2, 0, 2], [5, 1.7, 5], 'concrete'));
  assert.ok(!r(3.5, 1.7, 3.5), '1.7 m is too high');
  r = reaches((b) => {
    b.box([-10, 0, 0], [10, 1.0, 10], 'concrete'); // a deck everyone can jump onto
    b.box([2, 1.0, 2], [5, 2.3, 5], 'concrete'); // a 1.3 m block on it: top above MANTLE_TOP
  });
  assert.ok(r(0, 1.0, 1), 'the deck');
  assert.ok(!r(3.5, 2.3, 3.5), 'cover standing on a deck is not low cover');
});

test('maps: mantling opens no container tops, roofs or anything else at their height', async () => {
  await initMaps({ build: true });
  for (const id of MAP_IDS) {
    const def = await loadMap(id);
    const sp = def.spawns.alpha[0] || def.spawns.ffa[0];
    // What the real jump reaches today, and what a mantle adds to it.
    const base = buildReachGrid(def, { jump: JUMP_APEX });
    const seenBase = base.flood(base.nodeAt(sp.x, sp.y, sp.z));
    const grid = buildReachGrid(def, { jump: JUMP_APEX, mantle: MANTLE });
    const seen = grid.flood(grid.nodeAt(sp.x, sp.y, sp.z));
    let added = 0;
    let highest = 0;
    const pos = [];
    for (let n = 0; n < grid.nodeCount; n++) {
      if (!seen[n]) continue;
      grid.nodePos(n, pos);
      const m = base.nodeAt(pos[0], pos[1], pos[2], 0.05);
      if (m >= 0 && seenBase[m]) continue;
      added++;
      if (pos[1] > highest) highest = pos[1];
    }
    assert.ok(added > 0, `${id}: mantling reaches some cover a jump does not`);
    assert.ok(highest < 2.45, `${id}: nothing it adds is as high as a container (2.59 m): highest ${highest.toFixed(2)} m`);
  }
});

function arena(extra) {
  const b = new MapBuilder({ id: 'arena', name: 'Arena' });
  b.bounds([-10, -0.5, -10], [10, 8, 10]);
  b.ground('concrete');
  b.perimeter({ height: 4 });
  b.spawn('alpha', -8, 0, -8, 0);
  extra(b);
  return b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
}

test('testrange: every spawn reaches every other spawn (both storeys, platform, ramp, stairs)', async () => {
  const def = await loadMap('testrange');
  const r = spawnReachability(def);
  assert.deepEqual(r.unplaced, []);
  assert.deepEqual(r.unreachable, []);
  assert.ok(r.ok);
  assert.equal(r.spawns.length, def.spawns.alpha.length + def.spawns.bravo.length + def.spawns.ffa.length);
  assert.ok(new Set(r.spawns.map((s) => Math.round(s.y * 10))).size >= 3, 'spawns on several levels are covered');
  // The grid is reusable: the upper office floor is reachable from the yard.
  const grid = buildReachGrid(def);
  const from = grid.nodeAt(def.spawns.alpha[0].x, def.spawns.alpha[0].y, def.spawns.alpha[0].z);
  const seen = grid.flood(from);
  const upstairs = grid.nodeAt(13, 3.2, -8);
  assert.ok(upstairs >= 0 && seen[upstairs] === 1);
  assert.ok(Math.abs(grid.nodePos(upstairs)[1] - 3.2) < 0.01);
});

test('walls, heights and gaps are judged like the player hull would', () => {
  // A spawn sealed inside a room without a door is reported in both directions.
  let def = arena((b) => {
    b.room([2, 2], [6, 6], { height: 3 });
    b.spawn('bravo', 4, 0, 4, 0);
  });
  let r = spawnReachability(def);
  assert.equal(r.ok, false);
  assert.deepEqual(r.unreachable, [['alpha[0]', 'bravo[0]'], ['bravo[0]', 'alpha[0]']]);

  // The same room with a 1.0 m door is fine.
  def = arena((b) => {
    b.room([2, 2], [6, 6], { height: 3, openings: { n: [{ at: 2, width: 1.0 }] } });
    b.spawn('bravo', 4, 0, 4, 0);
  });
  assert.equal(spawnReachability(def).ok, true);

  // A 0.5 m slot is too narrow for the 0.7 m hull.
  def = arena((b) => {
    b.room([2, 2], [6, 6], { height: 3, openings: { n: [{ at: 2, width: 0.5 }] } });
    b.spawn('bravo', 4, 0, 4, 0);
  });
  assert.equal(spawnReachability(def).ok, false);

  // A 1.0 m block can be jumped onto; a 1.6 m block cannot, but you can always drop off it.
  def = arena((b) => {
    b.box([2, 0, 2], [5, 1.0, 5], 'concrete');
    b.spawn('bravo', 3.5, 1.0, 3.5, 0);
  });
  assert.equal(spawnReachability(def).ok, true);
  def = arena((b) => {
    b.box([2, 0, 2], [5, 1.6, 5], 'concrete');
    b.spawn('bravo', 3.5, 1.6, 3.5, 0);
  });
  r = spawnReachability(def);
  assert.deepEqual(r.unreachable, [['alpha[0]', 'bravo[0]']], 'one way only: up is impossible, down is a drop');

  // Stairs make it two-way again.
  def = arena((b) => {
    b.box([2, 0, 2], [5, 1.6, 5], 'concrete');
    b.stairs({ at: [3.5, 0, -1], dir: '+z', rise: 1.6, run: 3 });
    b.spawn('bravo', 3.5, 1.6, 3.5, 0);
  });
  assert.equal(spawnReachability(def).ok, true);

  // A spawn hanging in mid-air has no node.
  def = arena((b) => b.spawn('ffa', 0, 0, 0, 0));
  def.spawns.ffa[0].y = 3;
  r = spawnReachability(def);
  assert.deepEqual(r.unplaced, ['ffa[0]']);
  assert.equal(r.ok, false);
});

test('mapPlanSvg draws a standalone, well-formed plan of any storey', async () => {
  const def = await loadMap('testrange');
  for (const opts of [{}, { y: 3.2, scale: 10, labels: false }]) {
    const svg = mapPlanSvg(def, opts);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && svg.trimEnd().endsWith('</svg>'));
    assert.ok(!/NaN|undefined|Infinity/.test(svg), 'no broken numbers');
    // Text content must be escaped: no raw "<" outside tags.
    assert.ok(!/>[^<]*<=/.test(svg), 'legend text is escaped');
    assert.ok(svg.includes('Proving Ground'));
  }
  const ground = mapPlanSvg(def);
  const spawnMarks = (ground.match(/class="(alpha|bravo|ffa)"/g) || []).length;
  assert.ok(spawnMarks >= 16, `ground-floor spawns are drawn (${spawnMarks})`);
  assert.ok(ground.includes('class="zone"') && ground.includes('class="door"') && ground.includes('crate_wood_m'));
  const upper = mapPlanSvg(def, { y: 3.2 });
  assert.ok((upper.match(/class="(alpha|bravo|ffa)"/g) || []).length < spawnMarks, 'the upper storey shows only its own spawns');
});

test('a drop never passes through a slab: a sealed room under a walkable roof stays unreachable', () => {
  // Stairs lead onto the roof of a doorless room. The roof can be walked on and
  // dropped off, but the spawn inside the room below it must not count as reached.
  const def = arena((b) => {
    b.room([2, 2], [6, 6], { height: 3, ceiling: 'concrete' });
    b.stairs({ at: [-2.6, 0, 4], dir: '+x', rise: 3.2, run: 4.6, width: 1.2, surface: 'concrete' });
    b.spawn('bravo', 4, 0, 4, 0);
    b.spawn('ffa', 4, 3.2, 4, 0);
  });
  const grid = buildReachGrid(def);
  const yard = grid.nodeAt(-8, 0, -8);
  const roof = grid.nodeAt(4, 3.2, 4, 0.3);
  const inside = grid.nodeAt(4, 0, 4, 0.3);
  assert.ok(yard >= 0 && roof >= 0 && inside >= 0 && roof !== inside);
  const seen = grid.flood(yard);
  assert.equal(seen[roof], 1, 'the roof is reached by the stairs');
  assert.equal(seen[inside], 0, 'the room under the roof is sealed');
  const r = spawnReachability(def);
  assert.equal(r.ok, false);
  assert.ok(r.unreachable.some(([from, to]) => from === 'alpha[0]' && to === 'bravo[0]'));
  assert.ok(!r.unreachable.some(([from, to]) => to === 'ffa[0]' || from === 'ffa[0]'), 'the roof spawn is connected both ways');
});
