// Determinism and fuzzing of the whole player step on the testrange map:
// identical inputs must give bit-identical states, and no input sequence may
// ever push the hull into a solid, through the floor, out of the map or past
// the speed the rules allow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stepPlayer, createPlayerState, clonePlayerState, copyPlayerState, playerStatesEqual, resetForSpawn, killPlayerState,
  createSimOut, resetSimOut, createInputCmd, PLAYER_STATE_FIELDS, getEyePos, eyeHeight,
} from '../shared/sim/playerSim.js';
import { createWorld } from '../shared/sim/world.js';
import { loadMap } from '../shared/maps/index.js';
import { BUTTON, BUTTON_MASK, LEAN_BUTTONS, DT, MOVE, SOLID, RELOAD, EQUIP_PHASE, PITCH_LIMIT, KNIFE_SLOT, MELEE_KIND } from '../shared/constants.js';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS, MELEE } from '../shared/weapons.js';
import { mulberry32, roundTo, wrapAngle } from '../shared/math.js';
import { simStatus } from '../shared/simStatus.js';
import * as pose from '../shared/pose.js';

const st = simStatus();
const skip = st.all ? false : `placeholder sim: ${st.placeholders.join(', ')}`;

/** A seeded stream of plausible-but-hostile InputCmds: held keys, taps, spins, slot flips (the knife included). */
function cmdStream(seed) {
  const rng = mulberry32(seed);
  // The lean keys come from their own generator, so the rest of the stream is what it always was.
  const leanRng = mulberry32((seed ^ 0x1ea9) >>> 0);
  const cmd = createInputCmd();
  let hold = 0;
  let buttons = 0;
  let yaw = rng() * 6 - 3;
  let pitch = 0;
  let turn = 0;
  let slot = 0;
  return (seq) => {
    if (hold-- <= 0) {
      hold = 1 + Math.floor(rng() * rng() * 60);
      buttons = 0;
      if (rng() < 0.75) buttons |= BUTTON.FORWARD;
      if (rng() < 0.12) buttons |= BUTTON.BACK;
      if (rng() < 0.25) buttons |= BUTTON.LEFT;
      if (rng() < 0.25) buttons |= BUTTON.RIGHT;
      if (rng() < 0.25) buttons |= BUTTON.JUMP;
      if (rng() < 0.2) buttons |= BUTTON.CROUCH;
      if (rng() < 0.5) buttons |= BUTTON.SPRINT;
      if (rng() < 0.3) buttons |= BUTTON.TAC_SPRINT;
      if (rng() < 0.2) buttons |= BUTTON.FIRE;
      if (rng() < 0.15) buttons |= BUTTON.ADS;
      if (rng() < 0.06) buttons |= BUTTON.RELOAD;
      if (rng() < 0.04) buttons |= BUTTON.MELEE;
      if (rng() < 0.03) buttons |= BUTTON.LETHAL;
      if (rng() < 0.03) buttons |= BUTTON.TACTICAL;
      turn = rng() < 0.6 ? 0 : (rng() - 0.5) * 0.25;
      if (rng() < 0.3) yaw = rng() * 6.28 - 3.14;
      if (rng() < 0.3) pitch = (rng() - 0.5) * 2.4;
      if (rng() < 0.1) slot = (slot + 1 + Math.floor(rng() * 2)) % 3; // primary, sidearm, knife (slot 2)
      if (leanRng() < 0.12) buttons |= BUTTON.LEAN_LEFT;
      if (leanRng() < 0.12) buttons |= BUTTON.LEAN_RIGHT;
    }
    yaw = wrapAngle(yaw + turn);
    cmd.seq = seq;
    cmd.buttons = buttons;
    cmd.yaw = roundTo(yaw, 5);
    cmd.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, roundTo(pitch, 5)));
    cmd.slot = slot;
    cmd.rt = seq * 16;
    return cmd;
  };
}

