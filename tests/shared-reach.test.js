import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MapBuilder } from '../shared/maps/builder.js';
import { loadMap } from '../shared/maps/index.js';
import { buildReachGrid, spawnReachability } from '../shared/maps/reach.js';
import { mapPlanSvg } from '../shared/maps/plan.js';
import { initMaps, MAP_IDS } from '../shared/maps/index.js';
import { MOVE, SOLID } from '../shared/constants.js';
import { createWorld } from '../shared/sim/world.js';

/** Apex of a standing jump (CONTRACT 5.2 rule 7). */
const JUMP_APEX = (MOVE.JUMP_VELOCITY * MOVE.JUMP_VELOCITY) / (2 * MOVE.GRAVITY) - 0.055;
/** A mantle from the ground, or a jump and an air mantle at its top; never onto a ledge above MANTLE_TOP. */
const MANTLE = Object.freeze({ rise: Math.max(MOVE.MANTLE_MAX, JUMP_APEX + MOVE.MANTLE_MAX_AIR), top: MOVE.MANTLE_TOP + MOVE.MANTLE_TOP_SLACK });
/** Lowest container top on the maps: nothing a mantle opens may come near it. */
const CONTAINER_TOP = 2.59;

/**
 * Grow `seen` (nodes of `grid`) by every gap jump from the nodes in `from`, and by walking from where
 * they land, until nothing new is found (`once`: one jump from `from`, no further ones). Generous to
 * the player in speed (any take-off speed up to SLIDE_SPEED, in any direction, from anywhere: no
 * run-up needed), hull (crouched) and arc (the sim's, CONTRACT 5.2 rule 7: up at GRAVITY to the apex,
 * down at GRAVITY × FALL_GRAVITY_MULT), but a jump is a straight line seen from
 * above whose path must be free of solids, so a jump that curves round a corner in the air is not
 * found. Returns the nodes it added.
 */
function jumpClosure(def, grid, seen, from, { once = false } = {}) {
  const world = createWorld(def);
  const g = MOVE.GRAVITY;
  const v0 = Math.sqrt(2 * g * JUMP_APEX);
  const vmax = MOVE.SLIDE_SPEED;
  const drop = 3;
  const h = MOVE.HULL_HALF - 0.01;
  const gFall = g * MOVE.FALL_GRAVITY_MULT;
  const rise = v0 / g;
  const flight = (dy) => rise + Math.sqrt((2 * (JUMP_APEX - dy)) / gFall);
  const yAt = (t) => (t <= rise ? v0 * t - 0.5 * g * t * t : JUMP_APEX - 0.5 * gFall * (t - rise) * (t - rise));
  const rc = Math.ceil((vmax * flight(-drop)) / grid.cell) + 1;
  const { nx, nz, colStart, nodeCol, nodeY } = grid;
  const a = [0, 0, 0];
  const p = [0, 0, 0];
  const added = [];
  const frontier = from.slice();
  const arcFree = (T) => {
    for (let k = 1; k < 16; k++) {
      const s = k / 16;
      const t = s * T;
      const y = a[1] + yAt(t);
      const x = a[0] + (p[0] - a[0]) * s;
      const z = a[2] + (p[2] - a[2]) * s;
      if (world.overlapBox(x - h, y + 0.02, z - h, x + h, y + MOVE.HULL_CROUCH, z + h)) return false;
    }
    return true;
  };
  // Walk from a newly reached node (the grid's own moves), adding what is new.
  const walk = (start) => {
    const stack = [start];
    seen[start] = 1;
    added.push(start);
    if (!once) frontier.push(start);
    while (stack.length > 0) {
      const n = stack.pop();
      const col = nodeCol[n];
      const ix = col % nx;
      for (const c2 of [ix > 0 ? col - 1 : -1, ix < nx - 1 ? col + 1 : -1, col >= nx ? col - nx : -1, col + nx < nx * nz ? col + nx : -1]) {
        if (c2 < 0) continue;
        for (let m = colStart[c2]; m < colStart[c2 + 1]; m++) {
          if (seen[m] || !grid.canMove(n, m)) continue;
          seen[m] = 1;
          added.push(m);
          if (!once) frontier.push(m);
          stack.push(m);
        }
      }
    }
  };
  while (frontier.length > 0) {
    const n = frontier.pop();
    grid.nodePos(n, a);
    const col = nodeCol[n];
    const ix0 = col % nx;
    const iz0 = (col - ix0) / nx;
    for (let iz = Math.max(0, iz0 - rc); iz <= Math.min(nz - 1, iz0 + rc); iz++) {
      for (let ix = Math.max(0, ix0 - rc); ix <= Math.min(nx - 1, ix0 + rc); ix++) {
        const c2 = ix + iz * nx;
        for (let m = colStart[c2]; m < colStart[c2 + 1]; m++) {
          if (seen[m]) continue;
          const dy = nodeY[m] - a[1];
          if (dy > JUMP_APEX || dy < -drop) continue;
          grid.nodePos(m, p);
          const d = Math.hypot(p[0] - a[0], p[2] - a[2]) - grid.cell * 0.71;
          const T = flight(dy);
          if (d > vmax * T || !arcFree(T)) continue;
          walk(m);
        }
      }
    }
  }
  return added;
}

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

