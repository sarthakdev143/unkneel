import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimEventEmitter, createShotEvent, fillLocalShot, fillRemoteShot, MAX_PELLETS } from '../shared/simEvents.js';
import { EV } from '../shared/events.js';
import { createPlayerState, resetForSpawn, clonePlayerState, copyPlayerState, createSimOut, resetSimOut, createInputCmd } from '../shared/playerState.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createWorld } from '../shared/sim/world.js';
import { loadMap } from '../shared/maps/index.js';
import { BUTTON, DT, EQUIP_KIND, EQUIP_PHASE, HIT_KIND, STEP_KIND, RELOAD, KNIFE_SLOT, MELEE_KIND } from '../shared/constants.js';
import { WEAPONS, weaponIndex, meleeParams } from '../shared/weapons.js';
import { shotSeed } from '../shared/ballistics.js';
import { surfaceIndex } from '../shared/materials.js';

function setup(loadout = { primary: 'hammer', secondary: 'judge', tactical: 'smoke' }) {
  const state = resetForSpawn(createPlayerState(4), -9, 0, 14.7, 0, loadout);
  const events = [];
  // Payloads are pooled, so a consumer must copy what it keeps: the test does the same.
  const emitter = createSimEventEmitter((name, payload) => events.push([name, JSON.parse(JSON.stringify(payload))]));
  return { state, events, emitter, out: resetSimOut(createSimOut()) };
}

