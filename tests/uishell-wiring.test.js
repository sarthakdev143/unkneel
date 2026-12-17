// The shell's own wiring (CONTRACT 9.12): what an open panel puts between the player and the world
// (the scrim, the engine's blur), the rules that close the loadout board (a respawn after a death, the
// round going live, the board closed while dead), Esc over a panel, and notices that belong to the
// screen they were raised on. The whole shell on the small DOM of tests/support/v3dom.js.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { PHASE } from '../shared/constants.js';
import { installDom, textOf } from './support/v3dom.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss ? { shell: await import('../client/src/ui/shell/index.js') } : null;

/** Lets the promise jobs queued so far (and those they queue) run. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};

/**
 * The whole shell in a match, the local player alive; `at` is what the app and the game say, and
 * `engine` records the blur the shell asks of the world behind it.
 */
function withShell(fn, { state: first = 'live' } = {}) {
  const dom = installDom();
  const events = createEventBus();
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const errors = [];
  const at = { state: first, swap: 4000, alive: true, phase: PHASE.LIVE };
  const blurs = [];
  const engine = { screenFx: { setBlur: (v) => blurs.push(v) } };
  const room = { code: 'ABCDE', phase: 'match', settings: { isPublic: true, mode: 'tdm', mapId: 'drydock' }, players: [{ id: 1, name: 'Vik', team: 1, isBot: false }] };
  const match = { matchId: 1, mode: 'tdm', mapId: 'drydock', scoreLimit: 50, timeLimitMs: 600000, phase: PHASE.LIVE, teamScores: [0, 0] };
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError: (s, e) => errors.push(`${s}: ${e && e.message}`), registerCommand() {} },
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : k === 'loadout' ? { primary: 'kr7', secondary: 'p9', tactical: 'flash' } : undefined), set() {} },
    app: {
      getState: () => at.state,
      getPrevState: () => at.state,
      isInMatch: () => at.state === 'preround' || at.state === 'live',
    },
    game: {
      getRoom: () => room, getLocalId: () => 1, getLocalView: () => ({ active: true, alive: at.alive }), getProfile: () => null, getAccountConfig: () => null,
      getLoadout: () => ({ primary: 'kr7', secondary: 'p9', tactical: 'flash' }), getMatch: () => match, getResult: () => null, getPhase: () => at.phase,
      getTeamOf: () => 1, getPlayerName: () => 'Vik', getScores: () => [], getTeamScores: () => [0, 0], getPhaseTimeLeft: () => 60000,
      isHost: () => false,
      getSpawnSwap: () => (at.alive ? at.swap : 0),
    },
    engine,
  };
  const locks = [];
  events.on(EV.UI_REQUEST_POINTER_LOCK, () => locks.push(1));
  const shell = mod.shell.createShell();
  shell.init(ctx);
  const go = (next) => {
    const prev = at.state;
    at.state = next;
    events.emit(EV.APP_STATE, { state: next, prev });
  };
  const frame = () => shell.update(0.016, { now: 0, dt: 0.016 });
  const scrim = shellLayer.querySelector('.sh-scrim');
  const toasts = () => overlay.querySelectorAll('.sh-toast').filter((n) => !n.classList.contains('is-leaving')).length;
  const done = () => {
    shell.dispose();
    dom.restore();
  };
  let out;
  try {
    out = fn({ shell, at, go, frame, locks, errors, blurs, scrim, toasts, dom, overlay, events, root: shellLayer });
  } catch (err) {
    done();
    throw err;
  }
  // An async body keeps the shell (and the DOM it stands in) until it is done.
  if (out && typeof out.then === 'function') return out.then((v) => (done(), v), (err) => { done(); throw err; });
  done();
  return out;
}

test('the scrim and the engine\'s blur follow the top panel: on for the board, off for the Pause over it and for the match', opts, () => {
  withShell(({ shell, blurs, scrim, errors }) => {
    assert.equal(scrim.classList.contains('is-active'), false, 'nothing open: no scrim');
    assert.deepEqual(blurs, [], 'and the world is not blurred');
    shell.openPanel('loadout');
    assert.equal(scrim.classList.contains('is-active'), true, 'the board stands behind the scrim');
    assert.deepEqual(blurs, [1], 'and blurs the world');
    // The Pause stands on the match itself: no scrim, no blur, even over the board.
    shell.openPanel('pause');
    assert.equal(scrim.classList.contains('is-active'), false);
    assert.deepEqual(blurs, [1, 0]);
    shell.closeAll();
    assert.equal(scrim.classList.contains('is-active'), false);
    assert.deepEqual(blurs, [1, 0], 'already off: nothing asked again');
    assert.deepEqual(errors, []);
  });
});

