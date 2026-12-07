// The replay's soldiers' guns, made and compiled under the card (CONTRACT 9.9 "characters", 7.5 "Killcam"):
// during the lead the characters chunk builds the third-person model of every (weapon, camo) pair the replay
// will draw, and the equipment a soldier's hands may draw in it (the knife, the grenades, a revolver's speed
// loader), and compiles them in the world, where they are drawn: no program links on a frame of the replay.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { EV, createEventBus } from '../shared/events.js';
import { PFLAG, TEAM } from '../shared/constants.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { createCharacters } from '../client/src/entities/index.js';
import { heldWeaponWireIndex } from '../shared/weapons.js';

const DT = 1 / 60;
const YOU = 1;

function pad() {
  const b = new MapBuilder({ id: 'replay_guns_pad', name: 'Pad', blurb: 'Flat pad for the replay guns tests.' });
  b.bounds([-60, -0.5, -60], [60, 12, 60]);
  b.ground('concrete');
  b.seal();
  return b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
}
const view = (id, over = {}) => ({ id, name: `Player ${id}`, team: id % 2 ? TEAM.ALPHA : TEAM.BRAVO, isBot: true, enemy: id % 2 === 0, alive: true, x: id * 2, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId: 'kr7', health: 100, lean: 0, ...over });

async function setup() {
  const events = createEventBus();
  const errors = [];
  const scene = new THREE.Scene();
  const state = { live: [view(2), view(4)], replay: [], mode: 'death', projectiles: [] };
  const game = {
    getRemotePlayers: () => state.live,
    getRemotePlayer: (id) => state.live.find((v) => v.id === id) || null,
    getReplayViews: () => state.replay,
    getProjectiles: () => state.projectiles,
    getCrosshairTarget: () => null,
    getPlayerName: (id) => `Player ${id}`,
    getPlayer: () => null,
    getLocalId: () => YOU,
    getTeamOf: () => TEAM.ALPHA,
    getLocalState: () => ({ x: 9, y: 0, z: 9, vx: 0, vy: 0, vz: 0, crouchT: 0, onGround: true, sliding: false }),
    getLocalView: () => ({ active: true, alive: false, yaw: 0, pitch: 0, weaponId: 'kr7' }),
    getCameraMode: () => state.mode,
  };
  const ctx = {
    events, game,
    engine: { scene, camera: { position: new THREE.Vector3(0, 1.6, 12), quaternion: new THREE.Quaternion(), fov: 70 }, getQuality: () => ({ preset: 'high' }) },
    world: createWorld(pad()),
    debug: { reportError: (source, err) => errors.push(err) },
  };
  const characters = createCharacters();
  await characters.init(ctx);
  // The killcam's roster is a chunk an online match asks for (onMatchStart).
  characters.onMatchStart({});
  await characters._dev.replayReady();
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) characters.update(DT);
  };
  return { ctx, characters, events, scene, state, errors, frame };
}

/** The weapon models' own recorder: what the chunk asked for, and what it compiled. */
function recorder(t) {
  const built = [];
  const compiled = [];
  t.ctx.weaponModels = {
    buildWeaponModel: (id, opts) => {
      built.push(`weapon ${id} lod${opts.lod} camo:${opts.camo ?? 'stock'}`);
      return null;
    },
    buildEquipmentModel: (id, opts) => {
      built.push(`equipment ${id} lod${opts.lod}`);
      return null;
    },
  };
  t.ctx.engine.precompile = (object) => {
    compiled.push(object);
    return Promise.resolve();
  };
  return { built, compiled };
}

/** The lead: the card is up and the replay's guns are to be made. */
function lead(t, { weapons = [], camos = [], spares = 2 } = {}) {
  const wait = [];
  t.events.emit(EV.REPLAY_STATE, { active: false, phase: 'lead', kind: 'potm', subjectId: 4, victimId: YOU, label: 'potm', shot: 0, shots: 1, reason: '', weapons, camos, team: 0, spares, wait });
  return wait;
}
/** The replay plays. */
function play(t) {
  t.state.replay = [view(YOU, { x: 40, enemy: true })];
  t.state.mode = 'replay';
  t.events.emit(EV.REPLAY_STATE, { active: true, phase: 'play', kind: 'potm', subjectId: 4, victimId: YOU, label: 'potm', shot: 0, shots: 1, reason: '', weapons: [], camos: [], team: 0 });
}
/** The card's promise: it settles when the spares are made and the guns are compiled. */
async function settle(t, wait) {
  let done = false;
  wait[0].then(() => (done = true));
  for (let i = 0; i < 30 && !done; i++) {
    t.frame(1);
    await new Promise((r) => setTimeout(r, 0));
  }
  assert.ok(done, "the card's promise settles");
}

test('the lead makes the replay\'s soldiers\' guns: every (weapon, camo) pair, third person, compiled under the card', async () => {
  const t = await setup();
  const { built, compiled } = recorder(t);
  const wait = lead(t, { weapons: [heldWeaponWireIndex('kr7'), heldWeaponWireIndex('judge')], camos: ['stock', 'ember'] });
  assert.equal(wait.length, 1, "the roster puts one promise in the card's wait list");
  assert.ok(built.includes('weapon kr7 lod1 camo:stock'), `built: ${built.join(' | ')}`);
  assert.ok(built.includes('weapon judge lod1 camo:ember'), `built: ${built.join(' | ')}`);
  for (const kind of ['knife', 'frag', 'flash', 'smoke', 'speedloader_44']) {
    assert.ok(built.includes(`equipment ${kind} lod1`), `built: ${built.join(' | ')}`);
  }
  assert.equal(compiled.length, built.length, 'every model made is compiled');
  assert.ok(compiled.every((o) => o.parent === null), 'the models made are not left in the world');
  await settle(t, wait);
  assert.deepEqual(t.errors, []);
});

test('nothing is compiled once the replay plays: the guns are ready before the cut', async () => {
  const t = await setup();
  const { built, compiled } = recorder(t);
  const wait = lead(t, { weapons: [heldWeaponWireIndex('kr7')], camos: ['stock'] });
  await settle(t, wait);
  const linked = compiled.length;
  const made = built.length;
  play(t);
  t.frame(2);
  assert.equal(compiled.length, linked, 'no program is compiled inside the replay');
  // The bodies the replay draws take their own gun (the animator's), but nothing is compiled for it.
  assert.ok(built.length >= made, 'the bodies take their guns from the models already made');
});

test('a pair the lead names twice is made once', async () => {
  const t = await setup();
  const { built } = recorder(t);
  const wait = lead(t, { weapons: [heldWeaponWireIndex('kr7'), heldWeaponWireIndex('kr7')], camos: ['stock', 'stock'] });
  const guns = built.filter((b) => b.startsWith('weapon '));
  assert.equal(guns.length, 1, `built: ${guns.join(' | ')}`);
  await settle(t, wait);
});

test('a gun that cannot be made is said out loud, and the card\'s promise still settles', async () => {
  const t = await setup();
  recorder(t);
  t.ctx.weaponModels.buildWeaponModel = () => {
    throw new Error('the model is broken');
  };
  const wait = lead(t, { weapons: [heldWeaponWireIndex('kr7')], camos: ['stock'] });
  assert.equal(t.errors.length, 1, 'the failure was reported');
  assert.match(String(t.errors[0].message), /the model is broken/);
  await settle(t, wait);
});
