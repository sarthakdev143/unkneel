// Seeded adversarial fuzz of one player's step (CONTRACT 5.4 + wire readCmd):
// 200 seeds x 600 ticks of hostile-but-legal wire cmds (every button at once,
// out-of-mask button bits, junk slots, +-1000 rad yaw/pitch that the wire wraps
// and clamps). Two independent instances and worlds fed the same stream must
// stay bit-identical; no numeric field may ever go non-finite, and the body
// may never leave the map, tunnel through the floor or exceed a speed cap.
// No production code is touched; the self-check proves the equality assert
// catches a single changed input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stepPlayer, createPlayerState, resetForSpawn, killPlayerState, clonePlayerState, playerStatesEqual,
  createSimOut, resetSimOut, createInputCmd, PLAYER_STATE_FIELDS,
} from '../shared/sim/playerSim.js';
import { createWorld } from '../shared/sim/world.js';
import { loadMap } from '../shared/maps/index.js';
import { BUTTON, BUTTON_MASK, DT, MOVE, PITCH_LIMIT, HEALTH_MAX } from '../shared/constants.js';
import { PRIMARY_IDS, SECONDARY_IDS } from '../shared/weapons.js';
import { mulberry32, wrapAngle } from '../shared/math.js';
import { readCmd } from '../shared/protocol.js';

const SEEDS = 200;
const TICKS = 600;
const BUTTON_VALUES = Object.values(BUTTON).filter((v) => typeof v === 'number');
const NUMERIC_FIELDS = PLAYER_STATE_FIELDS.filter((f) => f[1] === 'n').map((f) => f[0]);

/** Raw wire arrays [seq, buttons, yaw, pitch, slot, rt] from mulberry32(seed). */
function wireStream(seed) {
  const rng = mulberry32(seed >>> 0);
  const cmd = createInputCmd();
  const raw = [0, 0, 0, 0, 0, 0];
  let hold = 0;
  let buttons = 0;
  let slot = 0;
  let rawSlot = 0;
  return (seq) => {
    if (hold-- <= 0) {
      hold = rng() < 0.55 ? Math.floor(rng() * 5) : Math.floor(rng() * 40);
      const mode = rng();
      if (mode < 0.08) buttons = BUTTON_MASK; // every key at once
      else if (mode < 0.16) buttons = 0xffffffff; // bits past the mask: the wire cuts them
      else if (mode < 0.24) buttons = 0;
      else {
        buttons = 0;
        for (const v of BUTTON_VALUES) if (rng() < 0.28) buttons |= v;
      }
      if (rng() < 0.3) slot = Math.floor(rng() * 3);
      rawSlot = rng() < 0.08 ? (rng() < 0.5 ? 7 : -1) : slot; // junk slot the wire maps to 0
    }
    // Angles: extremes the wire has to wrap / clamp, mixed with normal sweeps.
    const yawMode = rng();
    let rawYaw;
    if (yawMode < 0.15) rawYaw = (rng() < 0.5 ? -1 : 1) * (0.5 + rng()) * 1000;
    else if (yawMode < 0.3) rawYaw = (rng() < 0.5 ? -1 : 1) * Math.PI;
    else if (yawMode < 0.35) rawYaw = 0;
    else rawYaw = (rng() - 0.5) * 2 * Math.PI;
    const pitchMode = rng();
    let rawPitch;
    if (pitchMode < 0.15) rawPitch = (rng() < 0.5 ? -1 : 1) * (0.5 + rng()) * 1000;
    else if (pitchMode < 0.3) rawPitch = (rng() < 0.5 ? -1 : 1) * PITCH_LIMIT;
    else rawPitch = (rng() - 0.5) * 2 * PITCH_LIMIT;
    raw[0] = seq;
    raw[1] = buttons;
    raw[2] = rawYaw;
    raw[3] = rawPitch;
    raw[4] = rawSlot;
    raw[5] = rng() < 0.5 ? seq * 16 : Math.floor(rng() * 0x7fffffff);
    // Decode exactly as the server does; a legal seq always passes.
    if (!readCmd(raw, cmd)) throw new Error(`readCmd rejected seed cmd at seq ${seq}`);
    return cmd;
  };
}

