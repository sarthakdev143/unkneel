// ctx.hud end to end against a counting fake DOM and a mock ctx.game: the real
// createHud() is initialised and driven frame by frame, bus events are emitted
// with their contract payloads, and the tests read back what the HUD wrote.
// The headline check is the budget rule of CONTRACT 9.13: a steady state
// writes nothing to the DOM, and a change writes only what changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { PHASE, TEAM, ANNOUNCE, RELOAD, EQUIP_PHASE, EQUIP_KIND, MEDALS, MINIMAP_FIRE_PING, RESPAWN_DELAY, SCORE, KNIFE_SLOT, HIT_KIND, MELEE_KIND } from '../shared/constants.js';
import { WEAPONS, CAUSE_IDS, causeName, MELEE } from '../shared/weapons.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';
import { leanRoll } from '../shared/pose.js';
import { loadMap } from '../shared/maps/index.js';
import { createGlyph } from '../client/src/ui/hud/glyphs.js';
import { crosshairRingRadius, crosshairMarkPath } from '../shared/crosshair.js';
import { createMockGame } from '../client/dev/mockGame.js';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { LEAN_LOCKED_MS } from '../client/src/ui/hud/hints.js';

// index.js imports its style sheets; under Node they are empty modules.
const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const { createHud, hudScaleFor } = canStubCss ? await import('../client/src/ui/hud/index.js') : { createHud: null, hudScaleFor: null };
const mapDef = await loadMap('testrange');

test('the HUD keeps its drawn size in a laptop browser window and shrinks in smaller ones', opts, () => {
  assert.equal(hudScaleFor(1366, 768), 1);
  assert.equal(hudScaleFor(1366, 650), 1, 'a 1366 x 768 screen minus the browser chrome');
  assert.equal(hudScaleFor(1500, 900), 1);
  assert.ok(Math.abs(hudScaleFor(1920, 1080) - 1.2) < 1e-9, 'grows above the design size');
  const small = hudScaleFor(800, 450);
  assert.ok(small > 0.74 && small < 0.76, `an 800 x 450 window: ${small}`);
  assert.equal(hudScaleFor(560, 315), 0.55, 'never below the floor');
  assert.equal(hudScaleFor(7680, 4320), 2.4, 'nor above the ceiling');
});

const NAMES = ['', 'Vasquez', 'Okafor', 'Reyes', 'Marlow', 'Lindqvist', 'Tanaka'];

/** A mock of the ctx.game getters the HUD reads (CONTRACT 9.3), with plain fields the tests poke. */
function mockGame() {
  const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, DEFAULT_LOADOUT);
  state.spawnProt = 0;
  state.switchTimer = 0;
  state.team = TEAM.ALPHA;
  const g = {
    state,
    view: { active: true, alive: true, firstPerson: true, x: 0, y: 1.62, z: 0, yaw: 0, pitch: 0, fov: 74, scopeFov: 74, speed: 0, adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: state.weapons[0], health: 100 },
    phase: PHASE.LIVE,
    timeLeft: 432000,
    match: { matchId: 7, mapId: 'testrange', mode: 'tdm', scoreLimit: 50, timeLimitMs: 600000, phase: PHASE.LIVE, phaseEndsAt: 0, teamScores: [12, 9], scores: [], sweeps: [] },
    room: {
      code: 'BRAVO', hostId: 1, phase: 'match', settings: {}, maxPlayers: 12,
      players: [1, 2, 3, 4, 5, 6].map((id) => ({ id, name: NAMES[id], team: id <= 3 ? TEAM.ALPHA : TEAM.BRAVO, isBot: id !== 1, isHost: id === 1, loadout: DEFAULT_LOADOUT, ping: id === 1 ? 31 : 0, loaded: true })),
    },
    scores: [4, 1, 5, 2, 6, 3].map((id, i) => ({ id, kills: 12 - i * 2, deaths: i, assists: i % 2, score: (12 - i * 2) * 100, ping: id === 1 ? 31 : 0, streak: 0 })),
    remotes: [2, 3, 4, 5, 6].map((id, i) => ({ id, name: NAMES[id], team: id <= 3 ? TEAM.ALPHA : TEAM.BRAVO, isBot: true, enemy: id > 3, alive: true, x: 4 + i * 3, y: 0, z: -6 - i, vx: 0, vy: 0, vz: 0, yaw: 0.4 * i, pitch: 0, flags: 0, weaponId: 'kr7', health: 100 })),
    spread: 0.02,
    scope: 0,
    zoom: 8,
    target: null,
    sweep: false,
    death: null,
    serverTime: 500000,
    ffa: false,
  };
  const teamOf = (id) => (g.ffa ? TEAM.NONE : g.room.players.find((p) => p.id === id)?.team || TEAM.NONE);
  return Object.assign(g, {
    getRoom: () => g.room,
    getLocalId: () => 1,
    getPlayer: (id) => g.room.players.find((p) => p.id === id) || null,
    getPlayerName: (id) => NAMES[id] || '',
    getTeamOf: teamOf,
    isEnemy: (id) => id !== 1 && (g.ffa || teamOf(id) !== TEAM.ALPHA),
    getLoadout: () => DEFAULT_LOADOUT,
    getMatch: () => g.match,
    getPhase: () => g.phase,
    getPhaseTimeLeft: () => g.timeLeft,
    getTeamScores: () => g.match.teamScores,
    getScores: () => g.scores,
    getScore: (id) => g.scores.find((s) => s.id === id) || null,
    isSweepActive: () => g.sweep,
    getServerTime: () => g.serverTime,
    getLocalState: () => g.state,
    getLocalView: () => g.view,
    getSpread: () => g.spread,
    getScopeOverlay: () => g.scope,
    getScopeZoom: () => g.zoom,
    getCrosshairTarget: () => g.target,
    getDeathInfo: () => g.death,
    getRemotePlayers: () => g.remotes,
    getRemotePlayer: (id) => g.remotes.find((r) => r.id === id) || null,
  });
}

function harness({ params = {}, settings = {} } = {}) {
  const dom = createFakeDom();
  globalThis.document = dom.document;
  globalThis.window = { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1 };
  const events = createEventBus();
  const errors = [];
  const commands = {};
  const emitted = [];
  for (const name of [EV.UI_CHAT_OPEN, EV.UI_CHAT_SEND, EV.UI_OPEN_PANEL, EV.UI_REQUEST_POINTER_LOCK, EV.UI_SOUND]) events.on(name, (p) => emitted.push([name, { ...p }]));
  const game = mockGame();
  const layer = dom.document.createElement('div');
  const values = { showPing: true, showFps: false, fov: 90, ...settings };
  const env = { appState: 'live', mode: 'game', panel: null, sway: null };
  const ctx = {
    events,
    game,
    mapDef,
    params,
    debug: { frame: { now: 10000, dt: 0.016, time: 10 }, reportError: (source, err) => errors.push(`${source}: ${err && err.stack ? err.stack : err}`), registerCommand: (name, fn) => (commands[name] = fn), stats: () => ({ fps: 144 }) },
    dom: { hud: layer, canvas: { clientWidth: 1280, clientHeight: 720 } },
    app: { getState: () => env.appState },
    input: { getMode: () => env.mode, isPointerLocked: () => true },
    settings: { get: (key) => values[key] },
    net: { getPing: () => 31 },
    shell: { getPanel: () => env.panel },
    viewmodel: { getSway: (out) => (env.sway ? Object.assign(out, env.sway) : out) },
    engine: null,
  };
  const hud = createHud();
  hud.init(ctx);
  hud.onMatchStart(game.match, mapDef);
  const root = layer.children[0];
  const api = {
    dom, ctx, events, game, hud, env, values, errors, emitted, commands, root, layer,
    emit: (name, payload) => events.emit(name, payload),
    /** Run `n` frames of `ms` each. */
    frames(n = 1, ms = 16) {
      for (let i = 0; i < n; i++) {
        ctx.debug.frame.now += ms;
        game.serverTime += ms;
        hud.update(ms / 1000, ctx.debug.frame);
      }
    },
    el: (cls) => dom.byClass(root, cls),
    text: (cls) => dom.textOf(dom.byClass(root, cls)),
    has: (cls, state) => dom.byClass(root, cls).classList.contains(state),
    ok: () => assert.deepEqual(errors, [], 'the HUD reported errors'),
  };
  api.frames(3);
  return api;
}

const kill = (over = {}) => ({ killerId: 4, victimId: 2, cause: 'kr7', headshot: false, assists: [], distance: 20, medals: 0, streak: 1, killerName: 'Marlow', victimName: 'Okafor', killerRelation: 'hostile', victimRelation: 'friendly', ...over });

test('mounts one hidden root in the HUD layer and shows it only in preround and live', opts, () => {
  const h = harness();
  assert.equal(h.layer.children.length, 1);
  assert.ok(h.root.classList.contains('hud-root'));
  assert.ok(h.root.children[0].classList.contains('hud-scope'), 'the scope overlay is the first child');
  assert.equal(h.root.classList.contains('is-hidden'), false, 'live: shown');
  for (const state of ['menu', 'lobby', 'loading', 'postmatch', 'disconnected']) {
    h.env.appState = state;
    h.frames(1);
    assert.equal(h.root.classList.contains('is-hidden'), true, `${state}: hidden`);
  }
  h.env.appState = 'preround';
  h.frames(1);
  assert.equal(h.root.classList.contains('is-hidden'), false, 'preround: shown');
  h.hud.setVisible(false);
  h.frames(1);
  assert.equal(h.root.classList.contains('is-hidden'), true, 'setVisible(false) hides it');
  h.ok();
});

test('?nohud=1 keeps the HUD hidden from init', opts, () => {
  const h = harness({ params: { nohud: true } });
  assert.equal(h.root.classList.contains('is-hidden'), true);
  h.hud.setVisible(true);
  h.frames(1);
  assert.equal(h.root.classList.contains('is-hidden'), false);
  h.ok();
});

test('a steady state writes nothing to the DOM or the canvases', opts, () => {
  const h = harness();
  h.frames(120);
  const before = { ...h.dom.writes };
  h.frames(600);
  assert.deepEqual(h.dom.writes, before, 'ten seconds of an unchanged game must not touch the DOM');
  // Scoped and steady: once the zoom readout has faded, nothing is written either.
  h.game.scope = 1;
  h.frames(190);
  const scoped = { ...h.dom.writes };
  h.frames(600);
  assert.deepEqual(h.dom.writes, scoped, 'a steady scope must not touch the DOM');
  h.ok();
});

test('stamina: a slim bar under health, hidden while full, filled to the predicted stamina, amber while winded', opts, () => {
  const h = harness();
  h.frames(120); // past the HUD's own settling writes, as the steady-state test does
  const bar = () => h.el('hud-vitals__stamina');
  const has = (cls) => bar().classList.contains(cls);
  assert.ok(bar(), 'the bar is mounted');
  assert.ok(has('is-full'), 'a full pool: hidden');
  h.game.state.stamina = 0.4;
  h.frames(1);
  assert.ok(!has('is-full'), 'spent: shown');
  assert.equal(h.el('hud-vitals__sfill').style.transform, 'scaleX(0.4)');
  assert.ok(!has('is-winded'));
  h.game.state.stamina = 0;
  h.game.state.winded = true;
  h.frames(1);
  assert.ok(has('is-winded'), 'winded: amber');
  h.game.state.stamina = 1;
  h.game.state.winded = false;
  h.frames(1);
  assert.ok(has('is-full') && !has('is-winded'), 'full again: fades out');
  const before = { ...h.dom.writes };
  h.frames(120);
  assert.deepEqual(h.dom.writes, before, 'a steady pool writes nothing');
  // Dying while winded, then a new life: the bar starts hidden (a full pool).
  h.game.state.stamina = 0.1;
  h.game.state.winded = true;
  h.frames(1);
  h.game.view.alive = false;
  h.frames(1);
  resetForSpawn(h.game.state, 0, 0, 0, 0, DEFAULT_LOADOUT);
  h.game.view.alive = true;
  h.frames(1);
  assert.ok(has('is-full') && !has('is-winded'), 'respawned: full and hidden');
  h.ok();
});

