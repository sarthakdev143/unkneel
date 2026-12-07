// The replay's first-person equipment (CONTRACT 7.5 "Killcam", 9.9 "viewmodel"): the equipment the
// replay's subject draws in it is made under the card and compiled before the cut, so that no shader
// program links on a frame of the visible replay.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { EV } from '../shared/events.js';
import { heldWeaponWireIndex } from '../shared/weapons.js';
import { createViewmodel } from '../client/src/view/index.js';
import { createDriver } from '../client/src/view/dev/driver.js';
import { createMaterials } from '../client/src/materials/index.js';
import { createWeaponModels } from '../client/src/models/weapons/index.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';

function pad() {
  const b = new MapBuilder({ id: 'replay_equipment_pad', name: 'Pad', blurb: 'A pad for the replay equipment tests.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  b.seal();
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 }));
}

/** The real models and materials on a bare stage, with every compile the viewmodel asks for held open. */
async function stage() {
  const materials = createMaterials({ textureSize: 64, loaders: {} });
  await materials.init({ debug: { reportError() {}, registerCommand() {} } });
  const real = createWeaponModels({ prewarm: false });
  await real.init({ materials, debug: { reportError(source, err) { throw err; } } });
  const made = new Map();
  const weaponModels = {
    ...real,
    buildEquipmentModel(id, opts) {
      const model = real.buildEquipmentModel(id, opts);
      made.set(id, model);
      return model;
    },
  };
  const compiled = [];
  const opens = new Map();
  const viewCamera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 10);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 1000);
  const engine = {
    viewCamera,
    camera,
    viewScene: new THREE.Scene(),
    setViewLight() {},
    // Every compile is held open until the test opens it: the card must wait for all of them.
    precompile(object) {
      compiled.push(object);
      return new Promise((resolve) => opens.set(object, resolve));
    },
  };
  const loadout = { primary: 'kr7', secondary: 'p9', tactical: 'smoke' };
  const ctx = { world: pad(), engine, materials, weaponModels, settings: { get: (key) => (key === 'loadout' ? loadout : undefined) } };
  const driver = createDriver(ctx, { weapon: 'kr7', script: 'idle' });
  const vm = createViewmodel();
  vm.init(driver.ctx);
  // The local player's own life: its gun is built and compiled at the spawn, never in a replay.
  driver.ctx.events.emit(EV.LOCAL_SPAWNED, { loadout });
  return { driver, vm, compiled, opens, made };
}

/** The card is up: the replay's guns and their equipment are to be made and compiled. */
function lead(t, weapon) {
  const wait = [];
  t.driver.ctx.events.emit(EV.REPLAY_STATE, {
    active: false,
    phase: 'lead',
    kind: 'potm',
    subjectId: 3,
    victimId: 1,
    label: 'potm',
    shot: 0,
    shots: 1,
    reason: '',
    weapons: [heldWeaponWireIndex(weapon)],
    camos: ['stock'],
    team: 0,
    spares: 2,
    wait,
  });
  return wait;
}

/** Open every compile the stage is holding, and let the promises settle. */
const openAll = async (t) => {
  for (const resolve of [...t.opens.values()]) resolve();
  t.opens.clear();
  await new Promise((r) => setTimeout(r, 0));
};

const tick = () => new Promise((r) => setTimeout(r, 0));

test('the replay\'s revolver brings its loader and its empty cases under the card', async () => {
  const t = await stage();
  const wait = lead(t, 'judge');
  assert.equal(wait.length, 1, 'the view puts one promise in the card\'s wait list');
  assert.ok(t.made.has('speedloader_44'), `the loader was made: ${[...t.made.keys()].join(', ')}`);
  assert.ok(t.compiled.includes(t.made.get('speedloader_44')), 'the loader is compiled');
  assert.ok(t.compiled.some((o) => o.name === 'viewmodel-weapon:judge'), 'the subject\'s own gun is compiled');
  assert.ok(t.compiled.some((o) => o.name === 'viewmodel-spent-cases'), 'the empty cases are compiled');
});

test('the card waits for the equipment\'s own programs, not only for the gun\'s', async () => {
  const t = await stage();
  const wait = lead(t, 'judge');
  let settled = false;
  wait[0].then(() => { settled = true; });
  // The subject's gun is linked; the equipment's programs are not.
  const gun = t.compiled.find((o) => o.name === 'viewmodel-weapon:judge');
  assert.ok(gun, 'the gun was compiled');
  t.opens.get(gun)();
  await tick();
  assert.equal(settled, false, 'the card waits for the loader\'s and the cases\' programs');
  await openAll(t);
  await wait[0];
  assert.equal(settled, true, 'the card opens once they are linked');
});

test('a rifle brings no loader and no empty cases', async () => {
  const t = await stage();
  lead(t, 'kr7');
  assert.ok(!t.made.has('speedloader_44'), 'no revolver, no loader');
  assert.ok(!t.compiled.some((o) => o.name === 'viewmodel-spent-cases'), 'no empty cases');
  assert.ok(t.compiled.some((o) => o.name === 'viewmodel-weapon:kr7'), 'the subject\'s own gun is compiled');
});

test('the grenades and the knife are made under the card: the subject may throw or stab', async () => {
  const t = await stage();
  lead(t, 'kr7');
  for (const kind of ['knife', 'frag', 'flash', 'smoke']) {
    assert.ok(t.made.has(kind), `${kind} was made: ${[...t.made.keys()].join(', ')}`);
    assert.ok(t.compiled.includes(t.made.get(kind)), `${kind} is compiled`);
  }
});

test('the knife\'s trail is compiled with the arms, never on a swing', async () => {
  const t = await stage();
  assert.ok(t.compiled.some((o) => o.name === 'viewmodel-knife-trail'), 'the trail is compiled at the start');
});

test('nothing is compiled once the replay plays: the programs are linked under the card', async () => {
  const t = await stage();
  const wait = lead(t, 'judge');
  await openAll(t);
  await wait[0];
  const linked = t.compiled.length;
  const names = () => t.compiled.map((o) => o.name || o.type || 'group').join(', ');
  t.driver.ctx.events.emit(EV.REPLAY_STATE, {
    active: true, phase: 'play', kind: 'potm', subjectId: 3, victimId: 1, label: 'potm',
    shot: 0, shots: 1, reason: '', weapons: [], camos: [], team: 0,
  });
  t.driver.stepTo(0.5, (dt, fr) => t.vm.update(dt, fr));
  assert.equal(t.compiled.length, linked, `no program is compiled inside the replay (compiled: ${names()})`);
});
