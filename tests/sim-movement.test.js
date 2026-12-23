// Movement rules of CONTRACT 5.2 through stepPlayer: speeds and acceleration,
// sprint, jump, step-up, stairs and ramps (ground snap), crouch clearance,
// slide, wall sliding, falls, footsteps, air control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepPlayer, createPlayerState, resetForSpawn, killPlayerState, createSimOut, resetSimOut, createInputCmd, clonePlayerState, getEyePos } from '../shared/sim/playerSim.js';
import { stepMovement, canStand } from '../shared/sim/movement.js';
import { createWorld } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { loadMap } from '../shared/maps/index.js';
import { BUTTON, DT, MOVE, STEP_KIND, RELOAD, DOWNED_EYE } from '../shared/constants.js';
import { WEAPONS, WEAPON_LIST } from '../shared/weapons.js';
import { fallDamage, moveSpeed, isHardLanding } from '../shared/ballistics.js';
import { createSimEventEmitter } from '../shared/simEvents.js';
import { EV } from '../shared/events.js';
import { surfaceIndex } from '../shared/materials.js';
import { buildReachGrid } from '../shared/maps/reach.js';
import { yawFromDir } from '../shared/math.js';
import { leanAmount } from '../shared/pose.js';


const { FORWARD, BACK, LEFT, RIGHT, JUMP, CROUCH, SPRINT, FIRE, ADS } = BUTTON;
const EAST = -Math.PI / 2; // forward = +X
const SOUTH = Math.PI; // forward = +Z
const NORTH = 0; // forward = -Z
const WEST = Math.PI / 2; // forward = -X
const SKIN = 0.001;
const KR7 = { primary: 'kr7', secondary: 'p9', tactical: 'flash' };

function arena(build) {
  const b = new MapBuilder({ id: 'simtest', name: 'Sim Test' });
  b.bounds([-40, -0.5, -40], [40, 30, 40]);
  b.ground('concrete');
  if (build) build(b);
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
}

/** A spawned player plus a step function that feeds it cmds and hands every tick to `each`. */
function actor(world, x, y, z, yaw = EAST, loadout = KR7) {
  const state = resetForSpawn(createPlayerState(1), x, y, z, yaw, loadout);
  state.prevButtons = 0; // nothing is held at spawn in these tests
  state.spawnProt = 0;
  const out = createSimOut();
  const cmd = createInputCmd();
  cmd.yaw = yaw;
  let seq = 0;
  return {
    state,
    out,
    cmd,
    /** @param {number} buttons @param {number} [ticks] @param {(out: any, state: any, i: number) => void} [each] */
    step(buttons, ticks = 1, each) {
      for (let i = 0; i < ticks; i++) {
        cmd.seq = ++seq;
        cmd.buttons = buttons;
        stepPlayer(state, cmd, world, DT, resetSimOut(out));
        if (each) each(out, state, i);
      }
      return out;
    },
  };
}
const hspeed = (s) => Math.hypot(s.vx, s.vz);
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('walk, strafe, backpedal, sprint and crouch speeds; snappy start and stop', () => {
  const world = arena();
  // Full walk speed after 4.6 / 40 s (7 ticks), not sooner; straight along the view direction.
  for (const yaw of [EAST, SOUTH, NORTH, WEST, 0.7, -2.2]) {
    const a = actor(world, 0, 0, 0, yaw);
    a.step(FORWARD, 6);
    assert.ok(hspeed(a.state) < MOVE.WALK_SPEED - 0.1, 'still accelerating after 6 ticks');
    a.step(FORWARD, 1);
    assert.ok(near(hspeed(a.state), MOVE.WALK_SPEED), `full speed after 7 ticks (yaw ${yaw})`);
    const from = clonePlayerState(a.state);
    a.step(FORWARD, 60);
    assert.ok(near(a.state.x - from.x, -Math.sin(yaw) * MOVE.WALK_SPEED, 1e-9), `1 s of walking covers 4.6 m (yaw ${yaw})`);
    assert.ok(near(a.state.z - from.z, -Math.cos(yaw) * MOVE.WALK_SPEED, 1e-9));
    assert.ok(a.state.onGround && near(a.state.y, 0, SKIN + 1e-12) && a.state.vy === 0);
    // Stops in 4.6 / 46 s = 6 ticks.
    a.step(0, 5);
    assert.ok(hspeed(a.state) > 0);
    a.step(0, 1);
    assert.equal(hspeed(a.state), 0);
    const rest = clonePlayerState(a.state);
    a.step(0, 30);
    assert.deepEqual([a.state.x, a.state.y, a.state.z], [rest.x, rest.y, rest.z], 'standing still is exactly still');
  }
  const steady = (buttons, loadout = KR7, pre = 0) => {
    const a = actor(world, 0, 0, 0, EAST, loadout);
    if (pre) a.step(pre, 40);
    a.step(buttons, 60);
    return a.state;
  };
  // Directions (facing east: forward +X, right +Z).
  let s = steady(BACK);
  assert.ok(near(s.vx, -MOVE.WALK_SPEED * MOVE.BACK_MULT) && near(s.vz, 0));
  s = steady(RIGHT);
  assert.ok(near(s.vz, MOVE.WALK_SPEED * MOVE.STRAFE_MULT) && near(s.vx, 0, 1e-12));
  s = steady(LEFT);
  assert.ok(near(s.vz, -MOVE.WALK_SPEED * MOVE.STRAFE_MULT));
  s = steady(FORWARD | RIGHT);
  assert.ok(near(hspeed(s), MOVE.WALK_SPEED) && near(s.vx, s.vz), 'diagonals are normalised');
  s = steady(BACK | LEFT);
  assert.ok(near(hspeed(s), MOVE.WALK_SPEED * MOVE.BACK_MULT) && s.vx < 0 && s.vz < 0);
  s = steady(FORWARD | BACK | LEFT | RIGHT);
  assert.equal(hspeed(s), 0, 'opposite keys cancel');
  // Stances and weapons.
  s = steady(FORWARD | SPRINT);
  assert.ok(s.sprinting && near(hspeed(s), MOVE.SPRINT_SPEED));
  s = steady(FORWARD | CROUCH);
  assert.ok(s.crouched && near(hspeed(s), MOVE.CROUCH_SPEED));
  s = steady(FORWARD | ADS, KR7, ADS);
  assert.equal(s.adsProgress, 1);
  assert.ok(near(hspeed(s), MOVE.WALK_SPEED * WEAPONS.kr7.adsMoveMult));
  s = steady(FORWARD | SPRINT, { primary: 'bulwark', secondary: 'p9', tactical: 'flash' });
  assert.ok(near(hspeed(s), MOVE.SPRINT_SPEED * WEAPONS.bulwark.mobility), 'the LMG is slow');
  s = steady(FORWARD, { primary: 'vesper', secondary: 'p9', tactical: 'flash' });
  assert.ok(near(hspeed(s), MOVE.WALK_SPEED * WEAPONS.vesper.mobility), 'the SMG is quick');
  // Reversing uses the (stronger) deceleration: from +4.6 to -3.91 at 46 m/s^2.
  const a = actor(world, 0, 0, 0);
  a.step(FORWARD, 30);
  a.step(BACK, 1);
  assert.ok(near(a.state.vx, MOVE.WALK_SPEED - MOVE.DECEL_GROUND * DT));
});

test('sprint: forward only, on the ground, hands free; it resumes by itself', () => {
  const world = arena();
  const a = actor(world, 0, 0, 0);
  a.step(0, 40); // the spawn draw is over
  // Each check starts from the middle of the yard again so the long run never reaches its edge.
  const recentre = () => {
    a.state.x = 0;
    a.state.z = 0;
  };
  const sprinting = (buttons, ticks = 30) => {
    recentre();
    a.step(buttons, ticks);
    return a.state.sprinting;
  };
  assert.equal(sprinting(SPRINT | FORWARD), true);
  assert.equal(sprinting(SPRINT | FORWARD | LEFT), true, 'diagonal sprint is allowed');
  assert.ok(near(hspeed(a.state), MOVE.SPRINT_SPEED));
  assert.equal(sprinting(SPRINT), false, 'not without FORWARD');
  assert.equal(sprinting(SPRINT | LEFT), false);
  assert.equal(sprinting(SPRINT | BACK), false);
  assert.equal(sprinting(SPRINT | FORWARD | BACK), false);
  assert.equal(sprinting(SPRINT | FORWARD | ADS), false, 'aiming walks');
  assert.ok(hspeed(a.state) < MOVE.WALK_SPEED + 1e-9);
  assert.equal(sprinting(SPRINT | FORWARD), true, 'and resumes when ADS is released');
  assert.equal(sprinting(SPRINT | FORWARD | CROUCH, 1), false, 'crouch (here: a slide) ends it');
  recentre();
  a.step(0, 120);
  assert.equal(sprinting(SPRINT | FORWARD), true);
  // Holding FIRE keeps the player out of sprint (and fires once the sprint-out delay has passed).
  let shots = 0;
  a.step(SPRINT | FORWARD | FIRE, 30, (out, s) => {
    assert.equal(s.sprinting, false);
    if (out.fired) shots++;
  });
  assert.ok(shots >= 3);
  assert.equal(sprinting(SPRINT | FORWARD), true);
  // A reload stops the sprint from the next tick on, for as long as it lasts.
  a.step(SPRINT | FORWARD | BUTTON.RELOAD, 1);
  assert.equal(a.state.reloadPhase, RELOAD.MAG);
  a.step(SPRINT | FORWARD, 1);
  assert.equal(a.state.sprinting, false);
  recentre();
  a.step(SPRINT | FORWARD, 200);
  assert.equal(a.state.reloadPhase, RELOAD.NONE);
  assert.equal(a.state.sprinting, true);
  // Leaving the ground ends it on that tick; landing brings it back.
  recentre();
  a.step(SPRINT | FORWARD | JUMP, 1);
  assert.ok(a.out.jumped && !a.state.onGround && !a.state.sprinting);
  let landed = false;
  a.step(SPRINT | FORWARD, 60, (out, s) => {
    if (!s.onGround) assert.equal(s.sprinting, false);
    if (out.landed) landed = true;
  });
  assert.ok(landed && a.state.sprinting);
});

test('jump: one per press, apex just over a metre, lands where physics says', () => {
  const world = arena();
  const a = actor(world, 0, 0, 0);
  a.step(0, 5);
  a.step(JUMP, 1);
  assert.ok(a.out.jumped && !a.state.onGround);
  assert.ok(near(a.state.vy, MOVE.JUMP_VELOCITY - MOVE.GRAVITY * DT));
  assert.equal(a.out.stepY, 0);
  let apex = 0;
  let air = 1;
  let landedAt = -1;
  let jumps = 0;
  let lastVy = a.state.vy;
  // JUMP stays held the whole time: no second jump in the air, no bunny hop on landing.
  a.step(JUMP, 120, (out, s, i) => {
    if (s.y > apex) apex = s.y;
    if (!s.onGround) air++;
    if (out.jumped) jumps++;
    // Gravity on the way up, GRAVITY * FALL_GRAVITY_MULT on the way down (by vy before this tick's gravity).
    if (!s.onGround && !out.landed) {
      const g = lastVy < 0 ? MOVE.GRAVITY * MOVE.FALL_GRAVITY_MULT : MOVE.GRAVITY;
      assert.ok(near(s.vy - lastVy, -g * DT, 1e-9), `tick ${i}: vy ${lastVy} -> ${s.vy}`);
    }
    lastVy = s.vy;
    if (out.landed) {
      assert.equal(landedAt, -1, 'lands once');
      landedAt = i;
      assert.ok(out.landSpeed > 7.2 && out.landSpeed < 7.7, `land speed ${out.landSpeed}`);
      assert.equal(out.fallDamage, 0);
    }
  });
  assert.equal(jumps, 0);
  // A fresh press in mid-air does nothing either.
  const b = actor(world, 0, 0, 8);
  b.step(JUMP, 1);
  b.step(0, 10);
  const vy = b.state.vy;
  b.step(JUMP, 1);
  assert.ok(!b.out.jumped && near(b.state.vy, vy - MOVE.GRAVITY * DT), 'no double jump');
  assert.ok(apex > 1.02 && apex < 1.1, `apex ${apex}`);
  assert.ok(Math.abs(apex - 1.0344) < 1e-3, `the apex is unchanged by the fall gravity: ${apex}`);
  assert.ok(air >= 35 && air <= 37, `airtime ${air} ticks (rise 19 ticks at GRAVITY, fall at GRAVITY × FALL_GRAVITY_MULT: 36)`);
  assert.ok(landedAt > 0 && a.state.onGround && a.state.vy === 0 && near(a.state.y, 0, SKIN + 1e-9));
  assert.equal(a.state.fallPeakY, a.state.y);
  // Release and press again: jumps again.
  a.step(0, 1);
  a.step(JUMP, 1);
  assert.ok(a.out.jumped);
  // Under a 2.2 m ceiling the head bumps and the jump is cut short.
  const low = arena((b) => b.roof([-3, -3], [3, 3], 2.2, 'concrete'));
  const c = actor(low, 0, 0, 0);
  c.step(0, 2);
  let top = 0;
  let bumped = false;
  c.step(JUMP, 1);
  c.step(0, 60, (out, s) => {
    if (s.y > top) top = s.y;
    if (!s.onGround && s.vy === 0) bumped = true;
  });
  assert.ok(near(top, 2.2 - MOVE.HULL_STAND - SKIN, 1e-9), `head stops under the ceiling (y ${top})`);
  assert.ok(bumped && c.state.onGround);
});

test('a jump clears a 1.0 m crate from any take-off distance, and never a 1.3 m one (beyond mantle reach)', () => {
  const world = arena((b) => {
    b.box([5, 0, -1], [7, 1.0, 1], 'wood_crate');
    b.box([5, 0, 9], [7, 1.3, 11], 'wood_crate');
  });
  // Pressed with the crate face within MANTLE_PROBE the jump becomes a mantle (rule 12, tested
  // below) and gets onto either crate; from further away (MANTLE_PROBE plus a sprinting tick) it
  // is a plain jump, which makes 1.0 m and never 1.3 m.
  const plainFrom = MOVE.MANTLE_PROBE + MOVE.SPRINT_SPEED * DT + 0.01;
  for (const lead of [0, 0.02, 0.1, 0.3, 0.5, 0.8, 1.0, 1.2, 1.4]) {
    for (const buttons of [FORWARD, FORWARD | SPRINT]) {
      // Run up, jump when the hull front is `lead` metres from the crate, keep pushing.
      const run = (z) => {
        const a = actor(world, 1, 0, z);
        let jumped = false;
        a.step(buttons, 150, (out, s) => {
          if (!jumped && s.x + MOVE.HULL_HALF >= 5 - lead - SKIN - 1e-9) {
            jumped = true;
            a.step(buttons | JUMP, 1);
          }
        });
        assert.ok(jumped);
        return a.state;
      };
      const on = run(0);
      assert.ok(on.x > 5.5 && (near(on.y, 1.0, SKIN + 1e-9) || on.x > 7), `lead ${lead}, buttons ${buttons}: got onto / over the 1.0 m crate (x ${on.x}, y ${on.y})`);
      const off = run(10);
      if (lead >= plainFrom) assert.ok(off.x < 5 - MOVE.HULL_HALF && off.y < 0.01, `lead ${lead}, buttons ${buttons}: the 1.3 m crate blocks (x ${off.x}, y ${off.y})`);
      else if (lead <= MOVE.MANTLE_PROBE - 0.05) assert.ok(off.x > 5.5, `lead ${lead}, buttons ${buttons}: a mantle got onto / over the 1.3 m crate (x ${off.x}, y ${off.y})`);
    }
  }
  // Without jumping the 1.0 m crate is a wall.
  const a = actor(world, 1, 0, 0);
  a.step(FORWARD, 150);
  assert.ok(near(a.state.x, 5 - MOVE.HULL_HALF - SKIN) && a.state.vx === 0);
});

