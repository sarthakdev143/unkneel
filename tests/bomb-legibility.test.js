// GOAL 21a (w21): the Demolition bomb is server-authoritative every tick and legible everywhere.
// Owner complaint: played Demolition, completely confused, didn't see the bomb, where to plant,
// where is the site. bombInfo carries plant/defuse progress kit-aware; the snapshot carries it
// every tick (and MatchInfo for a joiner); the HUD bars, minimap marker and site centre read it.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';

const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}

import { createHarness } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, PLANT_MS, DEFUSE_MS, DEFUSE_KIT_MS, BOMB_TIMER_MS, MODE } from '../shared/constants.js';
import { bombInfo, BOMB_STATE } from '../server/bomb.js';
import { encodeSnapshot, decode, packBombInfo, unpackBombInfo, createSnapshotReader } from '../shared/protocol.js';

before(async () => { await initMaps({ build: true }); });
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function demoMatch() {
  const h = createHarness({ humans: 4, settings: { mode: 'bomb', rounds: 5, botCount: 0 } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

test('bombInfo: every-tick state with plant/defuse progress, kit-aware defuse max', () => {
  const h = demoMatch();
  const bomb = h.match.bomb;
  const carrier = h.match.players.get(bomb.carrierId);
  Object.assign(carrier.state, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, onGround: true });
  h.run(2);
  const info = bombInfo(h.match);
  assert.equal(info.state, 'carried');
  assert.equal(info.carrierId, carrier.id);
  assert.ok(info.plantMs > 1500 && info.plantMs < PLANT_MS, `plant progress ${info.plantMs}`);
  assert.equal(info.plantMaxMs, PLANT_MS);
  assert.equal(info.defuseMs, 0);
  assert.equal(info.defuseBy, 0);
  assert.equal(info.defuseMaxMs, DEFUSE_MS);
  assert.equal(info.defuseKitMs, DEFUSE_MS);
  assert.equal(typeof info.endsAt, 'number');
  // A kit defuser: the effective defuse time is the kit time.
  bomb.state = BOMB_STATE.PLANTED;
  const def = [...h.match.players.values()].find((p) => p.state.team === bomb.defenders);
  bomb.defuseBy = def.id; bomb.defuseMs = 1750; def.hasDefuseKit = true;
  const kit = bombInfo(h.match);
  assert.equal(kit.state, 'planted');
  assert.equal(kit.defuseBy, def.id);
  assert.equal(kit.defuseMaxMs, DEFUSE_KIT_MS);
  assert.equal(kit.defuseKitMs, DEFUSE_KIT_MS);
  def.hasDefuseKit = false;
  assert.equal(bombInfo(h.match).defuseMaxMs, DEFUSE_MS, 'without the kit it is the long defuse');
});

test('MatchInfo.bomb: present in Demolition, absent (null) in other modes', () => {
  const h = demoMatch();
  const info = h.match.getInfo();
  assert.equal(info.bomb.state, h.match.bomb.state);
  assert.equal(info.bomb.carrierId, h.match.bomb.carrierId);
  assert.equal(info.bomb.plantMaxMs, PLANT_MS);
  const tdm = createHarness({ humans: 2, settings: { mode: 'tdm', botCount: 0 } });
  assert.equal(tdm.match.getInfo().bomb, null);
  assert.equal(bombInfo(tdm.match), null);
});

test('snapshot wire: bomb round-trips every frame; no bomb in other modes', () => {
  const bomb = { state: 'planted', carrierId: 0, x: 2.5, y: 0.12, z: -1.25, plantMs: 0, plantMaxMs: PLANT_MS, defuseMs: 1750, defuseMaxMs: DEFUSE_KIT_MS, defuseBy: 7, defuseKitMs: DEFUSE_KIT_MS, endsAt: 260000 };
  const back = unpackBombInfo(packBombInfo(bomb));
  assert.deepEqual(back, bomb);
  const base = { tick: 10, time: 220000, ack: 0, phase: PHASE.LIVE, timeLeft: 0, teamScores: [1, 1], round: 2, self: null, players: [], projectiles: [], smokes: [], events: [], scores: null };
  const reader = createSnapshotReader();
  const got = decode(encodeSnapshot({ ...base, bomb }), reader);
  assert.deepEqual(got.snap.bomb, bomb, 'bomb every tick on the wire');
  const none = decode(encodeSnapshot({ ...base, bomb: null }), reader);
  assert.equal(none.snap.bomb, null);
});

// ------------------------------------------------------------- client pure --
const { bombLine, bombBars, siteArrowDeg, BOMB_YOURS } = await import('../client/src/ui/hud/bomb.js');
const { bombMinimapMarker } = await import('../client/src/ui/hud/minimap.js');
const { siteCentre, plantedAt } = await import('../client/src/entities/bombMarker.js');

const fakeGame = {
  getPlayerName: (id) => ({ 3: 'Vasquez', 7: 'Marlow' }[id] || ''),
  isEnemy: (id) => id === 7,
  getServerTime: () => 100000,
};

test('HUD bomb line: yours says PLANT AT SITE A; a teammate is named; planted names the site', () => {
  assert.match(BOMB_YOURS, /plant at SITE A/i); // the CSS uppercases it on screen
  const base = { carrierId: 0, plantMs: 0, plantMaxMs: PLANT_MS, defuseMs: 0, defuseMaxMs: DEFUSE_MS, defuseBy: 0, defuseKitMs: DEFUSE_MS, endsAt: 0 };
  assert.equal(bombLine(fakeGame, { ...base, state: 'carried', carrierId: 3 }, 3).word, BOMB_YOURS);
  const mate = bombLine(fakeGame, { ...base, state: 'carried', carrierId: 3 }, 9);
  assert.match(mate.word, /VASQUEZ HAS THE BOMB/i);
  const planted = bombLine(fakeGame, { ...base, state: 'planted', endsAt: 100000 + BOMB_TIMER_MS }, 9);
  assert.match(planted.word, /SITE A/);
  assert.equal(planted.clock, '0:40');
});

test('HUD bomb line: rounds 3-4 name SITE B (the assigned site rotated, Tier 2.1)', () => {
  const base = { carrierId: 0, plantMs: 0, plantMaxMs: PLANT_MS, defuseMs: 0, defuseMaxMs: DEFUSE_MS, defuseBy: 0, defuseKitMs: DEFUSE_MS, endsAt: 0 };
  const gameR3 = { ...fakeGame, getRound: () => 3 };
  assert.match(bombLine(gameR3, { ...base, state: 'carried', carrierId: 3 }, 3).word, /plant at SITE B/i);
  assert.match(bombLine(gameR3, { ...base, state: 'planted', endsAt: 100000 + BOMB_TIMER_MS }, 9).word, /SITE B/);
  const gameR2 = { ...fakeGame, getRound: () => 2 };
  assert.match(bombLine(gameR2, { ...base, state: 'planted', endsAt: 100000 + BOMB_TIMER_MS }, 9).word, /SITE A/);
});

test('HUD bars: plant, defuse (kit-aware) and planted countdown fractions, clamped', () => {
  const base = { carrierId: 3, plantMs: 2000, plantMaxMs: PLANT_MS, defuseMs: 1750, defuseMaxMs: DEFUSE_KIT_MS, defuseBy: 7, defuseKitMs: DEFUSE_KIT_MS, x: 0, y: 0, z: 0 };
  const carried = bombBars({ ...base, state: 'carried', endsAt: 0 }, 9, 100000);
  assert.equal(carried.plant, 0.5);
  assert.equal(carried.defuse, null);
  const planted = bombBars({ ...base, state: 'planted', endsAt: 100000 + BOMB_TIMER_MS / 2 }, 9, 100000);
  assert.equal(planted.defuse, 0.5, '1750 of the kit 3500');
  assert.equal(planted.planted, 0.5, 'half the bomb clock left');
  assert.equal(bombBars({ ...base, state: 'planted', defuseMs: 99999, endsAt: 1 }, 9, 100000).defuse, 1, 'clamped');
  assert.equal(bombBars({ ...base, state: 'planted', defuseMs: 1750, endsAt: 1 }, 9, 100000).planted, 0);
  assert.deepEqual(bombBars(null, 9, 0), { plant: null, defuse: null, planted: null });
});

test('site arrow: degrees clockwise from straight ahead (minimap rotation)', () => {
  const view = { x: 0, z: 0, yaw: 0 };
  assert.equal(siteArrowDeg(view, 0, -10), 0, 'site straight ahead (north)');
  assert.ok(Math.abs(siteArrowDeg(view, 10, 0) - 90) < 1e-9, 'site to the right (east)');
  assert.ok(Math.abs(siteArrowDeg(view, 0, 10) - 180) < 1e-9, 'site behind');
  assert.ok(Math.abs(siteArrowDeg(view, -10, 0) + 90) < 1e-9, 'site to the left');
});

test('minimap bomb marker: attackers see the carrier, defenders only dropped/planted', () => {
  const carried = { state: 'carried', carrierId: 3, x: 0, y: 0, z: 0 };
  assert.deepEqual(
    bombMinimapMarker(carried, { carrierX: 5, carrierZ: -5, carrierEnemy: false, localX: 9, localZ: 9 }),
    { x: 5, z: -5, kind: 'carried' });
  assert.equal(bombMinimapMarker(carried, { carrierX: 5, carrierZ: -5, carrierEnemy: true, localX: 9, localZ: 9 }), null,
    'a defender never sees the enemy carrier');
  assert.deepEqual(
    bombMinimapMarker(carried, { carrierX: 5, carrierZ: -5, carrierEnemy: true, localX: 9, localZ: 9, localIsCarrier: true }),
    { x: 9, z: 9, kind: 'carried' });
  const dropped = { state: 'dropped', carrierId: 0, x: 2, y: 0, z: 3 };
  assert.deepEqual(bombMinimapMarker(dropped, {}), { x: 2, z: 3, kind: 'dropped' });
  const planted = { state: 'planted', carrierId: 0, x: -1, y: 0, z: 4 };
  assert.deepEqual(bombMinimapMarker(planted, {}), { x: -1, z: 4, kind: 'planted' });
  assert.equal(bombMinimapMarker({ state: 'idle' }, {}), null);
  assert.equal(bombMinimapMarker(null, {}), null);
});

test('world site marker data: centre of the assigned site; the planted model only when planted', () => {
  const mapDef = { sites: [{ min: [-4, -2], max: [6, 8] }, { min: [20, 10], max: [30, 20] }] };
  assert.deepEqual(siteCentre(mapDef), { x: 1, z: 3 });
  assert.deepEqual(siteCentre(mapDef, 2), { x: 1, z: 3 }, 'rounds 1-2: site A');
  assert.deepEqual(siteCentre(mapDef, 3), { x: 25, z: 15 }, 'rounds 3-4: site B (Tier 2.1)');
  assert.equal(siteCentre({}), null);
  assert.deepEqual(plantedAt({ state: 'planted', x: 1, y: 2, z: 3 }), { x: 1, y: 2, z: 3 });
  assert.equal(plantedAt({ state: 'carried', x: 1, y: 2, z: 3 }), null);
  assert.equal(plantedAt(null), null);
});

test('MODE import sanity (no mode confusion in the wire helpers)', () => {
  assert.equal(MODE.DEMOLITION, 'bomb');
});
