// Lazy panels (gait-1, 2026-11-26; CONTRACT 9.12): Profile is a chunk of its own, out of the first
// load (tests/build-size). The shell import()s it the first time it is asked for and while a match
// loads; a panel asked for before its chunk is in opens when it comes, checked again then, unless
// something else was asked for meanwhile; a chunk that does not come says so and the next ask tries
// again. On the small DOM of tests/support/v3dom.js.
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
const mod = canStubCss ? await import('../client/src/ui/shell/index.js') : null;

/** Lets the promise jobs queued so far (and those they queue) run. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};

/** The whole shell on Home (state 'menu'), on a fake ctx; `fn` may be async. */
async function withShell(fn, { state: first = 'menu' } = {}) {
  const dom = installDom();
  const events = createEventBus();
  let state = first;
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const errors = [];
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError: (s, e) => errors.push(`${s}: ${e && e.message}`), registerCommand() {} },
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : k === 'loadout' ? { primary: 'kr7', secondary: 'p9', tactical: 'flash' } : undefined), set() {} },
    app: { getState: () => state, getPrevState: () => 'menu', isInMatch: () => ['loading', 'preround', 'live', 'postmatch'].includes(state) },
    game: {
      getRoom: () => null, getLocalId: () => 1, getLocalView: () => ({ alive: true }), getProfile: () => null, getAccountConfig: () => null,
      getLoadout: () => ({ primary: 'kr7', secondary: 'p9', tactical: 'flash' }), getMatch: () => null, getResult: () => null, getPhase: () => 0,
      getTeamOf: () => 1, getPlayerName: () => 'Vik', getScores: () => [], getTeamScores: () => [0, 0], getPhaseTimeLeft: () => 0,
    },
    engine: null,
  };
  const shell = mod.createShell();
  shell.init(ctx);
  const go = (next) => {
    const prev = state;
    state = next;
    events.emit(EV.APP_STATE, { state: next, prev });
  };
  try {
    await fn({ dom, ctx, shell, go, overlay, shellLayer, errors });
  } finally {
    shell.dispose();
    dom.restore();
  }
}

/** Stands `loader` in for Profile's chunk for the length of `fn`. */
async function withLoader(loader, fn) {
  const real = mod.LAZY_PANELS.profile;
  mod.LAZY_PANELS.profile = loader;
  try {
    await fn();
  } finally {
    mod.LAZY_PANELS.profile = real;
  }
}

/** A loader the test lets go of: `release()` resolves it with the real factory, `fail(err)` rejects it. */
function heldLoader() {
  const real = mod.LAZY_PANELS.profile;
  let release;
  let fail;
  let calls = 0;
  const gate = new Promise((res, rej) => {
    release = res;
    fail = rej;
  });
  return {
    loader: () => {
      calls++;
      return gate.then(() => real());
    },
    release: () => release(),
    fail: (err) => fail(err),
    calls: () => calls,
  };
}

test('Profile, asked for on Home, opens once its chunk is in', opts, async () => {
  await withShell(async ({ shell, shellLayer, errors }) => {
    shell.openPanel('profile');
    await shell.panelReady('profile');
    await settle();
    assert.equal(shell.getPanel(), 'profile');
    assert.ok(shellLayer.querySelector('.sh-prof'), 'the Profile panel is built and mounted');
    assert.deepEqual(errors, []);
  });
});

test('Challenges is a lazy panel too (firstrun-2): asked for on Home, it opens once its chunk is in', opts, async () => {
  assert.equal(typeof mod.LAZY_PANELS.challenges, 'function', 'a chunk of its own');
  await withShell(async ({ shell, shellLayer, errors }) => {
    shell.openPanel('challenges');
    await shell.panelReady('challenges');
    await settle();
    assert.equal(shell.getPanel(), 'challenges');
    assert.ok(shellLayer.querySelector('.sh-modal--challenges'), 'the Challenges panel is built and mounted');
    assert.deepEqual(errors, []);
  });
});

