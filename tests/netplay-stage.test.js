// The lobby / post-match stage (CONTRACT 9.3 ctx.game.stage): soldiers built through the
// characters module, placed on a layout's slots, idled, reused, freed; the camera, lights and
// focus of the map's stage data; deferred until the room's own world is loaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createEventBus, EV } from '../shared/events.js';
import { TEAM, PFLAG } from '../shared/constants.js';
import { createStage, STAGE_ANCHOR_UP, seedOf } from '../client/src/game/stage.js';
import { LAYOUTS, slotWorld, shotWorld } from '../client/src/game/stages.js';
import { createGame } from '../client/src/game/index.js';
import { connectClient } from '../client/src/game/dev/harness.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

/** A soldier stand-in that records what the stage does with it. */
function fakeCharacters() {
  const built = [];
  let disposed = 0;
  return {
    built,
    get disposed() {
      return disposed;
    },
    buildSoldier(opts) {
      const object = new THREE.Group();
      const head = new THREE.Object3D();
      head.position.set(0, 1.66, 0);
      object.add(head);
      let gun = new THREE.Group();
      object.add(gun);
      const log = { opts: { ...opts }, poses: [], idle: [], weapons: [opts.weaponId], camos: [], teams: [opts.team], updates: 0, disposed: 0 };
      const animator = {
        setPose(view) {
          log.poses.push({ ...view });
          object.position.set(view.x, view.y, view.z);
          object.rotation.y = view.yaw;
        },
        update() {
          log.updates += 1;
        },
        setIdle(style, seed) {
          log.idle.push([style, seed]);
        },
        setWeapon(id) {
          log.weapons.push(id);
          gun.removeFromParent();
          gun = new THREE.Group();
          object.add(gun);
        },
        setCamo(camo) {
          log.camos.push(camo);
          gun.removeFromParent();
          gun = new THREE.Group();
          object.add(gun);
        },
        getWeaponObject: () => gun,
        reset() {},
      };
      const soldier = {
        object,
        animator,
        anchors: { head },
        log,
        setTeam(t) {
          log.teams.push(t);
        },
        dispose() {
          log.disposed += 1;
          disposed += 1;
          object.removeFromParent();
        },
      };
      built.push(soldier);
      return soldier;
    },
  };
}

const ORIGIN = { x: 10, z: -4, yaw: 0.5 };
const TEST_STAGES = {
  testmap: {
    lobby: { origin: ORIGIN, shot: { dist: 4.9, height: 1.32, pitch: -0.03, fov: 40 } },
    podium: { origin: { x: -3, z: 2, yaw: 2 }, shot: { dist: 4, height: 1.5, pitch: 0, fov: 36 } },
    lights: [{ kind: 'spot', pos: [10, 4, -9], color: 0xffffff, intensity: 80, range: 12, dir: [0, -1, 0.5], angle: 0.6, flicker: 0, fixture: 'none' }],
    focus: { distance: 5, range: 6, strength: 0.8 },
  },
};
// A map that has a stage too: only the room's choice keeps the lineup off it.
TEST_STAGES.othermap = { ...TEST_STAGES.testmap, lobby: { origin: { x: 50, z: 50, yaw: 0 }, shot: { dist: 4, height: 1.3, fov: 40 } } };

function setup({ state = 'lobby', mapId = 'testmap', room = { settings: { mapId: 'testmap' } } } = {}) {
  const events = createEventBus({ onError: (err) => { throw err; } });
  const scene = new THREE.Scene();
  const characters = fakeCharacters();
  const calls = { lights: [], focus: [], shots: [], precompiled: [] };
  const app = { state, mapId };
  const ctx = {
    app: { getState: () => app.state, getLoadedMapId: () => app.mapId },
    events,
    params: {},
    engine: {
      scene,
      setStageLights: (l) => calls.lights.push(l),
      setFocus: (f) => calls.focus.push(f),
      precompile: (o) => {
        calls.precompiled.push(o);
        return Promise.resolve();
      },
    },
    characters,
    world: null,
    get mapDef() {
      return app.mapId ? { id: app.mapId } : null;
    },
    debug: { reportError: (s, e) => { throw e; }, log() {} },
  };
  const g = { ctx, room, rig: { setStage: (shot) => calls.shots.push(shot) } };
  const stage = createStage(g, { stages: TEST_STAGES });
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) stage.update(1 / 60);
  };
  return { stage, ctx, g, app, scene, characters, calls, events, frame };
}

