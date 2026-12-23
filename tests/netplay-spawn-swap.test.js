// ctx.game's side of the spawn swap (CONTRACT 4.3 `spawnSwap`, 9.3 `getSpawnSwap`, 8.2 LOADOUT_CHANGED):
// the window is the server's word (offline, the authority's); the client shows it, closes it early on its
// own shot, throw or swing and on damage, never reopens it, and tells the HUD whether a change applies now
// or at the next spawn, correcting itself when the server answers that the window had closed.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../client/src/game/index.js';
import { connectClient, createFakeCtx } from '../client/src/game/dev/harness.js';
import { EV } from '../shared/events.js';
import { BUTTON, DT, PHASE, SPAWN_SWAP_MS, TICK_MS } from '../shared/constants.js';
import { S2C, C2S } from '../shared/protocol.js';
import { reequipInPlace } from '../shared/playerState.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

const LONGBOW = Object.freeze({ primary: 'longbow', secondary: 'judge', tactical: 'smoke' });

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

/** A live match on the mini server, the local player alive; `open()` is the server opening the window. */
function live() {
  const c = connectClient({ createGame, world, mapDef });
  assert.equal(c.game.getPhase(), PHASE.LIVE);
  const open = (ms = SPAWN_SWAP_MS) => {
    c.link.push({ t: S2C.SPAWN_SWAP, ms });
    c.frame();
  };
  const changes = () => c.h.log.filter((e) => e.name === EV.LOADOUT_CHANGED).map((e) => e.payload);
  return { ...c, open, changes };
}

test('the window is the server\'s word: closed until it says so, then counting down from SPAWN_SWAP_MS to 0', () => {
  const c = live();
  assert.equal(c.game.getSpawnSwap(), 0, 'no window without the server');
  c.open();
  const first = c.game.getSpawnSwap();
  assert.ok(first > SPAWN_SWAP_MS - 100 && first <= SPAWN_SWAP_MS, `${first}`);
  c.run(Math.round(2000 / TICK_MS));
  assert.ok(Math.abs(c.game.getSpawnSwap() - (first - 2000)) < TICK_MS * 2, `${c.game.getSpawnSwap()}`);
  c.run(Math.round(3100 / TICK_MS));
  assert.equal(c.game.getSpawnSwap(), 0, 'it runs out by itself');
  c.open(0);
  assert.equal(c.game.getSpawnSwap(), 0);
});

test('the window closes on the player\'s own shot at once, and a late answer never reopens it', () => {
  const c = live();
  c.open();
  c.run(30, BUTTON.FIRE);
  assert.ok(c.h.count(EV.LOCAL_FIRE) > 0, 'it fired');
  assert.equal(c.game.getSpawnSwap(), 0);
  c.open(3000);
  assert.equal(c.game.getSpawnSwap(), 0, 'closed for this life');
});

for (const [name, payload] of [
  [EV.LOCAL_DAMAGED, { damage: 10, health: 90, attackerId: 2, dirX: 0, dirZ: 1, cause: 'kr7', headshot: false }],
  [EV.HIT_DEALT, { victimId: 2, damage: 10, zone: 1, fatal: false, headshot: false, kind: 1, x: 0, y: 1, z: 0 }],
  [EV.LOCAL_MELEE, { stage: 'start', kind: 0, hit: 0, surface: '' }],
  [EV.LOCAL_EQUIP, { stage: 'throw', kind: 'frag' }],
]) {
  test(`the window closes on ${name}`, () => {
    const c = live();
    c.open();
    c.h.events.emit(name, payload);
    assert.equal(c.game.getSpawnSwap(), 0);
  });
}

test('a cook or a reload does not close it (only the throw and the shot do)', () => {
  const c = live();
  c.open();
  c.h.events.emit(EV.LOCAL_EQUIP, { stage: 'cook', kind: 'frag' });
  c.h.events.emit(EV.LOCAL_MELEE, { stage: 'strike', kind: 0, hit: 0, surface: '' });
  assert.ok(c.game.getSpawnSwap() > 0);
});