test('one shot fired writes a handful of nodes, not the HUD', opts, () => {
  const h = harness();
  h.frames(60);
  const before = h.dom.total();
  h.game.state.ammo[0] -= 1;
  h.frames(1);
  const cost = h.dom.total() - before;
  assert.ok(cost >= 1 && cost <= 4, `a magazine count change cost ${cost} writes`);
  assert.equal(h.text('hud-weapon__mag'), String(WEAPONS[DEFAULT_LOADOUT.primary].magSize - 1));
  const again = h.dom.total();
  h.frames(30);
  assert.equal(h.dom.total(), again);
  h.ok();
});

test('weapon cluster: name, fire mode, magazine, reserve, equipment and the other weapon', opts, () => {
  const h = harness();
  const primary = WEAPONS[DEFAULT_LOADOUT.primary];
  const secondary = WEAPONS[DEFAULT_LOADOUT.secondary];
  assert.equal(h.text('hud-weapon__name'), primary.name);
  assert.equal(h.text('hud-weapon__mode'), primary.fireModeLabel);
  assert.equal(h.text('hud-weapon__mag'), String(primary.magSize));
  assert.equal(h.text('hud-weapon__res'), String(primary.reserve));
  // The inventory strip lists both weapons and lights the one in hand.
  const names = h.el('hud-inv').querySelectorAll('.hud-inv__name').map((n) => h.dom.textOf(n));
  assert.deepEqual(names, [primary.name, secondary.name, MELEE.name], 'three rows: primary, sidearm, knife');
  const lit = () => h.el('hud-inv').querySelectorAll('.hud-inv__row').map((n) => n.classList.contains('is-active'));
  assert.deepEqual(lit(), [true, false, false]);
  const counts = h.el('hud-weapon__kit').querySelectorAll('.hud-equip__count').map((n) => h.dom.textOf(n));
  assert.deepEqual(counts, [String(h.game.state.lethalCount), String(h.game.state.tacticalCount)]);
  // Low and empty magazine states, then the swap to the secondary.
  h.game.state.ammo[0] = 3;
  h.frames(1);
  assert.ok(h.has('hud-weapon', 'is-low'));
  h.game.state.ammo[0] = 0;
  h.game.state.reserve[0] = 0;
  h.frames(1);
  assert.ok(h.has('hud-weapon', 'is-empty') && !h.has('hud-weapon', 'is-low'));
  assert.ok(h.has('hud-weapon__res', 'is-empty'));
  h.game.state.slot = 1;
  h.frames(1);
  assert.equal(h.text('hud-weapon__name'), secondary.name);
  assert.deepEqual(lit(), [false, true, false]);
  assert.equal(h.text('hud-weapon__mag'), String(secondary.magSize));
  h.ok();
});

test('with the knife out the HUD runs 120 frames without an error and shows no ammo', opts, () => {
  const h = harness();
  const s = h.game.state;
  const primary = WEAPONS[DEFAULT_LOADOUT.primary];
  const secondary = WEAPONS[DEFAULT_LOADOUT.secondary];
  const hints = () => h.el('hud-hints').querySelectorAll('.hud-hint').filter((n) => n.classList.contains('is-active')).map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
  // A low magazine on the primary: the knife must not inherit its warnings.
  s.ammo[0] = 2;
  h.frames(2);
  assert.deepEqual(hints(), ['low']);
  s.slot = KNIFE_SLOT;
  h.frames(1);
  assert.equal(h.text('hud-weapon__mag'), '', 'the predicted state decides, even on a frame whose view still names the gun');
  h.game.view.weaponId = 'knife';
  h.frames(2);
  assert.equal(h.has('hud-weapon', 'is-hidden'), false, 'the cluster stays: both guns and the grenades are still carried');
  assert.equal(h.text('hud-weapon__mag'), '', 'no magazine count');
  assert.equal(h.text('hud-weapon__res'), '', 'no reserve count');
  assert.ok(!h.has('hud-weapon', 'is-low') && !h.has('hud-weapon', 'is-empty'), 'no magazine warning');
  assert.deepEqual(hints(), [], 'no ammo hint');
  const names = h.el('hud-inv').querySelectorAll('.hud-inv__name').map((n) => h.dom.textOf(n));
  assert.deepEqual(names, [primary.name, secondary.name, MELEE.name], 'the strip still lists both guns, then the knife');
  const lit = h.el('hud-inv').querySelectorAll('.hud-inv__row').map((n) => n.classList.contains('is-active'));
  assert.deepEqual(lit, [false, false, true], 'the knife row is the lit one');
  const keys = h.el('hud-inv').querySelectorAll('.hud-inv__key').map((n) => h.dom.textOf(n));
  assert.equal(keys[2], '3');
  assert.equal(h.text('hud-weapon__name'), MELEE.name, 'the readout names the knife');
  assert.equal(h.text('hud-weapon__mode'), '', 'no fire mode tag');
  const d = (node) => node.firstChild.getAttribute('d');
  const knifeD = d(createGlyph('knife'));
  assert.equal(d(h.el('hud-weapon__glyph')), knifeD, 'the readout draws the knife');
  assert.equal(d(h.el('hud-inv').querySelectorAll('.hud-inv__glyph')[2]), knifeD, 'the knife row draws the knife');
  assert.ok(h.has('hud-inv', 'is-hot'), 'changing weapons lights the strip');
  const counts = h.el('hud-weapon__kit').querySelectorAll('.hud-equip__count').map((n) => h.dom.textOf(n));
  assert.deepEqual(counts, [String(s.lethalCount), String(s.tacticalCount)]);
  // Steady with the knife out: nothing is rewritten (a NaN gauge would be, every frame).
  h.frames(130); // past the strip's 1800 ms glow (frame clock): 113 frames at 16 ms
  assert.equal(h.has('hud-inv', 'is-hot'), false, 'the strip has settled');
  const before = { ...h.dom.writes };
  h.frames(120);
  assert.deepEqual(h.dom.writes, before, 'two seconds of a steady knife must not touch the DOM');
  // A grenade cooked from the knife still shows its meter.
  s.equipPhase = EQUIP_PHASE.COOK;
  s.equipKind = EQUIP_KIND.LETHAL;
  s.cookTimer = 1;
  h.frames(1);
  assert.deepEqual(hints(), ['cook']);
  s.equipPhase = EQUIP_PHASE.NONE;
  s.equipKind = EQUIP_KIND.NONE;
  s.cookTimer = 0;
  // Back to the primary: its magazine is shown again.
  s.slot = 0;
  h.game.view.weaponId = primary.id;
  h.frames(1);
  assert.equal(h.text('hud-weapon__mag'), '2');
  assert.equal(h.text('hud-weapon__res'), String(s.reserve[0]));
  assert.deepEqual(hints(), ['low']);
  h.ok();
});

test('inventory and grenade keys follow the bindings; an unbound action shows no key cap, its place kept', opts, () => {
  const h = harness();
  const keyCaps = () => [...h.el('hud-inv').querySelectorAll('.hud-inv__key'), ...h.el('hud-weapon__kit').querySelectorAll('.hud-key')];
  const read = () => keyCaps().map((n) => (n.classList.contains('is-unbound') ? `(${h.dom.textOf(n)})` : h.dom.textOf(n)));
  // Without bindings to ask (previews, mocks) the default keys are shown.
  assert.deepEqual(read(), ['1', '2', '3', 'G', 'F']);
  // The player's own keys; × removed weapon3 and the lethal: no cap, and no default key in their place.
  const keys = { weapon1: 'Q', weapon2: 'E', weapon3: '', lethal: '', tactical: 'Mouse 4' };
  h.ctx.input.keyFor = (action) => keys[action] ?? '';
  h.frames(1);
  assert.deepEqual(read(), ['Q', 'E', '()', '()', 'Mouse 4']);
  // The row keeps its shape: the cap is still there (hidden), so the glyphs of the three rows line up.
  assert.equal(h.el('hud-inv').querySelectorAll('.hud-inv__row')[2].children.length, h.el('hud-inv').querySelectorAll('.hud-inv__row')[0].children.length);
  // Bound again: the cap comes back.
  keys.weapon3 = '3';
  h.frames(1);
  assert.deepEqual(read(), ['Q', 'E', '3', '()', 'Mouse 4']);
  // Steady (once the rest of the HUD has settled, as in the steady-state test): nothing is rewritten.
  h.frames(120);
  const before = { ...h.dom.writes };
  h.frames(60);
  assert.deepEqual(h.dom.writes, before);
  h.ok();
});

test('the knife has its own crosshair: a dot; the gun figure comes back with the gun', opts, () => {
  const h = harness();
  const s = h.game.state;
  s.weapons[0] = 'hammer';
  h.game.view.weaponId = 'hammer';
  h.frames(30);
  assert.ok(h.has('hud-cross', 'is-ring'), 'a shotgun: the pellet ring');
  s.slot = KNIFE_SLOT;
  h.game.view.weaponId = 'knife';
  h.frames(2);
  assert.ok(h.has('hud-cross', 'is-knife') && !h.has('hud-cross', 'is-ring'), 'the knife: its own figure, not the ring');
  s.slot = 0;
  h.game.view.weaponId = 'hammer';
  h.frames(2);
  assert.ok(h.has('hud-cross', 'is-ring') && !h.has('hud-cross', 'is-knife'), 'back to the shotgun ring');
  h.ok();
});

test('the dev mock game (behind the hud:knife preview) runs with the knife held without throwing', opts, () => {
  const events = createEventBus();
  const ctx = { events, mapDef, world: null, settings: { get: () => 90 } };
  const game = createMockGame(ctx);
  game.dev.holdSlot(KNIFE_SLOT);
  for (let i = 0; i < 30; i++) game.update(0.016, {});
  assert.equal(game.getLocalView().weaponId, 'knife');
  assert.equal(game.getScopeOverlay(), 0);
  assert.equal(game.getSpread(), 0);
  assert.equal(game.getLocalState().slot, KNIFE_SLOT);
});

test('health: numeral, low state, and hidden while dead', opts, () => {
  const h = harness();
  assert.equal(h.text('hud-vitals__num'), '100');
  assert.equal(h.text('hud-vitals__name'), 'Vasquez');
  assert.equal(h.text('hud-vitals__team'), 'ALPHA');
  h.game.view.health = 23.2;
  h.emit(EV.LOCAL_DAMAGED, { attackerId: 4, damage: 77, health: 23, cause: 'kr7', zone: 1, sx: 10, sy: 1.5, sz: 0 });
  h.frames(1);
  assert.equal(h.text('hud-vitals__num'), '24', 'rounded up: never shows 0 while alive');
  assert.ok(h.has('hud-vitals', 'is-low'));
  h.game.view.alive = false;
  h.frames(1);
  assert.ok(h.has('hud-vitals', 'is-hidden') && h.has('hud-weapon', 'is-hidden'));
  h.ok();
});

test('score header: own team on the left by relationship, clock, and the FFA variant', opts, () => {
  const h = harness();
  const nums = () => h.el('hud-score').querySelectorAll('.hud-score__num').map((n) => h.dom.textOf(n));
  const labels = () => h.el('hud-score').querySelectorAll('.hud-score__label').map((n) => h.dom.textOf(n));
  assert.deepEqual(labels(), ['ALPHA', 'BRAVO']);
  assert.deepEqual(nums(), ['12', '9']);
  assert.equal(h.text('hud-score__time'), '7:12');
  assert.equal(h.text('hud-score__limit'), 'First to 50');
  // The local player on BRAVO: their team still reads on the left.
  h.game.room.players[0].team = TEAM.BRAVO;
  h.frames(1);
  assert.deepEqual(labels(), ['BRAVO', 'ALPHA']);
  assert.deepEqual(nums(), ['9', '12']);
  // Free-for-all: own kills against the best other player.
  h.game.ffa = true;
  h.game.match = { ...h.game.match, mode: 'ffa', scoreLimit: 25 };
  h.frames(1);
  assert.deepEqual(labels(), ['You', 'Leader']);
  assert.deepEqual(nums(), ['10', '12']);
  assert.ok(h.has('hud-score', 'is-ffa'));
  // Final seconds, then an open-ended phase without a clock.
  h.game.timeLeft = 9000;
  h.frames(1);
  assert.ok(h.has('hud-score__clock', 'is-final'));
  assert.equal(h.text('hud-score__time'), '0:09');
  h.game.timeLeft = 0;
  h.frames(1);
  assert.ok(h.has('hud-score__clock', 'is-open'));
  h.ok();
});

