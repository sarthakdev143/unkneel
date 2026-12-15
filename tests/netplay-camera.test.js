// The camera: cosmetic first-person layers (shake, punch, flinch, dip, bob,
// roll, FOV kick), the Catmull-Rom menu path and the rig's modes
// (CONTRACT 7.6). All pure / DOM-free.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aimFeel } from '../shared/aimFeel.js';
import { createSpring, smoothNoise, createShake, explosionTrauma, landingDip, createCameraFeel, cinematicSway, cinematicSwayLoop, loopNoise } from '../client/src/game/cameraFeel.js';
import { createCinematicPath, centripetalPoint } from '../client/src/game/cinematicPath.js';
import { isVisibleSolid, CLEARANCE, LIFT_MAX } from '../client/src/game/cinematicClearance.js';
import { createCameraRig } from '../client/src/game/cameraRig.js';
import { createFakeCamera } from '../client/src/game/dev/harness.js';
import { MOVE, PITCH_LIMIT, RAY, SOLID } from '../shared/constants.js';
import { WEAPONS, WEAPON_IDS, MELEE } from '../shared/weapons.js';
import { loadMap, MAP_IDS } from '../shared/maps/index.js';
import { verticalFov } from '../shared/ballistics.js';
import { leanRoll } from '../shared/pose.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';

const still = { speed: 0, strafe: 0, onGround: true, sprinting: false, sliding: false, crouchT: 0, ads: 0 };

test('spring: swings out to the punched peak after 1/omega, settles without overshoot, at any frame rate', () => {
  for (const fps of [20, 60, 240]) {
    const s = createSpring(30);
    s.punch(0.01);
    let max = 0;
    let min = 0;
    let at = 0;
    for (let i = 1; i <= fps; i++) {
      s.update(1 / fps);
      if (s.x > max) {
        max = s.x;
        at = i / fps;
      }
      min = Math.min(min, s.x);
    }
    assert.ok(max <= 0.01 + 1e-9 && max > 0.0075, `peak ${max} at ${fps} fps`);
    assert.ok(Math.abs(at - 1 / 30) <= 1 / fps, 'the peak comes 1 / omega after the punch');
    assert.ok(min >= -1e-12, 'critically damped: it never swings through');
    assert.equal(s.x, 0, 'and comes fully to rest');
  }
  const big = createSpring(13);
  big.punch(-0.1);
  big.update(0.5); // one enormous frame must not explode
  assert.ok(Math.abs(big.x) < 0.1);
});

test('noise: bounded, continuous, repeatable, different per seed', () => {
  let prev = smoothNoise(7, 0);
  for (let i = 1; i <= 2000; i++) {
    const v = smoothNoise(7, i * 0.01);
    assert.ok(v >= -1 && v <= 1);
    assert.ok(Math.abs(v - prev) < 0.04, 'no jumps');
    prev = v;
  }
  assert.equal(smoothNoise(7, 3.3), smoothNoise(7, 3.3));
  assert.notEqual(smoothNoise(7, 3.3), smoothNoise(8, 3.3));
});

test('shake: trauma squared, linear decay, bounded offsets', () => {
  const shake = createShake();
  const out = { pitch: 0, yaw: 0, roll: 0, x: 0, y: 0 };
  shake.sample(1, out);
  assert.deepEqual(out, { pitch: 0, yaw: 0, roll: 0, x: 0, y: 0 }, 'no trauma, no motion');
  shake.add(0.5);
  let half = 0;
  for (let i = 0; i < 400; i++) half = Math.max(half, Math.abs(shake.sample(i * 0.013, out).pitch));
  shake.add(5);
  assert.equal(shake.trauma, 1, 'capped at 1');
  let full = 0;
  let fullRoll = 0;
  let fullPos = 0;
  for (let i = 0; i < 400; i++) {
    shake.sample(i * 0.013, out);
    full = Math.max(full, Math.abs(out.pitch));
    fullRoll = Math.max(fullRoll, Math.abs(out.roll));
    fullPos = Math.max(fullPos, Math.abs(out.x), Math.abs(out.y));
  }
  assert.ok(full > half * 3.2 && full < half * 4.8, 'half the trauma is a quarter of the shake');
  assert.ok(fullRoll > 0.03 && fullRoll <= 0.07 && fullPos > 0.02 && fullPos <= 0.05, 'a few degrees of roll and centimetres at the very most');
  assert.ok(full <= 0.012, 'and well under a degree in pitch and yaw: the crosshair stays near the bullets');
  shake.update(0.5);
  assert.ok(Math.abs(shake.trauma - (1 - 1.15 * 0.5)) < 1e-9);
  shake.update(5);
  assert.equal(shake.trauma, 0);
  shake.addCapped(0.2, 0.3);
  shake.addCapped(0.2, 0.3);
  assert.equal(shake.trauma, 0.3, 'capped additions do not pile up');
  shake.add(0.5);
  shake.addCapped(0.2, 0.3);
  assert.equal(shake.trauma, 0.8, 'and never reduce a bigger shake');
});

test('explosion shake falls off with distance; landing dip grows with impact speed', () => {
  assert.ok(explosionTrauma('frag', 0) > 0.9);
  let prev = explosionTrauma('frag', 0);
  for (let d = 1; d <= 30; d++) {
    const t = explosionTrauma('frag', d);
    assert.ok(t <= prev && t >= 0, 'monotonic falloff');
    prev = t;
  }
  assert.ok(explosionTrauma('frag', 5) > 0.5, 'a frag at 5 m is a heavy jolt');
  assert.ok(explosionTrauma('frag', 15) < 0.2 && explosionTrauma('frag', 15) > 0, 'at 15 m a tremor');
  assert.equal(explosionTrauma('frag', 26), 0);
  assert.ok(explosionTrauma('flash', 2) < explosionTrauma('frag', 2), 'a flashbang shakes less than a frag');
  assert.equal(explosionTrauma('smoke', 8), 0);
  assert.equal(explosionTrauma('nonsense', 1), 0);

  assert.equal(landingDip(1), 0, 'stepping off a kerb is nothing');
  const jump = landingDip(MOVE.JUMP_VELOCITY);
  assert.ok(jump > 0.06 && jump < 0.1, `a jump dips ${jump} m`);
  assert.ok(landingDip(10) > jump * 1.5, 'a drop dips more');
  assert.ok(Math.abs(landingDip(8) - landingDip(4) - (landingDip(12) - landingDip(8))) < 1e-9, 'proportional to the impact speed');
  assert.equal(landingDip(60), 0.22, 'capped');
});

/** Peak absolute value of one output field over `seconds`. */
function peak(feel, field, seconds, input = still, fps = 120) {
  let max = 0;
  for (let i = 0; i < seconds * fps; i++) {
    feel.update(1 / fps, i / fps, input);
    max = Math.max(max, Math.abs(feel.out[field]));
  }
  return max;
}

test('feel: at rest the camera is exactly the eye', () => {
  const feel = createCameraFeel();
  feel.update(0.016, 1, still);
  assert.deepEqual(feel.out, { right: 0, up: 0, pitch: 0, yaw: 0, roll: 0, fovMul: 1 });
});

test('feel: recoil punch kicks up per shot, is halved while aiming, and returns to zero', () => {
  const hip = createCameraFeel();
  hip.onShot(WEAPONS.judge.recoil.punch, 0, 12345);
  const up = peak(hip, 'pitch', 0.3);
  assert.ok(up > WEAPONS.judge.recoil.punch * 0.75 && up <= WEAPONS.judge.recoil.punch * 1.001, 'peaks at about recoil.punch');
  assert.ok(hip.out.pitch < up * 0.02, 'gone within 0.3 s');
  peak(hip, 'pitch', 1);
  assert.deepEqual([hip.out.pitch, hip.out.roll, hip.out.fovMul], [0, 0, 1], 'the punch never moves the camera for good');
  const ads = createCameraFeel();
  ads.onShot(WEAPONS.judge.recoil.punch, 1, 12345);
  assert.ok(Math.abs(peak(ads, 'pitch', 0.3) - up * 0.25) < up * 0.01, 'aimed shots punch a quarter as hard in Steady, the default feel');
  const classic = createCameraFeel();
  classic.setAimFeel(aimFeel('classic'));
  classic.onShot(WEAPONS.judge.recoil.punch, 1, 12345);
  assert.ok(Math.abs(peak(classic, 'pitch', 0.3) - up * 0.5) < up * 0.01, 'and half as hard in Classic');
  const light = createCameraFeel();
  light.onShot(WEAPONS.kr7.recoil.punch, 0, 1);
  assert.ok(peak(light, 'pitch', 0.3) < up * 0.4, 'a rifle round punches less than a .44');
});

