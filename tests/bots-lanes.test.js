// bots-3: a long push goes down a lane. Left to the planner, every long push took the shortest way, down
// the middle (the middle lane got 1.55-1.84 times its share of the bots' time, the south lane half its
// share). Each long push is now handed a lane when it starts (the outer lanes more often, a crowded lane
// less often), walks to a waypoint in that lane, then on to its own goal, and keeps that lane for as
// long as it lasts. Team traffic weighs more on routes, so mates' routes spread.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { createHarness } from '../server/testkit.js';
import * as bots from '../server/bots/index.js';
import { buildNavNow } from '../server/bots/nav/cache.js';
import { Planner, createJob } from '../server/bots/nav/planner.js';
import { Board } from '../server/bots/team.js';
import {
  LANE, LANE_BASE, LANE_MIN_PUSH, VIA_REACH, buildGeometry, laneGeometry, laneAt, progress, pickLane, laneVia,
} from '../server/bots/lanes.js';
import { ERRAND, TRAFFIC_WEIGHT, startPush, requestRoute, endErrand } from '../server/bots/errands.js';

before(async () => {
  await initMaps({ build: true });
});

/** A flat map 100 m by 60 m, a 1 m cluster every 2 m, spawns at its west and east ends (x = -48 and 48). */
function flatGrid() {
  const cs = [];
  for (let x = -50; x <= 50; x += 2) for (let z = -30; z <= 30; z += 2) cs.push([x, z]);
  const n = cs.length;
  const grid = {
    ready: true, clusterCount: n, cMain: new Uint8Array(n).fill(1), cX: new Float32Array(n), cY: new Float32Array(n), cZ: new Float32Array(n),
    cNode: new Int32Array(n), roamClusters: Int32Array.from({ length: n }, (_, i) => i),
  };
  cs.forEach(([x, z], i) => {
    grid.cX[i] = x;
    grid.cZ[i] = z;
    grid.cNode[i] = 1000 + i;
  });
  return grid;
}
const A = { x: -48, z: 0 };
const B = { x: 48, z: 0 };

test('a map\'s lanes are the thirds of its width across the spawn-to-spawn line', () => {
  const grid = flatGrid();
  const geo = buildGeometry(grid, A, B);
  assert.ok(geo);
  assert.equal(laneAt(geo, 0, -25), LANE.NORTH);
  assert.equal(laneAt(geo, 30, 0), LANE.MIDDLE);
  assert.equal(laneAt(geo, -30, 25), LANE.SOUTH);
  assert.ok(Math.abs(progress(geo, -48, 7)) < 1e-6 && Math.abs(progress(geo, 48, -7) - 1) < 1e-6, 'progress runs 0 to 1 spawn to spawn');
  for (const l of [LANE.NORTH, LANE.SOUTH]) {
    assert.ok(geo.via[l].length > 20, 'waypoints in each outer lane');
    for (const c of geo.via[l]) {
      assert.equal(laneAt(geo, grid.cX[c], grid.cZ[c]), l, 'a lane\'s waypoints are in that lane');
      const u = progress(geo, grid.cX[c], grid.cZ[c]);
      assert.ok(u >= 0.25 && u <= 0.75, 'part-way along the map, not in a spawn yard');
    }
  }
  assert.equal(buildGeometry(grid, A, { x: -40, z: 0 }), null, 'no lanes between spawns that close');
  assert.equal(buildGeometry(grid, A, null), null, 'no lanes without two team spawns');
});

