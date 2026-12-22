// The credit cap is surfaced (CONTRACT 6.9): a balance at CREDIT_CAP marks the pre-round economy
// line and the buy board, so the Scrap lost to the cap is not silent.
import { canStubCss } from './support/cssStub.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { PHASE } from '../shared/constants.js';
import { CREDIT_CAP, START_CREDITS } from '../shared/economy.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { installDom, textOf } from './support/v3dom.js';
import { createPlainMockGame } from '../client/src/ui/hud/dev/plainMockGame.js';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { loadMap } from '../shared/maps/index.js';
import { createSessionKind } from '../client/src/core/sessionKind.js';

const skip = !canStubCss ? 'node:module registerHooks is not available in this Node version' : false;
const { createBuyPanel } = canStubCss ? await import('../client/src/ui/shell/panelBuy.js') : { createBuyPanel: null };
const { createHud } = canStubCss ? await import('../client/src/ui/hud/index.js') : { createHud: null };
const mapDef = await loadMap('testrange');

let dom = null;
after(() => dom?.restore?.());

/** Every element with a class, in the order they were built. */
function byClass(root, cls) {
  const out = [];
  const walk = (n) => {
    if (!n || n.nodeType !== 1) return;
    if (n.classList && n.classList.contains(cls)) out.push(n);
    for (const c of n.children || []) walk(c);
  };
  walk(root);
  return out;
}

const ledger = (credits) => ({ credits, lossStreak: 0, loadout: DEFAULT_LOADOUT, paid: { primary: 0, secondary: 0, tactical: 0 } });

/** The buy board over a ledger the test holds. */
function board(economy) {
  const bus = createEventBus();
  const ctx = {
    events: bus,
    game: {
      getEconomy: () => economy,
      getPhase: () => PHASE.PREROUND,
      getMatch: () => ({ mode: 'bomb' }),
      getSpawnSwap: () => 0,
      getLocalView: () => null,
    },
  };
  const panel = createBuyPanel(ctx, { closePanel() {} });
  panel.show();
  return panel;
}

/** The pre-round economy line the HUD writes for a ledger. */
function hudCredits(economy) {
  const hudDom = createFakeDom();
  globalThis.document = hudDom.document;
  globalThis.getComputedStyle = hudDom.getComputedStyle;
  globalThis.window = { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
  const events = createEventBus();
  const game = createPlainMockGame();
  game.view.active = false;
  game.view.alive = false;
  game.getLocalState = () => null;
  game.phase = PHASE.PREROUND;
  game.timeLeft = 60000;
  game.match = { ...game.match, mode: 'bomb', phase: PHASE.PREROUND };
  game.getEconomy = () => economy;
  const layer = hudDom.document.createElement('div');
  const values = { showPing: true, showFps: false, fov: 90 };
  const env = { appState: 'preround', mode: 'game', panel: null, sway: null };
  const ctx = {
    events,
    game,
    mapDef,
    params: {},
    session: createSessionKind({}),
    debug: { frame: { now: 10000, dt: 0.016, time: 10 }, reportError() {}, registerCommand() {}, stats: () => ({ fps: 144 }) },
    dom: { hud: layer, canvas: { clientWidth: 1280, clientHeight: 720 } },
    app: { getState: () => env.appState },
    input: { getMode: () => env.mode, isPointerLocked: () => true },
    settings: { get: (key) => values[key], set() {} },
    net: { getPing: () => 31 },
    shell: { getPanel: () => env.panel },
    viewmodel: { getSway: (out) => out },
    engine: null,
  };
  const hud = createHud();
  hud.init(ctx);
  hud.onMatchStart(game.match, mapDef);
  for (let i = 0; i < 3; i++) {
    ctx.debug.frame.now += 16;
    game.serverTime += 16;
    hud.update(0.016, ctx.debug.frame);
  }
  const root = layer.children[0];
  const text = hudDom.textOf(hudDom.byClass(root, 'hud-pre__credits'));
  hud.dispose();
  return text;
}

test('the buy board marks a balance at the cap: excess Scrap lost is not silent', { skip }, () => {
  dom = dom || installDom();
  const panel = board(ledger(CREDIT_CAP));
  assert.equal(textOf(byClass(panel.el, 'sh-buy__amount')[0]), `${CREDIT_CAP.toLocaleString('en-US')} Scrap`, 'the balance is still the server\'s');
  assert.match(textOf(byClass(panel.el, 'sh-buy__streak')[0]), /at cap, excess lost/, 'the board says the cap is losing the excess');
  const under = board(ledger(START_CREDITS));
  assert.doesNotMatch(textOf(byClass(under.el, 'sh-buy__streak')[0]), /at cap/, 'below the cap there is nothing to say');
});

test('the pre-round economy line marks a balance at the cap: excess Scrap lost is not silent', { skip }, () => {
  assert.equal(hudCredits(ledger(CREDIT_CAP)), `${CREDIT_CAP.toLocaleString('en-US')} Scrap \u00b7 at cap, excess lost`, 'the HUD line says the cap is losing the excess');
  assert.equal(hudCredits(ledger(START_CREDITS)), `${START_CREDITS.toLocaleString('en-US')} Scrap`, 'below the cap the line is unchanged');
});