function loadoutFor(i) {
  return { primary: PRIMARY_IDS[i % PRIMARY_IDS.length], secondary: SECONDARY_IDS[i % SECONDARY_IDS.length], tactical: i % 2 ? 'smoke' : 'flash' };
}

function allSpawns(map) {
  return [...map.spawns.alpha, ...map.spawns.bravo, ...map.spawns.ffa];
}

/** Fail on the first non-finite numeric PlayerState field. */
function assertNumericFields(s, where) {
  for (let k = 0; k < NUMERIC_FIELDS.length; k++) {
    const n = NUMERIC_FIELDS[k];
    if (!Number.isFinite(s[n])) assert.fail(`${n} is ${s[n]}: ${where}`);
  }
}

/** Cheap exact comparison of every SimOut flag and nested shot / throwAction field. */
function outsEqual(x, y) {
  for (const k in x) {
    const a = x[k];
    const b = y[k];
    if (a !== null && typeof a === 'object') {
      for (const j in a) if (a[j] !== b[j]) return false;
    } else if (a !== b) return false;
  }
  return true;
}

test(`seeded fuzz: ${SEEDS} seeds x ${TICKS} ticks of legal wire cmds stay deterministic, finite and in bounds`, async () => {
  const map = await loadMap('testrange');
  const worldA = createWorld(map);
  const worldB = createWorld(map); // a second world: no hidden per-world state may leak into results
  const spawns = allSpawns(map);
  const bounds = map.bounds;
  const outA = createSimOut();
  const outB = createSimOut();
  let steps = 0;
  let fired = 0;
  let landed = 0;
  let jumped = 0;
  let swapped = 0;
  for (let i = 0; i < SEEDS; i++) {
    const seed = (0x51f15e + i * 0x9e3779b1) >>> 0;
    const setup = mulberry32((seed ^ 0x5eed) >>> 0);
    const sp = spawns[Math.floor(setup() * spawns.length)];
    const yaw = wrapAngle((setup() - 0.5) * 2 * Math.PI);
    const loadout = loadoutFor(i);
    const a = resetForSpawn(createPlayerState(1 + (i % 12)), sp.x, sp.y, sp.z, yaw, loadout);
    const b = clonePlayerState(a);
    const nextA = wireStream(seed);
    const nextB = wireStream(seed);
    const killAt = i % 7 === 0 ? 1 + Math.floor(setup() * (TICKS - 60)) : -1;
    for (let tick = 1; tick <= TICKS; tick++) {
      const cmdA = nextA(tick);
      const cmdB = nextB(tick);
      // cmdA is reused by the stream, so compare after B is decoded too; steps use live refs.
      if (tick === killAt) {
        killPlayerState(a);
        killPlayerState(b);
      }
      resetSimOut(outA);
      resetSimOut(outB);
      stepPlayer(a, cmdA, worldA, DT, outA);
      stepPlayer(b, cmdB, worldB, DT, outB);
      steps++;
      const where = `seed ${seed} (${i}) tick ${tick} at (${a.x}, ${a.y}, ${a.z})`;
      if (!playerStatesEqual(a, b)) assert.fail(`states diverged: ${where}`);
      if (!outsEqual(outA, outB)) assert.fail(`actions diverged: ${where}`);
      assertNumericFields(a, where);
      for (let k = 0; k < 2; k++) {
        if (!Number.isFinite(a.ammo[k]) || !Number.isFinite(a.reserve[k])) assert.fail(`ammo/reserve[${k}] is non-finite: ${where}`);
      }
      if (outA.fired && !(Number.isFinite(outA.shot.ox) && Number.isFinite(outA.shot.oy) && Number.isFinite(outA.shot.oz) && Number.isFinite(outA.shot.yaw) && Number.isFinite(outA.shot.pitch) && Number.isFinite(outA.shot.spread))) {
        assert.fail(`shot is non-finite: ${where}`);
      }
      if (outA.thrown && !(Number.isFinite(outA.throwAction.ox) && Number.isFinite(outA.throwAction.oy) && Number.isFinite(outA.throwAction.oz) && Number.isFinite(outA.throwAction.vx) && Number.isFinite(outA.throwAction.vy) && Number.isFinite(outA.throwAction.vz))) {
        assert.fail(`throw is non-finite: ${where}`);
      }
      if (!(a.health >= 0 && a.health <= HEALTH_MAX)) assert.fail(`health ${a.health}: ${where}`);
      // Sane bounds: never under the floor, out of the map, or past a speed cap.
      if (a.y < -1e-6 || a.y > bounds.max[1] + 1e-6) assert.fail(`y ${a.y} outside the vertical bounds: ${where}`);
      if (a.x < bounds.min[0] + 0.35 - 1e-6 || a.x > bounds.max[0] - 0.35 + 1e-6 || a.z < bounds.min[2] + 0.35 - 1e-6 || a.z > bounds.max[2] - 0.35 + 1e-6) {
        assert.fail(`left the map: ${where}`);
      }
      if (a.alive) {
        const speed = Math.hypot(a.vx, a.vz);
        if (speed > MOVE.SLIDE_SPEED + 1e-9) assert.fail(`horizontal speed ${speed}: ${where}`);
        if (a.vy > MOVE.JUMP_VELOCITY + 1e-9 || a.vy < -MOVE.TERMINAL_VELOCITY - 1e-9) assert.fail(`vertical speed ${a.vy}: ${where}`);
      }
      if (outA.fired) fired++;
      if (outA.landed) landed++;
      if (outA.jumped) jumped++;
      if (killAt === tick) swapped++;
      assert.equal(a.lastSeq, tick);
    }
  }
  assert.equal(steps, SEEDS * TICKS);
  assert.ok(fired > 100, `the fuzz fired (${fired} shots)`);
  assert.ok(landed > 100, `the fuzz landed (${landed} landings)`);
  assert.ok(jumped > 100, `the fuzz jumped (${jumped} jumps)`);
  assert.ok(swapped > 10, `the fuzz killed players mid-run (${swapped} deaths)`);
});

