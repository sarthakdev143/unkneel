// ctx.hud end to end against a counting fake DOM and a mock ctx.game: the real
// createHud() is initialised and driven frame by frame, bus events are emitted
// with their contract payloads, and the tests read back what the HUD wrote.
// The headline check is the budget rule of CONTRACT 9.13: a steady state
// writes nothing to the DOM, and a change writes only what changed.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { PHASE, TEAM, TEAM_NAMES, MODE_NAMES, ANNOUNCE, RELOAD, EQUIP_PHASE, EQUIP_KIND, MINIMAP_FIRE_PING, RESPAWN_DELAY, SCORE, KNIFE_SLOT, HIT_KIND, MELEE_KIND, BOUNTY, PFLAG, MEDALS } from '../shared/constants.js';
import { WEAPONS, CAUSE_IDS, causeName, MELEE } from '../shared/weapons.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { resetForSpawn } from '../shared/playerState.js';
import { leanRoll } from '../shared/pose.js';
import { loadMap } from '../shared/maps/index.js';
import { createGlyph } from '../client/src/ui/hud/glyphs.js';
import { crosshairRingRadius, crosshairMarkPath } from '../shared/crosshair.js';
import { createMockGame } from '../client/dev/mockGame.js';
import { createFakeDom } from './support/fakeDom.js';
import { createPlainMockGame } from './support/plainMockGame.js';
import { SCOPE_SURROUND } from '../shared/scope.js';
import { hudSizeScale, HUD_TOUCH_MIN_SCALE } from '../shared/hudSize.js';
import { CONTROLS_LIVE_MS } from '../client/src/ui/hud/controlsCard.js';
import { PING_HIGH, PING_BAD, PING_SHOW_MS, PING_CLEAR_MS } from '../client/src/ui/hud/netstat.js';
import { createSessionKind } from '../client/src/core/sessionKind.js';
import { parseSheet, computed, rootVarsAt, sheetAt, rulesAt, textAt } from './support/cssCascade.js';

// Declaration pins that a real element's cascaded value can judge are driven through the harness
// element + cssCascade (the uishell-loading-screens pattern): the element must be built, in the
// right ancestors and state, for the value to read. What remains as a sheet pin is what no Node
// seam can judge: pseudo-element copy, @media and :root[data-input] rules (the cascade helper
// never matches those), layout/type censuses over every sheet, sheet-wide absences, import order,
// and the exhaustive pulse() call-site lint — each says so where it stands.
// index.js imports its style sheets; under Node they are empty modules.
const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const { createHud, hudScaleFor } = canStubCss ? await import('../client/src/ui/hud/index.js') : { createHud: null, hudScaleFor: null };
const mapDef = await loadMap('testrange');

/** Parsed rules of HUD sheets in load order (the cascade seam above). */
const hudSheetRules = (...names) => names.flatMap((name) => rulesAt(new URL(`../client/src/ui/hud/${name}`, import.meta.url)));

/** Ancestor chain (hud root first) of a fake-DOM node, as cssCascade nodes. */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) {
    chain.unshift({ tag: n.tagName, classes: (n._class || n.className || '').split(/\s+/).filter(Boolean) });
    if (n.classList?.contains('hud-root')) break;
  }
  return chain;
}

/** The cascaded value of `prop` on a harness element, from the real sheets. */
const cssOn = (rules, el, prop) => computed(rules, chainOf(el), prop);

test('the HUD keeps its drawn size in a laptop browser window and shrinks in smaller ones', opts, () => {
  assert.equal(hudScaleFor(1366, 768), 1);
  assert.equal(hudScaleFor(1366, 650), 1, 'a 1366 x 768 screen minus the browser chrome');
  assert.equal(hudScaleFor(1500, 900), 1);
  assert.ok(Math.abs(hudScaleFor(1920, 1080) - 1.2) < 1e-9, 'grows above the design size');
  const small = hudScaleFor(800, 450);
  assert.ok(small > 0.74 && small < 0.76, `an 800 x 450 window: ${small}`);
  assert.equal(hudScaleFor(560, 315), 0.55, 'never below the floor');
  assert.equal(hudScaleFor(7680, 4320), 2.4, 'nor above the ceiling');
  // The touch floor (coarse pointer, measure() in ui/hud/index.js): a landscape phone's small
  // height holds ~0.8 instead of 0.55, so labels are not 7-8 px; desktop keeps 0.55 above.
  assert.equal(hudScaleFor(560, 315, 0.8), 0.8, 'a raised floor holds on a tiny canvas');
  assert.equal(hudScaleFor(800, 450, 0.8), 0.8, 'and where the window alone would give 0.75');
  assert.equal(hudScaleFor(1366, 768, 0.8), 1, 'a full-size canvas is untouched by the floor');
});

function harness({ params = {}, settings = {} } = {}) {
  const dom = createFakeDom();
  globalThis.document = dom.document;
  globalThis.getComputedStyle = dom.getComputedStyle;
  /** Window key listeners; `api.key(code)` dispatches to them (F8, the aim feel's old dev key, must find none). */
  const keyListeners = new Set();
  globalThis.window = {
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    addEventListener: (type, fn) => type === 'keydown' && keyListeners.add(fn),
    removeEventListener: (type, fn) => type === 'keydown' && keyListeners.delete(fn),
  };
  const events = createEventBus();
  const errors = [];
  const commands = {};
  const emitted = [];
  for (const name of [EV.UI_CHAT_OPEN, EV.UI_CHAT_SEND, EV.UI_OPEN_PANEL, EV.UI_REQUEST_POINTER_LOCK, EV.UI_SOUND, EV.UI_SET_SETTING]) events.on(name, (p) => emitted.push([name, { ...p }]));
  const game = createPlainMockGame();
  const layer = dom.document.createElement('div');
  const values = { showPing: true, showFps: false, fov: 90, ...settings };
  const env = { appState: 'live', mode: 'game', panel: null, sway: null };
  // core's part: a UI_SET_SETTING is set and announced (CONTRACT 9.1).
  events.on(EV.UI_SET_SETTING, (p) => ctx.settings.set(p.key, p.value));
  const ctx = {
    events,
    game,
    mapDef,
    params,
    session: createSessionKind(params),
    debug: { frame: { now: 10000, dt: 0.016, time: 10 }, reportError: (source, err) => errors.push(`${source}: ${err && err.stack ? err.stack : err}`), registerCommand: (name, fn) => (commands[name] = fn), stats: () => ({ fps: 144 }) },
    dom: { hud: layer, canvas: { clientWidth: 1280, clientHeight: 720 } },
    app: { getState: () => env.appState },
    input: { getMode: () => env.mode, isPointerLocked: () => true },
    settings: {
      get: (key) => values[key],
      set(key, value) {
        const prev = values[key];
        values[key] = value;
        events.emit(EV.SETTINGS_CHANGED, { key, value, prev });
      },
    },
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
    /** A keydown on the window: returns the event (defaultPrevented says whether it was taken). */
    key(code, extra = {}) {
      const e = { code, repeat: false, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...extra };
      for (const fn of keyListeners) fn(e);
      return e;
    },
    keyListeners,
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

test('Graveyard mounts its wave HUD after playing Classic in the same page', opts, async () => {
  const h = harness();
  await import('../client/src/ui/hud/revive.js');
  h.hud.onMatchEnd();
  assert.equal(h.el('hud-zombies'), null, 'Classic does not mount Graveyard UI');

  h.game.match = { ...h.game.match, mode: 'zombies', mapId: 'graveyard' };
  h.game.getZombiesState = () => ({
    waveInfo: { wave: 1, remaining: 8, bossHp: 0, bossMaxHp: 0 },
    survivors: [{ id: 1, scrap: 150 }],
  });
  h.emit(EV.MATCH_INCOMING, { match: h.game.match });
  h.hud.onMatchStart(h.game.match);
  h.frames();
  await import('../client/src/ui/hud/zombies.js');
  h.frames();
  assert.ok(h.el('hud-zombies')?.classList.contains('is-on'));
  assert.equal(h.text('hud-zombies__wave'), 'WAVE 01 · 8 REMAINING');
  assert.equal(h.text('hud-zombies__scrap-value'), '150');
  assert.equal(h.text('hud-score__limit'), 'Survive the horde');
  h.game.match = { ...h.game.match, mode: 'tdm', scoreLimit: 50 };
  h.game.getZombiesState = () => null;
  h.hud.onMatchStart(h.game.match);
  h.frames();
  assert.equal(h.text('hud-score__limit'), 'First to 50 kills');
  assert.ok(!h.has('hud-zombies', 'is-on'), 'the wave HUD clears for Classic');
  h.ok();
  h.hud.dispose();
});

test('the nearby vendor prompt follows the Interact binding and input device', opts, async () => {
  const h = harness();
  await import('../client/src/ui/hud/revive.js');
  h.game.match = { ...h.game.match, mode: 'zombies', mapId: 'graveyard' };
  h.game.getZombiesState = () => ({ waveInfo: { wave: 1, remaining: 10 }, survivors: [] });
  Object.assign(h.game.getLocalState(), { x: 7.5, y: 0, z: 10.5 });
  let key = 'K';
  let device = 'kbm';
  h.ctx.input.keyFor = (action) => action === 'interact' ? key : '';
  h.ctx.input.getDevice = () => device;
  h.emit(EV.MATCH_INCOMING, { match: h.game.match });
  h.hud.onMatchStart(h.game.match);
  h.frames();
  await import('../client/src/ui/hud/zombies.js');
  h.frames(2);
  assert.ok(h.has('hud-zombies__hint', 'is-on'));
  assert.equal(h.text('hud-zombies__hint'), 'K — VENDING');
  key = '';
  h.frames();
  assert.equal(h.text('hud-zombies__hint'), 'VENDING', 'unbound keyboard does not claim a key');
  key = 'K';
  device = 'touch';
  h.frames();
  assert.equal(h.text('hud-zombies__hint'), 'VENDING', 'touch does not show a keyboard key');
  h.ok();
  h.hud.dispose();
});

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
  assert.equal(h.dom.textOf(h.el('hud-weapon__cards').querySelectorAll('.hud-weapon__cardmag')[0]), String(WEAPONS[DEFAULT_LOADOUT.primary].magSize - 1));
  const again = h.dom.total();
  h.frames(30);
  assert.equal(h.dom.total(), again);
  h.ok();
});

test('weapon selector: three cards carry name, fire mode, magazine, reserve and equipment', opts, () => {
  const h = harness();
  const primary = WEAPONS[DEFAULT_LOADOUT.primary];
  const secondary = WEAPONS[DEFAULT_LOADOUT.secondary];
  const cards = () => h.el('hud-weapon__cards').querySelectorAll('.hud-weapon__card');
  const cardText = (slot, cls) => h.dom.textOf(cards()[slot].querySelectorAll(`.${cls}`)[0]);
  assert.equal(cardText(0, 'hud-weapon__cardname'), primary.name);
  assert.equal(cardText(0, 'hud-weapon__mode'), primary.fireModeLabel);
  assert.equal(cardText(0, 'hud-weapon__cardmag'), String(primary.magSize));
  assert.equal(cardText(0, 'hud-weapon__cardres'), String(primary.reserve));
  // The cards list both weapons and the knife, always visible, and light the one in hand.
  const names = cards().map((c) => h.dom.textOf(c.querySelectorAll('.hud-weapon__cardname')[0]));
  assert.deepEqual(names, [primary.name, secondary.name, MELEE.name], 'three cards: primary, sidearm, knife');
  const lit = () => cards().map((n) => n.classList.contains('is-active'));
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
  assert.ok(cards()[0].querySelectorAll('.hud-weapon__cardres')[0].classList.contains('is-empty'), 'the primary card: its reserve is spent');
  h.game.state.slot = 1;
  h.frames(1);
  assert.equal(cardText(1, 'hud-weapon__cardname'), secondary.name);
  assert.deepEqual(lit(), [false, true, false]);
  assert.equal(cardText(1, 'hud-weapon__cardmag'), String(secondary.magSize));
  h.ok();
});

test('with the knife out the HUD runs 120 frames without an error and shows no ammo', opts, () => {
  const h = harness();
  const s = h.game.state;
  const primary = WEAPONS[DEFAULT_LOADOUT.primary];
  const secondary = WEAPONS[DEFAULT_LOADOUT.secondary];
  const hints = () => h.root.querySelectorAll('.hud-hint').filter((n) => n.classList.contains('is-active')).map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
  // A low magazine on the primary: the knife must not inherit its warnings.
  s.ammo[0] = 2;
  h.frames(2);
  assert.deepEqual(hints(), ['low']);
  const cards = () => h.el('hud-weapon__cards').querySelectorAll('.hud-weapon__card');
  const cardText = (slot, cls) => h.dom.textOf(cards()[slot].querySelectorAll(`.${cls}`)[0]);
  s.slot = KNIFE_SLOT;
  h.frames(1);
  assert.equal(cardText(2, 'hud-weapon__cardmag'), '', 'the predicted state decides, even on a frame whose view still names the gun');
  h.game.view.weaponId = 'knife';
  h.frames(2);
  assert.equal(h.has('hud-weapon', 'is-hidden'), false, 'the cluster stays: both guns and the grenades are still carried');
  assert.equal(cardText(2, 'hud-weapon__cardmag'), '', 'the knife card has no magazine count');
  assert.equal(cardText(2, 'hud-weapon__cardres'), '', 'the knife card has no reserve count');
  assert.ok(!h.has('hud-weapon', 'is-low') && !h.has('hud-weapon', 'is-empty'), 'no magazine warning');
  assert.deepEqual(hints(), [], 'no ammo hint');
  const names = cards().map((c) => h.dom.textOf(c.querySelectorAll('.hud-weapon__cardname')[0]));
  assert.deepEqual(names, [primary.name, secondary.name, MELEE.name], 'the cards still list both guns, then the knife');
  const lit = cards().map((n) => n.classList.contains('is-active'));
  assert.deepEqual(lit, [false, false, true], 'the knife card is the lit one');
  const keys = cards().map((c) => h.dom.textOf(c.querySelectorAll('.hud-weapon__cardkey')[0]));
  assert.equal(keys[2], '3');
  assert.equal(cardText(2, 'hud-weapon__cardname'), MELEE.name, 'the lit card names the knife');
  assert.equal(cardText(2, 'hud-weapon__mode'), '', 'no fire mode tag');
  const d = (node) => node.firstChild.getAttribute('d');
  const knifeD = d(createGlyph('knife'));
  assert.equal(d(cards()[2].querySelectorAll('.hud-weapon__cardglyph')[0]), knifeD, 'the knife card draws the knife');
  const counts = h.el('hud-weapon__kit').querySelectorAll('.hud-equip__count').map((n) => h.dom.textOf(n));
  assert.deepEqual(counts, [String(s.lethalCount), String(s.tacticalCount)]);
  // Steady with the knife out: nothing is rewritten.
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
  assert.equal(cardText(0, 'hud-weapon__cardmag'), '2');
  assert.equal(cardText(0, 'hud-weapon__cardres'), String(s.reserve[0]));
  assert.deepEqual(hints(), ['low']);
  h.ok();
});