test('step-up through stepPlayer: 0.4 m is walked onto, 0.5 m needs a jump', () => {
  const world = arena((b) => {
    b.box([3, 0, -1], [6, 0.4, 1], 'concrete');
    b.box([3, 0, 9], [6, 0.5, 11], 'concrete');
  });
  const a = actor(world, 1, 0, 0);
  let lifts = 0;
  a.step(FORWARD, 60, (out, s) => {
    if (out.stepY > 0) {
      lifts++;
      assert.ok(near(out.stepY, 0.4, 2 * SKIN));
    }
    assert.ok(s.onGround && !out.landed && !out.jumped, 'stepping up is not a jump');
  });
  assert.equal(lifts, 1);
  assert.ok(near(a.state.y, 0.4 + SKIN, 1e-9) && a.state.x > 4, `on the block (x ${a.state.x}, y ${a.state.y})`);
  assert.ok(near(hspeed(a.state), MOVE.WALK_SPEED), 'without losing speed');
  // Walking off the far side: the ground snap takes the 0.4 m down in one tick, still grounded.
  let drops = 0;
  a.step(FORWARD, 60, (out, s) => {
    if (out.stepY < 0) drops++;
    assert.ok(s.onGround && !out.landed);
  });
  assert.equal(drops, 1);
  assert.ok(near(a.state.y, SKIN, 1e-9));
  const b = actor(world, 1, 0, 10);
  b.step(FORWARD, 60, (out) => assert.equal(out.stepY, 0));
  assert.ok(near(b.state.x, 3 - MOVE.HULL_HALF - SKIN) && b.state.y < 0.01, '0.5 m blocks');
  // Pressed against the face, the jump is a mantle (rule 12); either way the player gets up there.
  b.step(FORWARD | JUMP, 1);
  b.step(FORWARD, 30);
  assert.ok(near(b.state.y, 0.5, SKIN + 1e-9) && b.state.x > 3, 'a jump gets up there');
  // Walking off a 0.5 m edge is a (tiny) fall: airborne, then a landing.
  let airborne = 0;
  let landed = 0;
  b.step(FORWARD, 120, (out, s) => {
    if (!s.onGround) airborne++;
    if (out.landed) landed++;
    assert.ok(out.stepY >= 0);
  });
  assert.ok(airborne > 5 && landed === 1 && near(b.state.y, 0, SKIN + 1e-9));
});

test('Railyard: walk through both upper tower entrances without crouching', async () => {
  const world = createWorld(await loadMap('railyard'));
  for (const side of [-1, 1]) {
    const a = actor(world, side * 10.6, 0, 1.82, side < 0 ? EAST : WEST);
    a.step(FORWARD, 120);
    const s = a.state;
    assert.ok(!s.crouched && s.onGround && near(s.y, 3.2, 0.05) && side * s.x < 5, `stopped at x=${s.x}, y=${s.y}`);
  }
});

test('Beacon: walk off the top of the centre stair into either side of the court', async () => {
  const world = createWorld(await loadMap('beacon'));
  for (const yaw of [WEST, EAST]) {
    const a = actor(world, 0, -6, -5.3, NORTH);
    a.step(FORWARD, 135);
    a.cmd.yaw = yaw;
    a.step(FORWARD, 55);
    assert.ok(Math.abs(a.state.x) > 3 && a.state.onGround && near(a.state.y, 0, 0.01), `stopped at x=${a.state.x}`);
  }
});

test('Beacon: the station yard connects through the signal hut into the keeper’s house', async () => {
  const world = createWorld(await loadMap('beacon'));
  const a = actor(world, -23.4, 0, -26.8, WEST);
  a.step(FORWARD, 47);
  a.step(0, 10);
  assert.ok(near(a.state.x, -27, 0.15), `hut entrance blocked at x=${a.state.x}`);
  a.cmd.yaw = SOUTH;
  a.step(FORWARD, 77);
  assert.ok(a.state.z > -21.5 && a.state.onGround, `house entrance blocked at z=${a.state.z}`);
});

function checkBeaconWalk(out, s) {
  assert.ok(s.onGround && !s.crouched && !out.jumped, `lost standing walk at (${s.x}, ${s.y}, ${s.z})`);
}

test('Beacon: walk from the keeper’s south door onto the balcony and back down the stairs', async () => {
  const a = actor(createWorld(await loadMap('beacon')), -24.5, 0, -13.5, NORTH);
  const walk = (yaw, ticks) => {
    a.cmd.yaw = yaw;
    a.step(FORWARD, ticks, checkBeaconWalk);
    a.step(0, 8, checkBeaconWalk);
  };
  const s = a.state;
  walk(NORTH, 33); // through the south door
  walk(WEST, 33); // turn at the foot of the stairs
  walk(NORTH, 57);
  assert.ok(near(s.y, 3.32, 0.01), `stairs blocked at z=${s.z}`);
  walk(EAST, 117);
  assert.ok(s.x > -18.6 && near(s.y, 3.32, 0.01), `balcony blocked at x=${s.x}`);
  walk(WEST, 117);
  walk(SOUTH, 57);
  walk(EAST, 33);
  walk(SOUTH, 33);
  assert.ok(near(s.x, -24.5, 0.15) && near(s.z, -13.5, 0.15) && near(s.y, 0, 0.01), 'back outside the house');
});

for (const [place, xs, startY, startZ, yaw, ticks, endY, endZ] of [
  ['north boathouse steps', [22, 24, 25.5], -6, 1.3, SOUTH, 60, -5, 5.7],
  ['west shore steps', [-22, -21, -20], -7.6, 24, NORTH, 78, -6, 18.2],
]) {
  test(`Beacon: walk the ${place} in both directions`, async () => {
    const world = createWorld(await loadMap('beacon'));
    for (const x of xs) {
      const a = actor(world, x, startY, startZ, yaw);
      const s = a.state;
      a.step(FORWARD, ticks, checkBeaconWalk);
      assert.ok(near(s.y, endY, 0.01) && near(s.z, endZ, 0.2), `ascending at x=${x} stopped at y=${s.y}, z=${s.z}`);
      a.step(0, 8, checkBeaconWalk);
      a.cmd.yaw = yaw === NORTH ? SOUTH : NORTH;
      a.step(FORWARD, ticks, checkBeaconWalk);
      a.step(0, 8, checkBeaconWalk);
      assert.ok(near(s.y, startY, 0.01) && near(s.z, startZ, 0.15), `descending at x=${x} stopped at y=${s.y}, z=${s.z}`);
    }
  });
}

test('Beacon: the slipway is a walkable return from the water all the way to the deck', async () => {
  const world = createWorld(await loadMap('beacon'));
  for (const x of [21, 24, 27]) {
    const a = actor(world, x, -7.6, 23, NORTH);
    a.step(FORWARD, 142);
    assert.ok(a.state.z < 13.5 && near(a.state.y, -5, 0.01), `x=${x} stopped at z=${a.state.z}`);
    a.step(0, 10);
    a.cmd.yaw = SOUTH;
    a.step(FORWARD, 146);
    assert.ok(a.state.z > 22.5 && near(a.state.y, -7.6, 0.01), `x=${x} stopped at z=${a.state.z}`);
  }
});

test('stairs and ramps of testrange: walking and sprinting up or down never leaves the ground', async () => {
  const world = createWorld(await loadMap('testrange'));
  const routes = [
    // [name, start, yaw, target height, direction]
    ['office stairs up', [8.8, 0.08, -12.1], EAST, 3.2, 1],
    ['office stairs down', [15, 3.2, -12.1], WEST, 0.08, -1],
    ['platform stairs up', [16, 0, 4.5], SOUTH, 1.5, 1],
    ['platform stairs down', [16, 1.5, 9.5], NORTH, 0, -1],
    ['ramp up', [6, 0, 13.5], EAST, 1.5, 1],
    ['ramp down', [13.5, 1.5, 13.5], WEST, 0, -1],
  ];
  for (const [name, start, yaw, targetY, dir] of routes) {
    for (const buttons of [FORWARD, FORWARD | SPRINT, FORWARD | CROUCH]) {
      const a = actor(world, start[0], start[1], start[2], yaw);
      const label = `${name} (${buttons})`;
      let lastY = a.state.y;
      let lifted = 0;
      let dropped = 0;
      let footsteps = 0;
      let arrived = 0;
      let ticks = 0;
      const check = (out, s) => {
        const i = ticks;
        if (!s.onGround) assert.fail(`${label}: left the ground at tick ${i}, (${s.x}, ${s.y}, ${s.z})`);
        if (out.landed) assert.fail(`${label}: landed at tick ${i}`);
        if (out.jumped || out.slideStart) assert.fail(`${label}: unexpected action`);
        assert.equal(s.vy, 0);
        // Height only ever changes the way we are going, in steps no taller than a riser.
        assert.ok((s.y - lastY) * dir >= -1e-9, `${label}: height went the wrong way at tick ${i}`);
        assert.ok(Math.abs(s.y - lastY) <= 0.2 + 2 * SKIN, `${label}: ${s.y - lastY} m in one tick`);
        assert.ok(near(out.stepY, s.y - lastY, 0.006), `${label}: stepY ${out.stepY} reports the height change ${s.y - lastY}`);
        if (out.stepY > 0) lifted++;
        if (out.stepY < 0) dropped++;
        if (out.footstep) footsteps++;
        lastY = s.y;
      };
      // Keep going until the far level has been underfoot for a few ticks (never long enough to walk off it).
      while (arrived < 8 && ticks < 600) {
        a.step(buttons, 1, check);
        ticks++;
        if (near(a.state.y, targetY, 2 * SKIN)) {
          // Judged on the tick the far level is reached (a wall may be right behind it).
          if (arrived === 0 && buttons & SPRINT) assert.ok(a.state.sprinting && near(hspeed(a.state), MOVE.SPRINT_SPEED), `${label}: sprint survives the steps`);
          arrived++;
        }
      }
      assert.ok(arrived >= 8 && near(a.state.y, targetY, 2 * SKIN), `${label}: arrived at y ${a.state.y}, wanted ${targetY} (${ticks} ticks)`);
      if (dir > 0) assert.ok(lifted >= 8 && dropped === 0, `${label}: ${lifted} step-ups`);
      else assert.ok(dropped >= 8 && lifted === 0, `${label}: ${dropped} ground snaps`);
      assert.ok(footsteps >= 1, `${label}: footsteps keep coming on steps`);
    }
  }
  // A slide down the platform steps stays a slide (grounded all the way).
  const a = actor(world, 16, 1.5, 12, NORTH);
  a.step(FORWARD | SPRINT, 30);
  assert.ok(a.state.sprinting && a.state.z < 10 && a.state.z > 8);
  a.step(FORWARD | SPRINT | CROUCH, 1);
  assert.ok(a.out.slideStart);
  let slidTicks = 0;
  a.step(FORWARD | SPRINT | CROUCH, 40, (out, s) => {
    if (s.sliding) slidTicks++;
    assert.ok(s.onGround && !out.landed);
  });
  assert.ok(slidTicks >= 40 && a.state.y < 0.01 && a.state.z < 5.6, `slid down the steps (${slidTicks} ticks, z ${a.state.z})`);
});

test('crouch: fits under a 1.3 m opening, cannot stand or jump inside, stands up again outside', () => {
  const world = arena((b) => {
    b.box([5, 1.3, -2], [9, 3, 2], 'concrete'); // a 4 m long, 1.3 m high crawl space
  });
  // Standing: blocked at the lintel.
  const tall = actor(world, 2, 0, 0);
  tall.step(FORWARD, 120);
  assert.ok(near(tall.state.x, 5 - MOVE.HULL_HALF - SKIN) && !tall.state.crouched);
  // The blend takes CROUCH_TIME (0.16 s = 10 ticks) each way; the hull changes at once.
  const a = actor(world, 2, 0, 0);
  a.step(CROUCH, 1);
  assert.ok(a.state.crouched && near(a.state.crouchT, DT / MOVE.CROUCH_TIME));
  a.step(CROUCH, 8);
  assert.ok(a.state.crouchT < 1);
  a.step(CROUCH, 1);
  assert.equal(a.state.crouchT, 1);
  assert.equal(canStand(a.state, world), true);
  a.step(0, 1);
  assert.ok(!a.state.crouched && a.state.crouchT < 1);
  a.step(0, 9);
  assert.equal(a.state.crouchT, 0);
  // Crouch-walk in.
  a.step(FORWARD | CROUCH, 150);
  assert.ok(a.state.x > 6 && a.state.x < 8.5, `inside the crawl space (x ${a.state.x})`);
  assert.equal(canStand(a.state, world), false);
  // Let go of CROUCH: still crouched, still at crouch speed, cannot sprint or jump.
  a.step(FORWARD | SPRINT, 5, (out, s) => {
    assert.ok(s.crouched && !s.sprinting && s.crouchT === 1);
    assert.ok(near(hspeed(s), MOVE.CROUCH_SPEED));
  });
  const before = a.state.y;
  a.step(JUMP, 1);
  assert.ok(!a.out.jumped && a.state.onGround && a.state.y === before, 'no jump without head room');
  a.step(0, 5);
  assert.ok(a.state.crouched);
  // Walk out the far side: stands up by itself as soon as the hull is clear.
  let stoodAt = -1;
  a.step(FORWARD, 200, (out, s) => {
    if (stoodAt < 0 && !s.crouched) stoodAt = s.x;
  });
  assert.ok(stoodAt >= 9 + MOVE.HULL_HALF - 0.05 && stoodAt < 9 + MOVE.HULL_HALF + 0.1, `stood up at x ${stoodAt}`);
  assert.equal(a.state.crouchT, 0);
  // Crouching in the air keeps the feet where they are (the hull shrinks from the top).
  const j = actor(world, -10, 0, 0);
  j.step(JUMP, 1);
  j.step(0, 10);
  const y = j.state.y;
  const vy = j.state.vy;
  j.step(CROUCH, 1);
  assert.ok(j.state.crouched && near(j.state.y, y + (vy - MOVE.GRAVITY * DT) * DT));
  // Crouch-jump: allowed with head room, hull stays crouched while the key is held.
  const k = actor(world, -10, 0, 5);
  k.step(CROUCH, 12);
  k.step(CROUCH | JUMP, 1);
  assert.ok(k.out.jumped && k.state.crouched);
});

