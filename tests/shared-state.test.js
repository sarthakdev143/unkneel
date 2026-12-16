import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAYER_STATE_FIELDS, createPlayerState, copyPlayerState, clonePlayerState, playerStatesEqual, resetForSpawn, killPlayerState,
  activeWeapon, activeWeaponId, heldWeaponId, heldGunDef, slotWeaponId, playerFlags, createInputCmd, copyInputCmd, createSimOut, resetSimOut, equipmentForKind,
} from '../shared/playerState.js';
import * as playerSim from '../shared/sim/playerSim.js';
import { stepMovement, canStand } from '../shared/sim/movement.js';
import { stepWeapons, currentSpread, canFire, reloadProgress, isMeleeSwinging } from '../shared/sim/weaponSim.js';
import { CollisionWorld, createWorld, createMoveResult, createRayHit, createBulletTrace, traceDamageMul } from '../shared/sim/world.js';
import { rayVsPlayer, rayNearPlayer, createPlayerHit } from '../shared/sim/hitboxes.js';
import { BUTTON, BUTTON_MASK, DT, HEALTH_MAX, SPAWN_PROTECTION, PFLAG, RELOAD, EQUIP_KIND, EQUIP_PHASE, MAX_PENETRATIONS, RAY, KNIFE_SLOT, MELEE_KIND } from '../shared/constants.js';
import { WEAPONS, EQUIPMENT, MELEE } from '../shared/weapons.js';
import { loadMap } from '../shared/maps/index.js';

const LOADOUT = { primary: 'hammer', secondary: 'judge', tactical: 'smoke' };

test('createPlayerState produces exactly the canonical fields', () => {
  const s = createPlayerState(7);
  assert.deepEqual(Object.keys(s), PLAYER_STATE_FIELDS.map((f) => f[0]));
  assert.equal(new Set(PLAYER_STATE_FIELDS.map((f) => f[0])).size, PLAYER_STATE_FIELDS.length);
  assert.equal(s.id, 7);
  assert.equal(s.alive, false);
  assert.deepEqual(s.weapons, ['kr7', 'p9']);
  assert.equal(s.tactical, 'flash');
  assert.deepEqual(s.ammo, [0, 0]);
  assert.notEqual(createPlayerState().ammo, createPlayerState().ammo, 'arrays are not shared');
});

test('copy / clone / equality', () => {
  const a = resetForSpawn(createPlayerState(3), 1.5, 0, -2.25, 0.7, LOADOUT);
  a.vx = 3.3;
  a.ammo[0] = 2;
  const b = clonePlayerState(a);
  assert.ok(playerStatesEqual(a, b));
  assert.notEqual(a.ammo, b.ammo);
  assert.notEqual(a.weapons, b.weapons);
  b.reserve[1] -= 1;
  assert.equal(playerStatesEqual(a, b), false);
  const c = createPlayerState();
  const ammoRef = c.ammo;
  assert.equal(copyPlayerState(c, a), c);
  assert.equal(c.ammo, ammoRef, 'copy reuses the destination arrays');
  assert.ok(playerStatesEqual(a, c));
  for (const [name] of PLAYER_STATE_FIELDS) {
    const d = clonePlayerState(a);
    if (Array.isArray(d[name])) d[name][1] = d[name][1] === 'judge' ? 'p9' : typeof d[name][1] === 'number' ? d[name][1] + 1 : 'p9';
    else if (typeof d[name] === 'boolean') d[name] = !d[name];
    else if (typeof d[name] === 'number') d[name] += 1;
    else d[name] = d[name] === 'smoke' ? 'flash' : 'smoke';
    assert.equal(playerStatesEqual(a, d), false, `equality sees ${name}`);
  }
});

