// The portal rule for the whole screen (2026-12-07; CONTRACT 9.14, PORTALS.md): a portal that gives
// fullscreen itself (CrazyGames) does not let the game ask for it. A game's own ask would take the
// frame out of the platform's own size, and with it the shell's compact layout (Home's 44 px mode
// tag, portal-qa's check). The shell owns that rule, the core's fullscreen feature (9.1) stands as
// it is everywhere else: the feature's own switch says so for the session only (never saved), the
// Settings row for it is not shown (the platform owns it there), and F says so instead of asking.
// On the small DOM of tests/support/v3dom.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';
import { createSettings, SETTINGS_KEY } from '../client/src/core/settings.js';
import { portalOwnsFullscreen } from '../client/src/ui/shell/model.js';
import { visibleRows } from '../client/src/ui/shell/settingsModel.js';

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
const mod = canStubCss ? await import('../client/src/ui/shell/index.js') : null;

/** The shell on Home, on a fake ctx; `fn` may be async. */
async function withShell(fn, { portal = null } = {}) {
  const dom = installDom();
  const events = createEventBus();
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const errors = [];
  const saved = {};
  const settings = createSettings({
    storage: { getItem: (k) => (k in saved ? saved[k] : null), setItem: (k, v) => { saved[k] = v; } },
    events,
  });
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError: (s, e) => errors.push(`${s}: ${e && e.message}`), registerCommand() {} },
    settings,
    portal,
    app: { getState: () => 'menu', getPrevState: () => 'menu', isInMatch: () => false },
    game: {
      getRoom: () => null, getLocalId: () => 1, getScores: () => [], getTeamScores: () => [],
      getPhase: () => 0, getPlayerName: () => 'Vik', getPhaseTimeLeft: () => 0, getTeamOf: () => 1,
      getProfile: () => null, getAccountConfig: () => null, getLoadout: () => null,
      getMatch: () => null, getResult: () => null,
    },
    engine: null,
    net: { getStatus: () => 'open', getPing: () => 20 },
  };
  const shell = mod.createShell();
  shell.init(ctx);
  try {
    await fn({ dom, ctx, shell, settings, saved, errors });
  } finally {
    shell.dispose();
    dom.restore();
  }
}

test('the portals that give fullscreen themselves are the ones that prohibit a game\'s own', () => {
  assert.equal(portalOwnsFullscreen({ name: 'crazygames' }), true);
  assert.equal(portalOwnsFullscreen({ name: 'poki' }), false);
  assert.equal(portalOwnsFullscreen({ name: '' }), false);
  assert.equal(portalOwnsFullscreen({}), false);
  assert.equal(portalOwnsFullscreen(null), false);
  assert.equal(portalOwnsFullscreen(undefined), false);
});

test('in such a portal the game never asks for the whole screen: the feature\'s own switch says so, for the session only', opts, async () => {
  await withShell(async ({ settings, saved }) => {
    assert.equal(settings.get('fullscreen'), false, 'the game does not ask for the screen');
    assert.equal(settings.defaults.fullscreen, true, 'the feature itself stands');
    assert.equal(saved[SETTINGS_KEY], undefined, 'the session says so; nothing is saved');
  }, { portal: { name: 'crazygames' } });
});

test('outside such a portal the feature stands as it is', opts, async () => {
  await withShell(async ({ settings }) => {
    assert.equal(settings.get('fullscreen'), true, 'no portal: the game asks');
  });
  await withShell(async ({ settings }) => {
    assert.equal(settings.get('fullscreen'), true, 'another portal: the game asks');
  }, { portal: { name: 'poki' } });
});

test('F is the tactical in such a portal too: it travels, and the fullscreen action says so instead of asking', opts, async () => {
  await withShell(async ({ dom, ctx }) => {
    const seen = [];
    window.addEventListener('keydown', (ev) => seen.push(ev.code), false);
    dom.key('f', { code: 'KeyF' });
    assert.deepEqual(seen, ['KeyF'], 'F travels: it is the tactical, never a fullscreen key');
    ctx.events.emit(EV.INPUT_ACTION, { action: 'fullscreen', down: true });
    assert.match(textOf(dom.doc.body.querySelector('.sh-toasts')), /platform provides fullscreen/i);
  }, { portal: { name: 'crazygames' } });
});

test('outside such a portal the fullscreen action is the game\'s own again', opts, async () => {
  await withShell(async ({ dom, ctx }) => {
    const seen = [];
    window.addEventListener('keydown', (ev) => seen.push(ev.code), false);
    dom.key('f', { code: 'KeyF' });
    assert.deepEqual(seen, ['KeyF'], 'the key travels on: the feature stands');
    ctx.events.emit(EV.INPUT_ACTION, { action: 'fullscreen', down: true });
    assert.doesNotMatch(textOf(dom.doc.body.querySelector('.sh-toasts')), /platform provides fullscreen/i);
  });
});

test('the Settings row for it is not shown where the platform provides it', () => {
  const none = { touch: false, gamepad: false };
  const get = () => true;
  const keys = (rows) => rows.map((r) => r.key);
  assert.deepEqual(keys(visibleRows('graphics', { devices: none, get })), ['quality', 'fpsCap', 'fov', 'fullscreen'], 'elsewhere the row is there');
  assert.deepEqual(keys(visibleRows('graphics', { devices: none, get, platformProvides: 'fullscreen' })), ['quality', 'fpsCap', 'fov'], 'in such a portal it is not');
});