test('slide: sprint + crouch, 0.75 s from 8.5 to 4.2 m/s with no steering, then a 1 s cooldown', () => {
  const world = arena();
  const a = actor(world, 0, 0, 0);
  a.step(FORWARD | SPRINT, 30);
  const from = clonePlayerState(a.state);
  a.step(FORWARD | SPRINT | CROUCH, 1);
  assert.ok(a.out.slideStart && a.state.sliding && a.state.crouched && !a.state.sprinting);
  assert.ok(near(a.state.slideDirX, 1, 1e-12) && near(a.state.slideDirZ, 0, 1e-12));
  assert.equal(a.state.slideTimer, MOVE.SLIDE_TIME);
  assert.ok(near(hspeed(a.state), MOVE.SLIDE_SPEED));
  // The rest of the slide; steering, looking around and other keys change nothing.
  const total = Math.round(MOVE.SLIDE_TIME * 60);
  let ticks = 1;
  let last = hspeed(a.state);
  a.cmd.yaw = 2.1;
  a.step(LEFT | BACK | CROUCH, total - 1, (out, s, i) => {
    assert.ok(s.sliding && !out.slideEnd, `still sliding at tick ${i + 1}`);
    ticks++;
    const expected = MOVE.SLIDE_END_SPEED + (MOVE.SLIDE_SPEED - MOVE.SLIDE_END_SPEED) * (1 - (i + 1) / total);
    assert.ok(near(hspeed(s), expected, 1e-9), `speed profile at tick ${i + 1}: ${hspeed(s)} vs ${expected}`);
    assert.ok(hspeed(s) < last && near(s.vz, 0, 1e-12) && s.vx > 0);
    last = hspeed(s);
    assert.equal(out.footstep, false, 'no footsteps while sliding');
  });
  assert.equal(ticks, total);
  a.cmd.yaw = EAST;
  a.step(FORWARD | SPRINT | CROUCH, 1);
  assert.ok(a.out.slideEnd && !a.state.sliding, `ends on tick ${total} exactly (${MOVE.SLIDE_TIME} s)`);
  assert.equal(a.state.slideCooldown, MOVE.SLIDE_COOLDOWN);
  assert.ok(a.state.crouched, 'stays crouched while CROUCH is held');
  const dist = a.state.x - from.x;
  const expectedDist = ((MOVE.SLIDE_SPEED + MOVE.SLIDE_END_SPEED) / 2) * MOVE.SLIDE_TIME;
  assert.ok(Math.abs(dist - expectedDist) < 0.3, `slide covers about ${expectedDist.toFixed(1)} m (${dist})`);
  // Stand up, sprint, try again at once: only a crouch (cooldown), no slide.
  a.step(FORWARD | SPRINT, 20);
  assert.ok(a.state.sprinting);
  a.step(FORWARD | SPRINT | CROUCH, 1);
  assert.ok(!a.out.slideStart && !a.state.sliding && a.state.crouched);
  a.step(FORWARD | SPRINT, 45);
  a.step(FORWARD | SPRINT | CROUCH, 1);
  assert.ok(a.out.slideStart, 'after the cooldown it works again');
  // A jump ends the slide and really jumps, keeping the speed.
  a.step(FORWARD | SPRINT | CROUCH, 10);
  const speed = hspeed(a.state);
  a.step(FORWARD | SPRINT | CROUCH | JUMP, 1);
  assert.ok(a.out.jumped && a.out.slideEnd && !a.state.sliding && !a.state.onGround);
  assert.equal(hspeed(a.state), speed, 'the slide velocity carries into the jump untouched');
  a.step(FORWARD | SPRINT | CROUCH, 10, (out, s) => assert.ok(near(hspeed(s), speed) && !s.onGround, 'and through the air'));

  // Slide straight out of a sprint-jump: the press on the first full ground tick after landing counts.
  const q = actor(world, 0, 0, 30);
  q.step(FORWARD | SPRINT, 30);
  q.step(FORWARD | SPRINT | JUMP, 1);
  let landed = false;
  let slid = false;
  q.step(FORWARD | SPRINT, 60, (out) => {
    if (out.landed && !slid) landed = true;
    else if (landed && !slid) {
      // one full tick on the ground has passed since the landing
      slid = true;
      q.step(FORWARD | SPRINT | CROUCH, 1);
      assert.ok(q.out.slideStart && near(hspeed(q.state), MOVE.SLIDE_SPEED), 'jump, land, slide');
    }
  });
  assert.ok(landed && slid);
  // Fast but not sprinting (SPRINT released on landing): CROUCH is only a crouch. Pressed on the
  // first grounded tick, while the landing (rule 9) still leaves more than SLIDE_MIN_SPEED.
  const r = actor(world, 0, 0, 35);
  r.step(FORWARD | SPRINT, 30);
  r.step(FORWARD | SPRINT | JUMP, 1);
  let tried = false;
  r.step(FORWARD, 60, (out, s) => {
    if (!tried && out.landed) {
      tried = true;
      assert.ok(hspeed(s) > MOVE.SLIDE_MIN_SPEED, 'still carrying sprint speed');
      r.step(FORWARD | CROUCH, 1);
      assert.ok(!r.out.slideStart && !r.state.sliding && r.state.crouched, 'no slide without the sprint key');
    }
  });
  assert.ok(tried);

  // Not from a walk, not from standing, not in the air.
  const w = actor(world, 0, 0, 10);
  w.step(FORWARD, 30);
  w.step(FORWARD | CROUCH, 1);
  assert.ok(!w.out.slideStart && w.state.crouched && !w.state.sliding);
  const j = actor(world, 0, 0, 20);
  j.step(FORWARD | SPRINT, 30);
  j.step(FORWARD | SPRINT | JUMP, 1);
  j.step(FORWARD | SPRINT, 3);
  j.step(FORWARD | SPRINT | CROUCH, 1);
  assert.ok(!j.out.slideStart && !j.state.sliding);
});

test('slide: ends against a wall, when the ground ends, and passes under low cover', () => {
  const world = arena((b) => {
    b.wall([10, -3], [10, 3], { height: 3, thickness: 0.2 });
    b.box([-10, 0, 10], [3, 2, 14], 'concrete'); // a 2 m high deck ending at x = 3
    b.box([6, 1.3, 19], [8, 3, 23], 'concrete'); // low cover on a third lane
  });
  // Wall: blocked below 1 m/s -> slideEnd, cooldown starts.
  const a = actor(world, 4, 0, 0);
  a.step(FORWARD | SPRINT, 20);
  a.step(FORWARD | SPRINT | CROUCH, 1);
  assert.ok(a.out.slideStart);
  let endedAt = -1;
  a.step(FORWARD | SPRINT | CROUCH, 44, (out, s, i) => {
    if (out.slideEnd && endedAt < 0) endedAt = i;
  });
  assert.ok(endedAt >= 0 && endedAt < 40 && !a.state.sliding, `the wall ended the slide early (tick ${endedAt} of 45)`);
  assert.equal(a.state.slideCooldown > 0, true);
  assert.ok(near(a.state.x, 9.9 - MOVE.HULL_HALF - SKIN));
  // Ledge: the slide ends on the tick the ground is gone; the fall continues crouched or not by the key.
  const l = actor(world, -3, 2, 12);
  l.step(FORWARD | SPRINT, 30);
  l.step(FORWARD | SPRINT | CROUCH, 1);
  assert.ok(l.out.slideStart);
  let off = false;
  l.step(FORWARD | SPRINT | CROUCH, 60, (out, s) => {
    if (out.slideEnd) {
      off = true;
      assert.ok(!s.onGround, 'ended by leaving the ground');
    }
    if (!s.onGround) assert.ok(!s.sliding);
  });
  assert.ok(off && l.state.onGround && near(l.state.y, 0, SKIN + 1e-9));
  // Low cover: a slide goes under a 1.3 m edge that stops a sprint.
  const s1 = actor(world, 1, 0, 21);
  s1.step(FORWARD | SPRINT, 60);
  assert.ok(near(s1.state.x, 6 - MOVE.HULL_HALF - SKIN), 'sprinting upright: stopped');
  const s2 = actor(world, 1, 0, 21);
  let went = false;
  s2.step(FORWARD | SPRINT, 200, (out, s) => {
    if (!went && s.x > 3.5) {
      went = true;
      s2.step(FORWARD | SPRINT | CROUCH, 1);
      assert.ok(s2.out.slideStart);
    }
  });
  assert.ok(s2.state.x > 8.5, `slid under and came out the other side (x ${s2.state.x})`);
  assert.ok(!s2.state.crouched && s2.state.sprinting, 'back on its feet and sprinting');
});

test('landing: after more than LAND_SLOW_AIRTIME in the air, horizontal speed × LAND_SPEED_MULT once, then the ground acceleration takes over; a short hop and a mantle are not slowed', () => {
  const world = arena((b) => b.box([5, 0, -1], [7, 1.3, 1], 'wood_crate'));
  // A KR-7 sprint jump, FORWARD | SPRINT held throughout.
  const a = actor(world, -38, 0, 10);
  a.step(FORWARD | SPRINT, 30);
  a.step(FORWARD | SPRINT | JUMP, 1);
  let landed = -1;
  const speeds = [];
  a.step(FORWARD | SPRINT, 60, (out, s, i) => {
    if (out.landed && landed < 0) landed = i;
    speeds.push(hspeed(s));
  });
  assert.ok(landed > 0, 'it landed');
  assert.ok(near(speeds[landed], MOVE.SPRINT_SPEED * MOVE.LAND_SPEED_MULT, 1e-9), `landing tick: ${speeds[landed]}`);
  assert.ok(speeds[landed + 1] > speeds[landed], 'the next tick accelerates again');
  assert.ok(near(speeds[landed + 2], MOVE.SPRINT_SPEED), `back at sprint speed two ticks on: ${speeds[landed + 2]}`);
  // A pinned landing: 9 ticks of airtime (0.15 s, not more than LAND_SLOW_AIRTIME) keep the speed, 10 do not.
  const pinned = (airTime, z) => {
    const p = actor(world, 0, 0.02, z);
    p.state.onGround = false;
    p.state.y = 0.02;
    p.state.fallPeakY = 0.02;
    p.state.vy = -1;
    p.state.vx = 6;
    p.state.airTime = airTime;
    p.step(0, 1);
    assert.ok(p.out.landed, 'the pinned state lands on its first tick');
    const r = { speed: hspeed(p.state), onLanding: p.state.airTime };
    p.step(0, 1);
    r.after = p.state.airTime;
    return r;
  };
  const hop = pinned(9 * DT, -20);
  assert.equal(hop.speed, 6, 'a short hop keeps its speed');
  assert.equal(hop.onLanding, 9 * DT, 'airTime holds its value on the landing tick');
  assert.equal(hop.after, 0, 'and is 0 one grounded tick later');
  const fall = pinned(10 * DT, -25);
  assert.ok(near(fall.speed, 6 * MOVE.LAND_SPEED_MULT), `a real fall is slowed: ${fall.speed}`);
  assert.equal(fall.onLanding, 10 * DT);
  assert.equal(fall.after, 0);
  // A mantle ends on its landed tick at MANTLE_EXIT_SPEED: never slowed.
  const m = actor(world, 5 - MOVE.HULL_HALF - 0.1, 0, 0);
  m.step(FORWARD | JUMP, 1);
  assert.ok(m.state.mantleTimer > 0);
  let mantleLanded = false;
  for (let i = 0; i < 60 && !mantleLanded; i++) {
    m.step(FORWARD, 1);
    if (m.out.landed) {
      mantleLanded = true;
      assert.ok(near(hspeed(m.state), MOVE.MANTLE_EXIT_SPEED), `mantle exit ${hspeed(m.state)}`);
    }
  }
  assert.ok(mantleLanded);
});

test('slide: a sprint-jump with the Bulwark still slides on the first grounded tick', () => {
  const a = actor(arena(), -38, 0, 0, EAST, { primary: 'bulwark', secondary: 'p9', tactical: 'flash' });
  a.step(0, 60);
  a.step(FORWARD | SPRINT, 30);
  a.step(FORWARD | SPRINT | JUMP, 1);
  assert.ok(a.out.jumped);
  for (let i = 0; i < 120 && !a.out.landed; i++) a.step(FORWARD | SPRINT, 1);
  assert.ok(a.out.landed, 'it landed');
  // The landing slow-down leaves the slowest gun under SLIDE_MIN_SPEED: the exemption is exercised.
  assert.ok(hspeed(a.state) < MOVE.SLIDE_MIN_SPEED, `landed at ${hspeed(a.state)}`);
  a.step(FORWARD | SPRINT | CROUCH, 1);
  assert.ok(a.out.slideStart, 'still a slide on the first grounded tick');
});

test('pressing into a wall at an angle keeps the full tangential speed', () => {
  const world = arena((b) => b.wall([5, -30], [5, 30], { height: 3, thickness: 0.2 }));
  for (const [yaw, buttons, speed] of [[EAST + 0.6, FORWARD, MOVE.WALK_SPEED], [EAST - 0.9, FORWARD | SPRINT, MOVE.SPRINT_SPEED], [EAST + 0.3, FORWARD | CROUCH, MOVE.CROUCH_SPEED]]) {
    const a = actor(world, 3, 0, 0, yaw);
    a.step(buttons, 60);
    const wallX = 4.9 - MOVE.HULL_HALF - SKIN;
    assert.ok(near(a.state.x, wallX, 1e-12), 'at the wall');
    const tangential = -Math.cos(yaw) * speed;
    let z = a.state.z;
    a.step(buttons, 120, (out, s) => {
      assert.equal(s.x, a.state.x);
      assert.ok(near(s.x, wallX, 1e-12), 'no creep, no bounce');
      assert.ok(near(s.vz, tangential, 1e-9), `tangential speed ${s.vz} vs ${tangential}`);
      assert.ok(near(s.z - z, tangential * DT, 1e-12));
      assert.equal(s.vx, 0);
      z = s.z;
    });
  }
});

