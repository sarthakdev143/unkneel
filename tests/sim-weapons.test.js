// Weapon state machine of CONTRACT 5.3: fire modes and sub-tick fire rate,
// magazines and both reload types, the sprint-out and shell-interrupt buffers,
// ADS, switching, bloom and seeded spread, melee, grenades.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepPlayer, createPlayerState, resetForSpawn, createSimOut, resetSimOut, createInputCmd, clonePlayerState, copyPlayerState } from '../shared/sim/playerSim.js';
import { stepWeapons, currentSpread, canFire, reloadProgress, isMeleeSwinging } from '../shared/sim/weaponSim.js';
import { createProjectile, createProjectileOut, launchProjectile, stepProjectile } from '../shared/sim/projectiles.js';
import { createWorld } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { BUTTON, DT, MOVE, RELOAD, EQUIP_PHASE, EQUIP_KIND, FIRE_BUFFER, THROW_WINDUP, THROW_RECOVER, PROJECTILE_RADIUS, RAY } from '../shared/constants.js';
import { WEAPONS, WEAPON_LIST, MELEE, EQUIPMENT } from '../shared/weapons.js';
import { shotSeed, computeSpread, spreadDirection, throwVelocity, throwOrigin } from '../shared/ballistics.js';
import { eyeHeight } from '../shared/pose.js';
import { mulberry32 } from '../shared/math.js';
import { simStatus } from '../shared/simStatus.js';

const st = simStatus();
const skip = st.all ? false : `placeholder sim: ${st.placeholders.join(', ')}`;

const { FORWARD, CROUCH, SPRINT, FIRE, ADS, MELEE: MELEE_BTN, LETHAL, TACTICAL, JUMP } = BUTTON;
const RELOAD_BTN = BUTTON.RELOAD;
const EAST = -Math.PI / 2;
/** Ticks a timer of `seconds` takes (0.3 s = 18 ticks, 0.14 s = 9 ticks). */
const ticks = (seconds) => Math.ceil(seconds / DT - 1e-6);

let cachedWorld = null;
function yard() {
  if (cachedWorld) return cachedWorld;
  const b = new MapBuilder({ id: 'simtest', name: 'Sim Test' });
  b.bounds([-200, -0.5, -40], [200, 30, 40]);
  b.ground('concrete');
  b.wall([20, 10], [20, 30], { height: 3, thickness: 0.2 }); // inner face at x = 19.9, for the grenade test
  cachedWorld = createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
  return cachedWorld;
}

const FLAGS = ['fired', 'dryFire', 'cycleStart', 'reloadStart', 'reloadInsert', 'reloadEnd', 'reloadCancel', 'switchStart', 'switchEnd', 'adsIn', 'adsOut', 'meleeStart', 'meleeStrike', 'thrown', 'jumped', 'landed', 'slideStart', 'slideEnd'];

/**
 * A spawned player whose weapon is already up (unless `drawn` is false), plus
 * a stepper that records which actions happened on which tick.
 */
function actor(primary = 'kr7', { secondary = 'p9', tactical = 'flash', drawn = true, x = 0, z = 0, yaw = EAST, id = 7 } = {}) {
  const world = yard();
  const state = resetForSpawn(createPlayerState(id), x, 0, z, yaw, { primary, secondary, tactical });
  state.prevButtons = 0;
  state.spawnProt = 0;
  const out = createSimOut();
  const cmd = createInputCmd();
  cmd.yaw = yaw;
  const a = {
    world,
    state,
    out,
    cmd,
    tick: 0,
    /** Every [tick, flag] seen so far. */
    log: [],
    /** @param {number} buttons @param {number} [n] @param {(out: any, state: any, tick: number) => void} [each] */
    step(buttons, n = 1, each) {
      for (let i = 0; i < n; i++) {
        cmd.seq = ++a.tick;
        cmd.buttons = buttons;
        stepPlayer(state, cmd, world, DT, resetSimOut(out));
        for (const f of FLAGS) if (out[f]) a.log.push([a.tick, f]);
        if (out.equipStart) a.log.push([a.tick, `equipStart${out.equipStart}`]);
        if (each) each(out, state, a.tick);
      }
      return out;
    },
    /** Ticks on which `flag` was set, relative to `since`. */
    when(flag, since = 0) {
      return a.log.filter((e) => e[1] === flag && e[0] > since).map((e) => e[0] - since);
    },
    count(flag, since = 0) {
      return a.when(flag, since).length;
    },
  };
  if (drawn) {
    a.step(0, ticks(WEAPONS[primary].drawTime));
    assert.deepEqual(a.log, [[a.tick, 'switchEnd']], 'the spawn draw ends with switchEnd and nothing else');
    assert.ok(canFire(state));
  }
  return a;
}

// ---------------------------------------------------------- fire rate -----
test('fire rate: every weapon holds its rpm over 10 s to well under 1 %, on an exact sub-tick grid', { skip }, () => {
  for (const def of WEAPON_LIST) {
    const a = actor(def.id);
    const shots = [];
    const start = a.tick;
    for (let i = 0; i < 600; i++) {
      a.state.ammo[0] = def.magSize; // bottomless magazine: this test is about cadence only
      // Automatic: trigger held. Everything else: hammer the trigger every other tick.
      const buttons = def.fireMode === 'auto' ? FIRE : i % 2 === 0 ? FIRE : 0;
      a.step(buttons);
      if (a.out.fired) {
        const shot = a.out.shot;
        assert.ok(shot.subTick >= 0 && shot.subTick <= DT, `${def.id}: subTick ${shot.subTick}`);
        shots.push({ tick: a.tick - start, at: (a.tick - start) * DT + (DT - shot.subTick) });
      }
    }
    const expected = (def.rpm / 60) * 10;
    assert.ok(Math.abs(shots.length - expected) <= Math.max(1, expected * 0.01), `${def.id}: ${shots.length} shots in 10 s, rpm says ${expected}`);
    // Sim ticks: gaps are the interval rounded down or up, and the measured rate is within 1 %.
    const perTick = def.fireInterval / DT;
    for (let k = 2; k < shots.length; k++) {
      const gap = shots[k].tick - shots[k - 1].tick;
      assert.ok(gap === Math.floor(perTick + 1e-9) || gap === Math.ceil(perTick - 1e-9), `${def.id}: gap of ${gap} ticks, interval is ${perTick}`);
    }
    const first = shots[1];
    const last = shots[shots.length - 1];
    const rpm = ((shots.length - 2) / ((last.tick - first.tick) * DT)) * 60;
    assert.ok(Math.abs(rpm - def.rpm) / def.rpm < 0.01, `${def.id}: measured ${rpm} rpm by ticks, wanted ${def.rpm}`);
    // Presentation times (tick + DT - subTick): every shot exactly one fireInterval after the previous.
    assert.equal(shots[0].at, shots[0].tick * DT, 'the first shot after a pause is presented at once');
    for (let k = 1; k < shots.length; k++) {
      assert.ok(Math.abs(shots[k].at - shots[k - 1].at - def.fireInterval) < 1e-9, `${def.id}: shot ${k} is ${shots[k].at - shots[k - 1].at} s after the previous, interval ${def.fireInterval}`);
    }
    const exact = ((shots.length - 1) / (shots[shots.length - 1].at - shots[0].at)) * 60;
    assert.ok(Math.abs(exact - def.rpm) < 1e-6, `${def.id}: ${exact} rpm on the presentation grid`);
  }
});