test('every SimOut flag maps to the event and stage of CONTRACT 8.4', async () => {
  const world = createWorld(await loadMap('testrange'));
  const { state, events, emitter, out } = setup();
  const prev = clonePlayerState(state);

  out.jumped = true;
  out.landed = true;
  out.landSpeed = 9.5;
  out.slideStart = true;
  out.slideEnd = true;
  out.footstep = true;
  out.footstepSurface = surfaceIndex('gravel');
  out.footstepKind = STEP_KIND.SPRINT;
  state.groundSurface = surfaceIndex('metal_plate');
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events.map((e) => e[0]), [EV.JUMP, EV.LAND, EV.SLIDE, EV.SLIDE, EV.FOOTSTEP]);
  assert.deepEqual(events[0][1], { playerId: 4, local: true, x: -9, y: 0, z: 14.7, mantle: false });
  assert.deepEqual(events[1][1], { playerId: 4, local: true, x: -9, y: 0, z: 14.7, speed: 9.5, hard: true, surface: 'metal_plate' });
  assert.equal(events[2][1].stage, 'start');
  assert.equal(events[3][1].stage, 'end');
  assert.deepEqual([events[4][1].surface, events[4][1].kind], ['gravel', 'sprint']);

  // A jump press that became a mantle (rule 12) says so: the audio plays a vault, not a jump.
  events.length = 0;
  resetSimOut(out);
  out.jumped = true;
  state.mantleTimer = 0.4;
  emitter.emitStep(out, prev, state, world);
  assert.equal(events[0][0], EV.JUMP);
  assert.equal(events[0][1].mantle, true);
  state.mantleTimer = 0;

  // weapon switch: holster -> draw (slot changes) -> ready
  events.length = 0;
  resetSimOut(out);
  out.switchStart = true;
  out.switchTo = 1;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [[EV.LOCAL_SWITCH, { stage: 'holster', fromId: 'hammer', toId: 'judge', slot: 1 }]]);
  events.length = 0;
  resetSimOut(out);
  state.slot = 1;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [[EV.LOCAL_SWITCH, { stage: 'draw', fromId: 'hammer', toId: 'judge', slot: 1 }]]);
  events.length = 0;
  prev.slot = 1;
  out.switchEnd = true;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [[EV.LOCAL_SWITCH, { stage: 'ready', fromId: 'judge', toId: 'judge', slot: 1 }]]);

  // melee, equipment, ads
  events.length = 0;
  resetSimOut(out);
  out.meleeStart = true;
  out.meleeStrike = true;
  out.equipStart = EQUIP_KIND.LETHAL;
  out.adsOut = true;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [
    [EV.LOCAL_MELEE, { stage: 'start' }],
    [EV.LOCAL_MELEE, { stage: 'strike' }],
    [EV.LOCAL_EQUIP, { stage: 'cook', kind: 'frag' }],
    [EV.LOCAL_ADS, { on: false, weaponId: 'judge' }],
  ]);
  events.length = 0;
  resetSimOut(out);
  prev.equipPhase = EQUIP_PHASE.COOK;
  state.equipPhase = EQUIP_PHASE.WINDUP;
  out.adsIn = true;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [[EV.LOCAL_EQUIP, { stage: 'windup', kind: 'frag' }], [EV.LOCAL_ADS, { on: true, weaponId: 'judge' }]]);
  events.length = 0;
  resetSimOut(out);
  prev.equipPhase = EQUIP_PHASE.NONE;
  out.equipStart = EQUIP_KIND.TACTICAL;
  out.thrown = true;
  out.throwAction.kind = 'smoke';
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [[EV.LOCAL_EQUIP, { stage: 'windup', kind: 'smoke' }], [EV.LOCAL_EQUIP, { stage: 'throw', kind: 'smoke' }]]);

  // reload stages (shotgun: shell), dry fire, cycle
  events.length = 0;
  resetSimOut(out);
  state.slot = 0;
  prev.slot = 0;
  state.equipPhase = EQUIP_PHASE.NONE;
  state.reloadPhase = RELOAD.SHELL_LOOP;
  state.reloadEmpty = true;
  out.reloadStart = true;
  out.reloadInsert = true;
  out.reloadEnd = true;
  out.reloadCancel = true;
  out.dryFire = true;
  out.cycleStart = true;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events.map((e) => [e[0], e[1].stage]), [
    [EV.LOCAL_RELOAD, 'cancel'], [EV.LOCAL_RELOAD, 'start'], [EV.LOCAL_RELOAD, 'insert'], [EV.LOCAL_RELOAD, 'end'],
    [EV.LOCAL_DRY_FIRE, undefined], [EV.LOCAL_CYCLE, undefined],
  ]);
  assert.deepEqual(events[1][1], { stage: 'start', weaponId: 'hammer', empty: true, shell: true });
  assert.deepEqual(events[4][1], { weaponId: 'hammer' });
  assert.deepEqual(events[5][1], { weaponId: 'hammer', action: 'pump' });

  // nothing set -> nothing emitted
  events.length = 0;
  emitter.emitStep(resetSimOut(out), prev, state, world);
  assert.deepEqual(events, []);
});

test('a gun-to-gun switch on the tick the pump cycle ends: LOCAL_CYCLE names the gun holstered, not the one drawn', async () => {
  const world = createWorld(await loadMap('testrange'));
  const { state, events, emitter, out } = setup();
  const prev = clonePlayerState(state);
  assert.equal(prev.slot, 0);
  // The timers rule runs before the switch rule: the hammer's pump starts, and the judge comes up, on one tick.
  state.slot = 1;
  out.cycleStart = true;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [
    [EV.LOCAL_SWITCH, { stage: 'draw', fromId: 'hammer', toId: 'judge', slot: 1 }],
    [EV.LOCAL_CYCLE, { weaponId: 'hammer', action: 'pump' }],
  ]);
});

