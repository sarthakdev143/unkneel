// ctx.characters during a killcam (CONTRACT 9.9, 7.5 "Killcam"): a second roster draws the replay's views
// (game.getReplayViews) with the live soldiers borrowed by id, so the cut builds no soldier; the live
// roster is suspended (its handlers find no soldier to pose); a live death during the replay is a corpse
// of its own, posed from the live view, never the borrowed body; corpses, tags and dog tags are hidden;
// the replay's events reach the replay's bodies; at the end every body goes back, posed live again.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { EV, createEventBus } from '../shared/events.js';
import { PFLAG, TEAM } from '../shared/constants.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { createCharacters } from '../client/src/entities/index.js';

const DT = 1 / 60;
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const YOU = 1;

function pad() {
  const b = new MapBuilder({ id: 'killcam_pad', name: 'Pad', blurb: 'Flat pad for the killcam roster tests.' });
  b.bounds([-60, -0.5, -60], [60, 12, 60]);
  b.ground('concrete');
  b.seal();
  return b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
}
const view = (id, over = {}) => ({ id, name: `Player ${id}`, team: id % 2 ? TEAM.ALPHA : TEAM.BRAVO, isBot: true, enemy: id % 2 === 0, alive: true, x: id * 2, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, flags: BASE, weaponId: 'kr7', health: 100, lean: 0, ...over });