test('fire modes: auto repeats while held, semi / bolt / pump fire once per press', { skip }, () => {
  for (const def of WEAPON_LIST) {
    const a = actor(def.id);
    a.step(FIRE, 120);
    const held = a.count('fired');
    if (def.fireMode === 'auto') {
      // Shot j is due j intervals after the first and fires in the tick that contains that instant.
      assert.equal(held, Math.min(def.magSize, 1 + Math.floor((120 * DT) / def.fireInterval + 1e-9)), `${def.id}: shots in 2 s of holding`);
    } else {
      assert.equal(held, 1, `${def.id}: holding the trigger fires once`);
      assert.deepEqual(a.when('fired', ticks(def.drawTime)), [1], 'on the press itself');
    }
    // Slow, deliberate taps: one shot each.
    const b = actor(def.id);
    const gap = ticks(Math.max(def.fireInterval, def.cycleDelay + def.cycleTime)) + 2;
    for (let i = 0; i < 4; i++) {
      b.step(FIRE, 2);
      b.step(0, gap);
    }
    assert.equal(b.count('fired'), 4, `${def.id}: four taps, four shots`);
    assert.equal(b.state.ammo[0], def.magSize - 4);
  }
});

test('a trigger tap is never lost: it is buffered for 0.1 s on every fire mode', { skip }, () => {
  for (const id of ['kr7', 'warden', 'p9', 'bulwark']) {
    const def = WEAPONS[id];
    const a = actor(id);
    a.step(FIRE, 1);
    assert.ok(a.out.fired);
    const first = a.tick;
    // Tap again right away, one tick long, while the weapon is still cycling.
    a.step(0, 1);
    a.step(FIRE, 1);
    assert.ok(!a.out.fired && a.state.fireBuffer === FIRE_BUFFER, `${id}: the early tap is buffered`);
    a.step(0, 30);
    const fired = a.when('fired', first);
    assert.equal(fired.length, def.fireInterval - 2 * DT <= FIRE_BUFFER + 1e-9 ? 1 : 0, `${id}: buffered tap fires iff the weapon is ready within the buffer`);
    if (fired.length) assert.ok(Math.abs(fired[0] - def.fireInterval / DT) <= 1, `${id}: at the first possible tick (${fired[0]})`);
    assert.equal(a.state.fireBuffer, 0);
  }
  // A press during a magazine reload (rounds not in yet) lapses: no shot when the reload ends.
  const a = actor('kr7');
  a.step(FIRE, 20);
  a.step(RELOAD_BTN, 1);
  a.step(0, 10);
  a.step(FIRE, 1);
  assert.equal(a.state.fireBuffer, FIRE_BUFFER);
  const before = a.count('fired');
  a.step(0, 200);
  assert.equal(a.count('fired'), before, 'the buffer ran out long before the reload finished');
  assert.equal(a.state.reloadPhase, RELOAD.NONE);
  assert.equal(a.state.ammo[0], WEAPONS.kr7.magSize);
});

test('bolt and pump actions: the cycle starts after cycleDelay and blocks the next shot', { skip }, () => {
  for (const id of ['longbow', 'hammer']) {
    const def = WEAPONS[id];
    const a = actor(id);
    a.step(FIRE, 1);
    const shotAt = a.tick;
    assert.ok(a.out.fired && Math.abs(a.state.cycleTimer - (def.cycleDelay + def.cycleTime)) < 1e-12);
    // Hammering the trigger does nothing until both the cycle and the fire interval are over.
    for (let i = 0; i < 200; i++) a.step(i % 2 ? FIRE : 0);
    assert.deepEqual(a.when('cycleStart', shotAt).slice(0, 1), [ticks(def.cycleDelay)], `${id}: cycleStart ${def.cycleDelay} s after the shot`);
    const next = a.when('fired', shotAt)[0];
    const ready = Math.max(def.fireInterval, def.cycleDelay + def.cycleTime) / DT;
    assert.ok(next >= ready - 1 - 1e-9 && next <= ready + 2, `${id}: next shot after ${next} ticks, ready after ${ready}`);
    assert.equal(a.count('cycleStart'), a.count('fired'), 'one cycle per shot');
    // The last round does not cycle (the reload from empty includes it).
    const b = actor(id);
    b.state.ammo[0] = 1;
    b.step(FIRE, 1);
    assert.ok(b.out.fired && b.state.cycleTimer === 0);
    b.step(0, 60);
    assert.equal(b.count('cycleStart'), 0);
    assert.notEqual(b.state.reloadPhase, RELOAD.NONE, 'and the reload starts on its own');
  }
  // Auto and semi weapons never cycle.
  const a = actor('kr7');
  a.step(FIRE, 60);
  assert.equal(a.count('cycleStart'), 0);
});

// ------------------------------------------------------------- reloads ----
test('magazine reload: timings, accounting, empty variant, partial reserve, refusals', { skip }, () => {
  for (const def of WEAPON_LIST.filter((w) => w.reloadType === 'mag')) {
    // Tactical reload after 3 shots.
    const a = actor(def.id);
    for (let i = 0; i < 3; i++) {
      a.step(FIRE, 1);
      a.step(0, ticks(Math.max(def.fireInterval, def.cycleDelay + def.cycleTime)) + 1);
    }
    assert.equal(a.state.ammo[0], def.magSize - 3);
    a.step(RELOAD_BTN, 1);
    const t0 = a.tick;
    assert.ok(a.out.reloadStart && a.state.reloadPhase === RELOAD.MAG && !a.state.reloadEmpty && a.state.reloadTimer === 0);
    let lastProgress = 0;
    a.step(0, ticks(def.reloadTime) + 5, (out, s) => {
      const p = reloadProgress(s);
      if (s.reloadPhase !== RELOAD.NONE) {
        assert.ok(p >= lastProgress && p <= 1);
        lastProgress = p;
        assert.ok(!canFire(s));
      }
    });
    assert.deepEqual(a.when('reloadInsert', t0), [ticks(def.reloadAmmoAt)], `${def.id}: rounds in at reloadAmmoAt`);
    assert.deepEqual(a.when('reloadEnd', t0), [ticks(def.reloadTime)], `${def.id}: done at reloadTime`);
    assert.deepEqual([a.state.ammo[0], a.state.reserve[0]], [def.magSize, def.reserve - 3]);
    assert.equal(a.count('reloadCancel'), 0);
    assert.equal(reloadProgress(a.state), 0);
    // Full magazine: RELOAD does nothing.
    a.step(RELOAD_BTN, 1);
    assert.ok(!a.out.reloadStart && a.state.reloadPhase === RELOAD.NONE);

    // Empty: nothing while FIRE stays held (auto) / on the release, then the longer empty timings.
    const b = actor(def.id);
    b.state.ammo[0] = 1;
    b.step(FIRE, 1);
    assert.ok(b.out.fired && b.state.ammo[0] === 0);
    b.step(FIRE, 20);
    assert.equal(b.state.reloadPhase, RELOAD.NONE, `${def.id}: no auto reload while the trigger is held`);
    assert.equal(b.count('dryFire'), 0, 'holding is not a new pull');
    b.step(0, 1);
    const t1 = b.tick;
    assert.ok(b.out.reloadStart && b.state.reloadEmpty, `${def.id}: releasing the trigger on an empty magazine reloads`);
    b.step(0, ticks(def.reloadEmptyTime) + 5);
    assert.deepEqual(b.when('reloadInsert', t1), [ticks(def.reloadEmptyAmmoAt)]);
    assert.deepEqual(b.when('reloadEnd', t1), [ticks(def.reloadEmptyTime)]);
    assert.deepEqual([b.state.ammo[0], b.state.reserve[0]], [def.magSize, def.reserve - def.magSize + 1 - 1]);

    // A fresh pull on an empty magazine: click + reload in the same tick.
    const c = actor(def.id);
    c.state.ammo[0] = 0;
    c.step(FIRE, 1);
    assert.ok(c.out.dryFire && c.out.reloadStart && !c.out.fired && c.state.fireBuffer === 0, `${def.id}: dry fire starts the reload`);
    // Partial reserve.
    const d = actor(def.id);
    d.state.ammo[0] = 1;
    d.state.reserve[0] = 2;
    d.step(RELOAD_BTN, 1);
    d.step(0, ticks(def.reloadTime));
    assert.deepEqual([d.state.ammo[0], d.state.reserve[0]], [3, 0]);
    // No reserve at all: only clicks, on every pull.
    d.state.ammo[0] = 0;
    for (let i = 0; i < 3; i++) {
      d.step(FIRE, 1);
      assert.ok(d.out.dryFire && !d.out.reloadStart && !d.out.fired);
      d.step(0, 3);
    }
    d.step(RELOAD_BTN, 1);
    assert.equal(d.state.reloadPhase, RELOAD.NONE);
  }
});