test('maps: mantling opens no container tops, roofs or anything else at their height (gap jumps included)', async () => {
  await initMaps({ build: true });
  for (const id of MAP_IDS) {
    const def = await loadMap(id);
    const sp = def.spawns.alpha[0] || def.spawns.ffa[0];
    // What the real jump reaches today, and what a mantle adds to it; then every gap jump on from there.
    const base = buildReachGrid(def, { jump: JUMP_APEX });
    const seenBase = base.flood(base.nodeAt(sp.x, sp.y, sp.z));
    const grid = buildReachGrid(def, { jump: JUMP_APEX, mantle: MANTLE });
    const seen = grid.flood(grid.nodeAt(sp.x, sp.y, sp.z));
    const pos = [];
    const isNew = (n) => {
      grid.nodePos(n, pos);
      const m = base.nodeAt(pos[0], pos[1], pos[2], 0.05);
      return !(m >= 0 && seenBase[m]);
    };
    const mantled = [];
    for (let n = 0; n < grid.nodeCount; n++) if (seen[n] && isNew(n)) mantled.push(n);
    assert.ok(mantled.length > 0, `${id}: mantling reaches some cover a jump does not`);
    const jumped = jumpClosure(def, grid, seen, mantled);
    let highest = 0;
    let where = '';
    for (const n of mantled.concat(jumped)) {
      if (!isNew(n)) continue;
      grid.nodePos(n, pos);
      if (pos[1] > highest) {
        highest = pos[1];
        where = `(${pos[0].toFixed(2)}, ${pos[2].toFixed(2)})`;
      }
    }
    assert.ok(highest < CONTAINER_TOP - 0.14, `${id}: nothing a mantle opens is as high as a container (${CONTAINER_TOP} m): highest ${highest.toFixed(2)} m at ${where}`);
  }
});

/**
 * Highest surface a gap jump may add to the ground players walk (and climb) to, per map: the
 * containment a map designer signs off. Drydock: the container tops at deck height beside the deck.
 * Sandhaven: its rooftop layer, the first-floor terraces (3.2 m) with their parapets (to 4.1 m), and
 * the ruin's broken wall tops (to 4.4 m). Railyard: nothing. The flatcars, the tower floor and
 * the catwalks are already on the walked route, and the boxcar and shed roofs are clipped, so a
 * gap jump opens no new ground. Cordon: nothing. The fire escape and the clinic (+3.2) are reached by
 * their stairs, every kiosk, T-wall and the hut is lidded, and the rails of the fire escape are a clip
 * taller than a jump. Bluestone: nothing. Its tiers, the crusher deck and roof and the
 * gantry are on the walked route, and every stack, machine and lip kerb is capped by a clip.
 * Graveyard: the crypt locker tops (1.9 m), reached by a jump from the sarcophagi beside them;
 * everything else (terrace, roofs, altar) is on the walked/mantled route or out of jump reach.
 * Beacon Point: the gallery's own deck (9.7 m) - the grid cannot claim the deck's north-east corner,
 * where a hull overhangs the edge, and a jump from the stair's landing reaches it. Nothing else
 * opens: the tower's batter is capped by a player clip, so the gallery is the stair's alone.
 * Every map must be listed.
 */
const GAP_TOP = { drydock: 2.6, testrange: 0, sandhaven: 4.45, railyard: 0, cordon: 0, bluestone: 0, foundry: 0, beacon: 9.7, graveyard: 1.9 };
/** Roofs are play space only at first-floor level (terraces, the office's floor): never above this. */
const ROOF_TOP = 3.3;