test('compass bearing is (-yaw in degrees) mod 360', opts, () => {
  const h = harness();
  assert.equal(h.text('hud-compass__read'), '000');
  for (const [yaw, want] of [[-Math.PI / 2, '090'], [Math.PI / 2, '270'], [Math.PI, '180'], [-0.0001, '000'], [-(359.6 * Math.PI) / 180, '000']]) {
    h.game.view.yaw = yaw;
    h.frames(1);
    assert.equal(h.text('hud-compass__read'), want, `yaw ${yaw}`);
  }
  h.ok();
});

test('crosshair: gap is the projected spread; hidden while aiming, sprinting, scoped or dead; red on an enemy', opts, () => {
  const h = harness();
  const cross = h.el('hud-cross');
  const arm = cross.querySelectorAll('.bl-xhair__arm > i')[0];
  h.game.spread = 0.05;
  h.frames(40);
  const focal = 720 / 2 / Math.tan((h.game.view.fov * Math.PI) / 360);
  const px = Math.round(Math.tan(0.05) * focal);
  assert.equal(arm.style.transform, `translate3d(${px}px,0,0)`);
  assert.equal(cross.style.opacity, '1');
  h.game.target = { id: 4, enemy: true, distance: 12 };
  h.frames(1);
  assert.ok(cross.classList.contains('is-hostile'));
  h.game.target = { id: 2, enemy: false, distance: 12 };
  h.frames(1);
  assert.ok(!cross.classList.contains('is-hostile'));
  for (const hide of [(g) => (g.view.adsProgress = 1), (g) => (g.view.sprinting = true), (g) => (g.scope = 1), (g) => (g.view.alive = false)]) {
    hide(h.game);
    h.frames(20);
    assert.equal(cross.style.opacity, '0');
    Object.assign(h.game.view, { adsProgress: 0, sprinting: false, alive: true });
    h.game.scope = 0;
    h.frames(20);
    assert.equal(cross.style.opacity, '1');
  }
  // One figure per weapon class.
  const figures = new Set();
  for (const id of Object.keys(WEAPONS)) {
    h.game.state.weapons[0] = id;
    h.frames(1);
    figures.add(['is-cross', 'is-heavy', 'is-fine', 'is-tri', 'is-short', 'is-ring'].find((c) => cross.classList.contains(c)));
  }
  assert.ok(!figures.has(undefined) && figures.size >= 5, `crosshair figures: ${[...figures]}`);
  h.ok();
});

/** Where the crosshair arms sit on screen at `spread`, once settled (the harness HUD scale is 1). */
const settledGap = (h, spread) => Math.round(Math.tan(spread) * (720 / 2 / Math.tan((h.game.view.fov * Math.PI) / 360)));

test('crosshair: Auto keeps the per-class figures and dots', opts, () => {
  const h = harness();
  const cross = h.el('hud-cross');
  const classes = { ar: 'is-cross', lmg: 'is-heavy', br: 'is-fine', sniper: 'is-fine', smg: 'is-tri', pistol: 'is-short', revolver: 'is-short', shotgun: 'is-ring' };
  const dotted = new Set(['ar', 'smg', 'pistol', 'revolver', 'shotgun']);
  const figures = ['is-cross', 'is-heavy', 'is-fine', 'is-tri', 'is-short', 'is-ring'];
  let seen = 0;
  for (const [id, def] of Object.entries(WEAPONS)) {
    h.game.state.weapons[0] = id;
    h.frames(1);
    const want = classes[def.class] || 'is-cross';
    assert.deepEqual(figures.filter((c) => cross.classList.contains(c)), [want], `${id} (${def.class})`);
    assert.equal(cross.classList.contains('is-dotted'), dotted.has(def.class) || !classes[def.class], `${id}: dot`);
    seen++;
  }
  assert.ok(seen >= 8);
  h.ok();
});

test('crosshair: the style setting picks the figure, live', opts, () => {
  const h = harness();
  const cross = h.el('hud-cross');
  const pick = (style) => {
    h.values.crosshairStyle = style;
    h.emit(EV.SETTINGS_CHANGED, { key: 'crosshairStyle', value: style, prev: 'auto' });
    h.frames(40);
  };
  h.game.spread = 0.05;
  pick('x');
  assert.ok(cross.classList.contains('is-x') && !cross.classList.contains('is-cross') && !cross.classList.contains('is-dotted'));
  pick('plusdot');
  assert.ok(cross.classList.contains('is-plus') && cross.classList.contains('is-dotted') && !cross.classList.contains('is-x'));
  const gap = settledGap(h, 0.05);
  const defaults = { crosshairSize: 9, crosshairDynamic: true };
  pick('circle');
  assert.ok(cross.classList.contains('is-circle'));
  assert.equal(h.el('bl-xhair__ringline').getAttribute('r'), String(crosshairRingRadius('is-circle', gap, defaults, 1)));
  assert.equal(h.el('bl-xhair__ringshadow').getAttribute('r'), h.el('bl-xhair__ringline').getAttribute('r'));
  pick('chevron');
  const d = crosshairMarkPath('is-chevron', gap, defaults, 1);
  assert.ok(d.startsWith('M') && cross.classList.contains('is-chevron'));
  assert.equal(h.el('bl-xhair__markline').getAttribute('d'), d);
  assert.equal(h.el('bl-xhair__markshadow').getAttribute('d'), d);
  // A size change redraws the mark at once.
  h.values.crosshairSize = 4;
  h.emit(EV.SETTINGS_CHANGED, { key: 'crosshairSize', value: 4, prev: 9 });
  h.frames(2);
  assert.equal(h.el('bl-xhair__markline').getAttribute('d'), crosshairMarkPath('is-chevron', gap, { crosshairSize: 4 }, 1));
  assert.equal(cross.style.getPropertyValue('--xh-size'), '4');
  h.ok();
});

test("crosshair: the knife is always a dot, in the player's colour", opts, () => {
  const h = harness({ settings: { crosshairStyle: 'circle', crosshairDot: false, crosshairColor: 'green' } });
  const cross = h.el('hud-cross');
  h.game.state.slot = KNIFE_SLOT;
  h.game.view.weaponId = 'knife';
  h.frames(3);
  assert.ok(cross.classList.contains('is-knife') && cross.classList.contains('is-dotted'));
  assert.ok(!cross.classList.contains('is-circle'));
  assert.equal(cross.style.getPropertyValue('--xh-color'), '#4dff6a');
  h.ok();
});

test('crosshair: dynamic gap off holds the base gap whatever the spread', opts, () => {
  const h = harness({ settings: { crosshairDynamic: false, crosshairGap: 5 } });
  h.game.spread = 0.05;
  h.frames(60);
  const arm = h.el('hud-cross').querySelectorAll('.bl-xhair__arm > i')[0];
  assert.equal(arm.style.transform, 'translate3d(5px,0,0)');
  h.ok();
});

test('crosshair and hit-marker colours follow their settings, with no per-frame writes', opts, () => {
  const h = harness();
  const cross = h.el('hud-cross');
  const hit = h.el('hud-hit');
  h.values.crosshairColor = '#123456';
  h.emit(EV.SETTINGS_CHANGED, { key: 'crosshairColor', value: '#123456', prev: 'white' });
  h.values.crosshairHitColor = 'cyan';
  h.emit(EV.SETTINGS_CHANGED, { key: 'crosshairHitColor', value: 'cyan', prev: 'white' });
  h.frames(3);
  assert.equal(cross.style.getPropertyValue('--xh-color'), '#123456');
  assert.equal(hit.style.getPropertyValue('--hud-hit-color'), '#4de8ff');
  h.frames(120);
  const before = { ...h.dom.writes };
  h.frames(600);
  assert.deepEqual(h.dom.writes, before);
  h.ok();
});

test('.bl-xhair never declares its scale units: the owner sets them, and every use has a fallback', () => {
  const css = readFileSync(new URL('../client/src/ui/styles/components.css', import.meta.url), 'utf8');
  assert.equal(/--xh-(px|line)\s*:/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), false, 'components.css loads after the HUD sheet and would override its --xh-px / --xh-line');
  const uses = css.match(/var\(--xh-(px|line)[^)]*\)/g) || [];
  assert.ok(uses.length >= 5);
  for (const use of uses) assert.match(use, /^var\(--xh-(px, 1px|line, 2px)\)$/, use);
});

test('hitmarker tells a hit, a headshot and a kill apart', opts, () => {
  const h = harness();
  const hit = h.el('hud-hit');
  const state = () => ['is-head', 'is-kill', 'is-killhead'].filter((c) => hit.classList.contains(c)).join(',');
  const dealt = (headshot, fatal) => h.emit(EV.HIT_DEALT, { victimId: 4, damage: 30, zone: headshot ? 0 : 1, headshot, fatal, x: 0, y: 0, z: 0 });
  dealt(false, false);
  assert.equal(state(), '');
  dealt(true, false);
  assert.equal(state(), 'is-head');
  dealt(false, true);
  assert.equal(state(), 'is-kill');
  dealt(true, true);
  assert.equal(state(), 'is-killhead');
  h.ok();
});

test('damage arcs point at the source relative to the current view and follow a turn', opts, () => {
  const h = harness();
  const arcs = h.el('hud-dmg').querySelectorAll('.hud-dmg__arc');
  assert.equal(arcs.length, 4);
  // Yaw 0 looks toward -Z; +X is to the right: a hit from (10, 0) arrives from 90 degrees.
  h.emit(EV.LOCAL_DAMAGED, { attackerId: 4, damage: 20, health: 80, cause: 'kr7', zone: 1, sx: 10, sy: 1.5, sz: 0 });
  h.frames(1);
  assert.equal(arcs[0].style.transform, 'rotate(90deg)');
  // Turning right by 90 degrees (yaw decreases) puts the source dead ahead.
  h.game.view.yaw = -Math.PI / 2;
  h.frames(1);
  assert.ok(['rotate(0deg)', 'rotate(360deg)'].includes(arcs[0].style.transform), arcs[0].style.transform);
  // A second attacker gets its own arc; a heavy hit is marked; the same attacker reuses its arc.
  h.emit(EV.LOCAL_DAMAGED, { attackerId: 5, damage: 60, health: 20, cause: 'longbow', zone: 0, sx: 0, sy: 1.5, sz: 10 });
  h.frames(1);
  const second = arcs.find((a) => a !== arcs[0] && a.style.transform !== '');
  assert.ok(second && second.classList.contains('is-heavy'));
  assert.equal(second.style.transform, 'rotate(90deg)', 'facing east (+X) after the turn, south (+Z) is to the right');
  // Damage without a direction (a fall) draws nothing new, and after 1.5 s the arcs stop updating.
  const used = arcs.filter((a) => a.style.transform !== '').length;
  h.emit(EV.LOCAL_DAMAGED, { attackerId: 0, damage: 30, health: 10, cause: 'fall', zone: 1, sx: 0, sy: 0, sz: 0 });
  h.frames(1);
  assert.equal(arcs.filter((a) => a.style.transform !== '').length, used);
  h.frames(100);
  const before = h.dom.total();
  const held = arcs.map((a) => a.style.transform);
  h.game.view.yaw = 1;
  h.frames(1);
  assert.ok(h.dom.total() > before, 'the compass and minimap follow the turn');
  assert.deepEqual(arcs.map((a) => a.style.transform), held, 'expired arcs are left alone');
  h.ok();
});

test('killfeed: every cause renders, six rows at most, lines expire, joins and leaves are noted', opts, () => {
  const h = harness();
  const rows = () => h.el('hud-feed').querySelectorAll('.hud-feed__row').filter((r) => !r.classList.contains('is-free'));
  h.emit(EV.KILL, kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimId: 4, victimName: 'Marlow', victimRelation: 'hostile', headshot: true }));
  h.frames(1);
  assert.equal(rows().length, 1);
  assert.equal(h.dom.textOf(rows()[0]), 'Vasquez Marlow');
  const names = rows()[0].querySelectorAll('.hud-feed__name');
  assert.ok(names[0].classList.contains('is-self') && names[1].classList.contains('is-hostile'));
  assert.ok(h.dom.byClass(rows()[0], 'hud-feed__box').classList.contains('is-own'));
  assert.ok(h.dom.byClass(rows()[0], 'hud-feed__head').classList.contains('is-on'));
  for (const cause of CAUSE_IDS) {
    const world = cause === 'fall' || cause === 'world';
    h.emit(EV.KILL, kill({ cause, killerId: world ? 0 : 4, killerName: world ? '' : 'Marlow' }));
    h.frames(1);
    const last = rows().at(-1);
    assert.equal(h.dom.textOf(last), world ? 'Okafor' : 'Marlow Okafor', cause);
    assert.ok(h.dom.byClass(last, 'hud-feed__glyph').firstChild.getAttribute('d').length > 20, `${cause} glyph`);
  }
  assert.equal(rows().length, 6);
  h.emit(EV.PLAYER_JOINED, { id: 9, name: 'Brandt', team: 1, isBot: false });
  h.emit(EV.PLAYER_LEFT, { id: 9, name: 'Brandt', isBot: false });
  h.frames(1);
  assert.equal(h.dom.textOf(rows().at(-1)), 'Brandt left');
  assert.equal(h.dom.textOf(rows().at(-2)), 'Brandt joined');
  h.frames(700);
  assert.equal(rows().length, 0, 'every line has expired after eleven seconds');
  h.ok();
});