test('magazine reload: cancel loses nothing, a pull after the insert ends it and fires at once', { skip }, () => {
  const def = WEAPONS.kr7;
  // Switch away before the rounds are in: magazine untouched.
  const a = actor('kr7');
  a.state.ammo[0] = 7;
  a.step(RELOAD_BTN, 1);
  a.step(0, ticks(def.reloadAmmoAt) - 2);
  assert.equal(a.state.reloadInserted, false);
  a.cmd.slot = 1;
  a.step(0, 1);
  assert.ok(a.out.reloadCancel && a.out.switchStart && a.state.reloadPhase === RELOAD.NONE && a.state.reloadTimer === 0);
  assert.deepEqual([a.state.ammo[0], a.state.reserve[0]], [7, def.reserve]);
  assert.equal(a.count('reloadInsert') + a.count('reloadEnd'), 0);
  // Switch away after: the rounds stay in.
  const b = actor('kr7');
  b.state.ammo[0] = 7;
  b.step(RELOAD_BTN, 1);
  b.step(0, ticks(def.reloadAmmoAt));
  assert.ok(b.out.reloadInsert && b.state.reloadInserted && b.state.reloadPhase === RELOAD.MAG);
  b.cmd.slot = 1;
  b.step(0, 1);
  assert.ok(b.out.reloadCancel);
  assert.deepEqual([b.state.ammo[0], b.state.reserve[0]], [def.magSize, def.reserve - (def.magSize - 7)]);
  // Pull the trigger after the insert: reloadEnd and the shot on the same tick.
  const c = actor('kr7');
  c.state.ammo[0] = 7;
  c.step(RELOAD_BTN, 1);
  c.step(0, ticks(def.reloadAmmoAt) + 3);
  c.step(FIRE, 1);
  assert.ok(c.out.reloadEnd && c.out.fired && c.state.reloadPhase === RELOAD.NONE);
  assert.equal(c.state.ammo[0], def.magSize - 1);
  // Pull it before the insert: the reload carries on.
  const d = actor('kr7');
  d.state.ammo[0] = 7;
  d.step(RELOAD_BTN, 1);
  d.step(FIRE, 5);
  assert.ok(d.state.reloadPhase === RELOAD.MAG && d.count('fired') === 0 && d.count('reloadCancel') === 0);
  // No aiming and no sprinting while reloading.
  d.step(ADS | FORWARD | SPRINT, 10, (out, s) => assert.ok(!s.aiming && s.adsProgress === 0 && !s.sprinting));
  // Melee and grenades abort it too.
  for (const button of [MELEE_BTN, LETHAL, TACTICAL]) {
    const e = actor('kr7');
    e.state.ammo[0] = 7;
    e.step(RELOAD_BTN, 1);
    e.step(0, 5);
    e.step(button, 1);
    assert.ok(e.out.reloadCancel && e.state.reloadPhase === RELOAD.NONE && e.state.ammo[0] === 7, `button ${button} aborts the reload`);
  }
});

test('shell reload: one shell per cycle, start and end phases, empty variant', { skip }, () => {
  const def = WEAPONS.hammer;
  const a = actor('hammer');
  a.state.ammo[0] = 3;
  a.step(RELOAD_BTN, 1);
  const t0 = a.tick;
  assert.ok(a.out.reloadStart && a.state.reloadPhase === RELOAD.SHELL_START && !a.state.reloadEmpty);
  const ammoLog = [];
  const phases = new Set();
  a.step(0, 220, (out, s) => {
    phases.add(s.reloadPhase);
    if (out.reloadInsert) ammoLog.push(s.ammo[0]);
    if (s.reloadPhase === RELOAD.SHELL_LOOP) assert.ok(Math.abs(reloadProgress(s) - s.ammo[0] / def.magSize) < 1e-12);
  });
  const start = ticks(def.reloadStartTime);
  const loop = ticks(def.shellTime);
  const at = ticks(def.shellAmmoAt);
  assert.deepEqual(ammoLog, [4, 5, 6], 'one shell at a time');
  assert.deepEqual(a.when('reloadInsert', t0), [start + at, start + loop + at, start + 2 * loop + at]);
  assert.deepEqual(a.when('reloadEnd', t0), [start + 3 * loop + ticks(def.reloadEndTime)]);
  assert.deepEqual([...phases].sort(), [RELOAD.NONE, RELOAD.SHELL_START, RELOAD.SHELL_LOOP, RELOAD.SHELL_END]);
  assert.deepEqual([a.state.ammo[0], a.state.reserve[0]], [6, def.reserve - 3]);
  assert.equal(a.count('reloadCancel'), 0);
  // From empty: the same loop, then the longer end (it includes the pump).
  const b = actor('hammer');
  b.state.ammo[0] = 0;
  b.state.reserve[0] = 2;
  b.step(0, 1);
  const t1 = b.tick;
  assert.ok(b.out.reloadStart && b.state.reloadEmpty, 'an empty shotgun reloads by itself');
  b.step(0, 200);
  assert.deepEqual(b.when('reloadInsert', t1), [start + at, start + loop + at], 'stops when the reserve is gone');
  assert.deepEqual(b.when('reloadEnd', t1), [start + 2 * loop + ticks(def.reloadEndEmptyTime)]);
  assert.deepEqual([b.state.ammo[0], b.state.reserve[0]], [2, 0]);
});

