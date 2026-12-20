// View angles (CONTRACT 9.3): the sensitivity mapping of raw mouse look and
// weapon recoil that kicks per shot and recovers toward the original aim
// unless the player compensated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAim, lookScale, weightedLook, recoveryDelay, RAD_PER_COUNT } from '../client/src/game/aim.js';
import { createScopeZoom } from '../client/src/game/scopeZoom.js';
import { WEAPON_LIST, WEAPONS } from '../shared/weapons.js';
import { recoilKick, verticalFov, adsFov, nextZoomStep, shotSeed } from '../shared/ballistics.js';
import { PITCH_LIMIT } from '../shared/constants.js';

const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const HIP = verticalFov(90);

/** Run the aim for `seconds` at `fps` with a per-frame hook. */
function run(aim, def, seconds, fps = 120, each = null) {
  const dt = 1 / fps;
  const frames = Math.round(seconds * fps);
  for (let i = 0; i < frames; i++) {
    if (each) each(i, dt);
    aim.update(dt, def.recoil.recovery, recoveryDelay(def.fireInterval));
  }
}

/** Fire `shots` rounds of an automatic weapon at its real cadence; returns the summed kick. */
function burst(aim, def, shots, fps = 120, each = null) {
  const total = { pitch: 0, yaw: 0 };
  const kick = { pitch: 0, yaw: 0 };
  const dt = 1 / fps;
  let next = 0;
  let fired = 0;
  let t = 0;
  let frame = 0;
  while (fired < shots) {
    if (t >= next - 1e-9) {
      recoilKick(kick, def, fired, shotSeed(1, 100 + fired), 0, false);
      aim.kick(kick.pitch, kick.yaw);
      total.pitch += kick.pitch;
      total.yaw += kick.yaw;
      fired += 1;
      next += def.fireInterval;
    }
    if (each) each(frame, dt);
    aim.update(dt, def.recoil.recovery, recoveryDelay(def.fireInterval));
    t += dt;
    frame += 1;
  }
  return total;
}

test('sensitivity: 0.0022 rad per count, raw and additive, with the contract signs', () => {
  assert.equal(RAD_PER_COUNT, 0.0022);
  assert.equal(lookScale(1, 1, HIP, HIP, 0), 0.0022);
  assert.equal(lookScale(2.5, 1, HIP, HIP, 0), 0.0022 * 2.5, 'linear in the sensitivity setting');
  assert.equal(lookScale(1, 0.4, HIP, HIP, 0), 0.0022, 'the ADS multiplier does nothing at the hip');

  const aim = createAim();
  aim.look(100, 0, 0.0022, false);
  assert.ok(close(aim.getYaw(), -0.22), 'mouse right turns right (yaw decreases)');
  aim.look(0, 50, 0.0022, false);
  assert.ok(close(aim.getPitch(), -0.11), 'mouse down looks down');
  aim.look(0, 50, 0.0022, true);
  assert.ok(close(aim.getPitch(), 0), 'invert Y flips only the vertical axis');

  // No smoothing, no acceleration: a move is applied on the frame it arrives and many small ones equal one big one.
  const a = createAim();
  const b = createAim();
  for (let i = 0; i < 400; i++) a.look(1, -1, 0.0022, false);
  b.look(400, -400, 0.0022, false);
  assert.ok(close(a.getYaw(), b.getYaw(), 1e-12) && close(a.getPitch(), b.getPitch(), 1e-12));
  assert.ok(close(b.getYaw(), -0.88) && close(b.getPitch(), 0.88));

  a.look(0, -100000, 0.0022, false);
  assert.equal(a.getPitch(), PITCH_LIMIT, 'pitch stops at the limit');
  a.look(5000, 0, 0.0022, false);
  assert.ok(a.getYaw() > -Math.PI && a.getYaw() <= Math.PI, 'yaw stays wrapped');
});

