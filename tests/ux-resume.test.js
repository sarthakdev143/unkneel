// RESUME after Esc, from the shell's side (CONTRACT 7.7, 9.12; the owner, 2026-11-21: "resume match is
// difficult"). Measured headed with a real Esc: RESUME pressed inside Chrome's exit cooldown closed the
// pause at once, the lock was refused, "CLICK TO RESUME" came up over the match and control came back
// only on a later retry or a second click. Now, with keyboard and mouse, the pause stays up with RESUME
// reading "Resuming…" until the lock is held, and closes then; refused, it stays with RESUME ready.
// Touch, a pad and autoplay close it at once as before. core-input pins the request itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';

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
const shellMod = canStubCss ? await import('../client/src/ui/shell/index.js') : null;

/** core/input as the shell sees it: each press's answer is given by the test. */
function fakeInput(device = 'kbm') {
  const asks = [];
  const input = {
    device,
    locked: false,
    asks,
    getDevice: () => input.device,
    isPointerLocked: () => input.locked,
    isLockPending: () => asks.some((a) => !a.done),
    requestPointerLock() {
      const open = asks.find((a) => !a.done);
      if (open) return open.promise;
      const ask = { done: false };
      ask.promise = new Promise((resolve) => {
        ask.answer = (ok) => {
          ask.done = true;
          if (ok) input.locked = true;
          resolve(ok);
        };
      });
      asks.push(ask);
      return ask.promise;
    },
  };
  return input;
}

const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

async function withPause(fn, { input = fakeInput(), params = {} } = {}) {
  const dom = installDom();
  const events = createEventBus();
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const match = { matchId: 1, mode: 'tdm', mapId: 'drydock', scoreLimit: 50, timeLimitMs: 600000, phase: 2, teamScores: [3, 2] };
  const ctx = {
    events,
    params,
    input,
    dom: { shell: shellLayer, overlay },
    debug: { reportError() {}, registerCommand() {} },
    settings: { get: () => undefined, set() {} },
    app: { getState: () => 'live', getPrevState: () => 'live', isInMatch: () => true },
    game: {
      getRoom: () => ({ code: 'ABCDE', phase: 'match', settings: { isPublic: true, mode: 'tdm', mapId: 'drydock' }, players: [] }),
      getLocalId: () => 1, getLocalView: () => ({ alive: true }), getProfile: () => null, getAccountConfig: () => null,
      getLoadout: () => ({ primary: 'kr7', secondary: 'p9', tactical: 'flash' }), getMatch: () => match, getPhase: () => 2,
      getTeamOf: () => 1, getPlayerName: () => 'Vik', getScores: () => [], getTeamScores: () => [3, 2], getPhaseTimeLeft: () => 60000,
    },
    engine: null,
  };
  const lockAsks = [];
  events.on(EV.UI_REQUEST_POINTER_LOCK, () => lockAsks.push(1));
  const shell = shellMod.createShell();
  shell.init(ctx);
  shell.openPanel('pause');
  const items = () => [...shellLayer.querySelectorAll('.sh-pause__item')];
  try {
    await fn({ dom, shell, input, events, items, resume: () => items()[0], lockAsks });
  } finally {
    shell.dispose();
    dom.restore();
  }
}

test('keyboard and mouse: RESUME keeps the pause up, reading "Resuming…", until the lock is held; then it closes without asking again', opts, () =>
  withPause(async ({ dom, shell, input, resume, lockAsks }) => {
    dom.tap(resume());
    assert.equal(shell.getPanel(), 'pause', 'the menu stays while the lock is asked for');
    assert.equal(textOf(resume()), 'Resuming…');
    assert.equal(input.asks.length, 1, 'core asked once');
    dom.tap(resume());
    assert.equal(input.asks.length, 1, 'a second press asks nothing more');
    await settle();
    assert.equal(shell.getPanel(), 'pause', 'still up: no answer yet (the cooldown is running)');
    input.asks[0].answer(true);
    await settle();
    assert.equal(shell.getPanel(), null, 'held: the pause goes');
    assert.equal(lockAsks.length, 0, 'and its closing asks for nothing (no second request)');
  }));