async function setup() {
  const events = createEventBus();
  const errors = [];
  const scene = new THREE.Scene();
  const state = { live: [view(2), view(4), view(6)], replay: [], mode: 'death', projectiles: [] };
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

const soldiers = (scene) => scene.children.filter((o) => o.name === 'soldier');
const at = (scene, x) => soldiers(scene).filter((o) => o.visible && Math.abs(o.position.x - x) < 0.01);
function start(t, replay) {
  t.state.replay = replay;
  t.state.mode = 'replay';
  t.events.emit(EV.REPLAY_STATE, { active: true, phase: 'play', kind: 'killcam', subjectId: 4, victimId: YOU, label: 'killed', shot: 0, shots: 1, reason: '', weapons: [], camo: 'stock', team: 0 });
}
function stop(t) {
  t.state.replay = [];
  t.state.mode = 'death';
  t.events.emit(EV.REPLAY_STATE, { active: false, phase: 'end', kind: 'killcam', subjectId: 4, victimId: YOU, label: 'killed', shot: 0, shots: 1, reason: 'done', weapons: [], camo: 'stock', team: 0 });
}

test('the replay borrows the live soldiers by id: the cut builds none for them, only for the victim', async () => {
  const t = await setup();
  t.frame(3);
  const live2 = t.characters._dev.liveSoldier(2);
  assert.ok(live2);
  const before = soldiers(t.scene).length;
  // The subject (4) is not drawn; 2 and 6 at the replay's places; the victim (you) from its own rows.
  start(t, [view(2, { x: 20 }), view(6, { x: 30 }), view(YOU, { x: 40, enemy: true })]);
  t.frame(2);
  assert.equal(t.characters._dev.replaySoldier(2), live2, 'the same body');
  assert.equal(at(t.scene, 20).length, 1);
  assert.equal(at(t.scene, 30).length, 1);
  assert.equal(at(t.scene, 40).length, 1, 'the victim drawn');
  assert.equal(at(t.scene, 4 * 2).length, 0, 'the live roster is hidden (4 is the subject)');
  assert.equal(soldiers(t.scene).length, before + 1, 'one soldier more: the victim\'s');
  assert.deepEqual(t.errors, []);
});

test('suspended live handlers: a live shot poses nothing; the replay\'s shot reaches the replay\'s body', async () => {
  const t = await setup();
  t.frame(2);
  start(t, [view(2, { x: 20 })]);
  t.frame(1);
  const s2 = t.characters._dev.replaySoldier(2);
  let fired = 0;
  const real = s2.animator.fire;
  s2.animator.fire = (...a) => {
    fired++;
    return real.apply(s2.animator, a);
  };
  t.events.emit(EV.REMOTE_FIRE, { playerId: 2, weaponId: 'kr7', pelletCount: 0, pellets: [] });
  assert.equal(fired, 0, 'the live timeline never poses a borrowed body');
  t.events.emit(EV.REPLAY_EVENT, { type: 'fire', subject: false, playerId: 2, weaponId: 'kr7', shot: { playerId: 2, weaponId: 'kr7', pelletCount: 0, pellets: [] } });
  assert.equal(fired, 1);
});

test('a live death during the replay: its corpse is a body of its own, at the live place; the borrowed one plays on', async () => {
  const t = await setup();
  t.frame(2);
  start(t, [view(2, { x: 20 })]);
  t.frame(1);
  const s2 = t.characters._dev.replaySoldier(2);
  t.state.live[0].alive = false;
  t.events.emit(EV.PLAYER_DIED, { playerId: 2, local: false, killerId: 6, cause: 'kr7', headshot: false, x: 4, y: 0, z: 0, dx: 0, dz: 1 });
  t.frame(2);
  assert.equal(t.characters._dev.replaySoldier(2), s2, 'still the replay\'s');
  assert.equal(at(t.scene, 20).length, 1);
  const corpse = t.characters._dev.corpses().find((c) => c !== s2);
  assert.ok(corpse, 'a corpse of its own');
  assert.ok(Math.abs(corpse.object.position.x - 4) < 0.01, 'posed from the live view');
  assert.equal(corpse.object.visible, false, 'hidden while the replay plays');
  stop(t);
  t.frame(2);
  assert.equal(corpse.object.visible, true, 'shown again after it');
  assert.deepEqual(t.errors, []);
});


test('the end: borrowed bodies go back and are posed live again; the victim\'s goes to the pool', async () => {
  const t = await setup();
  t.frame(2);
  const live2 = t.characters._dev.liveSoldier(2);
  start(t, [view(2, { x: 20 }), view(YOU, { x: 40 })]);
  t.frame(2);
  const victim = t.characters._dev.replaySoldier(YOU);
  stop(t);
  t.frame(2);
  assert.equal(t.characters._dev.liveSoldier(2), live2, 'back with its owner');
  assert.equal(at(t.scene, 4).length, 1, 'posed at its live place');
  assert.equal(at(t.scene, 20).length, 0);
  assert.equal(at(t.scene, 40).length, 0);
  assert.equal(victim.object.parent, null, 'the victim\'s replay body left the scene (pooled)');
  // Another replay borrows again.
  start(t, [view(2, { x: 25 })]);
  t.frame(1);
  assert.equal(t.characters._dev.replaySoldier(2), live2);
  stop(t);
  t.frame(1);
  assert.deepEqual(t.errors, []);
});

test('a match load makes your sidearm\'s third-person model for the replay', async () => {
  const t = await setup();
  const built = [];
  t.ctx.weaponModels = { buildWeaponModel: (id, opts) => (built.push(`${id}:${opts.lod}`), null), buildEquipmentModel: () => null };
  t.ctx.settings = { get: (k) => (k === 'loadout' ? { primary: 'kr7', secondary: 'p9', tactical: 'flash' } : undefined) };
  t.characters.onMatchStart({});
  assert.ok(built.includes('p9:1'), `built: ${built.join(', ')}`);
});

test('a borrowed body\'s player leaves mid-replay: the replay draws it to the end, then it goes to the pool (no error, no stray body)', async () => {
  const t = await setup();
  t.frame(2);
  const before = soldiers(t.scene).length;
  start(t, [view(2, { x: 20 }), view(6, { x: 30 })]);
  t.frame(2);
  const s2 = t.characters._dev.replaySoldier(2);
  assert.ok(s2);
  // 2 leaves the match: gone from the live list (and its room entry) while the replay plays.
  t.state.live = t.state.live.filter((v) => v.id !== 2);
  t.events.emit(EV.PLAYER_LEFT, { playerId: 2 });
  t.frame(3);
  assert.equal(t.characters._dev.replaySoldier(2), s2, 'still the replay\'s');
  assert.equal(at(t.scene, 20).length, 1, 'drawn at its replay place');
  stop(t);
  t.frame(3);
  assert.equal(t.characters._dev.liveSoldier(2), null, 'no live body for a player who left');
  assert.equal(at(t.scene, 20).length, 0);
  assert.equal(at(t.scene, 4).length, 0, 'nor at its old live place');
  assert.ok(soldiers(t.scene).filter((o) => o.visible).length <= before - 1, 'no stray body');
  assert.deepEqual(t.errors, []);
});

test('a body the replay drew that its kill takes falls as the replay\'s own corpse; at the end it stands again, live, for its owner', async () => {
  const t = await setup();
  t.frame(3);
  const live2 = t.characters._dev.liveSoldier(2);
  start(t, [view(2), view(6)]);
  t.frame(2);
  assert.equal(t.characters._dev.replaySoldier(2), live2, 'borrowed');
  // Play of the Match's earlier victim: its kill as the replay shows it, then its view drawn dead.
  t.events.emit(EV.REPLAY_EVENT, { type: 'kill', subject: true, killerId: 4, victimId: 2, dx: 0, dz: 1, headshot: false, held: false });
  t.state.replay = [view(2, { alive: false, flags: PFLAG.ON_GROUND }), view(6)];
  t.frame(30);
  assert.equal(live2.animator.dead, true, 'it fell');
  assert.equal(live2.object.visible, true, 'its corpse is drawn in the replay');
  assert.ok(live2.object.parent, 'still in the scene');
  // The held victim never falls.
  const s6 = t.characters._dev.replaySoldier(6);
  t.events.emit(EV.REPLAY_EVENT, { type: 'kill', subject: true, killerId: 4, victimId: 6, dx: 0, dz: 1, headshot: false, held: true });
  t.frame(2);
  assert.equal(s6.animator.dead, false);
  // A live corpse is none of it.
  assert.ok(!t.characters._dev.corpses().includes(live2));
  stop(t);
  t.frame(2);
  assert.equal(t.characters._dev.liveSoldier(2), live2, 'back to its owner');
  assert.equal(live2.animator.dead, false, 'standing, posed live again');
  assert.equal(live2.object.visible, true);
  assert.deepEqual(t.errors, []);
});

test('the lead makes spares for the bodies the replay may draw (`spares`), one a frame, and says when they are made (`wait`)', async () => {
  const t = await setup();
  t.frame(2);
  const wait = [];
  t.events.emit(EV.REPLAY_STATE, { active: false, phase: 'lead', kind: 'potm', subjectId: 4, victimId: YOU, label: 'potm', shot: 0, shots: 1, reason: '', weapons: [], camos: [], team: 0, spares: 5, wait });
  assert.equal(wait.length, 1);
  let made = false;
  wait[0].then(() => (made = true));
  t.frame(4);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(made, false, 'one a frame: five frames');
  t.frame(1);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(made, true);
});

test('the warm keeps the pool full while the lead is up, and the promise settles only when it really does', async () => {
  const t = await setup();
  t.frame(2);
  const wait = [];
  t.events.emit(EV.REPLAY_STATE, { active: false, phase: 'lead', kind: 'potm', subjectId: 4, victimId: YOU, label: 'potm', shot: 0, shots: 1, reason: '', weapons: [], camos: [], team: 0, spares: 2, wait });
  assert.equal(wait.length, 1);
  let made = false;
  wait[0].then(() => (made = true));
  t.frame(1);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.characters._dev.poolStats().size, 1, 'one spare made');
  assert.equal(made, false, 'the promise waits for the second');
  // A live player arrives and takes the pool's soldier: the warm makes another, and the promise waits.
  t.state.live.push(view(8));
  t.frame(1);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(made, false, 'the pool is short again: the promise still waits');
  t.frame(1);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(made, true, 'the pool holds the spares: the promise settles');
  assert.equal(t.characters._dev.poolStats().size, 2);
});