test('feel: a knife hit kicks the view by its pitch and yaw and settles before the knife can strike again', () => {
  const DEG = Math.PI / 180;
  const feel = createCameraFeel();
  feel.kick(1.2, 0.6);
  let pitch = 0;
  let yaw = 0;
  let pitchAt = 0;
  for (let i = 1; i <= 120; i++) {
    feel.update(1 / 120, i / 120, still);
    if (feel.out.pitch > pitch) {
      pitch = feel.out.pitch;
      pitchAt = i / 120;
    }
    yaw = Math.max(yaw, feel.out.yaw);
  }
  assert.ok(Math.abs(pitch - 1.2 * DEG) < 0.04 * 1.2 * DEG, `peaks at 1.2 deg of pitch (${(pitch / DEG).toFixed(3)})`);
  assert.ok(Math.abs(yaw - 0.6 * DEG) < 0.04 * 0.6 * DEG, `and 0.6 deg of yaw toward the slash (${(yaw / DEG).toFixed(3)})`);
  assert.ok(pitchAt < 0.06, `a sharp kick: the peak is ${(pitchAt * 1000).toFixed(0)} ms in`);
  // Settled before the fastest knife attack (the slash's cooldown) can strike again.
  const next = createCameraFeel();
  next.kick(1.2, -0.6);
  for (let i = 1; i <= 120 * MELEE.slash.cooldown; i++) next.update(1 / 120, i / 120, still);
  assert.ok(Math.abs(next.out.pitch) < 0.02 * DEG && Math.abs(next.out.yaw) < 0.02 * DEG, 'settled');
  const left = createCameraFeel();
  left.kick(1.2, -0.6);
  left.update(1 / 30, 1, still);
  assert.ok(left.out.yaw < 0, 'a negative yaw kicks the other way');
  left.reset();
  assert.deepEqual([left.out.pitch, left.out.yaw], [0, 0]);
  left.update(1 / 60, 2, still);
  assert.deepEqual([left.out.pitch, left.out.yaw], [0, 0], 'reset clears it');
});

test('feel: automatic fire vibrates roll and position only, never the aim, and settles', () => {
  // Standing still, nothing but the vibration moves the camera's position, and nothing in a
  // shot (punch or vibration) may turn the view sideways.
  // A second of KR-7 fire at its real cadence and punch.
  const { punch } = WEAPONS.kr7.recoil;
  const interval = WEAPONS.kr7.fireInterval;
  const feel = createCameraFeel();
  let early = 0;
  let late = 0;
  let next = 0;
  let round = 0;
  for (let i = 0; i < 60; i++) {
    const t = i / 60;
    if (t >= next) {
      feel.onShot(punch, 0, round++, interval);
      next += interval;
    }
    feel.update(1 / 60, t, still);
    const pos = Math.abs(feel.out.right) + Math.abs(feel.out.up);
    if (i < 5) early = Math.max(early, pos);
    if (i >= 40) late = Math.max(late, pos);
    assert.equal(feel.out.yaw, 0, 'the crosshair stays where the bullets go');
  }
  assert.ok(early > 3e-4, `the first round already registers (${(early * 1000).toFixed(2)} mm)`);
  assert.ok(late > 1.5e-3 && late > early * 1.5, `and sustained fire builds a visible vibration (${(late * 1000).toFixed(2)} mm)`);
  for (let i = 0; i < 30; i++) feel.update(1 / 60, 1 + i / 60, still);
  assert.ok(Math.abs(feel.out.right) + Math.abs(feel.out.up) < 1e-6, 'and it stops within half a second of the last round');
});

test('feel: landing dips in proportion and springs back; a hard landing also shakes', () => {
  const dipOf = (speed) => {
    const feel = createCameraFeel();
    feel.onLand(speed);
    let low = 0;
    for (let i = 0; i < 120; i++) {
      feel.update(1 / 120, 5, still);
      low = Math.min(low, feel.out.up);
    }
    return { low, rest: feel.out.up, trauma: feel.shake.trauma };
  };
  const jump = dipOf(6.6);
  const drop = dipOf(11);
  assert.ok(jump.low < -0.06 && jump.low > -0.1, `jump landing dips ${jump.low}`);
  assert.ok(drop.low < jump.low * 1.6, 'a harder landing dips further');
  assert.ok(Math.abs(jump.rest) < 0.004, 'and the camera is back up a second later');
  assert.equal(dipOf(1).low, 0);
  const hard = createCameraFeel();
  hard.onLand(MOVE.HARD_LANDING_SPEED + 3);
  assert.ok(hard.shake.trauma > 0.1);
});

test('feel: head bob is subtle, follows the stride, and all but disappears while aiming', () => {
  const walk = { ...still, speed: MOVE.WALK_SPEED };
  const feel = createCameraFeel();
  peak(feel, 'up', 1, walk);
  const up = peak(feel, 'up', 2, walk);
  const side = peak(feel, 'right', 2, walk);
  assert.ok(up > 0.006 && up < 0.02, `walking bobs ${up} m`);
  assert.ok(side > 0.002 && side < 0.012);
  const sprint = createCameraFeel();
  peak(sprint, 'up', 1, { ...walk, speed: MOVE.SPRINT_SPEED, sprinting: true });
  assert.ok(peak(sprint, 'up', 2, { ...walk, speed: MOVE.SPRINT_SPEED, sprinting: true }) > up * 1.2, 'sprinting bobs more');
  const ads = createCameraFeel();
  peak(ads, 'up', 1, { ...walk, ads: 1 });
  assert.ok(peak(ads, 'up', 2, { ...walk, ads: 1 }) < up * 0.15, 'faded out in ADS');
  const air = createCameraFeel();
  peak(air, 'up', 1, walk);
  peak(air, 'up', 1, { ...walk, onGround: false });
  assert.ok(Math.abs(air.out.up) < 1e-4, 'no bob in the air');
  // One bob cycle per step: the vertical offset crosses zero upward once per stride.
  const cyc = createCameraFeel();
  peak(cyc, 'up', 1, walk);
  let crossings = 0;
  let last = cyc.out.up;
  for (let i = 0; i < 1200; i++) {
    cyc.update(1 / 120, i / 120, walk);
    if (last < 0 && cyc.out.up >= 0) crossings += 1;
    last = cyc.out.up;
  }
  const steps = (MOVE.WALK_SPEED * 10) / MOVE.STRIDE_WALK;
  assert.ok(Math.abs(crossings - steps) <= 1.5, `${crossings} cycles for ${steps.toFixed(1)} steps`);
});

test('feel: each local footstep lands a quick dip on the footfall: deeper sprinting, shallower crouched, all but gone in ADS', () => {
  const footfall = (kind, input = still) => {
    const feel = createCameraFeel();
    feel.onFootstep(kind);
    return peak(feel, 'up', 0.3, input);
  };
  const walk = footfall('walk');
  assert.ok(walk > 0.003 && walk < 0.006, `a walking footfall dips ${walk} m`);
  assert.ok(footfall('sprint') > walk * 1.3, 'a sprinting footfall lands harder');
  assert.ok(footfall('crouch') < walk, 'a crouched one softer');
  assert.ok(footfall('walk', { ...still, ads: 1 }) < walk * 0.15, 'all but gone on the sights');
  const feel = createCameraFeel();
  feel.onFootstep('walk');
  for (let i = 0; i < 30; i++) feel.update(1 / 120, i / 120, still);
  assert.ok(Math.abs(feel.out.up) < 2e-4, `settled a quarter second later: ${feel.out.up}`);
});

test('feel: sprint opens the FOV, a slide opens it further and rolls the camera, ADS cancels both', () => {
  const run = { ...still, speed: MOVE.SPRINT_SPEED, sprinting: true };
  const feel = createCameraFeel();
  peak(feel, 'roll', 1.5, run);
  const sprintFov = feel.out.fovMul;
  assert.ok(sprintFov > 1.02 && sprintFov < 1.04, `sprint FOV x${sprintFov}`);
  peak(feel, 'roll', 0.6, { ...still, speed: MOVE.SLIDE_SPEED, sliding: true });
  assert.ok(feel.out.fovMul > sprintFov, 'slide kicks further');
  assert.ok(Math.abs(feel.out.roll) > 0.04 && Math.abs(feel.out.roll) < 0.09, `slide roll ${feel.out.roll}`);
  peak(feel, 'roll', 1.5, still);
  assert.ok(Math.abs(feel.out.roll) < 1e-3 && Math.abs(feel.out.fovMul - 1) < 1e-3, 'both ease back out');
  // Walking speed gives no kick at all, whatever the weapon's mobility.
  const walk = createCameraFeel();
  peak(walk, 'roll', 1.5, { ...still, speed: MOVE.WALK_SPEED * 1.08 });
  assert.equal(walk.out.fovMul, 1);
  // Strafing leans into the direction of travel; not while aiming.
  const right = createCameraFeel();
  peak(right, 'roll', 1, { ...still, speed: 0.5, strafe: MOVE.WALK_SPEED });
  assert.ok(right.out.roll < -0.008, 'moving right leans right (negative roll)');
  const aimed = createCameraFeel();
  peak(aimed, 'roll', 1, { ...still, speed: 0.5, strafe: MOVE.WALK_SPEED, ads: 1 });
  assert.ok(Math.abs(aimed.out.roll) < 1e-6);
});

test('feel: flinch points away from the hit, near misses nudge but cannot pile up, reset clears all', () => {
  const fromRight = createCameraFeel();
  fromRight.onDamage(40, 1, 0);
  fromRight.update(0.05, 0, still);
  const fromLeft = createCameraFeel();
  fromLeft.onDamage(40, -1, 0);
  fromLeft.update(0.05, 0, still);
  assert.ok(fromRight.out.roll > 0.005 && fromLeft.out.roll < -0.005, 'opposite sides, opposite rolls');
  const light = createCameraFeel();
  light.onDamage(10, 1, 1);
  const heavy = createCameraFeel();
  heavy.onDamage(60, 1, 1);
  assert.ok(peak(heavy, 'pitch', 0.5) > peak(light, 'pitch', 0.5) * 2, 'scaled by the damage');
  peak(heavy, 'pitch', 2);
  assert.ok(Math.abs(heavy.out.pitch) < 1e-4 && Math.abs(heavy.out.roll) < 1e-4, 'a flinch is over within moments');

  const miss = createCameraFeel();
  for (let i = 0; i < 50; i++) miss.onNearMiss(0.3, 1);
  assert.ok(miss.shake.trauma <= 0.3 + 1e-9, 'sustained fire overhead stays a nudge');
  assert.ok(miss.shake.trauma > 0.1);
  const far = createCameraFeel();
  far.onNearMiss(2.4, -1);
  const near = createCameraFeel();
  near.onNearMiss(0.2, -1);
  assert.ok(near.shake.trauma > far.shake.trauma, 'closer passes nudge harder');

  miss.onShot(0.03, 0, 9);
  miss.onLand(12);
  miss.reset();
  miss.update(0.016, 3, still);
  assert.deepEqual(miss.out, { right: 0, up: 0, pitch: 0, yaw: 0, roll: 0, fovMul: 1 });
});