const ROSTER = [
  { id: 7, name: 'Vik', team: TEAM.ALPHA, weaponId: 'kr7', camo: 'ember', you: true },
  { id: 3, name: 'Halden', team: TEAM.ALPHA, weaponId: 'vesper', camo: 'stock' },
  { id: 12, name: 'Mira', team: TEAM.ALPHA, weaponId: 'longbow', camo: 'dusk' },
  { id: 40, name: 'Bishop', team: TEAM.ALPHA, weaponId: 'hammer', camo: 'stock', bot: true },
];
const flush = () => new Promise((r) => setImmediate(r));
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('stage roster: one soldier per entry on its slot, LOD 0, the team uniform and camo, an idle seeded per player; anchors 0.32 m over each head, at the slot', async () => {
  const h = setup();
  const layout = { origin: ORIGIN, slots: LAYOUTS.lineup6.slots };
  h.stage.setRoster(ROSTER, layout);
  h.frame();
  await flush();
  h.frame(4);
  assert.equal(h.characters.built.length, 4);
  const at = { x: 0, z: 0, yaw: 0 };
  ROSTER.forEach((p, i) => {
    const s = h.characters.built[i];
    assert.deepEqual([s.log.opts.team, s.log.opts.lod, s.log.opts.weaponId], [p.team, 0, p.weaponId], `${p.name}: built at LOD 0 with its team and gun`);
    assert.deepEqual(s.log.camos, [p.camo], `${p.name}: its camo`);
    assert.deepEqual(s.log.idle.at(-1), [null, seedOf(p.id)], `${p.name}: the class's idle on the player's own seed`);
    slotWorld(ORIGIN, LAYOUTS.lineup6.slots[i], at);
    const pose = s.log.poses.at(-1);
    assert.ok(near(pose.x, at.x) && near(pose.z, at.z) && near(pose.yaw, at.yaw), `${p.name}: on slot ${i}`);
    assert.equal(pose.flags, PFLAG.ALIVE | PFLAG.ON_GROUND);
    assert.equal(pose.weaponId, p.weaponId);
    assert.equal(s.object.parent, h.scene, 'in the world scene');
    assert.equal(s.object.visible, true, 'shown once its programs are compiled');
    assert.ok(h.calls.precompiled.includes(s.object), 'compiled off the frame first');
  });
  assert.equal(new Set(ROSTER.map((p) => seedOf(p.id))).size, 4, 'four players, four seeds');
  const out = [];
  const same = h.stage.anchors(out);
  assert.equal(same, out, 'fills the caller\'s array');
  assert.deepEqual(out.map((a) => a.id), ROSTER.map((p) => p.id));
  out.forEach((a, i) => {
    slotWorld(ORIGIN, LAYOUTS.lineup6.slots[i], at);
    assert.ok(near(a.x, at.x) && near(a.z, at.z), 'over the slot, not the swaying head');
    assert.ok(near(a.y, 1.66 + STAGE_ANCHOR_UP), `0.32 m over the head: ${a.y}`);
  });
  // No allocation per call: the same entries come back.
  const again = h.stage.anchors([]);
  out.forEach((a, i) => assert.equal(again[i], a));
  // Every frame each soldier is posed and animated.
  const updates = h.characters.built.map((s) => s.log.updates);
  h.frame(3);
  h.characters.built.forEach((s, i) => assert.equal(s.log.updates, updates[i] + 3));
});