test('falls: no damage below 5 m, linear to lethal at 14 m, measured from the highest point', () => {
  const heights = [2, 4.9, 6, 8, 11, 14.5];
  const world = arena((b) => {
    heights.forEach((h, i) => b.box([-10, 0, i * 6 - 1.5], [0, h, i * 6 + 1.5], 'concrete'));
  });
  heights.forEach((h, i) => {
    const a = actor(world, -1.5, h, i * 6);
    let landings = 0;
    let peak = 0;
    a.step(FORWARD, 200, (out, s) => {
      if (!s.onGround) {
        peak = Math.max(peak, s.fallPeakY);
        assert.equal(s.groundSurface, -1);
      }
      if (out.landed) {
        landings++;
        const expected = fallDamage(h - s.y);
        assert.ok(near(out.fallDamage, expected, 1e-9), `fall of ${h} m: damage ${out.fallDamage} vs ${expected}`);
        if (h < MOVE.FALL_SAFE) assert.equal(out.fallDamage, 0);
        if (h >= MOVE.FALL_LETHAL) assert.equal(out.fallDamage, 100);
        // v = sqrt(2 g h) with the fall gravity (g × FALL_GRAVITY_MULT), within one tick of it.
        const fallG = MOVE.GRAVITY * MOVE.FALL_GRAVITY_MULT;
        assert.ok(Math.abs(out.landSpeed - Math.sqrt(2 * fallG * h)) < fallG * DT * 1.5, `fall of ${h} m: land speed ${out.landSpeed}`);
        // A HARD_LANDING_SPEED (10.3 m/s) landing comes from a walk-off of about 2 m: every one of these is hard.
        assert.equal(isHardLanding(out.landSpeed), true, `a fall of ${h} m is a hard landing (${out.landSpeed} m/s)`);
      } else {
        assert.equal(out.fallDamage, 0);
      }
    });
    assert.equal(landings, 1);
    assert.ok(near(peak, h, 1e-9), 'the peak is the ledge height');
    assert.ok(a.state.onGround && near(a.state.y, 0, SKIN + 1e-9) && a.state.fallPeakY === a.state.y);
    assert.ok(a.state.x > 0.3, 'kept its forward momentum through the fall');
  });
  assert.ok(near(fallDamage(8), 100 / 3, 1e-9));
  // Jumping off the 4.9 m ledge adds the jump height: now it hurts.
  const a = actor(world, -1.2, 4.9, 6);
  a.step(FORWARD, 8);
  a.step(FORWARD | JUMP, 1);
  let damage = -1;
  a.step(FORWARD, 200, (out, s) => {
    if (out.landed && s.y < 1) damage = out.fallDamage;
  });
  assert.ok(damage > 5 && damage < 12, `jumping off 4.9 m: ${damage} damage (about (4.9 + 1.03 - 5) / 9 * 100)`);
});

test('hard landing (M2): a 0.55 m jump-off is not hard, a 2.1 m walk-off is, in the sim and in the land event', () => {
  const world = arena((b) => {
    b.box([-10, 0, -1.5], [0, 0.55, 1.5], 'concrete');
    b.box([-10, 0, 4.5], [0, 2.1, 7.5], 'concrete');
  });
  const lands = [];
  const emitter = createSimEventEmitter((name, p) => {
    if (name === EV.LAND && p.y < 0.1) lands.push({ speed: p.speed, hard: p.hard });
  });
  const landOff = (y, z, jump) => {
    const a = actor(world, -1.2, y, z);
    const prev = clonePlayerState(a.state);
    a.step(FORWARD, 5);
    if (jump) a.step(FORWARD | JUMP, 1);
    let speed = -1;
    a.step(FORWARD, 120, (out, s) => {
      emitter.emitStep(out, prev, s, world);
      if (out.landed && s.y < 0.1) speed = out.landSpeed;
    });
    return speed;
  };
  const hop = landOff(0.55, 0, true);
  const drop = landOff(2.1, 6, false);
  // A jump off 0.55 m falls 1.58 m: 9.17 m/s, hard under the old 9, not under HARD_LANDING_SPEED.
  assert.ok(hop > 9 && hop < MOVE.HARD_LANDING_SPEED, `the 0.55 m jump-off lands at ${hop} m/s`);
  assert.equal(isHardLanding(hop), false);
  // The 2.1 m walk-off lands on the 10.3 m/s step of the fall speeds (20 + 26k) / 60, so the
  // float residue must not decide it: isHardLanding takes it as at the threshold.
  assert.ok(Math.abs(drop - MOVE.HARD_LANDING_SPEED) < 1e-9, `the 2.1 m walk-off lands at ${drop} m/s`);
  assert.equal(isHardLanding(drop), true);
  assert.equal(isHardLanding(MOVE.HARD_LANDING_SPEED - 1e-12), true, 'a residue under it is still the threshold');
  assert.equal(isHardLanding(MOVE.HARD_LANDING_SPEED - 0.4), false, 'the next step down (9.87 m/s) is not');
  assert.deepEqual(lands.map((l) => l.hard), [false, true], 'the land events say the same');
});

test('footsteps: one per stride on the surface underfoot, by gait', () => {
  const world = arena((b) => {
    b.floor([0, -3], [30, 3], 0.02, 'wood_planks', { thickness: 0.02 });
    b.floor([30, -3], [60, 3], 0.02, 'metal_plate', { thickness: 0.02 });
  });
  const collect = (buttons, ticks, x = 2) => {
    const a = actor(world, x, 0.02, 0);
    const steps = [];
    const from = a.state.x;
    a.step(buttons, ticks, (out, s) => {
      if (out.footstep) steps.push({ x: s.x, surface: out.footstepSurface, kind: out.footstepKind });
      else assert.deepEqual([out.footstepSurface, out.footstepKind], [-1, 0]);
    });
    return { steps, dist: a.state.x - from, state: a.state };
  };
  const wood = surfaceIndex('wood_planks');
  const metal = surfaceIndex('metal_plate');
  let r = collect(FORWARD, 300);
  assert.equal(r.steps.length, Math.floor(r.dist / MOVE.STRIDE_WALK), `walk: ${r.steps.length} steps over ${r.dist} m`);
  assert.ok(r.steps.every((s) => s.kind === STEP_KIND.WALK && s.surface === wood));
  for (let i = 1; i < r.steps.length; i++) assert.ok(near(r.steps[i].x - r.steps[i - 1].x, MOVE.STRIDE_WALK, MOVE.WALK_SPEED * DT + 1e-9), 'evenly spaced');
  assert.equal(r.state.groundSurface, wood);
  r = collect(FORWARD | SPRINT, 300);
  assert.equal(r.steps.length, Math.floor(r.dist / MOVE.STRIDE_SPRINT));
  assert.ok(r.steps.slice(1).every((s) => s.kind === STEP_KIND.SPRINT));
  assert.ok(r.steps.some((s) => s.surface === wood) && r.steps.some((s) => s.surface === metal), 'the surface follows the floor');
  assert.ok(r.steps.every((s) => (s.surface === metal) === s.x > 30 - 0.36), 'each step reports what is under the player');
  r = collect(FORWARD | CROUCH, 300);
  assert.equal(r.steps.length, Math.floor(r.dist / MOVE.STRIDE_CROUCH));
  assert.ok(r.steps.every((s) => s.kind === STEP_KIND.CROUCH));
  // None while standing, pushing against a wall, or in the air.
  assert.equal(collect(0, 120).steps.length, 0);
  const a = actor(world, 2, 0.02, 0);
  a.step(FORWARD | SPRINT, 20);
  const stepsBefore = a.state.stepDist;
  let airSteps = 0;
  a.step(FORWARD | SPRINT | JUMP, 1);
  a.step(FORWARD | SPRINT, 30, (out, s) => {
    if (!s.onGround && out.footstep) airSteps++;
  });
  assert.equal(airSteps, 0);
  assert.ok(a.state.stepDist >= stepsBefore);
  const wall = arena((b) => b.wall([3, -3], [3, 3], { height: 3 }));
  const p = actor(wall, 2, 0, 0);
  let pushing = 0;
  p.step(FORWARD, 200, (out, s, i) => {
    if (i > 30 && out.footstep) pushing++;
  });
  assert.equal(pushing, 0, 'walking on the spot against a wall is silent');
});

test('air control: momentum is kept, input only bends or brakes it', () => {
  const world = arena();
  // No input in the air: horizontal velocity does not change at all.
  const a = actor(world, 0, 0, 0);
  a.step(FORWARD | SPRINT, 30);
  a.step(FORWARD | SPRINT | JUMP, 1);
  const vx = a.state.vx;
  assert.ok(near(vx, MOVE.SPRINT_SPEED));
  const vz = a.state.vz;
  assert.ok(near(vz, 0, 1e-12));
  a.step(0, 20, (out, s) => assert.deepEqual([s.vx, s.vz], [vx, vz]));
  // Holding forward does not push past the speed already carried.
  const b = actor(world, 0, 0, 5);
  b.step(FORWARD | SPRINT, 30);
  b.step(FORWARD | SPRINT | JUMP, 1);
  b.step(FORWARD | SPRINT, 25, (out, s) => assert.ok(hspeed(s) <= MOVE.SPRINT_SPEED + 1e-9 && hspeed(s) > MOVE.SPRINT_SPEED - 1e-9));
  // Pulling back brakes at ACCEL_AIR, far weaker than on the ground.
  const c = actor(world, 0, 0, 10);
  c.step(FORWARD, 30);
  c.step(FORWARD | JUMP, 1);
  c.step(BACK, 10);
  assert.ok(near(c.state.vx, MOVE.WALK_SPEED - MOVE.ACCEL_AIR * DT * 10, 1e-9));
  // A standing jump can drift, but only up to walking pace.
  const d = actor(world, 0, 0, 15);
  d.step(JUMP, 1);
  d.step(RIGHT, 30, (out, s) => assert.ok(hspeed(s) <= MOVE.WALK_SPEED * MOVE.STRAFE_MULT + 1e-9));
  assert.ok(near(d.state.vz, MOVE.ACCEL_AIR * DT * 30, 1e-9) && near(d.state.vx, 0, 1e-12));
  // Strafing in the air turns the velocity without adding to it.
  const e = actor(world, 0, 0, 20);
  e.step(FORWARD | SPRINT, 30);
  e.step(FORWARD | SPRINT | JUMP, 1);
  e.step(RIGHT, 20, (out, s) => assert.ok(hspeed(s) <= MOVE.SPRINT_SPEED + 1e-9));
  assert.ok(e.state.vz > 1.5 && e.state.vx < MOVE.SPRINT_SPEED);
  // Gravity and terminal velocity.
  const f = createPlayerState(7);
  resetForSpawn(f, 0, 25, 0, 0, KR7);
  f.onGround = false;
  f.vy = -44.9;
  const out = createSimOut();
  stepMovement(f, createInputCmd(), world, DT, out);
  assert.equal(f.vy, -MOVE.TERMINAL_VELOCITY);
  assert.ok(near(f.y, 25 - MOVE.TERMINAL_VELOCITY * DT));
});

test('stepMovement alone (the server idle step) coasts, falls and lands without touching weapon or input state', () => {
  const world = arena((b) => b.box([-10, 0, -2], [3, 2, 2], 'concrete'));
  const a = actor(world, 2.3, 2, 0);
  a.step(FORWARD | SPRINT, 12);
  const s = a.state;
  assert.ok(s.sprinting && s.onGround);
  s.stamina = 0.5;
  const idle = createInputCmd();
  idle.yaw = s.yaw;
  idle.seq = 999;
  const out = createSimOut();
  const frozen = clonePlayerState(s);
  let landed = 0;
  for (let i = 0; i < 120; i++) {
    stepMovement(s, idle, world, DT, resetSimOut(out));
    if (out.landed) landed++;
    assert.ok(!out.jumped && !out.slideStart && !out.fired);
  }
  assert.equal(landed, 1, 'walked off the deck on its momentum and landed');
  assert.ok(s.onGround && near(s.y, 0, SKIN + 1e-9) && hspeed(s) === 0 && !s.sprinting);
  // The pool lives in stepMovement, so idle steps refill it: 54 delay ticks, then 66 standing ticks.
  assert.ok(near(s.stamina, 0.5 + 66 / (MOVE.STAMINA_REST_TIME * 60), 1e-9), `idle steps refill the pool: ${s.stamina}`);
  for (const k of ['prevButtons', 'lastSeq', 'slot', 'switchTimer', 'fireCooldown', 'sprintOutTimer', 'adsProgress', 'bloom', 'reloadPhase', 'equipPhase', 'meleeTimer', 'spawnProt', 'health']) {
    assert.equal(s[k], frozen[k], `${k} untouched`);
  }
  assert.deepEqual(s.ammo, frozen.ammo);
  // The lean lives in stepMovement too: idle steps (buttons 0) bring a full lean to exactly 0 in 12.
  const open = arena();
  const l = actor(open, 0, 0, 0);
  l.step(0, 40);
  l.step(BUTTON.LEAN_RIGHT, 20);
  assert.equal(l.state.lean, 1);
  idle.yaw = l.state.yaw;
  for (let i = 1; i <= 12; i++) {
    stepMovement(l.state, idle, open, DT, resetSimOut(out));
    if (i < 12) assert.ok(l.state.lean > 0, `idle step ${i}: ${l.state.lean}`);
    else assert.equal(l.state.lean, 0, 'the 12th idle step centres it');
  }
});

