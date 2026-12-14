// Graveyard entry and surfaces (playbook M14): the mode chooser only offers zombies when
// the welcome flag is set, a zombies room create sends no mapId, the vending panel's pure
// helpers (hint radius, owned, refusal text), the HUD plate lines, the zombie death card's
// no-hand clip, the pad's Interact and the waves XP line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { HOME_MODES } from '../client/src/core/homeMode.js';
import { installDom } from './support/v3dom.js';

const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const skip = canStubCss ? false : 'node:module registerHooks is not available in this Node version';

test('mode chooser: zombies only when the passed list carries it', { skip }, async () => {
  installDom();
  const { createModeChooser } = await import('../client/src/ui/shell/modeChooser.js');
  const plain = createModeChooser({ value: 'tdm', onChange: () => {} });
  assert.equal(plain.plates().length, 4, 'the competitive list by default');
  assert.equal(plain.value, 'tdm');
  const seen = [];
  const grave = createModeChooser({
    value: 'tdm',
    modes: [...HOME_MODES, 'zombies'],
    onChange: (id) => seen.push(id),
  });
  assert.equal(grave.plates().length, 5);
  // Clicking the fifth plate chooses Graveyard for this room (never persisted, see panelRoom).
  const plate = grave.plates().at(-1);
  plate.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, preventDefault() {} });
  plate.dispatchEvent({ type: 'click', button: 0, preventDefault() {} });
  assert.equal(grave.value, 'zombies');
  assert.deepEqual(seen, ['zombies']);
  // The default chooser refuses the unknown mode outright.
  plain.setValue('zombies');
  assert.equal(plain.value, 'tdm');
});

test('room create: zombies sends the mode with no mapId', { skip }, async () => {
  const dom = installDom();
  const events = createEventBus();
  const sent = [];
  events.on(EV.UI_CREATE_ROOM, (p) => sent.push(p));
  const { createRoomPanel } = await import('../client/src/ui/shell/panelRoom.js');
  const ctx = {
    events,
    params: {},
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined), set() {} },
    game: { getSelectableMaps: () => [{ id: 'drydock', name: 'Drydock', blurb: '' }] },
    net: { getWelcome: () => ({ graveyard: true }), getStatus: () => 'open' },
    session: { offline: false },
    debug: { reportError() {}, registerCommand() {} },
  };
  const shell = { closePanel() {}, sound() {}, toast() {} };
  const view = createRoomPanel(ctx, shell);
  dom.doc.body.append(view.el);
  // Choose Graveyard on the strip, then press Create.
  const plates = [...view.el.querySelectorAll('.sh-modesel__plate')];
  assert.equal(plates.length, 5, 'the welcome flag widens the strip');
  const grave = plates.at(-1);
  grave.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, preventDefault() {} });
  grave.dispatchEvent({ type: 'click', button: 0, preventDefault() {} });
  const create = view.el.querySelector('.sh-room__create');
  create.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 2, preventDefault() {} });
  create.dispatchEvent({ type: 'click', button: 0, preventDefault() {} });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].settings.mode, 'zombies');
  assert.equal(sent[0].settings.mapId, undefined, 'no competitive map is sent with the mode');
  view.dispose?.();
});

test('vending helpers: hint radius, owned rows and refusal text', { skip }, async () => {
  installDom();
  const { nearestMachine, itemOwned, REFUSAL_TEXT, HINT_RANGE_M } = await import('../client/src/ui/shell/panelVending.js');
  const { VENDING_CATALOG, VENDING_MACHINES, PERK_BIT } = await import('../shared/constants.js');
  const [ax, ay, az] = VENDING_MACHINES[0].anchor;
  assert.equal(nearestMachine(ax, ay, az).id, VENDING_MACHINES[0].id);
  assert.ok(nearestMachine(ax + 3.0, ay, az), 'inside the 3.2 m hint');
  assert.equal(nearestMachine(ax + 3.4, ay, az), null, `outside ${HINT_RANGE_M} m there is no hint`);
  const overclock = VENDING_CATALOG.find((i) => i.id === 'overclock');
  assert.equal(itemOwned(overclock, PERK_BIT.OVERCLOCK, []), true);
  assert.equal(itemOwned(overclock, 0, []), false);
  const hydra = VENDING_CATALOG.find((i) => i.id === 'hydra');
  assert.equal(itemOwned(hydra, 0, ['hydra', 'p9']), true);
  assert.equal(itemOwned(hydra, 0, ['kr7', 'p9']), false);
  for (const code of ['funds', 'owned', 'busy', 'range', 'state', 'stale', 'invalid']) {
    assert.ok(REFUSAL_TEXT[code], `${code} has its line`);
  }
});

test('HUD plate: wave padding, scrap from the local row, boss line only while it walks', { skip }, async () => {
  installDom();
  const { zombiesPlate } = await import('../client/src/ui/hud/zombies.js');
  const state = {
    waveInfo: { wave: 4, remaining: 14, bossHp: 1842, bossMaxHp: 3200 },
    survivors: [{ id: 7, scrap: 1450, kills: 3, headshots: 1, revives: 0, perks: 0 }],
  };
  const plate = zombiesPlate(state, 7, { x: 0, y: 0, z: 0 });
  assert.equal(plate.waveLine, 'WAVE 04 · 14 REMAINING');
  assert.equal(plate.scrap, 1450);
  assert.equal(plate.bossLine, 'UNDERTAKER 1,842 / 3,200');
  const calm = zombiesPlate({ waveInfo: { wave: 1, remaining: 10, bossHp: 0, bossMaxHp: 0 }, survivors: [] }, 7, null);
  assert.equal(calm.bossLine, '');
  const incoming = zombiesPlate({ waveInfo: { wave: 2, remaining: 14, intermissionMs: 8500, bossHp: 0, bossMaxHp: 0 }, survivors: [] }, 7, null);
  assert.equal(incoming.waveLine, 'WAVE 02 INCOMING · 9S', 'the intermission counts the wave in');
  assert.equal(zombiesPlate(null, 7, null), null);
});

test('death card: a zombie kill has no hand to replay', { skip }, async () => {
  installDom();
  const { chooseClip } = await import('../client/src/game/replayClip.js');
  const clip = chooseClip({ killer: 5, cause: 'zombie', shots: [], startedAt: 0 });
  assert.equal(clip.reason, 'world');
});

test('gamepad: Interact rides button 16 while every standard button keeps its job', { skip }, async () => {
  const { gamepadFrame } = await import('../client/src/input/math.js');
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  buttons[16].pressed = true;
  buttons[15].pressed = true;
  const out = gamepadFrame({ mapping: 'standard', buttons, axes: [0, 0, 0, 0] });
  assert.equal(out.actions.interact, true);
  assert.equal(out.actions.ping, true, 'ping kept button 15');
});

test('XP: waves cleared pay the WAVE line through liveXp', async () => {
  const { liveXp, XP } = await import('../server/accounts/rules.js');
  const base = { kills: 0, deaths: 0, assists: 0, revives: 0, wavesCleared: 0 };
  const withWaves = liveXp({ ...base, wavesCleared: 3 }, 1);
  const without = liveXp(base, 1);
  assert.equal(withWaves - without, 3 * XP.WAVE);
  assert.equal(XP.WAVE, 100);
});