test('score popups add up within a flurry; medals take the line one after another', opts, () => {
  const h = harness();
  h.emit(EV.SCORE_POPUP, { points: SCORE.KILL + SCORE.HEADSHOT, label: 'HEADSHOT', medals: ['headshot', 'double_kill'] });
  h.emit(EV.SCORE_POPUP, { points: SCORE.ASSIST, label: 'ASSIST', medals: [] });
  h.frames(1);
  assert.equal(h.text('hud-pop__total'), `+ ${SCORE.KILL + SCORE.HEADSHOT + SCORE.ASSIST}`);
  const live = h.el('hud-poplist').querySelectorAll('.hud-poplist__row').filter((r) => !r.classList.contains('is-free'));
  assert.deepEqual(live.map((r) => h.dom.textOf(r)), [`Assist + ${SCORE.ASSIST}`, `Headshot kill + ${SCORE.KILL + SCORE.HEADSHOT}`], 'newest on top');

  const medal = h.el('hud-medal');
  const name = (id) => MEDALS.find((m) => m.id === id).name;
  for (const id of ['headshot', 'double_kill', 'first_blood']) h.emit(EV.MEDAL, { id, name: name(id) });
  h.frames(1);
  assert.ok(medal.classList.contains('is-on'));
  assert.equal(h.text('hud-medal__name'), name('headshot'));
  const seen = [];
  for (let i = 0; i < 400; i++) {
    h.frames(1);
    const shown = medal.classList.contains('is-on') ? h.text('hud-medal__name') : '';
    if (shown && seen.at(-1) !== shown) seen.push(shown);
  }
  assert.deepEqual(seen, ['headshot', 'double_kill', 'first_blood'].map(name), 'each queued medal had its turn, in order');
  assert.ok(!medal.classList.contains('is-on'), 'and the line is clear afterwards');
  assert.ok(!h.has('hud-pop__total', 'is-on'), 'the total has timed out too');
  h.ok();
});

test('status line: waiting, announcements, sweeps; pre-round splash and countdown', opts, () => {
  const h = harness();
  const title = () => (h.has('hud-status', 'is-on') ? h.text('hud-status__title') : '');
  assert.equal(title(), '');
  h.emit(EV.ANNOUNCE, { code: ANNOUNCE.LEAD_TAKEN, team: 1, id: 0, relation: 'friendly' });
  assert.equal(title(), 'Your team has taken the lead');
  assert.ok(h.has('hud-status', 'is-friendly') && h.has('hud-status', 'is-plain'));
  h.emit(EV.ANNOUNCE, { code: ANNOUNCE.LEAD_TAKEN, team: 2, id: 0, relation: 'hostile' });
  assert.equal(title(), 'Enemy team has taken the lead');
  h.emit(EV.ANNOUNCE, { code: ANNOUNCE.ONE_MINUTE, team: 0, id: 0, relation: 'neutral' });
  assert.equal(title(), 'One minute remaining');
  h.emit(EV.SWEEP, { playerId: 4, team: 2, until: 0, friendly: false });
  assert.equal(title(), 'Enemy recon sweep');
  assert.ok(h.has('hud-status', 'is-hostile') && !h.has('hud-status', 'is-plain'));
  h.frames(300);
  assert.equal(title(), '', 'a line times out');

  h.env.appState = 'preround';
  h.game.phase = PHASE.LOADING;
  h.game.timeLeft = 0;
  h.frames(2);
  assert.equal(title(), 'Waiting for players');
  h.frames(600);
  assert.equal(title(), 'Waiting for players', 'held for as long as the phase is LOADING');
  h.game.phase = PHASE.PREROUND;
  h.game.timeLeft = 4200;
  h.frames(1);
  assert.equal(title(), '');
  assert.ok(h.has('hud-pre__upper', 'is-on') && h.has('hud-pre__lower', 'is-on'));
  assert.equal(h.text('hud-pre__team'), 'Team ALPHA');
  assert.match(h.text('hud-pre__kicker'), /Team Deathmatch/);
  assert.match(h.text('hud-pre__terms'), /First to 50 kills/);
  assert.equal(h.text('hud-pre__num'), '5');
  h.game.timeLeft = 900;
  h.frames(1);
  assert.equal(h.text('hud-pre__num'), '1');
  h.game.phase = PHASE.LIVE;
  h.game.timeLeft = 600000;
  h.env.appState = 'live';
  h.emit(EV.PHASE_CHANGED, { phase: PHASE.LIVE, prev: PHASE.PREROUND, endsAt: 0 });
  h.frames(1);
  assert.ok(!h.has('hud-pre__upper', 'is-on'));
  assert.equal(title(), 'Match live');
  h.ok();
});

test('hints: one line at a time by priority', opts, () => {
  const h = harness();
  const active = () => h.el('hud-hints').querySelectorAll('.hud-hint').filter((n) => n.classList.contains('is-active')).map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
  assert.deepEqual(active(), []);
  const s = h.game.state;
  const mag = WEAPONS[DEFAULT_LOADOUT.primary].magSize;
  s.ammo[0] = Math.ceil(mag * 0.25);
  h.frames(1);
  assert.deepEqual(active(), ['low']);
  s.ammo[0] = 0;
  h.frames(1);
  assert.deepEqual(active(), ['reload']);
  s.reserve[0] = 0;
  h.frames(1);
  assert.deepEqual(active(), ['empty']);
  s.reserve[0] = 90;
  s.reloadPhase = RELOAD.MAG;
  s.reloadTimer = 1;
  h.frames(1);
  assert.deepEqual(active(), ['reloading']);
  s.spawnProt = 1;
  h.frames(1);
  assert.deepEqual(active(), ['protect']);
  s.equipPhase = EQUIP_PHASE.COOK;
  s.equipKind = EQUIP_KIND.LETHAL;
  s.cookTimer = 1;
  h.frames(1);
  assert.deepEqual(active(), ['cook']);
  h.game.view.alive = false;
  h.frames(1);
  assert.deepEqual(active(), []);
  h.ok();
});

test('death card: killer, weapon, their health, respawn countdown; the loadout key', opts, () => {
  const h = harness();
  const panels = () => h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).length;
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.equal(panels(), 0, 'alive in a live match: the key is ignored');
  h.game.view.alive = false;
  h.game.death = { killerId: 4, killerName: 'Marlow', cause: 'warden', causeName: causeName('warden'), headshot: true, killerHp: 45.2, respawnAt: h.game.serverTime + 3300 };
  h.frames(1);
  assert.ok(h.has('hud-death', 'is-on'));
  assert.equal(h.text('hud-death__name'), 'Marlow');
  assert.equal(h.text('hud-death__cause'), causeName('warden'));
  assert.ok(h.has('hud-death__head', 'is-on'));
  assert.equal(h.text('hud-death__hpnum'), '46');
  assert.equal(h.text('hud-death__spawnnum'), '4');
  h.frames(100);
  assert.equal(h.text('hud-death__spawnnum'), '2');
  assert.match(h.text('hud-death__next'), new RegExp(WEAPONS[DEFAULT_LOADOUT.primary].name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.equal(panels(), 1, 'dead: L opens the loadout panel');
  h.el('hud-death__loadout').fire('click');
  assert.equal(panels(), 2, 'and so does the button');
  assert.deepEqual(h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).at(-1)[1], { panel: 'loadout' });
  // A death with no killer names the cause and hides the health column.
  h.game.death = { killerId: 0, killerName: '', cause: 'fall', causeName: causeName('fall'), headshot: false, killerHp: 0, respawnAt: h.game.serverTime + RESPAWN_DELAY * 1000 };
  h.frames(1);
  assert.equal(h.text('hud-death__name'), causeName('fall'));
  assert.ok(h.has('hud-death__panel', 'is-world'));
  // Respawn.
  h.game.view.alive = true;
  h.game.death = null;
  h.frames(1);
  assert.ok(!h.has('hud-death', 'is-on'));
  // Before the round the key works for the living too.
  h.env.appState = 'preround';
  h.game.phase = PHASE.PREROUND;
  h.frames(1);
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.equal(panels(), 3);
  h.ok();
});

test('loadout hints follow the binding: an unbound loadout shows no key cap, and both lines still read', opts, () => {
  const h = harness();
  const preHint = () => h.dom.textOf(h.el('hud-pre__hint'));
  const preCap = () => h.el('hud-pre__hint').querySelectorAll('.hud-key')[0];
  const deathButton = () => h.dom.textOf(h.el('hud-death__loadout'));
  const deathCap = () => h.el('hud-death__loadout').querySelectorAll('.hud-key')[0];
  const phase = (p, state) => {
    h.env.appState = state;
    h.game.phase = p;
    h.frames(1);
  };
  const die = () => {
    h.game.view.alive = false;
    h.game.death = { killerId: 4, killerName: 'Marlow', cause: 'kr7', causeName: causeName('kr7'), headshot: false, killerHp: 80, respawnAt: h.game.serverTime + 3000 };
    h.frames(1);
    assert.ok(h.has('hud-death', 'is-on'));
  };
  const respawn = () => {
    h.game.view.alive = true;
    h.game.death = null;
    h.frames(1);
  };
  // No bindings to ask (previews, mocks): the default L.
  phase(PHASE.PREROUND, 'preround');
  assert.equal(preHint(), 'L Change loadout');
  phase(PHASE.LIVE, 'live');
  die();
  assert.equal(deathButton(), 'L Change loadout');
  respawn();
  // The player's own key.
  const keys = { loadout: 'K' };
  h.ctx.input.keyFor = (action) => keys[action] ?? '';
  phase(PHASE.PREROUND, 'preround');
  assert.equal(preHint(), 'K Change loadout');
  assert.ok(!preCap().classList.contains('is-unbound'));
  // × removed it: no cap, and the pre-round line says where the loadout still is. A change of the
  // bindings is picked up at once, not at the next phase.
  keys.loadout = '';
  h.emit(EV.SETTINGS_CHANGED, { key: 'bindings', value: {} });
  h.frames(1);
  assert.equal(preHint(), 'Change loadout from the pause menu');
  assert.ok(preCap().classList.contains('is-unbound'), 'no key cap');
  // The death card's line is a button: it reads "Change loadout" and still opens the panel.
  phase(PHASE.LIVE, 'live');
  die();
  assert.equal(deathButton(), 'Change loadout');
  assert.ok(deathCap().classList.contains('is-unbound'), 'no key cap');
  const opened = h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).length;
  h.el('hud-death__loadout').fire('click');
  assert.equal(h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).length, opened + 1);
  // Bound again: the cap is back on the next death.
  respawn();
  keys.loadout = 'K';
  die();
  assert.equal(deathButton(), 'K Change loadout');
  assert.ok(!deathCap().classList.contains('is-unbound'));
  h.ok();
});