test('the knife (slot 2): switch events name it, gun-only events skip it, nothing throws', async () => {
  const world = createWorld(await loadMap('testrange'));
  const { state, events, emitter, out } = setup();
  const prev = clonePlayerState(state);
  // Holster towards the knife.
  out.switchStart = true;
  out.switchTo = KNIFE_SLOT;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [[EV.LOCAL_SWITCH, { stage: 'holster', fromId: 'hammer', toId: 'knife', slot: KNIFE_SLOT }]]);
  // The draw tick: the hammer's pump cycle (timers rule, before the switch) ends on the same tick.
  events.length = 0;
  resetSimOut(out);
  state.slot = KNIFE_SLOT;
  out.cycleStart = true;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [
    [EV.LOCAL_SWITCH, { stage: 'draw', fromId: 'hammer', toId: 'knife', slot: KNIFE_SLOT }],
    [EV.LOCAL_CYCLE, { weaponId: 'hammer', action: 'pump' }],
  ]);
  events.length = 0;
  resetSimOut(out);
  prev.slot = KNIFE_SLOT;
  out.switchEnd = true;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [[EV.LOCAL_SWITCH, { stage: 'ready', fromId: 'knife', toId: 'knife', slot: KNIFE_SLOT }]]);
  // Every weapon flag with the knife in the hands: melee, equipment and ADS are reported
  // (ADS stays paired), the gun-only reload / dry fire / cycle events have no gun to name.
  events.length = 0;
  resetSimOut(out);
  out.meleeStart = true;
  out.meleeStrike = true;
  out.equipStart = EQUIP_KIND.TACTICAL;
  out.adsOut = true;
  out.reloadCancel = true;
  out.reloadStart = true;
  out.reloadInsert = true;
  out.reloadEnd = true;
  out.dryFire = true;
  out.cycleStart = true;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [
    [EV.LOCAL_MELEE, { stage: 'start' }],
    [EV.LOCAL_MELEE, { stage: 'strike' }],
    [EV.LOCAL_EQUIP, { stage: 'windup', kind: 'smoke' }],
    [EV.LOCAL_ADS, { on: false, weaponId: 'knife' }],
  ]);
  // And away from the knife again.
  events.length = 0;
  resetSimOut(out);
  out.switchStart = true;
  out.switchTo = 1;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [[EV.LOCAL_SWITCH, { stage: 'holster', fromId: 'knife', toId: 'judge', slot: 1 }]]);
  events.length = 0;
  resetSimOut(out);
  state.slot = 1;
  emitter.emitStep(out, prev, state, world);
  assert.deepEqual(events, [[EV.LOCAL_SWITCH, { stage: 'draw', fromId: 'knife', toId: 'judge', slot: 1 }]]);
});