test('shell reload interrupted by one trigger press: exactly one shot when SHELL_END finishes', { skip }, () => {
  const def = WEAPONS.hammer;
  const start = ticks(def.reloadStartTime);
  const loop = ticks(def.shellTime);
  for (const empty of [false, true]) {
    for (const [name, delay] of [['mid-loop after one shell', start + loop + 5], ['on the insert tick', start + ticks(def.shellAmmoAt) - 1], ['late in the second loop', start + 2 * loop - 2]]) {
      const a = actor('hammer');
      a.state.ammo[0] = empty ? 0 : 2;
      a.step(empty ? 0 : RELOAD_BTN, 1);
      assert.ok(a.out.reloadStart && a.state.reloadEmpty === empty);
      a.step(0, delay);
      assert.equal(a.state.reloadPhase, RELOAD.SHELL_LOOP, name);
      const ammoBefore = a.state.ammo[0];
      a.step(FIRE, 1); // a single one-tick press
      const t = a.tick;
      const ammo = a.state.ammo[0];
      assert.ok(ammo >= 1 && ammo - ammoBefore <= 1);
      assert.ok(a.out.reloadCancel && a.state.reloadPhase === RELOAD.SHELL_END && !a.out.fired, `${name}: jumps to SHELL_END`);
      assert.equal(a.state.fireBuffer, FIRE_BUFFER);
      const endTime = empty ? def.reloadEndEmptyTime : def.reloadEndTime;
      a.step(0, ticks(endTime), (out, s) => {
        if (s.reloadPhase === RELOAD.SHELL_END) assert.equal(s.fireBuffer, FIRE_BUFFER, 'the buffer is frozen during SHELL_END');
      });
      assert.ok(a.out.reloadEnd && a.out.fired, `${name} (empty ${empty}): SHELL_END lasts ${endTime} s and ends in the shot`);
      assert.equal(a.state.ammo[0], ammo - 1);
      assert.equal(a.count('reloadInsert', t), 0, 'no more shells went in');
      assert.equal(a.state.fireBuffer, 0);
      // Nothing else comes out of that one press.
      a.step(0, 20);
      assert.deepEqual(a.when('fired', t), [ticks(endTime)], `${name} (empty ${empty}): exactly one shot`);
      assert.deepEqual(a.when('reloadEnd', t), [ticks(endTime)]);
    }
  }
  // A press in SHELL_START with shells in the tube also goes straight to SHELL_END.
  const a = actor('hammer');
  a.state.ammo[0] = 2;
  a.step(RELOAD_BTN, 1);
  a.step(0, 3);
  a.step(FIRE, 1);
  assert.ok(a.out.reloadCancel && a.state.reloadPhase === RELOAD.SHELL_END);
  // With nothing in the tube yet the press cannot interrupt (and is not buffered): the reload goes on.
  const b = actor('hammer');
  b.state.ammo[0] = 0;
  b.step(0, 1);
  b.step(0, 3);
  b.step(FIRE, 1);
  assert.ok(!b.out.reloadCancel && !b.out.dryFire && b.state.reloadPhase === RELOAD.SHELL_START && b.state.fireBuffer === 0);
  b.step(0, 400);
  assert.equal(b.state.ammo[0], def.magSize);
  assert.equal(b.count('fired'), 0);
});

// ------------------------------------------------------- sprint-out -------
test('one FIRE tap while sprinting: exactly one shot sprintOutTime later, then the sprint resumes (all 8 weapons)', { skip }, () => {
  for (const def of WEAPON_LIST) {
    const a = actor(def.id);
    a.step(FORWARD | SPRINT, 40, (out, s, t) => {
      if (t > a.tick - 20) assert.ok(s.sprinting);
    });
    assert.equal(a.state.sprintOutTimer, def.sprintOutTime);
    assert.ok(!canFire(a.state));
    a.step(FORWARD | SPRINT | FIRE, 1); // the tap
    const tap = a.tick;
    assert.ok(!a.out.fired && !a.state.sprinting && a.state.fireBuffer === FIRE_BUFFER, `${def.id}: the tap leaves the sprint and is buffered`);
    const n = ticks(def.sprintOutTime);
    a.step(FORWARD | SPRINT, 90, (out, s, t) => {
      // Out of the sprint until the buffered shot has been released, sprinting again right after.
      if (t - tap < n - 1) assert.ok(!s.sprinting && !out.fired, `${def.id}: tick ${t - tap} waits`);
      if (t - tap >= n) assert.ok(s.sprinting, `${def.id}: sprinting again at tick ${t - tap}`);
    });
    // The last sprinting tick was tap - 1, so the shot comes sprintOutTime (n ticks) after it.
    assert.deepEqual(a.when('fired', tap), [n - 1], `${def.id}: one shot, ${def.sprintOutTime} s after the sprint ended`);
    assert.equal(a.state.ammo[0], def.magSize - 1);
    assert.ok(a.state.sprinting && a.state.fireBuffer === 0);
  }
  // Holding FIRE out of a sprint: first shot at the same moment, automatic fire continues.
  const a = actor('vesper');
  a.step(FORWARD | SPRINT, 40);
  const t = a.tick;
  a.step(FORWARD | SPRINT | FIRE, 40);
  const fired = a.when('fired', t);
  assert.equal(fired[0], ticks(WEAPONS.vesper.sprintOutTime));
  assert.ok(fired.length > 5);
});

// -------------------------------------------------------------- ADS -------
test('ADS: takes adsTime each way, tightens the spread, and adsIn / adsOut always pair', { skip }, () => {
  for (const def of WEAPON_LIST) {
    const a = actor(def.id);
    const hip = currentSpread(a.state);
    const n = ticks(def.adsTime);
    a.step(ADS, 1);
    assert.ok(a.out.adsIn && a.state.aiming && Math.abs(a.state.adsProgress - DT / def.adsTime) < 1e-12);
    a.step(ADS, n - 2);
    assert.ok(a.state.adsProgress < 1);
    a.step(ADS, 1);
    assert.equal(a.state.adsProgress, 1, `${def.id}: fully aimed after ${def.adsTime} s`);
    assert.ok(currentSpread(a.state) < hip, `${def.id}: aiming tightens the cone`);
    assert.ok(Math.abs(currentSpread(a.state) - (def.adsSpread + def.pelletSpread * 0.85)) < 1e-12);
    a.step(0, 1);
    assert.ok(a.out.adsOut && !a.state.aiming);
    a.step(0, n - 1);
    assert.equal(a.state.adsProgress, 0);
    assert.deepEqual([a.count('adsIn'), a.count('adsOut')], [1, 1]);
  }
  // Refused while sprinting is impossible by rule (ADS ends the sprint); refused while switching, swinging, throwing.
  const a = actor('kr7');
  a.cmd.slot = 1;
  a.step(ADS, 5, (out, s) => assert.ok(!s.aiming && s.adsProgress === 0));
  a.step(ADS, 60);
  assert.ok(a.state.aiming && a.state.slot === 1, 'aims as soon as the new weapon is up');
  a.step(ADS | MELEE_BTN, 1);
  assert.ok(a.out.adsOut && a.out.meleeStart && !a.state.aiming, 'a knife swing drops the aim');
  a.step(ADS, ticks(MELEE.swingTime) - 1, (out, s) => assert.ok(!s.aiming));
  a.step(ADS, 1);
  assert.ok(a.out.adsIn, 'and it comes back when the swing is over');
  // Random abuse: the two events strictly alternate and follow state.aiming.
  for (const id of ['kr7', 'hammer', 'longbow']) {
    const b = actor(id);
    const rng = mulberry32(id.length * 977);
    let aiming = false;
    let buttons = 0;
    for (let i = 0; i < 20000; i++) {
      if (rng() < 0.08) {
        buttons = 0;
        for (const bit of [FORWARD, SPRINT, CROUCH, FIRE, ADS, ADS, RELOAD_BTN, MELEE_BTN, LETHAL, TACTICAL, JUMP]) if (rng() < 0.3) buttons |= bit;
        if (rng() < 0.2) b.cmd.slot = 1 - b.cmd.slot;
        if (rng() < 0.02) {
          b.state.reserve[0] = 90;
          b.state.lethalCount = 1;
          b.state.tacticalCount = 2;
        }
        b.cmd.yaw = rng() * 6 - 3; // run in circles: stay in the yard
      }
      b.step(buttons);
      assert.ok(!(b.out.adsIn && b.out.adsOut));
      if (b.out.adsIn) {
        assert.equal(aiming, false, `${id}: adsIn while already aiming (tick ${i})`);
        aiming = true;
      }
      if (b.out.adsOut) {
        assert.equal(aiming, true, `${id}: adsOut without adsIn (tick ${i})`);
        aiming = false;
      }
      assert.equal(b.state.aiming, aiming);
      if (!aiming) assert.ok(b.state.adsProgress < 1 || b.state.adsProgress === 0);
      if (b.state.sprinting || b.state.reloadPhase !== RELOAD.NONE || b.state.switchTimer > 0 || b.state.equipPhase !== EQUIP_PHASE.NONE || isMeleeSwinging(b.state)) {
        // (reload / equip that began this very tick are judged next tick)
        if (!b.out.reloadStart && !b.out.equipStart) assert.equal(aiming, false, `${id}: aiming in a state that forbids it (tick ${i})`);
      }
    }
    assert.ok(b.count('adsIn') > 100, `${id}: plenty of aim attempts (${b.count('adsIn')})`);
  }
});