test('never stuck on walkable ground: the sim performs every flat, step and jump move of the reachability grid', async () => {
  // shared/maps/reach.js is the model map authors and bots trust: a column grid
  // (0.25 m) whose neighbouring nodes are connected when the height difference
  // is at most a jump. Whatever it calls a move between two nodes, a player
  // must be able to do: walk it, step it, or jump it.
  const map = await loadMap('testrange');
  const world = createWorld(map);
  const grid = buildReachGrid(map);
  const half = MOVE.HULL_HALF;
  // The grid uses the player hull; keep only the nodes the real hull fits in (a guard against drift).
  const fits = (p, y) => !world.overlapBox(p[0] - half, y, p[2] - half, p[0] + half, y + MOVE.HULL_CROUCH, p[2] + half);
  const s = createPlayerState(1);
  const out = createSimOut();
  const cmd = createInputCmd();
  /**
   * Start on node `pa`, head for node `pb`: push forward until level with it,
   * then let go (and brake in the air). True once grounded at pb's height
   * within `reach` of it.
   */
  const attempt = (pa, pb, crouch, jump, ticks, reach) => {
    resetForSpawn(s, pa[0], pa[1], pa[2], 0, KR7);
    s.prevButtons = 0;
    s.crouched = crouch;
    s.crouchT = crouch ? 1 : 0;
    const dirX = (pb[0] - pa[0]) / grid.cell;
    const dirZ = (pb[2] - pa[2]) / grid.cell;
    cmd.yaw = yawFromDir(dirX, dirZ);
    for (let i = 1; i <= ticks; i++) {
      const past = (s.x - pb[0]) * dirX + (s.z - pb[2]) * dirZ > 0;
      cmd.seq = i;
      cmd.buttons = (past ? (s.onGround ? 0 : BACK) : FORWARD) | (crouch ? CROUCH : 0) | (jump && i === 2 ? JUMP : 0);
      stepPlayer(s, cmd, world, DT, resetSimOut(out));
      if (s.onGround && Math.abs(s.y - pb[1]) < 0.03 && Math.hypot(s.x - pb[0], s.z - pb[2]) < reach) return true;
    }
    return false;
  };
  const counts = { flat: 0, stepUp: 0, stepDown: 0, jump: 0 };
  const neighbours = [1, -1, grid.nx, -grid.nx];
  for (let a = 0; a < grid.nodeCount; a++) {
    const col = grid.nodeCol[a];
    const pa = grid.nodePos(a);
    // Every third column on open ground; every node that is not at ground level (stairs, props, floors).
    if (pa[1] < 0.05 && col % 3 !== 0) continue;
    if (!fits(pa, pa[1])) continue;
    for (const d of neighbours) {
      const to = col + d;
      if (to < 0 || to >= grid.nx * grid.nz) continue;
      if (Math.abs(d) === 1 && Math.floor(to / grid.nx) !== Math.floor(col / grid.nx)) continue;
      for (let b = grid.colStart[to]; b < grid.colStart[to + 1]; b++) {
        if (!grid.canMove(a, b)) continue;
        const pb = grid.nodePos(b);
        const dy = pb[1] - pa[1];
        // Drops are not checked: the grid lets a move fall to ANY lower node of the next column.
        if (dy < -MOVE.STEP_UP) continue;
        if (!fits(pb, pb[1]) || (dy > 0.02 && !fits(pa, pb[1]))) continue;
        const label = `${JSON.stringify(pa)} -> ${JSON.stringify(pb)}`;
        if (dy > MOVE.STEP_UP) {
          counts.jump++;
          // A jump may carry past the target column (the ledge can be a few centimetres wide there).
          assert.ok(attempt(pa, pb, false, true, 80, 1.6) || attempt(pa, pb, true, true, 80, 1.6), `jump ${label}`);
        } else {
          counts[dy > 0.02 ? 'stepUp' : dy < -0.02 ? 'stepDown' : 'flat']++;
          // Walk it crouched or upright; a step between two props with a gap under the hull needs a hop.
          const ok = attempt(pa, pb, true, false, 30, 0.13) || attempt(pa, pb, false, false, 30, 0.13) || (dy > 0.02 && attempt(pa, pb, false, true, 60, 1.6));
          assert.ok(ok, `walk ${label}`);
        }
      }
    }
  }
  assert.ok(counts.flat > 15000 && counts.stepUp > 100 && counts.stepDown > 100 && counts.jump > 200, `coverage ${JSON.stringify(counts)}`);
});

// ---------------------------------------------- stamina and tactical sprint ---
test('stamina: a sprint drains 1/STAMINA_SPRINT_TIME per second; at 0 the player is winded and walks, and the sprint comes back by itself at STAMINA_RESUME', () => {
  const a = actor(arena(), -38, 0, 0);
  const sprintTicks = MOVE.STAMINA_SPRINT_TIME / DT; // 480
  a.step(SPRINT | FORWARD, 60);
  assert.ok(a.state.sprinting);
  assert.ok(near(a.state.stamina, 1 - 60 / sprintTicks, 1e-9), `stamina ${a.state.stamina}`);
  assert.equal(a.state.staminaDelay, MOVE.STAMINA_DELAY);
  // Nearly spent: the sprint runs on until the pool is empty, and that tick is still a sprint.
  a.state.stamina = 0.05;
  let ticks = 0;
  while (a.state.stamina > 0 && ticks < 100) {
    a.step(SPRINT | FORWARD, 1);
    ticks++;
  }
  assert.ok(Math.abs(ticks - 24) <= 1, `emptied after ${ticks} ticks`);
  assert.equal(a.state.stamina, 0);
  assert.equal(a.state.winded, true, 'winded');
  assert.equal(a.state.sprinting, true, 'the tick that empties the pool is still a sprint');
  // Winded: the same keys walk.
  a.step(SPRINT | FORWARD, 1);
  assert.equal(a.state.sprinting, false, 'no sprint while winded');
  a.step(SPRINT | FORWARD, 3);
  assert.ok(near(hspeed(a.state), MOVE.WALK_SPEED), `down to a walk within 4 ticks: ${hspeed(a.state)}`);
  // Held on, the sprint comes back by itself once STAMINA_RESUME is back: one flip, no flicker.
  const flips = [];
  let was = a.state.sprinting;
  a.step(SPRINT | FORWARD, 231, (out, s, i) => {
    if (s.sprinting !== was) flips.push({ tick: 5 + i, on: s.sprinting, winded: s.winded });
    was = s.sprinting;
  });
  assert.equal(flips.length, 1, `one flip: ${JSON.stringify(flips)}`);
  assert.equal(flips[0].on, true);
  assert.equal(flips[0].winded, false);
  // 54 delay ticks, 117 ticks at the walking rate to 30%, then the next tick sprints.
  assert.ok(Math.abs(flips[0].tick - 172) <= 1, `the sprint came back ${flips[0].tick} ticks after the pool emptied`);
});

test('stamina: recovery waits STAMINA_DELAY, then refills in STAMINA_REST_TIME standing or crouched and STAMINA_WALK_TIME on the move, and stops at exactly 1', () => {
  const world = arena();
  const rest = MOVE.STAMINA_REST_TIME / DT; // 270 ticks
  const walk = MOVE.STAMINA_WALK_TIME / DT; // 390 ticks
  const refill = (buttons, z) => {
    const a = actor(world, -30, 0, z);
    if (buttons) a.step(buttons, 20);
    a.state.stamina = 0.5;
    a.state.staminaDelay = 0;
    a.step(buttons, 60);
    return a.state.stamina;
  };
  assert.ok(near(refill(0, 0), 0.5 + 60 / rest, 1e-9), 'standing');
  assert.ok(near(refill(CROUCH, 5), 0.5 + 60 / rest, 1e-9), 'crouched');
  assert.ok(near(refill(FORWARD, 10), 0.5 + 60 / walk, 1e-9), 'walking');
  const c = actor(world, 0, 0, 15);
  c.state.stamina = 0.999;
  c.state.staminaDelay = 0;
  c.step(0, 10);
  assert.equal(c.state.stamina, 1, 'stops at exactly 1');
  // A spend (here a jump from a full pool) holds the refill off for STAMINA_DELAY.
  const d = actor(world, 0, 0, 20);
  d.step(JUMP, 1);
  assert.ok(d.out.jumped);
  assert.ok(near(d.state.stamina, 1 - MOVE.STAMINA_JUMP, 1e-12), `after the jump: ${d.state.stamina}`);
  assert.equal(d.state.staminaDelay, MOVE.STAMINA_DELAY);
  const spent = d.state.stamina;
  d.step(0, 54);
  assert.equal(d.state.stamina, spent, 'no refill during the delay');
  assert.equal(d.state.staminaDelay, 0);
  d.step(0, 1);
  assert.ok(d.state.stamina > spent, 'the refill starts on the 55th tick');
});

test('stamina: a jump costs STAMINA_JUMP, a slide STAMINA_SLIDE, a mantle STAMINA_MANTLE, each also on an empty pool, which leaves the player winded', () => {
  const world = arena((b) => b.box([5, 0, -1], [7, 1.3, 1], 'wood_crate'));
  // A slide start costs STAMINA_SLIDE; the slide tick is no sprint tick, so nothing drains on it.
  const a = actor(world, -38, 0, 10);
  a.step(SPRINT | FORWARD, 30);
  const before = a.state.stamina;
  a.step(SPRINT | FORWARD | CROUCH, 1);
  assert.ok(a.out.slideStart && !a.state.sprinting);
  assert.equal(a.state.stamina, before - MOVE.STAMINA_SLIDE);
  // A mantle costs STAMINA_MANTLE and no jump (out.jumped is only its sound and camera).
  const m = actor(world, 5 - MOVE.HULL_HALF - 0.1, 0, 0);
  m.step(FORWARD | JUMP, 1);
  assert.ok(m.state.mantleTimer > 0 && m.out.jumped, 'a mantle started');
  assert.equal(m.state.stamina, 1 - MOVE.STAMINA_MANTLE);
  // On an empty pool every action still happens; the pool clamps at 0 and the player is winded.
  const j = actor(world, -38, 0, -20);
  j.state.stamina = 0.04;
  j.step(JUMP, 1);
  assert.ok(j.out.jumped && j.state.vy > 0, 'it still jumps');
  assert.equal(j.state.stamina, 0);
  assert.equal(j.state.winded, true);
  const w = actor(world, 5 - MOVE.HULL_HALF - 0.1, 0, 0);
  w.state.stamina = 0;
  w.state.winded = true;
  w.step(FORWARD | JUMP, 1);
  assert.ok(w.state.mantleTimer > 0, 'winded, it still climbs');
  assert.equal(w.state.stamina, 0);
  assert.equal(w.state.staminaDelay, MOVE.STAMINA_DELAY);
  assert.equal(w.state.winded, true);
  const s = actor(world, -38, 0, 20);
  s.step(SPRINT | FORWARD, 30);
  assert.ok(near(hspeed(s.state), MOVE.SPRINT_SPEED));
  s.state.stamina = 0.03;
  s.step(SPRINT | FORWARD | CROUCH, 1);
  assert.ok(s.out.slideStart, 'it still slides');
  assert.equal(s.state.stamina, 0);
  assert.equal(s.state.winded, true);
});

test('stamina (M6): CROUCH + JUMP at a ledge while sprinting is a mantle and no slide at all (one cost, no slide events or cooldown); a slide from an earlier tick keeps its cost', () => {
  const world = arena((b) => b.box([5, 0, -1], [7, 1.3, 1], 'wood_crate'));
  const face = 5 - MOVE.HULL_HALF;
  /** Sprint at the crate from 10 m out until the hull front is within 0.2 m of its face. */
  const runUp = (z) => {
    const a = actor(world, -5, 0, z);
    a.step(SPRINT | FORWARD, 1);
    while (face - a.state.x > 0.2) a.step(SPRINT | FORWARD, 1);
    assert.ok(a.state.sprinting && hspeed(a.state) >= MOVE.SLIDE_MIN_SPEED, 'sprinting at the ledge');
    return a;
  };
  // There, CROUCH alone slides: the slide conditions hold on that tick (the case is not vacuous).
  const c = runUp(0);
  c.step(SPRINT | FORWARD | CROUCH, 1);
  assert.ok(c.out.slideStart && c.state.sliding, 'CROUCH alone slides at the ledge');
  // CROUCH + JUMP on one tick: the mantle wins and the slide never happens at all (fix-wave ruling):
  // one cost, no slide events, no slide cooldown, nothing of the slide left in the state.
  const a = runUp(0);
  const before = a.state.stamina;
  a.step(SPRINT | FORWARD | CROUCH | JUMP, 1);
  assert.ok(a.state.mantleTimer > 0 && !a.state.sliding, 'a mantle');
  assert.ok(!a.out.slideStart && !a.out.slideEnd, 'no slide start or end event');
  assert.equal(a.state.slideCooldown, 0, 'no slide cooldown');
  assert.ok(near(a.state.stamina, before - MOVE.STAMINA_MANTLE, 1e-12), `paid ${before - a.state.stamina}, the mantle's ${MOVE.STAMINA_MANTLE} only`);
  // Exactly a plain JUMP mantle from the same spot, but for the held CROUCH bit.
  const p = runUp(0);
  p.step(SPRINT | FORWARD | JUMP, 1);
  assert.ok(p.state.mantleTimer > 0 && !p.out.slideStart);
  for (const k of Object.keys(p.state)) if (k !== 'prevButtons') assert.deepEqual(a.state[k], p.state[k], `${k}: as a plain mantle`);
  // A slide started on an earlier tick was a slide: it keeps its cost and the mantle adds its own.
  const s = actor(world, -5, 0, 0);
  s.step(SPRINT | FORWARD, 1);
  while (face - s.state.x > 1.2) s.step(SPRINT | FORWARD, 1);
  const sBefore = s.state.stamina;
  s.step(SPRINT | FORWARD | CROUCH, 1);
  assert.ok(s.out.slideStart);
  while (face - s.state.x > 0.2 && s.state.sliding) s.step(FORWARD | CROUCH, 1);
  assert.ok(s.state.sliding, 'still sliding at the ledge');
  s.step(FORWARD | CROUCH | JUMP, 1);
  assert.ok(s.out.slideEnd && s.state.mantleTimer > 0, 'the mantle ended a running slide');
  assert.ok(near(s.state.stamina, sBefore - MOVE.STAMINA_SLIDE - MOVE.STAMINA_MANTLE, 1e-12), `paid ${sBefore - s.state.stamina}: the slide's and the mantle's`);
});

test('winded walks never slide: every gun and the knife walk under SLIDE_MIN_SPEED, so landed under its LAND_SPEED_MULT exemption too', () => {
  // Slides need this tick's sprint keys, not the sprint (rule 5), so a winded player slides from a walk
  // the day a walk reaches SLIDE_MIN_SPEED (or, landed, SLIDE_MIN_SPEED × LAND_SPEED_MULT). Air control
  // never adds speed past the walk, so the walk is the fastest a winded player moves.
  const walks = [...WEAPON_LIST.map((w) => [w.id, moveSpeed(w, false, false, 0)]), ['knife', moveSpeed(null, false, false, 0)]];
  for (const [id, v] of walks) {
    assert.ok(v < MOVE.SLIDE_MIN_SPEED, `${id} walks at ${v} m/s, under SLIDE_MIN_SPEED ${MOVE.SLIDE_MIN_SPEED}`);
    assert.ok(v * MOVE.LAND_SPEED_MULT < MOVE.SLIDE_MIN_SPEED * MOVE.LAND_SPEED_MULT, `${id}: a landed walk stays under the exemption`);
  }
});

test('winded only from an empty pool: a sprint stopped at 20% starts again at once; a respawn refills the pool', () => {
  const world = arena();
  const a = actor(world, -38, 0, 0);
  a.state.stamina = 0.2;
  a.state.winded = false;
  a.step(SPRINT | FORWARD, 1);
  assert.equal(a.state.sprinting, true, 'stopped at 20%: it sprints again');
  const b = actor(world, -38, 0, 5);
  b.state.stamina = 0.2;
  b.state.winded = true;
  b.step(SPRINT | FORWARD, 1);
  assert.equal(b.state.sprinting, false, 'refilling from 0 to 20%: still winded');
  const s = createPlayerState(4);
  s.stamina = 0;
  s.staminaDelay = 0.4;
  s.winded = true;
  resetForSpawn(s, 0, 0, 0, 0, KR7);
  assert.deepEqual([s.stamina, s.staminaDelay, s.winded], [1, 0, false], 'a new life starts with a full pool');
});