test('chat: Enter opens all, Y opens team; Enter sends, Esc cancels, keys never reach core', opts, () => {
  const h = harness();
  const input = h.el('hud-chat__input');
  const sent = () => h.emitted.filter(([name]) => name === EV.UI_CHAT_SEND).map(([, p]) => p);
  const opens = () => h.emitted.filter(([name]) => name === EV.UI_CHAT_OPEN).map(([, p]) => p);
  h.emit(EV.INPUT_ACTION, { action: 'chat_team', down: true });
  assert.ok(h.has('hud-chat', 'is-open'));
  assert.deepEqual(opens().at(-1), { open: true, team: true });
  assert.equal(h.dom.document.activeElement, input);
  assert.equal(h.text('hud-chat__channel'), 'Team');
  input.value = '  two  on   the stairs ';
  const typed = input.fire('keydown', { key: 'a', code: 'KeyA' });
  assert.ok(typed.stopped && !typed.defaultPrevented, 'typing is stopped from bubbling but not cancelled');
  const enter = input.fire('keydown', { key: 'Enter', code: 'Enter' });
  assert.ok(enter.stopped && enter.defaultPrevented);
  assert.deepEqual(sent(), [{ text: 'two on the stairs', team: true }]);
  assert.deepEqual(opens().at(-1), { open: false, team: true });
  assert.ok(!h.has('hud-chat', 'is-open'));
  assert.equal(input.value, '');

  h.emit(EV.INPUT_ACTION, { action: 'chat_all', down: true });
  assert.deepEqual(opens().at(-1), { open: true, team: false });
  input.fire('keydown', { key: 'Tab', code: 'Tab' });
  assert.equal(h.text('hud-chat__channel'), 'Team', 'Tab switches channel');
  input.fire('keydown', { key: 'Tab', code: 'Tab' });
  input.value = 'never sent';
  const esc = input.fire('keydown', { key: 'Escape', code: 'Escape' });
  assert.ok(esc.stopped && esc.defaultPrevented);
  assert.equal(sent().length, 1);
  assert.ok(!h.has('hud-chat', 'is-open'));
  // A held Enter repeats into the field it just opened: that must not send or close anything.
  h.emit(EV.INPUT_ACTION, { action: 'chat_all', down: true });
  const repeat = input.fire('keydown', { key: 'Enter', code: 'Enter', repeat: true });
  assert.ok(repeat.defaultPrevented && h.has('hud-chat', 'is-open'));
  // Losing the pointer lock while typing cancels the field on the next frame.
  h.emit(EV.POINTER_LOCK, { locked: false });
  h.frames(1);
  assert.ok(!h.has('hud-chat', 'is-open'));

  h.emit(EV.CHAT, { from: 3, name: 'Reyes', text: 'Two pushing east stairs', teamOnly: true, relation: 'friendly' });
  h.emit(EV.CHAT, { from: 0, name: '', text: 'Brandt joined the match', teamOnly: false, relation: 'system' });
  const lines = h.el('hud-chat__log').querySelectorAll('.hud-chat__line').filter((n) => n.classList.contains('is-on'));
  assert.deepEqual(lines.map((n) => h.dom.textOf(n)), ['Brandt joined the match', 'Team Reyes Two pushing east stairs'], 'newest first in the reversed column');
  h.frames(700);
  assert.ok(lines.every((n) => n.classList.contains('is-faded')), 'history fades after a few seconds');
  h.emit(EV.INPUT_ACTION, { action: 'chat_all', down: true });
  h.frames(1);
  assert.ok(lines.every((n) => !n.classList.contains('is-faded')), 'and returns while the field is open');
  h.ok();
});

test('scoreboard: shown while Tab is held, teams by relationship, FFA as one table', opts, () => {
  const h = harness();
  assert.ok(!h.has('hud-board', 'is-on'));
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
  h.frames(1);
  assert.ok(h.has('hud-board', 'is-on'));
  const tables = h.el('hud-board').querySelectorAll('.hud-board__table');
  const names = (t) => t.querySelectorAll('.hud-board__row').filter((r) => !r.classList.contains('is-free')).map((r) => h.dom.textOf(h.dom.byClass(r, 'hud-board__name')));
  assert.deepEqual(names(tables[0]), ['Vasquez', 'Okafor', 'Reyes'], 'own team, by score');
  assert.deepEqual(names(tables[1]), ['Marlow', 'Lindqvist', 'Tanaka']);
  assert.equal(h.dom.textOf(h.dom.byClass(tables[0], 'hud-board__teamscore')), '12');
  assert.equal(h.dom.textOf(h.dom.byClass(tables[1], 'hud-board__teamscore')), '9');
  const self = tables[0].querySelectorAll('.hud-board__row').find((r) => r.classList.contains('is-self'));
  assert.equal(h.dom.textOf(self), '1 Vasquez Host 10 1 1 1000 31');
  assert.equal(h.text('hud-board__map'), mapDef.name);
  assert.equal(h.text('hud-board__room'), 'Room BRAVO');
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: false });
  h.frames(1);
  assert.ok(!h.has('hud-board', 'is-on'));
  // Hidden: no refresh work at all (once the rest of the HUD has settled).
  h.frames(60);
  const before = h.dom.total();
  h.game.scores[0].kills += 1;
  h.frames(30);
  assert.equal(h.dom.total(), before);

  h.game.ffa = true;
  h.game.match = { ...h.game.match, mode: 'ffa' };
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
  h.frames(1);
  assert.ok(h.has('hud-board', 'is-solo'));
  assert.deepEqual(names(tables[0]), ['Marlow', 'Vasquez', 'Lindqvist', 'Okafor', 'Tanaka', 'Reyes']);
  assert.ok(tables[1].classList.contains('is-hidden'));
  h.ok();
});

test('click to resume: derived from input mode and panel, asks for the pointer inside the click', opts, () => {
  const h = harness();
  const resume = h.el('hud-resume');
  assert.ok(!resume.classList.contains('is-on'));
  h.env.mode = 'ui';
  h.frames(1);
  assert.ok(resume.classList.contains('is-on'));
  h.env.panel = 'pause';
  h.frames(1);
  assert.ok(!resume.classList.contains('is-on'), 'a shell panel is up: not ours to prompt');
  h.env.panel = null;
  // Dead: the death card owns the screen (and its loadout button must take the click).
  h.game.view.alive = false;
  h.frames(1);
  assert.ok(!resume.classList.contains('is-on'), 'no prompt over the death card');
  assert.ok(h.el('hud-death__panel').classList.contains('is-unlocked'), 'the card itself says a click resumes');
  h.game.view.alive = true;
  h.frames(1);
  assert.ok(resume.classList.contains('is-on'), 'back on at the respawn');
  resume.fire('click');
  assert.equal(h.emitted.filter(([name]) => name === EV.UI_REQUEST_POINTER_LOCK).length, 1);
  // The match ends while the prompt is up: an invisible HUD must not keep a live button.
  h.env.appState = 'postmatch';
  h.frames(1);
  assert.ok(!resume.classList.contains('is-on'));
  h.ok();
});

test('scope: the body fades with getScopeOverlay(); only the vignette follows the sway', opts, () => {
  const h = harness();
  const scope = h.el('hud-scope');
  const body = h.el('hud-scope__body');
  const drift = scope.querySelectorAll('.hud-scope__drift');
  const reticle = h.el('hud-scope__reticle');
  assert.equal(body.style.opacity, '0');
  assert.equal(scope.style.opacity, '', 'the root has no opacity of its own');
  // The vignette drifts by the lens picture's FOV, not the world camera's.
  assert.equal(h.game.view.fov, 74);
  h.game.view.scopeFov = 9.4;
  h.game.scope = 0.5;
  h.frames(1);
  assert.equal(body.style.opacity, '0.5');
  assert.ok(scope.classList.contains('is-on'));
  assert.equal(scope.style.getPropertyValue('--hud-lens'), '328px');
  h.game.scope = 1;
  h.env.sway = { x: 0.001, y: -0.0005 };
  h.frames(1);
  const focal = 720 / 2 / Math.tan((9.4 * Math.PI) / 360);
  const q = (rad) => Math.round(-Math.tan(rad) * focal * 4) / 4;
  assert.equal(drift[0].style.transform, `translate3d(${q(0.001)}px,0,0)`);
  assert.equal(drift[1].style.transform, `translate3d(0,${q(-0.0005)}px,0)`);
  h.env.sway = { x: 0.5, y: -0.5 };
  h.frames(1);
  // 4% of 720 px, on the quarter-pixel grid the transform strings are cached on.
  const limit = Math.round(720 * 0.04 * 4) / 4;
  assert.equal(drift[0].style.transform, `translate3d(${-limit}px,0,0)`);
  assert.equal(drift[1].style.transform, `translate3d(0,${limit}px,0)`);
  for (const cls of ['hud-scope__veil', 'hud-scope__ring', 'hud-scope__lens']) assert.equal(h.el(cls).style.transform, '', `${cls} is fixed`);
  assert.equal(reticle.style.transform, '', 'the reticle never leaves the centre');
  assert.equal(h.el('hud-top').style.opacity, '0', 'header and compass step aside at full zoom');
  h.game.scope = 0;
  h.frames(1);
  assert.equal(h.el('hud-top').style.opacity, '1');
  h.ok();
});

test('scope: leaning rolls the reticle with the lens picture; a steady lean writes nothing', opts, () => {
  const h = harness();
  h.game.scope = 1;
  h.frames(190);
  const reticle = h.el('hud-scope__reticle');
  const base = reticle.style.transform;
  assert.ok(!/rotate/.test(base), `upright: no roll (${base})`);
  // The camera rolls leanRoll(lean) (positive raises the right side): the lens picture turns the
  // other way on screen, and the reticle turns with it, so its wires stay on the picture.
  h.game.view.lean = 1;
  h.frames(2);
  const right = reticle.style.transform;
  const deg = (s) => Number((s.match(/rotate\((-?[\d.]+)deg\)/) || [])[1]);
  assert.ok(Math.abs(deg(right) - (leanRoll(1) * 180) / Math.PI) < 0.06, `a right lean: ${right}`);
  assert.match(right, /translateX\(-50%\)/, 'still centred');
  h.game.view.lean = -1;
  h.frames(2);
  assert.ok(Math.abs(deg(reticle.style.transform) - (leanRoll(-1) * 180) / Math.PI) < 0.06, `a left lean: ${reticle.style.transform}`);
  const steady = { ...h.dom.writes };
  h.frames(300);
  assert.deepEqual(h.dom.writes, steady, 'a steady lean writes nothing');
  h.game.view.lean = 0;
  h.frames(2);
  assert.ok(!/rotate/.test(reticle.style.transform), `upright again: ${reticle.style.transform}`);
  h.ok();
});

test('scope: the surround veil follows its setting', opts, () => {
  const h = harness();
  const scope = h.el('hud-scope');
  assert.equal(scope.style.getPropertyValue('--hud-veil'), '0.55', 'the default when the setting is unset');
  h.values.scopeSurround = 0.3;
  h.emit(EV.SETTINGS_CHANGED, { key: 'scopeSurround', value: 0.3, prev: 0.55 });
  assert.equal(scope.style.getPropertyValue('--hud-veil'), '0.3');
  h.values.scopeSurround = 2;
  h.emit(EV.SETTINGS_CHANGED, { key: 'scopeSurround', value: 2, prev: 0.3 });
  assert.equal(scope.style.getPropertyValue('--hud-veil'), '0.8', 'clamped to the setting range');
  h.values.scopeSurround = null;
  h.emit(EV.SETTINGS_CHANGED, { key: 'scopeSurround', value: null, prev: 2 });
  assert.equal(scope.style.getPropertyValue('--hud-veil'), '0.55', 'null falls back to the default, like undefined');
  h.ok();
});

test('scope: a blink hides the swap from rifle to lens', opts, () => {
  const h = harness();
  const blink = h.el('hud-scope__blink');
  const at = (amount) => {
    h.game.scope = amount;
    h.frames(1);
    return blink.style.opacity;
  };
  assert.equal(at(0), '0');
  assert.equal(at(0.25), '0.45');
  assert.equal(at(0.5), '0.9');
  assert.equal(at(1), '0');
  h.ok();
});

test('scope: the zoom readout shows on scope-in and on every step, then fades', opts, () => {
  const h = harness();
  const zoom = h.el('hud-scope__zoom');
  const text = () => h.dom.textOf(zoom);
  assert.equal(zoom.style.opacity, '0');
  h.game.scope = 1;
  h.frames(1);
  assert.equal(text(), '8×');
  assert.equal(zoom.style.opacity, '1');
  h.frames(100);
  assert.equal(zoom.style.opacity, '0', 'faded after 1.2 s and 0.25 s');
  h.game.zoom = 6;
  h.frames(1);
  assert.equal(text(), '6×');
  assert.equal(zoom.style.opacity, '1', 'a zoom step re-arms it');
  h.frames(100);
  h.game.scope = 0;
  h.frames(1);
  h.game.zoom = 0;
  h.game.scope = 1;
  h.frames(1);
  assert.equal(zoom.style.opacity, '0', 'no zoom: nothing to read');
  h.ok();
});