test('the cut builds no soldier: the replay takes its bodies from the pool', async () => {
  const t = await setup();
  t.frame(2);
  const wait = [];
  t.events.emit(EV.REPLAY_STATE, { active: false, phase: 'lead', kind: 'potm', subjectId: 4, victimId: YOU, label: 'potm', shot: 0, shots: 1, reason: '', weapons: [], camos: [], team: 0, spares: 2, wait });
  t.frame(2);
  await new Promise((r) => setTimeout(r, 0));
  const before = t.characters._dev.poolStats();
  assert.equal(before.size, 2, 'the spares are in the pool before the cut');
  start(t, [view(YOU, { x: 40, enemy: true })]);
  t.frame(2);
  assert.equal(t.characters._dev.poolStats().created, before.created, 'no soldier was built inside the replay');
  assert.ok(t.characters._dev.replaySoldier(YOU), 'the victim is drawn');
  assert.deepEqual(t.errors, [], 'and nothing was reported');
});

test('the cut finds the pool empty: a live soldier the replay does not draw stands in, nothing is built, nothing is reported', async () => {
  const t = await setup();
  t.frame(2);
  const live4 = t.characters._dev.liveSoldier(4);
  // The lead arrives with no frame to spare before the cut (a stalled client): the pool holds no spare.
  t.events.emit(EV.REPLAY_STATE, { active: false, phase: 'lead', kind: 'killcam', subjectId: 4, victimId: YOU, label: 'killed', shot: 0, shots: 1, reason: '', weapons: [], camos: [], team: 0, spares: 2 });
  const before = t.characters._dev.poolStats();
  assert.equal(before.size, 0, 'the pool is empty at the cut');
  start(t, [view(2, { x: 20 }), view(6, { x: 30 }), view(YOU, { x: 40, enemy: true })]);
  t.frame(2);
  assert.equal(t.characters._dev.poolStats().created, before.created, 'no soldier was built inside the replay');
  assert.equal(t.characters._dev.replaySoldier(YOU), live4, 'the victim borrows the live body the replay does not draw');
  assert.equal(at(t.scene, 40).length, 1, 'the victim is drawn');
  assert.equal(at(t.scene, 8).length, 0, 'and its owner is hidden');
  assert.deepEqual(t.errors, [], 'nothing was reported');
  stop(t);
  t.frame(2);
  assert.equal(t.characters._dev.liveSoldier(4), live4, 'the borrowed body goes back to its owner');
  assert.equal(at(t.scene, 8).length, 1, 'posed live again');
  assert.deepEqual(t.errors, []);
});