test('lanes are handed out like a squad leader would: the outer ones more often, a crowded one less, the middle never empty', () => {
  const rnd = mulberry32(7);
  const count = (pushing) => {
    const c = [0, 0, 0];
    for (let i = 0; i < 6000; i++) c[pickLane(pushing, rnd)]++;
    return c.map((v) => v / 6000);
  };
  const free = count([0, 0, 0]);
  assert.ok(free[LANE.MIDDLE] < free[LANE.NORTH] && free[LANE.MIDDLE] < free[LANE.SOUTH], `the outer lanes more often (${free.map((v) => v.toFixed(2))})`);
  assert.ok(free[LANE.MIDDLE] > 0.15, 'and still a share of pushes down the middle (the quick way to a fight)');
  assert.ok(LANE_BASE[LANE.MIDDLE] < LANE_BASE[LANE.NORTH]);
  const north2 = count([2, 0, 0]);
  assert.ok(north2[LANE.NORTH] < free[LANE.NORTH] / 2 && north2[LANE.SOUTH] > free[LANE.SOUTH], `two mates pushing north: the next goes elsewhere (${north2.map((v) => v.toFixed(2))})`);
});

test('a long push gets a waypoint in its lane between the bot and its goal; a short one, or the middle, goes the direct way', () => {
  const grid = flatGrid();
  const geo = buildGeometry(grid, A, B);
  const rnd = mulberry32(3);
  for (const lane of [LANE.NORTH, LANE.SOUTH]) {
    for (let i = 0; i < 40; i++) {
      const node = laneVia(geo, grid, -44, 2, 46, -1, lane, rnd);
      assert.ok(node >= 1000, 'a waypoint');
      const c = node - 1000;
      assert.equal(laneAt(geo, grid.cX[c], grid.cZ[c]), lane, 'in the lane asked for');
      const u = progress(geo, grid.cX[c], grid.cZ[c]);
      assert.ok(u > 0.2 && u < 0.85, `between the bot and its goal (u ${u.toFixed(2)})`);
    }
  }
  const spread = new Set();
  for (let i = 0; i < 30; i++) spread.add(laneVia(geo, grid, -44, 2, 46, -1, LANE.SOUTH, rnd));
  assert.ok(spread.size > 10, `a different place each push (${spread.size} of 30)`);
  assert.equal(laneVia(geo, grid, -44, 2, 46, -1, LANE.MIDDLE, rnd), -1, 'the middle lane is the planner\'s own way');
  assert.equal(laneVia(geo, grid, -10, 0, -10 + LANE_MIN_PUSH - 2, 0, LANE.NORTH, rnd), -1, 'a short push goes direct');
  assert.equal(laneVia(geo, grid, 0, -28, 0, 28, LANE.NORTH, rnd), -1, 'a push across the map, not along it, goes direct');
  assert.equal(laneVia(geo, grid, -44, 26, -8, 26, LANE.NORTH, rnd), -1, 'a waypoint that would be a long detour is not taken');
});

test('a lane\'s waypoint lies in the later part of the push: it comes at its goal from the lane side, not down the middle', () => {
  const grid = flatGrid();
  const geo = buildGeometry(grid, A, B);
  const rnd = mulberry32(11);
  for (const [x, z, gx, gz] of [[-44, 2, 46, -1], [40, -3, -30, 4], [-20, 0, 36, 2]]) {
    const u0 = progress(geo, x, z);
    const u1 = progress(geo, gx, gz);
    for (let i = 0; i < 40; i++) {
      const c = laneVia(geo, grid, x, z, gx, gz, i % 2 ? LANE.NORTH : LANE.SOUTH, rnd) - 1000;
      assert.ok(c >= 0, 'a waypoint');
      const t = (progress(geo, grid.cX[c], grid.cZ[c]) - u0) / (u1 - u0);
      assert.ok(t >= 0.4 && t <= 0.92, `past the middle of the push, short of its goal (${t.toFixed(2)} of the way)`);
    }
  }
});

// ---- the push errand itself, on the test range with a real bot

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A Rise room on the test range with one bot that neither sees nor hears anyone (it only walks its errands). */
function laneRoom() {
  const h = createHarness({ humans: 1, settings: { mode: 'rise', botCount: 1, botDifficulty: 'regular', timeLimit: 10, scoreLimit: 50 }, bots });
  buildNavNow(h.match.world, h.match.mapDef);
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  const bot = [...h.match.players.values()].find((p) => p.brain && p.brain.bot);
  const brain = bot.brain.bot;
  brain.senses.skill = { ...brain.senses.skill, viewRange: 0, hearing: 0 };
  return { h, bot, brain };
}