test('the engine\'s blur is on for the end-of-match screen and the disconnected overlay, and off back on Home', opts, () => {
  withShell(({ go, blurs }) => {
    go('disconnected');
    assert.deepEqual(blurs, [1], 'the overlay dims the world behind it');
    go('menu');
    assert.deepEqual(blurs, [1, 0], 'Home shows the world again');
    go('postmatch');
    assert.deepEqual(blurs, [1, 0, 1], 'so does the debrief');
  }, { state: 'menu' });
});

test('the loadout board closes on a respawn after a death and when the round goes live, never on a pre-round re-equip', opts, () => {
  // A respawn after a death (the server held it while the board was up): every panel closes.
  withShell(({ shell, events }) => {
    shell.openPanel('loadout');
    events.emit(EV.LOCAL_DIED, {});
    events.emit(EV.LOCAL_SPAWNED, {});
    assert.equal(shell.getPanel(), null, 'alive again: no board over the body');
  });
  withShell(({ shell, events }) => {
    shell.openPanel('loadout');
    events.emit(EV.LOCAL_SPAWNED, {});
    assert.equal(shell.getPanel(), 'loadout', 'a spawn with no death behind it (the pre-round re-equip) leaves it');
  });
  // The pre-round board taken up with L closes the moment the round goes live.
  withShell(({ shell, go }) => {
    shell.openPanel('loadout');
    go('live');
    assert.equal(shell.getPanel(), null, 'the round went live: back to the match');
  }, { state: 'preround' });
});

test('closing the board while dead takes the Pause under it; alive, only the board goes', opts, () => {
  withShell(({ shell, at }) => {
    at.alive = false;
    shell.openPanel('pause');
    shell.openPanel('loadout');
    shell.closePanel();
    assert.equal(shell.getPanel(), null, 'straight back to the death card, never the Pause');
  });
  withShell(({ shell, at }) => {
    at.alive = true;
    shell.openPanel('pause');
    shell.openPanel('loadout');
    shell.closePanel();
    assert.equal(shell.getPanel(), 'pause', 'alive, the Pause it came from is still there');
  });
});

test('Esc over a panel: the panel takes it first, a held Esc closes nothing, a plain Esc closes the panel', opts, () => {
  withShell(({ shell, dom, root }) => {
    shell.openPanel('pause');
    const items = root.querySelectorAll('.sh-pause__item');
    dom.tap(items[items.length - 1]);
    const ask = root.querySelector('.sh-confirm');
    assert.equal(ask.hidden, false, 'LEAVE MATCH asks');
    dom.key('Escape');
    assert.equal(shell.getPanel(), 'pause', 'the panel took the Esc: the question is the answer, not the close');
    assert.equal(ask.hidden, true);
    dom.key('Escape', { repeat: true });
    assert.equal(shell.getPanel(), 'pause', 'a held Esc never closes what a press opened');
    dom.key('Escape');
    assert.equal(shell.getPanel(), null, 'a fresh press closes it');
  });
});

test('a screen change clears the last screen\'s notices, whichever raised them; the same screen again does not', opts, async () => {
  const sources = [
    ['a toast', (events, shell) => events.emit(EV.TOAST, { text: 'Invite link copied' })],
    ['a refusal', (events) => events.emit(EV.NET_ERROR, { code: 'ROOM_FULL', message: 'That room is full.' })],
    ['the host changing', (events) => events.emit(EV.HOST_CHANGED, { isYou: true })],
    ['a kick', (events) => events.emit(EV.ROOM_LEFT, { reason: 'kicked', kick: 'server' })],
    ['the shell\'s own toast', (_events, shell) => shell.toast('Test notification')],
  ];
  await withShell(async ({ shell, go, dom, toasts, overlay, errors, events }) => {
    // Home, then the disconnected overlay and back for each source: every notice is raised on a screen and left behind.
    for (const [name, raise] of sources) {
      raise(events, shell);
      assert.ok(toasts() >= 1, `${name} is up`);
      await settle();
      go('disconnected');
      await settle();
      assert.equal(toasts(), 0, `${name} left with its screen`);
      dom.flush();
      go('menu');
      dom.flush();
    }
    // A notice raised in the same turn as the change stays: a kick arrives with the state it causes.
    shell.toast('You were removed from the room.');
    go('disconnected');
    await settle();
    assert.equal(toasts(), 1, 'the turn\'s own notice is still read on the next screen');
    await settle();
    go('menu');
    await settle();
    assert.equal(toasts(), 0, 'and cleared by the change after it');
    dom.flush();
    // The same screen again is no change: nothing is cleared.
    shell.toast('Still here');
    await settle();
    go('menu');
    await settle();
    assert.equal(toasts(), 1, 'Home said Home: the notice stays');
    assert.ok(textOf(overlay).includes('Still here'));
    assert.deepEqual(errors, []);
  }, { state: 'menu' });
});