test('a change in the window applies now (not pending); the server\'s answer confirms it, or sends it to the next spawn', () => {
  const c = live();
  c.open();
  c.h.events.emit(EV.UI_SET_LOADOUT, { loadout: LONGBOW });
  assert.deepEqual(c.changes().slice(-1), [{ loadout: LONGBOW, pending: false }]);
  assert.deepEqual(c.link.sent.filter((m) => m && m.t === C2S.SET_LOADOUT).map((m) => m.loadout), [LONGBOW]);
  c.open(4200);
  assert.equal(c.changes().length, 1, 'confirmed: nothing more to say');
  assert.ok(c.game.getSpawnSwap() > 0, 'still open after a swap');
  // A second change reaches a window that closed in the meantime: said again, as next spawn.
  const hammer = { primary: 'hammer', secondary: 'p9', tactical: 'flash' };
  c.h.events.emit(EV.UI_SET_LOADOUT, { loadout: hammer });
  assert.deepEqual(c.changes().slice(-1), [{ loadout: hammer, pending: false }]);
  c.open(0);
  assert.deepEqual(c.changes().slice(-1), [{ loadout: hammer, pending: true }], 'the server took it for the next spawn');
  assert.equal(c.game.getSpawnSwap(), 0);
  c.h.events.emit(EV.UI_SET_LOADOUT, { loadout: LONGBOW });
  assert.deepEqual(c.changes().slice(-1), [{ loadout: LONGBOW, pending: true }], 'closed: next spawn, as before');
});

test('a death forgets the window; the next life has none until the server opens one', () => {
  const c = live();
  c.open();
  c.server.kill(1, 2);
  c.run(4);
  assert.equal(c.game.getLocalView().alive, false);
  assert.equal(c.game.getSpawnSwap(), 0);
  c.server.spawn(1);
  c.run(4);
  assert.equal(c.game.getLocalView().alive, true);
  assert.equal(c.game.getSpawnSwap(), 0);
  c.open();
  assert.ok(c.game.getSpawnSwap() > 0);
});

test('a death snapshot that never arrived does not latch the window shut for the next life', () => {
  const c = live();
  c.open();
  c.run(30, BUTTON.FIRE);
  assert.equal(c.game.getSpawnSwap(), 0, 'closed for this life');
  c.server.kill(1, 2);
  // The net queue drops the death snapshots (a frame over 2 s: net/index.js MAX_QUEUED_FRAMES), so
  // LOCAL_DIED never reaches the client and its reset never runs; the dead state still arrives.
  c.server.events.length = 0;
  c.run(4);
  assert.equal(c.game.getLocalView().alive, false);
  // The spawn's opener is sent before the spawn snapshot (server matchPlayers spawnPlayer), while
  // the prediction still shows the last life dead.
  c.server.spawn(1);
  c.open();
  c.run(4);
  assert.equal(c.game.getLocalView().alive, true);
  assert.ok(c.game.getSpawnSwap() > 0, 'the next life has its window');
});