function plant(p, x, z, yaw = 0) {
  const s = p.state;
  s.x = x;
  s.y = 0;
  s.z = z;
  s.vx = 0;
  s.vy = 0;
  s.vz = 0;
  s.yaw = yaw;
  s.onGround = true;
}

for (const lane of [LANE.NORTH, LANE.SOUTH]) {
  test(`a long push down the ${lane === LANE.NORTH ? 'north' : 'south'} lane walks by its waypoint and on to its goal, the lane kept all the way`, () => {
    const { h, bot, brain } = laneRoom();
    const grid = brain.grid;
    const geo = laneGeometry(grid, h.match.api);
    assert.ok(geo, 'the test range has lanes');
    // From the west yard to the east end's middle.
    plant(bot, -20.5, -6.5, -Math.PI / 2);
    const goal = grid.nodeAt(18.5, 0, 0, 1, 4, true);
    assert.ok(goal >= 0);
    endErrand(brain);
    assert.ok(startPush(brain, bot.state, goal, h.match.time, lane), 'the push starts');
    assert.equal(brain.errand, ERRAND.PUSH);
    assert.equal(brain.pushLane, lane);
    assert.ok(brain.viaNode >= 0 && brain.goalNode === brain.viaNode, 'it heads for the lane\'s waypoint first');
    assert.equal(brain.pushGoal, goal, 'the push\'s own goal is kept for after it');
    const viaX = grid.nodeX(brain.viaNode);
    const viaZ = grid.nodeZ(brain.viaNode);
    assert.equal(laneAt(geo, viaX, viaZ), lane);
    assert.equal(brain.side.lanePush[lane], 1, 'the side knows a member pushes down that lane');
    let nearestVia = Infinity;
    let passed = false;
    let replanned = false;
    let inLane = 0;
    for (let i = 0; i < 60 * 25 && brain.errand === ERRAND.PUSH; i++) {
      h.tick();
      const s = bot.state;
      nearestVia = Math.min(nearestVia, Math.hypot(s.x - viaX, s.z - viaZ));
      if (laneAt(geo, s.x, s.z) === lane) inLane++;
      if (brain.errand !== ERRAND.PUSH) break;
      assert.equal(brain.pushLane, lane, 'the lane is the push\'s for as long as it lasts');
      assert.equal(brain.side.lanePush[lane], 1);
      if (!passed && brain.viaNode < 0) {
        passed = true;
        assert.equal(brain.goalNode, goal, 'past the waypoint, on to the push\'s own goal');
      }
      if (!passed && i === 90 && !replanned) {
        // A re-plan on the way (as after a stall) keeps the waypoint.
        replanned = true;
        requestRoute(brain, s, h.match.time);
        assert.ok(brain.goalNode === brain.viaNode && brain.viaNode >= 0, 'a re-plan keeps the waypoint');
      }
    }
    assert.ok(passed, 'it went by the waypoint');
    assert.ok(nearestVia < VIA_REACH + 0.5, `it came within ${VIA_REACH} m of the waypoint (${nearestVia.toFixed(1)} m)`);
    // (The test range is 44 m long: the waypoint, in the later part of the push, leaves a short walk in the lane.)
    assert.ok(inLane > 20, `it walked down that lane (${inLane} ticks in it)`);
    const s = bot.state;
    assert.ok(Math.hypot(s.x - grid.nodeX(goal), s.z - grid.nodeZ(goal)) < 3, 'and got to its goal');
    assert.equal(brain.side.lanePush[lane], 0, 'the push over, the lane is free again');
    assert.equal(brain.pushLane, -1);
  });
}