test('refused: the pause stays with RESUME ready and focused; never an unlocked match with no menu', opts, () =>
  withPause(async ({ dom, shell, input, resume }) => {
    dom.tap(resume());
    input.asks[0].answer(false);
    await settle();
    assert.equal(shell.getPanel(), 'pause');
    assert.equal(textOf(resume()), 'Resume');
    assert.equal(dom.doc.activeElement, resume(), 'RESUME has the focus, ready');
    dom.tap(resume());
    assert.equal(input.asks.length, 2, 'the next press is a new request');
    input.asks[1].answer(true);
    await settle();
    assert.equal(shell.getPanel(), null);
  }));

// Esc is no user activation (Chrome 158, measured: `navigator.userActivation.isActive` false in an
// Esc keydown after 5 s idle; true for Enter and Space), so a lock asked for from it can be refused
// and the pause would sit on "Resuming…". Esc never asks: the pause stays, RESUME focused and saying
// what to do. Enter or Space on RESUME are activations: they take the click's path.
test('Esc on the pause never asks for the lock: the pause stays, RESUME focused, reading "Click to resume"; a click then resumes', opts, () =>
  withPause(async ({ dom, shell, input, resume }) => {
    dom.key('Escape');
    assert.equal(shell.getPanel(), 'pause', 'never closed into an unlocked match');
    assert.equal(input.asks.length, 0, 'nothing asked: a refusal would leave "Resuming…" stuck');
    assert.equal(textOf(resume()), 'Click to resume');
    assert.equal(dom.doc.activeElement, resume(), 'RESUME has the focus, ready');
    dom.key('Escape');
    assert.equal(input.asks.length, 0, 'Esc again: still nothing');
    dom.tap(resume());
    assert.equal(textOf(resume()), 'Resuming…');
    assert.equal(input.asks.length, 1);
    dom.key('Escape');
    assert.equal(textOf(resume()), 'Resuming…', 'Esc while it waits changes nothing');
    assert.equal(input.asks.length, 1);
    input.asks[0].answer(true);
    await settle();
    assert.equal(shell.getPanel(), null);
  }));

test("Enter or Space on a focused RESUME is an activation: it takes the click's path (the cooldown wait, then the lock)", opts, async () => {
  for (const key of ['Enter', ' ']) {
    await withPause(async ({ dom, shell, input, resume }) => {
      resume().focus();
      dom.press(key);
      assert.equal(shell.getPanel(), 'pause');
      assert.equal(textOf(resume()), 'Resuming…', JSON.stringify(key));
      assert.equal(input.asks.length, 1);
      input.asks[0].answer(true);
      await settle();
      assert.equal(shell.getPanel(), null);
    });
  }
});

test("a pad's B (Esc) or touch still closes the pause at once", opts, async () => {
  for (const device of ['gamepad', 'touch']) {
    const input = fakeInput(device);
    await withPause(async ({ dom, shell }) => {
      dom.key('Escape');
      assert.equal(shell.getPanel(), null, device);
      assert.equal(input.asks.length, 0);
    }, { input });
  }
});

test('a page opened from the pause while it resumes: the press is dropped (core answers false), and the pause is back with RESUME ready', opts, () =>
  withPause(async ({ dom, shell, input, items, resume }) => {
    // Settings is a chunk of its own (slim-boot): in, as a match's loading screen has it.
    await shell.panelReady('settings');
    dom.tap(resume());
    dom.tap(items()[2]);
    assert.equal(shell.getPanel(), 'settings');
    input.asks[0].answer(false);
    await settle();
    assert.equal(shell.getPanel(), 'settings', 'nothing closes under Settings');
    shell.closePanel(true);
    assert.equal(shell.getPanel(), 'pause');
    assert.equal(textOf(resume()), 'Resume');
  }));

test('touch, a pad, autoplay, a lock already held: RESUME closes at once, as before', opts, async () => {
  for (const [label, input, params] of [
    ['pad', fakeInput('gamepad'), {}],
    ['touch', fakeInput('touch'), {}],
    ['autoplay', fakeInput('kbm'), { autoplay: true }],
    ['locked', Object.assign(fakeInput('kbm'), { locked: true }), {}],
  ]) {
    await withPause(async ({ dom, shell, resume, lockAsks }) => {
      dom.tap(resume());
      assert.equal(shell.getPanel(), null, `${label}: closed at once`);
      assert.equal(input.asks.length, 0, `${label}: no lock asked by the pause itself`);
      assert.equal(lockAsks.length, 1, `${label}: the usual UI_REQUEST_POINTER_LOCK (core ignores it off the mouse)`);
    }, { input, params });
  }
});