test('sensitivity: the mouse setting scales mouse movement only — touch and pad deltas stand alone (CRITIQUE 10.1)', () => {
  // All mouse: scaled, as always.
  assert.deepEqual(weightedLook({ dx: 100, dy: 50, mouseDx: 100, mouseDy: 50 }, 2), [200, 100]);
  // No mouse in it (touch drag, right stick): the mouse setting does not touch it.
  assert.deepEqual(weightedLook({ dx: 100, dy: 50, mouseDx: 0, mouseDy: 0 }, 2), [100, 50]);
  // Mixed in one frame: only the mouse part is scaled.
  assert.deepEqual(weightedLook({ dx: 100, dy: -20, mouseDx: 40, mouseDy: -20 }, 2.5), [160, -50]);
  // At sensitivity 1 the tag changes nothing.
  assert.deepEqual(weightedLook({ dx: 100, dy: 50, mouseDx: 30, mouseDy: 50 }, 1), [100, 50]);
  // An untagged look (a stub input) is all mouse, as on main.
  assert.deepEqual(weightedLook({ dx: 100, dy: 50 }, 2), [200, 100]);

  // Through the aim: a pad's 100 counts at mouse sensitivity 2 turn the same as at 1, a mouse's turn twice as far.
  const scale = lookScale(1, 1, HIP, HIP, 0);
  const pad = createAim();
  const [pdx] = weightedLook({ dx: 100, dy: 0, mouseDx: 0, mouseDy: 0 }, 2);
  pad.look(pdx, 0, scale, false);
  assert.ok(close(pad.getYaw(), -0.22), 'the pad delta is not doubled by the mouse setting');
  const mouse = createAim();
  const [mdx] = weightedLook({ dx: 100, dy: 0, mouseDx: 100, mouseDy: 0 }, 2);
  mouse.look(mdx, 0, scale, false);
  assert.ok(close(mouse.getYaw(), -0.44), 'the mouse delta still is');
});

test('sensitivity: aiming keeps the picture moving at one speed across every zoom level', () => {
  // Screen distance per mouse count is proportional to scale / tan(fov / 2).
  const speed = (scale, fov) => scale / Math.tan((fov * Math.PI) / 360);
  const hip = speed(lookScale(1, 1, HIP, HIP, 0), HIP);
  for (const def of WEAPON_LIST) {
    const fov = adsFov(HIP, def, 1);
    assert.ok(close(speed(lookScale(1, 1, HIP, fov, 1), fov), hip, 1e-12), `${def.id} at ${def.adsZoom}x moves the picture like the hip`);
    assert.ok(close(speed(lookScale(1, 0.6, HIP, fov, 1), fov), hip * 0.6, 1e-12), `${def.id}: the ADS multiplier scales that speed, nothing else`);
    // Half way into the aim the factor is the contract's lerp.
    const mid = adsFov(HIP, def, 0.5);
    const k = 1 + (Math.tan((mid * Math.PI) / 360) / Math.tan((HIP * Math.PI) / 360) * 0.8 - 1) * 0.5;
    assert.ok(close(lookScale(1.5, 0.8, HIP, mid, 0.5), 0.0022 * 1.5 * k, 1e-12));
  }
  const scoped = adsFov(HIP, WEAPONS.longbow, 1);
  assert.ok(lookScale(1, 1, HIP, scoped, 1) < 0.0022 / 7, 'an 8x scope turns the view more than seven times slower');
});

test('through the lens the picture moves like the hip, times the ADS multiplier, at every zoom step', () => {
  const speed = (scale, fov) => scale / Math.tan((fov * Math.PI) / 360);
  const hip = speed(lookScale(1, 1, HIP, HIP, 0), HIP);
  for (const z of [4, 6, 8, 10]) {
    const fov = adsFov(HIP, WEAPONS.longbow, 1, z);
    assert.ok(close(speed(lookScale(1, 0.6, HIP, fov, 1), fov), hip * 0.6, 1e-12), `${z}x: the ADS multiplier scales the hip speed`);
    assert.ok(close(lookScale(1, 1, HIP, fov, 1), RAD_PER_COUNT / z, 1e-15), `${z}x turns the view ${z} times slower than the hip`);
  }
});

// The gun's own steps are the Classic aim feel's (Steady gives the Longbow 3.3x / 7x: tests/netplay-aimfeel).
const classicFeel = () => 'classic';

test('zoom memory: every gun starts at its adsZoom; a step is kept per weapon and stops at the ends', () => {
  const zoom = createScopeZoom(classicFeel);
  for (const def of WEAPON_LIST) assert.equal(zoom.zoomFor(def), def.adsZoom, `${def.id} starts at today's zoom`);
  const longbow = WEAPONS.longbow;
  assert.equal(zoom.step(longbow, -1), true);
  assert.equal(zoom.zoomFor(longbow), 6);
  assert.equal(zoom.step(longbow, 1), true);
  assert.equal(zoom.step(longbow, 1), true);
  assert.equal(zoom.zoomFor(longbow), 10);
  assert.equal(zoom.step(longbow, 1), false, 'nothing changes at the end stop');
  assert.equal(zoom.zoomFor(longbow), 10);
  assert.equal(zoom.step(WEAPONS.kr7, 1), false, 'a gun without steps takes none');
  assert.equal(zoom.zoomFor(WEAPONS.kr7), WEAPONS.kr7.adsZoom);
  assert.equal(createScopeZoom(classicFeel).zoomFor(longbow), longbow.adsZoom, 'each memory is its own');
});