test('a buffered attack reaches the client as an ordinary LOCAL_MELEE start, then its strike (view and audio need nothing new)', async () => {
  const world = createWorld(await loadMap('testrange'));
  const state = resetForSpawn(createPlayerState(4), -9, 0, 14.7, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  const prev = clonePlayerState(state);
  const out = createSimOut();
  const cmd = createInputCmd();
  const seen = [];
  const emitter = createSimEventEmitter((name, payload) => {
    if (name === EV.LOCAL_MELEE) seen.push([cmd.seq, payload.stage]);
  });
  const step = (buttons, n = 1) => {
    for (let i = 0; i < n; i++) {
      copyPlayerState(prev, state);
      cmd.seq += 1;
      cmd.buttons = buttons;
      stepPlayer(state, cmd, world, DT, resetSimOut(out));
      emitter.emitStep(out, prev, state, world);
    }
  };
  cmd.slot = KNIFE_SLOT;
  step(0, 90);
  assert.ok(state.slot === KNIFE_SLOT && state.switchTimer === 0, 'the knife is up');
  const slash = meleeParams(MELEE_KIND.SLASH);
  const stab = meleeParams(MELEE_KIND.STAB);
  const t = cmd.seq;
  const tick = (s) => Math.ceil(s / DT - 1e-6);
  step(BUTTON.FIRE);
  step(0, tick(slash.strikeDelay) + 2);
  step(BUTTON.ADS);
  assert.equal(state.meleeBuffer, MELEE_KIND.STAB + 1, 'the stab is remembered');
  step(0, tick(slash.cooldown) + tick(stab.cooldown));
  const at = 1 + tick(slash.cooldown);
  assert.deepEqual(seen.map(([seq, stage]) => [seq - t, stage]), [
    [1, 'start'], [1 + tick(slash.strikeDelay), 'strike'],
    [at, 'start'], [at + tick(stab.strikeDelay), 'strike'],
  ], 'the remembered stab: start on the cooldown-end tick, strike its own strikeDelay later');
});

test('a fired shot becomes a LOCAL_FIRE ShotEvent with one traced pellet per pellet', async () => {
  const world = createWorld(await loadMap('testrange'));
  const { state, events, emitter, out } = setup();
  const def = WEAPONS.hammer;
  assert.equal(MAX_PELLETS, def.pellets);
  state.adsProgress = 0.8;
  out.fired = true;
  // Aim steeply at the ground a few metres ahead (true for the placeholder world and the real one).
  Object.assign(out.shot, { weapon: 'hammer', weaponIndex: def.index, seq: 77, seed: shotSeed(4, 77), ox: -9, oy: 1.62, oz: 14.7, yaw: -Math.PI / 2, pitch: -0.6, spread: 0.05, pellets: def.pellets, burstIndex: 2, subTick: DT * 0.25 });
  emitter.emitStep(out, clonePlayerState(state), state, world);
  assert.equal(events.length, 1);
  const [name, ev] = events[0];
  assert.equal(name, EV.LOCAL_FIRE);
  assert.deepEqual([ev.local, ev.playerId, ev.weaponId, ev.seq, ev.burstIndex, ev.ads, ev.pelletCount], [true, 4, 'hammer', 77, 2, true, 8]);
  assert.ok(Math.abs(ev.delay - DT * 0.75) < 1e-12, 'delay = DT - subTick');
  const ends = new Set();
  for (let i = 0; i < ev.pelletCount; i++) {
    const p = ev.pellets[i];
    assert.ok(Math.abs(Math.hypot(p.dx, p.dy, p.dz) - 1) < 1e-9);
    assert.equal(p.hit, HIT_KIND.WORLD);
    assert.ok(p.count >= 1 && p.impacts[0].exit === false);
    assert.ok(Math.abs(p.ey) < 1e-6, 'pellet ends on the ground');
    assert.ok(p.ex > -9 && p.ex < -4, `lands ahead of the shooter (${p.ex})`);
    ends.add(`${p.ex.toFixed(3)},${p.ez.toFixed(3)}`);
  }
  assert.equal(ends.size, 8, 'every pellet has its own direction');

  // The same shot as another client sees it: re-traced from the server end points.
  const fire = { type: 'fire', tick: 10, time: 0, id: 4, w: weaponIndex('hammer'), seq: 77, ox: -9, oy: 1.62, oz: 14.7, ends: [] };
  for (let i = 0; i < ev.pelletCount; i++) fire.ends.push(ev.pellets[i].ex, ev.pellets[i].ey, ev.pellets[i].ez, HIT_KIND.WORLD);
  const remote = fillRemoteShot(createShotEvent(), fire, world, false, DT);
  assert.deepEqual([remote.local, remote.playerId, remote.weaponId, remote.pelletCount, remote.delay, remote.ads], [false, 4, 'hammer', 8, DT, false]);
  for (let i = 0; i < 8; i++) {
    const a = ev.pellets[i];
    const b = remote.pellets[i];
    assert.ok(Math.hypot(a.dx - b.dx, a.dy - b.dy, a.dz - b.dz) < 1e-6, 'same direction');
    assert.equal(b.count, a.count, 'same impacts');
    assert.ok(Math.hypot(a.impacts[0].x - b.impacts[0].x, a.impacts[0].z - b.impacts[0].z) < 1e-6);
    assert.equal(b.hit, HIT_KIND.WORLD);
  }
  // fillLocalShot is also usable on its own, and clamps the delay
  const solo = fillLocalShot(createShotEvent(), { ...out.shot, subTick: 99 }, state, world);
  assert.equal(solo.delay, 0);
});