// ---------------------------------------------------------- switching -----
test('weapon switch: holster then draw, exact timings, per-slot ammo, reload abort, no shots in between', { skip }, () => {
  for (const [primary, secondary] of [['kr7', 'p9'], ['bulwark', 'judge'], ['longbow', 'p9'], ['hammer', 'judge']]) {
    const from = WEAPONS[primary];
    const to = WEAPONS[secondary];
    const a = actor(primary, { secondary });
    a.step(FIRE, 1);
    assert.equal(a.state.bloom, from.bloomPerShot);
    a.step(ADS, 12);
    assert.ok(a.state.adsProgress > 0 && a.state.burstShots === 1);
    const ammo0 = a.state.ammo[0];
    a.cmd.slot = 1;
    a.step(FIRE | ADS, 1);
    const t = a.tick;
    assert.ok(a.out.switchStart && a.out.switchTo === 1 && a.state.nextSlot === 1 && a.state.slot === 0);
    assert.equal(a.state.switchTimer, from.holsterTime);
    const h = ticks(from.holsterTime);
    const d = ticks(to.drawTime);
    a.step(FIRE | ADS, h - 1, (out, s) => assert.ok(s.slot === 0 && s.nextSlot === 1 && !out.fired && !s.aiming));
    a.step(FIRE | ADS, 1);
    assert.ok(a.state.slot === 1 && a.state.nextSlot === -1, `${primary}: the holster takes ${from.holsterTime} s`);
    assert.equal(a.state.switchTimer, to.drawTime);
    assert.deepEqual([a.state.bloom, a.state.burstShots, a.state.adsProgress, a.state.cycleTimer, a.state.fireBuffer], [0, 0, 0, 0, 0]);
    a.step(FIRE | ADS, d - 1, (out, s) => assert.ok(!out.fired && !out.switchEnd && s.switchTimer > 0));
    a.step(FIRE | ADS, 1);
    assert.ok(a.out.switchEnd && a.state.switchTimer === 0, `${secondary}: the draw takes ${to.drawTime} s`);
    assert.deepEqual(a.when('switchEnd', t), [h + d]);
    // FIRE was held throughout: an automatic would fire now, a semi needs a new press (none was buffered).
    assert.equal(a.out.fired, to.fireMode === 'auto');
    assert.ok(a.out.adsIn, 'held ADS comes up with the new weapon');
    a.step(0, 1);
    a.step(FIRE, 1);
    assert.ok(a.out.fired && a.out.shot.weapon === secondary && a.out.shot.weaponIndex === to.index);
    assert.deepEqual([a.state.ammo[0], a.state.ammo[1]], [ammo0, to.magSize - 1], 'each slot keeps its own magazine');
    // Asking for the old weapon during the holster is ignored until the holster is done, then honoured at once.
    a.step(0, 30);
    a.cmd.slot = 0;
    a.step(0, 1);
    const t2 = a.tick;
    assert.ok(a.out.switchStart && a.out.switchTo === 0);
    a.cmd.slot = 1;
    a.step(0, ticks(to.holsterTime) - 1, (out) => assert.ok(!out.switchStart));
    a.step(0, 1);
    assert.ok(a.state.slot === 0 && a.out.switchStart && a.out.switchTo === 1, 'a holster cannot be cancelled; the new request starts when it ends');
    assert.equal(a.state.switchTimer, from.holsterTime, 'the interrupted draw is replaced by a holster');
    a.step(0, 200);
    assert.equal(a.state.slot, 1);
    assert.deepEqual(a.when('switchEnd', t2), [ticks(to.holsterTime) + ticks(from.holsterTime) + ticks(to.drawTime)], 'only the completed draw reports switchEnd');
  }
  // Bad slot numbers are ignored.
  const a = actor('kr7');
  for (const slot of [2, -1, 0.5, NaN]) {
    a.cmd.slot = slot;
    a.step(0, 3);
    assert.ok(a.state.slot === 0 && a.state.nextSlot === -1 && a.count('switchStart') === 0);
  }
  // Spawn: the primary is being drawn; nothing fires until it is up, then a held automatic opens up.
  const b = actor('bulwark', { drawn: false });
  assert.equal(b.state.switchTimer, WEAPONS.bulwark.drawTime);
  b.step(FIRE, ticks(WEAPONS.bulwark.drawTime) + 5);
  assert.deepEqual(b.when('switchEnd'), [ticks(WEAPONS.bulwark.drawTime)]);
  assert.equal(b.when('fired')[0], ticks(WEAPONS.bulwark.drawTime));
  assert.equal(b.count('switchStart'), 0);
});

// ------------------------------------------------- spread, bloom, seed ----
test('shots carry the cmd, the eye, a reproducible seed and exactly the spread shown on the crosshair', { skip }, () => {
  const a = actor('kr7', { id: 42 });
  a.cmd.pitch = -0.125;
  a.step(FORWARD, 20);
  const expectSpread = () => computeSpread(WEAPONS.kr7, a.state.adsProgress, Math.hypot(a.state.vx, a.state.vz) / (MOVE.WALK_SPEED * WEAPONS.kr7.mobility), a.state.onGround, a.state.crouched, a.state.bloom);
  const before = clonePlayerState(a.state);
  a.step(FORWARD | FIRE, 1);
  const shot = { ...a.out.shot };
  assert.ok(a.out.fired);
  assert.deepEqual([shot.weapon, shot.weaponIndex, shot.seq, shot.pellets, shot.burstIndex], ['kr7', WEAPONS.kr7.index, a.tick, 1, 0]);
  assert.equal(shot.seed, shotSeed(42, a.tick));
  assert.deepEqual([shot.yaw, shot.pitch], [EAST, -0.125]);
  assert.deepEqual([shot.ox, shot.oy, shot.oz], [a.state.x, a.state.y + eyeHeight(a.state.crouchT), a.state.z], 'from the eye, after this tick moved it');
  assert.equal(shot.subTick, DT, 'no delay for the first shot after a pause');
  // The spread is the one before this shot's bloom was added: moving, hip, no bloom.
  const s0 = computeSpread(WEAPONS.kr7, 0, 1, true, false, 0);
  assert.ok(Math.abs(shot.spread - s0) < 1e-12);
  assert.equal(a.state.bloom, WEAPONS.kr7.bloomPerShot);
  assert.ok(Math.abs(currentSpread(a.state) - expectSpread()) < 1e-15);
  assert.ok(currentSpread(a.state) > shot.spread, 'the next shot will be wider');
  // Same state, same cmd: the same shot, bit for bit. A different seq: a different seed.
  const again = copyPlayerState(createPlayerState(0), before);
  const out2 = createSimOut();
  stepPlayer(again, a.cmd, a.world, DT, resetSimOut(out2));
  assert.deepEqual(out2.shot, shot);
  copyPlayerState(again, before);
  stepPlayer(again, { ...a.cmd, seq: a.tick + 1 }, a.world, DT, resetSimOut(out2));
  assert.notEqual(out2.shot.seed, shot.seed);
  // Pellet directions come from (seed, pellet) alone: reproducible and inside the cone.
  const d1 = spreadDirection({ x: 0, y: 0, z: 0 }, shot.yaw, shot.pitch, shot.spread, shot.seed, 0);
  const d2 = spreadDirection({ x: 0, y: 0, z: 0 }, shot.yaw, shot.pitch, shot.spread, shot.seed, 0);
  assert.deepEqual(d1, d2);
  const aim = spreadDirection({ x: 0, y: 0, z: 0 }, shot.yaw, shot.pitch, 0, shot.seed, 0);
  assert.ok(Math.acos(Math.min(1, d1.x * aim.x + d1.y * aim.y + d1.z * aim.z)) <= shot.spread + 1e-9);
  // Bloom builds up to its cap under sustained fire and bleeds off afterwards; burstIndex counts and resets.
  const b = actor('kr7');
  const indices = [];
  b.step(FIRE, 120, (out, s) => {
    if (out.fired) indices.push(out.shot.burstIndex);
    assert.ok(s.bloom <= WEAPONS.kr7.bloomMax + 1e-15);
  });
  assert.deepEqual(indices, indices.map((_, i) => i));
  assert.ok(b.state.bloom > WEAPONS.kr7.bloomMax * 0.9);
  b.step(0, ticks(WEAPONS.kr7.recoil.resetTime) - 1);
  assert.ok(b.state.burstShots > 0);
  b.step(0, 1);
  assert.equal(b.state.burstShots, 0, 'the burst resets after resetTime without firing');
  b.step(0, ticks(WEAPONS.kr7.bloomMax / WEAPONS.kr7.bloomDecay));
  assert.equal(b.state.bloom, 0);
  b.state.ammo[0] = 5;
  b.step(FIRE, 1);
  assert.equal(b.out.shot.burstIndex, 0);
  // The shotgun: 8 pellets, one seed, 8 different directions; crouching and jumping change the cone.
  const c = actor('hammer');
  c.step(FIRE, 1);
  assert.equal(c.out.shot.pellets, 8);
  const dirs = new Set();
  for (let i = 0; i < 8; i++) {
    const d = spreadDirection({ x: 0, y: 0, z: 0 }, c.out.shot.yaw, c.out.shot.pitch, c.out.shot.spread, c.out.shot.seed, i);
    dirs.add(`${d.x.toFixed(6)},${d.y.toFixed(6)},${d.z.toFixed(6)}`);
  }
  assert.equal(dirs.size, 8);
  const d = actor('kr7');
  const standing = currentSpread(d.state);
  d.step(CROUCH, 15);
  assert.ok(currentSpread(d.state) < standing, 'crouching steadies the weapon');
  d.step(0, 15);
  d.step(JUMP, 1);
  d.step(0, 3);
  assert.ok(currentSpread(d.state) > standing + WEAPONS.kr7.airSpread * 0.99, 'airborne shots are wild');
});