test('a push goes the direct way when it is short or the lane drawn is the middle; mates spread over the lanes', () => {
  const { h, bot, brain } = laneRoom();
  const grid = brain.grid;
  plant(bot, -20.5, -6.5, -Math.PI / 2);
  const near = grid.nodeAt(-4, 0, 0, 1, 4, true);
  assert.ok(startPush(brain, bot.state, near, h.match.time));
  assert.equal(brain.viaNode, -1, 'a short push: no waypoint');
  assert.equal(brain.goalNode, near);
  const far = grid.nodeAt(18.5, 0, 0, 1, 4, true);
  assert.ok(startPush(brain, bot.state, far, h.match.time, LANE.MIDDLE));
  assert.equal(brain.viaNode, -1, 'the middle: no waypoint');
  assert.equal(brain.goalNode, far);
  assert.equal(brain.side.lanePush[LANE.MIDDLE], 1);
  // Starting the next push lets the last one's lane go.
  assert.ok(startPush(brain, bot.state, far, h.match.time, LANE.NORTH));
  assert.equal(brain.side.lanePush[LANE.MIDDLE], 0);
  assert.equal(brain.side.lanePush[LANE.NORTH], 1);
  endErrand(brain);
  assert.deepEqual([...brain.side.lanePush], [0, 0, 0]);
});

test('team traffic weighs more on a route (TRAFFIC_WEIGHT): a mate\'s lane is avoided more than at the old 0.45', async () => {
  assert.ok(TRAFFIC_WEIGHT >= 1, 'a mate routed through a zone makes it cost at least twice as much');
  // The route request a push makes carries the side's traffic at that weight.
  const { h, bot, brain } = laneRoom();
  const seen = [];
  const request = brain.route.request.bind(brain.route);
  brain.route.request = (me, node, opts) => {
    seen.push(opts);
    return request(me, node, opts);
  };
  plant(bot, -20.5, -6.5, -Math.PI / 2);
  startPush(brain, bot.state, brain.grid.nodeAt(18.5, 0, 0, 1, 4, true), h.match.time, LANE.MIDDLE);
  assert.equal(seen.at(-1).traffic, brain.side.traffic);
  assert.equal(seen.at(-1).trafficWeight, TRAFFIC_WEIGHT);
  // On the test range, between the far spawns: how many lane zones the second of two routes shares with the first.
  const mapDef = await loadMap('testrange');
  const grid = buildNavNow(createWorld(mapDef), mapDef).grid;
  const planner = new Planner(grid);
  const a = mapDef.spawns.alpha[0];
  const b = mapDef.spawns.bravo[3];
  const shared = (weight) => {
    let same = 0;
    let all = 0;
    for (let seed = 1; seed <= 16; seed++) {
      const traffic = new Float32Array(grid.zoneCount);
      const first = createJob();
      first.startNode = grid.nodeAt(a.x, a.y, a.z, 0.35, 3, true);
      first.goalNode = grid.nodeAt(b.x, b.y, b.z, 0.35, 3, true);
      first.seed = seed;
      first.noise = 0.7;
      assert.ok(planner.solveNow(first));
      for (let i = 0; i < first.zoneCount; i++) traffic[first.zones[i]] += 1;
      const second = createJob();
      second.startNode = first.startNode;
      second.goalNode = first.goalNode;
      second.seed = seed + 1000;
      second.noise = 0.7;
      second.traffic = traffic;
      second.trafficWeight = weight;
      assert.ok(planner.solveNow(second));
      for (let i = 0; i < second.zoneCount; i++) {
        all++;
        if (traffic[second.zones[i]] > 0) same++;
      }
    }
    return same / all;
  };
  const before = shared(0.45);
  const now = shared(TRAFFIC_WEIGHT);
  assert.ok(now < before - 0.02, `a mate's zones are shared less (${(100 * now).toFixed(0)}% vs ${(100 * before).toFixed(0)}% at 0.45)`);
});