test('the cut finds the pool empty and every live body in the cast: the body with none is left out, never built', async () => {
  const t = await setup();
  t.frame(2);
  t.events.emit(EV.REPLAY_STATE, { active: false, phase: 'lead', kind: 'killcam', subjectId: 2, victimId: YOU, label: 'killed', shot: 0, shots: 1, reason: '', weapons: [], camos: [], team: 0, spares: 2 });
  const before = t.characters._dev.poolStats();
  assert.equal(before.size, 0, 'the pool is empty at the cut');
  start(t, [view(2, { x: 20 }), view(4, { x: 24 }), view(6, { x: 30 }), view(YOU, { x: 40, enemy: true })]);
  t.frame(2);
  assert.equal(t.characters._dev.poolStats().created, before.created, 'no soldier was built inside the replay');
  assert.equal(t.characters._dev.replaySoldier(YOU), null, 'the victim has no body to give: left out');
  assert.equal(at(t.scene, 40).length, 0, 'not drawn');
  assert.equal(at(t.scene, 20).length, 1, 'the borrowed bodies are drawn');
  assert.equal(at(t.scene, 30).length, 1);
  assert.deepEqual(t.errors, [], 'nothing was reported');
  stop(t);
  t.frame(2);
  assert.equal(at(t.scene, 4).length, 1, 'every live body is back at its place');
  assert.equal(at(t.scene, 20).length, 0);
  assert.deepEqual(t.errors, []);
});