// ---------------------------------------------------------------- melee ---
test('melee: strike after strikeDelay, hands busy for swingTime, cooldown, aborts a reload', { skip }, () => {
  const a = actor('kr7');
  a.state.ammo[0] = 10;
  a.step(RELOAD_BTN, 1);
  a.step(0, 3);
  a.step(MELEE_BTN, 1);
  const t = a.tick;
  assert.ok(a.out.meleeStart && a.out.reloadCancel && a.state.meleeTimer === MELEE.cooldown && isMeleeSwinging(a.state));
  // During the swing: no fire, no aim, no reload, no switch, no throw, no second swing.
  a.cmd.slot = 1;
  const swing = ticks(MELEE.swingTime);
  for (let i = 1; i < swing; i++) {
    a.step(i % 2 ? FIRE | ADS | RELOAD_BTN | LETHAL | TACTICAL : MELEE_BTN | ADS);
    assert.ok(isMeleeSwinging(a.state), `tick ${i}: still swinging`);
    assert.ok(!a.out.fired && !a.state.aiming && a.state.reloadPhase === RELOAD.NONE && a.state.nextSlot === -1 && a.state.equipPhase === EQUIP_PHASE.NONE && !a.out.meleeStart);
    assert.ok(!canFire(a.state));
  }
  assert.deepEqual(a.when('meleeStrike', t), [ticks(MELEE.strikeDelay)], 'the hit test comes strikeDelay after the start');
  a.cmd.slot = 0;
  a.step(0, 1);
  assert.ok(!isMeleeSwinging(a.state), `the swing lasts ${MELEE.swingTime} s`);
  // The hands are free again, but the knife is still cooling down.
  a.step(MELEE_BTN, 1);
  assert.ok(!a.out.meleeStart);
  a.step(0, ticks(MELEE.cooldown) - swing - 2);
  assert.ok(a.state.meleeTimer > 0);
  a.step(0, 1);
  assert.equal(a.state.meleeTimer, 0, `cooldown ${MELEE.cooldown} s`);
  a.step(MELEE_BTN, 1);
  assert.ok(a.out.meleeStart);
  assert.equal(a.count('meleeStart'), 2);
  a.step(0, 60);
  assert.equal(a.count('meleeStrike'), 2);
  // Not while holstering; allowed while the new weapon is still coming up.
  const b = actor('kr7');
  b.cmd.slot = 1;
  b.step(0, 2);
  b.step(MELEE_BTN, 1);
  assert.ok(!b.out.meleeStart);
  b.step(0, ticks(WEAPONS.kr7.holsterTime));
  assert.equal(b.state.slot, 1);
  b.step(MELEE_BTN, 1);
  assert.ok(b.out.meleeStart);
});

// ------------------------------------------------------------ grenades ----
test('tactical grenade: wind-up, release with the documented velocity, recovery, counts', { skip }, () => {
  for (const kind of ['flash', 'smoke']) {
    const eq = EQUIPMENT[kind];
    const a = actor('kr7', { tactical: kind });
    a.cmd.pitch = 0.2;
    a.step(FORWARD, 20);
    a.step(FORWARD | TACTICAL, 1);
    const t = a.tick;
    assert.equal(a.out.equipStart, EQUIP_KIND.TACTICAL);
    assert.deepEqual([a.state.equipPhase, a.state.equipKind, a.state.equipTimer], [EQUIP_PHASE.WINDUP, EQUIP_KIND.TACTICAL, 0]);
    let thrown = null;
    a.cmd.slot = 1;
    a.step(FORWARD | FIRE | ADS, ticks(THROW_WINDUP) + ticks(THROW_RECOVER) - 1, (out, s) => {
      if (out.thrown) thrown = { ...out.throwAction, state: clonePlayerState(s) };
      assert.ok(!out.fired && !s.aiming && s.nextSlot === -1 && !canFire(s), 'hands are busy for the whole throw');
    });
    assert.deepEqual(a.when('thrown', t), [ticks(THROW_WINDUP)], `${kind}: leaves the hand after THROW_WINDUP`);
    assert.equal(a.state.equipPhase, EQUIP_PHASE.RECOVER);
    a.cmd.slot = 0;
    a.step(FORWARD, 1);
    assert.deepEqual([a.state.equipPhase, a.state.equipKind, a.state.equipTimer, a.state.cookTimer], [EQUIP_PHASE.NONE, EQUIP_KIND.NONE, 0, 0]);
    assert.deepEqual([thrown.kind, thrown.fuse], [kind, eq.fuse]);
    const s = thrown.state;
    const v = throwVelocity({ x: 0, y: 0, z: 0 }, EAST, 0.2, eq, s.vx, s.vz);
    assert.deepEqual([thrown.vx, thrown.vy, thrown.vz], [v.x, v.y, v.z], 'aim + loft + inherited movement');
    assert.ok(thrown.vx > eq.throwSpeed * 0.9, 'thrown forward, with the walking speed on top');
    // From the hand: within a few centimetres of throwOrigin, and inside the thrower's own hull.
    const o = throwOrigin({ x: 0, y: 0, z: 0 }, s.x, s.y + eyeHeight(s.crouchT), s.z, EAST);
    assert.ok(Math.hypot(thrown.ox - o.x, thrown.oy - o.y, thrown.oz - o.z) < 0.12);
    assert.ok(Math.abs(thrown.ox - s.x) <= MOVE.HULL_HALF - PROJECTILE_RADIUS && Math.abs(thrown.oz - s.z) <= MOVE.HULL_HALF - PROJECTILE_RADIUS);
    assert.ok(thrown.oy > s.y + 1 && thrown.oy < s.y + MOVE.HULL_STAND - PROJECTILE_RADIUS);
    assert.equal(a.state.tacticalCount, eq.count - 1);
    // Second one, then none left.
    a.step(TACTICAL, 1);
    assert.ok(a.out.equipStart);
    a.step(0, 60);
    assert.equal(a.state.tacticalCount, 0);
    a.step(TACTICAL, 1);
    assert.ok(!a.out.equipStart && a.state.equipPhase === EQUIP_PHASE.NONE);
    assert.equal(a.count('thrown'), 2);
    assert.equal(a.state.lethalCount, 1, 'the frag is untouched');
  }
});