test('minimap: redraws on movement, pings enemies for MINIMAP_FIRE_PING seconds, sleeps otherwise', opts, () => {
  const h = harness();
  h.frames(30);
  const canvas = () => h.dom.writes.canvas;
  let before = canvas();
  h.frames(30);
  assert.equal(canvas(), before, 'idle: no drawing');
  h.game.view.x += 1;
  h.frames(2);
  assert.ok(canvas() > before, 'the player moved');
  h.frames(5);
  before = canvas();
  // A teammate firing is not a ping; an enemy is, and it animates until it has faded.
  h.emit(EV.REMOTE_FIRE, { playerId: 2, ox: 3, oy: 1.5, oz: -4 });
  h.frames(5);
  assert.equal(canvas(), before);
  h.emit(EV.REMOTE_FIRE, { playerId: 4, ox: 10, oy: 1.5, oz: -7 });
  h.frames(5);
  assert.ok(canvas() > before);
  h.frames(Math.ceil((MINIMAP_FIRE_PING * 1000) / 16) + 10);
  before = canvas();
  h.frames(60);
  assert.equal(canvas(), before, 'the ping is gone and the dial is still again');
  assert.equal(h.text('hud-map__zone').length > 0, true);
  h.game.sweep = true;
  h.frames(3);
  assert.ok(h.has('hud-map', 'is-sweep') && canvas() > before, 'a sweep animates the dial');
  h.ok();
});

test('practice tally: only in an offline session; shots, the shots that hit, accuracy and headshots', opts, () => {
  const online = harness();
  online.emit(EV.LOCAL_FIRE, { local: true, weaponId: 'kr7' });
  online.frames(20);
  assert.ok(online.has('hud-practice', 'is-hidden'), 'not in a real match');
  const h = harness({ params: { offline: true } });
  assert.ok(!h.has('hud-practice', 'is-hidden'));
  const shot = () => h.emit(EV.LOCAL_FIRE, { local: true, weaponId: 'kr7' });
  const hit = (headshot = false) => h.emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: headshot ? 0 : 1, headshot, fatal: false, x: 0, y: 1, z: 0 });
  shot();
  hit(true);
  shot();
  shot();
  hit();
  hit(); // a second pellet of the same shot: still one shot that hit
  shot();
  h.frames(20);
  assert.equal(h.text('hud-practice__shots'), '4');
  assert.equal(h.text('hud-practice__hits'), '2');
  assert.equal(h.text('hud-practice__acc'), '50%');
  assert.equal(h.text('hud-practice__heads'), '1');
  h.ok();
});

test('practice tally: a knife hit never counts as a shot that hit, even right after a missed shot', opts, () => {
  const h = harness({ params: { offline: true } });
  h.emit(EV.LOCAL_FIRE, { local: true, weaponId: 'kr7' }); // a miss
  // The knife lands on a target: the answer, then its damage (the order the events arrive in).
  h.emit(EV.MELEE, { playerId: 1, local: true, hit: HIT_KIND.PLAYER, victimId: 2, kill: false, kind: MELEE_KIND.SLASH, surface: '', x: 0, y: 1.6, z: 0 });
  h.emit(EV.HIT_DEALT, { victimId: 2, damage: 55, zone: 1, headshot: false, fatal: false, x: 0, y: 1.6, z: 0 });
  // A remote player's knife (not ours) changes nothing either way; the next shot still counts.
  h.emit(EV.MELEE, { playerId: 3, local: false, hit: HIT_KIND.PLAYER, victimId: 2, kill: false, kind: MELEE_KIND.STAB, surface: '', x: 0, y: 1.6, z: 0 });
  h.emit(EV.LOCAL_FIRE, { local: true, weaponId: 'kr7' });
  h.emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: 1, headshot: false, fatal: false, x: 0, y: 1, z: 0 });
  // A knife hit that dealt no damage (a spawn-protected target): no HIT_DEALT follows, and the
  // next shot that lands must still count.
  h.emit(EV.MELEE, { playerId: 1, local: true, hit: HIT_KIND.PLAYER, victimId: 2, kill: false, kind: MELEE_KIND.SLASH, surface: '', x: 0, y: 1.6, z: 0 });
  h.emit(EV.LOCAL_FIRE, { local: true, weaponId: 'kr7' });
  h.emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: 1, headshot: false, fatal: false, x: 0, y: 1, z: 0 });
  h.frames(20);
  assert.equal(h.text('hud-practice__shots'), '3');
  assert.equal(h.text('hud-practice__hits'), '2', 'the knife hit is not the missed shot landing; a later shot that lands counts');
  assert.equal(h.text('hud-practice__acc'), '67%');
  h.ok();
});

test('practice: the header and the opening line say practice range, not a score race', opts, () => {
  const h = harness({ params: { offline: true } });
  h.frames(2);
  assert.equal(h.text('hud-score__limit'), 'Practice range');
  // No teams to race: the targets the player has dropped, and no opposing side at all.
  const own = h.el('hud-score').querySelector('.hud-score__side--own');
  assert.equal(h.dom.textOf(own.querySelector('.hud-score__label')), 'Targets down');
  assert.equal(h.dom.textOf(own.querySelector('.hud-score__num')), '10');
  assert.ok(h.has('hud-score', 'is-practice'));
  h.game.phase = PHASE.LIVE;
  h.emit(EV.MATCH_READY, {});
  h.frames(2);
  assert.match(h.text('hud-status'), /Practice range/);
  h.ok();
});

test('a flashbang fades the HUD out and back; ping and FPS follow their settings', opts, () => {
  const h = harness();
  const fade = h.el('hud-fade');
  assert.equal(fade.style.opacity || '1', '1');
  h.emit(EV.FLASHED, { intensity: 1, duration: 2 });
  h.frames(10);
  assert.ok(Number(fade.style.opacity) < 0.1, `opacity ${fade.style.opacity}`);
  h.frames(130);
  assert.equal(fade.style.opacity, '1');

  const stats = h.el('hud-net').querySelectorAll('.hud-net__stat');
  assert.ok(!stats[0].classList.contains('is-hidden') && stats[1].classList.contains('is-hidden'));
  assert.equal(h.dom.textOf(stats[0]), '31 ms');
  h.emit(EV.SETTINGS_CHANGED, { key: 'showFps', value: true, prev: false });
  h.emit(EV.SETTINGS_CHANGED, { key: 'showPing', value: false, prev: true });
  h.frames(1);
  assert.ok(stats[0].classList.contains('is-hidden') && !stats[1].classList.contains('is-hidden'));
  assert.equal(h.dom.textOf(stats[1]), '144 fps');
  h.ok();
});

test('survives a missing peer and a full match cycle without reporting an error', opts, () => {
  const h = harness();
  h.ctx.net = null;
  h.ctx.shell = null;
  h.ctx.viewmodel = null;
  h.ctx.input = null;
  h.game.scope = 1;
  h.frames(20);
  h.emit(EV.WORLD_UNLOADED, {});
  h.frames(5);
  h.emit(EV.WORLD_LOADED, { mapDef });
  h.frames(5);
  h.emit(EV.MATCH_END, { result: {}, outcome: 'victory' });
  h.env.appState = 'postmatch';
  h.frames(3);
  h.hud.onMatchEnd();
  h.env.appState = 'live';
  h.hud.onMatchStart(h.game.match, mapDef);
  h.frames(3);
  for (const name of Object.keys(h.commands)) assert.match(name, /^hud\./);
  assert.ok(Object.keys(h.commands).includes('hud.killfeed'));
  h.hud.dispose();
  assert.equal(h.layer.children.length, 0, 'dispose removes the root');
  h.emit(EV.KILL, kill());
  h.ok();
});

// ------------------------------------------------------------- accounts ---

test('progress toast: a tick shows label and 4/10 with the bar at 0.4; a second tick of the same id updates in place; a different id waits; done says Challenge complete; 2400 ms later it hides; steady state writes nothing', opts, () => {
  const h = harness();
  const shown = () => h.has('hud-ptoast', 'is-active');
  const tick = (id, label, progress, target, done = false) => h.emit(EV.CHALLENGE_TICK, { tick: { id, label, progress, target, done } });
  assert.equal(shown(), false);
  tick('d_kills', 'Get 10 kills', 4, 10);
  h.frames(1);
  assert.equal(shown(), true);
  assert.equal(h.text('hud-ptoast__label'), 'Get 10 kills');
  assert.equal(h.text('hud-ptoast__count'), '4/10');
  assert.equal(h.el('hud-ptoast__fill').style.transform, 'scaleX(0.4)');
  h.frames(60);
  tick('d_kills', 'Get 10 kills', 5, 10);
  h.frames(1);
  assert.equal(h.text('hud-ptoast__count'), '5/10', 'the same challenge updates in place');
  tick('d_heads', 'Get 8 headshot kills', 1, 8);
  h.frames(1);
  assert.equal(h.text('hud-ptoast__label'), 'Get 10 kills', 'another one waits its turn');
  h.frames(Math.ceil(2400 / 16) - 3);
  assert.equal(h.text('hud-ptoast__label'), 'Get 10 kills', 'the update re-armed the 2400 ms');
  h.frames(6);
  assert.equal(h.text('hud-ptoast__label'), 'Get 8 headshot kills', 'then the queued one shows');
  assert.equal(h.text('hud-ptoast__count'), '1/8');
  const sounds = () => h.emitted.filter(([name, p]) => name === EV.UI_SOUND && p.id === 'complete').length;
  tick('d_heads', 'Get 8 headshot kills', 8, 8, true);
  h.frames(1);
  assert.equal(h.text('hud-ptoast__title'), 'Challenge complete');
  assert.ok(h.has('hud-ptoast', 'is-done'));
  assert.equal(sounds(), 1, 'the complete chirp, once');
  h.frames(Math.ceil(2400 / 16) + 2);
  assert.equal(shown(), false, 'gone 2400 ms later');
  h.frames(30);
  const before = { ...h.dom.writes };
  h.frames(240);
  assert.deepEqual(h.dom.writes, before, 'a steady state writes nothing');
  // Hidden while the scoreboard is held.
  tick('w_kills', 'Get 150 kills', 97, 150);
  h.frames(1);
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
  h.frames(1);
  assert.ok(h.has('hud-ptoast', 'is-held'));
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: false });
  h.frames(1);
  assert.equal(h.has('hud-ptoast', 'is-held'), false);
  h.ok();
});

test('lean lock card: LEAN_LOCKED shows "Peek & fire is locked" with the guest line (no link element); an account profile shows the pause-menu line; a second event re-arms LEAN_LOCKED_MS (3500); no UI_OPEN_PANEL and no UI_REQUEST_POINTER_LOCK is emitted', opts, () => {
  assert.equal(LEAN_LOCKED_MS, 3500);
  const h = harness();
  const row = () => h.el('hud-hint--leanlocked');
  const on = () => row().classList.contains('is-active');
  h.game.getProfile = () => ({ kind: 'guest' });
  h.emit(EV.LEAN_LOCKED, {});
  h.frames(1);
  assert.equal(on(), true);
  assert.equal(h.dom.textOf(row()), 'Peek & fire is locked Sign in with Google for 30 days free');
  assert.equal(row().querySelectorAll('a').length, 0, 'a link cannot be clicked under pointer lock');
  assert.equal(h.el('hud-hint__unlock').tagName, 'SPAN');
  // Pressed again 3 s in: it stays another full LEAN_LOCKED_MS.
  h.frames(Math.round(3000 / 16));
  h.emit(EV.LEAN_LOCKED, {});
  h.frames(Math.round(3000 / 16));
  assert.equal(on(), true, 're-armed');
  h.frames(Math.round(700 / 16));
  assert.equal(on(), false, 'gone LEAN_LOCKED_MS after the last press');
  h.game.getProfile = () => ({ kind: 'account' });
  h.emit(EV.LEAN_LOCKED, {});
  h.frames(1);
  assert.equal(h.text('hud-hint__unlock'), 'Unlock it from the pause menu: invite friends, watch ads or support the game');
  const forbidden = h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL || name === EV.UI_REQUEST_POINTER_LOCK);
  assert.deepEqual(forbidden, [], 'the card never opens a panel or touches the pointer lock');
  h.ok();
});