function loadoutFor(i) {
  return { primary: PRIMARY_IDS[i % PRIMARY_IDS.length], secondary: SECONDARY_IDS[i % SECONDARY_IDS.length], tactical: i % 2 ? 'smoke' : 'flash' };
}

function allSpawns(map) {
  return [...map.spawns.alpha, ...map.spawns.bravo, ...map.spawns.ffa];
}

test('identical cmd streams give bit-identical states and actions on every tick', { skip }, async () => {
  const map = await loadMap('testrange');
  const worldA = createWorld(map);
  const worldB = createWorld(map); // a second world instance: no hidden per-world state may leak into results
  const spawns = allSpawns(map);
  let heldSlashes = 0;
  for (let run = 0; run < 6; run++) {
    const sp = spawns[(run * 7) % spawns.length];
    const a = resetForSpawn(createPlayerState(3 + run), sp.x, sp.y, sp.z, sp.yaw, loadoutFor(run));
    const b = clonePlayerState(a);
    const nextA = cmdStream(1000 + run);
    const nextB = cmdStream(1000 + run);
    const outA = createSimOut();
    const outB = createSimOut();
    for (let i = 1; i <= 4000; i++) {
      resetSimOut(outA);
      resetSimOut(outB);
      const held = a.prevButtons;
      const cmd = nextA(i);
      stepPlayer(a, cmd, worldA, DT, outA);
      stepPlayer(b, nextB(i), worldB, DT, outB);
      if (!playerStatesEqual(a, b)) assert.fail(`states diverged at tick ${i} of run ${run}`);
      assert.deepEqual(outA, outB, `actions diverged at tick ${i} of run ${run}`);
      // A slash started by a FIRE held from the tick before (hold-to-repeat), not by a press.
      if (outA.meleeStart && a.meleeKind === MELEE_KIND.SLASH && (cmd.buttons & held & BUTTON.FIRE) !== 0) heldSlashes++;
    }
  }
  assert.ok(heldSlashes > 10, `the streams repeated slashes by holding FIRE (${heldSlashes})`);
});

test('replaying from a mid-run copy reproduces the straight run (reconciliation property)', { skip }, async () => {
  const world = createWorld(await loadMap('testrange'));
  const next = cmdStream(77);
  const cmds = [];
  for (let i = 1; i <= 3000; i++) cmds.push({ ...next(i) });
  const straight = resetForSpawn(createPlayerState(9), -20.5, 0, -6.5, -1.5708, loadoutFor(3));
  const out = createSimOut();
  const snapshots = new Map();
  for (let i = 0; i < cmds.length; i++) {
    if (i % 500 === 250) snapshots.set(i, clonePlayerState(straight));
    stepPlayer(straight, cmds[i], world, DT, resetSimOut(out));
  }
  const scratch = createPlayerState(0);
  for (const [from, snap] of snapshots) {
    // Other players are stepped in between on the same world: must not matter.
    const other = resetForSpawn(createPlayerState(2), 20.5, 0, -1, 1.5708, loadoutFor(1));
    copyPlayerState(scratch, snap);
    for (let i = from; i < cmds.length; i++) {
      stepPlayer(other, cmds[cmds.length - 1 - i], world, DT, resetSimOut(out));
      stepPlayer(scratch, cmds[i], world, DT, resetSimOut(out));
    }
    assert.ok(playerStatesEqual(scratch, straight), `replay from tick ${from} matches`);
  }
});