test('tactical sprint: TAC_SPRINT on a sprint runs TAC_SPRINT_MULT faster and drains STAMINA_TAC_DRAIN times as fast; at STAMINA_TAC_END it gives way to a plain sprint, winded at 0', () => {
  const TAC = BUTTON.TAC_SPRINT;
  const a = actor(arena(), -38, 0, 0);
  a.step(SPRINT | FORWARD, 20);
  assert.ok(a.state.sprinting && !a.state.tacSprinting);
  const sprint = hspeed(a.state);
  a.state.stamina = 1;
  a.step(SPRINT | FORWARD | TAC, 1);
  assert.ok(a.state.tacSprinting, 'on');
  assert.ok(near(1 - a.state.stamina, 3 / 480, 1e-12), `one tactical tick drains ${1 - a.state.stamina}`);
  a.step(SPRINT | FORWARD | TAC, 19);
  assert.ok(near(hspeed(a.state), sprint * MOVE.TAC_SPRINT_MULT, 1e-9), `faster: ${hspeed(a.state)}`);
  assert.ok(hspeed(a.state) <= MOVE.SLIDE_SPEED, 'never faster than a slide');
  // From a full pool it lasts (1 - STAMINA_TAC_END) / (STAMINA_TAC_DRAIN / STAMINA_SPRINT_TIME):
  // 0.875 / (3/8) = 2.33 s, 140 ticks, the last of them still a tactical one.
  let ticks = 20;
  while (a.state.tacSprinting && ticks < 400) {
    a.step(SPRINT | FORWARD | TAC, 1);
    ticks++;
  }
  assert.equal(ticks, 140, `the tactical sprint lasted ${ticks} ticks`);
  assert.ok(near(a.state.stamina, MOVE.STAMINA_TAC_END, 1e-9), `it ends at STAMINA_TAC_END: ${a.state.stamina}`);
  assert.ok(a.state.sprinting && !a.state.winded, 'and the player sprints on, not winded');
  // Then a plain sprint (TAC_SPRINT still held: it never pulses back on) for STAMINA_TAC_END ×
  // STAMINA_SPRINT_TIME = 1 s, 60 ticks, at sprint speed; the tick that empties the pool is winded.
  let plain = 0;
  let tacAgain = false;
  while (!a.state.winded && plain < 400) {
    a.step(SPRINT | FORWARD | TAC, 1);
    plain++;
    if (a.state.tacSprinting) tacAgain = true;
    if (plain === 10) assert.ok(near(hspeed(a.state), sprint, 1e-9), `back to sprint speed: ${hspeed(a.state)}`);
  }
  assert.equal(tacAgain, false, 'the held bit does not start another tactical sprint');
  assert.equal(plain, 60, `the plain sprint lasted ${plain} ticks`);
  assert.equal(ticks + plain, 200, 'winded on the 200th tick from a full pool');
  assert.ok(a.state.winded && a.state.stamina === 0 && a.state.sprinting, 'spent: winded on a sprinting tick');
  a.step(SPRINT | FORWARD | TAC, 1);
  assert.ok(!a.state.sprinting && !a.state.tacSprinting, 'winded: neither a sprint nor a tactical one');
  // Any spend that takes the pool to STAMINA_TAC_END ends it, here a jump: the air carry is a
  // plain one and the landing sprints at plain speed.
  const j = actor(arena(), -38, 0, 0);
  j.step(SPRINT | FORWARD, 20);
  j.step(SPRINT | FORWARD | TAC, 10);
  assert.ok(j.state.tacSprinting);
  j.state.stamina = 0.2;
  j.step(SPRINT | FORWARD | TAC | JUMP, 1);
  assert.ok(j.out.jumped && !j.state.tacSprinting && !j.state.winded, `the jump took the pool to ${j.state.stamina}: the tactical sprint is over`);
  j.step(SPRINT | FORWARD | TAC, 60);
  assert.ok(j.state.onGround && j.state.sprinting && !j.state.tacSprinting, 'landed: a plain sprint');
  assert.ok(near(hspeed(j.state), sprint, 1e-9), `at sprint speed: ${hspeed(j.state)}`);
  // Starting one needs STAMINA_TAC_MIN (the release tick drains, so the value is set after it).
  const b = actor(arena(), -38, 0, 0);
  b.step(SPRINT | FORWARD, 20);
  b.step(SPRINT | FORWARD, 1);
  b.state.stamina = 0.24;
  b.step(SPRINT | FORWARD | TAC, 1);
  assert.equal(b.state.tacSprinting, false, 'under STAMINA_TAC_MIN: no start');
  b.step(SPRINT | FORWARD, 1);
  b.state.stamina = 0.25;
  b.step(SPRINT | FORWARD | TAC, 1);
  assert.equal(b.state.tacSprinting, true, 'at STAMINA_TAC_MIN: it starts');
});

test('tactical sprint (m3): the pool ends it in one place, the spend that reaches STAMINA_TAC_END; the continue gate reads only the keys and the sprint', () => {
  const TAC = BUTTON.TAC_SPRINT;
  const a = actor(arena(), -38, 0, 0);
  a.step(SPRINT | FORWARD, 20);
  a.step(SPRINT | FORWARD | TAC, 5);
  assert.ok(a.state.tacSprinting);
  // No sim state has a running tactical sprint at or under the line (stepStamina ends it on the spend
  // that reaches it); a pool set there from outside gives one last tactical tick, ended by that tick's spend.
  a.state.stamina = 0.1;
  a.step(SPRINT | FORWARD | TAC, 1);
  assert.ok(near(0.1 - a.state.stamina, MOVE.STAMINA_TAC_DRAIN / (MOVE.STAMINA_SPRINT_TIME / DT), 1e-12), `a tactical tick's drain: ${0.1 - a.state.stamina}`);
  assert.ok(!a.state.tacSprinting && a.state.sprinting, 'then a plain sprint');
});

test('tactical sprint: one per press; held on after the pool runs dry it does not pulse back on', () => {
  const TAC = BUTTON.TAC_SPRINT;
  const a = actor(arena(), -38, 0, 0);
  a.step(SPRINT | FORWARD, 10);
  let transitions = 0;
  let was = false;
  a.step(SPRINT | FORWARD | TAC, 600, (out, s) => {
    if (s.tacSprinting !== was) transitions++;
    was = s.tacSprinting;
  });
  assert.equal(transitions, 2, 'on once, off once, over 10 s held');
  assert.equal(a.state.tacSprinting, false);
  // A fresh press (the client lets go of the bit and sets it again) starts the next one.
  a.state.stamina = 1;
  a.state.winded = false;
  a.step(SPRINT | FORWARD, 1);
  a.step(SPRINT | FORWARD | TAC, 1);
  assert.equal(a.state.tacSprinting, true);
});

test('tactical sprint: carries through a jump and goes on after the landing; air speed is unchanged', () => {
  const TAC = BUTTON.TAC_SPRINT;
  const run = (tac) => {
    const a = actor(arena(), -38, 0, 0);
    a.step(SPRINT | FORWARD, 10);
    a.step(SPRINT | FORWARD | tac, 10);
    a.step(SPRINT | FORWARD | tac | JUMP, 1);
    let airTicks = 0;
    let topSpeed = 0;
    a.step(SPRINT | FORWARD | tac, 60, (out, s) => {
      if (!s.onGround) {
        airTicks++;
        topSpeed = Math.max(topSpeed, hspeed(s));
      }
    });
    return { a, airTicks, topSpeed };
  };
  const tac = run(BUTTON.TAC_SPRINT);
  assert.ok(tac.airTicks > 20);
  assert.equal(tac.a.state.onGround, true);
  assert.equal(tac.a.state.tacSprinting, true, 'still tactical after the landing');
  assert.ok(near(hspeed(tac.a.state), MOVE.SPRINT_SPEED * MOVE.TAC_SPRINT_MULT), 'at tactical speed again');
  assert.ok(tac.topSpeed <= MOVE.SPRINT_SPEED * MOVE.TAC_SPRINT_MULT + 1e-9, 'no extra speed in the air');
  // Without FORWARD in the air it ends.
  const a = actor(arena(), -38, 0, 0);
  a.step(SPRINT | FORWARD, 10);
  a.step(SPRINT | FORWARD | TAC, 10);
  a.step(SPRINT | FORWARD | TAC | JUMP, 1);
  a.step(TAC, 3);
  assert.equal(a.state.tacSprinting, false);
});

test('tactical sprint: only on a sprint, and the weapon comes up TAC_SPRINT_OUT_MULT slower after it', () => {
  const TAC = BUTTON.TAC_SPRINT;
  const a = actor(arena(), -38, 0, 0);
  a.step(FORWARD | TAC, 20);
  assert.equal(a.state.tacSprinting, false, 'not without SPRINT');
  a.step(SPRINT | FORWARD | TAC | ADS, 20);
  assert.equal(a.state.tacSprinting, false, 'not while aiming');
  a.step(SPRINT | FORWARD, 2);
  a.step(SPRINT | FORWARD | TAC, 20);
  assert.ok(a.state.tacSprinting);
  a.step(FORWARD, 1);
  const def = WEAPONS[a.state.weapons[a.state.slot]];
  assert.equal(a.state.tacSprinting, false);
  assert.ok(near(a.state.sprintOutTimer, def.sprintOutTime * MOVE.TAC_SPRINT_OUT_MULT - DT, 1e-9), `weapon up in ${a.state.sprintOutTimer}`);
  // Decayed to a plain sprint at STAMINA_TAC_END, it is a plain sprint's sprint-out: no TAC_SPRINT_OUT_MULT.
  const b = actor(arena(), -38, 0, 5);
  b.step(SPRINT | FORWARD, 20);
  b.step(SPRINT | FORWARD | TAC, 1);
  assert.ok(b.state.tacSprinting);
  b.state.stamina = MOVE.STAMINA_TAC_END + 0.001;
  b.step(SPRINT | FORWARD | TAC, 1);
  assert.ok(!b.state.tacSprinting && b.state.sprinting, 'decayed to a plain sprint');
  assert.ok(near(b.state.sprintOutTimer, def.sprintOutTime, 1e-9), `a plain sprint holds the plain sprint-out: ${b.state.sprintOutTimer}`);
  b.step(SPRINT | FORWARD | TAC, 5);
  b.step(FORWARD, 1);
  assert.ok(!b.state.sprinting);
  assert.ok(near(b.state.sprintOutTimer, def.sprintOutTime - DT, 1e-9), `weapon up in ${b.state.sprintOutTimer}, the plain sprint-out`);
});

// ------------------------------------------------------------------ mantle ---
const INSET = 1e-6;
/** The hull of `s` overlaps no solid (a mantle follows a path checked before it starts). */
function hullFree(world, s) {
  const h = MOVE.HULL_HALF - INSET;
  const height = s.crouched ? MOVE.HULL_CROUCH : MOVE.HULL_STAND;
  return !world.overlapBox(s.x - h, s.y + INSET, s.z - h, s.x + h, s.y + height - INSET, s.z + h);
}
/** The movement caps every tick keeps (the determinism fuzz checks them too). */
const withinCaps = (s) => Math.hypot(s.vx, s.vz) <= MOVE.SLIDE_SPEED + 1e-9 && s.vy <= MOVE.JUMP_VELOCITY + 1e-9;
const mantleTicks = (rise) => Math.ceil((MOVE.MANTLE_TIME + MOVE.MANTLE_TIME_PER_M * rise + MOVE.MANTLE_FORWARD_TIME) / DT - 1e-6);

test('mantle: jump while pushing into chest-high cover climbs onto it along a clear path', () => {
  const world = arena((b) => b.box([5, 0, -1], [7, 1.3, 1], 'wood_crate'));
  const startX = 5 - MOVE.HULL_HALF - 0.1;
  const a = actor(world, startX, 0, 0);
  const first = a.step(FORWARD | JUMP, 1);
  assert.ok(a.state.mantleTimer > 0, 'the press started a mantle');
  assert.ok(first.jumped, 'it starts with the jump event (sound, camera)');
  let ticks = 1;
  let lastY = a.state.y;
  let lastX = a.state.x;
  let landedTicks = 0;
  while (a.state.mantleTimer > 0 && ticks < 200) {
    const out = a.step(FORWARD, 1);
    ticks++;
    assert.ok(a.state.y >= lastY - 1e-12 && a.state.x >= lastX - 1e-12, 'up, then forward: never back or down');
    assert.ok(hullFree(world, a.state), `tick ${ticks}: the hull stays clear of the crate`);
    assert.ok(withinCaps(a.state), `tick ${ticks}: no faster than a slide or a jump (v ${a.state.vx}, ${a.state.vy})`);
    assert.equal(out.fallDamage, 0);
    if (out.landed) landedTicks++;
    lastY = a.state.y;
    lastX = a.state.x;
  }
  assert.equal(ticks, mantleTicks(1.3), 'it takes MANTLE_TIME + MANTLE_TIME_PER_M per metre');
  assert.equal(landedTicks, 1, 'it ends with one soft landing');
  assert.ok(a.state.onGround && near(a.state.y, 1.3, SKIN + 1e-9), `standing on top (y ${a.state.y})`);
  assert.ok(near(a.state.x, startX + MOVE.MANTLE_REACH, 1e-9), `MANTLE_REACH further on (x ${a.state.x})`);
  assert.ok(a.state.vx > 0 && near(a.state.vy, 0), 'and walks on from there');
});

test('mantle: refused when too high, under a roof, above MANTLE_TOP or out of reach; a plain jump instead', () => {
  const world = arena((b) => {
    b.box([5, 0, -1], [7, 1.7, 1], 'concrete'); // too high from the ground
    b.box([5, 0, 9], [7, 1.2, 11], 'concrete'); // low cover under a roof: no room to stand on it
    b.box([4.5, 2.6, 8], [8, 3, 12], 'concrete');
    b.box([-10, 0, 18], [7, 1.0, 22], 'concrete'); // a 1 m deck...
    b.box([5, 1.0, 19], [7, 2.3, 21], 'concrete'); // ...with a 1.3 m block on it: its top is above MANTLE_TOP
  });
  const cases = [
    ['1.7 m', 5 - MOVE.HULL_HALF - 0.05, 0, 0],
    ['roofed', 5 - MOVE.HULL_HALF - 0.05, 0, 10],
    ['above MANTLE_TOP', 5 - MOVE.HULL_HALF - 0.05, 1.0, 20],
  ];
  for (const [name, x, y, z] of cases) {
    const a = actor(world, x, y, z);
    const out = a.step(FORWARD | JUMP, 1);
    assert.equal(a.state.mantleTimer, 0, `${name}: no mantle`);
    assert.ok(out.jumped && a.state.vy > 0, `${name}: a plain jump instead`);
  }
  // The face of a climbable crate further than MANTLE_PROBE from the hull: a plain jump.
  const far = arena((b) => b.box([5, 0, -1], [7, 1.3, 1], 'wood_crate'));
  const a = actor(far, 5 - MOVE.HULL_HALF - MOVE.MANTLE_PROBE - 0.05, 0, 0);
  const out = a.step(FORWARD | JUMP, 1);
  assert.equal(a.state.mantleTimer, 0);
  assert.ok(out.jumped && a.state.vy > 0);
  // Without FORWARD a jump at the face is a jump.
  const still = actor(far, 5 - MOVE.HULL_HALF - 0.05, 0, 0);
  still.step(JUMP, 1);
  assert.equal(still.state.mantleTimer, 0);
});