test('inventory and grenade keys follow the bindings; an unbound action shows no key cap, its place kept', opts, () => {
  const h = harness();
  const keyCaps = () => [...h.el('hud-weapon__cards').querySelectorAll('.hud-weapon__cardkey'), ...h.el('hud-weapon__kit').querySelectorAll('.hud-key')];
  const read = () => keyCaps().map((n) => (n.classList.contains('is-unbound') ? `(${h.dom.textOf(n)})` : h.dom.textOf(n)));
  // Without bindings to ask (previews, mocks) the default keys are shown.
  assert.deepEqual(read(), ['1', '2', '3', 'G', 'F']);
  // The player's own keys; × removed weapon3 and the lethal: no cap, and no default key in their place.
  const keys = { weapon1: 'Q', weapon2: 'E', weapon3: '', lethal: '', tactical: 'Mouse 4' };
  h.ctx.input.keyFor = (action) => keys[action] ?? '';
  h.frames(1);
  assert.deepEqual(read(), ['Q', 'E', '()', '()', 'Mouse 4']);
  // The row keeps its shape: the cap is still there (hidden), so the glyphs of the three rows line up.
  assert.equal(h.el('hud-weapon__cards').querySelectorAll('.hud-weapon__card')[2].children.length, h.el('hud-weapon__cards').querySelectorAll('.hud-weapon__card')[0].children.length);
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

test('weapon selector: clicking a card equips its slot through input.setDesiredSlot (the weapon1/2/3 path)', opts, () => {
  const h = harness();
  const chosen = [];
  h.ctx.input.setDesiredSlot = (slot) => chosen.push(slot);
  const cards = h.el('hud-weapon__cards').querySelectorAll('.hud-weapon__card');
  assert.equal(cards.length, 3, 'primary, secondary and the knife');
  assert.deepEqual(cards.map((c) => c.getAttribute('data-slot')), ['0', '1', '2'], 'each card names its slot');
  assert.deepEqual(cards.map((c) => c.tagName), ['BUTTON', 'BUTTON', 'BUTTON'], 'the cards are buttons a free cursor can press');
  for (const card of cards) card.fire('click');
  assert.deepEqual(chosen, [0, 1, KNIFE_SLOT], 'each click equips that card\u2019s slot, knife included');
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

test('the dev mock game lens seams: the lens holds off and the view FOV pins for a reference frame, then both release', opts, () => {
  const events = createEventBus();
  const ctx = { events, mapDef, world: null, settings: { get: () => 90 } };
  const game = createMockGame(ctx);
  game.update(0.016, {});
  const hip = game.getLocalView().fov;
  assert.equal(game.dev.lens, true, 'the lens is armed by default');
  game.dev.setLens(false);
  assert.equal(game.dev.lens, false, 'setLens(false) holds the preview off the lens');
  game.dev.setFovPin(9);
  game.update(0.016, {});
  assert.equal(game.getLocalView().fov, 9, 'the pinned FOV is the view the camera draws');
  game.dev.setLens(true);
  game.dev.setFovPin(null);
  game.update(0.016, {});
  assert.equal(game.dev.lens, true);
  assert.equal(game.getLocalView().fov, hip, 'releasing the pin restores the computed view FOV');
  game.dev.setFovPin(NaN);
  game.update(0.016, {});
  assert.equal(game.getLocalView().fov, hip, 'a pin that is not a FOV pins nothing');
});

test('health: numeral, low state, and hidden while dead', opts, () => {
  const h = harness();
  assert.equal(h.text('hud-vitals__num'), '100');
  assert.equal(h.text('hud-vitals__name'), 'Vasquez');
  assert.equal(h.text('hud-vitals__team'), 'CROWN');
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
  assert.deepEqual(labels(), [TEAM_NAMES[TEAM.ALPHA], TEAM_NAMES[TEAM.BRAVO]]);
  assert.deepEqual(nums(), ['12', '9']);
  assert.equal(h.text('hud-score__time'), '7:12');
  assert.equal(h.text('hud-score__limit'), 'First to 50 kills');
  // The local player on UNBOWED (Bravo): their team still reads on the left.
  h.game.room.players[0].team = TEAM.BRAVO;
  h.frames(1);
  assert.deepEqual(labels(), [TEAM_NAMES[TEAM.BRAVO], TEAM_NAMES[TEAM.ALPHA]]);
  assert.deepEqual(nums(), ['9', '12']);
  // Deathmatch: the local player's kills against the best other player - the kills are the score.
  h.game.ffa = true;
  h.game.match = { ...h.game.match, mode: 'ffa', scoreLimit: 25 };
  h.frames(1);
  assert.deepEqual(labels(), ['You', 'Marlow']);
  assert.deepEqual(nums(), [String(h.game.getScore(1).kills), String(h.game.getScore(4).kills)],
    'the header counts the kills');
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

test('.bl-xhair never declares its scale units: the owner sets them, and every use has a fallback', opts, () => {
  // Behavioural (DS339): the crosshair element the HUD built takes its units from the HUD sheet
  // even with components.css cascaded after it — a declaration there would override and read here.
  const h = harness();
  const cross = h.el('hud-cross');
  assert.ok(cross, 'the crosshair element is built');
  const components = rulesAt(new URL('../client/src/ui/styles/components.css', import.meta.url));
  const rules = [...hudSheetRules('hudCombat.css'), ...components];
  assert.equal(cssOn(rules, cross, '--xh-px'), 'var(--hud-px0)', 'components.css loads after the HUD sheet and must not override the owner-set --xh-px');
  assert.equal(cssOn(rules, cross, '--xh-line'), 'var(--hud-line)', 'nor --xh-line');
  // Every use in components.css carries its fallback (a declaration-shape truth the cascade
  // cannot judge: an unset unit would otherwise compute to nothing). Read off the parsed decls.
  const uses = components.flatMap((r) => [...r.decls.values()].flatMap((d) => d.value.match(/var\(--xh-(px|line)[^)]*\)/g) || []));
  assert.ok(uses.length >= 5, `uses: ${uses.join(', ')}`);
  for (const use of uses) assert.match(use, /^var\(--xh-(px, 1px|line, 2px)\)$/, use);
  h.ok();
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

test('an absorbed hit draws its own shield-grey marker and shows no numeral', opts, () => {
  const h = harness();
  const hit = h.el('hud-hit');
  const kinds = () => ['is-head', 'is-kill', 'is-killhead', 'is-absorbed'].filter((c) => hit.classList.contains(c)).join(',');
  h.emit(EV.HIT_DEALT, { victimId: 4, damage: 0, zone: 1, headshot: false, fatal: false, absorbed: true, x: 0, y: 0, z: 0 });
  assert.equal(kinds(), 'is-absorbed');
  assert.equal(h.text('hud-hitdmg__num'), '', 'an absorbed hit shows no +0 numeral');
  // A normal hit clears the absorbed state; the numeral lane still works.
  h.emit(EV.HIT_DEALT, { victimId: 4, damage: 30, zone: 1, headshot: false, fatal: false, absorbed: false, x: 0, y: 0, z: 0 });
  assert.equal(kinds(), '');
  assert.equal(h.text('hud-hitdmg__num'), '30');
  h.ok();
});

test('a mitigated hit (dealt below nominal) draws the weaker marker; headshot and kill still win', opts, () => {
  const h = harness();
  const hit = h.el('hud-hit');
  const dmg = h.el('hud-hitdmg');
  const kinds = () => ['is-head', 'is-kill', 'is-killhead', 'is-absorbed', 'is-mitigated'].filter((c) => hit.classList.contains(c)).join(',');
  const dealt = (damage, nominal, headshot = false, fatal = false) =>
    h.emit(EV.HIT_DEALT, { victimId: 4, damage, nominal, zone: headshot ? 0 : 1, headshot, fatal, x: 0, y: 0, z: 0 });
  dealt(30, 30);
  assert.equal(kinds(), '', 'dealt equals nominal: the standard marker');
  dealt(12, 30);
  assert.equal(kinds(), 'is-mitigated', 'dealt below nominal (through cover): the mitigated variant');
  assert.ok(dmg.classList.contains('is-mitigated'), 'the numeral carries the mitigated kind too');
  assert.equal(h.text('hud-hitdmg__num'), '12', 'the numeral still shows the dealt damage');
  dealt(30, 30);
  assert.equal(kinds(), '', 'a full hit clears the mitigated state');
  dealt(18, 45, true);
  assert.equal(kinds(), 'is-head', 'a mitigated headshot keeps the stronger headshot marker');
  dealt(18, 45, false, true);
  assert.equal(kinds(), 'is-kill', 'a mitigated kill keeps the kill marker');
  dealt(27, 45, true, true);
  assert.equal(kinds(), 'is-killhead', 'a mitigated kill-headshot keeps the strongest marker');
  h.ok();
});

test('damage numbers: the numeral shows the dealt damage, coloured by hit kind', opts, () => {
  const h = harness();
  const el = h.el('hud-hitdmg');
  assert.ok(el, 'the numeral element exists');
  const kind = () => ['is-head', 'is-kill', 'is-killhead'].filter((c) => el.classList.contains(c)).join(',');
  const dealt = (damage, headshot, fatal) => h.emit(EV.HIT_DEALT, { victimId: 4, damage, zone: headshot ? 0 : 1, headshot, fatal, x: 0, y: 0, z: 0 });
  dealt(30, false, false);
  assert.equal(h.text('hud-hitdmg__num'), '30');
  assert.equal(kind(), '');
  dealt(45.4, true, false);
  assert.equal(h.text('hud-hitdmg__num'), '45', 'rounded like the score popups');
  assert.equal(kind(), 'is-head');
  dealt(100, false, true);
  assert.equal(h.text('hud-hitdmg__num'), '100');
  assert.equal(kind(), 'is-kill');
  dealt(0, false, false);
  assert.equal(h.text('hud-hitdmg__num'), '100', 'a zero-damage notice does not overwrite the numeral');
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
  assert.equal(h.dom.byClass(rows()[0], 'hud-feed__box').classList.contains('is-own'), false, 'no own-line plate: your name in full ink says it');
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


const cardOn = (h) => h.has('hud-rcard', 'is-on');



test('status (firstmin-1): WAITING FOR PLAYERS is one short line (it was clipped), and never in a guided match, where nobody else is loading', opts, () => {
  const h = harness();
  h.env.appState = 'preround';
  h.game.phase = PHASE.LOADING;
  h.game.timeLeft = 0;
  h.frames(2);
  assert.equal(h.text('hud-status__title'), 'Waiting for players');
  assert.ok(h.has('hud-status', 'is-plain'), 'its title alone, no second half');
  const g = harness();
  g.game.match.guided = true;
  g.env.appState = 'preround';
  g.game.phase = PHASE.LOADING;
  g.game.timeLeft = 0;
  g.frames(2);
  assert.equal(g.has('hud-status', 'is-on'), false, 'a guided first match: no waiting line');
  h.ok();
  g.ok();
});

// (The Rise start-card tests went with the mode, protocol 31.)



// firstrun-1: a death with no one else behind it (one's own frag, a fall) read "dropped Operator-4287";
// it reads the player's name, then the cause, as a shooter's feed does.
/** The row's parts as a player reads them, left to right: the shown names and the glyph, the words. */
function feedParts(h, row) {
  const box = h.dom.byClass(row, 'hud-feed__box');
  const out = [];
  for (const n of box.children) {
    const cls = n.classList;
    if (cls.contains('hud-feed__name') && !cls.contains('is-hidden') && h.dom.textOf(n)) out.push(h.dom.textOf(n));
    else if (cls.contains('hud-feed__glyph')) out.push('<glyph>');
    else if (cls.contains('hud-feed__verb') && h.dom.textOf(n)) out.push(`"${h.dom.textOf(n)}"`);
  }
  return out;
}

test("killfeed: a death by one's own hand or by the world reads the name, then the cause", opts, () => {
  const h = harness();
  const rows = () => h.el('hud-feed').querySelectorAll('.hud-feed__row').filter((r) => !r.classList.contains('is-free'));
  h.emit(EV.KILL, kill({ cause: 'frag', killerId: 2, killerName: 'Okafor', killerRelation: 'friendly' }));
  h.frames(1);
  assert.deepEqual(feedParts(h, rows().at(-1)), ['Okafor', '<glyph>'], 'own frag: the name, then the frag');
  const name = rows().at(-1).querySelectorAll('.hud-feed__name')[0];
  assert.ok(name.classList.contains('is-friendly'), 'in the colour of the one who died');
  h.emit(EV.KILL, kill({ cause: 'fall', killerId: 0, killerName: '' }));
  h.frames(1);
  assert.deepEqual(feedParts(h, rows().at(-1)), ['Okafor', '<glyph>'], 'a fall: the name, then the fall');
  h.emit(EV.KILL, kill({ cause: 'frag', killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimId: 1, victimName: 'Vasquez', victimRelation: 'self', headshot: true }));
  h.frames(1);
  const box = h.dom.byClass(rows().at(-1), 'hud-feed__box');
  assert.deepEqual(feedParts(h, rows().at(-1)), ['Vasquez', '<glyph>']);
  assert.equal(box.classList.contains('is-mine'), false, 'your own death is no kill of yours');
  assert.equal(h.dom.byClass(rows().at(-1), 'hud-feed__head').classList.contains('is-on'), false);
  // An ordinary kill after them: killer, glyph, victim again.
  h.emit(EV.KILL, kill({}));
  h.frames(1);
  assert.deepEqual(feedParts(h, rows().at(-1)), ['Marlow', '<glyph>', 'Okafor']);
  h.ok();
});



test('score popups stack: the flurry total on top, then "+100 ELIMINATED NAME", then its "+25 HEADSHOT" under it', opts, () => {
  const h = harness();
  h.emit(EV.KILL, kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimName: 'Okafor', victimRelation: 'hostile', headshot: true }));
  // as the game sends a headshot kill (serverEvents): its bonus first, so the kill's line lands over it
  h.emit(EV.SCORE_POPUP, { points: SCORE.HEADSHOT, label: 'HEADSHOT', medals: [] });
  h.emit(EV.SCORE_POPUP, { points: SCORE.KILL, label: 'KILL', medals: ['headshot'] });
  h.frames(1);
  const live = () => h.el('hud-poplist').querySelectorAll('.hud-poplist__row').filter((r) => !r.classList.contains('is-free'));
  assert.equal(h.text('hud-pop__total'), `+ ${SCORE.KILL + SCORE.HEADSHOT}`);
  assert.deepEqual(live().map((r) => h.dom.textOf(r)), [`+${SCORE.KILL} Eliminated Okafor`, `+${SCORE.HEADSHOT} Headshot`], 'the kill first, its bonus under it');
  assert.equal(h.dom.textOf(h.dom.byClass(live()[0], 'hud-pop__pts')), `+${SCORE.KILL}`);
  h.emit(EV.SCORE_POPUP, { points: SCORE.ASSIST, label: 'ASSIST', medals: [] });
  h.frames(1);
  assert.equal(h.text('hud-pop__total'), `+ ${SCORE.KILL + SCORE.HEADSHOT + SCORE.ASSIST}`);
  assert.deepEqual(live().map((r) => h.dom.textOf(r)), [`+${SCORE.ASSIST} Assist`, `+${SCORE.KILL} Eliminated Okafor`, `+${SCORE.HEADSHOT} Headshot`], 'a later line comes in on top');
  assert.equal(h.root.querySelectorAll('.hud-medal').length, 0, 'the old one-medal line is gone: the stamp belongs to the medal HUD');
  h.ok();
});

test('the medal stamp: one at a time, the best big and the rest as chips; a higher one replaces, a lower one joins', opts, async () => {
  const { MEDAL } = await import('../shared/constants.js');
  const { STAMP_MS, STAMP_OUT_MS } = await import('../client/src/ui/hud/medals.js');
  const h = harness();
  await h.hud.loadMedals();
  const mine = (bits, streak, over = {}) => kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimRelation: 'hostile', medals: bits, streak, ...over });
  const stamp = h.el('hud-stamp');
  h.emit(EV.KILL, mine(0, 1));
  h.frames(1);
  assert.ok(!stamp.classList.contains('is-on'), 'a plain kill stamps nothing');
  h.emit(EV.KILL, mine(MEDAL.HEADSHOT | MEDAL.LONGSHOT | MEDAL.REVENGE, 1));
  h.frames(1);
  assert.ok(stamp.classList.contains('is-on'));
  assert.equal(h.text('hud-stamp__name'), 'REVENGE', 'the best of them big');
  assert.equal(h.text('hud-stamp__chips'), 'LONGSHOT · HEADSHOT', 'the rest as chips in a row');
  assert.ok(stamp.classList.contains('is-skill'));
  // a rare one replaces it at once
  h.emit(EV.KILL, mine(MEDAL.DOUBLE_KILL | MEDAL.HEADSHOT, 2));
  h.frames(1);
  assert.equal(h.text('hud-stamp__name'), 'DOUBLE KILL');
  assert.ok(stamp.classList.contains('is-rare'));
  assert.equal(h.text('hud-stamp__chips'), 'HEADSHOT · BACK TO BACK', 'its step a chip too');
  // a lower one joins its chips instead of replacing it
  h.emit(EV.KILL, mine(MEDAL.POINT_BLANK, 3));
  h.frames(1);
  assert.equal(h.text('hud-stamp__name'), 'DOUBLE KILL');
  assert.match(h.text('hud-stamp__chips'), /POINT BLANK/);
  // it snaps out after its time
  h.frames(Math.ceil((STAMP_MS.rare + STAMP_OUT_MS + 100) / 16));
  assert.ok(!stamp.classList.contains('is-on'), 'gone');
  // the streak words stamp on their own: never a bare number
  h.emit(EV.KILL, mine(0, 5));
  h.frames(1);
  assert.equal(h.text('hud-stamp__name'), 'UNSTOPPABLE');
  h.emit(EV.LOCAL_DIED, { killerId: 3, killerName: 'X', cause: 'kr7', headshot: false, killerHp: 100, respawnAt: 0 });
  h.frames(1);
  assert.ok(!stamp.classList.contains('is-on'), 'a death clears it');
  h.ok();
});


test('a life-streak stamp says what it counts, and the killfeed word carries the count', opts, async () => {
  const h = harness();
  await h.hud.loadMedals();
  // Five kills in one life: the ladder's step, and the count under it (the owner, 2026-12-07: two
  // streaks called streaks, and the player could not tell which was which).
  h.emit(EV.KILL, kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimRelation: 'hostile', medals: 0, streak: 5 }));
  h.frames(1);
  assert.equal(h.text('hud-stamp__name'), 'UNSTOPPABLE', 'the ladder names it');
  assert.equal(h.text('hud-stamp__count'), '5 KILLS WITHOUT DYING', 'and the count is spelled out');
  h.ok();
});

test('the killfeed: the word of a rare medal after the victim, in the brass, for everyone; a plain kill none', opts, async () => {
  const { MEDAL } = await import('../shared/constants.js');
  const { feedTag } = await import('../client/src/ui/hud/medals.js');
  assert.equal(feedTag(MEDAL.SHUTDOWN | MEDAL.HEADSHOT, 1), 'SHUTDOWN');
  assert.equal(feedTag(MEDAL.HEADSHOT, 6), 'DOMINATING ×6', 'a rare streak word, with the count it means');
  assert.equal(feedTag(MEDAL.REVENGE | MEDAL.HEADSHOT, 2), '', 'skill and common medals: no word');
  const h = harness();
  await h.hud.loadMedals();
  const last = () => h.el('hud-feed').querySelectorAll('.hud-feed__row').filter((r) => !r.classList.contains('is-free')).at(-1);
  h.emit(EV.KILL, kill({ medals: MEDAL.SHUTDOWN, streak: 2 }));
  h.frames(1);
  const tag = h.dom.byClass(last(), 'hud-feed__tag');
  assert.ok(tag.classList.contains('is-on'), 'the SHUTDOWN of someone else reads for everyone');
  assert.equal(h.dom.textOf(tag), 'SHUTDOWN');
  h.emit(EV.KILL, kill({ medals: 0, streak: 1 }));
  h.frames(1);
  assert.equal(h.dom.byClass(last(), 'hud-feed__tag').classList.contains('is-on'), false);
  h.ok();
});
test('life streak (spectate.js): the persistent numeral under the feed follows the kill streak field, from 2, and death clears it', opts, () => {
  const h = harness();
  const mine = (streak) => kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimId: 4, victimName: 'Marlow', victimRelation: 'hostile', streak });
  h.emit(EV.KILL, mine(1));
  h.frames(1);
  assert.equal(h.has('hud-streak', 'is-on'), false, 'one kill: no numeral yet');
  h.emit(EV.KILL, mine(2));
  h.frames(1);
  assert.equal(h.has('hud-streak', 'is-on'), true);
  assert.equal(h.text('hud-streak'), '2 STREAK');
  h.emit(EV.KILL, mine(5));
  h.frames(1);
  assert.equal(h.text('hud-streak'), '5 STREAK', 'the killer\'s streak after the kill, as sent');
  h.emit(EV.KILL, kill({ streak: 9 }));
  h.frames(1);
  assert.equal(h.text('hud-streak'), '5 STREAK', 'somebody else\'s streak does not move my numeral');
  h.emit(EV.LOCAL_DIED, { killerId: 4, killerName: 'Marlow', cause: 'kr7', headshot: false, killerHp: 100, respawnAt: 0 });
  h.frames(1);
  assert.equal(h.has('hud-streak', 'is-on'), false, 'death clears the life streak');
  h.ok();
});

test('spectate (spectate.js): dead, the spectateNext action cycles living teammates into ctx.spectateId, the line says WATCHING <name>, and a fallen teammate is replaced', opts, () => {
  const h = harness();
  const next = () => h.emit(EV.INPUT_ACTION, { action: 'spectateNext', down: true });
  next();
  h.frames(1);
  assert.equal(h.ctx.spectateId || 0, 0, 'alive: spectateNext does nothing');
  assert.equal(h.has('hud-watch', 'is-on'), false);
  // Dead (a Demolition elimination): the first living teammate is watched, no key needed.
  h.game.view.alive = false;
  h.frames(1);
  assert.equal(h.ctx.spectateId, 2, 'Okafor (id 2, ALPHA): the rig target is published');
  assert.equal(h.has('hud-watch', 'is-on'), true);
  assert.equal(h.text('hud-watch'), 'WATCHING OKAFOR NEXT');
  // A raw N keydown is no longer spectate's own listener: only the action cycles.
  h.key('KeyN');
  h.frames(1);
  assert.equal(h.ctx.spectateId, 2, 'a bare KeyN keydown does not cycle (no window key listener)');
  // spectateNext cycles living teammates only (Reyes id 3, also ALPHA): enemies are never offered.
  next();
  h.frames(1);
  assert.equal(h.ctx.spectateId, 3);
  assert.equal(h.text('hud-watch'), 'WATCHING REYES NEXT');
  next();
  h.frames(1);
  assert.equal(h.ctx.spectateId, 2, 'and wraps');
  // The watched teammate falls: the next living one takes over on his own.
  h.game.remotes[0].alive = false;
  h.frames(1);
  assert.equal(h.ctx.spectateId, 3, 'Okafor down: Reyes is watched now');
  assert.equal(h.text('hud-watch'), 'WATCHING REYES NEXT');
  // No teammate living: nobody to ride, the line is gone (the death camera remains).
  h.game.remotes[1].alive = false;
  h.frames(1);
  assert.equal(h.ctx.spectateId, 0);
  assert.equal(h.has('hud-watch', 'is-on'), false);
  // A respawn clears the target even mid-watch.
  h.game.remotes[1].alive = true;
  h.frames(1);
  assert.equal(h.ctx.spectateId, 3);
  h.game.view.alive = true;
  h.frames(1);
  assert.equal(h.ctx.spectateId, 0, 'back alive: spectating is off');
  assert.equal(h.has('hud-watch', 'is-on'), false);
  h.ok();
});

test('spectate NEXT button (spectate.js): a tap on the watching line cycles the target, like spectateNext', opts, () => {
  const h = harness();
  // CAM carries the same class (spectate.js builds 'hud-watch__next hud-watch__cam'), so the one
  // touch floor covers both buttons while dead (the touch-floor test below measures the CSS).
  const camBtn = h.el('hud-watch__cam');
  assert.ok(camBtn && camBtn.classList.contains('hud-watch__next'), 'CAM shares the NEXT class');
  const nextBtn = () => h.el('hud-watch__next');
  assert.ok(nextBtn(), 'the NEXT button is in the watching line');
  assert.equal(h.dom.textOf(nextBtn()), 'NEXT');
  nextBtn().fire('pointerdown', { pointerId: 7 });
  h.frames(1);
  assert.equal(h.ctx.spectateId || 0, 0, 'alive: NEXT does nothing');
  h.game.view.alive = false;
  h.frames(1);
  assert.equal(h.ctx.spectateId, 2);
  nextBtn().fire('pointerdown', { pointerId: 7 });
  h.frames(1);
  assert.equal(h.ctx.spectateId, 3, 'a tap cycles to the next living teammate');
  nextBtn().fire('pointerdown', { pointerId: 7 });
  h.frames(1);
  assert.equal(h.ctx.spectateId, 2, 'and wraps');
  h.ok();
});

test('spectate CAM label (spectate.js): follows the camera state every frame, through external transitions, target changes and respawn', opts, () => {
  const h = harness();
  const camBtn = h.el('hud-watch__cam');
  const modes = ['first', 'orbit', 'free', 'objective'];
  let cam = 'orbit';
  h.game.getSpectateCamMode = () => cam;
  h.game.cycleSpectateCam = () => (cam = modes[(modes.indexOf(cam) + 1) % modes.length]);
  h.frames(1);
  assert.equal(h.dom.textOf(camBtn), 'CAM: ORBIT', 'the label reads the camera state, never a starting copy');
  h.game.view.alive = false;
  h.frames(1);
  assert.equal(h.ctx.spectateId, 2);
  assert.equal(h.dom.textOf(camBtn), 'CAM: ORBIT', 'the first death shows the camera as it is');
  camBtn.fire('pointerdown', { pointerId: 5 });
  h.frames(1);
  assert.equal(cam, 'free', 'the button cycles the camera');
  assert.equal(h.dom.textOf(camBtn), 'CAM: FREE', 'and the label follows the state');
  h.emit(EV.INPUT_ACTION, { action: 'spectateNext', down: true });
  h.frames(1);
  assert.equal(h.ctx.spectateId, 3);
  assert.equal(h.dom.textOf(camBtn), 'CAM: FREE', 'a target change keeps the camera and its label');
  // Any other writer of the camera state than the button is shown on the next frame.
  h.game.cycleSpectateCam();
  h.frames(1);
  assert.equal(cam, 'objective');
  assert.equal(h.dom.textOf(camBtn), 'CAM: OBJECTIVE', 'a transition outside the button is not missed');
  // The state moves while the line is down (alive): the next death brings the truth back, not a stale mode.
  h.game.view.alive = true;
  h.frames(1);
  cam = 'first';
  h.frames(1);
  assert.equal(h.dom.textOf(camBtn), 'CAM: FIRST');
  h.game.view.alive = false;
  h.frames(1);
  assert.equal(h.dom.textOf(camBtn), 'CAM: FIRST', 'no stale mode returns with the line');
  h.ok();
});

test('a kill reads its own points in its line, under the running total', opts, () => {
  const h = harness();
  const rows = (hud) => hud.el('hud-poplist').querySelectorAll('.hud-poplist__row').filter((r) => !r.classList.contains('is-free'));
  h.emit(EV.SCORE_POPUP, { points: SCORE.KILL, label: 'KILL', medals: [] });
  h.frames(1);
  assert.equal(h.text('hud-pop__total'), `+ ${SCORE.KILL}`);
  assert.equal(h.dom.textOf(rows(h)[0]), `+${SCORE.KILL} Kill`, 'the line its points');
  assert.equal(rows(h)[0].classList.contains('is-nopoints'), false, 'no per-line points state');
  h.ok();
});

test('status line: waiting, announcements, sweeps; pre-round splash and countdown', opts, () => {
  const h = harness();
  const title = () => (h.has('hud-status', 'is-on') ? h.text('hud-status__title') : '');
  assert.equal(title(), '');
  h.emit(EV.ANNOUNCE, { code: ANNOUNCE.LEAD_TAKEN, team: 1, id: 0, relation: 'friendly' });
  assert.equal(title(), 'Your team has taken the lead');
  assert.ok(h.has('hud-status', 'is-friendly') && h.has('hud-status', 'is-plain'));
  // Newer news of the same kind replaces the line at once (the lead changed again).
  h.emit(EV.ANNOUNCE, { code: ANNOUNCE.LEAD_TAKEN, team: 2, id: 0, relation: 'hostile' });
  assert.equal(title(), 'Enemy team has taken the lead');
  // One line at a time: the others wait their turn, in order.
  h.emit(EV.ANNOUNCE, { code: ANNOUNCE.ONE_MINUTE, team: 0, id: 0, relation: 'neutral' });
  h.emit(EV.SWEEP, { playerId: 4, team: 2, until: 0, friendly: false });
  assert.equal(title(), 'Enemy team has taken the lead', 'not replaced by another kind');
  const seen = [];
  let frames = 0;
  let longest = 0;
  for (let run = 0; frames < 600; frames++) {
    const t = title();
    if (t && seen.at(-1) !== t) {
      seen.push(t);
      run = 0;
    }
    if (t) longest = Math.max(longest, ++run);
    if (!t && seen.length === 3) break;
    h.frames(1);
  }
  assert.deepEqual(seen, ['Enemy team has taken the lead', 'One minute remaining', 'Enemy recon sweep']);
  assert.ok(longest * 16 <= 2000 + 32, `each line lasts 2.0 s at most (${longest * 16} ms)`);
  assert.equal(title(), '', 'and the line is clear afterwards');
  h.emit(EV.ANNOUNCE, { code: ANNOUNCE.TIED, team: 0, id: 0, relation: 'neutral' });
  assert.equal(title(), 'Scores tied', 'never "Scores level"');
  // How many wait, how long one may wait and which lines jump the queue: the tests after this one.
  h.frames(200);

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
  assert.equal(h.text('hud-pre__team'), 'Team CROWN');
  assert.equal(h.el('hud-pre__kicker'), null, 'v4: no kicker over the team (the rules are one line)');
  assert.match(h.text('hud-pre__terms'), /First to 50 kills/);
  // The kit is named before the fight, not after it: the pre-round is where it is chosen (the L key).
  assert.equal(h.text('hud-pre__kit'), 'KR-7 \u00b7 P9 \u00b7 Flash');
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

test('pre-round economy: the balance line is written on the first HUD frame in the pre-round (CI 48492468244)', opts, () => {
  const h = harness();
  // The real pre-round before the first spawn: no entity yet (view inactive, state null).
  h.game.view.active = false;
  h.game.view.alive = false;
  h.game.view.weaponId = 'kr7';
  h.game.getLocalState = () => null;
  h.game.phase = PHASE.PREROUND;
  h.game.timeLeft = 60000;
  h.game.match = { ...h.game.match, mode: 'bomb' };
  h.game.getEconomy = () => ({ credits: 1250, lossStreak: 0, loadout: DEFAULT_LOADOUT, paid: { primary: 0, secondary: 0, tactical: 0 } });
  // Entering the pre-round alone writes nothing: the widget samples on the next HUD frame.
  // (The economy check read the line in that gap on a slow software-GL runner: no frame had
  // run yet, so the text was still empty and the root still hidden — a read race in the
  // check, not a HUD fault: no console error, and the buy board opened seconds later.)
  h.env.appState = 'preround';
  assert.equal(h.text('hud-pre__credits'), '', 'no HUD frame since entering the pre-round: nothing written yet');
  h.frames(1);
  assert.equal(h.root.classList.contains('is-hidden'), false, 'preround: root shown');
  assert.equal(h.text('hud-pre__credits'), '1,250 Scrap', 'the pre-round shows the balance with thousands separated');
  assert.ok(h.has('hud-pre__credits', 'is-on'));
  h.ok();
});

/** Every title the status line shows from now until it is clear, in order. */
function lineRun(h, limit = 900) {
  const seen = [];
  for (let i = 0; i < limit; i++) {
    const t = h.has('hud-status', 'is-on') ? h.text('hud-status__title') : '';
    if (t && seen.at(-1) !== t) seen.push(t);
    if (!t && seen.length > 0) break;
    h.frames(1);
  }
  return seen;
}
const lead = (h, relation = 'friendly') => h.emit(EV.ANNOUNCE, { code: ANNOUNCE.LEAD_TAKEN, team: relation === 'friendly' ? 1 : 2, id: 0, relation });
const sweep = (h) => h.emit(EV.SWEEP, { playerId: 4, team: 2, until: 0, friendly: false });
const oneMinute = (h) => h.emit(EV.ANNOUNCE, { code: ANNOUNCE.ONE_MINUTE, team: 0, id: 0, relation: 'neutral' });
const matchLive = (h) => h.emit(EV.ANNOUNCE, { code: ANNOUNCE.MATCH_LIVE, team: 0, id: 0, relation: 'neutral' });
const nearVictory = (h) => h.emit(EV.ANNOUNCE, { code: ANNOUNCE.NEAR_VICTORY, team: 2, id: 0, relation: 'hostile' });
const tenSeconds = (h) => h.emit(EV.COUNTDOWN, { seconds: 10, final: true });

test('status line queue: two routine lines wait (QUEUE_MAX); a third pushes out the oldest', opts, () => {
  const h = harness();
  lead(h);
  oneMinute(h);
  sweep(h);
  matchLive(h);
  // Up: the lead. Waiting: one minute, the sweep; the match-live line pushes out the oldest (one minute).
  assert.deepEqual(lineRun(h), ['Your team has taken the lead', 'Enemy recon sweep', 'Match live']);
  h.ok();
});

test('status line queue: a line that waited over 5 s (STALE_MS) is dropped, never shown late', opts, () => {
  const fresh = harness();
  lead(fresh);
  sweep(fresh);
  fresh.frames(1, 4900);
  assert.equal(fresh.text('hud-status__title'), 'Enemy recon sweep', 'after 4.9 s it is still news');
  fresh.ok();
  const stale = harness();
  lead(stale);
  sweep(stale);
  stale.frames(1, 5100);
  assert.equal(stale.has('hud-status', 'is-on'), false, 'after 5.1 s it is not: the line is clear');
  stale.ok();
});

test('status line queue: time-critical lines (ten seconds, near victory) show at once over whatever is up and are never dropped', opts, () => {
  // Over a routine line: at once; the line they displaced comes back after them.
  const h = harness();
  lead(h);
  tenSeconds(h);
  assert.equal(h.text('hud-status__title'), 'Ten seconds', 'at once, not in turn');
  assert.deepEqual(lineRun(h), ['Ten seconds', 'Your team has taken the lead']);
  sweep(h);
  nearVictory(h);
  assert.equal(h.text('hud-status__title'), 'Enemy team is close to victory');
  h.frames(300);
  h.ok();

  // One over another, then a flood of routine lines: the displaced one waits at the front and no
  // overflow and no age ever drops it.
  const f = harness();
  tenSeconds(f);
  nearVictory(f);
  assert.equal(f.text('hud-status__title'), 'Enemy team is close to victory', 'the newer time-critical line shows at once');
  lead(f, 'hostile');
  oneMinute(f);
  sweep(f);
  matchLive(f);
  f.frames(1, 2100);
  assert.equal(f.text('hud-status__title'), 'Ten seconds', 'next, ahead of every routine line');
  const rest = lineRun(f);
  assert.ok(!rest.includes('Enemy team has taken the lead'), 'routine lines are what overflow drops');
  assert.ok(!rest.includes('One minute remaining'), 'the oldest routine line went first');
  // Then the two newest routine lines while they are news: the sweep; the match-live line, waiting behind
  // three lines (6 s), is past STALE_MS and goes.
  assert.deepEqual(rest.slice(1), ['Enemy recon sweep']);
  // Aged far past STALE_MS behind another, it still shows.
  const g = harness();
  tenSeconds(g);
  nearVictory(g);
  g.frames(1, 9000);
  assert.equal(g.text('hud-status__title'), 'Ten seconds', 'never dropped as stale');
  g.ok();
  f.ok();
});

test('hints: one line at a time by priority', opts, () => {
  const h = harness();
  const active = () => h.root.querySelectorAll('.hud-hint').filter((n) => n.classList.contains('is-active')).map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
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

test('death card: a kill says KILLED BY, and a death of your own says whose it was', opts, () => {
  const h = harness();
  h.game.view.alive = false;
  const death = (over) => ({ killerId: 4, killerName: 'Marlow', cause: 'kr7', causeName: causeName('kr7'), headshot: false, killerHp: 60, respawnAt: h.game.serverTime + 3300, ...over });
  h.game.death = death({});
  h.frames(1);
  assert.equal(h.text('hud-death__kicker'), 'Killed by');
  assert.equal(h.text('hud-death__name'), 'Marlow');
  assert.equal(h.text('hud-death__cause'), causeName('kr7'), 'the weapon of the kill');
  // Its own frag dropped it: your own death names the cause.
  h.game.death = death({ killerId: 1, killerName: 'Vasquez', cause: 'frag', causeName: causeName('frag'), respawnAt: h.game.serverTime + 3200 });
  h.frames(1);
  assert.equal(h.text('hud-death__kicker'), 'Killed by your own');
  assert.equal(h.text('hud-death__name'), 'Frag');
  // Its killer has left: credited to nobody.
  h.game.death = death({ killerId: 0, killerName: '', respawnAt: h.game.serverTime + 3100 });
  h.frames(1);
  assert.equal(h.text('hud-death__kicker'), 'Killed by');
  assert.equal(h.text('hud-death__name'), causeName('kr7'));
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
  // A free cursor (Esc was pressed): the line is a button, and a click opens it too.
  h.ctx.input.isPointerLocked = () => false;
  h.env.mode = 'ui';
  h.frames(1);
  h.el('hud-death__loadout').fire('click');
  assert.equal(panels(), 2, 'and so does the button');
  h.ctx.input.isPointerLocked = () => true;
  h.env.mode = 'game';
  // The economy (6.9): only Demolition has one. In the other modes the key chooses the kit from
  // the Arsenal; in Demolition it buys it.
  assert.deepEqual(h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).at(-1)[1], { panel: 'loadout' });
  h.game.match = { ...h.game.match, mode: 'bomb' };
  h.frames(1);
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.deepEqual(h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).at(-1)[1], { panel: 'buy' }, 'Demolition buys its kit');
  // A death with no killer names the cause and hides the health column.
  h.game.death = { killerId: 0, killerName: '', cause: 'fall', causeName: causeName('fall'), headshot: false, killerHp: 0, respawnAt: h.game.serverTime + RESPAWN_DELAY * 1000 };
  h.frames(1);
  assert.equal(h.text('hud-death__name'), causeName('fall'));
  assert.ok(h.has('hud-death__panel', 'is-world'));
  // The gear words of the loadout (CONTRACT 9.12 glossary): a frag is the Frag, the knife the Knife.
  h.game.death = { killerId: 4, killerName: 'Marlow', cause: 'frag', causeName: causeName('frag'), headshot: false, killerHp: 80, respawnAt: h.game.serverTime + 2000 };
  h.frames(1);
  assert.equal(h.text('hud-death__cause'), 'Frag');
  h.game.death = { killerId: 4, killerName: 'Marlow', cause: 'knife', causeName: causeName('knife'), headshot: false, killerHp: 80, respawnAt: h.game.serverTime + 2500 };
  h.frames(1);
  assert.equal(h.text('hud-death__cause'), 'Knife');
  h.game.death = { killerId: 1, killerName: '', cause: 'frag', causeName: causeName('frag'), headshot: false, killerHp: 0, respawnAt: h.game.serverTime + 2600 };
  h.frames(1);
  assert.equal(h.text('hud-death__name'), 'Frag', 'your own frag');
  // Respawn.
  h.game.view.alive = true;
  h.game.death = null;
  h.frames(1);
  assert.ok(!h.has('hud-death', 'is-on'));
  // Before the round the key works for the living too.
  h.env.appState = 'preround';
  h.game.phase = PHASE.PREROUND;
  h.frames(1);
  const opened = panels();
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.equal(panels(), opened + 1, 'before the round the key opens the board for the living too');
  h.ok();
});

test('death card tips: a keyboard names the player\'s own bound keys, a pad or touch screen names none', opts, () => {
  const h = harness();
  h.ctx.input.keyFor = (action) => ({ jump: 'J', lethal: 'F', crouch: 'K', leanLeft: 'Z', leanRight: 'X' }[action] ?? '');
  let device = 'kbm';
  h.ctx.input.getDevice = () => device;
  h.game.view.alive = false;
  let n = 0;
  const nextTip = () => {
    h.game.death = { killerId: 4, killerName: 'Marlow', cause: 'kr7', causeName: causeName('kr7'), headshot: false, killerHp: 60, respawnAt: h.game.serverTime + 3300 + (++n) * 100 };
    h.frames(1);
    return h.text('hud-death__tip');
  };
  const kbm = Array.from({ length: 5 }, nextTip);
  assert.equal(kbm[0], 'Hold J near crates to climb · Double-tap J to vault barriers');
  assert.equal(kbm[1], 'Frag: tap F to ready, hold to aim, release to throw. K cooks', 'the real frag gesture with the bound keys');
  assert.equal(kbm[3], 'Use Z / X to lean around corners without exposing your body');
  device = 'gamepad';
  const pad = Array.from({ length: 5 }, nextTip);
  for (const tip of pad) {
    assert.doesNotMatch(tip, /\b(Space|Tab|G|C|Q|E|J|F|K|Z|X)\b/, `no key on a pad: ${tip}`);
  }
  assert.match(pad[1], /tap to ready, hold to aim, release to throw/);
  device = 'touch';
  const touch = Array.from({ length: 5 }, nextTip);
  assert.deepEqual(touch, pad, 'touch gets the same words as a pad');
  h.ok();
});

test('death card: Demolition says Next round for its dead, not a respawn countdown running to 0; a respawning mode still counts', opts, () => {
  const h = harness();
  const death = (over = {}) => ({ killerId: 4, killerName: 'Marlow', cause: 'kr7', causeName: causeName('kr7'), headshot: false, killerHp: 60, respawnAt: h.game.serverTime + RESPAWN_DELAY * 1000, ...over });
  h.game.view.alive = false;
  // Demolition (6.8): the round's dead wait for the next round, so there is no respawn to count down.
  h.game.match = { ...h.game.match, mode: 'bomb' };
  h.game.death = death();
  h.frames(1);
  assert.equal(h.text('hud-death__spawnlabel'), 'Next round');
  assert.equal(h.text('hud-death__spawnnum'), '', 'no number to run to 0');
  assert.equal(h.el('hud-death__spawnnum').style.display, 'none', 'the countdown is put away');
  assert.equal(h.el('hud-death__spawnbar').style.display, 'none', 'so is its bar');
  // Long past the normal respawn delay, the card still says the next round (it used to read 0).
  h.frames(500);
  assert.equal(h.text('hud-death__spawnlabel'), 'Next round');
  assert.equal(h.text('hud-death__spawnnum'), '');
  assert.match(h.text('hud-death__next'), /Next life/, 'the loadout line stays');
  // A mode that does respawn keeps its countdown and bar.
  h.game.match = { ...h.game.match, mode: 'tdm' };
  h.game.death = death();
  h.frames(1);
  assert.equal(h.text('hud-death__spawnlabel'), 'Respawn in');
  assert.equal(h.text('hud-death__spawnnum'), '4');
  assert.notEqual(h.el('hud-death__spawnnum').style.display, 'none');
  assert.notEqual(h.el('hud-death__spawnbar').style.display, 'none');
  // Back in Demolition the countdown goes away again.
  h.game.match = { ...h.game.match, mode: 'bomb' };
  h.frames(1);
  assert.equal(h.text('hud-death__spawnlabel'), 'Next round');
  assert.equal(h.text('hud-death__spawnnum'), '');
  h.ok();
});

test('the spawn swap prompt: the key, the words and the seconds left, right over the weapon name while the window is open in the live round; gone at 0', opts, () => {
  const h = harness();
  const line = () => h.el('hud-weapon__swap');
  const on = () => line().classList.contains('is-on');
  assert.equal(on(), false, 'no window: no prompt');
  h.game.swap = 5000;
  h.frames(1);
  assert.equal(on(), true);
  assert.equal(h.dom.textOf(line()), 'L Change loadout 5', 'the key, the words, the seconds left');
  assert.equal(line().parentElement, h.el('hud-weapon'), 'in the weapon corner');
  const kids = [...line().parentElement.children];
  assert.ok(kids.indexOf(line()) === 0 && kids.indexOf(h.el('hud-weapon__cards')) === 2, 'at the head of the corner, over the selector cards');
  assert.equal(cssOn(hudSheetRules('hudVitals.css'), line(), 'background'), 'rgba(8, 10, 12, 0.78)', 'on the corner\'s chip of shade (4.5:1 over any world)');
  h.game.swap = 3200;
  h.frames(1);
  assert.equal(h.text('hud-weapon__swapn'), '4');
  h.game.swap = 900;
  h.frames(1);
  assert.equal(h.text('hud-weapon__swapn'), '1');
  // The first shot or damage closes the window (game.getSpawnSwap goes to 0): the prompt goes with it.
  h.game.swap = 0;
  h.frames(1);
  assert.equal(on(), false);
  // The pre-round has its own loadout line: no prompt there.
  h.game.swap = 4000;
  h.game.phase = PHASE.PREROUND;
  h.env.appState = 'preround';
  h.frames(1);
  assert.equal(on(), false, 'not in the pre-round');
  h.game.phase = PHASE.LIVE;
  h.env.appState = 'live';
  h.frames(1);
  assert.equal(on(), true);
  // Demolition buys its kit in the same window (6.9): the prompt says so.
  h.game.swap = 0;
  h.frames(1);
  h.game.match = { ...h.game.match, mode: 'bomb' };
  h.game.swap = 5000;
  h.frames(1);
  assert.equal(h.dom.textOf(line()), 'L Buy 5', 'the window is a quick buy');
  // Dead: the weapon corner is gone, and the prompt with it.
  h.game.view.alive = false;
  h.frames(1);
  assert.ok(h.has('hud-weapon', 'is-hidden'));
  h.ok();
});

test('the spawn swap prompt follows the binding and the device; a steady window writes once a second at most', opts, () => {
  const h = harness();
  h.ctx.input.keyFor = (action) => (action === 'loadout' ? 'K' : '');
  h.game.swap = 5000;
  h.frames(1);
  const line = h.el('hud-weapon__swap');
  assert.equal(h.dom.textOf(line), 'K Change loadout 5');
  h.game.swap = 0;
  h.frames(1);
  h.ctx.input.keyFor = () => '';
  h.game.swap = 5000;
  h.frames(1);
  assert.ok(line.querySelector('.hud-key').classList.contains('is-unbound'), 'no key: no cap');
  assert.equal(h.dom.textOf(line), 'Change loadout from the pause menu 5');
  // Touch: the weapon cluster stands at the bottom centre, between the thumbs: the prompt goes there, as the pre-round line does.
  assert.match(hudCss('hudTouch.css'), /\.hud-root\.is-touch \.hud-weapon__swap\s*\{\s*display:\s*none/);
  // Inside one second of the count nothing is written; the next second is one text write.
  h.game.swap = 4100;
  h.frames(1);
  const before = { ...h.dom.writes };
  for (const ms of [4050, 4010, 4001]) {
    h.game.swap = ms;
    h.frames(1);
  }
  assert.deepEqual(h.dom.writes, before, 'a steady count touches nothing');
  h.ok();
});

test('the spawn swap prompt shows no key cap to a gamepad (CRITIQUE 10.9)', opts, () => {
  const h = harness();
  let device = 'kbm';
  h.ctx.input.getDevice = () => device;
  h.game.swap = 5000;
  h.frames(1);
  const line = h.el('hud-weapon__swap');
  assert.equal(h.dom.textOf(line), 'L Change loadout 5', 'the keyboard gets its key cap');
  // The device is read when the window appears: close it, switch to a pad, open it again.
  h.game.swap = 0;
  h.frames(1);
  device = 'gamepad';
  h.game.swap = 5000;
  h.frames(1);
  assert.equal(h.dom.textOf(line), 'Change loadout from the pause menu 5', 'a pad has no L key: the pause-menu words, no cap');
  h.ok();
});

test('L opens the board for the living only in the spawn swap window of the live round', opts, () => {
  const h = harness();
  const panels = () => h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).length;
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.equal(panels(), 0, 'alive, no window: ignored');
  h.game.swap = 2500;
  h.frames(1);
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.equal(panels(), 1, 'alive in the window: the board');
  // The economy (6.9): only Demolition has one, and there the board is the buy board.
  assert.deepEqual(h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).at(-1)[1], { panel: 'loadout' });
  h.game.swap = 0;
  h.frames(1);
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.equal(panels(), 1, 'closed: ignored again');
  h.game.swap = 2500;
  h.game.match = { ...h.game.match, mode: 'bomb' };
  h.frames(1);
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.equal(panels(), 2, 'the window opens the board again');
  assert.deepEqual(h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).at(-1)[1], { panel: 'buy' }, 'Demolition buys its kit');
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
  // No bindings to ask (previews, mocks): the default L. The mouse is captured: the death card's
  // line is the key's prompt.
  phase(PHASE.PREROUND, 'preround');
  assert.equal(preHint(), 'L Loadout', 'the pre-round hint outside Demolition: the kit is chosen, not bought');
  phase(PHASE.LIVE, 'live');
  die();
  assert.equal(deathButton(), 'L Loadout', 'the death card says the loadout too');
  respawn();
  // The player's own key.
  const keys = { loadout: 'K' };
  h.ctx.input.keyFor = (action) => keys[action] ?? '';
  phase(PHASE.PREROUND, 'preround');
  assert.equal(preHint(), 'K Loadout');
  assert.ok(!preCap().classList.contains('is-unbound'));
  // × removed it: no cap, and the pre-round line says where the loadout still is. A change of the
  // bindings is picked up at once, not at the next phase.
  keys.loadout = '';
  h.emit(EV.SETTINGS_CHANGED, { key: 'bindings', value: {} });
  h.frames(1);
  assert.equal(preHint(), 'Change loadout from the pause menu');
  assert.ok(preCap().classList.contains('is-unbound'), 'no key cap');
  // Captured with no key: the prompt says where the loadout is (Esc, the pause menu).
  phase(PHASE.LIVE, 'live');
  die();
  assert.equal(deathButton(), 'Change loadout from the pause menu');
  assert.ok(deathCap().classList.contains('is-unbound'), 'no key cap');
  // A free cursor: the line is a button; it reads "Change loadout" and still opens the panel.
  h.ctx.input.isPointerLocked = () => false;
  h.env.mode = 'ui';
  h.frames(1);
  assert.equal(deathButton(), 'Change loadout');
  const opened = h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).length;
  h.el('hud-death__loadout').fire('click');
  assert.equal(h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).length, opened + 1);
  h.ctx.input.isPointerLocked = () => true;
  h.env.mode = 'game';
  // Bound again: the cap is back on the next death.
  respawn();
  keys.loadout = 'K';
  die();
  assert.equal(deathButton(), 'K Loadout');
  assert.ok(!deathCap().classList.contains('is-unbound'));
  h.ok();
});