test('stage roster: a changed roster updates in place: the same players keep their bodies, a gun or camo change swaps only the gun, a newcomer takes a spare body, a leaver frees one', async () => {
  const h = setup();
  const layout = { origin: ORIGIN, slots: LAYOUTS.lineup6.slots };
  h.stage.setRoster(ROSTER, layout);
  h.frame();
  await flush();
  const bodies = h.characters.built.slice();
  // Same roster again: nothing rebuilt, nothing re-armed.
  h.stage.setRoster(ROSTER.map((p) => ({ ...p })), layout);
  h.frame();
  assert.equal(h.characters.built.length, 4);
  for (const s of bodies) assert.deepEqual([s.log.weapons.length, s.log.camos.length], [1, 1]);
  // Halden takes the Bulwark, Vik a new camo, Mira changes team; order changes too.
  const next = [ROSTER[1], ROSTER[0], ROSTER[2], ROSTER[3]].map((p) => ({ ...p }));
  next[0].weaponId = 'bulwark';
  next[1].camo = 'dusk';
  next[2].team = TEAM.BRAVO;
  h.stage.setRoster(next, layout);
  h.frame();
  await flush();
  h.frame(3);
  assert.equal(h.characters.built.length, 4, 'no body rebuilt');
  assert.deepEqual(bodies[1].log.weapons, ['vesper', 'bulwark'], 'Halden: only the gun');
  assert.deepEqual(bodies[0].log.camos, ['ember', 'dusk'], 'Vik: only the camo');
  assert.deepEqual(bodies[2].log.teams, [TEAM.ALPHA, TEAM.BRAVO], 'Mira: the uniform');
  assert.ok(near(bodies[1].log.poses.at(-1).x, slotWorld(ORIGIN, LAYOUTS.lineup6.slots[0]).x), 'Halden moves to the front slot');
  assert.equal(bodies[1].animator.getWeaponObject().visible, true, 'the new gun is shown once compiled');
  // Bishop leaves, Garrick joins: Bishop's body is reused, not disposed, not rebuilt.
  const joined = [...next.slice(0, 3), { id: 55, name: 'Garrick', team: TEAM.ALPHA, weaponId: 'warden', camo: 'stock', bot: true }];
  h.stage.setRoster(joined, layout);
  h.frame();
  await flush();
  assert.equal(h.characters.built.length, 4, 'a spare body, not a new one');
  assert.equal(h.characters.disposed, 0);
  assert.deepEqual(bodies[3].log.weapons.at(-1), 'warden');
  assert.deepEqual(bodies[3].log.idle.at(-1), [null, seedOf(55)], 'Garrick\'s own seed');
  // Two leave: their bodies wait off stage as spares (out of the scene).
  h.stage.setRoster(joined.slice(0, 2), layout);
  h.frame();
  assert.equal(h.scene.children.filter((o) => o.isGroup).length, 2);
  assert.deepEqual(h.stage.anchors([]).map((a) => a.id), [3, 7]);
  // More players than slots: the extra ones are not drawn.
  const crowd = Array.from({ length: 8 }, (_, i) => ({ id: 100 + i, team: TEAM.ALPHA, weaponId: 'kr7', camo: 'stock' }));
  h.stage.setRoster(crowd, layout);
  h.frame();
  await flush();
  h.frame(6);
  assert.equal(h.stage.anchors([]).length, 6);
});

test('stage: compiled bodies come out one a frame, so their first draws (uploads, driver work) never pile into one frame; a body\'s anchor (its plate) comes with it', async () => {
  const h = setup();
  h.stage.setRoster(ROSTER, { origin: ORIGIN, slots: LAYOUTS.lineup6.slots });
  const shown = () => h.characters.built.filter((s) => s.object.visible).length;
  assert.equal(shown(), 0, 'hidden while compiling');
  assert.deepEqual(h.stage.anchors([]), [], 'no plate floats over a body not there yet');
  await flush();
  assert.equal(shown(), 0, 'compiled, still waiting for its frame');
  for (let i = 1; i <= 4; i++) {
    h.frame();
    assert.equal(shown(), i, `frame ${i}`);
    assert.deepEqual(h.stage.anchors([]).map((a) => a.id), ROSTER.slice(0, i).map((p) => p.id), `frame ${i}: the anchors of the bodies shown`);
  }
  h.frame(3);
  assert.equal(shown(), 4);
});