/** Nodes of `seen` with a neighbouring column that has no node at the same height: where a jump can start. */
function edgeNodes(grid, seen) {
  const { nx, nz, colStart, nodeCol, nodeY } = grid;
  const out = [];
  for (let n = 0; n < grid.nodeCount; n++) {
    if (!seen[n]) continue;
    const col = nodeCol[n];
    const ix = col % nx;
    for (const c2 of [ix > 0 ? col - 1 : -1, ix < nx - 1 ? col + 1 : -1, col >= nx ? col - nx : -1, col + nx < nx * nz ? col + nx : -1]) {
      let same = false;
      if (c2 >= 0) for (let m = colStart[c2]; m < colStart[c2 + 1] && !same; m++) same = Math.abs(nodeY[m] - nodeY[n]) < 0.03;
      if (!same) {
        out.push(n);
        break;
      }
    }
  }
  return out;
}

test('maps: gap jumps from the ground players walk to open no high ground (roofs, wall tops, stacks), no clip top, no rail', async (t) => {
  await initMaps({ build: true });
  for (const id of MAP_IDS) {
    const limit = GAP_TOP[id];
    await t.test(id, async () => {
      assert.equal(typeof limit, 'number', `${id}: no containment allowance in GAP_TOP`);
      const def = await loadMap(id);
      const sp = def.spawns.alpha[0] || def.spawns.ffa[0];
      const grid = buildReachGrid(def, { jump: JUMP_APEX, mantle: MANTLE });
      const seen = grid.flood(grid.nodeAt(sp.x, sp.y, sp.z));
      const added = jumpClosure(def, grid, seen, edgeNodes(grid, seen));
      const pos = [];
      const high = [];
      for (const n of added) {
        grid.nodePos(n, pos);
        if (pos[1] > (limit ?? 0) + 0.05) high.push(pos.map((v) => v.toFixed(2)).join(', '));
      }
      assert.deepEqual(high.slice(0, 5), [], `${id}: ${high.length} spots above ${limit} m opened by gap jumps`);
      // Nobody stands on a player clip or walks along a rail, whatever the route there.
      const clips = def.solids.filter((q) => q.flags & SOLID.CLIP);
      const rails = def.solids.filter((q) => q.kind === 'prop' && def.props[q.prop].type === 'railing' && (q.flags & SOLID.CLIP) === 0);
      const onTop = (list) => (n) => {
        grid.nodePos(n, pos);
        const r = MOVE.HULL_HALF;
        return list.some((q) => Math.abs(pos[1] - q.max[1]) < 1e-3 && pos[0] > q.min[0] - r && pos[0] < q.max[0] + r && pos[2] > q.min[2] - r && pos[2] < q.max[2] + r);
      };
      const reached = [];
      for (let n = 0; n < grid.nodeCount; n++) if (seen[n]) reached.push(n);
      assert.equal(reached.filter(onTop(clips)).length, 0, `${id}: someone stands on a player clip`);
      const roofs = def.solids.filter((q) => q.kind === 'roof' && q.max[1] > ROOF_TOP);
      const onRoofs = reached.filter(onTop(roofs)).map((n) => grid.nodePos(n, []).map((v) => v.toFixed(2)).join(', '));
      assert.deepEqual(onRoofs.slice(0, 5), [], `${id}: ${onRoofs.length} spots on roofs above ${ROOF_TOP} m`);
      assert.equal(reached.filter(onTop(rails)).length, 0, `${id}: someone walks along a rail top`);
    });
  }
});

test('a gap jump from mantled cover is found: crate, gap, high shelf', () => {
  const def = arena((b) => {
    b.box([2, 0, 2], [3.5, 1.3, 3.5], 'concrete'); // mantled cover
    b.box([4.5, 0, 2], [6, 2.3, 3.5], 'concrete'); // 1 m on and 1 m higher: only a jump from the cover gets there
  });
  const grid = buildReachGrid(def, { jump: JUMP_APEX, mantle: MANTLE });
  const seen = grid.flood(grid.nodeAt(-8, 0, -8));
  const cover = grid.nodeAt(2.75, 1.3, 2.75, 0.05);
  const shelf = grid.nodeAt(5.25, 2.3, 2.75, 0.05);
  assert.ok(seen[cover] && !seen[shelf], 'the grid alone climbs the cover only');
  jumpClosure(def, grid, seen, [cover]);
  assert.equal(seen[shelf], 1, 'the gap jump lands on the shelf');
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