const DEG = Math.PI / 180;

test('feel: the aim rule: what a fight adds to the camera in pitch and yaw stays under 0.3 degrees', () => {
  // Bullets go where the cmd angles point and the crosshair is the screen centre, so this offset is
  // how far the crosshair lies. Roll and position carry the effect instead.
  const worst = (feel, seconds, each) => {
    let off = 0;
    let roll = 0;
    let side = 0;
    for (let i = 0; i < seconds * 240; i++) {
      each?.(i / 240);
      const o = feel.update(1 / 240, i / 240, still);
      off = Math.max(off, Math.hypot(o.pitch, o.yaw));
      roll = Math.max(roll, Math.abs(o.roll));
      side = Math.max(side, Math.abs(o.right));
    }
    return { off, roll, side };
  };
  // Hit four times by a 720 rpm rifle from the front right.
  const duel = createCameraFeel();
  let hits = 0;
  const r = worst(duel, 1, (t) => {
    if (hits < 4 && t >= hits * WEAPONS.kr7.fireInterval) {
      duel.onDamage(30, 0.7, 0.7);
      hits += 1;
    }
  });
  assert.ok(r.off < 0.3 * DEG, `four 30 dmg hits move the crosshair ${(r.off / DEG).toFixed(2)} degrees off the aim`);
  assert.ok(r.roll > 1 * DEG && r.side > 0.008, 'and are still felt: the head rolls and is knocked aside');
  // Anything a living player can take: every hit of every strength from every side, piled up.
  for (const [damage, side, front] of [[55, 1, 0.5], [95, -1, -1], [12, 0.3, 1], [48, -0.9, 0.1]]) {
    const f = createCameraFeel();
    let n = 0;
    const w = worst(f, 1.5, (t) => {
      if (n < 12 && t >= n * 0.05) {
        f.onDamage(damage, side, front);
        n += 1;
      }
    });
    assert.ok(w.off < 0.3 * DEG, `${damage} dmg x12: ${(w.off / DEG).toFixed(2)} degrees`);
    assert.ok(w.side <= 0.1, 'the knock is bounded too');
  }
  // Own sustained fire: where the camera is when each round leaves.
  for (const id of WEAPON_IDS) {
    const def = WEAPONS[id];
    for (const ads of [0, 1]) {
      const f = createCameraFeel();
      let shots = 0;
      let atShot = 0;
      const dt = 1 / 240;
      for (let i = 0; i < 3 * 240 && shots < 12; i++) {
        const o = f.update(dt, i * dt, { ...still, ads });
        if (i * dt >= shots * def.fireInterval) {
          atShot = Math.max(atShot, Math.abs(o.pitch));
          f.onShot(def.recoil.punch, ads, shots * 7919, def.fireInterval);
          shots += 1;
        }
      }
      assert.ok(atShot < 0.16 * DEG, `${id} (ads ${ads}): the camera sits ${(atShot / DEG).toFixed(2)} degrees above the round that leaves`);
    }
  }
  // Landing from a jump and from a fall, and rounds cracking past.
  for (const speed of [MOVE.JUMP_VELOCITY, 9, 14]) {
    const f = createCameraFeel();
    f.onLand(speed);
    assert.ok(worst(f, 1).off < 0.5 * DEG, `landing at ${speed} m/s`);
  }
  const jump = createCameraFeel();
  jump.onLand(MOVE.JUMP_VELOCITY);
  assert.ok(worst(jump, 1).off < 0.2 * DEG, 'a jump shot lands where the crosshair is');
  const cracks = createCameraFeel();
  for (let i = 0; i < 30; i++) cracks.onNearMiss(0.2, i % 2 ? 1 : -1);
  assert.ok(worst(cracks, 1).off < 0.1 * DEG);
});

// ------------------------------------------------------------ cinematic ---
const SHOTS = [
  { pos: [-19, 6.5, 13], look: [0, 1.2, 0] },
  { pos: [-6, 3.2, -13], look: [12, 2.5, -7] },
  { pos: [19, 7.5, 3], look: [2, 1, 2] },
  { pos: [4, 2.2, 14.5], look: [-11, 1.4, 6] },
];

const pose = () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
const turn = (a, b) => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
const shotYaw = (s) => Math.atan2(-(s.look[0] - s.pos[0]), -(s.look[2] - s.pos[2]));
const shotPitch = (s) => Math.atan2(s.look[1] - s.pos[1], Math.hypot(s.look[0] - s.pos[0], s.look[2] - s.pos[2]));

/**
 * Fly one loop at `hz` samples per second and measure it.
 * @returns {{maxSpeed:number, minSpeed:number, maxClimb:number, maxAccel:number, maxYawRate:number, maxPitchRate:number, jumps:number, samples:Array}}
 */
function fly(path, hz = 60) {
  const n = Math.round(path.duration * hz);
  const p = pose();
  const samples = [];
  const m = { maxSpeed: 0, minSpeed: Infinity, maxClimb: 0, maxAccel: 0, maxYawRate: 0, maxPitchRate: 0, jumps: 0, samples };
  let prev = null;
  let prevSpeed = null;
  for (let i = 0; i <= n; i++) {
    path.sample(i / n, p);
    assert.ok(Number.isFinite(p.x + p.y + p.z + p.yaw + p.pitch), 'finite');
    if (prev) {
      const d = Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      if (d > 1) {
        // A cut: the camera is somewhere else from one frame to the next.
        m.jumps += 1;
        prevSpeed = null;
      } else {
        const speed = d * hz;
        m.maxSpeed = Math.max(m.maxSpeed, speed);
        m.minSpeed = Math.min(m.minSpeed, speed);
        m.maxClimb = Math.max(m.maxClimb, Math.abs(p.y - prev.y) * hz);
        m.maxYawRate = Math.max(m.maxYawRate, turn(prev.yaw, p.yaw) * hz);
        m.maxPitchRate = Math.max(m.maxPitchRate, Math.abs(p.pitch - prev.pitch) * hz);
        if (prevSpeed !== null) m.maxAccel = Math.max(m.maxAccel, Math.abs(speed - prevSpeed) * hz);
        prevSpeed = speed;
      }
    }
    prev = { ...p };
    samples.push(prev);
  }
  return m;
}

/** How close the loop comes to a shot, and the view it has there. */
function nearest(samples, shot) {
  let best = null;
  let dist = Infinity;
  let index = -1;
  samples.forEach((p, i) => {
    const d = Math.hypot(p.x - shot.pos[0], p.z - shot.pos[2]);
    if (d < dist) {
      dist = d;
      best = p;
      index = i;
    }
  });
  return { dist, index, rise: best.y - shot.pos[1], yawError: turn(best.yaw, shotYaw(shot)), pitchError: Math.abs(best.pitch - 0.85 * Math.tanh(shotPitch(shot) / 0.85)) };
}

test('cinematic: a closed loop through every shot with the view each was authored with, slow and smooth', () => {
  const path = createCinematicPath(SHOTS);
  assert.ok(path.duration >= 40 && path.duration <= 100, `loop of ${path.duration} s`);
  assert.deepEqual(path.lifts, [0, 0, 0, 0], 'no solids given: flown as authored');
  assert.equal(path.cuts, 0);
  const m = fly(path, 120);
  // It passes through every shot, in order, looking the way the shot looks.
  const at = SHOTS.map((s) => nearest(m.samples, s));
  at.forEach((a, k) => {
    assert.ok(a.dist < 0.03 && Math.abs(a.rise) < 0.03, `passes through shot ${k} (missed by ${a.dist})`);
    assert.ok(a.yawError < 0.01 && a.pitchError < 0.01, `with its view (yaw off by ${a.yawError}, pitch by ${a.pitchError})`);
  });
  assert.deepEqual(at.map((a) => a.index).slice(1).sort((x, y) => x - y), at.map((a) => a.index).slice(1), 'in order');
  // A drift: never fast, never stopping, no sudden change of pace, and the view turns slowly.
  assert.ok(m.maxSpeed < 3 && m.minSpeed > 0.5, `between ${m.minSpeed} and ${m.maxSpeed} m/s`);
  assert.ok(m.maxAccel < 1.5, `pace changes at ${m.maxAccel} m/s2 at most`);
  assert.ok(m.maxYawRate < 14 * DEG && m.maxPitchRate < 8 * DEG, `turning at ${(m.maxYawRate / DEG).toFixed(1)} deg/s at most`);
  assert.equal(m.jumps, 0);
  // Closed: phase 1 is phase 0, and the tangent is continuous across the seam.
  const a = pose();
  const b = pose();
  const p = pose();
  path.sample(0, a);
  path.sample(1, b);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-9 && turn(a.yaw, b.yaw) < 1e-9);
  path.sample(0.9995, a);
  path.sample(0.0005, b);
  path.sample(0, p);
  const inX = p.x - a.x;
  const outX = b.x - p.x;
  const inZ = p.z - a.z;
  const outZ = b.z - p.z;
  assert.ok((inX * outX + inZ * outZ) / (Math.hypot(inX, inZ) * Math.hypot(outX, outZ)) > 0.99, 'no corner at the seam');
  assert.ok(Math.abs(turn(a.yaw, p.yaw) - turn(p.yaw, b.yaw)) < 1e-4, 'nor a change of turn rate');
  path.sample(-0.25, a);
  path.sample(0.75, b);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-9, 'any phase wraps');
});