test('resetForSpawn equips the loadout and keeps identity', () => {
  const s = createPlayerState(9);
  s.team = 2;
  s.lastSeq = 4321;
  s.bloom = 1;
  s.reloadPhase = RELOAD.MAG;
  resetForSpawn(s, 10, 3.2, -4, 1.57, LOADOUT);
  assert.equal(s.id, 9);
  assert.equal(s.team, 2);
  assert.equal(s.lastSeq, 4321);
  assert.equal(s.alive, true);
  assert.equal(s.health, HEALTH_MAX);
  assert.equal(s.spawnProt, SPAWN_PROTECTION);
  assert.deepEqual([s.x, s.y, s.z, s.yaw, s.pitch], [10, 3.2, -4, 1.57, 0]);
  assert.equal(s.fallPeakY, 3.2);
  assert.deepEqual(s.weapons, ['hammer', 'judge']);
  assert.equal(s.tactical, 'smoke');
  assert.deepEqual(s.ammo, [WEAPONS.hammer.magSize, WEAPONS.judge.magSize]);
  assert.deepEqual(s.reserve, [WEAPONS.hammer.reserve, WEAPONS.judge.reserve]);
  assert.equal(s.slot, 0);
  assert.equal(s.nextSlot, -1);
  assert.equal(s.switchTimer, WEAPONS.hammer.drawTime);
  assert.equal(s.lethalCount, EQUIPMENT.frag.count);
  assert.equal(s.tacticalCount, EQUIPMENT.smoke.count);
  assert.equal(s.prevButtons, BUTTON_MASK, 'held buttons are not fresh presses after a spawn');
  assert.equal(s.bloom, 0);
  assert.equal(s.reloadPhase, RELOAD.NONE);
  assert.equal(activeWeaponId(s), 'hammer');
  assert.equal(activeWeapon(s), WEAPONS.hammer);
  assert.equal(equipmentForKind(s, EQUIP_KIND.LETHAL), EQUIPMENT.frag);
  assert.equal(equipmentForKind(s, EQUIP_KIND.TACTICAL), EQUIPMENT.smoke);
  assert.equal(equipmentForKind(s, EQUIP_KIND.NONE), null);
});

test('the held-weapon helpers know the knife (slot 2); the old names are aliases', () => {
  const s = resetForSpawn(createPlayerState(3), 0, 0, 0, 0, LOADOUT);
  assert.equal(s.meleeKind, MELEE_KIND.QUICK);
  assert.deepEqual([heldWeaponId(s), heldGunDef(s)], ['hammer', WEAPONS.hammer]);
  s.slot = 1;
  assert.deepEqual([heldWeaponId(s), heldGunDef(s)], ['judge', WEAPONS.judge]);
  s.slot = KNIFE_SLOT;
  assert.deepEqual([heldWeaponId(s), heldGunDef(s)], ['knife', null]);
  assert.deepEqual([slotWeaponId(s, 0), slotWeaponId(s, 1), slotWeaponId(s, KNIFE_SLOT)], ['hammer', 'judge', 'knife']);
  assert.deepEqual([s.weapons.length, s.ammo.length, s.reserve.length], [2, 2, 2], 'the knife has no gun-array entry');
  assert.equal(activeWeaponId, heldWeaponId);
  assert.equal(activeWeapon, heldGunDef);
  // meleeKind and meleeBuffer (protocol 4) are plain networked numbers, stopped by death like the timer.
  assert.deepEqual(PLAYER_STATE_FIELDS.find((f) => f[0] === 'meleeKind'), ['meleeKind', 'n', 0]);
  assert.deepEqual(PLAYER_STATE_FIELDS.find((f) => f[0] === 'meleeBuffer'), ['meleeBuffer', 'n', 0]);
  // downed (protocol 34, teammate revive) is appended after meleeBuffer, which ended the wire
  // since the protocol 31 purge took the old RISE downed: the wire order of every older field
  // is kept, and the new field goes last (perks in 40, crouchDown in 42).
  assert.deepEqual(PLAYER_STATE_FIELDS.slice(-4).map((f) => f[0]), ['meleeBuffer', 'downed', 'perks', 'crouchDown'], 'appended: the wire order of every older field is kept');
  s.meleeKind = MELEE_KIND.STAB;
  s.meleeTimer = 0.4;
  s.meleeBuffer = MELEE_KIND.SLASH + 1;
  killPlayerState(s);
  assert.deepEqual([s.meleeKind, s.meleeTimer, s.meleeBuffer], [MELEE_KIND.QUICK, 0, 0]);
});