test('the economy (6.9): only Demolition buys its kit; Training chooses it', opts, () => {
  const h = harness();
  const preHint = () => h.dom.textOf(h.el('hud-pre__hint'));
  const deathButton = () => h.dom.textOf(h.el('hud-death__loadout'));
  // Demolition: the kit is bought, not chosen.
  h.game.match = { ...h.game.match, mode: 'bomb' };
  h.env.appState = 'preround';
  h.game.phase = PHASE.PREROUND;
  h.frames(1);
  assert.equal(preHint(), 'L Buy', 'Demolition buys its kit');
  // Into Training: the session goes offline, and the mode is still Demolition. Training has no
  // economy: its kit is the Arsenal\'s, and every line that says what the key does says the loadout.
  h.ctx.session.begin({ training: true });
  h.frames(1);
  assert.equal(preHint(), 'L Loadout', 'Training changes the loadout');
  h.env.appState = 'live';
  h.game.phase = PHASE.LIVE;
  h.game.view.alive = false;
  h.game.death = { killerId: 4, killerName: 'Marlow', cause: 'kr7', causeName: causeName('kr7'), headshot: false, killerHp: 80, respawnAt: h.game.serverTime + 3000 };
  h.frames(1);
  assert.equal(deathButton(), 'L Loadout', 'the death card says the loadout too');
  h.ok();
});

test('chat on a portal page with its chat off (9.14): Enter and Y open nothing; back on, they do', opts, () => {
  const h = harness();
  let chat = false;
  h.ctx.portal = { chatEnabled: () => chat };
  h.emit(EV.INPUT_ACTION, { action: 'chat_all', down: true });
  h.emit(EV.INPUT_ACTION, { action: 'chat_team', down: true });
  assert.ok(!h.has('hud-chat', 'is-open'));
  assert.deepEqual(h.emitted.filter(([name]) => name === EV.UI_CHAT_OPEN), [], 'the game keeps the pointer: no field took it');
  chat = true;
  h.emit(EV.INPUT_ACTION, { action: 'chat_all', down: true });
  assert.ok(h.has('hud-chat', 'is-open'));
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
  const toggles = () => h.emitted.filter(([name, p]) => name === EV.UI_SOUND && p.id === 'toggle').length;
  const before = toggles();
  input.fire('keydown', { key: 'Tab', code: 'Tab' });
  assert.equal(h.text('hud-chat__channel'), 'Team', 'Tab switches channel');
  assert.equal(toggles(), before + 1, 'with the UI toggle (polish 4)');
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
  assert.equal(h.dom.textOf(self), '1 Vasquez Host 10 1 1 1000 31', 'a private room: the host is named');
  // firstrun-1: HOST read on a matchmade scoreboard, where nobody hosts anything. Private rooms only.
  for (const [over, why] of [[{ settings: { isPublic: true } }, 'a public (Quick Play) room'], [{ offline: true }, 'Training']]) {
    const p = harness(over.offline ? { params: { offline: true } } : {});
    if (over.settings) p.game.room.settings = over.settings;
    p.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
    p.frames(1);
    const row = p.el('hud-board').querySelectorAll('.hud-board__row').find((r) => r.classList.contains('is-self'));
    assert.equal(p.dom.textOf(row), '1 Vasquez 10 1 1 1000 31', `${why}: no HOST`);
    assert.match(p.dom.textOf(p.el('hud-board')), /Bot/, `${why}: the bots still say so`);
  }
  assert.equal(h.text('hud-board__map'), mapDef.name);
  assert.equal(h.text('hud-board__room'), 'Room BRAVO');
  // v3: the score line over the tables, the player's team first (its name in the friendly colour).
  assert.equal(h.dom.textOf(h.el('hud-board__state')), `${TEAM_NAMES[TEAM.ALPHA]} 12 9 ${TEAM_NAMES[TEAM.BRAVO]}`);
  assert.ok(!h.has('hud-board__state', 'is-hidden'));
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
  assert.ok(h.has('hud-board__state', 'is-hidden'), 'no score line in FFA');
  assert.deepEqual(names(tables[0]), ['Marlow', 'Vasquez', 'Lindqvist', 'Okafor', 'Tanaka', 'Reyes']);
  assert.ok(tables[1].classList.contains('is-hidden'));
  h.ok();
});

test('scoreboard: on touch a tap toggles it open and closed; keyboard still holds', opts, () => {
  const h = harness();
  let device = 'touch';
  h.ctx.input.getDevice = () => device;
  // A tap is the touch button's down edge then its release edge, back to back.
  const tap = () => {
    h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
    h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: false });
    h.frames(1);
  };
  tap();
  assert.ok(h.has('hud-board', 'is-on'), 'a touch tap opens the board and its release leaves it open');
  tap();
  assert.ok(!h.has('hud-board', 'is-on'), 'the next touch tap closes it');
  device = 'kbm';
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
  h.frames(1);
  assert.ok(h.has('hud-board', 'is-on'), 'keyboard: held key shows the board');
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: false });
  h.frames(1);
  assert.ok(!h.has('hud-board', 'is-on'), 'keyboard: releasing the key hides it again');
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

test('scope: the body fades with getScopeOverlay(); the vignette follows the sway, the reticle never walks (CRITIQUE 8.4)', opts, () => {
  const h = harness({ settings: { aimFeel: 'classic' } });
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
  assert.equal(reticle.style.transform, '', 'the reticle stays centred however the rifle sways: rounds leave along the cmd angles, through the screen centre');
  assert.equal(h.el('hud-top').style.opacity, '0', 'header and compass step aside at full zoom');
  h.game.scope = 0;
  h.frames(1);
  assert.equal(h.el('hud-top').style.opacity, '1');
  h.ok();
});