test('lean lock card priority (I4): under the cook meter, above spawn protection, live phase only, never while dead', opts, () => {
  const h = harness();
  const active = () => h.el('hud-hints').querySelectorAll('.hud-hint').filter((n) => n.classList.contains('is-active')).map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
  const s = h.game.state;
  h.emit(EV.LEAN_LOCKED, {});
  h.frames(1);
  assert.deepEqual(active(), ['leanlocked']);
  s.spawnProt = 1;
  h.frames(1);
  assert.deepEqual(active(), ['leanlocked'], 'above spawn protection');
  s.equipPhase = EQUIP_PHASE.COOK;
  s.equipKind = EQUIP_KIND.LETHAL;
  s.cookTimer = 1;
  h.frames(1);
  assert.deepEqual(active(), ['cook'], 'the cook meter (a live grenade in hand) wins');
  s.equipPhase = EQUIP_PHASE.NONE;
  s.spawnProt = 0;
  h.game.view.alive = false;
  h.emit(EV.LEAN_LOCKED, {});
  h.frames(1);
  assert.deepEqual(active(), [], 'never while dead');
  h.game.view.alive = true;
  h.game.phase = PHASE.PREROUND;
  h.emit(EV.LEAN_LOCKED, {});
  h.frames(1);
  assert.deepEqual(active(), [], 'never outside the live phase');
  h.game.phase = PHASE.LIVE;
  h.ok();
});

// ------------------------------------------------------- HUD polish (ui-hud) ---

test('score header: the clock turns amber under 1:00 and red under 0:10, by the time it shows', opts, async () => {
  const { clockTone, CLOCK_TONE } = await import('../client/src/ui/hud/header.js');
  assert.equal(clockTone(600000), CLOCK_TONE.NORMAL);
  assert.equal(clockTone(60000), CLOCK_TONE.NORMAL, '1:00 is not under a minute');
  assert.equal(clockTone(59001), CLOCK_TONE.NORMAL, 'still shows 1:00 (rounded up)');
  assert.equal(clockTone(59000), CLOCK_TONE.WARN, '0:59');
  assert.equal(clockTone(10000), CLOCK_TONE.WARN, '0:10 is not under ten seconds');
  assert.equal(clockTone(9001), CLOCK_TONE.WARN, 'still shows 0:10');
  assert.equal(clockTone(9000), CLOCK_TONE.FINAL, '0:09');
  assert.equal(clockTone(1), CLOCK_TONE.FINAL);
  const h = harness();
  const tone = () => ['is-warn', 'is-final'].filter((c) => h.has('hud-score__clock', c)).join(',');
  assert.equal(tone(), '');
  h.game.timeLeft = 45000;
  h.frames(1);
  assert.equal(tone(), 'is-warn');
  h.game.timeLeft = 8000;
  h.frames(1);
  assert.equal(tone(), 'is-final');
  // Only a running clock in the live phase is coloured.
  h.game.phase = PHASE.PREROUND;
  h.frames(1);
  assert.equal(tone(), '');
  h.ok();
});

test('score header: the leading side gets the leader backing, a tie neither; FFA reads YOU against LEADER', opts, async () => {
  const { leaderOf } = await import('../client/src/ui/hud/header.js');
  assert.equal(leaderOf(12, 9), 1);
  assert.equal(leaderOf(3, 7), -1);
  assert.equal(leaderOf(5, 5), 0);
  assert.equal(leaderOf(0, 0), 0);
  const h = harness();
  const sides = () => h.el('hud-score').querySelectorAll('.hud-score__side').map((n) => n.classList.contains('is-leader'));
  assert.deepEqual(sides(), [true, false], '12 against 9: own side leads');
  h.game.match.teamScores = [9, 9];
  h.frames(1);
  assert.deepEqual(sides(), [false, false], 'a tie: no leader');
  h.game.match.teamScores = [9, 15];
  h.frames(1);
  assert.deepEqual(sides(), [false, true]);
  // Free-for-all: the best other player is the leader while they are ahead or level.
  const labels = () => h.el('hud-score').querySelectorAll('.hud-score__label').map((n) => h.dom.textOf(n));
  h.game.ffa = true;
  h.game.match = { ...h.game.match, mode: 'ffa', scoreLimit: 25 };
  h.frames(1);
  assert.deepEqual(labels(), ['You', 'Leader']);
  assert.deepEqual(sides(), [false, true]);
  // Ahead of everyone: the other box is the runner-up.
  h.game.scores.find((s) => s.id === 1).kills = 14;
  h.emit(EV.SCORE_CHANGED, {});
  h.frames(1);
  assert.deepEqual(labels(), ['You', 'Runner-up']);
  assert.deepEqual(sides(), [true, false]);
  h.ok();
});

test('compass: cardinal letters, intercardinals, and degree numbers only every 30 degrees', opts, async () => {
  const { compassLabel, MARK } = await import('../client/src/ui/hud/compass.js');
  const label = (d) => {
    const m = compassLabel(d);
    return m ? `${m.kind}:${m.text}` : '';
  };
  assert.equal(label(0), `${MARK.CARDINAL}:N`);
  assert.equal(label(90), `${MARK.CARDINAL}:E`);
  assert.equal(label(180), `${MARK.CARDINAL}:S`);
  assert.equal(label(270), `${MARK.CARDINAL}:W`);
  assert.equal(label(45), `${MARK.INTER}:NE`);
  assert.equal(label(315), `${MARK.INTER}:NW`);
  for (const d of [30, 60, 120, 150, 210, 240, 300, 330]) assert.equal(label(d), `${MARK.DEGREE}:${d}`, `${d}`);
  for (const d of [5, 15, 75, 105, 345, 355]) assert.equal(label(d), '', `${d}: no number`);
  // The tape wraps: -30 and 390 name the same bearings as 330 and 30.
  assert.equal(label(-30), `${MARK.DEGREE}:330`);
  assert.equal(label(390), `${MARK.DEGREE}:30`);
  assert.equal(label(360), `${MARK.CARDINAL}:N`);
});

test('vitals: the bar turns amber under 50 and red under 25, by the number shown', opts, async () => {
  const { healthTone, HEALTH_TONE } = await import('../client/src/ui/hud/vitals.js');
  assert.equal(healthTone(100), HEALTH_TONE.OK);
  assert.equal(healthTone(50), HEALTH_TONE.OK);
  assert.equal(healthTone(49.2), HEALTH_TONE.OK, 'shows 50');
  assert.equal(healthTone(49), HEALTH_TONE.HURT);
  assert.equal(healthTone(25), HEALTH_TONE.HURT);
  assert.equal(healthTone(24.5), HEALTH_TONE.HURT, 'shows 25');
  assert.equal(healthTone(24), HEALTH_TONE.LOW);
  assert.equal(healthTone(1), HEALTH_TONE.LOW);
  const h = harness();
  const tone = () => ['is-hurt', 'is-low'].filter((c) => h.has('hud-vitals', c)).join(',');
  assert.equal(tone(), '');
  h.game.view.health = 40;
  h.frames(1);
  assert.equal(tone(), 'is-hurt');
  h.game.view.health = 20;
  h.frames(1);
  assert.equal(tone(), 'is-low');
  h.game.view.health = 100;
  h.frames(1);
  assert.equal(tone(), '');
  h.ok();
});

test('vitals: a hit leaves a trail that holds 0.35 s, then drains to the new health', opts, () => {
  const h = harness();
  const ghost = () => Number(/scaleX\(([\d.]+)\)/.exec(h.el('hud-vitals__ghost').style.transform)[1]);
  h.game.view.health = 60;
  h.emit(EV.LOCAL_DAMAGED, { attackerId: 4, damage: 40, health: 60, cause: 'kr7', zone: 1, sx: 10, sy: 1.5, sz: 0 });
  h.frames(22); // 0.352 s
  assert.equal(ghost(), 1, 'held');
  h.frames(4); // 0.416 s
  assert.ok(ghost() < 1 && ghost() > 0.6, `draining: ${ghost()}`);
  h.frames(60);
  assert.equal(ghost(), 0.6, 'down to the health left');
  h.ok();
});

test('vitals: the regen shimmer runs while health climbs and stops when it settles', opts, () => {
  const h = harness();
  const regen = () => h.has('hud-vitals', 'is-regen');
  h.game.view.health = 50;
  h.frames(60);
  assert.ok(!regen(), 'a hit is not a heal');
  for (let i = 0; i < 10; i++) {
    h.game.view.health += 1;
    h.frames(3);
  }
  assert.ok(regen(), 'climbing');
  h.frames(40);
  assert.ok(!regen(), 'settled');
  const before = { ...h.dom.writes };
  h.frames(120);
  assert.deepEqual(h.dom.writes, before, 'a settled bar writes nothing');
  // A new life starts full: that is not a heal either.
  h.game.view.alive = false;
  h.frames(2);
  h.game.view.health = 100;
  h.game.view.alive = true;
  h.frames(1);
  assert.ok(!regen(), 'respawned');
  h.ok();
});

test('vitals: a hit stops the regen sheen on the next frame (review M1)', opts, () => {
  const h = harness();
  const regen = () => h.has('hud-vitals', 'is-regen');
  h.game.view.health = 50;
  h.frames(60);
  for (let i = 0; i < 5; i++) {
    h.game.view.health += 1;
    h.frames(2);
  }
  assert.ok(regen(), 'climbing');
  h.game.view.health = 30;
  h.emit(EV.LOCAL_DAMAGED, { attackerId: 4, damage: 25, health: 30, cause: 'kr7', zone: 1, sx: 10, sy: 1.5, sz: 0 });
  h.frames(1);
  assert.ok(!regen(), 'hit: no sheen over the new trail');
  h.ok();
});

test('weapon: the count turns amber under 30% of the magazine, red at 0 with a RELOAD key hint', opts, async () => {
  const { isLowAmmo } = await import('../client/src/ui/hud/weapon.js');
  assert.equal(isLowAmmo(9, 30), false, '30%');
  assert.equal(isLowAmmo(8, 30), true);
  assert.equal(isLowAmmo(1, 30), true);
  assert.equal(isLowAmmo(0, 30), false, 'empty is its own state');
  assert.equal(isLowAmmo(4, 12), false);
  assert.equal(isLowAmmo(3, 12), true);
  assert.equal(isLowAmmo(2, 5), false);
  assert.equal(isLowAmmo(1, 5), true);
  const h = harness();
  const s = h.game.state;
  const reloadOn = () => h.has('hud-weapon', 'is-reload');
  s.ammo[0] = 9;
  h.frames(1);
  assert.ok(!h.has('hud-weapon', 'is-low'));
  s.ammo[0] = 8;
  h.frames(1);
  assert.ok(h.has('hud-weapon', 'is-low') && !reloadOn());
  s.ammo[0] = 0;
  h.frames(1);
  assert.ok(h.has('hud-weapon', 'is-empty') && reloadOn(), 'empty with rounds in reserve: reload');
  assert.equal(h.dom.textOf(h.el('hud-weapon__reload')), 'R Reload');
  // Already reloading: no prompt to press the key (the centre line says RELOADING).
  s.reloadPhase = RELOAD.MAG;
  s.reloadTimer = 1;
  h.frames(1);
  assert.ok(h.has('hud-weapon', 'is-empty') && !reloadOn(), 'reloading: the prompt steps aside');
  s.reloadPhase = RELOAD.NONE;
  s.reloadTimer = 0;
  h.frames(1);
  assert.ok(reloadOn());
  // Switching away from the empty gun: the prompt steps aside, as the centre hint does (review M2).
  s.nextSlot = 1;
  h.frames(1);
  assert.ok(!reloadOn(), 'a switch has started');
  s.nextSlot = -1;
  s.switchTimer = 0.3;
  h.frames(1);
  assert.ok(!reloadOn(), 'the switch is still running');
  s.switchTimer = 0;
  h.frames(1);
  assert.ok(reloadOn(), 'back on the empty gun, idle');
  s.reserve[0] = 0;
  h.frames(1);
  assert.ok(h.has('hud-weapon', 'is-empty') && !reloadOn(), 'nothing to reload with');
  // The LOW AMMO hint under the crosshair agrees with the count's colour.
  s.reserve[0] = 90;
  s.ammo[0] = 8;
  h.frames(1);
  const hints = () => h.el('hud-hints').querySelectorAll('.hud-hint').filter((n) => n.classList.contains('is-active')).map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
  assert.deepEqual(hints(), ['low']);
  s.ammo[0] = 9;
  h.frames(1);
  assert.deepEqual(hints(), []);
  h.ok();
});