test('killPlayerState stops everything but keeps the position', () => {
  const s = resetForSpawn(createPlayerState(2), 4, 0, 5, 0, LOADOUT);
  Object.assign(s, { vx: 3, adsProgress: 1, bloom: 0.02, reloadPhase: RELOAD.SHELL_LOOP, equipPhase: EQUIP_PHASE.COOK, cookTimer: 1, sprinting: true });
  killPlayerState(s);
  assert.equal(s.alive, false);
  assert.equal(s.health, 0);
  assert.deepEqual([s.x, s.y, s.z], [4, 0, 5]);
  assert.deepEqual([s.vx, s.adsProgress, s.bloom, s.reloadPhase, s.equipPhase, s.cookTimer, s.sprinting], [0, 0, 0, 0, 0, 0, false]);
  assert.equal(playerFlags(s, false) & PFLAG.ALIVE, 0);
});

test('playerFlags', () => {
  const s = resetForSpawn(createPlayerState(2), 0, 0, 0, 0, LOADOUT);
  let f = playerFlags(s, false);
  assert.ok(f & PFLAG.ALIVE && f & PFLAG.ON_GROUND && f & PFLAG.SPAWN_PROT && f & PFLAG.SWITCHING);
  assert.equal(f & (PFLAG.FIRING | PFLAG.ADS | PFLAG.RELOADING | PFLAG.CROUCHED | PFLAG.SPRINTING | PFLAG.SLIDING | PFLAG.EQUIP | PFLAG.MELEE), 0);
  Object.assign(s, { crouched: true, sprinting: true, sliding: true, adsProgress: 0.6, reloadPhase: RELOAD.MAG, onGround: false, spawnProt: 0, switchTimer: 0, equipPhase: EQUIP_PHASE.WINDUP, meleeTimer: 0.5 });
  f = playerFlags(s, true);
  assert.equal(f, PFLAG.ALIVE | PFLAG.CROUCHED | PFLAG.SPRINTING | PFLAG.SLIDING | PFLAG.ADS | PFLAG.RELOADING | PFLAG.FIRING | PFLAG.EQUIP | PFLAG.MELEE);
});

test('InputCmd and SimOut containers', () => {
  const c = createInputCmd();
  assert.deepEqual(c, { seq: 0, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 });
  const d = copyInputCmd(createInputCmd(), { seq: 5, buttons: 3, yaw: 1, pitch: -1, slot: 1, rt: 99 });
  assert.deepEqual(d, { seq: 5, buttons: 3, yaw: 1, pitch: -1, slot: 1, rt: 99 });
  const out = createSimOut();
  const fresh = JSON.stringify(out);
  const shotRef = out.shot;
  for (const k of Object.keys(out)) {
    if (typeof out[k] === 'boolean') out[k] = true;
    else if (typeof out[k] === 'number') out[k] = 7;
  }
  assert.equal(resetSimOut(out), out);
  assert.equal(JSON.stringify(out), fresh, 'reset restores every flag');
  assert.equal(out.shot, shotRef, 'nested records are reused');
  for (const k of ['weapon', 'weaponIndex', 'seq', 'seed', 'ox', 'oy', 'oz', 'yaw', 'pitch', 'spread', 'pellets', 'burstIndex']) assert.ok(k in out.shot, `shot.${k}`);
  for (const k of ['kind', 'ox', 'oy', 'oz', 'vx', 'vy', 'vz', 'fuse']) assert.ok(k in out.throwAction, `throwAction.${k}`);
});