test('scope: the reticle marks the bore by resting at the screen centre — it never walks with the rifle sway (CRITIQUE 8.4, reverting 72adbe0c)', opts, () => {
  const h = harness();
  const reticle = h.el('hud-scope__reticle');
  h.game.view.scopeFov = 9.4;
  // Not scoped: no overlay, so however the rifle sways the reticle writes nothing.
  h.env.sway = { x: 0.01, y: 0.01 };
  h.frames(2);
  assert.equal(reticle.style.transform, '', 'scoped off: nothing written');
  // Scoped in on a still rifle: it rests centred (CSS' own translateX(-50%)) with no inline transform.
  h.env.sway = null;
  h.game.scope = 1;
  h.frames(190);
  assert.equal(reticle.style.transform, '', 'sway zero: centred');
  for (const cls of ['hud-scope__pip', 'hud-scope__fine', 'hud-scope__post']) assert.equal(h.el(cls).style.transform, '', `${cls} rides the reticle group`);
  // Known sway: rounds leave along the cmd angles, through the screen centre, so the reticle — the
  // bore's marker — stays exactly there; only the vignette (the eye-box shadow) drifts.
  h.env.sway = { x: 0.001, y: -0.0005 };
  h.frames(1);
  assert.equal(reticle.style.transform, '', 'a known sway: still centred');
  const steady = { ...h.dom.writes };
  h.frames(300);
  assert.deepEqual(h.dom.writes, steady, 'a steady sway writes nothing');
  // Held sway (past the vignette's 4% clamp): the reticle is untouched by any of it.
  h.env.sway = { x: 0.5, y: -0.5 };
  h.frames(1);
  assert.equal(reticle.style.transform, '', 'held sway: still centred (the vignette alone drifts)');
  // Back to zero: centred, and the lean still turns it with the picture.
  h.env.sway = null;
  h.game.view.lean = 1;
  h.frames(2);
  assert.ok(!/translate3d/.test(reticle.style.transform), `no offset ever (${reticle.style.transform})`);
  assert.match(reticle.style.transform, /translateX\(-50%\) rotate\(/, 'the lean turn is kept');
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
  assert.equal(scope.style.getPropertyValue('--hud-veil'), String(SCOPE_SURROUND.def), 'the default when the setting is unset');
  h.values.scopeSurround = 0.3;
  h.emit(EV.SETTINGS_CHANGED, { key: 'scopeSurround', value: 0.3, prev: 0.55 });
  assert.equal(scope.style.getPropertyValue('--hud-veil'), '0.3');
  h.values.scopeSurround = 2;
  h.emit(EV.SETTINGS_CHANGED, { key: 'scopeSurround', value: 2, prev: 0.3 });
  assert.equal(scope.style.getPropertyValue('--hud-veil'), '0.8', 'clamped to the setting range');
  h.values.scopeSurround = null;
  h.emit(EV.SETTINGS_CHANGED, { key: 'scopeSurround', value: null, prev: 2 });
  assert.equal(scope.style.getPropertyValue('--hud-veil'), String(SCOPE_SURROUND.def), 'null falls back to the default, like undefined');
  h.ok();
});

test('scope: a blink hides the swap from rifle to lens (Classic)', opts, () => {
  const h = harness({ settings: { aimFeel: 'classic' } });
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

test('scope: the Steady aim feel has no blink; its body and the top step aside at twice the overlay', opts, () => {
  const h = harness({ settings: { aimFeel: 'classic' } });
  const blink = h.el('hud-scope__blink');
  const body = h.el('hud-scope__body');
  const top = h.el('hud-top');
  const at = (amount) => {
    h.game.scope = amount;
    h.frames(1);
    return [body.style.opacity, blink.style.opacity, top.style.opacity];
  };
  assert.deepEqual(at(0.25), ['0.25', '0.45', '0.75'], 'Classic: the overlay itself, and the blink');
  h.ctx.settings.set('aimFeel', 'steady');
  assert.deepEqual(at(0.25), ['0.5', '0', '0.5'], 'Steady, applied at once');
  assert.deepEqual(at(0.5), ['1', '0', '0'], 'opaque by overlay 0.5, where the rifle hides');
  assert.deepEqual(at(0.9), ['1', '0', '0']);
  h.ctx.settings.set('aimFeel', 'classic');
  assert.deepEqual(at(0.5), ['0.5', '0.9', '0.5'], 'and back');
  h.ok();
});

test('aim feel: F8 does nothing (the A/B dev key is gone); a change in Settings during a match says which feel is on', opts, () => {
  const h = harness();
  const line = () => (h.has('hud-status', 'is-on') ? h.text('hud-status__title') : '');
  assert.equal(h.keyListeners.size, 0, 'the HUD has no own window key: spectate rides the spectateNext action now; F8 is not it');
  const e = h.key('F8');
  assert.equal(e.defaultPrevented, false, 'F8 is not taken');
  assert.equal(h.emitted.some(([ev]) => ev === EV.UI_SET_SETTING), false, 'and asks for nothing');
  assert.equal(h.values.aimFeel, undefined, 'the setting untouched');
  h.ctx.settings.set('aimFeel', 'classic');
  h.frames(1);
  assert.equal(line(), 'Aim feel: Classic');
  h.ctx.settings.set('aimFeel', 'steady');
  h.frames(1);
  assert.equal(line(), 'Aim feel: Steady', 'newer news of the same kind replaces the line');
  h.ok();
});

test('gun feel (polish 5: Heavy is the only feel): the status line has no gun feel line, and the HUD takes no F9, Training or not', opts, () => {
  for (const params of [{}, { offline: true }]) {
    const h = harness({ params });
    const line = () => (h.has('hud-status', 'is-on') ? h.text('hud-status__title') : '');
    assert.equal(h.keyListeners.size, 0, 'the HUD has no own window key (spectate rides its action), not F9');
    assert.equal(h.key('F9').defaultPrevented, false);
    h.ctx.settings.set('gunFeel', 'current');
    h.ctx.settings.set('gunFeel', 'heavy');
    h.frames(1);
    assert.equal(line(), '', 'nothing said of the gun feel');
    h.ctx.settings.set('aimFeel', 'classic');
    h.frames(1);
    assert.equal(line(), 'Aim feel: Classic', 'the aim feel still says so');
    h.ok();
  }
  // No source pin that status.js never mentions gunFeel: the behavioural asserts above
  // (setting it says nothing, setting aimFeel does) prove it better (Tier 6.1).
});

test('sound: the mute key (M) says so on the status line, and a match that goes live muted says how to turn sound on', opts, () => {
  // 2026-11-26: the owner played in silence for days; M (often "map" elsewhere) had muted the game for
  // good, with nothing on screen to say so.
  // (Polish 3 then unbound M by default: a player who binds it is named, below as M.)
  const h = harness();
  h.ctx.input.keyFor = (action) => (action === 'mute' ? 'M' : '');
  const line = () => (h.has('hud-status', 'is-on') ? `${h.text('hud-status__title')}|${h.text('hud-status__sub')}` : '');
  h.ctx.settings.set('muted', true);
  h.frames(1);
  assert.equal(line(), 'Sound off|M to turn it on');
  h.ctx.settings.set('muted', false);
  h.frames(1);
  assert.equal(line(), 'Sound on|', 'newer news of the same kind replaces the line');
  // Muted from an earlier session: the match going live says it, after "Match live".
  const m = harness({ settings: { muted: true } });
  m.game.phase = PHASE.LIVE;
  m.game.timeLeft = 600000;
  m.env.appState = 'live';
  m.emit(EV.PHASE_CHANGED, { phase: PHASE.LIVE, prev: PHASE.PREROUND, endsAt: 0 });
  assert.deepEqual(lineRun(m), ['Match live', 'Sound off']);
  // Not muted: nothing about sound.
  const n = harness();
  n.game.phase = PHASE.LIVE;
  n.game.timeLeft = 600000;
  n.env.appState = 'live';
  n.emit(EV.PHASE_CHANGED, { phase: PHASE.LIVE, prev: PHASE.PREROUND, endsAt: 0 });
  assert.deepEqual(lineRun(n), ['Match live']);
  h.ok();
  m.ok();
  n.ok();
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

test('Training: one knife, no K: the tally has the knife hits and kills and no knife style, hint or toast (2026-11-24)', opts, () => {
  const h = harness({ params: { offline: true } });
  h.frames(2);
  assert.equal(h.text('hud-practice__khits'), '0');
  assert.equal(h.text('hud-practice__kkills'), '0');
  for (const cls of ['hud-practice__knife', 'hud-khint', 'hud-ktoast']) assert.equal(h.el(cls), null, `no ${cls}`);
  assert.doesNotMatch(hudCss('hud.css'), /hud-khint|hud-ktoast/, 'their rules are gone');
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

test('the joining line names a mode by its canonical plate name: Deathmatch, not Free-for-all', opts, () => {
  const h = harness();
  h.game.ffa = true;
  h.game.match = { ...h.game.match, mode: 'ffa', teamScores: [] };
  h.emit(EV.MATCH_READY, { match: h.game.match });
  h.frames(1);
  assert.equal(h.text('hud-status__title'), MODE_NAMES.ffa, 'the plate says Deathmatch and the HUD agrees');
  assert.equal(h.text('hud-status__sub'), 'Match in progress');
  h.ok();
  // A team mode still names the side the player joins.
  const t = harness();
  t.emit(EV.MATCH_READY, { match: t.game.match });
  t.frames(1);
  assert.equal(t.text('hud-status__title'), `Team ${TEAM_NAMES[TEAM.ALPHA]}`);
  t.ok();
});

test('one HUD through a match, Training and a match again (training-inline): the tally, the header, HOST and the joining line follow the session each match', opts, () => {
  const h = harness();
  const board = () => {
    h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
    h.frames(1);
    const self = h.el('hud-board').querySelectorAll('.hud-board__row').find((r) => r.classList.contains('is-self'));
    h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: false });
    h.frames(1);
    return h.dom.textOf(self);
  };
  assert.ok(h.has('hud-practice', 'is-hidden'), 'a match: no tally');
  assert.notEqual(h.text('hud-score__limit'), 'Practice range');
  assert.match(board(), /Host/, 'a private room names its host');
  // Into Training: the app ends the match, the session goes offline, Training's match starts.
  h.hud.onMatchEnd();
  h.ctx.session.begin({ training: true });
  h.hud.onMatchStart(h.game.match, mapDef);
  h.frames(2);
  assert.ok(!h.has('hud-practice', 'is-hidden'), 'Training: the tally');
  assert.equal(h.text('hud-score__limit'), 'Practice range', 'the header says so, though the match looks the same');
  assert.ok(h.has('hud-score', 'is-practice'));
  assert.doesNotMatch(board(), /Host/, 'nobody hosts Training');
  h.emit(EV.LOCAL_FIRE, { local: true, weaponId: 'kr7' });
  h.emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: 1, headshot: true, fatal: false, x: 0, y: 1, z: 0 });
  h.frames(2);
  assert.equal(h.text('hud-practice__shots'), '1');
  h.game.phase = PHASE.LIVE;
  h.emit(EV.MATCH_READY, {});
  h.frames(2);
  assert.match(h.text('hud-status'), /Practice range/);
  // Out, and in again: the tally starts at nothing, as on a fresh page.
  h.hud.onMatchEnd();
  h.ctx.session.end();
  h.hud.onMatchStart(h.game.match, mapDef);
  h.frames(2);
  assert.ok(h.has('hud-practice', 'is-hidden'), 'online again: no tally');
  assert.notEqual(h.text('hud-score__limit'), 'Practice range', 'nor the range\'s header');
  assert.ok(!h.has('hud-score', 'is-practice'));
  assert.match(board(), /Host/);
  h.hud.onMatchEnd();
  h.ctx.session.begin({ training: true });
  h.hud.onMatchStart(h.game.match, mapDef);
  h.frames(2);
  assert.equal(h.text('hud-practice__shots'), '0', 'a new range, a new tally');
  assert.equal(h.text('hud-practice__heads'), '0');
  h.ok();
});

test('Training shows FPS without reporting the lobby connection as match ping', opts, () => {
  const h = harness({ params: { offline: true }, settings: { showFps: true, showPing: true } });
  const [ping, fps] = h.el('hud-net').querySelectorAll('.hud-net__stat');
  assert.ok(ping.classList.contains('is-hidden'));
  assert.ok(!fps.classList.contains('is-hidden'));
  assert.equal(h.dom.textOf(fps), '144 fps');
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

// firstmin-1: a reviewer's first number on screen was a red 821 ms (a spike at spawn on a loaded host).
// Off (the default) the corner shows the ping only while it stays over PING_HIGH for PING_SHOW_MS, in the
// brass of a warning, red only past PING_BAD; it goes again once back under for PING_CLEAR_MS. On (Settings)
// it stays up, neutral while it is good. The scoreboard keeps every player's ping either way.
test('ping (firstmin-1): hidden by default; only a sustained high ping shows itself, in brass, red past 300 ms; it goes again', opts, () => {
  assert.deepEqual([PING_HIGH, PING_BAD, PING_SHOW_MS, PING_CLEAR_MS], [150, 300, 5000, 5000]);
  const ms = (n) => Math.ceil(n / 16);
  const h = harness({ settings: { showPing: false } });
  let ping = 40;
  h.ctx.net.getPing = () => ping;
  const stat = () => h.el('hud-net').querySelectorAll('.hud-net__stat')[0];
  const shown = () => !stat().classList.contains('is-hidden');
  h.frames(ms(2000));
  assert.equal(shown(), false, 'a good connection: nothing in the corner');
  for (const spike of [821, 2500, 331]) {
    ping = spike;
    h.frames(ms(4000));
    assert.equal(shown(), false, `a ${spike} ms spike under 5 s: never shown`);
    ping = 60;
    h.frames(ms(500));
  }
  ping = 200;
  h.frames(ms(4600));
  assert.equal(shown(), false, 'not before 5 s');
  h.frames(ms(700));
  assert.equal(shown(), true, 'over 150 ms for 5 s: shown');
  assert.equal(h.dom.textOf(stat()), '200 ms');
  assert.ok(stat().classList.contains('is-warn') && !stat().classList.contains('is-bad'), 'brass, not alarm red');
  ping = 420;
  h.frames(ms(300));
  assert.ok(stat().classList.contains('is-bad') && !stat().classList.contains('is-warn'), 'red past 300 ms');
  ping = 40;
  h.frames(ms(4500));
  assert.equal(shown(), true, 'a good ping does not hide it at once');
  h.frames(ms(800));
  assert.equal(shown(), false, 'back under 150 ms for 5 s: gone');
  // On in Settings: always up, neutral while good.
  h.emit(EV.SETTINGS_CHANGED, { key: 'showPing', value: true, prev: false });
  h.frames(ms(300));
  assert.equal(shown(), true);
  assert.ok(!stat().classList.contains('is-warn') && !stat().classList.contains('is-bad'), 'a good ping in the plain ink');
  ping = 200;
  h.frames(ms(300));
  assert.ok(stat().classList.contains('is-warn'));
  assert.equal(cssOn(hudSheetRules('hud.css', 'hudStatus.css', 'hudVitals.css'), h.el('hud-net__num'), 'color'), 'var(--hud-accent)', 'the warning is the brass accent');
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

test('progress toast: a tick shows label and 4/10 with the bar at 0.4; a second tick of the same id updates in place; a different id waits; done says Challenge complete; 2400 ms later it hides; steady state writes nothing', opts, async () => {
  const h = harness();
  const shown = () => h.has('hud-ptoast', 'is-active');
  const tick = (id, label, progress, target, done = false) => h.emit(EV.CHALLENGE_TICK, { tick: { id, label, progress, target, done } });
  assert.equal(h.el('hud-ptoast'), null, 'progression: the toast is in the lane chunk, not on the first screen');
  tick('d_kills', 'Get 10 kills', 4, 10);
  // The first tick alone brings the lane's chunk (lane.js); the tick waited for it.
  for (let i = 0; i < 200 && !h.el('hud-ptoast'); i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(shown(), false);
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

test('progress toast (progression): never noisy: a weekly shows only when done, a long daily at each fifth, a short one every step', opts, async () => {
  const h = harness();
  await h.hud.loadLane();
  const shown = () => h.has('hud-ptoast', 'is-active');
  const tick = (id, progress, target, period = 'daily', done = progress >= target) => h.emit(EV.CHALLENGE_TICK, { tick: { id, label: id, progress, target, done, period } });
  const wait = () => h.frames(Math.ceil(2400 / 16) + 4);
  tick('w_kills', 60, 150, 'weekly');
  tick('w_wins', 3, 10, 'weekly');
  h.frames(1);
  assert.equal(shown(), false, 'a weekly step is not toasted, a fifth or a short one');
  for (let k = 1; k <= 4; k++) {
    tick('d_kills', k, 25);
    h.frames(1);
    assert.equal(shown(), false, 'kills 1..4 of 25: quiet');
  }
  tick('d_kills', 5, 25);
  h.frames(1);
  assert.equal(shown(), true, 'a fifth of the way');
  assert.equal(h.text('hud-ptoast__count'), '5/25');
  wait();
  assert.equal(shown(), false);
  tick('d_kills', 6, 25);
  h.frames(1);
  assert.equal(shown(), false, '6 of 25: quiet again');
  tick('d_headshots', 2, 8);
  h.frames(1);
  assert.equal(h.text('hud-ptoast__label'), 'd_headshots', 'a short one shows every step');
  assert.equal(h.text('hud-ptoast__count'), '2/8');
  wait();
  tick('w_kills', 150, 150, 'weekly');
  h.frames(1);
  assert.equal(h.text('hud-ptoast__title'), 'Challenge complete', 'a weekly done is toasted');
  h.ok();
});

test('progress toast (progression): the Daily set beat is the server\'s (setComplete), after the challenge\'s own toast: +1,000 XP, once a match, and no synthesised sound (recorded only, 2026-11-30)', opts, async () => {
  const h = harness();
  await h.hud.loadLane();
  const sounds = (id) => h.emitted.filter(([name, p]) => name === EV.UI_SOUND && p.id === id).length;
  const tick = (id, progress, target) => h.emit(EV.CHALLENGE_TICK, { tick: { id, label: id, progress, target, done: progress >= target, period: 'daily' } });
  tick('d_c', 3, 3);
  h.emit(EV.CHALLENGE_TICK, { setComplete: true });
  h.frames(1);
  assert.equal(h.text('hud-ptoast__title'), 'Challenge complete');
  h.frames(Math.ceil(2400 / 16) + 2);
  assert.equal(h.text('hud-ptoast__title'), 'Daily set complete');
  assert.equal(h.text('hud-ptoast__count'), '+1,000 XP');
  assert.ok(h.has('hud-ptoast', 'is-set'));
  assert.equal(sounds('unlock'), 0, 'the set beat plays no synthesised sting');
  assert.equal(sounds('complete'), 1, 'the challenge\'s own toast keeps main\'s chirp');
  h.frames(Math.ceil(3200 / 16) + 4);
  assert.equal(h.has('hud-ptoast', 'is-active'), false);
  // Said once a match.
  h.emit(EV.CHALLENGE_TICK, { setComplete: true });
  h.frames(Math.ceil(3200 / 16) + 4);
  assert.equal(sounds('unlock'), 0);
  assert.equal(sounds('complete'), 1);
  h.ok();
});

test('progress toast (review): never a set beat the server did not say: a stale profile with every daily done, and today\'s last daily done live', opts, async () => {
  const h = harness();
  await h.hud.loadLane();
  // Yesterday's draw, all done, still in the profile the page holds; today's other daily completes.
  h.game.getProfile = () => ({ challenges: [
    { id: 'd_a', period: 'daily', done: true }, { id: 'd_b', period: 'daily', done: true }, { id: 'd_c', period: 'daily', done: true },
  ] });
  h.emit(EV.CHALLENGE_TICK, { tick: { id: 'd_x', label: 'd_x', progress: 2, target: 2, done: true, period: 'daily' } });
  h.frames(Math.ceil(2400 / 16) + 4);
  h.frames(Math.ceil(3200 / 16) + 4);
  assert.equal(h.has('hud-ptoast', 'is-set'), false, 'no Daily set complete');
  assert.equal(h.emitted.filter(([name, p]) => name === EV.UI_SOUND && p.id === 'unlock').length, 0);
  h.ok();
});

test('level stamp (progression): LEVEL_UP brings the lazy lane (lane.js), whose stamp stands in the left lane: "Level up", the level, what it unlocks, the levelup sting once; it holds the toast lane, leaves on its own, and a steady state writes nothing', opts, async () => {
  const h = harness();
  const sounds = (id) => h.emitted.filter(([name, p]) => name === EV.UI_SOUND && p.id === id).length;
  h.emit(EV.LEVEL_UP, { level: 5 });
  // The level alone brings the lane's chunk (nothing else asks for it here).
  for (let i = 0; i < 200 && !h.el('hud-lvl'); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(h.el('hud-lvl'), 'the lane came with the level');
  h.frames(1);
  assert.ok(h.has('hud-lvl', 'is-active'));
  assert.equal(h.text('hud-lvl__kicker'), 'Level up');
  assert.equal(h.text('hud-lvl__n'), '5');
  assert.equal(h.text('hud-lvl__unlock'), 'Loadout slot 2 unlocked');
  assert.equal(sounds('levelup'), 1, 'the recorded sting');
  assert.equal(sounds('rankup'), 0, 'no synthesized stinger');
  assert.equal(h.el('hud-lvl__flare'), null, 'no flare');
  // A tick meanwhile waits for the lane.
  h.emit(EV.CHALLENGE_TICK, { tick: { id: 'd_headshots', label: 'Get 8 headshot kills', progress: 3, target: 8, done: false, period: 'daily' } });
  h.frames(2);
  assert.equal(h.has('hud-ptoast', 'is-active'), false, 'the toast waits while the stamp holds the lane');
  h.frames(Math.ceil(1500 / 16) + 4);
  assert.equal(h.has('hud-lvl', 'is-active'), false, 'the stamp leaves by itself');
  h.frames(2);
  assert.equal(h.has('hud-ptoast', 'is-active'), true, 'then the toast has the lane');
  // A level with nothing new: no unlock line.
  h.frames(Math.ceil(2400 / 16) + 4);
  h.emit(EV.LEVEL_UP, { level: 11 });
  h.frames(1);
  assert.equal(h.text('hud-lvl__n'), '11');
  assert.equal(h.el('hud-lvl__unlock').hidden, true);
  assert.equal(sounds('levelup'), 2);
  // Held scoreboard: stepped aside, as the toast.
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
  h.frames(1);
  assert.ok(h.has('hud-lvl', 'is-held'));
  h.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: false });
  h.frames(Math.ceil(1500 / 16) + 4);
  const before = { ...h.dom.writes };
  h.frames(240);
  assert.deepEqual(h.dom.writes, before, 'a steady state writes nothing');
  h.ok();
});

test('progression lane: a level and a done tick on one frame: the stamp first, then the toast with its own chirp; never one under the other', opts, async () => {
  const h = harness();
  await h.hud.loadLane();
  const sounds = (id) => h.emitted.filter(([name, p]) => name === EV.UI_SOUND && p.id === id).length;
  h.emit(EV.LEVEL_UP, { level: 18 });
  h.emit(EV.CHALLENGE_TICK, { tick: { id: 'd_kills', label: 'Get 25 kills', progress: 25, target: 25, done: true, period: 'daily' } });
  h.frames(1);
  assert.ok(h.has('hud-lvl', 'is-active'));
  assert.equal(h.has('hud-ptoast', 'is-active'), false, 'the toast waits');
  assert.equal(sounds('complete'), 0, 'and its chirp with it');
  assert.equal(sounds('levelup'), 1);
  h.frames(Math.ceil(1500 / 16) + 4);
  assert.equal(h.has('hud-lvl', 'is-active'), false);
  assert.ok(h.has('hud-ptoast', 'is-active'), 'then the toast');
  assert.equal(sounds('complete'), 1, 'with its chirp');
  // A stamp over a toast already up: the toast is gone at once (is-yield), and back after it, quietly.
  h.frames(Math.ceil(2400 / 16) + 4);
  h.emit(EV.CHALLENGE_TICK, { tick: { id: 'd_headshots', label: 'Get 8 headshot kills', progress: 3, target: 8, done: false, period: 'daily' } });
  h.frames(2);
  assert.ok(h.has('hud-ptoast', 'is-active'));
  h.emit(EV.LEVEL_UP, { level: 19 });
  h.frames(2);
  assert.ok(h.has('hud-ptoast', 'is-yield'), 'stepped aside at once');
  h.ok();
});


test('hints: no peek & fire lock card (peek & fire is free); the cook meter still outranks spawn protection', opts, () => {
  const h = harness();
  const kinds = h.el('hud-hints').querySelectorAll('.hud-hint').map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
  assert.equal(kinds.includes('leanlocked'), false, kinds.join(' '));
  assert.equal(h.dom.textOf(h.el('hud-hints')).includes('Peek & fire'), false);
  const active = () => h.el('hud-hints').querySelectorAll('.hud-hint').filter((n) => n.classList.contains('is-active')).map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
  const s = h.game.state;
  s.spawnProt = 1;
  h.frames(1);
  assert.deepEqual(active(), ['protect']);
  s.equipPhase = EQUIP_PHASE.COOK;
  s.equipKind = EQUIP_KIND.LETHAL;
  s.cookTimer = 1;
  h.frames(1);
  assert.deepEqual(active(), ['cook'], 'the cook meter (a live grenade in hand) wins');
  s.equipPhase = EQUIP_PHASE.NONE;
  s.spawnProt = 0;
  h.ok();
});


test('CLICK TO PLAY stands alone (firstrun-2): no hint line under the crosshair while the prompt is up; spawn protection back once the pointer is taken', opts, () => {
  const h = harness();
  const active = () => h.el('hud-hints').querySelectorAll('.hud-hint').filter((n) => n.classList.contains('is-active')).map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
  const s = h.game.state;
  s.spawnProt = 1;
  h.env.mode = 'ui';
  h.frames(1);
  assert.ok(h.has('hud-resume', 'is-on'), 'a fresh page (Training): the prompt is up');
  assert.deepEqual(active(), [], 'nothing on its spot: SPAWN PROTECTION waits');
  h.env.mode = 'game';
  h.frames(1);
  assert.ok(!h.has('hud-resume', 'is-on'));
  assert.deepEqual(active(), ['protect'], 'the pointer taken: the protection line');
  s.spawnProt = 0;
  h.ok();
});


test('the header keeps its columns in every mode: no mode shrinks the sides', opts, () => {
  const h = harness();
  const rules = hudSheetRules('hud.css');
  const cols = cssOn(rules, h.el('hud-score'), 'grid-template-columns');
  assert.equal(cols, '1fr auto 1fr', 'the columns from main');
  assert.doesNotMatch(cols, /minmax\(\s*0\s*,\s*1fr\s*\)/, 'the base header must not let the sides shrink to nothing');
  assert.notEqual(cssOn(rules, h.el('hud-score__clock'), 'width'), 'max-content', 'the clock width from main is unchanged');
  // Kept as a parsed census: no selector in the sheet may key a mode variant off the columns.
  assert.equal(rules.some((r) => r.selectors.some((s) => s.includes('is-gungame'))), false, 'no mode takes the columns');
  h.ok();
});

/** Walk up from the first node of `cls` and say whether an ancestor has `ancestor`. */
function inside(h, cls, ancestor) {
  let n = h.el(cls);
  while (n) {
    if (n.classList?.contains(ancestor)) return true;
    n = n.parentElement;
  }
  return false;
}

test('low ammo and no ammo sit on the ammo block, above the counter', opts, () => {
  const h = harness();
  const s = h.game.state;
  const mag = WEAPONS[DEFAULT_LOADOUT.primary].magSize;
  s.ammo[0] = Math.ceil(mag * 0.25);
  s.reserve[0] = 90;
  h.frames(1);
  assert.equal(h.has('hud-hint--low', 'is-active'), true);
  assert.equal(inside(h, 'hud-hint--low', 'hud-weapon'), true, 'LOW AMMO is anchored to the ammo block');
  assert.equal(inside(h, 'hud-hint--low', 'hud-hints'), false, 'LOW AMMO does not float under the crosshair');
  const seen = [];
  const walk = (n) => {
    if (!n || n.nodeType !== 1) return;
    if (n.classList.contains('hud-hint--low')) seen.push('low');
    if (n.classList.contains('hud-weapon__cardmag') && !seen.includes('ammo')) seen.push('ammo');
    for (const c of n.children) walk(c);
  };
  walk(h.el('hud-weapon'));
  assert.deepEqual(seen, ['low', 'ammo'], 'the cap is above the magazine numerals');

  s.ammo[0] = 0;
  s.reserve[0] = 0;
  h.frames(1);
  assert.equal(h.has('hud-hint--empty', 'is-active'), true);
  assert.equal(h.has('hud-hint--low', 'is-active'), false);
  assert.equal(inside(h, 'hud-hint--empty', 'hud-weapon'), true, 'NO AMMO is anchored to the ammo block');
  assert.equal(inside(h, 'hud-hint--empty', 'hud-hints'), false);
  assert.match(h.text('hud-hint--empty'), /No ammo/);
  assert.match(h.text('hud-hint--empty'), /Swap weapon/);
  // Reload stays under the crosshair: it is not a label of the counter.
  s.reserve[0] = 90;
  h.frames(1);
  assert.equal(h.has('hud-hint--reload', 'is-active'), true);
  assert.equal(inside(h, 'hud-hint--reload', 'hud-hints'), true);
  h.ok();
});

test('one message at a time (firstrun-2 review): the corner\'s LOW / NO AMMO cap and the line under the crosshair (SPAWN PROTECTION, RELOAD...) never show together, in any state', opts, () => {
  const h = harness();
  const s = h.game.state;
  const mag = WEAPONS[s.weapons[0]].magSize;
  const warn = h.el('hud-weapon__warn');
  const inWarn = (n) => {
    for (let p = n.parentElement; p; p = p.parentElement) if (p === warn) return true;
    return false;
  };
  const showing = () => h.root.querySelectorAll('.hud-hint').filter((n) => n.classList.contains('is-active') && (!inWarn(n) || warn.classList.contains('is-on'))).map((n) => n.className.match(/hud-hint--(\w+)/)[1]);
  let states = 0;
  for (const spawnProt of [0, 0.5]) for (const ammo of [0, 3, mag]) for (const reserve of [0, 90]) for (const switchTimer of [0, 0.2]) for (const nextSlot of [-1, 1]) for (const reload of [0, 1, 2]) {
    Object.assign(s, { spawnProt, switchTimer, nextSlot, slot: 0, reloadPhase: reload ? RELOAD.MAG : RELOAD.NONE, reloadEmpty: reload === 2, reloadTimer: 0.3 });
    s.ammo[0] = ammo;
    s.reserve[0] = reserve;
    h.frames(1);
    const on = showing();
    assert.ok(on.length <= 1, `${JSON.stringify({ spawnProt, ammo, reserve, switchTimer, nextSlot, reload })}: ${on.join(' + ')}`);
    if (on.length === 1 && (on[0] === 'empty' || on[0] === 'low')) assert.equal(s.spawnProt > 0 && on[0] === 'low', false, 'LOW AMMO never over the protection');
    states++;
  }
  assert.equal(states, 144);
  Object.assign(s, { spawnProt: 0, switchTimer: 0, nextSlot: -1, reloadPhase: RELOAD.NONE });
  s.ammo[0] = mag;
  h.ok();
});

test('the weapon corner reads over any world (firstrun-2, polish 7): its lines stand on chips of shade, every label at least 4.5:1 over white', () => {
  // coldeyes-4 crop-045, 051, 056: "KR-7 AUTO", "1 [G] 2 [F]" and the weapon list faded into Sandhaven's sand.
  const sheet = hudCss('hudVitals.css');
  const rules = [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].split(',').map((s) => s.trim()), body: m[2], at: m.index }));
  const chip = rules.find((r) => ['.hud-weapon__card', '.hud-weapon__kit', '.hud-weapon__warn', '.hud-weapon__swap'].every((s) => r.sel.includes(s)) && /background:\s*rgba\(8, 10, 12,/.test(r.body));
  assert.ok(chip, 'the cards, the grenade line and the LOW AMMO / NO AMMO caps share one chip rule');
  const alpha = Number(/background:\s*rgba\(8, 10, 12, ([\d.]+)\)/.exec(chip.body)[1]);
  const quiet = rules.find((r) => ['.hud-weapon .hud-weapon__mode.hud-tag', '.hud-weapon__cardres', '.hud-weapon__card', '.hud-weapon__kit .hud-key'].every((s) => r.sel.includes(s)));
  assert.ok(quiet, 'the quiet words on the chips (AUTO, "/ 120", the idle cards, the keys) are one rule');
  assert.match(quiet.body, /color:\s*var\(--hud-text-2\)/, 'in the second ink, never the third');
  assert.ok(quiet.at > sheet.indexOf('.hud-weapon__card {'), 'after the rules it overrides');
  const tokens = rootVarsAt(new URL('../shared/ui/tokens.css', import.meta.url));
  const ink2 = /rgba\(([^)]+)\)/.exec(tokens.get('--bl-color-text-2'))[1].split(',').map(Number);
  const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lum = (p) => 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]);
  const over = (fg, a, bg) => bg.map((v, i) => fg[i] * a + v * (1 - a));
  // White is the worst world there is; Sandhaven's sand at noon measured 201,183,147 at its brightest.
  const hud = hudCss('hud.css');
  const brass = /--hud-accent:\s*#([0-9a-f]{6})/.exec(hud)[1].match(/../g).map((x) => parseInt(x, 16));
  for (const world of [[255, 255, 255], [201, 183, 147]]) {
    const under = over([8, 10, 12], alpha, world);
    for (const [name, ink, a] of [['the second ink', ink2, ink2[3]], ['the brass of LOW AMMO / NO AMMO', brass, 1]]) {
      const text = over(ink, a, under);
      const ratio = (lum(text) + 0.05) / (lum(under) + 0.05);
      assert.ok(ratio >= 4.5, `${name} on a ${alpha} chip over ${world}: ${ratio.toFixed(2)}:1`);
    }
  }
});

test('NO AMMO uses the HUD\'s warning colour, the brass', opts, () => {
  const h = harness();
  const s = h.game.state;
  s.ammo[0] = 0;
  s.reserve[0] = 0;
  h.frames(1);
  assert.ok(h.has('hud-hint--empty', 'is-active'), 'the empty hint is up');
  const words = h.el('hud-hint--empty').querySelectorAll('.hud-hint__text')[0];
  assert.ok(words, 'the no-ammo words are built');
  const color = cssOn(hudSheetRules('hudCombat.css'), words, 'color');
  assert.equal(color, 'var(--hud-accent)');
  assert.notEqual(color, 'var(--hud-foe-hit)');
  assert.notEqual(color, 'var(--bl-color-danger)');
  h.ok();
});

test('the compass tape: bright ticks with a 1px edge, its ink and face read from the style sheets; the zone label carries the edge', () => {
  // Behaviour, not literals (Tier 6.1): the tape is baked onto an off-tree strip canvas;
  // the fake DOM registers every canvas made, so the widest one (the strip holds 460
  // degrees against the tape's 100) carries the recorded bake.
  const h = harness();
  h.frames(2);
  const tape = h.el('hud-compass__tape');
  assert.ok(tape, 'the tape canvas exists');
  const strip = h.dom.canvases.reduce((a, b) => (b.width > a.width ? b : a), h.dom.canvases[0]);
  assert.ok(strip && strip.width > tape.width, 'the bake strip is wider than the visible tape');
  const calls = strip._ctx._calls;
  const sets = (key) => calls.filter((c) => c[0] === key).map((c) => c[2]);
  assert.ok(sets('shadowBlur').includes(1), 'the tape shadow is a soft 1px at scale 1, not a wide blur');
  const fills = sets('fillStyle');
  assert.ok(!fills.some((v) => String(v).includes('242, 243, 245')), 'minor ticks are not a washed grey');
  assert.ok(!fills.some((v) => String(v).includes('#4fe0bf')), 'no teal north: one brass accent, and not here');
  assert.ok(!sets('shadowColor').some((v) => String(v).includes('#4fe0bf')), 'no teal in the shadow either');
  const fonts = sets('font');
  assert.ok(fonts.length && fonts.every((v) => String(v).includes('Archivo')), 'the fallback face is the capitals face until the token lands');
  const minor = calls.findIndex((c, i) => c[0] === 'globalAlpha' && c[2] === 0.6 && calls[i + 1]?.[0] === 'fillRect' && calls[i + 1][4] === 3);
  assert.ok(minor >= 0, 'minor ticks are the short (3px) ticks at 0.6 strength');
  // Token flow: set both tokens, force a rebake, the sentinel ink and face reach the strip.
  h.root.style.setProperty('--hud-text', 'rgb(7, 7, 7)');
  h.root.style.setProperty('--bl-font-display', 'sentinel-face');
  h.ctx.settings.set('hudSize', 'large');
  h.frames(2);
  const calls2 = strip._ctx._calls;
  assert.ok(calls2.filter((c) => c[0] === 'fillStyle').some((c) => c[2] === 'rgb(7, 7, 7)'), 'the ink comes from the --hud-text token');
  assert.ok(calls2.filter((c) => c[0] === 'font').some((c) => String(c[2]).includes('sentinel-face')), 'the face is the --bl-font-display token: a font swap is one line');
  const zoneEl = h.el('hud-map__zone');
  assert.ok(zoneEl, 'the zone label is built');
  assert.equal(cssOn(hudSheetRules('hud.css'), zoneEl, 'text-shadow'), 'var(--hud-shadow)', 'the tight edge holds the callout on a bright sky');
  assert.equal(cssOn(hudSheetRules('hud.css'), zoneEl, 'color'), 'var(--hud-text-2)');
});

test('the minimap is a small dark translucent square with a hairline rim, its colours and face from the style sheets', opts, () => {
  const h = harness();
  const rules = hudSheetRules('hud.css');
  const dialEl = h.el('hud-map__dial');
  assert.ok(dialEl, 'the dial is built');
  const bgValue = cssOn(rules, dialEl, 'background');
  const bg = bgValue.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/);
  assert.ok(bg, bgValue);
  assert.ok(Number(bg[1]) <= 12 && Number(bg[2]) <= 14 && Number(bg[3]) <= 16, 'the square is dark');
  assert.ok(Number(bg[4]) >= 0.7 && Number(bg[4]) < 1, `translucent and dark enough to stay put, got ${bg[4]}`);
  assert.equal(cssOn(rules, dialEl, 'border-radius'), '0', 'a square, not a disc');
  assert.match(cssOn(rules, dialEl, 'box-shadow'), /inset 0 0 0 1px/, 'a hairline rim');
  assert.equal(cssOn(rules, dialEl, 'backdrop-filter'), '', 'no glass on the dial');
  assert.equal(cssOn(rules, dialEl, 'filter'), '', 'no filter on a canvas that redraws');
  assert.equal(cssOn(rules, h.el('hud-map'), 'width'), 'calc(var(--hud-px) * 140)');
  // Behaviour, not literals (Tier 6.1): the canvas is drawn at the sheet size × scale, an
  // enemy at 15 m sits at half the dial radius and one at 30 m on its rim (the range through
  // ppm), the foot is read off the drawn circle, and the foe ink comes from its token.
  const canvas = h.el('hud-map__canvas');
  assert.equal(canvas.width, Math.round(140 * hudScaleFor(1280, 720)), 'the canvas is drawn at the size the sheet gives it');
  h.game.sweep = true;
  const foes = h.game.remotes.filter((r) => r.enemy);
  foes[0].x = 0; foes[0].z = -15;
  foes[1].x = 0; foes[1].z = -30;
  h.frames(2);
  h.ok();
  const calls = canvas._ctx._calls;
  const arcs = calls.filter((c) => c[0] === 'arc');
  const wedge = arcs.reduce((a, b) => (b[3] > a[3] ? b : a), arcs[0]);
  assert.ok(wedge, 'the dial wedge arc is drawn');
  const [, cx, cy, radius] = wedge;
  const unit = canvas.width / 140;
  const tops = calls.filter((c) => c[0] === 'moveTo').map((c) => c[2]);
  const near = (want) => tops.some((y) => Math.abs(y - want) <= 2);
  assert.ok(near(cy - radius / 2 - 5 * unit), '15 m ahead is half the dial radius out (30 m to the edge, CONTRACT 9.13)');
  assert.ok(near(cy - radius + 2 * unit), '30 m clamps to the rim inset (edge = radius - 6u, far diamond 4u)');
  const foot = Math.round((canvas.width - 2 * cy) / unit);
  assert.ok(foot > 0, 'a foot height');
  assert.equal(cssOn(rules, h.el('hud-map__label'), 'height'), `calc(var(--hud-px) * ${foot})`, 'the label is exactly the foot');
  const fills = calls.filter((c) => c[0] === 'fillStyle').map((c) => c[2]);
  assert.ok(!fills.some((v) => String(v).includes('#4fe0bf')), 'no teal anywhere on the dial');
  h.root.style.setProperty('--hud-foe-hit', 'rgb(9, 9, 9)');
  h.ctx.settings.set('hudSize', 'large');
  h.frames(2);
  const fills2 = canvas._ctx._calls.filter((c) => c[0] === 'fillStyle').map((c) => c[2]);
  assert.ok(fills2.includes('rgb(9, 9, 9)'), 'the foe ink comes from the --hud-foe-hit token');
  // The rest of the token reads restored after critic review (the first conversion kept only
  // the foe sentinel): friendly ink, dial text ink and the face, all through the same flow.
  h.root.style.setProperty('--hud-friend', 'rgb(3, 3, 3)');
  h.root.style.setProperty('--hud-text', 'rgb(4, 4, 4)');
  h.root.style.setProperty('--bl-font-display', 'sentinel-map-face');
  h.ctx.settings.set('hudSize', 'medium');
  h.frames(2);
  const calls3 = canvas._ctx._calls;
  assert.ok(calls3.filter((c) => c[0] === 'fillStyle').some((c) => c[2] === 'rgb(3, 3, 3)'), 'the friendly ink comes from the --hud-friend token');
  assert.ok(calls3.filter((c) => c[0] === 'fillStyle').some((c) => c[2] === 'rgb(4, 4, 4)'), 'the dial text ink comes from the --hud-text token');
  // Scoped to small canvases (the north badge, ~14-28px) so the compass bake in the same
  // harness cannot satisfy this accidentally (critic LOW): the strip/tape are hundreds wide.
  const northCalls = h.dom.canvases.filter((c) => c.width <= 100).flatMap((c) => c._ctx?._calls ?? []);
  assert.ok(northCalls.filter((c) => c[0] === 'font').some((c) => String(c[2]).includes('sentinel-map-face')), 'the dial face is the --bl-font-display token (set on the north badge canvas)');
});







// ----------------------------------------------- UX journey, stream A ---
// docs/UX-JOURNEY.md A1 (no lock prompt on touch), A3 (click to PLAY on entry), A4 (the prompt
// clears the countdown), A5 (the feed clears the touch buttons), A6 (no key caps on touch), A8
// (the one-time controls card).

const hudCss = (name) => sheetAt(new URL(`../client/src/ui/hud/${name}`, import.meta.url));

/** A localStorage stand-in for the controls card's seen flag. */
function fakeStorage(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)), removeItem: (k) => delete data[k] };
}