test('cinematic: the view is interpolated, not aimed at a point: passing close by the subject does not whip it round', () => {
  // The camera flies almost over what shot 0 looks at on its way to shot 1. Tracking a look
  // point through that would spin the view by most of a half turn in a second or two.
  const shots = [
    { pos: [-20, 6, 0], look: [-2, 1, 0.5] },
    { pos: [16, 6, 1], look: [30, 2, 14] },
    { pos: [18, 7, 22], look: [0, 1, 10] },
    { pos: [-18, 5, 20], look: [-6, 1, 6] },
  ];
  const path = createCinematicPath(shots);
  const m = fly(path);
  assert.ok(m.maxYawRate < 14 * DEG, `${(m.maxYawRate / DEG).toFixed(1)} deg/s`);
  shots.forEach((s, k) => assert.ok(nearest(m.samples, s).yawError < 0.01, `shot ${k} still has its own view`));
  // Each shot is reached the short way round, and the view never overshoots between two shots.
  const p = pose();
  const yaws = shots.map(shotYaw);
  for (let i = 0; i <= 400; i++) {
    path.sample(i / 400, p);
    const within = shots.some((_, k) => {
      const next = yaws[(k + 1) % shots.length];
      return turn(yaws[k], p.yaw) + turn(p.yaw, next) < turn(yaws[k], next) + 1e-6;
    });
    assert.ok(within, 'the yaw lies between the yaws of two consecutive shots');
  }
});

test('cinematic: centripetal segments do not overshoot unevenly spaced shots; degenerate inputs are safe', () => {
  // Three close points and one far: a uniform spline bulges backwards here, a centripetal one does not.
  const out = { x: 0, y: 0, z: 0 };
  let minX = Infinity;
  for (let i = 0; i <= 100; i++) {
    centripetalPoint([0, 0, 0], [1, 0, 0], [1.2, 0.2, 0], [30, 0, 0], i / 100, out);
    minX = Math.min(minX, out.x);
    assert.ok(Number.isFinite(out.x + out.y + out.z));
  }
  assert.ok(minX >= 1 - 1e-9, 'the segment never runs back past its start');
  centripetalPoint([1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], 0.5, out);
  assert.deepEqual(out, { x: 1, y: 1, z: 1 }, 'coincident shots give that point, not NaN');

  assert.equal(createCinematicPath([]), null);
  assert.equal(createCinematicPath(undefined), null);
  const one = createCinematicPath([SHOTS[0]]);
  const p = pose();
  one.sample(0.4, p);
  assert.deepEqual([p.x, p.y, p.z], SHOTS[0].pos);
  assert.ok(Math.abs(p.yaw - shotYaw(SHOTS[0])) < 1e-9 && Math.abs(p.pitch - shotPitch(SHOTS[0])) < 1e-9, 'a single shot is held with its own view');
  // Two shots: a there-and-back dolly that eases at both ends instead of reversing at full speed.
  const two = createCinematicPath(SHOTS.slice(0, 2));
  two.sample(0, p);
  const start = { ...p };
  two.sample(0.01, p);
  const nearStart = Math.hypot(p.x - start.x, p.z - start.z);
  two.sample(0.25, p);
  const mid = { ...p };
  two.sample(0.26, p);
  assert.ok(Math.hypot(p.x - mid.x, p.z - mid.z) > nearStart * 3, 'slow at the turn, faster in between');
  two.sample(0.5, p);
  assert.ok(Math.hypot(p.x - SHOTS[1].pos[0], p.z - SHOTS[1].pos[2]) < 1e-6, 'half way round it is at the second shot');
  // Shots that coincide, or that look straight down, give a path without NaN.
  const odd = createCinematicPath([{ pos: [0, 5, 0], look: [0, 0, 0] }, { pos: [0, 5, 0], look: [4, 1, 0] }, { pos: [6, 5, 0], look: [6, 5, 0] }]);
  fly(odd, 20);
  const sway = cinematicSway(12.3, { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 });
  assert.ok(Math.abs(sway.x) <= 0.07 && Math.abs(sway.roll) <= 0.006, 'the hand-held drift is gentle');
});

/** Is `p` within `r` of anything a player would see the camera clip through? */
function touches(solids, p, r) {
  for (const s of solids) {
    if (p.x + r > s.min[0] && p.x - r < s.max[0] && p.y + r > s.min[1] && p.y - r < s.max[1] && p.z + r > s.min[2] && p.z - r < s.max[2]) return true;
  }
  return false;
}

/** Four shots around a block: the leg from shot 0 to shot 1 runs straight through it. */
function blockMap(height) {
  const b = new MapBuilder({ id: 'cinetest', name: 'Cine' });
  b.bounds([-30, -0.5, -30], [30, 60, 30]);
  b.ground('concrete');
  b.box([-3, 0, -3], [3, height, 3], 'concrete', { kind: 'block' });
  const def = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false });
  const shots = [
    { pos: [-12, 3, 0], look: [0, 1, 0] },
    { pos: [12, 3, 0], look: [0, 1, 0] },
    { pos: [12, 3, 14], look: [0, 1, 0] },
    { pos: [-12, 3, 14], look: [0, 1, 0] },
  ];
  return { def, shots, visible: def.solids.filter(isVisibleSolid) };
}

test('cinematic: a leg that would fly through a building is flown over it instead, and comes back down onto the shots', () => {
  const { def, shots, visible } = blockMap(6);
  const raw = createCinematicPath(shots);
  const path = createCinematicPath(shots, { solids: def.solids, bounds: def.bounds });
  assert.deepEqual(raw.lifts, [0, 0, 0, 0]);
  assert.ok(path.lifts[0] > 6 + CLEARANCE - 3 - 0.01 && path.lifts[0] < 6 + CLEARANCE - 3 + 0.2, `the blocked leg is lifted just over the roof (${path.lifts[0]} m)`);
  assert.deepEqual(path.lifts.slice(1), [0, 0, 0], 'free legs are flown as authored');
  assert.equal(path.cuts, 0);
  const m = fly(path);
  let top = 0;
  for (const p of m.samples) {
    assert.equal(touches(visible, p, CLEARANCE - 0.1), false, `open air all round at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`);
    top = Math.max(top, p.y);
  }
  assert.ok(top > 6.5 && top < 7, 'it passes just over the block');
  assert.ok(m.maxClimb < 1.6 && m.maxAccel < 2.5, `rising at ${m.maxClimb} m/s at most, smoothly`);
  assert.equal(m.jumps, 0);
  // It still passes exactly through all four shots.
  shots.forEach((s, k) => {
    const a = nearest(m.samples, s);
    assert.ok(a.dist < 0.03 && Math.abs(a.rise) < 0.03, `shot ${k}`);
  });
  // The raw path is the proof that the test tests something.
  assert.ok(fly(raw).samples.some((p) => touches(visible, p, 0.05)), 'flown as authored it is inside the block');
  // Something only bullets pass (trim) is in the way just the same; an invisible barrier is not.
  const trim = [{ min: [-3, 0, -3], max: [3, 6, 3], flags: SOLID.PLAYER_PASS | SOLID.BULLET_PASS }];
  assert.ok(createCinematicPath(shots, { solids: trim }).lifts[0] > 3);
  const barrier = [{ min: [-3, 0, -3], max: [3, 6, 3], flags: SOLID.NO_RENDER | SOLID.BULLET_PASS }];
  assert.deepEqual(createCinematicPath(shots, { solids: barrier }).lifts, [0, 0, 0, 0]);
  const prop = [{ min: [-3, 0, -3], max: [3, 6, 3], flags: SOLID.NO_RENDER | SOLID.PROP }];
  assert.ok(createCinematicPath(shots, { solids: prop }).lifts[0] > 3, 'the collision of a prop stands for the prop');
});