test('fuzz: 200k random steps never overlap a solid, leave the map, fall through the floor or break a speed cap', { skip }, async () => {
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const spawns = allSpawns(map);
  const blockers = map.solids.filter((s) => (s.flags & SOLID.PLAYER_PASS) === 0);
  const flat = new Float64Array(blockers.length * 6);
  blockers.forEach((s, i) => flat.set([...s.min, ...s.max], i * 6));
  const TOL = 1e-7;
  const overlapping = (s) => {
    const h = MOVE.HULL_HALF;
    const x0 = s.x - h + TOL;
    const x1 = s.x + h - TOL;
    const y0 = s.y + TOL;
    const y1 = s.y + (s.crouched ? MOVE.HULL_CROUCH : MOVE.HULL_STAND) - TOL;
    const z0 = s.z - h + TOL;
    const z1 = s.z + h - TOL;
    for (let o = 0; o < flat.length; o += 6) {
      if (x0 < flat[o + 3] && x1 > flat[o] && y0 < flat[o + 4] && y1 > flat[o + 1] && z0 < flat[o + 5] && z1 > flat[o + 2]) return o / 6;
    }
    return -1;
  };
  const b = map.bounds;
  const numeric = PLAYER_STATE_FIELDS.filter((f) => f[1] === 'n').map((f) => f[0]);
  const EPISODES = 50;
  const STEPS = 4000;
  const out = createSimOut();
  const prev = createPlayerState(0);
  let total = 0;
  let airborne = 0;
  let crouchedTicks = 0;
  let windedTicks = 0;
  let slides = 0;
  let stepUps = 0;
  let snaps = 0;
  let landings = 0;
  let shots = 0;
  let knifeTicks = 0;
  let knifeAttacks = 0;
  let heldSlashes = 0;
  let maxY = 0;
  let leanTicks = 0;
  let clampedTicks = 0;
  for (let ep = 0; ep < EPISODES; ep++) {
    const sp = spawns[ep % spawns.length];
    const s = resetForSpawn(createPlayerState(1 + (ep % 200)), sp.x, sp.y, sp.z, sp.yaw, loadoutFor(ep));
    assert.equal(overlapping(s), -1, `spawn ${ep} is clear`);
    const next = cmdStream(424242 + ep * 31);
    for (let i = 1; i <= STEPS; i++) {
      const cmd = next(i);
      copyPlayerState(prev, s);
      stepPlayer(s, cmd, world, DT, resetSimOut(out));
      total++;
      const where = `episode ${ep} tick ${i} at (${s.x.toFixed(4)}, ${s.y.toFixed(4)}, ${s.z.toFixed(4)})`;
      for (let k = 0; k < numeric.length; k++) {
        if (!Number.isFinite(s[numeric[k]])) assert.fail(`${numeric[k]} is ${s[numeric[k]]}: ${where}`);
      }
      const hit = overlapping(s);
      if (hit >= 0) assert.fail(`hull inside solid ${JSON.stringify(blockers[hit])}: ${where}, before (${prev.x}, ${prev.y}, ${prev.z}) crouched ${prev.crouched}->${s.crouched}`);
      if (s.y < -1e-6) assert.fail(`fell through the floor: ${where}`);
      if (s.x < b.min[0] + 0.35 - 1e-6 || s.x > b.max[0] - 0.35 + 1e-6 || s.z < b.min[2] + 0.35 - 1e-6 || s.z > b.max[2] - 0.35 + 1e-6 || s.y > b.max[1]) assert.fail(`left the map: ${where}`);
      const speed = Math.hypot(s.vx, s.vz);
      if (speed > MOVE.SLIDE_SPEED + 1e-9) assert.fail(`horizontal speed ${speed}: ${where}`);
      if (s.vy > MOVE.JUMP_VELOCITY || s.vy < -MOVE.TERMINAL_VELOCITY) assert.fail(`vertical speed ${s.vy}: ${where}`);
      // One tick can never move the hull further than its velocity allows (plus a step / snap).
      const moved = Math.hypot(s.x - prev.x, s.z - prev.z);
      if (moved > MOVE.SLIDE_SPEED * DT + 1e-9) assert.fail(`teleported ${moved} m: ${where}`);
      if (Math.abs(s.y - prev.y) > MOVE.TERMINAL_VELOCITY * DT + MOVE.STEP_UP + 1e-9) assert.fail(`vertical teleport: ${where}`);
      // Grounded means standing still vertically; airborne means no ground surface.
      if (s.onGround) {
        if (s.vy !== 0 || s.groundSurface < 0 || s.fallPeakY !== s.y) assert.fail(`grounded but vy ${s.vy}, surface ${s.groundSurface}: ${where}`);
      } else {
        airborne++;
        if (s.groundSurface !== -1 || s.sprinting || s.sliding) assert.fail(`airborne with ground state: ${where}`);
        if (out.stepY !== 0) assert.fail(`stepY ${out.stepY} while airborne: ${where}`);
      }
      if (out.landed && (prev.onGround || !s.onGround)) assert.fail(`landed without an airborne -> grounded edge: ${where}`);
      if (s.sliding && !s.crouched) assert.fail(`sliding upright: ${where}`);
      // Movement runs before weapons, so sprint is judged against the weapon state the tick began with.
      if (s.sprinting && (s.crouched || prev.reloadPhase !== RELOAD.NONE || prev.equipPhase !== EQUIP_PHASE.NONE || prev.fireBuffer > 0 || (cmd.buttons & (BUTTON.FIRE | BUTTON.ADS)) !== 0)) {
        assert.fail(`sprinting in a state that forbids it: ${where}`);
      }
      if (s.crouchT < 0 || s.crouchT > 1 || s.adsProgress < 0 || s.adsProgress > 1) assert.fail(`blend out of range: ${where}`);
      // The stamina pool (CONTRACT 5.2 rule 13).
      if (!(s.stamina >= 0 && s.stamina <= 1)) assert.fail(`stamina ${s.stamina}: ${where}`);
      if (!(s.staminaDelay >= 0 && s.staminaDelay <= MOVE.STAMINA_DELAY)) assert.fail(`staminaDelay ${s.staminaDelay}: ${where}`);
      if (s.stamina === 0 && !s.winded) assert.fail(`an empty pool that is not winded: ${where}`);
      if (s.winded && !(s.stamina < MOVE.STAMINA_RESUME)) assert.fail(`winded at stamina ${s.stamina}: ${where}`);
      if (s.tacSprinting && !(s.stamina > MOVE.STAMINA_TAC_END)) assert.fail(`a tactical sprint at or under STAMINA_TAC_END (${s.stamina}): ${where}`);
      if (prev.winded && s.sprinting) assert.fail(`a winded player sprinted: ${where}`);
      if (s.winded) windedTicks++;
      // Airtime (CONTRACT 5.2 rule 9): never negative, 0 on a tick that starts and ends on the ground.
      if (!(s.airTime >= 0)) assert.fail(`airTime ${s.airTime}: ${where}`);
      if (prev.onGround && s.onGround && s.airTime !== 0) assert.fail(`airTime ${s.airTime} on the ground: ${where}`);
      // The lean (CONTRACT 5.2 rule 14).
      if (!(s.lean >= -1 && s.lean <= 1)) assert.fail(`lean ${s.lean}: ${where}`);
      if (!(prev.lean * s.lean >= 0)) assert.fail(`the lean crossed 0 in one tick (${prev.lean} -> ${s.lean}): ${where}`);
      if (Math.abs(s.lean) - Math.abs(prev.lean) > DT / MOVE.LEAN_IN_TIME + 1e-12) assert.fail(`the lean grew too fast (${prev.lean} -> ${s.lean}): ${where}`);
      if (s.sprinting && (cmd.buttons & LEAN_BUTTONS) !== 0) assert.fail(`sprinting with a lean key held: ${where}`);
      if ((!s.onGround || s.sliding || s.mantleTimer > 0) && Math.abs(s.lean) > Math.abs(prev.lean)) assert.fail(`the lean grew in the air, a slide or a mantle (${prev.lean} -> ${s.lean}): ${where}`);
      if (Math.abs(s.lean) > 0.5) leanTicks++;
      // The wall clamp: the leaned head box never overlaps a solid, and walls really cut leans short.
      if (s.lean !== 0) {
        const e = getEyePos({ x: 0, y: 0, z: 0 }, s);
        const h = MOVE.LEAN_HEAD_HALF - TOL;
        for (let o = 0; o < flat.length; o += 6) {
          if (e.x - h < flat[o + 3] && e.x + h > flat[o] && e.y - h < flat[o + 4] && e.y + h > flat[o + 1] && e.z - h < flat[o + 5] && e.z + h > flat[o + 2]) {
            assert.fail(`leaned head inside solid ${JSON.stringify(blockers[o / 6])} (lean ${s.lean}): ${where}`);
          }
        }
        const held = (cmd.buttons & BUTTON.LEAN_RIGHT ? 1 : 0) - (cmd.buttons & BUTTON.LEAN_LEFT ? 1 : 0);
        if (held === Math.sign(s.lean) && s.onGround && !s.sliding && s.mantleTimer === 0 && Math.abs(s.lean) < 1 && Math.abs(s.lean) <= Math.abs(prev.lean)) clampedTicks++;
      }
      if (s.crouched) crouchedTicks++;
      if (out.slideStart) slides++;
      if (out.stepY > 0) stepUps++;
      if (out.stepY < 0) snaps++;
      if (out.landed) landings++;
      if (out.fired) shots++;
      if (s.slot === KNIFE_SLOT) knifeTicks++;
      if (out.meleeStart && s.meleeKind !== MELEE_KIND.QUICK) knifeAttacks++;
      if (out.meleeStart && s.meleeKind === MELEE_KIND.SLASH && (cmd.buttons & prev.prevButtons & BUTTON.FIRE) !== 0) heldSlashes++;
      if (s.y > maxY) maxY = s.y;
      assert.equal(s.lastSeq, i);
      assert.equal(s.prevButtons, cmd.buttons);
    }
  }
  assert.equal(total, EPISODES * STEPS);
  // The walk must really have exercised the mechanics it claims to cover.
  assert.ok(airborne > 2000, `jumps and falls happened (${airborne} airborne ticks)`);
  assert.ok(crouchedTicks > 5000, `crouching happened (${crouchedTicks})`);
  assert.ok(windedTicks > 100, `the pool ran dry (${windedTicks} winded ticks)`);
  assert.ok(slides > 10, `slides happened (${slides})`);
  assert.ok(stepUps > 100, `step-ups happened (${stepUps})`);
  assert.ok(snaps > 50, `ground snaps happened (${snaps})`);
  assert.ok(landings > 200, `landings happened (${landings})`);
  assert.ok(shots > 500, `shots happened (${shots})`);
  assert.ok(knifeTicks > 20000 && knifeAttacks > 200, `the knife was out (${knifeTicks} ticks) and used (${knifeAttacks} slashes and stabs)`);
  assert.ok(heldSlashes > 100, `slashes repeated by a held FIRE (${heldSlashes})`);
  assert.ok(maxY > 1.4, `somebody climbed something (max y ${maxY.toFixed(2)})`);
  assert.ok(leanTicks > 2000, `leaning happened (${leanTicks} ticks past half a lean)`);
  assert.ok(clampedTicks > 0, `walls cut leans short (${clampedTicks} ticks)`);
});