test('mantle: holding jump and forward mid-air pulls up onto a ledge the jump alone cannot make', () => {
  const world = arena((b) => b.box([5, 0, -1], [7, 1.5, 1], 'wood_crate'));
  // Take off out of mantle reach, keep JUMP held: once the face is near, the hands catch the top.
  const a = actor(world, 5 - MOVE.HULL_HALF - 1.2, 0, 0);
  a.step(FORWARD, 8);
  a.step(FORWARD | JUMP, 1);
  assert.equal(a.state.mantleTimer, 0, 'out of reach at take-off: a jump');
  let mantled = false;
  for (let i = 0; i < 90 && !(mantled && a.state.mantleTimer === 0); i++) {
    a.step(FORWARD | JUMP, 1);
    if (a.state.mantleTimer > 0) mantled = true;
    assert.ok(withinCaps(a.state), `tick ${i}: within the movement caps (v ${a.state.vx}, ${a.state.vy})`);
  }
  assert.ok(mantled, 'the held jump became a mantle in the air');
  assert.ok(a.state.onGround && near(a.state.y, 1.5, SKIN + 1e-9), `on top of the 1.5 m crate (y ${a.state.y})`);
  // Without holding JUMP the same run-up is stopped by the crate.
  const b = actor(world, 5 - MOVE.HULL_HALF - 1.2, 0, 0);
  b.step(FORWARD, 8);
  b.step(FORWARD | JUMP, 1);
  b.step(FORWARD, 90);
  assert.ok(b.state.y < 0.01 && b.state.x < 5 - MOVE.HULL_HALF);
});

test('mantle: from the highest ledge a mantle takes, no jump (JUMP held) gets onto a container', () => {
  const top = MOVE.MANTLE_TOP;
  const world = arena((b) => {
    b.box([-10, 0, -3], [4, top, 3], 'concrete'); // the highest mantleable cover, wide enough to run on
    b.box([4.6, 0, -3], [12, 2.59, 3], 'metal_corrugated'); // a container side 0.6 m on
  });
  for (const lead of [0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2]) {
    for (const run of [FORWARD | SPRINT, FORWARD | SPRINT | BUTTON.TAC_SPRINT]) {
      const a = actor(world, -6, top, 0);
      a.step(FORWARD | SPRINT, 2);
      let jumped = false;
      a.step(run, 120, (out, s) => {
        if (!jumped && s.x + MOVE.HULL_HALF >= 4 - lead) {
          jumped = true;
          a.step(run | JUMP, 40);
        }
      });
      assert.ok(jumped);
      assert.ok(a.state.y < 2.0, `lead ${lead}: still below the container top (y ${a.state.y})`);
    }
  }
});

test('mantle: a jump at the foot of a stair flight stays a jump (steps are no ledge)', () => {
  const world = arena((b) => b.stairs({ at: [3, 0, 0], dir: '+x', rise: 3.2, run: 5 }));
  let mantles = 0;
  for (const startX of [0.2, 0.6, 1.0, 1.4, 1.8, 2.2, 2.6]) {
    const a = actor(world, startX, 0, 0);
    a.step(SPRINT | FORWARD, 6);
    a.step(SPRINT | FORWARD | JUMP, 1);
    if (a.state.mantleTimer > 0) mantles++;
    a.step(SPRINT | FORWARD, 60);
  }
  assert.equal(mantles, 0, 'no stair jump became a climb');
});

test('mantle: holding JUMP through a jump that clears the cover keeps it a jump', () => {
  const world = arena((b) => b.box([5, 0, -1], [7, 1.0, 1], 'wood_crate'));
  for (const lead of [0.5, 0.8, 1.1, 1.5]) {
    for (const run of [FORWARD, FORWARD | SPRINT]) {
      const a = actor(world, 1, 0, 0);
      let jumped = false;
      let mantled = false;
      a.step(run, 150, (out, s) => {
        if (!jumped && s.x + MOVE.HULL_HALF >= 5 - lead) {
          jumped = true;
          // the jump key held down from the take-off on
          for (let i = 0; i < 30; i++) {
            a.step(run | JUMP, 1);
            if (a.state.mantleTimer > 0) mantled = true;
          }
        }
      });
      assert.ok(jumped);
      assert.equal(mantled, false, `lead ${lead}, run ${run}: the jump made it on its own`);
      assert.ok(a.state.x > 5.5 && (near(a.state.y, 1.0, SKIN + 1e-9) || a.state.x > 7), `lead ${lead}: on or over the crate`);
    }
  }
});

test('mantle: a fall too fast to catch is not caught, and hurts as a fall', () => {
  // Straight down a 12 m drop beside a 1.4 m ledge, pushing into it (JUMP held) once the feet are under its top.
  const world = arena((b) => b.box([MOVE.HULL_HALF + 0.05, 0, -1], [3, 1.4, 1], 'wood_crate'));
  const fall = (fromY) => {
    const a = actor(world, 0, fromY, 0);
    let mantled = false;
    let damage = 0;
    for (let i = 0; i < 240; i++) {
      // (Nothing on the first ticks: a spawn counts as grounded, and a JUMP there would be a jump.)
      const out = a.step(i < 2 ? 0 : a.state.y < 1.3 ? FORWARD | JUMP : JUMP, 1);
      if (a.state.mantleTimer > 0) mantled = true;
      damage += out.fallDamage;
    }
    return { mantled, damage };
  };
  const high = fall(12);
  assert.equal(high.mantled, false, 'hands do not catch a ledge at that speed');
  assert.ok(high.damage > 0, 'and the landing hurts');
  assert.equal(fall(2.2).mantled, true, 'a short drop past the ledge is still caught');
});

test('mantle: no knife swing, throw or reload starts mid-climb; stamina waits out its delay during the climb', () => {
  const world = arena((b) => b.box([5, 0, -1], [7, 1.3, 1], 'wood_crate'));
  const a = actor(world, 5 - MOVE.HULL_HALF - 0.1, 0, 0);
  // Hands otherwise free: the spawn draw is over and a round is spent (so a reload could start).
  a.state.switchTimer = 0;
  a.state.ammo[a.state.slot] -= 1;
  a.step(FORWARD | JUMP, 1);
  const stamina = a.state.stamina;
  a.step(FORWARD, 2);
  assert.ok(a.state.lethalCount > 0, 'a grenade to throw');
  for (const press of [BUTTON.MELEE, BUTTON.LETHAL, BUTTON.RELOAD]) {
    const out = a.step(press, 1); // (the actor reuses one SimOut: read it before the next step)
    assert.equal(out.meleeStart || out.equipStart !== 0 || out.reloadStart, false, `button ${press} mid-climb`);
    a.step(0, 1);
  }
  assert.ok(a.state.mantleTimer > 0, 'still climbing');
  assert.equal(a.state.stamina, stamina, 'stamina waits out its delay during the climb');
});

test('mantle: no shooting or aiming on the way up, the weapon comes up after; replays are exact', () => {
  const world = arena((b) => b.box([5, 0, -1], [7, 1.3, 1], 'wood_crate'));
  const a = actor(world, 5 - MOVE.HULL_HALF - 0.1, 0, 0);
  a.step(FORWARD | JUMP, 1);
  const total = mantleTicks(1.3);
  let fired = 0;
  let aimed = false;
  let mid = null;
  const MID = 5;
  for (let i = 1; i < total; i++) {
    const out = a.step(FIRE | ADS, 1);
    if (out.fired) fired++;
    if (a.state.aiming && a.state.mantleTimer > 0) aimed = true;
    if (i === MID) mid = clonePlayerState(a.state);
  }
  assert.equal(a.state.mantleTimer, 0);
  assert.equal(fired, 0, 'no shot while climbing');
  assert.equal(aimed, false, 'no ADS while climbing');
  const def = WEAPONS[a.state.weapons[a.state.slot]];
  assert.ok(a.state.sprintOutTimer > 0 && a.state.sprintOutTimer <= def.sprintOutTime + 1e-9, 'the weapon comes back up like after a sprint');
  // Everything the mantle needs lives in PlayerState (what a snapshot carries and a replay starts
  // from): a fresh player given a copy taken mid-climb finishes exactly where the original did.
  const b = actor(world, 0, 0, 0);
  Object.assign(b.state, clonePlayerState(mid));
  b.step(FIRE | ADS, total - 1 - MID);
  assert.deepEqual({ x: b.state.x, y: b.state.y, z: b.state.z, t: b.state.mantleTimer }, { x: a.state.x, y: a.state.y, z: a.state.z, t: 0 });
  assert.ok(near(b.state.y, 1.3, SKIN + 1e-9));
});

// -------------------------------------------------------------------- lean ---
const { LEAN_LEFT, LEAN_RIGHT } = BUTTON;
const LEAN_IN = DT / MOVE.LEAN_IN_TIME;
const LEAN_OUT = DT / MOVE.LEAN_OUT_TIME;
/** A spawned player whose draw is over (40 ticks of nothing). */
function leanActor(world, x = 0, y = 0, z = 0, yaw = EAST, loadout = KR7) {
  const a = actor(world, x, y, z, yaw, loadout);
  a.step(0, 40);
  return a;
}
/** The eye of `s` relative to its feet. */
function eyeOffset(s) {
  const e = getEyePos({ x: 0, y: 0, z: 0 }, s);
  return { x: e.x - s.x, y: e.y - s.y, z: e.z - s.z };
}

test('lean: the keys blend it in over LEAN_IN_TIME and out over LEAN_OUT_TIME; the eye moves leanAmount × LEAN_DIST along the right vector and LEAN_DROP down', () => {
  const a = leanActor(arena());
  a.step(LEAN_RIGHT, 5);
  assert.ok(near(a.state.lean, 5 * LEAN_IN, 1e-12), `5 ticks in: ${a.state.lean}`);
  a.step(LEAN_RIGHT, 9);
  assert.ok(a.state.lean < 1, `14th tick: ${a.state.lean}`);
  a.step(LEAN_RIGHT, 1);
  assert.equal(a.state.lean, 1, 'the 15th tick: full');
  // Facing EAST the right vector is +Z.
  const e = eyeOffset(a.state);
  assert.ok(near(e.x, 0, 1e-12) && near(e.y, MOVE.EYE_STAND - 0.04, 1e-12) && near(e.z, 0.38, 1e-12), `eye offset (${e.x}, ${e.y}, ${e.z})`);
  // Release: LEAN_OUT per tick, exactly 0 on the 12th.
  for (let i = 1; i <= 12; i++) {
    const prev = a.state.lean;
    a.step(0, 1);
    if (i < 12) assert.ok(near(a.state.lean, prev - LEAN_OUT, 1e-12) && a.state.lean > 0, `release tick ${i}: ${a.state.lean}`);
    else assert.equal(a.state.lean, 0, 'the 12th release tick centres it');
  }
  // Both keys: no direction, back to the centre at the out rate.
  a.step(LEAN_RIGHT, 20);
  assert.equal(a.state.lean, 1);
  a.step(LEAN_LEFT | LEAN_RIGHT, 1);
  assert.ok(near(a.state.lean, 1 - LEAN_OUT, 1e-12), `both keys: ${a.state.lean}`);
  a.step(LEAN_LEFT | LEAN_RIGHT, 11);
  assert.equal(a.state.lean, 0);
  // A side switch: down at the out rate, one tick at exactly 0, then up the other side at the in rate.
  a.step(LEAN_RIGHT, 20);
  assert.equal(a.state.lean, 1);
  let prev = 1;
  let zeros = 0;
  let full = -1;
  for (let i = 0; i < 40 && full < 0; i++) {
    a.step(LEAN_LEFT, 1);
    const l = a.state.lean;
    assert.ok(prev * l >= 0, `never crosses 0 within a tick (${prev} -> ${l})`);
    if (prev > 0) assert.ok(near(l, Math.max(0, prev - LEAN_OUT), 1e-12), `down at the out rate: ${prev} -> ${l}`);
    else assert.ok(near(l, Math.max(-1, prev - LEAN_IN), 1e-12), `up the other side at the in rate: ${prev} -> ${l}`);
    if (l === 0) zeros++;
    if (l === -1) full = i;
    prev = l;
  }
  assert.equal(zeros, 1, 'exactly one tick at the centre');
  assert.equal(full, 26, '12 ticks down, 15 up');
  assert.ok(near(eyeOffset(a.state).z, -0.38, 1e-12), 'a left lean moves the eye toward -Z');
});

