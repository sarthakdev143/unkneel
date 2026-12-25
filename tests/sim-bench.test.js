// Micro-benchmarks of the shared simulation. They LOG throughput and the heap
// churn per call, and fail when a hot path drops below its asserted floor or
// starts allocating objects. The floors are ~50-60% of the slowest of three
// runs on the dev machine (Node 24, 4-core i5-3320M, 2026-12-16): stepPlayer
// 228k steps/s, moveBox 667k moves/s, raycast 576k rays/s, traceBullet 467k
// traces/s, 1900-solid raycast 626k rays/s, 1900-solid moveBox 931k moves/s.
// (The original ">300k steps/s, >200k rays/s" figures were build-machine
// targets, not floors this hardware backs; the asserted floors are below.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepPlayer, createPlayerState, resetForSpawn, createSimOut, resetSimOut, createInputCmd } from '../shared/sim/playerSim.js';
import { stepWeapons } from '../shared/sim/weaponSim.js';
import { stepMovement } from '../shared/sim/movement.js';
import { createWorld, createMoveResult, createRayHit, createBulletTrace } from '../shared/sim/world.js';
import { rayVsPlayer, rayNearPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { loadMap } from '../shared/maps/index.js';
import { DT, RAY, BUTTON } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';


const LOADOUT = { primary: 'kr7', secondary: 'p9', tactical: 'flash' };

/**
 * The allocation numbers below were verified on the V8 of Node 24, where every
 * world / hitbox query measures exactly 0 heap bytes. Whether a double is
 * boxed at a call depends on the JIT's inlining, so other engines get a loose
 * bound that still catches an object or array allocated per call.
 */
const VERIFIED_RUNTIME = Number(process.versions.node.split('.')[0]) === 24;
const allocLimit = (strict, loose) => (VERIFIED_RUNTIME ? strict : loose);

/** Operations per second of `fn(n)` (after a warm-up so the JIT has settled). */
function rate(fn, n) {
  fn(Math.min(n, 60000));
  const t0 = performance.now();
  fn(n);
  return (n / (performance.now() - t0)) * 1000;
}

/**
 * Median-of-3 rates (Tier 6.3): a single-shot rate on a loaded runner reads the machine's
 * mood for one window. Three full runs, median judged — a transient GC/load stall lands in
 * one sample and the median ignores it, while a real regression slows all three.
 */
function rateMedian(fn, n) {
  const samples = [rate(fn, n), rate(fn, n), rate(fn, n)].sort((a, b) => a - b);
  return samples[1];
}

/**
 * Heap bytes allocated per call of `fn(n)`: the median growth of heapUsed
 * over batches small enough that no scavenge runs in between (a batch that a
 * GC shrank is discarded). 0 means the code allocates nothing at all, not even
 * boxed numbers. 81 rounds of 3000 (critic round 2 / Tier 6.3): at 41x1500 a
 * loaded machine once read 64.4 B/step against a true ~8 — measurement noise,
 * not allocation; the wider median averages it out while a real regression
 * (dictionary-mode state, ~150 B/step) still trips the guard.
 */
function bytesPerOp(fn, batch = 3000, rounds = 81) {
  fn(60000);
  const overhead = [];
  const samples = [];
  for (let r = 0; r < rounds; r++) {
    const a = process.memoryUsage().heapUsed;
    const b = process.memoryUsage().heapUsed;
    fn(batch);
    const c = process.memoryUsage().heapUsed;
    if (b >= a) overhead.push(b - a);
    if (c >= b) samples.push(c - b);
  }
  if (samples.length < 5) return NaN;
  samples.sort((x, y) => x - y);
  overhead.sort((x, y) => x - y);
  const base = overhead.length ? overhead[overhead.length >> 1] : 0;
  return Math.max(0, samples[samples.length >> 1] - base) / batch;
}

function fmt(n) {
  return Math.round(n).toLocaleString('en-US');
}

/** A busy player: runs, jumps, slides, shoots, reloads, switches, throws. */
function driver(world, state) {
  const out = createSimOut();
  const cmd = createInputCmd();
  let k = 0;
  return (n) => {
    for (let i = 0; i < n; i++) {
      k++;
      cmd.seq = k;
      cmd.yaw = ((k >> 6) % 17) * 0.37 - 3;
      cmd.buttons = (Math.imul(k >> 5, 2654435761) >>> 0) & 0x1fff;
      cmd.slot = (k >> 9) & 1;
      stepPlayer(state, cmd, world, DT, resetSimOut(out));
      if (state.reserve[0] < 30) {
        state.reserve[0] = 120;
        state.reserve[1] = 60;
        state.lethalCount = 1;
        state.tacticalCount = 2;
      }
    }
  };
}

test('benchmark: stepPlayer, moveBox and the weapon step', async (t) => {
  const world = createWorld(await loadMap('testrange'));
  const state = resetForSpawn(createPlayerState(1), -9, 0, 14.7, 0, LOADOUT);
  const run = driver(world, state);
  const steps = rateMedian(run, 400000);
  const stepBytes = bytesPerOp(run);

  const mv = createMoveResult();
  // (The position lives in a typed array so the benchmark itself boxes nothing.)
  const pos = new Float64Array([0, 0, 7]);
  const move = (n) => {
    for (let i = 0; i < n; i++) {
      const a = i * 0.01;
      world.moveBox(pos[0], pos[1], pos[2], 0.35, 1.8, Math.cos(a) * 0.08, -0.005, Math.sin(a) * 0.08, 0.45, mv);
      pos[0] = mv.x;
      pos[1] = mv.y;
      pos[2] = mv.z;
    }
  };
  const moves = rateMedian(move, 400000);
  const moveBytes = bytesPerOp(move);

  const weaponState = resetForSpawn(createPlayerState(2), 0, 0, 0, 0, LOADOUT);
  const wOut = createSimOut();
  const wCmd = createInputCmd();
  let wk = 0;
  const weapons = (n) => {
    for (let i = 0; i < n; i++) {
      wk++;
      wCmd.seq = wk;
      wCmd.buttons = (Math.imul(wk >> 5, 2654435761) >>> 0) & (BUTTON.FIRE | BUTTON.ADS | BUTTON.RELOAD | BUTTON.MELEE | BUTTON.LETHAL | BUTTON.TACTICAL);
      wCmd.slot = (wk >> 9) & 1;
      stepWeapons(weaponState, wCmd, DT, resetSimOut(wOut));
      weaponState.prevButtons = wCmd.buttons;
      if (weaponState.reserve[0] < 30) {
        weaponState.reserve[0] = 120;
        weaponState.reserve[1] = 60;
        weaponState.lethalCount = 1;
        weaponState.tacticalCount = 2;
      }
    }
  };
  const weaponSteps = rateMedian(weapons, 400000);
  const weaponBytes = bytesPerOp(weapons);

  const idle = resetForSpawn(createPlayerState(3), -9, 0, 14.7, 0, LOADOUT);
  const iOut = createSimOut();
  const iCmd = createInputCmd();
  const idleSteps = (n) => {
    for (let i = 0; i < n; i++) stepMovement(idle, iCmd, world, DT, resetSimOut(iOut));
  };
  const idleRate = rateMedian(idleSteps, 400000);
  const idleBytes = bytesPerOp(idleSteps);

  const lines = [
    `stepPlayer          ${fmt(steps)} steps/s, ${fmt(stepBytes)} heap bytes/step (busy player: run, jump, slide, shoot, reload, switch, throw)`,
    `stepWeapons         ${fmt(weaponSteps)} steps/s, ${fmt(weaponBytes)} heap bytes/step`,
    `stepMovement (idle) ${fmt(idleRate)} steps/s, ${fmt(idleBytes)} heap bytes/step`,
    `moveBox             ${fmt(moves)} moves/s, ${fmt(moveBytes)} heap bytes/move`,
  ];
  for (const line of lines) {
    t.diagnostic(line);
    console.log(`[sim-bench] ${line}`);
  }
  // Floors: ~50-60% of the slowest measured run on the dev machine (see the header).
  assert.ok(steps > 120000, `stepPlayer is below its floor (120k steps/s): ${fmt(steps)} steps/s`);
  assert.ok(moves > 400000, `moveBox is below its floor (400k moves/s): ${fmt(moves)} moves/s`);
  // Allocation guards. The sim creates no objects, arrays or closures per
  // step. What the heap can still see is a boxed number where the JIT did not
  // inline a call that returns a float; the busy step measures ~52 bytes on
  // the dev machine (Node 24), the rest being measurement weather.
  // (createPlayerState returns an object with fast properties: a state built
  // through computed keys would stay in V8's dictionary mode and box every
  // float written to it, 150 bytes per step. The 64-byte limit catches that.)
  assert.ok(!(moveBytes > allocLimit(16, 300)), `moveBox allocates ${moveBytes} bytes per move`);
  assert.ok(!(weaponBytes > allocLimit(48, 300)), `stepWeapons allocates ${weaponBytes} bytes per step`);
  assert.ok(!(idleBytes > allocLimit(32, 600)), `stepMovement allocates ${idleBytes} bytes per step`);
  assert.ok(!(stepBytes > allocLimit(64, 900)), `stepPlayer allocates ${stepBytes} bytes per step`);
});

test('benchmark: raycast, traceBullet, lineOfSight and hit zones', async (t) => {
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const rng = mulberry32(7);
  const N = 4096;
  const rays = new Float64Array(N * 6);
  for (let i = 0; i < N; i++) {
    const o = i * 6;
    rays[o] = -21 + rng() * 42;
    rays[o + 1] = 0.2 + rng() * 5;
    rays[o + 2] = -15 + rng() * 30;
    const yaw = rng() * Math.PI * 2;
    const pitch = (rng() - 0.5) * 0.6;
    rays[o + 3] = Math.cos(yaw) * Math.cos(pitch);
    rays[o + 4] = Math.sin(pitch);
    rays[o + 5] = Math.sin(yaw) * Math.cos(pitch);
  }
  const hit = createRayHit();
  const trace = createBulletTrace();
  const ph = createPlayerHit();
  let sink = 0;
  const raycast = (n) => {
    for (let i = 0; i < n; i++) {
      const o = (i & (N - 1)) * 6;
      if (world.raycast(rays[o], rays[o + 1], rays[o + 2], rays[o + 3], rays[o + 4], rays[o + 5], 120, RAY.BULLET, hit)) sink++;
    }
  };
  const bullets = (n) => {
    for (let i = 0; i < n; i++) {
      const o = (i & (N - 1)) * 6;
      sink += world.traceBullet(rays[o], rays[o + 1], rays[o + 2], rays[o + 3], rays[o + 4], rays[o + 5], 300, 1.0, trace).count;
    }
  };
  const sight = (n) => {
    for (let i = 0; i < n; i++) {
      const o = (i & (N - 1)) * 6;
      const p = ((i + 977) & (N - 1)) * 6;
      if (world.lineOfSight(rays[o], rays[o + 1], rays[o + 2], rays[p], rays[p + 1], rays[p + 2])) sink++;
    }
  };
  const zones = (n) => {
    for (let i = 0; i < n; i++) {
      const o = (i & (N - 1)) * 6;
      const px = rays[o] + rays[o + 3] * 8;
      const pz = rays[o + 2] + rays[o + 5] * 8;
      if (rayNearPlayer(rays[o], rays[o + 1], rays[o + 2], rays[o + 3], rays[o + 4], rays[o + 5], 100, px, 0, pz) && rayVsPlayer(rays[o], rays[o + 1], rays[o + 2], rays[o + 3], rays[o + 4], rays[o + 5], 100, px, 0, pz, 0, ph)) sink++;
    }
  };
  const results = [
    ['raycast    ', 'rays/s', rateMedian(raycast, 600000), bytesPerOp(raycast)],
    ['traceBullet', 'traces/s', rateMedian(bullets, 300000), bytesPerOp(bullets)],
    ['lineOfSight', 'tests/s', rateMedian(sight, 600000), bytesPerOp(sight)],
    ['hit zones  ', 'tests/s', rateMedian(zones, 600000), bytesPerOp(zones)],
  ];
  for (const [name, unit, perSec, bytes] of results) {
    const line = `${name}         ${fmt(perSec)} ${unit}, ${fmt(bytes)} heap bytes/call`;
    t.diagnostic(line);
    console.log(`[sim-bench] ${line}`);
  }
  t.diagnostic(`testrange: ${map.solids.length} solids`);
  assert.ok(sink > 0);
  assert.ok(results[0][2] > 300000, `raycast is below its floor (300k rays/s): ${fmt(results[0][2])} rays/s`);
  assert.ok(results[1][2] > 250000, `traceBullet is below its floor (250k traces/s): ${fmt(results[1][2])} traces/s`);
  for (const [name, , , bytes] of results) assert.ok(!(bytes > allocLimit(16, 300)), `${name.trim()} allocates ${bytes} bytes per call`);
});

test('benchmark: a 1900-solid world keeps raycast and moveBox inside their budgets', (t) => {
  // A synthetic map as dense as the real ones are allowed to be (CONTRACT 5.6):
  // 85 x 70 m, two storeys, 1900 boxes.
  const rng = mulberry32(1900);
  const solids = [{ min: [-45, -1, -37], max: [45, 0, 37], flags: 0, surfaceIndex: 0, pen: -1 }];
  while (solids.length < 1900) {
    const w = 0.2 + rng() * rng() * 6;
    const d = 0.2 + rng() * rng() * 6;
    const h = 0.3 + rng() * 3;
    const x = -42 + rng() * 84;
    const z = -34 + rng() * 68;
    const y = rng() < 0.75 ? 0 : 3.2;
    solids.push({ min: [x - w / 2, y, z - d / 2], max: [x + w / 2, y + h, z + d / 2], flags: 0, surfaceIndex: solids.length % 20, pen: -1 });
  }
  const world = createWorld({ solids, bounds: { min: [-42.5, -0.5, -35], max: [42.5, 12, 35] } });
  const N = 4096;
  const rays = new Float64Array(N * 6);
  for (let i = 0; i < N; i++) {
    const o = i * 6;
    rays[o] = -40 + rng() * 80;
    rays[o + 1] = 0.5 + rng() * 5;
    rays[o + 2] = -32 + rng() * 64;
    const yaw = rng() * Math.PI * 2;
    rays[o + 3] = Math.cos(yaw);
    rays[o + 4] = 0;
    rays[o + 5] = Math.sin(yaw);
  }
  const hit = createRayHit();
  const mv = createMoveResult();
  let hits = 0;
  const raycast = (n) => {
    for (let i = 0; i < n; i++) {
      const o = (i & (N - 1)) * 6;
      if (world.raycast(rays[o], rays[o + 1], rays[o + 2], rays[o + 3], rays[o + 4], rays[o + 5], 150, RAY.BULLET, hit)) hits++;
    }
  };
  const move = (n) => {
    for (let i = 0; i < n; i++) {
      const o = (i & (N - 1)) * 6;
      world.moveBox(rays[o], 8, rays[o + 2], 0.35, 1.8, rays[o + 3] * 0.1, -0.2, rays[o + 5] * 0.1, 0.45, mv);
    }
  };
  const rayRate = rateMedian(raycast, 400000);
  const moveRate = rateMedian(move, 400000);
  const lines = [
    `raycast on 1900 solids  ${fmt(rayRate)} rays/s (${(1e6 / rayRate).toFixed(2)} us per ray, budget 3 us)`,
    `moveBox on 1900 solids  ${fmt(moveRate)} moves/s (${(1e6 / moveRate).toFixed(2)} us per move, budget 8 us)`,
  ];
  for (const line of lines) {
    t.diagnostic(line);
    console.log(`[sim-bench] ${line}`);
  }
  assert.ok(hits > 0);
  assert.ok(rayRate > 350000 && moveRate > 500000, `below the 1900-solid floors (350k rays/s, 500k moves/s): ${fmt(rayRate)} rays/s, ${fmt(moveRate)} moves/s`);
});