test('the sim keeps PlayerState canonical: no stray fields, arrays reused, SimOut records reused', { skip }, async () => {
  const world = createWorld(await loadMap('testrange'));
  const s = resetForSpawn(createPlayerState(5), -20.5, 0, 9, -1.5708, loadoutFor(0));
  const names = PLAYER_STATE_FIELDS.map((f) => f[0]);
  const types = Object.fromEntries(names.map((n) => [n, typeof s[n]]));
  const { ammo, reserve, weapons } = s;
  const out = createSimOut();
  const { shot, throwAction } = out;
  const next = cmdStream(5150);
  for (let i = 1; i <= 6000; i++) {
    stepPlayer(s, next(i), world, DT, resetSimOut(out));
    assert.equal(out.shot, shot);
    assert.equal(out.throwAction, throwAction);
  }
  assert.deepEqual(Object.keys(s), names);
  for (const n of names) assert.equal(typeof s[n], types[n], `${n} keeps its type`);
  assert.equal(s.ammo, ammo);
  assert.equal(s.reserve, reserve);
  assert.equal(s.weapons, weapons);
  for (const k of [0, 1]) {
    assert.ok(Number.isInteger(s.ammo[k]) && s.ammo[k] >= 0 && s.ammo[k] <= WEAPONS[s.weapons[k]].magSize);
    assert.ok(Number.isInteger(s.reserve[k]) && s.reserve[k] >= 0);
  }
  assert.ok(Number.isInteger(s.lethalCount) && s.lethalCount >= 0);
  assert.ok(Number.isInteger(s.tacticalCount) && s.tacticalCount >= 0);
});