test('weapon: the magazine bar has a tick per round up to 12 rounds and is plain above', opts, async () => {
  const { gaugeCells } = await import('../client/src/ui/hud/weapon.js');
  assert.equal(gaugeCells(12), 12);
  assert.equal(gaugeCells(6), 6);
  assert.equal(gaugeCells(5), 5);
  assert.equal(gaugeCells(13), 1);
  assert.equal(gaugeCells(30), 1);
  assert.equal(gaugeCells(75), 1);
  const h = harness();
  const s = h.game.state;
  assert.ok(!h.has('hud-weapon__gauge', 'is-ticked'), 'a 30-round magazine: a plain bar');
  s.weapons[1] = 'judge';
  s.ammo[1] = 6;
  s.reserve[1] = 36;
  s.slot = 1;
  h.frames(1);
  assert.ok(h.has('hud-weapon__gauge', 'is-ticked'), 'six rounds: six ticks');
  assert.equal(h.el('hud-weapon__gauge').style.getPropertyValue('--hud-cell'), `${100 / 6}%`);
  s.ammo[1] = 3;
  h.frames(1);
  assert.equal(h.el('hud-weapon__gaugefill').style.transform, 'scaleX(0.5)');
  h.ok();
});

test('scoreboard: ping bars by level, and the MVP is the top score (kills break a tie)', opts, async () => {
  const { pingLevel, mvpOf } = await import('../client/src/ui/hud/scoreboard.js');
  assert.equal(pingLevel(-1), 0, 'a bot has no ping');
  assert.equal(pingLevel(0), 4);
  assert.equal(pingLevel(40), 4);
  assert.equal(pingLevel(41), 3);
  assert.equal(pingLevel(80), 3);
  assert.equal(pingLevel(81), 2);
  assert.equal(pingLevel(150), 2);
  assert.equal(pingLevel(151), 1);
  assert.equal(pingLevel(999), 1);
  assert.equal(mvpOf([{ id: 3, score: 300, kills: 3 }, { id: 7, score: 500, kills: 4 }, { id: 2, score: 100, kills: 1 }]), 7);
  assert.equal(mvpOf([{ id: 1, score: 500, kills: 5 }, { id: 2, score: 500, kills: 6 }]), 2, 'level on score: more kills');
  assert.equal(mvpOf([{ id: 1, score: 500, kills: 5 }, { id: 2, score: 500, kills: 5 }]), 1, 'level on both: the first listed');
  assert.equal(mvpOf([{ id: 1, score: 0, kills: 0 }, { id: 2, score: 0, kills: 0 }]), 0, 'nobody has scored: no MVP');
  assert.equal(mvpOf([]), 0);
  const h = harness();
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
  h.frames(1);
  const rows = h.el('hud-board').querySelectorAll('.hud-board__row').filter((r) => !r.classList.contains('is-free'));
  const mvps = rows.filter((r) => r.classList.contains('is-mvp')).map((r) => h.dom.textOf(h.dom.byClass(r, 'hud-board__name')));
  assert.deepEqual(mvps, ['Marlow'], 'one MVP, wherever their table is');
  const self = rows.find((r) => r.classList.contains('is-self'));
  assert.ok(h.dom.byClass(self, 'hud-board__bars').classList.contains('is-p4'), '31 ms: full bars');
  const bot = rows.find((r) => h.dom.textOf(h.dom.byClass(r, 'hud-board__name')) === 'Okafor');
  assert.ok(h.dom.byClass(bot, 'hud-board__bars').classList.contains('is-p0'), 'a bot: no bars');
  h.game.scores.find((s) => s.id === 1).ping = 120;
  h.frames(8);
  assert.ok(h.dom.byClass(self, 'hud-board__bars').classList.contains('is-p2'));
  h.ok();
});

test('death card: the respawn ring turns its right half, then its left, by transform only', opts, async () => {
  const { ringTurns } = await import('../client/src/ui/hud/deathCard.js');
  const out = [0, 0];
  assert.deepEqual(ringTurns(0, out), [-135, 45], 'empty: both arcs hidden behind their clips');
  assert.deepEqual(ringTurns(0.25, out), [-45, 45]);
  assert.deepEqual(ringTurns(0.5, out), [45, 45], 'half: the right arc is full');
  assert.deepEqual(ringTurns(0.75, out), [45, 135]);
  assert.deepEqual(ringTurns(1, out), [45, 225], 'full circle');
  assert.deepEqual(ringTurns(-0.2, out), [-135, 45], 'clamped');
  assert.deepEqual(ringTurns(1.3, out), [45, 225], 'clamped');
  const h = harness();
  const halves = () => h.el('hud-death').querySelectorAll('.hud-death__arc').map((n) => n.style.transform);
  h.game.view.alive = false;
  h.game.death = { killerId: 4, killerName: 'Marlow', cause: 'kr7', causeName: causeName('kr7'), headshot: false, killerHp: 40, respawnAt: h.game.serverTime + RESPAWN_DELAY * 1000 };
  h.frames(1); // the first frame is 16 ms into the countdown
  const deg = (t) => Number(/-?[\d.]+/.exec(t)[0]);
  assert.ok(Math.abs(deg(halves()[0]) + 135) <= 3 && halves()[1] === 'rotate(45deg)', `just died: an empty ring (${halves()})`);
  h.frames(Math.round((RESPAWN_DELAY * 1000) / 16 / 2));
  const [right, left] = halves();
  assert.ok(Math.abs(deg(right) - 45) <= 3 && Math.abs(deg(left) - 45) <= 3, `half way: ${right} ${left}`);
  const writes = h.dom.writes.style;
  h.frames(1);
  assert.ok(h.dom.writes.style - writes <= 1, 'one arc moves at a time: at most one style write a frame');
  h.ok();
});

/** The death-card helpers: a server-confirmed hit (EV.HIT) and a death to `killerId`. */
function dealtHarness() {
  const h = harness();
  const hit = (victimId, damage, { fatal = false, victimHp = 50, attackerLocal = true } = {}) =>
    h.emit(EV.HIT, { victimId, attackerId: attackerLocal ? 1 : 6, damage, zone: 1, x: 0, y: 0, z: 0, fatal, cause: 'kr7', victimHp, sx: 0, sy: 0, sz: 0, victimLocal: false, attackerLocal });
  const die = (killerId, killerName, killerHp = 40) => {
    h.game.view.alive = false;
    h.game.death = { killerId, killerName, cause: 'kr7', causeName: causeName('kr7'), headshot: false, killerHp, respawnAt: h.game.serverTime + RESPAWN_DELAY * 1000 };
    h.frames(1);
  };
  const respawn = () => {
    h.game.view.alive = true;
    h.game.death = null;
    h.emit(EV.LOCAL_SPAWNED, { x: 0, y: 0, z: 0, yaw: 0 });
    h.frames(1);
  };
  return { h, hit, die, respawn };
}

test('death card: the damage you dealt your killer this life', opts, () => {
  const { h, hit, die, respawn } = dealtHarness();
  hit(4, 30, { victimHp: 70 });
  hit(5, 80, { victimHp: 20 });
  hit(4, 25, { victimHp: 45 });
  hit(4, 40, { victimHp: 5, attackerLocal: false });
  die(4, 'Marlow');
  assert.equal(h.text('hud-death__dealtnum'), '55', 'only your hits on the killer count');
  // A new life starts the count again.
  respawn();
  die(4, 'Marlow');
  assert.equal(h.text('hud-death__dealtnum'), '0');
  h.ok();
});

test("death card: the killer's earlier life is not counted", opts, () => {
  const { h, hit, die } = dealtHarness();
  // You kill Marlow; he respawns and kills you before you touch him again.
  hit(4, 100, { fatal: true, victimHp: 0 });
  h.frames(10);
  h.emit(EV.PLAYER_SPAWNED, { playerId: 4, local: false, x: 0, y: 0, z: 0, yaw: 0, primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  h.frames(10);
  die(4, 'Marlow', 100);
  assert.equal(h.text('hud-death__dealtnum'), '0');
  h.ok();
});

test('death card: in a trade, the killing blow counts only the health they had left', opts, () => {
  const { h, hit, die } = dealtHarness();
  hit(4, 30, { victimHp: 70 });
  h.frames(5);
  hit(4, 150, { fatal: true, victimHp: 0 });
  die(4, 'Marlow', 0);
  assert.equal(h.text('hud-death__dealtnum'), '100', 'not 180');
  h.ok();
});

// Motion (review M4): the fake DOM's animate() counts plays and cancels per element, so the pulses
// that answer the owner's complaint are exercised, not just their classes.
test('motion: a point scored bumps the number and flashes the box once; a fresh frame or a drop plays nothing', opts, () => {
  const h = harness();
  const ownSide = () => h.el('hud-score').querySelectorAll('.hud-score__side')[0];
  const plays = () => {
    const side = ownSide();
    return [h.dom.byClass(side, 'hud-score__num').plays, h.dom.byClass(side, 'hud-score__flash').plays];
  };
  const before = plays();
  h.game.match.teamScores = [13, 9];
  h.frames(1);
  assert.deepEqual(plays().map((n, i) => n - before[i]), [1, 1], '12 -> 13: one bump, one flash');
  h.frames(30);
  assert.deepEqual(plays().map((n, i) => n - before[i]), [1, 1], 'and nothing more while it holds');
  const settled = plays();
  // A team switch is a fresh frame: the numbers change without a pop.
  h.game.room.players[0].team = TEAM.BRAVO;
  h.frames(1);
  assert.deepEqual(plays(), settled, 'team switch: no pop');
  h.game.room.players[0].team = TEAM.ALPHA;
  h.frames(1);
  // A score that goes down (a correction) does not pop either.
  h.game.match.teamScores = [10, 9];
  h.frames(1);
  assert.deepEqual(plays(), settled, 'a drop: no pop');
  h.ok();
});

test('motion: the coloured clock pulses once per second shown, the white one never', opts, () => {
  const h = harness();
  const ticks = () => h.el('hud-score__time').plays;
  const start = ticks();
  for (const left of [65000, 64500, 64000, 63000, 62000]) {
    h.game.timeLeft = left;
    h.frames(1);
  }
  assert.equal(ticks() - start, 0, 'over a minute: no pulse');
  for (const left of [59500, 59000, 58500, 58000, 57500, 57000, 56500]) {
    h.game.timeLeft = left;
    h.frames(1);
  }
  assert.equal(ticks() - start, 3, '0:59, 0:58, 0:57');
  h.ok();
});

test('motion: a kill plays the white flash; a plain hit stops it', opts, () => {
  const h = harness();
  const flash = h.el('hud-hit__flash');
  const dealt = (fatal) => h.emit(EV.HIT_DEALT, { victimId: 4, damage: 30, zone: 1, headshot: false, fatal, x: 0, y: 0, z: 0 });
  const p0 = flash.plays;
  dealt(true);
  assert.equal(flash.plays - p0, 1, 'kill: one flash');
  const c0 = flash.cancels;
  dealt(false);
  assert.equal(flash.plays - p0, 1, 'a plain hit does not flash');
  assert.ok(flash.cancels > c0, 'and stops a flash under way');
  h.ok();
});

test('motion: a banner grows its wings and a medal its rules, once each', opts, () => {
  const h = harness();
  const wings = () => h.el('hud-status').querySelectorAll('.hud-status__wing').map((n) => n.plays);
  const rules = () => h.el('hud-medal').querySelectorAll('.hud-medal__rule').map((n) => n.plays);
  const w0 = wings();
  h.emit(EV.ANNOUNCE, { code: ANNOUNCE.LEAD_TAKEN, team: 2, id: 0, relation: 'hostile' });
  assert.deepEqual(wings().map((n, i) => n - w0[i]), [1, 1]);
  const r0 = rules();
  h.emit(EV.MEDAL, { id: 'double_kill', name: 'Double kill' });
  h.frames(1);
  assert.deepEqual(rules().map((n, i) => n - r0[i]), [1, 1]);
  h.ok();
});

test('killfeed: a line holds for 6 s, then fades out', opts, () => {
  const h = harness();
  const row = () => h.el('hud-feed').querySelectorAll('.hud-feed__row')[0];
  h.emit(EV.KILL, kill());
  h.frames(368); // 5.888 s
  assert.ok(!row().classList.contains('is-free') && !row().classList.contains('is-leaving'), 'still up just short of 6 s');
  h.frames(8); // 6.016 s
  assert.ok(row().classList.contains('is-leaving'), 'fading at 6 s');
  h.frames(14);
  assert.ok(row().classList.contains('is-free'), 'gone once faded');
  h.ok();
});