test('A1: the lock prompt is for keyboard and mouse only; touch and a gamepad never see it', opts, () => {
  const h = harness();
  let device = 'kbm';
  h.ctx.input.getDevice = () => device;
  h.env.mode = 'ui';
  h.frames(1);
  assert.ok(h.has('hud-resume', 'is-on'), 'kbm, unlocked: the prompt');
  device = 'touch';
  h.frames(1);
  assert.ok(!h.has('hud-resume', 'is-on'), 'touch never takes a lock: no prompt, ever');
  device = 'gamepad';
  h.frames(1);
  assert.ok(!h.has('hud-resume', 'is-on'));
  // Dead and unlocked: the card says a click resumes only to a mouse player.
  device = 'touch';
  h.game.view.alive = false;
  h.frames(1);
  assert.ok(!h.el('hud-death__panel').classList.contains('is-unlocked'));
  device = 'kbm';
  h.frames(1);
  assert.ok(h.el('hud-death__panel').classList.contains('is-unlocked'));
  h.ok();
});

test('HUD size: --hud-size on the root from the setting (Medium when unset); the minimap and compass bake at it; the crosshair keeps the canvas scale', opts, () => {
  const xhairArm = (h) => h.el('bl-xhair__arm').children[0].style.transform;
  const plain = harness();
  assert.equal(plain.root.style.getPropertyValue('--hud-size'), '1', 'no stored size: Medium');
  const map = plain.el('hud-map__canvas').width;
  const tape = plain.el('hud-compass__tape').width;
  assert.ok(map > 0 && tape > 0);
  plain.ok();
  const big = harness({ settings: { hudSize: 'large' } });
  assert.equal(big.root.style.getPropertyValue('--hud-size'), String(hudSizeScale('large')));
  assert.equal(big.root.style.getPropertyValue('--hud-k'), plain.root.style.getPropertyValue('--hud-k'), 'the canvas scale (crosshair, hit marker, scope) does not move');
  assert.equal(big.el('hud-map__canvas').width, Math.round(map * hudSizeScale('large')), 'the minimap is drawn at its new size, not stretched');
  assert.equal(big.el('hud-compass__tape').width, Math.round(tape * hudSizeScale('large')), 'so is the compass tape');
  assert.equal(xhairArm(big), xhairArm(plain), 'the crosshair has its own size setting');
  // A change in Settings: one write of the variable, the canvases rebaked on the next frame.
  const before = big.dom.writes.style;
  big.emit(EV.SETTINGS_CHANGED, { key: 'hudSize', value: 'small', prev: 'large' });
  big.values.hudSize = 'small';
  big.frames(1);
  assert.equal(big.root.style.getPropertyValue('--hud-size'), String(hudSizeScale('small')));
  assert.ok(big.dom.writes.style > before);
  assert.equal(big.el('hud-map__canvas').width, Math.round(map * hudSizeScale('small')));
  assert.equal(big.el('hud-compass__tape').width, Math.round(tape * hudSizeScale('small')));
  const steady = { ...big.dom.writes };
  big.emit(EV.SETTINGS_CHANGED, { key: 'showPing', value: true, prev: false });
  big.frames(2);
  assert.equal(big.root.style.getPropertyValue('--hud-size'), String(hudSizeScale('small')), 'another setting leaves the size alone');
  assert.equal(big.dom.writes.canvas, steady.canvas, 'and rebakes nothing');
  big.ok();
});

test('the HUD steps back while a panel is open over the match (the pause shows the match, not the HUD)', opts, () => {
  const h = harness();
  const rules = hudSheetRules('hud.css');
  assert.equal(h.root.classList.contains('is-behind'), false);
  h.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  assert.equal(h.root.classList.contains('is-behind'), true, 'pause: the HUD fades out');
  assert.equal(cssOn(rules, h.root, 'opacity'), '0', 'is-behind fades out like is-hidden');
  assert.equal(cssOn(rules, h.root, 'visibility'), 'hidden');
  const resume = h.el('hud-resume');
  assert.ok(resume, 'the resume prompt is built');
  assert.equal(cssOn(rules, resume, 'pointer-events'), 'none', 'and takes no clicks');
  h.emit(EV.UI_PANEL_CHANGED, { panel: 'settings', blocking: true });
  assert.equal(h.root.classList.contains('is-behind'), true, 'settings opened from pause: still out');
  h.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
  assert.equal(h.root.classList.contains('is-behind'), false, 'back in the match: the HUD returns');
  h.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  h.hud.onMatchEnd();
  h.hud.onMatchStart(h.game.match, mapDef);
  assert.equal(h.root.classList.contains('is-behind'), false, 'a new match starts with the HUD in front');
  h.ok();
});

test('A3: the prompt says PLAY on entry and RESUME only after a lost lock or a pause', opts, () => {
  const h = harness();
  h.env.mode = 'ui';
  h.frames(1);
  assert.equal(h.text('hud-resume__text'), 'Click to play');
  h.emit(EV.UI_PANEL_CHANGED, { panel: 'pause', blocking: true });
  h.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
  h.frames(1);
  assert.equal(h.text('hud-resume__text'), 'Click to resume', 'after a pause');
  // A new match: entry again.
  h.hud.onMatchStart(h.game.match, mapDef);
  h.frames(1);
  assert.equal(h.text('hud-resume__text'), 'Click to play');
  h.emit(EV.POINTER_LOCK, { locked: true });
  h.frames(1);
  assert.equal(h.text('hud-resume__text'), 'Click to play', 'taking the lock is not a pause');
  h.emit(EV.POINTER_LOCK, { locked: false });
  h.frames(1);
  assert.equal(h.text('hud-resume__text'), 'Click to resume', 'after a lost lock');
  // The death card's line follows the same rule.
  h.hud.onMatchStart(h.game.match, mapDef);
  h.game.view.alive = false;
  h.frames(1);
  assert.equal(h.text('hud-death__resume'), 'Click to play');
  h.emit(EV.POINTER_LOCK, { locked: false });
  h.frames(1);
  assert.equal(h.text('hud-death__resume'), 'Click to resume');
  const before = { ...h.dom.writes };
  h.frames(60);
  assert.deepEqual(h.dom.writes, before, 'the wording is written on a change only');
  h.ok();
});

test('A4: in the pre-round the prompt sits under the countdown block, in the same units', opts, () => {
  const h = harness();
  h.env.mode = 'ui';
  h.env.appState = 'preround';
  h.game.phase = PHASE.PREROUND;
  h.game.timeLeft = 4200;
  h.frames(1);
  assert.ok(h.has('hud-resume', 'is-on') && h.has('hud-resume', 'is-pre'));
  // The geometry, read off the built block's cascaded lengths while it still stands in pre-round.
  const rules = hudSheetRules('hudStatus.css');
  const px = (el, prop, re) => {
    const v = cssOn(rules, el, prop);
    const m = v.match(re);
    assert.ok(m, `${el._class}: ${prop} is a length in --hud-px, got ${v}`);
    return Number(m[1]);
  };
  const blockEnd = px(h.el('hud-pre__lower'), 'top', /calc\(50% \+ var\(--hud-px\) \* (\d+)\)/)
    + px(h.el('hud-pre__count'), 'height', /calc\(var\(--hud-px\) \* (\d+)\)/)
    + px(h.el('hud-pre__hint'), 'height', /calc\(var\(--hud-px\) \* (\d+)\)/)
    + px(h.el('hud-pre__hint'), 'margin-top', /calc\(var\(--hud-px\) \* (\d+)\)/);
  const preMargin = px(h.el('hud-resume__box'), 'margin-top', /calc\(var\(--hud-px\) \* (\d+)\)/);
  // The box is centred with its margin: its top sits at 50% + margin / 2 - (its height / 2).
  const boxHalf = 26;
  assert.ok(preMargin / 2 - boxHalf >= blockEnd + 8, `the box top (${preMargin / 2 - boxHalf}) clears the block's end (${blockEnd})`);
  h.game.phase = PHASE.LIVE;
  h.env.appState = 'live';
  h.frames(1);
  assert.ok(!h.has('hud-resume', 'is-pre'), 'live: back to its usual place');
  h.ok();
});

test('A6: on touch the pre-round loadout line has no key cap and says where the loadout is', opts, () => {
  const h = harness();
  let device = 'touch';
  h.ctx.input.getDevice = () => device;
  h.env.appState = 'preround';
  h.game.phase = PHASE.PREROUND;
  h.frames(1);
  // The economy (6.9): outside Demolition the kit is chosen, so the line says where the LOADOUT is.
  assert.equal(h.dom.textOf(h.el('hud-pre__hint')), 'Change loadout from the pause menu');
  device = 'kbm';
  h.frames(1);
  assert.equal(h.dom.textOf(h.el('hud-pre__hint')), 'L Loadout', 'the mouse is back: so is the key');
  // With the touch layer up the line would sit on the weapon cluster (bottom centre): it goes, and
  // the controls card names the pause button as the way to the loadout.
  assert.match(hudCss('hudTouch.css'), /\.hud-root\.is-touch \.hud-pre__hint\s*\{[^}]*display:\s*none/);
  h.ok();
});

test('A6: a touch-driven page shows no key caps anywhere in the HUD, and the weapon cards stay tappable', () => {
  const css = hudCss('hud.css');
  assert.match(css, /:root\[data-input='touch'\] \.hud-key\s*\{[^}]*display:\s*none/);
  // The cards are flex rows (no key track to drop when the caps go), and on touch each is a
  // >= 56 px tap target (hudTouch.css).
  assert.match(hudCss('hudTouch.css'), /\.hud-root\.is-touch \.hud-weapon__card\s*\{[^}]*min-height:\s*56px/);
});

test('A5: with touch the kill feed keeps three rows, under the top-right buttons and left of the right-edge column', opts, () => {
  const touch = harness();
  touch.ctx.input.isTouchEnabled = () => true;
  touch.hud.dispose();
  touch.hud.init(touch.ctx);
  touch.hud.onMatchStart(touch.game.match, mapDef);
  touch.frames(1);
  for (let i = 0; i < 8; i++) touch.emit(EV.KILL, kill({ victimName: `V${i}` }));
  touch.frames(1);
  const feed = touch.dom.byClass(touch.layer.children[0], 'hud-feed');
  assert.equal(feed.querySelectorAll('.hud-feed__row').length, 3);
  const plain = harness();
  plain.frames(1);
  assert.equal(plain.el('hud-feed').querySelectorAll('.hud-feed__row').length, 6, 'without touch: six, as before');
  const touchRules = hudSheetRules('hudTouch.css');
  // The scoreboard and pause buttons: 44 px rings (the floor the size setting only grows past),
  // centred 28 px from the top.
  assert.match(cssOn(touchRules, feed, 'top'), /^calc\(28px \+ max\(22px, 20px \* var\(--touch-scale, 1\)\) \+ \d+px\)$/, 'a touch layout rule for the feed');
  // The right-edge column (knife, grenades) keeps clear of the feed by its ring radius at 96%.
  assert.match(cssOn(touchRules, feed, 'right'), /^calc\(4% \+ max\(22px, 20px \* var\(--touch-scale, 1\)\) \+ \d+px\)$/);
  touch.ok();
  plain.ok();
});

