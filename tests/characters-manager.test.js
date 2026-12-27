// ctx.characters (CONTRACT 9.9) against a fake ctx: soldiers per remote view,
// visibility from `alive`, corpses, derived movement events, anchors, grenades,
// the draw-call budget. No DOM and no WebGL: name tags stay empty, weapons are
// the stand-ins, the material is the fallback.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { EV, createEventBus } from '../shared/events.js';
import { causeIndex } from '../shared/weapons.js';
import { PFLAG, MOVE, TEAM, CORPSE_LINGER } from '../shared/constants.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { createCharacters, NEAR_LENS } from '../client/src/entities/index.js';
import { createSoldierPool } from '../client/src/entities/pool.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { ENEMY_COLORS, enemyRimColor, rimFar, lensZoom, createRemotePlayers } from '../client/src/entities/remotePlayers.js';
import { createNameTags } from '../client/src/entities/nameTags.js';

test('enemy outline colours: red by default, yellow and magenta for colour-blind players, all bright', () => {
  assert.deepEqual(Object.keys(ENEMY_COLORS), ['red', 'yellow', 'magenta']);
  assert.equal(enemyRimColor('yellow'), ENEMY_COLORS.yellow);
  assert.equal(enemyRimColor(undefined), ENEMY_COLORS.red);
  assert.equal(enemyRimColor('green'), ENEMY_COLORS.red, 'unknown: the default');
  for (const [name, c] of Object.entries(ENEMY_COLORS)) {
    assert.equal(c.length, 3);
    assert.ok(Math.max(...c) === 1, `${name} is at full brightness in its strongest channel`);
  }
  // Yellow and magenta must not collapse onto red for a red-green deficient eye: they differ in blue or in green.
  assert.ok(ENEMY_COLORS.magenta[2] > 0.6 && ENEMY_COLORS.yellow[1] > 0.6);
});

const DT = 1 / 60;
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
/** CONTRACT 9.9: at most 0.15 ms per visible soldier per frame. */
const SOLDIER_BUDGET_MS = 0.15;
/** One frame in ten may stall on the machine; the p90 frame is the edge of the tail. */
const SOLDIER_TAIL_Q = 0.9;

/** Per-frame soldier cost in ms: mean and the p90 frame (same floor(n * q) index as the bots' harness). */
function soldierStats(samplesMs) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  return {
    mean: samplesMs.reduce((a, b) => a + b, 0) / (samplesMs.length || 1),
    p90: sorted[Math.floor(sorted.length * SOLDIER_TAIL_Q)] ?? 0,
  };
}

/** Which side of the per-soldier budget a run meets: the mean and the p90 frame, so a tail cannot hide. */
function soldierBudget(samplesMs) {
  const { mean, p90 } = soldierStats(samplesMs);
  return { mean: mean < SOLDIER_BUDGET_MS, p90: p90 < SOLDIER_BUDGET_MS };
}

function pad() {
  const b = new MapBuilder({ id: 'characters_pad', name: 'Pad', blurb: 'Flat pad for the characters tests.' });
  b.bounds([-60, -0.5, -60], [60, 12, 60]);
  b.ground('concrete');
  b.seal();
  return b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
}

function remote(id, over = {}) {
  return { id, name: `Player ${id}`, team: id % 2 ? TEAM.ALPHA : TEAM.BRAVO, isBot: true, enemy: id % 2 === 0, alive: true, x: id * 2, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, flags: BASE, weaponId: 'kr7', health: 100, ...over };
}

async function setup(views, extra = {}) {
  const events = createEventBus();
  const errors = [];
  const scene = new THREE.Scene();
  const state = { views, projectiles: [], target: null, local: null, localWeapon: 'vesper', cameraMode: 'first' };
  const game = {
    getRemotePlayers: () => state.views,
    getRemotePlayer: (id) => state.views.find((v) => v.id === id) || null,
    getProjectiles: () => state.projectiles,
    getCrosshairTarget: () => state.target,
    getPlayerName: (id) => `Player ${id}`,
    getTeamOf: () => TEAM.ALPHA,
    getLocalState: () => state.local,
    getLocalView: () => ({ active: true, alive: false, yaw: 0.4, pitch: 0, weaponId: state.localWeapon }),
    getCameraMode: () => state.cameraMode,
  };
  const ctx = {
    events,
    game,
    engine: { scene, camera: { position: new THREE.Vector3(0, 1.6, 6) }, getQuality: () => ({ preset: 'high' }) },
    world: createWorld(pad()),
    debug: { reportError: (source, err) => errors.push(err) },
    materials: null,
    weaponModels: null,
    ...extra,
  };
  const characters = createCharacters();
  await characters.init(ctx);
  const frame = (n = 1, each) => {
    for (let i = 0; i < n; i++) {
      each?.(i);
      characters.update(DT);
    }
  };
  return { ctx, characters, events, scene, state, errors, frame };
}

const soldiersIn = (scene) => scene.children.filter((o) => o.name === 'soldier');
const visibleSoldiers = (scene) => soldiersIn(scene).filter((o) => o.visible);

test('public surface of CONTRACT 9.9', async () => {
  const c = createCharacters();
  for (const name of ['init', 'update', 'getMuzzleWorld', 'getHeadWorld', 'buildSoldier', 'dispose']) assert.equal(typeof c[name], 'function', name);
  // buildSoldier works without a ctx (previews, the shell's loadout stage).
  const built = c.buildSoldier({ team: TEAM.BRAVO, lod: 1, weaponId: 'p9' });
  assert.ok(built.object.isGroup);
  for (const fn of ['setPose', 'update', 'fire', 'reload', 'melee', 'throwEquip', 'flinch', 'die', 'setWeapon', 'setCamo']) assert.equal(typeof built.animator[fn], 'function', fn);
  for (const name of ['handR', 'handL', 'head', 'chest']) assert.ok(built.object.getObjectByName(name), name);
  // A preview's soldier is released on its own (dispose, not the manager's teardown): the shared kit
  // of the live roster outlives it.
  assert.equal(typeof built.dispose, 'function', 'buildSoldier returns a dispose');
  built.dispose();
  const again = c.buildSoldier({ team: TEAM.ALPHA, lod: 1, weaponId: 'kr7' });
  assert.ok(again.object.getObjectByName('soldier-body').material, 'the kit still makes a body after one was released');
  again.dispose();
});