test('stage: a gun changed while its body still waits to appear: both appear; a body left with its gun still waiting comes back armed', async () => {
  const h = setup();
  const layout = { origin: ORIGIN, slots: LAYOUTS.lineup6.slots };
  h.stage.setRoster(ROSTER, layout);
  // The lobby fires again before anything has compiled or appeared: Vik switched guns.
  const next = ROSTER.map((p) => ({ ...p }));
  next[0].weaponId = 'warden';
  h.stage.setRoster(next, layout);
  await flush();
  h.frame(10);
  for (const s of h.characters.built) {
    assert.equal(s.object.visible, true, `${s.log.opts.weaponId}: the body appears`);
    assert.equal(s.animator.getWeaponObject().visible, true, `${s.log.weapons.at(-1)}: and its gun`);
  }
  // Bishop changes camo and leaves before the new gun appears; a newcomer with the same gun and
  // camo takes his body: it must not stand there empty-handed.
  const bishop = h.characters.built[3];
  const recamo = next.map((p) => ({ ...p }));
  recamo[3].camo = 'jade';
  h.stage.setRoster(recamo, layout);
  assert.equal(bishop.animator.getWeaponObject().visible, false, 'the new gun waits for its compile');
  h.stage.setRoster(recamo.slice(0, 3), layout);
  h.stage.setRoster([...recamo.slice(0, 3), { id: 77, name: 'Rook', team: TEAM.ALPHA, weaponId: 'hammer', camo: 'jade' }], layout);
  await flush();
  h.frame(10);
  assert.equal(h.characters.built.length, 4, 'Bishop\'s body');
  assert.equal(bishop.object.visible, true);
  assert.equal(bishop.animator.getWeaponObject().visible, true, 'armed');
});

test('stage: clear and hide free every body they built, and nothing is left in the scene', async () => {
  const h = setup();
  h.stage.setRoster(ROSTER, { origin: ORIGIN, slots: LAYOUTS.lineup6.slots });
  h.frame();
  h.stage.setRoster(ROSTER.slice(0, 2), { origin: ORIGIN, slots: LAYOUTS.lineup6.slots });
  h.frame();
  h.stage.clear();
  assert.equal(h.characters.disposed, 4, 'the two on stage and the two spares');
  for (const s of h.characters.built) assert.equal(s.log.disposed, 1, 'each exactly once');
  assert.equal(h.scene.children.filter((o) => o.isGroup).length, 0);
  assert.deepEqual(h.stage.anchors([]), []);
  // A clear while compiles are in flight: they resolve onto nothing.
  h.stage.setRoster(ROSTER, { origin: ORIGIN, slots: LAYOUTS.lineup6.slots });
  h.stage.clear();
  await flush();
  assert.equal(h.characters.disposed, 8);
  assert.equal(h.scene.children.filter((o) => o.isGroup).length, 0);
});

