// Weapon state machine of CONTRACT 5.3: fire modes and sub-tick fire rate,
// magazines and both reload types, the sprint-out and shell-interrupt buffers,
// ADS, switching, bloom and seeded spread, melee, grenades.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepPlayer, createPlayerState, resetForSpawn, killPlayerState, createSimOut, resetSimOut, createInputCmd, clonePlayerState, copyPlayerState, heldGunDef, heldWeaponId } from '../shared/sim/playerSim.js';
import { stepWeapons, currentSpread, canFire, reloadProgress, isMeleeSwinging } from '../shared/sim/weaponSim.js';
import { createProjectile, createProjectileOut, launchProjectile, stepProjectile } from '../shared/sim/projectiles.js';
import { createWorld } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { BUTTON, DT, MOVE, RELOAD, EQUIP_PHASE, EQUIP_KIND, FIRE_BUFFER, AUTO_RELOAD_WAIT, THROW_WINDUP, THROW_RECOVER, PROJECTILE_RADIUS, RAY, KNIFE_SLOT, MELEE_KIND, ZONE } from '../shared/constants.js';
import { WEAPONS, WEAPON_LIST, MELEE, EQUIPMENT, meleeParams } from '../shared/weapons.js';
import { shotSeed, computeSpread, spreadDirection, throwVelocity, throwOrigin } from '../shared/ballistics.js';
import { eyeHeight, getEyePos, headHeight } from '../shared/pose.js';
import { rayVsPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { createBulletTrace } from '../shared/sim/world.js';
import { mulberry32 } from '../shared/math.js';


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
function actor(primary = 'kr7', { secondary = 'p9', tactical = 'flash', drawn = true, x = 0, z = 0, yaw = EAST, id = 7, world = yard() } = {}) {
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

/** Switch an actor to the knife (cmd.slot 2) and wait until it is up: holster, then draw. */
function drawKnife(a) {
  const from = heldGunDef(a.state);
  a.cmd.slot = KNIFE_SLOT;
  a.step(0, 1 + ticks(from.holsterTime) + ticks(MELEE.drawTime));
  assert.ok(a.state.slot === KNIFE_SLOT && a.state.nextSlot === -1 && a.state.switchTimer === 0, 'the knife is up');
  return a;
}

/** The gun arrays stay two long and keep their identity: the knife never writes a third entry. */
function assertGunArrays(state, label = '') {
  assert.deepEqual([state.weapons.length, state.ammo.length, state.reserve.length], [2, 2, 2], `${label} gun arrays are two long`);
}

const hspeed = (s) => Math.hypot(s.vx, s.vz);
/**
 * Ticks from a last round fired from rest (fireCooldown at its -dt floor) to the auto-reload with
 * FIRE held: min(fireInterval, AUTO_RELOAD_WAIT) on the fire clock, which starts a tick early from rest.
 */
const heldWait = (def) => ticks(Math.min(def.fireInterval, AUTO_RELOAD_WAIT) - DT);

// ---------------------------------------------------------- fire rate -----
test('fire rate: every weapon holds its rpm over 10 s to well under 1 %, on an exact sub-tick grid', () => {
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

test('fire modes: auto repeats while held, semi / bolt / pump fire once per press', () => {
  for (const def of WEAPON_LIST) {
    if (def.id === 'hydra') continue; // 1-round special launcher: covered by the Graveyard tests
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

test('hydra: the 1-round special — one shot, an empty reload at its own timings, and no spread cone at all', () => {
  const def = WEAPONS.hydra;
  assert.deepEqual([def.magSize, def.reserve, def.penPower], [1, 4, 0]);
  assert.deepEqual([def.hipSpread, def.adsSpread, def.moveSpread, def.adsMoveSpread, def.airSpread], [0, 0, 0, 0, 0], 'every spread cone is zero (M12)');

  const a = actor('hydra');
  a.step(FIRE, 1);
  assert.ok(a.out.fired && a.out.shot.weapon === 'hydra', 'one rocket away');
  assert.equal(a.out.shot.spread, 0, 'the shot carries no spread');
  assert.deepEqual([a.out.shot.yaw, a.out.shot.pitch], [EAST, 0], 'and leaves exactly down the aim');
  assert.deepEqual([a.state.ammo[0], a.state.reserve[0]], [0, 4], 'the single round is spent');
  // A fresh pull on the empty tube: click, and the empty reload starts on the same tick
  // (the magazine-reload test's pattern: zero the tube, pull once).
  const b = actor('hydra');
  b.state.ammo[0] = 0;
  b.step(FIRE, 1);
  assert.ok(b.out.dryFire && b.out.reloadStart && !b.out.fired, 'dry fire starts the reload');
  assert.ok(b.state.reloadEmpty);
  const t0 = b.tick;
  b.step(0, ticks(def.reloadEmptyTime) + 5);
  assert.deepEqual(b.when('reloadInsert', t0), [ticks(def.reloadEmptyAmmoAt)], 'the rocket is seated at reloadEmptyAmmoAt');
  assert.deepEqual(b.when('reloadEnd', t0), [ticks(def.reloadEmptyTime)], 'and the reload ends at reloadEmptyTime');
  assert.deepEqual([b.state.ammo[0], b.state.reserve[0]], [1, 3], 'one round back, one reserve spent');
  // And it fires exactly once more.
  b.step(FIRE, 1);
  assert.ok(b.out.fired, 'the reloaded tube fires');
  assert.equal(b.state.ammo[0], 0);
});

test('a trigger tap is never lost: it is buffered for 0.1 s on every fire mode', () => {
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

test('bolt and pump actions: the cycle starts after cycleDelay and blocks the next shot', () => {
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
test('magazine reload: timings, accounting, empty variant, partial reserve, refusals', () => {
  for (const def of WEAPON_LIST.filter((w) => w.reloadType === 'mag' && w.id !== 'hydra')) { // hydra: 1-round mag, covered by the Graveyard tests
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

    // Empty with the trigger held: the reload starts by itself once the last shot's fire interval
    // is over (the tick the next round would have fired), then the longer empty timings.
    const b = actor(def.id);
    b.state.ammo[0] = 1;
    b.step(FIRE, 1);
    assert.ok(b.out.fired && b.state.ammo[0] === 0);
    const shot = b.tick;
    b.step(FIRE, heldWait(def) + 5);
    const t1 = shot + heldWait(def);
    assert.deepEqual(b.when('reloadStart', shot), [heldWait(def)], `${def.id}: the reload starts when the fire interval ends (at most AUTO_RELOAD_WAIT), the trigger still held`);
    assert.equal(b.count('dryFire'), 0, 'holding is not a new pull');
    assert.ok(b.state.reloadEmpty);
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

test('auto-reload: emptied with the trigger held, every gun reloads by itself when the fire interval ends; after it an automatic fires again on the reloadEnd tick, the others wait for a fresh press', () => {
  for (const def of WEAPON_LIST) {
    const a = actor(def.id);
    a.state.ammo[0] = 1;
    a.step(FIRE, 1);
    assert.ok(a.out.fired && a.state.ammo[0] === 0, `${def.id}: the last round`);
    const shot = a.tick;
    const due = heldWait(def);
    // Held through the fire interval: nothing, no click; on its last tick the reload starts.
    a.step(FIRE, due - 1);
    assert.equal(a.state.reloadPhase, RELOAD.NONE, `${def.id}: not before the fire interval ends`);
    a.step(FIRE, 1);
    assert.ok(a.out.reloadStart && a.state.reloadEmpty, `${def.id}: the reload starts ${due} ticks after the last shot, the trigger held`);
    assert.equal(a.count('dryFire'), 0, `${def.id}: holding is not a pull: no click`);
    // Still held through the whole reload (no press: nothing skips it).
    let end = 0;
    let firedAtEnd = false;
    a.step(FIRE, 600, (out, s, t) => {
      if (out.reloadEnd && !end) {
        end = t;
        firedAtEnd = out.fired;
      }
    });
    assert.ok(end > 0, `${def.id}: the reload ran to its end`);
    assert.equal(a.count('reloadCancel', shot), 0);
    if (def.fireMode === 'auto') {
      assert.equal(firedAtEnd, true, `${def.id}: an automatic resumes on the reloadEnd tick, the trigger still held`);
      assert.ok(a.count('fired', end) > 1, `${def.id}: and keeps firing`);
    } else {
      assert.equal(firedAtEnd, false, `${def.id}: a ${def.fireMode} does not fire on a held trigger`);
      assert.equal(a.count('fired', shot), 0, `${def.id}: nothing while it stays held`);
      a.step(0, 1);
      a.step(FIRE, 1);
      assert.ok(a.out.fired, `${def.id}: a fresh press fires`);
    }
  }
  // Released during the fire interval, the reload starts at once (as before).
  const r = actor('judge');
  r.state.ammo[0] = 1;
  r.step(FIRE, 1);
  r.step(0, 1);
  assert.ok(r.out.reloadStart, 'a release reloads at once');
  // No reserve: no reload, and no click while held; a fresh pull clicks.
  const n = actor('kr7');
  n.state.ammo[0] = 1;
  n.state.reserve[0] = 0;
  n.step(FIRE, 30);
  assert.equal(n.count('reloadStart') + n.count('dryFire'), 0, 'held on an empty gun with no reserve: nothing');
  n.step(0, 1);
  n.step(FIRE, 1);
  assert.ok(n.out.dryFire && !n.out.reloadStart, 'a fresh pull clicks');
  // An empty gun drawn with the trigger held reloads on the tick its draw ends.
  const d = actor('kr7');
  d.state.ammo[1] = 0;
  d.cmd.slot = 1;
  const p9 = WEAPONS.p9;
  d.step(FIRE, 1 + ticks(WEAPONS.kr7.holsterTime) + ticks(p9.drawTime) + 3);
  assert.equal(d.state.slot, 1);
  const drawn = d.when('switchEnd').at(-1); // the P9's (the first is the spawn draw)
  assert.deepEqual(d.when('reloadStart'), [drawn], 'the reload starts on the switchEnd tick');
  assert.equal(d.count('dryFire'), 0);
});

test('auto-reload in a held burst (m1): an automatic reloads on the tick its next round would have fired; a slow gun waits at most AUTO_RELOAD_WAIT, 12 ticks after a round on time, 11 after one from rest', () => {
  for (const def of WEAPON_LIST.filter((w) => w.fireMode === 'auto')) {
    // Two guns held from rest: one empties after 3 rounds, the other fires a 4th.
    const three = actor(def.id);
    const four = actor(def.id);
    three.state.ammo[0] = 3;
    four.state.ammo[0] = 4;
    const start = three.tick;
    three.step(FIRE, 30);
    four.step(FIRE, 30);
    assert.equal(three.count('fired', start), 3);
    const fourth = four.when('fired', start)[3];
    assert.ok(fourth > 0, `${def.id}: a 4th round`);
    assert.deepEqual(three.when('reloadStart', start), [fourth], `${def.id}: the reload starts on the tick the 4th round fires on the other gun`);
    const last = three.when('fired', start)[2];
    assert.ok(fourth - last >= heldWait(def), `${def.id}: ${fourth - last} ticks after its last round in a burst (${heldWait(def)} from rest)`);
  }
  // The Judge's 20-tick interval is capped at AUTO_RELOAD_WAIT: 11 ticks after a round from rest,
  // 12 after a round fired on time (a press buffered before the gun was ready).
  const judge = WEAPONS.judge;
  assert.ok(judge.fireInterval > AUTO_RELOAD_WAIT && judge.fireMode === 'semi');
  const rest = actor('judge');
  rest.state.ammo[0] = 1;
  rest.step(FIRE, 1);
  const restShot = rest.tick;
  rest.step(FIRE, 30);
  assert.deepEqual(rest.when('reloadStart', restShot), [11], 'from rest: 11 ticks');
  const onTime = actor('judge');
  onTime.state.ammo[0] = 2;
  onTime.step(FIRE, 1);
  onTime.step(0, ticks(judge.fireInterval) - 4);
  onTime.step(FIRE, 40);
  const shots = onTime.when('fired');
  assert.equal(shots.length, 2);
  assert.equal(shots[1] - shots[0], ticks(judge.fireInterval - DT), 'the second round on the first tick it could fire');
  assert.deepEqual(onTime.when('reloadStart', shots[1]), [12], 'on time: 12 ticks');
  // The Longbow and the Hammer no longer wait out their whole interval.
  for (const id of ['longbow', 'hammer']) {
    const a = actor(id);
    a.state.ammo[0] = 1;
    a.step(FIRE, 1);
    const shot = a.tick;
    a.step(FIRE, 20);
    assert.deepEqual(a.when('reloadStart', shot), [11], `${id}: 11 ticks after a round from rest, not ${ticks(WEAPONS[id].fireInterval - DT)}`);
  }
});

test('magazine reload: cancel loses nothing, a pull after the insert does not skip the rack', () => {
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
  // Pull the trigger after the insert: the reload carries on to its full time, the rack is not skipped.
  const c = actor('kr7');
  c.state.ammo[0] = 7;
  c.step(RELOAD_BTN, 1);
  const start = c.tick;
  c.step(0, ticks(def.reloadAmmoAt));
  assert.ok(c.out.reloadInsert && c.state.reloadInserted && c.state.reloadPhase === RELOAD.MAG);
  c.step(FIRE, 1);
  assert.ok(!c.out.reloadEnd && !c.out.fired && !c.out.reloadCancel && c.state.reloadPhase === RELOAD.MAG);
  c.step(0, ticks(def.reloadTime) + 5);
  assert.deepEqual(c.when('reloadEnd', start), [ticks(def.reloadTime)]);
  assert.equal(c.count('reloadCancel'), 0);
  assert.equal(c.count('fired'), 0, 'no shot during the rack');
  assert.equal(c.state.ammo[0], def.magSize);
  c.step(FIRE, 1);
  assert.ok(c.out.fired && c.state.ammo[0] === def.magSize - 1, 'a fresh pull after the reload fires');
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

test('magazine reload: a trigger press after the insert never skips the bolt/slide rack (CRITIQUE 8.6)', () => {
  for (const def of WEAPON_LIST.filter((w) => w.reloadType === 'mag' && w.id !== 'hydra')) {
    for (const empty of [false, true]) {
      for (const at of [0, 2, 10]) {
        const a = actor(def.id);
        a.state.ammo[0] = empty ? 0 : Math.max(1, def.magSize - 3);
        a.step(empty ? 0 : RELOAD_BTN, 1);
        const t0 = a.tick;
        assert.ok(a.out.reloadStart && a.state.reloadPhase === RELOAD.MAG && a.state.reloadEmpty === empty);
        const A = empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt;
        const T = empty ? def.reloadEmptyTime : def.reloadTime;
        a.step(0, ticks(A) + at);
        assert.ok(a.state.reloadInserted && a.state.reloadPhase === RELOAD.MAG, `${def.id} empty=${empty}: inserted, still reloading`);
        a.step(FIRE, 1); // a single one-tick press during the rack
        assert.ok(!a.out.reloadEnd && !a.out.fired && !a.out.reloadCancel, `${def.id} empty=${empty} at +${at}: the press neither ends the reload nor fires`);
        assert.equal(a.state.reloadPhase, RELOAD.MAG, `${def.id} empty=${empty}: still reloading`);
        a.step(0, ticks(T) + 5);
        assert.deepEqual(a.when('reloadEnd', t0), [ticks(T)], `${def.id} empty=${empty} at +${at}: ends at the full ${T} s`);
        assert.equal(a.count('reloadCancel'), 0);
        assert.equal(a.count('fired'), 0, `${def.id} empty=${empty}: no shot before the reload ends`);
        assert.equal(a.state.ammo[0], def.magSize);
        a.step(FIRE, 1);
        assert.ok(a.out.fired, `${def.id} empty=${empty}: a fresh press after the reload fires`);
      }
    }
  }
});

test('shell reload: one shell per cycle, start and end phases, empty variant', () => {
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

test('shell reload interrupted by one trigger press: exactly one shot when SHELL_END finishes', () => {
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
test('one FIRE tap while sprinting: exactly one shot sprintOutTime later, then the sprint resumes (all 10 weapons)', () => {
  for (const def of WEAPON_LIST) {
    if (def.id === 'hydra') continue; // the shot empties its 1-round mag and auto-reloads; sprint timing differs by design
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
test('ADS: takes adsTime each way, tightens the spread, and adsIn / adsOut always pair', () => {
  for (const def of WEAPON_LIST) {
    if (def.id === 'hydra') continue; // zero spread hip and ADS by design; aiming tightens nothing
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
        if (rng() < 0.2) b.cmd.slot = (b.cmd.slot + 1 + Math.floor(rng() * 2)) % 3; // primary, sidearm, knife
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
      if (b.state.slot === KNIFE_SLOT) assert.ok(!aiming && b.state.adsProgress === 0, `${id}: aiming with the knife (tick ${i})`);
      if (b.state.sprinting || b.state.reloadPhase !== RELOAD.NONE || b.state.switchTimer > 0 || b.state.equipPhase !== EQUIP_PHASE.NONE || isMeleeSwinging(b.state)) {
        // (reload / equip that began this very tick are judged next tick)
        if (!b.out.reloadStart && !b.out.equipStart) assert.equal(aiming, false, `${id}: aiming in a state that forbids it (tick ${i})`);
      }
    }
    assert.ok(b.count('adsIn') > 100, `${id}: plenty of aim attempts (${b.count('adsIn')})`);
  }
});

// ---------------------------------------------------------- switching -----
test('weapon switch: holster then draw, exact timings, per-slot ammo, reload abort, no shots in between', () => {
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
  // Bad slot numbers are ignored (2 is the knife, see the knife tests).
  const a = actor('kr7');
  for (const slot of [3, -1, 0.5, 2.5, NaN]) {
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
test('shots carry the cmd, the eye, a reproducible seed and exactly the spread shown on the crosshair', () => {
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

test('a shot leaves from the leaned eye', () => {
  const a = actor('kr7');
  a.step(BUTTON.LEAN_RIGHT, 20);
  assert.equal(a.state.lean, 1);
  a.step(BUTTON.LEAN_RIGHT | FIRE, 1);
  assert.ok(a.out.fired);
  const shot = a.out.shot;
  const eye = getEyePos({ x: 0, y: 0, z: 0 }, a.state);
  assert.deepEqual([shot.ox, shot.oy, shot.oz], [eye.x, eye.y, eye.z], 'the shot origin is getEyePos, the leaned eye');
  assert.ok(Math.abs(shot.oz - a.state.z - 0.38) <= 1e-12, `facing +X a right lean puts the eye 0.38 m toward +Z (${shot.oz - a.state.z})`);
});

test('lean: firing while leaned pays the moving spread penalty, and it settles as the lean returns', () => {
  const a = actor('kr7');
  a.step(0, 40);
  const unleaned = currentSpread(a.state);
  a.state.lean = 1;
  const leaned = currentSpread(a.state);
  assert.ok(leaned > unleaned, 'currentSpread reads the lean');
  assert.ok(Math.abs(leaned - computeSpread(WEAPONS.kr7, a.state.adsProgress, 0, a.state.onGround, a.state.crouched, a.state.bloom, 1)) < 1e-15, 'full lean = the move term at full');
  a.state.lean = -1;
  assert.equal(currentSpread(a.state), leaned, 'either side pays the same');
  a.state.lean = 0;
  assert.equal(currentSpread(a.state), unleaned, 'centred again: no penalty');
  // Through the real step: hold the lean key until it is full, then fire stationary.
  const b = actor('kr7');
  b.step(0, 40);
  const still = currentSpread(b.state);
  b.step(BUTTON.LEAN_LEFT, 20);
  assert.equal(b.state.lean, -1);
  b.step(BUTTON.LEAN_LEFT | FIRE, 1);
  assert.ok(b.out.fired);
  assert.ok(b.out.shot.spread > still, `a leaned shot is wider than a still centred one (${b.out.shot.spread} vs ${still})`);
  // Releasing the key returns the lean (and the penalty with it) at the out rate.
  const wide = currentSpread(b.state);
  b.step(0, 20);
  assert.equal(b.state.lean, 0);
  assert.ok(currentSpread(b.state) < wide, 'the penalty left with the lean');
});

test('lean: a shot from a leaned eye hits a target only reachable from the lean (traceBullet, then rayVsPlayer, as resolveShot does)', () => {
  // A wall in front of the shooter ends at z 0.2; the target's head is at z 0.6 behind it, 4 m away.
  const b = new MapBuilder({ id: 'simtest', name: 'Sim Test' });
  b.bounds([-20, -0.5, -20], [20, 30, 20]);
  b.ground('concrete');
  b.box([1, 0, -3], [1.2, 3, 0.2], 'concrete');
  const world = createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
  const def = WEAPONS.longbow;
  const head = { x: 4, y: headHeight(0), z: 0.6 };
  /** Aim from the eye at the target's head, fire one round and follow pellet 0 as resolveShot does. */
  function fireAt(a, held) {
    for (let k = 0; k < 2; k++) {
      // Twice: turning moves a leaned eye, so aim again from where the eye went.
      const eye = getEyePos({ x: 0, y: 0, z: 0 }, a.state);
      const dx = head.x - eye.x;
      const dy = head.y - eye.y;
      const dz = head.z - eye.z;
      a.cmd.yaw = Math.atan2(-dx, -dz);
      a.cmd.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      a.step(ADS | held, 1);
    }
    assert.equal(a.state.adsProgress, 1);
    a.step(ADS | held | FIRE, 1);
    assert.ok(a.out.fired);
    const shot = a.out.shot;
    const dir = { x: 0, y: 0, z: 0 };
    spreadDirection(dir, shot.yaw, shot.pitch, shot.spread, shot.seed, 0);
    const trace = createBulletTrace();
    world.traceBullet(shot.ox, shot.oy, shot.oz, dir.x, dir.y, dir.z, def.maxRange, def.penPower, trace);
    const hit = createPlayerHit();
    const got = rayVsPlayer(shot.ox, shot.oy, shot.oz, dir.x, dir.y, dir.z, trace.endT, head.x, 0, head.z, 0, hit);
    return { got, zone: hit.zone, endT: trace.endT, spread: shot.spread };
  }
  const leaned = actor('longbow', { world });
  leaned.step(ADS, ticks(1));
  leaned.step(ADS | BUTTON.LEAN_RIGHT, 20);
  assert.equal(leaned.state.lean, 1);
  const from = fireAt(leaned, BUTTON.LEAN_RIGHT);
  assert.ok(Math.abs(from.spread - def.adsMoveSpread) < 1e-15, `aimed in and fully leaned: the move penalty, not the scoped zero (${from.spread})`);
  assert.ok(from.got && from.zone === ZONE.HEAD, `the leaned eye sees past the wall: ${JSON.stringify(from)}`);
  // The same aim from an unleaned eye ends in the wall.
  const upright = actor('longbow', { world });
  upright.step(ADS, ticks(1));
  const control = fireAt(upright, 0);
  assert.ok(control.endT < 1.3, `the wall stops it: endT ${control.endT}`);
  assert.equal(control.got, false);
});

// ---------------------------------------------------------------- melee ---
test('melee: strike after strikeDelay, hands busy for swingTime, cooldown, aborts a reload', () => {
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
  // The hands are free again, but the knife is still cooling down: a V now starts nothing yet. It is
  // remembered (the melee press buffer) and swings on the very tick the cooldown ends.
  a.step(MELEE_BTN, 1);
  assert.ok(!a.out.meleeStart);
  assert.equal(a.state.meleeBuffer, MELEE_KIND.QUICK + 1, 'the V is remembered');
  a.step(0, ticks(MELEE.cooldown) - swing - 2);
  assert.ok(a.state.meleeTimer > 0 && a.count('meleeStart') === 1);
  a.step(0, 1);
  assert.ok(a.out.meleeStart && a.state.meleeTimer === MELEE.cooldown && a.state.meleeBuffer === 0, `the remembered V swings as the ${MELEE.cooldown} s cooldown ends`);
  assert.deepEqual(a.when('meleeStart', t), [ticks(MELEE.cooldown)]);
  a.step(0, 60);
  assert.equal(a.count('meleeStrike'), 2);
  assert.equal(a.state.meleeTimer, 0);
  a.step(MELEE_BTN, 1);
  assert.ok(a.out.meleeStart, 'a V after the cooldown swings at once');
  assert.equal(a.count('meleeStart'), 3);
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

// ------------------------------------------------------- the knife slot ---
test('cmd.slot 2 draws the knife in MELEE.drawTime; the gun arrays are untouched', () => {
  for (const [primary, secondary] of [['kr7', 'p9'], ['hammer', 'judge']]) {
    const gun = WEAPONS[primary];
    const side = WEAPONS[secondary];
    const a = actor(primary, { secondary });
    a.step(FIRE, 1); // one round gone: "untouched" is checked against real counts
    a.step(0, 1);
    const { weapons, ammo, reserve } = a.state;
    const before = JSON.stringify([weapons, ammo, reserve]);
    a.cmd.slot = KNIFE_SLOT;
    a.step(0, 1);
    const t = a.tick;
    assert.ok(a.out.switchStart && a.out.switchTo === KNIFE_SLOT && a.state.nextSlot === KNIFE_SLOT && a.state.slot === 0, `${primary}: the switch to the knife starts`);
    assert.equal(a.state.switchTimer, gun.holsterTime, 'the gun holsters first');
    const h = ticks(gun.holsterTime);
    const d = ticks(MELEE.drawTime);
    a.step(0, h - 1, (out, s) => assert.equal(s.slot, 0));
    a.step(0, 1);
    assert.ok(a.state.slot === KNIFE_SLOT && a.state.nextSlot === -1, 'the knife comes up when the holster ends');
    assert.equal(a.state.switchTimer, MELEE.drawTime);
    assert.deepEqual([heldWeaponId(a.state), heldGunDef(a.state)], ['knife', null]);
    a.step(FIRE, d - 1, (out, s) => assert.ok(!out.switchEnd && !out.meleeStart && !out.fired && s.switchTimer > 0, 'no attack while the knife is drawn'));
    a.step(0, 1);
    assert.ok(a.out.switchEnd && a.state.switchTimer === 0);
    assert.deepEqual(a.when('switchEnd', t), [h + d], `the knife draws in MELEE.drawTime (${MELEE.drawTime} s)`);
    // The gun arrays: the same objects, two long, the same contents.
    assert.ok(a.state.weapons === weapons && a.state.ammo === ammo && a.state.reserve === reserve);
    assertGunArrays(a.state, primary);
    assert.equal(JSON.stringify([a.state.weapons, a.state.ammo, a.state.reserve]), before);
    assert.equal(canFire(a.state), false, 'the knife fires no rounds');
    // Back to the sidearm: the knife holsters in MELEE.holsterTime, the sidearm draws in its own time.
    a.cmd.slot = 1;
    a.step(0, 1);
    const t2 = a.tick;
    assert.ok(a.out.switchStart && a.out.switchTo === 1 && a.state.switchTimer === MELEE.holsterTime);
    a.step(0, ticks(MELEE.holsterTime));
    assert.ok(a.state.slot === 1 && a.state.switchTimer === side.drawTime);
    a.step(0, ticks(side.drawTime));
    assert.deepEqual(a.when('switchEnd', t2), [ticks(MELEE.holsterTime) + ticks(side.drawTime)]);
    assert.ok(canFire(a.state));
    a.step(FIRE, 1);
    assert.ok(a.out.fired && a.out.shot.weapon === secondary);
    const [w0, ammo0, reserve0] = JSON.parse(before);
    assert.deepEqual([[...a.state.weapons], [...a.state.ammo], [...a.state.reserve]], [w0, [ammo0[0], ammo0[1] - 1], reserve0], 'only the sidearm round is spent');
  }
});

test('on the knife, fire is a slash and ADS a stab; each strikes once at its strike delay', () => {
  for (const [button, kind, name] of [[FIRE, MELEE_KIND.SLASH, 'slash'], [ADS, MELEE_KIND.STAB, 'stab']]) {
    const p = meleeParams(kind);
    const strikeAt = p.cooldown - p.strikeDelay;
    const a = drawKnife(actor('kr7'));
    // One press, then two cooldowns: one attack. The stab's button stays held all the while (the
    // stab is press-only); a held FIRE repeats the slash (the next test), so it is let go.
    const after = kind === MELEE_KIND.STAB ? button : 0;
    a.step(button, 1);
    const t = a.tick;
    assert.ok(a.out.meleeStart && a.out.reloadCancel === false, `${name}: starts on the press`);
    assert.deepEqual([a.state.meleeKind, a.state.meleeTimer], [kind, p.cooldown], `${name}: meleeKind and its own cooldown`);
    assert.ok(isMeleeSwinging(a.state));
    let timerBefore = a.state.meleeTimer;
    a.step(after, ticks(p.cooldown) * 2, (out, s, tick) => {
      if (out.meleeStrike) {
        assert.ok(timerBefore > strikeAt && s.meleeTimer <= strikeAt + 1e-9, `${name}: the strike is the tick meleeTimer crosses cooldown - strikeDelay`);
        assert.equal(s.meleeKind, kind, `${name}: the strike knows its kind`);
      }
      // The hands are busy for exactly swingTime: no shot, no aim, no second attack.
      assert.equal(isMeleeSwinging(s), tick - t < ticks(p.swingTime), `${name}: swinging ${tick - t} ticks after the start`);
      assert.ok(!out.fired && !s.aiming && !out.meleeStart);
      timerBefore = s.meleeTimer;
    });
    assert.deepEqual(a.when('meleeStrike', t), [ticks(p.strikeDelay)], `${name}: one strike, strikeDelay (${p.strikeDelay} s) after the start`);
    assert.equal(a.count('meleeStart', t), 0, kind === MELEE_KIND.STAB ? 'stab: holding ADS does not repeat it' : 'slash: one press, one slash');
    assert.equal(a.state.meleeTimer, 0);
    // Released and pressed again: the next one.
    a.step(0, 1);
    a.step(button, 1);
    assert.ok(a.out.meleeStart && a.state.meleeKind === kind);
    a.step(0, ticks(p.cooldown));
    assert.deepEqual([a.count('meleeStart'), a.count('meleeStrike')], [2, 2]);
    assertGunArrays(a.state, name);
  }
  // The cooldown is the attack's own: the next attack follows a slash after the slash's (0.5 s), a
  // stab after the stab's (0.95 s).
  const slash = meleeParams(MELEE_KIND.SLASH);
  const stab = meleeParams(MELEE_KIND.STAB);
  const b = drawKnife(actor('kr7'));
  const tb = b.tick;
  b.step(FIRE, 1);
  b.step(0, ticks(slash.cooldown) - 2);
  b.step(ADS, 1);
  assert.ok(!b.out.meleeStart, 'still cooling down from the slash: the stab waits');
  b.step(0, 1);
  assert.ok(b.out.meleeStart && b.state.meleeKind === MELEE_KIND.STAB, 'the stab starts as the slash cooldown ends');
  b.step(0, ticks(stab.cooldown) - 2);
  b.step(FIRE, 1);
  assert.ok(!b.out.meleeStart, 'still cooling down from the stab: the slash waits');
  b.step(0, 1);
  assert.ok(b.out.meleeStart && b.state.meleeKind === MELEE_KIND.SLASH, 'the slash starts as the stab cooldown ends');
  assert.deepEqual(b.when('meleeStart', tb), [1, 1 + ticks(slash.cooldown), 1 + ticks(slash.cooldown) + ticks(stab.cooldown)]);
  // FIRE and ADS pressed on the same tick: fire wins (the slash).
  b.step(0, ticks(slash.cooldown));
  b.step(FIRE | ADS, 1);
  assert.ok(b.out.meleeStart && b.state.meleeKind === MELEE_KIND.SLASH);
});

test('the slash-to-stab unlock tick: blocked one tick before the cooldown ends, allowed on the tick it ends', () => {
  // The slash starts on tick 0 and its cooldown ends on tick `ticks(cooldown)` (36): ADS pressed on tick 35
  // is still blocked (it is remembered and starts the stab on tick 36), on tick 36 it starts the stab.
  const slash = meleeParams(MELEE_KIND.SLASH);
  const n = ticks(slash.cooldown);
  const at = (tick) => {
    const b = drawKnife(actor('kr7'));
    b.step(FIRE, 1);
    b.step(0, tick - 1);
    b.step(ADS, 1);
    return b;
  };
  assert.equal(n, 36);
  const early = at(n - 1);
  assert.ok(!early.out.meleeStart && early.state.meleeBuffer === MELEE_KIND.STAB + 1, `ADS on tick ${n - 1} is blocked, and remembered`);
  early.step(0, 1);
  assert.ok(early.out.meleeStart && early.state.meleeKind === MELEE_KIND.STAB, `so the stab still starts on tick ${n}`);
  const unlocked = at(n);
  assert.ok(unlocked.out.meleeStart && unlocked.state.meleeKind === MELEE_KIND.STAB, `ADS on tick ${n} starts the stab`);
});

test('on the knife, FIRE held repeats the slash: each next one starts on the tick the cooldown ends', () => {
  const slash = meleeParams(MELEE_KIND.SLASH);
  const stab = meleeParams(MELEE_KIND.STAB);
  const gap = ticks(slash.cooldown);
  // FIRE held for 2 s: the press starts the first slash, and each next one starts exactly one
  // cooldown after the last (its timer reaches 0 and is reloaded on the same tick).
  const a = drawKnife(actor('kr7'));
  const t = a.tick;
  const hold = Math.round(2 / DT);
  a.step(FIRE, hold, (out, s) => {
    if (out.meleeStart) assert.equal(s.meleeKind, MELEE_KIND.SLASH, 'every one is a slash');
    assert.ok(!out.fired && !s.aiming, 'no shot, no aim');
  });
  const n = 1 + Math.floor((hold - 1) / gap);
  const starts = a.when('meleeStart', t);
  assert.equal(starts.length, n, `${n} slashes in 2 s of holding (${starts})`);
  assert.deepEqual(starts, Array.from({ length: n }, (_, k) => 1 + k * gap), 'one cooldown apart, the first on the press');
  for (let k = 1; k < n; k++) assert.ok(Math.abs((starts[k] - starts[k - 1]) * DT - slash.cooldown) < 1e-9, `gap ${k}: exactly the cooldown`);
  // Each strikes once, strikeDelay after its own start; the hands are free between two (swingTime < cooldown).
  assert.deepEqual(a.when('meleeStrike', t), starts.map((s) => s + ticks(slash.strikeDelay)).filter((s) => s <= hold));
  assert.ok(ticks(slash.swingTime) < gap, 'free hands between two slashes');
  // Let go: the chain stops; the last one runs out its cooldown and nothing follows.
  a.step(0, gap * 2);
  assert.equal(a.count('meleeStart', t), n, 'no slash after the release');
  assert.equal(a.state.meleeTimer, 0);
  assertGunArrays(a.state, 'held slashes');

  // A fresh press beats the held repeat: ADS pressed (FIRE still held) on the tick the slash's
  // cooldown ends is the stab; the stab does not repeat; the held FIRE takes over when it is done.
  const b = drawKnife(actor('kr7'));
  b.step(FIRE, gap);
  assert.ok(b.state.meleeTimer > 0 && b.state.meleeTimer <= DT + 1e-9, 'the slash cooldown ends next tick');
  const tb = b.tick;
  b.step(FIRE | ADS, 1);
  assert.ok(b.out.meleeStart && b.state.meleeKind === MELEE_KIND.STAB, 'the ADS press wins over the held FIRE');
  b.step(FIRE | ADS, ticks(stab.cooldown));
  assert.deepEqual(b.when('meleeStart', tb), [1, 1 + ticks(stab.cooldown)], 'the next attack comes one stab cooldown later');
  assert.equal(b.state.meleeKind, MELEE_KIND.SLASH, 'and it is the held FIRE\'s slash, not a second stab');
  // V still wins over everything.
  b.step(FIRE | ADS, gap - 1);
  b.step(FIRE | ADS | MELEE_BTN, 1);
  assert.ok(b.out.meleeStart && b.state.meleeKind === MELEE_KIND.QUICK, 'a V press on the tick the slash cooldown ends');
  // A press during the cooldown (after the strike) is remembered, and it beats the held repeat: an
  // ADS press mid-cooldown with FIRE held is the next attack, the stab, as the cooldown ends; the
  // held FIRE's slash takes over after the stab.
  const e = drawKnife(actor('kr7'));
  const te = e.tick;
  e.step(FIRE, gap / 2);
  assert.ok(gap / 2 > ticks(slash.strikeDelay), 'the slash has struck');
  e.step(FIRE | ADS, gap);
  assert.deepEqual(e.when('meleeStart', te), [1, 1 + gap], 'the ADS press mid-cooldown started nothing then');
  assert.equal(e.state.meleeKind, MELEE_KIND.STAB, 'the buffered stab, not the held FIRE\'s slash');
  e.step(FIRE | ADS, ticks(stab.cooldown));
  assert.deepEqual(e.when('meleeStart', te), [1, 1 + gap, 1 + gap + ticks(stab.cooldown)]);
  assert.equal(e.state.meleeKind, MELEE_KIND.SLASH, 'then the held FIRE slashes again');

  // Held through the draw, like the trigger of an automatic: the first slash comes on the tick the
  // knife is up. Nothing while it comes up.
  const c = actor('kr7');
  c.cmd.slot = KNIFE_SLOT;
  c.step(0, 1 + ticks(WEAPONS.kr7.holsterTime));
  assert.ok(c.state.slot === KNIFE_SLOT && c.state.switchTimer > 0, 'the knife is coming up');
  const tc = c.tick;
  c.step(FIRE, ticks(MELEE.drawTime));
  assert.deepEqual([c.when('switchEnd', tc), c.when('meleeStart', tc)], [[ticks(MELEE.drawTime)], [ticks(MELEE.drawTime)]], 'the slash on the tick the draw ends');
  assert.equal(c.count('fired'), 0);

  // A gun ignores it: FIRE held on the kr7 fires the kr7, it never slashes.
  const d = actor('kr7');
  d.step(FIRE, 60);
  assert.ok(d.count('fired') > 5 && d.count('meleeStart') === 0);
});

test('melee press buffer: a press after the strike starts its attack on the exact tick the cooldown ends', () => {
  const slash = meleeParams(MELEE_KIND.SLASH);
  const stab = meleeParams(MELEE_KIND.STAB);
  const gap = ticks(slash.cooldown);
  /** meleeStart ticks (since `since`) with the kind each one started. */
  const starts = (since) => {
    const kinds = [];
    return { kinds, each: (out, s, tick) => out.meleeStart && kinds.push([tick - since, s.meleeKind]) };
  };

  // Slash, then the stab pressed 0.3 s later (FIRE let go, the slash struck at 0.2 s): the stab starts on the tick the slash's
  // cooldown ends, exactly where a press on that tick would put it, and strikes its own strikeDelay later.
  const a = drawKnife(actor('kr7'));
  const ta = a.tick;
  const sa = starts(ta);
  a.step(FIRE, 1, sa.each);
  a.step(0, ticks(0.3) - 1, sa.each);
  a.step(ADS, 1, sa.each);
  assert.ok(!a.out.meleeStart && a.state.meleeBuffer === MELEE_KIND.STAB + 1, '0.3 s after the slash: the stab is remembered');
  a.step(0, gap + ticks(stab.cooldown), sa.each);
  assert.deepEqual(sa.kinds, [[1, MELEE_KIND.SLASH], [1 + gap, MELEE_KIND.STAB]], 'the stab on the cooldown-end tick');
  assert.deepEqual(a.when('meleeStrike', ta), [1 + ticks(slash.strikeDelay), 1 + gap + ticks(stab.strikeDelay)]);
  assert.equal(a.state.meleeBuffer, 0, 'consumed');

  // V during a stab's cooldown is a quick melee as that cooldown ends (it used to be lost).
  const b = drawKnife(actor('kr7'));
  const tb = b.tick;
  const sb = starts(tb);
  b.step(ADS, 1, sb.each);
  b.step(0, ticks(stab.swingTime), sb.each);
  b.step(MELEE_BTN, 1, sb.each);
  assert.equal(b.state.meleeBuffer, MELEE_KIND.QUICK + 1);
  b.step(0, ticks(stab.cooldown), sb.each);
  assert.deepEqual(sb.kinds, [[1, MELEE_KIND.STAB], [1 + ticks(stab.cooldown), MELEE_KIND.QUICK]]);
  // ... and from a gun: V during the quick melee's own cooldown.
  const g = actor('kr7');
  const tg = g.tick;
  g.step(MELEE_BTN, 1);
  g.step(0, ticks(MELEE.strikeDelay) + 2);
  g.step(MELEE_BTN, 1);
  g.step(0, ticks(MELEE.cooldown));
  assert.deepEqual(g.when('meleeStart', tg), [1, 1 + ticks(MELEE.cooldown)], 'a gun\'s V is remembered too');

  // The latest press wins: stab, then V, then slash, all after the strike: the slash. Pressed the other way round: the stab.
  for (const [order, want] of [[[ADS, MELEE_BTN, FIRE], MELEE_KIND.SLASH], [[FIRE, MELEE_BTN, ADS], MELEE_KIND.STAB], [[ADS, FIRE, MELEE_BTN], MELEE_KIND.QUICK]]) {
    const c = drawKnife(actor('kr7'));
    const tc = c.tick;
    c.step(FIRE, 1);
    c.step(0, ticks(slash.strikeDelay) + 1);
    for (const button of order) {
      c.step(button, 1);
      assert.equal(c.state.meleeBuffer, (button === FIRE ? MELEE_KIND.SLASH : button === ADS ? MELEE_KIND.STAB : MELEE_KIND.QUICK) + 1, 'each press replaces the last');
      c.step(0, 1);
    }
    c.step(0, gap);
    assert.deepEqual(c.when('meleeStart', tc), [1, 1 + gap]);
    assert.equal(c.state.meleeKind, want, `latest press wins (${want})`);
  }
  // A press on the cooldown-end tick itself is later still: it wins over the remembered one.
  const d = drawKnife(actor('kr7'));
  d.step(FIRE, 1);
  d.step(0, gap - 2);
  d.step(ADS, 1);
  d.step(MELEE_BTN, 1);
  assert.ok(d.out.meleeStart && d.state.meleeKind === MELEE_KIND.QUICK && d.state.meleeBuffer === 0, 'the V on the tick wins; the stab is gone');

  // A press during the wind-up, or on the strike tick itself, is dropped as before: nothing follows.
  // The slash starts on tick 1 and strikes on tick 1 + strikeDelay (7); only a press after that tick counts.
  const strikeTick = 1 + ticks(slash.strikeDelay);
  for (const [at, kept, label] of [[3, false, 'the wind-up'], [strikeTick, false, 'the strike tick'], [strikeTick + 1, true, 'the tick after the strike']]) {
    const w = drawKnife(actor('kr7'));
    const tw = w.tick;
    w.step(FIRE, 1);
    w.step(0, at - 2);
    w.step(ADS, 1);
    assert.equal(w.tick - tw, at);
    assert.deepEqual(w.when('meleeStrike', tw), at >= strikeTick ? [strikeTick] : []);
    assert.equal(w.state.meleeBuffer, kept ? MELEE_KIND.STAB + 1 : 0, `ADS on ${label} (tick ${at})`);
    w.step(0, gap * 2);
    assert.deepEqual(w.when('meleeStart', tw), kept ? [1, 1 + gap] : [1], `ADS on ${label}`);
  }

  // A switch clears it: a stab remembered, then 1 (after the swing): the gun comes up, no attack.
  const s = drawKnife(actor('kr7'));
  const ts = s.tick;
  s.step(FIRE, 1);
  s.step(0, ticks(slash.strikeDelay) + 2);
  s.step(ADS, 1);
  assert.equal(s.state.meleeBuffer, MELEE_KIND.STAB + 1);
  s.step(0, ticks(slash.swingTime) - ticks(slash.strikeDelay) - 2);
  assert.ok(!isMeleeSwinging(s.state) && s.state.meleeTimer > 0, 'the swing is over, the cooldown is not');
  s.cmd.slot = 0;
  s.step(0, 1);
  assert.ok(s.out.switchStart && s.state.meleeBuffer === 0, 'the switch forgets the stab');
  s.step(MELEE_BTN, 1);
  assert.ok(s.state.meleeTimer > 0 && s.state.meleeBuffer === 0, 'and a V during the holster, still inside the cooldown, is not remembered');
  s.step(0, 1 + ticks(MELEE.holsterTime) + ticks(WEAPONS.kr7.drawTime));
  assert.deepEqual(s.when('meleeStart', ts), [1], 'no stab, not even with the gun up');
  assert.ok(s.state.slot === 0 && s.state.switchTimer === 0);

  // No longer possible on the cooldown tick: a V remembered, then a grenade still in the hands as the
  // cooldown ends. The V is dropped there (not kept for later).
  const n = actor('kr7');
  const tn = n.tick;
  n.step(MELEE_BTN, 1);
  n.step(0, ticks(MELEE.strikeDelay) + 2);
  n.step(MELEE_BTN, 1);
  n.step(0, ticks(MELEE.swingTime));
  n.step(TACTICAL, 1);
  assert.ok(n.out.equipStart && n.state.meleeBuffer === MELEE_KIND.QUICK + 1, 'a flash thrown after the swing, the V still remembered');
  const end = tn + 1 + ticks(MELEE.cooldown);
  n.step(0, end - n.tick - 1);
  assert.ok(n.state.meleeTimer > 0 && n.state.meleeBuffer === MELEE_KIND.QUICK + 1);
  n.step(0, 1);
  assert.ok(n.state.meleeTimer === 0 && n.state.equipPhase !== EQUIP_PHASE.NONE, 'the cooldown ends with the grenade in the hands');
  assert.ok(!n.out.meleeStart && n.state.meleeBuffer === 0, 'the V is dropped on the cooldown tick');
  n.step(0, ticks(THROW_WINDUP + THROW_RECOVER) + 5);
  assert.deepEqual(n.when('meleeStart', tn), [1], 'never swung');
  // The rules a fresh press meets are met again on the cooldown tick, whatever the state holds: a
  // remembered slash or stab with a gun in the hands, or with the knife still coming up, is dropped.
  // (In play a switch has already cleared it; these states are set by hand.)
  for (const [label, knife] of [['a gun in the hands', false], ['the knife being drawn', true]]) {
    const x = actor('kr7');
    if (knife) {
      x.state.slot = KNIFE_SLOT;
      x.state.switchTimer = MELEE.drawTime;
      x.cmd.slot = KNIFE_SLOT;
    }
    Object.assign(x.state, { meleeKind: MELEE_KIND.SLASH, meleeTimer: DT, meleeBuffer: MELEE_KIND.STAB + 1 });
    x.step(0, 1);
    assert.ok(x.state.nextSlot === -1 && x.state.slot === (knife ? KNIFE_SLOT : 0), `${label}: no switch involved`);
    assert.ok(x.state.meleeTimer === 0 && !x.out.meleeStart && x.state.meleeBuffer === 0, `${label}: the stab is dropped`);
  }

  // Death and spawn clear it.
  const k = drawKnife(actor('kr7'));
  k.step(FIRE, 1);
  k.step(0, ticks(slash.strikeDelay) + 2);
  k.step(ADS, 1);
  assert.equal(k.state.meleeBuffer, MELEE_KIND.STAB + 1);
  killPlayerState(k.state);
  assert.equal(k.state.meleeBuffer, 0, 'killPlayerState');
  k.state.meleeBuffer = MELEE_KIND.STAB + 1;
  resetForSpawn(k.state, 0, 0, 0, EAST, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  assert.equal(k.state.meleeBuffer, 0, 'resetForSpawn');
  // Equipment is never remembered: LETHAL / TACTICAL pressed during a melee cooldown leave the buffer empty.
  const q = actor('kr7');
  q.step(MELEE_BTN, 1);
  q.step(0, ticks(MELEE.strikeDelay) + 2);
  q.step(LETHAL | TACTICAL, 1);
  assert.equal(q.state.meleeBuffer, 0);
});

test('on the knife there is no ADS, no reload and no shot', () => {
  const a = drawKnife(actor('kr7'));
  // Partly and fully empty magazines: on a gun either would reload (the empty one by itself).
  a.state.ammo[0] = 0;
  a.state.ammo[1] = 3;
  const before = JSON.stringify([a.state.ammo, a.state.reserve]);
  const quiet = (out, s) => {
    assert.ok(!s.aiming && s.adsProgress === 0 && !out.adsIn && !out.adsOut, 'no ADS on the knife');
    assert.ok(s.reloadPhase === RELOAD.NONE && !out.reloadStart && !out.reloadInsert && !out.dryFire, 'no reload on the knife');
    assert.ok(!out.fired && !out.cycleStart && s.fireBuffer === 0, 'no shot on the knife');
  };
  // ADS held far past the stab it starts (two of its cooldowns): the hands are free again, and still no aim.
  const stab = meleeParams(MELEE_KIND.STAB);
  a.step(ADS, 1, quiet);
  assert.ok(a.out.meleeStart && a.state.meleeKind === MELEE_KIND.STAB, 'the ADS press is the stab');
  a.step(ADS, ticks(stab.cooldown) * 2 + 30, quiet);
  assert.equal(a.count('meleeStart'), 1);
  assert.ok(!isMeleeSwinging(a.state) && a.state.meleeTimer === 0);
  // R alone, R with ADS held, R between fire presses: nothing.
  a.step(0, 1, quiet);
  a.step(RELOAD_BTN, 30, quiet);
  for (let i = 0; i < 240; i++) a.step(i % 4 === 0 ? FIRE | RELOAD_BTN : i % 4 === 2 ? RELOAD_BTN | ADS : 0, 1, quiet);
  assert.ok(a.count('meleeStart') > 3, 'the presses did attack');
  assert.equal(JSON.stringify([a.state.ammo, a.state.reserve]), before, 'not a round moved');
  assertGunArrays(a.state);
  assert.deepEqual([canFire(a.state), reloadProgress(a.state), currentSpread(a.state)], [false, 0, 0]);
  // Back on the primary, its empty magazine reloads by itself as soon as the gun is up.
  a.step(0, ticks(MELEE.cooldown));
  a.cmd.slot = 0;
  a.step(0, 1 + ticks(MELEE.holsterTime) + ticks(WEAPONS.kr7.drawTime) + 1);
  assert.ok(a.state.slot === 0 && a.state.reloadPhase === RELOAD.MAG && a.count('reloadStart') === 1);
});

test('V is a quick melee from any slot, the knife included', () => {
  for (const slot of [0, 1, KNIFE_SLOT]) {
    const a = actor('kr7');
    if (slot === KNIFE_SLOT) drawKnife(a);
    else if (slot === 1) {
      a.cmd.slot = 1;
      a.step(0, 1 + ticks(WEAPONS.kr7.holsterTime) + ticks(WEAPONS.p9.drawTime));
      assert.ok(a.state.slot === 1 && a.state.switchTimer === 0);
    }
    a.step(MELEE_BTN, 1);
    const t = a.tick;
    assert.ok(a.out.meleeStart, `slot ${slot}: V swings`);
    assert.deepEqual([a.state.meleeKind, a.state.meleeTimer], [MELEE_KIND.QUICK, MELEE.cooldown], `slot ${slot}: a quick melee`);
    a.step(0, ticks(MELEE.swingTime) - 1, (out, s) => assert.ok(isMeleeSwinging(s)));
    a.step(0, 1);
    assert.ok(!isMeleeSwinging(a.state), `slot ${slot}: the quick melee keeps its ${MELEE.swingTime} s swing`);
    a.step(0, ticks(MELEE.cooldown));
    assert.deepEqual(a.when('meleeStrike', t), [ticks(MELEE.strikeDelay)], `slot ${slot}: the quick strike`);
    assert.equal(a.state.slot, slot, 'a quick melee keeps the weapon in the hands');
    // V together with fire and ADS: still the quick melee (on the knife too).
    a.step(0, 1);
    a.step(MELEE_BTN | FIRE | ADS, 1);
    assert.ok(a.out.meleeStart && a.state.meleeKind === MELEE_KIND.QUICK && !a.out.fired);
  }
  // V while the knife is still being drawn works, like V during any draw; the slash waits for the knife.
  const b = actor('kr7');
  b.cmd.slot = KNIFE_SLOT;
  b.step(0, 1 + ticks(WEAPONS.kr7.holsterTime) + 2);
  assert.ok(b.state.slot === KNIFE_SLOT && b.state.switchTimer > 0);
  b.step(FIRE, 1);
  assert.ok(!b.out.meleeStart, 'no slash during the draw');
  b.step(MELEE_BTN, 1);
  assert.ok(b.out.meleeStart && b.state.meleeKind === MELEE_KIND.QUICK, 'V during the draw');
});

test('a reload in progress is aborted by switching to the knife, nothing inserted is lost', () => {
  const def = WEAPONS.kr7;
  // Before the insert: the magazine is untouched.
  const a = actor('kr7');
  a.state.ammo[0] = 7;
  a.step(RELOAD_BTN, 1);
  a.step(0, ticks(def.reloadAmmoAt) - 2);
  assert.ok(a.state.reloadPhase === RELOAD.MAG && !a.state.reloadInserted);
  a.cmd.slot = KNIFE_SLOT;
  a.step(0, 1);
  assert.ok(a.out.reloadCancel && a.out.switchStart && a.out.switchTo === KNIFE_SLOT && a.state.reloadPhase === RELOAD.NONE && a.state.reloadTimer === 0);
  assert.deepEqual([a.state.ammo[0], a.state.reserve[0]], [7, def.reserve]);
  // After the insert: the rounds stay in, on the knife and back on the gun.
  const b = actor('kr7');
  b.state.ammo[0] = 7;
  b.step(RELOAD_BTN, 1);
  b.step(0, ticks(def.reloadAmmoAt));
  assert.ok(b.state.reloadInserted && b.state.reloadPhase === RELOAD.MAG);
  const kept = [def.magSize, def.reserve - (def.magSize - 7)];
  assert.deepEqual([b.state.ammo[0], b.state.reserve[0]], kept);
  b.cmd.slot = KNIFE_SLOT;
  b.step(0, 1);
  assert.ok(b.out.reloadCancel && b.state.reloadPhase === RELOAD.NONE);
  b.step(FIRE, ticks(def.holsterTime) + ticks(MELEE.drawTime) + 60);
  assert.equal(b.state.slot, KNIFE_SLOT);
  assert.ok(b.count('meleeStart') >= 2 && b.count('fired') === 0, 'FIRE on the knife slashes (held: again and again), it never fires the gun');
  // Let go, and let the last slash run out (no switch starts during a swing).
  b.step(0, ticks(meleeParams(MELEE_KIND.SLASH).cooldown));
  b.cmd.slot = 0;
  b.step(0, 1 + ticks(MELEE.holsterTime) + ticks(def.drawTime));
  assert.ok(b.state.slot === 0 && canFire(b.state));
  assert.deepEqual([b.state.ammo[0], b.state.reserve[0]], kept);
  assert.deepEqual([b.count('reloadStart'), b.count('reloadInsert'), b.count('reloadEnd')], [1, 1, 0]);
  // A shell reload: the shells already loaded stay in.
  const shell = WEAPONS.hammer;
  const c = actor('hammer');
  c.state.ammo[0] = 1;
  c.step(RELOAD_BTN, 1);
  c.step(0, ticks(shell.reloadStartTime) + ticks(shell.shellTime) * 2);
  assert.ok(c.state.reloadPhase === RELOAD.SHELL_LOOP && c.state.ammo[0] > 1, 'some shells are in');
  const shells = [c.state.ammo[0], c.state.reserve[0]];
  c.cmd.slot = KNIFE_SLOT;
  c.step(0, 1);
  assert.ok(c.out.reloadCancel && c.state.reloadPhase === RELOAD.NONE);
  assert.deepEqual([c.state.ammo[0], c.state.reserve[0]], shells);
  assert.equal(c.state.ammo[0] + c.state.reserve[0], 1 + shell.reserve, 'no shell lost or made');
});

test('a grenade thrown from the knife slot returns the hands to the knife', () => {
  for (const [button, kind] of [[TACTICAL, EQUIP_KIND.TACTICAL], [LETHAL, EQUIP_KIND.LETHAL]]) {
    const a = drawKnife(actor('kr7'));
    const since = a.tick;
    a.step(button, 1);
    assert.equal(a.out.equipStart, kind);
    // The whole throw: fire and ADS presses every tick do nothing, and the slot never changes.
    for (let i = 0; i < 200 && a.state.equipPhase !== EQUIP_PHASE.NONE; i++) {
      const btn = kind === EQUIP_KIND.LETHAL && i < 20 ? LETHAL : (i % 2 ? FIRE : ADS);
      a.step(btn, 1);
      assert.ok(a.state.slot === KNIFE_SLOT && a.state.nextSlot === -1 && !a.out.meleeStart && !a.out.fired && !a.state.aiming, 'hands busy with the grenade');
    }
    assert.equal(a.count('thrown', since), 1);
    assert.deepEqual([a.state.equipPhase, a.state.slot, a.state.switchTimer], [EQUIP_PHASE.NONE, KNIFE_SLOT, 0]);
    assert.equal(heldWeaponId(a.state), 'knife', 'the hands come back to the knife');
    assert.equal(a.count('switchStart', since) + a.count('switchEnd', since), 0, 'no weapon was drawn');
    // And the knife is ready at once.
    a.step(0, 1);
    a.step(FIRE, 1);
    assert.ok(a.out.meleeStart && a.state.meleeKind === MELEE_KIND.SLASH);
  }
});

test('a spawn always starts on the primary', () => {
  const loadout = { primary: 'kr7', secondary: 'p9', tactical: 'flash' };
  // Killed mid-slash with the knife out, then respawned.
  const a = drawKnife(actor('kr7'));
  a.step(FIRE, 1);
  assert.ok(a.state.slot === KNIFE_SLOT && a.state.meleeKind === MELEE_KIND.SLASH && a.state.meleeTimer > 0);
  killPlayerState(a.state);
  assert.deepEqual([a.state.meleeTimer, a.state.meleeKind], [0, MELEE_KIND.QUICK], 'death stops the swing');
  resetForSpawn(a.state, 0, 0, 0, EAST, loadout);
  assert.deepEqual([a.state.slot, a.state.nextSlot, a.state.switchTimer], [0, -1, WEAPONS.kr7.drawTime], 'the primary is being drawn');
  assert.equal(heldWeaponId(a.state), 'kr7');
  // From any knife state at all: mid-holster towards the knife, or with the knife already up.
  for (const [slot, nextSlot] of [[KNIFE_SLOT, -1], [0, KNIFE_SLOT], [KNIFE_SLOT, 1]]) {
    const s = createPlayerState(3);
    Object.assign(s, { alive: true, slot, nextSlot, switchTimer: 0.1, meleeKind: MELEE_KIND.STAB, meleeTimer: 0.5 });
    resetForSpawn(s, 1, 0, 2, 0, loadout);
    assert.deepEqual([s.slot, s.nextSlot, s.switchTimer, s.meleeKind, s.meleeTimer], [0, -1, WEAPONS.kr7.drawTime, MELEE_KIND.QUICK, 0], `from slot ${slot} / next ${nextSlot}`);
  }
});

test('holding the knife the player moves at MELEE.speedMult', () => {
  const near = (v, want) => Math.abs(v - want) < 1e-9;
  const a = drawKnife(actor('kr7'));
  a.step(FORWARD, 60);
  assert.ok(near(hspeed(a.state), MOVE.WALK_SPEED * MELEE.speedMult), `walks at ${hspeed(a.state)}`);
  a.step(FORWARD | SPRINT, 60);
  assert.ok(a.state.sprinting && near(hspeed(a.state), MOVE.SPRINT_SPEED * MELEE.speedMult), `sprints at ${hspeed(a.state)}`);
  a.step(FORWARD | CROUCH, 60);
  assert.ok(a.state.crouched && !a.state.sliding && near(hspeed(a.state), MOVE.CROUCH_SPEED * MELEE.speedMult), `crouch-walks at ${hspeed(a.state)}`);
  // A gun moves at its own mobility.
  const b = actor('bulwark');
  b.step(FORWARD, 60);
  assert.ok(near(hspeed(b.state), MOVE.WALK_SPEED * WEAPONS.bulwark.mobility));
  assert.ok(MELEE.speedMult >= Math.max(...WEAPON_LIST.map((w) => w.mobility)), 'the knife is at least as quick as the quickest gun');
});

// ------------------------------------------------------------ grenades ----
test('tactical grenade: wind-up, release with the documented velocity, recovery, counts', () => {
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

test('frag: tap to ready, tap again to cook, press to throw; hold-release throws pin-in; C cooks while aiming', () => {
  const eq = EQUIPMENT.frag;
  // Tap to ready (latched in hand, pin in), tap again to cook, let it burn, press to throw cooked.
  const a = actor('kr7');
  a.step(LETHAL, 1);
  assert.equal(a.out.equipStart, EQUIP_KIND.LETHAL);
  assert.deepEqual([a.state.equipPhase, a.state.equipKind, a.state.cookTimer], [EQUIP_PHASE.COOK, EQUIP_KIND.LETHAL, 0]);
  a.step(0, 1);
  assert.deepEqual([a.state.equipPhase, a.state.cookTimer], [EQUIP_PHASE.COOK, 0], 'quick tap latches ready, pin in');
  assert.ok(!a.out.thrown && !canFire(a.state));
  a.step(LETHAL, 1);
  assert.ok(a.state.cookTimer > 0, 'second press pulls the pin');
  a.step(0, 1);
  a.step(0, 60, (out, s) => assert.ok(s.equipPhase === EQUIP_PHASE.COOK && !out.thrown && !canFire(s)));
  assert.ok(Math.abs(a.state.cookTimer - 62 * DT) < 1e-9, `cookTimer ${a.state.cookTimer}`);
  const cookedBefore = a.state.cookTimer;
  a.step(LETHAL, 1);
  const release = a.tick;
  assert.equal(a.state.equipPhase, EQUIP_PHASE.WINDUP);
  let action = null;
  a.step(0, 40, (out) => {
    if (out.thrown) action = { ...out.throwAction };
  });
  assert.deepEqual(a.when('thrown', release), [ticks(THROW_WINDUP)]);
  const cooked = cookedBefore + ticks(THROW_WINDUP) * DT;
  assert.ok(Math.abs(action.fuse - (eq.fuse - cooked)) < 1e-9, `fuse ${action.fuse}: ${eq.fuse} minus ${cooked} s in the hand`);
  assert.equal(action.kind, 'frag');
  assert.deepEqual([a.state.lethalCount, a.state.tacticalCount], [0, EQUIPMENT.flash.count]);
  assert.equal(a.state.equipPhase, EQUIP_PHASE.NONE);
  a.step(LETHAL, 1);
  assert.equal(a.out.equipStart, 0, 'no second frag');
  // Hold to aim (pin in, cookTimer stays 0), release throws with the full fuse.
  const b = actor('kr7');
  b.step(LETHAL, 1);
  b.step(LETHAL, 60, (out, s) => assert.ok(s.equipPhase === EQUIP_PHASE.COOK && s.cookTimer === 0 && !out.thrown && !canFire(s)));
  b.step(0, 1);
  assert.equal(b.state.equipPhase, EQUIP_PHASE.WINDUP, 'release after a hold throws');
  let quick = null;
  b.step(0, 30, (out) => {
    if (out.thrown) quick = out.throwAction.fuse;
  });
  assert.ok(Math.abs(quick - eq.fuse) < 1e-9, `pin-in throw fuse ${quick}`);
  // Cook and leave it: detonates at the eye, without velocity, when the fuse expires.
  const c = actor('kr7');
  c.step(LETHAL, 1);
  c.step(0, 1);
  c.step(LETHAL, 1);
  const t = c.tick; // the cook-entry tick already burned its first tick
  let boom = null;
  c.step(0, 250, (out, s) => {
    if (out.thrown) boom = { ...out.throwAction, eye: s.y + eyeHeight(s.crouchT) };
  });
  assert.deepEqual(c.when('thrown', t), [ticks(eq.fuse) - 1]);
  assert.deepEqual([boom.fuse, boom.vx, boom.vy, boom.vz], [0, 0, 0, 0]);
  assert.deepEqual([boom.ox, boom.oy, boom.oz], [c.state.x, boom.eye, c.state.z]);
  assert.equal(c.state.lethalCount, 0);
  assert.equal(c.state.equipPhase, EQUIP_PHASE.NONE, 'and the hands recover');
  // Press a moment before the fuse ends: thrown with whatever is left (never negative).
  const d = actor('kr7');
  d.step(LETHAL, 1);
  d.step(0, 1);
  d.step(LETHAL, 1);
  d.step(0, ticks(eq.fuse) - 5);
  d.step(LETHAL, 1);
  assert.equal(d.state.equipPhase, EQUIP_PHASE.WINDUP);
  let late = -1;
  d.step(0, 30, (out) => {
    if (out.thrown) late = out.throwAction.fuse;
  });
  assert.equal(late, 0);
  // C while aiming cooks without a second G press; releasing after the hold throws cooked.
  const e = actor('kr7');
  e.step(LETHAL, 1);
  e.step(LETHAL, 30, (out, s) => assert.ok(s.cookTimer === 0 && !out.thrown));
  e.step(LETHAL | CROUCH, 30, (out, s) => assert.ok(s.equipPhase === EQUIP_PHASE.COOK && !out.thrown));
  assert.ok(e.state.cookTimer > 0.4, `C while aiming cooks (${e.state.cookTimer})`);
  const eCooked = e.state.cookTimer;
  e.step(0, 1);
  assert.equal(e.state.equipPhase, EQUIP_PHASE.WINDUP, 'release after C-cook throws');
  let eFuse = null;
  e.step(0, 40, (out) => { if (out.thrown) eFuse = out.throwAction.fuse; });
  assert.ok(Math.abs(eFuse - (eq.fuse - eCooked - DT - ticks(THROW_WINDUP) * DT)) < 1e-9, `C-cook fuse ${eFuse}`);
});

test('frag: switching away puts a pin-in ready frag back; a cooking frag cannot be put away (CRITIQUE 8.1 residual)', () => {
  const eq = EQUIPMENT.frag;
  // Tap to ready (latched, pin in): a weapon switch cancels the ready, the frag is not spent.
  const a = actor('kr7');
  a.step(LETHAL, 1);
  a.step(0, 1);
  assert.deepEqual([a.state.equipPhase, a.state.equipKind, a.state.cookTimer], [EQUIP_PHASE.COOK, EQUIP_KIND.LETHAL, 0], 'latched ready, pin in');
  a.cmd.slot = 1;
  a.step(0, 1);
  assert.ok(a.out.switchStart && a.out.switchTo === 1 && a.state.nextSlot === 1, 'the switch starts');
  assert.deepEqual([a.state.equipPhase, a.state.equipKind, a.state.equipTimer, a.state.cookTimer], [EQUIP_PHASE.NONE, EQUIP_KIND.NONE, 0, 0], 'the ready frag is put back');
  assert.equal(a.state.lethalCount, eq.count, 'the frag is not spent');
  assert.equal(a.count('thrown'), 0, 'nothing was thrown');
  a.step(0, ticks(WEAPONS.kr7.holsterTime) + ticks(WEAPONS.p9.drawTime) + 2);
  assert.ok(a.state.slot === 1 && a.state.equipPhase === EQUIP_PHASE.NONE && canFire(a.state), 'the sidearm is up and usable');
  // Aiming (pin in, still held) can be put away the same way.
  const b = actor('kr7');
  b.step(LETHAL, 30);
  assert.ok(b.state.equipPhase === EQUIP_PHASE.COOK && b.state.cookTimer === 0, 'aiming, pin in');
  b.cmd.slot = KNIFE_SLOT;
  b.step(LETHAL, 1);
  assert.ok(b.out.switchStart && b.state.equipPhase === EQUIP_PHASE.NONE && b.state.lethalCount === eq.count, 'aiming put away');
  // Once the pin is pulled the fuse is burning: no switch, the throw is committed.
  const c = actor('kr7');
  c.step(LETHAL, 1);
  c.step(0, 1);
  c.step(LETHAL, 1);
  assert.ok(c.state.cookTimer > 0, 'cooking');
  c.cmd.slot = 1;
  c.step(0, 30, (out, s) => assert.ok(!out.switchStart && s.nextSlot === -1 && s.equipPhase === EQUIP_PHASE.COOK, 'a cooking frag cannot be switched away'));
  assert.equal(c.count('thrown'), 0);
});

test('a grenade thrown while hugging a wall starts in free space and comes back off the wall', () => {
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
test('fuzz: random inputs never break ammo accounting, cadence, timers or the action protocol', () => {
  const world = yard();
  const rng = mulberry32(600613);
  let stabs = 0;
  let heldSlashes = 0;
  let buffered = 0;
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
    const kinds = [0, 0, 0];
    let knifeTicks = 0;
    for (let i = 1; i <= 25000; i++) {
      if (rng() < 0.1) {
        buttons = 0;
        for (const bit of [FORWARD, SPRINT, CROUCH, JUMP, FIRE, FIRE, ADS, RELOAD_BTN, MELEE_BTN, LETHAL, TACTICAL]) if (rng() < 0.25) buttons |= bit;
        if (rng() < 0.15) cmd.slot = (cmd.slot + 1 + Math.floor(rng() * 2)) % 3; // primary, sidearm, knife
        cmd.yaw = rng() * 6 - 3;
        cmd.pitch = rng() - 0.5;
      }
      cmd.seq = i;
      cmd.buttons = rng() < 0.5 ? buttons : buttons ^ (rng() < 0.3 ? FIRE : 0);
      copyPlayerState(prev, s);
      stepPlayer(s, cmd, world, DT, resetSimOut(out));
      const label = `${def.id} tick ${i}`;
      const slotDef = heldGunDef(s); // null while the knife is out
      assertGunArrays(s, label);
      // Ammo: integers in range, and every round is accounted for.
      for (const k of [0, 1]) {
        assert.ok(Number.isInteger(s.ammo[k]) && s.ammo[k] >= 0 && s.ammo[k] <= WEAPONS[s.weapons[k]].magSize, `${label}: ammo[${k}] = ${s.ammo[k]}`);
        assert.ok(Number.isInteger(s.reserve[k]) && s.reserve[k] >= 0, `${label}: reserve[${k}]`);
      }
      if (out.fired) {
        const k = prev.slot;
        assert.ok(k !== KNIFE_SLOT && slotDef !== null, `${label}: a shot from the knife`);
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
      assert.ok(s.fireCooldown >= -DT - 1e-12 && s.fireCooldown <= (slotDef ? slotDef.fireInterval : 0) + 1e-9, `${label}: fireCooldown ${s.fireCooldown}`);
      assert.ok(s.fireBuffer <= FIRE_BUFFER && s.bloom <= (slotDef ? slotDef.bloomMax : 0) + 1e-12 && s.meleeTimer <= meleeParams(s.meleeKind).cooldown && s.cookTimer <= EQUIPMENT.frag.fuse + DT);
      if (s.slot === KNIFE_SLOT) {
        knifeTicks++;
        assert.ok(!s.aiming && s.adsProgress === 0 && s.reloadPhase === RELOAD.NONE && s.fireBuffer === 0 && !out.dryFire && !out.reloadStart, `${label}: the knife has no ADS, reload or trigger`);
      }
      // Reload protocol.
      if (out.reloadStart) assert.ok(slotDef !== null && prev.reloadPhase === RELOAD.NONE && s.reloadPhase !== RELOAD.NONE && s.ammo[s.slot] < slotDef.magSize && s.reserve[s.slot] > 0, `${label}: reloadStart`);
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
        if (!out.switchStart) assert.ok(s.nextSlot === -1 && s.switchTimer === (slotDef ? slotDef.drawTime : MELEE.drawTime), `${label}: the draw starts`);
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
      // The melee press buffer: 0 or a kind + 1, only while a cooldown runs and no holster is under way.
      assert.ok([0, 1, 2, 3].includes(s.meleeBuffer), `${label}: meleeBuffer ${s.meleeBuffer}`);
      if (s.meleeBuffer !== 0) {
        assert.ok(s.meleeTimer > 0 && s.nextSlot < 0 && !out.meleeStart, `${label}: a buffered press outside a cooldown`);
        // Only a press after the strike tick is remembered, so never during the wind-up.
        const p = meleeParams(s.meleeKind);
        assert.ok(s.meleeTimer <= p.cooldown - p.strikeDelay + 1e-9, `${label}: remembered before the strike`);
      }
      if (out.meleeStart) {
        swings++;
        kinds[s.meleeKind]++;
        assert.equal(s.meleeTimer, meleeParams(s.meleeKind).cooldown, `${label}: meleeStart`);
        if (s.meleeKind !== MELEE_KIND.QUICK) assert.ok(s.slot === KNIFE_SLOT && s.switchTimer === 0, `${label}: a slash or stab needs the knife up`);
        // What starts each kind: a press on this tick; else a press remembered during the cooldown that
        // just ended (prev.meleeBuffer, consumed now); else, for the slash only, a held FIRE.
        const pressed = cmd.buttons & ~prev.prevButtons;
        // A press that asks for an attack: V anywhere, FIRE or ADS with the knife up (on a gun they shoot and aim).
        const knifeUp = s.slot === KNIFE_SLOT && s.switchTimer === 0;
        const anyPress = (pressed & MELEE_BTN) !== 0 || (knifeUp && (pressed & (FIRE | ADS)) !== 0);
        const remembered = !anyPress && prev.meleeBuffer === s.meleeKind + 1;
        if (remembered) buffered++;
        assert.equal(s.meleeBuffer, 0, `${label}: the buffer is consumed when an attack starts`);
        if (s.meleeKind === MELEE_KIND.QUICK) assert.ok((pressed & MELEE_BTN) !== 0 || remembered, `${label}: a quick melee without a V press`);
        if (s.meleeKind === MELEE_KIND.STAB) assert.ok(((pressed & ADS) !== 0 && (pressed & (FIRE | MELEE_BTN)) === 0) || remembered, `${label}: a stab without an ADS press`);
        if (s.meleeKind === MELEE_KIND.SLASH) {
          assert.ok(((pressed & FIRE) !== 0 && (pressed & MELEE_BTN) === 0) || remembered || (!anyPress && prev.meleeBuffer === 0 && (cmd.buttons & FIRE) !== 0), `${label}: a slash without FIRE`);
          if (!anyPress && !remembered) heldSlashes++;
        }
      }
      if (out.meleeStrike) strikes++;
      assert.ok(swings - strikes === 0 || swings - strikes === 1, `${label}: one strike per swing`);
      if (out.dryFire) assert.ok(s.ammo[prev.slot] === 0 || out.reloadInsert || out.reloadStart, `${label}: dryFire`);
    }
    assert.ok(fired[0] + fired[1] > 20, `${def.id}: the fuzz did shoot (${fired})`);
    assert.equal(throws, 1 + EQUIPMENT[s.tactical].count, `${def.id}: every grenade was thrown exactly once`);
    assert.ok(swings > 10);
    assert.ok(knifeTicks > 2000 && kinds[MELEE_KIND.SLASH] > 10 && kinds[MELEE_KIND.STAB] > 0 && kinds[MELEE_KIND.QUICK] > 10, `${def.id}: the fuzz used the knife (${knifeTicks} ticks, kinds ${kinds})`);
    stabs += kinds[MELEE_KIND.STAB];
  }
  // A stab needs an ADS press with no fire press on the knife, which this stream makes rare.
  assert.ok(stabs > 20, `stabs across the arsenal: ${stabs}`);
  assert.ok(heldSlashes > 50, `slashes repeated by a held FIRE across the arsenal: ${heldSlashes}`);
  assert.ok(buffered > 20, `attacks started by a press remembered during a cooldown: ${buffered}`);
});

test('stepWeapons alone needs no world and no movement step', () => {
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