// The checks below only use behaviour that is true for the placeholder sim AND
// must stay true for the real one.
test('sim modules export the contract surface', async () => {
  for (const name of ['stepPlayer', 'createPlayerState', 'copyPlayerState', 'clonePlayerState', 'playerStatesEqual', 'resetForSpawn', 'killPlayerState', 'createSimOut', 'resetSimOut', 'createInputCmd', 'copyInputCmd', 'playerFlags', 'activeWeapon', 'activeWeaponId', 'heldWeaponId', 'heldGunDef', 'slotWeaponId', 'PLAYER_STATE_FIELDS']) {
    assert.ok(name in playerSim, `playerSim.${name}`);
  }
  for (const fn of [stepMovement, canStand, stepWeapons, currentSpread, canFire, reloadProgress, isMeleeSwinging, createWorld, createMoveResult, createRayHit, createBulletTrace, traceDamageMul, rayVsPlayer, rayNearPlayer, createPlayerHit]) {
    assert.equal(typeof fn, 'function');
  }
  assert.equal(playerSim.stepPlayer.length, 5);
  assert.equal(stepMovement.length, 5);
  assert.equal(stepWeapons.length, 4);
  assert.equal(rayVsPlayer.length, 12);
  const map = await loadMap('testrange');
  const world = createWorld(map);
  assert.ok(world instanceof CollisionWorld);
  assert.equal(world.solids, map.solids);
  for (const m of ['moveBox', 'overlapBox', 'raycast', 'traceBullet', 'lineOfSight', 'groundAt', 'isCovered']) assert.equal(typeof world[m], 'function', m);
  assert.equal(world.moveBox.length, 10);
  assert.equal(world.raycast.length, 9);
  assert.equal(world.traceBullet.length, 9);
  const trace = createBulletTrace();
  assert.equal(trace.impacts.length, MAX_PENETRATIONS * 2 + 1);
  assert.equal(traceDamageMul(trace, 5), 1);
  trace.count = 2;
  Object.assign(trace.impacts[0], { t: 3, mul: 0.7 });
  Object.assign(trace.impacts[1], { t: 3.1, mul: 0.7 });
  assert.equal(traceDamageMul(trace, 2), 1);
  assert.equal(traceDamageMul(trace, 10), 0.7);
  // (-10, -13) is open asphalt on testrange: nothing above it, ground at y = 0.
  const hit = createRayHit();
  assert.equal(world.raycast(-10, 5, -13, 0, -1, 0, 100, RAY.BULLET, hit), true, 'a ray straight down hits the ground');
  assert.ok(Math.abs(hit.t - 5) < 1e-6 && hit.ny === 1);
  assert.ok(Math.abs(hit.y) < 1e-6 && Math.abs(hit.x - -10) < 1e-9 && Math.abs(hit.z - -13) < 1e-9);
  assert.equal(world.raycast(-10, 5, -13, 0, 1, 0, 8, RAY.BULLET, hit), false, 'nothing 8 m above an open yard');
});

test('stepPlayer runs on a spawned player, records the cmd and is deterministic', async () => {
  const world = createWorld(await loadMap('testrange'));
  // The south lane of testrange (z = 14.7, x from -9 to 0) is free of obstacles,
  // and so is the diagonal leg after it, so this holds with or without collision.
  const YAW_EAST = -1.5708;
  const run = () => {
    const s = resetForSpawn(createPlayerState(1), -9, 0, 14.7, YAW_EAST, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
    const out = createSimOut();
    const cmd = createInputCmd();
    for (let i = 1; i <= 120; i++) {
      cmd.seq = i;
      cmd.buttons = i <= 60 ? BUTTON.FORWARD : BUTTON.FORWARD | BUTTON.LEFT;
      cmd.yaw = YAW_EAST;
      cmd.pitch = -0.1;
      resetSimOut(out);
      playerSim.stepPlayer(s, cmd, world, DT, out);
      for (const [name, kind] of PLAYER_STATE_FIELDS) {
        if (kind === 'n') assert.ok(Number.isFinite(s[name]), `${name} finite at tick ${i}`);
      }
    }
    return s;
  };
  const a = run();
  const b = run();
  assert.ok(playerStatesEqual(a, b), 'same inputs, same result');
  assert.equal(a.lastSeq, 120);
  assert.equal(a.prevButtons, BUTTON.FORWARD | BUTTON.LEFT);
  assert.equal(a.yaw, YAW_EAST);
  assert.equal(a.pitch, -0.1);
  assert.ok(a.x > -9 + 4, `walking forward while facing east moves toward +X (x = ${a.x})`);
  assert.ok(a.z < 14.7 - 1, `forward + left while facing east drifts toward -Z (z = ${a.z})`);
  assert.ok(Math.abs(a.y) < 0.05, 'still on the ground');
  assert.equal(a.spawnProt, 0, 'spawn protection ran out');
  assert.deepEqual(Object.keys(a), PLAYER_STATE_FIELDS.map((f) => f[0]), 'the sim adds no stray fields');
  // dead players only record the cmd
  const dead = createPlayerState(2);
  const out = createSimOut();
  playerSim.stepPlayer(dead, { seq: 9, buttons: BUTTON.FORWARD | BUTTON.FIRE, yaw: 1, pitch: 0.5, slot: 1, rt: 0 }, world, DT, out);
  assert.deepEqual([dead.x, dead.y, dead.z, dead.lastSeq, dead.prevButtons, dead.yaw, dead.pitch], [0, 0, 0, 9, BUTTON.FORWARD | BUTTON.FIRE, 1, 0.5]);
  assert.equal(out.fired, false);
});