test('frag: cooking shortens the fuse, holding too long goes off in the hand', { skip }, () => {
  const eq = EQUIPMENT.frag;
  // Cook for one second, then let go.
  const a = actor('kr7');
  a.step(LETHAL, 1);
  assert.equal(a.out.equipStart, EQUIP_KIND.LETHAL);
  assert.deepEqual([a.state.equipPhase, a.state.equipKind, a.state.cookTimer], [EQUIP_PHASE.COOK, EQUIP_KIND.LETHAL, 0]);
  a.step(LETHAL, 60, (out, s) => assert.ok(s.equipPhase === EQUIP_PHASE.COOK && !out.thrown && !canFire(s)));
  assert.ok(Math.abs(a.state.cookTimer - 1) < 1e-9);
  a.step(0, 1);
  const release = a.tick;
  assert.equal(a.state.equipPhase, EQUIP_PHASE.WINDUP);
  let action = null;
  a.step(0, 40, (out) => {
    if (out.thrown) action = { ...out.throwAction };
  });
  assert.deepEqual(a.when('thrown', release), [ticks(THROW_WINDUP)]);
  const cooked = (61 + ticks(THROW_WINDUP)) * DT;
  assert.ok(Math.abs(action.fuse - (eq.fuse - cooked)) < 1e-9, `fuse ${action.fuse}: ${eq.fuse} minus ${cooked} s in the hand`);
  assert.equal(action.kind, 'frag');
  assert.deepEqual([a.state.lethalCount, a.state.tacticalCount], [0, EQUIPMENT.flash.count]);
  assert.equal(a.state.equipPhase, EQUIP_PHASE.NONE);
  a.step(LETHAL, 1);
  assert.equal(a.out.equipStart, 0, 'no second frag');
  // A quick tap is a plain throw with (almost) the full fuse.
  const b = actor('kr7');
  b.step(LETHAL, 1);
  b.step(0, 1);
  assert.equal(b.state.equipPhase, EQUIP_PHASE.WINDUP);
  let quick = null;
  b.step(0, 30, (out) => {
    if (out.thrown) quick = out.throwAction.fuse;
  });
  assert.ok(quick > eq.fuse - 0.25 && quick < eq.fuse);
  // Hold it for the whole fuse: it detonates at the eye, without velocity, the moment the fuse is up.
  const c = actor('kr7');
  c.step(LETHAL, 1);
  const t = c.tick;
  let boom = null;
  c.step(LETHAL, 250, (out, s) => {
    if (out.thrown) boom = { ...out.throwAction, eye: s.y + eyeHeight(s.crouchT) };
  });
  assert.deepEqual(c.when('thrown', t), [ticks(eq.fuse)]);
  assert.deepEqual([boom.fuse, boom.vx, boom.vy, boom.vz], [0, 0, 0, 0]);
  assert.deepEqual([boom.ox, boom.oy, boom.oz], [c.state.x, boom.eye, c.state.z]);
  assert.equal(c.state.lethalCount, 0);
  assert.equal(c.state.equipPhase, EQUIP_PHASE.NONE, 'and the hands recover');
  // Released a moment before the fuse ends: thrown with whatever is left (never negative).
  const d = actor('kr7');
  d.step(LETHAL, ticks(eq.fuse) - 3);
  let late = -1;
  d.step(0, 30, (out) => {
    if (out.thrown) late = out.throwAction.fuse;
  });
  assert.equal(late, 0);
});

test('a grenade thrown while hugging a wall starts in free space and comes back off the wall', { skip }, () => {
  const world = yard(); // wall face at x = 19.9 for z in 10 .. 30
  for (const yaw of [EAST, EAST + 0.6, EAST - 0.75, EAST + 1.2]) {
    const a = actor('kr7', { x: 19.9 - MOVE.HULL_HALF - 0.001, z: 20, yaw });
    a.step(TACTICAL, 1);
    let action = null;
    a.step(0, 20, (out) => {
      if (out.thrown) action = { ...out.throwAction };
    });
    assert.ok(action);
    const r = PROJECTILE_RADIUS;
    assert.equal(world.overlapBox(action.ox - r, action.oy - r, action.oz - r, action.ox + r, action.oy + r, action.oz + r), false, `yaw ${yaw}: the grenade does not start inside the wall`);
    const p = launchProjectile(createProjectile(), 1, 7, action);
    const pout = createProjectileOut();
    let bounced = false;
    for (let i = 0; i < 200 && p.alive; i++) {
      stepProjectile(p, world, DT, pout);
      if (pout.bounced) bounced = true;
      assert.ok(p.x < 19.9, `yaw ${yaw}: stays on the thrower's side of the wall (x ${p.x})`);
      assert.ok(p.y > 0);
    }
    assert.ok(bounced && pout.exploded, `yaw ${yaw}: bounced off the wall and went off`);
  }
});