test('A8 (v4): the controls card shows in the pre-round of a player\'s first three matches, with the player\'s own keys; a move does not put it away', opts, () => {
  const storage = fakeStorage({ 'unkneel.matchesLoaded': '1' });
  globalThis.localStorage = storage;
  try {
    const h = harness();
    const keys = { forward: 'W', left: 'A', back: 'S', right: 'D', ads: 'RMB', fire: 'LMB', reload: 'R', sprint: 'Shift', crouch: 'C', jump: 'Space', leanLeft: 'Q', leanRight: 'E', pause: 'Esc' };
    h.ctx.input.keyFor = (action) => keys[action] ?? '';
    keys.reload = 'T';
    assert.ok(!h.has('hud-intro', 'is-on'), 'not in a live round it had no pre-round in');
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.game.timeLeft = 9000;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'));
    assert.ok(!h.has('hud-intro', 'is-touch'));
    const text = h.text('hud-intro__keys');
    // firstmin-1: the essentials only (move, aim, fire, reload, crouch); the rest is Settings > Controls.
    const rows = h.el('hud-intro__keys').children.map((row) => h.dom.textOf(row.children[0]));
    assert.deepEqual(rows, ['Move', 'Aim', 'Fire', 'Reload', 'Crouch']);
    for (const gone of ['Sprint', 'Jump', 'Lean', 'Menu', 'Frag', 'Scoreboard', 'slide']) assert.doesNotMatch(text, new RegExp(gone), `small: ${gone} is left to the Controls page`);
    assert.doesNotMatch(text, /Grenade|Lethal/, 'the word the loadout uses (CONTRACT 9.12 glossary)');
    assert.match(text, /Reload T/, 'the player\'s own reload key, not the default');
    assert.match(text, /Move W A S D/);
    h.frames(120); // the crosshair settles its gap
    const steady = { ...h.dom.writes };
    h.frames(60);
    assert.deepEqual(h.dom.writes, steady, 'nothing written while it stands');
    let held = '';
    h.ctx.input.isDown = (action) => action === held;
    held = 'forward';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'a move no longer puts it away: the short pre-round is all the time it had (firstrun-1)');
    held = '';
    // The third match: once more. The fourth: never.
    storage.data['unkneel.matchesLoaded'] = '3';
    h.hud.onMatchStart(h.game.match, mapDef);
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'the third match shows it again');
    storage.data['unkneel.matchesLoaded'] = '4';
    h.hud.onMatchStart(h.game.match, mapDef);
    h.frames(1);
    assert.ok(!h.has('hud-intro', 'is-on'), 'from the fourth match on, never');
    const introRules = hudSheetRules('hudStatus.css');
    assert.equal(cssOn(introRules, h.el('hud-intro'), 'left'), '0', 'small, at the bottom left');
    assert.match(cssOn(introRules, h.el('hud-intro'), 'bottom'), /^calc\(var\(--hud-px\) \* \d+\)$/);
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

// firstrun-1: a fresh Quick Play room's pre-round is 2 s, too short to read the card; the guided prompts
// teach MOVE, LOOK, FIRE, AIM, RELOAD, SPRINT · CROUCH, SIDEARM, FRAG and SCOREBOARD, never JUMP, LEAN or
// MENU. So in a player's first three matches the card stands through the first CONTROLS_LIVE_MS of live
// play too (non-blocking, at the bottom left), moving or not, then fades.
test('A8: the card stands through the first CONTROLS_LIVE_MS of live play, moving or not, then goes; waiting for players is pre-round too', opts, () => {
  globalThis.localStorage = fakeStorage();
  try {
    assert.equal(CONTROLS_LIVE_MS, 5000);
    const h = harness();
    h.env.appState = 'preround';
    h.game.phase = PHASE.LOADING;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'waiting for players is pre-round too');
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'));
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.ctx.input.isDown = (action) => action === 'forward';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'live, and moving: still up');
    h.frames(Math.floor((CONTROLS_LIVE_MS - 200) / 16));
    assert.ok(h.has('hud-intro', 'is-on'), 'just under CONTROLS_LIVE_MS of live play');
    h.frames(20);
    assert.ok(!h.has('hud-intro', 'is-on'), 'then it goes (the sheet fades it)');
    h.frames(60);
    assert.ok(!h.has('hud-intro', 'is-on'), 'and stays away for this match');
    // A match joined live gets nothing, as before; a death in those first seconds puts it away.
    const j = harness();
    j.env.appState = 'live';
    j.game.phase = PHASE.LIVE;
    j.frames(1);
    assert.ok(!j.has('hud-intro', 'is-on'), 'joined live: no card');
    j.env.appState = 'preround';
    j.game.phase = PHASE.PREROUND;
    j.frames(1);
    assert.ok(j.has('hud-intro', 'is-on'));
    j.game.phase = PHASE.LIVE;
    j.env.appState = 'live';
    j.frames(10);
    assert.ok(j.has('hud-intro', 'is-on'));
    j.game.view.alive = false;
    j.game.state.alive = false;
    j.frames(1);
    assert.ok(!j.has('hud-intro', 'is-on'), 'dead: away');
    // A quick respawn inside the window does not bring it back (review): away for that match.
    j.game.view.alive = true;
    j.game.state.alive = true;
    j.frames(5);
    assert.ok(!j.has('hud-intro', 'is-on'), 'respawned within CONTROLS_LIVE_MS: still away');
    h.ok();
    j.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

// CI triage run 50242289932: the loop caps a frame's dt at 0.1 s, so summing it
// needed 50 live frames and stretched the 5 s to ~100 s at 0.5 FPS (SwiftShader),
// starving the guided prompts' wait.
// The window is wall clock: a few slow frames that span 5 s put the card away.
test('A8: the card\'s live window is wall clock, not capped frame dt (low FPS)', opts, () => {
  globalThis.localStorage = fakeStorage();
  try {
    const h = harness();
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'));
    /** A slow frame: 2 s of wall clock, the loop's capped 0.1 s of dt. */
    const slow = (n) => {
      for (let i = 0; i < n; i++) {
        h.ctx.debug.frame.now += 2000;
        h.hud.update(0.1, h.ctx.debug.frame);
      }
    };
    slow(5); // 10 s of pre-round: the window has not started
    assert.ok(h.has('hud-intro', 'is-on'), 'the pre-round does not eat the live window');
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'live: up');
    slow(2); // 4 s of live play
    assert.ok(h.has('hud-intro', 'is-on'), 'under 5 s of live play: still up');
    slow(1); // 6 s
    assert.ok(!h.has('hud-intro', 'is-on'), '5 s of wall clock at 0.5 FPS: away (summed dt is 0.3 s)');
    // The next match re-arms the window (reset clears the stamp).
    h.game.phase = PHASE.PREROUND;
    h.env.appState = 'preround';
    h.hud.onMatchStart(h.game.match, mapDef);
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'the next match shows it again');
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(1);
    slow(2);
    assert.ok(h.has('hud-intro', 'is-on'), 'a fresh window, not the last match\'s');
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

test('A8: a death under a jumped wall clock finishes the card and keeps it away after respawn', opts, () => {
  globalThis.localStorage = fakeStorage();
  try {
    const h = harness();
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'));
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'live: up');
    // Dead past the live deadline: the death finishes the card (the done latch), not a fresh window.
    h.game.view.alive = false;
    h.game.state.alive = false;
    h.ctx.debug.frame.now += 8000;
    h.hud.update(0.1, h.ctx.debug.frame);
    assert.ok(!h.has('hud-intro', 'is-on'), 'dead: away');
    // Respawned after a second jump: a done card stays away for the match.
    h.game.view.alive = true;
    h.game.state.alive = true;
    h.ctx.debug.frame.now += 8000;
    h.hud.update(0.1, h.ctx.debug.frame);
    assert.ok(!h.has('hud-intro', 'is-on'), 'respawned after the deadline: still away');
    h.frames(5);
    assert.ok(!h.has('hud-intro', 'is-on'), 'and stays away for the match');
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

test('A8: match reset re-arms a fresh 5 s wall-clock live window for the next match', opts, () => {
  globalThis.localStorage = fakeStorage();
  try {
    const h = harness();
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'));
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(1);
    const slow = (n) => {
      for (let i = 0; i < n; i++) {
        h.ctx.debug.frame.now += 2000;
        h.hud.update(0.1, h.ctx.debug.frame);
      }
    };
    slow(3); // 6 s: the first match's window has closed
    assert.ok(!h.has('hud-intro', 'is-on'), 'match one: the window closed');
    // The match ends and the next starts (resetAll via onMatchEnd + onMatchStart).
    h.hud.onMatchEnd();
    h.game.phase = PHASE.PREROUND;
    h.env.appState = 'preround';
    h.hud.onMatchStart(h.game.match, mapDef);
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'the next match shows it again');
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'live in the next match: up on the first frame (no stale stamp)');
    slow(2); // 4 s
    assert.ok(h.has('hud-intro', 'is-on'), 'under 5 s into the next match: still up');
    slow(1); // 6 s
    assert.ok(!h.has('hud-intro', 'is-on'), '5 s of wall clock in the next match: away');
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

test('A8: switching kbm and touch mid-window switches the content and keeps the original wall deadline', opts, () => {
  globalThis.localStorage = fakeStorage();
  try {
    const slow = (h, n) => {
      for (let i = 0; i < n; i++) {
        h.ctx.debug.frame.now += 2000;
        h.hud.update(0.1, h.ctx.debug.frame);
      }
    };
    // kbm -> touch
    const h = harness();
    let device = 'kbm';
    h.ctx.input.getDevice = () => device;
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on') && !h.has('hud-intro', 'is-touch'), 'kbm: key list');
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(1);
    slow(h, 1); // 2 s
    device = 'touch';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on') && h.has('hud-intro', 'is-touch'), 'touch mid-window: content switched, still up');
    slow(h, 1); // 4 s
    assert.ok(h.has('hud-intro', 'is-on'), 'under 5 s: still up');
    slow(h, 1); // 6 s from the live start
    assert.ok(!h.has('hud-intro', 'is-on'), 'past the original 5 s deadline: away (no re-arm)');
    h.ok();
    // touch -> kbm
    const j = harness();
    device = 'touch';
    j.ctx.input.getDevice = () => device;
    j.env.appState = 'preround';
    j.game.phase = PHASE.PREROUND;
    j.frames(1);
    assert.ok(j.has('hud-intro', 'is-on') && j.has('hud-intro', 'is-touch'), 'touch: icon list');
    j.game.phase = PHASE.LIVE;
    j.env.appState = 'live';
    j.frames(1);
    slow(j, 1); // 2 s
    device = 'kbm';
    j.frames(1);
    assert.ok(j.has('hud-intro', 'is-on') && !j.has('hud-intro', 'is-touch'), 'kbm mid-window: content switched, still up');
    slow(j, 1); // 4 s
    assert.ok(j.has('hud-intro', 'is-on'), 'under 5 s: still up');
    slow(j, 1); // 6 s from the live start
    assert.ok(!j.has('hud-intro', 'is-on'), 'past the original 5 s deadline: away (no re-arm)');
    j.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

// Re-review LOW: a hidden tab stops rAF while the server match keeps running; the first frame back
// has a wall-clock jump past CONTROLS_LIVE_MS, so the card goes then (CONTRACT 9.13: the first 5 s of
// live play).
test('A8: a hidden-tab wall-clock jump while live and shown puts the card away on the first frame back', opts, () => {
  globalThis.localStorage = fakeStorage();
  try {
    const h = harness();
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'));
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'live: up');
    // The tab was hidden for 30 s: the first frame back carries that jump.
    h.ctx.debug.frame.now += 30000;
    h.hud.update(0.1, h.ctx.debug.frame);
    assert.ok(!h.has('hud-intro', 'is-on'), 'first frame back past 5 s: away');
    h.frames(2);
    assert.ok(!h.has('hud-intro', 'is-on'), 'and stays away for the match');
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

// CONTRACT 9.13: the 5 s window is wall clock across a disconnect or a round break inside it,
// not accumulated live play; the first frame back can already be past the deadline.
test('A8: a disconnect gap counts against the live window; the first frame back puts the card away', opts, () => {
  globalThis.localStorage = fakeStorage();
  try {
    const h = harness();
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'));
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'live: up');
    // Disconnected: no HUD ticks run while 30 s of wall clock pass.
    h.env.appState = 'disconnected';
    h.ctx.debug.frame.now += 30000;
    // Resumed: the first HUD frame back carries the jump and finishes the card.
    h.env.appState = 'live';
    h.hud.update(0.1, h.ctx.debug.frame);
    assert.ok(!h.has('hud-intro', 'is-on'), 'first frame back past 5 s: away');
    h.frames(2);
    assert.ok(!h.has('hud-intro', 'is-on'), 'and stays away for the match');
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

test('A8: a round break counts against the live window; the first live frame back puts the card away', opts, () => {
  globalThis.localStorage = fakeStorage();
  try {
    const h = harness();
    const slow = (n) => {
      for (let i = 0; i < n; i++) {
        h.ctx.debug.frame.now += 2000;
        h.hud.update(0.1, h.ctx.debug.frame);
      }
    };
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'));
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'live: up');
    slow(1); // 2 s of live play
    assert.ok(h.has('hud-intro', 'is-on'), 'under 5 s of live play: still up');
    // The round breaks: 10 s of wall clock in PREROUND, the HUD still ticking.
    h.game.phase = PHASE.PREROUND;
    h.env.appState = 'preround';
    slow(5);
    // Back live: the original 5 s deadline already passed during the break.
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.hud.update(0.1, h.ctx.debug.frame);
    assert.ok(!h.has('hud-intro', 'is-on'), 'first live frame back past the original deadline: away');
    h.frames(2);
    assert.ok(!h.has('hud-intro', 'is-on'), 'and stays away for the match');
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

test('A8: touch gets the buttons\' icons with their names; a gamepad gets the pad list; autoplay gets nothing', opts, () => {
  const storage = fakeStorage();
  globalThis.localStorage = storage;
  try {
    const h = harness();
    let device = 'touch';
    h.ctx.input.getDevice = () => device;
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on') && h.has('hud-intro', 'is-touch'));
    const icons = h.el('hud-intro__touch').querySelectorAll('svg');
    assert.ok(icons.length >= 5, `an icon per button (${icons.length})`);
    const touchText = h.text('hud-intro__touch');
    // firstmin-1: the essentials, and where the menu (and the loadout) is.
    for (const word of ['Fire', 'Aim', 'Reload', 'Crouch', 'Menu & loadout', 'move', 'look']) assert.match(touchText, new RegExp(word), word);
    for (const gone of ['Jump', 'Knife', 'Tactical', 'Frag', 'Lean']) assert.doesNotMatch(touchText, new RegExp(gone), gone);
    assert.doesNotMatch(touchText, /Grenade|Lethal/);
    device = 'gamepad';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on') && h.has('hud-intro', 'is-pad') && !h.has('hud-intro', 'is-touch'), 'gamepad mid-window: pad content switched, still up (not the keyboard list)');
    const padRows = h.el('hud-intro__pad').children;
    assert.ok(padRows.length === 6 && padRows.every((r) => !r.classList.contains('is-hidden')), 'the pad rows are shown for a gamepad');
    const auto = harness({ params: { autoplay: true } });
    auto.env.appState = 'preround';
    auto.game.phase = PHASE.PREROUND;
    auto.frames(1);
    assert.ok(!auto.has('hud-intro', 'is-on'), 'automated runs never see it');
    h.ok();
    auto.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

test('A8: a gamepad in the first three matches gets the pad list, not the keys; switching devices switches the content back', opts, () => {
  globalThis.localStorage = fakeStorage();
  try {
    const h = harness();
    let device = 'gamepad';
    h.ctx.input.getDevice = () => device;
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on') && h.has('hud-intro', 'is-pad') && !h.has('hud-intro', 'is-touch'), 'gamepad: card up with the pad list');
    const pad = h.el('hud-intro__pad');
    assert.ok(pad, 'the pad list is mounted');
    const rows = pad.children;
    assert.deepEqual(rows.map((r) => h.dom.textOf(r.children[0])), ['Move', 'Fire', 'Aim', 'Reload', 'Crouch', 'Menu'], 'the pad essentials, in order');
    assert.ok(rows.every((r) => !r.classList.contains('is-hidden')), 'pad rows shown for a gamepad');
    const padText = h.dom.textOf(pad);
    for (const shown of ['Left stick', 'RT', 'LT', 'Reload X', 'Crouch B', 'Menu Start']) assert.match(padText, new RegExp(shown.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), shown);
    // Steady: the per-frame pad-row flags write nothing while the device stands.
    h.frames(120);
    const steady = { ...h.dom.writes };
    h.frames(60);
    assert.deepEqual(h.dom.writes, steady, 'nothing written while it stands');
    // kbm again: the pad rows hide, the key list is the content.
    device = 'kbm';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on') && !h.has('hud-intro', 'is-pad') && !h.has('hud-intro', 'is-touch'), 'kbm: key list again');
    assert.ok(rows.every((r) => r.classList.contains('is-hidden')), 'pad rows hidden again for kbm');
    // Touch, then the pad again: content follows the last-used device, as kbm/touch already did.
    device = 'touch';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-touch') && !h.has('hud-intro', 'is-pad'), 'touch: icon list again');
    assert.ok(rows.every((r) => r.classList.contains('is-hidden')), 'pad rows hidden for touch');
    device = 'gamepad';
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on') && h.has('hud-intro', 'is-pad') && !h.has('hud-intro', 'is-touch'), 'gamepad again: pad list again');
    assert.ok(rows.every((r) => !r.classList.contains('is-hidden')), 'pad rows shown again for a gamepad');
    // The sheet mirrors the touch rules: pad hides the keyboard list, non-pad hides the pad list.
    // (The last device above is gamepad, so the card stands in is-pad here; kbm flips it back.)
    const introRules = hudSheetRules('hudStatus.css');
    assert.equal(cssOn(introRules, h.el('hud-intro__keys'), 'display'), 'none', 'is-pad hides the keyboard list');
    device = 'kbm';
    h.frames(1);
    assert.equal(cssOn(introRules, pad, 'display'), 'none', 'non-pad hides the pad list');
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

test('A8: past three matches means never (and so does the old one-time flag), and storage that throws is survived', opts, () => {
  globalThis.localStorage = fakeStorage({ 'unkneel.matchesLoaded': '1', 'unkneel.controlsSeen': '1' });
  try {
    const h = harness();
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(!h.has('hud-intro', 'is-on'));
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  try {
    const h = harness();
    h.env.appState = 'preround';
    h.game.phase = PHASE.PREROUND;
    h.frames(1);
    assert.ok(h.has('hud-intro', 'is-on'), 'blocked storage: shown');
    h.game.phase = PHASE.LIVE;
    h.env.appState = 'live';
    h.frames(Math.ceil(CONTROLS_LIVE_MS / 16) + 2);
    assert.ok(!h.has('hud-intro', 'is-on'));
    h.ok();
  } finally {
    delete globalThis.localStorage;
  }
});

test('A8: the card is cinematic minimal: a hairline and tracked type, no glass', opts, () => {
  const h = harness();
  assert.ok(h.el('hud-intro'), 'the card is built');
  // Kept as a pin: sheet-wide absence of glass is a census, not a value on the card element.
  assert.equal(/backdrop-filter/.test(hudCss('hudStatus.css')), false);
  const ruleEl = h.el('hud-intro__rule');
  assert.ok(ruleEl, 'the hairline is built');
  assert.match(cssOn(hudSheetRules('hudStatus.css'), ruleEl, 'height'), /^(var\(--hud-line\)|1px)$/);
  h.ok();
});

// ------------------------------------------------- the premium HUD (phase 1) ---
// Direction 1's layout and type in the direction-3 palette: bare Barlow numerals with a tight
// dark outline, 5 px bars, small plates only where text sits on unknown pixels (the kill feed),
// and the teal accent kept for the score popup and your own kill feed line.

/** The body of the rule whose selector is exactly `selector` in a HUD sheet. */
function hudRule(name, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = hudCss(name).match(new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : null;
}

test('score popup: a kill of yours reads "Eliminated NAME" under the total', opts, () => {
  const h = harness();
  const rows = () => h.el('hud-poplist').querySelectorAll('.hud-poplist__row').filter((r) => !r.classList.contains('is-free'));
  h.emit(EV.KILL, kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimId: 4, victimName: 'Brandt', victimRelation: 'hostile' }));
  h.emit(EV.SCORE_POPUP, { points: SCORE.KILL, label: 'KILL', medals: [] });
  h.frames(1);
  assert.equal(h.dom.textOf(rows()[0]), `+${SCORE.KILL} Eliminated Brandt`);
  assert.equal(h.text('hud-pop__total'), `+ ${SCORE.KILL}`);
  h.emit(EV.KILL, kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimId: 5, victimName: 'Quill', victimRelation: 'hostile', headshot: true }));
  // the game sends a headshot kill as two lines (streaks): the headshot's own points, then the kill, named, over it
  h.emit(EV.SCORE_POPUP, { points: SCORE.HEADSHOT, label: 'HEADSHOT', medals: [] });
  h.emit(EV.SCORE_POPUP, { points: SCORE.KILL, label: 'KILL', medals: ['headshot'] });
  h.frames(1);
  assert.equal(h.dom.textOf(rows()[0]), `+${SCORE.KILL} Eliminated Quill`);
  assert.equal(h.dom.textOf(rows()[1]), `+${SCORE.HEADSHOT} Headshot`);
  // A name is used once: a popup with no kill of yours before it says what it is.
  h.emit(EV.SCORE_POPUP, { points: SCORE.KILL, label: 'KILL', medals: [] });
  h.frames(1);
  assert.equal(h.dom.textOf(rows()[0]), `+${SCORE.KILL} Kill`);
  // Someone else's kill names nobody in your popup; an assist keeps its word.
  h.emit(EV.KILL, kill());
  h.emit(EV.SCORE_POPUP, { points: SCORE.KILL, label: 'KILL', medals: [] });
  h.frames(1);
  assert.equal(h.dom.textOf(rows()[0]), `+${SCORE.KILL} Kill`);
  h.emit(EV.SCORE_POPUP, { points: SCORE.ASSIST, label: 'ASSIST', medals: [] });
  h.frames(1);
  assert.equal(h.dom.textOf(rows()[0]), `+${SCORE.ASSIST} Assist`);
  h.ok();
});

test('weapon selector: the silhouette leads the name on each card, the counts read "30 / 90" beside it', opts, () => {
  const h = harness();
  const card = h.el('hud-weapon__cards').querySelectorAll('.hud-weapon__card')[0];
  const glyphAt = [...card.children].findIndex((n) => n.classList.contains('hud-weapon__cardglyph'));
  const nameAt = [...card.children].findIndex((n) => n.classList.contains('hud-weapon__cardnamecol'));
  assert.ok(glyphAt >= 0 && nameAt > glyphAt, 'the silhouette sits before the name');
  assert.match(hudRule('hudVitals.css', '.hud-weapon__cardres::before'), /content:\s*'\/'/);
  assert.match(hudRule('hudVitals.css', '.hud-vitals__num::after'), /content:\s*'Health'/, '"72 HEALTH": the word after the number');
  h.ok();
});

test('the clean HUD look: its own palette, no plates, no key caps, corner shading, brass for warnings only', opts, () => {
  const h = harness();
  h.frames(1);
  const rules = hudSheetRules('hud.css', 'hudCombat.css', 'hudVitals.css');
  assert.equal(cssOn(rules, h.root, '--hud-accent'), '#c9a66b', 'one muted brass accent');
  assert.equal(cssOn(rules, h.root, '--hud-friend'), '#9fb6cc', 'muted team blue');
  assert.equal(cssOn(rules, h.root, '--hud-foe'), '#cf8f84', 'muted team red');
  assert.equal(cssOn(rules, h.root, '--hud-shadow'), '0 0 1px rgba(0, 0, 0, 0.9), 0 1px 2px rgba(0, 0, 0, 0.55)', 'a tight dark edge, no wide halo');
  assert.equal(cssOn(rules, h.root, 'text-shadow'), 'none', 'nothing inherits a shadow: only static text asks for one');
  assert.equal(cssOn(rules, h.root, 'font-family'), 'var(--bl-font-display)', 'the face is the token (capitals: the HUD is set in them)');
  const ownSide = h.el('hud-score').querySelectorAll('.hud-score__side--own')[0];
  assert.ok(ownSide, 'your score side is built');
  assert.equal(cssOn(rules, ownSide, 'grid-template-areas'), `'label num' 'bar bar'`, 'each side: the name and the score over its line');
  assert.equal(cssOn(rules, h.el('hud-score').querySelectorAll('.hud-score__side--foe')[0], 'grid-template-areas'), `'num label' 'bar bar'`);
  const ownBarI = ownSide.querySelectorAll('.hud-score__bar > i')[0];
  assert.ok(ownBarI, 'your score bar fill is built');
  assert.equal(cssOn(rules, ownBarI, 'transform-origin'), 'right center', 'your line fills toward the clock');
  // A kill of yours: the row, its box and your name in it.
  h.emit(EV.KILL, kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimId: 4, victimName: 'Marlow', victimRelation: 'hostile' }));
  h.frames(1);
  const row = h.el('hud-feed').querySelectorAll('.hud-feed__row').filter((r) => !r.classList.contains('is-free')).at(-1);
  const box = h.dom.byClass(row, 'hud-feed__box');
  assert.ok(box, 'the feed row box is built');
  assert.equal(cssOn(rules, box, 'background'), 'none', 'no plates in the kill feed');
  assert.equal(cssOn(rules, box, 'border-radius'), '0');
  // A narrow window or Large: the lines stop short of the score (half width 182) and the names ellipsize.
  assert.equal(cssOn(rules, h.el('hud-feed'), 'width'), 'min(calc(var(--hud-px) * 420), calc(50% - var(--hud-px) * 218))');
  const selfName = box.querySelectorAll('.hud-feed__name')[0];
  assert.ok(selfName.classList.contains('is-self'), 'your name wears is-self');
  assert.equal(cssOn(rules, selfName, 'min-width'), '0');
  const scoreHalf = (2 * Number(cssOn(rules, ownSide, 'width').match(/calc\(var\(--hud-px\) \* (\d+)\)/)[1]) + Number(cssOn(rules, h.el('hud-score__clock'), 'min-width').match(/calc\(var\(--hud-px\) \* (\d+)\)/)[1])) / 2;
  assert.ok(218 - 28 >= scoreHalf, `the feed's reserve (218 - the 28 margin) covers the score's half width ${scoreHalf}`);
  assert.equal(cssOn(rules, selfName, 'color'), 'var(--hud-text)', 'your own name: full ink, no colour');
  assert.equal(cssOn(rules, h.el('hud-pop__total'), 'color'), 'var(--hud-text)', 'a quiet score popup');
  const keyEl = h.root.querySelectorAll('.hud-key')[0];
  assert.ok(keyEl, 'a key letter is built');
  assert.equal(cssOn(rules, keyEl, 'background'), 'none', 'no key caps: the key is a quiet letter');
  assert.equal(cssOn(rules, keyEl, 'box-shadow'), 'none');
  // Behaviour, not the loop's source text (Tier 6.1): the four corner scrims are built
  // (each standing on its radial gradient), and the top centre gets none (polish 5: a soft
  // oval there read as a smudge on a bright sky; its text carries the outline instead —
  // tests/uishell-first-session.test.js).
  for (const corner of ['tl', 'tr', 'bl', 'br']) {
    const el = h.el(`hud-scrim--${corner}`);
    assert.ok(el, `corner shading ${corner} is built`);
    assert.ok(el.classList.contains('hud-scrim'), `corner shading ${corner} wears the scrim class`);
    assert.match(cssOn(rules, el, 'background'), /radial-gradient\(/, `corner shading ${corner}`);
  }
  assert.equal(h.el('hud-scrim--tc'), null, 'the top centre stands on no soft oval');
  // Kept as a parsed census: an unused .hud-scrim--tc rule would do no harm behaviourally, so
  // its absence is sheet hygiene, judged off the parsed selectors.
  assert.equal(rules.some((r) => r.selectors.some((s) => s.includes('hud-scrim--tc'))), false);
  h.ok();
  assert.equal(cssOn(rules, h.el('hud-vitals__bar'), 'height'), 'var(--hud-line)', 'the health line is 2 px');
  // The teal of the menus is not in the HUD; the brass marks a warning on the open view, and one thing
  // more (polish 3, the brief's accent hairline): the 1 px line under your own kill in the feed, as
  // Valorant marks the player's own kills. Both are token censuses over the parsed declarations
  // (which selectors carry the brass has no per-element behavioural equivalent).
  const sheets = ['hud.css', 'hudVitals.css', 'hudCombat.css', 'hudStatus.css', 'hudPanels.css', 'hudBoard.css', 'hudTouch.css'];
  for (const name of sheets) {
    assert.equal(hudSheetRules(name).some((r) => [...r.decls].some(([p, d]) => p.includes('--bl-color-accent') || d.value.includes('--bl-color-accent'))), false, `${name}: no teal`);
  }
  const accentRules = rules.filter((r) => [...r.decls.values()].some((d) => d.value.includes('var(--hud-accent)'))).flatMap((r) => r.selectors);
  assert.deepEqual(accentRules.sort(), [
    // streaks: a rare medal's word in the killfeed, read by the whole lobby
    '.hud-feed__line', '.hud-feed__tag', '.hud-hint--empty .hud-hint__text', '.hud-hint--low', '.hud-hitdmg.is-head .hud-hitdmg__num', '.hud-net__stat.is-warn .hud-net__num',
    '.hud-vitals__stamina.is-winded > .hud-vitals__sfill', '.hud-weapon__card::before', '.hud-weapon__card.is-active .hud-weapon__chev', '.hud-weapon__card.is-low .hud-weapon__cardmag',
  ].sort(), `accent rules: ${rules.join(' | ')}`);
});

test('text shadows only on static text: the ticking numbers and every box around them have none', () => {
  // What ticks during play (the magazine, health, the ping, the bearing, countdowns), and the boxes
  // that hold it (a shadow there would be inherited). One exception: the match clock changes once a
  // second, so its tight edge repaints once a second, and without it the clock is lost on the
  // brightest Drydock sky.
  assert.match(hudRule('hud.css', '.hud-score__time'), /text-shadow:\s*var\(--hud-outline\)/, 'the clock reads on a noon sky (the outline: polish 5)');
  const ticking = new Set([
    '.hud-root', '.hud-fade', '.hud-top', '.hud-score', '.hud-score__clock', '.hud-compass', '.hud-compass__read',
    '.hud-net', '.hud-net__stat', '.hud-net__num', '.hud-vitals', '.hud-vitals__col', '.hud-vitals__num', '.hud-weapon', '.hud-weapon__cards',
    '.hud-weapon__card', '.hud-weapon__cardammo', '.hud-weapon__cardmag', '.hud-pre__lower', '.hud-pre__count', '.hud-pre__num', '.hud-death',
    '.hud-death__panel', '.hud-death__hp', '.hud-death__spawn', '.hud-death__hpnum', '.hud-death__spawnnum',
    '.hud-practice', '.hud-practice__stat', '.hud-practice__num',
  ]);
  const sheets = ['hud.css', 'hudVitals.css', 'hudCombat.css', 'hudStatus.css', 'hudPanels.css', 'hudBoard.css', 'hudTouch.css'];
  for (const name of sheets) {
    for (const m of hudCss(name).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const shadow = m[2].match(/(?:^|;)\s*text-shadow:\s*([^;]+)/);
      if (!shadow || shadow[1].trim() === 'none') continue;
      for (const sel of m[1].split(',').map((x) => x.trim().split(/\s+|>/).filter(Boolean).pop())) {
        const bare = sel.replace(/\.is-[\w-]+/g, '');
        assert.equal(ticking.has(bare), false, `${name}: ${m[1].trim()} puts a text shadow on ticking text`);
      }
    }
  }
});

test('top centre: the status line never reaches the compass bearing, at any HUD size, down to a phone on its side', async () => {
  const { HUD_SIZE_SCALE } = await import('../shared/hudSize.js');
  // The stack at the top: .hud-top (its top margin) holds the score, a gap, then the compass with
  // the bearing under its tape. The score's height is its clock column (the 28 px clock over the
  // goal) or its sides (number, row gap, hairline), whichever is taller; at least the clock's
  // min-height. The status line stands at 18.5% of the height, or lower when the stack reaches it.
  const n = (sheet, sel, prop) => {
    const m = hudRule(sheet, sel).match(new RegExp(`(?:^|;|\\s)${prop}:\\s*calc\\(var\\(--hud-px\\) \\* ([\\d.]+)\\)`));
    assert.ok(m, `${sel} ${prop} is a length in --hud-px`);
    return Number(m[1]);
  };
  const root = hudRule('hud.css', '.hud-root');
  const tokens = rootVarsAt(new URL('../shared/ui/tokens.css', import.meta.url));
  // box(): font-size var * line-height var, both resolved against the token map (rootVarsAt
  // resolves one var() level). The old size() read the --hud-px calc off .hud-root, but the
  // root rule declares font sizes in px tokens now (46px/28px) — reading px directly is the
  // same number the calc carried. A bare px size (no var) reads as itself.
  const pxOf = (v) => {
    const name = /^var\((--[\w-]+)\)$/.exec(v.trim())?.[1] || v.trim();
    const t = (tokens.get(name) ?? name).trim();
    const px = /^([\d.]+)px$/.exec(t);
    if (px) return Number(px[1]);
    const calc = /calc\(var\(--hud-px\) \* ([\d.]+)\)/.exec(root.match(new RegExp(`${name.slice(4, -1)}:\\s*calc\\(var\\(--hud-px\\) \\* (\\d+)\\)`))?.[0] || '');
    return calc ? Number(calc[1]) : NaN;
  };
  const size = pxOf;
  const lead = (v) => Number(tokens.get(/^var\((--[\w-]+)\)$/.exec(v.trim())?.[1] || v.trim()) ?? v);
  const box = (sheet, sel) => {
    const r = hudRule(sheet, sel);
    return size(r.match(/font-size:\s*([^;]+);/)[1]) * lead(r.match(/line-height:\s*([^;]+);/)[1]);
  };
  const clock = Math.max(n('hud.css', '.hud-score__clock', 'min-height'), box('hud.css', '.hud-score__time') + n('hud.css', '.hud-score__limit', 'margin-top') + box('hud.css', '.hud-score__limit'));
  const sides = box('hud.css', '.hud-score__num') + n('hud.css', '.hud-score__side', 'row-gap') + 4; // the hairline, 2 px (4 px at 4K)
  const score = Math.max(clock, sides);
  const bearing = n('hud.css', '.hud-top', 'top') + score + n('hud.css', '.hud-top', 'gap') + n('hud.css', '.hud-compass__read', 'top') + box('hud.css', '.hud-compass__read');
  // Polish 1: the announcements are one compact line right under the compass (the score bar's
  // stack), not a 760 px band over the top-centre sightline: small type, its own width, at most 420.
  const status = hudRule('hudStatus.css', '.hud-status');
  const top = status.match(/top:\s*calc\(var\(--hud-px\) \* ([\d.]+)\)/);
  assert.ok(top, 'the status line stands right under the top stack, in --hud-px');
  assert.doesNotMatch(status, /18\.5%/, 'no longer at a share of the height (lower on a tall screen)');
  const pad = Number(status.match(/padding:\s*calc\(var\(--hud-px\) \* ([\d.]+)\)/)[1]);
  const maxW = Number(status.match(/max-width:\s*calc\(var\(--hud-px\) \* ([\d.]+)\)/)[1]);
  assert.ok(maxW <= 420, `compact: at most 420 px wide at Medium (${maxW})`);
  assert.doesNotMatch(status, /(?:^|;|\s)width:\s*calc\(var\(--hud-px\) \* 760\)/, 'never the old full band');
  const title = box('hudStatus.css', '.hud-status__title');
  for (const [w, h] of [[1366, 768], [1366, 650], [1280, 720], [1920, 1080], [3840, 2160], [1024, 600], [844, 390], [568, 320]]) {
    for (const [name, s] of Object.entries(HUD_SIZE_SCALE)) {
      const u = hudScaleFor(w, h) * s;
      const text = (Number(top[1]) + pad) * u;
      assert.ok(text >= bearing * u + 4, `${w} x ${h} ${name}: the status text starts at ${text.toFixed(1)}, the bearing ends at ${(bearing * u).toFixed(1)}`);
      // Clear of the aim point: the whole line ends in the upper third, well above the crosshair.
      const bottom = (Number(top[1]) + 2 * pad) * u + title;
      if (h >= 600) assert.ok(bottom <= h / 3 - 16, `${w} x ${h} ${name}: the line ends at ${bottom.toFixed(1)}, above the upper third's edge (${(h / 3).toFixed(0)})`);
    }
  }
  assert.match(hudRule('hudStatus.css', '.hud-status__title'), /font-size:\s*var\(--bl-size-label\)/, 'small type: the label size');
});

test('around the aim point nothing crosses the damage ring at any HUD size: the hints inside it, the score popup and the medal stamp outside', async () => {
  const { DAMAGE_RING } = await import('../client/src/ui/hud/damage.js');
  const { HUD_SIZE_SCALE } = await import('../shared/hudSize.js');
  // The ring is on the canvas scale (--hud-px0): svg units to px0, its inner and outer edges with the keyline.
  assert.match(hudRule('hudCombat.css', '.hud-dmg__arc > svg'), new RegExp(`width:\\s*calc\\(var\\(--hud-px0\\) \\* ${DAMAGE_RING.box}\\)`));
  const unit = DAMAGE_RING.box / DAMAGE_RING.view;
  const inner = (DAMAGE_RING.radius - DAMAGE_RING.keyline / 2) * unit;
  const outer = (DAMAGE_RING.outer + DAMAGE_RING.keyline / 2) * unit;
  const two = (sel, sign) => {
    const m = hudRule('hudCombat.css', sel).match(new RegExp(`top:\\s*calc\\(50% \\${sign} max\\(var\\(--hud-px0\\) \\* ([\\d.]+), var\\(--hud-px\\) \\* ([\\d.]+)\\)\\)`));
    assert.ok(m, `${sel}: placed in --hud-px0 or --hud-px, whichever is further out`);
    return [Number(m[1]), Number(m[2])];
  };
  const [popA, popB] = two('.hud-pop', '+');
  // the medal stamp (streaks, hudMedals.css) stands below the score lines: placed the same way, further out
  const stampCss = sheetAt(new URL('../client/src/ui/hud/hudMedals.css', import.meta.url));
  const st = stampCss.match(/\.hud-stamp\s*\{[^}]*top:\s*calc\(50% \+ max\(var\(--hud-px0\) \* ([\d.]+), var\(--hud-px\) \* ([\d.]+)\)\)/);
  assert.ok(st, 'the stamp: placed in --hud-px0 or --hud-px, whichever is further out');
  const [stA, stB] = [Number(st[1]), Number(st[2])];
  const hintTop = Number(hudRule('hudCombat.css', '.hud-hints').match(/top:\s*calc\(50% \+ var\(--hud-px\) \* ([\d.]+)\)/)[1]);
  const hintH = Number(hudRule('hudCombat.css', '.hud-hint').match(/height:\s*calc\(var\(--hud-px\) \* ([\d.]+)\)/)[1]);
  const barGap = Number(hudRule('hudCombat.css', '.hud-hint__bar.hud-bar').match(/top:\s*calc\(100% \+ var\(--hud-px\) \* ([\d.]+)\)/)[1]);
  for (const [name, size] of Object.entries(HUD_SIZE_SCALE)) {
    // In px0 units: the HUD's own lengths are px0 x size.
    const popTop = Math.max(popA, popB * size);
    assert.ok(popTop >= outer + 4, `${name}: the score popup starts at ${popTop}, clear of the ring's outer edge ${outer.toFixed(1)}`);
    const popEnd = Math.max(popA, popB * size) + (18 + 16 * 4) * size;
    const stTop = Math.max(stA, stB * size);
    assert.ok(stTop >= popEnd - 1e-9, `${name}: the stamp starts at ${stTop}, under the score lines (${popEnd})`);
    const hintBottom = (hintTop + hintH + barGap) * size + 1;
    assert.ok(hintBottom <= inner - 4, `${name}: the hint line and its meter end at ${hintBottom.toFixed(1)}, inside the ring (${inner.toFixed(1)})`);
  }
  // Dead, the popup moves up into the space the crosshair left, by the same unit it was placed in.
  assert.match(hudCss('hudCombat.css'), /\.hud-root\.is-dead \.hud-pop\s*\{[^}]*transform:\s*translate3d\(0, calc\(-1 \* max\(var\(--hud-px0\) \* \d+, var\(--hud-px\) \* \d+\)\), 0\)/);

});

test('motion by transform and opacity only: the HUD and pause sheets and the HUD pulses animate nothing else', () => {
  const sheets = ['hud.css', 'hudVitals.css', 'hudCombat.css', 'hudStatus.css', 'hudPanels.css', 'hudBoard.css'].map(hudCss);
  sheets.push(sheetAt(new URL('../client/src/ui/shell/pause.css', import.meta.url)));
  for (const css of sheets) {
    for (const m of css.matchAll(/(?:^|[;{\s])transition:\s*([^;]+);/g)) {
      for (const part of m[1].split(',')) {
        const prop = part.trim().split(/\s+/)[0];
        assert.ok(['opacity', 'transform', 'visibility', 'none'].includes(prop), `transition of ${prop}: ${m[1]}`);
      }
    }
    for (const m of css.matchAll(/@keyframes[^{]+\{([\s\S]*?\})\s*\}/g)) {
      for (const d of m[1].matchAll(/([\w-]+)\s*:/g)) assert.ok(['opacity', 'transform'].includes(d[1]), `keyframes animate ${d[1]}`);
    }
  }
  // Kept as a pin: an exhaustive call-site lint — driving the widgets cannot prove no other
  // pulse() call animates a layout property (util.pulse forwards keyframes to el.animate).
  for (const name of ['vitals.js', 'weapon.js', 'header.js', 'popups.js', 'hints.js', 'crosshair.js', 'damage.js', 'deathCard.js', 'status.js', 'list.js', 'chat.js']) {
    const js = textAt(new URL(`../client/src/ui/hud/${name}`, import.meta.url));
    for (const m of js.matchAll(/pulse\([^,]+,\s*(\[[^\]]*\])/g)) {
      for (const key of m[1].matchAll(/([a-zA-Z]+)\s*:/g)) assert.ok(['opacity', 'transform', 'offset'].includes(key[1]), `${name}: a pulse animates ${key[1]}`);
    }
  }
});

test('Medium measures the Archivo HUD: the magazine 46, the other numerals 28, names 14 and labels 12 px at 1366 x 768, nothing under 12', () => {
  const at768 = hudScaleFor(1366, 768);
  const at1080 = hudScaleFor(1920, 1080);
  assert.equal(at768, 1, 'Medium on a 1366 x 768 laptop is the drawn size');
  const root = hudRule('hud.css', '.hud-root');
  const unit = (name) => Number(root.match(new RegExp(`${name}:\\s*calc\\(var\\(--hud-px\\) \\* (\\d+)\\)`))[1]);
  const sizes = { 'var(--bl-size-hud-l)': unit('--bl-size-hud-l'), 'var(--bl-size-hud-m)': unit('--bl-size-hud-m'), 'var(--bl-size-text)': unit('--bl-size-text'), 'var(--bl-size-label)': unit('--bl-size-label') };
  assert.deepEqual(Object.values(sizes), [46, 28, 14, 12]);
  // The magazine is the big figure, health a step under it (55.2 and 33.6 px at 1080p).
  assert.equal(hudRule('hudVitals.css', '.hud-weapon__card.is-active .hud-weapon__cardmag').match(/font-size:\s*([^;]+);/)[1], 'var(--bl-size-hud-l)');
  assert.equal(hudRule('hudVitals.css', '.hud-vitals__num').match(/font-size:\s*([^;]+);/)[1], 'var(--bl-size-hud-m)');
  assert.ok(Math.abs(46 * at1080 - 55.2) < 1e-9 && Math.abs(28 * at1080 - 33.6) < 1e-9);
  // Every font size in the HUD is one of the four, at least 12 px on a 1366 x 768 laptop at Medium.
  // Small and a small window scale the type with the boxes it sits in (a floored label overlapped
  // its neighbours in the death card at 844 x 390).
  const sheets = ['hud.css', 'hudVitals.css', 'hudCombat.css', 'hudStatus.css', 'hudPanels.css', 'hudBoard.css', 'hudTouch.css'];
  // The one exception: the touch-scoped 16 px face on the chat input (iOS Safari zooms a focused
  // field under 16 px), which is a browser-zoom guard, not a type size. It may live in hudPanels.css
  // alone, and nowhere else.
  const touchGuard = /:root\[data-input='touch'\]\s+\.hud-chat__input\s*\{[^}]*\}/;
  for (const name of sheets) {
    const css = hudCss(name).replace(touchGuard, (block) => {
      assert.equal(name, 'hudPanels.css', 'the chat input zoom guard lives in the HUD panel sheet');
      assert.match(block, /font-size:\s*16px/);
      return '';
    });
    for (const m of css.matchAll(/(?:^|[;{\s])font-size:\s*([^;]+);/g)) {
      const v = m[1].trim();
      if (v === 'inherit') continue;
      assert.ok(v in sizes, `${name}: font-size ${v} is not a HUD size`);
      assert.ok(sizes[v] * at768 >= 12, `${name}: ${v} is ${sizes[v] * at768} px at 1366 x 768`);
    }
  }
  assert.match(root, /--bl-size-label:\s*calc\(var\(--hud-px\) \* 12\)/);
  assert.match(root, /--bl-size-text:\s*calc\(var\(--hud-px\) \* 14\)/);
  assert.match(root, /--hud-px:\s*calc\(1px \* var\(--hud-k\) \* var\(--hud-size\)\)/, 'the HUD size multiplies every HUD length');
  assert.match(root, /--hud-px0:\s*calc\(1px \* var\(--hud-k\)\)/);
  assert.match(hudRule('hudCombat.css', '.hud-cross'), /--xh-px:\s*var\(--hud-px0\)/, 'the crosshair keeps its own size');
});

test('death card: with the mouse captured its loadout line is a key prompt (nothing to click); a free cursor (Esc, touch) gets the button; a pad, the pause menu', opts, () => {
  const h = harness();
  const line = () => h.el('hud-death__loadout');
  const opens = () => h.emitted.filter(([name]) => name === EV.UI_OPEN_PANEL).length;
  let locked = true;
  let device = 'kbm';
  h.ctx.input.isPointerLocked = () => locked;
  h.ctx.input.getDevice = () => device;
  h.game.view.alive = false;
  h.game.death = { killerId: 4, killerName: 'Marlow', cause: 'kr7', causeName: causeName('kr7'), headshot: false, killerHp: 80, respawnAt: h.game.serverTime + 3000 };
  h.frames(1);
  // Captured (the death keeps the lock: no click to play again at the respawn): the key and LOADOUT.
  assert.ok(line().classList.contains('is-prompt'), 'a prompt, not a button');
  assert.equal(line().disabled, true, 'nothing that cannot be clicked looks or acts clickable');
  assert.equal(h.dom.textOf(line()), 'L Loadout');
  const before = opens();
  line().fire('click');
  assert.equal(opens(), before, 'a prompt opens nothing by a click');
  h.emit(EV.INPUT_ACTION, { action: 'loadout', down: true });
  assert.equal(opens(), before + 1, 'the key opens the board');
  // Esc while dead frees the cursor: the same line becomes the button, at once.
  locked = false;
  h.env.mode = 'ui';
  h.frames(1);
  assert.ok(!line().classList.contains('is-prompt'));
  assert.equal(line().disabled, false);
  assert.equal(h.dom.textOf(line()), 'L Change loadout', 'a free cursor: the button, and it says what it does');
  line().fire('click');
  assert.equal(opens(), before + 2, 'a click on the button opens the board');
  // Touch never takes the lock: a button to tap.
  device = 'touch';
  h.frames(1);
  assert.ok(!line().classList.contains('is-prompt'));
  // Autoplay: the game without a lock, the cursor free: the button.
  device = 'kbm';
  h.env.mode = 'game';
  h.frames(1);
  assert.ok(!line().classList.contains('is-prompt'), 'unlocked in play (autoplay): still a button');
  // A pad has no loadout button (no pad legend yet): the prompt says where it is.
  device = 'gamepad';
  h.frames(1);
  assert.ok(line().classList.contains('is-prompt'));
  assert.equal(h.dom.textOf(line()), 'Change loadout from the pause menu');
  h.ok();
});

test('hints: an unbound key shows no cap and no "[—]": the action alone', opts, () => {
  const h = harness();
  const keys = { reload: '', swap: '', weapon2: '' };
  h.ctx.input.keyFor = (action) => keys[action] ?? '';
  const s = h.game.state;
  s.ammo[0] = 0;
  h.frames(1);
  const reload = h.root.querySelectorAll('.hud-hint--reload')[0];
  const cap = reload.querySelectorAll('.hud-key')[0];
  assert.ok(cap.classList.contains('is-unbound'), 'no key: no cap');
  assert.equal(h.dom.textOf(cap), '', 'and no dash in brackets');
  assert.equal(h.dom.textOf(reload).trim(), 'Reload', 'the action alone');
  assert.equal(cssOn(hudSheetRules('hudCombat.css'), cap, 'display'), 'none', 'the cap leaves the line');
  s.reserve[0] = 0;
  h.frames(1);
  const empty = h.root.querySelectorAll('.hud-hint--empty')[0];
  const swap = empty.querySelectorAll('.hud-key')[0];
  assert.ok(swap.classList.contains('is-unbound'));
  assert.equal(h.dom.textOf(swap), '');
  // Bound again: the key is back.
  keys.reload = 'R';
  s.reserve[0] = 90;
  s.ammo[0] = 1;
  h.frames(1);
  s.ammo[0] = 0;
  h.frames(1);
  assert.equal(h.dom.textOf(cap), 'R');
  assert.ok(!cap.classList.contains('is-unbound'));
  h.ok();
});

test('the scoreboard is laid out once at match start, hidden, and left closed: the first hold only shows it', opts, () => {
  const h = harness();
  const board = h.dom.byClass(h.root, 'hud-board');
  let reads = 0;
  let seen = null;
  Object.defineProperty(board, 'offsetWidth', {
    configurable: true,
    get() {
      reads += 1;
      seen = { on: board.classList.contains('is-on'), visibility: board.style.visibility };
      return 900;
    },
  });
  h.hud.onMatchStart(h.game.match, h.ctx.mapDef);
  assert.equal(reads, 1, 'one layout read');
  assert.deepEqual(seen, { on: true, visibility: 'hidden' }, 'laid out as shown, never seen');
  assert.equal(board.classList.contains('is-on'), false, 'closed again');
  assert.equal(board.style.visibility, '');
  assert.equal(h.root.classList.contains('is-board'), false, 'the rest of the HUD never stepped aside');
});

// ------------------------------------------------------------------ polish 3 ---
// Micro-interactions on what the player already does (2026-11-26): the low-ammo pulse, the respawn
// veil, the own-kill hairline, one word for the score. The browser's side is the polish-3 screenshots.
const died = { killerId: 4, killerName: 'Marlow', cause: 'kr7', headshot: false, killerHp: 80, respawnAt: 0 };
const spawned = { x: 0, y: 0, z: 0, yaw: 0, loadout: DEFAULT_LOADOUT };


test('polish 3: the low-ammo state turning on replays the counter\'s refill pulse once', opts, () => {
  const h = harness();
  const ammo = h.el('hud-weapon__cards').querySelectorAll('.hud-weapon__cardammo')[0];
  const plays = () => ammo._plays || 0;
  const def = WEAPONS[h.game.state.weapons[0]];
  const lowAt = Math.ceil(def.magSize * 0.25);
  h.game.state.ammo[0] = lowAt + 1;
  h.frames(1);
  const before = plays();
  h.game.state.ammo[0] = lowAt;
  h.frames(1);
  assert.ok(h.has('hud-weapon', 'is-low'));
  assert.equal(plays(), before + 1, 'low: the pulse, once');
  h.game.state.ammo[0] = lowAt - 1;
  h.frames(1);
  assert.equal(plays(), before + 1, 'still low: not again');
  h.ok();
});

test('polish 3: a respawn after a death fades in from black in 160 ms under the widgets; a first spawn or a re-equip does not', opts, () => {
  const h = harness();
  const veil = h.el('hud-veil');
  assert.ok(veil, 'the veil');
  const kids = h.root.children;
  assert.ok(kids.indexOf(veil) < kids.indexOf(h.el('hud-fade')), 'under every widget');
  const plays = () => veil._plays || 0;
  h.emit(EV.LOCAL_SPAWNED, spawned);
  assert.equal(plays(), 0, 'a match\'s first spawn');
  h.emit(EV.LOCAL_DIED, died);
  h.emit(EV.LOCAL_SPAWNED, spawned);
  assert.equal(plays(), 1, 'the respawn after a death');
  const a = veil._anims[0];
  assert.deepEqual(a.frames.map((f) => f.opacity), [1, 0], 'black to clear');
  assert.deepEqual(a.frames.map((f) => Object.keys(f).filter((k) => k !== 'opacity' && k !== 'offset')), [[], []], 'opacity only');
  assert.equal(a.options.duration, 160);
  h.emit(EV.LOCAL_SPAWNED, spawned);
  assert.equal(plays(), 1, 'a pre-round re-equip of a living player');
  const veilRules = hudSheetRules('hud.css');
  assert.equal(cssOn(veilRules, veil, 'background'), '#000', 'black, clear at rest');
  assert.equal(cssOn(veilRules, veil, 'opacity'), '0');
  // Kept as a pin: the cascade helper leaves @media blocks out, so reduced-motion has no seam here.
  assert.match(hudCss('hud.css'), /prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.hud-veil\s*\{\s*display:\s*none/, 'none under reduced motion');
  h.ok();
});

test('polish 3: your own kill row draws a brass hairline in with scaleX as it comes in, never again as the rows shift; others\' rows have none', opts, () => {
  const h = harness();
  const live = () => h.el('hud-feed').querySelectorAll('.hud-feed__row').filter((r) => !r.classList.contains('is-free'));
  const mine = (row) => h.dom.byClass(row, 'hud-feed__box').classList.contains('is-mine');
  const draws = () => h.el('hud-feed').querySelectorAll('.hud-feed__line').reduce((n, l) => n + (l._plays || 0), 0);
  h.emit(EV.KILL, kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimId: 4, victimName: 'Marlow', victimRelation: 'hostile' }));
  h.frames(1);
  assert.equal(mine(live().at(-1)), true, 'your kill');
  assert.equal(draws(), 1, 'drawn in once');
  const line = h.dom.byClass(live().at(-1), 'hud-feed__line');
  assert.deepEqual(line._anims[0].frames.map((f) => f.transform), ['scaleX(0)', 'scaleX(1)']);
  h.emit(EV.KILL, kill({}));
  h.frames(1);
  assert.deepEqual(live().map(mine), [true, false], 'it keeps its line as the rows shift; another\'s kill has none');
  assert.equal(draws(), 1, 'and it is not drawn again');
  // Another of your kills draws again.
  h.emit(EV.KILL, kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimId: 5, victimName: 'Brandt', victimRelation: 'hostile' }));
  h.frames(1);
  assert.equal(mine(live().at(-1)), true);
  assert.equal(draws(), 2);
  // The rows are a ring of reused items: the row your own kill sat in is another\'s kill now.
  h.emit(EV.KILL, kill({}));
  h.emit(EV.KILL, kill({}));
  h.frames(1);
  assert.equal(live().length, 5);
  assert.equal(mine(live().at(-1)), false, 'another\'s kill is never your kill');
  const lineRules = hudSheetRules('hud.css');
  const otherLine = h.dom.byClass(live().at(-1), 'hud-feed__line');
  assert.equal(cssOn(lineRules, otherLine, 'height'), 'var(--hud-hair)', 'a hairline in the accent, undrawn at rest');
  assert.equal(cssOn(lineRules, otherLine, 'background'), 'var(--hud-accent)');
  assert.equal(cssOn(lineRules, otherLine, 'transform'), 'scaleX(0)');
  const mineLine = h.dom.byClass(live()[0], 'hud-feed__line');
  assert.equal(cssOn(lineRules, mineLine, 'transform'), 'scaleX(1)', 'standing on your row');
  h.ok();
});


test('polish 3 review: a row shift inside your kill line\'s 320 ms draw never leaves the line drawing under another row', opts, () => {
  const h = harness();
  const rows = () => h.el('hud-feed').querySelectorAll('.hud-feed__row');
  const lineOf = (i) => h.dom.byClass(rows()[i], 'hud-feed__line');
  const mine = (i) => h.dom.byClass(rows()[i], 'hud-feed__box').classList.contains('is-mine');
  for (let i = 0; i < 5; i++) h.emit(EV.KILL, kill({}));
  h.emit(EV.KILL, kill({ killerId: 1, killerName: 'Vasquez', killerRelation: 'self', victimId: 4, victimName: 'Marlow', victimRelation: 'hostile' }));
  assert.equal(mine(5), true);
  assert.equal(lineOf(5).getAnimations().length, 1, 'your line draws in');
  // The list is full: the next kill pushes the oldest out and every row shifts up, inside the 320 ms.
  h.emit(EV.KILL, kill({}));
  assert.equal(mine(5), false, 'the last row is another\'s kill now');
  assert.equal(lineOf(5).getAnimations().length, 0, 'its line is not drawing (no brass under someone else\'s row)');
  assert.equal(mine(4), true, 'your kill moved up with its line standing');
  h.frames(1);
  h.ok();
});


test('the round layer in the HUD (Demolition alone, 6.8): the header names the round in play, and the break names the round that is coming', opts, () => {
  const h = harness();
  // A mode that is not played in rounds has no rounds at all.
  h.game.round = 3;
  h.frames(1);
  assert.equal(h.text('hud-score__round'), '', 'no round while none is being fought');
  // Demolition is played in rounds: the round in play is named.
  h.game.match = { ...h.game.match, mode: 'bomb' };
  h.frames(1);
  assert.equal(h.text('hud-score__round'), 'ROUND 3', 'the round in play is named');
  h.game.phase = PHASE.PREROUND;
  h.frames(1);
  assert.equal(h.text('hud-score__round'), '', 'the break names no round');
  assert.equal(h.text('hud-pre__countlabel'), 'Round 4 begins in', 'but the break names the round that is coming');
  // Back to a mode that is not played in rounds: the match begins, not a round.
  h.game.match = { ...h.game.match, mode: 'tdm' };
  h.frames(1);
  assert.equal(h.text('hud-pre__countlabel'), 'Match begins in', 'the match begins, not a round');
  h.ok();
});


test('the status line names the round that was taken, and the live line names every round that opens', opts, () => {
  const titleOf = (x) => (x.has('hud-status', 'is-on') ? x.text('hud-status__title') : '');
  // The round that was fought: the side that took it, the side that did not, and a drawn one.
  const won = harness();
  won.game.round = 2;
  won.emit(EV.ANNOUNCE, { code: ANNOUNCE.ROUND_WON, team: TEAM.ALPHA, id: 0, relation: 'friendly' });
  assert.equal(titleOf(won), 'Round 2 won', 'the side that took it');
  const lost = harness();
  lost.game.round = 2;
  lost.emit(EV.ANNOUNCE, { code: ANNOUNCE.ROUND_WON, team: TEAM.ALPHA, id: 0, relation: 'hostile' });
  assert.equal(titleOf(lost), 'Round 2 lost', 'the side that did not');
  const drawn = harness();
  drawn.game.round = 2;
  drawn.emit(EV.ANNOUNCE, { code: ANNOUNCE.ROUND_WON, team: 0, id: 0, relation: 'neutral' });
  assert.equal(titleOf(drawn), 'Round 2 drawn', 'a round nobody took');
  // The live line: the first round opens the match, and every round after it is named. Only a mode
  // played in rounds (6.8) says a line for every round.
  const live = harness();
  live.game.match = { ...live.game.match, mode: 'bomb' };
  live.emit(EV.ANNOUNCE, { code: ANNOUNCE.MATCH_LIVE, team: 0, id: 0, relation: 'neutral' });
  assert.equal(titleOf(live), 'Match live', 'the first round opens the match');
  live.frames(200);
  live.emit(EV.ANNOUNCE, { code: ANNOUNCE.MATCH_LIVE, team: 0, id: 0, relation: 'neutral' });
  assert.equal(titleOf(live), 'Round 2', 'and the next one is named');
  live.ok();
});

test('the master at zero is silence too: the line says so when the slider crosses it, and when a match goes live', opts, () => {
  const h = harness();
  const line = () => (h.has('hud-status', 'is-on') ? `${h.text('hud-status__title')}|${h.text('hud-status__sub')}` : '');
  // The master slider at zero: the game is silent, and it says so (the owner heard silence and nothing else).
  h.ctx.settings.set('volMaster', 0);
  h.frames(1);
  assert.equal(line(), 'Sound off|Turn it up in Settings');
  h.ctx.settings.set('volMaster', 0.4);
  h.frames(1);
  assert.equal(line(), 'Sound on|', 'the sound is back');
  // A slider that moves inside the silent range says nothing again (one line, not a stream of them).
  h.ctx.settings.set('volMaster', 0);
  h.frames(1);
  h.ctx.settings.set('volMaster', 0.2);
  h.frames(1);
  h.ctx.settings.set('volMaster', 0.3);
  h.frames(1);
  // A match going live with the master at zero says it too, after 'Match live'.
  const m = harness({ settings: { volMaster: 0 } });
  m.game.phase = PHASE.LIVE;
  m.game.timeLeft = 600000;
  m.env.appState = 'live';
  m.emit(EV.PHASE_CHANGED, { phase: PHASE.LIVE, prev: PHASE.PREROUND, endsAt: 0 });
  assert.deepEqual(lineRun(m), ['Match live', 'Sound off']);
  // A game with sound says nothing about it.
  const n = harness({ settings: { volMaster: 0.8 } });
  n.game.phase = PHASE.LIVE;
  n.game.timeLeft = 600000;
  n.env.appState = 'live';
  n.emit(EV.PHASE_CHANGED, { phase: PHASE.LIVE, prev: PHASE.PREROUND, endsAt: 0 });
  assert.deepEqual(lineRun(n), ['Match live']);
  h.ok();
});

test('polish 3: with mute unbound (the default) the Sound off line points to Settings; a key the player bound is named', opts, () => {
  const h = harness();
  const line = () => (h.has('hud-status', 'is-on') ? `${h.text('hud-status__title')}|${h.text('hud-status__sub')}` : '');
  h.ctx.settings.set('muted', true);
  h.frames(1);
  assert.equal(line(), 'Sound off|Turn it on in Settings', 'no bindings to ask: the default, unbound');
  h.ctx.input.keyFor = (action) => (action === 'mute' ? '' : 'X');
  h.ctx.settings.set('muted', false);
  h.ctx.settings.set('muted', true);
  h.frames(1);
  assert.equal(line(), 'Sound off|Turn it on in Settings', 'unbound');
  h.ctx.input.keyFor = (action) => (action === 'mute' ? 'N' : 'X');
  h.ctx.settings.set('muted', false);
  h.ctx.settings.set('muted', true);
  h.frames(1);
  assert.equal(line(), 'Sound off|N to turn it on', 'the player\'s own key');
  h.ok();
});

// ---- MOST WANTED (6.4 "Bounty", 9.13 "Most wanted") ---------------------------------------------------
const bountyEv = (over = {}) => ({ playerId: 0, prevId: 0, byId: 0, score: 0, local: false, name: '', prevName: '', byName: '', relation: '', prevRelation: '', byRelation: '', ...over });
const { WANTED_LINE, possessive } = canStubCss ? await import('../client/src/ui/hud/bounty.js') : {};

test('MOST WANTED: its HUD is a chunk loaded with an online match, never in Training', opts, async () => {
  const h = harness();
  await h.hud.loadBounty();
  h.frames(1);
  assert.ok(h.el('hud-wanted'), 'loaded with the match');
  const t = harness({ params: { offline: true } });
  t.hud.onMatchStart(t.game.match, mapDef);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(t.el('hud-wanted'), null, 'Training has no bounty');
  h.ok();
});

test("MOST WANTED: the killfeed says 'NAME is MOST WANTED' and 'BY ended NAME's bounty'; the quiet ends say nothing", opts, async () => {
  const h = harness();
  await h.hud.loadBounty();
  const rows = () => h.el('hud-feed').querySelectorAll('.hud-feed__row').filter((r) => !r.classList.contains('is-free'));
  const box = () => h.dom.byClass(rows().at(-1), 'hud-feed__box');
  h.emit(EV.BOUNTY, bountyEv({ playerId: 4, name: 'Marlow', relation: 'hostile' }));
  h.frames(1);
  assert.equal(h.dom.textOf(rows().at(-1)), 'Marlow is MOST WANTED');
  assert.ok(box().classList.contains('is-bounty'));
  assert.equal(h.dom.byClass(box(), 'hud-feed__tail').textContent, 'MOST WANTED');
  // The local player ends it: its line, with your own hairline.
  h.emit(EV.BOUNTY, bountyEv({ playerId: 0, prevId: 4, byId: 1, score: SCORE.BOUNTY, prevName: 'Marlow', byName: 'Vasquez', prevRelation: 'hostile', byRelation: 'self' }));
  h.frames(1);
  assert.equal(h.dom.textOf(rows().at(-1)), "Vasquez ended Marlow's bounty");
  assert.ok(box().classList.contains('is-mine'));
  const n = rows().length;
  // Quiet: a death nobody was credited with, a leave, the match's end.
  h.emit(EV.BOUNTY, bountyEv({ playerId: 0, prevId: 5, prevName: 'Lindqvist', prevRelation: 'hostile' }));
  h.frames(1);
  assert.equal(rows().length, n, 'no line');
  // An elimination with a successor: both lines, the end first.
  h.emit(EV.BOUNTY, bountyEv({ playerId: 5, prevId: 6, byId: 4, score: SCORE.BOUNTY, name: 'Lindqvist', relation: 'hostile', prevName: 'Tanaka', prevRelation: 'hostile', byName: 'Marlow', byRelation: 'hostile' }));
  h.frames(1);
  assert.deepEqual(rows().slice(-2).map((r) => h.dom.textOf(r)), ["Marlow ended Tanaka's bounty", 'Lindqvist is MOST WANTED']);
  // Overtaken: only the new holder's line.
  h.emit(EV.BOUNTY, bountyEv({ playerId: 6, prevId: 5, name: 'Tanaka', relation: 'hostile', prevName: 'Lindqvist' }));
  h.frames(1);
  assert.equal(h.dom.textOf(rows().at(-1)), 'Tanaka is MOST WANTED');
  assert.equal(possessive('Brandt'), "Brandt's");
  assert.equal(possessive('Rhys'), "Rhys'");
  // A kill after them never carries a bounty's words (the rows are reused).
  h.emit(EV.KILL, kill({}));
  h.frames(1);
  assert.equal(h.dom.textOf(rows().at(-1)), 'Marlow Okafor');
  assert.equal(box().classList.contains('is-bounty'), false);
  h.ok();
});

// ---- the dev console (ui/hud/commands.js, CONTRACT 11.2) ---------------------------------------------
// window.__unkneel.exec('hud.killfeed') and friends: each one injects the bus event the game would
// emit, so the real handlers run. The harness's ctx.debug.registerCommand collects them by name.
const COMMAND_NAMES = ['hud.guide', 'hud.status', 'hud.killfeed', 'hud.hit', 'hud.damage', 'hud.popup', 'hud.medal', 'hud.chat', 'hud.announce', 'hud.sweep', 'hud.flash', 'hud.ping'];

test('dev commands: init registers every hud.* command, and the named widgets answer through them', opts, () => {
  const h = harness();
  assert.deepEqual(Object.keys(h.commands).sort(), [...COMMAND_NAMES].sort());
  // hud.guide: the guided first match's own report.
  const guide = h.commands['hud.guide']();
  assert.equal(typeof guide, 'object');
  assert.equal(typeof guide.shown, 'string', 'the line up');
  assert.equal(typeof guide.first, 'boolean');
  // hud.status: a titled line with its accent tone, and a title alone stays plain.
  h.commands['hud.status']('Enemy armour', 'breach the hall');
  assert.equal(h.text('hud-status__title'), 'Enemy armour');
  assert.equal(h.text('hud-status__sub'), 'breach the hall');
  assert.ok(h.has('hud-status', 'is-accent') && h.has('hud-status', 'is-on'));
  assert.equal(h.has('hud-status', 'is-plain'), false);
  h.commands['hud.status']('Hold the line');
  assert.ok(h.has('hud-status', 'is-plain'), 'no second half: plain');
  // hud.ping: a remote player's firing ping, or a refusal that names the id.
  assert.equal(h.commands['hud.ping'](2), `Okafor pinged for ${MINIMAP_FIRE_PING} s`);
  assert.equal(h.commands['hud.ping'](99), 'no remote player 99');
  h.ok();
  h.hud.dispose();
});

test('dev command hud.killfeed: a named cause or a rotating one, self/world/other each with their relations', opts, () => {
  const h = harness();
  const kills = [];
  h.events.on(EV.KILL, (p) => kills.push(p));
  const cmd = h.commands['hud.killfeed'];
  const rows = () => h.el('hud-feed').querySelectorAll('.hud-feed__row').filter((r) => !r.classList.contains('is-free'));
  // No cause: the first of the list. n = 0, so your own kill.
  assert.equal(cmd(), CAUSE_IDS[0]);
  assert.equal(rows().length, 1, 'the real killfeed ran');
  assert.deepEqual({ ...kills[0] }, {
    killerId: 1, victimId: 201, cause: CAUSE_IDS[0], headshot: false, assists: [], distance: 12, medals: 0, streak: 1,
    killerName: 'Vasquez', victimName: 'Lindqvist', killerRelation: 'self', victimRelation: 'hostile',
  });
  // A fall is the world's: no killer, no name, and the victim is not the player's enemy.
  assert.equal(cmd('fall'), 'fall');
  assert.deepEqual({ ...kills[1] }, {
    killerId: 0, victimId: 201, cause: 'fall', headshot: true, assists: [], distance: 12, medals: 0, streak: 1,
    killerName: '', victimName: 'Tanaka', killerRelation: 'hostile', victimRelation: 'friendly',
  });
  // Somebody else's kill, a friendly one on this n.
  assert.equal(cmd('kr7'), 'kr7');
  assert.equal(kills[2].killerId, 200);
  assert.equal(kills[2].killerName, 'Reyes');
  assert.equal(kills[2].killerRelation, 'friendly');
  assert.equal(kills[2].victimName, 'Brandt');
  assert.equal(kills[2].victimRelation, 'hostile');
  assert.equal(kills[2].headshot, false);
  // A cause that is not one: the list keeps rotating (n = 3, your own again).
  assert.equal(cmd('not-a-cause'), CAUSE_IDS[3 % CAUSE_IDS.length]);
  assert.equal(kills[3].killerId, 1, 'self');
  assert.equal(rows().length, 4);
  h.ok();
  h.hud.dispose();
});

test('dev command hud.hit, hud.damage, hud.popup and hud.medal inject their contract payloads into the real handlers', opts, () => {
  const h = harness();
  const seen = [];
  for (const name of [EV.HIT_DEALT, EV.LOCAL_DAMAGED, EV.SCORE_POPUP, EV.MEDAL]) h.events.on(name, (p) => seen.push([name, p]));
  const last = (name) => seen.filter(([n]) => n === name).at(-1)[1];
  // hud.hit: a plain hit, then a fatal headshot.
  h.commands['hud.hit']();
  assert.deepEqual(last(EV.HIT_DEALT), { victimId: 201, damage: 30, zone: 1, headshot: false, fatal: false, x: 0, y: 0, z: 0 });
  assert.equal(h.el('hud-hit').classList.contains('is-killhead'), false);
  h.commands['hud.hit']('killhead');
  assert.deepEqual(last(EV.HIT_DEALT), { victimId: 201, damage: 30, zone: 0, headshot: true, fatal: true, x: 0, y: 0, z: 0 });
  assert.ok(h.el('hud-hit').classList.contains('is-killhead'), 'the real hitmarker ran');
  h.commands['hud.hit']('kill');
  assert.equal(last(EV.HIT_DEALT).fatal, true);
  assert.equal(last(EV.HIT_DEALT).headshot, false);
  // hud.damage: a hit from 90 degrees clockwise, 10 m out, at the view's yaw 0 (so +X).
  h.commands['hud.damage']();
  const dmg = last(EV.LOCAL_DAMAGED);
  assert.equal(dmg.damage, 30);
  assert.equal(dmg.health, 70, '100 less the damage');
  assert.equal(dmg.cause, 'kr7');
  assert.equal(dmg.attackerId, 200);
  assert.ok(Math.abs(dmg.sx - 10) < 1e-9 && Math.abs(dmg.sz) < 1e-9, `source at (${dmg.sx}, ${dmg.sz})`);
  h.frames(1);
  assert.equal(h.el('hud-dmg').querySelectorAll('.hud-dmg__arc')[0].style.transform, 'rotate(90deg)', 'the arc drew');
  // Dead ahead: 0 degrees, so -Z.
  h.commands['hud.damage']('0', 50);
  assert.equal(last(EV.LOCAL_DAMAGED).health, 50);
  assert.equal(last(EV.LOCAL_DAMAGED).attackerId, 201, 'the attacker id rotates');
  assert.ok(Math.abs(last(EV.LOCAL_DAMAGED).sx) < 1e-9 && Math.abs(last(EV.LOCAL_DAMAGED).sz + 10) < 1e-9);
  // hud.popup: the label picks the points.
  h.commands['hud.popup']();
  assert.deepEqual(last(EV.SCORE_POPUP), { points: SCORE.KILL, label: 'KILL', medals: [] });
  h.commands['hud.popup']('assist');
  assert.deepEqual(last(EV.SCORE_POPUP), { points: SCORE.ASSIST, label: 'ASSIST', medals: [] });
  h.commands['hud.popup']('headshot');
  assert.deepEqual(last(EV.SCORE_POPUP), { points: SCORE.KILL + SCORE.HEADSHOT, label: 'HEADSHOT', medals: [] });
  h.commands['hud.popup']('bounty');
  assert.deepEqual(last(EV.SCORE_POPUP), { points: SCORE.KILL, label: 'BOUNTY', medals: [] });
  h.frames(1);
  const labels = h.el('hud-poplist').querySelectorAll('.hud-poplist__row').filter((r) => !r.classList.contains('is-free')).map((r) => h.dom.textOf(h.dom.byClass(r, 'hud-pop__label')));
  assert.ok(labels.includes('Assist') && labels.includes('Headshot'), `the popup rows: ${labels}`);
  // hud.medal: a named one, then a fallback from the list.
  assert.equal(h.commands['hud.medal']('quad_kill'), 'quad_kill');
  assert.deepEqual(last(EV.MEDAL), { id: 'quad_kill', name: 'QUAD KILL' });
  const fallback = h.commands['hud.medal']('not-a-medal');
  assert.ok(MEDALS.some((m) => m.id === fallback), `a real medal: ${fallback}`);
  assert.deepEqual(last(EV.MEDAL), { id: fallback, name: MEDALS.find((m) => m.id === fallback).name });
  h.ok();
  h.hud.dispose();
});

test('dev command hud.chat, hud.announce, hud.sweep and hud.flash inject their contract payloads', opts, () => {
  const h = harness();
  const seen = [];
  for (const name of [EV.CHAT, EV.ANNOUNCE, EV.SWEEP, EV.FLASHED]) h.events.on(name, (p) => seen.push([name, p]));
  const last = (name) => seen.filter(([n]) => n === name).at(-1)[1];
  // hud.announce: the lead taken, for the team; then another code for the enemy.
  h.commands['hud.announce']();
  assert.deepEqual(last(EV.ANNOUNCE), { code: ANNOUNCE.LEAD_TAKEN, team: 1, id: 0, relation: 'friendly' });
  h.frames(1);
  assert.equal(h.text('hud-status__title'), 'Your team has taken the lead', 'the real status line ran');
  h.commands['hud.announce'](ANNOUNCE.NEAR_VICTORY, 'hostile');
  assert.deepEqual(last(EV.ANNOUNCE), { code: ANNOUNCE.NEAR_VICTORY, team: 1, id: 0, relation: 'hostile' });
  // hud.chat: all-chat by default, team chat on the second argument.
  h.commands['hud.chat']();
  assert.deepEqual(last(EV.CHAT), { from: 200, name: 'Marlow', text: 'Two pushing the east stairs', teamOnly: false, relation: 'hostile' });
  h.commands['hud.chat']('regroup on me', true);
  assert.deepEqual(last(EV.CHAT), { from: 200, name: 'Okafor', text: 'regroup on me', teamOnly: true, relation: 'friendly' });
  const lines = h.root.querySelectorAll('.hud-chat__line');
  assert.ok(lines.some((n) => h.dom.textOf(n).includes('regroup on me')), 'the real chat log ran');
  // hud.sweep: a friendly sweep from now, and the string form the exec bridge passes for false.
  const now = h.game.serverTime;
  h.commands['hud.sweep']();
  assert.deepEqual(last(EV.SWEEP), { playerId: 1, team: 1, until: now + 15000, friendly: true });
  h.commands['hud.sweep'](false);
  assert.equal(last(EV.SWEEP).friendly, false);
  h.commands['hud.sweep']('false');
  assert.equal(last(EV.SWEEP).friendly, false, 'the string form');
  h.commands['hud.sweep']('true');
  assert.equal(last(EV.SWEEP).friendly, true);
  // hud.flash: full strength by default, numbers from strings.
  h.commands['hud.flash']();
  assert.deepEqual(last(EV.FLASHED), { intensity: 1, duration: 3 });
  h.commands['hud.flash']('0.5', '2');
  assert.deepEqual(last(EV.FLASHED), { intensity: 0.5, duration: 2 });
  h.ok();
  h.hud.dispose();
});

test('dev commands with no game: the fallbacks answer instead of throwing', opts, () => {
  const h = harness();
  const seen = [];
  for (const name of [EV.KILL, EV.LOCAL_DAMAGED, EV.SWEEP]) h.events.on(name, (p) => seen.push([name, p]));
  const last = (name) => seen.filter(([n]) => n === name).at(-1)[1];
  h.ctx.game = null;
  assert.equal(h.commands['hud.killfeed'](), CAUSE_IDS[0], 'a cause is still named');
  assert.equal(last(EV.KILL).killerId, 1, 'no local id: player 1');
  assert.equal(last(EV.KILL).killerName, 'Operator', 'no name to ask for');
  h.commands['hud.damage']();
  assert.equal(last(EV.LOCAL_DAMAGED).health, 70, 'the fallback view stands at the origin with 100 health');
  assert.ok(Math.abs(last(EV.LOCAL_DAMAGED).sx - 10) < 1e-9 && Math.abs(last(EV.LOCAL_DAMAGED).sz) < 1e-9);
  h.commands['hud.sweep']();
  assert.equal(last(EV.SWEEP).until, 15000, 'no server time: the clock is 0');
  h.ctx.game = h.game;
  h.ok();
  h.hud.dispose();
});

test('registerHudCommands: a peer without the dev console registers nothing, and every command answers without its widgets', async () => {
  const { registerHudCommands } = await import('../client/src/ui/hud/commands.js');
  assert.doesNotThrow(() => registerHudCommands({ ctx: { debug: null } }, {}), 'no debug');
  assert.doesNotThrow(() => registerHudCommands({ ctx: {} }, {}), 'no debug at all');
  assert.doesNotThrow(() => registerHudCommands({ ctx: { debug: { registerCommand: 'not a function' } } }, {}), 'no console');
  // A console but no widgets yet (a peer mid-init): the commands still answer.
  const reg = {};
  const seen = [];
  const game = {
    getLocalId: () => 1, getPlayerName: () => 'Vasquez', getServerTime: () => 5000,
    getLocalView: () => ({ x: 0, y: 1.6, z: 0, yaw: 0, health: 100 }),
    getRemotePlayer: (id) => (id === 2 ? { id: 2, name: 'Okafor', x: 1, z: 2 } : null),
  };
  registerHudCommands({ ctx: { debug: { registerCommand: (name, fn) => (reg[name] = fn) }, events: { emit: (name, payload) => seen.push([name, payload]) }, game } }, {});
  assert.deepEqual(Object.keys(reg).sort(), [...COMMAND_NAMES].sort());
  assert.equal(reg['hud.guide'](), null, 'no guide widget: null');
  assert.doesNotThrow(() => reg['hud.status']('a', 'b'), 'no status widget: no-op');
  assert.equal(reg['hud.ping'](2), `Okafor pinged for ${MINIMAP_FIRE_PING} s`, 'no minimap: the answer alone');
  assert.equal(reg['hud.ping'](99), 'no remote player 99');
  assert.equal(reg['hud.killfeed']('fall'), 'fall');
  assert.equal(seen.at(-1)[1].killerId, 0, 'the world');
  assert.equal(reg['hud.medal']('shutdown'), 'shutdown');
  assert.equal(seen.at(-1)[1].name, 'SHUTDOWN');
  reg['hud.sweep']();
  assert.equal(seen.at(-1)[0], EV.SWEEP);
  assert.equal(seen.at(-1)[1].until, 20000, 'the game clock plus the ping');
});

test("MOST WANTED: the holder's own quiet line while alive, gone for anyone else and in death", opts, async () => {
  const h = harness();
  await h.hud.loadBounty();
  h.frames(1);
  assert.equal(h.has('hud-wanted', 'is-on'), false);
  assert.equal(WANTED_LINE, 'You are most wanted');
  assert.equal(h.text('hud-wanted'), WANTED_LINE);
  h.game.wanted = 1;
  h.frames(1);
  assert.ok(h.has('hud-wanted', 'is-on'), 'you hold it');
  h.game.view.alive = false;
  h.frames(1);
  assert.equal(h.has('hud-wanted', 'is-on'), false, 'dead: gone');
  h.game.view.alive = true;
  h.game.wanted = 4;
  h.frames(1);
  assert.equal(h.has('hud-wanted', 'is-on'), false, 'an enemy holds it');
  assert.equal(cssOn(hudSheetRules('hudBounty.css'), h.el('hud-wanted'), 'color'), 'var(--hud-accent)', 'in the brass');
  // Kept as a pin: no glass anywhere in the sheet is a sheet-wide absence, not a value on the line.
  assert.doesNotMatch(sheetAt(new URL('../client/src/ui/hud/hudBounty.css', import.meta.url)), /backdrop-filter/);
  h.ok();
});

// ------------------------------------ touch floors: spectate, chat, pause, save ---
// A finger needs a 44 px target (the shell's floor, mobile.css). While touch drives the page
// (<html data-input>, core/input) the HUD's drawn scale (--hud-px) shrinks its small buttons to
// 16-22 px on a phone, so touch gets a 44 px floor; the desktop / fine-pointer rules stay as they
// are. Pause is shell (--u); the HUD has no --u, so its floors are px.

/** The touch-scoped rules of a sheet (`:root[data-input='touch'] ...`), comments gone. */
function hudTouchRules(sheet) {
  return [...sheet.matchAll(/:root\[data-input=['"]touch['"]\]([^{}]*)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sel: sel.replace(/\s+/g, ' ').trim(), body }));
}
const noTouch = (sheet) => sheet.replace(/:root\[data-input=['"]touch['"]\][^{}]*\{[^{}]*\}/g, '');

test('spectate on touch: NEXT and CAM reach 44 px; the drawn button stays compact on desktop', () => {
  const sheet = hudCss('hudSpectate.css');
  const touch = hudTouchRules(sheet);
  assert.equal(touch.length, 1, 'one touch block in the spectate sheet');
  assert.equal(touch[0].sel, '.hud-watch__next');
  assert.match(touch[0].body, /min-height:\s*44px/, 'a finger gets 44 px of height');
  assert.match(touch[0].body, /min-width:\s*44px/, 'NEXT is one word: 44 px wide too');
  // CAM shares the NEXT class, driven on the fake DOM in the spectate NEXT test above.
  // The desktop base is untouched: the compact padding-only button, no floor.
  const base = hudRule('hudSpectate.css', '.hud-watch__next');
  assert.match(base, /padding:\s*calc\(var\(--hud-px\) \* 3\) calc\(var\(--hud-px\) \* 8\)/);
  assert.doesNotMatch(base, /min-height|min-width/);
  assert.doesNotMatch(noTouch(sheet), /min-height:\s*44px/, 'the floor lives in the touch rule alone');
});

test('chat on touch: the form reaches 44 px and the input is 16 px (no iOS zoom); desktop keeps its drawn sizes', () => {
  const sheet = hudCss('hudPanels.css');
  const touch = hudTouchRules(sheet);
  const form = touch.find((r) => r.sel === '.hud-chat__form');
  assert.ok(form, 'a touch rule for the chat form');
  assert.match(form.body, /min-height:\s*44px/);
  const input = touch.find((r) => r.sel === '.hud-chat__input');
  assert.ok(input, 'a touch rule for the chat input');
  assert.match(input.body, /font-size:\s*16px/);
  // The desktop/fine-pointer bases are untouched: the form's drawn height 32 --hud-px, the input
  // inherits the HUD face.
  const baseForm = hudRule('hudPanels.css', '.hud-chat__form');
  assert.match(baseForm, /height:\s*calc\(var\(--hud-px\) \* 32\)/);
  assert.doesNotMatch(baseForm, /min-height/);
  assert.match(hudRule('hudPanels.css', '.hud-chat__input'), /font:\s*inherit/);
  // The shell's coarse-pointer rule (16 px on every input) is why the HUD one could not win: the
  // HUD's own `font: inherit` outranks `input`. The touch rule above outranks both.
  const shell = sheetAt(new URL('../client/src/ui/shell/shell.css', import.meta.url));
  assert.match(shell, /@media \(pointer: coarse\)\s*\{\s*input,\s*textarea\s*\{[^}]*font-size:\s*16px/);
  assert.doesNotMatch(noTouch(sheet), /min-height:\s*44px/, 'the form floor lives in the touch rule alone');
  assert.doesNotMatch(noTouch(sheet), /font-size:\s*16px/, 'the 16 px face lives in the touch rule alone');
  assert.equal(hudTouchRules(sheet).filter((r) => /font-size:\s*16px/.test(r.body)).length, 1, 'the one 16 px guard');
});

test('chat input: focus is never suppressed without a cue (it keeps the global layer ring)', () => {
  const sheet = hudCss('hudPanels.css');
  // The input is a text field in the HUD layer: the global :focus-visible ring (styles/base.css)
  // is its indicator, so no rule may drop the outline with nothing in its place.
  for (const m of sheet.matchAll(/([^{}]*\.hud-chat__input[^{}]*)\{([^{}]*)\}/g)) {
    if (!/outline:\s*(none|0)\b/.test(m[2])) continue;
    assert.match(m[2], /(box-shadow|border-color)\s*:/, `${m[1].trim()} drops the focus ring with no replacement`);
  }
});

test('death card on touch: the loadout button reaches 44 px while dead; desktop stays compact and coarse pointers keep their floor', () => {
  const sheet = hudCss('hudPanels.css');
  const rule = hudTouchRules(sheet).find((r) => r.sel === '.hud-death__loadout');
  assert.ok(rule, 'a touch rule for the death-card loadout button');
  assert.match(rule.body, /min-height:\s*44px/, 'a finger gets 44 px of height');
  assert.match(rule.body, /min-width:\s*44px/, 'and 44 px of width');
  // The desktop/fine-pointer base is untouched: the compact drawn button, no floor.
  const base = hudRule('hudPanels.css', '.hud-death__loadout');
  assert.doesNotMatch(base, /min-height|min-width/);
  assert.doesNotMatch(noTouch(sheet), /min-height:\s*44px/, 'the floor lives in the touch rule alone');
  // The shell's coarse-pointer floor (mobile.css) still covers real touch screens.
  const mobile = sheetAt(new URL('../client/src/ui/shell/mobile.css', import.meta.url));
  const coarse = mobile.slice(mobile.indexOf('@media (pointer: coarse)'), mobile.indexOf('@media (pointer: coarse) and'));
  const hit = coarse.match(/\.hud-death__loadout[^{]*\{([^}]*)\}/);
  assert.ok(hit, 'the coarse-pointer rule for .hud-death__loadout is still there');
  assert.match(hit[1], /min-height:\s*44px/);
  assert.match(hit[1], /min-width:\s*44px/);
});

test('pause on touch: every item is at least 44 u tall, over the compact 32 u rows too; desktop heights stay', () => {
  const sheet = sheetAt(new URL('../client/src/ui/shell/pause.css', import.meta.url));
  const touch = hudTouchRules(sheet);
  assert.equal(touch.length, 1, 'one touch block in the pause sheet');
  assert.equal(touch[0].sel, '.sh-pause__item');
  assert.match(touch[0].body, /min-height:\s*calc\(44 \* var\(--u\)\)/, '44 u is 44 px on a phone and never below');
  assert.doesNotMatch(touch[0].body, /(^|[^-])height:/, 'the floor only, never a height');
  // The desktop bases are untouched: 42 u at full height, the compact 32 u under 500 px of height.
  const base = sheet.match(/(?:^|\n)\.sh-pause__item\s*\{([^}]*)\}/)[1];
  assert.match(base, /height:\s*calc\(42 \* var\(--u\)\)/);
  assert.doesNotMatch(base, /min-height/);
  const compact = sheet.slice(sheet.indexOf('@media (max-height: 500px) {'));
  assert.match(compact, /\.sh-pause__item\s*\{[^}]*height:\s*calc\(32 \* var\(--u\)\)/);
  assert.doesNotMatch(noTouch(sheet), /min-height:\s*calc\(44/, 'the floor lives in the touch rule alone');
});

test('killcam save on touch: a 44 px target, the hidden state still wins; desktop keeps the bare link', () => {
  const sheet = hudCss('hudKillcam.css');
  const touch = hudTouchRules(sheet).filter((r) => r.sel.startsWith('.hud-kc__save'));
  assert.equal(touch.length, 1, 'one touch rule for Save clip');
  assert.equal(touch[0].sel, '.hud-kc__save:not(.is-off)', 'never overrides the hidden display');
  assert.match(touch[0].body, /display:\s*inline-flex/);
  assert.match(touch[0].body, /align-items:\s*center/);
  assert.match(touch[0].body, /min-height:\s*44px/);
  assert.match(touch[0].body, /padding:\s*0 calc\(var\(--hud-px\) \* 10\)/, 'a thumb-width side padding');
  // Desktop/fine pointer: the link is bare (the keys row centres it), and is-off still hides it.
  const base = hudRule('hudKillcam.css', '.hud-kc__save');
  assert.doesNotMatch(base, /display|min-height|min-width|padding/);
  assert.match(hudRule('hudKillcam.css', '.hud-kc__save.is-off'), /display:\s*none/);
  assert.doesNotMatch(noTouch(sheet), /min-height:\s*44px/, 'the floor lives in the touch rule alone');
});

test('weapon cards on touch: a 44 px floor for a bare tap; the drawn 46 hud-px card on desktop', () => {
  const sheet = hudCss('hudVitals.css');
  const touch = sheet.match(/:root\[data-input=['"]touch['"]\] \.hud-weapon__card\s*\{([^}]*)\}/);
  assert.ok(touch, 'a touch floor for the weapon cards');
  assert.match(touch[1], /min-height:\s*44px/);
  assert.doesNotMatch(touch[1], /min-width/, 'a card is a full-width row: its height is the target');
  // The desktop/fine-pointer base is untouched: the drawn 46 hud-px card, no floor.
  const base = hudRule('hudVitals.css', '.hud-weapon__card');
  assert.match(base, /min-height:\s*calc\(var\(--hud-px\) \* 46\)/);
  assert.doesNotMatch(base, /44px/);
  // The width comes from the panel: a 264 hud-px column, each card a stretch row of it.
  assert.match(hudRule('hudVitals.css', '.hud-weapon'), /width:\s*calc\(var\(--hud-px\) \* 264\)/);
  assert.match(hudRule('hudVitals.css', '.hud-weapon__cards'), /flex-direction:\s*column/);
  // On a phone (--hud-k at the touch floor 0.8) the drawn card is 31 / 37 / 44 px at Small / Medium /
  // Large, so the floor lifts the first two. In normal play the touch layer's 56 px rule still wins:
  // it is the same specificity, and hudTouch.css is imported after this sheet.
  const card = 46 * HUD_TOUCH_MIN_SCALE;
  assert.ok(card * hudSizeScale('small') < 44 && card * hudSizeScale('medium') < 44);
  assert.ok(card * hudSizeScale('large') >= 44);
  // Kept as a pin: sheet import order is cascade order, and the stubbed sheets never reach a
  // style engine in Node to observe it from.
  const index = textAt(new URL('../client/src/ui/hud/index.js', import.meta.url));
  assert.ok(index.indexOf("import './hudVitals.css'") < index.indexOf("import './hudTouch.css'"), 'the touch sheet comes after the vitals one');
  assert.doesNotMatch(sheet.replace(/:root\[data-input=['"]touch['"]\][^{}]*\{[^{}]*\}/g, ''), /44px/, 'the floor lives in the touch rule alone');
});

