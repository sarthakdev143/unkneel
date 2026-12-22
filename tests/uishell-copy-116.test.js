// CRITIQUE 1.16: local shell error copy says what happened and what the player can do.
// Pins the Controls empty list, the Loadout 3D preview fallback and Sign in's server wait.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const shell = { closePanel() {}, closeAll() {}, toast() {} };

test('Controls: an empty key list says the bindings could not load and how to retry', opts, async () => {
  const dom = installDom();
  try {
    const { createControlsPanel } = await import('../client/src/ui/shell/panelControls.js');
    const events = createEventBus();
    const ctx = {
      events,
      settings: { get: () => undefined, defaults: {} },
      app: { getState: () => 'menu' },
      input: { isTouchEnabled: () => false, getDevice: () => 'kbm', getBindings: () => [] },
    };
    const panel = createControlsPanel(ctx, shell);
    try {
      panel.show();
      const note = panel.el.querySelector('.sh-gentle__empty');
      assert.ok(note, 'the empty-list note');
      assert.equal(note.hidden, false, 'shown when there are no rows');
      assert.equal(textOf(note), "Key bindings couldn't load. Reopen Controls to try again.");
    } finally {
      panel.hide();
      panel.dispose();
    }
  } finally {
    dom.restore();
  }
});

test('Loadout: a failed 3D preview says it could not load, everything else works, and reopening retries', opts, async () => {
  const dom = installDom();
  try {
    const { createLoadoutPanel } = await import('../client/src/ui/shell/panelLoadout.js');
    const events = createEventBus();
    const loadout = { primary: 'kr7', secondary: 'p9', tactical: 'flash' };
    const profile = { kind: 'guest', level: 1 };
    const ctx = {
      events,
      settings: { get: () => undefined },
      game: {
        getLoadout: () => loadout,
        getProfile: () => profile,
        getAccountConfig: () => ({ google: '', support: '' }),
        getLocalView: () => ({ active: false, alive: true }),
        getPhase: () => -1,
        getSpawnSwap: () => 0,
      },
      session: { offline: false },
      app: { isInMatch: () => false, getState: () => 'menu' },
      engine: { getQuality: () => null },
      weaponModels: {},
      debug: { reportError() {} },
    };
    const panel = createLoadoutPanel(ctx, shell);
    try {
      panel.show();
      const stage = panel.el.querySelector('.sh-arsenal__stage');
      assert.ok(stage.classList.contains('is-empty'), 'the stage has no model to show');
      assert.equal(textOf(panel.el.querySelector('.sh-arsenal__unavailable')), "The 3D preview couldn't load. Everything else works — reopen Loadout to try again.");
    } finally {
      panel.dispose();
    }
  } finally {
    dom.restore();
  }
});

test('Sign in: while the server has not answered, the line says so and what to do instead of an indefinite wait', opts, async () => {
  const dom = installDom();
  try {
    const { createSigninPanel } = await import('../client/src/ui/shell/panelSignin.js');
    const events = createEventBus();
    const ctx = { events, game: null };
    const panel = createSigninPanel(ctx, shell);
    try {
      panel.show();
      const status = panel.el.querySelector('.sh-signin__status');
      assert.equal(textOf(status), "Can't reach the server yet. Check your connection, then reopen this window.");
      assert.equal(status.classList.contains('is-error'), false);
    } finally {
      panel.dispose();
    }
  } finally {
    dom.restore();
  }
});