test('stage: show takes the map\'s shot, lights, focus and layout once the room\'s world is loaded; anchors are empty until then; a world reload re-applies; leaving the lobby hides it', async () => {
  const h = setup({ mapId: 'othermap' });
  h.stage.show('lobby', ROSTER);
  h.frame(3);
  assert.deepEqual(h.stage.anchors([]), [], 'the room is on testmap, the world is still othermap: nothing yet');
  assert.equal(h.characters.built.length, 0, 'no soldier stands in the wrong map');
  assert.deepEqual(h.calls.shots, []);
  assert.equal(h.stage.isShown(), false);
  h.app.mapId = null; // the room's world loading
  h.frame();
  h.app.mapId = 'testmap';
  h.frame();
  await flush();
  h.frame(4);
  assert.equal(h.stage.isShown(), true);
  assert.equal(h.characters.built.length, 4);
  const shot = shotWorld(ORIGIN, TEST_STAGES.testmap.lobby.shot, 0);
  const got = h.calls.shots.at(-1);
  for (const k of ['x', 'y', 'z', 'yaw', 'pitch', 'fov']) assert.ok(near(got[k], shot[k]), `shot ${k}`);
  assert.equal(h.calls.lights.at(-1), TEST_STAGES.testmap.lights);
  assert.equal(h.calls.focus.at(-1), TEST_STAGES.testmap.focus);
  assert.equal(h.stage.anchors([]).length, 4);
  // The podium on the same map: its own origin and shot, three slots.
  h.stage.show('podium', ROSTER.slice(0, 3));
  h.frame();
  assert.ok(near(h.calls.shots.at(-1).fov, 36));
  assert.ok(near(h.characters.built[0].log.poses.at(-1).x, slotWorld(TEST_STAGES.testmap.podium.origin, LAYOUTS.podium3.slots[0]).x), '#1 front centre of the podium');
  assert.equal(h.characters.built.length, 4, 'the same bodies');
  // The world goes away (a reload): the stage leaves with it (the camera holds its shot through the
  // load) and comes back on the new world, cut to rather than eased.
  const podiumShot = h.calls.shots.at(-1);
  h.app.mapId = null;
  h.frame();
  assert.equal(h.stage.isShown(), false);
  assert.deepEqual(h.stage.anchors([]), []);
  assert.equal(h.calls.shots.at(-1), podiumShot, 'the shot holds while the world loads');
  assert.equal(h.calls.lights.at(-1), null);
  assert.equal(h.calls.focus.at(-1), null);
  h.app.mapId = 'testmap';
  h.frame();
  assert.equal(h.stage.isShown(), true);
  assert.equal(h.calls.shots.at(-2), null, 'a cut to the new world\'s shot');
  assert.ok(near(h.calls.shots.at(-1).fov, 36));
  // A match starts: the stage is dropped, not just hidden.
  h.app.state = 'loading';
  h.events.emit(EV.APP_STATE, { state: 'loading', prev: 'lobby' });
  h.frame();
  assert.equal(h.stage.isShown(), false);
  assert.equal(h.scene.children.filter((o) => o.isGroup).length, 0);
  h.app.state = 'postmatch';
  h.events.emit(EV.APP_STATE, { state: 'postmatch', prev: 'live' });
  h.frame();
  assert.equal(h.stage.isShown(), false, 'the old request does not come back by itself');
  // hide: soldiers, camera, lights and focus.
  h.stage.show('podium', ROSTER.slice(0, 3));
  h.frame();
  assert.equal(h.stage.isShown(), true, 'after a match the podium stands in the loaded world (no room map check)');
  h.stage.hide();
  assert.equal(h.stage.isShown(), false);
  assert.deepEqual([h.calls.shots.at(-1), h.calls.lights.at(-1), h.calls.focus.at(-1)], [null, null, null]);
  assert.equal(h.scene.children.filter((o) => o.isGroup).length, 0);
  assert.equal(h.characters.disposed, h.characters.built.length, 'every body freed');
  // A map without stage data shows nothing, and says so once.
  h.app.mapId = 'nostage';
  h.stage.show('podium', ROSTER);
  h.frame(2);
  assert.equal(h.stage.isShown(), false);
});