// ---------------------------------------------------------------- fuzz ----
test('fuzz: random inputs never break ammo accounting, cadence, timers or the action protocol', { skip }, () => {
  const world = yard();
  const rng = mulberry32(600613);
  for (const def of WEAPON_LIST) {
    const secondary = def.slotType === 'secondary' ? 'p9' : def.id === 'kr7' ? 'judge' : 'p9';
    const s = resetForSpawn(createPlayerState(11), 0, 0, 0, 0, { primary: def.id, secondary, tactical: rng() < 0.5 ? 'flash' : 'smoke' });
    const prev = createPlayerState(0);
    const out = createSimOut();
    const cmd = createInputCmd();
    const start = [s.ammo[0] + s.reserve[0], s.ammo[1] + s.reserve[1]];
    const fired = [0, 0];
    const lastShotTick = [-1000, -1000];
    let lastSwitchTick = -1000;
    let throws = 0;
    let swings = 0;
    let strikes = 0;
    let buttons = 0;
    for (let i = 1; i <= 25000; i++) {
      if (rng() < 0.1) {
        buttons = 0;
        for (const bit of [FORWARD, SPRINT, CROUCH, JUMP, FIRE, FIRE, ADS, RELOAD_BTN, MELEE_BTN, LETHAL, TACTICAL]) if (rng() < 0.25) buttons |= bit;
        if (rng() < 0.15) cmd.slot = 1 - cmd.slot;
        cmd.yaw = rng() * 6 - 3;
        cmd.pitch = rng() - 0.5;
      }
      cmd.seq = i;
      cmd.buttons = rng() < 0.5 ? buttons : buttons ^ (rng() < 0.3 ? FIRE : 0);
      copyPlayerState(prev, s);
      stepPlayer(s, cmd, world, DT, resetSimOut(out));
      const label = `${def.id} tick ${i}`;
      const slotDef = WEAPONS[s.weapons[s.slot]];
      // Ammo: integers in range, and every round is accounted for.
      for (const k of [0, 1]) {
        assert.ok(Number.isInteger(s.ammo[k]) && s.ammo[k] >= 0 && s.ammo[k] <= WEAPONS[s.weapons[k]].magSize, `${label}: ammo[${k}] = ${s.ammo[k]}`);
        assert.ok(Number.isInteger(s.reserve[k]) && s.reserve[k] >= 0, `${label}: reserve[${k}]`);
      }
      if (out.fired) {
        const k = prev.slot;
        fired[k]++;
        assert.equal(s.slot, k, `${label}: no shot on a tick that changes weapon`);
        assert.equal(out.shot.weapon, s.weapons[k]);
        if (!out.reloadInsert) assert.equal(s.ammo[k], prev.ammo[k] - 1);
        // Never while the hands or the weapon are busy.
        assert.ok(prev.nextSlot < 0 && s.switchTimer === 0 && s.equipPhase === EQUIP_PHASE.NONE && !isMeleeSwinging(s) && !s.sprinting && s.reloadPhase === RELOAD.NONE && s.sprintOutTimer === 0, `${label}: fired while busy`);
        assert.ok(!out.thrown && !out.meleeStart && !out.switchStart);
        // Cadence: never faster than the weapon allows (one tick of sub-tick slack), unless it was re-drawn in between.
        const gap = i - lastShotTick[k];
        if (lastSwitchTick < lastShotTick[k]) assert.ok(gap >= Math.floor(slotDef.fireInterval / DT + 1e-9) - 1 && gap >= 1, `${label}: ${gap} ticks after the previous shot`);
        lastShotTick[k] = i;
        assert.equal(s.fireBuffer, 0);
        assert.equal(s.spawnProt, 0);
      }
      assert.equal(s.ammo[0] + s.reserve[0] + fired[0], start[0], `${label}: slot 0 rounds conserved`);
      assert.equal(s.ammo[1] + s.reserve[1] + fired[1], start[1], `${label}: slot 1 rounds conserved`);
      // Timers stay in range.
      for (const k of ['switchTimer', 'fireBuffer', 'sprintOutTimer', 'bloom', 'burstTimer', 'cycleTimer', 'reloadTimer', 'equipTimer', 'cookTimer', 'meleeTimer', 'burstShots', 'spawnProt']) {
        assert.ok(s[k] >= 0 && Number.isFinite(s[k]), `${label}: ${k} = ${s[k]}`);
      }
      assert.ok(s.fireCooldown >= -DT - 1e-12 && s.fireCooldown <= slotDef.fireInterval + 1e-9, `${label}: fireCooldown ${s.fireCooldown}`);
      assert.ok(s.fireBuffer <= FIRE_BUFFER && s.bloom <= slotDef.bloomMax + 1e-12 && s.meleeTimer <= MELEE.cooldown && s.cookTimer <= EQUIPMENT.frag.fuse + DT);
      // Reload protocol.
      if (out.reloadStart) assert.ok(prev.reloadPhase === RELOAD.NONE && s.reloadPhase !== RELOAD.NONE && s.ammo[s.slot] < slotDef.magSize && s.reserve[s.slot] > 0, `${label}: reloadStart`);
      if (out.reloadEnd) assert.ok(prev.reloadPhase !== RELOAD.NONE && s.reloadPhase === RELOAD.NONE, `${label}: reloadEnd`);
      if (out.reloadCancel) assert.ok(prev.reloadPhase !== RELOAD.NONE, `${label}: reloadCancel`);
      if (out.reloadInsert) assert.ok(prev.reloadPhase !== RELOAD.NONE && s.ammo[prev.slot] > prev.ammo[prev.slot] - (out.fired ? 1 : 0), `${label}: reloadInsert`);
      if (s.reloadPhase !== RELOAD.NONE) assert.ok(s.nextSlot < 0 && s.equipPhase === EQUIP_PHASE.NONE && !isMeleeSwinging(s), `${label}: reloading with busy hands`);
      if (s.reloadPhase === RELOAD.NONE) assert.ok(s.reloadTimer === 0 && !s.reloadInserted);
      // Switch protocol.
      if (out.switchStart) {
        lastSwitchTick = i;
        assert.ok(s.nextSlot === out.switchTo && out.switchTo !== s.slot && s.switchTimer > 0, `${label}: switchStart`);
      }
      if (prev.slot !== s.slot) {
        assert.ok(prev.nextSlot === s.slot && s.adsProgress === 0 && s.bloom === 0 && s.cycleTimer === 0, `${label}: slot change`);
        // (the player may already have asked for the other weapon again: then the new holster starts at once)
        if (!out.switchStart) assert.ok(s.nextSlot === -1 && s.switchTimer === slotDef.drawTime, `${label}: the draw starts`);
      }
      if (out.switchEnd) assert.ok(prev.nextSlot < 0 && prev.switchTimer > 0, `${label}: switchEnd`);
      // Equipment and melee protocol.
      if (out.thrown) {
        throws++;
        const a = out.throwAction;
        assert.ok(s.lethalCount + s.tacticalCount === prev.lethalCount + prev.tacticalCount - 1 && s.equipPhase === EQUIP_PHASE.RECOVER, `${label}: thrown`);
        assert.ok([a.ox, a.oy, a.oz, a.vx, a.vy, a.vz, a.fuse].every(Number.isFinite) && a.fuse >= 0 && a.fuse <= EQUIPMENT[a.kind].fuse);
        assert.ok(Math.abs(a.ox - s.x) < MOVE.HULL_HALF && Math.abs(a.oz - s.z) < MOVE.HULL_HALF && a.oy > s.y && a.oy < s.y + MOVE.HULL_STAND, `${label}: throw origin inside the hull`);
      } else {
        assert.ok(s.lethalCount === prev.lethalCount && s.tacticalCount === prev.tacticalCount);
      }
      if (out.equipStart) assert.ok(prev.equipPhase === EQUIP_PHASE.NONE && s.equipKind === out.equipStart && prev.switchTimer <= DT + 1e-9, `${label}: equipStart`);
      if (out.meleeStart) swings++;
      if (out.meleeStrike) strikes++;
      assert.ok(swings - strikes === 0 || swings - strikes === 1, `${label}: one strike per swing`);
      if (out.dryFire) assert.ok(s.ammo[prev.slot] === 0 || out.reloadInsert || out.reloadStart, `${label}: dryFire`);
    }
    assert.ok(fired[0] + fired[1] > 20, `${def.id}: the fuzz did shoot (${fired})`);
    assert.equal(throws, 1 + EQUIPMENT[s.tactical].count, `${def.id}: every grenade was thrown exactly once`);
    assert.ok(swings > 10);
  }
});

test('stepWeapons alone needs no world and no movement step', { skip }, () => {
  const s = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, { primary: 'vesper', secondary: 'p9', tactical: 'smoke' });
  s.prevButtons = 0;
  const out = createSimOut();
  const cmd = createInputCmd();
  let shots = 0;
  for (let i = 1; i <= 120; i++) {
    cmd.seq = i;
    cmd.buttons = FIRE;
    stepWeapons(s, cmd, DT, resetSimOut(out));
    s.prevButtons = cmd.buttons;
    if (out.fired) shots++;
  }
  // 0.4 s draw, then 1.6 s at 920 rpm: the whole 32-round magazine is gone after 2.05 s... minus what fits.
  const expected = Math.min(WEAPONS.vesper.magSize, 1 + Math.floor(((120 - ticks(WEAPONS.vesper.drawTime)) * DT) / WEAPONS.vesper.fireInterval + 1e-9));
  assert.equal(shots, expected);
  assert.deepEqual([s.x, s.y, s.z], [0, 0, 0]);
});