test('recoil: every shot kicks; a third lands at once and all of it within a few frames', () => {
  const def = WEAPONS.warden;
  const aim = createAim();
  aim.setAngles(0.5, 0.1);
  const kick = recoilKick({ pitch: 0, yaw: 0 }, def, 0, shotSeed(1, 7), 0, false);
  aim.kick(kick.pitch, kick.yaw);
  assert.ok(aim.getPitch() > 0.1 + kick.pitch * 0.3 && aim.getPitch() < 0.1 + kick.pitch * 0.4, 'felt on the frame of the shot');
  run(aim, def, 0.08, 240);
  assert.ok(close(aim.getPitch(), 0.1 + kick.pitch, kick.pitch * 0.03), 'fully applied 80 ms later');
  assert.ok(close(aim.getYaw(), 0.5 + kick.yaw, Math.abs(kick.yaw) * 0.03 + 1e-9));
  assert.ok(close(aim.getDebtPitch(), kick.pitch, kick.pitch * 0.03), 'and booked as recoverable');
});

test('recoil recovery: an uncompensated burst returns exactly to the original aim', () => {
  for (const def of [WEAPONS.kr7, WEAPONS.vesper, WEAPONS.bulwark]) {
    const aim = createAim();
    aim.setAngles(1.2, -0.05);
    const total = burst(aim, def, 8);
    assert.ok(total.pitch > 0.03, `${def.id} climbed`);
    assert.ok(close(aim.getPitch(), -0.05 + total.pitch, total.pitch * 0.15), 'no recovery between the rounds of automatic fire');
    run(aim, def, 3);
    assert.ok(close(aim.getPitch(), -0.05, 1e-6), `${def.id} pitch back on the original aim (${aim.getPitch()})`);
    assert.ok(close(aim.getYaw(), 1.2, 1e-6), `${def.id} yaw back on the original aim`);
    assert.equal(aim.isSettled(), true);
  }
});

test('recoil recovery: waits for the trigger to rest, never exceeds the weapon rate, eases out', () => {
  const def = WEAPONS.longbow;
  const aim = createAim();
  const kick = recoilKick({ pitch: 0, yaw: 0 }, def, 0, shotSeed(1, 3), 0, false);
  aim.kick(kick.pitch, kick.yaw);
  const delay = recoveryDelay(def.fireInterval);
  assert.ok(delay <= 0.12 + 1e-9, 'a bolt action recovers right after the shot, not a fire interval later');
  run(aim, def, delay - 0.02, 200);
  const peak = aim.getPitch();
  assert.ok(close(peak, kick.pitch, kick.pitch * 0.03), 'still at the top of the kick while the delay runs');
  let prev = peak;
  let maxStep = 0;
  const steps = [];
  for (let i = 0; i < 400; i++) {
    aim.update(0.005, def.recoil.recovery, delay);
    const step = prev - aim.getPitch();
    assert.ok(step >= -kick.pitch * 0.002, 'only ever toward the original aim (bar the last trace of the kick arriving)');
    maxStep = Math.max(maxStep, step);
    steps.push(step);
    prev = aim.getPitch();
  }
  assert.ok(maxStep <= def.recoil.recovery * 0.005 + 1e-9, 'never faster than recoil.recovery');
  assert.ok(maxStep > def.recoil.recovery * 0.005 * 0.8, 'and it does reach that rate');
  assert.ok(steps[6] < maxStep * 0.5, 'it starts gently');
  assert.ok(close(aim.getPitch(), 0, 1e-6));
});