test('cinematic: a mast on the line is passed beside, not climbed; a wall is climbed', () => {
  const shots = [
    { pos: [-12, 3, 0], look: [0, 1, -8] },
    { pos: [12, 3, 0], look: [0, 1, -8] },
    { pos: [12, 3, 14], look: [0, 1, 0] },
    { pos: [-12, 3, 14], look: [0, 1, 0] },
  ];
  // Where the authored line crosses x = 0 on its first leg (the spline swings wide of the straight line).
  const line = fly(createCinematicPath(shots)).samples.find((p) => p.z < 7 && Math.abs(p.x) < 0.05);
  const c = line.z;
  const post = (x, z) => ({ min: [x - 0.5, 0, z - 0.5], max: [x + 0.5, 11, z + 0.5], flags: SOLID.NO_RENDER | SOLID.PROP });
  const ground = { min: [-40, -0.5, -40], max: [40, 0, 40], flags: 0 };
  const mast = post(0, c);
  const bounds = { min: [-40, -0.5, -40], max: [40, 30, 40] };
  const path = createCinematicPath(shots, { solids: [ground, mast], bounds });
  assert.equal(path.detours, 1);
  assert.deepEqual(path.lifts, [0, 0, 0, 0], 'no climb');
  assert.equal(path.cuts, 0);
  const m = fly(path);
  let closest = Infinity;
  let widest = 0;
  for (const p of m.samples) {
    assert.equal(touches([mast], p, CLEARANCE - 0.05), false, 'clear of the mast');
    if (Math.abs(p.x) < 4 && p.z < 7) {
      closest = Math.min(closest, Math.hypot(p.x, p.z - c));
      widest = Math.max(widest, Math.abs(p.z - c));
    }
  }
  assert.ok(closest > 0.5 + CLEARANCE && widest < 3, `it swings ${widest.toFixed(2)} m aside and passes ${closest.toFixed(2)} m from the mast`);
  assert.ok(Math.max(...m.samples.map((p) => p.y)) < 3.1, 'at the authored height');
  shots.forEach((s, k) => assert.ok(nearest(m.samples, s).dist < 0.03, `shot ${k} is where it was authored`));
  assert.ok(m.maxAccel < 2 && m.maxYawRate < 14 * DEG, 'a gentle swing');
  // The same mast with a wall on either side of the line: no room to step aside, so it is climbed.
  const alley = [ground, mast, { min: [-7, 0, c + 1.3], max: [7, 2, c + 1.6], flags: 0 }, { min: [-7, 0, c - 1.6], max: [7, 2, c - 1.3], flags: 0 }];
  const over = createCinematicPath(shots, { solids: alley, bounds });
  assert.equal(over.detours, 0);
  assert.ok(over.lifts[0] > 8, `climbed (${over.lifts[0]} m)`);
  for (const p of fly(over).samples) assert.equal(touches(alley, p, CLEARANCE - 0.1), false);
  // A mast right after a shot: the swing could not be back on the shot in time, so it is climbed too.
  const early = fly(createCinematicPath(shots)).samples.find((p) => p.z < 7 && p.x > -10.6 && p.x < -10.4);
  const near = post(early.x, early.z);
  const close = createCinematicPath(shots, { solids: [ground, near], bounds });
  assert.equal(close.detours, 0);
  for (const p of fly(close).samples) assert.equal(touches([near], p, CLEARANCE - 0.1), false);
});

test('cinematic: what cannot be flown over is not flown: the camera cuts to the next shot', () => {
  // A tower far taller than the camera will climb.
  const { def, shots, visible } = blockMap(LIFT_MAX + 30);
  const path = createCinematicPath(shots, { solids: def.solids, bounds: def.bounds });
  assert.equal(path.cuts, 1);
  const m = fly(path);
  assert.equal(m.jumps, 1, 'one cut per loop');
  for (const p of m.samples) assert.equal(touches(visible, p, CLEARANCE - 0.1), false, 'never in or against the tower');
  assert.ok(Math.max(...m.samples.map((p) => p.y)) < 3.5, 'and no attempt to climb it');
  shots.forEach((s, k) => assert.ok(nearest(m.samples, s).dist < 0.03, `shot ${k} is still shown`));
  // The cut leaves from the near side of the tower and lands on shot 1.
  const i = m.samples.findIndex((p, k) => k > 0 && Math.hypot(p.x - m.samples[k - 1].x, p.z - m.samples[k - 1].z) > 1);
  assert.ok(m.samples[i - 1].x < -3 - CLEARANCE + 0.1 && m.samples[i - 1].x > -8, `leaves at x ${m.samples[i - 1].x}`);
  assert.ok(Math.hypot(m.samples[i].x - 12, m.samples[i].z) < 0.2, 'and lands on the next shot');
  assert.ok(m.maxSpeed < 3 && m.maxAccel < 3);

  // Every leg blocked (the shots stand inside something): each shot is held, nothing is flown.
  const everywhere = [{ min: [-40, 0, -40], max: [40, 80, 40], flags: 0 }];
  const held = createCinematicPath(shots, { solids: everywhere });
  assert.equal(held.cuts, 4);
  const h = fly(held, 20);
  assert.equal(h.jumps, 4);
  for (const p of h.samples) assert.ok(shots.some((s) => Math.hypot(p.x - s.pos[0], p.y - s.pos[1], p.z - s.pos[2]) < 0.05), 'only ever on a shot');
  const seen = shots.map((s) => h.samples.filter((p) => Math.hypot(p.x - s.pos[0], p.z - s.pos[2]) < 0.05).length);
  assert.ok(Math.min(...seen) > 15, `each shot is on screen for a while (${seen})`);
});