test('lean: none while sprinting, sliding, mantling or airborne; each sends it back to the centre at the out rate', () => {
  // Air: from a full lean, a jump with the key held.
  const a = leanActor(arena());
  a.step(LEAN_RIGHT, 20);
  assert.equal(a.state.lean, 1);
  let prev = 1;
  let air = 0;
  let landed = false;
  for (let i = 0; i < 120 && !landed; i++) {
    const out = a.step(JUMP | LEAN_RIGHT, 1);
    if (out.landed) {
      landed = true;
      break;
    }
    assert.ok(!a.state.onGround);
    assert.ok(near(a.state.lean, Math.max(0, prev - LEAN_OUT), 1e-12), `airborne tick ${i}: ${prev} -> ${a.state.lean}`);
    air++;
    if (air >= 12) assert.equal(a.state.lean, 0, `0 by the 12th airborne tick (${air})`);
    prev = a.state.lean;
  }
  assert.ok(landed && air > 20, `a real jump (${air} airborne ticks)`);
  assert.ok(a.state.lean > 0, 'the landing tick leans again');
  const back = a.state.lean;
  a.step(LEAN_RIGHT, 2);
  assert.ok(a.state.lean > back, 'and it grows with the key held');

  // Slide: the press that starts it carries no lean bit (a lean key blocks slide starts).
  const s = leanActor(arena(), -38, 0, 0);
  s.step(SPRINT | FORWARD, 30);
  assert.ok(s.state.sprinting);
  assert.ok(s.step(SPRINT | FORWARD | CROUCH, 1).slideStart);
  let sliding = 0;
  let ended = false;
  for (let i = 0; i < 120 && !ended; i++) {
    const out = s.step(CROUCH | LEAN_RIGHT, 1);
    if (out.slideEnd) {
      ended = true;
      break;
    }
    assert.ok(s.state.sliding);
    assert.equal(s.state.lean, 0, `no lean while sliding (tick ${i})`);
    sliding++;
  }
  assert.ok(ended && sliding > 10, `the slide ran ${sliding} ticks and ended`);
  assert.ok(s.state.crouched && s.state.onGround && s.state.lean > 0, `after the slide, crouched on the ground, it grows: ${s.state.lean}`);

  // Mantle: the 1.3 m crate.
  const world = arena((b) => b.box([5, 0, -1], [7, 1.3, 1], 'wood_crate'));
  const m = leanActor(world, 5 - MOVE.HULL_HALF - 0.1, 0, 0);
  m.step(LEAN_RIGHT, 20);
  assert.equal(m.state.lean, 1);
  m.step(FORWARD | JUMP | LEAN_RIGHT, 1);
  assert.ok(m.state.mantleTimer > 0, 'a mantle started');
  assert.ok(near(m.state.lean, 1 - LEAN_OUT, 1e-12), `the mantle's first tick: ${m.state.lean}`);
  prev = m.state.lean;
  let done = false;
  for (let i = 0; i < 200 && !done; i++) {
    const out = m.step(FORWARD | LEAN_RIGHT, 1);
    assert.ok(near(m.state.lean, Math.max(0, prev - LEAN_OUT), 1e-12), `mantle tick ${i}: ${prev} -> ${m.state.lean}`);
    prev = m.state.lean;
    if (out.landed) done = true;
  }
  assert.ok(done && m.state.lean === 0, 'the climb ends centred');
  m.step(FORWARD | LEAN_RIGHT, 1);
  assert.ok(m.state.lean > 0, 'on the ledge it grows again');
});

test('lean: a lean key blocks sprint, tactical sprint and slide starts and costs no stamina; walking leaned is LEAN_SPEED_MULT slower', () => {
  const w = leanActor(arena(), -38, 0, 0);
  w.step(FORWARD | LEAN_RIGHT, 60);
  assert.ok(near(hspeed(w.state), MOVE.WALK_SPEED * MOVE.LEAN_SPEED_MULT), `leaned walk: ${hspeed(w.state)}`);
  assert.equal(w.state.lean, 1);
  const c = leanActor(arena(), -38, 0, 0);
  c.step(FORWARD | CROUCH | LEAN_LEFT, 60);
  assert.ok(near(hspeed(c.state), MOVE.CROUCH_SPEED * MOVE.LEAN_SPEED_MULT), `leaned crouch walk: ${hspeed(c.state)}`);
  assert.ok(c.state.crouched && c.state.lean === -1);
  const d = leanActor(arena(), -38, 0, 0);
  d.step(ADS, 40);
  d.step(FORWARD | ADS | LEAN_RIGHT, 60);
  assert.ok(near(hspeed(d.state), MOVE.WALK_SPEED * WEAPONS.kr7.adsMoveMult * MOVE.LEAN_SPEED_MULT), `leaned ADS walk: ${hspeed(d.state)}`);
  assert.ok(d.state.adsProgress === 1 && d.state.lean === 1);
  // Sprint held with a lean: never a sprint, no drain; after the pause the pool refills at the walk rate.
  const p = leanActor(arena(), -38, 0, 0);
  p.step(FORWARD, 30);
  p.state.stamina = 0.5;
  p.state.staminaDelay = 0;
  p.state.winded = false;
  p.step(SPRINT | FORWARD | LEAN_RIGHT, 60, (out, s) => assert.ok(!s.sprinting, 'never sprinting'));
  assert.ok(near(p.state.stamina, 0.5 + (60 * DT) / MOVE.STAMINA_WALK_TIME, 1e-9), `refilled at the walk rate: ${p.state.stamina}`);
  assert.ok(!p.step(SPRINT | FORWARD | LEAN_RIGHT | CROUCH, 1).slideStart);
  // At full sprint speed a crouch press with a lean key held starts no slide.
  const q = leanActor(arena(), -38, 0, 0);
  q.step(SPRINT | FORWARD, 30);
  assert.ok(q.state.sprinting && hspeed(q.state) > MOVE.SLIDE_MIN_SPEED);
  const press = q.step(SPRINT | FORWARD | CROUCH | LEAN_RIGHT, 1);
  assert.ok(!press.slideStart && !q.state.sliding && !q.state.sprinting, 'a lean key blocks the slide start');
  // A running tactical sprint ends on the tick a lean bit appears.
  const TAC = BUTTON.TAC_SPRINT;
  const t = leanActor(arena(), -38, 0, 0);
  t.step(SPRINT | FORWARD, 20);
  t.step(SPRINT | FORWARD | TAC, 5);
  assert.ok(t.state.tacSprinting);
  t.step(SPRINT | FORWARD | TAC | LEAN_RIGHT, 1);
  assert.ok(!t.state.sprinting && !t.state.tacSprinting, 'the lean ends the tactical sprint');
  // Let go of the lean with SPRINT + FORWARD held: a sprint on the next tick.
  t.step(SPRINT | FORWARD, 1);
  assert.ok(t.state.sprinting);
});

test('lean: death, respawn and the server idle step leave no lean', () => {
  const s = createPlayerState(1);
  s.lean = 1;
  killPlayerState(s);
  assert.equal(s.lean, 0, 'death');
  s.lean = -1;
  resetForSpawn(s, 0, 0, 0, 0, KR7);
  assert.equal(s.lean, 0, 'spawn');
});

// ------------------------------------------------------- lean: the wall clamp ---
/** The head box at the eye of `s` (half LEAN_HEAD_HALF − inset) overlaps a solid. */
function headInWall(world, s, inset = 1e-7) {
  const e = getEyePos({ x: 0, y: 0, z: 0 }, s);
  const h = MOVE.LEAN_HEAD_HALF - inset;
  return world.overlapBox(e.x - h, e.y - h, e.z - h, e.x + h, e.y + h, e.z + h);
}

test('lean: a wall cuts the lean short where the head box meets it, and it grows back once clear', () => {
  // Facing EAST the right vector is +Z; the wall face is 5 cm past the hull.
  const world = arena((b) => b.box([-2, 0, 0.4], [2, 3, 0.6], 'concrete'));
  const lo = 0.4 - MOVE.LEAN_HEAD_HALF - 0.003;
  const hi = 0.4 - MOVE.LEAN_HEAD_HALF + 1e-9;
  for (const stance of [0, CROUCH]) {
    const a = leanActor(world);
    const zs = [];
    a.step(stance | LEAN_RIGHT, 20, (out, s) => zs.push(eyeOffset(s).z));
    assert.ok(a.state.lean > 0 && a.state.lean < 1, `cut short (stance ${stance}): ${a.state.lean}`);
    const z = eyeOffset(a.state).z;
    assert.ok(z >= lo && z <= hi, `the head box stops at the wall (stance ${stance}): eye z offset ${z}`);
    for (let i = zs.length - 5; i < zs.length; i++) assert.ok(Math.abs(zs[i] - zs[i - 1]) < 0.003, `steady against the wall: ${zs[i - 1]} -> ${zs[i]}`);
    assert.ok(!headInWall(world, a.state));
  }
  // The open side leans fully; strafing away from the wall lets a right lean grow back to full.
  const a = leanActor(world);
  a.step(LEAN_LEFT, 20);
  assert.equal(a.state.lean, -1);
  let full = false;
  for (let i = 0; i < 120 && !full; i++) {
    const prev = a.state.lean;
    a.step(LEFT | LEAN_RIGHT, 1);
    assert.ok(Math.abs(a.state.lean) - Math.abs(prev) <= DT / MOVE.LEAN_IN_TIME + 1e-12, `never faster than the blend: ${prev} -> ${a.state.lean}`);
    assert.ok(!headInWall(world, a.state));
    full = a.state.lean === 1;
  }
  assert.ok(full, 'clear of the wall, the lean is full again');
});

test('lean: the sweep stops at a pillar the leaned head box alone would miss', () => {
  // Right ≈ (0.707, 0, 0.707). The full-lean head box starts at z 0.1187 and the hull ends at x 0.35,
  // so both miss this pillar, but the head crosses it at about 78% of the offset.
  const world = arena((b) => b.box([0.36, 0, 0.06], [0.4, 2.5, 0.1], 'concrete'));
  const a = leanActor(world, 0, 0, 0, -Math.PI / 4);
  a.step(LEAN_RIGHT, 20);
  const amount = leanAmount(a.state.lean);
  assert.ok(amount >= 0.77 && amount <= 0.79, `stopped at the pillar: leanAmount ${amount}`);
  assert.ok(!headInWall(world, a.state), 'the stored lean was tested clear');
  // A blend creeps up on the pillar a step at a time; a turn brings the whole path onto it in one tick.
  // From a full lean the other way (yaw π/2: right is −Z), the sweep, not the end box, stops it.
  const b = leanActor(world, 0, 0, 0, Math.PI / 2);
  b.step(LEAN_RIGHT, 20);
  assert.equal(b.state.lean, 1);
  b.cmd.yaw = -Math.PI / 4;
  b.step(LEAN_RIGHT, 1);
  const turned = leanAmount(b.state.lean);
  assert.ok(turned >= 0.77 && turned <= 0.79, `turned onto the pillar: leanAmount ${turned}`);
  assert.ok(!headInWall(world, b.state));
});

test('lean: crouched in a 1.3 m crawl space the lean still works', () => {
  const world = arena((b) => b.box([5, 1.3, -2], [9, 3, 2], 'concrete'));
  const a = actor(world, 2, 0, 0);
  a.step(FORWARD | CROUCH, 150);
  assert.ok(a.state.x > 6 && a.state.x < 8.5 && !canStand(a.state, world), `inside the crawl space (x ${a.state.x})`);
  a.step(CROUCH | LEAN_RIGHT, 20);
  assert.equal(a.state.lean, 1, 'the crouched head box (top 1.05 + 0.15 m) fits under the 1.3 m roof');
});

test('lean: the wall clamp reads the downed eye (DOWNED_EYE), not the crouch eye; upright and crouched heads are unchanged', () => {
  // Facing EAST the right vector is +Z. The high wall's underside (0.8 m) is above the prone head box
  // (DOWNED_EYE 0.55, top 0.66 m at full lean) and below the crouch head box (eye 1.05, bottom 0.86 m).
  const high = arena((b) => b.box([-2, 0.8, 0.4], [2, 2.5, 0.6], 'concrete'));
  const a = leanActor(high);
  a.step(CROUCH, 20);
  a.state.downed = true;
  a.state.lean = 1;
  a.step(0, 1);
  assert.ok(near(a.state.lean, 1 - LEAN_OUT, 1e-12), `downed under the high wall keeps its lean: ${a.state.lean}`);
  assert.ok(near(eyeOffset(a.state).y, DOWNED_EYE - MOVE.LEAN_DROP * leanAmount(a.state.lean), 1e-12), 'the downed eye is at DOWNED_EYE');
  assert.ok(!headInWall(high, a.state), 'the prone head box is clear of the high wall');
  // Upright and crouched against the same high wall still clamp short.
  for (const buttons of [LEAN_RIGHT, CROUCH | LEAN_RIGHT]) {
    const u = leanActor(high);
    u.step(buttons, 20);
    assert.ok(u.state.lean > 0 && u.state.lean < 1, `cut short (buttons ${buttons}): ${u.state.lean}`);
    assert.ok(!headInWall(high, u.state));
  }
  // A wall at prone head height does clamp the downed lean short, and the stored lean stays clear.
  const low = arena((b) => b.box([-2, 0, 0.4], [2, 0.75, 0.6], 'concrete'));
  const d = leanActor(low);
  d.step(CROUCH, 20);
  d.state.downed = true;
  d.state.lean = 1;
  d.step(0, 1);
  assert.ok(d.state.lean > 0 && d.state.lean < 1 - LEAN_OUT, `downed clamps short at a prone-height wall: ${d.state.lean}`);
  assert.ok(!headInWall(low, d.state));
});

test('lean: turning, crouching and strafing in a corner never put the head in a wall', () => {
  const world = arena((b) => {
    b.box([0.4, 0, -2], [0.6, 3, 2], 'concrete');
    b.box([-2, 0, 0.4], [2, 3, 0.6], 'concrete');
  });
  const a = leanActor(world);
  let partial = 0;
  for (let i = 0; i < 140; i++) {
    a.cmd.yaw += 0.09;
    let buttons = LEAN_RIGHT;
    if (Math.floor(i / 15) % 2 === 1) buttons |= CROUCH;
    if (i >= 70 && i <= 100) buttons |= RIGHT;
    a.step(buttons, 1);
    assert.ok(!headInWall(world, a.state), `tick ${i}: the head box is clear (lean ${a.state.lean}, yaw ${a.state.yaw}, crouchT ${a.state.crouchT})`);
    if (Math.abs(a.state.lean) > 0 && Math.abs(a.state.lean) < 1) partial++;
  }
  assert.ok(partial > 0, 'the walls cut the lean short on some ticks');
});

test('downed: crawls at 1.2 m/s straight and diagonal, prone eye, no jump', () => {
  const world = arena();
  const a = actor(world, 0, 0, 0, EAST);
  a.state.downed = true;
  a.state.crouched = true;
  a.step(FORWARD, 30);
  assert.ok(Math.abs(hspeed(a.state) - 1.2) < 0.02, `settled crawl speed ${hspeed(a.state)}`);
  const x0 = a.state.x;
  a.step(FORWARD, 30);
  assert.ok(Math.abs(a.state.x - x0 - 0.6) < 0.02, `30 ticks at crawl speed move ${(a.state.x - x0).toFixed(3)} m`);
  const eye = { x: 0, y: 0, z: 0 };
  getEyePos(eye, a.state);
  assert.ok(Math.abs(eye.y - 0.55) < 1e-9, 'prone eye height');
  a.step(JUMP, 3);
  assert.equal(a.state.y, 0, 'no jump while downed');
  const d = actor(world, 0, 0, 0, EAST);
  d.state.downed = true;
  d.state.crouched = true;
  d.step(FORWARD | RIGHT, 30);
  const dx0 = d.state.x;
  const dz0 = d.state.z;
  d.step(FORWARD | RIGHT, 30);
  const moved = Math.hypot(d.state.x - dx0, d.state.z - dz0);
  assert.ok(Math.abs(moved - 0.6) < 0.02, `diagonal crawl is clamped too (${moved.toFixed(3)} m)`);
});
