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
async function withShell(fn, { state: first = 'menu', online = false } = {}) {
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
    // Online: PLAY can be pressed (Home waits for the server otherwise).
    net: online ? { getStatus: () => 'open', getPing: () => 20 } : undefined,
  };
  const sent = [];
  events.on(EV.UI_QUICK_PLAY, (p) => sent.push(p));
  const shell = mod.createShell();
  shell.init(ctx);
  const go = (next) => {
    const prev = state;
    state = next;
    events.emit(EV.APP_STATE, { state: next, prev });
  };
  try {
    await fn({ dom, ctx, shell, go, overlay, shellLayer, errors, sent });
  } finally {
    shell.dispose();
    dom.restore();
  }
}

/** Stands `loader` in for a lazy panel's chunk (Profile's unless named) for the length of `fn`. */
async function withLoader(loader, fn, name = 'profile') {
  const real = mod.LAZY_PANELS[name];
  mod.LAZY_PANELS[name] = loader;
  try {
    await fn();
  } finally {
    mod.LAZY_PANELS[name] = real;
  }
}

/** A loader the test lets go of: `release()` resolves it with the real factory, `fail(err)` rejects it. */
function heldLoader(name = 'profile') {
  const real = mod.LAZY_PANELS[name];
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

test('Home fetches its lazy panels once it has settled (firstrun-2 review): Challenges and the Private room open at once on a press', opts, async () => {
  const names = ['challenges', 'room', 'profile'];
  const real = Object.fromEntries(names.map((k) => [k, mod.LAZY_PANELS[k]]));
  const calls = Object.fromEntries(names.map((k) => [k, 0]));
  for (const k of names) {
    mod.LAZY_PANELS[k] = () => {
      calls[k]++;
      return real[k]();
    };
  }
  try {
    await withShell(async ({ dom, shell }) => {
      await settle();
      assert.deepEqual(calls, { challenges: 0, room: 0, profile: 0 }, 'not while Home comes up');
      dom.flush();
      await settle();
      assert.deepEqual(calls, { challenges: 1, room: 1, profile: 1 }, 'once it has settled (its timer, then the browser idle)');
      await shell.panelReady('room');
      shell.openPanel('room');
      assert.equal(shell.getPanel(), 'room', 'the press opens it at once');
      assert.equal(calls.room, 1, 'no second fetch');
    });
  } finally {
    Object.assign(mod.LAZY_PANELS, real);
  }
});

test('PLAY drops a lazy panel still on its way (firstrun-2 review): a slow Private room never opens over "Finding match"', opts, async () => {
  const held = heldLoader('room');
  await withLoader(held.loader, () =>
    withShell(async ({ dom, shell, shellLayer, sent }) => {
      shell.update(1 / 60, {});
      shell.openPanel('room');
      assert.equal(shell.getPanel(), null, 'its chunk is on its way');
      dom.tap(shellLayer.querySelector('[data-id="play"]'));
      assert.equal(sent.length, 1, 'PLAY went: finding a match');
      held.release();
      await settle();
      assert.equal(shell.getPanel(), null, 'the room panel never opens over the search');
    }, { online: true }), 'room');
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
        // Settings is a chunk of its own too (slim-boot): in first, so the only race is Profile's.
        if (meanwhile === 'settings') await shell.panelReady('settings');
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

// Settings and Controls are lazy panels too (slim-boot, 2026-11-27; CONTRACT 9.12): their code (with
// gentle.js and settingsModel.js) left the first load, their sheet (gentle.css) did not. The paths a
// player meets them on: Home's gear and the lobby, and the Pause of a match.
const PAGES = [
  ['settings', '.sh-modal--settings'],
  ['controls', '.sh-modal--controls'],
];
/** Where the focus lands on each page's first open, as it always did: Settings on its first category, Controls on its first key line. */
async function focusOnOpen(name, shellLayer, dom) {
  const { linesOf } = await import('../client/src/ui/shell/gentle.js');
  const a = dom.doc.activeElement;
  if (name === 'settings') return a?.dataset?.id === 'graphics';
  return !!a && a === linesOf(shellLayer.querySelector('.sh-modal--controls'))[0];
}

for (const [name, sel] of PAGES) {
  test(`${name} is a lazy panel (slim-boot): asked for on Home, nothing is up until its chunk is in, then it opens with the focus where it always was`, opts, async () => {
    assert.equal(typeof mod.LAZY_PANELS[name], 'function', 'a chunk of its own');
    const held = heldLoader(name);
    await withLoader(held.loader, () =>
      withShell(async ({ dom, shell, shellLayer, errors }) => {
        shell.openPanel(name);
        await settle();
        assert.equal(shell.getPanel(), null, 'not up before the chunk');
        assert.equal(shellLayer.querySelector(sel), null);
        held.release();
        await settle();
        assert.equal(shell.getPanel(), name, 'up when it comes');
        assert.ok(shellLayer.querySelector(sel)?.isConnected, 'built and mounted');
        assert.ok(await focusOnOpen(name, shellLayer, dom), `the focus: ${dom.doc.activeElement?.textContent}`);
        // Esc closes it as before.
        dom.key('Escape');
        assert.equal(shell.getPanel(), null, 'Esc closes it');
        assert.deepEqual(errors, []);
      }), name);
  });

  test(`${name} from the Pause of a match (slim-boot): it opens over the Pause when its chunk comes; Esc is back on the Pause, RESUME focused`, opts, async () => {
    const held = heldLoader(name);
    await withLoader(held.loader, () =>
      withShell(async ({ dom, shell, shellLayer, errors }) => {
        shell.openPanel('pause');
        assert.equal(shell.getPanel(), 'pause');
        const line = [...shellLayer.querySelectorAll('.sh-pause__item')].find((b) => textOf(b).toLowerCase() === name);
        assert.ok(line, `the Pause has a ${name} line`);
        dom.tap(line);
        assert.equal(shell.getPanel(), 'pause', 'the Pause stays up while the chunk is on its way');
        held.release();
        await settle();
        assert.equal(shell.getPanel(), name, 'over the Pause');
        assert.ok(await focusOnOpen(name, shellLayer, dom), `the focus: ${dom.doc.activeElement?.textContent}`);
        dom.key('Escape');
        assert.equal(shell.getPanel(), 'pause', 'Esc steps back to the Pause');
        assert.equal(textOf(dom.doc.activeElement), 'Resume', 'RESUME has the focus, as before');
        assert.deepEqual(errors, []);
      }, { state: 'live' }), name);
  });

  test(`${name}: a double press while its chunk is on its way shares the one load and opens it once`, opts, async () => {
    const held = heldLoader(name);
    await withLoader(held.loader, () =>
      withShell(async ({ shell, shellLayer }) => {
        shell.openPanel(name);
        shell.openPanel(name);
        await settle();
        assert.equal(held.calls(), 1, 'one load');
        held.release();
        await settle();
        assert.equal(shell.getPanel(), name);
        assert.equal(shellLayer.querySelectorAll(sel).length, 1, 'one page');
        shell.closePanel(true);
        assert.equal(shell.getPanel(), null, 'one close closes it: it was stacked once');
      }), name);
  });

  test(`${name}: a chunk that does not come toasts, opens nothing, and the next press loads it again`, opts, async () => {
    let calls = 0;
    const real = mod.LAZY_PANELS[name];
    let failing = true;
    await withLoader(() => {
      calls++;
      return failing ? Promise.reject(new Error('Failed to fetch dynamically imported module')) : real();
    }, () =>
      withShell(async ({ shell, overlay, errors }) => {
        shell.openPanel(name);
        await settle();
        assert.equal(shell.getPanel(), null);
        assert.match(textOf(overlay), new RegExp(mod.PANEL_LOAD_FAILED.replace(/[.']/g, '.')));
        assert.equal(errors.length, 1, errors.join(' | '));
        assert.match(errors[0], new RegExp(`shell:panel:${name}`));
        failing = false;
        shell.openPanel(name);
        await settle();
        await shell.panelReady(name);
        await settle();
        assert.equal(shell.getPanel(), name, 'the second press opens it');
        assert.equal(calls, 2);
      }), name);
  });
}

test('Settings and Controls are fetched once Home has settled, and while a match loads (slim-boot)', opts, async () => {
  const names = ['settings', 'controls'];
  const real = Object.fromEntries(names.map((k) => [k, mod.LAZY_PANELS[k]]));
  const calls = { settings: 0, controls: 0 };
  for (const k of names) {
    mod.LAZY_PANELS[k] = () => {
      calls[k]++;
      return real[k]();
    };
  }
  try {
    await withShell(async ({ dom, shell }) => {
      await settle();
      assert.deepEqual(calls, { settings: 0, controls: 0 }, 'not while Home comes up');
      dom.flush();
      await settle();
      assert.deepEqual(calls, { settings: 1, controls: 1 }, 'once Home has settled');
      await shell.panelReady('settings');
      shell.openPanel('settings');
      assert.equal(shell.getPanel(), 'settings', 'the press opens it at once');
      assert.equal(calls.settings, 1, 'no second fetch');
    });
    calls.settings = calls.controls = 0;
    await withShell(async ({ go }) => {
      go('loading');
      await settle();
      assert.deepEqual(calls, { settings: 1, controls: 1 }, 'asked for as the match loads');
    });
  } finally {
    Object.assign(mod.LAZY_PANELS, real);
  }
});

test('the round going live keeps a page on its way (slim-boot): Settings asked for over the pre-round\'s Pause opens when its chunk comes', opts, async () => {
  const held = heldLoader('settings');
  await withLoader(held.loader, () =>
    withShell(async ({ shell, go }) => {
      shell.openPanel('pause');
      shell.openPanel('settings');
      go('live');
      assert.equal(shell.getPanel(), 'pause', 'the Pause stays as the round goes live');
      held.release();
      await settle();
      assert.equal(shell.getPanel(), 'settings', 'and the page opens over it');
    }, { state: 'preround' }), 'settings');
});