test('stage: a host\'s new pick keeps the lineup up until the new world replaces the old one; the shot holds through the load, then cuts to the new stage', async () => {
  const h = setup();
  h.stage.show('lobby', ROSTER);
  h.frame();
  await flush();
  h.frame(4);
  const lineupShot = h.calls.shots.at(-1);
  assert.ok(lineupShot);
  const mark = h.calls.shots.length;
  const sameShot = (s) => !!s && ['x', 'y', 'z', 'yaw', 'pitch', 'fov'].every((k) => s[k] === lineupShot[k]);
  // The host picks othermap: the room says so at once (and the lobby shows its lineup again);
  // the world is still testmap through the backdrop's debounce and loadMap.
  h.g.room.settings.mapId = 'othermap';
  h.stage.show('lobby', ROSTER.map((p) => ({ ...p })));
  h.frame(5);
  assert.equal(h.stage.isShown(), true, 'the stage stays while its world is loaded');
  assert.equal(h.stage.anchors([]).length, 4);
  assert.equal(h.characters.disposed, 0, 'no body dropped and rebuilt');
  assert.ok(h.calls.shots.slice(mark).every(sameShot), 'no flyover over the old map: the lineup\'s shot, never null');
  assert.equal(h.calls.focus.at(-1), TEST_STAGES.testmap.focus);
  // The backdrop build starts: the old world is unloaded.
  h.app.mapId = null;
  h.frame(3);
  assert.equal(h.stage.isShown(), false);
  assert.deepEqual(h.stage.anchors([]), []);
  assert.equal(h.characters.disposed, 4, 'the bodies go with their world');
  assert.ok(h.calls.shots.slice(mark).every(sameShot), 'the camera holds the shot through the build');
  assert.deepEqual([h.calls.lights.at(-1), h.calls.focus.at(-1)], [null, null]);
  // The new world: its own stage, cut to.
  h.app.mapId = 'othermap';
  h.frame();
  await flush();
  h.frame(4);
  assert.equal(h.stage.isShown(), true);
  assert.equal(h.calls.shots.at(-2), null, 'a cut, not an ease from a spot on the old map');
  const shot = shotWorld(TEST_STAGES.othermap.lobby.origin, TEST_STAGES.othermap.lobby.shot, 0);
  for (const k of ['x', 'y', 'z', 'yaw', 'pitch', 'fov']) assert.ok(near(h.calls.shots.at(-1)[k], shot[k]), `shot ${k}`);
  assert.ok(near(h.stage.anchors([])[0].x, slotWorld(TEST_STAGES.othermap.lobby.origin, LAYOUTS.lineup6.slots[0]).x), 'standing on the new map');
  // A held shot waits for the next world's stage: a pick of a world without stage data lets it go
  // once that world is loaded (the rig's own camera, not a still shot of a spot on the old map).
  h.g.room.settings.mapId = 'nostage';
  h.stage.show('lobby', ROSTER);
  h.app.mapId = null;
  h.frame();
  assert.notEqual(h.calls.shots.at(-1), null, 'held through the build');
  h.app.mapId = 'nostage';
  h.frame(2);
  assert.equal(h.stage.isShown(), false);
  assert.equal(h.calls.shots.at(-1), null, 'no stage there: the shot is let go');
  h.g.room.settings.mapId = 'othermap';
  h.app.mapId = 'othermap';
  h.frame();
  await flush();
  h.frame(4);
  assert.equal(h.stage.isShown(), true, 'and the next world with a stage stands it again');
  // A held shot is let go when the lobby is left mid-load (a match starts), and by hide.
  h.app.mapId = null;
  h.frame();
  assert.notEqual(h.calls.shots.at(-1), null);
  h.app.state = 'loading';
  h.events.emit(EV.APP_STATE, { state: 'loading', prev: 'lobby' });
  assert.equal(h.calls.shots.at(-1), null);
  const k = setup();
  k.stage.show('lobby', ROSTER);
  k.frame();
  k.app.mapId = null;
  k.frame();
  assert.notEqual(k.calls.shots.at(-1), null);
  k.stage.hide();
  assert.equal(k.calls.shots.at(-1), null);
});