test('the server\'s re-equip lands in the prediction as it is: the new guns, no spawn, the body where it was', () => {
  const c = live();
  c.open();
  const spawns = c.h.count(EV.LOCAL_SPAWNED);
  const before = { ...c.game.getLocalView() };
  reequipInPlace(c.server.players.get(1).state, LONGBOW);
  c.run(6);
  assert.deepEqual(c.game.getLocalState().weapons, ['longbow', 'judge']);
  assert.equal(c.game.getLocalView().weaponId, 'longbow');
  assert.equal(c.h.count(EV.LOCAL_SPAWNED), spawns, 'no spawn: nothing resets');
  assert.ok(Math.hypot(c.game.getLocalView().x - before.x, c.game.getLocalView().z - before.z) < 1e-6);
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Training (?offline=1): the app's way in, the local player spawned. */
async function training() {
  const h = createFakeCtx({ params: { offline: true, map: 'testrange', dummies: 2 }, state: 'boot' });
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  h.setState('menu');
  h.frame();
  for (let i = 0; i < 8 && h.getState() !== 'loading'; i++) await tick();
  h.finishLoading(world, mapDef);
  const run = (frames, buttons = 0) => {
    for (let i = 0; i < frames; i++) {
      h.input.buttons = buttons;
      h.frame(DT);
    }
  };
  run(2);
  return { h, game, run, exec: (name, ...args) => h.commands.get(name)(...args) };
}

test('Training: a spawn opens the same window (L and the prompt), it runs out and closes on a shot; a change still applies at once there', async () => {
  const t = await training();
  assert.equal(t.game.getLocalView().alive, true);
  assert.ok(t.game.getSpawnSwap() > SPAWN_SWAP_MS - 200, `${t.game.getSpawnSwap()}`);
  t.run(Math.round((SPAWN_SWAP_MS + 100) / (DT * 1000)));
  assert.equal(t.game.getSpawnSwap(), 0, 'it runs out');
  t.h.events.emit(EV.UI_SET_LOADOUT, { loadout: LONGBOW });
  t.run(2);
  assert.deepEqual(t.h.last(EV.LOADOUT_CHANGED), { loadout: LONGBOW, pending: false }, 'Training re-equips a living player at any time, as before');
  assert.deepEqual(t.game.getLocalState().weapons, ['longbow', 'judge']);
  // The dev respawn (the reset path) opens a new window; the first shot closes it.
  t.exec('game.respawn');
  t.run(2);
  assert.ok(t.game.getSpawnSwap() > 0, 'a new life, a new window');
  t.run(40);
  assert.ok(t.game.getSpawnSwap() > 0, 'the draw is over, the window still open');
  t.run(6, BUTTON.FIRE);
  assert.ok(t.h.count(EV.LOCAL_FIRE) > 0, 'it fired');
  assert.equal(t.game.getSpawnSwap(), 0, 'closed by the first shot');
  t.exec('game.kill');
  t.run(2);
  assert.equal(t.game.getSpawnSwap(), 0, 'dead: no window');
});

test('no phantom shot: after a pick in the window, the trigger (and the grenades) wait until the server\'s re-equip is in the prediction', () => {
  const c = live();
  c.open();
  c.run(40);
  const sent = [];
  const onInput = c.server.onInput;
  c.server.onInput = (id, cmds, ack) => {
    for (const cmd of cmds) sent.push(cmd.buttons);
    return onInput(id, cmds, ack);
  };
  const fires = c.h.count(EV.LOCAL_FIRE);
  c.h.events.emit(EV.UI_SET_LOADOUT, { loadout: LONGBOW });
  // A click within the round trip: no shot is predicted with the old gun, none is asked of the server.
  c.run(6, BUTTON.FIRE | BUTTON.LETHAL);
  assert.equal(c.h.count(EV.LOCAL_FIRE), fires, 'no predicted shot with the old gun');
  assert.ok(sent.length > 0 && sent.every((b) => (b & (BUTTON.FIRE | BUTTON.LETHAL)) === 0), 'the cmds carry no trigger, no grenade');
  assert.ok(c.game.getSpawnSwap() > 0, 'still the window');
  // The server's answer, then the snapshot with the re-equipped body: the trigger is the player's again.
  c.link.push({ t: S2C.SPAWN_SWAP, ms: 3500 });
  reequipInPlace(c.server.players.get(1).state, LONGBOW);
  c.run(4, BUTTON.FIRE);
  assert.deepEqual(c.game.getLocalState().weapons, ['longbow', 'judge']);
  sent.length = 0;
  c.run(4, BUTTON.FIRE);
  assert.ok(sent.some((b) => (b & BUTTON.FIRE) !== 0), 'the trigger goes out again once the new gun is in the prediction');
});

test('no phantom shot, the other answer: a pick the server took for the next spawn (0) gives the trigger back at once', () => {
  const c = live();
  c.open();
  c.run(40);
  c.h.events.emit(EV.UI_SET_LOADOUT, { loadout: LONGBOW });
  c.open(0);
  const fires = c.h.count(EV.LOCAL_FIRE);
  c.run(6, BUTTON.FIRE);
  assert.ok(c.h.count(EV.LOCAL_FIRE) > fires, 'the old gun fires: the server keeps it too');
});