test('a dead player only records the cmd; spawn protection runs down and is given up by attacking', { skip }, async () => {
  const world = createWorld(await loadMap('testrange'));
  const out = createSimOut();
  const dead = killPlayerState(resetForSpawn(createPlayerState(4), -10, 0, -13, 0, loadoutFor(0)));
  const before = clonePlayerState(dead);
  stepPlayer(dead, { seq: 12, buttons: BUTTON_MASK, yaw: 0.5, pitch: -0.25, slot: 1, rt: 0 }, world, DT, resetSimOut(out));
  assert.deepEqual([dead.yaw, dead.pitch, dead.lastSeq, dead.prevButtons], [0.5, -0.25, 12, BUTTON_MASK]);
  Object.assign(before, { yaw: 0.5, pitch: -0.25, lastSeq: 12, prevButtons: BUTTON_MASK });
  assert.ok(playerStatesEqual(dead, before), 'nothing else changed');
  assert.deepEqual(out, resetSimOut(createSimOut()));

  // 1.5 s of protection = 90 ticks when the player does nothing.
  const idle = resetForSpawn(createPlayerState(4), -10, 0, -13, 0, loadoutFor(0));
  const cmd = createInputCmd();
  let ticks = 0;
  while (idle.spawnProt > 0 && ticks < 200) {
    cmd.seq = ++ticks;
    stepPlayer(idle, cmd, world, DT, resetSimOut(out));
  }
  assert.equal(ticks, 90);

  // Firing ends it on the tick of the shot (the draw takes 0.5 s, the shot comes right after).
  const shooter = resetForSpawn(createPlayerState(4), -10, 0, -13, 0, loadoutFor(0));
  shooter.prevButtons = 0;
  let firedAt = -1;
  for (let i = 1; i <= 60 && firedAt < 0; i++) {
    cmd.seq = i;
    cmd.buttons = BUTTON.FIRE;
    stepPlayer(shooter, cmd, world, DT, resetSimOut(out));
    if (out.fired) firedAt = i;
    else assert.ok(shooter.spawnProt > 0, 'still protected before the first shot');
  }
  assert.equal(firedAt, Math.round(WEAPONS.kr7.drawTime / DT));
  assert.equal(shooter.spawnProt, 0);

  // So does a knife swing.
  const knifer = resetForSpawn(createPlayerState(4), -10, 0, -13, 0, loadoutFor(0));
  knifer.prevButtons = 0;
  cmd.seq = 1;
  cmd.buttons = BUTTON.MELEE;
  stepPlayer(knifer, cmd, world, DT, resetSimOut(out));
  assert.ok(out.meleeStart);
  assert.equal(knifer.spawnProt, 0);
  assert.equal(knifer.meleeTimer, MELEE.cooldown);
});

test('eye helpers re-exported by playerSim are the pose helpers', () => {
  assert.equal(getEyePos, pose.getEyePos);
  assert.equal(eyeHeight, pose.eyeHeight);
  const s = createPlayerState(1);
  Object.assign(s, { x: 2, y: 3, z: 4, crouchT: 0 });
  assert.deepEqual(getEyePos({ x: 0, y: 0, z: 0 }, s), { x: 2, y: 3 + MOVE.EYE_STAND, z: 4 });
  s.crouchT = 1;
  assert.equal(getEyePos({ x: 0, y: 0, z: 0 }, s).y, 3 + MOVE.EYE_CROUCH);
});