test('cinematic: on every map the flight is clear of the scenery, inside the bounds, slow and steady', { skip: simStatus().world ? false : 'world.js is a placeholder' }, async (t) => {
  for (const id of MAP_IDS) {
    let def;
    try {
      def = await loadMap(id);
    } catch (err) {
      t.diagnostic(`${id}: not loadable (${err.message}), skipped`);
      continue;
    }
    const world = createWorld(def);
    const visible = def.solids.filter(isVisibleSolid);
    const path = createCinematicPath(def.cinematic, { solids: def.solids, bounds: def.bounds });
    const m = fly(path, 30);
    let prev = null;
    for (const p of m.samples) {
      const where = `${id} at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
      assert.equal(world.overlapBox(p.x - 0.05, p.y - 0.05, p.z - 0.05, p.x + 0.05, p.y + 0.05, p.z + 0.05, RAY.BULLET), false, `inside a solid: ${where}`);
      assert.equal(touches(visible, p, 0.4), false, `within 0.4 m of something visible: ${where}`);
      assert.ok(p.x > def.bounds.min[0] && p.x < def.bounds.max[0] && p.z > def.bounds.min[2] && p.z < def.bounds.max[2], `outside the map: ${where}`);
      if (prev && Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z) < 1) {
        assert.ok(world.lineOfSight(prev.x, prev.y, prev.z, p.x, p.y, p.z, RAY.BULLET), `through something: ${where}`);
      }
      prev = p;
    }
    assert.equal(m.jumps, path.cuts, `${id}: the camera only jumps where it cuts`);
    assert.ok(m.maxYawRate < 25 * DEG, `${id}: the view turns at ${(m.maxYawRate / DEG).toFixed(1)} deg/s`);
    assert.ok(m.maxPitchRate < 12 * DEG, `${id}: and tilts at ${(m.maxPitchRate / DEG).toFixed(1)} deg/s`);
    assert.ok(m.maxSpeed < 3.3 && m.maxClimb < 2.2 && m.maxAccel < 4, `${id}: ${m.maxSpeed.toFixed(2)} m/s, climbing ${m.maxClimb.toFixed(2)} m/s, pace changing at ${m.maxAccel.toFixed(2)} m/s2`);
    assert.ok(path.duration >= 40 && path.duration <= 100);
    // Every shot is still flown over; one that stands right behind a wall of its own leg is passed higher, never lower.
    def.cinematic.forEach((s, k) => {
      const a = nearest(m.samples, s);
      if (path.cuts === 0) assert.ok(a.dist < 0.6 && a.rise > -0.05, `${id}: shot ${k} missed by ${a.dist.toFixed(2)} m, ${a.rise.toFixed(2)} m above`);
    });
    t.diagnostic(`${id}: loop ${path.duration.toFixed(0)} s, lifts ${path.lifts.map((v) => v.toFixed(1)).join(' ')}, cuts ${path.cuts}, yaw ${(m.maxYawRate / DEG).toFixed(1)} deg/s, speed ${m.minSpeed.toFixed(2)}..${m.maxSpeed.toFixed(2)} m/s`);
  }
});

// ------------------------------------------------------------------ rig ---
function rigHarness(extra) {
  const b = new MapBuilder({ id: 'rigtest', name: 'Rig' });
  b.bounds([-30, -0.5, -30], [30, 12, 30]);
  b.ground('concrete');
  b.box([-2, 0, 1.2], [2, 4, 1.6], 'concrete', { kind: 'wall' }); // a wall 1.2 m south of the origin
  extra?.(b);
  b.cinematic(SHOTS);
  const mapDef = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false });
  const camera = createFakeCamera();
  const state = { app: 'menu' };
  const view = { active: true, alive: true, firstPerson: true, x: 0, y: 1.62, z: 0, yaw: 0, pitch: 0, fov: 60, scopeFov: 60, speed: 0, adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: 'kr7', health: 100 };
  const cur = { alive: true };
  const killer = { id: 7, x: 10, y: 0, z: -10, alive: true };
  const g = {
    ctx: { app: { getState: () => state.app }, settings: { get: () => 90 }, engine: { camera }, world: createWorld(mapDef), mapDef },
    you: 1,
    deathInfo: null,
    local: { view, cur, render: { feetX: 0, feetY: 0, feetZ: 0, strafe: 0, worldFov: verticalFov(90), aimFov: verticalFov(90) }, hasEntity: () => true, getYaw: () => view.yaw },
    getRemoteView: (id) => (id === 7 ? killer : null),
  };
  const rig = createCameraRig(g);
  const frame = { time: 0, now: 0 };
  const step = (dt = 1 / 60) => {
    frame.time += dt;
    rig.decide();
    rig.apply(dt, frame);
    return camera;
  };
  return { rig, g, camera, state, view, cur, killer, step, frame };
}

test('rig: cinematic in the menu, first person in a match, free camera on request; always order YXZ', () => {
  const h = rigHarness();
  h.step();
  assert.equal(h.rig.getMode(), 'cinematic');
  assert.equal(h.camera.fov, 50);
  assert.equal(h.camera.rotation.order, 'YXZ');
  assert.ok(Math.hypot(h.camera.position.x + 19, h.camera.position.y - 6.5, h.camera.position.z - 13) < 0.5, 'starts at the first shot');
  const before = { ...h.camera.position };
  for (let i = 0; i < 120; i++) h.step();
  const moved = Math.hypot(h.camera.position.x - before.x, h.camera.position.z - before.z);
  assert.ok(moved > 1 && moved < 12, `a slow drift: ${moved} m in two seconds`);

  h.state.app = 'live';
  h.view.yaw = 0.7;
  h.view.pitch = -0.2;
  h.step();
  assert.equal(h.rig.getMode(), 'first');
  assert.deepEqual([h.camera.position.x, h.camera.position.y, h.camera.position.z], [0, 1.62, 0], 'the eye, exactly, when nothing is happening');
  assert.deepEqual([h.camera.rotation.x, h.camera.rotation.y, h.camera.rotation.z], [-0.2, 0.7, 0]);
  assert.ok(Math.abs(h.camera.fov - verticalFov(90)) < 1e-9);
  assert.equal(h.view.fov, h.camera.fov, 'LocalView.fov is the camera FOV');
  assert.ok(h.camera.projections > 0);

  // A shot punches the camera, not the view angles.
  h.rig.feel.onShot(WEAPONS.judge.recoil.punch, 0, 5);
  h.step(1 / 30);
  assert.ok(h.camera.rotation.x > -0.2 + 0.005);
  assert.equal(h.view.pitch, -0.2);
  // Punch at the top of the view cannot tip the camera over the pole.
  h.view.pitch = PITCH_LIMIT;
  h.rig.feel.onShot(0.2, 0, 5);
  for (let i = 0; i < 6; i++) assert.ok(h.step().rotation.x < Math.PI / 2);

  h.rig.setFree({ x: 3, y: 4, z: 5, yaw: 1, pitch: -0.5 });
  h.step();
  assert.equal(h.rig.getMode(), 'free');
  assert.deepEqual([h.camera.position.x, h.camera.position.y, h.camera.position.z, h.camera.rotation.x, h.camera.rotation.y], [3, 4, 5, -0.5, 1]);
  h.rig.setFree(null);
  h.step();
  assert.equal(h.rig.getMode(), 'first');
});

test('rig: first person rolls with the lean, toward the leaning side', () => {
  const h = rigHarness();
  h.state.app = 'live';
  h.view.yaw = 0.7;
  h.view.pitch = -0.2;
  h.step();
  assert.equal(h.rig.getMode(), 'first');
  assert.equal(h.camera.rotation.z, 0, 'no lean: no roll');
  h.view.lean = 1;
  h.step();
  assert.equal(h.camera.rotation.z, leanRoll(1));
  assert.ok(h.camera.rotation.z < 0, 'a right lean rolls negative (the right side down)');
  h.view.lean = -1;
  h.step();
  assert.ok(h.camera.rotation.z > 0);
  assert.equal(h.camera.rotation.z, leanRoll(-1));
  h.view.lean = 0.5;
  h.step();
  assert.equal(h.camera.rotation.z, leanRoll(0.5));
  // Position, pitch and yaw are the view's, untouched by the roll.
  assert.deepEqual([h.camera.position.x, h.camera.position.y, h.camera.position.z], [0, 1.62, 0]);
  assert.deepEqual([h.camera.rotation.x, h.camera.rotation.y], [-0.2, 0.7]);
});

test('rig: first person draws worldFov and reports aimFov as LocalView.scopeFov', () => {
  const h = rigHarness();
  h.state.app = 'live';
  h.g.local.render.worldFov = 70;
  h.g.local.render.aimFov = 10;
  h.step();
  assert.equal(h.rig.getMode(), 'first');
  assert.ok(Math.abs(h.camera.fov - 70) < 1e-9, 'the world is drawn at worldFov');
  assert.equal(h.view.fov, h.camera.fov, 'LocalView.fov is the camera FOV');
  assert.ok(Math.abs(h.view.scopeFov - 10) < 1e-9, 'the lens FOV is the aim FOV');
});

test('rig: the scope lens is armed only in first person, alive and scoped on a scope gun', () => {
  /** One frame of a live match with the Longbow fully scoped, after `setup`; returns the setScopeLens calls. */
  const frame = (setup) => {
    const h = rigHarness();
    const calls = [];
    h.g.ctx.engine.setScopeLens = (...args) => calls.push(args);
    h.state.app = 'live';
    h.view.weaponId = 'longbow';
    h.view.adsProgress = 1;
    h.g.local.render.aimFov = 9.4;
    setup?.(h);
    h.step();
    return { h, calls };
  };
  const scoped = frame();
  assert.equal(scoped.h.rig.getMode(), 'first');
  assert.ok(Math.abs(scoped.h.view.scopeFov - 9.4) < 1e-9);
  assert.deepEqual(scoped.calls, [[1, scoped.h.view.scopeFov]], 'armed once, at the lens FOV');
  assert.deepEqual(frame((h) => (h.view.adsProgress = 0.5)).calls, [], 'not yet up the scope');
  assert.deepEqual(frame((h) => (h.view.weaponId = 'warden')).calls, [], 'a 3D optic has no lens');
  const dead = frame((h) => {
    h.cur.alive = false;
    h.view.alive = false;
  });
  assert.equal(dead.h.rig.getMode(), 'death');
  assert.deepEqual(dead.calls, [], 'the death camera');
  // A view that says dead never arms it, even on a frame the rig is still in first person.
  const dying = frame((h) => (h.view.alive = false));
  assert.equal(dying.h.rig.getMode(), 'first');
  assert.deepEqual(dying.calls, [], 'a dead view');
  const free = frame((h) => h.rig.setFree({ x: 0, y: 2, z: 0, yaw: 0, pitch: 0 }));
  assert.equal(free.h.rig.getMode(), 'free');
  assert.deepEqual(free.calls, [], 'the free camera');
});

test('rig: the death camera starts outside the body, eases out to third person, then turns to the killer', { skip: simStatus().world ? false : 'world.js is a placeholder' }, () => {
  const h = rigHarness();
  h.state.app = 'live';
  h.view.yaw = Math.PI; // facing +Z (south): "behind" is north, away from the wall
  h.step();
  h.cur.alive = false;
  h.view.alive = false;
  h.g.deathInfo = { killerId: 7 };
  h.step(1 / 60);
  assert.equal(h.rig.getMode(), 'death');
  // firstrun-2: the eye is inside the body that has just taken its place (the corpse, its head round the
  // eye): the first frame is already outside it, on the pull-back line (DEATH_START along it), well over
  // NEAR_LENS from the body's axis, never in the eye with the head's insides stretched over the screen.
  const c0 = h.camera.position;
  assert.ok(Math.hypot(c0.x, c0.z) > 1.0, `the first frame is outside the body: ${Math.hypot(c0.x, c0.z).toFixed(2)} m from its axis`);
  assert.ok(c0.z < -1.0 && Math.abs(c0.x) < 0.05, `on the line straight behind it (at ${c0.x.toFixed(2)}, ${c0.z.toFixed(2)})`);
  assert.ok(c0.y > 1.0 && c0.y < 1.62, 'about chest height, not in the eye');
  let prev = { ...h.camera.position };
  let maxStep = 0;
  for (let i = 0; i < 36; i++) {
    h.step(1 / 60);
    maxStep = Math.max(maxStep, Math.hypot(h.camera.position.x - prev.x, h.camera.position.y - prev.y, h.camera.position.z - prev.z));
    prev = { ...h.camera.position };
  }
  assert.ok(maxStep < 0.25, 'eased, never a jump');
  // After 0.6 s: 3 m behind the body (north of it, since the player faced south) and above it.
  assert.ok(Math.abs(h.camera.position.z + 3) < 0.05, `behind the body (z ${h.camera.position.z})`);
  assert.ok(Math.abs(h.camera.position.y - 1.5) < 0.05);
  assert.ok(Math.abs(h.camera.fov - 55) < 0.01);
  // Then it turns to look at the killer and keeps following them.
  for (let i = 0; i < 180; i++) h.step(1 / 60);
  const yawTo = (t) => Math.atan2(-(t.x - h.camera.position.x), -(t.z - h.camera.position.z));
  assert.ok(Math.abs(h.camera.rotation.y - yawTo(h.killer)) < 0.02, 'looking at the killer');
  h.killer.x = -12;
  for (let i = 0; i < 120; i++) h.step(1 / 60);
  assert.ok(Math.abs(h.camera.rotation.y - yawTo(h.killer)) < 0.03, 'and following them');

  // Facing north with a wall 1.2 m behind: the camera swings to a side that has room instead of
  // squeezing in between the body and the wall, and never ends up inside or beyond the wall.
  const w = rigHarness();
  w.state.app = 'live';
  w.view.yaw = 0;
  w.step();
  w.cur.alive = false;
  w.step(1 / 60);
  const w0 = w.camera.position;
  assert.ok(w0.z < 1.2 - 0.25 && Math.hypot(w0.x, w0.z) > 1.0, `the first frame: outside the body and short of the wall (at ${w0.x.toFixed(2)}, ${w0.z.toFixed(2)})`);
  for (let i = 0; i < 89; i++) w.step(1 / 60);
  assert.ok(w.camera.position.z < 1.2 - 0.25, `on the near side of the wall (z ${w.camera.position.z})`);
  const away = Math.hypot(w.camera.position.x, w.camera.position.z);
  assert.ok(away > 2.3 && away < 3.05, `pulled back ${away.toFixed(2)} m to the side`);
  // A wall running BESIDE the pull-back line, a hand's width from it: the ray along the line misses
  // it, but the camera must not end up with that wall against the lens.
  const beside = rigHarness((b) => b.box([0.1, 0, -4], [0.3, 4, -0.4], 'concrete', { kind: 'wall' }));
  beside.state.app = 'live';
  beside.view.yaw = Math.PI; // facing south: straight behind is north, along the new wall
  beside.step();
  beside.cur.alive = false;
  for (let i = 0; i < 90; i++) beside.step(1 / 60);
  const bc = beside.camera.position;
  assert.equal(beside.g.ctx.world.overlapBox(bc.x - 0.19, bc.y - 0.19, bc.z - 0.19, bc.x + 0.19, bc.y + 0.19, bc.z + 0.19, RAY.ALL), false, `clear on every side at ${bc.x.toFixed(2)}, ${bc.z.toFixed(2)}`);
  assert.ok(Math.hypot(bc.x, bc.z) > 2.3, 'and it found a side with room instead of hugging the body');
  // No killer (a fall): it keeps looking at the body.
  assert.ok(w.camera.rotation.x < -0.2 && w.camera.rotation.x > -0.8, 'looking down at the body from a distance');
  // Respawn: straight back into the eye, with a clean slate.
  w.cur.alive = true;
  w.step();
  assert.equal(w.rig.getMode(), 'first');
  assert.deepEqual([w.camera.position.x, w.camera.position.y, w.camera.position.z], [0, 1.62, 0]);
});

test('rig: a replay under an overhang keeps its own eye, not a hull above the scene', { skip: simStatus().world ? false : 'world.js is a placeholder' }, () => {
  // A solid the floor ray starts inside (a camera under a ledge) is not a floor under it: the clamp
  // lifted a killcam 1.5 m and its clearance, a hull above the scene, and the victim left the screen.
  const h = rigHarness((b) => b.box([-1, 3, -1], [1, 5, 1], 'concrete'));
  h.state.app = 'live';
  h.g.killcam = {
    viewing: () => true,
    cameraPose(pose) {
      pose.x = 0; pose.y = 1.7; pose.z = 0; pose.yaw = 0; pose.pitch = 0; pose.roll = 0; pose.fov = verticalFov(90);
    },
  };
  h.step();
  assert.equal(h.rig.getMode(), 'replay');
  assert.equal(h.camera.position.y, 1.7, 'the recorded eye, untouched');
  // A camera below the floor is still lifted onto it: that is the clamp's own job.
  h.g.killcam.cameraPose = (pose) => {
    pose.x = 0; pose.y = -0.7; pose.z = 0; pose.yaw = 0; pose.pitch = 0; pose.roll = 0; pose.fov = verticalFov(90);
  };
  h.step();
  assert.ok(h.camera.position.y > -0.6, `lifted out of the floor (${h.camera.position.y.toFixed(2)})`);
});

test('rig: dead and spectating (ctx.spectateId), the camera rides the living teammate\'s eye; they fall, and it is the death camera again', () => {
  const h = rigHarness();
  h.state.app = 'live';
  h.killer.yaw = 0.7;
  h.killer.pitch = -0.1;
  h.step();
  assert.equal(h.rig.getMode(), 'first');
  h.cur.alive = false;
  h.view.alive = false;
  h.g.ctx.spectateId = 7;
  h.step();
  assert.equal(h.rig.getMode(), 'spectate', 'a living teammate to ride: their eye, not the corpse');
  assert.deepEqual([h.camera.position.x, h.camera.position.y, h.camera.position.z], [h.killer.x, h.killer.y + 1.62, h.killer.z], 'the spectate camera rides the eye (feet + eye height)');
  assert.equal(h.camera.rotation.y, 0.7, 'looking where they look');
  assert.equal(h.camera.rotation.x, -0.1);
  assert.equal(h.camera.rotation.order, 'YXZ');
  // They fall: spectating ends that frame; the death camera (the rig's own business) takes over.
  h.killer.alive = false;
  h.step();
  assert.equal(h.rig.getMode(), 'death');
  // An enemy is never spectated, teams known.
  h.killer.alive = true;
  h.g.getTeamOf = (id) => (id === 1 ? 1 : 2);
  h.step();
  assert.equal(h.rig.getMode(), 'death', 'the target is on the other team: no spectate');
  // A teammate again (same team): spectate resumes.
  h.g.getTeamOf = () => 1;
  h.step();
  assert.equal(h.rig.getMode(), 'spectate');
  // Alive again: first person, spectateId irrelevant.
  h.cur.alive = true;
  h.view.alive = true;
  h.step();
  assert.equal(h.rig.getMode(), 'first');
});

test('rig: the death camera picks a clear view: never a wall a forearm from the lens, when a side has open air (firstrun-2)', { skip: simStatus().world ? false : 'world.js is a placeholder' }, () => {
  // A wall along the straight-behind line, 0.45 m to its side: the old elbow room (0.2 m) let the camera
  // sit there with half the frame a wall at grazing range (the firstrun-2 browser check, a shot standing).
  const h = rigHarness((b) => b.box([0.45, 0, -5], [0.65, 4, -0.4], 'concrete', { kind: 'wall' }));
  h.state.app = 'live';
  h.view.yaw = Math.PI; // facing south: straight behind is north, along the new wall
  h.step();
  h.cur.alive = false;
  for (let i = 0; i < 90; i++) h.step(1 / 60);
  const c = h.camera.position;
  const world = h.g.ctx.world;
  assert.equal(world.overlapBox(c.x - 0.55, c.y - 0.55, c.z - 0.55, c.x + 0.55, c.y + 0.55, c.z + 0.55, SOLID.CLIP), false, `open air round the lens at ${c.x.toFixed(2)}, ${c.z.toFixed(2)}`);
  assert.ok(c.x < -0.5, 'it took the side away from the wall');
  assert.ok(Math.hypot(c.x, c.z) > 2.3, 'still a full pull-back');
  // A wall end across one side of the frame, between the lens and the ground beside the body (the browser
  // check's bleed-out: a third of the frame brick): the lens has its air, but the view does not.
  const stub = rigHarness((b) => b.box([0.25, 0, -2.1], [2.2, 4, -1.9], 'concrete', { kind: 'wall' }));
  stub.state.app = 'live';
  stub.view.yaw = Math.PI;
  stub.step();
  stub.cur.alive = false;
  for (let i = 0; i < 90; i++) stub.step(1 / 60);
  const sc = stub.camera.position;
  const sw = stub.g.ctx.world;
  assert.ok(sc.x < -0.5, `it took the open side (at ${sc.x.toFixed(2)}, ${sc.z.toFixed(2)})`);
  for (const side of [-1, 1]) {
    // The body and a metre either side of it, across the view, all in sight.
    const yaw = Math.atan2(-(0 - sc.x), -(0 - sc.z));
    assert.equal(sw.sightLine(sc.x, sc.y, sc.z, Math.cos(yaw) * side, 1, -Math.sin(yaw) * side), true, `the ground ${side > 0 ? 'right' : 'left'} of the body in sight`);
  }
  // A corridor with no clear view anywhere, a crate across it 3 m behind: straight behind has room (the
  // choice), straight ahead the longest reach. The first frame is on the chosen line too, never on the other.
  const hall = rigHarness((b) => {
    b.box([-10, 0, -0.75], [10, 4, -0.55], 'concrete', { kind: 'wall' });
    b.box([-10, 0, 0.55], [10, 4, 0.75], 'concrete', { kind: 'wall' });
    b.box([-3.25, 0, -0.55], [-3.05, 4, 0.55], 'concrete', { kind: 'wall' });
  });
  hall.state.app = 'live';
  hall.view.yaw = -Math.PI / 2; // facing east: behind is west, toward the crate
  hall.step();
  hall.cur.alive = false;
  hall.step(1 / 60);
  assert.ok(hall.camera.position.x < -0.5, `the first frame behind the body, where it is going (x ${hall.camera.position.x.toFixed(2)})`);
  for (let i = 0; i < 90; i++) hall.step(1 / 60);
  assert.ok(hall.camera.position.x < -2, `and it ends there (x ${hall.camera.position.x.toFixed(2)})`);
  // Boxed in on every side (no direction has that air): as before, the best reach, never inside a wall.
  const box = rigHarness((b) => {
    b.box([-1.4, 0, -1.6], [1.4, 4, -1.4], 'concrete', { kind: 'wall' });
    b.box([-1.6, 0, -1.4], [-1.4, 4, 1.2], 'concrete', { kind: 'wall' });
    b.box([1.4, 0, -1.4], [1.6, 4, 1.2], 'concrete', { kind: 'wall' });
  });
  box.state.app = 'live';
  box.view.yaw = Math.PI;
  box.step();
  box.cur.alive = false;
  for (let i = 0; i < 90; i++) box.step(1 / 60);
  const bc = box.camera.position;
  assert.equal(box.g.ctx.world.overlapBox(bc.x - 0.19, bc.y - 0.19, bc.z - 0.19, bc.x + 0.19, bc.y + 0.19, bc.z + 0.19, SOLID.CLIP), false, 'clear of the walls');
});

test('rig: the death camera turns to the killer only while it can see them: a killer behind a wall leaves it on the body (firstrun-2)', { skip: simStatus().world ? false : 'world.js is a placeholder' }, () => {
  // A wall across the north, between the camera's place behind the body and the killer beyond it.
  const h = rigHarness((b) => b.box([-8, 0, -6.4], [8, 4, -6], 'concrete', { kind: 'wall' }));
  h.state.app = 'live';
  h.view.yaw = Math.PI; // facing south: the camera goes north, 3 m behind
  h.step();
  h.killer.x = 0;
  h.killer.z = -12;
  h.cur.alive = false;
  h.view.alive = false;
  h.g.deathInfo = { killerId: 7 };
  for (let i = 0; i < 240; i++) h.step(1 / 60);
  const cam = h.camera.position;
  const yawTo = (x, z) => Math.atan2(-(x - cam.x), -(z - cam.z));
  const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  assert.ok(off(h.camera.rotation.y, yawTo(0, 0)) < 0.05, `still on the body, not turned to the wall (yaw off by ${off(h.camera.rotation.y, yawTo(0, 0)).toFixed(2)})`);
  assert.ok(h.camera.rotation.x < -0.2, 'looking down at it');
  // The killer steps out where the camera can see them: it turns to them, eased.
  h.killer.x = 9;
  h.killer.z = -3;
  let prevYaw = h.camera.rotation.y;
  let maxTurn = 0;
  for (let i = 0; i < 180; i++) {
    h.step(1 / 60);
    maxTurn = Math.max(maxTurn, off(h.camera.rotation.y, prevYaw));
    prevYaw = h.camera.rotation.y;
  }
  assert.ok(off(h.camera.rotation.y, yawTo(9, -3)) < 0.05, 'now on the killer');
  assert.ok(maxTurn < 0.12, `eased, never a snap (${maxTurn.toFixed(3)} rad in a frame)`);
  // A killer who walks right up to the lens (not drawn there, 9.9): no whip round after him, it goes back to the body.
  h.killer.x = cam.x + 0.5;
  h.killer.z = cam.z - 0.4;
  for (let i = 0; i < 120; i++) h.step(1 / 60);
  assert.ok(off(h.camera.rotation.y, yawTo(0, 0)) < 0.05, 'a killer at the lens: on the body');
  // Behind the wall again: back to the body.
  h.killer.x = 0;
  h.killer.z = -12;
  for (let i = 0; i < 180; i++) h.step(1 / 60);
  assert.ok(off(h.camera.rotation.y, yawTo(0, 0)) < 0.05, 'back on the body');
});

test('rig: the death camera passes invisible player clips as if they were not there', { skip: simStatus().world ? false : 'world.js is a placeholder' }, () => {
  const h = rigHarness((b) => b.clip([-3, 0, -4], [3, 4, -0.8])); // a clip filling the space behind the body
  h.state.app = 'live';
  h.view.yaw = Math.PI; // facing south: behind is north, into the clip
  h.step();
  h.cur.alive = false;
  for (let i = 0; i < 40; i++) h.step(1 / 60);
  assert.ok(Math.abs(h.camera.position.z + 3) < 0.05 && Math.abs(h.camera.position.x) < 0.05, `the full 3 m behind (at ${h.camera.position.x.toFixed(2)}, ${h.camera.position.z.toFixed(2)})`);
});

test('the menu camera only steers clear of what is drawn: never of an invisible player clip', () => {
  assert.equal(isVisibleSolid({ flags: SOLID.PROP | SOLID.NO_RENDER | SOLID.BULLET_PASS | SOLID.NO_DECAL | SOLID.CLIP }), false, 'a prop clip');
  assert.equal(isVisibleSolid({ flags: SOLID.NO_RENDER | SOLID.BULLET_PASS | SOLID.NO_DECAL | SOLID.CLIP }), false, 'a world clip');
  assert.equal(isVisibleSolid({ flags: SOLID.PROP | SOLID.NO_RENDER }), true, 'a prop box is drawn');
  assert.equal(isVisibleSolid({ flags: 0 }), true, 'a wall');
});

// ------------------------------------------------------------- flyover ---
// tools/flyover renders one lap of the menu flight as a video loop: the camera is pinned to a phase
// of the lap, and its sway must close over the lap too, or the loop's last frame would not lead
// into its first.
const swayOut = () => ({ x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 });
const SWAY_KEYS = ['x', 'y', 'z', 'pitch', 'yaw', 'roll'];

test('flyover: noise on a looped lattice repeats every period and is still smooth', () => {
  for (const period of [3, 7, 17]) {
    for (const t of [0, 0.4, 1.5, period - 0.01]) {
      assert.ok(Math.abs(loopNoise(5, t, period) - loopNoise(5, t + period, period)) < 1e-9, `period ${period} at ${t}`);
      assert.ok(Math.abs(loopNoise(5, t, period)) <= 1);
    }
    assert.ok(Math.abs(loopNoise(5, period - 1e-7, period) - loopNoise(5, 0, period)) < 1e-6, 'continuous across the wrap');
  }
  // Inside one period it is the clock's noise exactly.
  for (const t of [0.2, 1.7, 2.9]) assert.equal(loopNoise(9, t, 40), smoothNoise(9, t));
});

test('flyover: the looped sway closes over the lap, as gentle and about as lively as the live sway', () => {
  for (const lap of [45, 40.5, 100]) {
    const zero = cinematicSwayLoop(0, lap, swayOut());
    const one = cinematicSwayLoop(1, lap, swayOut());
    assert.deepEqual(one, zero, `lap ${lap}: phase 1 is phase 0 exactly`);
    for (const p of [0.13, 0.5, 0.97]) {
      const a = cinematicSwayLoop(p, lap, swayOut());
      const b = cinematicSwayLoop(p + 1, lap, swayOut());
      for (const k of SWAY_KEYS) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `lap ${lap}, ${k} at ${p}`);
    }
    const last = cinematicSwayLoop(1 - 1 / (lap * 30), lap, swayOut());
    const live = swayOut();
    let loopStep = 0;
    let liveStep = 0;
    let prevLoop = cinematicSwayLoop(0, lap, swayOut());
    let prevLive = cinematicSway(0, swayOut());
    const frames = Math.round(lap * 30);
    for (let i = 1; i <= frames; i++) {
      const s = cinematicSwayLoop(i / frames, lap, swayOut());
      cinematicSway(i / 30, live);
      assert.ok(Math.abs(s.x) <= 0.07 && Math.abs(s.y) <= 0.05 && Math.abs(s.roll) <= 0.006 && Math.abs(s.yaw) <= 0.008, 'as gentle as the live sway');
      loopStep += Math.abs(s.x - prevLoop.x) + Math.abs(s.yaw - prevLoop.yaw) * 10;
      liveStep += Math.abs(live.x - prevLive.x) + Math.abs(live.yaw - prevLive.yaw) * 10;
      prevLoop = s;
      prevLive = { ...live };
    }
    const ratio = loopStep / liveStep;
    assert.ok(ratio > 0.5 && ratio < 2, `lap ${lap}: about the live sway's pace (${ratio.toFixed(2)})`);
    // The last frame of the lap leads into the first as any frame leads into the next.
    for (const k of SWAY_KEYS) assert.ok(Math.abs(last[k] - zero[k]) < 0.01 * (k === 'x' || k === 'y' || k === 'z' ? 1 : 0.1), `lap ${lap}: ${k} has no step at the seam`);
  }
});

test('rig: a flyover pins the menu flight to a phase of its lap; the clock no longer moves it and phase 1 is phase 0', () => {
  const h = rigHarness();
  const lap = h.rig.cinematicLap();
  assert.ok(lap && lap.duration >= 40 && lap.cuts === 0, 'the lap of the map loaded');
  h.rig.setCinematicPhase(0.25, 45);
  h.step();
  assert.equal(h.rig.getMode(), 'cinematic');
  const at = { x: h.camera.position.x, y: h.camera.position.y, z: h.camera.position.z, rx: h.camera.rotation.x, ry: h.camera.rotation.y, rz: h.camera.rotation.z };
  // The pose is the path's at that phase plus the sway looped over a 45 s lap.
  const mapDef = h.g.ctx.mapDef;
  const flight = pose();
  createCinematicPath(mapDef.cinematic, { solids: mapDef.solids, bounds: mapDef.bounds }).sample(0.25, flight);
  const sway = cinematicSwayLoop(0.25, 45, swayOut());
  assert.ok(Math.abs(at.x - (flight.x + sway.x)) < 1e-9 && Math.abs(at.y - (flight.y + sway.y)) < 1e-9 && Math.abs(at.z - (flight.z + sway.z)) < 1e-9);
  assert.ok(Math.abs(at.rz - sway.roll) < 1e-12);
  h.frame.time += 7;
  h.step();
  assert.deepEqual([h.camera.position.x, h.camera.position.y, h.camera.position.z, h.camera.rotation.z], [at.x, at.y, at.z, at.rz], 'the clock does not move a pinned camera');
  h.rig.setCinematicPhase(1, 45);
  h.step();
  const one = [h.camera.position.x, h.camera.position.y, h.camera.position.z, h.camera.rotation.x, h.camera.rotation.y, h.camera.rotation.z];
  h.rig.setCinematicPhase(0, 45);
  h.step();
  const zero = [h.camera.position.x, h.camera.position.y, h.camera.position.z, h.camera.rotation.x, h.camera.rotation.y, h.camera.rotation.z];
  assert.deepEqual(one, zero, 'the end of the lap is its start');
  // Released, the clock flies it again.
  h.rig.setCinematicPhase(null);
  h.frame.time = 0;
  h.step();
  const before = h.camera.position.x;
  for (let i = 0; i < 120; i++) h.step();
  assert.notEqual(h.camera.position.x, before);
  // A match is first person whatever is pinned.
  h.rig.setCinematicPhase(0.5, 45);
  h.state.app = 'live';
  h.step();
  assert.equal(h.rig.getMode(), 'first');
});