test('self-check: equality has teeth — one different input at tick 300 diverges, identical streams never do', async () => {
  const map = await loadMap('testrange');
  const spawn = allSpawns(map)[0];
  const make = () => resetForSpawn(createPlayerState(1), spawn.x, spawn.y, spawn.z, spawn.yaw, loadoutFor(0));
  const worldA = createWorld(map);
  const worldB = createWorld(map);
  const outA = createSimOut();
  const outB = createSimOut();

  // Control: same seed, two instances -> identical every tick.
  const a1 = make();
  const b1 = make();
  const nextA1 = wireStream(0xabcdef);
  const nextB1 = wireStream(0xabcdef);
  for (let tick = 1; tick <= TICKS; tick++) {
    stepPlayer(a1, nextA1(tick), worldA, DT, resetSimOut(outA));
    stepPlayer(b1, nextB1(tick), worldB, DT, resetSimOut(outB));
    if (!playerStatesEqual(a1, b1)) assert.fail(`control diverged at tick ${tick}`);
  }

  // Mutation by input: at tick 300, instance B gets one cmd with a turned yaw.
  const a2 = make();
  const b2 = make();
  const nextA2 = wireStream(0xabcdef);
  const nextB2 = wireStream(0xabcdef);
  let divergedAt = -1;
  for (let tick = 1; tick <= 600; tick++) {
    const cmdA = nextA2(tick);
    const cmdB = nextB2(tick);
    if (tick === 300) cmdB.yaw = wrapAngle(cmdB.yaw + Math.PI);
    stepPlayer(a2, cmdA, worldA, DT, resetSimOut(outA));
    stepPlayer(b2, cmdB, worldB, DT, resetSimOut(outB));
    if (!playerStatesEqual(a2, b2)) {
      divergedAt = tick;
      break;
    }
  }
  assert.equal(divergedAt, 300, 'the one-cmd mutation must be caught on the tick it happens');
});

test('self-check: the NaN guard has teeth', () => {
  const s = createPlayerState(1);
  s.x = NaN;
  assert.throws(() => assertNumericFields(s, 'self-check'), /x is NaN/);
});