test('the Private room is a lazy panel too (firstrun-2): asked for on Home, it opens once its chunk is in', opts, async () => {
  assert.equal(typeof mod.LAZY_PANELS.room, 'function', 'a chunk of its own');
  await withShell(async ({ shell, shellLayer, errors }) => {
    shell.openPanel('room');
    await shell.panelReady('room');
    await settle();
    assert.equal(shell.getPanel(), 'room');
    assert.ok(shellLayer.querySelector('.sh-modal--room'), 'the Private room is built and mounted');
    assert.deepEqual(errors, []);
  });
});

test('a lazy panel asked for before its chunk is in: nothing is up until it comes, then it opens', opts, async () => {
  const held = heldLoader();
  await withLoader(held.loader, () =>
    withShell(async ({ shell }) => {
      shell.openPanel('profile');
      await settle();
      assert.equal(shell.getPanel(), null, 'not up before the chunk');
      assert.equal(shell.isBlocking(), false);
      held.release();
      await settle();
      assert.equal(shell.getPanel(), 'profile', 'up when it comes');
      assert.equal(held.calls(), 1);
      // In now: the next ask is at once, with no second load.
      shell.closeAll();
      shell.openPanel('profile');
      assert.equal(shell.getPanel(), 'profile');
      assert.equal(held.calls(), 1);
    }),
  );
});

test('a lazy panel does not open when something else was asked for, closed or the state changed before its chunk came', opts, async () => {
  for (const meanwhile of ['settings', 'closeAll', 'escape', 'state']) {
    const held = heldLoader();
    await withLoader(held.loader, () =>
      withShell(async ({ shell, go, dom }) => {
        shell.openPanel('profile');
        if (meanwhile === 'settings') shell.openPanel('settings');
        if (meanwhile === 'closeAll') shell.closeAll();
        if (meanwhile === 'escape') dom.key('Escape');
        if (meanwhile === 'state') go('lobby');
        held.release();
        await settle();
        assert.equal(shell.getPanel(), meanwhile === 'settings' ? 'settings' : null, `after ${meanwhile}`);
      }),
    );
  }
});

test('a lazy panel whose chunk arrives in a state it may not open in stays shut', opts, async () => {
  const held = heldLoader();
  await withLoader(held.loader, () =>
    withShell(async ({ shell, ctx }) => {
      shell.openPanel('profile');
      // The state moved on without the shell hearing of it yet: checked again when the chunk comes.
      ctx.app.getState = () => 'live';
      held.release();
      await settle();
      assert.equal(shell.getPanel(), null);
    }),
  );
});

test("a lazy panel's chunk that does not come: an error toast, no panel, and the next ask loads it again", opts, async () => {
  let calls = 0;
  const real = mod.LAZY_PANELS.profile;
  let failing = true;
  await withLoader(() => {
    calls++;
    return failing ? Promise.reject(new Error('Failed to fetch dynamically imported module')) : real();
  }, () =>
    withShell(async ({ shell, overlay, errors }) => {
      shell.openPanel('profile');
      await settle();
      assert.equal(shell.getPanel(), null);
      assert.match(textOf(overlay), new RegExp(mod.PANEL_LOAD_FAILED.replace(/[.']/g, '.')));
      assert.equal(errors.length, 1, errors.join(' | '));
      assert.match(errors[0], /shell:panel:profile/);
      failing = false;
      shell.openPanel('profile');
      await settle();
      assert.equal(shell.getPanel(), 'profile', 'the button is still live: the second press opens it');
      assert.equal(calls, 2);
    }),
  );
});

test('the lazy panels are fetched while a match loads, so Profile opens at once from the Debrief', opts, async () => {
  const held = heldLoader();
  await withLoader(held.loader, () =>
    withShell(async ({ shell, go }) => {
      go('loading');
      await settle();
      assert.equal(held.calls(), 1, 'asked for as the match loads');
      held.release();
      await settle();
      go('preround');
      go('live');
      go('postmatch');
      shell.openPanel('profile');
      assert.equal(shell.getPanel(), 'profile', 'at once: no wait on the press');
      assert.equal(held.calls(), 1);
    }),
  );
});