test('recoil recovery: what the player pulled back is never recovered again', () => {
  const def = WEAPONS.kr7;
  // Perfect control: the mouse cancels the kick as it arrives.
  const a = createAim();
  let prevPitch = 0;
  const total = burst(a, def, 10, 120, () => {
    const climbed = a.getPitch() - prevPitch;
    if (climbed > 0) a.look(0, climbed / 0.0022, 0.0022, false);
    prevPitch = a.getPitch();
  });
  run(a, def, 0.05, 120, () => {
    const climbed = a.getPitch() - prevPitch;
    if (climbed > 0) a.look(0, climbed / 0.0022, 0.0022, false);
    prevPitch = a.getPitch();
  });
  const held = a.getPitch();
  assert.ok(Math.abs(held) < total.pitch * 0.05, 'the player held the muzzle on the target');
  let lowest = held;
  run(a, def, 2, 120, () => {
    lowest = Math.min(lowest, a.getPitch());
  });
  assert.ok(close(a.getPitch(), 0, 1e-6), `ends on the target (${a.getPitch()})`);
  assert.ok(lowest > -1e-6, 'and is never "recovered" below it');

  // Half control: only the other half comes back.
  const b = createAim();
  const tb = burst(b, def, 10);
  b.look(0, (tb.pitch * 0.5) / 0.0022, 0.0022, false);
  const afterPull = b.getPitch();
  run(b, def, 3);
  assert.ok(close(b.getPitch(), 0, tb.pitch * 0.02), `ends on the original aim (${b.getPitch()})`);
  assert.ok(b.getPitch() < afterPull);

  // Over-control: pulling further than the kick leaves the view where the player put it.
  const c = createAim();
  const tc = burst(c, def, 10);
  c.look(0, (tc.pitch * 1.5) / 0.0022, 0.0022, false);
  const below = c.getPitch();
  run(c, def, 3);
  assert.ok(close(c.getPitch(), below, 1e-9), 'never recovered past what the player pulled down');

  // Looking up during the burst is a new aim, not compensation: the kick still comes back.
  const d = createAim();
  const td = burst(d, def, 6);
  d.look(0, -0.1 / 0.0022, 0.0022, false);
  run(d, def, 3);
  assert.ok(close(d.getPitch(), 0.1, td.pitch * 0.02 + 1e-6), 'ends on the new aim');

  // Horizontal: motion against the drift settles it, motion with it does not.
  const e = createAim();
  e.kick(0, 0.02);
  run(e, def, 0.06, 240);
  e.look(0.02 / 0.0022, 0, 0.0022, false); // mouse right cancels a kick to the left
  const yaw = e.getYaw();
  run(e, def, 2);
  assert.ok(close(e.getYaw(), yaw, 1e-9));
});

test('recoil: frame-rate independent, bounded by the pitch limit, cleared by setAngles', () => {
  const def = WEAPONS.kr7;
  const ends = [30, 60, 144, 240].map((fps) => {
    const aim = createAim();
    aim.setAngles(0.3, 0.2);
    burst(aim, def, 12, fps);
    const top = aim.getPitch();
    run(aim, def, 2.5, fps);
    return { top, pitch: aim.getPitch(), yaw: aim.getYaw() };
  });
  for (const e of ends) {
    assert.ok(close(e.pitch, 0.2, 1e-6) && close(e.yaw, 0.3, 1e-6), 'the same end at every frame rate');
    assert.ok(close(e.top, ends[1].top, 0.012), 'and about the same climb');
  }
  const aim = createAim();
  aim.setAngles(0, PITCH_LIMIT - 0.01);
  aim.kick(0.2, 0);
  run(aim, def, 0.05, 240);
  assert.equal(aim.getPitch(), PITCH_LIMIT);
  assert.ok(aim.getDebtPitch() <= 0.01 + 1e-9, 'only the kick that actually moved the view is returned');
  run(aim, def, 2);
  assert.ok(close(aim.getPitch(), PITCH_LIMIT - 0.01, 1e-6));
  aim.kick(0.1, 0.05);
  aim.setAngles(1, 0);
  run(aim, def, 1);
  assert.deepEqual([aim.getYaw(), aim.getPitch(), aim.isSettled()], [1, 0, true], 'a spawn carries no recoil over');
});

test('a gun without zoom steps is always at its adsZoom, whatever the direction or the zoom passed in', () => {
  const warden = WEAPONS.warden;
  for (const dir of [-1, 0, 1, NaN]) assert.equal(nextZoomStep(warden, 99, dir), warden.adsZoom, `dir ${dir}`);
});

test('a zoom step with no direction (0, NaN, Infinity, undefined) keeps the current zoom and reports no change', () => {
  const longbow = WEAPONS.longbow;
  for (const dir of [0, -0, NaN, Infinity, -Infinity, undefined]) {
    assert.equal(nextZoomStep(longbow, 6, dir), 6, `nextZoomStep dir ${dir}`);
    const zoom = createScopeZoom(classicFeel);
    zoom.step(longbow, -1);
    assert.equal(zoom.step(longbow, dir), false, `step dir ${dir} reports no change`);
    assert.equal(zoom.zoomFor(longbow), 6, `step dir ${dir} keeps the chosen step, never resets to adsZoom`);
  }
});

test('at the default step every weapon aims exactly as before the zoom steps (world FOV, aim FOV, look scale)', () => {
  const zoom = createScopeZoom(classicFeel);
  for (const def of WEAPON_LIST) {
    for (const ads of [0, 0.5, 1]) {
      const old = adsFov(HIP, def, ads);
      const now = adsFov(HIP, def, ads, zoom.zoomFor(def));
      assert.equal(now, old, `${def.id} fov at ads ${ads}`);
      assert.equal(lookScale(1, 0.8, HIP, now, ads), lookScale(1, 0.8, HIP, old, ads), `${def.id} look scale at ads ${ads}`);
    }
  }
});