test('the first Graveyard match draws snapshot enemies and clears them on leaving', async () => {
  const t = await setup([]);
  const match = { matchId: 1, mode: 'zombies', mapId: 'graveyard' };
  let currentMatch = match;
  t.ctx.game.getMatch = () => currentMatch;
  t.ctx.game.getZombiesState = () => currentMatch && {
    enemies: [{ id: 91, zombieKind: 'shambler', x: 0, y: 0, z: -6, yaw: 0, flags: 0, hp: 50 }],
    cues: [],
  };
  t.events.emit(EV.MATCH_INCOMING, { match });
  for (let i = 0; i < 100 && !t.scene.getObjectByName('zombies'); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const horde = t.scene.getObjectByName('zombies');
  assert.ok(horde?.children.length >= 6 && horde.children.every((o) => !o.visible), 'every kind is staged before the first live draw');
  t.frame();
  assert.ok(horde.visible, 'the initial match owns its horde');
  assert.ok(horde.children.some((o) => o.visible && o.getObjectByName('zombie-body')), 'a snapshot activates a skinned mesh');
  currentMatch = null;
  t.events.emit(EV.MATCH_CLOSED, {});
  t.frame();
  assert.equal(t.scene.getObjectByName('zombies'), undefined, 'leaving releases the horde');
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
  assert.equal(t.scene.getObjectByName('zombies'), undefined);
});

test('one soldier per remote view, shown exactly while the view is alive', async () => {
  const views = [remote(2), remote(3), remote(4)];
  const t = await setup(views);
  t.frame(3);
  assert.equal(visibleSoldiers(t.scene).length, 3);
  // PLAYER_DIED never hides and PLAYER_SPAWNED never un-hides: only `alive` does.
  views[0].alive = false;
  t.frame(2);
  assert.equal(visibleSoldiers(t.scene).length, 2);
  t.events.emit(EV.PLAYER_SPAWNED, { playerId: 2, local: false, x: 0, y: 0, z: 0, yaw: 0, primary: 'hammer', secondary: 'p9', tactical: 'flash' });
  t.frame(2);
  assert.equal(visibleSoldiers(t.scene).length, 2, 'still hidden until the view turns alive');
  views[0].alive = true;
  views[0].weaponId = 'hammer';
  t.frame(2);
  assert.equal(visibleSoldiers(t.scene).length, 3);
  // The id disappears from the list, another leaves the room.
  views.pop();
  t.frame(1);
  assert.equal(soldiersIn(t.scene).length, 2);
  t.events.emit(EV.PLAYER_LEFT, { id: 3, name: 'Player 3', isBot: true });
  assert.equal(soldiersIn(t.scene).length, 1);
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

test('anchors: muzzle and head of a visible remote soldier', async () => {
  const views = [remote(2, { x: 5, z: -3, yaw: Math.PI / 2 })];
  const t = await setup(views);
  t.frame(30);
  const out = { x: 0, y: 0, z: 0 };
  assert.equal(t.characters.getHeadWorld(2, out), out);
  assert.ok(Math.hypot(out.x - 5, out.z + 3) < 0.4 && out.y > 1.5 && out.y < 1.8, JSON.stringify(out));
  assert.ok(t.characters.getMuzzleWorld(2, out));
  // Yaw +90 degrees looks toward -X: the muzzle is ahead of the body on that side, at shoulder height.
  assert.ok(out.x < 4.6 && out.y > 1.2 && out.y < 1.75, JSON.stringify(out));
  assert.equal(t.characters.getMuzzleWorld(99, out), null);
  views[0].alive = false;
  t.frame(1);
  assert.equal(t.characters.getHeadWorld(2, out), null);
  t.characters.dispose();
});

test('derived movement events for remote players', async () => {
  const views = [remote(2, { x: 0, z: 0, vz: -MOVE.WALK_SPEED })];
  const t = await setup(views);
  const got = { step: [], jump: 0, land: [], slide: [] };
  t.events.on(EV.FOOTSTEP, (p) => got.step.push({ ...p }));
  t.events.on(EV.JUMP, () => got.jump++);
  t.events.on(EV.LAND, (p) => got.land.push({ ...p }));
  t.events.on(EV.SLIDE, (p) => got.slide.push(p.stage));
  const v = views[0];
  const move = () => {
    v.x += v.vx * DT;
    v.z += v.vz * DT;
    // Keep the camera within earshot.
    t.ctx.engine.camera.position.set(v.x, 1.6, v.z + 6);
  };
  t.frame(60, move);
  got.step.length = 0;
  const z0 = v.z;
  t.frame(600, move);
  const per = Math.abs(v.z - z0) / got.step.length;
  assert.ok(Math.abs(per - MOVE.STRIDE_WALK) < 0.1, `a footstep every ${per.toFixed(2)} m at walk speed`);
  assert.deepEqual({ playerId: got.step[0].playerId, local: got.step[0].local, kind: got.step[0].kind, surface: got.step[0].surface }, { playerId: 2, local: false, kind: 'walk', surface: 'concrete' });

  // Sprint, then crouch: the kinds and strides of the simulation.
  v.flags = BASE | PFLAG.SPRINTING;
  v.vz = -MOVE.SPRINT_SPEED;
  t.frame(60, move);
  got.step.length = 0;
  let from = v.z;
  t.frame(600, move);
  assert.equal(got.step[got.step.length - 1].kind, 'sprint');
  assert.ok(Math.abs(Math.abs(v.z - from) / got.step.length - MOVE.STRIDE_SPRINT) < 0.15);
  v.flags = BASE | PFLAG.CROUCHED;
  v.vz = -MOVE.CROUCH_SPEED;
  t.frame(60, move);
  got.step.length = 0;
  from = v.z;
  t.frame(600, move);
  assert.equal(got.step[got.step.length - 1].kind, 'crouch');
  assert.ok(Math.abs(Math.abs(v.z - from) / got.step.length - MOVE.STRIDE_CROUCH) < 0.15, `crouch footstep every ${(Math.abs(v.z - from) / got.step.length).toFixed(2)} m`);

  // Jump and land: ON_GROUND edges.
  v.flags = PFLAG.ALIVE;
  v.vy = MOVE.JUMP_VELOCITY;
  t.frame(1, move);
  assert.equal(got.jump, 1);
  v.vy = -6;
  t.frame(30, move);
  v.flags = BASE;
  v.vy = 0;
  t.frame(1, move);
  assert.equal(got.land.length, 1);
  assert.equal(got.land[0].hard, false);
  assert.ok(Math.abs(got.land[0].speed - 6) < 1e-6);
  // Slide: SLIDING edges.
  v.flags = BASE | PFLAG.SLIDING | PFLAG.CROUCHED;
  t.frame(5, move);
  v.flags = BASE;
  t.frame(5, move);
  assert.deepEqual(got.slide, ['start', 'end']);

  // Out of range (40 m): silence.
  got.step.length = 0;
  v.vz = -MOVE.WALK_SPEED;
  t.frame(300, () => {
    v.z += v.vz * DT;
    t.ctx.engine.camera.position.set(v.x, 1.6, v.z + 60);
  });
  assert.equal(got.step.length, 0);
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

test('an enemy\'s corpse no longer glows: the highlight and its lift go out at the death', async () => {
  // Player 2 is an enemy, 20 m out: its living soldier glows with the far shape.
  const views = [remote(2, { x: 1, z: -14 })];
  const t = await setup(views);
  t.frame(10);
  const body = soldierAt(t.scene, 1, -14);
  const glow = body.getObjectByName('soldier-body').material.userData;
  assert.ok(glow.kitRim.value.w > 0 && glow.kitRimFar.value > 0, 'alive: it glows');
  views[0].alive = false;
  views[0].flags = 0;
  t.events.emit(EV.PLAYER_DIED, { playerId: 2, local: false, killerId: 3, cause: 'kr7', headshot: false, x: 1, y: 0, z: -14, dx: 0, dz: 1 });
  t.frame(5);
  assert.equal(soldierAt(t.scene, 1, -14), body, 'the same body is the corpse');
  assert.equal(glow.kitRim.value.w, 0, 'the corpse: no glow, no lift');
  assert.equal(glow.kitRimFar.value, 0);
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

test('death: the soldier becomes a corpse that lingers, fades and is released', async () => {
  const views = [remote(2, { x: 1, z: 1 }), remote(3)];
  const t = await setup(views);
  t.frame(10);
  views[0].alive = false;
  views[0].flags = 0;
  t.events.emit(EV.PLAYER_DIED, { playerId: 2, local: false, killerId: 3, cause: 'kr7', headshot: false, x: 1, y: 0, z: 1, dx: 0, dz: 1 });
  t.frame(1);
  // The body is still there (as the corpse); the living soldier of id 3 too.
  assert.equal(visibleSoldiers(t.scene).length, 2);
  t.frame(Math.round(3 / DT));
  const corpse = soldiersIn(t.scene).find((o) => Math.abs(o.position.x - 1) < 1e-6 && Math.abs(o.position.z - 1) < 1e-6);
  assert.ok(corpse, 'the corpse stays where the player died');
  const pelvis = new THREE.Vector3();
  corpse.updateMatrixWorld(true);
  corpse.getObjectByName('pelvis').getWorldPosition(pelvis);
  assert.ok(pelvis.y < 0.35, `corpse pelvis at ${pelvis.y.toFixed(2)}`);
  // Respawn elsewhere while the corpse is still lying there.
  views[0].alive = true;
  views[0].flags = BASE;
  views[0].x = 20;
  t.frame(2);
  assert.equal(visibleSoldiers(t.scene).length, 3);
  // The local player's death leaves a body too.
  t.state.local = { x: -4, y: 0, z: 2, vx: 0, vy: 0, vz: 0, yaw: 0.4, crouchT: 1, onGround: true, sliding: false };
  t.events.emit(EV.PLAYER_DIED, { playerId: 1, local: true, killerId: 3, cause: 'frag', headshot: false, x: -4, y: 0, z: 2, dx: 1, dz: 0 });
  t.frame(1);
  assert.equal(visibleSoldiers(t.scene).length, 4);
  t.frame(Math.round((CORPSE_LINGER + 2.5) / DT));
  assert.equal(soldiersIn(t.scene).length, 2, 'both corpses are gone, the two living soldiers remain');
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

test('the lens never sits inside a body (firstrun-2): in the death camera a soldier within NEAR_LENS of the camera is not drawn, living or a corpse, the local one too; drawn again once clear', async () => {
  assert.equal(NEAR_LENS, 1, 'its line within 1 m: its body, shoulders and gun within about 0.7 m');
  // The walker is a teammate, so its name tag shows near (Node draws no canvas: its tag gets a texture).
  const views = [remote(3, { x: 0, z: 0 }), remote(2, { x: 10, z: 0 })];
  const t = await setup(views);
  const cam = t.ctx.engine.camera.position;
  t.state.cameraMode = 'death';
  t.frame(1);
  for (const o of t.scene.children) if (o.isSprite) o.material.map = new THREE.Texture();
  t.frame(30);
  const walker = soldierAt(t.scene, 0, 0);
  const far = soldierAt(t.scene, 10, 0);
  assert.ok(walker.visible && far.visible);
  const tag = t.scene.children.find((o) => o.isSprite && o.visible && Math.hypot(o.position.x, o.position.z) < 0.5);
  assert.ok(tag, "the walker's name tag shows while it is clear of the lens");
  // A finisher walks through the death camera: the lens inside its chest, then beside its shoulder.
  for (const [x, y, z] of [[0, 1.2, 0.1], [0.4, 1.4, 0.3], [0, 0.4, 0.5], [0.6, 1.5, 0.7]]) {
    cam.set(x, y, z);
    t.frame(1);
    assert.equal(walker.visible, false, `hidden with the lens at ${x}, ${y}, ${z}: body, gun, shadow and its enemy glow alike`);
    assert.equal(far.visible, true, 'the rest are drawn');
    assert.equal(tag.visible, false, 'its name tag goes with it (firstrun-2 review)');
    assert.ok(t.characters.getHeadWorld(3, { x: 0, y: 0, z: 0 }), 'still on screen as far as the game is concerned: its anchors, its events');
  }
  cam.set(0, 1.4, 1.3);
  t.frame(1);
  assert.equal(walker.visible, true, 'clear of the lens: drawn again');
  // First person never hides an enemy (a knife fight is fought at arm's length).
  t.state.cameraMode = 'first';
  cam.set(0, 1.2, 0.1);
  t.frame(1);
  assert.equal(walker.visible, true, 'first person: drawn');
  // The local player's own body, the frame it dies, with the camera round where its eye was.
  t.state.cameraMode = 'death';
  t.state.local = { x: -4, y: 0, z: 2, vx: 0, vy: 0, vz: 0, yaw: 0.4, crouchT: 0, onGround: true, sliding: false };
  cam.set(-4, 1.6, 2);
  t.events.emit(EV.PLAYER_DIED, { playerId: 1, local: true, killerId: 3, cause: 'kr7', headshot: false, x: -4, y: 0, z: 2, dx: 1, dz: 0 });
  t.frame(1);
  const body = soldierAt(t.scene, -4, 2);
  assert.ok(body, 'the local corpse');
  assert.equal(body.visible, false, 'the lens in its head: not drawn');
  cam.set(-4, 1.5, -1.5);
  t.frame(1);
  assert.equal(body.visible, true, 'the camera pulled back: drawn');
  // Once it lies on the ground, a lens a hand above it hides it again, and a step away shows it.
  t.frame(90);
  body.updateMatrixWorld(true);
  const chest = new THREE.Vector3();
  body.getObjectByName('chest').getWorldPosition(chest);
  cam.set(chest.x, chest.y + 0.3, chest.z);
  t.frame(1);
  assert.equal(body.visible, false, 'a lying body under the lens');
  // A lens 0.92 m past its head along the body (firstrun-2 review): far from the feet, near the head, so the
  // head is what hides the body and not the feet. The fall's pose is random (death.js: a body lies where it
  // lands), so the body is scaled to this pose's length: the lens has to stand past the feet check whatever
  // the pose is, or the feet would hide the body and the head check would never be the one at work.
  const head = new THREE.Vector3();
  body.getObjectByName('head').getWorldPosition(head);
  const len0 = Math.hypot(head.x - body.position.x, head.z - body.position.z);
  body.scale.setScalar(Math.max(1.35, (2.75 - 0.92) / len0));
  body.updateMatrixWorld(true);
  body.getObjectByName('head').getWorldPosition(head);
  const len = Math.hypot(head.x - body.position.x, head.z - body.position.z);
  const ux = (head.x - body.position.x) / len;
  const uz = (head.z - body.position.z) / len;
  cam.set(head.x + ux * 0.92, head.y + 0.1, head.z + uz * 0.92);
  t.frame(1);
  assert.ok(len + 0.92 > 2.7, `the lens is ${(len + 0.92).toFixed(2)} m from the feet across the ground`);
  assert.equal(body.visible, false, 'a lens just past the head of a lying body');
  body.scale.setScalar(1);
  t.state.cameraMode = 'first';
  t.frame(1);
  assert.equal(body.visible, true, 'and every body is drawn again in first person');
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

/** What a soldier (or corpse) carries: every weapon model on it, by id ('knife' for the held knife). */
function carried(object) {
  const ids = [];
  object.traverse((o) => {
    if (o.userData?.weaponId) ids.push(o.userData.weaponId);
  });
  return ids.sort();
}
const soldierAt = (scene, x, z) => soldiersIn(scene).find((o) => Math.abs(o.position.x - x) < 1e-6 && Math.abs(o.position.z - z) < 1e-6);

test('enemy highlight: its shape follows the distance (kitRimFar 0 close, 1 far); team mates get none', async () => {
  // The camera stands at (0, 1.6, 6).
  const views = [remote(2, { x: 1, z: 3 }), remote(4, { x: 0, z: -44 }), remote(6, { x: 0, z: -14 }), remote(3, { x: -2, z: 0 })];
  const t = await setup(views);
  t.frame(3);
  const material = (x, z) => soldierAt(t.scene, x, z).getObjectByName('soldier-body').material.userData;
  const near = material(1, 3);
  const far = material(0, -44);
  const mid = material(0, -14);
  const mate = material(-2, 0);
  assert.equal(near.kitRimFar.value, 0, 'an enemy a few metres away: the near shape');
  assert.equal(far.kitRimFar.value, 1, 'an enemy 50 m away: the far shape');
  assert.ok(mid.kitRimFar.value > 0.2 && mid.kitRimFar.value < 0.6, `20 m: part way (${mid.kitRimFar.value})`);
  assert.ok(near.kitRim.value.w > 0 && far.kitRim.value.w > near.kitRim.value.w, 'enemies glow, more so far away');
  assert.equal(mate.kitRim.value.w, 0, 'a team mate does not');
  assert.equal(rimFar(5), 0);
  assert.equal(rimFar(80), 1);
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

test('name tags through a scope: the lens magnification is taken out, so a tag keeps its size in the lens', () => {
  let up = 0;
  const game = { getScopeOverlay: () => up, getLocalView: () => ({ fov: 70, scopeFov: 10 }) };
  const mag = Math.tan((35 * Math.PI) / 180) / Math.tan((5 * Math.PI) / 180);
  assert.equal(lensZoom(game), 1, 'at the hip');
  up = 1;
  assert.ok(Math.abs(lensZoom(game) - mag) < 1e-9, `fully up: the lens magnification (${mag.toFixed(2)})`);
  up = 0.5;
  assert.ok(Math.abs(lensZoom(game) - (1 + (mag - 1) / 2)) < 1e-9, 'half way up: half way there');
  assert.equal(lensZoom({ getScopeOverlay: () => 1, getLocalView: () => ({ fov: 70, scopeFov: 70 }) }), 1, 'no magnification, no change');
  assert.equal(lensZoom({}), 1, 'a game without a scope');

  // A tag divides its angular size by its zoom.
  const tags = createNameTags();
  const tag = tags.create();
  tag.sprite.material.map = new THREE.Texture();
  tag.dist = 20;
  tag.update(1, false, true);
  const hip = tag.sprite.scale.y;
  assert.ok(tag.sprite.visible && hip > 0);
  tag.zoom = 8;
  tag.update(1 / 60, false, true);
  assert.ok(Math.abs(tag.sprite.scale.y - hip / 8) < 1e-12, 'eight times smaller in the world, its usual size in an 8x lens');
  tag.dispose();
  tags.dispose();

  // The manager hands every tag the lens zoom of the frame.
  const scene = new THREE.Scene();
  const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
  const pool = createSoldierPool(() => env);
  const views = [remote(3, { x: 0, z: -20 })];
  const ctx = { events: createEventBus(), engine: { scene, camera: { position: new THREE.Vector3(0, 1.6, 6) } }, game: { ...game, getRemotePlayers: () => views } };
  env.ctx = ctx;
  const players = createRemotePlayers({ ctx, pool, tags: createNameTags() });
  up = 1;
  players.update(1 / 60, { budget: 6 });
  assert.ok(Math.abs(players.get(3).tag.zoom - mag) < 1e-9, 'scoped: the tag takes the lens magnification');
  up = 0;
  players.update(1 / 60, { budget: 6 });
  assert.equal(players.get(3).tag.zoom, 1, 'at the hip: none');
  players.clear();
  pool.dispose();
});

test('half-rate animation: a scoped distant soldier poses every frame, an unscoped one stays every other', () => {
  let up = 0;
  const views = [remote(3, { x: 0, z: -60 })];
  const game = { getScopeOverlay: () => up, getLocalView: () => ({ fov: 70, scopeFov: 10 }), getRemotePlayers: () => views };
  const scene = new THREE.Scene();
  const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
  const pool = createSoldierPool(() => env);
  const ctx = { events: createEventBus(), engine: { scene, camera: { position: new THREE.Vector3(0, 1.6, 0) } }, game, settings: { get: () => undefined } };
  env.ctx = ctx;
  const players = createRemotePlayers({ ctx, pool, tags: createNameTags() });
  const step = () => players.update(1 / 60, { budget: 6 });
  step();
  const animator = players.get(3).soldier.animator;
  let calls = 0;
  const real = animator.update;
  animator.update = (dt) => { calls++; real(dt); };
  for (let i = 0; i < 10; i++) step();
  assert.equal(calls, 5, 'unscoped at 60 m: posed every other frame');
  up = 1;
  calls = 0;
  for (let i = 0; i < 10; i++) step();
  assert.equal(calls, 10, 'scoped: the lens magnification makes the 60 m soldier close enough to pose every frame');
  up = 0.5;
  calls = 0;
  for (let i = 0; i < 10; i++) step();
  assert.equal(calls, 10, 'half raised: still under 45 m in lens-adjusted distance');
  players.clear();
  pool.dispose();
});

test('a soldier on screen changes what it holds with the view: the knife replaces the gun and back', async () => {
  const views = [remote(2, { x: 3, z: -1 })];
  const t = await setup(views);
  t.frame(10);
  const s = soldierAt(t.scene, 3, -1);
  assert.deepEqual(carried(s), ['kr7']);
  views[0].weaponId = 'knife';
  t.frame(2);
  assert.deepEqual(carried(s), ['knife'], 'switched to the knife: the rifle is gone');
  views[0].weaponId = 'p9';
  t.frame(2);
  assert.deepEqual(carried(s), ['p9'], 'and back to a gun: the knife is gone');
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

test('the pool: a soldier released by a gun holder and taken by a knife holder holds the knife at once', () => {
  const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
  const pool = createSoldierPool(() => env);
  const rifleman = pool.acquire(TEAM.ALPHA, 'kr7', 0);
  rifleman.animator.setPose(remote(2));
  rifleman.animator.update(DT);
  assert.deepEqual(carried(rifleman.object), ['kr7']);
  pool.release(rifleman);
  // Taken by a knife holder: checked straight after acquire, before any view has posed it.
  const knifeman = pool.acquire(TEAM.BRAVO, 'knife', 1);
  assert.equal(knifeman, rifleman, 'the released soldier is the one reused');
  assert.deepEqual(carried(knifeman.object), ['knife'], 'the previous owner\'s rifle is not carried over');
  // A corpse goes back with its weapon on the ground (dropped, then sunk): its next owner still gets its own.
  knifeman.animator.die(0, 1, false, { variant: 'back' });
  for (let i = 0; i < 60; i++) knifeman.animator.update(DT);
  pool.release(knifeman);
  const gunner = pool.acquire(TEAM.ALPHA, 'p9', 0);
  assert.equal(gunner, rifleman);
  assert.deepEqual(carried(gunner.object), ['p9']);
  assert.equal(gunner.animator.getWeaponObject().parent, gunner.anchors.handR, 'back in the hand');
  // An owner with nothing to show holds nothing, not the last owner's pistol.
  pool.release(gunner);
  assert.deepEqual(carried(pool.acquire(TEAM.ALPHA, '', 0).object), []);
  pool.dispose();
});

test('through the manager: a gun holder\'s corpse goes back to the pool and comes out holding the next player\'s knife', async () => {
  const views = [remote(2, { x: 1, z: 1 })];
  const t = await setup(views);
  t.frame(10);
  views[0].alive = false;
  views[0].flags = 0;
  t.events.emit(EV.PLAYER_DIED, { playerId: 2, local: false, killerId: 3, cause: 'kr7', headshot: false, x: 1, y: 0, z: 1, dx: 0, dz: 1 });
  t.frame(1);
  const corpse = soldierAt(t.scene, 1, 1);
  assert.ok(corpse);
  assert.deepEqual(carried(corpse), ['kr7']);
  t.frame(Math.round((CORPSE_LINGER + 2.5) / DT));
  assert.equal(corpse.parent, null, 'released');
  views.push(remote(4, { x: -3, z: 2, weaponId: 'knife' }));
  t.frame(1);
  const s = soldierAt(t.scene, -3, 2);
  assert.equal(s, corpse, 'the pooled body is reused');
  assert.deepEqual(carried(s), ['knife']);
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

test('the corpse of a knife holder shows the knife, never a stale gun (remote and local)', async () => {
  const views = [remote(2, { x: 1, z: 1, weaponId: 'knife' }), remote(3, { x: 5, z: 5 })];
  const t = await setup(views);
  t.frame(10);
  views[0].alive = false;
  views[0].flags = 0;
  t.events.emit(EV.PLAYER_DIED, { playerId: 2, local: false, killerId: 3, cause: 'kr7', headshot: false, x: 1, y: 0, z: 1, dx: 0, dz: 1 });
  t.frame(90);
  assert.deepEqual(carried(soldierAt(t.scene, 1, 1)), ['knife'], 'the remote knife holder drops the knife');
  // The rifleman leaves: his soldier goes back to the pool, still holding his kr7.
  const rifleman = soldierAt(t.scene, 5, 5);
  views.pop();
  t.events.emit(EV.PLAYER_LEFT, { id: 3, name: 'Player 3', isBot: true });
  // The local player dies holding the knife: the body is that pooled soldier, built from the local view.
  t.state.local = { x: -4, y: 0, z: 2, vx: 0, vy: 0, vz: 0, yaw: 0.4, crouchT: 0, onGround: true, sliding: false };
  t.state.localWeapon = 'knife';
  t.events.emit(EV.PLAYER_DIED, { playerId: 1, local: true, killerId: 3, cause: 'knife', headshot: false, x: -4, y: 0, z: 2, dx: 1, dz: 0 });
  t.frame(90);
  const body = soldierAt(t.scene, -4, 2);
  assert.equal(body, rifleman, 'the local body is the pooled rifleman');
  assert.deepEqual(carried(body), ['knife']);
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

test('a local bleed-out corpse carries PFLAG.DOWNED; an upright local death does not', async () => {
  const t = await setup([]);
  t.state.local = { x: -4, y: 0, z: 2, vx: 0, vy: 0, vz: 0, yaw: 0.4, crouchT: 1, onGround: true, sliding: false, downed: true };
  t.events.emit(EV.PLAYER_DIED, { playerId: 1, local: true, killerId: 3, cause: 'kr7', headshot: false, x: -4, y: 0, z: 2, dx: 1, dz: 0 });
  t.frame(1);
  const downed = t.characters._dev.corpses()[0];
  assert.ok(downed, 'the local bleed-out body exists');
  assert.ok((downed.animator.state.flags & PFLAG.DOWNED) !== 0, 'bleed-out: the local corpse pose is downed');
  assert.deepEqual(t.errors, []);
  t.characters.dispose();

  const u = await setup([]);
  u.state.local = { x: -4, y: 0, z: 2, vx: 0, vy: 0, vz: 0, yaw: 0.4, crouchT: 0, onGround: true, sliding: false, downed: false };
  u.events.emit(EV.PLAYER_DIED, { playerId: 1, local: true, killerId: 3, cause: 'kr7', headshot: false, x: -4, y: 0, z: 2, dx: 1, dz: 0 });
  u.frame(1);
  const upright = u.characters._dev.corpses()[0];
  assert.ok(upright, 'the upright local body exists');
  assert.equal(upright.animator.state.flags & PFLAG.DOWNED, 0, 'upright death: no downed flag');
  assert.deepEqual(u.errors, []);
  u.characters.dispose();
});

test('one-shot events reach the right soldier and nothing throws', async () => {
  const views = [remote(2), remote(3)];
  const t = await setup(views);
  t.frame(5);
  t.events.emit(EV.REMOTE_FIRE, { playerId: 2, local: false, weaponId: 'kr7', pellets: [] });
  t.events.emit(EV.REMOTE_RELOAD, { playerId: 2, weaponId: 'kr7', empty: true, x: 0, y: 0, z: 0 });
  t.events.emit(EV.MELEE, { playerId: 3, local: false, hit: 0, x: 0, y: 0, z: 0, surface: 'concrete', victimId: 0 });
  t.events.emit(EV.THROW, { playerId: 3, local: false, kind: 'smoke', projId: 7, x: 0, y: 1, z: 0, vx: 0, vy: 0, vz: -10, fuse: 1 });
  t.events.emit(EV.HIT, { victimId: 2, attackerId: 3, damage: 20, zone: 1, x: 4, y: 1.2, z: 0, fatal: false, cause: 'kr7', victimHp: 80, sx: 6, sy: 1.5, sz: 0, victimLocal: false, attackerLocal: false });
  t.events.emit(EV.REMOTE_FIRE, { playerId: 42, local: false, weaponId: 'kr7', pellets: [] });
  t.frame(120);
  // Grenades: one model per projectile, released as soon as it leaves the list.
  t.state.projectiles = [{ id: 7, kind: 'smoke', x: 0, y: 1, z: -2, vx: 0, vy: 1, vz: -9, owner: 3 }, { id: -1, kind: 'frag', x: 1, y: 1, z: -2, vx: 2, vy: 1, vz: -9, owner: 1 }];
  t.frame(3);
  assert.equal(t.scene.children.filter((o) => o.name.startsWith('grenade-')).length, 2);
  t.state.projectiles = [t.state.projectiles[1]];
  t.frame(1);
  assert.equal(t.scene.children.filter((o) => o.name.startsWith('grenade-')).length, 1);
  t.events.emit(EV.WORLD_UNLOADED, {});
  assert.equal(soldiersIn(t.scene).length, 0);
  assert.equal(t.scene.children.filter((o) => o.name.startsWith('grenade-')).length, 0);
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
});

test('budget: 11 remote soldiers within 50 draw calls and 0.15 ms each', async () => {
  const views = [];
  for (let i = 0; i < 11; i++) views.push(remote(i + 2, { x: (i % 4) * 2 - 3, z: -Math.floor(i / 4) * 3, vz: -MOVE.WALK_SPEED, pitch: 0.1 }));
  const t = await setup(views);
  const advance = () => {
    for (const v of views) v.z += v.vz * DT;
    t.ctx.engine.camera.position.z = views[0].z + 8;
  };
  t.frame(400, advance);
  let calls = 0;
  let triangles = 0;
  t.scene.traverseVisible((o) => {
    if (o.isMesh || o.isSprite) {
      calls += Array.isArray(o.material) ? o.material.length : 1;
      if (o.isMesh) triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
    }
  });
  // Soldier 1 + stand-in weapon 1 here; real LOD 1 weapons are at most 2, tags 1: 11 x 4 = 44.
  assert.ok(calls <= 22 + 11, `${calls} draw calls`);
  assert.ok(triangles < 11 * 6200, `${triangles} triangles`);
  // Median of 3 blocks (Tier 6.3, the weaponmodels-models shape): the same
  // 600 frames split into 3 blocks of 200; a transient stall lands in one
  // block and the median ignores it, while a real regression slows all
  // three. Budget (SOLDIER_BUDGET_MS) unchanged.
  const framesPerBlock = 200;
  const blocks = [];
  for (let b = 0; b < 3; b++) {
    const samples = [];
    for (let i = 0; i < framesPerBlock; i++) {
      const f0 = performance.now();
      advance();
      t.characters.update(DT);
      samples.push((performance.now() - f0) / views.length);
    }
    blocks.push(soldierStats(samples));
  }
  const median3 = (xs) => [...xs].sort((a, b) => a - b)[1];
  const mean = median3(blocks.map((b) => b.mean));
  const p90 = median3(blocks.map((b) => b.p90));
  const budget = { mean: mean < SOLDIER_BUDGET_MS, p90: p90 < SOLDIER_BUDGET_MS };
  console.log(`characters: median-block ${mean.toFixed(4)} ms per soldier per frame (p90 ${p90.toFixed(4)}; block means ${blocks.map((b) => b.mean.toFixed(4)).join('/')}, block p90s ${blocks.map((b) => b.p90.toFixed(4)).join('/')}), ${calls} draw calls, ${triangles} triangles for 11 soldiers`);
  assert.ok(budget.mean, `${mean.toFixed(3)} ms per soldier (median block mean, blocks ${blocks.map((b) => b.mean.toFixed(3)).join('/')}; mean budget ${SOLDIER_BUDGET_MS})`);
  assert.ok(budget.p90, `${p90.toFixed(3)} ms per soldier at p90 (median block p90, blocks ${blocks.map((b) => b.p90.toFixed(3)).join('/')}; budget ${SOLDIER_BUDGET_MS})`);
  t.characters.dispose();
});

test('soldier budget gate rejects a tail hidden under the mean', () => {
  // 540 fast frames and 60 slow ones (a tenth of the frames): the mean stays far under
  // 0.15 ms per soldier while the p90 frame is the slow one.
  const samples = [...Array(540).fill(0.01), ...Array(60).fill(0.5)];
  const stats = soldierStats(samples);
  const gate = soldierBudget(samples);
  assert.ok(stats.mean < SOLDIER_BUDGET_MS, `mean ${stats.mean.toFixed(3)} ms passes the mean-only check`);
  assert.ok(stats.p90 > SOLDIER_BUDGET_MS, `p90 ${stats.p90.toFixed(3)} ms is over the ${SOLDIER_BUDGET_MS} ms budget`);
  assert.ok(gate.mean, 'the mean-only gate passes this distribution');
  assert.ok(!gate.p90, 'the p90 gate rejects it');
});

test('budget with real lod 1 weapons: 11 remote soldiers within 50 draw calls, and one call more per soldier while it reloads (the split magazine)', async () => {
  const mod = await import('../client/src/models/weapons/index.js');
  const weaponModels = mod.createWeaponModels({ prewarm: false });
  await weaponModels.init({ materials: null, debug: { reportError() {} } });
  const guns = ['kr7', 'vesper', 'warden', 'p9', 'longbow', 'bulwark'];
  const views = [];
  for (let i = 0; i < 11; i++) views.push(remote(i + 2, { x: (i % 4) * 2 - 3, z: -Math.floor(i / 4) * 3, weaponId: guns[i % guns.length] }));
  const t = await setup(views, { weaponModels });
  const count = () => {
    let calls = 0;
    t.scene.traverseVisible((o) => {
      if (o.isMesh || o.isSprite) calls += Array.isArray(o.material) ? o.material.length : 1;
    });
    return calls;
  };
  t.frame(60);
  const rest = count();
  assert.ok(rest <= 50, `${rest} draw calls at rest`);
  for (const v of views) {
    v.flags = BASE | PFLAG.RELOADING;
    t.events.emit(EV.REMOTE_RELOAD, { playerId: v.id, weaponId: v.weaponId, empty: false, x: v.x, y: v.y, z: v.z });
  }
  // 0.25 s in: every magazine is out of its well and in the hand (none is in the pouch yet).
  t.frame(15);
  const reloading = count();
  assert.equal(reloading, rest + views.length, `${reloading} draw calls with all 11 reloading against ${rest} at rest`);
  assert.deepEqual(t.errors, []);
  t.characters.dispose();
  weaponModels.dispose();
});

test('feet find the real ground: a step under one foot', async () => {
  // A 0.2 m platform covering everything in front of z = -0.08: the leading (left) foot of the idle stance stands on it.
  const b = new MapBuilder({ id: 'characters_step', name: 'Step', blurb: 'One step for the foot placement test.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  b.box([-5, 0, -5], [5, 0.2, -0.08], 'concrete');
  b.seal();
  const events = createEventBus();
  const scene = new THREE.Scene();
  const views = [remote(2, { x: 0, z: 0 })];
  const ctx = {
    events,
    game: { getRemotePlayers: () => views, getRemotePlayer: () => views[0], getProjectiles: () => [], getCrosshairTarget: () => null, getPlayerName: () => 'Two' },
    engine: { scene, camera: { position: new THREE.Vector3(0, 1.6, 5) }, getQuality: () => ({ preset: 'high' }) },
    world: createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 })),
    debug: { reportError: (source, err) => assert.fail(err) },
  };
  const characters = createCharacters();
  await characters.init(ctx);
  for (let i = 0; i < 90; i++) characters.update(DT);
  const soldier = scene.children.find((o) => o.name === 'soldier');
  soldier.updateMatrixWorld(true);
  const sole = (name) => new THREE.Vector3(0, -0.1, -0.125).applyMatrix4(soldier.getObjectByName(name).matrixWorld);
  const left = sole('footL');
  const right = sole('footR');
  assert.ok(left.z < -0.08 && Math.abs(left.y - 0.2) < 0.03, `leading foot on the step: ${left.y.toFixed(3)} at z ${left.z.toFixed(2)}`);
  assert.ok(right.z > -0.08 && Math.abs(right.y) < 0.03, `rear foot on the floor: ${right.y.toFixed(3)} at z ${right.z.toFixed(2)}`);
  characters.dispose();
});

test('camo programs: init compiles, after the stock soldier, the world camo warm-up (weaponModels.buildCamoWarmup, plain meshes); a preset change compiles both again', async () => {
  const scene = new THREE.Scene();
  const compiled = [];
  const asked = [];
  const events = createEventBus();
  const ctx = {
    events,
    game: { getRemotePlayers: () => [], getRemotePlayer: () => null, getProjectiles: () => [], getCrosshairTarget: () => null, getPlayerName: () => '' },
    engine: {
      scene,
      camera: { position: new THREE.Vector3(0, 1.6, 5) },
      getQuality: () => ({ preset: 'high' }),
      async precompile(o) {
        compiled.push(o.name);
      },
    },
    world: createWorld(pad()),
    debug: { reportError: (source, err) => assert.fail(`${source}: ${err && err.message}`) },
    weaponModels: {
      buildWeaponModel: () => null,
      buildEquipmentModel: () => new THREE.Group(),
      buildCamoWarmup(opts) {
        asked.push(opts);
        const g = new THREE.Group();
        g.name = 'camo-warmup';
        return g;
      },
    },
  };
  const characters = createCharacters();
  await characters.init(ctx);
  assert.deepEqual(compiled, ['soldier', 'camo-warmup', 'ammodrops'], 'the stock soldier, then the camo programs, then the unlit ammo-box program');
  assert.deepEqual(asked, [undefined], 'plain meshes: a held gun is plain');
  events.emit(EV.QUALITY_CHANGED, { preset: 'low' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(compiled, ['soldier', 'camo-warmup', 'ammodrops', 'soldier', 'camo-warmup'], 'the lit programs again for the new light count; the unlit boxes stay');
  characters.dispose();
});

test('name tags: readable on screen at 1366 x 768 and scaled with the HUD size, not 0.03 rad (polish 1)', async () => {
  const { nameTagAngle, NAME_TAG_PX, hudScaleFor, hudSizeScale } = await import('../shared/hudSize.js');
  const { TAG_TEXT_SHARE } = await import('../client/src/entities/nameTags.js');
  // The angle a tag spans is its height on screen through the camera: px = angle * focal.
  const focal = (h, fov) => h / 2 / Math.tan((fov * Math.PI) / 360);
  assert.ok(Math.abs(nameTagAngle(650, 70, 1) * focal(650, 70) - NAME_TAG_PX) < 1e-9);
  // Its capitals are at least 9 px at Medium on a 1366 x 768 laptop (about 6 px before: unreadable).
  assert.ok(NAME_TAG_PX * TAG_TEXT_SHARE * 0.7 >= 9, `capitals ${(NAME_TAG_PX * TAG_TEXT_SHARE * 0.7).toFixed(1)} px`);
  assert.ok(nameTagAngle(650, 70, 1) > 0.03 * 1.8, 'about twice the old tag');
  // The HUD size scales it as it scales the HUD; a 1080p screen as the HUD grows there.
  assert.ok(Math.abs(nameTagAngle(650, 70, hudSizeScale('large')) / nameTagAngle(650, 70, 1) - 1.2) < 1e-9);
  assert.ok(Math.abs(hudScaleFor(1920, 1080) - 1.2) < 1e-9);

  // The manager hands each tag the frame's angle, from the view size, the camera's FOV and the setting.
  const scene = new THREE.Scene();
  const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
  const pool = createSoldierPool(() => env);
  const views = [remote(3, { x: 0, z: -20 })];
  let size = 'large';
  const camera = { position: new THREE.Vector3(0, 1.6, 6), fov: 70 };
  const ctx = { events: createEventBus(), settings: { get: (k) => (k === 'hudSize' ? size : undefined) }, engine: { scene, camera }, game: { getRemotePlayers: () => views } };
  env.ctx = ctx;
  const players = createRemotePlayers({ ctx, pool, tags: createNameTags() });
  players.setView(1366, 650);
  players.update(1 / 60, { budget: 6 });
  const want = nameTagAngle(650, 70, hudScaleFor(1366, 650) * hudSizeScale('large'));
  assert.ok(Math.abs(players.get(3).tag.angle - want) < 1e-12, `large: ${players.get(3).tag.angle}`);
  size = 'small';
  camera.fov = 50;
  // Node draws no canvas: give the tag a texture so it shows.
  players.get(3).tag.sprite.material.map = new THREE.Texture();
  players.update(1 / 60, { budget: 6 });
  assert.ok(Math.abs(players.get(3).tag.angle - nameTagAngle(650, 50, hudSizeScale('small'))) < 1e-12, 'small, through a narrower FOV: the same pixels');
  // And the sprite is that angle at its distance (held to 3.5..55 m), divided by a lens's zoom.
  const tag = players.get(3).tag;
  assert.ok(Math.abs(tag.sprite.scale.y - tag.angle * tag.dist) < 1e-9, `${tag.sprite.scale.y} vs ${tag.angle} x ${tag.dist} = ${tag.angle * tag.dist}, visible ${tag.sprite.visible}`);
  players.clear();
  pool.dispose();
});

test('a match load hides a soldier per team and level of detail, and a name tag, for the warm-up; at MATCH_READY the soldiers go into the pool for the players who spawn', async () => {
  const t = await setup([], { settings: { get: (key) => (key === 'loadout' ? { primary: 'vesper', secondary: 'p9' } : undefined) } });
  const before = soldiersIn(t.scene).length;
  t.characters.onMatchStart({});
  const warm = soldiersIn(t.scene).slice(before);
  assert.equal(warm.length, 6, 'teams 0, 1 and 2, each at both levels of detail');
  assert.ok(warm.every((o) => !o.visible), 'never seen');
  let casts = false;
  warm[0].traverse((o) => {
    if (o.castShadow) casts = true;
  });
  assert.ok(casts, 'they cast shadows, so the warm-up makes their shadow programs too');
  const tag = t.scene.children.find((o) => o.name === 'warm-name-tag');
  assert.ok(tag && tag.isSprite && tag.material.map, 'a name tag with its map: the tag program');
  t.events.emit(EV.MATCH_READY, {});
  assert.equal(soldiersIn(t.scene).length, before, 'out of the world when the match is ready');
  assert.equal(t.scene.children.some((o) => o.name === 'warm-name-tag'), false);
  assert.deepEqual(t.errors, []);
});

test('a knife hit that does not kill lands with weight: the victim flinches harder than from a bullet, on the same eased springs (2026-11-24)', async () => {
  /** How far the struck soldier's chest turns from where it is without the hit, at most, over 0.5 s. */
  async function swing(cause) {
    const t = await setup([remote(2)]);
    t.frame(3);
    const chest = soldiersIn(t.scene)[0].getObjectByName('chest');
    const q0 = [];
    if (cause !== null) {
      t.events.emit(EV.HIT, { victimId: 2, attackerId: 1, damage: 55, zone: 1, x: 4, y: 1.3, z: 0, fatal: false, cause: causeIndex(cause), victimHp: 45, sx: 4, sy: 1.6, sz: 1.5, victimLocal: false, attackerLocal: true });
    }
    for (let i = 0; i < 30; i++) {
      t.frame(1);
      q0.push(chest.getWorldQuaternion(new THREE.Quaternion()));
    }
    return q0;
  }
  const still = await swing(null);
  const turn = (track) => Math.max(...track.map((q, i) => q.angleTo(still[i])));
  const gun = turn(await swing('kr7'));
  const knife = turn(await swing('knife'));
  assert.ok(gun > 1e-3, `a bullet moves the body (${gun.toFixed(4)} rad)`);
  assert.ok(knife > 1.5 * gun, `the knife's flinch ${knife.toFixed(4)} rad against the bullet's ${gun.toFixed(4)}`);
  assert.ok(knife < 0.5, 'small: a flinch, not a stagger');
});

test('a disposed characters manager ignores the late flashlight chunk', async () => {
  const events = createEventBus();
  const scene = new THREE.Scene();
  const subscribed = [];
  const on = events.on.bind(events);
  events.on = (name, fn) => {
    subscribed.push(name);
    return on(name, fn);
  };
  const ctx = {
    events,
    game: {},
    engine: { scene, setBeam() {}, getQuality: () => ({ preset: 'high' }) },
    world: createWorld(pad()),
    debug: { reportError() {} },
  };
  const characters = createCharacters();
  const init = characters.init(ctx).catch(() => {});
  characters.dispose();
  const before = subscribed.length;
  await init;
  // Let the flashlight chunk's dynamic import settle after dispose.
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(!!scene.getObjectByName('flashlight-cone'), false, 'the late chunk added no scene object');
  assert.deepEqual(subscribed.slice(before), [], 'the late chunk registered no event listener');
});

test('a disposed characters manager ignores late marker and replay chunks (CRITIQUE 24.3)', async () => {
  const events = createEventBus();
  const scene = new THREE.Scene();
  const errors = [];
  const ctx = {
    events,
    game: {},
    engine: { scene, camera: { position: new THREE.Vector3(0, 1.6, 6) }, getQuality: () => ({ preset: 'high' }) },
    world: createWorld(pad()),
    debug: { reportError: (source, err) => errors.push(err) },
  };
  const characters = createCharacters();
  await characters.init(ctx);
  // Start every lazy chunk, then dispose before any import settles.
  const loads = [
    ['bounty marker', 'bounty-marker', characters.loadBountyMarker()],
    ['ping marker', null, characters.loadPingMarker()],
    ['bomb marker', 'bomb-site', characters.loadBombMarker()],
    ['site marker', 'stronghold-site', characters.loadSiteMarker()],
    ['replay roster', null, characters._dev.replayReady()],
  ];
  characters.dispose();
  const results = await Promise.all(loads.map(([, , p]) => p));
  for (let i = 0; i < loads.length; i++) {
    const [label, objectName] = loads[i];
    if (objectName) assert.equal(!!scene.getObjectByName(objectName), false, `${label}: the late chunk added no scene object`);
    assert.equal(results[i], null, `${label}: no assignment after dispose`);
  }
  assert.deepEqual(errors, []);
});

test('match end frees the name-tag textures, so a long session does not hoard one canvas per callsign', async () => {
  // Node draws no canvas: a minimal fake canvas makes drawTag produce a real CanvasTexture.
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => {
      const g = new Proxy({}, {
        get: (t, p) => (p === 'measureText' ? () => ({ width: 120 }) : p in t ? t[p] : () => {}),
        set: (t, p, v) => ((t[p] = v), true),
      });
      return { width: 0, height: 0, getContext: () => g };
    },
  };
  try {
    const t = await setup([remote(3)]);
    t.frame(3);
    const maps = [];
    t.scene.traverse((o) => { if (o.name === 'name-tag' && o.material.map) maps.push(o.material.map); });
    assert.ok(maps.length >= 1, 'a tag texture was drawn for the soldier');
    let freed = 0;
    for (const m of maps) m.addEventListener('dispose', () => freed++);
    t.events.emit(EV.MATCH_CLOSED, {});
    assert.ok(freed >= 1, 'closing the match disposed the cached tag textures');
    t.characters.dispose();
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }
});