test('game: while a stage stands, nobody else does: the remote players and grenades are hidden, and come back after', async () => {
  const mapDef = await loadMap('testrange');
  const world = createWorld(mapDef);
  const c = connectClient({ createGame, world, mapDef });
  assert.equal(c.game.getRemotePlayers().length, 1, 'Rook is there');
  const characters = fakeCharacters();
  c.h.ctx.characters = characters;
  c.h.ctx.engine.scene = new THREE.Scene();
  c.game.stage.setRoster(ROSTER.slice(0, 2), 'lineup6');
  c.frame();
  assert.equal(c.game.stage.isShown(), true);
  assert.equal(c.game.getRemotePlayers().length, 0, 'hidden while the stage stands');
  assert.equal(c.game.getProjectiles().length, 0);
  assert.equal(characters.built.length, 2);
  c.game.stage.clear();
  c.frame();
  assert.equal(c.game.stage.isShown(), false);
  assert.equal(c.game.getRemotePlayers().length, 1, 'back once it is gone');
  // The surface of CONTRACT 9.3 exists before init too.
  const early = createGame();
  for (const name of ['show', 'hide', 'anchors', 'slots', 'freeSlots', 'setRoster', 'clear', 'isShown', 'getKind']) assert.equal(typeof early.stage[name], 'function', name);
  assert.deepEqual(early.stage.anchors([{ id: 1 }]), [], 'nothing before init');
  assert.equal(early.stage.slots('lobby'), 0);
});

test('stage: soldiers a direct setRoster stood go when the app leaves the stage states (they would hide every enemy in a match)', () => {
  const h = setup();
  h.stage.setRoster(ROSTER, 'lineup6');
  h.frame();
  assert.equal(h.stage.isShown(), true);
  h.app.state = 'loading';
  h.events.emit(EV.APP_STATE, { state: 'loading', prev: 'lobby' });
  assert.equal(h.stage.isShown(), false);
  assert.equal(h.characters.disposed, 4);
  assert.equal(h.scene.children.filter((o) => o.isGroup).length, 0);
});

test('stage: slots per kind; free lineup slots float over head height', () => {
  const h = setup();
  assert.equal(h.stage.slots('lobby'), 6);
  assert.equal(h.stage.slots('podium'), 3);
  assert.equal(h.stage.slots('nope'), 0);
  h.stage.show('lobby', ROSTER);
  h.frame();
  const free = h.stage.freeSlots([]);
  assert.equal(free.length, 2);
  free.forEach((f, k) => {
    const at = slotWorld(ORIGIN, LAYOUTS.lineup6.slots[4 + k]);
    assert.equal(f.index, 4 + k);
    assert.ok(near(f.x, at.x) && near(f.z, at.z));
    assert.ok(f.y > 1.8, 'above head height');
  });
  // The ground under the free slots is found once per stand, not per frame (the plates ask every frame).
  let rays = 0;
  h.ctx.world = {
    groundAt(x, y, z, down, hit) {
      rays += 1;
      hit.y = 0.25;
      return true;
    },
  };
  h.stage.show('lobby', ROSTER.slice(0, 3));
  h.frame();
  const first = h.stage.freeSlots([]);
  assert.equal(first.length, 3);
  assert.ok(near(first[0].y, 0.25 + 1.66 + STAGE_ANCHOR_UP), 'on the ground the world reports');
  const rays0 = rays;
  for (let i = 0; i < 5; i++) h.stage.freeSlots([]);
  assert.equal(rays, rays0, 'no ray per frame');
  h.stage.show('lobby', ROSTER);
  h.frame();
  assert.equal(h.stage.freeSlots([]).length, 2, 'a roster change finds them again');
  h.ctx.world = null;
  h.stage.show('lobby', [...ROSTER, { id: 99, team: 1, weaponId: 'p9' }, { id: 98, team: 1, weaponId: 'judge' }]);
  h.frame();
  assert.equal(h.stage.freeSlots([]).length, 0);
  h.stage.hide();
  assert.equal(h.stage.freeSlots([]).length, 0, 'no stage, no slots');
});
